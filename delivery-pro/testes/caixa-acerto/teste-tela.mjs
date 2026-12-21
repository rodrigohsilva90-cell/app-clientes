// Tela do acerto do motoboy (js/repasse.js): em qual caixa o dinheiro entrou. Navegador simulado (jsdom), servidor de mentira.
// Rodar da pasta testes/cartao-online (tem os stubs): RAIZ=$(cd ../.. && pwd) NODE_PATH=<pasta com jsdom>/node_modules node --import ./stubs/registrar.mjs ../caixa-acerto/teste-tela.mjs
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
w.alert = () => {}; w.confirm = () => true; w.print = () => {}; w.open = () => null;
globalThis.__avisos = [];
globalThis.__AppState = { lojaId: 'L1', lojaDados: { nome: 'Loja', fusoHorario: 'America/Sao_Paulo' }, papelLoja: 'dono' };
const cfg = await import(pathToFileURL(process.cwd() + '/stubs/config.mjs').href);
cfg.auth.currentUser = { getIdToken: async () => 'tok' };
const pedidos = [];
const CX = [
  { turnoId: 'T1aaaaaa', terminalId: 'CX1', nome: 'Caixa 1', operadorNome: 'Ana', numeroTurno: 3, gaveta: true },
  { turnoId: 'T2bbbbbb', terminalId: 'CX2', nome: 'Caixa 2', operadorNome: 'Bia', numeroTurno: 1, gaveta: true },
  { turnoId: 'T3cccccc', terminalId: 'CX3', nome: 'Totem', operadorNome: '', numeroTurno: 1, gaveta: false }];
const moto = () => ({ uid: 'moto01', nome: 'Ruan Moto', status: 'aguardando_acerto', freqPagamento: 'semana', entregas: 2, ocorrencias: 0, diasTrabalhados: 1,
  corridas: [{ id: 'p1', numero: 10, repasseCentavos: 700 }, { id: 'p2', numero: 11, repasseCentavos: 700 }], vendidoCentavos: 9000, dinheiroCentavos: 9000, dinheiroRecebidoCentavos: 9000, somaCorridasCentavos: 1400,
  devolverCentavos: 9000, receberCentavos: 1400, fundoTrocoCentavos: 0, diariaCentavos: 0, presencasSemEntrega: [], acertadoHoje: { entregas: 0, vendidoCentavos: 0, ganhoCentavos: 0 },
  ganhoCentavos: 1400, caixaEscolhido: { turnoId: 'T2bbbbbb', terminalId: 'CX2', nome: 'Caixa 2', operadorNome: 'Bia' } });
let caixasResp = CX, falharEscolha = false;
globalThis.fetch = async (url, op) => {
  const c = JSON.parse(op.body); pedidos.push(c);
  const resp = (d, st = 200) => ({ ok: st < 300, status: st, json: async () => d });
  if (c.acao === 'listar') return resp({ entregadores: [moto()], caixaAberto: true, caixasAbertos: caixasResp, repasse: { tipo: 'fixo' } });
  if (c.acao === 'historico') return resp({ acertos: [{ id: 'a1', nome: 'Ruan Moto', em: new Date().toISOString(), entregas: 2, devolverCentavos: 9000, receberCentavos: 1400, caixaNome: 'Caixa 1', caixaDiferente: true, porNome: 'Dono' }] });
  if (c.acao === 'confirmar') {
    if (falharEscolha) { falharEscolha = false; return resp({ erro: 'Escolha em qual caixa.', codigo: 'escolherCaixa', caixas: CX }, 409); }
    return resp({ ok: true, noCaixa: true, resumo: { nome: 'Ruan Moto', entregas: 2, devolverCentavos: 9000, receberCentavos: 1400, corridas: [], caixaNome: c.turnoId === 'T1aaaaaa' ? 'Caixa 1' : 'Caixa 2', caixaOperadorNome: 'Ana', em: new Date().toISOString() } });
  }
  return resp({});
};
const { montarAcertos } = await import(RAIZ + '/js/repasse.js');
const $$ = (s) => [...w.document.querySelectorAll(s)];
const ultimaJanela = () => $$('.gc-overlay').pop();

