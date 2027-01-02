// Dependency-free, local-only contract tests. Never contact a provider or modify a schedule.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p));
const sw=read('sw.js').toString(),html=read('index.html').toString();
const manifest=JSON.parse(sw.match(/const STATIC=(\{[^\n]+\});/)[1]);
const ctx=vm.createContext({URL,AbortController,Uint8Array,TextDecoder,setTimeout,clearTimeout,Date});
vm.runInContext(read('report-policy-5t1.js').toString(),ctx);
const policy=ctx.SGReportPolicy;
const paths=['data/events.json','data/verified-events.json','data/asean-2027-review.json','data/asean-2027-health.json','data/national-event-source-health.json'];
const valid=p=>policy.validate(p,read(p).toString(),Infinity);
test('exact shell uses repository bytes and excludes dynamic reports',()=>{
  assert.equal(Object.keys(manifest).length,12);
  for(const [p,v] of Object.entries(manifest)){
    assert.ok(!p.startsWith('data/'));
    const bytes=read(p);assert.equal(bytes.length,v.size,p);assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),v.sha256,p);
  }
});
test('installed identity and original scope retained',()=>{
  const m=JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.id,'/sg-national-events-monitor/?app=sg-events-2026-v3');
  assert.equal(m.start_url,'/sg-national-events-monitor/');assert.equal(m.scope,m.start_url);assert.equal(m.display,'standalone');
});
test('all five reports use the allowlist and validate as distinct snapshots',()=>{
  assert.deepEqual(Object.keys(policy.reports).sort(),paths.slice().sort());
  for(const p of paths){assert.ok(valid(p).time);assert.ok(html.includes("SGReports.watch('"+p+"',"))}
});
test('previous timestamp and same-timestamp conflict rejected by comparison',()=>{
 const p=paths[0],old=valid(p),d=JSON.parse(old.raw);
 const changed=policy.validate(p,JSON.stringify({...d,events:[]}),Infinity);
 assert.equal(policy.compare(changed,old),d.events.length?'conflict':'same');
 const earlier=policy.validate(p,JSON.stringify({...d,updated_at:'2000-01-01T00:00:00Z'}),Infinity);
 assert.equal(policy.compare(earlier,old),'older');
});
test('future timestamp and malformed response fail closed',()=>{
 const p=paths[0],d=JSON.parse(read(p));
 assert.throws(()=>policy.validate(p,JSON.stringify({...d,updated_at:'2099-01-01T00:00:00Z'}),Date.now()));
 assert.throws(()=>policy.validate(p,'{broken',Date.now()));
});
test('unsafe source URL or missing agency cannot be accepted',()=>{
 const p=paths[1],d=JSON.parse(read(p));assert.ok(d.events.length);
 const changed={...d,events:[{...d.events[0],source:'javascript:alert(1)'}]};
 assert.throws(()=>policy.validate(p,JSON.stringify(changed),Infinity));
 delete changed.events[0].agency;changed.events[0].source=d.events[0].source;
 assert.throws(()=>policy.validate(p,JSON.stringify(changed),Infinity));
});
test('review and forecast remain separate and unpromoted',()=>{
 const p=paths[3],d=JSON.parse(read(p));
 assert.throws(()=>policy.validate(p,JSON.stringify({...d,schedule_status:'confirmed'}),Infinity));
 const q=paths[2],r=JSON.parse(read(q));
 assert.throws(()=>policy.validate(q,JSON.stringify({...r,status:'confirmed'}),Infinity));
});
test('frozen holiday data unchanged and independent from dynamic reports',()=>{
 assert.equal(crypto.createHash('sha256').update(read('public-holidays-5r1/snapshot.json')).digest('hex'),'8abb0edd9171772d6b92de5e7b69419b00300015c33746d7850e58ba6e6f7148');
 assert.ok(!paths.some(p=>p.includes('holiday')));
});

