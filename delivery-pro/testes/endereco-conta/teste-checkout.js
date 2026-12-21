// "Finalizar pedido" com a conta Google: o endereço principal da conta tem que entrar nos campos, também quando os
// endereços da conta chegam DEPOIS de o cliente abrir o carrinho (21/12/2026: o dono viu nome e WhatsApp, mas não o endereço).
// Código real do js/vitrine.js no navegador (Playwright + Chromium); Firebase, conta Google e servidor de mentira.
// Rodar (na pasta delivery-pro):  node testes/endereco-conta/teste-checkout.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const RAIZ = process.env.RAIZ || path.join(__dirname, '..', '..');
const HOST = 'https://loja.teste';
let passou = 0, falhou = 0;
const ok = (c, nome, x = '') => { console.log(c ? '✔' : '✘ FALHOU', nome, c ? '' : x); if (c) passou++; else { falhou++; process.exitCode = 1; } };
const espera = (ms) => new Promise(r => setTimeout(r, ms));

const FIREBASE_FALSO = `
const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms), seconds: Math.floor(ms / 1000) });
const snapDoc = (path) => ({ id: path.split('/').pop(), exists: () => false, data: () => undefined, ref: { path } });
const snapLista = () => ({ docs: [], empty: true, size: 0, forEach() {}, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } });
const caminho = (a, p) => [a && a.path, ...p].filter(Boolean).join('/');
export const Timestamp = { now: () => ts(Date.now()), fromMillis: ts, fromDate: (d) => ts(+d) };
export class GeoPoint { constructor(a, b) { this.latitude = a; this.longitude = b; } }
export class GoogleAuthProvider { setCustomParameters() {} }
export const EmailAuthProvider = { credential: () => ({}) };
export const browserLocalPersistence = {};
export const initializeApp = () => ({}); export const getApps = () => [];
export const getAuth = () => ({ currentUser: null }); export const onAuthStateChanged = (a, cb) => { setTimeout(() => cb(null), 0); return () => {}; };
export const getFirestore = () => ({}); export const initializeFirestore = () => ({});
export const persistentLocalCache = () => ({}); export const persistentMultipleTabManager = () => ({});
export const doc = (a, ...p) => ({ path: caminho(a, p) }); export const collection = (a, ...p) => ({ path: caminho(a, p) });
export const query = (c) => c; export const where = () => ({}); export const orderBy = () => ({}); export const limit = () => ({}); export const documentId = () => ''; export const startAfter = () => ({});
export const getDoc = async (r) => snapDoc(r.path); export const getDocFromCache = getDoc; export const getDocFromServer = getDoc;
export const getDocs = async () => snapLista(); export const getDocsFromServer = getDocs; export const getDocsFromCache = getDocs; export const disableNetwork = async () => {}; export const enableNetwork = async () => {}; export const limitToLast = () => ({}); export const and = () => ({}); export const or = () => ({}); export const getCountFromServer = async () => ({ data: () => ({ count: 0 }) });
export const onSnapshot = (r, a, b) => () => {};
const nada = async () => ({}); export const addDoc = nada; export const setDoc = nada; export const updateDoc = nada; export const runTransaction = async () => null;
export const writeBatch = () => ({ set() {}, update() {}, delete() {}, commit: nada });
export const serverTimestamp = () => ts(Date.now()); export const arrayUnion = (...x) => x; export const arrayRemove = (...x) => x; export const increment = (n) => n; export const deleteField = () => null;
${['createUserWithEmailAndPassword', 'reauthenticateWithCredential', 'reauthenticateWithPopup', 'sendPasswordResetEmail', 'signInWithEmailAndPassword', 'signInWithPopup', 'signInWithRedirect', 'signOut', 'updateCurrentUser', 'setPersistence', 'getRedirectResult'].map(n => `export const ${n} = nada;`).join('\n')}
`;
// Conta Google de mentira: os endereços chegam depois de window.__ATRASO ms (como o /api/conta no 4G)
const CONTA_FALSA = `
const u = { uid: 'ana', displayName: 'Ana Teste', email: 'ana@t', getIdToken: async () => 't' };
export const contaAtual = () => u;
export const onConta = (cb) => { setTimeout(() => cb(u), 0); return () => {}; };
export const cabecalhoConta = async () => ({});
export const enderecosConta = async () => { await new Promise(r => setTimeout(r, window.__ATRASO || 0)); return window.__ENDERECOS; };
export const beneficiosConta = async () => ({ whatsapp: '11987654321' });
export const acessosConta = async () => ({});
export const linksTrabalho = () => []; export const ligarLinksTrabalho = () => {};
export const entrarComAviso = async () => {}; export const abrirMinhaConta = async () => {};
export const botaoGoogle = () => ''; export const desenhoBotaoConta = () => 'Ana';
export const irParaTrabalho = async () => {}; export const entrarGoogle = async () => {}; export const sair = async () => {}; export const sairDeTudo = async () => {}; export const htmlCarteirinha = () => '';
`;
const LOJA = { nome: 'Loja Teste', plano: 'pro', assinaturaStatus: 'ativa', localizacao: { lat: -23.55, lng: -46.63 }, frete: { modo: 'fixo', fixoCentavos: 700, raioMaxKm: 50 }, corPrimaria: '#e11d48' };
const CARDAPIO = { categorias: [{ id: 'c1', nome: 'Pizzas' }], produtos: [{ id: 'p1', categoriaId: 'c1', nome: 'Mussarela', precoCentavos: 4000, ativo: true }] };
const CASA = { apelido: 'Casa', principal: true, endereco: 'Rua Casemiro de Abreu, 48 - Cruz das Almas',
  campos: { cep: '08940000', rua: 'Rua Casemiro de Abreu', numero: '48', bairro: 'Cruz das Almas', compl: '', cidade: 'Biritiba Mirim', uf: 'SP', tipoLocal: 'casa' },
  destino: { lat: -23.5863181, lng: -46.0428028 } };
