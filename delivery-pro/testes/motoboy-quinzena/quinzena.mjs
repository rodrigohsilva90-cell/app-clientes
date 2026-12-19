// Pagamento do motoboy em dinheiro: todo dia x a cada 15 dias. Numa cópia local (emulador do Firestore + Worker 233). Nada em produção.
// Uso (na pasta sim): node --import ./stubs/registrar.mjs quinzena.mjs
// ---------- Relógio de mentira: cada passo acontece no dia/hora da simulação ----------
const RealDate = Date; let OFF = 0;
class FakeDate extends RealDate {
  constructor(...a) { if (!a.length) super(RealDate.now() + OFF); else super(...a); }
  static now() { return RealDate.now() + OFF; }
}
globalThis.Date = FakeDate;
const relogio = (iso) => { OFF = RealDate.parse(iso) - RealDate.now(); };
relogio('2026-12-01T17:00:00-03:00');

const { env, db, tokenEquipe } = await import('./ambiente.mjs');
const { Timestamp } = await import('firebase/firestore');
const { writeFileSync } = await import('node:fs');
const { AppState } = await import('./stubs/router.mjs');
const APP = process.env.APP || './app';
const { calcularResumo } = await import(`${APP}/js/turno.js`);
const { montarFluxo } = await import(`${APP}/js/contas-pagar.js`);
const worker = (await import(process.env.WORKER || './worker.mjs')).default;

const LOJA = 'lquinz01', SLUG = 'pizzaria-quinzena';
const REP = { tipo: 'fixo', porEntregaCentavos: 700, diariaCentavos: 3000, metaEntregas: 5, bonusMetaCentavos: 1000 };
const M = { ana: 'motoAna01', bia: 'motoBia01', cid: 'motoCid01' };
const NOME = { motoAna01: 'Ana', motoBia01: 'Bia', motoCid01: 'Cid' };
const reais = (c) => (c == null ? '—' : `R$ ${(c / 100).toFixed(2).replace('.', ',')}`);
const dd = (n) => String(n).padStart(2, '0');
const dia = (d) => `2026-12-${dd(d)}`;
const hora = (d, h) => `${dia(d)}T${h}:00-03:00`;

// ---------- registro ----------
const conf = [], achados = [], log = [];
const passo = (t) => { log.push(t); console.log('•', t); };
function conferir(grupo, nome, esperado, obtido, nota = '') {
  const ok = esperado === obtido;
  conf.push({ grupo, nome, esperado, obtido, ok, nota });
  const f = (v) => (typeof v === 'number' ? reais(v) : String(v));
  console.log(`${ok ? '✅' : '❌'} [${grupo}] ${nome}: esperado ${f(esperado)} · sistema ${f(obtido)}${nota ? ` (${nota})` : ''}`);
  return ok;
}

// ---------- Worker ----------
let ip = 0;
async function chamar(caminho, corpo, uid) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': `200.30.${Math.floor(++ip / 250)}.${ip % 250}` };
  if (uid) headers.Authorization = `Bearer ${await tokenEquipe(uid)}`;
  const pend = [];
  const resp = await worker.fetch(new Request(`https://dp.local${caminho}`, { method: 'POST', headers, body: JSON.stringify({ lojaId: LOJA, ...corpo }) }), env, { waitUntil: (p) => pend.push(p), passThroughOnException() {} });
  await Promise.allSettled(pend);
  const t = await resp.text(); let json; try { json = JSON.parse(t); } catch (_) { json = t; }
  return { status: resp.status, json };
}
const api = async (caminho, corpo, uid = 'dono01', ok = true) => {
  const r = await chamar(caminho, corpo, uid);
  if (ok && r.status >= 300) throw new Error(`${caminho} ${corpo.acao || ''} → ${r.status} ${JSON.stringify(r.json)}`);
  return r;
};
const acertos = (corpo, ok = true) => api('/api/acertos', corpo, 'dono01', ok);

// ---------- sementes ----------
async function semear() {
  await db.limpar();
  await db.gravar(`slugs/${SLUG}`, { lojaId: LOJA, ativo: true });
  await db.gravar(`lojas/${LOJA}`, { nome: 'Pizzaria Quinzena', slug: SLUG, donoUid: 'dono01', plano: 'pro', ativo: true, fusoHorario: 'America/Sao_Paulo',
    localizacao: { lat: -23.55, lng: -46.63 }, frete: { modo: 'gratis' }, repasse: REP, taxaPagamentoPct: 0 });
  await db.gravar(`lojas/${LOJA}/publico/cardapio_completo`, { produtos: [{ id: 'p_pizza', nome: 'Pizza', precoCentavos: 100 }] });
  await db.gravar(`lojas/${LOJA}/publico/estado`, { caixaAberto: false });
  await db.gravar(`lojas/${LOJA}/equipe/dono01`, { papel: 'dono', nome: 'Douglas' });
  for (const t of ['CX1', 'CX2']) await db.gravar(`lojas/${LOJA}/terminais/${t}`, { nome: t, possuiGavetaDinheiro: true });
  for (const uid of Object.values(M)) await db.gravar(`lojas/${LOJA}/entregadores/${uid}`, { nome: NOME[uid], ativo: true });
}

