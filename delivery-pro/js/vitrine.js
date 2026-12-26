import { db, auth, formatarCentavos, showToast, esc, WORKER_API_URL, deDadosDoPacote } from './config.js';
import { AppState } from './router.js';
import { montarItem, ofertaDoDia, opcaoPausada, semOpcaoParaPedir } from './cardapio.js';
import { avisoCompraSegura } from './ui.js';
import { salvarPedidoLocal, pedidosRecentes, enviarAvaliacao } from './acompanhar.js';
import { calcularFrete, coordsValidas, adicionaisAgora, modoOperacaoAtual, esgotadoAgora, valorFreteKm, usaGrade, chaveGradeNomes, textoLoja, produtoPausado, produtoOcultoVitrine, reservaFotoProduto, textoContagemOferta, precoPorPesoCentavos, sufixoUnidade } from './frete.js';
import { situacaoLoja } from './horario.js';
import { calcularDistanciaMetros } from './geo.js';
import { statusAssinatura } from './plano.js';
import { lojaPedeCpf, lerDocumento, ligarMascaraDocumento, mascaraDigitando } from './fiscal.js';

// CPF/CNPJ na nota: só na memória (não fica salvo no aparelho), para não perder ao redesenhar a sacola
let cpfNotaDigitado = '';
import { configPublica } from './push-cliente.js';
import { lerMesaQr, iniciarMesaCliente, abrirEnvioMesa } from './mesa-cliente.js';
import { iniciarRastreio, rastrear, rastreioLigado } from './rastreio.js';
import { onConta, contaAtual, cabecalhoConta, entrarComAviso, abrirMinhaConta, botaoGoogle, desenhoBotaoConta, enderecosConta, acessosConta, linksTrabalho, ligarLinksTrabalho, beneficiosConta } from './conta-cliente.js';
import { doc, getDoc, collection, addDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { signInWithEmailAndPassword } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';

let carrinho = [];
let pararConta = null; // escuta do login do cliente (troca o botão Entrar / Minha conta)
let mesaQr = null; // 📲 cliente veio pelo QR Code da mesa: a sacola vai para a conta da mesa
// Cupom, cashback, pedido agendado e Pixel/Analytics (o Worker confere tudo de novo ao receber o pedido)
let extra = {};
// 🎁 Benefícios da conta Google nesta loja (WhatsApp, cashback, cartão fidelidade) e o que o cliente tocou em "Usar" na loja
let beneficios = null;
const escolhaBenef = { cupom: null, cb: false };
const agendaAtiva = () => Boolean(extra.agendamento && extra.agendamento.ativo) && !mesaQr;
const cashbackAtivo = () => Boolean(extra.cashback && extra.cashback.ativo) && !mesaQr;
// Loja que desligou o cashback: não dá mais, mas quem tem saldo pode gastar até acabar (o quadro só aparece com saldo)
const cashbackSoSaldo = () => Boolean(extra.cashback && !extra.cashback.ativo && extra.cashback.soSaldo) && !mesaQr;
// "vale até 17/02" ou "não expira"
const textoValidadeCb = (ate) => (ate ? ` (vale até ${esc(ate.slice(8, 10))}/${esc(ate.slice(5, 7))})` : extra.cashback && extra.cashback.validadeModo === 'nunca' ? ' (não expira)' : '');
function buscarExtra(slug) {
  const pedido = fetch(`/api/loja-extra?slug=${encodeURIComponent(slug)}`).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  return Promise.race([pedido, new Promise(res => setTimeout(() => res({}), 2500))]);
}
// 🔐 Confirmação do WhatsApp por código (só quando a loja ligou e o serviço de mensagens está configurado)
const chaveVerif = (w) => `dp_verif_${AppState.slug}_${w}`;
function verificacaoSalva(w) {
  try { const v = JSON.parse(localStorage.getItem(chaveVerif(w)) || 'null'); return v && v.ate > Date.now() ? v.token : null; } catch (_) { return null; }
}
async function confirmarWhats(w) {
  const post = async (corpo) => {
    const r = await fetch('/api/codigo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: AppState.slug, whats: w, ...corpo }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || 'Não foi possível agora.');
    return d;
  };
  try {
    const env = await post({ acao: 'enviar' });
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const codigo = prompt(`Enviamos um código para o número terminado em ${w.slice(-4)}. Digite aqui (vale ${env.minutos || 10} minutos):`, '');
      if (codigo == null) return false;
      try {
        const d = await post({ acao: 'conferir', codigo });
        try { localStorage.setItem(chaveVerif(w), JSON.stringify({ token: d.token, ate: d.validoAteMs })); } catch (_) {}
        showToast('WhatsApp confirmado.');
        return true;
      } catch (err) { showToast(err.message, 5000); if (!/errado/i.test(err.message)) return false; }
    }
  } catch (err) { showToast(err.message, 6000); }
  return false;
}
const chaveCarrinho = () => (mesaQr ? `carrinho_${AppState.lojaId}_mesa` : `carrinho_${AppState.lojaId}`);
let produtoSelecionado = null;
let selecoesAtuais = {};
// Chave única por tentativa de compra (vira o ID do pedido: clicar duas vezes não duplica)
const novoCheckoutToken = () => `chk_${(crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random()}`).replace(/[^a-zA-Z0-9]/g, '')}`;
let checkoutToken = novoCheckoutToken();
let situacao = { aberta: true };

// ---- Anti-trote: Cloudflare Turnstile (normalmente invisível) ----
let turnstileId = null;
let turnstileToken = null;
function carregarScript(src) {
  return new Promise((ok, erro) => {
    if (document.querySelector(`script[src="${src}"]`)) { if (window.turnstile) ok(); else document.querySelector(`script[src="${src}"]`).addEventListener('load', ok); return; }
    const sc = document.createElement('script');
    sc.src = src; sc.async = true; sc.onload = ok; sc.onerror = erro;
    document.head.appendChild(sc);
  });
}
async function prepararTurnstile(container) {
  turnstileToken = null;
  const cfg = await configPublica();
  if (!cfg.turnstile || !container) return;
  try {
    await carregarScript('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
    if (turnstileId !== null) { try { window.turnstile.remove(turnstileId); } catch (_) {} }
    turnstileId = window.turnstile.render(container, {
      sitekey: cfg.turnstile,
      appearance: 'interaction-only',
      size: 'flexible',
      language: 'pt-br',
      callback: (t) => { turnstileToken = t; },
      'expired-callback': () => { turnstileToken = null; },
      'error-callback': () => { turnstileToken = null; }
    });
  } catch (err) { console.error('turnstile', err); }
}
async function esperarTurnstile() {
  const cfg = await configPublica();
  if (!cfg.turnstile || turnstileId === null) return null;
  for (let i = 0; i < 40 && !turnstileToken; i++) await new Promise(r => setTimeout(r, 300));
  return turnstileToken;
}
function renovarTurnstile() {
  turnstileToken = null;
  if (turnstileId !== null && window.turnstile) { try { window.turnstile.reset(turnstileId); } catch (_) {} }
}

// ---- Carrinho abandonado: avisa a loja só se o cliente informou o WhatsApp ----
let ultimoAvisoCarrinho = 0;
function avisarCarrinhoAbandonado(forcar) {
  try {
    if (!carrinho.length || !AppState.slug || ehAparelhoDaLoja() || mesaQr) return;
    const d = rascunho && rascunho.whatsapp ? rascunho : lerDadosCliente();
    const whatsapp = String(d.whatsapp || '').replace(/\D/g, '');
    if (whatsapp.length < 10) return;
    if (!forcar && Date.now() - ultimoAvisoCarrinho < 60000) return;
    ultimoAvisoCarrinho = Date.now();
    const corpo = JSON.stringify({ slug: AppState.slug, nome: d.nome || '', whatsapp, itens: carrinho.map(i => ({ produtoId: i.produtoId, quantidade: i.quantidade, selecoes: i.selecoes || {} })) });
    if (navigator.sendBeacon) navigator.sendBeacon('/api/carrinho', new Blob([corpo], { type: 'application/json' }));
    else fetch('/api/carrinho', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corpo, keepalive: true }).catch(() => {});
  } catch (_) {}
}
let ouvindoSaida = false;
function ouvirSaidaDaPagina() {
  if (ouvindoSaida) return;
  ouvindoSaida = true;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') avisarCarrinhoAbandonado(true); });
  window.addEventListener('pagehide', () => avisarCarrinhoAbandonado(true));
}

export async function iniciarVitrine() {
  const root = document.getElementById('app-root');
  const loja = AppState.lojaDados;
  if (!statusAssinatura(loja).ativa) {
    root.innerHTML = `<div class="card" style="text-align:center; padding:40px 20px;"><h2>${esc(loja.nome)}</h2><p style="color:var(--text-muted); margin-top:8px;">Esta loja está temporariamente indisponível para pedidos online. Volte em breve!</p></div>`;
    return;
  }
  mesaQr = lerMesaQr(AppState.lojaId);
  const storageKey = chaveCarrinho();

  // Recupera carrinho salvo localmente (custo zero de banco)
  try {
    const salvo = localStorage.getItem(storageKey);
    if (salvo) carrinho = JSON.parse(salvo);
  } catch (_) { carrinho = []; }

  // Esqueleto enquanto o cardápio chega (no 4G fraco a tela não fica em branco)
  root.innerHTML = `<div class="sk-capa"></div><div class="sk-linha" style="width:60%"></div><div class="sk-linha" style="width:40%"></div>${'<div class="sk-card"><div class="sk-foto"></div><div style="flex:1"><div class="sk-linha"></div><div class="sk-linha" style="width:70%"></div></div></div>'.repeat(4)}`;
  // Cardápio (documento único) e aberto/fechado buscados ao mesmo tempo (abre mais rápido)
  // ⚡ Se o servidor já mandou o pacote (loja + cardápio + aberto/fechado + marketing), usa ele direto
  const pac = AppState.pacoteVitrine && AppState.pacoteVitrine.lojaId === AppState.lojaId ? AppState.pacoteVitrine : null;
  AppState.pacoteVitrine = null;
  const [cardapioSnap, estadoLoja, extraLoja] = pac ? [
    { exists: () => Boolean(pac.cardapio), data: () => deDadosDoPacote(pac.cardapio) },
    pac.estado ? deDadosDoPacote(pac.estado) : null,
    pac.extra || {}
  ] : await Promise.all([
    getDoc(doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo')),
    getDoc(doc(db, 'lojas', AppState.lojaId, 'publico', 'estado')).then(e => (e.exists() ? e.data() : null)).catch(() => null),
    buscarExtra(AppState.slug)
  ]);
  extra = extraLoja && typeof extraLoja === 'object' ? extraLoja : {};
  const dadosCardapio = cardapioSnap.exists() ? cardapioSnap.data() : { categorias: [], produtos: [] };
  situacao = situacaoLoja(loja, estadoLoja);

  const modoLayout = loja.layoutVitrine || 'gastronomia'; // 'gastronomia' | 'varejo'
  const tempoEstimado = loja.tempoEstimado || '30-45 min';

  const urlSegura = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? esc(u) : '');
  const banner = urlSegura(loja.bannerUrl);
  const logo = urlSegura(loja.logoUrl);
  const iniciais = esc((loja.nome || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase());
  // Informações da loja em quadrinhos: [valor em destaque, legenda]
  const infos = [
    modoOperacaoAtual(loja) === 'retirada' ? [`pronto em ${esc(loja.tempoPreparo || '15-25 min')}`, '⏱️ retirada'] : [esc(tempoEstimado), '⏱️ entrega'],
    modoOperacaoAtual(loja) === 'retirada' ? ['Retirada', '🛍️ no balcão'] : loja.taxaEntregaTexto ? [esc(loja.taxaEntregaTexto), '🛵 entrega']
      : (loja.frete && coordsValidas(loja.localizacao) ? (() => {
          const fr = loja.frete;
          const menor = (fr.modo === 'faixas' ? Math.min(...(fr.faixas || []).map(x => Number(x.centavos) || 0), Infinity) : valorFreteKm(fr, 0));
          const v = (Number.isFinite(menor) ? menor : 0) + adicionaisAgora(loja).centavos;
          return !v ? ['Grátis', '🛵 entrega'] : fr.modo === 'fixo' ? [formatarCentavos(v), '🛵 entrega'] : [formatarCentavos(v), '🛵 entrega desde'];
        })() : null),
    loja.pedidoMinimoCentavos ? [formatarCentavos(loja.pedidoMinimoCentavos), '💲 pedido mín.'] : null,
    modoOperacaoAtual(loja) !== 'retirada' && loja.frete && Number(loja.frete.gratisAcimaCentavos) > 0 && loja.frete.modo !== 'gratis' ? [formatarCentavos(loja.frete.gratisAcimaCentavos), '🎁 entrega grátis acima'] : null
  ].filter(Boolean);
  const fidelidadeTexto = loja.fidelidade && loja.fidelidade.ativo ? `🎁 A cada ${esc(loja.fidelidade.meta || 10)} pedidos, ${formatarCentavos(loja.fidelidade.premioCentavos || 0)} de desconto` : '';
  const modoOp = modoOperacaoAtual(loja);
  const soRetirada = modoOp === 'retirada';
  // A loja desligou a entrega de vez (não é só o "só hoje")
  const semEntregaSempre = soRetirada && modoOperacaoAtual({ modoOperacao: loja.modoOperacao }) !== 'retirada';
  const podeSimular = !soRetirada && Boolean(loja.frete && coordsValidas(loja.localizacao));

  root.innerHTML = `
    ${loja.avisoTopo ? `<div class="vt-aviso-topo">${esc(String(loja.avisoTopo).slice(0, 80))}</div>` : ''}
    <section class="vt-capa" style="${banner ? `background-image:url('${banner}');` : ''}"></section>
    <div class="vt-loja vt2-loja">
      ${mesaQr ? '' : '<div class="cc-topo"><button type="button" class="cc-btn" id="vt-conta" aria-label="Entrar com a conta Google"></button><a class="cc-trab" id="vt-trab" data-trab hidden></a></div>'}
      <div class="vt-logo">${logo ? `<img src="${logo}" alt="" />` : `<span>${iniciais}</span>`}</div>
      <div class="vt-loja-info">
        <h1>${esc(loja.nome)}</h1>
        ${loja.descricao ? `<p class="vt2-desc">${esc(String(loja.descricao).slice(0, 160))}</p>` : ''}
        <div class="vt2-st">
          <span class="vt-aberto${situacao.aberta ? '' : ' fechado'}">● ${esc(situacao.aberta && situacao.semHorario ? 'Aberto' : situacao.texto)}</span>
          ${seloEstrelas(loja)}
          ${fidelidadeTexto ? `<span class="vt2-fid">${fidelidadeTexto}</span>` : ''}
          ${cashbackAtivo() ? `<span class="vt2-fid">💸 ${esc(extra.cashback.percentual)}% de volta em cashback</span>` : ''}
        </div>
        ${infos.length ? `<div class="vt2-infos">${infos.map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`).join('')}</div>` : ''}
        ${(loja.mostrarEndereco && loja.enderecoTexto) || loja.instagram ? `<div class="vt2-links">
          ${loja.mostrarEndereco && loja.enderecoTexto ? `<a class="vt-endereco" href="https://www.google.com/maps/search/?api=1&query=${coordsValidas(loja.localizacao) ? `${loja.localizacao.lat},${loja.localizacao.lng}` : encodeURIComponent(loja.enderecoTexto)}" target="_blank" rel="noopener">📍 ${esc(loja.enderecoTexto)} <span>· ver no mapa</span></a>` : ''}
          ${loja.instagram ? `<a class="vt-insta" href="https://instagram.com/${esc(loja.instagram)}" target="_blank" rel="noopener">📸 @${esc(loja.instagram)}</a>` : ''}
        </div>` : ''}
      </div>
    </div>
    ${mesaQr ? '<div id="vt-mesa"></div>' : ''}
    ${semEntregaSempre ? `<div class="vt-modo-retirada">🏪 <strong>Esta loja não faz entrega.</strong> Faça o pedido pelo celular e retire no balcão${loja.mostrarEndereco && loja.enderecoTexto ? `: ${esc(loja.enderecoTexto)}` : ''}.</div>`
      : soRetirada ? '<div class="vt-modo-retirada">🛍️ <strong>Hoje só retirada no balcão</strong> — peça pelo celular e retire sem fila.</div>' : ''}
    ${podeSimular ? `
      <details class="vt-simular" id="vt-simular"${window.matchMedia('(max-width: 640px)').matches ? '' : ' open'}>
        <summary><span>🛵 Quanto fica a entrega?</span><b class="vt-simular-abrir">Calcular</b></summary>
        <form id="vt-simular-form" class="vt-simular-form">
          <input id="vt-simular-cep" type="tel" inputmode="numeric" maxlength="9" placeholder="Seu CEP" aria-label="Seu CEP" />
          <button class="btn-outline-sm" type="submit">Calcular</button>
        </form>
        <small id="vt-simular-res" class="hidden"></small>
      </details>` : ''}

    ${soRetirada || mesaQr ? '' : '<div class="vt-entregar hidden" id="vt-entregar-em" aria-live="polite"></div>'}
    ${mesaQr ? '' : '<div id="vt-beneficios" aria-live="polite"></div>'}
    ${situacao.aberta ? '' : `
      <div class="vt-fechado-aviso">🔒 <strong>${situacao.pausada ? 'A loja pausou os pedidos por alguns minutos.' : 'A loja está fechada agora.'}</strong>
        ${situacao.pausada ? '' : `<span>${esc(situacao.texto.replace('Fechado · ', '').replace(/^./, c => c.toUpperCase()))}.</span>`}
        ${agendaAtiva() ? '<span>📅 <strong>Você pode agendar seu pedido</strong> para um horário em que a loja estiver aberta.</span>' : textoLoja('Você pode olhar o cardápio à vontade.', loja)}</div>`}

    ${pedidosRecentes(AppState.lojaId).filter(p => p.avaliar).map(p => `
      <div class="card vt-avaliar" data-avaliar="${esc(p.id)}">
        <span>⭐ Como foi o pedido <strong>#${String(p.numero || '').replace(/[^0-9]/g, '')}</strong>? Toque para avaliar:</span>
        <div class="av-estrelas">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-nota="${n}" aria-label="${n} estrela(s)">☆</button>`).join('')}</div>
      </div>
    `).join('')}

    ${pedidosRecentes(AppState.lojaId).filter(p => !p.avaliar).map(p => `
      <a href="/${AppState.slug}/pedido/${encodeURIComponent(p.id)}" class="card vt-recente" style="display:flex; justify-content:space-between; align-items:center; gap:8px; text-decoration:none; color:inherit; border:2px solid var(--primary);">
        <span>📦 Seu pedido <strong>#${String(p.numero || '').replace(/[^0-9]/g, '')}</strong> está em andamento</span>
        <strong style="color:var(--primary); white-space:nowrap;">Acompanhar →</strong>
      </a>
    `).join('')}

    <div id="vt-repetir"></div>

    <div id="vt-barra-marco" aria-hidden="true"></div>
    <div class="vt-barra" id="vt-barra">
      <div class="vt-barra-linha">
        <button type="button" class="vt-todas hidden" id="vt-todas" aria-label="Ver todas as categorias" title="Todas as categorias">☰</button>
        <button type="button" class="vt-lupa-btn" id="vt-lupa-btn" aria-label="Buscar no cardápio">🔍</button>
        <nav class="vt-abas" id="vt-abas"></nav>
      </div>
      <div class="vt-busca-caixa">
        <input class="vt-busca" id="vt-busca" type="search" enterkeyhint="search" autocomplete="off" placeholder="${textoLoja('🔍 Buscar no cardápio', loja)}" />
        <button type="button" class="vt-busca-limpar hidden" id="vt-busca-limpar" aria-label="Limpar busca">✕</button>
      </div>
    </div>

    <div id="lista-categorias"></div>
    <p class="vt-rodape"><a href="/privacidade?loja=${esc(AppState.slug)}">Privacidade</a> · <a href="/termos?loja=${esc(AppState.slug)}">Termos</a> · Cardápio digital · <span class="vt-selo-rh"><img class="logo-rh-mini" src="/marca/icone-rh-64.png" alt="" width="16" height="16" /> RH Delivery</span>${mesaQr ? '' : `<br><a class="vt-equipe" href="/${esc(AppState.slug)}/painel" rel="nofollow">🔒 Sou da equipe (entrar com e-mail e senha)</a>`}</p>

    <!-- Barra Flutuante do Carrinho -->
    <div id="barra-carrinho" class="vt-carrinho hidden">
      <span class="vt2-qtd" id="carrinho-resumo">0</span>
      <span class="vt2-ver">${mesaQr ? '🍽 Ver pedido da mesa' : '🛍️ Ver sacola'}</span>
      <strong id="carrinho-total">R$ 0,00</strong>
    </div>

    <!-- Modal de Montagem de Produto (Meio a Meio / Adicionais) -->
    <div id="modal-produto" class="vt-gaveta-fundo hidden">
      <div class="card vt-gaveta" id="modal-produto-conteudo"></div>
    </div>

    <!-- Modal de Checkout -->
    <div id="modal-checkout" class="vt-gaveta-fundo hidden">
      <div class="card vt-gaveta" id="modal-checkout-conteudo"></div>
    </div>
  `;

  // 👤 Conta do cliente (Google): "Entrar" ou "Minha conta"
  const btnConta = root.querySelector('#vt-conta');
  if (btnConta) {
    if (pararConta) pararConta();
    pararConta = onConta((u) => {
      btnConta.innerHTML = desenhoBotaoConta(u);
      btnConta.classList.toggle('cc-logado', Boolean(u));
      btnConta.title = u ? 'Minha conta: pedidos, endereços e cashback' : 'Entrar com a conta Google';
      btnConta.setAttribute('aria-label', u ? 'Minha conta' : 'Entrar com a conta Google');
      if (u) carregarEnderecosDaConta(loja); else { enderecosDaConta = null; desenharEntregarEm(loja); }
      carregarBeneficios(loja, u);
      // 🧑‍💼 Conta com acesso de trabalho (Master, dono, equipe, motoboy): atalho para o painel ao lado da conta
      const trab = root.querySelector('#vt-trab');
      if (trab) {
        trab.hidden = true;
        if (u) acessosConta().then(a => {
          if (contaAtual() !== u) return;
          const links = linksTrabalho(a);
          if (!links.length) return;
          // Prefere a loja aberta agora; senão o primeiro (Master ou a primeira loja)
          const aqui = links.find(x => x.href.startsWith(`/${AppState.slug}/`));
          const alvo = aqui || links[0];
          trab.href = links.length > 1 && !aqui && !a.master ? '#' : alvo.href;
          trab.textContent = alvo.href === '/master' ? '🛡️ Master' : alvo.href.endsWith('/motoboy') ? '🛵 App do motoboy' : alvo.href.endsWith('/garcom') ? '🍽 Mesas' : '📋 Ir para o painel';
          trab.title = alvo.texto;
          trab.hidden = false;
          if (trab.getAttribute('href') === '#') { trab.textContent = '🧑‍💼 Meus painéis'; trab.onclick = (ev) => { ev.preventDefault(); abrirMinhaConta(AppState.slug); }; }
          else ligarLinksTrabalho(trab.parentNode);
        });
      }
    });
    window.removeEventListener('enderecos-conta', aoMudarEnderecos);
    aoMudarEnderecos = (ev) => { enderecosDaConta = Array.isArray(ev.detail) ? ev.detail : enderecosDaConta; desenharEntregarEm(loja); };
    window.addEventListener('enderecos-conta', aoMudarEnderecos);
    btnConta.onclick = async () => {
      if (contaAtual()) abrirMinhaConta(AppState.slug);
      else abrirJanelaEntrar(loja);
    };
  }
  const btnEstrelas = root.querySelector('[data-estrelas]');
  if (btnEstrelas) btnEstrelas.onclick = () => abrirEstrelas(loja);
  renderizarProdutos(dadosCardapio, modoLayout);
  destacarItemDaUrl();
  atualizarBarraCarrinho();
  ouvirSaidaDaPagina();
  ligarSimuladorFrete(loja);
  if (!mesaQr) mostrarPedirDeNovo(dadosCardapio);
  conferirCarrinhoSalvo(dadosCardapio);

  // Avaliação de 1 toque dos pedidos já entregues
  root.querySelectorAll('[data-avaliar]').forEach(box => {
    box.querySelectorAll('[data-nota]').forEach(b => {
      b.onclick = async () => {
        box.querySelectorAll('[data-nota]').forEach(x => { x.disabled = true; x.textContent = Number(x.dataset.nota) <= Number(b.dataset.nota) ? '★' : '☆'; });
        const ok = await enviarAvaliacao(box.dataset.avaliar, Number(b.dataset.nota));
        box.innerHTML = ok ? '<span>💚 Obrigado pela avaliação!</span>' : '<span>Não foi possível enviar agora.</span>';
        setTimeout(() => box.remove(), 2500);
      };
    });
  });

  if (mesaQr) iniciarMesaCliente();
  document.getElementById('barra-carrinho').onclick = () => {
    if (mesaQr) {
      abrirEnvioMesa({ itens: () => carrinho, salvar: () => { try { localStorage.setItem(chaveCarrinho(), JSON.stringify(carrinho)); } catch (_) {} atualizarBarraCarrinho(); },
        limpar: () => { carrinho = []; try { localStorage.removeItem(chaveCarrinho()); } catch (_) {} atualizarBarraCarrinho(); } });
      return;
    }
    if (!situacao.aberta && !agendaAtiva()) {
      showToast(situacao.pausada ? 'A loja pausou os pedidos. Tente em alguns minutos.' : `A loja está fechada. ${situacao.texto.replace('Fechado · ', '').replace(/^./, c => c.toUpperCase())}.`, 5000);
      return;
    }
    abrirModalCheckout();
  };
  if (!mesaQr) iniciarRastreio(AppState.lojaId, AppState.slug, extra.rastreio);
}

// Menor preço possível do produto (para mostrar "A partir de")
function precoMinimo(prod) {
  const oferta = ofertaDoDia(prod, AppState.lojaDados);
  let total = oferta ? oferta.porCentavos : Number(prod.precoCentavos) || 0;
  for (const grp of prod.grupos || []) {
    const minimo = grp.minimo || 0;
    const precos = (grp.opcoes || []).filter(o => !opcaoPausada(o)).map(o => Number(o.precoCentavos) || 0).sort((a, b) => a - b);
    if (!minimo || !precos.length) continue;
    total += grp.regraDePreco === 'SOMA' || !grp.regraDePreco
      ? precos.slice(0, minimo).reduce((a, b) => a + b, 0)
      : precos[0];
  }
  return total;
}

// Veio do Guia de Lojas tocando num produto (/{slug}?item=ID): rola até ele e destaca por alguns segundos.
// Preço, opções e estoque são sempre os da loja. Se o produto não existir mais, só mostra o cardápio.
// A origem (ex.: "guia") fica guardada nesta aba para marcar o pedido, e a URL volta a ficar limpa.
function chaveOrigem() { return `origem_${AppState.lojaId}`; }
function origemDoPedido() {
  const daUrl = new URLSearchParams(window.location.search).get('origem');
  if (daUrl) return daUrl;
  try { return sessionStorage.getItem(chaveOrigem()) || 'direto'; } catch (_) { return 'direto'; }
}
function destacarItemDaUrl() {
  const url = new URL(window.location.href);
  const item = url.searchParams.get('item');
  const origem = url.searchParams.get('origem');
  if (origem) { try { sessionStorage.setItem(chaveOrigem(), origem.replace(/[^a-z0-9_-]/gi, '').slice(0, 30)); } catch (_) {} }
  if (!item && !origem) return;
  url.searchParams.delete('item'); url.searchParams.delete('origem');
  try { history.replaceState(history.state, '', url.pathname + (url.search || '') + url.hash); } catch (_) {}
  if (!item) return;
  const card = [...document.querySelectorAll('[data-prod-id]')].find(b => b.dataset.prodId === item);
  if (!card) return;
  setTimeout(() => {
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.add('vt-destaque');
    setTimeout(() => card.classList.remove('vt-destaque'), 3500);
  }, 250);
}

function renderizarProdutos(dados, modoLayout) {
  const container = document.getElementById('lista-categorias');
  const abas = document.getElementById('vt-abas');
  const { categorias = [], produtos = [] } = dados;
  const ativos = produtos.filter(p => !p.excluido && !produtoOcultoVitrine(p)); // v316: oculto só vende na loja

  if (!ativos.length) {
    container.innerHTML = `<div class="card"><p>Nenhum produto cadastrado nesta vitrine ainda.</p></div>`;
    document.getElementById('vt-barra').classList.add('hidden');
    return;
  }

  const idsCategorias = new Set(categorias.map(c => c.id));
  const emOferta = ativos.filter(p => ofertaDoDia(p, AppState.lojaDados) && !produtoPausado(p) && !esgotadoAgora(p, AppState.lojaDados) && !semOpcaoParaPedir(p));
  // v314: destaque do dono ganha seção no topo (continua também na categoria)
  const destaques = ativos.filter(p => p.destaque && !produtoPausado(p) && !esgotadoAgora(p, AppState.lojaDados) && !semOpcaoParaPedir(p));
  const secoes = [
    ...(destaques.length ? [{ id: '_destaques', nome: '⭐ Destaques', itens: destaques }] : []),
    ...(emOferta.length ? [{ id: '_ofertas', nome: '🔥 Ofertas de hoje', itens: emOferta }] : []),
    ...categorias.map(c => ({ id: c.id, nome: c.nome, itens: ativos.filter(p => p.categoriaId === c.id) })),
    { id: '_outros', nome: 'Outros', itens: ativos.filter(p => !idsCategorias.has(p.categoriaId)) }
  ].filter(s => s.itens.length);

  const urlSegura = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? esc(u) : '');
  // Nomes das opções (sabores, adicionais, bordas...) também entram na busca: "calabresa" acha a pizza
  const opcoesDaBusca = (prod) => [...new Set((prod.grupos || []).filter(g => g.tipo !== 'cor').flatMap(g => (g.opcoes || []).filter(o => !opcaoPausada(o)).map(o => String(o.nome || '').trim()).filter(Boolean)))].slice(0, 60);

  // Cartão de um produto (comSub = mostra a etiqueta da subcategoria, ex. na seção de ofertas)
  const cartaoProduto = (prod, comSub) => {
          const pausado = produtoPausado(prod);
          const esgotado = !pausado && (esgotadoAgora(prod, AppState.lojaDados) || semOpcaoParaPedir(prod));
          const indisponivel = pausado || esgotado;
          const reserva = reservaFotoProduto(prod, categorias.find(c => c.id === prod.categoriaId));
          const temOpcoes = prod.grupos && prod.grupos.length;
          const foto = urlSegura(prod.imagemUrl);
          const oferta = ofertaDoDia(prod, AppState.lojaDados);
          const preco = temOpcoes ? precoMinimo(prod) : (oferta ? oferta.porCentavos : Number(prod.precoCentavos) || 0);
          return `
            <button class="vt-produto${modoLayout === 'varejo' ? '' : ' vt2-prod'}${indisponivel ? ' esgotado' : ''}${pausado ? ' vt-pausado' : ''}" data-prod-id="${esc(prod.id)}" data-busca="${esc(semAcento(`${prod.nome} ${prod.subcategoriaNome || ''} ${prod.descricao || ''}`))}" data-busca-op="${esc(opcoesDaBusca(prod).map(semAcento).join('|'))}" data-op-nomes="${esc(opcoesDaBusca(prod).join('|'))}" ${indisponivel ? 'disabled' : ''}>
              <div class="vt-foto${foto ? '' : ' sem-foto'}" style="background:${reserva.cor}"><span class="vt2-iniciais" aria-hidden="true">${esc(reserva.texto)}</span>${foto ? `<img src="${foto}" alt="" loading="lazy" style="position:absolute; inset:0;" onerror="this.remove()"${prod.imagemCredito && prod.imagemCredito.autor ? ` title="Foto: ${esc(prod.imagemCredito.autor)} / Unsplash"` : ''} />` : ''}${pausado ? '<span class="vt2-esg vt2-pausado">⏸ Pausado</span>' : esgotado ? '<span class="vt2-esg">Esgotado</span>' : modoLayout === 'varejo' ? '' : '<span class="vt-mais" aria-hidden="true">+</span>'}</div>
              <div class="vt-produto-info">
                ${oferta && !indisponivel ? `<span class="vt-oferta">🔥 Oferta${textoContagemOferta(prod.oferta) ? ` · ${esc(textoContagemOferta(prod.oferta))}` : ''}</span>` : ''}
                ${prod.destaque && !indisponivel ? '<span class="vt-destaque">⭐ Destaque</span>' : ''}${prod.seloNovo && !indisponivel ? '<span class="vt-novo">✨ Novo</span>' : ''}
                ${pausado ? '<small class="vt-estado-explica">⏸ Pausado — a loja tirou este produto de venda por enquanto.</small>' : esgotado ? '<small class="vt-estado-explica">⛔ Esgotado — acabou o estoque.</small>' : ''}
                <strong>${esc(prod.nome)}</strong>${comSub && prod.subcategoriaNome ? `<small class="vt-sub-tag">${esc(prod.subcategoriaNome)}</small>` : ''}
                ${prod.descricao ? `<p>${esc(prod.descricao)}</p>` : ''}
                <small class="vt-achou hidden"></small>
                ${(() => { const t = (prod.grupos || []).find(g => g.tipo === 'tamanho'); return t ? `<span class="vt-tamanhos">${t.opcoes.map(o => `${esc(o.nome)} <b>${formatarCentavos(o.precoCentavos)}</b>`).join(' · ')}</span>` : ''; })()}
                <span class="vt-preco${oferta && !indisponivel ? ' vt2-of' : ''}">${pausado ? `Pausado · ${formatarCentavos(preco)}` : esgotado ? 'Esgotado' : `${temOpcoes && !oferta ? '<small>a partir de</small> ' : ''}${formatarCentavos(preco)}${esc(sufixoUnidade(prod))}${oferta ? ` <s>${formatarCentavos(oferta.deCentavos)}</s>` : ''}`}</span>
                ${!indisponivel && precoPorPesoCentavos(prod) && !sufixoUnidade(prod) ? `<small class="vt-preco-peso">${formatarCentavos(precoPorPesoCentavos(prod).valorCentavos)}${precoPorPesoCentavos(prod).rotulo}</small>` : ''}
              </div>
              ${indisponivel || modoLayout !== 'varejo' ? '' : `<span class="vt-add">${temOpcoes ? 'Escolher' : '+ Adicionar'}</span>`}
            </button>
          `;
  };
  // Varejo: categoria com 1 produto só vira um cartão deitado (foto ao lado), sem meia linha vazia
  const grade = (itens, comSub = false) => `<div class="vt-grade${modoLayout === 'varejo' ? ` varejo${itens.length === 1 ? ' vt2-um' : ''}` : ''}">${itens.map(p => cartaoProduto(p, comSub)).join('')}</div>`;
  // Categoria com subcategorias (ex.: Pizzas → Broto / Grande): um título para cada uma
  const conteudoDaSecao = (sec) => {
    const cat = categorias.find(c => c.id === sec.id);
    const subs = (cat && cat.subcategorias) || [];
    if (!subs.length) return grade(sec.itens, sec.id === '_ofertas' || sec.id === '_destaques' || sec.id === '_outros');
    const ids = new Set(subs.map(x => x.id));
    const soltos = sec.itens.filter(p => !ids.has(p.subcategoriaId));
    return (soltos.length ? `<div class="vt-subgrupo">${grade(soltos)}</div>` : '')
      + subs.map(sb => ({ sb, itens: sec.itens.filter(p => p.subcategoriaId === sb.id) })).filter(g => g.itens.length)
        .map(g => `<div class="vt-subgrupo"><h3 class="vt-sub-titulo">${esc(g.sb.nome)}</h3>${grade(g.itens)}</div>`).join('');
  };

  abas.innerHTML = secoes.map((s, i) => `<button class="vt-aba${i === 0 ? ' ativa' : ''}" data-alvo="sec-${esc(s.id)}">${esc(s.nome)}</button>`).join('');

  container.innerHTML = secoes.map(s => `
    <section class="vt-secao" id="sec-${esc(s.id)}">
      <h2 class="vt-secao-titulo">${esc(s.nome)} <small class="vt2-cont">${s.itens.length}</small></h2>
      ${conteudoDaSecao(s)}
    </section>
  `).join('') + '<div class="vt-vazio hidden" id="vt-vazio"><p id="vt-vazio-texto">Nenhum produto encontrado.</p><button type="button" class="btn-outline-sm" id="vt-vazio-limpar">Limpar busca</button> <button type="button" class="btn-outline-sm" id="vt-vazio-cats">☰ Ver categorias</button></div>'
    + (ativos.some(p => p.imagemCredito && /^https:\/\/images\.unsplash\.com\//.test(p.imagemUrl || ''))
      ? '<p class="gc-dica" style="text-align:center; font-size:12px; margin:16px 0;">Fotos de exemplo: <a href="https://unsplash.com/?utm_source=delivery_pro&utm_medium=referral" target="_blank" rel="noopener">Unsplash</a></p>' : '');

  // Toque no produto: adiciona direto ou abre as opções
  container.querySelectorAll('[data-prod-id]').forEach(btn => {
    btn.onclick = () => {
      const prod = ativos.find(p => p.id === btn.dataset.prodId);
      if (!prod) return;
      // Sempre abre a tela do produto: foto grande, descrição inteira, quantidade e observação do item
      abrirModalProduto(prod);
    };
  });

  // Barra de categorias gruda logo abaixo do topo, qualquer que seja a altura dele
  const topo = document.getElementById('global-topbar');
  const alturaTopo = () => (topo && !topo.classList.contains('hidden') ? topo.offsetHeight : 0);
  const barra = document.getElementById('vt-barra');
  const marco = document.getElementById('vt-barra-marco');
  barra.style.top = `${alturaTopo()}px`;
  // A faixa de cima pode aparecer depois (equipe logada na página da loja): a barra desce junto
  if (window.__vtTopo) window.removeEventListener('topo-mudou', window.__vtTopo);
  window.__vtTopo = () => { barra.style.top = `${alturaTopo()}px`; };
  window.addEventListener('topo-mudou', window.__vtTopo);

  // Abas: rolar até a categoria
  const alturaFixa = () => alturaTopo() + document.getElementById('vt-barra').offsetHeight + 8;
  let travadoAte = 0; // após tocar numa aba, ela fica marcada enquanto a página rola
  const irPara = (idAlvo) => {
    travadoAte = Date.now() + 1000;
    abas.querySelectorAll('.vt-aba').forEach(a => a.classList.toggle('ativa', a.dataset.alvo === idAlvo));
    const alvo = document.getElementById(idAlvo);
    if (alvo) window.scrollTo({ top: alvo.getBoundingClientRect().top + window.scrollY - alturaFixa(), behavior: 'smooth' });
  };
  abas.querySelectorAll('[data-alvo]').forEach(aba => { aba.onclick = () => irPara(aba.dataset.alvo); });

  // Marca a aba da categoria que está na tela
  const marcarAba = () => {
    if (Date.now() < travadoAte) return;
    let atual = secoes[0] && `sec-${secoes[0].id}`;
    for (const s of container.querySelectorAll('.vt-secao:not(.hidden)')) {
      if (s.getBoundingClientRect().top - alturaFixa() <= 20) atual = s.id;
    }
    // No fim da página, a última categoria fica marcada mesmo sem chegar ao topo
    const visiveis = container.querySelectorAll('.vt-secao:not(.hidden)');
    if (visiveis.length && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) atual = visiveis[visiveis.length - 1].id;
    abas.querySelectorAll('.vt-aba').forEach(a => {
      const ativa = a.dataset.alvo === atual;
      a.classList.toggle('ativa', ativa);
      if (ativa && abas.scrollWidth > abas.clientWidth) abas.scrollTo({ left: a.offsetLeft - 16, behavior: 'smooth' });
    });
  };
  // Pílulas: um degradê na ponta mostra que há mais categorias para o lado
  const marcarPonta = () => barra.classList.toggle('tem-mais', abas.scrollLeft + abas.clientWidth < abas.scrollWidth - 4);
  abas.addEventListener('scroll', marcarPonta, { passive: true });

  // ☰ Todas as categorias: lista com o nome e quantos produtos tem, para ir direto
  const btnTodas = document.getElementById('vt-todas');
  btnTodas.classList.toggle('hidden', secoes.length < 4);
  const abrirCategorias = () => {
    const visiveis = secoes.filter(s => !document.getElementById(`sec-${s.id}`)?.classList.contains('hidden'));
    document.getElementById('vt-cats-folha')?.remove();
    const fundo = document.createElement('div');
    fundo.id = 'vt-cats-folha';
    fundo.className = 'vt-gaveta-fundo vt-cats-fundo';
    fundo.innerHTML = `
      <div class="card vt-gaveta vt-cats" role="dialog" aria-label="Categorias">
        <div class="vt-cats-topo"><strong>Categorias</strong><button type="button" class="vt2-gbt" data-fechar aria-label="Fechar">✕</button></div>
        ${visiveis.map(s => `<button type="button" class="vt-cats-item" data-ir="sec-${esc(s.id)}"><span>${esc(s.nome)}</span><small>${s.itens.length}</small></button>`).join('')}
      </div>`;
    document.body.appendChild(fundo);
    const fechar = () => fundo.remove();
    fundo.onclick = (e) => { if (e.target === fundo || e.target.closest('[data-fechar]')) fechar(); };
    fundo.querySelectorAll('[data-ir]').forEach(b => { b.onclick = () => { fechar(); irPara(b.dataset.ir); }; });
  };
  btnTodas.onclick = abrirCategorias;

  // Celular: quando a barra gruda no topo, busca e categorias viram uma linha só (🔍 abre a busca).
  // O marco acima da barra ganha a altura que a barra perdeu, para a lista não dar pulo.
  const celular = window.matchMedia('(max-width: 640px)');
  const busca = document.getElementById('vt-busca');
  const btnLimpar = document.getElementById('vt-busca-limpar');
  const grudada = () => marco.getBoundingClientRect().top < alturaTopo() - 1;
  const compactar = () => {
    const quer = celular.matches && grudada() && !busca.value && document.activeElement !== busca;
    if (quer === barra.classList.contains('compacta')) return;
    const antes = barra.offsetHeight;
    barra.classList.toggle('compacta', quer);
    marco.style.height = quer ? `${Math.max(0, antes - barra.offsetHeight)}px` : '';
  };
  document.getElementById('vt-lupa-btn').onclick = () => {
    barra.classList.remove('compacta'); marco.style.height = '';
    busca.focus();
  };

  if (window.__vtRolagem) window.removeEventListener('scroll', window.__vtRolagem);
  window.__vtRolagem = () => requestAnimationFrame(() => { marcarAba(); compactar(); });
  window.addEventListener('scroll', window.__vtRolagem, { passive: true });
  requestAnimationFrame(marcarPonta);

  // Busca no celular: ao tocar, a barra sobe para o topo e os resultados aparecem logo abaixo dela,
  // acima do teclado. Enter fecha o teclado; ✕ limpa.
  const subirBarra = () => {
    if (!celular.matches) return;
    const alvo = marco.getBoundingClientRect().top + window.scrollY - alturaTopo();
    if (Math.abs(window.scrollY - alvo) > 2) window.scrollTo({ top: alvo });
  };
  busca.addEventListener('focus', () => setTimeout(() => { if (!grudada()) subirBarra(); }, 60));
  busca.addEventListener('blur', () => setTimeout(compactar, 150));
  busca.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); busca.blur(); } });
  const limparBusca = () => { busca.value = ''; busca.dispatchEvent(new Event('input')); busca.focus(); };
  btnLimpar.onclick = limparBusca;
  document.getElementById('vt-vazio-limpar').onclick = limparBusca;
  document.getElementById('vt-vazio-cats').onclick = () => { busca.value = ''; busca.dispatchEvent(new Event('input')); abrirCategorias(); };

  // Busca no cardápio
  // Sem acento e sem diferença de maiúscula ("pao" acha "Pão"); cada palavra pode estar no nome, na descrição
  // ou numa opção (sabor, adicional). Quando achou só pela opção, o cartão mostra qual foi.
  busca.oninput = (e) => {
    const palavras = semAcento(e.target.value).split(/\s+/).filter(Boolean);
    let algum = false;
    container.querySelectorAll('.vt-secao').forEach(sec => {
      let visiveis = 0;
      sec.querySelectorAll('[data-busca]').forEach(card => {
        const base = card.dataset.busca;
        const ops = (card.dataset.buscaOp || '').split('|');
        const mostra = !palavras.length || palavras.every(w => base.includes(w) || ops.some(o => o.includes(w)));
        card.classList.toggle('hidden', !mostra);
        const achou = card.querySelector('.vt-achou');
        if (achou) {
          const nomes = (card.dataset.opNomes || '').split('|');
          const pelaOpcao = mostra && palavras.length ? nomes.filter((n, i) => palavras.some(w => !base.includes(w) && ops[i] && ops[i].includes(w))).slice(0, 3) : [];
          achou.textContent = pelaOpcao.length ? `Tem: ${pelaOpcao.join(', ')}` : '';
          achou.classList.toggle('hidden', !pelaOpcao.length);
        }
        if (mostra) visiveis++;
      });
      sec.querySelectorAll('.vt-subgrupo').forEach(g => g.classList.toggle('hidden', !g.querySelector('[data-busca]:not(.hidden)')));
      // o número ao lado da categoria acompanha a busca (antes mostrava o total da categoria)
      const cont = sec.querySelector('.vt2-cont');
      if (cont) cont.textContent = visiveis;
      sec.classList.toggle('hidden', !visiveis);
      // Categoria sem resultado também some das pílulas
      const aba = abas.querySelector(`[data-alvo="${sec.id}"]`);
      if (aba) aba.classList.toggle('hidden', !visiveis);
      if (visiveis) algum = true;
    });
    btnLimpar.classList.toggle('hidden', !e.target.value);
    document.getElementById('vt-vazio-texto').textContent = palavras.length ? `Nada encontrado para "${e.target.value.trim()}".` : 'Nenhum produto encontrado.';
    document.getElementById('vt-vazio').classList.toggle('hidden', algum);
    // Resultados começam logo abaixo da barra (no celular a lista encolhe e eles podiam ficar para cima)
    if (palavras.length && grudada()) subirBarra();
    marcarPonta();
  };
}

function abrirModalProduto(prod) {
  produtoSelecionado = prod;
  rastrear('ViewContent', { valorCentavos: precoMinimo(prod), itens: [{ id: prod.id, nome: prod.nome, quantidade: 1, unitarioCentavos: precoMinimo(prod) }] });
  selecoesAtuais = {};
  const modal = document.getElementById('modal-produto');
  const content = document.getElementById('modal-produto-conteudo');

  const fotosProd = (Array.isArray(prod.fotos) && prod.fotos.length ? prod.fotos : [prod.imagemUrl]).filter(u => typeof u === 'string' && /^https:\/\//i.test(u)).slice(0, 5);
  const lupa = AppState.lojaDados.layoutVitrine === 'varejo';
  const ofertaProd = ofertaDoDia(prod, AppState.lojaDados);
  const precoBase = ofertaProd ? ofertaProd.porCentavos : Number(prod.precoCentavos) || 0;
  content.classList.toggle('vt2-com-foto', fotosProd.length > 0);
  content.classList.toggle('vt2-varejo', lupa);
  content.innerHTML = `
    <div class="vt-gaveta-alca" aria-hidden="true"></div>
    <div class="vt2-gtopo">
      ${fotosProd.length ? `<div class="vt-galeria-moldura vt2-gfoto"><div class="vt-galeria" id="vt-galeria">${fotosProd.map((u, i) => `<img src="${esc(u)}" alt="Foto ${i + 1} de ${esc(prod.nome)}" loading="${i ? 'lazy' : 'eager'}" onerror="this.style.visibility='hidden'"${lupa ? ` data-zoom="${i}"` : ''} />`).join('')}</div>${lupa ? '<span class="vt-lupa" aria-hidden="true">🔍</span>' : ''}</div>
        ${fotosProd.length > 1 ? `<div class="vt-galeria-pontos" id="vt-galeria-pontos">${fotosProd.map((_, i) => `<span class="${i ? '' : 'ativo'}"></span>`).join('')}</div>` : ''}` : ''}
      <button class="vt2-gbt vt2-gx" id="fechar-modal-prod" type="button" aria-label="Fechar">✕</button>
      <button class="vt2-gbt vt2-gsh" id="compartilhar-prod" type="button" aria-label="Compartilhar este produto" title="Compartilhar">📤</button>
    </div>
    <h3 class="vt2-gnome">${esc(prod.nome)}</h3>
    ${prod.descricao ? `<p class="vt2-gdesc">${esc(prod.descricao)}</p>` : ''}
    ${prod.destaque ? '<span class="vt-destaque">⭐ Destaque</span>' : ''}${prod.seloNovo ? '<span class="vt-novo">✨ Novo</span>' : ''}
    ${ofertaProd && textoContagemOferta(prod.oferta) ? `<p class="vt-oferta-contagem">🔥 ${esc(textoContagemOferta(prod.oferta))}</p>` : ''}
    ${precoBase && !(prod.grupos || []).some(g => g.tipo === 'tamanho') ? `<div class="vt2-gpreco${ofertaProd ? ' vt2-of' : ''}">${formatarCentavos(precoBase)}${esc(sufixoUnidade(prod))}${ofertaProd ? ` <s>${formatarCentavos(ofertaProd.deCentavos)}</s>` : ''}${precoPorPesoCentavos(prod) && !sufixoUnidade(prod) ? ` <small>${formatarCentavos(precoPorPesoCentavos(prod).valorCentavos)}${precoPorPesoCentavos(prod).rotulo}</small>` : ''}</div>` : ''}
    ${(prod.grupos || []).map((grp, idx) => {
      const unico = Number(grp.maximo || 1) === 1;
      const tamanho = grp.tipo === 'tamanho';
      const regra = unico ? 'Escolha 1'
        : `Escolha ${Number(grp.minimo) > 0 ? `de ${grp.minimo} ` : ''}até ${grp.maximo}${grp.regraDePreco === 'MAIOR_VALOR' ? ' · cobra o de maior valor' : grp.regraDePreco === 'MEDIA' ? ' · cobra a média' : ''}`;
      return `
      <div class="vt-grupo-opcoes${tamanho || grp.tipo === 'cor' ? ' tamanhos' : ''}">
        <div class="vt2-gr"><span><strong>${esc(grp.titulo)}</strong><small class="vt-grupo-regra">${regra}</small></span><em class="${Number(grp.minimo) > 0 ? 'obrig' : ''}">${Number(grp.minimo) > 0 ? 'Obrigatório' : 'Opcional'}</em></div>
        ${(grp.opcoes || []).map((op, opIdx) => `
          <label class="vt-opcao${opcaoPausada(op) ? ' esgotada vt-opcao-pausada' : ''}">
            <span>
              <input type="${unico ? 'radio' : 'checkbox'}" name="grp-${idx}" data-grp="${idx}" data-op="${opIdx}"${opcaoPausada(op) ? ' disabled data-pausada="1"' : ''} />
              ${esc(op.nome)}${opcaoPausada(op) ? '<small class="vt-opcao-estoque"> · acabou</small>' : ''}
            </span>
            <span class="vt-opcao-preco">${tamanho ? formatarCentavos(op.precoCentavos) : Number(op.precoCentavos) ? `+${formatarCentavos(op.precoCentavos)}` : ''}</span>
          </label>
        `).join('')}
      </div>
    `; }).join('')}
    <label class="vt-obs-item">
      <span><strong>Alguma observação?</strong><small id="vt-obs-conta">0/120</small></span>
      <textarea id="vt-obs-item" rows="2" maxlength="120" placeholder="${lupa ? 'Ex.: embrulhar para presente' : 'Ex.: sem cebola, bem passado'}"></textarea>
    </label>
    <div class="vt-gaveta-rodape vt-rodape-qtd">
      <div class="vt-qtd" role="group" aria-label="Quantidade">
        <button type="button" id="vt-qtd-menos" aria-label="Diminuir quantidade">−</button>
        <span id="vt-qtd-num" aria-live="polite">1</span>
        <button type="button" id="vt-qtd-mais" aria-label="Aumentar quantidade">+</button>
      </div>
      <button class="btn-primary" id="confirmar-item-modal">Adicionar</button>
    </div>
  `;
  let qtdModal = 1;
  // Preço ao vivo no botão (conta o que já foi escolhido)
  const atualizarBotaoPreco = () => {
    const parcial = montarItem({ ...prod, grupos: (prod.grupos || []).map(g => ({ ...g, minimo: 0 })) }, selecoesAtuais, AppState.lojaDados);
    const b = document.getElementById('confirmar-item-modal');
    const falta = (prod.grupos || []).find((g, i) => Number(g.minimo) > 0 && (selecoesAtuais[i] || []).length < Number(g.minimo));
    if (b && falta) b.textContent = `Escolha: ${falta.titulo}`;
    else if (b && parcial.item) b.textContent = `Adicionar ${qtdModal} • ${formatarCentavos(parcial.item.unitarioCentavos * qtdModal)}`;
  };
  const mudarQtd = (d) => {
    qtdModal = Math.min(50, Math.max(1, qtdModal + d));
    document.getElementById('vt-qtd-num').textContent = qtdModal;
    document.getElementById('vt-qtd-menos').disabled = qtdModal <= 1;
    atualizarBotaoPreco();
  };
  document.getElementById('vt-qtd-menos').onclick = () => mudarQtd(-1);
  document.getElementById('vt-qtd-mais').onclick = () => mudarQtd(1);
  document.getElementById('vt-qtd-menos').disabled = true;
  document.getElementById('vt-obs-item').oninput = (e) => { document.getElementById('vt-obs-conta').textContent = `${e.target.value.length}/120`; };

  // Estoque por tamanho/cor: tira da escolha o que acabou (considerando o que já foi escolhido no outro grupo)
  const atualizarDisponiveis = () => {
    if (!usaGrade(prod)) return;
    const gs = prod.grupos || [];
    const iT = gs.findIndex(g => g.tipo === 'tamanho'), iC = gs.findIndex(g => g.tipo === 'cor');
    const selNome = (i) => (i >= 0 && (selecoesAtuais[i] || [])[0] ? selecoesAtuais[i][0].nome : null);
    const qtd = (t, c) => Number(prod.estoqueGrade[chaveGradeNomes(t, c)]) || 0;
    const disp = (gi, nome) => {
      if (gi === iT) { if (iC < 0) return qtd(nome, null); const c = selNome(iC); return c ? qtd(nome, c) : gs[iC].opcoes.reduce((a, o) => a + qtd(nome, o.nome), 0); }
      if (iT < 0) return qtd(null, nome);
      const t = selNome(iT); return t ? qtd(t, nome) : gs[iT].opcoes.reduce((a, o) => a + qtd(o.nome, nome), 0);
    };
    content.querySelectorAll('input[data-grp]').forEach(inp => {
      const gi = Number(inp.dataset.grp);
      if (gi !== iT && gi !== iC) return;
      if (inp.dataset.pausada) return;
      const n = disp(gi, gs[gi].opcoes[Number(inp.dataset.op)].nome);
      const lab = inp.closest('.vt-opcao');
      inp.disabled = n <= 0;
      lab.classList.toggle('esgotada', n <= 0);
      let tag = lab.querySelector('.vt-opcao-estoque');
      if (!tag) { tag = document.createElement('small'); tag.className = 'vt-opcao-estoque'; lab.querySelector('span').appendChild(tag); }
      tag.textContent = n <= 0 ? ' · esgotado' : n <= 2 ? ` · últimas ${n}` : '';
      if (n <= 0 && inp.checked) { inp.checked = false; selecoesAtuais[gi] = []; }
    });
  };

  // Lupa (varejo): toque na foto abre em tela cheia; toque aproxima, arrastar passeia pela peça
  content.querySelectorAll('img[data-zoom]').forEach(img => {
    img.onclick = () => abrirLupa([...content.querySelectorAll('img[data-zoom]')].map(x => x.src), Number(img.dataset.zoom), prod.nome);
  });
  // Pontinhos da galeria acompanham a foto que está na tela
  const galeria = document.getElementById('vt-galeria');
  const pontos = document.getElementById('vt-galeria-pontos');
  if (galeria && pontos) galeria.onscroll = () => {
    const i = Math.round(galeria.scrollLeft / (galeria.clientWidth || 1));
    pontos.querySelectorAll('span').forEach((s, k) => s.classList.toggle('ativo', k === i));
  };

  modal.classList.remove('hidden');
  atualizarDisponiveis();
  atualizarBotaoPreco();
  document.getElementById('fechar-modal-prod').onclick = () => modal.classList.add('hidden');
  modal.onclick = (e) => { if (e.target === modal) modal.classList.add('hidden'); };

  content.querySelectorAll('input[data-grp]').forEach(chk => {
    chk.onchange = () => {
      const gIdx = Number(chk.dataset.grp);
      const oIdx = Number(chk.dataset.op);
      const grupo = prod.grupos[gIdx];
      selecoesAtuais[gIdx] = selecoesAtuais[gIdx] || [];

      if (chk.type === 'radio') {
        selecoesAtuais[gIdx] = [grupo.opcoes[oIdx]];
      } else if (chk.checked) {
        if (selecoesAtuais[gIdx].length >= (grupo.maximo || 1)) {
          chk.checked = false;
          showToast(`Máximo de ${grupo.maximo} opção(ões) neste grupo.`);
          return;
        }
        selecoesAtuais[gIdx].push(grupo.opcoes[oIdx]);
      } else {
        selecoesAtuais[gIdx] = selecoesAtuais[gIdx].filter(o => o !== grupo.opcoes[oIdx]);
      }
      atualizarDisponiveis();
      atualizarBotaoPreco();
    };
  });

  document.getElementById('compartilhar-prod').onclick = () => compartilharProduto(prod);

  document.getElementById('confirmar-item-modal').onclick = () => {
    const resultado = montarItem(prod, selecoesAtuais, AppState.lojaDados);
    if (resultado.erro) {
      showToast(resultado.erro);
      return;
    }
    const obs = document.getElementById('vt-obs-item').value.replace(/\s+/g, ' ').trim().slice(0, 120);
    adicionarAoCarrinho({ ...resultado.item, ...(obs ? { obs } : {}) }, qtdModal);
    modal.classList.add('hidden');
  };
}

// Link público e limpo do produto (sem sacola nem dados do cliente): quem abrir cai na loja com o produto em destaque
async function compartilharProduto(prod) {
  const url = `${location.origin}/${AppState.slug}?item=${encodeURIComponent(prod.id)}`;
  const titulo = `${prod.nome} · ${AppState.lojaDados.nome || ''}`.trim();
  if (navigator.share) {
    try { await navigator.share({ title: titulo, text: titulo, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); showToast('🔗 Link do produto copiado! É só colar no WhatsApp.'); }
  catch (_) { window.prompt('Copie o link do produto:', url); }
}

// ---- Lupa: foto em tela cheia com zoom (toque/clique aproxima no ponto; arrastar move; ‹ › troca de foto) ----
function abrirLupa(fotos, inicio, nome) {
  let atual = inicio, zoom = false, origem = { x: 50, y: 50 };
  const tela = document.createElement('div');
  tela.className = 'vt-lupa-tela';
  tela.innerHTML = `
    <button type="button" class="vt-lupa-fechar" aria-label="Fechar">✕</button>
    ${fotos.length > 1 ? '<button type="button" class="vt-lupa-seta esq" aria-label="Foto anterior">‹</button><button type="button" class="vt-lupa-seta dir" aria-label="Próxima foto">›</button>' : ''}
    <div class="vt-lupa-area"><img alt="" /></div>
    <p class="vt-lupa-dica">Toque na foto para aproximar · arraste para ver os detalhes</p>`;
  document.body.appendChild(tela);
  const img = tela.querySelector('img');
  const area = tela.querySelector('.vt-lupa-area');
  const pintar = () => {
    img.style.transformOrigin = `${origem.x}% ${origem.y}%`;
    img.style.transform = zoom ? 'scale(2.6)' : 'scale(1)';
    area.classList.toggle('zoom', zoom);
  };
  const mostrar = () => { img.src = fotos[atual]; img.alt = `Foto ${atual + 1} de ${nome}`; zoom = false; origem = { x: 50, y: 50 }; pintar(); };
  const pontoEm = (e) => { const r = img.getBoundingClientRect(); return { x: Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)), y: Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100)) }; };
  let arrastando = false, moveu = false;
  area.addEventListener('pointerdown', (e) => { arrastando = true; moveu = false; if (zoom) area.setPointerCapture(e.pointerId); });
  area.addEventListener('pointermove', (e) => {
    if (!zoom) return;
    // Com zoom: o ponto da foto acompanha o dedo/mouse (efeito lupa)
    if (arrastando || e.pointerType === 'mouse') { moveu = true; origem = pontoEm(e); pintar(); }
  });
  area.addEventListener('pointerup', (e) => {
    arrastando = false;
    if (moveu && zoom && e.pointerType !== 'mouse') return;
    if (!zoom) { origem = pontoEm(e); zoom = true; } else zoom = false;
    pintar();
  });
  const fechar = () => { tela.remove(); document.removeEventListener('keydown', teclas); };
  const teclas = (e) => { if (e.key === 'Escape') fechar(); if (e.key === 'ArrowRight' && fotos.length > 1) { atual = (atual + 1) % fotos.length; mostrar(); } if (e.key === 'ArrowLeft' && fotos.length > 1) { atual = (atual - 1 + fotos.length) % fotos.length; mostrar(); } };
  document.addEventListener('keydown', teclas);
  tela.querySelector('.vt-lupa-fechar').onclick = fechar;
  const esq = tela.querySelector('.esq'), dir = tela.querySelector('.dir');
  if (esq) esq.onclick = () => { atual = (atual - 1 + fotos.length) % fotos.length; mostrar(); };
  if (dir) dir.onclick = () => { atual = (atual + 1) % fotos.length; mostrar(); };
  mostrar();
}

// ---- Recompra rápida: "Pedir de novo" o último pedido feito neste aparelho ----
const CHAVE_ULTIMO = (lojaId) => `ultimo_pedido_${lojaId}`;
function guardarUltimoPedido(itens) {
  try { localStorage.setItem(CHAVE_ULTIMO(AppState.lojaId), JSON.stringify({ em: Date.now(), itens: itens.map(i => ({ produtoId: i.produtoId, nome: i.nome, quantidade: i.quantidade, unitarioCentavos: i.unitarioCentavos, selecoes: i.selecoes || {}, ...(i.escolhas ? { escolhas: i.escolhas } : {}), ...(i.obs ? { obs: i.obs } : {}) })) })); } catch (_) {}
}
// Remonta itens (produtoId + escolhas) com o cardápio e os preços de HOJE.
// Produto apagado/esgotado ou opção que não existe mais fica de fora (conta em "fora").
// "mudou" = itens cujo preço é diferente do que estava guardado.
function remontarItens(lista, dados) {
  const produtos = (dados.produtos || []).filter(p => !p.excluido && !esgotadoAgora(p, AppState.lojaDados));
  const itens = [], fora = [], mudou = [];
  for (const it of (Array.isArray(lista) ? lista : [])) {
    if (!it || typeof it !== 'object') continue;
    const prod = produtos.find(p => p.id === it.produtoId);
    if (!prod) { fora.push(it.nome || 'item'); continue; }
    const selecoes = {};
    let valido = true;
    if (Array.isArray(it.escolhas) && it.escolhas.length) {
      // Guardado pelo NOME: acha o grupo e a opção certos mesmo se o dono mudou a ordem ou apagou outra opção
      const norm = (t) => String(t || '').trim().toLowerCase();
      const gs = prod.grupos || [];
      it.escolhas.forEach(e => {
        const dica = gs[Number(e && e.gi)];
        const gi = dica && norm(dica.titulo) === norm(e.grupo) ? Number(e.gi) : gs.findIndex(g => norm(g.titulo) === norm(e && e.grupo));
        const grupo = gs[gi];
        const opcoes = (Array.isArray(e && e.opcoes) ? e.opcoes : []).map(nome => grupo && (grupo.opcoes || []).find(o => norm(o.nome) === norm(nome)));
        if (!grupo || !opcoes.length || opcoes.some(o => !o)) valido = false;
        else selecoes[gi] = opcoes;
      });
    } else {
      Object.entries(it.selecoes || {}).forEach(([gi, idxs]) => {
        const grupo = (prod.grupos || [])[Number(gi)];
        const opcoes = (Array.isArray(idxs) ? idxs : []).map(n => grupo && grupo.opcoes && grupo.opcoes[n]);
        if (!grupo || opcoes.some(o => !o)) valido = false;
        else selecoes[gi] = opcoes;
      });
    }
    const r = valido ? montarItem(prod, selecoes, AppState.lojaDados) : { erro: true };
    if (r.erro) { fora.push(it.nome || prod.nome); continue; }
    const obs = typeof it.obs === 'string' ? it.obs.slice(0, 120) : '';
    const novo = { ...r.item, ...(obs ? { obs } : {}), quantidade: Math.min(50, Math.max(1, Number(it.quantidade) || 1)) };
    if (it.unitarioCentavos != null && Number(it.unitarioCentavos) !== novo.unitarioCentavos) mudou.push(novo.nome);
    itens.push(novo);
  }
  return { itens, fora, mudou };
}
function remontarUltimoPedido(dados) {
  let salvo = null;
  try { salvo = JSON.parse(localStorage.getItem(CHAVE_ULTIMO(AppState.lojaId)) || 'null'); } catch (_) {}
  if (!salvo || !Array.isArray(salvo.itens)) return { itens: [], fora: [], mudou: [] };
  return remontarItens(salvo.itens, dados);
}
const listaNomes = (n) => n.length === 1 ? `"${n[0]}"` : `${n.length} itens`;
// Carrinho guardado de outra visita: confere preço e disponibilidade de HOJE e avisa o que mudou
function conferirCarrinhoSalvo(dados) {
  if (!carrinho.length) return;
  const { itens, fora, mudou } = remontarItens(carrinho, dados);
  if (!fora.length && !mudou.length) return;
  carrinho = itens;
  try { localStorage.setItem(chaveCarrinho(), JSON.stringify(carrinho)); } catch (_) {}
  atualizarBarraCarrinho();
  const avisos = [];
  if (fora.length) avisos.push(`${listaNomes(fora)} ${fora.length === 1 ? 'não está mais disponível e saiu' : 'não estão mais disponíveis e saíram'} da sacola`);
  if (mudou.length) avisos.push(`o preço de ${listaNomes(mudou)} mudou (a sacola já mostra o valor de hoje)`);
  showToast(`🛍️ Sua sacola foi atualizada: ${avisos.join('; ')}.`, 7000);
}
function mostrarPedirDeNovo(dados) {
  const box = document.getElementById('vt-repetir');
  if (!box) return;
  const { itens, fora, mudou } = remontarUltimoPedido(dados);
  if (!itens.length) { box.innerHTML = ''; return; }
  const avisos = [
    fora.length ? `⚠️ ${listaNomes(fora)} ${fora.length === 1 ? 'não está mais disponível' : 'não estão mais disponíveis'}` : '',
    mudou.length ? `⚠️ o preço de ${listaNomes(mudou)} mudou` : ''
  ].filter(Boolean);
  const total = itens.reduce((a, i) => a + i.unitarioCentavos * i.quantidade, 0);
  box.innerHTML = `
    <div class="card vt-repetir">
      <div><strong>🔁 Pedir de novo?</strong><small>${esc(itens.map(i => `${i.quantidade}x ${i.nome}`).join(' · '))}</small>${avisos.length ? `<small class="vt-repetir-aviso">${esc(avisos.join(' · '))}. Confira a sacola antes de enviar.</small>` : ''}</div>
      <button class="btn-primary" type="button" id="btn-repetir" style="width:auto;">${formatarCentavos(total)} · Repetir</button>
    </div>`;
  document.getElementById('btn-repetir').onclick = () => {
    if (!situacao.aberta && !agendaAtiva()) {
      showToast(situacao.pausada ? 'A loja pausou os pedidos. Tente em alguns minutos.' : 'A loja está fechada agora.', 5000);
      return;
    }
    carrinho = itens.map(i => ({ ...i }));
    localStorage.setItem(chaveCarrinho(), JSON.stringify(carrinho));
    atualizarBarraCarrinho();
    if (avisos.length) showToast(`${avisos.join(' · ')}. Confira a sacola antes de enviar.`, 6000);
    abrirModalCheckout();
  };
}

function adicionarAoCarrinho(item, qtd = 1) {
  qtd = Math.min(50, Math.max(1, Number(qtd) || 1));
  // Mesmo produto com as mesmas escolhas e a mesma observação: soma a quantidade em vez de criar outra linha
  const igual = carrinho.find(i => i.produtoId === item.produtoId && JSON.stringify(i.selecoes || {}) === JSON.stringify(item.selecoes || {}) && i.unitarioCentavos === item.unitarioCentavos && (i.obs || '') === (item.obs || ''));
  if (igual) igual.quantidade = Math.min(50, igual.quantidade + qtd);
  else carrinho.push({ ...item, quantidade: qtd });
  localStorage.setItem(chaveCarrinho(), JSON.stringify(carrinho));
  atualizarBarraCarrinho();
  try { navigator.vibrate && navigator.vibrate(40); } catch (_) {}
  showToast(qtd > 1 ? `${qtd}x ${item.nome} adicionado!` : `${item.nome} adicionado!`);
  rastrear('AddToCart', { valorCentavos: item.unitarioCentavos * qtd, itens: [{ id: item.produtoId, nome: item.nome, quantidade: qtd, unitarioCentavos: item.unitarioCentavos }] });
}

function atualizarBarraCarrinho() {
  const barra = document.getElementById('barra-carrinho');
  if (!barra) return;
  if (!carrinho.length) {
    barra.classList.add('hidden');
    return;
  }
  const totalCentavos = carrinho.reduce((acc, i) => acc + i.unitarioCentavos * i.quantidade, 0);
  const qtd = carrinho.reduce((acc, i) => acc + i.quantidade, 0);
  const resumo = document.getElementById('carrinho-resumo');
  resumo.textContent = qtd;
  resumo.setAttribute('aria-label', `${qtd} ${qtd === 1 ? 'item' : 'itens'}`);
  document.getElementById('carrinho-total').textContent = formatarCentavos(totalCentavos);
  barra.classList.remove('hidden');
}

// Dados do cliente ficam neste aparelho SÓ se ele marcar "Lembrar meus dados" (e nunca quando
// quem está mexendo é alguém da loja logado, ex.: o celular do balcão ou o do vendedor na demonstração).
// Enquanto a tela de finalizar está aberta, o que foi digitado fica só na memória (rascunho).
const CHAVE_CLIENTE = 'dados_cliente_v1';
let rascunho = null;
// 21/12/2026: quem está logado na equipe com a MESMA conta Google com que entrou como cliente está comprando para si
// (o dono testando a loja, alguém da equipe pedindo): vale como cliente e vê nome, WhatsApp e endereço da conta.
const ehAparelhoDaLoja = () => {
  const eq = auth.currentUser;
  if (!eq) return false;
  const cli = contaAtual();
  return !(cli && cli.uid === eq.uid);
};
function esquecerCliente() {
  try { localStorage.removeItem(CHAVE_CLIENTE); localStorage.removeItem(CHAVE_ENDERECOS); } catch (_) {}
}
function lerDadosCliente() {
  try { return JSON.parse(localStorage.getItem(CHAVE_CLIENTE) || '{}'); } catch (_) { return {}; }
}
function salvarDadosCliente(d) {
  try { localStorage.setItem(CHAVE_CLIENTE, JSON.stringify({ ...lerDadosCliente(), ...d })); } catch (_) {}
}

// Endereços salvos neste aparelho (Casa, Trabalho, Outro) com o pino do mapa
const CHAVE_ENDERECOS = 'enderecos_v1';
const APELIDOS = ['Casa', 'Trabalho', 'Outro'];
function lerEnderecos() {
  try {
    const lista = JSON.parse(localStorage.getItem(CHAVE_ENDERECOS) || 'null');
    if (Array.isArray(lista)) return lista.filter(e => e && APELIDOS.includes(e.apelido) && typeof e.endereco === 'string');
  } catch (_) {}
  const antigo = lerDadosCliente(); // aproveita o endereço único das versões anteriores
  return antigo.endereco ? [{ apelido: 'Casa', endereco: antigo.endereco, destino: coordsValidas(antigo.destino) ? antigo.destino : null }] : [];
}
function guardarEndereco(e) {
  try {
    const lista = lerEnderecos().filter(x => x.apelido !== e.apelido);
    lista.unshift(e);
    localStorage.setItem(CHAVE_ENDERECOS, JSON.stringify(lista.slice(0, APELIDOS.length)));
  } catch (_) {}
}

function removerEndereco(apelido) {
  try { localStorage.setItem(CHAVE_ENDERECOS, JSON.stringify(lerEnderecos().filter(x => x.apelido !== apelido))); } catch (_) {}
}

// 📍 Endereços da conta Google (20/12/2026): o cliente que entrou com o Google vê o endereço principal
// ("Entregar em") assim que abre a loja, com a entrega desta loja já calculada, e troca por outro em
// "Não é nesse endereço?": só neste pedido (fica nesta aba) ou como principal (vale em todas as lojas).
let enderecosDaConta = null; // null = sem conta (ou ainda carregando)
let aoMudarEnderecos = () => {};
let refazerCheckoutComConta = null; // o "finalizar pedido" aberto põe aqui como se refazer com o endereço da conta
const CHAVE_END_TEMP = 'dp_end_temp';
function enderecoTemporario() { try { return sessionStorage.getItem(CHAVE_END_TEMP) || ''; } catch (_) { return ''; } }
function marcarTemporario(apelido) { try { if (apelido) sessionStorage.setItem(CHAVE_END_TEMP, apelido); else sessionStorage.removeItem(CHAVE_END_TEMP); } catch (_) {} }
function enderecoEscolhidoDaConta() {
  const l = enderecosDaConta || [];
  const t = enderecoTemporario();
  if (!l.length || t === '_novo') return null;
  return l.find(e => e.apelido === t) || l.find(e => e.principal) || l[0];
}
// Conta primeiro (é a mesma em todo aparelho); do aparelho entram só os apelidos que a conta não tem
function mesclarEnderecos(doAparelho, daConta) {
  const out = (daConta || []).map(e => ({ ...e, conta: true }));
  (doAparelho || []).forEach(e => { if (!out.some(x => x.apelido === e.apelido)) out.push(e); });
  return out.slice(0, APELIDOS.length);
}
// Como fica a entrega desta loja nesse endereço (texto curto)
function entregaNoEndereco(loja, e) {
  const campos = e.campos || {};
  const km = (v) => String(v).replace('.', ',');
  const f = calcularFrete(loja, { ...(coordsValidas(e.destino) ? e.destino : {}), bairro: campos.bairro || '' });
  if (!f.configurado || f.semLoja) return { ok: true, html: '' };
  if (f.foraBairro) return { ok: false, html: `⚠️ <strong>Esta loja não entrega no bairro ${esc(campos.bairro || '')}.</strong> Você pode retirar na loja.` };
  if (f.fora) return { ok: false, html: `⚠️ <strong>Fora da área de entrega desta loja</strong>${f.distanciaKm != null ? ` (${km(f.distanciaKm)} km)` : ''}. Você pode retirar na loja.` };
  if (f.bloqueado) return { ok: false, html: `⚠️ A loja não entrega nessa região ${f.area.sempre ? 'no momento' : `das ${esc(f.area.inicio)} às ${esc(f.area.fim)}`}. Você pode retirar na loja.` };
  if (f.precisaLocal) return { ok: true, html: 'A entrega é calculada ao finalizar o pedido.' };
  return { ok: true, html: `🛵 Entrega <strong>${f.freteCentavos ? formatarCentavos(f.freteCentavos) : 'grátis'}</strong>${f.distanciaKm != null ? ` (${km(f.distanciaKm)} km)` : ''}` };
}
// O endereço escolhido em "Entregar em" vale também no carrinho já começado (só a parte do endereço)
function aplicarEscolhaNoRascunho() {
  if (!rascunho) return;
  const e = enderecoEscolhidoDaConta();
  Object.assign(rascunho, e
    ? { campos: { ...(e.campos || {}) }, destino: coordsValidas(e.destino) ? e.destino : null, pinoConfirmado: coordsValidas(e.destino), pinoManual: false, apelido: e.apelido }
    : { campos: {}, destino: null, pinoConfirmado: false, pinoManual: false });
}
function desenharEntregarEm(loja) {
  const box = document.getElementById('vt-entregar-em');
  if (!box) return;
  const lista = enderecosDaConta || [];
  const temp = enderecoTemporario();
  if (!lista.length || ehAparelhoDaLoja()) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.classList.remove('hidden');
  const e = enderecoEscolhidoDaConta();
  if (!e) {
    box.innerHTML = `<div class="vt-ent-linha">📍 <span>Você vai digitar <strong>outro endereço</strong> ao finalizar o pedido.</span></div>
      <div class="vt-ent-acoes"><button type="button" class="btn-outline-sm" data-ent-voltar>Usar meu endereço principal</button></div>`;
    box.querySelector('[data-ent-voltar]').onclick = () => { marcarTemporario(''); desenharEntregarEm(loja); };
    return;
  }
  const situ = entregaNoEndereco(loja, e);
  const soAgora = temp && temp === e.apelido && !e.principal;
  box.classList.toggle('vt-ent-fora', !situ.ok);
  box.innerHTML = `
    <div class="vt-ent-linha">📍 <span>Entregar em <strong>${esc(e.apelido)}</strong>${soAgora ? ' <i class="vt-ent-tag">só neste pedido</i>' : ''} · ${esc(e.endereco)}${situ.html ? `<small>${situ.html}</small>` : ''}</span></div>
    <div class="vt-ent-acoes"><button type="button" class="btn-outline-sm" data-ent-trocar>Não é nesse endereço?</button></div>
    <div class="vt-ent-lista hidden" data-ent-lista>
      ${lista.filter(x => x.apelido !== e.apelido).map(x => {
        const sx = entregaNoEndereco(loja, x);
        return `<div class="vt-ent-op"><span><strong>${esc(x.apelido)}</strong> · ${esc(x.endereco)}${sx.html ? `<small>${sx.html}</small>` : ''}</span>
          <span class="vt-ent-bts"><button type="button" class="btn-outline-sm" data-ent-temp="${esc(x.apelido)}">Só neste pedido</button><button type="button" class="btn-outline-sm" data-ent-princ="${esc(x.apelido)}">Tornar principal</button></span></div>`;
      }).join('')}
      ${soAgora ? '<div class="vt-ent-op"><span>Voltar para o endereço principal</span><span class="vt-ent-bts"><button type="button" class="btn-outline-sm" data-ent-voltar>Voltar</button></span></div>' : ''}
      <div class="vt-ent-op"><span>Outro endereço <small>Você digita ao finalizar o pedido.</small></span><span class="vt-ent-bts"><button type="button" class="btn-outline-sm" data-ent-temp="_novo">Digitar outro</button></span></div>
    </div>`;
  box.querySelector('[data-ent-trocar]').onclick = () => box.querySelector('[data-ent-lista]').classList.toggle('hidden');
  box.querySelectorAll('[data-ent-temp]').forEach(b => { b.onclick = () => { marcarTemporario(b.dataset.entTemp); aplicarEscolhaNoRascunho(); desenharEntregarEm(loja); }; });
  box.querySelectorAll('[data-ent-voltar]').forEach(b => { b.onclick = () => { marcarTemporario(''); aplicarEscolhaNoRascunho(); desenharEntregarEm(loja); }; });
  box.querySelectorAll('[data-ent-princ]').forEach(b => { b.onclick = async () => {
    b.disabled = true;
    const l = await enderecosConta('principalEndereco', { apelido: b.dataset.entPrinc });
    if (l) { enderecosDaConta = l; marcarTemporario(''); aplicarEscolhaNoRascunho(); showToast(`📍 ${b.dataset.entPrinc} agora é o seu endereço principal.`); }
    desenharEntregarEm(loja);
  }; });
}
// 🎁 Quadro "Seus benefícios aqui" (21/12/2026): saldo do cashback, prêmio e carimbos do cartão fidelidade (da conta Google)
// e os cupons que o dono marcou "Mostrar na loja" (estes aparecem para todos). "Usar" leva o benefício para o pedido.
// Cupom, prêmio e cashback não se somam: no fim do pedido entra o que dá mais desconto (o servidor confere tudo de novo).
async function carregarBeneficios(loja, u) {
  beneficios = null;
  desenharBeneficios(loja);
  if (!u || ehAparelhoDaLoja()) return;
  const b = await beneficiosConta(AppState.slug);
  if (contaAtual() !== u) return;
  beneficios = b;
  desenharBeneficios(loja);
}
function linhasBeneficios() {
  const b = beneficios && !ehAparelhoDaLoja() ? beneficios : null;
  const linhas = [];
  const cb = b && !b.equipe && !b.outraConta ? b.cashback : null;
  if (cb && cb.saldoCentavos > 0) {
    linhas.push({ ic: '💸', tit: `${formatarCentavos(cb.saldoCentavos)} de cashback`, sub: `Desconta nos produtos${cb.validoAte ? ` · vale até ${dataDM(cb.validoAte)}` : ''}`, usar: 'cb' });
  } else if (!contaAtual() && cashbackAtivo() && !ehAparelhoDaLoja()) {
    linhas.push({ ic: '💸', tit: `Ganhe ${esc(extra.cashback.percentual)}% de volta`, sub: 'Entre com a sua conta Google para juntar cashback e usar no próximo pedido.', entrar: true });
  }
  if (b && b.outraConta && cashbackAtivo()) linhas.push({ ic: '💸', tit: 'Seu cashback está em outra conta', sub: 'O seu WhatsApp está ligado a outra conta Google. Entre com ela para usar o saldo.' });
  const f = b && !b.equipe ? b.fidelidade : null;
  if (f && f.premios > 0) {
    linhas.push({ ic: '🎉', tit: `${f.premios > 1 ? `${f.premios} prêmios` : '1 prêmio'} de ${formatarCentavos(f.premioCentavos)}`, sub: 'do cartão fidelidade', usar: 'premio' });
  } else if (f && f.carimbos > 0) {
    linhas.push({ ic: '🎁', tit: `Cartão fidelidade: ${f.carimbos} de ${f.meta}`, sub: `Faltam ${f.meta - f.carimbos} pedido(s) para ganhar ${formatarCentavos(f.premioCentavos)}.` });
  }
  const semEntrega = modoOperacaoAtual(AppState.lojaDados || {}) === 'retirada';
  const cupons = (Array.isArray(extra.cuponsLoja) ? extra.cuponsLoja : []).filter(c => !(semEntrega && c.tipo === 'frete'));
  cupons.forEach(c => {
    const regras = [`cupom ${esc(c.codigo)}`];
    if (c.minimoCentavos) regras.push(`a partir de ${formatarCentavos(c.minimoCentavos)}`);
    if (c.validoAte) regras.push(`até ${dataDM(c.validoAte)}`);
    if (c.primeiraCompra) regras.push('só na 1ª compra');
    linhas.push({ ic: '🏷️', tit: esc(c.texto || 'Desconto'), sub: regras.join(' · '), usar: `cupom:${c.codigo}` });
  });
  return { linhas, daConta: Boolean(b) };
}
const dataDM = (d) => (d ? `${esc(String(d).slice(8, 10))}/${esc(String(d).slice(5, 7))}` : '');
function desenharBeneficios(loja) {
  const box = document.getElementById('vt-beneficios');
  if (!box) return;
  const { linhas, daConta } = linhasBeneficios();
  if (!linhas.length) { box.className = ''; box.innerHTML = ''; return; }
  const usaveis = linhas.filter(l => l.usar).length;
  const escolhido = (u) => (u === 'cb' ? escolhaBenef.cb : u.startsWith('cupom:') ? escolhaBenef.cupom === u.slice(6) : false);
  box.className = 'vt-benef';
  box.innerHTML = `
    <div class="vt-benef-tit">🎁 ${daConta ? 'Seus benefícios aqui' : 'Descontos desta loja'}</div>
    <div class="vt-benef-lista">${linhas.map(l => `
      <div class="vt-benef-it"><i aria-hidden="true">${l.ic}</i><span><b>${l.tit}</b><small>${l.sub}</small></span>
        ${l.usar ? `<button type="button" class="vt-benef-usar${escolhido(l.usar) ? ' ativo' : ''}" data-benef="${esc(l.usar)}">${escolhido(l.usar) ? '✓ No pedido' : 'Usar'}</button>`
          : l.entrar ? '<button type="button" class="vt-benef-usar" data-benef-entrar>Entrar</button>' : ''}</div>`).join('')}</div>
    ${usaveis > 1 ? '<small class="vt-benef-nota">Os descontos não se somam: no fim do pedido entra o que dá mais desconto.</small>' : ''}`;
  box.querySelectorAll('[data-benef]').forEach(bt => {
    bt.onclick = () => {
      const u = bt.dataset.benef;
      if (u === 'cb') escolhaBenef.cb = true;
      else if (u.startsWith('cupom:')) escolhaBenef.cupom = u.slice(6);
      desenharBeneficios(loja);
      if (carrinho.length) { abrirModalCheckout(); return; }
      showToast(u.startsWith('cupom:') ? `🏷️ Pronto! O cupom ${u.slice(6)} entra quando você finalizar o pedido. Agora escolha os produtos.` : '🎁 Pronto! O desconto entra quando você finalizar o pedido. Agora escolha os produtos.', 5000);
    };
  });
  const ent = box.querySelector('[data-benef-entrar]');
  if (ent) ent.onclick = async () => { await entrarComAviso(); };
}
async function carregarEnderecosDaConta(loja) {
  if (!contaAtual() || ehAparelhoDaLoja()) { enderecosDaConta = null; desenharEntregarEm(loja); return; }
  const l = await enderecosConta('enderecos', { slug: AppState.slug });
  if (!contaAtual()) return;
  enderecosDaConta = l;
  desenharEntregarEm(loja);
  if (l && l.length && refazerCheckoutComConta) refazerCheckoutComConta();
}
// WhatsApp com máscara (11) 98765-4321
function mascaraWhats(t) {
  const d = String(t || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '').slice(0, 11);
  if (d.length <= 2) return d ? `(${d}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}
