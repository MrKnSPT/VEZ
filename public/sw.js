// Service worker do Vez: permite instalar como app e manter o kiosk/leitor a funcionar se o servidor falhar.
// Estratégia "rede primeiro": usa sempre a versão do servidor; só recorre à cópia guardada quando não há ligação.
// Os dados ao vivo (/api) nunca são guardados.
const CACHE = 'vez-v4';
const GUARDAR = /^\/(kiosk|tv|player|vez\.js|vez\.css|icones\/|fontes\/|lib\/|media\/|app\.webmanifest)/;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !GUARDAR.test(u.pathname)) return;
  const pagina = e.request.mode === 'navigate';
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const r = await fetch(e.request);
      if (r.ok) c.put(pagina ? u.pathname : e.request, r.clone());
      return r;
    } catch (err) {
      const g = await c.match(pagina ? u.pathname : e.request) || await c.match(e.request, { ignoreSearch: true });
      if (g) return g;
      throw err;
    }
  })());
});
