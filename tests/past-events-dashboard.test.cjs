const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
// Fixed synthetic schedule fixture; intentionally independent of changing live feeds.
const event=(title,start,end,lifecycle_status,type='VIP visit')=>({title,start,end,lifecycle_status,type,verification_status:'verified',source:'https://example.com/official',venue:'Test venue'});
const data=[
 event('PM Lawrence Wong — G20 Summit','2026-12-13','2026-12-16','completed'),
 event('PM Lawrence Wong — Leaders’ Retreat','2026-12-04','2026-12-05','completed'),
 event('PM Lawrence Wong — Vietnam','2026-12-03','2026-12-03','completed'),
 event('PM Lawrence Wong — Australia','2026-11-23','2026-11-25','completed'),
 event('PM Lawrence Wong — China','2026-11-18','2026-11-21','completed'),
 event('PM Lawrence Wong — ASEAN Summit','2026-11-15','2026-11-17','completed'),
 event('PM Lawrence Wong — Bilateral visit to Canada','2026-12-16','2026-12-17','ongoing'),
 event('Future National Event','2027-08-09','2027-08-09','upcoming','National event')
];
const blocks=html.match(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/g);
for(const block of blocks){const code=block.replace(/^<script[^>]*>/,'').replace(/<\/script>$/,'');if(code.trim())new vm.Script(code)}
const start=html.indexOf('function isPastEvent('),end=html.indexOf('document.getElementById(\'past-events-jump\').addEventListener',start);
const els=new Map();
const element=id=>{if(!els.has(id))els.set(id,{textContent:'',innerHTML:'',value:'',dataset:{},setAttribute(){}});return els.get(id)};
const context={featuredEvents:data,records:[],feedState:{outlook:'Loaded'},today:'2026-12-17',singaporeDay(){return context.today},dayAfter:(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10),esc:s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;'),renderNationalEvents(){},renderImportantDates(){},freshness(){return 'test'},document:{getElementById:element,querySelector:element,querySelectorAll:()=>[]}};
vm.createContext(context);vm.runInContext(html.slice(start,end),context);
const check=code=>vm.runInContext(code,context);
let count=0;
function verify(name,fn){fn();count++;console.log('PASS',name)}
context.updatePriority();
verify('active dashboard count and Canada',()=>{assert.equal(element('leadership-trips-status').textContent,'1 confirmed');assert.match(element('leadership-trips-list').innerHTML,/Canada/);assert.doesNotMatch(element('leadership-trips-list').innerHTML,/G20|Retreat|Completed/)});
verify('all six completed visits archived',()=>{assert.equal(element('past-events-count').textContent,'6 past events');const past=element('past-events-list').innerHTML;assert.match(past,/G20 Summit/);assert.match(past,/Leaders’ Retreat/);assert.doesNotMatch(past,/Canada|Desmond Choo/);assert.equal((past.match(/href="https:\/\//g)||[]).length,6)});
verify('descending archive date',()=>{assert.match(check('pastEventsFor(featuredEvents,today)[0].title'),/G20/);assert.match(check('pastEventsFor(featuredEvents,today)[1].title'),/Retreat/)});
verify('past outlook and all active filters',()=>{element('#event-window').value='past';context.renderOutlook();assert.match(element('#event-list').innerHTML,/G20/);assert.doesNotMatch(element('#event-list').innerHTML,/Canada/);element('#event-window').value='all';context.renderOutlook();assert.match(element('#event-list').innerHTML,/Canada/);assert.doesNotMatch(element('#event-list').innerHTML,/G20/)});
verify('past type filter',()=>{element('#event-window').value='past';element('#event-type').value='National event';context.renderOutlook();assert.doesNotMatch(element('#event-list').innerHTML,/G20/);element('#event-type').value=''});
verify('Singapore date rollover',()=>{context.today='2026-12-18';context.updatePriority();assert.doesNotMatch(element('leadership-trips-list').innerHTML,/Canada/);assert.match(element('past-events-list').innerHTML,/Announced schedule ended/);assert.match(element('past-events-list').innerHTML,/Canada/);assert.equal(element('past-events-count').textContent,'7 past events')});
verify('explicit completion before date end goes to past',()=>assert.equal(check("isPastEvent({lifecycle_status:'completed',end:'2026-12-20'},today)"),true));
verify('excluded statuses and unverified records',()=>{for(const status of ['cancelled','canceled','postponed','superseded'])assert.equal(check("isDisplayableEvent({verification_status:'verified',source:'https://example.com',lifecycle_status:"+JSON.stringify(status)+"})"),false);assert.equal(check("isDisplayableEvent({verification_status:'candidate_unverified',source:'https://example.com'})"),false)});
verify('feed error not false zero',()=>{context.feedState.outlook='Unavailable';context.updatePriority();assert.equal(element('past-events-count').textContent,'Feed unavailable');assert.doesNotMatch(element('past-events-list').innerHTML,/G20/)});
verify('archive navigation and outlook controls present',()=>{for(const id of ['past-events','past-events-jump','past-events-outlook','past-events-count','past-events-list'])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);assert.match(html,/option value="past">Past events/);assert.match(html,/data-window="past"/)});
console.log(count+'/'+count+' passed');
