// Run with: node tests/verify-f1-2027.cjs
// Dependency-free regression checks for the verified Singapore F1 event.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(root, 'data/verified-events.json'), 'utf8'));
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const f1 = data.events.filter(e => /Singapore Grand Prix 2027/i.test(e.title));
assert.equal(f1.length, 1, 'Expected exactly one F1 2027 record');
const event = f1[0];
assert.equal(event.start, '2027-10-08');
assert.equal(event.end, '2027-10-10');
assert.equal(event.verification_status, 'verified');
assert.equal(event.type, 'Major public event');
assert.match(event.source, /^https:\/\/www\.formula1\.com\/en\/racing\/2027\/singapore$/);
assert.ok(html.includes('<option value="Major public event">'), 'Event filter must support F1 category');
assert.ok(html.includes('event.pattern.test(e.title||\'\')'), 'National event list must match verified event titles');
assert.ok(html.includes('renderNationalEvents();'), 'National events rendering must be invoked');
assert.ok(html.includes("fetch('data/verified-events.json?ts='"), 'Verified event feed must be fetched');

const airshows = data.events.filter(e => /Singapore Airshow/i.test(e.title));
assert.equal(airshows.length, 1, 'Expected exactly one Singapore Airshow record');
assert.equal(airshows[0].start, '2028-02-15');
assert.equal(airshows[0].end, '2028-02-20');
assert.equal(airshows[0].verification_status, 'verified');
assert.ok(!data.events.some(e => /Singapore Airshow/i.test(e.title) && e.start.startsWith('2027-')), 'There must be no 2027 Airshow edition');


// Verify that both event titles are mapped into the dashboard's verified-event group.
const vm = require('node:vm');
const section = html.slice(html.indexOf('const nationalEventSources='), html.indexOf('function renderLeadershipBriefing()'));
assert.ok(section.startsWith('const nationalEventSources='), 'National event renderer must be found');
const elements = Object.fromEntries(['national-events-list','national-events-preview','national-next-event'].map(id => [id, {innerHTML:'',textContent:''}]));
const context = {
  document:{getElementById:id=>elements[id]||null},
  featuredEvents:data.events,
  singaporeDay:()=> '2026-11-20',
  dayAfter:(date,n)=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);},
  esc:s=>String(s),
};
vm.runInNewContext(section+';renderNationalEvents();',context,{timeout:1000});
const output=elements['national-events-list'].innerHTML;
assert.match(output,/Verified beyond 90 days/, 'Future verified group must appear');
assert.match(output,/Singapore Airshow/, 'Singapore Airshow must render');
assert.match(output,/2028-02-15[^<]*2028-02-20/, 'Airshow 2028 dates must render');
assert.match(output,/Singapore Grand Prix/, 'F1 must render');
assert.match(output,/2027-10-08[^<]*2027-10-10/, 'F1 2027 dates must render');

console.log('F1 2027 and Singapore Airshow 2028 regression checks passed (data, dashboard rendering and integration).');
// Browser/Android visual checks and live deployment checks are still required.


 // Exercise the actual outlook classifier with a fixed Singapore calendar day.
const outlook = html.match(/<script id="intelligent-outlook-script">([\s\S]*?)<\/script>/);
assert.ok(outlook, 'Intelligent outlook script must exist');
const classifier = outlook[1].match(/function classify\(e\)\{[^\n]+\}/);
const deltaFn = outlook[1].match(/function delta\(date\)\{[^\n]+\}/);
assert.ok(classifier && deltaFn, 'Outlook date functions must exist');
const classify = vm.runInNewContext("const today='2026-12-02';"+deltaFn[0]+classifier[0]+";classify");
for (const [start,end,status,expected] of [
 ['2026-12-01','2026-12-02','upcoming',0],
 ['2026-12-02','2026-12-02','upcoming',0],
 ['2026-12-03','2026-12-03','upcoming',1],
 ['2026-12-09','2026-12-09','upcoming',1],
 ['2026-12-10','2026-12-10','upcoming',2],
 ['2027-01-01','2027-01-01','upcoming',2],
 ['2027-01-02','2027-01-02','upcoming',3],
 ['2026-12-01','2026-12-01','upcoming',-1],
 ['2026-12-03','2026-12-03','cancelled',-1],
 ['2026-12-03','2026-12-03','completed',-1]
]) assert.equal(classify({start,end,lifecycle_status:status}),expected,start+' '+status);
console.log('Intelligent outlook date and lifecycle boundary checks passed.');


const calendarFn=outlook[1].match(/function calendarMatches\(date\)\{[^\n]+\}/);
assert.ok(calendarFn,'Calendar matching function exists');
const fixtures=[{start:'2027-05-28',end:'2027-05-30',lifecycle_status:'upcoming'},{start:'2027-05-29',end:'2027-05-29',lifecycle_status:'cancelled'}];
const calendar=vm.runInNewContext(calendarFn[0]+';calendarMatches',{events:fixtures});
for(const date of ['2027-05-28','2027-05-29','2027-05-30'])assert.equal(calendar(date).length,1);
for(const date of ['2027-05-27','2027-05-31'])assert.equal(calendar(date).length,0);
assert.ok(html.includes('id="intelligent-outlook-ui"'));
console.log('Calendar multi-day and cancellation checks passed.');

 // Retain verified leadership records even after the visit ends.
for (const [pattern,start,end,status] of [
 [/Lawrence Wong.*Australia/i,'2026-11-23','2026-11-25','completed'],
 [/Lawrence Wong.*Vietnam/i,'2026-12-03','2026-12-03','upcoming']
]) {
 const records=data.events.filter(e=>pattern.test(e.title)&&e.start===start);
 assert.equal(records.length,1,'Verified leadership record must not disappear or duplicate: '+pattern);
 assert.equal(records[0].end,end);
 assert.equal(records[0].verification_status,'verified');
 if(status==='completed') assert.equal(records[0].lifecycle_status,status);
 assert.match(records[0].verified_source||records[0].source,/^https:\/\//);
}
const ageFn=outlook[1].match(/function feedAge\(timestamp,now\)\{[^}]+\}/);
assert.ok(ageFn,'Feed freshness function must exist');
const feedAge=vm.runInNewContext(ageFn[0]+';feedAge');
const now=Date.parse('2026-12-02T12:00:00Z');
assert.equal(feedAge('2026-12-02T06:00:00Z',now),6);
assert.equal(feedAge('2026-12-02T10:00:00Z',now),2);
assert.equal(feedAge('invalid',now),null);
assert.equal(feedAge('2026-12-03T00:00:00Z',now),null);
console.log('Leadership retention and feed age checks passed.');
