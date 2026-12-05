// Tela da cozinha / separação (KDS): só os itens, em letra grande, sem valores nem dados do cliente.
// Escura (#0F172A), 1 barra de topo, 3 etapas: Novos → Em preparo → Prontos.
// Celular (< 768 px): 3 abas. Tablet/TV (≥ 768 px): 3 colunas na altura da tela.
import { db, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { avisarCliente } from './notificar.js';
import { collection, query, where, onSnapshot, doc, updateDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

let audio = null;
let somLigado = false;
const conhecidos = new Set();

function bipe() {
  if (!audio || !somLigado) return;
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

const inicioDe = (p) => p.pagoEm?.toMillis ? p.pagoEm.toMillis() : p.criadoEm?.toMillis ? p.criadoEm.toMillis() : (typeof p.criadoEm === 'number' ? p.criadoEm : null);
const minutosDesde = (p) => { const t = inicioDe(p); return t ? Math.max(0, Math.floor((Date.now() - t) / 60000)) : 0; };
// 0–10 min neutro · 11–20 âmbar · mais de 20 vermelho
const corTempo = (min) => (min > 20 ? 'kds-t-vermelho' : min > 10 ? 'kds-t-ambar' : 'kds-t-neutro');
const etapaDe = (p) => (p.status === 'novo' ? 'novo' : p.pronto ? 'pronto' : 'preparo');

function modalidade(p) {
  if (p.origem === 'pdv' && p.tipoEntrega !== 'entrega') return '<span class="kds-mod kds-mod-balcao">🧾 BALCÃO</span>';
  return p.tipoEntrega === 'retirada'
    ? '<span class="kds-mod kds-mod-retirada">🏪 RETIRADA</span>'
    : '<span class="kds-mod kds-mod-entrega">🛵 ENTREGA</span>';
}

export function iniciarKds(nome = '', { voltar = false } = {}) {
  const varejo = AppState.lojaDados.layoutVitrine === 'varejo';
  const P = varejo
    ? { icone: '📦', area: 'Separação', iniciar: '▶ Iniciar separação', etapa: 'Separando' }
    : { icone: '👨‍🍳', area: 'Cozinha', iniciar: '▶ Iniciar preparo', etapa: 'Em preparo' };
  const ETAPAS = [
    { id: 'novo', titulo: '🆕 Novos' },
    { id: 'preparo', titulo: `🔥 ${P.etapa}` },
    { id: 'pronto', titulo: '✅ Prontos' }
  ];

  // O topo geral (nome + "Modo Cozinha" + troca de modo) some: a cozinha tem a sua barra única
  document.getElementById('global-topbar')?.classList.add('hidden');
  document.documentElement.classList.add('kds-modo');

  const root = document.getElementById('app-root');
  root.innerHTML = `
    <div class="kds-tela">
      <header class="kds-barra">
        <strong class="kds-loja">${esc(AppState.lojaDados.nome)}</strong>
        <span class="kds-selo" title="${P.area}">${P.icone}<span class="kds-selo-txt"> ${P.area}</span></span>
        <span id="kds-online" class="kds-online" role="status">🟢 Online</span>
        <span class="kds-espaco"></span>
        ${voltar ? `<a id="kds-voltar" class="kds-btn-topo" href="/${encodeURIComponent(AppState.slug)}/painel" title="Voltar ao balcão">← Balcão</a>` : ''}
        <button type="button" id="kds-sair" class="kds-btn-topo">Sair</button>
      </header>
      <div class="kds-ferramentas">
        <button type="button" id="kds-som" class="kds-som kds-som-off" aria-pressed="false">🔇 Som desligado — toque para ligar</button>
        <button type="button" id="kds-simular" class="kds-simular">🧪 Simular pedido teste</button>
      </div>
      <nav class="kds-abas" id="kds-abas" role="tablist">
        ${ETAPAS.map((e, i) => `<button type="button" role="tab" data-etapa="${e.id}" class="${i === 0 ? 'ativa' : ''}">${e.titulo} <b data-cont="${e.id}">0</b></button>`).join('')}
      </nav>
      <div class="kds-grade" id="kds-lista">
        ${ETAPAS.map((e, i) => `
          <section class="kds-coluna ${i === 0 ? 'ativa' : ''}" data-coluna="${e.id}">
            <h2 class="kds-col-titulo">${e.titulo} <b data-cont="${e.id}">0</b></h2>
            <div class="kds-col-lista" data-lista="${e.id}"><p class="kds-vazio">Carregando pedidos...</p></div>
          </section>`).join('')}
      </div>
    </div>
  `;

  // Sair: usa o mesmo botão de sair do app (mesmo login de sempre)
  document.getElementById('kds-sair').onclick = () => {
    if (!confirm('Sair da conta nesta tela?')) return;
    document.getElementById('btn-auth-action')?.click();
  };
  const voltarEl = document.getElementById('kds-voltar');
  if (voltarEl) voltarEl.onclick = (e) => { if (!confirm('Sair da cozinha e voltar ao balcão?')) e.preventDefault(); };

  // Som: verde quando ligado; âmbar piscando quando desligado
  const btnSom = document.getElementById('kds-som');
  const desenharSom = () => {
    btnSom.className = `kds-som ${somLigado ? 'kds-som-on' : 'kds-som-off'}`;
    btnSom.textContent = somLigado ? '🔊 Som ligado' : '🔇 Som desligado — toque para ligar';
    btnSom.setAttribute('aria-pressed', String(somLigado));
  };
  btnSom.onclick = async () => {
    if (somLigado) { somLigado = false; desenharSom(); return; }
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') await audio.resume();
    } catch (_) {}
    somLigado = true;
    desenharSom();
    bipe();
    try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (_) {}
  };
  desenharSom();

  // Abas (celular)
  let abaAtiva = 'novo';
  const trocarAba = (id) => {
    abaAtiva = id;
    root.querySelectorAll('#kds-abas [data-etapa]').forEach(b => { b.classList.toggle('ativa', b.dataset.etapa === id); b.setAttribute('aria-selected', String(b.dataset.etapa === id)); });
    root.querySelectorAll('.kds-coluna').forEach(c => c.classList.toggle('ativa', c.dataset.coluna === id));
  };
  root.querySelectorAll('#kds-abas [data-etapa]').forEach(b => b.onclick = () => trocarAba(b.dataset.etapa));

  // Pedido de teste: só nesta tela, nunca vai para o banco
  let teste = null;
  document.getElementById('kds-simular').onclick = () => {
    if (teste) { showToast('O pedido teste já está na tela.'); return; }
    teste = {
      id: '__teste', teste: true, numeroPedido: 'TESTE-01', status: 'novo', pronto: false, tipoEntrega: 'entrega',
      criadoEm: Date.now(),
      itens: varejo
        ? [{ quantidade: 1, nome: 'Camiseta básica', detalhes: ['Tam. M', 'Preta'] }, { quantidade: 2, nome: 'Meia esportiva' }]
        : [{ quantidade: 1, nome: 'Pizza grande calabresa', detalhes: ['Borda catupiry'] }, { quantidade: 2, nome: 'Refrigerante lata' }],
      observacao: 'Pedido de teste — sem cebola'
    };
    if (audio && somLigado) bipe(); else showToast('🧪 Pedido teste criado. Ligue o 🔊 som para ouvir o aviso.');
    trocarAba('novo');
    render();
  };

  let ultimos = [];
  const cartao = (p) => {
    const min = minutosDesde(p);
    const etapa = etapaDe(p);
    let botao;
    if (p.teste) {
      botao = etapa === 'novo' ? `<button type="button" class="kds-acao kds-acao-iniciar" data-teste="iniciar">${P.iniciar}</button>`
        : etapa === 'preparo' ? `<button type="button" class="kds-acao kds-acao-pronto" data-teste="pronto">✅ Marcar pronto</button>`
        : `<button type="button" class="kds-acao kds-acao-desfazer" data-teste="concluir">🏁 Concluir teste</button>`;
    } else {
      botao = etapa === 'novo' ? `<button type="button" class="kds-acao kds-acao-iniciar" data-aceitar="${esc(p.id)}">${P.iniciar}</button>`
        : etapa === 'preparo' ? `<button type="button" class="kds-acao kds-acao-pronto kds-pronto" data-pronto="${esc(p.id)}">✅ Marcar pronto</button>`
        : `<button type="button" class="kds-acao kds-acao-desfazer" data-desfazer="${esc(p.id)}">↩ Voltar para preparo</button>`;
    }
    return `
      <article class="kds-card kds-etapa-${etapa} ${p.teste ? 'kds-card-teste' : ''}">
        <div class="kds-topo">
          <strong class="kds-num">#${esc(p.numeroPedido || p.id.slice(0, 4))}</strong>
          ${modalidade(p)}
          <span class="kds-tempo ${corTempo(min)}">⏱ ${min} min</span>
        </div>
        ${p.teste ? '<div class="kds-aviso-teste">🧪 Teste — só nesta tela, não vai para o balcão</div>' : ''}
        ${p.liberadoEm ? '<div class="kds-liberado">📤 Balcão já chamou o motoboy</div>' : ''}
        <ul class="kds-itens">
          ${(p.itens || []).map(i => `
            <li><span class="kds-qtd">${esc(i.quantidade)}x</span> ${esc(i.nome)}
              ${i.detalhes?.length ? `<div class="kds-det">${esc(i.detalhes.join(' • '))}</div>` : ''}
            </li>`).join('')}
        </ul>
        ${p.observacao ? `<div class="kds-obs">📝 ${esc(p.observacao)}</div>` : ''}
        ${botao}
      </article>`;
  };

  const render = () => {
    if (!document.getElementById('kds-lista')) return;
    const todos = teste ? [teste, ...ultimos] : ultimos;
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
    root.querySelectorAll('[data-teste]').forEach(b => b.onclick = () => {
      const a = b.dataset.teste;
      if (a === 'iniciar') { teste.status = 'preparo'; trocarAba('preparo'); }
      else if (a === 'pronto') { teste.pronto = true; trocarAba('pronto'); }
      else { teste = null; showToast('✅ Teste concluído. Está tudo funcionando!'); trocarAba('novo'); }
      render();
    });
  };

  const atualizar = async (botao, id, dados) => {
    botao.disabled = true;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', id), { ...dados, atualizadoEm: serverTimestamp() });
      if (dados.status) avisarCliente(id);
    } catch (err) {
      console.error(err);
      botao.disabled = false;
      showToast('Erro ao atualizar o pedido.');
    }
  };

  // Indicador Online: internet do aparelho + conexão com o banco
  const onlineEl = document.getElementById('kds-online');
  let doCache = false;
  const desenharOnline = () => {
    if (!onlineEl) return;
    const ok = navigator.onLine !== false && !doCache;
    onlineEl.textContent = ok ? '🟢 Online' : '🔴 Sem conexão';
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
      const tempo = (p) => inicioDe(p) || Date.now();
      ultimos = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => tempo(a) - tempo(b));
      const primeiraCarga = conhecidos.size === 0;
      let chegou = false;
      ultimos.forEach(p => { if (!conhecidos.has(p.id)) { if (!primeiraCarga) chegou = true; conhecidos.add(p.id); } });
      if (chegou) bipe();
      render();
    },
    (err) => {
      console.error(err);
      if (onlineEl) { onlineEl.textContent = '🔴 Sem conexão'; onlineEl.classList.add('kds-offline'); }
      const lista = root.querySelector('[data-lista="novo"]');
      if (lista) lista.innerHTML = err && err.code === 'permission-denied'
        ? '<p class="kds-vazio">🔒 Esta conta não tem acesso aos pedidos desta loja. Peça ao dono para conferir o cadastro em ⚙ Configurações → Equipe (e entre de novo).</p>'
        : '<p class="kds-vazio">📵 Não foi possível carregar os pedidos (internet?). A tela tenta de novo sozinha; se continuar, feche e abra o app.</p>';
    }
  );
  setInterval(render, 30000); // atualiza os minutos
}
