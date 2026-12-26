// Aba "Indicadores & Desempenho" do dono (e do gerente, só com os números operacionais).
// Lê os fechamentos selados (fechamentos_caixa) pelo servidor: poucas leituras, mesmo em 30 dias.
// Também tem a "Central do caixa" (abrir/fechar, histórico, consolidado do dia, CSV).
import { formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { apiCaixa } from './turno.js';
import { cabecalhoCfg } from './ui.js';
import { ehVarejo } from './frete.js';

const reais = (c) => formatarCentavos(Number(c) || 0);
const DIA = 86400000;
const dd = (n) => String(n).padStart(2, '0');
const quando = (ms) => { if (!ms) return '—'; const d = new Date(ms); return `${dd(d.getDate())}/${dd(d.getMonth() + 1)} ${dd(d.getHours())}:${dd(d.getMinutes())}`; };
// Dia da loja vira às 5h (igual fechar o dia e o painel): de madrugada, "hoje" ainda é o dia anterior
const inicioHoje = () => { const d = new Date(); d.setHours(5, 0, 0, 0); if (Date.now() < d.getTime()) d.setDate(d.getDate() - 1); return d.getTime(); };

function periodo(id) {
  const hoje = inicioHoje();
  if (id === '7d') { const desde = hoje - 6 * DIA; return { desde, fim: hoje + DIA, antes: desde - 7 * DIA, nome: 'últimos 7 dias', comparar: 'os 7 dias anteriores' }; }
  if (id === '30d') { const desde = hoje - 29 * DIA; return { desde, fim: hoje + DIA, antes: desde - 30 * DIA, nome: 'últimos 30 dias', comparar: 'os 30 dias anteriores' }; }
  // Hoje compara com a média dos mesmos dias da semana anteriores (ex.: sexta x sextas passadas)
  const dia = ['domingos', 'segundas', 'terças', 'quartas', 'quintas', 'sextas', 'sábados'][new Date(hoje).getDay()];
  const masc = /^(domingos|sábados)$/.test(dia);
  return { desde: hoje, fim: hoje + DIA, antes: hoje - 28 * DIA, nome: 'hoje', comparar: `a média ${masc ? 'dos últimos' : 'das últimas'} ${dia}`, semana: true, dia, masc };
}

// opcoes: { dono, atalhos: [{ icone, nome, abrir }], abrirConfigCaixa(foco) }

// v303: entradas da gaveta nomeadas (antes um "entradas R$ 2.095,70" agrupava suprimento/sobra
// + acertos de motoboy + outro caixa sem dizer). Sem detalhe (servidor antigo), cai na linha única.
export function linhasEntradas(conta) {
  const d = conta && conta.entradasDetalhe;
  if (!d) return Number(conta && conta.entradasCentavos) ? [['Entradas (suprimento, motoboy, outro caixa)', Number(conta.entradasCentavos)]] : [];
  return [
    ['Suprimento colocado na gaveta', Number(d.suprimentoCentavos) || 0],
    ['Sobra colocada na gaveta', Number(d.sobraColocadaCentavos) || 0],
    ['Acerto de motoboy (dinheiro dos clientes)', Number(d.acertoMotoboyCentavos) || 0],
    ['Troco de motoboy que voltou', Number(d.trocoMotoboyVoltaCentavos) || 0],
    ['Veio de outro caixa', Number(d.transferenciaEntradaCentavos) || 0]
  ].filter(([, v]) => v);
}

// v304: cada linha da conta da gaveta expansível com os lançamentos que somam
// (data/hora, descrição, quem, origem e valor). Total da linha = soma dos lançamentos.
export function htmlLinhaConta(linha, oculto) {
  const valor = oculto ? 'R$ ••••' : `${linha.sinal < 0 ? '−' : '+'} ${formatarCentavos(Math.abs(linha.totalCentavos || 0))}`;
  const lancs = Array.isArray(linha.lancamentos) ? linha.lancamentos : [];
  if (!lancs.length) return `<div><span>${esc(linha.rotulo)}</span><b>${valor}</b></div>`;
  const itens = lancs.map(l => {
    const v = Number(l.valorCentavos) || 0;
    const meta = [l.emMs ? quando(l.emMs) : 'sem data registrada', l.quem, l.origem].filter(Boolean).join(' · ');
    return `<li><span><strong>${esc(l.descricao || 'Lançamento da gaveta')}</strong><small>${esc(meta)}</small></span><b>${oculto ? 'R$ ••••' : `${v < 0 ? '−' : '+'} ${formatarCentavos(Math.abs(v))}`}</b></li>`;
  }).join('');
  return `<details class="cx2-conta-linha"><summary><span>${esc(linha.rotulo)} <small>ver ${lancs.length} lançamento${lancs.length === 1 ? '' : 's'}</small></span><b>${valor}</b></summary><ul class="cx2-lancamentos">${itens}</ul></details>`;
}
export function htmlContaGaveta(conta, oculto) {
  if (!conta || !Array.isArray(conta.linhas) || !conta.linhas.length) return '';
  return conta.linhas.map(l => htmlLinhaConta(l, oculto)).join('');
}

export function abrirIndicadores(opcoes = {}) {
  const dono = Boolean(opcoes.dono);
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay in-overlay';
  overlay.innerHTML = `
    <div class="card in-janela" role="dialog" aria-modal="true" aria-label="Indicadores">
      <div class="in-cabeca">
        <div class="in-topo">
          <div><h3>📈 Como está a loja</h3><small class="in-sub" data-sub>Resumo de hoje</small></div>
          <button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕ Fechar</button>
        </div>
        <div class="in-seg" role="tablist" aria-label="Período">
          <button type="button" class="ativo" data-per="hoje" role="tab">Hoje</button>
          <button type="button" data-per="7d" role="tab">7 dias</button>
          <button type="button" data-per="30d" role="tab">30 dias</button>
        </div>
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
    try { d = await apiCaixa({ acao: 'indicadores', desdeMs: p.desde, fimMs: p.fim, antesMs: p.antes, ...(p.semana ? { comparar: 'semana' } : {}) }); }
    catch (err) { $('[data-resumo]').innerHTML = `<div class="in-vazio-grande"><span>📡</span><strong>Não deu para carregar agora</strong><p>${esc(err.message)}</p></div>`; return; }
    if (perAtual !== id || !overlay.isConnected) return;
    desenhar(d, p, id);
  }

  function desenhar(d, pBase, id) {
    let p = pBase;
    const a = d.atual || {}, b = d.anterior || {};
    const n = (v) => Number(v) || 0;
    const turnos = n(a.turnos);
    const l = AppState.lojaDados || {};
    const taxaPct = Number(l.taxaPagamentoPct) || 0;
    const meta = Number(l.metaTempoEntregaMin) || 45;
    const quandoTxt = id === 'hoje' ? 'hoje' : `nos ${p.nome}`;
    const engrenagem = (foco, rotulo) => (dono && opcoes.abrirConfigCaixa ? `<button type="button" class="in-ajuste" data-cfg="${foco}" title="Ajustar em Configurações">⚙️ ${rotulo}</button>` : '');
    const chip = (tipo, txt) => `<span class="in-chip in-chip-${tipo}">${txt}</span>`;
    // Como entrou o dinheiro: ajuda a conferir a gaveta (dinheiro) e o extrato (Pix/cartão)
    const mixPagamentos = (pg) => {
      if (!pg) return '';
      const itens = [['💠 Pix', n(pg.pix)], ['💳 Cartão', n(pg.cartao)], ['💵 Dinheiro', n(pg.dinheiro)], ...(n(pg.apps) ? [['📱 Apps de entrega', n(pg.apps)]] : []), ...(n(pg.outros) ? [['Outros', n(pg.outros)]] : [])];
      const total = itens.reduce((s, x) => s + x[1], 0);
      if (!total) return '';
      return `<div class="in-pagamentos">${itens.map(([nome, v]) => `<span><small>${nome}</small><b>${reais(v)}</b>${v ? `<em>${Math.round((v / total) * 100)}%</em>` : ''}</span>`).join('')}</div>`;
    };

    // Atenção primeiro (v293): divergência aparece mesmo sem caixa fechado no período
    const desenharAtencao = () => {
      const MOTIVO = {
        quebra: (m) => m.valorCentavos < 0 ? `💸 Faltou ${reais(Math.abs(m.valorCentavos))} na gaveta` : `💰 Sobrou ${reais(m.valorCentavos)} na gaveta`,
        consumo: (m) => `🍔 Consumo interno alto (${reais(m.valorCentavos)})`,
        acerto: () => '🛵 Motoboy ficou sem acerto',
        passagem: (m) => { const dif = n(m.informadoCentavos) - n(m.esperadoCentavos); return `💵 ${m.origem === 'padrao' ? `Abertura de caixa: fundo padrão ${reais(m.esperadoCentavos)}` : `Passagem de caixa: deixaram ${reais(m.esperadoCentavos)}`}, abriu com ${reais(m.informadoCentavos)} (${dif < 0 ? `faltou ${reais(-dif)}` : `sobrou ${reais(dif)}`})${m.motivo ? ` · motivo: ${esc(m.motivo)}` : ''}`; },
        longe: (m) => `📍 ${n(m.qtd)} entrega${n(m.qtd) === 1 ? '' : 's'} concluída${n(m.qtd) === 1 ? '' : 's'} longe do endereço`
      };
      const detalhesLonge = (x) => x.motivos.filter(m => m.tipo === 'longe').flatMap(m => m.itens || []).map(it =>
        `<small class="in-longe">#${esc(it.numero)} · ${esc(String(it.motoboy || '').split(/\s+/)[0])}${it.metros != null ? ` · a ${n(it.metros) >= 1000 ? `${(n(it.metros) / 1000).toFixed(1).replace('.', ',')} km` : `${n(it.metros)} m`}` : ''} · “${esc(it.motivo)}”</small>`).join('');
      if (!(d.alertas || []).length) { $('[data-atencao]').innerHTML = ''; return; }
      $('[data-atencao]').innerHTML = `
        <div class="in-atencao" role="alert">
          <strong>⚠️ Precisa da sua atenção</strong>
          ${(d.alertas || []).map(x => x.aberto
            ? `<div class="in-atencao-item in-atencao-aberto">
            <span><b>${x.motivos.map(m => esc(MOTIVO[m.tipo] ? MOTIVO[m.tipo](m) : m.tipo)).join(' · ')}</b>${detalhesLonge(x)}<small>${x.semCaixa ? 'Pedido já concluído · ainda sem fechamento de caixa' : `${esc(x.terminalId || 'Caixa')} · caixa aberto agora${x.operador ? ` por ${esc(String(x.operador).split(/\s+/)[0])}` : ''}${x.abertoEmMs ? ` · abriu ${quando(x.abertoEmMs)}` : ''}`}</small></span></div>`
            : `<button type="button" class="in-atencao-item" data-snap="${esc(x.id)}">
            <span><b>${x.motivos.map(m => esc(MOTIVO[m.tipo] ? MOTIVO[m.tipo](m) : m.tipo)).join(' · ')}</b>${detalhesLonge(x)}<small>${esc(x.terminalId || 'Caixa')} · fechado ${quando(x.fechadoEmMs)}</small></span><em>Ver ›</em></button>`).join('')}
        </div>`;
      overlay.querySelectorAll('[data-atencao] [data-snap]').forEach(bt => bt.onclick = () => abrirFechamentoSelado(bt.dataset.snap));
    };
    desenharAtencao();
    // Sem venda, sem caixa fechado e sem caixa aberto no período: explica, sem números vazios.
    // Venda com caixa ainda aberto (mesmo aberto dias antes) NÃO é vazio: aparece igual ao painel (v297).
    if (!n(a.pedidos) && !turnos && !n(a.caixasAbertos)) {
      $('[data-resumo]').innerHTML = `
        <div class="in-vazio-grande">
          <span>📭</span>
          <strong>Nenhuma venda concluída ${esc(quandoTxt)}</strong>
          <p>Quando um pedido for concluído, as vendas, o tempo de entrega e os mais vendidos aparecem aqui sozinhos — não precisa esperar fechar o caixa. ${(d.alertas || []).length ? 'O que precisa da sua atenção está logo abaixo.' : ''}</p>
        </div>`;
      return;
    }

    // 1. Resumo grande: quanto vendeu, quantos pedidos e a comparação com o período anterior
    let confiavel = n(b.faturamento) > 0;
    if (p.semana) {
      const sem = n(b.semanas);
      if (sem) confiavel = true; // dia inteiro x mesmo dia da semana, vendas dos pedidos nos dois lados
      p = { ...p, comparar: sem === 1 ? (p.masc ? `o ${p.dia.replace(/s$/, '')} passado` : `a ${p.dia.replace(/s$/, '')} passada`) : `a média ${p.masc ? 'dos últimos' : 'das últimas'} ${sem} ${p.dia}` };
      if (!sem) b.faturamento = 0;
    }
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
        <div class="in-hero-linha"><span>🧾 <b>${n(a.pedidos)}</b> pedido${n(a.pedidos) === 1 ? '' : 's'}</span><span>${turnos ? `🔒 <b>${turnos}</b> caixa${turnos === 1 ? '' : 's'} fechado${turnos === 1 ? '' : 's'} no período` : '🔓 Nenhum caixa fechado no período ainda'}${n(a.caixasAbertosNoPeriodo) ? ` · vendas de caixa ainda aberto já incluídas (${reais(a.vendasCaixaAbertoCentavos)})` : ''}${n(a.semTurnoPedidos) ? ` · ⚠️ <b>${n(a.semTurnoPedidos)}</b> venda(s) sem caixa (${reais(a.semTurnoCentavos)})` : ''}</span>${n(a.cancelados) ? `<span>✖ <b>${n(a.cancelados)}</b> cancelado${n(a.cancelados) === 1 ? '' : 's'}</span>` : ''}</div>
        ${comparacao}
        ${totalEntRet ? `<div class="in-split" aria-label="${n(a.entregas)} entregas e ${n(a.retiradas)} retiradas"><i style="width:${pctEnt}%"></i></div>
        <div class="in-split-legenda"><span>🛵 ${n(a.entregas)} entrega${n(a.entregas) === 1 ? '' : 's'}</span><span>🏪 ${n(a.retiradas)} retirada${n(a.retiradas) === 1 ? '' : 's'}</span></div>` : ''}
        ${mixPagamentos(a.pagamentos)}
        ${n(a.taxaServico) ? `<div class="in-split-legenda"><span>🍽️ O mix acima inclui ${reais(a.taxaServico)} de taxa de serviço da equipe, que fica fora das vendas.</span></div>` : ''}
        <div class="in-split-legenda"><span>🗓️ Conta o pedido concluído ${esc(quandoTxt)} (dia da loja vira às 5h, igual ao painel), mesmo com o caixa ainda aberto.</span></div>
      </div>
      ${confiavel ? '' : `<p class="in-nota">ℹ️ Ainda sem histórico para comparar: a comparação com ${esc(p.comparar)} aparece quando houver vendas nesse período anterior.</p>`}`;

    // 2. Faixa de atenção: só aparece se houver algo fora do normal
    const MOTIVO = {
      quebra: (m) => m.valorCentavos < 0 ? `💸 Faltou ${reais(Math.abs(m.valorCentavos))} na gaveta` : `💰 Sobrou ${reais(m.valorCentavos)} na gaveta`,
      consumo: (m) => `🍔 Consumo interno alto (${reais(m.valorCentavos)})`,
      acerto: () => '🛵 Motoboy ficou sem acerto',
      passagem: (m) => {
        const dif = n(m.informadoCentavos) - n(m.esperadoCentavos);
        return `💵 ${m.origem === 'padrao' ? `Abertura de caixa: fundo padrão ${reais(m.esperadoCentavos)}` : `Passagem de caixa: deixaram ${reais(m.esperadoCentavos)}`}, abriu com ${reais(m.informadoCentavos)} (${dif < 0 ? `faltou ${reais(-dif)}` : `sobrou ${reais(dif)}`})${m.motivo ? ` · motivo: ${esc(m.motivo)}` : ''}`;
      },
      longe: (m) => `📍 ${n(m.qtd)} entrega${n(m.qtd) === 1 ? '' : 's'} concluída${n(m.qtd) === 1 ? '' : 's'} longe do endereço`
    };
    const detalhesLonge = (x) => x.motivos.filter(m => m.tipo === 'longe').flatMap(m => m.itens || []).map(it =>
      `<small class="in-longe">#${esc(it.numero)} · ${esc(String(it.motoboy || '').split(/\s+/)[0])}${it.metros != null ? ` · a ${n(it.metros) >= 1000 ? `${(n(it.metros) / 1000).toFixed(1).replace('.', ',')} km` : `${n(it.metros)} m`}` : ''} · “${esc(it.motivo)}”</small>`).join('');
    const extraCancel = n(a.cancelados) ? `<div class="in-atencao-item in-atencao-info"><span><b>✖ ${n(a.cancelados)} pedido${n(a.cancelados) === 1 ? '' : 's'} cancelado${n(a.cancelados) === 1 ? '' : 's'} ${esc(quandoTxt)}</b><small>Confira os motivos no Relatório de vendas ou na Auditoria do caixa.</small></span></div>` : '';
    // Caixa que ficou aberto mais de um dia: as vendas de todos esses dias entram no dia em que ele foi ABERTO
    const dataCurta = (ms) => new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    const longos = (d.turnos || []).filter(t => n(t.abertoEmMs) && n(t.fechadoEmMs) && dataCurta(t.abertoEmMs) !== dataCurta(t.fechadoEmMs));
    const extraLongo = longos.length ? `<div class="in-atencao-item in-atencao-info"><span><b>🕒 ${longos.length === 1 ? '1 caixa ficou aberto' : `${longos.length} caixas ficaram abertos`} mais de um dia</b>${longos.slice(0, 5).map(t => `<small>${esc(t.terminalId || 'Caixa da loja')}${t.numeroTurno ? ` · turno ${String(t.numeroTurno).padStart(2, '0')}` : ''}: aberto ${dataCurta(t.abertoEmMs)}, fechado ${dataCurta(t.fechadoEmMs)} · ${reais(t.faturamentoCentavos)}</small>`).join('')}<small>As vendas contam no dia em que cada pedido foi <b>concluído</b> (igual ao painel); o fechamento inteiro aparece aqui no dia em que o caixa fechou. Para a gaveta ficar certa por dia, feche o caixa no fim de cada dia.</small></span></div>` : '';
    if (extraCancel || extraLongo) {
      const box = $('[data-atencao] .in-atencao');
      if (box) box.insertAdjacentHTML('beforeend', `${extraCancel}${extraLongo}`);
      else $('[data-atencao]').innerHTML = `<div class="in-atencao" role="alert"><strong>⚠️ Precisa da sua atenção</strong>${extraCancel}${extraLongo}</div>`;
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
    if ((d.caixasAbertos || []).length) {
      const somaConta = (k) => (d.caixasAbertos || []).reduce((x, t) => x + n(t.contaSaldo && t.contaSaldo[k]), 0);
      const entradasTxt = (() => { const m = new Map(); for (const t of d.caixasAbertos || []) for (const [r, v] of linhasEntradas(t.contaSaldo)) m.set(r, (m.get(r) || 0) + v);
        return [...m.entries()].map(([r, v]) => ` + ${r.charAt(0).toLowerCase() + r.slice(1)} ${reais(v)}`).join(''); })();
      const contaTxt = (d.caixasAbertos || []).some(t => t.contaSaldo)
        ? ` Conta: fundo ${reais(somaConta('fundoCentavos'))} + dinheiro das vendas do turno ${reais(somaConta('dinheiroVendasCentavos'))}${entradasTxt} − despesas ${reais(somaConta('despesasCentavos'))} − sangrias ${reais(somaConta('sangriasCentavos'))} − troco/acerto que saiu ${reais(somaConta('trocoAcertoCentavos'))}${somaConta('transferenciasSaidaCentavos') ? ` − foi para outro caixa ${reais(somaConta('transferenciasSaidaCentavos'))}` : ''}${somaConta('equipeCentavos') ? ` − equipe ${reais(somaConta('equipeCentavos'))}` : ''} = ${reais(a.saldoGavetaCentavos)}.`
        : '';
      const contaAbertaHtml = (d.caixasAbertos || []).filter(t => t.contaSaldo && Array.isArray(t.contaSaldo.linhas) && t.contaSaldo.linhas.length)
        .map(t => `<div class="in-conta-gaveta"><small>${esc(t.terminalId || 'Caixa da loja')} — toque numa linha para ver os lançamentos</small>${htmlContaGaveta(t.contaSaldo, false)}</div>`).join('');
      cards.push(card('💵', 'verde', 'SALDO EM CAIXA (GAVETA AGORA)', reais(a.saldoGavetaCentavos),
        '', `Dinheiro esperado na gaveta agora, igual na Central do caixa: ${(d.caixasAbertos || []).map(t => `${esc(t.terminalId || 'Caixa da loja')} ${reais(t.saldoGavetaCentavos)}`).join(' · ')}.${contaTxt}`, contaAbertaHtml));
    }
    if (dono) {
      const saldo = n(a.saldo);
      const pc = a.saldoParcelas || {};
      // Não é lucro: ainda falta descontar o custo dos produtos (não tirar esse valor como se fosse lucro).
      // Só existe com caixa fechado no período: sem fechamento é "—" explicado, nunca R$ 0,00 mudo (v297).
      cards.push(n(a.saldoTurnos)
        ? card('📒', saldo >= 0 ? 'azul' : 'vermelho', 'SALDO OPERACIONAL (CAIXAS FECHADOS NO PERÍODO)', reais(saldo),
          saldo < 0 ? chip('ruim', 'Ficou negativo') : '',
          `Conta: vendas dos caixas fechados ${reais(pc.faturamentoCentavos)} − corridas ${reais(pc.corridasCentavos)} − diárias/bônus ${reais(pc.diariasBonusCentavos)} − despesas ${reais(pc.despesasCentavos)} − taxas ${reais(pc.taxasCentavos)}. Ainda sem o custo dos produtos, então não é o lucro.${n(a.saldoTurnos) < turnos ? ` Calculado em ${n(a.saldoTurnos)} de ${turnos} caixas fechados.` : ''}`,
          engrenagem('taxa', `Taxas ${String(taxaPct).replace('.', ',')}%`))
        : card('📒', 'cinza', 'SALDO OPERACIONAL', '—', '',
          `Aparece quando um caixa fechar ${esc(quandoTxt)}: é vendas − corridas − diárias/bônus − despesas − taxas dos caixas fechados. Não é zero — é falta de fechamento para apurar.`,
          engrenagem('taxa', `Taxas ${String(taxaPct).replace('.', ',')}%`)));
    }
    const varTicket = confiavel && n(b.ticket) && n(b.faturamento) ? Math.round(((n(a.ticket) - n(b.ticket)) / n(b.ticket)) * 100) : null;
    cards.push(card('🎟️', 'azul', 'VALOR MÉDIO POR PEDIDO', reais(a.ticket),
      varTicket === null || varTicket === 0 ? '' : chip(varTicket > 0 ? 'ok' : 'alerta', `${varTicket > 0 ? '▲ +' : '▼ '}${varTicket}% vs. ${esc(p.comparar)}`),
      n(a.pedidos) ? 'Quanto cada cliente gasta, em média, em um pedido.' : `Sem pedido concluído ${esc(quandoTxt)} para calcular a média.`));
    const tempo = a.tempoMedioMin;
    if (tempo != null) {
      const pctMeta = Math.min(100, Math.round((tempo / (meta * 1.5)) * 100));
      const marca = Math.round((meta / (meta * 1.5)) * 100);
      cards.push(card('⏱️', tempo <= meta ? 'verde' : 'laranja', 'TEMPO DE ENTREGA', `${tempo} min`,
        tempo <= meta ? chip('ok', '✔ Dentro da meta') : chip('alerta', `${tempo - meta} min acima da meta`),
        `Do pedido até o cliente receber. Sua meta é ${meta} min.`,
        `<div class="in-meta" aria-hidden="true"><i style="width:${pctMeta}%"></i><b style="left:${marca}%"></b></div>${engrenagem('meta', `Meta ${meta} min`)}`));
    } else {
      cards.push(card('⏱️', 'cinza', 'TEMPO DE ENTREGA', '—', '', n(a.entregas) ? `Houve ${n(a.entregas)} entrega(s) ${esc(quandoTxt)}, mas sem horário de pedido/entrega gravado para calcular a média. Sua meta é ${meta} min.` : `Aparece quando houver entregas concluídas ${esc(quandoTxt)}. Sua meta é ${meta} min.`, engrenagem('meta', `Meta ${meta} min`)));
    }
    const bateu = turnos - n(a.quebras);
    cards.push(turnos
      ? card('🧮', n(a.quebras) ? 'vermelho' : 'verde', 'DINHEIRO DA GAVETA (FECHADOS NO PERÍODO)', `${bateu} de ${turnos}`,
        n(a.quebras) ? chip('ruim', n(a.diferenca) < 0 ? `Faltou ${reais(Math.abs(n(a.diferenca)))} no total` : `Diferença de ${reais(n(a.diferenca))}`) : chip('ok', '✔ Caixa batido'),
        'Caixas fechados no período em que o dinheiro contado bateu com o que o sistema esperava.')
      : card('🧮', 'cinza', 'DINHEIRO DA GAVETA', '—', '',
        `Nenhum caixa fechou ${esc(quandoTxt)} para conferir a gaveta. O saldo esperado agora está no cartão de saldo em caixa.`));
    $('[data-kpis]').innerHTML = cards.join('');

    // 4. Mais vendidos
    const MEDALHA = ['🥇', '🥈', '🥉'];
    const temValor = (a.topProdutos || []).some(x => n(x.valorCentavos));
    let topTodos = false;
    const desenharTop = (modo) => {
      const porValor = modo === 'valor' && temValor;
      const ordenados = [...(a.topProdutos || [])].sort((x, y) => porValor ? n(y.valorCentavos) - n(x.valorCentavos) : n(y.qtd) - n(x.qtd));
      const top = ordenados.slice(0, topTodos ? 12 : 5);
      const chave = (x) => (porValor ? n(x.valorCentavos) : n(x.qtd));
      const max = top.length ? chave(top[0]) || 1 : 1;
      $('[data-top]').innerHTML = `
        <div class="in-titulo-linha"><h4 class="in-titulo">🏆 Mais vendidos ${esc(quandoTxt)}</h4>
          ${temValor ? `<div class="in-seg in-seg-p" role="tablist"><button type="button" class="${porValor ? 'ativo' : ''}" data-top="valor">Por valor (R$)</button><button type="button" class="${porValor ? '' : 'ativo'}" data-top="qtd">Por quantidade</button></div>` : ''}</div>
        <ol class="in-ranking">${top.map((x, i) => `
          <li><span class="in-pos">${MEDALHA[i] || `${i + 1}º`}</span>
            <span class="in-rk-nome">${esc(x.nome)}<span class="in-rk-barra"><i style="width:${Math.max(4, Math.round((chave(x) / max) * 100))}%"></i></span></span>
            ${porValor ? `<b>${reais(x.valorCentavos)}<small>${n(x.qtd)} un.</small></b>` : `<b>${n(x.qtd)} un.<small>${n(x.valorCentavos) ? reais(x.valorCentavos) : 'vendido' + (n(x.qtd) === 1 ? '' : 's')}</small></b>`}</li>`).join('')}</ol>`;
      if (ordenados.length > 5) $('[data-top]').insertAdjacentHTML('beforeend', `<button type="button" class="in-ver-mais" data-top-mais>${topTodos ? 'Mostrar menos' : `Ver todos (${Math.min(12, ordenados.length)})`}</button>`);
      overlay.querySelectorAll('[data-top]').forEach(bt => bt.onclick = () => desenharTop(bt.dataset.top));
      const mais = $('[data-top-mais]'); if (mais) mais.onclick = () => { topTodos = !topTodos; desenharTop(modo); };
    };
    if ((a.topProdutos || []).length) desenharTop('valor');

    // 5. Caixas fechados do período (toque para ver o fechamento completo)
    const lista = d.turnos || [];
    $('[data-turnos-bloco]').innerHTML = `
      <h4 class="in-titulo">🔒 Caixas fechados ${esc(quandoTxt)}</h4>
      ${lista.length ? '' : `<p class="in-nota">Nenhum caixa fechou ${esc(quandoTxt)} ainda. As vendas acima já contam mesmo assim, igual ao painel.</p>`}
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
      <small class="gc-dica">Terminal ${esc(s.terminalId || 'Painel')} · Abriu: ${esc(String(s.abriu || '—').split(/\s+/)[0])} · Fechou: ${esc(String(s.fechadoPorNome || s.fechou || '—').split(/\s+/)[0])}${s.pinCaixa === 'operador' ? ' (confirmou com o PIN)' : ''}${s.diferencaAutorizadaPor === 'pin' ? ' · 🔐 diferença com PIN do supervisor' : ''} · ${quando(s.abertoEmMs)} → ${quando(s.fechadoEmMs)}</small>
      <section class="fc-card" style="margin-top:10px;">
        <h4>Gaveta</h4>
        ${linha('Contado', reais(s.contadoCentavos))}${linha('Esperado', reais(s.esperadoCentavos))}${linha('Fundo mantido', reais(s.fundoMantidoCentavos))}
        ${linha('Retirado (malote)', reais(s.retiradaCentavos), 'fc-total')}
        ${s.justificativa ? `<p class="gc-dica">Justificativa: ${esc(s.justificativa)}</p>` : ''}
      </section>
      <section class="fc-card">
        <h4>Recebimentos</h4>
        ${linha('Faturamento (concluídos, número oficial do servidor)', reais(s.faturamentoCentavos), 'fc-total')}
        ${s.emAndamentoForaQtd ? linha(`Em andamento fora deste fechamento (${s.emAndamentoForaQtd} pedido(s), passou para o próximo turno)`, reais(s.emAndamentoForaCentavos)) : ''}
        ${linha('Pix online', reais(c.online && c.online.pix))}${linha('Cartão online', reais(c.online && c.online.cartao))}
        ${linha('Dinheiro', reais(c.presencial && c.presencial.dinheiro))}${linha('Cartão maquininha', reais(c.presencial && c.presencial.cartao))}${linha('Pix balcão', reais(c.presencial && c.presencial.pix))}
        ${Object.entries(c.apps || {}).map(([app, v]) => linha(`📱 ${esc(app)} (app de entrega)`, reais(v))).join('')}
        ${linha('Consumo interno', reais(s.consumoInternoCentavos), s.consumoInternoCentavos ? 'fc-consumo' : '')}
      </section>
      ${s.conferenciaServidor && !s.conferenciaServidor.erro ? (() => {
        const cs = s.conferenciaServidor;
        const NOMES = { faturamento: 'Faturamento', dinheiroEsperado: 'Dinheiro esperado', dinheiro: 'Dinheiro', cartao: 'Cartão maquininha', pix: 'Pix balcão', online: 'Online' };
        const avisos = Array.isArray(cs.avisos) ? cs.avisos : [];
        return `<section class="fc-card"><h4>${cs.divergente ? '⚠️ ' : '✓ '}Conferência do servidor</h4>
        ${cs.divergente ? (cs.diferencas || []).map(x => x.campo === 'precoAbaixoSemPin'
          ? linha(`Vendas abaixo do cardápio sem PIN do supervisor`, `${Number(x.servidor) || 0} (${(x.pedidos || []).map(esc).join(', ')})`, 'fc-consumo')
          : x.campo === 'contagemMudou'
          ? linha(x.primeiraCentavos == null ? 'Contagem da gaveta não registrada antes de mostrar o esperado' : `Fechou com valor diferente da 1ª contagem (${Number(x.contagens) || 1} contagem(ns))`,
            x.primeiraCentavos == null ? `fechou com ${reais(x.finalCentavos)}` : `1ª ${reais(x.primeiraCentavos)} · final ${reais(x.finalCentavos)}`, 'fc-consumo')
          : linha(`${esc(NOMES[x.campo] || x.campo)}: app ${reais(x.appCentavos)}`, `servidor ${reais(x.servidorCentavos)}`, 'fc-consumo')).join('') : '<p class="gc-dica">A conta refeita com os pedidos gravados bateu com a do fechamento.</p>'}
        ${cs.descontosCentavos ? linha('Descontos dados no turno', reais(cs.descontosCentavos)) : ''}
        ${cs.estornosDeOutroCaixaCentavos ? linha('Estornos de vendas de caixas já fechados', reais(cs.estornosDeOutroCaixaCentavos)) : ''}
        ${avisos.map(a => a.tipo === 'preco' ? linha(`Pedido ${esc(a.pedido)}: ${esc(a.item)} abaixo do cardápio${a.autorizado ? ' (com PIN)' : a.autorizado === false ? ' (sem PIN)' : ''}`, `${reais(a.cobradoCentavos)} (cardápio ${reais(a.cardapioCentavos)})`, 'fc-consumo')
          : linha(`Pedido ${esc(a.pedido)}: itens somam ${reais(a.itensCentavos)}`, `subtotal ${reais(a.subtotalCentavos)}`, 'fc-consumo')).join('')}</section>`;
      })() : ''}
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
        ${(s.baixasLonge || []).length ? `<ul class="fc-lista fc-ocorr">${s.baixasLonge.map(b => `<li>📍 Pedido #${esc(b.numero)} entregue${b.metros != null ? ` a ${Number(b.metros) || 0} m` : ''} do endereço · ${esc(String(b.motoboy || '').split(/\s+/)[0])}: “${esc(b.motivo)}”</li>`).join('')}</ul>` : ''}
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
  const pro = (nome) => opcoes.semPro ? `${esc(nome)} <em class="cfg2-pro" title="Do plano Pro">PRO</em>` : esc(nome);
  // Opções em 3 grupos (mesmas de antes); abrir/fechar o caixa fica no cartão do topo
  const grupos = [
    { titulo: 'Dia a dia', cor: 'laranja', itens: [
      ...(opcoes.caixaAberto && opcoes.despesa ? [{ icone: '💸', nome: esc('Despesa, sangria ou suprimento'), dica: 'Lançar uma saída ou entrada de dinheiro', abrir: opcoes.despesa }] : []),
      ...(opcoes.caixaAberto && opcoes.troco ? [{ icone: '💵', nome: esc('Troco ao motoboy'), dica: 'Dinheiro da gaveta que o motoboy leva para o troco', abrir: opcoes.troco }] : []),
      ...(opcoes.acertos ? [{ icone: '🛵', nome: pro('Acerto dos motoboys'), dica: 'Receber o dinheiro e o troco que estão com o motoboy', abrir: opcoes.acertos }] : []),
      ...(opcoes.equipe ? [{ icone: '💰', nome: pro('Equipe: a pagar'), dica: ehVarejo(AppState.lojaDados) ? 'Ganho dos motoboys e valores da equipe guardados até o dia de pagar' : '10% dos garçons e ganho dos motoboys guardados até o dia de pagar', abrir: opcoes.equipe }] : []),
      ...(opcoes.aDevolver ? [{ icone: '↩️', nome: esc('A devolver ao cliente'), dica: 'Pix/cartão cancelado, frete e diferenças: saldo até zerar, mesmo vazio fica aqui', abrir: opcoes.aDevolver }] : [])
    ] },
    { titulo: 'Acompanhar', cor: 'azul', itens: [
      { icone: '📺', nome: esc('Caixa ao vivo'), dica: 'Cada caixa aberto agora, com o botão para fechar', abrir: () => opcoes.painelCaixas('aovivo') },
      { icone: '📊', nome: esc('Histórico e consolidado do dia'), dica: 'Caixas do dia, quebra/sobra, retirado, reabrir e CSV', abrir: () => opcoes.painelCaixas('geral') }
    ] },
    { titulo: 'Para o contador', cor: 'roxo', itens: dono ? [
      { icone: '📜', nome: pro('Auditoria'), dica: 'Quem fez o quê: descontos, estornos, correções de pagamento', abrir: () => opcoes.painelCaixas('auditoria') },
      { icone: '📥', nome: esc('Planilhas do mês (CSV)'), dica: 'Vendas e registros para o contador', abrir: () => opcoes.painelCaixas('csv') }
    ] : [] }
  ].filter(g => g.itens.length);
  const lista = grupos.flatMap(g => g.itens);
  // Cartão do topo: situação do caixa com o botão principal
  const t = opcoes.turno || {};
  const desde = opcoes.caixaAberto && t.abertoEm && t.abertoEm.toDate ? (() => { const d = t.abertoEm.toDate(); const hoje = new Date(); const mesmaData = d.toDateString() === hoje.toDateString(); return `turno aberto ${mesmaData ? 'hoje' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`; })() : '';
  const linha2 = [desde, t.terminalId ? esc(t.terminalId) : ''].filter(Boolean).join(' · ');
  let oculto = false;
  try { oculto = localStorage.getItem('dp_ocultar_vendido') === '1'; } catch (_) {}
  const conta = t.contaSaldo || null;
  const celula = (rotulo, valor) => `<div><span>${rotulo}</span><b>${valor}</b></div>`;
  const linhaConta = (rotulo, valor, sinal) => celula(rotulo, oculto ? 'R$ ••••' : `${sinal} ${formatarCentavos(Math.abs(valor || 0))}`);
  // v304: com linhas do servidor, cada parcela abre os lançamentos que somam; sem elas, conta antiga
  const contaHtml = conta && Array.isArray(conta.linhas) && conta.linhas.length
    ? conta.linhas.map(l => htmlLinhaConta(l, oculto))
    : conta ? [
      linhaConta('Fundo de troco', conta.fundoCentavos, '+'),
      ...(conta.sobraCentavos ? [linhaConta('Sobra que ficou na gaveta', conta.sobraCentavos, '+')] : []),
      linhaConta('Dinheiro das vendas do turno', conta.dinheiroVendasCentavos, '+'),
      ...linhasEntradas(conta).map(([r, v]) => linhaConta(r, v, '+')),
      linhaConta('Despesas da gaveta', conta.despesasCentavos, '−'),
      linhaConta('Sangrias', conta.sangriasCentavos, '−'),
      linhaConta('Troco/acerto que saiu', conta.trocoAcertoCentavos, '−'),
      ...(conta.transferenciasSaidaCentavos ? [linhaConta('Foi para outro caixa', conta.transferenciasSaidaCentavos, '−')] : []),
      ...(conta.equipeCentavos ? [linhaConta('Pagamento da equipe', conta.equipeCentavos, '−')] : [])
    ] : [celula('Fundo de troco', formatarCentavos(t.fundoTrocoCentavos || 0))];
  const numeros = opcoes.caixaAberto ? [
    ...(t.saldoGavetaCentavos != null ? [celula('Saldo em caixa (gaveta agora)', oculto ? 'R$ ••••' : formatarCentavos(t.saldoGavetaCentavos))] : []),
    ...contaHtml,
    ...(t.vendidoDiaCentavos != null ? [celula(`Vendido no dia da loja (vira às 5h, igual ao painel)${t.pedidosDia != null ? ` · ${t.pedidosDia} pedido(s)` : ''}`, oculto ? 'R$ ••••' : formatarCentavos(t.vendidoDiaCentavos))] : []),
    ...(t.vendidoCentavos != null ? [celula(t.vendidoSoHoje ? 'Vendido hoje neste turno (concluídos)' : `Vendido no turno inteiro (concluídos${desde ? `, ${desde.replace('turno aberto ', 'desde ')}` : ''})${t.pedidos != null ? ` · ${t.pedidos} pedido(s)` : ''}`, oculto ? 'R$ ••••' : formatarCentavos(t.vendidoCentavos))] : []),
    ...(t.emAndamento ? [celula('Em andamento (não somado)', `${t.emAndamento} · ${oculto ? 'R$ ••••' : formatarCentavos(t.emAndamentoCentavos || 0)}`)] : [])
  ] : [];
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia';
  overlay.innerHTML = `
    <div class="card gc-form cfg-janela cfg2-menu cx2-janela">
      ${cabecalhoCfg('💰', 'Caixa', 'Abrir, fechar e acompanhar o dinheiro')}
      <div class="cfg-rolagem cfg2-rolagem">
        <div class="cx2-status ${opcoes.caixaAberto ? 'cx2-aberto' : 'cx2-fechado'}">
          <div class="cx2-l1">${opcoes.caixaAberto ? '<span class="cx2-ponto"></span>Caixa aberto' : '⚪ Caixa fechado'}${linha2 ? ` <small>${linha2}</small>` : ''}</div>
          ${opcoes.caixaAberto ? '' : '<div class="cx2-l2">Abra para começar o turno e receber no caixa</div>'}
          ${numeros.length ? `<div class="cx2-nums cx2-n${numeros.length}">${numeros.join('')}</div>` : ''}
          ${opcoes.abrirFecharCaixa ? `<button type="button" class="cx2-bt" data-caixa>${opcoes.caixaAberto ? '🔒 Fechar o caixa agora' : '🔓 Abrir o caixa'}</button>` : ''}
        </div>
        <div class="cfg2-grupos">
          ${grupos.map(g => `<section class="cfg2-grupo cfg2-cor-${g.cor}">
            <h4 class="cfg2-gt">${g.titulo}</h4>
            <div class="cfg2-lista">
              ${g.itens.map(it => `<button type="button" class="cfg-item cfg2-item" data-i="${lista.indexOf(it)}"><span class="cfg2-q" aria-hidden="true">${it.icone}</span><span class="cfg2-t"><strong>${it.nome}</strong><small>${esc(it.dica)}</small></span><span class="cfg2-chev" aria-hidden="true">›</span></button>`).join('')}
            </div>
          </section>`).join('')}
        </div>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const fechar = () => overlay.remove();
  overlay.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = fechar; });
  overlay.onclick = (e) => { if (e.target === overlay) fechar(); };
  const btCaixa = overlay.querySelector('[data-caixa]');
  if (btCaixa) btCaixa.onclick = () => { fechar(); opcoes.abrirFecharCaixa(); };
  overlay.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { fechar(); lista[b.dataset.i].abrir(); });
}