// 1) Painel com 2 caixas com gaveta (+ Totem sem gaveta)
const raiz = w.document.createElement('div'); w.document.body.appendChild(raiz);
montarAcertos(raiz, null); await espera();
ok(/vai entregar no Caixa 2/.test(raiz.textContent), 'lista mostra para qual caixa ele disse que vai', raiz.textContent.slice(0, 300));
raiz.querySelector('[data-confirmar]').click(); await espera();
let m = ultimaJanela();
let ops = [...m.querySelectorAll('.ac-cx-op')];
ok(ops.length === 2, 'mostra só os 2 caixas com gaveta (Totem fora)', ops.map(b => b.textContent).join('|'));
ok(/Em qual caixa ele entregou/.test(m.textContent) && /Ele disse: Caixa 2/.test(m.textContent), 'pergunta o caixa e diz o que ele escolheu');
ok(ops.find(b => b.dataset.cx === 'T2bbbbbb').classList.contains('ativo'), 'já vem marcado o Caixa 2 (escolha do motoboy)');
if (process.env.FOTO) (await import('node:fs')).writeFileSync(process.env.FOTO + '/acerto.html', m.outerHTML);
ops.find(b => b.dataset.cx === 'T1aaaaaa').click(); await espera();
ok(m.querySelector('.ac-cx-op.ativo').dataset.cx === 'T1aaaaaa', 'trocar para o Caixa 1 marca o Caixa 1');
m.querySelector('[data-ok]').click(); await espera(40);
let env = pedidos.filter(p => p.acao === 'confirmar').pop();
ok(env && env.turnoId === 'T1aaaaaa', 'manda o caixa escolhido (turnoId do Caixa 1)', JSON.stringify(env));
const wa = $$('a[href^="https://wa.me/"]').pop();
ok(wa && /Caixa: Caixa 1 \(Ana\)/.test(decodeURIComponent(wa.href)), 'recibo (WhatsApp) mostra o caixa', wa && decodeURIComponent(wa.href));
$$('.gc-overlay').forEach(o => o.remove());

// 2) Sem escolha do motoboy e 2 caixas: obrigatório escolher
const motoSemEscolha = () => ({ ...moto(), caixaEscolhido: null });
const fetchAnt = globalThis.fetch;
globalThis.fetch = async (url, op) => { const c = JSON.parse(op.body); if (c.acao === 'listar') { pedidos.push(c); return { ok: true, status: 200, json: async () => ({ entregadores: [motoSemEscolha()], caixaAberto: true, caixasAbertos: CX, repasse: { tipo: 'fixo' } }) }; } return fetchAnt(url, op); };
raiz.innerHTML = ''; montarAcertos(raiz, null); await espera();
raiz.querySelector('[data-confirmar]').click(); await espera();
m = ultimaJanela();
ok(!m.querySelector('.ac-cx-op.ativo'), 'sem escolha do motoboy: nenhum caixa marcado');
const antes = pedidos.filter(p => p.acao === 'confirmar').length;
m.querySelector('[data-ok]').click(); await espera();
ok(/Escolha em qual caixa/.test(m.querySelector('[data-erro]').textContent) && pedidos.filter(p => p.acao === 'confirmar').length === antes, 'confirmar sem escolher: pede o caixa e não manda nada');
// servidor recusa (caixas mudaram): mostra a lista de novo
m.querySelector('[data-cx="T2bbbbbb"]').click(); falharEscolha = true;
m.querySelector('[data-ok]').click(); await espera(40);
ok(/Escolha em qual caixa/.test(m.querySelector('[data-erro]').textContent) && !m.querySelector('.ac-cx-op.ativo') && !m.querySelector('[data-ok]').disabled, 'servidor pede o caixa: desmarca e deixa escolher de novo');
$$('.gc-overlay').forEach(o => o.remove());

// 3) Só 1 caixa com gaveta: não pergunta, mostra qual
globalThis.fetch = async (url, op) => { const c = JSON.parse(op.body); if (c.acao === 'listar') { pedidos.push(c); return { ok: true, status: 200, json: async () => ({ entregadores: [motoSemEscolha()], caixaAberto: true, caixasAbertos: [CX[0], CX[2]], repasse: { tipo: 'fixo' } }) }; } return fetchAnt(url, op); };
raiz.innerHTML = ''; montarAcertos(raiz, null); await espera();
raiz.querySelector('[data-confirmar]').click(); await espera();
m = ultimaJanela();
ok(!m.querySelector('.ac-cx-op') && /O dinheiro entra no Caixa 1/.test(m.textContent), '1 caixa: só avisa em qual entra');
m.querySelector('[data-ok]').click(); await espera(40);
env = pedidos.filter(p => p.acao === 'confirmar').pop();
ok(env && env.turnoId === 'T1aaaaaa', '1 caixa: manda esse caixa', JSON.stringify(env));
$$('.gc-overlay').forEach(o => o.remove());

