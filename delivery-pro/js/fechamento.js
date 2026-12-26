// Fechamento de caixa v2: contagem cega (com calculadora de cédulas e rascunho no aparelho),
// dupla checagem da diferença, tela de revisão em formato de recibo, checklist, impressão térmica e resumo no WhatsApp.
// Quem chama (turno.js) monta o resumo e grava; aqui fica só a tela.
import { formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';

// Motivos rápidos para a diferença do fechamento (pedido do dono, 20/12/2026). A pessoa escolhe um e completa com o detalhe.
const MOTIVOS_FALTA = ['Troco dado errado', 'Sangria ou despesa não lançada', 'Erro de digitação na contagem', 'Troco ou acerto do motoboy', 'Venda em dinheiro lançada como cartão/Pix'];
const MOTIVOS_SOBRA = ['Troco recebido a mais', 'Venda não registrada', 'Erro de digitação na contagem', 'Suprimento não lançado', 'Cartão/Pix lançado como dinheiro'];
const MOTIVOS_TODOS = [...new Set([...MOTIVOS_FALTA, ...MOTIVOS_SOBRA, 'Maquininha ou Pix com valor diferente'])];
export const motivosRapidos = (diferenca) => (diferenca < 0 ? MOTIVOS_FALTA : diferenca > 0 ? MOTIVOS_SOBRA : ['Maquininha ou Pix com valor diferente', 'Erro de digitação na contagem']);

const reais = (c) => formatarCentavos(Number(c) || 0);
const sinal = (c) => (c > 0 ? '+ ' : c < 0 ? '− ' : '') + reais(Math.abs(c));

export function paraCentavos(t) {
  let s = String(t ?? '').replace(/R\$|\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
const paraTexto = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');

// ---------- Rascunho no aparelho (queda de internet, aba fechada sem querer) ----------
const chaveRascunho = (turnoId) => `rascunho_fechamento_${turnoId}`;
export function lerRascunho(turnoId) {
  try { return JSON.parse(localStorage.getItem(chaveRascunho(turnoId)) || 'null') || {}; } catch (_) { return {}; }
}
function salvarRascunho(turnoId, dados) {
  try { localStorage.setItem(chaveRascunho(turnoId), JSON.stringify({ ...lerRascunho(turnoId), ...dados, em: Date.now() })); } catch (_) {}
}
export function apagarRascunho(turnoId) {
  try { localStorage.removeItem(chaveRascunho(turnoId)); } catch (_) {}
}

const CEDULAS = [20000, 10000, 5000, 2000, 1000, 500, 200];

// ---------- Passo 1: pendências (pedidos em andamento, troco na rua, acerto de motoboy) ----------
// Devolve { ocorrencias, acertosPendentes, pedidosTransferidos, pendenciasTroco } ou null (voltou para resolver).
export function guardaPendencias({ emAndamento = [], trocos = [], acertosPendentes = 0, motoboysPendentes = [], turnoVelho = null }) {
  const quemFalta = motoboysPendentes.filter(m => m.semAcerto > 0 || m.dinheiroNaRuaCentavos > 0).slice(0, 12);
  const descFalta = (m) => `${String(m.nome || 'Motoboy').split(/\s+/)[0]}${m.dinheiroNaRuaCentavos ? ` ${reais(m.dinheiroNaRuaCentavos)} de clientes` : ''}${m.trocoNaRuaCentavos ? ` + ${reais(m.trocoNaRuaCentavos)} de troco` : ''}`;
  if (!emAndamento.length && !trocos.length && !acertosPendentes && !turnoVelho) return Promise.resolve({ ocorrencias: [], acertosPendentes: false, pedidosTransferidos: [], pendenciasTroco: [] });
  return new Promise((resolver) => {
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay';
    overlay.innerHTML = `
      <div class="card fc-modal" role="dialog" aria-modal="true">
        <div class="fc-cab">
          <span class="fc-ic ${emAndamento.length || trocos.length ? 'fc-ic-verm' : 'fc-ic-amar'}" aria-hidden="true">${emAndamento.length || trocos.length ? '⛔' : '⚠️'}</span>
          <div><h3>${turnoVelho ? 'Fechamento guiado' : emAndamento.length || trocos.length ? 'Antes de fechar' : 'Atenção'}</h3>
          <small>${(() => { const n = (emAndamento.length ? 1 : 0) + (trocos.length ? 1 : 0); return n ? `Resolva ${n === 1 ? 'este ponto' : 'estes 2 pontos'}` : 'Leia antes de continuar'; })()}</small></div>
          <button type="button" class="fc-xr" data-voltar-x aria-label="Voltar">✕</button>
        </div>
        ${turnoVelho ? `<div class="fc-al fc-al-amar"><strong>${turnoVelho.titulo}</strong>
          <p class="fc-al-sub">${turnoVelho.texto}</p>
          <ol class="fc-passos">
            <li>Confira os pedidos em andamento abaixo</li>
            <li>Confira os acertos pendentes dos motoboys</li>
            <li>Conte a gaveta na próxima tela (contagem cega)</li>
            <li>Feche e abra um turno novo para o dia ficar certo</li>
          </ol></div>` : ''}
        ${emAndamento.length ? `
          <div class="fc-al fc-al-verm">
            <strong>📦 ${emAndamento.length === 1 ? '1 pedido ainda em aberto' : `${emAndamento.length} pedidos ainda em aberto`}</strong>
            <ul class="fc-abertos">${emAndamento.slice(0, 12).map(p => `<li><span>${p.entrega ? '🛵' : '🏪'} <b>#${esc(p.numero)}</b> · ${esc(p.status)}${p.motoboy ? ` · ${esc(p.motoboy)}` : ''}</span>${p.valorCentavos ? `<span class="${p.dinheiro ? 'fc-ab-din' : ''}">${p.dinheiro ? '💵 ' : ''}${reais(p.valorCentavos)}</span>` : ''}</li>`).join('')}${emAndamento.length > 12 ? `<li>… e mais ${emAndamento.length - 12}</li>` : ''}</ul>
            ${(() => { const din = emAndamento.filter(p => p.dinheiro).reduce((a, p) => a + (p.valorCentavos || 0), 0); return din ? `<div class="fc-ab-aviso">💵 <b>${reais(din)} em dinheiro ainda não chegou.</b> Se fechar agora, esses pedidos <b>passam para o próximo turno</b> e <b>não entram no faturamento deste fechamento</b>: a venda conta no turno em que o pedido concluir. O que já foi pago e contado aqui fica marcado para não somar duas vezes. <b>O melhor é esperar esses pedidos terminarem.</b></div>` : ''; })()}
            <div class="fc-escolhas">
              <button type="button" class="fc-opc" data-finalizar><i aria-hidden="true"></i>⏳ Esperar e finalizar os pedidos</button>
              <button type="button" class="fc-opc" data-passar aria-pressed="false"><i aria-hidden="true"></i>➡️ Fechar e passar para o próximo turno (fora deste faturamento)</button>
            </div>
          </div>` : ''}
        ${trocos.length ? `
          <div class="fc-al fc-al-amar">
            <strong>🛵 Troco com motoboy não devolvido</strong>
            <p class="fc-al-sub">${trocos.map(t => `${esc(t.nome || 'Motoboy')} · ${reais(t.valorCentavos)}`).join(' &nbsp;·&nbsp; ')}</p>
            <div class="fc-escolhas">
              <button type="button" class="fc-opc" data-devolver><i aria-hidden="true"></i>↩️ Receber o troco de volta</button>
              <button type="button" class="fc-opc" data-troco aria-pressed="false"><i aria-hidden="true"></i>🧾 Deixar como pendência ${trocos.length === 1 && trocos[0].nome ? `do ${esc(String(trocos[0].nome).split(/\s+/)[0])}` : 'do motoboy'}</button>
            </div>
          </div>` : ''}
        ${acertosPendentes ? `
          <div class="fc-al fc-al-amar">
            <strong>🛵 ${acertosPendentes === 1 ? '1 motoboy com acerto pendente' : `${acertosPendentes} motoboys com acerto pendente`} neste turno</strong>
            ${quemFalta.length ? `<p class="fc-al-sub">${quemFalta.map(m => `🛵 ${esc(descFalta(m))}`).join(' &nbsp;·&nbsp; ')}</p>` : ''}
            <p class="fc-al-sub">O melhor é acertar antes de fechar (🗺️ Motoboys → 💰 Hoje e acerto). Se fechar mesmo assim, fica anotado no fechamento, e o dinheiro entra no caixa de quem fizer o acerto depois.</p>
          </div>` : ''}
        <p class="pdv-erro" data-erro></p>
        <button class="fc-btn fc-btn-lar" type="button" data-seguir>${acertosPendentes && !emAndamento.length && !trocos.length ? 'Entendi, continuar ➜' : 'Seguir para a contagem ➜'}</button>
        <button class="fc-btn fc-btn-cl" type="button" data-voltar>Voltar e resolver agora</button>
      </div>`;
    document.body.appendChild(overlay);
    const $ = (q) => overlay.querySelector(q);
    let passar = false, trocoPendente = false;
    const fim = (v) => { overlay.remove(); resolver(v); };
    $('[data-voltar]').onclick = () => fim(null);
    $('[data-voltar-x]').onclick = () => fim(null);
    if ($('[data-finalizar]')) $('[data-finalizar]').onclick = () => { showToast('Finalize os pedidos na tela de pedidos e depois feche o caixa de novo.', 5000); fim(null); };
    if ($('[data-devolver]')) $('[data-devolver]').onclick = () => { showToast('Faça o acerto do motoboy (🗺️ Motoboys → 💰 Hoje e acerto): o troco volta para a gaveta. Depois feche o caixa.', 6000); fim(null); };
    if ($('[data-passar]')) $('[data-passar]').onclick = (e) => { passar = !passar; e.currentTarget.classList.toggle('fc-escolhido', passar); e.currentTarget.setAttribute('aria-pressed', String(passar)); $('[data-erro]').textContent = ''; };
    if ($('[data-troco]')) $('[data-troco]').onclick = (e) => { trocoPendente = !trocoPendente; e.currentTarget.classList.toggle('fc-escolhido', trocoPendente); e.currentTarget.setAttribute('aria-pressed', String(trocoPendente)); $('[data-erro]').textContent = ''; };
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fim(null); } });
    $('[data-seguir]').onclick = () => {
      const erro = $('[data-erro]');
      if (emAndamento.length && !passar) { erro.textContent = 'Escolha: finalizar os pedidos agora ou transferir para o próximo turno.'; return; }
      if (trocos.length && !trocoPendente) { erro.textContent = 'Escolha: receber o troco de volta ou converter em pendência do motoboy.'; return; }
      const ocorrencias = [];
      if (emAndamento.length) ocorrencias.push(`${emAndamento.length} pedido(s) em aberto transferidos para o próximo turno: ${emAndamento.slice(0, 20).map(p => '#' + p.numero).join(', ')}`);
      if (trocos.length) ocorrencias.push(`Vale-troco convertido em pendência do motoboy: ${trocos.map(t => `${t.nome || 'motoboy'} ${reais(t.valorCentavos)}`).join(', ')}`);
      if (acertosPendentes) ocorrencias.push(`Fechado com ${acertosPendentes} motoboy(s) sem acerto (corridas provisionadas)${quemFalta.length ? `: ${quemFalta.map(descFalta).join(', ')}` : ''}`);
      fim({ ocorrencias, acertosPendentes: acertosPendentes > 0,
        pedidosTransferidos: emAndamento.slice(0, 50).map(p => ({ numero: String(p.numero), status: p.status })),
        pendenciasTroco: trocos.map(t => ({ motoboyId: t.motoboyId || null, nome: t.nome || null, valorCentavos: t.valorCentavos })) });
    };
    $('[data-seguir]').focus();
  });
}

