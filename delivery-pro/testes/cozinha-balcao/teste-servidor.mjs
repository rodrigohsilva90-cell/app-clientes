// Teste da cozinha do balcão (servidor). Firestore de mentira, em memória: nada sai deste computador.
import crypto from 'crypto';
const DB = new Map(); let ver = 0;
const base = 'projects/p/databases/(default)/documents/';
const toV = v => { if (v === null || v === undefined) return { nullValue: null }; if (v instanceof Date) return { timestampValue: v.toISOString() }; if (typeof v === 'boolean') return { booleanValue: v }; if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }; if (typeof v === 'string') return { stringValue: v }; if (Array.isArray(v)) return { arrayValue: { values: v.map(toV) } }; return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } }; };
const fromV = x => 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? x.timestampValue : 'arrayValue' in x ? (x.arrayValue.values || []).map(fromV) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, y]) => [k, fromV(y)])) : null;
// guarda tudo como JSON (datas viram texto ISO, como o Firestore devolve)
const norm = (o) => JSON.parse(JSON.stringify(o));
const set = (path, obj) => DB.set(path, { fields: norm(obj), ut: String(++ver) });
const get = (path) => DB.get(path) && DB.get(path).fields;
const res = (st, j) => ({ ok: st < 300, status: st, json: async () => j, text: async () => JSON.stringify(j) });
const cmp = (a, b) => { const x = typeof a === 'string' && /^\d{4}-\d\d-\d\dT/.test(a) ? Date.parse(a) : a; const y = typeof b === 'string' && /^\d{4}-\d\d-\d\dT/.test(b) ? Date.parse(b) : b; return x < y ? -1 : x > y ? 1 : 0; };
const passa = (d, f) => {
  const v = d[f.field.fieldPath], w = fromV(f.value);
  if (v === undefined) return false;
  if (f.op === 'EQUAL' || !f.op) return v === w;
  if (f.op === 'GREATER_THAN_OR_EQUAL') return cmp(v, w) >= 0;
  if (f.op === 'LESS_THAN') return cmp(v, w) < 0;
  if (f.op === 'GREATER_THAN') return cmp(v, w) > 0;
  if (f.op === 'LESS_THAN_OR_EQUAL') return cmp(v, w) <= 0;
  throw new Error('op ' + f.op);
};
globalThis.fetch = async (url, op = {}) => {
  const u = String(url); const body = op.body ? JSON.parse(op.body) : null;
  if (u.endsWith(':commit')) {
    const results = [];
    for (const w of body.writes) {
      if (w.delete) { DB.delete(w.delete.replace(base, '')); results.push({}); continue; }
      if (w.transform) { // só acrescentar na lista (adicionarNaLista)
        const path = w.transform.document.replace(base, ''); const cur = DB.get(path);
        if (!cur) return res(404, { error: 'NOT_FOUND' });
        const f = { ...cur.fields };
        for (const t of w.transform.fieldTransforms) f[t.fieldPath] = [...(Array.isArray(f[t.fieldPath]) ? f[t.fieldPath] : []), ...norm(t.appendMissingElements.values.map(fromV))];
        DB.set(path, { fields: f, ut: String(++ver) }); results.push({}); continue;
      }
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
        else if (t.appendMissingElements) { f[t.fieldPath] = [...(Array.isArray(f[t.fieldPath]) ? f[t.fieldPath] : []), ...t.appendMissingElements.values.map(fromV)]; tr.push({}); }
        else { f[t.fieldPath] = new Date().toISOString(); tr.push(toV(f[t.fieldPath])); }
      }
      DB.set(path, { fields: f, ut: String(++ver) }); results.push({ transformResults: tr });
    }
    return res(200, { writeResults: results });
  }
  if (u.endsWith(':runQuery')) {
    const pai = u.split('/documents/')[1].replace(':runQuery', '');
    const sq = body.structuredQuery; const col = sq.from[0].collectionId;
    const filtros = sq.where ? (sq.where.compositeFilter ? sq.where.compositeFilter.filters.map(x => x.fieldFilter) : [sq.where.fieldFilter]) : [];
    const out = [...DB.entries()].filter(([k]) => k.startsWith(pai + '/' + col + '/') && k.split('/').length === pai.split('/').length + 2)
      .filter(([, d]) => filtros.every(f => passa(d.fields, f)))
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
  throw new Error('fetch inesperado ' + u);
};
const W = await import(process.argv[2]);
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x', private_key: '' }) };
const pdv = async (corpo, tok = 'balc01') => { const r = await W.pdvApi(new Request('https://x/api/pdv', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r.status, ...(await r.json()) }; };
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const tk = (pid) => get(`lojas/L1/cozinha/pdv_${pid}`);

// ----- Loja e cardápio: Pizzas vão para a cozinha; Bebidas não (menos o suco natural); Pudim fica em Pizzas mas não vai -----
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo' });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima' });
set('lojas/L1/equipe/balc02', { papel: 'balcao', nome: 'Caio' });
set('lojas/L1/publico/cardapio_completo', {
  categorias: [{ id: 'cPiz', nome: 'Pizzas' }, { id: 'cBeb', nome: 'Bebidas', vaiParaKds: false }],
  produtos: [
    { id: 'piz', nome: 'Pizza Calabresa', categoriaId: 'cPiz', precoCentavos: 5000 },
    { id: 'pud', nome: 'Pudim pronto', categoriaId: 'cPiz', precoCentavos: 1200, vaiParaKds: false },
    { id: 'coc', nome: 'Coca 2L', categoriaId: 'cBeb', precoCentavos: 1500 },
    { id: 'suc', nome: 'Suco natural', categoriaId: 'cBeb', precoCentavos: 900, vaiParaKds: true },
  ] });
