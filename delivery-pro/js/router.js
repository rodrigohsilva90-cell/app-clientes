import { auth, db, showToast, lerRapido, esc, pacoteVitrine, deDadosDoPacote } from './config.js';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
// Cada tela baixa só o código dela (o cliente não precisa baixar o painel do balcão, do motoboy ou do Master)
const telas = {
  vitrine: () => import('./vitrine.js'),
  balcao: () => import('./balcao.js'),
  motoboy: () => import('./motoboy.js'),
  acompanhar: () => import('./acompanhar.js'),
  cadastro: () => import('./cadastro.js'),
  master: () => import('./master.js')
};
const iniciarVitrine = async (...a) => (await telas.vitrine()).iniciarVitrine(...a);
const iniciarBalcao = async (...a) => (await telas.balcao()).iniciarBalcao(...a);
const iniciarMotoboy = async (...a) => (await telas.motoboy()).iniciarMotoboy(...a);
const iniciarAcompanhamento = async (...a) => (await telas.acompanhar()).iniciarAcompanhamento(...a);
const abrirCadastroLoja = async (...a) => (await telas.cadastro()).abrirCadastroLoja(...a);
const iniciarMaster = async (...a) => (await telas.master()).iniciarMaster(...a);
import { aplicarTema } from './tema.js';
import { ligarOlhoSenha } from './ui.js';
import { recursoLiberado } from './plano.js';
try { ligarOlhoSenha(); } catch (e) { console.warn('olho senha', e); }

// 1. Registro do Service Worker com atualização segura
// A versão nova fica esperando. Só troca quando: (a) o app acabou de abrir (nada em andamento) ou
// (b) a pessoa toca em "Atualizar" e não há venda no carrinho do caixa, janela aberta nem entrega em rota.
const carregadoEm = Date.now();
function motivoParaEsperar() {
  if (typeof window.__pdvPodeAtualizar === 'function' && !window.__pdvPodeAtualizar()) return 'Termine ou cancele a venda atual (carrinho vazio) para atualizar. Pode deixar para a troca de turno.';
  if (document.querySelector('.gc-overlay, .pdv-modal, [role="dialog"], div[style*="inset:0"]')) return 'Feche a janela aberta e toque em Atualizar de novo.';
  if (AppState.entregaAtiva) return 'Termine a entrega em rota para atualizar.';
  return '';
}
if ('serviceWorker' in navigator) {
  let pediuAtualizar = false;
  let esperando = null;
  const aplicar = () => {
    if (!esperando) { window.location.reload(); return; }
    pediuAtualizar = true;
    esperando.postMessage({ tipo: 'ATUALIZAR_AGORA' });
    setTimeout(() => { if (pediuAtualizar) window.location.reload(); }, 4000); // plano B se o aviso de troca não chegar
  };
  const mostrarAviso = (sw) => {
    esperando = sw;
    // Acabou de abrir e não tem nada em andamento: atualiza sozinho, sem perguntar
    // (o motoboy que reabriu o app no meio da rota também não: as entregas ainda estão chegando do servidor)
    let emRota = false;
    try { emRota = localStorage.getItem('dp_motoboy_em_rota') === '1' && /\/motoboy/.test(location.pathname); } catch (_) {}
    if (Date.now() - carregadoEm < 10000 && !motivoParaEsperar() && !emRota) { aplicar(); return; }
    const banner = document.getElementById('sw-update-banner');
    if (!banner) return;
    banner.querySelector('span').textContent = document.body.classList.contains('pdv-aberto') ? 'Nova versão disponível • Atualizar na troca de turno' : 'Nova versão disponível';
    banner.classList.remove('hidden');
  };
  // Troca de turno (caixa fechado): se há versão nova esperando, o aviso discreto volta a aparecer. Nunca recarrega sozinho.
  window.addEventListener('dp:turno-fechado', () => {
    if (!esperando) return;
    const banner = document.getElementById('sw-update-banner');
    if (!banner) return;
    banner.querySelector('span').textContent = 'Caixa fechado: boa hora para atualizar o app';
    banner.classList.remove('hidden');
  });
  // Motoboy terminou a rota (bag vazia): se há versão nova esperando, o aviso discreto aparece. Nunca recarrega sozinho.
  window.addEventListener('dp:rota-livre', () => {
    if (!esperando) return;
    const banner = document.getElementById('sw-update-banner');
    if (!banner) return;
    banner.querySelector('span').textContent = 'Rota concluída: boa hora para atualizar o app';
    banner.classList.remove('hidden');
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (pediuAtualizar) { pediuAtualizar = false; window.location.reload(); }
  });
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      if (reg.waiting && navigator.serviceWorker.controller) mostrarAviso(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) mostrarAviso(newWorker);
        });
      });
      // Caixa e motoboy ficam abertos o dia todo: procura versão nova a cada 30 min
      setInterval(() => { reg.update().catch(() => {}); }, 30 * 60 * 1000);
    } catch (err) {
      console.warn('SW falhou:', err);
    }
  });

  document.getElementById('btn-sw-reload')?.addEventListener('click', () => {
    const motivo = motivoParaEsperar();
    if (motivo) { showToast(motivo, 6000); return; }
    aplicar();
  });
}

