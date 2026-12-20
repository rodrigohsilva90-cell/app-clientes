// Teste das travas da equipe (20/12/2026): dono, balcão e motoboy da loja não ganham nem usam cashback nem cupom de 1ª compra nela. Firestore de mentira.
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
set('slugs/outra', { lojaId: 'L2', ativo: true });
const lojaB = (nome, dono) => ({ nome, plano: 'pro', pagoAte: new Date(Date.now() + 9e8).toISOString(), ativo: true, donoUid: dono });
set('lojas/L1', lojaB('Pizzaria Teste', 'dono1'));
set('lojas/L2', lojaB('Outra Loja', 'dono2'));
for (const L of ['L1', 'L2']) {
  set(`lojas/${L}/publico/cardapio_completo`, { produtos: [{ id: 'p1', nome: 'Pizza', precoCentavos: 3000 }] });
  set(`lojas/${L}/publico/estado`, { caixaAberto: true });
  set(`lojas/${L}/segredos/marketing`, { cashback: { ativo: true, percentual: 10, validadeDias: 60 }, cupons: { PRIMEIRA: { tipo: 'percentual', valor: 10, ativo: true, primeiraCompra: true }, DEZ: { tipo: 'percentual', valor: 10, ativo: true, porCliente: 0 } } });
}
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/bal1', { papel: 'balcao', nome: 'Balcão' });
set('lojas/L1/entregadores/moto1', { nome: 'Moto' });
set('lojas/L2/equipe/dono2', { papel: 'dono', nome: 'Dono 2' });
let n = 0;
const W1 = '11987654321';
const pedir = async (slug, tok, whats, extra = {}) => j(await W.criarPedidoSeguro(req('https://x/api/pedidos', { slug, checkoutToken: 'chk_trava' + (++n) + 'abcdefghijklmnop', clienteNome: 'Fulano', clienteWhatsapp: whats, tipoEntrega: 'retirada', formaPagamento: 'dinheiro', itens: [{ produtoId: 'p1', quantidade: 1 }], ...extra }, tok), env));
const pedidoDe = (L, id) => get(`lojas/${L}/pedidos/${id}`) || {};
const concluir = async (L, id, quem) => { pedidoDe(L, id).status = 'concluido'; return j(await W.carimbarPedido(req('https://x/api/carimbar', { lojaId: L, pedidoId: id }, quem), env)); };
const ficha = (L, w) => get(`lojas/${L}/clientes/${w}`) || {};
const saldo = async (slug, whats, tok) => j(await W.consultarCashback(req(`https://x/api/cashback?loja=${slug}&whats=${whats}`, null, tok), env, new URL(`https://x/api/cashback?loja=${slug}&whats=${whats}`)));
const cupom = async (slug, codigo, tok, whats) => j(await W.validarCupomPublico(req('https://x/api/cupom/validar', { slug, codigo, subtotalCentavos: 3000, whatsapp: whats }, tok), env));

// 1) Dono comprando na própria loja com a conta Google
let p = await pedir('loja', 'g-dono1', '11900000001');
conferir('dono na própria loja: pedido entra (modo teste)', p.st === 201 && pedidoDe('L1', p.id).pedidoInterno === true, JSON.stringify(p));
let c = await concluir('L1', p.id, 'dono1');
conferir('dono na própria loja: pedido concluído não ganha cashback', c.contado === true && !c.cashbackGanhoCentavos && !(ficha('L1', '11900000001').cashbackCentavos > 0), JSON.stringify(c));
conferir('dono na própria loja: o WhatsApp não fica preso à conta dele', !ficha('L1', '11900000001').contaUid, JSON.stringify(ficha('L1', '11900000001')));
let s = await saldo('loja', '11900000001', 'g-dono1');
conferir('dono na própria loja: consulta diz "modo equipe"', s.equipe === true && s.saldoCentavos === 0, JSON.stringify(s));
p = await pedir('loja', 'g-dono1', '11900000008', { cupom: 'PRIMEIRA' });
conferir('dono na própria loja: cupom de 1ª compra recusado', p.st === 409 && /dono e a equipe/.test(p.erro), JSON.stringify(p));
let cv = await cupom('loja', 'PRIMEIRA', 'g-dono1', '11900000009');
conferir('dono: conferir o cupom de 1ª compra já avisa', cv.st === 409 && /equipe/.test(cv.erro), JSON.stringify(cv));
p = await pedir('loja', 'g-dono1', '11900000001', { cupom: 'DEZ' });
conferir('dono na própria loja: cupom comum continua valendo (teste)', p.st === 201 && pedidoDe('L1', p.id).descontoCupomCentavos === 300, JSON.stringify(p));

