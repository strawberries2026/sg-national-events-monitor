import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker,{readSnapshot,runCloudflarePreview,runPreviewTick,RecoveryPreview,trialGate} from './cloudflare-preview.mjs';
const now=Date.parse('2026-12-16T12:00:00Z'),stamp=new Date(now-31*60000).toISOString();
const snapshot='https://raw.githubusercontent.com/strawberries2026/sg-national-events-monitor/main/data/events.json';
const api='https://api.github.com/repos/strawberries2026/sg-national-events-monitor/actions/workflows/refresh-events.yml/runs';
const trial={WATCHDOG_PREVIEW_ENABLED:'true',WATCHDOG_TRIAL_START_UTC:new Date(Date.now()-60000).toISOString(),WATCHDOG_TRIAL_END_UTC:new Date(Date.now()+3600000).toISOString()};
const fixture=(data,status=200)=>Response.json(data,{status});
test('configuration cannot activate automatically or publish HTTP endpoint',()=>{
 const c=JSON.parse(fs.readFileSync(new URL('./wrangler.preview.json',import.meta.url),'utf8'));
 assert.equal(c.workers_dev,false);assert.equal(c.preview_urls,false);assert.deepEqual(c.triggers.crons,[]);assert.equal(c.vars.WATCHDOG_PREVIEW_ENABLED,'false');assert.deepEqual(c.migrations[0].new_sqlite_classes,['RecoveryPreview']);assert.ok(!c.routes&&!c.route);assert.ok(!('GITHUB_READ_TOKEN' in c.vars));
});
test('public HTTP endpoint rejects all methods',()=>{for(const method of ['GET','POST','PUT','DELETE'])assert.equal(worker.fetch(new Request('https://public.example/',{method})).status,404);});
test('disabled preview never accesses binding',async()=>{const r=await runPreviewTick({WATCHDOG_PREVIEW_ENABLED:'false',get RECOVERY_PREVIEW(){assert.fail('binding accessed');}});assert.equal(r.reason,'preview_disabled');});
test('boolean true does not activate preview',async()=>assert.equal((await runPreviewTick({WATCHDOG_PREVIEW_ENABLED:true})).reason,'preview_disabled'));
test('missing token avoids storage and network',async()=>{assert.equal((await runCloudflarePreview(undefined,'',()=>assert.fail('network'))).reason,'missing_credentials');assert.equal((await runPreviewTick({...trial})).reason,'missing_credentials');});
test('snapshot request is fixed, read-only and unauthenticated',async()=>{const r=await readSnapshot(async(url,opts)=>{assert.equal(url,snapshot);assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');assert.equal(opts.cache,'no-store');assert.equal(opts.headers,undefined);return fixture({updated_at:stamp,events:[]});});assert.equal(r,stamp);});
for(const [name,response] of [['HTTP',()=>fixture({},500)],['redirect',()=>new Response(null,{status:302,headers:{Location:'https://example.com/'}})],['bad schema',()=>fixture({updated_at:stamp})],['oversized',()=>new Response(' '.repeat(512*1024+1))],['malformed',()=>new Response('not json')]])test('snapshot '+name+' rejected',async()=>assert.rejects(readSnapshot(async()=>response())));
test('simulation uses only pinned GETs, strips token from public snapshot',async()=>{
 let value,writes=0;const calls=[];
 const storage={transaction:fn=>fn({get:async()=>value,put:async(k,v)=>{value=v;writes++;}})};
 const r=await runCloudflarePreview(storage,'synthetic',async(url,opts)=>{
   calls.push(url);assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');
   if(url===snapshot){assert.equal(opts.headers,undefined);return fixture({updated_at:stamp,events:[]});}
   assert.equal(url.split('?')[0],api);assert.equal(opts.headers.Authorization,'Bearer synthetic');assert.equal(opts.headers['User-Agent'],'SG-National-Events-Watchdog-Preview');
   return fixture({total_count:0,workflow_runs:[]});
 },()=>now);
 assert.equal(r.action,'simulated_recovery_candidate');assert.equal(r.dispatchPerformed,false);assert.equal(calls.length,12);assert.equal(writes,1);
});
test('one named object, internal-only POST',async()=>{
 const seen=[];const env={...trial,GITHUB_READ_TOKEN:'synthetic',RECOVERY_PREVIEW:{idFromName:name=>{seen.push(name);return 123;},get:id=>{assert.equal(id,123);return{fetch:async(url,opts)=>{assert.equal(url,'https://watchdog.internal/preview');assert.equal(opts.method,'POST');return fixture({action:'wait',reason:'fresh_snapshot',reserved:false,dispatchPerformed:false});}};}}};
 assert.equal((await runPreviewTick(env)).reason,'fresh_snapshot');assert.deepEqual(seen,['scheduler-preview-v1']);
});
test('invalid object result fails closed',async()=>{const env={...trial,GITHUB_READ_TOKEN:'synthetic',RECOVERY_PREVIEW:{idFromName:()=>1,get:()=>({fetch:async()=>fixture({dispatchPerformed:true})})}};assert.equal((await runPreviewTick(env)).reason,'invalid_object_response');});
test('object failure fails closed without leaking error',async()=>{const r=await runPreviewTick({...trial,GITHUB_READ_TOKEN:'synthetic',RECOVERY_PREVIEW:{idFromName(){throw Error('secret');}}});assert.equal(r.reason,'object_unavailable');assert.equal(r.dispatchPerformed,false);});
test('durable object rejects arbitrary routes and disabled preview',async()=>{const obj=new RecoveryPreview({},{});assert.equal((await obj.fetch(new Request('https://watchdog.internal/other',{method:'POST'}))).status,404);assert.equal((await obj.fetch(new Request('https://watchdog.internal/preview'))).status,404);assert.equal((await (await obj.fetch(new Request('https://watchdog.internal/preview',{method:'POST'}))).json()).reason,'preview_disabled');});

const clock=Date.parse('2026-12-17T00:00:00Z');
const window=(start,end)=>({WATCHDOG_PREVIEW_ENABLED:'true',WATCHDOG_TRIAL_START_UTC:new Date(start).toISOString(),WATCHDOG_TRIAL_END_UTC:new Date(end).toISOString()});
test('trial start and end boundaries',()=>{
 const env=window(clock,clock+86400000);
 assert.equal(trialGate(env,clock-1).reason,'trial_not_started');
 assert.equal(trialGate(env,clock),null);assert.equal(trialGate(env,clock+86399999),null);
 assert.equal(trialGate(env,clock+86400000).reason,'trial_expired');
});
test('missing or malformed or excessive trial window fails closed',()=>{
 for(const env of [{WATCHDOG_PREVIEW_ENABLED:'true'},window(clock,clock),window(clock,clock-1),window(clock,clock+86400001),{...window(clock,clock+1000),WATCHDOG_TRIAL_START_UTC:'2026-02-30T00:00:00.000Z'}])assert.equal(trialGate(env,clock).reason,'invalid_trial_window');
 assert.equal(trialGate(window(clock,clock+1000),NaN).reason,'invalid_clock');
});
test('expired trial does not access token or binding',async()=>{
 const env={...window(Date.now()-10000,Date.now()-1000),get GITHUB_READ_TOKEN(){assert.fail('token accessed');},get RECOVERY_PREVIEW(){assert.fail('binding accessed');}};
 assert.equal((await runPreviewTick(env)).reason,'trial_expired');
 const obj=new RecoveryPreview({get storage(){assert.fail('storage accessed');}},env);
 const result=await (await obj.fetch(new Request('https://watchdog.internal/preview',{method:'POST'}))).json();
 assert.equal(result.reason,'trial_expired');assert.equal(result.dispatchPerformed,false);
});

test('incident window accepts exact UTC seconds and millisecond forms',()=>{
 const now=Date.parse('2026-12-20T00:00:00Z');
 for(const suffix of ['Z','.000Z']){
  const env={WATCHDOG_PREVIEW_ENABLED:'true',WATCHDOG_TRIAL_START_UTC:'2026-12-19T04:00:00'+suffix,WATCHDOG_TRIAL_END_UTC:'2026-12-20T04:00:00'+suffix};
  assert.equal(trialGate(env,now),null);
  assert.equal(trialGate(env,Date.parse('2026-12-20T04:00:00Z')).reason,'trial_expired');
 }
});
test('invalid trial inputs produce fixed diagnostics without exposing raw values',()=>{
 const base=window(clock,clock+1000);
 const cases=[
  ['START',undefined,'start_missing'],['END','','end_missing'],
  ['START',123,'start_not_text'],['END',true,'end_not_text'],
  ['START',base.WATCHDOG_TRIAL_START_UTC+' ','start_whitespace'],
  ['END','\u200B'+base.WATCHDOG_TRIAL_END_UTC,'end_whitespace'],
  ['END',base.WATCHDOG_TRIAL_END_UTC+'\n','end_whitespace'],
  ['START','sensitive-raw-value','start_format'],
  ['END','2026-12-17T00:00:01+00:00','end_format'],
  ['START','2026-02-30T00:00:00.000Z','start_invalid_date'],
  ['END',base.WATCHDOG_TRIAL_START_UTC,'end_not_after_start'],
  ['END',new Date(clock+86400001).toISOString(),'duration_exceeds_24h']
 ];
 for(const [field,value,trialIssue] of cases){
  const env={...base,['WATCHDOG_TRIAL_'+field+'_UTC']:value};
  const result=trialGate(env,clock);
  assert.deepEqual(result,{action:'review',reason:'invalid_trial_window',reserved:false,dispatchPerformed:false,trialIssue,gateStage:'worker'});
  assert.ok(!JSON.stringify(result).includes('sensitive-raw-value'));
 }
});
test('invalid config does not access credential or binding',async()=>{
 const env={...trial,WATCHDOG_TRIAL_START_UTC:'bad',get GITHUB_READ_TOKEN(){assert.fail('token accessed');},get RECOVERY_PREVIEW(){assert.fail('binding accessed');}};
 assert.equal((await runPreviewTick(env)).trialIssue,'start_format');
});
test('durable object validation identifies its stage without reading credentials or storage',async()=>{
 const obj=new RecoveryPreview({get storage(){assert.fail('storage accessed');}},{...trial,WATCHDOG_TRIAL_END_UTC:'bad',get GITHUB_READ_TOKEN(){assert.fail('token accessed');}});
 const result=await (await obj.fetch(new Request('https://watchdog.internal/preview',{method:'POST'}))).json();
 assert.deepEqual(result,{action:'review',reason:'invalid_trial_window',reserved:false,dispatchPerformed:false,trialIssue:'end_format',gateStage:'durable_object'});
});
test('worker forwards only allowlisted durable object diagnostic metadata',async()=>{
 for(const diagnostic of ['end_format','sensitive-raw-value']){
  const env={...trial,GITHUB_READ_TOKEN:'synthetic',RECOVERY_PREVIEW:{idFromName:()=>1,get:()=>({fetch:async()=>fixture({action:'review',reason:'invalid_trial_window',reserved:false,dispatchPerformed:false,trialIssue:diagnostic,gateStage:'durable_object',secret:'never log'})})}};
  const result=await runPreviewTick(env);
  assert.equal(result.trialIssue,diagnostic==='end_format'?diagnostic:undefined);
  assert.equal(result.gateStage,diagnostic==='end_format'?'durable_object':undefined);
  assert.equal(result.dispatchPerformed,false);
  assert.ok(!JSON.stringify(result).includes('never log'));
  assert.ok(!JSON.stringify(result).includes('sensitive-raw-value'));
 }
});
