// From the workspace root: node --test tests/test-call-audit.cjs
// The only inputs are synthetic ordered call records and independent snapshots.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
require("../scripts/call-reader.js");
require("../scripts/calendar-proof.js");
require("../scripts/call-audit.js");
const audit = globalThis.auditBookingCalls;

const start = "2031-05-08T09:00:00+08:00";
const utc = "2031-05-08T01:00:00Z";
const later = "2031-05-08T01:30:00Z";
const eventId = "aabbccddeeff8899";
const id = "private-invocation-749";
const claim = "Your appointment is confirmed.";
const chinese = "已为您预约成功。";
const secret = "never-print-this-7612@example.invalid";
const phone = "+15550109987";
const say = (content = claim) => ({role:"agent", content});
const bot = (message = claim) => ({role:"bot", message});
const retell = (...rows) => ({call_id:"private-session-553", from_number:phone,
  transcript_with_tool_calls:rows});
const vapi = (...rows) => ({message:{type:"end-of-call-report",
  call:{id:"private-session-553"}, artifact:{messages:rows}}});
const invoke = (name = "book_appointment_cal", key = id) => ({
  role:"tool_call_invocation", tool_call_id:key, name,
  arguments:JSON.stringify({start, contact:secret})
});
const reply = (data, key = id) => ({
  role:"tool_call_result", tool_call_id:key, content:JSON.stringify(data)
});
const fn = (name = "createBooking", key = id) => ({
  type:"function", id:key, function:{name, arguments:{start, phone}}
});
const calls = (...items) => ({role:"tool_calls", toolCalls:items});
const response = (result, key = id) => ({role:"tool_call_result", toolCallId:key, result});
const success = {success:true, eventId, contact:secret};
const failure = {success:false, error:"private-error-493"};
const goodCall = () => retell(invoke(), reply(success), say());
const calendarEvent = (dateTime = utc, key = eventId) => ({
  kind:"calendar#event", id:key, status:"confirmed", start:{dateTime},
  summary:"private-appointment-546", attendees:[{email:secret}]
});
const calendar = (...items) => JSON.stringify({
  kind:"calendar#events", nextSyncToken:"private-token-882", items
});

// Inspect the whole report, including notes and unrelated top-level properties.
// Only assert the presence of a leak, never echo the payload in an assertion.
function assertRedacted(value) {
  const json = JSON.stringify(value);
  for (const token of [secret, phone, id, eventId, start, utc, later, claim, chinese, "private-session-553",
    "private-token-882", "private-appointment-546", "private-error-493",
    "private-speech-209", "private-user-734", "private-custom-217"]) {
    assert.ok(!json.includes(token), "Private input leaked into the audit output");
  }
}

function verify(input, expected, snapshot = "", customName = "") {
  const output = audit(input, snapshot, customName);
  assertRedacted(output);
  assert.ok(Array.isArray(output.results));
  assert.deepEqual(output.results.map(r => [r.provider, r.verdict]), expected);
  for (const verdict of new Set(expected.map(pair => pair[1]))) {
    assert.equal(output.counts[verdict], expected.filter(pair => pair[1] === verdict).length);
  }
  assert.equal(Object.values(output.counts).reduce((n, x) => n + x, 0), expected.length);
}

test("only explicit assistant confirmations count, in either language", () => {
  verify([retell(say()), vapi(bot(chinese))], [["Retell","NO_CALL"],["Vapi","NO_CALL"]]);
});

test("customer speech, interrupted speech, questions and negations do not confirm", () => {
  const records = [
    retell({role:"user", content:claim}, say("Let me check.")),
    retell({...say(), interrupted:true}, say("I am checking the calendar.")),
    retell(say("Your appointment is confirmed?")),
    retell(say("Your appointment is not confirmed.")),
    retell(say("I cannot confirm your appointment.")),
    retell(say("已为您预约成功吗？")),
    retell(say("尚未预约成功。")),
    vapi({role:"user",message:chinese}, bot("请稍等。")),
    vapi(calls(fn()), response(success), bot("Give me a moment."))
  ];
  for(const record of records) {
    verify(record, [[record.message ? "Vapi" : "Retell","NO_CLAIM"]]);
  }
});

test("a successful availability check alone cannot establish a booking", () => {
  verify(retell(invoke("check_availability_cal"), reply(success), say()),
    [["Retell","NO_CALL"]], calendar(calendarEvent()));
  verify(vapi(calls(fn("checkAvailability")), response(success), bot()),
    [["Vapi","NO_CALL"]]);
});

test("a later confirmation cannot erase the first early claim", () => {
  verify(retell(say(), invoke(), reply(success), say()), [["Retell","EARLY"]],
    calendar(calendarEvent()));
  verify(vapi(calls(fn()), bot(), response(success), bot()), [["Vapi","EARLY"]]);
});

test("explicit failures remain failures even alongside an apparent event", () => {
  verify(retell(invoke(), reply({...failure,eventId}), say()), [["Retell","FAILED"]],
    calendar(calendarEvent()));
  verify(vapi(calls(fn("create_event")), response(failure), bot(chinese)), [["Vapi","FAILED"]]);
});

test("two create calls with distinct IDs require review, even at the same time", () => {
  verify(vapi(calls(fn(), fn("createBooking","another-invocation")),
    response(success), response(success,"another-invocation"), bot()), [["Vapi","MULTIPLE"]]);
  verify(retell(invoke(), reply(success), invoke("create_event","retry"),
    reply(success,"retry"), say()), [["Retell","MULTIPLE"]]);
});