// 2) Balcão e motoboy da loja
set(`lojas/L1/clientes/11900000002`, { contaUid: 'bal1', cashbackCentavos: 800, cashbackValidoAte: new Date(Date.now() + 9e8).toISOString() });
p = await pedir('loja', 'g-bal1', '11900000002', { usarCashback: true });
conferir('balcão na própria loja: usar cashback é recusado e o saldo fica', p.st === 409 && /equipe/.test(p.erro) && ficha('L1', '11900000002').cashbackCentavos === 800, JSON.stringify(p));
p = await pedir('loja', 'g-moto1', '11900000003');
c = await concluir('L1', p.id, 'dono1');
conferir('motoboy da loja: não ganha cashback', p.st === 201 && pedidoDe('L1', p.id).pedidoInterno === true && !c.cashbackGanhoCentavos, JSON.stringify(c));

// 3) Conferido de novo na entrega, mesmo sem a marca no pedido (alguém tirou ou entrou na equipe depois)
p = await pedir('loja', 'g-novato', '11900000004');
set('lojas/L1/equipe/novato', { papel: 'balcao', nome: 'Novato' });
c = await concluir('L1', p.id, 'dono1');
conferir('entrou na equipe antes da entrega: não ganha cashback', !c.cashbackGanhoCentavos && !pedidoDe('L1', p.id).pedidoInterno, JSON.stringify(c));

// 4) O mesmo dono em OUTRA loja é cliente normal
p = await pedir('outra', 'g-dono1', '11900000001');
conferir('dono em outra loja: pedido normal', p.st === 201 && !pedidoDe('L2', p.id).pedidoInterno, JSON.stringify(p));
c = await concluir('L2', p.id, 'dono2');
conferir('dono em outra loja: ganha cashback (10% de R$ 30)', c.cashbackGanhoCentavos === 300 && ficha('L2', '11900000001').cashbackCentavos === 300, JSON.stringify(c));
p = await pedir('outra', 'g-bal1', '11900000002', { cupom: 'PRIMEIRA' });
conferir('balcão da loja 1 em outra loja: cupom de 1ª compra vale', p.st === 201 && pedidoDe('L2', p.id).descontoCupomCentavos === 300, JSON.stringify(p));

// 5) Cliente comum continua igual
p = await pedir('loja', 'g-ana', W1, { cupom: 'PRIMEIRA' });
conferir('cliente comum: cupom de 1ª compra vale', p.st === 201 && pedidoDe('L1', p.id).descontoCupomCentavos === 300 && !pedidoDe('L1', p.id).pedidoInterno, JSON.stringify(p));
c = await concluir('L1', p.id, 'dono1');
conferir('cliente comum: ganha cashback', c.cashbackGanhoCentavos === 270, JSON.stringify(c));
s = await saldo('loja', W1, 'g-ana');
conferir('cliente comum: consulta normal (sem "modo equipe")', !s.equipe && s.saldoCentavos === 270, JSON.stringify(s));
p = await pedir('loja', null, '11900000005', { cupom: 'PRIMEIRA' });
conferir('sem conta: pedido normal (a trava é pela conta Google)', p.st === 201 && !pedidoDe('L1', p.id).pedidoInterno, JSON.stringify(p));

// 6) Minha conta avisa quem é da equipe (atalho para o painel), só na própria loja (bloco 1 do login, 20/12/2026)
const conta = async (slug, tok) => j(await W.contaClienteApi(req('https://x/api/conta', { slug, acao: 'resumo' }, tok), env));
let mc = await conta('loja', 'g-bal1');
conferir('Minha conta do balcão na própria loja: equipe = sim', mc.st === 200 && mc.equipe === true, JSON.stringify(mc));
mc = await conta('outra', 'g-bal1');
conferir('Minha conta do balcão em outra loja: sem equipe', mc.st === 200 && !mc.equipe, JSON.stringify(mc));
mc = await conta('loja', 'g-ana');
conferir('Minha conta de cliente comum: sem equipe', mc.st === 200 && !mc.equipe, JSON.stringify(mc));

console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
