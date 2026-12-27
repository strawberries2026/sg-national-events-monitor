'use strict';
importScripts('./report-policy-5t1.js');
const P=SGReportPolicy, SCOPE=self.registration.scope;
const SHELL='sg-events-shell-v11-5v1', DATA='sg-events-last-known-reports-v1';
const STATIC={"index.html":{"type":"text/html","size":135890,"sha256":"c5bcd42918104bd1964a303ce77298353b3d474a068b05130e3c2cf127c98b92"},"manifest.webmanifest":{"type":"application/manifest+json|application/json|application/octet-stream","size":925,"sha256":"d9af143690326de9cd6e06c5cbce44233039dee7e0709af1e3ebd58fe40b373d"},"pwa-check.html":{"type":"text/html","size":5207,"sha256":"f4c1881735c28b7ebecf738ed16c43eaf70b8a29e52b161f67398f71f0c6a87d"},"icons/app-icon.svg":{"type":"image/svg+xml","size":860,"sha256":"6592d65216bc263e2867190749b3237bd9d850249a26d7704dc7fb9d4ad988f6"},"icons/sg-national-events-icon-192.png":{"type":"image/png","size":61786,"sha256":"f87557868a5adf790c14489f3284f5d4a0a11b66cb210a61f9f01b909c4249db"},"icons/sg-national-events-icon-512.png":{"type":"image/png","size":313359,"sha256":"6fc5000626b8c380169dcb40d762e62824993638982124fe47c2d82c9d8ea7ec"},"report-policy-5t1.js":{"type":"javascript","size":6158,"sha256":"a03d6a2aaf08d60b39802fb0eea20d593f27e5aa2f5a7f596528bd0209de4dce"},"report-client-5t1.js":{"type":"javascript","size":4558,"sha256":"96035fa602620a02774620a40ebba6b50237568f0d1242f2883d1dd30fb0d06e"},"public-holidays-5r1/index.html":{"type":"text/html","size":4337,"sha256":"bc8774192bf5186ff9bce534e1d7c40a0a425f590f094835594d5c3986d4fa2e"},"public-holidays-5r1/reference.css":{"type":"text/css","size":8960,"sha256":"769efe05f419be268b1f350611d56350d083e6c33af5fc102e711d63930333a4"},"public-holidays-5r1/reference.js":{"type":"javascript","size":9025,"sha256":"55e2f230733f768509d1099caec543e695fae2ec27ec812c48c4d13fb32640f7"},"public-holidays-5r1/snapshot.json":{"type":"application/json","size":2774,"sha256":"8abb0edd9171772d6b92de5e7b69419b00300015c33746d7850e58ba6e6f7148"}};
const urls=new Map(Object.entries(STATIC).map(([p,v])=>[new URL(p,SCOPE).href,v]));
const reports=new Map(Object.keys(P.reports).map(p=>[new URL(p,SCOPE).href,p]));
const inflight=new Map();
const offline=()=>self.navigator.onLine===false;
const json=(raw,mode)=>new Response(raw,{status:200,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-SG-Report-Mode':mode}});
const missing=()=>new Response('Report unavailable',{status:503,headers:{'Content-Type':'text/plain','Cache-Control':'no-store','X-SG-Report-Mode':'unavailable'}});
const request=(url,signal)=>fetch(url,{cache:'no-store',redirect:'error',credentials:'omit',signal});
async function verifiedAsset(url,signal){
 const m=urls.get(url),r=await request(url,signal);
 if(r.status!==200||r.redirected||r.url!==url||!m.type.split('|').some(t=>(r.headers.get('content-type')||'').toLowerCase().split(';')[0].trim().includes(t)))throw Error('Shell response mismatch');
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
 const obsolete=new Set(['sg-events-shell-v8','sg-events-shell-v9-holidays-5r1']);
 for(const k of await caches.keys())if(obsolete.has(k))await caches.delete(k);
 await self.clients.claim();
})()));
async function shell(url){
 const c=await caches.open(SHELL),hit=await c.match(url);
 if(hit)return hit;
 if(!offline())try{const r=await P.bounded(s=>verifiedAsset(url,s));try{await c.put(url,r.clone())}catch{}return r}catch{}
 return new Response('App file unavailable. Reopen online to restore offline support.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
}
async function getStored(url,path){
 try{const c=await caches.open(DATA);return {c,old:await P.cached(path,await c.match(url))}}catch{return {c:null,old:null}}
}
const usable=old=>old&&old.time<=Date.now();
async function readReport(url,path){
 if(offline()){const {old}=await getStored(url,path);return usable(old)?json(old.raw,'last-known'):missing()}
 if(inflight.has(url)){const shared=await inflight.get(url);return shared.clone()}
 const task=(async()=>{
  const {c,old}=await getStored(url,path);
  try{
   const attempt=url+'?ts='+Date.now();
   const next=await P.bounded(async signal=>P.read(path,await request(attempt,signal),attempt));
   // Re-read immediately before commit; no late response or older snapshot may replace good data.
   const latest=(await getStored(url,path)).old;
   const previous=latest||old, relation=P.compare(next,previous);
   if(relation==='older'||relation==='conflict')return usable(previous)?json(previous.raw,'last-known'):missing();
   if(!c)return json(next.raw,'network-not-saved');
   try{await c.put(url,json(next.raw,'stored'));return json(next.raw,'network')}catch{return json(next.raw,'network-not-saved')}
  }catch{
   const current=(await getStored(url,path)).old||old;
   return usable(current)?json(current.raw,'last-known'):missing();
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
  const alias=key===SCOPE?new URL('index.html',SCOPE).href:key===new URL('public-holidays-5r1/',SCOPE).href?new URL('public-holidays-5r1/index.html',SCOPE).href:key;
  if(urls.has(alias)){event.respondWith(shell(alias));return}
 }
 // Unknown paths, query parameters, external sources and non-GET requests are not intercepted.
});
