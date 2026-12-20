// Teste dos acessos de trabalho da conta Google (20/12/2026): /api/conta acao 'acessos' (Painel Master e lojas da equipe).
// Firestore de mentira, em memória. Nada sai deste computador.
// Rodar: node montar-worker.mjs ../../worker/index.js ./w.mjs && node teste-servidor.mjs ./w.mjs
const DB = new Map(); let ver = 0; let leituras = 0; const lidos = [];
const base = 'projects/p/databases/(default)/documents/';
const toV = v => { if (v === null || v === undefined) return { nullValue: null }; if (v instanceof Date) return { timestampValue: v.toISOString() }; if (typeof v === 'boolean') return { booleanValue: v }; if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }; if (typeof v === 'string') return { stringValue: v }; if (Array.isArray(v)) return { arrayValue: { values: v.map(toV) } }; return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } }; };
const fromV = x => 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? x.timestampValue : 'arrayValue' in x ? (x.arrayValue.values || []).map(fromV) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, y]) => [k, fromV(y)])) : null;
const set = (path, obj) => DB.set(path, { fields: obj, ut: String(++ver) });
const get = (path) => DB.has(path) ? DB.get(path).fields : null;
const res = (st, j) => ({ ok: st < 300, status: st, json: async () => j, text: async () => JSON.stringify(j) });
const enc = (k, d) => ({ name: base + k, fields: Object.fromEntries(Object.entries(d.fields).map(([a, b]) => [a, toV(b)])), updateTime: d.ut });
globalThis.fetch = async (url, op = {}) => {
  const u = String(url); const body = op.body ? JSON.parse(op.body) : null;
  if (u.endsWith(':commit')) {
    for (const w of body.writes) {
      if (w.delete) { DB.delete(w.delete.replace(base, '')); continue; }
      const path = w.update.name.replace(base, ''); const cur = DB.get(path);
      let f = cur && w.updateMask ? { ...cur.fields } : {};
      const nf = Object.fromEntries(Object.entries(w.update.fields || {}).map(([k, v]) => [k, fromV(v)]));
      if (w.updateMask) for (const k of w.updateMask.fieldPaths) f[k] = nf[k]; else f = nf;
      for (const t of w.updateTransforms || []) {
        if (t.appendMissingElements) { const a = Array.isArray(f[t.fieldPath]) ? [...f[t.fieldPath]] : []; t.appendMissingElements.values.map(fromV).forEach(v => { if (!a.includes(v)) a.push(v); }); f[t.fieldPath] = a; }
        if (t.removeAllFromArray) { const tira = t.removeAllFromArray.values.map(fromV); f[t.fieldPath] = (Array.isArray(f[t.fieldPath]) ? f[t.fieldPath] : []).filter(v => !tira.includes(v)); }
        if (t.setToServerValue) f[t.fieldPath] = new Date().toISOString();
      }
      DB.set(path, { fields: f, ut: String(++ver) });
    }
    return res(200, { writeResults: body.writes.map(() => ({})) });
  }
  if (u.endsWith(':batchGet')) { leituras += body.documents.length; body.documents.forEach(n => lidos.push(n.replace(base, ''))); return res(200, body.documents.map(n => { const k = n.replace(base, ''); const d = DB.get(k); return d ? { found: enc(k, d) } : { missing: n }; })); }
  if (u.endsWith(':runQuery')) {
    const pai = u.split('/documents/')[1].replace(':runQuery', '');
    const q = body.structuredQuery; const col = q.from[0].collectionId; const ff = q.where.fieldFilter;
    const lista = [...DB.entries()].filter(([k, d]) => k.startsWith(pai + '/' + col + '/') && k.split('/').length === pai.split('/').length + 2 && d.fields[ff.field.fieldPath] === fromV(ff.value));
    return res(200, lista.slice(0, q.limit || 100).map(([k, d]) => ({ document: enc(k, d) })));
  }
  if (u.includes('/documents/')) {
    const path = decodeURIComponent(u.split('/documents/')[1].split('?')[0]); leituras++; lidos.push(path);
    const d = DB.get(path);
    if (d) return res(200, enc(path, d));
    if (path.split('/').length % 2 === 1) return res(200, { documents: [...DB.entries()].filter(([k]) => k.startsWith(path + '/') && k.split('/').length === path.split('/').length + 1).map(([k, x]) => enc(k, x)) });
    return res(404, {});
  }
  throw new Error('fetch inesperado ' + u);
};
const W = await import(process.argv[2]);
const env = { MASTER_UIDS: 'mestre1, outro', FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x@y', private_key: 'k' }) };
let ok = 0, falhas = 0;
const conf = (n, c, x) => { if (c) ok++; else { falhas++; console.log('❌', n, x !== undefined ? JSON.stringify(x) : ''); } };
const acessos = async (tok) => { const r = await W.contaClienteApi(new Request('https://x/api/conta', { method: 'POST', headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), 'CF-Connecting-IP': 'ip' + Math.random() }, body: JSON.stringify({ acao: 'acessos' }) }), env); return { st: r.status, d: await r.json() }; };
const loja = (id, slug, extra = {}) => set(`lojas/${id}`, { nome: 'Loja ' + slug, slug, ...extra });
loja('LA', 'pizza-a', { donoUid: 'dona' }); loja('LB', 'burger-b'); loja('LC', 'fechada-c', { ativo: false });
set('lojas/LA/equipe/dona', { papel: 'dono' }); set('lojas/LB/equipe/dona', { papel: 'balcao' }); set('lojas/LC/equipe/dona', { papel: 'balcao' });
set('lojas/LB/entregadores/moto01', { nome: 'Moto' });
set('usuarios/dona', { lojaId: 'LA', slug: 'pizza-a', roles: ['balcao'] });
set('usuarios/moto01', { lojaId: 'LB', slug: 'burger-b', roles: ['motoboy'] });
set('usuarios/mestre1', { roles: ['cliente', 'balcao', 'motoboy'] });

let r = await acessos(null);
conf('sem conta: 401', r.st === 401, r);
r = await acessos('s:dona');
conf('login de senha (não Google): 401', r.st === 401, r);
r = await acessos('g:mestre1');
conf('Master: master true e sem lojas', r.st === 200 && r.d.master === true && Array.isArray(r.d.lojas) && r.d.lojas.length === 0, r.d);
r = await acessos('g:dona');
conf('dona: não é master', r.d.master === false, r.d);
conf('dona: 2 lojas (a desligada fica fora), a do perfil primeiro', r.d.lojas.length === 2 && r.d.lojas[0].slug === 'pizza-a' && r.d.lojas[0].papel === 'dono' && r.d.lojas[0].tela === 'painel' && r.d.lojas[1].slug === 'burger-b', r.d.lojas);
conf('dona: resposta sem lojaId nem dados pessoais', !JSON.stringify(r.d).includes('LA') && !JSON.stringify(r.d).includes('@'), r.d);
r = await acessos('g:moto01');
conf('motoboy: tela do motoboy', r.d.lojas.length === 1 && r.d.lojas[0].tela === 'motoboy' && r.d.lojas[0].papel === 'entregador', r.d);
const antes = leituras;
r = await acessos('g:cliente9');
conf('cliente comum: nada', r.st === 200 && r.d.master === false && r.d.lojas.length === 0, r.d);
conf('cliente comum: não varre as lojas (poucas leituras)', leituras - antes <= 3, leituras - antes);
conf('cliente comum: nada gravado', !get('acessosEquipe/cliente9') && !get('usuarios/cliente9'));
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
