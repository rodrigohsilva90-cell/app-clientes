// Tela inicial do painel (botões 💰 Financeiro e fluxo / 🏪 Operação da loja), código real do js/balcao.js
// no navegador (Playwright + Chromium). Firebase e servidor de mentira: nada sai do computador.
// Rodar (na pasta delivery-pro):  node testes/painel-inicio/teste-tela.js
// Fotos: FOTOS=/pasta node testes/painel-inicio/teste-tela.js   ·   Outra cópia do app: RAIZ=/outra/delivery-pro ...
// SO_FOTOS=1 só tira as fotos (para a cópia antiga, que não tem os botões novos).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const RAIZ = process.env.RAIZ || path.join(__dirname, '..', '..');
const FOTOS = process.env.FOTOS || '';
const HOST = 'https://painel.teste';
let passou = 0, falhou = 0;
const ok = (c, nome) => { console.log(c ? '✔' : '✘ FALHOU', nome); if (c) passou++; else { falhou++; process.exitCode = 1; } };
const espera = (ms) => new Promise(r => setTimeout(r, ms));

// Firebase de mentira: todas as funções que o app importa. Documentos vêm de window.__DADOS (caminho → dados).
const NOMES = 'EmailAuthProvider GeoPoint GoogleAuthProvider Timestamp addDoc arrayUnion arrayRemove increment deleteField collection createUserWithEmailAndPassword doc getApps getAuth getDoc getDocFromCache getDocFromServer getDocs getFirestore initializeApp initializeFirestore onAuthStateChanged onSnapshot orderBy limit persistentLocalCache persistentMultipleTabManager query reauthenticateWithCredential reauthenticateWithPopup runTransaction sendPasswordResetEmail serverTimestamp setDoc signInWithEmailAndPassword signInWithPopup signInWithRedirect signOut updateCurrentUser updateDoc where writeBatch documentId startAfter getCountFromServer setPersistence browserLocalPersistence'.split(' ');
const FIREBASE_FALSO = `
const D = () => window.__DADOS || {};
const caminho = (a, p) => [a && a.path, ...p].filter(Boolean).join('/');
const snapDoc = (path) => ({ id: path.split('/').pop(), exists: () => path in D(), data: () => (D()[path] ? { ...D()[path] } : undefined), ref: { path } });
const snapLista = () => ({ docs: [], empty: true, size: 0, forEach() {}, docChanges: () => [] });
const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms), seconds: Math.floor(ms / 1000) });
export const Timestamp = { now: () => ts(Date.now()), fromMillis: ts, fromDate: (d) => ts(+d) };
export class GeoPoint { constructor(a, b) { this.latitude = a; this.longitude = b; } }
export class GoogleAuthProvider { setCustomParameters() {} }
export const EmailAuthProvider = { credential: () => ({}) };
export const browserLocalPersistence = {};
export const initializeApp = () => ({}); export const getApps = () => [];
export const getAuth = () => window.__AUTH; export const onAuthStateChanged = (a, cb) => { setTimeout(() => cb(window.__AUTH.currentUser), 0); return () => {}; };
export const getFirestore = () => ({}); export const initializeFirestore = () => ({});
export const persistentLocalCache = () => ({}); export const persistentMultipleTabManager = () => ({});
export const doc = (a, ...p) => ({ path: caminho(a, p) }); export const collection = (a, ...p) => ({ path: caminho(a, p) });
export const query = (c) => c; export const where = () => ({}); export const orderBy = () => ({}); export const limit = () => ({}); export const documentId = () => ''; export const startAfter = () => ({});
export const getDoc = async (r) => snapDoc(r.path); export const getDocFromCache = async (r) => snapDoc(r.path); export const getDocFromServer = async (r) => snapDoc(r.path);
export const getDocs = async () => snapLista(); export const getCountFromServer = async () => ({ data: () => ({ count: 0 }) });
export const onSnapshot = (r, a, b) => { const cb = typeof a === 'function' ? a : b; setTimeout(() => { try { cb(r && r.path && r.path.split('/').length % 2 === 0 ? snapDoc(r.path) : snapLista()); } catch (e) { console.error(e); } }, 0); return () => {}; };
const nada = async () => ({}); export const addDoc = nada; export const setDoc = nada; export const updateDoc = nada; export const runTransaction = async () => null;
export const writeBatch = () => ({ set() {}, update() {}, delete() {}, commit: nada });
export const serverTimestamp = () => ts(Date.now()); export const arrayUnion = (...x) => x; export const arrayRemove = (...x) => x; export const increment = (n) => n; export const deleteField = () => null;
${['createUserWithEmailAndPassword', 'reauthenticateWithCredential', 'reauthenticateWithPopup', 'sendPasswordResetEmail', 'signInWithEmailAndPassword', 'signInWithPopup', 'signInWithRedirect', 'signOut', 'updateCurrentUser', 'setPersistence'].map(n => `export const ${n} = nada;`).join('\n')}
`;
const ROUTER_FALSO = `export const AppState = window.__APPSTATE;`;

