// App do motoboy: abas de dinheiro (💰 Hoje e 🧾 Acerto).
// Os dados vêm do servidor (/api/motoboy/turno), porque o motoboy não pode ler pedidos já concluídos direto do banco.
import { formatarCentavos, esc } from './config.js';
import { skeleton, estadoVazio } from './ui.js';

// Dia de trabalho no fuso de São Paulo (AAAA-MM-DD), igual ao "dataOperacional" gravado no pedido
export function hojeSP(data = new Date()) {
  return data.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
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
  box.innerHTML = `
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
