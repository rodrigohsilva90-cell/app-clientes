// v326: logo oficial do RH Delivery em tudo que é da marca (não nas lojas).
// node testes/logo-v326/teste.mjs
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const raiz = fileURLToPath(new URL('../../', import.meta.url));
const ler = (p) => readFileSync(raiz + p, 'utf8');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };

conf('sw v326', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v326';"));
conf('sw guarda marca', ler('sw.js').includes("'/marca/logo-rh.gif'") && ler('sw.js').includes("'/marca/logo-rh.webp'"));

// Arquivos da marca existem e são leves; originais guardados fora do Worker
for (const f of ['marca/logo-rh.webp','marca/logo-rh.gif','marca/icone-rh-512.png','marca/icone-rh-192.png','marca/icone-rh-180.png','marca/icone-rh-64.png','marca/og-rh.jpg','marca/originais/logo-rh-foto-original.jpeg','marca/originais/logo-rh-gif-original.gif'])
  conf(`existe ${f}`, existsSync(raiz + f) && statSync(raiz + f).size > 0);
conf('gif leve p/ abertura', statSync(raiz + 'marca/logo-rh.gif').size < 300000);
conf('logo webp leve', statSync(raiz + 'marca/logo-rh.webp').size < 60000);

// Build embute binários e manifest da RH usa o logo
const build = ler('publish/build.mjs');
conf('build embute marca', build.includes('binarios') && build.includes("'marca/logo-rh.gif'") && build.includes("'b64'"));
conf('manifest RH com logo', build.includes("/marca/icone-rh-512.png") && build.includes('maskable'));
conf('originais fora do worker', !build.includes('originais/'));

// Casca: favicon, apple, og e abertura com GIF; vitrine do cliente sem logo RH
const html = ler('index.html');
conf('favicon RH', html.includes('href="/marca/icone-rh-64.png"'));
conf('apple-touch RH', html.includes('apple-touch-icon" href="/marca/icone-rh-180.png"'));
conf('og RH', html.includes('og:image" content="/marca/og-rh.jpg"'));
conf('abertura com GIF', html.includes('class="loader-logo-rh" src="/marca/logo-rh.gif"'));
conf('vitrine white-label sem GIF', html.includes('telaCliente') && html.includes("lg.remove()"));
conf('topbar com logo', html.includes('class="topbar-logo-rh"'));

// Worker: icone antigo redireciona; loja não herda og/apple da RH
const worker = ler('worker/index.js');
conf('/icone.svg -> logo RH', worker.includes("Location: '/marca/icone-rh-192.png'"));
conf('loja sem og da RH', worker.includes('.replace(/\\s*<meta property="og:image"[^>]*>/, \'\')'));
conf('loja mantem icone proprio', worker.includes('href="/${slug}/icone.svg"'));

// Lugares da marca com o logo
const lugares = {
  'página inicial': 'js/site.js', 'guia de lojas': 'js/guia.js', 'login': 'js/router.js',
  'cadastro': 'js/cadastro.js', 'assinatura': 'js/assinatura.js', 'painel': 'js/balcao.js',
  'master': 'js/master.js', 'pdv': 'js/pdv.js', 'motoboy': 'js/motoboy.js',
  'cozinha': 'js/kds.js', 'mesas': 'js/garcom.js', 'termos': 'js/termos.js'
};
for (const [nome, arq] of Object.entries(lugares))
  conf(`logo em ${nome}`, ler(arq).includes('/marca/icone-rh-64.png') || ler(arq).includes('/marca/logo-rh.webp'));
conf('logo completo no rodape do site', ler('js/site.js').includes('st-rodape-marca'));
conf('selo tecnologia com logo', ler('js/acompanhar.js').includes('logo-rh-mini') && ler('js/vitrine.js').includes('logo-rh-mini'));

// CSS: nunca estica + ajuste fino da v325
const css = ler('css/styles.css');
conf('logo sem esticar', css.includes('.logo-rh-ic') && css.includes('object-fit: contain'));
conf('auditoria sem cabecalho escondendo', css.includes('.gc-overlay.dp-tela-cheia .au-topo { position: static; }'));
conf('produtos busca sem esconder', css.includes('.gc-overlay.dp-tela-cheia .gc-lista .gc2-busca'));
conf('campo seguranca curto', css.includes('input[data-seguranca-campo]') && css.includes('width: 92px'));
conf('campo hora curto', css.includes('.hr2-faixa input[type="time"]') && css.includes('max-width: 150px'));

// Worker montado serve a marca
const workerJs = await import(raiz + 'publish/worker.js').then(m => m.default);
const ctx = { waitUntil() {} };
for (const [path, tipo] of [['/marca/logo-rh.webp','image/webp'],['/marca/logo-rh.gif','image/gif'],['/marca/icone-rh-192.png','image/png'],['/marca/og-rh.jpg','image/jpeg']]) {
  const r = await workerJs.fetch(new Request('https://rhdelivery.com.br' + path), {}, ctx);
  conf(`serve ${path}`, r.status === 200 && r.headers.get('content-type') === tipo && (await r.arrayBuffer()).byteLength > 0);
}
const man = await (await workerJs.fetch(new Request('https://rhdelivery.com.br/manifest.webmanifest'), {}, ctx)).json();
conf('manifest servido com logo', man.icons.some(i => i.src === '/marca/icone-rh-512.png'));

console.log(`logo-v326: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
