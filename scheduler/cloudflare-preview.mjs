import {simulateRecovery} from './recovery-preview.mjs';
import {workflowStatus} from './github-status.mjs';

const snapshotURL='https://raw.githubusercontent.com/strawberries2026/sg-national-events-monitor/main/data/events.json';
const internalURL='https://watchdog.internal/preview';
const objectName='scheduler-preview-v1';
const review=reason=>({action:'review',reason,reserved:false,dispatchPerformed:false});
const disabled=()=>({action:'wait',reason:'preview_disabled',reserved:false,dispatchPerformed:false});
const hasToken=token=>typeof token==='string'&&token.trim().length>0;


// Staging is time-limited even if its scheduled trigger is accidentally left installed.
// Accept unambiguous UTC ISO timestamps with seconds or exactly three millisecond digits.
// Classify validation failures without logging any raw configuration values.
const timestampIssues=['missing','not_text','whitespace','format','invalid_date'];
const trialIssues=new Set([
  ...timestampIssues.flatMap(issue=>['start_'+issue,'end_'+issue]),
  'end_not_after_start','duration_exceeds_24h'
]);
function parseTrialTimestamp(value){
  if(value===undefined||value===null||value==='')return {issue:'missing'};
  if(typeof value!=='string')return {issue:'not_text'};
  if(/[\s\u200B-\u200D\u2060]/u.test(value))return {issue:'whitespace'};
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value))return {issue:'format'};
  const canonical=value.length===20?value.slice(0,-1)+'.000Z':value;
  const time=Date.parse(canonical);
  if(!Number.isFinite(time)||new Date(time).toISOString()!==canonical)return {issue:'invalid_date'};
  return {time};
}
function invalidTrial(trialIssue,gateStage){
  return {...review('invalid_trial_window'),trialIssue,gateStage};
}
export function trialGate(env,now=Date.now(),stage='worker'){
  const gateStage=stage==='durable_object'?'durable_object':'worker';
  if(env?.WATCHDOG_PREVIEW_ENABLED!=='true')return disabled();
  if(!Number.isFinite(now)||!Number.isFinite(new Date(now).getTime()))return review('invalid_clock');
  const start=parseTrialTimestamp(env.WATCHDOG_TRIAL_START_UTC),end=parseTrialTimestamp(env.WATCHDOG_TRIAL_END_UTC);
  if(start.issue)return invalidTrial('start_'+start.issue,gateStage);
  if(end.issue)return invalidTrial('end_'+end.issue,gateStage);
  if(end.time<=start.time)return invalidTrial('end_not_after_start',gateStage);
  if(end.time-start.time>86400000)return invalidTrial('duration_exceeds_24h',gateStage);
  if(now<start.time)return {action:'wait',reason:'trial_not_started',reserved:false,dispatchPerformed:false};
  if(now>=end.time)return {action:'wait',reason:'trial_expired',reserved:false,dispatchPerformed:false};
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
    const blocked=trialGate(this.env,Date.now(),'durable_object');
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
    if(result.reason==='invalid_trial_window'){
      // Only forward known diagnostic codes; never forward arbitrary object metadata.
      if(result.action!=='review'||result.reserved!==false)return review('invalid_object_response');
      if(result.gateStage==='durable_object'&&trialIssues.has(result.trialIssue))return invalidTrial(result.trialIssue,'durable_object');
    }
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
