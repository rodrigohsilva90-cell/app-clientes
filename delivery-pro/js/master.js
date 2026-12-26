// Painel Master do SaaS (/master): lojas, planos, testes, alerta de loja parada, parceiros e configuração.
// Tudo passa pelo Worker (/api/master), que confere se o login é de um Master.
import { auth, db, formatarCentavos, showToast, esc } from './config.js';
import { statusAssinatura, limitesLoja, DIAS_TESTE, RECURSOS, recursoLiberado } from './plano.js';
import { RAMOS, cardapioDoRamo, buscasDosModelos, BUSCA_FOTO, BUSCA_RAMO } from './importar-cardapio.js';
import { doc, setDoc, getDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { cabecalhoCfg, barraCfg, ligarCfg } from './ui.js';
import { proximaAcaoMaster } from './frete.js';

const DIA_MS = 24 * 60 * 60 * 1000;
let lojas = [];
let stats = {};
let statsEstado = {}; // lojaId -> 'carregando' | 'ok' | 'erro' (indicadores do cartão)
let filtro = 'todas';
let busca = '';
let suportes = {}; // lojaId -> até quando o dono liberou o 🆘 Suporte remoto (ms)
let saudeCfg = { atencao: 3, risco: 7 }; // Monitor de saúde: dias sem pedido/caixa (⚙ do Master)
let modosSuporte = {}; // lojaId -> 'mexer' (abre o painel da loja) | 'ver' (visor só leitura)

async function api(corpo, timeoutMs = 0) {
  const token = await auth.currentUser.getIdToken();
  const ctl = timeoutMs > 0 && typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  let r;
  try {
    r = await fetch('/api/master', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(corpo),
      ...(ctl ? { signal: ctl.signal } : {})
    });
  } finally { if (timer) clearTimeout(timer); }
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(dados.erro || 'Erro no servidor.'); e.status = r.status; throw e; }
  return dados;
}

const dataBr = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
const diasDesde = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / DIA_MS) : null);

// 🔐 Tela de bloqueio do Master (v305): sempre com caminho de verdade.
// usuario = quem está logado (ou null); slugLoja = loja para voltar (ou null).
export function htmlBloqueioMaster(usuario, slugLoja) {
  const e = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const quem = usuario ? (usuario.email || usuario.displayName || 'conta sem e-mail') : '';
  const voltar = slugLoja
    ? `<a class="btn-outline-sm" id="ms-voltar-loja" href="/${e(slugLoja)}/painel">🏪 Voltar para a loja</a>`
    : '<a class="btn-outline-sm" id="ms-voltar-loja" href="/">🏠 Voltar para o início</a>';
  if (!usuario) {
    return `<div class="card"><h2>🔐 Painel Master</h2>
      <p>Entre com a sua conta de administrador para abrir o Painel Master.</p>
      <p style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
        <button class="btn-primary" type="button" id="ms-entrar-admin">Entrar como administrador</button>
        ${voltar}
      </p></div>`;
  }
  return `<div class="card"><h2>🔒 Acesso restrito</h2>
    <p>Você está logado como <strong>${e(quem)}</strong>, e essa conta não é de administrador.</p>
    <p>Para abrir o Painel Master, troque para a conta de administrador.</p>
    <p style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
      <button class="btn-primary" type="button" id="ms-trocar-conta">Trocar de conta / Entrar como administrador</button>
      ${voltar}
    </p></div>`;
}

function slugParaVoltar() {
  try {
    const ultima = localStorage.getItem('dp_ultima_loja') || '';
    if (/^[a-z0-9-]{2,40}$/.test(ultima)) return ultima;
    const d = JSON.parse(sessionStorage.getItem('dp_minhas_lojas') || 'null');
    const slug = d && Array.isArray(d.lojas) && d.lojas[0] && d.lojas[0].slug;
    if (/^[a-z0-9-]{2,40}$/.test(String(slug || ''))) return slug;
  } catch (_) {}
  return null;
}

