// Página de acompanhamento do pedido pelo cliente: /{slug}/pedido/{id}
// O ID do pedido é longo e aleatório, funciona como "senha" do link.
// 🔒 (auditoria B2, 17/12/2026) O pedido não é lido direto do banco: a página pergunta ao servidor (/api/acompanhar)
// a cada poucos segundos. Telefone, endereço, pino e posição do motoboy só vêm para quem tem a chave do cliente
// (o aparelho que fez o pedido guarda; o link que a loja manda leva em #k=...).
import { db, formatarCentavos, esc, showToast } from './config.js';
import { AppState } from './router.js';
import { criarMapaRastreamento, criarMarcadorMoto, criarLinhaRota, faixaPrevisao } from './geo.js';
import { cartaoNotificacao } from './push-cliente.js';
import { avisoCompraSegura } from './ui.js';
import { criarChatEntrega } from './chat-entrega.js';
import { pixLoja, desenharPixLoja } from './pix-loja.js';

const CHAVE_LOCAL = (lojaId) => `meus_pedidos_${lojaId}`;
const VALIDADE_MS = 24 * 60 * 60 * 1000; // aviso no cardápio some depois de 24h
const FINAIS = ['concluido', 'ocorrencia', 'cancelado'];

// ---- Pedidos guardados no aparelho do cliente (sem login) ----
export function salvarPedidoLocal(lojaId, pedido) {
  try {
    const lista = pedidosRecentes(lojaId).filter(p => p.id !== pedido.id);
    lista.unshift({ ...pedido, em: Date.now() });
    localStorage.setItem(CHAVE_LOCAL(lojaId), JSON.stringify(lista.slice(0, 5)));
  } catch (_) {}
}

export function pedidosRecentes(lojaId) {
  try {
    const lista = JSON.parse(localStorage.getItem(CHAVE_LOCAL(lojaId)) || '[]');
    return lista.filter(p => p && p.id && Date.now() - p.em < VALIDADE_MS);
  } catch (_) {
    return [];
  }
}

// Pedido entregue e ainda sem nota: fica na lista para o cliente avaliar pelo cardápio
function marcarParaAvaliar(lojaId, pedidoId) {
  try {
    const lista = pedidosRecentes(lojaId).map(p => (p.id === pedidoId ? { ...p, avaliar: true } : p));
    localStorage.setItem(CHAVE_LOCAL(lojaId), JSON.stringify(lista));
  } catch (_) {}
}

// Avaliação de 1 toque (o servidor só aceita pedido concluído e ainda não avaliado)
export async function enviarAvaliacao(pedidoId, nota) {
  try {
    const r = await fetch('/api/avaliar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: AppState.slug, pedidoId, nota })
    });
    const ok = r.ok || r.status === 409;
    if (ok) removerPedidoLocal(AppState.lojaId, pedidoId);
    return ok;
  } catch (_) { return false; }
}

function removerPedidoLocal(lojaId, pedidoId) {
  try {
    const lista = pedidosRecentes(lojaId).filter(p => p.id !== pedidoId);
    localStorage.setItem(CHAVE_LOCAL(lojaId), JSON.stringify(lista));
  } catch (_) {}
}

// ---- Tela de acompanhamento ----
let pararEscuta = null;
let mapa = null;
let marcadorMoto = null;
let linhaRota = null;

export function iniciarAcompanhamento(pedidoId) {
  const root = document.getElementById('app-root');
  if (pararEscuta) { pararEscuta(); pararEscuta = null; }
  if (chatCliente) { chatCliente.encerrar(); chatCliente = null; }
  mapa = null;
  marcadorMoto = null;
  linhaRota = null;

  const voltarTexto = AppState.lojaDados && AppState.lojaDados.layoutVitrine === 'varejo' ? 'Voltar à loja' : 'Voltar ao cardápio';
  root.innerHTML = `<div class="ac2">
    <div class="ac2-top">
      <a href="/${esc(AppState.slug)}" class="ac2-v" aria-label="${voltarTexto}" title="${voltarTexto}">←</a>
      <span class="ac2-tit"><b>${esc((AppState.lojaDados && AppState.lojaDados.nome) || 'Seu pedido')}</b><small id="ac2-num"></small></span>
      <span class="ac2-aovivo hidden" id="ac2-aovivo" title="Esta tela atualiza sozinha. Pode deixar aberta."><i aria-hidden="true"></i>Ao vivo</span>
    </div>
    <div class="card" id="acomp-status"><p>Carregando seu pedido...</p></div>
    <div class="card hidden acomp-pixloja" id="acomp-pixloja"></div>
    <div class="card hidden acomp-chegando" id="acomp-chegando">🏁 <strong>O entregador está chegando ao seu endereço!</strong><span>Fique de olho no portão ou no interfone.</span></div>
    <div class="card hidden acomp-retirada" id="acomp-retirada"></div>
    <div class="card hidden acomp-tentativa" id="acomp-tentativa"></div>
    <div class="card hidden acomp-previsao" id="acomp-previsao" aria-live="polite"></div>
    <div class="card hidden acomp-parada" id="acomp-parada"></div>
    <div class="card hidden" id="acomp-mapa-card">
      <div class="ac2-bt"><span class="ac2-n ac2-ve" aria-hidden="true">🛵</span><span><b>Entregador a caminho</b></span></div>
      <p class="acomp-antes hidden" id="acomp-antes"></p>
      <small class="acomp-atualizado" id="acomp-atualizado"></small>
      <div id="acomp-mapa" style="height:260px; border-radius:8px; margin-top:10px; z-index:1;"></div>
    </div>
    <div class="card hidden acomp-chat" id="acomp-chat">
      <div class="ac-chat-topo ac2-bt"><span class="ac2-n ac2-az" aria-hidden="true">💬</span><span><b>Fale com o entregador</b><small>Sem trocar telefone. O chat fecha quando o pedido for entregue.</small></span></div>
      <div id="acomp-chat-caixa"></div>
    </div>
    <div class="card hidden" id="acomp-push"></div>
    <div class="card hidden" id="acomp-avaliar"></div>
    <div class="card hidden acomp-fid" id="acomp-fidelidade"></div>
    <div class="card hidden" id="acomp-itens"></div>
    <div class="card hidden acomp-ajuda" id="acomp-ajuda"></div>
    <p class="selo-organico hidden" id="acomp-selo">Tecnologia <img class="logo-rh-mini" src="/marca/icone-rh-64.png" alt="" width="16" height="16" /> <strong>RH Delivery</strong> · Tem um comércio? <a href="/?ref=selo">Crie seu cardápio grátis</a></p>
  </div>`;

  if (!pedidoId) {
    document.getElementById('acomp-status').innerHTML = '<h3>Pedido não encontrado.</h3>';
    return;
  }

  const chave = chaveDoPedido(pedidoId);
  let ativo = true;
  let timer = null;
  let falhas = 0;
  let encontrado = false;
  const aoMudar = (p) => {
    // Já está com o motoboy, mas ele ainda não saiu da loja: para o cliente continua "pronto", sem mapa
    if (p.status === 'entrega' && p.motoboyCoords && p.motoboyCoords.naLoja) p = { ...p, status: 'preparo', comEntregador: true, motoboyCoords: null };
    renderStatus(p);
    renderItens(p);
    renderPixLoja(p);
    renderMapa(p);
    renderAvaliacao(p);
    renderRetirada(p);
    renderAjuda(p);
    renderChat(p);
    if (p.status === 'concluido') { renderFidelidade(p); confirmarPinoPeloGps(p); }
    const boxPush = document.getElementById('acomp-push');
    if (FINAIS.includes(p.status)) boxPush?.classList.add('hidden');
    else if (boxPush && !boxPush.dataset.feito) { boxPush.dataset.feito = '1'; cartaoNotificacao(boxPush, p.id); }
    if (FINAIS.includes(p.status)) {
      if (p.status === 'concluido' && !p.avaliado) marcarParaAvaliar(AppState.lojaId, p.id);
      else removerPedidoLocal(AppState.lojaId, p.id);
      if (pararEscuta) { pararEscuta(); pararEscuta = null; } // encerra as consultas após a entrega
    }
  };
  let ultimo = '';
  const consultar = async () => {
    if (!ativo) return;
    let proxima = 8000;
    try {
      if (document.visibilityState === 'hidden' && encontrado) { proxima = 15000; return; }
      const r = await fetch('/api/acompanhar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: AppState.slug, pedidoId, chave }) });
      if (r.status === 404) {
        if (!encontrado) document.getElementById('acomp-status').innerHTML = '<h3>Pedido não encontrado.</h3>';
        proxima = 30000;
        return;
      }
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.pedido) throw new Error(d.erro || 'falha');
      // ⏱ diferença entre o relógio do servidor e o do celular (para o "daqui a X min" da previsão)
      const horaServidor = Date.parse(r.headers.get('date') || '');
      if (Number.isFinite(horaServidor)) desvioRelogio = horaServidor - Date.now();
      falhas = 0;
      encontrado = true;
      const texto = JSON.stringify(d.pedido);
      const p = { id: pedidoId, ...reviver(d.pedido) };
      if (p.status === 'entrega' || p.status === 'aguardando_pagamento') proxima = 4000;
      if (texto !== ultimo) { ultimo = texto; aoMudar(p); }
    } catch (err) {
      console.error(err);
      falhas++;
      proxima = Math.min(30000, 5000 * falhas);
      if (!encontrado && falhas >= 2) document.getElementById('acomp-status').innerHTML = '<h3>Não foi possível carregar o pedido.</h3><p style="color:var(--text-muted);">Verifique sua internet. A página tenta de novo sozinha.</p>';
    } finally {
      if (ativo) timer = setTimeout(consultar, proxima);
    }
  };
  pararEscuta = () => { ativo = false; clearTimeout(timer); document.removeEventListener('visibilitychange', voltou); };
  // voltou para a página: confere na hora
  const voltou = () => { if (ativo && document.visibilityState === 'visible') { clearTimeout(timer); consultar(); } };
  document.addEventListener('visibilitychange', voltou);
  consultar();
}

