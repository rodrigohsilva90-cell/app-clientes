// Tela do garçom (/loja/garcom): mapa das mesas, lançar rodada para a cozinha e extrato da conta.
// - Mapa: verde = livre · azul = ocupada (valor e tempo) · amarelo = pediu a conta. "Ana vendo..." quando outro garçom está na mesa.
// - Lançar: busca, + / −, observação, barra fixa "Mandar p/ Cozinha". Sem internet, a rodada fica guardada no aparelho
//   e sobe sozinha depois (cada envio tem uma chave: o servidor não duplica).
// - Extrato: rodadas por garçom, itens estornados riscados, "+1 igual", subtotal, 10%, total, pedir a conta, transferir/juntar.
// Tudo que grava passa pelo servidor (/api/mesa), que confere o preço no cardápio.
import { db, auth, showToast, esc, formatarCentavos } from './config.js';
import { AppState } from './router.js';
import { montarItem, opcaoPausada } from './cardapio.js';
import { esgotadoAgora, produtoPausado } from './frete.js';
import { apiMesa, salaoDaLoja } from './config-salao.js';
import { somLigado, contextoSom, botaoSom } from './som.js';
import { collection, query, where, onSnapshot, doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const nn = (n) => String(n).padStart(2, '0');
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const minutosDesde = (ms) => (ms ? Math.max(0, Math.floor((Date.now() - ms) / 60000)) : 0);
const tempoTexto = (min) => (min >= 60 ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}` : `${min} min`);
const hora = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const chaveNova = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

let mesas = {};          // { '04': doc }
let avisos = {};         // { '04': { pend: [pedidos do QR esperando], chamado } } (também de mesa livre)
const vistosAvisos = new Set();
let primeiraMesas = true;
let editandoQr = null;   // { mesa, id, nome } pedido do QR que o garçom está mudando antes de confirmar
let tickets = [];        // rodadas na cozinha (novo/preparo)
let presencas = {};      // { uid: { mesa, nome, em } }
let produtos = [], categorias = [];
let garconsTablet = [];  // [{ id, nome }]
let garcomAtual = null;  // { id, nome, pin } (tablet compartilhado)
let ultimoToque = Date.now();
let meuPapel = 'garcom', meuNome = '';
let aberta = null;       // mesa aberta na folha de baixo
let carrinho = [];       // itens a lançar na mesa aberta
let audio = null;
const prontosAvisados = new Set();
let primeiraCozinha = true;

// PIN do supervisor sem aparecer na tela
function pedirPin(titulo) {
  return new Promise((resolver) => {
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.style.zIndex = '10060';
    ov.innerHTML = `<div class="card gm-pin-card"><h3>${esc(titulo)}</h3>
      <input class="pin-campo gm-pin" type="password" inputmode="numeric" maxlength="4" autocomplete="off" />
      <div style="display:flex; gap:8px;"><button type="button" class="btn-outline-sm" data-x>Cancelar</button><button type="button" class="btn-primary" data-ok>Confirmar</button></div></div>`;
    document.body.appendChild(ov);
    const inp = ov.querySelector('input');
    const fim = (v) => { ov.remove(); resolver(v); };
    ov.querySelector('[data-x]').onclick = () => fim(null);
    const ok = () => { if (!/^\d{4}$/.test(inp.value.trim())) return showToast('Digite os 4 números.'); fim(inp.value.trim()); };
    ov.querySelector('[data-ok]').onclick = ok;
    inp.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
    setTimeout(() => inp.focus(), 50);
  });
}

// ===================== Fila do aparelho (rodadas sem internet) =====================
const filaChave = () => `dp_mesa_fila_${AppState.lojaId}`;
const lerFila = () => { try { return JSON.parse(localStorage.getItem(filaChave()) || '[]'); } catch (_) { return []; } };
const gravarFila = (f) => { try { localStorage.setItem(filaChave(), JSON.stringify(f)); } catch (_) {} };
let enviando = null;
function enviarFila() {
  if (enviando) return enviando;
  enviando = (async () => {
    for (const e of lerFila()) {
      if (!navigator.onLine) break;
      try {
        await apiMesa(e.corpo);
        gravarFila(lerFila().filter(x => x.corpo.chave !== e.corpo.chave));
        showToast(`📤 Rodada guardada da mesa ${e.corpo.mesa} foi enviada.`);
      } catch (err) {
        if (err instanceof TypeError || !err.status) break; // sem internet: tenta depois
        // O servidor recusou (ex.: item saiu do cardápio): tira da fila e avisa
        gravarFila(lerFila().filter(x => x.corpo.chave !== e.corpo.chave));
        showToast(`⚠️ Rodada da mesa ${e.corpo.mesa} não foi aceita: ${err.message}`, 8000);
      }
    }
    desenharRede();
  })().finally(() => { enviando = null; });
  return enviando;
}

function desenharRede() {
  const el = document.getElementById('gm-rede');
  if (!el) return;
  const n = lerFila().length;
  const off = navigator.onLine === false;
  el.textContent = n ? `📵 ${n} rodada(s) guardada(s)` : off ? '● Sem internet' : '● Online';
  el.classList.toggle('gm-rede-off', off || n > 0);
  el.title = n ? 'Sobem sozinhas quando a internet voltar' : off ? 'Sem internet' : 'Online';
}

function bipe() {
  if (!somLigado('garcom')) { try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch (_) {} return; }
  try {
    audio = audio || contextoSom();
    if (audio.state !== 'running') audio.resume();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.setValueAtTime(660, audio.currentTime); o.frequency.setValueAtTime(990, audio.currentTime + 0.12);
    g.gain.setValueAtTime(0.25, audio.currentTime); g.gain.exponentialRampToValueAtTime(0.01, audio.currentTime + 0.45);
    o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.45);
  } catch (_) {}
  try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch (_) {}
}

// Corpo comum: o garçom do tablet (com PIN) assina o envio
const comGarcom = (corpo) => (garcomAtual ? { ...corpo, garcom: { id: garcomAtual.id, pin: garcomAtual.pin } } : corpo);
const autorAtual = () => (garcomAtual ? garcomAtual.nome : meuNome || 'Equipe');

export async function iniciarGarcom(nome = '', { voltar = false, papel = 'garcom' } = {}) {
  meuPapel = papel; meuNome = nome || (auth.currentUser && auth.currentUser.displayName) || '';
  const salao = salaoDaLoja(AppState.lojaDados);
  document.getElementById('global-topbar')?.classList.add('hidden');
  document.documentElement.classList.add('gm-modo');
  const root = document.getElementById('app-root');
  if (!salao.ativo) {
    root.innerHTML = `<div class="card" style="margin:20px auto; max-width:460px;"><h2>🍽 Mesas desligadas</h2>
      <p>O dono liga em ⚙ Configurações → 🍽 Salão e mesas.</p>
      ${voltar ? `<a class="btn-primary" style="display:block; text-align:center; text-decoration:none;" href="/${encodeURIComponent(AppState.slug)}/painel">Voltar ao painel</a>` : '<button class="btn-outline-sm" id="gm-sair">Sair</button>'}</div>`;
    const s = document.getElementById('gm-sair'); if (s) s.onclick = () => document.getElementById('btn-auth-action')?.click();
    return;
  }
  root.innerHTML = `
    <div class="gm-tela">
      <header class="gm-barra">
        <img class="logo-rh-ic" src="/marca/icone-rh-64.png" alt="RH Delivery" width="32" height="32" />
        <span class="gm-ic" aria-hidden="true">🍽️</span>
        <span class="gm-tit"><strong class="gm-loja">${esc(AppState.lojaDados.nome)}</strong><small class="gm-selo">Mesas${meuNome ? ` · ${esc(meuNome)}` : ''}</small></span>
        <span class="gm-espaco"></span>
        <button type="button" id="gm-quem" class="gm-quem" hidden></button>
        <span id="gm-rede" class="gm-rede" role="status">●</span>
        <span id="gm-som"></span>
        ${voltar ? `<a class="gm-btn-topo" href="/${encodeURIComponent(AppState.slug)}/painel" title="Voltar ao painel" aria-label="Voltar ao painel">←</a>` : ''}
        <button type="button" id="gm-sair" class="gm-btn-topo">Sair</button>
      </header>
      <div id="gm-recados" class="mu-faixa hidden" aria-live="polite"></div>
      <div class="gm-resumo" id="gm-resumo" aria-live="polite"></div>
      <div class="gm-mapa" id="gm-mapa"><p class="gc-dica">Carregando as mesas...</p></div>
    </div>`;
  // 📌 Recados do dono (mural)
  import('./mural.js').then(m => m.montarRecados(document.getElementById('gm-recados'))).catch(err => console.error('recados', err));
  document.getElementById('gm-sair').onclick = () => { if (confirm('Sair da conta neste aparelho?')) document.getElementById('btn-auth-action')?.click(); };
  // 🔊 Som ligado por padrão; o garçom só desliga/liga de novo
  { const lugar = document.getElementById('gm-som'); if (lugar) lugar.replaceWith(botaoSom('garcom', { classe: 'gm-btn-topo' })); }
  window.addEventListener('online', () => { desenharRede(); enviarFila(); });
  window.addEventListener('offline', desenharRede);
  setInterval(() => { if (lerFila().length) enviarFila(); }, 15000);
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { ultimoToque = Date.now(); }, { passive: true }));
  // Garçom do tablet sai sozinho depois de 10 minutos sem tocar na tela (outro não lança no nome dele)
  setInterval(() => { if (garcomAtual && Date.now() - ultimoToque > 600000) { garcomAtual = null; desenharQuem(); } }, 30000);
  desenharRede();
  enviarFila();

  // Cardápio (o mesmo da vitrine)
  getDoc(doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo')).then(s => {
    const d = s.exists() ? s.data() : {};
    produtos = (d.produtos || []).filter(p => p && p.id && p.nome);
    categorias = d.categorias || [];
    if (aberta) desenharFolha();
  }).catch(err => { console.error(err); showToast('Não foi possível carregar o cardápio.'); });

  // Garçons do tablet
  apiMesa({ acao: 'garcons' }).then(d => { garconsTablet = d.garcons || []; desenharQuem(); }).catch(() => {});

  const base = ['lojas', AppState.lojaId];
  onSnapshot(collection(db, ...base, 'mesas'), (snap) => {
    mesas = {}; avisos = {};
    let novoAviso = null;
    snap.docs.forEach(d => {
      const m = d.data();
      if (m.status && m.status !== 'livre') mesas[d.id] = { id: d.id, ...m };
      const pend = (m.qrPedidos || []).filter(p => p.status === 'pendente' && Date.now() - Number(p.em || 0) < 3 * 3600000);
      const chamado = m.chamado && Date.now() - Number(m.chamado.em || 0) < 3 * 3600000 ? m.chamado : null;
      if (pend.length || chamado) avisos[d.id] = { pend, chamado };
      // Bipe quando chega pedido do QR ou chamado novo
      [...pend.map(p => `p${p.id}`), ...(chamado ? [`c${d.id}${chamado.em}`] : [])].forEach(k => {
        if (!vistosAvisos.has(k)) { vistosAvisos.add(k); if (!primeiraMesas) novoAviso = { mesa: d.id, tipo: k[0] === 'p' ? 'pedido' : chamado.tipo }; }
      });
    });
    primeiraMesas = false;
    if (novoAviso && document.visibilityState === 'visible') {
      bipe();
      showToast(novoAviso.tipo === 'pedido' ? `📲 Mesa ${novoAviso.mesa} mandou um pedido pelo celular.` : novoAviso.tipo === 'conta' ? `💳 Mesa ${novoAviso.mesa} pediu a conta.` : `🙋 Mesa ${novoAviso.mesa} chamou o garçom.`, 7000);
    }
    desenharMapa();
    if (aberta) desenharFolha();
  }, (err) => {
    console.error(err);
    const mapa = document.getElementById('gm-mapa');
    if (mapa) mapa.innerHTML = `<p class="gc-dica">${err && err.code === 'permission-denied' ? '🔒 Esta conta não tem acesso às mesas. Peça ao dono para conferir em ⚙ Equipe (e entre de novo).' : '📵 Sem conexão com as mesas. A tela tenta de novo sozinha.'}</p>`;
  });
  onSnapshot(query(collection(db, ...base, 'cozinha'), where('status', 'in', ['novo', 'preparo'])), (snap) => {
    tickets = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    let novo = null;
    tickets.filter(t => t.pronto).forEach(t => { if (!prontosAvisados.has(t.id)) { if (!primeiraCozinha) novo = t; prontosAvisados.add(t.id); } });
    primeiraCozinha = false;
    if (novo && document.visibilityState === 'visible') { bipe(); showToast(novo.levar ? `🔔 Mesa ${novo.mesa}: o pedido pago no caixa está pronto. Levar na mesa!` : `🔔 Mesa ${novo.mesa}: rodada ${novo.rodada} está pronta!`, 6000); }
    desenharMapa();
    if (aberta) desenharFolha();
  }, (err) => console.error('cozinha', err));
  onSnapshot(collection(db, ...base, 'mesasPresenca'), (snap) => {
    presencas = {};
    snap.docs.forEach(d => { presencas[d.id] = d.data(); });
    desenharMapa();
  }, () => {});
  setInterval(desenharMapa, 30000);
  // Presença: "Fulano vendo..." enquanto a mesa está aberta neste aparelho
  setInterval(() => { if (aberta) marcarPresenca(aberta); }, 20000);
}

function marcarPresenca(mesa) {
  const u = auth.currentUser;
  if (!u) return;
  setDoc(doc(db, 'lojas', AppState.lojaId, 'mesasPresenca', u.uid), { mesa: mesa || null, nome: autorAtual().slice(0, 40), em: Date.now() }).catch(() => {});
}

function desenharQuem() {
  const b = document.getElementById('gm-quem');
  if (!b) return;
  b.hidden = !garconsTablet.length;
  b.textContent = garcomAtual ? `🧑 ${garcomAtual.nome} ▾` : '🧑 Quem é você?';
  b.classList.toggle('gm-quem-vazio', !garcomAtual);
  b.onclick = escolherGarcom;
}

function escolherGarcom() {
  return new Promise((resolver) => {
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.style.zIndex = '10060'; // por cima da folha da mesa
    ov.innerHTML = `<div class="card gm-pin-card">
      <div style="display:flex; justify-content:space-between; align-items:center;"><h3>Quem está lançando?</h3><button class="btn-outline-sm" data-x>✕</button></div>
      <div class="gm-nomes">${garconsTablet.map(g => `<button type="button" class="gm-nome" data-g="${esc(g.id)}">🧑 ${esc(g.nome)}</button>`).join('')}</div>
      <div data-pin hidden>
        <p style="margin:10px 0 4px;">PIN de <strong data-quem></strong></p>
        <input class="pin-campo gm-pin" type="password" inputmode="numeric" maxlength="4" autocomplete="off" />
        <button type="button" class="btn-primary" data-ok>Entrar</button>
      </div>
      ${garcomAtual ? '<button type="button" class="btn-outline-sm" data-sair-g style="margin-top:10px;">Sair do meu nome</button>' : ''}
    </div>`;
    document.body.appendChild(ov);
    const fechar = (v) => { ov.remove(); resolver(v); };
    ov.querySelector('[data-x]').onclick = () => fechar(null);
    const sairG = ov.querySelector('[data-sair-g]');
    if (sairG) sairG.onclick = () => { garcomAtual = null; desenharQuem(); fechar(null); };
    let escolhido = null;
    ov.querySelectorAll('[data-g]').forEach(b => b.onclick = () => {
      escolhido = garconsTablet.find(g => g.id === b.dataset.g);
      ov.querySelectorAll('[data-g]').forEach(x => x.classList.toggle('ativo', x === b));
      ov.querySelector('[data-pin]').hidden = false;
      ov.querySelector('[data-quem]').textContent = escolhido.nome;
      const inp = ov.querySelector('.gm-pin'); inp.value = ''; inp.focus();
    });
    const entrar = async () => {
      const pin = ov.querySelector('.gm-pin').value.trim();
      if (!/^\d{4}$/.test(pin)) return showToast('Digite os 4 números do PIN.');
      const btn = ov.querySelector('[data-ok]'); btn.disabled = true;
      try {
        const d = await apiMesa({ acao: 'garconEntrar', id: escolhido.id, pin });
        garcomAtual = { id: d.garcom.id, nome: d.garcom.nome, pin };
        ultimoToque = Date.now();
        desenharQuem();
        showToast(`Olá, ${d.garcom.nome}!`);
        fechar(garcomAtual);
      } catch (err) { showToast(err.message); btn.disabled = false; }
    };
    ov.querySelector('[data-ok]').onclick = entrar;
    ov.querySelector('.gm-pin').onkeydown = (e) => { if (e.key === 'Enter') entrar(); };
  });
}
// Tablet com garçons cadastrados: a conta "garçom" precisa escolher quem é antes de lançar
async function garantirGarcom() {
  if (!garconsTablet.length || garcomAtual || meuPapel !== 'garcom') return true;
  return Boolean(await escolherGarcom());
}

// ===================== Mapa =====================
function contaDe(m) {
  const salao = salaoDaLoja(AppState.lojaDados);
  const subtotal = (m.itens || []).filter(i => !i.cancelado).reduce((a, i) => a + i.unitarioCentavos * i.quantidade, 0);
  const comTaxa = salao.taxaServico && m.semTaxa !== true;
  const taxa = comTaxa ? Math.round(subtotal * salao.taxaPct / 100) : 0;
  const pago = (m.pagamentos || []).reduce((a, p) => a + (Number(p.valorCentavos) || 0), 0);
  return { subtotal, taxa, comTaxa, pct: salao.taxaPct, total: subtotal + taxa, pago, falta: Math.max(0, subtotal + taxa - pago) };
}
function quemVendo(numero) {
  const eu = auth.currentUser && auth.currentUser.uid;
  return Object.entries(presencas).filter(([uid, p]) => uid !== eu && p.mesa === numero && Date.now() - Number(p.em || 0) < 30000).map(([, p]) => p.nome).filter(Boolean);
}

function desenharMapa() {
  const mapa = document.getElementById('gm-mapa');
  if (!mapa) return;
  const salao = salaoDaLoja(AppState.lojaDados);
  const html = [];
  for (let i = 1; i <= salao.mesas; i++) {
    const n = nn(i);
    const m = mesas[n];
    const vendo = quemVendo(n);
    const pronto = tickets.some(t => t.mesa === n && t.pronto);
    const av = avisos[n];
    const classe = `${!m ? 'gm-livre' : m.status === 'fechando' ? 'gm-fechando' : 'gm-ocupada'}${av ? ' gm-chamando' : ''}`;
    html.push(`<button type="button" class="gm-mesa ${classe}" data-mesa="${n}" aria-label="Mesa ${n}${m ? ', ocupada' : ', livre'}">
      <span class="gm-mesa-num">${n}</span>
      <span class="gm-mesa-tag">${!m ? 'Livre' : m.status === 'fechando' ? '🧾 Conta' : 'Ocupada'}</span>
      ${m ? `<span class="gm-mesa-valor">${formatarCentavos(contaDe(m).total)}</span><span class="gm-mesa-tempo">⏱ ${tempoTexto(minutosDesde(m.abertaEmMs))}</span>` : ''}
      ${pronto ? '<span class="gm-mesa-pronto">🔔 pronto</span>' : ''}
      ${av && av.pend.length ? `<span class="gm-mesa-qr">📲 ${av.pend.length} pedido${av.pend.length > 1 ? 's' : ''}</span>` : ''}
      ${av && av.chamado ? `<span class="gm-mesa-qr">${av.chamado.tipo === 'conta' ? '💳 quer a conta' : '🙋 chamou'}</span>` : ''}
      ${vendo.length ? `<span class="gm-mesa-vendo">👀 ${esc(vendo[0])} vendo...</span>` : ''}
    </button>`);
  }
  mapa.innerHTML = html.join('');
  let faixa = document.getElementById('gm-avisos');
  if (!faixa) { faixa = document.createElement('div'); faixa.id = 'gm-avisos'; faixa.className = 'gm-avisos'; faixa.setAttribute('role', 'status'); mapa.before(faixa); }
  const lista = Object.entries(avisos).sort(([a], [b]) => a.localeCompare(b));
  faixa.hidden = !lista.length;
  faixa.innerHTML = lista.map(([n, a]) => `<button type="button" data-ir="${n}">${a.pend.length ? `📲 Mesa ${n}: pedido do cliente` : a.chamado.tipo === 'conta' ? `💳 Mesa ${n}: quer a conta` : `🙋 Mesa ${n}: chamou`}</button>`).join('');
  faixa.querySelectorAll('[data-ir]').forEach(b => b.onclick = () => abrirMesa(b.dataset.ir));
  const resumo = document.getElementById('gm-resumo');
  if (resumo) {
    const ocup = Object.values(mesas).filter(m => m.status !== 'fechando').length;
    const conta = Object.values(mesas).filter(m => m.status === 'fechando').length;
    const livres = Math.max(0, salao.mesas - ocup - conta);
    resumo.innerHTML = [[livres, 'Livres', 'gm-r-livre'], [ocup, ocup === 1 ? 'Ocupada' : 'Ocupadas', 'gm-r-ocupada'], [conta, 'Pediu conta', 'gm-r-fechando']]
      .map(([n, t, c]) => `<div class="${c}"><b>${n}</b><small><i aria-hidden="true"></i>${t}</small></div>`).join('');
  }
  mapa.querySelectorAll('[data-mesa]').forEach(b => b.onclick = () => abrirMesa(b.dataset.mesa));
}

// ===================== Folha da mesa (Lançar / Extrato) =====================
let aba = 'lancar', busca = '';
function abrirMesa(numero) {
  if (aberta) document.getElementById('gm-folha')?.remove();
  aberta = numero; carrinho = []; busca = ''; editandoQr = null;
  aba = mesas[numero] ? 'extrato' : 'lancar';
  const ov = document.createElement('div');
  ov.className = 'gm-folha-fundo';
  ov.id = 'gm-folha';
  ov.innerHTML = '<div class="gm-folha" role="dialog" aria-modal="true"></div>';
  document.body.appendChild(ov);
  ov.onclick = (e) => { if (e.target === ov) fecharMesa(); };
  marcarPresenca(numero);
  desenharFolha();
}
function fecharMesa() {
  if (carrinho.length && !confirm('Os itens escolhidos ainda não foram para a cozinha. Sair e perder?')) return;
  document.getElementById('gm-folha')?.remove();
  aberta = null; carrinho = []; editandoQr = null;
  marcarPresenca(null);
}

function desenharFolha() {
  const caixa = document.querySelector('#gm-folha .gm-folha');
  if (!caixa || !aberta) return;
  const m = mesas[aberta];
  const vendo = quemVendo(aberta);
  caixa.innerHTML = `
    <div class="gm-folha-topo">
      <span class="gm-folha-ic" aria-hidden="true">🪑</span>
      <span class="gm-folha-tit"><strong>Mesa ${aberta}</strong>
      ${m ? `<span class="gm-status gm-st-${m.status}">${m.status === 'fechando' ? '🧾 Pediu a conta' : `⏱ ${tempoTexto(minutosDesde(m.abertaEmMs))}`}</span>` : '<span class="gm-status gm-st-livre">Livre</span>'}</span>
      <span class="gm-espaco"></span>
      <button type="button" class="gm-x" data-fechar aria-label="Fechar">✕</button>
    </div>
    ${vendo.length ? `<div class="gm-aviso-vendo">👀 ${esc(vendo.join(', '))} também está nesta mesa.</div>` : ''}
    ${htmlAvisosMesa()}
    <div class="gm-abas" role="tablist">
      <button type="button" role="tab" data-aba="lancar" class="${aba === 'lancar' ? 'ativa' : ''}">➕ Lançar${carrinho.length ? ` (${carrinho.reduce((a, c) => a + c.quantidade, 0)})` : ''}</button>
      <button type="button" role="tab" data-aba="extrato" class="${aba === 'extrato' ? 'ativa' : ''}">🧾 Extrato${m ? ` · ${formatarCentavos(contaDe(m).total)}` : ''}</button>
    </div>
    <div class="gm-corpo">${aba === 'lancar' ? htmlLancar() : htmlExtrato(m)}</div>
    ${aba === 'lancar' ? htmlBarraEnviar() : ''}`;
  caixa.querySelector('[data-fechar]').onclick = fecharMesa;
  ligarAvisosMesa(caixa);
  caixa.querySelectorAll('[data-aba]').forEach(b => b.onclick = () => { aba = b.dataset.aba; desenharFolha(); });
  if (aba === 'lancar') ligarLancar(caixa); else ligarExtrato(caixa, m);
}

// ---------- Lançar ----------
function precoBase(p) {
  const r = montarItem(p, {}, AppState.lojaDados);
  return r.item ? r.item.unitarioCentavos : Number(p.precoCentavos) || 0;
}
function htmlLancar() {
  if (!produtos.length) return '<p class="gc-dica">Carregando o cardápio...</p>';
  const q = semAcento(busca.trim());
  const lista = produtos.filter(p => !q || semAcento(`${p.nome} ${p.codigo || ''} ${p.subcategoriaNome || ''}`).includes(q));
  const qtdNoCarrinho = (id) => carrinho.filter(c => c.produtoId === id).reduce((a, c) => a + c.quantidade, 0);
  const porCat = categorias.map(c => ({ c, itens: lista.filter(p => p.categoriaId === c.id) })).filter(x => x.itens.length);
  const semCat = lista.filter(p => !categorias.some(c => c.id === p.categoriaId));
  if (semCat.length) porCat.push({ c: { nome: 'Outros' }, itens: semCat });
  const linha = (p) => {
    const q2 = qtdNoCarrinho(p.id);
    const pausado = produtoPausado(p);
    const esg = !pausado && esgotadoAgora(p, AppState.lojaDados);
    return `<div class="gm-prod ${q2 ? 'gm-prod-sel' : ''}">
      <div class="gm-prod-info"><strong>${esc(p.nome)}</strong>${p.subcategoriaNome ? ` <small>${esc(p.subcategoriaNome)}</small>` : ''}
        <span class="gm-prod-preco">${formatarCentavos(precoBase(p))}${(p.grupos || []).length ? ' +' : ''}${pausado ? ' · <b class="gm-esg">⏸ pausado</b>' : esg ? ' · <b class="gm-esg">esgotado</b>' : ''}${p.vaiParaKds === false ? ' · 🥤 sem cozinha' : ''}</span></div>
      <div class="gm-qtd">
        ${q2 ? `<button type="button" class="gm-menos" data-menos="${esc(p.id)}" aria-label="Tirar um">−</button><b>${q2}</b>` : ''}
        <button type="button" class="gm-mais" data-mais="${esc(p.id)}" aria-label="Mais um" ${pausado || esg ? 'disabled' : ''}>+</button>
      </div>
    </div>`;
  };
  return `
    ${editandoQr && editandoQr.mesa === aberta ? `<div class="gm-qr-editando">✏️ Mudando o pedido ${editandoQr.nome ? `de <b>${esc(editandoQr.nome)}</b> ` : ''}(📲 pelo celular). Ao mandar, ele fica confirmado. <button type="button" class="btn-outline-sm" data-cancelar-edicao>Cancelar</button></div>` : ''}
    <input type="search" class="gm-busca" placeholder="🔎 Buscar no cardápio..." value="${esc(busca)}" autocomplete="off" />
    ${carrinho.length ? `<div class="gm-carrinho"><div class="gm-bt"><span class="gm-n gm-la" aria-hidden="true">👨‍🍳</span><span><b>Vai para a cozinha</b><small>${carrinho.reduce((a, c) => a + c.quantidade, 0)} ${carrinho.reduce((a, c) => a + c.quantidade, 0) === 1 ? 'item' : 'itens'}</small></span></div>${carrinho.map((c, i) => `
      <div class="gm-car-linha"><span><b>${c.quantidade}x</b> ${esc(c.nome)}${c.detalhes.length ? `<small>${esc(c.detalhes.join(' • '))}</small>` : ''}${c.obs ? `<small class="gm-obs">📝 ${esc(c.obs)}</small>` : ''}</span>
        <span class="gm-car-acoes"><button type="button" data-obs="${i}" title="Observação">📝</button><button type="button" data-cmenos="${i}" aria-label="Tirar um">−</button><button type="button" data-cmais="${i}" aria-label="Mais um">+</button></span></div>`).join('')}</div>` : ''}
    <div class="gm-prods">${porCat.length ? porCat.map(({ c, itens }) => `<h4 class="gm-cat">${esc(c.nome)}</h4>${itens.map(linha).join('')}`).join('') : '<p class="gc-dica">Nada encontrado.</p>'}</div>`;
}
function htmlBarraEnviar() {
  const qtd = carrinho.reduce((a, c) => a + c.quantidade, 0);
  const total = carrinho.reduce((a, c) => a + c.unitarioCentavos * c.quantidade, 0);
  const rotulo = `Mandar p/ Cozinha${qtd ? ` · ${qtd} ${qtd === 1 ? 'item' : 'itens'} · ${formatarCentavos(total)}` : ''}`;
  return `<div class="gm-barra-enviar"><button type="button" class="btn-primary" data-enviar aria-label="${rotulo}" ${qtd ? '' : 'disabled'}>${qtd ? `<span class="gm-env-q" aria-hidden="true">${qtd}</span>` : ''}<span class="gm-env-t">🍳 Mandar p/ Cozinha</span>${qtd ? `<span class="gm-env-v">${formatarCentavos(total)}</span>` : ''}</button></div>`;
}
function ligarLancar(caixa) {
  const inp = caixa.querySelector('.gm-busca');
  if (inp) {
    inp.oninput = () => {
      busca = inp.value;
      const pos = inp.selectionStart;
      desenharFolha();
      const novo = document.querySelector('#gm-folha .gm-busca');
      if (novo) { novo.focus(); try { novo.setSelectionRange(pos, pos); } catch (_) {} }
    };
  }
  caixa.querySelectorAll('[data-mais]').forEach(b => b.onclick = () => adicionar(b.dataset.mais));
  caixa.querySelectorAll('[data-menos]').forEach(b => b.onclick = () => {
    const idx = carrinho.map(c => c.produtoId).lastIndexOf(b.dataset.menos);
    if (idx >= 0) { carrinho[idx].quantidade--; if (carrinho[idx].quantidade <= 0) carrinho.splice(idx, 1); }
    desenharFolha();
  });
  caixa.querySelectorAll('[data-cmais]').forEach(b => b.onclick = () => { carrinho[Number(b.dataset.cmais)].quantidade++; desenharFolha(); });
  caixa.querySelectorAll('[data-cmenos]').forEach(b => b.onclick = () => { const c = carrinho[Number(b.dataset.cmenos)]; c.quantidade--; if (c.quantidade <= 0) carrinho.splice(Number(b.dataset.cmenos), 1); desenharFolha(); });
  caixa.querySelectorAll('[data-obs]').forEach(b => b.onclick = () => {
    const c = carrinho[Number(b.dataset.obs)];
    const t = prompt(`Observação para ${c.nome} (ex.: sem cebola, bem passado):`, c.obs || '');
    if (t === null) return;
    c.obs = t.trim().slice(0, 120);
    // Mesmo produto com observação diferente fica em linhas separadas
    desenharFolha();
  });
  const env = caixa.querySelector('[data-enviar]');
  if (env) env.onclick = () => mandarParaCozinha(env);
  const canc = caixa.querySelector('[data-cancelar-edicao]');
  if (canc) canc.onclick = () => { editandoQr = null; carrinho = []; desenharFolha(); };
}
async function adicionar(produtoId) {
  const p = produtos.find(x => x.id === produtoId);
  if (!p) return;
  let item;
  if ((p.grupos || []).length) { item = await escolherOpcoes(p); if (!item) return; }
  else item = montarItem(p, {}, AppState.lojaDados).item;
  const igual = carrinho.find(c => c.produtoId === item.produtoId && JSON.stringify(c.selecoes) === JSON.stringify(item.selecoes) && !c.obs);
  if (igual) igual.quantidade++;
  else carrinho.push({ ...item, quantidade: 1, obs: '' });
  desenharFolha();
}
// Opções do produto (tamanho, sabores, adicionais...): mesma regra da vitrine
function escolherOpcoes(p) {
  return new Promise((resolver) => {
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.style.zIndex = '10060';
    ov.innerHTML = `<div class="card gm-opcoes" style="max-width:440px; width:100%; max-height:90vh; overflow-y:auto; margin:0;">
      <div style="display:flex; justify-content:space-between; align-items:center;"><h3>${esc(p.nome)}</h3><button class="btn-outline-sm" data-x>✕</button></div>
      ${(p.grupos || []).map((g, gi) => `<fieldset class="gm-grupo"><legend>${esc(g.titulo)} <small>${(g.minimo || 0) > 0 ? `escolha ${g.minimo === g.maximo ? g.minimo : `de ${g.minimo} a ${g.maximo || 1}`}` : `até ${g.maximo || 1} (opcional)`}</small></legend>
        ${(g.opcoes || []).map((o, oi) => `<label class="gm-opcao${opcaoPausada(o) ? ' pausada' : ''}"><input type="${(g.maximo || 1) === 1 ? 'radio' : 'checkbox'}" name="g${gi}" value="${oi}"${opcaoPausada(o) ? ' disabled' : ''} /> ${esc(o.nome)}${opcaoPausada(o) ? ' <small>· acabou</small>' : Number(o.precoCentavos) ? ` <small>+ ${formatarCentavos(o.precoCentavos)}</small>` : ''}</label>`).join('')}
      </fieldset>`).join('')}
      <button type="button" class="btn-primary" data-ok>Adicionar</button>
    </div>`;
    document.body.appendChild(ov);
    const fechar = (v) => { ov.remove(); resolver(v); };
    ov.querySelector('[data-x]').onclick = () => fechar(null);
    ov.querySelectorAll('input[type=checkbox]').forEach(cb => cb.onchange = () => {
      const gi = Number(cb.name.slice(1));
      const max = p.grupos[gi].maximo || 1;
      const marcados = ov.querySelectorAll(`input[name="g${gi}"]:checked`);
      if (marcados.length > max) { cb.checked = false; showToast(`Até ${max} em "${p.grupos[gi].titulo}".`); }
    });
    ov.querySelector('[data-ok]').onclick = () => {
      const selecoes = {};
      (p.grupos || []).forEach((g, gi) => { selecoes[gi] = [...ov.querySelectorAll(`input[name="g${gi}"]:checked`)].map(i => g.opcoes[Number(i.value)]); });
      const r = montarItem(p, selecoes, AppState.lojaDados);
      if (r.erro) return showToast(r.erro);
      fechar(r.item);
    };
  });
}
async function mandarParaCozinha(botao) {
  if (!carrinho.length || !aberta) return;
  if (!(await garantirGarcom())) return;
  const itensEnvio = carrinho.map(c => ({ produtoId: c.produtoId, quantidade: c.quantidade, selecoes: c.selecoes || {}, ...(c.escolhas ? { escolhas: c.escolhas } : {}), obs: c.obs || '', ...(c.variacao ? { variacao: c.variacao } : {}) }));
  const editando = editandoQr && editandoQr.mesa === aberta ? editandoQr : null;
  const corpo = editando ? comGarcom({ acao: 'qrConfirmar', mesa: aberta, qrId: editando.id, itens: itensEnvio })
    : comGarcom({ acao: 'lancar', mesa: aberta, chave: chaveNova(), itens: itensEnvio });
  botao.disabled = true;
  const mesa = aberta;
  try {
    const r = await apiMesa(corpo);
    carrinho = []; editandoQr = null;
    showToast(r.ticketId ? `✅ Rodada ${r.rodada} da mesa ${mesa} foi para a cozinha.` : `✅ Lançado na mesa ${mesa} (sem cozinha).`);
    aba = 'extrato';
    desenharFolha();
  } catch (err) {
    if (editando && (err instanceof TypeError || !err.status)) { showToast('Sem internet. Tente de novo.'); botao.disabled = false; return; }
    if (err instanceof TypeError || !err.status) {
      // Sem internet: guarda no aparelho e manda depois (a chave evita duplicar)
      gravarFila([...lerFila(), { corpo, em: Date.now() }]);
      carrinho = [];
      showToast(`📵 Sem internet: a rodada da mesa ${mesa} ficou guardada e sobe sozinha quando a internet voltar.`, 7000);
      desenharRede();
      fecharMesa();
      return;
    }
    showToast(err.message, 6000);
    botao.disabled = false;
  }
}

// ---------- Extrato ----------
function htmlExtrato(m) {
  const guardadas = lerFila().filter(e => e.corpo.mesa === aberta);
  if (!m) return `<p class="gc-dica" style="padding:12px;">Mesa livre. Toque em ➕ Lançar para abrir a conta.</p>${guardadas.length ? `<p class="gm-aviso-vendo">📵 ${guardadas.length} rodada(s) guardada(s) neste aparelho esperando a internet.</p>` : ''}`;
  const c = contaDe(m);
  const rodadas = {};
  (m.itens || []).forEach(i => { (rodadas[i.rodada] = rodadas[i.rodada] || []).push(i); });
  const estadoCozinha = (itens) => {
    const tid = (itens.find(i => i.ticket) || {}).ticket;
    if (!tid) return itens.some(i => i.cozinha === false) ? '<span class="gm-coz gm-coz-sem">sem cozinha</span>' : '';
    const t = tickets.find(x => x.id === tid);
    if (!t) return '<span class="gm-coz gm-coz-ok">🍽 servido</span>';
    if (t.pronto) return `<span class="gm-coz gm-coz-pronto">✅ pronto</span> <button type="button" class="btn-outline-sm" data-servido="${esc(tid)}">Levei à mesa</button>`;
    return `<span class="gm-coz">${t.status === 'preparo' ? '👨‍🍳 preparando' : '⏳ na fila'}</span>`;
  };
  return `
    ${guardadas.length ? `<p class="gm-aviso-vendo">📵 ${guardadas.length} rodada(s) guardada(s) neste aparelho esperando a internet.</p>` : ''}
    ${m.status === 'fechando' ? `<div class="gm-aviso-conta">🧾 ${esc(m.solicitadoPorNome || 'Alguém')} pediu a conta às ${m.solicitadoEmMs ? hora(m.solicitadoEmMs) : '--'}. O caixa já foi avisado.</div>` : ''}
    ${Object.keys(rodadas).sort((a, b) => Number(b) - Number(a)).map(r => {
      const itens = rodadas[r];
      return `<div class="gm-rodada"><div class="gm-rod-topo"><span class="gm-n gm-az" aria-hidden="true">🔁</span><strong>Rodada ${esc(r)}</strong> <small>${itens[0].origem === 'qr' ? `📲 pelo cliente${itens[0].clienteNome ? ` (${esc(itens[0].clienteNome)})` : ''}${itens[0].semGarcom ? '' : ` · confirmado por ${esc(itens[0].porNome || '')}`}` : itens[0].origem === 'caixa' ? `🧾 lançado no caixa por ${esc(itens[0].porNome || '')}` : esc(itens[0].porNome || '')} · ${hora(itens[0].em)}</small> ${estadoCozinha(itens)}</div>
        ${itens.map(i => `<div class="gm-item ${i.cancelado ? 'gm-item-cancelado' : ''}">
          <span class="gm-item-txt"><b>${i.quantidade}x</b> ${esc(i.nome)} <span class="gm-item-valor">${formatarCentavos(i.unitarioCentavos * i.quantidade)}</span>
            ${(i.detalhes || []).length ? `<small>${esc(i.detalhes.join(' • '))}</small>` : ''}
            ${i.obs ? `<small class="gm-obs">📝 ${esc(i.obs)}</small>` : ''}
            ${i.cancelado ? `<small class="gm-estorno">Estornado: ${esc(i.cancelado.motivo || '')} (${esc(i.cancelado.porNome || '')})</small>` : ''}</span>
          ${i.cancelado ? '' : `<span class="gm-item-acoes"><button type="button" class="btn-outline-sm" data-igual="${esc(i.id)}">+1 igual</button><button type="button" class="btn-outline-sm gc-perigo" data-estornar="${esc(i.id)}">Estornar</button></span>`}
        </div>`).join('')}</div>`;
    }).join('')}
    <div class="gm-totais">
      <div class="gm-bt"><span class="gm-n gm-ve" aria-hidden="true">🧮</span><span><b>Conta</b></span></div>
      <div><span>Subtotal</span><b>${formatarCentavos(c.subtotal)}</b></div>
      ${c.comTaxa ? `<div><span>Serviço (${c.pct}%)</span><b>${formatarCentavos(c.taxa)}</b></div>` : m.semTaxa ? '<div><span>Serviço</span><b>sem 10%</b></div>' : ''}
      <div class="gm-total"><span>Total</span><b>${formatarCentavos(c.total)}</b></div>
      ${c.pago ? `<div><span>Já pago</span><b>− ${formatarCentavos(c.pago)}</b></div><div class="gm-total"><span>Falta</span><b>${formatarCentavos(c.falta)}</b></div>` : ''}
    </div>
    <div class="gm-acoes-mesa">
      ${m.status === 'fechando' ? '<button type="button" class="btn-outline-sm" data-reabrir>↩ Cliente vai pedir mais</button>' : '<button type="button" class="btn-primary" data-fechamento>🧾 Pedir fechamento</button>'}
      <button type="button" class="btn-outline-sm" data-transferir>🔀 Transferir / juntar mesa</button>
    </div>`;
}
function ligarExtrato(caixa, m) {
  if (!m) return;
  const acao = async (botao, corpo, ok) => {
    if (!(await garantirGarcom())) return;
    botao.disabled = true;
    try { const r = await apiMesa(comGarcom({ mesa: aberta, ...corpo })); if (ok) ok(r); }
    catch (err) { showToast(err instanceof TypeError ? 'Sem internet. Tente de novo.' : err.message, 6000); botao.disabled = false; }
  };
  caixa.querySelectorAll('[data-igual]').forEach(b => b.onclick = () => {
    const i = m.itens.find(x => x.id === b.dataset.igual);
    acao(b, { acao: 'lancar', chave: chaveNova(), itens: [{ produtoId: i.produtoId, quantidade: 1, selecoes: i.selecoes || {}, obs: i.obs || '' }] },
      (r) => showToast(`✅ +1 ${i.nome}${r.ticketId ? ' foi para a cozinha' : ''}.`));
  });
  caixa.querySelectorAll('[data-estornar]').forEach(b => b.onclick = async () => {
    const i = m.itens.find(x => x.id === b.dataset.estornar);
    const motivo = prompt(`Estornar ${i.quantidade}x ${i.nome}. Qual o motivo? (ex.: lançado errado, cliente desistiu)`);
    if (motivo === null) return;
    if (motivo.trim().length < 3) return showToast('Escreva o motivo do estorno.');
    let pin = '';
    if (AppState.papelLoja !== 'dono') {
      pin = await pedirPin('PIN do supervisor (dono) para estornar');
      if (pin === null) return;
    }
    acao(b, { acao: 'estornar', itemId: i.id, motivo: motivo.trim(), pin: String(pin).trim() }, () => showToast('Item estornado.'));
  });
  caixa.querySelectorAll('[data-servido]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await updateDoc(doc(db, 'lojas', AppState.lojaId, 'cozinha', b.dataset.servido), { status: 'servido', servidoEm: serverTimestamp(), atualizadoEm: serverTimestamp() }); }
    catch (err) { console.error(err); showToast('Não foi possível marcar agora.'); b.disabled = false; }
  });
  const fe = caixa.querySelector('[data-fechamento]');
  if (fe) fe.onclick = () => { if (confirm(`Pedir o fechamento da mesa ${aberta}? O caixa recebe o aviso.`)) acao(fe, { acao: 'pedirFechamento' }, () => showToast('🧾 Pedido de conta enviado ao caixa.')); };
  const re = caixa.querySelector('[data-reabrir]');
  if (re) re.onclick = () => acao(re, { acao: 'reabrir' }, () => showToast('Mesa reaberta.'));
  const tr = caixa.querySelector('[data-transferir]');
  if (tr) tr.onclick = () => {
    const salao = salaoDaLoja(AppState.lojaDados);
    const t = prompt(`Passar a conta da mesa ${aberta} para qual mesa? (1 a ${salao.mesas})\nSe a outra mesa estiver ocupada, as contas são juntadas.`);
    if (t === null) return;
    const para = nn(Math.round(Number(t)));
    if (!(Number(para) >= 1 && Number(para) <= salao.mesas) || para === aberta) return showToast('Número de mesa inválido.');
    const ocupada = Boolean(mesas[para]);
    if (!confirm(ocupada ? `A mesa ${para} está ocupada. Juntar a conta da mesa ${aberta} com a da ${para}?` : `Passar a conta da mesa ${aberta} para a mesa ${para}?`)) return;
    acao(tr, { acao: 'transferir', para }, (r) => {
      showToast(r.juntou ? `🔀 Contas juntadas na mesa ${para}.` : `🔀 Conta passada para a mesa ${para}.`);
      document.getElementById('gm-folha')?.remove();
      aberta = null; carrinho = [];
      abrirMesa(para);
    });
  };
}

// ===================== 📲 Pedidos do QR Code, chamados e pedidos pagos no caixa para levar =====================
function htmlAvisosMesa() {
  const a = avisos[aberta];
  const levar = tickets.filter(t => t.mesa === aberta && t.levar);
  if (!a && !levar.length) return '';
  const linhaItem = (i) => `<div class="gm-qr-item"><b>${esc(i.quantidade)}x</b> ${esc(i.nome)}${(i.detalhes || []).length ? `<small>${esc(i.detalhes.join(' • '))}</small>` : ''}${i.obs ? `<small class="gm-obs">📝 ${esc(i.obs)}</small>` : ''}</div>`;
  return `<div class="gm-avisos-mesa">
    ${a && a.chamado ? `<div class="gm-chamado"><span>${a.chamado.tipo === 'conta' ? '💳 O cliente pediu a conta' : '🙋 O cliente chamou o garçom'}${a.chamado.nome ? ` (${esc(a.chamado.nome)})` : ''} · há ${tempoTexto(minutosDesde(a.chamado.em))}</span><button type="button" class="btn-outline-sm" data-atender>✔ Atendi</button></div>` : ''}
    ${a ? a.pend.map(p => `<div class="gm-qr-ped">
      <div class="gm-qr-topo"><span class="gm-n gm-la" aria-hidden="true">📲</span><span><b>Pedido do cliente · Mesa ${aberta}${p.nome ? ` · ${esc(p.nome)}` : ''}</b><small>${hora(p.em)} · ${formatarCentavos(p.totalCentavos || 0)}</small></span></div>
      ${(p.itens || []).map(linhaItem).join('')}
      <div class="gm-qr-botoes">
        <button type="button" class="btn-primary" data-qr-ok="${esc(p.id)}">✅ Confirmar e mandar para a cozinha</button>
        <button type="button" class="btn-outline-sm" data-qr-mudar="${esc(p.id)}">✏️ Mudar antes</button>
        <button type="button" class="btn-outline-sm gc-perigo" data-qr-nao="${esc(p.id)}">✕ Recusar</button>
      </div></div>`).join('') : ''}
    ${levar.map(t => `<div class="gm-qr-ped gm-levar">
      <div class="gm-qr-topo"><span class="gm-n gm-ve" aria-hidden="true">💵</span><span><b>Pago no caixa · levar nesta mesa</b><small>${t.numeroPedido ? `Pedido #${esc(t.numeroPedido)} · ` : ''}${t.pronto ? '✅ pronto' : t.status === 'preparo' ? '👨‍🍳 preparando' : '⏳ na fila'}</small></span></div>
      ${(t.itens || []).map(linhaItem).join('')}
      ${t.pronto ? `<div class="gm-qr-botoes"><button type="button" class="btn-primary" data-servido="${esc(t.id)}">🍽 Levei à mesa</button></div>` : ''}
    </div>`).join('')}
  </div>`;
}
function ligarAvisosMesa(caixa) {
  const fazer = async (botao, corpo, ok) => {
    if (!(await garantirGarcom())) return;
    botao.disabled = true;
    try { const r = await apiMesa(comGarcom({ mesa: aberta, ...corpo })); if (ok) ok(r); }
    catch (err) { showToast(err instanceof TypeError ? 'Sem internet. Tente de novo.' : err.message, 6000); botao.disabled = false; }
  };
  const at = caixa.querySelector('[data-atender]');
  if (at) at.onclick = () => fazer(at, { acao: 'atender' });
  caixa.querySelectorAll('[data-qr-ok]').forEach(b => b.onclick = () => fazer(b, { acao: 'qrConfirmar', qrId: b.dataset.qrOk },
    (r) => { showToast(r.ticketId ? `✅ Confirmado: rodada ${r.rodada} da mesa ${aberta} foi para a cozinha.` : '✅ Confirmado na conta da mesa.'); aba = 'extrato'; desenharFolha(); }));
  caixa.querySelectorAll('[data-qr-nao]').forEach(b => b.onclick = () => {
    const motivo = prompt('Recusar o pedido do cliente. Quer dizer o motivo? (aparece no celular dele — pode deixar em branco)', '');
    if (motivo === null) return;
    fazer(b, { acao: 'qrRecusar', qrId: b.dataset.qrNao, motivo: motivo.trim() }, () => showToast('Pedido recusado. O cliente vê no celular.'));
  });
  caixa.querySelectorAll('[data-qr-mudar]').forEach(b => b.onclick = () => {
    const p = ((avisos[aberta] || {}).pend || []).find(x => x.id === b.dataset.qrMudar);
    if (!p) return;
    if (carrinho.length && !confirm('Os itens escolhidos agora serão trocados pelo pedido do cliente. Continuar?')) return;
    carrinho = (p.itens || []).map(i => ({ produtoId: i.produtoId, nome: i.nome, quantidade: i.quantidade, unitarioCentavos: i.unitarioCentavos, selecoes: i.selecoes || {}, detalhes: i.detalhes || [], obs: i.obs || '', ...(i.variacao ? { variacao: i.variacao } : {}) }));
    editandoQr = { mesa: aberta, id: p.id, nome: p.nome || '' };
    aba = 'lancar';
    desenharFolha();
  });
  caixa.querySelectorAll('.gm-avisos-mesa [data-servido]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await updateDoc(doc(db, 'lojas', AppState.lojaId, 'cozinha', b.dataset.servido), { status: 'servido', servidoEm: serverTimestamp(), atualizadoEm: serverTimestamp() }); }
    catch (err) { console.error(err); showToast('Não foi possível marcar agora.'); b.disabled = false; }
  });
}
