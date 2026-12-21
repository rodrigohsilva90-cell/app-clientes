// Tela 💰 Equipe: a pagar › Garçons com vale (dar vale, abater no 10% e na caixinha). Navegador simulado (jsdom), servidor de mentira.
// Rodar da pasta testes/cartao-online: RAIZ=$(cd ../.. && pwd) NODE_PATH=<pasta com jsdom>/node_modules node --import ./stubs/registrar.mjs ../vale-garcom/teste-tela.mjs
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH.replace(/\/?$/, '/') : import.meta.url);
const { JSDOM } = require('jsdom');
const RAIZ = process.env.RAIZ;
let passou = 0, falhou = 0;
const ok = (c, n, extra = '') => { console.log(c ? '✔' : '✘', n, c ? '' : extra); c ? passou++ : falhou++; };
const espera = (ms = 20) => new Promise(r => setTimeout(r, ms));
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://loja.teste/painel', pretendToBeVisual: true });
const w = dom.window;
for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'location', 'Blob', 'localStorage', 'sessionStorage', 'CustomEvent', 'CSS'])
  try { globalThis[k] = w[k]; } catch (_) { Object.defineProperty(globalThis, k, { value: w[k], configurable: true }); }
globalThis.__avisos = [];
globalThis.__AppState = { lojaId: 'L1', lojaDados: { nome: 'Loja' }, papelLoja: 'balcao' };
const cfg = await import(pathToFileURL(process.cwd() + '/stubs/config.mjs').href);
cfg.auth.currentUser = { getIdToken: async () => 'tok' };
const pedidos = [];
globalThis.__AppState.papelLoja = 'dono';
// Garçons: Ana deve vale e tem 10% guardado; Bia sem nada (só Dar vale); caixinha com R$ 90
let pessoas = [{ id: 'g_ana1', nome: 'Ana Tablet', tipo: 'garcom', aPagarCentavos: 3000, valeCentavos: 1000, freq: null, lancamentos: 2 },
  { id: 'g_bia1', nome: 'Bia Tablet', tipo: 'garcom', aPagarCentavos: 0, valeCentavos: 0, freq: null, lancamentos: 0 },
  { id: 'garc01', nome: 'Davi Garçom', tipo: 'garcom', aPagarCentavos: 0, valeCentavos: 2500, freq: null, lancamentos: 0 },
  { id: 'caixinha', nome: 'Caixinha dos garçons', tipo: 'caixinha', aPagarCentavos: 9000, valeCentavos: 0, freq: null, lancamentos: 4 }];