const pedido = (id, itens, extra = {}) => set(`lojas/L1/pedidos/${id}`, { status: 'concluido', origem: 'pdv', operadorId: 'balc01', operadorNome: 'Bia Lima', terminalId: 'CX01', terminalNome: 'Cx 1', numeroPedido: 41, itens, ...extra });
const it = (produtoId, nome, quantidade = 1, obs = '') => ({ produtoId, nome, quantidade, obs, detalhes: ['Borda catupiry'] });

// 1) Venda mista: só pizza e suco vão; coca e pudim ficam fora
pedido('PEDMISTO01', [it('piz', 'Pizza Calabresa', 2, 'sem cebola'), it('coc', 'Coca 2L'), it('suc', 'Suco natural'), it('pud', 'Pudim pronto')]);
let r = await pdv({ acao: 'ticketCozinha', pedidoId: 'PEDMISTO01', numeroPedido: 41 });
let t = tk('PEDMISTO01');
conferir('venda mista: cria o ticket da cozinha', r.st === 200 && r.ticketId === 'pdv_PEDMISTO01' && t, JSON.stringify(r));
conferir('ticket só com os itens que vão para a cozinha', t && t.itens.length === 2 && t.itens.map(i => i.nome).join('|') === 'Pizza Calabresa|Suco natural', JSON.stringify(t && t.itens));
conferir('ticket conta os itens que ficaram fora', t && t.itensSemCozinha === 2);
conferir('ticket do balcão: tipo, caixa, número, status novo', t && t.tipo === 'balcao' && t.origem === 'caixa' && t.terminalId === 'CX01' && t.numeroPedido === 41 && t.status === 'novo' && t.pronto === false && t.pedidoId === 'PEDMISTO01');
conferir('ticket guarda quantidade, adicionais e observação', t && t.itens[0].quantidade === 2 && t.itens[0].obs === 'sem cebola' && t.itens[0].detalhes[0] === 'Borda catupiry');
r = await pdv({ acao: 'ticketCozinha', pedidoId: 'PEDMISTO01', numeroPedido: 41 });
const qtd = [...DB.keys()].filter(k => k.startsWith('lojas/L1/cozinha/')).length;
conferir('mandar de novo (internet caiu) não cria outro ticket', r.st === 200 && qtd === 1, JSON.stringify([r, qtd]));

