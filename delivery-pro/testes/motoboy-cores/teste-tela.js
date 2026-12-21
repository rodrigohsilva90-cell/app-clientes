// App do motoboy com a cor da loja amarela (#ffff00), claro e noite: nenhuma letra com contraste abaixo de 3:1. Código real do js/motoboy.js
// no navegador (Playwright + Chromium). Firebase e servidor de mentira: nada sai do computador.
// Rodar (na pasta delivery-pro):  node testes/motoboy-cores/teste-tela.js   (ST=aguardando_acerto testa o turno encerrado)
// Fotos: FOTOS=/pasta node testes/motoboy-cores/teste-tela.js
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
const snapLista = () => ({ docs: [], empty: true, size: 0, forEach() {}, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } });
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
export const getDocs = async () => snapLista(); export const getDocsFromServer = async () => snapLista(); export const getDocsFromCache = async () => snapLista(); export const disableNetwork = async () => {}; export const enableNetwork = async () => {}; export const limitToLast = () => ({}); export const and = () => ({}); export const or = () => ({}); export const getCountFromServer = async () => ({ data: () => ({ count: 0 }) });
export const onSnapshot = (r, a, b) => { const cb = typeof a === 'function' ? a : b; setTimeout(() => { try { cb(r && r.path && r.path.split('/').length % 2 === 0 ? snapDoc(r.path) : snapLista()); } catch (e) { console.error(e); } }, 0); return () => {}; };
const nada = async () => ({}); export const addDoc = nada; export const setDoc = nada; export const updateDoc = nada; export const runTransaction = async () => null;
export const writeBatch = () => ({ set() {}, update() {}, delete() {}, commit: nada });
export const serverTimestamp = () => ts(Date.now()); export const arrayUnion = (...x) => x; export const arrayRemove = (...x) => x; export const increment = (n) => n; export const deleteField = () => null;
${['createUserWithEmailAndPassword', 'reauthenticateWithCredential', 'reauthenticateWithPopup', 'sendPasswordResetEmail', 'signInWithEmailAndPassword', 'signInWithPopup', 'signInWithRedirect', 'signOut', 'updateCurrentUser', 'setPersistence'].map(n => `export const ${n} = nada;`).join('\n')}
`;

const ROUTER_FALSO = `export const AppState = window.__APPSTATE;`;
const PAGINA = (modo) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/css/design-tokens.css"><link rel="stylesheet" href="/css/styles.css"></head>
<body><div id="app-root"></div><script>
window.__DADOS = { 'lojas/L1/entregadores/u-moto': { nome: 'Rodrigo', telefone: '' } };
window.__AUTH = { currentUser: { uid: 'u-moto', displayName: 'Rodrigo', email: 'x@t', photoURL: ${JSON.stringify(process.env.FOTO_GOOGLE ? 'https://lh3.googleusercontent.com/a/foto-teste' : '')} || null, getIdToken: async () => 't' } };
window.__APPSTATE = { lojaId: 'L1', slug: 'la-dolce-massa', papelLoja: 'motoboy', lojaDados: { nome: 'La dolce massa', corPrimaria: '#ffff00', plano: 'pro', localizacao: { lat: -23.55, lng: -46.63 }, repasse: { tipo: 'fixo', porEntregaCentavos: 500 } } };
try { localStorage.setItem('mb_tema', '${modo}'); } catch (_) {}
</script>
<script type="module">
import { aplicarTema } from '/js/tema.js';
aplicarTema(window.__APPSTATE.lojaDados, null);
import('/js/motoboy.js').then(m => m.iniciarMotoboy()).catch(e => { window.__erroInicio = String(e && e.stack || e); });
</script></body></html>`;
const ACERTO = { entregas: 1, dinheiroRecebidoCentavos: 9510, fundoTrocoCentavos: 0, cartaoCentavos: 0, receberCentavos: 500, devolverCentavos: 9510, corridas: [{ id: 'p1', numero: 12, bairro: 'Centro', repasseCentavos: 500, dinheiroCentavos: 9510 }], diasTrabalhados: 1, status: process.env.ST || 'aberto', diariaCentavos: 0, somaCorridasCentavos: 500, caixaEscolhido: { turnoId: 'T2', nome: 'Caixa 02', operadorNome: 'Clea' }, entregaCaixa: { turnoId: 'T2', nome: 'Caixa 02', operadorNome: 'Clea', status: 'aguardando', dinheiroCentavos: 9510, cartaoCentavos: 0 } };
(async () => {
  const nav = await chromium.launch();
  for (const modo of (process.env.MODOS || 'claro,noite').split(',')) {
    const ctx = await nav.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    const p = await ctx.newPage(); p.setDefaultTimeout(3000); const erros = []; p.on('console', m => { if (m.type() === 'error' && !(process.env.FOTO_GOOGLE === 'quebrada' && /404/.test(m.text()))) erros.push('console: ' + m.text()); }); p.on('requestfailed', r => erros.push('falhou ' + r.url()));
    p.on('pageerror', e => erros.push(e.message));
    await p.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.hostname.endsWith('googleusercontent.com')) return process.env.FOTO_GOOGLE === 'quebrada' ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#2563eb"/><circle cx="5" cy="4" r="2" fill="#fde68a"/><rect x="2" y="7" width="6" height="3" fill="#fde68a"/></svg>' });
      if (u.hostname === 'www.gstatic.com') return route.fulfill({ contentType: 'application/javascript', body: FIREBASE_FALSO });
      if (u.origin === HOST) {
        if (u.pathname === '/js/router.js') return route.fulfill({ contentType: 'application/javascript', body: ROUTER_FALSO });
        if (u.pathname === '/la-dolce-massa/motoboy') return route.fulfill({ contentType: 'text/html', body: PAGINA(modo) });
        const arq = path.join(RAIZ, u.pathname);
        if (fs.existsSync(arq) && fs.statSync(arq).isFile()) return route.fulfill({ path: arq, contentType: arq.endsWith('.js') ? 'application/javascript' : arq.endsWith('.css') ? 'text/css' : undefined });
        if (u.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(ACERTO) });
        return route.fulfill({ status: 404, body: '' });
      }
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(ACERTO) });
    });
    await p.goto(HOST + '/la-dolce-massa/motoboy'); await espera(1500);
    const erroIni = await p.evaluate(() => window.__erroInicio || ''); if (erroIni) erros.push(erroIni);
    for (const aba of (process.env.ABAS || 'fila,rota,hoje,acerto').split(',')) {
      await p.click(`[data-aba="${aba}"]`).catch(() => {}); await espera(700);
      if (FOTOS) await p.screenshot({ path: `${FOTOS}/${modo}-${aba}.png`, fullPage: true });
    }
    // Procura texto com pouco contraste
    const ruins = await p.evaluate(() => {
      const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
      const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
      const fundo = (el) => { while (el) { const c = getComputedStyle(el).backgroundColor; const v = rgb(c); if (v.length >= 3 && (v[3] === undefined || v[3] > .5)) return v; el = el.parentElement; } return [255, 255, 255]; };
      const out = [];
      document.querySelectorAll('body *').forEach(el => {
        if (!el.offsetParent || ![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
        const c = rgb(getComputedStyle(el).color), b = fundo(el);
        const L1 = lum(c), L2 = lum(b); const r = (Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05);
        if (r < 3) out.push(`${r.toFixed(2)} ${el.className || el.tagName} "${el.textContent.trim().slice(0, 40)}" cor ${getComputedStyle(el).color} fundo ${b}`);
      });
      return out.slice(0, 30);
    });
    ok(!ruins.length && !erros.length, `${modo} (${process.env.ST || 'aberto'}): nenhuma letra difícil de ler${ruins.length ? '\n   ' + ruins.join('\n   ') : ''}${erros.length ? ' | ' + erros.join(' | ') : ''}`);
    await ctx.close();
  }
  await nav.close();
  console.log(`\n${passou} passaram, ${falhou} falharam`);
})().catch(e => { console.error(e); process.exit(1); });
