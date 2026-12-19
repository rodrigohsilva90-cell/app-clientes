// Painel do dono: conectar a conta Mercado Pago da loja para o Pix automático.
// O Access Token vai direto para o Worker (guardado criptografado); o navegador nunca o lê de volta.
import { auth, db, showToast, esc } from './config.js';
import { doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { AppState } from './router.js';
import { cabecalhoCfg, chaveCfg } from './ui.js';
import { EmailAuthProvider, reauthenticateWithCredential, GoogleAuthProvider, reauthenticateWithPopup } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';

// Antigolpe: pede a senha do dono de novo antes de trocar/desligar a conta que recebe o Pix.
// Quem entrou com o Google não tem senha no app: confirma escolhendo a MESMA conta Google na janela do Google
// (isso também renova a hora do login que o servidor confere, até 5 min).
export function confirmarSenha() {
  const u = auth.currentUser;
  const provs = (u?.providerData || []).map(p => p && p.providerId);
  const temSenha = provs.includes('password');
  const temGoogle = provs.includes('google.com');
  return new Promise((resolver) => {
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.innerHTML = `<form class="card" style="max-width:380px; width:100%; margin:0;" novalidate>
      <h3>🔐 ${temSenha ? 'Confirme sua senha' : 'Confirme que é você'}</h3>
      <p class="gc-dica">Para proteger o seu dinheiro, mexer na conta que recebe o Pix pede ${temSenha ? 'a senha de novo' : 'para confirmar sua conta Google de novo'}.</p>
      ${temSenha ? `<label style="display:block; margin-top:8px;">Senha de ${esc(u?.email || 'acesso')}
        <input name="senha" type="password" autocomplete="current-password" style="width:100%; padding:10px; margin-top:4px;" /></label>` : ''}
      <p class="gc-dica" data-erro style="color:var(--dp-alerta);"></p>
      ${temSenha ? '<button class="btn-primary" type="submit" style="width:100%;">Confirmar</button>' : ''}
      ${temGoogle ? `<button class="${temSenha ? 'btn-outline' : 'btn-primary'}" type="button" data-google style="width:100%; margin-top:8px;">${temSenha ? 'Ou confirmar' : 'Confirmar'} com o Google (${esc(u?.email || '')})</button>` : ''}
      <button class="btn-outline-sm" type="button" data-cancelar style="width:100%; margin-top:8px;">Cancelar</button>
    </form>`;
    document.body.appendChild(ov);
    const f = ov.querySelector('form');
    const erro = (t) => { f.querySelector('[data-erro]').textContent = t; };
    if (temSenha) f.senha.focus();
    const sair = (ok) => { ov.remove(); resolver(ok); };
    ov.querySelector('[data-cancelar]').onclick = () => sair(false);
    const btnGoogle = ov.querySelector('[data-google]');
    if (btnGoogle) btnGoogle.onclick = async () => {
      btnGoogle.disabled = true; erro('');
      try {
        const prov = new GoogleAuthProvider();
        prov.setCustomParameters({ prompt: 'select_account', login_hint: u?.email || '' });
        auth.languageCode = 'pt-BR';
        await reauthenticateWithPopup(auth.currentUser, prov);
        await auth.currentUser.getIdToken(true); // token novo, com a hora do login atualizada
        sair(true);
      } catch (err) {
        const c = (err && err.code) || '';
        erro(/popup-closed|cancelled-popup|user-cancelled/.test(c) ? 'A janela do Google foi fechada. Toque de novo para confirmar.'
          : /user-mismatch/.test(c) ? `Escolha a mesma conta Google que você usa no app (${u?.email || ''}).`
          : /popup-blocked/.test(c) ? 'O navegador bloqueou a janela do Google. Libere as janelas (pop-ups) deste site e tente de novo.'
          : /too-many/.test(c) ? 'Muitas tentativas. Espere alguns minutos.'
          : /network/.test(c) ? 'Sem internet. Tente de novo.'
          : 'Não foi possível confirmar com o Google. Tente de novo.');
        btnGoogle.disabled = false;
      }
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!temSenha) return;
      const btn = f.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        await reauthenticateWithCredential(auth.currentUser, EmailAuthProvider.credential(auth.currentUser.email, f.senha.value));
        await auth.currentUser.getIdToken(true); // token novo, com a hora do login atualizada
        sair(true);
      } catch (err) {
        erro(/wrong-password|invalid-credential|invalid-login/.test(err.code || '') ? 'Senha errada.' : /too-many/.test(err.code || '') ? 'Muitas tentativas. Espere alguns minutos.' : 'Não foi possível confirmar. Tente de novo.');
        f.senha.value = ''; btn.disabled = false;
      }
    };
  });
}

