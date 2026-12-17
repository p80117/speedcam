// 離線快取：沒有網路（隧道、山區）時 App 仍能開啟
const CACHE = 'speedcam-v3';
const FILES = ['./', 'index.html', 'camlogic.js', 'manifest.json', 'icon-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== 'speedcam-map').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// 先用網路，失敗才用快取，更新後重新整理就會拿到新版
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (e.request.url.endsWith('.pmtiles')) return; // 地圖檔由 App 自己存，避免存兩份
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok && new URL(e.request.url).origin === location.origin) {
        const copy = r.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return r;
    }).catch(() => caches.match(e.request))
  );
});
