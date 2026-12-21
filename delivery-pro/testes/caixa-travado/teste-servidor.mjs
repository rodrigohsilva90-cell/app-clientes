// Teste: operador do caixa travado no servidor (21/12/2026, pedido do dono). Rotas fora do caixa = 403; o gerente libera com o PIN.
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
const chamar = async (fn, rota, corpo, tok) => { const r = await W[fn](new Request('https://x' + rota, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r.status, ...(await r.json().catch(() => ({}))) }; };
const pdv = (c, tok = 'balc01') => chamar('pdvApi', '/api/pdv', c, tok);
const est = (c, tok = 'balc01') => chamar('ajustarEstoque', '/api/estoque', c, tok);
const car = (c, tok = 'balc01') => chamar('painelCarrinhos', '/api/carrinhos', c, tok);
const cli = (c, tok = 'balc01') => chamar('painelClientes', '/api/clientes', c, tok);
const mur = (c, tok = 'balc01') => chamar('muralApi', '/api/mural', c, tok);
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const hash = (sal, pin) => crypto.createHash('sha256').update(`${sal}:${pin}`).digest('hex');
const travado = (r) => r.st === 403 && /Operador do caixa/.test(r.erro || '');
set('lojas/L1', { nome: 'Loja Teste', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo' });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima' });
set('lojas/L1/equipe/ger01', { papel: 'balcao', nome: 'Gil', gerente: true });
set('lojas/L1/segredos/pinDono', { sal: 'sd', hash: hash('sd', '4321') });
set('lojas/L1/segredos/pinOp_ger01', { sal: 's4', hash: hash('s4', '4444') });
set('lojas/L1/segredos/pinOp_balc01', { sal: 's1', hash: hash('s1', '1111') });
set('lojas/L1/terminais/CX1', { nome: 'Caixa 1', possuiGavetaDinheiro: true });
set('lojas/L1/publico/cardapio_completo', { produtos: [{ id: 'p1', nome: 'Refri', precoCentavos: 500, controlarEstoque: true, estoque: 5 }], categorias: [] });
const zerar = () => { for (const k of [...DB.keys()]) if (k.includes('/segredos/pinErros_')) DB.delete(k); };

// 1) Rotas fora do caixa: 403 para o operador do caixa
const fora = ['dinheiro', 'fluxoDia', 'indicadores', 'fechamento', 'excecoes', 'logs', 'configTerminal', 'statusDia', 'fecharDia', 'reabrirTurno', 'custos', 'salvarCustos', 'caixasParados', 'selarSemContagem', 'devolucaoPix', 'devolucaoCartao'];
for (const a of fora) { const r = await pdv({ acao: a }); conferir(`/api/pdv ${a}: 403 para o operador do caixa`, travado(r), JSON.stringify(r)); }
let r = await est({ produtoId: 'p1', delta: -1, motivo: 'quebra' });
conferir('/api/estoque ajuste manual (Estoque de hoje): 403', travado(r) && get('lojas/L1/publico/cardapio_completo').produtos[0].estoque === 5, JSON.stringify(r));
r = await est({ acao: 'definir', produtoId: 'p1', valor: 50 });
conferir('/api/estoque definir: 403', travado(r), JSON.stringify(r));
r = await car({});
conferir('/api/carrinhos (carrinhos abandonados): 403', travado(r), JSON.stringify(r));
// 2) O fluxo do caixa continua livre
r = await pdv({ acao: 'terminais' });
conferir('/api/pdv terminais (caixa): liberado', r.st === 200 && Array.isArray(r.terminais), JSON.stringify(r));
r = await est({ acao: 'venda', pedidoId: 'venda000001', itens: [{ produtoId: 'p1', quantidade: 1 }] });
conferir('/api/estoque venda (baixa do caixa): liberado', r.st === 200 && get('lojas/L1/publico/cardapio_completo').produtos[0].estoque === 4, JSON.stringify(r));
r = await cli({});
conferir('/api/clientes (busca de cliente no caixa): liberado', r.st === 200, JSON.stringify(r).slice(0, 200));
r = await mur({});
conferir('/api/mural (recados do dono): liberado, só os recados', r.st === 200 && r.eventos === null, JSON.stringify(r).slice(0, 200));
// 3) Gerente e dono não são travados
r = await est({ produtoId: 'p1', delta: 1, motivo: 'reposicao' }, 'ger01');
conferir('gerente: ajuste de estoque liberado', r.st === 200, JSON.stringify(r));
r = await pdv({ acao: 'custos' }, 'ger01');
conferir('gerente: custos continua só do dono (regra antiga), sem a trava do caixa', r.st === 403 && !travado(r), JSON.stringify(r));
r = await car({}, 'dono1');
conferir('dono: carrinhos liberado', r.st === 200, JSON.stringify(r).slice(0, 120));
// 4) Liberação da saída
r = await pdv({ acao: 'liberarSaidaCaixa' });
conferir('liberar sem PIN: recusado', r.st === 403 && !(get('lojas/L1/equipe/balc01').saidaCaixaLiberadaAteMs), JSON.stringify(r));
zerar();
r = await pdv({ acao: 'liberarSaidaCaixa', pin: '1111' });
conferir('liberar com o PIN dele mesmo: recusado', r.st === 403 && !(get('lojas/L1/equipe/balc01').saidaCaixaLiberadaAteMs), JSON.stringify(r));
zerar();
r = await pdv({ acao: 'liberarSaidaCaixa', pin: '4444' });
const ate = get('lojas/L1/equipe/balc01').saidaCaixaLiberadaAteMs;
conferir('liberar com o PIN do gerente: grava a liberação por 4 horas', r.st === 200 && ate > Date.now() + 3.9 * 3600000 && ate < Date.now() + 4.1 * 3600000, JSON.stringify([r, ate]));
const logL = [...DB.values()].map(d => d.fields).filter(l => l.acao === 'SAIDA_CAIXA_LIBERADA').pop();
conferir('auditoria: SAIDA_CAIXA_LIBERADA com quem liberou', logL && logL.operadorId === 'balc01', JSON.stringify(logL));
r = await est({ produtoId: 'p1', delta: -1, motivo: 'quebra' });
conferir('liberado: ajuste de estoque passa', r.st === 200, JSON.stringify(r));
r = await car({});
conferir('liberado: carrinhos passa', r.st === 200, JSON.stringify(r).slice(0, 120));
set('lojas/L1/equipe/balc01', { ...get('lojas/L1/equipe/balc01'), saidaCaixaLiberadaAteMs: Date.now() - 1000 });
r = await est({ produtoId: 'p1', delta: -1, motivo: 'quebra' });
conferir('passou das 4 horas: travado de novo', travado(r), JSON.stringify(r));
r = await pdv({ acao: 'liberarSaidaCaixa' }, 'dono1');
conferir('dono: liberar não se aplica (já é livre)', r.st === 200 && r.livre === true, JSON.stringify(r));
// 5) Loja que desligou "Balcão entra direto no Modo Caixa": balcão volta a usar o painel
set('lojas/L1', { ...get('lojas/L1'), balcaoAbreNoCaixa: false });
r = await est({ produtoId: 'p1', delta: 1, motivo: 'reposicao' });
conferir('loja sem "entra direto no caixa": balcão ajusta estoque como antes', r.st === 200, JSON.stringify(r));
r = await pdv({ acao: 'dinheiro' });
conferir('loja sem a trava: relatório continua só de dono e gerente (regra antiga)', r.st === 403 && !travado(r), JSON.stringify(r));
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