// ---------- livro-caixa independente ----------
const gaveta = {};             // turnoId -> dinheiro físico
const comMoto = {};            // uid -> dinheiro de clientes com ele
const trocoCom = {};           // uid -> troco com ele
const turnosDoDia = {};        // d -> { CX1: turnoId, CX2?: turnoId }
const turnoInfo = {};
let seqPed = 0, numero = 0;

async function abrirCaixa(d, cx, h = '17:50', principal = true) {
  relogio(hora(d, h));
  const id = `turno${cx}d${dd(d)}`;
  await db.gravar(`lojas/${LOJA}/turnos/${id}`, { status: 'aberto', fundoTrocoCentavos: 10000, movimentos: [], abertoEm: new Date(), terminalId: cx, operadorNome: 'Rita', numeroTurno: d });
  if (principal) await db.gravar(`lojas/${LOJA}/publico/estado`, { caixaAberto: true, turnoId: id });
  gaveta[id] = 10000; turnoInfo[id] = { d, cx };
  (turnosDoDia[d] = turnosDoDia[d] || {})[cx] = id;
  return id;
}
async function vendaBalcao(turnoId, valor) {
  const id = `ped${dd(++seqPed)}balc`;
  await db.gravar(`lojas/${LOJA}/pedidos/${id}`, { numeroPedido: ++numero, status: 'concluido', tipoEntrega: 'retirada', origem: 'pdv', canal: 'balcao', clienteNome: 'Balcão',
    itens: [{ produtoId: 'p_pizza', nome: 'Pizza', quantidade: 1, unitarioCentavos: valor }], subtotalCentavos: valor, freteCentavos: 0, descontoCentavos: 0, totalCentavos: valor,
    formaPagamento: 'dinheiro', pagamentos: [{ forma: 'dinheiro', valorCentavos: valor }], turnoId, criadoEm: new Date(), entregueEm: new Date(), operadorId: 'dono01' });
  gaveta[turnoId] += valor;
}
// Corrida já entregue (com o que o app grava na baixa e no /api/fidelidade/carimbar)
async function corrida(uid, turnoId, quando, { forma = 'dinheiro', total = 5000, fim = 'concluido' } = {}) {
  relogio(quando);
  const id = `ped${String(++seqPed).padStart(4, '0')}${uid.slice(4, 7)}`;
  const agora = new Date();
  const pago = forma === 'pix';
  const base = { numeroPedido: ++numero, tipoEntrega: 'entrega', origem: 'site', canal: 'vitrine', clienteNome: 'Cliente', enderecoPartes: { bairro: 'Centro', rua: 'Rua A', numero: '1' },
    itens: [{ produtoId: 'p_pizza', nome: 'Pizza', quantidade: 1, unitarioCentavos: total - 600 }], subtotalCentavos: total - 600, freteCentavos: 600, descontoCentavos: 0, totalCentavos: total,
    formaPagamento: forma === 'cartao' ? 'cartao_entrega' : forma, ...(pago ? { pagamentoStatus: 'aprovado' } : {}), turnoId, motoboyId: uid, motoboyNome: NOME[uid], distanciaKm: 3,
    criadoEm: new Date(agora.getTime() - 40 * 60000), aceitoEm: new Date(agora.getTime() - 38 * 60000), saiuParaEntregaEm: new Date(agora.getTime() - 15 * 60000), repasseMotoboyCentavos: 700 };
  let dados;
  if (fim === 'concluido') dados = { ...base, status: 'concluido', entregueEm: agora, contabilizadoEm: agora, freteEstado: 'frete_devido', repasseMotoboyStatus: 'pendente_acerto', dataOperacional: agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) };
  else if (fim === 'ocorrencia') dados = { ...base, status: 'ocorrencia', entregueEm: agora, justificativaBaixa: 'Cliente ausente' };
  else dados = { ...base, status: 'cancelado', canceladoEm: agora, manterRepasse: true, motivoCancelamento: 'Cliente desistiu com o motoboy na rua' };
  await db.gravar(`lojas/${LOJA}/pedidos/${id}`, dados);
  if (fim === 'concluido' && forma === 'dinheiro') comMoto[uid] = (comMoto[uid] || 0) + total;
  return id;
}
async function enviarTroco(d, uid, turnoId, h = '18:00', valor = 3000) {
  relogio(hora(d, h));
  const r = await acertos({ acao: 'enviarTroco', uid, centavos: valor, turnoId, terminalId: turnoInfo[turnoId].cx });
  gaveta[turnoId] -= valor; trocoCom[uid] = (trocoCom[uid] || 0) + valor;
  return r;
}
const encerrar = async (uid) => api('/api/motoboy/turno', { acao: 'encerrar' }, uid);
async function acerto(uid, turnoId, pagarAgora, ok = true) {
  const r = await acertos({ acao: 'confirmar', uid, pagarAgora, periodo: 'semana', turnoId, terminalId: turnoId ? turnoInfo[turnoId].cx : undefined, pin: '' }, ok);
  if (r.status < 300) {
    const res = r.json.resumo;
    gaveta[turnoId] += res.devolverCentavos - (pagarAgora === 'dinheiro' ? res.receberCentavos : 0);
    comMoto[uid] = 0; trocoCom[uid] = 0;
  }
  return r;
}

