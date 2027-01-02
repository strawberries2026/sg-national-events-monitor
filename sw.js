'use strict';
importScripts('./report-policy-5t1.js');
const P=SGReportPolicy, SCOPE=self.registration.scope;
const SHELL='sg-events-shell-v18-v33g-weekly', DATA='sg-events-last-known-reports-v1';
const STATIC={"index.html":{"type":"text/html","size":172023,"sha256":"8ea82c3eb61d2d63f5285b918a050f20450f27c0d9090f780fd58b80798996b9"},"manifest.webmanifest":{"type":"application/manifest+json|application/json|application/octet-stream","size":925,"sha256":"d9af143690326de9cd6e06c5cbce44233039dee7e0709af1e3ebd58fe40b373d"},"pwa-check.html":{"type":"text/html","size":5207,"sha256":"f4c1881735c28b7ebecf738ed16c43eaf70b8a29e52b161f67398f71f0c6a87d"},"icons/app-icon.svg":{"type":"image/svg+xml","size":860,"sha256":"6592d65216bc263e2867190749b3237bd9d850249a26d7704dc7fb9d4ad988f6"},"icons/sg-national-events-icon-192.png":{"type":"image/png","size":61786,"sha256":"f87557868a5adf790c14489f3284f5d4a0a11b66cb210a61f9f01b909c4249db"},"icons/sg-national-events-icon-512.png":{"type":"image/png","size":313359,"sha256":"6fc5000626b8c380169dcb40d762e62824993638982124fe47c2d82c9d8ea7ec"},"report-policy-5t1.js":{"type":"javascript","size":7399,"sha256":"3761b9556d2bf03c265fbe0a6a47713269ec830fb52d30cc4a33606ceacb5da0"},"report-client-5t1.js":{"type":"javascript","size":4874,"sha256":"901e3cdad4b962e4847d9e3f10507b0881221fdbf873e17a803c6c6b0b58ac10"},"public-holidays-5r1/index.html":{"type":"text/html","size":4337,"sha256":"bc8774192bf5186ff9bce534e1d7c40a0a425f590f094835594d5c3986d4fa2e"},"public-holidays-5r1/reference.css":{"type":"text/css","size":8960,"sha256":"769efe05f419be268b1f350611d56350d083e6c33af5fc102e711d63930333a4"},"public-holidays-5r1/reference.js":{"type":"javascript","size":9025,"sha256":"55e2f230733f768509d1099caec543e695fae2ec27ec812c48c4d13fb32640f7"},"public-holidays-5r1/snapshot.json":{"type":"application/json","size":2774,"sha256":"8abb0edd9171772d6b92de5e7b69419b00300015c33746d7850e58ba6e6f7148"}};
const urls=new Map(Object.entries(STATIC).map(([p,v])=>[new URL(p,SCOPE).href,v]));
// Static hosts such as Cloudflare Pages canonicalise three public HTML file URLs.
// Probe only the original allowlisted path. If it redirects, do not follow its Location;
// request the fixed same-origin canonical route instead, then still verify the exact bytes.
const htmlRoutes=new Map([
 ['index.html',''],
 ['pwa-check.html','pwa-check'],
 ['public-holidays-5r1/index.html','public-holidays-5r1/']
].map(([file,route])=>[new URL(file,SCOPE).href,new URL(route,SCOPE).href]));
const routeAliases=new Map([...htmlRoutes].map(([file,route])=>[route,file]));
const reports=new Map(Object.keys(P.reports).map(p=>[new URL(p,SCOPE).href,p]));
const inflight=new Map();
const offline=()=>self.navigator.onLine===false;
const json=(raw,mode)=>new Response(raw,{status:200,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-SG-Report-Mode':mode}});
const missing=()=>new Response('Report unavailable',{status:503,headers:{'Content-Type':'text/plain','Cache-Control':'no-store','X-SG-Report-Mode':'unavailable'}});
const request=(url,signal)=>fetch(url,{cache:'no-store',redirect:'error',credentials:'omit',signal});
async function verifiedAsset(url,signal){
 const m=urls.get(url);
 let expected=url,r;
 if(htmlRoutes.has(url)){
  r=await fetch(url,{cache:'no-store',redirect:'manual',credentials:'omit',signal});
  if(r.type==='opaqueredirect'){
   expected=htmlRoutes.get(url);
   r=await request(expected,signal);
  }
 }else r=await request(url,signal);
 if(r.status!==200||r.redirected||r.url!==expected||!m.type.split('|').some(t=>(r.headers.get('content-type')||'').toLowerCase().split(';')[0].trim().includes(t)))throw Error('Shell response mismatch');
 const bytes=await P.bytes(r,m.size);
 if(bytes.byteLength!==m.size)throw Error('Shell length mismatch');
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 if(hash!==m.sha256)throw Error('Shell integrity mismatch');
 return new Response(bytes,{headers:{'Content-Type':r.headers.get('content-type'),'Cache-Control':'no-store'}});
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
 try{
  const c=await caches.open(SHELL);
  // All bytes must match the release manifest before the worker can activate.
  const assets=await Promise.all([...urls.keys()].map(async u=>[u,await P.bounded(s=>verifiedAsset(u,s),12000)]));
  for(const [u,r] of assets)await c.put(u,r);
  await self.skipWaiting();
 }catch(e){await caches.delete(SHELL);throw e}
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 // Only obsolete shell namespaces belonging to this app; never delete last-known reports.
 const obsolete=new Set(['sg-events-shell-v8','sg-events-shell-v9-holidays-5r1','sg-events-shell-v11-5v1','sg-events-shell-v12-5w2','sg-events-shell-v13-5y1']);
 for(const k of await caches.keys())if(obsolete.has(k))await caches.delete(k);
 await self.clients.claim();
})()));
async function shell(url){
 const c=await caches.open(SHELL),hit=await c.match(url);
 if(hit)return hit;
 if(!offline())try{const r=await P.bounded(s=>verifiedAsset(url,s));try{await c.put(url,r.clone())}catch{}return r}catch{}
 return new Response('App file unavailable. Reopen online to restore offline support.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
}
// Independent, bounded IndexedDB fallback: one validated public report per allowlisted path.
const BACKUP_DB='sg-events-report-backup-v1', BACKUP_STORE='reports', BACKUP_DEADLINE=350;
function backupValue(path,record){
 try{
  if(!record||typeof record.raw!=='string'||record.raw.length>P.MAX||new TextEncoder().encode(record.raw).byteLength>P.MAX)return null;
  return P.validate(path,record.raw,Infinity);
 }catch{return null}
}
function backupAccess(path,next){
 if(!Object.hasOwn(P.reports,path)||typeof indexedDB==='undefined')return Promise.resolve(null);
 return new Promise(resolve=>{
  let done=false,db,tx,opening,value=null,timer;
  const finish=(result,abort=false)=>{
   if(done)return;done=true;clearTimeout(timer);
   if(abort){try{tx?.abort()}catch{}try{opening?.transaction?.abort()}catch{}}
   try{db?.close()}catch{}
   resolve(result);
  };
  timer=setTimeout(()=>finish(null,true),BACKUP_DEADLINE);
  try{
   opening=indexedDB.open(BACKUP_DB,1);
   opening.onblocked=()=>finish(null,true);
   opening.onerror=()=>finish(null,true);
   opening.onupgradeneeded=()=>{
    if(done){try{opening.transaction.abort()}catch{}return}
    const opened=opening.result;
    if(!opened.objectStoreNames.contains(BACKUP_STORE))opened.createObjectStore(BACKUP_STORE);
   };
   opening.onsuccess=()=>{
    db=opening.result;
    if(done){db.close();return}
    try{
     tx=db.transaction(BACKUP_STORE,next?'readwrite':'readonly');
     tx.oncomplete=()=>finish(value);
     tx.onabort=tx.onerror=()=>finish(null,true);
     const store=tx.objectStore(BACKUP_STORE),read=store.get(path);
     read.onerror=()=>finish(null,true);
     read.onsuccess=()=>{
      if(done)return;
      const old=backupValue(path,read.result);
      if(!next){value=old;return}
      // The compare and put share one read/write transaction, even across worker instances.
      const relation=P.compare(next,old);
      if(relation==='older'||relation==='conflict'){value={saved:false,blocked:old};return}
      try{
       const write=store.put({raw:next.raw},path);
       write.onerror=()=>finish(null,true);
       value={saved:true};
      }catch{finish(null,true)}
     };
    }catch{finish(null,true)}
   };
  }catch{finish(null,true)}
 });
}
async function getPrimary(url,path){
 try{const c=await caches.open(DATA);return {c,old:await P.cached(path,await c.match(url))}}catch{return {c:null,old:null}}
}
const newest=(primary,backup)=>!primary?backup:backup&&backup.time>primary.time?backup:primary;
async function getStored(url,path){
 const [primary,backup]=await Promise.all([getPrimary(url,path),backupAccess(path)]);
 return {c:primary.c,old:newest(primary.old,backup)};
}
const usable=old=>old&&old.time<=Date.now();
const retained=old=>usable(old)?json(old.raw,'last-known'):missing();
async function readReport(url,path){
 if(offline()){const {old}=await getStored(url,path);return retained(old)}
 if(inflight.has(url)){const shared=await inflight.get(url);return shared.clone()}
 const task=(async()=>{
  const {old}=await getStored(url,path);
  try{
   const attempt=url+'?ts='+Date.now();
   const next=await P.bounded(async signal=>P.read(path,await request(attempt,signal),attempt));
   // Re-read current durable state before accepting a report; never replace newer or conflicting data.
   const latest=await getStored(url,path),previous=newest(latest.old,old),relation=P.compare(next,previous);
   if(relation==='older'||relation==='conflict')return retained(previous);
   const backup=await backupAccess(path,next);
   if(backup?.blocked)return retained(newest(latest.old,backup.blocked));
   // A separate cache write may fail (eviction/quota); the committed backup is still usable.
   let primarySaved=false;
   try{
    const current=await getPrimary(url,path),r=P.compare(next,current.old);
    if(r==='older'||r==='conflict')return retained(current.old);
    if(current.c){await current.c.put(url,json(next.raw,'stored'));primarySaved=true}
   }catch{}
   return json(next.raw,primarySaved||backup?.saved?'network':'network-not-saved');
  }catch{
   const current=newest((await getStored(url,path)).old,old);
   return retained(current);
  }
 })();
 inflight.set(url,task);
 try{return (await task).clone()}finally{if(inflight.get(url)===task)inflight.delete(url)}
}
self.addEventListener('fetch',event=>{
 const req=event.request;if(req.method!=='GET')return;
 const u=new URL(req.url), base=new URL(SCOPE);
 if(u.origin!==base.origin||!u.pathname.startsWith(base.pathname))return;
 const key=u.origin+u.pathname;
 if(reports.has(key)&&(u.search===''||/^\?ts=\d{1,17}$/.test(u.search))){
  event.respondWith(readReport(key,reports.get(key)));return;
 }
 if(u.search===''){
  const alias=routeAliases.get(key)||key;
  if(urls.has(alias)){event.respondWith(shell(alias));return}
 }
 // Unknown paths, query parameters, external sources and non-GET requests are not intercepted.
});
