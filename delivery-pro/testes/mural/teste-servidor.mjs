// Teste do mural de avisos (servidor). Firestore de mentira, em memória. Nada sai deste computador.
// Rodar: node montar-worker.mjs ../../worker/index.js /tmp/w-mural.mjs && node teste-servidor.mjs /tmp/w-mural.mjs
const DB = new Map(); let ver = 0;
const base = 'projects/p/databases/(default)/documents/';
const toV = v => { if (v === null || v === undefined) return { nullValue: null }; if (v instanceof Date) return { timestampValue: v.toISOString() }; if (typeof v === 'boolean') return { booleanValue: v }; if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }; if (typeof v === 'string') return { stringValue: v }; if (Array.isArray(v)) return { arrayValue: { values: v.map(toV) } }; return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } }; };
const fromV = x => 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? x.timestampValue : 'arrayValue' in x ? (x.arrayValue.values || []).map(fromV) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, y]) => [k, fromV(y)])) : null;
const norm = (v) => (v instanceof Date ? v.toISOString() : v);
const set = (path, obj) => DB.set(path, { fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, norm(v)])), ut: String(++ver) });
const get = (path) => DB.get(path) && DB.get(path).fields;
const res = (st, j) => ({ ok: st < 300, status: st, json: async () => j, text: async () => JSON.stringify(j) });
const passa = (d, f) => { const a = d.fields[f.field.fieldPath]; const b = fromV(f.value); if (a === undefined) return false;
  return f.op === 'EQUAL' ? a === b : f.op === 'GREATER_THAN_OR_EQUAL' ? a >= b : f.op === 'LESS_THAN' ? a < b : f.op === 'GREATER_THAN' ? a > b : f.op === 'LESS_THAN_OR_EQUAL' ? a <= b : false; };