// 2. Estado Global da Sessão
export const AppState = {
  user: null,
  userProfile: null,
  slug: null,
  lojaId: null,
  lojaDados: null,
  modoAtual: 'cliente', // 'cliente' | 'balcao' | 'motoboy' | 'master'
  entregaAtiva: false   // Trava troca de perfil enquanto motoboy está em rota
};

// Descobre o modo pela URL logo no início (antes do login responder), para o topo já nascer certo
const NOMES_MODO = { cliente: 'Modo Cliente', balcao: 'Modo Balcão', cozinha: 'Modo separador', garcom: 'Modo Garçom', motoboy: 'Modo Entregador', master: 'Modo Master' };
function modoDaUrl() {
  const partes = window.location.pathname.split('/').filter(Boolean);
  if (partes[0] === 'master') return 'master';
  if (partes[1] === 'painel' || partes[1] === 'pdv') return 'balcao';
  if (partes[1] === 'motoboy') return 'motoboy';
  if (partes[1] === 'cozinha' || partes[1] === 'kds') return 'cozinha';
  if (partes[1] === 'garcom') return 'garcom';
  return 'cliente';
}
AppState.modoAtual = modoDaUrl();
const badgeModo = document.getElementById('topbar-badge');
if (badgeModo) badgeModo.textContent = NOMES_MODO[AppState.modoAtual];

// 3. Captura parâmetro ?ref= de parceiros comerciais por 30 dias
function capturarIndicacaoParceiro() {
  const params = new URLSearchParams(window.location.search);
  const ref = params.get('ref');
  if (ref) {
    localStorage.setItem('saas_parceiro_ref', JSON.stringify({
      parceiroId: ref,
      expiraEm: Date.now() + 30 * 24 * 60 * 60 * 1000
    }));
  }
}

