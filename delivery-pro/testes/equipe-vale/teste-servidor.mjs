// Teste do vale da equipe (bloco 3 do caixa): pagar além do que a pessoa ganhou, só com o dono, até o limite; desconto no próximo pagamento.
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
const ac = async (corpo, tok = 'balc01') => { const r = await W.acertosMotoboy(new Request('https://x/api/acertos', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r.status, ...(await r.json()) }; };
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const hash = (sal, pin) => crypto.createHash('sha256').update(`${sal}:${pin}`).digest('hex');
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo' });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima' });
set('lojas/L1/equipe/ger01', { papel: 'balcao', nome: 'Gil', gerente: true });
set('lojas/L1/segredos/pinDono', { sal: 'sd', hash: hash('sd', '4321') });
set('lojas/L1/segredos/pinOp_ger01', { sal: 's4', hash: hash('s4', '4444') });
set('lojas/L1/entregadores/moto1', { nome: 'Ruan Moto' });
set('lojas/L1/entregadores/moto22', { nome: 'Novo Moto' });
set('lojas/L1/equipeConta/moto1', { nome: 'Ruan Moto', tipo: 'motoboy', aPagarCentavos: 10000, lancamentos: 2 });
const conta = (id) => get(`lojas/L1/equipeConta/${id}`) || {};
const zerar = () => { for (const k of [...DB.keys()]) if (k.includes('/segredos/pinErros_')) DB.delete(k); };
const pagar = (corpo, tok) => ac({ acao: 'equipePagar', pagoComo: 'pix', ...corpo }, tok);

