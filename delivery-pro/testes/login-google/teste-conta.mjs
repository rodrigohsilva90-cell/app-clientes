// Bloco 1 do login (20/12/2026): js/conta-cliente.js sem navegador (Firebase de mentira).
// Rodar da pasta testes/cartao-online (tem os stubs):
//   RAIZ=$(cd ../.. && pwd) node --import ./stubs/registrar.mjs ../login-google/teste-conta.mjs
globalThis.__avisos = [];
const guardado = new Map([['dp_login_recente', '1'], ['origem', 'insta']]);
globalThis.sessionStorage = { clear: () => guardado.clear(), getItem: k => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v), removeItem: k => guardado.delete(k) };
let usuarioCliente = { uid: 'ana', providerData: [{ providerId: 'google.com' }] };
const saidas = [];
let erroPopup = null;
globalThis.__fb = {
  getApps: () => [], initializeApp: () => ({ name: 'cliente' }), getAuth: () => ({ nome: 'cliente', get currentUser() { return usuarioCliente; } }),
  onAuthStateChanged: () => () => {},
  signOut: async (a) => { saidas.push(a && a.nome); if (a && a.nome === 'cliente') usuarioCliente = null; },
  signInWithPopup: async () => { if (erroPopup) { const e = new Error('x'); e.code = erroPopup; throw e; } return { user: usuarioCliente }; },
  signInWithRedirect: async () => {},
  GoogleAuthProvider: class { setCustomParameters() {} }
};
const M = await import(process.env.RAIZ + '/js/conta-cliente.js');
let ok = 0, f = 0;
const c = (n, cond, x = '') => { if (cond) { ok++; console.log('✔', n); } else { f++; console.log('✘', n, x); } };

// Sair de tudo: equipe + cliente + aba limpa
await M.sairDeTudo({ nome: 'equipe' });
c('sair de tudo: sai da conta da equipe', saidas.includes('equipe'), JSON.stringify(saidas));
c('sair de tudo: sai também da conta de cliente', saidas.includes('cliente') && !M.contaAtual(), JSON.stringify(saidas));
c('sair de tudo: limpa o que ficou guardado na aba', guardado.size === 0, [...guardado.keys()].join(','));
let quebrou = false;
try { await M.sairDeTudo(null); } catch (_) { quebrou = true; }
c('sair de tudo sem conta da equipe não quebra', !quebrou);

// E-mail que já tem conta com senha
usuarioCliente = { uid: 'ana', providerData: [{ providerId: 'google.com' }] };
erroPopup = 'auth/account-exists-with-different-credential';
let msg = '';
try { await M.entrarGoogle(); } catch (e) { msg = e.message; }
c('e-mail com conta de outro jeito: mensagem clara', /já tem uma conta com senha/.test(msg) && /outra conta Google/.test(msg), msg);
erroPopup = 'auth/network-request-failed'; msg = '';
try { await M.entrarGoogle(); } catch (e) { msg = e.message; }
c('sem internet continua com a mensagem de antes', /Sem internet/.test(msg), msg);
erroPopup = 'auth/popup-closed-by-user';
c('fechar a janela continua sem erro', (await M.entrarGoogle()) === null);

console.log(`\n${ok} de ${ok + f} ok`);
process.exit(f ? 1 : 0);
