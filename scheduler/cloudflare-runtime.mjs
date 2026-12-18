// Local workerd integration: no Cloudflare deployment, live credentials or outbound network.
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,createFetchMock} from 'miniflare';
import {runPreviewTick} from './cloudflare-preview.mjs';

const directory=dirname(fileURLToPath(import.meta.url));
const temp=await mkdtemp(join(tmpdir(),'sg-watchdog-runtime-'));
const stamp=new Date(Date.now()-45*60000).toISOString();
const fakeToken='synthetic-local-only';
let mf;
const window={WATCHDOG_TRIAL_START_UTC:new Date(Date.now()-60000).toISOString(),WATCHDOG_TRIAL_END_UTC:new Date(Date.now()+3600000).toISOString()};
async function start({enabled='true',mode='idle',persist=join(temp,'main'),trial=window}={}){
  const mock=createFetchMock();
  mock.disableNetConnect();
  if(mode!=='blocked'){
    mock.get('https://raw.githubusercontent.com').intercept({
      method:'GET',path:'/strawberries2026/sg-national-events-monitor/main/data/events.json'
    }).reply(200,JSON.stringify({updated_at:stamp,events:[]})).persist();
    for(const status of ['queued','in_progress','waiting','requested','pending']){
      const active=mode==='active'&&status==='in_progress';
      mock.get('https://api.github.com').intercept({
        method:'GET',path:'/repos/strawberries2026/sg-national-events-monitor/actions/workflows/refresh-events.yml/runs?per_page=1&status='+status
      }).reply(mode==='error'?503:200,JSON.stringify({total_count:active?1:0,workflow_runs:active?[{}]:[]})).persist();
    }
  }
  mf=new Miniflare({
    modules:true,modulesRoot:directory,scriptPath:join(directory,'cloudflare-preview.mjs'),
    compatibilityDate:'2025-05-01',
    durableObjects:{RECOVERY_PREVIEW:{className:'RecoveryPreview',useSQLite:true}},
    durableObjectsPersist:persist,
    bindings:{...trial,WATCHDOG_PREVIEW_ENABLED:enabled,GITHUB_READ_TOKEN:fakeToken},
    fetchMock:mock
  });
  const ns=await mf.getDurableObjectNamespace('RECOVERY_PREVIEW');
  return {...trial,WATCHDOG_PREVIEW_ENABLED:enabled,GITHUB_READ_TOKEN:fakeToken,RECOVERY_PREVIEW:ns};
}
async function stop(){if(mf){await mf.dispose();mf=undefined;}}
try{
  let env=await start({enabled:'false',mode:'blocked',persist:join(temp,'disabled')});
  assert.equal((await mf.dispatchFetch('http://localhost/')).status,404);
  const disabled=await env.RECOVERY_PREVIEW.get(env.RECOVERY_PREVIEW.idFromName('scheduler-preview-v1')).fetch('https://watchdog.internal/preview',{method:'POST'});
  assert.equal((await disabled.json()).reason,'preview_disabled');
  console.log('PASS disabled runtime and public route rejection');
  await stop();

  env=await start();
  assert.equal((await mf.dispatchFetch('http://localhost/',{method:'POST'})).status,404);
  const results=await Promise.all(Array.from({length:8},()=>runPreviewTick(env)));
  assert.equal(results.filter(r=>r.action==='simulated_recovery_candidate').length,1,JSON.stringify(results));
  assert.equal(results.filter(r=>r.reason==='cooldown').length,7,JSON.stringify(results));
  assert.ok(results.every(r=>r.dispatchPerformed===false));
  console.log('PASS actual SQLite Durable Object: 8 simultaneous invocations, 1 candidate');
  await stop();

  env=await start();
  const persisted=await runPreviewTick(env);
  assert.equal(persisted.reason,'cooldown',JSON.stringify(persisted));
  assert.equal(persisted.dispatchPerformed,false);
  console.log('PASS restart retains persistent cooldown');
  await stop();

  env=await start({mode:'active',persist:join(temp,'active')});
  assert.equal((await runPreviewTick(env)).reason,'workflow_active');
  console.log('PASS active workflow blocks recovery');
  await stop();

  env=await start({mode:'error',persist:join(temp,'error')});
  assert.equal((await runPreviewTick(env)).reason,'workflow_state_unknown');
  console.log('PASS GitHub API failure fails closed');
  await stop();

  env=await start({mode:'blocked',persist:join(temp,'blocked')});
  assert.equal((await runPreviewTick(env)).reason,'read_failed');
  console.log('PASS unmatched outbound requests blocked; no live network');
  await stop();
  const expired={WATCHDOG_TRIAL_START_UTC:new Date(Date.now()-60000).toISOString(),WATCHDOG_TRIAL_END_UTC:new Date(Date.now()-1000).toISOString()};
  env=await start({mode:'blocked',trial:expired,persist:join(temp,'expired')});
  assert.equal((await runPreviewTick(env)).reason,'trial_expired');
  const expiredResponse=await env.RECOVERY_PREVIEW.get(env.RECOVERY_PREVIEW.idFromName('scheduler-preview-v1')).fetch('https://watchdog.internal/preview',{method:'POST'});
  assert.equal((await expiredResponse.json()).reason,'trial_expired');
  console.log('PASS expired trial blocks both tick and Durable Object');
  console.log('Cloudflare workerd runtime validation passed');
}finally{
  await stop();
  await rm(temp,{recursive:true,force:true});
}
