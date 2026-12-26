// 🔔 Avisos no celular do dono (v234): pedido novo, encomendas do dia e dia de pagar a equipe.
// Para quem não fica com o painel aberto (ex.: quem faz salgado por encomenda e só olha o celular).
// O aparelho fica guardado em avisosDono/{loja} pelo servidor (/api/equipe ações avisoDono*).
import { showToast } from './config.js';
import { AppState } from './router.js';

const suporta = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const ehIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const instalado = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const chaveLocal = () => `dp_aviso_pagar_${AppState.lojaId}`;
const api = async (corpo) => (await import('./pagamento-combinado.js')).apiEquipe(corpo);

async function inscricaoAtual() {
  if (!suporta() || Notification.permission !== 'granted') return null;
  try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch (_) { return null; }
}

// { suporta, iosSemInstalar, negado, ligado (este aparelho), pedidos (aviso de pedido ligado na loja), aparelhos }
export async function estadoAvisos() {
  if (ehIOS() && !instalado()) return { suporta: false, iosSemInstalar: true };
  if (!suporta()) return { suporta: false };
  if (Notification.permission === 'denied') return { suporta: true, negado: true };
  const ins = await inscricaoAtual();
  if (!ins) return { suporta: true, ligado: false, pedidos: true };
  try {
    const r = await api({ acao: 'avisoDonoStatus', inscricao: ins.toJSON() });
    return { suporta: true, ligado: Boolean(r.ativo), pedidos: r.pedidos !== false, aparelhos: r.aparelhos || 0 };
  } catch (_) { return { suporta: true, ligado: false, pedidos: true }; }
}

export async function ligarAvisos() {
  if (ehIOS() && !instalado()) throw new Error('No iPhone: toque em Compartilhar → "Adicionar à Tela de Início", abra o painel pelo ícone e ligue o aviso de lá.');
  if (!suporta()) throw new Error('Este navegador não recebe avisos. No celular, use o Chrome (Android) ou o app instalado (iPhone).');
  const { configPublica } = await import('./push-cliente.js');
  const cfg = await configPublica();
  if (!cfg.push) throw new Error('Avisos indisponíveis agora.');
  if (await Notification.requestPermission() !== 'granted') throw new Error('Você não permitiu as notificações. Libere nas configurações do navegador.');
  const reg = await navigator.serviceWorker.ready;
  const b64 = cfg.push.replace(/-/g, '+').replace(/_/g, '/');
  const chave = Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), c => c.charCodeAt(0));
  const ins = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave });
  await api({ acao: 'avisoDonoInscrever', inscricao: ins.toJSON() });
  try { localStorage.setItem(chaveLocal(), '1'); } catch (_) {}
  return true;
}

