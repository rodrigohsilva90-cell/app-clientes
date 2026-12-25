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
  if (c.etapa === 'guardado') return `<span class="mf-selo mf-pago">💰 Já acertado, guardado ${val(c.repasseCentavos)}</span>`;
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
  const ganhos = Number(e.ganhosHojeCentavos) || (soma('a_receber') + soma('guardado') + soma('pago'));
  const metaLoja = Number(e.meta) || 0;
  let metaPessoal = 0, metaTipo = 'entregas';
  try { metaPessoal = Math.max(0, Math.round(Number(localStorage.getItem('motoboy_meta_pessoal')) || 0)); metaTipo = localStorage.getItem('motoboy_meta_tipo') === 'valor' ? 'valor' : 'entregas'; } catch (_) {}
  const meta = metaLoja || metaPessoal;
  const metaEmValor = !metaLoja && metaTipo === 'valor'; // v300: meta pessoal pode ser em R$; a da loja (entregas) prevalece
  const feitoMeta = metaEmValor ? ganhos : entregues;
  const pct = meta ? Math.min(100, Math.round((feitoMeta / meta) * 100)) : 0;
  const faltam = meta ? Math.max(0, meta - feitoMeta) : 0;
  const pendenteEntregar = (Number(e.dinheiroRecebidoCentavos) || 0) + (Number(e.fundoTrocoCentavos) || 0);
  const jaAcertadoHoje = lista.filter(c => c.acertado).reduce((a, c) => a + (Number(c.dinheiroCentavos) || 0), 0);
  const media = entregues ? Math.round((soma('a_receber') + soma('guardado') + soma('pago')) / entregues) : 0;
  let celebrou = false;
  try {
    const chave = 'motoboy_meta_batida_' + (e.hoje || '');
    celebrou = Boolean(meta && feitoMeta >= meta && localStorage.getItem(chave) !== '1');
    if (celebrou) localStorage.setItem(chave, '1');
  } catch (_) {}
  const htmlMeta = meta ? `
    <div class="mf-meta">
      <div class="mf-meta-topo"><span>🎯 Meta de hoje${metaLoja ? ' (da loja)' : ' (sua)'}</span><strong>${metaEmValor ? `${val(ganhos)} / ${val(meta)}` : `${entregues} / ${meta} entregas`}</strong></div>
      <div class="mf-meta-barra" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div style="width:${pct}%"></div></div>
      <small>${faltam === 0
        ? (metaLoja ? `🎉 Meta batida! Bônus de ${val(e.bonusMetaCentavos)} garantido.` : '🎉 Meta batida! Você mandou bem hoje.')
        : metaEmValor ? `Faltam <strong>${val(faltam)}</strong> para a sua meta de hoje`
        : `Faltam <strong>${faltam} entrega${faltam > 1 ? 's' : ''}</strong>${metaLoja ? ` para o bônus de ${val(e.bonusMetaCentavos)}` : ''}${media ? ` · no seu ritmo de hoje, uns ${val(media * faltam)} a mais` : ''}`}</small>
      ${metaLoja ? '' : '<button type="button" class="mb-link" data-meta-pessoal>✏️ Mudar minha meta</button>'}
    </div>` : `
    <div class="mf-meta mf-meta-vazia">
      <small>🎯 Defina uma meta para hoje (em entregas ou em R$) e acompanhe aqui.</small>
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
      <div class="mf-pago-box"><small>💰 Ganho de hoje já acertado (guardado em A pagar)</small><strong>${val(soma('guardado'))}</strong></div>
      <div class="mf-receber-box"><small>Ganho de hoje ainda sem acerto</small><strong>${val(soma('a_receber'))}</strong></div>
      <div class="mf-pago-box"><small>Ganho de hoje já pago</small><strong>${val(soma('pago'))}</strong></div>
    </div>
    <div class="mf-dinheiro-hoje">
      <div class="mf-devolve-pendente"><small>🏧 A entregar no caixa (pendente)</small><strong>${val(pendenteEntregar)}</strong><span>dinheiro dos clientes + troco com você</span></div>
      <div><small>✅ Dinheiro já acertado hoje</small><strong>${val(jaAcertadoHoje)}</strong><span>já entrou no caixa, não deve mais</span></div>
    </div>
    <p class="gc-dica">Dia ${esc(dia)} (horário de Brasília). Diária e bônus da meta aparecem na aba 🧾 Acerto.</p>
    ${lista.length ? lista.map(c => `<div class="mf-linha${c.cancelado ? ' mf-cancelado' : ''}">
      <div><strong>#${esc(c.numero || '')}</strong> ${esc(c.bairro || '')}
        <small>${[c.km ? `${String(c.km).replace('.', ',')} km` : '', c.saiuEm ? 'saiu ' + hora(c.saiuEm) : '', c.em ? (c.cancelado ? 'cancelado ' : c.ocorrencia ? '↩️ cliente não recebeu ' : 'entregue ') + hora(c.em) : '', c.parada ? 'parada extra' : ''].filter(Boolean).join(' · ')}</small>
        ${c.legado ? '<span class="mf-legado" title="Pedido antigo, sem o valor gravado: usamos a taxa de entrega">Legado</span>' : ''}
        ${c.disputa ? '<span class="mf-legado">⚠️ Em conferência</span>' : ''}
      </div>
      ${selo(c, val)}
    </div>`).join('') : estadoVazio({ icone: 'rota', titulo: 'Nenhuma corrida hoje ainda', texto: 'Pegue uma na aba 📦 Assumir entrega.' })}    ${historicoHtml(e, val)}`;
  box.querySelector('[data-meta-pessoal]')?.addEventListener('click', () => abrirMetaPessoal(box, e, val));
}

