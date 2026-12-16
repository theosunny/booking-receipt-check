// Read-only proof for one event, not a count of all bookings for the request.
// No opaque ID transformations between Google event IDs and RFC 5545 UIDs.
(() => {
  "use strict";
  const UNKNOWN = "AMBIGUOUS";
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const object = x => x !== null && typeof x === "object" && !Array.isArray(x);
  const key = x => typeof x === "string" && x.length > 0 && x.length <= 2048 &&
    x.trim() === x && !/[\u0000-\u001f\u007f\ufffd]/.test(x);
  const invalid = () => { throw new Error("Unsupported calendar"); };

  // Compare whole seconds and normalized fractions without rounding to milliseconds.
  function wall(y, m, d, h, i, s) {
    const ms = Date.UTC(y, m - 1, d, h, i, s);
    const date = new Date(ms);
    if (y < 1000 || h > 23 || i > 59 || s > 59 || date.getUTCFullYear() !== y ||
        date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) invalid();
    return ms;
  }
  function instant(value) {
    if (typeof value !== "string" || value.length > 40 || value.endsWith("-00:00")) invalid();
    const parts = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
    if (!parts) invalid();
    const zone = parts[8];
    const offset = zone === "Z" ? 0 : (zone[0] === "-" ? -1 : 1) *
      (Number(zone.slice(1,3)) * 60 + Number(zone.slice(4)));
    const time = wall(...parts.slice(1,6).map(Number), Number(parts[6] || 0)) - offset * 60000;
    return time + "/" + (parts[7] || "").replace(/0+$/, "");
  }

  function calendarTime(value, zone, formats) {
    const parts = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/.exec(value);
    if (!parts || Boolean(parts[7]) === Boolean(zone)) invalid();
    const local = wall(...parts.slice(1,7).map(Number));
    if (!zone) return local + "/";
    // Only explicit IANA names. Reject both nonexistent and repeated wall times.
    if (zone.length > 120 || !/^(?:UTC|GMT|[A-Za-z_]+(?:\/[A-Za-z0-9_.+-]+)+)$/.test(zone)) invalid();
    if (!formats.has(zone)) {
      if (formats.size >= 64) invalid();
      formats.set(zone, new Intl.DateTimeFormat("en-GB", {
        timeZone: zone, year:"numeric", month:"2-digit", day:"2-digit",
        hour:"2-digit", minute:"2-digit", second:"2-digit", hourCycle:"h23"
      }));
    }
    function timeAt(ms) {
      const t = {};
      for (const part of formats.get(zone).formatToParts(ms)) t[part.type] = Number(part.value);
      return wall(t.year,t.month,t.day,t.hour,t.minute,t.second);
    }
    const offsets = new Set(), candidates = [];
    for (const probe of [local-86400000,local,local+86400000]) offsets.add(timeAt(probe)-probe);
    for (const offset of offsets) if (timeAt(local-offset) === local) candidates.push(local-offset);
    if (candidates.length !== 1) invalid();
    return candidates[0] + "/";
  }

  // JSON.parse would silently accept the last occurrence of a repeated key.
  function readJson(text) {
    const json = JSON.parse(text), objects = [];
    const tokens = /"(?:[^"\\]|\\.)*"\s*:|"(?:[^"\\]|\\.)*"|[{}]/g;
    let token;
    while ((token = tokens.exec(text))) {
      const value = token[0];
      if (value === "{") {
        if (objects.length > 60) invalid();
        objects.push(new Set());
      } else if (value === "}") objects.pop();
      else if (value.endsWith(":")) {
        const fields = objects[objects.length - 1], field = JSON.parse(value.slice(0,-1));
        if (fields.has(field) || fields.size >= 4096) invalid();
        fields.add(field);
      }
    }
    return json;
  }

  function readGoogle(text, add) {
    const doc = readJson(text);
    if (!object(doc) || doc.kind !== "calendar#events" || !Array.isArray(doc.items) ||
        doc.items.length > 50000 || has(doc,"error") || has(doc,"nextPageToken") ||
        !key(doc.nextSyncToken)) invalid();
    for (const e of doc.items) {
      if (!object(e) || !key(e.id) || (has(e,"iCalUID") && !key(e.iCalUID))) invalid();
      const unsupported = ["recurrence","recurringEventId","originalStartTime"].some(k => has(e,k)) ||
        (has(e,"eventType") && e.eventType !== "default") || (has(e,"kind") && e.kind !== "calendar#event");
      const date = e.start;
      add({id:e.id, uid:e.iCalUID, unsupported, cancelled:e.status === "cancelled",
        confirmed:e.status === "confirmed", date:object(date) && !has(date,"date") &&
        typeof date.dateTime === "string" ? date.dateTime : null});
    }
  }

  function uid(value) {
    // Treat only the defined escapes as literal characters, never trim an opaque key.
    if (value.replace(/\\[\\;,]/g,"").includes("\\")) invalid();
    const id = value.replace(/\\([\\;,])/g, "$1");
    if (!key(id)) invalid();
    return id;
  }

  function readIcs(text, add) {
    const stack = [];
    let done = false, current, lines = 0;
    const unfolded = text.replace(/\r?\n[ \t]/g,"").replace(/\r\n/g,"\n");
    if (unfolded.includes("\r")) invalid();
    for (const row of unfolded.matchAll(/[^\n]+/g)) {
      if (++lines > 600000) invalid();
      const line = row[0], boundary = /^(BEGIN|END):([a-z0-9-]+)$/i.exec(line);
      if (done) invalid();
      if (boundary) {
        const tag = boundary[2].toUpperCase();
        if (boundary[1].toUpperCase() === "BEGIN") {
          if ((stack.length === 0) !== (tag === "VCALENDAR") || stack.length > 24) invalid();
          if (tag === "VEVENT") {
            if (stack.length !== 1) invalid();
            current = {unsupported:false};
          }
          stack.push(tag);
        } else {
          if (stack.pop() !== tag) invalid();
          if (tag === "VEVENT") {
            if (!current.uid) invalid();
            add(current);
            current = null;
          }
          if (!stack.length) done = true;
        }
        continue;
      }
      if (!stack.length || !line.includes(":") || /^(?:BEGIN|END)[;:]/i.test(line)) invalid();
      if (stack.length === 1 && /^METHOD[;:]/i.test(line) && !/^METHOD:PUBLISH$/i.test(line)) invalid();
      if (!current || stack.length !== 2) continue; // Ignore VTIMEZONE and VALARM.
      const colon = line.indexOf(":"), [name,...params] = line.slice(0,colon).split(";");
      const value = line.slice(colon+1);
      switch (name.toUpperCase()) {
        case "UID":
          if (params.length || current.uid) invalid();
          current.uid = uid(value);
          break;
        case "RRULE": case "RDATE": case "RECURRENCE-ID": case "EXDATE": case "EXRULE":
          current.unsupported = true;
          break;
        case "STATUS":
          if (params.length || has(current,"confirmed")) current.unsupported = true;
          current.confirmed = /^CONFIRMED$/i.test(value);
          current.cancelled = /^CANCELLED$/i.test(value);
          break;
        case "DTSTART": {
          if (has(current,"date")) current.unsupported = true;
          current.date = value;
          let typed = false;
          for (const param of params) {
            const zone = /^TZID=(?:"([^"]+)"|([^"]+))$/i.exec(param);
            if (zone && !current.zone) current.zone = zone[1] || zone[2];
            else if (!typed && /^VALUE=DATE-TIME$/i.test(param)) typed = true;
            else current.unsupported = true;
          }
        }
      }
    }
    if (!done || stack.length) invalid();
  }

  globalThis.bookingCalendar = text => {
    const ids = new Map(), uids = new Map(), formats = new Map();
    let google = false, bad = false, count = 0;
    const index = (map,k,row) => {
      if (!k) return;
      if (map.has(k)) {
        map.get(k).unsupported = row.unsupported = true;
      } else map.set(k,row);
    };
    const add = row => {
      if (++count > 50000) invalid();
      index(ids,row.id,row);
      index(uids,row.uid,row);
    };
    try {
      const max = 16*1024*1024;
      if (typeof text !== "string" || text.length > max || new TextEncoder().encode(text).length > max) invalid();
      const input = text.replace(/^\uFEFF/,"");
      google = /^\s*\{/.test(input);
      if (google) readGoogle(input,add); else readIcs(input,add);
    } catch {
      ids.clear(); uids.clear(); bad = true;
    }
    return function lookup(input) {
      if (!object(input)) return "UNLINKED";
      const {eventId, iCalUID, start} = input;
      if (!key(eventId) && !key(iCalUID)) return "UNLINKED";
      if (bad) return UNKNOWN;
      if ((eventId && !key(eventId)) || (iCalUID && !key(iCalUID))) return UNKNOWN;
      const useId = google && key(eventId);
      const useUid = key(iCalUID) && (!google || uids.size > 0 || !count);
      if (!useId && !useUid) return "UNLINKED";
      const a = useId && ids.get(eventId), b = useUid && uids.get(iCalUID);
      if (!a && !b) return "NOT_SEEN";
      if (useId && useUid && a !== b) return UNKNOWN;
      const item = a || b;
      if (item.unsupported) return UNKNOWN;
      if (item.cancelled) return "CANCELLED";
      if (!item.confirmed || !item.date) return UNKNOWN;
      try {
        const desired = instant(start);
        if (!item.time) item.time = google ? instant(item.date) : calendarTime(item.date,item.zone,formats);
        return item.time === desired ? "MATCH" : "WRONG_TIME";
      } catch { return UNKNOWN; }
    };
  };
})();
