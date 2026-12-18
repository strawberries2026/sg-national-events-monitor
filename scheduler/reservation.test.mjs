import test from 'node:test';
import assert from 'node:assert/strict';
import {reserveRecovery} from './reservation.mjs';
const now=Date.parse('2026-12-16T12:00:00Z');
const ago=m=>new Date(now-m*60000).toISOString();
// Synthetic serializable storage: staged writes commit only when the callback succeeds.
function storage(initial, failure){
  let value=initial, tail=Promise.resolve(), writes=0;
  return {
    snapshot:()=>({value,writes}),
    transaction(fn){
      const run=tail.then(async()=>{
        if(failure==='transaction')throw Error('synthetic transaction failure');
        let staged=value,pending=false;
        const result=await fn({
          async get(key){assert.equal(key,'lastAttempt');if(failure==='get')throw Error('synthetic read failure');return staged;},
          async put(key,next){assert.equal(key,'lastAttempt');if(failure==='put')throw Error('synthetic write failure');staged=next;pending=true;}
        });
        if(failure==='commit')throw Error('synthetic commit failure');
        if(pending){value=staged;writes++;}
        return result;
      });
      tail=run.catch(()=>{});
      return run;
    }
  };
}
test('first reservation persists timestamp',async()=>{
 const s=storage();assert.deepEqual(await reserveRecovery(s,now),{allowed:true,reason:'reserved'});
 assert.deepEqual(s.snapshot(),{value:new Date(now).toISOString(),writes:1});
});
test('32 simultaneous attempts admit exactly one',async()=>{
 const s=storage();const attempts=await Promise.all(Array.from({length:32},()=>reserveRecovery(s,now)));
 assert.equal(attempts.filter(x=>x.allowed).length,1);assert.equal(attempts.filter(x=>x.reason==='cooldown').length,31);assert.equal(s.snapshot().writes,1);
});
test('cooldown just below boundary does not change history',async()=>{
 const s=storage(ago(29.999));const r=await reserveRecovery(s,now);assert.equal(r.allowed,false);assert.equal(r.reason,'cooldown');assert.ok(r.remainingMs>0);assert.equal(s.snapshot().writes,0);
});
test('exact boundary allows next reservation',async()=>{
 const s=storage(ago(30));assert.equal((await reserveRecovery(s,now)).allowed,true);assert.equal(s.snapshot().value,new Date(now).toISOString());
});
for(const value of [null,'corrupt',ago(-1),123])test('invalid stored history fails closed: '+String(value),async()=>{
 const s=storage(value);assert.deepEqual(await reserveRecovery(s,now),{allowed:false,reason:'invalid_history'});assert.equal(s.snapshot().writes,0);
});
for(const failure of ['transaction','get','put','commit'])test('storage '+failure+' failure blocks recovery',async()=>{
 const s=storage(undefined,failure);assert.deepEqual(await reserveRecovery(s,now),{allowed:false,reason:'storage_failure'});assert.equal(s.snapshot().writes,0);
});
for(const time of [NaN,Infinity,9e15])test('invalid clock fails before touching storage: '+String(time),async()=>{
 assert.deepEqual(await reserveRecovery({transaction(){assert.fail('storage accessed');}},time),{allowed:false,reason:'invalid_clock'});
});
test('missing storage fails closed',async()=>assert.deepEqual(await reserveRecovery(undefined,now),{allowed:false,reason:'storage_failure'}));
