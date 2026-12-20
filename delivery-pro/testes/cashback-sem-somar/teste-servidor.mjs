// Teste "cashback só nos produtos e sem somar descontos" (20/12/2026): Firestore de mentira, em memória. Nada sai deste computador.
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

const LOC = { lat: -22.47, lng: -44.45 };
set('slugs/loja', { lojaId: 'L1', ativo: true });
const lojaBase = { nome: 'Pizzaria Teste', plano: 'pro', pagoAte: new Date(Date.now() + 9e8).toISOString(), ativo: true, localizacao: LOC,
  frete: { modo: 'fixo', fixoCentavos: 700 }, fidelidade: { ativo: true, meta: 5, premioCentavos: 1500, minimoCentavos: 0 } };
set('lojas/L1', lojaBase);
set('lojas/L1/publico/cardapio_completo', { produtos: [{ id: 'p1', nome: 'Pizza', precoCentavos: 3000 }] });
set('lojas/L1/publico/estado', { caixaAberto: true });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
const mkt = (acumular) => set('lojas/L1/segredos/marketing', {
  cashback: { ativo: true, percentual: 10, validadeDias: 60, conferirEndereco: false, ...(acumular ? { acumularCupom: true } : {}) },
  cupons: { DEZ: { tipo: 'percentual', valor: 10, ativo: true, porCliente: 0 }, FRETE: { tipo: 'frete', valor: 0, ativo: true, porCliente: 0 } } });
mkt(false);
const W1 = '11987654321';
let n = 0;
const ENTREGA = { tipoEntrega: 'entrega', enderecoTexto: 'Rua das Flores, 10 - Centro', destinoCoords: { lat: -22.475, lng: -44.452, confirmado: true },
  enderecoPartes: { rua: 'Rua das Flores', numero: '10', bairro: 'Centro', compl: '', cep: '27500000' } };
const pedir = async (extra = {}, tok = 'g-ana') => j(await W.criarPedidoSeguro(req('https://x/api/pedidos', { slug: 'loja', checkoutToken: 'chk_soma' + (++n) + 'abcdefghijklmnop', clienteNome: 'Ana Souza', clienteWhatsapp: W1, tipoEntrega: 'retirada', formaPagamento: 'dinheiro', itens: [{ produtoId: 'p1', quantidade: 1 }], ...extra }, tok), env));
const ficha = () => get(`lojas/L1/clientes/${W1}`) || {};
const ped = (id) => get(`lojas/L1/pedidos/${id}`) || {};
const usosCupom = () => get('lojas/L1/segredos/cuponsUso') || {};
const darSaldo = (centavos, extra = {}) => set(`lojas/L1/clientes/${W1}`, { ...ficha(), contaUid: 'ana', cashbackCentavos: centavos, cashbackValidoAte: new Date(Date.now() + 9e8).toISOString(), ...extra });
const cancelarTodos = () => { for (const [k, d] of DB) if (k.startsWith('lojas/L1/pedidos/')) d.fields.status = 'cancelado'; };

// 1) Cashback só nos produtos (a entrega fica de fora)
darSaldo(5000);
let p = await pedir({ ...ENTREGA, usarCashback: true });
let d = ped(p.id);
conferir('entrega: cashback desconta só os R$ 30 dos produtos, não os R$ 7 da entrega', p.st === 201 && d.cashbackUsadoCentavos === 3000 && d.freteCentavos === 700 && d.totalCentavos === 700 && ficha().cashbackCentavos === 2000, JSON.stringify(p) + JSON.stringify({ u: d.cashbackUsadoCentavos, f: d.freteCentavos, t: d.totalCentavos }));
cancelarTodos();
darSaldo(1000);
p = await pedir({ usarCashback: true });
d = ped(p.id);
conferir('retirada: saldo menor que o pedido é usado inteiro', p.st === 201 && d.cashbackUsadoCentavos === 1000 && d.totalCentavos === 2000, JSON.stringify(p));
cancelarTodos();

