// Teste: em qual caixa o motoboy entrega o dinheiro do acerto (20/12/2026, pedido do dono).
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
set('lojas/L1/segredos/pinDono', { sal: 'sd', hash: hash('sd', '4321') });
set('lojas/L1/entregadores/moto01', { nome: 'Ruan Moto' });
set('lojas/L1/terminais/CX1', { nome: 'Caixa 1', possuiGavetaDinheiro: true });
set('lojas/L1/terminais/CX2', { nome: 'Caixa 2', possuiGavetaDinheiro: true });
set('lojas/L1/terminais/CX3', { nome: 'Totem', possuiGavetaDinheiro: false });
const agora = new Date().toISOString();
set('lojas/L1/turnos/T1aaaaaa', { status: 'aberto', terminalId: 'CX1', operadorNome: 'Maria Silva', numeroTurno: 3, movimentos: [], abertoEm: agora, fundoCentavos: 10000 });
set('lojas/L1/turnos/T2bbbbbb', { status: 'aberto', terminalId: 'CX2', operadorNome: 'João Souza', numeroTurno: 1, movimentos: [], abertoEm: agora, fundoCentavos: 10000 });
set('lojas/L1/turnos/T3cccccc', { status: 'aberto', terminalId: 'CX3', operadorNome: 'Ana', movimentos: [], abertoEm: agora });
set('lojas/L1/publico/estado', { caixaAberto: true, turnoId: 'T1aaaaaa' });
let nped = 0;
const pedido = (extra = {}) => { const id = 'ped' + String(++nped).padStart(4, '0'); set(`lojas/L1/pedidos/${id}`, { numeroPedido: nped, status: 'concluido', tipoEntrega: 'entrega', formaPagamento: 'dinheiro', totalCentavos: 5000, freteCentavos: 700, motoboyId: 'moto01', criadoEm: agora, entregueEm: agora, enderecoPartes: { bairro: 'Centro' }, ...extra }); return id; };
const movs = (t) => (get(`lojas/L1/turnos/${t}`).movimentos || []);
const tmb = () => get('lojas/L1/turnosMotoboy/moto01') || {};
const acertos = () => [...DB.entries()].filter(([k]) => k.startsWith('lojas/L1/acertos_motoboy/')).map(([, d]) => d.fields);

