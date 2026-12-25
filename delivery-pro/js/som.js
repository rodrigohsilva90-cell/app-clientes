// 🔊 Sons de aviso (20/12/2026, pedido do dono): vêm LIGADOS para todo mundo (cozinha, garçom, motoboy, caixa).
// A pessoa só pode desligar (e ligar de novo) no botão 🔊/🔇 da tela; a escolha fica guardada no aparelho.
// O navegador só toca som depois do primeiro toque na tela: o som é destravado sozinho nesse primeiro toque.
const chaveDe = (tela) => `dp_som_${tela}`;

export function somLigado(tela) {
  try { return localStorage.getItem(chaveDe(tela)) !== '0'; } catch (_) { return true; }
}
export function definirSom(tela, ligado) {
  try { localStorage.setItem(chaveDe(tela), ligado ? '1' : '0'); } catch (_) {}
}

let ctx = null;
export function contextoSom() {
  try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { ctx = null; }
  return ctx;
}
export function destravarSom() {
  const c = contextoSom();
  if (!c) return;
  try { if (c.state !== 'running') c.resume(); } catch (_) {}
  // Lembra nesta sessão que o som já foi liberado: trocar de página tenta religar sem novo toque (v293)
  try { if (c.state === 'running') sessionStorage.setItem('dp_som_liberado', '1'); } catch (_) {}
  try { const b = c.createBuffer(1, 1, 22050), f = c.createBufferSource(); f.buffer = b; f.connect(c.destination); f.start(0); } catch (_) {}
}
let ouvindo = false;
function aoToque() {
  destravarSom();
  if (ctx && ctx.state === 'running') {
    ouvindo = false;
    ['pointerdown', 'touchend', 'keydown'].forEach(ev => document.removeEventListener(ev, aoToque, true));
  }
}
// Chame ao abrir a tela: destrava no primeiro toque em qualquer lugar
export function prepararSom() {
  if (typeof document === 'undefined') return;
  try { if (sessionStorage.getItem('dp_som_liberado') === '1') destravarSom(); } catch (_) {}
  if (ouvindo) return;
  ouvindo = true;
  ['pointerdown', 'touchend', 'keydown'].forEach(ev => document.addEventListener(ev, aoToque, true));
}

// Toca bipes (respeita o botão da tela). notas = [frequência, ...]
export function tocar(tela, notas = [880, 1100], dur = 0.14) {
  if (!somLigado(tela)) return false;
  const c = contextoSom();
  if (!c) return false;
  try {
    if (c.state !== 'running') c.resume();
    notas.forEach((f, i) => {
      const o = c.createOscillator(), g = c.createGain();
      const t = c.currentTime + i * (dur + 0.05);
      o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.25, t);
      g.gain.exponentialRampToValueAtTime(0.01, t + dur);
      o.connect(g); g.connect(c.destination);
      o.start(t); o.stop(t + dur);
    });
    return true;
  } catch (_) { return false; }
}

// Botão 🔊 Som / 🔇 Sem som. Devolve o elemento (a tela põe onde quiser).
export function botaoSom(tela, { classe = 'btn-outline-sm', aoMudar = null } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `dp-som ${classe}`;
  const desenhar = () => {
    const on = somLigado(tela);
    b.textContent = on ? '🔊 Som' : '🔇 Sem som';
    b.title = on ? 'Som dos avisos ligado (toque para desligar)' : 'Som desligado (toque para ligar de novo)';
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', b.title);
    b.classList.toggle('dp-som-off', !on);
  };
  b.onclick = () => {
    const on = !somLigado(tela);
    definirSom(tela, on);
    if (on) { destravarSom(); tocar(tela, [880]); }
    desenhar();
    if (aoMudar) aoMudar(on);
  };
  desenhar();
  prepararSom();
  return b;
}
