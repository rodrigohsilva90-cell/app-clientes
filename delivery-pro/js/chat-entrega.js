// Chat da entrega (entregador ↔ cliente), em tempo real, só enquanto o pedido está "em rota".
// Mensagens em lojas/{lojaId}/pedidos/{pedidoId}/chat_entrega. Ninguém vê o telefone de ninguém.
// Depois de entregue, o chat fecha: dá para ler, mas não para enviar.
import { auth, db, esc, showToast } from './config.js';
import { AppState } from './router.js';
import { collection, query, orderBy, onSnapshot, addDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const RAPIDAS = {
  motoboy: ['🚪 Cheguei no portão', '📍 Estou na frente do endereço', '🔔 Pode descer, por favor', '🛵 Estou a caminho', '❓ Não acho o endereço, pode me orientar?', '🔢 Estou aqui na frente, mas não achei o número/complemento. Pode me confirmar?', '🏢 Deixei seu pedido na portaria, como combinado.'],
  cliente: ['🏃 Já estou descendo', '🏢 Pode deixar na portaria', '🔔 Toque o interfone, por favor', '⏳ Aguarde 2 minutos, por favor', '📍 Vou te esperar no portão']
};
const MAX = 300;

// Total de mensagens não lidas de todos os chats abertos neste aparelho: vira a bolinha vermelha
// da aba (evento dp:chat-nao-lidas) e o número no ícone do app instalado (como no WhatsApp).
const naoLidasPorPedido = new Map();
function avisarTotalNaoLidas() {
  const total = [...naoLidasPorPedido.values()].reduce((a, n) => a + n, 0);
  document.dispatchEvent(new CustomEvent('dp:chat-nao-lidas', { detail: { total } }));
  try {
    if (total && navigator.setAppBadge) navigator.setAppBadge(total).catch(() => {});
    else if (!total && navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  } catch (_) {}
}
export const totalNaoLidas = () => [...naoLidasPorPedido.values()].reduce((a, n) => a + n, 0);

const tempoDe = (m) => (m.criadoEm?.toMillis ? m.criadoEm.toMillis() : Date.now());
const horaDe = (m) => new Date(tempoDe(m)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

// Telefone mascarado para o entregador: (11) *****-4821
export function mascararTelefone(tel) {
  const d = String(tel || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (d.length < 10) return '';
  return `(${d.slice(0, 2)}) *****-${d.slice(-4)}`;
}
export const primeiroNome = (nome) => String(nome || '').trim().split(/\s+/)[0] || 'Cliente';

/**
 * Cria (ou reaproveita) o chat de um pedido.
 * lado: 'motoboy' | 'cliente'. outro: como chamar a outra pessoa ("Cliente Ana", "Entregador").
 * Contador de não lidas: qualquer elemento [data-chat-badge="<pedidoId>"] na página.
 */
export function criarChatEntrega({ lojaId, pedidoId, lado, outro }) {
  const chaveLido = `chat_lido_${pedidoId}_${lado}`;
  let lido = 0;
  try { lido = Number(localStorage.getItem(chaveLido)) || 0; } catch (_) {}
  let msgs = [];
  let aberto = true; // pedido em rota (pode enviar)
  let painel = null;
  let primeira = true;
  let enviando = false;
  let inline = false; // caixa embutida na página (cliente) em vez da janela por cima
  let somCtx = null;

  const marcarLido = () => {
    const ultimo = msgs.length ? tempoDe(msgs[msgs.length - 1]) : 0;
    if (ultimo > lido) { lido = ultimo; try { localStorage.setItem(chaveLido, String(lido)); } catch (_) {} }
  };
  const naoLidas = () => msgs.filter(m => m.de !== lado && tempoDe(m) > lido).length;

  const atualizarBadges = () => {
    const n = painel ? 0 : naoLidas();
    if ((naoLidasPorPedido.get(pedidoId) || 0) !== n) { naoLidasPorPedido.set(pedidoId, n); avisarTotalNaoLidas(); }
    document.querySelectorAll(`[data-chat-badge="${CSS.escape(pedidoId)}"]`).forEach(b => {
      b.textContent = n > 9 ? '9+' : String(n);
      b.classList.toggle('hidden', !n);
    });
  };

  const desenharMensagens = () => {
    if (!painel) return;
    const lista = painel.querySelector('.ce-lista');
    lista.innerHTML = msgs.length
      ? msgs.map(m => `<div class="ce-msg ${m.de === lado ? 'ce-minha' : 'ce-dele'}"><span>${esc(m.texto)}</span><small>${horaDe(m)}</small></div>`).join('')
      : `<p class="ce-vazio">Nenhuma mensagem ainda. Use um botão pronto abaixo ou escreva.</p>`;
    lista.scrollTop = lista.scrollHeight;
    const rodape = painel.querySelector('.ce-rodape');
    rodape.classList.toggle('hidden', !aberto);
    painel.querySelector('.ce-fechado').classList.toggle('hidden', aberto);
  };

  const parar = onSnapshot(
    query(collection(db, 'lojas', lojaId, 'pedidos', pedidoId, 'chat_entrega'), orderBy('criadoEm', 'asc')),
    (snap) => {
      const antes = msgs.length;
      msgs = snap.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }));
      const novasDele = msgs.slice(antes).filter(m => m.de !== lado);
      if (!primeira && novasDele.length && !painel) {
        showToast(`💬 ${outro}: ${novasDele[novasDele.length - 1].texto}`);
        try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch (_) {}
      } else if (!primeira && novasDele.length && inline) {
        alertaDiscreto();
      }
      primeira = false;
      if (painel) marcarLido();
      desenharMensagens();
      atualizarBadges();
    },
    (err) => console.error('chat', err)
  );

  const enviar = async (texto) => {
    texto = String(texto || '').trim().slice(0, MAX);
    if (!texto || enviando) return false;
    if (!aberto) { showToast('O chat foi encerrado: o pedido já foi entregue.'); return false; }
    enviando = true;
    try {
      if (lado === 'cliente') {
        // Cliente não tem login: a mensagem passa pelo servidor, que limita a quantidade (proteção contra robôs)
        const r = await fetch('/api/chat-cliente', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: AppState.slug, pedidoId, texto }) });
        if (!r.ok) { const d = await r.json().catch(() => ({})); const e = new Error(d.erro || 'Não foi possível enviar.'); e.mensagem = d.erro; throw e; }
      } else {
        // Motoboy: passa pelo servidor, que grava e manda a notificação ao celular do cliente
        let gravou = false;
        try {
          const u = auth.currentUser;
          const r = await fetch('/api/chat-motoboy', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId, pedidoId, texto }) });
          if (r.ok) gravou = true;
          else if (r.status !== 404 && r.status !== 405 && r.status < 500) { const d = await r.json().catch(() => ({})); const e = new Error(d.erro || 'Não foi possível enviar.'); e.mensagem = d.erro; throw e; }
        } catch (e) { if (e && e.mensagem) throw e; }
        // Sem servidor (fora do ar/sem sinal): grava direto, como antes (sai sem a notificação)
        if (!gravou) await addDoc(collection(db, 'lojas', lojaId, 'pedidos', pedidoId, 'chat_entrega'), { de: lado, texto, criadoEm: serverTimestamp() });
      }
      const campo = painel && painel.querySelector('.ce-campo');
      if (campo) campo.value = '';
      return true;
    } catch (err) {
      console.error(err);
      showToast(err && err.mensagem ? err.mensagem : err && err.code === 'permission-denied' ? 'O chat está fechado para este pedido.' : 'Não foi possível enviar. Confira a internet.');
      return false;
    } finally {
      enviando = false;
    }
  };

  // Aviso discreto na caixa embutida: um "plim" baixinho, uma vibração curta e a caixa brilha
  const alertaDiscreto = () => {
    try {
      if (somCtx && somCtx.state === 'running') {
        const o = somCtx.createOscillator(); const g = somCtx.createGain();
        o.type = 'sine'; o.frequency.setValueAtTime(988, somCtx.currentTime); o.frequency.setValueAtTime(1319, somCtx.currentTime + 0.09);
        g.gain.setValueAtTime(0.0001, somCtx.currentTime); g.gain.exponentialRampToValueAtTime(0.12, somCtx.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, somCtx.currentTime + 0.35);
        o.connect(g); g.connect(somCtx.destination); o.start(); o.stop(somCtx.currentTime + 0.36);
      }
    } catch (_) {}
    try { navigator.vibrate && navigator.vibrate(80); } catch (_) {}
    if (painel) { painel.classList.remove('ce-nova'); void painel.offsetWidth; painel.classList.add('ce-nova'); }
    if (document.hidden) showToast(`💬 Nova mensagem do ${outro.toLowerCase()}`);
  };

  const fecharPainel = () => {
    if (!painel || inline) return;
    painel.remove();
    painel = null;
    document.body.classList.remove('ce-aberto');
    atualizarBadges();
  };

  const miolo = () => `
        <div class="ce-lista" aria-live="polite"></div>
        <div class="ce-fechado hidden">🔒 Chat encerrado: o pedido foi entregue.</div>
        <div class="ce-rodape">
          <div class="ce-rapidas">${RAPIDAS[lado].map(t => `<button type="button" data-rapida="${esc(t)}">${esc(t)}</button>`).join('')}</div>
          <form class="ce-form">
            <input class="ce-campo" maxlength="${MAX}" placeholder="Escreva uma mensagem..." aria-label="Mensagem" autocomplete="off" />
            <button type="submit" class="ce-enviar" aria-label="Enviar">➤</button>
          </form>
        </div>`;
  const ligarControles = () => {
    painel.querySelectorAll('[data-rapida]').forEach(b => b.onclick = () => enviar(b.dataset.rapida));
    painel.querySelector('.ce-form').onsubmit = (e) => { e.preventDefault(); enviar(painel.querySelector('.ce-campo').value); };
    marcarLido();
    desenharMensagens();
    atualizarBadges();
  };

  const abrir = () => {
    if (painel) return;
    painel = document.createElement('div');
    painel.className = 'ce-fundo';
    painel.innerHTML = `
      <div class="ce-painel" role="dialog" aria-modal="true" aria-label="Chat da entrega">
        <div class="ce-topo">
          <div><strong>💬 ${esc(outro)}</strong><small>Sem trocar telefone · fecha quando o pedido for entregue</small></div>
          <button type="button" class="ce-x" aria-label="Fechar chat">✕</button>
        </div>${miolo()}
      </div>`;
    document.body.appendChild(painel);
    document.body.classList.add('ce-aberto');
    painel.addEventListener('click', (e) => { if (e.target === painel) fecharPainel(); });
    painel.querySelector('.ce-x').onclick = fecharPainel;
    ligarControles();
  };

  // Caixa de chat dentro da própria página (usada na tela de acompanhar do cliente)
  const montarEm = (el) => {
    if (!el || painel) return;
    inline = true;
    el.innerHTML = `<div class="ce-inline" role="region" aria-label="Chat com o ${esc(outro.toLowerCase())}">${miolo()}</div>`;
    painel = el.firstElementChild;
    // O navegador só deixa tocar som depois de um toque na página: prepara no primeiro toque
    const prepararSom = () => {
      try { somCtx = somCtx || new (window.AudioContext || window.webkitAudioContext)(); if (somCtx.state === 'suspended') somCtx.resume(); } catch (_) {}
    };
    document.addEventListener('pointerdown', prepararSom, { once: true, capture: true });
    ligarControles();
  };

  return {
    pedidoId,
    abrir,
    montarEm,
    atualizarBadges,
    // Mensagem pronta de 1 toque (botões no card da entrega), sem abrir o chat. Devolve true se enviou.
    enviarTexto: (t) => enviar(t),
    // Pedido saiu de "em rota" (entregue, cancelado...): fecha o envio
    definirAberto(v) { aberto = !!v; desenharMensagens(); },
    encerrar() { try { parar(); } catch (_) {} if (naoLidasPorPedido.delete(pedidoId)) avisarTotalNaoLidas(); if (inline) { painel = null; inline = false; } else fecharPainel(); }
  };
}
