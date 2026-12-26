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


// 💰 Quanto tenho agora (v322): um número principal, com as partes separadas
export function htmlQuantoTenho(r) {
  const q = r.quantoTenho;
  if (!q) return '';
  return `<div class="fx-quanto">
    <div class="fx-quanto-total"><small>💰 Quanto tenho agora</small><b>${reais(q.totalCentavos)}</b></div>
    <div><small>💵 Na gaveta (caixas abertos)</small><b>${reais(q.gavetaCentavos)}</b></div>
    <div><small>🏦 Online de hoje (cai no banco)</small><b>${reais(q.onlineHojeCentavos)}</b></div>
    <div><small>🛵 Na rua / a receber</small><b>${reais(q.naRuaCentavos)}</b></div>
    ${q.nota ? `<p class="gc-dica fx-quanto-nota">${esc(q.nota)}</p>` : ''}
  </div>`;
}

// Comparação com o período anterior do mesmo tamanho
export function htmlComparacao(r) {
  const a = r.anterior && r.anterior.totais;
  if (!a) return '';
  const t = r.totais || {};
  const pct = (atual, antes) => antes ? `${atual >= antes ? '▲' : '▼'} ${Math.abs(Math.round((atual - antes) / Math.abs(antes) * 100))}%` : (atual ? 'novo' : '—');
  return `<p class="gc-dica fx-compara">Comparando com o período anterior (${dataBr(r.anterior.inicio)} a ${dataBr(r.anterior.fim)}):
    entradas ${reais(a.entradas)} → <b>${reais(t.entradas)}</b> (${pct(t.entradas, a.entradas)}) ·
    saídas ${reais(a.saidas)} → <b>${reais(t.saidas)}</b> (${pct(t.saidas, a.saidas)}) ·
    saldo ${reais(a.saldo)} → <b>${reais(t.saldo)}</b> (${pct(t.saldo, a.saldo)})</p>`;
}

// Gráfico de barras entradas × saídas por dia (sem biblioteca, sem corte)
export function htmlGrafico(porDia) {
  const dias = (porDia || []).filter(d => d.entradas || d.saidas || d.sobras || d.faltas);
  if (dias.length < 2) return '';
  const max = Math.max(...dias.map(d => Math.max(d.entradas, d.saidas)), 1);
  return `<div class="fx-grafico" role="img" aria-label="Gráfico de entradas e saídas por dia">
    ${dias.map(d => `<div class="fx-g-dia" title="${dataBr(d.dia)}: entrou ${reais(d.entradas)}, saiu ${reais(d.saidas)}, saldo ${reais(d.saldo)}">
      <div class="fx-g-barras"><span class="fx-g-entra" style="height:${Math.max(2, Math.round(d.entradas / max * 100))}%"></span><span class="fx-g-sai" style="height:${Math.max(2, Math.round(d.saidas / max * 100))}%"></span></div>
      <small>${dataBr(d.dia)}</small></div>`).join('')}
    <p class="gc-dica fx-g-legenda"><span class="fx-g-cor entra"></span> Entradas <span class="fx-g-cor sai"></span> Saídas</p>
  </div>`;
}

// Categorias tocáveis: tocar abre só os lançamentos daquela categoria
export function htmlCategorias(r, selecionada = null) {
  const cats = r.categorias || [];
  if (!cats.length) return '';
  return `<div class="fx-categorias"><strong>Por categoria</strong><span class="gc-dica">toque para ver os lançamentos</span>
    <div class="fx-cat-lista">${cats.map(c => {
      const chave = `${c.tipo}|${c.categoria}`;
      const sinal = c.tipo === 'entrada' || (c.tipo === 'ajuste' && /Sobra/.test(c.categoria)) ? '+' : c.tipo === 'interno' ? '' : '−';
      return `<button type="button" class="fx-cat${chave === selecionada ? ' ativo' : ''}" data-categoria="${esc(chave)}">
        <span>${esc(c.categoria)} <small>(${c.qtd})</small></span><b class="${sinal === '+' ? 'fx-pos' : sinal === '−' ? 'fx-neg' : 'fx-neutro'}">${sinal}${reais(c.totalCentavos)}</b></button>`;
    }).join('')}</div>
    ${selecionada ? '<button type="button" class="btn-outline-sm" data-categoria="">✕ Mostrar todas as categorias</button>' : ''}
  </div>`;
}

