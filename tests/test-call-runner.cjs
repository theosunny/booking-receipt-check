const test=require('node:test'), assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../examples/calls',name),'utf8');
const current=JSON.parse(read('after.json')),previous=JSON.parse(read('before.json')),calendar=read('calendar.ics');
function run(data){
 return spawnSync(process.execPath,[path.join(__dirname,'../scripts/review-calls.cjs')],{input:JSON.stringify(data),encoding:'utf8',timeout:4000});
}
test('new evidence issue remains visible when total improves',()=>{
 const v=run({current,previous,calendar,sameOrder:true});assert.equal(v.status,1);
 const report=JSON.parse(v.stdout);assert.deepEqual(report.comparison.newReview,[5]);assert.deepEqual(report.comparison.nowMatched,[1,2,3,4]);assert.equal(report.counts.MATCH,5);
 assert.doesNotMatch(v.stdout,/example.invalid|2031-05|tool_call_id/);
});
test('refuses unmatched sets or unconfirmed order',()=>{
 for(const pair of [{current,previous,calendar},{current,previous:previous.slice(1),calendar,sameOrder:true},{current:'secret@private.invalid'}]){
  const out=run(pair);assert.equal(out.status,2);assert.equal(out.stdout,'');assert.doesNotMatch(out.stderr,/private.invalid/);
 }
});
test('checks calendar only if supplied',()=>{
 assert.equal(run({current:current[0],calendar}).status,0);
 assert.equal(JSON.parse(run({current:current[0]}).stdout).results[0].verdict,'UNLINKED');
});
