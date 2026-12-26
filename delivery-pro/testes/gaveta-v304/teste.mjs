// v304: linha "Acerto de motoboy R$ 2.060,60" agrupava acertos de hoje (R$ 1.995,70) +
// acerto antigo do turno (R$ 64,90) sem nomear; sobra sem linha própria (25/12/2026).
// Cada linha expansível com lançamentos (data/hora, quem, origem); total = soma dos lançamentos.
// node testes/gaveta-v304/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const worker = ler('worker/index.js'), ind = ler('js/indicadores.js'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v304', sw.includes("const CACHE_NAME = 'delivery-pro-v307';"));
function pegar(src, nome) { const i = src.indexOf(nome); let j = src.indexOf(') {', i) + 2, n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }
const montar = new Function(pegar(worker, 'function montarContaGaveta') + '\nreturn montarContaGaveta;')();
const ajuda = {
  validos: [{ numeroPedido: 6, status: 'concluido', totalCentavos: 22960, criadoEm: '2026-12-25T15:00:00-03:00', clienteNome: 'Balcão' }],
  nomeDe: (p) => String(p.numeroPedido),
  partesDinheiro: (p) => p.totalCentavos,
  jaContadoDinheiro: () => 0,
  comMotoboy: () => false,
  aReceber: () => false
};
// Cenário real: turno aberto desde 20/12, fundo R$ 0, vendas dinheiro R$ 229,60,
// acerto antigo R$ 64,90 (sem descrição/origem) + #7 R$ 168,40 + #8 R$ 1.827,30,
// troco que voltou R$ 35,10 e troco que saiu R$ 35,10 => gaveta R$ 2.290,20
const tu = {
  fundoTrocoCentavos: 0, abertoEm: '2026-12-20T17:41:00-03:00', operadorNome: 'Master', numeroTurno: 1,
  movimentos: [
    { tipo: 'entrada_motoboy', valorCentavos: 6490, em: '2026-12-23T19:10:00-03:00' },
    { tipo: 'entrada_motoboy', valorCentavos: 16840, em: '2026-12-25T20:03:00-03:00', descricao: 'Acerto Master: dinheiro dos clientes (5 entregas)', motoboyNome: 'Master', acertoId: 'a_7' },
    { tipo: 'entrada_motoboy', valorCentavos: 182730, em: '2026-12-25T20:37:00-03:00', descricao: 'Acerto Master: dinheiro dos clientes (1 entrega)', motoboyNome: 'Master', acertoId: 'a_8' },
    { tipo: 'troco_motoboy_volta', valorCentavos: 3510, em: '2026-12-25T20:03:00-03:00', descricao: 'Troco devolvido por Master', motoboyNome: 'Master' },
    { tipo: 'troco_motoboy', valorCentavos: 3510, em: '2026-12-25T18:00:00-03:00', descricao: 'Troco ao motoboy Master', motoboyNome: 'Master', status: 'devolvido' }
  ]
};
const conta = montar(ajuda.validos, [], tu, ajuda);
const linhaAcerto = conta.linhas.find(l => l.chave === 'acertoMotoboy');
conf('acerto total 2.060,60', linhaAcerto.totalCentavos === 206060);
conf('acerto abre 3 lancamentos', linhaAcerto.lancamentos.length === 3);
conf('soma lancamentos = total da linha', linhaAcerto.lancamentos.reduce((a, l) => a + l.valorCentavos, 0) === linhaAcerto.totalCentavos);
conf('64,90 antigo identificado com data', linhaAcerto.lancamentos[0].valorCentavos === 6490 && linhaAcerto.lancamentos[0].emMs === Date.parse('2026-12-23T19:10:00-03:00'));
conf('sem origem rotulado', /sem origem registrada/.test(linhaAcerto.lancamentos[0].descricao) && linhaAcerto.lancamentos[0].semOrigem === true);
conf('acertos de hoje nomeados com quem/origem', linhaAcerto.lancamentos[1].quem === 'Master' && /acerto a_7/.test(linhaAcerto.lancamentos[1].origem)
  && linhaAcerto.lancamentos[2].valorCentavos === 182730);
