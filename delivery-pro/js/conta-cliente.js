// 👤 Conta do cliente no site da loja (v237): entrar com a conta Google.
// O cashback fica preso à conta: sem conta o cliente não ganha nem usa (decisão do dono, 19/12/2026).
// Usa uma instância SEPARADA do Firebase ("cliente"): assim o login do cliente não troca o login da equipe
// (painel, caixa, motoboy) que estiver aberto no mesmo aparelho, e vice-versa.
import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut, onAuthStateChanged, updateCurrentUser } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { FIREBASE_CONFIG, formatarCentavos, esc, showToast, auth as authEquipe } from './config.js';

// Ícone "G" do Google (cópia do de cadastro.js, para não carregar a tela de cadastro na vitrine)
const ICONE_GOOGLE = '<svg viewBox="0 0 48 48" aria-hidden="true" width="20" height="20"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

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

// 📍 Endereços da conta Google (20/12/2026): valem em todas as lojas e em qualquer aparelho.
// acao: 'enderecos' (ler), 'salvarEndereco' {endereco, principal}, 'apagarEndereco' {apelido}, 'principalEndereco' {apelido}.
// Devolve a lista (com o principal marcado) ou null se não deu (sem conta, sem internet).
export async function enderecosConta(acao = 'enderecos', extra = {}) {
  if (!contaAtual()) return null;
  try {
    const resp = await fetch('/api/conta', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await cabecalhoConta()) }, body: JSON.stringify({ acao, ...extra }) });
    const r = await resp.json().catch(() => ({}));
    if (!resp.ok) { if (acao !== 'enderecos') showToast(r.erro || 'Não foi possível salvar o endereço agora.'); return null; }
    return Array.isArray(r.enderecos) ? r.enderecos : [];
  } catch (_) { return null; }
}

// 🎁 Benefícios da conta Google nesta loja (21/12/2026): { whatsapp, cashback {ativo, percentual, saldoCentavos, validoAte} | null,
// fidelidade {carimbos, meta, premios, premioCentavos, minimoCentavos} | null, equipe?, outraConta? } ou null (sem conta/sem internet).
export async function beneficiosConta(slug) {
  if (!contaAtual() || !slug) return null;
  try {
    const resp = await fetch('/api/conta', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await cabecalhoConta()) }, body: JSON.stringify({ acao: 'beneficios', slug }) });
    if (!resp.ok) return null;
    const r = await resp.json().catch(() => null);
    if (!r || typeof r !== 'object') return null;
    return { ...r, whatsapp: /^\d{10,13}$/.test(String(r.whatsapp || '')) ? String(r.whatsapp) : '' };
  } catch (_) { return null; }
}

