// v320: tela Estoque completa — todos os produtos (com e sem controle),
// Contar na própria tela (antes prompt() nativo = botão mudo), busca com
// código de barras, limite de "acabando" visível e histórico por período.
// node testes/estoque-v320/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const balcao = ler('js/balcao.js'), worker = ler('worker/index.js'), css = ler('css/styles.css'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v320', sw.includes("const CACHE_NAME = 'delivery-pro-v329';"));
const f = await import(new URL('../../js/frete.js', import.meta.url));

// Loja da simulação: 13 produtos, só 1 com controle (10 un.)
const loja = { fusoHorario: 'America/Sao_Paulo' };
const produtos = [
  { id: 'teste', nome: 'Produto Teste Simulação', controlarEstoque: true, estoque: 10, codigoBarras: '7891000100103' },
  ...Array.from({ length: 12 }, (_, i) => ({ id: 'p' + i, nome: 'Produto ' + i }))
];
const r = f.resumoEstoqueLoja(produtos, loja, 5);
conf('cartoes somam a loja', r.total === 13 && r.controlados === 1 && r.semControle === 12 && r.ok === 1 && r.esg + r.aca + r.ok + r.semControle === 13);
conf('situacao pelo limite', f.situacaoEstoque(0, 5) === 'esg' && f.situacaoEstoque(5, 5) === 'aca' && f.situacaoEstoque(6, 5) === 'ok' && f.situacaoEstoque(3, 2) === 'ok');
const grade = [{ id: 'g', nome: 'Camiseta', controlarGrade: true, estoqueGrade: { 'P|-': 0, 'M|-': 9 } }];
conf('grade com variacao zerada e acabando', f.resumoEstoqueLoja(grade, loja, 5).aca === 1);
conf('busca sem acento', f.achaProdutoEstoque(produtos[0], 'simulacao') && !f.achaProdutoEstoque(produtos[0], 'racao'));
conf('busca por codigo de barras', f.achaProdutoEstoque(produtos[0], '7891000100103'));
conf('contagem diferenca', (() => { const d = f.diferencaContagem(10, 8); return d.diferenca === -2 && /faltaram 2/.test(d.texto); })());
conf('contagem bateu', f.diferencaContagem(10, 10).diferenca === 0);
conf('contagem invalida', f.diferencaContagem(10, -1) === null && f.diferencaContagem(10, 'x') === null);

// Tela: sem prompt no estoque, vocabulário único, seções e limite
const trecho = balcao.slice(balcao.indexOf('async function abrirEstoqueRapido'), balcao.indexOf('// ===================== Menu único'));
conf('contar sem prompt nativo', !trecho.includes('prompt(') && trecho.includes("abrirMovimento(tipo") && trecho.includes('Salvar a contagem'));
conf('todos aparecem', trecho.includes('Por quantidade — sem controle ainda') && trecho.includes('Produtos da loja') && trecho.includes('resumoEstoqueLoja(todos'));
conf('ativar um e todos com previa', trecho.includes('data-ativar-todos') && trecho.includes("acao: 'ativar'") && trecho.includes('começa com'));
conf('busca com camera', trecho.includes('data-camera') && trecho.includes('data-mcamera') && trecho.includes('abrirLeitorCamera'));
conf('limite visivel e editavel', trecho.includes('Avisar que está acabando quando restarem até') && trecho.includes('gc-estoque-baixo-'));
conf('seguranca padrao e por produto', f.ESTOQUE_SEGURANCA_PADRAO === 5
  && f.limiteSegurancaProduto({}) === 5 && f.limiteSegurancaProduto({ estoqueSeguranca: 2 }) === 2
  && f.limiteSegurancaProduto({ estoqueSeguranca: 0 }) === 0
  && f.resumoEstoqueLoja([{ id: 'a', controlarEstoque: true, estoque: 4, estoqueSeguranca: 3 }], loja, 5).ok === 1
  && f.resumoEstoqueLoja([{ id: 'a', controlarEstoque: true, estoque: 3, estoqueSeguranca: 3 }], loja, 5).aca === 1);
conf('seguranca cruza uma vez e rearma', f.cruzouEstoqueSeguranca(6, 5, 5) && !f.cruzouEstoqueSeguranca(5, 4, 5)
  && !f.cruzouEstoqueSeguranca(4, 3, 5) && f.cruzouEstoqueSeguranca(8, 0, 5)
  && !f.cruzouEstoqueSeguranca(1, 0, 0) && f.entrouEstoqueSeguranca(5, 5) && !f.entrouEstoqueSeguranca(6, 5));
conf('seguranca insumo padrao por unidade', f.limiteSegurancaInsumo({ unidade: 'un' }) === 5
  && f.limiteSegurancaInsumo({ unidade: 'kg' }) === 1 && f.limiteSegurancaInsumo({ unidade: 'g' }) === 500
  && f.limiteSegurancaInsumo({ unidade: 'kg', limite: 0 }) === 0
  && f.situacaoInsumo({ saldo: 0.8, unidade: 'kg' }) === 'aca');
