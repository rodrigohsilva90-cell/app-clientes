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
        <div><h3>📈 Como está a loja</h3><small class="in-sub" data-sub>Resumo de hoje</small></div>
        <button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button>
      </div>
      <div class="in-seg" role="tablist" aria-label="Período">
        <button type="button" class="ativo" data-per="hoje" role="tab">Hoje</button>
        <button type="button" data-per="7d" role="tab">7 dias</button>
        <button type="button" data-per="30d" role="tab">30 dias</button>
      </div>
      ${dono ? '' : '<p class="in-nota">👤 Visão do gerente: números da operação. Lucro fica só com o dono.</p>'}
      <div data-resumo><div class="in-carregando">Carregando os números...</div></div>
      <div data-atencao></div>
      <div class="in-grade" data-kpis></div>
      <div data-top></div>
      <div data-turnos-bloco></div>
      ${(opcoes.atalhos || []).length ? `<h4 class="in-titulo">Mais relatórios</h4><div class="in-atalhos">${opcoes.atalhos.map((a, i) => `<button type="button" class="in-atalho" data-atalho="${i}"><span>${a.icone}</span>${esc(a.nome)}</button>`).join('')}</div>` : ''}
    </div>`;
  document.body.appendChild(overlay);
  const $ = (q) => overlay.querySelector(q);
  const fechar = () => { document.removeEventListener('keydown', teclas, true); window.removeEventListener('dp:config-caixa', recarregar); overlay.remove(); };
  const teclas = (e) => { if (e.key === 'Escape' && overlay.isConnected && !document.querySelector('.in-snap') && !document.querySelector('.gc-overlay:not(.in-overlay)')) { e.preventDefault(); fechar(); } };
  document.addEventListener('keydown', teclas, true);
  $('[data-fechar]').onclick = fechar;
  overlay.onclick = (e) => { if (e.target === overlay) fechar(); };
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
    $('[data-sub]').textContent = id === 'hoje' ? 'Resumo de hoje' : `Resumo dos ${p.nome}`;
    $('[data-resumo]').innerHTML = '<div class="in-carregando">Carregando os números...</div>';
    ['[data-atencao]', '[data-kpis]', '[data-top]', '[data-turnos-bloco]'].forEach(q => { $(q).innerHTML = ''; });
    let d;
    try { d = await apiCaixa({ acao: 'indicadores', desdeMs: p.desde, antesMs: p.antes }); }
    catch (err) { $('[data-resumo]').innerHTML = `<div class="in-vazio-grande"><span>📡</span><strong>Não deu para carregar agora</strong><p>${esc(err.message)}</p></div>`; return; }
    if (perAtual !== id || !overlay.isConnected) return;
    desenhar(d, p, id);
  }

  function desenhar(d, p, id) {
    const a = d.atual || {}, b = d.anterior || {};
    const n = (v) => Number(v) || 0;
    const turnos = n(a.turnos);
    const l = AppState.lojaDados || {};
    const taxaPct = Number(l.taxaPagamentoPct) || 0;
    const meta = Number(l.metaTempoEntregaMin) || 45;
    const quandoTxt = id === 'hoje' ? 'hoje' : `nos ${p.nome}`;
    const engrenagem = (foco, rotulo) => (dono && opcoes.abrirConfigCaixa ? `<button type="button" class="in-ajuste" data-cfg="${foco}" title="Ajustar em Configurações">⚙️ ${rotulo}</button>` : '');
    const chip = (tipo, txt) => `<span class="in-chip in-chip-${tipo}">${txt}</span>`;

    // Nenhum caixa fechado no período: explica o que fazer, sem números vazios
    if (!turnos) {
      $('[data-resumo]').innerHTML = `
        <div class="in-vazio-grande">
          <span>📭</span>
          <strong>Nenhum caixa fechado ${esc(quandoTxt)}</strong>
          <p>Os números aparecem aqui sozinhos quando um caixa é fechado.</p>
          <ol><li>No fim do turno, toque em <b>💰 Caixa</b>.</li><li>Escolha <b>Fechar o caixa agora</b> e conte o dinheiro.</li><li>Pronto: as vendas, o tempo de entrega e os mais vendidos aparecem aqui.</li></ol>
        </div>`;
      return;
    }

    // 1. Resumo grande: quanto vendeu, quantos pedidos e a comparação com o período anterior
    const confiavel = turnos >= 3;
    let comparacao = '';
    if (confiavel && n(b.faturamento)) {
      const pc = Math.round(((n(a.faturamento) - n(b.faturamento)) / n(b.faturamento)) * 100);
      comparacao = pc === 0 ? `<span class="in-comp">= igual a ${esc(p.comparar)}</span>`
        : `<span class="in-comp ${pc > 0 ? 'in-sobe' : 'in-desce'}">${pc > 0 ? '▲' : '▼'} ${Math.abs(pc)}% ${pc > 0 ? 'a mais' : 'a menos'} que ${esc(p.comparar)}</span>`;
    }
    const totalEntRet = n(a.entregas) + n(a.retiradas);
    const pctEnt = totalEntRet ? Math.round((n(a.entregas) / totalEntRet) * 100) : 0;
    $('[data-resumo]').innerHTML = `
      <div class="in-hero">
        <small>Vendas ${esc(quandoTxt)}</small>
        <strong class="in-hero-valor">${reais(a.faturamento)}</strong>
        <div class="in-hero-linha"><span>🧾 <b>${n(a.pedidos)}</b> pedido${n(a.pedidos) === 1 ? '' : 's'}</span><span>🔒 <b>${turnos}</b> caixa${turnos === 1 ? '' : 's'} fechado${turnos === 1 ? '' : 's'}</span>${n(a.cancelados) ? `<span>✖ <b>${n(a.cancelados)}</b> cancelado${n(a.cancelados) === 1 ? '' : 's'}</span>` : ''}</div>
        ${comparacao}
        ${totalEntRet ? `<div class="in-split" aria-label="${n(a.entregas)} entregas e ${n(a.retiradas)} retiradas"><i style="width:${pctEnt}%"></i></div>
        <div class="in-split-legenda"><span>🛵 ${n(a.entregas)} entrega${n(a.entregas) === 1 ? '' : 's'}</span><span>🏪 ${n(a.retiradas)} retirada${n(a.retiradas) === 1 ? '' : 's'}</span></div>` : ''}
      </div>
      ${confiavel ? '' : `<p class="in-nota">ℹ️ Só ${turnos} caixa${turnos === 1 ? '' : 's'} fechado${turnos === 1 ? '' : 's'} até agora. A comparação com ${esc(p.comparar)} aparece a partir de 3.</p>`}`;

    // 2. Faixa de atenção: só aparece se houver algo fora do normal
    const MOTIVO = {
      quebra: (m) => m.valorCentavos < 0 ? `💸 Faltou ${reais(Math.abs(m.valorCentavos))} na gaveta` : `💰 Sobrou ${reais(m.valorCentavos)} na gaveta`,
      consumo: (m) => `🍔 Consumo interno alto (${reais(m.valorCentavos)})`,
      acerto: () => '🛵 Motoboy ficou sem acerto'
    };
    if ((d.alertas || []).length) {
      $('[data-atencao]').innerHTML = `
        <div class="in-atencao" role="alert">
          <strong>⚠️ Precisa da sua atenção</strong>
          ${d.alertas.map(x => `<button type="button" class="in-atencao-item" data-snap="${esc(x.id)}">
            <span><b>${x.motivos.map(m => esc(MOTIVO[m.tipo] ? MOTIVO[m.tipo](m) : m.tipo)).join(' · ')}</b><small>${esc(x.terminalId || 'Caixa')} · fechado ${quando(x.fechadoEmMs)}</small></span><em>Ver ›</em></button>`).join('')}
        </div>`;
    }

    // 3. Cartões: cada um com ícone, valor grande, um selo (bom/atenção) e uma frase simples
    const cards = [];
    const card = (icone, cor, titulo, valor, selo, frase, extra = '') => `
      <div class="in-card in-cor-${cor}">
        <div class="in-card-topo"><span class="in-icone">${icone}</span><small>${titulo}</small></div>
        <strong class="in-valor">${valor}</strong>
        ${selo || ''}
        ${extra}
        <p class="in-frase">${frase}</p>
      </div>`;
    if (dono) {
      const saldo = n(a.saldo);
      cards.push(card('💰', saldo >= 0 ? 'verde' : 'vermelho', 'LUCRO ESTIMADO', reais(saldo),
        saldo >= 0 ? chip('ok', 'Sobrou dinheiro') : chip('ruim', 'Ficou negativo'),
        `Vendas menos motoboys, despesas e taxas de ${String(taxaPct).replace('.', ',')}%. Ainda sem o custo dos produtos.${n(a.saldoTurnos) < turnos ? ` Calculado em ${n(a.saldoTurnos)} de ${turnos} caixas.` : ''}`,
        engrenagem('taxa', `Taxas ${String(taxaPct).replace('.', ',')}%`)));
    }
    cards.push(card('🎟️', 'azul', 'VALOR MÉDIO POR PEDIDO', reais(a.ticket), '',
      'Quanto cada cliente gasta, em média, em um pedido.'));
    const tempo = a.tempoMedioMin;
    if (tempo != null) {
      const pctMeta = Math.min(100, Math.round((tempo / (meta * 1.5)) * 100));
      const marca = Math.round((meta / (meta * 1.5)) * 100);
      cards.push(card('⏱️', tempo <= meta ? 'verde' : 'laranja', 'TEMPO DE ENTREGA', `${tempo} min`,
        tempo <= meta ? chip('ok', '✔ Dentro da meta') : chip('alerta', `${tempo - meta} min acima da meta`),
        `Do pedido até o cliente receber. Sua meta é ${meta} min.`,
        `<div class="in-meta" aria-hidden="true"><i style="width:${pctMeta}%"></i><b style="left:${marca}%"></b></div>${engrenagem('meta', `Meta ${meta} min`)}`));
    } else {
      cards.push(card('⏱️', 'cinza', 'TEMPO DE ENTREGA', '—', '', `Aparece quando houver entregas concluídas ${esc(quandoTxt)}. Sua meta é ${meta} min.`, engrenagem('meta', `Meta ${meta} min`)));
    }
    const bateu = turnos - n(a.quebras);
    cards.push(card('🧮', n(a.quebras) ? 'vermelho' : 'verde', 'DINHEIRO DA GAVETA', `${bateu} de ${turnos}`,
      n(a.quebras) ? chip('ruim', n(a.diferenca) < 0 ? `Faltou ${reais(Math.abs(n(a.diferenca)))} no total` : `Diferença de ${reais(n(a.diferenca))}`) : chip('ok', '✔ Tudo bateu'),
      'Caixas em que o dinheiro contado bateu com o que o sistema esperava.'));
    $('[data-kpis]').innerHTML = cards.join('');

    // 4. Mais vendidos
    const top = a.topProdutos || [];
    const maxQ = top.length ? n(top[0].qtd) || 1 : 1;
    const MEDALHA = ['🥇', '🥈', '🥉'];
    if (top.length) {
      $('[data-top]').innerHTML = `
        <h4 class="in-titulo">🏆 Mais vendidos ${esc(quandoTxt)}</h4>
        <ol class="in-ranking">${top.map((x, i) => `
          <li><span class="in-pos">${MEDALHA[i] || `${i + 1}º`}</span>
            <span class="in-rk-nome">${esc(x.nome)}<span class="in-rk-barra"><i style="width:${Math.max(4, Math.round((n(x.qtd) / maxQ) * 100))}%"></i></span></span>
            <b>${n(x.qtd)}<small> vendido${n(x.qtd) === 1 ? '' : 's'}</small></b></li>`).join('')}</ol>`;
    }

    // 5. Caixas fechados do período (toque para ver o fechamento completo)
    const lista = d.turnos || [];
    $('[data-turnos-bloco]').innerHTML = `
      <h4 class="in-titulo">🔒 Caixas fechados ${esc(quandoTxt)}</h4>
      <div class="in-turnos">${lista.map(t => {
        const dif = n(t.diferencaCentavos);
        const selo = !dif ? chip('ok', '✔ Bateu') : chip('ruim', dif < 0 ? `Faltou ${reais(Math.abs(dif))}` : `Sobrou ${reais(dif)}`);
        return `<button type="button" class="in-turno" data-snap="${esc(t.id)}">
          <span class="in-turno-cx">${esc(t.terminalId || 'Painel')}</span>
          <span class="in-turno-info"><b>${reais(t.faturamentoCentavos)}</b><small>${quando(t.fechadoEmMs)}${t.fechou ? ' · ' + esc(String(t.fechou).split(/\s+/)[0]) : ''}${t.numeroTurno ? ` · turno ${dd(t.numeroTurno)}` : ''}${t.versao > 1 ? ` · revisado v${t.versao}` : ''}</small></span>
          ${selo}<em>›</em></button>`;
      }).join('')}</div>`;
    overlay.querySelectorAll('[data-cfg]').forEach(bt => bt.onclick = () => opcoes.abrirConfigCaixa(bt.dataset.cfg));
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