function mostrarBloqueioMaster(root) {
  root.innerHTML = htmlBloqueioMaster(auth.currentUser, slugParaVoltar());
  const entrar = root.querySelector('#ms-entrar-admin');
  if (entrar) entrar.onclick = () => document.getElementById('btn-auth-action')?.click();
  const trocar = root.querySelector('#ms-trocar-conta');
  if (trocar) trocar.onclick = async () => {
    trocar.disabled = true;
    trocar.textContent = 'Saindo desta conta...';
    try { sessionStorage.setItem('dp_master_login', '1'); } catch (_) {}
    try { const m = await import('./conta-cliente.js'); await m.sairDeTudo(auth); }
    catch (_) { try { const { signOut } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js'); await signOut(auth); } catch (_) {} }
    window.location.href = '/master';
  };
}

export async function iniciarMaster() {
  const root = document.getElementById('app-root');
  document.getElementById('global-topbar')?.classList.remove('hidden');
  const nomeTopo = document.getElementById('topbar-store-name');
  if (nomeTopo) nomeTopo.textContent = 'Painel Master';

  // Espera o login carregar antes de decidir: sem isso, quem já estava logado
  // caía na tela de "entrar" com o botão Sair no topo (beco sem saída da v304).
  root.innerHTML = '<div class="card"><p>Conferindo o seu login...</p></div>';
  try { await auth.authStateReady(); } catch (_) {}
  if (!auth.currentUser) {
    mostrarBloqueioMaster(root);
    return;
  }
  root.innerHTML = '<div class="card"><p>Carregando lojas...</p></div>';
  try {
    const r = await api({ acao: 'listar' });
    lojas = r.lojas || [];
  } catch (err) {
    if (err.status === 403) { mostrarBloqueioMaster(root); return; }
    root.innerHTML = `<div class="card"><h2>🔒 Painel Master</h2><p>${esc(err.message || 'Não foi possível abrir agora.')}</p><p style="margin-top:14px"><button class="btn-primary" type="button" onclick="location.reload()">Tentar de novo</button></p></div>`;
    return;
  }
  render();
  carregarSuportes();
  carregarSaudeCfg();
  carregarEstatisticas();
}

async function carregarSaudeCfg() {
  try {
    const c = (await api({ acao: 'lerConfig' })).config || {};
    saudeCfg = { atencao: Number(c.saudeAtencaoDias) || 3, risco: Number(c.saudeRiscoDias) || 7 };
    render();
  } catch (_) { /* fica com 3 e 7 */ }
}

// 🩺 Saúde da loja: dias sem pedido e dias sem abrir o caixa (loja que nunca usou caixa não conta o caixa).
// Só para lojas ativas que não são de demonstração. Devolve null enquanto os números não chegaram.
function saudeDe(l, ass, st) {
  if (!st || st.erro || (Array.isArray(st.falhas) && st.falhas.includes('ultimoPedido')) || l.demo || !ass.ativa) return null;
  const diasPed = diasDesde(st.ultimoPedido || l.criadoEm) ?? 0;
  const usaCaixa = Boolean(st.caixa && st.caixa.em);
  const diasCx = !usaCaixa ? null : st.caixa.aberto ? 0 : diasDesde(st.caixa.em);
  const pior = Math.max(diasPed, diasCx ?? 0);
  const nivel = pior >= saudeCfg.risco ? 'risco' : pior >= saudeCfg.atencao ? 'atencao' : 'ok';
  const motivos = [];
  if (diasPed >= saudeCfg.atencao) motivos.push(st.ultimoPedido ? `sem pedidos há ${diasPed} dias` : `nenhum pedido em ${diasPed} dias de loja`);
  if (diasCx != null && diasCx >= saudeCfg.atencao) motivos.push(`caixa fechado há ${diasCx} dias`);
  return { nivel, pior, motivos };
}

async function carregarSuportes() {
  try {
    const r = await api({ acao: 'suportes' });
    suportes = Object.fromEntries((r.ativos || []).map(x => [x.lojaId, x.ateMs]));
    modosSuporte = Object.fromEntries((r.ativos || []).map(x => [x.lojaId, x.modo || 'ver']));
    render();
  } catch (err) { console.error('suportes', err); }
}

// Indicadores do cartão da loja (v306): "…" só enquanto carrega de verdade.
// Erro ou dado que não veio vira "—" com aviso e tentar de novo, nunca "…" eterno
// (antes o erro era engolido no console e o cartão ficava em "…" para sempre).
export function valoresIndicadores(st, estado) {
  if (estado === 'erro' || (st && st.erro)) return { pedidos: '—', vendas: '—', ultimo: '—', caixa: '—', erro: true, erroTexto: 'Não consegui carregar os indicadores desta loja agora.' };
  if (!st) return { pedidos: '…', vendas: '…', ultimo: '…', caixa: '…', erro: false, erroTexto: '' };
  const diasU = st.ultimoPedido ? diasDesde(st.ultimoPedido) : null;
  // Falha nomeada (v307): qual parte não carregou e o motivo simples,
  // em vez de um aviso genérico que não diz onde quebrou.
  const NOME_PARTE = { pedidos: 'Pedidos e vendas (7 dias)', ultimoPedido: 'Último pedido', caixa: 'Caixa' };
  const detalhe = (Array.isArray(st.falhasDetalhe) ? st.falhasDetalhe : [])
    .map(f => `${NOME_PARTE[f.parte] || f.parte}: ${f.motivo || 'o banco não respondeu agora'}.`);
  const erro = Array.isArray(st.falhas) && st.falhas.length > 0;
  return {
    pedidos: st.pedidos7d == null ? '—' : String(st.pedidos7d) + (st.parcial ? '+' : ''),
    vendas: st.total7dCentavos == null ? '—' : formatarCentavos(st.total7dCentavos) + (st.parcial ? '+' : ''),
    ultimo: st.ultimoPedido === undefined ? '—' : !st.ultimoPedido ? 'nunca' : diasU === 0 ? 'hoje' : `há ${diasU} dia(s)`,
    caixa: st.caixa === undefined ? '—' : !st.caixa || !st.caixa.em ? 'não usa' : st.caixa.aberto ? 'aberto agora' : diasDesde(st.caixa.em) === 0 ? 'abriu hoje' : `há ${diasDesde(st.caixa.em)} dia(s)`,
    erro,
    erroTexto: detalhe.length ? detalhe.join(' ')
      : erro ? 'Não consegui carregar os indicadores desta loja agora.'
      : st.parcial ? 'Leitura parcial dos últimos 7 dias: pode haver mais pedidos.'
      : ''
  };
}

// Loja a loja (3 por vez), desenhando conforme cada uma volta: a lista já aparece
// e uma loja lenta/com erro não segura as outras. Timeout de 15 s por loja.
async function carregarEstatisticas(idsAlvo) {
  const fila = (idsAlvo && idsAlvo.length ? idsAlvo : lojas.map(l => l.id)).slice();
  fila.forEach(id => { statsEstado[id] = 'carregando'; });
  render();
  const trabalhador = async () => {
    while (fila.length) {
      const id = fila.shift();
      try {
        const r = await api({ acao: 'estatisticas', lojaIds: [id] }, 15000);
        const st = r.estatisticas && r.estatisticas[id];
        if (!st || st.erro) { delete stats[id]; statsEstado[id] = 'erro'; }
        else { stats[id] = st; statsEstado[id] = 'ok'; }
      } catch (err) {
        console.error('estatisticas', id, err);
        delete stats[id];
        statsEstado[id] = 'erro';
      }
      render();
    }
  };
  await Promise.all([trabalhador(), trabalhador(), trabalhador()]);
}

function classificar(l) {
  const ass = statusAssinatura(l);
  const st = stats[l.id];
  const pagante = ['essencial', 'pro'].includes(l.plano) && ass.ativa;
  const vencendo = ass.ativa && ass.fim && ass.fim - Date.now() < 2 * DIA_MS;
  const saude = saudeDe(l, ass, st);
  return { ass, st, pagante, vencendo, saude };
}

function render() {
  const root = document.getElementById('app-root');
  const info = lojas.map(l => ({ l, ...classificar(l) }));
  const k = {
    total: info.length,
    teste: info.filter(x => x.ass.emTeste).length,
    pagantes: info.filter(x => x.pagante).length,
    bloqueadas: info.filter(x => !x.ass.ativa).length,
    vencendo: info.filter(x => x.vencendo).length,
    risco: info.filter(x => x.saude && x.saude.nivel === 'risco').length,
    atencao: info.filter(x => x.saude && x.saude.nivel === 'atencao').length
  };
  const visiveis = info.filter(x => {
    if (busca && !`${x.l.nome} ${x.l.slug} ${x.l.whatsapp || ''}`.toLowerCase().includes(busca)) return false;
    if (filtro === 'teste') return x.ass.emTeste;
    if (filtro === 'pagantes') return x.pagante;
    if (filtro === 'bloqueadas') return !x.ass.ativa;
    if (filtro === 'vencendo') return x.vencendo;
    if (filtro === 'risco') return x.saude && x.saude.nivel !== 'ok';
    return true;
  });
  // Em risco: a pior primeiro (🔴 antes de 🟡, depois quem está há mais dias parada)
  if (filtro === 'risco') visiveis.sort((a, b) => (b.saude.nivel === 'risco') - (a.saude.nivel === 'risco') || b.saude.pior - a.saude.pior);
  const parceiros = {};
  lojas.forEach(l => { if (l.origemParceiro) parceiros[l.origemParceiro] = (parceiros[l.origemParceiro] || 0) + 1; });

  const resumo = [`${k.total} loja${k.total === 1 ? '' : 's'}`, `${k.pagantes} pagante${k.pagantes === 1 ? '' : 's'}`, k.risco ? `🔴 ${k.risco} em risco` : k.atencao ? `🟡 ${k.atencao} em atenção` : '🟢 todas saudáveis'].join(' · ');
  const ativos = lojas.filter(l => suportes[l.id] > Date.now());
  const nomeFiltro = { todas: 'Todas as lojas', teste: 'Em teste', pagantes: 'Pagantes', bloqueadas: 'Bloqueadas', vencendo: 'Vencendo em 2 dias', risco: `🔴 Em risco e 🟡 atenção` }[filtro];
  root.innerHTML = `
    <div class="card ms-cab-card">
      <div class="cfg-cab ms-cab">
        <span class="cfg-ic lc-ic-logo" aria-hidden="true"><img class="logo-rh-ic" src="/marca/icone-rh-64.png" alt="RH Delivery" width="32" height="32" /></span>
        <div class="cfg-tit"><h3>Painel Master</h3><small>${resumo}</small></div>
        <a class="cfg-x ms-cab-btn" href="/demo" target="_blank" rel="noopener" title="Simulador de rota" aria-label="Simulador de rota">🛵</a>
        <button class="cfg-x ms-cab-btn" type="button" id="ms-config" title="Configurações do SaaS" aria-label="Configurações do SaaS">⚙</button>
      </div>
      <div class="ms-kpis">
        ${[['Lojas', k.total, 'todas'], ['Teste', k.teste, 'teste'], ['Pagantes', k.pagantes, 'pagantes'], ['Bloqueadas', k.bloqueadas, 'bloqueadas'], ['Vencendo', k.vencendo, 'vencendo'], ['🔴 Em risco', k.risco, 'risco']]
          .map(([t, v, f]) => `<button type="button" class="ms-kpi${filtro === f ? ' ativo' : ''}${(f === 'risco' || f === 'vencendo') && v ? ' ms-kpi-alerta' : ''}" data-filtro="${f}" aria-pressed="${filtro === f}"><strong>${v}</strong><span>${t}</span></button>`).join('')}
      </div>
      <div class="ms-barra">
        <input id="ms-busca" type="search" placeholder="🔍 Buscar loja ou WhatsApp" value="${esc(busca)}" aria-label="Buscar loja, link ou WhatsApp" />
        <button class="btn-primary" type="button" id="ms-criar-loja">🏪 Criar loja</button>
      </div>
    </div>
    <div class="card ms-secao">
      <div class="ms-sec-cab"><span class="cfg-ic" aria-hidden="true">🆘</span><div><strong>Suporte remoto</strong><small>Peça ao dono: ⚙ Configurações → 🆘 Suporte remoto → <b>🛠 Pode mexer</b> (ou 👀 Só olhar). Ele te diz o número (muda a cada 60 segundos).</small></div></div>
      <form class="ms-sup-entrar" data-sup-form>
        <input data-sup-codigo inputmode="numeric" autocomplete="off" maxlength="7" placeholder="000 000" aria-label="Código do cliente" />
        <button class="btn-primary" type="submit">Entrar</button>
      </form>
      ${ativos.map(l => `<div class="ms-sup-ativo"><span>🟢 <strong>${esc(l.nome)}</strong><small>${modosSuporte[l.id] === 'mexer' ? '🛠 Pode mexer' : '👀 Só olhar'} · até ${new Date(suportes[l.id]).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</small></span><button class="btn-outline-sm" type="button" data-suporte="${esc(l.id)}">${modosSuporte[l.id] === 'mexer' ? '🛠 Abrir o painel' : '👀 Ver a loja'}</button></div>`).join('')}
    </div>
    <p class="cfg-secao ms-titulo-lista">${filtro === 'risco' ? '' : '🏪 '}${esc(nomeFiltro)} (${visiveis.length})</p>
    ${filtro === 'risco' ? `<p class="cfg-ajuda ms-saude-ajuda">🟡 a partir de ${saudeCfg.atencao} dias e 🔴 a partir de ${saudeCfg.risco} dias sem pedido ou sem abrir o caixa (troque no ⚙). A pior aparece primeiro.</p>` : ''}
    <div class="ms-lista">
      ${visiveis.length ? visiveis.map(cartao).join('') : '<div class="card"><p class="gc-dica">Nenhuma loja neste filtro.</p></div>'}
    </div>
    <div class="card ms-secao">
      <div class="ms-sec-cab"><span class="cfg-ic" aria-hidden="true">🤝</span><div><strong>Parceiros (indicações)</strong><small>Link de indicação: <code>${esc(window.location.origin)}/?ref=NOME</code></small></div></div>
      ${Object.keys(parceiros).length
        ? Object.entries(parceiros).sort((a, b) => b[1] - a[1]).map(([p, n]) => `<div class="tr-linha"><span>${esc(p)}</span><strong>${n} loja(s)</strong></div>`).join('')
        : '<p class="gc-dica">Nenhuma loja veio por link de parceiro ainda.</p>'}
    </div>
  `;
  root.querySelectorAll('[data-filtro]').forEach(b => b.onclick = () => { filtro = b.dataset.filtro; render(); });
  const campoBusca = root.querySelector('#ms-busca');
  campoBusca.oninput = () => { busca = campoBusca.value.trim().toLowerCase(); const pos = campoBusca.selectionStart; render(); const novo = document.getElementById('ms-busca'); novo.focus(); novo.setSelectionRange(pos, pos); };
  root.querySelector('#ms-config').onclick = abrirConfig;
  root.querySelector('#ms-criar-loja').onclick = abrirCriarLoja;
  root.querySelectorAll('[data-stats-retry]').forEach(b => b.onclick = () => carregarEstatisticas([b.dataset.statsRetry]));
  root.querySelectorAll('[data-plano-loja]').forEach(b => b.onclick = () => abrirPlano(lojas.find(l => l.id === b.dataset.planoLoja)));
  root.querySelectorAll('[data-mais]').forEach(b => b.onclick = () => abrirMais(lojas.find(l => l.id === b.dataset.mais)));
  root.querySelectorAll('[data-suporte]').forEach(b => b.onclick = () => abrirSessaoSuporte(lojas.find(l => l.id === b.dataset.suporte)));
  const supForm = root.querySelector('[data-sup-form]');
  if (supForm) supForm.onsubmit = async (e) => {
    e.preventDefault();
    const campo = supForm.querySelector('[data-sup-codigo]');
    const codigo = campo.value.replace(/\D/g, '');
    if (codigo.length !== 6) { showToast('Digite os 6 números do código do cliente.'); return; }
    const btn = supForm.querySelector('button'); btn.disabled = true;
    try {
      const r = await api({ acao: 'suporteEntrar', codigo });
      suportes[r.lojaId] = r.ateMs;
      modosSuporte[r.lojaId] = r.modo || 'ver';
      const loja = lojas.find(l => l.id === r.lojaId) || { id: r.lojaId, nome: r.nome, slug: r.slug };
      if (!loja.slug && r.slug) loja.slug = r.slug;
      showToast(r.modo === 'mexer' ? `🛠 Conectado à ${r.nome}. Abrindo o painel da loja...` : `🟢 Conectado à ${r.nome}. O dono vê que você está online.`, 5000);
      render();
      abrirSessaoSuporte(loja);
    } catch (err) { btn.disabled = false; showToast(err.message, 6000); campo.select(); }
  };
}

const situacaoDe = (ass) => ass.plano === 'bloqueada' ? ['⛔ Bloqueada por você', 'ruim'] : ass.motivo === 'teste_vencido' ? ['🔴 Teste vencido', 'ruim'] : ass.motivo === 'pagamento_vencido' ? ['🔴 Pagamento vencido', 'ruim']
  : !ass.ativa ? ['🔴 Bloqueada', 'ruim'] : ass.emCarencia ? ['🟠 Em tolerância', 'aviso'] : ass.emTeste ? [`🟡 Teste · ${ass.diasRestantes ?? '?'} dia(s)`, 'aviso'] : ['🟢 Ativa', 'ok'];
const rotuloPlanoDe = (ass) => ({ teste: 'Teste', essencial: 'Essencial', pro: 'Pro', bloqueada: 'Bloqueada', livre: 'Sem plano' }[ass.plano] || ass.plano);
// 🎛 Recursos com chave diferente do padrão do plano (ex.: "🍳 desligado · 🍽 ligado")
const textoRecursos = (l) => RECURSOS.filter(([k]) => l.recursos && l.recursos[k]).map(([k, ic]) => `${ic} ${l.recursos[k] === 'on' ? 'ligado' : 'desligado'}`).join(' · ');
const textoLimites = (l) => { const lm = limitesLoja({ plano: l.plano, limites: l.limitesExtra }); return `👥 ${lm.equipe} · 🛵 ${lm.motoboys} · 💰 ${lm.caixas}${l.limitesExtra ? ' (personalizado)' : ''}`; };

function cartao({ l, ass, st, vencendo, saude }) {
  const [situacao, tom] = situacaoDe(ass);
  const zap = String(l.whatsapp || '').replace(/\D/g, '');
  const ind = valoresIndicadores(st, statsEstado[l.id]);
  const ramo = l.ramo && RAMOS[l.ramo] ? RAMOS[l.ramo].nome : '';
  const icone = l.demo ? '🎬' : (/^\p{Extended_Pictographic}/u.test(ramo) ? ramo.match(/^\p{Extended_Pictographic}\uFE0F?/u)[0] : '🏪');
  const fimTxt = ass.fim ? ` · até ${new Date(ass.fim).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}` : '';
  const SAUDE = { ok: ['🟢', 'Saudável'], atencao: ['🟡', 'Atenção'], risco: ['🔴', 'Em risco'] };
  const celula = (ic, rot, val) => `<div class="ms-cel"><small>${ic} ${rot}</small><strong>${val}</strong></div>`;
  return `
    <div class="card ms-loja${(saude && saude.nivel === 'risco') || vencendo ? ' alerta' : ''}">
      <div class="ms-l-topo">
        <span class="cfg-ic" aria-hidden="true">${icone}</span>
        <div class="ms-l-tit">
          <strong>${esc(l.nome)}</strong>
          <small><a href="/${esc(l.slug || '')}" target="_blank" rel="noopener">/${esc(l.slug || '—')}</a> · criada ${dataBr(l.criadoEm)}${l.origemParceiro ? ` · parceiro: ${esc(l.origemParceiro)}` : ''}</small>
          <div class="ms-l-etiquetas">${l.demo ? '<span class="badge ms-demo">🎬 Demonstração</span>' : `<span class="badge">${esc(rotuloPlanoDe(ass))}</span>`}${ramo ? `<span class="ms-ramo-tag">${esc(ramo)}</span>` : ''}<span class="ms-situ ms-situ-${tom}">${situacao}${fimTxt}</span></div>
        </div>
      </div>
      <div class="ms-grade">
        ${celula('📦', 'Pedidos (7 dias)', esc(ind.pedidos))}
        ${celula('💰', 'Vendas (7 dias)', esc(ind.vendas))}
        ${celula('🕒', 'Último pedido', esc(ind.ultimo))}
        ${celula('🧾', 'Caixa', esc(ind.caixa))}
      </div>
      ${ind.erroTexto ? `<p class="ms-ind-erro">⚠️ ${esc(ind.erroTexto)} <button class="btn-outline-sm" type="button" data-stats-retry="${esc(l.id)}">Tentar de novo</button></p>` : ''}
      ${saude ? `<div class="ms-saude ms-saude-${saude.nivel}"><strong>${SAUDE[saude.nivel][0]} ${SAUDE[saude.nivel][1]}</strong>${saude.motivos.length ? ` · ${esc(saude.motivos.join(' e '))}` : ''}${saude.nivel === 'risco' ? '<small>Ligue para o dono antes que ele desista.</small>' : ''}</div>` : ''}
      <p class="ms-limites" title="Limites: funcionários, motoboys e caixas">${textoLimites(l)}${textoRecursos(l) ? ` · 🎛 ${textoRecursos(l)}` : ''}</p>
      ${vencendo ? '<div class="tr-alerta" style="margin:6px 0;">⏳ Vence em menos de 2 dias.</div>' : ''}
      ${(() => { const prox = proximaAcaoMaster({ ass, saude, vencendo }); return prox.acao ? `<p class="ms-proxima">👉 <strong>Próxima ação:</strong> ${esc(prox.texto)}</p>` : ''; })()}
      ${suportes[l.id] > Date.now() ? `<button class="btn-primary ms-btn-suporte" type="button" data-suporte="${esc(l.id)}">${modosSuporte[l.id] === 'mexer' ? '🛠 Abrir o painel (suporte)' : '🆘 Voltar à sessão de suporte'}</button>` : ''}
      <div class="ms-acoes3">
        ${zap ? `<a class="btn-outline-sm" href="https://wa.me/55${esc(zap.replace(/^55/, ''))}" target="_blank" rel="noopener">💬 WhatsApp</a>` : '<span class="btn-outline-sm ms-sem" aria-disabled="true">💬 Sem WhatsApp</span>'}
        <button class="btn-outline-sm" type="button" data-plano-loja="${esc(l.id)}">📅 Plano e prazo</button>
        <button class="btn-outline-sm" type="button" data-mais="${esc(l.id)}" aria-label="Mais opções de ${esc(l.nome)}">⋯ Mais</button>
      </div>
    </div>`;
}

// Janela no padrão das ⚙ Configurações (cabeçalho com ícone e ✕). Devolve o overlay.
function janela(html, { largura = 520 } = {}) {
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.innerHTML = html;
  const j = overlay.firstElementChild;
  if (j && largura !== 520) j.style.maxWidth = `${largura}px`;
  document.body.appendChild(overlay);
  return overlay;
}
const itemJanela = (ic, titulo, sub, attrs, perigo = false) =>
  `<button type="button" class="cfg-item ms-item${perigo ? ' ms-item-perigo' : ''}" ${attrs}><span class="cfg-icone" aria-hidden="true">${ic}</span><span><strong>${titulo}</strong>${sub ? `<small>${sub}</small>` : ''}</span></button>`;

// 📅 Plano e prazo: dar dias, mudar de plano, limites e bloqueio (cada ação ainda pede confirmação)
function abrirPlano(loja) {
  if (!loja) return;
  const ass = statusAssinatura(loja);
  const [situacao] = situacaoDe(ass);
  const pago = ['essencial', 'pro'].includes(loja.plano) && loja.pagoAte;
  const outro = loja.plano === 'pro' ? 'essencial' : 'pro';
  const ov = janela(`
    <div class="card gc-form cfg-janela" role="dialog" aria-modal="true">
      ${cabecalhoCfg('📅', 'Plano e prazo', `${esc(loja.nome)} · ${esc(rotuloPlanoDe(ass))} · ${situacao}${ass.fim ? ` · vence ${new Date(ass.fim).toLocaleDateString('pt-BR')}` : ''}`)}
      <div class="cfg-rolagem">
        <p class="cfg-secao">Dar prazo</p>
        <div class="ms-itens">
          ${itemJanela('🧪', '+7 dias de teste', 'Tudo liberado, sem cobrar', `data-acao="teste" data-dias="7"`)}
          ${itemJanela('⭐', 'Essencial por 30 dias', 'Use depois de receber o pagamento', `data-acao="essencial" data-dias="30"`)}
          ${itemJanela('🚀', 'Pro por 30 dias', 'Use depois de receber o pagamento', `data-acao="pro" data-dias="30"`)}
          ${pago ? itemJanela('↔', `Mudar para ${outro === 'pro' ? 'Pro' : 'Essencial'}`, 'Mantém o mesmo vencimento', `data-acao="${outro}" data-dias="0" data-manter="1"`) : ''}
        </div>
        <p class="cfg-secao">Limites</p>
        <div class="ms-itens">${itemJanela('⚙', 'Limites da loja', textoLimites(loja), 'data-limites')}${itemJanela('🎛', 'Recursos da loja', textoRecursos(loja) || 'Cozinha, mesas, GPS e frete por km: padrão do plano', 'data-recursos')}</div>
        <p class="cfg-secao">Bloqueio</p>
        <div class="ms-itens">
          ${ass.plano !== 'bloqueada'
            ? itemJanela('⛔', 'Bloquear a loja', 'O cardápio e o painel ficam pausados', 'data-acao="bloqueada"', true)
            : itemJanela('🔓', 'Desbloquear', 'Volta para o plano que tinha antes do bloqueio', 'data-desbloquear')}
        </div>
      </div>
    </div>`);
  ov.querySelector('[data-fechar]').onclick = () => ov.remove();
  ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
  ov.querySelectorAll('[data-acao]').forEach(b => b.onclick = () => { ov.remove(); executar(loja.id, b.dataset.acao, b.dataset.dias, b.dataset.manter === '1'); });
  const lim = ov.querySelector('[data-limites]'); if (lim) lim.onclick = () => { ov.remove(); mudarLimites(loja.id); };
  const rec = ov.querySelector('[data-recursos]'); if (rec) rec.onclick = () => { ov.remove(); abrirRecursos(loja); };
  const des = ov.querySelector('[data-desbloquear]'); if (des) des.onclick = () => { ov.remove(); desbloquear(loja.id); };
}

// ⋯ Mais: links da loja, ferramentas da loja de demonstração e excluir (por último, em vermelho)
function abrirMais(loja) {
  if (!loja) return;
  const ov = janela(`
    <div class="card gc-form cfg-janela" role="dialog" aria-modal="true">
      ${cabecalhoCfg(loja.demo ? '🎬' : '🏪', esc(loja.nome), loja.demo ? 'Loja de demonstração' : `/${esc(loja.slug || '—')}`)}
      <div class="cfg-rolagem">
        <div class="ms-itens">
          ${loja.slug ? `<a class="cfg-item ms-item" href="/${esc(loja.slug)}" target="_blank" rel="noopener"><span class="cfg-icone" aria-hidden="true">🔗</span><span><strong>Abrir o cardápio</strong><small>Como o cliente vê</small></span></a>` : ''}
          ${loja.slug ? `<a class="cfg-item ms-item" href="/demo?loja=${esc(loja.slug)}" target="_blank" rel="noopener"><span class="cfg-icone" aria-hidden="true">🎬</span><span><strong>Simular entrega</strong><small>Uma entrega saindo desta loja</small></span></a>` : ''}
        </div>
        ${loja.demo ? `<p class="cfg-secao">Loja de demonstração</p>
        <div class="ms-itens">
          <a class="cfg-item ms-item" href="/${esc(loja.slug || '')}/painel" target="_blank" rel="noopener"><span class="cfg-icone" aria-hidden="true">🛠</span><span><strong>Montar loja</strong><small>Logo, preços e fotos</small></span></a>
          ${itemJanela('📷', 'Colocar fotos', 'Do banco de fotos, só onde falta', 'data-fotos')}
          ${itemJanela('🤝', 'Entregar ao cliente', 'O cliente vira o dono e o teste começa', 'data-transferir')}
        </div>` : ''}
        <p class="cfg-secao">Cuidado</p>
        <div class="ms-itens">${itemJanela('🗑', 'Excluir loja', 'Apaga de vez. Pede para digitar o endereço.', 'data-excluir', true)}</div>
      </div>
    </div>`);
  ov.querySelector('[data-fechar]').onclick = () => ov.remove();
  ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
  const fotos = ov.querySelector('[data-fotos]'); if (fotos) fotos.onclick = () => colocarFotos(loja, fotos);
  const tr = ov.querySelector('[data-transferir]'); if (tr) tr.onclick = () => { ov.remove(); abrirTransferir(loja); };
  ov.querySelector('[data-excluir]').onclick = () => { ov.remove(); abrirExcluir(loja); };
}

async function executar(lojaId, plano, dias, manterData = false) {
  const loja = lojas.find(l => l.id === lojaId);
  const nomeP = plano === 'pro' ? 'Pro' : 'Essencial';
  const msg = manterData ? `Mudar "${loja.nome}" para o plano ${nomeP}, mantendo o mesmo vencimento?${plano === 'essencial' ? '\n\nNo Essencial a loja fica com 1 funcionário, 2 motoboys e 1 caixa, e perde relatórios, auditoria e acerto/repasse dos motoboys. Quem passar do limite fica sem acesso (os mais antigos continuam).' : ''}`
    : plano === 'bloqueada' ? `Bloquear "${loja.nome}"? O cardápio e o painel ficam pausados.`
    : plano === 'teste' ? `Dar mais ${dias} dias de teste para "${loja.nome}"?`
    : `Ativar o plano ${nomeP} por ${dias} dias para "${loja.nome}"? (use depois de receber o pagamento)${plano === 'essencial' ? '\n\nNo Essencial a loja fica com 1 funcionário, 2 motoboys e 1 caixa, e não tem relatórios, auditoria e acerto/repasse dos motoboys.' : ''}`;
  if (!confirm(msg)) return;
  try {
    const r = await api({ acao: 'plano', lojaId, plano, dias: Number(dias) || 0, manterData });
    Object.assign(loja, r.loja);
    showToast('Atualizado!');
    render();
  } catch (err) { showToast(err.message); }
}

// Limites só desta loja (funcionários, motoboys, caixas). Em branco = padrão do plano.
// 🎛 Chaves liga/desliga por loja: Padrão do plano / Sempre ligado / Desligado. Nada é apagado ao desligar.
async function abrirRecursos(loja) {
  if (!loja) return;
  const atual = { ...(loja.recursos || {}) };
  const padrao = (k) => recursoLiberado({ plano: loja.plano }, k);
  const ov = janela(`
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('🎛', 'Recursos da loja', esc(loja.nome))}
      <div class="cfg-rolagem">
        <p class="cfg-dica-box">Desligar só esconde o recurso e o servidor passa a recusar. <strong>Nada é apagado</strong>: ao ligar de novo, tudo volta como estava.</p>
        ${RECURSOS.map(([k, ic, nome]) => `
          <div class="ms-rec">
            <label for="ms-rec-${k}"><span aria-hidden="true">${ic}</span> ${esc(nome)}</label>
            <select id="ms-rec-${k}" name="${k}">
              <option value="padrao" ${!atual[k] ? 'selected' : ''}>Padrão do plano (${padrao(k) ? 'ligado' : 'desligado'})</option>
              <option value="on" ${atual[k] === 'on' ? 'selected' : ''}>✅ Sempre ligado</option>
              <option value="off" ${atual[k] === 'off' ? 'selected' : ''}>⛔ Desligado</option>
            </select>
            <small data-uso="${k}"></small>
          </div>`).join('')}
      </div>
      ${barraCfg()}
    </form>`);
  const ctl = ligarCfg(ov);
  const f = ov.querySelector('form');
  let uso = null;
  try {
    uso = (await api({ acao: 'recursosUso', lojaId: loja.id })).uso;
    const txt = {
      kds: uso.cozinha ? `Em uso: ${uso.cozinha} pessoa(s) com a função Cozinha.` : 'Ninguém com a função Cozinha.',
      mesas: uso.mesasAbertas ? `⚠ ${uso.mesasAbertas} mesa(s) com conta aberta agora: só dá para desligar depois de fechar as contas.` : uso.salaoLigado ? 'Salão ligado, nenhuma conta aberta agora.' : 'Salão desligado pela loja.',
      gps: 'Desligado: o cliente não vê a moto no mapa (o motoboy continua usando o GPS no aparelho).',
      freteKm: uso.freteKm || uso.areas ? `⚠ Em uso: ${uso.freteKm ? 'frete pela distância/faixas' : ''}${uso.freteKm && uso.areas ? ' e ' : ''}${uso.areas ? `${uso.areas} área(s) no mapa` : ''}. Desligado, vale a taxa única.` : 'A loja não usa frete por km nem áreas.'
    };
    for (const [k] of RECURSOS) ov.querySelector(`[data-uso="${k}"]`).textContent = txt[k];
  } catch (_) { /* sem o uso: só não mostra o aviso */ }
  f.onsubmit = async (e) => {
    e.preventDefault();
    const novos = Object.fromEntries(RECURSOS.map(([k]) => [k, f[k].value]));
    const vaiDesligar = RECURSOS.filter(([k]) => recursoLiberado(loja, k) && !recursoLiberado({ plano: loja.plano, recursos: Object.fromEntries(Object.entries(novos).filter(([, v]) => v !== 'padrao')) }, k));
    if (vaiDesligar.length && !confirm(`Desligar na ${loja.nome}:\n${vaiDesligar.map(([, ic, nome]) => `${ic} ${nome}`).join('\n')}\n\nO lojista deixa de ver e o servidor recusa. Nada é apagado. Confirmar?`)) return;
    const btn = f.querySelector('.cfg-barra .btn-primary'); btn.disabled = true;
    try {
      const r = await api({ acao: 'recursos', lojaId: loja.id, recursos: novos });
      loja.recursos = r.recursos;
      showToast('🎛 Recursos salvos.');
      ctl.fechar(true);
      render();
    } catch (err) { showToast(err.message, 7000); btn.disabled = false; }
  };
}

function mudarLimites(lojaId) {
  const loja = lojas.find(l => l.id === lojaId);
  if (!loja) return;
  const padrao = limitesLoja({ plano: loja.plano });
  const atual = loja.limitesExtra || {};
  const campos = [['equipe', '👥 Funcionários (sem contar o dono)'], ['motoboys', '🛵 Motoboys'], ['caixas', '💰 Caixas']];
  const ov = janela(`
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('⚙', 'Limites da loja', esc(loja.nome))}
      <div class="cfg-rolagem">
        <p class="cfg-dica-box">Em branco = padrão do plano. Use números de 0 a 99.</p>
        ${campos.map(([k, rot]) => `<label>${rot}</label><input name="${k}" inputmode="numeric" maxlength="2" value="${atual[k] != null ? esc(String(atual[k])) : ''}" placeholder="Padrão do plano: ${padrao[k]}" />`).join('')}
      </div>
      ${barraCfg()}
    </form>`);
  const ctl = ligarCfg(ov);
  const f = ov.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const novos = {};
    for (const [k] of campos) {
      const v = f[k].value.trim();
      if (v === '') continue;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 99) { showToast('Use números de 0 a 99.'); f[k].focus(); return; }
      novos[k] = n;
    }
    const btn = f.querySelector('.cfg-barra .btn-primary'); btn.disabled = true;
    try {
      const r = await api({ acao: 'limites', lojaId, limites: novos });
      loja.limitesExtra = r.limitesExtra;
      showToast(`Limites salvos: 👥 ${r.limites.equipe} · 🛵 ${r.limites.motoboys} · 💰 ${r.limites.caixas}. Em uso: ${r.uso.equipe} funcionário(s) e ${r.uso.motoboys} motoboy(s).`, 7000);
      ctl.fechar(true);
      render();
    } catch (err) { showToast(err.message); btn.disabled = false; }
  };
}

// Volta a loja para o plano de antes do bloqueio (mesmas datas). Se esse plano já venceu, avisa para dar dias.
async function desbloquear(lojaId) {
  const loja = lojas.find(l => l.id === lojaId);
  if (!loja || !confirm(`Desbloquear "${loja.nome}"? O cardápio e o painel voltam a funcionar, no plano que a loja tinha antes do bloqueio.`)) return;
  try {
    const r = await api({ acao: 'desbloquear', lojaId });
    Object.assign(loja, r.loja, { planoAntesDoBloqueio: null, bloqueadaEm: null });
    const ass = statusAssinatura(loja);
    showToast(ass.ativa ? '🔓 Loja desbloqueada!' : '🔓 Desbloqueada, mas o plano de antes já tinha vencido: toque em "+7 dias de teste" ou ative um plano.', 7000);
    render();
  } catch (err) { showToast(err.message); }
}

async function abrirConfig() {
  let cfg = {};
  try { cfg = (await api({ acao: 'lerConfig' })).config || {}; } catch (_) {}
  const reais = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
  const overlay = janela(`
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('⚙', 'Configurações do SaaS', 'Seu contato, preços, Guia de Lojas, mensalidades e fotos dos modelos.')}
      <div class="cfg-rolagem">
        <p class="cfg-secao ce-passo"><b>1</b> Contato e preços</p>
        <label>Seu WhatsApp de vendas/suporte (com DDD)</label>
        <input name="zap" value="${esc(cfg.whatsappSuporte || '')}" placeholder="11999999999" inputmode="tel" />
        <div class="gc-linha">
          <div><label>Preço Essencial (R$/mês)</label><input name="essencial" inputmode="decimal" value="${reais(cfg.precoEssencialCentavos)}" /></div>
          <div><label>Preço Pro (R$/mês)</label><input name="pro" inputmode="decimal" value="${reais(cfg.precoProCentavos)}" /></div>
        </div>
        <label>Comissão média dos apps de delivery (%)</label>
        <input name="pct" inputmode="numeric" value="${Number(cfg.comissaoMarketplacePct) || 20}" />
        <p class="cfg-ajuda">Usada no cálculo de economia que a loja vê.</p>
        <p class="cfg-secao ce-passo"><b>2</b> Seus dados nos Termos e na Privacidade</p>
        <p class="cfg-ajuda">Aparecem nas páginas /termos e /privacidade como responsável e contato (LGPD).</p>
        <label>Seu nome ou razão social</label>
        <input name="respNome" maxlength="100" value="${esc(cfg.responsavelNome || '')}" placeholder="Ex: Rodrigo Silva ou RH Delivery Tecnologia Ltda" />
        <div class="gc-linha">
          <div><label>CPF ou CNPJ (opcional)</label><input name="respDoc" maxlength="20" value="${esc(cfg.responsavelDoc || '')}" /></div>
          <div><label>E-mail de contato</label><input name="respEmail" type="email" maxlength="100" value="${esc(cfg.emailContato || '')}" /></div>
        </div>
        <p class="cfg-secao ce-passo"><b>3</b> 🩺 Saúde das lojas</p>
        <p class="cfg-ajuda">Quantos dias sem pedido ou sem abrir o caixa deixam a loja em 🟡 atenção e em 🔴 risco.</p>
        <div class="gc-linha">
          <div><label>🟡 Atenção a partir de (dias)</label><input name="saudeAtencao" inputmode="numeric" maxlength="2" value="${Number(cfg.saudeAtencaoDias) || 3}" /></div>
          <div><label>🔴 Risco a partir de (dias)</label><input name="saudeRisco" inputmode="numeric" maxlength="2" value="${Number(cfg.saudeRiscoDias) || 7}" /></div>
        </div>
        <div data-sem-sujo>
          <p class="cfg-secao ce-passo"><b>4</b> 🗺️ Guia de Lojas</p>
          <div id="ms-guia"></div>
          <p class="cfg-secao ce-passo"><b>5</b> 💳 Mensalidades por Pix (Mercado Pago)</p>
          <div id="ms-mp"><p class="gc-dica">Carregando...</p></div>
          <p class="cfg-secao ce-passo"><b>6</b> 📷 Fotos dos modelos (Unsplash)</p>
          <div id="ms-fotos"><p class="gc-dica">Carregando...</p></div>
          <p class="cfg-secao ce-passo"><b>7</b> Últimos pagamentos de mensalidade</p>
          <div id="ms-cobrancas"><p class="gc-dica">Carregando...</p></div>
        </div>
      </div>
      ${barraCfg()}
    </form>`);
  const ctl = ligarCfg(overlay);
  desenharGuia(overlay.querySelector('#ms-guia'), cfg.guiaLancado === true);
  desenharMercadoPago(overlay.querySelector('#ms-mp'));
  desenharCobrancas(overlay.querySelector('#ms-cobrancas'));
  desenharFotosModelos(overlay.querySelector('#ms-fotos'));
  overlay.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const centavos = (t) => { let s = String(t).replace(/R\$|\s/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = Number(s); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null; };
    const dados = {
      whatsappSuporte: f.zap.value.replace(/\D/g, ''),
      precoEssencialCentavos: centavos(f.essencial.value),
      precoProCentavos: centavos(f.pro.value),
      comissaoMarketplacePct: Math.min(50, Math.max(0, Number(f.pct.value) || 0)),
      responsavelNome: f.respNome.value.trim(),
      responsavelDoc: f.respDoc.value.trim(),
      emailContato: f.respEmail.value.trim(),
      saudeAtencaoDias: Number(f.saudeAtencao.value),
      saudeRiscoDias: Number(f.saudeRisco.value)
    };
    if (dados.precoEssencialCentavos === null || dados.precoProCentavos === null) return showToast('Preço inválido.');
    const diaOk = (n) => Number.isInteger(n) && n >= 1 && n <= 60;
    if (!diaOk(dados.saudeAtencaoDias) || !diaOk(dados.saudeRiscoDias)) { showToast('Saúde das lojas: use dias de 1 a 60.'); return; }
    if (dados.saudeRiscoDias <= dados.saudeAtencaoDias) { showToast('Saúde das lojas: o 🔴 risco precisa ser maior que a 🟡 atenção.'); f.saudeRisco.focus(); return; }
    try { await api({ acao: 'salvarConfig', config: dados }); showToast('Configurações salvas!'); saudeCfg = { atencao: dados.saudeAtencaoDias, risco: dados.saudeRiscoDias }; ctl.fechar(true); render(); }
    catch (err) { showToast(err.message); }
  };
}

// Guia de Lojas: o Master confere a página /lojas e lança para todo mundo quando quiser
function desenharGuia(box, lancado) {
  box.innerHTML = `
    <p class="gc-dica">${lancado
      ? '✅ <b>No ar para todos.</b> Clientes já veem a página de lojas e o link aparece no site.'
      : '🔒 <b>Escondido.</b> Só você (Master) vê a página. As lojas já podem ligar "Aparecer no Guia" nas configurações delas.'}</p>
    <div class="ms-botoes">
      <a class="btn-outline-sm" href="/lojas" target="_blank" rel="noopener">👀 Ver a página</a>
      <a class="btn-outline-sm" href="/lojas?simulacao" target="_blank" rel="noopener">🧪 Simulação</a>
      <button class="btn-outline-sm" type="button" data-guia>${lancado ? '⏸ Esconder de novo' : '🚀 Lançar para todos'}</button>
    </div>`;
  box.querySelector('[data-guia]').onclick = async () => {
    if (!confirm(lancado ? 'Esconder o Guia de Lojas dos clientes?' : 'Lançar o Guia de Lojas? Todos os clientes vão poder ver a página e o link aparece no site.')) return;
    try {
      const r = await api({ acao: 'guiaLancar', lancado: !lancado });
      showToast(r.lancado ? '🚀 Guia de Lojas lançado!' : 'Guia escondido.');
      desenharGuia(box, r.lancado === true);
    } catch (err) { showToast(err.message); }
  };
}

// Conta Mercado Pago do dono do SaaS: recebe as mensalidades e libera os dias sozinho
async function desenharMercadoPago(box) {
  let st = { conectado: false };
  try { st = await api({ acao: 'mpStatus' }); } catch (_) {}
  if (st.conectado) {
    box.innerHTML = `
      <div class="pix-ok">✅ <strong>Cobrança automática ligada</strong><span>Conta: ${esc(st.conta || 'Mercado Pago')}</span></div>
      <p class="gc-dica">As lojas veem "Pagar com Pix" na faixa do teste, 5 dias antes de vencer e na tela de bloqueio. Pagou → +30 dias liberados na hora.</p>
      <button class="btn-outline-sm gc-perigo" type="button" id="ms-mp-desligar">Desligar</button>`;
    box.querySelector('#ms-mp-desligar').onclick = async () => {
      if (!confirm('Desligar a cobrança automática? As lojas voltam a ver o botão do WhatsApp.')) return;
      try { await api({ acao: 'mpDesligar' }); showToast('Desligado.'); desenharMercadoPago(box); } catch (err) { showToast(err.message); }
    };
    return;
  }
  box.innerHTML = `
    <p class="gc-dica">Cole o <strong>Access Token de produção</strong> da SUA conta Mercado Pago (mercadopago.com.br/developers → Suas integrações → Criar aplicação → Credenciais de produção). Começa com <code>APP_USR-</code>.</p>
    <input id="ms-mp-token" type="password" autocomplete="off" placeholder="APP_USR-..." />
    <button class="btn-outline-sm" type="button" id="ms-mp-salvar" style="margin-top:8px;">Conectar Mercado Pago</button>`;
  box.querySelector('#ms-mp-salvar').onclick = async (e) => {
    const btn = e.currentTarget;
    const token = box.querySelector('#ms-mp-token').value.trim();
    if (!token) return showToast('Cole o Access Token.');
    btn.disabled = true;
    try { const r = await api({ acao: 'mpSalvar', token }); showToast(`Conectado: ${r.conta}`); desenharMercadoPago(box); }
    catch (err) { showToast(err.message, 6000); btn.disabled = false; }
  };
}

async function desenharCobrancas(box) {
  try {
    const { cobrancas = [] } = await api({ acao: 'cobrancas' });
    const rotulo = { aprovado: '✅ pago', pendente: '⏳ aguardando', expirado: '⌛ expirou', recusado: '🚫 recusado', estornado: '↩️ estornado (prazo retirado)', estorno_parcial: '↩️ estorno parcial', divergente: '⚠️ valor divergente' };
    box.innerHTML = cobrancas.length ? cobrancas.slice(0, 20).map(c => `
      <div class="av-linha">
        <span>${esc(c.lojaNome || c.lojaId)} · ${c.plano === 'pro' ? 'Pro' : 'Essencial'}</span>
        <span>${formatarCentavos(c.valorCentavos)}</span>
        <small>${rotulo[c.status] || esc(c.status)} ${c.pagoEm || c.criadoEm ? new Date(c.pagoEm || c.criadoEm).toLocaleDateString('pt-BR') : ''}</small>
      </div>`).join('') : '<p class="gc-dica">Nenhum pagamento ainda.</p>';
  } catch (_) { box.innerHTML = '<p class="gc-dica">Não foi possível carregar.</p>'; }
}

// ===================== Vitrine pronta: loja de demonstração para um cliente =====================
const slugDe = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

function abrirCriarLoja() {
  const lista = Object.entries(RAMOS);
  const overlay = janela(`
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('🏪', 'Criar loja para um cliente', 'Monte antes da visita. Você fica como dono provisório até "Entregar ao cliente".')}
      <div class="cfg-rolagem">
      <p class="cfg-secao ce-passo"><b>1</b> Ramo do comércio</p>
      <p class="cfg-ajuda">Define o cardápio, as cores e o visual.</p>
      <div class="ms-ramos">
        ${lista.map(([k, r]) => `<button type="button" class="ms-ramo" data-ramo="${k}" style="--cor-ramo:${r.cor};"><strong>${esc(r.nome)}</strong><span>${r.layout === 'varejo' ? 'Grade varejo' : 'Lista com foto'} · ${r.itens} itens</span></button>`).join('')}
      </div>

      <p class="cfg-secao ce-passo"><b>2</b> Nome e endereço</p>
      <label>Nome do comércio</label>
      <input name="nome" maxlength="60" placeholder="Ex: Pizzaria do Paulinho" />
      <label>Endereço do cardápio</label>
      <div class="cad-slug"><span>${esc(window.location.host)}/</span><input name="slug" maxlength="40" placeholder="pizzaria-do-paulinho" /></div>
      <div class="gc-linha">
        <div><label>WhatsApp da loja (opcional)</label><input name="zap" inputmode="tel" placeholder="11999999999" /></div>
        <div><label>Cor principal</label><input name="cor" type="color" value="#ea1d2c" style="height:42px; padding:2px;" /></div>
      </div>
      <p class="cfg-secao ce-passo"><b>3</b> Apresentação</p>
      <label>Frase de apresentação</label>
      <textarea name="desc" rows="2" maxlength="160"></textarea>
      <input type="hidden" name="ramo" value="" />

      <div class="ms-previa" id="ms-previa"></div>
      </div>
      <div class="cfg-barra"><button class="btn-primary ms-barra-cheia" type="submit">✨ Criar loja de demonstração</button></div>
    </form>`);
  const ctl = ligarCfg(overlay);
  const f = overlay.querySelector('form');
  let ramo = null;
  let slugMexido = false;

  const previa = () => {
    const r = RAMOS[ramo];
    const nome = f.nome.value.trim() || 'Nome do comércio';
    overlay.querySelector('#ms-previa').innerHTML = r ? `
      <div class="ms-previa-capa" style="background:linear-gradient(135deg, ${esc(f.cor.value)}, #111827);"></div>
      <div class="ms-previa-info"><div class="ms-previa-logo" style="background:${esc(f.cor.value)};">${esc(nome.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase())}</div>
        <div><strong>${esc(nome)}</strong><small>${esc(f.desc.value || r.descricao)}</small><small>⏱ ${esc(r.tempo)} · ${r.layout === 'varejo' ? 'grade em 2 colunas' : 'lista com foto'}</small></div></div>` : '';
  };
  overlay.querySelectorAll('[data-ramo]').forEach(b => {
    b.onclick = () => {
      ramo = b.dataset.ramo;
      overlay.querySelectorAll('[data-ramo]').forEach(x => x.classList.toggle('ativo', x === b));
      f.cor.value = RAMOS[ramo].cor;
      f.desc.value = RAMOS[ramo].descricao;
      f.ramo.value = ramo;
      previa();
      ctl.atualizar();
    };
  });
  f.nome.oninput = () => { if (!slugMexido) f.slug.value = slugDe(f.nome.value); previa(); };
  f.slug.oninput = () => { slugMexido = true; f.slug.value = slugDe(f.slug.value); };
  f.cor.oninput = previa;
  f.desc.oninput = previa;

  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!ramo) return showToast('Escolha o ramo do comércio.');
    if (f.nome.value.trim().length < 2) return showToast('Informe o nome do comércio.');
    if (f.slug.value.length < 3) return showToast('O endereço precisa ter pelo menos 3 letras.');
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Criando...';
    try {
      const r = RAMOS[ramo];
      // Fotos do banco (se já foram buscadas no Unsplash): produtos, capa e logo do ramo
      let banco = {};
      try { banco = (await api({ acao: 'lerFotos' })).fotos || {}; } catch (_) {}
      const fotos = fotosProntas(banco, 'w=600&h=600');
      const cardapio = cardapioDoRamo(ramo, fotos);
      const capa = BUSCA_RAMO[ramo] && banco[BUSCA_RAMO[ramo].capa];
      const logo = BUSCA_RAMO[ramo] && banco[BUSCA_RAMO[ramo].logo];
      const downloads = [capa, logo, ...cardapio.produtos.map(p => banco[BUSCA_FOTO[p.nome]])].filter(x => x && x.download).map(x => x.download);
      const res = await api({
        acao: 'criarLojaDemo', nome: f.nome.value.trim(), slug: f.slug.value, whatsapp: f.zap.value, cor: f.cor.value, descricao: f.desc.value.trim(), tempo: r.tempo, layout: r.layout, ramo,
        bannerUrl: capa && capa.raw ? `${capa.raw}&w=1400&h=560&fit=crop&q=70&auto=format` : null,
        logoUrl: logo && logo.raw ? `${logo.raw}&w=300&h=300&fit=crop&q=75&auto=format` : null,
        downloads
      });
      // Cardápio do ramo (o Master é dono provisório, então pode gravar)
      await setDoc(doc(db, 'lojas', res.lojaId, 'publico', 'cardapio_completo'), { ...cardapio, atualizadoEm: serverTimestamp() });
      const link = `${window.location.origin}/${res.slug}`;
      f.innerHTML = `
        ${cabecalhoCfg('✅', 'Loja criada!', esc(f.nome.value.trim()))}
        <div class="cfg-rolagem">
        <p class="cfg-dica-box">A vitrine já está no ar com o cardápio de ${esc(r.nome)}. Antes da visita, abra "Montar loja" e toque em ⚙ Configurações para colocar o logo (🎨 Aparência), ajustar preços e fotos e, se quiser, o endereço da loja (🛵 Entrega e frete).</p>
        <div class="ms-links">
          <a class="btn-primary" style="text-decoration:none; text-align:center;" href="/${esc(res.slug)}" target="_blank" rel="noopener">👀 Ver cardápio</a>
          <a class="btn-outline-sm" style="text-decoration:none; text-align:center;" href="/${esc(res.slug)}/painel" target="_blank" rel="noopener">🛠 Montar loja (logo, preços, fotos)</a>
          <a class="btn-outline-sm" style="text-decoration:none; text-align:center;" href="/demo?loja=${esc(res.slug)}" target="_blank" rel="noopener">🎬 Simular entrega desta loja</a>
          <button class="btn-outline-sm" type="button" id="ms-copiar">📋 Copiar link: ${esc(link)}</button>
        </div>
        </div>
        <div class="cfg-barra"><button class="btn-primary ms-barra-cheia" type="button" data-fechar>Fechar</button></div>`;
      f.querySelector('#ms-copiar').onclick = async () => { try { await navigator.clipboard.writeText(link); showToast('Link copiado!'); } catch (_) { showToast(link, 8000); } };
      f.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = () => { overlay.remove(); iniciarMaster(); }; });
    } catch (err) {
      showToast(err.message, 6000);
      btn.disabled = false; btn.textContent = '✨ Criar loja de demonstração';
    }
  };
}

