// 📲 Pedido pelo QR Code da mesa (celular do cliente, sem login).
// - O QR de cada mesa leva /{loja}?mesa=07&k=CÓDIGO. O código fica guardado nesta aba e sai do endereço.
// - O cliente usa o mesmo cardápio; o botão da sacola vira "Enviar para a mesa" (sem endereço e sem pagar agora).
// - O pedido vai para a conta da mesa: o garçom confirma (ou vai direto, se o dono escolheu) e a cozinha recebe.
// - "Minha conta", "Chamar garçom" e "Pedir a conta". Tudo passa pelo servidor (/api/mesa-qr), que confere o código e os preços.
import { showToast, esc, formatarCentavos } from './config.js';

const CHAVE = (lojaId) => `mesa_qr_${lojaId}`;
let ctx = null;        // { lojaId, mesa, k }
let info = null;       // última resposta do servidor
let erroQr = '';       // QR inválido/desatualizado
let timer = null, ate = 0;
let chaveEnvio = null; // a mesma chave se a internet repetir o envio (o servidor não duplica)

const novaChave = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`.replace(/[^A-Za-z0-9]/g, '');
function meuId() {
  try {
    let c = localStorage.getItem('mesa_cid');
    if (!c || !/^[A-Za-z0-9]{8,40}$/.test(c)) { c = novaChave().slice(0, 20); localStorage.setItem('mesa_cid', c); }
    return c;
  } catch (_) { return (ctx && ctx.cidMem) || (ctx.cidMem = novaChave().slice(0, 20)); }
}
const meuNome = () => { try { return localStorage.getItem('mesa_nome') || ''; } catch (_) { return ''; } };
const guardarNome = (n) => { try { localStorage.setItem('mesa_nome', n); } catch (_) {} };

// Lê o QR do endereço (ou desta aba, se a página recarregou)
export function lerMesaQr(lojaId) {
  let url;
  try { url = new URL(window.location.href); } catch (_) { return null; }
  const mesa = url.searchParams.get('mesa'), k = url.searchParams.get('k');
  if (mesa && k && /^\d{1,2}$/.test(mesa) && /^[A-Za-z0-9]{8,40}$/.test(k)) {
    ctx = { lojaId, mesa: mesa.padStart(2, '0'), k };
    try { sessionStorage.setItem(CHAVE(lojaId), JSON.stringify({ ...ctx, em: Date.now() })); } catch (_) {}
    url.searchParams.delete('mesa'); url.searchParams.delete('k');
    try { history.replaceState(history.state, '', url.pathname + (url.search || '') + url.hash); } catch (_) {}
    return ctx;
  }
  try {
    const c = JSON.parse(sessionStorage.getItem(CHAVE(lojaId)) || 'null');
    if (c && c.mesa && c.k && Date.now() - Number(c.em || 0) < 8 * 3600000) { ctx = { lojaId, mesa: c.mesa, k: c.k }; return ctx; }
  } catch (_) {}
  return null;
}
export const podePedirNaMesa = () => Boolean(ctx && info && info.modo !== 'desligado' && !erroQr);

async function api(acao, extra = {}) {
  const r = await fetch('/api/mesa-qr', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lojaId: ctx.lojaId, mesa: ctx.mesa, k: ctx.k, cid: meuId(), acao, ...extra }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.erro || 'Não foi possível agora. Tente de novo.'); e.status = r.status; throw e; }
  return d;
}

// Faixa "Você está na Mesa 07" no topo do cardápio
export async function iniciarMesaCliente() {
  if (!ctx) return;
  document.documentElement.classList.add('vt-mesa-modo');
  desenharFaixa();
  try { info = await api('entrar'); erroQr = ''; }
  catch (err) { erroQr = err.status ? err.message : ''; if (!err.status) showToast('Sem internet agora. Tente de novo em instantes.'); }
  desenharFaixa();
  acompanhar();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') atualizar(); });
}

function ultimoPedido() { return info && (info.pedidos || []).slice(-1)[0]; }
function textoStatus(p) {
  if (!p) return '';
  if (p.status === 'pendente') return ['⏳', 'Pedido recebido! O garçom vai confirmar.', 'mq-st-espera'];
  if (p.status === 'recusado') return ['❌', `O garçom não confirmou o último pedido${p.motivo ? `: ${p.motivo}` : ''}. Chame o garçom se precisar.`, 'mq-st-nao'];
  if (p.cozinha === 'pronto') return ['✅', 'Pronto! Já vai para a sua mesa.', 'mq-st-ok'];
  if (p.cozinha === 'servido' || p.cozinha === 'sem_cozinha') return ['🍽', 'Pedido entregue na mesa. Bom apetite!', 'mq-st-ok'];
  if (p.cozinha === 'preparo') return ['👨‍🍳', 'Na cozinha: preparando o seu pedido.', 'mq-st-coz'];
  return ['👨‍🍳', `Confirmado${p.porNome && p.porNome !== 'automático' ? ` por ${p.porNome}` : ''}. Na fila da cozinha.`, 'mq-st-coz'];
}
// Passos: Recebido → Na cozinha → Pronto
function passos(p) {
  const n = !p ? 0 : p.status === 'pendente' ? 1 : p.status === 'recusado' ? 0 : ['pronto', 'servido', 'sem_cozinha'].includes(p.cozinha) ? 3 : 2;
  return `<ol class="mq-passos">${['Recebido', 'Na cozinha', 'Pronto'].map((t, i) => `<li class="${i < n ? 'feito' : ''}">${t}</li>`).join('')}</ol>`;
}

function desenharFaixa() {
  const host = document.getElementById('vt-mesa');
  if (!host || !ctx) return;
  if (erroQr) {
    host.innerHTML = `<div class="mq-faixa mq-faixa-erro"><b>⚠️ Mesa ${esc(ctx.mesa)}</b><small>${esc(erroQr)}</small></div>`;
    return;
  }
  if (info && info.modo === 'desligado') {
    host.innerHTML = `<div class="mq-faixa"><div class="mq-tit"><span class="mq-ic" aria-hidden="true">🍽</span><span>Você está na <b>Mesa ${esc(ctx.mesa)}</b><small>Olhe o cardápio à vontade. Para pedir, chame o garçom.</small></span></div></div>`;
    return;
  }
  const p = ultimoPedido();
  const st = textoStatus(p);
  const ativo = p && (p.status === 'pendente' || (p.status === 'confirmado' && !['servido', 'sem_cozinha'].includes(p.cozinha)));
  host.innerHTML = `
    <div class="mq-faixa">
      <div class="mq-tit"><span class="mq-ic" aria-hidden="true">🍽</span><span>Você está na <b>Mesa ${esc(ctx.mesa)}</b><small>Escolha no cardápio e envie para a mesa. Você paga no fim.</small></span></div>
      ${st ? `<div class="mq-st ${st[2]}" role="status"><span aria-hidden="true">${st[0]}</span><span>${esc(st[1])}</span></div>${ativo ? passos(p) : ''}` : ''}
      <div class="mq-botoes">
        <button type="button" data-mq="conta">🧾 Minha conta${info && info.conta && info.conta.total ? ` <b>${formatarCentavos(info.conta.falta)}</b>` : ''}</button>
        <button type="button" data-mq="garcom">🙋 Chamar garçom</button>
        <button type="button" data-mq="pedirconta">💳 Pedir a conta</button>
      </div>
    </div>`;
  host.querySelector('[data-mq="conta"]').onclick = abrirMinhaConta;
  host.querySelector('[data-mq="garcom"]').onclick = (e) => chamar('garcom', e.currentTarget);
  host.querySelector('[data-mq="pedirconta"]').onclick = (e) => chamar('conta', e.currentTarget);
}

async function atualizar() {
  if (!ctx || erroQr) return;
  try { info = await api('status'); desenharFaixa(); redesenharConta(); } catch (_) {}
}
// Enquanto tem pedido esperando ou na cozinha, confere a cada 15 segundos (até 45 minutos)
function acompanhar(reiniciar) {
  if (reiniciar) ate = Date.now() + 45 * 60000;
  if (!ate) ate = Date.now() + 45 * 60000;
  clearTimeout(timer);
  const p = ultimoPedido();
  const ativo = p && (p.status === 'pendente' || (p.status === 'confirmado' && !['servido', 'sem_cozinha'].includes(p.cozinha)));
  const contaAberta = document.getElementById('mq-conta');
  if ((!ativo && !contaAberta) || Date.now() > ate) return;
  timer = setTimeout(async () => { if (document.visibilityState === 'visible') await atualizar(); acompanhar(); }, 15000);
}

async function chamar(tipo, botao) {
  if (tipo === 'conta' && !confirm(`Pedir a conta da mesa ${ctx.mesa}?`)) return;
  if (botao) botao.disabled = true;
  try {
    info = await api('chamar', { tipo, nome: meuNome() });
    showToast(tipo === 'conta' ? '💳 Pronto! O garçom vai trazer a conta.' : '🙋 O garçom foi chamado. Já vem!', 5000);
    desenharFaixa(); redesenharConta();
  } catch (err) { showToast(err.status ? err.message : 'Sem internet agora. Tente de novo.', 5000); }
  if (botao) botao.disabled = false;
}

// ---------- Enviar a sacola para a mesa ----------
// sacola: { itens(), salvar(), limpar() } — a sacola é a mesma da vitrine
export function abrirEnvioMesa(sacola) {
  if (!ctx) return;
  if (!podePedirNaMesa()) { showToast(erroQr || 'Para pedir, chame o garçom.', 5000); return; }
  const modal = document.getElementById('modal-checkout');
  const content = document.getElementById('modal-checkout-conteudo');
  if (!chaveEnvio) chaveEnvio = novaChave();
  const fechar = () => { modal.classList.add('hidden'); };
  const desenhar = () => {
    const itens = sacola.itens();
    if (!itens.length) { fechar(); return; }
    const total = itens.reduce((a, i) => a + i.unitarioCentavos * i.quantidade, 0);
    const qtd = itens.reduce((a, i) => a + i.quantidade, 0);
    content.classList.add('ck2');
    content.innerHTML = `
      <div class="vt-gaveta-alca" aria-hidden="true"></div>
      <div class="ck2-cab">
        <span class="ck2-ic" aria-hidden="true">🍽</span>
        <span class="ck2-tit"><b>Enviar para a Mesa ${esc(ctx.mesa)}</b><small>${qtd} ${qtd === 1 ? 'item' : 'itens'} · vai para a conta da mesa</small></span>
        <button class="ck2-x" type="button" data-x aria-label="Fechar">✕</button>
      </div>
      <div class="ck2-bl">
        ${itens.map((item, idx) => `
          <div class="chk-item">
            <div class="chk-item-nome">
              <strong>${esc(item.nome)}</strong>
              ${(item.detalhes || []).length ? `<small>${esc(item.detalhes.join(' | '))}</small>` : ''}
              ${item.obs ? `<small class="mq-obs">📝 ${esc(item.obs)}</small>` : ''}
              <span class="chk-item-preco">${formatarCentavos(item.unitarioCentavos * item.quantidade)}</span>
              <button type="button" class="mq-obs-btn" data-obs="${idx}">📝 ${item.obs ? 'Mudar observação' : 'Observação (ex.: sem cebola)'}</button>
            </div>
            <div class="chk-qtd" role="group" aria-label="Quantidade de ${esc(item.nome)}">
              ${item.quantidade > 1 ? `<button type="button" data-menos="${idx}" aria-label="Tirar 1">−</button>` : `<button type="button" data-rem="${idx}" aria-label="Tirar ${esc(item.nome)}">🗑️</button>`}
              <span>${esc(item.quantidade)}</span>
              <button type="button" data-mais="${idx}" aria-label="Pôr mais 1" ${item.quantidade >= 20 ? 'disabled' : ''}>+</button>
            </div>
          </div>`).join('')}
      </div>
      <div class="ck2-bl">
        <label class="mq-rot" for="mq-nome">Seu nome <small>(opcional, para o garçom saber de quem é)</small></label>
        <input id="mq-nome" class="mq-campo" type="text" maxlength="30" autocomplete="given-name" placeholder="Ex.: Juliana" value="${esc(meuNome())}" />
        <div class="mq-info">💳 <span><b>Não paga agora.</b> O pedido entra na conta da mesa e você paga no fim, no caixa ou com o garçom.${info.modo === 'confirmar' ? ' O garçom confirma e manda para a cozinha.' : ''}</span></div>
      </div>
      <div class="vt-gaveta-rodape">
        <button type="button" class="btn-primary mq-enviar" data-enviar>🍽 Enviar para a mesa · ${formatarCentavos(total)}</button>
      </div>`;
    content.querySelector('[data-x]').onclick = fechar;
    const mexer = (idx, d) => { const it = sacola.itens()[idx]; if (!it) return; it.quantidade += d; if (it.quantidade <= 0) sacola.itens().splice(idx, 1); sacola.salvar(); chaveEnvio = novaChave(); desenhar(); };
    content.querySelectorAll('[data-mais]').forEach(b => b.onclick = () => mexer(Number(b.dataset.mais), 1));
    content.querySelectorAll('[data-menos]').forEach(b => b.onclick = () => mexer(Number(b.dataset.menos), -1));
    content.querySelectorAll('[data-rem]').forEach(b => b.onclick = () => mexer(Number(b.dataset.rem), -1));
    content.querySelectorAll('[data-obs]').forEach(b => b.onclick = () => {
      const it = sacola.itens()[Number(b.dataset.obs)];
      const t = prompt(`Observação para ${it.nome} (ex.: sem cebola, bem passado):`, it.obs || '');
      if (t === null) return;
      it.obs = t.trim().slice(0, 120); sacola.salvar(); chaveEnvio = novaChave(); desenhar();
    });
    const nome = content.querySelector('#mq-nome');
    const enviar = content.querySelector('[data-enviar]');
    enviar.onclick = async () => {
      const n = nome.value.trim().slice(0, 30);
      guardarNome(n);
      enviar.disabled = true;
      enviar.textContent = 'Enviando...';
      try {
        info = await api('pedir', { chave: chaveEnvio, nome: n, itens: sacola.itens().map(i => ({ produtoId: i.produtoId, quantidade: i.quantidade, selecoes: i.selecoes || {}, ...(i.escolhas ? { escolhas: i.escolhas } : {}), obs: i.obs || '', ...(i.variacao ? { variacao: i.variacao } : {}) })) });
        chaveEnvio = null;
        sacola.limpar();
        fechar();
        desenharFaixa();
        acompanhar(true);
        try { navigator.vibrate && navigator.vibrate(60); } catch (_) {}
        showToast(info.direto ? '✅ Pedido enviado para a cozinha!' : '✅ Pedido enviado! O garçom vai confirmar.', 5000);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (err) {
        showToast(err.status ? err.message : '📵 Sem internet. Toque em Enviar de novo (não vai duplicar).', 6000);
        enviar.disabled = false;
        enviar.textContent = `🍽 Enviar para a mesa · ${formatarCentavos(total)}`;
      }
    };
  };
  desenhar();
  modal.classList.remove('hidden');
  modal.onclick = (e) => { if (e.target === modal) fechar(); };
}

// ---------- Minha conta ----------
function htmlConta() {
  const c = (info && info.conta) || { subtotal: 0, taxa: 0, total: 0, pago: 0, falta: 0 };
  const itens = (info && info.itens) || [];
  const meus = ((info && info.pedidos) || []).slice().reverse();
  const nomeSt = (p) => (p.status === 'pendente' ? '⏳ esperando o garçom' : p.status === 'recusado' ? '❌ não confirmado' : p.cozinha === 'pronto' ? '✅ pronto' : ['servido', 'sem_cozinha'].includes(p.cozinha) ? '🍽 entregue' : p.cozinha === 'preparo' ? '👨‍🍳 preparando' : '👨‍🍳 na fila da cozinha');
  return `
    <div class="vt-gaveta-alca" aria-hidden="true"></div>
    <div class="ck2-cab">
      <span class="ck2-ic" aria-hidden="true">🧾</span>
      <span class="ck2-tit"><b>Conta da Mesa ${esc(ctx.mesa)}</b><small>${esc((info && info.loja) || '')}${info && info.status === 'fechando' ? ' · conta pedida' : ''}</small></span>
      <button class="ck2-x" type="button" data-x aria-label="Fechar">✕</button>
    </div>
    ${meus.length ? `<div class="ck2-bl"><p class="mq-sub">📲 Seus pedidos pelo celular</p>${meus.map(p => `
      <div class="mq-ped"><span><b>${new Date(p.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</b> ${esc((p.itens || []).map(i => `${i.quantidade}x ${i.nome}`).join(', '))}</span><small class="mq-ped-st">${nomeSt(p)}</small></div>`).join('')}</div>` : ''}
    <div class="ck2-bl">
      ${itens.length ? itens.map(i => `<div class="mq-linha"><span>${esc(i.quantidade)}x ${esc(i.nome)}${(i.detalhes || []).length ? `<small>${esc(i.detalhes.join(' • '))}</small>` : ''}</span><b>${formatarCentavos(i.valorCentavos)}</b></div>`).join('')
        : '<p class="gc-dica">Ainda não tem nada na conta desta mesa.</p>'}
      ${itens.length ? `<div class="mq-totais">
        <div><span>Subtotal</span><b>${formatarCentavos(c.subtotal)}</b></div>
        ${c.comTaxa ? `<div><span>Serviço (${esc(c.pct)}%)</span><b>${formatarCentavos(c.taxa)}</b></div>` : ''}
        <div class="mq-total"><span>Total</span><b>${formatarCentavos(c.total)}</b></div>
        ${c.pago ? `<div><span>Já pago</span><b>− ${formatarCentavos(c.pago)}</b></div><div class="mq-total"><span>Falta</span><b>${formatarCentavos(c.falta)}</b></div>` : ''}
      </div>` : ''}
      <p class="gc-dica" style="margin-top:8px;">Valores da loja. O pagamento é feito no fim, no caixa ou com o garçom.</p>
    </div>
    <div class="vt-gaveta-rodape mq-barra2">
      <button type="button" class="btn-outline-sm" data-c="garcom">🙋 Chamar garçom</button>
      <button type="button" class="btn-primary" data-c="conta" ${itens.length ? '' : 'disabled'}>💳 Pedir a conta</button>
    </div>`;
}
function ligarConta(content) {
  content.querySelector('[data-x]').onclick = () => document.getElementById('modal-checkout').classList.add('hidden');
  content.querySelector('[data-c="garcom"]').onclick = (e) => chamar('garcom', e.currentTarget);
  content.querySelector('[data-c="conta"]').onclick = (e) => chamar('conta', e.currentTarget);
}
function redesenharConta() {
  const content = document.getElementById('modal-checkout-conteudo');
  const modal = document.getElementById('modal-checkout');
  if (!content || !modal || modal.classList.contains('hidden') || !content.querySelector('#mq-conta')) return;
  content.innerHTML = `<span id="mq-conta" hidden></span>${htmlConta()}`;
  ligarConta(content);
}
export async function abrirMinhaConta() {
  const modal = document.getElementById('modal-checkout');
  const content = document.getElementById('modal-checkout-conteudo');
  content.classList.add('ck2');
  content.innerHTML = `<span id="mq-conta" hidden></span>${htmlConta()}`;
  ligarConta(content);
  modal.classList.remove('hidden');
  modal.onclick = (e) => { if (e.target === modal) modal.classList.add('hidden'); };
  await atualizar();
  acompanhar(true);
}
