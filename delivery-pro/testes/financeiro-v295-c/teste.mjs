// Financeiro v295 frente C: assinatura (teste soma, downgrade no próximo ciclo, estorno revoga)
// e contas a pagar (não dobra, baixa parcial com saldo, histórico).
// Rodar: node testes/financeiro-v295-c/teste.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { statusAssinatura, temPro } from '../../js/plano.js';

const DIA = 24 * 60 * 60 * 1000;
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const perto = (a, b) => Math.abs(a - b) < 5000;

// ---- Firestore de mentira (REST), com pré-condição de versão e gravação tudo-ou-nada ----
const DB = new Map(); let ver = 0;
const base = 'projects/p/databases/(default)/documents/';
const toV = v => v == null ? { nullValue: null } : v instanceof Date ? { timestampValue: v.toISOString() }
  : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : typeof v === 'string' ? { stringValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(toV) } }
  : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } };
const fromV = x => 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue
  : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? x.timestampValue
  : 'arrayValue' in x ? (x.arrayValue.values || []).map(fromV) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, y]) => [k, fromV(y)])) : null;
const norm = o => JSON.parse(JSON.stringify(o));
const set = (path, obj) => DB.set(path, { fields: norm(obj), ut: String(++ver) });
const get = path => DB.get(path) && DB.get(path).fields;
const res = (st, j) => ({ ok: st < 300, status: st, json: async () => j, text: async () => JSON.stringify(j) });
const MP = new Map(); // mpId -> pagamento do Mercado Pago de mentira
globalThis.fetch = async (url, op = {}) => {
  const u = String(url); const body = op.body ? JSON.parse(op.body) : null;
  if (u.includes('api.mercadopago.com/v1/payments/')) {
    const id = u.split('/').pop();
    return MP.has(id) ? res(200, MP.get(id)) : res(404, { message: 'not found' });
  }
  if (u.endsWith(':commit')) {
    // valida tudo antes de gravar qualquer coisa (tudo ou nada)
    for (const w of body.writes) {
      if (w.delete) continue;
      const path = (w.update ? w.update.name : w.transform.document).replace(base, '');
      const cur = DB.get(path); const pc = w.currentDocument || {};
      if (pc.exists === false && cur) return res(409, { error: 'ALREADY_EXISTS' });
      if (pc.exists === true && !cur) return res(404, { error: 'NOT_FOUND' });
      if (pc.updateTime && (!cur || cur.ut !== pc.updateTime)) return res(400, { error: 'FAILED_PRECONDITION' });
    }
    const results = [];
    for (const w of body.writes) {
      if (w.delete) { DB.delete(w.delete.replace(base, '')); results.push({}); continue; }
      if (w.transform) {
        const path = w.transform.document.replace(base, ''); const cur = DB.get(path);
        const f = { ...cur.fields };
        for (const t of w.transform.fieldTransforms) f[t.fieldPath] = [...(Array.isArray(f[t.fieldPath]) ? f[t.fieldPath] : []), ...norm(t.appendMissingElements.values.map(fromV))];
        DB.set(path, { fields: f, ut: String(++ver) }); results.push({}); continue;
      }
      const path = w.update.name.replace(base, ''); const cur = DB.get(path);
      let f = cur && w.updateMask ? { ...cur.fields } : {};
      const nf = Object.fromEntries(Object.entries(w.update.fields || {}).map(([k, v]) => [k, fromV(v)]));
      if (w.updateMask) for (const k of w.updateMask.fieldPaths) f[k] = nf[k]; else f = nf;
      const tr = [];
      for (const t of w.updateTransforms || []) {
        if (t.increment) { f[t.fieldPath] = (Number(f[t.fieldPath]) || 0) + Number(fromV(t.increment)); tr.push(toV(f[t.fieldPath])); }
        else if (t.appendMissingElements) { f[t.fieldPath] = [...(Array.isArray(f[t.fieldPath]) ? f[t.fieldPath] : []), ...t.appendMissingElements.values.map(fromV)]; tr.push({}); }
        else { f[t.fieldPath] = new Date().toISOString(); tr.push(toV(f[t.fieldPath])); }
      }
      DB.set(path, { fields: f, ut: String(++ver) }); results.push({ transformResults: tr });
    }
    return res(200, { writeResults: results });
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

// ---- Worker real, só com login falso e exportando as funções da frente C ----
let w = fs.readFileSync(new URL('../../worker/index.js', import.meta.url), 'utf8');
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now()/1000) };\n');
w += '\nexport { aplicarPagamentoSaas, contasPagarApi, firestore, calcularPagamentoAssinatura };\n';
const tmp = path.join(os.tmpdir(), 'worker-v295c.mjs');
fs.writeFileSync(tmp, w);
const W = await import(tmp);
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x', private_key: '' }) };
const fsd = await W.firestore(env);
const agora = Date.now();
const iso = ms => new Date(ms).toISOString();
let seq = 1000;
function cobranca(lojaId, plano, valorCentavos, pagExtra = {}, cobExtra = {}) {
  const mpId = String(++seq);
  const ref = `assinatura:${lojaId}:${plano}:ref${mpId}`;
  set(`cobrancasSaas/${mpId}`, { lojaId, plano, valorCentavos, ref, status: 'pendente', criadoEm: iso(agora), expiraEm: iso(agora + DIA), ...cobExtra });
  MP.set(mpId, { id: mpId, external_reference: ref, status: 'approved', transaction_amount: valorCentavos / 100, ...pagExtra });
  return mpId;
}
const aplicar = mpId => W.aplicarPagamentoSaas(env, fsd, mpId, 'token-saas');

