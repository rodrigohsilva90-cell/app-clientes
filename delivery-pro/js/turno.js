// Caixa por turno: abrir (com fundo de troco), acompanhar e fechar com resumo.
// O turno não depende do relógio (um turno das 18h às 02h fica inteiro).
// Estado atual: lojas/{lojaId}/publico/estado  |  Histórico: lojas/{lojaId}/turnos/{turnoId}
import { db, auth, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { calcularRepasse, nivelCaixaAberto, horaFecharHoje } from './frete.js';
import { calcularDistanciaMetros } from './geo.js';
import { abrirTrocoMotoboy } from './troco-motoboy.js';
import { guardaPendencias, contagemCega, telaRevisao, corrigirPagamento, pedirPinServidor } from './fechamento.js';
import {
  doc, setDoc, updateDoc, getDoc, collection, query, where, getDocs, onSnapshot, serverTimestamp, arrayUnion, Timestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const NOMES_PAGAMENTO = { app: 'App de entrega', dinheiro: 'Dinheiro', cartao: 'Cartão', cartao_entrega: 'Cartão', debito: 'Débito', credito: 'Crédito', pix: 'Pix', consumo: 'Consumo interno', vale: 'Vale-troca', balcao: 'Balcão (antigo)' };
// Quanto entrou em cada forma: venda com pagamento misto (PDV) se divide; as outras usam a forma única do pedido
// Pedido "pagar em dinheiro na entrega/retirada" ainda não concluído: o dinheiro ainda não está na gaveta
// (venda paga no caixa tem a lista "pagamentos" e conta na hora). Mesma regra do servidor.
export const dinheiroAReceber = (p) => !(Array.isArray(p.pagamentos) && p.pagamentos.length) && p.formaPagamento === 'dinheiro'
  && p.pagamentoStatus !== 'aprovado' && !['concluido', 'cancelado', 'ocorrencia', 'aguardando_pagamento', 'agendado'].includes(p.status);

export function partesDoPagamento(p) {
  if (Array.isArray(p.pagamentos) && p.pagamentos.length) return p.pagamentos.map(x => ({ forma: x.forma, valorCentavos: Number(x.valorCentavos) || 0 }));
  return [{ forma: p.formaPagamento, valorCentavos: Number(p.totalCentavos) || 0 }];
}

const reaisParaCentavos = (t) => {
  let s = String(t ?? '').replace(/R\$|\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

const refEstado = () => doc(db, 'lojas', AppState.lojaId, 'publico', 'estado');

// v323: confirmação do fechamento na própria tela. confirm()/prompt() nativos
// podem não aparecer (navegador/extensão) e o botão parece mudo — nunca usar aqui.
export function confirmarNaTela({ titulo, texto, confirmar = 'Sim, continuar', cancelar = 'Não, voltar' } = {}) {
  return new Promise((resolver) => {
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.innerHTML = `<div class="card gc-form" role="alertdialog" aria-modal="true" aria-label="${esc(titulo || 'Confirmar')}">
      <h3>${esc(titulo || 'Confirmar')}</h3>
      <p>${esc(texto || '')}</p>
      <button type="button" class="btn-primary" data-sim>${esc(confirmar)}</button>
      <button type="button" class="btn-outline-sm" data-nao style="width:100%; margin-top:8px;">${esc(cancelar)}</button>
    </div>`;
    document.body.appendChild(ov);
    const fim = (v) => { document.removeEventListener('keydown', teclas, true); ov.remove(); resolver(v); };
    const teclas = (e) => { if (e.key === 'Escape') { e.preventDefault(); fim(false); } };
    document.addEventListener('keydown', teclas, true);
    ov.querySelector('[data-sim]').onclick = () => fim(true);
    ov.querySelector('[data-nao]').onclick = () => fim(false);
    ov.addEventListener('click', (e) => { if (e.target === ov) fim(false); });
    ov.querySelector('[data-nao]').focus(); // foco no botão seguro
  });
}

function pedirMotivoNaTela(titulo, dica) {
  return new Promise((resolver) => {
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.innerHTML = `<div class="card gc-form" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
      <h3>${esc(titulo)}</h3>
      <label>${esc(dica)}<input type="text" data-motivo maxlength="200" autocomplete="off" /></label>
      <p class="gc-dica" data-erro></p>
      <button type="button" class="btn-primary" data-sim>Continuar</button>
      <button type="button" class="btn-outline-sm" data-nao style="width:100%; margin-top:8px;">Não, voltar</button>
    </div>`;
    document.body.appendChild(ov);
    const campo = ov.querySelector('[data-motivo]');
    const fim = (v) => { document.removeEventListener('keydown', teclas, true); ov.remove(); resolver(v); };
    const teclas = (e) => { if (e.key === 'Escape') { e.preventDefault(); fim(''); } };
    document.addEventListener('keydown', teclas, true);
    ov.querySelector('[data-sim]').onclick = () => {
      const v = campo.value.trim();
      if (v.length < 5) { ov.querySelector('[data-erro]').textContent = 'Escreva o motivo com mais detalhes.'; campo.focus(); return; }
      fim(v);
    };
    ov.querySelector('[data-nao]').onclick = () => fim('');
    ov.addEventListener('click', (e) => { if (e.target === ov) fim(''); });
    campo.focus();
  });
}


// Chamada ao servidor do caixa (/api/pdv): selar fechamento, reabrir, corrigir pagamento
export async function apiCaixa(corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo na sua conta.');
  let resp;
  try {
    resp = await fetch('/api/pdv', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  } catch (_) { throw new Error('Sem internet agora. Tente de novo quando a conexão voltar.'); }
  const d = await resp.json().catch(() => ({}));
  if (!resp.ok) { const e = new Error(d.erro || 'Não foi possível concluir agora.'); e.status = resp.status; e.codigo = d.codigo || null; throw e; }
  return d;
}

export function escutarEstadoCaixa(callback) {
  return onSnapshot(refEstado(),
    (snap) => callback(snap.exists() ? snap.data() : { caixaAberto: false }),
    (err) => { console.error(err); callback({ caixaAberto: false, erro: true }); });
}

// fundoTrocoCentavos/terminalId vêm do PDV quando abre sem internet (o valor já foi perguntado lá)
// divergencia: o que a tela de divergência do PDV decidiu (o PDV sem internet passa para cá)
// pinsConferidos: quem chama já conferiu os PINs da abertura (PDV sem internet). Abertura automática depois do login: sem PIN.
export async function abrirCaixa({ fundoTrocoCentavos = null, terminalId = null, automatico = false, divergencia = null, pinsConferidos = false } = {}) {
  // Passagem de bastão: sugere o fundo que ficou na gaveta no último fechamento
  const bastao = await lerBastao(['painel', terminalId || 'CX1']);
  // Abertura automática (logo depois do login do caixa): usa o que ficou na gaveta, sem perguntar
  if (fundoTrocoCentavos === null && automatico) fundoTrocoCentavos = bastao != null ? bastao : (Number(AppState.lojaDados && AppState.lojaDados.fundoTrocoPadraoCentavos) || 0);
  let conf = null;
  if (fundoTrocoCentavos === null) {
    const padrao = Number(AppState.lojaDados && AppState.lojaDados.fundoTrocoPadraoCentavos) || 0;
    let sugestao = ((bastao != null ? bastao : padrao) / 100).toFixed(2).replace('.', ',');
    for (;;) {
      const texto = prompt(`Abrir caixa\n\nQuanto há de dinheiro no caixa para troco? (R$)${bastao != null ? `\n\nO último fechamento deixou ${formatarCentavos(bastao)} na gaveta.` : ''}`, sugestao);
      if (texto === null) return false;
      const valor = reaisParaCentavos(texto);
      if (valor === null) { showToast('Valor inválido. Use o formato 50,00.'); return false; }
      // Valor diferente do esperado: explica o motivo provável e o caminho de correção antes de abrir
      conf = await conferirAbertura({ api: apiCaixa, terminalId, informadoCentavos: valor,
        esperadoLocal: bastao != null ? bastao : (padrao > 0 ? padrao : null), origemLocal: bastao != null ? 'fechamento' : (padrao > 0 ? 'padrao' : null) });
      if (!conf) return false;
      if (conf.acao === 'recontar') { sugestao = ''; continue; }
      fundoTrocoCentavos = conf.fundoCentavos;
      break;
    }
    // R$ 0,00 é válido (gaveta vazia), mas pede confirmação para não abrir zerado sem querer (a tela de divergência já perguntou)
    if (fundoTrocoCentavos === 0 && !conf.mostrou && !confirm('Abrir o caixa com a gaveta vazia (R$ 0,00 de troco)?\n\nSe tiver dinheiro de troco na gaveta, toque em Cancelar e digite o valor.')) return false;
  }
  // 🔐 PIN de quem abre e, se o valor não bateu, o do supervisor (o dono não precisa)
  if (!automatico && !pinsConferidos) {
    const decid = conf || divergencia;
    const aut = await pinsAbertura({ terminalId, informadoCentavos: fundoTrocoCentavos, divergente: Boolean(decid && decid.registrar), pinSupervisor: decid && decid.registrar ? decid.registrar.pin : '' });
    if (!aut) return false;
    if (aut.autorizacaoId && decid) decid.autorizacaoId = aut.autorizacaoId;
  }
  try {
    // Número do turno (Turno #01, #02...): segue a contagem guardada no estado da loja
    let numeroTurno = 1;
    try { const e = await getDoc(refEstado()); numeroTurno = (Number(e.exists() && e.data().ultimoNumeroTurno) || 0) + 1; } catch (_) {}
    const turno = doc(collection(db, 'lojas', AppState.lojaId, 'turnos'));
    const gravando = Promise.all([
      setDoc(turno, {
        status: 'aberto',
        abertoEm: serverTimestamp(),
        abertoPor: auth.currentUser?.uid || null,
        fundoTrocoCentavos,
        numeroTurno,
        ...(terminalId ? { terminalId, operadorId: auth.currentUser?.uid || null } : {})
      }),
      setDoc(refEstado(), { caixaAberto: true, turnoId: turno.id, abertoEm: serverTimestamp(), fundoTrocoCentavos, numeroTurno, ultimoNumeroTurno: numeroTurno }, { merge: true })
    ]);
    // Sem internet o Firestore guarda no aparelho e sobe depois: não fica esperando a resposta
    if (navigator.onLine) await gravando; else gravando.catch(err => console.error('abrir caixa offline', err));
    showToast(automatico ? `Caixa aberto automaticamente com ${formatarCentavos(fundoTrocoCentavos)} de troco. Se na gaveta tiver outro valor, lance um suprimento ou uma sangria.` : 'Caixa aberto! Bom turno.', automatico ? 8000 : undefined);
    const decidido = conf || divergencia;
    if (decidido && decidido.registrar) registrarDivergenciaAbertura({ api: apiCaixa, turnoId: turno.id, conf: decidido });
    else if (!decidido && bastao != null && bastao !== fundoTrocoCentavos) registrarPassagem(turno.id, bastao, fundoTrocoCentavos);
    return true;
  } catch (err) {
    console.error(err);
    showToast(err.code === 'permission-denied' ? 'Sem permissão para abrir o caixa (atualize as regras do Firestore).' : 'Erro ao abrir o caixa.');
    return false;
  }
}

// Despesa (gás, gelo, troco pago a fornecedor...) ou sangria (dinheiro retirado da gaveta) no turno aberto
// pedirPin(acao): PIN do supervisor para tirar/colocar dinheiro na gaveta (o dono logado não digita)
export function lancarMovimento(estado, { aoLancar = null, aoTransferir = null, pedirPin = null } = {}) {
  if (!estado?.caixaAberto || !estado.turnoId) { showToast('Abra o caixa primeiro.'); return; }
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.innerHTML = `
    <div class="card gc-form" style="max-width:400px; width:100%; margin:0;">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h3>💸 Despesa, sangria ou suprimento</h3><button class="btn-outline-sm" type="button" data-fechar>✕</button>
      </div>
      <div class="rl-periodos" style="margin:8px 0;">
        <button type="button" class="rl-chip ativo" data-tipo="despesa">🧾 Despesa</button>
        <button type="button" class="rl-chip" data-tipo="sangria">💵 Sangria</button>
        <button type="button" class="rl-chip" data-tipo="suprimento">➕ Suprimento</button>
        <button type="button" class="rl-chip" data-troco-motoboy>🛵 Troco ao motoboy</button>
        ${aoTransferir ? '<button type="button" class="rl-chip" data-transferir>🔁 Para outro caixa</button>' : ''}
      </div>
      <p class="gc-dica" data-explica>Algo que foi pago com o dinheiro da gaveta (gás, gelo, embalagem...).</p>
      <label data-origem-caixa>De onde saiu o dinheiro?<select data-origem><option value="gaveta">💵 Da gaveta do caixa</option><option value="conta_pix">🏦 Da conta / Pix da loja (não mexe na gaveta)</option></select></label>
      <label>Valor (R$)<input type="text" inputmode="decimal" data-valor placeholder="0,00"/></label>
      <label>O que foi?<input type="text" maxlength="80" data-desc placeholder="Ex.: botijão de gás"/></label>
      <button class="btn-primary" type="button" data-salvar style="margin-top:10px;">Lançar</button>
    </div>`;
  document.body.appendChild(overlay);
  const $ = (q) => overlay.querySelector(q);
  let tipo = 'despesa';
  $('[data-fechar]').onclick = () => overlay.remove();
  if (aoTransferir) $('[data-transferir]').onclick = () => { overlay.remove(); aoTransferir(); };
  $('[data-troco-motoboy]').onclick = () => { overlay.remove(); abrirTrocoMotoboy({ turnoId: estado.turnoId, terminalId: estado.terminalId || null }); };
  overlay.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => {
    tipo = b.dataset.tipo;
    overlay.querySelectorAll('[data-tipo]').forEach(x => x.classList.toggle('ativo', x === b));
    $('[data-explica]').textContent = tipo === 'sangria' ? 'Dinheiro tirado da gaveta para guardar (cofre, banco, dono levou).' : tipo === 'suprimento' ? 'Dinheiro colocado na gaveta durante o turno (reforço de troco).' : 'Algo que foi pago com o dinheiro da gaveta (gás, gelo, embalagem...).';
    $('[data-origem-caixa]').hidden = tipo !== 'despesa';
    $('[data-desc]').placeholder = tipo === 'sangria' ? 'Ex.: levado para o cofre' : tipo === 'suprimento' ? 'Ex.: troco trazido pelo dono' : 'Ex.: botijão de gás';
  });
  $('[data-salvar]').onclick = async (e) => {
    const valorCentavos = reaisParaCentavos($('[data-valor]').value);
    const descricao = $('[data-desc]').value.trim().slice(0, 80);
    if (!valorCentavos) { showToast('Informe o valor. Ex.: 25,00'); return; }
    if (!descricao) { showToast('Escreva o que foi.'); return; }
    e.target.disabled = true;
    // v295-B: o lançamento grava pelo servidor, com a autorização do PIN presa ao valor.
    // pedirPin devolve true/'pin'/'dono' ou { ok, autorizacaoId }.
    let autorizacaoId = null;
    if (pedirPin) {
      const r = await pedirPin(tipo === 'suprimento' ? 'colocar dinheiro no caixa (suprimento)' : tipo === 'sangria' ? 'tirar dinheiro do caixa (sangria)' : 'pagar uma despesa da loja',
        { tipo: 'movimento', valorCentavos });
      if (!r) { e.target.disabled = false; return; }
      autorizacaoId = (r && typeof r === 'object' && r.autorizacaoId) || null;
    }
    try {
      await apiCaixa({ acao: 'lancarMovimento', turnoId: estado.turnoId, terminalId: estado.terminalId || undefined, tipo, valorCentavos, descricao,
        ...(tipo === 'despesa' ? { origem: $('[data-origem]').value === 'conta_pix' ? 'conta_pix' : 'gaveta' } : {}),
        ...(autorizacaoId ? { autorizacaoId } : {}) });
      overlay.remove();
      if (aoLancar) { try { aoLancar(tipo, valorCentavos, descricao); } catch (_) {} }
      showToast(tipo === 'sangria' ? 'Sangria lançada.' : tipo === 'suprimento' ? 'Suprimento lançado.' : 'Despesa lançada.');
    } catch (err) {
      console.error(err);
      e.target.disabled = false;
      showToast(err.message || 'Não foi possível lançar agora. Confira a internet: o lançamento precisa ficar registrado com o PIN.', 7000);
    }
  };
}

const FORMAS_CARTAO = new Set(['cartao', 'cartao_entrega', 'debito', 'credito']);
// Pago online (Pix automático / cartão no app): cai direto na conta, não tem filipeta para conferir
const pagoOnline = (p) => p.pagamentoStatus === 'aprovado' && (p.formaPagamento === 'pix' || FORMAS_CARTAO.has(p.formaPagamento));

// Entrega concluída longe do endereço (motoboy justificou a baixa fora da cerca): { pedidoId, numero, motoboy, metros, motivo, emMs } ou null
export function baixaLonge(p) {
  if (!p || p.status !== 'concluido' || p.tipoEntrega === 'retirada' || !p.justificativaBaixa) return null;
  const d = p.destinoCoords, b = p.coordsBaixa;
  const ok = (c) => c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng));
  const metros = ok(d) && ok(b) ? calcularDistanciaMetros(Number(b.lat), Number(b.lng), Number(d.lat), Number(d.lng)) : null;
  const emMs = p.entregueEm?.toMillis ? p.entregueEm.toMillis() : (Date.parse(p.entregueEm) || null);
  return { pedidoId: p.id || null, numero: String(p.numeroPedido || String(p.id || '').slice(0, 6)), motoboy: String(p.motoboyNome || 'Motoboy').slice(0, 40), metros, motivo: String(p.justificativaBaixa).slice(0, 140), emMs };
}

// 🛵 Um resumo por motoboy do turno: troco levado, dinheiro de clientes (na gaveta ou ainda com ele), ganho e se já acertou
function resumoMotoboys(pedidos, movs, dinheiroComMotoboy) {
  const mapa = new Map();
  const pegar = (id, nome) => {
    if (!mapa.has(id)) mapa.set(id, { id, nome: '', entregas: 0, onlineCentavos: 0, cartaoCentavos: 0, dinheiroAcertadoCentavos: 0, dinheiroNaRuaCentavos: 0,
      trocoLevadoCentavos: 0, trocoNaRuaCentavos: 0, trocoVoltouCentavos: 0, devolveuCentavos: 0, pagoGavetaCentavos: 0, ganhoPagoComo: null, semAcerto: 0, acertou: false });
    const m = mapa.get(id);
    if (nome && !m.nome) m.nome = String(nome).slice(0, 40);
    return m;
  };
  for (const p of pedidos) {
    if (!p.motoboyId || ['aguardando_pagamento', 'cancelado', 'ocorrencia'].includes(p.status)) continue;
    const m = pegar(p.motoboyId, p.motoboyNome);
    m.entregas++;
    if (p.status === 'concluido' && !p.acertoId) m.semAcerto++;
    if (p.acertoId) m.acertou = true;
    if (dinheiroComMotoboy(p)) {
      if (p.acertoId) m.dinheiroAcertadoCentavos += Number(p.totalCentavos) || 0;
      else m.dinheiroNaRuaCentavos += Number(p.totalCentavos) || 0;
      continue;
    }
    const online = pagoOnline(p);
    for (const parte of partesDoPagamento(p)) {
      if (parte.forma === 'consumo') continue;
      if (parte.forma === 'dinheiro') { if (p.acertoId) m.dinheiroAcertadoCentavos += parte.valorCentavos; else m.dinheiroNaRuaCentavos += parte.valorCentavos; }
      else if (!online && FORMAS_CARTAO.has(parte.forma)) m.cartaoCentavos += parte.valorCentavos;
      else m.onlineCentavos += parte.valorCentavos; // Pix (site ou na entrega), cartão online, app: não passa na gaveta
    }
  }
  for (const mv of movs) {
    if (!mv.motoboyId) continue;
    const v = Number(mv.valorCentavos) || 0;
    if (!['troco_motoboy', 'troco_motoboy_volta', 'entrada_motoboy', 'saida_motoboy'].includes(mv.tipo) && !(mv.tipo === 'pagamento_equipe' && (mv.tipoPessoa === 'motoboy' || mv.acertoId))) continue;
    const m = pegar(mv.motoboyId, mv.motoboyNome);
    if (mv.tipo === 'troco_motoboy') { m.trocoLevadoCentavos += v; if (mv.status === 'em_transito') m.trocoNaRuaCentavos += v; }
    else if (mv.tipo === 'troco_motoboy_volta') m.trocoVoltouCentavos += v;
    else if (mv.tipo === 'entrada_motoboy') m.devolveuCentavos += v;
    else m.pagoGavetaCentavos += v; // saida_motoboy (acerto antigo) ou pagamento_equipe
    if (mv.acertoId) { m.acertou = true; if (mv.pagoComo) m.ganhoPagoComo = mv.pagoComo; }
    if (mv.tipo === 'pagamento_equipe' || mv.tipo === 'saida_motoboy') m.ganhoPagoComo = 'dinheiro';
  }
  return [...mapa.values()].map(m => ({ ...m, nome: m.nome || 'Motoboy', pendente: m.semAcerto > 0 || m.trocoNaRuaCentavos > 0 || m.dinheiroNaRuaCentavos > 0 }))
    .sort((a, b) => (b.pendente - a.pendente) || a.nome.localeCompare(b.nome, 'pt-BR'));
}

function calcularResumo(pedidos, estado) {
  const r = {
    quantidade: 0, totalCentavos: 0, freteCentavos: 0,
    porPagamento: {}, porCanal: { vitrine: 0, balcao: 0 },
    canais: { online: { pix: 0, cartao: 0 }, presencial: { dinheiro: 0, cartao: 0, pix: 0, outros: 0 }, apps: {} },
    cancelados: 0, ocorrencias: 0, emAberto: 0, retiradas: 0, entregas: 0, estornosDinheiroCentavos: 0, estornosCentavos: 0
  };
  // Em andamento (v295): fora do faturamento/canais; dinheiro já pago no balcão continua na conta da gaveta
  r.emAndamentoQtd = 0; r.emAndamentoCentavos = 0; r.emAndamentoDinheiroCentavos = 0; r.emAndamentoLista = [];
  const contagemExtra = { cartao: 0, pix: 0 }, jaContadoConcluidos = { cartao: 0, pix: 0 };
  let jaNaGaveta = 0;
  const jaDe = (p) => { const j = (p.pagamentoJaContado && typeof p.pagamentoJaContado === 'object') ? p.pagamentoJaContado : {};
    return { dinheiro: Math.max(0, Math.round(Number(j.dinheiro) || Number(p.dinheiroJaNaGavetaCentavos) || 0)),
      cartao: Math.max(0, Math.round(Number(j.cartao) || 0)), pix: Math.max(0, Math.round(Number(j.pix) || 0)) }; };
  let tempoSoma = 0, tempoQtd = 0;
  const produtos = new Map();
  for (const p of pedidos) {
    if (['aguardando_pagamento', 'agendado'].includes(p.status)) continue; // Pix ainda não pago e agendado que ainda não entrou não são venda
    if (p.status === 'cancelado') {
      r.cancelados++;
      const jaCancelado = jaDe(p).dinheiro;
      if (jaCancelado > 0 && !p.motoboyId) { jaNaGaveta += jaCancelado; r.estornosCentavos += jaCancelado; r.estornosDinheiroCentavos += jaCancelado; }
      // Estorno de venda paga em dinheiro: o dinheiro entrou e voltou para o cliente
      // (estorno feito em outro caixa, porque este já estava fechado, conta no caixa que estornou)
      else if (p.estornado && !p.motoboyId && !p.estornoNoTurnoId) {
        r.estornosCentavos += Number(p.totalCentavos) || 0;
        for (const parte of partesDoPagamento(p)) if (parte.forma === 'dinheiro') r.estornosDinheiroCentavos += parte.valorCentavos;
      }
      continue;
    }
    if (p.status === 'ocorrencia') { r.ocorrencias++; continue; }
    if (['novo', 'preparo', 'pronto', 'entrega'].includes(p.status)) {
      r.emAberto++; r.emAndamentoQtd++; r.emAndamentoCentavos += Number(p.totalCentavos) || 0;
      r.emAndamentoLista.push({ numero: String(p.numeroPedido || String(p.id || '').slice(0, 6)), status: p.status, valorCentavos: Number(p.totalCentavos) || 0 });
      jaNaGaveta += jaDe(p).dinheiro;
      for (const parte of partesDoPagamento(p)) {
        if (parte.forma === 'dinheiro') r.emAndamentoDinheiroCentavos += parte.valorCentavos;
        if (!pagoOnline(p) && FORMAS_CARTAO.has(parte.forma)) contagemExtra.cartao += parte.valorCentavos;
        else if (!pagoOnline(p) && parte.forma === 'pix') contagemExtra.pix += parte.valorCentavos;
      }
      continue; // não é faturamento deste fechamento: entra no turno em que concluir
    }
    if (p.status !== 'concluido') continue;
    jaNaGaveta += jaDe(p).dinheiro;
    jaContadoConcluidos.cartao += jaDe(p).cartao; jaContadoConcluidos.pix += jaDe(p).pix;
    // Conta 1 venda: parte de mesa (pagamento parcial) e consumo interno não contam (igual a Relatórios → Vendas)
    const partesQtd = partesDoPagamento(p);
    if (!(p.mesa && p.mesa.parte) && !(partesQtd.length && partesQtd.every(x => x.forma === 'consumo'))) r.quantidade++;
    r.totalCentavos += Number(p.totalCentavos) || 0;
    // 🍽 10% do garçom (mesas): entra na gaveta/maquininha e fica lá; é da equipe (fica à parte do faturamento) e vai para 💰 Equipe: a pagar
    if (Number(p.taxaServicoCentavos) > 0) r.taxaServicoCentavos = (r.taxaServicoCentavos || 0) + Number(p.taxaServicoCentavos);
    if (p.origem === 'mesa') r.vendasMesa = (r.vendasMesa || 0) + 1;
    r.freteCentavos += Number(p.freteCentavos) || 0;
    const online = pagoOnline(p);
    for (const parte of partesDoPagamento(p)) {
      // 📱 Pago no app de entrega (iFood, 99Food...): o app repassa depois; não é gaveta, Pix nem maquininha da loja
      if (parte.forma === 'app') {
        const app = String((p.plataforma && p.plataforma.nome) || 'App de entrega').slice(0, 30);
        r.canais.apps[app] = (r.canais.apps[app] || 0) + parte.valorCentavos;
        r.porPagamento[`📱 ${app}`] = (r.porPagamento[`📱 ${app}`] || 0) + parte.valorCentavos;
        continue;
      }
      const forma = NOMES_PAGAMENTO[parte.forma] || parte.forma || 'Outro';
      r.porPagamento[forma] = (r.porPagamento[forma] || 0) + parte.valorCentavos;
      if (parte.forma === 'consumo') { r.consumoInternoCentavos = (r.consumoInternoCentavos || 0) + parte.valorCentavos; continue; }
      // Vale-troca: o dinheiro já entrou na venda original; aqui não é venda nova nem entra em gaveta/maquininha
      if (parte.forma === 'vale') { r.valeTrocaCentavos = (r.valeTrocaCentavos || 0) + parte.valorCentavos; continue; }
      const cartao = FORMAS_CARTAO.has(parte.forma);
      if (online && parte.forma === 'pix') r.canais.online.pix += parte.valorCentavos;
      else if (online && cartao) r.canais.online.cartao += parte.valorCentavos;
      else if (parte.forma === 'dinheiro') r.canais.presencial.dinheiro += parte.valorCentavos;
      else if (cartao) r.canais.presencial.cartao += parte.valorCentavos;
      else if (parte.forma === 'pix') r.canais.presencial.pix += parte.valorCentavos;
      else r.canais.presencial.outros += parte.valorCentavos;
    }
    if (p.canal === 'vitrine') r.porCanal.vitrine++; else r.porCanal.balcao++;
    if (p.tipoEntrega === 'retirada') r.retiradas++; else r.entregas++;
    // Tempo de entrega: do pedido (ou do pagamento do Pix) até a entrega
    const ini = p.agendaLiberadaEm?.toMillis ? p.agendaLiberadaEm.toMillis() : p.pagoEm?.toMillis ? p.pagoEm.toMillis() : p.criadoEm?.toMillis ? p.criadoEm.toMillis() : null;
    const fimEnt = p.entregueEm?.toMillis ? p.entregueEm.toMillis() : null;
    if (p.tipoEntrega !== 'retirada' && p.status === 'concluido' && ini && fimEnt && fimEnt > ini && fimEnt - ini <= 3 * 3600000) { tempoSoma += (fimEnt - ini) / 60000; tempoQtd++; }
    for (const i of p.itens || []) {
      const nome = String(i.nome || 'Item').slice(0, 60);
      const q = Number(i.quantidade) || 1;
      const x = produtos.get(nome) || { nome, qtd: 0, valorCentavos: 0 };
      x.qtd += q; x.valorCentavos += (Number(i.unitarioCentavos) || 0) * q;
      produtos.set(nome, x);
    }
  }
  r.baixasLonge = pedidos.map(baixaLonge).filter(Boolean).slice(0, 30).map(({ pedidoId, ...x }) => x);
  r.tempoMedioEntregaMin = tempoQtd ? Math.round(tempoSoma / tempoQtd) : null;
  r.entregasComTempo = tempoQtd;
  r.topProdutos = [...produtos.values()].sort((a, b) => b.qtd - a.qtd).slice(0, 15);
  r.totalCentavos -= r.consumoInternoCentavos || 0; // consumo interno/cortesia não é faturamento
  r.totalCentavos -= r.taxaServicoCentavos || 0; // 10% do garçom é da equipe, não da loja
  r.totalCentavos -= r.valeTrocaCentavos || 0; // vale-troca usado já foi contado na venda original
  // Estorno feito AQUI de venda de um caixa já fechado (selado): o fechamento antigo não muda; o valor sai deste caixa
  r.estornosOutroCaixaCentavos = 0; r.estornosOutroCaixaDinheiroCentavos = 0;
  for (const p of Array.isArray(estado.estornosDeFora) ? estado.estornosDeFora : []) {
    if (p.status !== 'cancelado' || !p.estornado || p.motoboyId) continue;
    r.estornosOutroCaixaCentavos += Number(p.totalCentavos) || 0;
    for (const parte of partesDoPagamento(p)) if (parte.forma === 'dinheiro') r.estornosOutroCaixaDinheiroCentavos += parte.valorCentavos;
  }
  r.totalCentavos -= r.estornosOutroCaixaCentavos;
  r.estornosCentavos += r.estornosOutroCaixaCentavos;
  r.estornosDinheiroCentavos += r.estornosOutroCaixaDinheiroCentavos;
  r.ticketMedioCentavos = r.quantidade ? Math.round(r.totalCentavos / r.quantidade) : 0;
  r.fundoTrocoCentavos = Number(estado.fundoTrocoCentavos) || 0;
  const movs = Array.isArray(estado.movimentos) ? estado.movimentos : [];
  const valor = (m) => Number(m.valorCentavos) || 0;
  // Despesa paga pela conta/Pix da loja não sai da gaveta (só abate o saldo do turno)
  r.despesasCentavos = movs.filter(m => m.tipo === 'despesa').reduce((a, m) => a + valor(m), 0);
  r.despesasContaCentavos = movs.filter(m => m.tipo === 'despesa' && m.origem === 'conta_pix').reduce((a, m) => a + valor(m), 0);
  r.despesasGavetaCentavos = r.despesasCentavos - r.despesasContaCentavos;
  r.sangriasCentavos = movs.filter(m => m.tipo === 'sangria').reduce((a, m) => a + valor(m), 0);
  r.suprimentosCentavos = movs.filter(m => m.tipo === 'suprimento').reduce((a, m) => a + valor(m), 0);
  r.movimentos = movs.map(m => ({ tipo: m.tipo, valorCentavos: valor(m), descricao: String(m.descricao || ''), status: m.status || null, motoboyNome: m.motoboyNome || '', origem: m.origem || null }));
  // Dinheiro de entrega feita pelo motoboy do app fica com ele até o acerto: não está na gaveta ainda.
  // Quando o acerto é confirmado, entra aqui como movimento (entrada_motoboy / saida_motoboy).
  const dinheiroComMotoboy = (p) => p.motoboyId && p.formaPagamento === 'dinheiro' && p.pagamentoStatus !== 'aprovado' && !['cancelado', 'ocorrencia'].includes(p.status);
  const soma = (tipo) => movs.filter(m => m.tipo === tipo).reduce((a, m) => a + valor(m), 0);
  // Pagar em dinheiro na entrega/retirada e ainda não concluído: o dinheiro ainda não chegou na gaveta
  r.dinheiroAReceberCentavos = pedidos.filter(p => dinheiroAReceber(p) && !dinheiroComMotoboy(p)).reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0);
  r.dinheiroJaNaGavetaCentavos = jaNaGaveta;
  r.contagemCartaoEsperadoCentavos = r.canais.presencial.cartao + contagemExtra.cartao - jaContadoConcluidos.cartao;
  r.contagemPixEsperadoCentavos = r.canais.presencial.pix + contagemExtra.pix - jaContadoConcluidos.pix;
  r.dinheiroBalcaoCentavos = (r.porPagamento.Dinheiro || 0) + r.emAndamentoDinheiroCentavos - pedidos.filter(dinheiroComMotoboy).reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0) - r.dinheiroAReceberCentavos
    - r.estornosOutroCaixaDinheiroCentavos - jaNaGaveta;
  r.dinheiroPendenteMotoboyCentavos = pedidos.filter(p => dinheiroComMotoboy(p) && !p.acertoId).reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0);
  r.motoboyEntradaCentavos = soma('entrada_motoboy') + soma('troco_motoboy_volta');
  // Troco enviado ao motoboy e ainda na rua: sai da gaveta "em trânsito" (não é furo de caixa) e volta no acerto dele
  r.trocoTransitoCentavos = movs.filter(m => m.tipo === 'troco_motoboy' && m.status === 'em_transito').reduce((a, m) => a + valor(m), 0);
  r.motoboySaidaCentavos = soma('saida_motoboy') + soma('troco_motoboy') - r.trocoTransitoCentavos;
  // Dinheiro passado de um caixa para outro (troco)
  r.transferidoEntradaCentavos = soma('transferencia_entrada');
  r.transferidoSaidaCentavos = soma('transferencia_saida');
  // Pagamentos da equipe feitos com dinheiro desta gaveta (10% dos garçons, ganho dos motoboys) — 💰 Equipe: a pagar
  r.pagamentosEquipeCentavos = soma('pagamento_equipe');
  r.dinheiroEsperadoCentavos = r.fundoTrocoCentavos + r.dinheiroBalcaoCentavos - r.despesasGavetaCentavos - r.sangriasCentavos + r.suprimentosCentavos
    + r.motoboyEntradaCentavos - r.motoboySaidaCentavos - r.trocoTransitoCentavos + r.transferidoEntradaCentavos - r.transferidoSaidaCentavos - r.pagamentosEquipeCentavos;
  // Linhas da conferência da gaveta (mesma conta acima, agrupada para leitura rápida)
  r.vendasDinheiroBrutoCentavos = r.dinheiroBalcaoCentavos + r.estornosDinheiroCentavos;
  r.reforcosCentavos = r.suprimentosCentavos;
  r.saidasGavetaCentavos = r.sangriasCentavos + r.despesasGavetaCentavos;
  r.motoboyLiquidoCentavos = r.motoboyEntradaCentavos - r.motoboySaidaCentavos; // o troco em trânsito tem linha própria
  r.transferidoLiquidoCentavos = r.transferidoEntradaCentavos - r.transferidoSaidaCentavos;
  // 🛵 Linhas dos motoboys na conta da gaveta (somadas dão r.motoboyLiquidoCentavos)
  r.motoboyClientesCentavos = soma('entrada_motoboy');
  r.trocoVoltouCentavos = soma('troco_motoboy_volta');
  r.trocoDevolvidoSaidaCentavos = soma('troco_motoboy') - r.trocoTransitoCentavos;
  r.motoboyPagoAntigoCentavos = soma('saida_motoboy');
  r.motoboys = resumoMotoboys(pedidos, movs, dinheiroComMotoboy);
  r.motoboysPedidos = r.motoboys.reduce((a, m) => ({ online: a.online + m.onlineCentavos, cartao: a.cartao + m.cartaoCentavos, acertado: a.acertado + m.dinheiroAcertadoCentavos, naRua: a.naRua + m.dinheiroNaRuaCentavos }), { online: 0, cartao: 0, acertado: 0, naRua: 0 });
  // Repasse das corridas dos motoboys deste turno (o que a loja paga por entrega): as mesmas corridas que o acerto paga
  // (entregue, cliente ausente/ocorrência e cancelado com ganho mantido), pelo valor que o acerto pagou quando já foi acertada
  const rep = AppState.lojaDados && AppState.lojaDados.repasse;
  const corridaDevida = (p) => p.status === 'concluido' || p.status === 'ocorrencia' || (p.status === 'cancelado' && p.manterRepasse);
  r.corridasMotoboyCentavos = pedidos.filter(p => p.motoboyId && corridaDevida(p))
    .reduce((a, p) => a + (p.acertoId && p.repassePagoCentavos != null ? Number(p.repassePagoCentavos) || 0
      : p.repasseMotoboyCentavos != null ? Number(p.repasseMotoboyCentavos) || 0 : calcularRepasse(rep, p, AppState.lojaDados)), 0);
  return r;
}

