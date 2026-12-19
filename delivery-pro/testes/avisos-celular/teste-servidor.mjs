// Teste do aviso de pedido no celular do dono (v234): roda o código real do worker com Firestore e push de mentira.
// node testes/avisos-celular/teste-servidor.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const src = readFileSync(fileURLToPath(new URL('../../worker/index.js', import.meta.url)), 'utf8');
function pegar(nome) {
  const i = src.indexOf(`async function ${nome}(`) >= 0 ? src.indexOf(`async function ${nome}(`) : src.indexOf(`function ${nome}(`);
  if (i < 0) throw new Error('não achei ' + nome);
  let j = src.indexOf('{', i), n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } }
}
const linha = (re) => src.match(re)[0];
let enviados = [], respostas = {}, banco = {};
const fsFalso = {
  ler: async (c) => banco[c] ? structuredClone(banco[c]) : null,
  atualizar: async (c, v) => { banco[c] = { ...(banco[c] || {}), ...v }; },
  listar: async (col) => Object.entries(banco).filter(([k]) => k.startsWith(col + '/') && k.split('/').length === 2).map(([k, v]) => ({ id: k.split('/')[1], ...v })),
  consultarIgual: async (base, col, campo, valor) => Object.entries(banco).filter(([k, v]) => k.startsWith(`${base}/${col}/`) && v[campo] === valor).map(([k, v]) => ({ id: k.split('/').pop(), ...v }))
};
const corpo = [linha(/const msDe = .*\n/), pegar('diaDaLoja'), pegar('avisarDonoPedido'), pegar('avisarPagamentosEquipe'),
  "const CRON_AVISO_PAGAMENTO='7 12 * * *'; const ORIGEM_SITE='https://x';",
  'return { avisarDonoPedido, avisarPagamentosEquipe };'].join('\n');
const mod = new Function('firestore', 'enviarPush', 'console', corpo)(async () => fsFalso,
  async (env, ins, msg) => { enviados.push({ ep: ins.endpoint, ...msg }); return respostas[ins.endpoint] ?? 201; },
  { error: () => {}, log: () => {} });
const env = { VAPID_PRIVATE_JWK: 'x', FIREBASE_SERVICE_ACCOUNT: 'x' };
let ok = 0, falhas = 0;
const conf = (nome, cond, extra = '') => { if (cond) ok++; else { falhas++; console.log('❌', nome, extra); } };
const limpar = () => { enviados = []; respostas = {}; banco = {
  'avisosDono/L1': { slug: 'coxinha', inscricoes: [{ endpoint: 'a1' }, { endpoint: 'a2' }] },
  'lojas/L1': { slug: 'coxinha', fusoHorario: 'America/Sao_Paulo' } }; };
const ped = { status: 'novo', numeroPedido: 12, totalCentavos: 4590, clienteNome: 'Maria Souza', tipoEntrega: 'retirada',
  itens: [{ nome: 'Coxinha', quantidade: 50 }, { nome: 'Kibe', quantidade: 20 }, { nome: 'Bolinha', quantidade: 10 }, { nome: 'Refri', quantidade: 2 }] };

limpar();
let r = await mod.avisarDonoPedido(env, fsFalso, 'L1', 'p1', ped);
conf('pedido novo vai para os 2 aparelhos', r === 2 && enviados.length === 2);
conf('título', enviados[0].title === '🛎️ Pedido novo #12 · R$ 45,90', enviados[0].title);
conf('corpo com 1º nome, retira e 3 itens', enviados[0].body === 'Maria (retira) · 50x Coxinha, 20x Kibe, 10x Bolinha', enviados[0].body);
conf('sem telefone/sobrenome', !/Souza/.test(enviados[0].body));
conf('abre o painel da loja', enviados[0].url === '/coxinha/painel');

