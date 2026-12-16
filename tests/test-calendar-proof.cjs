// node --test tests/test-calendar-proof.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
require("../scripts/calendar-proof.js");

const lookup = globalThis.bookingCalendar;
const start = "2031-05-08T09:00:00+08:00";
const id = "demo1", uid = "example1@example.invalid";
const ref = {eventId:id, iCalUID:uid, start};
const event = {id, iCalUID:uid, status:"confirmed", start:{dateTime:"2031-05-08T01:00:00Z"}};
const google = (items = [event], props = {}) => JSON.stringify({
  kind:"calendar#events", items, nextSyncToken:"sample-only", ...props
});
const cal = (...rows) => ["BEGIN:VCALENDAR","VERSION:2.0",...rows,"END:VCALENDAR",""].join("\r\n");
const ics = (...rows) => ["BEGIN:VEVENT",...rows,"END:VEVENT"].join("\r\n");
const uidRow = "UID:"+uid;
const dateRow = "DTSTART:20310508T010000Z";
const status = "STATUS:CONFIRMED";
const entry = ics(uidRow,dateRow,status);
const unknown = "AMBIGUOUS";

test("Google and ICS compare instants but never match on time, caller, or ID substrings", () => {
  for (const raw of [google(),cal(entry)]) {
    const read = lookup(raw);
    assert.equal(read(ref),"MATCH");
    assert.equal(read({...ref,start:"2031-05-08T01:00:00.000Z"}),"MATCH");
    assert.equal(read({...ref,start:"2031-05-08T01:00:00.000001Z"}),"WRONG_TIME");
    assert.equal(read({...ref,start:"2031-05-08T01:00:01Z"}),"WRONG_TIME");
    assert.equal(read({iCalUID:uid,start}),"MATCH");
    assert.equal(read({iCalUID:uid.toUpperCase(),start}),"NOT_SEEN");
    assert.equal(read({iCalUID:uid.slice(0,-6),start}),"NOT_SEEN");
    assert.equal(read({start,name:"example"}),"UNLINKED");
    assert.equal(read(null),"UNLINKED");
    for (const bad of [null,undefined,1,[],{},"2031-05-08","2031-05-08T09:00:00",
      "2031-05-08T09:00:00-00:00","2031-05-08T09:00:00+25:00","2031-02-29T01:00:00Z",
      "2031-05-08T24:00:00Z","2031-05-08T01:60:00Z"]) assert.equal(read({...ref,start:bad}),unknown);
  }
  assert.equal(lookup(cal(entry))({eventId:uid,start}),"UNLINKED");
  assert.equal(lookup(google())({eventId:id,start}),"MATCH");
  assert.equal(lookup(google())({eventId:uid,start}),"NOT_SEEN");
  assert.equal(lookup(google([{...event,iCalUID:undefined}]))({iCalUID:id,start}),"UNLINKED");
  for (const raw of [google([]),cal()]) assert.equal(lookup(raw)(ref),"NOT_SEEN");
});

test("Google rejects incomplete, conflicting, duplicate and malformed records", () => {
  const partial = [google([event],{nextPageToken:"redacted"}),google([event],{nextSyncToken:""}),
    google([event],{nextSyncToken:undefined}), google([event],{kind:"calendar#event"}),
    google([event],{error:{}}),google([event],{items:{}}),google([event,null]),google([event,{id:""}]),
    google([event,event]),google([event,{...event,id:"other"}]),google([event,{...event,iCalUID:"other"}]),
    google().replace('"confirmed"','"cancelled","statu\\u0073":"confirmed"'),"{", "",null,undefined,[]];
  for (const input of partial) {
    assert.equal(lookup(input)(ref),unknown);
    assert.equal(lookup(input)({}),"UNLINKED");
  }
  const read = lookup(google([event,{...event,id:"other",iCalUID:"uid2"}]));
  assert.equal(read({...ref,eventId:"other"}),unknown);
  assert.equal(read({...ref,eventId:"missing"}),unknown);
  assert.equal(read({...ref,iCalUID:"uid2"}),unknown);
  assert.equal(read({...ref,iCalUID:"missing"}),unknown);
  assert.equal(read({...ref,iCalUID:"missing",eventId:"absent"}),"NOT_SEEN");
  assert.equal(lookup(google([event,event]))({iCalUID:uid,start}),unknown);
});

