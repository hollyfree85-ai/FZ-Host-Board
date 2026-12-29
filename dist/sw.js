const VERSION='1.2.145',CACHE='fz-host-next-'+VERSION;
// Reinstall the silent host reminder assets in the existing offline cache.
const ASSETS=['./','./index.html','./style.css','./core.js','./transport.js','./communications.js','./sms-device-store.js','./mode-b-client.js','./reservation-flow.js','./reservation-log.js','./party-recommendations.js','./reservation-quota.js','./party-ui.js','./app.js','./busser-floor.js','./busser-panel.js','./busser-link.js','./history-log.js','./history-pdf.js','./floor-alerts.js','./cut-alerts.js','./table-alerts.js','./voice-commands.js','./app-updates.js','./app-config.json','./version.json','./manifest.webmanifest','./pdf-vendor/pdfmake.min.js','./pdf-vendor/vfs_fonts.js','./firebase-app-compat.js','./firebase-database-compat.js','./icon-192.png','./icon-512.png'].map(path=>/\.(js|css)$/.test(path)?path+'?v='+VERSION:path);
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS.map(url=>new Request(url,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('fz-host-next-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
 const url=new URL(e.request.url);
 if(e.request.method!=='GET'||url.origin!==self.location.origin)return;
 // The Host updater uses this probe only for the installed release number.
 if(url.pathname===new URL('app-config.json',self.registration.scope).pathname&&/^\?update=\d+$/.test(url.search)){
  e.respondWith(new Response(JSON.stringify({version:VERSION}),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}}));
  return;
 }
 e.respondWith(fetch(e.request,{cache:'no-cache'}).then(r=>{if(r.ok&&!new URL(e.request.url).searchParams.has('update')){const copy=r.clone();e.waitUntil(caches.open(CACHE).then(c=>c.put(e.request,copy)));}return r;}).catch(async()=>{const cache=await caches.open(CACHE);return await cache.match(e.request)||(e.request.mode==='navigate'?await cache.match('./index.html'):null)||Response.error();}));});
