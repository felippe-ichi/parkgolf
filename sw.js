/* Guarda o app no aparelho para abrir sem internet. Com internet, sempre busca a versão mais nova. */
/* O nome do cache inclui a pasta do app, para que a cópia de teste e a de produção no mesmo endereço não apaguem o cache uma da outra */
const BASE = "parkgolf:" + new URL(self.registration.scope).pathname + ":";
const CACHE = BASE + "202612111904";
const ARQUIVOS = ["./", "./index.html", "./app.js", "./config.js", "./xlsx.full.min.js", "./manifest.webmanifest", "./icone-192.png", "./icone-512.png", "./sobre.html", "./privacidade.html", "./termos.html", "./manual.html", "./sistema.html", "./paginas.css", "./paginas.js"];
/* Hospedagens como o Cloudflare Pages redirecionam "index.html" para "/" e "sobre.html" para "/sobre".
   Resposta redirecionada não pode ser usada para abrir página a partir do cache, então guarda uma cópia limpa. */
const limpa = r => r.redirected ? r.blob().then(b => new Response(b, { status: r.status, statusText: r.statusText, headers: r.headers })) : Promise.resolve(r);
const guardar = (c, url) => fetch(url, { cache: "no-cache" }).then(r => { if (!r.ok) throw new Error(url); return limpa(r).then(l => c.put(url, l)); });
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => Promise.all(ARQUIVOS.map(u => guardar(c, u))).then(() => guardar(c, "./logo.gif").catch(() => { }))).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => (k.startsWith(BASE) || k.startsWith("parkgolf-")) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  const doCache = () => caches.match(req, { ignoreSearch: true }).then(r => r || (req.mode === "navigate" ? caches.match("./index.html") : undefined));
  /* Sem internet, ou o site fora do ar (ex.: hospedagem pausada, erro 5xx, 404 de página de aviso): usa a cópia guardada no aparelho */
  e.respondWith(fetch(req).then(r => {
    /* Cloudflare Access pedindo login de novo: deixa o navegador seguir para a tela de login */
    if (r.type === "opaqueredirect" || (r.redirected && new URL(r.url).origin !== location.origin)) return r;
    if (r.ok) { const cp = r.clone(); limpa(cp).then(l => caches.open(CACHE).then(c => c.put(req, l))); return r; }
    return doCache().then(c => c || r);
  }).catch(() => doCache().then(c => c || caches.match("./index.html"))));
});