// 2) Não somar (padrão)
darSaldo(1000);
let antesUso = usosCupom().c_DEZ || 0;
p = await pedir({ cupom: 'DEZ', usarCashback: true });
conferir('padrão: cupom + cashback é recusado (409)', p.st === 409 && /não se somam/.test(p.erro), JSON.stringify(p));
conferir('recusado: nada foi reservado (saldo e uso do cupom iguais)', ficha().cashbackCentavos === 1000 && (usosCupom().c_DEZ || 0) === antesUso, JSON.stringify(ficha()));
darSaldo(1000, { carimbos: 5, premiosUsados: 0 });
p = await pedir({ cupom: 'DEZ', usarPremio: true });
conferir('padrão: prêmio da fidelidade + cupom é recusado', p.st === 409, JSON.stringify(p));
conferir('recusado: o prêmio continua livre', (ficha().premiosUsados || 0) === 0, JSON.stringify(ficha()));
p = await pedir({ usarCashback: true, usarPremio: true });
conferir('padrão: prêmio da fidelidade + cashback é recusado', p.st === 409, JSON.stringify(p));
p = await pedir({ cupom: 'DEZ', usarCashback: true, usarPremio: true });
conferir('padrão: os três juntos são recusados', p.st === 409, JSON.stringify(p));

// 3) Só um benefício por vez continua funcionando
p = await pedir({ usarPremio: true });
d = ped(p.id);
conferir('só o prêmio: entra com R$ 15 de desconto', p.st === 201 && d.descontoFidelidadeCentavos === 1500 && d.totalCentavos === 1500 && ficha().premiosUsados === 1, JSON.stringify(p));
cancelarTodos();
p = await pedir({ cupom: 'DEZ' });
d = ped(p.id);
conferir('só o cupom: entra com 10%', p.st === 201 && d.descontoCupomCentavos === 300 && d.totalCentavos === 2700, JSON.stringify(p));
cancelarTodos();
// Pedido "usar prêmio" sem prêmio disponível não conta como benefício
set(`lojas/L1/clientes/${W1}`, { ...ficha(), carimbos: 2, premiosUsados: 0 });
p = await pedir({ cupom: 'DEZ', usarPremio: true });
conferir('"usar prêmio" sem prêmio na ficha não bloqueia o cupom', p.st === 201 && ped(p.id).descontoCupomCentavos === 300 && !ped(p.id).descontoFidelidadeCentavos, JSON.stringify(p));
cancelarTodos();
// Cashback marcado sem saldo também não conta
darSaldo(0);
p = await pedir({ cupom: 'DEZ', usarCashback: true });
conferir('"usar cashback" sem saldo não bloqueia o cupom', p.st === 201 && ped(p.id).descontoCupomCentavos === 300, JSON.stringify(p));
cancelarTodos();

// 4) Dono liberou cupom + cashback
mkt(true);
darSaldo(5000, { carimbos: 5, premiosUsados: 0 });
p = await pedir({ ...ENTREGA, cupom: 'DEZ', usarCashback: true });
d = ped(p.id);
conferir('liberado: cupom 10% + cashback só no que sobrou dos produtos (R$ 27), entrega paga', p.st === 201 && d.descontoCupomCentavos === 300 && d.cashbackUsadoCentavos === 2700 && d.totalCentavos === 700, JSON.stringify(p) + JSON.stringify({ c: d.descontoCupomCentavos, u: d.cashbackUsadoCentavos, t: d.totalCentavos }));
cancelarTodos();
darSaldo(5000, { carimbos: 5, premiosUsados: 0 });
p = await pedir({ ...ENTREGA, cupom: 'FRETE', usarCashback: true });
d = ped(p.id);
conferir('liberado: cupom de entrega grátis + cashback nos R$ 30 dos produtos = R$ 0', p.st === 201 && d.descontoCupomCentavos === 700 && d.cashbackUsadoCentavos === 3000 && d.totalCentavos === 0, JSON.stringify(p) + JSON.stringify({ c: d.descontoCupomCentavos, u: d.cashbackUsadoCentavos, t: d.totalCentavos }));
cancelarTodos();
p = await pedir({ cupom: 'DEZ', usarPremio: true });
conferir('liberado: prêmio + cupom continua recusado', p.st === 409 && /prêmio do cartão fidelidade não se soma/.test(p.erro), JSON.stringify(p));
p = await pedir({ usarCashback: true, usarPremio: true });
conferir('liberado: prêmio + cashback continua recusado', p.st === 409, JSON.stringify(p));

// 5) Configuração
conferir('opção desligada por padrão', W.cfgCashback({ cashback: { ativo: true, percentual: 5 } }).acumularCupom === false);
conferir('opção ligada é lida', W.cfgCashback({ cashback: { ativo: true, percentual: 5, acumularCupom: true } }).acumularCupom === true);
const ex = W.extraDaLoja(lojaBase, { cashback: { ativo: true, percentual: 5, acumularCupom: true } });
conferir('a vitrine recebe a opção', ex.cashback.acumularCupom === true, JSON.stringify(ex.cashback));

console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
