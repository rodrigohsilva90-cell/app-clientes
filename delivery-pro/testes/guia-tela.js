// Testes da tela do Guia de Lojas (/lojas) e da chegada na loja (/{slug}), no navegador (Playwright + Chromium).
// Como rodar (na pasta delivery-pro):  node testes/guia-tela.js
// Não usa internet, GPS de verdade, ViaCEP nem OpenStreetMap: tudo é respondido por dados de teste aqui mesmo.
// Os códigos (END-01, API-07, SELO-03...) seguem o plano de testes do Guia.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const HOST = 'https://guia.teste'; // https: o navegador só libera GPS e área de transferência em endereço seguro
let passou = 0, falhou = 0;
const ok = (cond, nome) => { console.log(cond ? '✔' : '✘ FALHOU', nome); if (cond) passou++; else { falhou++; process.exitCode = 1; } };
const espera = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- Dados de teste ----------
const loja = (o) => ({ cor: '#dc2626', aberta: true, situacao: 'Aberto', entrega: 'ok', freteCentavos: 500, distanciaKm: 1, produtos: [], promos: [], ...o });
const LOJAS = [
  loja({ slug: 'forno', nome: 'Pizzaria Forno Bom', categoria: 'pizzaria', nota: 4.8, tempoEstimado: '30–45 min', distanciaKm: 1.2,
    promos: [{ rotulo: 'Ofertas hoje', tipo: 'oferta' }, { rotulo: 'Grátis acima R$ 60', tipo: 'frete' }],
    produtos: [{ id: 'pc1', n: 'Pizza Calabresa Grande', p: 4990, f: null }, { id: 'pa', n: 'Pão de Açúcar', p: 990, f: null }] }),
  loja({ slug: 'farma', nome: 'Farma+', categoria: 'farmacia', freteCentavos: 0, distanciaKm: 0.8, promos: [{ rotulo: 'Cartão fidelidade', tipo: 'fidelidade' }],
    produtos: [{ id: 'd1', n: 'Dipirona 500mg', p: 990, f: null }] }),
  loja({ slug: 'adega', nome: 'Adega Gelada', categoria: 'adega', aberta: false, situacao: 'Fechado · abre hoje às 18:00', distanciaKm: 0.3,
    promos: [{ rotulo: 'Ofertas hoje', tipo: 'oferta' }], produtos: [{ id: 'cv', n: 'Cerveja Calabresa Artesanal', p: 1500, f: null }] }),
  loja({ slug: 'longe', nome: 'Lanches Longe', categoria: 'lanches', entrega: 'fora', freteCentavos: undefined, distanciaKm: 9.4,
    produtos: [{ id: 'xc', n: 'X-Calabresa', p: 2500, f: null }] })
];

// config.js e router.js de mentira (sem Firebase); o resto é o código real do app
const CONFIG_FALSO = `export const auth = { currentUser: null }; export const db = {}; export const WORKER_API_URL = '';
export function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
export function formatarCentavos(c){return 'R$ '+((Number(c)||0)/100).toFixed(2).replace('.',',');}
export function showToast(m){window.__avisos=(window.__avisos||[]).concat(String(m));}`;
const ROUTER_FALSO = `export const AppState = { slug: 'forno', lojaId: 'l1', lojaDados: { nome: 'Pizzaria Forno Bom', localizacao: { lat: -23.55, lng: -46.63 }, frete: { baseCentavos: 500, porKmCentavos: 100, kmInclusos: 2, raioMaxKm: 10 } } };`;

