// Node 18+, no network, synthetic call fragments using the documented fields.
// https://docs.retellai.com/api-references/get-call.md
// https://docs.vapi.ai/server-url/end-of-call-report
// https://docs.vapi.ai/tools/mcp/troubleshooting
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
require("../scripts/call-reader.js");
const read = globalThis.readBookingCalls;
const marker = "sensitive-test-marker";
const args = {start: "2031-05-08T09:00:00+08:00"};
const retellInvocation = {
  role: "tool_call_invocation", tool_call_id: "t1", type: "book_appointment_cal",
  name: "预约日程", arguments: JSON.stringify(args)
};
const retellResult = {role:"tool_call_result", tool_call_id:"t1", successful:true,
  content:'{"id":"e1"}'};
const agent = {role:"agent", content:"Your appointment is confirmed.", words:[]};
const retell = {
  call_type:"phone_call", call_id:"C1",
  transcript_with_tool_calls:[
    {role:"user", content:marker}, {role:"agent", interrupted:true, content:marker},
    {role:"injected", content:marker}, {role:"node_transition", former_node_id:"s1"},
    retellInvocation, retellResult, agent, {role:"transfer_target", content:marker}
  ]
};
const vapiInvocation = {
  role:"tool_calls", toolCalls:[
    {id:"v1", type:"function", function:{name:"checkAvailability",arguments:"{}"}},
    {id:"v2", type:"function", function:{name:"bookAppointment",arguments:args}}
  ]
};
const bot = {role:"bot", message:"You're booked", time:1795127450950, secondsFromStart:0.5};
const vapi = {message:{type:"end-of-call-report",call:{id:"C2"},artifact:{messages:[
  {role:"system",message:marker}, {role:"user",message:marker},
  vapiInvocation,
  {role:"tool_call_result",toolCallId:"v2",result:{id:"e2",success:false}},
  {role:"tool_call_result",toolCallId:"v1",result:"Available"},
  {...bot, interrupted:true, message:marker}, bot
]}}};

test("Retell raw, webhook and native array use only completed agent speech", () => {
  const expected = [{provider:"Retell",events:[
    {kind:"invoke",id:"t1",name:"预约日程",type:"book_appointment_cal",args},
    {kind:"result",id:"t1",success:true,data:{id:"e1"},text:'{"id":"e1"}'},
    {kind:"speech",text:agent.content}
  ]}];
  for (const source of [retell, {event:"call_analyzed",call:retell}, retell.transcript_with_tool_calls]) {
    assert.deepEqual(read(source), expected);
  }
});

test("Retell scrubbed list takes priority, including when malformed", () => {
  const both = {...retell, scrubbed_transcript_with_tool_calls:[agent]};
  assert.deepEqual(read(both), [{provider:"Retell",events:[{kind:"speech",text:agent.content}]}]);
  assert.throws(() => read({...both,scrubbed_transcript_with_tool_calls:[]}));
});

test("Vapi webhook, artifact, call, messages and array preserve parallel call ordering", () => {
  const expected = [{provider:"Vapi",events:[
    {kind:"invoke",id:"v1",name:"checkAvailability",type:"function",args:{}},
    {kind:"invoke",id:"v2",name:"bookAppointment",type:"function",args},
    {kind:"result",id:"v2",success:false,data:{id:"e2",success:false},text:""},
    {kind:"result",id:"v1",success:null,data:{},text:"Available"},
    {kind:"speech",text:bot.message}
  ]}];
  for (const source of [vapi, vapi.message, vapi.message.artifact, vapi.message.artifact.messages]) {
    assert.deepEqual(read(source), expected);
  }
});

test("no cross-call state or key synthesis in batches", () => {
  const noId = {transcript_with_tool_calls:[
    {...retellInvocation, tool_call_id:undefined}, {...retellResult, tool_call_id:undefined}
  ]};
  assert.deepEqual(read([retell, vapi, retell]), [...read(retell), ...read(vapi), ...read(retell)]);
  assert.deepEqual(read(noId)[0].events.map(e=>e.id), ["",""]);
  assert.equal(read([bot])[0].events.length,1);
});

test("tool responses preserve raw string and only decisive, non-conflicting flags succeed", () => {
  for (const [payload,expected] of [
    [{result:'{"id":"e"}'},null], [{result:"all done"},null],
    [{result:{success:"true"}},null], [{result:{status:"confirmed"}},null],
    [{result:{isError:false}},null], [{result:{status:"success"}},true],
    [{result:'{"ok":true}'},true], [{result:"not JSON", successful:true}, true],
    [{result:{successful:true},isError:true},false], [{result:'{"isError":true}'},false],
    [{result:{success:true,error:"timeout"}},false], [{error:"timeout"},false],
    [{result:{status:"failed"},successful:true},false], [{result:{error:{code:500}}},false],
    [{result:{success:false},successful:true},false], [{result:{ok:false}},false],
    [{result:{statusCode:200}},null], [{result:[]},null]
  ]) {
    const response = read([vapiInvocation,{role:"tool_call_result", toolCallId:"v1", ...payload}])[0].events.at(-1);
    assert.equal(response.success,expected);
    if(typeof payload.result==="string")assert.equal(response.text,payload.result);
  }
});

test("reject unsupported, mixed and malformed containers without echoing input", () => {
  const bad = {role:marker, message:marker};
  for (const source of [
    undefined, null, [], 2, marker, {}, {transcript:marker}, [marker], [[]], [null],
    [{role:"user",content:marker}], [agent,bot], [agent,retell], [vapi,retell,null],
    [retell,{}], [retell, {messages:[bot,bad]}], [retellResult],
    [{...agent,interrupted:true}], [{...bot,isInterrupted:true}], [{...bot,isFiltered:true}],
    [{role:"agent"}], [{role:"bot",message:{}}], [{role:"tool_calls",toolCalls:[]}],
    [{role:"tool_calls",toolCalls:[null]}], [{role:"tool_calls",toolCalls:[{function:{}}]}],
    [{...retellInvocation,arguments:marker}], [{...retellInvocation,tool_call_id:1}],
    [agent,{role:"tool_call_result"}], [agent,bad], {messages:[agent]}, {messages:[bot],...retell}
  ]) {
    assert.throws(()=>read(source), e=>e instanceof Error && !e.message.includes(marker));
  }
});