// ---------- fechamento (igual a js/turno.js fecharCaixa + calcularLucro) ----------
AppState.lojaId = LOJA;
const pedidosTodos = async () => (await db.listar(`lojas/${LOJA}/pedidos`)).map(p => ({ ...p,
  criadoEm: p.criadoEm ? Timestamp.fromDate(new RealDate(p.criadoEm)) : p.criadoEm, entregueEm: p.entregueEm ? Timestamp.fromDate(new RealDate(p.entregueEm)) : p.entregueEm }));
const fechamentos = {};
async function fechar(turnoId, h) {
  const { d, cx } = turnoInfo[turnoId];
  relogio(h);
  AppState.lojaDados = await db.ler(`lojas/${LOJA}`);
  const tu = await db.ler(`lojas/${LOJA}/turnos/${turnoId}`);
  const pedidos = (await pedidosTodos()).filter(p => p.turnoId === turnoId);
  const estado = { turnoId, terminalId: cx, abertoEm: Timestamp.fromDate(new RealDate(tu.abertoEm)), numeroTurno: tu.numeroTurno, fundoTrocoCentavos: tu.fundoTrocoCentavos,
    movimentos: (tu.movimentos || []).map(m => ({ ...m, em: m.em ? Timestamp.fromDate(new RealDate(m.em)) : m.em })), versaoFechamento: (Number(tu.versao) || 0) + 1 };
  const r = calcularResumo(pedidos, estado);
  const hist = (await acertos({ acao: 'historico' })).json.acertos || [];
  const desde = new RealDate(tu.abertoEm).getTime();
  const diariasBonus = hist.filter(a => a.confirmadoEm && (a.turnoId ? a.turnoId === turnoId : new RealDate(a.confirmadoEm).getTime() >= desde))
    .reduce((a, x) => a + (Number(x.diariaCentavos) || 0) + (Number(x.bonusCentavos) || 0), 0);
  const saldo = r.totalCentavos - r.corridasMotoboyCentavos - diariasBonus - r.despesasCentavos;
  const contado = r.dinheiroEsperadoCentavos;
  const versao = estado.versaoFechamento;
  const fundoManter = Math.min(r.fundoTrocoCentavos, contado);
  const snapshot = { snapshotId: `${turnoId}-v${versao}`, versao, chave: `${turnoId}_v${versao}`, terminalId: cx, numeroTurno: d, abriu: 'Rita', fechou: 'Rita',
    abertoEmMs: desde, fechadoEmMs: Date.now(), contadoCentavos: contado, esperadoCentavos: r.dinheiroEsperadoCentavos, diferencaCentavos: 0,
    fundoInicialCentavos: r.fundoTrocoCentavos, fundoMantidoCentavos: fundoManter, retiradaCentavos: Math.max(0, contado - fundoManter),
    faturamentoCentavos: r.totalCentavos, canais: r.canais, consumoInternoCentavos: 0, taxaServicoCentavos: 0, trocoTransitoCentavos: r.trocoTransitoCentavos || 0, saidasContaCentavos: 0,
    despesasCentavos: r.despesasCentavos || 0, sangriasCentavos: r.sangriasCentavos || 0, suprimentosCentavos: r.suprimentosCentavos || 0, pagamentosEquipeCentavos: r.pagamentosEquipeCentavos || 0,
    acertosPendentes: false, ocorrencias: [], justificativa: null, tentativasContagem: 1, cedulas: null, checklist: true,
    quantidade: r.quantidade, ticketMedioCentavos: r.ticketMedioCentavos, cancelados: r.cancelados, pedidosComOcorrencia: r.ocorrencias, baixasLonge: [],
    entregas: r.entregas, retiradas: r.retiradas, pedidosSite: r.porCanal.vitrine, pedidosBalcao: r.porCanal.balcao, topProdutos: [], pedidosTransferidos: [], pendenciasTroco: [], provisaoCorridasCentavos: 0 };
  const financeiro = { saldoLiquidoCentavos: saldo, corridasCentavos: r.corridasMotoboyCentavos, diariasBonusCentavos: diariasBonus, despesasCentavos: r.despesasCentavos, taxasCentavos: 0, taxaPct: 0, semDiarias: false };
  // 19/12: como o app faz, a contagem confirmada é registrada antes de selar (contagem cega blindada)
  await api('/api/pdv', { acao: 'registrarContagem', terminalId: cx, turnoId, contadoCentavos: contado, tentativas: 1 }, 'dono01', false);
  const sel = await api('/api/pdv', { acao: 'selarFechamento', terminalId: cx, turnoId, snapshot, resumo: r, financeiro }, 'dono01', false);
  const est = await db.ler(`lojas/${LOJA}/publico/estado`);
  if (est && est.turnoId === turnoId) await db.gravar(`lojas/${LOJA}/publico/estado`, { caixaAberto: false, turnoId: null, ultimoTurnoId: turnoId });
  const fc = await db.ler(`lojas/${LOJA}/fechamentos_caixa/${turnoId}_v${versao}`);
  fechamentos[turnoId] = { r, diariasBonus, saldo, sel: sel.json, divergente: fc && fc.divergente, diferencas: fc && fc.conferenciaServidor && fc.conferenciaServidor.diferencas };
  conferir('Caixa', `dia ${dd(d)} ${cx}: dinheiro esperado na gaveta`, gaveta[turnoId], r.dinheiroEsperadoCentavos, 'livro independente');
  conferir('Caixa', `dia ${dd(d)} ${cx}: servidor confere o fechamento`, false, Boolean(fc && fc.divergente), fc && fc.divergente ? JSON.stringify(fc.conferenciaServidor.diferencas) : '');
  return fechamentos[turnoId];
}

