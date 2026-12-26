// v307: Pedidos/Vendas (7 dias) do Master não carregavam em nenhuma loja.
// Causa: runAggregationQuery (count + sum totalCentavos, desigualdade em
// criadoEm) exige índice composto criadoEm+totalCentavos, que não existe no
// banco — FAILED_PRECONDITION em toda loja, enquanto último pedido/caixa
// (runQuery de campo único) abriam. Correção: mesma consulta de campo único
// do painel (entregueEm >=, índice automático), soma no servidor com o
// critério do painel (concluído, dia da loja virando às 5h, cancelado fora)
// e falha nomeada na tela. Índice registrado em firestore.indexes.json.
// node testes/master-7dias-v307/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const master = ler('js/master.js'), worker = ler('worker/index.js'), sw = ler('sw.js');
const indexes = JSON.parse(ler('firestore.indexes.json'));
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v307', sw.includes("const CACHE_NAME = 'delivery-pro-v315';"));
function pegar(src, nome) { const i = src.indexOf(nome); let j = src.indexOf(') {', i) + 2, n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }
const linha = (src, trecho) => src.split('\n').find(l => l.includes(trecho)) || '';

// Ajudantes reais do servidor, extraídos do código
const ctx = new Function([
  linha(worker, 'const msDe ='),
  pegar(worker, 'function instanteNoFuso'),
  pegar(worker, 'function diaDaLoja'),
  linha(worker, 'const VIRADA_DIA_TRABALHO_MS'),
  linha(worker, 'const diaTrabalho ='),
  pegar(worker, 'function inicioJanela7Dias'),
  pegar(worker, 'function resumo7DiasMaster'),
  pegar(worker, 'function motivoFalhaBanco'),
  'return { inicioJanela7Dias, resumo7DiasMaster, motivoFalhaBanco };'
].join('\n'))();
const { inicioJanela7Dias, resumo7DiasMaster, motivoFalhaBanco } = ctx;
const loja = { fusoHorario: 'America/Sao_Paulo' };
// 25/12/2026 21:00 em São Paulo
const agora = Date.parse('2026-12-26T00:00:00Z');
conf('janela abre 19/12 as 5h da loja', inicioJanela7Dias(loja, agora) === Date.parse('2026-12-19T08:00:00Z'));
// De madrugada (26/12 02:00 SP) o dia da loja ainda é 25/12: mesma janela
conf('madrugada nao vira a janela', inicioJanela7Dias(loja, Date.parse('2026-12-26T05:00:00Z')) === Date.parse('2026-12-19T08:00:00Z'));

// Cenário ao vivo da fofurinhas: 8 concluídos hoje somando R$ 2.640,00
const hoje = '2026-12-25T20:00:00Z';
const oito = [16840, 182730, 6490, 10000, 12000, 15000, 9000, 11940]
  .map((v, i) => ({ id: 'p' + i, status: 'concluido', totalCentavos: v, entregueEm: hoje }));
conf('oito somam 264000', oito.reduce((a, p) => a + p.totalCentavos, 0) === 264000);
const r1 = resumo7DiasMaster(oito, loja, agora);
conf('fofurinhas 8 pedidos', r1.pedidos === 8);
conf('fofurinhas R$ 2.640,00', r1.totalCentavos === 264000);

// Cancelado/ocorrência/em andamento nunca contam como venda
const r2 = resumo7DiasMaster([...oito,
  { id: 'c1', status: 'cancelado', totalCentavos: 99900, entregueEm: hoje },
  { id: 'o1', status: 'ocorrencia', totalCentavos: 5000, entregueEm: hoje },
  { id: 'n1', status: 'novo', totalCentavos: 7000, criadoEm: hoje },
  { id: 'e1', status: 'entrega', totalCentavos: 8000, criadoEm: hoje }
], loja, agora);
conf('cancelado e cia fora', r2.pedidos === 8 && r2.totalCentavos === 264000);

