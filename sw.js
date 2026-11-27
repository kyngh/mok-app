// 앱 파일만 기기에 저장해 두고 인터넷 없이도 열리게 합니다. 명부 데이터는 여기서 다루지 않습니다.
const VER = 'mok-v1.0.0';
const FILES = ['./', './index.html', './app.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VER).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VER).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // 앱 화면은 새 버전이 있으면 받고, 인터넷이 없으면 저장된 것을 씁니다.
  e.respondWith(
    fetch(e.request).then(r => {
      const copy = r.clone();
      caches.open(VER).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