// ================================ ROTEIRO DE 15 DIAS ================================
// Mesma agenda para os 3 motoboys: Ana recebe todo dia em dinheiro, Bia presta contas todo dia e recebe a cada 15 dias,
// Cid fica 15 dias sem acerto (guarda o dinheiro dos clientes e o troco) e acerta e recebe tudo no dia 15.
const F = (forma, total) => ({ forma, total });
const AGENDA = {
  1: { c: [['19:10', F('dinheiro', 5500)], ['20:00', F('pix', 4800)], ['21:30', F('dinheiro', 7200)]] },
  2: { c: [['19:00', F('dinheiro', 6000)], ['19:40', F('cartao', 5000)], ['20:30', F('pix', 4500)], ['22:00', F('dinheiro', 3900)]] },
  3: { folga: true },
  4: { c: [['19:00', F('dinheiro', 5000)], ['19:30', F('pix', 5000)], ['20:10', F('dinheiro', 6200)], ['21:00', F('cartao', 4400)], ['22:15', F('dinheiro', 5800)]] }, // bate a meta de 5
  5: { c: [['19:20', F('dinheiro', 5100)], ['20:40', F('pix', 4700)]], ocorrencia: '21:30' },
  6: { c: [['19:00', F('dinheiro', 4600)], ['20:00', F('dinheiro', 5300)], ['21:00', F('pix', 6100)]], canceladoNaRua: '22:00' },
  7: { c: [['21:00', F('dinheiro', 5000)], ['22:00', F('pix', 5000)], ['23:00', F('dinheiro', 5500)], ['23:40', F('dinheiro', 6000)], ['+00:10', F('dinheiro', 4800)], ['+00:30', F('pix', 5200)]], madrugada: true }, // 6 entregas no turno, 2 depois da meia-noite
  8: { folga: true, lojaFechada: true },
  9: { c: [] }, // veio, levou troco, não saiu nenhuma entrega
  10: { c: [['19:00', F('dinheiro', 5000)], ['20:00', F('dinheiro', 4000)], ['21:00', F('pix', 5500)]], doisCaixas: true },
  11: { c: [['19:00', F('dinheiro', 5200)], ['20:00', F('cartao', 4800)], ['21:00', F('dinheiro', 6600)]] },
  12: { c: [['19:00', F('dinheiro', 5000)], ['20:00', F('dinheiro', 5000)], ['21:00', F('pix', 5000)]], caixaFechaAntes: true },
  13: { c: [['19:00', F('dinheiro', 4900)], ['20:00', F('pix', 5100)], ['21:00', F('dinheiro', 5300)]] },
  14: { c: [['19:00', F('dinheiro', 5000)], ['19:50', F('dinheiro', 5000)], ['20:40', F('pix', 5000)], ['21:30', F('cartao', 5000)]] },
  15: { c: [['19:00', F('dinheiro', 5500)], ['20:00', F('pix', 4500)], ['21:00', F('dinheiro', 6000)]] },
};
// O que o dono espera pagar (conta feita à mão, por TURNO de trabalho: o turno da madrugada do dia 7 é um turno só)
const ESP = { corridas: 0, diarias: 0, bonus: 0 };
for (const [d, a] of Object.entries(AGENDA)) {
  if (a.folga) continue;
  const entregas = a.c.length;
  const pagas = entregas + (a.ocorrencia ? 1 : 0) + (a.canceladoNaRua ? 1 : 0);
  ESP.corridas += pagas * 700; ESP.diarias += 3000; if (entregas >= 5) ESP.bonus += 1000;
}
const ESP_TOTAL = ESP.corridas + ESP.diarias + ESP.bonus;
const ESP_SEM_DIA9 = ESP_TOTAL - 3000; // se o dono não paga diária no dia sem entrega