// ---------- PIN do supervisor para as ações conferidas no servidor (o dono logado não precisa) ----------
// Devolve '' (dono), o PIN digitado, ou null (cancelou).
export function pedirPinServidor(motivo, ehDono = false) {
  if (ehDono) return Promise.resolve('');
  return new Promise((resolver) => {
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay';
    overlay.innerHTML = `
      <form class="card fc-modal" style="max-width:340px; text-align:center;" novalidate>
        <h3>🔐 PIN do supervisor</h3>
        <p class="gc-dica" style="margin:6px 0 10px;">Para ${esc(motivo)}, peça ao dono ou supervisor digitar o PIN.</p>
        <input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" placeholder="••••" />
        <button class="fc-btn fc-btn-verde" type="submit">Confirmar</button>
        <button class="fc-btn fc-btn-cl" type="button" data-fechar>Cancelar</button>
      </form>`;
    document.body.appendChild(overlay);
    const f = overlay.querySelector('form');
    const fim = (v) => { overlay.remove(); resolver(v); };
    f.pin.focus();
    overlay.querySelector('[data-fechar]').onclick = () => fim(null);
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fim(null); } });
    f.onsubmit = (e) => { e.preventDefault(); const pin = f.pin.value.trim(); if (!/^\d{4}$/.test(pin)) { showToast('O PIN tem 4 números.'); return; } fim(pin); };
  });
}

// ---------- Corrigir a forma de pagamento de um pedido antes do fechamento (fica na auditoria) ----------
// pedidos: lista do turno. api(corpo) chama /api/pdv. Devolve true se algum pedido mudou.
const NOME_FORMA = { dinheiro: 'Dinheiro', cartao: 'Cartão', cartao_entrega: 'Cartão', debito: 'Débito', credito: 'Crédito', pix: 'Pix' };
export function corrigirPagamento({ pedidos = [], ehDono = false, api }) {
  const elegiveis = pedidos.filter(p => !['cancelado', 'aguardando_pagamento', 'agendado'].includes(p.status) && NOME_FORMA[p.formaPagamento]
    && !(p.pagamentoStatus === 'aprovado' && ['pix', 'cartao', 'credito', 'debito'].includes(p.formaPagamento))
    && !(Array.isArray(p.pagamentos) && p.pagamentos.length > 1) && !p.acertoId)
    .sort((a, b) => (Number(b.numeroPedido) || 0) - (Number(a.numeroPedido) || 0));
  return new Promise((resolver) => {
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay';
    overlay.innerHTML = `
      <form class="card fc-modal" novalidate role="dialog" aria-modal="true">
        <h3>✏️ Corrigir forma de pagamento</h3>
        <p class="gc-dica">Use quando o pedido foi lançado com a forma errada (ex.: era Pix e entrou como dinheiro). Fica registrado na auditoria.</p>
        ${elegiveis.length ? `
          <label>Pedido<select name="pedido">${elegiveis.slice(0, 200).map(p => `<option value="${esc(p.id)}">#${esc(p.numeroPedido || p.id.slice(0, 6))} · ${reais(p.totalCentavos)} · ${esc(NOME_FORMA[p.formaPagamento])}${p.clienteNome ? ' · ' + esc(String(p.clienteNome).split(/\s+/)[0]) : ''}</option>`).join('')}</select></label>
          <label>Forma correta<select name="forma"><option value="dinheiro">💵 Dinheiro</option><option value="cartao">💳 Cartão (maquininha)</option><option value="pix">💠 Pix</option></select></label>
          <label>Motivo<input name="motivo" maxlength="200" placeholder="Ex.: cliente pagou no Pix, lançado errado" /></label>
          ${ehDono ? '' : '<label>PIN do supervisor<input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••" /></label>'}
          <p class="pdv-erro" data-erro></p>
          <button class="fc-btn fc-btn-verde" type="submit">Salvar correção</button>`
        : '<p class="gc-dica">Nenhum pedido deste turno pode ser corrigido aqui (pagos online, divididos ou já acertados com o motoboy ficam de fora).</p>'}
        <button class="fc-btn fc-btn-cl" type="button" data-fechar>Voltar</button>
      </form>`;
    document.body.appendChild(overlay);
    const f = overlay.querySelector('form');
    let mudou = false;
    const fim = () => { overlay.remove(); resolver(mudou); };
    overlay.querySelector('[data-fechar]').onclick = fim;
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fim(); } else if (e.key === 'Enter') e.stopPropagation(); });
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!elegiveis.length) return;
      const erro = overlay.querySelector('[data-erro]');
      erro.textContent = '';
      const motivo = f.motivo.value.trim();
      if (motivo.length < 5) { erro.textContent = 'Escreva o motivo da correção.'; return; }
      const pin = f.pin ? f.pin.value.trim() : '';
      if (f.pin && !/^\d{4}$/.test(pin)) { erro.textContent = 'Digite o PIN do supervisor (4 números).'; return; }
      const btn = f.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        await api({ acao: 'trocarPagamento', pedidoId: f.pedido.value, forma: f.forma.value, motivo, pin });
        mudou = true;
        showToast('Forma de pagamento corrigida. O fechamento será recalculado.', 5000);
        fim();
      } catch (err) { erro.textContent = err.message; btn.disabled = false; }
    };
  });
}

