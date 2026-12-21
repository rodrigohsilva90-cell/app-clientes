// Teste: vale para o balcão e o separador (dar vale e descontar do salário), 21/12/2026, pedido do dono.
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
    // Igual ao Firestore: se uma condição falha, nada do commit é gravado
    for (const w of body.writes) {
      if (!w.update) continue;
      const cur = DB.get(w.update.name.replace(base, '')); const pc = w.currentDocument || {};
      if ((pc.exists === false && cur) || (pc.exists === true && !cur) || (pc.updateTime && (!cur || cur.ut !== pc.updateTime))) return res(400, { error: 'FAILED_PRECONDITION' });
    }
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
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo', salao: { ativo: true, divisaoTaxa: 'por_garcom' } });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima' });
set('lojas/L1/equipe/ger01', { papel: 'balcao', nome: 'Gil', gerente: true });
set('lojas/L1/equipe/sep001', { papel: 'cozinha', nome: 'Edu Separador' });
set('lojas/L1/segredos/pinDono', { sal: 'sd', hash: hash('sd', '4321') });
set('lojas/L1/segredos/pinOp_ger01', { sal: 's4', hash: hash('s4', '4444') });
set('lojas/L1/terminais/CX1', { nome: 'Caixa 1', possuiGavetaDinheiro: true });
const agora = new Date().toISOString();
set('lojas/L1/turnos/T1aaaaaa', { status: 'aberto', terminalId: 'CX1', operadorNome: 'Maria Silva', numeroTurno: 3, movimentos: [], abertoEm: agora, fundoTrocoCentavos: 30000 });
set('lojas/L1/publico/estado', { caixaAberto: true, turnoId: 'T1aaaaaa' });
const movs = () => (get('lojas/L1/turnos/T1aaaaaa').movimentos || []);
const conta = (id) => get(`lojas/L1/equipeConta/${id}`) || {};
const zerar = () => { for (const k of [...DB.keys()]) if (k.includes('/segredos/pinErros_')) DB.delete(k); };
const noCx = { turnoId: 'T1aaaaaa', terminalId: 'CX1' };
const pags = () => [...DB.entries()].filter(([k]) => k.startsWith('lojas/L1/equipePagamentos/')).map(([, d]) => d.fields);

// 1) Lista: balcão (também o gerente) e separador aparecem, o dono não
let r = await ac({ acao: 'equipeLista' }, 'dono1');
const p = (id) => (r.pessoas || []).find(x => x.id === id);
conferir('lista: balcão, gerente e separador aparecem com o tipo certo', p('balc01') && p('balc01').tipo === 'balcao' && p('ger01') && p('ger01').tipo === 'balcao' && p('sep001') && p('sep001').tipo === 'cozinha', JSON.stringify(r.pessoas));
conferir('lista: o dono não aparece', !p('dono1'));

// 2) Dar vale para o balcão e o separador (só o dono)
r = await ac({ acao: 'equipePagar', pessoaId: 'balc01', pagoComo: 'dinheiro', valorCentavos: 5000, vale: true, motivo: 'adiantamento', pin: '4444', ...noCx }, 'ger01');
conferir('gerente com o próprio PIN: recusado (vale só com o dono)', r.st === 403 && !conta('balc01').valeCentavos, JSON.stringify(r));
zerar();
r = await ac({ acao: 'equipePagar', pessoaId: 'balc01', pagoComo: 'dinheiro', valorCentavos: 5000, vale: true, motivo: 'adiantamento', ...noCx }, 'dono1');
conferir('dono dá R$ 50 de vale para a Bia (balcão)', r.st === 200 && conta('balc01').tipo === 'balcao' && conta('balc01').valeCentavos === 5000 && r.pagamento.vale === true, JSON.stringify([r.erro, conta('balc01')]));
conferir('vale em dinheiro sai da gaveta e o lançamento diz balcão', movs().some(m => m.tipo === 'pagamento_equipe' && m.valorCentavos === 5000 && /balcão Bia Lima/.test(m.descricao) && m.tipoPessoa === 'balcao'), JSON.stringify(movs()));
r = await ac({ acao: 'equipePagar', pessoaId: 'sep001', pagoComo: 'pix', valorCentavos: 8000, vale: true, motivo: 'conserto da moto' }, 'dono1');
conferir('dono dá R$ 80 de vale por Pix para o separador', r.st === 200 && conta('sep001').tipo === 'cozinha' && conta('sep001').valeCentavos === 8000, JSON.stringify([r.erro, conta('sep001')]));
r = await ac({ acao: 'equipePagar', pessoaId: 'sep001', pagoComo: 'pix', valorCentavos: 30000, vale: true, motivo: 'mais' }, 'dono1');
conferir('limite de R$ 300 por pessoa vale para o separador', r.st === 409 && /limite/.test(r.erro) && conta('sep001').valeCentavos === 8000, JSON.stringify(r));
r = await ac({ acao: 'equipePagar', pessoaId: 'dono1', pagoComo: 'pix', valorCentavos: 1000, vale: true, motivo: 'teste' }, 'dono1');
conferir('o dono não recebe vale', r.st === 404, JSON.stringify(r));