const cacheFidelidade = new Map();
async function consultarFidelidade(whatsapp) {
  if (cacheFidelidade.has(whatsapp)) return cacheFidelidade.get(whatsapp);
  try {
    const r = await fetch(`/api/fidelidade?loja=${encodeURIComponent(AppState.slug)}&whats=${whatsapp}`);
    const d = r.ok ? await r.json() : null;
    if (d) cacheFidelidade.set(whatsapp, d);
    return d;
  } catch (_) { return null; }
}

// Modo visitante: estimar a entrega só com o CEP, antes de preencher nome ou WhatsApp
// Endereço escolhido no Guia de Lojas (só quando o cliente veio pelo Guia nesta aba).
// Serve de ponto de partida: o cliente ainda confere o número e confirma o pino no mapa.
function localDoGuia() {
  try {
    if (sessionStorage.getItem(chaveOrigem()) !== 'guia') return null;
    const l = JSON.parse(localStorage.getItem('dp_guia_local') || 'null');
    if (!l || l.exemplo || !coordsValidas({ lat: Number(l.lat), lng: Number(l.lng) })) return null;
    const cep = String(l.cep || '').replace(/\D/g, '');
    return { lat: Number(l.lat), lng: Number(l.lng), rotulo: String(l.rotulo || 'endereço do Guia').slice(0, 60), cep: cep.length === 8 ? cep : '' };
  } catch (_) { return null; }
}

