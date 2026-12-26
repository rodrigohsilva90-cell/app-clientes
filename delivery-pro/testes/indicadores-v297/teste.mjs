// Indicadores v297: "Como está a loja" pelo mesmo critério do painel (pedido concluído no dia
// da loja, vira às 5h), não pelo dia em que o caixa abriu.
// Cenário real da fofurinhas (25/12/2026): turno aberto desde 20/12, hoje 6 pedidos R$ 644,30,
// ticket R$ 107,38 — a tela mostrava Vendas/Ticket/Saldo R$ 0,00. Rodar: node testes/indicadores-v297/teste.mjs
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
let ok = 0, falhas = 0;
const conferir = (nome, c, extra = '') => { if (c) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const ler = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

let w = ler('worker/index.js');
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now() / 1000) };\n');
w += '\nexport { resumoIndicadoresPedidos };\n';
const arq = join(mkdtempSync(join(tmpdir(), 'v297-')), 'worker.mjs');
writeFileSync(arq, w);
const { resumoIndicadoresPedidos } = await import(arq);

// Dia da loja 25/12: 05:00 de 25/12 (SP) = 08:00Z até 05:00 de 26/12
const ini = Date.parse('2026-12-25T08:00:00.000Z'), fim = ini + 86400000;
const entrega = (id, valor, forma, criado, entregue, extra = {}) => ({ id, status: 'concluido', turnoId: 'T1', tipoEntrega: 'entrega',
  totalCentavos: valor, formaPagamento: forma, pagamentoStatus: forma === 'pix' ? 'aprovado' : undefined,
  criadoEm: criado, entregueEm: entregue, itens: [{ nome: 'Ração cães filhotes 3kg', quantidade: 1, unitarioCentavos: 5990 }], ...extra });
const pedidos = [
  entrega('h1', 32480, 'pix', '2026-12-25T14:00:00.000Z', '2026-12-25T14:42:00.000Z'),
  entrega('h2', 6490, 'pix', '2026-12-25T15:00:00.000Z', '2026-12-25T15:20:00.000Z'),
  entrega('h3', 6490, 'cartao_entrega', '2026-12-25T15:10:00.000Z', '2026-12-25T15:29:00.000Z'),
  entrega('h4', 6490, 'pix', '2026-12-25T15:40:00.000Z', '2026-12-25T15:57:00.000Z'),
  entrega('h5', 6490, 'pix', '2026-12-25T21:06:00.000Z', '2026-12-25T22:10:00.000Z'),
  { id: 'h6', status: 'concluido', turnoId: 'T1', tipoEntrega: 'retirada', canal: 'balcao', totalCentavos: 5990,
    formaPagamento: 'dinheiro', pagamentos: [{ forma: 'dinheiro', valorCentavos: 5990 }],
    criadoEm: '2026-12-25T21:26:00.000Z', entregueEm: '2026-12-25T21:26:00.000Z',
    itens: [{ nome: 'Ração cães filhotes 3kg', quantidade: 1, unitarioCentavos: 5990 }] },
  // Fora do dia: madrugada das 2h de 25/12 ainda é dia 24 da loja; antigo do turno (22/12) também fora
  entrega('m1', 1000, 'pix', '2026-12-25T04:30:00.000Z', '2026-12-25T05:00:00.000Z'),
  entrega('a1', 8000, 'pix', '2026-12-22T15:00:00.000Z', '2026-12-22T15:30:00.000Z'),
  { id: 'c1', status: 'cancelado', totalCentavos: 5000, criadoEm: '2026-12-25T16:00:00.000Z', canceladoEm: '2026-12-25T16:05:00.000Z' },
  { id: 'e1', status: 'entrega', totalCentavos: 9999, criadoEm: '2026-12-25T23:00:00.000Z' }
];
const r = resumoIndicadoresPedidos(pedidos, ini, fim);
conferir('vendas hoje: 6 pedidos, R$ 644,30 (igual ao painel, turno aberto desde 20/12)',
  r.pedidos === 6 && r.faturamento === 64430, JSON.stringify(r));
conferir('ticket médio R$ 107,38', r.ticket === 10738, String(r.ticket));
conferir('entregas 5 x retiradas 1', r.entregas === 5 && r.retiradas === 1);
conferir('mix: Pix R$ 519,50 · Cartão R$ 64,90 · Dinheiro R$ 59,90',
  r.pagamentos.pix === 51950 && r.pagamentos.cartao === 6490 && r.pagamentos.dinheiro === 5990, JSON.stringify(r.pagamentos));
conferir('tempo médio das entregas calculado (42+20+19+17+64)/5 = 32 min', r.tempoMedioMin === 32 && r.tempoQtd === 5, String(r.tempoMedioMin));
conferir('cancelado de hoje conta, em andamento não entra', r.cancelados === 1 && r.faturamento === 64430);
conferir('mais vendidos do dia (6 un. da ração)', r.topProdutos[0] && r.topProdutos[0].qtd === 6);
conferir('madrugada das 2h fora do dia 25, dentro do dia 24',
  resumoIndicadoresPedidos(pedidos, ini - 86400000, ini).faturamento === 1000);
// Regra única: consumo/vale/taxa fora do faturamento, pedido só-consumo não conta
const r2 = resumoIndicadoresPedidos([
  { id: 'x1', status: 'concluido', tipoEntrega: 'retirada', totalCentavos: 10000, taxaServicoCentavos: 1000,
    pagamentos: [{ forma: 'dinheiro', valorCentavos: 10000 }], entregueEm: '2026-12-25T15:00:00.000Z', itens: [] },
  { id: 'x2', status: 'concluido', tipoEntrega: 'retirada', totalCentavos: 3000,
    pagamentos: [{ forma: 'consumo', valorCentavos: 3000 }], entregueEm: '2026-12-25T15:00:00.000Z', itens: [] }
], ini, fim);
conferir('taxa de serviço e consumo fora do faturamento (R$ 90,00, 1 pedido)',
  r2.faturamento === 9000 && r2.pedidos === 1 && r2.taxaServico === 1000 && r2.consumo === 3000, JSON.stringify(r2));

// Telas/servidor (asserções no código, mesmo padrão dos testes anteriores)
const ind = ler('js/indicadores.js'), worker = ler('worker/index.js'), sw = ler('sw.js');
conferir('servidor: vendas dos pedidos do período, fechamento só p/ saldo/quebra/lista',
  worker.includes('resumoIndicadoresPedidos(pedidosPeriodo, desde, fim)') && worker.includes("consultarEntre(base, 'pedidos', 'entregueEm', new Date(antes), new Date(fim)"));
conferir('cliente manda fim do período (dia vira às 5h)', ind.includes('fimMs: p.fim') && ind.includes('fim: hoje + DIA'));
conferir('critério rotulado na tela, igual ao painel', ind.includes('dia da loja vira às 5h, igual ao painel'));
conferir('saldo operacional com conta aberta ou — explicado, sem R$ 0,00 mudo',
  ind.includes('SALDO OPERACIONAL (CAIXAS FECHADOS NO PERÍODO)') && ind.includes('Não é zero — é falta de fechamento'));
conferir('gaveta sem fechamento vira — explicado', ind.includes('Nenhum caixa fechou') && ind.includes('para conferir a gaveta'));
conferir('venda com caixa aberto antigo não é estado vazio', ind.includes('!n(a.pedidos) && !turnos && !n(a.caixasAbertos)'));
conferir('sw.js na v297', sw.includes("delivery-pro-v306"));

console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