// ---------- Passagem de bastão: o fundo que ficou na gaveta no último fechamento de cada caixa ----------
const refBastao = (terminalId) => doc(db, 'lojas', AppState.lojaId, 'turnos', `bastao_${terminalId || 'painel'}`);
// Aceita um ou mais caixas (o principal pode ter fechado pelo painel ou pelo CX1): vale o fechamento mais recente
export async function lerBastao(terminais) {
  const lista = (Array.isArray(terminais) ? terminais : [terminais]).filter((x, i, a) => a.indexOf(x) === i);
  let melhor = null;
  for (const t of lista) {
    try {
      const s = await getDoc(refBastao(t));
      if (s.exists() && (!melhor || (Number(s.data().emMs) || 0) > (Number(melhor.emMs) || 0))) melhor = s.data();
    } catch (_) { /* sem internet: segue sem sugestão */ }
  }
  return melhor && Number.isFinite(Number(melhor.fundoMantidoCentavos)) ? Number(melhor.fundoMantidoCentavos) : null;
}
// Abertura com valor diferente do que ficou no fechamento anterior: fica marcado no turno (aparece no fechamento)
export async function registrarPassagem(turnoId, esperadoCentavos, informadoCentavos) {
  if (!turnoId || esperadoCentavos === informadoCentavos) return;
  showToast(`⚠️ Divergência na passagem de turno: o fechamento anterior deixou ${formatarCentavos(esperadoCentavos)} e você informou ${formatarCentavos(informadoCentavos)}.`, 7000);
  try { await updateDoc(doc(db, 'lojas', AppState.lojaId, 'turnos', turnoId), { divergenciaPassagem: { esperadoCentavos, informadoCentavos, em: Timestamp.now() } }); }
  catch (err) { console.error('passagem', err); }
}

