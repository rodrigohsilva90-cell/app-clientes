// Teste: vale do garçom (dar vale, abater no 10% e na caixinha), mesma lógica do motoboy (21/12/2026, pedido do dono).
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
    // Igual ao Firestore: se uma condição falha, nada do commit é gravado
    for (const w of body.writes) {
      if (!w.update) continue;
      const cur = DB.get(w.update.name.replace(base, '')); const pc = w.currentDocument || {};
      if ((pc.exists === false && cur) || (pc.exists === true && !cur) || (pc.updateTime && (!cur || cur.ut !== pc.updateTime))) return res(400, { error: 'FAILED_PRECONDITION' });
    }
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
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo', salao: { ativo: true, divisaoTaxa: 'por_garcom' } });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima' });
set('lojas/L1/equipe/ger01', { papel: 'balcao', nome: 'Gil', gerente: true });
set('lojas/L1/equipe/garc01', { papel: 'garcom', nome: 'Davi Garçom' });
set('lojas/L1/segredos/pinDono', { sal: 'sd', hash: hash('sd', '4321') });
set('lojas/L1/segredos/pinOp_ger01', { sal: 's4', hash: hash('s4', '4444') });
set('lojas/L1/segredos/garconsSalao', { lista: [{ id: 'ana1', nome: 'Ana Tablet' }, { id: 'bia1', nome: 'Bia Tablet' }] });
set('lojas/L1/terminais/CX1', { nome: 'Caixa 1', possuiGavetaDinheiro: true });
const agora = new Date().toISOString();
set('lojas/L1/turnos/T1aaaaaa', { status: 'aberto', terminalId: 'CX1', operadorNome: 'Maria Silva', numeroTurno: 3, movimentos: [], abertoEm: agora, fundoTrocoCentavos: 30000 });
set('lojas/L1/publico/estado', { caixaAberto: true, turnoId: 'T1aaaaaa' });
const movs = () => (get('lojas/L1/turnos/T1aaaaaa').movimentos || []);
const conta = (id) => get(`lojas/L1/equipeConta/${id}`) || {};
const zerar = () => { for (const k of [...DB.keys()]) if (k.includes('/segredos/pinErros_')) DB.delete(k); };
const noCx = { turnoId: 'T1aaaaaa', terminalId: 'CX1' };

// 1) Lista: garçons do tablet e da equipe aparecem mesmo sem nada guardado (dá para dar vale)
let r = await ac({ acao: 'equipeLista' }, 'dono1');
const ids = (r.pessoas || []).filter(p => p.tipo === 'garcom').map(p => p.id).sort().join(',');
conferir('lista: os 3 garçons aparecem sem nada guardado', ids === 'g_ana1,g_bia1,garc01', ids);

// 2) Dar vale para garçom do tablet que nunca recebeu (cria a conta só do vale)
r = await ac({ acao: 'equipePagar', pessoaId: 'g_ana1', pagoComo: 'dinheiro', valorCentavos: 4000, vale: true, motivo: 'adiantamento', nome: 'Ana Tablet', pin: '4444', ...noCx }, 'balc01');
conferir('vale com PIN do gerente: recusado (só o dono)', r.st === 403 && !conta('g_ana1').valeCentavos, JSON.stringify(r));
zerar();
r = await ac({ acao: 'equipePagar', pessoaId: 'g_ana1', pagoComo: 'dinheiro', valorCentavos: 4000, vale: true, motivo: 'adiantamento', nome: 'Ana Tablet', ...noCx }, 'dono1');
conferir('dono dá R$ 40 de vale para a Ana (garçom do tablet)', r.st === 200 && conta('g_ana1').tipo === 'garcom' && conta('g_ana1').valeCentavos === 4000 && r.pagamento.vale === true, JSON.stringify([r.erro, conta('g_ana1')]));
conferir('vale em dinheiro sai da gaveta (R$ 40)', movs().some(m => m.tipo === 'pagamento_equipe' && m.valorCentavos === 4000), JSON.stringify(movs()));
r = await ac({ acao: 'equipePagar', pessoaId: 'garc01', pagoComo: 'pix', valorCentavos: 1000, vale: true, motivo: 'farmácia' }, 'dono1');
conferir('dono dá R$ 10 de vale por Pix para o Davi (garçom da equipe)', r.st === 200 && conta('garc01').valeCentavos === 1000, JSON.stringify([r.erro, conta('garc01')]));

