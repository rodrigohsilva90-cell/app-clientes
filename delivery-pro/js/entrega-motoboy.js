// 🛵🏧 Entrega do motoboy no caixa e 📜 histórico de pagamentos do turno (20/12/2026, pedido do dono).
//
// 1) Aviso no caixa: o motoboy encerra o turno no app, escolhe este caixa e diz quanto entrega em dinheiro
//    e em comprovantes da maquininha. Aqui aparece o cartão "Acerto do motoboy X — o valor confere?".
//    Sim: o servidor faz o acerto (o dinheiro entra na gaveta deste caixa; o ganho dele fica em "A pagar").
//    Não: o motoboy vê "não confere" no app e o acerto é feito com o supervisor (🧾 Acerto dos motoboys).
//    Servidor: /api/acertos acoes 'avisosCaixa', 'confirmarEntrega', 'recusarEntrega'.
// 2) Histórico de pagamentos: Pix, dinheiro, cartão, consumo e o que os motoboys entregaram neste turno.
//    Mostra o que a gaveta deveria ter, então só abre com o PIN do supervisor e fica registrado
//    (o dono vê na auditoria que a contagem daquele turno não foi às cegas). Servidor: /api/pdv 'historicoPagamentos'.
import { auth, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { somLigado, contextoSom } from './som.js';

async function chamar(rota, corpo) {
  const u = auth.currentUser;
  const r = await fetch(rota, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` },
    body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.erro || 'Não foi possível concluir agora.'); e.status = r.status; throw e; }
  return d;
}

let audio = null;
function apito() {
  if (!somLigado('caixa')) return;
  try {
    audio = audio || contextoSom();
    if (audio.state !== 'running') audio.resume();
    [0, 0.25].forEach((t) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.18, audio.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.01, audio.currentTime + t + 0.2);
      o.connect(g); g.connect(audio.destination);
      o.start(audio.currentTime + t); o.stop(audio.currentTime + t + 0.2);
    });
  } catch (_) {}
}

// Cartão de um aviso (exportado para o teste)
export function htmlAvisoEntrega(a, caixaNome = '') {
  const dif = !a.confere;
  return `<div class="pdv-ent-aviso" role="alertdialog" aria-labelledby="ent-${esc(a.uid)}" data-aviso="${esc(a.uid)}">
    <button type="button" class="pdv-ent-min" data-min title="Ver depois" aria-label="Ver depois">—</button>
    <h4 id="ent-${esc(a.uid)}">🛵 Acerto do motoboy ${esc(a.nome)}${caixaNome ? ` · ${esc(caixaNome)}` : ''}</h4>
    <div class="pdv-ent-val">
      <span>💵 Dinheiro: <b>${formatarCentavos(a.dinheiroCentavos)}</b></span>
      ${a.cartaoCentavos ? `<span>💳 Comprovantes da maquininha: <b>${formatarCentavos(a.cartaoCentavos)}</b></span>` : ''}
    </div>
    ${dif ? `<div class="pdv-ent-dif">⚠️ O sistema esperava ${formatarCentavos(a.esperadoDinheiroCentavos)} em dinheiro${a.esperadoCartaoCentavos || a.cartaoCentavos ? ` e ${formatarCentavos(a.esperadoCartaoCentavos)} em comprovantes` : ''}. Toque em "Não confere" e faça o acerto com o supervisor.</div>` : ''}
    <strong>Conte o que ele entregou. O valor confere?</strong>
    <div class="pdv-ent-bts">
      <button type="button" class="pdv-ent-sim" data-sim ${dif ? 'disabled title="O valor é diferente do sistema"' : ''}>✅ Sim, confere</button>
      <button type="button" class="pdv-ent-nao" data-nao>❌ Não confere</button>
    </div>
  </div>`;
}

// Aviso minimizado: um botão pequeno que reabre o cartão (exportado para o teste)
export function htmlAvisoMinimizado(a) {
  return `<button type="button" class="pdv-ent-pilula" data-abrir="${esc(a.uid)}">🔔 Acerto do motoboy ${esc(a.nome)} · ${formatarCentavos(a.dinheiroCentavos)} <b>Abrir</b></button>`;
}

// Liga o aviso no caixa. turnoId() e caixaNome() leem o estado atual do caixa. Devolve a função que desliga.
export function ligarAvisosEntrega({ turnoId, caixaNome = () => '', aoConfirmar = null, intervaloMs = 20000 }) {
  const box = document.createElement('div');
  box.className = 'pdv-ent-avisos';
  box.setAttribute('aria-live', 'assertive');
  document.body.appendChild(box);
  let vistos = new Set();
  const minimizados = new Set(); // chave uid_em: o caixa tocou em "Ver depois"
  let ultimos = [];
  let ocupado = false;
  let ligado = true;
  const desenhar = (avisos) => {
    const tid = turnoId();
    ultimos = avisos;
    box.innerHTML = avisos.map(a => (minimizados.has(`${a.uid}_${a.em}`) ? htmlAvisoMinimizado(a) : htmlAvisoEntrega(a, caixaNome()))).join('');
    box.querySelectorAll('[data-abrir]').forEach(b => { b.onclick = () => { const a = avisos.find(x => x.uid === b.dataset.abrir); if (a) minimizados.delete(`${a.uid}_${a.em}`); desenhar(ultimos); }; });
    box.querySelectorAll('[data-aviso]').forEach(el => {
      const a = avisos.find(x => x.uid === el.dataset.aviso);
      const sim = el.querySelector('[data-sim]'), nao = el.querySelector('[data-nao]');
      el.querySelector('[data-min]').onclick = () => { minimizados.add(`${a.uid}_${a.em}`); desenhar(ultimos); };
      sim.onclick = async () => {
        sim.disabled = true; nao.disabled = true; sim.textContent = '⏳ Gravando...';
        try {
          const d = await chamar('/api/acertos', { acao: 'confirmarEntrega', uid: a.uid, turnoId: tid });
          showToast(`✅ Acerto de ${a.nome} feito: ${formatarCentavos(a.dinheiroCentavos)} entrou na gaveta.`, 6000);
          el.remove();
          if (aoConfirmar) aoConfirmar(d);
        } catch (err) {
          showToast(err.message, 7000);
          sim.disabled = !a.confere; nao.disabled = false; sim.textContent = '✅ Sim, confere';
        }
      };
      nao.onclick = async () => {
        const motivo = prompt(`O que não confere no acerto de ${a.nome}? (opcional)\nEx.: faltaram R$ 10,00`);
        if (motivo === null) return;
        sim.disabled = true; nao.disabled = true;
        try {
          await chamar('/api/acertos', { acao: 'recusarEntrega', uid: a.uid, turnoId: tid, motivo: motivo.trim() });
          showToast(`${a.nome} vai ver no app que o valor não confere. Faça o acerto com o supervisor em 🧾 Acerto dos motoboys.`, 8000);
          el.remove();
        } catch (err) { showToast(err.message, 7000); sim.disabled = !a.confere; nao.disabled = false; }
      };
    });
  };
  async function buscar() {
    if (!ligado || ocupado || !navigator.onLine || document.visibilityState === 'hidden') return;
    const tid = turnoId();
    if (!tid) { box.innerHTML = ''; return; }
    if (box.querySelector('button:disabled')) return; // gravando: não redesenha no meio
    ocupado = true;
    try {
      const { avisos = [] } = await chamar('/api/acertos', { acao: 'avisosCaixa', turnoId: tid });
      const novos = avisos.filter(a => !vistos.has(`${a.uid}_${a.em}`));
      for (const k of [...minimizados]) if (!avisos.some(a => `${a.uid}_${a.em}` === k)) minimizados.delete(k);
      vistos = new Set(avisos.map(a => `${a.uid}_${a.em}`));
      desenhar(avisos);
      if (novos.length) { apito(); try { navigator.vibrate && navigator.vibrate([150, 80, 150]); } catch (_) {} }
    } catch (_) { /* tenta de novo no próximo ciclo */ }
    finally { ocupado = false; }
  }
  const timer = setInterval(buscar, intervaloMs);
  const ver = () => { if (document.visibilityState === 'visible') buscar(); };
  document.addEventListener('visibilitychange', ver);
  setTimeout(buscar, 1500);
  return Object.assign(() => { ligado = false; clearInterval(timer); document.removeEventListener('visibilitychange', ver); box.remove(); }, { buscar });
}

const hora = (ms) => (ms ? new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');

// Conteúdo do histórico (exportado para o teste)
export function htmlHistorico(d) {
  const t = d.totais || {};
  const caixa = [['💵 Dinheiro', t.dinheiro], ['💠 Pix', t.pix], ['💳 Cartão', t.cartao], ['🍽 Consumo interno', t.consumo],
    ['🎟 Vale-troca', t.vale], ['📱 Apps', t.app], ['Outros', t.outros], ['🛵 Motoboys (dinheiro)', t.motoboyDinheiro], ['🛵 Motoboys (comprovantes)', t.motoboyCartao]]
    .filter(([, v]) => Number(v) > 0);
  return `<div class="pdv-hist-tot">${caixa.length ? caixa.map(([n, v]) => `<div><small>${n}</small><strong>${formatarCentavos(v)}</strong></div>`).join('') : '<p class="gc-dica">Nada recebido neste turno ainda.</p>'}</div>
    <div class="pdv-hist-lista">${(d.linhas || []).map(l => `<div class="pdv-hist-lin${l.tipo === 'motoboy' ? ' motoboy' : ''}"><small>${hora(l.emMs)}</small><span>${esc(l.texto)} <small>· ${esc(l.forma)}</small></span><strong>${formatarCentavos(l.valorCentavos)}</strong></div>`).join('')}</div>`;
}

// Abre o histórico do turno: pede o PIN do supervisor (o dono não digita) e mostra a lista.
export function abrirHistoricoPagamentos({ turnoId, terminalId = null, dono = false }) {
  if (!turnoId) { showToast('Abra o caixa primeiro.'); return; }
  const ov = document.createElement('div');
  ov.className = 'gc-overlay pdv-modal-fundo';
  ov.innerHTML = `<div class="card pdv-modal pdv-hist" role="dialog" aria-modal="true" aria-labelledby="hist-tit">
    <h3 id="hist-tit">📜 Histórico de pagamentos deste turno</h3>
    <div data-corpo>
      <p class="pdv-hist-aviso">🔐 Mostra quanto entrou em cada forma de pagamento, então só abre com o PIN do supervisor. Fica registrado na auditoria que o histórico foi aberto antes da contagem.</p>
      <form data-form novalidate>
        ${dono ? '' : '<label>PIN do supervisor<input data-pin type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" placeholder="••••" /></label>'}
        <p class="pdv-erro" data-erro role="alert"></p>
        <button class="btn-primary" type="submit">${dono ? 'Abrir o histórico' : 'Conferir o PIN e abrir'}</button>
      </form>
    </div>
    <button type="button" class="btn-outline-sm" data-fechar style="width:100%; margin-top:10px;">Fechar</button>
  </div>`;
  document.body.appendChild(ov);
  const fechar = () => { ov.remove(); document.removeEventListener('keydown', esc_); };
  const esc_ = (e) => { if (e.key === 'Escape') fechar(); };
  document.addEventListener('keydown', esc_);
  ov.querySelector('[data-fechar]').onclick = fechar;
  ov.onclick = (e) => { if (e.target === ov) fechar(); };
  const pin = ov.querySelector('[data-pin]');
  if (pin) pin.focus();
  ov.querySelector('[data-form]').onsubmit = async (e) => {
    e.preventDefault();
    const btn = ov.querySelector('[data-form] button');
    const erro = ov.querySelector('[data-erro]');
    btn.disabled = true; erro.textContent = '';
    try {
      const d = await chamar('/api/pdv', { acao: 'historicoPagamentos', turnoId, terminalId: terminalId || undefined, pin: pin ? pin.value.trim() : '' });
      ov.querySelector('[data-corpo]').innerHTML = htmlHistorico(d);
    } catch (err) {
      erro.textContent = err instanceof TypeError ? 'Sem internet: o histórico abre só online.' : err.message;
      if (pin) { pin.value = ''; pin.focus(); }
      btn.disabled = false;
    }
  };
}