globalThis.fetch = async (url, op = {}) => {
  const u = String(url); const body = op.body ? JSON.parse(op.body) : null;
  if (u.endsWith(':commit')) {
    for (const w of body.writes) {
      const path = w.update.name.replace(base, ''); const cur = DB.get(path); const pc = w.currentDocument || {};
      if (pc.exists === false && cur) return res(409, { error: 'ALREADY_EXISTS' });
      if (pc.exists === true && !cur) return res(404, { error: 'NOT_FOUND' });
      let f = cur && w.updateMask ? { ...cur.fields } : {};
      const nf = Object.fromEntries(Object.entries(w.update.fields || {}).map(([k, v]) => [k, fromV(v)]));
      if (w.updateMask) for (const k of w.updateMask.fieldPaths) f[k] = nf[k]; else f = nf;
      DB.set(path, { fields: f, ut: String(++ver) });
    }
    return res(200, { writeResults: body.writes.map(() => ({})) });
  }
  if (u.endsWith(':runQuery')) {
    const pai = u.split('/documents/')[1].replace(':runQuery', '');
    const q = body.structuredQuery; const col = q.from[0].collectionId;
    const filtros = q.where ? (q.where.compositeFilter ? q.where.compositeFilter.filters.map(x => x.fieldFilter) : [q.where.fieldFilter]) : [];
    const out = [...DB.entries()].filter(([k]) => k.startsWith(pai + '/' + col + '/') && k.split('/').length === pai.split('/').length + 2)
      .filter(([, d]) => filtros.every(f => passa(d, f)))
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
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x@y', private_key: 'k' }) };
const L = 'lojas/loja1';
let ok = 0, falhas = 0;
const conf = (nome, cond, extra) => { if (cond) ok++; else { falhas++; console.log('❌', nome, extra !== undefined ? JSON.stringify(extra) : ''); } };
const chamar = async (uid, corpo) => { const r = await W.muralApi(new Request('https://x/api/mural', { method: 'POST', headers: { Authorization: `Bearer ${uid}` }, body: JSON.stringify({ lojaId: 'loja1', ...corpo }) }), env); return { st: r.status, d: await r.json() }; };

const agora = Date.now();
const hojeSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const somar = (n) => { const [y, m, d] = hojeSP.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
set(L, { nome: 'Pizza Come', fusoHorario: 'America/Sao_Paulo', salao: { ativo: true } });
set(`${L}/equipe/dono1`, { papel: 'dono', nome: 'Rodrigo Silva' });
set(`${L}/equipe/ger1`, { papel: 'balcao', gerente: true, nome: 'Gerente Ana' });
set(`${L}/equipe/bal1`, { papel: 'balcao', nome: 'Caixa Bia' });
set(`${L}/equipe/coz1`, { papel: 'cozinha', nome: 'Cozinha' });
set(`${L}/equipe/gar1`, { papel: 'garcom', nome: 'Garçom João' });
set(`${L}/equipe/mot1`, { papel: 'motoboy', nome: 'Moto' });
set(`${L}/terminais/CX1`, { nome: 'Caixa 01 - Balcão' });
// Motoboys: um encerrou e espera o acerto, outro ainda está na rua
set(`${L}/turnosMotoboy/m1`, { nome: 'Carlos Moto', status: 'aguardando_acerto', encerradoEm: new Date(agora - 20 * 60000) });
set(`${L}/turnosMotoboy/m2`, { nome: 'Pedro', status: 'aberto' });
// Acerto de hoje e um de 3 dias atrás (não aparece)
set(`${L}/acertos_motoboy/a1`, { nome: 'Lucas', uid: 'm3', confirmadoEm: new Date(agora - 60000), confirmadoPorNome: 'Caixa Bia', entregas: 7 });
set(`${L}/acertos_motoboy/a0`, { nome: 'Velho', uid: 'm4', confirmadoEm: new Date(agora - 3 * 86400000), entregas: 2 });
// Caixas: um aberto, um fechado com falta, um fechado ok, um reaberto (some), um de ontem (some)
set(`${L}/turnos/t1`, { status: 'aberto', terminalId: 'CX1', operadorNome: 'Caixa Bia Souza', numeroTurno: 6, abertoEm: new Date(agora - 3600000) });
set(`${L}/fechamentos_caixa/f1`, { status: 'selado', terminalId: 'CX2', fechadoPorNome: 'Gerente Ana', fechadoEmMs: agora - 120000, diferencaCentavos: -1250, divergente: false });
set(`${L}/fechamentos_caixa/f2`, { status: 'selado', terminalId: 'CX1', fechadoPorNome: 'Rodrigo', fechadoEmMs: agora - 50000, diferencaCentavos: 0, divergente: true });
set(`${L}/fechamentos_caixa/f3`, { status: 'reaberto', terminalId: 'CX1', fechadoEmMs: agora - 40000, diferencaCentavos: 0 });
set(`${L}/fechamentos_caixa/f4`, { status: 'selado', terminalId: 'CX1', fechadoEmMs: agora - 3 * 86400000, diferencaCentavos: 500 });
// Garçom nas mesas agora; balcão também mexeu (não conta como garçom); mesa aberta
set(`${L}/mesasPresenca/gar1`, { nome: 'João', mesa: '05', em: agora - 60000 });
set(`${L}/mesasPresenca/bal1`, { nome: 'Bia', mesa: '02', em: agora - 60000 });
set(`${L}/mesas/05`, { status: 'aberta' });
set(`${L}/mesas/06`, { status: 'livre' });
// Contas: vencida, hoje, amanhã, depois (some), paga (some)
set(`${L}/contas_pagar/c1`, { descricao: 'Aluguel', valorCentavos: 150000, vencimento: somar(-2), status: 'aberta' });
set(`${L}/contas_pagar/c2`, { descricao: 'Queijo', valorCentavos: 32000, vencimento: hojeSP, status: 'aberta' });
set(`${L}/contas_pagar/c3`, { descricao: 'Luz', valorCentavos: 21000, vencimento: somar(1), status: 'aberta' });
set(`${L}/contas_pagar/c4`, { descricao: 'Internet', valorCentavos: 9900, vencimento: somar(5), status: 'aberta' });
set(`${L}/contas_pagar/c5`, { descricao: 'Gás', valorCentavos: 12000, vencimento: hojeSP, status: 'paga' });

// ---- Dono vê tudo ----
let r = await chamar('dono1', { acao: 'ver' });
conf('dono ver 200', r.st === 200, r);
const ev = r.d.eventos || []; const txt = ev.map(e => e.texto);
const tem = (t) => txt.some(x => x.includes(t));
conf('motoboy encerrou', tem('Carlos Moto encerrou o turno'), txt);
conf('motoboy ainda na rua não aparece', !tem('Pedro'));
conf('acerto de hoje', tem('Acerto de Lucas feito por Caixa') && tem('7 entregas'), txt);
conf('acerto antigo some', !tem('Velho'));
conf('caixa aberto', tem('Caixa 01 - Balcão aberto por Caixa') && tem('#06'), txt);
conf('caixa fechado com falta', tem('Caixa 02 fechado por Gerente') && tem('faltou R$'), txt);
conf('caixa fechado bateu + servidor', tem('gaveta bateu') && tem('conferência do servidor não bateu'), txt);
conf('reaberto e de ontem somem', ev.filter(e => e.tipo === 'caixaFechado').length === 2, ev.filter(e => e.tipo === 'caixaFechado'));
conf('garçom agora', tem('João (garçom) está nas mesas agora'), txt);
conf('balcão nas mesas não é garçom', !tem('Bia (garçom)'));
conf('mesas abertas', tem('1 mesa aberta agora'), txt);
conf('conta vencida', tem('Aluguel') && tem('venceu'), txt);
conf('conta hoje', tem('Queijo') && tem('vence hoje'));
conf('conta amanhã', tem('Luz') && tem('vence amanhã'));
conf('conta longe e paga somem', !tem('Internet') && !tem('Gás'));
conf('atenção primeiro', ev.findIndex(e => e.nivel !== 'atencao') > 0 && ev.slice(ev.findIndex(e => e.nivel !== 'atencao')).every(e => e.nivel !== 'atencao'), ev.map(e => e.nivel));
conf('acertos abrem tela', ev.find(e => e.tipo === 'motoboy').abrir === 'acertos');

// ---- Gerente: tudo menos contas ----
r = await chamar('ger1', { acao: 'ver' });
conf('gerente 200', r.st === 200);
conf('gerente vê caixas', (r.d.eventos || []).some(e => e.tipo === 'caixaFechado'));
conf('gerente não vê contas', !(r.d.eventos || []).some(e => e.tipo === 'conta'));

// ---- Balcão, cozinha, garçom: só recados ----
for (const u of ['bal1', 'coz1', 'gar1']) {
  r = await chamar(u, { acao: 'ver' });
  conf(`${u} só recados`, r.st === 200 && r.d.eventos === null && Array.isArray(r.d.recados), r);
}
r = await chamar('mot1', { acao: 'ver' });
conf('motoboy sem acesso', r.st === 403, r);
r = await chamar('estranho', { acao: 'ver' });
conf('fora da loja sem acesso', r.st === 403, r);

// ---- Recados ----
r = await chamar('bal1', { acao: 'recado', texto: 'oi pessoal' });
conf('balcão não escreve', r.st === 403, r);
r = await chamar('ger1', { acao: 'recado', texto: 'oi pessoal' });
conf('gerente não escreve', r.st === 403, r);
r = await chamar('dono1', { acao: 'recado', texto: 'a' });
conf('recado curto recusado', r.st === 400, r);
r = await chamar('dono1', { acao: 'recado', texto: 'x', ateDia: '2020-01-01' });
conf('recado curto ainda recusado', r.st === 400);
r = await chamar('dono1', { acao: 'recado', texto: 'Acabou a calabresa', ateDia: '2020-01-01' });
conf('data passada recusada', r.st === 400, r);
r = await chamar('dono1', { acao: 'recado', texto: 'Acabou a calabresa', ateDia: somar(61) });
conf('data longe recusada', r.st === 400, r);
r = await chamar('dono1', { acao: 'recado', texto: 'Hoje fecha às 22h <b>já</b>', ateDia: hojeSP });
conf('recado criado', r.st === 200 && /^r_[0-9a-f]{16}$/.test(r.d.id), r);
const id1 = r.d.id;
conf('recado sem < >', !get(`${L}/mural/${id1}`).texto.includes('<'), get(`${L}/mural/${id1}`));
await new Promise(r => setTimeout(r, 5));
r = await chamar('dono1', { acao: 'recado', texto: 'Recado sem data' });
const id2 = r.d.id;
set(`${L}/mural/r_00000000000000aa`, { texto: 'Recado vencido', ativo: true, ateDia: somar(-1), emMs: agora - 86400000 });
r = await chamar('coz1', { acao: 'ver' });
conf('cozinha vê os 2 recados', r.d.recados.length === 2 && r.d.recados.some(x => x.texto.startsWith('Hoje fecha')), r.d.recados);
conf('recado vencido some', !r.d.recados.some(x => x.texto === 'Recado vencido'));
conf('mais novo primeiro', r.d.recados[0].id === id2, r.d.recados.map(x => x.id));
r = await chamar('bal1', { acao: 'tirar', id: id1 });
conf('balcão não tira', r.st === 403);
r = await chamar('dono1', { acao: 'tirar', id: 'r_xyz' });
conf('id inválido', r.st === 400);
r = await chamar('dono1', { acao: 'tirar', id: id1 });
conf('dono tira', r.st === 200);
conf('tirado fica guardado (não apaga)', get(`${L}/mural/${id1}`) && get(`${L}/mural/${id1}`).ativo === false && get(`${L}/mural/${id1}`).tiradoPor === 'dono1');
r = await chamar('gar1', { acao: 'ver' });
conf('tirado some do mural', r.d.recados.length === 1 && r.d.recados[0].id === id2, r.d.recados);
// Limite de 15 recados
for (let i = 0; i < 14; i++) await chamar('dono1', { acao: 'recado', texto: `Recado número ${i}` });
r = await chamar('dono1', { acao: 'recado', texto: 'Mais um recado' });
conf('limite de 15', r.st === 409, r);
r = await chamar('dono1', { acao: 'apagarTudo' });
conf('ação inválida', r.st === 400);

console.log(`${ok} de ${ok + falhas} conferências certas`);
process.exit(falhas ? 1 : 0);