// Chave do cliente: vem no link da loja (#k=...) ou ficou guardada no aparelho que fez o pedido
function chaveDoPedido(pedidoId) {
  try {
    const m = /(?:^|[#&])k=([a-f0-9]{16,64})/i.exec(window.location.hash || '');
    if (m) return m[1];
    const p = pedidosRecentes(AppState.lojaId).find(x => x.id === pedidoId);
    return (p && p.chave) || null;
  } catch (_) { return null; }
}

// O servidor manda datas como texto; a tela usa .toMillis()/.toDate() como no Firestore
const RE_DATA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
function reviver(v) {
  if (typeof v === 'string' && RE_DATA.test(v)) {
    const ms = Date.parse(v);
    return { toMillis: () => ms, toDate: () => new Date(ms), valueOf: () => ms, toString: () => v, toJSON: () => v };
  }
  if (Array.isArray(v)) return v.map(reviver);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, reviver(x)]));
  return v;
}

// Chat com o entregador: aparece quando o pedido sai para entrega; fecha quando é entregue
let chatCliente = null;
function renderChat(p) {
  const card = document.getElementById('acomp-chat');
  if (!card) return;
  const emRota = p.status === 'entrega' && p.tipoEntrega !== 'retirada' && Boolean(p.motoboyId);
  if (emRota && !chatCliente) chatCliente = criarChatEntrega({ lojaId: AppState.lojaId, pedidoId: p.id, lado: 'cliente', outro: 'Entregador' });
  if (chatCliente) chatCliente.definirAberto(emRota);
  card.classList.toggle('hidden', !emRota);
  const caixa = document.getElementById('acomp-chat-caixa');
  if (caixa && chatCliente && emRota && !caixa.firstElementChild) chatCliente.montarEm(caixa);
  if (FINAIS.includes(p.status) && chatCliente) { chatCliente.definirAberto(false); }
  // 📣 O entregador avisou que chegou (pela loja)
  const chegando = document.getElementById('acomp-chegando');
  if (chegando && emRota && p.avisoChegadaSolicitado) {
    chegando.classList.remove('hidden');
    chegando.innerHTML = '📣 <strong>O entregador chegou ao seu endereço!</strong><span>Pode receber. Se precisar, fale com ele pelo 💬 chat logo abaixo.</span>';
  }
}

// Varejo (adega, farmácia, mercadinho) separa o pedido em vez de preparar
const etapaPreparo = () => (AppState.lojaDados && AppState.lojaDados.layoutVitrine === 'varejo'
  ? { icone: '📦', titulo: 'Em separação', texto: 'A loja está separando seus produtos.' }
  : { icone: '🔥', titulo: 'Em preparo', texto: 'A loja está preparando seu pedido.' });

function etapasDo(p) {
  if (p.tipoEntrega === 'retirada') {
    return [
      { status: 'novo', icone: '📝', titulo: 'Pedido recebido', texto: 'Aguardando a loja confirmar.' },
      { status: 'preparo', ...etapaPreparo() },
      { status: 'concluido', icone: '✅', titulo: 'Retirado', texto: 'Obrigado pela preferência!' }
    ];
  }
  return [
    { status: 'novo', icone: '📝', titulo: 'Pedido recebido', texto: 'Aguardando a loja confirmar.' },
    { status: 'preparo', ...(p.comEntregador ? { icone: '📦', titulo: 'Pronto, com o entregador', texto: 'O entregador já pegou seu pedido e sai da loja em instantes. Avisamos quando ele sair.' } : etapaPreparo()) },
    { status: 'entrega', icone: '🛵', titulo: 'Saiu para entrega', texto: 'O entregador está a caminho.' },
    { status: 'concluido', icone: '✅', titulo: 'Entregue', texto: 'Bom apetite!' }
  ];
}

