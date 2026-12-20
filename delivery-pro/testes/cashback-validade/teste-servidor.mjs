// Teste da validade do cashback e do saldo depois de desligar (20/12/2026). Firestore de mentira, nada sai do computador.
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
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', pagoAte: new Date(Date.now() + 9e8).toISOString(), ativo: true, fusoHorario: 'America/Sao_Paulo' });
set('lojas/L1/publico/cardapio_completo', { produtos: [{ id: 'p1', nome: 'Pizza', precoCentavos: 3000 }] });
set('lojas/L1/publico/estado', { caixaAberto: true });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
const mkt = (cb) => set('lojas/L1/segredos/marketing', { cashback: { ativo: true, percentual: 10, validadeDias: 60, ...cb } });
let n = 0;
const W1 = '11987654321';
const pedir = async (tok, extra = {}, whats = W1) => j(await W.criarPedidoSeguro(req('https://x/api/pedidos', { slug: 'loja', checkoutToken: 'chk_val' + (++n) + 'abcdefghijklmnop', clienteNome: 'Ana', clienteWhatsapp: whats, tipoEntrega: 'retirada', formaPagamento: 'dinheiro', itens: [{ produtoId: 'p1', quantidade: 1 }], ...extra }, tok), env));
const concluir = async (id) => { get(`lojas/L1/pedidos/${id}`).status = 'concluido'; return j(await W.carimbarPedido(req('https://x/api/carimbar', { lojaId: 'L1', pedidoId: id }, 'dono1'), env)); };
const ficha = (w = W1) => get(`lojas/L1/clientes/${w}`) || {};
const saldo = async (tok, w = W1) => j(await W.consultarCashback(req(`https://x/api/cashback?loja=loja&whats=${w}`, null, tok), env, new URL(`https://x/api/cashback?loja=loja&whats=${w}`)));
const salvar = async (dados) => j(await W.marketingDono(req('https://x/api/marketing', { lojaId: 'L1', acao: 'salvar', secao: 'cashback', dados }, 'dono1'), env));
const DIA = 86400000;
const ms = (v) => (v ? Date.parse(v) : 0);
const limpar = () => set(`lojas/L1/clientes/${W1}`, {});

// 1) "Não expira"
mkt({ validadeModo: 'nunca' }); limpar();
let p = await pedir('g-ana'); let c = await concluir(p.id);
conferir('não expira: ganhou e o saldo fica sem data', c.cashbackGanhoCentavos === 300 && ficha().cashbackCentavos === 300 && !ficha().cashbackValidoAte, JSON.stringify(ficha()));
let s = await saldo('g-ana');
conferir('não expira: consulta mostra o saldo sem "vale até"', s.saldoCentavos === 300 && s.validoAte === null, JSON.stringify(s));
conferir('não expira: a vitrine sabe a regra', W.extraDaLoja({}, { cashback: { ativo: true, percentual: 5, validadeModo: 'nunca' } }).cashback.validadeModo === 'nunca');

// 2) "Expira em X dias sem comprar" (como antes)
mkt({ validadeModo: 'dias', validadeDias: 30 }); limpar();
p = await pedir('g-ana'); c = await concluir(p.id);
let ate = ms(ficha().cashbackValidoAte);
conferir('dias: vale 30 dias a partir do cashback', Math.abs(ate - (Date.now() + 30 * DIA)) < 60000, ficha().cashbackValidoAte);
mkt({ validadeDias: 45 }); // configuração antiga, sem modo
conferir('configuração antiga sem modo continua sendo "dias"', W.cfgCashback({ cashback: { ativo: true, percentual: 5, validadeDias: 45 } }).validadeModo === 'dias');

// 3) Data fixa
mkt({ validadeModo: 'data', validadeData: '2027-03-01' }); limpar();
p = await pedir('g-ana'); c = await concluir(p.id);
conferir('data fixa: vence em 01/03/2027 às 23:59 (horário de Brasília)', ficha().cashbackValidoAte && new Date(ficha().cashbackValidoAte).toISOString() === '2027-03-02T02:59:00.000Z', ficha().cashbackValidoAte);
mkt({ validadeModo: 'data', validadeData: '2026-01-10' }); limpar();
p = await pedir('g-ana'); c = await concluir(p.id);
ate = ms(ficha().cashbackValidoAte);
conferir('data fixa que já passou: o cashback novo não nasce vencido (vale os dias de sempre)', Math.abs(ate - (Date.now() + 60 * DIA)) < 60000, ficha().cashbackValidoAte);