// 3) Descontar do salário: sem dinheiro, com PIN do supervisor
const antes = movs().length;
r = await ac({ acao: 'equipeDescontarVale', pessoaId: 'balc01', valorCentavos: 2000 }, 'balc01');
conferir('balcão sem PIN: pede o PIN do supervisor', r.st === 403 && conta('balc01').valeCentavos === 5000, JSON.stringify(r));
zerar();
r = await ac({ acao: 'equipeDescontarVale', pessoaId: 'balc01', valorCentavos: 6000, pin: '4444' }, 'balc01');
conferir('descontar mais do que o vale: recusa', r.st === 409 && /50,00/.test(r.erro), JSON.stringify(r));
r = await ac({ acao: 'equipeDescontarVale', pessoaId: 'balc01', valorCentavos: 2000, pin: '4444', motivo: 'folha de dezembro' }, 'balc01');
conferir('desconta R$ 20 do salário: vale cai para R$ 30', r.st === 200 && conta('balc01').valeCentavos === 3000 && r.pagamento.pagoComo === 'salario' && r.pagamento.valorCentavos === 0 && r.pagamento.valeAbatidoCentavos === 2000, JSON.stringify([r.erro, conta('balc01')]));
conferir('não mexe na gaveta', movs().length === antes, JSON.stringify(movs().slice(antes)));
const log = [...DB.values()].map(d => d.fields).filter(l => l.acao === 'PAGAMENTO_EQUIPE').pop();
conferir('auditoria: desconto no salário com quem autorizou', log && log.detalhes.pagoComo === 'salario' && log.detalhes.valeAbatido === 2000 && log.detalhes.deveDepois === 3000 && /supervisor/.test(log.autorizadoPorSupervisor), JSON.stringify(log));
r = await ac({ acao: 'equipeDescontarVale', pessoaId: 'sep001', valorCentavos: 8000 }, 'dono1');
conferir('dono desconta o vale inteiro do separador (quitado)', r.st === 200 && conta('sep001').valeCentavos === 0, JSON.stringify([r.erro, conta('sep001')]));
r = await ac({ acao: 'equipeDescontarVale', pessoaId: 'sep001', valorCentavos: 100 }, 'dono1');
conferir('sem vale: recusa descontar', r.st === 409 && /não deve vale/.test(r.erro), JSON.stringify(r));
r = await ac({ acao: 'equipeDescontarVale', pessoaId: 'balc01', valorCentavos: 0 }, 'dono1');
conferir('valor zero: recusa', r.st === 400, JSON.stringify(r));

// 4) Balcão não recebe "pagamento normal" (não tem ganho guardado), só vale
r = await ac({ acao: 'equipePagar', pessoaId: 'balc01', pagoComo: 'pix', valorCentavos: 1000, pin: '4444' }, 'ger01');
conferir('pagar o balcão sem ser vale: recusado', r.st >= 400 && conta('balc01').valeCentavos === 3000, JSON.stringify(r));