conf('toda linha soma os lancamentos', conta.linhas.every(l => l.lancamentos.reduce((a, x) => a + x.valorCentavos, 0) === l.totalCentavos));
conf('saldo fecha 2.290,20', conta.saldoCentavos === 229020);
conf('fundo zerado com lancamento de abertura', conta.linhas[0].chave === 'fundo' && conta.linhas[0].totalCentavos === 0 && conta.linhas[0].lancamentos[0].emMs > 0);
conf('sem sobra inventada', !conta.linhas.some(l => l.chave === 'sobra') && conta.sobraCentavos === 0);

// Sobra na abertura ganha linha própria; fundo base separado
const contaSobra = montar([], [], {
  fundoTrocoCentavos: 15000, abertoEm: '2026-12-25T08:00:00-03:00', operadorNome: 'Ana', numeroTurno: 2,
  divergenciaPassagem: { esperadoCentavos: 10000, informadoCentavos: 15000, motivoTexto: 'Retirada ficou na gaveta', em: '2026-12-25T08:05:00-03:00', porNome: 'Ana' },
  movimentos: [{ tipo: 'suprimento', valorCentavos: 2000, em: '2026-12-25T09:00:00-03:00', descricao: 'Sobra colocada na gaveta', porNome: 'Ana' },
    { tipo: 'suprimento', valorCentavos: 3000, em: '2026-12-25T10:00:00-03:00', descricao: 'Reforço de troco', porNome: 'Ana' }]
}, { ...ajuda, validos: [] });
conf('sobra linha propria 50,00', contaSobra.linhas.find(l => l.chave === 'sobra')?.totalCentavos === 5000);
conf('fundo base 100,00', contaSobra.linhas.find(l => l.chave === 'fundo')?.totalCentavos === 10000);
conf('sobra colocada separada do suprimento', contaSobra.sobraColocadaCentavos === 2000 && contaSobra.suprimentoCentavos === 3000);
conf('saldo com sobra fecha', contaSobra.saldoCentavos === 20000);

// Dinheiro das vendas: descontos nomeados somam o balcão
const pedidos = [
  { numeroPedido: 10, status: 'concluido', totalCentavos: 10000, criadoEm: '2026-12-25T12:00:00-03:00' },
  { numeroPedido: 11, status: 'entrega', totalCentavos: 4000, motoboyId: 'm1', formaPagamento: 'dinheiro', criadoEm: '2026-12-25T12:30:00-03:00' }
];
const contaVendas = montar(pedidos, [], { fundoTrocoCentavos: 0, movimentos: [] }, {
  validos: pedidos, nomeDe: ajuda.nomeDe, partesDinheiro: (p) => p.totalCentavos, jaContadoDinheiro: () => 0,
  comMotoboy: (p) => Boolean(p.motoboyId), aReceber: () => false
});
const linhaVendas = contaVendas.linhas.find(l => l.chave === 'dinheiroVendas');
conf('vendas balcao 100,00 com desconto nomeado', linhaVendas.totalCentavos === 10000
  && linhaVendas.lancamentos.some(l => l.valorCentavos === -4000 && /ainda com o motoboy/.test(l.descricao)));

// Tela: linha expansível com lançamentos, data, quem e origem
const fmt = (c) => 'R$ ' + (Number(c || 0) / 100).toFixed(2).replace('.', ',');
const esc = (t) => String(t ?? '');
const quando = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
const htmlLinha = new Function('formatarCentavos', 'esc', 'quando', pegar(ind, 'function htmlLinhaConta') + '\nreturn htmlLinhaConta;')(fmt, esc, quando);
const html = htmlLinha(linhaAcerto, false);
conf('html expansivel details', html.includes('<details') && html.includes('ver 3 lançamentos'));
conf('html mostra 64,90 sem origem', html.includes('R$ 64,90') && html.includes('sem origem registrada'));
conf('html mostra quem e origem', html.includes('Master') && html.includes('acerto a_8'));
conf('central usa linhas do servidor', ind.includes('conta.linhas.map(l => htmlLinhaConta(l, oculto))'));
conf('servidor manda linhas', worker.includes('linhas: contaGaveta.linhas'));
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