// Exercise the actual worker with an asynchronous IndexedDB/CacheStorage test double.
// The real-browser CI separately verifies browser storage, forced eviction and recovery.
const scope='https://local.test/sg-national-events-monitor/', dataCache='sg-events-last-known-reports-v1';
function workerHarness({saved=new Map(),cache=new Map(),dbFail=false,cacheFail=false,dbBlocked=false}={}){
 const handlers={},nav={onLine:true},calls=[],options={dbFail,cacheFail,dbBlocked,payload:{}};
 let created=true;
 const idb={open(name,version){
  assert.equal(name,'sg-events-report-backup-v1');assert.equal(version,1);
  const r={};setImmediate(()=>{
   if(options.dbBlocked){r.onblocked?.();return}
   if(options.dbFail){r.onerror?.();return}
   r.result={objectStoreNames:{contains:()=>created},createObjectStore(){created=true},close(){},transaction(name,mode){
    assert.equal(name,'reports');
    let aborted=false;const t={abort(){aborted=true;t.onabort?.()},objectStore(){return {
     get(key){assert.ok(paths.includes(key));const q={};setImmediate(()=>{if(aborted)return;q.result=saved.get(key);q.onsuccess?.();setImmediate(()=>{if(!aborted)t.oncomplete?.()})});return q},
     put(record,key){assert.equal(mode,'readwrite');assert.ok(paths.includes(key));const q={};saved.set(key,record);setImmediate(()=>q.onsuccess?.());return q}
    }}};return t;
   }};
   r.onsuccess?.();
  });return r;
 }};
 const c={match:async key=>cache.get(key)?.clone(),put:async(key,r)=>{if(options.cacheFail)throw Error('quota');cache.set(key,r.clone())}};
 const sandbox=vm.createContext({URL,AbortController,Uint8Array,TextDecoder,TextEncoder,Response,Date,setTimeout,clearTimeout,indexedDB:idb,caches:{open:async name=>{assert.equal(name,dataCache);return c}},
  self:{registration:{scope},navigator:nav,addEventListener:(name,cb)=>handlers[name]=cb},
  importScripts:()=>vm.runInContext(read('report-policy-5t1.js').toString(),sandbox),
  fetch:async url=>{
   calls.push(url);
   const p=new URL(url).pathname.slice('/sg-national-events-monitor/'.length);
   assert.ok(paths.includes(p));const body=options.payload[p]??read(p).toString();
   const response=new Response(body,{headers:{'Content-Type':'application/json'}});
   Object.defineProperty(response,'url',{value:url});return response;
  }
 });
 vm.runInContext(sw,sandbox);
 const get=(p,query='?ts=1')=>{let response;handlers.fetch({request:{method:'GET',url:scope+p+query},respondWith:r=>response=r});return response};
 return {saved,cache,nav,calls,options,get};
}
const retrieval=r=>r.headers.get('X-SG-Report-Mode');
test('all five validated reports survive CacheStorage eviction and worker restart, without network',async()=>{
 const first=workerHarness();
 for(const p of paths)assert.equal(retrieval(await first.get(p)),'network');
 assert.equal(first.cache.size,5);assert.equal(first.saved.size,5);
 first.cache.clear();
 const resumed=workerHarness({saved:first.saved,cache:first.cache});resumed.nav.onLine=false;
 for(const p of paths){
  const r=await resumed.get(p);assert.equal(retrieval(r),'last-known');assert.deepEqual(await r.json(),JSON.parse(read(p)));
 }
 assert.equal(resumed.calls.length,0);
});
test('independent backup preserves good report despite primary quota failure',async()=>{
 const m=workerHarness({cacheFail:true});assert.equal(retrieval(await m.get(paths[0])),'network');assert.equal(m.cache.size,0);assert.equal(m.saved.size,1);
 m.nav.onLine=false;assert.equal(retrieval(await m.get(paths[0])),'last-known');
});
test('a blocked or unavailable IndexedDB does not disable valid primary cache',async()=>{
 for(const opts of [{dbBlocked:true},{dbFail:true}]){
  const m=workerHarness(opts);assert.equal(retrieval(await m.get(paths[0])),'network');assert.equal(m.saved.size,0);
  m.nav.onLine=false;assert.equal(retrieval(await m.get(paths[0])),'last-known');
 }
});
test('when both stores fail, report state never claims offline success',async()=>{
 const m=workerHarness({dbFail:true,cacheFail:true});
 assert.equal(retrieval(await m.get(paths[0])),'network-not-saved');m.nav.onLine=false;assert.equal((await m.get(paths[0])).status,503);
});
test('missing or corrupt backup and empty primary report unavailable',async()=>{
 const m=workerHarness();m.saved.set(paths[0],{raw:'{broken'});m.nav.onLine=false;
 assert.equal((await m.get(paths[0])).status,503);
 assert.equal((await m.get(paths[1])).status,503);
});
test('older and conflicting network reports cannot replace retained backup after eviction',async()=>{
 const m=workerHarness(),p=paths[0],d=JSON.parse(read(p));await m.get(p);m.cache.clear();
 const older={...d,updated_at:'2000-01-01T00:00:00Z'};
 m.options.payload[p]=JSON.stringify(older);assert.equal(retrieval(await m.get(p)),'last-known');
 m.options.payload[p]=JSON.stringify({...d,events:[]});assert.equal(retrieval(await m.get(p)),'last-known');
 assert.deepEqual(JSON.parse(m.saved.get(p).raw),d);
});
test('newer valid snapshot updates both stores and reconnect restores missing primary',async()=>{
 const m=workerHarness(),p=paths[0],d=JSON.parse(read(p));await m.get(p);m.cache.clear();
 const fresh={...d,updated_at:new Date(Date.parse(d.updated_at)+1000).toISOString()};
 m.options.payload[p]=JSON.stringify(fresh);
 assert.equal(retrieval(await m.get(p)),'network');
 assert.deepEqual(JSON.parse(m.saved.get(p).raw),fresh);
 assert.deepEqual(await m.cache.get(scope+p).clone().json(),fresh);
});
test('future backup is not served and unlisted requests never enter storage',async()=>{
 const m=workerHarness();m.nav.onLine=false;
 m.saved.set(paths[0],{raw:JSON.stringify({...JSON.parse(read(paths[0])),updated_at:'2099-01-01T00:00:00Z'})});
 assert.equal((await m.get(paths[0])).status,503);
 assert.equal(m.get('data/other.json'),undefined);assert.equal(m.get(paths[0],'?other=1'),undefined);
});