// 4) Mudança de regra não encurta o saldo de quem já tem
mkt({ validadeModo: 'dias', validadeDias: 30 });
set(`lojas/L1/clientes/${W1}`, { contaUid: 'ana', cashbackCentavos: 500, cashbackValidoAte: new Date(Date.now() + 300 * DIA).toISOString() });
p = await pedir('g-ana'); c = await concluir(p.id);
ate = ms(ficha().cashbackValidoAte);
conferir('regra mais curta: quem tinha saldo até daqui a 300 dias continua com 300', Math.abs(ate - (Date.now() + 300 * DIA)) < 60000 && ficha().cashbackCentavos === 800, JSON.stringify(ficha()));
set(`lojas/L1/clientes/${W1}`, { contaUid: 'ana', cashbackCentavos: 500 }); // saldo de quando era "não expira"
p = await pedir('g-ana'); c = await concluir(p.id);
ate = ms(ficha().cashbackValidoAte);
conferir('era "não expira" e virou 30 dias: o saldo ganha o prazo inteiro a partir do cashback novo', Math.abs(ate - (Date.now() + 30 * DIA)) < 60000 && ficha().cashbackCentavos === 800, JSON.stringify(ficha()));
set(`lojas/L1/clientes/${W1}`, { contaUid: 'ana', cashbackCentavos: 500, cashbackValidoAte: new Date(Date.now() - DIA).toISOString() });
p = await pedir('g-ana'); c = await concluir(p.id);
conferir('saldo vencido é zerado antes do cashback novo', ficha().cashbackCentavos === 300, JSON.stringify(ficha()));

// 5) Loja desligou o cashback: não dá mais, mas o saldo vale até acabar
mkt({ ativo: false });
set(`lojas/L1/clientes/${W1}`, { contaUid: 'ana', cashbackCentavos: 1000, cashbackValidoAte: new Date(Date.now() + 10 * DIA).toISOString() });
conferir('desligado: a vitrine sabe que pode haver saldo', W.extraDaLoja({}, { cashback: { ativo: false, percentual: 10 } }).cashback.soSaldo === true);
conferir('loja que nunca teve cashback: nada', !W.extraDaLoja({}, {}).cashback.soSaldo);
s = await saldo('g-ana');
conferir('desligado: a dona da conta vê o saldo que sobrou', s.ativo === false && s.soSaldo === true && s.saldoCentavos === 1000, JSON.stringify(s));
s = await saldo(null);
conferir('desligado: sem conta não mostra saldo', s.ativo === false && !s.soSaldo && s.saldoCentavos === undefined, JSON.stringify(s));
s = await saldo('g-bia');
conferir('desligado: outra conta não vê o saldo', !s.soSaldo, JSON.stringify(s));
p = await pedir('g-ana', { usarCashback: true });
let pd = get(`lojas/L1/pedidos/${p.id}`);
conferir('desligado: usa o saldo no pedido', p.st === 201 && pd.cashbackUsadoCentavos === 1000 && pd.totalCentavos === 2000 && ficha().cashbackCentavos === 0, JSON.stringify(p));
c = await concluir(p.id);
conferir('desligado: não ganha cashback novo', !c.cashbackGanhoCentavos && ficha().cashbackCentavos === 0, JSON.stringify(c));
p = await pedir('g-ana', { usarCashback: true });
conferir('desligado e sem saldo: "usar cashback" não muda nada', p.st === 201 && !get(`lojas/L1/pedidos/${p.id}`).cashbackUsadoCentavos, JSON.stringify(p));
set(`lojas/L1/clientes/${W1}`, { contaUid: 'ana', cashbackCentavos: 400 });
await j(await W.contaClienteApi(req('https://x/api/conta', { slug: 'loja', acao: 'resumo' }, 'g-ana'), env)); // registra o WhatsApp da conta
const mc2 = await j(await W.contaClienteApi(req('https://x/api/conta', { slug: 'loja', acao: 'resumo' }, 'g-ana'), env));
conferir('desligado: Minha conta mostra o saldo que sobrou', mc2.cashback.soSaldo === true && mc2.cashback.saldoCentavos === 400, JSON.stringify(mc2.cashback));

// 6) Salvar a regra
let r = await salvar({ ativo: true, percentual: 10, validadeModo: 'data', validadeData: '2020-01-01' });
conferir('salvar data que já passou: recusado', r.st === 400 && /já passou/.test(r.erro), JSON.stringify(r));
r = await salvar({ ativo: true, percentual: 10, validadeModo: 'data' });
conferir('salvar data fixa sem data: recusado', r.st === 400, JSON.stringify(r));
r = await salvar({ ativo: true, percentual: 10, validadeModo: 'data', validadeData: '2030-12-31', validadeDias: 60 });
let cfg = get('lojas/L1/segredos/marketing').cashback;
conferir('salvar data fixa: gravado', r.st === 200 && cfg.validadeModo === 'data' && cfg.validadeData === '2030-12-31', JSON.stringify(cfg));
r = await salvar({ ativo: true, percentual: 10, validadeModo: 'nunca', validadeData: '2030-12-31' });
cfg = get('lojas/L1/segredos/marketing').cashback;
conferir('salvar "não expira": gravado (e a data some)', r.st === 200 && cfg.validadeModo === 'nunca' && cfg.validadeData === '', JSON.stringify(cfg));

console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