const garcons = [{ id: 'g_ana1', nome: 'Ana Tablet' }, { id: 'g_bia1', nome: 'Bia Tablet' }, { id: 'garc01', nome: 'Davi Garçom' }];
let ultimoPagar = null;
globalThis.fetch = async (url, op) => {
  const c = JSON.parse(op.body); pedidos.push(c);
  const resp = (d, st = 200) => ({ ok: st < 300, status: st, json: async () => d });
  if (c.acao === 'equipeLista') return resp({ pessoas, garcons, divisaoTaxa: 'caixinha', caixaAberto: true, limiteValeCentavos: 30000, pagamentos: [] });
  if (c.acao === 'equipePagar') { ultimoPagar = c; return resp({ ok: true, noCaixa: true, pagamento: { id: 'p1', nome: 'Caixinha dos garçons', tipo: 'caixinha', valorCentavos: 5500, caixinhaCentavos: 9000, valeAbatidoCentavos: 3500, pagoComo: 'dinheiro', em: new Date().toISOString(),
    partes: [{ id: 'g_ana1', nome: 'Ana Tablet', centavos: 3000, recebeCentavos: 2000, valeAbatidoCentavos: 1000 }, { id: 'g_bia1', nome: 'Bia Tablet', centavos: 3000, recebeCentavos: 3000 }, { id: 'garc01', nome: 'Davi Garçom', centavos: 3000, recebeCentavos: 500, valeAbatidoCentavos: 2500 }] } }); }
  return resp({});
};
const { abrirEquipeAPagar } = await import(RAIZ + '/js/equipe-pagar.js');
const $$ = (s) => [...w.document.querySelectorAll(s)];
abrirEquipeAPagar(null, 'garcom'); await espera();
const cartaoDe = (n) => $$('.ep-pessoa').find(x => x.textContent.includes(n));
const ana = cartaoDe('Ana'), bia = cartaoDe('Bia'), davi = cartaoDe('Davi'), cx = cartaoDe('Caixinha');
ok(ana && /Guardado para pagar \(10% das mesas\)\s*R\$ 30,00/.test(ana.textContent) && /Saldo do vale \(deve\)\s*− R\$ 10,00/.test(ana.textContent) && /Líquido a pagar\s*R\$ 20,00/.test(ana.textContent), 'garçom: 10% guardado − vale = líquido, em linhas', ana && ana.textContent.replace(/\s+/g, ' '));
ok(ana.querySelector('[data-pagar]') && /Pagar R\$ 20,00/.test(ana.textContent) && ana.querySelector('[data-abater]') && ana.querySelector('[data-vale]'), 'garçom com vale: Pagar o líquido, Abater o vale e Dar vale');
ok(bia && bia.querySelector('[data-vale]') && !bia.querySelector('[data-pagar]') && !bia.querySelector('.ep-contas'), 'garçom sem nada: só 💸 Dar vale');
ok(davi && /Sai sozinho da parte dele na próxima caixinha/.test(davi.textContent) && !davi.querySelector('[data-abater]'), 'garçom que deve vale e não tem 10% guardado: avisa que sai da parte dele na próxima caixinha', davi && davi.textContent.replace(/\s+/g, ' '));
ok(cx && /2 garçom\(ns\) com vale \(R\$ 35,00\)/.test(cx.textContent) && !cx.querySelector('[data-vale]'), 'caixinha: avisa quem tem vale e não tem Dar vale', cx && cx.textContent.replace(/\s+/g, ' '));
// Dar vale para o garçom
bia.querySelector('[data-vale]').click(); await espera();
let m = $$('.ep-pagar').pop();
ok(/Dar vale para Bia Tablet/.test(m.textContent) && m.querySelector('[name="motivo"]'), 'Dar vale para garçom: janela com valor e motivo');
m.querySelector('[data-fechar]').click();
// Caixinha: parte de cada um com o vale descontado
cx.querySelector('[data-pagar]').click(); await espera();
m = $$('.ep-pagar').pop();
const parte = (id) => m.querySelector(`[data-parte="${id}"]`).textContent;
ok(/deve R\$ 10,00 de vale/.test(m.textContent) && /deve R\$ 25,00 de vale/.test(m.textContent), 'caixinha: mostra quem deve vale');
ok(/Parte R\$ 30,00 − vale R\$ 10,00 = recebe R\$ 20,00/.test(parte('g_ana1')) && /^Recebe R\$ 30,00$/.test(parte('g_bia1')) && /Parte R\$ 30,00 − vale R\$ 25,00 = recebe R\$ 5,00/.test(parte('garc01')), 'caixinha R$ 90: Ana recebe 20, Bia 30, Davi 5', [parte('g_ana1'), parte('g_bia1'), parte('garc01')].join(' | '));
ok(/Sai de fato R\$ 55,00 \(R\$ 35,00 de vales descontados/.test(m.querySelector('[data-cada]').textContent), 'caixinha: sai de fato R$ 55', m.querySelector('[data-cada]').textContent);
const davChk = m.querySelector('[data-g="garc01"]'); davChk.checked = false; davChk.onchange(); await espera();
ok(/Parte R\$ 45,00 − vale R\$ 10,00 = recebe R\$ 35,00/.test(parte('g_ana1')) && parte('garc01') === '' && /Sai de fato R\$ 80,00/.test(m.querySelector('[data-cada]').textContent), 'tirando o Davi: refaz a conta (Ana 35, Bia 45)', [parte('g_ana1'), m.querySelector('[data-cada]').textContent].join(' | '));
davChk.checked = true; davChk.onchange();
m.querySelector('[data-ok]').click(); await espera(40);
ok(ultimoPagar && ultimoPagar.pessoaId === 'caixinha' && ultimoPagar.valorCentavos === 9000 && ultimoPagar.dividirEntre.length === 3, 'confirmar manda a caixinha inteira e os 3 garçons', JSON.stringify(ultimoPagar));
const wa = $$('a[href^="https://wa.me/"]').pop();
const txt = wa && decodeURIComponent(wa.href);
ok(txt && /Ana Tablet: R\$ 20,00 \(vale descontado R\$ 10,00\)/.test(txt) && /Davi Garçom: R\$ 5,00 \(vale descontado R\$ 25,00\)/.test(txt), 'recibo: cada garçom com o que recebeu e o vale descontado', txt);
console.log(`\n${passou} de ${passou + falhou} ok`);
process.exit(falhou ? 1 : 0);