// 4) Aberto pelo PDV do Caixa 1, motoboy tinha escolhido o Caixa 2: avisa
globalThis.fetch = fetchAnt;
raiz.innerHTML = ''; montarAcertos(raiz, { terminalId: 'CX1', terminalNome: 'Caixa 1', turnoId: 'T1aaaaaa', gaveta: true, dono: true }); await espera();
raiz.querySelector('[data-confirmar]').click(); await espera();
m = ultimaJanela();
ok(!m.querySelector('.ac-cx-op') && /disse que ia entregar no Caixa 2/.test(m.textContent) && /neste caixa \(Caixa 1\)/.test(m.textContent), 'no PDV: avisa que ele tinha escolhido outro caixa', m.querySelector('[data-caixa]').textContent);
m.querySelector('[data-ok]').click(); await espera(40);
env = pedidos.filter(p => p.acao === 'confirmar').pop();
ok(env && env.turnoId === 'T1aaaaaa' && env.terminalId === 'CX1', 'no PDV: manda o caixa do PDV', JSON.stringify(env));
$$('.gc-overlay').forEach(o => o.remove());

// 5) Histórico mostra o caixa e o aviso
raiz.innerHTML = ''; montarAcertos(raiz, null); await espera();
raiz.querySelector('[data-aba="historico"]').click(); await espera(40);
ok(/Caixa 1/.test(raiz.textContent) && /tinha dito outro caixa/.test(raiz.textContent), 'histórico: caixa e aviso de caixa diferente', raiz.textContent.slice(0, 400));

