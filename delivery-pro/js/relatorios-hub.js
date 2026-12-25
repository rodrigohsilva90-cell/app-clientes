// 📊 Relatórios num lugar só: 💰 Dinheiro (dia · mês · ano), 🛍 Vendas, 🔒 Caixas, 👥 Equipe, 📜 Auditoria e ➕ Mais.
// O Dinheiro vem dos fechamentos selados (servidor /api/pdv, acao 'dinheiro'): poucas leituras, até no ano inteiro.
import { auth, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { apiCaixa } from './turno.js';
import { cabecalhoCfg } from './ui.js';
import { exigirPro, lojaTemPro } from './assinatura.js';

const reais = (c) => formatarCentavos(Number(c) || 0);
const n = (v) => Number(v) || 0;
const dd = (x) => String(x).padStart(2, '0');
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
// Valor curto para caber no quadradinho do calendário (1,9 mil · 850)
const curto = (c) => { const v = n(c) / 100; if (!v) return ''; if (v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 0 : 1).replace('.', ',')} mil`; return String(Math.round(v)); };
const milhar = (c) => Math.round(n(c) / 100).toLocaleString('pt-BR');

// aba: 'dinheiro' | 'vendas' | 'caixas' | 'equipe' | 'auditoria' | 'mais'
// opcoes: { dono, mais: [{ icone, nome, dica, abrir }] }
export function abrirRelatoriosHub(abaInicial = 'dinheiro', opcoes = {}) {
  const dono = 'dono' in opcoes ? Boolean(opcoes.dono) : AppState.papelLoja === 'dono';
  const pro = lojaTemPro();
  const ABAS = [
    ['dinheiro', '💰 Dinheiro', true, true],
    ['vendas', '🛍 Vendas', dono, true],
    ['caixas', '🔒 Caixas', true, false],
    ['equipe', '👥 Equipe', dono, true],
    ['auditoria', '📜 Auditoria', dono, true],
    ['excecoes', '⚠️ Exceções', dono, true],
    ['contas', '🧾 Contas e fluxo', dono, true],
    ['mais', '➕ Mais', (opcoes.mais || []).length > 0, false]
  ].filter(a => a[2]);
  if (!ABAS.some(a => a[0] === abaInicial)) abaInicial = 'dinheiro';
  const ov = document.createElement('div');
  ov.className = 'gc-overlay dp-tela-cheia';
  ov.innerHTML = `
    <div class="card gc-form cfg-janela pa-janela rh-janela" role="dialog" aria-modal="true" aria-label="Relatórios">
      ${cabecalhoCfg('📊', 'Relatórios', 'Dinheiro, vendas, caixas, equipe e auditoria num lugar só')}
      <div class="rh-abas" role="tablist">
        ${ABAS.map(([id, nome, , ehPro]) => `<button type="button" role="tab" class="rh-aba" data-aba="${id}">${nome}${ehPro && !pro ? ' <em class="cfg2-pro">PRO</em>' : ''}</button>`).join('')}
      </div>
      <div class="pa-rolagem rh-corpo" data-corpo></div>
    </div>`;
  document.body.appendChild(ov);
  const corpo = ov.querySelector('[data-corpo]');
  const fechar = () => { document.removeEventListener('keydown', teclas, true); ov.remove(); };
  const teclas = (e) => { if (e.key === 'Escape' && ov.isConnected && ov === [...document.querySelectorAll('.gc-overlay')].pop()) { e.preventDefault(); fechar(); } };
  document.addEventListener('keydown', teclas, true);
  ov.querySelector('[data-fechar]').onclick = fechar;

  const NOME_PRO = { dinheiro: 'O relatório do dinheiro', vendas: 'O relatório de vendas', equipe: 'O relatório da equipe', auditoria: 'A auditoria', excecoes: 'O relatório de exceções', contas: 'As contas a pagar' };
  async function abrir(aba) {
    const def = ABAS.find(a => a[0] === aba);
    if (def && def[3] && !exigirPro(NOME_PRO[aba])) return;
    ov.querySelectorAll('[data-aba]').forEach(b => { const on = b.dataset.aba === aba; b.classList.toggle('ativo', on); b.setAttribute('aria-selected', String(on)); });
    const atual = ov.querySelector(`[data-aba="${aba}"]`);
    if (atual && atual.scrollIntoView) atual.scrollIntoView({ block: 'nearest', inline: 'center' });
    corpo.innerHTML = '<p class="gc-dica">Carregando...</p>';
    corpo.scrollTop = 0;
    try {
      if (aba === 'dinheiro') return abaDinheiro(corpo);
      if (aba === 'vendas') return (await import('./relatorios.js')).montarRelatorioVendas(corpo);
      if (aba === 'caixas') return (await import('./pdv-admin.js')).fechamentoGeral(corpo);
      if (aba === 'auditoria') return (await import('./pdv-admin.js')).auditoria(corpo);
      if (aba === 'contas') { const sub = opcoes.subContas; opcoes.subContas = null; return (await import('./contas-pagar.js')).montarContasEFluxo(corpo, { inicio: sub }); }
      if (aba === 'excecoes') return (await import('./pdv-admin.js')).excecoes(corpo);
      if (aba === 'equipe') return abaEquipe(corpo, fechar);
      if (aba === 'mais') return abaMais(corpo, opcoes.mais || [], fechar);
    } catch (err) { console.error(err); corpo.innerHTML = '<p class="gc-dica">Não foi possível abrir agora. Confira a internet.</p>'; }
  }
  ov.querySelectorAll('[data-aba]').forEach(b => b.onclick = () => abrir(b.dataset.aba));
  // Sem Pro: abre numa aba liberada
  const inicial = ABAS.find(a => a[0] === abaInicial);
  abrir(inicial && inicial[3] && !pro ? (ABAS.find(a => !a[3]) || ABAS[0])[0] : abaInicial);
}

// ===================== 💰 Dinheiro: dia · mês · ano =====================
function abaDinheiro(box) {
  const h = new Date();
  const st = { modo: 'mes', ano: h.getFullYear(), mes: h.getMonth() + 1, dia: null };
  const cache = new Map();
  const buscar = async (ano, mes, dia) => {
    const k = `${ano}-${mes ?? ''}-${dia ?? ''}`;
    if (!cache.has(k)) cache.set(k, apiCaixa({ acao: 'dinheiro', ano, ...(mes ? { mes } : {}), ...(dia ? { dia } : {}) }).catch(e => { cache.delete(k); throw e; }));
    return cache.get(k);
  };
  box.innerHTML = `
    <div class="rh-seg" role="tablist" aria-label="Período">
      <button type="button" data-modo="dia">Dia</button><button type="button" data-modo="mes">Mês</button><button type="button" data-modo="ano">Ano</button>
    </div>
    <div class="rh-nav"><button type="button" class="rh-seta" data-ant aria-label="Anterior">‹</button><strong data-titulo></strong><button type="button" class="rh-seta" data-prox aria-label="Próximo">›</button></div>
    <div data-dvista></div>`;
  const vista = box.querySelector('[data-dvista]');
  const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`; };
  const passo = (k) => {
    if (st.modo === 'ano') st.ano += k;
    else if (st.modo === 'mes') { st.mes += k; if (st.mes < 1) { st.mes = 12; st.ano--; } if (st.mes > 12) { st.mes = 1; st.ano++; } }
    else { const d = new Date(st.dia + 'T12:00:00'); d.setDate(d.getDate() + k); st.dia = `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`; st.ano = d.getFullYear(); st.mes = d.getMonth() + 1; }
    desenhar();
  };
  box.querySelector('[data-ant]').onclick = () => passo(-1);
  box.querySelector('[data-prox]').onclick = () => passo(1);
  box.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => {
    st.modo = b.dataset.modo;
    if (st.modo === 'dia' && !st.dia) { const hj = hojeIso(); st.dia = hj.startsWith(`${st.ano}-${dd(st.mes)}`) ? hj : `${st.ano}-${dd(st.mes)}-01`; }
    desenhar();
  });

  async function desenhar() {
    box.querySelectorAll('[data-modo]').forEach(b => b.classList.toggle('ativo', b.dataset.modo === st.modo));
    const agora = new Date();
    const futuro = st.modo === 'ano' ? st.ano >= agora.getFullYear()
      : st.modo === 'mes' ? (st.ano > agora.getFullYear() || (st.ano === agora.getFullYear() && st.mes >= agora.getMonth() + 1))
        : st.dia >= hojeIso();
    box.querySelector('[data-prox]').disabled = futuro;
    box.querySelector('[data-titulo]').textContent = st.modo === 'ano' ? String(st.ano)
      : st.modo === 'mes' ? `${MESES[st.mes - 1][0].toUpperCase()}${MESES[st.mes - 1].slice(1)} de ${st.ano}`
        : (() => { const d = new Date(st.dia + 'T12:00:00'); return `${SEMANA[d.getDay()]} ${d.toLocaleDateString('pt-BR')}`; })();
    vista.innerHTML = '<p class="gc-dica">Carregando...</p>';
    const chave = JSON.stringify(st);
    try {
      if (st.modo === 'ano') { const d = await buscar(st.ano); if (chave === JSON.stringify(st)) vistaAno(d); }
      else if (st.modo === 'mes') { const d = await buscar(st.ano, st.mes); if (chave === JSON.stringify(st)) vistaMes(d); }
      else { const d = await buscar(st.ano, st.mes, st.dia); if (chave === JSON.stringify(st)) vista.innerHTML = detalheDia(d, st.dia, true); ligarCaixas(vista); }
    } catch (err) { vista.innerHTML = `<div class="in-vazio-grande"><span>📡</span><strong>Não deu para carregar agora</strong><p>${esc(err.message)}</p></div>`; }
  }

  const mix = (t) => {
    const itens = [['💠 Pix', t.pix], ['💳 Cartão', t.cartao], ['💵 Dinheiro', t.dinheiro], ...(n(t.apps) ? [['📱 Apps', t.apps]] : []), ...(n(t.outros) ? [['Outros', t.outros]] : [])];
    return `<div class="rh-mix">${itens.map(([a, v]) => `<div><small>${a}</small><b>${reais(v)}</b></div>`).join('')}</div>`;
  };
  const vazioMsg = (txt) => `<div class="in-vazio-grande"><span>📭</span><strong>${txt}</strong><p>Os valores aparecem aqui quando um caixa é fechado (💰 Caixa → Fechar o caixa).</p></div>`;

  function vistaMes(d) {
    const t = d.total || {};
    const a = d.anterior;
    let comp = '';
    if (a && n(a.total) && n(t.total)) {
      const pc = Math.round(((n(t.total) - n(a.total)) / n(a.total)) * 100);
      const mAnt = MESES[(st.mes + 10) % 12];
      comp = `<em>${pc === 0 ? '=' : pc > 0 ? '▲' : '▼'} ${Math.abs(pc)}% ${pc >= 0 ? 'a mais' : 'a menos'} que ${mAnt} no mesmo período</em>`;
    }
    const grupos = d.grupos || {};
    const dias = new Date(st.ano, st.mes, 0).getDate();
    const max = Math.max(1, ...Object.values(grupos).map(g => n(g.total)));
    const primeiro = new Date(st.ano, st.mes - 1, 1).getDay();
    const hoje = d.hoje || hojeIso();
    const pref = `${st.ano}-${dd(st.mes)}`;
    let cal = SEMANA.map(s => `<i>${s[0].toUpperCase()}</i>`).join('') + '<span class="rh-x"></span>'.repeat(primeiro);
    for (let i = 1; i <= dias; i++) {
      const k = `${pref}-${dd(i)}`;
      const g = grupos[k];
      const nivel = g && n(g.total) ? (n(g.total) / max > 0.75 ? 3 : n(g.total) / max > 0.4 ? 2 : 1) : 0;
      const fut = k > hoje;
      cal += `<button type="button" class="rh-d ${nivel ? `v${nivel}` : ''} ${k === hoje ? 'hj' : ''}" data-dia="${k}" ${fut ? 'disabled' : ''} aria-label="${i} de ${MESES[st.mes - 1]}: ${g ? reais(g.total) : 'sem vendas'}"><b>${i}</b><span>${g ? curto(g.total) : fut ? '' : '—'}</span></button>`;
    }
    const comDados = Object.keys(grupos).sort();
    const atrasado = d.maisAntigoMs && comDados.length && new Date(d.maisAntigoMs) > new Date(st.ano, st.mes - 1, 2);
    vista.innerHTML = `
      <div class="rh-hero"><small>Recebido no mês${pref === hoje.slice(0, 7) ? ' (até hoje)' : ''}</small><strong>${reais(t.total)}</strong>${comp}
        <span class="rh-hero-l">${n(t.pedidos)} pedido${n(t.pedidos) === 1 ? '' : 's'} · ${n(t.caixas)} caixa${n(t.caixas) === 1 ? '' : 's'} fechado${n(t.caixas) === 1 ? '' : 's'}${n(t.caixasAbertos) ? ` · 🔓 ${n(t.caixasAbertos)} aberto(s) já incluído(s) (${reais(t.abertoTotal)})` : ''}${n(t.semTurno) ? ` · ⚠️ ${n(t.semTurno)} venda(s) sem caixa (${reais(t.semTurnoTotal)})` : ''}${comDados.length ? ` · média ${reais(Math.round(n(t.total) / comDados.length))} por dia` : ''}</span></div>
      ${d.criterio ? `<p class="gc-dica">📅 ${esc(d.criterio)}</p>` : ''}
      ${n(t.total) ? mix(t) : ''}
      ${atrasado ? `<p class="in-nota">📅 Contando a partir de <b>${new Date(d.maisAntigoMs).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</b>: é o primeiro caixa fechado pelo fechamento novo.</p>` : ''}
      <h4 class="rh-tit">📅 Quanto entrou em cada dia</h4>
      <div class="rh-cal">${cal}</div>
      <p class="gc-dica">Toque num dia para ver o detalhe 👇</p>
      <div data-detalhe></div>
      ${n(t.total) ? '' : vazioMsg('Nenhuma venda neste mês')}
      ${n(t.total) ? `<button type="button" class="btn-outline-sm rh-largo" data-csv>📥 Baixar planilha do mês (dia a dia)</button>` : ''}`;
    const det = vista.querySelector('[data-detalhe]');
    const abrirDia = async (k) => {
      vista.querySelectorAll('[data-dia]').forEach(b => b.classList.toggle('sel', b.dataset.dia === k));
      det.innerHTML = '<p class="gc-dica">Carregando...</p>';
      try { const x = await buscar(st.ano, st.mes, k); det.innerHTML = detalheDia(x, k, false); ligarCaixas(det); }
      catch (err) { det.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; }
    };
    vista.querySelectorAll('[data-dia]').forEach(b => b.onclick = () => abrirDia(b.dataset.dia));
    const ultimo = comDados[comDados.length - 1];
    if (ultimo) abrirDia(comDados.includes(hoje) ? hoje : ultimo);
    const csv = vista.querySelector('[data-csv]');
    if (csv) csv.onclick = () => baixarCsv(`dinheiro-${pref}.csv`, linhasCsv(comDados.map(k => [new Date(k + 'T12:00:00').toLocaleDateString('pt-BR'), grupos[k]]), 'Dia', t));
  }

  function detalheDia(d, k, sozinho) {
    const g = (d.grupos || {})[k];
    const dt = new Date(k + 'T12:00:00');
    const titulo = `${SEMANA[dt.getDay()][0].toUpperCase()}${SEMANA[dt.getDay()].slice(1)} ${dd(dt.getDate())}/${dd(dt.getMonth() + 1)}`;
    if (!g) return sozinho ? vazioMsg('Nenhuma venda neste dia') : `<div class="rh-dia"><div class="rh-l rh-cab"><span><b>${titulo}</b><small>Nenhuma venda neste dia.</small></span></div></div>`;
    const saidas = n(g.despesas) + n(g.sangrias) + n(g.equipe);
    const caixas = d.caixasDoDia || [];
    const l = (a, sub, v, cls = '') => `<div class="rh-l ${cls}"><span>${a}${sub ? `<small>${sub}</small>` : ''}</span><b>${v}</b></div>`;
    return `<div class="rh-dia">
      ${l(`<b>${titulo}</b>`, `${g.caixas} caixa${g.caixas === 1 ? '' : 's'} fechado${g.caixas === 1 ? '' : 's'}${n(g.caixasAbertos) ? ` · 🔓 ${n(g.caixasAbertos)} aberto(s) incluído(s) (${reais(g.abertoTotal)})` : ''}${n(g.semTurno) ? ` · ⚠️ ${n(g.semTurno)} venda(s) sem caixa (${reais(g.semTurnoTotal)})` : ''} · ${g.pedidos} pedido${g.pedidos === 1 ? '' : 's'}`, reais(g.total), 'rh-cab')}
      ${l('💠 Pix', 'entra na conta da loja', reais(g.pix))}
      ${l('💳 Cartão', 'cai pela maquininha', reais(g.cartao))}
      ${l('💵 Dinheiro', 'vendas pagas em dinheiro', reais(g.dinheiro))}
      ${n(g.retirada) || n(g.dinheiro) ? l('💼 Levado das gavetas (malote)', 'contado no fechamento, sem o fundo de troco', reais(g.retirada)) : ''}
      ${n(g.apps) ? l('📱 Apps de entrega', 'repasse dos apps', reais(g.apps)) : ''}
      ${n(g.outros) ? l('Outros', 'vale-troca e outras formas', reais(g.outros)) : ''}
      ${n(g.taxaServico) ? l('🍽 10% dos garçons', 'vai para 💰 Equipe: a pagar', reais(g.taxaServico)) : ''}
      ${saidas ? l('− Despesas, sangrias e pagamentos da equipe', [n(g.despesas) && `despesas ${reais(g.despesas)}`, n(g.sangrias) && `sangrias ${reais(g.sangrias)}`, n(g.equipe) && `equipe ${reais(g.equipe)}`].filter(Boolean).join(' · '), reais(saidas), 'rh-neg') : ''}
      ${l('Quebra / sobra no fechamento', '', n(g.diferenca) ? `${n(g.diferenca) > 0 ? '+' : '−'}${reais(Math.abs(n(g.diferenca)))}` : `${reais(0)} ✓`, n(g.diferenca) ? 'rh-neg' : 'rh-pos')}
      ${n(g.divergentes) ? l('⚠️ Conferência do servidor', `${g.divergentes} caixa${g.divergentes === 1 ? '' : 's'} com conta diferente da do app`, 'conferir', 'rh-neg') : ''}
      ${n(g.avisosPreco) ? l('⚠️ Preço abaixo do cardápio', 'itens vendidos no caixa por menos que o cardápio', String(n(g.avisosPreco)), 'rh-neg') : ''}
      ${explicaMalote(g)}
      ${caixas.length ? `<p class="rh-sub">Caixas deste dia (toque para ver o fechamento)</p>${caixas.map(c => `<button type="button" class="rh-cx" data-fech="${esc(c.id)}"><span><b>${esc(c.terminalId || 'Painel')}${c.numeroTurno ? ` · turno #${dd(c.numeroTurno)}` : ''}</b><small>${c.semTurno ? 'venda concluída com o caixa fechado' : c.abertoAgora ? `🔓 aberto agora · saldo na gaveta ${reais(c.saldoGavetaCentavos)}${c.emAndamentoQtd ? ` · em andamento fora: ${c.emAndamentoQtd} · ${reais(c.emAndamentoCentavos)}` : ''}` : `${c.reaberto ? '↺ reaberto para recontar · ' : ''}${c.abertoEmMs ? new Date(c.abertoEmMs).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}–${c.fechadoEmMs ? new Date(c.fechadoEmMs).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}`}${c.diaFechou && c.diaFechou !== k ? ` · <span class="rh-negt">🕒 fechado só em ${esc(c.diaFechou.slice(8, 10))}/${esc(c.diaFechou.slice(5, 7))}</span>` : ''}${c.fechou ? ` · fechou: ${esc(String(c.fechou).split(/\s+/)[0])}` : ''}${c.diferenca ? ` · <span class="rh-negt">${c.diferenca > 0 ? 'sobrou' : 'faltou'} ${reais(Math.abs(c.diferenca))}</span>` : ''}${c.divergente ? ` · <span class="rh-negt">⚠️ servidor: ${c.totalServidor != null ? reais(c.totalServidor) : 'não bateu'}</span>` : ''}${c.avisosPreco ? ` · <span class="rh-negt">${c.avisosPreco} preço${c.avisosPreco === 1 ? '' : 's'} abaixo</span>` : ''}</small></span><b>${reais(c.total)} ›</b></button>`).join('')}` : ''}
    </div>`;
  }
  // 💡 Malote ≠ dinheiro das vendas: explica em palavras simples (sem mudar nenhuma conta)
  function explicaMalote(g) {
    const din = n(g.dinheiro), mal = n(g.retirada);
    const motivos = [];
    if (mal > din) motivos.push('🛵 dinheiro de <b>entregas que os motoboys trouxeram no acerto</b> (a venda pode ter sido em outro caixa ou outro dia)');
    if (n(g.despesas) + n(g.sangrias) + n(g.equipe)) motivos.push('🧾 o que saiu da gaveta em <b>despesas, sangrias e pagamentos da equipe</b>');
    motivos.push('🪙 o <b>fundo de troco</b> que ficou na gaveta ou que veio do turno anterior');
    if (n(g.taxaServico)) motivos.push('🍽 os <b>10% dos garçons</b>, que ficam na gaveta até você pagar');
    if (din === mal || (!din && !mal)) return '';
    return `<div class="rh-explica"><b>💡 Por que o malote (${reais(mal)}) é diferente do dinheiro das vendas (${reais(din)})?</b>
      <p>O malote é o que foi <b>contado na gaveta</b>. Ele também tem:</p><ul>${motivos.map(m => `<li>${m}</li>`).join('')}</ul>
      <p>Toque num caixa abaixo para ver a conta da gaveta com as cores. <b>✅ A diferença não quer dizer que sumiu dinheiro:</b> o que falta ou sobra de verdade aparece em “Quebra / sobra”.</p></div>`;
  }
  const ligarCaixas = (alvo) => alvo.querySelectorAll('[data-fech]').forEach(b => b.onclick = async () => (await import('./indicadores.js')).abrirFechamentoSelado(b.dataset.fech));

  function vistaAno(d) {
    const t = d.total || {};
    const grupos = d.grupos || {};
    const meses = Array.from({ length: 12 }, (_, i) => ({ i, k: `${st.ano}-${dd(i + 1)}`, g: grupos[`${st.ano}-${dd(i + 1)}`] }));
    const max = Math.max(1, ...meses.map(m => n(m.g && m.g.total)));
    const melhor = meses.filter(m => m.g).sort((a, b) => n(b.g.total) - n(a.g.total))[0];
    const agora = new Date();
    const mesAtual = st.ano === agora.getFullYear() ? agora.getMonth() : 99;
    vista.innerHTML = `
      <div class="rh-hero"><small>Recebido em ${st.ano}</small><strong>${reais(t.total)}</strong>${melhor ? `<em>Melhor mês: ${MESES[melhor.i]} (${reais(melhor.g.total)})</em>` : ''}
        <span class="rh-hero-l">${n(t.pedidos)} pedidos · ${n(t.caixas)} caixas fechados${n(t.caixasAbertos) ? ` · 🔓 ${n(t.caixasAbertos)} aberto(s) incluído(s)` : ''}${n(t.semTurno) ? ` · ⚠️ ${n(t.semTurno)} venda(s) sem caixa` : ''}</span></div>
      ${n(t.total) ? mix(t) : ''}
      <h4 class="rh-tit">📈 Mês a mês <small>(toque num mês para ver os dias)</small></h4>
      <div class="rh-barras">${meses.map(m => `<button type="button" class="${m.i === mesAtual ? 'atual' : ''}" data-mes="${m.i + 1}" ${m.i > mesAtual && st.ano >= agora.getFullYear() ? 'disabled' : ''} aria-label="${MESES[m.i]}: ${reais(m.g && m.g.total)}"><i style="height:${m.g ? Math.max(3, Math.round((n(m.g.total) / max) * 100)) : 0}%"></i><em>${MESES[m.i].slice(0, 3)}</em></button>`).join('')}</div>
      ${n(t.total) ? `<div class="rh-tab">
        <div class="rh-tl rh-th"><span>Mês</span><span>Pix</span><span>Cartão</span><span>Dinheiro</span><span>Total</span></div>
        ${meses.filter(m => m.g).reverse().map(m => `<button type="button" class="rh-tl" data-mes="${m.i + 1}"><span>${MESES[m.i][0].toUpperCase()}${MESES[m.i].slice(1, 3)}${m.i === mesAtual ? '*' : ''}</span><span>${milhar(m.g.pix)}</span><span>${milhar(m.g.cartao)}</span><span>${milhar(m.g.dinheiro)}</span><span><b>${milhar(m.g.total)}</b></span></button>`).join('')}
      </div>
      <p class="gc-dica">Valores em reais, sem os centavos.${mesAtual < 12 ? ' * mês em andamento.' : ''}</p>
      <button type="button" class="btn-outline-sm rh-largo" data-csv>📥 Baixar planilha do ano (para o contador)</button>` : vazioMsg(`Nenhum caixa fechado em ${st.ano}`)}`;
    vista.querySelectorAll('[data-mes]').forEach(b => b.onclick = () => { st.modo = 'mes'; st.mes = Number(b.dataset.mes); desenhar(); });
    const csv = vista.querySelector('[data-csv]');
    if (csv) csv.onclick = () => baixarCsv(`dinheiro-${st.ano}.csv`, linhasCsv(meses.filter(m => m.g).map(m => [`${MESES[m.i]}/${st.ano}`, m.g]), 'Mês', t));
  }

  desenhar();
}

const num = (c) => (n(c) / 100).toFixed(2).replace('.', ',');
function linhasCsv(linhas, rotulo, total) {
  const cab = [rotulo, 'Pix', 'Cartão', 'Dinheiro', 'Apps de entrega', 'Outros', 'Total recebido', 'Pedidos', 'Caixas fechados', 'Despesas', 'Sangrias', 'Pagamentos da equipe', 'Quebra/sobra', '10% dos garçons'];
  const lin = (nome, g) => [nome, num(g.pix), num(g.cartao), num(g.dinheiro), num(g.apps), num(g.outros), num(g.total), g.pedidos, g.caixas, num(g.despesas), num(g.sangrias), num(g.equipe), num(g.diferenca), num(g.taxaServico)];
  return [cab, ...linhas.map(([nome, g]) => lin(nome, g)), lin('TOTAL', total)];
}
// ";" separa as colunas (Excel em português); BOM no começo para os acentos saírem certos
function baixarCsv(nome, linhas) {
  const cel = (v) => { const s = String(v ?? ''); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const url = URL.createObjectURL(new Blob(['﻿' + linhas.map(l => l.map(cel).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('Planilha baixada! Abra no Excel ou Google Planilhas.');
}

// ===================== 👥 Equipe: guardado e pago no mês =====================
async function abaEquipe(box, fecharHub) {
  const u = auth.currentUser;
  const r = await fetch('/api/acertos', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, acao: 'equipeLista' }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { box.innerHTML = `<p class="gc-dica">${esc(d.erro || 'Não foi possível carregar.')}</p>`; return; }
  const pessoas = d.pessoas || [];
  const guardG = pessoas.filter(p => p.tipo !== 'motoboy').reduce((a, p) => a + n(p.aPagarCentavos), 0);
  const guardM = pessoas.filter(p => p.tipo === 'motoboy').reduce((a, p) => a + n(p.aPagarCentavos), 0);
  const h = new Date();
  const doMes = (d.pagamentos || []).filter(x => { const t = new Date(x.em); return t.getFullYear() === h.getFullYear() && t.getMonth() === h.getMonth(); });
  const pagoMes = doMes.reduce((a, x) => a + n(x.valorCentavos), 0);
  const ICONE = { garcom: '🧑‍🍳', caixinha: '🫙', motoboy: '🛵' };
  box.innerHTML = `
    <div class="rh-mix rh-mix3">
      <div><small>🍽 Guardado garçons</small><b>${reais(guardG)}</b></div>
      <div><small>🛵 Guardado motoboys</small><b>${reais(guardM)}</b></div>
      <div><small>✅ Pago em ${MESES[h.getMonth()]}</small><b>${reais(pagoMes)}</b></div>
    </div>
    <button type="button" class="btn-primary rh-largo" data-abrir-equipe>💰 Abrir Equipe: a pagar</button>
    <h4 class="rh-tit">Pagamentos de ${MESES[h.getMonth()]}</h4>
    ${doMes.length ? `<div class="rh-dia">${doMes.map(x => `<div class="rh-l"><span>${ICONE[x.tipo] || '🧑'} ${esc(x.nome)}<small>${new Date(x.em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} · ${x.pagoComo === 'pix' ? '📲 Pix' : x.pagoComo === 'salario' ? `✂ descontado do salário ${reais(x.valeAbatidoCentavos)}` : x.pagoComo === 'vale' ? `💸 vale abatido ${reais(x.valeAbatidoCentavos)}` : x.pagoComo === 'banco' ? '🏦 banco' : `💵 ${x.caixaNome ? esc(x.caixaNome) : 'gaveta'}`}${x.porNome ? ` · por ${esc(String(x.porNome).split(/\s+/)[0])}` : ''}</small></span><b>${reais(x.valorCentavos)}</b></div>`).join('')}</div>` : '<p class="gc-dica">Nenhum pagamento neste mês ainda.</p>'}
    <p class="gc-dica">O histórico completo (últimos 4 meses) fica em 💰 Equipe: a pagar → 📜 Histórico.</p>`;
  box.querySelector('[data-abrir-equipe]').onclick = async () => { fecharHub(); (await import('./equipe-pagar.js')).abrirEquipeAPagar(); };
}

// ===================== ➕ Mais: os outros relatórios =====================
function abaMais(box, itens, fecharHub) {
  box.innerHTML = `<div class="cfg2-lista rh-mais">${itens.map((it, i) => `<button type="button" class="cfg-item cfg2-item" data-i="${i}"><span class="cfg2-q" aria-hidden="true">${it.icone}</span><span class="cfg2-t"><strong>${it.nome}</strong><small>${esc(it.dica || '')}</small></span><span class="cfg2-chev" aria-hidden="true">›</span></button>`).join('')}</div>`;
  box.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { fecharHub(); itens[b.dataset.i].abrir(); });
}
