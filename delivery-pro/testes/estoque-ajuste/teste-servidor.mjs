// Teste: + e − no Estoque de hoje (21/12/2026). Não fica negativo, guarda quem, quando, motivo, antes e depois.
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
const est = async (corpo, tok = 'ger01') => { const r = await W.ajustarEstoque(new Request('https://x/api/estoque', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r.status, ...(await r.json().catch(() => ({}))) }; };
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
set('lojas/L1', { nome: 'Loja', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo' });
set('lojas/L1/equipe/ger01', { papel: 'balcao', nome: 'Gil Souza', gerente: true });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/publico/cardapio_completo', { produtos: [
  { id: 'p1', nome: 'Refri lata', precoCentavos: 500, controlarEstoque: true, estoque: 5 },
  { id: 'p2', nome: 'Camiseta', precoCentavos: 5000, controlarGrade: true, estoqueGrade: { 'P|-': 2, 'M|-': 0 } },
  { id: 'p3', nome: 'Pizza', precoCentavos: 4000 }] });
const card = () => get('lojas/L1/publico/cardapio_completo').produtos;
const ajs = () => [...DB.entries()].filter(([k]) => k.startsWith('lojas/L1/estoqueAjustes/')).map(([, d]) => d.fields);

let r = await est({ produtoId: 'p1', delta: 3, motivo: 'reposicao' });
conferir('➕ Adicionar 3 (reposição): 5 → 8', r.st === 200 && r.estoque === 8 && card()[0].estoque === 8, JSON.stringify(r));
r = await est({ produtoId: 'p1', delta: -10, motivo: 'quebra' });
conferir('➖ Retirar 10 com 8: recusado e nada muda (não fica negativo)', r.st === 409 && /Só tem 8/.test(r.erro) && card()[0].estoque === 8, JSON.stringify(r));
r = await est({ produtoId: 'p1', delta: -8, motivo: 'venda_balcao' });
conferir('➖ Retirar 8 (venda no balcão): 8 → 0', r.st === 200 && r.estoque === 0, JSON.stringify(r));
const ult = ajs().filter(a => a.produtoId === 'p1').pop();
conferir('ajuste guarda quem (uid e nome), motivo, antes e depois', ult && ult.por === 'ger01' && ult.porNome === 'Gil Souza' && ult.motivo === 'venda_balcao' && ult.antes === 8 && ult.depois === 0 && ult.em, JSON.stringify(ult));
r = await est({ produtoId: 'p1', delta: -1, motivo: 'quebra' });
conferir('➖ com estoque 0: recusado', r.st === 409 && card()[0].estoque === 0, JSON.stringify(r));
r = await est({ acao: 'definir', produtoId: 'p1', valor: 12, motivo: 'acerto' });
conferir('✏️ Contar: define 12', r.st === 200 && card()[0].estoque === 12, JSON.stringify(r));
r = await est({ produtoId: 'p2', variacao: 'P|-', delta: -3, motivo: 'quebra' });
conferir('variação: retirar 3 com 2 é recusado', r.st === 409 && card()[1].estoqueGrade['P|-'] === 2, JSON.stringify(r));
r = await est({ produtoId: 'p2', variacao: 'P|-', delta: -2, motivo: 'quebra' });
conferir('variação: retirar 2 com 2 zera', r.st === 200 && card()[1].estoqueGrade['P|-'] === 0, JSON.stringify(r));
r = await est({ produtoId: 'p2', variacao: 'M|-', delta: 4, motivo: 'reposicao' });
conferir('variação: adicionar 4', r.st === 200 && card()[1].estoqueGrade['M|-'] === 4, JSON.stringify(r));
r = await est({ produtoId: 'p3', delta: 1, motivo: 'reposicao' });
conferir('produto sem controle de estoque: recusado', r.st === 409, JSON.stringify(r));
r = await est({ produtoId: 'p1', delta: 0, motivo: 'reposicao' });
conferir('quantidade 0: recusada', r.st === 400, JSON.stringify(r));
r = await est({ acao: 'ajustes' }, 'dono1');
conferir('📜 Ajustes de hoje: lista com nome do produto, quem, motivo e antes/depois', r.st === 200 && r.ajustes.length === 5 && r.ajustes.some(a => a.nome === 'Refri lata' && a.motivo === 'venda_balcao' && a.porNome === 'Gil Souza' && a.antes === 8 && a.depois === 0), JSON.stringify(r).slice(0, 400));
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