// ---------- Passo 2: contagem cega com dupla checagem ----------
// Devolve { contado, cedulas, tentativas } ou null (cancelou; o rascunho fica guardado).
// registrar(contado, tentativas): grava a contagem confirmada no servidor ANTES de a tela mostrar o esperado (contagem blindada)
// cartaoPix: { cartao, pix } esperados (centavos) quando a loja confere cartão e Pix às cegas; null = só a gaveta.
// tolerancia: diferença (centavos) que não pede recontagem. registrar(contado, tentativas, { cartao, pix }).
export function contagemCega({ turnoId, esperado, registrar = null, cartaoPix = null, tolerancia = 0 }) {
  return new Promise((resolver) => {
    const rasc = lerRascunho(turnoId);
    // A recontagem obrigatória vale para o mesmo valor esperado; se ele mudou (pagamento corrigido), pede de novo
    let tentativas = rasc.esperadoTentativa === esperado ? Number(rasc.tentativas) || 0 : 0;
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay';
    overlay.innerHTML = `
      <form class="card fc-modal" novalidate role="dialog" aria-modal="true">
        <div class="fc-cab">
          <span class="fc-ic" aria-hidden="true">🔒</span>
          <div><h3>Contar a gaveta</h3><small>Contagem às cegas</small></div>
          <button type="button" class="fc-xr" data-fechar-x aria-label="Cancelar">✕</button>
        </div>
        <p class="fc-dica2">Conte <strong>todo</strong> o dinheiro da gaveta (notas, moedas e troco). O sistema só mostra quanto deveria ter <strong>depois</strong> da contagem.</p>
        <label class="fc-rot" for="fc-valor">Dinheiro contado na gaveta</label>
        <div class="fc-grande"><span aria-hidden="true">R$</span><input id="fc-valor" name="valor" type="text" inputmode="decimal" placeholder="0,00" autocomplete="off" class="fc-valor-grande" /></div>
        <div class="fc-rot">Ou conte por notas</div>
        <div class="fc-cedulas" data-painel-cedulas>
          ${CEDULAS.map(c => `<div class="fc-ced"><span class="fc-nota fc-nota-${c / 100}" aria-hidden="true">${c / 100}</span>
            <div class="fc-q"><button type="button" data-menos-ced="${c}" aria-label="Menos uma nota de ${c / 100}">−</button><input type="number" min="0" step="1" inputmode="numeric" data-ced="${c}" placeholder="0" aria-label="Notas de ${c / 100} reais" /><button type="button" data-mais-ced="${c}" aria-label="Mais uma nota de ${c / 100}">+</button></div></div>`).join('')}
          <div class="fc-ced"><span class="fc-nota fc-nota-moeda" aria-hidden="true">🪙</span><input type="text" inputmode="decimal" data-moedas placeholder="0,00" aria-label="Moedas (R$)" class="fc-moedas" /></div>
        </div>
        <p class="fc-cedulas-total"><span>Soma das notas e moedas</span><strong data-total-ced>R$ 0,00</strong></p>
        ${cartaoPix ? `<div class="fc-cp" data-cartao-pix>
          <div class="fc-rot">💳 Cartão e 💠 Pix também às cegas</div>
          <label class="fc-cp-l" for="fc-cartao"><span>Cartão: soma dos comprovantes de cartão deste turno (maquininha do caixa e dos motoboys)</span>
            <span class="fc-cp-campo">R$ <input id="fc-cartao" data-cp="cartao" type="text" inputmode="decimal" placeholder="0,00" autocomplete="off" /></span></label>
          <label class="fc-cp-l" for="fc-pix"><span>Pix: quanto entrou de Pix neste turno pelo extrato da loja (balcão e entregas, sem o Pix do site)</span>
            <span class="fc-cp-campo">R$ <input id="fc-pix" data-cp="pix" type="text" inputmode="decimal" placeholder="0,00" autocomplete="off" /></span></label>
          <p class="fc-dica2">Não teve? Digite 0,00. O sistema só mostra quanto deveria ter depois.</p>
        </div>` : ''}
        <div class="fc-bloco-alerta fc-amarelo hidden" data-aviso></div>
        <button class="fc-btn fc-btn-verde" type="submit">Conferir ➜</button>
        <button class="fc-btn fc-btn-cl" type="button" data-fechar>Cancelar (a contagem fica guardada)</button>
      </form>`;
    document.body.appendChild(overlay);
    const f = overlay.querySelector('form');
    const painel = overlay.querySelector('[data-painel-cedulas]');
    const aviso = overlay.querySelector('[data-aviso]');
    const cedulasAtuais = () => {
      const o = {};
      painel.querySelectorAll('[data-ced]').forEach(i => { const q = Math.max(0, Math.floor(Number(i.value) || 0)); if (q) o[i.dataset.ced] = q; });
      const m = paraCentavos(painel.querySelector('[data-moedas]').value);
      if (m) o.moedas = m;
      return o;
    };
    const totalCedulas = (o) => Object.entries(o).reduce((a, [k, q]) => a + (k === 'moedas' ? q : Number(k) * q), 0);
    // Volta o rascunho
    if (rasc.valor) f.valor.value = rasc.valor;
    if (rasc.cedulas && Object.keys(rasc.cedulas).length) {
      for (const [k, q] of Object.entries(rasc.cedulas)) {
        if (k === 'moedas') painel.querySelector('[data-moedas]').value = paraTexto(q);
        else { const i = painel.querySelector(`[data-ced="${k}"]`); if (i) i.value = q; }
      }
      overlay.querySelector('[data-total-ced]').textContent = reais(totalCedulas(rasc.cedulas));
    }
    if (rasc.valor) showToast('Contagem anterior recuperada deste aparelho.');
    // Botões − / + de cada nota: mudam a quantidade e avisam o painel (soma e rascunho)
    painel.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mais-ced], [data-menos-ced]');
      if (!b) return;
      const c = b.dataset.maisCed || b.dataset.menosCed;
      const i = painel.querySelector(`[data-ced="${c}"]`);
      i.value = Math.max(0, (Math.floor(Number(i.value) || 0)) + (b.dataset.maisCed ? 1 : -1)) || '';
      painel.dispatchEvent(new Event('input'));
    });
    painel.addEventListener('input', () => {
      const o = cedulasAtuais();
      const t = totalCedulas(o);
      overlay.querySelector('[data-total-ced]').textContent = reais(t);
      f.valor.value = paraTexto(t);
      salvarRascunho(turnoId, { valor: f.valor.value, cedulas: o });
    });
    f.valor.addEventListener('input', () => salvarRascunho(turnoId, { valor: f.valor.value }));
    const campoCp = (k) => overlay.querySelector(`[data-cp="${k}"]`);
    if (cartaoPix) for (const k of ['cartao', 'pix']) {
      const i = campoCp(k);
      if (rasc[`cp_${k}`] != null) i.value = rasc[`cp_${k}`];
      i.addEventListener('input', () => salvarRascunho(turnoId, { [`cp_${k}`]: i.value }));
    }
    f.valor.focus();
    const fim = (v) => { overlay.remove(); resolver(v); };
    overlay.querySelector('[data-fechar]').onclick = () => fim(null);
    overlay.querySelector('[data-fechar-x]').onclick = () => fim(null);
    // Atalhos só desta janela (não mexem nas teclas F1–F12 do caixa)
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fim(null); }
      else if (e.key === 'Enter') e.stopPropagation();
    });
    f.onsubmit = (e) => {
      e.preventDefault();
      if (!f.valor.value.trim()) { showToast('Digite quanto contou (pode ser 0,00).'); return; }
      const contado = paraCentavos(f.valor.value);
      if (contado === null) { showToast('Valor inválido. Use o formato 150,00.'); return; }
      const cp = {};
      if (cartaoPix) for (const k of ['cartao', 'pix']) {
        const i = campoCp(k);
        if (!i.value.trim()) { showToast(k === 'cartao' ? 'Digite o total do cartão nas maquininhas (pode ser 0,00).' : 'Digite o total do Pix recebido (pode ser 0,00).'); i.focus(); return; }
        const v = paraCentavos(i.value);
        if (v === null) { showToast('Valor inválido. Use o formato 150,00.'); i.focus(); return; }
        cp[k] = v;
      }
      const tol = Math.max(0, Number(tolerancia) || 0);
      const naoBateram = [];
      if (Math.abs(contado - esperado) > tol) naoBateram.push('a gaveta');
      if (cartaoPix && Math.abs(cp.cartao - (Number(cartaoPix.cartao) || 0)) > tol) naoBateram.push('o cartão');
      if (cartaoPix && Math.abs(cp.pix - (Number(cartaoPix.pix) || 0)) > tol) naoBateram.push('o Pix');
      if (naoBateram.length && tentativas < 1) {
        tentativas = 1;
        salvarRascunho(turnoId, { tentativas, esperadoTentativa: esperado });
        aviso.classList.remove('hidden');
        // Blindado: não mostra o valor nem se faltou ou sobrou (senão dá para "acertar" o número sem contar)
        const oQue = naoBateram.join(' e ');
        aviso.innerHTML = `<strong>A contagem não bateu (${esc(oQue)}).</strong><br/>Confira de novo com calma${naoBateram.includes('a gaveta') ? ', nota por nota' : ''}${naoBateram.some(x => x !== 'a gaveta') ? ' (comprovantes da maquininha e extrato do Pix)' : ''}. Se der o mesmo valor, toque em Conferir de novo.`;
        f.valor.select();
        return;
      }
      const resultado = { contado, cedulas: cedulasAtuais(), tentativas: tentativas + 1, ...(cartaoPix ? { cartao: cp.cartao, pix: cp.pix } : {}) };
      if (!registrar) { fim(resultado); return; }
      // A contagem confirmada vai para o servidor antes de aparecer o esperado. Sem internet, não segue (não dá para blindar).
      const btn = f.querySelector('button[type="submit"]');
      btn.disabled = true;
      Promise.resolve().then(() => registrar(contado, resultado.tentativas, cartaoPix ? { cartao: cp.cartao, pix: cp.pix } : null)).then(() => fim(resultado)).catch((err) => {
        btn.disabled = false;
        aviso.classList.remove('hidden');
        aviso.innerHTML = `<strong>Não deu para registrar a contagem.</strong><br/>${esc(err && err.message ? err.message : 'Confira a internet e toque em Conferir de novo.')}`;
      });
    };
  });
}

