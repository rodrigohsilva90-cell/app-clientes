// v309: excluir/descartar/fechar sem confirm() nativo e estoque que não some
// ao pausar/salvar (só muda quando o campo de estoque foi mexido).
// node testes/produtos-v309/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const frete = ler('js/frete.js'), gestao = ler('js/gestao-cardapio.js'), worker = ler('worker/index.js'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v309', sw.includes("const CACHE_NAME = 'delivery-pro-v322';"));
function pegar(src, nome) { const i = src.indexOf(nome); let j = src.indexOf(') {', i) + 2, n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }

// --- Estoque: cenário real (cadastrar 10, salvar, reabrir, pausar, reativar) ---
const preservar = new Function(pegar(frete, 'export function preservarEstoqueServidor').replace('export ', '') + '\nreturn preservarEstoqueServidor;')();
const noServidor = [{ id: 'p1', nome: 'Produto Teste Simulação', precoCentavos: 2490, controlarEstoque: true, estoque: 10 }];
// Pausar: a tela manda o produto pausado e (no pior caso) sem o controle — estoque fica
let saida = preservar([{ id: 'p1', nome: 'Produto Teste Simulação', precoCentavos: 2490, pausado: true }], noServidor, new Set());
conf('pausar nao apaga estoque', saida[0].controlarEstoque === true && saida[0].estoque === 10 && saida[0].pausado === true);
// Reativar e trocar preço: idem
saida = preservar([{ id: 'p1', nome: 'Produto Teste Simulação', precoCentavos: 2990, controlarEstoque: true, estoque: 10 }], noServidor, new Set());
conf('reativar/preco mantem estoque', saida[0].estoque === 10 && saida[0].precoCentavos === 2990);
// Venda baixou no servidor enquanto editava: número do servidor vence
saida = preservar([{ id: 'p1', controlarEstoque: true, estoque: 10 }], [{ id: 'p1', controlarEstoque: true, estoque: 7 }], new Set());
conf('venda durante edicao vence', saida[0].estoque === 7);
// Mexeu no campo de estoque: vale o que a pessoa digitou (inclusive tirar o controle)
saida = preservar([{ id: 'p1', controlarEstoque: true, estoque: 25 }], noServidor, new Set(['p1']));
conf('estoque editado vale', saida[0].estoque === 25);
saida = preservar([{ id: 'p1', nome: 'Produto Teste Simulação' }], noServidor, new Set(['p1']));
conf('tirar controle de proposito vale', !saida[0].controlarEstoque);
// Produto novo com estoque 10 (ainda não está no servidor): entra como digitado
saida = preservar([{ id: 'p9', controlarEstoque: true, estoque: 10 }], noServidor, new Set(['p9']));
conf('produto novo mantem 10', saida[0].estoque === 10);
// Grade: pausar não apaga a grade; grade do servidor volta se a tela perdeu
saida = preservar([{ id: 'p2', pausado: true }], [{ id: 'p2', controlarGrade: true, estoqueGrade: { 'P|': 3, 'M|': 4 } }], new Set());
conf('grade preservada na pausa', saida[0].controlarGrade === true && saida[0].estoqueGrade['M|'] === 4);

// --- Servidor: mesma regra, com idsEstoqueEditado ---
const preservarSrv = new Function(pegar(worker, 'function preservarEstoqueCardapio') + '\nreturn preservarEstoqueCardapio;')();
saida = preservarSrv([{ id: 'p1', pausado: true, precoCentavos: 2490 }], noServidor, []);
conf('servidor preserva estoque na pausa', saida[0].controlarEstoque === true && saida[0].estoque === 10);
saida = preservarSrv([{ id: 'p1', controlarEstoque: true, estoque: 3 }], noServidor, ['p1']);
conf('servidor aceita estoque editado', saida[0].estoque === 3);
conf('servidor usa preservar no salvarCardapio', worker.includes('preservarEstoqueCardapio(produtos, (atual && atual.produtos) || [], corpo.idsEstoqueEditado)'));
conf('tela manda idsEstoqueEditado', gestao.includes('idsEstoqueEditado: [...estoqueEditado]'));
conf('tela usa preservarEstoqueServidor', gestao.includes('preservarEstoqueServidor(rascunho.produtos.map(limpar)'));
// Grade liga/desliga sem perder a quantidade
conf('ligar grade leva quantidade', gestao.includes('entra na primeira combinação'));
conf('desligar grade vira total', gestao.includes('p.controlarEstoque = true; p.estoque = total;'));

// --- Excluir/descartar/fechar sem janelinha nativa ---
const semComentarios = gestao.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
conf('sem confirm nativo', !/(^|[^.\w])confirm\(/.test(semComentarios));
conf('sem prompt nativo', !/(^|[^.\w])prompt\(/.test(semComentarios));
conf('popup de escolha na tela', gestao.includes('function popupEscolha(msg, botoes, focoId = null)') && gestao.includes('gc-escolha-botoes'));
conf('excluir com confirmacao clara', gestao.includes("'🗑️ Excluir produto'") && gestao.includes('some da vitrine depois que você tocar em 💾 Salvar'));
conf('descartar rascunho nomeado', gestao.includes("'🗑️ Descartar rascunho'") && gestao.includes('Ele ainda não foi salvo'));
conf('desfazer exclusao visivel', gestao.includes('id="gc-desfazer-exclusao"') && gestao.includes('ultimoExcluido = { produto: p, indice:'));
conf('descartar alteracoes visivel', gestao.includes('id="gc-descartar"') && gestao.includes('Descartar as alterações desta tela?'));
conf('fechar pergunta salvar descartar continuar', gestao.includes("'💾 Salvar e sair'") && gestao.includes("'🗑️ Descartar alterações e sair'") && gestao.includes("'Continuar editando'"));
conf('alterado por comparacao com o salvo', gestao.includes('fotoDoRascunho() !== fotoInicial'));
conf('salvar reutilizavel p/ fechar', gestao.includes('async function salvarCardapio()') && gestao.includes("$('#gc-salvar').onclick = () => salvarCardapio();"));

console.log(`produtos-v309: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
