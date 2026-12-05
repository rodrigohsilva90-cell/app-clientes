// Configurações fixas do caixa (só o dono): taxa estimada de pagamento, fundo de troco padrão,
// meta de tempo de entrega e limite de consumo interno. Ficam no documento da loja.
import { db, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const paraTexto = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
function paraCentavos(t) {
  let s = String(t ?? '').replace(/R\$|\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

// foco: 'taxa' | 'meta' | 'fundo' | 'consumo' (abre já com o campo selecionado, vindo do ⚙️ dos Indicadores)
export function abrirConfigCaixa(foco = null) {
  const l = AppState.lojaDados || {};
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.innerHTML = `
    <form class="card gc-form" style="max-width:440px; width:100%; margin:0;" novalidate>
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h3>💰 Caixa e taxas</h3><button class="btn-outline-sm" type="button" data-fechar>✕</button>
      </div>
      <p class="gc-dica">Valores fixos usados no fechamento de caixa e na aba Indicadores.</p>
      <label>Taxa média de pagamento (%)<input name="taxa" type="text" inputmode="decimal" value="${esc(String(Number(l.taxaPagamentoPct) || 0).replace('.', ','))}" placeholder="0" /></label>
      <p class="gc-dica" style="margin-top:-4px;">Quanto a maquininha e o Pix/cartão online cobram, em média (ex.: 2,5). Usado para estimar o saldo líquido. Padrão: 0%.</p>
      <label>Fundo de troco padrão (R$)<input name="fundo" type="text" inputmode="decimal" value="${paraTexto(l.fundoTrocoPadraoCentavos)}" placeholder="0,00" /></label>
      <p class="gc-dica" style="margin-top:-4px;">Valor sugerido ao abrir o caixa quando não houver fechamento anterior.</p>
      <label>Meta de tempo de entrega (minutos)<input name="meta" type="number" min="5" max="240" step="1" inputmode="numeric" value="${Number(l.metaTempoEntregaMin) || 45}" /></label>
      <label>Limite de consumo interno por turno (R$)<input name="consumo" type="text" inputmode="decimal" value="${paraTexto(l.limiteConsumoInternoCentavos)}" placeholder="0,00" /></label>
      <p class="gc-dica" style="margin-top:-4px;">Acima disso o turno aparece na faixa de atenção dos Indicadores. Deixe 0,00 para comparar com a média.</p>
      <p class="gc-dica">PIN do supervisor e caixas (CX1–CX8) ficam em ⚙ Configurações → 🔐 PIN do dono e ⚙ Configurar caixas.</p>
      <button class="btn-primary" type="submit" style="margin-top:8px;">Salvar</button>
    </form>`;
  document.body.appendChild(overlay);
  const f = overlay.querySelector('form');
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
  const campo = { taxa: f.taxa, meta: f.meta, fundo: f.fundo, consumo: f.consumo }[foco];
  if (campo) { campo.focus(); campo.select && campo.select(); campo.closest('label').classList.add('cfg-destaque'); }
  f.onsubmit = async (e) => {
    e.preventDefault();
    const taxa = Number(String(f.taxa.value || '0').replace(',', '.'));
    if (!Number.isFinite(taxa) || taxa < 0 || taxa > 30) return showToast('Taxa inválida. Use um número entre 0 e 30.');
    const fundo = paraCentavos(f.fundo.value);
    const consumo = paraCentavos(f.consumo.value);
    if (fundo === null || consumo === null) return showToast('Valor inválido. Use o formato 100,00.');
    const meta = Math.round(Number(f.meta.value) || 0);
    if (meta < 5 || meta > 240) return showToast('Meta de entrega entre 5 e 240 minutos.');
    const dados = { taxaPagamentoPct: Math.round(taxa * 100) / 100, fundoTrocoPadraoCentavos: fundo, metaTempoEntregaMin: meta, limiteConsumoInternoCentavos: consumo };
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId), dados);
      Object.assign(AppState.lojaDados, dados);
      showToast(`Salvo! Taxa ${String(dados.taxaPagamentoPct).replace('.', ',')}% · fundo padrão ${formatarCentavos(fundo)}.`);
      overlay.remove();
      window.dispatchEvent(new CustomEvent('dp:config-caixa'));
    } catch (err) { console.error(err); showToast('Não foi possível salvar agora.'); btn.disabled = false; }
  };
}
