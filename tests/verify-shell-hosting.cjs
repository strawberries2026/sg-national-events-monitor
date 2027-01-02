const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),raw=p=>fs.readFileSync(path.join(root,p)),sw=raw('sw.js').toString(),policy=raw('report-policy-5t1.js').toString();
const table=JSON.parse(sw.match(/const STATIC=(\{[^\n]+\});/)[1]);
const scope='https://rehearsal.invalid/sg-national-events-monitor/';
const shell='sg-events-shell-v18-v33g-weekly',old='sg-events-shell-v13-5y1',data='sg-events-last-known-reports-v1';
const aliases={'index.html':'','pwa-check.html':'pwa-check','public-holidays-5r1/index.html':'public-holidays-5r1/'};
const reverse=Object.fromEntries(Object.entries(aliases).map(([p,a])=>[a,p]));
function harness(opt={}){
 const caches=new Map(),handlers={},calls=[],nav={onLine:true};let skipped=false,claimed=false;
 const getCache=name=>{
  if(!caches.has(name))caches.set(name,new Map());
  const storage=caches.get(name);
  return {put:async(key,r)=>storage.set(key,r.clone()),match:async(key)=>storage.get(key)?.clone()};
 };
 const cacheApi={open:async n=>getCache(n),delete:async n=>caches.delete(n),keys:async()=>[...caches.keys()]};
 const context=vm.createContext({URL,TextEncoder,TextDecoder,Uint8Array,Response,AbortController,Date,setTimeout,clearTimeout,crypto:crypto.webcrypto,caches:cacheApi,
 self:{registration:{scope},navigator:nav,addEventListener:(n,f)=>handlers[n]=f,skipWaiting:async()=>{skipped=true},clients:{claim:async()=>{claimed=true}}},
 importScripts(){vm.runInContext(policy,context)},
 fetch:async(url,init)=>{
  calls.push([url,init.redirect,init.credentials]);
  assert.ok(url.startsWith(scope),'non-rehearsal URL requested');
  const p=url.slice(scope.length);
  if((opt.cloudflare&&Object.hasOwn(aliases,p)) || p===opt.redirectAsset || (opt.canonicalRedirect&&p==='pwa-check')){
   if(init.redirect==='error')throw Error('Redirect blocked');
   assert.equal(init.redirect,'manual');
   // This is what Fetch exposes to a worker on a manual redirect; Location is never read.
   return {type:'opaqueredirect',status:0,url,redirected:false,headers:new Headers({Location:'https://untrusted.invalid/not-followed'})};
  }
  const f=Object.hasOwn(reverse,p)?reverse[p]:p;
  if(!Object.hasOwn(table,f))return Object.assign(new Response('missing',{status:404}),{});
  const m=table[f],bytes=Buffer.from(raw(f));
  if(opt.tamper===f)bytes[0]^=1;
  const type=opt.badMime===f?'text/plain':m.type.split('|')[0];
  const r=new Response(bytes,{headers:{'Content-Type':type}});
  Object.defineProperty(r,'url',{value:opt.wrongUrl===f?'https://untrusted.invalid/unexpected':url});return r;
 }});
 vm.runInContext(sw,context);
 const event=n=>{let promise;handlers[n]({waitUntil:p=>{promise=p}});return promise};
 function get(p){let response;handlers.fetch({request:{url:new URL(p,scope).href,method:'GET'},respondWith:p=>{response=p}});return response}
 return {caches,nav,calls,event,get,getCache,skipped:()=>skipped,claimed:()=>claimed};
}
test('ordinary direct-file host installs all 12 exact assets without unnecessary alternate requests',async()=>{const h=harness();await h.event('install');assert.equal(h.caches.get(shell).size,12);assert.ok(h.skipped());assert.equal(h.calls.length,12)});
test('Cloudflare clean routes install 12 exact verified assets, not 15 duplicate entries',async()=>{const h=harness({cloudflare:true});await h.event('install');assert.equal(h.caches.get(shell).size,12);assert.equal(h.calls.length,15);for(const [p,a] of Object.entries(aliases)){assert.ok(h.calls.some(x=>x[0]===scope+p&&x[1]==='manual'));assert.ok(h.calls.some(x=>x[0]===scope+a&&x[1]==='error'))}assert.ok(h.calls.every(x=>x[0].startsWith(scope)&&x[2]==='omit'))});
test('all clean and original HTML routes work offline from the same verified cached bytes',async()=>{const h=harness({cloudflare:true});await h.event('install');h.nav.onLine=false;let calls=h.calls.length;for(const [p,a] of Object.entries(aliases)){for(const route of [p,a]){const r=await h.get(route);assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),raw(p))}}assert.equal(h.calls.length,calls)});
test('unknown paths, unauthorized queries and external origins are not intercepted',async()=>{const h=harness();assert.equal(h.get('unknown'),undefined);assert.equal(h.get('pwa-check?unknown=1'),undefined);assert.equal(h.get('https://untrusted.invalid/pwa-check'),undefined)});
test('non-HTML asset redirect fails the atomic install and leaves no incomplete shell',async()=>{const h=harness({redirectAsset:'report-policy-5t1.js'});await assert.rejects(h.event('install'));assert.ok(!h.caches.has(shell));assert.ok(!h.skipped())});
test('second redirect on fixed canonical HTML route is rejected, never followed',async()=>{const h=harness({cloudflare:true,canonicalRedirect:true});await assert.rejects(h.event('install'));assert.ok(!h.caches.has(shell));assert.ok(h.calls.every(x=>x[0].startsWith(scope)))});
test('altered bytes from canonical route cannot pass release hash',async()=>{const h=harness({cloudflare:true,tamper:'pwa-check.html'});await assert.rejects(h.event('install'),/Shell integrity mismatch/);assert.ok(!h.caches.has(shell));assert.ok(!h.skipped())});
test('unexpected final URL or MIME type fails closed',async()=>{for(const options of [{cloudflare:true,wrongUrl:'index.html'},{cloudflare:true,badMime:'index.html'}]){const h=harness(options);await assert.rejects(h.event('install'),/Shell response mismatch/);assert.ok(!h.caches.has(shell))}});
test('activation removes obsolete shell only; retained report cache is untouched',async()=>{const h=harness({cloudflare:true});await h.event('install');await h.getCache(old).put(scope+'index.html',new Response('old'));await h.getCache(data).put(scope+'data/events.json',new Response('retained'));await h.event('activate');assert.ok(h.claimed());assert.ok(!h.caches.has(old));assert.equal(h.caches.get(data).size,1);assert.equal(h.caches.get(shell).size,12)});
