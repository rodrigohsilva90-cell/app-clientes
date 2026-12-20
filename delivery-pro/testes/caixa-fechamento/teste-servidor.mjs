// Teste do bloco 2 do caixa (servidor): PIN do gerente como supervisor, tolerância e cartão/Pix às cegas. Firestore de mentira, em memória.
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

// ===== A) PIN do gerente como supervisor =====
let t = novoTurno();
let r = await selar(t, 9000, { pinCaixa: '1111', pinSupervisor: '4444' });
conferir('faltou R$ 10: o PIN do gerente Gil vale como supervisor', r.st === 200 && fechado(t) && fech(t).diferencaAutorizadaPor === 'pin' && fech(t).supervisorGerenteNome === 'Gil' && fech(t).supervisorGerenteId === 'ger01', JSON.stringify([r, fech(t)]));
const logSup = [...DB.values()].map(d => d.fields).filter(l => l.acao === 'PIN' && l.turnoId === t && l.detalhes && l.detalhes.supervisorNome === 'Gil');
conferir('auditoria do PIN guarda qual gerente autorizou', logSup.length === 1 && logSup[0].detalhes.autorizado === true, JSON.stringify(logSup));
const logFech = [...DB.values()].map(d => d.fields).filter(l => l.acao === 'FECHAMENTO_TURNO' && l.turnoId === t);
conferir('fechamento na auditoria com o nome do gerente', logFech.length === 1 && logFech[0].detalhes.supervisorGerente === 'Gil', JSON.stringify(logFech));
t = novoTurno();
r = await selar(t, 9000, { pinCaixa: '1111', pinSupervisor: '4321' });
conferir('o PIN do dono continua valendo (sem nome de gerente)', r.st === 200 && fech(t).diferencaAutorizadaPor === 'pin' && !fech(t).supervisorGerenteNome, JSON.stringify(fech(t)));
t = novoTurno();
r = await selar(t, 9000, { pinCaixa: '1111', pinSupervisor: '2222' });
conferir('PIN de um balcão comum (Caio) não vale como supervisor', r.st === 403 && r.codigo === 'precisaSupervisor' && !fechado(t), JSON.stringify(r));
r = await selar(t, 9000, { pinCaixa: '1111', pinSupervisor: '7777' });
conferir('gerente fora do limite do plano não vale', r.st === 403 && r.codigo === 'precisaSupervisor' && !fechado(t), JSON.stringify(r));
zerarTodos();
// gerente fechando o próprio caixa: o próprio PIN não autoriza a diferença
t = novoTurno('ger01');
r = await selar(t, 9000, { pinCaixa: '4444', pinSupervisor: '4444' }, 'ger01');
conferir('Gil fechando o próprio caixa: o PIN dele não autoriza a própria diferença', r.st === 403 && r.codigo === 'precisaSupervisor' && !fechado(t), JSON.stringify(r));
r = await selar(t, 9000, { pinCaixa: '4444', pinSupervisor: '6666' }, 'ger01');
conferir('Gil fechando: a outra gerente (Lia) autoriza', r.st === 200 && fechado(t) && fech(t).supervisorGerenteNome === 'Lia Souza', JSON.stringify(fech(t)));
zerarTodos();
// outras ações do caixa também aceitam o PIN do gerente (pinDono verificar = autorizações do app)
const pinDonoApi = async (corpo, tok = 'balc01') => { const r2 = await W.pinDono(new Request('https://x/api/pin', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r2.status, ...(await r2.json()) }; };
r = await pinDonoApi({ acao: 'verificar', pin: '4444', tipo: 'cancelar', pedidoId: 'PEDIDO1234', motivo: 'cancelar pedido' });
const aut = r.autorizacaoId ? get(`lojas/L1/autorizacoes/${r.autorizacaoId}`) : null;
conferir('cancelar com o PIN do gerente: autoriza e guarda o nome', r.st === 200 && r.autorizado && aut && /gerente Gil/.test(aut.via), JSON.stringify([r, aut]));
r = await pinDonoApi({ acao: 'verificar', pin: '4444', tipo: 'cancelar', pedidoId: 'PEDIDO1234' }, 'ger01');
conferir('o gerente não autoriza a si mesmo com o próprio PIN', r.st === 403, JSON.stringify(r));
zerarTodos();

// ===== B) Tolerância =====
loja({ toleranciaCaixaCentavos: 500 });
t = novoTurno();
r = await selar(t, 9700, { pinCaixa: '1111' });
conferir('tolerância R$ 5: faltou R$ 3 fecha só com o PIN de quem fecha', r.st === 200 && fechado(t) && fech(t).naoBateu === false && fech(t).dentroTolerancia && fech(t).dentroTolerancia.toleranciaCentavos === 500 && fech(t).dentroTolerancia.dinheiroCentavos === -300, JSON.stringify([r, fech(t)]));
t = novoTurno();
r = await selar(t, 10500, { pinCaixa: '1111' });
conferir('sobrou R$ 5 (no limite): também fecha só com o PIN', r.st === 200 && fechado(t), JSON.stringify(r));
t = novoTurno();
r = await selar(t, 9400, { pinCaixa: '1111' });
conferir('faltou R$ 6 (acima da tolerância): pede o supervisor', r.st === 403 && r.codigo === 'precisaSupervisor' && !fechado(t), JSON.stringify(r));
// contagem trocada continua pedindo o supervisor mesmo dentro da tolerância
t = novoTurno();
await contar(t, 9800); contados.add(t);
r = await selar(t, 9900, { pinCaixa: '1111' });
conferir('contagem trocada (dentro da tolerância): ainda pede o supervisor', r.st === 403 && r.codigo === 'precisaSupervisor', JSON.stringify(r));
loja({ toleranciaCaixaCentavos: 999999 });
t = novoTurno();
r = await selar(t, 9000, { pinCaixa: '1111' });
conferir('tolerância gravada acima do máximo vale só R$ 50 (faltou R$ 10 passa)', r.st === 200 && fech(t).dentroTolerancia.toleranciaCentavos === 5000, JSON.stringify(fech(t)));
t = novoTurno();
r = await selar(t, 4000, { pinCaixa: '1111' });
conferir('faltou R$ 60 com o máximo de R$ 50: pede o supervisor', r.st === 403 && r.codigo === 'precisaSupervisor', JSON.stringify(r));
loja({ toleranciaCaixaCentavos: 0 });
zerarTodos();

// ===== C) Cartão e Pix às cegas =====
// Turno com R$ 80 no cartão e R$ 30 de Pix no balcão (a gaveta continua só com o fundo)
const turnoComVendas = () => {
  const id = novoTurno();
  set(`lojas/L1/pedidos/V${id}a`, { turnoId: id, status: 'concluido', origem: 'pdv', formaPagamento: 'credito', totalCentavos: 8000, subtotalCentavos: 8000, itens: [] });
  set(`lojas/L1/pedidos/V${id}b`, { turnoId: id, status: 'concluido', origem: 'pdv', formaPagamento: 'pix', totalCentavos: 3000, subtotalCentavos: 3000, itens: [] });
  return id;
};
const snapCp = (contado = 10000) => ({ ...snap(contado), faturamentoCentavos: 11000, canais: { online: { pix: 0, cartao: 0 }, presencial: { dinheiro: 0, cartao: 8000, pix: 3000 } } });
const contarCp = (id, contado, cartao, pix) => pdv({ acao: 'registrarContagem', turnoId: id, contadoCentavos: contado, tentativas: 1, cartaoCentavos: cartao, pixCentavos: pix });
const selarCp = (id, extra) => pdv({ acao: 'selarFechamento', turnoId: id, snapshot: snapCp(), resumo: {}, ...extra });
t = turnoComVendas();
r = await contarCp(t, 10000, 8000, 3000);
conferir('registra a contagem com cartão e Pix', r.st === 200 && get(`lojas/L1/turnos/${t}`).contagensFechamento[0].cartaoCentavos === 8000 && get(`lojas/L1/turnos/${t}`).contagensFechamento[0].pixCentavos === 3000, JSON.stringify(r));
r = await selarCp(t, { pinCaixa: '1111' });
conferir('cartão e Pix bateram: fecha só com o PIN e guarda a conferência', r.st === 200 && fechado(t) && fech(t).contagemCartaoPix.cartao.diferencaCentavos === 0 && fech(t).contagemCartaoPix.pix.esperadoCentavos === 3000, JSON.stringify([r, fech(t)]));
t = turnoComVendas();
await contarCp(t, 10000, 6000, 3000);
r = await selarCp(t, { pinCaixa: '1111' });
conferir('cartão contado R$ 60 (sistema R$ 80): pede o supervisor e diz que foi o cartão', r.st === 403 && r.codigo === 'precisaSupervisor' && /cartão/.test(r.erro) && !fechado(t), JSON.stringify(r));
r = await selarCp(t, { pinCaixa: '1111', pinSupervisor: '4444' });
conferir('com o PIN do supervisor: fecha e a diferença do cartão vai para as Exceções', r.st === 200 && fech(t).divergente === true && fech(t).conferenciaServidor.diferencas.some(d => d.campo === 'cartaoContado' && d.contadoCentavos === 6000 && d.servidorCentavos === 8000), JSON.stringify(fech(t).conferenciaServidor));
zerarTodos();
t = turnoComVendas();
await contarCp(t, 10000, 8000, 2000);
r = await selarCp(t, { pinCaixa: '1111' });
conferir('Pix contado R$ 20 (sistema R$ 30): pede o supervisor e diz que foi o Pix', r.st === 403 && r.codigo === 'precisaSupervisor' && /Pix/.test(r.erro), JSON.stringify(r));
// a contagem que vale é a primeira: contar de novo com o cartão "certo" não apaga a diferença
await contarCp(t, 10000, 8000, 3000);
r = await selarCp(t, { pinCaixa: '1111' });
conferir('recontar com o Pix "certo" não adianta: vale a 1ª contagem', r.st === 403 && r.codigo === 'precisaSupervisor', JSON.stringify(r));
zerarTodos();
loja({ toleranciaCaixaCentavos: 500 });
t = turnoComVendas();
await contarCp(t, 10000, 7800, 3000);
r = await selarCp(t, { pinCaixa: '1111' });
conferir('cartão R$ 2 a menos com tolerância de R$ 5: fecha só com o PIN, anotado', r.st === 200 && fech(t).dentroTolerancia && fech(t).dentroTolerancia.cartaoCentavos === -200 && fech(t).divergente === false, JSON.stringify(fech(t)));
loja({ toleranciaCaixaCentavos: 0 });
// app antigo (sem cartão e Pix na contagem): segue como antes
t = turnoComVendas();
await contar(t, 10000);
r = await selarCp(t, { pinCaixa: '1111' });
conferir('contagem sem cartão e Pix (app antigo): fecha como antes, sem conferência de cartão', r.st === 200 && !fech(t).contagemCartaoPix, JSON.stringify(fech(t)));
r = await pdv({ acao: 'registrarContagem', turnoId: turnoComVendas(), contadoCentavos: 100, cartaoCentavos: -5 });
conferir('valor de cartão inválido: recusa', r.st === 400, JSON.stringify(r));

// ===== D) Exceções mostram cartão/Pix, tolerância e o gerente =====
r = await pdv({ acao: 'excecoes' }, 'dono1');
const fd = (r.fechamentosDivergentes || []);
conferir('Exceções: fechamento com cartão diferente aparece com os valores', fd.some(x => x.cartaoPix && x.cartaoPix.cartao && x.cartaoPix.cartao.contadoCentavos === 6000), JSON.stringify(fd.slice(0, 3)));
conferir('Exceções: aparece o gerente que autorizou', fd.some(x => x.supervisorGerente === 'Gil'), JSON.stringify(fd.map(x => x.supervisorGerente)));
conferir('Exceções: aparece o fechamento dentro da tolerância', fd.some(x => x.dentroTolerancia && x.dentroTolerancia.toleranciaCentavos === 500));

console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
