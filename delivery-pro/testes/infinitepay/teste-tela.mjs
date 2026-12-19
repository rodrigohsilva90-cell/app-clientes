// Telas da InfinitePay com o código real do app (vitrine.js e acompanhar.js) num navegador simulado (jsdom).
// Rodar da pasta testes/cartao-online (usa os mesmos stubs): RAIZ=... node --import ./stubs/registrar.mjs ../infinitepay/teste-tela.mjs
import { JSDOM } from 'jsdom';
const RAIZ = process.env.RAIZ;
let passou = 0, falhou = 0;
const ok = (c, n, extra = '') => { console.log(c ? '✔' : '✘', n, c ? '' : extra); c ? passou++ : falhou++; };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const URL_PAG = 'https://checkout.infinitepay.io/pizzariateste/abc123';
const inicial = process.env.TELA === 'acomp' ? 'https://loja.teste/teste/pedido/chk_ped1abcdefghijklmnop?transaction_nsu=nsu-0001-abc&slug=fatura9&order_nsu=chk_ped1abcdefghijklmnop&capture_method=pix' : 'https://loja.teste/teste';
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="app-root"></div></body></html>', { url: inicial, pretendToBeVisual: true });
const w = dom.window;
for (const k of ['window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'KeyboardEvent', 'MutationObserver', 'getComputedStyle', 'location', 'history', 'requestAnimationFrame', 'HTMLInputElement', 'DOMParser', 'FormData'])
  try { globalThis[k] = w[k]; } catch (_) { Object.defineProperty(globalThis, k, { value: w[k], configurable: true }); }
w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} });
globalThis.matchMedia = w.matchMedia;
w.HTMLElement.prototype.scrollIntoView = function () {};
w.scrollTo = () => {};
globalThis.IntersectionObserver = w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.ResizeObserver = w.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.__avisos = [];
const LOJA = { nome: 'Pizzaria do Teste', plano: 'pro', pagoAte: new Date(Date.now() + 9e8).toISOString(), ativo: true, infinitePayOnline: true };
globalThis.__AppState = { slug: 'teste', lojaId: 'L1', lojaDados: LOJA,
  pacoteVitrine: { lojaId: 'L1', cardapio: { categorias: [{ id: 'c1', nome: 'Pizzas' }], produtos: [{ id: 'p1', nome: 'Pizza Calabresa', precoCentavos: 4500, categoriaId: 'c1', categoria: 'Pizzas' }] }, estado: { caixaAberto: true }, extra: {} } };
const pedidos = []; let respostas = []; const verificacoes = []; let pedidoAcomp = null;
globalThis.fetch = w.fetch = async (url, op = {}) => {
  const u = String(url);
  if (u.includes('/api/pedidos')) { const corpo = JSON.parse(op.body); pedidos.push(corpo); const r = respostas.shift(); return { ok: r.status < 300, status: r.status, json: async () => r.corpo }; }
  if (u.includes('/api/ip/verificar')) { verificacoes.push(JSON.parse(op.body)); return { ok: true, status: 200, json: async () => ({ status: pedidoAcomp.status }) }; }
  if (u.includes('/api/acompanhar')) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ pedido: pedidoAcomp, completo: true }) };
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) };
};
const $ = (s) => w.document.querySelector(s);
const clicar = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));

