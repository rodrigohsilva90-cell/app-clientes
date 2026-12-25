// Teste financeiro v295-B (servidor): devolução parcial/saldo, frete da retirada na fila, vale em dois caixas,
// sangria sem autorização, venda com preço inventado, mural antifraude, dinheiro na rua e fundo de troco.
// Rodar: node testes/financeiro-v295-b/teste.mjs  (monta o worker sozinho, Firestore de mentira em memória)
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
// Monta o worker de teste (login falso) a partir do worker/index.js atual
import fs from 'fs'; import os from 'os'; import path from 'path'; import { fileURLToPath } from 'url';
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let w = fs.readFileSync(path.join(raiz, 'worker/index.js'), 'utf8');
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now()/1000) };\n');
w += '\nexport { pdvApi, muralApi, acertosMotoboy, devolucoesDoPedido, conferirVendaBalcao };\n';
const arqWorker = path.join(os.tmpdir(), 'w-financeiro-v295-b.mjs');
fs.writeFileSync(arqWorker, w);
const W = await import(arqWorker);
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x', private_key: '' }) };
const chamar = (fn, rota) => async (corpo, tok = 'dono1') => { const r = await fn(new Request('https://x' + rota, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lojaId: 'L1', ...corpo }) }), env); return { st: r.status, ...(await r.json()) }; };
const pdv = chamar(W.pdvApi, '/api/pdv');
const mural = chamar(W.muralApi, '/api/mural');
const acertos = chamar(W.acertosMotoboy, '/api/acertos');
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const hash = (sal, pin) => crypto.createHash('sha256').update(`${sal}:${pin}`).digest('hex');
// ---------- cenário ----------
const agora = new Date(); const agoraIso = agora.toISOString();
const ontemIso = new Date(Date.now() - 86400000).toISOString();
const antigoIso = new Date(Date.now() - 90 * 86400000).toISOString();
set('lojas/L1', { nome: 'Pizzaria Teste', plano: 'pro', ativo: true, donoUid: 'dono1', fusoHorario: 'America/Sao_Paulo', repasse: { tipo: 'fixo', porEntregaCentavos: 600 } });
set('lojas/L1/equipe/dono1', { papel: 'dono', nome: 'Dono' });
set('lojas/L1/equipe/balc01', { papel: 'balcao', nome: 'Bia Lima' });
set('lojas/L1/equipe/ger01', { papel: 'balcao', nome: 'Gil', gerente: true });
set('lojas/L1/segredos/pinDono', { sal: 'sd', hash: hash('sd', '4321') });
set('lojas/L1/segredos/pinOp_ger01', { sal: 's4', hash: hash('s4', '4444') });
set('lojas/L1/entregadores/moto01', { nome: 'Ruan Moto' });
set('lojas/L1/terminais/CX1', { nome: 'Caixa 1', possuiGavetaDinheiro: true, principal: true });
set('lojas/L1/turnos/T1aaaaaa', { status: 'aberto', terminalId: 'CX1', operadorId: 'balc01', operadorNome: 'Bia Lima', numeroTurno: 3, movimentos: [], abertoEm: agoraIso, fundoTrocoCentavos: 10000 });
set('lojas/L1/publico/estado', { caixaAberto: true, turnoId: 'T1aaaaaa' });
set('lojas/L1/publico/cardapio_completo', { produtos: [
  { id: 'pizza', nome: 'Pizza', precoCentavos: 5000, grupos: [{ titulo: 'Borda', maximo: 1, opcoes: [{ nome: 'Catupiry', precoCentavos: 1000 }] }] },
  { id: 'recarga', nome: 'Recarga', precoCentavos: 0 }
] });
const movs = () => get('lojas/L1/turnos/T1aaaaaa').movimentos || [];
const zerarPin = () => { for (const k of [...DB.keys()]) if (k.includes('/segredos/pinErros_')) DB.delete(k); };
let r;

