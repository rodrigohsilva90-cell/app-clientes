// Teste do bloco 4 do caixa (servidor): 🌙 fechar o dia e aviso de caixa esquecido. Firestore de mentira, em memória.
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

// ----- Bloco 4 do caixa: 🌙 Fechar o dia -----
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo' });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima' });
set('lojas/L1/equipe/ger01', { papel: 'balcao', nome: 'Gil', gerente: true });
set('lojas/L1/equipe/ger02', { papel: 'balcao', nome: 'Lia', gerente: true });
set('lojas/L1/segredos/pinDono', { sal: 'sd', hash: hash('sd', '4321') });
set('lojas/L1/segredos/pinOp_ger01', { sal: 's4', hash: hash('s4', '4444') });
set('lojas/L1/segredos/pinOp_ger02', { sal: 's5', hash: hash('s5', '6666') });
const D = 86400000;

let r = await pdv({ acao: 'statusDia' }, 'balc01');
conferir('caixa comum não fecha o dia (403)', r.st === 403, JSON.stringify(r));
r = await pdv({ acao: 'statusDia' }, 'ger01');
conferir('gerente vê o dia sem pendências', r.st === 200 && Array.isArray(r.pendencias) && r.pendencias.length === 0 && r.fechado === null && /^\d{4}-\d\d-\d\d$/.test(r.dia), JSON.stringify(r));

// Caixa aberto há 2 dias: sempre impede, até para o dono forçando
set('lojas/L1/turnos/T1', { status: 'aberto', terminalId: 'CX2', operadorNome: 'Bia Lima', abertoEm: new Date(Date.now() - 2 * D) });
r = await pdv({ acao: 'statusDia' }, 'ger01');
const cx = (r.pendencias || []).find(p => p.tipo === 'caixaAberto');
conferir('caixa aberto aparece e bloqueia', cx && cx.bloqueia === true && /Caixa 2 está aberto \(Bia\)/.test(cx.texto) && /aberto desde/.test(cx.texto), JSON.stringify(r.pendencias));
r = await pdv({ acao: 'fecharDia', forcar: true, motivo: 'vou fechar depois' }, 'dono1');
conferir('dono não fecha o dia com caixa aberto (409 caixaAberto)', r.st === 409 && r.codigo === 'caixaAberto' || (r.st === 409 && /caixas abertos/.test(r.erro || '')), JSON.stringify(r));
conferir('nada gravado com caixa aberto', ![...DB.keys()].some(k => k.includes('/fechamentosDia/')));
DB.delete('lojas/L1/turnos/T1');

// Pendências que o dono pode deixar passar
set('lojas/L1/turnosMotoboy/moto11', { status: 'aguardando_acerto', nome: 'Rui Motoboy', fundoTrocoCentavos: 2000 });
set('lojas/L1/turnosMotoboy/moto12', { status: 'aberto', nome: 'Téo', fundoTrocoCentavos: 0 });
set('lojas/L1/equipeConta/garc11', { nome: 'Ana Garçom', aPagarCentavos: 5000, freq: 'dia', ultimoPagamentoEm: new Date(Date.now() - 3 * D) });
set('lojas/L1/equipeConta/garc12', { nome: 'Sem saldo', aPagarCentavos: 0, freq: 'dia', ultimoPagamentoEm: new Date(Date.now() - 3 * D) });
set('lojas/L1/equipeConta/garc13', { nome: 'Vale cobre', aPagarCentavos: 3000, valeCentavos: 3000, freq: 'dia', ultimoPagamentoEm: new Date(Date.now() - 3 * D) });
set('lojas/L1/pedidos/P1', { status: 'preparo', totalCentavos: 3000 });
set('lojas/L1/pedidos/P2', { status: 'concluido', totalCentavos: 3000 });
// Fechamentos do dia (um reaberto não conta)
const agora = Date.now() - 60000;
set('lojas/L1/fechamentos_caixa/A_v1', { status: 'selado', fechadoEmMs: agora, faturamentoCentavos: 12345, retiradaCentavos: 5000, diferencaCentavos: -200 });
set('lojas/L1/fechamentos_caixa/B_v1', { status: 'selado', fechadoEmMs: agora, faturamentoCentavos: 1000, retiradaCentavos: 0, diferencaCentavos: 0 });
set('lojas/L1/fechamentos_caixa/B_v0', { status: 'reaberto', fechadoEmMs: agora, faturamentoCentavos: 999999, retiradaCentavos: 1, diferencaCentavos: 1 });
set('lojas/L1/fechamentos_caixa/Velho_v1', { status: 'selado', fechadoEmMs: agora - 3 * D, faturamentoCentavos: 888888 });

r = await pdv({ acao: 'statusDia' }, 'ger01');
const tipos = (r.pendencias || []).map(p => p.tipo).sort().join(',');
conferir('lista motoboy sem acerto, equipe vencida e pedido em andamento', tipos === 'equipe,motoboy,pedidos', tipos + ' ' + JSON.stringify(r.pendencias));
conferir('texto do motoboy sem acerto', (r.pendencias || []).some(p => /Rui Motoboy encerrou e falta o acerto/.test(p.texto)));
conferir('motoboy aberto sem troco não aparece', !(r.pendencias || []).some(p => /Téo/.test(p.texto)));
conferir('equipe: só quem tem líquido a pagar (vale desconta)', (r.pendencias || []).filter(p => p.tipo === 'equipe').length === 1 && (r.pendencias || []).some(p => /Pagar Ana Garçom: R\$\s?50,00/.test(p.texto)), JSON.stringify(r.pendencias));
conferir('pedidos: 1 em andamento', (r.pendencias || []).some(p => /^1 pedido ainda em andamento/.test(p.texto)));
conferir('totais do dia sem o reaberto e sem dia antigo', r.totais && r.totais.caixas === 2 && r.totais.faturamentoCentavos === 13345 && r.totais.retiradoCentavos === 5000 && r.totais.diferencaCentavos === -200 && r.totais.comDiferenca === 1, JSON.stringify(r.totais));