// 4. Resolve a rota atual pela URL (ex: /, /master, /pizzariadoze, /pizzariadoze/painel)
async function resolverRota() {
  capturarIndicacaoParceiro();
  const pathParts = window.location.pathname.split('/').filter(Boolean);
  const root = document.getElementById('app-root');

  // Termos de Uso e Política de Privacidade
  if (pathParts.length === 1 && (pathParts[0] === 'termos' || pathParts[0] === 'privacidade')) {
    const { renderizarDocumento } = await import('./termos.js');
    return renderizarDocumento(root, pathParts[0]);
  }

  // Guia de Lojas (todas as lojas que quiseram aparecer)
  if (pathParts.length === 1 && pathParts[0] === 'lojas') {
    const { renderizarGuia } = await import('./guia.js');
    return renderizarGuia(root);
  }

  // Simulador de rota (só Master)
  if (pathParts.length === 1 && pathParts[0] === 'demo') {
    const { iniciarDemo } = await import('./demo.js');
    return iniciarDemo(root);
  }

  // Rota Master SaaS
  if (pathParts[0] === 'master') {
    AppState.modoAtual = 'master';
    return iniciarMaster();
  }

  // Landing Page SaaS (sem slug na URL)
  if (pathParts.length === 0) {
    return renderizarLandingSaaS(root);
  }

  // Vitrine ou Painel de uma Loja específica
  const slug = pathParts[0].toLowerCase();
  let subRota = pathParts[1] || 'vitrine';
  if (subRota === 'kds') subRota = 'cozinha'; // /loja/kds = mesma tela da cozinha
  // A trava do Modo Caixa (pdv_kiosk_lock) é ligada pelo PDV só para o operador preso no caixa
  // e desligada na saída com PIN. Não limpar aqui: recarregar a página não pode destravar.
  AppState.slug = slug;
  // Começa a baixar o código da tela já, junto com os dados da loja (não um depois do outro)
  (['painel', 'cozinha', 'pdv', 'garcom'].includes(subRota) ? telas.balcao() : subRota === 'motoboy' ? telas.motoboy() : subRota === 'pedido' ? telas.acompanhar() : telas.vitrine()).catch(() => {});

  // Atualiza manifest dinâmico por loja
  const manifestLink = document.getElementById('pwa-manifest');
  // Na tela de um pedido, o app instalado (iPhone) já abre nesse pedido
  const pedidoNaUrl = subRota === 'pedido' && /^[A-Za-z0-9_]{8,100}$/.test(pathParts[2] || '') ? pathParts[2] : null;
  if (manifestLink) manifestLink.href = `/${slug}/manifest.webmanifest${pedidoNaUrl ? `?pedido=${pedidoNaUrl}` : ''}`;

  try {
    // O servidor já manda o código da loja junto com a página: economiza uma ida ao banco
    const meta = document.querySelector('meta[name="loja-id"]');
    if (meta && meta.dataset.slug === slug && /^[A-Za-z0-9_-]{2,80}$/.test(meta.content)) {
      AppState.lojaId = meta.content;
    } else {
      const slugSnap = await getDoc(doc(db, 'slugs', slug));
      if (!slugSnap.exists() || !slugSnap.data().ativo) {
        root.innerHTML = `<div class="card"><img class="logo-rh-completo" src="/marca/logo-rh.webp" alt="RH Delivery" width="65" height="100" /><h2>Loja não encontrada ou temporariamente indisponível.</h2></div>`;
        return;
      }
      AppState.lojaId = slugSnap.data().lojaId;
    }
    const equipeRapido = ['painel', 'cozinha', 'motoboy', 'pdv', 'garcom'].includes(subRota);
    // ⚡ Vitrine: usa o pacote que o servidor já mandou (loja + cardápio), sem abrir a conexão com o Firebase
    const pacote = subRota === 'vitrine' ? await pacoteVitrine(slug) : null;
    const lojaDoPacote = pacote && pacote.lojaId === AppState.lojaId ? deDadosDoPacote(pacote.loja) : null;
    AppState.pacoteVitrine = lojaDoPacote ? pacote : null;
    const lojaSnap = lojaDoPacote ? { exists: () => true, data: () => lojaDoPacote } : equipeRapido
      ? await lerRapido(doc(db, 'lojas', AppState.lojaId), (novo) => setTimeout(() => {
          if (!novo.exists() || !AppState.lojaDados || AppState.lojaDados.id !== AppState.lojaId) return;
          const antes = AppState.lojaDados;
          const dados = novo.data();
          // Mudou o plano (pagou/venceu): recarrega para mostrar a tela certa; o resto atualiza sem piscar
          const chavePlano = (l) => JSON.stringify([l.plano || null, l.pagoAte && l.pagoAte.seconds || null, l.trialAte && l.trialAte.seconds || null, l.planoPendente || null, l.planoPendenteEm && l.planoPendenteEm.seconds || null]);
          if (chavePlano(antes) !== chavePlano(dados)) { location.reload(); return; }
          Object.assign(AppState.lojaDados, dados);
        }, 0))
      : await getDoc(doc(db, 'lojas', AppState.lojaId));
    if (!lojaSnap.exists()) {
      root.innerHTML = `<div class="card"><img class="logo-rh-completo" src="/marca/logo-rh.webp" alt="RH Delivery" width="65" height="100" /><h2>Loja não encontrada ou temporariamente indisponível.</h2></div>`;
      return;
    }
    AppState.lojaDados = { id: AppState.lojaId, ...lojaSnap.data() };
    // O alternador de modo pode ter sido montado antes de a loja carregar: monta de novo (para incluir o Modo Garçom)
    if (AppState.userProfile && auth.currentUser) { const sw = document.getElementById('profile-switcher'); if (sw) configurarAlternadorPerfil(sw, AppState.userProfile); }

    // O login foi conferido ao mesmo tempo que os dados da loja (v277); aqui só espera ele terminar
    await authPronto;
    // Aplica White-Label (cor com texto de contraste automático; modo escuro só nas telas do cliente)
    const telaDoCliente = !['painel', 'cozinha', 'motoboy', 'pdv', 'garcom'].includes(subRota);
    aplicarTema({ ...AppState.lojaDados, modoEscuro: telaDoCliente && AppState.lojaDados.modoEscuro }, telaDoCliente ? slug : null);
    document.getElementById('page-title').textContent = AppState.lojaDados.nome;
    document.getElementById('topbar-store-name').textContent = AppState.lojaDados.nome;
    // Na página da loja o cliente não vê a faixa de cima (nome + "Modo Cliente"): ela aparece só para quem
    // da equipe tem outras telas para trocar (dono, gerente, balcão), em configurarAlternadorPerfil.
    if (AppState.modoAtual !== 'cliente') document.getElementById('global-topbar').classList.remove('hidden');

    if (subRota === 'painel' || subRota === 'pdv') {
      AppState.modoAtual = 'balcao';
      iniciarBalcao({ pdv: subRota === 'pdv' });
    } else if (subRota === 'cozinha') {
      AppState.modoAtual = 'cozinha';
      iniciarBalcao({ cozinha: true });
    } else if (subRota === 'garcom') {
      AppState.modoAtual = 'garcom';
      iniciarBalcao({ garcom: true });
    } else if (subRota === 'motoboy') {
      AppState.modoAtual = 'motoboy';
      iniciarMotoboy();
    } else if (subRota === 'pedido') {
      AppState.modoAtual = 'cliente';
      iniciarAcompanhamento(pathParts[2]);
    } else {
      AppState.modoAtual = 'cliente';
      iniciarVitrine();
    }
    // Densidade da tela: caixa/painel compactos; cozinha e motoboy com botões grandes (dedo na correria)
    document.body.dataset.densidade = { balcao: 'compacta', cozinha: 'ampla', garcom: 'ampla', motoboy: 'ampla' }[AppState.modoAtual] || '';
  } catch (err) {
    console.error(err);
    showToast('Erro ao carregar dados da loja.');
  }
}

