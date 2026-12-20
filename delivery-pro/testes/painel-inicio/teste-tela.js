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
// Resposta de mentira do servidor para o 📈 Fluxo de caixa (fotos)
const FLUXO = { dia: '2026-12-20', hoje: '2026-12-20', caixasAbertos: 1, soDonoOcultos: 0, possiveisDobros: 0, caixasFechados: 1,
  totais: { entradas: 73000, saidas: 29000, sobras: 0, faltas: 1500, saldo: 42500, porMeio: { pix: { entradas: 15000, saidas: 5000 }, cartao: { entradas: 20000, saidas: 0 }, dinheiro: { entradas: 31000, saidas: 24000 }, app: { entradas: 7000, saidas: 0 } } },
  linhas: [
    { tipo: 'interno', categoria: 'Suprimento (reforço de troco)', oque: 'Troco trazido pelo dono', meio: 'dinheiro', valorCentavos: 5000, emMs: Date.UTC(2026, 11, 20, 14, 5), caixa: 'Caixa 1 (turno 4)' },
    { tipo: 'saida', categoria: 'Despesa do caixa', oque: 'Botijão de gás', meio: 'dinheiro', valorCentavos: 12000, emMs: Date.UTC(2026, 11, 20, 15), caixa: 'Caixa 1 (turno 4)' },
    { tipo: 'saida', categoria: 'Despesa do caixa', oque: 'Gelo (Pix da loja)', meio: 'pix', valorCentavos: 5000, emMs: Date.UTC(2026, 11, 20, 15, 30), caixa: 'Caixa 1 (turno 4)' },
    { tipo: 'interno', categoria: 'Sangria (gaveta → cofre)', oque: 'Levado ao cofre', meio: 'dinheiro', valorCentavos: 20000, emMs: Date.UTC(2026, 11, 20, 17), caixa: 'Caixa 1 (turno 4)' },
    { tipo: 'interno', categoria: 'Troco ao motoboy', oque: 'Troco Rui', meio: 'dinheiro', valorCentavos: 3000, emMs: Date.UTC(2026, 11, 20, 21), caixa: 'Caixa 1 (turno 4)', quem: 'Rui', situacao: 'na rua' },
    { tipo: 'saida', categoria: 'Pagamento do motoboy', oque: 'Pagamento motoboy Téo', meio: 'dinheiro', valorCentavos: 12000, emMs: Date.UTC(2026, 11, 21, 1, 10), caixa: 'Caixa 1 (turno 4)', quem: 'Téo' },
    { tipo: 'entrada', categoria: 'Vendas', oque: 'Vendas no Pix · Caixa 1 (turno 4)', meio: 'pix', valorCentavos: 15000, emMs: Date.UTC(2026, 11, 21, 2), caixa: 'Caixa 1 (turno 4)' },
    { tipo: 'entrada', categoria: 'Vendas', oque: 'Vendas no cartão · Caixa 1 (turno 4)', meio: 'cartao', valorCentavos: 20000, emMs: Date.UTC(2026, 11, 21, 2), caixa: 'Caixa 1 (turno 4)' },
    { tipo: 'entrada', categoria: 'Vendas', oque: 'Vendas em dinheiro · Caixa 1 (turno 4)', meio: 'dinheiro', valorCentavos: 31000, emMs: Date.UTC(2026, 11, 21, 2), caixa: 'Caixa 1 (turno 4)' },
    { tipo: 'entrada', categoria: 'Vendas', oque: 'Vendas pelo iFood · Caixa 1 (turno 4)', meio: 'app', valorCentavos: 7000, emMs: Date.UTC(2026, 11, 21, 2), caixa: 'Caixa 1 (turno 4)' },
    { tipo: 'ajuste', sinal: -1, categoria: 'Falta no caixa', oque: 'Faltou na gaveta ao fechar · Caixa 1 (turno 4)', meio: 'dinheiro', valorCentavos: 1500, emMs: Date.UTC(2026, 11, 21, 2), motivo: 'Troco errado para cliente', autorizou: 'PIN do gerente Gil' }
  ] };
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
    if (u.pathname === '/api/pdv' && /fluxoDia/.test(route.request().postData() || '')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(FLUXO) });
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
      if (FOTOS && pessoa === 'dono' && !process.env.SO_FOTOS) {
        await p.click('#btn-fluxo'); await espera(600);
        await p.screenshot({ path: path.join(FOTOS, `fluxo-${tela}.png`), fullPage: tela === 'celular' });
        await p.evaluate(() => document.querySelectorAll('.gc-overlay').forEach(o => o.remove()));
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
        ok(await p.$('#btn-caixa'), `${nome}: o operador do caixa continua com o botão de abrir/fechar`);
        ok(op.includes('Pausar pedidos') && op.includes('Mesas') && op.includes('Motoboys') && op.includes('Estoque'), `${nome}: Operação tem Pausar, Mesas, Motoboys e Estoque`);
      } else {
        ok(grupos[0] === '💰 Financeiro e fluxo' && grupos[1] === '🏪 Operação da loja', `${nome}: grupos "💰 Financeiro e fluxo" e "🏪 Operação da loja"`);
        ok(fin.includes('Central do caixa') && fin.includes('Acertos dos motoboys') && fin.includes('Relatórios'), `${nome}: Financeiro tem Central do caixa, Acertos e Relatórios`);
        ok(!(await p.$('#btn-caixa')), `${nome}: sem o botão de abrir/fechar o caixa (só o operador do caixa abre e fecha)`);
        ok(/operador do caixa abre/.test(await p.$eval('#status-caixa', e => e.textContent).catch(() => '')), `${nome}: o aviso do topo diz que o operador do caixa abre`);
        ok(op.includes('Troco ao motoboy') && op.includes('Pausar pedidos') && op.includes('Mesas'), `${nome}: Troco ao motoboy, Pausar e Mesas na Operação`);
        if (pessoa === 'dono') {
          ok(fin.includes('Fluxo de caixa') && fin.includes('Contas a pagar'), `${nome}: vê Fluxo de caixa e Contas a pagar`);
          ok(op.includes('Equipe') && op.includes('Configurações'), `${nome}: Equipe e Configurações na Operação`);
          ok(fin.length <= 6, `${nome}: até 6 botões no Financeiro (${fin.length})`);
          await p.click('#btn-fluxo'); await espera(500);
          ok(await p.$('.fx-janela [data-mes]'), `${nome}: 📈 Fluxo de caixa abre o fluxo do dia, com o botão do mês`);
          await p.click('.fx-janela [data-mes]'); await espera(600);
          ok(await p.$eval('[data-sub="fluxo"]', b => b.classList.contains('ativo')).catch(() => false), `${nome}: "Ver o mês" abre Relatórios já no fluxo do mês`);
          await p.keyboard.press('Escape'); await espera(200);
          await p.click('#btn-contas'); await espera(500);
          ok(await p.$eval('[data-sub="contas"]', b => b.classList.contains('ativo')).catch(() => false), `${nome}: 🧾 Contas a pagar continua abrindo nas contas`);
          await p.keyboard.press('Escape'); await espera(200);
          await p.click('#btn-equipe'); await espera(500);
          ok(await p.$('.gc-overlay'), `${nome}: 👥 Equipe abre a tela da equipe`);
        } else {
          ok(fin.includes('Fluxo de caixa'), `${nome}: gerente vê o Fluxo de caixa`);
          ok(!(await p.$('#btn-contas')) && !(await p.$('#btn-equipe')), `${nome}: gerente sem Contas a pagar e Equipe (só o dono)`);
          await p.click('#btn-fluxo'); await espera(500);
          ok(await p.$('.fx-janela') && !(await p.$('.fx-janela [data-mes]')), `${nome}: gerente abre o fluxo do dia, sem o mês (que tem as contas do dono)`);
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