// 🧾 Aba Acerto: histórico do que já foi pago (soma do mês + últimos acertos)
export function htmlHistoricoPago(e, val = formatarCentavos) {
  const lista = (e && e.acertosRecentes) || [];
  return `<details class="mb-extrato"><summary>📜 Já recebido (${val((e && e.recebidoMesCentavos) || 0)} no mês)</summary>
    ${e && e.pagoHistorico && e.pagoHistorico.corridas ? `<p class="gc-dica">Desde o início: <strong class="dp-money">${val(e.pagoHistorico.centavos)}</strong> em ${e.pagoHistorico.corridas} corrida(s) paga(s).</p>` : ''}
    ${lista.length ? lista.map(a => `<div class="mb-bag-linha"><span>${dataCurta(a.em)} ${hora(a.em)} · ${a.entregas} entrega(s)${a.forma ? ' · ' + (a.forma === 'pix' ? 'Pix' : a.forma === 'vale' ? '💸 descontado do vale' : 'dinheiro') : ''}</span><strong>${a.forma === 'vale' ? val(a.valeAbatidoCentavos) : val(a.receberCentavos)}</strong></div>`).join('') : '<p class="gc-dica">Nenhum acerto confirmado ainda.</p>'}
  </details>`;
}

// 🎯 Meta pessoal (v299): janela de verdade com campo grande (antes o clique não fazia nada:
// o código do botão tinha ficado preso depois de um return e nunca executava).
export function abrirMetaPessoal(box, e, val) {
  let atual = '', tipoAtual = 'entregas';
  try { atual = localStorage.getItem('motoboy_meta_pessoal') || ''; tipoAtual = localStorage.getItem('motoboy_meta_tipo') === 'valor' ? 'valor' : 'entregas'; } catch (_) {}
  const atualTxt = atual && tipoAtual === 'valor' ? String((Number(atual) / 100).toFixed(2)).replace('.', ',') : atual;
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `<div class="card gc-form mb-meta-janela" role="dialog" aria-modal="true" aria-label="Minha meta do dia">
    <h3>🎯 Minha meta por dia</h3>
    <p class="gc-dica">Escolha: meta em <strong>entregas</strong> (quantas corridas) ou em <strong>R$</strong> (quanto quer ganhar). A barra aparece aqui e no topo. Se a loja tiver meta, a dela vale.</p>
    <div style="display:flex; gap:6px; margin:8px 0;">
      <button type="button" class="btn-outline-sm mb-ajuste-grande" data-meta-tipo="entregas" style="flex:1;">🛵 Entregas</button>
      <button type="button" class="btn-outline-sm mb-ajuste-grande" data-meta-tipo="valor" style="flex:1;">💰 Em R$</button>
    </div>
    <label class="mb-ent-campo"><span data-meta-rotulo>Entregas por dia</span>
      <input data-meta-num type="text" inputmode="decimal" placeholder="Ex.: 15" value="${esc(atualTxt)}" /></label>
    <button type="button" class="btn-primary mb-ajuste-grande" data-meta-salvar style="width:100%;">Salvar meta</button>
    ${atual ? '<button type="button" class="btn-outline-sm mb-ajuste-grande" data-meta-tirar style="width:100%; margin-top:6px;">Tirar minha meta</button>' : ''}
    <button type="button" class="btn-outline-sm mb-ajuste-grande" data-meta-cancelar style="width:100%; margin-top:6px;">Cancelar</button>
  </div>`;
  document.body.appendChild(ov);
  const fechar = () => ov.remove();
  let tipo = tipoAtual;
  const pintarTipo = () => { ov.querySelectorAll('[data-meta-tipo]').forEach(b => b.style.outline = b.dataset.metaTipo === tipo ? '3px solid currentColor' : ''); ov.querySelector('[data-meta-rotulo]').textContent = tipo === 'valor' ? 'Quanto quer ganhar por dia (R$)' : 'Entregas por dia'; ov.querySelector('[data-meta-num]').placeholder = tipo === 'valor' ? 'Ex.: 150,00' : 'Ex.: 15'; };
  ov.querySelectorAll('[data-meta-tipo]').forEach(b => b.onclick = () => { tipo = b.dataset.metaTipo; pintarTipo(); });
  pintarTipo();
  ov.querySelector('[data-meta-salvar]').onclick = () => {
    const bruto = Number(String(ov.querySelector('[data-meta-num]').value).replace(/\./g, '').replace(',', '.')) || 0;
    const n = tipo === 'valor' ? Math.max(0, Math.min(1000000, Math.round(bruto * 100))) : Math.max(0, Math.min(200, Math.round(bruto)));
    try { if (n) { localStorage.setItem('motoboy_meta_pessoal', String(n)); localStorage.setItem('motoboy_meta_tipo', tipo); } else { localStorage.removeItem('motoboy_meta_pessoal'); localStorage.removeItem('motoboy_meta_tipo'); } } catch (_) {}
    fechar(); desenharHoje(box, e, val);
    document.dispatchEvent(new CustomEvent('dp:meta-motoboy'));
  };
  const tirar = ov.querySelector('[data-meta-tirar]');
  if (tirar) tirar.onclick = () => { try { localStorage.removeItem('motoboy_meta_pessoal'); localStorage.removeItem('motoboy_meta_tipo'); } catch (_) {} fechar(); desenharHoje(box, e, val); document.dispatchEvent(new CustomEvent('dp:meta-motoboy')); };
  ov.querySelector('[data-meta-cancelar]').onclick = fechar;
  ov.onclick = (ev) => { if (ev.target === ov) fechar(); };
  ov.querySelector('[data-meta-num]').focus();
}

