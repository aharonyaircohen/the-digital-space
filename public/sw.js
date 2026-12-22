/* tds-pwa-v1 — bump this marker for every worker release. Network only by design. */
self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting())
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith('tds-pwa-') && name !== 'tds-pwa-v1').map(name => caches.delete(name)))
    await self.clients.claim()
  })())
})
// No fetch listener: all requests, including authenticated HTML/RSC, stay with the network.
