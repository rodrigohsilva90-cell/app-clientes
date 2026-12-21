// Teste: abater o saldo do vale no pagamento/acerto do motoboy (21/12/2026, pedido do dono). Baixa total, parcial e sobra de vale.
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
const mb = async (corpo, tok = 'moto01') => { const r = await W.turnoMotoboy(new Request('https://x/api/motoboy/turno', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r.status, ...(await r.json()) }; };
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo', repasse: { tipo: 'fixo', valorCentavos: 600 } });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima' });
set('lojas/L1/equipe/ger01', { papel: 'balcao', nome: 'Gil', gerente: true });
set('lojas/L1/segredos/pinDono', { sal: 'sd', hash: hash('sd', '4321') });
set('lojas/L1/segredos/pinOp_ger01', { sal: 's4', hash: hash('s4', '4444') });
set('lojas/L1/entregadores/moto01', { nome: 'Ruan Moto' });
set('lojas/L1/entregadores/moto02', { nome: 'Caio Moto' });
set('lojas/L1/terminais/CX1', { nome: 'Caixa 1', possuiGavetaDinheiro: true });
const agora = new Date().toISOString();
set('lojas/L1/turnos/T1aaaaaa', { status: 'aberto', terminalId: 'CX1', operadorNome: 'Maria Silva', numeroTurno: 3, movimentos: [], abertoEm: agora, fundoCentavos: 10000 });
set('lojas/L1/publico/estado', { caixaAberto: true, turnoId: 'T1aaaaaa' });
let nped = 0;
const pedido = (extra = {}) => { const id = 'ped' + String(++nped).padStart(4, '0'); set(`lojas/L1/pedidos/${id}`, { numeroPedido: nped, status: 'concluido', tipoEntrega: 'entrega', formaPagamento: 'pix', pagamentoStatus: 'aprovado', totalCentavos: 5000, freteCentavos: 700, motoboyId: 'moto01', criadoEm: agora, entregueEm: agora, enderecoPartes: { bairro: 'Centro' }, repasseMotoboyCentavos: 600, ...extra }); return id; };
const movs = (t) => (get(`lojas/L1/turnos/${t}`).movimentos || []);
const conta = (id) => get(`lojas/L1/equipeConta/${id}`) || {};
const pags = () => [...DB.entries()].filter(([k]) => k.startsWith('lojas/L1/equipePagamentos/')).map(([, d]) => d.fields);
const zerar = () => { for (const k of [...DB.keys()]) if (k.includes('/segredos/pinErros_')) DB.delete(k); };
const abater = (corpo, tok) => ac({ acao: 'equipeAbaterVale', ...corpo }, tok);

// 1) Baixa total: deve R$ 200 de vale e ganhou R$ 50 → antes ficava preso ("nada a pagar")
set('lojas/L1/equipeConta/moto01', { nome: 'Ruan Moto', tipo: 'motoboy', aPagarCentavos: 5000, valeCentavos: 20000, lancamentos: 1 });
set('lojas/L1/pedidos/pedAP01', { status: 'concluido', motoboyId: 'moto01', repasseMotoboyStatus: 'a_pagar', repasseMotoboyCentavos: 600, criadoEm: agora });
let r = await ac({ acao: 'equipePagar', pessoaId: 'moto01', pagoComo: 'pix', pin: '4444' }, 'balc01');
conferir('antes: pagar sem valor com o vale cobrindo tudo continua recusado e aponta o "Abater o vale"', r.st === 400 && /Abater o vale/.test(r.erro), JSON.stringify(r));
r = await abater({ pessoaId: 'moto01' }, 'balc01');
conferir('balcão sem PIN: pede o PIN do supervisor', r.st === 403 && conta('moto01').aPagarCentavos === 5000, JSON.stringify(r));
zerar();
r = await abater({ pessoaId: 'moto01', pin: '9999' }, 'balc01');
conferir('PIN errado: recusado, nada muda', r.st === 403 && conta('moto01').valeCentavos === 20000, JSON.stringify(r));
zerar();
const movsAntes = movs('T1aaaaaa').length;
r = await abater({ pessoaId: 'moto01', pin: '4444', turnoId: 'T1aaaaaa', terminalId: 'CX1' }, 'balc01');
conferir('baixa total com o PIN do gerente: R$ 50 abatidos, R$ 0 pagos', r.st === 200 && r.pagamento.valorCentavos === 0 && r.pagamento.pagoComo === 'vale' && r.pagamento.valeAbatidoCentavos === 5000 && r.pagamento.quitadoComVale === true, JSON.stringify(r));
conferir('conta: nada guardado, vale cai de R$ 200 para R$ 150 (sobra para o próximo)', conta('moto01').aPagarCentavos === 0 && conta('moto01').valeCentavos === 15000 && conta('moto01').ultimoPagamentoEm, JSON.stringify(conta('moto01')));
conferir('nenhuma saída falsa no caixa (gaveta não muda)', movs('T1aaaaaa').length === movsAntes && r.noCaixa === false, JSON.stringify(movs('T1aaaaaa')));
conferir('corridas guardadas viram pagas (quitadas com o vale)', get('lojas/L1/pedidos/pedAP01').repasseMotoboyStatus === 'pago', JSON.stringify(get('lojas/L1/pedidos/pedAP01')));
const log1 = [...DB.values()].map(d => d.fields).filter(l => l.acao === 'PAGAMENTO_EQUIPE').pop();
conferir('auditoria: PAGAMENTO_EQUIPE com vale abatido, sem dinheiro', log1 && log1.detalhes.pagoComo === 'vale' && log1.detalhes.valeAbatido === 5000 && log1.detalhes.deveDepois === 15000, JSON.stringify(log1 && log1.detalhes));
zerar();
r = await abater({ pessoaId: 'moto01', pin: '4444' }, 'balc01');
conferir('sem nada guardado: não abate (vale continua para o próximo)', r.st === 409 && conta('moto01').valeCentavos === 15000, JSON.stringify(r));