await semear();
relogio(hora(1, '17:00'));
await acertos({ acao: 'equipeFreq', pessoaId: M.ana, nome: 'Ana', tipo: 'motoboy', freq: 'dia', formaPagamento: 'dinheiro' });
await acertos({ acao: 'equipeFreq', pessoaId: M.bia, nome: 'Bia', tipo: 'motoboy', freq: 'quinzena', formaPagamento: 'dinheiro' });
await acertos({ acao: 'equipeFreq', pessoaId: M.cid, nome: 'Cid', tipo: 'motoboy', freq: 'quinzena', formaPagamento: 'dinheiro' });

const pagoAna = []; const guardadoBia = []; const extras = {}; const pendentes = [];
for (let d = 1; d <= 15; d++) {
  const a = AGENDA[d];
  if (a.lojaFechada) { passo(`Dia ${dd(d)}: loja fechada (folga de todos).`); continue; }
  const cx1 = await abrirCaixa(d, 'CX1');
  let cx2 = null;
  if (a.doisCaixas) cx2 = await abrirCaixa(d, 'CX2', '17:55', false);
  relogio(hora(d, '18:05')); await vendaBalcao(cx1, 12000);
  // Acerto que ficou do dia anterior (o caixa tinha fechado antes): feito na abertura, antes do troco novo
  for (const uid of pendentes.splice(0)) {
    const r = await acerto(uid, cx1, uid === M.ana ? 'dinheiro' : null);
    const res = r.json.resumo;
    (uid === M.ana ? pagoAna : guardadoBia).push({ d: d - 1, feitoNoDia: d, receber: res.receberCentavos, diaria: res.diariaCentavos, bonus: res.bonusCentavos, corridas: res.somaCorridasCentavos, entregas: res.entregas, dias: res.diasDiaria, devolver: res.devolverCentavos });
  } await vendaBalcao(cx1, 8000);
  if (cx2) await vendaBalcao(cx2, 9000);
  if (a.folga) { passo(`Dia ${dd(d)}: motoboys de folga; só balcão.`); await fechar(cx1, hora(d, '23:50')); continue; }
  // Troco: Ana e Bia todo dia; Cid só no dia 1 (fica com ele os 15 dias)
  const trocoCx = cx2 || cx1;
  await enviarTroco(d, M.ana, trocoCx); await enviarTroco(d, M.bia, trocoCx);
  if (d === 1) await enviarTroco(d, M.cid, cx1);
  for (const uid of Object.values(M)) {
    for (const [h, f] of a.c) {
      const quando = h.startsWith('+') ? hora(d + 1, h.slice(1)) : hora(d, h);
      await corrida(uid, cx1, quando, f);
    }
    if (a.ocorrencia) await corrida(uid, cx1, hora(d, a.ocorrencia), { fim: 'ocorrencia' });
    if (a.canceladoNaRua) await corrida(uid, cx1, hora(d, a.canceladoNaRua), { fim: 'cancelado' });
  }
  const hAcerto = a.madrugada ? hora(d + 1, '00:40') : hora(d, '23:40');
  const hFecha = a.madrugada ? hora(d + 1, '00:50') : hora(d, '23:55');
  if (a.caixaFechaAntes) {
    // O caixa fecha às 22:30 com os motoboys ainda na rua; o acerto fica para o dia seguinte
    await fechar(cx1, hora(d, '22:30'));
    relogio(hora(d, '23:40'));
    for (const uid of [M.ana, M.bia]) {
      await encerrar(uid);
      const r = await acerto(uid, null, uid === M.ana ? 'dinheiro' : null, false);
      conferir('Caixa fechado', `dia ${dd(d)} ${NOME[uid]}: acerto com o caixa fechado é recusado`, 409, r.status, r.json && r.json.erro);
      pendentes.push(uid);
    }
    continue;
  }
  relogio(hAcerto);
  for (const uid of [M.ana, M.bia]) {
    await encerrar(uid);
    const r = await acerto(uid, cx1, uid === M.ana ? 'dinheiro' : null);
    const res = r.json.resumo;
    (uid === M.ana ? pagoAna : guardadoBia).push({ d, receber: res.receberCentavos, diaria: res.diariaCentavos, bonus: res.bonusCentavos, corridas: res.somaCorridasCentavos, entregas: res.entregas, dias: res.diasDiaria, devolver: res.devolverCentavos });
  }
  // Antecipação: no dia 10 o dono adianta R$ 100,00 do que a Bia já tem guardado (antes do dia combinado)
  if (d === 10) {
    const rA = await acertos({ acao: 'equipePagar', pessoaId: M.bia, pagoComo: 'dinheiro', valorCentavos: 10000, turnoId: cx1, terminalId: 'CX1' }, false);
    extras.antecipacao = { status: rA.status, erro: rA.json.erro || null };
    if (rA.status < 300) { gaveta[cx1] -= 10000; extras.antecipado = 10000; }
  }
  if (cx2) await fechar(cx2, hFecha);
  if (d < 15) await fechar(cx1, hFecha);
  else extras.cx15 = cx1;
}

