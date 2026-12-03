// Firestore REST de mentira em memória (só o que o Worker usa)
const DB = new Map(); let ver = 0;
const base = 'projects/p/databases/(default)/documents/';
const toV = v => { if (v === null || v === undefined) return { nullValue: null }; if (v instanceof Date) return { timestampValue: v.toISOString() }; if (typeof v === 'boolean') return { booleanValue: v }; if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }; if (typeof v === 'string') return { stringValue: v }; if (Array.isArray(v)) return { arrayValue: { values: v.map(toV) } }; return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } }; };
const fromV = x => 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? x.timestampValue : 'arrayValue' in x ? (x.arrayValue.values || []).map(fromV) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, y]) => [k, fromV(y)])) : null;
const set = (path, obj) => DB.set(path, { fields: obj, ut: String(++ver) });
globalThis.fetch = async (url, op = {}) => {
  const u = String(url); const body = op.body ? JSON.parse(op.body) : null;
  const res = (st, j) => ({ ok: st < 300, status: st, json: async () => j, text: async () => JSON.stringify(j) });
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
      if (w.updateMask) for (const k of w.updateMask.fieldPaths) f[k] = nf[k]; else f = nf;
      const tr = [];
      for (const t of w.updateTransforms || []) {
        if (t.increment) { f[t.fieldPath] = (Number(f[t.fieldPath]) || 0) + Number(fromV(t.increment)); tr.push(toV(f[t.fieldPath])); }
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
    const path = u.split('/documents/')[1].split('?')[0];
    const d = DB.get(path);
    if (d) return res(200, { fields: Object.fromEntries(Object.entries(d.fields).map(([a, b]) => [a, toV(b)])), updateTime: d.ut });
    // listagem de coleção
    const docs = [...DB.entries()].filter(([k]) => k.startsWith(path + '/') && k.split('/').length === path.split('/').length + 1)
      .map(([k, x]) => ({ name: base + k, fields: Object.fromEntries(Object.entries(x.fields).map(([a, b]) => [a, toV(b)])) }));
    return docs.length || path.split('/').length % 2 === 1 ? res(200, { documents: docs }) : res(404, {});
  }
  if (u.includes('challenges.cloudflare')) return res(200, { success: true });
  throw new Error('fetch inesperado ' + u);
};
const W = await import('./w.mjs');
const env = { MP_CHAVE: 'k', FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x', private_key: '' }) };
const req = (url, corpo, tok) => new Request(url, { method: corpo ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.1.1.' + Math.random(), ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
const j = async r => ({ st: r.status, ...(await r.json()) });
// Loja aberta 24h com cardápio e fidelidade: 3 pedidos = prêmio de R$10, mínimo R$20
set('slugs/loja', { lojaId: 'L1', ativo: true });
set('lojas/L1', { nome: 'Loja', plano: 'pro', pagoAte: new Date(Date.now() + 9e8).toISOString(), ativo: true, pixOnline: true, antiTrote: { ativo: true, limiteCentavos: 8000 } });
set('lojas/L1/publico/cardapio_completo', { produtos: [{ id: 'p1', nome: 'Pizza', precoCentavos: 3000 }, { id: 'p2', nome: 'Coxinha', precoCentavos: 500, controlarEstoque: true, estoque: 3 }, { id: 'p3', nome: 'Bolo', precoCentavos: 1000, controlarEstoque: true, estoque: 0, estoqueDiario: 5, estoqueRepostoEm: '2020-01-01' }] });
set('lojas/L1/publico/estado', { caixaAberto: true });
set('lojas/L1/equipe/dono1', { papel: 'dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao' });
let n = 0;
const pedir = async (extra = {}) => j(await W.criarPedidoSeguro(req('https://x/api/pedidos', { slug: 'loja', checkoutToken: 'chk_teste' + (++n) + 'abcdefgh', clienteNome: 'Ana', clienteWhatsapp: '1198765432' + (n % 10), tipoEntrega: 'retirada', formaPagamento: 'dinheiro', itens: [{ produtoId: 'p2', quantidade: 1 }], ...extra }), env));
const est = () => Object.fromEntries(DB.get('lojas/L1/publico/cardapio_completo').fields.produtos.map(p => [p.id, [p.estoque, p.estoqueRepostoEm]]));
const aj = async (c, tok = 'balc01') => j(await W.ajustarEstoque(req('https://x/api/estoque', { lojaId: 'L1', ...c }, tok), env));
set('lojas/L1/equipe/balc01', { papel: 'balcao' });
const cp = DB.get('lojas/L1/publico/cardapio_completo').fields;
cp.produtos.push({ id: 'cam1', nome: 'Camiseta', precoCentavos: 0, controlarGrade: true,
  estoqueGrade: { 'P|Preto': 2, 'P|Branco': 0, 'M|Preto': 1, 'M|Branco': 5 },
  grupos: [{ tipo: 'tamanho', titulo: 'Tamanho', minimo: 1, maximo: 1, regraDePreco: 'SOMA', opcoes: [{ nome: 'P', precoCentavos: 5000 }, { nome: 'M', precoCentavos: 5500 }] },
           { tipo: 'cor', titulo: 'Cor', minimo: 1, maximo: 1, regraDePreco: 'SOMA', opcoes: [{ nome: 'Preto', precoCentavos: 0 }, { nome: 'Branco', precoCentavos: 0 }] }] });
DB.get('lojas/L1').fields.pixOnline = false; DB.get('lojas/L1').fields.antiTrote = null;
const grade = () => JSON.stringify(DB.get('lojas/L1/publico/cardapio_completo').fields.produtos.find(p => p.id === 'cam1').estoqueGrade);
const out = {};
const coxa = () => DB.get('lojas/L1/publico/cardapio_completo').fields.produtos.find(p => p.id === 'p2').estoque;
// 1) Números em sequência
const a = await pedir({ itens: [{ produtoId: 'p2', quantidade: 2 }, { produtoId: 'cam1', quantidade: 1, selecoes: { 0: [0], 1: [0] } }] });
const b = await pedir({ itens: [{ produtoId: 'p1', quantidade: 1 }] });
out.numeros = [a.numeroPedido, b.numeroPedido];
out.numBalcao = await j(await W.numeroPedidoBalcao(req('https://x/api/numero', { lojaId: 'L1' }, 'balc01'), env));
set('lojas/L1/equipe/semPapel1', {});
out.numSemPapel = await j(await W.numeroPedidoBalcao(req('https://x/api/numero', { lojaId: 'L1' }, 'semPapel1'), env));
out.numEstranho = (await j(await W.numeroPedidoBalcao(req('https://x/api/numero', { lojaId: 'L1' }, 'ninguem1'), env))).st;
// 2) Devolver estoque
out.antes = [coxa(), grade()];
out.naoCancelado = await aj({ acao: 'devolver', pedidoId: a.id });
DB.get('lojas/L1/pedidos/' + a.id).fields.status = 'cancelado';
out.devolve = (await aj({ acao: 'devolver', pedidoId: a.id })).devolvido;
out.depois = [coxa(), grade()];
out.deNovo = await aj({ acao: 'devolver', pedidoId: a.id });
out.depois2 = coxa();
// balcão: só devolve se houve a baixa
out.vendaBalcao = (await aj({ acao: 'venda', pedidoId: 'balcaoX12', itens: [{ produtoId: 'p2', quantidade: 1, selecoes: {} }] })).estoque;
set('lojas/L1/pedidos/balcaoX12', { status: 'cancelado', canal: 'balcao', itens: [{ produtoId: 'p2', quantidade: 1 }], criadoEm: new Date().toISOString() });
out.devBalcao = [(await aj({ acao: 'devolver', pedidoId: 'balcaoX12' })).devolvido, coxa()];
set('lojas/L1/pedidos/balcaoSemBaixa', { status: 'cancelado', canal: 'balcao', itens: [{ produtoId: 'p2', quantidade: 3 }], criadoEm: new Date().toISOString() });
out.semBaixa = [(await aj({ acao: 'devolver', pedidoId: 'balcaoSemBaixa' })).estoque, coxa()];
// em rota: não devolve
set('lojas/L1/pedidos/rota12345', { status: 'cancelado', canal: 'vitrine', canceladoEmRota: true, itens: [{ produtoId: 'p2', quantidade: 1 }] });
out.emRota = [await aj({ acao: 'devolver', pedidoId: 'rota12345' }), coxa()];
// prêmio fidelidade volta
set('lojas/L1/clientes/11999990000', { premiosUsados: 1, carimbos: 10 });
set('lojas/L1/pedidos/premio123', { status: 'cancelado', canal: 'vitrine', clienteWhatsapp: '11999990000', descontoFidelidadeCentavos: 1000, itens: [] });
await aj({ acao: 'devolver', pedidoId: 'premio123' });
out.premiosUsados = DB.get('lojas/L1/clientes/11999990000').fields.premiosUsados;
out.cozinha = (set('lojas/L1/equipe/coz001', { papel: 'cozinha' }), (await aj({ acao: 'devolver', pedidoId: 'premio123' }, 'coz001')).st);
console.log(JSON.stringify(out));