async function renderizarLandingSaaS(root) {
  // Site de vendas (carregado só nesta página)
  const { renderizarSite } = await import('./site.js');
  renderizarSite(root, { abrirCadastro: abrirCadastroLoja, abrirLogin: abrirModalLogin }); // os planos chegam por trás

  await authPronto;
  // Já logado e com loja: atalho para o painel
  if (auth.currentUser) {
    try {
      // 🏪 Trabalha em mais de uma loja: escolhe qual abrir
      const lojas = await minhasLojas();
      if (lojas && lojas.length > 1) {
        document.getElementById('st-acoes').innerHTML = `
          <button class="st-btn" id="btn-landing-lojas">🏪 Escolher a loja (${lojas.length})</button>
          <button class="st-btn st-btn-sec" id="btn-landing-sair">Sair</button>
        `;
        document.getElementById('btn-landing-lojas').onclick = () => escolherLoja(lojas);
        document.getElementById('btn-landing-sair').onclick = () => sairDeTudo();
        const topo = document.querySelector('.st-btn-link[data-entrar]');
        if (topo) { topo.textContent = 'Sair'; topo.onclick = () => sairDeTudo(); }
        return;
      }
      const perfil = await getDoc(doc(db, 'usuarios', auth.currentUser.uid));
      const slug = perfil.exists() ? perfil.data().slug : null;
      const entregador = perfil.exists() && perfil.data().inicio === 'motoboy';
      const garcom = perfil.exists() && perfil.data().inicio === 'garcom';
      if (slug) {
        document.getElementById('st-acoes').innerHTML = `
          <a class="st-btn" href="/${encodeURIComponent(slug)}/${entregador ? 'motoboy' : garcom ? 'garcom' : 'painel'}">${entregador ? '🛵 Abrir app do entregador' : garcom ? '🍽 Abrir as mesas' : '📋 Abrir o painel da minha loja'}</a>
          <a class="st-btn st-btn-sec" href="/${encodeURIComponent(slug)}">👀 Ver meu cardápio</a>
          <button class="st-btn st-btn-sec" id="btn-landing-sair">Sair</button>
        `;
        document.getElementById('btn-landing-sair').onclick = () => sairDeTudo();
      } else {
        // Entrou, mas a conta não tem loja: Master vai para o painel dele; os outros podem criar a loja
        const master = await ehMaster();
        const acoes = document.getElementById('st-acoes');
        if (acoes) acoes.innerHTML = master
          ? `<a class="st-btn" href="/master">🛡️ Abrir o Painel Master</a><button class="st-btn st-btn-sec" id="btn-landing-sair">Sair</button>`
          : `<p class="st-aviso-conta">Você entrou como <strong>${esc(auth.currentUser.email || '')}</strong>, mas essa conta ainda não tem loja.</p>
             <button class="st-btn" id="btn-landing-criar">🚀 Criar minha loja</button><button class="st-btn st-btn-sec" id="btn-landing-sair">Sair</button>`;
        document.getElementById('btn-landing-criar')?.addEventListener('click', abrirCadastroLoja);
        document.getElementById('btn-landing-sair')?.addEventListener('click', () => sairDeTudo());
      }
      // Topo do site: com a conta aberta, "Entrar" vira "Sair"
      const topo = document.querySelector('.st-btn-link[data-entrar]');
      if (topo) { topo.textContent = 'Sair'; topo.onclick = () => sairDeTudo(); }
    } catch (_) {}
  }
}