pedido();
// 1) O app do motoboy lista só os caixas com gaveta
let r = await mb({ acao: 'caixas' });
conferir('app do motoboy: lista os 2 caixas com gaveta (o Totem sem gaveta fica de fora)', r.st === 200 && r.caixas.length === 2 && r.caixas.map(c => c.nome).join() === 'Caixa 1,Caixa 2' && r.caixas[0].operadorNome === 'Maria', JSON.stringify(r));
// 2) Encerrar com 2 caixas abertos e dinheiro para devolver: precisa escolher
r = await mb({ acao: 'encerrar' });
conferir('encerrar sem escolher o caixa (2 abertos): pede para escolher e não encerra', r.st === 409 && r.codigo === 'escolherCaixa' && r.caixas.length === 2 && tmb().status !== 'aguardando_acerto', JSON.stringify(r));
r = await mb({ acao: 'encerrar', caixaTurnoId: 'T3cccccc' });
conferir('escolher o caixa sem gaveta: recusado', r.st === 409 && tmb().status !== 'aguardando_acerto', JSON.stringify(r));
r = await mb({ acao: 'encerrar', caixaTurnoId: 'T2bbbbbb' });
conferir('encerrar escolhendo o Caixa 2: encerra e guarda a escolha', r.st === 200 && r.status === 'aguardando_acerto' && r.caixaEscolhido && r.caixaEscolhido.nome === 'Caixa 2' && tmb().caixaEscolhido.turnoId === 'T2bbbbbb', JSON.stringify(r));
r = await mb({ acao: 'caixa', caixaTurnoId: 'T1aaaaaa' });
conferir('trocar o caixa depois de encerrar: passa para o Caixa 1', r.st === 200 && r.caixaEscolhido.nome === 'Caixa 1' && tmb().caixaEscolhido.turnoId === 'T1aaaaaa', JSON.stringify(r));
await mb({ acao: 'caixa', caixaTurnoId: 'T2bbbbbb' });
// 3) Lista do acerto mostra a escolha
r = await ac({ acao: 'listar' }, 'dono1');
const e1 = (r.entregadores || []).find(e => e.uid === 'moto01');
conferir('lista do acerto: mostra "vai entregar no Caixa 2" e os caixas abertos', r.st === 200 && e1 && e1.caixaEscolhido && e1.caixaEscolhido.nome === 'Caixa 2' && r.caixasAbertos.length === 3, JSON.stringify([e1 && e1.caixaEscolhido, r.caixasAbertos]));
// 4) Acerto pelo painel sem dizer o caixa: recusado, nada gravado
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null }, 'dono1');
conferir('acerto pelo painel sem escolher o caixa (2 com gaveta): recusado, nada gravado', r.st === 409 && r.codigo === 'escolherCaixa' && r.caixas.length === 2 && acertos().length === 0 && movs('T1aaaaaa').length === 0 && movs('T2bbbbbb').length === 0, JSON.stringify(r));
// 5) Acerto no Caixa 2
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, turnoId: 'T2bbbbbb' }, 'dono1');
conferir('acerto no Caixa 2: grava o nome do caixa e quem estava nele', r.st === 200 && r.resumo.caixaNome === 'Caixa 2' && r.resumo.caixaOperadorNome === 'João' && r.resumo.terminalId === 'CX2' && !r.resumo.caixaDiferente, JSON.stringify(r.resumo || r));
conferir('o dinheiro (R$ 50) entra só na gaveta do Caixa 2', movs('T2bbbbbb').reduce((a, m) => a + (m.valorCentavos || 0), 0) === 5000 && movs('T1aaaaaa').length === 0, JSON.stringify([movs('T1aaaaaa'), movs('T2bbbbbb')]));
conferir('turno do motoboy apagado depois do acerto (a escolha não fica para o próximo)', !get('lojas/L1/turnosMotoboy/moto01'));
r = await mb({});
conferir('app do motoboy: último acerto "entregue no Caixa 2" e quem conferiu', r.st === 200 && r.ultimoAcerto && r.ultimoAcerto.caixaNome === 'Caixa 2' && r.ultimoAcerto.porNome === 'Dono' && r.ultimoAcerto.devolveuCentavos === 5000, JSON.stringify(r.ultimoAcerto));
r = await ac({ acao: 'historico', uid: 'moto01' }, 'dono1');
conferir('histórico dos acertos traz o caixa', r.st === 200 && r.acertos[0].caixaNome === 'Caixa 2', JSON.stringify(r.acertos && r.acertos[0]));
// 6) Disse Caixa 2, mas entregou no Caixa 1: vale onde entrou, e fica marcado
pedido();
await mb({ acao: 'encerrar', caixaTurnoId: 'T2bbbbbb' });
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, turnoId: 'T1aaaaaa' }, 'balc01');
conferir('PIN do supervisor continua sendo pedido para o balcão', r.st === 403 || r.st === 400, JSON.stringify(r));
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, turnoId: 'T1aaaaaa', pin: '4321' }, 'balc01');
conferir('escolheu o Caixa 2 e entregou no Caixa 1: o dinheiro entra no Caixa 1 e fica marcado', r.st === 200 && r.resumo.caixaNome === 'Caixa 1' && r.resumo.caixaDiferente === true && r.resumo.caixaEscolhidoMotoboy.nome === 'Caixa 2' && movs('T1aaaaaa').length > 0, JSON.stringify(r.resumo || r));
const log = [...DB.values()].map(d => d.fields).filter(l => l.acao === 'QUITACAO_MOTOBOY').pop();
conferir('auditoria anota o caixa e a troca', log && log.detalhes.caixaNome === 'Caixa 1' && log.detalhes.caixaEscolhidoMotoboy === 'Caixa 2', JSON.stringify(log && log.detalhes));
// 7) Só 1 caixa com gaveta aberto: não pergunta, vai nele
set('lojas/L1/turnos/T2bbbbbb', { ...get('lojas/L1/turnos/T2bbbbbb'), status: 'fechado' });
pedido();
r = await mb({ acao: 'encerrar' });
conferir('1 caixa com gaveta aberto: encerra sem perguntar e já marca o Caixa 1', r.st === 200 && r.caixaEscolhido && r.caixaEscolhido.nome === 'Caixa 1', JSON.stringify(r.caixaEscolhido || r));
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null }, 'dono1');
conferir('acerto pelo painel com 1 caixa: entra nele sem perguntar', r.st === 200 && r.resumo.caixaNome === 'Caixa 1' && r.resumo.turnoId === 'T1aaaaaa', JSON.stringify(r.resumo || r));
// 8) Nada em dinheiro para devolver: não pergunta
set('lojas/L1/turnos/T2bbbbbb', { ...get('lojas/L1/turnos/T2bbbbbb'), status: 'aberto' });
pedido({ formaPagamento: 'pix', pagamentoStatus: 'aprovado' });
r = await mb({ acao: 'encerrar' });
conferir('sem dinheiro para devolver (só Pix online): encerra sem perguntar o caixa', r.st === 200 && r.status === 'aguardando_acerto' && !r.caixaEscolhido, JSON.stringify(r));
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null }, 'dono1');
conferir('acerto sem dinheiro na gaveta e ganho guardado: não pergunta o caixa', r.st === 200, JSON.stringify(r));
// 9) Caixa fechou depois da escolha
pedido();
r = await mb({ acao: 'encerrar', caixaTurnoId: 'T2bbbbbb' });
set('lojas/L1/turnos/T2bbbbbb', { ...get('lojas/L1/turnos/T2bbbbbb'), status: 'fechado' });
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, turnoId: 'T2bbbbbb' }, 'dono1');
conferir('acerto num caixa que fechou: recusado', r.st === 409 && /não está aberto/.test(r.erro), JSON.stringify(r));
r = await mb({ acao: 'caixa', caixaTurnoId: 'T2bbbbbb' });
conferir('motoboy trocar para um caixa fechado: recusado', r.st === 409, JSON.stringify(r));

console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
