import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {assess,evaluateScenario,scenarioNames} from './worker.mjs';
const NOW='2026-12-27T14:00:00Z', base=Date.parse(NOW), at=m=>new Date(base-m*60000).toISOString();
const report=m=>({status:'available',updatedAt:at(m)});
const runs=(...items)=>({status:'available',runs:items.map(([m,state])=>({dispatchedAt:at(m),state}))});
const input=(published=report(5),workflow=runs([5,'success']),repository=report(5))=>({observedAt:NOW,published,workflow,repository});
const states = {
 normal:['recent','recent','aligned','success'],
 gap:['overdue','overdue','aligned','success'],
 failure:['overdue','recent','aligned','failure'],
 pending:['recent','recent','aligned','in_progress'],
 publication_pending:['overdue','recent','awaiting_publication','success'],
 publication_lag:['overdue','recent','possible_lag','success'],
 unreachable:['unavailable','recent','not_assessed','success'],
 unknown:['overdue','unknown','not_assessed',null],
 clock:['clock_mismatch','recent','not_assessed','success'],
 recovery:['recent','recent','aligned','success']
};
for(const name of scenarioNames)test('scenario '+name,()=>{
 const d=evaluateScenario(name);
 assert.deepEqual([d.snapshot.state,d.dispatch.state,d.publication.state,d.dispatch.latestRunStatus],states[name]);
 assert.equal(d.mode,'synthetic_only');
 assert.match(d.limitation,/No live collection/);
});
test('strict 30- and 60-minute freshness and dispatch boundaries',()=>{
 for(const [m,s] of [[0,'recent'],[30,'recent'],[30.001,'delayed'],[60,'delayed'],[60.001,'overdue']]){
  const result=assess(input(report(m),runs([m,'success']),report(m)));assert.equal(result.snapshot.state,s);assert.equal(result.dispatch.state,s);
 }
});
test('all recent successful runs can still have large historical gaps',()=>{
 const result=evaluateScenario('recovery');
 assert.equal(result.dispatch.state,'recent');assert.equal(result.dispatch.largestGapMinutes,446);assert.equal(result.dispatch.sampleCount,3);
});
test('gap metrics sort unsorted runs, calculate median, and preserve latest outcome',()=>{
 const result=assess(input(report(5),runs([70,'success'],[5,'queued'],[30,'cancelled'],[45,'failure'])));
 assert.equal(result.dispatch.latestRunStatus,'queued');assert.equal(result.dispatch.latestDispatchAt,at(5));assert.equal(result.dispatch.medianGapMinutes,25);assert.equal(result.dispatch.largestGapMinutes,25);
});
test('failure or cancelled result never implies a source outage',()=>{
 for(const v of ['failure','cancelled','timed_out','skipped']){
  const d=assess(input(report(5),runs([5,v]),report(5)));assert.equal(d.snapshot.state,'recent');assert.equal(d.dispatch.latestRunStatus,v);assert.equal(d.publication.state,'aligned');
 }
});
test('publication equality is not freshness and future observation never treated healthy',()=>{
 const d=assess(input(report(90),runs([91,'success']),report(90)));
 assert.equal(d.snapshot.state,'overdue');assert.equal(d.publication.state,'aligned');
 const invalid=assess(input(report(5),runs([5,'success']),report(-1)));assert.equal(invalid.publication.state,'invalid');
});
test('publication grace boundary is exact and public-newer is not labelled aligned',()=>{
 assert.equal(assess(input(report(90),runs([5,'success']),report(10))).publication.state,'awaiting_publication');
 assert.equal(assess(input(report(90),runs([5,'success']),report(10.001))).publication.state,'possible_lag');
 assert.equal(assess(input(report(1),runs([5,'success']),report(10))).publication.state,'public_ahead');
});
test('invalid or future published timestamps cannot become a green status',()=>{
 for(const t of ['2026-02-30T00:00:00Z','2026-12-27','2026-12-27T00:00:00+08:00','garbage',null]){
  const d=assess(input({status:'available',updatedAt:t}));assert.equal(d.snapshot.state,'invalid');assert.equal(d.publication.state,'not_assessed');
 }
 assert.equal(assess(input(report(-1))).snapshot.state,'clock_mismatch');
});
test('strict observation timestamp and missing input fail closed',()=>{
 for(const x of [undefined,null,{}, {observedAt:'2026-02-30T00:00:00Z'},{observedAt:'bad'}])assert.equal(assess(x).state,'invalid_observation');
});
test('invalid, duplicate, future or oversized run evidence cannot report recent',()=>{
 const duplicates=runs([5,'success'],[5,'failure']),oversized=runs(...Array.from({length:11},(_,i)=>[i+1,'success']));
 for(const w of [duplicates,oversized,runs([-1,'success']),runs([1,'arbitrary']),{status:'available',runs:[null]},{status:'available',runs:{}},{status:'malformed'}]){
  const result=assess(input(report(5),w));assert.equal(result.dispatch.state,'invalid');assert.equal(result.dispatch.latestRunStatus,null);
 }
});
test('empty and unavailable workflow evidence are explicitly distinct',()=>{
 assert.equal(assess(input(report(5),runs())).dispatch.state,'no_history');
 assert.equal(assess(input(report(5),{status:'unavailable'})).dispatch.state,'unknown');
});
const fetchLocal=(path,method='GET')=>worker.fetch(new Request('https://synthetic.invalid'+path,{method}));
test('all ten HTML and JSON scenarios are reachable and deterministic', async()=>{
 for(const name of scenarioNames){
  const h=await fetchLocal('/?scenario='+name),j=await fetchLocal('/health?scenario='+name);
  assert.equal(h.status,200);assert.equal(j.status,200);
  const body=await h.text(),data=await j.json();
  assert.match(body,/REHEARSAL ONLY/);assert.match(body,/Synthetic, fixed test metadata/);assert.match(body,/aria-current="page"/);
  assert.deepEqual(data,evaluateScenario(name));
  assert.doesNotMatch(body,/<script|<iframe|https?:\/\//i);
 }
});
test('security headers and media types on all responses',async()=>{
 for(const [path,method,status] of [['/','GET',200],['/health','GET',200],['/unlisted','GET',404],['/?unknown=1','GET',400],['/','POST',405]]){
  const r=await fetchLocal(path,method);assert.equal(r.status,status);
  assert.equal(r.headers.get('Cache-Control'),'no-store');assert.equal(r.headers.get('X-Content-Type-Options'),'nosniff');assert.equal(r.headers.get('X-Robots-Tag'),'noindex, nofollow');
  assert.match(r.headers.get('Content-Security-Policy'),/default-src 'none'/);assert.equal(r.headers.get('Set-Cookie'),null);
 }
});
test('reject non-GET, duplicate, unknown and injected query values without reflection',async()=>{
 for(const m of ['HEAD','POST','PUT','DELETE','OPTIONS'])assert.equal((await fetchLocal('/health',m)).status,405);
 for(const p of ['/?scenario=normal&scenario=gap','/?scenario=normal&extra=1','/?scenario=__proto__','/?scenario=','/?scenario=%3Cscript%3E','/health?url=https%3A%2F%2Funtrusted.invalid']){
  const r=await fetchLocal(p);assert.equal(r.status,400);assert.doesNotMatch(await r.text(),/<script>|untrusted\.invalid/);
 }
});
test('outbound network is never used and scheduled handler is absent',async()=>{
 const original=globalThis.fetch;let calls=0;globalThis.fetch=()=>{calls++;throw Error('External network blocked in rehearsal')};
 try{
  for(const name of scenarioNames){assert.equal((await fetchLocal('/health?scenario='+name)).status,200);assert.equal((await fetchLocal('/?scenario='+name)).status,200)}
  assert.equal(calls,0);assert.equal(worker.scheduled,undefined);assert.equal(Object.keys(worker).join(','),'fetch');
 }finally{globalThis.fetch=original}
});