function abrirTransferir(loja) {
  if (!loja) return;
  const overlay = janela(`
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('🤝', 'Entregar ao cliente', esc(loja.nome))}
      <div class="cfg-rolagem">
      <p class="cfg-dica-box">O cliente vira o dono da loja e os <strong>${DIAS_TESTE} dias de teste grátis começam agora</strong>. Se ele ainda não tem login, o sistema cria um com senha provisória. Você sai da equipe da loja.</p>
      <label>Nome do dono</label>
      <input name="nome" maxlength="60" placeholder="Ex: Paulo Souza" />
      <label>E-mail do dono (será o login dele)</label>
      <input name="email" type="email" placeholder="cliente@email.com" />
      </div>
      <div class="cfg-barra"><button class="btn-primary ms-barra-cheia" type="submit">🤝 Entregar a loja</button></div>
    </form>`);
  ligarCfg(overlay);
  const f = overlay.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!f.email.value.trim()) return showToast('Informe o e-mail do cliente.');
    if (!confirm(`Entregar "${loja.nome}" para ${f.email.value.trim()}? Você deixa de ser dono desta loja.`)) return;
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Entregando...';
    try {
      const r = await api({ acao: 'transferirLoja', lojaId: loja.id, email: f.email.value.trim(), nomeDono: f.nome.value.trim() });
      const painel = `${window.location.origin}/${r.slug || loja.slug}/painel`;
      const texto = `Olá${f.nome.value.trim() ? `, ${f.nome.value.trim().split(/\s+/)[0]}` : ''}! Sua loja "${loja.nome}" está pronta 🎉\nCardápio para os clientes: ${window.location.origin}/${r.slug || loja.slug}\nSeu painel: ${painel}\nLogin: ${r.email}${r.senhaProvisoria ? `\nSenha provisória: ${r.senhaProvisoria}\n(Troque em "Entrar" → "Esqueci minha senha".)` : '\nEntre com a senha que você já usa.'}\nSão ${DIAS_TESTE} dias grátis com tudo liberado!`;
      const zap = String(loja.whatsapp || '').replace(/\D/g, '');
      f.innerHTML = `
        ${cabecalhoCfg('✅', 'Loja entregue!', esc(loja.nome))}
        <div class="cfg-rolagem">
        <p>Login: <strong>${esc(r.email)}</strong></p>
        ${r.senhaProvisoria ? `<p>Senha provisória: <strong class="ms-senha">${esc(r.senhaProvisoria)}</strong></p><p class="gc-dica">Mostre ao cliente agora ou mande pelo WhatsApp. Ele pode trocar em "Entrar" → "Esqueci minha senha".</p>` : '<p class="gc-dica">Esse e-mail já tinha login: o cliente entra com a senha que já usa.</p>'}
        <div class="ms-links">
          ${zap ? `<a class="btn-primary btn-whats" style="text-decoration:none; text-align:center;" href="https://wa.me/${zap.startsWith('55') ? zap : '55' + zap}?text=${encodeURIComponent(texto)}" target="_blank" rel="noopener">📲 Enviar acesso no WhatsApp</a>` : ''}
          <button class="btn-outline-sm" type="button" id="ms-copiar-acesso">📋 Copiar mensagem de acesso</button>
        </div>
        </div>
        <div class="cfg-barra"><button class="btn-primary ms-barra-cheia" type="button" data-fechar>Fechar</button></div>`;
      f.querySelector('#ms-copiar-acesso').onclick = async () => { try { await navigator.clipboard.writeText(texto); showToast('Mensagem copiada!'); } catch (_) { showToast('Não deu para copiar.'); } };
      f.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = () => { overlay.remove(); iniciarMaster(); }; });
    } catch (err) {
      showToast(err.message, 6000);
      btn.disabled = false; btn.textContent = '🤝 Entregar a loja';
    }
  };
}