function ligarSimuladorFrete(loja) {
  const form = document.getElementById('vt-simular-form');
  if (!form) return;
  // Veio do Guia com endereço: a estimativa já aparece, sem digitar nada
  const guia = localDoGuia();
  if (guia) {
    const campoG = document.getElementById('vt-simular-cep');
    const resG = document.getElementById('vt-simular-res');
    if (guia.cep) campoG.value = `${guia.cep.slice(0, 5)}-${guia.cep.slice(5)}`;
    const f = calcularFrete(loja, { lat: guia.lat, lng: guia.lng });
    const onde = `No endereço do Guia (${esc(guia.rotulo)})`;
    let t = '';
    if (f.semLoja) t = '';
    else if (f.fora) t = `📍 ${onde}: fica a ${f.distanciaKm} km, <strong>fora da área de entrega</strong>. Você pode pedir e retirar na loja.`;
    else if (f.bloqueado) t = `📍 ${onde}: a loja não entrega nessa região ${f.area.sempre ? 'no momento' : `das ${esc(f.area.inicio)} às ${esc(f.area.fim)}`}. Você pode retirar na loja.`;
    else if (!f.precisaLocal && !f.foraBairro && Number.isFinite(Number(f.freteCentavos)) && !(loja.frete && loja.frete.modo === 'bairro')) t = `📍 ${onde}: entrega por volta de <strong>${formatarCentavos(f.freteCentavos)}</strong>${f.distanciaKm != null ? ` (${f.distanciaKm} km)` : ''}. O valor exato sai quando você marcar sua casa no mapa.`;
    if (t) { resG.classList.remove('hidden'); resG.innerHTML = t; const box = document.getElementById('vt-simular'); if (box) box.open = true; }
  }
  const campo = document.getElementById('vt-simular-cep');
  const res = document.getElementById('vt-simular-res');
  campo.addEventListener('input', () => { const n = soDigitos(campo.value).slice(0, 8); campo.value = n.length > 5 ? `${n.slice(0, 5)}-${n.slice(5)}` : n; });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const mostrar = (t) => { res.classList.remove('hidden'); res.innerHTML = t; };
    if (soDigitos(campo.value).length !== 8) { mostrar('Digite os 8 números do CEP.'); return; }
    mostrar('🔎 Calculando...');
    const end = await buscarCep(campo.value);
    if (!end) { mostrar('CEP não encontrado. Confira os números.'); return; }
    const p = end.rua ? await localizarEndereco({ ...end, cep: campo.value }, loja.localizacao) : null;
    const porBairro = Boolean(loja.frete && loja.frete.modo === 'bairro' && end.bairro);
    if (!p && !porBairro) { mostrar(`📍 ${esc([end.bairro, end.cidade].filter(Boolean).join(', '))}: não deu para estimar pelo CEP. O valor exato aparece ao finalizar o pedido.`); return; }
    const f = calcularFrete(loja, { ...(p || {}), bairro: end.bairro });
    const onde = esc([end.rua, end.bairro].filter(Boolean).join(' – '));
    if (f.semLoja) mostrar('🏪 Esta loja ainda não marcou o endereço no mapa: por enquanto, peça e <strong>retire na loja</strong>.');
    else if (f.foraBairro) mostrar(`📍 ${onde}: a loja <strong>não entrega nesse bairro</strong>. Você pode pedir e retirar na loja.`);
    else if (f.fora) mostrar(`📍 ${onde}: fica a ${f.distanciaKm} km, <strong>fora da área de entrega</strong>. Você pode pedir e retirar na loja.`);
    else if (f.bloqueado) mostrar(`📍 ${onde}: a loja não entrega nessa região ${f.area.sempre ? 'no momento' : `das ${esc(f.area.inicio)} às ${esc(f.area.fim)}`}. Você pode retirar na loja.`);
    else if (f.precisaLocal) mostrar(`📍 ${onde}: o valor exato aparece ao finalizar o pedido.`);
    else mostrar(`📍 ${onde}: entrega por volta de <strong>${formatarCentavos(f.freteCentavos)}</strong>${f.distanciaKm != null ? ` (${f.distanciaKm} km)` : ''}. O valor exato sai quando você marcar sua casa no mapa.`);
  };
}

