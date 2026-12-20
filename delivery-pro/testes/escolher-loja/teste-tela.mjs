// Tela "Escolha qual loja acessar" (bloco de js/router.js de 20/12/2026) com uma página de mentira.
// Rodar: node teste-tela.mjs ../../js/router.js
import fs from 'fs';
const src = fs.readFileSync(process.argv[2], 'utf8');
const ini = src.indexOf('const NOME_PAPEL = ');
const fim = src.indexOf('// Login da equipe da loja e dos entregadores');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const guarda = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), clear: () => m.clear() }; };
globalThis.sessionStorage = guarda(); globalThis.localStorage = guarda();
const corpo = [];
globalThis.window = { location: { pathname: '/' } };
globalThis.document = { body: { appendChild: (m) => corpo.push(m) }, createElement: () => ({ addEventListener() {}, remove() { corpo.splice(corpo.indexOf(this), 1); }, querySelector: () => ({ focus() {} }), querySelectorAll: () => [] }) };
let resposta = { lojas: [] }, status = 200, pedidos = [];
globalThis.fetch = async (url, op) => { pedidos.push({ url, op }); return { ok: status < 300, status, json: async () => resposta }; };
const auth = { currentUser: { uid: 'ana', getIdToken: async () => 'tok' } };
const f = new Function('auth', 'esc', src.slice(ini, fim) + '\nreturn { minhasLojas, lojasGuardadas, escolherLoja, urlDaLoja };')(auth, esc);
let ok = 0, falhas = 0;
const c = (n, cond, x = '') => { if (cond) { ok++; console.log('✔', n); } else { falhas++; console.log('✘', n, x); } };

resposta = { lojas: [
  { slug: 'pizza-a', nome: 'Pizzaria A', papel: 'dono', tela: 'painel' },
  { slug: 'burguer-b', nome: '<img src=x onerror=alert(1)>', papel: 'balcao', tela: 'painel' },
  { slug: '../x', nome: 'Estranha', papel: 'balcao', tela: 'painel' },
  { slug: 'acai-c', nome: 'Açaí', papel: 'entregador', tela: 'motoboy' },
  { slug: 'mal', nome: 'Mal', papel: 'balcao', tela: 'javascript:alert(1)' }
] };
let l = await f.minhasLojas();
c('pede ao servidor com o token', pedidos[0].url === '/api/minhas-lojas' && pedidos[0].op.headers.Authorization === 'Bearer tok');
c('tira endereços e telas estranhos', l.map(x => x.slug).join(',') === 'pizza-a,burguer-b,acai-c', JSON.stringify(l));
c('guarda a lista nesta aba, só para esta conta', f.lojasGuardadas().length === 3);
auth.currentUser = { uid: 'outra', getIdToken: async () => 'tok2' };
c('outra conta não vê a lista guardada', f.lojasGuardadas() === null);
auth.currentUser = { uid: 'ana', getIdToken: async () => 'tok' };
c('endereço de cada loja leva à tela certa', f.urlDaLoja(l[0]) === '/pizza-a/painel' && f.urlDaLoja(l[2]) === '/acai-c/motoboy');

localStorage.setItem('dp_ultima_loja', 'acai-c');
f.escolherLoja(l);
const html = corpo[0].innerHTML;
c('título "Escolha qual loja acessar"', /Escolha qual loja acessar/.test(html) && /trabalha em 3 lojas/.test(html));
c('última usada vem primeiro', html.indexOf('acai-c') < html.indexOf('pizza-a') && /última usada/.test(html));
c('nome da loja não vira código', !/<img/.test(html) && /&lt;img/.test(html));
c('mostra o papel e a tela', /Dono · abre Painel/.test(html) && /Motoboy · abre App do motoboy/.test(html));

status = 500; corpo.length = 0;
c('servidor fora: devolve vazio para seguir como antes', (await f.minhasLojas()) === null);
auth.currentUser = null;
c('sem login: não pergunta', (await f.minhasLojas()) === null);
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