// ---------- 5) Sangria/despesa sem autorização: bloqueada no servidor; com PIN grava autorizada ----------
r = await pdv({ acao: 'lancarMovimento', turnoId: 'T1aaaaaa', tipo: 'sangria', valorCentavos: 30000, descricao: 'levado para o cofre' }, 'balc01');
conferir('sangria sem PIN: bloqueada e nada gravado', r.st === 403 && movs().length === 0, JSON.stringify(r));
zerarPin();
r = await pdv({ acao: 'lancarMovimento', turnoId: 'T1aaaaaa', tipo: 'sangria', valorCentavos: 30000, descricao: 'levado para o cofre', pin: '9999' }, 'balc01');
conferir('sangria com PIN errado: bloqueada', r.st === 403 && movs().length === 0, JSON.stringify(r));
zerarPin();
r = await pdv({ acao: 'lancarMovimento', turnoId: 'T1aaaaaa', tipo: 'sangria', valorCentavos: 30000, descricao: 'levado para o cofre', pin: '4444' }, 'balc01');
conferir('sangria com PIN do gerente: grava com autorizadoPor=pin e quem lançou', r.st === 200 && movs().length === 1 && movs()[0].autorizadoPor === 'pin' && movs()[0].por === 'balc01' && movs()[0].porNome === 'Bia Lima', JSON.stringify([r, movs()]));
r = await pdv({ acao: 'lancarMovimento', turnoId: 'T1aaaaaa', tipo: 'despesa', valorCentavos: 2500, descricao: 'botijão de gás', origem: 'conta_pix' }, 'balc01');
conferir('despesa da conta/Pix sem PIN: também bloqueada', r.st === 403 && movs().length === 1, JSON.stringify(r));
r = await pdv({ acao: 'lancarMovimento', turnoId: 'T1aaaaaa', tipo: 'despesa', valorCentavos: 2500, descricao: 'botijão de gás', origem: 'gaveta' }, 'dono1');
conferir('dono logado lança sem digitar PIN (autorizadoPor=dono)', r.st === 200 && movs()[1].autorizadoPor === 'dono', JSON.stringify(r));
r = await pdv({ acao: 'lancarMovimento', turnoId: 'T1aaaaaa', tipo: 'suprimento', valorCentavos: 2000, descricao: 'Reforço de troco (venda no caixa)', reforcoVenda: true }, 'balc01');
conferir('reforço de troco da venda: sem PIN, mas gravado e marcado', r.st === 200 && movs()[2].reforcoVenda === true, JSON.stringify(r));
// lançamento direto antigo (sem autorização) continua na conta, mas marcado nas Exceções/mural
set('lojas/L1/turnos/T1aaaaaa', { ...get('lojas/L1/turnos/T1aaaaaa'), movimentos: [...movs(),
  { tipo: 'despesa', valorCentavos: 9000, descricao: 'gelo (direto, antigo)', em: agoraIso, por: 'balc01', origem: 'gaveta' }] });

// ---------- 7) Devolução Pix parcial: saldo acumula até zerar, sem filtro de data ----------
set('lojas/L1/pedidos/pedPix01', { numeroPedido: 11, status: 'cancelado', formaPagamento: 'pix', pagamentoStatus: 'aprovado',
  totalCentavos: 10000, valorPagoCentavos: 10000, criadoEm: antigoIso, canceladoEm: antigoIso, operadorNome: 'Bia Lima' });
r = await pdv({ acao: 'devolucaoPix', pedidoId: 'pedPix01', valorCentavos: 4000, obs: 'parte 1' });
conferir('devolução Pix parcial R$ 40 de R$ 100: saldo R$ 60', r.st === 200 && r.saldoCentavos === 6000, JSON.stringify(r));
r = await pdv({ acao: 'devolucaoCliente', pedidoId: 'pedPix01', tipo: 'pix_cancelado', valorCentavos: 7000 });
conferir('devolver mais que o saldo: recusado mostrando o saldo', r.st === 400 && /60,00/.test(r.erro), JSON.stringify(r));
let exc = await pdv({ acao: 'excecoes', deMs: Date.now() - 86400000, ateMs: Date.now() + 60000 });
let filaPix = (exc.aDevolver || []).find(x => x.pedidoId === 'pedPix01');
conferir('pedido de 90 dias atrás continua na fila a devolver (sem filtro de data) com saldo visível',
  Boolean(filaPix) && filaPix.saldoCentavos === 6000 && filaPix.devolvidoCentavos === 4000, JSON.stringify(exc.aDevolver));