if (process.env.TELA === 'acomp') {
  // ---- Acompanhamento: o cliente volta da página da InfinitePay ----
  pedidoAcomp = { status: 'aguardando_pagamento', numeroPedido: 7, totalCentavos: 4500, formaPagamento: 'pix', pagamentoOnline: 'infinitepay', itens: [],
    infinitePay: { url: URL_PAG, expiraEm: new Date(Date.now() + 20 * 60000).toISOString() } };
  const a = await import(RAIZ + '/js/acompanhar.js');
  a.iniciarAcompanhamento('chk_ped1abcdefghijklmnop');
  await espera(150);
  ok(/Confirmando o seu pagamento/.test($('#acomp-status').textContent), 'na volta da InfinitePay: mostra "Confirmando o seu pagamento"', $('#acomp-status').textContent.slice(0, 120));
  ok(verificacoes.length >= 1 && verificacoes[0].transactionNsu === 'nsu-0001-abc' && verificacoes[0].invoiceSlug === 'fatura9' && verificacoes[0].pedidoId === 'chk_ped1abcdefghijklmnop', 'manda a transação e a fatura ao servidor para conferir', JSON.stringify(verificacoes[0]));
  ok(w.location.search === '', 'tira os números da transação do endereço', w.location.href);
  ok(!$('#ip-pagar'), 'depois de pagar não oferece pagar de novo');
  pedidoAcomp = { ...pedidoAcomp, status: 'novo', pagamentoStatus: 'aprovado', formaPagamento: 'pix' };
  await espera(4500);
  ok(__avisos.some(x => /Pagamento confirmado/.test(x)), 'aprovado: avisa "Pagamento confirmado"', JSON.stringify(__avisos));
  ok(/Pix pela InfinitePay/.test($('#acomp-itens').textContent), 'resumo mostra "Pix pela InfinitePay"');
} else if (process.env.TELA === 'acomp-sem-pagar') {
  pedidoAcomp = { status: 'aguardando_pagamento', numeroPedido: 8, totalCentavos: 4500, formaPagamento: 'pix', pagamentoOnline: 'infinitepay', itens: [],
    infinitePay: { url: 'https://evil.example.com/pagar', expiraEm: new Date(Date.now() + 20 * 60000).toISOString() } };
  const a = await import(RAIZ + '/js/acompanhar.js');
  a.iniciarAcompanhamento('chk_ped2abcdefghijklmnop');
  await espera(150);
  ok(!$('#ip-pagar'), 'endereço que não é da InfinitePay: não vira botão de pagar');
  pedidoAcomp = { ...pedidoAcomp, infinitePay: { ...pedidoAcomp.infinitePay, url: URL_PAG } };
  await espera(4500);
  ok($('#ip-pagar') && $('#ip-pagar').getAttribute('href') === URL_PAG, 'sem pagar ainda: botão "Pagar agora" leva à InfinitePay');
  ok(/Pague em até/.test($('#pix-tempo').textContent), 'mostra o tempo para pagar');
} else if (process.env.TELA === 'config') {
  // ---- Configurações do dono ----
  const cfg = await import(new URL('../cartao-online/stubs/config.mjs', import.meta.url).href);
  cfg.auth.currentUser = { email: 'dono@loja.com', providerData: [{ providerId: 'password' }], getIdToken: async () => 'tok' };
  w.confirm = globalThis.confirm = () => true;
  // o jsdom não tem o atalho form.senha que os navegadores têm
  Object.defineProperty(w.HTMLFormElement.prototype, 'senha', { get() { return this.querySelector('[name="senha"]'); } });
  // o Firebase de mentira não tem EmailAuthProvider.credential (a senha não é conferida aqui)
  Function.prototype.credential = () => ({});
  const chamadas = [];
  let ipLigado = false;
  globalThis.fetch = w.fetch = async (url, op = {}) => {
    const u = String(url); const corpo = op.body ? JSON.parse(op.body) : {};
    chamadas.push({ u, corpo });
    if (u === '/api/mp/config') return { ok: true, status: 200, json: async () => ({ conectado: false }) };
    if (u === '/api/ip/config') {
      if (corpo.acao === 'status') return { ok: true, status: 200, json: async () => ({ ligado: ipLigado, tag: ipLigado ? 'pizzariateste' : null, temChaveApi: false }) };
      if (corpo.acao === 'salvar') return { ok: true, status: 200, json: async () => ({ ok: true, tag: corpo.tag.toLowerCase(), temChaveApi: Boolean(corpo.apiKey) }) };
      if (corpo.acao === 'desligar') return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const m = await import(RAIZ + '/js/config-pix.js');
  await m.abrirConfigPix(); await espera(30);
  ok(Boolean($('#pix-salvar')) && Boolean($('#ip-salvar')), 'sem nada ligado: mostra Mercado Pago e InfinitePay');
  $('#ip-tag').value = '$PizzariaTeste';
  clicar($('#ip-salvar')); await espera(30);
  const form = w.document.querySelector('.gc-overlay form[novalidate]');
  ok(Boolean(form), 'ligar a InfinitePay pede a senha de novo');
  form.senha.value = 'segredo'; form.dispatchEvent(new w.Event('submit', { cancelable: true })); await espera(60);
  const salvar = chamadas.find(c => c.u === '/api/ip/config' && c.corpo.acao === 'salvar');
  ok(salvar && salvar.corpo.tag === 'PizzariaTeste' && salvar.corpo.lojaId === 'L1', 'manda a tag sem o $ para o servidor', JSON.stringify(salvar && salvar.corpo));
  ok(/InfinitePay ligada/.test(w.document.body.textContent) && /\$pizzariateste/.test(w.document.body.textContent) && Boolean($('#ip-desligar')), 'depois de ligar: mostra a tag e o botão de desligar');
  ok(Boolean($('#at-salvar')), 'mostra a proteção contra trote também com a InfinitePay');
} else {
  // ---- Checkout ----
  localStorage.setItem('carrinho_L1', JSON.stringify([{ produtoId: 'p1', nome: 'Pizza Calabresa', quantidade: 1, unitarioCentavos: 4500, selecoes: {} }]));
  const v = await import(RAIZ + '/js/vitrine.js');
  await v.iniciarVitrine();
  await espera(50);
  clicar($('#barra-carrinho'));
  await espera(50);
  if (!$('#chk-pagamento')) { const b = [...w.document.querySelectorAll('button')].find(x => /Continuar|Finalizar|Fazer pedido|Avançar/.test(x.textContent)); if (b) clicar(b); await espera(50); }
  const rotulos = [...w.document.querySelectorAll('#chk-pagamento label')].map(l => l.textContent.trim());
  ok(rotulos.length === 3 && rotulos[0] === '💠Pix ou cartão online' && rotulos.includes('💳Cartão na entrega') && !rotulos.includes('💠Pix'), 'opções: "Pix ou cartão online", cartão na entrega e dinheiro', JSON.stringify(rotulos));
  ok($('input[name="chk-pag"][value="infinitepay"]').checked, '"Pix ou cartão online" já vem marcado');
  ok(/InfinitePay/.test($('#chk-pag-dica').textContent) && /infinitepay\.io/.test($('#chk-seguro').textContent), 'dica e aviso de compra segura falam da página da InfinitePay');
  const ret = $('input[name="chk-tipo"][value="retirada"]'); if (ret) { ret.checked = true; ret.dispatchEvent(new w.Event('change', { bubbles: true })); }
  $('#chk-nome').value = 'Ana Souza'; $('#chk-whats').value = '11987654321';
  const certo = Boolean(process.env.URL_OK);
  respostas = [{ status: 201, corpo: { id: 'chk_x', numeroPedido: 7, totalCentavos: 4500, aguardandoInfinitePay: true, infinitePayUrl: certo ? URL_PAG : 'https://evil.example.com/pagar' } }];
  clicar($('#btn-enviar-pedido')); await espera(200);
  ok(pedidos[0] && pedidos[0].formaPagamento === 'infinitepay', 'envia a forma "infinitepay"', JSON.stringify(pedidos[0] && pedidos[0].formaPagamento));
  if (certo) ok(__avisos.some(a => /Abrindo a página de pagamento da InfinitePay/.test(a)), 'endereço da InfinitePay: abre a página de pagamento', JSON.stringify(__avisos));
  else ok(!__avisos.some(a => /Abrindo a página de pagamento/.test(a)), 'endereço que não é da InfinitePay: não abre');
}
console.log(`\n${passou} de ${passou + falhou} conferências certas`);
process.exit(falhou ? 1 : 0);
