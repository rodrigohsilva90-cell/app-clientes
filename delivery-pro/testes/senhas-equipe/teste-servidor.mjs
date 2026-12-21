// Teste: o dono vê e troca a senha ou zera o PIN da equipe (21/12/2026). Conta Google e conta de outra loja ficam de fora.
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
// Logins falsos do Firebase Auth (só o hash da senha, como a Google guarda)
const LOGINS = {
  balc01: { localId: 'balc01', email: 'bia@x.com', passwordHash: 'h1', providerUserInfo: [{ providerId: 'password' }] },
  goog01: { localId: 'goog01', email: 'ana@gmail.com', providerUserInfo: [{ providerId: 'google.com' }] },
  outra01: { localId: 'outra01', email: 'leo@x.com', passwordHash: 'h3', providerUserInfo: [{ providerId: 'password' }] },
  moto01: { localId: 'moto01', email: 'ruan@x.com', passwordHash: 'h4', providerUserInfo: [{ providerId: 'password' }] }
};
const trocas = [];
const fBase = globalThis.fetch;
globalThis.fetch = async (url, op = {}) => {
  const u = String(url);
  if (u.includes('identitytoolkit') && u.endsWith('accounts:lookup')) { const b = JSON.parse(op.body); return res(200, { users: (b.localId || []).map(id => LOGINS[id]).filter(Boolean) }); }
  if (u.includes('identitytoolkit') && u.endsWith('accounts:update')) { const b = JSON.parse(op.body); trocas.push(b); LOGINS[b.localId].passwordHash = 'novo'; return res(200, { localId: b.localId }); }
  return fBase(url, op);
};
const W = await import(process.argv[2]);
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x', private_key: '' }) };
const eq = async (corpo, tok = 'dono1') => { const r = await W.gerenciarEquipe(new Request('https://x/api/equipe', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'CF-Connecting-IP': '1.1.1.' + Math.floor(Math.random() * 250) }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r.status, ...(await r.json().catch(() => ({}))) }; };
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
set('lojas/L1', { nome: 'Loja Teste', plano: 'pro', ativo: true, slug: 'loja' });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/dono222', { papel: 'dono', nome: 'Sócia' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima', email: 'bia@x.com' });
set('lojas/L1/equipe/goog01', { papel: 'balcao', nome: 'Ana Google' });
set('lojas/L1/equipe/outra01', { papel: 'cozinha', nome: 'Leo' });
set('lojas/L1/entregadores/moto01', { nome: 'Ruan Moto' });
set('acessosEquipe/balc01', { lojas: ['L1'] });
set('acessosEquipe/outra01', { lojas: ['L1', 'L9'] });
set('lojas/L1/segredos/pinOp_balc01', { sal: 's1', hash: 'x' });

let r = await eq({ acao: 'credenciais', uid: 'balc01' });
conferir('conta de e-mail e senha: mostra como entra, sem a senha (só hash)', r.st === 200 && r.email === 'bia@x.com' && r.podeTrocarSenha === true && r.google === false && !('senha' in r) && !JSON.stringify(r).includes('h1') && r.pinCaixa.temPin === true, JSON.stringify(r));
r = await eq({ acao: 'credenciais', uid: 'goog01' });
conferir('conta Google: não deixa ver nem trocar', r.st === 200 && r.google === true && r.podeTrocarSenha === false && r.motivo === 'google', JSON.stringify(r));
r = await eq({ acao: 'trocarSenha', uid: 'goog01', senha: 'novaSenha1' });
conferir('trocar senha de conta Google: recusado', r.st === 409 && /Google/.test(r.erro) && !trocas.length, JSON.stringify(r));
r = await eq({ acao: 'credenciais', uid: 'outra01' });
conferir('conta usada em outra loja: não troca daqui', r.st === 200 && r.podeTrocarSenha === false && r.motivo === 'outraLoja', JSON.stringify(r));
r = await eq({ acao: 'trocarSenha', uid: 'outra01', senha: 'novaSenha1' });
conferir('trocar senha de conta de outra loja: recusado', r.st === 409 && !trocas.length, JSON.stringify(r));
r = await eq({ acao: 'credenciais', uid: 'balc01' }, 'balc01');
conferir('funcionário (não dono): recusado', r.st === 403, JSON.stringify(r));
r = await eq({ acao: 'trocarSenha', uid: 'balc01', senha: 'nova12' }, 'balc01');
conferir('funcionário tentando trocar senha: recusado e nada muda', r.st === 403 && !trocas.length, JSON.stringify(r));
r = await eq({ acao: 'credenciais', uid: 'dono222' });
conferir('outro dono: recusado', r.st === 403, JSON.stringify(r));
r = await eq({ acao: 'trocarSenha', uid: 'balc01', senha: '123' });
conferir('senha curta: recusada', r.st === 400 && !trocas.length, JSON.stringify(r));
r = await eq({ acao: 'trocarSenha', uid: 'balc01', senha: 'novaSenha1' });
conferir('dono troca a senha da conta de e-mail: vai para o Firebase Auth', r.st === 200 && trocas.length === 1 && trocas[0].localId === 'balc01' && trocas[0].password === 'novaSenha1', JSON.stringify([r, trocas]));
const logs = [...DB.values()].map(d => d.fields).filter(l => l.acao === 'CREDENCIAL_EQUIPE');
conferir('auditoria: CREDENCIAL_EQUIPE sem a senha', logs.length === 1 && logs[0].detalhes.oque === 'senha' && !JSON.stringify(logs[0]).includes('novaSenha1'), JSON.stringify(logs));
r = await eq({ acao: 'credenciais', uid: 'moto01' });
conferir('motoboy: troca a senha, sem PIN do caixa', r.st === 200 && r.podeTrocarSenha === true && r.pinCaixa === null, JSON.stringify(r));
r = await eq({ acao: 'zerarPin', uid: 'balc01' });
conferir('zerar o PIN do caixa: apaga o hash (a pessoa cria outro)', r.st === 200 && !get('lojas/L1/segredos/pinOp_balc01'), JSON.stringify(r));
r = await eq({ acao: 'zerarPin', uid: 'balc01' });
conferir('zerar de novo: nada a fazer', r.st === 200 && r.jaSemPin === true, JSON.stringify(r));
r = await eq({ acao: 'credenciais', uid: 'naoExiste9' });
conferir('pessoa fora da equipe: 404', r.st === 404, JSON.stringify(r));
r = await eq({ acao: 'credenciais', uid: 'dono222' }, 'dono222');
conferir('a própria conta: manda usar "Esqueci minha senha"', r.st === 409 && /Esqueci minha senha/.test(r.erro), JSON.stringify(r));
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