// 🧑‍💼 Acessos de trabalho da conta Google (20/12/2026): Painel Master e as lojas onde ela é dono, equipe ou motoboy.
// Devolve { master, lojas: [{slug, nome, papel, tela}] } (guardado 10 min nesta aba) ou null sem conta/sem internet.
const NOME_PAPEL_TRAB = { dono: 'Dono', balcao: 'Balcão', cozinha: 'Cozinha', garcom: 'Garçom', entregador: 'Motoboy' };
const ROTULO_TELA = { painel: '📋 Painel', motoboy: '🛵 App do motoboy', garcom: '🍽 Mesas' };
export async function acessosConta() {
  const u = contaAtual();
  if (!u) return null;
  const chave = `dp_acessos_${u.uid}`;
  try { const g = JSON.parse(sessionStorage.getItem(chave) || 'null'); if (g && Date.now() - g.em < 600000) return g.d; } catch (_) {}
  try {
    const resp = await fetch('/api/conta', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await cabecalhoConta()) }, body: JSON.stringify({ acao: 'acessos' }) });
    if (!resp.ok) return null;
    const r = await resp.json().catch(() => null);
    if (!r) return null;
    const d = { master: r.master === true, lojas: (Array.isArray(r.lojas) ? r.lojas : []).filter(l => l && /^[a-z0-9-]{2,40}$/.test(String(l.slug || ''))) };
    try { sessionStorage.setItem(chave, JSON.stringify({ em: Date.now(), d })); } catch (_) {}
    return d;
  } catch (_) { return null; }
}
// Endereço e texto de cada acesso (o primeiro da lista é o "principal")
export function linksTrabalho(a) {
  if (!a) return [];
  const l = [];
  if (a.master) l.push({ href: '/master', texto: '🛡️ Painel Master', sub: 'Todas as lojas' });
  for (const x of a.lojas) l.push({ href: `/${x.slug}/${['motoboy', 'garcom'].includes(x.tela) ? x.tela : 'painel'}`, texto: `${ROTULO_TELA[x.tela] || ROTULO_TELA.painel} · ${x.nome}`, sub: NOME_PAPEL_TRAB[x.papel] || '' });
  return l;
}
// Abre a tela de trabalho já com a mesma conta Google (passa o login de cliente para o login da equipe)
export async function irParaTrabalho(href) {
  const u = contaAtual();
  try { if (u && (!authEquipe.currentUser || authEquipe.currentUser.uid !== u.uid)) await updateCurrentUser(authEquipe, u); } catch (_) {}
  location.href = href;
}
// Liga os <a data-trab> de um pedaço da tela ao irParaTrabalho
export function ligarLinksTrabalho(raiz) {
  raiz.querySelectorAll('a[data-trab]').forEach(a => { a.onclick = (ev) => { ev.preventDefault(); irParaTrabalho(a.getAttribute('href')); }; });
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
    // Este e-mail já tem conta criada com e-mail e senha (por exemplo, de quem trabalha numa loja)
    if (c === 'auth/account-exists-with-different-credential') throw new Error('Este e-mail já tem uma conta com senha no RH Delivery (por exemplo, a de quem trabalha numa loja). Para comprar, use outra conta Google. Se a conta é sua, entre uma vez no painel da loja com o e-mail e a senha.');
    throw new Error('Não deu para entrar com o Google agora. Se você abriu o link pelo Instagram ou Facebook, abra no navegador do celular (Chrome ou Safari) e tente de novo.');
  }
}

export async function sair() {
  try { await signOut(auth()); } catch (_) {}
}

// 🚪 Sair de tudo neste aparelho (20/12/2026): a conta da equipe (painel, caixa, motoboy) E a conta de cliente,
// e limpa o que ficou guardado só nesta aba (sessionStorage). Para o computador do balcão que muita gente usa.
export async function sairDeTudo(authEquipe) {
  try { if (authEquipe) await signOut(authEquipe); } catch (_) {}
  try { await signOut(auth()); } catch (_) {}
  try { sessionStorage.clear(); } catch (_) {}
}

// Botão "Entrar com Google" pronto (texto opcional)
export function botaoGoogle(texto = 'Entrar com Google', id = '') {
  return `<button type="button" class="cc-google"${id ? ` id="${id}"` : ''}>${ICONE_GOOGLE}<span>${esc(texto)}</span></button>`;
}

