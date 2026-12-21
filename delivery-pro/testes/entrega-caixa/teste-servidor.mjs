// Teste: motoboy encerra, diz quanto entrega (dinheiro + comprovantes) e o caixa escolhido confere; voltar ao trabalho; histórico com PIN (20/12/2026).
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
const pdv = async (corpo, tok = 'balc01') => { const r = await W.pdvApi(new Request('https://x/api/pdv', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r.status, ...(await r.json()) }; };
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const hash = (sal, pin) => crypto.createHash('sha256').update(`${sal}:${pin}`).digest('hex');
const mb = async (corpo, tok = 'moto01') => { const r = await W.turnoMotoboy(new Request('https://x/api/motoboy/turno', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r.status, ...(await r.json()) }; };
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo', repasse: { tipo: 'fixo', porEntregaCentavos: 600 } });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Clea Souza' });
set('lojas/L1/equipe/balc02', { papel: 'balcao', nome: 'Maria Silva' });
set('lojas/L1/segredos/pinDono', { sal: 'sd', hash: hash('sd', '4321') });
set('lojas/L1/entregadores/moto01', { nome: 'Rodrigo Moto' });
set('lojas/L1/terminais/CX1', { nome: 'CX1', possuiGavetaDinheiro: true, principal: true });
set('lojas/L1/terminais/CX2', { nome: 'CX2', possuiGavetaDinheiro: true });
const agora = new Date().toISOString();
set('lojas/L1/turnos/T1aaaaaa', { status: 'aberto', terminalId: 'CX1', operadorId: 'balc02', operadorNome: 'Maria Silva', numeroTurno: 3, movimentos: [], abertoEm: agora, fundoTrocoCentavos: 10000 });
set('lojas/L1/turnos/T2bbbbbb', { status: 'aberto', terminalId: 'CX2', operadorId: 'balc01', operadorNome: 'Clea Souza', numeroTurno: 1, movimentos: [], abertoEm: agora, fundoTrocoCentavos: 5000 });
set('lojas/L1/publico/estado', { caixaAberto: true, turnoId: 'T1aaaaaa' });
let nped = 0;
const pedido = (extra = {}) => { const id = 'ped' + String(++nped).padStart(4, '0'); set(`lojas/L1/pedidos/${id}`, { numeroPedido: nped, status: 'concluido', tipoEntrega: 'entrega', formaPagamento: 'dinheiro', totalCentavos: 10000, freteCentavos: 700, motoboyId: 'moto01', turnoId: 'T1aaaaaa', criadoEm: agora, entregueEm: agora, enderecoPartes: { bairro: 'Centro' }, ...extra }); return id; };
const movs = (t) => (get(`lojas/L1/turnos/${t}`).movimentos || []);
const tmb = () => get('lojas/L1/turnosMotoboy/moto01') || {};
const acertos = () => [...DB.entries()].filter(([k]) => k.startsWith('lojas/L1/acertos_motoboy/')).map(([, d]) => d.fields);

