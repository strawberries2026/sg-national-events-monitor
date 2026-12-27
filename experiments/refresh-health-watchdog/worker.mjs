// Phase 6B.1: synthetic-only refresh-health rehearsal. No outgoing requests,
// credentials, bindings, persistence, alarms, or scheduled event handler.
const MINUTE = 60000;
const CONFIG = Object.freeze({ cadenceMinutes: 15, recentMinutes: 30, overdueMinutes: 60, publicationGraceMinutes: 10, maxRuns: 10 });
const RUN_STATES = new Set(['queued', 'in_progress', 'success', 'failure', 'cancelled', 'skipped', 'timed_out']);
const iso = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const canonical = new Date(time).toISOString();
  return canonical === (value.length === 20 ? value.slice(0, -1) + '.000Z' : value) ? time : null;
};
const format = time => new Date(time).toISOString();
const age = (past, now) => Math.ceil((now - past) / MINUTE);
const timing = ms => ms > CONFIG.overdueMinutes * MINUTE ? 'overdue' : ms > CONFIG.recentMinutes * MINUTE ? 'delayed' : 'recent';
const median = xs => { const s = [...xs].sort((a,b)=>a-b); const n = s.length; return n ? (n % 2 ? s[(n-1)/2] : Math.round((s[n/2-1]+s[n/2])/2)) : null; };
const unavailableSnapshot = (state, explanation) => ({ state, updatedAt: null, ageMinutes: null, explanation });
function snapshot(report, now) {
  if (!report || report.status === 'unavailable') return unavailableSnapshot('unavailable', 'No usable published report metadata was supplied.');
  if (report.status !== 'available') return unavailableSnapshot('invalid', 'Unrecognised published report evidence.');
  const time = iso(report.updatedAt);
  if (time === null) return unavailableSnapshot('invalid', 'Published report timestamp is invalid.');
  if (time > now) return { ...unavailableSnapshot('clock_mismatch', 'Published timestamp is ahead of the observation clock.'), updatedAt: format(time) };
  const state = timing(now - time);
  return { state, updatedAt: format(time), ageMinutes: age(time, now), explanation: 'Age of the published report, not the time the browser retrieved it.' };
}
const unknownDispatch = (state, explanation) => ({ state, latestDispatchAt: null, ageMinutes: null, latestRunStatus: null, sampleCount: 0, medianGapMinutes: null, largestGapMinutes: null, explanation });
function dispatch(evidence, now) {
  if (!evidence || evidence.status === 'unavailable') return unknownDispatch('unknown', 'No authorised workflow evidence supplied; scheduling status cannot be determined.');
  if (evidence.status !== 'available' || !Array.isArray(evidence.runs) || evidence.runs.length > CONFIG.maxRuns) return unknownDispatch('invalid', 'Workflow evidence has an unsupported shape or sample size.');
  if (!evidence.runs.length) return unknownDispatch('no_history', 'No recorded scheduled runs in the supplied sample; not proof that scheduling is disabled.');
  const parsed = [];
  for (const run of evidence.runs) {
    const at = iso(run?.dispatchedAt);
    if (at === null || at > now || !RUN_STATES.has(run?.state)) return unknownDispatch('invalid', 'Workflow evidence contains an invalid or future timestamp or unsupported run state.');
    parsed.push({ at, state: run.state });
  }
  parsed.sort((a,b)=>b.at-a.at);
  if (new Set(parsed.map(x=>x.at)).size !== parsed.length) return unknownDispatch('invalid', 'Duplicate dispatch timestamps make the sample ambiguous.');
  const latest = parsed[0], elapsed = now - latest.at;
  const gaps = parsed.slice(1).map((r,i)=>Math.round((parsed[i].at-r.at)/MINUTE));
  const state = timing(elapsed);
  return { state, latestDispatchAt: format(latest.at), ageMinutes: age(latest.at, now), latestRunStatus: latest.state,
    sampleCount: parsed.length, medianGapMinutes: median(gaps), largestGapMinutes: gaps.length ? Math.max(...gaps) : null,
    explanation: 'Observed dispatch frequency, not a guarantee of the next run. The latest run outcome is shown separately.' };
}
const noPublication = (state, explanation) => ({ state, repositorySnapshotAt: null, repositoryAgeMinutes: null, explanation });
function publication(evidence, published, now) {
  if (!evidence || evidence.status === 'unavailable') return noPublication('not_assessed', 'No repository snapshot metadata supplied; publication lag is not assessed.');
  if (evidence.status !== 'available') return noPublication('invalid', 'Unrecognised repository snapshot evidence.');
  const repository = iso(evidence.updatedAt);
  if (repository === null || repository > now) return noPublication('invalid', 'Repository timestamp is invalid or ahead of the observation clock.');
  const row = { repositorySnapshotAt: format(repository), repositoryAgeMinutes: age(repository, now) };
  const publicTime = iso(published.updatedAt);
  if (publicTime === null || published.state === 'clock_mismatch' || published.state === 'invalid') return { state: 'not_assessed', ...row, explanation: 'No usable published timestamp to compare with repository evidence.' };
  if (publicTime === repository) return { state: 'aligned', ...row, explanation: 'Repository and published report timestamps agree; this alone does not establish freshness.' };
  if (publicTime > repository) return { state: 'public_ahead', ...row, explanation: 'Published timestamp is newer than the repository observation. Evidence may be from different moments.' };
  const late = now - repository > CONFIG.publicationGraceMinutes * MINUTE;
  return { state: late ? 'possible_lag' : 'awaiting_publication', ...row, explanation: late ? 'The repository snapshot is newer than the public report and beyond the provisional publication grace period. Check deployment evidence; cause unconfirmed.' : 'Repository snapshot is newer; still within the provisional publication grace period.' };
}
export function assess(input) {
  const now = iso(input?.observedAt);
  if (now === null) return { mode:'synthetic_only', state:'invalid_observation', explanation:'Observation timestamp must be a valid UTC instant.' };
  const published = snapshot(input.published, now);
  return { mode:'synthetic_only', observedAt:format(now), configuredCadenceMinutes:CONFIG.cadenceMinutes, snapshot:published,
    dispatch:dispatch(input.workflow, now), publication:publication(input.repository, published, now),
    limitation:'Synthetic evidence only. No live collection, schedule verification, source availability or automated remediation.' };
}
const NOW='2026-12-27T14:00:00Z';
const ago = mins => format(Date.parse(NOW)-mins*MINUTE);
const report = mins => ({status:'available',updatedAt:ago(mins)});
const workflow = (...runs) => ({status:'available',runs:runs.map(([mins,state])=>({dispatchedAt:ago(mins),state}))});
const evidence = (published, runs, repository) => ({ observedAt:NOW,published,workflow:runs,repository });
const unavailable = Object.freeze({status:'unavailable'});
const SCENARIOS = Object.freeze({
  normal:{label:'Recent and aligned',input:()=>evidence(report(8),workflow([9,'success'],[24,'success'],[39,'success']),report(8))},
  gap:{label:'Long scheduling gap',input:()=>evidence(report(446),workflow([447,'success'],[797,'success'],[1006,'success']),report(446))},
  failure:{label:'Recent failed run',input:()=>evidence(report(90),workflow([8,'failure'],[91,'success']),report(90))},
  pending:{label:'Running within cadence',input:()=>evidence(report(20),workflow([5,'in_progress'],[22,'success']),report(20))},
  publication_pending:{label:'Publication within grace period',input:()=>evidence(report(90),workflow([4,'success']),report(3))},
  publication_lag:{label:'Possible publication lag',input:()=>evidence(report(90),workflow([27,'success']),report(25))},
  unreachable:{label:'Published report unavailable',input:()=>evidence(unavailable,workflow([9,'success']),report(8))},
  unknown:{label:'Workflow evidence unavailable',input:()=>evidence(report(80),unavailable,unavailable)},
  clock:{label:'Timestamp or clock mismatch',input:()=>evidence(report(-5),workflow([9,'success']),report(8))},
  recovery:{label:'Fresh report after a previous long gap',input:()=>evidence(report(2),workflow([3,'success'],[449,'success'],[799,'success']),report(2))}
});
export const scenarioNames = Object.freeze(Object.keys(SCENARIOS));
export function evaluateScenario(name) {
  if (!Object.hasOwn(SCENARIOS,name)) return null;
  return { scenario:name, label:SCENARIOS[name].label, ...assess(SCENARIOS[name].input()) };
}
const escape = value => String(value??'Not available').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const title = s => String(s??'unknown').replaceAll('_',' ');
const headings = {
  recent:'Recent',delayed:'Delayed',overdue:'Overdue',unavailable:'Unavailable',invalid:'Invalid evidence',clock_mismatch:'Clock mismatch',
  unknown:'Unknown',no_history:'No run history',aligned:'Aligned',public_ahead:'Public report newer',awaiting_publication:'Awaiting publication',possible_lag:'Possible publication lag',not_assessed:'Not assessed'
};
const style = 'html{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#0c1d2b;color:#e8f4f9;font:16px/1.55 system-ui,sans-serif}main{max-width:780px;margin:auto;padding:22px 16px}h1{font-size:1.8rem;line-height:1.17;margin:14px 0}h2{font-size:1.12rem;margin:0 0 8px}.note{background:#443519;border:1px solid #ab8a48;padding:14px;border-radius:12px;color:#ffdf9c}.card{background:#132e3e;border:1px solid #385466;border-radius:14px;padding:16px;margin-top:12px}.state{font-size:1.25rem;font-weight:700}.recent,.aligned{color:#a7efcb}.delayed,.awaiting_publication,.possible_lag{color:#ffdc9b}.overdue,.invalid,.clock_mismatch,.unavailable{color:#ffb6ad}dl{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:10px 0}dt{color:#b5cdd9}dd{margin:0;text-align:right;overflow-wrap:anywhere}p{margin:8px 0;color:#c2d7e3}.scenarios{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}.scenarios a,a.json{display:block;padding:10px;border:1px solid #496b7c;border-radius:8px;color:#ade4fc;text-decoration:none;min-height:44px}.scenarios a[aria-current]{background:#1d5266;color:white;border-color:#75bddb}a:focus-visible{outline:3px solid #fff;outline-offset:2px}footer{font-size:.85rem;color:#b5cdd9;margin-top:18px}';
function card(label,data,rows) {
  return '<section class="card"><h2>'+escape(label)+'</h2><div class="state '+escape(data.state)+'">'+escape(headings[data.state]??title(data.state))+'</div><dl>'+rows.map(([key,val])=>'<dt>'+escape(key)+'</dt><dd>'+escape(val)+'</dd>').join('')+'</dl><p>'+escape(data.explanation)+'</p></section>';
}
const mins = n => n===null?'Not available':n+' min';
const sg = value => value?new Date(value).toLocaleString('en-SG',{timeZone:'Asia/Singapore',dateStyle:'medium',timeStyle:'short'})+' SGT':'Not available';
function html(result) {
  const {snapshot:s,dispatch:d,publication:p}=result;
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SG Events – Refresh health rehearsal</title><style>'+style+'</style></head><body><main><div class="note"><strong>REHEARSAL ONLY · Phase 6B.1</strong><br>Synthetic, fixed test metadata. No live checks, no new scheduled jobs and no automatic recovery actions.</div><h1>Refresh health watchdog</h1><p>Test scenario · '+escape(result.label)+'<br>Simulated observation: '+escape(sg(result.observedAt))+'</p><section class="card"><h2>Test scenarios</h2><nav class="scenarios" aria-label="Synthetic scenarios">'+scenarioNames.map(n=>'<a href="/?scenario='+n+'"'+(n===result.scenario?' aria-current="page"':'')+'>'+escape(SCENARIOS[n].label)+'</a>').join('')+'</nav></section>'+
   card('Published report freshness',s,[['Snapshot timestamp',sg(s.updatedAt)],['Snapshot age',mins(s.ageMinutes)]])+
   card('Scheduled-run evidence',d,[['Configured cadence',result.configuredCadenceMinutes+' min'],['Latest dispatch',sg(d.latestDispatchAt)],['Dispatch age',mins(d.ageMinutes)],['Latest run outcome',title(d.latestRunStatus)],['Recorded runs',d.sampleCount],['Median dispatch gap',mins(d.medianGapMinutes)],['Largest dispatch gap',mins(d.largestGapMinutes)]])+
   card('Publication consistency',p,[['Repository snapshot',sg(p.repositorySnapshotAt)],['Repository snapshot age',mins(p.repositoryAgeMinutes)]])+
   '<section class="card"><a class="json" href="/health?scenario='+result.scenario+'">View synthetic JSON report</a><p>'+escape(result.limitation)+'</p></section><footer>Independent test component · SG National Events &amp; Leadership Monitor · Developed by Desmond Song</footer></main></body></html>';
}
const securityHeaders = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
const response = (body,status,type,extra={}) => new Response(body,{status,headers:{...securityHeaders,'Content-Type':type,...extra}});
export default { async fetch(request) {
  if (request.method !== 'GET') return response('Method not allowed',405,'text/plain; charset=utf-8',{Allow:'GET'});
  const url = new URL(request.url);
  if (url.pathname !== '/' && url.pathname !== '/health') return response('Not found',404,'text/plain; charset=utf-8');
  const params = [...url.searchParams.entries()];
  if (params.length > 1 || (params.length === 1 && params[0][0] !== 'scenario')) return response('Only one known scenario is supported',400,'text/plain; charset=utf-8');
  const result = evaluateScenario(params.length ? params[0][1] : 'normal');
  if (!result) return response('Unknown synthetic scenario',400,'text/plain; charset=utf-8');
  return url.pathname === '/health' ? response(JSON.stringify(result,null,2),200,'application/json; charset=utf-8') : response(html(result),200,'text/html; charset=utf-8');
}};
