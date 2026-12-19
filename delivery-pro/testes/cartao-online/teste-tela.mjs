// Tela do checkout com cartão online: código real do app (vitrine.js), num navegador simulado (jsdom).
// O formulário do Mercado Pago é de mentira (mesmo jeito de chamar). Nada sai deste computador.
import { JSDOM } from 'jsdom';
const RAIZ = process.env.RAIZ;
let passou = 0, falhou = 0;
const ok = (c, n, extra = '') => { console.log(c ? '✔' : '✘', n, c ? '' : extra); c ? passou++ : falhou++; };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="app-root"></div></body></html>', { url: 'https://loja.teste/teste', pretendToBeVisual: true });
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
const LOJA = { nome: 'Pizzaria do Teste', plano: 'pro', pagoAte: new Date(Date.now() + 9e8).toISOString(), ativo: true, pixOnline: true,
  cartaoOnline: process.env.SEM_CARTAO ? false : true, mpPublicKey: 'APP_USR-1a2b3c4d-1111-2222-3333-444455556666' };
globalThis.__AppState = { slug: 'teste', lojaId: 'L1', lojaDados: LOJA,
  pacoteVitrine: { lojaId: 'L1', cardapio: { categorias: [{ id: 'c1', nome: 'Pizzas' }], produtos: [{ id: 'p1', nome: 'Pizza Calabresa', precoCentavos: 4500, categoriaId: 'c1', categoria: 'Pizzas' }] }, estado: { caixaAberto: true }, extra: {} } };
localStorage.setItem('carrinho_L1', JSON.stringify([{ produtoId: 'p1', nome: 'Pizza Calabresa', quantidade: 1, unitarioCentavos: 4500, selecoes: {} }]));
// rede
const pedidos = []; let respostas = [];
globalThis.fetch = w.fetch = async (url, op = {}) => {
  const u = String(url);
  if (u.includes('/api/pedidos')) { const corpo = JSON.parse(op.body); pedidos.push(corpo); const r = respostas.shift() || { status: 201, corpo: { id: corpo.checkoutToken, numeroPedido: 7, totalCentavos: 4500, pagoCartao: true } }; return { ok: r.status < 300, status: r.status, json: async () => r.corpo }; }
  return { ok: true, status: 200, json: async () => ({}) };
};
// Mercado Pago de mentira
let criacoes = 0, desmontes = 0, cfgBrick = null, pkUsada = null, numeroCartao = '';
const instalarSdkFalso = () => { w.MercadoPago = class { constructor(pk) { pkUsada = pk; } bricks() { return { create: async (tipo, id, cfg) => { criacoes++; cfgBrick = { tipo, cfg }; w.document.getElementById(id).innerHTML = '<div class="mp-falso">formulário</div>'; setTimeout(() => cfg.callbacks.onReady(), 5); let n = 0;
  return { getFormData: async () => (numeroCartao.length < 15 ? null : { token: 'tokfalso' + 'b'.repeat(20) + (++n) + criacoes, payment_method_id: 'master', issuer_id: '24', payer: { email: '', identification: { type: 'CPF', number: '12345678909' } } }), unmount() { desmontes++; } }; } }; } }; };
if (!process.env.SEM_SDK) instalarSdkFalso();

