// Teste do "Excluir loja" do Master: apaga também os logins (e-mail e senha) de quem só trabalhava na loja.
// Firestore e logins de mentira, em memória. Nada sai deste computador.
// Rodar: node montar-worker.mjs ../../worker/index.js /tmp/w.mjs && node teste-servidor.mjs /tmp/w.mjs
//        MAX=3 node montar-worker.mjs ../../worker/index.js /tmp/w3.mjs && PARTES=1 node teste-servidor.mjs /tmp/w3.mjs
const DB = new Map(); const LOGINS = new Set(); let ver = 0;
const base = 'projects/p/databases/(default)/documents/';
const toV = v => { if (v === null || v === undefined) return { nullValue: null }; if (typeof v === 'boolean') return { booleanValue: v }; if (typeof v === 'number') return { integerValue: String(v) }; if (typeof v === 'string') return { stringValue: v }; if (Array.isArray(v)) return { arrayValue: { values: v.map(toV) } }; return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } }; };
const fromV = x => 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? x.timestampValue : 'arrayValue' in x ? (x.arrayValue.values || []).map(fromV) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, y]) => [k, fromV(y)])) : null;
const set = (path, obj) => DB.set(path, { fields: obj, ut: String(++ver) });
const res = (st, j) => ({ ok: st < 300, status: st, json: async () => j, text: async () => JSON.stringify(j) });
const enc = (k, d) => ({ name: base + k, fields: Object.fromEntries(Object.entries(d.fields).map(([a, b]) => [a, toV(b)])), updateTime: d.ut });
let falharLogins = false, falharConsulta = false;
const GOOGLE = new Set(); // logins que também entram com Google (= conta de cliente)
globalThis.fetch = async (url, op = {}) => {
  const u = String(url); const body = op.body ? JSON.parse(op.body) : null;
  if (u.includes('identitytoolkit') && u.endsWith('accounts:lookup') && body.localId) {
    if (falharConsulta) return res(500, { error: { message: 'caiu' } });
    return res(200, { users: body.localId.filter(id => LOGINS.has(id)).map(id => ({ localId: id, providerUserInfo: [{ providerId: 'password' }, ...(GOOGLE.has(id) ? [{ providerId: 'google.com' }] : [])] })) });
  }
  if (u.includes('identitytoolkit') && u.endsWith('accounts:batchDelete')) {
    if (falharLogins) return res(500, { error: { message: 'caiu' } });
    body.localIds.forEach(id => LOGINS.delete(id)); return res(200, {});
  }
  if (u.endsWith(':commit')) {
    for (const w of body.writes) {
      if (w.delete) { DB.delete(w.delete.replace(base, '')); continue; }
      const path = w.update.name.replace(base, ''); const cur = DB.get(path);
      let f = cur && w.updateMask ? { ...cur.fields } : {};
      const nf = Object.fromEntries(Object.entries(w.update.fields || {}).map(([k, v]) => [k, fromV(v)]));
      if (w.updateMask) for (const k of w.updateMask.fieldPaths) f[k] = nf[k]; else f = nf;
      for (const t of w.updateTransforms || []) {
        if (t.appendMissingElements) { const a = Array.isArray(f[t.fieldPath]) ? f[t.fieldPath] : []; t.appendMissingElements.values.map(fromV).forEach(v => { if (!a.includes(v)) a.push(v); }); f[t.fieldPath] = a; }
        if (t.removeAllFromArray) { const tira = t.removeAllFromArray.values.map(fromV); f[t.fieldPath] = (Array.isArray(f[t.fieldPath]) ? f[t.fieldPath] : []).filter(v => !tira.includes(v)); }
        if (t.setToServerValue) f[t.fieldPath] = new Date().toISOString();
      }
      DB.set(path, { fields: f, ut: String(++ver) });
    }
    return res(200, { writeResults: body.writes.map(() => ({})) });
  }
  if (u.endsWith(':batchGet')) {
    return res(200, body.documents.map(n => { const k = n.replace(base, ''); const d = DB.get(k); return d ? { found: enc(k, d) } : { missing: n }; }));
  }
  if (u.endsWith(':listCollectionIds')) {
    const pai = u.split('/documents/')[1].replace(':listCollectionIds', '');
    const ids = new Set([...DB.keys()].filter(k => k.startsWith(pai + '/') && k.split('/').length === pai.split('/').length + 2).map(k => k.split('/')[pai.split('/').length]));
    return res(200, { collectionIds: [...ids] });
  }
  if (u.endsWith(':runQuery')) {
    const pai = u.split('/documents/')[1].replace(':runQuery', '');
    const q = body.structuredQuery; const col = q.from[0].collectionId;
    let lista = [...DB.keys()].filter(k => k.startsWith(pai + '/') && k.split('/').at(-2) === col).sort();
    if (q.startAt) { const ini = q.startAt.values[0].referenceValue.replace(base, ''); lista = lista.filter(k => k > ini); }
    return res(200, lista.slice(0, q.limit || 1000).map(k => ({ document: { name: base + k } })));
  }
  if (u.includes('/documents/')) {
    const path = decodeURIComponent(u.split('/documents/')[1].split('?')[0]);
    const d = DB.get(path);
    if (d) return res(200, enc(path, d));
    if (path.split('/').length % 2 === 1) return res(200, { documents: [...DB.entries()].filter(([k]) => k.startsWith(path + '/') && k.split('/').length === path.split('/').length + 1).map(([k, x]) => enc(k, x)) });
    return res(404, {});
  }
  throw new Error('fetch inesperado ' + u);
};
const W = await import(process.argv[2]);
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x@y', private_key: 'k' }), MASTER_UIDS: 'master1,master2' };
let ok = 0, falhas = 0;
const conf = (n, c, x) => { if (c) ok++; else { falhas++; console.log('❌', n, x !== undefined ? JSON.stringify(x) : ''); } };
const excluir = async (lojaId, confirmar, uid = 'master1') => { const r = await W.painelMaster(new Request('https://x/api/master', { method: 'POST', headers: { Authorization: `Bearer ${uid}` }, body: JSON.stringify({ acao: 'excluirLoja', lojaId, confirmar }) }), env); return { st: r.status, d: await r.json() }; };
const ate = async (lojaId, conf) => { let r; for (let i = 0; i < 50; i++) { r = await excluir(lojaId, conf); if (r.st !== 200 || r.d.terminou !== false) break; } return r; };