// ---------- Abertura com valor diferente do esperado: mostra a diferença, o motivo provável e o caminho de correção ----------
// O servidor lê o que ficou registrado (fechamento anterior, troco com motoboy, turnos abertos depois) e diz o que é provável.
// Sem internet: mostra só a diferença, com o aviso de que não deu para consultar.
// Devolve { acao: 'abrir', fundoCentavos, registrar: {motivo, obs, pin} | null, mostrou } | { acao: 'recontar' } | null (cancelou)
const MOTIVOS_ABERTURA_APP = {
  contagem: 'Erro de contagem (agora ou no fechamento anterior)', retirada_ficou: 'A retirada do fechamento anterior ficou na gaveta',
  troco_motoboy: 'Troco do motoboy voltou ou saiu sem acerto', retirada_sem_lancamento: 'Dinheiro tirado da gaveta sem lançar',
  colocado_sem_lancamento: 'Dinheiro colocado na gaveta sem lançar', outro_caixa: 'Dinheiro foi para outro caixa ou veio dele',
  fundo_diferente: 'O fundo de troco de hoje é outro', nao_sei: 'Não sei o motivo'
};
export async function conferirAbertura({ api = apiCaixa, terminalId = null, informadoCentavos, esperadoLocal = null, origemLocal = null } = {}) {
  const informado = Math.round(Number(informadoCentavos) || 0);
  const abrirDireto = { acao: 'abrir', fundoCentavos: informado, registrar: null, mostrou: false };
  let a = null, semConsulta = null;
  try {
    a = await Promise.race([
      api({ acao: 'conferirAbertura', informadoCentavos: informado, ...(terminalId ? { terminalId } : {}) }),
      new Promise((_, rej) => setTimeout(() => rej(new TypeError('demorou')), 8000))
    ]);
  } catch (err) { semConsulta = err instanceof TypeError || !err.status ? 'internet' : 'erro'; }
  if (a && (a.jaAberto || a.semGaveta)) return abrirDireto;
  if (!a) {
    if (origemLocal == null || esperadoLocal == null || esperadoLocal === informado) return abrirDireto;
    a = { origem: origemLocal, esperadoCentavos: esperadoLocal, informadoCentavos: informado, diferencaCentavos: informado - esperadoLocal, causas: [],
      caminhos: [{ codigo: 'recontar', texto: 'Conte a gaveta de novo, nota por nota e moeda por moeda. Muitas diferenças são de contagem.' },
        { codigo: 'registrar', texto: 'Se o valor contado está certo, abra com ele e escolha o motivo: a diferença fica registrada para o dono. Se o dinheiro aparecer depois, lance um suprimento; se for para tirar, uma sangria.' }],
      motivoSugerido: origemLocal === 'padrao' ? 'fundo_diferente' : 'nao_sei', motivos: MOTIVOS_ABERTURA_APP, pedePin: false, local: true };
  }
  if (!a.origem || !a.diferencaCentavos) return abrirDireto;
  return telaDivergenciaAbertura(a, semConsulta);
}