limpar();
await mod.avisarDonoPedido(env, fsFalso, 'L1', 'p2', { ...ped, status: 'agendado', agendadoPara: new Date('2026-12-24T13:30:00Z'), pagamentoStatus: 'aprovado' });
conf('encomenda tem título próprio', enviados[0].title.startsWith('📅 Nova encomenda #12'), enviados[0].title);
conf('encomenda diz para quando', /^Para .*24\/12.*10:30/.test(enviados[0].body), enviados[0].body);
conf('pago aparece', enviados[0].body.endsWith(' · pago'));

limpar();
for (const st of ['aguardando_pagamento', 'concluido', 'cancelado']) await mod.avisarDonoPedido(env, fsFalso, 'L1', 'p', { ...ped, status: st });
conf('aguardando pagamento / concluído / cancelado não avisam', enviados.length === 0);

limpar(); banco['avisosDono/L1'].pedidos = false;
await mod.avisarDonoPedido(env, fsFalso, 'L1', 'p', ped);
conf('dono desligou o aviso de pedido', enviados.length === 0);

limpar(); delete banco['avisosDono/L1'];
r = await mod.avisarDonoPedido(env, fsFalso, 'L1', 'p', ped);
conf('loja sem aparelho: nada e sem erro', r === 0 && enviados.length === 0);

limpar(); respostas.a1 = 410;
r = await mod.avisarDonoPedido(env, fsFalso, 'L1', 'p', ped);
conf('aparelho que saiu é tirado da lista', r === 1 && banco['avisosDono/L1'].inscricoes.length === 1 && banco['avisosDono/L1'].inscricoes[0].endpoint === 'a2');

limpar();
r = await mod.avisarDonoPedido({}, fsFalso, 'L1', 'p', ped);
conf('sem chave de push no servidor: não faz nada', r === 0 && enviados.length === 0);

limpar();
r = await mod.avisarDonoPedido(env, { ler: async () => { throw new Error('caiu'); } }, 'L1', 'p', ped);
conf('erro no banco não derruba o pedido', r === 0);

// Resumo da manhã
const agora = new Date('2026-12-24T12:07:00Z');
limpar();
banco['lojas/L1/pedidos/e1'] = { status: 'agendado', agendadoDia: '2026-12-24', agendadoHora: '15:00', clienteNome: 'Ana Lima' };
banco['lojas/L1/pedidos/e2'] = { status: 'agendado', agendadoDia: '2026-12-24', agendadoHora: '10:00', clienteNome: 'Bia' };
banco['lojas/L1/pedidos/e3'] = { status: 'agendado', agendadoDia: '2026-12-26', agendadoHora: '09:00', clienteNome: 'Cid' };
await mod.avisarPagamentosEquipe(env, agora);
const res = enviados.filter(e => e.tag === 'encomendas-hoje');
conf('resumo da manhã nos 2 aparelhos', res.length === 2, JSON.stringify(enviados));
conf('resumo conta só as de hoje, em ordem de hora', res[0]?.title === '📅 Hoje: 2 encomendas' && res[0]?.body === '10:00 Bia · 15:00 Ana', JSON.stringify(res[0]));
conf('marca o dia do resumo', banco['avisosDono/L1'].ultimoResumoDia === '2026-12-24');
enviados = [];
await mod.avisarPagamentosEquipe(env, agora);
conf('não repete no mesmo dia', enviados.filter(e => e.tag === 'encomendas-hoje').length === 0);

limpar();
await mod.avisarPagamentosEquipe(env, agora);
conf('sem encomenda hoje: sem resumo', enviados.filter(e => e.tag === 'encomendas-hoje').length === 0);

limpar(); banco['avisosDono/L1'].pedidos = false;
banco['lojas/L1/pedidos/e1'] = { status: 'agendado', agendadoDia: '2026-12-24', agendadoHora: '15:00', clienteNome: 'Ana' };
await mod.avisarPagamentosEquipe(env, agora);
conf('aviso de pedido desligado: sem resumo', enviados.filter(e => e.tag === 'encomendas-hoje').length === 0);

console.log(`${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
