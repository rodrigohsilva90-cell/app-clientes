// Teste do PIN no fechamento do turno (servidor). Firestore de mentira, em memória: nada sai deste computador.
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

// 1) Gaveta bateu
let t = novoTurno();
let r = await selar(t, 10000);
conferir('bateu, sem PIN: recusa e pede o PIN de quem fecha', r.st === 403 && r.codigo === 'pinCaixa' && !fechado(t) && !fech(t), JSON.stringify(r));
r = await selar(t, 10000, { pinCaixa: '9999' });
conferir('bateu, PIN errado: recusa', r.st === 403 && r.codigo === 'pinCaixa' && /errado/.test(r.erro) && !fechado(t), JSON.stringify(r));
r = await selar(t, 10000, { pinCaixa: '2222' });
conferir('bateu, PIN de OUTRA pessoa (Caio) no login da Bia: recusa', r.st === 403 && r.codigo === 'pinCaixa' && !fechado(t), JSON.stringify(r));
r = await selar(t, 10000, { pinCaixa: '1111' });
conferir('bateu, PIN da própria Bia: fecha sem o supervisor', r.st === 200 && fechado(t) && fech(t) && fech(t).pinCaixa === 'operador' && fech(t).naoBateu === false && !fech(t).diferencaAutorizadaPor && fech(t).fechadoPor === 'balc01', JSON.stringify([r, fech(t)]));
conferir('turno guarda o PIN do fechamento', get(`lojas/L1/turnos/${t}`).pinCaixa === 'operador');
r = await selar(t, 10000, { pinCaixa: '1111' });
conferir('mandar de novo (internet caiu) não cria outro fechamento', r.st === 200 && r.repetido === true, JSON.stringify(r));
zerarErros();

// 2) Gaveta não bateu (faltou R$ 10,00)
t = novoTurno();
r = await selar(t, 9000, { pinCaixa: '1111' });
conferir('não bateu, só o PIN da Bia: pede o PIN do supervisor', r.st === 403 && r.codigo === 'precisaSupervisor' && !fechado(t) && !fech(t), JSON.stringify(r));
r = await selar(t, 9000, { pinCaixa: '1111', pinSupervisor: '0000' });
conferir('não bateu, PIN do supervisor errado: recusa', r.st === 403 && r.codigo === 'precisaSupervisor' && /errado/.test(r.erro) && !fechado(t), JSON.stringify(r));
r = await selar(t, 9000, { pinSupervisor: '4321' });
conferir('não bateu, só o PIN do supervisor (sem o da Bia): recusa', r.st === 403 && r.codigo === 'pinCaixa' && !fechado(t), JSON.stringify(r));
r = await selar(t, 9000, { pinCaixa: '9999', pinSupervisor: '4321' });
conferir('não bateu, supervisor certo e PIN da Bia errado: recusa', r.st === 403 && r.codigo === 'pinCaixa' && !fechado(t), JSON.stringify(r));
r = await selar(t, 9000, { pinCaixa: '1111', pinSupervisor: '4321' });
conferir('não bateu, os dois PINs certos: fecha e registra o supervisor', r.st === 200 && fechado(t) && fech(t).naoBateu === true && fech(t).diferencaAutorizadaPor === 'pin' && fech(t).pinCaixa === 'operador', JSON.stringify([r, fech(t)]));
const logs = [...DB.entries()].filter(([k, d]) => k.startsWith('lojas/L1/auditoria/') && d.fields.acao === 'FECHAMENTO_TURNO' && d.fields.turnoId === t).map(([, d]) => d.fields);
conferir('auditoria: fechamento com o PIN de quem fechou e o supervisor', logs.length === 1 && logs[0].autorizadoPorSupervisor === 'PIN do supervisor' && logs[0].detalhes.pinCaixa === 'operador' && logs[0].detalhes.naoBateu === true, JSON.stringify(logs));
zerarErros();

// 3) O app diz que bateu, mas pela conta do servidor não bateu (ex.: aparelho com valor mexido)
t = novoTurno();
r = await selar(t, 9000, { pinCaixa: '1111' }, 'balc01', 9000);
conferir('app diz que bateu e o servidor não: pede o supervisor', r.st === 403 && r.codigo === 'precisaSupervisor' && !fechado(t), JSON.stringify(r));
r = await selar(t, 9000, { pinCaixa: '1111', pinSupervisor: '4321' }, 'balc01', 9000);
conferir('com o supervisor: fecha e o fechamento sai como "não bateu"', r.st === 200 && fech(t).naoBateu === true, JSON.stringify(fech(t)));
// sobra também conta como não bateu
t = novoTurno();
r = await selar(t, 10500, { pinCaixa: '1111' });
conferir('sobrou dinheiro: também pede o supervisor', r.st === 403 && r.codigo === 'precisaSupervisor', JSON.stringify(r));
zerarErros();