const PAGINA = (script, antes = '') => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/css/design-tokens.css"><link rel="stylesheet" href="/css/styles.css"></head>
<body><div id="app-root"></div><script>${antes}</script><script type="module">${script}</script></body></html>`;

// Abre uma página com respostas de teste. opcoes: { api, antes, script, contexto }
async function abrir(navegador, opcoes = {}) {
  const ctx = opcoes.contexto || await navegador.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  const registro = { api: [], viacep: 0, erros: [] };
  p.on('pageerror', e => registro.erros.push(e.message));
  await p.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.origin === HOST) {
      if (u.pathname === '/js/config.js') return route.fulfill({ contentType: 'application/javascript', body: CONFIG_FALSO });
      if (u.pathname === '/js/router.js') return route.fulfill({ contentType: 'application/javascript', body: ROUTER_FALSO });
      if (u.pathname === '/api/guia') {
        registro.api.push(u.search);
        const r = opcoes.api ? await opcoes.api(u) : { lancado: true, lojas: LOJAS };
        if (r === 'travar') return; // nunca responde (internet travada)
        if (r && r.status) return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.corpo) });
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(r) });
      }
      if (u.pathname === '/lojas' || u.pathname === '/teste') return route.fulfill({ contentType: 'text/html', body: PAGINA(opcoes.script || "import('/js/guia.js').then(m=>m.renderizarGuia(document.getElementById('app-root')))", opcoes.antes || '') });
      const arquivo = path.join(RAIZ, u.pathname);
      if (fs.existsSync(arquivo) && fs.statSync(arquivo).isFile()) return route.fulfill({ path: arquivo, contentType: arquivo.endsWith('.css') ? 'text/css' : 'application/javascript' });
      return route.fulfill({ contentType: 'text/html', body: '<p>cardápio da loja</p>' }); // /{slug}: página da loja (fora deste teste)
    }
    if (u.hostname === 'viacep.com.br') { registro.viacep++; return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(u.pathname.includes('01310100') ? { logradouro: 'Avenida Paulista', bairro: 'Bela Vista', localidade: 'São Paulo', uf: 'SP' } : { erro: true }) }); }
    if (u.hostname === 'nominatim.openstreetmap.org') return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify([{ lat: '-23.5613', lon: '-46.6565' }]) });
    if (u.hostname === 'www.gstatic.com') return route.fulfill({ contentType: 'application/javascript', body: 'export const doc=()=>0,getDoc=async()=>({exists:()=>false,data:()=>({})}),collection=()=>0,addDoc=async()=>0,serverTimestamp=()=>0;' });
    return route.abort();
  });
  await p.goto(`${HOST}${opcoes.caminho || '/lojas'}`);
  return { p, ctx, registro };
}
const ENDERECO = "localStorage.setItem('dp_guia_local', JSON.stringify({ lat: -23.55, lng: -46.63, rotulo: 'Rua Teste, 100' }));";
const textos = (p, sel) => p.locator(sel).allTextContents();

(async () => {
  const navegador = await chromium.launch();

  // ================= 1. Regras (unitário, direto no módulo guia-dados.js) =================
  console.log('\n— Regras da lista, busca e cartão —');
  try {
    const { p, ctx } = await abrir(navegador, { script: "window.__m = await import('/js/guia-dados.js');", caminho: '/teste' });
    await p.waitForFunction(() => window.__m);
    const r = await p.evaluate(() => {
      const m = window.__m;
      const lista = [
        { nome: 'Longe', entrega: 'fora', aberta: true, distanciaKm: 1 },
        { nome: 'Fechada', entrega: 'ok', aberta: false, distanciaKm: 0.5 },
        { nome: 'Perto', entrega: 'ok', aberta: true, distanciaKm: 2 },
        { nome: 'Pertinho', entrega: 'ok', aberta: true, distanciaKm: 0.4 }
      ];
      const prods = [{ p: 100, loja: { aberta: false } }, { p: 900, loja: { aberta: true } }, { p: 300, loja: { aberta: true } }];
      const card = (o) => { const d = document.createElement('div'); d.innerHTML = m.cardLojaHtml({ slug: 'x', nome: 'Loja X', aberta: true, entrega: 'ok', freteCentavos: 500, distanciaKm: 1, ...o }); return d.firstElementChild; };
      const tres = card({ promos: [{ rotulo: 'Ofertas hoje', tipo: 'oferta' }, { rotulo: 'Grátis acima R$ 50', tipo: 'frete' }, { rotulo: 'Cartão fidelidade', tipo: 'fidelidade' }] });
      const longo = card({ promos: [{ rotulo: 'Um rótulo enorme que não cabe de jeito nenhum', tipo: 'outro' }] });
      const fechada = card({ aberta: false, situacao: 'Fechado · abre às 18:00', promos: [{ rotulo: 'Ofertas hoje', tipo: 'oferta' }] });
      return {
        ordem: m.ordenarLojas(lista).map(l => l.nome),
        prods: m.ordenarProdutos(prods).map(x => x.p),
        normal: [m.normalizar('Açaí'), m.normalizar('  PIZZA ')],
        ramo: [m.categoriaDoRamo('Pizzaria do Zé'), m.categoriaDoRamo('Farmácia'), m.categoriaDoRamo('Hamburgueria'), m.categoriaDoRamo('xyz')],
        marca: [m.marcarTermo('Pão de Açúcar', 'acucar'), m.marcarTermo('<b>Pizza</b>', 'pizza'), m.marcarTermo('Pizza', 'p')],
        zero: card({}).querySelectorAll('.gd-selo').length,
        um: card({ promos: [{ rotulo: 'Cartão fidelidade', tipo: 'fidelidade' }] }).querySelectorAll('.gd-selo').length,
        tres: tres.querySelectorAll('.gd-selo').length,
        tresTexto: [...tres.querySelectorAll('.gd-selo')].map(x => x.textContent.trim()),
        longo: longo.querySelector('.gd-selo').textContent.trim().length,
        fechadaOff: fechada.classList.contains('gd-off'), fechadaSelo: fechada.querySelectorAll('.gd-selo').length, fechadaAviso: fechada.querySelector('.gd-selo-fechada')?.textContent || '',
        ordemLinhas: [...card({ promos: [{ rotulo: 'Ofertas hoje', tipo: 'oferta' }] }).querySelector('.gd-loja-txt').children].map(x => x.className || x.tagName),
        aria: tres.getAttribute('aria-label'),
        semPix: !m.cardLojaHtml({ slug: 'x', nome: 'L', chavePix: 'segredo', whatsapp: '11999' }).includes('segredo')
      };
    });
    ok(JSON.stringify(r.ordem) === JSON.stringify(['Pertinho', 'Perto', 'Longe', 'Fechada']), 'LIST-01 ordem: abertas que entregam (mais perto antes) → abertas longe → fechadas por último (regra do dono)');
    ok(JSON.stringify(r.prods) === JSON.stringify([300, 900, 100]), 'busca: produtos de loja aberta primeiro, do mais barato ao mais caro; de loja fechada no fim');
    ok(r.normal[0] === 'acai' && r.normal[1] === 'pizza', 'busca ignora acento, maiúscula e espaços');
    ok(JSON.stringify(r.ramo) === JSON.stringify(['pizzaria', 'farmacia', 'lanches', 'outros']), 'categoria sugerida pelo ramo da loja');
    ok(r.marca[0].includes('<mark class="gd-marca-busca">Açúcar</mark>') && r.marca[1].includes('&lt;b&gt;') && !r.marca[2].includes('<mark'), 'destaque do termo: ignora acento, não deixa HTML passar, só com 2+ letras');
    ok(r.zero === 0, 'SELO-01 sem promoção: nenhum selo');
    ok(r.um === 1, 'SELO-02 uma promoção: um selo');
    ok(r.tres === 2 && r.tresTexto[0].includes('Ofertas hoje') && r.tresTexto[1].includes('Grátis acima'), 'SELO-03/04 três vindas do servidor: a tela mostra só as 2 primeiras');
    ok(r.longo <= 26, 'SELO-05 rótulo longo é cortado');
    ok(r.fechadaOff && r.fechadaSelo === 1 && r.fechadaAviso.includes('Fechada'), 'SELO-06 loja fechada: pode ter selo, mas o cartão fica cinza com "Fechada"');
    const iSelo = r.ordemLinhas.indexOf('gd-selos');
    ok(iSelo > r.ordemLinhas.findIndex(c => c === 'gd-info') && iSelo < r.ordemLinhas.lastIndexOf('gd-info'), 'SELO-07 selos numa linha própria, entre "Aberta · nota · tempo" e "taxa · distância"');
    ok(r.aria.includes('Loja X') && r.aria.includes('aberta') && r.aria.includes('Ofertas hoje'), 'leitor de tela lê nome, situação e selos do cartão');
    ok(r.semPix, 'cartão nunca mostra Pix nem WhatsApp da loja');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }

  // ================= 2. Endereço =================
  console.log('\n— Endereço —');
  try {
    const { p, ctx, registro } = await abrir(navegador);
    await p.waitForSelector('.gd-loja:not(.gd-sk)');
    ok((await p.textContent('[data-lista]')).includes('Escolha seu endereço no topo') && !registro.api[0].includes('lat'), 'END-01 sem endereço: lista carrega com a dica para escolher o endereço');
    await p.click('[data-end]');
    await p.fill('[data-cep]', '0131010'); await p.click('[data-ok-cep]'); await espera(150);
    ok((await p.textContent('[data-msg]')).includes('8 números') && registro.viacep === 0 && registro.api.length === 1, 'END-05 CEP com 7 números: aviso amigável, não consulta nada');
    await p.fill('[data-cep]', '01310-100'); await p.click('[data-ok-cep]'); await espera(500);
    const salvo = await p.evaluate(() => JSON.parse(localStorage.getItem('dp_guia_local')));
    ok(salvo && salvo.cep === '01310100' && Math.abs(salvo.lat + 23.5613) < 1e-6 && registro.api.at(-1).includes('lat=-23.56130'), 'END-04 CEP válido: grava o local e recarrega a lista com a posição');
    ok((await p.textContent('[data-end-txt]')).includes('Avenida Paulista'), 'END-04 o topo mostra o endereço escolhido');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }
  try {
    const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, geolocation: { latitude: -23.6, longitude: -46.7 }, permissions: ['geolocation'] });
    const { p, registro } = await abrir(navegador, { contexto: ctx });
    await p.waitForSelector('.gd-loja:not(.gd-sk)');
    await p.click('[data-end]'); await p.click('[data-gps]'); await espera(500);
    ok(registro.api.at(-1).includes('lat=-23.60000') && (await p.textContent('[data-end-txt]')).includes('Minha localização'), 'END-02 GPS liberado: grava a posição e recarrega a lista');
    await p.click('[data-end]'); await p.fill('[data-cep]', '01310100'); await p.click('[data-ok-cep]'); await espera(500);
    ok(registro.api.at(-1).includes('lat=-23.56130'), 'END-06 trocar o endereço: a lista é pedida de novo com a nova posição');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }
  try {
    const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 } }); // sem permissão de localização
    const { p, registro } = await abrir(navegador, { contexto: ctx });
    await p.waitForSelector('.gd-loja:not(.gd-sk)');
    await p.evaluate(() => { navigator.geolocation.getCurrentPosition = (_ok, erro) => erro({ code: 1 }); });
    await p.click('[data-end]'); await p.click('[data-gps]'); await espera(200);
    ok((await p.textContent('[data-msg]')).includes('use o CEP') && registro.erros.length === 0, 'END-03 GPS negado: pede para usar o CEP e a página não quebra');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }
  try {
    const { p, ctx } = await abrir(navegador, { antes: ENDERECO + "localStorage.setItem('enderecos_v1', JSON.stringify([{apelido:'Casa',endereco:'Rua das Flores, 120',campos:{cep:'01310-100'},destino:{lat:-23.57,lng:-46.64}},{apelido:'Trabalho',endereco:'Sem pino, 1'}]));" });
    await p.waitForSelector('.gd-loja:not(.gd-sk)');
    await p.click('[data-end]');
    const salvos = await textos(p, '[data-salvo]');
    await p.click('[data-salvo="0"]'); await espera(400);
    const l = await p.evaluate(() => JSON.parse(localStorage.getItem('dp_guia_local')));
    ok(salvos.length === 1 && salvos[0].includes('Casa') && l.cep === '01310100' && l.rotulo.startsWith('Casa'), 'endereços salvos (Casa/Trabalho com ponto no mapa) aparecem e são escolhidos com 1 toque');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }

  // ================= 3. Lista, estados e categorias =================
  console.log('\n— Lista, estados e categorias —');
  try {
    let resolver; const atraso = new Promise(r => { resolver = r; });
    const { p, ctx } = await abrir(navegador, { antes: ENDERECO, api: async () => { await atraso; return { lancado: true, lojas: LOJAS }; } });
    await p.waitForSelector('.gd-sk');
    ok(await p.locator('.gd-sk').count() >= 3 && await p.getAttribute('[data-lista]', 'aria-busy') === 'true', 'carregando: caixinhas cinzas (esqueleto), não só texto');
    resolver(); await p.waitForSelector('.gd-loja:not(.gd-sk)');
    const secoes = await textos(p, '.gd-sec');
    ok(secoes[0].startsWith('Abertas · entregam em você') && secoes[1].startsWith('Abertas mais longe') && secoes[2].startsWith('Fechadas agora'), 'LIST-01 seções na ordem: entregam em você → mais longe → fechadas');
    const nomes = await textos(p, '.gd-loja strong');
    ok(JSON.stringify(nomes) === JSON.stringify(['Farma+', 'Pizzaria Forno Bom', 'Lanches Longe', 'Adega Gelada']), 'LIST-01 a fechada mais perto (0,3 km) fica DEPOIS de todas as abertas');
    const longe = p.locator('.gd-sec', { hasText: 'mais longe' }).locator('xpath=following-sibling::div[1]');
    ok(JSON.stringify(await longe.locator('.gd-loja strong').allTextContents()) === JSON.stringify(['Lanches Longe']), 'LIST-02 "mais longe" só tem loja que não entrega no endereço');
    ok(await p.locator('.gd-loja.gd-off').count() === 1, 'API-05 loja fechada aparece cinza');
    ok(await p.locator('.gd-loja').first().locator('.gd-selo').count() === 1 && await p.locator('.gd-loja', { hasText: 'Forno' }).locator('.gd-selo').count() === 2, 'SELO na tela: cada loja com os seus selos (até 2)');
    const chips = await textos(p, '[data-cat]');
    ok(chips.length === 5 && chips.some(c => c.includes('Pizza')) && !chips.some(c => c.includes('Japonesa')), 'CAT-01 só aparecem categorias que têm loja');
    await p.click('[data-cat="pizzaria"]'); await espera(100);
    ok(JSON.stringify(await textos(p, '.gd-loja strong')) === JSON.stringify(['Pizzaria Forno Bom']) && await p.getAttribute('[data-cat="pizzaria"]', 'aria-pressed') === 'true', 'CAT-02 filtrar "Pizza" mostra só pizzaria');
    await p.click('[data-cat="todos"]'); await espera(100);
    ok(await p.locator('.gd-loja').count() === 4, 'CAT-03 "Todos" mostra a lista completa de novo');
    await p.click('[data-filtro="abertas"]'); await espera(100);
    ok(!(await textos(p, '.gd-loja strong')).includes('Adega Gelada'), 'filtro "Só abertas" tira a fechada');
    await p.click('[data-filtro="gratis"]'); await espera(100);
    ok(JSON.stringify(await textos(p, '.gd-loja strong')) === JSON.stringify(['Farma+']), 'filtro "Entrega grátis" deixa só quem entrega sem taxa');
    await p.click('[data-cat="pizzaria"]'); await espera(100);
    ok(await p.locator('[data-limpar]').count() === 1, 'nenhuma loja com os filtros: botão "Limpar filtros"');
    await p.click('[data-limpar]'); await espera(100);
    ok(await p.locator('.gd-loja').count() === 4, '"Limpar filtros" volta a lista inteira');
    await p.click('[data-fav="adega"]'); await espera(100);
    ok((await textos(p, '.gd-sec'))[0].startsWith('❤️ Suas favoritas') && (await textos(p, '.gd-loja strong'))[0] === 'Adega Gelada' && p.url().endsWith('/lojas'), 'favorita: vai para o topo, sem abrir a loja');
    ok(await p.evaluate(() => localStorage.getItem('dp_guia_favoritas')) === '["adega"]', 'favorita fica guardada no aparelho');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }
  try {
    const { p, ctx } = await abrir(navegador, { api: () => ({ lancado: true, lojas: [] }) });
    await espera(500);
    ok((await p.textContent('[data-lista]')).includes('Nenhuma loja por aqui ainda'), 'LIST-03 nenhuma loja: aviso, sem quebrar');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }
  try {
    const { p, ctx } = await abrir(navegador, { api: () => ({ lancado: false, lojas: [] }) });
    await espera(500);
    ok((await p.textContent('[data-lista]')).includes('Em breve') && await p.locator('.gd-busca.hidden').count() === 1, 'API-04 guia não lançado: cliente vê "Em breve" (sem busca)');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }
  try {
    let vez = 0;
    const { p, ctx, registro } = await abrir(navegador, { api: () => (vez++ === 0 ? { status: 500, corpo: { erro: 'Não foi possível carregar agora.' } } : { lancado: true, lojas: LOJAS }) });
    await espera(500);
    ok((await p.textContent('[data-lista]')).includes('Não foi possível carregar agora') && await p.getAttribute('[data-lista] p', 'role') === 'alert', 'LIST-04 erro do servidor: mensagem + botão "Tentar de novo"');
    await p.click('[data-tentar]'); await p.waitForSelector('.gd-loja:not(.gd-sk)');
    ok(registro.api.length === 2 && registro.erros.length === 0, 'LIST-04 "Tentar de novo" carrega a lista');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }
  try {
    const { p, ctx } = await abrir(navegador, { api: () => 'travar' });
    await p.evaluate(() => { const o = window.setTimeout; window.setTimeout = (f, ms, ...a) => o(f, ms >= 15000 ? 300 : ms, ...a); });
    await p.click('[data-end]').catch(() => {}); await p.keyboard.press('Escape');
    await p.evaluate(() => document.querySelector('[data-tentar]')?.click());
    // a 1ª consulta foi antes de encurtar o tempo; força uma nova com o tempo curto
    await p.evaluate(() => { localStorage.setItem('dp_guia_local', JSON.stringify({ lat: -23.5, lng: -46.6, rotulo: 'X' })); });
    await p.click('[data-end]'); await p.fill('[data-cep]', '01310100'); await p.click('[data-ok-cep]');
    await espera(1500);
    ok((await p.textContent('[data-lista]')).includes('internet está lenta') && await p.locator('[data-tentar]').count() === 1, 'internet travada: depois do limite, avisa e oferece "Tentar de novo"');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }

  // ================= 4. Busca =================
  console.log('\n— Busca —');
  try {
    const { p, ctx } = await abrir(navegador, { antes: ENDERECO });
    await p.waitForSelector('.gd-loja:not(.gd-sk)');
    await p.fill('[data-busca]', 'p'); await espera(300);
    ok(await p.locator('.gd-loja').count() === 4 && await p.locator('.gd-prod').count() === 0, 'BUS-01 1 letra: não filtra');
    await p.fill('[data-busca]', 'forno'); await espera(300);
    ok((await textos(p, '.gd-sec')).includes('Lojas') && JSON.stringify(await textos(p, '.gd-loja strong')) === JSON.stringify(['Pizzaria Forno Bom']), 'BUS-02 nome da loja: aparece em "Lojas"');
    ok((await p.innerHTML('.gd-loja strong')).includes('<mark'), 'busca: termo destacado no nome da loja');
    await p.fill('[data-busca]', 'calabresa'); await espera(300);
    const prods = await textos(p, '.gd-prod b');
    ok(prods[0] === 'Pizza Calabresa Grande' && (await p.locator('.gd-prod').first().textContent()).includes('R$ 49,90') && (await p.locator('.gd-prod').first().textContent()).includes('Pizzaria Forno Bom'), 'BUS-03 produto: aparece com preço e loja');
    ok(prods[prods.length - 1] === 'Cerveja Calabresa Artesanal' && await p.locator('.gd-prod.gd-off').count() === 1, 'busca: produto de loja fechada vem por último, em cinza');
    ok(!prods.includes('X-Calabresa'), 'BUS-05 produto de loja que não entrega no endereço não aparece');
    ok((await p.textContent('[data-falado]')).includes('encontrados'), 'leitor de tela ouve quantos resultados a busca achou');
    await p.fill('[data-busca]', 'acucar'); await espera(300);
    ok((await p.innerHTML('.gd-prod b')).includes('<mark class="gd-marca-busca">Açúcar</mark>'), 'busca sem acento acha "Açúcar" e destaca');
    await p.fill('[data-busca]', 'sushi'); await espera(300);
    ok((await p.textContent('[data-lista]')).includes('Nada encontrado para "sushi"'), 'BUS-04 sem resultado: "Nada encontrado para …"');
    // Voltar da loja mantém a busca
    await p.fill('[data-busca]', 'calabresa'); await espera(300);
    await p.click('.gd-prod >> nth=0'); await p.waitForURL(/\/forno/);
    ok(p.url() === `${HOST}/forno?item=pc1&origem=guia`, 'NAV-02 toque no produto: abre a loja já no produto (/forno?item=pc1)');
    await p.goBack(); await p.waitForSelector('[data-busca]'); await espera(500);
    ok(await p.inputValue('[data-busca]') === 'calabresa' && await p.locator('.gd-prod').count() >= 1, 'Voltar da loja: a busca continua lá');
    await p.fill('[data-busca]', ''); await espera(300);
    await p.click('.gd-loja >> nth=0'); await p.waitForURL(/\/farma/);
    ok(p.url() === `${HOST}/farma?origem=guia`, 'NAV-01 toque na loja: abre /{slug} da loja certa');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }
  try {
    const { p, ctx } = await abrir(navegador, { caminho: '/lojas?simulacao' });
    await p.waitForSelector('.gd-loja:not(.gd-sk)');
    ok(await p.locator('.gd-loja').count() >= 30 && (await p.textContent('[data-aviso]')).includes('Simulação'), 'simulação: lojas de exemplo com aviso claro');
    await p.click('.gd-loja >> nth=0'); await espera(200);
    const avisos = await p.evaluate(() => window.__avisos || []);
    ok(p.url().endsWith('/lojas?simulacao') && avisos.some(a => a.includes('Na versão real')), 'NAV-04 simulação: o toque não sai da página, só explica');
    ok(await p.locator('.gd-loja .gd-selo').count() > 0, 'simulação tem selos de exemplo');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }

  // ================= 5. Chegando na loja vinda do Guia =================
  console.log('\n— Chegada na loja (/{slug}) —');
  try {
    const ganchos = `
      const CARD = { categorias: [{ id: 'c', nome: 'Pizzas' }], produtos: Array.from({ length: 20 }, (_, i) => ({ id: 'p' + i, nome: 'Produto ' + i, precoCentavos: 1000 + i, categoriaId: 'c' })) };
      window.__destacar = () => { const d = document.createElement('div'); d.innerHTML = '<div id=vt-barra><nav id=vt-abas></nav><input id=vt-busca></div><div id=lista-categorias></div>'; document.body.appendChild(d);
        renderizarProdutos(CARD, 'lista'); destacarItemDaUrl();
        return new Promise(r => setTimeout(() => { const el = document.querySelector('.vt-destaque'); r({ url: location.pathname + location.search, destacado: el && el.dataset.prodId, origem: origemDoPedido() }); }, 900)); };
      window.__localDoGuia = () => localDoGuia();
      window.__simular = () => { const d = document.createElement('div'); d.innerHTML = '<form id=vt-simular-form><input id=vt-simular-cep><div id=vt-simular-res class=hidden></div></form>'; document.body.appendChild(d);
        ligarSimuladorFrete(AppState.lojaDados); return { cep: document.getElementById('vt-simular-cep').value, texto: document.getElementById('vt-simular-res').textContent }; };`;
    const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 } });
    const pg = await ctx.newPage();
    pg.setDefaultTimeout(8000);
    const erros = []; pg.on('pageerror', e => erros.push(e.message));
    await pg.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.origin === HOST && u.pathname === '/js/config.js') return route.fulfill({ contentType: 'application/javascript', body: CONFIG_FALSO });
      if (u.origin === HOST && u.pathname === '/js/router.js') return route.fulfill({ contentType: 'application/javascript', body: ROUTER_FALSO });
      if (u.origin === HOST && u.pathname === '/js/acompanhar.js') return route.fulfill({ contentType: 'application/javascript', body: 'export function salvarPedidoLocal(){} export function pedidosRecentes(){return[]} export async function enviarAvaliacao(){}' });
      if (u.origin === HOST && u.pathname === '/js/push-cliente.js') return route.fulfill({ contentType: 'application/javascript', body: 'export async function configPublica(){return{}}' });
      if (u.origin === HOST && u.pathname === '/js/vitrine.js') return route.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(path.join(RAIZ, 'js/vitrine.js'), 'utf8') + ganchos });
      if (u.origin === HOST && u.pathname.startsWith('/js/')) return route.fulfill({ path: path.join(RAIZ, u.pathname), contentType: 'application/javascript' });
      if (u.origin === HOST && u.pathname.startsWith('/css/')) return route.fulfill({ path: path.join(RAIZ, u.pathname), contentType: 'text/css' });
      if (u.origin === HOST) return route.fulfill({ contentType: 'text/html', body: PAGINA("import('/js/vitrine.js')", "localStorage.setItem('dp_guia_local', JSON.stringify({ lat: -23.5613, lng: -46.6565, rotulo: 'Casa · Av. Paulista', cep: '01310100' }));") });
      if (u.hostname === 'www.gstatic.com') return route.fulfill({ contentType: 'application/javascript', body: 'export const doc=()=>0,getDoc=async()=>({exists:()=>false}),collection=()=>0,addDoc=async()=>0,serverTimestamp=()=>0;' });
      return route.abort();
    });
    await pg.goto(`${HOST}/forno?item=p17&origem=guia`);
    await pg.waitForFunction(() => window.__destacar);
    const d = await pg.evaluate(() => window.__destacar());
    ok(d.destacado === 'p17', 'NAV-02 na loja: o produto tocado no Guia fica em destaque');
    ok(d.url === '/forno', 'NAV-02 o endereço do site fica limpo depois (sem ?item)');
    ok(d.origem === 'guia', 'pedido feito depois fica marcado como vindo do Guia');
    const s = await pg.evaluate(() => window.__simular());
    ok(s.cep === '01310-100' && s.texto.includes('No endereço do Guia') && s.texto.includes('R$'), 'NAV-03 endereço do Guia: a loja já mostra a estimativa da entrega e o CEP');
    const semGuia = await pg.evaluate(() => { sessionStorage.setItem('origem_l1', 'direto'); return window.__localDoGuia(); });
    ok(semGuia === null, 'quem não veio pelo Guia não recebe o endereço do Guia');
    await pg.goto(`${HOST}/forno?item=nao-existe&origem=guia`);
    await pg.waitForFunction(() => window.__destacar);
    const n = await pg.evaluate(() => window.__destacar());
    ok(!n.destacado && n.url === '/forno' && erros.length === 0, 'produto que não existe mais: só abre o cardápio, sem erro');
    await ctx.close();
  } catch (e) { ok(false, 'este bloco parou: ' + String(e.message).split('\n')[0]); }

  await navegador.close();
  console.log(`\nTela do Guia: ${passou} passaram, ${falhou} falharam.`);
})().catch(e => { console.error('✘ O teste parou com erro:', e.message); process.exitCode = 1; });
