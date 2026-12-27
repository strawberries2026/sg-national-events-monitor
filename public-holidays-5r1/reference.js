"use strict";
// Frozen, same-origin reference only. No provider contact, schedule integration,
// write path, periodic task, storage mutation, credentials or monitoring controls.
(()=>{
 const HASH="8abb0edd9171772d6b92de5e7b69419b00300015c33746d7850e58ba6e6f7148";
 const PATH="./snapshot.json", MAX_BYTES=16384, DATASET="d_8ef23381f9417e4d4254ee8b4dcdb176";
 const START="2025-01-01", END="2027-12-31", RETRIEVED="2026-12-27T05:37:54.436123+08:00";
 const DAYS=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
 const assert=(x,msg)=>{if(!x)throw Error(msg)};
 const dayMs=x=>Date.parse(x+"T00:00:00Z");
 const dateOK=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(dayMs(x))&&new Date(dayMs(x)).toISOString().slice(0,10)===x;
 const exact=(o,keys)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
 function validate(o){
  assert(exact(o,["schema","mode","datasetId","retrievedSGT","catalogueUpdated","coverageStart","coverageEnd","sourceCount","crosscheckedCount","rows"]),"Invalid snapshot envelope");
  assert(o.schema==="sg-mom-holidays-reference-v1"&&o.mode==="FROZEN_REFERENCE_ONLY"&&o.datasetId===DATASET&&o.retrievedSGT===RETRIEVED&&o.catalogueUpdated==="2026-07-03"&&o.coverageStart===START&&o.coverageEnd===END&&o.sourceCount===104&&o.crosscheckedCount===38,"Unexpected reference metadata");
  assert(Array.isArray(o.rows)&&o.rows.length===38,"Unexpected record count");
  const ids=new Set(),counts={2025:0,2026:0,2027:0};
  const rows=o.rows.map(row=>{
   assert(exact(row,["date","day","holiday"]),"Invalid record fields");
   const {date,day,holiday}=row;
   assert(dateOK(date)&&date>=START&&date<=END&&day===DAYS[new Date(dayMs(date)).getUTCDay()],"Invalid holiday date or weekday");
   assert(typeof holiday==="string"&&holiday.length>0&&holiday.length<=120&&holiday===holiday.trim()&&holiday===holiday.normalize("NFC")&&/^[\p{L}\p{M}\p{N} .,'’()\-]+$/u.test(holiday)&&/\p{L}/u.test(holiday),"Invalid holiday label");
   const identity=date+"\u0000"+holiday;assert(!ids.has(identity),"Duplicate holiday");ids.add(identity);counts[date.slice(0,4)]++;
   return Object.freeze({date,day,holiday});
  });
  rows.sort((a,b)=>a.date.localeCompare(b.date)||a.holiday.localeCompare(b.holiday,"en"));
  assert(counts[2025]===12&&counts[2026]===14&&counts[2027]===12,"Unexpected year counts");
  return Object.freeze(rows);
 }
 async function verifyBytes(bytes, cryptoImpl){
  assert(bytes instanceof ArrayBuffer&&bytes.byteLength<=MAX_BYTES&&bytes.byteLength>0,"Invalid snapshot size");
  assert(cryptoImpl?.subtle,"Integrity validation unavailable");
  const digest=Array.from(new Uint8Array(await cryptoImpl.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
  assert(digest===HASH,"Snapshot integrity mismatch");
  return validate(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)));
 }
 function sgtDate(now=new Date()){
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Singapore",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
  const get=k=>parts.find(p=>p.type===k)?.value;
  return get("year")+"-"+get("month")+"-"+get("day");
 }
 const dateLabel=(date,opts={day:"numeric",month:"long",year:"numeric"})=>new Intl.DateTimeFormat("en-SG",{...opts,timeZone:"UTC"}).format(new Date(dayMs(date)));
 function model(rows,today,mode="upcoming",year="all"){
  assert(dateOK(today),"Invalid device date");
  assert(["upcoming","past","all"].includes(mode)&&["all","2025","2026","2027"].includes(year),"Invalid calendar filter");
  const nextCandidate=rows.find(r=>r.date>=today);
  const upcoming=rows.filter(r=>r.date>=today),past=rows.filter(r=>r.date<today);
  const within=today>=START&&today<=END;
  // Never present an upcoming date from a future snapshot when clock predates capture.
  const clockBeforeCapture=today<RETRIEVED.slice(0,10);
  const next=within&&!clockBeforeCapture?nextCandidate:null;
  let filtered=rows.filter(r=>(year==="all"||r.date.startsWith(year))&&(mode==="all"||mode==="upcoming"&&r.date>=today||mode==="past"&&r.date<today));
  if(mode==="past")filtered=filtered.reverse();
  return {next,daysUntil:next?(dayMs(next.date)-dayMs(today))/86400000:null,upcoming:upcoming.length,past:past.length,within,clockBeforeCapture,filtered};
 }
 const api={validate,verifyBytes,sgtDate,model,dateLabel,HASH,PATH};
 if(typeof module!=="undefined"&&module.exports){module.exports=api;return}
 if(typeof document==="undefined")return;
 const find=id=>document.getElementById(id),create=(tag,cls,text)=>{
  const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;
 };
 const status=find("snapshot-state"),content=find("holiday-content"),list=find("holiday-list"),year=find("holiday-year"),buttons=[...document.querySelectorAll("[data-mode]")];
 let rows=null,mode="upcoming";
 function render(){
  if(!rows)return;
  const today=sgtDate(),m=model(rows,today,mode,year.value),warning=find("coverage-warning");
  find("date-context").textContent="Calendar date: "+dateLabel(today)+" SGT · based on device clock, independent of the event schedule.";
  warning.hidden=m.within&&!m.clockBeforeCapture;
  warning.textContent=!m.within?"Device date is outside displayed coverage. This snapshot cannot establish holidays outside 2025–2027.":m.clockBeforeCapture?"Device date is earlier than the snapshot capture date. Check your clock before relying on upcoming dates.":"";
  find("next-name").textContent=m.next?m.next.holiday:m.within&&!m.clockBeforeCapture?"No remaining date in this snapshot":"Upcoming date not established";
  find("next-date").textContent=m.next?m.next.day+", "+dateLabel(m.next.date):"Check the source for dates outside this snapshot.";
  find("next-in").textContent=m.daysUntil===null?"Reference only":m.daysUntil===0?"Today":m.daysUntil===1?"1 day":m.daysUntil+" days";
  find("upcoming-count").textContent=String(m.upcoming);
  find("past-count").textContent=String(m.past);
  find("holiday-count").textContent=m.filtered.length+" matching "+(m.filtered.length===1?"record":"records")+" · within included snapshot";
  buttons.forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode===mode)));
  list.replaceChildren();
  if(!m.filtered.length){list.append(create("p","empty","No dates in this selection. Try All or change the year."));return}
  let lastYear=null;
  for(const r of m.filtered){
   const y=r.date.slice(0,4);
   if(y!==lastYear){list.append(create("h3","year-heading",y));lastYear=y}
   const item=create("article","holiday-row"),tile=create("div","date-tile"),info=create("div","holiday-info");
   tile.setAttribute("aria-hidden","true");tile.append(create("span","",dateLabel(r.date,{month:"short"})),create("b","",String(Number(r.date.slice(8)))),create("span","",r.day.slice(0,3)));
   info.append(create("h3","",r.holiday),create("p","",r.day+" · "+dateLabel(r.date)));
   if(r.date===today)info.append(create("span","pill healthy","Today"));
   else if(r.holiday.endsWith(" (Observed)"))info.append(create("span","pill","Observed date"));
   item.append(tile,info);list.append(item);
  }
 }
 async function load(){
  try{
   const response=await fetch(PATH,{credentials:"omit",cache:"no-store",redirect:"error"});
   assert(response.ok&&!response.redirected&&response.url===new URL(PATH,location.href).href,"Snapshot asset is unavailable");
   assert((response.headers.get("content-type")||"").toLowerCase().startsWith("application/json"),"Unexpected snapshot type");
   const n=response.headers.get("content-length");assert(n===null||/^\d+$/.test(n)&&Number(n)<=MAX_BYTES,"Oversized snapshot");
   // This app-owned resource is 2.8 KB. Stop reading if unexpected size crosses cap.
   const reader=response.body.getReader();let length=0;const parts=[];
   try{for(;;){const {value,done}=await reader.read();if(done)break;length+=value.byteLength;assert(length<=MAX_BYTES,"Oversized snapshot");parts.push(value)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
   const bytes=new Uint8Array(length);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength}
   rows=await verifyBytes(bytes.buffer,crypto);
   content.hidden=false;render();status.className="status ok";status.textContent="38 cross-checked records loaded · snapshot integrity verified · no live refresh.";
  }catch{rows=null;content.hidden=true;list.replaceChildren();status.className="status error";status.textContent="Reference unavailable or integrity check failed. No records displayed. Reconnect and reopen the reference."}
 }
 buttons.forEach(b=>b.addEventListener("click",()=>{mode=b.dataset.mode;render()}));
 year.addEventListener("change",render);
 find("reset-filters").addEventListener("click",()=>{mode="upcoming";year.value="all";render()});
 addEventListener("focus",render);document.addEventListener("visibilitychange",()=>{if(!document.hidden)render()});
 load();
})();