// 4) Dono logado não precisa de PIN nenhum
t = novoTurno();
r = await selar(t, 9000, {}, 'dono1');
conferir('dono fecha com diferença sem PIN', r.st === 200 && fech(t).pinCaixa === 'dono' && fech(t).diferencaAutorizadaPor === 'dono', JSON.stringify([r, fech(t)]));

// 5) Operador diferente fecha o turno da Bia
t = novoTurno('balc01');
r = await selar(t, 10000, { pinCaixa: '1111' }, 'balc02');
conferir('Caio logado tentando o PIN da Bia: recusa (cada um só usa o próprio)', r.st === 403 && r.codigo === 'pinCaixa' && !fechado(t), JSON.stringify(r));
r = await selar(t, 10000, { pinCaixa: '2222' }, 'balc02');
conferir('Caio fecha o turno da Bia com o PIN dele: fica no nome do Caio', r.st === 200 && fech(t).fechadoPor === 'balc02' && fech(t).fechadoPorNome === 'Caio' && fech(t).pinCaixa === 'operador', JSON.stringify(fech(t)));
zerarErros();

// 6) Gerente: PIN próprio; com diferença, ainda o PIN do supervisor
t = novoTurno('ger01');
r = await selar(t, 9000, { pinCaixa: '4444' }, 'ger01');
conferir('gerente com diferença: também pede o supervisor', r.st === 403 && r.codigo === 'precisaSupervisor', JSON.stringify(r));
t = novoTurno('ger01');
r = await selar(t, 10000, { pinCaixa: '4444' }, 'ger01');
conferir('gerente, gaveta bateu: fecha com o PIN dele', r.st === 200 && fechado(t), JSON.stringify(r));

// 7) Quem ainda não tem PIN
t = novoTurno('balc03');
r = await selar(t, 10000, { pinCaixa: '3333' }, 'balc03');
conferir('sem PIN cadastrado: avisa para criar (409)', r.st === 409 && r.codigo === 'semPinCaixa' && !fechado(t), JSON.stringify(r));
r = await pdv({ acao: 'pinOperador', modo: 'definir', pin: '3333' }, 'balc03');
conferir('cria o PIN (uma vez só)', r.st === 200, JSON.stringify(r));
r = await selar(t, 10000, { pinCaixa: '3333' }, 'balc03');
conferir('depois de criar: fecha com o PIN novo', r.st === 200 && fechado(t), JSON.stringify(r));
r = await pdv({ acao: 'pinOperador', modo: 'definir', pin: '5555' }, 'balc03');
conferir('não dá para trocar o PIN sozinho depois (só o dono)', r.st === 409, JSON.stringify(r));

// 8) Chutar o PIN: trava depois de 8 erros em 10 minutos
t = novoTurno('ger01');
for (let i = 0; i < 8; i++) await selar(t, 10000, { pinCaixa: String(5000 + i) }, 'ger01');
r = await selar(t, 10000, { pinCaixa: '4444' }, 'ger01');
conferir('8 PINs errados: trava por 10 minutos, mesmo com o PIN certo', r.st === 429 && !fechado(t), JSON.stringify(r));
const pinLogs = [...DB.entries()].filter(([k, d]) => k.startsWith('lojas/L1/auditoria/') && d.fields.acao === 'PIN' && d.fields.turnoId === t && d.fields.detalhes && d.fields.detalhes.autorizado === false).length;
conferir('cada PIN errado fica na auditoria (vai para as Exceções)', pinLogs === 8, String(pinLogs));

