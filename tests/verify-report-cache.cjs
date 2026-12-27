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