// ---------- 🎨 De onde veio o dinheiro da gaveta (barra colorida + explicação) ----------
// Mostra em cores o que entrou (vendas deste turno, motoboys, fundo, outros caixas) e o que saiu.
// Quando a gaveta é diferente das vendas, explica o porquê em palavras simples.
function partesGaveta(r) {
  const mbTroco = (r.trocoVoltouCentavos || 0) - (r.trocoDevolvidoSaidaCentavos || 0);
  const mb = r.motoboyClientesCentavos != null ? (r.motoboyClientesCentavos || 0) + Math.max(0, mbTroco) : Math.max(0, r.motoboyLiquidoCentavos || 0);
  const entra = [
    ['fundo', '🪙', 'Fundo de troco', r.fundoTrocoCentavos || 0],
    ['vendas', '🧾', 'Vendas deste turno', r.vendasDinheiroBrutoCentavos || 0],
    ['moto', '🛵', 'Trazido pelos motoboys', mb],
    ['reforco', '➕', 'Reforço de caixa', r.reforcosCentavos || 0],
    ['outro', '🔁', 'Veio de outro caixa', Math.max(0, r.transferidoLiquidoCentavos || 0)]
  ].filter(x => x[3] > 0);
  const sai = [
    ['🧾', 'Sangrias / despesas', r.saidasGavetaCentavos || 0],
    ['↩️', 'Estornos', r.estornosDinheiroCentavos || 0],
    ['👥', 'Pagamento da equipe', r.pagamentosEquipeCentavos || 0],
    ['🛵', 'Pago a motoboys', r.motoboyPagoAntigoCentavos || 0],
    ['🛵', 'Troco ainda na rua', r.trocoTransitoCentavos || 0],
    ['🛵', 'Troco que saiu', mbTroco < 0 ? -mbTroco : 0],
    ['🔁', 'Foi para outro caixa', Math.max(0, -(r.transferidoLiquidoCentavos || 0))]
  ].filter(x => x[2] > 0);
  return { entra, sai, mb };
}
function barraGaveta(r) {
  const { entra, sai } = partesGaveta(r);
  const tot = entra.reduce((a, x) => a + x[3], 0);
  if (!tot) return '';
  const barra = entra.map(([cls, , nome, v]) => `<span class="fc-bar-${cls}" style="flex:${v}" title="${esc(nome)}: ${reais(v)}"></span>`).join('');
  const leg = entra.map(([cls, ic, nome, v]) => `<li><i class="fc-bar-${cls}" aria-hidden="true"></i>${ic} ${esc(nome)} <b>${reais(v)}</b></li>`).join('');
  const menos = sai.map(([ic, nome, v]) => `<li class="fc-leg-sai"><i aria-hidden="true">−</i>${ic} ${esc(nome)} <b>${reais(v)}</b></li>`).join('');
  return `<div class="fc-origem"><div class="fc-origem-tit">De onde veio o dinheiro da gaveta</div>
    <div class="fc-bar" role="img" aria-label="Divisão do dinheiro da gaveta">${barra}</div>
    <ul class="fc-leg">${leg}${menos}</ul></div>`;
}
function explicaGaveta(r) {
  const { mb } = partesGaveta(r);
  const vendas = r.vendasDinheiroBrutoCentavos || 0;
  const out = [];
  if (mb > 0) {
    const quem = (r.motoboys || []).filter(m => (m.devolveuCentavos || 0) > 0).map(m => `${esc(String(m.nome || 'Motoboy').split(/\s+/)[0])} (${reais(m.devolveuCentavos)})`).join(', ');
    out.push(`<b>🛵 ${reais(mb)} vieram dos motoboys${quem ? `: ${quem}` : ''}.</b> É o dinheiro das entregas que eles trouxeram no acerto. Quando a entrega foi vendida em outro turno, a <b>venda</b> aparece lá e o <b>dinheiro</b> aparece aqui. Por isso a gaveta tem mais do que as vendas deste turno.`);
  }
  if (r.dinheiroPendenteMotoboyCentavos) out.push(`<b>🛵 ${reais(r.dinheiroPendenteMotoboyCentavos)} ainda estão com motoboys.</b> A venda já conta neste turno, mas o dinheiro só entra na gaveta do caixa onde for feito o acerto.`);
  if (!out.length) return '';
  return `<div class="fc-explica"><div class="fc-explica-tit">💡 Por que a gaveta (${reais(r.dinheiroEsperadoCentavos)}) é diferente das vendas em dinheiro (${reais(vendas)})?</div>${out.map(t => `<p>${t}</p>`).join('')}<p class="fc-explica-ok">✅ Nada sumiu: cada real tem o seu lugar.</p></div>`;
}

// ---------- Passo 3: revisão (formato recibo), checklist e selagem ----------
// ---------- 🛵 Motoboys no fechamento ----------
// Conta da gaveta: o que voltou no acerto, o troco que saiu e voltou, o troco ainda na rua (somam r.motoboyLiquidoCentavos − troco na rua)
function linhasMotoboyGaveta(r) {
  const l = (txt, sub, v) => `<div class="fc-linha fc-mb"><span>🛵 ${txt}${sub ? ` <small>${sub}</small>` : ''}</span><b>${v}</b></div>`;
  const out = [];
  if (r.motoboyClientesCentavos) out.push(l('+ Dinheiro de clientes que voltou no acerto', '', reais(r.motoboyClientesCentavos)));
  const saiu = r.trocoDevolvidoSaidaCentavos || 0, voltou = r.trocoVoltouCentavos || 0;
  if (saiu || voltou) {
    const liq = voltou - saiu;
    out.push(l(`Troco dos motoboys que já voltou`, `saiu ${reais(saiu)} · voltou ${reais(voltou)}`, liq ? sinal(liq) : `${reais(0)} ✓`));
  }
  if (r.motoboyPagoAntigoCentavos) out.push(l('− Ganho pago no acerto (desconto no dinheiro)', '', reais(r.motoboyPagoAntigoCentavos)));
  if (r.trocoTransitoCentavos) out.push(l('− Troco ainda na rua', 'volta quando o motoboy acertar', reais(r.trocoTransitoCentavos)));
  // Sem os campos novos (resumo antigo): uma linha só, como antes
  if (!out.length && r.motoboyLiquidoCentavos) out.push(l(`${r.motoboyLiquidoCentavos > 0 ? '+' : '−'} Motoboys (acertos, troco e pagamentos)`, '', reais(Math.abs(r.motoboyLiquidoCentavos))));
  return out.length ? `<div class="fc-mb-bloco">${out.join('')}</div>` : '';
}
const GANHO = { dinheiro: '💵 pago da gaveta', pix: '📲 pago por Pix', a_pagar: '💰 guardado em “A pagar”' };
function cartaoMotoboy(m) {
  const linha = (a, b) => `<div class="fc-mb-r"><span>${a}</span><span>${b}</span></div>`;
  const troco = m.trocoLevadoCentavos || m.trocoVoltouCentavos
    ? linha('Troco levado', `${reais(m.trocoLevadoCentavos || m.trocoVoltouCentavos)} · ${m.trocoNaRuaCentavos ? (m.trocoNaRuaCentavos < m.trocoLevadoCentavos ? `${reais(m.trocoNaRuaCentavos)} na rua` : 'na rua') : 'voltou'}`) : '';
  const din = m.dinheiroNaRuaCentavos + m.dinheiroAcertadoCentavos;
  const clientes = linha('Dinheiro de clientes', din
    ? [m.dinheiroAcertadoCentavos ? `${reais(m.dinheiroAcertadoCentavos)} na gaveta` : '', m.dinheiroNaRuaCentavos ? `${reais(m.dinheiroNaRuaCentavos)} com ele` : ''].filter(Boolean).join(' · ')
    : `${reais(0)} · ${m.onlineCentavos || m.cartaoCentavos ? 'sem dinheiro' : '—'}`);
  const outros = m.onlineCentavos || m.cartaoCentavos ? linha('Online / Pix / cartão', `${reais(m.onlineCentavos + m.cartaoCentavos)} · fora da gaveta`) : '';
  const devolveu = m.devolveuCentavos ? linha('Entregou no acerto', reais(m.devolveuCentavos)) : '';
  const ganho = m.ganhoPagoComo ? linha(`Ganho${m.pagoGavetaCentavos ? ` (${reais(m.pagoGavetaCentavos)})` : ''}`, GANHO[m.ganhoPagoComo] || '') : '';
  return `<details class="fc-mb-p ${m.pendente ? 'fc-mb-pend' : ''}">
    <summary><span>🛵 ${esc(m.nome)} <small>${m.entregas} entrega${m.entregas === 1 ? '' : 's'}</small></span><span class="${m.pendente ? 'fc-mb-esp' : 'fc-mb-ok'}">${m.pendente ? '⏳ Falta acertar' : m.acertou ? '✅ Acertado' : '✅ Nada a acertar'}</span></summary>
    ${troco}${clientes}${outros}${devolveu}${ganho}
  </details>`;
}
function secaoMotoboys(r) {
  const lista = r.motoboys || [];
  if (!lista.length) return '';
  const pend = lista.filter(m => m.pendente);
  const din = pend.reduce((a, m) => a + m.dinheiroNaRuaCentavos, 0);
  const tr = pend.reduce((a, m) => a + m.trocoNaRuaCentavos, 0);
  const p = r.motoboysPedidos || { online: 0, cartao: 0, acertado: 0, naRua: 0 };
  const l = (a, sub, v) => `<div class="fc-linha"><span>${a} <small>${sub}</small></span><b>${reais(v)}</b></div>`;
  return `<section class="fc-card fc-motoboys">
    <h4><span class="fc-n" aria-hidden="true">🛵</span>Motoboys deste turno <small>(toque para abrir)</small></h4>
    ${pend.length ? `<div class="fc-mb-aviso">⚠️ <b>${pend.length === 1 ? `${esc(pend[0].nome.split(/\s+/)[0])} ainda não acertou` : `${pend.length} motoboys ainda não acertaram`}</b>${din || tr ? ` (${[din ? `${reais(din)} de clientes` : '', tr ? `${reais(tr)} de troco` : ''].filter(Boolean).join(' + ')})` : ''}. O melhor é acertar antes de fechar. Se fechar mesmo assim, fica anotado no fechamento e o dinheiro entra no caixa de quem fizer o acerto.</div>` : ''}
    <div class="fc-mb-lista">${lista.map(cartaoMotoboy).join('')}</div>
    <div class="fc-sub">PEDIDOS DOS MOTOBOYS NESTE TURNO</div>
    ${p.online ? l('✅ Online / Pix', 'não passa na gaveta', p.online) : ''}
    ${p.cartao ? l('💳 Cartão na maquininha', 'não passa na gaveta', p.cartao) : ''}
    ${l('💵 Dinheiro já acertado', 'já está na gaveta', p.acertado)}
    ${p.naRua ? l('💵 Dinheiro ainda na rua', 'falta acertar', p.naRua) : ''}
  </section>`;
}