test("Google cancellation tombstones, recurrence, all-day, local times and non-confirmations", () => {
  assert.equal(lookup(google([{id,status:"cancelled"}]))({eventId:id,start}),"CANCELLED");
  for (const change of [{recurrence:["RRULE:FREQ=WEEKLY"]},{originalStartTime:{}},{recurringEventId:"base"},
    {status:"tentative"},{status:undefined},{status:"unknown"},{eventType:"birthday"},{start:{date:"2031-05-08"}},
    {start:{dateTime:"2031-05-08T09:00:00",timeZone:"Asia/Shanghai"}},{start:{dateTime:"2031-02-30T09:00:00Z"}}]) {
    assert.equal(lookup(google([{...event,...change}]))(ref),unknown);
  }
  const noise = {description:'secret "}", { "x": "y" ',summary:"private",attendees:[{email:"unused@example.invalid"}]};
  assert.equal(lookup(google([{...event,...noise}]))(ref),"MATCH");
});

test("RFC unfolding, time zone definitions and alarm components", () => {
  const tz="BEGIN:VTIMEZONE\r\nTZID:Asia/Shanghai\r\nBEGIN:STANDARD\r\nDTSTART:19920101T000000\r\nEND:STANDARD\r\nEND:VTIMEZONE";
  const alarm="BEGIN:VALARM\r\nSTATUS:CANCELLED\r\nUID:ignore\r\nDTSTART:19990101T000000Z\r\nEND:VALARM";
  const raw=cal(tz,ics("UID:example1@ex\r\n ample.invalid","DTSTART;TZID=\"Asia/Shang\r\n\thai\":20310508T090000",
    "SUMMARY:Private\r\n STATUS:CANCELLED",status,alarm));
  assert.equal(lookup("\uFEFF"+raw)(ref),"MATCH");
  assert.equal(lookup(raw.replaceAll("\r\n","\n"))(ref),"MATCH");
  assert.equal(lookup(cal(ics("UID:alpha\\,beta",dateRow,status)))({iCalUID:"alpha,beta",start}),"MATCH");
  assert.equal(lookup(cal(ics(uidRow,"STATUS:CANCELLED")))(ref),"CANCELLED");
  assert.equal(lookup(cal(ics(uidRow,"DTSTART;VALUE=DATE-TIME;TZID=Asia/Kolkata:20310508T063000",status)))(ref),"MATCH");
});

test("ICS refuses floating times, invalid dates, daylight transitions, duplicate or partial records", () => {
  for (const dt of ["DTSTART:20310508T010000","DTSTART;VALUE=DATE:20310508","DTSTART:20310229T010000Z",
    "DTSTART;TZID=Unrecognized/Time:20310508T090000","DTSTART;TZID=Europe/Paris:20310508T010000Z",
    "DTSTART;TZID=America/New_York:20261101T013000","DTSTART;TZID=America/New_York:20260308T023000"]) {
    assert.equal(lookup(cal(ics(uidRow,status,dt)))(ref),unknown,dt);
  }
  const winter=lookup(cal(ics(uidRow,status,"DTSTART;TZID=America/New_York:20260102T100000")));
  assert.equal(winter({...ref,start:"2026-01-02T15:00:00Z"}),"MATCH");
  const summer=lookup(cal(ics(uidRow,status,"DTSTART;TZID=America/New_York:20260702T100000")));
  assert.equal(summer({...ref,start:"2026-07-02T14:00:00Z"}),"MATCH");
  for (const input of [cal(entry,entry),entry,cal(entry).slice(0,-12),cal(entry)+cal(entry),
    cal("METHOD:REQUEST",entry),cal(ics(uidRow,status,dateRow,status)),cal(ics(uidRow,status,dateRow,dateRow)),
    cal(ics(status,dateRow)),cal(ics(uidRow,dateRow)),cal(ics(uidRow,status)),
    cal(ics(uidRow,dateRow,"STATUS:TENTATIVE")),cal(ics(uidRow,dateRow,status,"RRULE:FREQ=DAILY")),
    cal(ics(uidRow,dateRow,status,"RECURRENCE-ID:20310508T010000Z")),cal(ics(uidRow,uidRow,dateRow,status)),
    cal(ics(uidRow,dateRow,status,"RDATE:20310508T010000Z"))]) assert.equal(lookup(input)(ref),unknown);
});
