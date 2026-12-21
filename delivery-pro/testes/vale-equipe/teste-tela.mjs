// Tela 💰 Equipe: a pagar › Balcão e separador (dar vale e descontar do salário). Navegador simulado (jsdom), servidor de mentira.
// Rodar da pasta testes/cartao-online: RAIZ=$(cd ../.. && pwd) NODE_PATH=<pasta com jsdom>/node_modules node --import ./stubs/registrar.mjs ../vale-equipe/teste-tela.mjs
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
globalThis.__AppState.papelLoja = 'balcao';
let pessoas = [{ id: 'balc01', nome: 'Bia Lima', tipo: 'balcao', aPagarCentavos: 0, valeCentavos: 5000, freq: null, lancamentos: 0 },
  { id: 'sep001', nome: 'Edu Separador', tipo: 'cozinha', aPagarCentavos: 0, valeCentavos: 0, freq: null, lancamentos: 0 },
  { id: 'g_ana1', nome: 'Ana Tablet', tipo: 'garcom', aPagarCentavos: 3000, valeCentavos: 0, freq: null, lancamentos: 1 },
  { id: 'moto1', nome: 'Ruan Moto', tipo: 'motoboy', aPagarCentavos: 0, valeCentavos: 0, freq: null, lancamentos: 0 }];