// ================================ DIA 15: PAGAMENTO DA QUINZENA ================================
const cx15 = extras.cx15;
relogio(hora(15, '23:45'));
const listaAntes = (await acertos({ acao: 'equipeLista' })).json;
const pBia = listaAntes.pessoas.find(p => p.id === M.bia);
const somaBia = guardadoBia.reduce((a, x) => a + x.receber, 0);
conferir('Antecipar', 'dono adianta R$ 100,00 à Bia no dia 10 (antes do dia combinado)', 200, extras.antecipacao.status, extras.antecipacao.erro || '');
conferir('Bia (quinzena)', '"A pagar" é a soma dos acertos diários menos o adiantado', somaBia - (extras.antecipado || 0), pBia.aPagarCentavos);
const extBia = (await api('/api/motoboy/turno', {}, M.bia)).json;
conferir('Bia (quinzena)', 'app da Bia mostra o mesmo "A pagar"', somaBia - (extras.antecipado || 0), extBia.aPagarCentavos);
extras.guardadoListaBia = (extBia.guardadoLista || []).length;
// Antes: gaveta com pouco dinheiro? (o caixa tem o fundo + vendas + o que os motoboys devolveram hoje)
const saldoAntes = gaveta[cx15];
passo(`Dia 15: gaveta do CX1 tem ${reais(saldoAntes)} (livro independente); Bia tem ${reais(pBia.aPagarCentavos)} a receber.`);
// 1) Tenta pagar a Bia inteira com a gaveta (pode não ter dinheiro)
let rB = await acertos({ acao: 'equipePagar', pessoaId: M.bia, pagoComo: 'dinheiro', turnoId: cx15, terminalId: 'CX1' }, false);
extras.biaTentativa1 = { status: rB.status, erro: rB.json.erro || null };
if (rB.status >= 300) {
  // Pagamento em duas partes: o que a gaveta tem agora, e o resto depois de um reforço
  const parte1 = Math.max(0, gaveta[cx15] - 5000);
  const r1 = await acertos({ acao: 'equipePagar', pessoaId: M.bia, pagoComo: 'dinheiro', valorCentavos: parte1, turnoId: cx15, terminalId: 'CX1' });
  gaveta[cx15] -= parte1;
  extras.biaParcial = { valor: parte1, status: r1.status };
  const pedParcial = (await db.listar(`lojas/${LOJA}/pedidos`)).filter(p => p.motoboyId === M.bia && p.repasseMotoboyStatus === 'a_pagar').length;
  extras.biaCorridasAindaAPagarDepoisDaParcial = pedParcial;
  const contaP = await db.ler(`lojas/${LOJA}/equipeConta/${M.bia}`);
  const extP = (await api('/api/motoboy/turno', {}, M.bia)).json;
  conferir('Pagamento em parte', 'depois de pagar só uma parte, o app da Bia ainda lista os dias guardados', guardadoBia.length, (extP.guardadoLista || []).length, `faltam ${reais(extP.aPagarCentavos)}`);
  conferir('Pagamento em parte', 'o ciclo da quinzena não recomeça com um pagamento em parte', 'sem data', contaP.ultimoPagamentoEm ? 'recomeçou' : 'sem data', 'senão o aviso do resto vai para daqui a 15 dias');
  // Reforço da gaveta (suprimento) e o resto
  const t = await db.ler(`lojas/${LOJA}/turnos/${cx15}`);
  await db.atualizar(`lojas/${LOJA}/turnos/${cx15}`, { movimentos: [...(t.movimentos || []), { tipo: 'suprimento', valorCentavos: 50000, descricao: 'Reforço do cofre', em: new Date(), por: 'dono01' }] });
  gaveta[cx15] += 50000;
  rB = await acertos({ acao: 'equipePagar', pessoaId: M.bia, pagoComo: 'dinheiro', turnoId: cx15, terminalId: 'CX1' });
  gaveta[cx15] -= rB.json.pagamento.valorCentavos;
} else gaveta[cx15] -= rB.json.pagamento.valorCentavos;
const contaBia = await db.ler(`lojas/${LOJA}/equipeConta/${M.bia}`);
conferir('Bia (quinzena)', '"A pagar" zera depois de pagar', 0, Number(contaBia.aPagarCentavos) || 0);
const pagsBia = (await db.listar(`lojas/${LOJA}/equipePagamentos`)).filter(p => p.pessoaId === M.bia);
conferir('Bia (quinzena)', 'total pago à Bia = soma dos dias', somaBia, pagsBia.reduce((a, p) => a + p.valorCentavos, 0));
const entregasBia = guardadoBia.reduce((a, x) => a + x.entregas, 0);
extras.entregasNosPagamentosBia = pagsBia.map(p => p.entregas || 0);
const corridasBia = (await db.listar(`lojas/${LOJA}/pedidos`)).filter(p => p.motoboyId === M.bia);
conferir('Pagamento em parte', 'entregas que os pagamentos da Bia cobrem (Já recebido)', entregasBia, pagsBia.reduce((a, p) => a + (p.entregas || 0), 0), `por pagamento: ${pagsBia.map(p => p.entregas || 0).join(' + ')}`);
conferir('Bia (quinzena)', 'todas as corridas da Bia ficam "pagas"', corridasBia.length, corridasBia.filter(p => p.repasseMotoboyStatus === 'pago').length);