pedido(); pedido({ formaPagamento: 'cartao', totalCentavos: 3200 });
// 1) Encerrar dizendo o caixa e os valores
let r = await mb({ acao: 'encerrar', caixaTurnoId: 'T2bbbbbb', dinheiroCentavos: 10000, cartaoCentavos: 3200 });
conferir('encerrar com caixa + dinheiro + comprovantes: guarda o aviso para o CX2', r.st === 200 && r.status === 'aguardando_acerto' && r.entregaCaixa && r.entregaCaixa.nome === 'CX2' && tmb().entregaCaixa.dinheiroCentavos === 10000 && tmb().entregaCaixa.cartaoCentavos === 3200 && tmb().entregaCaixa.status === 'aguardando', JSON.stringify(r.entregaCaixa || r));
r = await mb({ acao: 'encerrar', caixaTurnoId: 'T2bbbbbb', dinheiroCentavos: 'abc' });
conferir('valor inválido: recusado', r.st === 400, JSON.stringify(r));
// 2) O caixa escolhido vê o aviso; o outro não
r = await ac({ acao: 'avisosCaixa', turnoId: 'T2bbbbbb' });
conferir('CX2 vê "Acerto do motoboy Rodrigo": R$ 100 + R$ 32 e confere = sim', r.st === 200 && r.avisos.length === 1 && r.avisos[0].nome === 'Rodrigo Moto' && r.avisos[0].dinheiroCentavos === 10000 && r.avisos[0].cartaoCentavos === 3200 && r.avisos[0].confere === true, JSON.stringify(r));
r = await ac({ acao: 'avisosCaixa', turnoId: 'T1aaaaaa' }, 'balc02');
conferir('CX1 não vê o aviso do CX2', r.st === 200 && r.avisos.length === 0, JSON.stringify(r));
// 3) Outro operador não responde o aviso do CX2
r = await ac({ acao: 'confirmarEntrega', uid: 'moto01', turnoId: 'T2bbbbbb' }, 'balc02');
conferir('a Maria (CX1) não confirma o aviso do caixa da Clea', r.st === 403 && acertos().length === 0, JSON.stringify(r));
// 4) Sim, confere: acerto sem PIN, dinheiro na gaveta do CX2, ganho em A pagar
r = await ac({ acao: 'confirmarEntrega', uid: 'moto01', turnoId: 'T2bbbbbb' });
const soma2 = movs('T2bbbbbb').reduce((a, m) => a + (m.valorCentavos || 0), 0);
conferir('"Sim, confere": acerto gravado sem PIN do supervisor', r.st === 200 && r.resumo && r.resumo.conferidoNoCaixa === true && r.resumo.caixaNome === 'CX2' && r.resumo.pagoComo === 'a_pagar', JSON.stringify(r.resumo || r));
conferir('R$ 100 em dinheiro entra na gaveta do CX2 (nada no CX1)', soma2 === 10000 && movs('T1aaaaaa').length === 0, JSON.stringify([movs('T2bbbbbb'), movs('T1aaaaaa')]));
conferir('acerto guarda os comprovantes (R$ 32) e "Caixa (conferiu o valor)"', acertos()[0].comprovantesCartaoCentavos === 3200 && movs('T2bbbbbb')[0].autorizadoPor === 'Caixa (conferiu o valor)', JSON.stringify(acertos()[0]));
conferir('ganho do motoboy (2 × R$ 6) guardado em "A pagar"', (get('lojas/L1/equipeConta/moto01') || {}).aPagarCentavos === 1200, JSON.stringify(get('lojas/L1/equipeConta/moto01')));
conferir('turno do motoboy fechado (sai da espera)', !get('lojas/L1/turnosMotoboy/moto01'));
r = await ac({ acao: 'avisosCaixa', turnoId: 'T2bbbbbb' });
conferir('o aviso some do CX2', r.avisos.length === 0, JSON.stringify(r));
r = await ac({ acao: 'confirmarEntrega', uid: 'moto01', turnoId: 'T2bbbbbb' });
conferir('confirmar de novo: recusado (já resolvido), sem acerto duplicado', r.st === 409 && acertos().length === 1, JSON.stringify(r));
r = await mb({});
conferir('app do motoboy volta a "aberto" (pode encerrar de novo)', r.st === 200 && r.status === 'aberto' && !r.entregaCaixa, JSON.stringify([r.status, r.entregaCaixa]));
// 5) Valor diferente do sistema: não dá para dizer sim; "não confere" avisa o motoboy
pedido();
r = await mb({ acao: 'encerrar', caixaTurnoId: 'T2bbbbbb', dinheiroCentavos: 9000, cartaoCentavos: 0 });
r = await ac({ acao: 'avisosCaixa', turnoId: 'T2bbbbbb' });
conferir('informou R$ 90 e o sistema espera R$ 100: aviso com confere = não', r.avisos.length === 1 && r.avisos[0].confere === false && r.avisos[0].esperadoDinheiroCentavos === 10000, JSON.stringify(r));
r = await ac({ acao: 'confirmarEntrega', uid: 'moto01', turnoId: 'T2bbbbbb' });
conferir('"Sim" com valor diferente: recusado, nada gravado', r.st === 409 && acertos().length === 1 && movs('T2bbbbbb').length === 1, JSON.stringify(r));
r = await ac({ acao: 'recusarEntrega', uid: 'moto01', turnoId: 'T2bbbbbb', motivo: 'faltaram R$ 10' });
conferir('"Não confere": grava a recusa com o motivo', r.st === 200 && tmb().entregaCaixa.status === 'recusado' && tmb().entregaCaixa.recusa.motivo === 'faltaram R$ 10' && tmb().entregaCaixa.recusa.porNome === 'Clea', JSON.stringify(tmb().entregaCaixa));
r = await mb({});
conferir('app do motoboy vê "não confere"', r.entregaCaixa && r.entregaCaixa.status === 'recusado', JSON.stringify(r.entregaCaixa));
const logNao = [...DB.values()].map(d => d.fields).filter(l => l.acao === 'ENTREGA_MOTOBOY_NAO_CONFERE').pop();
conferir('auditoria anota o "não confere"', logNao && logNao.detalhes.motivo === 'faltaram R$ 10', JSON.stringify(logNao));
// 6) Corrige (manda de novo) e o caixa confirma
r = await mb({ acao: 'encerrar', caixaTurnoId: 'T2bbbbbb', dinheiroCentavos: 10000, cartaoCentavos: 0 });
r = await ac({ acao: 'avisosCaixa', turnoId: 'T2bbbbbb' });
conferir('motoboy corrige e manda de novo: aviso volta com confere = sim', r.avisos.length === 1 && r.avisos[0].confere === true, JSON.stringify(r));
// 7) Troco enviado depois de encerrar não é possível; mas se o valor mudar (corrida nova concluída), o Sim recusa
pedido();
r = await ac({ acao: 'confirmarEntrega', uid: 'moto01', turnoId: 'T2bbbbbb' });
conferir('corrida nova depois do aviso: "Sim" recusado (valores mudaram)', r.st === 409 && /mudaram/.test(r.erro) && acertos().length === 1, JSON.stringify(r));
// 8) Voltar a trabalhar depois de encerrar
r = await mb({ acao: 'reabrir' });
conferir('"Iniciar turno de novo": volta a aberto e o aviso some do caixa', r.st === 200 && r.status === 'aberto' && !r.entregaCaixa && tmb().status === 'aberto' && !tmb().entregaCaixa, JSON.stringify([r.status, tmb()]));
r = await ac({ acao: 'avisosCaixa', turnoId: 'T2bbbbbb' });
conferir('aviso sumiu do CX2', r.avisos.length === 0, JSON.stringify(r));
conferir('as corridas continuam a acertar (nada se perde)', (await mb({})).entregas === 2);
r = await mb({ acao: 'reabrir' });
conferir('reabrir com o turno já aberto: não muda nada', r.st === 200 && r.status === 'aberto');
// 9) Encerrar com o app antigo (sem valores) continua como antes
r = await mb({ acao: 'encerrar', caixaTurnoId: 'T1aaaaaa' });
conferir('app antigo (sem valores): encerra sem aviso no caixa', r.st === 200 && r.status === 'aguardando_acerto' && !r.entregaCaixa, JSON.stringify(r.entregaCaixa));
r = await ac({ acao: 'confirmarEntrega', uid: 'moto01', turnoId: 'T1aaaaaa' }, 'balc02');
conferir('sem aviso: confirmarEntrega recusado', r.st === 409, JSON.stringify(r));
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, turnoId: 'T1aaaaaa' }, 'balc02');
conferir('acerto normal pelo balcão continua pedindo o PIN do supervisor', r.st === 403, JSON.stringify(r));
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, turnoId: 'T1aaaaaa', pin: '4321' }, 'balc02');
conferir('acerto normal com PIN funciona', r.st === 200 && r.resumo.caixaNome === 'CX1', JSON.stringify(r.resumo || r));
// 10) Histórico de pagamentos: só com PIN
set('lojas/L1/pedidos/pdv001', { status: 'concluido', turnoId: 'T2bbbbbb', numeroPedido: 'CX2-000001', canal: 'pdv', criadoEm: agora, totalCentavos: 2500, pagamentos: [{ forma: 'pix', valorCentavos: 2000 }, { forma: 'dinheiro', valorCentavos: 500 }] });
set('lojas/L1/pedidos/pdv002', { status: 'concluido', turnoId: 'T2bbbbbb', numeroPedido: 'CX2-000002', canal: 'pdv', criadoEm: agora, totalCentavos: 1800, pagamentos: [{ forma: 'consumo', valorCentavos: 1800 }] });
set('lojas/L1/pedidos/pdv003', { status: 'cancelado', turnoId: 'T2bbbbbb', criadoEm: agora, totalCentavos: 900, pagamentos: [{ forma: 'debito', valorCentavos: 900 }] });
r = await pdv({ acao: 'historicoPagamentos', turnoId: 'T2bbbbbb' });
conferir('histórico sem PIN: recusado', r.st === 403 && !r.linhas, JSON.stringify(r));
r = await pdv({ acao: 'historicoPagamentos', turnoId: 'T2bbbbbb', pin: '1111' });
conferir('histórico com PIN errado: recusado', r.st === 403 && !r.linhas, JSON.stringify(r));
r = await pdv({ acao: 'historicoPagamentos', turnoId: 'T2bbbbbb', pin: '4321' });
const lm = (r.linhas || []).filter(l => l.tipo === 'motoboy');
conferir('histórico com PIN: Pix 20, dinheiro 5, consumo 18 (cancelada fora)', r.st === 200 && r.totais.pix === 2000 && r.totais.dinheiro === 500 && r.totais.consumo === 1800 && r.totais.cartao === 0, JSON.stringify(r.totais));
conferir('histórico mostra "Motoboy Rodrigo" com dinheiro e comprovantes', lm.length === 2 && lm.some(l => l.forma === 'dinheiro' && l.valorCentavos === 10000) && lm.some(l => /cartão/.test(l.forma) && l.valorCentavos === 3200) && r.totais.motoboyCartao === 3200, JSON.stringify(lm));
conferir('fica registrado no turno e na auditoria', (get('lojas/L1/turnos/T2bbbbbb').historicoVisto || []).length === 1 && [...DB.values()].some(d => d.fields.acao === 'HISTORICO_PAGAMENTOS'), JSON.stringify(get('lojas/L1/turnos/T2bbbbbb').historicoVisto));
r = await pdv({ acao: 'historicoPagamentos', turnoId: 'T2bbbbbb' }, 'balc02');
conferir('outro operador não abre o histórico do caixa da Clea', r.st === 403 && /caixa de/.test(r.erro), JSON.stringify(r));
r = await pdv({ acao: 'historicoPagamentos', turnoId: 'T2bbbbbb' }, 'dono1');
conferir('o dono abre sem PIN', r.st === 200 && r.linhas.length >= 4, JSON.stringify(r).slice(0, 200));

