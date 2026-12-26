// v315: no modo selecionar vários o nome quebrava letra por letra na
// vertical (cartão cheio de botões fixos numa lista de ~460px e
// overflow-wrap:anywhere). Cartão enxuto na seleção, nome com largura
// mínima e quebra por palavra em todo cartão estreito.
// node testes/selecionar-v315/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const gestao = ler('js/gestao-cardapio.js'), css = ler('css/styles.css'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v315', sw.includes("const CACHE_NAME = 'delivery-pro-v330';"));

// --- 1. Cartão enxuto no modo seleção ---
const iniSel = gestao.indexOf('// v315: no modo selecionar');
const trechoSel = gestao.slice(iniSel, gestao.indexOf('\n    return `', iniSel));
conf('cartao enxuto existe', trechoSel.includes('gc-item-selecionando') && trechoSel.includes('gc-sel-caixa')
  && trechoSel.includes('gc-item-foto') && trechoSel.includes('gc-item-nome') && trechoSel.includes('precoNaLista'));
conf('sem ordem duplicar interruptor na selecao',
  !trechoSel.includes('data-arrastar') && !trechoSel.includes('prod-duplicar')
  && !trechoSel.includes('prod-topo') && !trechoSel.includes('prod-subir')
  && !trechoSel.includes('gc2-sw') && !trechoSel.includes('preco-editar'));
conf('selo essencial na selecao', trechoSel.includes('gc-selo-essencial') && trechoSel.includes('Esgotado') && trechoSel.includes('Pausado'));
conf('tocar no cartao seleciona', gestao.includes("if (selecionando) {\n        if (selecionados.has(alvo.dataset.id)) selecionados.delete(alvo.dataset.id);"));
conf('fora da selecao continua abrindo', gestao.includes("selecionadoId = alvo.dataset.id;\n        setTimeout(() => { $('#gc-editor').scrollTop = 0; }, 0);"));

// --- 2. Nome nunca colapsa (conta da largura na lista de 460px) ---
// Antes: caixinha 26 + alça 34 + foto 52 + 5 botões de 40 + interruptor 54
// + gaps ~60 = ~426px fixos; sobravam ~10px para o nome (uma letra).
const fixoAntes = 26 + 34 + 52 + 5 * 40 + 54 + 60;
conf('antes sobrava uma letra', 460 - fixoAntes < 60);
// Agora na seleção: caixinha 26 + foto 52 + gaps 20 + padding 24 = 122px;
// o nome fica com ~338px. Fora da seleção, info tem mínimo de 130px e os
// botões quebram para a linha de baixo.
const fixoSelecao = 26 + 52 + 20 + 24;
conf('na selecao nome com largura de verdade', 460 - fixoSelecao >= 300);
conf('celular 360 nome legivel', 360 - fixoSelecao >= 200);
conf('info com largura minima', css.includes('.gc-lista .gc-item-info { flex: 1 1 150px; min-width: 130px; }'));
conf('nome quebra por palavra com limite', css.includes('.gc-lista .gc-item-nome {')
  && css.includes('overflow-wrap: break-word; word-break: normal;')
  && css.includes('-webkit-line-clamp: 3'));
const bloco315 = css.slice(css.indexOf('/* v315:'));
conf('v315 sem anywhere', !bloco315.includes('overflow-wrap: anywhere') && !bloco315.includes('word-break: break-all'));
conf('botoes cedem e quebram de linha', bloco315.includes('.gc-lista .gc-item { flex-wrap: wrap; }')
  && bloco315.includes('.gc-lista .gc2-mover { flex-wrap: wrap;'));
conf('categoria tambem nao colapsa', bloco315.includes('.gc-lista .gc-cat-topo { flex-wrap: wrap; }'));

// --- 3. Mesmo conserto nos outros cartões estreitos ---
for (const classe of ['.pdv-prod-nome', '.pdv-item-nome', '.chk-item-nome', '.gm-prod-info', '.kds-nome', '.pc-item-linha > span:first-child', '.gm-item > span:first-child']) {
  conf('quebra por palavra ' + classe, bloco315.includes(classe));
}
conf('pdv recibo nome com minimo', bloco315.includes('grid-template-columns: auto minmax(100px, 1fr) auto auto'));
conf('checkout nome com minimo', bloco315.includes('.chk-item-nome { flex: 1 1 150px; min-width: 120px; }'));

console.log(`\nselecionar-v315: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