test('manual revision keeps original collection age, never changes cache ordering',()=>{
 const p=paths[0],source='2026-12-28T20:44:12.785501Z',revision='2026-12-28T23:33:48Z',now=Date.parse('2026-12-29T00:00:00Z');
 const d={...JSON.parse(read(p)),updated_at:revision,source_snapshot_updated_at:source};
 const info=policy.collectionInfo(p,d,now);
 assert.equal(info.revision,revision);assert.equal(info.collection,source);assert.equal(info.kind,'manual-revision');
 assert.equal(policy.validate(p,JSON.stringify(d),now).time,Date.parse(revision));
 for(const bad of [null,'',{},'2026-02-30T01:00:00Z','2026-12-28T23:59:00Z','2099-01-01T00:00:00Z']){
  const changed={...d,source_snapshot_updated_at:bad};
  assert.equal(policy.collectionInfo(p,changed,now).collection,null);
  assert.equal(policy.validate(p,JSON.stringify(changed),now).time,Date.parse(revision));
 }
 delete d.source_snapshot_updated_at;d.note='Manual start-time correction only';
 assert.equal(policy.collectionInfo(p,d,now).collection,null);
 d.note='Published announcements only';assert.equal(policy.collectionInfo(p,d,now).collection,revision);
 delete d.source_health;assert.equal(policy.collectionInfo(p,d,now).collection,null);
 assert.equal(policy.collectionInfo(p,{updated_at:'2099-01-01T00:00:00Z'},now).revision,null);
 assert.equal(policy.collectionInfo(paths[1],{updated_at:revision},now).collection,null);
});
test('freshness labels separate revisions from collection, and timing notes are escaped',()=>{
 assert.ok(html.includes("clocks.announcements=provenance.collection||''"));
 assert.ok(html.includes('report timestamps do not establish scheduler execution'));
 assert.ok(html.includes('esc(sittings[0].verification_note)'));
 assert.ok(html.includes('Verified-event report revision:'));
 assert.ok(read('report-client-5t1.js').toString().includes('Reported collection snapshot:'));
});
