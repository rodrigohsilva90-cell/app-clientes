// Aba "Indicadores & Desempenho" do dono (e do gerente, só com os números operacionais).
// Lê os fechamentos selados (fechamentos_caixa) pelo servidor: poucas leituras, mesmo em 30 dias.
// Também tem a "Central do caixa" (abrir/fechar, histórico, consolidado do dia, CSV).
import { formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { apiCaixa } from './turno.js';

const reais = (c) => formatarCentavos(Number(c) || 0);
const DIA = 86400000;
const dd = (n) => String(n).padStart(2, '0');
const quando = (ms) => { if (!ms) return '—'; const d = new Date(ms); return `${dd(d.getDate())}/${dd(d.getMonth() + 1)} ${dd(d.getHours())}:${dd(d.getMinutes())}`; };
const inicioHoje = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

function periodo(id) {
  const hoje = inicioHoje();
  if (id === '7d') { const desde = hoje - 6 * DIA; return { desde, antes: desde - 7 * DIA, nome: 'últimos 7 dias', comparar: 'os 7 dias anteriores' }; }
  if (id === '30d') { const desde = hoje - 29 * DIA; return { desde, antes: desde - 30 * DIA, nome: 'últimos 30 dias', comparar: 'os 30 dias anteriores' }; }
  return { desde: hoje, antes: hoje - DIA, nome: 'hoje', comparar: 'ontem' };
}

// opcoes: { dono, atalhos: [{ icone, nome, abrir }], abrirConfigCaixa(foco) }
export function abrirIndicadores(opcoes = {}) {
  const dono = Boolean(opcoes.dono);
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay in-overlay';
  overlay.innerHTML = `
    <div class="card in-janela" role="dialog" aria-modal="true" aria-label="Indicadores">
      <div class="in-topo">
        <h3>📈 Indicadores & Desempenho</h3><button class="btn-outline-sm" type="button" data-fechar>✕</button>
      </div>
      <div class="rl-periodos in-periodos">
        <button type="button" class="rl-chip ativo" data-per="hoje">Hoje</button>
        <button type="button" class="rl-chip" data-per="7d">7 dias</button>
        <button type="button" class="rl-chip" data-per="30d">30 dias</button>
      </div>
      ${dono ? '' : '<p class="gc-dica">Visão do gerente: indicadores da operação. Saldo e lucro ficam só com o dono.</p>'}
      <div data-atencao></div>
      <div class="in-grade" data-kpis><p class="gc-dica">Carregando...</p></div>
      <h4 class="gc-subtitulo">🔏 Fechamentos de caixa do período</h4>
      <div data-turnos></div>
      ${(opcoes.atalhos || []).length ? `<h4 class="gc-subtitulo">Mais análises</h4><div class="in-atalhos">${opcoes.atalhos.map((a, i) => `<button type="button" class="btn-outline-sm" data-atalho="${i}">${a.icone} ${esc(a.nome)}</button>`).join('')}</div>` : ''}
    </div>`;
  document.body.appendChild(overlay);
  const $ = (q) => overlay.querySelector(q);
  const fechar = () => { document.removeEventListener('keydown', teclas, true); window.removeEventListener('dp:config-caixa', recarregar); overlay.remove(); };
  const teclas = (e) => { if (e.key === 'Escape' && overlay.isConnected && !document.querySelector('.in-snap')) { e.preventDefault(); fechar(); } };
  document.addEventListener('keydown', teclas, true);
  $('[data-fechar]').onclick = fechar;
  overlay.querySelectorAll('[data-atalho]').forEach(b => b.onclick = () => opcoes.atalhos[b.dataset.atalho].abrir());
  let perAtual = 'hoje';
  const recarregar = () => carregar(perAtual);
  window.addEventListener('dp:config-caixa', recarregar);
  overlay.querySelectorAll('[data-per]').forEach(b => b.onclick = () => {
    overlay.querySelectorAll('[data-per]').forEach(x => x.classList.toggle('ativo', x === b));
    carregar(b.dataset.per);
  });

  async function carregar(id) {
    perAtual = id;
    const p = periodo(id);
    $('[data-kpis]').innerHTML = '<p class="gc-dica">Carregando...</p>';
    $('[data-atencao]').innerHTML = '';
    $('[data-turnos]').innerHTML = '';
    let d;
    try { d = await apiCaixa({ acao: 'indicadores', desdeMs: p.desde, antesMs: p.antes }); }
    catch (err) { $('[data-kpis]').innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; return; }
    if (perAtual !== id || !overlay.isConnected) return;
    desenhar(d, p);
  }

  function desenhar(d, p) {
    const a = d.atual || {}, b = d.anterior || {};
    const poucos = (a.turnos || 0) < 3;
    const l = AppState.lojaDados || {};
    const taxaPct = Number(l.taxaPagamentoPct) || 0;
    const meta = Number(l.metaTempoEntregaMin) || 45;
    const parcial = (txt) => (a.turnos ? `<small class="in-parcial">Até agora: ${txt} em ${a.turnos} turno(s).</small>` : '');
    const vazio = (explica, txt) => `<p class="in-vazio">${explica}</p>${parcial(txt)}`;
    const delta = (atual, antes) => {
      if (!antes) return `<small class="in-delta">sem base em ${esc(p.comparar)}</small>`;
      const pc = Math.round(((atual - antes) / antes) * 100);
      return `<small class="in-delta ${pc >= 0 ? 'fc-txt-verde' : 'fc-txt-vermelho'}">${pc >= 0 ? '↑ +' : '↓ '}${pc}% vs. ${esc(p.comparar)}</small>`;
    };
    const engrenagem = (foco, rotulo) => (dono && opcoes.abrirConfigCaixa ? `<button type="button" class="in-engrenagem" data-cfg="${foco}" title="Ajustar em Configurações">${rotulo} ⚙️</button>` : '');

    // Faixa de atenção: só aparece se houver algo fora do normal
    const NOME_MOTIVO = { quebra: (m) => `Quebra de gaveta ${m.valorCentavos > 0 ? '+' : '−'}${reais(Math.abs(m.valorCentavos))}`, consumo: (m) => `Consumo interno alto (${reais(m.valorCentavos)})`, acerto: () => 'Acerto de motoboy pendente' };
    if ((d.alertas || []).length) {
      $('[data-atencao]').innerHTML = `
        <div class="in-atencao" role="alert">
          <strong>⚠️ Atenção (${d.alertas.length})</strong>
          ${d.alertas.map(x => `<button type="button" class="in-atencao-item" data-snap="${esc(x.id)}">
            <span>${esc(x.terminalId || 'Caixa')} · ${quando(x.fechadoEmMs)} — ${x.motivos.map(m => esc(NOME_MOTIVO[m.tipo] ? NOME_MOTIVO[m.tipo](m) : m.tipo)).join(' · ')}</span><b>Ver ›</b></button>`).join('')}
        </div>`;
    }

    const cards = [];
    cards.push(`<div class="in-card"><small>FATURAMENTO DO PERÍODO</small>${poucos
      ? vazio('Mostra quanto a loja vendeu no período, somando os caixas fechados, e compara com o período anterior. Aparece quando houver pelo menos 3 turnos fechados.', reais(a.faturamento))
      : `<strong>${reais(a.faturamento)}</strong>${delta(a.faturamento, b.faturamento)}`}</div>`);
    if (dono) {
      cards.push(`<div class="in-card"><small>SALDO LÍQUIDO ACUMULADO</small>${poucos
        ? vazio('Faturamento menos corridas e diárias dos motoboys, despesas e taxas de pagamento (antes do custo dos produtos). Aparece com 3 turnos fechados.', reais(a.saldo))
        : `<strong class="${(a.saldo || 0) >= 0 ? 'fc-txt-verde' : 'fc-txt-vermelho'}">${reais(a.saldo)}</strong>${a.saldoTurnos < a.turnos ? `<small class="in-delta">calculado em ${a.saldoTurnos} de ${a.turnos} turnos</small>` : ''}`}
        ${engrenagem('taxa', `Taxas: ${String(taxaPct).replace('.', ',')}%`)}</div>`);
    } else {
      cards.push(`<div class="in-card"><small>QUEBRAS DE GAVETA</small>${poucos
        ? vazio('Quantos fechamentos tiveram diferença entre o dinheiro contado e o esperado. Aparece com 3 turnos fechados.', `${a.quebras || 0} quebra(s)`)
        : `<strong class="${a.quebras ? 'fc-txt-vermelho' : 'fc-txt-verde'}">${a.quebras || 0} de ${a.turnos}</strong><small class="in-delta">diferença somada: ${reais(a.diferenca)}</small>`}</div>`);
    }
    cards.push(`<div class="in-card"><small>TICKET MÉDIO · TOTAL DE PEDIDOS</small>${poucos
      ? vazio('Valor médio por pedido e quantos pedidos válidos entraram (sem cancelados). Aparece com 3 turnos fechados.', `${a.pedidos || 0} pedidos`)
      : `<strong>${reais(a.ticket)}</strong><small class="in-delta">${a.pedidos} pedidos · ${a.entregas} entregas / ${a.retiradas} retiradas${a.cancelados ? ` · ${a.cancelados} cancelados` : ''}</small>`}</div>`);
    const tempo = a.tempoMedioMin;
    cards.push(`<div class="in-card"><small>TEMPO MÉDIO DE ENTREGA</small>${poucos || tempo == null
      ? vazio(`Tempo do pedido (ou do pagamento do Pix) até a entrega, comparado com a sua meta de ${meta} min. Aparece com 3 turnos fechados que tiveram entregas.`, tempo != null ? `${tempo} min` : 'sem entregas')
      : `<strong class="${tempo <= meta ? 'fc-txt-verde' : 'fc-txt-vermelho'}">${tempo} min</strong><small class="in-delta">${tempo <= meta ? '✔ dentro' : '✖ acima'} da meta de ${meta} min</small>`}
      ${engrenagem('meta', `Meta: ${meta} min`)}</div>`);
    const top = a.topProdutos || [];
    const maxQ = top.length ? top[0].qtd : 1;
    cards.push(`<div class="in-card in-card-largo"><small>TOP PRODUTOS</small>${poucos || !top.length
      ? vazio('Ranking dos itens mais vendidos no período, com a quantidade. Aparece com 3 turnos fechados.', top.length ? `${top.length} produto(s)` : 'nenhum item')
      : `<ol class="in-barras">${top.map(x => `<li><span class="in-barra-nome">${esc(x.nome)}</span><span class="in-barra"><i style="width:${Math.max(4, Math.round((x.qtd / maxQ) * 100))}%"></i></span><b>${x.qtd}</b></li>`).join('')}</ol>`}</div>`);
    $('[data-kpis]').innerHTML = cards.join('');
    overlay.querySelectorAll('[data-cfg]').forEach(bt => bt.onclick = () => opcoes.abrirConfigCaixa(bt.dataset.cfg));

    const turnos = d.turnos || [];
    $('[data-turnos]').innerHTML = turnos.length ? `<div class="pa-tabela"><table>
      <thead><tr><th>Caixa</th><th>Fechado</th><th>Faturamento</th><th>Retirado</th><th>Gaveta</th><th></th></tr></thead>
      <tbody>${turnos.map(t => `<tr><td><strong>${esc(t.terminalId || 'Painel')}</strong>${t.numeroTurno ? ` <small>#${dd(t.numeroTurno)}</small>` : ''}${t.versao > 1 ? ` <span class="fc-pilula">Revisado v${t.versao}</span>` : ''}</td>
        <td>${quando(t.fechadoEmMs)}<br/><small>${esc(String(t.fechou || '').split(/\s+/)[0])}</small></td><td>${reais(t.faturamentoCentavos)}</td><td>${reais(t.retiradaCentavos)}</td>
        <td>${t.diferencaCentavos ? `<span class="fc-pilula fc-vermelha">${t.diferencaCentavos > 0 ? '+' : '−'}${reais(Math.abs(t.diferencaCentavos))}</span>` : '<span class="fc-pilula fc-verde">✔ OK</span>'}</td>
        <td><button type="button" class="btn-outline-sm" data-snap="${esc(t.id)}">Ver</button></td></tr>`).join('')}</tbody></table></div>`
      : `<p class="gc-dica">Nenhum caixa fechado ${esc(p.nome)} ainda. Os fechamentos aparecem aqui assim que forem selados.</p>`;
    overlay.querySelectorAll('[data-snap]').forEach(bt => bt.onclick = () => abrirFechamentoSelado(bt.dataset.snap));
  }

  carregar('hoje');
}

// ---------- Ver um fechamento selado (somente leitura) ----------
export async function abrirFechamentoSelado(id) {
  let d;
  try { d = await apiCaixa({ acao: 'fechamento', id }); } catch (err) { showToast(err.message); return; }
  const s = d.fechamento || {};
  const c = s.canais || { online: {}, presencial: {} };
  const linha = (a, v, cls = '') => `<div class="fc-linha ${cls}"><span>${a}</span><b>${v}</b></div>`;
  const f = s.financeiro;
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay in-snap';
  overlay.innerHTML = `
    <div class="card fc-modal" style="max-width:480px;" role="dialog" aria-modal="true">
      <div class="fc-banner ${s.diferencaCentavos ? 'fc-erro' : 'fc-ok'}" style="border-radius:10px;">${s.diferencaCentavos ? `⚠️ DIVERGÊNCIA: ${s.diferencaCentavos > 0 ? '+' : '−'}${reais(Math.abs(s.diferencaCentavos))}` : '✅ GAVETA CONFERIDA'}</div>
      <p style="margin:8px 0 4px;"><strong>#${esc(s.snapshotId || id)}</strong>${s.status === 'reaberto' ? ' <span class="fc-pilula fc-amarela">Reaberto (substituído)</span>' : ''}</p>
      <small class="gc-dica">Terminal ${esc(s.terminalId || 'Painel')} · Abriu: ${esc(String(s.abriu || '—').split(/\s+/)[0])} · Fechou: ${esc(String(s.fechou || s.fechadoPorNome || '—').split(/\s+/)[0])} · ${quando(s.abertoEmMs)} → ${quando(s.fechadoEmMs)}</small>
      <section class="fc-card" style="margin-top:10px;">
        <h4>Gaveta</h4>
        ${linha('Contado', reais(s.contadoCentavos))}${linha('Esperado', reais(s.esperadoCentavos))}${linha('Fundo mantido', reais(s.fundoMantidoCentavos))}
        ${linha('Retirado (malote)', reais(s.retiradaCentavos), 'fc-total')}
        ${s.justificativa ? `<p class="gc-dica">Justificativa: ${esc(s.justificativa)}</p>` : ''}
      </section>
      <section class="fc-card">
        <h4>Recebimentos</h4>
        ${linha('Faturamento', reais(s.faturamentoCentavos), 'fc-total')}
        ${linha('Pix online', reais(c.online && c.online.pix))}${linha('Cartão online', reais(c.online && c.online.cartao))}
        ${linha('Dinheiro', reais(c.presencial && c.presencial.dinheiro))}${linha('Cartão maquininha', reais(c.presencial && c.presencial.cartao))}${linha('Pix balcão', reais(c.presencial && c.presencial.pix))}
        ${linha('Consumo interno', reais(s.consumoInternoCentavos), s.consumoInternoCentavos ? 'fc-consumo' : '')}
      </section>
      ${f ? `<section class="fc-card"><h4>Apuração (dono)</h4>
        ${linha('− Corridas', reais(f.corridasCentavos))}${linha('− Diárias/bônus', reais(f.diariasBonusCentavos))}${linha('− Despesas', reais(f.despesasCentavos))}${linha(`− Taxas (${String(f.taxaPct || 0).replace('.', ',')}%)`, reais(f.taxasCentavos))}
        ${linha('= Saldo líquido', reais(f.saldoLiquidoCentavos), 'fc-total')}</section>` : ''}
      <section class="fc-card">
        <h4>Operação</h4>
        <div class="fc-pilulas">
          <span class="fc-pilula">${Number(s.quantidade) || 0} pedidos</span><span class="fc-pilula">Ticket ${reais(s.ticketMedioCentavos)}</span>
          <span class="fc-pilula">${Number(s.entregas) || 0} entregas / ${Number(s.retiradas) || 0} retiradas</span><span class="fc-pilula">${Number(s.cancelados) || 0} cancelados</span>
          ${s.tempoMedioEntregaMin ? `<span class="fc-pilula">Entrega média ${s.tempoMedioEntregaMin} min</span>` : ''}
        </div>
        ${(s.ocorrencias || []).length ? `<ul class="fc-lista fc-ocorr">${s.ocorrencias.map(o => `<li>📝 ${esc(o)}</li>`).join('')}</ul>` : ''}
        ${s.motivoReabertura ? `<p class="gc-dica">Motivo da reabertura: ${esc(s.motivoReabertura)}</p>` : ''}
      </section>
      <button type="button" class="btn-outline-sm" data-fechar style="width:100%;">Fechar</button>
    </div>`;
  document.body.appendChild(overlay);
  const fechar = () => { document.removeEventListener('keydown', teclas, true); overlay.remove(); };
  const teclas = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); } };
  document.addEventListener('keydown', teclas, true);
  overlay.querySelector('[data-fechar]').onclick = fechar;
  overlay.onclick = (e) => { if (e.target === overlay) fechar(); };
}

