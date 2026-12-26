// v328: Exceções — dia final inteiro, filtro na hora, detalhe tocável,
// "já conferi" com ação nomeada, códigos traduzidos, sobra x falta,
// resumo com dinheiro em risco, gravidade, busca do painel e largura.
// node testes/excecoes-v328/teste.mjs
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
let ok = 0, falhas = 0;
const conf = (n, c, extra = '') => { if (c) ok++; else { falhas++; console.log('❌', n, extra); } };
const ler = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
conf('sw v328', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v328';"));
const admin = ler('js/pdv-admin.js'), css = ler('css/styles.css'), worker = ler('worker/index.js');
const frete = ler('js/frete.js'), balcao = ler('js/balcao.js');

// --- Servidor: período de verdade (funções puras exportadas do Worker) ---
let w = worker;
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now() / 1000) };\n');
w += '\nexport { periodoExcecoes, noPeriodoExcecoes };\n';
const arq = join(mkdtempSync(join(tmpdir(), 'v328-')), 'worker.mjs');
writeFileSync(arq, w);
const { periodoExcecoes, noPeriodoExcecoes } = await import(arq);
// Só hoje (26/12, America/Sao_Paulo = UTC-3): de 03:00Z de 26/12 até 03:00Z de 27/12
const deHoje = Date.parse('2026-12-26T03:00:00Z'), ateHoje = Date.parse('2026-12-27T03:00:00Z');
const agora = Date.parse('2026-12-26T12:32:00Z');
const p1 = periodoExcecoes(deHoje, ateHoje, agora);
conf('só-hoje mantém o dia inteiro', p1.deMs === deHoje && p1.ateMs === ateHoje, JSON.stringify(p1));
const pinHoje = Date.parse('2026-12-26T11:04:00Z'); // PIN errado das 08:04
conf('PIN errado de hoje entra no só-hoje', noPeriodoExcecoes(pinHoje, p1.deMs, p1.ateMs));
conf('23:59 do dia final entra', noPeriodoExcecoes(ateHoje - 1000, p1.deMs, p1.ateMs));
conf('virada do dia seguinte não entra', !noPeriodoExcecoes(ateHoje, p1.deMs, p1.ateMs));
conf('ontem não entra no só-hoje', !noPeriodoExcecoes(deHoje - 1000, p1.deMs, p1.ateMs));
// Cliente antigo (23:59:59.999) também inclui o dia final
const p2 = periodoExcecoes(deHoje, ateHoje - 1, agora);
conf('cliente antigo 23:59:59.999 inclui o dia final', noPeriodoExcecoes(pinHoje, p2.deMs, p2.ateMs) && noPeriodoExcecoes(ateHoje - 1000, p2.deMs, p2.ateMs));
conf('período limitado a 62 dias', periodoExcecoes(ateHoje - 100 * 86400000, ateHoje, agora).deMs === ateHoje - 62 * 86400000);
conf('logs não somem em silêncio', worker.includes('logsFalhou') && worker.includes("console.error('excecoes logs'"));
conf('critério escrito na resposta', worker.includes('incluindo o dia final inteiro (00:00 até 23:59)'));
// Já conferi no servidor: ação nomeada, histórico, auditoria, só dono/gerente
conf('ação excecaoConferida', worker.includes("acao === 'excecaoConferida'"));
conf('exige ação nomeada', worker.includes('Escreva o que você conferiu ou fez'));
conf('guarda histórico e reabre', worker.includes('excecoesConferidas') && worker.includes("modo: 'reabrir'") || worker.includes("corpo.modo === 'reabrir'"));
conf('conferida entra na auditoria', worker.includes("'EXCECAO_CONFERIDA'") && worker.includes("acao: 'EXCECAO_CONFERIDA'"));
conf('conferidas voltam na lista', worker.includes('conferidas, logsFalhou'));

// --- Tela: filtro na hora, atalhos, tipo/pessoa/busca ---
conf('atalhos Hoje/7 dias/Mês', admin.includes('data-atalho="hoje"') && admin.includes('data-atalho="mes"'));
conf('sem botão Buscar gigante', !admin.includes('data-buscar>🔎 Buscar'));
conf('data atualiza na hora', admin.includes("['[data-de]', '[data-ate]'].forEach"));
conf('filtro tipo e quem', admin.includes('data-tipo') && admin.includes('data-quem') && admin.includes('popularFiltros'));
conf('busca por texto', admin.includes('data-busca') && admin.includes('semAcento(it.titulo'));
conf('dia final inteiro no pedido', admin.includes('ateMs: ateDia.getTime() + 86400000'));
conf('critério escrito na tela', admin.includes('incluindo o dia final inteiro'));
conf('mostrar conferidas', admin.includes('data-mostrar-conferidas'));
// Resumo + gravidade
conf('resumo pendentes/conferidas/risco', admin.includes('Pendentes de conferir') && admin.includes('Dinheiro em risco') && admin.includes('riscoDe'));
conf('ordem por gravidade', admin.includes('grav') && admin.includes('porSecao') && admin.includes("['aDevolver', 1,") && admin.includes("['pinErrado', 2,"));
// Item tocável, detalhe, caminhos e já conferi
conf('item tocável com detalhe', admin.includes('data-ex=') && admin.includes('detalheExcecao(it)'));
conf('detalhe leva ao fechamento/auditoria/caixas', admin.includes('data-ver-fechamento') && admin.includes('data-ver-auditoria') && admin.includes('data-ver-caixas') && admin.includes('data-voltar-excecoes'));
conf('já conferi com ação nomeada', admin.includes('✔ Já conferi') && admin.includes('O que você conferiu ou fez?') && admin.includes("acao: 'excecaoConferida'"));
conf('conferida continua visível', admin.includes('ex-conferida-selo') && admin.includes('continua na lista como conferida'));
conf('sem prompt/confirm nativo', !/\bprompt\(|\bconfirm\(/.test(admin));
// Códigos traduzidos e sobra x falta
conf('códigos crus traduzidos', admin.includes('contagemMudou:') && admin.includes('cartaoContado:') && admin.includes('traduzirCru'));
conf('sobra x falta com cor', admin.includes('sobrou ${reais(dif)} (a mais na gaveta)') && admin.includes('faltou ${reais(-dif)} (a menos na gaveta)') && css.includes('.ex-falta') && css.includes('.ex-sobra'));
conf('seção falta e sobra', admin.includes('Caixa que não bateu (falta e sobra)'));
// Largura
conf('lista usando a largura', css.includes('.ex-lista') && css.includes('grid-template-columns: repeat(2, minmax(0, 1fr))') && css.includes('.ex-resumo'));
// Busca do painel acha Exceções (função pura do frete.js)
conf('exceções na busca de função', frete.includes("id: 'excecoes'") && balcao.includes("excecoes: () => ehDono ? abrirMenuRelatorios('excecoes')"));
const freteMod = await import(new URL('../../js/frete.js', import.meta.url));
conf('buscar "exceções" acha', freteMod.buscarFuncoesPainel('exceções')[0]?.id === 'excecoes');
conf('buscar "pin errado" acha exceções', freteMod.buscarFuncoesPainel('pin errado').some(f => f.id === 'excecoes'));
console.log(`excecoes-v328: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