// 2) Sobra de vale de novo: ganhou mais R$ 40
set('lojas/L1/equipeConta/moto01', { ...conta('moto01'), aPagarCentavos: 4000 });
r = await abater({ pessoaId: 'moto01' }, 'dono1');
conferir('dono sem PIN: abate R$ 40 e fica R$ 110 de vale', r.st === 200 && conta('moto01').valeCentavos === 11000 && conta('moto01').aPagarCentavos === 0, JSON.stringify(conta('moto01')));

// 3) Baixa parcial: deve R$ 30 de vale e ganhou R$ 100
set('lojas/L1/equipeConta/moto02', { nome: 'Caio Moto', tipo: 'motoboy', aPagarCentavos: 10000, valeCentavos: 3000, lancamentos: 3 });
r = await abater({ pessoaId: 'moto02' }, 'dono1');
conferir('parcial: abate os R$ 30 do vale e continua guardado o líquido de R$ 70', r.st === 200 && r.pagamento.valeAbatidoCentavos === 3000 && conta('moto02').valeCentavos === 0 && conta('moto02').aPagarCentavos === 7000 && !r.pagamento.quitadoComVale, JSON.stringify(conta('moto02')));
r = await ac({ acao: 'equipePagar', pessoaId: 'moto02', pagoComo: 'pix', pin: '4321' }, 'balc01');
conferir('depois paga só a diferença (R$ 70) por Pix', r.st === 200 && r.pagamento.valorCentavos === 7000 && conta('moto02').aPagarCentavos === 0, JSON.stringify(r));
r = await abater({ pessoaId: 'moto02' }, 'dono1');
conferir('sem vale: recusa abater', r.st === 409 && /não deve vale/.test(r.erro), JSON.stringify(r));

// 4) Parcial no pagamento normal (o caminho antigo continua igual): deve R$ 20, ganhou R$ 50 → paga R$ 30
set('lojas/L1/equipeConta/moto02', { ...conta('moto02'), aPagarCentavos: 5000, valeCentavos: 2000 });
r = await ac({ acao: 'equipePagar', pessoaId: 'moto02', pagoComo: 'pix', pin: '4321' }, 'balc01');
conferir('pagamento normal com vale menor: paga o líquido R$ 30 e abate R$ 20', r.st === 200 && r.pagamento.valorCentavos === 3000 && r.pagamento.valeAbatidoCentavos === 2000 && conta('moto02').valeCentavos === 0, JSON.stringify(r));

// 5) Acerto do motoboy já abatendo o vale (ganho vai para "A pagar" e quita o vale)
set('lojas/L1/equipeConta/moto01', { ...conta('moto01'), aPagarCentavos: 0, valeCentavos: 1000 });
pedido(); pedido();
const lst = await ac({ acao: 'listar' }, 'dono1');
if (process.env.DBG) console.log(JSON.stringify((lst.entregadores || []).find(e => e.uid === 'moto01')).slice(0, 600));
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: 'pix', abaterVale: true, pin: '4321' }, 'balc01');
conferir('acerto com "pagar agora" de quem deve vale continua bloqueado', r.st === 409 && /vale/.test(r.erro), JSON.stringify(r));
zerar();
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, abaterVale: true, pin: '4321' }, 'balc01');
conferir('acerto guardando + abater: vale de R$ 10 quitado com o ganho (R$ 12), sobra R$ 2 a pagar', r.st === 200 && r.vale && r.vale.abatidoCentavos === 1000 && r.vale.valeDepoisCentavos === 0 && r.vale.aPagarDepoisCentavos === 200 && conta('moto01').valeCentavos === 0 && conta('moto01').aPagarCentavos === 200, JSON.stringify([r.vale, r.resumo && r.resumo.receberCentavos, conta('moto01')]));
conferir('pagamento do vale ligado ao acerto e sem dinheiro', pags().some(x => x.acertoId === r.acertoId && x.pagoComo === 'vale' && x.valorCentavos === 0), JSON.stringify(pags().slice(-2)));
set('lojas/L1/equipeConta/moto01', { ...conta('moto01'), aPagarCentavos: 0, valeCentavos: 5000 });
pedido();
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, abaterVale: true }, 'dono1');
conferir('acerto com vale maior que o ganho: abate os R$ 6 e sobra R$ 44 de vale', r.st === 200 && r.vale && r.vale.abatidoCentavos === 600 && r.vale.valeDepoisCentavos === 4400 && conta('moto01').aPagarCentavos === 0, JSON.stringify([r.vale, conta('moto01')]));
pedido();
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null }, 'dono1');
conferir('acerto sem marcar "abater": guarda tudo e o vale fica igual', r.st === 200 && !r.vale && conta('moto01').aPagarCentavos === 600 && conta('moto01').valeCentavos === 4400, JSON.stringify(conta('moto01')));

// 6) Fluxo do dia não mostra pagamento de R$ 0 (vale abatido) como saída
const W2 = W;
if (W2.montarFluxoDia) {
  const pagamentos = pags().map(x => ({ ...x }));
  const f = W2.montarFluxoDia({ dia: pagamentos[0] && new Date(pagamentos[0].em).toISOString().slice(0, 10), loja: get('lojas/L1'), turnos: [], fechamentos: [], pagamentos, contas: [], dono: true });
  const linhas = JSON.stringify(f);
  conferir('fluxo de caixa: vale abatido não vira saída de R$ 0', !/"valorCentavos":0[,}]/.test(linhas), linhas.slice(0, 300));
}
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