zerarErros();
// 9) Contagem cega blindada: vale a primeira contagem confirmada
t = novoTurno();
r = await contar(t, 9000);
conferir('registra a contagem confirmada (primeira)', r.st === 200 && r.primeira === true && get(`lojas/L1/turnos/${t}`).contagensFechamento.length === 1, JSON.stringify(r));
r = await contar(t, 10000);
conferir('contou de novo com outro valor: fica registrado também', r.st === 200 && r.primeira === false && get(`lojas/L1/turnos/${t}`).contagensFechamento.length === 2);
const refeita = [...DB.entries()].filter(([k, d]) => k.startsWith('lojas/L1/auditoria/') && d.fields.acao === 'CONTAGEM_REFEITA' && d.fields.turnoId === t).map(([, d]) => d.fields);
conferir('auditoria: "contagem refeita" com a primeira e a nova', refeita.length === 1 && refeita[0].detalhes.primeira === 9000 && refeita[0].detalhes.nova === 10000, JSON.stringify(refeita));
contados.add(t);
r = await selar(t, 10000, { pinCaixa: '1111' });
conferir('fechar com o valor "acertado" (≠ 1ª contagem): pede o supervisor mesmo batendo', r.st === 403 && r.codigo === 'precisaSupervisor' && /primeira contagem/.test(r.erro) && /90,00/.test(r.erro) && !fechado(t), JSON.stringify(r));
r = await selar(t, 10000, { pinCaixa: '1111', pinSupervisor: '4321' });
const fc = fech(t);
conferir('com o supervisor: fecha e marca a contagem trocada', r.st === 200 && fc.contagemMudou && fc.contagemMudou.primeiraCentavos === 9000 && fc.contagemMudou.finalCentavos === 10000 && fc.naoBateu === true && fc.diferencaAutorizadaPor === 'pin', JSON.stringify(fc));
conferir('o fechamento fica divergente (aparece nas Exceções)', fc.divergente === true && fc.conferenciaServidor.diferencas.some(d => d.campo === 'contagemMudou'), JSON.stringify(fc.conferenciaServidor));
r = await contar(t, 10000);
conferir('turno fechado: não aceita mais contagem', r.st === 409, JSON.stringify(r));
t = novoTurno();
r = await selar(t, 10000, { pinCaixa: '1111' }, 'balc01', 10000, { semContagem: true });
conferir('fechar sem contagem registrada (app antigo ou mexido): pede o supervisor', r.st === 403 && r.codigo === 'precisaSupervisor' && /não foi registrada/.test(r.erro), JSON.stringify(r));
t = novoTurno();
await contar(t, 10000); await contar(t, 10000); contados.add(t);
r = await selar(t, 10000, { pinCaixa: '1111' });
conferir('contou duas vezes o mesmo valor e bateu: fecha só com o PIN da Bia', r.st === 200 && !fech(t).contagemMudou && fech(t).naoBateu === false, JSON.stringify(r));
r = await contar('naoexiste1', 100);
conferir('contagem de turno que não existe: recusa', r.st === 409, JSON.stringify(r));