// 7) Caixa ativo agora (21/12/2026): a tela do CX2 conferiu os avisos (acima) e ficou "ativa"; o CX1 da Maria também.
set('lojas/L1/turnos/T1aaaaaa', { ...get('lojas/L1/turnos/T1aaaaaa'), caixaVivoEm: new Date(Date.now() - 20 * 60000).toISOString() });
r = await mb({ acao: 'caixas' });
const cx1 = (r.caixas || []).find(c => c.turnoId === 'T1aaaaaa'), cx2 = (r.caixas || []).find(c => c.turnoId === 'T2bbbbbb');
conferir('motoboy vê o CX2 ativo agora e o CX1 parado há 20 min (ativo primeiro)', r.st === 200 && cx2 && cx2.ativo === true && cx1 && cx1.ativo === false && cx1.vivoMin === 20 && r.caixas[0].turnoId === 'T2bbbbbb', JSON.stringify(r));
// 8) Acerto pela tela: a operadora do próprio caixa usa o PIN dela (não o do supervisor)
set('lojas/L1/segredos/pinOp_balc01', { sal: 'sc', hash: hash('sc', '1111') });
set('lojas/L1/segredos/pinOp_balc02', { sal: 'sm', hash: hash('sm', '2222') });
r = await ac({ acao: 'listar', turnoId: 'T2bbbbbb', terminalId: 'CX2' });
conferir('listar no caixa da Clea diz: PIN dela', r.st === 200 && r.pinProprio === true, JSON.stringify(r.pinProprio));
set('lojas/L1/equipe/balc03', { papel: 'balcao', nome: 'Ana Sem Caixa' });
r = await ac({ acao: 'listar' }, 'balc03');
conferir('balcão sem caixa aberto: continua o PIN do supervisor', r.st === 200 && r.pinProprio === false, JSON.stringify(r.pinProprio));
pedido({ turnoId: 'T2bbbbbb' });
const antes8 = acertos().length;
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, periodo: 'semana', pin: '9999', turnoId: 'T2bbbbbb', terminalId: 'CX2' });
conferir('PIN errado: recusado, nada gravado', r.st === 403 && /seu PIN/.test(r.erro) && acertos().length === antes8, JSON.stringify(r));
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, periodo: 'semana', pin: '1111', turnoId: 'T2bbbbbb', terminalId: 'CX2' });
const ult8 = acertos().pop();
conferir('a Clea confirma com o PIN dela: acerto no CX2, "Operador do caixa (PIN próprio)"', r.st === 200 && acertos().length === antes8 + 1 && ult8.turnoId === 'T2bbbbbb' && movs('T2bbbbbb').some(m => m.acertoId === r.acertoId && m.autorizadoPor === 'Operador do caixa (PIN próprio)'), JSON.stringify(r).slice(0, 300));
pedido({ turnoId: 'T2bbbbbb' });
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, periodo: 'semana', pin: '2222', turnoId: 'T2bbbbbb', terminalId: 'CX2' }, 'balc02');
conferir('a Maria pondo o dinheiro no caixa da Clea: o PIN dela não vale (pede o supervisor)', r.st === 403, JSON.stringify(r));
r = await ac({ acao: 'confirmar', uid: 'moto01', pagarAgora: null, periodo: 'semana', pin: '4321', turnoId: 'T2bbbbbb', terminalId: 'CX2' }, 'balc02');
conferir('com o PIN do supervisor a Maria consegue', r.st === 200, JSON.stringify(r).slice(0, 200));

console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
