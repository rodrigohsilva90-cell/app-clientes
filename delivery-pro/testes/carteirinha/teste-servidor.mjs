// Teste da carteirinha (20/12/2026): /api/conta acao 'carteirinha' (cashback, carimbos e agendados em todas as lojas).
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
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x@y', private_key: 'k' }) };
let ok = 0, falhas = 0;
const conf = (n, c, x) => { if (c) ok++; else { falhas++; console.log('❌', n, x !== undefined ? JSON.stringify(x) : ''); } };
const cart = async (tok) => { const r = await W.contaClienteApi(new Request('https://x/api/conta', { method: 'POST', headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), 'CF-Connecting-IP': 'ip' + Math.random() }, body: JSON.stringify({ acao: 'carteirinha' }) }), env); return { st: r.status, d: await r.json() }; };
const daqui = (dias) => new Date(Date.now() + dias * 86400000).toISOString();
const loja = (id, slug, extra = {}) => set(`lojas/${id}`, { nome: 'Loja ' + slug, slug, donoUid: 'dono' + id, ...extra });

loja('LA', 'pizza-a', { fidelidade: { ativo: true, meta: 10, premioCentavos: 1500 } });
set('lojas/LA/segredos/marketing', { cashback: { ativo: true, percentual: 5 } });
set('lojas/LA/contasClientes/ana', { whatsapp: '11911112222', ultimoPedidoEm: daqui(-1) });
set('lojas/LA/clientes/11911112222', { contaUid: 'ana', cashbackCentavos: 840, cashbackValidoAte: daqui(20), carimbos: 13, premiosUsados: 0 });
set('lojas/LA/pedidos/p1', { clienteUid: 'ana', status: 'agendado', agendadoPara: daqui(1), numeroPedido: 41, totalCentavos: 5990, chaveAcomp: 'k1' });
set('lojas/LA/pedidos/p2', { clienteUid: 'ana', status: 'concluido', totalCentavos: 3000 });
set('lojas/LA/pedidos/p3', { clienteUid: 'beto', status: 'agendado', agendadoPara: daqui(1), totalCentavos: 1000 });
loja('LB', 'burguer-b');
set('lojas/LB/segredos/marketing', { cashback: { ativo: false, percentual: 5 } }); // desligou, saldo continua
set('lojas/LB/contasClientes/ana', { whatsapp: '11911112222', ultimoPedidoEm: daqui(-5) });
set('lojas/LB/clientes/11911112222', { contaUid: 'ana', cashbackCentavos: 300, cashbackValidoAte: null });
loja('LC', 'acai-c');
set('lojas/LC/segredos/marketing', { cashback: { ativo: true, percentual: 5 } });
set('lojas/LC/contasClientes/ana', { whatsapp: '11933334444', ultimoPedidoEm: daqui(-2) });
set('lojas/LC/clientes/11933334444', { contaUid: 'outra', cashbackCentavos: 999 }); // saldo de outra conta Google
loja('LD', 'doce-d');
set('lojas/LD/segredos/marketing', { cashback: { ativo: true, percentual: 5 } });
set('lojas/LD/contasClientes/ana', { whatsapp: '11911112222', ultimoPedidoEm: daqui(-3) });
set('lojas/LD/clientes/11911112222', { contaUid: 'ana', cashbackCentavos: 500, cashbackValidoAte: daqui(-1) }); // vencido
loja('LE', 'equipe-e');
set('lojas/LE/segredos/marketing', { cashback: { ativo: true, percentual: 5 } });
set('lojas/LE/equipe/ana', { papel: 'balcao' });
set('lojas/LE/contasClientes/ana', { whatsapp: '11911112222', ultimoPedidoEm: daqui(-4) });
set('lojas/LE/clientes/11911112222', { contaUid: 'ana', cashbackCentavos: 777 });
loja('LF', 'sem-ana');

let r = await cart('');
conf('sem conta: 401', r.st === 401, r);
r = await cart('s:ana');
conf('login de e-mail e senha: 401', r.st === 401, r);
r = await cart('g:ana');
const por = Object.fromEntries((r.d.lojas || []).map(l => [l.slug, l]));
conf('lojas onde a Ana já pediu, a mais recente primeiro', r.st === 200 && r.d.lojas.map(l => l.slug).join() === 'pizza-a,acai-c,doce-d,equipe-e,burguer-b', r.d);
conf('pizza-a: cashback com validade', por['pizza-a'].cashback && por['pizza-a'].cashback.saldoCentavos === 840 && por['pizza-a'].cashback.validoAte === daqui(20).slice(0, 10), por['pizza-a']);
conf('pizza-a: 3 de 10 carimbos e 1 prêmio', por['pizza-a'].fidelidade && por['pizza-a'].fidelidade.carimbos === 3 && por['pizza-a'].fidelidade.premios === 1 && por['pizza-a'].fidelidade.premioCentavos === 1500, por['pizza-a']);
conf('pizza-a: só o agendado da Ana, com link', por['pizza-a'].agendados.length === 1 && por['pizza-a'].agendados[0].id === 'p1' && por['pizza-a'].agendados[0].chave === 'k1' && por['pizza-a'].agendados[0].numero === 41, por['pizza-a'].agendados);
conf('burguer-b: loja desligou, saldo continua', por['burguer-b'].cashback && por['burguer-b'].cashback.saldoCentavos === 300 && por['burguer-b'].cashback.lojaDesligou === true, por['burguer-b']);
conf('acai-c: saldo de outra conta não aparece', por['acai-c'].cashback === null, por['acai-c']);
conf('doce-d: saldo vencido não aparece', por['doce-d'].cashback === null, por['doce-d']);
conf('equipe-e: da equipe, sem cashback', por['equipe-e'].cashback === null && por['equipe-e'].equipe === true, por['equipe-e']);
conf('nada de WhatsApp, e-mail ou ids na resposta', !/1191111|ana@|"L[A-F]"/.test(JSON.stringify(r.d)), r.d);
conf('lista guardada depois da varredura', JSON.stringify((get('lojasDoCliente/ana') || {}).lojas.sort()) === JSON.stringify(['LA', 'LB', 'LC', 'LD', 'LE']) && get('lojasDoCliente/ana').conferidoEm, get('lojasDoCliente/ana'));
lidos.length = 0; r = await cart('g:ana');
conf('de novo: sem varrer todas as lojas', r.d.lojas.length === 5 && !lidos.includes('lojas') && !lidos.some(x => x.startsWith('lojas/LF')), lidos.filter(x => !x.includes('/L')));
DB.delete('lojas/LD/contasClientes/ana');
r = await cart('g:ana');
conf('loja que não tem mais a conta sai da lista', !r.d.lojas.some(l => l.slug === 'doce-d') && !get('lojasDoCliente/ana').lojas.includes('LD'), get('lojasDoCliente/ana'));
r = await cart('g:beto');
conf('conta sem pedidos com conta: carteirinha vazia', r.st === 200 && r.d.lojas.length === 0, r.d);
console.log(`${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