// ---- Pix automático: QR Code + copia e cola enquanto o pedido aguarda o pagamento ----
let relogioPix = null;
let conferirPixTimer = null; // confere no banco a cada 10 s, caso o aviso do Mercado Pago atrase
let esperavaPix = false; // para avisar (vibrar) quando o Pix for confirmado
function renderPix(p, box, numero) {
  if (p.pagamentoOnline === 'infinitepay') return renderInfinitePay(p, box, numero);
  // 💳 Cartão online em análise no Mercado Pago (raro): a tela atualiza sozinha quando ele responder
  if (p.pagamentoOnline === 'cartao') {
    box.innerHTML = `<h2>Pedido #${numero}</h2><p style="margin-top:8px;">💳 Confirmando o pagamento no cartão... Esta tela atualiza sozinha. Se o cartão for recusado, nada é cobrado.</p>`;
    return;
  }
  const expira = p.pix && (p.pix.expiraEm?.toMillis ? p.pix.expiraEm.toMillis() : Date.parse(p.pix.expiraEm));
  if (!p.pix || !p.pix.qrCode) {
    box.innerHTML = `<h2>Pedido #${numero}</h2><p style="margin-top:8px;">⏳ Gerando o Pix...</p>`;
    return;
  }
  if (expira && Date.now() > expira) {
    box.innerHTML = `<h2>Pedido #${numero}</h2><div class="pix-expirado">⌛ O tempo para pagar este Pix acabou e o pedido não foi enviado para a loja. <a href="/${esc(AppState.slug)}">Fazer o pedido de novo</a></div>`;
    return;
  }
  if (box.dataset.pixDesenhado === p.pix.mpId) return; // já está na tela (não piscar)
  box.dataset.pixDesenhado = p.pix.mpId;
  box.innerHTML = `
    <h2>Pedido #${numero}</h2>
    <div class="pix-box">
      <strong>Pague com Pix para enviar o pedido à loja</strong>
      <span class="pix-valor">${formatarCentavos(p.totalCentavos)}</span>
      ${p.pix.qrBase64 ? `<img class="pix-qr" alt="QR Code Pix" src="data:image/png;base64,${esc(p.pix.qrBase64)}" />` : ''}
      <p class="gc-dica">No celular: toque em <strong>Copiar código</strong>, abra o app do seu banco → Pix → <strong>Pix Copia e Cola</strong>.</p>
      <button class="btn-primary pix-copiar-grande" type="button" id="pix-copiar">📋 Copiar código Pix</button>
      <textarea id="pix-codigo" class="pix-codigo" readonly rows="3">${esc(p.pix.qrCode)}</textarea>
      <div class="pix-barra"><span id="pix-barra"></span></div>
      <p class="pix-tempo" id="pix-tempo"></p>
      <button class="btn-outline-sm" type="button" id="pix-ja-paguei" style="width:100%;">Já paguei</button>
      <p class="pix-sem-comprovante">✅ <strong>Não precisa enviar comprovante.</strong> Esta tela atualiza sozinha assim que o banco confirmar, e a loja recebe o pedido na hora.</p>
    </div>`;
  box.querySelector('#pix-copiar').onclick = async () => {
    const campo = box.querySelector('#pix-codigo');
    try { await navigator.clipboard.writeText(p.pix.qrCode); }
    catch (_) { campo.select(); document.execCommand('copy'); }
    box.querySelector('#pix-copiar').textContent = '✅ Código copiado! Cole no app do banco';
  };
  box.querySelector('#pix-ja-paguei').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Conferindo com o banco...';
    try {
      const r = await fetch('/api/mp/verificar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: AppState.slug, pedidoId: p.id }) });
      const d = await r.json().catch(() => ({}));
      btn.textContent = d.pago || d.status === 'novo' ? '✅ Pagamento confirmado!' : 'Ainda não confirmado. Aguarde alguns segundos e toque de novo.';
    } catch (_) { btn.textContent = 'Sem conexão. Tente de novo.'; }
    setTimeout(() => { btn.disabled = false; }, 4000);
  };
  if (relogioPix) clearInterval(relogioPix);
  const atualizar = () => {
    const el = document.getElementById('pix-tempo');
    if (!el) { clearInterval(relogioPix); return; }
    const resta = Math.max(0, (expira || 0) - Date.now());
    const barra = document.getElementById('pix-barra');
    if (barra) {
      const fracao = Math.min(1, resta / (30 * 60000));
      barra.style.width = `${Math.round(fracao * 100)}%`;
      barra.style.background = fracao < 0.2 ? 'var(--danger)' : fracao < 0.5 ? 'var(--warning)' : 'var(--success)';
    }
    if (!resta) { renderPix(p, box, numero); clearInterval(relogioPix); return; }
    el.textContent = resta ? `⏱ Pague em até ${Math.floor(resta / 60000)}:${String(Math.floor(resta / 1000) % 60).padStart(2, '0')}` : '⌛ Tempo esgotado';
  };
  atualizar();
  relogioPix = setInterval(atualizar, 1000);
  if (conferirPixTimer) clearInterval(conferirPixTimer);
  conferirPixTimer = setInterval(() => {
    if (!document.getElementById('pix-tempo')) { clearInterval(conferirPixTimer); conferirPixTimer = null; return; }
    if (document.visibilityState !== 'visible' || !navigator.onLine) return;
    // Se aprovado, o servidor muda o pedido e esta tela troca sozinha (pelo aviso em tempo real)
    fetch('/api/mp/verificar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: AppState.slug, pedidoId: p.id }) }).catch(() => {});
  }, 10000);
}

// ---- 💠 InfinitePay: o cliente paga na página dela. Na volta, ela põe transaction_nsu e slug no endereço:
// guardamos (só neste aparelho) e mandamos ao servidor, que confere direto na InfinitePay antes de aprovar.
const RE_URL_IP = /^https:\/\/([a-z0-9-]+\.)*infinitepay\.io\//;
function transacaoIP(pedidoId) {
  const chave = `ip_volta_${pedidoId}`;
  try {
    const q = new URLSearchParams(window.location.search);
    const nsu = q.get('transaction_nsu'); const slug = q.get('slug');
    if (nsu && slug && /^[A-Za-z0-9-]{6,80}$/.test(nsu) && /^[A-Za-z0-9_-]{3,80}$/.test(slug)) {
      sessionStorage.setItem(chave, JSON.stringify({ transactionNsu: nsu, invoiceSlug: slug }));
      // tira os números do endereço (não ficam no histórico nem num link compartilhado)
      history.replaceState(null, '', window.location.pathname);
    }
    return JSON.parse(sessionStorage.getItem(chave) || 'null') || {};
  } catch (_) { return {}; }
}
function conferirIP(p) {
  return fetch('/api/ip/verificar', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: AppState.slug, pedidoId: p.id, ...transacaoIP(p.id) }) }).then(r => r.json().catch(() => ({})));
}
function renderInfinitePay(p, box, numero) {
  const ip = p.infinitePay || {};
  const expira = ip.expiraEm?.toMillis ? ip.expiraEm.toMillis() : Date.parse(ip.expiraEm);
  const voltou = Boolean(transacaoIP(p.id).transactionNsu);
  const url = RE_URL_IP.test(String(ip.url || '')) ? ip.url : null;
  const marca = `${url}|${voltou}`;
  if (box.dataset.pixDesenhado === marca) return;
  box.dataset.pixDesenhado = marca;
  box.innerHTML = `
    <h2>Pedido #${numero}</h2>
    <div class="pix-box">
      <strong>${voltou ? 'Confirmando o seu pagamento...' : 'Pague para enviar o pedido à loja'}</strong>
      <span class="pix-valor">${formatarCentavos(p.totalCentavos)}</span>
      ${voltou ? '<p class="gc-dica">Esta tela atualiza sozinha assim que a InfinitePay confirmar. Não precisa enviar comprovante.</p>'
        : `<p class="gc-dica">O pagamento é feito na página da <strong>InfinitePay</strong> (Pix ou cartão). Depois de pagar, você volta para esta tela.</p>
      ${url ? `<a class="btn-primary pix-copiar-grande" id="ip-pagar" href="${esc(url)}" rel="noopener">💠 Pagar agora (Pix ou cartão)</a>` : '<p class="gc-dica">⏳ Preparando o pagamento...</p>'}`}
      <p class="pix-tempo" id="pix-tempo"></p>
      <button class="btn-outline-sm" type="button" id="pix-ja-paguei" style="width:100%;">Já paguei</button>
    </div>`;
  box.querySelector('#pix-ja-paguei').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Conferindo...';
    try {
      const d = await conferirIP(p);
      btn.textContent = d.pago ? '✅ Pagamento confirmado!' : d.vencido ? 'O tempo para pagar acabou.' : 'Ainda não confirmado. Se já pagou, aguarde alguns segundos e toque de novo.';
    } catch (_) { btn.textContent = 'Sem conexão. Tente de novo.'; }
    setTimeout(() => { btn.disabled = false; }, 4000);
  };
  if (relogioPix) clearInterval(relogioPix);
  const atualizar = () => {
    const el = document.getElementById('pix-tempo');
    if (!el) { clearInterval(relogioPix); return; }
    const resta = Math.max(0, (expira || 0) - Date.now());
    el.textContent = resta ? `⏱ Pague em até ${Math.floor(resta / 60000)}:${String(Math.floor(resta / 1000) % 60).padStart(2, '0')}` : '⌛ Conferindo se o pagamento chegou...';
  };
  atualizar();
  relogioPix = setInterval(atualizar, 1000);
  if (conferirPixTimer) clearInterval(conferirPixTimer);
  conferirIP(p).catch(() => {}); // na volta da InfinitePay confere na hora
  conferirPixTimer = setInterval(() => {
    if (!document.getElementById('pix-tempo')) { clearInterval(conferirPixTimer); conferirPixTimer = null; return; }
    if (document.visibilityState !== 'visible' || !navigator.onLine) return;
    conferirIP(p).catch(() => {});
  }, 10000);
}

