// 👤 Conta do cliente no site da loja (v237): entrar com a conta Google.
// O cashback fica preso à conta: sem conta o cliente não ganha nem usa (decisão do dono, 19/12/2026).
// Usa uma instância SEPARADA do Firebase ("cliente"): assim o login do cliente não troca o login da equipe
// (painel, caixa, motoboy) que estiver aberto no mesmo aparelho, e vice-versa.
import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { FIREBASE_CONFIG, ICONE_GOOGLE, formatarCentavos, esc, showToast } from './config.js';

const NOME_APP = 'cliente';
let authCliente = null;
function auth() {
  if (!authCliente) {
    const apps = getApps();
    const app = (Array.isArray(apps) && apps.find(a => a.name === NOME_APP)) || initializeApp(FIREBASE_CONFIG, NOME_APP);
    authCliente = getAuth(app);
    authCliente.languageCode = 'pt-BR';
  }
  return authCliente;
}

// Só vale a conta Google (o e-mail e senha do Firebase é da equipe das lojas)
const ehGoogle = (u) => Boolean(u && (u.providerData || []).some(p => p && p.providerId === 'google.com'));
export function contaAtual() {
  const u = auth().currentUser;
  return ehGoogle(u) ? u : null;
}

// Chama cb(conta|null) agora e sempre que o cliente entrar ou sair
export function onConta(cb) {
  const parar = onAuthStateChanged(auth(), (u) => { try { cb(ehGoogle(u) ? u : null); } catch (_) {} });
  return typeof parar === 'function' ? parar : () => {};
}

// Cabeçalho para o servidor saber quem é o cliente ({} sem conta)
export async function cabecalhoConta() {
  const u = contaAtual();
  if (!u) return {};
  try { return { Authorization: `Bearer ${await u.getIdToken()}` }; } catch (_) { return {}; }
}

// Abre a janela do Google. Devolve a conta, ou null se a pessoa fechou a janela.
export async function entrarGoogle() {
  const prov = new GoogleAuthProvider();
  prov.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(auth(), prov);
    return cred.user;
  } catch (err) {
    const c = err && err.code;
    if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'].includes(c)) return null;
    // Janela bloqueada (alguns celulares e o navegador de dentro do Instagram): vai pela página inteira e volta
    if (c === 'auth/popup-blocked' || c === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(auth(), prov);
      return null;
    }
    if (c === 'auth/network-request-failed') throw new Error('Sem internet. Confira a conexão e tente de novo.');
    throw new Error('Não deu para entrar com o Google agora. Se você abriu o link pelo Instagram ou Facebook, abra no navegador do celular (Chrome ou Safari) e tente de novo.');
  }
}

export async function sair() {
  try { await signOut(auth()); } catch (_) {}
}

// Botão "Entrar com Google" pronto (texto opcional)
export function botaoGoogle(texto = 'Entrar com Google', id = '') {
  return `<button type="button" class="cc-google"${id ? ` id="${id}"` : ''}>${ICONE_GOOGLE}<span>${esc(texto)}</span></button>`;
}

// Entra e avisa; devolve true se entrou
export async function entrarComAviso() {
  try {
    const u = await entrarGoogle();
    if (u) { showToast(`👋 Olá, ${String(u.displayName || '').split(' ')[0] || 'tudo certo'}! Você entrou com a sua conta Google.`, 4000); return true; }
  } catch (err) { showToast(err.message, 7000); }
  return false;
}

const STATUS = {
  aguardando_pagamento: 'Aguardando pagamento', novo: 'Recebido', agendado: 'Agendado', preparo: 'Em preparo',
  entrega: 'Saiu para entrega', concluido: 'Entregue', cancelado: 'Cancelado', ocorrencia: 'Com ocorrência'
};
const dataCurta = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
};

