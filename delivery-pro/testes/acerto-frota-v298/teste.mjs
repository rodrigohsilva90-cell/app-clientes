import { readFileSync } from 'node:fs';
const ler = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const worker = ler('worker/index.js'), repasse = ler('js/repasse.js'), moto = ler('js/motoboy.js'), sw = ler('sw.js');
let ok = 0, falhas = 0; const conf = (n, c) => { c ? ok++ : (falhas++, console.log('FALHOU:', n)); };

// Extrai o pendentesFrota real do worker
const ini = worker.indexOf('function pendentesFrota');
const fim = worker.indexOf('\n}\n', ini) + 3;
conf('helper existe', ini > 0 && fim > ini);
const iniParc = worker.indexOf('function parcelasComMotoboy');
const fimParc = worker.indexOf('\n}\n', iniParc) + 3;
const pendentesFrota = new Function("const FORMAS_MAQUININHA = new Set(['cartao','cartao_entrega','debito','credito']);\n" + worker.slice(iniParc, fimParc) + worker.slice(ini, fim) + '\nreturn pendentesFrota;')();

// Cenário real #7: dono (Master) entregou R$ 168,40 em dinheiro; frota entregou dinheiro e cartão;
// pedido já acertado e Pix aprovado não pendem.
const conhecidos = new Set(['master', 'rodrigo', 'clea']);
const pedidos = [
  { id: '7', numeroPedido: 7, status: 'concluido', motoboyId: 'master', motoboyNome: 'Master', formaPagamento: 'dinheiro', totalCentavos: 16840, entregueEm: '2026-12-25T22:54:00.000Z' },
  { id: '8', numeroPedido: 8, status: 'concluido', motoboyId: 'frota1', formaPagamento: 'dinheiro', totalCentavos: 6490 },
  { id: '9', numeroPedido: 9, status: 'concluido', motoboyId: 'frota1', formaPagamento: 'cartao_entrega', totalCentavos: 6490 },
  { id: '10', status: 'concluido', motoboyId: 'frota1', formaPagamento: 'dinheiro', totalCentavos: 5000, acertoId: 'a_x' },
  { id: '11', status: 'concluido', motoboyId: 'frota1', formaPagamento: 'pix', pagamentoStatus: 'aprovado', totalCentavos: 5000 },
  { id: '12', status: 'entrega', motoboyId: 'frota1', formaPagamento: 'dinheiro', totalCentavos: 5000 }
];
const pend = pendentesFrota(pedidos, conhecidos);
conf('dono nao e frota (entra no acerto da loja)', !pend.some(f => f.uid === 'master'));
conf('frota pendente visivel', pend.length === 1 && pend[0].entregas === 2);
conf('dinheiro e cartao separados', pend[0].dinheiroCentavos === 6490 && pend[0].cartaoCentavos === 6490 && pend[0].totalCentavos === 12980);
conf('ja acertado e pix aprovado fora', !pend[0].pedidos.some(x => x.id === '10' || x.id === '11'));
conf('em rota ainda nao pende', !pend[0].pedidos.some(x => x.id === '12'));
// Retroativo: entrega antiga sem acerto aparece igual (sem filtro de data)
const antigo = pendentesFrota([{ id: '1', status: 'concluido', motoboyId: 'frota9', formaPagamento: 'dinheiro', totalCentavos: 16840, entregueEm: '2026-11-01T15:00:00.000Z' }], conhecidos);
conf('retroativo aparece pendente', antigo.length === 1 && antigo[0].dinheiroCentavos === 16840);
// Depois da baixa (acertoId gravado) some: segunda baixa nao credita de novo
const baixado = pendentesFrota(pedidos.map(p => p.motoboyId === 'frota1' ? { ...p, acertoId: 'frota_x' } : p), conhecidos);
conf('apos baixa nao pende de novo', baixado.length === 0);

// Servidor: dono no acerto, baixa credita gaveta, listar devolve pendentes
conf('dono incluido na equipe do acerto', worker.includes("m.papel === 'dono' ? 'dono' : 'equipe'") && !worker.includes("m.papel !== 'dono'"));
conf('baixaFrota credita entrada_motoboy', worker.includes("corpo.acao === 'baixaFrota'") && worker.includes("tipo: 'entrada_motoboy'") && worker.includes('gravarJuntos(escritas)'));
conf('listar devolve pendentesFrota', worker.includes('pendentesFrota: frota'));
conf('tela mostra pendente e baixa', repasse.includes('data-baixa-frota') && repasse.includes('Recebi o dinheiro — dar baixa'));
conf('dinheiro na rua inclui frota', repasse.includes('frotaRua'));
// Botao do motoboy faz acerto de verdade; distancia unica pelas ruas
conf('acertado encerra turno de verdade', moto.includes("chamarTurno('encerrar'") && moto.includes('Encerrar turno e acertar no caixa'));
conf('distancia pelas ruas igual ao mapa', moto.includes('navFalta') && moto.includes('pelas ruas'));
conf('sw v298', sw.includes("const CACHE_NAME = 'delivery-pro-v307';"));
console.log(`acerto-frota-v298: ${ok} ok, ${falhas} falhas`); process.exit(falhas ? 1 : 0);