const PAGINA = (antes) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/css/design-tokens.css"><link rel="stylesheet" href="/css/styles.css"></head>
<body><div id="app-root"></div><script>${antes}</script>
<script type="module">import('/js/balcao.js').then(m => m.iniciarBalcao({})).catch(e => { window.__erroInicio = String(e && e.stack || e); });</script></body></html>`;

// Pessoa: 'dono' | 'gerente' | 'balcao'
function antesDe(pessoa, loja = {}) {
  const uid = 'u-' + pessoa;
  const equipe = pessoa === 'dono' ? { papel: 'dono', nome: 'Rodrigo Silva' } : pessoa === 'gerente' ? { papel: 'balcao', gerente: true, nome: 'Helena Mendes' } : { papel: 'balcao', nome: 'Ana Souza' };
  const lojaDados = { nome: 'Pizzaria Forno Bom', plano: 'pro', assinatura: { status: 'ativa', plano: 'pro' }, planoAte: Date.now() + 30 * 86400000,
    localizacao: { lat: -23.55, lng: -46.63 }, horarios: { seg: [] }, salao: { ativo: true }, balcaoAbreNoCaixa: false, termosAceitos: true, ...loja };
  return `window.__DADOS = ${JSON.stringify({ ['lojas/L1/equipe/' + uid]: equipe, 'lojas/L1/publico/estado': { caixaAberto: false } })};
  window.__AUTH = { currentUser: { uid: ${JSON.stringify(uid)}, displayName: ${JSON.stringify(equipe.nome)}, email: 'x@teste', getIdToken: async () => 't' } };
  window.__APPSTATE = { lojaId: 'L1', slug: 'forno', lojaDados: ${JSON.stringify(lojaDados)} };
  try { localStorage.setItem('dp_campainha_L1', 'nao'); sessionStorage.setItem('dp_painel_L1', '1'); } catch (_) {}`;
}

async function abrir(nav, pessoa, { largura = 390, altura = 844 } = {}) {
  const ctx = await nav.newContext({ viewport: { width: largura, height: altura }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  const erros = [];
  p.on('pageerror', e => erros.push(e.message));
  await p.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === 'www.gstatic.com') return route.fulfill({ contentType: 'application/javascript', body: FIREBASE_FALSO });
    if (u.origin === HOST) {
      if (u.pathname === '/js/router.js') return route.fulfill({ contentType: 'application/javascript', body: ROUTER_FALSO });
      if (u.pathname === '/forno/painel') return route.fulfill({ contentType: 'text/html', body: PAGINA(antesDe(pessoa)) });
      const arq = path.join(RAIZ, u.pathname);
      if (fs.existsSync(arq) && fs.statSync(arq).isFile()) return route.fulfill({ path: arq, contentType: arq.endsWith('.js') ? 'application/javascript' : arq.endsWith('.css') ? 'text/css' : undefined });
      return route.fulfill({ status: 404, body: '' });
    }
    // Servidor da loja (mural, avisos...) e qualquer outra coisa: resposta vazia
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
  });
  await p.goto(HOST + '/forno/painel');
  await p.waitForSelector('.pt-grupo', { timeout: 8000 }).catch(() => {});
  await espera(400);
  return { p, ctx, erros };
}
const textos = (p, sel) => p.$$eval(sel, els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
const botoesDoGrupo = (p, i) => p.$$eval('.pt-ferr-botoes .pt-grade', (gs, i) => [...gs[i].querySelectorAll('.pt-tile')].filter(b => !b.hidden).map(b => (b.querySelector('span') || b).textContent.trim()), i);

(async () => {
  const nav = await chromium.launch();
  for (const pessoa of ['dono', 'gerente', 'balcao']) {
    for (const [tela, opc] of [['celular', {}], ['computador', { largura: 1280, altura: 900 }]]) {
      const { p, ctx, erros } = await abrir(nav, pessoa, opc);
      if (tela === 'celular') await p.evaluate(() => { const d = document.querySelector('.pt-ferramentas'); if (d) d.open = true; });
      if (FOTOS) {
        fs.mkdirSync(FOTOS, { recursive: true });
        const alvo = await p.$('.painel-topo');
        if (alvo) await alvo.screenshot({ path: path.join(FOTOS, `${pessoa}-${tela}.png`) });
      }
      if (process.env.SO_FOTOS) { await ctx.close(); continue; }
      const grupos = await textos(p, '.pt-ferr-botoes .pt-grupo');
      const fin = await botoesDoGrupo(p, 0), op = await botoesDoGrupo(p, 1);
      const nome = `${pessoa} (${tela})`;
      ok(!erros.length, `${nome}: painel abre sem erro ${erros.join(' | ')}`);
      if (tela === 'computador') { console.log(`   ${pessoa}: [${grupos[0]}] ${fin.join(', ')}  ·  [${grupos[1]}] ${op.join(', ')}`); await ctx.close(); continue; }
      if (pessoa === 'balcao') {
        ok(grupos[0] === '💰 Caixa' && grupos[1] === '🏪 Operação da loja', `${nome}: grupos "💰 Caixa" e "🏪 Operação da loja"`);
        ok(!fin.includes('Fluxo de caixa') && !(await p.$('#btn-fluxo')), `${nome}: não vê o Fluxo de caixa`);
        ok(!(await p.$('#btn-relatorios')) && !(await p.$('#btn-acertos')) && !(await p.$('#btn-contas')) && !(await p.$('#btn-equipe')), `${nome}: sem Relatórios, Acertos, Contas a pagar e Equipe`);
        ok(fin.includes('Troco ao motoboy'), `${nome}: Troco ao motoboy fica no grupo do caixa`);
        ok(op.includes('Pausar pedidos') && op.includes('Mesas') && op.includes('Motoboys') && op.includes('Estoque'), `${nome}: Operação tem Pausar, Mesas, Motoboys e Estoque`);
      } else {
        ok(grupos[0] === '💰 Financeiro e fluxo' && grupos[1] === '🏪 Operação da loja', `${nome}: grupos "💰 Financeiro e fluxo" e "🏪 Operação da loja"`);
        ok(fin.includes('Central do caixa') && fin.includes('Acertos dos motoboys') && fin.includes('Relatórios'), `${nome}: Financeiro tem Central do caixa, Acertos e Relatórios`);
        ok(op.includes('Troco ao motoboy') && op.includes('Pausar pedidos') && op.includes('Mesas'), `${nome}: Troco ao motoboy, Pausar e Mesas na Operação`);
        if (pessoa === 'dono') {
          ok(fin.includes('Fluxo de caixa') && fin.includes('Contas a pagar'), `${nome}: vê Fluxo de caixa e Contas a pagar`);
          ok(op.includes('Equipe') && op.includes('Configurações'), `${nome}: Equipe e Configurações na Operação`);
          ok(fin.length <= 6, `${nome}: até 6 botões no Financeiro (${fin.length})`);
          await p.click('#btn-fluxo'); await espera(500);
          ok(await p.$eval('[data-sub="fluxo"]', b => b.classList.contains('ativo')).catch(() => false), `${nome}: 📈 Fluxo de caixa abre Relatórios já no fluxo`);
          await p.keyboard.press('Escape'); await espera(200);
          await p.click('#btn-contas'); await espera(500);
          ok(await p.$eval('[data-sub="contas"]', b => b.classList.contains('ativo')).catch(() => false), `${nome}: 🧾 Contas a pagar continua abrindo nas contas`);
          await p.keyboard.press('Escape'); await espera(200);
          await p.click('#btn-equipe'); await espera(500);
          ok(await p.$('.gc-overlay'), `${nome}: 👥 Equipe abre a tela da equipe`);
        } else {
          ok(!(await p.$('#btn-fluxo')) && !(await p.$('#btn-contas')) && !(await p.$('#btn-equipe')), `${nome}: gerente ainda sem Fluxo, Contas a pagar e Equipe (só o dono)`);
        }
        await p.evaluate(() => document.querySelectorAll('.gc-overlay').forEach(o => o.remove()));
        await p.click('#btn-acertos'); await espera(600);
        ok(await p.$('.gc-overlay'), `${nome}: 🤝 Acertos dos motoboys abre a tela dos acertos`);
      }
      await ctx.close();
    }
  }
  await nav.close();
  console.log(`\n${passou} passaram, ${falhou} falharam`);
})().catch(e => { console.error(e); process.exit(1); });