// 6) App do motoboy: janela de escolher o caixa (função escolherCaixa de js/motoboy.js)
const fsm = await import('node:fs');
const srcMoto = fsm.readFileSync(RAIZ + '/js/motoboy.js', 'utf8');
// Junto: o 🟢/⚪ "caixa ativo agora" (21/12/2026)
const fn = /function statusCaixaHtml[\s\S]*?\n}\n/.exec(srcMoto)[0].replace(/^/, '') + /const caixaParado[\s\S]*?\n/.exec(srcMoto)[0]
  + /const confirmarCaixaParado[\s\S]*?\n/.exec(srcMoto)[0] + /function escolherCaixa[\s\S]*?\n}\n/.exec(srcMoto)[0];
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let confirmou = 0;
const escolherCaixa = new Function('document', 'esc', 'confirm', fn + '; return escolherCaixa;')(w.document, esc, () => { confirmou++; return false; });
{
  const pa = escolherCaixa([{ turnoId: 'Tativo1', nome: 'CX1', operadorNome: 'Ana', ativo: true, vivoMin: 0 }, { turnoId: 'Tparad1', nome: 'CX2', operadorNome: 'Clea', ativo: false, vivoMin: 25 }]);
  const ja = $$('.mb-cx-janela').pop();
  ok(/Caixa ativo agora/.test(ja.textContent) && /fechada há 25 min/.test(ja.textContent), 'motoboy: mostra 🟢 ativo e ⚪ parado há 25 min', ja.textContent);
  ja.querySelector('[data-turno="Tparad1"]').click();
  ok(confirmou === 1 && $$('.mb-cx-janela').length, 'motoboy: caixa parado pergunta antes (e "não" não escolhe)');
  ja.querySelector('[data-turno="Tativo1"]').click();
  ok(await pa === 'Tativo1' && confirmou === 1, 'motoboy: caixa ativo escolhe direto');
}
let p = escolherCaixa(CX.filter(c => c.gaveta));
let jm = $$('.mb-cx-janela').pop();
ok(jm && jm.querySelectorAll('.mb-cx-op').length === 2 && /com Ana/.test(jm.textContent), 'motoboy: janela com um botão por caixa e quem está nele');
if (process.env.FOTO) fsm.writeFileSync(process.env.FOTO + '/motoboy.html', jm.closest('.gc-overlay').outerHTML);
jm.querySelector('[data-turno="T2bbbbbb"]').click();
ok(await p === 'T2bbbbbb' && !$$('.mb-cx-janela').length, 'motoboy: tocar no Caixa 2 devolve o Caixa 2 e fecha');
p = escolherCaixa(CX.filter(c => c.gaveta), 'Trocar o caixa');
$$('.mb-cx-janela').pop().querySelector('[data-cancelar]').click();
ok(await p === null, 'motoboy: Cancelar não escolhe nada');
p = escolherCaixa([{ turnoId: 'x', nome: '<b>X</b>', operadorNome: '' }]);
ok(!$$('.mb-cx-janela').pop().querySelector('.mb-cx-op b b'), 'motoboy: nome do caixa não vira HTML');
$$('.mb-cx-janela').pop().querySelector('[data-cancelar]').click(); await p;
// 7) 💸 Motoboy que deve vale (21/12/2026): saldo do vale, pagar na hora bloqueado e "Abater o vale agora"
{
  $$('.gc-overlay').forEach(o => o.remove());
  const comVale = () => ({ ...moto(), freqPagamento: null, valeCentavos: 1000, aPagarCentavos: 0 });
  globalThis.fetch = async (url, op) => {
    const c = JSON.parse(op.body); pedidos.push(c);
    const resp = (d, st = 200) => ({ ok: st < 300, status: st, json: async () => d });
    if (c.acao === 'listar') return resp({ entregadores: [comVale()], caixaAberto: true, caixasAbertos: [CX[0]], repasse: { tipo: 'fixo' } });
    if (c.acao === 'confirmar') return resp({ ok: true, noCaixa: true, resumo: { nome: 'Ruan Moto', entregas: 2, devolverCentavos: 9000, receberCentavos: 1400, corridas: [], em: new Date().toISOString() }, ...(c.abaterVale ? { vale: { abatidoCentavos: 1000, valeDepoisCentavos: 0, aPagarDepoisCentavos: 400 } } : {}) });
    return resp({});
  };
  raiz.innerHTML = ''; montarAcertos(raiz, { terminalId: 'CX1', terminalNome: 'Caixa 1', turnoId: 'T1aaaaaa', gaveta: true, dono: true }); await espera();
  ok(/Saldo do vale.*R\$ 10,00/.test(raiz.textContent), 'cartão do motoboy mostra o saldo do vale', raiz.textContent.slice(0, 300));
  raiz.querySelector('[data-confirmar]').click(); await espera();
  const jv = ultimaJanela();
  ok(jv.querySelector('input[name="ganho"][value="pix"]').disabled && jv.querySelector('input[name="ganho"][value="dinheiro"]').disabled && jv.querySelector('input[name="ganho"][value="guardar"]').checked, 'deve vale: pagar na hora fica bloqueado e o ganho vai para "A pagar"');
  ok(jv.querySelector('[data-abater-vale]').checked && /Abate R\$ 10,00/.test(jv.textContent) && /vale quitado/.test(jv.textContent) && /líquido a pagar R\$ 4,00/.test(jv.textContent), 'mostra quanto abate, que quita o vale e o líquido (R$ 14 − R$ 10)', jv.querySelector('.ac-vale') && jv.querySelector('.ac-vale').textContent);
  jv.querySelector('[data-ok]').click(); await espera(40);
  let ev = pedidos.filter(p => p.acao === 'confirmar').pop();
  ok(ev && ev.abaterVale === true && !ev.pagarAgora, 'confirmar manda guardar + abater o vale', JSON.stringify(ev));
  $$('.gc-overlay').forEach(o => o.remove());
  raiz.querySelector('[data-confirmar]').click(); await espera();
  const jv2 = ultimaJanela();
  const chk = jv2.querySelector('[data-abater-vale]'); chk.checked = false; chk.onchange(); await espera();
  ok(/Fica tudo guardado/.test(jv2.textContent), 'desmarcar: avisa que fica tudo guardado e o vale continua');
  jv2.querySelector('[data-ok]').click(); await espera(40);
  ev = pedidos.filter(p => p.acao === 'confirmar').pop();
  ok(ev && !ev.abaterVale, 'desmarcado: não manda abater', JSON.stringify(ev));
}
// 8) Tela reorganizada (21/12/2026, v268): cartão em seções e janela em 3 partes (entrega, ganho, gaveta)
{
  $$('.gc-overlay').forEach(o => o.remove());
  const devendo = () => ({ ...moto(), uid: 'motoA', nome: 'Ana Moto', freqPagamento: 'semana', aPagarCentavos: 2500, valeCentavos: 1000 });
  const comTroco = () => ({ ...moto(), uid: 'motoB', nome: 'Beto Moto', freqPagamento: 'semana', fundoTrocoCentavos: 2000, devolverCentavos: 11000, diariaCentavos: 3000, receberCentavos: 4400, somaCorridasCentavos: 1400,
    porForma: { dinheiro: { qtd: 2, centavos: 9000 }, online: { qtd: 1, centavos: 3500 } } });
  globalThis.fetch = async (url, op) => {
    const c = JSON.parse(op.body); pedidos.push(c);
    const resp = (d, st = 200) => ({ ok: st < 300, status: st, json: async () => d });
    if (c.acao === 'listar') return resp({ entregadores: [devendo(), comTroco()], caixaAberto: true, caixasAbertos: [CX[0]], repasse: { tipo: 'fixo' } });
    return resp({});
  };
  raiz.innerHTML = ''; montarAcertos(raiz, { terminalId: 'CX1', terminalNome: 'Caixa 1', turnoId: 'T1aaaaaa', gaveta: true, dono: true }); await espera();
  const [cA, cB] = [...raiz.querySelectorAll('.ac-motoboy')];
  ok(/Acerto do turno/.test(cA.textContent) && /Já acertado, falta pagar/.test(cA.textContent), 'cartão: acerto do turno e o que falta pagar em seções separadas', cA.textContent.replace(/\s+/g, ' ').slice(0, 300));
  ok(/Guardado para pagar a ele\s*R\$ 25,00/.test(cA.textContent) && /Líquido a pagar\s*R\$ 15,00/.test(cA.textContent) && cA.querySelector('[data-pagar-guardado]').textContent === 'Pagar agora', 'cartão: guardado R$ 25 − vale R$ 10 = líquido R$ 15 e botão Pagar agora');
  ok(!cB.querySelector('.ac-sec-pagar') && /Ele devolve no caixa\s*R\$ 110,00\s*dinheiro dos clientes \+ troco/.test(cB.textContent) && /corridas \+ diária/.test(cB.textContent), 'cartão sem nada guardado: só o acerto do turno, com de onde vem cada número', cB.textContent.replace(/\s+/g, ' ').slice(0, 300));
  cB.querySelector('[data-confirmar]').click(); await espera();
  const j = ultimaJanela();
  const passos = [...j.querySelectorAll('.ac-passo')];
  ok(passos.length === 3 && /Dinheiro que ele entrega/.test(passos[0].textContent) && /Ganho dele/.test(passos[1].textContent) && /Como a gaveta fica/.test(passos[2].textContent), 'janela em 3 partes: entrega, ganho e gaveta');
  ok(/Dinheiro dos clientes\s*R\$ 90,00/.test(passos[0].textContent) && /Troco que ele levou e devolve\s*R\$ 20,00/.test(passos[0].textContent) && /Ele entrega\s*R\$ 110,00/.test(passos[0].textContent) && /Não passa por ele: R\$ 35,00 pago no site/.test(passos[0].textContent), 'parte 1: clientes + troco = entrega, e o que não passa por ele', passos[0].textContent.replace(/\s+/g, ' '));
  ok(j.querySelector('[data-ganho]').textContent === 'R$ 44,00' && /Corridas \(2\)\s*R\$ 14,00/.test(passos[1].textContent) && /Diária\s*R\$ 30,00/.test(passos[1].textContent), 'parte 2: ganho total e de onde vem', passos[1].textContent.replace(/\s+/g, ' ').slice(0, 200));
  ok(j.querySelector('input[name="ganho"][value="guardar"]').checked && /fica guardado: não mexe na gaveta/.test(passos[2].textContent) && /R\$ 110,00 a mais/.test(passos[2].textContent), 'parte 3 (guardar): gaveta fica com os R$ 110');
  const rd = j.querySelector('input[name="ganho"][value="dinheiro"]'); rd.checked = true; rd.onchange(); await espera();
  ok(/Sai o ganho dele em dinheiro\s*− R\$ 44,00/.test(passos[2].textContent) && /R\$ 66,00 a mais/.test(passos[2].textContent), 'parte 3 (dinheiro): entra R$ 110, sai R$ 44, fica R$ 66', passos[2].textContent.replace(/\s+/g, ' '));
  const rp = j.querySelector('input[name="ganho"][value="pix"]'); rp.checked = true; rp.onchange(); await espera();
  ok(/vai por Pix: não mexe na gaveta/.test(passos[2].textContent) && /R\$ 110,00 a mais/.test(passos[2].textContent), 'parte 3 (Pix): o ganho não mexe na gaveta');
  $$('.gc-overlay').forEach(o => o.remove());
}
console.log(`\n${passou} de ${passou + falhou} ok`);
process.exit(falhou ? 1 : 0);
