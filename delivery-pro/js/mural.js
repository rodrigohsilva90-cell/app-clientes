// 📌 Mural de avisos da tela principal do painel
// Dono e gerente: o que aconteceu hoje (motoboy encerrou o turno, acerto feito, caixa aberto/fechado,
// garçons, contas e pagamentos da equipe) + os recados do dono.
// Resto da equipe (balcão, cozinha, garçom): só os recados do dono (faixa amarela).
// Os dados vêm do servidor (/api/mural); os recados ficam em lojas/{l}/mural (só o servidor lê e grava).
import { auth, esc, showToast, formatarCentavos } from './config.js';
import { AppState } from './router.js';
import { estadoMural, chaveAvisoMural } from './frete.js';

const INTERVALO_MS = 90000;
// No celular mostra menos (os pedidos ficam logo abaixo); o resto abre em "Ver todos"
const mostrar = () => (window.matchMedia && window.matchMedia('(max-width: 760px)').matches ? 3 : 6);

async function api(corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo na sua conta.');
  const r = await fetch('/api/mural', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível carregar o mural.');
  return d;
}

const fuso = () => (AppState.lojaDados && AppState.lojaDados.fusoHorario) || 'America/Sao_Paulo';
function hora(ms) {
  if (!ms) return '';
  try { return new Intl.DateTimeFormat('pt-BR', { timeZone: fuso(), hour: '2-digit', minute: '2-digit' }).format(new Date(ms)); } catch (_) { return ''; }
}
const dataBr = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');

// 💰 Pagamento da equipe (só o dono): quem vence até depois de amanhã, pelo pagamento combinado
async function eventosEquipe() {
  try {
    const m = await import('./pagamento-combinado.js');
    const pessoas = (await m.apiEquipe({ acao: 'equipeLista' })).pessoas || [];
    const devidas = pessoas.filter(p => (p.aPagarCentavos - (p.valeCentavos || 0)) > 0 && p.freq && (p.ultimoPagamentoEm || p.cicloDesdeEm) && m.proximoVencimento(p))
      .map(p => ({ p, dias: m.diasParaVencer(p) })).filter(x => x.dias !== null && x.dias <= 2);
    if (!devidas.length) return [];
    const total = devidas.reduce((a, x) => a + Math.max(0, x.p.aPagarCentavos - (x.p.valeCentavos || 0)), 0);
    const min = Math.min(...devidas.map(x => x.dias));
    const quando = min < 0 ? 'atrasado' : min === 0 ? 'vence hoje' : min === 1 ? 'vence amanhã' : 'vence em 2 dias';
    const nomes = devidas.slice(0, 3).map(x => String(x.p.nome || '').split(/\s+/)[0]).join(', ') + (devidas.length > 3 ? ` e mais ${devidas.length - 3}` : '');
    return [{ tipo: 'equipe', nivel: min <= 0 ? 'atencao' : 'info', icone: '💰', emMs: null, abrir: 'equipe',
      texto: `Pagar a equipe: ${formatarCentavos(total)} · ${nomes} · ${quando}` }];
  } catch (err) { console.error('mural equipe', err); return []; }
}

// Janela para o dono escrever um recado (com data para sair sozinho, opcional)
function escreverRecado(depois) {
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: fuso(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `
    <div class="card gc-form cfg-janela mu-janela" role="dialog" aria-modal="true" aria-labelledby="mu-tit">
      <h3 id="mu-tit">✍️ Recado para a equipe</h3>
      <p class="cfg-ajuda">Aparece no painel do balcão e nas outras telas da equipe.</p>
      <label>Recado<textarea name="texto" maxlength="200" rows="3" required placeholder="Ex.: Hoje a loja fecha às 22h. Acabou a calabresa."></textarea></label>
      <small class="mu-conta" aria-live="polite">0 de 200</small>
      <label class="mu-ate">Tirar sozinho no fim do dia
        <select name="quando">
          <option value="">Não, fica até eu tirar</option>
          <option value="0" selected>Hoje (${dataBr(hoje)})</option>
          <option value="1">Amanhã</option>
          <option value="7">Daqui a 7 dias</option>
        </select>
      </label>
      <p class="mu-erro" role="alert" hidden></p>
      <div class="mu-botoes">
        <button type="button" class="btn-outline" data-cancelar>Cancelar</button>
        <button type="button" class="btn-primary" data-salvar>📌 Colocar no mural</button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const txt = ov.querySelector('textarea');
  const erro = ov.querySelector('.mu-erro');
  txt.oninput = () => { ov.querySelector('.mu-conta').textContent = `${txt.value.length} de 200`; };
  const fechar = () => ov.remove();
  ov.querySelector('[data-cancelar]').onclick = fechar;
  ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
  setTimeout(() => txt.focus(), 50);
  ov.querySelector('[data-salvar]').onclick = async (e) => {
    const texto = txt.value.trim();
    if (texto.length < 3) { erro.textContent = 'Escreva o recado (pelo menos 3 letras).'; erro.hidden = false; txt.focus(); return; }
    const q = ov.querySelector('select').value;
    let ateDia = null;
    if (q !== '') {
      const [y, m, d] = hoje.split('-').map(Number);
      ateDia = new Date(Date.UTC(y, m - 1, d + Number(q))).toISOString().slice(0, 10);
    }
    const b = e.currentTarget;
    b.disabled = true; b.textContent = 'Salvando…';
    try {
      await api({ acao: 'recado', texto, ateDia });
      fechar();
      showToast('📌 Recado colocado no mural.');
      depois();
    } catch (err) { erro.textContent = err.message; erro.hidden = false; b.disabled = false; b.textContent = '📌 Colocar no mural'; }
  };
}

function htmlRecados(recados, podeTirar) {
  if (!recados.length) return '';
  return `<ul class="mu-recados">${recados.map(r => `
    <li class="mu-recado">
      <span class="mu-recado-ic" aria-hidden="true">📌</span>
      <div class="mu-recado-corpo"><p>${esc(r.texto)}</p>
        <small>${esc(String(r.porNome || 'Dono').split(/\s+/)[0])}${r.emMs ? ` · ${hora(r.emMs)}` : ''}${r.ateDia ? ` · sai ${dataBr(r.ateDia)}` : ''}</small></div>
      ${podeTirar ? `<button type="button" class="mu-tirar" data-tirar="${esc(r.id)}" aria-label="Tirar o recado do mural">Tirar</button>` : ''}
    </li>`).join('')}</ul>`;
}

/**
 * Mural completo (dono e gerente) no painel.
 * @param {HTMLElement} el
 * @param {{ dono: boolean, abrir: Record<string, () => void> }} opcoes
 */
export function montarMural(el, { dono = false, abrir = {}, modo = 'cartao' } = {}) {
  if (!el) return () => {};
  let todos = false;
  // 'lado' (computador): coluna ao lado dos botões, mostra tudo com rolagem
  // 'recolhivel' (celular): uma linha "📌 Mural de avisos (N) ▾" que abre ao tocar (lembra neste aparelho)
  const chaveAberto = `dp_mural_aberto_${AppState.lojaId}`;
  let aberto = modo !== 'recolhivel';
  if (modo === 'recolhivel') { try { aberto = localStorage.getItem(chaveAberto) === '1'; } catch (_) {} }
  let dados = { recados: [], eventos: [], historico: [] };
  let verHistorico = false;
  let falhou = false;
  let parado = false;

  const desenhar = () => {
    const estado = estadoMural([...(dados.eventos || []), ...(dados.historico || [])],
      Object.fromEntries((dados.eventos || []).filter(e => e.visto).map(e => [chaveAvisoMural(e), 1])),
      Object.fromEntries((dados.historico || []).map(e => [chaveAvisoMural(e), 1])));
    const ev = estado.ativos;
    const visiveis = todos || modo === 'lado' ? ev : ev.slice(0, mostrar());
    const atencao = estado.badge; // v316: selo só do não visto
    el.classList.remove('hidden');
    marcarPai(el, true);
    el.classList.toggle('mu-fechado', !aberto);
    const titulo = `📌 Mural de avisos ${atencao ? `<b class="mu-badge" title="Pedem atenção">${atencao}</b>` : ''}`;
    const nRecados = (dados.recados || []).length;
    const previa = !aberto ? (dados.recados || [])[0]?.texto || (ev[0] && ev[0].nivel === 'atencao' ? ev[0].texto : '') : '';
    el.innerHTML = `
      <div class="mu-cab">
        ${modo === 'recolhivel'
          ? `<button type="button" class="mu-abrir" data-abrir aria-expanded="${aberto}"><span class="mu-tit">${titulo}${nRecados ? ' <span class="mu-pino" title="Recados">📌' + nRecados + '</span>' : ''}</span>${previa ? `<small class="mu-previa">${esc(previa)}</small>` : ''}<span class="mu-seta-abrir" aria-hidden="true">${aberto ? '▴' : '▾'}</span></button>`
          : `<h3 class="mu-tit">${titulo}</h3>`}
        ${dono && aberto ? '<button type="button" class="btn-outline-sm mu-escrever" data-escrever>✍️ Recado</button>' : ''}
      </div>
      ${aberto ? corpo(visiveis, ev, estado) : ''}`;
    const ab = el.querySelector('[data-abrir]');
    if (ab) ab.onclick = () => { aberto = !aberto; try { localStorage.setItem(chaveAberto, aberto ? '1' : '0'); } catch (_) {} desenhar(); };
    if (aberto) ligar(visiveis);
  };
  const corpo = (visiveis, ev, estado = { historico: [] }) => `
      ${htmlRecados(dados.recados || [], dono)}
      ${ev.length ? `<h4 class="mu-sub">Hoje</h4>
      <ul class="mu-lista">${visiveis.map((e, i) => {
        const pode = e.abrir && abrir[e.abrir];
        const corpo = `<span class="mu-ic" aria-hidden="true">${e.icone || '•'}</span><span class="mu-txt">${esc(e.texto)}</span>${e.emMs ? `<time class="mu-hora">${hora(e.emMs)}</time>` : ''}`;
        const acoes = `<span class="mu-acoes">
          ${!e.visto ? `<button type="button" class="btn-outline-sm" data-marcar="visto" data-chave="${esc(e.chave)}">✓ Já vi</button>` : ''}
          ${e.exigeAcao
            ? `<span class="mu-exige">⚠️ Precisa resolver: toque no aviso para abrir a tela do problema.</span>`
            : `<button type="button" class="btn-outline-sm" data-marcar="resolvido" data-chave="${esc(e.chave)}">✔ Resolvido</button>`}
        </span>`;
        return `<li class="mu-item mu-${esc(e.nivel || 'info')}${e.visto ? ' mu-visto' : ''}">${pode ? `<button type="button" class="mu-ir" data-ir="${i}">${corpo}<span class="mu-seta" aria-hidden="true">›</span></button>` : `<div class="mu-ir mu-sem-acao">${corpo}</div>`}${acoes}</li>`;
      }).join('')}</ul>
      ${modo !== 'lado' && ev.length > mostrar() ? `<button type="button" class="tm-link mu-mais" data-mais>${todos ? 'Mostrar menos' : `Ver todos (${ev.length})`}</button>` : ''}
      ${ev.some(e => !e.visto) ? '<button type="button" class="tm-link" data-marcar-todos>✓ Marcar todos como vistos</button>' : ''}
      ${estado.historico.length ? `<button type="button" class="tm-link" data-historico>${verHistorico ? 'Esconder resolvidos' : `🕘 Resolvidos (${estado.historico.length})`}</button>
        ${verHistorico ? `<ul class="mu-lista mu-historico">${estado.historico.map(e => `<li class="mu-item"><div class="mu-ir mu-sem-acao"><span class="mu-ic">✔</span><span class="mu-txt">${esc(e.texto)}</span></div><span class="mu-acoes"><button type="button" class="btn-outline-sm" data-marcar="reabrir" data-chave="${esc(e.chave)}">↩ Reabrir</button></span></li>`).join('')}</ul>` : ''}` : ''}`
      : `<p class="mu-vazio">${falhou ? '📵 Não deu para carregar os avisos agora. A tela tenta de novo sozinha.' : '😌 Tudo tranquilo por aqui. Quando um motoboy encerrar o turno, um caixa fechar ou tiver conta para pagar, aparece aqui.'}</p>`}`;
  const ligar = (visiveis) => {
    const esc_ = el.querySelector('[data-escrever]');
    if (esc_) esc_.onclick = () => escreverRecado(atualizar);
    const mais = el.querySelector('[data-mais]');
    if (mais) mais.onclick = () => { todos = !todos; desenhar(); };
    el.querySelectorAll('[data-ir]').forEach(b => { b.onclick = () => { const e = visiveis[Number(b.dataset.ir)]; if (e && abrir[e.abrir]) abrir[e.abrir](e); }; });
    const marcar = async (chaves, como) => {
      try { await api({ acao: 'marcar', chaves, como }); showToast(como === 'resolvido' ? '✔ Aviso resolvido. Saiu do mural e ficou no histórico.' : como === 'reabrir' ? 'Aviso reaberto.' : '✓ Marcado como visto.'); atualizar(); }
      catch (err) { showToast(err.message, 6000); }
    };
    el.querySelectorAll('[data-marcar]').forEach(b => { b.onclick = () => marcar([b.dataset.chave], b.dataset.marcar); });
    const mt = el.querySelector('[data-marcar-todos]');
    if (mt) mt.onclick = () => marcar((dados.eventos || []).filter(e => !e.visto).map(e => chaveAvisoMural(e)), 'visto');
    const hist = el.querySelector('[data-historico]');
    if (hist) hist.onclick = () => { verHistorico = !verHistorico; desenhar(); };
    ligarTirar(el, atualizar);
  };

  async function atualizar() {
    if (parado) return;
    try {
      const [d, equipe] = await Promise.all([api({ acao: 'ver' }), dono ? eventosEquipe() : Promise.resolve([])]);
      const peso = { atencao: 0, info: 1, ok: 2 };
      const eventos = [...(d.eventos || []), ...equipe].sort((a, b) => (peso[a.nivel] - peso[b.nivel]) || ((b.emMs || 0) - (a.emMs || 0)));
      dados = { recados: d.recados || [], eventos, historico: d.historico || [] };
      falhou = false;
    } catch (err) { console.error('mural', err); falhou = true; }
    desenhar();
  }

  desenhar();
  atualizar();
  const t = setInterval(() => { if (document.visibilityState === 'visible') atualizar(); }, INTERVALO_MS);
  const vis = () => { if (document.visibilityState === 'visible') atualizar(); };
  document.addEventListener('visibilitychange', vis);
  return () => { parado = true; clearInterval(t); document.removeEventListener('visibilitychange', vis); };
}

// No computador o mural é uma coluna dentro da área dos botões: o pai só abre a coluna quando há o que mostrar
function marcarPai(el, visivel) {
  const pai = el.parentElement;
  if (pai && pai.classList.contains('pt-ferr-corpo')) pai.classList.toggle('com-mural', visivel);
}

function ligarTirar(el, depois) {
  el.querySelectorAll('[data-tirar]').forEach(b => {
    b.onclick = async () => {
      if (!confirm('Tirar este recado do mural?')) return;
      b.disabled = true;
      try { await api({ acao: 'tirar', id: b.dataset.tirar }); showToast('Recado tirado do mural.'); depois(); }
      catch (err) { b.disabled = false; showToast(err.message, 5000); }
    };
  });
}

/**
 * Só os recados do dono (balcão, cozinha, garçom). Some quando não há recado.
 * @param {HTMLElement} el
 */
export function montarRecados(el) {
  if (!el) return () => {};
  let parado = false;
  async function atualizar() {
    if (parado) return;
    let recados = [];
    try { recados = (await api({ acao: 'ver' })).recados || []; } catch (err) { console.error('recados', err); return; }
    el.classList.toggle('hidden', !recados.length);
    marcarPai(el, recados.length > 0);
    el.innerHTML = recados.length ? htmlRecados(recados, false) : '';
  }
  atualizar();
  const t = setInterval(() => { if (document.visibilityState === 'visible') atualizar(); }, INTERVALO_MS);
  const vis = () => { if (document.visibilityState === 'visible') atualizar(); };
  document.addEventListener('visibilitychange', vis);
  return () => { parado = true; clearInterval(t); document.removeEventListener('visibilitychange', vis); };
}
