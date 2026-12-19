// Teste da conta do cliente (v237): Firestore de mentira, em memória. Nada sai deste computador.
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
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x', private_key: '' }) };
const req = (url, corpo, tok) => new Request(url, { method: corpo ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.1.1.' + Math.random(), ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
const j = async r => ({ st: r.status, ...(await r.json()) });
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };

set('slugs/loja', { lojaId: 'L1', ativo: true });
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', pagoAte: new Date(Date.now() + 9e8).toISOString(), ativo: true });
set('lojas/L1/publico/cardapio_completo', { produtos: [{ id: 'p1', nome: 'Pizza', precoCentavos: 3000 }] });
set('lojas/L1/publico/estado', { caixaAberto: true });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/segredos/marketing', { cashback: { ativo: true, percentual: 10, validadeDias: 60 } });
const W1 = '11987654321', W2 = '11912345678';
let n = 0;
const pedir = async (tok, extra = {}) => j(await W.criarPedidoSeguro(req('https://x/api/pedidos', { slug: 'loja', checkoutToken: 'chk_conta' + (++n) + 'abcdefghijklmnop', clienteNome: 'Ana Souza', clienteWhatsapp: W1, tipoEntrega: 'retirada', formaPagamento: 'dinheiro', itens: [{ produtoId: 'p1', quantidade: 1 }], ...extra }, tok), env));
const concluir = async (id) => { const d = get(`lojas/L1/pedidos/${id}`); d.status = 'concluido'; return j(await W.carimbarPedido(req('https://x/api/carimbar', { lojaId: 'L1', pedidoId: id }, 'dono1'), env)); };
const saldo = async (whats, tok) => j(await W.consultarCashback(req(`https://x/api/cashback?loja=loja&whats=${whats}`, null, tok), env, new URL(`https://x/api/cashback?loja=loja&whats=${whats}`)));
const ficha = (w) => get(`lojas/L1/clientes/${w}`) || {};

// 1) Sem conta
let s = await saldo(W1);
conferir('sem conta: consulta pede a conta Google', s.precisaConta === true && s.saldoCentavos === undefined, JSON.stringify(s));
s = await saldo(W1, 'e-joao');
conferir('login de e-mail e senha não vale como conta do cliente', s.precisaConta === true, JSON.stringify(s));
let p = await pedir(null);
conferir('sem conta: o pedido entra normalmente', p.st === 201 && p.id, JSON.stringify(p));
conferir('sem conta: pedido sem clienteUid', !get(`lojas/L1/pedidos/${p.id}`).clienteUid);
let c = await concluir(p.id);
conferir('sem conta: pedido concluído não ganha cashback', c.contado === true && !c.cashbackGanhoCentavos && !(ficha(W1).cashbackCentavos > 0), JSON.stringify(c));
// saldo antigo (de antes da conta) para testar o uso
set(`lojas/L1/clientes/${W1}`, { ...ficha(W1), cashbackCentavos: 500, cashbackValidoAte: new Date(Date.now() + 9e8).toISOString() });
p = await pedir(null, { usarCashback: true });
conferir('sem conta: usar cashback é recusado (401) e o saldo fica', p.st === 401 && /conta Google/.test(p.erro) && ficha(W1).cashbackCentavos === 500, JSON.stringify(p));

// 2) Com conta Google
s = await saldo(W1, 'g-ana');
conferir('com conta: vê o saldo do WhatsApp ainda sem dono', s.saldoCentavos === 500 && !s.precisaConta, JSON.stringify(s));
p = await pedir('g-ana', { usarCashback: true });
const pa = get(`lojas/L1/pedidos/${p.id}`);
conferir('com conta: usa o cashback', p.st === 201 && pa.cashbackUsadoCentavos === 500 && pa.totalCentavos === 2500 && ficha(W1).cashbackCentavos === 0, JSON.stringify(p) + JSON.stringify(pa));
conferir('pedido guarda a conta (clienteUid)', pa.clienteUid === 'ana');
conferir('usar o saldo liga o WhatsApp à conta', ficha(W1).contaUid === 'ana', JSON.stringify(ficha(W1)));
const cad = get('lojas/L1/contasClientes/ana') || {};
conferir('cadastro da conta guardado pelo servidor', cad.pedidos === 1 && cad.whatsapp === W1 && cad.email === 'ana@exemplo.com', JSON.stringify(cad));
c = await concluir(p.id);
conferir('com conta: pedido concluído ganha 10% (dos R$ 30 menos o cashback usado = R$ 2,50)', c.cashbackGanhoCentavos === 250 && ficha(W1).cashbackCentavos === 250, JSON.stringify(c));

// 3) Outra conta com o mesmo WhatsApp
s = await saldo(W1, 'g-bia');
conferir('outra conta: não vê o saldo', s.outraConta === true && s.saldoCentavos === 0, JSON.stringify(s));
p = await pedir('g-bia', { usarCashback: true });
conferir('outra conta: usar o cashback é recusado (409)', p.st === 409 && /outra conta/.test(p.erro) && ficha(W1).cashbackCentavos === 250, JSON.stringify(p));
p = await pedir('g-bia');
c = await concluir(p.id);
conferir('outra conta: pedido concluído não ganha (o número é da Ana)', !c.cashbackGanhoCentavos && ficha(W1).cashbackCentavos === 250 && ficha(W1).contaUid === 'ana', JSON.stringify(c));

// 4) Conta nova com WhatsApp novo: ganhar também liga o número
p = await pedir('g-bia', { clienteWhatsapp: W2 });
c = await concluir(p.id);
conferir('1º ganho liga o WhatsApp novo à conta', c.cashbackGanhoCentavos === 300 && ficha(W2).contaUid === 'bia', JSON.stringify(c) + JSON.stringify(ficha(W2)));

// 5) Minha conta
let r = await j(await W.contaClienteApi(req('https://x/api/conta', { slug: 'loja', acao: 'resumo' }, 'g-ana'), env));
conferir('Minha conta: saldo, pedidos e WhatsApp', r.st === 200 && r.cashback.saldoCentavos === 250 && r.cashback.percentual === 10 && r.whatsapp === W1 && r.pedidos.length === 1 && r.pedidos[0].cashbackGanhoCentavos === 250, JSON.stringify(r));
conferir('Minha conta: o pedido leva a chave do acompanhamento', typeof r.pedidos[0].chave === 'string' && r.pedidos[0].chave.length >= 16, JSON.stringify(r.pedidos[0]));
r = await j(await W.contaClienteApi(req('https://x/api/conta', { slug: 'loja', acao: 'resumo' }, 'g-bia'), env));
conferir('Minha conta da Bia: só os pedidos dela', r.pedidos.length === 2 && r.pedidos.every(x => get(`lojas/L1/pedidos/${x.id}`).clienteUid === 'bia'), JSON.stringify(r.pedidos));
r = await j(await W.contaClienteApi(req('https://x/api/conta', { slug: 'loja', acao: 'resumo' }), env));
conferir('Minha conta sem login: 401', r.st === 401);
r = await j(await W.contaClienteApi(req('https://x/api/conta', { slug: 'loja', acao: 'resumo' }, 'e-ana'), env));
conferir('Minha conta com e-mail e senha: 401', r.st === 401);

// 6) Página de acompanhamento não mostra a conta
const pid = Object.keys(Object.fromEntries(DB)).find(k => k.startsWith('lojas/L1/pedidos/') && get(k).clienteUid === 'ana').split('/').pop();
r = await j(await W.acompanharPedido(req('https://x/api/acompanhar', { slug: 'loja', pedidoId: pid, chave: get(`lojas/L1/pedidos/${pid}`).chaveAcomp }), env));
conferir('acompanhamento não devolve o clienteUid', r.st === 200 && !JSON.stringify(r).includes('"clienteUid"'), JSON.stringify(r).slice(0, 300));

// 7) Cashback desligado: tudo como antes
set('lojas/L1/segredos/marketing', { cashback: { ativo: false, percentual: 10 } });
s = await saldo(W1);
conferir('cashback desligado: consulta sem pedir conta', s.ativo === false && !s.precisaConta, JSON.stringify(s));

console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
