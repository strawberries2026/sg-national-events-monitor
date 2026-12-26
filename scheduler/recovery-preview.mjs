import { recoveryDecision } from './watchdog.mjs';
import { reserveRecovery } from './reservation.mjs';

// Deliberately preview-only: injected read functions and test storage.
// There is no dispatch callback, HTTP write, cron entry point or activation flag.
const result=(action,reason,reserved=false)=>({action,reason,reserved,dispatchPerformed:false});
async function inspect(readSnapshot,readWorkflowState,clock){
  try {
    const updatedAt=await readSnapshot();
    const now=clock();
    if(!Number.isFinite(now)||!Number.isFinite(new Date(now).getTime()))
      return result('review','invalid_clock');
    if(typeof updatedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(updatedAt))
      return result('review','invalid_timestamp');
    // Date.parse can normalize impossible calendar days. Reject them before deciding.
    const [year,month,day]=updatedAt.slice(0,10).split('-').map(Number);
    const localDate=new Date(0);
    localDate.setUTCFullYear(year,month-1,day);
    if(localDate.getUTCFullYear()!==year||localDate.getUTCMonth()!==month-1||localDate.getUTCDate()!==day||Number(updatedAt.slice(11,13))>23)
      return result('review','invalid_timestamp');
    const freshness=recoveryDecision(updatedAt,now);
    if(freshness.action==='review')return result('review',freshness.reason);
    if(freshness.action==='wait')return result('wait','fresh_snapshot');
    const state=await readWorkflowState();
    if(state?.state==='active')return result('wait','workflow_active');
    if(state?.state!=='no_active_run_observed')return result('review','workflow_state_unknown');
    return result('candidate','stale_no_active_run');
  }catch {
    return result('review','read_failed');
  }
}
export async function simulateRecovery({readSnapshot,readWorkflowState,storage,clock=Date.now}={}){
  const first=await inspect(readSnapshot,readWorkflowState,clock);
  if(first.action!=='candidate')return first;
  let now;
  try {now=clock();} catch {return result('review','invalid_clock');}
  const reservation=await reserveRecovery(storage,now);
  if(!reservation.allowed)return result(reservation.reason==='cooldown'?'wait':'review',reservation.reason);
  // Retain the reservation even if a recheck blocks the candidate.
  // This intentionally limits repeated attempts during uncertain conditions.
  const second=await inspect(readSnapshot,readWorkflowState,clock);
  if(second.action!=='candidate')return {...second,reserved:true};
  return result('simulated_recovery_candidate','checks_passed',true);
}