function montar() {
  DB.clear(); LOGINS.clear(); GOOGLE.clear();
  ['dono1', 'bal1', 'moto1', 'dupla', 'master2', 'master1', 'outro'].forEach(u => LOGINS.add(u));
  set('lojas/L1', { nome: 'Pizza Teste', slug: 'pizza-teste', donoUid: 'dono1' });
  set('slugs/pizza-teste', { lojaId: 'L1', ativo: true });
  set('lojas/L1/equipe/dono1', { papel: 'dono' }); set('usuarios/dono1', { lojaId: 'L1' });
  set('lojas/L1/equipe/bal1', { papel: 'balcao' }); set('usuarios/bal1', { lojaId: 'L1' });
  set('lojas/L1/entregadores/moto1', { nome: 'Moto' }); set('usuarios/moto1', { lojaId: 'L1' });
  set('lojas/L1/equipe/dupla', { papel: 'balcao' }); set('usuarios/dupla', { lojaId: 'L2' });   // trabalha na outra loja
  set('lojas/L1/equipe/master2', { papel: 'dono', suporte: false }); set('usuarios/master2', { lojaId: 'L1' }); // outro Master
  set('lojas/L1/pedidos/p1', { total: 1 }); set('lojas/L1/pedidos/p2', { total: 2 }); set('lojas/L1/pedidos/p1/chat_entrega/m1', { t: 'oi' });
  set('lojas/L2', { nome: 'Outra', slug: 'outra', donoUid: 'outro' }); set('lojas/L2/equipe/outro', { papel: 'dono' }); set('usuarios/outro', { lojaId: 'L2' });
  set('lojas/L2/equipe/dupla', { papel: 'balcao' });
}

montar();
let r = await excluir('L1', 'errado');
conf('confirmação errada não apaga nada', r.st === 400 && LOGINS.has('dono1') && DB.has('lojas/L1'), r);
r = await excluir('L1', 'pizza-teste', 'dono1');
conf('quem não é Master não exclui', r.st === 403 && LOGINS.has('dono1') && DB.has('lojas/L1'), r);

