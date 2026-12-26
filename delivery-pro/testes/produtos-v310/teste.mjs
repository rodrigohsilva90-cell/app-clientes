// v310: chave Básico/Completo, preço na lista, estoque visível, filtros,
// duplicar no cartão, exemplos do ramo e ajuste de preço em massa.
// node testes/produtos-v310/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const frete = ler('js/frete.js'), gestao = ler('js/gestao-cardapio.js'), css = ler('css/styles.css'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v310', sw.includes("const CACHE_NAME = 'delivery-pro-v326';"));
function pegar(src, nome) { const i = src.indexOf(nome); let j = src.indexOf(') {', i) + 2, n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }
// Extrai o bloco de helpers v310 inteiro (depende de usaGrade/totalGrade etc.)
const ini = frete.indexOf('export const LIMITE_ESTOQUE_BAIXO_PADRAO');
const fim = frete.indexOf('export const esgotadoAgora');
const helpers = frete.slice(ini, fim).replace(/export /g, '');
const api = new Function(`
  const usaGrade = (p) => Boolean(p && p.controlarGrade && p.estoqueGrade);
  const totalGrade = (p) => Object.values(p.estoqueGrade || {}).reduce((a, n) => a + Math.max(0, Number(n) || 0), 0);
  const estoqueAtual = (p) => Number(p.estoque) || 0;
  const produtoPausado = (p) => Boolean(p && p.pausado);
  const ehVarejo = (l) => Boolean(l && l.layoutVitrine === 'varejo');
  const usaSeparacao = (l) => ehVarejo(l) || ['petshop','mercadinho','farmacia','roupas','calcados','adega'].includes(String((l && l.ramo) || '').toLowerCase());
  ${helpers}
  return { seloEstoqueProduto, estoqueBaixoProduto, passaFiltroProduto, ocultosAtivosProduto, exemplosDoRamo, previaAjustePrecos, aplicarAjustePrecos, LIMITE_ESTOQUE_BAIXO_PADRAO };
`)();

// --- Estoque visível ---
conf('padrao baixo 5', api.LIMITE_ESTOQUE_BAIXO_PADRAO === 5);
conf('restam 2', api.seloEstoqueProduto({ controlarEstoque: true, estoque: 2 }, {}).texto === '⚠️ restam 2');
conf('resta 1', api.seloEstoqueProduto({ controlarEstoque: true, estoque: 1 }, {}).texto === '⚠️ resta 1');
conf('esgotado', api.seloEstoqueProduto({ controlarEstoque: true, estoque: 0 }, {}).tipo === 'esgotado');
conf('ok mostra qtd', api.seloEstoqueProduto({ controlarEstoque: true, estoque: 10 }, {}).texto === '📦 10 em estoque');
conf('sem controle sem selo', api.seloEstoqueProduto({ nome: 'x' }, {}) === null);
conf('limite configuravel', api.seloEstoqueProduto({ controlarEstoque: true, estoque: 8 }, {}, 10).tipo === 'baixo'
  && api.seloEstoqueProduto({ controlarEstoque: true, estoque: 8 }, {}, 5).tipo === 'ok');
conf('grade soma', api.seloEstoqueProduto({ controlarGrade: true, estoqueGrade: { 'P|': 2, 'M|': 1 } }, {}).qtd === 3);

// --- Filtros ---
conf('filtro pausados', api.passaFiltroProduto({ pausado: true }, 'pausados', {}) && !api.passaFiltroProduto({}, 'pausados', {}));
conf('filtro sem foto', api.passaFiltroProduto({ nome: 'x' }, 'sem-foto', {}) && !api.passaFiltroProduto({ imagemUrl: 'https://a/b.jpg' }, 'sem-foto', {}));
conf('filtro estoque', api.passaFiltroProduto({ controlarEstoque: true, estoque: 0 }, 'estoque', {})
  && !api.passaFiltroProduto({ controlarEstoque: true, estoque: 20 }, 'estoque', {}));

// --- Ocultos ativos no Básico ---
const ocultos = api.ocultosAtivosProduto({ oferta: { precoCentavos: 900 }, precoAtacadoCentavos: 800, codigoBarras: '789', grupos: [{ tipo: 'tamanho', opcoes: [] }, { titulo: 'Sabores', opcoes: [] }] }, 500);
conf('ocultos lista oferta/atacado/custo/tamanhos/opcoes (codigo aparece no basico desde a v311)',
  ['oferta do dia ligada', 'preço de atacado', 'custo anotado', 'tamanhos com preço', '1 grupo de opções'].every(x => ocultos.includes(x)));
conf('sem ocultos produto simples', api.ocultosAtivosProduto({ nome: 'Ração', precoCentavos: 1000 }, 0).length === 0);

// --- Exemplos do ramo ---
conf('petshop nao sugere pizza', /Ração/.test(api.exemplosDoRamo({ ramo: 'petshop' }).nome) && !/pizza/i.test(JSON.stringify(api.exemplosDoRamo({ ramo: 'petshop' }))));
conf('pizzaria sugere pizza', /Pizza/.test(api.exemplosDoRamo({ ramo: 'pizzaria' }).nome));
conf('calcados tamanhos numeracao', /38/.test(api.exemplosDoRamo({ ramo: 'calcados' }).tamanhos));

