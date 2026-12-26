import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, getDoc, getDocFromCache, Timestamp, GeoPoint } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

// Projeto Firebase delivery-pro-38f75 (Firestore em southamerica-east1)
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCTvLJxBS8qXw5krZpXh5TL-VsV5tDgRws",
  // No endereço próprio, a janela do Google abre pelo próprio site (o Worker repassa /__/auth para o Firebase):
  // assim o login com Google funciona também no celular. Nos outros endereços continua o do Firebase.
  authDomain: /(^|\.)rhdelivery\.com\.br$/.test(location.hostname) ? 'rhdelivery.com.br' : "delivery-pro-38f75.firebaseapp.com",
  projectId: "delivery-pro-38f75",
  storageBucket: "delivery-pro-38f75.firebasestorage.app",
  messagingSenderId: "185334892887",
  appId: "1:185334892887:web:985baa10a159a6caa61612"
};

// URL do seu Cloudflare Worker
export const WORKER_API_URL = "https://api.seudominio.com.br";

export const app = initializeApp(FIREBASE_CONFIG);
export const auth = getAuth(app);
// No painel da loja e no app do motoboy, os pedidos ficam guardados no aparelho: se a internet da loja
// cair, a tela continua mostrando os pedidos e as mudanças sincronizam sozinhas quando a conexão voltar.
function criarBanco() {
  if (/^\/[^/]+\/(painel|cozinha|motoboy)(\/|$)/.test(window.location.pathname)) {
    try { return initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); } catch (_) {}
  }
  return getFirestore(app);
}
export const db = criarBanco();

// Painel e motoboy abrem na hora com a cópia guardada no aparelho; a versão nova chega por trás
// (aoAtualizar recebe os dados novos). Na primeira vez (sem cópia), espera o servidor normalmente.
// ⚡ Vitrine rápida: o servidor manda a loja e o cardápio num pacote só (a página já começa a buscar no início).
// Devolve o pacote ou null (aí a tela busca no Firebase como antes). Espera no máximo 4 s.
export function pacoteVitrine(slug) {
  const p = typeof window !== 'undefined' && window.__dpVitrine;
  if (!p || p.slug !== slug || !p.p) return Promise.resolve(null);
  window.__dpVitrine = null; // usa uma vez só
  return Promise.race([p.p, new Promise(r => setTimeout(() => r(null), 4000))])
    .then(d => (d && d.v === 1 && d.slug === slug && d.loja ? d : null)).catch(() => null);
}
// Volta as datas e localizações do pacote para o mesmo formato que o Firebase entrega
export function deDadosDoPacote(v) {
  if (Array.isArray(v)) return v.map(deDadosDoPacote);
  if (v && typeof v === 'object') {
    const ks = Object.keys(v);
    if (ks.length === 1 && ks[0] === '__ts') return Timestamp.fromDate(new Date(v.__ts));
    if (ks.length === 1 && ks[0] === '__geo' && Array.isArray(v.__geo)) return new GeoPoint(v.__geo[0], v.__geo[1]);
    const out = {};
    for (const k of ks) out[k] = deDadosDoPacote(v[k]);
    return out;
  }
  return v;
}

export async function lerRapido(ref, aoAtualizar) {
  try {
    const local = await getDocFromCache(ref);
    if (local.exists()) {
      getDoc(ref).then(novo => { if (aoAtualizar) aoAtualizar(novo); }).catch(() => {});
      return local;
    }
  } catch (_) {}
  return getDoc(ref);
}

// Formatação monetária segura (sempre trabalhando com centavos inteiros no banco)
export function formatarCentavos(centavos) {
  const valor = (Number(centavos) || 0) / 100;
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// Toast visual global
// Aviso rápido (toast): não trava a tela, some sozinho em 3 s (ou no tempo pedido). No máximo 3 na tela.
// O tipo (sucesso / erro / aviso) sai do texto, ou pode ser passado: showToast('Salvo!', 3000, 'sucesso').
const tipoDoAviso = (m) => (/^\s*(✅|🎉|✔)/.test(m) ? 'sucesso'
  : /^\s*⚠|não foi possível|erro|inválid|falhou|sem internet/i.test(m) ? 'erro'
  : /^\s*(🔒|⏳|⏸)|^(abra|termine|conclua|feche|confira|escreva|escolha|digite)/i.test(m) ? 'aviso' : '');
export function showToast(mensagem, duracao = 3000, tipo = null) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const texto = String(mensagem ?? '');
  const t = tipo || tipoDoAviso(texto);
  // v318: no máximo 2 avisos, com botão de fechar (não empilha cobrindo a tela)
  while (container.children.length >= 2) container.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = 'toast' + (t ? ` dp-toast--${t}` : '');
  el.setAttribute('role', t === 'erro' ? 'alert' : 'status');
  const span = document.createElement('span');
  span.textContent = texto;
  const fechar = document.createElement('button');
  fechar.type = 'button';
  fechar.className = 'toast-fechar';
  fechar.textContent = '✕';
  fechar.setAttribute('aria-label', 'Fechar aviso');
  fechar.onclick = () => el.remove();
  el.append(span, fechar);
  container.appendChild(el);
  setTimeout(() => { el.classList.add('dp-sai'); setTimeout(() => el.remove(), 220); }, duracao);
}

// Escapa texto antes de colocar em innerHTML (impede que um pedido injete código no painel)
// Saudação com o nome da pessoa (só o primeiro nome) e a hora do dia
export function saudacao(nome, papel) {
  const h = new Date().getHours();
  const [ola, icone] = h >= 5 && h < 12 ? ['Bom dia', '☀️'] : h >= 12 && h < 18 ? ['Boa tarde', '🌤️'] : ['Boa noite', '🌙'];
  const primeiro = String(nome || '').trim().split(/\s+/)[0] || '';
  const frase = { dono: 'Bora vender! 🚀', balcao: 'Bom trabalho no balcão! 💪', cozinha: 'Bom preparo hoje! 👨‍🍳', motoboy: 'Boas entregas e cuidado no trânsito! 🛵' }[papel] || 'Bom trabalho! 💪';
  return `<div class="saudacao"><span class="saudacao-ola">${icone} ${ola}${primeiro ? `, <strong>${esc(primeiro)}</strong>` : ''}!</span> <span class="saudacao-frase">${frase}</span></div>`;
}

export function esc(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