// 1) Assinar durante o teste grátis soma os dias restantes (Essencial e Pro)
{
  const trialAte = agora + 20 * DIA;
  set('lojas/LT1', { nome: 'Teste Essencial', plano: 'teste', trialAte: iso(trialAte) });
  const r = await aplicar(cobranca('LT1', 'essencial', 4990));
  const l = get('lojas/LT1');
  conferir('teste→Essencial: pagoAte = fim do teste + 30 dias (não perde os 20 grátis)', r.pago && perto(Date.parse(l.pagoAte), trialAte + 30 * DIA), JSON.stringify(l));
  conferir('teste→Essencial: continua teste/Pro até o fim do teste, Essencial agendado', l.plano === 'teste' && l.planoPendente === 'essencial' && perto(Date.parse(l.planoPendenteEm), trialAte) && temPro(l, agora));
  conferir('depois do teste: Essencial ativo até pagoAte', statusAssinatura(l, trialAte + DIA).plano === 'essencial' && statusAssinatura(l, trialAte + DIA).ativa && !temPro(l, trialAte + DIA));

  set('lojas/LT2', { nome: 'Teste Pro', plano: 'teste', trialAte: iso(trialAte) });
  await aplicar(cobranca('LT2', 'pro', 9990));
  const l2 = get('lojas/LT2');
  conferir('teste→Pro: plano Pro com pagoAte = fim do teste + 30 dias', l2.plano === 'pro' && perto(Date.parse(l2.pagoAte), trialAte + 30 * DIA), JSON.stringify(l2));
}

// 2) Downgrade Pro→Essencial só no próximo ciclo; renovar Essencial mantém a data da troca; upgrade cancela
{
  const fimPro = agora + 20 * DIA;
  set('lojas/LD', { nome: 'Downgrade', plano: 'pro', pagoAte: iso(fimPro) });
  const mpDown = cobranca('LD', 'essencial', 4990);
  const r = await aplicar(mpDown);
  let l = get('lojas/LD');
  conferir('downgrade: continua Pro até o fim do período pago', r.pago && r.downgradeAgendado && l.plano === 'pro' && perto(Date.parse(l.planoPendenteEm), fimPro) && temPro(l, agora));
  conferir('downgrade: pagoAte = fim do Pro + 30 dias de Essencial', perto(Date.parse(l.pagoAte), fimPro + 30 * DIA));
  conferir('downgrade: depois da troca não tem Pro, mas continua ativo', !temPro(l, fimPro + DIA) && statusAssinatura(l, fimPro + DIA).ativa);
  const r2 = await aplicar(mpDown);
  conferir('mesmo pagamento de novo (webhook repetido) não soma em dobro', r2.jaAplicado && perto(Date.parse(get('lojas/LD').pagoAte), fimPro + 30 * DIA));
  await aplicar(cobranca('LD', 'essencial', 4990));
  l = get('lojas/LD');
  conferir('segundo Essencial: estende o fim e mantém a data da troca', perto(Date.parse(l.pagoAte), fimPro + 60 * DIA) && perto(Date.parse(l.planoPendenteEm), fimPro));
  await aplicar(cobranca('LD', 'pro', 9990));
  l = get('lojas/LD');
  conferir('pagou Pro de novo: troca agendada cancelada, Pro direto', l.plano === 'pro' && !l.planoPendente && perto(Date.parse(l.pagoAte), fimPro + 90 * DIA));
}