function renderizarPlaceholder(titulo, descricao) {
  document.getElementById('app-root').innerHTML = `
    <div class="card">
      <h2>${titulo}</h2>
      <p style="color: var(--text-muted); margin-top: 8px;">${descricao}</p>
    </div>
  `;
}

// 🚪 Sair (20/12/2026): sai da conta da equipe E da conta de cliente deste aparelho e limpa a aba, depois recarrega
async function sairDeTudo() {
  try { const m = await import('./conta-cliente.js'); await m.sairDeTudo(auth); }
  catch (_) { try { await signOut(auth); } catch (_) {} }
  window.location.reload();
}

// A conta logada é do administrador do RH Delivery? (o Worker confere a lista de Masters)
async function ehMaster() {
  try {
    const u = auth.currentUser;
    if (!u) return false;
    if (AppState.masterCache && AppState.masterCache.uid === u.uid) return AppState.masterCache.valor;
    const r = await fetch('/api/master', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ acao: 'souMaster' }) });
    AppState.masterCache = { uid: u.uid, valor: r.ok };
    return r.ok;
  } catch (_) { return false; }
}

// 5. Monitoramento de Autenticação e Alternador de Perfil
onAuthStateChanged(auth, async (user) => {
  AppState.user = user;
  const switcher = document.getElementById('profile-switcher');
  const authBtn = document.getElementById('btn-auth-action');

  authBtn.onclick = () => (user ? sairDeTudo() : abrirModalLogin());
  // Na página da loja (cliente) o "Entrar" da equipe não aparece: o cliente tem o botão próprio (conta Google).
  // A equipe entra pelo endereço do painel (/loja/painel). Quem da equipe já entrou continua vendo "Sair".
  authBtn.classList.toggle('hidden', !user && AppState.modoAtual === 'cliente');

  if (user) {
    authBtn.textContent = 'Sair';
    const userSnap = await getDoc(doc(db, 'usuarios', user.uid));
    if (userSnap.exists()) {
      AppState.userProfile = userSnap.data();
      configurarAlternadorPerfil(switcher, AppState.userProfile);
    }
    // 📋 Atalho discreto para o painel quando alguém da equipe, já logado, está vendo a página de uma loja
    mostrarAtalhoPainel(AppState.modoAtual === 'cliente' && window.location.pathname !== '/' ? AppState.userProfile : null, authBtn);
  } else {
    authBtn.textContent = 'Entrar';
    switcher.classList.add('hidden');
    mostrarAtalhoPainel(null, authBtn);
    // Troca de conta para o Master (v305): volta para /master já abrindo o login
    try {
      if (window.location.pathname === '/master' && sessionStorage.getItem('dp_master_login') === '1') {
        sessionStorage.removeItem('dp_master_login');
        abrirModalLogin();
      }
    } catch (_) {}
  }
});