// Desenho do botão da conta no topo da loja: "Entrar" (sem conta) ou foto/inicial + primeiro nome
const ICONE_PESSOA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2.2c-3.6 0-8 1.8-8 4.6V21h16v-2.2c0-2.8-4.4-4.6-8-4.6z"/></svg>';
export function desenhoBotaoConta(u) {
  if (!u) return `${ICONE_PESSOA}<span>Entrar</span>`;
  const nome = String(u.displayName || '').trim().split(/\s+/)[0] || 'Minha conta';
  const foto = /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//i.test(String(u.photoURL || '')) ? u.photoURL : '';
  const av = foto ? `<img class="cc-av" src="${esc(foto)}" alt="" referrerpolicy="no-referrer" />` : `<i class="cc-av">${esc(nome.charAt(0).toUpperCase())}</i>`;
  return `${av}<span>${esc(nome.slice(0, 14))}</span>`;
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

// 🪪 Carteirinha (20/12/2026): o que a conta tem em TODAS as lojas onde já pediu (cashback, carimbos e agendados)
const diaMes = (iso) => (iso ? `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}` : '');
export function htmlCarteirinha(lojas, slugAtual) {
  const comAlgo = (Array.isArray(lojas) ? lojas : []).filter(l => l && /^[a-z0-9-]{2,40}$/.test(String(l.slug || '')) && (l.cashback || l.fidelidade || (l.agendados && l.agendados.length)));
  if (!comAlgo.length) return '';
  const total = comAlgo.reduce((a, l) => a + (l.cashback ? Number(l.cashback.saldoCentavos) || 0 : 0), 0);
  return `<h4>🪪 Minha carteirinha <small>(todas as lojas)</small></h4>
    ${total > 0 ? `<p class="cc-cart-total">💸 Cashback somado: <strong>${formatarCentavos(total)}</strong> <small>Cada saldo só vale na loja dele.</small></p>` : ''}
    <ul class="cc-cart">${comAlgo.map(l => `<li>
      <a class="cc-cart-loja" href="/${encodeURIComponent(l.slug)}">${esc(l.nome)}${l.slug === slugAtual ? ' <small>(esta loja)</small>' : ''}</a>
      ${l.cashback ? `<span>💸 Cashback <b>${formatarCentavos(l.cashback.saldoCentavos)}</b>${l.cashback.validoAte ? ` <small>vale até ${esc(diaMes(l.cashback.validoAte))}</small>` : ' <small>não expira</small>'}${l.cashback.lojaDesligou ? ' <small>(a loja não dá mais cashback, mas o saldo vale)</small>' : ''}</span>` : ''}
      ${l.fidelidade ? `<span>🎁 Fidelidade <b>${esc(l.fidelidade.carimbos)} de ${esc(l.fidelidade.meta)}</b> carimbos${l.fidelidade.premios > 0 ? ` · <b>${esc(l.fidelidade.premios)} prêmio${l.fidelidade.premios > 1 ? 's' : ''}</b> de ${formatarCentavos(l.fidelidade.premioCentavos)} para usar` : ''}</span>` : ''}
      ${(l.agendados || []).map(p => `<a class="cc-cart-ag" href="/${encodeURIComponent(l.slug)}/pedido/${encodeURIComponent(p.id)}${p.chave ? `#k=${encodeURIComponent(p.chave)}` : ''}">📅 Agendado ${p.numero ? `#${esc(p.numero)} ` : ''}para ${esc(dataCurta(p.quando))} · ${formatarCentavos(p.totalCentavos || 0)}</a>`).join('')}
    </li>`).join('')}</ul>`;
}
async function carregarCarteirinha(box, slugAtual) {
  if (!box) return;
  let lojas = null;
  try {
    const resp = await fetch('/api/conta', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await cabecalhoConta()) }, body: JSON.stringify({ acao: 'carteirinha' }) });
    const r = await resp.json().catch(() => ({}));
    if (resp.ok) lojas = r.lojas;
  } catch (_) {}
  box.innerHTML = lojas === null ? '<p class="gc-dica">🪪 Não deu para carregar a carteirinha agora.</p>' : htmlCarteirinha(lojas, slugAtual);
}

// Tela "Minha conta": saldo do cashback, pedidos (com o link de acompanhar) e endereços
// 🎨 20/12/2026 (pedido do dono, "deixar atrativo"): topo com a cor da loja, foto e saudação; cashback em destaque;
// números rápidos; pedidos em cartões com o status colorido; botão para fazer um novo pedido.
const COR_STATUS = { concluido: 'ok', cancelado: 'ruim', ocorrencia: 'ruim', aguardando_pagamento: 'espera' };
const ICONE_STATUS = { concluido: '✅', cancelado: '✖️', ocorrencia: '⚠️', aguardando_pagamento: '⏳', entrega: '🛵', preparo: '👨‍🍳', agendado: '📅', novo: '🧾' };
const iconeEnd = (ap) => /casa/i.test(ap || '') ? '🏠' : /trab/i.test(ap || '') ? '🏢' : '📍';
const dataDM = (iso) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '';
// Foto do Google que não carregou: troca pela inicial
function fotoReserva(raiz) {
  raiz.querySelectorAll('img.cc-foto').forEach(img => { img.onerror = () => { const i = document.createElement('i'); i.className = 'cc-foto'; i.textContent = img.dataset.inicial || '?'; img.replaceWith(i); }; });
}
function topoConta(u, nome, email) {
  const primeiro = String(nome || '').trim().split(/\s+/)[0];
  const inicial = esc((primeiro || '?').charAt(0).toUpperCase());
  const foto = u && u.photoURL && /^https:\/\//.test(u.photoURL)
    ? `<img class="cc-foto" src="${esc(u.photoURL)}" alt="" referrerpolicy="no-referrer" data-inicial="${inicial}">`
    : `<i class="cc-foto">${u ? inicial : '👤'}</i>`;
  return `${foto}<span class="cc-ola"><b>${u ? `Olá, ${esc(primeiro || 'cliente')}!` : 'Minha conta'}</b><small>${u ? esc(email || '') : 'Seus pedidos e o seu cashback'}</small></span>`;
}

