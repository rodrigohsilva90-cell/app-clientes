// Tela da cozinha (KDS): venda do balcão, itens que não vão para a cozinha e o aviso CANCELADO. Código real (js/kds.js) num navegador simulado (jsdom).
// O Firestore é de mentira (os "onSnapshot" são chamados pelo teste). Nada sai deste computador.
// Rodar da pasta testes/cartao-online (tem os stubs): RAIZ=$(cd ../.. && pwd) NODE_PATH=<pasta com jsdom>/node_modules node --import ./stubs/registrar.mjs ../cozinha-balcao/teste-tela.mjs
import { createRequire } from 'node:module';
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH.replace(/\/?$/, '/') : import.meta.url);
const { JSDOM } = require('jsdom');
const RAIZ = process.env.RAIZ;
let passou = 0, falhou = 0;
const ok = (c, n, extra = '') => { console.log(c ? '✔' : '✘', n, c ? '' : extra); c ? passou++ : falhou++; };
const espera = (ms = 15) => new Promise(r => setTimeout(r, ms));
const dom = new JSDOM('<!doctype html><html><body><div id="app-root"></div></body></html>', { url: 'https://loja.teste/painel', pretendToBeVisual: true });
const w = dom.window;
for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'location', 'Blob', 'localStorage', 'sessionStorage', 'CustomEvent'])
  try { globalThis[k] = w[k]; } catch (_) { Object.defineProperty(globalThis, k, { value: w[k], configurable: true }); }
w.confirm = () => true;
globalThis.__avisos = [];
globalThis.__AppState = { lojaId: 'L1', lojaDados: { nome: 'Loja Teste' } };

// ----- Firestore de mentira -----
const ouvintes = {}; const atualizados = []; const banco = {};
banco['lojas/L1/publico/cardapio_completo'] = {
  categorias: [{ id: 'cPiz', nome: 'Pizzas' }, { id: 'cBeb', nome: 'Bebidas', vaiParaKds: false }],
  produtos: [{ id: 'piz', nome: 'Pizza', categoriaId: 'cPiz' }, { id: 'coc', nome: 'Coca', categoriaId: 'cBeb' }, { id: 'suc', nome: 'Suco natural', categoriaId: 'cBeb', vaiParaKds: true }] };
globalThis.__fb = {
  collection: (_db, ...p) => ({ caminho: p.join('/') }),
  doc: (_db, ...p) => ({ caminho: p.join('/') }),
  where: () => ({}), query: (c) => c, serverTimestamp: () => 'agora',
  onSnapshot: (q, a, b) => { ouvintes[q.caminho] = typeof a === 'function' ? a : b; return () => {}; },
  getDoc: async (r) => ({ exists: () => Boolean(banco[r.caminho]), data: () => banco[r.caminho] }),
  updateDoc: async (r, d) => { atualizados.push({ caminho: r.caminho, d }); },
};
const snap = (lista) => ({ metadata: {}, docs: lista.map(x => ({ id: x.id, data: () => ({ ...x }) })) });
const { iniciarKds } = await import(RAIZ + '/js/kds.js');
iniciarKds('Cozinha');
await espera();
const $ = (s) => w.document.querySelector(s);
const $$ = (s) => [...w.document.querySelectorAll(s)];
const coluna = (id) => $(`[data-lista="${id}"]`);
const pedidos = (l) => ouvintes['lojas/L1/pedidos'](snap(l));
const cozinha = (l) => ouvintes['lojas/L1/cozinha'](snap(l));
const agora = Date.now();

// 1) Pedido do site com pizza + coca: a coca não aparece na cozinha
const pSite = { id: 'PSITE1', status: 'novo', numeroPedido: 77, tipoEntrega: 'entrega', criadoEm: agora, itens: [{ produtoId: 'piz', nome: 'Pizza', quantidade: 1 }, { produtoId: 'coc', nome: 'Coca', quantidade: 2 }] };
const pBebida = { id: 'PSITE2', status: 'novo', numeroPedido: 78, tipoEntrega: 'retirada', criadoEm: agora, itens: [{ produtoId: 'coc', nome: 'Coca', quantidade: 1 }] };
pedidos([pSite, pBebida]); cozinha([]);
await espera();
const card77 = $$('.kds-card').find(c => c.textContent.includes('#77'));
ok(card77 && card77.textContent.includes('Pizza') && !/Coca/.test(card77.querySelector('.kds-itens').textContent), 'pedido do site: a pizza aparece e a coca (Bebidas sem cozinha) não', card77 && card77.textContent);
ok(card77 && /\+ 1 item\(ns\) sem preparo/.test(card77.textContent), 'mostra quantos itens ficaram fora (o balcão entrega)');
const card78 = $$('.kds-card').find(c => c.textContent.includes('#78'));
ok(card78 && /Nada para preparar/.test(card78.textContent), 'pedido só de bebida: aparece "Nada para preparar"', card78 && card78.textContent);