// ===================== Fotos dos modelos (Unsplash) =====================
// banco = { termo: { raw, autor, link, download } } → { termo: { url, autor, link } } no tamanho pedido
function fotosProntas(banco, tamanho) {
  const out = {};
  Object.entries(banco).forEach(([t, f]) => {
    if (f && f.raw) out[t] = { url: `${f.raw}&${tamanho}&fit=crop&q=70&auto=format`, autor: f.autor || '', link: f.link ? `${f.link}?utm_source=delivery_pro&utm_medium=referral` : '' };
  });
  return out;
}

async function desenharFotosModelos(box) {
  let r;
  try { r = await api({ acao: 'lerFotos' }); } catch (err) { box.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; return; }
  const todas = buscasDosModelos();
  const prontas = todas.filter(t => r.fotos[t] && (r.fotos[t].raw || r.fotos[t].vazio));
  const comFoto = todas.filter(t => r.fotos[t] && r.fotos[t].raw).length;
  const faltam = todas.filter(t => !prontas.includes(t));
  if (!r.temChave) {
    box.innerHTML = `<p class="gc-dica">Para as lojas de demonstração já nascerem com fotos, coloque a "Chave de acesso" do Unsplash no Cloudflare: <strong>Workers e Pages → delivery-pro → Configurações → Variáveis e segredos → Adicionar</strong>, tipo <strong>Segredo</strong>, nome <code>UNSPLASH_ACCESS_KEY</code>.</p>`;
    return;
  }
  box.innerHTML = `
    <div class="ms-fotos-barra"><div style="width:${Math.round((prontas.length / todas.length) * 100)}%"></div></div>
    <p class="gc-dica"><strong>${comFoto} de ${todas.length}</strong> fotos prontas. ${faltam.length ? 'O Unsplash grátis libera cerca de 50 buscas por hora: toque abaixo, e se pedir para esperar, volte em 1 hora.' : '✅ Todas as fotos estão prontas! As próximas lojas de demonstração já nascem com fotos.'}</p>
    ${faltam.length ? '<button class="btn-outline-sm" type="button" id="ms-buscar-fotos">📷 Buscar fotos agora</button>' : ''}
    ${comFoto ? '<button class="btn-outline-sm" type="button" id="ms-ver-fotos">👀 Ver as fotos por ramo e categoria</button>' : ''}
    <p class="gc-dica" style="font-size:12px;">Fotos gratuitas do <a href="https://unsplash.com/?utm_source=delivery_pro&utm_medium=referral" target="_blank" rel="noopener">Unsplash</a>, com crédito ao fotógrafo no cardápio.</p>`;
  const ver = box.querySelector('#ms-ver-fotos');
  if (ver) ver.onclick = () => abrirGaleria(r.fotos);
  const btn = box.querySelector('#ms-buscar-fotos');
  if (btn) btn.onclick = async () => {
    btn.disabled = true; btn.textContent = 'Buscando fotos... (até 1 minuto)';
    try {
      const res = await api({ acao: 'buscarFotos', termos: faltam.slice(0, 40) });
      showToast(res.limite ? `+${res.feitas} fotos. O Unsplash pediu uma pausa: volte em 1 hora para continuar.` : `+${res.feitas} fotos prontas!`, 6000);
    } catch (err) { showToast(err.message, 6000); }
    desenharFotosModelos(box);
  };
}