// ---------- Central do caixa: fechamento atual, histórico, consolidado do dia e CSV ----------
// opcoes: { dono, caixaAberto, abrirFecharCaixa(), despesa(), acertos(), painelCaixas(aba) }
export function abrirCentralCaixa(opcoes = {}) {
  const dono = Boolean(opcoes.dono);
  const itens = [
    { icone: opcoes.caixaAberto ? '🔒' : '🔓', nome: opcoes.caixaAberto ? 'Fechar o caixa agora' : 'Abrir o caixa', dica: opcoes.caixaAberto ? 'Contagem cega, conferência e selagem do turno' : 'Começar o turno com o fundo de troco', abrir: opcoes.abrirFecharCaixa },
    ...(opcoes.caixaAberto && opcoes.despesa ? [{ icone: '💸', nome: 'Despesa, sangria ou suprimento', dica: 'Lançar uma saída ou entrada de dinheiro', abrir: opcoes.despesa }] : []),
    { icone: '📊', nome: 'Histórico e consolidado do dia', dica: 'Caixas do dia, quebra/sobra, retirado, reabrir (v2) e CSV', abrir: () => opcoes.painelCaixas('geral') },
    ...(dono ? [
      { icone: '📺', nome: 'Caixa ao vivo', dica: 'Cada caixa aberto agora: vendas, Pix, dinheiro na gaveta', abrir: () => opcoes.painelCaixas('aovivo') },
      { icone: '📜', nome: 'Auditoria', dica: 'Quem fez o quê: descontos, estornos, correções de pagamento', abrir: () => opcoes.painelCaixas('auditoria') },
      { icone: '📥', nome: 'Planilhas do mês (CSV)', dica: 'Vendas e registros para o contador', abrir: () => opcoes.painelCaixas('csv') }
    ] : []),
    ...(opcoes.acertos ? [{ icone: '🛵', nome: 'Acerto dos motoboys', dica: 'Fechar o turno do motoboy e ver quanto pagar', abrir: opcoes.acertos }] : [])
  ];
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.innerHTML = `
    <div class="card gc-form cfg-menu" style="max-width:520px; width:100%; margin:0;">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h3>💰 Caixa</h3><button class="btn-outline-sm" type="button" data-fechar>✕</button>
      </div>
      <p class="gc-dica">${opcoes.caixaAberto ? '🟢 Caixa aberto agora.' : '⚪ Caixa fechado.'}</p>
      <div class="cfg-grade">
        ${itens.map((it, i) => `<button type="button" class="cfg-item" data-i="${i}"><span class="cfg-icone">${it.icone}</span><span><strong>${esc(it.nome)}</strong><small>${esc(it.dica)}</small></span></button>`).join('')}
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const fechar = () => overlay.remove();
  overlay.querySelector('[data-fechar]').onclick = fechar;
  overlay.onclick = (e) => { if (e.target === overlay) fechar(); };
  overlay.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { fechar(); itens[b.dataset.i].abrir(); });
}
