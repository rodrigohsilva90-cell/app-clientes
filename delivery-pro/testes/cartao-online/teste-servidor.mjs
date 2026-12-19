// Teste do cartão online: Firestore e Mercado Pago de mentira, em memória. Nada sai deste computador.
const DB = new Map(); let ver = 0;
const base = 'projects/p/databases/(default)/documents/';
const toV = v => { if (v === null || v === undefined) return { nullValue: null }; if (v instanceof Date) return { timestampValue: v.toISOString() }; if (typeof v === 'boolean') return { booleanValue: v }; if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }; if (typeof v === 'string') return { stringValue: v }; if (Array.isArray(v)) return { arrayValue: { values: v.map(toV) } }; return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } }; };
const fromV = x => 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? x.timestampValue : 'arrayValue' in x ? (x.arrayValue.values || []).map(fromV) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, y]) => [k, fromV(y)])) : null;
const set = (path, obj) => DB.set(path, { fields: obj, ut: String(++ver) });
const get = (path) => DB.get(path) && DB.get(path).fields;
// ---- Mercado Pago de mentira ----
const MP = { pagamentos: new Map(), chamadas: [], proximo: 'approved', detalhe: 'accredited', falharRede: false, cobrarOutroValor: false, estornos: [], 
  // Conferência da Public Key: cada chave pública pertence a uma "aplicação"; o Access Token da loja é da app1.
  appDaChave: { 'APP_USR-1a2b3c4d-1111-2222-3333-444455556666': 'app1', 'APP_USR-9f9f9f9f-1111-2222-3333-444455556666': 'app2' },
  appDoToken: { 'APP_USR-123456789012345678901234567890': 'app1' }, cardTokens: new Map(), conferenciaFora: false, gravouCartao: 0 };
