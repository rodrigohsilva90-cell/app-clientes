// Tela "Pagar conta" (v232): código real do app (js/contas-pagar.js) num navegador simulado (jsdom), Firebase de mentira.
// Rodar da pasta testes/cartao-online (tem os stubs):
//   RAIZ=$(cd ../.. && pwd) node --import ./stubs/registrar.mjs ../contas-pagar/teste-tela.mjs
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
let passou = 0, falhou = 0;
const ok = (c, n, extra = '') => { console.log(c ? '✔' : '✘', n, c ? '' : extra); c ? passou++ : falhou++; };
const espera = (ms = 30) => new Promise(r => setTimeout(r, ms));
const dom = new JSDOM('<!doctype html><html><body><div id="box"></div></body></html>', { url: 'https://loja.teste/', pretendToBeVisual: true });
const w = dom.window;
for (const k of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'MutationObserver', 'getComputedStyle'])
  try { globalThis[k] = w[k]; } catch (_) { Object.defineProperty(globalThis, k, { value: w[k], configurable: true }); }
globalThis.__avisos = [];
globalThis.__AppState = { lojaId: 'L1', lojaDados: { fusoHorario: 'America/Sao_Paulo' } };
w.confirm = globalThis.confirm = () => true;
let turnos = [{ id: 'tCX1', status: 'aberto', terminalId: 'CX1', numeroTurno: 4, operadorNome: 'Ana Souza', fundoTrocoCentavos: 20000, movimentos: [] }, { id: 'tLoja', status: 'aberto', numeroTurno: 9, fundoTrocoCentavos: 5000, movimentos: [] }];
let contas = [{ id: 'c1', descricao: 'Botijão de gás', valorCentavos: 12000, vencimento: '2026-12-19', status: 'aberta', categoria: 'Luz, água e gás' }];
const gravados = [];
globalThis.__fb = {
  collection: (_db, ...p) => ({ caminho: p.join('/') }),
  query: (c, ...w) => ({ caminho: c.caminho, w }),
  where: (campo, op, v) => ({ campo, op, v }),
  doc: (a, ...p) => ({ caminho: a && a.caminho ? `${a.caminho}/${p.join('/')}` : p.join('/') }),
  getDocs: async (q) => {
    const lista = q.caminho.endsWith('turnos') ? turnos : q.caminho.endsWith('pedidos') ? [] : q.caminho.endsWith('contas_pagar') ? contas.filter(c => q.w.every(x => x.op !== '==' || c[x.campo] === x.v)) : [];
    return { docs: lista.map(x => ({ id: x.id, data: () => ({ ...x }) })) };
  },
  getDoc: async (ref) => { const t = turnos.find(x => ref.caminho.endsWith('/' + x.id)); return { exists: () => Boolean(t), data: () => ({ ...t }) }; },
  updateDoc: async (ref, dados) => { gravados.push({ tipo: 'update', ref: ref.caminho, dados }); },
  writeBatch: () => { const ops = []; return { update: (ref, dados) => ops.push({ ref: ref.caminho, dados }), commit: async () => { gravados.push({ tipo: 'lote', ops }); } }; },
  arrayUnion: (...x) => ({ arrayUnion: x }),
  serverTimestamp: () => 'TS', Timestamp: { now: () => 'agora' }
};
const cfg = await import(new URL('stubs/config.mjs', 'file://' + process.cwd() + '/').href); cfg.auth.currentUser = { uid: 'dono1' };
const fsMod = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
fsMod.Timestamp.now = () => 'agora'; // o stub exporta funções; o Timestamp.now de verdade é um método
const m = await import(process.env.RAIZ + '/js/contas-pagar.js');
const box = document.getElementById('box');
m.montarContasEFluxo(box);
await espera(60);
const abrirPagar = async () => { box.querySelector('[data-pagar="c1"]').click(); await espera(60); return document.querySelector('.cp-janela'); };

let j = await abrirPagar();
ok(j && j.querySelectorAll('[data-origem]').length === 4, 'janela abre com as 4 origens');
ok(j.querySelector('[data-ok]').disabled, '"Marcar como paga" fica travado até escolher a origem');
j.querySelector('[data-origem="gaveta"]').click();
ok(!j.querySelector('[data-qual-caixa]').hidden, 'com 2 caixas abertos pergunta qual caixa');
ok(j.querySelector('[data-dia]').disabled, 'da gaveta o dia é sempre hoje');
ok(/Sai <b>R\$ 120,00<\/b> da gaveta/.test(j.querySelector('[data-efeito]').innerHTML), 'explica que sai R$ 120,00 da gaveta');