// ---- Endereço em partes (CEP, rua, número, bairro, complemento) ----
const soDigitos = (t) => String(t || '').replace(/\D/g, '');
function montarEnderecoTexto(c) {
  const linha = [c.rua, c.numero].filter(Boolean).join(', ');
  return [linha, c.bairro].filter(Boolean).join(' - ') + (c.compl ? ` (${c.compl})` : '');
}

// CEP → rua, bairro, cidade (ViaCEP, gratuito)
async function buscarCep(cep) {
  const n = soDigitos(cep);
  if (n.length !== 8) return null;
  try {
    const r = await fetch(`https://viacep.com.br/ws/${n}/json/`);
    const d = await r.json();
    return d && !d.erro ? { rua: d.logradouro || '', bairro: d.bairro || '', cidade: d.localidade || '', uf: d.uf || '' } : null;
  } catch (_) { return null; }
}

// Endereço → ponto no mapa (OpenStreetMap / Nominatim). Procura perto da loja primeiro.
// Só o endereço vai na busca (nunca nome ou telefone).
async function localizarEndereco(c, perto) {
  if (!c.rua) return null;
  const caixa = perto ? `&viewbox=${perto.lng - 0.35},${perto.lat + 0.35},${perto.lng + 0.35},${perto.lat - 0.35}` : '';
  const tentativas = [];
  const params = new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'br', addressdetails: '1', 'accept-language': 'pt-BR', street: `${c.numero ? c.numero + ' ' : ''}${c.rua}` });
  if (c.cidade) params.set('city', c.cidade);
  if (c.uf) params.set('state', c.uf);
  if (soDigitos(c.cep).length === 8) params.set('postalcode', soDigitos(c.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2'));
  tentativas.push(params.toString() + caixa);
  tentativas.push(new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'br', addressdetails: '1', 'accept-language': 'pt-BR', q: [c.rua + (c.numero ? ', ' + c.numero : ''), c.bairro, c.cidade, c.uf].filter(Boolean).join(', ') }).toString() + caixa);
  const chaveCache = tentativas[0];
  if (cacheEndereco.has(chaveCache)) return cacheEndereco.get(chaveCache);
  let achou = null;
  for (const t of tentativas) {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?${t}`);
      if (!r.ok) break; // bloqueado ou fora do ar (429/5xx): vai direto para o 2º serviço
      const lista = await r.json();
      if (Array.isArray(lista) && lista[0]) {
        const ad = lista[0].address || {};
        const ruaAchada = ad.road || ad.pedestrian || ad.residential || '';
        const limparRua = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^(rua|r\.|avenida|av\.?|travessa|tv\.?|alameda|al\.?|estrada|rodovia|praca)\s+/, '').trim();
        const digitada = limparRua(c.rua), achadaLimpa = limparRua(ruaAchada);
        const suspeito = Boolean(ruaAchada && digitada && !achadaLimpa.includes(digitada) && !digitada.includes(achadaLimpa));
        achou = { lat: Number(lista[0].lat), lng: Number(lista[0].lon), exato: !suspeito && ['house', 'building', 'place'].includes(lista[0].addresstype), suspeito, ruaAchada };
        break;
      }
    } catch (_) { break; }
  }
  if (!achou) achou = await localizarPhoton(c, perto);
  if (achou) cacheEndereco.set(chaveCache, achou); // o mesmo endereço não é procurado duas vezes
  return achou;
}
const cacheEndereco = new Map();
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

// 2º serviço de busca (Photon, gratuito): só quando o 1º falha ou não acha. Para não errar de cidade,
// só aceita resultado na MESMA cidade (quando conhecida), com o nome da rua batendo e perto da loja.
async function localizarPhoton(c, perto) {
  try {
    const q = [`${c.rua}${c.numero ? ' ' + c.numero : ''}`, c.bairro, c.cidade, c.uf].filter(Boolean).join(', ');
    const caixa = perto ? `&bbox=${perto.lng - 0.35},${perto.lat - 0.35},${perto.lng + 0.35},${perto.lat + 0.35}&lat=${perto.lat}&lon=${perto.lng}` : '';
    const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5${caixa}`);
    if (!r.ok) return null;
    const d = await r.json();
    const ruaDigitada = semAcento(c.rua).replace(/^(rua|r\.|avenida|av\.?|travessa|tv\.?|alameda|al\.?|estrada|rodovia|praca|praça)\s+/, '');
    const ok = (d.features || []).find(f => {
      const pr = f.properties || {};
      if (pr.countrycode && pr.countrycode !== 'BR') return false;
      if (c.cidade && pr.city && semAcento(pr.city) !== semAcento(c.cidade)) return false;
      const rua = semAcento(pr.type === 'street' ? pr.name : pr.street);
      return Boolean(rua && ruaDigitada && rua.includes(ruaDigitada));
    });
    if (!ok) return null;
    const [lng, lat] = ok.geometry.coordinates;
    const pr = ok.properties;
    return { lat: Number(lat), lng: Number(lng), exato: pr.type === 'house' && c.numero && String(pr.housenumber || '') === String(c.numero) };
  } catch (_) { return null; }
}

// Ponto no mapa → rua e bairro (para quem usa o GPS e não sabe o endereço de cabeça)
async function enderecoDoPonto(p) {
  try {
    let a = null;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${p.lat}&lon=${p.lng}&zoom=18&addressdetails=1&accept-language=pt-BR`);
      const d = r.ok ? await r.json() : null;
      a = d && d.address && (d.address.road || d.address.pedestrian || d.address.residential) ? d.address : null;
    } catch (_) {}
    // 1º serviço fora do ar ou sem a rua: pergunta ao 2º (Photon)
    if (!a) {
      try {
        const r = await fetch(`https://photon.komoot.io/reverse?lat=${p.lat}&lon=${p.lng}&limit=1`);
        const f = r.ok ? ((await r.json()).features || [])[0] : null;
        const pr = (f && f.properties) || {};
        if (pr.street || pr.name) a = { road: pr.street || (pr.type === 'street' ? pr.name : ''), house_number: pr.housenumber || '', suburb: pr.district || pr.locality || '', city: pr.city || '', postcode: pr.postcode || '' };
      } catch (_) {}
    }
    a = a || {};
    const e = { rua: a.road || a.pedestrian || a.residential || '', numero: a.house_number || '',
      bairro: a.suburb || a.neighbourhood || a.quarter || a.city_district || a.residential || a.borough || a.district || a.hamlet || '',
      cidade: a.city || a.town || a.village || a.municipality || '', uf: String(a['ISO3166-2-lvl4'] || '').replace(/^BR-/, ''), cep: soDigitos(a.postcode) };
    // O mapa não sabe o bairro (ou a rua)? O CEP da rua sabe (ViaCEP)
    if ((!e.bairro || !e.rua) && e.cep.length === 8) {
      const v = await buscarCep(e.cep);
      if (v) { e.bairro = e.bairro || v.bairro; e.rua = e.rua || v.rua; e.cidade = e.cidade || v.cidade; e.uf = e.uf || v.uf; }
    }
    return e;
  } catch (_) { return null; }
}

// Mesma conta do Worker (descontoDoCupom), só para mostrar o total; o Worker refaz ao receber o pedido
function contaCupom(regra, { subtotalCentavos, descontoFidelidadeCentavos = 0, freteCentavos = 0, tipoEntrega }) {
  if (!regra) return { desconto: 0 };
  if (Number(regra.minimoCentavos) > 0 && subtotalCentavos < Number(regra.minimoCentavos)) return { desconto: 0, erro: `Vale para pedidos a partir de ${formatarCentavos(Number(regra.minimoCentavos))} (sem a entrega).` };
  if (regra.tipo === 'frete') {
    if (tipoEntrega !== 'entrega') return { desconto: 0, erro: 'Cupom de entrega grátis: vale só com entrega.' };
    if (!(freteCentavos > 0)) return { desconto: 0, erro: 'Sua entrega já está sem taxa.' };
    return { desconto: freteCentavos };
  }
  const base = Math.max(0, subtotalCentavos - descontoFidelidadeCentavos);
  let d = regra.tipo === 'percentual' ? Math.floor(base * Number(regra.valor) / 100) : Math.min(Number(regra.valor) || 0, base);
  if (regra.tipo === 'percentual' && Number(regra.maxDescontoCentavos) > 0) d = Math.min(d, Number(regra.maxDescontoCentavos));
  return { desconto: Math.max(0, d) };
}