function configurarAlternadorPerfil(selectEl, profile) {
  const papeis = [...new Set(profile.roles || [profile.role || 'cliente'])];
  // Dono/balcão também pode abrir a tela do entregador (e precisa conseguir voltar dela)
  if (papeis.includes('balcao') && !papeis.includes('cozinha') && recursoLiberado(AppState.lojaDados, 'kds')) papeis.push('cozinha');
  if (papeis.includes('balcao') && !papeis.includes('motoboy')) papeis.push('motoboy');
  // Salão ligado: dono/balcão também abrem as mesas (Modo Garçom)
  if (papeis.includes('balcao') && !papeis.includes('garcom') && AppState.lojaDados && AppState.lojaDados.salao && AppState.lojaDados.salao.ativo && recursoLiberado(AppState.lojaDados, 'mesas')) papeis.push('garcom');
  const partes = window.location.pathname.split('/').filter(Boolean);
  const slugLoja = AppState.slug || (partes[0] && !['master', 'demo', 'termos', 'privacidade', 'lojas'].includes(partes[0]) ? partes[0].toLowerCase() : null);
  if (!slugLoja) return; // fora de uma loja não há para onde trocar
  if (!papeis.includes(AppState.modoAtual) && NOMES_MODO[AppState.modoAtual]) papeis.push(AppState.modoAtual);
  // 🏪 Quem trabalha em mais de uma loja também troca de loja por aqui (lista guardada ao entrar)
  const outrasLojas = (lojasGuardadas() || []).length > 1;
  // 🛡️ Modo Master no alternador só para administrador da plataforma (o servidor confere)
  const souMaster = Boolean(AppState.masterCache && auth.currentUser && AppState.masterCache.uid === auth.currentUser.uid && AppState.masterCache.valor);
  if (souMaster && !papeis.includes('master')) papeis.push('master');
  else if (!souMaster && auth.currentUser && !(AppState.masterCache && AppState.masterCache.uid === auth.currentUser.uid)) {
    ehMaster().then(v => { if (v) configurarAlternadorPerfil(selectEl, profile); }).catch(() => {});
  }
  if (papeis.length <= 1 && !outrasLojas) return;

  selectEl.innerHTML = papeis.map(r => `<option value="${r}">${NOMES_MODO[r] || r}</option>`).join('')
    + (outrasLojas ? '<option value="trocar-loja">🏪 Trocar de loja</option>' : '');
  selectEl.value = AppState.modoAtual;
  selectEl.classList.remove('hidden');
  // Página da loja: a faixa de cima só aparece para quem tem outras telas (o vitrine.js reajusta a barra de categorias)
  if (AppState.modoAtual === 'cliente') {
    const topo = document.getElementById('global-topbar');
    if (topo && topo.classList.contains('hidden')) { topo.classList.remove('hidden'); window.dispatchEvent(new Event('topo-mudou')); }
  }

  selectEl.onchange = (e) => {
    // Entregador não larga a rota no meio; o dono pode sair (as entregas continuam com ele)
    if (AppState.entregaAtiva && papeis.includes('balcao') && confirm('Você tem entrega em andamento. Sair desta tela mesmo assim? (as entregas continuam com você)')) AppState.entregaAtiva = false;
    if (AppState.entregaAtiva) {
      showToast('Conclua sua entrega ativa antes de trocar de perfil!');
      e.target.value = AppState.modoAtual;
      return;
    }
    const novoModo = e.target.value;
    if (novoModo === 'trocar-loja') { e.target.value = AppState.modoAtual; escolherLoja(lojasGuardadas() || []); return; }
    if (novoModo === 'balcao') window.location.pathname = `/${slugLoja}/painel`;
    if (novoModo === 'motoboy') window.location.pathname = `/${slugLoja}/motoboy`;
    if (novoModo === 'cozinha') window.location.pathname = `/${slugLoja}/cozinha`;
    if (novoModo === 'garcom') window.location.pathname = `/${slugLoja}/garcom`;
    if (novoModo === 'cliente') window.location.pathname = `/${slugLoja}`;
    if (novoModo === 'master') window.location.pathname = '/master';
  };
}

// 📋 Atalho "Painel" ao lado do Sair, só na página da loja e só para quem da equipe já entrou (20/12/2026)
function mostrarAtalhoPainel(perfil, authBtn) {
  let a = document.getElementById('btn-ir-painel');
  const slug = perfil && /^[a-z0-9-]{2,40}$/.test(String(perfil.slug || '')) ? perfil.slug : null;
  if (!slug || !authBtn || !authBtn.parentNode) { if (a) a.remove(); return; }
  const destino = ['motoboy', 'garcom'].includes(perfil.inicio) ? perfil.inicio : 'painel';
  if (!a) {
    a = document.createElement('a');
    a.id = 'btn-ir-painel';
    a.className = 'btn-outline-sm';
    authBtn.parentNode.insertBefore(a, authBtn);
  }
  a.href = `/${slug}/${destino}`;
  a.textContent = destino === 'motoboy' ? '🛵 App do motoboy' : destino === 'garcom' ? '🍽 Mesas' : '📋 Ir para o painel';
  a.title = 'Você entrou como equipe: abre a sua tela de trabalho';
}