function telaDivergenciaAbertura(a, semConsulta) {
  return new Promise((resolver) => {
    const dif = Number(a.diferencaCentavos) || 0;
    const esperado = Number(a.esperadoCentavos) || 0, informado = Number(a.informadoCentavos) || 0;
    const ant = a.anterior || null;
    const fmtData = (ms) => ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    const detAnt = ant ? [ant.numeroTurno ? `turno #${String(ant.numeroTurno).padStart(2, '0')}` : '', ant.fechou ? esc(String(ant.fechou).split(/\s+/)[0]) : '', fmtData(ant.fechadoEmMs)].filter(Boolean).join(', ') : '';
    const origemTxt = a.origem === 'padrao'
      ? 'Esperado é o fundo de troco padrão da loja (⚙ Caixa e taxas): este caixa ainda não tem fechamento com contagem.'
      : `Esperado é o que ficou na gaveta no último fechamento${detAnt ? ` (${detAnt})` : ''}.`;
    const motivos = a.motivos || MOTIVOS_ABERTURA_APP;
    const rotulo = { provavel: 'Provável', registrado: 'Registrado', possivel: 'Pode ser' };
    const causas = (a.causas || []);
    const temProvavel = causas.some(c => c.nivel === 'provavel');
    const codigos = new Set(causas.map(c => c.codigo));
    const corrigirEsperado = codigos.has('retirada_ficou') ? `Tirei a retirada: abrir com ${formatarCentavos(esperado)}`
      : codigos.has('troco_motoboy') ? `Abrir com ${formatarCentavos(esperado)} e fazer o acerto do troco` : null;
    const semMotivoHtml = semConsulta
      ? `<div class="ab-sem-motivo">📵 ${semConsulta === 'internet' ? 'Sem internet agora' : 'Não deu para consultar agora'}: não foi possível ver o que o sistema registrou. Confira a contagem antes de abrir.</div>`
      : (a.semMotivo || (!temProvavel && a.origem !== 'padrao'))
        ? '<div class="ab-sem-motivo">❓ <b>Não deu para descobrir o motivo.</b> O sistema não tem nenhum registro que explique esta diferença. Pode ser erro de contagem, ou dinheiro tirado ou colocado na gaveta sem lançamento.</div>'
        : '';
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay ab-overlay';
    overlay.innerHTML = `
      <div class="card gc-form ab-card" role="dialog" aria-modal="true" aria-labelledby="ab-titulo">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <h3 id="ab-titulo">${dif < 0 ? '💸 Está faltando dinheiro na gaveta' : '💰 Está sobrando dinheiro na gaveta'}</h3>
          <button class="btn-outline-sm" type="button" data-cancelar aria-label="Cancelar">✕</button>
        </div>
        <div class="ab-numeros">
          <div><small>Esperado</small><b>${formatarCentavos(esperado)}</b></div>
          <div><small>Você contou</small><b>${formatarCentavos(informado)}</b></div>
          <div class="${dif < 0 ? 'ab-falta' : 'ab-sobra'}"><small>${dif < 0 ? 'Faltam' : 'Sobram'}</small><b>${formatarCentavos(Math.abs(dif))}</b></div>
        </div>
        <p class="gc-dica">${origemTxt}</p>
        <h4 class="ab-sub">Por que pode ter acontecido</h4>
        ${semMotivoHtml}
        ${causas.length ? `<ul class="ab-causas">${causas.map(c => `<li class="ab-${esc(c.nivel)}"><span class="ab-nivel">${rotulo[c.nivel] || ''}</span> ${esc(c.texto)}</li>`).join('')}</ul>` : ''}
        <h4 class="ab-sub">Como corrigir</h4>
        <ol class="ab-caminhos">${(a.caminhos || []).map(c => `<li>${esc(c.texto)}</li>`).join('')}</ol>
        <div class="ab-registro">
          <label>Motivo (fica registrado)<select data-motivo>${Object.entries(motivos).map(([k, t]) => `<option value="${esc(k)}"${k === a.motivoSugerido ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
          <label>Observação (opcional)<input type="text" maxlength="140" data-obs placeholder="Ex.: o dono levou R$ 50 para o banco" /></label>
          ${a.pedePin || (a.local && AppState.papelLoja !== 'dono') ? '<label>PIN do supervisor (obrigatório para abrir com este valor)<input type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" data-pin placeholder="••••" /></label>' : ''}
          <p class="pdv-erro" data-erro-ab></p>
        </div>
        <div class="ab-botoes">
          <button type="button" class="btn-primary" data-abrir>✅ Abrir com ${formatarCentavos(informado)} e registrar a diferença</button>
          ${corrigirEsperado ? `<button type="button" class="btn-outline-sm" data-esperado>${esc(corrigirEsperado)}</button>` : ''}
          <button type="button" class="btn-outline-sm" data-recontar>🔁 Contar de novo</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const $ = (q) => overlay.querySelector(q);
    const teclas = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fim(null); } };
    document.addEventListener('keydown', teclas, true);
    const fim = (v) => { document.removeEventListener('keydown', teclas, true); overlay.remove(); resolver(v); };
    $('[data-cancelar]').onclick = () => fim(null);
    $('[data-recontar]').onclick = () => fim({ acao: 'recontar' });
    if ($('[data-esperado]')) $('[data-esperado]').onclick = () => fim({ acao: 'abrir', fundoCentavos: esperado, registrar: null, mostrou: true, corrigido: [...codigos].find(c => c === 'retirada_ficou' || c === 'troco_motoboy') });
    $('[data-abrir]').onclick = () => {
      const pinEl = $('[data-pin]');
      // 🔐 Abrir com valor diferente do esperado: o PIN do supervisor é obrigatório (o servidor confere logo depois)
      if (pinEl && !/^\d{4,6}$/.test(pinEl.value.trim())) { $('[data-erro-ab]').textContent = 'Para abrir com este valor, peça ao supervisor digitar o PIN.'; pinEl.focus(); return; }
      fim({ acao: 'abrir', fundoCentavos: informado, mostrou: true, local: Boolean(a.local), esperadoCentavos: esperado, origem: a.origem,
        registrar: { motivo: $('[data-motivo]').value, obs: $('[data-obs]').value.trim().slice(0, 140), pin: pinEl ? pinEl.value.trim() : '' } });
    };
    $('[data-abrir]').focus();
  });
}