r = await pdv({ acao: 'devolucaoCliente', pedidoId: 'pedPix01', tipo: 'pix_cancelado', valorCentavos: 6000, obs: 'parte 2' });
conferir('segunda parte zera o saldo', r.st === 200 && r.saldoCentavos === 0 && get('lojas/L1/pedidos/pedPix01').devolucaoPix.valorCentavos === 10000
  && get('lojas/L1/pedidos/pedPix01').devolucaoPix.historico.length === 2, JSON.stringify(r));
exc = await pdv({ acao: 'excecoes', deMs: Date.now() - 86400000, ateMs: Date.now() + 60000 });
conferir('saldo zerado sai da fila', !(exc.aDevolver || []).some(x => x.pedidoId === 'pedPix01'), JSON.stringify(exc.aDevolver));

// ---------- 7) Frete da retirada entra na fila; estorno Pix manual/cartão também ----------
set('lojas/L1/pedidos/pedFrete1', { numeroPedido: 12, status: 'concluido', tipoEntrega: 'retirada', convertidoRetirada: true,
  freteCentavos: 0, freteDevolverCentavos: 700, totalCentavos: 5000, formaPagamento: 'pix', pagamentoStatus: 'aprovado', criadoEm: antigoIso });
set('lojas/L1/pedidos/pedEst01', { numeroPedido: 13, status: 'cancelado', estornado: true, formaPagamento: 'misto',
  pagamentos: [{ forma: 'pix', valorCentavos: 3000 }, { forma: 'dinheiro', valorCentavos: 2000 }], totalCentavos: 5000, criadoEm: agoraIso, canceladoEm: agoraIso });
exc = await pdv({ acao: 'excecoes', deMs: Date.now() - 86400000, ateMs: Date.now() + 60000 });
conferir('frete da retirada (R$ 7) entra na fila a devolver', (exc.aDevolver || []).some(x => x.pedidoId === 'pedFrete1' && x.tipo === 'frete_retirada' && x.saldoCentavos === 700), JSON.stringify(exc.aDevolver));
conferir('estorno PDV Pix manual entra na fila só pela parte Pix (dinheiro saiu da gaveta)',
  (exc.aDevolver || []).some(x => x.pedidoId === 'pedEst01' && x.tipo === 'estorno_manual' && x.saldoCentavos === 3000), JSON.stringify(exc.aDevolver));
r = await pdv({ acao: 'devolucaoCliente', pedidoId: 'pedFrete1', tipo: 'frete_retirada', valorCentavos: 700 });
conferir('frete devolvido zera e sai da fila', r.st === 200 && r.saldoCentavos === 0, JSON.stringify(r));

// ---------- 7) Pix divergente: aceitar diferença / devolver excesso ----------
set('lojas/L1/pedidos/pedDiv01', { numeroPedido: 14, status: 'aguardando_pagamento', formaPagamento: 'pix', totalCentavos: 5000,
  criadoEm: antigoIso, pixDivergente: { mpId: '123', pagoCentavos: 4000, esperadoCentavos: 5000, em: antigoIso } });
exc = await pdv({ acao: 'excecoes', deMs: Date.now() - 86400000, ateMs: Date.now() + 60000 });
conferir('Pix pago a menos aparece na fila mesmo antigo', (exc.aDevolver || []).some(x => x.pedidoId === 'pedDiv01' && x.tipo === 'pix_divergente_menor' && x.saldoCentavos === 1000), JSON.stringify(exc.aDevolver));
r = await pdv({ acao: 'resolverPixDivergente', pedidoId: 'pedDiv01', modo: 'aceitar' });
conferir('aceitar a diferença libera o pedido como pago', r.st === 200 && get('lojas/L1/pedidos/pedDiv01').status === 'novo'
  && get('lojas/L1/pedidos/pedDiv01').pagamentoStatus === 'aprovado', JSON.stringify(r));
