import { readFileSync } from 'node:fs';
const ler = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const worker = ler('worker/index.js'), repasse = ler('js/repasse.js'),
  admin = ler('js/pdv-admin.js'), ind = ler('js/indicadores.js'), sw = ler('sw.js');
let ok = 0, falhas = 0; const conf = (n, c) => { c ? ok++ : (falhas++, console.log('FALHOU:', n)); };

// Extrai o resumoEntregasHoje do worker e roda com as dependências reais de dia (fuso SP, virada 5h)
const ini = worker.indexOf('function resumoEntregasHoje');
const fim = worker.indexOf('\n}\n', ini) + 3;
conf('helper existe no worker', ini > 0 && fim > ini);
const diaDaLoja = (loja, data = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(data);
const diaTrabalho = (loja, ms) => diaDaLoja(loja, new Date((Number(ms) || 0) - 5 * 60 * 60 * 1000));
const calcularRepasse = (rep, p) => Number(p.freteCentavos) || 0; // padrão: taxa de entrega
const resumoEntregasHoje = new Function('diaTrabalho', 'calcularRepasse',
  worker.slice(ini, fim) + '\nreturn resumoEntregasHoje;')(diaTrabalho, calcularRepasse);

// Cenário real da fofurinhas (25/12/2026): #1 do motoboy da loja, #2–#4 do entregador do app,
// #5 em rota, uma entrega de ontem e uma retirada sem motoboy.
const pedidos = [
  { id: '1', status: 'concluido', motoboyId: 'rodrigo', entregueEm: '2026-12-25T14:42:00.000Z', totalCentavos: 32480, repasseMotoboyCentavos: 500 },
  { id: '2', status: 'concluido', motoboyId: 'frota1', entregueEm: '2026-12-25T15:20:00.000Z', totalCentavos: 6490, repasseMotoboyCentavos: 500 },
  { id: '3', status: 'concluido', motoboyId: 'frota1', entregueEm: '2026-12-25T15:29:00.000Z', totalCentavos: 6490, repasseMotoboyCentavos: null, freteCentavos: 500 },
  { id: '4', status: 'concluido', motoboyId: 'frota1', entregueEm: '2026-12-25T15:57:00.000Z', totalCentavos: 6490, repasseMotoboyCentavos: 500 },
  { id: '5', status: 'entrega', motoboyId: 'frota1', totalCentavos: 6490, repasseMotoboyCentavos: 500 },
  { id: '6', status: 'concluido', motoboyId: 'rodrigo', entregueEm: '2026-12-24T15:00:00.000Z', totalCentavos: 6490, repasseMotoboyCentavos: 500 },
  { id: '7', status: 'concluido', motoboyId: null, entregueEm: '2026-12-25T16:00:00.000Z', totalCentavos: 5990 }
];
const r = resumoEntregasHoje(pedidos, {}, '2026-12-25', new Set(['rodrigo']));
conf('topo conta todas as entregas de hoje', r.entregas === 4);
conf('vendido hoje fecha com o painel', r.vendidoCentavos === 51950);
conf('ganho hoje 4 x R$ 5', r.ganhoCentavos === 2000);
conf('fora do acerto separado', r.foraDoAcerto.entregas === 3 && r.foraDoAcerto.vendidoCentavos === 19470 && r.foraDoAcerto.ganhoCentavos === 1500);
conf('por entregador do app', r.foraDoAcerto.porEntregador.length === 1 && r.foraDoAcerto.porEntregador[0].entregas === 3 && r.foraDoAcerto.porEntregador[0].nome === 'Entregador (app)');
// Entrega de madrugada (2h) conta no dia de trabalho anterior
const madruga = resumoEntregasHoje(
  [{ id: '8', status: 'concluido', motoboyId: 'rodrigo', entregueEm: '2026-12-26T05:00:00.000Z', totalCentavos: 6490, repasseMotoboyCentavos: 500 }],
  {}, '2026-12-25', new Set(['rodrigo']));
conf('madrugada conta no dia anterior', madruga.entregas === 1);

// Servidor devolve totaisHoje no listar; telas usam o mesmo critério
conf('listar devolve totaisHoje', worker.includes('totaisHoje') && worker.includes("consultarMaiorIgual(`lojas/${lojaId}`, 'pedidos', 'entregueEm'"));
conf('topo usa totaisHoje', repasse.includes('d.totaisHoje') && repasse.includes('fora do acerto da loja'));
conf('cartão rotula sem acerto x hoje', repasse.includes('entrega(s) sem acerto') && repasse.includes('📅 Hoje:'));
conf('relatório bloco C inclui app', admin.includes('motosFora') && admin.includes('(app, fora do acerto)') && admin.includes('<th>Entregas hoje</th>'));
// Textos menores
conf('divergência logo abaixo', ind.includes('está logo abaixo') && !ind.includes('está logo acima'));
conf('central sem garçom no varejo', ind.includes('ehVarejo(AppState.lojaDados)') && ind.includes('valores da equipe guardados'));
conf('sw v294', sw.includes("const CACHE_NAME = 'delivery-pro-v297';"));
console.log(`acerto-resumo-v294: ${ok} ok, ${falhas} falhas`); process.exit(falhas ? 1 : 0);