// 3) Cada garçom recebe o das suas mesas: o vale sai do 10% guardado
set('lojas/L1/equipeConta/garc01', { ...conta('garc01'), aPagarCentavos: 3000 });
r = await ac({ acao: 'equipePagar', pessoaId: 'garc01', pagoComo: 'pix', pin: '4444' }, 'balc01');
conferir('pagar o Davi: guardado R$ 30 − vale R$ 10 = paga R$ 20', r.st === 200 && r.pagamento.valorCentavos === 2000 && r.pagamento.valeAbatidoCentavos === 1000 && conta('garc01').valeCentavos === 0 && conta('garc01').aPagarCentavos === 0, JSON.stringify([r.erro, conta('garc01')]));
set('lojas/L1/equipeConta/g_ana1', { ...conta('g_ana1'), aPagarCentavos: 1500 });
zerar();
r = await ac({ acao: 'equipeAbaterVale', pessoaId: 'g_ana1', pin: '4444' }, 'balc01');
conferir('Abater o vale da Ana: R$ 15 do 10% abatem, fica R$ 25 de vale, sem dinheiro', r.st === 200 && r.pagamento.valorCentavos === 0 && conta('g_ana1').valeCentavos === 2500 && conta('g_ana1').aPagarCentavos === 0, JSON.stringify([r.erro, conta('g_ana1')]));

// 4) Caixinha: a parte de quem deve vale paga o vale primeiro; só o resto sai da gaveta
set('lojas/L1', { ...get('lojas/L1'), salao: { ativo: true, divisaoTaxa: 'caixinha' } });
set('lojas/L1/equipeConta/caixinha', { nome: 'Caixinha dos garçons', tipo: 'caixinha', aPagarCentavos: 9000, lancamentos: 4 });
set('lojas/L1/equipeConta/garc01', { ...conta('garc01'), valeCentavos: 1000 });
const antes = movs().length;
const dividir = [{ id: 'g_ana1', nome: 'Ana Tablet' }, { id: 'g_bia1', nome: 'Bia Tablet' }, { id: 'garc01', nome: 'Davi Garçom' }, { id: 'garc01', nome: 'Davi de novo' }];
zerar();
r = await ac({ acao: 'equipePagar', pessoaId: 'caixinha', pagoComo: 'dinheiro', pin: '4444', dividirEntre: dividir, ...noCx }, 'balc01');
const pa = r.pagamento || {};
const parte = (id) => (pa.partes || []).find(x => x.id === id) || {};
conferir('caixinha de R$ 90 em 3 partes (nome repetido conta uma vez)', r.st === 200 && (pa.partes || []).length === 3 && pa.caixinhaCentavos === 9000, JSON.stringify([r.erro, pa.partes]));
conferir('Ana (deve R$ 25): parte R$ 30, abate R$ 25, recebe R$ 5', parte('g_ana1').valeAbatidoCentavos === 2500 && parte('g_ana1').recebeCentavos === 500 && parte('g_ana1').valeDepoisCentavos === 0, JSON.stringify(parte('g_ana1')));
conferir('Davi (deve R$ 10): abate R$ 10, recebe R$ 20; Bia sem vale recebe R$ 30', parte('garc01').valeAbatidoCentavos === 1000 && parte('garc01').recebeCentavos === 2000 && parte('g_bia1').recebeCentavos === 3000 && !parte('g_bia1').valeAbatidoCentavos, JSON.stringify(pa.partes));
conferir('sai da gaveta só R$ 55 (90 − 35 de vales)', pa.valorCentavos === 5500 && pa.valeAbatidoCentavos === 3500 && movs().length === antes + 1 && movs()[movs().length - 1].valorCentavos === 5500, JSON.stringify(movs().slice(-1)));
conferir('vales zerados na conta de cada garçom e caixinha zerada', conta('g_ana1').valeCentavos === 0 && conta('garc01').valeCentavos === 0 && conta('caixinha').aPagarCentavos === 0, JSON.stringify([conta('g_ana1'), conta('garc01'), conta('caixinha')]));
const log = [...DB.values()].map(d => d.fields).filter(l => l.acao === 'PAGAMENTO_EQUIPE').pop();
conferir('auditoria: caixinha R$ 90, pago R$ 55, vales R$ 35', log && log.detalhes.caixinhaCentavos === 9000 && log.detalhes.valorCentavos === 5500 && log.detalhes.valeGarcons === 3500, JSON.stringify(log && log.detalhes));

