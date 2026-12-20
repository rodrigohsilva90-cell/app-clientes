// ⚙ Caixa e taxas: tolerância e cartão/Pix às cegas (jsdom; o Firestore é de mentira). Rodar como o teste-tela.mjs.
import { createRequire } from 'node:module';
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH.replace(/\/?$/, '/') : import.meta.url);
const { JSDOM } = require('jsdom');
const RAIZ = process.env.RAIZ;
let passou = 0, falhou = 0;
const ok = (c, n, extra = '') => { console.log(c ? '✔' : '✘', n, c ? '' : extra); c ? passou++ : falhou++; };
const espera = (ms = 15) => new Promise(r => setTimeout(r, ms));
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://loja.teste/painel', pretendToBeVisual: true });
const w = dom.window;
for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'location', 'Blob', 'localStorage', 'sessionStorage', 'CustomEvent'])
  try { globalThis[k] = w[k]; } catch (_) { Object.defineProperty(globalThis, k, { value: w[k], configurable: true }); }
for (const n of ['taxa', 'fundo', 'meta', 'consumo', 'tolerancia', 'cartaoPix', 'limiteVale', 'balcaoCaixa']) Object.defineProperty(w.HTMLFormElement.prototype, n, { configurable: true, get() { return this.elements.namedItem(n); } });
globalThis.__avisos = [];
globalThis.__AppState = { lojaId: 'L1', lojaDados: { nome: 'Loja', taxaPagamentoPct: 0, fundoTrocoPadraoCentavos: 10000, metaTempoEntregaMin: 45 } };
const gravados = [];
globalThis.__fb = { doc: (_d, ...p) => ({ caminho: p.join('/') }), updateDoc: async (r, d) => { gravados.push(d); } };
const { abrirConfigCaixa } = await import(RAIZ + '/js/config-caixa.js');
const $ = (s) => w.document.querySelector(s);
abrirConfigCaixa();
await espera();
const f = $('form');
ok(f.tolerancia && f.tolerancia.value === '0,00', 'tolerância aparece com 0,00 (padrão)');
ok(f.cartaoPix && f.cartaoPix.checked === true, 'cartão e Pix às cegas vêm ligados por padrão');
f.tolerancia.value = '60,00';
f.dispatchEvent(new w.Event('submit', { cancelable: true })); await espera();
ok(!gravados.length && /entre 0,00 e 50,00/.test(globalThis.__avisos.slice(-1)[0]), 'tolerância acima de R$ 50,00: não salva', globalThis.__avisos.slice(-1)[0]);
f.tolerancia.value = '5,00'; f.cartaoPix.checked = false;
f.dispatchEvent(new w.Event('submit', { cancelable: true })); await espera();
ok(gravados.length === 1 && gravados[0].toleranciaCaixaCentavos === 500 && gravados[0].contagemCartaoPix === false, 'salva a tolerância e desliga cartão/Pix', JSON.stringify(gravados));
ok(globalThis.__AppState.lojaDados.toleranciaCaixaCentavos === 500, 'a tela do caixa já usa o valor novo');
console.log(`\n${passou} de ${passou + falhou} ok`);
process.exit(falhou ? 1 : 0);
