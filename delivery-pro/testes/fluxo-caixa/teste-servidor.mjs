// Teste do 📈 Fluxo de caixa do dia (servidor, /api/pdv acao fluxoDia). Firestore de mentira, em memória.
// Rodar (nesta pasta): node montar-worker.mjs ../../worker/index.js /tmp/wf.mjs && node teste-servidor.mjs /tmp/wf.mjs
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

// ----- Loja, equipe e um dia de movimento (18/12/2026, horário de São Paulo = UTC−3) -----
const sp = (h, m = 0, d = 18) => new Date(Date.UTC(2026, 11, d, h + 3, m));
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo' });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima' });
set('lojas/L1/equipe/ger01', { papel: 'balcao', nome: 'Gil', gerente: true });
set('lojas/L1/turnos/T1', { status: 'fechado', terminalId: 'CX01', numeroTurno: 4, abertoEm: sp(11), movimentos: [
  { tipo: 'despesa', valorCentavos: 12000, descricao: 'Botijão de gás', origem: 'gaveta', em: sp(12) },
  { tipo: 'despesa', valorCentavos: 5000, descricao: 'Gelo (Pix da loja)', origem: 'conta_pix', em: sp(12, 30) },
  { tipo: 'sangria', valorCentavos: 20000, descricao: 'Levado ao cofre', em: sp(14) },
  { tipo: 'suprimento', valorCentavos: 5000, descricao: 'Troco trazido pelo dono', em: sp(11, 5) },
  { tipo: 'troco_motoboy', valorCentavos: 3000, descricao: 'Troco Rui', status: 'em_transito', motoboyNome: 'Rui', em: sp(18) },
  { tipo: 'pagamento_equipe', valorCentavos: 8000, descricao: 'Garçom Ana (10%)', tipoPessoa: 'garcom', em: sp(22) },
  { tipo: 'entrada_motoboy', valorCentavos: 15000, descricao: 'Acerto Téo: dinheiro dos clientes', motoboyNome: 'Téo', acertoId: 'a1', em: sp(22, 10) },
  { tipo: 'pagamento_equipe', valorCentavos: 4500, descricao: 'Pagamento motoboy Téo', tipoPessoa: 'motoboy', motoboyNome: 'Téo', acertoId: 'a1', em: sp(22, 10) }
] });
set('lojas/L1/turnos/T2', { status: 'aberto', terminalId: 'CX02', numeroTurno: 2, abertoEm: sp(17), movimentos: [
  { tipo: 'despesa', valorCentavos: 12000, descricao: 'Embalagens', origem: 'gaveta', em: sp(19) }] });
set('lojas/L1/turnos/Tontem', { status: 'fechado', terminalId: 'CX01', abertoEm: sp(11, 0, 17), movimentos: [{ tipo: 'despesa', valorCentavos: 99999, descricao: 'de ontem', em: sp(12, 0, 17) }] });
set('lojas/L1/fechamentos_caixa/F1', { status: 'selado', turnoId: 'T1', terminalId: 'CX01', numeroTurno: 4, abertoEmMs: +sp(11), fechadoEmMs: +sp(23), fechadoPorNome: 'Bia Lima',
  canais: { presencial: { pix: 10000, cartao: 20000, dinheiro: 30000, outros: 0 }, online: { pix: 5000, cartao: 0 }, apps: { iFood: 7000 } },
  diferencaCentavos: -1500, justificativa: 'Troco errado para cliente', supervisorGerenteNome: 'Gil' });
