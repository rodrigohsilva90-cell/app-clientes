// Salão e mesas (plano Pro, só o dono): liga as mesas, quantas são, os 10% do garçom,
// a vantagem da mesa na fila da cozinha e os garçons do tablet (nome + PIN de 4 números).
// A configuração fica no documento da loja (campo salao). Os PINs ficam só no servidor.
import { db, auth, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg, chaveCfg, barraCfg, ligarCfg } from './ui.js';
import { qrSvg } from './qr.js';
import { recursoLiberado } from './plano.js';
import { doc, updateDoc, collection, getDocs } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

export async function apiMesa(corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo.');
  const r = await fetch('/api/mesa', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` },
    body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.erro || 'Não foi possível concluir. Tente de novo.'); e.status = r.status; throw e; }
  return d;
}

export function salaoDaLoja(loja) {
  const s = (loja && loja.salao) || {};
  const n = (v, d, min, max) => { const x = Math.round(Number(v)); return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : d; };
  // Mesas desligadas pelo Master (ou Essencial sem chave): o salão conta como desligado em todas as telas
  return { ativo: s.ativo === true && recursoLiberado(loja, 'mesas'), mesas: n(s.mesas, 10, 1, 99), taxaServico: s.taxaServico !== false, taxaPct: n(s.taxaPct, 10, 0, 20), prioridadeMin: n(s.prioridadeMin ?? 10, 10, 0, 15),
    divisaoTaxa: s.divisaoTaxa === 'caixinha' ? 'caixinha' : 'por_garcom',
    qrModo: s.qrModo === 'direto' || s.qrModo === 'desligado' ? s.qrModo : 'confirmar' };
}

export function abrirConfigSalao() {
  const s = salaoDaLoja(AppState.lojaDados);
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia dp-forma';
  overlay.innerHTML = `
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('🍽', 'Salão e mesas', 'O garçom lança no celular, a cozinha recebe e o caixa fecha a conta.')}
      <div class="cfg-rolagem">
        ${chaveCfg('ativo', s.ativo, 'Tenho salão com mesas', 'Mostra o botão 🍽 Mesas no painel.')}
        <div data-detalhes ${s.ativo ? '' : 'hidden'}>
          <label>Quantas mesas<input name="mesas" type="number" min="1" max="99" inputmode="numeric" value="${s.mesas}" /></label>
          ${chaveCfg('taxa', s.taxaServico, 'Cobrar 10% de serviço (garçom)', 'O dinheiro dos 10% fica na gaveta e vai para 💰 Equipe: a pagar. Sai do caixa só quando você pagar o garçom. O caixa pode tirar os 10% de uma mesa se o cliente pedir.')}
          <div data-divisao ${s.taxaServico ? '' : 'hidden'}>
            <p class="cfg-secao">🍽 Como dividir os 10%</p>
            <div class="cfg-opcoes coluna" role="radiogroup" aria-label="Como dividir os 10%">
              <label class="cfg-opcao"><input type="radio" name="divisaoTaxa" value="por_garcom" ${s.divisaoTaxa !== 'caixinha' ? 'checked' : ''} /><span>🧑 Cada garçom recebe o das suas mesas<small>Se dois garçons atenderam a mesma mesa, o 10% é dividido pelo que cada um lançou.</small></span></label>
              <label class="cfg-opcao"><input type="radio" name="divisaoTaxa" value="caixinha" ${s.divisaoTaxa === 'caixinha' ? 'checked' : ''} /><span>🫙 Caixinha para todos<small>O 10% de todas as mesas vai para uma caixinha, dividida em partes iguais entre os garçons no dia do pagamento.</small></span></label>
            </div>
            <p class="cfg-ajuda">A troca vale para as próximas contas. O que já foi guardado continua com quem estava.</p>
          </div>
          <label>Vantagem da mesa na fila da cozinha (minutos)<input name="prioridade" type="number" min="0" max="15" inputmode="numeric" value="${s.prioridadeMin}" /></label>
          <p class="cfg-ajuda">Ex.: 10 = uma rodada da mesa entra na fila como se tivesse chegado 10 minutos antes (o cliente está esperando sentado). 0 = sem vantagem.</p>
          <p class="cfg-secao">📲 Pedido pelo QR Code da mesa</p>
          <p class="cfg-ajuda">Cada mesa tem o seu QR Code. O cliente aponta a câmera, vê o cardápio e manda o pedido direto para a conta da mesa. Paga no fim, como sempre.</p>
          <div class="cfg-opcoes coluna" role="radiogroup" aria-label="Pedido pelo QR Code">
            <label class="cfg-opcao"><input type="radio" name="qrModo" value="confirmar" ${s.qrModo === 'confirmar' ? 'checked' : ''} /><span>✅ Garçom confirma antes (recomendado)<small>O pedido aparece no tablet com 📲. O garçom confirma e aí vai para a cozinha. Evita pedido de brincadeira.</small></span></label>
            <label class="cfg-opcao"><input type="radio" name="qrModo" value="direto" ${s.qrModo === 'direto' ? 'checked' : ''} /><span>⚡ Vai direto para a cozinha<small>Mais rápido. O 10% desses itens fica com o garçom que atende a mesa.</small></span></label>
            <label class="cfg-opcao"><input type="radio" name="qrModo" value="desligado" ${s.qrModo === 'desligado' ? 'checked' : ''} /><span>🚫 Desligado<small>O QR só mostra o cardápio. Os pedidos são feitos com o garçom.</small></span></label>
          </div>
          <div class="cfg-qr-botoes">
            <button type="button" class="btn-outline-sm" data-qr-imprimir>🖨 Imprimir QR das mesas</button>
            <button type="button" class="btn-outline-sm gc-perigo" data-qr-trocar>🔄 Trocar os códigos dos QR</button>
          </div>
          <p class="cfg-ajuda">Trocar os códigos: os QR antigos param de funcionar na hora (use se alguém levou foto do QR para fora). Depois imprima de novo.</p>
          <p class="cfg-secao">🧑‍🍳 Garçons do tablet</p>
          <p class="cfg-ajuda">Se vários garçons usam o mesmo aparelho, cadastre cada um com um PIN de 4 números. Na tela das mesas, cada um toca no nome e digita o PIN. Quem tem login próprio (⚙ Equipe → Garçom) não precisa. Cadastrar e tirar garçom vale na hora.</p>
          <div data-garcons><p class="cfg-ajuda">Carregando...</p></div>
          <div data-sem-sujo>
            <div class="cfg-add">
              <label class="cfg-rot" style="margin:0">Nome<input name="gnome" maxlength="40" placeholder="Ex.: João" autocomplete="off" /></label>
              <label class="cfg-rot" style="margin:0">PIN (4 números)<input name="gpin" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" data-sem-olho placeholder="••••" /></label>
            </div>
            <button type="button" class="btn-outline-sm" data-add-garcom>➕ Adicionar garçom</button>
          </div>
        </div>
      </div>
      ${barraCfg()}
    </form>`;
  document.body.appendChild(overlay);
  const f = overlay.querySelector('form');
  const cfg = ligarCfg(overlay);
  const fechar = () => cfg.fechar(true);
  f.ativo.onchange = () => { overlay.querySelector('[data-detalhes]').hidden = !f.ativo.checked; };
  f.taxa.addEventListener('change', () => { overlay.querySelector('[data-divisao]').hidden = !f.taxa.checked; });

  const caixaGarcons = overlay.querySelector('[data-garcons]');
  const carregarGarcons = async () => {
    try {
      const { garcons } = await apiMesa({ acao: 'garcons' });
      caixaGarcons.innerHTML = garcons.length ? garcons.map(g => `
        <div class="cfg-garcom"><span>🧑 ${esc(g.nome)}</span>
          <button type="button" class="btn-outline-sm" data-pin-garcom="${esc(g.id)}" data-nome="${esc(g.nome)}">Trocar PIN</button>
          <button type="button" class="btn-outline-sm gc-perigo" data-tirar-garcom="${esc(g.id)}" data-nome="${esc(g.nome)}">Tirar</button></div>`).join('')
        : '<p class="cfg-ajuda">Nenhum garçom de tablet cadastrado.</p>';
      caixaGarcons.querySelectorAll('[data-pin-garcom]').forEach(b => b.onclick = async () => {
        const pin = prompt(`Novo PIN de 4 números para ${b.dataset.nome}:`);
        if (pin === null) return;
        if (!/^\d{4}$/.test(pin.trim())) return showToast('O PIN precisa ter 4 números.');
        try { await apiMesa({ acao: 'garconSalvar', id: b.dataset.pinGarcom, nome: b.dataset.nome, pin: pin.trim() }); showToast('✅ PIN trocado.'); }
        catch (err) { showToast(err.message); }
      });
      caixaGarcons.querySelectorAll('[data-tirar-garcom]').forEach(b => b.onclick = async () => {
        if (!confirm(`Tirar ${b.dataset.nome} da lista de garçons do tablet?`)) return;
        try { await apiMesa({ acao: 'garconRemover', id: b.dataset.tirarGarcom }); carregarGarcons(); }
        catch (err) { showToast(err.message); }
      });
    } catch (err) {
      caixaGarcons.innerHTML = `<p class="cfg-ajuda">${esc(err.message)}</p>`;
    }
  };
  carregarGarcons();
  overlay.querySelector('[data-qr-imprimir]').onclick = async (e) => {
    if (!AppState.lojaDados.salao || !AppState.lojaDados.salao.ativo) return showToast('Salve com o salão ligado primeiro.');
    e.target.disabled = true;
    try { const d = await apiMesa({ acao: 'qrCodigos' }); await imprimirQrMesas(d.chaves, d.slug); }
    catch (err) { showToast(err.message); }
    e.target.disabled = false;
  };
  overlay.querySelector('[data-qr-trocar]').onclick = async (e) => {
    if (!confirm('Trocar os códigos de TODAS as mesas?\n\nOs QR Codes colados hoje param de funcionar na hora. Você vai precisar imprimir e colar os novos.')) return;
    e.target.disabled = true;
    try { await apiMesa({ acao: 'qrTrocar' }); showToast('🔄 Códigos trocados. Imprima os QR novos.', 6000); }
    catch (err) { showToast(err.message); }
    e.target.disabled = false;
  };
  overlay.querySelector('[data-add-garcom]').onclick = async (e) => {
    const nome = f.gnome.value.trim(), pin = f.gpin.value.trim();
    if (nome.length < 2) { showToast('Escreva o nome do garçom.'); return f.gnome.focus(); }
    if (!/^\d{4}$/.test(pin)) { showToast('O PIN precisa ter 4 números.'); return f.gpin.focus(); }
    e.target.disabled = true;
    try { await apiMesa({ acao: 'garconSalvar', nome, pin }); f.gnome.value = ''; f.gpin.value = ''; showToast(`✅ ${nome} cadastrado.`); carregarGarcons(); }
    catch (err) { showToast(err.message); }
    e.target.disabled = false;
  };

  f.onsubmit = async (e) => {
    e.preventDefault();
    const ativo = f.ativo.checked;
    const mesas = Math.round(Number(f.mesas.value));
    const prioridade = Math.round(Number(f.prioridade.value));
    if (ativo && (!Number.isInteger(mesas) || mesas < 1 || mesas > 99)) { showToast('Número de mesas entre 1 e 99.'); return f.mesas.focus(); }
    if (ativo && (!Number.isInteger(prioridade) || prioridade < 0 || prioridade > 15)) { showToast('Vantagem na cozinha entre 0 e 15 minutos.'); return f.prioridade.focus(); }
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      // Não deixa diminuir as mesas (nem desligar o salão) com mesa aberta além do novo número
      const abertas = (await getDocs(collection(db, 'lojas', AppState.lojaId, 'mesas'))).docs
        .map(d => d.data()).filter(m => m.status && m.status !== 'livre').map(m => Number(m.numero) || 0);
      const maior = abertas.length ? Math.max(...abertas) : 0;
      if (!ativo && abertas.length) { btn.disabled = false; return showToast(`Ainda tem ${abertas.length} mesa(s) aberta(s). Feche as contas antes de desligar o salão.`, 6000); }
      if (ativo && maior > mesas) { btn.disabled = false; return showToast(`A mesa ${String(maior).padStart(2, '0')} está aberta. Use pelo menos ${maior} mesas ou feche essa conta antes.`, 6000); }
      const salao = { ...(AppState.lojaDados.salao || {}), ativo, ...(ativo ? { mesas, taxaServico: f.taxa.checked, taxaPct: 10, prioridadeMin: prioridade, divisaoTaxa: f.divisaoTaxa.value === 'caixinha' ? 'caixinha' : 'por_garcom', qrModo: ['confirmar', 'direto', 'desligado'].includes(f.qrModo.value) ? f.qrModo.value : 'confirmar' } : {}) };
      const mudouLigado = Boolean(AppState.lojaDados.salao && AppState.lojaDados.salao.ativo) !== ativo;
      await updateDoc(doc(db, 'lojas', AppState.lojaId), { salao });
      AppState.lojaDados.salao = salao;
      showToast(ativo ? `✅ Salão ligado: ${mesas} mesas${f.taxa.checked ? ' · 10% do garçom' : ''}.` : 'Salão desligado.');
      fechar();
      if (mudouLigado) setTimeout(() => location.reload(), 1200); // mostra/esconde o botão 🍽 Mesas
    } catch (err) { console.error(err); showToast('Não foi possível salvar agora.'); btn.disabled = false; }
  };
}

// Folha para imprimir: um cartão por mesa (recorte e cole). Cada QR leva o código secreto daquela mesa.
export async function imprimirQrMesas(chaves, slug) {
  const l = AppState.lojaDados || {};
  const s = slug || l.slug || AppState.slug || '';
  const cor = /^#[0-9a-f]{6}$/i.test(l.corPrimaria || '') ? l.corPrimaria : '#ea1d2c';
  const nums = Object.keys(chaves || {}).sort();
  const w = window.open('', '_blank');
  if (!w) return showToast('Libere as janelas (pop-up) para imprimir.');
  w.document.write('<p style="font-family:sans-serif">Gerando os QR Codes...</p>');
  const cartoes = [];
  for (const n of nums) {
    const link = `${window.location.origin}/${encodeURIComponent(s)}?mesa=${n}&k=${encodeURIComponent(chaves[n])}`;
    cartoes.push(`<div class="c"><strong>${esc(l.nome || '')}</strong><b>Mesa ${n}</b><div class="q">${await qrSvg(link, 6)}</div><span>📲 Aponte a câmera e peça pelo celular</span><small>A conta fica na mesa. Paga no fim.</small></div>`);
  }
  w.document.open();
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>QR das mesas</title><style>
    body{font-family:system-ui,sans-serif;margin:0;padding:12px}
    .g{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
    .c{border:3px solid ${cor};border-radius:16px;padding:12px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:4px;break-inside:avoid;page-break-inside:avoid}
    .c strong{font-size:15px}.c b{font-size:30px;color:${cor}}.q svg{width:190px;height:190px}.c span{font-size:14px}.c small{color:#555}
  </style></head><body><div class="g">${cartoes.join('')}</div><script>setTimeout(function(){window.print()},500)<\/script></body></html>`);
  w.document.close();
}
