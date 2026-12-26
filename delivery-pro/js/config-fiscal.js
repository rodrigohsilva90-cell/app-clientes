// ⚙ Configurações → 🧾 Nota fiscal (plano Pro, só o dono).
// 1) Perguntar CPF/CNPJ na finalização (cardápio online e caixa).
// 2) Emissão automática da NFC-e (Nota Fiscal Paulista): dados da empresa ficam no documento da loja (são públicos:
//    saem impressos na nota); CSC e chave do serviço de notas vão direto para o servidor, cifrados, e nunca voltam.
import { db, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg, chaveCfg, barraCfg, ligarCfg } from './ui.js';
import { cnpjValido, formatarDocumento, ligarMascaraDocumento, chamarFiscal } from './fiscal.js';
import { confirmarSenha } from './config-pix.js';
import { doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const REGIMES = [['simples', 'Simples Nacional'], ['mei', 'MEI'], ['normal', 'Regime normal (Lucro Presumido/Real)']];

export async function abrirConfigFiscal() {
  const f = (AppState.lojaDados && AppState.lojaDados.fiscal) || {};
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia dp-forma';
  overlay.innerHTML = `
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('🧾', 'Nota fiscal', 'CPF/CNPJ na nota e emissão automática da NFC-e.')}
      <div class="cfg-abas ap-abas" role="tablist">
        <button type="button" class="ativa" data-aba="cpf">1. CPF na nota</button>
        <button type="button" data-aba="nfce">2. Emitir NFC-e</button>
      </div>
      <div class="cfg-rolagem">
        <section data-painel="cpf">
          ${chaveCfg('pedirCpf', f.pedirCpf, 'Perguntar "CPF ou CNPJ na nota?"', 'Ao finalizar, no cardápio online e no caixa. É opcional para o cliente.')}
          <p class="cfg-dica-box">O número sai no comprovante e no pedido, para você emitir a nota. O comprovante do sistema <strong>não é nota fiscal</strong>: a Nota Fiscal Paulista só vale com a NFC-e autorizada pela Secretaria da Fazenda.</p>
        </section>
        <section data-painel="nfce" hidden>
          <p class="cfg-dica-box">Para o sistema emitir a nota sozinho, a loja precisa de: CNPJ e Inscrição Estadual, cadastro de emissor de NFC-e na Secretaria da Fazenda, certificado digital A1, o código CSC e um serviço de emissão de notas contratado. O seu contador ajuda com tudo isso.</p>
          ${chaveCfg('emissaoAtiva', f.emissaoAtiva, 'Ligar o botão "Emitir NFC-e"', 'No caixa e nos pedidos. Enquanto faltar algo, o botão avisa o que falta.')}
          <p class="cfg-secao">🏢 Empresa</p>
          <label>Razão social<input name="razaoSocial" maxlength="120" value="${esc(f.razaoSocial || '')}" /></label>
          <label>CNPJ da loja<input name="cnpj" inputmode="numeric" maxlength="18" value="${esc(f.cnpj ? formatarDocumento(f.cnpj) : '')}" /></label>
          <label>Inscrição estadual<input name="inscricaoEstadual" maxlength="20" value="${esc(f.inscricaoEstadual || '')}" /></label>
          <label>Regime tributário<select name="regimeTributario"><option value="">Escolha</option>${REGIMES.map(([v, t]) => `<option value="${v}" ${f.regimeTributario === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <p class="cfg-secao">⚙ Emissão</p>
          <span class="cfg-rot">Ambiente</span>
          <div class="cfg-opcoes coluna" role="radiogroup" aria-label="Ambiente">
            <label class="cfg-opcao"><input type="radio" name="ambienteSefaz" value="homologacao" ${f.ambienteSefaz !== 'producao' ? 'checked' : ''} /><span>🧪 Teste<small>Homologação: a nota não tem valor fiscal.</small></span></label>
            <label class="cfg-opcao"><input type="radio" name="ambienteSefaz" value="producao" ${f.ambienteSefaz === 'producao' ? 'checked' : ''} /><span>✅ Valendo<small>Produção: a nota vale de verdade.</small></span></label>
          </div>
          <label>Serviço de emissão de notas<select name="provedorFiscal" data-provedores><option value="">Carregando...</option></select></label>
          <div class="cfg-segredos">
            <strong>🔐 Chaves (ficam guardadas só no servidor)</strong>
            <p class="cfg-ajuda" data-status-chaves>Conferindo...</p>
            <label>ID do CSC<input name="cscId" autocomplete="off" placeholder="Deixe em branco para manter" /></label>
            <label>Código CSC (token)<input name="cscToken" type="password" autocomplete="new-password" placeholder="Deixe em branco para manter" /></label>
            <label>Chave do serviço de notas<input name="apiKey" type="password" autocomplete="new-password" placeholder="Deixe em branco para manter" /></label>
            <p class="cfg-ajuda">🛡️ Trocar uma chave pede a sua senha (ou a conta Google) de novo.</p>
          </div>
        </section>
      </div>
      ${barraCfg()}
    </form>`;
  document.body.appendChild(overlay);
  const form = overlay.querySelector('form');
  const irAba = (aba) => {
    overlay.querySelectorAll('[data-aba]').forEach(b => b.classList.toggle('ativa', b.dataset.aba === aba));
    overlay.querySelectorAll('[data-painel]').forEach(p => { p.hidden = p.dataset.painel !== aba; });
  };
  overlay.querySelectorAll('[data-aba]').forEach(b => { b.onclick = () => irAba(b.dataset.aba); });
  ligarMascaraDocumento(form.cnpj);

  const statusChaves = overlay.querySelector('[data-status-chaves]');
  const selProv = overlay.querySelector('[data-provedores]');
  const desenharProvedores = (lista) => {
    const opcoes = [['', lista.length ? 'Escolha' : 'Nenhum ligado ainda (fale com o suporte)'], ...lista.map(n => [n, n])];
    selProv.innerHTML = opcoes.map(([v, t]) => `<option value="${esc(v)}" ${f.provedorFiscal === v ? 'selected' : ''}>${esc(t)}</option>`).join('');
  };
  try {
    const s = await chamarFiscal(AppState.lojaId, { acao: 'statusConfig' });
    desenharProvedores(s.provedores || []);
    const sim = (b) => (b ? '✅ guardado' : '— falta');
    statusChaves.textContent = `ID do CSC: ${sim(s.cscId)} · Código CSC: ${sim(s.cscToken)} · Chave do serviço: ${sim(s.apiKey)}`;
  } catch (err) {
    desenharProvedores([]);
    statusChaves.textContent = `Não foi possível conferir as chaves agora (${err.message}).`;
  }

  const cfg = ligarCfg(overlay); // depois de carregar os serviços, para a lista não contar como mudança
  form.onsubmit = async (e) => {
    e.preventDefault();
    const cnpj = String(form.cnpj.value).replace(/\D/g, '');
    if (cnpj && !cnpjValido(cnpj)) { irAba('nfce'); form.cnpj.focus(); return showToast('CNPJ da loja inválido. Confira os números.'); }
    const fiscal = {
      pedirCpf: form.pedirCpf.checked,
      emissaoAtiva: form.emissaoAtiva.checked,
      razaoSocial: form.razaoSocial.value.trim().slice(0, 120),
      cnpj,
      inscricaoEstadual: form.inscricaoEstadual.value.replace(/[^\dA-Za-z]/g, '').slice(0, 20),
      regimeTributario: form.regimeTributario.value,
      ambienteSefaz: form.ambienteSefaz.value === 'producao' ? 'producao' : 'homologacao',
      provedorFiscal: selProv.value
    };
    const chaves = {};
    for (const k of ['cscId', 'cscToken', 'apiKey']) if (form[k].value.trim()) chaves[k] = form[k].value.trim();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      if (Object.keys(chaves).length) {
        if (!(await confirmarSenha())) { btn.disabled = false; return; }
        await chamarFiscal(AppState.lojaId, { acao: 'config', ...chaves });
      }
      await updateDoc(doc(db, 'lojas', AppState.lojaId), { fiscal });
      AppState.lojaDados.fiscal = fiscal;
      showToast(fiscal.pedirCpf ? '✅ Salvo! O CPF/CNPJ na nota já aparece no cardápio e no caixa.' : '✅ Salvo!');
      cfg.fechar(true);
    } catch (err) {
      console.error(err);
      showToast(err.message || 'Não foi possível salvar agora.', 6000);
      btn.disabled = false;
    }
  };
}
