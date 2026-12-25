// 📈 Fluxo de caixa do dia (pedido do dono, 20/12/2026): cada entrada e saída com categoria, o que foi e o meio.
// Só leitura: o servidor (/api/pdv acao 'fluxoDia') confere se é dono ou gerente e monta a lista. Nada aqui edita
// nem apaga: erro de lançamento se corrige com um lançamento novo (estorno, ajuste), e o original fica.
// Gerente vê só o caixa e os motoboys; pagamento da equipe e contas pagas só o dono (escolha do dono, 20/12/2026).
import { formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg } from './ui.js';
import { apiCaixa } from './turno.js';

const reais = (c) => formatarCentavos(Number(c) || 0);
const dd = (x) => String(x).padStart(2, '0');
export const MEIOS = { pix: '⚡ Pix', cartao: '💳 Cartão', dinheiro: '💵 Dinheiro', app: '📱 App de entrega', banco: '🏦 Banco', outro: '🔹 Outro' };
const TIPO = { entrada: ['⬆️', 'Entrada'], saida: ['⬇️', 'Saída'], interno: ['🔁', 'Dentro da loja'], ajuste: ['⚖️', 'Ajuste'] };
const hora = (ms) => (ms ? new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
const dataBr = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
function somarDias(iso, k) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + k); return `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`; }

// Uma linha do extrato (pura, para teste)
export function htmlLinha(l) {
  const [ic, nomeTipo] = TIPO[l.tipo] || ['•', ''];
  const sinal = l.tipo === 'entrada' || (l.tipo === 'ajuste' && l.sinal > 0) ? '+' : l.tipo === 'interno' ? '' : '−';
  const cor = sinal === '+' ? 'fx-pos' : sinal === '−' ? 'fx-neg' : 'fx-neutro';
  const extras = [
    l.caixa ? esc(l.caixa) : '',
    l.quem ? esc(l.quem) : '',
    l.situacao ? `<b>${esc(l.situacao)}</b>` : '',
    l.dentroTolerancia ? 'dentro da tolerância' : '',
    l.contagemTrocada ? 'contagem trocada' : ''
  ].filter(Boolean).join(' · ');
  return `<div class="fx-linha fx-${esc(l.tipo)}${l.possivelDobro ? ' fx-dobro' : ''}" data-tipo="${esc(l.tipo)}">
    <span class="fx-hora">${hora(l.emMs)}</span>
    <span class="fx-meio-txt"><strong>${ic} ${esc(l.categoria)}</strong><span>${esc(l.oque)}</span>
      <small>${nomeTipo} · ${MEIOS[l.meio] || esc(l.meio)}${extras ? ` · ${extras}` : ''}</small>
      ${l.motivo || l.autorizou ? `<small class="fx-motivo">${l.motivo ? `Motivo: ${esc(l.motivo)}` : 'Sem motivo escrito'}${l.autorizou ? ` · 🔐 ${esc(l.autorizou)}` : ''}</small>` : ''}
      ${l.possivelDobro ? `<small class="fx-aviso">⚠️ ${esc(l.possivelDobro)}</small>` : ''}
    </span>
    <b class="fx-valor ${cor}">${sinal}${reais(l.valorCentavos)}</b>
  </div>`;
}

// Separado por caixa (pedido do dono, 20/12/2026): cada caixa/turno com o seu subtotal; o que não passou pela gaveta
// (Pix e banco: pagamentos da equipe, contas) fica num grupo à parte, no fim.
export const FORA_DO_CAIXA = 'Fora do caixa (Pix, banco e contas)';
export function gruposPorCaixa(linhas) {
  const mapa = new Map();
  for (const l of linhas) {
    const k = l.caixa || FORA_DO_CAIXA;
    if (!mapa.has(k)) mapa.set(k, []);
    mapa.get(k).push(l);
  }
  const soma = (ls, f) => ls.filter(f).reduce((a, l) => a + (Number(l.valorCentavos) || 0), 0);
  return [...mapa.entries()].sort((a, b) => (a[0] === FORA_DO_CAIXA) - (b[0] === FORA_DO_CAIXA) || a[0].localeCompare(b[0], 'pt-BR', { numeric: true }))
    .map(([nome, ls]) => ({ nome, linhas: ls, entradas: soma(ls, l => l.tipo === 'entrada'), saidas: soma(ls, l => l.tipo === 'saida'),
      sobras: soma(ls, l => l.tipo === 'ajuste' && l.sinal > 0), faltas: soma(ls, l => l.tipo === 'ajuste' && l.sinal < 0) }));
}
function htmlPorCaixa(linhas) {
  return gruposPorCaixa(linhas).map(g => `<section class="fx-caixa" data-caixa="${esc(g.nome)}">
      <h4 class="fx-caixa-tit"><span>${g.nome === FORA_DO_CAIXA ? '🏦' : '🧾'} ${esc(g.nome)}</span>
        <small>${g.entradas ? `<b class="fx-pos">+${reais(g.entradas)}</b>` : ''}${g.saidas ? ` <b class="fx-neg">−${reais(g.saidas)}</b>` : ''}${g.sobras ? ` · sobra <b class="fx-atencao">+${reais(g.sobras)}</b>` : ''}${g.faltas ? ` · falta <b class="fx-neg">−${reais(g.faltas)}</b>` : ''}</small></h4>
      <div class="fx-lista">${g.linhas.map(htmlLinha).join('')}</div>
    </section>`).join('');
}

