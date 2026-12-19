// Teste da abertura do caixa com valor diferente do esperado (servidor). Firestore de mentira, em memória: nada sai deste computador.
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
const abrirComPin = async (corpo, tok = 'balc01') => {
  const a = await pdv({ acao: 'autorizarAbertura', terminalId: corpo.terminalId, informadoCentavos: corpo.fundoTrocoCentavos, pinCaixa: PIN_OP[tok], pinSupervisor: '4321' }, tok);
  return pdv({ ...corpo, acao: 'abrirTurno', autorizacaoId: a.autorizacaoId }, tok);
};
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const tem = (a, codigo, nivel) => (a.causas || []).some(c => c.codigo === codigo && (!nivel || c.nivel === nivel));
const H = 3600000;

// ----- Loja de teste -----
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', ativo: true, fundoTrocoPadraoCentavos: 10000, fusoHorario: 'America/Sao_Paulo' });
set('lojas/L1/publico/estado', { caixaAberto: false, ultimoNumeroTurno: 6 });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima' });
set('lojas/L1/equipe/balc02', { papel: 'balcao', nome: 'Caio' });
const sal = 'sal123';
set('lojas/L1/segredos/pinDono', { sal, hash: crypto.createHash('sha256').update(`${sal}:4321`).digest('hex') });
// 19/12: abrir turno pede o PIN do balcão (e o do supervisor se o valor não bater): autorizarAbertura antes do abrirTurno
set('lojas/L1/segredos/pinOp_balc01', { sal, hash: crypto.createHash('sha256').update(`${sal}:1212`).digest('hex') });
set('lojas/L1/segredos/pinOp_balc02', { sal, hash: crypto.createHash('sha256').update(`${sal}:2323`).digest('hex') });
const PIN_OP = { balc01: '1212', balc02: '2323' };
set('lojas/L1/terminais/CX1', { nome: 'Caixa 01 - Balcão', possuiGavetaDinheiro: true, principal: true });
set('lojas/L1/terminais/CX2', { nome: 'Caixa 02', possuiGavetaDinheiro: true, principal: false });
set('lojas/L1/terminais/CX3', { nome: 'Caixa 03 - Pix', possuiGavetaDinheiro: false, principal: false });
// Fechamento anterior do CX1: contou R$ 150, retirou R$ 50, deixou R$ 100; R$ 20 de troco com motoboy; bateu certinho
const fechouMs = Date.now() - 2 * H;
const fechamento = (extra = {}) => {
  set('lojas/L1/turnos/T0aaaaaa', { status: 'fechado', terminalId: 'CX1', numeroTurno: 6, chaveFechamento: 'T0aaaaaa_v1', abertoEm: new Date(fechouMs - 8 * H), operadorNome: 'Ana Souza' });
  set('lojas/L1/fechamentos_caixa/T0aaaaaa_v1', { turnoId: 'T0aaaaaa', terminalId: 'CX1', numeroTurno: 6, fechou: 'Ana Souza', fechadoEmMs: fechouMs, contadoCentavos: 15000, esperadoCentavos: 15000, diferencaCentavos: 0, retiradaCentavos: 5000, fundoMantidoCentavos: 10000, trocoTransitoCentavos: 2000, ...extra });
  set('lojas/L1/turnos/bastao_CX1', { bastao: true, fundoMantidoCentavos: 10000, turnoId: 'T0aaaaaa', snapshotId: 's1', emMs: fechouMs });
};
fechamento();