conf('tela seguranca produto e insumo', trecho.includes('data-seguranca-salvar') && trecho.includes('data-ativar-seguranca')
  && trecho.includes('Estoque de segurança — repor antes de esgotar') && trecho.includes('dá para montar')
  && trecho.includes('o aviso não repete'));
conf('servidor seguranca estado e mural', worker.includes('segredos/estoqueSeguranca')
  && worker.includes('async function verificarEstoqueSeguranca') && worker.includes("tipo: 'estoqueSeguranca'")
  && worker.includes("abrir: 'estoque'") && worker.includes('textoAlertaSegurancaSrv')
  && worker.includes("corpo.acao === 'seguranca'"));
conf('servidor seguranca venda baixa contagem', worker.includes('await verificarEstoqueSeguranca(fs, lojaId, loja, { produtos })')
  && worker.includes('await verificarEstoqueSeguranca(fs, lojaId, null, { insumos })')
  && worker.includes('alertasNovos: segIns.novos'));
conf('historico periodo e produto', trecho.includes('data-dias="30"') && trecho.includes('data-hist-prod') && trecho.includes("acao: 'ajustes', dias: histDias"));
conf('vocabulario unico', !/>➖ Retirar</.test(trecho) && !/>➕ Adicionar</.test(trecho) && trecho.includes('➖ Baixa') && trecho.includes('➕ Entrada'));
conf('rodape fixo previa e confirmar', trecho.includes('es2-mov-rodape') && css.includes('.es2-mov-rodape { position: sticky'));
conf('baixa esgotado explica', trecho.includes('não tem unidade para dar baixa'));
conf('largura aproveitada', css.includes('.cfg-janela.es2-janela { max-width: 980px; }'));

// Servidor: ativar + histórico expandido
conf('servidor ativar', worker.includes("corpo.acao === 'ativar'") && worker.includes("acao: 'ativar', delta: null"));
conf('servidor historico dias', worker.includes('[1, 7, 30].includes') && worker.includes("'venda', 'devolver', 'devolucao'"));

// --- Por insumo e ficha técnica (nomes genéricos, sem ramo) ---
const insumos = [
  { id: 'pao', nome: 'Pão de hambúrguer', unidade: 'un', saldo: 20, custoCentavos: 120, limite: 5 },
  { id: 'carne', nome: 'Carne moída', unidade: 'kg', saldo: 3, custoCentavos: 4200, limite: 1 },
  { id: 'queijo', nome: 'Queijo', unidade: 'un', saldo: 7, custoCentavos: 90, limite: 5 }
];
const xburger = { id: 'xb', nome: 'X-burger', receita: [{ insumoId: 'pao', qtd: 1 }, { insumoId: 'carne', qtd: 0.15 }, { insumoId: 'queijo', qtd: 1 }] };
conf('ficha disponivel pelo menor insumo', f.disponivelReceita(xburger, insumos) === 7);
conf('ficha sem insumo esgota', f.disponivelReceita(xburger, insumos.map(i => i.id === 'queijo' ? { ...i, saldo: 0 } : i)) === 0);
conf('consumo por venda', (() => { const c = f.consumoReceita([xburger], [{ produtoId: 'xb', quantidade: 4 }]);
  return c.pao === 4 && c.carne === 0.6 && c.queijo === 4; })());
conf('custo da ficha', f.custoReceitaCentavos(xburger, insumos) === 120 + 630 + 90);
conf('situacao insumo', f.situacaoInsumo(insumos[2]) === 'ok' && f.situacaoInsumo({ saldo: 3, limite: 5 }) === 'aca' && f.situacaoInsumo({ saldo: 0, limite: 5 }) === 'esg');
conf('formatar qtd insumo', f.formatarQtdInsumo(0.15, 'kg') === '0,15 kg');
conf('esgotado por receita na vitrine', f.esgotadoAgora({ ...xburger, receitaDisponivel: 0 }, loja) === true
  && f.esgotadoAgora({ ...xburger, receitaDisponivel: 7 }, loja) === false);
conf('por quantidade sem ficha nao muda', f.disponivelReceita(produtos[0], insumos) === null && f.esgotadoAgora(produtos[0], loja) === false);
conf('tela dois controles genericos', trecho.includes('📦 Por quantidade') && trecho.includes('🧺 Por insumo — não vão para a vitrine') && trecho.includes('Ficha técnica — Por insumo') && trecho.includes('exemplosInsumoDoRamo'));
conf('estoque sem nome de ramo', !/hamburgueria|varejo|pet shop/i.test(trecho));
conf('servidor insumos privados', worker.includes('segredos/estoqueInsumos') && worker.includes("corpo.acao === 'insumo-salvar'") && worker.includes("corpo.acao === 'receita'"));
conf('venda baixa insumo', worker.includes('mexerInsumosDaVenda(fs, lojaId, itens, -1') && worker.includes('atualizarDisponibilidadeReceita'));
conf('pedido sem insumo recusa', worker.includes('ficha técnica — sem insumo para montar'));
console.log(`estoque-v320 total: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