// 3) Estorno revoga o prazo (volta como estava; repetido não revoga duas vezes; com outro pagamento depois, só tira os dias dele)
{
  const fimPro = agora + 20 * DIA;
  set('lojas/LE1', { nome: 'Estorno downgrade', plano: 'pro', pagoAte: iso(fimPro) });
  const mp = cobranca('LE1', 'essencial', 4990);
  await aplicar(mp);
  MP.get(mp).status = 'refunded';
  const r = await aplicar(mp);
  const l = get('lojas/LE1');
  conferir('estorno do downgrade: volta Pro até o fim original, sem troca agendada', r.status === 'estornado' && r.revogado && l.plano === 'pro' && perto(Date.parse(l.pagoAte), fimPro) && !l.planoPendente, JSON.stringify(l));
  const r2 = await aplicar(mp);
  conferir('estorno repetido (webhook) não tira prazo de novo', r2.jaRevogado && perto(Date.parse(get('lojas/LE1').pagoAte), fimPro));

  set('lojas/LE2', { nome: 'Estorno renovação', plano: 'essencial', pagoAte: iso(agora + 10 * DIA) });
  const mpA = cobranca('LE2', 'essencial', 4990);
  await aplicar(mpA);
  const mpB = cobranca('LE2', 'essencial', 4990);
  await aplicar(mpB);
  conferir('duas renovações somam 60 dias', perto(Date.parse(get('lojas/LE2').pagoAte), agora + 70 * DIA));
  MP.get(mpA).status = 'charged_back';
  await aplicar(mpA);
  conferir('contestação da 1ª depois da 2ª: tira só os 30 dias dela', perto(Date.parse(get('lojas/LE2').pagoAte), agora + 40 * DIA), get('lojas/LE2').pagoAte);

  set('lojas/LE3', { nome: 'Estorno no teste', plano: 'teste', trialAte: iso(agora + 15 * DIA) });
  const mpT = cobranca('LE3', 'essencial', 4990);
  await aplicar(mpT);
  MP.get(mpT).status = 'refunded';
  await aplicar(mpT);
  const l3 = get('lojas/LE3');
  conferir('estorno de quem assinou no teste: volta só o teste, sem Essencial agendado', l3.plano === 'teste' && !l3.planoPendente && !l3.pagoAte, JSON.stringify(l3));
}

// 4) Cobrança pendente vencida não fica "aguardando"; valor divergente não libera nem aguarda
{
  set('lojas/LX', { nome: 'Expirada', plano: 'teste', trialAte: iso(agora + 5 * DIA) });
  const mp = cobranca('LX', 'pro', 9990, { status: 'pending' }, { criadoEm: iso(agora - 25 * 60 * 60 * 1000), expiraEm: iso(agora - 60 * 60 * 1000) });
  const r = await aplicar(mp);
  conferir('Pix pendente vencido vira expirado', r.status === 'expirado' && get(`cobrancasSaas/${mp}`).status === 'expirado');
  const mp2 = cobranca('LX', 'pro', 9990, { transaction_amount: 10 });
  const r2 = await aplicar(mp2);
  conferir('valor divergente não libera prazo e não fica aguardando', r2.status === 'divergente' && get('lojas/LX').plano === 'teste');
}

// 5) Contas a pagar: duas telas ao mesmo tempo não dobram a despesa da gaveta
const chamarContas = async (corpo, tok = 'dono1') => {
  const r = await W.contasPagarApi(new Request('https://x/api/contas-pagar', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
    body: JSON.stringify(corpo)
  }), env);
  return { st: r.status, ...(await r.json()) };
};
{
  set('lojas/LC', { nome: 'Contas', plano: 'pro', pagoAte: iso(agora + 30 * DIA), fusoHorario: 'America/Sao_Paulo' });
  set('lojas/LC/equipe/dono1', { papel: 'dono', nome: 'Rodrigo Dono' });
  set('lojas/LC/contas_pagar/c1', { descricao: 'Botijão de gás', valorCentavos: 12000, vencimento: '2026-12-30', status: 'aberta', criadoPor: 'dono1' });
  set('lojas/LC/turnos/t1', { status: 'aberto', terminalId: 'CX1', movimentos: [] });
  const pagarGaveta = pagamentoId => chamarContas({ lojaId: 'LC', acao: 'pagar', contaId: 'c1', pagamentoId, origem: 'gaveta', valorCentavos: 12000, turnoId: 't1' });
  const [a, b] = await Promise.all([pagarGaveta('pag-tela-a-0001'), pagarGaveta('pag-tela-b-0002')]);
  const conta = get('lojas/LC/contas_pagar/c1');
  const movs = get('lojas/LC/turnos/t1').movimentos;
  conferir('duas telas pagando: uma registra, a outra recebe aviso', [a, b].filter(x => x.ok).length === 1 && [a, b].some(x => x.st === 409), JSON.stringify([a, b]));
  conferir('despesa na gaveta lançada UMA vez, identificável (pagamentoId + contaPagarId)',
    movs.length === 1 && movs[0].tipo === 'despesa' && movs[0].valorCentavos === 12000
    && movs[0].contaPagarId === 'c1' && ['pag-tela-a-0001', 'pag-tela-b-0002'].includes(movs[0].pagamentoId), JSON.stringify(movs));
  conferir('conta paga com histórico (quem/forma/origem)', conta.status === 'paga' && conta.pagamentos.length === 1
    && conta.pagamentos[0].pagoPor === 'dono1' && conta.pagamentos[0].formaPagamento === 'Dinheiro' && conta.pagamentos[0].pagoDe === 'gaveta');
  const retry = await pagarGaveta(movs[0].pagamentoId);
  conferir('tentar de novo com a mesma chave: já registrado, não dobra', retry.ok && retry.jaRegistrado && get('lojas/LC/turnos/t1').movimentos.length === 1);
}