// Etiqueta no topo do painel do dono: some quando o aviso já está ligado neste aparelho
export async function montarChipAviso(el) {
  if (!el) return;
  const e = await estadoAvisos();
  if (e.ligado || (!e.suporta && !e.iosSemInstalar)) { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = '📵 Aviso de pedido no celular: desligado · toque para ligar';
  el.onclick = () => abrirAvisosCelular(() => montarChipAviso(el));
}

// Janela "🔔 Avisos no celular"
export function abrirAvisosCelular(depois = () => {}) {
  const ov = document.createElement('div');
  ov.className = 'gc-overlay dp-tela-cheia dp-forma';
  ov.innerHTML = `
    <div class="card gc-form cfg-janela av-janela" role="dialog" aria-modal="true" aria-labelledby="av-tit" style="max-width:460px;">
      <div style="padding:16px 18px; overflow-y:auto;">
        <h3 id="av-tit" style="margin:0 0 4px;">🔔 Avisos no celular</h3>
        <p class="cfg-ajuda" style="margin:0 0 10px;">Para saber que chegou pedido <b>mesmo com o painel fechado</b> e o celular no bolso.</p>
        <ul class="av-lista">
          <li>🛎️ <b>Pedido novo</b> do site, na hora (com o valor e o que pediu)</li>
          <li>📅 <b>Encomenda nova</b> com o dia e a hora, e um resumo das encomendas do dia às 9h</li>
          <li>💰 <b>Dia de pagar a equipe</b></li>
        </ul>
        <div data-corpo><p class="gc-dica">Conferindo este aparelho…</p></div>
        <div style="display:flex; justify-content:flex-end; margin-top:12px;"><button type="button" class="btn-outline" data-fechar>Fechar</button></div>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const fechar = () => { ov.remove(); depois(); };
  ov.querySelector('[data-fechar]').onclick = fechar;
  ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
  const corpo = ov.querySelector('[data-corpo]');
  async function desenhar() {
    const e = await estadoAvisos();
    if (e.iosSemInstalar) {
      corpo.innerHTML = `<div class="av-caixa av-alerta"><b>📱 No iPhone, falta um passo:</b><ol><li>Abra este painel no <b>Safari</b>.</li><li>Toque em <b>Compartilhar</b> (quadrado com seta) → <b>Adicionar à Tela de Início</b>.</li><li>Abra o painel pelo <b>ícone</b> que apareceu e volte aqui para ligar.</li></ol></div>`;
      return;
    }
    if (!e.suporta) { corpo.innerHTML = '<div class="av-caixa av-alerta">Este navegador não recebe avisos. No celular Android use o <b>Chrome</b>.</div>'; return; }
    if (e.negado) { corpo.innerHTML = '<div class="av-caixa av-alerta">🚫 As notificações estão <b>bloqueadas</b> para este site. Toque no cadeado ao lado do endereço → Permissões → Notificações → <b>Permitir</b>. Depois abra esta janela de novo.</div>'; return; }
    if (!e.ligado) {
      corpo.innerHTML = `<div class="av-caixa"><b>Este aparelho ainda não recebe avisos.</b></div>
        <button type="button" class="btn-primary" data-ligar style="width:100%; margin-top:8px;">🔔 Ligar avisos neste aparelho</button>
        <p class="gc-dica">Ligue em cada celular que deve tocar (até 5). O navegador vai perguntar: toque em <b>Permitir</b>.</p>`;
      corpo.querySelector('[data-ligar]').onclick = async (ev) => {
        const b = ev.currentTarget; b.disabled = true; b.textContent = 'Ligando…';
        try { await ligarAvisos(); showToast('🔔 Pronto! Este aparelho vai receber os avisos.', 6000); desenhar(); }
        catch (err) { showToast(err.message || 'Não foi possível ligar.', 8000); b.disabled = false; b.textContent = '🔔 Ligar avisos neste aparelho'; }
      };
      return;
    }
    corpo.innerHTML = `<div class="av-caixa av-ok">✅ <b>Este aparelho recebe os avisos.</b>${e.aparelhos > 1 ? ` (${e.aparelhos} aparelhos ligados)` : ''}</div>
      <label class="av-chave"><input type="checkbox" data-pedidos ${e.pedidos ? 'checked' : ''}/> 🛎️ Avisar pedido novo e encomendas</label>
      <button type="button" class="btn-outline" data-teste style="width:100%; margin-top:8px;">📨 Mandar um aviso de teste</button>
      <p class="gc-dica">Não chegou o teste? Confira se o celular não está no modo "Não perturbe" e se a economia de bateria não fecha o navegador.</p>`;
    corpo.querySelector('[data-pedidos]').onchange = async (ev) => {
      const ativo = ev.currentTarget.checked;
      try { await api({ acao: 'avisoDonoPedidos', ativo }); showToast(ativo ? '🛎️ Aviso de pedido ligado.' : 'Aviso de pedido desligado (o de pagamento continua).'); }
      catch (err) { ev.currentTarget.checked = !ativo; showToast(err.message || 'Não foi possível mudar agora.'); }
    };
    corpo.querySelector('[data-teste]').onclick = async (ev) => {
      const b = ev.currentTarget; b.disabled = true;
      try { const r = await api({ acao: 'avisoDonoTeste' }); showToast(r.enviados ? `📨 Aviso enviado para ${r.enviados} aparelho${r.enviados > 1 ? 's' : ''}. Olhe a tela do celular.` : 'Não deu para enviar. Ligue o aviso de novo neste aparelho.', 6000); }
      catch (err) { showToast(err.message || 'Não foi possível enviar agora.'); }
      b.disabled = false;
    };
  }
  desenhar();
}