let ultimo = null;
globalThis.fetch = async (url, op) => {
  const c = JSON.parse(op.body); pedidos.push(c);
  const resp = (d, st = 200) => ({ ok: st < 300, status: st, json: async () => d });
  if (c.acao === 'equipeLista') return resp({ pessoas, garcons: [{ id: 'g_ana1', nome: 'Ana Tablet' }], divisaoTaxa: 'por_garcom', caixaAberto: true, limiteValeCentavos: 30000,
    pagamentos: [{ id: 'p0', pessoaId: 'balc01', nome: 'Bia Lima', tipo: 'balcao', valorCentavos: 0, pagoComo: 'salario', valeAbatidoCentavos: 2000, em: new Date().toISOString(), porNome: 'Gil' }, { id: 'p1', pessoaId: 'sep001', nome: 'Edu Separador', tipo: 'cozinha', valorCentavos: 3000, pagoComo: 'dinheiro', caixaNome: 'Caixa 2', valeCentavos: 3000, em: new Date().toISOString() }] });
  if (c.acao === 'caixasAbertos') return resp({ caixas: [{ turnoId: 'T1aaaaaa', nome: 'Caixa 1', operadorNome: 'Ana', gaveta: true }, { turnoId: 'T2bbbbbb', nome: 'Caixa 2', operadorNome: 'Rita', gaveta: true }, { turnoId: 'T3cccccc', nome: 'Totem', gaveta: false }] });
  if (c.acao === 'equipeDescontarVale') { ultimo = c; return resp({ ok: true, pagamento: { id: 'p9', nome: 'Bia Lima', tipo: 'balcao', valorCentavos: 0, pagoComo: 'salario', valeAbatidoCentavos: c.valorCentavos, valeDepoisCentavos: 5000 - c.valorCentavos, motivoDesconto: c.motivo, em: new Date().toISOString() } }); }
  if (c.acao === 'equipePagar') { ultimo = c; return resp({ ok: true, noCaixa: false, pagamento: { id: 'p8', nome: 'Edu Separador', tipo: 'cozinha', valorCentavos: c.valorCentavos, pagoComo: 'pix', vale: true, valeCentavos: c.valorCentavos, valeDepoisCentavos: c.valorCentavos, motivoVale: c.motivo, em: new Date().toISOString() } }); }
  return resp({});
};
const { abrirEquipeAPagar } = await import(RAIZ + '/js/equipe-pagar.js');
const $$ = (s) => [...w.document.querySelectorAll(s)];
abrirEquipeAPagar(null, 'outros'); await espera();
const nomes = $$('.ep-pessoa').map(x => x.querySelector('strong').textContent);
ok($$('[data-aba="outros"]').length === 1 && nomes.length === 2 && nomes.some(n => /Bia Lima/.test(n)) && nomes.some(n => /Edu Separador/.test(n)), 'aba Balcão e separador: só a Bia e o Edu', nomes.join(' | '));
ok(/Vales em aberto do balcão e do separador\s*R\$ 50,00/.test($$('.ep-total')[0].textContent), 'topo: vales em aberto R$ 50');
const bia = $$('.ep-pessoa').find(x => /Bia/.test(x.textContent)), edu = $$('.ep-pessoa').find(x => /Edu/.test(x.textContent));
ok(/Balcão/.test(bia.textContent) && /Saldo do vale \(deve\)\s*− R\$ 50,00/.test(bia.textContent) && bia.querySelector('[data-descontar]') && bia.querySelector('[data-vale]') && !bia.querySelector('[data-pagar]'), 'Bia: saldo do vale, Dar vale e Descontar do salário, sem Pagar', bia.textContent.replace(/\s+/g, ' '));
ok(/Separador/.test(edu.textContent) && /Sem vale/.test(edu.textContent) && edu.querySelector('[data-vale]') && !edu.querySelector('[data-descontar]'), 'Edu sem vale: só Dar vale');
// Descontar do salário
bia.querySelector('[data-descontar]').click(); await espera();
let m = $$('.ep-pagar').pop();
ok(/Descontar do salário: Bia Lima/.test(m.textContent) && m.querySelector('[name="valor"]').value === '50,00' && /O vale fica quitado/.test(m.textContent) && m.querySelector('[name="pin"]'), 'janela: já vem com o vale todo, avisa que quita e pede o PIN');
m.querySelector('[name="valor"]').value = '60,00'; m.querySelector('[name="valor"]').oninput();
m.querySelector('[name="pin"]').value = '4444';
m.querySelector('[data-ok]').click(); await espera();
ok(/máximo é R\$ 50,00/.test(m.querySelector('[data-erro]').textContent) && !ultimo, 'descontar mais que o vale: recusa sem mandar nada');
m.querySelector('[name="valor"]').value = '20,00'; m.querySelector('[name="valor"]').oninput();
ok(/Fica devendo R\$ 30,00 de vale/.test(m.textContent), 'conta ao vivo: fica devendo R$ 30');
m.querySelector('[name="motivo"]').value = 'salário de dezembro';
m.querySelector('[data-ok]').click(); await espera(40);
ok(ultimo && ultimo.acao === 'equipeDescontarVale' && ultimo.valorCentavos === 2000 && ultimo.pin === '4444' && ultimo.motivo === 'salário de dezembro', 'manda o desconto de R$ 20 com o PIN e a observação', JSON.stringify(ultimo));
const wa = $$('a[href^="https://wa.me/"]').pop();
ok(wa && /VALE DESCONTADO DO SALÁRIO/.test(decodeURIComponent(wa.href)) && /Descontado do salário: R\$ 20,00/.test(decodeURIComponent(wa.href)), 'recibo do desconto no salário', wa && decodeURIComponent(wa.href));
$$('.gc-overlay').filter(o => !o.querySelector('.ep-janela')).forEach(o => o.remove());
await espera();
// Dar vale para o separador
ultimo = null;
$$('.ep-pessoa').find(x => /Edu/.test(x.textContent)).querySelector('[data-vale]').click(); await espera();
m = $$('.ep-pagar').pop();
ok(/Dar vale para Edu Separador/.test(m.textContent) && /PIN do dono/.test(m.textContent), 'Dar vale para o separador pede o PIN do dono');
const cx = m.querySelector('[data-cx-escolha]');
const din = m.querySelector('input[name="como"][value="dinheiro"]'); din.checked = true; din.onchange(); await espera();
ok(!cx.hidden && cx.querySelectorAll('[data-cx]').length === 2 && /De qual caixa sai o dinheiro/.test(cx.textContent), 'dinheiro com 2 caixas abertos: pergunta de qual caixa (Totem sem gaveta fica fora)', cx.textContent);
m.querySelector('[name="valor"]').value = '30,00'; m.querySelector('[name="motivo"]').value = 'passagem'; m.querySelector('[name="pin"]').value = '4321';
m.querySelector('[data-ok]').click(); await espera();
ok(/Escolha de qual caixa/.test(m.querySelector('[data-erro]').textContent) && !ultimo, 'sem escolher o caixa: não manda nada');
cx.querySelector('[data-cx="T2bbbbbb"]').click(); await espera();
m.querySelector('[data-ok]').click(); await espera(40);
ok(ultimo && ultimo.pagoComo === 'dinheiro' && ultimo.turnoId === 'T2bbbbbb' && ultimo.vale === true, 'manda o vale com o Caixa 2', JSON.stringify(ultimo));
$$('.gc-overlay').filter(o => !o.querySelector('.ep-janela')).forEach(o => o.remove()); await espera();
ultimo = null;
$$('.ep-pessoa').find(x => /Edu/.test(x.textContent)).querySelector('[data-vale]').click(); await espera();
m = $$('.ep-pagar').pop();
const bco = m.querySelector('input[name="como"][value="banco"]'); bco.checked = true; bco.onchange(); await espera();
ok(m.querySelector('[data-cx-escolha]').hidden, 'banco: não pergunta caixa');
m.querySelector('[name="valor"]').value = '30,00'; m.querySelector('[name="motivo"]').value = 'passagem'; m.querySelector('[name="pin"]').value = '4321';
m.querySelector('[data-ok]').click(); await espera(40);
ok(ultimo && ultimo.pagoComo === 'banco' && !ultimo.turnoId, 'manda o vale pelo banco', JSON.stringify(ultimo));
$$('.gc-overlay').filter(o => !o.querySelector('.ep-janela')).forEach(o => o.remove()); await espera();
// Histórico mostra o desconto no salário
$$('[data-aba="historico"]')[0].click(); await espera();
ok(/Bia Lima/.test($$('.ep-janela')[0].textContent) && /descontado do salário/.test($$('.ep-janela')[0].textContent) && /💵 Caixa 2/.test($$('.ep-janela')[0].textContent), 'histórico: desconto no salário e o caixa de onde saiu o vale', $$('.ep-janela')[0].textContent.replace(/\s+/g, ' ').slice(0, 400));
// Garçons e motoboys não misturam com o balcão
$$('[data-aba="garcom"]')[0].click(); await espera();
const g = $$('.ep-pessoa').map(x => x.querySelector('strong').textContent).join(' | ');
ok(/Ana Tablet/.test(g) && !/Bia|Edu/.test(g), 'aba Garçons não mostra balcão nem separador', g);
console.log(`\n${passou} de ${passou + falhou} ok`);
process.exit(falhou ? 1 : 0);