// Resumo e lista do dia (pura, para teste): r = resposta do servidor
export function htmlFluxoDia(r, filtro = 'tudo') {
  const t = r.totais || {};
  const linhas = (r.linhas || []).filter(l => filtro === 'tudo' || l.tipo === filtro);
  const meios = Object.entries(t.porMeio || {}).filter(([, v]) => v.entradas || v.saidas);
  const ea = r.emAndamento || {};
  const dl = r.diaLoja || null, ta = r.turnoAberto || null;
  const dataHoraCx = (ms) => ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const avisos = [
    r.caixasAbertos ? `🔓 ${r.caixasAbertos === 1 ? '1 caixa ainda está aberto' : `${r.caixasAbertos} caixas ainda estão abertos`}: abaixo, o bloco do dia (igual ao painel) e o bloco do turno aberto inteiro, separados. As vendas do turno entram em Entradas quando o caixa fechar (no dia em que ele abriu). Despesas e sangrias já aparecem. A sobra/falta aparece só no dia em que o caixa fechou.` : '',
    r.semTurno && r.semTurno.pedidos ? `⚠️ ${r.semTurno.pedidos} venda(s) sem caixa (${reais(r.semTurno.faturamentoCentavos)}) já estão nas Entradas deste dia, marcadas "Vendas sem caixa".` : '',
    r.criterioDia ? `📅 ${esc(r.criterioDia)}` : '',
    r.soDonoOcultos ? `🔒 ${r.soDonoOcultos === 1 ? '1 lançamento' : `${r.soDonoOcultos} lançamentos`} de pagamento da equipe só o dono vê.` : '',
    r.possiveisDobros ? `⚠️ ${r.possiveisDobros} saída(s) com o mesmo valor em lugares diferentes. Confira se não é a mesma coisa lançada duas vezes.` : ''
  ].filter(Boolean);
  return `
    <div class="fx-resumo">
      <div><small>Entradas</small><b class="fx-pos">${reais(t.entradas)}</b></div>
      <div><small>Saídas</small><b class="fx-neg">${reais(t.saidas)}</b></div>
      <div><small>Sobra no caixa</small><b class="${t.sobras ? 'fx-atencao' : ''}">${t.sobras ? '+' : ''}${reais(t.sobras)}</b></div>
      <div><small>Falta no caixa</small><b class="${t.faltas ? 'fx-neg' : ''}">${t.faltas ? '−' : ''}${reais(t.faltas)}</b></div>
      <div class="fx-saldo"><small>Saldo do dia</small><b class="${(t.saldo || 0) < 0 ? 'fx-neg' : 'fx-pos'}">${reais(t.saldo)}</b></div>
    </div>
    ${dl ? `<div class="fx-andamento"><strong>📅 Dia da loja (vira às 5h, igual ao painel)</strong>
      <span>${dl.pedidos} pedido(s) concluído(s) no dia · <b>${reais(dl.vendidoCentavos)}</b> vendidos</span>
      <small>É o mesmo total do painel. A parte que está em caixa aberto entra nas Entradas quando o caixa fechar — por isso o fluxo acima pode estar menor (ou zerado) durante o dia, sem nada ter sumido.</small></div>` : ''}
    ${ta ? `<div class="fx-andamento"><strong>🔓 Turno aberto inteiro${ta.caixas && ta.caixas.length === 1 && ta.caixas[0].abertoEmMs ? ` (desde ${dataHoraCx(ta.caixas[0].abertoEmMs)})` : ''}</strong>
      <span>${ta.pedidos} pedido(s) concluído(s) no turno · <b>${reais(ta.vendidoCentavos)}</b> vendidos${ta.emRota ? ` · ${ta.emRota} em andamento · <b>${reais(ta.emRotaCentavos)}</b> (só conta quando concluir)` : ''}</span>
      <small>${ta.caixas && ta.caixas.some(c => c.abertoEmMs && Date.now() - c.abertoEmMs > 86400000) ? 'Este turno está aberto há mais de um dia: o total dele soma vários dias e é maior que o do dia. ' : ''}O turno não é o dia: feche o caixa no fim de cada dia para cada dia ficar certo.</small></div>`
    : (ea.pedidos || ea.emRota) ? `<div class="fx-andamento"><strong>🔓 Turno aberto inteiro</strong>
      <span>${ea.pedidos ? `${ea.pedidos} pedido(s) concluído(s) no turno · <b>${reais(ea.vendidoCentavos)}</b> vendidos` : ''}${ea.emRota ? `${ea.pedidos ? ' · ' : ''}${ea.emRota} em andamento · <b>${reais(ea.emRotaCentavos)}</b> (só conta quando concluir)` : ''}</span>
      <small>O turno não é o dia: ele entra nas Entradas quando o caixa fechar.</small></div>` : ''}
    ${meios.length ? `<div class="fx-meios">${meios.map(([m, v]) => `<span>${MEIOS[m] || esc(m)}: ${v.entradas ? `+${reais(v.entradas)}` : ''}${v.entradas && v.saidas ? ' ' : ''}${v.saidas ? `−${reais(v.saidas)}` : ''}</span>`).join('')}</div>` : ''}
    ${avisos.map(a => `<p class="gc-dica fx-nota">${a}</p>`).join('')}
    <div class="rl-periodos fx-filtros">
      ${[['tudo', 'Tudo'], ['entrada', '⬆️ Entradas'], ['saida', '⬇️ Saídas'], ['ajuste', '⚖️ Sobra e falta'], ['interno', '🔁 Dentro da loja']].map(([k, n]) => `<button type="button" class="rl-chip${k === filtro ? ' ativo' : ''}" data-filtro="${k}">${n}</button>`).join('')}
    </div>
    ${linhas.length ? htmlPorCaixa(linhas) : `<div class="fx-lista"><p class="gc-dica">${(r.linhas || []).length ? 'Nada neste filtro.' : 'Nenhum movimento neste dia.'}</p></div>`}
    <p class="gc-dica fx-rodape">Nada aqui se edita nem se apaga. Errou um lançamento? Lance a correção (estorno ou ajuste) com o motivo: o lançamento original continua aparecendo. <b>Dentro da loja</b> (sangria, troco, suprimento) só muda o dinheiro de lugar e não conta como saída.</p>`;
}

