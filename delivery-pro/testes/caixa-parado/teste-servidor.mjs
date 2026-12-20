// Caixa parado há mais de 1 hora (pedido do dono, 20/12/2026): só então dono e gerente fecham o caixa de outra pessoa.
// Rodar (nesta pasta): node montar-worker.mjs ../../worker/index.js /tmp/wcp.mjs && node teste-servidor.mjs /tmp/wcp.mjs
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
const pdv = async (corpo, tok = 'balc01') => { const r = await W.pdvApi(new Request('https://x/api/pdv', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r.status, ...(await r.json()) }; };
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const tem = (a, codigo, nivel) => (a.causas || []).some(c => c.codigo === codigo && (!nivel || c.nivel === nivel));
const H = 3600000;
const hash = (sal, pin) => crypto.createHash('sha256').update(`${sal}:${pin}`).digest('hex');

// ----- Loja de teste -----
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', ativo: true, fundoTrocoPadraoCentavos: 10000, fusoHorario: 'America/Sao_Paulo' });
set('lojas/L1/publico/estado', { caixaAberto: false, ultimoNumeroTurno: 6 });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima' });
set('lojas/L1/equipe/balc02', { papel: 'balcao', nome: 'Caio' });
set('lojas/L1/equipe/balc03', { papel: 'balcao', nome: 'Duda' });
set('lojas/L1/equipe/ger01', { papel: 'balcao', nome: 'Gil', gerente: true });
set('lojas/L1/segredos/pinDono', { sal: 'sd', hash: hash('sd', '4321') });
set('lojas/L1/segredos/pinOp_balc01', { sal: 's1', hash: hash('s1', '1111') });
set('lojas/L1/segredos/pinOp_balc02', { sal: 's2', hash: hash('s2', '2222') });
set('lojas/L1/segredos/pinOp_ger01', { sal: 's4', hash: hash('s4', '4444') });
set('lojas/L1/terminais/CX1', { nome: 'Caixa 01', possuiGavetaDinheiro: true, principal: true });

let seq = 0;
// Turno aberto sem vendas: o servidor espera só o fundo de troco (R$ 100,00)
const novoTurno = (operadorId = 'balc01') => {
  const id = `TURNO${String(++seq).padStart(3, '0')}x`;
  set(`lojas/L1/turnos/${id}`, { status: 'aberto', terminalId: 'CX1', numeroTurno: seq, operadorId, operadorNome: operadorId, abertoPor: operadorId, abertoEm: new Date(Date.now() - 4 * H), fundoTrocoCentavos: 10000, movimentos: [] });
  return id;
};
const snap = (contado, esperado = 10000) => ({ versao: 1, snapshotId: 'CX1-teste', terminalId: 'CX1', contadoCentavos: contado, esperadoCentavos: esperado, diferencaCentavos: contado - esperado,
  fundoMantidoCentavos: Math.min(contado, 10000), retiradaCentavos: Math.max(0, contado - 10000), faturamentoCentavos: 0, canais: { online: { pix: 0, cartao: 0 }, presencial: { dinheiro: 0, cartao: 0, pix: 0 } } });
const contar = (turnoId, contado, tok = 'balc01') => pdv({ acao: 'registrarContagem', turnoId, contadoCentavos: contado, tentativas: 1 }, tok);
const contados = new Set();
// Como o app faz: a contagem confirmada é registrada antes (uma vez por turno, a menos que o teste diga outra coisa)
const selar = async (turnoId, contado, extra = {}, tok = 'balc01', esperado = 10000, { semContagem = false } = {}) => {
  if (!semContagem && !contados.has(turnoId)) { contados.add(turnoId); await contar(turnoId, contado, tok); }
  return pdv({ acao: 'selarFechamento', turnoId, snapshot: snap(contado, esperado), resumo: {}, ...extra }, tok);
};
const fechado = (id) => (get(`lojas/L1/turnos/${id}`) || {}).status === 'fechado';
const fech = (id) => get(`lojas/L1/fechamentos_caixa/${id}_v1`);
const zerarErros = () => { DB.delete('lojas/L1/segredos/pinErros_balc01'); DB.delete('lojas/L1/segredos/pinErros_balc02'); };

set('lojas/L1/equipe/ger02', { papel: 'balcao', nome: 'Lia Souza', gerente: true });
set('lojas/L1/segredos/pinOp_ger02', { sal: 's5', hash: hash('s5', '6666') });
set('lojas/L1/equipe/ger03', { papel: 'balcao', nome: 'Ex gerente', gerente: true, foraDoLimite: true });
set('lojas/L1/segredos/pinOp_ger03', { sal: 's6', hash: hash('s6', '7777') });
const zerarTodos = () => { for (const k of [...DB.keys()]) if (k.includes('/segredos/pinErros_')) DB.delete(k); };
const loja = (extra) => set('lojas/L1', { ...get('lojas/L1'), ...extra });

const M = 60000;
const mexer = (id, campos) => set(`lojas/L1/turnos/${id}`, { ...get(`lojas/L1/turnos/${id}`), ...campos });

let r = await pdv({ acao: 'caixasParados' }, 'balc01');
conferir('caixa comum não vê a lista de caixas parados (403)', r.st === 403, JSON.stringify(r));

const tParado = novoTurno('balc01');            // aberto há 4 h, sem nada
const tMov = novoTurno('balc02');               // lançamento há 10 min
mexer(tMov, { movimentos: [{ tipo: 'despesa', valorCentavos: 500, descricao: 'gelo', em: new Date(Date.now() - 10 * M) }] });
const tPed = novoTurno('balc03');               // venda há 20 min
set('lojas/L1/pedidos/PED1', { turnoId: tPed, status: 'concluido', totalCentavos: 1000, criadoEm: new Date(Date.now() - 3 * 60 * M), concluidoEm: new Date(Date.now() - 20 * M) });
r = await pdv({ acao: 'caixasParados' }, 'ger01');
const de = (id) => (r.caixas || []).find(c => c.turnoId === id) || {};
conferir('gerente vê os caixas abertos com o tempo parado', r.st === 200 && r.limiteMin === 60 && de(tParado).paradoMin >= 239, JSON.stringify(r));
conferir('caixa parado há 4 h: pode fechar', de(tParado).podeFechar === true);
conferir('lançamento há 10 min: ainda não pode fechar', de(tMov).podeFechar === false && de(tMov).paradoMin === 10, JSON.stringify(de(tMov)));
conferir('venda concluída há 20 min conta como movimento', de(tPed).podeFechar === false && de(tPed).paradoMin === 20, JSON.stringify(de(tPed)));

// Pedido do dono (20/12/2026): dono e gerente fecham a qualquer hora pelo Caixa ao vivo; a Auditoria marca quem fechou no lugar de quem
const logFech = (id) => [...DB.keys()].filter(k => k.startsWith('lojas/L1/auditoria/')).map(k => get(k)).filter(v => v && v.acao === 'FECHAMENTO_TURNO' && v.turnoId === id).pop();
const tAtivo = novoTurno('balc02');
mexer(tAtivo, { operadorNome: 'Clea Lima', movimentos: [{ tipo: 'despesa', valorCentavos: 500, descricao: 'gelo', em: new Date(Date.now() - 10 * M) }] });
r = await selar(tAtivo, 9500, {}, 'dono1', 9500);
const lA = logFech(tAtivo) || {};
conferir('dono fecha o caixa de outra pessoa mesmo com movimento há 10 min', r.st === 200 && fechado(tAtivo), JSON.stringify(r));
conferir('Auditoria: fechou no lugar da Clea, sem movimento havia 10 min', lA.detalhes && lA.detalhes.fechouPorOutro === true && lA.detalhes.operadorDoCaixa === 'Clea Lima' && lA.detalhes.paradoMin === 10 && lA.operadorId === 'dono1', JSON.stringify(lA));
const tAtivo2 = novoTurno('balc02');
mexer(tAtivo2, { movimentos: [{ tipo: 'sangria', valorCentavos: 100, descricao: 'x', em: new Date(Date.now() - 1 * M) }] });
r = await selar(tAtivo2, 9900, { pinCaixa: '4444' }, 'ger01', 9900);
conferir('gerente fecha caixa ativo de outra pessoa com o próprio PIN (gaveta bateu)', r.st === 200 && fechado(tAtivo2) && (logFech(tAtivo2) || {}).detalhes?.fechouPorOutro === true, JSON.stringify(r));
const tAtivo3 = novoTurno('balc02');
mexer(tAtivo3, { movimentos: [{ tipo: 'sangria', valorCentavos: 100, descricao: 'x', em: new Date(Date.now() - 1 * M) }] });
r = await selar(tAtivo3, 9000, { pinCaixa: '4444', pinSupervisor: '4444' }, 'ger01', 9900);
conferir('gerente fechando caixa ativo que não bateu: o próprio PIN não vale como supervisor', r.st === 403 && !fechado(tAtivo3), JSON.stringify(r));
r = await selar(tParado, 10000, {}, 'dono1');
conferir('dono fecha o caixa parado há 4 h', r.st === 200 && fechado(tParado), JSON.stringify(r));

const tParado2 = novoTurno('balc01');
r = await selar(tParado2, 10000, { pinCaixa: '4444' }, 'ger01');
conferir('gerente fecha caixa parado com o próprio PIN (gaveta bateu)', r.st === 200 && fechado(tParado2), JSON.stringify(r));
const tParado3 = novoTurno('balc01');
r = await selar(tParado3, 9000, { pinCaixa: '4444', pinSupervisor: '4444' }, 'ger01');
conferir('gerente fechando caixa parado que não bateu: o próprio PIN não vale como supervisor', r.st === 403 && !fechado(tParado3), JSON.stringify(r));

// O operador fecha o próprio caixa a qualquer hora
r = await selar(tMov, 9500, { pinCaixa: '2222' }, 'balc02', 9500);
conferir('o operador fecha o próprio caixa mesmo com movimento recente', r.st === 200 && fechado(tMov), JSON.stringify(r));
conferir('operador fechando o próprio caixa não fica marcado como fechado por outro', !((logFech(tMov) || {}).detalhes || {}).fechouPorOutro, JSON.stringify(logFech(tMov)));
const tGer = novoTurno('ger01');
mexer(tGer, { movimentos: [{ tipo: 'sangria', valorCentavos: 100, descricao: 'x', em: new Date(Date.now() - 2 * M) }] });
r = await selar(tGer, 9900, { pinCaixa: '4444' }, 'ger01', 9900);
conferir('gerente que abriu o caixa fecha o próprio a qualquer hora', r.st === 200 && fechado(tGer), JSON.stringify(r));

// Turno reaberto para recontar: segue o caminho da reabertura (sem a regra de 1 hora)
const tRe = novoTurno('balc01');
mexer(tRe, { reaberto: true, reabertoEm: new Date(Date.now() - 5 * M), movimentos: [{ tipo: 'despesa', valorCentavos: 100, descricao: 'y', em: new Date(Date.now() - 5 * M) }] });
r = await selar(tRe, 10000, {}, 'dono1');
conferir('turno reaberto para recontar: o dono fecha de novo', r.st === 200 && fechado(tRe), JSON.stringify(r));

console.log(`\n${ok} de ${ok + falhas} ok`);
if (falhas) process.exit(1);