set('lojas/L1/pedidos/pedDiv02', { numeroPedido: 15, status: 'aguardando_pagamento', formaPagamento: 'pix', totalCentavos: 5000,
  criadoEm: agoraIso, pixDivergente: { mpId: '124', pagoCentavos: 6500, esperadoCentavos: 5000, em: agoraIso } });
r = await pdv({ acao: 'devolucaoCliente', pedidoId: 'pedDiv02', tipo: 'pix_divergente', valorCentavos: 1000 });
conferir('Pix pago a mais: devolver parte do excesso mantém saldo', r.st === 200 && r.saldoCentavos === 500 && get('lojas/L1/pedidos/pedDiv02').status === 'aguardando_pagamento', JSON.stringify(r));
r = await pdv({ acao: 'devolucaoCliente', pedidoId: 'pedDiv02', tipo: 'pix_divergente', valorCentavos: 500 });
conferir('excesso devolvido por completo libera o pedido', r.st === 200 && r.saldoCentavos === 0 && get('lojas/L1/pedidos/pedDiv02').status === 'novo', JSON.stringify(r));

// ---------- 7) Vale em dois caixas: segundo não baixa e fica marcado ----------
set('lojas/L1/valesTroca/VT-ABC123', { valorCentavos: 5000, saldoCentavos: 5000, usos: [] });
r = await pdv({ acao: 'usarVale', codigo: 'VT-ABC123', valorCentavos: 5000, pedidoId: 'vendaCX1a' }, 'balc01');
conferir('vale no caixa 1 baixa o saldo todo', r.st === 200 && r.saldoCentavos === 0, JSON.stringify(r));
r = await pdv({ acao: 'usarVale', codigo: 'VT-ABC123', valorCentavos: 5000, pedidoId: 'vendaCX2a' }, 'ger01');
conferir('mesmo vale no caixa 2: recusado (sem saldo)', r.st === 409, JSON.stringify(r));
set('lojas/L1/pedidos/vendaCX2a', { numeroPedido: 21, status: 'concluido', canal: 'balcao', totalCentavos: 0, subtotalCentavos: 5000,
  valeTroca: 'VT-ABC123', valeTrocaAbatidoCentavos: 5000, pagamentos: [{ forma: 'vale', valorCentavos: 5000 }], criadoEm: agoraIso, operadorNome: 'Gil' });
r = await pdv({ acao: 'marcarValeErro', pedidoId: 'vendaCX2a', codigo: 'VT-ABC123', valorCentavos: 5000, erro: 'O vale não tem saldo suficiente.' }, 'ger01');
conferir('vale sem baixa fica carimbado na venda pelo servidor', r.st === 200 && get('lojas/L1/pedidos/vendaCX2a').valeErro.codigo === 'VT-ABC123', JSON.stringify(r));
exc = await pdv({ acao: 'excecoes', deMs: Date.now() - 86400000, ateMs: Date.now() + 60000 });
conferir('vale sem baixa aparece nas Exceções com o valor do desconto', (exc.valeSemBaixa || []).some(x => x.pedidoId === 'vendaCX2a' && x.valorCentavos === 5000), JSON.stringify(exc.valeSemBaixa));

// ---------- 6) Venda balcão com preço inventado: bloqueada na prévia / marcada depois ----------
const vendaOk = { canal: 'balcao', origem: 'pdv', status: 'concluido', itens: [{ produtoId: 'pizza', nome: 'Pizza', quantidade: 1, unitarioCentavos: 6000 }],
  subtotalCentavos: 6000, descontoCentavos: 0, acrescimoCentavos: 0, freteCentavos: 0, totalCentavos: 6000, pagamentos: [{ forma: 'dinheiro', valorCentavos: 6000 }] };
r = await pdv({ acao: 'conferirVenda', dados: vendaOk }, 'balc01');
conferir('venda com adicional do cardápio (R$ 50 + borda R$ 10) passa', r.st === 200 && r.ok === true, JSON.stringify(r));
r = await pdv({ acao: 'conferirVenda', dados: { ...vendaOk, itens: [{ produtoId: 'pizza', nome: 'Pizza', quantidade: 1, unitarioCentavos: 9900 }],
  subtotalCentavos: 9900, totalCentavos: 9900, pagamentos: [{ forma: 'dinheiro', valorCentavos: 9900 }] } }, 'balc01');