r = await pdv({ acao: 'fecharDia' }, 'ger01');
conferir('com pendências, sem forçar: 409 pendencias', r.st === 409 && /pendências/.test(r.erro || ''), JSON.stringify(r));
r = await pdv({ acao: 'fecharDia', forcar: true, motivo: 'oi' }, 'ger01');
conferir('motivo curto: 400', r.st === 400, JSON.stringify(r));
r = await pdv({ acao: 'fecharDia', forcar: true, motivo: 'motoboy acerta amanhã', pin: '4444' }, 'ger01');
conferir('gerente não usa o próprio PIN para forçar (403)', r.st === 403, JSON.stringify(r));
r = await pdv({ acao: 'fecharDia', forcar: true, motivo: 'motoboy acerta amanhã', pin: '6666' }, 'ger01');
conferir('PIN de outro gerente não basta: precisa do dono (403)', r.st === 403 && /PIN do dono/.test(r.erro || ''), JSON.stringify(r));
conferir('nada gravado sem o PIN do dono', ![...DB.keys()].some(k => k.includes('/fechamentosDia/')));
DB.delete('lojas/L1/segredos/pinErros_ger01');
r = await pdv({ acao: 'fecharDia', forcar: true, motivo: 'motoboy acerta amanhã', pin: '4321' }, 'ger01');
conferir('gerente fecha com o PIN do dono e o motivo', r.st === 200 && r.ok && r.forcado === true, JSON.stringify(r));
const fd = get(`lojas/L1/fechamentosDia/${r.dia}`);
conferir('fechamento do dia gravado com quem, motivo e pendências', fd && fd.porNome === 'Gil' && fd.motivo === 'motoboy acerta amanhã' && fd.autorizadoPor === 'pin' && fd.forcado === true && fd.pendencias.length === 3 && fd.totais.faturamentoCentavos === 13345, JSON.stringify(fd));
const logs = [...DB.entries()].filter(([k]) => k.startsWith('lojas/L1/auditoria/')).map(([, v]) => v.fields);
conferir('auditoria tem FECHAMENTO_DIA', logs.some(l => l.acao === 'FECHAMENTO_DIA' && l.autorizadoPorSupervisor === 'PIN do supervisor' && l.detalhes && l.detalhes.forcado === true && l.detalhes.comPinDono === true), JSON.stringify(logs.map(l => l.acao)));
r = await pdv({ acao: 'fecharDia', forcar: true, motivo: 'de novo agora', pin: '4321' }, 'ger01');
conferir('fechar de novo não duplica (repetido)', r.st === 200 && r.repetido === true, JSON.stringify(r));
r = await pdv({ acao: 'statusDia' }, 'dono1');
conferir('status mostra o dia fechado', r.fechado && r.fechado.porNome === 'Gil' && r.fechado.forcado === true, JSON.stringify(r.fechado));

// Loja sem pendências: o dono fecha sem PIN e sem motivo
set('lojas/L2', { nome: 'Outra', plano: 'pro', ativo: true });
set('lojas/L2/equipe/dono2', { papel: 'dono', nome: 'Dona Dois' });
const pdv2 = async (corpo, tok) => { const x = await W.pdvApi(new Request('https://x/api/pdv', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L2', ...corpo }) }), env); return { st: x.status, ...(await x.json()) }; };
r = await pdv2({ acao: 'fecharDia' }, 'dono2');
conferir('dono fecha o dia limpo sem PIN', r.st === 200 && r.ok && !r.forcado, JSON.stringify(r));
conferir('dia limpo gravado sem motivo', (() => { const x = get(`lojas/L2/fechamentosDia/${r.dia}`); return x && x.forcado === false && !x.motivo && x.autorizadoPor === 'dono'; })());

// ⚠️ Turno esquecido (mural e aviso das 9h): fuso de São Paulo
const loja = { fusoHorario: 'America/Sao_Paulo' };
const U = (s) => Date.parse(s);
conferir('aberto 10h, agora 12h do mesmo dia: sem aviso', W.turnoEsquecido(loja, U('2026-12-20T13:00:00Z'), U('2026-12-20T15:00:00Z')) === null);
conferir('aberto ontem 17h: "aberto desde 19/12 (19h)"', W.turnoEsquecido(loja, U('2026-12-19T20:00:00Z'), U('2026-12-20T15:00:00Z')) === 'aberto desde 19/12 (19h)', W.turnoEsquecido(loja, U('2026-12-19T20:00:00Z'), U('2026-12-20T15:00:00Z')));
conferir('aberto 18h, agora 2h da madrugada: mesmo dia da loja, sem aviso', W.turnoEsquecido(loja, U('2026-12-20T21:00:00Z'), U('2026-12-21T05:00:00Z')) === null);
conferir('aberto 5h30, agora 22h: "aberto há 16 horas"', W.turnoEsquecido(loja, U('2026-12-20T08:30:00Z'), U('2026-12-21T01:00:00Z')) === 'aberto há 16 horas', W.turnoEsquecido(loja, U('2026-12-20T08:30:00Z'), U('2026-12-21T01:00:00Z')));
conferir('sem data de abertura: sem aviso', W.turnoEsquecido(loja, 0) === null);

console.log(`\n${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