// Galeria: mostra em qual ramo e categoria cada foto do banco vai entrar
function abrirGaleria(banco) {
  const fotos = fotosProntas(banco, 'w=200&h=200');
  const mini = (f, legenda, largo) => `<figure class="ms-gal-item${largo ? ' largo' : ''}">${f ? `<img src="${esc(f.url)}" alt="" loading="lazy" />` : '<span>sem foto ainda</span>'}<figcaption>${esc(legenda)}</figcaption></figure>`;
  const overlay = janela(`
    <div class="card gc-form cfg-janela" role="dialog" aria-modal="true">
      ${cabecalhoCfg('📷', 'Fotos dos modelos', 'Em qual ramo e categoria cada foto entra')}
      <div class="cfg-rolagem">
      <p class="cfg-dica-box">Estas fotos entram sozinhas nas lojas de demonstração: ao <strong>criar</strong> uma loja nova, ou tocando em <strong>📷 Colocar fotos</strong> numa loja de demonstração que já existe.</p>
      ${Object.keys(BUSCA_RAMO).map(ramo => {
        const c = cardapioDoRamo(ramo, fotos);
        if (!c) return '';
        return `<details class="ms-gal-ramo"><summary><strong>${esc(RAMOS[ramo] ? RAMOS[ramo].nome : ramo)}</strong> <span class="gc-dica">${c.produtos.filter(p => p.imagemUrl).length} de ${c.produtos.length} produtos com foto</span></summary>
          <div class="ms-gal-grade">${mini(fotos[BUSCA_RAMO[ramo].capa], 'Capa', true)}${mini(fotos[BUSCA_RAMO[ramo].logo], 'Logo')}</div>
          ${c.categorias.map(cat => `<h4 class="gc-subtitulo">${esc(cat.nome)}</h4><div class="ms-gal-grade">${c.produtos.filter(p => p.categoriaId === cat.id).map(p => mini(p.imagemUrl ? { url: p.imagemUrl } : null, p.nome)).join('')}</div>`).join('')}
        </details>`;
      }).join('')}
      </div>
    </div>`, { largura: 720 });
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
}

