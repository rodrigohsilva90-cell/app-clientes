// Tela 💰 Equipe: a pagar com vale (js/equipe-pagar.js) num navegador simulado (jsdom). O servidor é de mentira.
// Rodar da pasta testes/cartao-online (tem os stubs): RAIZ=$(cd ../.. && pwd) NODE_PATH=<pasta com jsdom>/node_modules node --import ./stubs/registrar.mjs ../equipe-vale/teste-tela.mjs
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
let pessoas = [{ id: 'moto1', nome: 'Ruan Moto', tipo: 'motoboy', aPagarCentavos: 8000, valeCentavos: 5000, freq: null, lancamentos: 1 },
  { id: 'moto2', nome: 'Novo Moto', tipo: 'motoboy', aPagarCentavos: 0, valeCentavos: 0, freq: null, lancamentos: 0 }];
globalThis.fetch = async (url, op) => {
  const c = JSON.parse(op.body); pedidos.push(c);
  const resp = (d, st = 200) => ({ ok: st < 300, status: st, json: async () => d });
  if (c.acao === 'equipeLista') return resp({ pessoas, garcons: [], divisaoTaxa: 'garcom', caixaAberto: false, limiteValeCentavos: 30000, pagamentos: [] });
  if (c.acao === 'equipePagar') return resp({ ok: true, pagamento: { id: 'p1', nome: 'Ruan Moto', tipo: 'motoboy', valorCentavos: c.valorCentavos, pagoComo: 'pix', em: new Date().toISOString(), ...(c.vale ? { vale: true, valeCentavos: c.valorCentavos - 3000, valeDepoisCentavos: c.valorCentavos - 3000, motivoVale: c.motivo } : {}) } });
  return resp({});
};
const { abrirEquipeAPagar } = await import(RAIZ + '/js/equipe-pagar.js');
const $ = (s) => w.document.querySelector(s);
const $$ = (s) => [...w.document.querySelectorAll(s)];
abrirEquipeAPagar(null, 'motoboy');
await espera();
const card = $$('.ep-pessoa').find(x => x.textContent.includes('Ruan'));
ok(card && /Pagar R\$ 30,00/.test(card.textContent), 'cartão: paga só R$ 30 (guardado R$ 80 menos o vale de R$ 50)', card && card.textContent);
ok(card && /Deve R\$ 50,00 de vale/.test(card.textContent), 'cartão mostra o vale que ele deve');
ok(/Total a pagar aos motoboys/.test($('.ep-total').textContent) && /R\$ 30,00/.test($('.ep-total').textContent) && /50,00 de vales/.test($('.ep-total').textContent), 'total já desconta os vales', $('.ep-total').textContent);
const novo = $$('.ep-pessoa').find(x => x.textContent.includes('Novo Moto'));
ok(novo && novo.querySelector('[data-vale]') && !novo.querySelector('[data-pagar]'), 'quem não tem nada guardado: só aparece 💸 Dar vale');
// Pagar normal: não passa do líquido
card.querySelector('[data-pagar]').click(); await espera();
let m = $$('.ep-pagar').pop();
ok(m.querySelector('[name="valor"]').value === '30,00', 'pagar já vem com R$ 30,00');
m.querySelector('[name="valor"]').value = '80,00';
m.querySelector('[name="pin"]').value = '4444';
m.querySelector('[data-ok]').click(); await espera();
ok(/máximo é R\$ 30,00/.test(m.querySelector('[data-erro]').textContent) && !pedidos.some(p => p.acao === 'equipePagar'), 'pagar R$ 80 com vale de R$ 50: recusa e sugere o vale', m.querySelector('[data-erro]').textContent);
m.querySelector('[data-fechar]').click();
// Dar vale
card.querySelector('[data-vale]').click(); await espera();
m = $$('.ep-pagar').pop();
ok(/Dar vale para Ruan/.test(m.textContent) && /PIN do dono/.test(m.textContent) && /Máximo agora: R\$ 330,00/.test(m.textContent), 'vale: pede o PIN do dono e mostra o máximo (R$ 30 + R$ 300, o vale antigo sai do ganho)', m.textContent.slice(0, 400));
m.querySelector('[name="valor"]').value = '20,00';
m.querySelector('[data-ok]').click(); await espera();
ok(/pagamento normal/.test(m.querySelector('[data-erro]').textContent), 'vale até o que ele já ganhou: manda usar Pagar', m.querySelector('[data-erro]').textContent);
m.querySelector('[name="valor"]').value = '340,00';
m.querySelector('[data-ok]').click(); await espera();
ok(/máximo do vale agora é R\$ 330,00/.test(m.querySelector('[data-erro]').textContent), 'acima do limite: recusa na tela', m.querySelector('[data-erro]').textContent);
m.querySelector('[name="valor"]').value = '130,00';
m.querySelector('[data-ok]').click(); await espera();
ok(/motivo/.test(m.querySelector('[data-erro]').textContent), 'sem motivo: pede o motivo');
m.querySelector('[name="motivo"]').value = 'adiantamento do aluguel';
m.querySelector('[data-ok]').click(); await espera();
ok(/PIN do dono/.test(m.querySelector('[data-erro]').textContent), 'sem PIN: pede o PIN do dono');
m.querySelector('[name="pin"]').value = '4321';
m.querySelector('[data-ok]').click(); await espera();
const env = pedidos.find(p => p.acao === 'equipePagar');
ok(env && env.vale === true && env.valorCentavos === 13000 && env.motivo === 'adiantamento do aluguel' && env.pin === '4321', 'manda o vale ao servidor com motivo e PIN', JSON.stringify(env));
ok(/Recibo do pagamento/.test(w.document.body.textContent), 'mostra o recibo');
console.log(`\n${passou} de ${passou + falhou} ok`);
process.exit(falhou ? 1 : 0);