function renderStatus(p) {
  const box = document.getElementById('acomp-status');
  if (!box) return;
  const numero = esc(p.numeroPedido || p.id.slice(0, 6).toUpperCase());
  const num = document.getElementById('ac2-num');
  if (num) num.textContent = `Pedido #${p.numeroPedido || p.id.slice(0, 6).toUpperCase()}`;
  document.getElementById('ac2-aovivo')?.classList.toggle('hidden', FINAIS.includes(p.status));
  box.classList.remove('ac2-hero', 'ac2-hero-ok');
  if (p.status === 'aguardando_pagamento') { esperavaPix = true; return renderPix(p, box, numero); }
  delete box.dataset.pixDesenhado;
  if (esperavaPix) {
    esperavaPix = false;
    if (p.status !== 'cancelado') {
      try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (_) {}
      showToast(p.pagamentoOnline === 'infinitepay' ? '✅ Pagamento confirmado! A loja já recebeu seu pedido.' : '✅ Pix confirmado! A loja já recebeu seu pedido.', 5000);
    }
  }
  if (relogioPix) { clearInterval(relogioPix); relogioPix = null; }
  if (conferirPixTimer) { clearInterval(conferirPixTimer); conferirPixTimer = null; }

  if (p.status === 'ocorrencia' || p.status === 'cancelado') {
    box.innerHTML = `
      <h2>Pedido #${numero}</h2>
      <div style="background:#fee2e2; color:#991b1b; padding:12px; border-radius:8px; margin-top:12px;">
        ${p.status === 'cancelado'
          ? `❌ Este pedido foi cancelado pela loja.${p.motivoCancelamento ? `<br/><small>Motivo: ${esc(p.motivoCancelamento)}</small>` : ''}<br/><small>Se você já pagou, fale com a loja para o estorno.</small>`
          : '⚠️ Houve um problema com este pedido. A loja vai entrar em contato com você.'}
      </div>
    `;
    return;
  }

  // 📅 Pedido agendado: ainda não entrou na fila da loja (entra sozinho perto da hora marcada)
  if (p.status === 'agendado') {
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(p.agendadoDia || '') ? `${p.agendadoDia.slice(8, 10)}/${p.agendadoDia.slice(5, 7)}` : '';
    box.classList.add('ac2-hero');
    box.innerHTML = `
      <div class="ac2-l1">
        <span class="ac2-em" aria-hidden="true">📅</span>
        <div><h2>Pedido agendado</h2><p>Marcado para <strong>${esc(dia)}${dia ? ' às ' : ''}${esc(p.agendadoHora || '')}</strong>. A loja começa a preparar perto da hora e você acompanha tudo por aqui.</p></div>
      </div>`;
    return;
  }

  const etapas = etapasDo(p);
  const atual = Math.max(0, etapas.findIndex(e => e.status === p.status));
  const agora = etapas[atual];
  const fim = p.status === 'concluido';
  const curto = { novo: 'Recebido', preparo: (AppState.lojaDados && AppState.lojaDados.layoutVitrine === 'varejo') ? 'Separação' : 'Preparo', entrega: 'A caminho', concluido: p.tipoEntrega === 'retirada' ? 'Retirado' : 'Entregue' };
  box.classList.add('ac2-hero');
  box.classList.toggle('ac2-hero-ok', fim);
  box.innerHTML = `
    <div class="ac2-l1">
      <span class="ac2-em" aria-hidden="true">${agora.icone}</span>
      <div><h2>${fim ? `${agora.titulo}!` : agora.titulo}</h2><p>${agora.texto}</p></div>
    </div>
    <ol class="ac2-trilha" aria-label="Andamento do pedido">
      ${etapas.map((e, i) => `${i ? `<li class="ac2-ln${i <= atual ? ' ok' : ''}" aria-hidden="true"></li>` : ''}<li class="ac2-p${i < atual || fim ? ' ok' : i === atual ? ' at' : ''}" aria-label="${esc(e.titulo)}${i < atual || fim ? ' (feito)' : i === atual ? ' (agora)' : ''}">${i < atual || fim ? '✓' : e.icone}</li>`).join('')}
    </ol>
    <div class="ac2-rots" aria-hidden="true">${etapas.map(e => `<span>${curto[e.status] || e.titulo}</span>`).join('')}</div>
  `;
}

