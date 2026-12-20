// Teste dos benefícios da conta (21/12/2026): /api/conta acao 'beneficios' (WhatsApp, cashback, cartão fidelidade)
// e os cupons "Mostrar na loja" (limparCupom + extraDaLoja).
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
const env = { MASTER_UIDS: 'mestre1', FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x@y', private_key: 'k' }) };
let ok = 0, falhas = 0;
const conf = (n, c, x) => { if (c) ok++; else { falhas++; console.log('❌', n, x !== undefined ? JSON.stringify(x) : ''); } };
const benef = async (tok, slug = 'pizza-a') => { const r = await W.contaClienteApi(new Request('https://x/api/conta', { method: 'POST', headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), 'CF-Connecting-IP': 'ip' + Math.random() }, body: JSON.stringify({ acao: 'beneficios', slug }) }), env); return { st: r.status, d: await r.json() }; };
const futuro = new Date(Date.now() + 20 * 86400000).toISOString();
set('slugs/pizza-a', { lojaId: 'LA' });
set('lojas/LA', { nome: 'Pizza A', slug: 'pizza-a', donoUid: 'dona', fidelidade: { ativo: true, meta: 10, premioCentavos: 1500 } });
set('lojas/LA/segredos/marketing', { cashback: { ativo: true, percentual: 5 } });
// Ana: conta ligada ao WhatsApp, saldo e 1 prêmio (12 carimbos de 10 = 1 prêmio e 2 carimbos)
set('lojas/LA/contasClientes/ana', { whatsapp: '11987654321', nome: 'Ana' });
set('lojas/LA/clientes/11987654321', { contaUid: 'ana', cashbackCentavos: 840, cashbackValidoAte: futuro, carimbos: 12, premiosUsados: 0, nome: 'Ana Silva', endereco: 'Rua X' });
// Bia: WhatsApp dela está em outra conta Google
set('lojas/LA/contasClientes/bia', { whatsapp: '11911112222' });
set('lojas/LA/clientes/11911112222', { contaUid: 'outra', cashbackCentavos: 500, carimbos: 3 });
// Equipe: a dona com WhatsApp e saldo antigo
set('lojas/LA/contasClientes/dona', { whatsapp: '11933334444' });
set('lojas/LA/clientes/11933334444', { contaUid: 'dona', cashbackCentavos: 300, carimbos: 25 });
// Saldo vencido
set('lojas/LA/contasClientes/caio', { whatsapp: '11955556666' });
set('lojas/LA/clientes/11955556666', { contaUid: 'caio', cashbackCentavos: 999, cashbackValidoAte: '2020-01-01T00:00:00Z', carimbos: 4 });

let r = await benef(null);
conf('sem conta: 401', r.st === 401, r);
r = await benef('s:ana');
conf('login de senha: 401', r.st === 401, r);
r = await benef('g:ana');
conf('Ana: 200 com o WhatsApp da conta', r.st === 200 && r.d.whatsapp === '11987654321', r);
conf('Ana: saldo de cashback e validade', r.d.cashback && r.d.cashback.ativo === true && r.d.cashback.percentual === 5 && r.d.cashback.saldoCentavos === 840 && r.d.cashback.validoAte === futuro.slice(0, 10), r.d.cashback);
conf('Ana: 1 prêmio e 2 carimbos', r.d.fidelidade && r.d.fidelidade.premios === 1 && r.d.fidelidade.carimbos === 2 && r.d.fidelidade.meta === 10 && r.d.fidelidade.premioCentavos === 1500, r.d.fidelidade);
conf('Ana: sem nome, endereço nem ids na resposta', !/Ana Silva|Rua X|LA|contaUid/.test(JSON.stringify(r.d)), r.d);
r = await benef('g:bia');
conf('Bia: outra conta, sem saldo nem fidelidade', r.d.outraConta === true && r.d.cashback.saldoCentavos === 0 && r.d.fidelidade === null, r.d);
r = await benef('g:dona');
conf('Dona (equipe): equipe true, sem saldo', r.d.equipe === true && r.d.cashback.saldoCentavos === 0, r.d);
r = await benef('g:caio');
conf('Caio: saldo vencido = 0, carimbos 4', r.d.cashback.saldoCentavos === 0 && r.d.fidelidade.carimbos === 4 && r.d.fidelidade.premios === 0, r.d);
r = await benef('g:novo');
conf('Conta nova: sem WhatsApp, cashback da loja (0), sem fidelidade', r.st === 200 && r.d.whatsapp === null && r.d.cashback.saldoCentavos === 0 && r.d.cashback.percentual === 5 && r.d.fidelidade === null, r.d);
r = await benef('g:ana', 'nao-existe');
conf('Loja que não existe: 404', r.st === 404, r);
// Loja com cashback desligado e sem fidelidade
set('lojas/LA/segredos/marketing', {});
set('lojas/LA', { nome: 'Pizza A', slug: 'pizza-a' });
r = await benef('g:ana');
conf('Loja sem cashback nem fidelidade: nulls', r.d.cashback === null && r.d.fidelidade === null && r.d.whatsapp === '11987654321', r.d);
set('lojas/LA/segredos/marketing', { cashback: { ativo: false, percentual: 5 } });
r = await benef('g:ana');
conf('Loja que desligou o cashback: saldo continua aparecendo', r.d.cashback && r.d.cashback.ativo === false && r.d.cashback.saldoCentavos === 840, r.d);