export function abrirFluxoCaixa({ dono = AppState.papelLoja === 'dono', abrirMes = null } = {}) {
  const st = { dia: null, filtro: 'tudo', dados: null };
  const ov = document.createElement('div');
  ov.className = 'gc-overlay dp-tela-cheia';
  ov.innerHTML = `
    <div class="card gc-form cfg-janela pa-janela fx-janela" role="dialog" aria-modal="true" aria-label="Fluxo de caixa">
      ${cabecalhoCfg('📈', 'Fluxo de caixa', dono ? 'Tudo o que entrou e saiu no dia, e como' : 'Caixa e motoboys do dia (o pagamento da equipe só o dono vê)')}
      <div class="rh-nav"><button type="button" class="rh-seta" data-ant aria-label="Dia anterior">‹</button><strong data-titulo>Hoje</strong><button type="button" class="rh-seta" data-prox aria-label="Próximo dia">›</button></div>
      ${dono && abrirMes ? '<button type="button" class="btn-outline-sm fx-mes" data-mes>📅 Ver o mês (com contas a vencer)</button>' : ''}
      <div class="pa-rolagem" data-corpo><p class="gc-dica">Carregando...</p></div>
    </div>`;
  document.body.appendChild(ov);
  const corpo = ov.querySelector('[data-corpo]');
  const fechar = () => { document.removeEventListener('keydown', teclas, true); ov.remove(); };
  const teclas = (e) => { if (e.key === 'Escape' && ov.isConnected && ov === [...document.querySelectorAll('.gc-overlay')].pop()) { e.preventDefault(); fechar(); } };
  document.addEventListener('keydown', teclas, true);
  ov.querySelector('[data-fechar]').onclick = fechar;
  const btMes = ov.querySelector('[data-mes]');
  if (btMes) btMes.onclick = () => { fechar(); abrirMes(); };
  const desenhar = () => {
    corpo.innerHTML = htmlFluxoDia(st.dados, st.filtro);
    corpo.querySelectorAll('[data-filtro]').forEach(b => { b.onclick = () => { st.filtro = b.dataset.filtro; desenhar(); }; });
  };
  const carregar = async (dia) => {
    corpo.innerHTML = '<p class="gc-dica">Carregando...</p>';
    try {
      const r = await apiCaixa({ acao: 'fluxoDia', ...(dia ? { dia } : {}) });
      st.dia = r.dia; st.dados = r;
      ov.querySelector('[data-titulo]').textContent = r.dia === r.hoje ? `Hoje, ${dataBr(r.dia)}` : dataBr(r.dia);
      ov.querySelector('[data-prox]').disabled = r.dia >= r.hoje;
      desenhar();
    } catch (err) {
      corpo.innerHTML = `<p class="gc-dica">${esc(err.message || 'Não foi possível abrir agora. Confira a internet.')}</p>`;
      if (err.status === 403) showToast(err.message);
    }
  };
  ov.querySelector('[data-ant]').onclick = () => st.dia && carregar(somarDias(st.dia, -1));
  ov.querySelector('[data-prox]').onclick = () => st.dia && carregar(somarDias(st.dia, 1));
  carregar(null);
  return ov;
}
