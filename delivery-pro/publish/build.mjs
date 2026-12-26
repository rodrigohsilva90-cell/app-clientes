import fs from 'fs'; import path from 'path';
const root = process.argv[2];
const files = ['index.html','sw.js','css/styles.css','js/config.js','js/router.js','js/vitrine.js','js/balcao.js','js/geo.js','js/motoboy.js','js/cardapio.js','js/acompanhar.js','js/gestao-cardapio.js','js/importacao.js','js/codigo-barras.js','js/frete.js','js/config-entrega.js','js/turno.js','js/kds.js','js/cadastro.js','js/equipe.js','js/horario.js','js/config-horarios.js','js/config-aparencia.js','js/plano.js','js/assinatura.js','js/master.js','js/avaliacoes.js','js/fotos.js','js/notificar.js','js/carrinhos.js','js/push-cliente.js','js/config-pix.js','js/termos.js','js/demo.js','js/importar-cardapio.js','js/relatorios.js','js/clientes.js','js/tema.js','js/qr.js','js/repasse.js','js/backup.js','js/frota.js','js/site.js','js/pdv.js','js/pdv-admin.js','js/pdv-frete.js','js/motoboy-financeiro.js','css/design-tokens.css','icons.svg','js/ui.js','js/onboarding.js','js/chat-entrega.js','js/troco-motoboy.js','js/pix-loja.js','js/fechamento.js','js/indicadores.js','js/config-caixa.js','js/ajuda.js','js/fiscal.js','js/config-fiscal.js','js/guia.js','js/guia-dados.js','js/config-guia.js','js/garcom.js','js/config-salao.js','js/suporte.js','js/whats-pedido.js','js/equipe-pagar.js','js/relatorios-hub.js','js/mesa-cliente.js','js/config-marketing.js','js/rastreio.js','js/pagamento-combinado.js','js/contas-pagar.js','js/fluxo-caixa.js','js/banner-cupom.js','js/mural.js','js/avisos-celular.js','js/conta-cliente.js','js/entrega-motoboy.js','js/som.js','js/presenca-equipe.js'];
const types = { '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml; charset=utf-8', '.png':'image/png', '.webp':'image/webp', '.gif':'image/gif', '.jpg':'image/jpeg' };
const map = {};
for (const f of files) map['/'+f] = [types[path.extname(f)], fs.readFileSync(path.join(root,f),'utf8')];
// Marca RH Delivery (v326): imagens embutidas em base64 (originais ficam em marca/originais, fora do Worker)
const binarios = ['marca/logo-rh.webp','marca/logo-rh.gif','marca/icone-rh-512.png','marca/icone-rh-192.png','marca/icone-rh-180.png','marca/icone-rh-64.png','marca/icone-rh-32.png','marca/og-rh.jpg'];
for (const f of binarios) map['/'+f] = [types[path.extname(f)], fs.readFileSync(path.join(root,f)).toString('base64'), 'b64'];
let worker = fs.readFileSync(path.join(root,'worker/index.js'),'utf8');
worker = worker.replace(
  "    // 4. Fallback para os arquivos estáticos do Cloudflare Pages\n    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Worker ativo');",
`    // 4. Arquivos estáticos do app (embutidos neste Worker pelo publish/build)
    if (url.pathname === '/manifest.webmanifest') {
      return new Response(JSON.stringify({
        name: 'RH Delivery', short_name: 'RH Delivery', start_url: '/', display: 'standalone',
        background_color: '#ffffff', theme_color: '#f26522',
        icons: [
          { src: '/marca/icone-rh-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/marca/icone-rh-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/marca/icone-rh-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      }), { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=300' } });
    }
    // Página inicial: mesma casca, com endereço oficial (canonical) para os buscadores
    if (url.pathname === '/') return paginaDoApp(env, ctx, url, pathParts, APP_FILES['/index.html']);
    const arquivo = APP_FILES[url.pathname === '/' ? '/index.html' : url.pathname];
    if (arquivo) {
      const ehMarca = url.pathname.startsWith('/marca/');
      const corpo = arquivo[2] === 'b64' ? Uint8Array.from(atob(arquivo[1]), (c) => c.charCodeAt(0)) : arquivo[1];
      return new Response(corpo, { headers: { 'Content-Type': arquivo[0], 'Cache-Control': ehMarca ? 'public, max-age=604800' : 'no-cache' } });
    }
    // Rotas do app (/{slug}, /{slug}/painel, /master...) abrem a casca index.html
    if (!/\\.[a-z0-9]+$/i.test(url.pathname)) {
      // Página de loja: nome, descrição, foto e ícone no cabeçalho (prévia do WhatsApp e app instalado),
      // cardápio já no HTML e dados para Google/Bing; telas internas ficam fora das buscas; loja inexistente = 404
      return paginaDoApp(env, ctx, url, pathParts, APP_FILES['/index.html']);
    }
    return new Response('Não encontrado', { status: 404 });`);
if (!worker.includes('APP_FILES')) throw new Error('replace falhou');
const out = `// Gerado a partir de delivery-pro/ (worker/index.js + arquivos do app). Cópia exata do Worker "delivery-pro" no ar.\nconst APP_FILES = ${JSON.stringify(map)};\n\n${worker}`;
fs.writeFileSync(path.join(root,'publish/worker.js'), out);
console.log(out.length);
