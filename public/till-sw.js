// Keeps the till opening while the internet is down. It answers only for pages under /admin/till, and only from what the till itself
// put aside on this computer (lib/till-device.ts): its own page and the files that page needs. Data is never answered from here.
const KEPT = 'erpello-till'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', event => {
  const { request } = event, url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (request.mode === 'navigate') {
    if (url.pathname !== '/admin/till') return
    event.respondWith(fetch(request).catch(async e => { const page = await (await caches.open(KEPT)).match('/admin/till'); if (page) return page; throw e }))
  } else if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/brand/')) {
    event.respondWith(fetch(request).catch(async e => { const file = await (await caches.open(KEPT)).match(url.pathname); if (file) return file; throw e }))
  }
})