// Coloca as fotos do banco numa loja de demonstração que já existe (só onde não tem foto)
async function colocarFotos(loja, btn) {
  if (!loja) return;
  if (!loja.ramo || !BUSCA_RAMO[loja.ramo]) { showToast('Esta loja não tem ramo de modelo, então não sei quais fotos usar.', 6000); return; }
  const original = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '<span class="cfg-icone" aria-hidden="true">⏳</span><span><strong>Colocando fotos...</strong></span>';
  try {
    const banco = (await api({ acao: 'lerFotos' })).fotos || {};
    const fotos = fotosProntas(banco, 'w=600&h=600');
    if (!Object.keys(fotos).length) throw new Error('O banco de fotos está vazio. Vá em ⚙ Configurações → Buscar fotos.');
    const ref = doc(db, 'lojas', loja.id, 'publico', 'cardapio_completo');
    const snap = await getDoc(ref);
    let novas = 0;
    const downloads = [];
    if (snap.exists()) {
      const c = snap.data();
      (c.produtos || []).forEach(p => {
        const termo = BUSCA_FOTO[p.nome];
        if (p.imagemUrl || !termo || !fotos[termo]) return;
        p.imagemUrl = fotos[termo].url;
        p.imagemCredito = { autor: fotos[termo].autor, link: fotos[termo].link };
        if (banco[termo].download) downloads.push(banco[termo].download);
        novas++;
      });
      if (novas) await setDoc(ref, { ...c, atualizadoEm: serverTimestamp() });
    }
    const capa = banco[BUSCA_RAMO[loja.ramo].capa], logo = banco[BUSCA_RAMO[loja.ramo].logo];
    [capa, logo].forEach(x => { if (x && x.download) downloads.push(x.download); });
    const r = await api({
      acao: 'fotosLojaDemo', lojaId: loja.id, downloads,
      bannerUrl: capa && capa.raw ? `${capa.raw}&w=1400&h=560&fit=crop&q=70&auto=format` : null,
      logoUrl: logo && logo.raw ? `${logo.raw}&w=300&h=300&fit=crop&q=75&auto=format` : null
    });
    showToast(`✅ ${novas} foto(s) de produto${r.capa ? ', capa' : ''}${r.logo ? ' e logo' : ''} colocadas. Abra o cardápio para ver.`, 6000);
  } catch (err) { showToast(err.message, 6000); }
  btn.disabled = false; btn.innerHTML = original;
}

