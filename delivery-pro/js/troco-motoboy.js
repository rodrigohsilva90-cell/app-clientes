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

const NOMES_STATUS = { entrega: 'na rua', preparo: 'em preparo', novo: 'novo' };

/**
 * Abre a janela em 3 passos: 1) qual motoboy, 2) pedidos dele que precisam de troco, 3) valor a entregar.
 * turnoId/terminalId = caixa de onde o dinheiro sai. aoEnviar(resposta) é chamado depois de gravar.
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
        <h3 id="tm-titulo">💵 Troco para o motoboy</h3>
        <button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button>
      </div>
      <p class="tm-explica">O dinheiro sai da gaveta agora e <strong>volta quando o motoboy fizer o acerto</strong>.</p>
      <div class="tm-passo"><span class="tm-n">1</span>Para qual motoboy?</div>
      <div class="tm-motos" data-motos role="radiogroup" aria-label="Motoboy"><p class="gc-dica">Carregando motoboys…</p></div>
      <div class="tm-passo"><span class="tm-n">2</span>Pedidos que precisam de troco</div>
      <div data-peds></div>
      <div class="tm-passo"><span class="tm-n">3</span>Entregar ao motoboy</div>
      <div class="tm-valor-box">
        <strong class="tm-valor" data-tm-total>R$ 0,00</strong>
        <div data-conta class="tm-conta"></div>
        <button type="button" class="tm-link" data-mudar>✏️ Mudar valor</button>
      </div>
      <div class="tm-manual hidden" data-manual>
        <label for="tm-valor">Valor do troco (R$)</label>
        <input id="tm-valor" data-valor type="text" inputmode="decimal" autocomplete="off" placeholder="0,00" />
        <small class="tm-dica-somar">Os botões abaixo <strong>somam</strong> ao valor do campo.</small>
        <div class="tm-rapidos" role="group" aria-label="Somar valor">
          <button type="button" data-somar="2000">+R$ 20</button>
          <button type="button" data-somar="5000">+R$ 50</button>
          <button type="button" data-somar="10000">+R$ 100</button>
          <button type="button" data-zerar class="tm-zerar">Limpar</button>
        </div>
        <button type="button" class="tm-link" data-auto>↩ Voltar ao valor dos pedidos</button>
      </div>
      <button type="button" class="tm-link" data-mostrar-obs>+ Observação</button>
      <input id="tm-obs" data-obs class="hidden" type="text" maxlength="60" autocomplete="off" placeholder="Ex.: troco em notas de R$ 10" aria-label="Observação" />
      <button class="btn-primary tm-enviar" type="submit" data-enviar disabled>Escolha o motoboy</button>
    </form>`;
  document.body.appendChild(overlay);
  const $ = (q) => overlay.querySelector(q);
  const form = overlay.querySelector('form');
  const campo = $('[data-valor]');
  let opcoes = { entregadores: [], pedidos: [] };
  const st = { uid: null, marcados: new Set(), manual: false };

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

  const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || 'Motoboy';
  const ent = () => (opcoes.entregadores || []).find(x => x.uid === st.uid) || null;
  const comTroco = () => (opcoes.pedidos || []).filter(p => p.trocoCentavos > 0);
  const dele = () => comTroco().filter(p => p.motoboyId === st.uid);
  const semMotoboy = () => comTroco().filter(p => !p.motoboyId);
  const nomePed = (p) => `#${esc(p.numero || p.id.slice(0, 5))}`;
  // Quanto entregar agora: soma dos pedidos marcados menos o troco da loja que ele já leva
  const conta = () => {
    const soma = comTroco().filter(p => st.marcados.has(p.id)).reduce((a, p) => a + p.trocoCentavos, 0);
    const leva = (ent() && ent().trocoCentavos) || 0;
    return { soma, leva, falta: Math.max(0, soma - leva) };
  };
  const valor = () => (st.manual ? paraCentavos(campo.value) : conta().falta);

  const desenharMotos = () => {
    const box = $('[data-motos]');
    const ents = opcoes.entregadores || [];
    if (!ents.length) { box.innerHTML = '<p class="gc-dica">Nenhum motoboy cadastrado. Cadastre em ⚙ Configurações → Equipe.</p>'; return; }
    box.innerHTML = ents.map(e => `<button type="button" role="radio" aria-checked="${e.uid === st.uid}" class="tm-moto${e.uid === st.uid ? ' ativo' : ''}" data-uid="${esc(e.uid)}" ${e.encerrado ? 'disabled' : ''}>
        <strong>🛵 ${esc(e.nome)}</strong>
        <small>${e.encerrado ? 'Encerrou o turno: falta o acerto' : `${e.emRota ? `${e.emRota} ${e.emRota > 1 ? 'entregas' : 'entrega'} na mão` : 'Sem entrega na mão'}${e.trocoCentavos ? ` · já leva ${formatarCentavos(e.trocoCentavos)}` : ''}`}</small>
      </button>`).join('');
    box.querySelectorAll('[data-uid]').forEach(b => { b.onclick = () => escolherMoto(b.dataset.uid); });
  };
  const escolherMoto = (uidNovo) => {
    st.uid = uidNovo;
    // Marca sozinho os pedidos dele que precisam de troco
    st.marcados = new Set(dele().map(p => p.id));
    desenharMotos(); desenharPedidos(); desenharValor();
  };
  const linhaPed = (p) => `<label class="tm-ped${st.marcados.has(p.id) ? ' marcado' : ''}">
      <input type="checkbox" data-ped="${esc(p.id)}" ${st.marcados.has(p.id) ? 'checked' : ''} />
      <span><strong>${nomePed(p)}${p.bairro ? ' · ' + esc(p.bairro) : ''}</strong>
        <small>Cliente paga com ${formatarCentavos(p.trocoParaCentavos)} · ${NOMES_STATUS[p.status] || esc(p.status)}</small></span>
      <b>troco ${formatarCentavos(p.trocoCentavos)}</b>
    </label>`;
  const desenharPedidos = () => {
    const box = $('[data-peds]');
    if (!st.uid) { box.innerHTML = '<p class="gc-dica">Escolha o motoboy primeiro.</p>'; return; }
    const meus = dele();
    const livres = semMotoboy();
    let html = meus.length ? meus.map(linhaPed).join('') : `<p class="gc-dica">Nenhum pedido com ${esc(primeiroNome(ent() && ent().nome))} precisa de troco agora.</p>`;
    if (livres.length) html += `<p class="tm-sub">Pedidos com troco ainda sem motoboy (marque se ele vai levar):</p>${livres.map(linhaPed).join('')}`;
    if (!meus.length && !livres.length) html += '<p class="gc-dica">Quer mandar troco mesmo assim? Toque em <strong>✏️ Mudar valor</strong>.</p>';
    box.innerHTML = html;
    box.querySelectorAll('[data-ped]').forEach(c => {
      c.onchange = () => { if (c.checked) st.marcados.add(c.dataset.ped); else st.marcados.delete(c.dataset.ped); c.closest('.tm-ped').classList.toggle('marcado', c.checked); desenharValor(); };
    });
  };
  const desenharValor = () => {
    const c = conta();
    const v = valor();
    $('[data-tm-total]').textContent = formatarCentavos(v);
    const linhas = [];
    if (!st.manual && c.soma) {
      linhas.push(`Troco dos pedidos: ${formatarCentavos(c.soma)}`);
      if (c.leva) linhas.push(`Ele já leva da loja: − ${formatarCentavos(c.leva)}`);
      if (!c.falta) linhas.push('<strong>Ele já está com troco suficiente.</strong>');
    } else if (st.manual) linhas.push('Valor digitado por você.');
    $('[data-conta]').innerHTML = linhas.map(t => `<span>${t}</span>`).join('');
    const e = ent();
    const btn = $('[data-enviar]');
    btn.disabled = !e || !v;
    btn.textContent = !e ? 'Escolha o motoboy' : !v ? 'Nada para entregar' : `✅ Entreguei ${formatarCentavos(v)} ao ${primeiroNome(e.nome)}`;
  };
  const ligarManual = (ligar) => {
    st.manual = ligar;
    $('[data-manual]').classList.toggle('hidden', !ligar);
    $('[data-mudar]').classList.toggle('hidden', ligar);
    if (ligar) { if (!paraCentavos(campo.value)) campo.value = conta().falta ? paraTexto(conta().falta) : ''; campo.focus(); }
    desenharValor();
  };
  $('[data-mudar]').onclick = () => ligarManual(true);
  $('[data-auto]').onclick = () => { campo.value = ''; ligarManual(false); };
  campo.addEventListener('input', desenharValor);
  overlay.querySelectorAll('[data-somar]').forEach(b => b.onclick = () => {
    campo.value = paraTexto(paraCentavos(campo.value) + Number(b.dataset.somar));
    campo.focus(); desenharValor();
  });
  $('[data-zerar]').onclick = () => { campo.value = ''; campo.focus(); desenharValor(); };
  $('[data-mostrar-obs]').onclick = (e) => { e.currentTarget.classList.add('hidden'); $('[data-obs]').classList.remove('hidden'); $('[data-obs]').focus(); };

  (async () => {
    try {
      opcoes = await api({ acao: 'trocoOpcoes', turnoId, terminalId });
    } catch (err) {
      $('[data-motos]').innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`;
      return;
    }
    if (!document.body.contains(overlay)) return;
    const ents = opcoes.entregadores || [];
    if (!ents.length) showToast('Cadastre os motoboys em ⚙ Configurações → Equipe.');
    // Veio do despacho (motoboy já escolhido) ou só há um motoboy no turno: já começa escolhido
    const ativos = ents.filter(e => !e.encerrado);
    const inicial = (uid && ativos.find(e => e.uid === uid)) || (ativos.filter(e => e.noTurno).length === 1 ? ativos.find(e => e.noTurno) : null) || (ativos.length === 1 ? ativos[0] : null);
    desenharMotos();
    if (inicial) escolherMoto(inicial.uid); else { desenharPedidos(); desenharValor(); }
    if (pedidoId && comTroco().some(p => p.id === pedidoId)) { st.marcados.add(pedidoId); desenharPedidos(); desenharValor(); }
    if (centavos > 0 && centavos !== valor()) { campo.value = paraTexto(centavos); ligarManual(true); }
    if (obs) { $('[data-obs]').value = obs; $('[data-mostrar-obs]').classList.add('hidden'); $('[data-obs]').classList.remove('hidden'); }
  })();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const en = ent();
    const v = valor();
    if (!en || en.encerrado) { showToast('Escolha o motoboy.'); return; }
    if (!v) { showToast('Informe o valor do troco. Ex.: 50,00'); if (st.manual) campo.focus(); return; }
    if (v > 500000) { showToast('Valor muito alto (até R$ 5.000,00).'); return; }
    const marcados = comTroco().filter(p => st.marcados.has(p.id));
    const textoPeds = marcados.length > 1 ? `pedidos ${marcados.map(p => '#' + (p.numero || p.id.slice(0, 5))).join(', ')}` : '';
    const obsFinal = [textoPeds, $('[data-obs]').value.trim()].filter(Boolean).join(' · ').slice(0, 80);
    const btn = $('[data-enviar]');
    btn.disabled = true;
    btn.textContent = 'Registrando…';
    try {
      const r = await api({ acao: 'enviarTroco', uid: en.uid, centavos: v, pedidoId: marcados.length === 1 ? marcados[0].id : undefined, obs: obsFinal || undefined, turnoId, terminalId });
      fechar();
      showToast(`💵 ${formatarCentavos(v)} de troco com ${r.nome || en.nome}. Volta no acerto.`);
      if (aoEnviar) { try { aoEnviar(r); } catch (_) {} }
    } catch (err) {
      showToast(err.message, 5000);
      desenharValor();
    }
  };
}