conferir('preço inventado acima do cardápio: divergência preco_acima', r.st === 200 && r.ok === false && r.divergencias.some(d => d.tipo === 'preco_acima'), JSON.stringify(r));
r = await pdv({ acao: 'conferirVenda', dados: { ...vendaOk, totalCentavos: 1000, pagamentos: [{ forma: 'dinheiro', valorCentavos: 1000 }] } }, 'balc01');
conferir('total menor que a soma dos itens: divergência total', r.ok === false && r.divergencias.some(d => d.tipo === 'total'), JSON.stringify(r));
r = await pdv({ acao: 'conferirVenda', dados: { ...vendaOk, pagamentos: [{ forma: 'dinheiro', valorCentavos: 1000 }] } }, 'balc01');
conferir('pagamentos não somam o total: divergência pagamentos', r.ok === false && r.divergencias.some(d => d.tipo === 'pagamentos'), JSON.stringify(r));
r = await pdv({ acao: 'conferirVenda', dados: { canal: 'balcao', status: 'concluido',
  itens: [{ produtoId: 'avulso1', nome: 'Produto avulso', quantidade: 1, unitarioCentavos: 1500 }, { produtoId: 'recarga', nome: 'Recarga', quantidade: 1, unitarioCentavos: 2000 }],
  subtotalCentavos: 3500, totalCentavos: 3500, pagamentos: [{ forma: 'pix', valorCentavos: 3500 }] } }, 'balc01');
conferir('avulso/recarga fora do cardápio ou preço livre: não bloqueia, fica naoConferido', r.ok === true && r.naoConferido.length === 2, JSON.stringify(r));
set('lojas/L1/pedidos/vendaInv1', { numeroPedido: 22, status: 'concluido', canal: 'balcao', operadorId: 'balc01', operadorNome: 'Bia Lima',
  itens: [{ produtoId: 'pizza', nome: 'Pizza', quantidade: 1, unitarioCentavos: 9900 }], subtotalCentavos: 9900, totalCentavos: 9900,
  pagamentos: [{ forma: 'dinheiro', valorCentavos: 9900 }], criadoEm: agoraIso });
r = await pdv({ acao: 'conferirVenda', pedidoId: 'vendaInv1' }, 'balc01');
conferir('venda já gravada (fila offline) fica carimbada divergente', r.ok === false && get('lojas/L1/pedidos/vendaInv1').conferenciaVenda.ok === false, JSON.stringify(r));
exc = await pdv({ acao: 'excecoes', deMs: Date.now() - 86400000, ateMs: Date.now() + 60000 });
conferir('venda divergente aparece nas Exceções', (exc.vendaDivergente || []).some(x => x.pedidoId === 'vendaInv1'), JSON.stringify(exc.vendaDivergente));
conferir('sangrias/despesas do período listadas com quem lançou e sem PIN marcado',
  (exc.sangriasDespesas || []).some(x => x.tipo === 'sangria' && x.por === 'Bia Lima' && x.comAutorizacao)
  && (exc.sangriasDespesas || []).some(x => x.descricao && x.descricao.includes('direto') && !x.comAutorizacao), JSON.stringify(exc.sangriasDespesas));

// ---------- 11/13) Dinheiro na rua completo, antigas e fundo de troco com PIN/limite ----------
set('lojas/L1/pedidos/pedRua01', { numeroPedido: 31, status: 'concluido', formaPagamento: 'dinheiro', totalCentavos: 8000, freteCentavos: 700,
  motoboyId: 'moto01', criadoEm: agoraIso, entregueEm: agoraIso, repasseMotoboyCentavos: 600 });
set('lojas/L1/pedidos/pedRua02', { numeroPedido: 32, status: 'concluido', formaPagamento: 'dinheiro', totalCentavos: 12000, freteCentavos: 700,
  motoboyId: 'moto01', criadoEm: antigoIso, entregueEm: antigoIso, repasseMotoboyCentavos: 600 });