// 2) Cid: 15 dias sem acerto. Encerra e acerta tudo de uma vez, pagando em dinheiro
// Presença do Cid no dia 9 (veio e não teve entrega): o dono marca no dia 15, digitando 09/12.
// Por engano marca também o dia 03 (folga) e tira em seguida.
if (process.env.PRESENCA !== '0') {
  const rP = await acertos({ acao: 'presenca', uid: M.cid, dia: dia(9) }, false);
  conferir('Presença', 'dono marca a presença do Cid em 09/12 (sem entrega)', 200, rP.status, rP.json.erro || '');
  const rE = await acertos({ acao: 'presenca', uid: M.cid, dia: dia(3) }, false);
  const rT = await acertos({ acao: 'presenca', uid: M.cid, dia: dia(3), remover: true }, false);
  conferir('Presença', 'marcar e tirar a presença de 03/12 (engano)', '200/200', `${rE.status}/${rT.status}`);
  const rJ = await acertos({ acao: 'presenca', uid: M.ana, dia: dia(9) }, false);
  conferir('Presença', 'presença da Ana em 09/12 (já paga) é recusada', 409, rJ.status, rJ.json.erro || '');
  const rC = await acertos({ acao: 'presenca', uid: M.cid, dia: dia(14) }, false);
  conferir('Presença', 'presença num dia com entrega não paga diária a mais', 200, rC.status);
  const rF = await acertos({ acao: 'presenca', uid: M.cid, dia: dia(16) }, false);
  conferir('Presença', 'presença num dia que ainda não chegou é recusada', 400, rF.status, rF.json.erro || '');
}
const previaCid = (await acertos({ acao: 'previa', uid: M.cid, periodo: 'semana' })).json;
extras.presencasCid = previaCid.presencasSemEntrega;
extras.previaCid = { dias: previaCid.diasTrabalhados, diasDiaria: previaCid.diasDiaria, diasBonus: previaCid.diasBonus, corridas: previaCid.somaCorridasCentavos, diaria: previaCid.diariaCentavos, bonus: previaCid.bonusCentavos, receber: previaCid.receberCentavos, dinheiro: previaCid.dinheiroRecebidoCentavos, troco: previaCid.fundoTrocoCentavos };
conferir('Cid (15 dias sem acerto)', 'dinheiro de clientes que ele tem que devolver', comMoto[M.cid], previaCid.dinheiroRecebidoCentavos);
conferir('Cid (15 dias sem acerto)', 'troco do dia 1 que ele tem que devolver', trocoCom[M.cid], previaCid.fundoTrocoCentavos);
await encerrar(M.cid);
const rCid = await acerto(M.cid, cx15, 'dinheiro', false);
extras.cidAcerto = { status: rCid.status, erro: rCid.json.erro || null, receber: rCid.json.resumo && rCid.json.resumo.receberCentavos };
// Fecha o caixa do dia 15
relogio(hora(15, '23:59'));
await fechar(cx15, hora(15, '23:59'));

// ================================ CONFERÊNCIAS ================================
const somaAna = pagoAna.reduce((a, x) => a + x.receber, 0);
const somaCid = extras.cidAcerto.receber || 0;
conferir('Comparação', 'Ana (paga todo dia) = Bia (paga em 15 dias)', somaAna, somaBia);
conferir('Comparação', 'Bia (prestou contas todo dia) = Cid (acerto único)', somaBia, somaCid, 'mesma agenda de entregas');
conferir('Conta do dono', 'Ana: total que o dono espera pagar (por turno)', ESP_TOTAL, somaAna, `${reais(ESP.corridas)} corridas + ${reais(ESP.diarias)} diárias + ${reais(ESP.bonus)} bônus`);
conferir('Conta do dono', 'Cid: total que o dono espera pagar (por turno)', ESP_TOTAL, somaCid);
// Diária dobrada e bônus do turno da madrugada (dias 7 e 8)
const ana7 = pagoAna.find(x => x.d === 7);
conferir('Madrugada', 'turno de 07/12 (até 00:40): diárias pagas', 3000, ana7.diaria, `dias contados: ${ana7.dias.join(', ')}`);
conferir('Madrugada', 'turno de 07/12 com 6 entregas: bônus da meta (5)', 1000, ana7.bonus);
const ana9 = pagoAna.find(x => x.d === 9);
extras.dia9 = { ana: ana9 && ana9.receber, cidDiasDiaria: extras.previaCid.diasDiaria };
// Acertos do dia 13 (inclui o dia 12, que ficou sem acerto porque o caixa fechou antes)
const ana12 = pagoAna.find(x => x.d === 12);
conferir('Caixa fechado', 'acerto do dia 12 feito na abertura do dia 13: corridas do dia 12', 3 * 700, ana12.corridas);
conferir('Caixa fechado', 'acerto do dia 12 feito no dia 13: uma diária (dia 12)', 3000, ana12.diaria, `dias: ${ana12.dias.join(', ')}`);
const ana13 = pagoAna.find(x => x.d === 13);
conferir('Caixa fechado', 'acerto do dia 13 (à noite): uma diária (dia 13)', 3000, ana13.diaria, `dias: ${ana13.dias.join(', ')}`);

