// App do motoboy: abas de dinheiro (💰 Hoje e 🧾 Acerto).
// Os dados vêm do servidor (/api/motoboy/turno), porque o motoboy não pode ler pedidos já concluídos direto do banco.
import { formatarCentavos, esc } from './config.js';
import { skeleton, estadoVazio } from './ui.js';

// Dia de trabalho no fuso de São Paulo (AAAA-MM-DD), igual ao "dataOperacional" gravado no pedido
export function hojeSP(data = new Date()) {
  return data.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  box.querySelector('[data-meta-pessoal]')?.addEventListener('click', () => {
    let atual = '';
    try { atual = localStorage.getItem('motoboy_meta_pessoal') || ''; } catch (_) {}
    const r = prompt('Quantas entregas você quer fazer por dia?\n(Deixe vazio ou 0 para tirar a meta)', atual);
    if (r === null) return;
    const n = Math.max(0, Math.min(200, Math.round(Number(String(r).replace(',', '.')) || 0)));
    try { if (n) localStorage.setItem('motoboy_meta_pessoal', String(n)); else localStorage.removeItem('motoboy_meta_pessoal'); } catch (_) {}
    desenharHoje(box, e, val);
  });
}

const hora = (t) => (t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '');
const dataCurta = (t) => (t ? new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }) : '');

// Etiqueta de cada corrida: cinza = Em rota · amarelo = Entregue, a receber · verde = Pago
function selo(c, val) {
  if (c.etapa === 'em_rota') return '<span class="mf-selo mf-rota">🛵 Em rota</span>';
  if (c.etapa === 'pago') return `<span class="mf-selo mf-pago">✅ Pago ${val(c.repasseCentavos)}</span>`;
  return `<span class="mf-selo mf-receber">Entregue — ${val(c.repasseCentavos)} a receber</span>`;
}