set('lojas/L1/turnosMotoboy/moto01', { fundoTrocoCentavos: 5000, status: 'aberto' });
r = await acertos({ acao: 'listar' });
const mb = (r.entregadores || []).find(e => e.uid === 'moto01') || {};
conferir('dinheiro na rua = clientes R$ 80 + troco R$ 50 + antiga R$ 120',
  mb.dinheiroNaRuaCentavos === 25000 && mb.antigas && mb.antigas.dinheiroCentavos === 12000, JSON.stringify({ rua: mb.dinheiroNaRuaCentavos, antigas: mb.antigas }));
r = await acertos({ acao: 'fundoTroco', uid: 'moto01', centavos: 6000 }, 'balc01');
conferir('mudar troco do motoboy sem PIN: bloqueado', r.st === 403 && get('lojas/L1/turnosMotoboy/moto01').fundoTrocoCentavos === 5000, JSON.stringify(r));
zerarPin();
r = await acertos({ acao: 'fundoTroco', uid: 'moto01', centavos: 600000, pin: '4444' }, 'balc01');
conferir('troco acima de R$ 5.000 com ele: recusado mesmo com PIN', r.st === 409 && get('lojas/L1/turnosMotoboy/moto01').fundoTrocoCentavos === 5000, JSON.stringify(r));
r = await acertos({ acao: 'fundoTroco', uid: 'moto01', centavos: 4000, pin: '4444', turnoId: 'T1aaaaaa' }, 'balc01');
conferir('troco com PIN dentro do limite: grava', r.st === 200 && get('lojas/L1/turnosMotoboy/moto01').fundoTrocoCentavos === 4000, JSON.stringify(r));
r = await acertos({ acao: 'antigasPagasFora', uid: 'moto01', pin: '4444' }, 'balc01');
conferir('antigas pagas por fora: resposta mostra o dinheiro de clientes apagado', r.st === 200 && r.dinheiroClientesCentavos === 12000, JSON.stringify(r));

// ---------- 12) Mural antifraude ----------
set('lojas/L1/pedidos/pedCanc1', { numeroPedido: 41, status: 'cancelado', totalCentavos: 5000, descontoCentavos: 1000, criadoEm: agoraIso, canceladoEm: agoraIso });
set('lojas/L1/pedidos/pedDesc1', { numeroPedido: 42, status: 'concluido', totalCentavos: 4000, descontoCentavos: 1000, criadoEm: agoraIso });
for (let i = 0; i < 3; i++) set(`lojas/L1/auditoria/${Date.now() + i}`, { acao: 'PIN', operadorId: 'balc01', operadorNome: 'Bia Lima', criadoEm: agoraIso, detalhes: { autorizado: false, motivo: 'sangria' } });
set('lojas/L1/fechamentos_caixa/T0_v1', { status: 'selado', terminalId: 'CX1', diferencaCentavos: -3500, fechadoEmMs: Date.now() - 86400000 });
r = await mural({ acao: 'ver' });
const textos = (r.eventos || []).map(e => e.texto).join(' | ');
conferir('mural: sangrias/despesas do dia com quem lançou', /Hoje no caixa:.*sangria/.test(textos) && /Bia/.test(textos), textos);
conferir('mural: sangria alta em destaque', /Sangria de R\$\s?300,00/.test(textos), textos);
conferir('mural: despesa direta sem PIN em destaque', /sem PIN registrado/.test(textos), textos);
conferir('mural: cancelamento e desconto do dia agrupados', /cancelamento\(s\) hoje/.test(textos) && /desconto\(s\) hoje/.test(textos), textos);
conferir('mural: PIN errado repetido agrupado', /PIN do supervisor errado [3-9]x hoje/.test(textos), textos);
conferir('mural: quebra de ontem aparece', /Ontem o .* fechou com falta de R\$\s?35,00/.test(textos), textos);
r = await mural({ acao: 'ver' }, 'balc01');
conferir('mural antifraude não aparece para o balcão (só recados)', r.eventos === null, JSON.stringify(r.eventos));

console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