set('lojas/L1/fechamentos_caixa/F1velho', { status: 'reaberto', turnoId: 'T1', abertoEmMs: +sp(11), fechadoEmMs: +sp(22), canais: { presencial: { dinheiro: 999999 } }, diferencaCentavos: 5000 });
set('lojas/L1/fechamentos_caixa/F3', { status: 'selado', turnoId: 'T3', terminalId: 'CX03', abertoEmMs: +sp(23, 30), fechadoEmMs: +sp(2, 0, 19), canais: { presencial: { dinheiro: 1000 } }, diferencaCentavos: 300, dentroTolerancia: { toleranciaCentavos: 500 } });
set('lojas/L1/equipePagamentos/P1', { pessoaId: 'g1', nome: 'Ana Garçom', tipo: 'garcom', valorCentavos: 6000, pagoComo: 'pix', em: sp(21), turnoId: null });
set('lojas/L1/equipePagamentos/P2', { pessoaId: 'm1', nome: 'Rui', tipo: 'motoboy', valorCentavos: 4000, pagoComo: 'pix', em: sp(21, 30), turnoId: null });
set('lojas/L1/equipePagamentos/P3', { pessoaId: 'm2', nome: 'Téo', tipo: 'motoboy', valorCentavos: 4500, pagoComo: 'dinheiro', em: sp(22, 10), turnoId: 'T1', acertoId: 'a1' });
set('lojas/L1/contas_pagar/C1', { descricao: 'Aluguel de dezembro', categoria: 'Aluguel', valorCentavos: 8000, status: 'paga', pagaEm: '2026-12-18', pagoDe: 'banco', formaPagamento: 'Boleto' });
set('lojas/L1/contas_pagar/C2', { descricao: 'Queijo', categoria: 'Fornecedor / ingredientes', valorCentavos: 7700, status: 'paga', pagaEm: '2026-12-18', pagoDe: 'gaveta' });
set('lojas/L1/contas_pagar/C3', { descricao: 'Luz', valorCentavos: 9000, status: 'aberta', vencimento: '2026-12-18' });
const antes = JSON.stringify([...DB.entries()]);
const dia = '2026-12-18';

let r = await pdv({ acao: 'fluxoDia', dia }, 'balc01');
conferir('caixa comum não vê o fluxo (403)', r.st === 403, JSON.stringify(r));

r = await pdv({ acao: 'fluxoDia', dia }, 'ger01');
conferir('gerente vê o fluxo do dia', r.st === 200 && r.dia === dia && Array.isArray(r.linhas), JSON.stringify(r).slice(0, 300));
const L = (x, f) => (x.linhas || []).filter(f);
conferir('vendas por meio: Pix 150, cartão 200, dinheiro 300 + 10, iFood 70 (entradas R$ 730)', r.totais.entradas === 73000 && r.totais.porMeio.pix.entradas === 15000 && r.totais.porMeio.cartao.entradas === 20000 && r.totais.porMeio.dinheiro.entradas === 31000 && r.totais.porMeio.app.entradas === 7000, JSON.stringify(r.totais));
conferir('fechamento reaberto não conta', !L(r, l => l.valorCentavos === 999999 || l.origemId === 'F1velho').length);
conferir('v295: caixa que abriu às 23h30: vendas no dia da abertura, sobra só no dia do fechamento (não dobra)', L(r, l => /Caixa 3/.test(l.caixa || '')).length === 1);
conferir('turno de outro dia não entra', !L(r, l => l.valorCentavos === 99999).length);
conferir('v295: falta no dia; sobra do caixa que fechou de madrugada fica no dia do fechamento', r.totais.sobras === 0 && r.totais.faltas === 1500, JSON.stringify(r.totais));
const falta = L(r, l => l.categoria === 'Falta no caixa')[0];
conferir('falta mostra o motivo e quem autorizou', falta && falta.motivo === 'Troco errado para cliente' && falta.autorizou === 'PIN do gerente Gil' && falta.meio === 'dinheiro', JSON.stringify(falta));
conferir('v295: sobra dentro da tolerância não aparece no dia da abertura', L(r, l => l.categoria === 'Sobra no caixa').length === 0);
conferir('despesa da gaveta é dinheiro; despesa pela conta é Pix', L(r, l => l.oque === 'Botijão de gás' && l.meio === 'dinheiro' && l.tipo === 'saida').length === 1 && L(r, l => /Gelo/.test(l.oque) && l.meio === 'pix').length === 1);
conferir('sangria, suprimento, troco e dinheiro do motoboy são movimento interno (não contam como saída)', ['Sangria (gaveta → cofre)', 'Suprimento (reforço de troco)', 'Troco ao motoboy', 'Dinheiro das entregas (motoboy)'].every(c => L(r, l => l.categoria === c && l.tipo === 'interno').length === 1));
conferir('troco ainda na rua aparece como "na rua"', L(r, l => l.categoria === 'Troco ao motoboy' && l.situacao === 'na rua').length === 1);
conferir('gerente vê o pagamento dos motoboys (dinheiro do acerto e Pix)', L(r, l => l.categoria === 'Pagamento do motoboy').length === 2 && L(r, l => l.categoria === 'Pagamento do motoboy' && l.meio === 'pix' && l.valorCentavos === 4000).length === 1);
conferir('pagamento em dinheiro do acerto não aparece duas vezes (lançamento da gaveta + equipePagamentos)', L(r, l => l.valorCentavos === 4500).length === 1);
conferir('gerente NÃO vê pagamento da equipe nem contas pagas (escolha do dono)', !L(r, l => l.categoria === 'Pagamento da equipe' || l.origemTipo === 'conta').length && r.soDonoOcultos === 2, JSON.stringify({ o: r.soDonoOcultos }));
conferir('saídas do gerente: despesas R$ 290 + motoboys R$ 85 = R$ 375', r.totais.saidas === 37500, String(r.totais.saidas));
conferir('caixas: 2 fechados e 1 aberto (vendas do aberto entram quando fechar)', r.caixasFechados === 2 && r.caixasAbertos === 1, JSON.stringify({ f: r.caixasFechados, a: r.caixasAbertos }));
conferir('cada linha diz entrada/saída, categoria, o que foi e o meio', (r.linhas || []).every(l => ['entrada', 'saida', 'interno', 'ajuste'].includes(l.tipo) && l.categoria && l.oque && ['pix', 'cartao', 'dinheiro', 'app', 'banco', 'outro'].includes(l.meio) && l.valorCentavos > 0));
conferir('linhas em ordem de horário', (r.linhas || []).every((l, i, a) => !i || (a[i - 1].emMs || 0) <= (l.emMs || 0)));