// 💰 Aba Hoje: tudo o que o motoboy levou hoje, da mais recente para a mais antiga
export function desenharHoje(box, e, val = formatarCentavos) {
  if (!box) return;
  if (!e) { box.innerHTML = skeleton(3, { blocos: 1 }); return; }
  const lista = Array.isArray(e.hojeLista) ? e.hojeLista : [];
  const soma = (etapa) => lista.filter(c => c.etapa === etapa && !c.cancelado).reduce((a, c) => a + (Number(c.repasseCentavos) || 0), 0);
  const entregues = lista.filter(c => c.etapa !== 'em_rota' && !c.cancelado && !c.ocorrencia).length;
  const dia = e.hoje ? e.hoje.split('-').reverse().join('/') : '';
  // Ganhos de hoje + meta do dia (v276)
  const ganhos = Number(e.ganhosHojeCentavos) || (soma('a_receber') + soma('pago'));
  const metaLoja = Number(e.meta) || 0;
  let metaPessoal = 0;
  try { metaPessoal = Math.max(0, Math.round(Number(localStorage.getItem('motoboy_meta_pessoal')) || 0)); } catch (_) {}
  const meta = metaLoja || metaPessoal;
  const pct = meta ? Math.min(100, Math.round((entregues / meta) * 100)) : 0;
  const faltam = meta ? Math.max(0, meta - entregues) : 0;
  const media = entregues ? Math.round((soma('a_receber') + soma('pago')) / entregues) : 0;
  let celebrou = false;
  try {
    const chave = 'motoboy_meta_batida_' + (e.hoje || '');
    celebrou = Boolean(meta && entregues >= meta && localStorage.getItem(chave) !== '1');
    if (celebrou) localStorage.setItem(chave, '1');
  } catch (_) {}
  const htmlMeta = meta ? `
    <div class="mf-meta">
      <div class="mf-meta-topo"><span>🎯 Meta de hoje${metaLoja ? ' (da loja)' : ' (sua)'}</span><strong>${entregues} / ${meta} entregas</strong></div>
      <div class="mf-meta-barra" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div style="width:${pct}%"></div></div>
      <small>${faltam === 0
        ? (metaLoja ? `🎉 Meta batida! Bônus de ${val(e.bonusMetaCentavos)} garantido.` : '🎉 Meta batida! Você mandou bem hoje.')
        : `Faltam <strong>${faltam} entrega${faltam > 1 ? 's' : ''}</strong>${metaLoja ? ` para o bônus de ${val(e.bonusMetaCentavos)}` : ''}${media ? ` · no seu ritmo de hoje, uns ${val(media * faltam)} a mais` : ''}`}</small>
      ${metaLoja ? '' : '<button type="button" class="mb-link" data-meta-pessoal>✏️ Mudar minha meta</button>'}
    </div>` : `
    <div class="mf-meta mf-meta-vazia">
      <small>🎯 Defina uma meta de entregas para hoje e acompanhe aqui.</small>
      <button type="button" class="btn-outline-sm" data-meta-pessoal>Definir minha meta</button>
    </div>`;
  box.innerHTML = `
    ${celebrou ? '<div class="mf-celebra" role="status">🎉🎉 Meta de hoje batida! 🎉🎉</div>' : ''}
    <div class="mf-ganhos">
      <small>💰 Ganhos de hoje</small>
      <strong>${val(ganhos)}</strong>
      <span>${entregues} entrega${entregues === 1 ? '' : 's'}${Number(e.diariaHojeCentavos) ? ` · diária ${val(e.diariaHojeCentavos)}` : ''}${Number(e.bonusHojeCentavos) ? ` · bônus ${val(e.bonusHojeCentavos)}` : ''}${media ? ` · média ${val(media)} por entrega` : ''}</span>
    </div>
    ${htmlMeta}
    <div class="mf-resumo">
      <div><small>Entregas hoje</small><strong>${entregues}</strong></div>
      <div class="mf-receber-box"><small>A receber</small><strong>${val(soma('a_receber'))}</strong></div>
      <div class="mf-pago-box"><small>Já pago</small><strong>${val(soma('pago'))}</strong></div>
    </div>
    <p class="gc-dica">Dia ${esc(dia)} (horário de Brasília). Diária e bônus da meta aparecem na aba 🧾 Acerto.</p>
    ${lista.length ? lista.map(c => `<div class="mf-linha${c.cancelado ? ' mf-cancelado' : ''}">
      <div><strong>#${esc(c.numero || '')}</strong> ${esc(c.bairro || '')}
        <small>${[c.km ? `${String(c.km).replace('.', ',')} km` : '', c.saiuEm ? 'saiu ' + hora(c.saiuEm) : '', c.em ? (c.cancelado ? 'cancelado ' : c.ocorrencia ? '↩️ cliente não recebeu ' : 'entregue ') + hora(c.em) : '', c.parada ? 'parada extra' : ''].filter(Boolean).join(' · ')}</small>
        ${c.legado ? '<span class="mf-legado" title="Pedido antigo, sem o valor gravado: usamos a taxa de entrega">Legado</span>' : ''}
        ${c.disputa ? '<span class="mf-legado">⚠️ Em conferência</span>' : ''}
      </div>
      ${selo(c, val)}
    </div>`).join('') : estadoVazio({ icone: 'rota', titulo: 'Nenhuma corrida hoje ainda', texto: 'Pegue uma na aba 📦 Assumir entrega.' })}`;
}

// 🧾 Aba Acerto: histórico do que já foi pago (soma do mês + últimos acertos)
export function htmlHistoricoPago(e, val = formatarCentavos) {
  const lista = (e && e.acertosRecentes) || [];
  return `<details class="mb-extrato"><summary>📜 Já recebido (${val((e && e.recebidoMesCentavos) || 0)} no mês)</summary>
    ${e && e.pagoHistorico && e.pagoHistorico.corridas ? `<p class="gc-dica">Desde o início: <strong class="dp-money">${val(e.pagoHistorico.centavos)}</strong> em ${e.pagoHistorico.corridas} corrida(s) paga(s).</p>` : ''}
    ${lista.length ? lista.map(a => `<div class="mb-bag-linha"><span>${dataCurta(a.em)} ${hora(a.em)} · ${a.entregas} entrega(s)${a.forma ? ' · ' + (a.forma === 'pix' ? 'Pix' : a.forma === 'vale' ? '💸 descontado do vale' : 'dinheiro') : ''}</span><strong>${a.forma === 'vale' ? val(a.valeAbatidoCentavos) : val(a.receberCentavos)}</strong></div>`).join('') : '<p class="gc-dica">Nenhum acerto confirmado ainda.</p>'}
  </details>`;
}
