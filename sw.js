// Service worker do app do motorista: guarda as telas no celular para abrir e funcionar sem internet.
// Os dados das viagens ficam no próprio app (fila de envio); aqui só cuidamos dos arquivos.
const CACHE = 'pool-motorista-v10';
const ARQUIVOS = ['motorista.html', 'js/config.js', 'js/ditado.js', 'js/motorista.js', 'manifest.webmanifest', 'img/app-192.png',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(ARQUIVOS.map(u => c.add(u).catch(() => { })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('supabase.co')) return; // dados: sempre direto (o app cuida do modo sem internet)
  const mesmo = url.origin === self.location.origin;
  if (!mesmo && !url.hostname.includes('jsdelivr')) return;
  // arquivos do app: tenta a internet (versão nova) e, sem sinal ou se demorar, usa a cópia do celular
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const daRede = fetch(req).then(r => { if (r.ok) cache.put(req, r.clone()); return r; });
    const guardado = await cache.match(req, { ignoreSearch: true });
    if (!guardado) return daRede.catch(() => mesmo && req.mode === 'navigate' ? cache.match('motorista.html', { ignoreSearch: true }) : Response.error());
    return Promise.race([daRede.catch(() => guardado), new Promise(ok => setTimeout(() => ok(guardado), 2500))]);
  })());
});