function abrirModalCheckout() {
  const modal = document.getElementById('modal-checkout');
  const content = document.getElementById('modal-checkout-conteudo');
  const loja = AppState.lojaDados || {};
  const subtotalCentavos = carrinho.reduce((acc, i) => acc + i.unitarioCentavos * i.quantidade, 0);
  const daLoja = ehAparelhoDaLoja();
  const guardado = daLoja ? {} : lerDadosCliente();
  const enderecosGuardados = daLoja ? [] : lerEnderecos();
  const temGuardado = Boolean(guardado.nome || guardado.whatsapp || enderecosGuardados.length);
  // Os campos começam VAZIOS. Dados salvos só entram quando a pessoa toca em "Sou eu".
  // 📍 Exceção: quem entrou com o Google começa no endereço escolhido em "Entregar em" (é da conta, não do aparelho)
  const daConta = !daLoja && contaAtual() ? (enderecosDaConta || []) : [];
  if (!rascunho) rascunho = { campos: {}, lembrar: !daLoja, confirmado: false };
  // 21/12/2026: o endereço da conta entra sempre que a rua ainda está vazia (uma vez por pedido), também quando
  // o carrinho foi aberto antes de os endereços da conta chegarem, antes de entrar com o Google ou depois do "Sou eu".
  {
    const e = daLoja || !contaAtual() ? null : enderecoEscolhidoDaConta();
    const ruaVazia = !String((rascunho.campos && rascunho.campos.rua) || '').trim();
    if (e && ruaVazia && !rascunho.enderecoContaUsado) Object.assign(rascunho, { campos: { ...(e.campos || { rua: e.endereco || '' }) }, destino: coordsValidas(e.destino) ? e.destino : null, pinoConfirmado: coordsValidas(e.destino), pinoManual: false, apelido: e.apelido, enderecoContaUsado: true });
  }
  const salvo = rascunho.confirmado ? { ...guardado, ...rascunho } : { ...rascunho };
  const c0 = salvo.campos || {};
  const temFrete = calcularFrete(loja, null).configurado;
  let destino = coordsValidas(salvo.destino) ? salvo.destino : null;
  const enderecos = mesclarEnderecos(rascunho.confirmado ? enderecosGuardados : [], daConta);
  let apelido = salvo.apelido && APELIDOS.includes(salvo.apelido) ? salvo.apelido : (enderecos[0] ? enderecos[0].apelido : 'Casa');
  let mapa = null;
  let pinoConfirmado = Boolean(destino && salvo.pinoConfirmado); // o cliente tocou em "Confirmar este local"
  let pinoManual = Boolean(destino && salvo.pinoManual);         // arrastou o mapa/tocou (não veio do endereço digitado nem do GPS)
  if (destino && !pinoConfirmado && enderecos.some(e => e.gpsVerificado && coordsValidas(e.destino) && e.destino.lat === destino.lat && e.destino.lng === destino.lng)) pinoConfirmado = true;
  const lembrarPino = () => { if (rascunho) { rascunho.destino = destino; rascunho.pinoConfirmado = pinoConfirmado; rascunho.pinoManual = pinoManual; } };
  let ignorarMovimento = false;
  // Mapa travado: rolar a página por cima dele não mexe no pino. Só destrava com "Ajustar o pino"; confirmar trava de novo.
  let ajustandoMapa = false;
  let descontoPremio = 0;     // prêmio do cartão fidelidade escolhido (o Worker confere de novo)
  let premioAplicado = 0;     // prêmio que entrou de fato (não se soma com cupom nem cashback)
  let usarPremio = false;
  // 🏷️ Cupom (só o código vai para o Worker), 💸 cashback e 📅 agendamento: ficam no rascunho ao redesenhar
  const lojaFechada = !situacao.aberta;
  let cupomAtual = rascunho.cupomMk || null;      // { codigo, texto, regra }
  if (escolhaBenef.cb) { rascunho.usarCb = true; escolhaBenef.cb = false; }
  let usarCb = rascunho.usarCb !== false;
  let saldoCb = 0, validadeCb = null;
  let quando = lojaFechada ? 'agendar' : (rascunho.quando === 'agendar' && agendaAtiva() ? 'agendar' : 'agora');
  let agendaDias = null;
  let descontoCupom = 0, avisoCupom = '', descontoCb = 0, seqCb = 0;
  const campo = 'width:100%; padding:11px 12px; margin:4px 0 10px; border:1.5px solid var(--border); border-radius:12px;';
  const rotulo = 'display:block; font-size:13px; font-weight:700;';
  // Cabeçalho de cada cartão (ícone colorido, título e explicação)
  const etapa = (ic, cor, titulo, sub) => `<div class="ck2-bt"><span class="ck2-n ck2-${cor}" aria-hidden="true">${ic}</span><span><b>${titulo}</b>${sub ? `<small>${sub}</small>` : ''}</span></div>`;
  const qtdItens = carrinho.reduce((a, i) => a + (Number(i.quantidade) || 0), 0);
  content.classList.add('ck2');

  content.innerHTML = `
    <div class="vt-gaveta-alca" aria-hidden="true"></div>
    <div class="ck2-cab">
      <span class="ck2-ic" aria-hidden="true">🛍️</span>
      <span class="ck2-tit"><b>Finalizar pedido</b><small>${esc(loja.nome || '')} · 3 passos rápidos</small></span>
      <button class="ck2-x" id="fechar-checkout" type="button" aria-label="Fechar">✕</button>
    </div>
    <div class="ck2-bl">
      ${etapa('🧾', 'la', 'Sua sacola', `${qtdItens} ${qtdItens === 1 ? 'item' : 'itens'}`)}
      ${carrinho.map((item, idx) => `
        <div class="chk-item">
          <div class="chk-item-nome">
            <strong>${esc(item.nome)}</strong>
            ${(item.detalhes || []).length ? `<small>${esc(item.detalhes.join(' | '))}</small>` : ''}
            ${item.obs ? `<small class="chk-item-obs">📝 ${esc(item.obs)}</small>` : ''}
            <span class="chk-item-preco">${formatarCentavos(item.unitarioCentavos * item.quantidade)}</span>
          </div>
          <div class="chk-qtd" role="group" aria-label="Quantidade de ${esc(item.nome)}">
            ${item.quantidade > 1
              ? `<button type="button" data-menos="${idx}" aria-label="Tirar 1">−</button>`
              : `<button type="button" data-rem="${idx}" aria-label="Tirar ${esc(item.nome)} do pedido">🗑️</button>`}
            <span>${esc(item.quantidade)}</span>
            <button type="button" data-mais="${idx}" aria-label="Pôr mais 1" ${item.quantidade >= 50 ? 'disabled' : ''}>+</button>
          </div>
        </div>
      `).join('')}
    </div>

    ${agendaAtiva() ? `
    <div class="ck2-bl chk-quando" id="chk-quando">
      ${etapa('📅', 've', 'Quando?', lojaFechada ? 'A loja está fechada agora: escolha o dia e a hora' : 'Agora ou num horário marcado')}
      ${lojaFechada ? '' : `<div class="chk-tipo ck2-quad">
        <label><input type="radio" name="chk-quando" value="agora" ${quando === 'agora' ? 'checked' : ''} /><span class="chk-pag-ic">⚡</span>Agora</label>
        <label><input type="radio" name="chk-quando" value="agendar" ${quando === 'agendar' ? 'checked' : ''} /><span class="chk-pag-ic">📅</span>Agendar</label>
      </div>`}
      <div id="chk-agenda" class="chk-agenda${quando === 'agendar' ? '' : ' hidden'}">
        <div class="chk-ag-dias" id="chk-ag-dia" role="group" aria-label="Dia"><small>Carregando os horários…</small></div>
        <div class="chk-ag-horas" id="chk-ag-hora" role="group" aria-label="Horário"></div>
        <p class="gc-dica" id="chk-ag-resumo"></p>
      </div>
    </div>` : ''}

    ${temGuardado && !rascunho.confirmado ? `
      <div class="chk-salvo" id="chk-salvo">
        <div><strong>👋 Já pediu neste aparelho?</strong><small>Tem dados salvos de ${esc(String(guardado.nome || 'um cliente').split(/\s+/)[0])}.</small></div>
        <div class="chk-salvo-botoes">
          <button type="button" class="btn-primary" data-salvo="usar">Sou eu, preencher</button>
          <button type="button" class="btn-outline-sm" data-salvo="apagar">Não sou eu</button>
        </div>
      </div>` : ''}

    <div class="ck2-bl">
    ${etapa('👤', 'az', '1. Seus dados', 'Para a loja falar com você')}
    <label for="chk-nome" style="${rotulo}">Seu Nome</label>
    <input id="chk-nome" type="text" autocomplete="name" autocapitalize="words" enterkeyhint="next" placeholder="Ex: João Silva" value="${esc(salvo.nome || '')}" style="${campo}" />

    <label for="chk-whats" style="${rotulo}">WhatsApp (com DDD)</label>
    <input id="chk-whats" type="tel" inputmode="numeric" autocomplete="tel-national" placeholder="(11) 98765-4321" value="${esc(mascaraWhats(salvo.whatsapp || ''))}" style="${campo}" />
    <p class="chk-whats-conf hidden" id="chk-whats-conf"></p>
    <p class="gc-dica" style="margin:-6px 0 10px;">Usado só para falar sobre este pedido${loja.fidelidade && loja.fidelidade.ativo ? ' e para o seu cartão fidelidade' : ''}.</p>
    ${cashbackAtivo() ? `<div class="chk-fid chk-cb" id="chk-cb">💸 <span>Esta loja devolve <strong>${esc(extra.cashback.percentual)}% em cashback</strong> para usar no próximo pedido. Digite seu WhatsApp para ver o seu saldo.</span></div>` : cashbackSoSaldo() ? '<div class="chk-fid chk-cb hidden" id="chk-cb"></div>' : ''}
    ${loja.fidelidade && loja.fidelidade.ativo ? `<div class="chk-fid" id="chk-fid">🎁 <span>Esta loja tem <strong>cartão fidelidade</strong>: a cada ${esc(loja.fidelidade.meta || 10)} pedidos você ganha ${formatarCentavos(loja.fidelidade.premioCentavos || 0)} de desconto. Digite seu WhatsApp para ver seus carimbos.</span></div>` : ''}

    ${daLoja ? '<p class="gc-dica">🔒 Você está logado na loja: os dados deste cliente não ficam salvos neste aparelho.</p>' : `
    <label class="chk-lembrar"><input type="checkbox" id="chk-lembrar" ${rascunho.lembrar ? 'checked' : ''} /> <span>Lembrar meus dados neste aparelho <small>Desmarque se o celular não for seu.</small></span></label>`}

    <label class="chk-lembrar"><input type="checkbox" id="chk-optin" ${!daLoja && salvo.optInMarketing ? 'checked' : ''} /> <span>Aceito receber promoções desta loja no WhatsApp <small>Opcional. Você pode pedir para parar a qualquer momento.</small></span></label>

    </div>

    <div class="ck2-bl">
    ${etapa('🛵', 've', '2. Entrega', 'Como quer receber?')}
    <div class="chk-tipo ck2-seg">
      ${modoOperacaoAtual(loja) === 'retirada'
        ? `<label><input type="radio" name="chk-tipo" value="entrega" disabled /> 🛵 Entrega <small>(${modoOperacaoAtual({ modoOperacao: loja.modoOperacao }) === 'retirada' ? 'hoje não' : 'esta loja não entrega'})</small></label><label><input type="radio" name="chk-tipo" value="retirada" checked /> 🏪 Retirar na loja</label>`
        : `<label><input type="radio" name="chk-tipo" value="entrega" ${salvo.tipo !== 'retirada' ? 'checked' : ''} /> 🛵 Entrega</label>
      <label><input type="radio" name="chk-tipo" value="retirada" ${salvo.tipo === 'retirada' ? 'checked' : ''} /> 🏪 Retirar na loja</label>`}
    </div>
    ${loja.mostrarEndereco && loja.enderecoTexto ? `<p class="gc-dica${salvo.tipo === 'retirada' || modoOperacaoAtual(loja) === 'retirada' ? '' : ' hidden'}" id="chk-retirada-em" style="margin:-6px 0 10px;">🏪 Retirada em: <strong>${esc(loja.enderecoTexto)}</strong></p>` : ''}

    <div id="box-entrega">
      ${enderecos.length ? `
        <label style="${rotulo}">Seus endereços</label>
        <div class="chk-enderecos">
          ${enderecos.map(e => `<div class="chk-end-wrap"><button type="button" class="chk-end" data-end="${esc(e.apelido)}"><strong>${e.apelido === 'Casa' ? '🏠' : e.apelido === 'Trabalho' ? '💼' : '📍'} ${esc(e.apelido)}${e.conta ? ' <i class="chk-na-conta">☁️ na conta</i>' : ''}</strong><small>${esc(e.endereco)}</small>${e.gpsVerificado ? '<span class="chk-selo-gps">📍 Pino GPS confirmado</span>' : ''}</button><button type="button" class="chk-end-del" data-del="${esc(e.apelido)}" aria-label="Apagar endereço ${esc(e.apelido)}">✕</button></div>`).join('')}
          <button type="button" class="chk-end" data-end="_novo"><strong>＋ Novo</strong><small>outro endereço</small></button>
        </div>` : ''}
      <div class="chk-end-grade">
        <div class="cep"><label for="chk-cep" style="${rotulo}">CEP <small style="font-weight:400;">(opcional)</small></label>
          <input id="chk-cep" type="tel" inputmode="numeric" autocomplete="postal-code" maxlength="9" placeholder="00000-000" value="${esc(c0.cep || '')}" style="${campo}" /></div>
        <div class="rua"><label for="chk-rua" style="${rotulo}">Rua / Avenida</label>
          <input id="chk-rua" type="text" autocomplete="address-line1" placeholder="Rua das Flores" value="${esc(c0.rua || (c0.rua === undefined && salvo.endereco ? salvo.endereco : ''))}" style="${campo}" /></div>
        <div class="num"><label for="chk-numero" style="${rotulo}">Número</label>
          <input id="chk-numero" type="text" inputmode="numeric" placeholder="123" value="${esc(c0.numero || '')}" style="${campo}" /></div>
        <div class="bairro"><label for="chk-bairro" style="${rotulo}">Bairro</label>
          <input id="chk-bairro" type="text" autocomplete="address-level3" placeholder="Centro" value="${esc(c0.bairro || '')}" style="${campo}" /></div>
        <div class="compl"><label for="chk-compl" style="${rotulo}">Complemento / referência</label>
          <input id="chk-compl" type="text" autocomplete="address-line2" placeholder="Apto 12, portão azul, perto da padaria" value="${esc(c0.compl || '')}" style="${campo}" /></div>
      </div>
      <label style="${rotulo}">Tipo de local</label>
      <div class="chk-tipo chk-tipo-local ck2-quad">
        ${[['casa', '🏠', 'Casa / prédio'], ['condominio', '🏢', 'Condomínio fechado'], ['rural', '🌳', 'Sítio / chácara']].map(([v, i, t]) => `<label><input type="radio" name="chk-local" value="${v}" ${(c0.tipoLocal || 'casa') === v ? 'checked' : ''} /><span class="chk-pag-ic">${i}</span>${t}</label>`).join('')}
      </div>
      <label class="chk-lembrar" style="margin-top:2px;"><input type="checkbox" id="chk-outro" ${c0.recebedorNome ? 'checked' : ''} /> <span>Outra pessoa vai receber <small>Ex.: pedido para seus pais ou para o trabalho.</small></span></label>
      <div id="chk-box-recebedor" class="chk-end-grade${c0.recebedorNome ? '' : ' hidden'}">
        <div class="bairro"><label for="chk-rec-nome" style="${rotulo}">Nome de quem recebe</label>
          <input id="chk-rec-nome" type="text" placeholder="Ex.: Dona Maria" value="${esc(c0.recebedorNome || '')}" style="${campo}" /></div>
        <div class="bairro"><label for="chk-rec-whats" style="${rotulo}">WhatsApp de quem recebe</label>
          <input id="chk-rec-whats" type="tel" inputmode="numeric" placeholder="(opcional)" value="${esc(mascaraWhats(c0.recebedorWhats || ''))}" style="${campo}" /></div>
      </div>
      ${temFrete ? `
        <div class="chk-mapa-topo">
          <label style="${rotulo}">Confira no mapa</label>
          <button class="btn-outline-sm" id="chk-gps" type="button">📍 Estou em casa (usar GPS)</button>
        </div>
        <p class="chk-mapa-status" id="chk-mapa-status">Digite a rua e o número: o mapa vai até lá sozinho.</p>
        <div class="chk-mapa-wrap travado"><div id="chk-mapa" class="chk-mapa"></div><div class="chk-pino-centro inativo" id="chk-pino" aria-hidden="true"><span>📍</span></div><button type="button" class="chk-mapa-ajustar" id="chk-ajustar">✋ Ajustar o pino no mapa</button></div>
        <p class="gc-dica">O mapa fica <strong>travado</strong> para não mudar sem querer quando você rola a tela. Para mudar, toque em <strong>✋ Ajustar o pino</strong> e arraste o mapa até a ponta do pino ficar <strong>em cima do seu portão</strong>.</p>
        <div class="chk-confirmar hidden" id="chk-confirmar"></div>
      ` : ''}
      <label style="${rotulo}">Salvar este endereço como</label>
      <div class="chk-tipo ck2-seg" id="chk-apelidos">
        ${APELIDOS.map(a => `<label><input type="radio" name="chk-apelido" value="${a}" ${a === apelido ? 'checked' : ''} /> ${a}</label>`).join('')}
      </div>
      ${!daLoja && contaAtual() ? `<label class="chk-lembrar"><input type="checkbox" id="chk-salvar-conta" ${rascunho.salvarNaConta === false ? '' : 'checked'} /> <span>Guardar este endereço na minha conta Google <small>Assim ele aparece em qualquer aparelho e nas outras lojas. Quem recebe não fica guardado.</small></span></label>` : ''}
    </div>

    </div>

    <div class="ck2-bl">
    <label style="${rotulo}" for="chk-obs">Alguma observação? <small style="font-weight:400; color:var(--text-muted);">(opcional)</small></label>
    <textarea id="chk-obs" rows="2" maxlength="200" placeholder="Ex.: sem cebola, pizza bem passada, não tocar a campainha" style="${campo} resize:vertical; font:inherit;">${esc(rascunho.observacao || '')}</textarea>

    </div>

    <div class="ck2-bl">
    ${etapa('💳', 'ro', '3. Pagamento', 'Como vai pagar?')}
    ${lojaPedeCpf(loja) ? `
    <label style="${rotulo}" for="chk-cpf">CPF ou CNPJ na nota <small style="font-weight:400; color:var(--text-muted);">(opcional, para a Nota Fiscal Paulista)</small></label>
    <input id="chk-cpf" type="text" inputmode="numeric" autocomplete="off" maxlength="18" placeholder="Deixe em branco se não quiser" value="${esc(mascaraDigitando(cpfNotaDigitado))}" style="${campo}" />` : ''}

    <div class="chk-tipo chk-pag ck2-quad${cartaoOnlineLigado(loja) ? ' chk-pag-4' : ''}" id="chk-pagamento">
      ${opcoesPagamento(loja).map(([v, i, t]) => `<label><input type="radio" name="chk-pag" value="${v}" ${pagamentoInicial(loja, rascunho.pagamento) === v ? 'checked' : ''} /><span class="chk-pag-ic">${i}</span>${t}</label>`).join('')}
    </div>
    <p class="gc-dica chk-pag-dica" id="chk-pag-dica"></p>
    ${cartaoOnlineLigado(loja) ? `
    <div id="box-cartao" class="hidden chk-cartao">
      <label for="chk-cartao-email" style="${rotulo}">E-mail para o comprovante do cartão</label>
      <input id="chk-cartao-email" type="email" inputmode="email" autocomplete="email" maxlength="120" placeholder="voce@email.com" value="${esc(rascunho.emailCartao || '')}" style="${campo}" />
      <div id="chk-cartao-form" class="chk-cartao-form"><p class="gc-dica">Carregando o formulário seguro do Mercado Pago...</p></div>
      <p class="gc-dica chk-cartao-nota">🔒 À vista, no crédito. Os dados do cartão vão direto para o Mercado Pago: a loja não vê o número do cartão.</p>
    </div>` : ''}

    <div id="box-troco" class="hidden" style="margin-bottom:10px;">
      <label for="chk-troco" style="${rotulo}">Troco para quanto? (R$)</label>
      <input id="chk-troco" type="number" inputmode="decimal" placeholder="Ex: 100 (deixe em branco se não precisar)" value="${esc(rascunho.troco || '')}" style="${campo}" />
    </div>
    <div id="chk-seguro"></div>
    </div>

    <div class="ck2-bl chk-resumo">
      ${etapa('🧮', 'la', 'Resumo', '')}
      <div><span>Subtotal</span><span>${formatarCentavos(subtotalCentavos)}</span></div>
      <div id="chk-linha-frete"><span>Entrega</span><span id="chk-frete">—</span></div>
      <div id="chk-linha-premio" class="hidden"><span>🎁 Prêmio fidelidade</span><span id="chk-premio"></span></div>
      <div id="chk-linha-cupom" class="hidden"><span id="chk-cupom-nome">🏷️ Cupom</span><span id="chk-cupom-valor"></span></div>
      <div id="chk-linha-cb" class="hidden"><span>💸 Cashback usado</span><span id="chk-cb-valor"></span></div>
      <p id="chk-nao-soma" class="gc-dica chk-nao-soma hidden" role="status"></p>
      ${extra.temCupons && !mesaQr ? `<div class="chk-cupom" id="chk-cupom-box">
        <div class="chk-cupom-linha${cupomAtual ? ' hidden' : ''}" id="chk-cupom-form">
          <input id="chk-cupom" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="20" placeholder="Tem cupom? Digite o código" aria-label="Código do cupom" />
          <button type="button" class="btn-outline-sm" id="chk-cupom-aplicar">Aplicar</button>
        </div>
        <div class="chk-cupom-ok${cupomAtual ? '' : ' hidden'}" id="chk-cupom-ok"></div>
        <small class="chk-cupom-msg hidden" id="chk-cupom-msg" role="status"></small>
        ${(extra.cuponsLoja || []).length ? `<div class="chk-cupons-loja" id="chk-cupons-loja"><small>Cupons desta loja:</small>${extra.cuponsLoja.map(c => `<button type="button" class="chk-cupom-chip" data-cupom-usar="${esc(c.codigo)}"><b>${esc(c.codigo)}</b> ${esc(c.texto || '')}</button>`).join('')}</div>` : ''}
      </div>` : ''}
      <div class="chk-total"><span>Total</span><strong id="chk-total">${formatarCentavos(subtotalCentavos)}</strong></div>
      <p id="chk-aviso-frete" class="chk-aviso hidden"></p>
    </div>

    <div id="chk-turnstile" class="chk-turnstile"></div>
    <div id="chk-faltando" class="chk-faltando hidden" role="alert"></div>
    <div class="vt-gaveta-rodape"><button class="btn-primary" id="btn-enviar-pedido">Enviar pedido · ${formatarCentavos(subtotalCentavos)}</button></div>
    <p class="gc-dica" style="text-align:center; margin-top:8px;">Seus dados são usados só para este pedido. <a href="/privacidade?loja=${esc(AppState.slug)}" target="_blank" rel="noopener">Política de Privacidade</a></p>
  `;

  modal.classList.remove('hidden');
  prepararTurnstile(document.getElementById('chk-turnstile'));
  refazerCheckoutComConta = () => {
    const rua = document.getElementById('chk-rua');
    if (modal.classList.contains('hidden') || !rua || rua.value.trim()) return;
    guardarCampos();
    if (mapa) { mapa.remove(); mapa = null; }
    abrirModalCheckout();
  };
  const fecharCheckout = () => { guardarCampos(); avisarCarrinhoAbandonado(false); modal.classList.add('hidden'); if (mapa) { mapa.remove(); mapa = null; } };
  document.getElementById('chk-whats').addEventListener('change', () => { guardarCampos(); avisarCarrinhoAbandonado(true); });
  document.getElementById('fechar-checkout').onclick = fecharCheckout;

  // − / + / 🗑️ nos itens: guarda o que já foi digitado, muda o carrinho e redesenha a tela no mesmo lugar
  const mudarItem = (idx, delta) => {
    guardarCampos();
    const item = carrinho[idx];
    if (!item) return;
    if (delta === null || item.quantidade + delta < 1) carrinho.splice(idx, 1);
    else item.quantidade = Math.min(50, item.quantidade + delta);
    localStorage.setItem(chaveCarrinho(), JSON.stringify(carrinho));
    atualizarBarraCarrinho();
    if (mapa) { mapa.remove(); mapa = null; }
    if (!carrinho.length) { modal.classList.add('hidden'); return; }
    const rolagem = content.scrollTop;
    abrirModalCheckout();
    content.scrollTop = rolagem;
  };
  content.querySelectorAll('button[data-rem]').forEach(btn => { btn.onclick = () => mudarItem(Number(btn.dataset.rem), null); });
  content.querySelectorAll('button[data-menos]').forEach(btn => { btn.onclick = () => mudarItem(Number(btn.dataset.menos), -1); });
  content.querySelectorAll('button[data-mais]').forEach(btn => { btn.onclick = () => mudarItem(Number(btn.dataset.mais), 1); });

  const campoCpf = document.getElementById('chk-cpf');
  if (campoCpf) { ligarMascaraDocumento(campoCpf); campoCpf.addEventListener('input', () => { cpfNotaDigitado = campoCpf.value; }); }

  const radiosPag = [...content.querySelectorAll('input[name="chk-pag"]')];
  const selPag = {
    get value() { return (radiosPag.find(r => r.checked) || radiosPag[0]).value; },
    set value(v) { const r = radiosPag.find(x => x.value === v); if (r) r.checked = true; },
    onchange: null
  };
  radiosPag.forEach(r => r.addEventListener('change', () => selPag.onchange && selPag.onchange()));
  const pixComQr = loja.pixLoja && loja.pixLoja.ativo && loja.pixLoja.chave && loja.pixLoja.mostrarCliente !== false;
  const DICA_PAG = {
    pix: loja.pixOnline ? 'Você paga agora pelo QR Code e a aprovação é automática.' : (pixComQr ? 'O QR Code com o valor aparece logo depois do pedido.' : 'A loja combina o Pix com você.'),
    cartao_entrega: 'Na maquininha, na entrega ou na retirada.',
    cartao_online: 'Você paga agora no cartão de crédito e o pedido vai para a loja já pago.',
    infinitepay: 'Você paga agora, no Pix ou no cartão, na página da InfinitePay. Depois volta para cá e o pedido vai para a loja já pago.',
    dinheiro: 'Na entrega ou na retirada.'
  };
  const desenharSeguro = () => {
    const f = selPag.value === 'pix' && loja.pixOnline ? 'pix_online' : selPag.value;
    document.getElementById('chk-seguro').innerHTML = avisoCompraSegura(f, '', esc(loja.nome || 'a loja'));
  };
  selPag.onchange = () => {
    document.getElementById('box-troco').classList.toggle('hidden', selPag.value !== 'dinheiro');
    const boxCartao = document.getElementById('box-cartao');
    if (boxCartao) {
      boxCartao.classList.toggle('hidden', selPag.value !== 'cartao_online');
      if (selPag.value === 'cartao_online') abrirFormularioCartao(loja, () => totalAtual);
    }
    document.getElementById('chk-pag-dica').textContent = DICA_PAG[selPag.value] || '';
    desenharSeguro();
  };
  selPag.onchange();
  const tipoAtual = () => content.querySelector('input[name="chk-tipo"]:checked').value;

  const lerCampos = () => ({
    cep: document.getElementById('chk-cep').value.trim(),
    rua: document.getElementById('chk-rua').value.trim(),
    numero: document.getElementById('chk-numero').value.trim(),
    bairro: document.getElementById('chk-bairro').value.trim(),
    compl: document.getElementById('chk-compl').value.trim(),
    cidade: cidadeUf.cidade, uf: cidadeUf.uf,
    tipoLocal: content.querySelector('input[name="chk-local"]:checked')?.value || 'casa',
    recebedorNome: document.getElementById('chk-outro').checked ? document.getElementById('chk-rec-nome').value.trim() : '',
    recebedorWhats: document.getElementById('chk-outro').checked ? soDigitos(document.getElementById('chk-rec-whats').value) : ''
  });
  let cidadeUf = { cidade: c0.cidade || '', uf: c0.uf || '' };
  const lembrar = () => !daLoja && Boolean(document.getElementById('chk-lembrar')?.checked);
  function guardarCampos() {
    const campos = lerCampos();
    const dados = {
      nome: document.getElementById('chk-nome').value.trim(),
      whatsapp: document.getElementById('chk-whats').value.trim(),
      endereco: montarEnderecoTexto(campos),
      campos,
      tipo: tipoAtual(),
      apelido: content.querySelector('input[name="chk-apelido"]:checked')?.value || 'Casa',
      optInMarketing: Boolean(document.getElementById('chk-optin')?.checked),
      destino
    };
    const boxConta = document.getElementById('chk-salvar-conta');
    rascunho = { ...rascunho, ...dados, lembrar: lembrar(), salvarNaConta: boxConta ? boxConta.checked : rascunho.salvarNaConta,
      observacao: document.getElementById('chk-obs').value, pagamento: selPag.value, troco: document.getElementById('chk-troco').value,
      emailCartao: document.getElementById('chk-cartao-email') ? document.getElementById('chk-cartao-email').value.trim() : '' };
    return dados;
  }

  // Escolher um endereço salvo preenche o texto e o pino; "Novo" limpa os dois
  function preencherCampos(c) {
    ['cep', 'rua', 'numero', 'bairro', 'compl'].forEach(k => { document.getElementById(`chk-${k}`).value = c[k] || ''; });
    cidadeUf = { cidade: c.cidade || '', uf: c.uf || '' };
    const local = content.querySelector(`input[name="chk-local"][value="${['casa', 'condominio', 'rural'].includes(c.tipoLocal) ? c.tipoLocal : 'casa'}"]`);
    if (local) local.checked = true;
    document.getElementById('chk-outro').checked = Boolean(c.recebedorNome);
    document.getElementById('chk-rec-nome').value = c.recebedorNome || '';
    document.getElementById('chk-rec-whats').value = mascaraWhats(c.recebedorWhats || '');
    document.getElementById('chk-box-recebedor').classList.toggle('hidden', !c.recebedorNome);
  }
  function marcarEnderecoAtivo() {
    const texto = montarEnderecoTexto(lerCampos());
    content.querySelectorAll('[data-end]').forEach(b => {
      const e = enderecos.find(x => x.apelido === b.dataset.end);
      b.classList.toggle('ativo', e ? e.endereco === texto : !enderecos.some(x => x.endereco === texto));
    });
  }
  content.querySelectorAll('[data-end]').forEach(b => {
    b.onclick = () => {
      const e = enderecos.find(x => x.apelido === b.dataset.end);
      preencherCampos(e ? (e.campos || { rua: e.endereco }) : {});
      const radio = content.querySelector(`input[name="chk-apelido"][value="${e ? e.apelido : (APELIDOS.find(a => !enderecos.some(x => x.apelido === a)) || 'Outro')}"]`);
      if (radio) radio.checked = true;
      destino = null; pinoConfirmado = false; pinoManual = false; preenchidoPeloPino = null; pontoDoTexto = null;
      const c = lerCampos();
      ultimaBusca = '';
      if (e && coordsValidas(e.destino)) {
        // Endereço salvo já tem o pino: não busca de novo (só se a pessoa mudar o texto)
        ultimaBusca = [c.rua, c.numero, c.bairro, soDigitos(c.cep)].join('|').toLowerCase();
        marcar(e.destino, { confirmado: Boolean(e.gpsVerificado) });
        if (e.gpsVerificado) statusMapa('✅ Este endereço já foi confirmado pelo entregador.');
      } else {
        atualizarPino();
        atualizarTotais();
        if (!e) document.getElementById('chk-rua').focus();
        else localizarNoMapa();
      }
      marcarEnderecoAtivo();
    };
  });
  ['chk-rua', 'chk-numero', 'chk-bairro', 'chk-compl'].forEach(id => document.getElementById(id).addEventListener('input', marcarEnderecoAtivo));
  marcarEnderecoAtivo();

  content.querySelectorAll('[data-del]').forEach(b => {
    b.onclick = () => {
      const daContaE = enderecos.find(x => x.apelido === b.dataset.del && x.conta);
      if (daContaE) {
        // 📍 Endereço da conta Google: sai da conta (de todas as lojas e aparelhos)
        if (!confirm(`Apagar o endereço "${b.dataset.del}" da sua conta Google? Ele sai de todas as lojas.`)) return;
        guardarCampos();
        enderecosConta('apagarEndereco', { apelido: b.dataset.del }).then(l => {
          if (l) { enderecosDaConta = l; desenharEntregarEm(loja); }
          if (mapa) { mapa.remove(); mapa = null; }
          abrirModalCheckout();
        });
        return;
      }
      if (!confirm(`Apagar o endereço "${b.dataset.del}" deste aparelho?`)) return;
      guardarCampos();
      removerEndereco(b.dataset.del);
      if (mapa) { mapa.remove(); mapa = null; }
      abrirModalCheckout();
    };
  });

  document.getElementById('chk-outro').onchange = (e) => {
    document.getElementById('chk-box-recebedor').classList.toggle('hidden', !e.target.checked);
    if (e.target.checked) document.getElementById('chk-rec-nome').focus();
  };
  document.getElementById('chk-rec-whats').addEventListener('input', (e) => { e.target.value = mascaraWhats(e.target.value); });

  // WhatsApp: máscara, confirmação em destaque e cartão fidelidade
  const campoWhats = document.getElementById('chk-whats');
  let seqFid = 0;
  async function atualizarWhats() {
    const digitos = campoWhats.value.replace(/\D/g, '');
    const conf = document.getElementById('chk-whats-conf');
    const completo = digitos.length === 11 || (digitos.length === 10 && !/^\d{2}9/.test(digitos));
    conf.classList.toggle('hidden', !completo);
    if (completo) conf.innerHTML = `📲 O acompanhamento ao vivo vai para <strong>${esc(mascaraWhats(digitos))}</strong>. Confira se o número está certo.`;
    if (cashbackAtivo() || cashbackSoSaldo()) consultarCb(completo ? digitos : '');
    const box = document.getElementById('chk-fid');
    if (!box) return;
    if (!completo) { usarPremio = false; descontoPremio = 0; atualizarTotais(); return; }
    const seq = ++seqFid;
    const f = await consultarFidelidade(digitos);
    if (seq !== seqFid || !f || !f.ativo) return;
    const premio = formatarCentavos(f.premioCentavos);
    if (f.premios > 0) {
      box.innerHTML = `🎉 <span><strong>Você tem ${f.premios} prêmio${f.premios > 1 ? 's' : ''} de ${premio}!</strong>
        <label class="chk-lembrar" style="margin:6px 0 0;"><input type="checkbox" id="chk-usar-premio" checked /> <span>Usar 1 prêmio neste pedido (−${premio})</span></label></span>`;
      usarPremio = true;
      document.getElementById('chk-usar-premio').onchange = (e) => { usarPremio = e.target.checked; atualizarTotais(); };
    } else {
      usarPremio = false;
      const faltam = f.meta - f.carimbos;
      box.innerHTML = `🎁 <span><strong>Cartão fidelidade: ${f.carimbos} de ${f.meta}</strong> <span class="chk-carimbos">${'●'.repeat(f.carimbos)}${'○'.repeat(Math.max(0, faltam))}</span><br/>${f.carimbos ? `Faltam ${faltam} pedido(s) para ganhar ${premio}.` : `Este pedido já vale o 1º carimbo${f.minimoCentavos ? ` (pedidos a partir de ${formatarCentavos(f.minimoCentavos)})` : ''}.`}</span>`;
    }
    descontoPremio = usarPremio ? Math.min(f.premioCentavos, subtotalCentavos) : 0;
    atualizarTotais();
  }
  campoWhats.addEventListener('input', () => {
    const pos = campoWhats.value.length - campoWhats.selectionStart;
    campoWhats.value = mascaraWhats(campoWhats.value);
    try { campoWhats.setSelectionRange(campoWhats.value.length - pos, campoWhats.value.length - pos); } catch (_) {}
    atualizarWhats();
  });

  // "Sou eu" preenche com os dados salvos; "Não sou eu" apaga tudo deste aparelho
  content.querySelectorAll('[data-salvo]').forEach(b => {
    b.onclick = () => {
      guardarCampos();
      if (b.dataset.salvo === 'usar') {
        const ult = enderecosGuardados[0];
        rascunho = { ...guardado, campos: guardado.campos || (ult && ult.campos) || (guardado.endereco ? { rua: guardado.endereco } : {}), destino: guardado.destino || (ult && ult.destino) || null, lembrar: true, confirmado: true };
      } else {
        esquecerCliente();
        rascunho = { campos: {}, lembrar: false, confirmado: false };
        showToast('Pronto, os dados salvos foram apagados deste aparelho.');
      }
      if (mapa) { mapa.remove(); mapa = null; }
      abrirModalCheckout();
    };
  });
  document.getElementById('chk-lembrar')?.addEventListener('change', (e) => {
    if (!e.target.checked) { esquecerCliente(); showToast('Seus dados não ficarão salvos neste aparelho.'); }
    guardarCampos();
  });

  // ---- Endereço digitado → mapa ----
  const statusMapa = (t) => { const el = document.getElementById('chk-mapa-status'); if (el) el.innerHTML = t; };
  let buscaSeq = 0;
  let timerBusca = null;
  // 📏 Onde o endereço DIGITADO caiu no mapa. Se o pino for parar a mais de 300 m dali, o app avisa.
  let pontoDoTexto = null;
  const PINO_LONGE_M = 300;
  const distanciaDoTexto = () => (pontoDoTexto && destino ? Math.round(calcularDistanciaMetros(pontoDoTexto.lat, pontoDoTexto.lng, destino.lat, destino.lng)) : 0);
  let ultimaBusca = '';
  async function localizarNoMapa() {
    const c = lerCampos();
    if (!temFrete || !c.rua) return;
    // Só busca de novo se o endereço mudou (sair do campo não pode desfazer o pino já confirmado)
    const chave = [c.rua, c.numero, c.bairro, soDigitos(c.cep)].join('|').toLowerCase();
    if (chave === ultimaBusca) return;
    ultimaBusca = chave;
    // Rua e bairro vieram do pino: digitar o número não tira o pino do lugar que a pessoa escolheu
    if (preenchidoPeloPino && destino && normal(c.rua) === normal(preenchidoPeloPino.rua) && normal(c.bairro) === normal(preenchidoPeloPino.bairro)) { desenharConfirmacao(); return; }
    const seq = ++buscaSeq;
    statusMapa('🔎 Procurando o endereço no mapa...');
    const p = await localizarEndereco(c, loja.localizacao);
    if (seq !== buscaSeq) return; // a pessoa continuou digitando
    if (!p) { statusMapa('⚠ Não achamos esse endereço no mapa. <strong>Toque no mapa</strong> no lugar da sua casa.'); return; }
    pontoDoTexto = { lat: p.lat, lng: p.lng, texto: [c.rua, c.numero].filter(Boolean).join(', ') };
    marcar(p);
    if (mapa) mapa.setView([p.lat, p.lng], p.exato ? 18 : 17);
    statusMapa(p.suspeito ? `⚠ O pino caiu na <strong>${esc(p.ruaAchada)}</strong>, não na ${esc(c.rua)}. <strong>Arraste o mapa</strong> até o pino ficar na sua casa.` : p.exato ? '✅ Achamos! Confira se o pino está na sua porta.' : '📍 Achamos a rua. <strong>Arraste o mapa</strong> até o pino ficar na sua casa.');
  }
  // Procura só quando a pessoa para de digitar (2 s) ou sai do campo — nunca a cada letra
  const agendarBusca = () => { clearTimeout(timerBusca); timerBusca = setTimeout(localizarNoMapa, 2000); };
  // Loja "por bairro": o valor da entrega muda assim que o bairro muda
  if (loja.frete && loja.frete.modo === 'bairro') document.getElementById('chk-bairro').addEventListener('input', () => atualizarTotais());
  ['chk-rua', 'chk-numero', 'chk-bairro'].forEach(id => {
    const el = document.getElementById(id);
    el.addEventListener('input', agendarBusca);
    el.addEventListener('change', () => { clearTimeout(timerBusca); localizarNoMapa(); });
  });
  const campoCep = document.getElementById('chk-cep');
  campoCep.addEventListener('input', async () => {
    const n = soDigitos(campoCep.value).slice(0, 8);
    campoCep.value = n.length > 5 ? `${n.slice(0, 5)}-${n.slice(5)}` : n;
    if (n.length !== 8) return;
    statusMapa('🔎 Buscando o CEP...');
    const r = await buscarCep(n);
    if (!r) { statusMapa('⚠ CEP não encontrado. Pode digitar a rua normalmente.'); return; }
    if (r.rua) document.getElementById('chk-rua').value = r.rua;
    if (r.bairro) document.getElementById('chk-bairro').value = r.bairro;
    cidadeUf = { cidade: r.cidade, uf: r.uf };
    marcarEnderecoAtivo();
    document.getElementById('chk-numero').focus();
    localizarNoMapa();
  });
  // Veio do Guia com CEP: já preenche rua e bairro (o cliente só põe o número e confere o pino)
  {
    const guia = localDoGuia();
    if (guia && guia.cep && !campoCep.value && !document.getElementById('chk-rua').value) {
      campoCep.value = guia.cep;
      campoCep.dispatchEvent(new Event('input'));
    }
  }

  // Recalcula entrega e total (o Worker refaz a mesma conta ao receber o pedido)
  let freteAtual = { freteCentavos: 0 };
  let totalAtual = subtotalCentavos;
  const textoBotao = () => `Enviar pedido · ${formatarCentavos(totalAtual)}`;
  function atualizarTotais() {
    const retirada = tipoAtual() === 'retirada';
    document.getElementById('box-entrega').classList.toggle('hidden', retirada);
    // Endereço da loja só aparece quando o cliente escolhe retirar (na entrega ele confundia com o endereço do cliente)
    document.getElementById('chk-retirada-em')?.classList.toggle('hidden', !retirada);
    const linhaFrete = document.getElementById('chk-linha-frete');
    const aviso = document.getElementById('chk-aviso-frete');
    const btn = document.getElementById('btn-enviar-pedido');
    aviso.classList.add('hidden');
    btn.disabled = false;
    btn.classList.remove('btn-pendente');

    if (retirada) {
      freteAtual = { freteCentavos: 0 };
      linhaFrete.classList.add('hidden');
    } else {
      // Loja "por bairro": o valor vem do bairro escrito (o mapa confere o raio e as áreas sem entrega)
      freteAtual = calcularFrete(loja, { ...(destino || {}), bairro: lerCampos().bairro }, new Date(), subtotalCentavos);
      linhaFrete.classList.remove('hidden');
      const valor = document.getElementById('chk-frete');
      if (!freteAtual.configurado) {
        valor.textContent = 'a combinar';
        freteAtual = { freteCentavos: 0 };
      } else if (freteAtual.semLoja) {
        valor.textContent = 'indisponível';
        aviso.innerHTML = `🏪 A loja ainda não marcou o endereço dela no mapa, então não dá para calcular a entrega agora. <button class="btn-outline-sm" type="button" id="chk-virar-retirada">Retirar na loja</button>`;
        aviso.classList.remove('hidden');
        document.getElementById('chk-virar-retirada').onclick = () => {
          content.querySelector('input[name="chk-tipo"][value="retirada"]').checked = true;
          atualizarTotais();
        };
        btn.classList.add('btn-pendente');
      } else if (freteAtual.precisaLocal) {
        valor.textContent = freteAtual.precisaBairro ? 'escreva o bairro' : 'marque no mapa';
        btn.classList.add('btn-pendente');
      } else if (freteAtual.fora) {
        valor.textContent = 'indisponível';
        aviso.innerHTML = `${freteAtual.foraBairro ? `📍 A loja não entrega no bairro <strong>${esc(freteAtual.bairro)}</strong>. Confira o nome do bairro ou` : `📍 Seu endereço fica a ${freteAtual.distanciaKm} km, fora da área de entrega.`} <button class="btn-outline-sm" type="button" id="chk-virar-retirada">Retirar na loja</button>`;
        aviso.classList.remove('hidden');
        document.getElementById('chk-virar-retirada').onclick = () => {
          content.querySelector('input[name="chk-tipo"][value="retirada"]').checked = true;
          atualizarTotais();
        };
        btn.classList.add('btn-pendente');
      } else if (freteAtual.bloqueado) {
        const a = freteAtual.area;
        valor.textContent = 'indisponível';
        aviso.innerHTML = `🌙 Não entregamos em <strong>${esc(a.nome)}</strong> ${a.sempre ? 'no momento' : `das ${esc(a.inicio)} às ${esc(a.fim)}`}. Você pode buscar o pedido na loja. <button class="btn-outline-sm" type="button" id="chk-virar-retirada">🏪 Retirar na loja</button>`;
        aviso.classList.remove('hidden');
        document.getElementById('chk-virar-retirada').onclick = () => {
          content.querySelector('input[name="chk-tipo"][value="retirada"]').checked = true;
          atualizarTotais();
        };
        btn.classList.add('btn-pendente');
      } else {
        valor.textContent = freteAtual.freteCentavos === 0
          ? `Grátis 🎉${freteAtual.gratisPorValor ? ' (pedido acima do valor da loja)' : ''}`
          : `${formatarCentavos(freteAtual.freteCentavos)}${freteAtual.distanciaKm != null || freteAtual.adicional ? ` (${[freteAtual.distanciaKm != null ? `${String(freteAtual.distanciaKm).replace('.', ',')} km` : null, freteAtual.adicional].filter(Boolean).join(' · ')})` : ''}`;
        // Pino dentro da área: falta só o cliente confirmar que é a porta dele
        if (!pinoConfirmado) btn.classList.add('btn-pendente');
      }
    }
    // 🛡️ Cupom, prêmio do cartão fidelidade e cashback NÃO se somam (o dono pode liberar só cupom + cashback).
    // Conta cada um sozinho e fica com a combinação permitida que dá mais desconto. O Worker confere tudo de novo.
    const freteC = retirada ? 0 : (freteAtual.freteCentavos || 0);
    const premioSo = usarPremio ? Math.min(descontoPremio, subtotalCentavos) : 0;
    const calc = cupomAtual ? contaCupom(cupomAtual.regra, { subtotalCentavos, descontoFidelidadeCentavos: 0, freteCentavos: freteC, tipoEntrega: retirada ? 'retirada' : 'entrega' }) : { desconto: 0 };
    const cupomSo = Math.min(calc.desconto || 0, Math.max(0, subtotalCentavos + freteC));
    const cupomTiraItens = Boolean(cupomAtual && cupomAtual.regra && cupomAtual.regra.tipo !== 'frete');
    const querCb = (cashbackAtivo() || cashbackSoSaldo()) && usarCb && saldoCb > 0;
    // O cashback desconta só os produtos, nunca a entrega
    const cbSobre = (descItens) => (querCb ? Math.min(saldoCb, Math.max(0, subtotalCentavos - descItens)) : 0);
    const juntaCupomCb = Boolean(extra.cashback && extra.cashback.acumularCupom);
    const opcoes = [];
    if (premioSo) opcoes.push({ premio: premioSo, cupom: 0, cb: 0, nome: 'o prêmio do cartão fidelidade' });
    if (cupomSo) opcoes.push({ premio: 0, cupom: cupomSo, cb: 0, nome: 'o cupom' });
    if (querCb) opcoes.push({ premio: 0, cupom: 0, cb: cbSobre(0), nome: 'o cashback' });
    if (cupomSo && querCb && juntaCupomCb) opcoes.push({ premio: 0, cupom: cupomSo, cb: cbSobre(cupomTiraItens ? cupomSo : 0), nome: 'o cupom e o cashback' });
    const soma = (o) => o.premio + o.cupom + o.cb;
    // Empate: fica a opção que gasta menos saldo de cashback (o cliente paga o mesmo e guarda o saldo)
    const melhor = opcoes.reduce((a, o) => (!a || soma(o) > soma(a) || (soma(o) === soma(a) && o.cb < a.cb) ? o : a), null) || { premio: 0, cupom: 0, cb: 0, nome: '' };
    premioAplicado = melhor.premio;
    descontoCupom = melhor.cupom;
    descontoCb = melhor.cb;
    avisoCupom = cupomAtual ? (calc.erro || (cupomSo && !descontoCupom ? 'Não se soma com o outro desconto deste pedido.' : '')) : '';
    totalAtual = subtotalCentavos + freteC - premioAplicado - descontoCupom - descontoCb;
    document.getElementById('chk-linha-premio').classList.toggle('hidden', !premioAplicado);
    document.getElementById('chk-premio').textContent = `−${formatarCentavos(premioAplicado)}`;
    document.getElementById('chk-linha-cupom').classList.toggle('hidden', !cupomAtual);
    if (cupomAtual) {
      document.getElementById('chk-cupom-nome').textContent = `🏷️ Cupom ${cupomAtual.codigo}`;
      document.getElementById('chk-cupom-valor').textContent = descontoCupom ? `−${formatarCentavos(descontoCupom)}` : cupomSo ? 'não soma' : 'não vale aqui';
      mostrarCupom();
    }
    document.getElementById('chk-linha-cb').classList.toggle('hidden', !descontoCb);
    document.getElementById('chk-cb-valor').textContent = `−${formatarCentavos(descontoCb)}`;
    const pedidosJuntos = (premioSo ? 1 : 0) + (cupomSo ? 1 : 0) + (querCb ? 1 : 0);
    const usados = (melhor.premio ? 1 : 0) + (melhor.cupom ? 1 : 0) + (melhor.cb ? 1 : 0);
    const naoSoma = document.getElementById('chk-nao-soma');
    if (naoSoma) {
      naoSoma.classList.toggle('hidden', !(pedidosJuntos > usados && usados > 0));
      naoSoma.textContent = `ℹ️ ${juntaCupomCb ? 'O prêmio do cartão fidelidade não se soma com cupom ou cashback' : 'Cupom, prêmio do cartão fidelidade e cashback não se somam'} no mesmo pedido. Usamos ${melhor.nome}, que dá mais desconto aqui.`;
    }
    document.getElementById('chk-total').textContent = formatarCentavos(totalAtual);
    btn.textContent = textoBotao();
    desenharConfirmacao();
    if (!retirada && temFrete) setTimeout(() => iniciarMapa(), 50);
  }

  // O pino fica FIXO no centro do mapa: o cliente arrasta o mapa por baixo dele.
  // marcar() leva o mapa até o ponto (endereço digitado, GPS ou endereço salvo).
  function marcar(p, { manual = false, confirmado = false, preencher = false } = {}) {
    destino = { lat: Number(p.lat), lng: Number(p.lng) };
    pinoManual = manual;
    pinoConfirmado = confirmado;
    if (mapa) {
      ignorarMovimento = true;
      mapa.setView([destino.lat, destino.lng], Math.max(mapa.getZoom(), 17), { animate: false });
      ignorarMovimento = false;
    }
    lembrarPino();
    atualizarPino();
    atualizarTotais();
    agendarRuaDetectada(preencher);
  }
  function travarMapa() {
    const wrap = document.querySelector('.chk-mapa-wrap');
    if (wrap) wrap.classList.toggle('travado', !ajustandoMapa);
    if (!mapa) return;
    for (const h of ['dragging', 'touchZoom', 'doubleClickZoom', 'scrollWheelZoom', 'boxZoom', 'keyboard']) {
      if (mapa[h]) ajustandoMapa ? mapa[h].enable() : mapa[h].disable();
    }
  }
  function ajustarMapa() {
    ajustandoMapa = true; travarMapa();
    statusMapa('✋ Arraste o mapa até a ponta do pino ficar no seu portão. Depois toque em <strong>Confirmar</strong>.');
  }
  function atualizarPino() {
    document.getElementById('chk-pino')?.classList.toggle('inativo', !destino);
  }

  // Embaixo do mapa: qual rua o pino está apontando + botão obrigatório de confirmar
  let ruaDetectada = '';
  let timerRua = null;
  // Pino posto pelo mapa ou GPS: o endereço escrito é preenchido sozinho (menos o número) e o app pergunta se está certo
  let preenchidoPeloPino = null;   // { rua, bairro } que o mapa preencheu
  const normal = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  function agendarRuaDetectada(preencher = false) {
    ruaDetectada = '';
    clearTimeout(timerRua);
    if (!destino) return;
    const alvo = { ...destino };
    timerRua = setTimeout(async () => {
      const e = await enderecoDoPonto(alvo);
      if (!destino || destino.lat !== alvo.lat || destino.lng !== alvo.lng) return;
      ruaDetectada = e && e.rua ? `${e.rua}${e.bairro ? ' – ' + e.bairro : ''}` : 'rua não identificada no mapa';
      if (preencher && e && e.rua) {
        const atual = lerCampos();
        const ruaMudou = normal(atual.rua) !== normal(e.rua);
        preencherCampos({ ...atual, rua: e.rua, bairro: e.bairro || atual.bairro, numero: ruaMudou ? '' : atual.numero,
          cep: e.cep && e.cep.length === 8 ? `${e.cep.slice(0, 5)}-${e.cep.slice(5)}` : (ruaMudou ? '' : atual.cep) });
        cidadeUf = { cidade: e.cidade || cidadeUf.cidade, uf: e.uf || cidadeUf.uf };
        preenchidoPeloPino = { rua: e.rua, bairro: e.bairro || atual.bairro };
        const c = lerCampos();
        ultimaBusca = [c.rua, c.numero, c.bairro, soDigitos(c.cep)].join('|').toLowerCase(); // não procura de novo pelo texto
        marcarEnderecoAtivo();
        statusMapa(c.numero ? '📍 Endereço preenchido pelo mapa. Confira e confirme.' : '📍 Endereço preenchido pelo mapa. Coloque o <strong>número</strong> e confirme.');
        if (!c.numero) document.getElementById('chk-numero').focus({ preventScroll: true });
      }
      desenharConfirmacao();
    }, 700);
  }
  function desenharConfirmacao() {
    const box = document.getElementById('chk-confirmar');
    if (!box) return;
    const f = tipoAtual() === 'entrega' && temFrete && destino ? calcularFrete(loja, { ...destino, bairro: lerCampos().bairro }, new Date(), subtotalCentavos) : null;
    if (!f || f.fora || f.bloqueado || f.precisaLocal || f.semLoja) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const rua = ruaDetectada ? `<small>📍 O pino está em: <strong>${esc(ruaDetectada)}</strong></small>` : '<small>📍 Identificando a rua...</small>';
    const c = lerCampos();
    const doPino = preenchidoPeloPino && normal(c.rua) === normal(preenchidoPeloPino.rua);
    const longe = distanciaDoTexto();
    const avisoLonge = longe > PINO_LONGE_M && !pinoConfirmado
      ? `<p class="chk-pino-longe" role="alert">⚠ <span>O pino está a <strong>${longe >= 1000 ? (longe / 1000).toFixed(1).replace('.', ',') + ' km' : longe + ' m'}</strong> do endereço que você digitou (${esc(pontoDoTexto.texto)}). <strong>Confira se o endereço está certo</strong> antes de confirmar.</span></p>` : '';
    box.classList.toggle('ok', pinoConfirmado);
    box.classList.toggle('longe', Boolean(avisoLonge));
    box.innerHTML = avisoLonge + (pinoConfirmado
      ? `<span>✅ <strong>Endereço e local confirmados.</strong> 🔒 O mapa ficou travado. Para mudar, toque em ✋ Ajustar o pino.</span>${rua}`
      : doPino
        ? `<span class="chk-pergunta">📍 Preenchemos pelo mapa: <strong>${esc([c.rua, c.bairro].filter(Boolean).join(' – '))}</strong>${cidadeUf.cidade ? ` (${esc(cidadeUf.cidade)})` : ''}.<br><strong>O endereço está certo?</strong>${c.numero ? '' : ' Falta só o <strong>número</strong>.'}</span>
           <button type="button" class="btn-primary" id="chk-confirmar-btn">✅ Sim, está certo</button>
           <button type="button" class="btn-outline-sm" id="chk-corrigir-btn">✏️ Não, quero corrigir</button>`
        : `${rua}<button type="button" class="btn-primary" id="chk-confirmar-btn">✅ Confirmar este local no mapa</button><small>É aqui o seu portão? Se não for, arraste o mapa antes de confirmar.</small>`);
    const b = document.getElementById('chk-confirmar-btn');
    if (b) b.onclick = () => {
      if (doPino && !lerCampos().numero) { showToast('Coloque o número da casa e toque de novo.'); document.getElementById('chk-numero').focus(); return; }
      pinoConfirmado = true; ajustandoMapa = false; travarMapa(); lembrarPino(); atualizarTotais(); statusMapa('✅ Endereço confirmado!');
      content.querySelectorAll('.chk-mapa-wrap.campo-erro, #chk-confirmar.campo-erro').forEach(el => el.classList.remove('campo-erro'));
      document.getElementById('chk-faltando')?.classList.add('hidden');
    };
    document.getElementById('chk-corrigir-btn')?.addEventListener('click', () => {
      statusMapa('✏️ Corrija a rua ou o bairro abaixo, ou arraste o mapa até a sua casa.');
      document.getElementById('chk-rua').focus(); document.getElementById('chk-rua').select();
    });
  }

  function iniciarMapa() {
    const div = document.getElementById('chk-mapa');
    if (!div || typeof L === 'undefined') return;
    if (mapa) { mapa.invalidateSize(); return; }
    const guia = destino ? null : localDoGuia(); // veio do Guia: o mapa já abre perto do endereço escolhido lá
    const centro = destino || guia || loja.localizacao || { lat: -23.5505, lng: -46.6333 };
    // Zoom sempre pelo centro, para o ponto embaixo do pino não sair do lugar
    mapa = L.map(div, { touchZoom: 'center', scrollWheelZoom: 'center', doubleClickZoom: 'center' }).setView([centro.lat, centro.lng], destino ? 17 : guia ? 16 : 14);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapa);
    if (coordsValidas(loja.localizacao)) L.circleMarker([loja.localizacao.lat, loja.localizacao.lng], { radius: 7, color: 'var(--primary)' }).addTo(mapa).bindTooltip('🏪 Loja');
    // Cliente arrastou o mapa: o novo ponto é o que está embaixo do pino
    mapa.on('dragend', () => {
      if (ignorarMovimento || !ajustandoMapa) return;
      buscaSeq++; // cancela busca por texto em andamento
      const c = mapa.getCenter();
      destino = { lat: c.lat, lng: c.lng };
      pinoManual = true; pinoConfirmado = false;
      lembrarPino();
      atualizarPino(); atualizarTotais(); agendarRuaDetectada(true);
      statusMapa('📍 Pino ajustado. Preenchendo o endereço...');
    });
    // Tocar num ponto leva o mapa até ele (o pino fica em cima)
    mapa.on('click', (e) => { if (!ajustandoMapa) return; buscaSeq++; marcar(e.latlng, { manual: true, preencher: true }); statusMapa('📍 Pino ajustado. Preenchendo o endereço...'); });
    atualizarPino();
    travarMapa();
    document.getElementById('chk-ajustar')?.addEventListener('click', ajustarMapa);
    setTimeout(() => mapa && mapa.invalidateSize(), 200);
  }

  document.getElementById('chk-gps')?.addEventListener('click', () => {
    if (!navigator.geolocation) { showToast('Localização indisponível neste aparelho. Marque no mapa.'); return; }
    statusMapa('📡 Buscando sua localização... (o navegador pode pedir permissão)');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (mapa) mapa.setView([p.lat, p.lng], 18);
        buscaSeq++; // cancela uma busca por texto em andamento
        marcar(p, { preencher: true });
        statusMapa('✅ Pino na sua localização. Preenchendo o endereço...');
      },
      (erro) => {
        // Sem GPS o pedido continua: CEP/rua + arrastar o mapa
        const msg = erro && erro.code === 1
          ? '📵 GPS desativado no navegador. Sem problema: digite sua rua e arraste o mapa até a sua casa.'
          : 'Não conseguimos sua localização agora. Digite sua rua e arraste o mapa até a sua casa.';
        statusMapa(msg);
        document.getElementById('chk-rua').focus();
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  });
  content.querySelectorAll('input[name="chk-tipo"]').forEach(r => r.onchange = atualizarTotais);
  atualizarTotais();
  if (destino) {
    const c = lerCampos();
    ultimaBusca = [c.rua, c.numero, c.bairro, soDigitos(c.cep)].join('|').toLowerCase();
    agendarRuaDetectada();
  }
  if (campoWhats.value) atualizarWhats();
  // 👤 Conta Google (20/12/2026): nome e WhatsApp da conta já vêm preenchidos, com a escolha "usar os dados da conta"
  // ou "preencher manualmente" (pedido para outra pessoa). O cashback e o cartão fidelidade aparecem sozinhos.
  // 📍 21/12/2026: o endereço da conta também aparece nesse quadro, com 🗑️ para apagar da conta e digitar outro
  if (!daLoja && contaAtual()) ligarDadosDaConta(contaAtual(), campoWhats, atualizarWhats, {
    atual: () => enderecoEscolhidoDaConta(),
    usar: (e) => { const b = content.querySelector(`[data-end="${CSS.escape(e.apelido)}"]`); if (b) b.click(); },
    limpar: () => { const b = content.querySelector('[data-end="_novo"]'); if (b) b.click(); },
    apagar: async (e) => {
      if (!confirm(`Apagar o endereço "${e.apelido}" da sua conta Google?\n\n${e.endereco}\n\nDepois é só digitar o endereço novo. Ao enviar o pedido ele fica guardado na conta.`)) return;
      guardarCampos();
      const l = await enderecosConta('apagarEndereco', { apelido: e.apelido });
      if (!l) return; // sem internet: o aviso já apareceu
      enderecosDaConta = l;
      marcarTemporario('');
      desenharEntregarEm(loja);
      Object.assign(rascunho, { campos: { ...(rascunho.campos || {}), cep: '', rua: '', numero: '', bairro: '', compl: '' }, destino: null, pinoConfirmado: false, pinoManual: false, enderecoContaUsado: true, salvarNaConta: true });
      if (mapa) { mapa.remove(); mapa = null; }
      abrirModalCheckout();
      showToast('📍 Endereço apagado da sua conta. Digite o endereço novo.', 5000);
      const rua = document.getElementById('chk-rua'); if (rua) rua.focus();
    }
  });

  // 💸 Cashback: saldo do cliente (só o "quero usar" vai no pedido; o Worker tira o valor do saldo)
  async function consultarCb(digitos) {
    const box = document.getElementById('chk-cb');
    const seq = ++seqCb;
    // Loja que desligou o cashback: o quadro só aparece se o cliente tiver saldo para gastar
    if (cashbackSoSaldo()) {
      if (box) box.classList.add('hidden');
      saldoCb = 0;
      if (!digitos) { atualizarTotais(); return; }
      let r0 = null;
      try { const resp = await fetch(`/api/cashback?loja=${encodeURIComponent(AppState.slug)}&whats=${digitos}`, { headers: await cabecalhoConta() }); r0 = resp.ok ? await resp.json() : null; } catch (_) { r0 = null; }
      if (seq !== seqCb || !box) return;
      saldoCb = r0 && r0.soSaldo ? Math.max(0, Math.round(Number(r0.saldoCentavos) || 0)) : 0;
      validadeCb = r0 && r0.validoAte ? r0.validoAte : null;
      if (saldoCb > 0) {
        box.classList.remove('hidden');
        box.innerHTML = `💸 <span><strong>Você tem ${formatarCentavos(saldoCb)} de cashback</strong>${textoValidadeCb(validadeCb)}. A loja não dá mais cashback, mas o seu saldo vale até acabar.
          <label class="chk-lembrar" style="margin:6px 0 0;"><input type="checkbox" id="chk-usar-cb" ${usarCb ? 'checked' : ''} /> <span>Usar o cashback neste pedido</span></label></span>`;
        document.getElementById('chk-usar-cb').onchange = (e) => { usarCb = e.target.checked; rascunho.usarCb = usarCb; atualizarTotais(); };
      }
      atualizarTotais();
      return;
    }
    if (!digitos) { saldoCb = 0; if (box) box.innerHTML = `💸 <span>Esta loja devolve <strong>${esc(extra.cashback.percentual)}% em cashback</strong> para usar no próximo pedido. Digite seu WhatsApp para ver o seu saldo.</span>`; atualizarTotais(); return; }
    let r = null;
    try { const v = verificacaoSalva(digitos); const resp = await fetch(`/api/cashback?loja=${encodeURIComponent(AppState.slug)}&whats=${digitos}${v ? `&v=${encodeURIComponent(v)}` : ''}`, { headers: await cabecalhoConta() }); r = resp.ok ? await resp.json() : null; } catch (_) { r = null; }
    if (seq !== seqCb || !box) return;
    // 👤 Cashback só com a conta Google
    if (r && r.precisaConta) {
      saldoCb = 0; usarCb = false;
      box.innerHTML = `💸 <span>Esta loja devolve <strong>${esc(extra.cashback.percentual)}% em cashback</strong>. Entre com a sua conta Google para ganhar e usar o seu saldo.${botaoGoogle('Entrar com Google e ganhar cashback', 'chk-cb-google')}</span>`;
      document.getElementById('chk-cb-google').onclick = async () => { if (await entrarComAviso()) consultarCb(digitos); };
      atualizarTotais();
      return;
    }
    // 🛡️ Conta do dono/equipe desta loja: modo teste, sem cashback aqui (o Worker confere de novo)
    if (r && r.equipe) {
      saldoCb = 0; usarCb = false;
      box.innerHTML = `🧑‍🍳 <span><strong>Modo equipe:</strong> você é da equipe desta loja, então os pedidos com a sua conta aqui não ganham nem usam cashback. Em outras lojas vale normal.</span>`;
      atualizarTotais();
      return;
    }
    if (r && r.outraConta) {
      saldoCb = 0; usarCb = false;
      box.innerHTML = `💸 <span>O cashback deste WhatsApp está em <strong>outra conta Google</strong>. Para usar o saldo, saia e entre com a conta certa. Este pedido não ganha cashback nesta conta.</span>`;
      atualizarTotais();
      return;
    }
    if (r && r.precisaCodigo) {
      saldoCb = 0;
      box.innerHTML = `💸 <span>Esta loja devolve <strong>${esc(extra.cashback.percentual)}% em cashback</strong>. <button type="button" class="btn-outline-sm" id="chk-cb-codigo">Ver meu saldo</button> <small>(enviamos um código para o seu WhatsApp)</small></span>`;
      document.getElementById('chk-cb-codigo').onclick = async () => { if (await confirmarWhats(digitos)) consultarCb(digitos); };
      atualizarTotais();
      return;
    }
    saldoCb = r && r.ativo ? Math.max(0, Math.round(Number(r.saldoCentavos) || 0)) : 0;
    validadeCb = r && r.validoAte ? r.validoAte : null;
    if (saldoCb > 0) {
      box.innerHTML = `💸 <span><strong>Você tem ${formatarCentavos(saldoCb)} de cashback</strong>${textoValidadeCb(validadeCb)}.
        <label class="chk-lembrar" style="margin:6px 0 0;"><input type="checkbox" id="chk-usar-cb" ${usarCb ? 'checked' : ''} /> <span>Usar o cashback neste pedido</span></label></span>`;
      document.getElementById('chk-usar-cb').onchange = (e) => { usarCb = e.target.checked; rascunho.usarCb = usarCb; atualizarTotais(); };
    } else {
      box.innerHTML = `💸 <span>Este pedido devolve <strong>${esc(extra.cashback.percentual)}%</strong> em cashback para a sua próxima compra aqui.</span>`;
    }
    atualizarTotais();
  }

  // 🏷️ Cupom: o Worker confere o código e diz quanto vale
  function mostrarCupom() {
    const ok = document.getElementById('chk-cupom-ok');
    if (!ok || !cupomAtual) return;
    ok.innerHTML = `<span>🏷️ <strong>${esc(cupomAtual.codigo)}</strong> · ${esc(cupomAtual.texto || '')}${avisoCupom ? `<small class="chk-cupom-aviso">⚠️ ${esc(avisoCupom)}</small>` : ''}</span><button type="button" class="btn-outline-sm" id="chk-cupom-tirar" aria-label="Tirar o cupom">✕</button>`;
    document.getElementById('chk-cupom-tirar').onclick = () => {
      cupomAtual = null; rascunho.cupomMk = null;
      document.getElementById('chk-cupom-form').classList.remove('hidden');
      ok.classList.add('hidden');
      atualizarTotais();
    };
  }
  const botaoCupom = document.getElementById('chk-cupom-aplicar');
  if (botaoCupom) {
    const campoCupom = document.getElementById('chk-cupom');
    const msgCupom = document.getElementById('chk-cupom-msg');
    const aplicar = async () => {
      const codigo = campoCupom.value.toUpperCase().replace(/\s+/g, '');
      msgCupom.classList.add('hidden');
      if (!codigo) { campoCupom.focus(); return; }
      botaoCupom.disabled = true;
      botaoCupom.textContent = 'Conferindo…';
      try {
        const retirada = tipoAtual() === 'retirada';
        const resp = await fetch('/api/cupom/validar', {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...(await cabecalhoConta()) },
          body: JSON.stringify({ slug: AppState.slug, codigo, subtotalCentavos, descontoFidelidadeCentavos: usarPremio ? descontoPremio : 0, freteCentavos: retirada ? 0 : (freteAtual.freteCentavos || 0), tipoEntrega: retirada ? 'retirada' : 'entrega', whatsapp: campoWhats.value.replace(/\D/g, '') })
        });
        const r = await resp.json().catch(() => ({}));
        if (!resp.ok || !r.ok) throw new Error(r.erro || 'Não foi possível conferir o cupom agora.');
        cupomAtual = { codigo: r.codigo, texto: r.texto, regra: r.regra || { tipo: r.tipo } };
        rascunho.cupomMk = cupomAtual;
        document.getElementById('chk-cupom-form').classList.add('hidden');
        document.getElementById('chk-cupom-ok').classList.remove('hidden');
        atualizarTotais();
        if (r.primeiraCompra) showToast('Cupom de primeira compra: a loja confere pelo seu WhatsApp.', 5000);
      } catch (err) {
        msgCupom.textContent = `⚠️ ${err.message}`;
        msgCupom.classList.remove('hidden');
      } finally {
        botaoCupom.disabled = false;
        botaoCupom.textContent = 'Aplicar';
      }
    };
    botaoCupom.onclick = aplicar;
    campoCupom.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); aplicar(); } });
    content.querySelectorAll('[data-cupom-usar]').forEach(b => { b.onclick = () => { campoCupom.value = b.dataset.cupomUsar; aplicar(); }; });
    // Tocou em "Usar" no cupom da página da loja: já aplica aqui
    if (escolhaBenef.cupom && !cupomAtual) { campoCupom.value = escolhaBenef.cupom; escolhaBenef.cupom = null; aplicar(); }
  }

  // 📅 Agendamento: dias e horários livres vêm do Worker (respeita o horário da loja e a lotação)
  function desenharAgenda() {
    const boxDia = document.getElementById('chk-ag-dia');
    const boxHora = document.getElementById('chk-ag-hora');
    const resumo = document.getElementById('chk-ag-resumo');
    if (!boxDia) return;
    if (!agendaDias) { boxDia.innerHTML = '<small>Carregando os horários…</small>'; boxHora.innerHTML = ''; return; }
    if (!agendaDias.length) { boxDia.innerHTML = '<small>⚠️ Não há horários livres para agendar agora.</small>'; boxHora.innerHTML = ''; resumo.textContent = ''; return; }
    if (!agendaDias.some(d => d.dia === rascunho.agDia)) rascunho.agDia = agendaDias[0].dia;
    const dia = agendaDias.find(d => d.dia === rascunho.agDia);
    if (!dia.horarios.includes(rascunho.agHora)) rascunho.agHora = '';
    boxDia.innerHTML = agendaDias.map(d => `<button type="button" class="chk-ag-chip${d.dia === rascunho.agDia ? ' ativo' : ''}" data-ag-dia="${esc(d.dia)}" aria-pressed="${d.dia === rascunho.agDia}">${esc(d.rotulo)}</button>`).join('');
    boxHora.innerHTML = dia.horarios.map(h => `<button type="button" class="chk-ag-chip${h === rascunho.agHora ? ' ativo' : ''}" data-ag-hora="${esc(h)}" aria-pressed="${h === rascunho.agHora}">${esc(h)}</button>`).join('');
    resumo.innerHTML = rascunho.agHora ? `✅ Seu pedido fica marcado para <strong>${esc(dia.rotulo.toLowerCase() === 'hoje' || dia.rotulo.toLowerCase() === 'amanhã' ? dia.rotulo.toLowerCase() : dia.rotulo)} às ${esc(rascunho.agHora)}</strong>. A loja começa a preparar perto da hora.` : 'Toque no horário que você quer receber.';
    boxDia.querySelectorAll('[data-ag-dia]').forEach(b => { b.onclick = () => { rascunho.agDia = b.dataset.agDia; rascunho.agHora = ''; desenharAgenda(); }; });
    boxHora.querySelectorAll('[data-ag-hora]').forEach(b => { b.onclick = () => { rascunho.agHora = b.dataset.agHora; desenharAgenda(); }; });
  }
  async function carregarAgenda() {
    if (agendaDias) { desenharAgenda(); return; }
    try {
      const resp = await fetch(`/api/agenda?slug=${encodeURIComponent(AppState.slug)}`);
      const r = await resp.json().catch(() => ({}));
      agendaDias = resp.ok && r.ativo ? (r.dias || []) : [];
      if (!resp.ok && r.erro) showToast(r.erro, 5000);
    } catch (_) { agendaDias = []; }
    desenharAgenda();
  }
  if (agendaAtiva()) {
    content.querySelectorAll('input[name="chk-quando"]').forEach(r => r.addEventListener('change', () => {
      quando = r.value; rascunho.quando = quando;
      document.getElementById('chk-agenda').classList.toggle('hidden', quando !== 'agendar');
      if (quando === 'agendar') carregarAgenda();
    }));
    if (quando === 'agendar') carregarAgenda();
  }
  const agendadoPara = () => (agendaAtiva() && quando === 'agendar' && rascunho.agDia && rascunho.agHora ? `${rascunho.agDia}T${rascunho.agHora}` : '');
  rastrear('InitiateCheckout', { valorCentavos: subtotalCentavos, itens: carrinho.map(i => ({ id: i.produtoId, nome: i.nome, quantidade: i.quantidade, unitarioCentavos: i.unitarioCentavos })) });

  // Avisos de "falta preencher": lista em cima do botão + cada campo em vermelho com a explicação embaixo
  function mostrarFaltando(falta) {
    content.querySelectorAll('.campo-erro').forEach(el => el.classList.remove('campo-erro'));
    content.querySelectorAll('.campo-msg').forEach(el => el.remove());
    const box = document.getElementById('chk-faltando');
    if (!falta.length) { box.classList.add('hidden'); return false; }
    falta.forEach(f => {
      const el = document.getElementById(f.id);
      if (!el) return;
      const alvo = f.id === 'chk-mapa' ? el.closest('.chk-mapa-wrap') : el;
      alvo.classList.add('campo-erro');
      if (f.msg) alvo.insertAdjacentHTML('afterend', `<small class="campo-msg">⚠️ ${esc(f.msg)}</small>`);
      if (el.tagName === 'INPUT') el.addEventListener('input', () => { el.classList.remove('campo-erro'); el.nextElementSibling?.classList.contains('campo-msg') && el.nextElementSibling.remove(); }, { once: true });
    });
    box.innerHTML = `⚠️ <strong>Falta ${falta.length > 1 ? 'preencher' : ''}:</strong> ${falta.map((f, i) => `<button type="button" data-ir="${i}">${esc(f.rotulo)}</button>`).join('')}`;
    box.classList.remove('hidden');
    const ir = (f) => {
      const el = document.getElementById(f.id);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (el.tagName === 'INPUT') setTimeout(() => el.focus({ preventScroll: true }), 350);
    };
    box.querySelectorAll('[data-ir]').forEach(b => { b.onclick = () => ir(falta[Number(b.dataset.ir)]); });
    ir(falta[0]);
    try { navigator.vibrate && navigator.vibrate(60); } catch (_) {}
    return true;
  }

  document.getElementById('btn-enviar-pedido').onclick = async () => {
    const nome = document.getElementById('chk-nome').value.trim();
    const whatsapp = document.getElementById('chk-whats').value.replace(/\D/g, '');
    const tipoEntrega = tipoAtual();
    const campos = lerCampos();
    const endereco = montarEnderecoTexto(campos);
    const pagamento = selPag.value;
    const campoTroco = document.getElementById('chk-troco');
    // Campo numérico com texto que o navegador não entende (ex.: "100 reais") devolve "" — antes virava "sem troco" em silêncio
    if (pagamento === 'dinheiro' && campoTroco.validity && campoTroco.validity.badInput) {
      showToast('Confira o valor do troco: só números, ex.: 100 ou 100,50.');
      campoTroco.focus();
      return;
    }
    const trocoParaCentavos = pagamento === 'dinheiro' ? Math.round((Number(campoTroco.value) || 0) * 100) : 0;

    // Mostra TUDO o que falta, marca cada campo em vermelho e leva a pessoa até o primeiro
    const falta = [];
    if (agendaAtiva() && quando === 'agendar' && !agendadoPara()) falta.push({ id: 'chk-ag-hora', rotulo: 'Dia e hora do agendamento', msg: '' });
    if (!nome) falta.push({ id: 'chk-nome', rotulo: 'Nome', msg: 'Escreva seu nome.' });
    if (whatsapp.length < 10 || whatsapp.length > 11) falta.push({ id: 'chk-whats', rotulo: 'WhatsApp', msg: 'WhatsApp com DDD, ex.: (11) 98765-4321.' });
    if (tipoEntrega === 'entrega') {
      if (campos.rua.length < 3) falta.push({ id: 'chk-rua', rotulo: 'Rua', msg: 'Escreva a rua (ou marque sua casa no mapa).' });
      if (!campos.numero) falta.push({ id: 'chk-numero', rotulo: 'Número', msg: 'Coloque o número da casa (ou "s/n").' });
      if (!campos.bairro) falta.push({ id: 'chk-bairro', rotulo: 'Bairro', msg: 'Escreva o bairro.' });
      if (temFrete) {
        if (freteAtual.semLoja) falta.push({ id: 'chk-aviso-frete', rotulo: 'Entrega indisponível: escolha retirar', msg: '' });
        else if (freteAtual.fora || freteAtual.bloqueado) falta.push({ id: 'chk-aviso-frete', rotulo: 'Endereço fora da área', msg: '' });
        else if (!destino) falta.push({ id: 'chk-mapa', rotulo: 'Marcar a casa no mapa', msg: '' });
        else if (!pinoConfirmado) falta.push({ id: 'chk-confirmar', rotulo: 'Confirmar o local no mapa', msg: '' });
      }
    }
    const docNota = document.getElementById('chk-cpf') ? lerDocumento(document.getElementById('chk-cpf').value) : { ok: true, vazio: true };
    if (!docNota.ok) falta.push({ id: 'chk-cpf', rotulo: 'CPF/CNPJ', msg: docNota.erro + ' Ou deixe em branco.' });
    const emailCartao = pagamento === 'cartao_online' && document.getElementById('chk-cartao-email') ? document.getElementById('chk-cartao-email').value.trim() : '';
    if (pagamento === 'cartao_online' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailCartao)) falta.push({ id: 'chk-cartao-email', rotulo: 'E-mail do cartão', msg: 'Escreva um e-mail para o comprovante do cartão.' });
    if (mostrarFaltando(falta)) return;
    const dadosCliente = guardarCampos();

    const btn = document.getElementById('btn-enviar-pedido');
    btn.disabled = true;
    btn.textContent = pagamento === 'cartao_online' ? 'Conferindo o cartão...' : pagamento === 'infinitepay' ? 'Abrindo o pagamento...' : 'Enviando pedido...';

    // 💳 Cartão online: o formulário do Mercado Pago gera um código de uso único (o número do cartão não vem para cá)
    let cartao = null;
    if (pagamento === 'cartao_online') {
      try { cartao = await lerCartao(emailCartao, docNota.numero || '', totalAtual); }
      catch (err) {
        showToast(err.message || 'Confira os dados do cartão.', 6000);
        document.getElementById('chk-cartao-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        btn.disabled = false;
        btn.textContent = textoBotao();
        return;
      }
      btn.textContent = 'Cobrando no cartão...';
    }

    const tokenSeguranca = await esperarTurnstile();
    if ((await configPublica()).turnstile && !tokenSeguranca) {
      showToast('Aguarde a verificação de segurança (logo acima do botão) e toque de novo.', 5000);
      btn.disabled = false;
      btn.textContent = textoBotao();
      return;
    }

    try {
      // O Worker recalcula preços e frete com os dados oficiais e grava o pedido
      const resp = await fetch('/api/pedidos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await cabecalhoConta()) },
        body: JSON.stringify({
          slug: AppState.slug,
          checkoutToken,
          turnstileToken: tokenSeguranca,
          clienteNome: nome,
          clienteWhatsapp: whatsapp,
          tipoEntrega,
          enderecoTexto: tipoEntrega === 'entrega' ? endereco : '',
          destinoCoords: tipoEntrega === 'entrega' && destino ? { ...destino, pinoManual, confirmado: pinoConfirmado } : null,
          enderecoPartes: tipoEntrega === 'entrega' ? { rua: campos.rua, numero: campos.numero, bairro: campos.bairro, compl: campos.compl, cep: campos.cep, apelido: content.querySelector('input[name="chk-apelido"]:checked')?.value || '' } : null,
          tipoLocal: campos.tipoLocal,
          recebedorNome: campos.recebedorNome,
          recebedorWhats: campos.recebedorWhats,
          optInMarketing: Boolean(document.getElementById('chk-optin')?.checked),
          usarPremio: premioAplicado > 0,
          ...(cupomAtual && descontoCupom > 0 ? { cupom: cupomAtual.codigo } : {}),
          ...(descontoCb > 0 ? { usarCashback: true } : {}),
          ...(verificacaoSalva(whatsapp) ? { verificacao: verificacaoSalva(whatsapp) } : {}),
          ...(agendadoPara() ? { agendadoPara: agendadoPara() } : {}),
          formaPagamento: pagamento,
          ...(cartao ? { cartao } : {}),
          trocoParaCentavos,
          observacao: document.getElementById('chk-obs').value.trim().slice(0, 200),
          ...(docNota.numero ? { cpfCnpj: docNota.numero } : {}),
          origem: origemDoPedido(),
          itens: carrinho.map(i => ({ produtoId: i.produtoId, quantidade: i.quantidade, selecoes: i.selecoes || {}, ...(i.escolhas ? { escolhas: i.escolhas } : {}), ...(i.obs ? { obs: i.obs } : {}) }))
        })
      });
      const resultado = await resp.json().catch(() => ({}));
      renovarTurnstile();
      if (resp.status === 401 && descontoCb > 0) {
        // Saiu da conta (ou ela venceu) com o cashback marcado: entra de novo e confere o saldo
        btn.disabled = false;
        btn.textContent = textoBotao();
        showToast(resultado.erro || 'Entre com a sua conta Google para usar o cashback.', 6000);
        if (await entrarComAviso()) { consultarCb(whatsapp); showToast('Pronto. Confira o cashback e toque em enviar o pedido de novo.', 6000); }
        return;
      }
      if (resp.status === 428) {
        btn.disabled = false;
        btn.textContent = textoBotao();
        if (await confirmarWhats(whatsapp)) showToast('Pronto. Toque em enviar o pedido de novo.', 6000);
        return;
      }
      if (!resp.ok) {
        showToast(resultado.erro || 'Erro ao enviar pedido. Tente novamente.', 8000);
        // Cartão recusado: o pedido não foi criado. O cliente corrige ou troca de cartão e envia de novo.
        if (pagamento === 'cartao_online') document.getElementById('chk-cartao-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (/(Pix|online) antes da entrega/.test(resultado.erro || '')) { selPag.value = infinitePayLigado(loja) ? 'infinitepay' : 'pix'; selPag.onchange(); }
        btn.disabled = false;
        btn.textContent = textoBotao();
        return;
      }

      // Só agora (pedido enviado e com "Lembrar" marcado) os dados vão para o aparelho.
      // Se era outra pessoa (não tocou em "Sou eu"), apaga os dados antigos antes.
      if (lembrar()) {
        if (!rascunho.confirmado) { esquecerCliente(); try { localStorage.setItem(CHAVE_ENDERECOS, '[]'); } catch (_) {} }
        salvarDadosCliente(dadosCliente);
      }
      if (tipoEntrega === 'entrega' && lembrar()) {
        guardarEndereco({ apelido: content.querySelector('input[name="chk-apelido"]:checked')?.value || 'Casa', endereco, campos, destino: destino || null });
      }
      // 📍 Conta Google: guarda o endereço na conta (sem quem recebe). Vira principal se a conta ainda não tem nenhum.
      if (tipoEntrega === 'entrega' && contaAtual() && document.getElementById('chk-salvar-conta')?.checked) {
        const ap = content.querySelector('input[name="chk-apelido"]:checked')?.value || 'Casa';
        const { recebedorNome, recebedorWhats, ...semRecebedor } = campos || {};
        enderecosConta('salvarEndereco', { endereco: { apelido: ap, campos: semRecebedor, endereco, destino: destino || null } })
          .then(l => { if (l) { enderecosDaConta = l; desenharEntregarEm(loja); } });
      }
      marcarTemporario(''); // "só neste pedido" vale até o pedido sair
      if (!lembrar()) esquecerCliente();
      rascunho = null; // próximo pedido começa limpo
      rastrear('Purchase', { valorCentavos: resultado.totalCentavos, pedidoId: resultado.id, itens: carrinho.map(i => ({ id: i.produtoId, nome: i.nome, quantidade: i.quantidade, unitarioCentavos: i.unitarioCentavos })) });
      guardarUltimoPedido(carrinho);
      carrinho = [];
      localStorage.removeItem(chaveCarrinho());
      checkoutToken = novoCheckoutToken();
      cpfNotaDigitado = '';
      beneficios = null; escolhaBenef.cupom = null; escolhaBenef.cb = false; // o saldo mudou: lê de novo na próxima vez
      salvarPedidoLocal(AppState.lojaId, { id: resultado.id, chave: resultado.chave || null, numero: resultado.numeroPedido, slug: AppState.slug, loja: String(AppState.lojaDados.nome || '').slice(0, 60) });
      // 💠 InfinitePay: vai direto para a página de pagamento dela; depois de pagar, ela traz o cliente de volta ao acompanhamento
      const urlIP = resultado.aguardandoInfinitePay && /^https:\/\/([a-z0-9-]+\.)*infinitepay\.io\//.test(String(resultado.infinitePayUrl || '')) ? resultado.infinitePayUrl : null;
      if (urlIP) {
        showToast('Abrindo a página de pagamento da InfinitePay...', 5000);
        setTimeout(() => { window.location.href = urlIP; }, rastreioLigado() ? 400 : 0);
        return;
      }
      showToast(resultado.pagoCartao ? '💳 Pagamento aprovado! Pedido enviado à loja.' : resultado.aguardandoCartao ? 'Estamos confirmando o pagamento no cartão.' : resultado.aguardandoPix ? 'Quase lá! Pague o Pix para enviar o pedido à loja.' : resultado.agendado ? '📅 Pedido agendado! A loja começa a preparar perto da hora.' : 'Pedido enviado com sucesso!', 5000);
      // Vai direto para a tela de acompanhamento (o link fica salvo no aparelho).
      // Com Pixel/Analytics aceito, espera um instante para o evento de compra sair.
      setTimeout(() => { window.location.href = `/${AppState.slug}/pedido/${resultado.id}`; }, rastreioLigado() ? 400 : 0);
    } catch (err) {
      console.error(err);
      renovarTurnstile();
      showToast('Erro ao enviar pedido. Tente novamente.');
      btn.disabled = false;
      btn.textContent = textoBotao();
    }
  };
}