r = await pdv({ acao: 'fluxoDia', dia }, 'dono1');
conferir('dono vê o pagamento da equipe (gaveta e Pix)', L(r, l => l.categoria === 'Pagamento da equipe').length === 2 && r.soDonoOcultos === 0);
conferir('dono vê a conta paga pelo banco e não a da gaveta (essa já é despesa do caixa)', L(r, l => l.origemTipo === 'conta').length === 1 && L(r, l => l.origemTipo === 'conta')[0].categoria === 'Aluguel' && !L(r, l => /Queijo/.test(l.oque)).length);
conferir('conta em aberto não entra', !L(r, l => /Luz/.test(l.oque)).length);
conferir('saídas do dono: R$ 375 + equipe R$ 140 + aluguel R$ 80 = R$ 595', r.totais.saidas === 59500, String(r.totais.saidas));
conferir('saldo do dia = entradas − saídas + sobras − faltas', r.totais.saldo === 73000 - 59500 - 1500, String(r.totais.saldo));
const dobro = L(r, l => l.possivelDobro);
conferir('aviso de possível lançamento em dobro: aluguel R$ 80 e pagamento da equipe R$ 80', dobro.length === 2 && dobro.some(l => l.origemTipo === 'conta') && dobro.some(l => l.categoria === 'Pagamento da equipe') && r.possiveisDobros === 2, JSON.stringify(dobro.map(l => l.oque)));
conferir('duas despesas de R$ 120 no caixa (gás e embalagens) não viram aviso', !L(r, l => l.categoria === 'Despesa do caixa' && l.possivelDobro).length);
conferir('o fluxo só lê: nada gravado, mudado ou apagado', JSON.stringify([...DB.entries()]) === antes);

r = await pdv({ acao: 'fluxoDia', dia: '2026-12-19' }, 'dono1');
conferir('v295: sobra aparece uma vez, no dia do fechamento, marcada dentro da tolerância', r.st === 200 && r.linhas.length === 1 && r.linhas[0].categoria === 'Sobra no caixa' && r.linhas[0].dentroTolerancia, JSON.stringify(r).slice(0, 200));
r = await pdv({ acao: 'fluxoDia', dia: '2099-01-01' }, 'dono1');
conferir('dia no futuro distante é recusado', r.st === 400, JSON.stringify(r));
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'essencial', ativo: true, fusoHorario: 'America/Sao_Paulo' });
r = await pdv({ acao: 'fluxoDia', dia }, 'dono1');
conferir('sem o plano Pro: pede o Pro (403)', r.st === 403, JSON.stringify(r));

console.log(`\n${ok} passaram, ${falhas} falharam`);
if (falhas) process.exit(1);