// 6) Baixa parcial mantém saldo e histórico; quitar com desconto; cancelar não apaga o histórico
{
  set('lojas/LC/contas_pagar/c2', { descricao: 'Fornecedor queijo', valorCentavos: 10000, vencimento: '2026-12-30', status: 'aberta', criadoPor: 'dono1' });
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const r1 = await chamarContas({ lojaId: 'LC', acao: 'pagar', contaId: 'c2', pagamentoId: 'pag-parcial-001', origem: 'banco', formaPagamento: 'Pix', valorCentavos: 4000, pagaEm: hoje });
  let conta = get('lojas/LC/contas_pagar/c2');
  conferir('baixa parcial: conta continua aberta faltando R$ 60,00', r1.ok && !r1.quitada && r1.saldoCentavos === 6000 && conta.status === 'aberta' && conta.saldoCentavos === 6000, JSON.stringify(r1));
  conferir('baixa parcial no histórico com quem/quando/forma', conta.pagamentos.length === 1 && conta.pagamentos[0].pagoPorNome === 'Rodrigo Dono' && conta.pagamentos[0].pagaEm === hoje && conta.pagamentos[0].formaPagamento === 'Pix');
  const r2 = await chamarContas({ lojaId: 'LC', acao: 'pagar', contaId: 'c2', pagamentoId: 'pag-parcial-002', origem: 'banco', formaPagamento: 'Boleto', valorCentavos: 5000, pagaEm: hoje, quitar: true });
  conta = get('lojas/LC/contas_pagar/c2');
  conferir('quitar com desconto: paga, desconto de R$ 10,00 registrado, histórico com as 2 baixas',
    r2.quitada && conta.status === 'paga' && conta.descontoCentavos === 1000 && conta.pagamentos.length === 2 && conta.pagaValorCentavos === 9000, JSON.stringify(conta));

  set('lojas/LC/contas_pagar/c3', { descricao: 'Aluguel', valorCentavos: 150000, vencimento: '2026-12-30', status: 'aberta', criadoPor: 'dono1' });
  await chamarContas({ lojaId: 'LC', acao: 'pagar', contaId: 'c3', pagamentoId: 'pag-parcial-003', origem: 'cofre', valorCentavos: 50000, pagaEm: hoje });
  const rc = await chamarContas({ lojaId: 'LC', acao: 'cancelar', contaId: 'c3' });
  conta = get('lojas/LC/contas_pagar/c3');
  conferir('cancelar depois de baixa parcial: histórico continua guardado', rc.ok && conta.status === 'cancelada' && conta.pagamentos.length === 1 && conta.pagamentos[0].valorCentavos === 50000);

  set('lojas/LEss', { nome: 'Essencial', plano: 'essencial', pagoAte: iso(agora + 30 * DIA) });
  set('lojas/LEss/equipe/dono1', { papel: 'dono', nome: 'Dono' });
  set('lojas/LEss/contas_pagar/c1', { descricao: 'X', valorCentavos: 1000, vencimento: '2026-12-30', status: 'aberta', criadoPor: 'dono1' });
  const rEss = await chamarContas({ lojaId: 'LEss', acao: 'pagar', contaId: 'c1', pagamentoId: 'pag-ess-000001', origem: 'banco', valorCentavos: 1000, pagaEm: hoje });
  conferir('Essencial não paga conta pelo servidor (recurso Pro)', rEss.st === 403, JSON.stringify(rEss));
}

console.log(`\n${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