// Relatórios
relogio(hora(16, '10:00'));
const rel = (await api('/api/pdv', { acao: 'dinheiro', ano: 2026, mes: 12 })).json;
const ind = (await api('/api/pdv', { acao: 'indicadores', desdeMs: RealDate.parse('2026-11-30T00:00:00-03:00') })).json;
const movsTodos = []; for (const id of Object.keys(turnoInfo)) { const t = await db.ler(`lojas/${LOJA}/turnos/${id}`); for (const m of (t.movimentos || [])) movsTodos.push({ ...m, turnoId: id }); }
const pagoGaveta = movsTodos.filter(m => m.tipo === 'pagamento_equipe').reduce((a, m) => a + m.valorCentavos, 0);
conferir('Relatórios', 'Dinheiro: "equipe" do mês = tudo que saiu da gaveta para motoboys', pagoGaveta, rel.total.equipe);
conferir('Relatórios', 'gaveta pagou Ana + Bia + Cid', somaAna + somaBia + somaCid, pagoGaveta);
const fluxo = montarFluxo(2026, 12, rel.grupos, [], [], '2026-12-31');
const linha15 = fluxo.linhas.find(l => l.dia === dia(15));
extras.fluxo = { saidasMes: fluxo.tot.saidasCaixa, dia15: linha15 && linha15.saidasCaixa, porDia: fluxo.linhas.map(l => [l.dia.slice(8), l.saidasCaixa]) };
const saldoFech = Object.values(fechamentos).reduce((a, f) => a + f.saldo, 0);
const custoMotoFech = Object.values(fechamentos).reduce((a, f) => a + f.r.corridasMotoboyCentavos + f.diariasBonus, 0);
conferir('Relatórios', 'saldo dos turnos: custo dos motoboys (corridas + diárias + bônus) = ganho dos 3', somaAna + somaBia + somaCid, custoMotoFech);
conferir('Relatórios', 'Indicadores: saldo líquido = soma dos fechamentos', saldoFech, ind.atual && ind.atual.saldo);
const hist = (await acertos({ acao: 'historico' })).json.acertos;
conferir('Relatórios', 'Histórico de acertos: custo total com motoboys', somaAna + somaBia + somaCid, hist.reduce((a, x) => a + (x.receberCentavos || 0), 0));
const extAna = (await api('/api/motoboy/turno', {}, M.ana)).json;
const extBia2 = (await api('/api/motoboy/turno', {}, M.bia)).json;
const extCid = (await api('/api/motoboy/turno', {}, M.cid)).json;
extras.appMotoboy = { ana: { recebidoMes: extAna.recebidoMesCentavos, aPagar: extAna.aPagarCentavos }, bia: { recebidoMes: extBia2.recebidoMesCentavos, aPagar: extBia2.aPagarCentavos }, cid: { recebidoMes: extCid.recebidoMesCentavos, aPagar: extCid.aPagarCentavos } };
conferir('App do motoboy', 'Ana vê "Já recebido no mês"', somaAna, extAna.recebidoMesCentavos);
conferir('App do motoboy', 'Bia vê "Já recebido no mês"', somaBia, extBia2.recebidoMesCentavos);
conferir('App do motoboy', 'Cid vê "Já recebido no mês"', somaCid, extCid.recebidoMesCentavos);
// Próximo dia de pagamento (mesma conta do servidor/app)
const lista2 = (await acertos({ acao: 'equipeLista' })).json;
extras.combinadoBia = lista2.pessoas.find(p => p.id === M.bia);

const res = { ESP, ESP_TOTAL, ESP_SEM_DIA9, somaAna, somaBia, somaCid, pagoAna, guardadoBia, extras, rel: { total: rel.total }, ind: ind.atual,
  fechamentos: Object.fromEntries(Object.entries(fechamentos).map(([k, f]) => [k, { esperado: f.r.dinheiroEsperadoCentavos, equipe: f.r.pagamentosEquipeCentavos, corridas: f.r.corridasMotoboyCentavos, diariasBonus: f.diariasBonus, saldo: f.saldo, divergente: f.divergente }])),
  conferencias: conf, log };
writeFileSync(process.env.SAIDA || 'resultado-quinzena.json', JSON.stringify(res, null, 2));
console.log(`\n${conf.filter(c => c.ok).length} de ${conf.length} conferências batem.`);
console.log(JSON.stringify({ ESP_TOTAL, somaAna, somaBia, somaCid, extras }, null, 1));
process.exit(0);
