// 🆘 Suporte remoto (só ver)
// 1) O dono toca em "Suporte" e vê um código de 6 números que muda a cada 60 segundos.
// 2) Ele passa o código ao suporte; o suporte digita no Painel Master e, se acertar, a sessão começa.
// 3) Durante a sessão o dono vê se o suporte está online e qual parte do painel ele está olhando, e pode cortar quando quiser.
// O suporte só VÊ (pedidos com o primeiro nome do cliente, cardápio, caixa, equipe e configurações); não muda nada.
import { auth, esc, showToast } from './config.js';
import { AppState } from './router.js';

async function api(corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo na sua conta.');
  const r = await fetch('/api/suporte', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível agora. Tente de novo.');
  return d;
}

const hora = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dataHora = (ms) => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// Lembrete no aparelho: há sessão (ou código) em andamento → o painel mostra a faixa "Suporte online"
const chave = () => `dp_suporte_${AppState.lojaId}`;
const lembrar = (ateMs) => { try { if (ateMs > Date.now()) localStorage.setItem(chave(), String(ateMs)); else localStorage.removeItem(chave()); } catch (_) {} };
const lembrado = () => { try { return Number(localStorage.getItem(chave())) || 0; } catch (_) { return 0; } };

function textoOnline(d) {
  if (d.online) return `🟢 <strong>Suporte online agora</strong>${d.aba ? ` · olhando: <strong>${esc(d.aba)}</strong>` : ''}`;
  return `⚪ <strong>Suporte conectado, mas não está olhando agora</strong>${d.vistoMs ? ` <small>(visto às ${hora(d.vistoMs)})</small>` : ''}`;
}

export async function abrirSuporteRemoto() {
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `
    <div class="card gc-form sr-card" role="dialog" aria-modal="true">
      <div style="display:flex; justify-content:space-between; align-items:center;"><h3>🆘 Suporte remoto</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button></div>
      <div data-corpo><p class="gc-dica">Carregando...</p></div>
    </div>`;
  document.body.appendChild(ov);
  const corpo = ov.querySelector('[data-corpo]');
  let timers = [];
  const parar = () => { timers.forEach(t => clearInterval(t)); timers = []; };
  const fechar = () => { parar(); ov.remove(); atualizarFaixa(); };
  ov.querySelector('[data-fechar]').onclick = fechar;
  let minutos = 60, renovacoes = 0;

  // ---- Sem sessão: mostra o código que muda a cada 60 s ----
  const telaCodigo = async (d0) => {
    parar();
    corpo.innerHTML = `
      <p class="gc-dica">Passe este número para o suporte (pelo telefone ou WhatsApp). Quando ele digitar, o suporte passa a <strong>ver</strong> o seu painel para te ajudar, <strong>sem mudar nada</strong>.</p>
      <div class="sr-codigo" data-codigo aria-live="polite">······</div>
      <div class="sr-barra"><i data-barra></i></div>
      <p class="sr-muda" data-muda>Gerando código...</p>
      <p style="margin:10px 0 6px;"><b>Quanto tempo o suporte pode ficar?</b></p>
      <div class="sr-tempos">${[[30, '30 min'], [60, '1 hora'], [120, '2 horas']].map(([m, t]) => `<button type="button" class="${m === minutos ? 'btn-primary' : 'btn-outline-sm'}" data-min="${m}">${t}</button>`).join('')}</div>
      <ul class="sr-lista">
        <li>👀 O suporte vê: pedidos das últimas 48 horas (só o primeiro nome do cliente), cardápio, caixa, equipe e configurações.</li>
        <li>🔒 Não vê: telefones e endereços dos clientes, senhas, chave Pix, e-mails.</li>
        <li>🟢 Você vê quando ele está online e o que está olhando, e pode cortar a qualquer momento.</li>
        <li>📜 Fica registrado na auditoria da loja.</li>
      </ul>
      ${visitas(d0)}`;
    let cod = null;
    const novoCodigo = async () => {
      if (renovacoes >= 15) { // ~15 minutos aberto sem ninguém digitar: para de gerar
        corpo.querySelector('[data-codigo]').textContent = '— — —';
        corpo.querySelector('[data-muda]').innerHTML = '<button class="btn-outline-sm" type="button" data-de-novo>🔄 Gerar um código novo</button>';
        corpo.querySelector('[data-de-novo]').onclick = () => { renovacoes = 0; telaCodigo(d0); };
        parar();
        return;
      }
      renovacoes++;
      try {
        cod = await api({ acao: 'codigo', minutos });
        lembrar(Date.now() + 10 * 60000);
        corpo.querySelector('[data-codigo]').textContent = `${cod.codigo.slice(0, 3)} ${cod.codigo.slice(3)}`;
      } catch (err) { corpo.querySelector('[data-muda]').textContent = err.message; }
    };
    corpo.querySelectorAll('[data-min]').forEach(b => { b.onclick = () => { minutos = Number(b.dataset.min); corpo.querySelectorAll('[data-min]').forEach(x => { x.className = x === b ? 'btn-primary' : 'btn-outline-sm'; }); novoCodigo(); }; });
    await novoCodigo();
    // Contagem regressiva do código
    timers.push(setInterval(() => {
      if (!ov.isConnected) return parar();
      if (!cod) return;
      const s = Math.max(0, Math.ceil((cod.codigoAteMs - Date.now()) / 1000));
      const barra = corpo.querySelector('[data-barra]'); if (barra) barra.style.width = `${(s / 60) * 100}%`;
      const muda = corpo.querySelector('[data-muda]'); if (muda && s) muda.textContent = `O número muda em ${s} s`;
      if (!s) { cod = null; novoCodigo(); }
    }, 500));
    // O suporte digitou? (confere a cada 3 s)
    timers.push(setInterval(async () => {
      if (!ov.isConnected) return parar();
      try { const d = await api({ acao: 'status' }); if (d.ativo) { showToast('🟢 O suporte entrou. Você vê aqui o que ele está olhando.', 5000); telaSessao(d); } } catch (_) {}
    }, 3000));
  };

  // ---- Sessão aberta: suporte online e o que está olhando ----
  const telaSessao = (d) => {
    parar();
    lembrar(d.ateMs);
    const desenhar = (x) => {
      corpo.innerHTML = `
        <div class="sr-status ${x.online ? 'ligado' : ''}">${textoOnline(x)}</div>
        <p class="gc-dica">Sessão de suporte até <strong>${hora(x.ateMs)}</strong> <span data-falta></span>. O suporte só <strong>vê</strong>: não consegue mudar nada.</p>
        <button class="btn-primary sr-cortar" type="button" data-cortar>⛔ Encerrar o suporte agora</button>
        <button class="btn-outline-sm" type="button" data-mais style="width:100%; margin-top:8px;">+ Mais 30 minutos</button>
        ${visitas(x)}`;
      corpo.querySelector('[data-cortar]').onclick = async (e) => {
        e.target.disabled = true;
        try { const r = await api({ acao: 'cortar' }); lembrar(0); showToast('⛔ Suporte encerrado.', 4000); renovacoes = 0; telaCodigoOuFim(r); }
        catch (err) { e.target.disabled = false; showToast(err.message, 5000); }
      };
      corpo.querySelector('[data-mais]').onclick = async (e) => {
        e.target.disabled = true;
        try { const r = await api({ acao: 'mais' }); showToast('🟢 Tempo aumentado.'); d = r; desenhar(r); }
        catch (err) { e.target.disabled = false; showToast(err.message, 5000); }
      };
    };
    desenhar(d);
    timers.push(setInterval(() => {
      const f = corpo.querySelector('[data-falta]'); if (!f) return;
      const s = Math.max(0, Math.round((d.ateMs - Date.now()) / 1000));
      f.textContent = `(faltam ${Math.floor(s / 60)} min)`;
    }, 1000));
    timers.push(setInterval(async () => {
      if (!ov.isConnected) return parar();
      try {
        const x = await api({ acao: 'status' });
        if (!x.ativo) { lembrar(0); showToast('A sessão de suporte terminou.', 4000); return telaCodigoOuFim(x); }
        d = x; desenhar(x);
      } catch (_) {}
    }, 5000));
  };

  // Depois de encerrar: tela final com opção de gerar outro código
  const telaCodigoOuFim = (x) => {
    parar();
    corpo.innerHTML = `
      <div class="sr-status">⚪ <strong>Suporte desligado</strong></div>
      <p class="gc-dica">Precisa de ajuda de novo? Gere um código e passe para o suporte.</p>
      <button class="btn-primary" type="button" data-gerar>🆘 Gerar código para o suporte</button>
      ${visitas(x)}`;
    corpo.querySelector('[data-gerar]').onclick = () => { renovacoes = 0; telaCodigo(x); };
  };

  function visitas(d) {
    const v = ((d && d.acessos) || []).filter(Boolean).slice(-5).reverse();
    return v.length ? `<h4 class="gc-subtitulo" style="margin-top:14px;">Últimas sessões do suporte</h4>${v.map(ms => `<div class="sr-visita">👀 ${esc(dataHora(ms))}</div>`).join('')}` : '';
  }

  try {
    const d = await api({ acao: 'status' });
    if (d.ativo) telaSessao(d); else telaCodigo(d);
  } catch (err) { corpo.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; }
}

// ---- Faixa no topo do painel enquanto o suporte está conectado ----
let timerFaixa = null;
export function atualizarFaixa() {
  clearInterval(timerFaixa); timerFaixa = null;
  const tirar = () => { const f = document.getElementById('sr-faixa'); if (f) f.remove(); };
  if (lembrado() <= Date.now()) { tirar(); return; }
  const verificar = async () => {
    let d;
    try { d = await api({ acao: 'status' }); } catch (_) { return; }
    if (!d.ativo) {
      // Código gerado mas ninguém entrou ainda: continua conferindo até o lembrete vencer
      tirar();
      if (lembrado() <= Date.now()) { clearInterval(timerFaixa); timerFaixa = null; }
      return;
    }
    lembrar(d.ateMs);
    let f = document.getElementById('sr-faixa');
    if (!f) { f = document.createElement('div'); f.id = 'sr-faixa'; f.className = 'sr-faixa'; document.body.appendChild(f); }
    f.classList.toggle('online', Boolean(d.online));
    f.innerHTML = `<span>🆘 ${textoOnline(d)} · até ${hora(d.ateMs)}</span><button type="button" data-abrir>Ver</button>`;
    f.querySelector('[data-abrir]').onclick = () => abrirSuporteRemoto();
  };
  verificar();
  timerFaixa = setInterval(() => { if (document.hidden) return; verificar(); }, 10000);
}
