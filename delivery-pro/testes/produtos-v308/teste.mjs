// v308: cadastro de produtos — rascunho pausado, pausado x esgotado,
// reserva sem foto, vocabulário pelo ramo, salvar sem fechar e servidor
// recusando catálogo com item à venda sem nome/preço.
// node testes/produtos-v308/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const frete = ler('js/frete.js'), gestao = ler('js/gestao-cardapio.js'), vitrine = ler('js/vitrine.js');
const balcao = ler('js/balcao.js'), worker = ler('worker/index.js'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v308', sw.includes("const CACHE_NAME = 'delivery-pro-v327';"));
function pegar(src, nome) { const i = src.indexOf(nome); let j = src.indexOf(') {', i) + 2, n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }
const linha = (src, trecho) => src.split('\n').find(l => l.includes(trecho)) || '';

// Ajudantes reais da tela (frete.js)
const trechoFrete = frete.slice(frete.indexOf('export const ehVarejo'), frete.indexOf('// Estoque por tamanho/cor')).replace(/export /g, '');
const tela = new Function(trechoFrete + '\nreturn { usaSeparacao, rotuloPreparo, textoLoja, produtoPausado, precoValidoProduto, faltaNoProduto, reservaFotoProduto };')();

// Rascunho: falta nome, depois falta preço, depois válido
conf('rascunho sem nome', tela.faltaNoProduto({ nome: '', precoCentavos: 0, pausado: true }) === 'nome');
conf('rascunho sem preco', tela.faltaNoProduto({ nome: 'Produto Teste Simulação', precoCentavos: 0, pausado: true }) === 'preco');
conf('com nome e preco valido', tela.faltaNoProduto({ nome: 'Produto Teste Simulação', precoCentavos: 2490 }) === null);
conf('preco nos tamanhos vale', tela.precoValidoProduto({ nome: 'Camiseta', precoCentavos: 0, grupos: [{ tipo: 'tamanho', minimo: 1, opcoes: [{ nome: 'P', precoCentavos: 4990 }, { nome: 'M', precoCentavos: 4990 }] }] }));
conf('preco nos sabores vale', tela.precoValidoProduto({ nome: 'Pizza', precoCentavos: 0, grupos: [{ titulo: 'Sabores', minimo: 1, opcoes: [{ nome: 'Mussarela', precoCentavos: 4200 }] }] }));
conf('adicional opcional nao e preco', !tela.precoValidoProduto({ nome: 'Pizza', precoCentavos: 0, grupos: [{ titulo: 'Borda', minimo: 0, opcoes: [{ nome: 'Catupiry', precoCentavos: 800 }] }] }));
conf('pausado detectado', tela.produtoPausado({ pausado: true }) && !tela.produtoPausado({ controlarEstoque: true, estoque: 0 }));

// Reserva sem foto: emoji da categoria, senão iniciais, sempre com cor
const r1 = tela.reservaFotoProduto({ nome: 'Produto Teste Simulação' }, { nome: '🐶 Cães' });
conf('reserva usa emoji da categoria', r1.texto === '🐶' && r1.cor.startsWith('#'));
const r2 = tela.reservaFotoProduto({ nome: 'Ração gatos 10kg' }, { nome: 'Testes' });
conf('reserva usa iniciais', r2.texto === 'RG' && r2.cor.startsWith('#'));
conf('reserva nunca vazia', tela.reservaFotoProduto({}, null).texto === '?');

// Vocabulário pelo ramo: pet shop separa mesmo fora do layout varejo
conf('petshop separa', tela.rotuloPreparo({ ramo: 'petshop', layoutVitrine: 'gastronomia' }).nome === 'separação');
conf('pizzaria cozinha', tela.rotuloPreparo({ ramo: 'pizzaria' }).nome === 'cozinha');
conf('textoLoja petshop', tela.textoLoja('Vai para a cozinha', { ramo: 'petshop' }) === 'Vai para a separação');
conf('textoLoja restaurante intacto', tela.textoLoja('Vai para a cozinha', { ramo: 'hamburgueria' }) === 'Vai para a cozinha');

// Servidor: recusa item à venda sem nome/preço, aceita rascunho pausado
const srv = new Function([
  pegar(worker, 'function precoValidoProdutoServidor'),
  // v311: erroCardapioParaSalvar também confere o código de barras
  worker.slice(worker.indexOf('const normalizarCodigoBarrasServidor'), worker.indexOf('function erroCardapioParaSalvar')),
  pegar(worker, 'function erroCardapioParaSalvar'),
  'return { erroCardapioParaSalvar };'
].join('\n'))();
const cats = [{ id: 'c1', nome: 'Testes' }];
conf('servidor recusa sem nome', (srv.erroCardapioParaSalvar(cats, [{ id: 'p1', categoriaId: 'c1', nome: '', precoCentavos: 1990 }]) || '').includes('Produto sem nome na categoria "Testes"'));
conf('servidor recusa sem preco', (srv.erroCardapioParaSalvar(cats, [{ id: 'p1', categoriaId: 'c1', nome: 'Produto Teste Simulação', precoCentavos: 0 }]) || '').includes('"Produto Teste Simulação" está sem preço'));
conf('servidor aceita rascunho pausado', srv.erroCardapioParaSalvar(cats, [{ id: 'p1', categoriaId: 'c1', nome: '', precoCentavos: 0, pausado: true }]) === null);
conf('servidor aceita valido', srv.erroCardapioParaSalvar(cats, [{ id: 'p1', categoriaId: 'c1', nome: 'Produto Teste Simulação', precoCentavos: 2490, controlarEstoque: true, estoque: 10 }]) === null);
conf('servidor aceita pizza por sabor', srv.erroCardapioParaSalvar(cats, [{ id: 'p1', nome: 'Pizza', precoCentavos: 0, grupos: [{ titulo: 'Sabores', minimo: 1, opcoes: [{ nome: 'Mussarela', precoCentavos: 4200 }] }] }]) === null);

// Tela de cadastro
conf('produto novo nasce pausado', gestao.includes("grupos: [], pausado: true"));
conf('salvar bloqueia com popup nomeando', gestao.includes('popupExplicacao(erro)') && gestao.includes('escreva o nome dele antes de salvar'));
conf('salvar nao fecha', !gestao.includes('// Deu tudo certo: fecha a tela') && gestao.includes('salvar NÃO fecha'));
conf('botao fechar explicito', gestao.includes('id="gc-fechar2"'));
conf('grava pelo servidor', gestao.includes("acao: 'salvarCardapio'") && worker.includes("acao === 'salvarCardapio'") && worker.includes('erroCardapioParaSalvar(categorias, produtos)'));
conf('selos distintos na lista', gestao.includes('⏸ Pausado — a loja tirou de venda') && gestao.includes('⛔ Esgotado — acabou o estoque') && gestao.includes('📝 Rascunho — falta'));
conf('pausar nao mexe no estoque', !gestao.includes("p.controlarEstoque = true; p.estoque = 0; p.estoqueRepostoEm = diaDaLoja(AppState.lojaDados); }\n      marcarAlterado();\n      showToast('Toque em 💾 Salvar"));
conf('reserva na lista e no editor', (gestao.match(/reservaFotoProduto\(/g) || []).length >= 2);
conf('vocabulario na categoria e editor', gestao.includes('rotuloPreparo(AppState.lojaDados)') && !gestao.includes("'🍳 cozinha'"));

// Vitrine e painel
conf('vitrine selo pausado explicado', vitrine.includes('⏸ Pausado — a loja tirou este produto de venda') && vitrine.includes('⛔ Esgotado — acabou o estoque'));
conf('vitrine reserva sem foto', vitrine.includes('reservaFotoProduto(prod, categorias.find') && !vitrine.includes('vt2-sem-foto'));
conf('pedido recusa pausado no servidor', (worker.match(/está pausado: a loja tirou este produto de venda/g) || []).length >= 2);
conf('botao direto no painel', balcao.includes('id="btn-produtos"') && balcao.includes("getElementById('btn-produtos')") && balcao.includes('_bp.onclick')); // v321: botão por permissão

console.log(`produtos-v308: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
