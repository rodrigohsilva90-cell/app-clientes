// v321: tela Equipe — Remover com popup na tela (antes confirm() nativo =
// botão mudo), desativar/reativar, presença, dono-entregando sem duplicar,
// permissões por pessoa e papéis genéricos por módulo (sem presumir ramo).
// node testes/equipe-v321/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const equipe = ler('js/equipe.js'), balcao = ler('js/balcao.js'), worker = ler('worker/index.js'),
  css = ler('css/styles.css'), sw = ler('sw.js'), rules = ler('firestore.rules');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v321', sw.includes("const CACHE_NAME = 'delivery-pro-v327';"));
const f = await import(new URL('../../js/frete.js', import.meta.url));

// Contagem: dono entregando e desativado não inflam
const pessoas = [
  { uid: 'dono1', tipo: 'equipe', papel: 'dono' },
  { uid: 'dono1', tipo: 'entregadores', papel: 'entregador' },
  { uid: 'a', tipo: 'equipe', papel: 'balcao' },
  { uid: 'b', tipo: 'equipe', papel: 'balcao', desativado: true },
  { uid: 'c', tipo: 'entregadores', papel: 'entregador' },
  { uid: 'd', tipo: 'entregadores', papel: 'entregador', desativado: true }
];
const cont = f.contagemEquipe(pessoas, 'dono1');
conf('contagem sem duplicar dono nem desativado', cont.funcionarios === 1 && cont.entregadores === 1 && cont.desativados === 2);

// Permissões padrão e gravadas
conf('permissoes balcao padrao', (() => { const p = f.permissoesPadraoEquipe('balcao'); return p.caixa && p.estoque && !p.produtos && !p.financeiro; })());
conf('permissoes gerente', f.permissoesPadraoEquipe('balcao', true).financeiro === true);
conf('permissoes gravadas vencem', f.permissoesDaPessoa({ papel: 'balcao', permissoes: { produtos: true, caixa: false } }).produtos === true
  && f.permissoesDaPessoa({ papel: 'balcao', permissoes: { produtos: true, caixa: false } }).caixa === false);
conf('dono tudo', Object.values(f.permissoesDaPessoa({ papel: 'dono', permissoes: { caixa: false } })).every(Boolean));

// Papéis por módulo, genéricos
conf('sem mesas nao oferece mesas', !f.papeisDisponiveisEquipe({ mesas: false, separacao: true, entrega: true }).includes('garcom'));
conf('com mesas oferece', f.papeisDisponiveisEquipe({ mesas: true }).includes('garcom'));
conf('sem separacao nao oferece preparo', !f.papeisDisponiveisEquipe({ separacao: false }).includes('cozinha'));

// Presença
const agora = Date.now();
conf('presenca online', f.estadoPresenca(agora - 60000, agora).online === true);
conf('presenca visto ha minutos', /visto há 10 min/.test(f.estadoPresenca(agora - 10 * 60000, agora).texto));
conf('presenca sem registro', f.estadoPresenca(0, agora).online === false);

// Tela: sem confirm/prompt, popup, desativar, presença, permissões, largura
conf('remover sem confirm nativo', !/[^.]confirm\(/.test(equipe.replace(/\/\/.*$/gm, '')) && equipe.includes('confirmarEquipe') && equipe.includes('data-remover'));
conf('popup foco seguro', equipe.includes('data-eq-escolha="cancelar"'));
conf('desativar e reativar na tela', equipe.includes('data-desativar') && equipe.includes('data-reativar') && equipe.includes('não conta no limite'));
conf('presenca e turno na tela', equipe.includes('presencaEquipe') && equipe.includes('estadoPresenca') && equipe.includes('caixa aberto'));
conf('dono um cartao so', equipe.includes('donoEntrega') && equipe.includes('também entrega'));
conf('permissoes na tela e cadastro', equipe.includes('data-eq-permissoes') && equipe.includes('data-desfazer-perm') && equipe.includes("acao: 'permissoes'"));
conf('interruptor confirma', equipe.includes('ligarInterruptor'));
conf('papeis por modulo na tela', equipe.includes('papeisDisponiveisEquipe({ mesas: salaoLigado(), separacao: kdsLiberado()'));
conf('sem nome de ramo na tela', !/pet shop|hamburgueria|restaurante/i.test(equipe));
conf('janela larga', css.includes('.cfg-janela.eq-janela') && equipe.includes('eq-janela'));

// Servidor: desativado, permissões, PIN único, limites
conf('servidor desativar', worker.includes("corpo.acao === 'desativar'") && worker.includes('MSG_DESATIVADO'));
conf('servidor permissoes', worker.includes("corpo.acao === 'permissoes'") && worker.includes('permissoesDaPessoaSrv'));
conf('servidor produtos por permissao', worker.includes('ctxEq.permissoes.produtos'));
conf('servidor estoque por permissao', worker.includes('ctxEq.permissoes.estoque'));
conf('servidor pin unico', worker.includes('Esse PIN já é de outra pessoa'));
conf('servidor limite sem desativado/dono', worker.includes('p.desativado !== true && p.id !== donoUid'));
conf('aviso combinado sem dono', balcao.includes('!p.ehDono && !p.desativado'));
conf('presenca ligada', balcao.includes('ligarPresencaEquipe') && ler('js/motoboy.js').includes('ligarPresencaEquipe'));
conf('regras presenca e desativado', rules.includes('presencaEquipe') && rules.includes("get('desativado', false) != true"));

console.log(`equipe-v321 total: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