// ⭐ Nota da loja no topo do cardápio: média a partir de 3 avaliações; antes disso, "Loja nova".
// O dono pode esconder (Relatórios → Avaliações). Só números: nada de nome de cliente ou pedido.
const MIN_AVALIACOES = 3;
function notaDaLoja(loja) {
  const qtd = Number(loja.avaliacoesQtd) || 0;
  return qtd >= MIN_AVALIACOES ? { qtd, media: Math.min(5, Math.max(1, (Number(loja.avaliacoesSoma) || 0) / qtd)) } : null;
}
function seloEstrelas(loja) {
  if (loja.mostrarAvaliacoes === false) return '';
  const n = notaDaLoja(loja);
  if (!n) return '<span class="vt-estrelas novo">🆕 Loja nova</span>';
  return `<button type="button" class="vt-estrelas" data-estrelas aria-label="Nota ${n.media.toFixed(1).replace('.', ',')} de 5, ${n.qtd} avaliações">⭐ <b>${n.media.toFixed(1).replace('.', ',')}</b> <small>(${n.qtd} ${n.qtd === 1 ? 'avaliação' : 'avaliações'})</small></button>`;
}
function abrirEstrelas(loja) {
  const n = notaDaLoja(loja);
  if (!n) return;
  const cont = [5, 4, 3, 2, 1].map(e => ({ e, q: Math.max(0, Number(loja[`avaliacoesN${e}`]) || 0) }));
  const totalDist = cont.reduce((a, c) => a + c.q, 0);
  const cheias = Math.round(n.media);
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `
    <div class="card vt-estrelas-card" role="dialog" aria-modal="true">
      <div style="display:flex; justify-content:space-between; align-items:center;"><h3>⭐ Avaliações da loja</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button></div>
      <div class="vt-estrelas-media"><strong>${n.media.toFixed(1).replace('.', ',')}</strong><span class="vt-estrelas-fila">${'★'.repeat(cheias)}${'☆'.repeat(5 - cheias)}</span><small>${n.qtd} ${n.qtd === 1 ? 'avaliação' : 'avaliações'} de clientes que receberam o pedido</small></div>
      ${totalDist ? cont.map(c => `
        <div class="vt-estrelas-barra"><span>${c.e} ★</span><div><i style="width:${Math.round(c.q / totalDist * 100)}%"></i></div><small>${c.q}</small></div>`).join('') : ''}
      <p class="gc-dica">Só quem fez um pedido e recebeu pode dar a nota, uma vez por pedido.</p>
    </div>`;
  document.body.appendChild(ov);
  const fechar = () => ov.remove();
  ov.querySelector('[data-fechar]').onclick = fechar;
  ov.onclick = (e) => { if (e.target === ov) fechar(); };
}