async function chamar(corpo, jaConfirmou = false) {
  if (!jaConfirmou && (corpo.acao === 'salvar' || corpo.acao === 'desligar')) {
    if (!(await confirmarSenha())) throw new Error('Cancelado.');
    jaConfirmou = true;
  }
  const token = await auth.currentUser.getIdToken();
  const r = await fetch('/api/mp/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível concluir.');
  return d;
}

export async function abrirConfigPix() {
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.innerHTML = `
    <div class="card cfg-janela">
      ${cabecalhoCfg('💳', 'Pix automático e cartão online', 'O cliente paga na hora (QR do Pix ou cartão de crédito) e o dinheiro cai no seu Mercado Pago.')}
      <div class="cfg-rolagem"><div id="pix-conteudo"><p class="cfg-ajuda">Carregando...</p></div></div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
  const box = overlay.querySelector('#pix-conteudo');

  const desenhar = (st) => {
    const at = AppState.lojaDados.antiTrote || { ativo: false, limiteCentavos: 8000 };
    if (st.conectado) {
      box.innerHTML = `
        <div class="pix-ok">✅ <strong>Pix automático ligado</strong><span>Conta: ${esc(st.conta || 'Mercado Pago')}</span></div>
        <p class="gc-dica">O cliente que escolhe Pix recebe o QR Code na hora. O pedido só aparece no balcão (com campainha) <strong>depois de pago</strong>, e o dinheiro cai na sua conta Mercado Pago. Se o cliente não pagar em 30 minutos, o pedido é cancelado sozinho.</p>
        <div class="cfg-bloco">
          <p class="cfg-secao" style="margin-top:12px;">🛡️ Proteção contra trote</p>
          ${chaveCfg('', at.ativo, 'Pix antes na 1ª compra', 'Na primeira compra de um WhatsApp novo, entregas a partir do valor abaixo só podem ser pagas pelo Pix antes.', 'id="at-ativo"')}
          <label>A partir de (R$)<input type="text" inputmode="decimal" id="at-limite" value="${((Number(at.limiteCentavos) || 8000) / 100).toFixed(2).replace('.', ',')}" /></label>
          <p class="cfg-ajuda">Cliente que já comprou antes continua podendo pagar na entrega. Retirada no balcão não é afetada.</p>
          <button class="btn-primary" type="button" id="at-salvar" style="margin-top:10px;">💾 Salvar proteção</button>
        </div>
        <div class="cfg-bloco">
          <p class="cfg-secao" style="margin-top:12px;">💳 Cartão de crédito online</p>
          ${chaveCfg('', st.cartaoOnline, 'Aceitar cartão de crédito no site', 'O cliente paga à vista no crédito na hora do pedido, pela mesma conta Mercado Pago do Pix. O pedido chega no balcão já pago.', 'id="ct-ativo"')}
          <label for="ct-chave">Public Key (chave pública) de produção</label>
          <input id="ct-chave" type="text" autocomplete="off" spellcheck="false" placeholder="APP_USR-..." value="${esc(st.chavePublica || '')}" />
          <p class="cfg-ajuda">No Mercado Pago (mercadopago.com.br/developers), abra a <strong>mesma aplicação</strong> do Access Token → <strong>Credenciais de produção</strong> e copie a <strong>Public Key</strong>. Ela não é segredo: aparece na página do cliente.</p>
          <p class="cfg-ajuda">A taxa do cartão e o prazo para o dinheiro cair são os do Mercado Pago (veja no app deles). Pedido cancelado: devolva no cartão em Relatórios › Exceções.</p>
          <button class="btn-primary" type="button" id="ct-salvar" style="margin-top:10px;">💾 Salvar cartão online</button>
        </div>
        <div class="cfg-acoes">
          <button class="btn-outline-sm" type="button" id="pix-trocar">🔁 Trocar conta / token</button>
          <button class="btn-outline-sm gc-perigo" type="button" id="pix-desligar">Desligar Pix automático</button>
        </div>`;
      box.querySelector('#at-salvar').onclick = async (e) => {
        const n = Number(String(box.querySelector('#at-limite').value).replace(/R\$|\s/g, '').replace(/\./g, '').replace(',', '.'));
        if (!Number.isFinite(n) || n < 1 || n > 100000) { showToast('Valor inválido. Ex.: 80,00'); return; }
        const antiTrote = { ativo: box.querySelector('#at-ativo').checked, limiteCentavos: Math.round(n * 100) };
        e.target.disabled = true;
        try { await updateDoc(doc(db, 'lojas', AppState.lojaId), { antiTrote }); AppState.lojaDados.antiTrote = antiTrote; showToast(antiTrote.ativo ? '🛡️ Proteção contra trote ligada.' : 'Proteção contra trote desligada.'); }
        catch (err) { console.error(err); showToast('Não foi possível salvar.'); }
        e.target.disabled = false;
      };
      box.querySelector('#ct-salvar').onclick = async (e) => {
        const ativo = box.querySelector('#ct-ativo').checked;
        const chavePublica = box.querySelector('#ct-chave').value.trim();
        if (ativo && !/^(APP_USR|TEST)-[0-9a-f-]{36}$/.test(chavePublica)) { showToast('Cole a Public Key (começa com APP_USR-).', 6000); return; }
        e.target.disabled = true;
        try {
          const resp = await chamar({ acao: 'cartao', ativo, chavePublica });
          AppState.lojaDados.cartaoOnline = ativo;
          if (ativo) AppState.lojaDados.mpPublicKey = chavePublica;
          st.cartaoOnline = ativo; st.chavePublica = chavePublica;
          showToast(!ativo ? 'Cartão online desligado.'
            : resp.chaveConferida ? '💳 Cartão online ligado! A Public Key confere com a sua conta. Faça um pedido de teste.'
            : '💳 Cartão online ligado, mas o Mercado Pago não respondeu à conferência da Public Key agora. Faça um pedido de teste antes de divulgar.', 8000);
        } catch (err) { showToast(err.message, 6000); }
        e.target.disabled = false;
      };
      box.querySelector('#pix-trocar').onclick = () => desenhar({ conectado: false, trocando: true });
      box.querySelector('#pix-desligar').onclick = async () => {
        if (!confirm(`Desligar o Pix automático? O Pix volta a ser combinado na entrega.${st.cartaoOnline ? ' O cartão online também desliga.' : ''}`)) return;
        try { await chamar({ acao: 'desligar' }); AppState.lojaDados.pixOnline = false; AppState.lojaDados.cartaoOnline = false; showToast('Pix automático desligado.'); desenhar({ conectado: false }); }
        catch (err) { showToast(err.message); }
      };
      return;
    }
    box.innerHTML = `
      <p class="cfg-dica-box">Com o Pix automático, o cliente paga pelo QR Code na hora do pedido e o dinheiro cai <strong>direto na sua conta Mercado Pago</strong>. Sem conferir comprovante: o sistema confirma sozinho. A taxa é a do Mercado Pago para Pix (veja no app deles).</p>
      <p class="cfg-secao">Como ligar (4 passos)</p>
      <ol class="pix-passos cfg-passos">
        <li>Entre em <strong>mercadopago.com.br/developers</strong> com a conta que vai receber (pelo computador é mais fácil).</li>
        <li>Toque em <strong>"Suas integrações"</strong> → <strong>"Criar aplicação"</strong>. Dê um nome (ex: Delivery da loja) e escolha <strong>"Pagamentos online"</strong> / <strong>Checkout Transparente</strong>.</li>
        <li>Dentro da aplicação, abra <strong>"Credenciais de produção"</strong> (pode pedir para ativar: preencha o ramo da loja e confirme).</li>
        <li>Copie o <strong>Access Token</strong> (começa com <code>APP_USR-</code>) e cole aqui embaixo.</li>
      </ol>
      <label for="pix-token">Access Token de produção</label>
      <input id="pix-token" type="password" autocomplete="off" placeholder="APP_USR-..." />
      <p class="cfg-dica-box">🔒 O token fica guardado criptografado no servidor e nunca mais aparece na tela. Não mande esse código para ninguém.</p>
      <button class="btn-primary" type="button" id="pix-salvar" style="width:100%; min-height:48px; margin-top:12px;">Conectar Mercado Pago</button>`;
    box.querySelector('#pix-salvar').onclick = async (e) => {
      const btn = e.currentTarget;
      const token = box.querySelector('#pix-token').value.trim();
      if (!token) { showToast('Cole o Access Token.'); return; }
      btn.disabled = true; btn.textContent = 'Conferindo com o Mercado Pago...';
      try {
        const r = await chamar({ acao: 'salvar', token });
        AppState.lojaDados.pixOnline = true;
        showToast('Pix automático ligado! 🎉');
        desenhar({ conectado: true, conta: r.conta });
      } catch (err) {
        showToast(err.message, 6000);
        btn.disabled = false; btn.textContent = 'Conectar Mercado Pago';
      }
    };
  };

  try { desenhar(await chamar({ acao: 'status' })); }
  catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; }
}
