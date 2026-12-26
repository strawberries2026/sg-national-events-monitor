import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateRecovery} from './recovery-preview.mjs';
const now=Date.parse('2026-12-16T12:00:00Z');
const stale=new Date(now-31*60000).toISOString(),fresh=new Date(now-5*60000).toISOString();
const idle={state:'no_active_run_observed'},active={state:'active'},unknown={state:'unknown'};
function fakeStorage(value,fail=false){
 let tail=Promise.resolve(),writes=0;
 return {writes:()=>writes,transaction(fn){
  const run=tail.then(async()=>{
   if(fail)throw Error('synthetic storage failure');
   let staged=value,put=false;
   const r=await fn({get:async()=>staged,put:async(k,v)=>{staged=v;put=true;}});
   if(put){value=staged;writes++;}
   return r;
  });tail=run.catch(()=>{});return run;
 }};
}
function setup({snapshots=[stale],states=[idle],storage=fakeStorage(),clock=()=>now}={}){
 let reads=0,checks=0;
 const next=(arr,i)=>arr[Math.min(i,arr.length-1)];
 return {storage,counts:()=>({reads,checks}),options:{
   clock,storage,readSnapshot:async()=>{const x=next(snapshots,reads++);if(x instanceof Error)throw x;return x;},
   readWorkflowState:async()=>{const x=next(states,checks++);if(x instanceof Error)throw x;return x;}
 }};
}
const check=(r,action,reason,reserved=false)=>assert.deepEqual(r,{action,reason,reserved,dispatchPerformed:false});
test('fresh snapshot does not query workflows or reserve',async()=>{const f=setup({snapshots:[fresh]});check(await simulateRecovery(f.options),'wait','fresh_snapshot');assert.deepEqual(f.counts(),{reads:1,checks:0});assert.equal(f.storage.writes(),0);});
test('stale idle workflow becomes simulation candidate after two checks',async()=>{const f=setup();check(await simulateRecovery(f.options),'simulated_recovery_candidate','checks_passed',true);assert.deepEqual(f.counts(),{reads:2,checks:2});assert.equal(f.storage.writes(),1);});
test('active primary blocks first attempt',async()=>{const f=setup({states:[active]});check(await simulateRecovery(f.options),'wait','workflow_active');assert.equal(f.storage.writes(),0);});
test('unknown state fails closed',async()=>{const f=setup({states:[unknown]});check(await simulateRecovery(f.options),'review','workflow_state_unknown');assert.equal(f.storage.writes(),0);});
test('unexpected status fails closed',async()=>{const f=setup({states:[{state:'unexpected'}]});check(await simulateRecovery(f.options),'review','workflow_state_unknown');});
test('read failure does not reserve',async()=>{const f=setup({snapshots:[Error('secret-like fixture')]});check(await simulateRecovery(f.options),'review','read_failed');assert.equal(f.storage.writes(),0);});
test('workflow read failure does not reserve',async()=>{const f=setup({states:[Error('network')]});check(await simulateRecovery(f.options),'review','read_failed');assert.equal(f.storage.writes(),0);});
for(const v of [undefined,null,'yesterday','2026-02-30T12:00:00Z','2026-12-17T12:00:00Z','2026-12-16T24:00:00Z'])test('invalid snapshot fails closed: '+String(v),async()=>{const f=setup({snapshots:[v]});check(await simulateRecovery(f.options),'review','invalid_timestamp');assert.equal(f.storage.writes(),0);});
test('invalid clock fails closed',async()=>{const f=setup({clock:()=>NaN});check(await simulateRecovery(f.options),'review','invalid_clock');});
test('cooldown blocks another candidate',async()=>{const f=setup({storage:fakeStorage(new Date(now-10*60000).toISOString())});check(await simulateRecovery(f.options),'wait','cooldown');assert.equal(f.storage.writes(),0);});
test('storage failure prevents simulation candidate',async()=>{const f=setup({storage:fakeStorage(undefined,true)});check(await simulateRecovery(f.options),'review','storage_failure');});
test('fresh snapshot after reservation blocks candidate',async()=>{const f=setup({snapshots:[stale,fresh]});check(await simulateRecovery(f.options),'wait','fresh_snapshot',true);assert.equal(f.storage.writes(),1);});
test('active primary observed after reservation blocks candidate',async()=>{const f=setup({states:[idle,active]});check(await simulateRecovery(f.options),'wait','workflow_active',true);});
test('unknown state after reservation blocks candidate',async()=>{const f=setup({states:[idle,unknown]});check(await simulateRecovery(f.options),'review','workflow_state_unknown',true);});
test('recheck read failure retains cooldown',async()=>{const f=setup({snapshots:[stale,Error('network')]});check(await simulateRecovery(f.options),'review','read_failed',true);assert.equal(f.storage.writes(),1);});
test('32 simulated recovery requests admit only one candidate',async()=>{const storage=fakeStorage();const attempts=await Promise.all(Array.from({length:32},()=>simulateRecovery(setup({storage}).options)));assert.equal(attempts.filter(x=>x.action==='simulated_recovery_candidate').length,1);assert.equal(attempts.filter(x=>x.reason==='cooldown').length,31);assert.ok(attempts.every(x=>x.dispatchPerformed===false));assert.equal(storage.writes(),1);});
test('no dispatch capability even if a callback is supplied',async()=>{const f=setup();check(await simulateRecovery({...f.options,dispatch(){assert.fail('dispatch called');}}),'simulated_recovery_candidate','checks_passed',true);});
test('missing dependencies fail closed',async()=>check(await simulateRecovery(),'review','read_failed'));
