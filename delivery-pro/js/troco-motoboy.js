// 💵 Enviar troco ao motoboy (Balcão e PDV). Não é sangria nem despesa: o dinheiro sai da gaveta agora,
// fica "em trânsito" com o entregador e volta para a gaveta no acerto dele (aí vira "devolvido").
// O servidor (/api/acertos, acao 'enviarTroco') grava no turno do caixa: tipo 'troco_motoboy', status 'em_transito'.
import { auth, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';

const paraCentavos = (t) => {
  const limpo = String(t ?? '').trim().replace(/[R$\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number(limpo);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};
const paraTexto = (c) => (c / 100).toFixed(2).replace('.', ',');

async function api(corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo na sua conta.');
  const r = await fetch('/api/acertos', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível enviar agora.');
  return d;
}

const NOMES_STATUS = { entrega: 'em rota', preparo: 'em preparo', novo: 'novo' };

/**
 * Abre a janela. turnoId/terminalId = caixa de onde o dinheiro sai. aoEnviar(resposta) é chamado depois de gravar.
 */
export function abrirTrocoMotoboy({ turnoId = null, terminalId = null, aoEnviar = null, uid = null, centavos = 0, pedidoId = null, obs = '' } = {}) {
  if (!turnoId) { showToast('Abra o caixa primeiro: o troco sai da gaveta.'); return; }
  if (document.getElementById('troco-motoboy-janela')) return;
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.id = 'troco-motoboy-janela';
  overlay.innerHTML = `
    <form class="card gc-form tm-janela" role="dialog" aria-modal="true" aria-labelledby="tm-titulo" novalidate>
      <div class="tm-topo">
        <h3 id="tm-titulo">💵 Enviar troco ao motoboy</h3>
        <button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button>
      </div>
      <p class="gc-dica">Sai da gaveta agora e <strong>volta no acerto</strong> do motoboy. Não conta como sangria nem despesa.</p>
      <label for="tm-motoboy">Motoboy</label>
      <select id="tm-motoboy" data-motoboy disabled><option>Carregando entregadores…</option></select>
      <label for="tm-valor">Valor do troco (R$)</label>
      <input id="tm-valor" data-valor type="text" inputmode="decimal" autocomplete="off" placeholder="0,00" />
      <div class="tm-rapidos" role="group" aria-label="Somar valor">
        <button type="button" data-somar="2000">+R$ 20</button>
        <button type="button" data-somar="5000">+R$ 50</button>
        <button type="button" data-somar="10000">+R$ 100</button>
        <button type="button" data-zerar class="tm-zerar">Limpar</button>
      </div>
      <label for="tm-pedido">Pedido vinculado <small>(opcional)</small></label>
      <select id="tm-pedido" data-pedido><option value="">— Nenhum —</option></select>
      <div data-troco-info aria-live="polite"></div>
      <label for="tm-obs">Observação <small>(opcional)</small></label>
      <input id="tm-obs" data-obs type="text" maxlength="80" autocomplete="off" placeholder="Ex.: troco para nota de R$ 100" />
      <button class="btn-primary tm-enviar" type="submit" data-enviar disabled>💵 Enviar troco</button>
    </form>`;
  document.body.appendChild(overlay);
  const $ = (q) => overlay.querySelector(q);
  const form = overlay.querySelector('form');
  const selMoto = $('[data-motoboy]');
  const selPed = $('[data-pedido]');
  const campo = $('[data-valor]');
  let opcoes = { entregadores: [], pedidos: [] };

  const fechar = () => { overlay.remove(); document.removeEventListener('keydown', teclas, true); };
  // Esc fecha; as teclas do PDV não disparam por baixo da janela
  const teclas = (e) => {
    if (!document.body.contains(overlay)) { document.removeEventListener('keydown', teclas, true); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); }
    else if (/^F\d{1,2}$/.test(e.key)) e.preventDefault();
  };
  document.addEventListener('keydown', teclas, true);
  $('[data-fechar]').onclick = fechar;
  overlay.addEventListener('click', (e) => { if (e.target === overlay) fechar(); });

  overlay.querySelectorAll('[data-somar]').forEach(b => b.onclick = () => {
    campo.value = paraTexto(paraCentavos(campo.value) + Number(b.dataset.somar));
    campo.focus();
  });
  $('[data-zerar]').onclick = () => { campo.value = ''; campo.focus(); };

  const desenharPedidos = () => {
    const uid = selMoto.value;
    const lista = [...opcoes.pedidos].sort((a, b) => Number(b.motoboyId === uid) - Number(a.motoboyId === uid));
    const atual = selPed.value;
    selPed.innerHTML = '<option value="">— Nenhum —</option>' + lista.map(p => {
      const dono = p.motoboyId ? opcoes.entregadores.find(x => x.uid === p.motoboyId) : null;
      return `<option value="${esc(p.id)}">#${esc(p.numero || p.id.slice(0, 5))}${p.bairro ? ' · ' + esc(p.bairro) : ''} · ${NOMES_STATUS[p.status] || esc(p.status)}${dono ? ' com ' + esc(dono.nome.split(/\s+/)[0]) : ''}${p.trocoCentavos ? ' · 💵 troco ' + formatarCentavos(p.trocoCentavos) : ''}</option>`;
    }).join('');
    if (lista.some(p => p.id === atual)) selPed.value = atual;
    desenharTroco();
  };

  // 💵 Quanto de troco mandar: o do pedido vinculado e, se o motoboy leva mais de uma entrega com troco, a soma de todas
  const nomePed = (p) => `#${esc(p.numero || p.id.slice(0, 5))}${p.bairro ? ' ' + esc(p.bairro) : ''}`;
  const desenharTroco = () => {
    const box = $('[data-troco-info]');
    const uid = selMoto.value;
    const ent = (opcoes.entregadores || []).find(x => x.uid === uid);
    const ped = (opcoes.pedidos || []).find(p => p.id === selPed.value) || null;
    const lista = (opcoes.pedidos || []).filter(p => p.trocoCentavos > 0 && p.motoboyId === uid);
    if (ped && ped.trocoCentavos > 0 && !lista.some(p => p.id === ped.id)) lista.push(ped); // pedido ainda sem motoboy: vai com ele
    let html = '';
    if (ped && ped.trocoCentavos > 0) html += `<p class="tm-troco-pedido">💵 Este pedido precisa de <strong>${formatarCentavos(ped.trocoCentavos)}</strong> de troco (cliente paga com ${formatarCentavos(ped.trocoParaCentavos)}).</p>`;
    else if (ped) html += '<p class="gc-dica">Este pedido não precisa de troco.</p>';
    if (lista.length >= 2 || (lista.length === 1 && (!ped || ped.id !== lista[0].id))) {
      const total = lista.reduce((a, p) => a + p.trocoCentavos, 0);
      const leva = (ent && ent.trocoCentavos) || 0;
      const falta = Math.max(0, total - leva);
      html += `<div class="tm-troco-soma">
        <strong>🛵 ${esc(ent ? ent.nome.split(/\s+/)[0] : 'Ele')} leva ${lista.length} entrega${lista.length > 1 ? 's' : ''} com troco</strong>
        ${lista.map(p => `<div class="tm-troco-linha"><span>${nomePed(p)}</span><span>${formatarCentavos(p.trocoCentavos)}</span></div>`).join('')}
        <div class="tm-troco-linha tm-troco-total"><span>Total de troco</span><span>${formatarCentavos(total)}</span></div>
        ${leva ? `<div class="tm-troco-linha"><span>Ele já leva da loja</span><span>− ${formatarCentavos(leva)}</span></div>` : ''}
        <div class="tm-troco-linha tm-troco-total"><span>Falta mandar</span><span>${formatarCentavos(falta)}</span></div>
        ${falta ? `<button type="button" class="btn-outline-sm" data-usar="${falta}">Usar ${formatarCentavos(falta)}</button>` : '<small>Ele já leva troco suficiente.</small>'}
      </div>`;
    }
    box.innerHTML = html;
    const usar = box.querySelector('[data-usar]');
    if (usar) usar.onclick = () => { campo.value = paraTexto(Number(usar.dataset.usar)); campo.dataset.auto = ''; campo.focus(); };
  };
  // Ao vincular um pedido com troco: o valor já vem preenchido (se o campo estava vazio ou foi preenchido assim)
  const preencherDoPedido = () => {
    const ped = (opcoes.pedidos || []).find(p => p.id === selPed.value);
    if (ped && ped.trocoCentavos > 0 && (!paraCentavos(campo.value) || campo.dataset.auto === '1')) { campo.value = paraTexto(ped.trocoCentavos); campo.dataset.auto = '1'; }
  };
  campo.addEventListener('input', () => { campo.dataset.auto = ''; });
  selMoto.onchange = desenharPedidos;
  selPed.onchange = () => { preencherDoPedido(); desenharTroco(); };

  (async () => {
    try {
      opcoes = await api({ acao: 'trocoOpcoes', turnoId, terminalId });
    } catch (err) {
      selMoto.innerHTML = `<option>${esc(err.message)}</option>`;
      return;
    }
    if (!document.body.contains(overlay)) return;
    const ents = opcoes.entregadores || [];
    if (!ents.length) {
      selMoto.innerHTML = '<option>Nenhum motoboy cadastrado</option>';
      showToast('Cadastre os motoboys em ⚙ Configurações → Equipe.');
      return;
    }
    selMoto.innerHTML = ents.map(e => `<option value="${esc(e.uid)}" ${e.encerrado ? 'disabled' : ''}>${esc(e.nome)}${e.encerrado ? ' (turno encerrado, falta o acerto)' : ''}${e.emRota ? ` · 🛵 ${e.emRota} em rota` : ''}${e.trocoCentavos ? ` · já leva ${formatarCentavos(e.trocoCentavos)}` : ''}</option>`).join('');
    const pedido = uid ? ents.find(e => e.uid === uid && !e.encerrado) : null; // veio do despacho: já com o motoboy escolhido
    const primeiro = pedido || ents.find(e => !e.encerrado);
    if (primeiro) selMoto.value = primeiro.uid;
    selMoto.disabled = false;
    $('[data-enviar]').disabled = !primeiro;
    desenharPedidos();
    if (pedidoId && [...selPed.options].some(o => o.value === pedidoId)) selPed.value = pedidoId;
    if (centavos > 0) campo.value = paraTexto(centavos);
    else preencherDoPedido();
    desenharTroco();
    if (obs) $('[data-obs]').value = obs;
    campo.focus();
  })();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const uid = selMoto.value;
    const ent = (opcoes.entregadores || []).find(x => x.uid === uid);
    const centavos = paraCentavos(campo.value);
    if (!ent || ent.encerrado) { showToast('Escolha o motoboy.'); return; }
    if (!centavos) { showToast('Informe o valor do troco. Ex.: 50,00'); campo.focus(); return; }
    if (centavos > 500000) { showToast('Valor muito alto (até R$ 5.000,00).'); return; }
    const btn = $('[data-enviar]');
    btn.disabled = true;
    btn.textContent = 'Enviando…';
    try {
      const r = await api({ acao: 'enviarTroco', uid, centavos, pedidoId: selPed.value || undefined, obs: $('[data-obs]').value.trim() || undefined, turnoId, terminalId });
      fechar();
      showToast(`💵 ${formatarCentavos(centavos)} de troco com ${r.nome || ent.nome}. Volta no acerto.`);
      if (aoEnviar) { try { aoEnviar(r); } catch (_) {} }
    } catch (err) {
      showToast(err.message, 5000);
      btn.disabled = false;
      btn.textContent = '💵 Enviar troco';
    }
  };
}
