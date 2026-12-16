import {simulateRecovery} from './recovery-preview.mjs';
import {workflowStatus} from './github-status.mjs';

const snapshotURL='https://raw.githubusercontent.com/strawberries2026/sg-national-events-monitor/main/data/events.json';
const internalURL='https://watchdog.internal/preview';
const objectName='scheduler-preview-v1';
const review=reason=>({action:'review',reason,reserved:false,dispatchPerformed:false});
const disabled=()=>({action:'wait',reason:'preview_disabled',reserved:false,dispatchPerformed:false});
const hasToken=token=>typeof token==='string'&&token.trim().length>0;


// Staging is time-limited even if its scheduled trigger is accidentally left installed.
// UTC ISO timestamps must be canonical; an operator must explicitly choose the window.
export function trialGate(env,now=Date.now()){
  if(env?.WATCHDOG_PREVIEW_ENABLED!=='true')return disabled();
  if(!Number.isFinite(now)||!Number.isFinite(new Date(now).getTime()))return review('invalid_clock');
  function parse(value){
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))return NaN;
    const n=Date.parse(value);
    return Number.isFinite(n)&&new Date(n).toISOString()===value?n:NaN;
  }
  const start=parse(env.WATCHDOG_TRIAL_START_UTC),end=parse(env.WATCHDOG_TRIAL_END_UTC);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>86400000)return review('invalid_trial_window');
  if(now<start)return {action:'wait',reason:'trial_not_started',reserved:false,dispatchPerformed:false};
  if(now>=end)return {action:'wait',reason:'trial_expired',reserved:false,dispatchPerformed:false};
  return null;
}

export async function readSnapshot(fetcher=fetch){
  const response=await fetcher(snapshotURL,{method:'GET',cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('snapshot unavailable');
  const body=await response.text();
  if(body.length>512*1024)throw Error('snapshot too large');
  const data=JSON.parse(body);
  if(!Array.isArray(data.events)||typeof data.updated_at!=='string')throw Error('invalid snapshot');
  return data.updated_at;
}
export async function runCloudflarePreview(storage,token,fetcher=fetch,clock=Date.now){
  if(!hasToken(token))return review('missing_credentials');
  // Add an explicit API user agent; authorize only the existing pinned GitHub status endpoint.
  const readOnlyFetch=(url,opts)=>fetcher(url,{...opts,method:'GET',cache:'no-store',headers:{...opts.headers,'User-Agent':'SG-National-Events-Watchdog-Preview'}});
  return simulateRecovery({storage,clock,readSnapshot:()=>readSnapshot(fetcher),readWorkflowState:()=>workflowStatus(token,readOnlyFetch)});
}
export class RecoveryPreview {
  constructor(state,env){this.state=state;this.env=env;}
  async fetch(request){
    if(request.url!==internalURL||request.method!=='POST')return new Response(null,{status:404});
    const blocked=trialGate(this.env);
    if(blocked)return Response.json(blocked);
    return Response.json(await runCloudflarePreview(this.state.storage,this.env.GITHUB_READ_TOKEN));
  }
}
export async function runPreviewTick(env){
  const blocked=trialGate(env);
  if(blocked)return blocked;
  if(!hasToken(env.GITHUB_READ_TOKEN))return review('missing_credentials');
  try{
    const ns=env.RECOVERY_PREVIEW;
    const stub=ns.get(ns.idFromName(objectName));
    const response=await stub.fetch(internalURL,{method:'POST'});
    if(!response.ok)return review('object_unavailable');
    const result=await response.json();
    if(result?.dispatchPerformed!==false||typeof result.action!=='string'||typeof result.reason!=='string'||typeof result.reserved!=='boolean')return review('invalid_object_response');
    return {action:result.action,reason:result.reason,reserved:result.reserved,dispatchPerformed:false};
  }catch{return review('object_unavailable');}
}
export default {
  // Scheduled-only, even if somebody accidentally adds a public route.
  fetch(){return new Response(null,{status:404});},
  async scheduled(_controller,env){
    const result=await runPreviewTick(env);
    // No tokens, raw API responses, or request headers are logged.
    console.log(JSON.stringify({component:'watchdog-preview',...result}));
  }
};
