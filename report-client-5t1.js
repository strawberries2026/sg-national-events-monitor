'use strict';
// Reuses the existing render callbacks without reloading the page or modifying schedules.
globalThis.SGReports=(()=>{
 const P=SGReportPolicy, watches=new Map();
 const labels={network:'Retrieved from app server · saved for offline',
  'network-not-saved':'Retrieved from app server · offline copy not saved',
  direct:'Retrieved · offline saving not confirmed',
  'last-known':'Last-known saved snapshot · not a live check',
  displayed:'Previously displayed snapshot · refresh unavailable',
  unavailable:'Unavailable · no usable snapshot',checking:'Checking…'};
 let lastRefresh=0, timer=null, activeBatch=null, queued=false;
 const online=()=>navigator.onLine!==false;
 const status=()=>{
  const root=document.getElementById('report-cache-summary'), detail=document.getElementById('report-cache-details');
  if(!root||!detail)return;
  const rows=[...watches.values()], tally=mode=>rows.filter(x=>x.mode===mode).length;
  const pending=5-rows.length+tally('checking'), saved=tally('last-known')+tally('displayed'), unavailable=tally('unavailable');
  const retrieved=tally('network')+tally('network-not-saved')+tally('direct');
  root.textContent=(online()?'Browser online':'Browser offline')+' · '+[retrieved?retrieved+' retrieved':null,saved?saved+' last-known':null,unavailable?unavailable+' unavailable':null,pending?pending+' checking':null].filter(Boolean).join(' · ')+'. Report timestamps are retained; source checks are not live.';
  detail.replaceChildren(...rows.map(x=>{
   const line=document.createElement('li');
   const fmt=value=>value?new Date(value).toLocaleString('en-SG',{timeZone:'Asia/Singapore',dateStyle:'medium',timeStyle:'short'})+' SGT':'Unknown';
   const info=x.current?P.collectionInfo(x.path,x.current.d):null;
   const revision=info?' · Report revision: '+fmt(info.revision):'';
   const collection=info&&x.path==='data/events.json'?' · Reported collection snapshot: '+fmt(info.collection)+(info.kind==='manual-revision'?' · Manual revision':''):'';
   line.textContent=P.reports[x.path].label+': '+labels[x.mode]+revision+collection;return line;
  }));
 };
 async function run(w){
  if(w.running)return w.running;
  w.running=(async()=>{
   try{
    const url=new URL(w.path+'?ts='+Date.now(),document.baseURI).href;
    // A controlled worker's own 2.5s deadline leaves time for the fallback response.
    const {next,mode}=await P.bounded(async signal=>{
     const controller=navigator.serviceWorker?.controller;
     const response=await fetch(url,{cache:'no-store',redirect:'error',credentials:'omit',signal});
     const reported=response.headers.get('X-SG-Report-Mode');
     const controlled=!!controller&&controller===navigator.serviceWorker?.controller&&['network','network-not-saved','last-known'].includes(reported);
     const mode=controlled?reported:'direct';
     const next=await P.read(w.path,response,url,Date.now(),controlled);
     return {next,mode};
    },4000);
    const relation=P.compare(next,w.current);
    if(relation==='older'||relation==='conflict')throw Error('Report rollback or conflict');
    if(relation==='new'){
     w.success(next.d);
     w.current=next;
    }
    w.mode=online()?mode:mode==='last-known'?'last-known':'displayed';
   }catch{
    if(w.current)w.mode='displayed';
    else{w.mode='unavailable';try{w.failure()}catch{}}
   }finally{status()}
  })();
  try{await w.running}finally{w.running=null}
 }
 function watch(path,success,failure){
  if(!Object.hasOwn(P.reports,path)||watches.has(path))throw Error('Unexpected report watch');
  const w={path,success,failure,mode:'checking',current:null,running:null};watches.set(path,w);status();void run(w);
 }
 function refresh(){
  if(activeBatch){queued=true;return activeBatch}
  lastRefresh=Date.now();
  activeBatch=Promise.all([...watches.values()].map(w=>run(w))).finally(()=>{
   activeBatch=null;
   if(queued){queued=false;schedule()}
  });
  return activeBatch;
 }
 function schedule(){
  clearTimeout(timer);if(!online())return;
  // Debounce network flapping; only one batch per 15 seconds, no polling loop.
  timer=setTimeout(async()=>{
   await Promise.all([...watches.values()].map(w=>w.running));
   if(online())void refresh();
  },Math.max(500,15000-(Date.now()-lastRefresh)));
 }
 window.addEventListener('offline',()=>{
  clearTimeout(timer);
  for(const w of watches.values())if(w.current&&w.mode!=='last-known')w.mode='displayed';
  status();
 });
 window.addEventListener('online',()=>{status();schedule()});
 navigator.serviceWorker?.addEventListener('controllerchange',()=>{if(online())schedule()});
 function ready(){document.getElementById('report-cache-refresh')?.addEventListener('click',()=>{void refresh()});status()}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready,{once:true});else ready();
 return Object.freeze({watch,refresh});
})();