// 🔐 PINs da abertura (pedido do dono, 19/12/2026): o balcão sempre confirma com o próprio PIN; se o valor contado for diferente
// do esperado, o PIN do supervisor também é obrigatório. O servidor confere os dois e devolve uma autorização (30 min).
// Devolve { autorizacaoId } | { dono: true } | { offline: true } (sem internet, sem diferença e PIN igual ao guardado no aparelho) | null (cancelou).
// pinCaixa / pinSupervisor: já digitados em outra tela (o PDV pede o PIN do operador no portão; a tela da diferença, o do supervisor).
export async function pinsAbertura({ api = apiCaixa, terminalId = null, informadoCentavos, divergente = false, pinCaixa = '', pinSupervisor = '' } = {}) {
  if (AppState.papelLoja === 'dono') return { dono: true };
  const informado = Math.round(Number(informadoCentavos) || 0);
  const tentar = async (pc, ps) => api({ acao: 'autorizarAbertura', informadoCentavos: informado, ...(terminalId ? { terminalId } : {}), pinCaixa: pc, ...(ps ? { pinSupervisor: ps } : {}) });
  const semInternet = (err) => err instanceof TypeError || !err.status || /internet/i.test(String(err.message || ''));
  const confereLocal = async (pin) => {
    try {
      const uid = auth.currentUser ? auth.currentUser.uid : '';
      const guardado = localStorage.getItem(`pdv_pinop_${AppState.lojaId}_${uid}`);
      if (!guardado) return false;
      const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${uid}:${AppState.lojaId}:${pin}`)))].map(b => b.toString(16).padStart(2, '0')).join('');
      return h === guardado;
    } catch (_) { return false; }
  };
  let pedirSup = Boolean(divergente), aviso = '', criar = false;
  // Os dois PINs já vieram de outra tela: tenta direto
  if (/^\d{4}$/.test(String(pinCaixa || '')) && (!pedirSup || /^\d{4,6}$/.test(String(pinSupervisor || '')))) {
    try { const d = await tentar(pinCaixa, pedirSup ? pinSupervisor : ''); return d.dono ? { dono: true } : { autorizacaoId: d.autorizacaoId }; }
    catch (err) {
      if (semInternet(err)) {
        if (!pedirSup && await confereLocal(pinCaixa)) return { offline: true };
        aviso = pedirSup ? 'Sem internet: com diferença na gaveta, o PIN do supervisor precisa ser conferido online.' : 'Sem internet: não deu para conferir o seu PIN agora.';
      } else {
        aviso = err.message;
        if (err.codigo === 'precisaSupervisor' || err.codigo === 'precisaDono') pedirSup = true;
        if (err.codigo === 'semPinCaixa') criar = true;
      }
      if (err.codigo !== 'pinCaixa' && err.codigo !== 'semPinCaixa') pinCaixa = String(pinCaixa); else pinCaixa = '';
      if (err.codigo === 'precisaSupervisor' || err.codigo === 'precisaDono') pinSupervisor = '';
    }
  }
  return new Promise((resolver) => {
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay ab-overlay';
    const desenhar = () => {
      overlay.innerHTML = `
        <form class="card ab-card ab-pins" novalidate role="dialog" aria-modal="true" aria-label="Confirmar a abertura do caixa">
          <h3>🔐 Abrir o caixa com ${formatarCentavos(informado)}</h3>
          <p class="gc-dica">${pedirSup ? 'O valor é diferente do esperado: além do seu PIN, o supervisor confirma com o PIN dele.' : 'Confirme com o seu PIN: fica registrado que foi você que abriu.'}</p>
          <label>${criar ? 'Crie o seu PIN (4 números, só seu)' : 'Seu PIN'}<input data-pin-meu type="password" inputmode="numeric" maxlength="4" autocomplete="off" class="pin-campo" placeholder="••••" value="${esc(pinCaixa || '')}" /></label>
          ${criar ? '<label>Repita o PIN<input data-pin-meu2 type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" class="pin-campo" placeholder="••••" /></label>' : ''}
          ${pedirSup ? `<label>PIN do supervisor (obrigatório)<input data-pin-sup type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" placeholder="••••" value="${esc(pinSupervisor || '')}" /></label>` : ''}
          <p class="pdv-erro" data-erro>${esc(aviso)}</p>
          <button class="btn-primary" type="submit">🔓 Abrir o caixa</button>
          <button class="btn-outline-sm" type="button" data-cancelar>Cancelar</button>
        </form>`;
      const f = overlay.querySelector('form');
      const foco = overlay.querySelector('[data-pin-meu]').value ? overlay.querySelector('[data-pin-sup]') : overlay.querySelector('[data-pin-meu]');
      (foco || overlay.querySelector('[data-pin-meu]')).focus();
      overlay.querySelector('[data-cancelar]').onclick = () => fim(null);
      f.onsubmit = async (e) => {
        e.preventDefault();
        const erro = overlay.querySelector('[data-erro]');
        const pc = overlay.querySelector('[data-pin-meu]').value.trim();
        const ps = pedirSup ? overlay.querySelector('[data-pin-sup]').value.trim() : '';
        if (!/^\d{4}$/.test(pc)) { erro.textContent = 'Digite o seu PIN (4 números).'; return; }
        if (criar && pc !== overlay.querySelector('[data-pin-meu2]').value.trim()) { erro.textContent = 'Os dois PINs estão diferentes.'; return; }
        if (pedirSup && !/^\d{4,6}$/.test(ps)) { erro.textContent = 'Peça ao supervisor digitar o PIN.'; return; }
        const btn = f.querySelector('button[type="submit"]');
        btn.disabled = true;
        try {
          if (criar) { try { await api({ acao: 'pinOperador', modo: 'definir', pin: pc }); } catch (err) { if (err.status !== 409) throw err; } }
          const d = await tentar(pc, ps);
          fim(d.dono ? { dono: true } : { autorizacaoId: d.autorizacaoId });
        } catch (err) {
          btn.disabled = false;
          if (semInternet(err)) {
            if (!pedirSup && await confereLocal(pc)) { fim({ offline: true }); return; }
            erro.textContent = pedirSup ? 'Sem internet: com diferença na gaveta, o PIN do supervisor precisa ser conferido online.' : 'Sem internet: não deu para conferir o seu PIN agora.';
            return;
          }
          aviso = err.message;
          pinCaixa = err.codigo === 'pinCaixa' || err.codigo === 'semPinCaixa' ? '' : pc;
          pinSupervisor = err.codigo === 'precisaSupervisor' || err.codigo === 'precisaDono' ? '' : ps;
          if (err.codigo === 'precisaSupervisor' || err.codigo === 'precisaDono') pedirSup = true;
          if (err.codigo === 'semPinCaixa') criar = true;
          desenhar();
        }
      };
    };
    const teclas = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fim(null); } };
    const fim = (v) => { document.removeEventListener('keydown', teclas, true); overlay.remove(); resolver(v); };
    document.addEventListener('keydown', teclas, true);
    document.body.appendChild(overlay);
    desenhar();
  });
}

// Grava a diferença da abertura no turno, pelo servidor (com o motivo). Sem internet: grava só os números, pelo aparelho.
export async function registrarDivergenciaAbertura({ api = apiCaixa, turnoId, conf }) {
  if (!turnoId || !conf || !conf.registrar) return;
  const local = () => registrarPassagem(turnoId, conf.esperadoCentavos, conf.fundoCentavos);
  if (conf.local) return local();
  try {
    const r = await api({ acao: 'registrarAbertura', turnoId, motivo: conf.registrar.motivo, obs: conf.registrar.obs || '',
      ...(conf.autorizacaoId ? { autorizacaoId: conf.autorizacaoId } : { pin: conf.registrar.pin || '' }) });
    if (r && r.registrado) showToast(r.pinErrado ? '⚠️ PIN do supervisor errado: a diferença foi registrada sem a conferência dele.' : `Diferença registrada${r.conferidoPorSupervisor ? ', conferida pelo supervisor' : ''}. O dono vê em Relatórios › Exceções.`, 7000);
  } catch (err) {
    if (err instanceof TypeError || !err.status || err.status >= 500) return local();
    showToast(err.message, 6000);
  }
}

// Média do faturamento dos últimos turnos (até 4) no mesmo dia da semana e no mesmo caixa
async function mediaMesmoDia(estado, turnoId) {
  const ini = estado.abertoEm?.toDate ? estado.abertoEm.toDate() : null;
  if (!ini) return null;
  const s = await getDocs(query(collection(db, 'lojas', AppState.lojaId, 'turnos'),
    where('abertoEm', '>=', Timestamp.fromMillis(ini.getTime() - 36 * 86400000)), where('abertoEm', '<', Timestamp.fromDate(ini))));
  const lista = s.docs.map(d => ({ id: d.id, ...d.data() }))
    .filter(t => t.id !== turnoId && t.status === 'fechado' && t.resumo && t.abertoEm?.toDate && t.abertoEm.toDate().getDay() === ini.getDay() && (t.terminalId || null) === (estado.terminalId || null))
    .sort((a, b) => b.abertoEm.toMillis() - a.abertoEm.toMillis()).slice(0, 4);
  if (lista.length < 2) return null;
  const m = Math.round(lista.reduce((a, t) => a + (Number(t.resumo.totalCentavos) || 0), 0) / lista.length);
  return m > 0 ? m : null;
}

// Opções do PDV: secundario (caixa extra: não mexe no estado da loja), filaPendente (vendas sem internet ainda no aparelho),
// pedirPin (supervisor), aoLog(acao, detalhes, autorizadoPor) e aoFechar(turnoId). Devolve true quando o caixa foi fechado.
// pedirPinGerencial: libera o saldo do turno para quem não é dono (no PDV usa o próprio pedirPin). operadorNome: quem está fechando.
// 💵 Quanto deveria ter na gaveta AGORA neste turno aberto (mesma conta do fechamento).
// Usado antes de tirar dinheiro da gaveta para pagar uma conta (contas-pagar.js).
export async function gavetaAgora(turnoId) {
  const [snap, snapFora, t] = await Promise.all([
    getDocs(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('turnoId', '==', turnoId))),
    getDocs(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('estornoNoTurnoId', '==', turnoId))),
    getDoc(doc(db, 'lojas', AppState.lojaId, 'turnos', turnoId))]);
  const d = t.exists() ? t.data() : {};
  const estado = { turnoId, movimentos: d.movimentos || [], fundoTrocoCentavos: d.fundoTrocoCentavos, estornosDeFora: snapFora.docs.map(x => ({ id: x.id, ...x.data() })) };
  return calcularResumo(snap.docs.map(x => ({ id: x.id, ...x.data() })), estado).dinheiroEsperadoCentavos;
}

export async function fecharCaixa(estado, opcoes = {}) {
  const { dono = false, secundario = false, filaPendente = 0, pedirPin = null, aoLog = null, aoFechar = null, aoPendencias = null, operadorNome = null } = opcoes;
  const pedirPinGerencial = opcoes.pedirPinGerencial || pedirPin;
  if (!estado?.turnoId) return false;
  if (filaPendente > 0) {
    showToast(`⚠️ ${filaPendente} venda(s) feitas sem internet ainda não subiram. Conecte a internet e espere enviar antes de fechar o caixa.`, 7000);
    return false;
  }
  let pedidos;
  try {
    const [snap, snapFora] = await Promise.all([
      getDocs(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('turnoId', '==', estado.turnoId))),
      getDocs(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('estornoNoTurnoId', '==', estado.turnoId)))]);
    pedidos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    estado = { ...estado, estornosDeFora: snapFora.docs.map(d => ({ id: d.id, ...d.data() })) };
    const t = await getDoc(doc(db, 'lojas', AppState.lojaId, 'turnos', estado.turnoId));
    if (t.exists()) {
      const d = t.data();
      if (d.status === 'fechado') { showToast('Este turno já foi fechado.'); return false; }
      estado = { ...estado, movimentos: d.movimentos || [], motoboyTransferidoCentavos: Number(d.motoboyTransferidoCentavos) || 0,
        terminalId: estado.terminalId || d.terminalId || null, operadorNome: estado.operadorNome || d.operadorNome || null,
        abertoEm: estado.abertoEm || d.abertoEm || null, numeroTurno: estado.numeroTurno || d.numeroTurno || null,
        fundoTrocoCentavos: estado.fundoTrocoCentavos ?? d.fundoTrocoCentavos, divergenciaPassagem: d.divergenciaPassagem || null,
        versaoFechamento: (Number(d.versao) || 0) + 1, motivoReabertura: d.reaberto ? d.motivoReabertura || null : null, snapshotIdAnterior: d.snapshotIdAnterior || null };
    }
  } catch (err) {
    console.error(err);
    showToast('Erro ao carregar os pedidos do turno.');
    return false;
  }
  const r = calcularResumo(pedidos, estado);
  if (estado.motoboyTransferidoCentavos) r.motoboyTransferidoCentavos = estado.motoboyTransferidoCentavos;
  // PDV: pedidos em andamento, dinheiro com motoboy ou corridas sem acerto travam o fechamento
  // (ou passam para outro caixa aberto / próximo turno com PIN). O servidor confere tudo.
  if (aoPendencias) {
    const escolha = await aoPendencias(r);
    if (escolha === 'transferido') return fecharCaixa(estado, opcoes);
    if (escolha !== 'motoboy_proximo' && escolha !== 'seguir') return false;
  }
  // Dinheiro ainda com motoboy: no PDV passa para o próximo turno (sem PIN); o supervisor faz o acerto depois
  if (pedirPin && r.dinheiroPendenteMotoboyCentavos > 0 && !estado.motoboyTransferidoCentavos) {
    const passar = aoPendencias ? true : await confirmarNaTela({ titulo: '🛵 Dinheiro ainda com motoboys', texto: `Motoboys ainda estão com ${formatarCentavos(r.dinheiroPendenteMotoboyCentavos)} em dinheiro de clientes (sem acerto). Passar esse valor para o próximo turno? O supervisor faz o acerto depois.`, confirmar: 'Passar para o próximo turno' });
    if (!passar) return false;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId, 'turnos', estado.turnoId), { motoboyTransferidoCentavos: r.dinheiroPendenteMotoboyCentavos, motoboyTransferidoPor: auth.currentUser?.uid || null });
    } catch (err) { console.error(err); showToast(err.code === 'permission-denied' ? 'Este caixa está no turno de outro operador: ele, o gerente ou o dono fecham.' : 'Não foi possível registrar. Tente de novo.', 6000); return false; }
    if (aoLog) aoLog('TRANSFERENCIA_MOTOBOY', { valorCentavos: r.dinheiroPendenteMotoboyCentavos }, dono ? 'Dono' : 'Caixa (acerto com o supervisor depois)');
    r.motoboyTransferidoCentavos = r.dinheiroPendenteMotoboyCentavos;
  }

  // Passo 1: pendências (pedidos em andamento, troco na rua, motoboys sem acerto)
  const NOME_STATUS = { novo: 'Novo', preparo: 'Em preparo', entrega: 'Em rota' };
  const emAndamento = pedidos.filter(p => NOME_STATUS[p.status] || p.status === 'pronto').map(p => ({ id: p.id, numero: p.numeroPedido || p.id.slice(0, 6), status: NOME_STATUS[p.status] || 'Pronto',
    valorCentavos: Number(p.totalCentavos) || 0, entrega: p.tipoEntrega === 'entrega',
    dinheiro: p.formaPagamento === 'dinheiro' && p.pagamentoStatus !== 'aprovado', motoboy: p.motoboyNome ? String(p.motoboyNome).split(/\s+/)[0] : null }));
  const trocos = (estado.movimentos || []).filter(m => m.tipo === 'troco_motoboy' && m.status === 'em_transito').map(m => ({ motoboyId: m.motoboyId || null, nome: m.motoboyNome, valorCentavos: Number(m.valorCentavos) || 0 }));
  const semAcerto = new Set(pedidos.filter(p => p.motoboyId && p.status === 'concluido' && !p.acertoId).map(p => p.motoboyId)).size;
  const nivelTurno = nivelCaixaAberto(estado.abertoEm?.toMillis ? estado.abertoEm.toMillis() : 0, Date.now(), horaFecharHoje(AppState.lojaDados));
  const guarda = await guardaPendencias({ emAndamento, trocos, acertosPendentes: aoPendencias ? 0 : semAcerto, motoboysPendentes: (r.motoboys || []).filter(m => m.pendente),
    turnoVelho: nivelTurno.nivel ? nivelTurno : null });
  if (!guarda) return false;
  // Passar para o próximo turno: quem transfere é o servidor ao selar (turnoId vazio + já contado marcado).
  const ocorrencias = [...guarda.ocorrencias];
  if (aoPendencias && semAcerto) ocorrencias.push(`Fechado com ${semAcerto} motoboy(s) sem acerto (liberado no caixa)`);
  if (r.motoboyTransferidoCentavos) ocorrencias.push(`Dinheiro com motoboys passou para o próximo turno: ${formatarCentavos(r.motoboyTransferidoCentavos)}`);
  if (estado.motivoReabertura) ocorrencias.push(`Turno reaberto (revisão v${estado.versaoFechamento}): ${estado.motivoReabertura}`);
  if (estado.divergenciaPassagem) {
    const dv = estado.divergenciaPassagem;
    const motivoDv = dv.motivoTexto ? ` (motivo: ${String(dv.motivoTexto).slice(0, 80)}${dv.obs ? ` · ${String(dv.obs).slice(0, 80)}` : ''})` : '';
    ocorrencias.push(dv.origem === 'padrao'
      ? `Abertura diferente do fundo padrão: padrão ${formatarCentavos(dv.esperadoCentavos)}, abertura informou ${formatarCentavos(dv.informadoCentavos)}${motivoDv}`
      : `Divergência na passagem de turno: anterior deixou ${formatarCentavos(dv.esperadoCentavos)}, abertura informou ${formatarCentavos(dv.informadoCentavos)}${motivoDv}`);
  }

  // Passo 2: contagem cega (com dupla checagem se der diferença)
  // ⚖️ Tolerância do dono (0 a R$ 50,00) e 💳 cartão/💠 Pix às cegas (ligado por padrão; o dono desliga em ⚙ Caixa e taxas)
  const lojaCfg = AppState.lojaDados || {};
  const tolerancia = Math.min(5000, Math.max(0, Math.round(Number(lojaCfg.toleranciaCaixaCentavos) || 0)));
  const cartaoPix = lojaCfg.contagemCartaoPix === false ? null : { cartao: Number(r.contagemCartaoEsperadoCentavos) || 0, pix: Number(r.contagemPixEsperadoCentavos) || 0 };
  const contagem = await contagemCega({ turnoId: estado.turnoId, esperado: r.dinheiroEsperadoCentavos, cartaoPix, tolerancia,
    registrar: (contado, tentativas, cp) => apiCaixa({ acao: 'registrarContagem', turnoId: estado.turnoId, terminalId: estado.terminalId || undefined, contadoCentavos: contado, tentativas,
      ...(cp ? { cartaoCentavos: cp.cartao, pixCentavos: cp.pix } : {}) }) });
  if (!contagem) return false;
  const contado = contagem.contado;
  r.informadoDinheiroGavetaCentavos = contado;
  r.diferencaDinheiroCentavos = contado - r.dinheiroEsperadoCentavos;

  // Saldo do turno (gerencial): corridas, diárias/bônus confirmados no turno e todas as despesas
  const calcularLucro = async () => {
    let diariasBonusCentavos = 0, semDiarias = false;
    try {
      const desde = estado.abertoEm?.toMillis ? estado.abertoEm.toMillis() : 0;
      const u = auth.currentUser;
      const resp = await fetch('/api/acertos', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, acao: 'historico' }) });
      const d = await resp.json().catch(() => ({}));
      if (!resp.ok) semDiarias = true;
      for (const a of (resp.ok && d.acertos) || []) {
        // Cada diária/bônus entra só no caixa onde o acerto foi lançado (com 2 caixas abertos, não desconta 2 vezes).
        // Acerto antigo, sem turno gravado: segue a regra de antes (confirmado depois da abertura).
        const doTurno = a.turnoId ? a.turnoId === estado.turnoId : (a.confirmadoEm && new Date(a.confirmadoEm).getTime() >= desde);
        if (a.confirmadoEm && doTurno) diariasBonusCentavos += (Number(a.diariaCentavos) || 0) + (Number(a.bonusCentavos) || 0);
      }
    } catch (_) { semDiarias = true; }
    // Taxa estimada (% configurável, padrão 0%) sobre o que passa por maquininha ou pagamento online
    const taxaPct = Math.min(30, Math.max(0, Number(AppState.lojaDados && AppState.lojaDados.taxaPagamentoPct) || 0));
    const baseTaxa = r.canais.online.pix + r.canais.online.cartao + r.canais.presencial.cartao;
    const taxas = Math.round(baseTaxa * taxaPct / 100);
    const saldo = r.totalCentavos - r.corridasMotoboyCentavos - diariasBonusCentavos - r.despesasCentavos - taxas;
    // Estornos já ficam fora do faturamento (pedido cancelado), por isso não são descontados de novo
    // B3 (auditoria): mostra quanto foi estornado no turno, só para informar (o saldo já não conta essas vendas)
    return { corridas: r.corridasMotoboyCentavos, diariasBonus: diariasBonusCentavos, despesas: r.despesasCentavos, estornos: 0, estornosInfo: r.estornosCentavos || 0, taxas, taxaPct, saldo, semDiarias };
  };

  // Passo 3: revisão, checklist e selagem
  const operadorFechou = operadorNome || auth.currentUser?.displayName || null;
  const ref = doc(db, 'lojas', AppState.lojaId, 'turnos', estado.turnoId);
  const fechou = await telaRevisao({
    r, estado, contado, cedulas: contagem.cedulas, tentativas: contagem.tentativas, ocorrencias, tolerancia,
    cartaoPix: cartaoPix && contagem.cartao != null ? { cartao: { contado: contagem.cartao, esperado: cartaoPix.cartao }, pix: { contado: contagem.pix, esperado: cartaoPix.pix } } : null, acertosPendentes: guarda.acertosPendentes || semAcerto > 0,
    pedidosTransferidos: guarda.pedidosTransferidos || [], pendenciasTroco: guarda.pendenciasTroco || [],
    operadorFechou, podeVerGerencial: dono,
    liberarGerencial: async () => (pedirPinGerencial ? Boolean(await pedirPinGerencial('ver o saldo do turno')) : (showToast('Só o dono vê o saldo do turno.'), false)),
    calcularLucro, media: () => mediaMesmoDia(estado, estado.turnoId),
    corrigirPagamento: () => corrigirPagamento({ pedidos, ehDono: dono, api: (c) => apiCaixa({ terminalId: estado.terminalId || undefined, turnoId: estado.turnoId, ...c }) }),
    aoSelar: async (snapshot, lucroVisto, pins = {}) => {
      try {
        // 🔐 Primeiro fechamento sem PIN: cria o PIN de quem está fechando (uma vez só; depois só o dono troca)
        if (pins.criarPin) {
          try { await apiCaixa({ acao: 'pinOperador', modo: 'definir', pin: pins.pinCaixa }); }
          catch (err) { if (err.status !== 409) return { codigo: 'semPinCaixa', erro: err.message }; }
        }
        // O servidor grava o snapshot imutável (fechamentos_caixa/{turno}_v{versão}) e fecha o turno.
        // Repetir o envio (clique duplo, internet caindo no meio) não cria outro fechamento.
        let lucro = lucroVisto;
        if (!lucro) { try { lucro = await calcularLucro(); } catch (_) { lucro = null; } }
        const financeiro = lucro ? { saldoLiquidoCentavos: lucro.saldo, corridasCentavos: lucro.corridas, diariasBonusCentavos: lucro.diariasBonus, despesasCentavos: lucro.despesas, taxasCentavos: lucro.taxas, taxaPct: lucro.taxaPct, semDiarias: Boolean(lucro.semDiarias) } : null;
        await apiCaixa({ acao: 'selarFechamento', terminalId: estado.terminalId || undefined, turnoId: estado.turnoId, snapshot, resumo: r, financeiro,
          ...(pins.pinCaixa ? { pinCaixa: pins.pinCaixa } : {}), ...(pins.pinSupervisor ? { pinSupervisor: pins.pinSupervisor } : {}) });
        if (!opcoes.semBastao) {
          setDoc(refBastao(snapshot.terminalId), { bastao: true, fundoMantidoCentavos: snapshot.fundoMantidoCentavos, turnoId: estado.turnoId, snapshotId: snapshot.snapshotId, emMs: Date.now() })
            .catch(err => console.error('bastão', err));
        }
        if (!secundario) await setDoc(refEstado(), { caixaAberto: false, turnoId: null, ultimoTurnoId: estado.turnoId, fechadoEm: serverTimestamp() }, { merge: true });
        showToast(`Caixa fechado e selado (#${snapshot.snapshotId}).`, 5000);
        if (aoFechar) { try { aoFechar(estado.turnoId); } catch (_) {} }
        window.dispatchEvent(new CustomEvent('dp:turno-fechado')); // troca de turno: boa hora para atualizar o app
        return true;
      } catch (err) {
        console.error(err);
        // PIN faltando ou errado: a tela do fechamento mostra o campo certo (nada foi gravado)
        if (err.codigo && ['pinCaixa', 'semPinCaixa', 'precisaSupervisor', 'precisaDono'].includes(err.codigo)) return { codigo: err.codigo, erro: err.message };
        showToast(`${err.message || 'Erro ao fechar o caixa.'} A contagem continua guardada neste aparelho.`, 7000);
        return false;
      }
    }
  });
  // Corrigiu a forma de pagamento de um pedido: refaz as contas (a contagem fica guardada)
  if (fechou === 'recalcular') return fecharCaixa(estado, opcoes);
  return fechou;
}