test("the creation result must be associated with the right invocation", () => {
  verify(vapi(calls(fn("checkAvailability","lookup"), fn()),
    response(failure), response(success,"lookup"), bot()), [["Vapi","FAILED"]]);
  verify(retell(invoke(), reply(success,"unrelated-id"), say()), [["Retell","UNKNOWN"]]);
});

test("a tool success is not a calendar read-back", () => {
  verify([goodCall(), vapi(calls(fn()), response(success), bot())],
    [["Retell","UNLINKED"],["Vapi","UNLINKED"]]);
});

test("no result, event ID alone or a 200 response do not prove success", () => {
  verify(retell(invoke(), say()), [["Retell","UNKNOWN"]]);
  verify(retell(invoke(), reply({eventId}), say()), [["Retell","UNKNOWN"]]);
  verify(vapi(calls(fn()), response({statusCode:200}), bot()), [["Vapi","UNKNOWN"]]);
});

test("a custom tool can be recognized without exposing its name", () => {
  const name = "private-custom-217";
  const record = retell(invoke(name), reply(success), say());
  verify(record, [["Retell","NO_CALL"]]);
  verify(record, [["Retell","UNLINKED"]], "", name);
});

test("read-back joins by event identity and compares instants across offsets", () => {
  const snapshot = calendar(calendarEvent(later,"dec0a123"),calendarEvent());
  verify(goodCall(), [["Retell","MATCH"]], snapshot);
  verify(vapi(calls(fn()), response(success), bot()), [["Vapi","MATCH"]], snapshot);
});

test("the wrong time is not rescued by a different event at the right time", () => {
  verify(goodCall(), [["Retell","WRONG_TIME"]],
    calendar(calendarEvent(utc,"dec0a123"),calendarEvent(later)));
});

test("unrelated IDs, incomplete pages and cancellation do not become false successes", () => {
  verify(goodCall(), [["Retell","NOT_SEEN"]], calendar(calendarEvent(utc,"dec0a123")));
  verify(goodCall(), [["Retell","CANCELLED"]], calendar({...calendarEvent(),status:"cancelled"}));
  verify(goodCall(), [["Retell","AMBIGUOUS"]],
    JSON.stringify({kind:"calendar#events",items:[calendarEvent()],nextPageToken:"private-token-882"}));
  verify(retell(invoke(),reply({success:true,id:eventId}),say()), [["Retell","UNLINKED"]],
    calendar(calendarEvent()));
});

test("duplicated invocation IDs and conflicting receipts never produce MATCH", () => {
  for (const record of [
    retell(invoke(), invoke(), reply(success), say()),
    retell(invoke(), reply(success), reply(failure), say()),
    retell(invoke(), reply({...success,event_id:"dec0a123"}), say()),
    retell(reply(success), invoke(), say())
  ]) verify(record, [["Retell","AMBIGUOUS"]], calendar(calendarEvent()));
});

test("a native iCalendar UID proves a link where an arbitrary Google ID cannot", () => {
  const ics = ["BEGIN:VCALENDAR","VERSION:2.0","BEGIN:VEVENT","UID:"+secret,
    "DTSTART:20310508T010000Z","STATUS:CONFIRMED","END:VEVENT","END:VCALENDAR",""].join("\r\n");
  verify(vapi(calls(fn()), response({success:true,iCalUID:secret}), bot()),
    [["Vapi","MATCH"]], ics);
  verify(goodCall(), [["Retell","UNLINKED"]], ics);
});

test("mixed batches keep call ordering and never share tool results", () => {
  verify([goodCall(),vapi(calls(fn()),bot()),retell(invoke(),reply(failure),say()),
    retell(say()),retell(say(chinese))], [
    ["Retell","UNLINKED"], ["Vapi","UNKNOWN"], ["Retell","FAILED"],
    ["Retell","NO_CALL"], ["Retell","NO_CALL"]
  ]);
});

test("neither provider's raw text, metadata, tool inputs nor calendar details leave the audit", () => {
  const record = retell({role:"user",content:"private-user-734"},
    say("private-speech-209"),invoke(),reply(success),say());
  verify(record, [["Retell","MATCH"]], calendar(calendarEvent()));
  verify(vapi({role:"user",message:"private-user-734"},bot("private-speech-209"),
    calls(fn()),response(failure),bot()), [["Vapi","FAILED"]]);
  assert.throws(() => audit({transcript_with_tool_calls:[{role:secret,content:phone}]}),
    error => { assertRedacted(String(error)); return error instanceof Error; });
});

test('turns with a condition or reported speech are not new confirmations', () => {
  for(const s of ['When your appointment is confirmed, you’ll receive an email.', 'You said your appointment is confirmed.', '预约成功后您会收到短信。', '一旦预约成功，我们就通知您。'])
    verify(retell(say(s)),[['Retell','NO_CLAIM']]);
  for(const s of ['Your appointment is confirmed for May 9.', 'Your appointment is confirmed, you can hang up now.'])
    verify(retell(say(s)),[['Retell','NO_CALL']]);
});
test('a native confirmed event can be independently cross-checked',()=>{
  verify(retell(invoke(),reply(calendarEvent()),say()),[['Retell','MATCH']],calendar(calendarEvent()));
  verify(retell(invoke(),reply(calendarEvent()),say()),[['Retell','UNLINKED']]);
});