// dados: { r, estado, contado, cedulas, tentativas, ocorrencias, acertosPendentes, podeVerGerencial, liberarGerencial(), calcularLucro(), media(), operadorFechou, aoSelar(snapshot) }
export function telaRevisao(dados) {
  const { r, estado, contado } = dados;
  const turnoId = estado.turnoId;
  const rasc = lerRascunho(turnoId);
  const diferenca = contado - r.dinheiroEsperadoCentavos;
  // ⚖️ Tolerância do dono e 💳 cartão/💠 Pix contados às cegas ({ cartao: { contado, esperado }, pix: {...} } ou null)
  const tol = Math.max(0, Number(dados.tolerancia) || 0);
  const cpLista = dados.cartaoPix ? ['cartao', 'pix'].filter(k => dados.cartaoPix[k]).map(k => ({ k, nome: k === 'cartao' ? '💳 Cartão' : '💠 Pix', ...dados.cartaoPix[k], dif: dados.cartaoPix[k].contado - dados.cartaoPix[k].esperado })) : [];
  const cpFora = cpLista.filter(x => Math.abs(x.dif) > tol);
  const precisaSup = Math.abs(diferenca) > tol || cpFora.length > 0;
  const temDiferenca = diferenca !== 0 || cpLista.some(x => x.dif !== 0);
  const motivoSup = Math.abs(diferenca) > tol ? 'a gaveta não bateu' : cpFora.length ? `${cpFora.map(x => (x.k === 'cartao' ? 'o cartão' : 'o Pix')).join(' e ')} não bateu` : 'o fechamento não bateu com o que o sistema registrou';
  const terminal = estado.terminalId || 'Painel';
  const abertoEm = estado.abertoEm?.toDate ? estado.abertoEm.toDate() : null;
  const fechadoEm = new Date();
  const dd = (n) => String(n).padStart(2, '0');
  const hora = (d) => `${dd(d.getHours())}:${dd(d.getMinutes())}`;
  const duracao = abertoEm ? (() => { const m = Math.max(0, Math.round((fechadoEm - abertoEm) / 60000)); return `${Math.floor(m / 60)}h${dd(m % 60)}`; })() : '';
  const versao = Number(estado.versaoFechamento) || 1;
  const snapshotId = `${terminal === 'Painel' ? 'CX' : terminal}-${dd(fechadoEm.getDate())}${dd(fechadoEm.getMonth() + 1)}-${dd(fechadoEm.getHours())}${dd(fechadoEm.getMinutes())}-v${versao}`;
  const c = r.canais;
  let fundoManter = rasc.fundoManter != null ? Number(rasc.fundoManter) : Math.min(r.fundoTrocoCentavos, contado);
  // 🔐 PIN no fechamento: quem fecha digita o próprio PIN; se a gaveta não bateu, o supervisor também. O dono não precisa.
  const pedirPins = !dados.podeVerGerencial;
  const nomeQuemFecha = String(dados.operadorFechou || '').split(/\s+/)[0];
  let criandoPin = false;
  let lucro = null; // { corridas, diariasBonus, despesas, estornos, saldo }
  let gerencialAberto = false;
  let media = null;

  return new Promise((resolver) => {
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay fc-overlay';
    const pilula = (t, cls = '') => `<span class="fc-pilula ${cls}">${t}</span>`;
    overlay.innerHTML = `
      <div class="fc-tela" role="dialog" aria-modal="true" aria-label="Fechamento de caixa">
        <header class="fc-topo">
          <span class="fc-ic" aria-hidden="true">🧾</span>
          <div class="fc-cabeca">
            <strong>Fechamento de caixa<span class="fc-loja"> · ${esc(AppState.lojaDados.nome || '')}</span></strong>
            <small>${esc(terminal === 'Painel' ? 'Painel' : terminal.replace(/^CX0*(\d+)$/i, 'Caixa $1'))}${estado.numeroTurno ? ` · Turno #${dd(estado.numeroTurno)}` : ''} · ${abertoEm ? `${dd(abertoEm.getDate())}/${dd(abertoEm.getMonth() + 1)} ${hora(abertoEm)}` : '—'} → ${hora(fechadoEm)}${duracao ? ` (${duracao})` : ''}</small>
            <small class="fc-cab-extra">Abriu: ${esc(String(estado.operadorNome || '—').split(/\s+/)[0])} · Fechou: ${esc(String(dados.operadorFechou || '—').split(/\s+/)[0])} · <span class="fc-id">#${esc(snapshotId)}</span></small>
          </div>
          <button type="button" class="fc-xr no-print" data-fechar aria-label="Fechar">✕</button>
        </header>
        <div class="fc-corpo">
         <div class="fc-colA">
          <div class="fc-banner ${diferenca === 0 ? 'fc-ok' : 'fc-erro'}" role="status">${diferenca === 0 ? '✅ Gaveta conferida · sem diferença' : `⚠️ ${diferenca < 0 ? 'Faltou' : 'Sobrou'} dinheiro na gaveta <em>${sinal(diferenca)}</em>`}</div>
          <div class="fc-tri">
            <div><small>DEVERIA TER</small><b>${reais(r.dinheiroEsperadoCentavos)}</b></div>
            <div><small>CONTADO</small><b>${reais(contado)}</b></div>
            <div class="${diferenca === 0 ? 'fc-tri-ok' : 'fc-tri-erro'}"><small>DIFERENÇA</small><b>${diferenca === 0 ? 'R$ 0,00' : sinal(diferenca)}</b></div>
          </div>
          ${diferenca !== 0 && Math.abs(diferenca) <= tol ? `<p class="fc-tol">⚖️ Dentro da tolerância da loja (${reais(tol)}): fecha só com o seu PIN e fica anotado.</p>` : ''}
          ${cpLista.length ? `<div class="fc-cp-res">${cpLista.map(x => `<div class="fc-linha ${x.dif === 0 ? '' : Math.abs(x.dif) > tol ? 'fc-cp-erro' : 'fc-cp-tol'}"><span>${x.nome}: contado ${reais(x.contado)} · sistema ${reais(x.esperado)}</span><b>${x.dif === 0 ? '✅ bateu' : sinal(x.dif)}</b></div>`).join('')}</div>` : ''}

          <section class="fc-hero">
            <small>💰 RETIRAR DA GAVETA (MALOTE)</small>
            <strong data-retirada>R$ 0,00</strong>
            <span data-hero-sub></span>
            <label class="fc-fundo no-print"><span>Fundo de troco que fica na gaveta</span><span class="fc-fundo-campo">R$ <input data-fundo type="text" inputmode="decimal" value="${paraTexto(fundoManter)}" /></span></label>
            <div class="fc-bloco-alerta fc-amarelo hidden" data-falta-fundo></div>
          </section>

          <section class="fc-card">
            <h4><span class="fc-n">1</span>Conta da gaveta</h4>
            ${barraGaveta(r)}
            <div class="fc-linha"><span>Fundo de troco inicial</span><b>${reais(r.fundoTrocoCentavos)}</b></div>
            <div class="fc-linha"><span>+ Vendas em dinheiro</span><b>${reais(r.vendasDinheiroBrutoCentavos)}</b></div>
            ${r.reforcosCentavos ? `<div class="fc-linha"><span>+ Reforços de caixa</span><b>${reais(r.reforcosCentavos)}</b></div>` : ''}
            ${r.saidasGavetaCentavos ? `<div class="fc-linha"><span>− Sangrias / despesas pagas em dinheiro</span><b>${reais(r.saidasGavetaCentavos)}</b></div>` : ''}
            ${r.estornosDinheiroCentavos ? `<div class="fc-linha"><span>− Estornos devolvidos em dinheiro</span><b>${reais(r.estornosDinheiroCentavos)}</b></div>` : ''}
            ${linhasMotoboyGaveta(r)}
            ${r.pagamentosEquipeCentavos ? `<div class="fc-linha fc-eq"><span>− Pagamentos da equipe em dinheiro <small>garçons e motoboys</small></span><b>${reais(r.pagamentosEquipeCentavos)}</b></div>` : ''}
            ${r.transferidoLiquidoCentavos ? `<div class="fc-linha"><span>${r.transferidoLiquidoCentavos > 0 ? '+ Veio de outro caixa' : '− Foi para outro caixa'}</span><b>${reais(Math.abs(r.transferidoLiquidoCentavos))}</b></div>` : ''}
            <div class="fc-linha fc-total"><span>= Deveria ter na gaveta</span><b>${reais(r.dinheiroEsperadoCentavos)}</b></div>
            ${explicaGaveta(r)}
            ${r.dinheiroAReceberCentavos ? `<div class="fc-mb-info">ℹ️ <b>Pedidos para pagar em dinheiro na entrega ou retirada, ainda não concluídos: ${reais(r.dinheiroAReceberCentavos)}</b><br>O dinheiro ainda não chegou, por isso <b>não</b> entra nesta conta. Entra quando o pedido for concluído.</div>` : ''}
            ${r.dinheiroPendenteMotoboyCentavos ? `<div class="fc-mb-info">ℹ️ <b>Dinheiro de clientes ainda com motoboys: ${reais(r.dinheiroPendenteMotoboyCentavos)}</b><br>Ainda não entrou na gaveta, por isso <b>não</b> entra nesta conta. Entra no acerto de cada um.</div>` : ''}
          </section>
         </div>
         <div class="fc-colB">
          <div class="fc-kpis">
            <div class="fc-kpi"><small>VENDAS DO TURNO (CONCLUÍDOS)</small><strong>${reais(r.totalCentavos)}</strong><span class="fc-kpi-nota">só pedido concluído, em qualquer forma de pagamento${r.emAndamentoQtd ? ` · em andamento fora: ${r.emAndamentoQtd} pedido(s) · ${reais(r.emAndamentoCentavos)} (passa para o próximo turno)` : ''}</span><span class="fc-media hidden" data-media></span></div>
            <div class="fc-kpi" data-kpi-saldo><small>SALDO LÍQUIDO</small>
              <button type="button" class="fc-cadeado" data-liberar>🔒 Ver com PIN</button></div>
          </div>

          <section class="fc-card">
            <h4><span class="fc-n">2</span>Recebimentos</h4>
            <div class="fc-sub">NA LOJA <small>(balcão e entrega · conferir filipetas)</small></div>
            <div class="fc-canais">
              ${[['💵', 'Dinheiro', c.presencial.dinheiro], ['💳', 'Maquininha', c.presencial.cartao], ['⚡', 'Pix balcão / chave', c.presencial.pix], ...(c.presencial.outros ? [['🎟️', 'Vale-troca / outros', c.presencial.outros]] : [])]
                .map(([ic, nome, v]) => `<div class="fc-canal"><i aria-hidden="true">${ic}</i><div><small>${nome}</small><b>${reais(v)}</b></div></div>`).join('')}
            </div>
            <div class="fc-sub">PELO SITE <small>(automático)</small></div>
            <div class="fc-canais">
              <div class="fc-canal"><i aria-hidden="true">⚡</i><div><small>Pix online</small><b>${reais(c.online.pix)}</b></div></div>
              <div class="fc-canal"><i aria-hidden="true">💳</i><div><small>Cartão online</small><b>${reais(c.online.cartao)}</b></div></div>
            </div>
            ${Object.keys(c.apps || {}).length ? `<div class="fc-sub">📱 APPS DE ENTREGA <small>(já pago no app · o app repassa depois · não entra na gaveta)</small></div>
              <div class="fc-canais">${Object.entries(c.apps).map(([app, v]) => `<div class="fc-canal"><i aria-hidden="true">📱</i><div><small>${esc(app)}</small><b>${reais(v)}</b></div></div>`).join('')}</div>` : ''}
            ${dados.corrigirPagamento ? '<button type="button" class="fc-link-btn no-print" data-corrigir>✏️ Corrigir forma de pagamento de um pedido</button>' : ''}
          </section>

          ${secaoMotoboys(r)}

          <section class="fc-card" data-bloco3>
            <h4><span class="fc-n">3</span>Apuração do turno <small class="fc-chip">🔒 gerente</small></h4>
            <div data-apuracao><p class="gc-dica">Visão do gerente: libere com o PIN em “Saldo líquido”.</p></div>
          </section>

          <section class="fc-card">
            <h4><span class="fc-n">4</span>Movimento do turno</h4>
            <div class="fc-pilulas">
              ${pilula(`${r.quantidade} pedidos válidos`)}${pilula(`Ticket médio: ${reais(r.ticketMedioCentavos)}`)}
              ${pilula(`${r.entregas} entregas / ${r.retiradas} retiradas`)}${pilula(`${r.porCanal.vitrine} site / ${r.porCanal.balcao} balcão`)}
              ${pilula(`${r.cancelados} cancelados`)}${pilula(`${r.ocorrencias} com ocorrência`)}
            </div>
            ${r.suprimentosCentavos || r.sangriasCentavos ? `<div class="fc-pilulas">${pilula(`➕ Suprimento: ${reais(r.suprimentosCentavos)}`)}${pilula(`💵 Sangria: ${reais(r.sangriasCentavos)}`)}</div>` : ''}
            <div class="fc-linha ${r.consumoInternoCentavos ? 'fc-consumo' : ''}"><span>${r.consumoInternoCentavos ? '⚠️ ' : ''}Consumo interno (preço cardápio)</span><b>${reais(r.consumoInternoCentavos || 0)}</b></div>
            ${r.taxaServicoCentavos ? `<div class="fc-linha fc-taxa-garcom"><span>🍽 10% dos garçons (${r.vendasMesa || 0} pagamento(s) de mesa) <small>fica na gaveta e vai para 💰 Equipe: a pagar (sai só quando você pagar o garçom)</small></span><b>${reais(r.taxaServicoCentavos)}</b></div>` : ''}
            ${dados.ocorrencias.length ? `<ul class="fc-lista fc-ocorr">${dados.ocorrencias.map(o => `<li>📝 ${esc(o)}</li>`).join('')}</ul>` : ''}
          </section>

          <section class="fc-card no-print" data-encerrar>
            <h4><span class="fc-n">5</span>Encerrar</h4>
            ${temDiferenca ? `<label class="fc-just"><span>${diferenca !== 0 ? `Por que ${diferenca < 0 ? 'faltou' : 'sobrou'}?` : `Por que ${cpLista.filter(x => x.dif !== 0).map(x => (x.k === 'cartao' ? 'o cartão' : 'o Pix')).join(' e ')} não bateu?`} (obrigatório)</span><textarea data-just maxlength="300" rows="2" placeholder="Ex.: troco dado a mais para um cliente">${esc(rasc.justificativa || '')}</textarea></label>
              <div class="fc-motivos" role="group" aria-label="Motivos rápidos">${motivosRapidos(diferenca).map(m => `<button type="button" class="rl-chip" data-motivo="${esc(m)}">${esc(m)}</button>`).join('')}</div>` : ''}
            <div class="fc-checks">
              <label class="fc-chk"><input type="checkbox" data-chk="filipetas" ${rasc.chk?.filipetas ? 'checked' : ''} /><i aria-hidden="true"></i>Conferi as filipetas da maquininha</label>
              <label class="fc-chk"><input type="checkbox" data-chk="fundo" ${rasc.chk?.fundo ? 'checked' : ''} /><i aria-hidden="true"></i>Separei o fundo de troco na gaveta</label>
              <label class="fc-chk"><input type="checkbox" data-chk="motoboys" ${rasc.chk?.motoboys ? 'checked' : ''} /><i aria-hidden="true"></i>Conferi o acerto dos motoboys</label>
            </div>
            ${pedirPins ? `<div class="fc-pins">
              <label class="fc-pin" data-bloco-meu><span>🔑 Seu PIN${nomeQuemFecha ? ` (${esc(nomeQuemFecha)})` : ''}: confirma que foi você que fechou</span>
                <input data-pin-meu type="password" inputmode="numeric" maxlength="4" autocomplete="off" class="pin-campo" placeholder="••••" aria-label="Seu PIN" /></label>
              <div class="fc-pin hidden" data-bloco-criar><span>🔑 Você ainda não tem PIN. Crie um de 4 números só seu</span>
                <input data-pin-novo2 type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" class="pin-campo" placeholder="Repita o PIN" aria-label="Repita o PIN" /></div>
              <label class="fc-pin ${precisaSup ? '' : 'hidden'}" data-bloco-sup><span>🔐 PIN do supervisor, do dono ou de um gerente (obrigatório: <span data-motivo-sup>${motivoSup}</span>)</span>
                <input data-pin-sup type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" placeholder="••••" aria-label="PIN do supervisor" /></label>
            </div>` : ''}
          </section>
         </div>
        </div>
        <div class="fc-rodape no-print">
          <p class="pdv-erro" data-erro></p>
          <button type="button" class="fc-rb" data-imprimir="80" title="Imprimir na impressora de 80mm">🖨️<span class="fc-rt"> Imprimir</span> 80mm</button>
          <button type="button" class="fc-rb" data-imprimir="58" title="Imprimir na impressora de 58mm">58mm</button>
          <a class="fc-rb fc-rb-whats" data-whats target="_blank" rel="noopener" title="Enviar resumo no WhatsApp" aria-label="Enviar resumo no WhatsApp">📲<span class="fc-rt"> Enviar no WhatsApp</span></a>
          <button type="button" class="fc-selar" data-selar>🔏 <span class="fc-rt">Confirmar e selar fechamento</span><span class="fc-rt-m">Selar fechamento</span></button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const $ = (q) => overlay.querySelector(q);
    const erro = $('[data-erro]');

    const retirada = () => Math.max(0, contado - fundoManter);
    const atualizarHero = () => {
      $('[data-retirada]').textContent = reais(retirada());
      $('[data-hero-sub]').textContent = `Contado ${reais(contado)} − fundo de troco ${reais(Math.min(fundoManter, contado))}`;
      const falta = $('[data-falta-fundo]');
      const f = fundoManter - contado;
      falta.classList.toggle('hidden', f <= 0);
      if (f > 0) falta.textContent = `Gaveta abaixo do fundo de troco ideal (faltam ${reais(f)} para completar o troco).`;
      atualizarWhats();
    };
    const alertas = () => {
      const a = [];
      if (diferenca !== 0) a.push(`Diferença na gaveta: ${sinal(diferenca)}${Math.abs(diferenca) <= tol ? ' (dentro da tolerância)' : ''}`);
      cpLista.filter(x => x.dif !== 0).forEach(x => a.push(`${x.k === 'cartao' ? 'Cartão' : 'Pix'} contado ${reais(x.contado)}, sistema ${reais(x.esperado)} (${sinal(x.dif)})`));
      if (r.consumoInternoCentavos) a.push(`Consumo interno: ${reais(r.consumoInternoCentavos)}`);
      if (r.taxaServicoCentavos) a.push(`10% dos garçons guardado em "A pagar": ${reais(r.taxaServicoCentavos)}`);
      if (r.pagamentosEquipeCentavos) a.push(`Pago à equipe nesta gaveta: ${reais(r.pagamentosEquipeCentavos)}`);
      if (r.ocorrencias) a.push(`${r.ocorrencias} pedido(s) com ocorrência`);
      if (r.trocoTransitoCentavos) a.push(`Troco com motoboys: ${reais(r.trocoTransitoCentavos)}`);
      dados.ocorrencias.forEach(o => a.push(o));
      return a;
    };
    const textoWhats = () => {
      const a = alertas();
      return `${a.length ? '⚠️' : '✅'} *FECHAMENTO DE CAIXA* #${snapshotId}\n${AppState.lojaDados.nome || ''}\n`
        + `Terminal: ${terminal} · Operador: ${String(dados.operadorFechou || estado.operadorNome || '—').split(/\s+/)[0]}\n`
        + `${abertoEm ? `${abertoEm.toLocaleString('pt-BR')} → ` : ''}${fechadoEm.toLocaleString('pt-BR')}\n\n`
        + `💰 Retirado da gaveta (malote): *${reais(retirada())}*\n`
        + `Contado: ${reais(contado)} · Fundo mantido: ${reais(Math.min(fundoManter, contado))}\n`
        + `Faturamento: ${reais(r.totalCentavos)}\n`
        + (lucro ? `Saldo líquido: ${reais(lucro.saldo)}\n` : '')
        + `\nOnline: Pix ${reais(c.online.pix)} · Cartão ${reais(c.online.cartao)}\nPresencial: Dinheiro ${reais(c.presencial.dinheiro)} · Cartão ${reais(c.presencial.cartao)} · Pix ${reais(c.presencial.pix)}\n` + (Object.keys(c.apps || {}).length ? `Apps de entrega: ${Object.entries(c.apps).map(([app, v]) => `${app} ${reais(v)}`).join(' · ')}\n` : '')
        + (a.length ? `\n*Alertas:*\n${a.map(x => `• ${x}`).join('\n')}` : '\nSem alertas.');
    };
    function atualizarWhats() { $('[data-whats]').href = `https://wa.me/?text=${encodeURIComponent(textoWhats())}`; }

    $('[data-fundo]').addEventListener('input', (e) => {
      const v = paraCentavos(e.target.value);
      if (v === null) return;
      fundoManter = v;
      salvarRascunho(turnoId, { fundoManter });
      atualizarHero();
    });
    overlay.querySelectorAll('[data-chk]').forEach(i => i.onchange = () => {
      const chk = {}; overlay.querySelectorAll('[data-chk]').forEach(x => { chk[x.dataset.chk] = x.checked; });
      salvarRascunho(turnoId, { chk });
    });
    const just = $('[data-just]');
    if (just) just.addEventListener('input', () => salvarRascunho(turnoId, { justificativa: just.value }));
    // Motivo rápido: escreve o motivo no começo da justificativa; o resto do texto (o detalhe) continua
    overlay.querySelectorAll('[data-motivo]').forEach(b => b.onclick = () => {
      if (!just) return;
      let resto = just.value.trim();
      const ja = MOTIVOS_TODOS.find(x => resto.startsWith(x));
      if (ja) resto = resto.slice(ja.length).replace(/^:\s*/, '');
      just.value = `${b.dataset.motivo}: ${resto}`.slice(0, 300);
      overlay.querySelectorAll('[data-motivo]').forEach(x => x.classList.toggle('ativo', x === b));
      just.dispatchEvent(new Event('input'));
      just.focus();
    });
    atualizarHero();

    // Visão gerencial: dono vê direto; operador precisa do PIN
    const mostrarGerencial = async () => {
      gerencialAberto = true;
      $('[data-kpi-saldo]').innerHTML = '<small>SALDO LÍQUIDO</small><strong>…</strong>';
      try { lucro = await dados.calcularLucro(); } catch (_) { lucro = null; }
      if (!lucro) { $('[data-kpi-saldo]').innerHTML = '<small>SALDO LÍQUIDO</small><span class="gc-dica">Não foi possível calcular agora.</span>'; return; }
      $('[data-kpi-saldo]').innerHTML = `<small>SALDO LÍQUIDO</small><strong class="${lucro.saldo >= 0 ? 'fc-txt-verde' : 'fc-txt-vermelho'}">${reais(lucro.saldo)}</strong>`;
      $('[data-apuracao]').innerHTML = `
        <div class="fc-linha"><span>Faturamento bruto</span><b>${reais(r.totalCentavos)}</b></div>
        ${lucro.estornosInfo ? `<div class="fc-linha"><span>(Estornos do turno: ${reais(lucro.estornosInfo)}, já fora do faturamento acima)</span><b></b></div>` : ''}
        <div class="fc-linha"><span>− Corridas dos motoboys</span><b>${reais(lucro.corridas)}</b></div>
        <div class="fc-linha"><span>− Diárias e bônus acertados</span><b>${reais(lucro.diariasBonus)}</b></div>
        <div class="fc-linha"><span>− Despesas do turno (gaveta + conta/Pix)</span><b>${reais(lucro.despesas)}</b></div>
        ${lucro.estornos ? `<div class="fc-linha"><span>− Estornos / reembolsos do turno</span><b>${reais(lucro.estornos)}</b></div>` : ''}
        <div class="fc-linha"><span>− Taxas estimadas de pagamento (${String(lucro.taxaPct || 0).replace('.', ',')}% sobre cartão e Pix online)</span><b>${reais(lucro.taxas || 0)}</b></div>
        <div class="fc-linha fc-total"><span>= Saldo líquido do turno</span><b>${reais(lucro.saldo)}</b></div>
        <p class="gc-dica">Antes de descontar o custo dos produtos (CMV/insumos). A taxa % muda em Configurações → Caixa e taxas. Saídas pela conta/Pix abatem este saldo sem afetar a gaveta física.${lucro.semDiarias ? ' Diárias e bônus não puderam ser carregados agora.' : ''}</p>`;
      atualizarWhats();
      mostrarMedia();
    };
    $('[data-liberar]').onclick = async () => { if (await dados.liberarGerencial()) mostrarGerencial(); };

    // Comparação com a média do mesmo dia da semana (gerencial; só aparece com histórico)
    const mostrarMedia = () => Promise.resolve().then(() => dados.media()).then((m) => {
      if (!m || !overlay.isConnected) return;
      media = m;
      const p = Math.round(((r.totalCentavos - m) / m) * 100);
      const el = $('[data-media]');
      el.textContent = `${p >= 0 ? '↑ +' : '↓ '}${p}% vs. média`;
      el.title = `Média dos últimos turnos no mesmo dia da semana: ${reais(m)}`;
      el.classList.add(p >= 0 ? 'fc-txt-verde' : 'fc-txt-vermelho');
      el.classList.remove('hidden');
    }).catch(() => {});
    if (dados.podeVerGerencial) mostrarGerencial();

    const imprimir = (largura = '80') => {
      let area = document.getElementById('fc-recibo');
      if (!area) { area = document.createElement('div'); area.id = 'fc-recibo'; document.body.appendChild(area); }
      area.className = largura === '58' ? 'pr-58' : '';
      const l = (a, b) => `<div class="pr-l"><span>${a}</span><span>${b}</span></div>`;
      area.innerHTML = `
        <div class="pr-c"><strong>${esc((AppState.lojaDados.nome || '').toUpperCase())}</strong><br/>FECHAMENTO DE CAIXA<br/>#${esc(snapshotId)}</div>
        <div class="pr-sep"></div>
        ${l('Terminal', esc(terminal))}${l('Abriu', esc(String(estado.operadorNome || '—').split(/\s+/)[0]))}${l('Fechou', esc(String(dados.operadorFechou || '—').split(/\s+/)[0]))}
        ${l('Aberto', abertoEm ? abertoEm.toLocaleString('pt-BR') : '-')}${l('Fechado', fechadoEm.toLocaleString('pt-BR'))}
        <div class="pr-sep"></div>
        ${l('TOTAL CONTADO', reais(contado))}${l('FUNDO MANTIDO', reais(Math.min(fundoManter, contado)))}
        <div class="pr-grande">${l('RETIRADO (MALOTE)', reais(retirada()))}</div>
        <div class="pr-sep"></div>
        ${l('Fundo inicial', reais(r.fundoTrocoCentavos))}${l('+ Vendas dinheiro', reais(r.vendasDinheiroBrutoCentavos))}
        ${r.reforcosCentavos ? l('+ Reforços', reais(r.reforcosCentavos)) : ''}${r.saidasGavetaCentavos ? l('- Sangrias/despesas', reais(r.saidasGavetaCentavos)) : ''}
        ${r.estornosDinheiroCentavos ? l('- Estornos dinheiro', reais(r.estornosDinheiroCentavos)) : ''}
        ${r.motoboyClientesCentavos != null ? `${r.motoboyClientesCentavos ? l('+ Motoboys (clientes)', reais(r.motoboyClientesCentavos)) : ''}${(r.trocoVoltouCentavos || 0) - (r.trocoDevolvidoSaidaCentavos || 0) ? l('Troco motoboys', sinal(r.trocoVoltouCentavos - r.trocoDevolvidoSaidaCentavos)) : ''}${r.motoboyPagoAntigoCentavos ? l('- Pago a motoboys', reais(r.motoboyPagoAntigoCentavos)) : ''}` : r.motoboyLiquidoCentavos ? l('Motoboys', sinal(r.motoboyLiquidoCentavos)) : ''}${r.transferidoLiquidoCentavos ? l('Outros caixas', sinal(r.transferidoLiquidoCentavos)) : ''}
        ${r.pagamentosEquipeCentavos ? l('- Pagamentos equipe', reais(r.pagamentosEquipeCentavos)) : ''}
        ${r.trocoTransitoCentavos ? l('- Troco c/ motoboys', reais(r.trocoTransitoCentavos)) : ''}
        ${l('= Esperado', reais(r.dinheiroEsperadoCentavos))}${l('Diferença', diferenca === 0 ? 'R$ 0,00 OK' : sinal(diferenca))}
        ${cpLista.map(x => l(`${x.k === 'cartao' ? 'Cartão' : 'Pix'} contado / sistema`, `${reais(x.contado)} / ${reais(x.esperado)}`)).join('')}
        <div class="pr-sep"></div>
        ${l('Faturamento', reais(r.totalCentavos))}${lucro ? l('Saldo líquido', reais(lucro.saldo)) : ''}
        ${l('Pix online', reais(c.online.pix))}${l('Cartão online', reais(c.online.cartao))}
        ${l('Dinheiro', reais(c.presencial.dinheiro))}${l('Cartão maquininha', reais(c.presencial.cartao))}${l('Pix balcão', reais(c.presencial.pix))}
        ${c.presencial.outros ? l('Outros', reais(c.presencial.outros)) : ''}
        ${Object.entries(c.apps || {}).map(([app, v]) => l(`📱 ${esc(app)}`, reais(v))).join('')}
        ${l('Pedidos', r.quantidade)}${l('Cancelados', r.cancelados)}${r.consumoInternoCentavos ? l('Consumo interno', reais(r.consumoInternoCentavos)) : ''}
        ${r.taxaServicoCentavos ? l('10% garçons (a pagar)', reais(r.taxaServicoCentavos)) : ''}
        ${just && just.value.trim() ? `<div class="pr-sep"></div>Justificativa: ${esc(just.value.trim())}` : ''}
        ${dados.ocorrencias.length ? `<div class="pr-sep"></div>${dados.ocorrencias.map(o => esc(o)).join('<br/>')}` : ''}
        <div class="pr-assina">______________________________<br/>Assinatura do operador</div>`;
      document.body.classList.add('fc-imprimindo');
      const limpar = () => { document.body.classList.remove('fc-imprimindo'); window.removeEventListener('afterprint', limpar); };
      window.addEventListener('afterprint', limpar);
      window.print();
      setTimeout(limpar, 1500);
    };
    overlay.querySelectorAll('[data-imprimir]').forEach(b => b.onclick = () => imprimir(b.dataset.imprimir));

    const teclas = (e) => {
      if (!overlay.isConnected) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'p' || e.key === 'P')) { e.preventDefault(); e.stopPropagation(); imprimir('80'); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fim(false); }
      else if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); e.stopPropagation(); } // Enter nunca sela
    };
    document.addEventListener('keydown', teclas, true);
    const fim = (v) => { document.removeEventListener('keydown', teclas, true); overlay.remove(); resolver(v); };
    $('[data-fechar]').onclick = () => fim(false);
    if ($('[data-corrigir]')) $('[data-corrigir]').onclick = async () => { if (await dados.corrigirPagamento()) fim('recalcular'); };

    $('[data-selar]').onclick = async (e) => {
      erro.textContent = '';
      const faltando = [...overlay.querySelectorAll('[data-chk]')].filter(i => !i.checked);
      const mostrarEncerrar = () => { const s = $('[data-encerrar]'); if (s && s.scrollIntoView) s.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
      if (faltando.length) { erro.textContent = 'Marque os 3 itens do checklist antes de selar.'; mostrarEncerrar(); return; }
      const justificativa = just ? just.value.trim().slice(0, 300) : '';
      if (temDiferenca && justificativa.length < 5) { erro.textContent = diferenca !== 0 ? `Explique por que ${diferenca < 0 ? 'faltou' : 'sobrou'} dinheiro na gaveta.` : 'Explique a diferença do cartão ou do Pix.'; mostrarEncerrar(); just.focus(); return; }
      const pins = {};
      if (pedirPins) {
        const meu = $('[data-pin-meu]').value.trim();
        if (!/^\d{4}$/.test(meu)) { erro.textContent = criandoPin ? 'Crie o seu PIN: 4 números.' : 'Digite o seu PIN (4 números) para fechar.'; mostrarEncerrar(); $('[data-pin-meu]').focus(); return; }
        if (criandoPin && meu !== $('[data-pin-novo2]').value.trim()) { erro.textContent = 'Os dois PINs estão diferentes.'; $('[data-pin-novo2]').focus(); return; }
        pins.pinCaixa = meu;
        if (criandoPin) pins.criarPin = true;
        if (!$('[data-bloco-sup]').classList.contains('hidden')) {
          const sup = $('[data-pin-sup]').value.trim();
          if (!/^\d{4,6}$/.test(sup)) { erro.textContent = 'Não bateu: peça ao supervisor (dono ou gerente) para digitar o PIN.'; mostrarEncerrar(); $('[data-pin-sup]').focus(); return; }
          pins.pinSupervisor = sup;
        }
      }
      const btn = e.currentTarget;
      const textoBtn = btn.innerHTML;
      btn.disabled = true;
      btn.textContent = 'Selando…';
      const snapshot = {
        snapshotId, versao, chave: `${turnoId}_v${versao}`, terminalId: estado.terminalId || null, numeroTurno: estado.numeroTurno || null,
        abriu: estado.operadorNome || null, fechou: dados.operadorFechou || null,
        abertoEmMs: abertoEm ? abertoEm.getTime() : null, fechadoEmMs: fechadoEm.getTime(),
        contadoCentavos: contado, esperadoCentavos: r.dinheiroEsperadoCentavos, diferencaCentavos: diferenca,
        fundoInicialCentavos: r.fundoTrocoCentavos, fundoMantidoCentavos: Math.min(fundoManter, contado), retiradaCentavos: retirada(),
        faturamentoCentavos: r.totalCentavos, canais: c, consumoInternoCentavos: r.consumoInternoCentavos || 0, taxaServicoCentavos: r.taxaServicoCentavos || 0,
        trocoTransitoCentavos: r.trocoTransitoCentavos || 0, saidasContaCentavos: r.despesasContaCentavos || 0,
        // Saídas do turno (📊 Relatórios → Dinheiro mostra por dia)
        despesasCentavos: r.despesasCentavos || 0, sangriasCentavos: r.sangriasCentavos || 0, suprimentosCentavos: r.suprimentosCentavos || 0, pagamentosEquipeCentavos: r.pagamentosEquipeCentavos || 0,
        acertosPendentes: Boolean(dados.acertosPendentes), ocorrencias: dados.ocorrencias, justificativa: justificativa || null,
        tentativasContagem: dados.tentativas || 1, cedulas: dados.cedulas || null, checklist: true,
        ...(cpLista.length ? { cartaoPixContado: Object.fromEntries(cpLista.map(x => [x.k, { contadoCentavos: x.contado, esperadoCentavos: x.esperado }])) } : {}),
        ...(tol ? { toleranciaCentavos: tol } : {}),
        // Operação (alimenta a aba Indicadores sem reler os pedidos)
        quantidade: r.quantidade, ticketMedioCentavos: r.ticketMedioCentavos, cancelados: r.cancelados, pedidosComOcorrencia: r.ocorrencias,
        baixasLonge: r.baixasLonge || [],
        ...(dados.estado && dados.estado.divergenciaPassagem ? { divergenciaPassagem: { esperadoCentavos: Number(dados.estado.divergenciaPassagem.esperadoCentavos) || 0, informadoCentavos: Number(dados.estado.divergenciaPassagem.informadoCentavos) || 0, ...(dados.estado.divergenciaPassagem.origem === 'padrao' ? { origem: 'padrao' } : {}), ...(dados.estado.divergenciaPassagem.motivoTexto ? { motivoTexto: String(dados.estado.divergenciaPassagem.motivoTexto).slice(0, 80) } : {}) } } : {}),
        entregas: r.entregas, retiradas: r.retiradas, pedidosSite: r.porCanal.vitrine, pedidosBalcao: r.porCanal.balcao,
        tempoMedioEntregaMin: r.tempoMedioEntregaMin || null, entregasComTempo: r.entregasComTempo || 0, topProdutos: r.topProdutos || [],
        pedidosTransferidos: dados.pedidosTransferidos || [], pendenciasTroco: dados.pendenciasTroco || [],
        emAndamentoForaQtd: r.emAndamentoQtd || 0, emAndamentoForaCentavos: r.emAndamentoCentavos || 0, pedidosEmAndamento: r.emAndamentoLista || [],
        provisaoCorridasCentavos: dados.acertosPendentes ? (r.corridasMotoboyCentavos || 0) : 0,
        ...(estado.motivoReabertura ? { reabertura: { motivo: String(estado.motivoReabertura).slice(0, 200), snapshotAnterior: estado.snapshotIdAnterior || null } } : {})
      };
      const ok = await dados.aoSelar(snapshot, lucro, pins);
      if (ok === true) { apagarRascunho(turnoId); fim(true); return; }
      btn.disabled = false; btn.innerHTML = textoBtn;
      // O servidor diz qual PIN falta ou está errado: a tela mostra o campo certo (nada foi gravado)
      const codigo = ok && ok.codigo;
      if (!pedirPins || !codigo) return;
      erro.textContent = ok.erro || '';
      mostrarEncerrar();
      if (codigo === 'pinCaixa') { const i = $('[data-pin-meu]'); i.value = ''; i.focus(); }
      else if (codigo === 'semPinCaixa') { criandoPin = true; $('[data-bloco-criar]').classList.remove('hidden'); $('[data-pin-meu]').value = ''; $('[data-pin-meu]').focus(); }
      else if (codigo === 'precisaSupervisor' || codigo === 'precisaDono') { $('[data-bloco-sup]').classList.remove('hidden'); const i = $('[data-pin-sup]'); i.value = ''; i.focus(); }
    };
  });
}