// 10) Abertura: PIN do balcão sempre; valor diferente do esperado = PIN do supervisor obrigatório
set('lojas/L1/equipe/balc04', { papel: 'balcao', nome: 'Edu' });
set('lojas/L1/segredos/pinOp_balc04', { sal: 's5', hash: hash('s5', '5555') });
set('lojas/L1/terminais/CX2', { nome: 'Caixa 02', possuiGavetaDinheiro: true, principal: false });
const fechouCx2 = Date.now() - 2 * H;
set('lojas/L1/turnos/T9cx2aaaa', { status: 'fechado', terminalId: 'CX2', numeroTurno: 3, chaveFechamento: 'T9cx2aaaa_v1', abertoEm: new Date(fechouCx2 - 6 * H), operadorNome: 'Ana' });
set('lojas/L1/fechamentos_caixa/T9cx2aaaa_v1', { turnoId: 'T9cx2aaaa', terminalId: 'CX2', numeroTurno: 3, fechou: 'Ana', fechadoEmMs: fechouCx2, contadoCentavos: 10000, esperadoCentavos: 10000, diferencaCentavos: 0, retiradaCentavos: 0, fundoMantidoCentavos: 10000 });
set('lojas/L1/turnos/bastao_CX2', { bastao: true, fundoMantidoCentavos: 10000, turnoId: 'T9cx2aaaa', snapshotId: 's9', emMs: fechouCx2 });
const autAb = (corpo, tok = 'balc04') => pdv({ acao: 'autorizarAbertura', terminalId: 'CX2', ...corpo }, tok);
const abrirPdv = (corpo, tok = 'balc04') => pdv({ acao: 'abrirTurno', terminalId: 'CX2', ...corpo }, tok);
r = await autAb({ informadoCentavos: 10000 });
conferir('abrir sem o PIN do balcão: recusa', r.st === 403 && r.codigo === 'pinCaixa', JSON.stringify(r));
r = await autAb({ informadoCentavos: 10000, pinCaixa: '1111' });
conferir('abrir com o PIN de outra pessoa: recusa', r.st === 403 && r.codigo === 'pinCaixa', JSON.stringify(r));
r = await abrirPdv({ fundoTrocoCentavos: 10000 });
conferir('abrir turno no PDV sem a confirmação do PIN: recusa', r.st === 403 && r.codigo === 'precisaPinAbertura', JSON.stringify(r));
r = await autAb({ informadoCentavos: 12000, pinCaixa: '5555' });
conferir('valor diferente do esperado só com o PIN do balcão: pede o supervisor', r.st === 403 && r.codigo === 'precisaSupervisor' && /100,00/.test(r.erro), JSON.stringify(r));
r = await autAb({ informadoCentavos: 12000, pinCaixa: '5555', pinSupervisor: '0000' });
conferir('valor diferente, supervisor errado: recusa', r.st === 403 && r.codigo === 'precisaSupervisor' && /errado/.test(r.erro), JSON.stringify(r));
r = await autAb({ informadoCentavos: 12000, pinCaixa: '5555', pinSupervisor: '4321' });
const autDif = r.autorizacaoId;
conferir('valor diferente com os dois PINs: autoriza', r.st === 200 && r.divergente === true && r.supervisor === 'pin' && /^[a-f0-9]{24}$/.test(autDif || ''), JSON.stringify(r));
r = await abrirPdv({ fundoTrocoCentavos: 10000, autorizacaoId: autDif });
conferir('a autorização vale só para o valor conferido (12000 ≠ 10000): recusa', r.st === 403 && r.codigo === 'precisaPinAbertura', JSON.stringify(r));
r = await abrirPdv({ fundoTrocoCentavos: 12000, autorizacaoId: autDif }, 'balc02');
conferir('outra pessoa não usa a autorização do Edu', r.st === 403 && r.codigo === 'precisaPinAbertura', JSON.stringify(r));
r = await abrirPdv({ fundoTrocoCentavos: 12000, autorizacaoId: autDif });
const turnoAb = r.turnoId;
conferir('abre o turno com a autorização', r.st === 200 && turnoAb && get(`lojas/L1/turnos/${turnoAb}`).aberturaPin === 'operador' && get(`lojas/L1/turnos/${turnoAb}`).aberturaSupervisor === 'pin', JSON.stringify([r, turnoAb && get(`lojas/L1/turnos/${turnoAb}`)]));
r = await pdv({ acao: 'registrarAbertura', turnoId: turnoAb, motivo: 'nao_sei', obs: '', autorizacaoId: autDif }, 'balc04');
const dv = get(`lojas/L1/turnos/${turnoAb}`).divergenciaPassagem;
conferir('a diferença fica registrada como conferida pelo supervisor', r.st === 200 && r.conferidoPorSupervisor === true && dv && dv.autorizadoPor === 'pin' && dv.esperadoCentavos === 10000 && dv.informadoCentavos === 12000, JSON.stringify([r, dv]));
// a mesma autorização não abre outro turno
set('lojas/L1/terminais/CX3', { nome: 'Caixa 03', possuiGavetaDinheiro: true, principal: false });
r = await pdv({ acao: 'abrirTurno', terminalId: 'CX3', fundoTrocoCentavos: 12000, autorizacaoId: autDif }, 'balc04');
conferir('autorização já usada não abre outro turno', r.st === 403 || r.st === 409, JSON.stringify(r));
// valor igual: só o PIN do balcão
set('lojas/L1/equipe/balc05', { papel: 'balcao', nome: 'Fê' });
set('lojas/L1/segredos/pinOp_balc05', { sal: 's6', hash: hash('s6', '6666') });
set('lojas/L1/terminais/CX4', { nome: 'Caixa 04', possuiGavetaDinheiro: true, principal: false });
set('lojas/L1/turnos/bastao_CX4', { bastao: true, fundoMantidoCentavos: 5000, turnoId: 'T9cx2aaaa', snapshotId: 's9', emMs: fechouCx2 });
r = await pdv({ acao: 'autorizarAbertura', terminalId: 'CX4', informadoCentavos: 5000, pinCaixa: '6666' }, 'balc05');
conferir('valor igual ao esperado: só o PIN do balcão', r.st === 200 && r.divergente === false && r.autorizacaoId, JSON.stringify(r));
r = await pdv({ acao: 'abrirTurno', terminalId: 'CX4', fundoTrocoCentavos: 5000, autorizacaoId: r.autorizacaoId }, 'balc05');
conferir('abre e fica sem supervisor', r.st === 200 && get(`lojas/L1/turnos/${r.turnoId}`).aberturaSupervisor === null, JSON.stringify(r));
// dono: nada de PIN
set('lojas/L1/terminais/CX5', { nome: 'Caixa 05', possuiGavetaDinheiro: true, principal: false });
r = await pdv({ acao: 'autorizarAbertura', terminalId: 'CX5', informadoCentavos: 777 }, 'dono1');
conferir('dono: autorizarAbertura nem pede PIN', r.st === 200 && r.dono === true, JSON.stringify(r));
r = await pdv({ acao: 'abrirTurno', terminalId: 'CX5', fundoTrocoCentavos: 777 }, 'dono1');
conferir('dono abre turno sem PIN', r.st === 200 && get(`lojas/L1/turnos/${r.turnoId}`).aberturaPin === 'dono', JSON.stringify(r));

console.log(`\n${ok} de ${ok + falhas} passaram.`);
process.exit(falhas ? 1 : 0);