// --- Ajuste em massa ---
const itens = [
  { id: 'a', nome: 'Ração 15kg', precoCentavos: 2490, oferta: { precoCentavos: 1990, dias: ['seg'] } },
  { id: 'b', nome: 'Brinquedo', precoCentavos: 1000 },
  { id: 'c', nome: 'Sem preço', precoCentavos: 0 },
  { id: 'd', nome: 'Coleira', precoCentavos: 0, grupos: [{ tipo: 'tamanho', opcoes: [{ nome: 'P', precoCentavos: 2000 }, { nome: 'G', precoCentavos: 3000 }] }] }
];
let previa = api.previaAjustePrecos(itens, 'percentual', 10);
conf('previa percentual', previa.length === 3 && previa[0].de === 2490 && previa[0].para === 2739 && previa[2].de === 2000 && previa[2].para === 2200);
conf('previa nao mexe', itens[0].precoCentavos === 2490);
api.aplicarAjustePrecos(itens, 'percentual', 10);
conf('aplica base e oferta junto', itens[0].precoCentavos === 2739 && itens[0].oferta.precoCentavos === 2189 && itens[0].oferta.precoCentavos < itens[0].precoCentavos);
conf('aplica tamanhos', itens[3].grupos[0].opcoes[1].precoCentavos === 3300);
previa = api.previaAjustePrecos(itens, 'reais', -250);
conf('previa reais negativo', previa[1].para === 850);
api.aplicarAjustePrecos([{ id: 'x', nome: 'Barato', precoCentavos: 100 }], 'reais', -500);
const barato = [{ id: 'x', nome: 'Barato', precoCentavos: 100 }];
api.aplicarAjustePrecos(barato, 'reais', -500);
conf('nunca abaixo de 1 centavo', barato[0].precoCentavos === 1);

// --- Tela: chave, preço na lista, duplicar, filtros, busca por código ---
conf('chave basico/completo', gestao.includes('data-modo="basico"') && gestao.includes('data-modo="completo"'));
conf('modo lembrado por loja', gestao.includes('gc-modo-${AppState.lojaId}') && gestao.includes("=== 'completo' ? 'completo' : 'basico'"));
conf('basico esconde completo', gestao.includes("ed.classList.toggle('gc-basico', !completo())") && css.includes('.gc-editor.gc-basico .gc-so-completo'));
conf('aviso ocultos com ver completo', gestao.includes('ocultosAtivosProduto(p, custos[p.id])') && gestao.includes('data-acao="ver-completo"') && gestao.includes('Continua valendo aqui no Básico'));
conf('preco editavel na lista', gestao.includes('data-acao="preco-editar"') && gestao.includes('data-preco-lista') && gestao.includes('data-acao="preco-confirmar"'));
conf('preco invalido popup explicacao', gestao.includes('Preço inválido para') && gestao.includes('popupExplicacao(`Preço inválido'));
conf('duplicar no cartao', gestao.includes('data-acao="prod-duplicar"') && gestao.includes('function duplicarProduto(p)'));
conf('copia pausada sem inventar estoque', gestao.includes('c.pausado = true;') && gestao.includes('if (c.controlarEstoque) c.estoque = 0;'));
conf('filtros rapidos', ['pausados', 'sem-foto', 'estoque'].every(f => gestao.includes(`'${f}'`)) && gestao.includes('gc-filtros'));
conf('alerta estoque baixo com limite', gestao.includes('gc-alerta-estoque') && gestao.includes('gc-estoque-baixo-${AppState.lojaId}') && gestao.includes('seloEstoqueProduto(p, AppState.lojaDados, limiteEstoqueBaixo)'));
conf('busca por codigo anunciada', gestao.includes('Buscar ou bipar o código') && gestao.includes('${p.codigo || \'\'} ${p.codigoBarras || \'\'}'));
conf('ajuste massa so completo com previa', gestao.includes("completo() && b.itens.length") && gestao.includes('popupAjustePrecos') && gestao.includes('previaAjustePrecos(itens, campoTipo.value, valor)'));
conf('exemplos do ramo na tela', gestao.includes('exemplosDoRamo(AppState.lojaDados)') && gestao.includes('esc(exemplos.nome)') && !gestao.includes('placeholder="Ex: Pizza Grande"'));
conf('obrigatorio marcado', (gestao.match(/gc-obrigatorio/g) || []).length >= 3);
conf('explicacao atacado', gestao.includes('Preço menor para quem compra em quantidade'));
conf('alvos toque maiores', css.includes('.gc-lista .gc-acoes button { min-width: 42px; min-height: 42px;') && css.includes('.gc2-sw { width: 54px; height: 34px; }'));
conf('nome sem truncar', css.includes('.gc-lista .gc-item-nome { white-space: normal;'));
conf('salvar alcancavel celular', css.includes('.gc2-barra #gc-salvar { flex: 1; min-height: 52px; }'));

console.log(`produtos-v310: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