// Retirada no balcão: código grande, "Como chegar", "Cheguei" (perto da loja) e compartilhar o comprovante
function renderRetirada(p) {
  const box = document.getElementById('acomp-retirada');
  if (!box) return;
  const ativo = p.tipoEntrega === 'retirada' && ['novo', 'preparo'].includes(p.status);
  box.classList.toggle('hidden', !ativo);
  if (!ativo) return;
  const loja = AppState.lojaDados || {};
  const local = loja.localizacao && Number.isFinite(Number(loja.localizacao.lat)) ? loja.localizacao : null;
  const rota = local ? `https://www.google.com/maps/dir/?api=1&destination=${local.lat},${local.lng}` : null;
  const comprovante = `Pedido #${p.numeroPedido || ''} na ${loja.nome || 'loja'} — retirada no balcão. Acompanhe: ${window.location.href}`;
  if (box.dataset.pedido === p.id && box.dataset.chegou === String(Boolean(p.clienteChegouEm))) return;
  box.dataset.pedido = p.id; box.dataset.chegou = String(Boolean(p.clienteChegouEm));
  box.innerHTML = `
    <span class="acomp-cod-rotulo">Código de retirada</span>
    <div class="acomp-cod">#${esc(p.numeroPedido || '')}</div>
    <p class="gc-dica">Fale este número no balcão.</p>
    ${p.clienteChegouEm ? '<p class="acomp-chegou-ok">✅ A loja já sabe que você chegou!</p>' : `<button class="btn-primary" type="button" id="acomp-cheguei">📣 Cheguei no balcão</button><small class="gc-dica" id="acomp-cheguei-dica">Funciona quando você estiver perto da loja.</small>`}
    <div class="acomp-ret-acoes">
      ${rota ? `<a class="btn-outline-sm" href="${rota}" target="_blank" rel="noopener">📍 Como chegar na loja</a>` : ''}
      <a class="btn-outline-sm" href="https://wa.me/?text=${encodeURIComponent(comprovante)}" target="_blank" rel="noopener">🧾 Compartilhar comprovante</a>
    </div>`;
  const btn = document.getElementById('acomp-cheguei');
  if (!btn) return;
  btn.onclick = () => {
    const dica = document.getElementById('acomp-cheguei-dica');
    const enviar = async () => {
      btn.disabled = true;
      try {
        const r = await fetch('/api/cheguei', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: AppState.slug, pedidoId: p.id }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.erro || 'Não foi possível avisar agora.');
        dica.textContent = '✅ Avisamos a loja! Já vão te entregar.';
      } catch (err) { dica.textContent = err.message; btn.disabled = false; }
    };
    if (!local || !navigator.geolocation) return enviar();
    dica.textContent = '📡 Conferindo se você está perto da loja...';
    navigator.geolocation.getCurrentPosition((pos) => {
      const d = distanciaMetros({ lat: pos.coords.latitude, lng: pos.coords.longitude }, local);
      if (d > 150) { dica.textContent = `Você está a ${d >= 1000 ? (d / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(d) + ' m'} da loja. Toque de novo quando chegar.`; return; }
      enviar();
    }, () => enviar(), { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
  };
}

// Cartão fidelidade depois da entrega (o carimbo é dado quando a loja/motoboy conclui o pedido)
let fidelidadeMostrada = false;
function renderFidelidade(p) {
  const box = document.getElementById('acomp-fidelidade');
  const fid = AppState.lojaDados && AppState.lojaDados.fidelidade;
  const whats = String(p.clienteWhatsapp || '').replace(/\D/g, '');
  if (!box || fidelidadeMostrada || !fid || !fid.ativo || whats.length < 10 || !AppState.slug) return;
  fidelidadeMostrada = true;
  setTimeout(async () => {
    try {
      const r = await fetch(`/api/fidelidade?loja=${encodeURIComponent(AppState.slug)}&whats=${whats}`);
      const f = r.ok ? await r.json() : null;
      if (!f || !f.ativo) return;
      const premio = (f.premioCentavos / 100).toFixed(2).replace('.', ',');
      box.classList.remove('hidden');
      box.innerHTML = f.premios > 0
        ? `<strong>🎉 Você completou o cartão fidelidade!</strong><p>Tem <strong>${f.premios} prêmio${f.premios > 1 ? 's' : ''} de R$ ${premio}</strong> para usar no próximo pedido. É só pedir com este mesmo WhatsApp.</p>`
        : `<div class="ac2-bt"><span class="ac2-n ac2-ro" aria-hidden="true">🎁</span><span><b>Cartão fidelidade: ${f.carimbos} de ${f.meta}</b><small>Faltam ${f.meta - f.carimbos} pedido(s) para ganhar R$ ${premio} de desconto</small></span></div><div class="ac2-carimbos" style="--n:${Math.min(f.meta, 12)}" aria-hidden="true">${Array.from({ length: f.meta }, (_, i) => `<i${i < f.carimbos ? ' class="ok"' : ''}></i>`).join('')}</div>`;
    } catch (_) {}
  }, 4000);
}

// Se o motoboy deu baixa a menos de 40 m do pino do cliente, o endereço salvo neste aparelho
// fica "confirmado pelo entregador" e o cliente não precisa ajustar o pino da próxima vez.
function confirmarPinoPeloGps(p) {
  try {
    const d = p.destinoCoords, b = p.coordsBaixa;
    if (p.tipoEntrega !== 'entrega' || !d || !b || !Number.isFinite(Number(b.lat)) || !Number.isFinite(Number(d.lat))) return;
    const rad = (x) => (x * Math.PI) / 180;
    const dLat = rad(b.lat - d.lat), dLng = rad(b.lng - d.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(d.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    if (2 * 6371000 * Math.asin(Math.sqrt(h)) > 40) return;
    const lista = JSON.parse(localStorage.getItem('enderecos_v1') || 'null');
    if (!Array.isArray(lista)) return;
    let mudou = false;
    lista.forEach(e => {
      if (e && e.endereco === p.enderecoTexto && !e.gpsVerificado) { e.gpsVerificado = true; e.destino = { lat: Number(d.lat), lng: Number(d.lng) }; mudou = true; }
    });
    if (mudou) localStorage.setItem('enderecos_v1', JSON.stringify(lista));
  } catch (_) {}
}

function renderAvaliacao(p) {
  const box = document.getElementById('acomp-avaliar');
  if (!box) return;
  document.getElementById('acomp-selo')?.classList.toggle('hidden', p.status !== 'concluido');
  if (p.status !== 'concluido') { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  if (p.avaliado) { box.innerHTML = `<p>💚 Obrigado pela avaliação${p.avaliacaoNota ? ` (${'★'.repeat(p.avaliacaoNota)})` : ''}!</p>`; return; }
  box.innerHTML = `
    <strong>Como foi o seu pedido?</strong>
    <p class="gc-dica">Toque nas estrelas — leva 1 segundo.</p>
    <div class="av-estrelas grande">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-nota="${n}" aria-label="${n} estrela(s)">☆</button>`).join('')}</div>`;
  box.querySelectorAll('[data-nota]').forEach(b => {
    b.onclick = async () => {
      const nota = Number(b.dataset.nota);
      box.querySelectorAll('[data-nota]').forEach(x => { x.disabled = true; x.textContent = Number(x.dataset.nota) <= nota ? '★' : '☆'; });
      const ok = await enviarAvaliacao(p.id, nota);
      box.innerHTML = ok ? `<p>💚 Obrigado pela avaliação (${'★'.repeat(nota)})!</p>` : '<p>Não foi possível enviar agora. Tente de novo pelo cardápio.</p>';
    };
  });
}

// Pix combinado (sem Mercado Pago): QR da chave da loja com o valor do pedido, se o dono deixou mostrar
function renderPixLoja(p) {
  const box = document.getElementById('acomp-pixloja');
  if (!box) return;
  const chave = pixLoja();
  const pixPendente = chave && chave.mostrarCliente !== false && p.formaPagamento === 'pix' && !p.pix && p.pagamentoStatus !== 'aprovado'
    && !['concluido', 'cancelado', 'ocorrencia', 'aguardando_pagamento'].includes(p.status) && Number(p.totalCentavos) > 0;
  // O QR grande fica só enquanto a loja não aceitou. Depois some (não fica na tela até a entrega):
  // quem ainda não pagou paga ao entregador (ele mostra o QR) ou no balcão, na retirada.
  const mostrar = pixPendente && p.status === 'novo';
  if (pixPendente && !mostrar) {
    box.classList.remove('hidden');
    if (box.dataset.valor === 'aviso') return;
    box.dataset.valor = 'aviso';
    box.innerHTML = `<p class="gc-dica" style="margin:0;">💠 Ainda não pagou o Pix? Sem problema: ${p.tipoEntrega === 'retirada' ? 'na retirada, a loja mostra o QR Code com o valor.' : 'o entregador mostra o QR Code com o valor na sua porta.'}</p>`;
    return;
  }
  box.classList.toggle('hidden', !mostrar);
  if (!mostrar) { box.dataset.valor = ''; box.innerHTML = ''; return; }
  if (box.dataset.valor === String(p.totalCentavos)) return; // já está na tela (não piscar)
  box.dataset.valor = String(p.totalCentavos);
  box.innerHTML = `<strong>💠 Pague com Pix</strong>
    <p class="gc-dica">No celular: toque em <strong>Copiar código Pix</strong>, abra o app do banco → Pix → <strong>Pix Copia e Cola</strong>. No computador: aponte a câmera do app do banco para o QR Code.</p>
    <div data-pixl></div>
    <p class="gc-dica">A loja confere o pagamento no extrato. Este QR some quando a loja aceitar o pedido; depois disso, dá para pagar na entrega ou na retirada.</p>`;
  desenharPixLoja(box.querySelector('[data-pixl]'), { valorCentavos: Number(p.totalCentavos), txid: `PED${p.numeroPedido || ''}` });
}

function renderItens(p) {
  const box = document.getElementById('acomp-itens');
  if (!box) return;
  box.classList.remove('hidden');
  const qtd = (p.itens || []).reduce((a, i) => a + (Number(i.quantidade) || 0), 0);
  const formas = { pix: '💠 Pix', dinheiro: '💵 Dinheiro', cartao: '💳 Cartão', cartao_entrega: '💳 Cartão na entrega', cartao_credito: '💳 Crédito', cartao_debito: '💳 Débito' };
  const forma = p.pagamentoOnline === 'cartao' ? `💳 Cartão online${p.cartao && p.cartao.final ? ` final ${esc(p.cartao.final)}` : ''}`
    : p.pagamentoOnline === 'infinitepay' && p.pagamentoStatus === 'aprovado' ? (p.formaPagamento === 'pix' ? '💠 Pix pela InfinitePay' : '💳 Cartão pela InfinitePay')
    : formas[p.formaPagamento] || (p.formaPagamento ? `💳 ${esc(p.formaPagamento)}` : '');
  box.innerHTML = `
    <div class="ac2-bt"><span class="ac2-n ac2-la" aria-hidden="true">🧾</span><span><b>Seu pedido</b><small>${qtd} ${qtd === 1 ? 'item' : 'itens'} · ${formatarCentavos(p.totalCentavos)}</small></span></div>
    ${(p.itens || []).map(i => `
      <div class="ac2-it">
        <span class="ac2-q">${esc(i.quantidade)}x</span>
        <span class="ac2-it-t">${esc(i.nome)}${i.detalhes?.length ? `<small>${esc(i.detalhes.join(' · '))}</small>` : ''}</span>
        <span>${formatarCentavos(i.unitarioCentavos * i.quantidade)}</span>
      </div>
    `).join('')}
    ${p.freteCentavos ? `<div class="ac2-tot"><span>Entrega</span><span>${formatarCentavos(p.freteCentavos)}</span></div>` : ''}
    ${Number(p.descontoCupomCentavos) > 0 ? `<div class="ac2-tot"><span>🏷️ Cupom ${esc((p.cupom && p.cupom.codigo) || '')}</span><span>−${formatarCentavos(Number(p.descontoCupomCentavos))}</span></div>` : ''}
    ${Number(p.cashbackUsadoCentavos) > 0 ? `<div class="ac2-tot"><span>💸 Cashback usado</span><span>−${formatarCentavos(Number(p.cashbackUsadoCentavos))}</span></div>` : ''}
    ${p.agendadoHora && p.status !== 'agendado' ? `<div class="ac2-tot"><span>📅 Agendado para</span><span>${esc(p.agendadoHora)}</span></div>` : ''}
    <div class="ac2-tot ac2-tot-g"><span>Total</span><strong>${formatarCentavos(p.totalCentavos)}</strong></div>
    <div class="ac2-chips">
      ${forma ? `<span class="ac2-chip">${forma}</span>` : ''}
      ${p.tipoEntrega !== 'retirada' ? (p.enderecoTexto ? `<span class="ac2-chip">📍 ${esc(p.enderecoTexto)}</span>` : '') : '<span class="ac2-chip">🏪 Retirada na loja</span>'}
    </div>
    ${['concluido', 'cancelado', 'aguardando_pagamento'].includes(p.status) ? '' : avisoCompraSegura(formaSegura(p), formatarCentavos(p.totalCentavos), esc((AppState.lojaDados && AppState.lojaDados.nome) || 'a loja'))}
  `;

}
// Qual aviso antigolpe mostrar para este pedido
function formaSegura(p) {
  if (p.pagamentoStatus === 'aprovado') return 'pago';
  if (p.formaPagamento === 'pix') return p.pix ? 'pix_online' : 'pix';
  if (/cartao/.test(p.formaPagamento || '')) return 'cartao_entrega';
  return p.formaPagamento === 'dinheiro' ? 'dinheiro' : '';
}

function distanciaMetros(a, b) {
  const rad = (g) => (g * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

let ultimaPosicaoEm = 0;
let relogioPosicao = null;
function desenharIdadePosicao() {
  const el = document.getElementById('acomp-atualizado');
  if (!el) { clearInterval(relogioPosicao); relogioPosicao = null; return; }
  if (!ultimaPosicaoEm) { el.textContent = ''; return; }
  const s = Math.max(0, Math.round((Date.now() - ultimaPosicaoEm) / 1000));
  el.textContent = s < 60 ? `Posição atualizada há ${s} s` : `Posição atualizada há ${Math.round(s / 60)} min (o sinal do entregador pode estar fraco)`;
}

// ⏱ PREVISÃO DE CHEGADA: o app do motoboy calcula pelas ruas, na ordem das entregas; o servidor manda a hora (previsaoEm).
// Mostra uma faixa (o tempo das ruas é o mais cedo; trânsito, semáforo e portão somam). Some quando ele está chegando.
let desvioRelogio = 0;   // hora do servidor menos a hora deste celular
let previsaoAtual = null;
let relogioPrevisao = null;
function renderPrevisao(p) {
  const c = p.motoboyCoords || {};
  const em = c.previsaoEm && c.previsaoEm.toMillis ? c.previsaoEm.toMillis() : NaN;
  const perto = c.chegou || (p.destinoCoords && Number.isFinite(c.lat) && distanciaMetros(c, p.destinoCoords) <= 50);
  previsaoAtual = p.status === 'entrega' && !perto && Number.isFinite(em) ? { em, antes: Number(c.antes) || 0 } : null;
  if (previsaoAtual && !relogioPrevisao) relogioPrevisao = setInterval(desenharPrevisao, 30000);
  desenharPrevisao();
}
function textoPrevisao(previsao, agoraServidor, fuso = 'America/Sao_Paulo') {
  if (!previsao) return '';
  const falta = (previsao.em - agoraServidor) / 1000;
  if (falta <= 60) return '⏱️ <strong>Deve chegar nos próximos minutos.</strong><span>Fique de olho no portão e no telefone.</span>';
  const f = faixaPrevisao(falta);
  const hora = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: fuso });
  const ini = hora(agoraServidor + f.min * 60000), fim = hora(agoraServidor + f.max * 60000);
  const antes = previsao.antes >= 1 ? `, já contando ${previsao.antes === 1 ? 'a entrega' : `as ${previsao.antes} entregas`} antes da sua` : '';
  return `⏱️ <strong>Previsão de chegada: ${ini === fim ? `por volta de ${ini}` : `entre ${ini} e ${fim}`}</strong><span>Daqui a uns ${f.min} a ${f.max} min${antes}. É uma estimativa pelas ruas e pode mudar com o trânsito.</span>`;
}
function desenharPrevisao() {
  const el = document.getElementById('acomp-previsao');
  if (!el) { clearInterval(relogioPrevisao); relogioPrevisao = null; return; }
  el.classList.toggle('hidden', !previsaoAtual);
  if (previsaoAtual) el.innerHTML = textoPrevisao(previsaoAtual, Date.now() + desvioRelogio, (AppState.lojaDados && AppState.lojaDados.fusoHorario) || 'America/Sao_Paulo');
}

function renderMapa(p) {
  renderPrevisao(p);
  const card = document.getElementById('acomp-mapa-card');
  if (!card) return;
  const coords = p.motoboyCoords;
  const aviso = document.getElementById('acomp-chegando');
  // O entregador passou e ninguém atendeu: avisa o cliente (ele volta depois das outras entregas)
  const tent = document.getElementById('acomp-tentativa');
  if (tent) {
    const t = p.status === 'entrega' && p.tentativaAusente;
    tent.classList.toggle('hidden', !t);
    if (t) {
      const hora = t.em && t.em.toDate ? t.em.toDate().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
      tent.innerHTML = `📵 <strong>O entregador passou aí${hora ? ` às ${hora}` : ''} e não conseguiu falar com você.</strong><span>Ele foi fazer outra entrega e volta em seguida. Fique de olho no portão e no telefone; a loja pode te ligar.</span>`;
    }
  }
  // "Atualizado há X s": no celular, o GPS do entregador pode pausar quando ele abre o Google Maps/Waze
  ultimaPosicaoEm = p.gpsAtualizadoEm && p.gpsAtualizadoEm.toMillis ? p.gpsAtualizadoEm.toMillis() : ultimaPosicaoEm;
  if (!relogioPosicao) relogioPosicao = setInterval(desenharIdadePosicao, 5000);
  desenharIdadePosicao();
  // Entrega feita pela própria loja (sem app de motoboy): sem mapa ao vivo, mostra um aviso claro
  if (p.status === 'entrega' && p.entregaPropria && !(coords && Number.isFinite(coords.lat))) {
    const parada0 = document.getElementById('acomp-parada');
    if (parada0) { parada0.classList.remove('hidden'); parada0.innerHTML = '🛵 <strong>Seu pedido saiu com o entregador da própria loja.</strong><span>Não temos o mapa ao vivo nessa entrega, mas ele já está a caminho. Fique de olho no portão e no telefone.</span>'; }
    card.classList.add('hidden');
    return;
  }
  // Entregador fazendo outra entrega antes desta: não mostra onde ele está (privacidade do outro cliente)
  const parada = document.getElementById('acomp-parada');
  const emParada = p.status === 'entrega' && coords && !coords.chegou && Number(coords.antes) >= 1 && !Number.isFinite(coords.lat);
  if (parada) {
    parada.classList.toggle('hidden', !emParada);
    if (emParada) parada.innerHTML = `🛵 <strong>Seu pedido já saiu!</strong><span>O entregador está fazendo ${Number(coords.antes) === 1 ? '1 parada rápida' : `${Number(coords.antes)} paradas rápidas`} no caminho antes de seguir para você. O mapa ao vivo aparece quando ele estiver vindo direto.</span>`;
  }
  if (emParada) { card.classList.add('hidden'); if (aviso) aviso.classList.add('hidden'); return; }
  // Privacidade: a 50 m do destino o mapa ao vivo é encerrado
  const perto = coords && (coords.chegou || (p.destinoCoords && Number.isFinite(coords.lat) && distanciaMetros(coords, p.destinoCoords) <= 50));
  if (aviso) aviso.classList.toggle('hidden', !(p.status === 'entrega' && perto));
  if (p.status !== 'entrega' || !coords || perto || !Number.isFinite(coords.lat) || typeof L === 'undefined') {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');
  // Rota com várias entregas: mostra só quantas vêm antes (nunca os endereços dos outros clientes)
  const antes = Number(coords.antes) || 0;
  const avisoAntes = document.getElementById('acomp-antes');
  if (avisoAntes) {
    avisoAntes.classList.toggle('hidden', antes < 1);
    avisoAntes.textContent = antes === 1 ? 'O entregador fará 1 entrega antes da sua.' : `O entregador fará ${antes} entregas antes da sua.`;
  }
  if (!mapa) {
    mapa = criarMapaRastreamento('acomp-mapa', coords, 15);
    marcadorMoto = criarMarcadorMoto(mapa, coords);
    if (p.destinoCoords) {
      L.marker([p.destinoCoords.lat, p.destinoCoords.lng]).addTo(mapa).bindPopup('Seu endereço');
      mapa.fitBounds(L.latLngBounds([[coords.lat, coords.lng], [p.destinoCoords.lat, p.destinoCoords.lng]]).pad(0.3));
      linhaRota = criarLinhaRota(mapa); // linha azul do caminho que falta
      linhaRota.acompanhar(coords, p.destinoCoords, marcadorMoto, 300); // a moto já nasce em cima da linha
    }
  } else {
    // A moto anda pela linha azul até o ponto da rua mais perto do GPS (o GPS oscila uns metros)
    if (linhaRota && p.destinoCoords) linhaRota.acompanhar(coords, p.destinoCoords, marcadorMoto, 2500);
    else marcadorMoto.moverSuavemente(coords, 2000);
    mapa.panTo([coords.lat, coords.lng]);
  }
}


// ---- 🆘 Ajuda com o pedido: veio errado, faltou item, atrasou... ----
// O pedido de ajuda aparece na hora no painel da loja; o cliente também pode chamar a loja no WhatsApp.
const MOTIVOS_AJUDA = [
  ['errado', '🔄 Veio errado'], ['faltando', '➖ Faltou item'], ['atrasado', '⏰ Está atrasado'],
  ['qualidade', '👎 Problema na qualidade'], ['outro', '💬 Outro problema']
];
function linkWhatsLoja(p, motivoTexto = '', texto = '') {
  const n = String((AppState.lojaDados && AppState.lojaDados.whatsapp) || '').replace(/\D/g, '');
  if (n.length < 10) return '';
  const msg = `Olá! Preciso de ajuda com o pedido #${p.numeroPedido || ''}${motivoTexto ? ` (${motivoTexto})` : ''}.${texto ? `\n${texto}` : ''}`;
  return `https://wa.me/${n.startsWith('55') ? n : '55' + n}?text=${encodeURIComponent(msg)}`;
}
function renderAjuda(p) {
  const box = document.getElementById('acomp-ajuda');
  if (!box) return;
  if (p.status === 'aguardando_pagamento') { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  if (box.dataset.aberto === '1') return; // a pessoa está escrevendo: não apaga o que ela digitou
  const aj = p.ajudaCliente;
  const zap = linkWhatsLoja(p, aj && aj.motivoTexto, aj && aj.texto);
  if (aj && p.ajudaAberta) {
    box.innerHTML = `<strong>🆘 A loja recebeu seu pedido de ajuda</strong>
      <p class="gc-dica">${esc(aj.motivoTexto || '')}${aj.texto ? `: “${esc(aj.texto)}”` : ''}. Eles vão falar com você no seu WhatsApp.</p>
      ${zap ? `<a class="btn-outline-sm btn-whats" href="${esc(zap)}" target="_blank" rel="noopener">💬 Falar com a loja agora no WhatsApp</a>` : ''}`;
    return;
  }
  if (aj && !p.ajudaAberta) {
    box.innerHTML = `<strong>✅ A loja marcou seu pedido de ajuda como resolvido.</strong>
      <p class="gc-dica">Ainda precisa de algo?</p>
      <button type="button" class="btn-outline-sm" data-abrir-ajuda>🆘 Pedir ajuda de novo</button>
      ${zap ? `<a class="btn-outline-sm btn-whats" style="margin-top:6px;" href="${esc(zap)}" target="_blank" rel="noopener">💬 Falar com a loja no WhatsApp</a>` : ''}`;
    box.querySelector('[data-abrir-ajuda]').onclick = () => abrirFormAjuda(p, box);
    return;
  }
  box.innerHTML = `<button type="button" class="acomp-ajuda-abrir ac2-aj" data-abrir-ajuda><span class="ac2-aj-ic" aria-hidden="true">🆘</span><span class="ac2-aj-t"><b>Algo errado com o pedido?</b><span>Peça ajuda à loja</span></span><span class="ac2-aj-s" aria-hidden="true">›</span></button>`;
  box.querySelector('[data-abrir-ajuda]').onclick = () => abrirFormAjuda(p, box);
}
function abrirFormAjuda(p, box) {
  box.dataset.aberto = '1';
  const ativos = MOTIVOS_AJUDA.filter(([m]) => m !== 'atrasado' || !['concluido', 'cancelado'].includes(p.status));
  box.innerHTML = `
    <strong>🆘 O que aconteceu com o pedido #${esc(p.numeroPedido || '')}?</strong>
    <div class="acomp-ajuda-motivos">${ativos.map(([m, t]) => `<label><input type="radio" name="ajuda-motivo" value="${m}"> ${t}</label>`).join('')}</div>
    <textarea id="ajuda-texto" maxlength="300" rows="3" placeholder="Conte o que aconteceu (ex.: veio coca normal em vez de zero)"></textarea>
    <div class="acomp-ajuda-botoes">
      <button type="button" class="btn-primary" data-enviar-ajuda>📨 Enviar para a loja</button>
      <button type="button" class="btn-outline-sm" data-cancelar-ajuda>Cancelar</button>
    </div>`;
  box.querySelector('[data-cancelar-ajuda]').onclick = () => { delete box.dataset.aberto; renderAjuda(p); };
  box.querySelector('[data-enviar-ajuda]').onclick = async (e) => {
    const motivo = box.querySelector('input[name="ajuda-motivo"]:checked')?.value;
    if (!motivo) { showToast('Escolha o que aconteceu.'); return; }
    const texto = box.querySelector('#ajuda-texto').value.trim();
    e.target.disabled = true; e.target.textContent = '⏳ Enviando...';
    try {
      const r = await fetch('/api/ajuda', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: AppState.slug, pedidoId: p.id, motivo, texto }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.erro || 'Não foi possível avisar a loja agora.');
      delete box.dataset.aberto;
      const motivoTexto = (MOTIVOS_AJUDA.find(([m]) => m === motivo) || [])[1] || '';
      const zap = linkWhatsLoja(p, motivoTexto.replace(/^\S+\s/, ''), texto);
      box.innerHTML = `<strong>✅ Pronto! A loja já recebeu seu pedido de ajuda.</strong>
        <p class="gc-dica">Eles vão falar com você no seu WhatsApp. Se for urgente, chame agora:</p>
        ${zap ? `<a class="btn-primary btn-whats" href="${esc(zap)}" target="_blank" rel="noopener">💬 Falar com a loja no WhatsApp</a>` : ''}`;
    } catch (err) {
      showToast(err.message, 6000);
      e.target.disabled = false; e.target.textContent = '📨 Enviar para a loja';
    }
  };
}
