// Local evidence checks. A link to an event cannot prove that a second event is absent.
(() => {
  "use strict";
  const NAMES = new Set([
    'bookappointmentcal','bookappointment','createappointment','scheduleappointment',
    'createbooking','bookmeeting','schedulemeeting','bookslot','createevent',
    'googlecalendarcreateevent','createcalendarevent','bookcalendarevent','createappointmentcal',
    'addcalendarevent','googlecalendarcreateeventtool','makebooking','reserveappointment'
  ]);
  const normalize = s => s.toLowerCase().replace(/[ _.-]/g,'');
  function explicitConfirmation(text) {
    const phrases = text.toLowerCase().replace(/[’]/g,"'").split(/(?<=[.!?。！？;；\n])/u);
    for (let part of phrases) {
      part = part.trim().replace(/\bmay(?=\s+\d{1,2}\b)/g,'month').replace(/,\s*you can .+$/, '');
      if (/\b(?:when|until|before|after|as soon as|you said|you told|you asked|you say|it says|did you say|assuming|in case|suppose|imagine|whether)\b|一旦|(?:预约成功|预约确认|预约好了|预约完成)(?:以后|之后|后|时|的话)|您说|你说|若|假如|还未|将为|没(?:有)?预约/.test(part))continue;
      if (!part || /[?？]|\b(?:no|not|never|if|once|unless|cannot|can|will|might|may|would|could|whether|should|haven't|can't|isn't|wasn't|couldn't|didn't|don't|hasn't|unable|failed|pending|almost|previously|cancelled|canceled|example)\b|n['’]t\b|不|未|没有|没能|还没|无法|取消|失败|如果|是否|吗|稍后|将会|可能|待确认|例如|假设/.test(part)) continue;
      if (/\b(?:your|the) (?:appointment|booking|meeting|reservation|visit|slot)(?:'s| is| was| has been) (?:now |all |successfully )?(?:confirmed|scheduled|booked|reserved)\b|\b(?:i've|we've|i have|we have|i|we) (?:now |successfully )?(?:confirmed|booked|scheduled) (?:you|your (?:appointment|booking|meeting)|the appointment)\b|\byou(?:'re| are) (?:now |all )?(?:booked|scheduled) (?:in|for|at|on)\b|\b(?:appointment|booking|reservation) (?:is )?(?:confirmed|successfully booked)\b/.test(part)) return true;
      if (/预约(?:已经|已|确认|现已)?(?:成功|确认了|安排好了|好了|完成了|确认成功)|已(?:经)?(?:为|帮|给)?(?:您|你)?(?:成功)?(?:预约|预订|约好|订好|安排好)(?:了|成功|好了)|(?:您的|你的)预约已确认/.test(part)) return true;
    }
    return false;
  }
  const record = v => !!v && typeof v==='object' && !Array.isArray(v);
  const field = (obj,names) => {
    for(const name of names) if(typeof obj?.[name]==='string' && obj[name].trim()) return obj[name].trim();
    return '';
  };
  function startOf(obj){
    const start=field(obj,['start','startTime','start_time','startDateTime','start_datetime','start_date_time','appointment_time','appointmentTime']) || field(obj?.start,['dateTime']);
    return /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d)$/.test(start)?start:'';
  }
  function links(obj) {
    // Never treat a tool invocation ID or an arbitrary booking ID as an event ID.
    const ids=new Set(),uids=new Set();
    for(const entry of [obj,obj.event,obj.data,obj.data?.event,obj.result,obj.result?.event]){
      if(!record(entry))continue;
      for(const key of ['eventId','event_id','googleCalendarEventId','calendarEventId']){
        const id=field(entry,[key]);if(id)ids.add(id);
      }
      if(entry.kind==='calendar#event' && field(entry,['id']))ids.add(field(entry,['id']));
      for(const key of ['iCalUID','icalUid','ical_uid','iCalUid']){
        const id=field(entry,[key]);if(id)uids.add(id);
      }
    }
    return {eventId:[...ids][0]||'',iCalUID:[...uids][0]||'',conflict:ids.size>1||uids.size>1};
  }
  function audit(call,lookup,customName) {
    const {provider,events}=call;
    const claims=[],invocations=[],tools=new Map(),responses=new Map();
    const collect=(map,id,event)=>{if(!map.has(id))map.set(id,[]);map.get(id).push(event)};
    for(let i=0;i<events.length;i++){
      const e=events[i];
      if(e.kind==='speech'&&explicitConfirmation(e.text))claims.push(i);
      if(e.kind==='invoke'){
        collect(tools,e.id,i);
        if(NAMES.has(normalize(e.name))||NAMES.has(normalize(e.type))||
          (customName&&e.name.toLowerCase()===customName.toLowerCase()))invocations.push(i);
      }
      if(e.kind==='result')collect(responses,e.id,i);
    }
    const first=claims[0],pos=invocations[0],invoke=events[pos];
    const paired=invoke?.id ? responses.get(invoke.id)||[] : [];
    const end=paired[0],result=events[end];
    const report=verdict=>({provider,verdict,confirmations:claims.length,attempts:invocations.length,
      confirmationStep:first===undefined?null:first+1,actionStep:pos===undefined?null:pos+1,
      resultStep:paired.length===1?end+1:null});
    if(!claims.length)return report('NO_CLAIM');
    if(!invoke)return report('NO_CALL');
    if(invocations.length>1) {
      const distinct=new Set(invocations.map(i=>events[i].id).filter(Boolean));
      return report(distinct.size>=2?'MULTIPLE':'AMBIGUOUS');
    }
    if(pos>first)return report('EARLY');
    if(!invoke.id || tools.get(invoke.id).length!==1 || paired.length>1 || end<pos)return report('AMBIGUOUS');
    if(!result)return report('UNKNOWN');
    if(end>first)return report('EARLY');
    if(result.success===false || /^(?:error|failed|timeout|timed out|failure)\b/i.test(result.text.trim()))return report('FAILED');
    const explicitEvent=result.data.kind==='calendar#event' && result.data.status==='confirmed' && field(result.data,['id']);
    if(result.success!==true && !explicitEvent)return report('UNKNOWN');
    if(claims.length>1)return report('AMBIGUOUS');
    const ref=links(result.data);
    if(ref.conflict)return report('AMBIGUOUS');
    if(!lookup||!(ref.eventId||ref.iCalUID))return report('UNLINKED');
    const start=startOf(invoke.args);
    if(!start)return report('AMBIGUOUS');
    return report(lookup({eventId:ref.eventId,iCalUID:ref.iCalUID,start}));
  }
  globalThis.auditBookingCalls=function(input, calendarText='',customName=''){
    if(typeof calendarText!=='string'||typeof customName!=='string'||customName.length>96)throw Error('Check input format.');
    const calls=globalThis.readBookingCalls(input);
    if(!calls.length||calls.length>1000||calls.some(c=>c.events.length>10000))throw Error('Use up to 1,000 calls and 10,000 entries per call.');
    const lookup=calendarText.trim()?globalThis.bookingCalendar(calendarText):null;
    const results=calls.map(call=>audit(call,lookup,customName.trim()));
    const counts={};
    for(const r of results)counts[r.verdict]=(counts[r.verdict]||0)+1;
    return {schema:'booking-call-review-v1',counts,results};
  };
})();