// 📜 Histórico além de hoje (v299): semana e mês, só leitura
export function historicoHtml(e, val = formatarCentavos) {
  const h = (e && e.historico) || {};
  const a = (e && e.historicoAcertos) || {};
  const cartao = (titulo, x, ac) => `<div class="mf-hist-cartao"><small>${titulo}</small>
    <strong>${val((x && x.ganhosCentavos) || 0)}</strong>
    <span>${(x && x.entregas) || 0} entrega(s) · já acertado ${val((x && x.acertadoCentavos) || 0)} · pendente ${val((x && x.pendenteCentavos) || 0)}</span>
    <span>Recebido da loja: ${val((ac && ac.centavos) || 0)} em ${(ac && ac.qtd) || 0} pagamento(s)</span></div>`;
  const dias = Array.isArray(h.dias) ? h.dias : [];
  const linhaDia = (d) => `<div class="mb-bag-linha"><span>${esc(String(d.dia || '').split('-').reverse().join('/'))} · ${d.entregas || 0} entrega(s)</span><strong>${val(d.ganhosCentavos || 0)}</strong></div>
    <small class="gc-dica">já acertado ${val(d.acertadoCentavos || 0)} · pendente ${val(d.pendenteCentavos || 0)}</small>`;
  return `<div class="mf-historico"><h4>📜 Seu histórico (só leitura)</h4>
    <div class="mf-hist-grade">${cartao('Últimos 7 dias', h.semana, a.semana)}${cartao('Últimos 30 dias', h.mes, a.mes)}</div>
    ${dias.length ? `<details class="mb-extrato"><summary>Dia a dia (últimos 30 dias)</summary>${dias.map(linhaDia).join('')}</details>` : ''}</div>`;
}

// 🆘 Ajuda do motoboy (v299): sem WhatsApp/ligação direta ao cliente (regra do dono)
export function ajudaHtml(nomeLoja = 'a loja') {
  return `<div class="mb-ajuda">
    <h3>🆘 Ajuda</h3>
    <div class="mb-ajuda-item"><strong>🚨 Acidente ou emergência</strong>
      <p>Pare num lugar seguro. Polícia: <a href="tel:190">190</a> · SAMU (ambulância): <a href="tel:192">192</a>. Depois avise ${esc(nomeLoja)} pelo botão de imprevisto na rota ou volte para a loja.</p></div>
    <div class="mb-ajuda-item"><strong>👤 Problema com o cliente</strong>
      <p>Use o 💬 chat do pedido no app (o telefone fica protegido dos dois lados). Se ele não atende, toque em “Cheguei”, espere no local seguro e use o imprevisto na rota para a loja decidir.</p></div>
    <div class="mb-ajuda-item"><strong>💵 Pagamento ou troco</strong>
      <p>Confira o valor no cartão da entrega antes de sair. Se o cliente pagar diferente do combinado, não discuta: anote no imprevisto e acerte com o caixa na volta. O que você deve entregar aparece na aba 🧾 Acerto.</p></div>
    <div class="mb-ajuda-item"><strong>📍 Não acho o endereço</strong>
      <p>Confira o pino no mapa e o número/complemento no cartão. Mande “Não achei o nº” no chat do pedido. Achou a casa em outro ponto? Use “Marcar aqui” para corrigir o pino para a próxima vez.</p></div>
    <div class="mb-ajuda-item"><strong>🏪 Falar com a loja</strong>
      <p>Use o imprevisto na rota ou o chat do pedido — a loja vê na hora no painel. Para dinheiro e acerto, passe no caixa com a aba 🧾 Acerto aberta.</p></div>
    <button type="button" class="btn-primary mb-ajuste-grande" data-ajuda-voltar style="width:100%;">Voltar</button>
  </div>`;
}