// 5) Fluxo do dia: o desconto no salário (R$ 0) não aparece como saída; o vale por Pix aparece
if (W.montarFluxoDia) {
  const f = W.montarFluxoDia({ dia: new Date().toISOString().slice(0, 10), loja: { ...get('lojas/L1'), fusoHorario: 'UTC' }, turnos: [], fechamentos: [], pagamentos: pags(), contas: [], dono: true });
  const lin = (f.linhas || []).filter(l => l.tipo === 'saida');
  conferir('fluxo: só o vale por Pix do separador (R$ 80), sem linha de R$ 0', lin.length === 1 && lin[0].valorCentavos === 8000 && /Edu Separador/.test(lin[0].oque), JSON.stringify(lin));
}
// 6) De onde saiu o dinheiro do vale (auditoria): caixa (qual), Pix ou banco
{
  const pg = (r) => r.pagamento || {};
  const ultLog = () => [...DB.values()].map(d => d.fields).filter(l => l.acao === 'PAGAMENTO_EQUIPE').pop();
  r = await ac({ acao: 'equipePagar', pessoaId: 'sep001', pagoComo: 'dinheiro', valorCentavos: 1000, vale: true, motivo: 'passagem' }, 'dono1');
  conferir('1 caixa aberto, pelo painel: sai do Caixa 1 e grava o nome do caixa', r.st === 200 && pg(r).origemDinheiro === 'caixa' && pg(r).caixaNome === 'Caixa 1' && pg(r).turnoId === 'T1aaaaaa', JSON.stringify([r.erro, pg(r)]));
  conferir('auditoria diz o caixa e quem estava nele', ultLog().detalhes.origemDinheiro === 'caixa' && ultLog().detalhes.caixaNome === 'Caixa 1' && ultLog().detalhes.caixaOperadorNome === 'Maria', JSON.stringify(ultLog().detalhes));
  set('lojas/L1/terminais/CX2', { nome: 'Caixa 2', possuiGavetaDinheiro: true });
  set('lojas/L1/turnos/T2bbbbbb', { status: 'aberto', terminalId: 'CX2', operadorNome: 'Rita Souza', numeroTurno: 1, movimentos: [], abertoEm: agora, fundoTrocoCentavos: 20000 });
  const valeAntes = conta('sep001').valeCentavos, nPag = pags().length;
  r = await ac({ acao: 'equipePagar', pessoaId: 'sep001', pagoComo: 'dinheiro', valorCentavos: 1000, vale: true, motivo: 'passagem' }, 'dono1');
  conferir('2 caixas abertos, pelo painel sem escolher: pede o caixa e não grava nada', r.st === 409 && r.codigo === 'escolherCaixa' && (r.caixas || []).length === 2 && conta('sep001').valeCentavos === valeAntes && pags().length === nPag, JSON.stringify([r.st, r.erro, r.caixas && r.caixas.map(c => c.nome)]));
  r = await ac({ acao: 'equipePagar', pessoaId: 'sep001', pagoComo: 'dinheiro', valorCentavos: 1000, vale: true, motivo: 'passagem', turnoId: 'T2bbbbbb' }, 'dono1');
  const m2 = (get('lojas/L1/turnos/T2bbbbbb').movimentos || []);
  conferir('escolhendo o Caixa 2: sai da gaveta do Caixa 2 e fica gravado', r.st === 200 && pg(r).caixaNome === 'Caixa 2' && pg(r).caixaOperadorNome === 'Rita' && m2.some(x => x.tipo === 'pagamento_equipe' && x.valorCentavos === 1000), JSON.stringify([r.erro, pg(r).caixaNome, m2]));
  r = await ac({ acao: 'equipePagar', pessoaId: 'balc01', pagoComo: 'banco', valorCentavos: 1500, vale: true, motivo: 'remédio' }, 'dono1');
  conferir('vale pelo banco: grava "banco", não pede caixa e não mexe em gaveta', r.st === 200 && pg(r).pagoComo === 'banco' && pg(r).origemDinheiro === 'banco' && !pg(r).caixaNome && !pg(r).turnoId, JSON.stringify([r.erro, pg(r)]));
  conferir('auditoria do vale pelo banco', ultLog().detalhes.origemDinheiro === 'banco' && ultLog().detalhes.pagoComo === 'banco', JSON.stringify(ultLog().detalhes));
  r = await ac({ acao: 'equipePagar', pessoaId: 'balc01', pagoComo: 'pix', valorCentavos: 500, vale: true, motivo: 'lanche' }, 'dono1');
  conferir('vale por Pix: grava "pix" sem caixa', r.st === 200 && pg(r).origemDinheiro === 'pix' && !pg(r).caixaNome, JSON.stringify([r.erro, pg(r)]));
  if (W.montarFluxoDia) {
    const f = W.montarFluxoDia({ dia: new Date().toISOString().slice(0, 10), loja: { ...get('lojas/L1'), fusoHorario: 'UTC' }, turnos: [], fechamentos: [], pagamentos: pags(), contas: [], dono: true });
    const banco = (f.linhas || []).filter(l => l.meio === 'banco' && /Bia Lima/.test(l.oque));
    conferir('fluxo do dia: o vale pelo banco aparece como banco', banco.length === 1 && banco[0].valorCentavos === 1500, JSON.stringify(banco));
  }
  const lst = await ac({ acao: 'equipeLista' }, 'dono1');
  conferir('histórico traz o caixa e a origem', (lst.pagamentos || []).some(x => x.caixaNome === 'Caixa 2' && x.origemDinheiro === 'caixa') && (lst.pagamentos || []).some(x => x.origemDinheiro === 'banco'), JSON.stringify((lst.pagamentos || []).slice(0, 3)));
}
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
