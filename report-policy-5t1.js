'use strict';
// Shared by the app and worker; no provider fetching or schedule mutations.
globalThis.SGReportPolicy=(()=>{
 const reports=Object.freeze({
  'data/events.json':{label:'Announcements',stamp:'updated_at'},
  'data/verified-events.json':{label:'Verified events',stamp:'updated_at'},
  'data/asean-2027-review.json':{label:'ASEAN review',stamp:'updated_at'},
  'data/asean-2027-health.json':{label:'ASEAN source report',stamp:'checked_at'},
  'data/national-event-source-health.json':{label:'National event source report',stamp:'checked_at'}
 });
 const MAX=2*1024*1024, LIMIT=2500;
 const ok=(x,msg)=>{if(!x)throw Error(msg)};
 const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const str=x=>typeof x==='string'&&x.length<=24000;
 const nonempty=x=>str(x)&&x.trim().length>0;
 const int=x=>Number.isSafeInteger(x)&&x>=0;
 const arr=x=>Array.isArray(x)&&x.length<=10000;
 const strArr=x=>arr(x)&&x.every(str);
 const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
 const dayOpt=x=>x==null||day(x);
 const timeOpt=x=>x==null||typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
 function stamp(x){
  ok(typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(x)&&day(x.slice(0,10)), 'Timestamp invalid');
  const value=Date.parse(x);ok(Number.isFinite(value),'Timestamp invalid');return value;
 }
 // Display provenance only: never change acceptance, ordering, or cached report bytes.
 function collectionInfo(path,d,now=Date.now()){
  const result={revision:null,collection:null,kind:'unknown'};
  if(!Object.hasOwn(reports,path)||!obj(d))return result;
  const value=d[reports[path].stamp];
  let revision;try{revision=stamp(value);if(revision>now)return result}catch{return result}
  result.revision=value;
  if(path!=='data/events.json'){result.kind='report-only';return result}
  if(Object.hasOwn(d,'source_snapshot_updated_at')){
   result.kind='manual-revision';
   try{const source=stamp(d.source_snapshot_updated_at);if(source<=revision&&source<=now)result.collection=d.source_snapshot_updated_at}catch{}
   return result;
  }
  // A known manual-edit note without its separate source clock is ambiguous.
  if(typeof d.note==='string'&&/manual|correction/i.test(d.note)){result.kind='manual-revision';return result}
  const health=d.source_health;
  if(obj(health)&&int(health.successful_count)&&int(health.total_count)&&int(health.announcement_count)&&strArr(health.failed_sources)&&health.successful_count<=health.total_count){
   result.kind='reported-snapshot';result.collection=value;
  }
  return result;
 }
 function https(x){try{const u=new URL(x);return nonempty(x)&&u.protocol==='https:'&&!u.username&&!u.password}catch{return false}}
 function ordered(x){if(Array.isArray(x))return '['+x.map(ordered).join(',')+']';if(obj(x))return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+ordered(x[k])).join(',')+'}';return JSON.stringify(x)}
 function validate(path,raw,now=Date.now()){
  ok(Object.hasOwn(reports,path),'Report not allowed');
  const d=JSON.parse(raw);ok(obj(d),'Report envelope invalid');
  const published=d[reports[path].stamp], time=stamp(published);
  ok(time<=now,'Report timestamp is in the future');
  if(path==='data/events.json'){
   ok(arr(d.events)&&d.events.every(e=>obj(e)&&nonempty(e.title)&&nonempty(e.agency)&&nonempty(e.category)&&nonempty(e.type)&&https(e.source_url)&&dayOpt(e.date)&&dayOpt(e.published_date)&&timeOpt(e.time_sgt)), 'Announcements invalid');
   if(d.errors!==undefined)ok(strArr(d.errors),'Errors invalid');
   if(d.source_health!==undefined){const s=d.source_health;ok(obj(s)&&strArr(s.failed_sources)&&int(s.successful_count)&&int(s.total_count)&&int(s.announcement_count)&&s.successful_count<=s.total_count,'Source health invalid')}
  }else if(path==='data/verified-events.json'){
   ok(arr(d.events)&&d.events.every(e=>obj(e)&&nonempty(e.title)&&nonempty(e.type)&&nonempty(e.agency)&&day(e.start)&&day(e.end)&&e.end>=e.start&&https(e.source)&&['verified','candidate_unverified'].includes(e.verification_status)&&(e.venue==null||str(e.venue))&&(e.lifecycle_status==null||str(e.lifecycle_status))), 'Event records invalid');
  }else if(path==='data/asean-2027-review.json'){
   ok(d.status==='review_queue_only'&&arr(d.candidates)&&int(d.candidate_count)&&d.candidate_count===d.candidates.length&&d.candidates.every(e=>obj(e)&&nonempty(e.title)&&https(e.source)&&dayOpt(e.published_date)&&(e.agency==null||str(e.agency))), 'Review queue invalid');
  }else if(path==='data/asean-2027-health.json'){
   ok(nonempty(d.source_status)&&https(d.source)&&d.schedule_status==='forecast_only'&&arr(d.confirmed_exact_dates)&&d.confirmed_exact_dates.length===0,'ASEAN source report invalid');
  }else{
   ok(arr(d.sources)&&d.sources.every(e=>obj(e)&&nonempty(e.event)&&https(e.source)&&nonempty(e.status)&&e.date_verification==='not_performed'&&e.review_required===true&&(e.error_type==null||str(e.error_type))), 'National source report invalid');
  }
  return {d,time,published,fingerprint:ordered(d),raw};
 }
 // Deadline covers headers AND streamed body. A late response cannot commit.
 async function bounded(task,ms=LIMIT){
  const controller=new AbortController();let timer;
  try{return await Promise.race([Promise.resolve().then(()=>task(controller.signal)),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Request deadline exceeded'))},ms)})])}
  finally{clearTimeout(timer)}
 }
 async function bytes(response,max){
  const len=response.headers.get('content-length');if(len&&Number(len)>max)throw Error('Response too large');
  if(!response.body||!response.body.getReader)throw Error('Response body unavailable');
  const reader=response.body.getReader(), chunks=[];let total=0;
  try{
   while(true){const part=await reader.read();if(part.done)break;total+=part.value.byteLength;if(total>max){void reader.cancel().catch(()=>{});throw Error('Response too large')}chunks.push(part.value)}
  }finally{reader.releaseLock()}
  const out=new Uint8Array(total);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.byteLength}return out;
 }
 async function read(path,response,expected,now=Date.now(),synthetic=false){
  ok(response&&response.status===200&&!response.redirected&&(response.url===expected||(synthetic&&response.url==='')),'Unexpected report response');
  ok(/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||''),'Unexpected report type');
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(await bytes(response,MAX));
  return validate(path,raw,now);
 }
 // Synthetic responses created by our worker have no original response URL when read from CacheStorage.
 async function cached(path,response){if(!response||response.status!==200)return null;try{return validate(path,new TextDecoder('utf-8',{fatal:true}).decode(await bytes(response,MAX)),Infinity)}catch{return null}}
 function compare(next,previous){
  if(!previous)return 'new';
  if(next.time<previous.time)return 'older';
  if(next.time===previous.time)return next.fingerprint===previous.fingerprint?'same':'conflict';
  return 'new';
 }
 return Object.freeze({reports:Object.freeze(reports),MAX,LIMIT,validate,read,cached,compare,bytes,bounded,collectionInfo});
})();
