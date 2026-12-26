// Configurações fixas do caixa (só o dono): taxa estimada de pagamento, fundo de troco padrão, tolerância do fechamento,
// cartão/Pix às cegas, meta de tempo de entrega e limite de consumo interno. Ficam no documento da loja.
import { db, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg, barraCfg, ligarCfg } from './ui.js';
import { doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const paraTexto = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
function paraCentavos(t) {
  let s = String(t ?? '').replace(/R\$|\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

// foco: 'taxa' | 'meta' | 'fundo' | 'consumo' | 'tolerancia' (abre já com o campo selecionado, vindo do ⚙️ dos Indicadores)
export function abrirConfigCaixa(foco = null) {
  const l = AppState.lojaDados || {};
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia dp-forma';
  overlay.innerHTML = `
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('💰', 'Caixa e taxas', 'Valores usados no fechamento do caixa e nos Indicadores.')}
      <div class="cfg-rolagem">
        <p class="cfg-secao">💳 Pagamentos e troco</p>
        <label>Taxa média de pagamento (%)<input name="taxa" type="text" inputmode="decimal" value="${esc(String(Number(l.taxaPagamentoPct) || 0).replace('.', ','))}" placeholder="0" /></label>
        <p class="cfg-ajuda">Quanto a maquininha e o Pix/cartão online cobram, em média (ex.: 2,5). Usado para estimar o saldo líquido. Padrão: 0%.</p>
        <label>Fundo de troco padrão (R$)<input name="fundo" type="text" inputmode="decimal" value="${paraTexto(l.fundoTrocoPadraoCentavos)}" placeholder="0,00" /></label>
        <p class="cfg-ajuda">Valor sugerido ao abrir o caixa quando não houver fechamento anterior.</p>
        <p class="cfg-secao">🔐 Fechamento do caixa</p>
        <label>Tolerância de diferença no fechamento (R$)<input name="tolerancia" type="text" inputmode="decimal" value="${paraTexto(l.toleranciaCaixaCentavos)}" placeholder="0,00" /></label>
        <p class="cfg-ajuda">Diferença até esse valor (para mais ou para menos) fecha só com o PIN de quem fecha e fica anotada nas Exceções. Acima disso, precisa do PIN do supervisor (dono ou gerente). Padrão 0,00: qualquer diferença pede o supervisor. Máximo R$ 50,00.</p>
        <label class="cfg-check"><input name="cartaoPix" type="checkbox" ${l.contagemCartaoPix === false ? '' : 'checked'} /> Conferir cartão e Pix às cegas no fechamento</label>
        <p class="cfg-ajuda">Além do dinheiro da gaveta, quem fecha digita o total dos comprovantes de cartão e o Pix recebido antes de ver quanto deveria ter.</p>
        <p class="cfg-secao">👥 Equipe</p>
        <label class="cfg-check"><input name="balcaoCaixa" type="checkbox" ${l.balcaoAbreNoCaixa === false ? '' : 'checked'} /> Balcão entra direto no Modo Caixa</label>
        <p class="cfg-ajuda">Quem é do balcão (sem ser gerente) cai direto na tela do caixa ao entrar. Pedidos do site continuam no botão 🔔 Delivery do caixa. Ao sair do caixa, fica no painel.</p>
        <label>Limite de vale por pessoa (R$)<input name="limiteVale" type="text" inputmode="decimal" value="${paraTexto(l.limiteValeCentavos == null ? 30000 : l.limiteValeCentavos)}" placeholder="300,00" /></label>
        <p class="cfg-ajuda">Vale é pagar a alguém da equipe além do que ele já ganhou: fica devendo e é descontado sozinho dos próximos pagamentos. Só o dono dá vale (logado ou com o PIN do dono). Padrão R$ 300,00; 0,00 = não dá vale. Máximo R$ 5.000,00.</p>
        <p class="cfg-secao">🎯 Metas e limites</p>
        <label>Meta de tempo de entrega (minutos)<input name="meta" type="number" min="5" max="240" step="1" inputmode="numeric" value="${Number(l.metaTempoEntregaMin) || 45}" /></label>
        <label>Limite de consumo interno por turno (R$)<input name="consumo" type="text" inputmode="decimal" value="${paraTexto(l.limiteConsumoInternoCentavos)}" placeholder="0,00" /></label>
        <p class="cfg-ajuda">Acima disso o turno aparece na faixa de atenção dos Indicadores. Deixe 0,00 para comparar com a média.</p>
        <p class="cfg-dica-box">🔐 PIN do supervisor e caixas (CX1–CX8) ficam em ⚙ Configurações → <strong>PIN do dono</strong> e <strong>Configurar caixas</strong>.</p>
      </div>
      ${barraCfg()}
    </form>`;
  document.body.appendChild(overlay);
  const f = overlay.querySelector('form');
  const cfg = ligarCfg(overlay);
  const campo = { taxa: f.taxa, meta: f.meta, fundo: f.fundo, consumo: f.consumo, tolerancia: f.tolerancia }[foco];
  if (campo) { campo.focus(); campo.select && campo.select(); campo.closest('label').classList.add('cfg-destaque'); }
  f.onsubmit = async (e) => {
    e.preventDefault();
    const taxa = Number(String(f.taxa.value || '0').replace(',', '.'));
    if (!Number.isFinite(taxa) || taxa < 0 || taxa > 30) return showToast('Taxa inválida. Use um número entre 0 e 30.');
    const fundo = paraCentavos(f.fundo.value);
    const consumo = paraCentavos(f.consumo.value);
    if (fundo === null || consumo === null) return showToast('Valor inválido. Use o formato 100,00.');
    const tolerancia = paraCentavos(f.tolerancia.value);
    if (tolerancia === null || tolerancia > 5000) return showToast('Tolerância entre 0,00 e 50,00.');
    const limiteVale = paraCentavos(f.limiteVale.value);
    if (limiteVale === null || limiteVale > 500000) return showToast('Limite de vale entre 0,00 e 5.000,00.');
    const meta = Math.round(Number(f.meta.value) || 0);
    if (meta < 5 || meta > 240) return showToast('Meta de entrega entre 5 e 240 minutos.');
    const dados = { taxaPagamentoPct: Math.round(taxa * 100) / 100, fundoTrocoPadraoCentavos: fundo, metaTempoEntregaMin: meta, limiteConsumoInternoCentavos: consumo, toleranciaCaixaCentavos: tolerancia, contagemCartaoPix: f.cartaoPix.checked, limiteValeCentavos: limiteVale, balcaoAbreNoCaixa: f.balcaoCaixa.checked };
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId), dados);
      Object.assign(AppState.lojaDados, dados);
      showToast(`Salvo! Taxa ${String(dados.taxaPagamentoPct).replace('.', ',')}% · fundo padrão ${formatarCentavos(fundo)}.`);
      cfg.fechar(true);
      window.dispatchEvent(new CustomEvent('dp:config-caixa'));
    } catch (err) { console.error(err); showToast('Não foi possível salvar agora.'); btn.disabled = false; }
  };
}
