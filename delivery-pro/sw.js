const CACHE_NAME = 'delivery-pro-v329';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/css/design-tokens.css',
  '/css/styles.css',
  '/icons.svg',
  '/marca/logo-rh.webp',
  '/marca/logo-rh.gif',
  '/marca/icone-rh-64.png',
  '/js/ui.js',
  '/js/onboarding.js',
  '/js/config.js',
  '/js/router.js',
  '/js/vitrine.js',
  '/js/balcao.js',
  '/js/pdv.js',
  '/js/pdv-admin.js',
  '/js/pdv-frete.js',
  '/js/geo.js',
  '/js/motoboy.js',
  '/js/motoboy-financeiro.js',
  '/js/cardapio.js',
  '/js/acompanhar.js',
  '/js/gestao-cardapio.js',
  '/js/importacao.js',
  '/js/codigo-barras.js',
  '/js/frete.js',
  '/js/config-entrega.js',
  '/js/turno.js',
  '/js/kds.js',
  '/js/garcom.js',
  '/js/config-salao.js',
  '/js/chat-entrega.js',
  '/js/troco-motoboy.js',
  '/js/pix-loja.js',
  '/js/fechamento.js',
  '/js/indicadores.js',
  '/js/ajuda.js',
  '/js/config-caixa.js',
  '/js/cadastro.js',
  '/js/equipe.js',
  '/js/presenca-equipe.js',
  '/js/horario.js',
  '/js/config-horarios.js',
  '/js/config-aparencia.js',
  '/js/plano.js',
  '/js/assinatura.js',
  '/js/master.js',
  '/js/avaliacoes.js',
  '/js/suporte.js',
  '/js/whats-pedido.js',
  '/js/fotos.js',
  '/js/notificar.js',
  '/js/carrinhos.js',
  '/js/push-cliente.js',
  '/js/config-pix.js',
  '/js/termos.js',
  '/js/demo.js',
  '/js/fiscal.js',
  '/js/config-fiscal.js',
  '/js/guia.js',
  '/js/guia-dados.js',
  '/js/config-guia.js',
  '/js/importar-cardapio.js',
  '/js/relatorios.js',
  '/js/relatorios-hub.js',
  '/js/contas-pagar.js',
  '/js/fluxo-caixa.js',
  '/js/entrega-motoboy.js',
  '/js/som.js',
  '/js/avisos-celular.js',
  '/js/conta-cliente.js',
  '/js/mesa-cliente.js',
  '/js/config-marketing.js',
  '/js/banner-cupom.js',
  '/js/mural.js',
  '/js/rastreio.js',
  '/js/clientes.js',
  '/js/tema.js',
  '/js/qr.js',
  '/js/repasse.js',
  '/js/equipe-pagar.js',
  '/js/pagamento-combinado.js',
  '/js/backup.js',
  '/js/frota.js',
  '/js/site.js'
];

// Atualização segura: a versão nova baixa e ESPERA. Ela só entra quando o app pede (botão "Atualizar", com o
// carrinho vazio e nenhuma janela aberta) ou quando o app é fechado e aberto de novo. Assim nunca troca o código
// no meio de uma venda. Exceção única: quem ainda está numa versão antiga (até a v82, que não sabe pedir) troca direto.
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(STATIC_ASSETS);
    const antigas = (await caches.keys()).some((k) => { const m = /^delivery-pro-v(\d+)$/.exec(k); return m && Number(m[1]) < 83; });
    if (antigas) self.skipWaiting();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.tipo === 'ATUALIZAR_AGORA') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Estratégia para abrir rápido mesmo com 4G fraco:
// - Código e estilo do app (/js, /css) e bibliotecas com versão fixa (Firebase, Leaflet): usa a cópia do aparelho na hora
//   e atualiza por trás. Cada publicação troca o CACHE_NAME, então a versão nova entra inteira de uma vez.
// - Páginas (HTML): abre a cópia guardada na hora e atualiza por trás (v277).
const ehBibliotecaVersionada = (url) =>
  (url.hostname === 'www.gstatic.com' && url.pathname.includes('/firebasejs/')) ||
  (url.hostname === 'unpkg.com' && /@\d+\.\d+\.\d+/.test(url.pathname)) ||
  (url.hostname === 'cdn.jsdelivr.net' && /@\d+\.\d+\.\d+/.test(url.pathname));

function guardar(request, response) {
  if (response && (response.status === 200 || response.type === 'opaque')) {
    const copia = response.clone();
    caches.open(CACHE_NAME).then((cache) => cache.put(request, copia)).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Nunca interceptar chamadas de API, Firestore, mapas, fotos de produtos e serviços de endereço
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__/') || url.hostname.includes('googleapis.com') || url.hostname.includes('tile.openstreetmap.org') || url.hostname.includes('tiles.openfreemap.org') ||
      url.hostname.includes('nominatim') || url.hostname.includes('viacep')) {
    return;
  }

  const mesmoSite = url.origin === self.location.origin;

  // Bibliotecas com versão no endereço: nunca mudam, então a cópia do aparelho vale para sempre
  if (ehBibliotecaVersionada(url)) {
    event.respondWith(caches.match(req).then((c) => c || fetch(req).then((r) => guardar(req, r))));
    return;
  }

  // Código e estilo do app: cópia do aparelho na hora + atualização por trás
  if (mesmoSite && (url.pathname.startsWith('/js/') || url.pathname.startsWith('/css/'))) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => cache.match(req).then((guardado) => {
        const daRede = fetch(req).then((r) => guardar(req, r)).catch(() => guardado);
        if (guardado) { event.waitUntil(daRede); return guardado; }
        return daRede;
      }))
    );
    return;
  }

  // Páginas (v277): abre a cópia guardada NA HORA e busca a nova por trás.
  // Antes esperava a internet responder (até 3 s) a cada abertura, mesmo com tudo guardado no aparelho.
  // A página é só a casca do app; os dados vêm do Firebase, sempre novos. A casca nova entra na próxima abertura.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const guardada = (await cache.match(req)) || (await cache.match('/index.html'));
      const daRede = fetch(req).then((r) => guardar(req, r)).catch(() => null);
      if (guardada) { event.waitUntil(daRede); return guardada; }
      const nova = await daRede;
      return nova || Response.error();
    })());
    return;
  }

  // Resto (ícones, manifest...): internet primeiro, cópia se estiver sem sinal
  event.respondWith(fetch(req).then((r) => (mesmoSite ? guardar(req, r) : r)).catch(() => caches.match(req)));
});

// Notificações no celular (Web Push): etapas do pedido, "cheguei" e mensagens do entregador.
// Mostra o aviso e, ao tocar, abre (ou traz para frente) a página do pedido.
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (_) { d = { title: 'Seu pedido', body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(d.title || 'Seu pedido', {
    body: d.body || '',
    icon: d.icon || '/marca/icone-rh-192.png',
    badge: d.icon || '/marca/icone-rh-64.png',
    tag: d.tag || 'pedido',
    renotify: true,
    data: { url: d.url || '/' }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const alvo = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of abertas) {
      if (c.url === alvo && 'focus' in c) return c.focus();
    }
    return self.clients.openWindow(alvo);
  })());
});
