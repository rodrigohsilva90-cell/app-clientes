// Tema da loja: cor principal com texto de contraste automático (WCAG), modo escuro e
// cache local para a cor aparecer na hora (sem piscar o vermelho padrão).
const HEX = /^#[0-9a-f]{6}$/i;

const canais = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
function luminancia(hex) {
  const [r, g, b] = canais(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const contraste = (a, b) => { const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
// Brilho YIQ da cor (0 a 255): acima de 128 é cor clara → texto escuro; abaixo → texto branco
export const yiq = (hex) => { const [r, g, b] = canais(hex); return (r * 299 + g * 587 + b * 114) / 1000; };
// Texto dos botões pela regra YIQ (#FFFFFF ou #0F172A). Rede de segurança: se a escolha do YIQ ficar
// ilegível (contraste < 4,5) e a outra opção for melhor, usa a outra.
export const textoSobre = (hex) => {
  const claro = '#ffffff', escuro = '#0f172a';
  const pelaRegra = yiq(hex) >= 128 ? escuro : claro;
  const outra = pelaRegra === claro ? escuro : claro;
  return contraste(hex, pelaRegra) < 4.5 && contraste(hex, outra) > contraste(hex, pelaRegra) ? outra : pelaRegra;
};
function misturar(hex, alvo, t) {
  const a = canais(hex), b = canais(alvo);
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
// Modo escuro: clareia a cor até ter contraste 4.5:1 com o fundo escuro (texto/ícones coloridos legíveis)
function ajustarParaEscuro(hex) {
  let c = hex;
  for (let i = 0; i < 10 && contraste(c, '#0f172a') < 4.5; i++) c = misturar(c, '#ffffff', 0.15);
  return c;
}

// 🌓 Telas de trabalho (caixa e app do motoboy), claro ou noite: a cor da loja vira uma cor que dá para ler
// em cima do fundo daquela tela (letra 4,5:1 contra o fundo E contra o cartão). O texto em cima da cor também é conferido.
const FUNDOS_CLARO = ['#ffffff', '#e2e8f0'];
const FUNDOS_ESCURO = ['#0b1220', '#1e293b'];
const piorContraste = (c, fundos) => Math.min(...fundos.map(f => contraste(c, f)));
export function corLegivel(hex, escuro) {
  const c0 = HEX.test(hex || '') ? hex.toLowerCase() : '#ea1d2c';
  const fundos = escuro ? FUNDOS_ESCURO : FUNDOS_CLARO;
  const alvo = escuro ? '#ffffff' : '#000000';
  let c = c0;
  for (let i = 0; i < 20 && piorContraste(c, fundos) < 4.5; i++) c = misturar(c, alvo, 0.1);
  return c;
}
const VARS_TELA = ['--primary', '--primary-dark', '--primary-text', '--brand-color', '--brand-text', '--brand-strong', '--brand-soft'];
export function aplicarCorDaTela(el, escuro) {
  if (!el) return;
  const raiz = document.documentElement;
  const base = raiz.dataset.corLoja || getComputedStyle(raiz).getPropertyValue('--primary').trim();
  const c = corLegivel(base, escuro);
  const t = textoSobre(c);
  el.style.setProperty('--primary', c);
  el.style.setProperty('--primary-dark', misturar(c, escuro ? '#ffffff' : '#000000', 0.15));
  el.style.setProperty('--primary-text', t);
  el.style.setProperty('--brand-color', c);
  el.style.setProperty('--brand-text', t);
  el.style.setProperty('--brand-strong', c);
  el.style.setProperty('--brand-soft', `color-mix(in srgb, ${c} 14%, ${escuro ? '#1e293b' : '#ffffff'})`);
  el.dataset.corTela = escuro ? 'escuro' : 'claro';
}
export function limparCorDaTela(el) {
  if (!el) return;
  VARS_TELA.forEach(v => el.style.removeProperty(v));
  delete el.dataset.corTela;
}
// Quando a cor da loja carrega depois, as telas de trabalho abertas recalculam
function reaplicarTelas() {
  document.querySelectorAll('[data-cor-tela]').forEach(el => aplicarCorDaTela(el, el.dataset.corTela === 'escuro'));
}

export const PALETAS = [
  { nome: 'Pizzaria clássica', cor: '#c0392b', escuro: false },
  { nome: 'Hamburgueria', cor: '#f97316', escuro: true },
  { nome: 'Açaí', cor: '#7e22ce', escuro: false },
  { nome: 'Sushi', cor: '#dc2626', escuro: true },
  { nome: 'Farmácia', cor: '#1d4ed8', escuro: false },
  { nome: 'Adega', cor: '#ca8a04', escuro: true }
];

export function aplicarTema(loja, slug) {
  const cor = HEX.test((loja && loja.corPrimaria) || '') ? loja.corPrimaria : '#ea1d2c';
  const escuro = Boolean(loja && loja.modoEscuro);
  const principal = escuro ? ajustarParaEscuro(cor) : cor;
  const raiz = document.documentElement;
  raiz.dataset.corLoja = cor;
  raiz.style.setProperty('--primary', principal);
  raiz.style.setProperty('--primary-dark', misturar(principal, '#000000', 0.15));
  raiz.style.setProperty('--primary-text', textoSobre(principal));
  raiz.style.setProperty('--brand-color', principal);
  raiz.style.setProperty('--brand-text', textoSobre(principal));
  raiz.classList.toggle('tema-escuro', escuro);
  raiz.setAttribute('data-theme', escuro ? 'dark' : 'light');
  document.getElementById('meta-theme-color')?.setAttribute('content', principal);
  reaplicarTelas();
  if (slug) { try { localStorage.setItem(`tema_${slug}`, JSON.stringify({ c: principal, t: textoSobre(principal), d: misturar(principal, '#000000', 0.15), e: escuro })); } catch (_) {} }
}