// CSV do período (puro, para teste): separador ; e decimal com vírgula, abre no Excel
export function csvFluxo(r) {
  const cel = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const valor = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
  const linhas = [['Dia', 'Hora', 'Tipo', 'Categoria', 'O que foi', 'Meio', 'Caixa', 'Quem', 'Valor (R$)'].join(';')];
  for (const l of r.linhas || []) {
    const sinal = l.tipo === 'entrada' || (l.tipo === 'ajuste' && l.sinal > 0) ? 1 : l.tipo === 'interno' ? 0 : -1;
    linhas.push([l.dia || r.dia || '', hora(l.emMs), (TIPO[l.tipo] || [])[1] || l.tipo, l.categoria, l.oque,
      (MEIOS[l.meio] || l.meio || '').replace(/^\S+\s/, ''), l.caixa || '', l.quem || '', valor(sinal * l.valorCentavos)].map(cel).join(';'));
  }
  return '\uFEFF' + linhas.join('\r\n');
}

// Resumo e lista do período (pura, para teste): r = resposta do servidor
export function htmlFluxoDia(r, filtro = 'tudo', categoriaSel = null) {
  const t = r.totais || {};
  const linhas = (r.linhas || []).filter(l => (filtro === 'tudo' || l.tipo === filtro) && (!categoriaSel || `${l.tipo}|${l.categoria}` === categoriaSel));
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
    ${htmlQuantoTenho(r)}
    <div class="fx-resumo">
      <div><small>Entradas</small><b class="fx-pos">${reais(t.entradas)}</b></div>
      <div><small>Saídas</small><b class="fx-neg">${reais(t.saidas)}</b></div>
      <div><small>Sobra no caixa</small><b class="${t.sobras ? 'fx-atencao' : ''}">${t.sobras ? '+' : ''}${reais(t.sobras)}</b></div>
      <div><small>Falta no caixa</small><b class="${t.faltas ? 'fx-neg' : ''}">${t.faltas ? '−' : ''}${reais(t.faltas)}</b></div>
      <div class="fx-saldo"><small>${r.periodo && r.periodo !== 'dia' ? 'Saldo do período' : 'Saldo do dia'}</small><b class="${(t.saldo || 0) < 0 ? 'fx-neg' : 'fx-pos'}">${reais(t.saldo)}</b></div>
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
    ${htmlComparacao(r)}
    ${htmlGrafico(r.porDia)}
    ${htmlCategorias(r, categoriaSel)}
    ${meios.length ? `<div class="fx-meios">${meios.map(([m, v]) => `<span>${MEIOS[m] || esc(m)}: ${v.entradas ? `+${reais(v.entradas)}` : ''}${v.entradas && v.saidas ? ' ' : ''}${v.saidas ? `−${reais(v.saidas)}` : ''}</span>`).join('')}</div>` : ''}
    ${avisos.map(a => `<p class="gc-dica fx-nota">${a}</p>`).join('')}
    <div class="rl-periodos fx-filtros">
      ${[['tudo', 'Tudo'], ['entrada', '⬆️ Entradas'], ['saida', '⬇️ Saídas'], ['ajuste', '⚖️ Sobra e falta'], ['interno', '🔁 Dentro da loja']].map(([k, n]) => `<button type="button" class="rl-chip${k === filtro ? ' ativo' : ''}" data-filtro="${k}">${n}</button>`).join('')}
    </div>
    ${linhas.length ? htmlPorCaixa(linhas) : `<div class="fx-lista"><p class="gc-dica">${(r.linhas || []).length ? 'Nada neste filtro.' : 'Nenhum movimento neste período.'}</p></div>`}
    <p class="gc-dica fx-rodape">Nada aqui se edita nem se apaga. Errou um lançamento? Lance a correção (estorno ou ajuste) com o motivo: o lançamento original continua aparecendo. <b>Dentro da loja</b> (sangria, troco, suprimento) só muda o dinheiro de lugar e não conta como saída.</p>`;
}

// Popup só com a explicação do que fazer (padrão da casa)
function popupFluxo(mensagem) {
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `<div class="card gc-form" role="alertdialog" aria-modal="true" style="max-width:420px; width:100%;">
    <p style="margin:0 0 12px;">${esc(mensagem)}</p>
    <div style="display:flex; justify-content:flex-end;"><button type="button" class="btn-primary" data-ok>Entendi</button></div></div>`;
  document.body.appendChild(ov);
  ov.querySelector('[data-ok]').onclick = () => ov.remove();
  ov.querySelector('[data-ok]').focus();
}

export function abrirFluxoCaixa({ dono = AppState.papelLoja === 'dono', abrirMes = null } = {}) {
  void abrirMes; // v322: o mês abre aqui dentro, sem trocar de tela
  const st = { periodo: 'dia', dia: null, inicio: null, fim: null, filtro: 'tudo', categoria: null, dados: null };
  const ov = document.createElement('div');
  ov.className = 'gc-overlay dp-tela-cheia';
  ov.innerHTML = `
    <div class="card gc-form cfg-janela pa-janela fx-janela" role="dialog" aria-modal="true" aria-label="Fluxo de caixa">
      ${cabecalhoCfg('📈', 'Fluxo de caixa', dono ? 'Quanto tem agora, o que entrou e o que saiu' : 'Caixa e entregas (o pagamento da equipe só o dono vê)')}
      <div class="rl-periodos fx-periodos">
        ${[['dia', 'Dia'], ['semana', 'Semana'], ['mes', 'Mês'], ['intervalo', 'Intervalo']].map(([k, n]) => `<button type="button" class="rl-chip${k === 'dia' ? ' ativo' : ''}" data-periodo="${k}">${n}</button>`).join('')}
        <span class="fx-acoes"><button type="button" class="btn-outline-sm" data-lancar>➕ Lançar entrada/saída</button>
        <button type="button" class="btn-outline-sm" data-csv>⬇️ Exportar CSV</button></span>
      </div>
      <div class="rh-nav"><button type="button" class="rh-seta" data-ant aria-label="Período anterior">‹</button><strong data-titulo>Hoje</strong><button type="button" class="rh-seta" data-prox aria-label="Próximo período">›</button></div>
      <div class="fx-intervalo" data-intervalo hidden>
        <label>De <input type="date" data-ini></label><label>Até <input type="date" data-fim></label>
        <button type="button" class="btn-primary" data-aplicar>Ver período</button>
      </div>
      <p class="gc-dica fx-criterio">📅 Dia da loja, vira às 5h — o mesmo critério do painel, do mês e do mural.</p>
      <div class="pa-rolagem" data-corpo><p class="gc-dica">Carregando...</p></div>
    </div>`;
  document.body.appendChild(ov);
  const corpo = ov.querySelector('[data-corpo]');
  const fechar = () => { document.removeEventListener('keydown', teclas, true); ov.remove(); };
  const teclas = (e) => { if (e.key === 'Escape' && ov.isConnected && ov === [...document.querySelectorAll('.gc-overlay')].pop()) { e.preventDefault(); fechar(); } };
  document.addEventListener('keydown', teclas, true);
  ov.querySelector('[data-fechar]').onclick = fechar;
  const desenhar = () => {
    corpo.innerHTML = htmlFluxoDia(st.dados, st.filtro, st.categoria);
    corpo.querySelectorAll('[data-filtro]').forEach(b => { b.onclick = () => { st.filtro = b.dataset.filtro; desenhar(); }; });
    corpo.querySelectorAll('[data-categoria]').forEach(b => { b.onclick = () => { st.categoria = b.dataset.categoria || null; desenhar(); }; });
  };
  const tituloPeriodo = (r) => {
    if (r.periodo === 'dia') return r.inicio === r.hoje ? `Hoje, ${dataBr(r.inicio)}` : dataBr(r.inicio);
    return `${dataBr(r.inicio)} a ${dataBr(r.fim)}`;
  };
  const carregar = async (pedido = {}) => {
    corpo.innerHTML = '<p class="gc-dica">Carregando...</p>';
    try {
      const r = await apiCaixa({ acao: 'fluxoDia', periodo: st.periodo, ...pedido });
      st.dados = r; st.dia = r.inicio; st.inicio = r.inicio; st.fim = r.fim; st.categoria = null;
      ov.querySelector('[data-titulo]').textContent = tituloPeriodo(r);
      ov.querySelector('[data-prox]').disabled = r.fim >= r.hoje;
      const ini = ov.querySelector('[data-ini]'), fim = ov.querySelector('[data-fim]');
      if (!ini.value) ini.value = r.inicio;
      if (!fim.value) fim.value = r.fim;
      desenhar();
    } catch (err) {
      corpo.innerHTML = `<p class="gc-dica">${esc(err.message || 'Não foi possível abrir agora. Confira a internet.')}</p>`;
      if (err.status === 403) showToast(err.message);
    }
  };
  const passo = () => st.periodo === 'semana' ? 7 : st.periodo === 'mes' ? 0 : 1;
  const navegar = (dir) => {
    if (!st.inicio) return;
    if (st.periodo === 'mes') {
      const [a, m] = st.inicio.split('-').map(Number);
      const d = new Date(Date.UTC(a, m - 1 + dir, 1));
      carregar({ dia: d.toISOString().slice(0, 10) });
    } else if (st.periodo === 'intervalo') {
      const qtd = Math.round((Date.parse(st.fim) - Date.parse(st.inicio)) / 86400000) + 1;
      carregar({ inicio: somarDias(st.inicio, dir * qtd), fim: somarDias(st.fim, dir * qtd) });
    } else carregar({ dia: somarDias(st.inicio, dir * passo()) });
  };
  ov.querySelector('[data-ant]').onclick = () => navegar(-1);
  ov.querySelector('[data-prox]').onclick = () => navegar(1);
  ov.querySelectorAll('[data-periodo]').forEach(b => { b.onclick = () => {
    st.periodo = b.dataset.periodo;
    ov.querySelectorAll('[data-periodo]').forEach(x => x.classList.toggle('ativo', x === b));
    ov.querySelector('[data-intervalo]').hidden = st.periodo !== 'intervalo';
    if (st.periodo === 'intervalo') carregar({ inicio: st.inicio, fim: st.fim });
    else carregar({ dia: st.inicio || undefined });
  }; });
  ov.querySelector('[data-aplicar]').onclick = () => {
    const ini = ov.querySelector('[data-ini]').value, fim = ov.querySelector('[data-fim]').value;
    if (!ini || !fim) return popupFluxo('Escolha a data de começo e a data de fim do período.');
    carregar({ inicio: ini, fim });
  };
  ov.querySelector('[data-csv]').onclick = () => {
    if (!st.dados) return popupFluxo('Espere o fluxo carregar para exportar.');
    const blob = new Blob([csvFluxo(st.dados)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fluxo-de-caixa-${st.dados.inicio}-a-${st.dados.fim}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    showToast('CSV baixado.');
  };
  ov.querySelector('[data-lancar]').onclick = () => abrirLancamentoManual(st, () => carregar(st.periodo === 'intervalo' ? { inicio: st.inicio, fim: st.fim } : { dia: st.inicio }));
  carregar();
  return ov;
}

// Lançar entrada/saída manual com categoria, a partir do Fluxo
function abrirLancamentoManual(st, aoSalvar) {
  const caixas = (st.dados && st.dados.quantoTenho && st.dados.quantoTenho.caixas) || [];
  if (!caixas.length) return popupFluxo('Abra um caixa para lançar: a entrada ou saída manual entra no caixa aberto, para a gaveta continuar batendo.');
  const CATS = ['Fornecedor / mercadoria', 'Aluguel', 'Luz, água e gás', 'Internet e telefone', 'Impostos e taxas', 'Equipe', 'Manutenção', 'Marketing', 'Outra entrada', 'Outros'];
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `<div class="card gc-form" role="dialog" aria-modal="true" aria-label="Lançar entrada ou saída" style="max-width:440px; width:100%;">
    <h3 style="margin-top:0;">➕ Lançar entrada/saída</h3>
    <div class="rl-periodos">
      <button type="button" class="rl-chip ativo" data-tipo="saida_manual">⬇️ Saída</button>
      <button type="button" class="rl-chip" data-tipo="entrada_manual">⬆️ Entrada</button>
    </div>
    <label>Categoria<select data-categoria>${CATS.map(c => `<option>${esc(c)}</option>`).join('')}</select></label>
    <label>O que foi<input data-desc maxlength="80" placeholder="Ex.: compra de embalagens"></label>
    <div class="gc-linha">
      <div><label>Valor (R$)<input data-valor inputmode="decimal" placeholder="0,00"></label></div>
      <div><label>Meio<select data-meio><option value="dinheiro">💵 Dinheiro</option><option value="pix">⚡ Pix</option><option value="banco">🏦 Banco</option><option value="cartao">💳 Cartão</option><option value="outro">🔹 Outro</option></select></label></div>
    </div>
    <label>Caixa<select data-caixa>${caixas.map(c => `<option value="${esc(c.turnoId)}">${esc(c.terminalId || 'Caixa da loja')}${c.numeroTurno ? ` · turno ${c.numeroTurno}` : ''}</option>`).join('')}</select></label>
    <label>PIN do supervisor (só se você não é o dono)<input data-pin inputmode="numeric" autocomplete="off" placeholder="Deixe vazio se é o dono"></label>
    <p class="gc-dica">Em dinheiro, mexe na gaveta do caixa escolhido. Pix/banco/cartão não mexem na gaveta.</p>
    <div style="display:flex; gap:8px; justify-content:flex-end;">
      <button type="button" class="btn-outline" data-cancelar>Cancelar</button>
      <button type="button" class="btn-primary" data-salvar>✅ Lançar</button>
    </div></div>`;
  document.body.appendChild(ov);
  let tipo = 'saida_manual';
  ov.querySelectorAll('[data-tipo]').forEach(b => { b.onclick = () => { tipo = b.dataset.tipo; ov.querySelectorAll('[data-tipo]').forEach(x => x.classList.toggle('ativo', x === b)); }; });
  ov.querySelector('[data-cancelar]').onclick = () => ov.remove();
  ov.querySelector('[data-salvar]').onclick = async (e) => {
    const valor = Math.round(Number(String(ov.querySelector('[data-valor]').value || '').replace(/\s|R\$/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) * 100);
    const descricao = ov.querySelector('[data-desc]').value.trim();
    if (!(valor > 0)) return popupFluxo('Digite o valor do lançamento. Ex.: 150,00');
    if (descricao.length < 3) return popupFluxo('Escreva o que foi. Ex.: compra de embalagens.');
    const btn = e.currentTarget; btn.disabled = true;
    try {
      const pin = ov.querySelector('[data-pin]').value.trim();
      await apiCaixa({ acao: 'lancarMovimento', turnoId: ov.querySelector('[data-caixa]').value, tipo,
        valorCentavos: valor, descricao, categoria: ov.querySelector('[data-categoria]').value,
        meio: ov.querySelector('[data-meio]').value, ...(pin ? { pin } : {}) });
      ov.remove();
      showToast(tipo === 'entrada_manual' ? 'Entrada lançada.' : 'Saída lançada.');
      aoSalvar();
    } catch (err) {
      btn.disabled = false;
      popupFluxo(err.message || 'Não foi possível lançar agora. Confira a internet e tente de novo.');
    }
  };
}
