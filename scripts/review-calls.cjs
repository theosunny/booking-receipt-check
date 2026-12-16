/** One local request on stdin. Never read file paths given by an untrusted caller. */
'use strict';
require('./call-reader.js');
require('./calendar-proof.js');
require('./call-audit.js');
const chunks=[];
let size=0;
process.stdin.on('data',part=>{
  size+=part.length;
  if(size>32*1024*1024) { process.stderr.write('Input too large. Maximum 32 MiB.\n');process.exit(2) }
  chunks.push(part);
});
process.stdin.on('end',()=>{
  try{
    const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    const {current,previous,calendar='',customName='',sameOrder=false}=input;
    if(!current||typeof calendar!=='string'||typeof customName!=='string'||previous!==undefined&&sameOrder!==true)throw Error();
    const now=globalThis.auditBookingCalls(current,calendar,customName);
    if(previous!==undefined){
      const prior=globalThis.auditBookingCalls(previous,calendar,customName);
      if(now.results.length!==prior.results.length)throw Error();
      now.comparison={by:'same-order test cases declared by caller',previousCounts:prior.counts,newReview:[],nowMatched:[]};
      now.results.forEach((r,i)=>{
        r.previous=prior.results[i].verdict;
        if(r.previous==='MATCH'&&r.verdict!=='MATCH')now.comparison.newReview.push(i+1);
        if(r.previous!=='MATCH'&&r.verdict==='MATCH')now.comparison.nowMatched.push(i+1);
      });
    }
    now.scope='MATCH checks only the requested start against a linked active event. Speech, unique execution and delivery remain unverified.';
    process.stdout.write(JSON.stringify(now)+'\n');
    process.exitCode=now.counts.MATCH===now.results.length?0:1;
  }catch{
    process.stderr.write('Cannot verify input. Use supported call records. Comparison needs equal, ordered cases and sameOrder set to true.\n');
    process.exitCode=2;
  }
});