// Tela "Minha conta": saldo do cashback, pedidos (com o link de acompanhar) e endereços
export async function abrirMinhaConta(slug, { aoSair = null } = {}) {
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `<div class="card cc-janela" role="dialog" aria-modal="true" aria-label="Minha conta">
    <div class="cc-topo"><h3>👤 Minha conta</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button></div>
    <div id="cc-corpo"><p class="gc-dica">Carregando…</p></div>
  </div>`;
  document.body.appendChild(ov);
  const fechar = () => ov.remove();
  ov.querySelector('[data-fechar]').onclick = fechar;
  ov.onclick = (e) => { if (e.target === ov) fechar(); };
  const corpo = ov.querySelector('#cc-corpo');

  const u = contaAtual();
  if (!u) {
    corpo.innerHTML = `<p>Entre com a sua conta Google para ver seus pedidos e o seu cashback.</p>${botaoGoogle()}`;
    corpo.querySelector('.cc-google').onclick = async () => { if (await entrarComAviso()) { fechar(); abrirMinhaConta(slug, { aoSair }); } };
    return;
  }
  let r = null;
  try {
    const resp = await fetch('/api/conta', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await cabecalhoConta()) }, body: JSON.stringify({ slug, acao: 'resumo' }) });
    r = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(r.erro || 'Não foi possível carregar agora.');
  } catch (err) {
    corpo.innerHTML = `<p>${esc(err.message || 'Não foi possível carregar agora.')}</p>`;
    return;
  }
  const cb = r.cashback || {};
  const saldoHtml = !cb.ativo ? '' : r.outraConta
    ? `<div class="cc-saldo cc-aviso">💸 O cashback do WhatsApp ${esc(r.whatsapp || '')} está em outra conta Google. Entre com ela para usar.</div>`
    : `<div class="cc-saldo">💸 <span>Seu cashback: <strong>${formatarCentavos(cb.saldoCentavos || 0)}</strong>${cb.validoAte ? ` <small>(vale até ${esc(cb.validoAte.slice(8, 10))}/${esc(cb.validoAte.slice(5, 7))})</small>` : ''}<small>Esta loja devolve ${esc(cb.percentual)}% de cada pedido.</small></span></div>`;
  const pedidos = Array.isArray(r.pedidos) ? r.pedidos : [];
  const enderecos = Array.isArray(r.enderecos) ? r.enderecos : [];
  corpo.innerHTML = `
    <div class="cc-quem"><b>${esc(r.nome || u.displayName || '')}</b><small>${esc(r.email || u.email || '')}</small></div>
    ${saldoHtml}
    <h4>🧾 Meus pedidos</h4>
    ${pedidos.length ? `<ul class="cc-lista">${pedidos.map(p => `<li>
        <a href="/${encodeURIComponent(slug)}/pedido/${encodeURIComponent(p.id)}${p.chave ? `#k=${encodeURIComponent(p.chave)}` : ''}">
          <span><span><b>${p.numero ? `#${esc(p.numero)}` : 'Pedido'}</b> · ${esc(dataCurta(p.em))}</span><small>${esc((p.itens || []).join(', '))}</small></span>
          <span class="cc-dir"><b>${formatarCentavos(p.totalCentavos || 0)}</b><small>${esc(STATUS[p.status] || p.status || '')}</small>${p.cashbackGanhoCentavos ? `<small class="cc-ganho">+${formatarCentavos(p.cashbackGanhoCentavos)} cashback</small>` : ''}</span>
        </a></li>`).join('')}</ul>` : '<p class="gc-dica">Os pedidos feitos com esta conta aparecem aqui.</p>'}
    ${enderecos.length ? `<h4>📍 Meus endereços</h4><ul class="cc-end">${enderecos.map(e => `<li>${e.apelido ? `<b>${esc(e.apelido)}</b> · ` : ''}${esc(e.rua)}, ${esc(e.numero)}${e.compl ? ` (${esc(e.compl)})` : ''}${e.bairro ? ` · ${esc(e.bairro)}` : ''}</li>`).join('')}</ul>` : ''}
    <button type="button" class="btn-outline-sm cc-sair" id="cc-sair">Sair da conta</button>`;
  corpo.querySelector('#cc-sair').onclick = async () => { await sair(); fechar(); showToast('Você saiu da conta.', 3000); if (aoSair) aoSair(); };
}