// Exclui a loja de vez (pede para digitar o endereço, para não apagar sem querer)
function abrirExcluir(loja) {
  if (!loja) return;
  const alvo = loja.slug || loja.nome;
  const overlay = janela(`
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('🗑', 'Excluir loja', esc(loja.nome))}
      <div class="cfg-rolagem">
      <p>Isso apaga <strong>de vez</strong> tudo da loja: cardápio, pedidos, clientes, caixa e fechamentos, equipe, motoboys, mesas, contas, relatórios, fotos e o endereço <strong>/${esc(loja.slug || '')}</strong>. <strong>Não tem como desfazer.</strong></p>
      <p style="font-size:.9em;color:var(--text-muted)">Os <strong>logins (e-mail e senha)</strong> do dono e da equipe desta loja <strong>também são apagados</strong>. Quem também trabalha em outra loja e o seu login de Master continuam.</p>
      ${loja.demo ? '' : '<div class="pedido-aviso">⚠ Esta loja já pertence a um cliente. O dono perde o acesso ao cardápio e ao painel.</div>'}
      <label>Para confirmar, digite: <strong>${esc(alvo)}</strong></label>
      <input name="conf" autocomplete="off" autocapitalize="none" />
      </div>
      <div class="cfg-barra">
        <button class="btn-outline-sm" type="button" data-fechar>Cancelar</button>
        <button class="btn-primary ms-btn-perigo" type="submit">🗑 Excluir de vez</button>
      </div>
    </form>`);
  const f = overlay.querySelector('form');
  overlay.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = () => overlay.remove(); });
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.conf.value.trim().toLowerCase() !== String(alvo).toLowerCase()) { showToast('O texto não confere. Digite exatamente: ' + alvo, 5000); return; }
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Excluindo...';
    try {
      // O servidor apaga em partes: repete sozinho até terminar (loja grande leva mais vezes)
      let total = 0, r = null;
      for (let parte = 1; parte <= 200; parte++) {
        r = await api({ acao: 'excluirLoja', lojaId: loja.id, confirmar: f.conf.value.trim() });
        total += Number(r && r.apagados) || 0;
        if (!r || r.terminou !== false) break;
        btn.textContent = `Excluindo... ${total} itens`;
      }
      if (r && r.terminou === false) {
        showToast(`Loja muito grande: ${total} itens apagados. Toque em "Excluir de vez" de novo para continuar.`, 8000);
        btn.disabled = false; btn.textContent = '🗑 Continuar excluindo';
        return;
      }
      lojas = lojas.filter(l => l.id !== loja.id);
      overlay.remove();
      showToast(`Loja excluída.${r && r.loginsApagados ? ` ${r.loginsApagados} login(s) apagado(s).` : ''}`, 6000);
      render();
    } catch (err) { showToast(err.message, 6000); btn.disabled = false; btn.textContent = '🗑 Excluir de vez'; }
  };
}

// ===================== 🆘 Suporte remoto: ver o painel da loja (só leitura) =====================
const NOME_STATUS = { aguardando_pagamento: '⏳ Aguardando Pix', agendado: '📅 Agendado', novo: '🆕 Novo', preparo: '👨‍🍳 Em preparo', pronto: '✅ Pronto', entrega: '🛵 Em rota', concluido: '✔ Concluído', cancelado: '✖ Cancelado', ocorrencia: '⚠ Ocorrência' };
const NOME_PAPEL = { dono: 'Dono', balcao: 'Balcão', cozinha: 'Cozinha', garcom: 'Garçom' };
const NOME_FRETE = { fixo: 'Taxa fixa', faixas: 'Por distância (faixas)', km: 'Por km', bairro: 'Por bairro', gratis: 'Grátis', texto: 'Texto livre', nenhum: '⚠ Não configurado' };

