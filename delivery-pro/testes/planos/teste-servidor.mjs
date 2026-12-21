// Planos Essencial x Pro (pedido do dono, 21/12/2026): as travas do Pro também no servidor.
// Rodar (nesta pasta): node montar-worker.mjs ../../worker/index.js /tmp/wpl.mjs && node teste-servidor.mjs /tmp/wpl.mjs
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
const chamar = async (fn, rota, corpo, tok = 'dono1') => { const r = await W[fn](new Request('https://x' + rota, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(corpo) }), env); return { st: r.status, ...(await r.json()) }; };
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const MSG = 'Este recurso é do plano Pro';
const ehPro = (r) => r.st === 403 && String(r.erro || '').startsWith(MSG);

for (const [loja, plano] of [['LE', 'essencial'], ['LP', 'pro'], ['LT', 'teste'], ['LS', null]]) {
  set(`lojas/${loja}`, { nome: 'Loja ' + loja, ...(plano ? { plano } : {}), ativo: true, fusoHorario: 'America/Sao_Paulo' });
  set(`lojas/${loja}/equipe/dono1`, { papel: 'dono', nome: 'Dono' });
  set(`lojas/${loja}/equipe/balc01`, { papel: 'balcao', nome: 'Bia' });
  set(`lojas/${loja}/entregadores/moto1`, { nome: 'Moto Um' });
  set(`lojas/${loja}/contas_pagar/c1`, { descricao: 'Aluguel', valorCentavos: 150000, vencimento: '2026-12-01', status: 'aberta', criadoPor: 'dono1' });
}
const Pro = ['confirmar', 'equipePagar', 'equipeLancamentos', 'previa', 'resolverDivergencia', 'antigasPagasFora', 'presenca', undefined];
const Livres = ['historico', 'equipeLista', 'caixasAbertos', 'avisoDonoStatus', 'avisosCaixa', 'confirmarEntrega', 'recusarEntrega'];

// 1) Acertos dos motoboys e pagamento da equipe
for (const acao of Pro) {
  const r = await chamar('acertosMotoboy', '/api/acertos', { lojaId: 'LE', acao, uid: 'moto1', pessoaId: 'moto1' });
  conferir(`Essencial: /api/acertos ${acao || 'listar'} é recusado (Pro)`, ehPro(r), JSON.stringify(r));
}
for (const acao of Livres) {
  const r = await chamar('acertosMotoboy', '/api/acertos', { lojaId: 'LE', acao });
  conferir(`Essencial: /api/acertos ${acao} continua livre`, !ehPro(r), JSON.stringify(r).slice(0, 200));
}
for (const loja of ['LP', 'LT', 'LS']) for (const acao of [undefined, 'previa', 'equipeLancamentos']) {
  const r = await chamar('acertosMotoboy', '/api/acertos', { lojaId: loja, acao, uid: 'moto1', pessoaId: 'moto1' });
  conferir(`${loja}: /api/acertos ${acao || 'listar'} não pede o Pro`, !ehPro(r), JSON.stringify(r).slice(0, 200));
}

// 2) Indicadores
{
  const e = await chamar('pdvApi', '/api/pdv', { lojaId: 'LE', acao: 'indicadores', desdeMs: Date.now() - 86400000, antesMs: Date.now() });
  conferir('Essencial: indicadores recusado (Pro)', ehPro(e), JSON.stringify(e));
  const p = await chamar('pdvApi', '/api/pdv', { lojaId: 'LP', acao: 'indicadores', desdeMs: Date.now() - 86400000, antesMs: Date.now() });
  conferir('Pro: indicadores responde', p.st === 200, JSON.stringify(p).slice(0, 200));
  const f = await chamar('pdvApi', '/api/pdv', { lojaId: 'LE', acao: 'fechamento', id: 'naoexiste01' });
  conferir('Essencial: ver um fechamento (aba Caixas) continua livre', !ehPro(f), JSON.stringify(f));
}

// 3) Mural: contas a vencer só no Pro
{
  const e = await chamar('muralApi', '/api/mural', { lojaId: 'LE' });
  conferir('Essencial: mural sem contas a pagar', e.st === 200 && !(e.eventos || []).some(x => x.tipo === 'conta'), JSON.stringify(e).slice(0, 300));
  const p = await chamar('muralApi', '/api/mural', { lojaId: 'LP' });
  conferir('Pro: mural mostra a conta a pagar', p.st === 200 && (p.eventos || []).some(x => x.tipo === 'conta'), JSON.stringify(p).slice(0, 300));
}

// 4) Rastreio (GPS) desligado pelo Master: o acompanhamento não devolve a posição
for (const [loja, gps, espera] of [['LP', undefined, true], ['LE', undefined, true], ['LP', 'off', false]]) {
  const l = get(`lojas/${loja}`); set(`lojas/${loja}`, { ...l, recursos: gps ? { gps } : {} });
  set(`slugs/s-${loja.toLowerCase()}`, { lojaId: loja });
  set(`lojas/${loja}/pedidos/PEDIDO0001`, { status: 'em_rota', chaveAcomp: 'k123', motoboyId: 'moto1', motoboyCoords: { lat: -23.5, lng: -46.6, faltaSeg: 300 }, gpsAtualizadoEm: new Date().toISOString() });
  const r = await chamar('acompanharPedido', '/api/acompanhar', { slug: `s-${loja.toLowerCase()}`, pedidoId: 'PEDIDO0001', chave: 'k123' }, '');
  const temPos = Boolean(r.pedido && r.pedido.motoboyCoords && r.pedido.motoboyCoords.lat);
  conferir(`${loja} gps ${gps || 'padrão'}: posição ${espera ? 'aparece' : 'não aparece'}`, r.st === 200 && temPos === espera, JSON.stringify(r).slice(0, 200));
}

console.log(`\n${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
