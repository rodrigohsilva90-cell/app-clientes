// ⚙ Configurações → 🧾 Nota fiscal (plano Pro, só o dono).
// 1) Perguntar CPF/CNPJ na finalização (cardápio online e caixa).
// 2) Emissão automática da NFC-e (Nota Fiscal Paulista): dados da empresa ficam no documento da loja (são públicos:
//    saem impressos na nota); CSC e chave do serviço de notas vão direto para o servidor, cifrados, e nunca voltam.
import { db, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { cnpjValido, formatarDocumento, ligarMascaraDocumento, chamarFiscal } from './fiscal.js';
import { confirmarSenha } from './config-pix.js';
import { doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const REGIMES = [['simples', 'Simples Nacional'], ['mei', 'MEI'], ['normal', 'Regime normal (Lucro Presumido/Real)']];

export async function abrirConfigFiscal() {
  const f = (AppState.lojaDados && AppState.lojaDados.fiscal) || {};
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.innerHTML = `
    <form class="card gc-form" style="max-width:500px; width:100%; margin:0;" novalidate>
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h3>🧾 Nota fiscal</h3><button class="btn-outline-sm" type="button" data-fechar>✕</button>
      </div>

      <h4 class="gc-subtitulo">1. CPF/CNPJ na nota</h4>
      <label class="gc-check"><input type="checkbox" name="pedirCpf" ${f.pedirCpf ? 'checked' : ''} /> Perguntar "CPF ou CNPJ na nota?" ao finalizar</label>
      <p class="gc-dica">Aparece no cardápio online e no caixa. É opcional para o cliente. O número sai no comprovante e no pedido, para você emitir a nota.
        O comprovante do sistema <strong>não é nota fiscal</strong>: a Nota Fiscal Paulista só vale com a NFC-e autorizada pela Secretaria da Fazenda.</p>

      <h4 class="gc-subtitulo">2. Emissão automática (NFC-e)</h4>
      <p class="gc-dica">Para o sistema emitir a nota sozinho, a loja precisa de: CNPJ e Inscrição Estadual, cadastro de emissor de NFC-e na Secretaria da Fazenda, certificado digital A1, o código CSC e um serviço de emissão de notas contratado. O seu contador ajuda com tudo isso.</p>
      <label>Razão social<input name="razaoSocial" maxlength="120" value="${esc(f.razaoSocial || '')}" /></label>
      <label>CNPJ da loja<input name="cnpj" inputmode="numeric" maxlength="18" value="${esc(f.cnpj ? formatarDocumento(f.cnpj) : '')}" /></label>
      <label>Inscrição estadual<input name="inscricaoEstadual" maxlength="20" value="${esc(f.inscricaoEstadual || '')}" /></label>
      <label>Regime tributário<select name="regimeTributario"><option value="">Escolha</option>${REGIMES.map(([v, t]) => `<option value="${v}" ${f.regimeTributario === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>Ambiente<select name="ambienteSefaz">
        <option value="homologacao" ${f.ambienteSefaz !== 'producao' ? 'selected' : ''}>Teste (homologação, sem valor fiscal)</option>
        <option value="producao" ${f.ambienteSefaz === 'producao' ? 'selected' : ''}>Valendo (produção)</option>
      </select></label>
      <label>Serviço de emissão de notas<select name="provedorFiscal" data-provedores><option value="">Carregando...</option></select></label>

      <div class="cfg-segredos">
        <strong>🔐 Chaves (ficam guardadas só no servidor)</strong>
        <p class="gc-dica" data-status-chaves>Conferindo...</p>
        <label>ID do CSC<input name="cscId" autocomplete="off" placeholder="Deixe em branco para manter" /></label>
        <label>Código CSC (token)<input name="cscToken" type="password" autocomplete="new-password" placeholder="Deixe em branco para manter" /></label>
        <label>Chave do serviço de notas<input name="apiKey" type="password" autocomplete="new-password" placeholder="Deixe em branco para manter" /></label>
      </div>

      <label class="gc-check"><input type="checkbox" name="emissaoAtiva" ${f.emissaoAtiva ? 'checked' : ''} /> Ligar o botão "Emitir NFC-e" no caixa e nos pedidos</label>
      <p class="gc-dica">Enquanto faltar algo, o botão avisa o que falta e a loja continua emitindo a nota no sistema fiscal que já usa.</p>
      <button class="btn-primary" type="submit" style="margin-top:8px;">Salvar</button>
    </form>`;
  document.body.appendChild(overlay);
  const form = overlay.querySelector('form');
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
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

  form.onsubmit = async (e) => {
    e.preventDefault();
    const cnpj = String(form.cnpj.value).replace(/\D/g, '');
    if (cnpj && !cnpjValido(cnpj)) return showToast('CNPJ da loja inválido. Confira os números.');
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
      overlay.remove();
    } catch (err) {
      console.error(err);
      showToast(err.message || 'Não foi possível salvar agora.', 6000);
      btn.disabled = false;
    }
  };
}