// Modo "Pode mexer": abre o painel de verdade da loja (o acesso temporário de dono já foi dado pelo servidor)
function abrirSessaoSuporte(loja) {
  if (!loja) return;
  if (modosSuporte[loja.id] === 'mexer' && loja.slug) { location.href = `/${encodeURIComponent(loja.slug)}/painel`; return; }
  abrirSuporte(loja);
}
async function abrirSuporte(loja) {
  if (!loja) return;
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `
    <div class="card gc-form cfg-janela ms-sup-card" role="dialog" aria-modal="true">
      <div class="cfg-cab"><span class="cfg-ic" aria-hidden="true">👀</span><div class="cfg-tit"><h3>${esc(loja.nome)}</h3><small data-ate>Só ver: você não consegue mudar nada.</small></div><button class="cfg-x" type="button" data-fechar aria-label="Fechar">✕</button></div>
      <div class="cfg-rolagem">
      <div class="ms-sup-ferr"><button class="btn-outline-sm" type="button" data-recarregar>↻ Atualizar</button><button class="btn-outline-sm gc-perigo" type="button" data-encerrar>Encerrar suporte</button></div>
      <div class="rl-periodos ms-sup-abas">
        <button type="button" class="rl-chip ativo" data-aba="resumo">📋 Resumo</button>
        <button type="button" class="rl-chip" data-aba="pedidos">📦 Pedidos</button>
        <button type="button" class="rl-chip" data-aba="cardapio">🍔 Cardápio</button>
        <button type="button" class="rl-chip" data-aba="caixa">💰 Caixa e equipe</button>
      </div>
      <div data-corpo><p class="gc-dica">Carregando...</p></div>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const corpo = ov.querySelector('[data-corpo]');
  let d = null, aba = 'resumo';
  // Presença: o dono vê que você está online e em qual aba (a cada 15 s e ao trocar de aba)
  const presenca = (extra = {}) => api({ acao: 'suportePresenca', lojaId: loja.id, aba, ...extra }).catch(err => { if (err.status === 403) { clearInterval(batida); corpo.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; delete suportes[loja.id]; render(); } });
  const batida = setInterval(() => { if (!ov.isConnected) return clearInterval(batida); if (!document.hidden) presenca(); }, 15000);
  ov.querySelector('[data-fechar]').onclick = () => { clearInterval(batida); presenca({ saiu: true }); ov.remove(); };
  ov.querySelector('[data-encerrar]').onclick = async () => {
    clearInterval(batida);
    try { await api({ acao: 'suporteSair', lojaId: loja.id }); } catch (_) {}
    delete suportes[loja.id]; ov.remove(); render(); showToast('Sessão de suporte encerrada.');
  };
  const reais = (c) => formatarCentavos(Number(c) || 0);
  const horaMs = (ms) => (ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
  const sim = (b) => (b ? '✅ Sim' : '— Não');
  const linha = (rot, val) => `<div class="tr-linha"><span>${rot}</span><strong>${val}</strong></div>`;

  const telas = {
    resumo() {
      const l = d.loja;
      const avisos = [];
      if (!l.assinaturaAtiva) avisos.push('🔴 Assinatura vencida ou bloqueada: a loja não recebe pedidos online.');
      if (l.aberta === false) avisos.push(`🔒 A loja aparece fechada para os clientes (${esc(l.situacaoTexto || 'fechada')}).`);
      if (l.pausada) avisos.push('⏸ Os pedidos estão pausados.');
      if (!l.temHorarios) avisos.push('🕒 Sem horários cadastrados.');
      if (l.frete === 'nenhum') avisos.push('🛵 Taxa de entrega não configurada.');
      if (!l.temLocalizacao) avisos.push('📍 Endereço da loja não marcado no mapa (frete por distância não funciona).');
      if (!d.cardapio.produtos.length) avisos.push('🍔 Cardápio vazio.');
      if (d.cardapio.produtos.some(p => p.incompleto)) avisos.push('🧾 Há produtos com cadastro incompleto.');
      if (!l.caixaAberto) avisos.push('💰 O caixa está fechado.');
      if (!d.entregadores.length && l.modoOperacao !== 'retirada') avisos.push('🛵 Nenhum entregador cadastrado.');
      return `
        ${avisos.length ? `<div class="ms-sup-avisos"><strong>Pontos para olhar</strong><ul>${avisos.map(a => `<li>${a}</li>`).join('')}</ul></div>` : '<p class="gc-dica">✅ Nada fora do normal à primeira vista.</p>'}
        ${linha('Plano', `${esc(l.plano || '—')}${l.emTeste ? ' (teste)' : ''}${l.vence ? ` · vence ${new Date(l.vence).toLocaleDateString('pt-BR')}` : ''}`)}
        ${linha('Situação para o cliente', l.aberta == null ? '—' : l.aberta ? '🟢 Aberta' : `🔴 ${esc(l.situacaoTexto || 'Fechada')}`)}
        ${linha('Modo de hoje', esc(l.modoOperacao === 'retirada' ? 'Só retirada' : l.modoOperacao || 'Entrega e retirada'))}
        ${linha('Taxa de entrega', esc(NOME_FRETE[l.frete] || l.frete))}
        ${linha('Pedido mínimo', l.pedidoMinimoCentavos ? reais(l.pedidoMinimoCentavos) : '—')}
        ${linha('Tempo de preparo', esc(l.tempoPreparo || '—'))}
        ${linha('Pix automático', sim(l.pixAutomatico))}
        ${linha('Salão e mesas', l.salao ? `✅ ${l.mesas} mesa(s)` : '— Não')}
        ${linha('Cartão fidelidade', sim(l.fidelidade))}
        ${linha('Guia de Lojas', sim(l.guia))}
        ${linha('Estrelas', l.estrelas ? `⭐ ${String(l.estrelas).replace('.', ',')} (${l.avaliacoes})` : `🆕 ${l.avaliacoes} avaliação(ões)`)}
        ${l.slug ? `<p style="margin-top:10px;"><a class="btn-outline-sm" href="/${esc(l.slug)}" target="_blank" rel="noopener" style="text-decoration:none;">🔗 Abrir o cardápio da loja</a></p>` : ''}`;
    },
    pedidos() {
      if (!d.pedidos.length) return '<p class="gc-dica">Nenhum pedido nas últimas 48 horas.</p>';
      const abertos = d.pedidos.filter(p => ['aguardando_pagamento', 'agendado', 'novo', 'preparo', 'pronto', 'entrega'].includes(p.status));
      return `<p class="gc-dica">Últimas 48 horas: ${d.pedidos.length} pedido(s), ${abertos.length} em andamento. Só o primeiro nome do cliente.</p>
        <div class="ms-sup-tabela">${d.pedidos.map(p => `
          <div class="ms-sup-ped">
            <strong>#${esc(String(p.numero || '—'))}</strong>
            <span>${esc(NOME_STATUS[p.status] || p.status || '—')}</span>
            <span>${reais(p.totalCentavos)} · ${esc(p.forma || '—')}${p.pagamentoStatus ? ` (${esc(p.pagamentoStatus)})` : ''}</span>
            <small>${horaMs(p.criadoEmMs)} · ${esc(p.mesa ? `Mesa ${p.mesa}` : p.tipoEntrega || p.origem || '—')}${p.temMotoboy ? ' · 🛵 com motoboy' : ''}${p.cliente ? ` · ${esc(p.cliente)}` : ''}</small>
          </div>`).join('')}</div>`;
    },
    cardapio() {
      const { categorias, produtos } = d.cardapio;
      if (!produtos.length) return '<p class="gc-dica">Cardápio vazio.</p>';
      const grupos = [...categorias.map(c => ({ nome: c.nome, itens: produtos.filter(p => p.categoriaId === c.id) })), { nome: 'Sem categoria', itens: produtos.filter(p => !categorias.some(c => c.id === p.categoriaId)) }].filter(g => g.itens.length);
      return `<p class="gc-dica">${produtos.length} produto(s) em ${categorias.length} categoria(s). Sem foto: ${produtos.filter(p => !p.foto).length}.</p>
        ${grupos.map(g => `<h4 class="gc-subtitulo">${esc(g.nome)} <small>(${g.itens.length})</small></h4>${g.itens.map(p => `
          <div class="tr-linha"><span>${p.foto ? '' : '🚫📷 '}${esc(p.nome)}${p.incompleto ? ' <small>(incompleto)</small>' : ''}${p.controlarEstoque ? ` <small>· estoque ${p.estoque}</small>` : ''}</span><strong>${reais(p.precoCentavos)}</strong></div>`).join('')}`).join('')}`;
    },
    caixa() {
      return `<h4 class="gc-subtitulo">💰 Caixas abertos</h4>
        ${d.turnos.length ? d.turnos.map(t => `<div class="tr-linha"><span>${esc(t.caixa)}${t.numeroTurno ? ` · turno #${t.numeroTurno}` : ''} · ${esc(t.operador || '—')}<br/><small>aberto ${horaMs(t.abertoEmMs)} · ${t.movimentos} movimento(s)</small></span><strong>fundo ${reais(t.fundoTrocoCentavos)}</strong></div>`).join('') : '<p class="gc-dica">Nenhum caixa aberto.</p>'}
        <h4 class="gc-subtitulo">👥 Equipe</h4>
        ${d.equipe.length ? d.equipe.map(e => `<div class="tr-linha"><span>${esc(e.nome || '—')}</span><strong>${esc(NOME_PAPEL[e.papel] || e.papel)}${e.gerente ? ' (gerente)' : ''}</strong></div>`).join('') : '<p class="gc-dica">—</p>'}
        <h4 class="gc-subtitulo">🛵 Entregadores</h4>
        ${d.entregadores.length ? d.entregadores.map(e => `<div class="tr-linha"><span>${esc(e.nome || '—')}</span></div>`).join('') : '<p class="gc-dica">Nenhum entregador cadastrado.</p>'}`;
    }
  };
  const desenhar = () => { corpo.innerHTML = d ? telas[aba]() : '<p class="gc-dica">Carregando...</p>'; };
  ov.querySelectorAll('[data-aba]').forEach(b => { b.onclick = () => { aba = b.dataset.aba; ov.querySelectorAll('[data-aba]').forEach(x => x.classList.toggle('ativo', x === b)); desenhar(); presenca(); }; });
  const carregar = async () => {
    corpo.innerHTML = '<p class="gc-dica">Carregando...</p>';
    try {
      d = await api({ acao: 'suporteVer', lojaId: loja.id, aba });
      suportes[loja.id] = d.ateMs;
      ov.querySelector('[data-ate]').textContent = `Só ver · o dono vê que você está aqui · sessão até ${new Date(d.ateMs).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
      desenhar();
    } catch (err) {
      corpo.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`;
      if (err.status === 403) { clearInterval(batida); delete suportes[loja.id]; render(); }
    }
  };
  ov.querySelector('[data-recarregar]').onclick = carregar;
  carregar();
}
