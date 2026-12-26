// v314: margem, histórico, oferta programada, modelos de variação,
// descrição com ajuda, conflito de edição/rascunho, atalhos, destaque/novo,
// unidade/preço por peso.
// node testes/produtos-v314/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const gestao = ler('js/gestao-cardapio.js'), worker = ler('worker/index.js'),
  vitrine = ler('js/vitrine.js'), css = ler('css/styles.css'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v314', sw.includes("const CACHE_NAME = 'delivery-pro-v325';"));

const f = await import(new URL('../../js/frete.js', import.meta.url));
const c = await import(new URL('../../js/cardapio.js', import.meta.url));

// --- 1. Margem ---
const m = f.margemProduto(2490, 1000);
conf('margem lucro e %', m.lucroCentavos === 1490 && m.percentual === 60 && !m.abaixoDoCusto);
conf('abaixo do custo', f.margemProduto(900, 1000).abaixoDoCusto && f.precoAbaixoDoCusto({ precoCentavos: 900 }, 1000));
conf('sem custo sem margem inventada', f.margemProduto(2490, 0) === null);
const mm = f.margemMediaCategoria(
  [{ id: 'a', precoCentavos: 2000 }, { id: 'b', precoCentavos: 1000 }, { id: 'c', precoCentavos: 500 }],
  { a: 1000, b: 1200 });
conf('margem media categoria', mm.percentual === 15 && mm.comCusto === 2 && mm.semCusto === 1 && mm.abaixoDoCusto === 1);
conf('filtro sem custo', f.passaFiltroProduto({ id: 'x', precoCentavos: 100 }, 'sem-custo', null, 5, {}));
conf('filtro abaixo custo', f.passaFiltroProduto({ id: 'x', precoCentavos: 100 }, 'abaixo-custo', null, 5, { x: 200 }));
conf('tela margem lista e filtro', gestao.includes('gc-margem-lista') && gestao.includes("'sem-custo'") && gestao.includes('margem média'));
conf('abaixo custo pede confirmacao tela', gestao.includes('Salvar mesmo abaixo do custo') && gestao.includes('confirmouAbaixoDoCusto'));
conf('servidor recusa abaixo custo sem confirmar', worker.includes('produtosAbaixoDoCustoServidor') && worker.includes('confirmouAbaixoDoCusto'));

// --- 2. Histórico ---
const antes = [{ id: 'p1', nome: 'Ração', precoCentavos: 2490, estoque: 10, controlarEstoque: true, imagemUrl: 'https://x/1.jpg' }];
const depois = [{ id: 'p1', nome: 'Ração Premium', precoCentavos: 2790, estoque: 8, controlarEstoque: true, pausado: true,
  oferta: { precoCentavos: 1990, dias: ['sex'], limiteQtd: 20, vendidos: 3 } },
  { id: 'p2', nome: 'Novo', precoCentavos: 500 }];
const hist = f.historicoDeCatalogos(antes, depois, 'Rodrigo', '2026-12-25T22:00:00.000Z');
const campos = hist.map(h => h.campo);
conf('historico nome preco pausa estoque foto oferta novo',
  ['nome', 'preco', 'pausa', 'estoque', 'foto', 'oferta', 'novo'].every(x => campos.includes(x)));
const hPreco = hist.find(h => h.campo === 'preco');
conf('historico preco de para com centavos', hPreco.deCentavos === 2490 && hPreco.paraCentavos === 2790 && hPreco.por === 'Rodrigo');
conf('vendidos nao vira historico', f.diferencasProduto(
  { id: 'p', oferta: { precoCentavos: 100, dias: ['sex'], limiteQtd: 5, vendidos: 1 } },
  { id: 'p', oferta: { precoCentavos: 100, dias: ['sex'], limiteQtd: 5, vendidos: 2 } }).length === 0);
conf('servidor guarda historico', worker.includes('historicoDeCatalogosServidor') && worker.includes('segredos/historicoProdutos') && worker.includes("acao === 'historicoProdutos'"));
conf('tela historico e voltar preco', gestao.includes('🕘 Histórico') && gestao.includes('voltar-preco') && gestao.includes('quem alterou o quê'));
conf('desfazer nomeando acao', gestao.includes('rotuloDesfazer(anterior.rotulo, anterior.salvoPor)') && worker.includes('rotulo: historicoNovos.length'));

// --- 3. Oferta programada ---
const prodOferta = { precoCentavos: 1000, oferta: { precoCentavos: 800, dias: [],
  inicioEm: '2026-12-25T18:00:00-03:00', fimEm: '2026-12-27T23:59:00-03:00', limiteQtd: 20, vendidos: 19 } };
const dentro = c.ofertaDoDia(prodOferta, {}, new Date('2026-12-26T10:00:00-03:00'));
conf('oferta programada valendo com restam', dentro && dentro.porCentavos === 800 && dentro.restam === 1);
conf('antes de comecar nao vale', c.ofertaDoDia(prodOferta, {}, new Date('2026-12-25T10:00:00-03:00')) === null);
conf('depois de terminar nao vale', c.ofertaDoDia(prodOferta, {}, new Date('2026-12-28T10:00:00-03:00')) === null);
conf('limite esgotado nao vale', c.ofertaDoDia({ ...prodOferta, oferta: { ...prodOferta.oferta, vendidos: 20 } }, {}, new Date('2026-12-26T10:00:00-03:00')) === null);
conf('dia da semana continua', Boolean(c.ofertaDoDia(
  { precoCentavos: 1000, oferta: { precoCentavos: 800, dias: ['sex'] } }, {}, new Date('2026-12-25T12:00:00-03:00')))); // 25/12/2026 é sexta
conf('contagem regressiva e restam', /restam 1|restam 19|resta 1/.test(f.textoContagemOferta(prodOferta.oferta, new Date('2026-12-27T20:00:00-03:00')))
  && /termina em/.test(f.textoContagemOferta(prodOferta.oferta, new Date('2026-12-27T20:00:00-03:00'))));
conf('worker espelha oferta e conta vendidos', worker.includes('limiteQtd') && worker.includes('contarOferta') && worker.includes('vendidosServidor'));
conf('tela oferta programada', gestao.includes('ofertaInicio') && gestao.includes('ofertaLimite') && gestao.includes('Vendidos na oferta'));
conf('vitrine contagem oferta', vitrine.includes('textoContagemOferta'));

// --- 4. Variações com modelo ---
conf('modelo petshop racao', f.modelosVariacaoDoRamo({ ramo: 'petshop' })[0].opcoes.join(',') === '1kg,3kg,10kg,15kg');
conf('modelo pizza', f.modelosVariacaoDoRamo({ ramo: 'pizzaria' })[0].opcoes.includes('Grande'));
conf('modelo roupa', f.modelosVariacaoDoRamo({ ramo: 'roupas' })[0].opcoes.join(',') === 'P,M,G,GG');
const grupo = f.grupoDeModeloVariacao(f.modelosVariacaoDoRamo({ ramo: 'petshop' })[0], 18990);
conf('grupo modelo preco no meio', grupo.tipo === 'tamanho' && grupo.opcoes.some(o => o.precoCentavos === 18990));
conf('estoque por variacao na lista', f.resumoEstoqueGrade({ controlarGrade: true, estoqueGrade: { 'P|-': 3, 'M|-': 0 } }) === 'P: 3 · M: 0'
  && gestao.includes('resumoEstoqueGrade(p)'));
conf('copiar opcoes outro produto', gestao.includes('copiar-opcoes') && gestao.includes('Copiar opções de outro produto'));

// --- 5. Descrição com ajuda ---
conf('modelo descricao ramo', /cães\/gatos/.test(f.modeloDescricaoDoRamo({ ramo: 'petshop' })));
const sug = f.sugestaoDescricao({ nome: 'Ração X', grupos: [{ tipo: 'tamanho', opcoes: [{ nome: '1kg' }, { nome: '3kg' }] }], pesoGramas: 1000 }, { nome: '🐶 Cães' });
conf('sugestao so fato do cadastro', sug.includes('Ração X.') && sug.includes('Tamanhos: 1kg, 3kg.') && sug.includes('Peso: 1kg.'));
conf('tela descricao ajuda e contador', gestao.includes('descricao-modelo') && gestao.includes('descricao-sugerir')
  && gestao.includes('descricao-copiar') && gestao.includes('data-contador-descricao'));

// --- 6. Conflito, rascunho, sincronização ---
const base = { categorias: [{ id: 'c1', nome: 'Rações' }], produtos: [{ id: 'p1', nome: 'Ração', precoCentavos: 1000, estoque: 5, controlarEstoque: true }] };
const soVenda = { categorias: base.categorias, produtos: [{ ...base.produtos[0], estoque: 3 }] };
conf('venda no estoque nao e conflito', !f.mudancasDesdeAbertura(base, soVenda).temConflito);
const editado = { categorias: base.categorias, produtos: [{ ...base.produtos[0], precoCentavos: 1200 }] };
const mud = f.mudancasDesdeAbertura(base, editado);
conf('conflito nomeia o que mudou', mud.temConflito && mud.itens[0].campo === 'preco');
conf('hash ignora estoque e vendidos', f.hashCatalogo(base.categorias, base.produtos) === f.hashCatalogo(soVenda.categorias, soVenda.produtos)
  && f.hashCatalogo(base.categorias, base.produtos) !== f.hashCatalogo(editado.categorias, editado.produtos));
conf('tela conflito recarregar ou manter', gestao.includes('mudancasDesdeAbertura') && gestao.includes('Recarregar o catálogo salvo')
  && gestao.includes('Manter as minhas alterações por cima') && gestao.includes('baseHashes'));
conf('servidor conflito 409', worker.includes('baseHashes') && worker.includes('confirmouConflito'));
conf('rascunho automatico recuperar descartar', gestao.includes('gc-rascunho-') && gestao.includes('Recuperar alterações')
  && gestao.includes('guardarRascunhoLocal'));
conf('ultima sincronizacao visivel', gestao.includes('Sincronizado ${quando}') && gestao.includes('sincronizadoEm'));

// --- 7. Atalhos, destaque/novo, unidade ---
conf('atalhos anunciados', gestao.includes('Ctrl+S salvar') && gestao.includes('Alt+N') && gestao.includes("e.key === '?'"));
conf('destaque e selo novo tela e vitrine', gestao.includes("data-campo=\"destaque\"") && gestao.includes("data-campo=\"seloNovo\"")
  && vitrine.includes('_destaques') && vitrine.includes('✨ Novo'));
conf('preco por peso', f.precoPorPesoCentavos({ precoCentavos: 1000, pesoGramas: 500 }).valorCentavos === 2000
  && f.precoPorPesoCentavos({ precoCentavos: 3490, unidadeVenda: 'kg' }).rotulo === '/kg'
  && f.sufixoUnidade({ unidadeVenda: 'kg' }) === '/kg');
conf('unidade tela e vitrine', gestao.includes('unidadeVenda') && vitrine.includes('sufixoUnidade(prod)'));
conf('css v314', css.includes('.gc-historico') && css.includes('.vt-destaque'));

console.log(`produtos-v314: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
