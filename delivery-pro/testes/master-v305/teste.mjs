// v305: /master com sessão de loja era beco sem saída ("botão Entrar no topo"
// inexistente, só Sair). Causa: iniciarMaster não esperava o login carregar.
// node testes/master-v305/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const master = ler('js/master.js'), router = ler('js/router.js'), worker = ler('worker/index.js'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v306', sw.includes("const CACHE_NAME = 'delivery-pro-v330';"));
function pegar(src, nome) { const i = src.indexOf(nome); let j = src.indexOf(') {', i) + 2, n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }
const html = new Function(pegar(master, 'function htmlBloqueioMaster') + '\nreturn htmlBloqueioMaster;')();

// Sem sessão: login direto com botão que existe + voltar
const sem = html(null, 'fofurinhas');
conf('sem sessao: entrar como administrador', sem.includes('id="ms-entrar-admin"') && sem.includes('Entrar como administrador'));
conf('sem sessao: voltar para a loja', sem.includes('href="/fofurinhas/painel"') && sem.includes('Voltar para a loja'));
conf('sem sessao: sem mandar clicar em botao inexistente', !sem.includes('botão "Entrar" no topo'));

// Sessão de loja (sem admin): mostra quem está logado + trocar de conta + voltar
const loja = html({ email: 'loja@exemplo.com' }, 'fofurinhas');
conf('sessao loja: mostra quem esta logado', loja.includes('loja@exemplo.com') && loja.includes('não é de administrador'));
conf('sessao loja: trocar de conta', loja.includes('id="ms-trocar-conta"') && loja.includes('Trocar de conta / Entrar como administrador'));
conf('sessao loja: voltar para a loja', loja.includes('href="/fofurinhas/painel"'));
conf('sessao loja: email escapado', html({ email: '<b>x</b>@e.com' }, null).includes('&lt;b&gt;'));
conf('sem slug: voltar para o inicio', html({ email: 'a@b.com' }, null).includes('Voltar para o início'));

// Causa: espera o login antes de decidir; 403 cai na tela com caminho
conf('espera authStateReady', master.includes('await auth.authStateReady()'));
conf('403 mostra bloqueio com caminho', master.includes('err.status === 403') && master.includes('mostrarBloqueioMaster(root)'));
conf('trocar faz logout e volta p/ master', master.includes("sessionStorage.setItem('dp_master_login', '1')") && master.includes("window.location.href = '/master'") && master.includes('sairDeTudo(auth)'));

// Router: volta abrindo login, fica no master depois de entrar, alternador só p/ admin
conf('volta abrindo o login', router.includes("sessionStorage.getItem('dp_master_login')") && router.includes('abrirModalLogin();'));
conf('depois de entrar fica no master', router.includes("window.location.pathname === '/master') { window.location.reload(); return; }"));
conf('alternador: master so p/ admin conferido', router.includes("papeis.push('master')") && router.includes('AppState.masterCache') && router.includes("acao: 'souMaster'"));
conf('alternador: nao mostra p/ nao admin', !/papeis\.push\('master'\)\s*;\s*\n\s*const outrasLojas/.test(router));

// Segurança: servidor continua exigindo uid admin
conf('servidor exige MASTER_UIDS', worker.includes("if (!masters.includes(usuario.sub)) throw new ErroPedido('Acesso restrito ao administrador.', 403);"));

console.log(`master-v305: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