// 🏷️ Cupons "Mostrar na loja"
const c1 = W.limparCupom({ codigo: 'bemvindo', tipo: 'percentual', valor: 10, mostrarNaLoja: true, primeiraCompra: true, minimoCentavos: 3000 });
conf('limparCupom guarda mostrarNaLoja', c1.mostrarNaLoja === true && c1.codigo === 'BEMVINDO', c1);
conf('limparCupom: padrão desligado', W.limparCupom({ codigo: 'SEGREDO', tipo: 'frete' }).mostrarNaLoja === false);
const m = { cupons: {
  BEMVINDO: c1,
  SEGREDO: W.limparCupom({ codigo: 'SEGREDO', tipo: 'valor', valor: 500 }),
  FRETE: W.limparCupom({ codigo: 'FRETE', tipo: 'frete', mostrarNaLoja: true, validoAte: '2099-12-31' }),
  VENCIDO: W.limparCupom({ codigo: 'VENCIDO', tipo: 'valor', valor: 500, mostrarNaLoja: true, validoAte: '2020-01-01' }),
  FUTURO: W.limparCupom({ codigo: 'FUTURO', tipo: 'valor', valor: 500, mostrarNaLoja: true, validoDe: '2099-01-01' }),
  PARADO: W.limparCupom({ codigo: 'PARADO', tipo: 'valor', valor: 500, mostrarNaLoja: true, ativo: false })
} };
const ex = W.extraDaLoja({ nome: 'x' }, m);
const cods = (ex.cuponsLoja || []).map(c => c.codigo).sort();
conf('extraDaLoja: só os marcados, ativos e valendo hoje', JSON.stringify(cods) === JSON.stringify(['BEMVINDO', 'FRETE']), cods);
const bv = ex.cuponsLoja.find(c => c.codigo === 'BEMVINDO');
conf('cupom da loja: texto, mínimo e 1ª compra', bv.texto === '10% de desconto' && bv.minimoCentavos === 3000 && bv.primeiraCompra === true && bv.tipo === 'percentual', bv);
conf('cupom da loja: sem limite de usos nem datas internas', !('limiteUsos' in bv) && !('porCliente' in bv) && !('criadoEm' in bv), bv);
conf('temCupons continua true', ex.temCupons === true);
const muitos = { cupons: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`CUPOM${i}`, W.limparCupom({ codigo: `CUPOM${i}`, tipo: 'valor', valor: 100, mostrarNaLoja: true })])) };
conf('no máximo 8 cupons na loja', W.extraDaLoja({}, muitos).cuponsLoja.length === 8);
conf('loja sem cupons: lista vazia', Array.isArray(W.extraDaLoja({}, {}).cuponsLoja) && W.extraDaLoja({}, {}).cuponsLoja.length === 0);
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