const PAGINA = (atraso) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/css/design-tokens.css"><link rel="stylesheet" href="/css/styles.css"></head>
<body><div id="app-root"></div><script>
window.__ATRASO = ${atraso}; window.__ENDERECOS = ${JSON.stringify([CASA])};
window.__APPSTATE = { lojaId: 'L1', slug: 'loja-teste', lojaDados: ${JSON.stringify(LOJA)},
  pacoteVitrine: { lojaId: 'L1', cardapio: ${JSON.stringify(CARDAPIO)}, estado: null, extra: {} } };
try { localStorage.setItem('carrinho_L1', JSON.stringify([{ produtoId: 'p1', nome: 'Mussarela', quantidade: 1, unitarioCentavos: 4000, selecoes: {} }])); } catch (_) {}
</script>
<script type="module">
import('/js/vitrine.js').then(m => m.iniciarVitrine()).catch(e => { window.__erroInicio = String(e && e.stack || e); });
</script></body></html>`;

(async () => {
  const nav = await chromium.launch();
  const abrir = async (atraso) => {
    const ctx = await nav.newContext({ viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage(); p.setDefaultTimeout(4000);
    const erros = []; p.on('pageerror', e => erros.push(e.message));
    await p.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === 'www.gstatic.com') return route.fulfill({ contentType: 'application/javascript', body: FIREBASE_FALSO });
      if (u.origin === HOST) {
        if (u.pathname === '/js/router.js') return route.fulfill({ contentType: 'application/javascript', body: 'export const AppState = window.__APPSTATE; export function navegar() {}' });
        if (u.pathname === '/js/conta-cliente.js') return route.fulfill({ contentType: 'application/javascript', body: CONTA_FALSA });
        if (u.pathname === '/loja-teste') return route.fulfill({ contentType: 'text/html', body: PAGINA(atraso) });
        const arq = path.join(RAIZ, u.pathname);
        if (fs.existsSync(arq) && fs.statSync(arq).isFile()) return route.fulfill({ path: arq, contentType: arq.endsWith('.js') ? 'application/javascript' : arq.endsWith('.css') ? 'text/css' : undefined });
        if (u.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'application/json', body: '{}' });
        return route.fulfill({ status: 404, body: '' });
      }
      return route.fulfill({ status: 404, body: '' }); // mapas, fontes etc.: nada sai do computador
    });
    await p.goto(HOST + '/loja-teste');
    await p.waitForSelector('#barra-carrinho');
    const e = await p.evaluate(() => window.__erroInicio); if (e) throw new Error(e);
    return { p, ctx, erros };
  };
  const rua = (p) => p.evaluate(() => (document.getElementById('chk-rua') || {}).value || '');

  // 1) Endereços já chegaram antes de abrir o carrinho
  let { p, ctx, erros } = await abrir(0);
  await espera(300);
  await p.click('#barra-carrinho'); await p.waitForSelector('#chk-rua', { state: 'attached' });
  ok(await rua(p) === 'Rua Casemiro de Abreu', 'endereço da conta já carregado: rua preenchida', await rua(p));
  ok(await p.evaluate(() => document.getElementById('chk-numero').value) === '48', 'número preenchido');
  ok(await p.evaluate(() => document.getElementById('chk-nome').value) === 'Ana Teste', 'nome da conta preenchido');
  ok(!erros.length, 'sem erro na página', erros.join(' | '));
  await ctx.close();

  // 2) Abriu o carrinho ANTES de os endereços chegarem (o caso do dono)
  ({ p, ctx, erros } = await abrir(1500));
  await p.click('#barra-carrinho'); await p.waitForSelector('#chk-rua', { state: 'attached' });
  ok(await rua(p) === '', 'antes de chegar: rua ainda vazia');
  await espera(1800);
  ok(await rua(p) === 'Rua Casemiro de Abreu', 'endereço chegou com o carrinho aberto: rua preenchida', await rua(p));
  ok(await p.evaluate(() => document.getElementById('chk-bairro').value) === 'Cruz das Almas', 'bairro preenchido');
  ok(!erros.length, 'sem erro na página', erros.join(' | '));
  await ctx.close();

  // 3) Abriu e fechou antes de chegar; abriu de novo depois
  ({ p, ctx, erros } = await abrir(1200));
  await p.click('#barra-carrinho'); await p.waitForSelector('#chk-rua', { state: 'attached' });
  await p.click('#fechar-checkout');
  await espera(1500);
  await p.click('#barra-carrinho'); await p.waitForSelector('#chk-rua', { state: 'attached' });
  ok(await rua(p) === 'Rua Casemiro de Abreu', 'fechou e abriu de novo: rua preenchida', await rua(p));
  await ctx.close();

  // 4) Começou a digitar outro endereço antes de chegar: não apaga o que a pessoa digitou
  ({ p, ctx, erros } = await abrir(1200));
  await p.click('#barra-carrinho'); await p.waitForSelector('#chk-rua', { state: 'attached' });
  await p.fill('#chk-rua', 'Rua Que Eu Digitei');
  await espera(1500);
  ok(await rua(p) === 'Rua Que Eu Digitei', 'digitou antes: o que digitou fica', await rua(p));
  await ctx.close();

  await nav.close();
  console.log(`\n${passou} de ${passou + falhou} ok`);
})().catch(e => { console.error(e); process.exit(1); });