// 2) Venda do balcão (ticket da cozinha): aparece com "Balcão · Cx 1"
const tk = { id: 'pdv_VENDA1', tipo: 'balcao', origem: 'caixa', pedidoId: 'VENDA1', numeroPedido: 41, terminalId: 'CX01', terminalNome: 'Cx 1', status: 'novo', pronto: false, itensSemCozinha: 1, criadoEmMs: agora, itens: [{ id: 'b0', nome: 'Pizza', quantidade: 2, detalhes: [], obs: 'sem cebola' }] };
cozinha([tk]);
await espera();
let cardTk = $$('.kds-card').find(c => c.textContent.includes('#41'));
ok(cardTk && /Balcão · Cx 1/.test(cardTk.textContent) && /sem cebola/.test(cardTk.textContent), 'venda do balcão aparece com o caixa e a observação', cardTk && cardTk.textContent);
ok(cardTk && /\+ 1 item\(ns\) sem preparo/.test(cardTk.textContent), 'venda do balcão: mostra o item que ficou fora');
cozinha([{ ...tk, status: 'preparo', pronto: true }]);
await espera();
cardTk = $$('.kds-card').find(c => c.textContent.includes('#41'));
ok(cardTk && coluna('pronto').contains(cardTk) && /Cliente retirou/.test(cardTk.textContent), 'venda pronta: vai para Prontos com "Cliente retirou"', cardTk && cardTk.textContent);

// 3) Venda cancelada no caixa: CANCELADO em vermelho, no topo de Novos, com Ciente
cozinha([{ ...tk, status: 'preparo', pronto: true, cancelado: true, ciente: false }]);
await espera();
let cancel = $('.kds-card-cancelado');
ok(cancel && coluna('novo').firstElementChild === cancel && /CANCELADO — NÃO PREPARAR/.test(cancel.textContent) && /#41/.test(cancel.textContent), 'venda cancelada: aviso vermelho no topo de Novos', coluna('novo').innerHTML.slice(0, 300));
cancel.querySelector('[data-ciente]').click();
await espera();
ok(atualizados.some(a => a.caminho === 'lojas/L1/cozinha/pdv_VENDA1' && a.d.status === 'servido'), 'Ciente: tira o ticket da tela da cozinha', JSON.stringify(atualizados));

// 4) Pedido do site cancelado pelo balcão (sumiu da lista e está cancelado): aviso até o Ciente
banco['lojas/L1/pedidos/PSITE1'] = { ...pSite, status: 'cancelado' };
cozinha([]);
pedidos([pBebida]);
await espera(30);
cancel = $('.kds-card-cancelado');
ok(cancel && /#77/.test(cancel.textContent) && coluna('novo').firstElementChild === cancel, 'pedido do site cancelado: aviso vermelho no topo', coluna('novo').innerHTML.slice(0, 300));
banco['lojas/L1/pedidos/PSITE2'] = { ...pBebida, status: 'saiu_entrega' };
pedidos([]);
await espera(30);
ok($$('.kds-card-cancelado').length === 1, 'pedido que só saiu da cozinha (não cancelado) não vira aviso');
$('.kds-card-cancelado [data-ciente]').click();
await espera();
ok(!$('.kds-card-cancelado'), 'Ciente: o aviso do pedido do site some');
ok(JSON.parse(w.localStorage.getItem('kds_cancel_ciente_L1') || '[]').includes('PSITE1'), 'Ciente fica guardado neste aparelho (não volta a apitar)');

console.log(`\n${passou} ok, ${falhou} falha(s)`);
process.exit(falhou ? 1 : 0);