// Borda da janela: 19/12 04:59 SP fora, 19/12 05:00 SP dentro
const r3 = resumo7DiasMaster([
  { id: 'a', status: 'concluido', totalCentavos: 1000, entregueEm: '2026-12-19T07:59:00Z' },
  { id: 'b', status: 'concluido', totalCentavos: 2000, entregueEm: '2026-12-19T08:00:00Z' }
], loja, agora);
conf('borda das 5h', r3.pedidos === 1 && r3.totalCentavos === 2000);

// Mesmo pedido vindo das duas buscas (carimbo + texto ISO) conta uma vez só;
// entregueEm em texto ISO (baixa offline) conta igual ao carimbo
const r4 = resumo7DiasMaster([
  { id: 'x', status: 'concluido', totalCentavos: 3000, entregueEm: hoje },
  { id: 'x', status: 'concluido', totalCentavos: 3000, entregueEm: hoje },
  { id: 'y', status: 'concluido', totalCentavos: 4000, entregueEm: '2026-12-24T15:00:00.000Z' }
], loja, agora);
conf('sem contar duas vezes', r4.pedidos === 2 && r4.totalCentavos === 7000);

// Loja vazia: zero real, sem inventar
const r5 = resumo7DiasMaster([], loja, agora);
conf('loja vazia zero', r5.pedidos === 0 && r5.totalCentavos === 0);

// Motivo da falha nomeado em linguagem simples
conf('motivo indice', motivoFalhaBanco(new Error('Firestore agg: 400 FAILED_PRECONDITION: The query requires an index')) === 'falta um índice no banco de dados');
conf('motivo permissao', motivoFalhaBanco(new Error('Firestore query: 403 PERMISSION_DENIED')).includes('permissão'));
conf('motivo codigo', motivoFalhaBanco(new Error('Firestore query: 500 boom')).includes('500'));

// Consulta nova: campo único entregueEm (índice automático), sem agregação
const trechoResumo = worker.slice(worker.indexOf('async resumoPedidos'), worker.indexOf('async somarPagoMotoboy'));
conf('sem runAggregationQuery no resumo', !trechoResumo.includes('runAggregationQuery'));
conf('runQuery entregueEm carimbo e texto', trechoResumo.includes('timestampValue') && trechoResumo.includes('stringValue') && trechoResumo.includes("fieldPath: 'entregueEm'"));
conf('select so campos do resumo', trechoResumo.includes("'status', 'totalCentavos', 'entregueEm'"));
conf('servidor devolve falha nomeada', worker.includes('falhasDetalhe') && worker.includes('motivoFalhaBanco(res.reason)'));
// Índice da agregação antiga registrado para o dono publicar se quiser
conf('indice criadoEm+totalCentavos registrado', indexes.indexes.some(i => i.collectionGroup === 'pedidos'
  && i.fields.map(f => f.fieldPath).join('+') === 'criadoEm+totalCentavos'));

// Tela: erro nomeado por parte e leitura parcial marcada
const DIA = 24 * 60 * 60 * 1000;
const stubs = `
const formatarCentavos = (c) => 'R$ ' + ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
const diasDesde = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / ${DIA}) : null);
`;
const valores = new Function(stubs + pegar(master, 'function valoresIndicadores') + '\nreturn valoresIndicadores;')();
const falhaPedidos = valores({ pedidos7d: null, total7dCentavos: null, ultimoPedido: hoje, caixa: null,
  falhas: ['pedidos'], falhasDetalhe: [{ parte: 'pedidos', motivo: 'falta um índice no banco de dados' }] }, 'ok');
conf('tela nomeia a parte e o motivo', falhaPedidos.erroTexto === 'Pedidos e vendas (7 dias): falta um índice no banco de dados.' && falhaPedidos.ultimo !== '—');
const parcial = valores({ pedidos7d: 8, total7dCentavos: 264000, ultimoPedido: hoje, caixa: null, parcial: true }, 'ok');
conf('parcial marcado com +', parcial.pedidos === '8+' && parcial.vendas.endsWith('+') && parcial.erroTexto.includes('parcial'));
const boa = valores({ pedidos7d: 8, total7dCentavos: 264000, ultimoPedido: hoje, caixa: { em: hoje, aberto: true } }, 'ok');
conf('boa sem aviso', boa.pedidos === '8' && !boa.erro && boa.erroTexto === '');

console.log(`master-7dias-v307: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