r = await ate('L1', 'pizza-teste');
conf('excluiu', r.st === 200 && r.d.terminou === true, r);
conf('login do dono apagado', !LOGINS.has('dono1'));
conf('login do balcão apagado', !LOGINS.has('bal1'));
conf('login do motoboy apagado', !LOGINS.has('moto1'));
conf('quem está em outra loja continua', LOGINS.has('dupla') && DB.has('usuarios/dupla'));
conf('login do Master que excluiu continua', LOGINS.has('master1'));
conf('outro Master continua', LOGINS.has('master2'));
conf('dono da outra loja continua', LOGINS.has('outro') && DB.has('lojas/L2/equipe/outro'));
conf('resposta diz quantos logins', r.d.loginsApagados === 3, r.d);
conf('perfis apagados', !DB.has('usuarios/dono1') && !DB.has('usuarios/bal1') && !DB.has('usuarios/moto1'));
conf('loja, endereço e pedidos apagados', !DB.has('lojas/L1') && !DB.has('slugs/pizza-teste') && ![...DB.keys()].some(k => k.startsWith('lojas/L1/')));
conf('outra loja intacta', DB.has('lojas/L2') && DB.has('lojas/L2/equipe/dupla'));

// Dono sem perfil (perfil já sumiu): o login sai mesmo assim
montar(); DB.delete('usuarios/dono1');
r = await ate('L1', 'pizza-teste');
conf('dono sem perfil: login apagado', r.st === 200 && !LOGINS.has('dono1'), r);

// Google falha ao apagar os logins: a loja continua lá e dá para tentar de novo
montar(); falharLogins = true;
r = await ate('L1', 'pizza-teste');
conf('falha nos logins: dá erro', r.st >= 500, r);
conf('falha nos logins: loja e endereço continuam', DB.has('lojas/L1') && DB.has('slugs/pizza-teste'));
falharLogins = false;
r = await ate('L1', 'pizza-teste');
conf('tentando de novo: termina e apaga os logins', r.st === 200 && r.d.terminou && !LOGINS.has('dono1') && !LOGINS.has('bal1') && !LOGINS.has('moto1') && !DB.has('lojas/L1'), { r, logins: [...LOGINS] });

// 🛡️ Trava (20/12/2026): login com Google é também a conta de cliente: nunca é apagado
montar(); GOOGLE.add('bal1'); GOOGLE.add('dono1');
r = await ate('L1', 'pizza-teste');
conf('Google: excluiu a loja', r.st === 200 && r.d.terminou === true && !DB.has('lojas/L1'), r);
conf('Google: login do balcão que entra com Google continua (conta de cliente)', LOGINS.has('bal1'));
conf('Google: login do dono que entra com Google continua', LOGINS.has('dono1'));
conf('Google: login só de e-mail e senha (motoboy) apagado', !LOGINS.has('moto1'));
conf('Google: resposta conta os mantidos', r.d.loginsApagados === 1 && r.d.loginsMantidos === 2, r.d);
// Não deu para conferir quem entra com Google: não apaga nenhum login, a loja continua e dá para tentar de novo
montar(); falharConsulta = true;
r = await ate('L1', 'pizza-teste');
conf('consulta falhou: dá erro e nenhum login sai', r.st >= 500 && LOGINS.has('dono1') && LOGINS.has('bal1') && LOGINS.has('moto1') && DB.has('lojas/L1'), r);
falharConsulta = false;

// 🏪 (20/12/2026) Perfil aponta para a loja excluída, mas a pessoa também trabalha em outra: o login fica e passa a levar para lá
montar(); set('usuarios/dupla', { lojaId: 'L1', slug: 'pizza-teste', nome: 'Dupla' });
r = await ate('L1', 'pizza-teste');
conf('dupla com perfil na loja excluída: login continua', r.st === 200 && LOGINS.has('dupla'), { r, logins: [...LOGINS] });
conf('dupla: perfil passa a apontar para a outra loja', DB.has('usuarios/dupla') && DB.get('usuarios/dupla').fields.lojaId === 'L2' && DB.get('usuarios/dupla').fields.slug === 'outra', DB.get('usuarios/dupla'));
conf('dupla: quem só trabalhava aqui sai igual', !LOGINS.has('bal1') && !LOGINS.has('moto1') && !LOGINS.has('dono1'));

if (process.env.PARTES) {
  montar();
  let partes = 0;
  for (let i = 0; i < 50; i++) { r = await excluir('L1', 'pizza-teste'); partes++; if (r.d.terminou !== false) break; }
  conf('loja grande: apaga em várias partes', partes > 1, partes);
  conf('loja grande: logins apagados no fim', r.d.terminou && !LOGINS.has('dono1') && !LOGINS.has('bal1') && !LOGINS.has('moto1') && LOGINS.has('dupla') && LOGINS.has('master2'), { logins: [...LOGINS] });
}
console.log(`${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