let idMp = 1000;
const res = (st, j) => ({ ok: st < 300, status: st, json: async () => j, text: async () => JSON.stringify(j) });
globalThis.fetch = async (url, op = {}) => {
  const u = String(url); const body = op.body ? JSON.parse(op.body) : null;
  if (u.startsWith('https://api.mercadopago.com')) {
    const cam = u.replace('https://api.mercadopago.com', '');
    MP.chamadas.push({ cam, metodo: op.method || 'GET', body, headers: op.headers });
    if (cam === '/v1/payments' && op.method === 'POST') {
      if (body.payment_method_id === 'pix') { const id = ++idMp; MP.pagamentos.set(String(id), { id, status: 'pending', transaction_amount: body.transaction_amount, external_reference: body.external_reference }); return res(201, { id, status: 'pending', point_of_interaction: { transaction_data: { qr_code: 'qr', qr_code_base64: 'b64' } } }); }
      if (!/^[A-Za-z0-9]{20,64}$/.test(body.token)) return res(400, { message: 'invalid token' });
      const id = ++idMp;
      const p = { id, status: MP.proximo, status_detail: MP.detalhe, transaction_amount: MP.cobrarOutroValor ? body.transaction_amount + 1 : body.transaction_amount, external_reference: body.external_reference, payment_method_id: body.payment_method_id, card: { last_four_digits: '4242' } };
      MP.pagamentos.set(String(id), p);
      if (MP.falharRede) return res(502, { message: 'bad gateway' }); // criou, mas a resposta "se perdeu"
      return res(201, p);
    }
    let m;
    if ((m = cam.match(/^\/v1\/payments\/search\?external_reference=([^&]+)/))) {
      const ref = decodeURIComponent(m[1]);
      return res(200, { results: [...MP.pagamentos.values()].filter(p => p.external_reference === ref).reverse() });
    }
    if ((m = cam.match(/^\/v1\/payments\/(\d+)\/refunds$/))) { MP.estornos.push({ id: m[1], body }); return res(201, { id: 777, amount: body.amount || MP.pagamentos.get(m[1]).transaction_amount }); }
    if ((m = cam.match(/^\/v1\/payments\/(\d+)$/))) { const p = MP.pagamentos.get(m[1]); return p ? res(200, p) : res(404, {}); }
    if (cam === '/users/me') return res(200, { id: 1, nickname: 'LOJA' });
    if ((m = cam.match(/^\/v1\/card_tokens\?public_key=(.+)$/)) && op.method === 'POST') {
      if (MP.conferenciaFora) return res(503, { message: 'service unavailable' });
      const app = MP.appDaChave[decodeURIComponent(m[1])];
      if (!app) return res(404, { message: 'public_key not found', error: 'not_found' });
      if (body.card_number !== '5031433215406351') return res(400, { message: 'cartão inesperado' });
      MP.gravouCartao++;
      const id = 'ct' + Math.random().toString(36).slice(2, 14) + 'abcdefghij';
      MP.cardTokens.set(id, app); return res(201, { id, status: 'active', live_mode: true });
    }
    if ((m = cam.match(/^\/v1\/card_tokens\/([A-Za-z0-9]+)$/))) {
      const tok = String((op.headers && op.headers.Authorization) || '').replace('Bearer ', '');
      return MP.cardTokens.get(m[1]) && MP.cardTokens.get(m[1]) === MP.appDoToken[tok] ? res(200, { id: m[1], status: 'active' }) : res(404, { message: 'card_token not found' });
    }
    return res(404, { message: 'nao simulado ' + cam });
  }
  if (u.endsWith(':commit')) {
    const results = [];
    for (const w of body.writes) {
      if (w.delete) { DB.delete(w.delete.replace(base, '')); results.push({}); continue; }
      const path = w.update.name.replace(base, ''); const cur = DB.get(path);
      const pc = w.currentDocument || {};
      if (pc.exists === false && cur) return res(409, { error: 'ALREADY_EXISTS' });
      if (pc.exists === true && !cur) return res(404, { error: 'NOT_FOUND' });
      if (pc.updateTime && (!cur || cur.ut !== pc.updateTime)) return res(400, { error: 'FAILED_PRECONDITION' });
      let f = cur && w.updateMask ? { ...cur.fields } : {};
      const nf = Object.fromEntries(Object.entries(w.update.fields || {}).map(([k, v]) => [k, fromV(v)]));
      if (w.updateMask) for (const k of w.updateMask.fieldPaths) { const ks = k.split('.'); if (ks.length === 1) f[k] = nf[k]; else { f[ks[0]] = { ...(f[ks[0]] || {}) }; f[ks[0]][ks[1]] = nf[ks[0]] && nf[ks[0]][ks[1]]; } } else f = nf;
      const tr = [];
      for (const t of w.updateTransforms || []) {
        const ks = t.fieldPath.split('.');
        if (t.increment) { if (ks.length === 1) { f[t.fieldPath] = (Number(f[t.fieldPath]) || 0) + Number(fromV(t.increment)); tr.push(toV(f[t.fieldPath])); } else { f[ks[0]] = { ...(f[ks[0]] || {}) }; f[ks[0]][ks[1]] = (Number(f[ks[0]][ks[1]]) || 0) + Number(fromV(t.increment)); tr.push(toV(f[ks[0]][ks[1]])); } }
        else { f[t.fieldPath] = new Date().toISOString(); tr.push(toV(f[t.fieldPath])); }
      }
      set(path, f); results.push({ transformResults: tr });
    }
    return res(200, { writeResults: results });
  }
  if (u.endsWith(':runQuery')) {
    const pai = u.split('/documents/')[1].replace(':runQuery', '');
    const col = body.structuredQuery.from[0].collectionId; const w = body.structuredQuery.where?.fieldFilter;
    const out = [...DB.entries()].filter(([k]) => k.startsWith(pai + '/' + col + '/') && k.split('/').length === pai.split('/').length + 2)
      .filter(([, d]) => !w || d.fields[w.field.fieldPath] === fromV(w.value))
      .map(([k, d]) => ({ document: { name: base + k, fields: Object.fromEntries(Object.entries(d.fields).map(([a, b]) => [a, toV(b)])) } }));
    return res(200, out);
  }
  if (u.includes('/documents/')) {
    const path = decodeURIComponent(u.split('/documents/')[1].split('?')[0]);
    const d = DB.get(path);
    if (d) return res(200, { name: base + path, fields: Object.fromEntries(Object.entries(d.fields).map(([a, b]) => [a, toV(b)])), updateTime: d.ut });
    const docs = [...DB.entries()].filter(([k]) => k.startsWith(path + '/') && k.split('/').length === path.split('/').length + 1)
      .map(([k, x]) => ({ name: base + k, fields: Object.fromEntries(Object.entries(x.fields).map(([a, b]) => [a, toV(b)])) }));
    return docs.length || path.split('/').length % 2 === 1 ? res(200, { documents: docs }) : res(404, {});
  }
  if (u.includes('challenges.cloudflare')) return res(200, { success: true });
  throw new Error('fetch inesperado ' + u);
};
const W = await import(process.argv[2]);
// chave de 32 bytes para cifrar o Access Token
const chave = btoa(String.fromCharCode(...new Uint8Array(32).fill(7))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const env = { MP_CHAVE: chave, FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x', private_key: '' }) };
const req = (url, corpo, tok) => new Request(url, { method: corpo ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.1.1.' + Math.random(), ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
const j = async r => ({ st: r.status, ...(await r.json()) });
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };

set('slugs/loja', { lojaId: 'L1', ativo: true });
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', pagoAte: new Date(Date.now() + 9e8).toISOString(), ativo: true, pixOnline: true });
set('lojas/L1/publico/cardapio_completo', { produtos: [{ id: 'p1', nome: 'Pizza', precoCentavos: 3000 }, { id: 'p2', nome: 'Coxinha', precoCentavos: 500, controlarEstoque: true, estoque: 100 }] });
set('lojas/L1/publico/estado', { caixaAberto: true });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia' });
const mpCfg = async (c, tok = 'dono1') => j(await W.configMercadoPago(req('https://x/api/mp/config', { lojaId: 'L1', ...c }, tok), env));
const PK = 'APP_USR-1a2b3c4d-1111-2222-3333-444455556666';

// 1) Configuração
conferir('conectar o Mercado Pago (token de produção)', (await mpCfg({ acao: 'salvar', token: 'APP_USR-123456789012345678901234567890' })).ok === true);
conferir('balcão não liga o cartão', (await mpCfg({ acao: 'cartao', ativo: true, chavePublica: PK }, 'balc01')).st === 403);
conferir('chave pública inválida é recusada', (await mpCfg({ acao: 'cartao', ativo: true, chavePublica: 'abc' })).st === 400);
{ // 🔎 conferência da Public Key
  const pagAntes = MP.chamadas.filter(x => x.cam === '/v1/payments').length;
  let q = await mpCfg({ acao: 'cartao', ativo: true, chavePublica: 'APP_USR-9f9f9f9f-1111-2222-3333-444455556666' });
  conferir('chave de outra aplicação é recusada (409) e o cartão não liga', q.st === 409 && /outra aplicação/.test(q.erro) && get('lojas/L1').cartaoOnline !== true, JSON.stringify(q));
  q = await mpCfg({ acao: 'cartao', ativo: true, chavePublica: 'APP_USR-00000000-1111-2222-3333-444455556666' });
  conferir('chave que o Mercado Pago não reconhece é recusada (400)', q.st === 400 && /não reconheceu/.test(q.erro) && get('lojas/L1').cartaoOnline !== true, JSON.stringify(q));
  q = await mpCfg({ acao: 'cartao', ativo: true, chavePublica: 'TEST-1a2b3c4d-1111-2222-3333-444455556666' });
  conferir('chave de TESTE é recusada antes de chamar o Mercado Pago', q.st === 400 && /TESTE/.test(q.erro) && get('lojas/L1').cartaoOnline !== true, JSON.stringify(q));
  MP.conferenciaFora = true;
  q = await mpCfg({ acao: 'cartao', ativo: true, chavePublica: PK });
  conferir('Mercado Pago fora do ar: liga, mas avisa que não conferiu', q.ok === true && q.chaveConferida === false && get('lojas/L1').cartaoOnline === true, JSON.stringify(q));
  MP.conferenciaFora = false;
  await mpCfg({ acao: 'cartao', ativo: false });
  conferir('desligar não chama a conferência', get('lojas/L1').cartaoOnline === false);
  conferir('conferência não cria nenhum pagamento', MP.chamadas.filter(x => x.cam === '/v1/payments').length === pagAntes);
  const cts = MP.chamadas.filter(x => /^\/v1\/card_tokens\//.test(x.cam));
  conferir('token de teste é lido com o Access Token da loja', cts.length >= 1 && cts.every(x => x.headers.Authorization === 'Bearer APP_USR-123456789012345678901234567890'));
}
let r = await mpCfg({ acao: 'cartao', ativo: true, chavePublica: PK });
conferir('dono liga o cartão online (chave confere)', r.ok === true && r.chaveConferida === true && get('lojas/L1').cartaoOnline === true && get('lojas/L1').mpPublicKey === PK, JSON.stringify(r));
r = await mpCfg({ acao: 'status' });
conferir('status mostra cartão ligado e a chave', r.cartaoOnline === true && r.chavePublica === PK);

let n = 0;
const cartao = (extra = {}) => ({ token: 'tok' + 'a'.repeat(28) + (n + 1), paymentMethodId: 'visa', issuerId: '25', email: 'ana@exemplo.com', docTipo: 'CPF', docNumero: '12345678909', totalEsperadoCentavos: 3500, ...extra });
const pedir = async (extra = {}, tokenFixo) => j(await W.criarPedidoSeguro(req('https://x/api/pedidos', { slug: 'loja', checkoutToken: tokenFixo || ('chk_teste' + (++n) + 'abcdefghijklmnop'), clienteNome: 'Ana Souza', clienteWhatsapp: '1198765432' + (n % 10), tipoEntrega: 'retirada', formaPagamento: 'cartao_online', cartao: cartao(), itens: [{ produtoId: 'p1', quantidade: 1 }, { produtoId: 'p2', quantidade: 1 }], ...extra }), env));

// 2) Aprovado
MP.proximo = 'approved';
r = await pedir();
let p = get('lojas/L1/pedidos/' + r.id);
conferir('cartão aprovado: pedido criado e já pago', r.st === 201 && r.pagoCartao === true && p.status === 'novo' && p.pagamentoStatus === 'aprovado' && p.formaPagamento === 'credito' && p.pagamentoOnline === 'cartao', JSON.stringify(r));
conferir('guarda só bandeira e final do cartão', p.cartao && p.cartao.final === '4242' && p.cartao.bandeira === 'visa' && !JSON.stringify(p).includes('tokaaaa'));
const chamada = MP.chamadas.filter(c => c.cam === '/v1/payments').pop();
conferir('cobra o valor do servidor, à vista, com o token', chamada.body.transaction_amount === 35 && chamada.body.installments === 1 && chamada.body.binary_mode === true && chamada.body.payer.email === 'ana@exemplo.com');
conferir('estoque baixou 1 coxinha', get('lojas/L1/publico/cardapio_completo').produtos.find(x => x.id === 'p2').estoque === 99);

// 3) Recusado
MP.proximo = 'rejected'; MP.detalhe = 'cc_rejected_insufficient_amount';
const tokRec = 'chk_recusa_abcdefghijk123';
r = await pedir({}, tokRec);
conferir('cartão recusado: erro com o motivo e pedido não existe', r.st === 402 && /limite/.test(r.erro) && /Nada foi cobrado/.test(r.erro) && !get('lojas/L1/pedidos/' + tokRec), JSON.stringify(r));
conferir('recusado: estoque voltou', get('lojas/L1/publico/cardapio_completo').produtos.find(x => x.id === 'p2').estoque === 99);
const recusadoId = [...MP.pagamentos.values()].pop().id;
// tenta de novo com o mesmo pedido e outro cartão
MP.proximo = 'approved'; MP.detalhe = 'accredited';
r = await pedir({}, tokRec);
conferir('nova tentativa com o mesmo pedido aprova', r.st === 201 && r.pagoCartao === true);
// aviso atrasado do Mercado Pago sobre a tentativa recusada não pode cancelar o pedido novo
await W.webhookMercadoPago(req('https://x/api/mp/webhook?loja=L1', { type: 'payment', data: { id: String(recusadoId) } }), env, new URL('https://x/api/mp/webhook?loja=L1'));
conferir('aviso da tentativa recusada não cancela o pedido aprovado', get('lojas/L1/pedidos/' + tokRec).status === 'novo');

// 4) Total diferente do que o cliente viu
r = await pedir({ cartao: cartao({ totalEsperadoCentavos: 3000 }) });
conferir('total diferente: não cobra e avisa o valor certo', r.st === 409 && /R\$\s?35,00/.test(r.erro) && /nada foi cobrado/.test(r.erro));

// 5) Resposta perdida, mas o pagamento foi aprovado
MP.falharRede = true; MP.proximo = 'approved';
r = await pedir();
MP.falharRede = false;
conferir('resposta perdida: confere no Mercado Pago e segue aprovado', r.st === 201 && r.pagoCartao === true, JSON.stringify(r));

// 6) Valor cobrado diferente: devolve
MP.cobrarOutroValor = true; const estAntes = MP.estornos.length;
r = await pedir();
MP.cobrarOutroValor = false;
conferir('valor cobrado diferente: devolve e não cria pedido', r.st === 402 && MP.estornos.length === estAntes + 1, JSON.stringify(r));

// 7) Em análise (pendente) e depois aprovado pelo aviso
MP.proximo = 'in_process';
r = await pedir();
p = get('lojas/L1/pedidos/' + r.id);
conferir('em análise: pedido espera, sem tocar no balcão', r.aguardandoCartao === true && p.status === 'aguardando_pagamento', JSON.stringify(r));
const pend = MP.pagamentos.get(p.cartao.mpId); pend.status = 'approved';
await W.webhookMercadoPago(req('https://x/api/mp/webhook?loja=L1', { type: 'payment', data: { id: p.cartao.mpId } }), env, new URL('https://x/api/mp/webhook?loja=L1'));
p = get('lojas/L1/pedidos/' + r.id);
conferir('aviso do Mercado Pago aprova o pedido em análise', p.status === 'novo' && p.pagamentoStatus === 'aprovado');
MP.proximo = 'in_process';
r = await pedir();
p = get('lojas/L1/pedidos/' + r.id);
MP.pagamentos.get(p.cartao.mpId).status = 'rejected';
await W.webhookMercadoPago(req('https://x/api/mp/webhook?loja=L1', { type: 'payment', data: { id: p.cartao.mpId } }), env, new URL('https://x/api/mp/webhook?loja=L1'));
p = get('lojas/L1/pedidos/' + r.id);
conferir('em análise recusado: pedido cancelado com o motivo do cartão', p.status === 'cancelado' && /cartão/.test(p.motivoCancelamento));

// 8) Cartão desligado / Pix desligado
MP.proximo = 'approved';
await mpCfg({ acao: 'cartao', ativo: false });
r = await pedir();
conferir('cartão desligado: pedido com cartão online é recusado', r.st === 409 && /desligado/.test(r.erro));
await mpCfg({ acao: 'cartao', ativo: true, chavePublica: PK });
r = await pedir({ cartao: cartao({ email: 'semarroba' }) });
conferir('e-mail inválido é recusado antes de cobrar', r.st === 400 && /e-mail/.test(r.erro));
r = await pedir({ cartao: cartao({ docNumero: '123' }) });
conferir('CPF inválido é recusado antes de cobrar', r.st === 400 && /CPF/.test(r.erro));

// 9) Outras formas continuam iguais
r = await pedir({ formaPagamento: 'dinheiro', cartao: undefined });
conferir('pedido em dinheiro continua igual', r.st === 201 && get('lojas/L1/pedidos/' + r.id).formaPagamento === 'dinheiro' && get('lojas/L1/pedidos/' + r.id).status === 'novo');
r = await pedir({ formaPagamento: 'pix', cartao: undefined });
conferir('Pix automático continua igual', r.st === 201 && r.aguardandoPix === true && get('lojas/L1/pedidos/' + r.id).pix.qrCode === 'qr');

// 10) Devolver no cartão (pedido aprovado e cancelado)
MP.proximo = 'approved';
r = await pedir();
const idDev = r.id;
const pdv = async (c, tok = 'dono1') => j(await W.pdvApi(req('https://x/api/pdv', { lojaId: 'L1', ...c }, tok), env));
let d = await pdv({ acao: 'devolucaoCartao', pedidoId: idDev });
conferir('não devolve pedido que não foi cancelado', d.st === 409);
DB.get('lojas/L1/pedidos/' + idDev).fields.status = 'cancelado';
d = await pdv({ acao: 'excecoes', deMs: Date.now() - 86400000, ateMs: Date.now() + 60000 });
conferir('exceções listam o cartão a devolver', (d.cartaoADevolver || []).some(x => x.pedidoId === idDev), JSON.stringify(d).slice(0, 300));
d = await pdv({ acao: 'devolucaoCartao', pedidoId: idDev }, 'balc01');
conferir('balcão não devolve no cartão', d.st === 403);
const nEst = MP.estornos.length;
d = await pdv({ acao: 'devolucaoCartao', pedidoId: idDev });
conferir('dono devolve no cartão pelo Mercado Pago', d.ok === true && MP.estornos.length === nEst + 1 && get('lojas/L1/pedidos/' + idDev).devolucaoCartao.valorCentavos === 3500, JSON.stringify(d));
d = await pdv({ acao: 'devolucaoCartao', pedidoId: idDev });
conferir('não devolve duas vezes', d.st === 409);

// 11) Desligar o Mercado Pago desliga o cartão
await mpCfg({ acao: 'desligar' });
conferir('desligar o Mercado Pago desliga o cartão', get('lojas/L1').cartaoOnline === false && get('lojas/L1').pixOnline === false);

console.log(`\n${ok} de ${ok + falhas} conferências certas`);
if (falhas) process.exit(1);
