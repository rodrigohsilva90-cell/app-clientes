// Tela da cozinha / separação (KDS): só os itens, em letra grande, sem valores nem dados do cliente.
// Escura (#0F172A), 1 barra de topo de 48 px (loja · selo · Som · ● online · Sair), 3 etapas: Novos → Preparo → Prontos.
// A tela fica acesa sozinha (Wake Lock) enquanto a cozinha estiver aberta.
// Celular (< 768 px): 3 abas. Tablet/TV (≥ 768 px): 3 colunas na altura da tela.
import { db, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { avisarCliente } from './notificar.js';
import { somLigado as somDaTela, definirSom, contextoSom, destravarSom, prepararSom } from './som.js';
import { usaSeparacao, rotuloPreparo } from './frete.js';
import { collection, query, where, onSnapshot, doc, updateDoc, getDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

let audio = null;
// 🔊 Som vem ligado (20/12/2026); a cozinha só desliga e liga de novo no botão. Destrava no primeiro toque na tela.
let somLigado = somDaTela('kds');
const conhecidos = new Set();

function bipe() {
  if (!somLigado) return;
  audio = audio || contextoSom();
  if (!audio) return;
  try { if (audio.state !== 'running') audio.resume(); } catch (_) {}
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.frequency.setValueAtTime(880, audio.currentTime);
  osc.frequency.setValueAtTime(1100, audio.currentTime + 0.15);
  gain.gain.setValueAtTime(0.3, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.01, audio.currentTime + 0.5);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start();
  osc.stop(audio.currentTime + 0.5);
}

const inicioDe = (p) => p.agendaLiberadaEm?.toMillis ? p.agendaLiberadaEm.toMillis() : p.pagoEm?.toMillis ? p.pagoEm.toMillis() : p.criadoEm?.toMillis ? p.criadoEm.toMillis() : (typeof p.criadoEm === 'number' ? p.criadoEm : null);
const minutosDesde = (p) => { const t = inicioDe(p); return t ? Math.max(0, Math.floor((Date.now() - t) / 60000)) : 0; };
// 0–10 min neutro · 11–20 âmbar · mais de 20 vermelho
const corTempo = (min) => (min > 20 ? 'kds-t-vermelho' : min > 10 ? 'kds-t-ambar' : 'kds-t-neutro');
// Tempo legível (v293): 2649 min vira "1 d 20 h"; pedido antigo ganha destaque
export const tempoTexto = (min) => (min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min` : `${Math.floor(min / 1440)} d ${Math.floor((min % 1440) / 60)} h`);
// Cancelado (venda estornada, pedido cancelado): fica em "Novos", no topo, em vermelho, até a cozinha tocar em "Ciente"
const etapaDe = (p) => (p._cancelado || p.cancelado ? 'novo' : p.status === 'novo' ? 'novo' : p.pronto ? 'pronto' : 'preparo');
// 🍳 Vai para a cozinha? Exceção do produto (vaiParaKds true/false) ou o padrão da categoria (vaiParaKds:false = não vai)
export function vaiParaCozinha(prod, cats) {
  if (!prod) return true;
  if (prod.vaiParaKds === false) return false;
  if (prod.vaiParaKds === true) return true;
  const c = (cats || []).find(x => x && x.id === prod.categoriaId);
  return !(c && c.vaiParaKds === false);
}
const CHAVE_CIENTE = () => `kds_cancel_ciente_${AppState.lojaId}`;
const lerCientes = () => { try { return new Set(JSON.parse(localStorage.getItem(CHAVE_CIENTE()) || '[]')); } catch (_) { return new Set(); } };
const guardarCiente = (id) => { try { const s = [...lerCientes(), id].slice(-200); localStorage.setItem(CHAVE_CIENTE(), JSON.stringify(s)); } catch (_) {} };
// Ordem da fila: rodada de mesa ganha X minutos de vantagem (o cliente está esperando sentado)
const ordemDe = (p) => ((p._cancelado || p.cancelado) ? -1e15 : p._mesa ? (Number(p.criadoEmMs) || inicioDe(p) || Date.now()) - (Number(p.prioridadeMin) || 0) * 60000 : (inicioDe(p) || Date.now()));

function modalidade(p) {
  if (p._mesa && p.tipo === 'balcao') return `<span class="kds-mod kds-mod-balcao">🧾 Balcão · ${esc(p.terminalNome || 'Caixa')}</span>`;
  if (p._mesa && p.levar) return '<span class="kds-mod kds-mod-mesa">💵 Pago · levar na mesa</span>';
  if (p._mesa) return `<span class="kds-mod kds-mod-mesa">🍽 Rodada ${esc(p.rodada || 1)}${p.origem === 'qr' ? ' · 📲' : ''}</span>`;
  if (p.origem === 'pdv' && p.tipoEntrega !== 'entrega') return '<span class="kds-mod kds-mod-balcao">🧾 Balcão</span>';
  return p.tipoEntrega === 'retirada'
    ? '<span class="kds-mod kds-mod-retirada">🏪 Retirada</span>'
    : '<span class="kds-mod kds-mod-entrega">🛵 Delivery</span>';
}

export function iniciarKds(nome = '', { voltar = false } = {}) {
  const varejo = usaSeparacao(AppState.lojaDados); // v316: pelo ramo, não só pelo layout
  const P = varejo
    ? { icone: '🧺', area: 'Modo separador', iniciar: '▶ Iniciar separação', etapa: 'Separando' }
    : { icone: '👨‍🍳', area: 'Modo separador', iniciar: '▶ Iniciar preparo', etapa: 'Preparo' };
  const ETAPAS = [
    { id: 'novo', titulo: 'Novos' },
    { id: 'preparo', titulo: P.etapa },
    { id: 'pronto', titulo: 'Prontos' }
  ];

  // O topo geral (nome + "Modo separador" + troca de modo) some: a cozinha tem a sua barra única
  document.getElementById('global-topbar')?.classList.add('hidden');
  document.documentElement.classList.add('kds-modo');

  const root = document.getElementById('app-root');
  root.innerHTML = `
    <div class="kds-tela">
      <header class="kds-barra">
        <img class="logo-rh-ic" src="/marca/icone-rh-64.png" alt="RH Delivery" width="32" height="32" />
        <span class="kds-ic" aria-hidden="true">${P.icone}</span>
        <span class="kds-tit"><strong class="kds-loja">${esc(AppState.lojaDados.nome)}</strong><small class="kds-selo">${P.area}</small></span>
        <span class="kds-espaco"></span>
        <button type="button" id="kds-som" class="kds-som kds-som-off" aria-pressed="false">🔇<span class="kds-som-txt"> Ligar som</span></button>
        <span id="kds-online" class="kds-online" role="status" title="Online" aria-label="Online">● <span class="kds-online-txt">Online</span></span>
        ${voltar ? `<a id="kds-voltar" class="kds-btn-topo" href="/${encodeURIComponent(AppState.slug)}/painel" title="Voltar ao balcão" aria-label="Voltar ao balcão">←</a>` : ''}
        <button type="button" id="kds-sair" class="kds-btn-topo">Sair</button>
      </header>
      <div id="kds-recados" class="mu-faixa mu-faixa-escura hidden" aria-live="polite"></div>
      <nav class="kds-abas" id="kds-abas" role="tablist">
        ${ETAPAS.map((e, i) => `<button type="button" role="tab" data-etapa="${e.id}" class="${i === 0 ? 'ativa' : ''}">${e.titulo} <b class="kds-cont kds-c-${e.id}" data-cont="${e.id}">0</b></button>`).join('')}
      </nav>
      <div class="kds-grade" id="kds-lista">
        ${ETAPAS.map((e, i) => `
          <section class="kds-coluna ${i === 0 ? 'ativa' : ''}" data-coluna="${e.id}">
            <h2 class="kds-col-titulo kds-ct-${e.id}"><i class="kds-dot" aria-hidden="true"></i>${e.titulo} <b class="kds-cont kds-c-${e.id}" data-cont="${e.id}">0</b></h2>
            <div class="kds-col-lista" data-lista="${e.id}"><p class="kds-vazio">Carregando pedidos...</p></div>
          </section>`).join('')}
      </div>
    </div>
  `;

  // 📌 Recados do dono (mural)
  import('./mural.js').then(m => m.montarRecados(document.getElementById('kds-recados'))).catch(err => console.error('recados', err));
  // Sair: usa o mesmo botão de sair do app (mesmo login de sempre)
  document.getElementById('kds-sair').onclick = () => {
    if (!confirm('Sair da conta nesta tela?')) return;
    document.getElementById('btn-auth-action')?.click();
  };
  const voltarEl = document.getElementById('kds-voltar');
  // Voltar direto, sem confirmação (v293): o confirm podia não aparecer e o botão parecia quebrado

  // Tela sempre acesa: pede ao entrar e de novo quando a tela volta a aparecer
  let travaTela = null;
  const manterAcesa = async () => {
    if (!document.getElementById('kds-lista') || document.visibilityState !== 'visible') return;
    if (travaTela && !travaTela.released) return;
    try { if ('wakeLock' in navigator) travaTela = await navigator.wakeLock.request('screen'); } catch (_) {}
  };
  manterAcesa();
  document.addEventListener('visibilitychange', manterAcesa);

  // Som: verde quando ligado; âmbar piscando quando desligado
  somLigado = somDaTela('kds');
  const btnSom = document.getElementById('kds-som');
  const desenharSom = () => {
    btnSom.className = `kds-som ${somLigado ? 'kds-som-on' : 'kds-som-off'}`;
    btnSom.innerHTML = somLigado ? '🔊<span class="kds-som-txt"> Som</span>' : '🔇<span class="kds-som-txt"> Ligar som</span>';
    btnSom.title = somLigado ? 'Som ligado (toque para desligar)' : 'Som desligado — toque para ligar';
    btnSom.setAttribute('aria-label', btnSom.title);
    btnSom.setAttribute('aria-pressed', String(somLigado));
  };
  btnSom.onclick = async () => {
    if (somLigado) { somLigado = false; definirSom('kds', false); desenharSom(); return; }
    try {
      audio = audio || contextoSom();
      if (audio && audio.state === 'suspended') await audio.resume();
    } catch (_) {}
    somLigado = true;
    definirSom('kds', true);
    destravarSom();
    desenharSom();
    bipe();
    manterAcesa();
  };
  desenharSom();
  prepararSom();

  // Abas (celular)
  let abaAtiva = 'novo';
  const trocarAba = (id) => {
    abaAtiva = id;
    root.querySelectorAll('#kds-abas [data-etapa]').forEach(b => { b.classList.toggle('ativa', b.dataset.etapa === id); b.setAttribute('aria-selected', String(b.dataset.etapa === id)); });
    root.querySelectorAll('.kds-coluna').forEach(c => c.classList.toggle('ativa', c.dataset.coluna === id));
  };
  root.querySelectorAll('#kds-abas [data-etapa]').forEach(b => b.onclick = () => trocarAba(b.dataset.etapa));

  let pedidosAtivos = [], rodadasMesa = [], canceladosLocais = [];
  let ultimos = [];
  const juntar = () => { ultimos = [...canceladosLocais, ...pedidosAtivos, ...rodadasMesa].sort((a, b) => ordemDe(a) - ordemDe(b)); };
  // Pedido que estava na tela e sumiu: se foi cancelado, mostra em vermelho até alguém tocar em "Ciente"
  const conferirSumidos = (antes, agora) => {
    const ids = new Set(agora.map(p => p.id));
    const cientes = lerCientes();
    antes.filter(p => !ids.has(p.id) && !cientes.has(p.id) && !canceladosLocais.some(c => c.id === p.id)).forEach(p => {
      getDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id)).then(sn => {
        const d = sn.exists() ? sn.data() : null;
        if (!d || d.status !== 'cancelado') return;
        canceladosLocais.push({ ...p, ...d, id: p.id, _cancelado: true });
        bipe(); juntar(); render();
      }).catch(() => {});
    });
  };
  // Cardápio (categoria e produto dizem o que vai para a cozinha): os outros itens do pedido não aparecem aqui
  let cardapioKds = { produtos: [], categorias: [] };
  const lerCardapio = () => getDoc(doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo'))
    .then(sn => { const d = sn.exists() ? sn.data() : {}; cardapioKds = { produtos: d.produtos || [], categorias: d.categorias || [] }; render(); }).catch(() => {});
  const itensDaCozinha = (p) => {
    if (p._mesa) return { itens: p.itens || [], fora: Number(p.itensSemCozinha) || 0 };
    const todos = p.itens || [];
    const itens = todos.filter(i => vaiParaCozinha(cardapioKds.produtos.find(x => x.id === i.produtoId), cardapioKds.categorias));
    return { itens, fora: todos.length - itens.length };
  };
  const cartaoCancelado = (p) => `
      <article class="kds-card kds-card-cancelado" role="alert">
        <div class="kds-topo">
          <strong class="kds-num">${p._mesa && p.tipo !== 'balcao' && p.mesa ? `MESA ${esc(p.mesa)}` : `#${esc(p.numeroPedido || String(p.pedidoId || p.id).slice(0, 4))}`}</strong>
          ${modalidade(p)}
        </div>
        <div class="kds-cancel-aviso">❌ CANCELADO — NÃO PREPARAR</div>
        <ul class="kds-itens">${(itensDaCozinha(p).itens).map(i => `<li class="kds-item-cancelado"><span class="kds-qtd">${esc(i.quantidade)}x</span><span class="kds-nome">${esc(i.nome)}</span></li>`).join('')}</ul>
        <button type="button" class="kds-acao kds-acao-ciente" data-ciente="${esc(p.id)}"${p._mesa ? ' data-mesa="1"' : ''}>👍 Ciente</button>
      </article>`;
  const cartao = (p) => {
    if (p._cancelado || p.cancelado) return cartaoCancelado(p);
    const min = minutosDesde(p);
    const etapa = etapaDe(p);
    const tipo = p._mesa ? ' data-mesa="1"' : '';
    const { itens: itensCoz, fora } = itensDaCozinha(p);
    const botao = etapa === 'novo' ? `<button type="button" class="kds-acao kds-acao-iniciar" data-aceitar="${esc(p.id)}"${tipo}>${P.iniciar}</button>`
      : etapa === 'preparo' ? `<button type="button" class="kds-acao kds-acao-pronto kds-pronto" data-pronto="${esc(p.id)}"${tipo}>✅ Marcar pronto</button>`
      : `${p._mesa ? `<button type="button" class="kds-acao kds-acao-pronto" data-servido="${esc(p.id)}">${p.tipo === 'balcao' ? '🧾 Cliente retirou' : '🍽 Garçom levou'}</button>` : ''}<button type="button" class="kds-acao kds-acao-desfazer" data-desfazer="${esc(p.id)}"${tipo}>↩ Voltar para preparo</button>`;
    const todosCancelados = p._mesa && (p.itens || []).length && (p.itens || []).every(i => i.cancelado);
    return `
      <article class="kds-card kds-etapa-${etapa}${p._mesa ? ' kds-card-mesa' : ''}${min >= 120 ? ' kds-card-antigo' : ''}">
        <div class="kds-topo">
          <strong class="kds-num">${p._mesa && p.tipo !== 'balcao' ? `MESA ${esc(p.mesa)}${p.mesaAntes ? ` <small class="kds-era">(era ${esc(p.mesaAntes)})</small>` : ''}` : `${p._mesa && p.terminalId ? `${esc(p.terminalId)} ` : p.origem === 'pdv' && p.terminalId ? `${esc(p.terminalId)} ` : ''}#${esc(p.numeroPedido || String(p.pedidoId || p.id).slice(0, 4))}`}</strong>
          ${modalidade(p)}
          <span class="kds-tempo ${corTempo(min)}">⏱ ${tempoTexto(min)}</span>
          ${min >= 120 ? '<span class="kds-antigo">⚠️ antigo — confira se ainda vale</span>' : ''}
        </div>
        ${p.liberadoEm ? '<div class="kds-liberado">📤 Balcão já chamou o motoboy</div>' : ''}
        ${p._mesa && p.garcomNome ? `<div class="kds-garcom">🧑 ${esc(p.garcomNome)}${p.origem === 'qr' ? ` · 📲 pedido pelo celular${p.clienteNome ? ` (${esc(p.clienteNome)})` : ''}` : ''}</div>` : ''}
        ${todosCancelados ? '<div class="kds-obs">❌ RODADA CANCELADA pelo garçom: não precisa fazer.</div>' : ''}
        ${!itensCoz.length ? `<div class="kds-obs">🥤 Nada para ${varejo ? 'separar' : 'preparar'}: só itens que não vão para a ${rotuloPreparo(AppState.lojaDados).nome}.</div>` : ''}
        <ul class="kds-itens">
          ${itensCoz.map(i => `
            <li class="${i.cancelado ? 'kds-item-cancelado' : ''}"><span class="kds-qtd">${esc(i.quantidade)}x</span><span class="kds-nome">${esc(i.nome)}${i.cancelado ? ' <b>(CANCELADO)</b>' : ''}
              ${i.detalhes?.length ? `<span class="kds-det">${esc(i.detalhes.join(' • '))}</span>` : ''}
              ${i.obs ? `<span class="kds-det kds-det-obs">📝 ${esc(i.obs)}</span>` : ''}</span>
            </li>`).join('')}
        </ul>
        ${fora && itensCoz.length ? `<div class="kds-det kds-fora">+ ${fora} item(ns) sem preparo (o balcão entrega)</div>` : ''}
        ${p.observacao ? `<div class="kds-obs">📝 ${esc(p.observacao)}</div>` : ''}
        ${botao}
      </article>`;
  };

  const render = () => {
    if (!document.getElementById('kds-lista')) return;
    const todos = ultimos;
    for (const e of ETAPAS) {
      const daEtapa = todos.filter(p => etapaDe(p) === e.id);
      root.querySelectorAll(`[data-cont="${e.id}"]`).forEach(b => { b.textContent = daEtapa.length; });
      const lista = root.querySelector(`[data-lista="${e.id}"]`);
      lista.innerHTML = daEtapa.length ? daEtapa.map(cartao).join('')
        : `<p class="kds-vazio">${e.id === 'novo' ? 'Nenhum pedido novo. 🎉 Pedido novo aparece aqui sozinho, com som.' : e.id === 'preparo' ? 'Nada em preparo agora.' : 'Nenhum pedido pronto esperando.'}</p>`;
    }
    root.querySelectorAll('[data-aceitar]').forEach(b => b.onclick = () => atualizar(b, b.dataset.aceitar, { status: 'preparo', aceitoEm: serverTimestamp() }));
    root.querySelectorAll('[data-pronto]').forEach(b => b.onclick = () => atualizar(b, b.dataset.pronto, { pronto: true, prontoEm: serverTimestamp() }));
    root.querySelectorAll('[data-desfazer]').forEach(b => b.onclick = () => { if (confirm('Voltar este pedido para preparo?')) atualizar(b, b.dataset.desfazer, { pronto: false }); });
    root.querySelectorAll('[data-servido]').forEach(b => b.onclick = () => atualizar(b, b.dataset.servido, { status: 'servido', servidoEm: serverTimestamp() }, true));
    root.querySelectorAll('[data-ciente]').forEach(b => b.onclick = () => {
      if (b.dataset.mesa === '1') return atualizar(b, b.dataset.ciente, { status: 'servido', servidoEm: serverTimestamp() }, true);
      guardarCiente(b.dataset.ciente);
      canceladosLocais = canceladosLocais.filter(x => x.id !== b.dataset.ciente);
      juntar(); render();
    });
  };

  const atualizar = async (botao, id, dados, mesa = botao.dataset.mesa === '1' || botao.dataset.servido !== undefined) => {
    botao.disabled = true;
    try {
      // Rodada de mesa fica em "cozinha" (não é pedido de entrega): sem aviso ao cliente
      await updateDoc(doc(db, 'lojas', AppState.lojaId, mesa ? 'cozinha' : 'pedidos', id), { ...dados, atualizadoEm: serverTimestamp() });
      if (dados.status && !mesa) avisarCliente(id);
    } catch (err) {
      console.error(err);
      botao.disabled = false;
      showToast('Erro ao atualizar o pedido.');
    }
  };

  // Chegou pedido/rodada nova: bipe (não na primeira carga de cada lista)
  const carregado = { p: false, m: false };
  const novidades = (lista, fonte) => {
    juntar();
    let chegou = false;
    lista.forEach(p => { if (!conhecidos.has(p.id)) { if (carregado[fonte]) chegou = true; conhecidos.add(p.id); } });
    carregado[fonte] = true;
    if (chegou) bipe();
    render();
  };

  // Indicador Online: internet do aparelho + conexão com o banco
  const onlineEl = document.getElementById('kds-online');
  let doCache = false;
  const desenharOnline = () => {
    if (!onlineEl) return;
    const ok = navigator.onLine !== false && !doCache;
    onlineEl.innerHTML = ok ? '● <span class="kds-online-txt">Online</span>' : '● Sem conexão';
    onlineEl.title = ok ? 'Online' : 'Sem conexão';
    onlineEl.setAttribute('aria-label', onlineEl.title);
    onlineEl.classList.toggle('kds-offline', !ok);
  };
  window.addEventListener('online', desenharOnline);
  window.addEventListener('offline', desenharOnline);

  onSnapshot(
    query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('status', 'in', ['novo', 'preparo'])),
    { includeMetadataChanges: true },
    (snap) => {
      doCache = !!snap.metadata?.fromCache;
      desenharOnline();
      const antes = pedidosAtivos;
      pedidosAtivos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (carregado.p) conferirSumidos(antes, pedidosAtivos);
      novidades(pedidosAtivos, 'p');
    },
    (err) => {
      console.error(err);
      if (onlineEl) { onlineEl.textContent = '● Sem conexão'; onlineEl.title = 'Sem conexão'; onlineEl.classList.add('kds-offline'); }
      const lista = root.querySelector('[data-lista="novo"]');
      if (lista) lista.innerHTML = err && err.code === 'permission-denied'
        ? '<p class="kds-vazio">🔒 Esta conta não tem acesso aos pedidos desta loja. Peça ao dono para conferir o cadastro em ⚙ Configurações → Equipe (e entre de novo).</p>'
        : '<p class="kds-vazio">📵 Não foi possível carregar os pedidos (internet?). A tela tenta de novo sozinha; se continuar, feche e abra o app.</p>';
    }
  );
  // Tickets da coleção "cozinha": rodadas das mesas e vendas do balcão (só os itens que vão para a cozinha)
  let cancelAntes = new Set();
  onSnapshot(query(collection(db, 'lojas', AppState.lojaId, 'cozinha'), where('status', 'in', ['novo', 'preparo'])), (snap) => {
    rodadasMesa = snap.docs.map(d => ({ id: d.id, ...d.data(), _mesa: true }));
    const cancelAgora = new Set(rodadasMesa.filter(t => t.cancelado).map(t => t.id));
    if (carregado.m && [...cancelAgora].some(id => !cancelAntes.has(id))) bipe();
    cancelAntes = cancelAgora;
    novidades(rodadasMesa, 'm');
  }, (err) => console.error('tickets da cozinha', err));
  lerCardapio();
  setInterval(lerCardapio, 5 * 60000);
  setInterval(render, 30000); // atualiza os minutos
  // Cancelado sem "Ciente": toca de novo a cada 15 s
  setInterval(() => { if (ultimos.some(p => p._cancelado || p.cancelado)) bipe(); }, 15000);
}
