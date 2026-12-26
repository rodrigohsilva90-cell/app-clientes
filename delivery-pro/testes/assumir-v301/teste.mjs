// v301: Assumir/Rota — pino colado, valor alto, troco antes, troco do caixa p/ dono, chegada. node testes/assumir-v301/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const mot = ler('js/motoboy.js'), worker = ler('worker/index.js'), sw = ler('sw.js'), css = ler('css/styles.css');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v301', sw.includes("const CACHE_NAME = 'delivery-pro-v316';"));
conf('pino colado <100m', mot.includes('pinoColadoNaLoja') && mot.includes('d < 100'));
conf('alerta pino colado cartao', mot.includes('⚠️ Pino colado na loja — confira o endereço'));
conf('distancia ruas+tempo cartao', mot.includes('distanciaRuasGuardada') && mot.includes('pelas ruas') && mot.includes('tempoEstimadoMin'));
conf('valor alto selo+aviso', mot.includes('Valor alto em dinheiro') && mot.includes('30000') && mot.includes('prefira Pix ou maquininha'));
conf('valor alto confirma antes', mot.includes('valorAltoDinheiro(pedAceite)'));
conf('troco destaque antes', mot.includes('Você precisa levar') && mot.includes('de troco</strong>'));
conf('itens endereco espera selo', mot.includes('resumoItens') && mot.includes('Cliente fiel') && mot.includes('Cliente novo') && mot.includes('Pedido esperando há'));
conf('troco caixa dono/frota lista', worker.includes('Dono (entregando)') && worker.includes('Entregador (app)') && worker.includes('soEspelhoTroco'));
conf('enviarTroco dono/frota', worker.includes('lerEntregadorOuEquipe(fs, lojaId, uid)') && worker.includes("'motoboyId', uid"));
conf('espelho cria se nao existe', worker.includes('criarSeNaoExiste(`lojas/${lojaId}/entregadores/${uid}`'));
conf('trava libera pelo extrato', mot.includes('ultimoFundoExtrato') && mot.includes('15000'));
conf('botao troco dois toques sem confirm', mot.includes('Toque de novo para confirmar') && !mot.includes('Confirma que está levando'));
conf('botao troco grande', css.includes('.mb-troco-proprio-btn { min-height: 52px'));
conf('chegada so pino confiavel', mot.includes('pinoConfiavel(p) && !aindaNaLoja(p)'));
conf('distancia tempo fora mapa cheio', mot.includes('textoMinutos(p.id)') && mot.includes('mb-distancia'));

// roda os ajudantes puros com o cenário do #8
function pegar(src, nome) { const i = src.indexOf(nome); let j = src.indexOf('{', i), n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }
const trecho = mot.slice(mot.indexOf('const limiteValorAltoCentavos'), mot.indexOf('// Motoboy que passou'));
const api = new Function('AppState', 'pago', 'calcularDistanciaMetros',
  trecho + '\nreturn { valorAltoDinheiro, pinoColadoNaLoja, pinoConfiavel, resumoItens, tempoEstimadoMin };')(
  { lojaDados: { localizacao: { lat: -23.5, lng: -46.6 } } },
  (p) => p.pagamentoStatus === 'aprovado',
  (a, b, c, d) => Math.hypot((c - a) * 111000, (d - b) * 102000));
const p8 = { formaPagamento: 'dinheiro', totalCentavos: 182730, destinoCoords: { lat: -23.500005, lng: -46.600005 },
  itens: [{ quantidade: 2, nome: 'Ração 15kg', pesoGramas: 15000 }, { quantidade: 1, nome: 'Sachê' }] };
conf('#8 valor alto', api.valorAltoDinheiro(p8) === true);
conf('#8 pino colado nao confiavel', api.pinoColadoNaLoja(p8) === true && api.pinoConfiavel(p8) === false);
conf('pedido normal nao alto', api.valorAltoDinheiro({ formaPagamento: 'dinheiro', totalCentavos: 2000 }) === false);
conf('pix alto nao alerta dinheiro', api.valorAltoDinheiro({ formaPagamento: 'pix', totalCentavos: 182730 }) === false);
const ri = api.resumoItens(p8);
conf('itens qtd e peso', ri.qtd === 3 && ri.pesoG === 30000);
conf('tempo estimado 2,4km ~6min', api.tempoEstimadoMin(2400) === 6);
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
