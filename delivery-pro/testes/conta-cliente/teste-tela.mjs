// Tela "Minha conta" (js/conta-cliente.js) no jsdom, com Firebase e servidor de mentira.
// Rodar da pasta testes/cartao-online (tem os stubs):
//   NODE_PATH=<pasta com jsdom> RAIZ=$(cd ../.. && pwd) node --import ./stubs/registrar.mjs ../conta-cliente/teste-tela.mjs [saida.html]
import { createRequire } from 'node:module';
const { JSDOM } = createRequire(import.meta.url)('jsdom');
import fs from 'node:fs';
const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://rhdelivery.com.br/loja' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
globalThis.__avisos = [];
let usuario = { uid: 'ana', displayName: 'Ana Souza', email: 'ana@exemplo.com', providerData: [{ providerId: 'google.com' }], getIdToken: async () => 'tok-ana' };
const authFalso = { get currentUser() { return usuario; } };
let chamadas = [];
globalThis.__fb = {
  getApps: () => [], initializeApp: () => ({}), getAuth: () => authFalso,
  onAuthStateChanged: (a, cb) => { cb(usuario); return () => {}; },
  signOut: async () => { usuario = null; }, signInWithPopup: async () => ({ user: usuario }), GoogleAuthProvider: function () { this.setCustomParameters = () => {}; }
};
globalThis.__fb.GoogleAuthProvider = class { setCustomParameters() {} };
let resposta = {
  nome: 'Ana Souza', email: 'ana@exemplo.com', whatsapp: '11987654321', outraConta: false,
  cashback: { ativo: true, percentual: 10, saldoCentavos: 1250, validoAte: '2027-02-17' },
  pedidos: [
    { id: 'p2', numero: 42, em: '2026-12-19T22:10:00Z', status: 'entrega', totalCentavos: 6890, tipoEntrega: 'entrega', chave: 'a'.repeat(32), itens: ['1x Pizza Calabresa', '1x Refri 2L'], cashbackGanhoCentavos: 0 },
    { id: 'p1', numero: 37, em: '2026-12-12T21:00:00Z', status: 'concluido', totalCentavos: 5500, tipoEntrega: 'retirada', chave: 'b'.repeat(32), itens: ['1x Pizza Mussarela'], cashbackGanhoCentavos: 550 }
  ],
  enderecos: [{ apelido: 'Casa', rua: 'Rua das Flores', numero: '120', bairro: 'Centro', compl: 'ap 12' }]
};
// Desde 20/12/2026 a tela também pede os endereços da conta Google (acao 'enderecos'): esta conta não tem nenhum
globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); const a = op && op.body ? JSON.parse(op.body).acao : ''; return { ok: true, status: 200, json: async () => (a === 'enderecos' ? { enderecos: [] } : a === 'carteirinha' ? { lojas: [] } : resposta) }; };
const M = await import(process.env.RAIZ + '/js/conta-cliente.js');
let ok = 0, f = 0;
const c = (n, cond, x = '') => { if (cond) { ok++; console.log('✔', n); } else { f++; console.log('✘', n, x); } };
const esperar = () => new Promise(r => setTimeout(r, 20));

c('conta Google é reconhecida', M.contaAtual() && M.contaAtual().uid === 'ana');
c('cabeçalho leva o token', (await M.cabecalhoConta()).Authorization === 'Bearer tok-ana');
await M.abrirMinhaConta('loja'); await esperar();
const corpo = document.getElementById('cc-corpo');
c('chama /api/conta com o token', chamadas[0].url === '/api/conta' && chamadas[0].op.headers.Authorization === 'Bearer tok-ana' && JSON.parse(chamadas[0].op.body).acao === 'resumo');
c('mostra o saldo', /R\$ 12,50/.test(corpo.textContent) && /17\/02/.test(corpo.textContent), corpo.textContent);
c('lista os 2 pedidos com status', corpo.querySelectorAll('.cc-lista li').length === 2 && /Saiu para entrega/.test(corpo.textContent) && /Entregue/.test(corpo.textContent));
const link = corpo.querySelector('.cc-lista a').getAttribute('href');
c('link do pedido abre o acompanhamento com a chave', link === `/loja/pedido/p2#k=${'a'.repeat(32)}`, link);
c('cashback ganho aparece no pedido', /\+R\$ 5,50 cashback/.test(corpo.textContent));
c('endereço aparece', /Rua das Flores, 120 \(ap 12\)/.test(corpo.textContent));
if (process.argv[2]) fs.writeFileSync(process.argv[2], document.querySelector('.gc-overlay').outerHTML);
document.getElementById('cc-sair').click(); await esperar();
c('sair fecha e avisa', !document.querySelector('.gc-overlay') && __avisos.includes('Você saiu da conta.') && M.contaAtual() === null);

await M.abrirMinhaConta('loja'); await esperar();
c('sem conta: mostra o botão Entrar com Google', document.querySelector('#cc-corpo .cc-google') !== null);
document.querySelector('.gc-overlay').remove();

usuario = { uid: 'x', providerData: [{ providerId: 'password' }], getIdToken: async () => 't' };
c('login de e-mail e senha não conta como cliente', M.contaAtual() === null && Object.keys(await M.cabecalhoConta()).length === 0);

usuario = { uid: 'bia', displayName: 'Bia', providerData: [{ providerId: 'google.com' }], getIdToken: async () => 'tok-bia' };
resposta = { ...resposta, outraConta: true, pedidos: [], enderecos: [] };
await M.abrirMinhaConta('loja'); await esperar();
c('outra conta: aviso no lugar do saldo', /outra conta Google/.test(document.getElementById('cc-corpo').textContent) && !/R\$ 12,50/.test(document.getElementById('cc-corpo').textContent));
c('sem pedidos: frase explicando', /Os pedidos feitos com esta conta aparecem aqui/.test(document.getElementById('cc-corpo').textContent));
document.querySelector('.gc-overlay').remove();

resposta = { erro: 'x' };
globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ erro: 'Não foi possível carregar agora.' }) });
await M.abrirMinhaConta('loja'); await esperar();
c('erro do servidor: mensagem simples', /Não foi possível carregar agora/.test(document.getElementById('cc-corpo').textContent));

globalThis.__fb.signInWithPopup = async () => { const e = new Error('x'); e.code = 'auth/popup-closed-by-user'; throw e; };
c('fechou a janela do Google: nada acontece', (await M.entrarGoogle()) === null);
globalThis.__fb.signInWithPopup = async () => { const e = new Error('x'); e.code = 'auth/internal-error'; throw e; };
let msg = ''; try { await M.entrarGoogle(); } catch (e) { msg = e.message; }
c('erro do Google: explica o Instagram/Facebook', /Instagram ou Facebook/.test(msg), msg);

console.log(`\n${ok} de ${ok + f} ok`);
process.exit(f ? 1 : 0);