// 1) Mesmo valor: nada a explicar
let a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 10000 });
conferir('valor igual ao fechamento: sem diferença', a.st === 200 && a.origem === 'fechamento' && a.diferencaCentavos === 0 && a.esperadoCentavos === 10000, JSON.stringify(a));
// 2) A retirada ficou na gaveta
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 15000 });
conferir('sobra = retirada do fechamento: motivo provável "retirada ficou"', tem(a, 'retirada_ficou', 'provavel') && a.motivoSugerido === 'retirada_ficou' && !a.semMotivo, JSON.stringify(a.causas));
conferir('caminho: tirar a retirada e abrir com o esperado', a.caminhos.some(c => c.codigo === 'tirar_retirada' && /R\$\s?50,00/.test(c.texto)) && a.caminhos[0].codigo === 'recontar');
conferir('mostra quem fechou e o turno anterior', a.anterior && a.anterior.fechou === 'Ana Souza' && a.anterior.numeroTurno === 6 && a.anterior.retiradaCentavos === 5000);
conferir('balcão vê o campo do PIN do supervisor', a.pedePin === true && a.motivos && a.motivos.nao_sei);
// 3) Troco do motoboy voltou sem acerto
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 12000 });
conferir('sobra = troco com motoboy: motivo provável "troco do motoboy"', tem(a, 'troco_motoboy', 'provavel') && a.motivoSugerido === 'troco_motoboy' && a.caminhos.some(c => c.codigo === 'acerto_troco'), JSON.stringify(a.causas));
// 4) Falta sem nada registrado
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 8000 });
conferir('falta sem registro: diz que não deu para descobrir o motivo', a.semMotivo === true && a.diferencaCentavos === -2000 && !a.causas.some(c => c.nivel === 'provavel'), JSON.stringify(a));
conferir('falta: registra o troco que estava com motoboy como informação', tem(a, 'troco_motoboy_aberto', 'registrado'));
conferir('falta sem registro: motivo sugerido "não sei"', a.motivoSugerido === 'nao_sei');
// 5) Gaveta vazia
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 0 });
conferir('gaveta vazia: hipótese de dinheiro levado sem sangria', tem(a, 'gaveta_vazia', 'possivel') && a.semMotivo === true);
// 6) Digitou o fundo padrão (padrão R$ 100 = fechamento): mudar o padrão para R$ 80
set('lojas/L1', { ...get('lojas/L1'), fundoTrocoPadraoCentavos: 8000 });
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 8000 });
conferir('digitou o fundo padrão em vez do que ficou: provável', tem(a, 'fundo_padrao', 'provavel') && !a.semMotivo, JSON.stringify(a.causas));
set('lojas/L1', { ...get('lojas/L1'), fundoTrocoPadraoCentavos: 10000 });
// 7) O fechamento anterior faltou R$ 10, agora sobra R$ 10
fechamento({ diferencaCentavos: -1000, esperadoCentavos: 16000, justificativa: 'nao sei' });
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 11000 });
conferir('sobra = falta do fechamento anterior: contagem anterior errada (provável)', tem(a, 'contagem_anterior', 'provavel') && a.motivoSugerido === 'contagem', JSON.stringify(a.causas));
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 9000 });
conferir('fechamento anterior com diferença aparece como registrado', tem(a, 'fechamento_divergente', 'registrado') && /falta de R\$\s?10,00/.test(a.causas.find(c => c.codigo === 'fechamento_divergente').texto));
fechamento();
// 8) Turno aberto e fechado sem contagem depois do fechamento
set('lojas/L1/turnos/T1bbbbbb', { status: 'fechado', terminalId: 'CX1', numeroTurno: 7, abertoEm: new Date(fechouMs + H) });
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 9000 });
conferir('turno fechado sem contagem depois do fechamento: registrado', tem(a, 'turno_sem_contagem', 'registrado') && /turno #07/.test(a.causas.find(c => c.codigo === 'turno_sem_contagem').texto), JSON.stringify(a.causas));
DB.delete('lojas/L1/turnos/T1bbbbbb');
// 9) Caixa ficou fechado muito tempo
set('lojas/L1/turnos/bastao_CX1', { ...get('lojas/L1/turnos/bastao_CX1'), emMs: Date.now() - 30 * H });
set('lojas/L1/fechamentos_caixa/T0aaaaaa_v1', { ...get('lojas/L1/fechamentos_caixa/T0aaaaaa_v1'), fechadoEmMs: Date.now() - 30 * H });
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 9000 });
conferir('caixa fechado por 30 horas: avisa que o sistema não vê a gaveta fechada', tem(a, 'tempo_fechado', 'possivel') && /30 horas/.test(a.causas.find(c => c.codigo === 'tempo_fechado').texto));
fechamento();
// 10) Caixa sem fechamento: esperado = fundo padrão
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX2', informadoCentavos: 5000 });
conferir('caixa sem fechamento: compara com o fundo padrão', a.origem === 'padrao' && a.esperadoCentavos === 10000 && tem(a, 'sem_fechamento') && a.motivoSugerido === 'fundo_diferente' && a.semMotivo === false, JSON.stringify(a));
set('lojas/L1', { ...get('lojas/L1'), fundoTrocoPadraoCentavos: 0 });
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX2', informadoCentavos: 5000 });
conferir('sem fechamento e sem fundo padrão: nada a comparar', a.origem === null && !a.causas.length);
set('lojas/L1', { ...get('lojas/L1'), fundoTrocoPadraoCentavos: 10000 });
// 11) Caixa sem gaveta e caixa com turno já aberto
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX3', informadoCentavos: 5000 });
conferir('caixa sem gaveta: não confere', a.semGaveta === true && a.origem === null);
// 12) Painel (sem terminal) usa o bastão do painel ou do CX1 (o mais novo)
set('lojas/L1/turnos/bastao_painel', { bastao: true, fundoMantidoCentavos: 7000, turnoId: 'T0aaaaaa', emMs: fechouMs - H });
a = await pdv({ acao: 'conferirAbertura', informadoCentavos: 7000 }, 'dono1');
conferir('painel: vale o fechamento mais recente (CX1, R$ 100)', a.esperadoCentavos === 10000 && a.diferencaCentavos === -3000 && a.pedePin === false, JSON.stringify(a));
DB.delete('lojas/L1/turnos/bastao_painel');
conferir('valor inválido é recusado', (await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: -5 })).st === 400);
conferir('quem não é da equipe não consulta', (await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 5 }, 'estranho')).st === 403);

