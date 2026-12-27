const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const block=html.split('// BEGIN snapshot freshness display (local clock only; no network)')[1].split('// END snapshot freshness display')[0];
const elements=new Map(),element=id=>{if(!elements.has(id))elements.set(id,{textContent:'',dataset:{}});return elements.get(id)};
const context=vm.createContext({Date,document:{getElementById:element,querySelector:element}});
vm.runInContext(block,context);
const now=Date.parse('2026-12-27T13:52:28Z'),at=mins=>new Date(now-mins*60000).toISOString(),classify=mins=>context.snapshotAge(at(mins),now);
test('exact threshold boundaries are consistent',()=>{
 for(const [mins,state] of [[0,'recent'],[29.9,'recent'],[30,'recent'],[30.01,'delayed'],[60,'delayed'],[60.01,'overdue'],[446,'overdue']])assert.equal(classify(mins).state,state);
});
test('multi-hour delay remains overdue regardless of browser availability',()=>{
 const t=at(446);context.renderSnapshotFreshness(t,now,false);
 assert.equal(element('report-snapshot-age').dataset.state,'overdue');assert.match(element('report-snapshot-age').textContent,/Overdue · 7h 26m old/);
 assert.match(element('#schedule-warning').textContent,/Refresh overdue/);
 assert.match(context.freshness(t,now),/Overdue/);
});
test('fresh retrieval with unchanged timestamp never resets age',()=>{
 const t=at(59);
 context.renderSnapshotFreshness(t,now);
 assert.equal(element('report-snapshot-age').dataset.state,'delayed');
 const original=element('header-updated').textContent.split('Last announcement snapshot: ')[1];
 context.renderSnapshotFreshness(t,now+120000);
 assert.equal(element('report-snapshot-age').dataset.state,'overdue');
 assert.equal(element('header-updated').textContent.split('Last announcement snapshot: ')[1],original);
});
test('new validated timestamp returns age to recent',()=>{
 context.renderSnapshotFreshness(at(1),now);
 assert.equal(element('report-snapshot-age').dataset.state,'recent');assert.match(element('#schedule-warning').textContent,/Snapshot recent/);
});
test('unknown or invalid timestamp never claims that source is current',()=>{
 for(const v of ['',null,'not-a-date']){
  context.renderSnapshotFreshness(v,now,false);assert.equal(element('report-snapshot-age').dataset.state,'unknown');assert.match(element('#schedule-warning').textContent,/unavailable/);
 }
 context.renderSnapshotFreshness('',now,true);assert.match(element('report-snapshot-age').textContent,/Checking/);
});
test('future device-clock mismatch is clearly distinct from recent data',()=>{
 context.renderSnapshotFreshness(at(-1),now);
 assert.equal(element('report-snapshot-age').dataset.state,'clock');assert.match(element('#schedule-warning').textContent,/device clock/);assert.doesNotMatch(element('report-snapshot-age').textContent,/Recent/);
});
test('no new source fetch, timer, or storage is performed by the age display',()=>{
 assert.doesNotMatch(block,/\b(fetch|setInterval|setTimeout|localStorage|indexedDB)\s*\(/);
 assert.match(html,/does not start a new official-source collection/);
});
test('reference removes only misleading candidate label, not frozen-data warning',()=>{
 const h=fs.readFileSync(path.join(root,'public-holidays-5r1/index.html'),'utf8');
 assert.match(h,/Reference revision 5R\.1 · snapshot 27 Dec 2026/);
 assert.match(h,/FROZEN OPEN-DATA REFERENCE/);
 assert.doesNotMatch(h,/5R\.1 candidate/);
});