// Pausa/retoma os pedidos online na hora (imprevisto, cozinha lotada...)
export async function pausarPedidos(pausar, minutos = 0) {
  try {
    const ateMs = pausar && minutos > 0 ? Date.now() + minutos * 60000 : null;
    await setDoc(refEstado(), { pausada: !!pausar, pausadaEm: pausar ? serverTimestamp() : null, pausadaAteMs: ateMs }, { merge: true });
    showToast(pausar ? `⏸ Pedidos online pausados${ateMs ? ` até ${new Date(ateMs).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} (volta sozinho)` : ''}.` : '▶ Pedidos online liberados.');
  } catch (err) {
    console.error(err);
    showToast('Não foi possível alterar. Confira as regras do Firestore.');
  }
}

// Reabrir um fechamento selado (v1 → v2): PIN do supervisor + motivo. Logo em seguida abre a recontagem.
// O fechamento antigo fica guardado como "reaberto" e o novo sai como "Revisado v2".
export async function reabrirFechamento(turnoId, { dono = false, operadorNome = null } = {}) {
  const motivo = await pedirMotivoNaTela('↺ Reabrir este fechamento', 'Qual o motivo? (ex.: esqueci de lançar uma despesa)');
  if (!motivo) return false;
  const pin = await pedirPinServidor('reabrir o fechamento', dono);
  if (pin === null) return false;
  let d;
  try { d = await apiCaixa({ acao: 'reabrirTurno', turnoId, motivo, pin }); }
  catch (err) { showToast(err.message, 6000); return false; }
  showToast(`Fechamento reaberto. Conte a gaveta de novo para gerar a versão v${d.versaoNova}.`, 6000);
  const t = d.turno || {};
  return fecharCaixa({ turnoId, terminalId: t.terminalId || null, numeroTurno: t.numeroTurno, operadorNome: t.operadorNome, fundoTrocoCentavos: t.fundoTrocoCentavos,
    abertoEm: t.abertoEmMs ? Timestamp.fromMillis(t.abertoEmMs) : null }, { dono, secundario: true, operadorNome });
}
