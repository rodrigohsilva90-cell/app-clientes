// Financeiro v295 Frente A: sobra não dobra, em andamento fora do selo, madrugada/critério de dia, venda sem turno.
// Rodar: node testes/financeiro-v295-a/teste.mjs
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
import fs from 'fs'; import os from 'os'; import path from 'path'; import { fileURLToPath } from 'url';
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let wsrc = fs.readFileSync(path.join(raiz, 'worker/index.js'), 'utf8');
wsrc = wsrc.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
wsrc = wsrc.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now()/1000) };\n');
wsrc += '\nexport { pdvApi, montarFluxoDia, conferirCaixaServidor };\n';
const arqWorker = path.join(os.tmpdir(), 'worker-v295-a.mjs');
fs.writeFileSync(arqWorker, wsrc);
const W = await import(arqWorker);
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x', private_key: '' }) };
const pdv = async (corpo, tok = 'balc01') => { const r = await W.pdvApi(new Request('https://x/api/pdv', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r.status, ...(await r.json()) }; };

let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const sp = (d, h, m = 0) => new Date(Date.UTC(2026, 11, d, h + 3, m)); // dez/2026, São Paulo = UTC-3
set('lojas/L1', { nome: 'Teste', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo' });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/ger01', { papel: 'balcao', nome: 'Gil', gerente: true });

// 1) Sobra não dobra: abriu dia 10, fechou dia 15 com sobra de R$ 10
set('lojas/L1/fechamentos_caixa/FLONGO', { status: 'selado', turnoId: 'TLONGO', terminalId: 'CX01', abertoEmMs: +sp(10, 11), fechadoEmMs: +sp(15, 23),
  faturamentoCentavos: 10000, quantidade: 2, canais: { presencial: { dinheiro: 10000, pix: 0, cartao: 0, outros: 0 }, online: { pix: 0, cartao: 0 }, apps: {} }, diferencaCentavos: 1000 });
set('lojas/L1/turnos/TLONGO', { status: 'fechado', terminalId: 'CX01', abertoEm: sp(10, 11), movimentos: [] });
// despesa lançada dia 11 em turno aberto dia 10 (já fechado dia 15): aparece no fluxo do dia 11
get('lojas/L1/turnos/TLONGO').movimentos.push({ tipo: 'despesa', valorCentavos: 2500, descricao: 'Gelo', origem: 'gaveta', em: sp(11, 12) });
let r = await pdv({ acao: 'fluxoDia', dia: '2026-12-10' }, 'dono1');
const linhaSobra = (x) => (x.linhas || []).filter(l => /sobra/i.test(l.categoria || l.oque || ''));
conferir('fluxo dia da abertura: vendas entram, sobra não', r.st === 200 && !linhaSobra(r).length, JSON.stringify(r.linhas));
r = await pdv({ acao: 'fluxoDia', dia: '2026-12-15' }, 'dono1');
conferir('fluxo dia do fechamento: sobra uma vez só', linhaSobra(r).length === 1 && linhaSobra(r)[0].valorCentavos === 1000, JSON.stringify(linhaSobra(r)));
r = await pdv({ acao: 'fluxoDia', dia: '2026-12-11' }, 'dono1');
conferir('despesa de hoje em turno aberto ontem aparece hoje', (r.linhas || []).some(l => l.tipo === 'saida' && l.valorCentavos === 2500 && (l.oque || '').includes('Gelo')), JSON.stringify(r.linhas));
r = await pdv({ acao: 'dinheiro', ano: 2026, mes: 12 }, 'dono1');
conferir('Dinheiro: fechamento 5 dias depois entra no dia da abertura (sem teto de 3 dias)',
  r.st === 200 && r.grupos && r.grupos['2026-12-10'] && r.grupos['2026-12-10'].total >= 10000, JSON.stringify(r.grupos && r.grupos['2026-12-10']));

// 2) Fechar com em andamento que cancela depois: não vira faturamento
set('lojas/L1/turnos/TSELAR', { status: 'aberto', terminalId: 'CX01', numeroTurno: 7, operadorNome: 'Dono', abertoEm: sp(16, 11), fundoTrocoCentavos: 10000, movimentos: [] });
set('lojas/L1/pedidos/POK', { turnoId: 'TSELAR', status: 'concluido', totalCentavos: 5000, formaPagamento: 'dinheiro', pagamentoStatus: 'aprovado', criadoEm: sp(16, 12), entregueEm: sp(16, 12, 30) });
set('lojas/L1/pedidos/PROTA', { turnoId: 'TSELAR', status: 'entrega', totalCentavos: 3000, formaPagamento: 'dinheiro', pagamentoStatus: 'aprovado', criadoEm: sp(16, 13) });
await pdv({ acao: 'registrarContagem', turnoId: 'TSELAR', contadoCentavos: 18000 }, 'dono1');
r = await pdv({ acao: 'selarFechamento', turnoId: 'TSELAR', snapshot: { versao: 1, faturamentoCentavos: 99999, esperadoCentavos: 18000, contadoCentavos: 18000, diferencaCentavos: 0, quantidade: 2, fundoMantidoCentavos: 10000,
  canais: { presencial: { dinheiro: 8000, pix: 0, cartao: 0, outros: 0 }, online: { pix: 0, cartao: 0 }, apps: {} } }, resumo: {} }, 'dono1');
conferir('selar: oficial do servidor, só concluído (R$ 50, não R$ 999,99 do aparelho)', r.st === 200 && r.oficial && r.oficial.faturamentoCentavos === 5000, JSON.stringify(r).slice(0, 400));
conferir('selar: em andamento à parte (1 pedido, R$ 30)', r.oficial && r.oficial.emAndamentoQtd === 1 && r.oficial.emAndamentoCentavos === 3000, JSON.stringify(r.oficial));
const selo = get('lojas/L1/fechamentos_caixa/TSELAR_v1');
conferir('selo gravado divergente com snapshot do aparelho guardado', selo && selo.divergente === true && selo.snapshotAparelho.faturamentoCentavos === 99999 && selo.faturamentoCentavos === 5000, JSON.stringify(selo && { d: selo.divergente, f: selo.faturamentoCentavos }));
const prota = get('lojas/L1/pedidos/PROTA');
conferir('em andamento passou de verdade: sem turno, já contado marcado', prota && !prota.turnoId && prota.dinheiroJaNaGavetaCentavos === 3000, JSON.stringify(prota));
// cancela no turno seguinte: não vira faturamento e o dinheiro devolvido sai da gaveta esperada
const turnoSeguinte = { fundoTrocoCentavos: 10000, movimentos: [] };
const cancelado = { ...prota, status: 'cancelado', turnoId: 'TSEGUINTE' };
const contaSeguinte = W.conferirCaixaServidor([cancelado], [], turnoSeguinte, null);
conferir('cancelado depois: faturamento zero e gaveta desconta os R$ 30 devolvidos',
  contaSeguinte.faturamentoCentavos === 0 && contaSeguinte.esperadoCentavos === 7000, JSON.stringify({ f: contaSeguinte.faturamentoCentavos, e: contaSeguinte.esperadoCentavos }));

// 3) Venda sem turno (caixa fechado) aparece em fluxo e Dinheiro, sem duplicar
set('lojas/L1/pedidos/PSEM', { turnoId: null, status: 'concluido', totalCentavos: 4200, formaPagamento: 'pix', pagamentoStatus: 'aprovado', criadoEm: sp(17, 2), entregueEm: sp(17, 2, 20) });
r = await pdv({ acao: 'fluxoDia', dia: '2026-12-17' }, 'dono1');
conferir('venda sem turno aparece no fluxo do dia em que concluiu (madrugada, dia de calendário)',
  r.semTurno && r.semTurno.pedidos === 1 && r.semTurno.faturamentoCentavos === 4200 && (r.linhas || []).some(l => /sem caixa/i.test(l.categoria || l.oque || '')), JSON.stringify({ s: r.semTurno, l: r.linhas }));
conferir('fluxo explica o critério de dia', typeof r.criterioDia === 'string' && /5h/.test(r.criterioDia), r.criterioDia);
r = await pdv({ acao: 'dinheiro', ano: 2026, mes: 12, dia: '2026-12-17' }, 'dono1');
conferir('venda sem turno aparece em Dinheiro', r.grupos && r.grupos['2026-12-17'] && r.grupos['2026-12-17'].semTurno === 1 && r.grupos['2026-12-17'].total >= 4200, JSON.stringify(r.grupos && r.grupos['2026-12-17']));
// depois de adotada e selada, não duplica: passa a contar pelo fechamento
get('lojas/L1/pedidos/PSEM').turnoId = 'TSELAR';
r = await pdv({ acao: 'fluxoDia', dia: '2026-12-17' }, 'dono1');
conferir('adotada depois: some do "sem caixa" (não duplica)', r.semTurno && r.semTurno.pedidos === 0, JSON.stringify(r.semTurno));
get('lojas/L1/pedidos/PSEM').turnoId = null;

// 4) Madrugada entre telas: fechar o dia (vira às 5h) alerta a venda sem caixa da madrugada
r = await pdv({ acao: 'statusDia' }, 'dono1');
conferir('statusDia traz hoje e ontem do dia da loja (vira às 5h)', r.st === 200 && r.dia && r.ontem && r.diaAtual === r.dia, JSON.stringify({ dia: r.dia, ontem: r.ontem }));
const iniDiaLoja = Date.parse(r.dia + 'T08:00:00Z'); // 5h em São Paulo = 8h UTC
set('lojas/L1/pedidos/PMADRUGA', { turnoId: null, status: 'concluido', totalCentavos: 6600, formaPagamento: 'pix', pagamentoStatus: 'aprovado',
  criadoEm: new Date(iniDiaLoja + 21 * 3600000), entregueEm: new Date(iniDiaLoja + 21.5 * 3600000) }); // 2h30 da madrugada seguinte, ainda neste dia da loja
r = await pdv({ acao: 'statusDia' }, 'dono1');
conferir('fechar o dia alerta venda sem caixa da madrugada (antes das 5h)', (r.pendencias || []).some(p => p.tipo === 'semTurno') && r.totais.semTurnoCentavos >= 6600, JSON.stringify(r.pendencias));
const diaCalendarioMadruga = new Date(iniDiaLoja + 21.5 * 3600000 - 3 * 3600000).toISOString().slice(0, 10);
r = await pdv({ acao: 'fluxoDia', dia: diaCalendarioMadruga }, 'dono1');
conferir('a mesma venda cai no fluxo pelo dia de calendário da conclusão, rotulado', r.semTurno && r.semTurno.faturamentoCentavos >= 6600, JSON.stringify(r.semTurno));

// 5) Reaberto sem versão nova continua nos relatórios; saldoGaveta desconta estorno de caixa antigo
set('lojas/L1/fechamentos_caixa/FREABERTO', { status: 'reaberto', turnoId: 'TREABERTO', terminalId: 'CX02', abertoEmMs: +sp(18, 11), fechadoEmMs: +sp(18, 23),
  faturamentoCentavos: 8000, quantidade: 1, canais: { presencial: { dinheiro: 8000, pix: 0, cartao: 0, outros: 0 }, online: { pix: 0, cartao: 0 }, apps: {} }, diferencaCentavos: 0 });
r = await pdv({ acao: 'dinheiro', ano: 2026, mes: 12 }, 'dono1');
conferir('reabrir para recontar não some com a venda de Dinheiro', r.grupos && r.grupos['2026-12-18'] && r.grupos['2026-12-18'].total >= 8000, JSON.stringify(r.grupos && r.grupos['2026-12-18']));
set('lojas/L1/turnos/TAGORA', { status: 'aberto', terminalId: 'CX01', numeroTurno: 9, abertoEm: sp(19, 11), fundoTrocoCentavos: 10000, movimentos: [] });
set('lojas/L1/pedidos/PESTORNO', { turnoId: 'TANTIGO', estornoNoTurnoId: 'TAGORA', status: 'cancelado', estornado: true, totalCentavos: 2000, formaPagamento: 'dinheiro', pagamentoStatus: 'aprovado', criadoEm: sp(18, 12) });
r = await pdv({ acao: 'saldoGaveta', turnoId: 'TAGORA' }, 'dono1');
conferir('saldo em caixa desconta estorno de caixa antigo (100 - 20 = 80)', r.saldoCentavos === 8000, JSON.stringify(r));
conferir('saldoGaveta traz abertura do turno p/ Central rotular turno inteiro', r.abertoEmMs === +sp(19, 11), JSON.stringify(r));

console.log(`\n${ok} passaram, ${falhas} falharam`);
process.exit(falhas ? 1 : 0);