const v = await import(RAIZ + '/js/vitrine.js');
await v.iniciarVitrine();
await espera(50);
const $ = (s) => w.document.querySelector(s);
const clicar = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const escolher = (valor) => { const r = $(`input[name="chk-pag"][value="${valor}"]`); r.checked = true; r.dispatchEvent(new w.Event('change', { bubbles: true })); };
clicar($('#barra-carrinho'));
await espera(50);
if (!$('#chk-pagamento')) { const b = [...w.document.querySelectorAll('button')].find(x => /Continuar|Finalizar|Fazer pedido|Avançar/.test(x.textContent)); if (b) clicar(b); await espera(50); }
ok(Boolean($('#chk-pagamento')), 'abre o checkout');
const rotulos = [...w.document.querySelectorAll('#chk-pagamento label')].map(l => l.textContent.trim());
if (process.env.SEM_CARTAO) {
  ok(rotulos.length === 3 && !rotulos.some(t => /online/.test(t)) && rotulos.includes('💳Cartão'), 'loja sem cartão online: as 3 opções de antes', JSON.stringify(rotulos));
  ok(!$('#box-cartao') && criacoes === 0, 'loja sem cartão online: nada do Mercado Pago na tela');
} else if (process.env.SEM_SDK) {
  escolher('cartao_online'); await espera(30);
  const sc = [...w.document.querySelectorAll('script')].map(s => s.src);
  ok(sc.includes('https://sdk.mercadopago.com/js/v2'), 'escolheu cartão online: pede o script oficial do Mercado Pago', JSON.stringify(sc));
} else {
  ok(rotulos.includes('💳Cartão online') && rotulos.includes('💳Cartão na entrega') && rotulos.length === 4, 'mostra "Cartão online" e "Cartão na entrega"', JSON.stringify(rotulos));
  ok(criacoes === 0 && $('#box-cartao').classList.contains('hidden'), 'formulário do cartão fica escondido até escolher');
  // retirada + dados
  const ret = $('input[name="chk-tipo"][value="retirada"]'); if (ret) { ret.checked = true; ret.dispatchEvent(new w.Event('change', { bubbles: true })); }
  $('#chk-nome').value = 'Ana Souza'; $('#chk-whats').value = '11987654321';
  escolher('cartao_online'); await espera(40);
  ok(criacoes === 1 && !$('#box-cartao').classList.contains('hidden'), 'escolheu cartão online: abre o formulário do Mercado Pago');
  ok(pkUsada === LOJA.mpPublicKey && cfgBrick.tipo === 'cardPayment' && cfgBrick.cfg.customization.paymentMethods.maxInstallments === 1 && cfgBrick.cfg.customization.visual.hidePaymentButton === true && cfgBrick.cfg.initialization.amount === 45, 'formulário com a chave da loja, à vista, valor R$ 45,00 e sem botão próprio');
  ok(/cartão de crédito/.test($('#chk-pag-dica').textContent) && /formulário do Mercado Pago/.test($('#chk-seguro').textContent), 'dica e aviso de compra segura do cartão online');
  escolher('pix'); await espera(10); escolher('cartao_online'); await espera(20);
  ok(criacoes === 1, 'trocar de forma e voltar não monta o formulário de novo (não perde o que foi digitado)');
  // sem e-mail
  clicar($('#btn-enviar-pedido')); await espera(80);
  ok(pedidos.length === 0, 'sem e-mail do comprovante: não envia');
  $('#chk-cartao-email').value = 'ana@exemplo.com';
  clicar($('#btn-enviar-pedido')); await espera(150);
  ok(pedidos.length === 0 && __avisos.some(a => /Confira os dados do cartão/.test(a)), 'cartão incompleto: avisa e não envia', JSON.stringify(__avisos));
  numeroCartao = '5031433215406351';
  respostas = [{ status: 402, corpo: { erro: 'O cartão não tem limite suficiente. Nada foi cobrado.' } }];
  clicar($('#btn-enviar-pedido')); await espera(200);
  const c = pedidos[0] || {};
  ok(c.formaPagamento === 'cartao_online' && c.cartao && /^tokfalso/.test(c.cartao.token) && c.cartao.email === 'ana@exemplo.com' && c.cartao.docNumero === '12345678909' && c.cartao.totalEsperadoCentavos === 4500 && c.cartao.paymentMethodId === 'master', 'envia o código do cartão, e-mail, CPF e o total visto', JSON.stringify(c.cartao));
  ok(!JSON.stringify(c).includes('5031433215406351'), 'número do cartão não vai para o servidor da loja');
  ok(__avisos.some(a => /limite suficiente/.test(a)) && Boolean($('#chk-pagamento')) && !$('#btn-enviar-pedido').disabled, 'recusado: mostra o motivo, fica no checkout e o botão volta');
  clicar($('#btn-enviar-pedido')); await espera(200);
  ok(pedidos.length === 2 && pedidos[1].cartao.token !== pedidos[0].cartao.token && pedidos[1].checkoutToken === pedidos[0].checkoutToken, 'nova tentativa: código novo do cartão, mesmo pedido');
  ok(__avisos.some(a => /Pagamento aprovado/.test(a)), 'aprovado: avisa "Pagamento aprovado"', JSON.stringify(__avisos));
}
console.log(`\n${passou} de ${passou + falhou} conferências certas`);
process.exit(falhou ? 1 : 0);
