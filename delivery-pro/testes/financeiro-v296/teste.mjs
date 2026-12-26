// Financeiro v296: dia x turno separados, saldo com conta aberta, divergências iguais, fila vazia visível.
// Cenário real da fofurinhas (25/12/2026): turno aberto desde 20/12, hoje 6 pedidos R$ 644,30,
// turno inteiro 17 pedidos R$ 1.525,80. Rodar: node testes/financeiro-v296/teste.mjs
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
let ok = 0, falhas = 0;
const conferir = (nome, c, extra = '') => { if (c) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const ler = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

// Monta o Worker com login falso e exporta as funções puras (mesmo truque de testes/fluxo-caixa)
let w = ler('worker/index.js');
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now() / 1000) };\n');
w += '\nexport { montarFluxoDia, conferirCaixaServidor };\n';
const arq = join(mkdtempSync(join(tmpdir(), 'v296-')), 'worker.mjs');
writeFileSync(arq, w);
const { montarFluxoDia, conferirCaixaServidor } = await import(arq);

// --- 1. Fluxo: dia da loja (5h) bate com o painel; turno inteiro separado e rotulado ---
const loja = { fusoHorario: 'America/Sao_Paulo' };
const turno = { id: 'T1', status: 'aberto', terminalId: 'CX1', numeroTurno: 2, abertoEm: '2026-12-20T20:41:00.000Z', movimentos: [] };
// 11 pedidos antigos do turno (20-24/12) somando R$ 881,50 + 6 de hoje somando R$ 644,30 = 17 / R$ 1.525,80
const antigos = Array.from({ length: 11 }, (_, i) => ({ id: 'a' + i, status: 'concluido', turnoId: 'T1', totalCentavos: i === 0 ? 8150 : 8000, entregueEm: '2026-12-22T15:00:00.000Z' }));
const hoje = [32480, 6490, 6490, 6490, 6490, 5990].map((v, i) => ({ id: 'h' + i, status: 'concluido', turnoId: 'T1', totalCentavos: v, entregueEm: '2026-12-25T15:00:00.000Z' }));
// Madrugada: entregue 02:00 de 25/12 (05:00Z) ainda é o dia 24 da loja; 06:00 de 25/12 já é dia 25
const madrugada = { id: 'm1', status: 'concluido', turnoId: 'T1', totalCentavos: 1000, entregueEm: '2026-12-25T05:00:00.000Z' };
const r = montarFluxoDia({ dia: '2026-12-25', loja, turnos: [turno], fechamentos: [], pagamentos: [], contas: [], pedidos: [...antigos, ...hoje, madrugada], dono: true });
conferir('dia da loja: 6 pedidos, R$ 644,30 (igual ao painel)', r.diaLoja.pedidos === 6 && r.diaLoja.vendidoCentavos === 64430, JSON.stringify(r.diaLoja));
conferir('turno inteiro: 18 pedidos, R$ 1.535,80 (com a madrugada)', r.turnoAberto.pedidos === 18 && r.turnoAberto.vendidoCentavos === 153580, JSON.stringify(r.turnoAberto));
conferir('turno traz a data de abertura (20/12)', r.turnoAberto.caixas[0].abertoEmMs === Date.parse('2026-12-20T20:41:00.000Z'));
conferir('madrugada das 2h não entra no dia 25', !hoje.concat(madrugada).filter(p => p.id === 'm1').length || r.diaLoja.vendidoCentavos === 64430);
const r24 = montarFluxoDia({ dia: '2026-12-24', loja, turnos: [turno], fechamentos: [], pagamentos: [], contas: [], pedidos: [madrugada], dono: true });
conferir('madrugada das 2h conta no dia 24 da loja', r24.diaLoja.pedidos === 1 && r24.diaLoja.vendidoCentavos === 1000, JSON.stringify(r24.diaLoja));

// --- 2. Saldo com conta aberta: parcelas somam o esperado ---
const tu = { fundoTrocoCentavos: 1000, movimentos: [
  { tipo: 'despesa', valorCentavos: 500 }, { tipo: 'sangria', valorCentavos: 2000 },
  { tipo: 'suprimento', valorCentavos: 300 }, { tipo: 'troco_motoboy', valorCentavos: 1500, status: 'em_transito' },
  { tipo: 'saida_motoboy', valorCentavos: 2000 }, { tipo: 'entrada_motoboy', valorCentavos: 4000 }
] };
const peds = [{ id: 'p1', status: 'concluido', turnoId: 'T1', totalCentavos: 5990, formaPagamento: 'dinheiro', pagamentos: [{ forma: 'dinheiro', valorCentavos: 5990 }] }];
const srv = conferirCaixaServidor(peds, [], tu, null);
const c = srv.contaSaldo;
const somaConta = c.fundoCentavos + c.dinheiroVendasCentavos + c.entradasCentavos - c.despesasCentavos - c.sangriasCentavos - c.trocoAcertoCentavos - c.transferenciasSaidaCentavos - c.equipeCentavos;
conferir('conta do saldo soma o esperado', somaConta === srv.esperadoCentavos && c.saldoCentavos === srv.esperadoCentavos, JSON.stringify(c));
conferir('parcelas visíveis: fundo, dinheiro das vendas, despesas, sangrias, troco/acerto',
  c.fundoCentavos === 1000 && c.dinheiroVendasCentavos === 5990 && c.despesasCentavos === 500 && c.sangriasCentavos === 2000 && c.trocoAcertoCentavos === 3500, JSON.stringify(c));

// --- 3-5. Telas (asserções no código, mesmo padrão dos testes anteriores) ---
const fluxo = ler('js/fluxo-caixa.js'), ind = ler('js/indicadores.js'), balcao = ler('js/balcao.js'),
  admin = ler('js/pdv-admin.js'), repasse = ler('js/repasse.js'), worker = ler('worker/index.js'), sw = ler('sw.js');
conferir('fluxo mostra dia e turno separados, sem chamar turno de dia',
  fluxo.includes('Dia da loja (vira às 5h, igual ao painel)') && fluxo.includes('Turno aberto inteiro') && !fluxo.includes('concluído(s) hoje'));
conferir('central mostra conta aberta e dia x turno', ind.includes('Dinheiro das vendas do turno') && ind.includes('Vendido no dia da loja (vira às 5h, igual ao painel)') && ind.includes('Vendido no turno inteiro'));
conferir('como está a loja mostra o mesmo saldo com a conta resumida', ind.includes('SALDO EM CAIXA (GAVETA AGORA)') && ind.includes('contaSaldo'));
conferir('caixas abertos contam todos (saldo não some com turno antigo)', worker.includes('ra.caixasAbertos = caixasAbertos.length'));
conferir('divergências pelo entregueEm desde as 5h (igual ao painel)', worker.includes("consultarEntre(base, 'pedidos', 'entregueEm', new Date(antes), new Date(fim)") && worker.includes('msConclusao(p) >= desde && msConclusao(p) < fim'));
conferir('fila a devolver visível mesmo vazia + item na Central',
  admin.includes('Nada a devolver') && ind.includes('A devolver ao cliente') && balcao.includes("aDevolver: () => abrirMenuRelatorios('excecoes')"));
conferir('dinheiro na rua com quebra sempre visível', repasse.includes('Dinheiro na rua, por parte') && repasse.includes('Por motoboy:'));
conferir('sw.js na v296', sw.includes("delivery-pro-v316"));

console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