// A loja aberta fica sabendo quando a lista de endereços muda na "Minha conta"
function avisarEnderecos(lista) { try { window.dispatchEvent(new CustomEvent('enderecos-conta', { detail: lista })); } catch (_) {} }
export async function abrirMinhaConta(slug, { aoSair = null } = {}) {
  const u = contaAtual();
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `<div class="card cc-janela" role="dialog" aria-modal="true" aria-label="Minha conta">
    <div class="cc-hero"><div class="cc-hero-in" id="cc-hero">${topoConta(u, u && u.displayName, u && u.email)}</div>
      <button class="cc-x" type="button" data-fechar aria-label="Fechar">✕</button></div>
    <div id="cc-corpo" class="cc-corpo"><div class="cc-esq cc-esq-cb"></div><div class="cc-esq"></div><div class="cc-esq"></div></div>
  </div>`;
  document.body.appendChild(ov);
  fotoReserva(ov);
  const fechar = () => { ov.remove(); document.removeEventListener('keydown', tecla); };
  const tecla = (e) => { if (e.key === 'Escape') fechar(); };
  document.addEventListener('keydown', tecla);
  ov.querySelector('[data-fechar]').onclick = fechar;
  ov.onclick = (e) => { if (e.target === ov) fechar(); };
  const corpo = ov.querySelector('#cc-corpo');

  if (!u) {
    corpo.innerHTML = `<p class="cc-vazio">Entre com a sua conta Google para ver seus pedidos e o seu cashback.</p>${botaoGoogle()}`;
    corpo.querySelector('.cc-google').onclick = async () => { if (await entrarComAviso()) { fechar(); abrirMinhaConta(slug, { aoSair }); } };
    return;
  }
  let r = null;
  try {
    const resp = await fetch('/api/conta', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await cabecalhoConta()) }, body: JSON.stringify({ slug, acao: 'resumo' }) });
    r = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(r.erro || 'Não foi possível carregar agora.');
  } catch (err) {
    corpo.innerHTML = `<p class="cc-vazio">😕 ${esc(err.message || 'Não foi possível carregar agora.')}</p>`;
    return;
  }
  ov.querySelector('#cc-hero').innerHTML = topoConta(u, r.nome || u.displayName, r.email || u.email);
  fotoReserva(ov);
  const cb = r.cashback || {};
  const pedidos = Array.isArray(r.pedidos) ? r.pedidos : [];
  const enderecos = Array.isArray(r.enderecos) ? r.enderecos : [];
  const vale = cb.validoAte ? `<small class="cc-cb-vale">vale até ${esc(dataDM(cb.validoAte))}</small>` : '';
  const cartaoCb = (valor, frase) => `<div class="cc-saldo cc-cb">
      <span class="cc-cb-rot">💸 Seu cashback</span>
      <strong class="cc-cb-valor">${formatarCentavos(valor)}</strong>${vale}
      <small class="cc-cb-frase">${frase}</small></div>`;
  let saldoHtml = '';
  if (!cb.ativo) {
    if (cb.soSaldo && cb.saldoCentavos > 0) saldoHtml = cartaoCb(cb.saldoCentavos, 'Esta loja não dá mais cashback, mas o seu saldo vale até acabar.');
  } else if (r.outraConta) {
    saldoHtml = `<div class="cc-saldo cc-aviso">💸 O cashback do WhatsApp ${esc(r.whatsapp || '')} está em outra conta Google. Entre com ela para usar.</div>`;
  } else {
    saldoHtml = cartaoCb(cb.saldoCentavos || 0, (cb.saldoCentavos || 0) > 0
      ? `Use no seu próximo pedido. Esta loja devolve ${esc(cb.percentual)}% de cada pedido.`
      : `Ganhe ${esc(cb.percentual)}% de volta em cada pedido e use no próximo.`);
  }
  const ganhoTotal = pedidos.reduce((s, p) => s + (Number(p.cashbackGanhoCentavos) || 0), 0);
  const feitos = pedidos.filter(p => p.status !== 'cancelado').length;
  const stats = pedidos.length ? `<div class="cc-stats">
      <span><b>${feitos}</b><small>${feitos === 1 ? 'pedido' : 'pedidos'}</small></span>
      ${ganhoTotal ? `<span><b>${formatarCentavos(ganhoTotal)}</b><small>ganhou de volta</small></span>` : ''}
      <span><b>${esc(dataDM(pedidos[0].em || ''))}</b><small>último pedido</small></span></div>` : '';
  let daConta = (await enderecosConta('enderecos', { slug })) || [];
  corpo.innerHTML = `
    <div id="cc-acessos"></div>
    ${saldoHtml}
    ${stats}
    <button type="button" class="cc-cta" id="cc-novo">🛒 Fazer um novo pedido</button>
    <div id="cc-carteirinha"><div class="cc-esq"></div></div>
    <h4 class="cc-tit">🧾 Meus pedidos</h4>
    ${pedidos.length ? `<ul class="cc-lista">${pedidos.map((p, i) => {
      const cor = COR_STATUS[p.status] || 'anda';
      return `<li${i >= 3 ? ' class="cc-pedido-extra hidden"' : ''}><a href="/${encodeURIComponent(slug)}/pedido/${encodeURIComponent(p.id)}${p.chave ? `#k=${encodeURIComponent(p.chave)}` : ''}">
          <i class="cc-ic cc-${cor}" aria-hidden="true">${ICONE_STATUS[p.status] || '🧾'}</i>
          <span class="cc-meio"><span class="cc-l1"><b>${p.numero ? `#${esc(p.numero)}` : 'Pedido'}</b><small>${esc(dataCurta(p.em))}</small></span>
            <small class="cc-itens">${esc((p.itens || []).join(', '))}</small>
            <span class="cc-pill cc-${cor}">${esc(STATUS[p.status] || p.status || '')}</span></span>
          <span class="cc-dir"><b>${formatarCentavos(p.totalCentavos || 0)}</b>${p.cashbackGanhoCentavos ? `<small class="cc-ganho">+${formatarCentavos(p.cashbackGanhoCentavos)} cashback</small>` : ''}<span class="cc-seta" aria-hidden="true">›</span></span>
        </a></li>`; }).join('')}</ul>${pedidos.length > 3 ? `<button type="button" class="btn-outline-sm cc-ver-mais" id="cc-ver-mais">Ver mais pedidos (${pedidos.length - 3})</button>` : ''}` : '<p class="cc-vazio">🍽️ Os pedidos feitos com esta conta aparecem aqui.</p>'}
    <div id="cc-enderecos"></div>
    ${!daConta.length && enderecos.length ? `<h4 class="cc-tit">📍 Endereços dos seus pedidos aqui</h4><ul class="cc-end">${enderecos.map(e => `<li><i aria-hidden="true">${iconeEnd(e.apelido)}</i><span>${e.apelido ? `<b>${esc(e.apelido)}</b>` : ''}<span>${esc(e.rua)}, ${esc(e.numero)}${e.compl ? ` (${esc(e.compl)})` : ''}${e.bairro ? ` · ${esc(e.bairro)}` : ''}</span></span></li>`).join('')}</ul>
      <small class="gc-dica">Para usar em outro aparelho, deixe marcado "Guardar este endereço na minha conta Google" ao finalizar o pedido.</small>` : ''}
    ${r.equipe ? `<div class="cc-equipe"><a class="btn-outline-sm cc-painel" data-trab href="/${encodeURIComponent(slug)}/painel">📋 Ir para o painel da loja</a><small class="gc-dica">Você é da equipe desta loja: aqui seus pedidos são de teste e não ganham cashback.</small></div>` : ''}
    <button type="button" class="cc-sair" id="cc-sair">Sair da conta</button>`;
  ligarLinksTrabalho(corpo);
  // 🧑‍💼 Seus acessos de trabalho (Master, painel das lojas): aparece no alto quando a conta tem algum
  acessosConta().then(a => {
    const box = corpo.querySelector('#cc-acessos');
    const links = linksTrabalho(a);
    if (!box || !links.length) return;
    box.innerHTML = `<div class="cc-acessos"><h4 class="cc-tit">🧑‍💼 Seus acessos de trabalho</h4>
      ${links.map(x => `<a class="cc-acesso" data-trab href="${esc(x.href)}"><span><b>${esc(x.texto)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span><i aria-hidden="true">›</i></a>`).join('')}</div>`;
    ligarLinksTrabalho(box);
    // O atalho da loja aberta já está na lista: o quadro "Ir para o painel" do fim fica só com a dica
    const eq = corpo.querySelector('.cc-equipe .cc-painel'); if (eq) eq.remove();
  });
  const verMais = corpo.querySelector('#cc-ver-mais');
  if (verMais) verMais.onclick = () => { corpo.querySelectorAll('.cc-pedido-extra').forEach(li => li.classList.remove('hidden')); verMais.remove(); };
  corpo.querySelector('#cc-novo').onclick = () => {
    fechar();
    if (!new RegExp(`^/${slug}/?$`).test(location.pathname)) { location.href = `/${encodeURIComponent(slug)}`; return; }
    const alvo = document.getElementById('vt-barra-marco') || document.getElementById('vt-barra'); if (alvo) alvo.scrollIntoView({ behavior: 'smooth' });
  };
  // 📍 Endereços guardados na conta: principal (o que as lojas já mostram) e apagar
  const desenharEnderecos = () => {
    const box = corpo.querySelector('#cc-enderecos');
    if (!box) return;
    box.innerHTML = daConta.length ? `<h4 class="cc-tit">📍 Meus endereços <small>(na conta Google, em todas as lojas)</small></h4><ul class="cc-end">${daConta.map(e => `<li>
        <i aria-hidden="true">${iconeEnd(e.apelido)}</i>
        <span><span><b>${esc(e.apelido)}</b>${e.principal ? ' <i class="cc-principal">principal</i>' : ''}</span><span>${esc(e.endereco)}</span>
        <span class="cc-end-acoes">${e.principal ? '' : `<button type="button" class="btn-outline-sm" data-principal="${esc(e.apelido)}">Tornar principal</button>`}<button type="button" class="btn-outline-sm" data-apagar="${esc(e.apelido)}" aria-label="Apagar o endereço ${esc(e.apelido)}">Apagar</button></span></span></li>`).join('')}</ul>` : '';
    box.querySelectorAll('[data-principal]').forEach(b => { b.onclick = async () => { const l = await enderecosConta('principalEndereco', { apelido: b.dataset.principal }); if (l) { daConta = l; desenharEnderecos(); avisarEnderecos(l); } }; });
    box.querySelectorAll('[data-apagar]').forEach(b => { b.onclick = async () => {
      if (!confirm(`Apagar o endereço "${b.dataset.apagar}" da sua conta Google? Ele sai de todas as lojas.`)) return;
      const l = await enderecosConta('apagarEndereco', { apelido: b.dataset.apagar });
      if (l) { daConta = l; desenharEnderecos(); avisarEnderecos(l); }
    }; });
  };
  desenharEnderecos();
  carregarCarteirinha(corpo.querySelector('#cc-carteirinha'), slug);
  corpo.querySelector('#cc-sair').onclick = async () => { await sair(); fechar(); showToast('Você saiu da conta.', 3000); if (aoSair) aoSair(); };
}
