// v317: painel travado na v316 — Produtos e preços não abria, selos em
// "Verificando loja/caixa..." para sempre e busca de função muda.
// Causa: ligarBuscaFuncao era chamada antes de abrirCentral/abrirMenuRelatorios
// existirem (const ainda não inicializada) e o erro abortava a inicialização.
// node testes/travamento-v317/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buscarFuncoesPainel } from '../../js/frete.js';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v317', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v331';"));

const balcao = ler('js/balcao.js');
const pos = (t) => balcao.indexOf(t);

// Reproduz o defeito: usar const antes da definição lança e mata o resto
let lancou = false;
try { eval('ligar({ abrirCentral }); const abrirCentral = () => {}; function ligar(x) { return x; }'); }
catch (e) { lancou = e instanceof ReferenceError; }
conf('padrao antigo lanca ReferenceError', lancou);

// A chamada agora vem DEPOIS das definições e com setas preguiçosas
conf('busca liga depois de abrirCentral', pos('ligarBuscaFuncao({') > pos('const abrirCentral ='));
conf('busca liga depois de abrirMenuRelatorios', pos('ligarBuscaFuncao({') > pos('const abrirMenuRelatorios ='));
conf('sem shorthand que derruba', !balcao.split('\n').some(l => l.includes('ligarBuscaFuncao({ ehDono, veIndicadores, abrirCentral,') && !l.trim().startsWith('function')));
conf('setas preguiçosas', balcao.includes('abrirCentral: () => abrirCentral()') && balcao.includes('abrirMenuRelatorios: (aba, extra) => abrirMenuRelatorios(aba, extra)'));
// Se a busca falhar, explica em popup e o painel segue
conf('busca protegida com popup', /try \{\s*\n\s*ligarBuscaFuncao/.test(balcao) && balcao.includes('A busca de função não carregou agora'));

// Botões principais ligados logo ao desenhar, antes das partes auxiliares
conf('botoes principais cedo', pos('ligarBotoesPrincipaisPainel({ ehDono });') > 0 && pos('ligarBotoesPrincipaisPainel({ ehDono });') < pos('prepararCampainha();'));
conf('produtos ligado cedo', balcao.includes("ligar('btn-produtos', () => abrirGestaoCardapio())"));
conf('botao nunca mudo', balcao.includes("popupPainel('Esta parte não carregou agora"));

// Verificação nunca eterna: prazo, explicação e tentar de novo
conf('vigia verificacao', balcao.includes('vigiarVerificacaoPainel();') && balcao.includes('Não consegui verificar'));
conf('prazo de 12s', balcao.includes('}, 12000);'));
conf('tentar de novo recarrega', balcao.includes('el.onclick = () => location.reload();'));
conf('selo resolvido limpa clique', balcao.includes('el.onclick = null;'));

// Busca de função filtra de verdade
conf('mudar preco acha produtos', buscarFuncoesPainel('mudar preço')[0]?.id === 'produtos');
conf('produtos acha produtos', buscarFuncoesPainel('produtos')[0]?.id === 'produtos');
conf('fechar caixa acha caixa', buscarFuncoesPainel('fechar caixa').some(f => f.id === 'caixa'));
conf('termo sem sentido vazio', buscarFuncoesPainel('xyzqq').length === 0);

console.log(`travamento-v317: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
