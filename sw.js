const CACHE='ysg-pwa-v4';
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(['./','./index.html','./src/app.css?v=receipt-confirm-1','./src/app.js?v=receipt-confirm-1','./config.js?v=receipt-confirm-1','./manifest.webmanifest','./icon.svg']))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k))))));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||(windowlessApi()&&u.href.startsWith(windowlessApi())))return;e.respondWith(caches.match(e.request).then(c=>c||fetch(e.request)));});
function windowlessApi(){return self.__API_URL||'';}