// ----- Abrir e registrar -----
let r = await abrirComPin({ terminalId: 'CX1', fundoTrocoCentavos: 8000 });
conferir('abre o turno com R$ 80', r.ok && r.turnoId, JSON.stringify(r));
const T = r.turnoId;
a = await pdv({ acao: 'conferirAbertura', terminalId: 'CX1', informadoCentavos: 8000 });
conferir('caixa já aberto: não pergunta de novo (continua o turno)', a.jaAberto === true);
r = await pdv({ acao: 'registrarAbertura', turnoId: T, motivo: 'retirada_sem_lancamento', obs: 'dono levou 20 para o banco', pin: '0000' }, 'balc02');
conferir('outro balcão não registra a diferença do turno de outra pessoa', r.st === 403);
r = await pdv({ acao: 'registrarAbertura', turnoId: T, motivo: 'retirada_sem_lancamento', obs: 'dono levou 20 para o banco', pin: '4321' });
let dv = get(`lojas/L1/turnos/${T}`).divergenciaPassagem;
conferir('registra com motivo, observação e conferência do supervisor (PIN certo)', r.ok && r.registrado && r.conferidoPorSupervisor && dv.motivo === 'retirada_sem_lancamento' && dv.obs === 'dono levou 20 para o banco' && dv.autorizadoPor === 'pin' && dv.esperadoCentavos === 10000 && dv.informadoCentavos === 8000 && dv.origem === 'fechamento' && dv.porNome === 'Bia Lima', JSON.stringify({ r, dv }));
conferir('o esperado vem do servidor, não do aparelho', dv.esperadoCentavos === 10000);
const logs = [...DB.keys()].filter(k => k.startsWith('lojas/L1/auditoria/')).map(k => get(k));
conferir('fica na auditoria (ABERTURA_DIVERGENTE)', logs.some(l => l.acao === 'ABERTURA_DIVERGENTE' && l.detalhes && l.detalhes.diferenca === -2000));
r = await pdv({ acao: 'registrarAbertura', turnoId: T, motivo: 'nao_sei' });
conferir('não registra duas vezes', r.st === 409);
// fechar este turno de mentira para os próximos testes
set(`lojas/L1/turnos/${T}`, { ...get(`lojas/L1/turnos/${T}`), status: 'fechado' });
set('lojas/L1/terminais/CX1', { ...get('lojas/L1/terminais/CX1'), turnoAtivoId: null });
set('lojas/L1/publico/estado', { ...get('lojas/L1/publico/estado'), caixaAberto: false, turnoId: null });
// PIN errado e motivo inválido
r = await abrirComPin({ terminalId: 'CX2', fundoTrocoCentavos: 3000 }, 'balc02');
const T2 = r.turnoId;
r = await pdv({ acao: 'registrarAbertura', turnoId: T2, motivo: 'inventado', pin: '1111' }, 'balc02');
dv = get(`lojas/L1/turnos/${T2}`).divergenciaPassagem;
conferir('PIN errado: registra mesmo assim, sem a conferência, e avisa', r.ok && r.pinErrado === true && dv && !dv.autorizadoPor && dv.pinErrado === true, JSON.stringify({ r, dv }));
conferir('motivo que não existe vira "não sei"', dv.motivo === 'nao_sei' && dv.origem === 'padrao' && dv.esperadoCentavos === 10000);
// Turno sem diferença: nada gravado
set('lojas/L1/terminais/CX2', { ...get('lojas/L1/terminais/CX2'), turnoAtivoId: null });
set('lojas/L1/turnos/bastao_CX2', { bastao: true, fundoMantidoCentavos: 3000, turnoId: T2, emMs: Date.now() - 1000 });
set(`lojas/L1/turnos/${T2}`, { ...get(`lojas/L1/turnos/${T2}`), status: 'fechado' });
r = await abrirComPin({ terminalId: 'CX2', fundoTrocoCentavos: 3000 }, 'balc02');
const T3 = r.turnoId;
r = await pdv({ acao: 'registrarAbertura', turnoId: T3, motivo: 'contagem' }, 'balc02');
conferir('abertura igual ao fechamento: não grava diferença', r.semDiferenca === true && !get(`lojas/L1/turnos/${T3}`).divergenciaPassagem);
// Dono registra sem PIN (conta como conferido pelo dono)
set('lojas/L1/turnos/T9cccccc', { status: 'aberto', abertoPor: 'dono1', fundoTrocoCentavos: 12500, numeroTurno: 9, abertoEm: new Date() });
set('lojas/L1/turnos/bastao_painel', { bastao: true, fundoMantidoCentavos: 10000, turnoId: 'T0aaaaaa', emMs: Date.now() - 1000 });
r = await pdv({ acao: 'registrarAbertura', turnoId: 'T9cccccc', motivo: 'colocado_sem_lancamento' }, 'dono1');
dv = get('lojas/L1/turnos/T9cccccc').divergenciaPassagem;
conferir('dono registra pelo painel (sem terminal), sem PIN', r.ok && dv.autorizadoPor === 'dono' && dv.esperadoCentavos === 10000 && dv.informadoCentavos === 12500, JSON.stringify({ r, dv }));

// ----- Exceções -----
r = await pdv({ acao: 'excecoes', deMs: Date.now() - 86400000, ateMs: Date.now() + 1000 }, 'dono1');
const ex = r.aberturasDivergentes || [];
conferir('Exceções listam as aberturas com diferença', r.st === 200 && ex.length === 3, JSON.stringify(ex));
const e1 = ex.find(x => x.turnoId === T), e2 = ex.find(x => x.turnoId === T2);
conferir('Exceções: motivo, observação e supervisor', e1 && e1.motivo === 'Dinheiro tirado da gaveta sem lançar' && e1.obs && e1.comPin && e1.diferencaCentavos === -2000 && !e1.semMotivo, JSON.stringify(e1));
conferir('Exceções: "não sei" fica marcado como sem motivo (em destaque)', e2 && e2.semMotivo === true && e2.origem === 'padrao');
conferir('balcão não vê as Exceções', (await pdv({ acao: 'excecoes' }, 'balc01')).st === 403);

console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
