// 📈 Pixel do Meta e Google Analytics na vitrine.
// Só liga quando o DONO colocou o código no painel (⚙ Pixel e Analytics) E o CLIENTE tocou em "Aceitar".
// Sem aceite: nenhum script de fora é carregado e nada é enviado.
// Nunca manda nome, WhatsApp, endereço ou CPF: só o evento, o valor e os itens.
import { esc } from './config.js';

const RE_PIXEL = /^\d{10,20}$/;
const RE_GA4 = /^G-[A-Z0-9]{4,12}$/;
let cfg = { metaPixelId: '', ga4Id: '' };
let ligado = false;

const chave = (lojaId) => `dp_rastreio_${lojaId}`;
function escolhaSalva(lojaId) { try { return localStorage.getItem(chave(lojaId)); } catch (_) { return null; } }
function salvarEscolha(lojaId, v) { try { localStorage.setItem(chave(lojaId), v); } catch (_) {} }

function carregar(src) {
  const s = document.createElement('script');
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

function ligar() {
  if (ligado) return;
  ligado = true;
  if (cfg.metaPixelId) {
    /* eslint-disable */
    const f = window;
    if (!f.fbq) {
      const n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
      if (!f._fbq) f._fbq = n;
      n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
      carregar('https://connect.facebook.net/en_US/fbevents.js');
    }
    /* eslint-enable */
    window.fbq('init', cfg.metaPixelId);
    window.fbq('track', 'PageView');
  }
  if (cfg.ga4Id) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', cfg.ga4Id, { anonymize_ip: true });
    carregar(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(cfg.ga4Id)}`);
  }
}

// Chamado pela vitrine com o que veio de /api/loja-extra
export function iniciarRastreio(lojaId, slug, rastreio) {
  cfg = {
    metaPixelId: rastreio && RE_PIXEL.test(rastreio.metaPixelId || '') ? rastreio.metaPixelId : '',
    ga4Id: rastreio && RE_GA4.test(rastreio.ga4Id || '') ? rastreio.ga4Id : ''
  };
  if (!cfg.metaPixelId && !cfg.ga4Id) return;
  const escolha = escolhaSalva(lojaId);
  if (escolha === 'sim') { ligar(); return; }
  if (escolha === 'nao') return;
  if (document.getElementById('vt-consentimento')) return;
  const barra = document.createElement('div');
  barra.id = 'vt-consentimento';
  barra.className = 'vt-consentimento';
  barra.setAttribute('role', 'dialog');
  barra.setAttribute('aria-label', 'Cookies de medição');
  barra.innerHTML = `
    <p>🍪 Esta loja usa cookies de medição${cfg.metaPixelId && cfg.ga4Id ? ' (Meta e Google)' : cfg.metaPixelId ? ' (Meta)' : ' (Google)'} para saber quais anúncios trazem clientes. Não enviamos seu nome, telefone nem endereço. <a href="/privacidade?loja=${esc(slug || '')}" target="_blank" rel="noopener">Saiba mais</a></p>
    <div class="vt-consentimento-botoes">
      <button type="button" class="btn-outline-sm" data-rastreio="nao">Recusar</button>
      <button type="button" class="btn-primary" data-rastreio="sim">Aceitar</button>
    </div>`;
  document.body.appendChild(barra);
  barra.querySelectorAll('[data-rastreio]').forEach(b => {
    b.onclick = () => {
      const v = b.dataset.rastreio;
      salvarEscolha(lojaId, v);
      barra.remove();
      if (v === 'sim') ligar();
    };
  });
}

// Eventos. valorCentavos vira reais; itens = [{ id, nome, quantidade, unitarioCentavos }]
const MAPA_GA = { ViewContent: 'view_item', AddToCart: 'add_to_cart', InitiateCheckout: 'begin_checkout', Purchase: 'purchase' };
export function rastrear(evento, { valorCentavos = 0, itens = [], pedidoId = '' } = {}) {
  if (!ligado) return;
  const value = Math.round(Number(valorCentavos) || 0) / 100;
  try {
    if (cfg.metaPixelId && window.fbq) {
      window.fbq('track', evento, {
        value, currency: 'BRL',
        content_type: 'product',
        content_ids: itens.map(i => String(i.id || '')).filter(Boolean),
        num_items: itens.reduce((a, i) => a + (Number(i.quantidade) || 1), 0)
      }, pedidoId ? { eventID: String(pedidoId) } : undefined);
    }
    if (cfg.ga4Id && window.gtag && MAPA_GA[evento]) {
      window.gtag('event', MAPA_GA[evento], {
        currency: 'BRL', value,
        ...(pedidoId ? { transaction_id: String(pedidoId) } : {}),
        items: itens.map(i => ({ item_id: String(i.id || ''), item_name: String(i.nome || '').slice(0, 100), quantity: Number(i.quantidade) || 1, price: Math.round(Number(i.unitarioCentavos) || 0) / 100 }))
      });
    }
  } catch (err) { console.warn('rastreio', err); }
}

export const rastreioLigado = () => ligado;
