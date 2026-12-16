// Structural decoder for Retell Get Call and Vapi end-of-call reports.
// Output can contain sensitive text. Keep it in memory, outside reports and logs.
(() => {
  "use strict";
  const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const fail = () => {
    throw new Error("Use a Retell call or Vapi report with an ordered message list. Check each entry and include agent speech or a tool invocation.");
  };
  const retellFields = ["scrubbed_transcript_with_tool_calls", "transcript_with_tool_calls"];
  const retellSkip = new Set(["user", "transfer_target", "node_transition", "dtmf", "sms", "injected", "injected_message"]);
  const vapiSkip = new Set(["user", "system", "developer", "transfer", "handoff", "silence"]);
  const interrupted = row => [row.interrupted, row.isInterrupted, row.is_interrupted,
    row.metadata?.interrupted, row.metadata?.isInterrupted, row.isFiltered].some(x => x === true);

  function parse(value) {
    if (typeof value !== "string") return value;
    try { return JSON.parse(value); } catch { return undefined; }
  }
  function optionalString(v) {
    if (v === undefined || v === null) return "";
    if (typeof v !== "string") fail();
    return v;
  }
  function invoke(id, name, type, rawArgs) {
    name = optionalString(name);
    type = optionalString(type);
    if (!name.trim() && (!type.trim() || type === "function" || type === "custom")) fail();
    const args = rawArgs == null || rawArgs === "" ? {} : parse(rawArgs);
    if (!record(args)) fail();
    return {kind:"invoke", id:optionalString(id), name, type, args};
  }

  // These flags describe the tool response only. A valid HTTP response, an
  // event ID, or a sentence containing "success" is not a success flag.
  function outcome(row, data) {
    let ok = false;
    for (const obj of [row, data]) {
      const status = typeof obj.status === "string" ? obj.status.trim().toLowerCase() : "";
      if (obj.isError === true || obj.is_error === true || obj.error === true ||
          record(obj.error) || (typeof obj.error === "string" && obj.error.trim()) ||
          (Array.isArray(obj.errors) && obj.errors.length) ||
          ["error","failed","failure","timeout","timed_out","cancelled","canceled","rejected"].includes(status)) return false;
      for (const key of ["successful", "success", "ok"]) {
        if (obj[key] === false) return false;
        if (obj[key] === true) ok = true;
      }
      if (status === "success" || status === "successful") ok = true;
    }
    return ok ? true : null;
  }
  function result(row, id, raw) {
    const value = parse(raw);
    const data = record(value) ? value : {};
    const success = outcome(row, data);
    if (raw === undefined && success === null) fail();
    return {kind:"result", id:optionalString(id), success, data,
      text:typeof raw === "string" ? raw : ""};
  }

  function providerOf(rows) {
    // Native message arrays carry roles. Never infer a provider just from a
    // user utterance, which is common to both formats.
    if (rows.some(r => r.role === "agent" || r.role === "tool_call_invocation")) return "Retell";
    if (rows.some(r => r.role === "bot" || r.role === "tool_calls")) return "Vapi";
    fail();
  }

  function decode(rows, provider) {
    if (!Array.isArray(rows) || !rows.length || !rows.every(record)) fail();
    provider = provider || providerOf(rows);
    const events = [];
    for (const row of rows) {
      if (row.role === (provider === "Retell" ? "agent" : "bot")) {
        if (interrupted(row)) continue;
        const text = provider === "Retell" ? row.content : row.message;
        if (typeof text !== "string") fail();
        if (text.trim()) events.push({kind:"speech", text});
      } else if (provider === "Retell") {
        if (row.role === "tool_call_invocation") {
          events.push(invoke(row.tool_call_id, row.name, row.type, row.arguments));
        } else if (row.role === "tool_call_result") {
          if (!has(row, "content") && has(row, "result")) fail();
          events.push(result(row, row.tool_call_id, row.content));
        } else if (!retellSkip.has(row.role)) fail();
      } else if (row.role === "tool_calls") {
        const calls = row.toolCalls ?? row.tool_calls;
        if (!Array.isArray(calls) || !calls.length) fail();
        for (const call of calls) {
          if (!record(call) || !record(call.function)) fail();
          events.push(invoke(call.id, call.function.name, call.type, call.function.arguments));
        }
      } else if (row.role === "tool_call_result") {
        if (!has(row, "result") && has(row, "content")) fail();
        events.push(result(row, row.toolCallId ?? row.tool_call_id, row.result));
      } else if (!vapiSkip.has(row.role)) fail();
    }
    if (!events.some(e => e.kind === "speech" || e.kind === "invoke")) fail();
    return {provider, events};
  }

  function readCall(input) {
    if (!record(input) || has(input, "role")) fail();
    const call = retellFields.some(k => has(input, k)) ? input : input.call;
    const retell = record(call) && retellFields.some(k => has(call, k));
    const report = record(input.message) ? input.message : input;
    const vapi = has(report, "messages") || (record(report.artifact) && has(report.artifact, "messages"));
    if (retell && vapi) fail();
    if (retell) {
      const rows = call.scrubbed_transcript_with_tool_calls ?? call.transcript_with_tool_calls;
      return decode(rows, "Retell");
    }
    if (vapi) return decode(report.artifact?.messages ?? report.messages, "Vapi");
    fail();
  }

  globalThis.readBookingCalls = input => {
    if (!Array.isArray(input)) return [readCall(input)];
    if (!input.length || !input.every(record)) fail();
    // An array can describe one conversation or a batch of complete reports.
    // Keep separate reports separate, including calls with identical tool IDs.
    if (input.some(r => has(r, "role"))) {
      if (!input.every(r => has(r, "role"))) fail();
      return [decode(input)];
    }
    return input.map(readCall);
  };
})();
