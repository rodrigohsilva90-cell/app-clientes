// v303: "R$ 74,80 em comprovantes" sem origem ao encerrar o turno (25/12/2026).
// Causa: extrato soma corridas sem acerto de até 45 dias; pedido antigo no cartão entrava
// no encerramento de hoje sem dizer qual/dia. Conta aberta nomeia cada parcela e pedido.
// node testes/encerrar-v303/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const mot = ler('js/motoboy.js'), worker = ler('worker/index.js'), sw = ler('sw.js'), ind = ler('js/indicadores.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v303', sw.includes("const CACHE_NAME = 'delivery-pro-v303';"));
function pegar(src, nome) { const i = src.indexOf(nome); let j = src.indexOf(') {', i) + 2, n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }

// --- parcelasComMotoboy: classificação fecha ---
const parcelas = new Function("const FORMAS_MAQUININHA = new Set(['cartao','cartao_entrega','debito','credito']);\n" + pegar(worker, 'function parcelasComMotoboy') + '\nreturn parcelasComMotoboy;')();
const base = { status: 'concluido', totalCentavos: 7480 };
conf('cartao_entrega antigo = maquininha 74,80', parcelas({ ...base, formaPagamento: 'cartao_entrega' }).cartaoCentavos === 7480);
conf('debito maquininha conta', parcelas({ ...base, formaPagamento: 'debito' }).cartaoCentavos === 7480);
conf('credito maquininha conta', parcelas({ ...base, formaPagamento: 'credito' }).cartaoCentavos === 7480);
conf('cartao online aprovado NAO e comprovante', parcelas({ ...base, formaPagamento: 'credito', pagamentoStatus: 'aprovado' }).cartaoCentavos === 0
  && parcelas({ ...base, formaPagamento: 'credito', pagamentoStatus: 'aprovado' }).onlineCentavos === 7480);
conf('pix aprovado online, nao entrega', parcelas({ ...base, formaPagamento: 'pix', pagamentoStatus: 'aprovado' }).onlineCentavos === 7480);
conf('pix nao confirmado nomeado a parte', parcelas({ ...base, formaPagamento: 'pix' }).pixPendenteCentavos === 7480);
conf('dinheiro com ele', parcelas({ ...base, formaPagamento: 'dinheiro' }).dinheiroCentavos === 7480);
conf('pagamentos no caixa nao esta com ele', parcelas({ ...base, formaPagamento: 'cartao', pagamentos: [{ forma: 'cartao', valorCentavos: 7480 }] }).cartaoCentavos === 0);
conf('nao concluido zero', parcelas({ ...base, status: 'entrega', formaPagamento: 'cartao_entrega' }).cartaoCentavos === 0);
conf('extrato manda entregaDetalhe', worker.includes('entregaDetalhe: corridas.filter'));
conf('frota usa mesma parcela', worker.includes('const parc = parcelasComMotoboy(p);'));

// --- conta aberta na tela: cenário exato (0 dinheiro, 74,80 maquininha de pedido antigo) ---
const fmt = (c) => 'R$ ' + (Number(c || 0) / 100).toFixed(2).replace('.', ',');
const esc = (t) => String(t ?? '');
const contaHtml = new Function('formatarCentavos', 'esc', pegar(mot, 'function contaEntregaCaixaHtml') + '\nreturn contaEntregaCaixaHtml;')(fmt, esc);
const html = contaHtml({ dinheiroRecebidoCentavos: 0, fundoTrocoCentavos: 0, cartaoCentavos: 7480, pixPendenteCentavos: 0, onlineCentavos: 6490,
  entregaDetalhe: [
    { numero: 3, dia: '2026-12-23', cartaoCentavos: 7480, dinheiroCentavos: 0, pixPendenteCentavos: 0, onlineCentavos: 0 },
    { numero: 5, dia: '2026-12-25', cartaoCentavos: 0, dinheiroCentavos: 0, pixPendenteCentavos: 0, onlineCentavos: 6490 }] });
conf('maquininha nomeada com valor', html.includes('Maquininha') && html.includes('R$ 74,80'));
conf('pedido e dia da origem', html.includes('#3 (23/12)'));
conf('dinheiro zerado explicado', html.includes('Nenhum pedido em dinheiro pendente'));
conf('online ja pago nao entrega', html.includes('já pago') && html.includes('não entrega nada'));
conf('sem comprovantes generico', !/em comprovantes(?! de cartão)/.test(html));
const htmlZero = contaHtml({ dinheiroRecebidoCentavos: 0, cartaoCentavos: 0, entregaDetalhe: [] });
conf('tudo zero sem inventar', htmlZero.includes('Nenhum pedido na maquininha pendente') && !htmlZero.includes('74,80'));
conf('janela usa conta aberta', mot.includes('${contaEntregaCaixaHtml(e)}'));

// --- entradas da gaveta nomeadas ---
const linhasEntradas = new Function(pegar(ind, 'function linhasEntradas') + '\nreturn linhasEntradas;')();
const linhas = linhasEntradas({ entradasCentavos: 209570, entradasDetalhe: { suprimentoCentavos: 10000, acertoMotoboyCentavos: 199570, trocoMotoboyVoltaCentavos: 0, transferenciaEntradaCentavos: 0 } });
conf('acerto nomeado separado', linhas.some(([r, v]) => /Acerto de motoboy/.test(r) && v === 199570));
conf('suprimento/sobra nomeado', linhas.some(([r, v]) => /Suprimento\/sobra/.test(r) && v === 10000));
conf('soma fecha 2.095,70', linhas.reduce((a, [, v]) => a + v, 0) === 209570);
conf('servidor manda entradasDetalhe', worker.includes('entradasDetalhe: {') && worker.includes("acertoMotoboyCentavos: soma('entrada_motoboy')"));
conf('central usa linhas nomeadas', ind.includes('linhasEntradas(conta).map'));
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
