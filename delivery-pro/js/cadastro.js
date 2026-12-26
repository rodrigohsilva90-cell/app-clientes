// Cadastro do dono da loja (teste grátis de DIAS_TESTE dias, em plano.js).
// 1) cria o login (e-mail e senha escolhidos pelo dono) no Firebase Auth
// 2) o Worker confere o login e cria loja, link (slug), equipe e perfil de uma vez só
import { auth, showToast, esc } from './config.js';
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, GoogleAuthProvider, signInWithPopup } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { VERSAO_TERMOS } from './termos.js';
import { DIAS_TESTE } from './plano.js';

// "Pizzaria do Zé!" -> "pizzaria-do-ze"
export function sugerirSlug(texto) {
  return String(texto || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
}

const MENSAGENS_AUTH = {
  'auth/email-already-in-use': 'Esse e-mail já tem conta. Use "Entrar" ou outro e-mail.',
  'auth/invalid-email': 'E-mail inválido.',
  'auth/weak-password': 'A senha precisa ter pelo menos 6 caracteres.',
  'auth/operation-not-allowed': 'Cadastro por e-mail desativado no Firebase (Authentication → E-mail/senha).',
  'auth/invalid-credential': 'E-mail ou senha incorretos.',
  'auth/wrong-password': 'E-mail ou senha incorretos.',
  'auth/popup-blocked': 'O navegador bloqueou a janela do Google. Permita janelas (pop-ups) para este site e tente de novo.',
  'auth/account-exists-with-different-credential': 'Este e-mail já tem conta com senha. Entre com o e-mail e a senha (ou toque em "Esqueci minha senha").',
  'auth/unauthorized-domain': 'Entrar com Google ainda não foi liberado para este endereço. Use e-mail e senha por enquanto.',
  'auth/account-exists-with-different-credential': 'Esse e-mail já tem conta com outra forma de entrar. Use e-mail e senha.',
  'auth/network-request-failed': 'Sem internet. Confira a conexão e tente de novo.'
};
const MSG_GOOGLE_DESLIGADO = 'Entrar com Google ainda não foi ligado no sistema. Use e-mail e senha por enquanto.';

// Ícone "G" do Google (para o botão de entrar)
export const ICONE_GOOGLE = '<svg viewBox="0 0 48 48" aria-hidden="true" width="20" height="20"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

// Abre a janela do Google para escolher a conta. Devolve o usuário, ou null se a pessoa fechou a janela.
// Erros viram mensagens simples (lança Error com a mensagem pronta para mostrar).
export async function entrarComGoogle() {
  const prov = new GoogleAuthProvider();
  prov.setCustomParameters({ prompt: 'select_account' });
  try {
    auth.languageCode = 'pt-BR';
    const cred = await signInWithPopup(auth, prov);
    return cred.user;
  } catch (err) {
    if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'].includes(err && err.code)) return null;
    if (err && (err.code === 'auth/operation-not-allowed' || err.code === 'auth/configuration-not-found')) throw new Error(MSG_GOOGLE_DESLIGADO);
    throw new Error(MENSAGENS_AUTH[err && err.code] || 'Não foi possível entrar com o Google. Tente de novo.');
  }
}
const viaGoogle = (u) => Boolean(u && (u.providerData || []).some(p => p && p.providerId === 'google.com'));

// Representante comercial que indicou (link ?ref=..., válido por 30 dias)
function parceiroIndicacao() {
  try {
    const r = JSON.parse(localStorage.getItem('saas_parceiro_ref') || 'null');
    return r && r.expiraEm > Date.now() ? String(r.parceiroId).slice(0, 40) : null;
  } catch (_) { return null; }
}

// Cadastro em 2 passos: 1) a loja (tipo, nome, link, WhatsApp)  2) o acesso (Google ou e-mail e senha) + termos
export function abrirCadastroLoja() {
  const origem = window.location.origin.replace(/^https?:\/\//, '');
  const jaGoogle = viaGoogle(auth.currentUser) ? auth.currentUser : null; // entrou com Google e ainda não tem loja
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay lc-overlay';
  overlay.innerHTML = `
    <form class="lc-janela" novalidate role="dialog" aria-modal="true" aria-labelledby="lc-tit">
      <div class="lc-cab">
        <span class="lc-ic lc-ic-logo" aria-hidden="true" data-ic><img class="logo-rh-ic" src="/marca/icone-rh-64.png" alt="" width="32" height="32" /></span>
        <div><h3 id="lc-tit" data-tit>Criar minha loja</h3><small data-sub>${DIAS_TESTE} dias grátis · sem cartão de crédito</small></div>
        <button class="lc-x" type="button" data-fechar aria-label="Fechar">✕</button>
      </div>
      <div class="lc-passos" aria-hidden="true"><i class="on"></i><i data-p2></i></div>

      <div data-passo="1">
        <div class="lc-rot">O que você vende?</div>
        <div class="cad-tipos lc-tipos">
          <label class="cad-tipo"><input type="radio" name="tipo" value="gastronomia" checked /><span><b aria-hidden="true">🍕</b><strong>Comida</strong><small>Restaurante, lanchonete, pizzaria, açaí, marmita</small></span></label>
          <label class="cad-tipo"><input type="radio" name="tipo" value="varejo" /><span><b aria-hidden="true">🛍️</b><strong>Loja</strong><small>Roupa, sapato, mercadinho, farmácia, pet shop, presentes</small></span></label>
        </div>
        <label class="lc-rot" for="lc-nomeLoja">Nome da loja</label>
        <div class="lc-campo"><input id="lc-nomeLoja" name="nomeLoja" maxlength="60" required placeholder="Ex.: Pizzaria do Zé" /></div>
        <label class="lc-rot" for="lc-slug">Link do seu cardápio</label>
        <div class="cad-slug lc-slug"><span>${esc(origem)}/</span><input id="lc-slug" name="slug" maxlength="30" required placeholder="pizzaria-do-ze" /></div>
        <p class="lc-dica">É o link que você manda para os clientes. Só letras minúsculas, números e traço.</p>
        <label class="lc-rot" for="lc-whats">WhatsApp da loja (com DDD)</label>
        <div class="lc-campo"><span aria-hidden="true">📱</span><input id="lc-whats" name="whatsapp" type="tel" required placeholder="11999999999" autocomplete="tel" /></div>
        <button class="lc-btn" type="button" data-continuar>Continuar ➜</button>
      </div>

      <div data-passo="2" hidden>
        ${jaGoogle ? `<div class="lc-conta">${ICONE_GOOGLE}<span>Conta Google: <strong>${esc(jaGoogle.email || '')}</strong></span></div>` : `
        <button class="lc-google" type="button" data-google>${ICONE_GOOGLE}<span>Criar com minha conta Google</span></button>
        <div class="lc-ou">ou com e-mail e senha</div>`}
        <label class="lc-rot" for="lc-nomeDono">Seu nome</label>
        <div class="lc-campo"><input id="lc-nomeDono" name="nomeDono" maxlength="60" placeholder="Ex.: José da Silva" value="${esc(jaGoogle ? jaGoogle.displayName || '' : '')}" autocomplete="name" /></div>
        ${jaGoogle ? '' : `
        <label class="lc-rot" for="lc-email">Seu e-mail (para entrar no painel)</label>
        <div class="lc-campo"><span aria-hidden="true">✉️</span><input id="lc-email" name="email" type="email" autocomplete="username" placeholder="voce@email.com" /></div>
        <label class="lc-rot" for="lc-senha">Crie uma senha</label>
        <div class="lc-campo"><span aria-hidden="true">🔒</span><input id="lc-senha" name="senha" type="password" minlength="6" autocomplete="new-password" placeholder="Mínimo 6 letras ou números" /></div>`}
        <label class="lc-aceite"><input type="checkbox" name="aceite" /><i aria-hidden="true"></i><span>Li e aceito os <a href="/termos" target="_blank" rel="noopener">Termos de Uso</a> e a <a href="/privacidade" target="_blank" rel="noopener">Política de Privacidade</a>.</span></label>
        <div class="lc-duo">
          <button class="lc-btn lc-btn-cl" type="button" data-voltar>← Voltar</button>
          <button class="lc-btn lc-btn-verde" type="submit">Criar loja grátis</button>
        </div>
        <p class="lc-dica lc-centro">A plataforma é apenas a tecnologia; as vendas, a entrega e a equipe são da sua loja.</p>
      </div>
    </form>
  `;
  document.body.appendChild(overlay);
  const form = overlay.querySelector('form');
  const $ = (q) => overlay.querySelector(q);
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
  overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.remove(); });

  // Sugere o link a partir do nome da loja (até o dono mexer no campo)
  let slugEditado = false;
  form.nomeLoja.oninput = () => { if (!slugEditado) form.slug.value = sugerirSlug(form.nomeLoja.value); };
  form.slug.oninput = () => { slugEditado = true; form.slug.value = sugerirSlug(form.slug.value); };

  const irPara = (n) => {
    $('[data-passo="1"]').hidden = n !== 1;
    $('[data-passo="2"]').hidden = n !== 2;
    $('[data-p2]').classList.toggle('on', n === 2);
    $('[data-ic]').innerHTML = '<img class="logo-rh-ic" src="/marca/icone-rh-64.png" alt="" width="32" height="32" />';
    $('[data-tit]').textContent = n === 1 ? 'Criar minha loja' : 'Seu acesso';
    $('[data-sub]').textContent = n === 1 ? `${DIAS_TESTE} dias grátis · sem cartão de crédito` : `${form.nomeLoja.value.trim()} · ${sugerirSlug(form.slug.value)}`;
    form.scrollTop = 0;
    (n === 1 ? form.nomeLoja : (jaGoogle ? form.nomeDono : $('[data-google]'))).focus();
  };
  const passo1Ok = () => {
    if (form.nomeLoja.value.trim().length < 2) { showToast('Informe o nome da loja.'); form.nomeLoja.focus(); return false; }
    if (sugerirSlug(form.slug.value).length < 3) { showToast('O link do cardápio precisa ter pelo menos 3 letras.'); form.slug.focus(); return false; }
    if (form.whatsapp.value.replace(/\D/g, '').length < 10) { showToast('Informe o WhatsApp com DDD.'); form.whatsapp.focus(); return false; }
    return true;
  };
  $('[data-continuar]').onclick = () => { if (passo1Ok()) irPara(2); };
  $('[data-voltar]').onclick = () => irPara(1);
  // Enter no passo 1 avança em vez de tentar criar
  $('[data-passo="1"]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('[data-continuar]').click(); } });

  const dadosLoja = (nomeDono) => ({
    nomeDono,
    nomeLoja: form.nomeLoja.value.trim(),
    slug: sugerirSlug(form.slug.value),
    whatsapp: form.whatsapp.value.replace(/\D/g, ''),
    tipo: form.tipo.value === 'varejo' ? 'varejo' : 'gastronomia',
    parceiroRef: parceiroIndicacao(),
    aceiteTermos: form.aceite.checked ? VERSAO_TERMOS : null
  });
  const aceiteOk = () => {
    if (form.aceite.checked) return true;
    showToast('Para criar a loja, marque que leu e aceita os Termos de Uso e a Política de Privacidade.', 5000);
    return false;
  };
  const ocupado = (sim, texto) => {
    overlay.querySelectorAll('button').forEach(b => { if (!b.hasAttribute('data-fechar')) b.disabled = sim; });
    const btn = form.querySelector('button[type="submit"]');
    btn.textContent = sim ? (texto || 'Criando sua loja...') : 'Criar loja grátis';
  };
  // Manda os dados para o Worker criar a loja com a conta já logada
  const criarNoServidor = async (dados) => {
    const token = await auth.currentUser.getIdToken();
    const resp = await fetch('/api/lojas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(dados)
    });
    const r = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      showToast(r.erro || 'Não foi possível criar a loja. Tente novamente.', 6000);
      if (r.campo === 'slug') { irPara(1); form.slug.focus(); form.slug.select(); }
      return false;
    }
    showToast(r.jaExistia ? 'Você já tem uma loja. Abrindo o painel...' : '🎉 Loja criada! Abrindo seu painel...');
    window.location.href = `/${r.slug}/painel`;
    return true;
  };

  // Criar com Google: escolhe a conta, usa o nome do Google se o campo estiver vazio
  if ($('[data-google]')) $('[data-google]').onclick = async () => {
    if (!passo1Ok()) { irPara(1); return; }
    if (!aceiteOk()) return;
    ocupado(true, 'Abrindo o Google...');
    try {
      const u = viaGoogle(auth.currentUser) ? auth.currentUser : await entrarComGoogle();
      if (!u) return;
      const nome = form.nomeDono.value.trim() || String(u.displayName || '').trim() || String(u.email || '').split('@')[0];
      ocupado(true);
      await criarNoServidor(dadosLoja(nome.slice(0, 60)));
    } catch (err) {
      showToast(err.message || 'Não foi possível entrar com o Google.', 6000);
    } finally { ocupado(false); }
  };

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!passo1Ok()) { irPara(1); return; }
    const dados = dadosLoja(form.nomeDono.value.trim());
    if (dados.nomeDono.length < 2) { showToast('Informe seu nome.'); form.nomeDono.focus(); return; }
    if (jaGoogle) {
      if (!aceiteOk()) return;
      ocupado(true);
      try { await criarNoServidor(dados); } catch (err) { console.error(err); showToast('Erro ao criar a loja. Tente novamente.', 6000); } finally { ocupado(false); }
      return;
    }
    const email = form.email.value.trim();
    const senha = form.senha.value;
    if (!/^\S+@\S+\.\S+$/.test(email)) { showToast('Informe um e-mail válido.'); form.email.focus(); return; }
    if (senha.length < 6) { showToast('A senha precisa ter pelo menos 6 caracteres.'); form.senha.focus(); return; }
    if (!aceiteOk()) return;

    ocupado(true);
    try {
      // Se uma tentativa anterior já criou o login (ex.: link já usado), reaproveita
      if (!auth.currentUser || auth.currentUser.email !== email) {
        try {
          await createUserWithEmailAndPassword(auth, email, senha);
        } catch (err) {
          if (err.code === 'auth/email-already-in-use') {
            // Pode ser o próprio dono tentando de novo: entra com a senha informada
            await signInWithEmailAndPassword(auth, email, senha);
          } else throw err;
        }
      }
      await criarNoServidor(dados);
    } catch (err) {
      console.error(err);
      showToast(MENSAGENS_AUTH[err.code] || 'Erro ao criar a conta. Tente novamente.', 6000);
    } finally {
      ocupado(false);
    }
  };
  irPara(1);
}