// 2) Venda só de bebida: nada vai para a cozinha
pedido('PEDBEBIDA1', [it('coc', 'Coca 2L', 3), it('pud', 'Pudim pronto')]);
r = await pdv({ acao: 'ticketCozinha', pedidoId: 'PEDBEBIDA1' });
conferir('venda só de bebida e pudim: não cria ticket', r.st === 200 && r.ticketId === null && r.semItens === true && !tk('PEDBEBIDA1'), JSON.stringify(r));

// 3) Venda que ainda não subiu: o app tenta de novo
r = await pdv({ acao: 'ticketCozinha', pedidoId: 'PEDNAOVEIO' });
conferir('venda ainda não gravada: 409 (o caixa tenta de novo)', r.st === 409 && !tk('PEDNAOVEIO'), JSON.stringify(r));

// 4) Venda de outro operador: recusa; o dono pode
pedido('PEDDOCAIO1', [it('piz', 'Pizza Calabresa')], { operadorId: 'balc02', operadorNome: 'Caio' });
r = await pdv({ acao: 'ticketCozinha', pedidoId: 'PEDDOCAIO1' });
conferir('Bia não manda para a cozinha a venda do Caio', r.st === 403 && !tk('PEDDOCAIO1'), JSON.stringify(r));
r = await pdv({ acao: 'ticketCozinha', pedidoId: 'PEDDOCAIO1' }, 'dono1');
conferir('o dono pode mandar a venda de outro operador', r.st === 200 && tk('PEDDOCAIO1'), JSON.stringify(r));

// 5) Venda já cancelada não vai
pedido('PEDCANCEL1', [it('piz', 'Pizza Calabresa')], { status: 'cancelado' });
r = await pdv({ acao: 'ticketCozinha', pedidoId: 'PEDCANCEL1' });
conferir('venda cancelada não vai para a cozinha', r.st === 409 && !tk('PEDCANCEL1'), JSON.stringify(r));

// 6) Cancelar a venda: a cozinha recebe o aviso em vermelho
r = await pdv({ acao: 'cancelarTicketCozinha', pedidoId: 'PEDMISTO01' });
conferir('venda ainda não cancelada: não marca nada', r.st === 409 && !tk('PEDMISTO01').cancelado, JSON.stringify(r));
set('lojas/L1/pedidos/PEDMISTO01', { ...get('lojas/L1/pedidos/PEDMISTO01'), status: 'cancelado' });
r = await pdv({ acao: 'cancelarTicketCozinha', pedidoId: 'PEDMISTO01' });
t = tk('PEDMISTO01');
conferir('venda cancelada: ticket fica CANCELADO e sem "ciente"', r.st === 200 && r.avisados === 1 && t.cancelado === true && t.ciente === false && t.canceladoPorNome === 'Bia Lima' && t.canceladoEmMs > 0, JSON.stringify([r, t]));
r = await pdv({ acao: 'cancelarTicketCozinha', pedidoId: 'PEDMISTO01' });
conferir('cancelar de novo não avisa duas vezes', r.st === 200 && r.avisados === 0, JSON.stringify(r));
// ticket já entregue não volta a apitar
set('lojas/L1/cozinha/pdv_PEDDOCAIO1', { ...tk('PEDDOCAIO1'), status: 'servido' });
set('lojas/L1/pedidos/PEDDOCAIO1', { ...get('lojas/L1/pedidos/PEDDOCAIO1'), status: 'cancelado' });
r = await pdv({ acao: 'cancelarTicketCozinha', pedidoId: 'PEDDOCAIO1' }, 'dono1');
conferir('ticket já entregue ao cliente não vira aviso de cancelado', r.st === 200 && r.avisados === 0 && !tk('PEDDOCAIO1').cancelado, JSON.stringify(r));

// 7) Loja com a tela da cozinha desligada: não cria nada
set('lojas/L1', { ...get('lojas/L1'), recursos: { kds: 'off' } });
pedido('PEDSEMKDS1', [it('piz', 'Pizza Calabresa')]);
r = await pdv({ acao: 'ticketCozinha', pedidoId: 'PEDSEMKDS1' });
conferir('tela da cozinha desligada: não cria ticket', r.st === 200 && r.semCozinha === true && !tk('PEDSEMKDS1'), JSON.stringify(r));
set('lojas/L1', { ...get('lojas/L1'), recursos: {} });

console.log(`\n${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
