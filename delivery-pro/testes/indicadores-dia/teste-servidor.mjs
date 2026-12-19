// Indicadores e relatório 💵 Dinheiro contam o caixa no MESMO dia (o dia em que ele abriu). Firestore de mentira, em memória.
// Rodar desta pasta: node ../mural/montar-worker.mjs ../../worker/index.js /tmp/w-ind.mjs && sed -i 's/export { muralApi };/export { muralApi, pdvApi };/' /tmp/w-ind.mjs && node teste-servidor.mjs /tmp/w-ind.mjs
const DB = new Map(); let ver = 0;
const base = 'projects/p/databases/(default)/documents/';
const toV = v => { if (v === null || v === undefined) return { nullValue: null }; if (v instanceof Date) return { timestampValue: v.toISOString() }; if (typeof v === 'boolean') return { booleanValue: v }; if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }; if (typeof v === 'string') return { stringValue: v }; if (Array.isArray(v)) return { arrayValue: { values: v.map(toV) } }; return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } }; };
const fromV = x => 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? x.timestampValue : 'arrayValue' in x ? (x.arrayValue.values || []).map(fromV) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, y]) => [k, fromV(y)])) : null;
const norm = (v) => (v instanceof Date ? v.toISOString() : v);
const set = (path, obj) => DB.set(path, { fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, norm(v)])), ut: String(++ver) });
const get = (path) => DB.get(path) && DB.get(path).fields;
const res = (st, j) => ({ ok: st < 300, status: st, json: async () => j, text: async () => JSON.stringify(j) });
const passa = (d, f) => { const a = d.fields[f.field.fieldPath]; const b = fromV(f.value); if (a === undefined) return false;
  return f.op === 'EQUAL' ? a === b : f.op === 'GREATER_THAN_OR_EQUAL' ? a >= b : f.op === 'LESS_THAN' ? a < b : f.op === 'GREATER_THAN' ? a > b : f.op === 'LESS_THAN_OR_EQUAL' ? a <= b : false; };
