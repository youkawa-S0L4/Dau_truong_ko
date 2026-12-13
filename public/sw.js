// Service worker: chạy offline (đấu với máy, 2 người, luyện tập) và cập nhật có kiểm soát.
const V = 'ko-v1';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png', '/privacy', '/terms'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).catch(() => {}));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== V && k !== V + '-rt') await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });

const timeout = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); p.then(v => { clearTimeout(t); res(v); }, x => { clearTimeout(t); rej(x); }); });

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.pathname === '/ws' || u.pathname === '/healthz' || u.pathname === '/log') return;

  // Trang chính: ưu tiên mạng (luôn nhận bản mới), rớt mạng thì dùng bản đã lưu
  if (r.mode === 'navigate' || (u.origin === location.origin && (u.pathname === '/' || u.pathname === '/index.html'))) {
    e.respondWith((async () => {
      const c = await caches.open(V);
      try {
        const res = await timeout(fetch(r), 4000);
        if (res && res.ok && (u.pathname === '/' || u.pathname === '/privacy' || u.pathname === '/terms')) c.put(u.pathname, res.clone());
        return res;
      } catch (err) {
        return (await c.match(u.pathname)) || (await c.match('/')) || Response.error();
      }
    })());
    return;
  }

  // Font và file tĩnh khác: dùng bản đã lưu ngay, đồng thời làm mới ở nền
  if (u.origin === location.origin || u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith((async () => {
      const c = await caches.open(V + '-rt');
      const hit = await c.match(r);
      const net = fetch(r).then(res => { if (res && (res.ok || res.type === 'opaque')) c.put(r, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    })());
  }
});