// =====================================================================
// 💳 CARTÃO DE CRÉDITO ONLINE (Mercado Pago da loja)
// O formulário é o "Card Payment Brick" do próprio Mercado Pago: os campos do cartão ficam dentro dele e
// o número nunca passa pelo nosso código. Ele devolve um token de uso único que o Worker usa para cobrar.
// =====================================================================
// 💠 InfinitePay ligada pela loja (o servidor confere a InfiniteTag guardada). Com ela, "Pix ou cartão online"
// substitui o Pix combinado: o cliente paga na página da InfinitePay antes de o pedido ir para a cozinha.
export function infinitePayLigado(loja) {
  return Boolean(loja && loja.infinitePayOnline === true);
}
function opcoesPagamento(loja) {
  if (infinitePayLigado(loja)) return [['infinitepay', '💠', 'Pix ou cartão online'], ['cartao_entrega', '💳', 'Cartão na entrega'], ['dinheiro', '💵', 'Dinheiro']];
  return [['pix', '💠', 'Pix'], ...(cartaoOnlineLigado(loja) ? [['cartao_online', '💳', 'Cartão online']] : []), ['cartao_entrega', '💳', cartaoOnlineLigado(loja) ? 'Cartão na entrega' : 'Cartão'], ['dinheiro', '💵', 'Dinheiro']];
}
function pagamentoInicial(loja, salvo) {
  const valores = opcoesPagamento(loja).map(o => o[0]);
  return valores.includes(salvo) ? salvo : valores[0];
}
export function cartaoOnlineLigado(loja) {
  return Boolean(loja && loja.pixOnline === true && loja.cartaoOnline === true && /^(APP_USR|TEST)-[0-9a-f-]{36}$/.test(String(loja.mpPublicKey || '')));
}
const SDK_MP = 'https://sdk.mercadopago.com/js/v2';
let sdkMp = null;
let brickCartao = null;      // { controller, chave, el }
function carregarSdkMp() {
  if (window.MercadoPago) return Promise.resolve();
  if (sdkMp) return sdkMp;
  sdkMp = new Promise((ok, falhou) => {
    const sc = document.createElement('script');
    sc.src = SDK_MP;
    sc.async = true;
    sc.onload = () => ok();
    sc.onerror = () => { sdkMp = null; falhou(new Error('sdk')); };
    document.head.appendChild(sc);
  });
  return sdkMp;
}
async function abrirFormularioCartao(loja, totalAgora) {
  const el = document.getElementById('chk-cartao-form');
  if (!el) return;
  // Já montado nesta mesma tela: não monta de novo (o cliente não perde o que digitou)
  if (brickCartao && brickCartao.el === el && brickCartao.chave === loja.mpPublicKey) return;
  if (brickCartao && brickCartao.controller) { try { brickCartao.controller.unmount(); } catch (_) {} }
  brickCartao = { controller: null, chave: loja.mpPublicKey, el, pronto: false };
  const atual = brickCartao;
  try {
    await carregarSdkMp();
    if (brickCartao !== atual || !document.body.contains(el)) return;
    el.innerHTML = '';
    const mp = new window.MercadoPago(loja.mpPublicKey, { locale: 'pt-BR' });
    atual.controller = await mp.bricks().create('cardPayment', 'chk-cartao-form', {
      initialization: { amount: Math.max(1, Number(totalAgora()) || 0) / 100 },
      customization: {
        visual: { hidePaymentButton: true, style: { theme: 'default' } },
        paymentMethods: { maxInstallments: 1, minInstallments: 1, types: { excluded: ['debit_card'] } }
      },
      callbacks: {
        onReady: () => { atual.pronto = true; },
        onSubmit: () => Promise.resolve(),
        onError: (e) => { console.error('cartao mp', e); }
      }
    });
  } catch (err) {
    console.error('cartao mp', err);
    brickCartao = null;
    if (document.body.contains(el)) el.innerHTML = '<p class="gc-dica">⚠️ Não conseguimos abrir o formulário do cartão agora. Confira a internet ou escolha Pix.</p>';
  }
}
async function lerCartao(email, cpfNota, totalCentavos) {
  if (!brickCartao || !brickCartao.controller || !brickCartao.pronto) throw new Error('Aguarde o formulário do cartão terminar de carregar.');
  let d;
  try { d = await brickCartao.controller.getFormData(); } catch (_) { d = null; }
  if (!d || !d.token) throw new Error('Confira os dados do cartão: número, validade, código de segurança e nome.');
  const ident = (d.payer && d.payer.identification) || {};
  const docNumero = String(ident.number || cpfNota || '').replace(/\D/g, '');
  const docTipo = String(ident.type || (docNumero.length === 14 ? 'CNPJ' : 'CPF')).toUpperCase();
  return {
    token: d.token,
    paymentMethodId: d.payment_method_id,
    issuerId: d.issuer_id || null,
    email: (d.payer && d.payer.email) || email,
    docTipo,
    docNumero,
    totalEsperadoCentavos: totalCentavos,
    deviceId: window.MP_DEVICE_SESSION_ID || null
  };
}

