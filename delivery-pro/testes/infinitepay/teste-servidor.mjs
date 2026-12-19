// Teste da InfinitePay: Firestore e InfinitePay de mentira, em memória. Nada sai deste computador, nada é cobrado.
const DB = new Map(); let ver = 0;
const base = 'projects/p/databases/(default)/documents/';
const toV = v => { if (v === null || v === undefined) return { nullValue: null }; if (v instanceof Date) return { timestampValue: v.toISOString() }; if (typeof v === 'boolean') return { booleanValue: v }; if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }; if (typeof v === 'string') return { stringValue: v }; if (Array.isArray(v)) return { arrayValue: { values: v.map(toV) } }; return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } }; };
const fromV = x => 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? x.timestampValue : 'arrayValue' in x ? (x.arrayValue.values || []).map(fromV) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, y]) => [k, fromV(y)])) : null;
const set = (path, obj) => DB.set(path, { fields: obj, ut: String(++ver) });
const get = (path) => DB.get(path) && DB.get(path).fields;
// ---- InfinitePay de mentira ----
const IP = { chamadas: [], pagos: new Map(), falhar: false, semUrl: false, tagConta: 'pizzariateste', nLink: 0 };
const pagar = (pedidoId, nsu, slug, amount, metodo = 'pix', extra = {}) => IP.pagos.set(`${pedidoId}|${nsu}|${slug}`, { paid: true, amount, paid_amount: amount, installments: 1, capture_method: metodo, ...extra });
const res = (st, j) => ({ ok: st < 300, status: st, json: async () => j, text: async () => JSON.stringify(j) });
globalThis.fetch = async (url, op = {}) => {
  const u = String(url); const body = op.body ? JSON.parse(op.body) : null;
  if (u.startsWith('https://api.checkout.infinitepay.io')) {
    const cam = u.replace('https://api.checkout.infinitepay.io', '');
    IP.chamadas.push({ cam, body, headers: op.headers || {} });
    if (cam === '/links') {
      if (IP.falhar) return res(500, { message: 'erro' });
      if (IP.semUrl) return res(200, { id: 1 });
      return res(200, { url: `https://checkout.infinitepay.io/${body.handle}/link${++IP.nLink}` });
    }
    if (cam === '/payment_check') {
      const p = IP.pagos.get(`${body.order_nsu}|${body.transaction_nsu}|${body.slug}`);
      if (!p || body.handle !== IP.tagConta) return res(200, { success: false, paid: false });
      return res(200, { success: true, ...p });
    }
    return res(404, {});
  }
  if (u.startsWith('https://api.mercadopago.com')) return res(200, { id: 1, nickname: 'LOJA' });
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
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', pagoAte: new Date(Date.now() + 9e8).toISOString(), ativo: true });
set('lojas/L1/publico/cardapio_completo', { produtos: [{ id: 'p1', nome: 'Pizza', precoCentavos: 3000 }, { id: 'p2', nome: 'Coxinha', precoCentavos: 500, controlarEstoque: true, estoque: 100 }, { id: 'p3', nome: 'Bala', precoCentavos: 50 }] });
set('lojas/L1/publico/estado', { caixaAberto: true });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia' });
const ipCfg = async (c, tok = 'dono1') => j(await W.configInfinitePay(req('https://x/api/ip/config', { lojaId: 'L1', ...c }, tok), env));
const mpCfg = async (c, tok = 'dono1') => j(await W.configMercadoPago(req('https://x/api/mp/config', { lojaId: 'L1', ...c }, tok), env));
const webhook = async (corpo, loja = 'L1') => { const url = `https://x/api/ip/webhook?loja=${loja}`; const r = await W.webhookInfinitePay(req(url, corpo), env, new URL(url)); return { st: r.status, txt: await r.text() }; };
const verificar = async (c) => j(await W.verificarInfinitePay(req('https://x/api/ip/verificar', { slug: 'loja', ...c }), env));
const pdv = async (c, tok = 'dono1') => j(await W.pdvApi(req('https://x/api/pdv', { lojaId: 'L1', ...c }, tok), env));
let n = 0;
const pedir = async (extra = {}) => j(await W.criarPedidoSeguro(req('https://x/api/pedidos', { slug: 'loja', checkoutToken: 'chk_ip' + (++n) + 'abcdefghijklmnopq', clienteNome: 'Ana Souza', clienteWhatsapp: '119876543' + String(n).padStart(2, '0'), tipoEntrega: 'retirada', formaPagamento: 'infinitepay', itens: [{ produtoId: 'p1', quantidade: 1 }, { produtoId: 'p2', quantidade: 1 }], ...extra }), env));
const ped = (id) => get('lojas/L1/pedidos/' + id);
const estoque = () => get('lojas/L1/publico/cardapio_completo').produtos.find(p => p.id === 'p2').estoque;

// 1) Configuração
let r = await pedir();
conferir('InfinitePay desligada: pedido "Pix ou cartão online" é recusado', r.st === 409 && /desligado/.test(r.erro), JSON.stringify(r));
conferir('balcão não liga a InfinitePay', (await ipCfg({ acao: 'salvar', tag: 'pizzariateste' }, 'balc01')).st === 403);
conferir('InfiniteTag inválida é recusada', (await ipCfg({ acao: 'salvar', tag: 'a b c' })).st === 400);
conferir('chave de API inválida é recusada', (await ipCfg({ acao: 'salvar', tag: 'pizzariateste', apiKey: 'abc' })).st === 400);
await mpCfg({ acao: 'salvar', token: 'APP_USR-123456789012345678901234567890' });
r = await ipCfg({ acao: 'salvar', tag: 'pizzariateste' });
conferir('com Mercado Pago conectado, a InfinitePay não liga (uma só)', r.st === 409 && /Mercado Pago/.test(r.erro) && get('lojas/L1').infinitePayOnline !== true, JSON.stringify(r));
await mpCfg({ acao: 'desligar' });
r = await ipCfg({ acao: 'salvar', tag: '$PizzariaTeste' });
conferir('dono liga a InfinitePay (tag sem $ e minúscula)', r.ok === true && get('lojas/L1').infinitePayOnline === true && get('lojas/L1/segredos/infinitepay').tag === 'pizzariateste' && !get('lojas/L1/segredos/infinitepay').apiKey, JSON.stringify(r));
r = await mpCfg({ acao: 'salvar', token: 'APP_USR-123456789012345678901234567890' });
conferir('com InfinitePay ligada, o Mercado Pago não conecta', r.st === 409 && /InfinitePay/.test(r.erro));
r = await ipCfg({ acao: 'status' });
conferir('status mostra ligada e a tag', r.ligado === true && r.tag === 'pizzariateste' && r.temChaveApi === false);

// 2) Pedido e link de pagamento
const est0 = estoque();
r = await pedir();
let id = r.id; let p = ped(id);
let link = IP.chamadas.filter(c => c.cam === '/links').pop();
conferir('pedido criado esperando pagamento, com o endereço da InfinitePay', r.st === 201 && r.aguardandoInfinitePay === true && r.aguardandoPix === false && /^https:\/\/checkout\.infinitepay\.io\//.test(r.infinitePayUrl) && p.status === 'aguardando_pagamento' && p.pagamentoOnline === 'infinitepay', JSON.stringify(r));
conferir('link com a tag da loja, um item com o total do servidor e o número do pedido', link.body.handle === 'pizzariateste' && link.body.items.length === 1 && link.body.items[0].price === 3500 && link.body.order_nsu === id);
conferir('link volta para o acompanhamento e avisa no webhook da loja', link.body.redirect_url === `https://x/loja/pedido/${id}` && link.body.webhook_url === 'https://x/api/ip/webhook?loja=L1');
conferir('sem chave de API: sem X-Api-Key e sem options', !link.headers['X-Api-Key'] && !link.body.options);
conferir('estoque reservado ao criar', estoque() === est0 - 1);

// 3) Aviso que não confere não aprova
let w = await webhook({ order_nsu: id, transaction_nsu: 'nsu-falso-1', invoice_slug: 'slugfalso' });
conferir('aviso sem pagamento de verdade: pedido continua esperando', w.st === 200 && ped(id).status === 'aguardando_pagamento' && ped(id).pagamentoStatus !== 'aprovado');
w = await webhook({ order_nsu: id, transaction_nsu: 'x', invoice_slug: '<script>' });
conferir('aviso com dados inválidos é ignorado sem consultar', w.st === 200);

// 4) Pago no Pix (aviso da InfinitePay)
pagar(id, 'nsu-pix-0001', 'fatura1', 3500, 'pix');
const checksAntes = IP.chamadas.filter(c => c.cam === '/payment_check').length;
w = await webhook({ order_nsu: id, transaction_nsu: 'nsu-pix-0001', invoice_slug: 'fatura1', amount: 3500, paid_amount: 3500 });
p = ped(id);
conferir('Pix pago: pedido vai para a loja já pago', w.st === 200 && p.status === 'novo' && p.pagamentoStatus === 'aprovado' && p.formaPagamento === 'pix' && p.infinitePay.transactionNsu === 'nsu-pix-0001', JSON.stringify(p.infinitePay));
const chk = IP.chamadas.filter(c => c.cam === '/payment_check').pop();
conferir('conferência usa a tag DA LOJA, o pedido, a transação e a fatura', chk.body.handle === 'pizzariateste' && chk.body.order_nsu === id && chk.body.transaction_nsu === 'nsu-pix-0001' && chk.body.slug === 'fatura1' && IP.chamadas.filter(c => c.cam === '/payment_check').length === checksAntes + 1);
w = await webhook({ order_nsu: id, transaction_nsu: 'nsu-pix-0001', invoice_slug: 'fatura1' });
conferir('mesmo aviso de novo: não consulta nem muda nada', IP.chamadas.filter(c => c.cam === '/payment_check').length === checksAntes + 1 && ped(id).status === 'novo');

// 5) Pagou duas vezes o mesmo link
pagar(id, 'nsu-pix-0002', 'fatura1', 3500, 'pix');
await webhook({ order_nsu: id, transaction_nsu: 'nsu-pix-0002', invoice_slug: 'fatura1' });
conferir('segundo pagamento fica registrado para devolver', (ped(id).infinitePay.extras || []).length === 1 && ped(id).status === 'novo');
let d = await pdv({ acao: 'excecoes', deMs: Date.now() - 86400000, ateMs: Date.now() + 60000 });
conferir('exceções listam o pagamento duplicado', (d.infinitePayDuplicado || []).some(x => x.pedidoId === id && x.valorCentavos === 3500), JSON.stringify(d).slice(0, 300));

// 6) Cartão, pela volta do cliente (endereço com transaction_nsu e slug)
r = await pedir(); const idCartao = r.id;
pagar(idCartao, 'nsu-card-0001', 'fatura2', 3500, 'credit_card', { paid_amount: 3700, installments: 3 });
let v = await verificar({ pedidoId: idCartao, transactionNsu: 'nsu-card-0001', invoiceSlug: 'fatura2' });
p = ped(idCartao);
conferir('cartão pago pela volta do cliente: aprovado como crédito', v.pago === true && p.status === 'novo' && p.formaPagamento === 'credito' && p.infinitePay.parcelas === 3 && p.infinitePay.pagoCentavos === 3700, JSON.stringify(v));

// 7) Valor diferente (outro link com o mesmo número de pedido) não aprova
r = await pedir(); const idDiv = r.id;
pagar(idDiv, 'nsu-div-0001', 'fatura3', 100, 'pix');
await webhook({ order_nsu: idDiv, transaction_nsu: 'nsu-div-0001', invoice_slug: 'fatura3' });
p = ped(idDiv);
conferir('pago R$ 1,00 num pedido de R$ 35,00: não aprova e registra', p.status === 'aguardando_pagamento' && p.pagamentoStatus !== 'aprovado' && p.infinitePay.divergente.valorCentavos === 100);
IP.tagConta = 'outraconta';
pagar(idDiv, 'nsu-div-0002', 'fatura4', 3500, 'pix');
await webhook({ order_nsu: idDiv, transaction_nsu: 'nsu-div-0002', invoice_slug: 'fatura4' });
conferir('pagamento em outra conta InfinitePay não aprova', ped(idDiv).status === 'aguardando_pagamento');
IP.tagConta = 'pizzariateste';

// 8) Venceu: 30 min sem pagar
r = await pedir(); const idVence = r.id;
const estAntes = estoque();
DB.get('lojas/L1/pedidos/' + idVence).fields.criadoEm = new Date(Date.now() - 40 * 60000).toISOString();
v = await verificar({ pedidoId: idVence });
p = ped(idVence);
conferir('sem pagar em 30 min: cancelado e estoque devolvido', v.vencido === true && p.status === 'cancelado' && /a tempo/.test(p.motivoCancelamento) && estoque() === estAntes + 1, JSON.stringify(v));
// pagou depois de vencido
pagar(idVence, 'nsu-tarde-001', 'fatura5', 3500, 'credit_card');
await webhook({ order_nsu: idVence, transaction_nsu: 'nsu-tarde-001', invoice_slug: 'fatura5' });
p = ped(idVence);
conferir('pagou depois de vencido: pedido continua cancelado e marcado como pago', p.status === 'cancelado' && p.pagamentoStatus === 'aprovado' && p.infinitePay.pagoDepoisDeCancelar === true);
d = await pdv({ acao: 'excecoes', deMs: Date.now() - 86400000, ateMs: Date.now() + 60000 });
conferir('exceções listam para devolver, com o meio (cartão)', (d.pixADevolver || []).some(x => x.pedidoId === idVence && x.infinitePay === 'credito'), JSON.stringify(d.pixADevolver));
d = await pdv({ acao: 'devolucaoPix', pedidoId: idVence, valorCentavos: 3500, obs: 'devolvido no app' });
conferir('dono marca a devolução', d.ok === true && ped(idVence).devolucaoPix.valorCentavos === 3500, JSON.stringify(d));

// 9) Pedido novo limpa os abandonados da loja
r = await pedir(); const idVelho = r.id;
DB.get('lojas/L1/pedidos/' + idVelho).fields.criadoEm = new Date(Date.now() - 45 * 60000).toISOString();
r = await pedir();
conferir('ao criar outro pedido, o abandonado há mais de 30 min é cancelado', ped(idVelho).status === 'cancelado' && r.st === 201);
r = await pedir(); const idRecente = r.id;
DB.get('lojas/L1/pedidos/' + idRecente).fields.criadoEm = new Date(Date.now() - 31 * 60000).toISOString();
v = await verificar({ pedidoId: idRecente });
conferir('com 31 min ainda não cancela (folga de 2 min)', ped(idRecente).status === 'aguardando_pagamento');

// 10) Falhas na criação do link
const estF = estoque();
IP.falhar = true;
r = await pedir();
conferir('InfinitePay fora do ar: pedido não fica gravado e estoque volta', r.st === 502 && !ped(r.id || 'x') && estoque() === estF, JSON.stringify(r));
IP.falhar = false; IP.semUrl = true;
r = await pedir();
conferir('resposta sem endereço da InfinitePay: recusa', r.st === 502);
IP.semUrl = false;
r = await pedir({ itens: [{ produtoId: 'p3', quantidade: 1 }] });
conferir('pedido abaixo de R$ 1,00: recusado com aviso', r.st === 409 && /R\$ 1,00/.test(r.erro), JSON.stringify(r));

// 11) Com chave de API: link vence em 30 min e aceita um pagamento só
r = await ipCfg({ acao: 'salvar', tag: 'pizzariateste', apiKey: 'inchk_abcdefghijklmnop123' });
conferir('chave de API salva criptografada', r.temChaveApi === true && typeof get('lojas/L1/segredos/infinitepay').apiKey === 'object' && !JSON.stringify(get('lojas/L1/segredos/infinitepay')).includes('inchk_'));
r = await pedir();
link = IP.chamadas.filter(c => c.cam === '/links').pop();
conferir('com chave: X-Api-Key, valid_until em Brasília e single_payment', link.headers['X-Api-Key'] === 'inchk_abcdefghijklmnop123' && link.body.options.single_payment === true && /-03:00$/.test(link.body.options.valid_until), JSON.stringify(link.body.options));
r = await ipCfg({ acao: 'salvar', tag: 'pizzariateste' });
conferir('salvar a mesma tag sem chave mantém a chave', r.temChaveApi === true);
r = await ipCfg({ acao: 'salvar', tag: 'outratag' });
conferir('trocar a tag apaga a chave antiga', r.temChaveApi === false);

// 12) Outras formas continuam iguais; desligar
r = await pedir({ formaPagamento: 'dinheiro' });
conferir('pedido em dinheiro continua igual', r.st === 201 && ped(r.id).status === 'novo' && !ped(r.id).pagamentoOnline);
await ipCfg({ acao: 'desligar' });
conferir('desligar apaga a tag e desliga na loja', get('lojas/L1').infinitePayOnline === false && !get('lojas/L1/segredos/infinitepay'));
r = await pedir();
conferir('depois de desligar, "Pix ou cartão online" é recusado', r.st === 409);

console.log(`\n${ok} de ${ok + falhas} conferências certas`);
if (falhas) process.exit(1);