// 5) Caixinha em que o vale cobre a parte inteira: não mexe na gaveta (pago como vale)
set('lojas/L1/equipeConta/caixinha', { ...conta('caixinha'), aPagarCentavos: 2000 });
set('lojas/L1/equipeConta/g_ana1', { ...conta('g_ana1'), valeCentavos: 5000 });
const antes2 = movs().length;
r = await ac({ acao: 'equipePagar', pessoaId: 'caixinha', pagoComo: 'dinheiro', dividirEntre: [{ id: 'g_ana1', nome: 'Ana Tablet' }], ...noCx }, 'dono1');
conferir('só a Ana, deve R$ 50: a caixinha de R$ 20 vira abatimento, sem dinheiro', r.st === 200 && r.pagamento.pagoComo === 'vale' && r.pagamento.valorCentavos === 0 && movs().length === antes2 && conta('g_ana1').valeCentavos === 3000, JSON.stringify([r.erro, r.pagamento, conta('g_ana1')]));

// 6) Caixinha por Pix: o fluxo do dia mostra só o que saiu de fato
set('lojas/L1/equipeConta/caixinha', { ...conta('caixinha'), aPagarCentavos: 4000 });
r = await ac({ acao: 'equipePagar', pessoaId: 'caixinha', pagoComo: 'pix', dividirEntre: [{ id: 'g_ana1', nome: 'Ana Tablet' }, { id: 'g_bia1', nome: 'Bia Tablet' }] }, 'dono1');
conferir('Pix: Ana abate R$ 20 (fica R$ 10 de vale), Bia recebe R$ 20, total pago R$ 20', r.st === 200 && r.pagamento.valorCentavos === 2000 && conta('g_ana1').valeCentavos === 1000, JSON.stringify([r.erro, r.pagamento && r.pagamento.partes]));
if (W.montarFluxoDia) {
  const pagamentos = [...DB.entries()].filter(([k]) => k.startsWith('lojas/L1/equipePagamentos/')).map(([, d]) => d.fields);
  const f = W.montarFluxoDia({ dia: new Date(r.pagamento.em).toISOString().slice(0, 10), loja: get('lojas/L1'), turnos: [], fechamentos: [], pagamentos, contas: [], dono: true });
  const lin = (f.linhas || []).filter(l => /Caixinha/.test(l.oque || ''));
  conferir('fluxo do dia: caixinha por Pix aparece com R$ 20 (não R$ 40)', lin.length === 1 && lin[0].valorCentavos === 2000, JSON.stringify(lin));
}

// 7) Alguém mexeu na conta do garçom no meio: nada é gravado pela metade
set('lojas/L1/equipeConta/caixinha', { ...conta('caixinha'), aPagarCentavos: 2000 });
const lerOrig = globalThis.fetch;
let mexeu = false;
globalThis.fetch = async (url, op = {}) => { const resp = await lerOrig(url, op); if (!mexeu && String(url).includes('/equipeConta/g_ana1') && !op.method) { mexeu = true; set('lojas/L1/equipeConta/g_ana1', { ...conta('g_ana1'), valeCentavos: 1000 }); } return resp; };
r = await ac({ acao: 'equipePagar', pessoaId: 'caixinha', pagoComo: 'pix', dividirEntre: [{ id: 'g_ana1', nome: 'Ana Tablet' }] }, 'dono1');
globalThis.fetch = lerOrig;
conferir('conta do garçom mudou no meio: recusa e a caixinha continua guardada', r.st === 409 && conta('caixinha').aPagarCentavos === 2000, JSON.stringify([r.st, r.erro, conta('caixinha')]));

console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