globalThis.fetch = async (url, op = {}) => {
  const u = String(url); const body = op.body ? JSON.parse(op.body) : null;
  if (u.endsWith(':commit')) {
    for (const w of body.writes) {
      const path = w.update.name.replace(base, ''); const cur = DB.get(path); const pc = w.currentDocument || {};
      if (pc.exists === false && cur) return res(409, { error: 'ALREADY_EXISTS' });
      if (pc.exists === true && !cur) return res(404, { error: 'NOT_FOUND' });
      let f = cur && w.updateMask ? { ...cur.fields } : {};
      const nf = Object.fromEntries(Object.entries(w.update.fields || {}).map(([k, v]) => [k, fromV(v)]));
      if (w.updateMask) for (const k of w.updateMask.fieldPaths) f[k] = nf[k]; else f = nf;
      DB.set(path, { fields: f, ut: String(++ver) });
    }
    return res(200, { writeResults: body.writes.map(() => ({})) });
  }
  if (u.endsWith(':runQuery')) {
    const pai = u.split('/documents/')[1].replace(':runQuery', '');
    const q = body.structuredQuery; const col = q.from[0].collectionId;
    const filtros = q.where ? (q.where.compositeFilter ? q.where.compositeFilter.filters.map(x => x.fieldFilter) : [q.where.fieldFilter]) : [];
    const out = [...DB.entries()].filter(([k]) => k.startsWith(pai + '/' + col + '/') && k.split('/').length === pai.split('/').length + 2)
      .filter(([, d]) => filtros.every(f => passa(d, f)))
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
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x@y', private_key: 'k' }) };
const L = 'lojas/loja1';
let ok = 0, falhas = 0;
const conf = (nome, cond, extra) => { if (cond) ok++; else { falhas++; console.log('❌', nome, extra !== undefined ? JSON.stringify(extra) : ''); } };
const pdv = async (corpo) => { const r = await W.pdvApi(new Request('https://x/api/pdv', { method: 'POST', headers: { Authorization: 'Bearer dono1' }, body: JSON.stringify({ lojaId: 'loja1', ...corpo }) }), env); return { st: r.status, d: await r.json() }; };

// Início de hoje no fuso da loja (São Paulo, -03:00)
const hojeSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const iniHoje = Date.parse(hojeSP + 'T00:00:00-03:00');
const agora = Date.now();
set(L, { nome: 'Pizza Come', fusoHorario: 'America/Sao_Paulo', plano: 'pro' });
set(`${L}/equipe/dono1`, { papel: 'dono', nome: 'Rodrigo' });
const fin = (s) => ({ saldoLiquidoCentavos: s, taxasCentavos: 0 });
// A: aberto 4 dias atrás, fechado hoje (o caso do turno #08)
set(`${L}/fechamentos_caixa/A_v1`, { status: 'selado', abertoEmMs: iniHoje - 4 * 86400000 + 3600000, fechadoEmMs: Math.min(agora - 60000, iniHoje + 60000), faturamentoCentavos: 90650, quantidade: 3, retiradaCentavos: 0, financeiro: fin(86950), canais: { presencial: { dinheiro: 0 } } });
// B: aberto e fechado hoje
set(`${L}/fechamentos_caixa/B_v1`, { status: 'selado', terminalId: 'CX3', abertoEmMs: iniHoje + 1000, fechadoEmMs: Math.max(iniHoje + 2000, agora - 30000), faturamentoCentavos: 8800, quantidade: 3, retiradaCentavos: 17280, financeiro: fin(8800), canais: { presencial: { dinheiro: 9130 } }, taxaServicoCentavos: 330 });
// C: aberto ontem e fechado ontem (fica em "ontem" nos dois)
set(`${L}/fechamentos_caixa/C_v1`, { status: 'selado', abertoEmMs: iniHoje - 86400000 + 3600000, fechadoEmMs: iniHoje - 86400000 + 7200000, faturamentoCentavos: 5000, quantidade: 1, retiradaCentavos: 5000, financeiro: fin(4000), canais: { presencial: { dinheiro: 5000 } } });

// 1) Indicadores "Hoje": conta o caixa pelo dia em que ABRIU
const ind = await pdv({ acao: 'indicadores', desdeMs: iniHoje, antesMs: iniHoje - 7 * 86400000 });
conf('indicadores responde', ind.st === 200, ind);
conf('hoje: só o caixa aberto hoje (B)', ind.d.atual.turnos === 1 && ind.d.atual.faturamento === 8800, ind.d.atual);
conf('hoje: saldo líquido só do B', ind.d.atual.saldo === 8800, ind.d.atual.saldo);
conf('antes de hoje: A e C', ind.d.anterior.turnos === 2 && ind.d.anterior.faturamento === 95650, ind.d.anterior);

// 2) Relatório Dinheiro do mês: o mesmo dia bate com os Indicadores
const [y, m] = hojeSP.split('-').map(Number);
const din = await pdv({ acao: 'dinheiro', ano: y, mes: m, dia: hojeSP });
conf('dinheiro responde', din.st === 200, din);
const g = (din.d.grupos || {})[hojeSP] || {};
conf('dinheiro hoje = indicadores hoje (vendas)', g.total === ind.d.atual.faturamento, { dinheiro: g.total, ind: ind.d.atual.faturamento });
conf('dinheiro hoje: malote (retirada) somado', g.retirada === 17280, g.retirada);
conf('caixa do dia traz retirada e dia em que fechou', (din.d.caixasDoDia || []).length === 1 && din.d.caixasDoDia[0].retirada === 17280 && din.d.caixasDoDia[0].diaFechou === hojeSP, din.d.caixasDoDia);
// O caixa A aparece no dia em que abriu, marcado como fechado depois
const diaA = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iniHoje - 4 * 86400000 + 3600000));
const [ya, ma] = diaA.split('-').map(Number);
const dinA = await pdv({ acao: 'dinheiro', ano: ya, mes: ma, dia: diaA });
const cA = (dinA.d.caixasDoDia || [])[0] || {};
conf('caixa A no dia em que abriu, com o dia em que fechou', cA.total === 90650 && cA.diaFechou === hojeSP, cA);

console.log(`${ok} de ${ok + falhas} conferências certas`);
process.exit(falhas ? 1 : 0);
