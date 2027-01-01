// Avisos en el móvil con la app cerrada. Lo carga el service worker que genera vite-plugin-pwa (`importScripts` en vite.config.ts).
// No puede llamarse sw.js: el generado lo pisa, y así estuvo sin funcionar hasta el 1-1-2027.
self.addEventListener('push', (event) => {
  let aviso = {}
  try { aviso = event.data?.json() ?? {} } catch { aviso = { cuerpo: event.data?.text() } }
  // iOS retira el permiso si llega un aviso y no se enseña nada: siempre se enseña algo.
  event.waitUntil(self.registration.showNotification(aviso.titulo || 'Abocados OS', {
    body: aviso.cuerpo || '',
    icon: '/avocado-3d-192.png',
    badge: '/avocado-3d-192.png',
    tag: aviso.tag || aviso.tipo || undefined,
    renotify: Boolean(aviso.tag || aviso.tipo),
    data: { url: aviso.url || '/' },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '/', self.location.origin)
  event.waitUntil((async () => {
    const abiertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const app = abiertas[0]
    if (!app) return self.clients.openWindow(url.href)
    await app.focus()
    // Si ya está abierta no se recarga: puede haber un pedido a medias.
    if (url.pathname !== '/' && new URL(app.url).pathname !== url.pathname) await app.navigate(url.href).catch(() => undefined)
  })())
})