j.querySelector('[data-turno]').value = 'tLoja'; j.querySelector('[data-turno]').dispatchEvent(new w.Event('change'));
[...j.querySelectorAll('[data-turno] option')].forEach(o => o.toggleAttribute('selected', o.selected)); // a foto guarda o caixa escolhido
fs.writeFileSync(process.env.FOTO || '/dev/null', document.querySelector('.gc-overlay').outerHTML);
ok(/tem R\$ 200,00/.test(j.querySelector('[data-turno]').textContent) && /tem R\$ 50,00/.test(j.querySelector('[data-turno]').textContent), 'mostra quanto tem na gaveta de cada caixa');
// Caixa com R$ 50,00 e conta de R$ 120,00: não deixa
j.querySelector('[data-turno]').value = 'tLoja'; j.querySelector('[data-turno]').dispatchEvent(new w.Event('change'));
ok(j.querySelector('[data-ok]').disabled && /A gaveta não tem esse dinheiro/.test(j.querySelector('[data-efeito]').textContent), 'gaveta com R$ 50,00 NÃO paga conta de R$ 120,00 (botão travado e explicação)');
j.querySelector('[data-turno]').value = 'tCX1'; j.querySelector('[data-turno]').dispatchEvent(new w.Event('change'));
ok(!j.querySelector('[data-ok]').disabled && /Depois de pagar: <b>R\$ 80,00/.test(j.querySelector('[data-efeito]').innerHTML), 'gaveta com R$ 200,00 paga e mostra que sobram R$ 80,00');
j.querySelector('[data-ok]').click(); await espera(60);
const lote = gravados.find(g => g.tipo === 'lote');
ok(lote && lote.ops.length === 2, 'grava num lote só: despesa + conta');
const mov = lote && lote.ops[0].dados.movimentos.arrayUnion[0];
ok(lote && lote.ops[0].ref === 'lojas/L1/turnos/tCX1' && mov.tipo === 'despesa' && mov.origem === 'gaveta' && mov.valorCentavos === 12000 && mov.por === 'dono1' && mov.descricao === 'Conta: Botijão de gás', 'despesa no caixa CX1 com valor, origem gaveta e quem lançou', JSON.stringify(mov));
const cd = lote && lote.ops[1].dados;
ok(cd && cd.pagoDe === 'gaveta' && cd.pagoTurnoId === 'tCX1' && cd.status === 'paga' && cd.pagaValorCentavos === 12000, 'conta paga marcada "da gaveta" com o caixa', JSON.stringify(cd));
ok(!document.querySelector('.cp-janela'), 'janela fecha depois de pagar');

// Banco: não mexe no caixa
gravados.length = 0;
j = await abrirPagar();
j.querySelector('[data-origem="banco"]').click();
ok(!j.querySelector('[data-forma]').hidden && j.querySelector('[data-qual-caixa]').hidden, 'banco pergunta a forma (Pix, boleto...) e não o caixa');
j.querySelector('[data-forma-sel]').value = 'Boleto';
j.querySelector('[data-dia]').value = '2026-12-15';
j.querySelector('[data-ok]').click(); await espera(60);
const up = gravados.find(g => g.tipo === 'update');
ok(up && !gravados.some(g => g.tipo === 'lote') && up.dados.pagoDe === 'banco' && up.dados.formaPagamento === 'Boleto' && up.dados.pagaEm === '2026-12-15' && up.dados.pagoTurnoId === null, 'banco: só a conta, com boleto e o dia escolhido', JSON.stringify(up));

// Um caixa só, com R$ 50,00: o botão mostra o que tem e não deixa pagar R$ 120,00
turnos = [{ id: 'tLoja', status: 'aberto', numeroTurno: 11, fundoTrocoCentavos: 5000, movimentos: [] }];
j = await abrirPagar();
ok(/Na gaveta agora: R\$ 50,00/.test(j.querySelector('[data-origem="gaveta"]').textContent), 'com 1 caixa, o botão da gaveta mostra quanto tem');
j.querySelector('[data-origem="gaveta"]').click();
ok(j.querySelector('[data-ok]').disabled, 'e não deixa pagar mais do que tem');
j.querySelector('[data-valor]').value = '40,00'; j.querySelector('[data-valor]').dispatchEvent(new w.Event('input'));
ok(!j.querySelector('[data-ok]').disabled, 'valor menor que a gaveta libera');
// alguém tirou dinheiro com a janela aberta: confere de novo na hora
turnos[0].movimentos = [{ tipo: 'sangria', valorCentavos: 3000 }];
gravados.length = 0;
j.querySelector('[data-ok]').click(); await espera(60);
ok(!gravados.length && /tem só R\$ 20,00/.test(j.querySelector('[data-erro]').textContent), 'confere de novo na hora de gravar (sangria no meio) e não grava');
j.querySelector('[data-cancelar]').click();
// Sem caixa aberto: gaveta travada
turnos = [];
j = await abrirPagar();
ok(j.querySelector('[data-origem="gaveta"]').disabled && /Nenhum caixa aberto/.test(j.textContent), 'sem caixa aberto, "da gaveta" fica travado com o motivo');
j.querySelector('[data-cancelar]').click();
// Valor inválido
j = await abrirPagar();
j.querySelector('[data-origem="cofre"]').click();
j.querySelector('[data-valor]').value = '0';
gravados.length = 0;
j.querySelector('[data-ok]').click(); await espera(30);
ok(!gravados.length && !j.querySelector('[data-erro]').hidden, 'valor zero não grava e mostra o aviso');
j.querySelector('[data-cancelar]').click();

console.log(`\n${passou} de ${passou + falhou} ok`);
process.exit(falhou ? 1 : 0);