// 🔑 Janela "Entrar" da página da loja (20/12/2026, pedido do dono): o cliente entra com o Google; quem é da equipe
// entra ali mesmo com e-mail e senha (vai para o painel/motoboy/garçom); e um recado pequeno para quem tem loja.
function abrirJanelaEntrar(loja) {
  const slug = AppState.slug;
  const ov = document.createElement('div');
  ov.className = 'gc-overlay lc-overlay';
  ov.innerHTML = `
    <form class="lc-janela" novalidate role="dialog" aria-modal="true" aria-labelledby="vt-ent-tit">
      <div class="lc-cab">
        <span class="lc-ic" aria-hidden="true">👤</span>
        <div><h3 id="vt-ent-tit">Entrar</h3><small>Seus pedidos e o cashback de ${esc((loja && loja.nome) || 'loja')}</small></div>
        <button class="lc-x" type="button" data-fechar aria-label="Fechar">✕</button>
      </div>
      ${botaoGoogle('Entrar com Google', 'vt-ent-google')}
      <div class="lc-ou">é da equipe da loja? entre com e-mail e senha</div>
      <label class="lc-rot" for="vt-ent-email">E-mail</label>
      <div class="lc-campo"><span aria-hidden="true">✉️</span><input id="vt-ent-email" name="email" type="email" required autocomplete="username" placeholder="voce@email.com" /></div>
      <label class="lc-rot" for="vt-ent-senha">Senha</label>
      <div class="lc-campo"><span aria-hidden="true">🔒</span><input id="vt-ent-senha" name="senha" type="password" required autocomplete="current-password" placeholder="Sua senha" /></div>
      <a href="/${esc(slug)}/painel" class="lc-esqueci" data-esqueci>Esqueci minha senha</a>
      <button class="lc-btn vt-ent-btn" type="submit">Entrar com e-mail</button>
      <p class="vt-ent-loja">Tem uma loja? Cadastre a sua em <a href="https://rhdelivery.com.br/" target="_blank" rel="noopener">rhdelivery.com.br</a></p>
    </form>`;
  document.body.appendChild(ov);
  const form = ov.querySelector('form');
  const fechar = () => ov.remove();
  ov.querySelector('[data-fechar]').onclick = fechar;
  ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
  ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
  ov.querySelector('#vt-ent-google').onclick = async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { if (await entrarComAviso()) { fechar(); abrirMinhaConta(slug); } } finally { b.disabled = false; }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    const email = form.email.value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) { showToast('Digite seu e-mail.'); form.email.focus(); return; }
    if (!form.senha.value) { showToast('Digite sua senha.'); form.senha.focus(); return; }
    btn.disabled = true; btn.textContent = 'Entrando...';
    try {
      const cred = await signInWithEmailAndPassword(auth, email, form.senha.value);
      try { sessionStorage.setItem('dp_login_recente', '1'); } catch (_) {}
      let tela = 'painel';
      try { const p = await getDoc(doc(db, 'usuarios', cred.user.uid)); const i = p.exists() && p.data().inicio; if (i === 'motoboy' || i === 'garcom') tela = i; } catch (_) {}
      window.location.href = `/${slug}/${tela}`;
    } catch (err) {
      const c = err && err.code;
      if (c === 'auth/too-many-requests') showToast('Muitas tentativas. Espere alguns minutos ou toque em "Esqueci minha senha".', 8000);
      else if (c === 'auth/network-request-failed') showToast('Sem internet. Confira a conexão e tente de novo.');
      else showToast('E-mail ou senha incorretos. Cliente da loja? Use "Entrar com Google".', 7000);
      btn.disabled = false; btn.textContent = 'Entrar com e-mail';
    }
  };
}

// 👤 Dados da conta Google no checkout: preenche o que está vazio e mostra "Usar dados da conta" / "Preencher manualmente"
export function ligarDadosDaConta(u, campoWhats, aoMudarWhats, end = null) {
  const campoNome = document.getElementById('chk-nome');
  if (!campoNome || !campoWhats || document.getElementById('chk-dados-conta')) return;
  const nomeConta = String((u && u.displayName) || '').trim().slice(0, 60);
  const box = document.createElement('div');
  box.id = 'chk-dados-conta';
  box.className = 'chk-dados-conta';
  campoNome.parentNode.insertBefore(box, campoNome.previousElementSibling && campoNome.previousElementSibling.tagName === 'LABEL' ? campoNome.previousElementSibling : campoNome);
  let whatsConta = '';
  let modo = 'conta';
  const desenhar = () => {
    const e = end ? end.atual() : null;
    if (!nomeConta && !whatsConta && !e) { box.hidden = true; return; }
    box.hidden = false;
    const linha = (ic, rot, v) => `<div class="chk-dc-linha"><i aria-hidden="true">${ic}</i><span><small>${rot}</small><strong>${v}</strong></span></div>`;
    box.innerHTML = `<span class="chk-dc-tit">👤 ${modo === 'conta' ? 'Usando os dados da sua conta Google' : 'Dados da sua conta Google'}</span>
      <div class="chk-dc-lista">
        ${nomeConta ? linha('🙂', 'Nome', esc(nomeConta)) : ''}
        ${whatsConta ? linha('📱', 'WhatsApp', esc(mascaraWhats(whatsConta))) : ''}
        ${end ? (e ? `<div class="chk-dc-linha"><i aria-hidden="true">📍</i><span><small>Endereço (${esc(e.apelido)})</small><strong>${esc(e.endereco)}</strong></span>
            <button type="button" class="chk-dc-lixo" data-dc-lixo title="Apagar este endereço da conta" aria-label="Apagar o endereço ${esc(e.apelido)} da conta Google">🗑️</button></div>`
          : linha('📍', 'Endereço', '<em>nenhum guardado na conta</em>')) : ''}
      </div>
      <div class="chk-dados-bts">
        <button type="button" class="${modo === 'conta' ? 'ativo' : ''}" data-dc="conta" aria-pressed="${modo === 'conta'}">✓ Usar dados da conta</button>
        <button type="button" class="${modo === 'manual' ? 'ativo' : ''}" data-dc="manual" aria-pressed="${modo === 'manual'}">✏️ Preencher manualmente</button>
      </div>`;
    box.querySelector('[data-dc="conta"]').onclick = () => {
      modo = 'conta';
      if (nomeConta) campoNome.value = nomeConta;
      if (whatsConta) { campoWhats.value = mascaraWhats(whatsConta); aoMudarWhats && aoMudarWhats(); }
      if (e) end.usar(e);
      desenhar();
    };
    box.querySelector('[data-dc="manual"]').onclick = () => {
      modo = 'manual';
      if (e) end.limpar();
      campoNome.value = ''; campoWhats.value = '';
      aoMudarWhats && aoMudarWhats();
      desenhar(); campoNome.focus();
    };
    const lixo = box.querySelector('[data-dc-lixo]');
    if (lixo) lixo.onclick = async () => { lixo.disabled = true; await end.apagar(e); lixo.disabled = false; };
  };
  if (nomeConta && !campoNome.value) campoNome.value = nomeConta;
  desenhar();
  const pegar = (b) => {
    if (!b || !b.whatsapp || !document.body.contains(campoWhats)) return;
    whatsConta = String(b.whatsapp);
    if (!campoWhats.value && modo === 'conta') { campoWhats.value = mascaraWhats(whatsConta); aoMudarWhats && aoMudarWhats(); }
    desenhar();
  };
  if (beneficios) pegar(beneficios);
  else beneficiosConta(AppState.slug).then(b => { if (b && !beneficios) beneficios = b; pegar(b); }).catch(() => {});
}