// 1) Pagamento normal não passa do que ganhou
let r = await pagar({ pessoaId: 'moto1', valorCentavos: 15000, pin: '4321' });
conferir('sem vale: pagar mais que o guardado é recusado (e explica o 💸 Dar vale)', r.st === 409 && /Dar vale/.test(r.erro) && conta('moto1').aPagarCentavos === 10000, JSON.stringify(r));
// 2) Vale: só o dono
r = await pagar({ pessoaId: 'moto1', valorCentavos: 15000, vale: true, motivo: 'adiantamento do aluguel', pin: '4444' });
conferir('vale com o PIN do gerente: recusado (só o dono)', r.st === 403 && /dono/.test(r.erro) && conta('moto1').aPagarCentavos === 10000, JSON.stringify(r));
zerar();
r = await pagar({ pessoaId: 'moto1', valorCentavos: 15000, vale: true, motivo: 'x', pin: '4321' });
conferir('vale sem motivo: pede o motivo', r.st === 400 && /motivo/.test(r.erro), JSON.stringify(r));
r = await pagar({ pessoaId: 'moto1', valorCentavos: 15000, vale: true, motivo: 'adiantamento do aluguel', pin: '4321' });
conferir('vale de R$ 50 além dos R$ 100 guardados, com o PIN do dono: paga R$ 150', r.st === 200 && r.pagamento.valorCentavos === 15000 && r.pagamento.valeCentavos === 5000 && r.pagamento.vale === true, JSON.stringify(r));
conferir('conta fica com R$ 0 guardado e R$ 50 de vale (o ciclo fecha)', conta('moto1').aPagarCentavos === 0 && conta('moto1').valeCentavos === 5000 && conta('moto1').ultimoPagamentoEm, JSON.stringify(conta('moto1')));
const logPag = [...DB.values()].map(d => d.fields).filter(l => l.acao === 'PAGAMENTO_EQUIPE');
conferir('auditoria do pagamento marca o vale', logPag.length === 1 && logPag[0].detalhes.vale === 5000 && logPag[0].detalhes.deveDepois === 5000, JSON.stringify(logPag));
// 3) Desconto sozinho no próximo pagamento
set('lojas/L1/equipeConta/moto1', { ...conta('moto1'), aPagarCentavos: 8000 });
r = await ac({ acao: 'equipeLista' }, 'dono1');
const p1 = r.pessoas.find(p => p.id === 'moto1');
conferir('lista mostra o guardado, o vale e o limite da loja (padrão R$ 300)', p1.aPagarCentavos === 8000 && p1.valeCentavos === 5000 && r.limiteValeCentavos === 30000, JSON.stringify([p1, r.limiteValeCentavos]));
r = await pagar({ pessoaId: 'moto1', valorCentavos: 8000, pin: '4444' });
conferir('com vale de R$ 50, não deixa pagar os R$ 80 inteiros (só R$ 30)', r.st === 409 && /R\$\s?30,00/.test(r.erro), JSON.stringify(r));
r = await pagar({ pessoaId: 'moto1', pin: '4444' });
conferir('pagar sem valor: paga R$ 30 e desconta o vale (gerente pode, não é vale novo)', r.st === 200 && r.pagamento.valorCentavos === 3000 && r.pagamento.valeAbatidoCentavos === 5000 && !r.pagamento.valeCentavos, JSON.stringify(r));
conferir('conta zerada: nada guardado e nenhum vale', conta('moto1').aPagarCentavos === 0 && conta('moto1').valeCentavos === 0, JSON.stringify(conta('moto1')));
// 4) Vale maior que o guardado seguinte: continua devendo
r = await pagar({ pessoaId: 'moto1', valorCentavos: 20000, vale: true, motivo: 'emergência', pin: '4321' });
conferir('vale de R$ 200 sem nada guardado', r.st === 200 && conta('moto1').valeCentavos === 20000 && !r.pagamento.saldoDepoisCentavos, JSON.stringify(conta('moto1')));
set('lojas/L1/equipeConta/moto1', { ...conta('moto1'), aPagarCentavos: 5000 });
r = await pagar({ pessoaId: 'moto1', pin: '4444' });
conferir('ganhou R$ 50 e deve R$ 200: nada a pagar ainda', r.st === 400 && /vale/.test(r.erro), JSON.stringify(r));
// 5) Limite
// deve R$ 200 e ganhou R$ 50 (abate): pode chegar a R$ 300 de vale, então o máximo agora é R$ 150
r = await pagar({ pessoaId: 'moto1', valorCentavos: 20000, vale: true, motivo: 'mais um', pin: '4321' });
conferir('passaria de R$ 300 de vale: recusa e diz o máximo (R$ 150)', r.st === 409 && /limite/.test(r.erro) && /R\$\s?150,00/.test(r.erro) && conta('moto1').valeCentavos === 20000, JSON.stringify(r));
r = await pagar({ pessoaId: 'moto1', valorCentavos: 20000, vale: true, motivo: 'mais um' }, 'dono1');
conferir('o dono logado também respeita o limite', r.st === 409, JSON.stringify(r));
r = await pagar({ pessoaId: 'moto1', valorCentavos: 15000, vale: true, motivo: 'fim do mês' }, 'dono1');
conferir('no limite exato: o ganho de R$ 50 abate e o vale fica em R$ 300', r.st === 200 && conta('moto1').valeCentavos === 30000 && conta('moto1').aPagarCentavos === 0 && r.pagamento.valeAbatidoCentavos === 5000, JSON.stringify(conta('moto1')));
set('lojas/L1', { ...get('lojas/L1'), limiteValeCentavos: 0 });
r = await pagar({ pessoaId: 'moto22', valorCentavos: 1000, vale: true, motivo: 'teste' }, 'dono1');
conferir('loja com limite 0: não dá vale', r.st === 409 && /não dá vale/.test(r.erro), JSON.stringify(r));
set('lojas/L1', { ...get('lojas/L1'), limiteValeCentavos: 50000 });
// 6) Pessoa sem conta ainda (nunca teve nada guardado)
r = await pagar({ pessoaId: 'moto22', valorCentavos: 4000, vale: true, motivo: 'primeiro dia' }, 'dono1');
conferir('motoboy novo (sem conta): o dono dá vale e a conta é criada', r.st === 200 && conta('moto22').valeCentavos === 4000 && conta('moto22').tipo === 'motoboy' && conta('moto22').nome === 'Novo Moto', JSON.stringify([r, conta('moto22')]));
r = await pagar({ pessoaId: 'fantasma9', valorCentavos: 4000, vale: true, motivo: 'teste' }, 'dono1');
conferir('pessoa que não é da equipe: recusa', r.st === 404, JSON.stringify(r));
// 7) Acerto com "pagar agora" de quem deve vale: bloqueado
r = await ac({ acao: 'confirmar', uid: 'moto22', pagarAgora: 'pix', pin: '4321' }, 'dono1');
conferir('acerto pagando na hora quem deve vale: bloqueado com a explicação', r.st === 409 && /vale/.test(r.erro), JSON.stringify(r));
// 8) Histórico mostra o vale
r = await ac({ acao: 'equipeLista' }, 'dono1');
conferir('histórico de pagamentos mostra vale e motivo', (r.pagamentos || []).some(x => x.valeCentavos === 4000 && x.motivoVale === 'primeiro dia'), JSON.stringify((r.pagamentos || []).slice(0, 3)));

console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