// 🏪 Escolher a loja (20/12/2026): quem trabalha em mais de uma loja escolhe qual abrir ao entrar.
// O servidor confere em cada loja se a pessoa ainda é da equipe ou motoboy (a lista fica guardada nesta aba).
const NOME_PAPEL = { dono: 'Dono', balcao: 'Balcão', cozinha: 'Cozinha', garcom: 'Garçom', entregador: 'Motoboy' };
const NOME_TELA = { painel: 'Painel', motoboy: 'App do motoboy', garcom: 'Mesas' };
const urlDaLoja = (l) => `/${l.slug}/${l.tela}`;
async function minhasLojas() {
  try {
    const u = auth.currentUser;
    if (!u) return null;
    const r = await fetch('/api/minhas-lojas', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: '{}' });
    if (!r.ok) return null;
    const d = await r.json();
    const lojas = (Array.isArray(d.lojas) ? d.lojas : []).filter(l => l && /^[a-z0-9-]{2,40}$/.test(String(l.slug || '')) && NOME_TELA[l.tela]);
    try { sessionStorage.setItem('dp_minhas_lojas', JSON.stringify({ uid: u.uid, lojas })); } catch (_) {}
    return lojas;
  } catch (_) { return null; }
}
function lojasGuardadas() {
  try {
    const d = JSON.parse(sessionStorage.getItem('dp_minhas_lojas') || 'null');
    return d && auth.currentUser && d.uid === auth.currentUser.uid && Array.isArray(d.lojas) ? d.lojas : null;
  } catch (_) { return null; }
}
function escolherLoja(lojas) {
  let ultima = '';
  try { ultima = localStorage.getItem('dp_ultima_loja') || ''; } catch (_) {}
  const atual = (window.location.pathname.split('/').filter(Boolean)[0] || '').toLowerCase();
  const ordem = [...lojas].sort((a, b) => (b.slug === ultima) - (a.slug === ultima));
  const modal = document.createElement('div');
  modal.className = 'gc-overlay lc-overlay';
  modal.innerHTML = `
    <div class="lc-janela" role="dialog" aria-modal="true" aria-labelledby="lc-tit-lojas">
      <div class="lc-cab">
        <span class="lc-ic" aria-hidden="true">🏪</span>
        <div><h3 id="lc-tit-lojas">Escolha qual loja acessar</h3><small>Você trabalha em ${ordem.length} lojas com esta conta</small></div>
        <button class="lc-x" type="button" data-fechar aria-label="Fechar">✕</button>
      </div>
      <div class="lc-lojas">
        ${ordem.map(l => `
          <a class="lc-loja" href="${esc(urlDaLoja(l))}" data-slug="${esc(l.slug)}">
            <strong>${esc(l.nome)}</strong>
            <small>${esc(NOME_PAPEL[l.papel] || 'Equipe')} · abre ${esc(NOME_TELA[l.tela])}${l.slug === atual ? ' · aberta agora' : l.slug === ultima ? ' · última usada' : ''}${l.ativo === false ? ' · loja desativada' : ''}</small>
          </a>`).join('')}
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  const fechar = () => modal.remove();
  modal.querySelector('[data-fechar]').onclick = fechar;
  modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
  modal.querySelectorAll('[data-slug]').forEach(a => a.addEventListener('click', () => {
    try { localStorage.setItem('dp_ultima_loja', a.dataset.slug); } catch (_) {}
  }));
  const primeiro = modal.querySelector('[data-slug]');
  if (primeiro) primeiro.focus();
}

// Login da equipe da loja e dos entregadores: conta Google ou e-mail e senha
function abrirModalLogin() {
  const modal = document.createElement('div');
  modal.className = 'gc-overlay lc-overlay';
  modal.innerHTML = `
    <form class="lc-janela" novalidate role="dialog" aria-modal="true" aria-labelledby="lc-tit-login">
      <div class="lc-cab">
        <span class="lc-ic lc-ic-logo" aria-hidden="true"><img class="logo-rh-ic" src="/marca/icone-rh-64.png" alt="" width="32" height="32" /></span>
        <div><h3 id="lc-tit-login">Entrar</h3><small>Painel da loja, caixa, cozinha e motoboy</small></div>
        <button class="lc-x" type="button" data-fechar aria-label="Fechar">✕</button>
      </div>
      <button class="lc-google" type="button" data-google><span data-g-ic></span><span>Entrar com Google</span></button>
      <div class="lc-ou">ou com e-mail</div>
      <label class="lc-rot" for="lc-l-email">E-mail</label>
      <div class="lc-campo"><span aria-hidden="true">✉️</span><input id="lc-l-email" name="email" type="email" required autocomplete="username" placeholder="voce@email.com" /></div>
      <label class="lc-rot" for="lc-l-senha">Senha</label>
      <div class="lc-campo"><span aria-hidden="true">🔒</span><input id="lc-l-senha" name="senha" type="password" required autocomplete="current-password" placeholder="Sua senha" /></div>
      <a href="#" class="lc-esqueci" data-esqueci>Esqueci minha senha</a>
      <button class="lc-btn" type="submit">Entrar</button>
      <p class="lc-rodape">Ainda não tem loja? <a href="#" data-criar>Criar conta grátis →</a></p>
    </form>
  `;
  document.body.appendChild(modal);
  const form = modal.querySelector('form');
  const fechar = () => modal.remove();
  modal.querySelector('[data-fechar]').onclick = fechar;
  modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
  telas.cadastro().then(m => { const s = modal.querySelector('[data-g-ic]'); if (s) s.innerHTML = m.ICONE_GOOGLE; }).catch(() => {});
  modal.querySelector('[data-criar]').onclick = (e) => { e.preventDefault(); fechar(); abrirCadastroLoja(); };
  modal.querySelector('[data-esqueci]').onclick = async (e) => {
    e.preventDefault();
    const email = form.email.value.trim() || prompt('Digite seu e-mail para receber o link de nova senha:') || '';
    if (!/^\S+@\S+\.\S+$/.test(email)) { showToast('Digite seu e-mail no campo acima.'); form.email.focus(); return; }
    try {
      auth.languageCode = 'pt-BR';
      await sendPasswordResetEmail(auth, email);
      showToast('Enviamos um link para criar nova senha. Veja seu e-mail (e a caixa de spam).', 7000);
    } catch (_) {
      showToast('Não foi possível enviar. Confira o e-mail digitado.');
    }
  };
  // Depois de entrar (por qualquer jeito): na página inicial, cada um vai para a sua tela
  const depoisDeEntrar = async (user, google) => {
    try { sessionStorage.setItem('dp_login_recente', '1'); } catch (_) {} // abre o caixa sozinho no painel
    let perfil = null;
    try { const p = await getDoc(doc(db, 'usuarios', user.uid)); perfil = p.exists() ? p.data() : null; } catch (_) {}
    // 🏪 Em quais lojas a pessoa trabalha (se não der para saber agora, segue como antes, pelo perfil)
    const lojas = window.location.pathname === '/' || (google && !perfil) ? await minhasLojas() : null;
    if (window.location.pathname === '/') {
      if (lojas && lojas.length > 1) { fechar(); escolherLoja(lojas); return; }
      if (lojas && lojas.length === 1) { window.location.href = urlDaLoja(lojas[0]); return; }
      if (perfil && perfil.slug) {
        window.location.href = `/${perfil.slug}/${['motoboy', 'garcom'].includes(perfil.inicio) ? perfil.inicio : 'painel'}`;
        return;
      }
      // Sem loja: se for a conta do administrador, vai para o Painel Master
      if (await ehMaster()) { window.location.href = '/master'; return; }
    }
    // Entrou estando no /master (troca de conta): fica no Master
    if (window.location.pathname === '/master') { window.location.reload(); return; }
    // Conta Google nova, sem loja: já abre o cadastro da loja com essa conta
    if (google && !perfil && !(lojas && lojas.length) && !(await ehMaster())) {
      fechar();
      showToast('Essa conta Google ainda não tem loja. Vamos criar a sua?', 5000);
      abrirCadastroLoja();
      return;
    }
    window.location.reload();
  };
  modal.querySelector('[data-google]').onclick = async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const m = await telas.cadastro();
      const user = await m.entrarComGoogle();
      if (user) await depoisDeEntrar(user, true);
    } catch (err) {
      showToast(err.message || 'Não foi possível entrar com o Google.', 6000);
    } finally { b.disabled = false; }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    if (!/^\S+@\S+\.\S+$/.test(form.email.value.trim())) { showToast('Digite seu e-mail.'); form.email.focus(); return; }
    if (!form.senha.value) { showToast('Digite sua senha.'); form.senha.focus(); return; }
    btn.disabled = true;
    btn.textContent = 'Entrando...';
    try {
      const cred = await signInWithEmailAndPassword(auth, form.email.value.trim(), form.senha.value);
      await depoisDeEntrar(cred.user, false);
    } catch (err) {
      // 💡 Quem já entrou com o Google usando este e-mail pode ter ficado sem a senha (o Google passa a valer no lugar)
      const c = err && err.code;
      if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-login-credentials'].includes(c)) {
        showToast('E-mail ou senha incorretos. Se você já entrou com o Google usando este e-mail, toque em "Entrar com Google".', 8000);
      } else if (c === 'auth/too-many-requests') {
        showToast('Muitas tentativas. Espere alguns minutos ou toque em "Esqueci minha senha".', 8000);
      } else if (c === 'auth/network-request-failed') {
        showToast('Sem internet. Confira a conexão e tente de novo.');
      } else {
        showToast('E-mail ou senha incorretos.');
      }
      btn.disabled = false;
      btn.textContent = 'Entrar';
    }
  };
  form.email.focus();
}

// Conferir o login e carregar a loja ao mesmo tempo (v277): antes era um depois do outro
// e a tela ficava no "Carregando sistema..." somando os dois tempos.
const authPronto = auth.authStateReady();
resolverRota();
