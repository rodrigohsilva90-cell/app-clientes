import { auth, db, formatarCentavos, showToast, esc, saudacao, lerRapido } from './config.js';
import { proximoVencimento, dataComDia, FORMAS, textoCombinado } from './pagamento-combinado.js';
import { AppState } from './router.js';
import { avisarCliente, carimbarPedido } from './notificar.js';
import { calcularRepasse, coordsValidas } from './frete.js';
import { recursoLiberado } from './plano.js';
import { ligarPresencaEquipe } from './presenca-equipe.js';
import { desenharHoje, htmlHistoricoPago, ajudaHtml } from './motoboy-financeiro.js';
import { skeleton } from './ui.js';
import { somLigado, contextoSom, botaoSom } from './som.js';
import { aplicarCorDaTela } from './tema.js';
import { pixLoja, abrirPixLoja } from './pix-loja.js';
import { criarChatEntrega, mascararTelefone, primeiroNome, totalNaoLidas } from './chat-entrega.js';
import { validarCercaEntrega, criarMapaRastreamento, criarMarcadorMoto, calcularDistanciaMetros, criarLinhaRota, buscarRotaVarias, textoManobra, carregarGiroMapa, calcularAnguloDirecao, reguaDistancia, carregarDistanciasRuas, distanciaRuasGuardada, buscarTemposParadas, temposEmLinhaReta, previsaoDasParadas, faixaPrevisao } from './geo.js';
import {
  collection, query, where, onSnapshot, doc, getDoc, runTransaction, updateDoc, serverTimestamp, Timestamp,
  getDocsFromServer, disableNetwork, enableNetwork
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

let watchId = null;
let ultimaPosicao = null;
let ultimaLeitura = null;      // última posição lida do GPS (mesmo as que não foram enviadas)
let ultimaBoaEm = 0;           // hora da última leitura de GPS com boa precisão
let circuloPrecisao = null;    // círculo azul claro: até onde o GPS pode estar errando
let ultimoEnvioTimestamp = 0;
let wakeLockMotoboy = null;
let pedidoEmRotaAtual = null;
let minhasEntregas = [];      // entregas deste motoboy, na ordem da rota (a primeira é a atual)
let ordemRota = [];           // ids na ordem escolhida (mantida enquanto o conjunto não muda)
const chegadaAvisada = new Set();
let assinaturaTela = '';
// O dono escolhe (em Entrega e frete → Motoboys) quantas entregas cada um leva e quanto pode desviar
const numLoja = (campo, padrao, min, max) => { const n = Number(AppState.lojaDados && AppState.lojaDados[campo]); return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, n)) : padrao; };
const maxRota = () => Math.round(numLoja('motoboyMaxEntregas', 3, 1, 10));
const limiteDesvio = () => numLoja('motoboyDesvioKm', 2.5, 0.5, 20) * 1000;
let mapaMotoboy = null;
let marcadorMoto = null;
let linhaRotaMoto = null;

const OFFLINE_QUEUE_KEY = 'motoboy_offline_actions_v1';
const CHAVE_ORDEM = () => `motoboy_ordem_${AppState.lojaId}`;
const CHAVE_VIAGEM = () => `motoboy_viagem_${AppState.lojaId}`;
const SLA_URGENTE_MS = 35 * 60 * 1000; // pedido esperando há 35+ min passa na frente se estiver quase no caminho
const FOLGA_URGENTE_M = 1500;
let ligarGps = null;            // liga o GPS (fica desligado quando não há entrega, para poupar bateria)
let ultimoAtualId = null;
let ultimoSnap = null;          // última leitura da fila (para redesenhar na hora após baixa sem sinal)
let qtdRotaAnterior = 0;
let minhasReservas = [];        // pedidos que reservei "para a volta" (a cozinha segue; pego quando chegar na loja)
const RESERVA_VALIDA_MS = 90 * 60 * 1000;
// Pedido liberado pelo balcão (ou marcado pronto pela cozinha): já dá para pegar
const liberado = (p) => Boolean(p.liberadoEm) || p.pronto === true;
const liberadosVistos = new Set();
// Pegou na loja mas ainda não saiu: o cliente só recebe "saiu para entrega" quando o motoboy desliza "Iniciar rota"
const aindaNaLoja = (p) => p.status === 'entrega' && Boolean(p.motoboyCoords && p.motoboyCoords.naLoja);
const CHAVE_MANUAL = () => `motoboy_ordem_manual_${AppState.lojaId}`;
let primeiraLeituraFila = true;
let novosNoFim = [];            // pedidos que entraram no fim da rota com a moto já na rua (aviso "Reorganizar?")
const conferenciaSaida = new Set(); // itens da conferência antes de sair já marcados (sobrevive a redesenhar a tela)
const reservaAtiva = (p) => Boolean(p.reservadoPor) && (Date.now() - (p.reservadoEm && p.reservadoEm.toMillis ? p.reservadoEm.toMillis() : 0)) < RESERVA_VALIDA_MS;
const baixasGuardadas = () => new Set(lerJson(OFFLINE_QUEUE_KEY, []).map(i => i.pedidoId));
const lerJson = (k, padrao) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? padrao; } catch (_) { return padrao; } };
const gravarJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
// Já pago online, ou desconto (cupom/cashback) cobriu tudo: R$ 0,00 não tem nada para cobrar
const pago = (p) => p.pagamentoStatus === 'aprovado' || (p.totalCentavos != null && Number(p.totalCentavos) <= 0);
// 💬 Mensagens prontas de 1 toque no card da entrega: [ícone, texto do botão, mensagem que o cliente recebe]
const MSG_RAPIDAS = [
  ['🚪', 'Cheguei', '🚪 Olá! Sou o entregador, já cheguei no endereço.'],
  ['🔢', 'Não achei o nº', '🔢 Estou aqui na frente, mas não achei o número/complemento. Pode me confirmar?'],
  ['🏢', 'Deixei na portaria', '🏢 Deixei seu pedido na portaria, como combinado.']
];
const FORMA = { dinheiro: 'Dinheiro', cartao_entrega: 'Cartão (maquininha)', cartao: 'Cartão (maquininha)', credito: 'Cartão (maquininha)', debito: 'Cartão (maquininha)', pix: 'Pix' };
// v301: decisão completa antes de aceitar (simulação do pedido #8)
const limiteValorAltoCentavos = () => { const n = Number(AppState.lojaDados && (AppState.lojaDados.valorAltoDinheiroCentavos ?? AppState.lojaDados.motoboyValorAltoCentavos)); return Number.isFinite(n) && n > 0 ? n : 30000; };
const valorAltoDinheiro = (p) => Boolean(p && p.formaPagamento === 'dinheiro' && !pago(p) && Number(p.totalCentavos) > limiteValorAltoCentavos());
const lojaCoords = () => (AppState.lojaDados && AppState.lojaDados.localizacao) || null;
const distLojaPino = (p) => { const l = lojaCoords(); return l && p && p.destinoCoords ? calcularDistanciaMetros(l.lat, l.lng, p.destinoCoords.lat, p.destinoCoords.lng) : null; };
// Pino a menos de 100 m da loja não é endereço de cliente: é pino colado/errado (distância "1 m" engana)
const pinoColadoNaLoja = (p) => { const d = distLojaPino(p); return d !== null && d < 100; };
const pinoConfiavel = (p) => Boolean(p && p.destinoCoords) && !pinoColadoNaLoja(p);
const fmtKm = (m) => m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(m)} m`;
// v302: a linha de distância da rota NUNCA some. Pino não confiável diz isso em vez de apagar o número
// (na v301 o alerta de pino colado substituía a distância e a tela ficava sem número nenhum).
function textoDistanciaRota({ pinoColado = false, semPino = false, faltaRuas = null, faltaPino = null, minutos = null, chegou = false } = {}) {
  if (semPino) return '📍 Sem pino no mapa: distância não confiável — siga o endereço escrito.';
  if (pinoColado) return '⚠️ Pino colado na loja: distância não confiável — confira o endereço escrito e fale pelo chat se não achar.';
  if (chegou && Number.isFinite(faltaPino)) return `📍 Você chegou (${Math.round(faltaPino)} m do pino).`;
  if (Number.isFinite(faltaRuas) && faltaRuas > 0) return `📍 Faltam ${fmtKm(faltaRuas)} pelas ruas${Number.isFinite(minutos) && minutos > 0 ? ` · cerca de ${Math.round(minutos)} min` : ''}.`;
  if (Number.isFinite(faltaPino)) return `📍 Faltam ${fmtKm(faltaPino)} até o cliente (buscando o caminho pelas ruas...).`;
  return '📍 Calculando a distância até o cliente...';
}
const tempoEstimadoMin = (m) => Math.max(1, Math.round(m / 417)); // ~25 km/h de moto na cidade
function resumoItens(p) {
  const itens = Array.isArray(p && p.itens) ? p.itens : [];
  const qtd = itens.reduce((a, i) => a + (Number(i.quantidade) || 1), 0);
  const pesoG = itens.reduce((a, i) => a + (Number(i.pesoGramas) || Number(i.peso) || 0) * (Number(i.quantidade) || 1), 0);
  const nomes = itens.slice(0, 3).map(i => `${Number(i.quantidade) || 1}x ${i.nome || 'item'}`).join(', ');
  return { qtd, pesoG, nomes, resto: Math.max(0, itens.length - 3) };
}

// Motoboy que passou do limite do plano da loja: tela de aviso (o resto do app nem começa)
export async function iniciarMotoboy() {
  const user = auth.currentUser;
  if (user) {
    try {
      const s = await lerRapido(doc(db, 'lojas', AppState.lojaId, 'entregadores', user.uid));
      if (s.exists() && s.data().desativado === true) {
        document.getElementById('app-root').innerHTML = `<div class="card so-equipe"><h2>🔒 App do entregador</h2><p>Seu acesso à <strong>${esc(AppState.lojaDados.nome)}</strong> está desativado no momento. Fale com o dono da loja para reativar.</p></div>`;
        return;
      }
      if (s.exists() && s.data().foraDoLimite === true) {
        document.getElementById('app-root').innerHTML = `<div class="card so-equipe"><h2>🔒 App do entregador</h2><p>A <strong>${esc(AppState.lojaDados.nome)}</strong> chegou ao limite de motoboys do plano, e esta conta ficou fora. Peça ao dono da loja para mudar para o plano Pro ou remover outro motoboy.</p>
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;"><a class="btn-outline-sm" style="text-decoration:none;" href="/${encodeURIComponent(AppState.slug)}">Ver o cardápio</a></div></div>`;
        return;
      }
    } catch (_) { /* sem internet: segue (o servidor confere de novo) */ }
  }
  ligarPresencaEquipe('entrega', user && user.displayName);
  iniciarTelaMotoboy();
}

// Foto da conta Google do motoboy (só endereço do Google); sem foto ou se não carregar, fica o 🛵
export function avatarMotoboy(user) {
  const foto = String((user && user.photoURL) || '');
  const ok = /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//i.test(foto);
  if (!ok) return '<span class="mb2-ic" aria-hidden="true">🛵</span>';
  return `<span class="mb2-ic mb2-foto" aria-hidden="true"><img src="${esc(foto)}" alt="" referrerpolicy="no-referrer" onerror="this.parentNode.classList.remove('mb2-foto');this.replaceWith('🛵')"></span>`;
}

function iniciarTelaMotoboy() {
  const root = document.getElementById('app-root');
  const user = auth.currentUser;
  aplicarContrasteRua();
  setInterval(aplicarContrasteRua, 10 * 60000);

  if (!user) {
    root.innerHTML = `<div class="card so-equipe"><img class="logo-rh-completo" src="/marca/logo-rh.webp" alt="RH Delivery" width="78" height="120" /><h2>🔒 App do entregador</h2><p>Entre com o e-mail e a senha que a <strong>${esc(AppState.lojaDados.nome)}</strong> cadastrou para você.</p>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;"><button class="btn-primary" type="button" data-entrar style="width:auto;">Entrar</button>
      <a class="btn-outline-sm" style="text-decoration:none;" href="/${encodeURIComponent(AppState.slug)}">Ver o cardápio</a></div></div>`;
    root.querySelector('[data-entrar]').onclick = () => document.getElementById('btn-auth-action')?.click();
    return;
  }

  root.innerHTML = `
    <!-- Topo: loja, saudação, GPS e troco para os clientes da rota -->
    <div class="mb2-topo">
      <div class="mb2-ola">
        ${avatarMotoboy(user)}
        <div class="mb2-tit">
          <div id="mb-saudacao">${saudacao(user.displayName || '', 'motoboy')}</div>
          <small class="mb2-loja"><img class="logo-rh-mini" src="/marca/icone-rh-64.png" alt="" width="16" height="16" /> Entregas · ${esc(AppState.lojaDados.nome)}</small>
        </div>
      </div>
      <!-- 💵 Dinheiro: o que importa para o motoboy, em destaque -->
      <div class="mb2-dinheiro" role="group" aria-label="Dinheiro do turno">
        <div class="mb2-din mb2-din-troco" title="Troco para os clientes da rota"><small>💵 Troco com você</small><strong id="carteira-troco-valor">R$ 0,00</strong></div>
        <div class="mb2-din mb2-din-receb" id="mb-recebido-box" title="Dinheiro que você recebeu dos clientes neste turno (entrega no acerto com o caixa)"><small>💰 Recebido no turno</small><strong id="mb-recebido-valor">…</strong></div>
      </div>
      <!-- Status em 2 grupos pequenos: Conexão (GPS, ao vivo) e Ajustes (som, claro/noite) -->
      <div class="mb2-status">
        <div class="mb2-cat" role="group" aria-label="Conexão"><small>Conexão</small>
          <span id="gps-status-badge" class="mb2-gps" style="color:var(--warning);">📡 Ligando GPS…</span>
          <span id="mb-ao-vivo" class="mb-ao-vivo amarelo" role="status" title="Conectando à loja">🟡 Conectando…</span>
        </div>
        <div class="mb2-cat" role="group" aria-label="Ajustes"><small>Ajustes</small><span id="mb-som"></span>
          <button type="button" class="mb2-chip mb-ajuste-grande" id="mb-olho-topo" aria-label="Esconder ou mostrar valores"></button>
          <button type="button" class="mb2-chip mb-ajuste-grande" id="mb-voz-ajuste" aria-label="Ligar ou desligar a voz da navegação"></button>
          <button type="button" class="mb2-chip mb-ajuste-grande" id="mb-mapa-ajuste" aria-label="Mapa padrão 2D ou 3D"></button>
          <button type="button" class="mb2-chip mb-ajuste-grande" id="mb-ajuda-btn">🆘 Ajuda</button>
        </div>
      </div>
    </div>

    <button type="button" id="mb-ganhos-faixa" class="mb-ganhos-faixa hidden" title="Ver ganhos de hoje"></button>

    <!-- Quatro abas grandes: o que pegar / a rota que está fazendo / ganhos de hoje / acerto com a loja -->
    <nav class="mb-abas mb-abas-4" id="mb-abas">
      <button type="button" class="ativa" data-aba="fila" title="Assumir entrega"><span class="mb2-aba-ic">📦</span>Assumir <b id="mb-cont-fila">0</b></button>
      <button type="button" data-aba="rota" title="Minha rota"><span class="mb2-aba-ic">🛵</span>Rota <b id="mb-cont-rota">0</b><i class="mb-aba-chat hidden" id="mb-chat-aba" aria-label="Mensagens novas do cliente">0</i></button>
      <button type="button" data-aba="hoje"><span class="mb2-aba-ic">💰</span>Hoje</button>
      <button type="button" data-aba="acerto"><span class="mb2-aba-ic">🧾</span>Acerto</button>
    </nav>
    <div id="mb-sem-sinal" class="mb-sem-sinal hidden"></div>
    <div id="mb-avisos-topo" class="mb-avisos-topo"></div>
    <div id="mb-devolver" class="hidden" role="status"></div>

    <div data-painel="fila">
      <!-- Fila de Pedidos Prontos Disponíveis na Loja -->
      <div id="box-fila-disponivel">
        <div class="mb-atualizar-linha">
          <small id="mb-atualizado-em" class="gc-dica"></small>
          <button type="button" class="btn-outline-sm" id="mb-atualizar-lista">↻ Atualizar lista</button>
        </div>
        <div id="lista-entregas-disponiveis"></div>
      </div>
    </div>

    <div data-painel="rota" class="hidden">
      <!-- Container da Entrega Ativa (Visível apenas quando há rota assumida) -->
      <div id="box-entrega-ativa" class="hidden"></div>
      <div id="mb-reservas"></div>
      <div id="mb-rota-vazia" class="card"><p style="color:var(--text-muted);">Nenhuma entrega na sua mão. Pegue uma na aba 📦 Assumir entrega.</p></div>
    </div>

    <div data-painel="hoje" class="hidden">
      <div id="mb-hoje" class="card mb-placar">${skeleton(3, { blocos: 1 })}</div>
    </div>

    <div data-painel="ajuda" class="hidden"><div class="card mb-placar" id="mb-ajuda"></div></div>
    <div data-painel="acerto" class="hidden">
      <!-- Placar de ganhos do turno: a receber agora, chave Pix, encerrar turno -->
      <div id="mb-placar" class="card mb-placar">${skeleton(4)}</div>
    </div>
  `;
  // Nome cadastrado pelo dono (entregador) — ou o do dono/equipe, se for ele usando o app do motoboy
  (async () => {
    // null = não deu para ler (sem internet); false = não está cadastrado; texto = nome
    const pegar = async (col) => { try { const s = await lerRapido(doc(db, 'lojas', AppState.lojaId, col, user.uid)); return s.exists() ? (s.data().nome || ' ') : false; } catch (err) { return err && err.code === 'permission-denied' ? false : null; } };
    const ent = await pegar('entregadores');
    const eq = ent ? null : await pegar('equipe');
    const nome = (ent || eq || '').trim();
    const el = document.getElementById('mb-saudacao');
    if (nome && el) el.innerHTML = saudacao(nome, 'motoboy');
    // Conta que não é entregador nem equipe desta loja: não mostra o app
    if (ent === false && eq === false) {
      root.innerHTML = `<div class="card so-equipe"><h2>🔒 App do entregador</h2><p>A conta <strong>${esc(user.email || '')}</strong> não é entregador da <strong>${esc(AppState.lojaDados.nome)}</strong>. Peça ao dono para te cadastrar em ⚙ Configurações → Equipe.</p>
        <button class="btn-primary" type="button" data-sair style="width:auto; margin-top:10px;">Entrar com outra conta</button></div>`;
      root.querySelector('[data-sair]').onclick = () => import('./conta-cliente.js').then(m => m.sairDeTudo(auth)).catch(() => auth.signOut()).finally(() => location.reload());
    }
  })();
  document.querySelectorAll('#mb-abas [data-aba]').forEach(b => { b.onclick = () => mostrarAbaMotoboy(b.dataset.aba); });
  // Bolinha vermelha na aba "Minha rota" quando o cliente escreve (some quando ele abre o chat)
  const pintarChatAba = (total) => {
    const el = document.getElementById('mb-chat-aba');
    if (!el) return;
    el.textContent = total > 9 ? '9+' : String(total);
    el.classList.toggle('hidden', !total);
    window.__dpTitulo = window.__dpTitulo || document.title.replace(/^\(\d+\+?\) 💬 /, '');
    document.title = total ? `(${total > 9 ? '9+' : total}) 💬 ${window.__dpTitulo}` : window.__dpTitulo;
  };
  if (!window.__dpChatAba) { window.__dpChatAba = true; document.addEventListener('dp:chat-nao-lidas', (e) => pintarChatAba(e.detail.total)); }
  pintarChatAba(totalNaoLidas());
  avisarBaixasGuardadas();
  setInterval(sincronizarFilaOffline, 30000); // o "online" do celular nem sempre avisa quando o sinal volta

  { const lugar = document.getElementById('mb-som'); if (lugar) { lugar.replaceWith(botaoSom('motoboy', { classe: 'mb2-chip mb2-som' })); } }
  { const som = document.querySelector('.mb2-som'); if (som && !document.getElementById('mb-luz')) { som.after(botaoLuzMotoboy()); aplicarContrasteRua(); } }
  ligarAjustesMotoboy();
  carregarExtrato();
  setInterval(carregarExtrato, 3 * 60 * 1000);
  escutarTrocoLevado(user.uid);
  sincronizarFilaOffline();
  window.addEventListener('online', sincronizarFilaOffline);
  window.addEventListener('online', () => enviarImprevisto());

  iniciarTelemetriaGPS(user.uid);
  vigiarBateria();
  setInterval(() => { pulsoTurno(); desenharAvisosTopo(); }, 60000);
  pulsoTurno();
  setInterval(atualizarEspera, 1000);
  desenharAvisosTopo();
  escutarEntregas(user.uid);
  escutarDevolucoes(user.uid);
}

// ⏱ PREVISÃO DE CHEGADA de cada entrega da rota (de onde o motoboy está, na ordem, pelas ruas).
// Recalcula no máximo 1 vez por minuto (ou quando a rota muda). Vai junto com a posição, em segundos
// contados do envio (faltaSeg); o servidor da página do cliente desconta o tempo que passou.
// Pedido sem pino (e os que vêm depois dele) fica sem previsão.
let previsoes = new Map();   // pedidoId -> { seg, em, ruas }
let previsaoChave = '';
let previsaoCalculadaEm = 0;
function calcularPrevisoes(pos, todas = false) {
  const rota = todas ? minhasEntregas : minhasEntregas.filter(p => !aindaNaLoja(p));
  const comPino = [];
  for (const p of rota) { if (!coordsValidas(p.destinoCoords)) break; comPino.push(p); }
  const pontos = [pos, ...comPino.map(p => p.destinoCoords)];
  return { comPino, pontos, aplicar: (trechos, ruas) => {
    const seg = previsaoDasParadas(trechos);
    const em = Date.now();
    previsoes = new Map(comPino.map((p, i) => [p.id, { seg: seg[i], em, ruas }]));
  } };
}
async function atualizarPrevisoes(pos, forcar = false) {
  if (!coordsValidas(pos) || !minhasEntregas.length) return;
  const chave = minhasEntregas.filter(p => !aindaNaLoja(p)).map(p => p.id).join(',');
  if (!forcar && chave === previsaoChave && Date.now() - previsaoCalculadaEm < 60000) return;
  previsaoChave = chave; previsaoCalculadaEm = Date.now();
  const c = calcularPrevisoes(pos);
  if (!c.comPino.length) { previsoes = new Map(); return; }
  const trechos = await buscarTemposParadas(c.pontos);
  if (trechos) c.aplicar(trechos, true);
  else c.aplicar(temposEmLinhaReta(c.pontos), false);
}
// Na hora de sair (sem esperar o servidor): estimativa pela linha reta; a das ruas vem no próximo envio.
function previsoesNaSaida(pos) {
  if (!coordsValidas(pos)) return;
  const c = calcularPrevisoes(pos, true); // todas estão saindo agora (ainda marcadas "na loja")
  if (c.comPino.length) c.aplicar(temposEmLinhaReta(c.pontos), false);
  previsaoChave = ''; // força a conta pelas ruas no próximo envio
}
function faltaSegDe(id) {
  const g = previsoes.get(id);
  if (!g) return null;
  return Math.max(0, Math.round((g.seg - (Date.now() - g.em) / 1000) / 10) * 10);
}
const campoPrevisao = (id) => { const f = faltaSegDe(id); return f === null ? {} : { faltaSeg: f }; };
const horaPrevista = (id) => {
  const f = faltaSegDe(id);
  return f === null ? '' : new Date(Date.now() + f * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
};

// Posição vai para TODAS as entregas da rota. Cada cliente recebe só quantas entregas vêm
// antes da dele ("antes"), nunca os endereços dos outros. A 50 m do destino, para de transmitir
// para aquele cliente e avisa "chegando" (privacidade).
async function enviarPosicaoParaRota(coords) {
  // 📍 Rastreio desligado pelo Master: o GPS continua no aparelho (mapa e cerca da entrega), mas a posição não vai para o cliente
  if (!recursoLiberado(AppState.lojaDados, 'gps')) return;
  // ⏱ previsão: espera a conta pelas ruas no máximo 3 s (senão vai a última que tiver)
  await Promise.race([atualizarPrevisoes(coords).catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
  // Quem ainda está "na loja" não recebe posição (o cliente não pode achar que a moto já saiu)
  await Promise.all(minhasEntregas.filter(p => !aindaNaLoja(p)).map(async (p, indice) => {
    const d = p.destinoCoords;
    const chegou = d && calcularDistanciaMetros(d.lat, d.lng, coords.lat, coords.lng) <= 50;
    if (chegou && chegadaAvisada.has(p.id)) return;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), {
        // Entregas depois da primeira: o cliente NÃO vê onde a moto está (ela pode estar na rua de outro
        // cliente); vê só "parada no caminho". O mapa dele liga quando a entrega dele vira a atual.
        motoboyCoords: chegou ? { chegou: true } : indice === 0 ? { ...coords, antes: 0, ...campoPrevisao(p.id) } : { antes: indice, ...campoPrevisao(p.id) },
        gpsAtualizadoEm: serverTimestamp()
      });
      if (chegou) { chegadaAvisada.add(p.id); avisarCliente(p.id); }
    } catch (_) {}
  }));
}

// Melhor ordem das entregas: testa todas as combinações (até 7 paradas) e fica com a de menor custo.
// Custo = km rodados + um peso pelo tempo que cada cliente espera (quem espera há 35+ min pesa o dobro).
// 🛣 Km PELAS RUAS quando o servidor de rotas já respondeu (rio, linha de trem e mão única contam);
// se ainda não respondeu ou está fora, linha reta (como antes).
function otimizarOrdem(lista, inicio) {
  const comPino = lista.filter(p => p.destinoCoords);
  const semPino = lista.filter(p => !p.destinoCoords);
  if (!inicio || comPino.length < 2) return [...comPino, ...semPino];
  const urgente = (p) => p.criadoEm && p.criadoEm.toMillis && Date.now() - p.criadoEm.toMillis() >= SLA_URGENTE_MS;
  const { dist } = reguaDistancia([inicio, ...comPino.map(p => p.destinoCoords)]);
  const custo = (ordem) => {
    let pos = inicio, rodado = 0, espera = 0;
    for (const p of ordem) { rodado += dist(pos, p.destinoCoords); espera += rodado * (urgente(p) ? 2 : 1); pos = p.destinoCoords; }
    return rodado + 0.3 * espera;
  };
  let melhor = null, menor = Infinity;
  if (comPino.length <= 7) {
    const permutar = (resto, atual) => {
      if (!resto.length) { const c = custo(atual); if (c < menor) { menor = c; melhor = atual; } return; }
      resto.forEach((p, i) => permutar([...resto.slice(0, i), ...resto.slice(i + 1)], [...atual, p]));
    };
    permutar(comPino, []);
  } else {
    // Muitas paradas: sempre a mais perto da anterior
    const restantes = [...comPino]; melhor = []; let pos = inicio;
    while (restantes.length) {
      let i = 0; restantes.forEach((p, j) => { if (dist(pos, p.destinoCoords) < dist(pos, restantes[i].destinoCoords)) i = j; });
      const [p] = restantes.splice(i, 1); melhor.push(p); pos = p.destinoCoords;
    }
  }
  return [...melhor, ...semPino];
}

// Ponto de partida para ordenar: perto da loja (300 m) conta como a loja; longe, arredondado (~100 m),
// para a distância pelas ruas já guardada continuar valendo enquanto o GPS oscila
function pontoDePartida(gps) {
  const loja = AppState.lojaDados && AppState.lojaDados.localizacao;
  const lojaOk = loja && Number.isFinite(Number(loja.lat)) && Number.isFinite(Number(loja.lng));
  if (!gps) return lojaOk ? loja : null;
  if (lojaOk && calcularDistanciaMetros(gps.lat, gps.lng, loja.lat, loja.lng) <= 300) return loja;
  return { lat: Math.round(gps.lat * 1000) / 1000, lng: Math.round(gps.lng * 1000) / 1000 };
}

function ordenarRota(lista) {
  const ids = lista.map(p => p.id).sort().join(',');
  if (!ordemRota.length) { const salva = lerJson(CHAVE_ORDEM(), []); if (Array.isArray(salva)) ordemRota = salva; } // ordem manual sobrevive a recarregar
  const idsAtuais = [...ordemRota].sort().join(',');
  if (ids !== idsAtuais) {
    const ficam = ordemRota.filter(id => lista.some(p => p.id === id));
    const novos = lista.filter(p => !ordemRota.includes(p.id));
    // 🔒 Já na rua (alguma entrega já saiu da loja): a ordem combinada NÃO muda sozinha. Entregou uma? só sai da lista.
    // Pedido novo? entra no FIM e o motoboy decide se quer reorganizar (aviso na tela).
    if (ficam.length && lista.some(p => !aindaNaLoja(p))) {
      const ultimo = [...ficam].reverse().map(id => lista.find(p => p.id === id)).find(p => p && p.destinoCoords);
      ordemRota = [...ficam, ...otimizarOrdem(novos, ultimo ? ultimo.destinoCoords : (ultimaLeitura || ultimaPosicao || AppState.lojaDados.localizacao || null)).map(p => p.id)];
      if (novos.length) novosNoFim = [...new Set([...novosNoFim.filter(id => lista.some(p => p.id === id)), ...novos.map(p => p.id)])];
      gravarJson(CHAVE_ORDEM(), ordemRota);
    } else {
      // Ainda na loja (ou bag nova): calcula de novo a partir de onde a moto está (ou da loja)
      const ponto = pontoDePartida(ultimaLeitura || ultimaPosicao);
      ordemRota = otimizarOrdem(lista, ponto).map(p => p.id);
      novosNoFim = [];
      gravarJson(CHAVE_ORDEM(), ordemRota);
      gravarJson(CHAVE_MANUAL(), false);
    }
  }
  return ordemRota.map(id => lista.find(p => p.id === id)).filter(Boolean);
}

// Distância de uma rota: loja → paradas na ordem (pelas ruas quando já se sabe; senão linha reta).
// Serve para medir o desvio de um pedido extra.
function custoRota(paradas, dist) {
  let ponto = AppState.lojaDados.localizacao || ultimaPosicao;
  if (!ponto) return 0;
  let total = 0;
  for (const p of paradas) {
    if (!p.destinoCoords) continue;
    total += dist(ponto, p.destinoCoords);
    ponto = p.destinoCoords;
  }
  return total;
}
// Melhor custo inserindo o pedido novo em qualquer posição da rota atual (mesma régua para tudo)
function desvioDoPedido(novo) {
  if (!novo.destinoCoords || !minhasEntregas.length) return 0;
  const ponto = AppState.lojaDados.localizacao || ultimaPosicao;
  const { dist } = reguaDistancia([ponto, ...minhasEntregas.filter(p => p.destinoCoords).map(p => p.destinoCoords), novo.destinoCoords]);
  const base = custoRota(minhasEntregas, dist);
  let melhor = Infinity;
  for (let i = 0; i <= minhasEntregas.length; i++) {
    const r = [...minhasEntregas.slice(0, i), novo, ...minhasEntregas.slice(i)];
    melhor = Math.min(melhor, custoRota(r, dist) - base);
  }
  return melhor;
}

// 🛣 Pede ao servidor de rotas (uma chamada) as distâncias pelas ruas entre a loja/moto, a bag e os pedidos
// disponíveis. Quando chegam: se a bag ainda está na loja e o motoboy não arrumou a ordem à mão, reordena
// pelas ruas; e a lista "Assumir entrega" passa a medir o desvio pelas ruas.
let ruasPedidasEm = '';
function buscarRuasDaBag(motoboyUid, disponiveis) {
  const partida = pontoDePartida(ultimaLeitura || ultimaPosicao);
  const loja = AppState.lojaDados && AppState.lojaDados.localizacao;
  const pontos = [partida, loja, ...minhasEntregas.map(p => p.destinoCoords), ...disponiveis.map(p => p.destinoCoords)]
    .filter(c => c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng)));
  if (pontos.length < 3) return;
  const lista = pontos.slice(0, 25);
  if (reguaDistancia(lista).ruas) return; // já tem tudo
  const chave = JSON.stringify(lista);
  if (chave === ruasPedidasEm) return;
  ruasPedidasEm = chave;
  carregarDistanciasRuas(lista).then(ok => {
    ruasPedidasEm = '';
    if (!ok) return;
    const bagNaLoja = minhasEntregas.length > 1 && minhasEntregas.every(aindaNaLoja);
    if (bagNaLoja && !lerJson(CHAVE_MANUAL(), false)) {
      const nova = otimizarOrdem(minhasEntregas, pontoDePartida(ultimaLeitura || ultimaPosicao)).map(p => p.id);
      if (nova.join(',') !== minhasEntregas.map(p => p.id).join(',')) { ordemRota = nova; gravarJson(CHAVE_ORDEM(), ordemRota); }
    }
    assinaturaTela = '';
    processarEntregas(motoboyUid);
  }).catch(() => { ruasPedidasEm = ''; });
}

function mudarOrdem(novaOrdem, motoboyUid) {
  ordemRota = novaOrdem;
  novosNoFim = [];
  gravarJson(CHAVE_ORDEM(), ordemRota);
  gravarJson(CHAVE_MANUAL(), true); // o motoboy escolheu: o app não troca mais a ordem sozinho
  minhasEntregas = ordemRota.map(id => minhasEntregas.find(p => p.id === id)).filter(Boolean);
  pedidoEmRotaAtual = minhasEntregas[0] || null;
  assinaturaTela = '';
  renderizarEntregaAtiva(pedidoEmRotaAtual, motoboyUid);
  if (ultimaPosicao) enviarPosicaoParaRota(ultimaPosicao); // os clientes veem a nova ordem na hora
}

// 1. Telemetria GPS Adaptativa (8s em movimento / 30s parado) + WakeLock
async function telaAcesa(ligar) {
  if (!('wakeLock' in navigator)) return;
  try {
    if (ligar && (!wakeLockMotoboy || wakeLockMotoboy.released) && document.visibilityState === 'visible') wakeLockMotoboy = await navigator.wakeLock.request('screen');
    else if (!ligar && wakeLockMotoboy && !wakeLockMotoboy.released) { await wakeLockMotoboy.release(); wakeLockMotoboy = null; }
  } catch (_) {}
}

async function iniciarTelemetriaGPS(motoboyUid) {
  telaAcesa(minhasEntregas.length > 0);

  if (!('geolocation' in navigator)) {
    showToast('GPS não suportado neste aparelho.');
    return;
  }

  ligarGps = () => {
  if (watchId !== null) return;
  watchId = navigator.geolocation.watchPosition(
    async (pos) => {
      const { latitude, longitude, speed, accuracy } = pos.coords;
      const agora = Date.now();
      const coords = { lat: latitude, lng: longitude, accuracy: Math.round(accuracy || 0) };
      // Leitura ruim (antena/wi-fi, erro de centenas de metros) logo depois de uma boa: ignora para a moto não "pular"
      if (coords.accuracy > 120 && ultimaBoaEm && agora - ultimaBoaEm < 20000) {
        const st = document.getElementById('gps-status-badge');
        if (st) { st.textContent = `🟡 GPS fraco (±${coords.accuracy} m)`; st.title = 'Sinal fraco agora: usando a última posição boa'; st.style.color = 'var(--warning)'; }
        return;
      }
      if (coords.accuracy <= 60) ultimaBoaEm = agora;
      ultimaLeitura = coords;
      desenharPrecisao(coords);
      atualizarRumo(coords, pos.coords.heading, speed);

      // Frequência adaptativa: 8s se velocidade > 1 m/s (~3.6 km/h), senão 30s
      const emMovimento = (speed !== null && speed > 1.0) ||
        (ultimaPosicao && calcularDistanciaMetros(ultimaPosicao.lat, ultimaPosicao.lng, latitude, longitude) > 15);
      // 🔋 Bateria fraca (menos de 20%, fora do carregador): envia mais devagar para economizar
      const intervaloMinimo = bateriaFraca() ? (emMovimento ? 15000 : 45000) : (emMovimento ? 8000 : 30000);

      const statusEl = document.getElementById('gps-status-badge');
      if (statusEl) {
        statusEl.textContent = `🟢 GPS ok · ±${coords.accuracy} m`; statusEl.title = `GPS ativo (precisão ${coords.accuracy} m · envia a cada ${Math.round(intervaloMinimo / 1000)} s)`;
        statusEl.style.color = 'var(--success)';
      }

      if (mapaMotoboy && marcadorMoto && pedidoEmRotaAtual && pedidoEmRotaAtual.destinoCoords) {
        if (!linhaRotaMoto) { linhaRotaMoto = criarLinhaRota(mapaMotoboy); linhaRotaMoto.aoInstrucao(mostrarNavegacao); } // GPS chegou depois do mapa
        linhaRotaMoto.acompanhar(coords, pedidoEmRotaAtual.destinoCoords, marcadorMoto, 1500); // moto anda pela linha azul
        // O mapa acompanha a moto (como no GPS de carro), a não ser que o motoboy tenha mexido no mapa agora há pouco
        if (!telaEscura && Date.now() - mapaMexidoEm > 15000) {
          const z = zoomNavegacao();
          const centro = centroAdiantado(coords, z);
          if (mapaMotoboy.getZoom() !== z) mapaMotoboy.setView(centro, z, { animate: true, duration: 1 });
          else mapaMotoboy.panTo(centro, { animate: true, duration: 1 });
        }
        atualizarVelocimetro(coords, speed);
        atualizarMapa3D(coords);
      } else if (marcadorMoto) { marcadorMoto.moverSuavemente(coords, 1500); atualizarMapa3D(coords); }

      if (agora - ultimoEnvioTimestamp >= intervaloMinimo) {
        ultimoEnvioTimestamp = agora;
        ultimaPosicao = coords;
        atualizarCerca();

        // Atualiza posição apenas no pedido ativo para privacidade e economia
        if (navigator.onLine) enviarPosicaoParaRota(coords);
      }
    },
    (err) => {
      const statusEl = document.getElementById('gps-status-badge');
      if (statusEl) {
        statusEl.textContent = '🔴 Ligue o GPS'; statusEl.title = 'Erro ao obter GPS. Verifique as permissões de localização do celular.';
        statusEl.style.color = 'var(--danger)';
      }
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 } // sempre uma leitura nova (nada de posição guardada)
  );
  };
  if (minhasEntregas.length) ligarGps();
  else { const b = document.getElementById('gps-status-badge'); if (b) { b.textContent = '⏸ GPS em pausa'; b.title = 'Sem entrega na mão. O GPS liga sozinho quando você pegar uma.'; b.style.color = 'var(--text-muted)'; } }
  // Ao voltar do Google Maps/Waze o navegador pode ter pausado o GPS: lê uma posição nova na hora
  document.addEventListener('visibilitychange', () => {
    // Saiu do app (foi para o Google Maps/Waze, WhatsApp...): o navegador para o GPS. Avisa o mapa do dono
    // que a última posição pode ficar parada até ele voltar para o RH Delivery.
    const aqui = ultimaLeitura || ultimaPosicao;
    if (document.visibilityState === 'hidden' && minhasEntregas.length && aqui && navigator.onLine) {
      const p0 = minhasEntregas[0];
      const d = p0.destinoCoords;
      const perto = d && calcularDistanciaMetros(d.lat, d.lng, aqui.lat, aqui.lng) <= 50;
      if (!perto) updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p0.id), { motoboyCoords: { ...aqui, antes: 0, foraDoApp: true, ...campoPrevisao(p0.id) }, gpsAtualizadoEm: serverTimestamp() }).catch(() => {});
      return;
    }
    if (document.visibilityState !== 'visible' || !minhasEntregas.length) return;
    telaAcesa(true); // o celular solta a tela acesa ao sair do app: pede de novo
    navigator.geolocation.getCurrentPosition((pos) => {
      const c = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy || 0) };
      ultimaPosicao = c; ultimoEnvioTimestamp = Date.now();
      if (navigator.onLine) enviarPosicaoParaRota(c);
      atualizarCerca();
    }, () => {}, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
  });
}

// Sem entrega na mão: desliga o GPS (bateria). Com entrega: liga.
function ajustarGps() {
  if (!('geolocation' in navigator)) return;
  const badge = document.getElementById('gps-status-badge');
  telaAcesa(minhasEntregas.length > 0);
  if (minhasEntregas.length) { if (watchId === null && ligarGps) ligarGps(); return; }
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
    if (badge) { badge.textContent = '⏸ GPS em pausa'; badge.title = 'Sem entrega na mão. O GPS liga sozinho quando você pegar uma.'; badge.style.color = 'var(--text-muted)'; }
  }
}

// Raio da cerca: condomínio/rural com folga; pino aproximado (endereço digitado no caixa) com folga maior,
// porque o mapa acha a rua, nem sempre o número
function raioCerca(p) {
  if (p && p.pinoAproximado) return 300;
  return p && (p.tipoLocal === 'condominio' || p.tipoLocal === 'rural') ? 150 : 100;
}

// Mostra a distância até o cliente da vez e deixa o botão verde quando está dentro da cerca
function atualizarCerca() {
  const el = document.getElementById('mb-distancia');
  const btn = document.getElementById('btn-concluir-entrega');
  const p = pedidoEmRotaAtual;
  if (!el || !p) return;
  // v302: sem GPS ainda ou sem pino, a linha continua visível dizendo o que falta — nunca some nem fica muda
  const v = ultimaPosicao && p.destinoCoords ? validarCercaEntrega(ultimaPosicao, p.destinoCoords, raioCerca(p)) : null;
  const pelasRuas = Number.isFinite(navFalta) && navFalta > 0;
  const min = pelasRuas ? faltaSegDe(p.id) : null;
  el.textContent = textoDistanciaRota({
    pinoColado: pinoColadoNaLoja(p),
    semPino: !p.destinoCoords,
    faltaRuas: pelasRuas ? navFalta : null,
    faltaPino: v ? v.distanciaMetros : null,
    minutos: min === null ? null : Math.max(1, Math.round(min / 60)),
    chegou: Boolean(v && v.permitido && !aindaNaLoja(p) && pinoConfiavel(p))
  });
  if (btn) btn.classList.toggle('mb-na-cerca', Boolean(v && v.permitido && !aindaNaLoja(p) && pinoConfiavel(p)));
}

function mostrarAbaMotoboy(aba) {
  document.querySelectorAll('#mb-abas [data-aba]').forEach(b => b.classList.toggle('ativa', b.dataset.aba === aba));
  document.querySelectorAll('[data-painel]').forEach(p => p.classList.toggle('hidden', p.dataset.painel !== aba));
  if (aba === 'rota' && mapaMotoboy) setTimeout(() => mapaMotoboy && mapaMotoboy.invalidateSize(), 50);
  if (aba === 'hoje' || aba === 'acerto') carregarExtrato();
}
function atualizarAbasMotoboy(qtdDisponiveis) {
  const cf = document.getElementById('mb-cont-fila'); if (cf) { cf.textContent = qtdDisponiveis; cf.classList.toggle('mb2-zero', !qtdDisponiveis); }
  const cr = document.getElementById('mb-cont-rota'); if (cr) { cr.textContent = minhasEntregas.length + (minhasReservas.length ? ` +📌${minhasReservas.length}` : ''); cr.classList.toggle('mb2-zero', !minhasEntregas.length && !minhasReservas.length); }
  const vazia = document.getElementById('mb-rota-vazia'); if (vazia) vazia.classList.toggle('hidden', minhasEntregas.length > 0 || minhasReservas.length > 0);
  // Pegou entrega: vai direto para a rota. Terminou tudo: volta para as disponíveis
  if (minhasEntregas.length > qtdRotaAnterior) mostrarAbaMotoboy('rota');
  else if (!minhasEntregas.length && qtdRotaAnterior && document.querySelector('#mb-abas [data-aba="rota"].ativa')) mostrarAbaMotoboy('fila');
  qtdRotaAnterior = minhasEntregas.length;
}
function avisarBaixasGuardadas() {
  const el = document.getElementById('mb-sem-sinal');
  if (!el) return;
  const n = lerJson(OFFLINE_QUEUE_KEY, []).length;
  el.classList.toggle('hidden', !n);
  el.textContent = n ? `📤 ${n} baixa(s) guardada(s) no celular. Envia sozinho quando o sinal voltar — pode seguir viagem.` : '';
}

// Reservar / desistir (passa pelo servidor: o pedido continua em preparo, a cozinha não depende do motoboy)
async function reservar(pedidoId, acao) {
  if (!navigator.onLine) { showToast('📵 Sem internet para reservar agora.'); return false; }
  try {
    const u = auth.currentUser;
    const r = await fetch('/api/motoboy/reserva', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, pedidoId, acao }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(d.erro || 'Não foi possível reservar.', 5000); return false; }
    return true;
  } catch (_) { showToast('Sem conexão. Tente de novo.'); return false; }
}

function renderizarReservas(motoboyUid) {
  const box = document.getElementById('mb-reservas');
  if (!box) return;
  const vazia = document.getElementById('mb-rota-vazia');
  if (vazia) vazia.classList.toggle('hidden', minhasEntregas.length > 0 || minhasReservas.length > 0);
  if (!minhasReservas.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="card mb-reservas">
    <strong>📌 Reservados para buscar na loja (${minhasReservas.length})</strong>
    <p class="gc-dica">A cozinha segue preparando. Quando chegar na loja e pegar a bag, toque em "Peguei".</p>
    ${minhasReservas.map(p => `<div class="mb-bag-linha" style="align-items:center;">
      <span style="flex:1; min-width:150px;"><strong>#${esc(p.numeroPedido || p.id.slice(0, 4))}</strong> · ${esc(p.enderecoPartes && p.enderecoPartes.bairro ? p.enderecoPartes.bairro : p.enderecoTexto || '')}
        <small style="display:block;" class="${liberado(p) ? 'mb-pago' : 'gc-dica'}">${liberado(p) ? '📤 Liberado, esperando você' : '🍳 Ainda na cozinha'}</small></span>
      ${liberado(p) ? `<button class="btn-primary" type="button" style="width:auto;" data-peguei="${esc(p.id)}">✅ Peguei na loja</button>` : '<button class="btn-outline-sm" type="button" disabled>⏳ Aguardando o balcão liberar · o celular apita</button>'}
      <button class="btn-outline-sm" type="button" data-desistir="${esc(p.id)}">Desistir</button>
    </div>`).join('')}
  </div>`;
  box.querySelectorAll('[data-peguei]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    const ok = await assumirEntregaAtomica(b.dataset.peguei, motoboyUid);
    if (!ok) b.disabled = false; else { try { navigator.vibrate && navigator.vibrate(40); } catch (_) {} }
  });
  box.querySelectorAll('[data-desistir]').forEach(b => b.onclick = async () => {
    if (!confirm('Desistir deste pedido? Ele volta para a lista de todos os entregadores.')) return;
    b.disabled = true;
    if (await reservar(b.dataset.desistir, 'cancelar')) showToast('Reserva desfeita.');
    else b.disabled = false;
  });
}

// 2. Escuta Entregas Prontas e Entrega Ativa do Próprio Motoboy (LGPD)
// Chat com o cliente: um por entrega na bag (abre em rota, fecha quando sai da rota)
const chats = new Map();
function sincronizarChats() {
  const ids = new Set(minhasEntregas.map(p => p.id));
  for (const [id, c] of chats) if (!ids.has(id)) { c.encerrar(); chats.delete(id); }
  for (const p of minhasEntregas) if (!chats.has(p.id)) chats.set(p.id, criarChatEntrega({ lojaId: AppState.lojaId, pedidoId: p.id, lado: 'motoboy', outro: `Cliente ${primeiroNome(p.clienteNome)}` }));
}

function processarEntregas(motoboyUid) {
    if (!ultimoSnap) return;
    const guardadas = baixasGuardadas();
    const reservasAgora = [];
    const disponiveis = [];
    const minhas = [];
    let trocoTotalCentavos = 0;

    ultimoSnap.forEach((docSnap) => {
      const p = { id: docSnap.id, ...docSnap.data() };
      if (p.status === 'entrega' && p.motoboyId === motoboyUid) {
        if (guardadas.has(p.id)) return; // baixa feita sem sinal: já saiu da rota (sincroniza depois)
        minhas.push(p);
        trocoTotalCentavos += trocoDoPedido(p); // pedido já pago (ou de R$ 0,00) não tem troco
      } else if (!p.motoboyId && p.status === 'preparo' && p.tipoEntrega !== 'retirada') {
        // Reservado por mim: vai para "Minha rota"; reservado por outro: some da lista dos outros
        if (reservaAtiva(p) && p.reservadoPor === motoboyUid) reservasAgora.push(p);
        else if (!reservaAtiva(p)) disponiveis.push(p);
      }
    });

    minhasEntregas = ordenarRota(minhas);
    buscarRuasDaBag(motoboyUid, disponiveis);
    avisarRespostaPix(minhas);
    sincronizarChats();
    pedidoEmRotaAtual = minhasEntregas[0] || null;
    const estavaEmRota = AppState.entregaAtiva;
    AppState.entregaAtiva = Boolean(pedidoEmRotaAtual);
    // 🔄 Versão nova do app só entra fora da rota (o aviso volta quando a bag esvazia)
    try { localStorage.setItem('dp_motoboy_em_rota', AppState.entregaAtiva ? '1' : '0'); } catch (_) {}
    if (estavaEmRota && !AppState.entregaAtiva) window.dispatchEvent(new CustomEvent('dp:rota-livre'));
    limparChegadas(minhas);
    desenharAvisosTopo();
    ajustarGps();
    // Parada anterior concluída: o próximo cliente já passa a ver a moto (sem esperar o próximo ciclo do GPS)
    const atualId = pedidoEmRotaAtual ? pedidoEmRotaAtual.id : null;
    if (atualId !== ultimoAtualId) { ultimoAtualId = atualId; if (atualId && ultimaPosicao && navigator.onLine) enviarPosicaoParaRota(ultimaPosicao); }

    const trocoEl = document.getElementById('carteira-troco-valor');
    if (trocoEl) trocoEl.textContent = val(trocoTotalCentavos);

    // Só redesenha a tela se mudou algo além do GPS (senão o mapa piscaria a cada 8 s)
    // Balcão liberou pedido novo: bip + vibração (não toca na primeira abertura do app)
    const novos = [...disponiveis, ...reservasAgora].filter(p => liberado(p) && !liberadosVistos.has(p.id));
    novos.forEach(p => liberadosVistos.add(p.id));
    const minhasLiberadas = novos.filter(p => reservasAgora.includes(p));
    if (minhasLiberadas.length && !primeiraLeituraFila && !turnoEncerrado) {
      // 📌 Pedido que ELE reservou ficou pronto: aviso mais forte (3 bipes + vibração longa), não precisa ficar olhando a tela
      bipe(3);
      try { navigator.vibrate && navigator.vibrate([300, 120, 300, 120, 300]); } catch (_) {}
      showToast(`📌 Seu pedido reservado #${minhasLiberadas.map(p => p.numeroPedido || '').join(', #')} ficou pronto! Venha buscar e toque em "Peguei na loja".`, 8000);
    } else if (novos.length && !primeiraLeituraFila && !turnoEncerrado) {
      bipe(2);
      showToast(`📤 ${novos.length > 1 ? `${novos.length} pedidos liberados` : `Pedido #${novos[0].numeroPedido || ''} liberado`} pelo balcão. Veja em 📦 Assumir entrega.`, 5000);
    }
    primeiraLeituraFila = false;
    const assinatura = JSON.stringify([minhasEntregas.map(p => [p.id, p.status, p.enderecoTexto, p.totalCentavos, aindaNaLoja(p), Boolean(p.trocoProprio), estadoPix(p)]), disponiveis.map(p => [p.id, liberado(p)]), reservasAgora.map(p => [p.id, liberado(p)])]);
    minhasReservas = reservasAgora;
    atualizarAbasMotoboy(disponiveis.length);
    if (assinatura === assinaturaTela) return;
    assinaturaTela = assinatura;
    renderizarEntregaAtiva(pedidoEmRotaAtual, motoboyUid);
    renderizarFilaDisponivel(disponiveis, motoboyUid, minhasEntregas.length >= maxRota());
    minhasReservas = reservasAgora;
    renderizarReservas(motoboyUid);
}

// 📡 Lista de entregas AO VIVO. O celular derruba a conexão quando a tela apaga, troca de app ou perde
// sinal — e o Firebase nem sempre percebe sozinho (fica mostrando a lista antiga). Por isso:
//  • erro na escuta → liga de novo sozinho (2 s, 4 s, 8 s... até 30 s);
//  • voltou para o app / voltou o sinal / lista parada há muito tempo → reconecta e confere com o servidor;
//  • a cada 20 s refaz a lista (reserva vencida volta para "Assumir" sem precisar recarregar);
//  • botão "↻ Atualizar lista" faz tudo isso na hora.
const vivo = { q: null, uid: null, parar: null, tentativas: 0, timerRetry: null, doServidorEm: 0, eventoEm: 0, emCacheDesde: 0, saiuEm: 0, conferindo: false, ligado: false };
let transacoesAbertas = 0;
const CONFERIR_PARADA_MS = 2 * 60 * 1000; // sem nenhuma notícia da escuta por 2 min (tela ligada): confere com o servidor
const RECONECTAR_FORA_MS = 30 * 1000;   // ficou 30 s+ fora do app: reconecta ao voltar

function pintarAoVivo(estado) {
  const el = document.getElementById('mb-ao-vivo');
  if (el) {
    const t = { verde: ['🟢 Ao vivo', 'A lista se atualiza sozinha.'], amarelo: ['🟡 Reconectando…', 'Religando à loja. Os pedidos novos aparecem assim que voltar.'], cinza: ['📵 Sem sinal', 'Sem internet: a lista pode estar desatualizada.'] }[estado];
    el.textContent = t[0]; el.title = t[1]; el.className = `mb-ao-vivo ${estado}`;
  }
  const quando = document.getElementById('mb-atualizado-em');
  if (quando && vivo.doServidorEm) quando.textContent = `Atualizada às ${new Date(vivo.doServidorEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
}
function estadoAoVivo() {
  if (!navigator.onLine) return pintarAoVivo('cinza');
  pintarAoVivo(vivo.timerRetry || !vivo.doServidorEm || vivo.emCacheDesde ? 'amarelo' : 'verde');
}

function ligarEscuta() {
  if (vivo.parar) { try { vivo.parar(); } catch (_) {} vivo.parar = null; }
  clearTimeout(vivo.timerRetry); vivo.timerRetry = null;
  vivo.parar = onSnapshot(vivo.q, { includeMetadataChanges: true }, (snapshot) => {
    vivo.tentativas = 0;
    vivo.eventoEm = Date.now();
    if (snapshot.metadata.fromCache) { if (!vivo.emCacheDesde) vivo.emCacheDesde = Date.now(); }
    else { vivo.emCacheDesde = 0; vivo.doServidorEm = Date.now(); }
    ultimoSnap = snapshot;
    processarEntregas(vivo.uid);
    estadoAoVivo();
  }, (err) => {
    console.error(err);
    vivo.parar = null;
    const semPermissao = err && err.code === 'permission-denied';
    const lista = document.getElementById('lista-entregas-disponiveis');
    if (lista && (semPermissao || !ultimoSnap)) lista.innerHTML = semPermissao
      ? '<div class="card">🔒 Sua conta não está cadastrada como entregador desta loja.</div>'
      : '<div class="card">📡 Religando à loja para buscar as entregas…</div>';
    // Tenta de novo sozinho: 2 s, 4 s, 8 s, 16 s, 30 s (sem permissão: a cada 60 s, caso o dono cadastre agora)
    const espera = semPermissao ? 60000 : Math.min(30000, 2000 * 2 ** vivo.tentativas++);
    vivo.timerRetry = setTimeout(() => { vivo.timerRetry = null; ligarEscuta(); }, espera);
    estadoAoVivo();
  });
}

// Força o Firebase a abrir uma conexão nova (a antiga pode estar "morta" sem ele saber) e religa a escuta
// (Com uma reserva em andamento não derruba a conexão, para não atrapalhar a reserva: só religa a escuta.)
async function reconectar() {
  if (!transacoesAbertas) {
    try { await disableNetwork(db); } catch (_) {}
    try { await enableNetwork(db); } catch (_) {}
  }
  ligarEscuta();
}

// Busca a lista direto no servidor. Se for diferente da que a escuta mostra, a escuta estava parada: reconecta.
async function conferirComServidor(motivo, jaReconectou = false) {
  if (vivo.conferindo || !vivo.q || !navigator.onLine) return false;
  vivo.conferindo = true;
  try {
    const snap = await Promise.race([getDocsFromServer(vivo.q), new Promise((_, rej) => setTimeout(() => rej(new Error('demorou')), 12000))]);
    const marca = (s) => s.docs.map(d => { const x = d.data(); return [d.id, x.status, x.motoboyId || '', x.reservadoPor || '', Boolean(x.liberadoEm) || x.pronto === true]; }).sort().join('|');
    const parada = !ultimoSnap || marca(snap) !== marca(ultimoSnap);
    if (parada) { ultimoSnap = snap; assinaturaTela = ''; processarEntregas(vivo.uid); }
    vivo.doServidorEm = Date.now(); vivo.emCacheDesde = 0;
    if (parada && !jaReconectou) reconectar(); // a escuta não tinha recebido a mudança: conexão nova
    estadoAoVivo();
    return true;
  } catch (err) {
    console.warn('conferir lista', motivo, err && (err.code || err.message));
    if (!jaReconectou) reconectar();
    return false;
  } finally { vivo.conferindo = false; }
}

function escutarEntregas(motoboyUid) {
  vivo.uid = motoboyUid;
  vivo.q = query(
    collection(db, 'lojas', AppState.lojaId, 'pedidos'),
    where('status', 'in', ['preparo', 'entrega'])
  );
  ligarEscuta();
  if (vivo.ligado) return; // os vigias abaixo só são ligados uma vez
  vivo.ligado = true;

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { vivo.saiuEm = Date.now(); return; }
    const fora = vivo.saiuEm ? Date.now() - vivo.saiuEm : 0;
    vivo.saiuEm = 0;
    if (ultimoSnap) processarEntregas(vivo.uid);
    if (fora >= RECONECTAR_FORA_MS) reconectar().then(() => conferirComServidor('voltou', true));
  });
  window.addEventListener('online', () => { estadoAoVivo(); reconectar().then(() => conferirComServidor('sinal', true)); });
  window.addEventListener('offline', estadoAoVivo);

  setInterval(() => {
    if (ultimoSnap) processarEntregas(vivo.uid); // reserva vencida, pedido esperando há mais tempo...
    estadoAoVivo();
    if (document.visibilityState !== 'visible' || !navigator.onLine) return;
    // Com internet mas só lendo da memória do celular há 20 s+: a conexão travou
    if (vivo.emCacheDesde && Date.now() - vivo.emCacheDesde > 20000 && !vivo.timerRetry) { vivo.emCacheDesde = Date.now(); reconectar(); }
    // Nenhuma notícia da escuta há 2 min: confere com o servidor (barato: só os pedidos em preparo/entrega)
    else if (Date.now() - Math.max(vivo.eventoEm, vivo.doServidorEm) > CONFERIR_PARADA_MS) conferirComServidor('parada');
  }, 20000);

  const botao = document.getElementById('mb-atualizar-lista');
  if (botao) botao.onclick = async () => {
    if (!navigator.onLine) { showToast('📵 Sem internet. A lista atualiza sozinha quando o sinal voltar.', 5000); return; }
    botao.disabled = true; botao.textContent = '↻ Atualizando…';
    await reconectar();
    const ok = await conferirComServidor('botao', true);
    if (ok) { showToast('✅ Lista atualizada.', 2500); } else showToast('⚠ Não deu para falar com a loja agora. Tentando de novo sozinho…', 5000);
    botao.disabled = false; botao.textContent = '↻ Atualizar lista';
  };
}

// ↩️ Ocorrência (cliente ausente, recusou...): o pedido volta para a loja. O aviso fica na tela até o balcão
// tocar "Recebi o pedido de volta" (só das últimas 12 horas, para não carregar ocorrências antigas).
function escutarDevolucoes(motoboyUid) {
  const q = query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('motoboyId', '==', motoboyUid), where('status', '==', 'ocorrencia'));
  onSnapshot(q, (snap) => {
    const box = document.getElementById('mb-devolver');
    if (!box) return;
    const limite = Date.now() - 12 * 3600000;
    const lista = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(p => !p.devolvidoLojaEm && (msT(p.entregueEm) || Date.now()) > limite);
    box.classList.toggle('hidden', !lista.length);
    box.innerHTML = lista.length ? `<div class="card mb-devolver">
      <strong>↩️ Leve de volta para a loja (${lista.length})</strong>
      <p class="gc-dica">Entregue no balcão. O aviso some quando a loja confirmar que recebeu.</p>
      ${lista.map(p => `<div class="mb-bag-linha"><span><strong>#${esc(p.numeroPedido || p.id.slice(0, 4))}</strong> · ${esc(p.justificativaBaixa || 'ocorrência')}</span>${p.formaPagamento === 'dinheiro' && !pago(p) ? '<small>não cobrado</small>' : ''}</div>`).join('')}
    </div>` : '';
  }, (err) => console.warn('devolucoes', err && err.code));
}

// 3. Transação Atômica para Assumir Entrega sem Concorrência
// Reservar exige internet confirmada pelo servidor (nunca fica na fila offline): sem resposta em 8 s,
// o pedido continua disponível e o motoboy é avisado para não sair com a bag.
async function assumirEntregaAtomica(pedidoId, motoboyUid) {
  const pedidoRef = doc(db, 'lojas', AppState.lojaId, 'pedidos', pedidoId);
  if (minhasEntregas.length >= maxRota()) { showToast(`A loja deixa levar até ${maxRota()} entrega${maxRota() > 1 ? 's' : ''} por vez. Entregue uma antes de pegar outra (ou reserve para a volta).`, 6000); return false; }
  if (!navigator.onLine) { showToast('📵 Sem internet para reservar a entrega. Conecte antes de sair com o pedido.', 6000); return false; }
  let tempoEsgotado = null;
  let tx = null;
  try {
    const limite = new Promise((_, rej) => { tempoEsgotado = setTimeout(() => rej(new Error('SEM_SINAL')), 8000); });
    tx = runTransaction(db, async (transaction) => {
      const snap = await transaction.get(pedidoRef);
      if (!snap.exists()) throw new Error('Pedido não encontrado.');
      const dados = snap.data();

      if (dados.motoboyId) {
        throw new Error('Outro entregador acabou de assumir este pedido!');
      }
      if (!liberado(dados) && dados.status === 'preparo') {
        throw new Error('O balcão ainda não liberou este pedido. Espere ficar pronto.');
      }
      if (dados.reservadoPor && dados.reservadoPor !== motoboyUid && reservaAtiva(dados)) {
        throw new Error(`${dados.reservadoNome || 'Outro entregador'} reservou este pedido para a volta.`);
      }

      transaction.update(pedidoRef, {
        motoboyId: motoboyUid,
        status: 'entrega',
        saiuParaEntregaEm: serverTimestamp(),
        // Ainda na loja: o cliente só é avisado quando o motoboy desliza "Iniciar rota"
        motoboyCoords: { naLoja: true }
      });
    });
    transacoesAbertas++; tx.finally(() => { transacoesAbertas--; }).catch(() => {});
    await Promise.race([limite, tx]);
    clearTimeout(tempoEsgotado);
    showToast('🎒 Na sua bag! Quando estiver pronto para sair, deslize "Iniciar rota" em 🛵 Minha rota.', 5000);
    return true;
  } catch (err) {
    clearTimeout(tempoEsgotado);
    if (err && err.message === 'SEM_SINAL') {
      showToast('📵 Sinal fraco: a reserva não foi confirmada. NÃO saia com a bag; tente de novo ou peça ao balcão para atribuir a entrega a você.', 8000);
      // Se a internet voltar e a reserva passar, avisa (a entrega aparece em "Em rota")
      if (tx) tx.then(() => { avisarCliente(pedidoId); showToast('✅ Conexão voltou: a entrega foi reservada para você.', 6000); }).catch(() => {});
    }
    else if (err && /assumir este pedido/.test(err.message)) showToast('Ops! Outro entregador acabou de assumir este pedido.', 5000);
    else showToast((err && err.message) || 'Não foi possível assumir a entrega.');
    return false;
  }
}

// Aviso antes de sair para Waze/Google Maps: fora do app o navegador pausa o GPS
// e o cliente para de ver a moto andando no mapa (v275, pedido do dono).
let avisoExternoLigado = false;
function ligarAvisoExterno() {
  if (avisoExternoLigado) return;
  avisoExternoLigado = true;
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-aviso-externo]');
    if (!a) return;
    e.preventDefault();
    mostrarAvisoExterno(a.href, a.dataset.avisoExterno || 'outro app');
  }, true);
}

function mostrarAvisoExterno(url, nomeApp) {
  document.querySelector('.mb-aviso-externo')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay mb-aviso-externo';
  overlay.innerHTML = `
    <div class="card mb-aviso-externo-card" role="dialog" aria-modal="true" aria-label="Aviso antes de sair do app">
      <p class="mb-aviso-externo-titulo">⚠️ Se sair do app, o cliente para de ver você</p>
      <p>Ao abrir o <strong>${esc(nomeApp)}</strong>, o celular pausa o GPS do RH Delivery e a sua moto fica <strong>parada no mapa do cliente</strong> até você voltar.</p>
      <p>Para o cliente continuar vendo você em tempo real, use o <strong>mapa daqui</strong> ou a <strong>tela dividida</strong> (RH Delivery em cima, ${esc(nomeApp)} embaixo).</p>
      <button type="button" class="btn-primary mb-aviso-externo-btn" data-ficar>🗺️ Usar o mapa do app</button>
      <button type="button" class="btn-outline-sm mb-aviso-externo-btn" data-dividir>📱 Como dividir a tela</button>
      <div class="mb-aviso-externo-passos hidden" data-passos>
        <p><strong>Android:</strong></p>
        <ol>
          <li>Toque no botão <strong>□</strong> (apps recentes) do celular.</li>
          <li>Toque no ícone do <strong>RH Delivery</strong> e escolha <strong>Tela dividida</strong>.</li>
          <li>Na outra metade, escolha o <strong>${esc(nomeApp)}</strong>.</li>
        </ol>
        <p><strong>iPhone:</strong> não tem tela dividida para isso. Use o mapa do app, que já mostra a rota e fala onde virar.</p>
      </div>
      <button type="button" class="btn-outline-sm mb-aviso-externo-btn mb-aviso-externo-sair" data-sair>Abrir o ${esc(nomeApp)} mesmo assim</button>
      <button type="button" class="mb-aviso-externo-voltar" data-voltar>Voltar</button>
    </div>`;
  document.body.appendChild(overlay);
  const fechar = () => overlay.remove();
  overlay.addEventListener('click', (e) => { if (e.target === overlay) fechar(); });
  overlay.querySelector('[data-voltar]').addEventListener('click', fechar);
  overlay.querySelector('[data-dividir]').addEventListener('click', () => {
    overlay.querySelector('[data-passos]').classList.toggle('hidden');
  });
  overlay.querySelector('[data-ficar]').addEventListener('click', () => {
    fechar();
    const mapaCheio = document.getElementById('btn-mapa-cheio');
    if (mapaCheio) mapaCheio.click();
    else document.getElementById('mapa-motoboy')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  overlay.querySelector('[data-sair]').addEventListener('click', () => {
    fechar();
    window.open(url, '_blank', 'noopener');
  });
  overlay.querySelector('[data-ficar]').focus();
}

function renderizarEntregaAtiva(pedido, motoboyUid) {
  ligarAvisoExterno();
  const box = document.getElementById('box-entrega-ativa');
  if (!pedido) {
    box.classList.add('hidden');
    box.innerHTML = '';
    document.body.classList.remove('mb-mapa-aberto');
    fecharMapa3D();
    mapaMotoboy = null;
    marcadorMoto = null;
    linhaRotaMoto = null;
    return;
  }

  if (!pedido.destinoCoords || minhasEntregas.some(aindaNaLoja)) document.body.classList.remove('mb-mapa-aberto');
  if (minhasEntregas.some(aindaNaLoja)) return renderizarPlanoRota(box, motoboyUid);

  box.classList.remove('hidden');
  box.classList.toggle('mb-piloto', !lerJson('motoboy_detalhes', false)); // Modo Piloto: só o essencial
  box.classList.toggle('mb-tela-cheia', telaCheiaMapa && Boolean(pedido.destinoCoords)); // continua em tela cheia na próxima parada
  mapaMotoboy = null; // o HTML é recriado abaixo, então o mapa também
  circuloPrecisao = null;
  marcadorMoto = null;
  linhaRotaMoto = null;
  const proximas = minhasEntregas.slice(1);
  const trocoNecessario = trocoDoPedido(pedido);

  // Sem pino não inventa ponto: o mapa abre na moto (ou na loja) e não marca destino falso
  const destinoCoords = pedido.destinoCoords || null;
  const mapsUrl = pedido.destinoCoords
    ? `https://www.google.com/maps/dir/?api=1&travelmode=two-wheeler&destination=${destinoCoords.lat},${destinoCoords.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pedido.enderecoTexto)}`;
  // Waze direto no ponto marcado pelo cliente (coordenadas, não o nome da rua), modo moto
  const wazeUrl = pedido.destinoCoords
    ? `https://waze.com/ul?ll=${destinoCoords.lat},${destinoCoords.lng}&navigate=yes&vehicle_type=motorcycle`
    : `https://waze.com/ul?q=${encodeURIComponent(pedido.enderecoTexto)}&navigate=yes`;
  // Rota completa (todas as paradas na ordem) no Google Maps, modo moto
  const comPino = minhasEntregas.filter(p => p.destinoCoords);
  const rotaCompletaUrl = comPino.length > 1
    ? `https://www.google.com/maps/dir/?api=1&travelmode=two-wheeler&destination=${comPino.at(-1).destinoCoords.lat},${comPino.at(-1).destinoCoords.lng}&waypoints=${encodeURIComponent(comPino.slice(0, -1).map(p => `${p.destinoCoords.lat},${p.destinoCoords.lng}`).join('|'))}`
    : null;
  // Resumo da bag: o que cobrar em cada parada e o que já está pago
  const aCobrar = minhasEntregas.filter(p => !pago(p) && p.formaPagamento !== 'pix');
  const totalCobrar = aCobrar.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0);
  const trocoBag = minhasEntregas.reduce((a, p) => a + trocoDoPedido(p), 0);
  const linhaCobranca = (p) => pago(p) ? `<span class="mb-pago">✅ Já pago${p.plataforma && p.plataforma.nome ? ` no ${esc(p.plataforma.nome)}: não cobrar` : ''}</span>`
    : p.formaPagamento === 'pix' ? '<span class="mb-cobrar">Pix: confirme com a loja</span>'
    : `<span class="mb-cobrar">💵 Cobrar ${formatarCentavos(p.totalCentavos)} · ${esc(FORMA[p.formaPagamento] || p.formaPagamento || '')}</span>`;
  const ep = pedido.enderecoPartes || null;
  // Quem recebe (se for outra pessoa com telefone) é quem o entregador chama na porta
  const zapContato = String(pedido.recebedorWhats || pedido.clienteWhatsapp || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');

  const novosAqui = novosNoFim.map(id => minhasEntregas.find(p => p.id === id)).filter(Boolean);
  box.innerHTML = `
    ${novosAqui.length ? `
      <div class="card mb-novo-fim" role="status">
        <span>🆕 ${novosAqui.map(p => `<strong>#${esc(p.numeroPedido || p.id.slice(0, 4))}</strong> (${minhasEntregas.indexOf(p) + 1}ª parada)`).join(', ')} ${novosAqui.length > 1 ? 'entraram' : 'entrou'} no <strong>fim da sua rota</strong>. A ordem das outras não mudou.</span>
        <div class="mb-novo-fim-acoes">
          <button type="button" class="btn-outline-sm" data-reorganizar>🧭 Reorganizar a rota</button>
          <button type="button" class="btn-outline-sm" data-manter>👍 Manter assim</button>
        </div>
      </div>` : ''}
    ${minhasEntregas.length > 1 ? `
      <div class="card mb-bag mb-detalhe">
        <strong>🎒 Sua bag: ${minhasEntregas.length} entregas</strong>
        ${minhasEntregas.map((p, i) => `<div class="mb-bag-linha"><span>${i + 1}ª · #${esc(p.numeroPedido || p.id.slice(0, 4))} ${esc(String(p.clienteNome || '').split(/\s+/)[0])}${p.criadoEm && p.criadoEm.toMillis && Date.now() - p.criadoEm.toMillis() >= SLA_URGENTE_MS ? ` <span class="mb-cobrar">⏰ ${Math.round((Date.now() - p.criadoEm.toMillis()) / 60000)} min</span>` : ''}</span><span class="mb-bag-dir">${linhaCobranca(p)}<button type="button" class="mb-bag-chat" data-chat="${esc(p.id)}" aria-label="Chat com o cliente do pedido ${esc(p.numeroPedido || '')}">💬<b class="mb-chat-badge hidden" data-chat-badge="${esc(p.id)}">0</b></button></span></div>`).join('')}
        <div class="mb-bag-total"><span>Total a cobrar na rua</span><strong>${formatarCentavos(totalCobrar)}</strong></div>
        ${trocoBag ? `<div class="mb-bag-total"><span>Troco para levar</span><strong>${formatarCentavos(trocoBag)}</strong></div>` : ''}
        ${rotaCompletaUrl ? `<a class="btn-primary" style="text-decoration:none; text-align:center; display:block; margin-top:8px;" href="${rotaCompletaUrl}" target="_blank" rel="noopener" data-aviso-externo="Google Maps">🧭 Abrir rota completa no Google Maps (${comPino.length} paradas)</a>` : ''}
      </div>` : ''}
    <div class="card mb-ativo">
      <div class="mb2-hd">
        <span class="mb2-n" aria-hidden="true">1</span>
        <div><strong>Pedido #${esc(pedido.numeroPedido || pedido.id.slice(0, 4))}</strong><small>${minhasEntregas.length > 1 ? `1ª parada de ${minhasEntregas.length}` : 'Em rota agora'}</small></div>
        ${minhasEntregas.length > 1 ? `<span class="mb2-dots" aria-hidden="true">${minhasEntregas.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}</span>` : ''}
      </div>

      ${trocoNecessario > 0 ? `
        <div class="mb2-troco-aviso">💵 LEVAR ${formatarCentavos(trocoNecessario)} DE TROCO</div>
      ` : ''}

      <div class="mb2-end">
      ${ep && ep.rua ? `
        ${ep.bairro ? `<p class="mb-bairro">${esc(ep.bairro.toUpperCase())}</p>` : ''}
        <p class="mb-endereco"><strong>📍 ${esc(ep.rua)}${ep.numero ? `, ${esc(ep.numero)}` : ''}</strong></p>
        ${ep.compl ? `<p class="mb-referencia">🏠 <strong>${esc(ep.compl)}</strong></p>` : ''}
        ${ep.apelido ? `<p class="gc-dica" style="margin:2px 0;">Endereço salvo como: ${esc(ep.apelido)}</p>` : ''}`
        : `<p class="mb-endereco"><strong>📍 ${esc(pedido.enderecoTexto)}</strong></p>`}
      <p class="mb2-cli">👤 ${esc(primeiroNome(pedido.clienteNome))}${pedido.clienteVip ? ' <span class="badge-vip">⭐ VIP</span>' : ''}${mascararTelefone(pedido.clienteWhatsapp) ? ` <span class="mb-tel-mascara">📞 ${esc(mascararTelefone(pedido.clienteWhatsapp))}</span>` : ''}</p>
      </div>
      ${pedido.recebedorNome ? `<div class="mb-recebedor">👤 Quem recebe: <strong>${esc(primeiroNome(pedido.recebedorNome))}</strong>${mascararTelefone(pedido.recebedorWhats) ? ` · ${esc(mascararTelefone(pedido.recebedorWhats))}` : ''}</div>` : ''}
      ${pedido.observacao ? `<div class="mb-recebedor">📝 Obs. do cliente: <strong>${esc(pedido.observacao)}</strong></div>` : ''}
      ${pedido.tipoLocal === 'condominio' ? '<div class="mb-alerta-pino">🏢 Condomínio: entregue na portaria se não puder subir.</div>' : pedido.tipoLocal === 'rural' ? '<div class="mb-alerta-pino">🌳 Sítio / área rural: siga o pino; a referência ajuda na entrada.</div>' : ''}
      ${pedido.pinoManual ? `<div class="mb-alerta-pino">⚠ O cliente ajustou o pino no mapa à mão. Confira a referência ou fale pelo 💬 Chat se não achar.</div>` : ''}
      ${pedido.pinoAproximado && pedido.destinoCoords ? '<div class="mb-alerta-pino">📍 Pino aproximado: o caixa digitou o endereço e o mapa achou a rua. Confira o número e a referência.</div>' : ''}
      ${!pedido.destinoCoords && pedido.tipoEntrega === 'entrega' ? '<div class="mb-alerta-pino">⚠ Sem pino no mapa: o GPS vai pelo nome da rua. Confira a referência.</div>' : ''}
      ${pago(pedido) ? '<div class="mb-selo-pago">✅ PAGO ONLINE <small>não cobrar nada</small></div>' : pedido.formaPagamento === 'pix' ? `<p class="mb-valor">${linhaCobranca(pedido)}</p>` : `<div class="mb-valor mb2-cob"><div><small>Cobrar na entrega</small><strong class="mb-cobrar">${formatarCentavos(pedido.totalCentavos)}</strong></div>${FORMA[pedido.formaPagamento] || pedido.formaPagamento ? `<span class="mb2-forma">${pedido.formaPagamento === 'dinheiro' ? '💵' : '💳'} ${esc(FORMA[pedido.formaPagamento] || pedido.formaPagamento)}</span>` : ''}</div>`}
      ${!pago(pedido) && /cartao/.test(pedido.formaPagamento || '') ? `<p class="mb-alerta-pino">💳 Digite exatamente <strong>${formatarCentavos(pedido.totalCentavos)}</strong> na maquininha e <strong>mostre o visor ao cliente</strong> antes de ele passar o cartão.</p>` : ''}
      ${!pago(pedido) && pedido.formaPagamento === 'pix' && pixLoja() ? `<button type="button" class="btn-outline-sm mb-pix-qr" id="btn-pix-qr">💠 Mostrar QR Pix de ${formatarCentavos(pedido.totalCentavos)} ao cliente</button>` : ''}
      ${!pago(pedido) && pedido.formaPagamento === 'pix' ? htmlConferenciaPix(pedido) : ''}

      <div class="mb-detalhe" style="margin:10px 0; padding:8px; background:var(--bg); border-radius:8px; font-size:13px;">
        <strong>Conferência de Itens:</strong>
        ${(pedido.itens || []).map(i => `<div>• ${esc(i.quantidade)}x ${esc(i.nome)}</div>`).join('')}
      </div>

      <!-- Mapa Leaflet ao Vivo -->
      <div id="mapa-motoboy" class="mb-detalhe" style="height:220px; border-radius:8px; margin:10px 0; z-index:1;"></div>
      ${pedido.destinoCoords ? `<div class="mb-cheio-barra">
        <div class="mb-cheio-end"><strong>#${esc(pedido.numeroPedido || '')} · ${esc(ep && ep.rua ? `${ep.rua}${ep.numero ? ', ' + ep.numero : ''}` : pedido.enderecoTexto || '')}</strong>
          <small><span id="mb-cheio-eta"></span>${esc(ep && ep.compl ? ep.compl : ep && ep.bairro ? ep.bairro : '')}${pago(pedido) ? ' · ✅ pago' : pedido.formaPagamento === 'pix' ? ' · 💠 Pix: confirme com a loja' : pedido.formaPagamento ? ` · ${pedido.formaPagamento === 'dinheiro' ? '💵' : '💳'} cobrar ${formatarCentavos(pedido.totalCentavos)}` : ''}</small></div>
        <button type="button" class="btn-primary" id="btn-sair-mapa-cheio">✕ Sair do mapa</button>
      </div>` : ''}

      ${pedido.destinoCoords ? `<div id="mb-tela-escura" class="mb-tela-escura hidden" role="button" aria-label="Tela escurecida para economizar bateria. Toque para voltar ao mapa.">
        <div class="mb-escura-seta">⬆</div>
        <strong class="mb-escura-dist"></strong>
        <span class="mb-escura-texto"></span>
        <small>🔋 Economizando bateria · toque para voltar ao mapa</small>
      </div>` : ''}
      ${pedido.destinoCoords ? `<div id="mb-navegacao" class="mb-nav mb-nav-esperando">
        <div class="mb-nav-seta">🧭</div>
        <div class="mb-nav-texto"><strong>Calculando o caminho...</strong><small>A seta mostra onde virar quando o GPS pegar.</small></div>
        <button type="button" class="mb-nav-voz" id="mb-nav-voz" aria-label="Ligar ou desligar a voz">${lerJson('motoboy_voz', true) ? '🔊' : '🔇'}</button>
      </div>` : ''}
      <p class="mb-distancia" id="mb-distancia">${textoDistanciaRota({ pinoColado: pinoColadoNaLoja(pedido), semPino: !pedido.destinoCoords })}</p>
      <div class="mb-atalhos">
        ${pedido.destinoCoords ? '<button type="button" class="mb-btn-mapa-cheio" id="btn-mapa-cheio">🗺️<span>Mapa cheio</span></button>' : ''}
        <a href="${wazeUrl}" target="_blank" rel="noopener" data-aviso-externo="Waze">🧭<span>Rota (Waze)</span></a>
        <button type="button" class="mb-atalho-chat" data-chat="${esc(pedido.id)}">💬<span>Chat</span><b class="mb-chat-badge hidden" data-chat-badge="${esc(pedido.id)}">0</b></button>
        ${pedido.destinoCoords ? '' : `<span class="mb-atalho-off" title="Telefone protegido">📞<span>${zapContato ? esc(mascararTelefone(zapContato)) : 'Sem telefone'}</span></span>`}
      </div>
      <button type="button" id="btn-avisar-chegada" class="mb-avisar-chegada">${pedido.avisoChegadaSolicitado ? '📣 Loja já avisada · avisar de novo' : '📣 Cheguei · avisar a loja e contar a espera'}</button>
      <p id="mb-espera" class="mb-espera hidden" role="timer" aria-live="off"></p>
      <div class="mb-msg-rapidas" aria-label="Mensagens prontas para o cliente">
        ${MSG_RAPIDAS.map(([ic, curto, texto]) => `<button type="button" data-msg-rapida="${esc(texto)}" title="${esc(texto)}"><span aria-hidden="true">${ic}</span>${esc(curto)}</button>`).join('')}
      </div>
      <a class="mb-maps" href="${mapsUrl}" target="_blank" rel="noopener" data-aviso-externo="Google Maps">ou abrir no Google Maps</a>
      <div id="btn-concluir-entrega" class="mb-deslizar" role="slider" aria-label="Deslize para confirmar a entrega" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0">
        <span class="mb-deslizar-texto">Deslize para confirmar entrega →</span>
        <span class="mb-deslizar-bola">✅</span>
      </div>
      <button id="btn-detalhes" class="btn-outline-sm mb-btn-detalhes" type="button">☰ Detalhes: mapa, itens, cliente não atende</button>
      <button id="btn-imprevisto" class="btn-outline-sm mb-btn-imprevisto" type="button">🆘 Imprevisto na rota (queda, pneu, alagamento, risco)</button>
      ${proximas.length ? '<button id="btn-pular-entrega" class="btn-outline-sm mb-detalhe" type="button" style="width:100%; margin-top:8px;">⏭️ Cliente não atende — ir para a próxima e voltar depois</button>' : ''}

      ${pedido.destinoCoords ? '<button id="btn-corrigir-pino" class="btn-outline-sm mb-detalhe" type="button" style="width:100%; margin-top:8px;">📍 Pino no lugar errado — marcar aqui onde estou</button>' : ''}
      <button id="btn-ocorrencia-entrega" class="btn-outline-sm mb-detalhe" style="width:100%; margin-top:8px; color:var(--danger); border-color:var(--danger);">
        ⚠️ Reportar Problema / Cliente Ausente
      </button>
    </div>
    ${proximas.length ? `
      <div class="card rota-proximas mb-detalhe">
        <strong>🗺 Próximas na rota (${proximas.length})</strong>
        <p class="gc-dica">Cada cliente vê só quantas entregas vêm antes da dele.</p>
        <p class="gc-dica">A ordem é a sugerida pelo app (mais perto primeiro). Conhece um caminho melhor? Use as setas.</p>
        ${proximas.map((p, i) => `
          <div class="rota-item">
            <div><strong>${i + 2}ª · #${esc(p.numeroPedido || p.id.slice(0, 4))}</strong><small>${esc(p.enderecoPartes && p.enderecoPartes.bairro ? p.enderecoPartes.bairro + ' · ' : '')}${esc(p.enderecoTexto)}</small>${p.tentativaAusente ? '<small class="mb-cobrar">⏭️ cliente não atendeu antes</small>' : ''}${horaPrevista(p.id) ? `<small>⏱️ previsão ${horaPrevista(p.id)}</small>` : ''}</div>
            <div class="rota-setas">
              <button class="btn-outline-sm" type="button" data-subir="${esc(p.id)}" aria-label="Entregar antes">⬆️</button>
              ${i < proximas.length - 1 ? `<button class="btn-outline-sm" type="button" data-descer="${esc(p.id)}" aria-label="Entregar depois">⬇️</button>` : ''}
            </div>
          </div>`).join('')}
      </div>` : ''}
  `;
  box.querySelectorAll('[data-chat]').forEach(b => { b.onclick = () => chats.get(b.dataset.chat)?.abrir(); });
  // 💬 Mensagem pronta de 1 toque (pelo chat do app: o motoboy não vê o telefone do cliente)
  box.querySelectorAll('[data-msg-rapida]').forEach(b => {
    b.onclick = async () => {
      const chat = chats.get(pedido.id);
      if (!chat) { showToast('Chat indisponível agora. Tente de novo em instantes.'); return; }
      b.disabled = true;
      const ok = await chat.enviarTexto(b.dataset.msgRapida);
      b.disabled = false;
      if (ok) { showToast('✅ Mensagem enviada ao cliente.', 2500); try { navigator.vibrate && navigator.vibrate(40); } catch (_) {} }
    };
  });
  box.querySelector('[data-reorganizar]')?.addEventListener('click', () => {
    mudarOrdem(otimizarOrdem(minhasEntregas, ultimaLeitura || ultimaPosicao || AppState.lojaDados.localizacao).map(p => p.id), motoboyUid);
    showToast('🧭 Rota reorganizada pelo melhor caminho.', 3000);
  });
  box.querySelector('[data-manter]')?.addEventListener('click', () => { novosNoFim = []; assinaturaTela = ''; renderizarEntregaAtiva(pedidoEmRotaAtual, motoboyUid); });
  const btnChegada = document.getElementById('btn-avisar-chegada');
  if (btnChegada) btnChegada.onclick = () => avisarChegadaViaLoja(pedido, btnChegada);
  document.getElementById('btn-imprevisto')?.addEventListener('click', abrirImprevisto);
  // 📍 Corrigir o pino: marca onde o motoboy está (achou a casa) e guarda pro próximo pedido
  document.getElementById('btn-corrigir-pino')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    if (!ultimaPosicao) { showToast('Sem GPS agora. Espere o sinal pegar e tente de novo.'); return; }
    if (!confirm('Marcar o endereço aqui onde você está?\n\nA correção fica guardada e o próximo pedido neste endereço já vem com o pino certo.')) return;
    btn.disabled = true; btn.textContent = '📍 Guardando a correção...';
    try {
      const u = auth.currentUser;
      const r = await fetch('/api/motoboy/pino', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, pedidoId: pedido.id, lat: ultimaPosicao.lat, lng: ultimaPosicao.lng }) });
      const dados = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(dados.erro || 'Não foi possível guardar agora.');
      btn.textContent = '✅ Pino corrigido e guardado pra próxima';
      showToast('✅ Pino corrigido! O próximo pedido neste endereço já vem certo.', 3500);
      try { navigator.vibrate && navigator.vibrate(60); } catch (_) {}
    } catch (err) {
      btn.disabled = false; btn.textContent = '📍 Pino no lugar errado — marcar aqui onde estou';
      showToast(err.message || 'Não foi possível guardar agora.', 4000);
    }
  });
  atualizarEspera();
  minhasEntregas.forEach(p => chats.get(p.id)?.atualizarBadges());
  const ids = minhasEntregas.map(p => p.id);
  const trocar = (i, j) => { const n = [...ids]; [n[i], n[j]] = [n[j], n[i]]; mudarOrdem(n, motoboyUid); };
  box.querySelectorAll('[data-subir]').forEach(b => { b.onclick = () => { const i = ids.indexOf(b.dataset.subir); if (i > 0) trocar(i, i - 1); }; });
  box.querySelectorAll('[data-descer]').forEach(b => { b.onclick = () => { const i = ids.indexOf(b.dataset.descer); if (i >= 0 && i < ids.length - 1) trocar(i, i + 1); }; });
  // Cliente não atende: registra a tentativa (com o GPS de agora) para o balcão ligar, e manda para o fim da fila
  const btnPular = document.getElementById('btn-pular-entrega');
  if (btnPular) btnPular.onclick = async () => {
    if (!confirm('O cliente não atendeu? O pedido vai para o fim da sua rota e a loja é avisada para ligar para ele.')) return;
    btnPular.disabled = true;
    try {
      const u = auth.currentUser;
      await fetch('/api/entrega/tentativa', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, pedidoId: pedido.id, coords: ultimaPosicao || null }) });
    } catch (_) {}
    mudarOrdem([...ids.filter(id => id !== pedido.id), pedido.id], motoboyUid);
    showToast('⏭️ Indo para a próxima. A loja vai ligar para o cliente.', 5000);
  };
  setTimeout(atualizarCerca, 150);

  setTimeout(async () => {
    const mapContainer = document.getElementById('mapa-motoboy');
    // O mapa pode girar com a moto (frente sempre para cima): carrega o complemento antes de criar o mapa
    const podeGirar = mapContainer ? await carregarGiroMapa() : false;
    if (mapContainer && document.getElementById('mapa-motoboy') === mapContainer && !mapaMotoboy) {
      const lojaPonto = coordsValidas(AppState.lojaDados && AppState.lojaDados.localizacao) ? AppState.lojaDados.localizacao : null;
      const inicio = ultimaPosicao || destinoCoords || lojaPonto;
      if (!inicio) { mapContainer.classList.add('hidden'); return; } // sem GPS, sem pino e sem loja no mapa: nada honesto para mostrar
      mapaMotoboy = criarMapaRastreamento('mapa-motoboy', inicio, 15, podeGirar ? { rotate: true, rotateControl: false, touchRotate: false, bearing: 0 } : {});
      ligarControleGiro(mapaMotoboy);
      ligarBotao3D(mapaMotoboy);
      if (mapaPadrao() === '3d') setTimeout(() => abrirMapa3D(), 400); // ajuste lembrado no aparelho (v299)
      aplicarModoNoturno();
      ligarCentralizar(mapaMotoboy);
      ligarVelocimetro(mapaMotoboy); // por último: fica embaixo, grande e visível (v291)
      if (destinoCoords) L.marker([destinoCoords.lat, destinoCoords.lng]).addTo(mapaMotoboy).bindPopup(pedido.pinoAproximado ? 'Destino do Cliente (aproximado)' : 'Destino do Cliente');
      marcadorMoto = criarMarcadorMoto(mapaMotoboy, inicio);
      mapaMotoboy.on('dragstart zoomstart', () => { mapaMexidoEm = Date.now(); });
      if (pedido.destinoCoords && ultimaPosicao) {
        linhaRotaMoto = criarLinhaRota(mapaMotoboy); // caminho pelas ruas até o cliente
        linhaRotaMoto.aoInstrucao(mostrarNavegacao);
        linhaRotaMoto.acompanhar(ultimaPosicao, pedido.destinoCoords, marcadorMoto, 300);
        // Cliente perto: enquadra os dois. Longe: começa na moto, no zoom de navegação (senão o mapa fica longe a rota toda)
        if (calcularDistanciaMetros(ultimaPosicao.lat, ultimaPosicao.lng, destinoCoords.lat, destinoCoords.lng) <= 700)
          mapaMotoboy.fitBounds(L.latLngBounds([[ultimaPosicao.lat, ultimaPosicao.lng], [destinoCoords.lat, destinoCoords.lng]]).pad(0.3));
        else mapaMotoboy.setView([ultimaPosicao.lat, ultimaPosicao.lng], 16);
      }
    }
  }, 100);

  document.getElementById('btn-detalhes').onclick = () => {
    const piloto = box.classList.toggle('mb-piloto');
    gravarJson('motoboy_detalhes', !piloto);
    document.getElementById('btn-detalhes').textContent = piloto ? '☰ Detalhes: mapa, itens, cliente não atende' : '🛵 Voltar ao Modo Piloto';
    if (!piloto && mapaMotoboy) setTimeout(() => mapaMotoboy && mapaMotoboy.invalidateSize(), 50);
  };
  if (!box.classList.contains('mb-piloto')) document.getElementById('btn-detalhes').textContent = '🛵 Voltar ao Modo Piloto';
  // Mapa em tela cheia: a seta e a rua ficam em cima, o endereço embaixo
  const alternarTelaCheia = (ligar) => {
    telaCheiaMapa = ligar;
    if (!ligar) { sairTelaEscura(''); fecharMapa3D(); }
    box.classList.toggle('mb-tela-cheia', ligar);
    document.body.classList.toggle('mb-mapa-aberto', ligar);
    try {
      if (ligar && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
      if (!ligar && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    } catch (_) {}
    mapaMexidoEm = 0;
    setTimeout(() => {
      if (!mapaMotoboy) return;
      mapaMotoboy.invalidateSize();
      const aqui = ultimaLeitura || ultimaPosicao;
      if (ligar && aqui) mapaMotoboy.setView([aqui.lat, aqui.lng], zoomNavegacao());
    }, 120);
  };
  document.getElementById('btn-pix-conferir')?.addEventListener('click', (e) => pedirConferenciaPix(pedido, e.currentTarget));
  document.getElementById('btn-pix-qr')?.addEventListener('click', () => abrirPixLoja({ valorCentavos: pedido.totalCentavos, txid: `PED${pedido.numeroPedido || ''}`, titulo: `Pix do pedido #${pedido.numeroPedido || ''}` }));
  document.getElementById('btn-mapa-cheio')?.addEventListener('click', () => alternarTelaCheia(true));
  document.getElementById('btn-sair-mapa-cheio')?.addEventListener('click', () => alternarTelaCheia(false));
  document.getElementById('mb-tela-escura')?.addEventListener('click', () => sairTelaEscura('Você tocou na tela. Mapa de volta.', true));
  if (telaCheiaMapa && pedido.destinoCoords) { document.body.classList.add('mb-mapa-aberto'); setTimeout(() => { if (mapaMotoboy) mapaMotoboy.invalidateSize(); }, 300); }
  ligarDeslizar(document.getElementById('btn-concluir-entrega'), () => tentarFinalizarEntrega(pedido, 'concluido'));
  ligarBotaoVoz();
  ultimaFala = { id: '', marcos: new Set() };
  document.getElementById('btn-ocorrencia-entrega').onclick = () => tentarFinalizarEntrega(pedido, 'ocorrencia');
}

// 💠 Pix na porta: o motoboy pede, o balcão apita e responde "Caiu" / "Não caiu"; a resposta aparece aqui na hora
const msT = (t) => (t && t.toMillis ? t.toMillis() : 0);
function estadoPix(p) {
  if (p.formaPagamento !== 'pix' || pago(p)) return '';
  const pedido = msT(p.pixConferirEm), resposta = msT(p.pixConferidoEm);
  if (resposta && resposta >= pedido) return p.pixConferido === 'caiu' ? 'caiu' : 'nao';
  if (p.pixConferirEm) return 'esperando';
  return '';
}
function htmlConferenciaPix(p) {
  const e = estadoPix(p);
  if (e === 'caiu') return `<div class="mb-pix-resp ok">✅ A loja confirmou: <strong>o Pix caiu</strong>. Pode entregar.</div>`;
  const nao = e === 'nao' ? `<div class="mb-pix-resp nao">❌ A loja diz que o Pix <strong>NÃO caiu</strong>. Não entregue ainda: peça ao cliente para conferir o pagamento.</div>` : '';
  if (e === 'esperando') return `<div class="mb-pix-resp esperando">⏳ Esperando a loja conferir o Pix de ${formatarCentavos(p.totalCentavos)}... <small>O celular apita quando responderem.</small></div>`;
  return `${nao}<button type="button" class="btn-primary mb-pix-conferir" id="btn-pix-conferir">🔔 ${e === 'nao' ? 'Pedir para conferir de novo' : 'Cliente pagou: pedir à loja para conferir o Pix'}</button>`;
}
const pixRespostasVistas = new Map();
function avisarRespostaPix(lista) {
  for (const p of lista) {
    const e = estadoPix(p);
    const antes = pixRespostasVistas.get(p.id);
    pixRespostasVistas.set(p.id, e);
    if (antes === 'esperando' && (e === 'caiu' || e === 'nao')) {
      bipe(e === 'caiu' ? 2 : 3);
      showToast(e === 'caiu' ? `✅ Pix do pedido #${p.numeroPedido || ''} confirmado pela loja. Pode entregar.` : `❌ A loja diz que o Pix do pedido #${p.numeroPedido || ''} não caiu.`, 7000);
    }
  }
}
async function pedirConferenciaPix(pedido, btn) {
  if (!navigator.onLine) { showToast('📵 Sem internet: ligue para a loja para conferir o Pix.', 6000); return; }
  btn.disabled = true; btn.textContent = '⏳ Avisando a loja...';
  try {
    await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', pedido.id), { pixConferirEm: serverTimestamp() });
    pixRespostasVistas.set(pedido.id, 'esperando');
    showToast('🔔 A loja foi avisada. Aguarde a resposta aqui.', 5000);
  } catch (err) {
    console.error(err);
    btn.disabled = false; btn.textContent = '🔔 Cliente pagou: pedir à loja para conferir o Pix';
    showToast('Não foi possível avisar a loja. Tente de novo ou ligue.', 5000);
  }
}

// 📣 Cheguei no cliente: a loja avisa (o entregador não vê o telefone). O servidor grava e manda o aviso;
// sem resposta do servidor, grava direto no pedido (a regra do Firestore permite só esses 2 campos).
let ultimoAvisoChegada = 0;
async function avisarChegadaViaLoja(pedido, btn) {
  if (Date.now() - ultimoAvisoChegada < 45000) { showToast('A loja já foi avisada agora há pouco. Aguarde um instante.'); return; }
  btn.disabled = true;
  const texto = btn.textContent;
  btn.textContent = 'Avisando a loja...';
  let ok = false;
  try {
    const u = auth.currentUser;
    const r = await fetch('/api/notificar-chegada', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` },
      body: JSON.stringify({ lojaId: AppState.lojaId, pedidoId: pedido.id, coords: ultimaPosicao || null })
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) ok = true; else if (r.status < 500) { showToast(d.erro || 'Não foi possível avisar.'); btn.disabled = false; btn.textContent = texto; return; }
  } catch (_) {}
  if (!ok) {
    try { await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', pedido.id), { avisoChegadaSolicitado: true, avisoChegadaEm: serverTimestamp() }); ok = true; } catch (err) { console.error(err); }
  }
  if (ok) {
    ultimoAvisoChegada = Date.now();
    marcarChegada(pedido.id);
    pedido.avisoChegadaSolicitado = true;
    showToast('✅ A loja foi avisada e vai chamar o cliente. Use o 💬 Chat enquanto espera.', 6000);
    btn.textContent = '📣 Loja já avisada · avisar de novo';
    setTimeout(() => { btn.disabled = false; }, 45000);
  } else {
    showToast('Sem internet agora. Tente de novo em instantes.');
    btn.disabled = false; btn.textContent = texto;
  }
}

// Círculo azul claro em volta da moto: mostra o tamanho do erro do GPS naquele momento (como no Google Maps)
function desenharPrecisao(c) {
  if (!mapaMotoboy || typeof L === 'undefined') return;
  try {
    if (!circuloPrecisao || !mapaMotoboy.hasLayer(circuloPrecisao)) circuloPrecisao = L.circle([c.lat, c.lng], { radius: c.accuracy || 10, color: '#2563eb', weight: 1, fillColor: '#3b82f6', fillOpacity: 0.12, interactive: false }).addTo(mapaMotoboy);
    else { circuloPrecisao.setLatLng([c.lat, c.lng]); circuloPrecisao.setRadius(c.accuracy || 10); }
  } catch (_) {}
}

// ===================== Mapa que gira com a moto (frente sempre para cima) =====================
let rumoAtual = null;   // para onde a moto está indo (graus, 0 = norte)
let rumoDe = null;      // última posição usada para medir o rumo
const girarLigado = () => lerJson('motoboy_girar', true);
let rumoNaTela = 0, rumoAnim = null;
function aplicarRumo() {
  const el = document.getElementById('mapa-motoboy');
  if (!mapaMotoboy || typeof mapaMotoboy.setBearing !== 'function') return;
  const girando = girarLigado() && rumoAtual !== null;
  if (el) el.classList.toggle('mb-girando', girando);
  const alvo = girando ? rumoAtual : 0;
  if (rumoAnim) cancelAnimationFrame(rumoAnim);
  const passo = () => {
    const dif = ((alvo - rumoNaTela + 540) % 360) - 180;
    if (Math.abs(dif) < 1) { rumoNaTela = alvo; mapaMotoboy.setBearing(-rumoNaTela); return; }
    rumoNaTela = (rumoNaTela + dif * 0.18 + 360) % 360;
    mapaMotoboy.setBearing(-rumoNaTela);
    rumoAnim = requestAnimationFrame(passo);
  };
  passo();
}
function atualizarRumo(c, rumoGps, velocidade) {
  if (!girarLigado()) return;
  let rumo = null;
  if (Number.isFinite(rumoGps) && velocidade > 1.5) rumo = rumoGps; // o próprio GPS diz a direção (andando)
  else if (rumoDe && calcularDistanciaMetros(rumoDe.lat, rumoDe.lng, c.lat, c.lng) >= 12) rumo = calcularAnguloDirecao(rumoDe.lat, rumoDe.lng, c.lat, c.lng);
  if (!rumoDe || rumo !== null) rumoDe = { lat: c.lat, lng: c.lng };
  if (rumo === null) return; // parado: o mapa fica como está (não fica rodando no semáforo)
  const diferenca = rumoAtual === null ? 999 : Math.abs(((rumo - rumoAtual + 540) % 360) - 180);
  if (diferenca < 10) return;
  rumoAtual = rumo;
  aplicarRumo();
}
// Botão 🧭 no canto do mapa: liga/desliga o giro (desligado = norte sempre para cima)
function ligarControleGiro(mapa) {
  if (typeof mapa.setBearing !== 'function') return;
  const Ctrl = L.Control.extend({
    options: { position: 'topright' },
    onAdd() {
      const b = L.DomUtil.create('button', 'mb-btn-giro');
      b.type = 'button';
      const desenhar = () => { b.textContent = girarLigado() ? '🧭 Girando' : '⬆ Norte'; b.title = girarLigado() ? 'O mapa gira com a moto. Toque para deixar o norte sempre para cima.' : 'Norte sempre para cima. Toque para o mapa girar com a moto.'; };
      desenhar();
      L.DomEvent.disableClickPropagation(b);
      b.onclick = () => { gravarJson('motoboy_girar', !girarLigado()); desenhar(); aplicarRumo(); showToast(girarLigado() ? '🧭 O mapa gira com a moto: a frente fica sempre para cima.' : '⬆ Mapa parado com o norte para cima.'); };
      return b;
    }
  });
  new Ctrl().addTo(mapa);
  setTimeout(aplicarRumo, 50); // mapa novo (próxima parada) já nasce virado para onde a moto vai
}

// 🌙 Modo noturno automático: das 18h às 6h o desenho do mapa escurece (só os tiles;
// rota, seta e botões continuam nas cores normais), para não ofuscar à noite.
function aplicarModoNoturno() {
  const el = document.getElementById('mapa-motoboy');
  if (!el) return;
  const h = new Date().getHours();
  el.classList.toggle('mb-noturno', h >= 18 || h < 6);
}
// 🏁 Chegada automática: a ~30 m do cliente, sai do mapa cheio e já mostra o deslize de confirmar
let chegadaAbertaPara = null;
function chegadaAutomatica(pedidoId) {
  if (!pedidoId || chegadaAbertaPara === pedidoId) return;
  chegadaAbertaPara = pedidoId;
  sairTelaEscura('');
  if (telaCheiaMapa) document.getElementById('btn-sair-mapa-cheio')?.click();
  setTimeout(() => {
    const btn = document.getElementById('btn-concluir-entrega');
    if (btn) { btn.scrollIntoView({ behavior: 'smooth', block: 'center' }); btn.classList.add('mb-chegada-pulsa'); setTimeout(() => btn.classList.remove('mb-chegada-pulsa'), 6000); }
  }, 350);
}

// Câmera estilo Google Maps: a moto fica na parte de baixo e o centro do mapa vai adiantado
// na direção do rumo, para enxergar mais rua à frente.
function centroAdiantado(coords, zoom) {
  if (rumoAtual === null) return [coords.lat, coords.lng];
  const metros = 90 * Math.pow(2, 17 - zoom);
  const rad = rumoAtual * Math.PI / 180;
  return [coords.lat + (metros * Math.cos(rad)) / 111320,
          coords.lng + (metros * Math.sin(rad)) / (111320 * Math.cos(coords.lat * Math.PI / 180))];
}
// Velocímetro no canto direito (coords.speed do GPS; sem ele, distância ÷ tempo), suavizado
let velSuave = 0, velUltima = null, elVelocimetro = null;
function ligarVelocimetro(mapa) {
  const Ctrl = L.Control.extend({ options: { position: 'bottomright' }, onAdd() {
    const d = L.DomUtil.create('div', 'mb-velocimetro');
    d.innerHTML = '<strong>0</strong><small>km/h</small>';
    elVelocimetro = d.querySelector('strong');
    return d;
  }});
  new Ctrl().addTo(mapa);
}
function atualizarVelocimetro(coords, speedGps) {
  let kmh = null;
  if (Number.isFinite(speedGps) && speedGps >= 0) kmh = speedGps * 3.6;
  else if (velUltima) {
    const dt = (Date.now() - velUltima.em) / 1000;
    if (dt >= 1) kmh = (calcularDistanciaMetros(velUltima.lat, velUltima.lng, coords.lat, coords.lng) / dt) * 3.6;
  }
  velUltima = { ...coords, em: Date.now() };
  if (kmh === null || !Number.isFinite(kmh)) return;
  velSuave = velSuave * 0.6 + Math.min(kmh, 160) * 0.4;
  const textoVel = String(velSuave < 3 ? 0 : Math.round(velSuave));
  if (elVelocimetro) elVelocimetro.textContent = textoVel;
  if (elVelocimetro3D) elVelocimetro3D.textContent = textoVel;
}
// Botão redondo de centralizar (volta a câmera para a moto na hora)
function ligarCentralizar(mapa) {
  const Ctrl = L.Control.extend({ options: { position: 'bottomright' }, onAdd() {
    const b = L.DomUtil.create('button', 'mb-btn-centralizar');
    b.type = 'button'; b.textContent = '◎'; b.title = 'Centralizar na moto';
    L.DomEvent.disableClickPropagation(b);
    b.onclick = () => {
      mapaMexidoEm = 0;
      const aqui = ultimaLeitura || ultimaPosicao;
      if (aqui) mapa.setView(centroAdiantado(aqui, zoomNavegacao()), zoomNavegacao(), { animate: true });
    };
    return b;
  }});
  new Ctrl().addTo(mapa);
}

// ===================== Mapa 3D (v291, corrigido na v292): opção inclinada estilo navegação =====================
// O padrão continua o 2D (Leaflet). O 3D é só uma camada de visualização por cima:
// GPS, rota, voz, tela escura e chegada continuam os mesmos por baixo.
// MapLibre GL JS + estilo gratuito OpenFreeMap, carregados só quando o motoboy toca em 3D.
// v292: na rua, o 3D abriu em tela azul/branca (estilo/tiles não renderizaram e o erro era
// engolido). Agora há espera do CSS, resize, timeout com estilo reserva e popup se não abrir —
// nunca tela azul muda.
let mapa3D = null, marcador3D = null, pino3D = null, elVelocimetro3D = null, maplibreCarregando = null;
let mapa3DCarregou = false, mapa3DTentouReserva = false, mapa3DTimerAbertura = null, mapa3DTimerTexto = null;
const ESTILO_3D_PRINCIPAL = 'https://tiles.openfreemap.org/styles/liberty';
const ESTILO_3D_RESERVA = 'https://tiles.openfreemap.org/styles/positron';
function temWebGL() {
  try {
    const c = document.createElement('canvas');
    return Boolean(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl')));
  } catch (_) { return false; }
}
function carregarMapLibre() {
  if (window.maplibregl) return Promise.resolve(true);
  if (!maplibreCarregando) maplibreCarregando = new Promise((resolve) => {
    let cssPronto = false, jsPronto = false, terminou = false;
    const talvez = () => { if (!terminou && cssPronto && jsPronto) { terminou = true; resolve(Boolean(window.maplibregl)); } };
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.css';
    css.onload = () => { cssPronto = true; talvez(); }; // espera o CSS: sem ele o canvas pode nascer 0x0
    css.onerror = () => { cssPronto = true; talvez(); }; // CSS falhou: dimensões explícitas no nosso CSS seguram
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.js';
    s.onload = () => { jsPronto = true; talvez(); };
    s.onerror = () => { maplibreCarregando = null; if (!terminou) { terminou = true; resolve(false); } };
    document.head.appendChild(s);
    setTimeout(() => { if (!terminou) { terminou = true; resolve(Boolean(window.maplibregl)); } }, 8000); // sem internet: avisa e segue no 2D
  });
  return maplibreCarregando;
}
function popupMapa3DFalhou() {
  const ov = document.createElement('div'); ov.className = 'gc-overlay mb-popup-3d';
  ov.innerHTML = `<div class="card gc-form" role="alertdialog" aria-label="Mapa 3D indisponível agora">
    <h3>🗺️ O mapa 3D não abriu agora</h3>
    <p>O mapa 3D precisa de internet para carregar o desenho das ruas, e agora não foi possível.</p>
    <p><strong>O que fazer:</strong> continue no mapa 2D, que segue funcionando com a rota e a voz. Quando o sinal voltar, toque em <strong>3D</strong> de novo.</p>
    <button type="button" class="btn-primary" data-entendi>Entendi</button>
  </div>`;
  document.body.appendChild(ov);
  const fechar = () => ov.remove();
  ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
  ov.querySelector('[data-entendi]').addEventListener('click', fechar);
}
function pontosRota3D(aqui, destino) {
  const caminho = linhaRotaMoto && linhaRotaMoto.caminho && linhaRotaMoto.caminho();
  if (caminho && caminho.length > 1) return caminho.map(p => [p.lng, p.lat]);
  return destino ? [[aqui.lng, aqui.lat], [destino.lng, destino.lat]] : [[aqui.lng, aqui.lat]];
}
function falharMapa3D() { fecharMapa3D(); popupMapa3DFalhou(); }
// Se o 'load' não vier em ~12s (estilo/tiles travados), tenta UMA vez o estilo reserva;
// se nem ele carregar, fecha e avisa com popup, voltando ao 2D.
function armarTimeoutMapa3D(ov, aqui, destino) {
  clearTimeout(mapa3DTimerAbertura);
  mapa3DTimerAbertura = setTimeout(() => {
    if (!mapa3D || mapa3DCarregou || !document.getElementById('mb-mapa-3d')) return;
    if (!mapa3DTentouReserva) {
      mapa3DTentouReserva = true;
      try { mapa3D.setStyle(ESTILO_3D_RESERVA); mapa3D.resize(); } catch (_) { falharMapa3D(); return; }
      armarTimeoutMapa3D(ov, aqui, destino);
    } else falharMapa3D();
  }, 12000);
}
async function abrirMapa3D() {
  if (mapa3D || document.getElementById('mb-mapa-3d')) return;
  const aqui = ultimaLeitura || ultimaPosicao;
  const destino = pedidoEmRotaAtual && pedidoEmRotaAtual.destinoCoords;
  if (!aqui) { showToast('Sem GPS agora. Espere o sinal pegar e toque em 3D de novo.', 4000); return; }
  if (!temWebGL()) { popupMapa3DFalhou(); return; } // aparelho sem WebGL: avisa e fica no 2D
  mapa3DCarregou = false; mapa3DTentouReserva = false;
  const ov = document.createElement('div');
  ov.id = 'mb-mapa-3d'; ov.className = 'mb-mapa-3d';
  ov.innerHTML = `<div id="mb-mapa-3d-canvas" class="mb-mapa-3d-canvas"></div>
    <button type="button" class="mb-btn-3d mb-btn-voltar-2d" id="mb-btn-voltar-2d" aria-label="Voltar ao mapa 2D">2D</button>
    <div class="mb-velocimetro mb-velocimetro-3d"><strong>${velSuave < 3 ? 0 : Math.round(velSuave)}</strong><small>km/h</small></div>
    <div class="mb-3d-carregando">Abrindo o mapa 3D...</div>`;
  document.body.appendChild(ov);
  elVelocimetro3D = ov.querySelector('.mb-velocimetro-3d strong');
  ov.querySelector('#mb-btn-voltar-2d').addEventListener('click', fecharMapa3D);
  // "Carregando" fica até o primeiro render; se demorar, o texto orienta e o 2D segue clicável
  clearTimeout(mapa3DTimerTexto);
  mapa3DTimerTexto = setTimeout(() => {
    const c = ov.querySelector('.mb-3d-carregando');
    if (c && !mapa3DCarregou) c.textContent = 'Carregando as ruas... se demorar, volte ao 2D';
  }, 4000);
  const ok = await carregarMapLibre();
  if (!ok || !document.getElementById('mb-mapa-3d')) { fecharMapa3D(); if (!ok) popupMapa3DFalhou(); return; }
  try {
    mapa3D = new window.maplibregl.Map({
      container: 'mb-mapa-3d-canvas',
      style: ESTILO_3D_PRINCIPAL,
      center: [aqui.lng, aqui.lat], zoom: 17, pitch: 55, bearing: rumoAtual || 0,
      attributionControl: { compact: true }
    });
    mapa3D.resize(); // garante o tamanho real do canvas mesmo se o CSS chegou depois
    requestAnimationFrame(() => { try { mapa3D && mapa3D.resize(); } catch (_) {} });
  } catch (_) { falharMapa3D(); return; }
  armarTimeoutMapa3D(ov, aqui, destino);
  mapa3D.on('error', () => {
    // Erro antes do load (estilo/tiles): entra no caminho reserva/popup.
    // Depois do load, tile isolado falhando não fecha o mapa.
    if (mapa3DCarregou) return;
    if (!mapa3DTentouReserva) {
      mapa3DTentouReserva = true;
      try { mapa3D.setStyle(ESTILO_3D_RESERVA); mapa3D.resize(); armarTimeoutMapa3D(ov, aqui, destino); }
      catch (_) { falharMapa3D(); }
    }
    // já tentou a reserva: o timeout decide (pode ser só um tile, o load ainda pode vir)
  });
  mapa3D.on('load', () => {
    if (!mapa3D) return;
    mapa3DCarregou = true;
    clearTimeout(mapa3DTimerAbertura); clearTimeout(mapa3DTimerTexto);
    try { mapa3D.resize(); } catch (_) {}
    const carregando = ov.querySelector('.mb-3d-carregando'); if (carregando) carregando.remove();
    if (!mapa3D.getSource('rota-3d')) {
      mapa3D.addSource('rota-3d', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'LineString', coordinates: pontosRota3D(aqui, destino) } } });
      mapa3D.addLayer({ id: 'rota-3d-contorno', type: 'line', source: 'rota-3d', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 13, 'line-opacity': 0.9 } });
      mapa3D.addLayer({ id: 'rota-3d-linha', type: 'line', source: 'rota-3d', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2563eb', 'line-width': 8 } });
    }
    if (!marcador3D) {
      const seta = document.createElement('div'); seta.className = 'mb3d-seta'; seta.textContent = '▲';
      marcador3D = new window.maplibregl.Marker({ element: seta, rotationAlignment: 'map' }).setLngLat([aqui.lng, aqui.lat]).addTo(mapa3D);
    }
    if (destino && !pino3D) {
      const pino = document.createElement('div'); pino.className = 'mb3d-pino'; pino.textContent = '📍';
      pino3D = new window.maplibregl.Marker({ element: pino, anchor: 'bottom' }).setLngLat([destino.lng, destino.lat]).addTo(mapa3D);
    }
    atualizarMapa3D(ultimaLeitura || ultimaPosicao || aqui);
  });
}
function atualizarMapa3D(coords) {
  if (!mapa3D || !coords) return;
  try {
    if (marcador3D) marcador3D.setLngLat([coords.lng, coords.lat]);
    const destino = pedidoEmRotaAtual && pedidoEmRotaAtual.destinoCoords;
    if (pino3D && destino) pino3D.setLngLat([destino.lng, destino.lat]);
    const fonte = mapa3D.getSource && mapa3D.getSource('rota-3d');
    if (fonte) fonte.setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: pontosRota3D(coords, destino) } });
    if (!telaEscura) mapa3D.easeTo({ center: [coords.lng, coords.lat], bearing: rumoAtual === null ? mapa3D.getBearing() : rumoAtual, pitch: 55, zoom: 17, padding: { top: 0, bottom: 190, left: 0, right: 0 }, duration: 900 });
  } catch (_) {}
}
function fecharMapa3D() {
  clearTimeout(mapa3DTimerAbertura); clearTimeout(mapa3DTimerTexto);
  mapa3DCarregou = false;
  if (mapa3D) { try { mapa3D.remove(); } catch (_) {} mapa3D = null; }
  marcador3D = null; pino3D = null; elVelocimetro3D = null;
  document.getElementById('mb-mapa-3d')?.remove();
}
// Botão grande 3D no canto do mapa 2D (para luva); no 3D, o botão 2D volta
function ligarBotao3D(mapa) {
  const Ctrl = L.Control.extend({ options: { position: 'topright' }, onAdd() {
    const b = L.DomUtil.create('button', 'mb-btn-3d');
    b.type = 'button'; b.textContent = '3D'; b.title = 'Abrir o mapa inclinado em 3D';
    b.setAttribute('aria-label', 'Abrir o mapa em 3D');
    L.DomEvent.disableClickPropagation(b);
    b.onclick = () => abrirMapa3D();
    return b;
  }});
  new Ctrl().addTo(mapa);
}

// ===================== Navegação curva a curva (estilo GPS de carro) =====================
let mapaMexidoEm = 0;
let navMetros = Infinity, navFalta = Infinity; // distância até a próxima manobra e até o cliente (para o zoom)
// Zoom de navegação: perto da curva/cliente aproxima (17), trecho longo afasta (15) sem perder a rua.
// Antes o mapa abria enquadrando moto+cliente: destino longe = mapa longe o caminho inteiro.
const zoomNavegacao = () => (navMetros <= 250 || navFalta <= 400 ? 17 : navMetros <= 800 ? 16 : 15);
let ultimoRecalculoFalado = 0;
let telaCheiaMapa = false;   // mapa grande (fica ligado entre uma parada e outra)
let ultimaFala = { id: '', marcos: new Set() };
const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : m >= 100 ? `${Math.round(m / 50) * 50} m` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
function falar(texto) {
  if (!lerJson('motoboy_voz', true) || !('speechSynthesis' in window)) return;
  try {
    const f = new SpeechSynthesisUtterance(texto);
    f.lang = 'pt-BR'; f.rate = 1.05;
    const voz = speechSynthesis.getVoices().find(v => /^pt(-|_)BR/i.test(v.lang));
    if (voz) f.voice = voz;
    speechSynthesis.cancel(); speechSynthesis.speak(f);
  } catch (_) {}
}
// "· uns 7 min (chega 20:45)" para a faixa de navegação; vazio sem previsão
function textoMinutos(id) {
  const f = faltaSegDe(id);
  if (f === null) return '';
  return ` · uns ${faixaPrevisao(f).min} min (${horaPrevista(id)})`;
}

// 🔋 Tela escura em rota longa: cobre o mapa de preto (economia maior em OLED), mantém GPS+voz.
// Entra: cliente a >4 km em linha reta E próxima manobra a >1,5 km, só no mapa cheio.
// Sai sozinha: manobra a 300 m, cliente a 500 m, desvio >40 m, rota recalculada, parada longa ou toque.
let telaEscura = false, escuraPausaAte = 0, escuraParadoDesde = 0, desvioLeituras = 0;
function entrarTelaEscura() {
  const el = document.getElementById('mb-tela-escura');
  if (!el || telaEscura) return;
  telaEscura = true; escuraParadoDesde = 0;
  el.classList.remove('hidden');
  falar('Tela escurecida para economizar bateria. Aviso quando precisar virar.');
}
function sairTelaEscura(motivo, manual = false) {
  const el = document.getElementById('mb-tela-escura');
  if (!telaEscura) return;
  telaEscura = false;
  escuraPausaAte = Date.now() + (manual ? 120000 : 30000);
  if (el) el.classList.add('hidden');
  try { navigator.vibrate && navigator.vibrate(120); } catch (_) {}
  if (motivo) falar(motivo);
  if (mapaMotoboy) setTimeout(() => mapaMotoboy && mapaMotoboy.invalidateSize(), 60);
}
function avaliarTelaEscura({ metros, faltaTotal, ateDestino, desvio = 0, recalculou, frase, seta }) {
  desvioLeituras = desvio > 40 ? desvioLeituras + 1 : 0; // trava: 2 leituras seguidas fora
  const el = document.getElementById('mb-tela-escura');
  if (!el) { telaEscura = false; return; }
  if (telaEscura) {
    el.querySelector('.mb-escura-seta').textContent = seta;
    el.querySelector('.mb-escura-dist').textContent = `Faltam ${fmtDist(faltaTotal)}`;
    el.querySelector('.mb-escura-texto').textContent = `Em ${fmtDist(metros)}: ${frase}`;
    if (velSuave < 5 && metros > 500) { if (!escuraParadoDesde) escuraParadoDesde = Date.now(); }
    else escuraParadoDesde = 0;
    if (desvioLeituras >= 2) sairTelaEscura('Você saiu do caminho. Recalculando a rota.');
    else if (recalculou) sairTelaEscura('Rota recalculada. Mapa de volta.');
    else if (ateDestino <= 500) sairTelaEscura('Você está chegando ao cliente. Mapa de volta.');
    else if (metros <= 300) sairTelaEscura(`Em ${fmtDist(metros).replace(' m', ' metros')}, ${frase.charAt(0).toLowerCase() + frase.slice(1)}.`);
    else if (escuraParadoDesde && Date.now() - escuraParadoDesde > 60000) sairTelaEscura('Atenção à frente. Você está parado há um tempo.');
    return;
  }
  if (telaCheiaMapa && ateDestino > 4000 && metros > 1500 && Date.now() > escuraPausaAte) entrarTelaEscura();
}

function mostrarNavegacao({ passo, metros, depois, faltaTotal, foraDaRota, ateDestino = Infinity, precisao = 0, recalculou = false, semRota = false, desvio = 0 }) {
  navMetros = metros; navFalta = faltaTotal;
  atualizarCerca(); // v302: o cartão da rota acompanha o mesmo número do mapa cheio, na hora
  aplicarModoNoturno();
  const eta = document.getElementById('mb-cheio-eta');
  if (eta) eta.textContent = `Faltam ${fmtDist(faltaTotal)}${textoMinutos((pedidoEmRotaAtual || {}).id)} · `;
  const box = document.getElementById('mb-navegacao');
  if (!box) return;
  const p = pedidoEmRotaAtual || {};
  const ep = p.enderecoPartes || {};
  const porta = esc([ep.rua, ep.numero].filter(Boolean).join(', ') || p.enderecoTexto || '');
  const referencia = ep.compl ? ` · 🏠 ${esc(ep.compl)}` : '';
  // 1) Já está no cliente (pela distância real até o pino, não pelo caminho de moto)
  const gpsFraco = precisao > 50; // leitura pulada não declara chegada
  const raioChegada = Math.max(45, Math.min(50, precisao));
  if (!gpsFraco && pinoConfiavel(p) && !aindaNaLoja(p) && ateDestino <= raioChegada) {
    box.classList.remove('mb-nav-esperando', 'mb-nav-perto');
    box.classList.add('mb-nav-chegou');
    box.innerHTML = `
      <div class="mb-nav-seta">🏁</div>
      <div class="mb-nav-texto">
        <span class="mb-nav-dist">Você chegou</span>
        <strong>${porta}</strong>
        <small>O cliente está a uns ${fmtDist(ateDestino)} daqui${referencia}. Procure o portão e confirme a entrega.</small>
      </div>
      <button type="button" class="mb-nav-voz" id="mb-nav-voz" aria-label="Ligar ou desligar a voz">${lerJson('motoboy_voz', true) ? '🔊' : '🔇'}</button>`;
    ligarBotaoVoz();
    const id = `chegou-${p.id || ''}`;
    if (ultimaFala.id !== id) { ultimaFala = { id, marcos: new Set(['agora']) }; falar('Você chegou ao cliente.'); try { navigator.vibrate && navigator.vibrate([80, 60, 80]); } catch (_) {} }
    if (ateDestino <= 35 && pinoConfiavel(p)) chegadaAutomatica(p.id);
    return;
  }
  box.classList.remove('mb-nav-chegou');
  const m = textoManobra(passo);
  const chegando = passo.tipo === 'arrive';
  const frase = `${m.texto}${m.rua && m.texto.endsWith('pela') ? ' ' + m.rua : m.rua ? ` na ${m.rua}` : ''}`;
  const d = depois ? textoManobra(depois) : null;
  // 2) Pertinho em linha reta, mas o caminho de moto dá uma volta grande (mão única / pino do outro lado da quadra)
  const voltaGrande = ateDestino <= 160 && faltaTotal > ateDestino * 2 + 80;
  box.classList.remove('mb-nav-esperando');
  box.classList.toggle('mb-nav-perto', metros <= 60);
  box.innerHTML = `
    <div class="mb-nav-seta">${m.seta}</div>
    <div class="mb-nav-texto">
      <span class="mb-nav-dist">${chegando ? (metros <= 30 ? 'Chegou' : 'Em ' + fmtDist(metros)) : 'Em ' + fmtDist(metros)}</span>
      <strong>${esc(chegando ? 'Destino: casa do cliente' : frase)}</strong>
      <small>${semRota ? '⏳ Buscando o caminho pelas ruas... a linha tracejada é só a direção do cliente.'
        : voltaGrande ? `📍 O cliente fica a só ${fmtDist(ateDestino)} daqui (em linha reta). Se der, pare e vá a pé até ${porta}.`
        : foraDaRota ? '🔄 Fora do caminho: recalculando...'
        : d && !chegando ? `Depois: ${esc(d.seta)} ${esc(d.texto)}${d.rua ? ' ' + esc(d.rua) : ''}` : `Faltam ${fmtDist(faltaTotal)} até o cliente${textoMinutos(p.id)}`}</small>
    </div>
    <button type="button" class="mb-nav-voz" id="mb-nav-voz" aria-label="Ligar ou desligar a voz">${lerJson('motoboy_voz', true) ? '🔊' : '🔇'}</button>`;
  ligarBotaoVoz();
  avaliarTelaEscura({ metros, faltaTotal, ateDestino, desvio, recalculou, frase, seta: m.seta });
  const falaDaManobra = () => (chegando ? 'Siga até o cliente.' : metros <= 30 ? `${frase}.` : `Em ${fmtDist(metros).replace(' m', ' metros').replace(' km', ' quilômetros')}, ${frase.charAt(0).toLowerCase() + frase.slice(1)}.`);
  // Errou a rua: avisa "Recalculando a rota" já com a nova instrução (no máximo 1 vez a cada 20 s)
  if (recalculou && Date.now() - ultimoRecalculoFalado > 20000) {
    ultimoRecalculoFalado = Date.now();
    const idNovo = `${passo.lat},${passo.lng},${passo.tipo}`;
    ultimaFala = { id: idNovo, marcos: new Set(metros <= 30 ? ['agora', 'perto', 'longe'] : metros <= 150 ? ['perto', 'longe'] : ['longe']) };
    falar(`Recalculando a rota. ${falaDaManobra()}`);
    return;
  }
  // Voz: avisa ao aparecer a manobra, a ~150 m e na hora de virar (uma vez cada)
  const id = `${passo.lat},${passo.lng},${passo.tipo}`;
  if (ultimaFala.id !== id) ultimaFala = { id, marcos: new Set() };
  const marco = chegando ? (metros <= 30 ? 'agora' : null) : metros <= 30 ? 'agora' : metros <= 150 ? 'perto' : metros <= 600 ? 'longe' : null;
  if (marco && !ultimaFala.marcos.has(marco)) {
    ultimaFala.marcos.add(marco);
    if (marco === 'perto') ultimaFala.marcos.add('longe');
    if (marco === 'agora') { ultimaFala.marcos.add('perto'); ultimaFala.marcos.add('longe'); }
    falar(chegando ? 'Você chegou ao cliente.' : marco === 'agora' ? `${frase}.` : `Em ${fmtDist(metros).replace(' m', ' metros').replace(' km', ' quilômetros')}, ${frase.charAt(0).toLowerCase() + frase.slice(1)}.`);
  }
}
function ligarBotaoVoz() {
  const b = document.getElementById('mb-nav-voz');
  if (!b) return;
  b.onclick = () => {
    const ligada = !lerJson('motoboy_voz', true);
    gravarJson('motoboy_voz', ligada);
    b.textContent = ligada ? '🔊' : '🔇';
    if (ligada) falar('Voz ligada.'); else try { speechSynthesis.cancel(); } catch (_) {}
  };
}

// ===================== Antes de sair: plano da rota com todas as entregas no mapa =====================
let mapaPlano = null;
function renderizarPlanoRota(box, motoboyUid) {
  box.classList.remove('hidden', 'mb-piloto');
  if (mapaPlano) { try { mapaPlano.remove(); } catch (_) {} mapaPlano = null; }
  mapaMotoboy = null; marcadorMoto = null; linhaRotaMoto = null;
  const loja = AppState.lojaDados.localizacao;
  const inicio = ultimaLeitura || ultimaPosicao || loja || null;
  const lista = minhasEntregas;
  const km = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(m)} m`);
  const min = (sg) => `${Math.max(1, Math.round(sg / 60))} min`;
  const cobrar = (p) => pago(p) ? `<span class="mb-pago">✅ Já pago${p.plataforma && p.plataforma.nome ? ` no ${esc(p.plataforma.nome)}: não cobrar` : ''}</span>`
    : p.formaPagamento === 'pix' ? '<span class="mb-cobrar">Pix: confirme com a loja</span>'
    : `<span class="mb-cobrar">💵 Cobrar ${formatarCentavos(p.totalCentavos)} · ${esc(FORMA[p.formaPagamento] || p.formaPagamento || '')}</span>`;
  const troco = lista.reduce((a, p) => a + trocoDoPedido(p), 0);
  const falta = faltaTroco(lista);
  const manual = lerJson(CHAVE_MANUAL(), false);
  const conferir = itensConferencia(lista, troco);
  const chaveConf = (k) => `${lista.map(p => p.id).sort().join(',')}|${k}`;
  const faltaConferir = () => conferir.filter(([k]) => !conferenciaSaida.has(chaveConf(k))).length;
  box.innerHTML = `
    <div class="card mb-plano">
      <div class="mb-plano-topo"><span class="badge">🏪 AINDA NA LOJA</span><strong>🎒 ${lista.length} ${lista.length > 1 ? 'entregas' : 'entrega'} na bag</strong></div>
      <p class="gc-dica">Os clientes <strong>ainda não</strong> foram avisados. Quando estiver tudo na bag, deslize <strong>Iniciar rota</strong>: só aí eles recebem "saiu para entrega" e veem a moto no mapa.</p>
      <div id="mb-plano-mapa" class="mb-plano-mapa"></div>
      <p class="mb-plano-resumo" id="mb-plano-resumo">${lista.length > 1 ? (manual ? '✋ Ordem escolhida por você' : '🧭 Melhor caminho calculado pelo app') : '🧭 Caminho até o cliente'}</p>
      <ol class="mb-plano-lista">
        ${lista.map((p, i) => `
          <li>
            <span class="mb-plano-num">${i + 1}</span>
            <div class="mb-plano-info">
              <strong>#${esc(p.numeroPedido || p.id.slice(0, 4))} · ${esc(String(p.clienteNome || '').split(/\s+/)[0])}</strong>
              <small>${esc(p.enderecoPartes && p.enderecoPartes.bairro ? p.enderecoPartes.bairro + ' · ' : '')}${esc(p.enderecoTexto || '')}</small>
              <small class="mb-plano-trecho" data-trecho="${i}">${!p.destinoCoords ? '⚠ sem pino no mapa' : ''}</small>
              ${cobrar(p)}
            </div>
            ${lista.length > 1 ? `<div class="rota-setas">
              ${i > 0 ? `<button class="btn-outline-sm" type="button" data-subir="${esc(p.id)}" aria-label="Entregar antes">⬆️</button>` : ''}
              ${i < lista.length - 1 ? `<button class="btn-outline-sm" type="button" data-descer="${esc(p.id)}" aria-label="Entregar depois">⬇️</button>` : ''}
            </div>` : ''}
          </li>`).join('')}
      </ol>
      ${manual && lista.length > 1 ? '<button class="btn-outline-sm" type="button" data-otimizar style="width:100%;">🧭 Voltar para o melhor caminho do app</button>' : ''}
      ${troco ? `<div class="mb-bag-total"><span>💵 Troco para levar</span><strong>${formatarCentavos(troco)}</strong></div>` : ''}
      ${falta ? `<div class="mb-troco-trava" id="mb-troco-trava">
        <strong>💵 Falta pegar ${formatarCentavos(falta)} de troco no caixa</strong>
        <small>Sem troco você chega no cliente e não consegue receber. Peça ao caixa para registrar <b>Enviar troco</b>: a rota libera sozinha.${trocoComigo() ? ` Você já está com ${formatarCentavos(trocoComigo())} da loja.` : ''}</small>
        <button type="button" class="btn-outline-sm mb-troco-proprio-btn" data-troco-proprio>Já estou com o troco (dinheiro meu)</button>
      </div>` : troco ? `<p class="mb-troco-ok">✅ Troco garantido${lista.some(p => p.trocoProprio && trocoDoPedido(p)) ? ' (parte com dinheiro seu)' : ''}</p>` : ''}
      ${conferir.length && !falta ? `<div class="mb-conferir" id="mb-conferir">
        <strong>✅ Antes de sair, confira na bag:</strong>
        ${conferir.map(([k, txt]) => `<label class="mb-conferir-item"><input type="checkbox" data-conf="${esc(k)}" ${conferenciaSaida.has(chaveConf(k)) ? 'checked' : ''} /><span>${txt}</span></label>`).join('')}
      </div>` : ''}
      ${lista.length < maxRota() && !turnoEncerrado ? `<p class="gc-dica">Cabe mais ${maxRota() - lista.length} na bag. Quer aproveitar a viagem? Veja <a href="#" data-ver-fila>📦 Assumir entrega</a> antes de sair.</p>` : ''}
      ${falta ? `<div class="mb-deslizar mb-deslizar-travado" aria-disabled="true"><span class="mb-deslizar-texto">🔒 Pegue o troco para sair</span><span class="mb-deslizar-bola">💵</span></div>`
      : `<div id="btn-iniciar-rota" class="mb-deslizar mb-deslizar-iniciar${faltaConferir() ? ' mb-deslizar-pendente' : ''}" role="slider" aria-label="Deslize para iniciar a rota" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0">
        <span class="mb-deslizar-texto">Deslize para iniciar rota →</span>
        <span class="mb-deslizar-bola">🛵</span>
      </div>`}
    </div>`;

  const ids = lista.map(p => p.id);
  const trocar = (i, j) => { const n = [...ids]; [n[i], n[j]] = [n[j], n[i]]; mudarOrdem(n, motoboyUid); };
  box.querySelectorAll('[data-subir]').forEach(b => { b.onclick = () => { const i = ids.indexOf(b.dataset.subir); if (i > 0) trocar(i, i - 1); }; });
  box.querySelectorAll('[data-descer]').forEach(b => { b.onclick = () => { const i = ids.indexOf(b.dataset.descer); if (i >= 0 && i < ids.length - 1) trocar(i, i + 1); }; });
  box.querySelector('[data-otimizar]')?.addEventListener('click', () => {
    mudarOrdem(otimizarOrdem(minhasEntregas, ultimaLeitura || ultimaPosicao || loja).map(p => p.id), motoboyUid);
    gravarJson(CHAVE_MANUAL(), false); assinaturaTela = ''; renderizarEntregaAtiva(pedidoEmRotaAtual, motoboyUid);
  });
  box.querySelector('[data-ver-fila]')?.addEventListener('click', (e) => { e.preventDefault(); mostrarAbaMotoboy('fila'); });
  box.querySelector('[data-troco-proprio]')?.addEventListener('click', (e) => confirmarTrocoProprio(e.currentTarget, motoboyUid));
  const trilho = document.getElementById('btn-iniciar-rota');
  const pintarTrilho = () => {
    if (!trilho) return;
    const n = faltaConferir();
    trilho.classList.toggle('mb-deslizar-pendente', Boolean(n));
    trilho.querySelector('.mb-deslizar-texto').textContent = n ? `Confira ${n} ${n > 1 ? 'itens' : 'item'} acima para sair` : 'Deslize para iniciar rota →';
  };
  box.querySelectorAll('[data-conf]').forEach(c => {
    c.onchange = () => { const k = chaveConf(c.dataset.conf); if (c.checked) conferenciaSaida.add(k); else conferenciaSaida.delete(k); pintarTrilho(); };
  });
  pintarTrilho();
  ligarDeslizar(trilho, () => {
    if (faltaConferir()) {
      showToast('✅ Marque a conferência da bag antes de sair.', 4000);
      document.getElementById('mb-conferir')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      try { navigator.vibrate && navigator.vibrate([80, 60, 80]); } catch (_) {}
      return;
    }
    iniciarRota(motoboyUid);
  });

  // Mapa: loja, as entregas numeradas na ordem e o caminho pelas ruas passando por todas
  setTimeout(async () => {
    const el = document.getElementById('mb-plano-mapa');
    if (!el || typeof L === 'undefined' || el._leaflet_id) return; // a tela foi redesenhada duas vezes seguidas: o mapa já existe
    const paradas = lista.filter(p => p.destinoCoords).map(p => p.destinoCoords);
    mapaPlano = criarMapaRastreamento('mb-plano-mapa', inicio || paradas[0] || { lat: -23.55, lng: -46.63 }, 14);
    const mapa = mapaPlano;
    if (loja) L.marker([loja.lat, loja.lng], { icon: L.divIcon({ className: 'mb-plano-pino-loja', html: '🏪', iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(mapa);
    lista.forEach((p, i) => {
      if (!p.destinoCoords) return;
      L.marker([p.destinoCoords.lat, p.destinoCoords.lng], { icon: L.divIcon({ className: 'mb-plano-pino', html: `<span>${i + 1}</span>`, iconSize: [30, 30], iconAnchor: [15, 30] }) })
        .addTo(mapa).bindTooltip(`${i + 1}ª · #${p.numeroPedido || ''}`);
    });
    if (ultimaLeitura || ultimaPosicao) criarMarcadorMoto(mapa, ultimaLeitura || ultimaPosicao);
    const todos = [inicio, ...paradas].filter(Boolean);
    const reta = L.polyline(todos.map(p => [p.lat, p.lng]), { color: '#2563eb', weight: 4, opacity: 0.6, dashArray: '6 8' }).addTo(mapa);
    if (todos.length > 1) mapa.fitBounds(L.latLngBounds(todos.map(p => [p.lat, p.lng])).pad(0.2));
    const rota = todos.length > 1 ? await buscarRotaVarias(todos) : null;
    if (mapaPlano !== mapa) return; // a tela mudou enquanto buscava
    const resumo = document.getElementById('mb-plano-resumo');
    if (rota) {
      mapa.removeLayer(reta);
      L.polyline(rota.pontos.map(p => [p.lat, p.lng]), { color: '#ffffff', weight: 8, opacity: 0.9 }).addTo(mapa);
      L.polyline(rota.pontos.map(p => [p.lat, p.lng]), { color: '#2563eb', weight: 5, opacity: 0.95 }).addTo(mapa);
      if (resumo) resumo.innerHTML += ` · <strong>${km(rota.metros)}</strong> · cerca de <strong>${min(rota.segundos)}</strong> no total`;
      let t = 0;
      lista.forEach((p, i) => {
        if (!p.destinoCoords) return;
        const trecho = rota.trechos[t++];
        const alvo = box.querySelector(`[data-trecho="${i}"]`);
        if (trecho && alvo) alvo.textContent = `${i === 0 ? '🛵 Da loja' : `🛵 Da ${i}ª`} até aqui: ${km(trecho.metros)} · ~${min(trecho.segundos)}`;
      });
    } else if (inicio && resumo) {
      let pos = inicio, total = 0;
      lista.forEach((p, i) => {
        if (!p.destinoCoords) return;
        const d = calcularDistanciaMetros(pos.lat, pos.lng, p.destinoCoords.lat, p.destinoCoords.lng); total += d; pos = p.destinoCoords;
        const alvo = box.querySelector(`[data-trecho="${i}"]`);
        if (alvo) alvo.textContent = `🛵 ${i === 0 ? 'Da loja' : `Da ${i}ª`} até aqui: ${km(d)} (em linha reta)`;
      });
      resumo.innerHTML += ` · <strong>${km(total)}</strong> em linha reta`;
    }
  }, 60);
}

// ✅ Conferência antes de sair: maquininha (se tem cartão a cobrar), troco e bebidas/itens. [chave, texto HTML]
const RE_BEBIDA = /\b(refri|refrigerante|coca|guaran[aá]|fanta|sprite|pepsi|suco|cerveja|chopp?|[aá]gua|bebida|lata|long ?neck|energ[eé]tico|ch[aá] gelado|\d+(,\d+)?\s?(ml|l|litros?))\b/i;
function itensConferencia(lista, troco) {
  const itens = [];
  const cartao = lista.filter(p => !pago(p) && /cartao/.test(p.formaPagamento || ''));
  if (cartao.length) itens.push(['maquininha', `💳 Levar a <strong>maquininha</strong> (${cartao.length} ${cartao.length > 1 ? 'pedidos' : 'pedido'} no cartão: ${formatarCentavos(cartao.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0))})`]);
  if (troco) itens.push(['troco', `💵 Contei o <strong>troco: ${formatarCentavos(troco)}</strong>`]);
  const bebidas = [];
  let qtd = 0;
  lista.forEach(p => (p.itens || []).forEach(i => { qtd += Number(i.quantidade) || 1; if (RE_BEBIDA.test(String(i.nome || ''))) bebidas.push(`${Number(i.quantidade) || 1}x ${esc(i.nome)}`); }));
  if (bebidas.length) itens.push(['bebidas', `🥤 Conferi as <strong>bebidas</strong>: ${bebidas.slice(0, 6).join(', ')}${bebidas.length > 6 ? '…' : ''}`]);
  else if (qtd) itens.push(['itens', `📦 Conferi os <strong>${qtd} ${qtd > 1 ? 'itens' : 'item'}</strong> ${lista.length > 1 ? `dos ${lista.length} pedidos` : 'do pedido'}`]);
  return itens;
}

// O motoboy é quem diz que saiu: recalcula a ordem a partir de onde ele está, avisa os clientes e
// mostra só a 1ª entrega (as outras ficam na lista "Próximas")
function iniciarRota(motoboyUid) {
  const falta = faltaTroco(minhasEntregas);
  if (falta) { showToast(`💵 Falta pegar ${formatarCentavos(falta)} de troco antes de sair.`, 5000); assinaturaTela = ''; renderizarEntregaAtiva(pedidoEmRotaAtual, motoboyUid); return; }
  const aqui = ultimaLeitura || ultimaPosicao;
  if (aqui) ultimaPosicao = aqui;
  if (!lerJson(CHAVE_MANUAL(), false)) {
    ordemRota = otimizarOrdem(minhasEntregas, pontoDePartida(aqui)).map(p => p.id);
    gravarJson(CHAVE_ORDEM(), ordemRota);
    minhasEntregas = ordemRota.map(id => minhasEntregas.find(p => p.id === id)).filter(Boolean);
  }
  const saiuEm = Date.now();
  previsoesNaSaida(aqui); // ⏱ o cliente já recebe uma previsão ao ser avisado
  minhasEntregas.forEach((p, i) => {
    const coords = i === 0 && aqui ? { lat: aqui.lat, lng: aqui.lng, accuracy: aqui.accuracy || 0, antes: 0, saiuEm, ...campoPrevisao(p.id) } : { antes: i, saiuEm, ...campoPrevisao(p.id) };
    p.motoboyCoords = coords; // a tela muda na hora, mesmo com sinal fraco
    updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), { motoboyCoords: coords, gpsAtualizadoEm: serverTimestamp() })
      .then(() => avisarCliente(p.id)).catch(() => {});
  });
  pedidoEmRotaAtual = minhasEntregas[0] || null;
  if (mapaPlano) { try { mapaPlano.remove(); } catch (_) {} mapaPlano = null; }
  try { navigator.vibrate && navigator.vibrate([60, 40, 60]); } catch (_) {}
  falar('Rota iniciada. Siga as setas na tela.'); // o gesto de deslizar libera a voz no iPhone
  showToast(`🛵 Rota iniciada! ${minhasEntregas.length > 1 ? `Os ${minhasEntregas.length} clientes foram avisados.` : 'O cliente foi avisado.'} Boa viagem!`, 5000);
  assinaturaTela = '';
  renderizarEntregaAtiva(pedidoEmRotaAtual, motoboyUid);
}

// Botão deslizante: só confirma arrastando a bolinha até o fim (não dá baixa sem querer no bolso/suporte)
function ligarDeslizar(trilho, acao) {
  if (!trilho) return;
  const bola = trilho.querySelector('.mb-deslizar-bola');
  let inicioX = null, max = 0, pos = 0;
  const mover = (x) => {
    pos = Math.max(0, Math.min(max, x));
    bola.style.transform = `translateX(${pos}px)`;
    trilho.style.setProperty('--progresso', `${Math.round((pos / (max || 1)) * 100)}%`);
    trilho.setAttribute('aria-valuenow', String(Math.round((pos / (max || 1)) * 100)));
  };
  const soltar = () => {
    if (inicioX === null) return;
    inicioX = null;
    bola.style.transition = 'transform .2s';
    if (max && pos >= max * 0.85) {
      mover(max);
      try { navigator.vibrate && navigator.vibrate(40); } catch (_) {}
      setTimeout(() => { mover(0); }, 600);
      acao();
    } else mover(0);
  };
  bola.addEventListener('pointerdown', (e) => {
    max = trilho.clientWidth - bola.offsetWidth - 8;
    inicioX = e.clientX - pos;
    bola.style.transition = 'none';
    bola.setPointerCapture(e.pointerId);
  });
  bola.addEventListener('pointermove', (e) => { if (inicioX !== null) mover(e.clientX - inicioX); });
  bola.addEventListener('pointerup', soltar);
  bola.addEventListener('pointercancel', () => { inicioX = null; bola.style.transition = 'transform .2s'; mover(0); });
  // Teclado (acessibilidade): seta para a direita ou Enter confirma
  trilho.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); acao(); } });
}

// Alto contraste: o motoboy escolhe ☀️ Claro, 🌙 Noite ou 🌓 Automático (escuro das 18h às 6h ou com o celular no modo
// escuro). A escolha fica neste aparelho. A cor da loja é ajustada para dar para ler no fundo escolhido.
const MODOS_LUZ = ['auto', 'claro', 'noite'];
function modoLuz() { try { const m = localStorage.getItem('mb_tema'); return MODOS_LUZ.includes(m) ? m : 'auto'; } catch (_) { return 'auto'; } }
function aplicarContrasteRua() {
  const m = modoLuz();
  const h = new Date().getHours();
  const noite = m === 'noite' || (m === 'auto' && (h >= 18 || h < 6 || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)));
  document.documentElement.classList.toggle('mb-noite', noite);
  document.documentElement.classList.toggle('mb-dia', !noite);
  aplicarCorDaTela(document.body, noite);
  const b = document.getElementById('mb-luz');
  if (b) {
    b.textContent = m === 'claro' ? '☀️ Claro' : m === 'noite' ? '🌙 Noite' : '🌓 Auto';
    b.title = m === 'auto' ? 'Automático: escuro das 18h às 6h. Toque para trocar.' : 'Toque para trocar entre Claro, Noite e Automático';
  }
}
export function botaoLuzMotoboy() {
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'mb-luz'; b.className = 'mb2-chip mb2-som';
  b.onclick = () => {
    const prox = MODOS_LUZ[(MODOS_LUZ.indexOf(modoLuz()) + 1) % MODOS_LUZ.length];
    try { localStorage.setItem('mb_tema', prox); } catch (_) {}
    aplicarContrasteRua();
    showToast(prox === 'claro' ? '☀️ Tela clara' : prox === 'noite' ? '🌙 Tela escura (noite)' : '🌓 Automático: escuro das 18h às 6h');
  };
  return b;
}

// Motivos prontos (um toque, sem digitar na portaria). "Outro motivo" abre o campo de texto.
const MOTIVOS_LONGE = ['Portaria do condomínio', 'Cliente veio buscar na rua', 'GPS do celular errado', 'Entreguei na mão do cliente'];
const MOTIVOS_SEM_GPS = ['Entreguei na mão do cliente', 'Deixei na portaria', 'GPS do celular desligado ou sem sinal'];
const MOTIVOS_OCORRENCIA = ['Cliente não atendeu (esperei 10 min)', 'Endereço não existe ou não achei', 'Cliente recusou o pedido', 'Cliente sem como pagar'];
// ⏱ Contador de espera na porta: começa no "Cheguei" (hora gravada também no servidor, com o GPS)
const CHAVE_CHEGADA = () => `motoboy_chegada_${AppState.lojaId}`;
function marcarChegada(id) {
  const m = lerJson(CHAVE_CHEGADA(), {});
  if (!m[id]) { m[id] = Date.now(); gravarJson(CHAVE_CHEGADA(), m); }
  atualizarEspera();
}
function esperaDesde(p) {
  if (!p) return 0;
  const local = Number(lerJson(CHAVE_CHEGADA(), {})[p.id]) || 0;
  const servidor = p.chegouLocal && p.chegouLocal.em && p.chegouLocal.em.toMillis ? p.chegouLocal.em.toMillis() : 0;
  const v = [local, servidor].filter(Boolean);
  return v.length ? Math.min(...v) : 0;
}
function limparChegadas(lista) {
  const m = lerJson(CHAVE_CHEGADA(), {});
  const ids = new Set(lista.map(p => p.id));
  const fica = Object.fromEntries(Object.entries(m).filter(([id, t]) => ids.has(id) && Date.now() - t < 6 * 3600000));
  if (Object.keys(fica).length !== Object.keys(m).length) gravarJson(CHAVE_CHEGADA(), fica);
}
const TOLERANCIA_ESPERA_MIN = 10;
function atualizarEspera() {
  const el = document.getElementById('mb-espera');
  if (!el) return;
  const desde = esperaDesde(pedidoEmRotaAtual);
  el.classList.toggle('hidden', !desde);
  if (!desde) return;
  const s = Math.max(0, Math.floor((Date.now() - desde) / 1000));
  const passou = s >= TOLERANCIA_ESPERA_MIN * 60;
  el.classList.toggle('passou', passou);
  const hora = new Date(desde).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  el.innerHTML = `<span>⏱ Esperando há <strong>${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</strong> · desde ${hora}</span><small>${passou ? `Passou de ${TOLERANCIA_ESPERA_MIN} min. Se o cliente não aparecer, use "Cliente não atende" em ☰ Detalhes: a loja vê quanto você esperou.` : 'A loja vê esse tempo: ele te protege se o cliente não aparecer.'}</small>`;
}

// 🆘 Imprevisto na rota: 2 toques → a loja recebe na hora, com a localização. Nunca liga para ninguém sozinho.
const IMPREVISTOS = ['🤕 Acidente / queda', '🛞 Pneu furado / pane na moto', '🌊 Rua alagada / interditada', '🚨 Risco / assalto'];
const CHAVE_IMPREVISTO = () => `motoboy_imprevisto_${AppState.lojaId}`;
async function chamarImprevisto(corpo) {
  const u = auth.currentUser;
  const r = await fetch('/api/motoboy/imprevisto', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, pedidoIds: minhasEntregas.map(p => p.id).slice(0, 10), ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível avisar a loja.');
  return d;
}
async function abrirImprevisto() {
  const tipo = await escolherMotivo({ titulo: '🆘 O que aconteceu?', texto: 'A loja recebe o aviso na hora, com a sua localização. Primeiro, fique em lugar seguro.', opcoes: IMPREVISTOS });
  if (!tipo) return;
  let aqui = ultimaLeitura || ultimaPosicao || null;
  // Sem posição ainda: tenta ler o GPS na hora (até 6 s) para a loja saber onde ele está
  if (!aqui && 'geolocation' in navigator) {
    aqui = await new Promise(res => navigator.geolocation.getCurrentPosition(
      (pos) => res({ lat: pos.coords.latitude, lng: pos.coords.longitude }), () => res(null), { enableHighAccuracy: true, maximumAge: 60000, timeout: 6000 }));
  }
  const reg = { tipo, em: Date.now(), coords: aqui ? { lat: aqui.lat, lng: aqui.lng } : null, enviado: false };
  gravarJson(CHAVE_IMPREVISTO(), reg);
  try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (_) {}
  desenharAvisosTopo();
  await enviarImprevisto();
}
async function enviarImprevisto() {
  const reg = lerJson(CHAVE_IMPREVISTO(), null);
  if (!reg || reg.enviado) return;
  try {
    await chamarImprevisto({ tipo: reg.tipo, coords: reg.coords });
    reg.enviado = true; gravarJson(CHAVE_IMPREVISTO(), reg);
    showToast(reg.coords ? '🆘 A loja foi avisada com a sua localização.' : '🆘 A loja foi avisada (sem GPS agora).', 6000);
  } catch (err) {
    showToast(navigator.onLine ? err.message : '📵 Sem internet: ligue para a loja. O aviso vai sozinho quando o sinal voltar.', 7000);
  }
  desenharAvisosTopo();
}
async function resolverImprevisto(btn) {
  const reg = lerJson(CHAVE_IMPREVISTO(), null);
  if (btn) btn.disabled = true;
  if (reg && reg.enviado) { try { await chamarImprevisto({ resolvido: true }); } catch (_) { /* a loja ainda pode marcar "Ciente" */ } }
  try { localStorage.removeItem(CHAVE_IMPREVISTO()); } catch (_) {}
  showToast('✅ Que bom! Aviso encerrado.', 3000);
  desenharAvisosTopo();
}

// 🔋 Bateria fraca: avisa para ligar no carregador (e o GPS envia mais devagar)
let bateria = null;
const bateriaFraca = () => Boolean(bateria && !bateria.charging && bateria.level < 0.2);
async function vigiarBateria() {
  if (!navigator.getBattery) return;
  try {
    bateria = await navigator.getBattery();
    bateria.addEventListener('levelchange', desenharAvisosTopo);
    bateria.addEventListener('chargingchange', desenharAvisosTopo);
    desenharAvisosTopo();
  } catch (_) {}
}

// 📱 Aberto dentro do WhatsApp/Instagram/Facebook: o GPS e a tela acesa falham. Ensina a abrir no Chrome.
const ehNavegadorDeApp = () => /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|; wv\)/i.test(navigator.userAgent || '');
const ehIphone = () => /iPhone|iPad|iPod/i.test(navigator.userAgent || '');

// 💧 Lembrete de pausa: 4 h seguidas de turno (some se ficar 45 min+ sem usar o app)
const PAUSA_MS = 4 * 3600000;
function pulsoTurno() {
  const agora = Date.now();
  const ult = Number(lerJson('motoboy_pulso', 0)) || 0;
  let desde = Number(lerJson('motoboy_ativo_desde', 0)) || 0;
  if (!desde || agora - ult > 45 * 60000 || turnoEncerrado) desde = agora;
  gravarJson('motoboy_pulso', agora);
  gravarJson('motoboy_ativo_desde', desde);
}

let avisosTopoHtml = null;
function desenharAvisosTopo() {
  const box = document.getElementById('mb-avisos-topo');
  if (!box) return;
  const partes = [];
  const reg = lerJson(CHAVE_IMPREVISTO(), null);
  if (reg && Date.now() - reg.em > 12 * 3600000) { try { localStorage.removeItem(CHAVE_IMPREVISTO()); } catch (_) {} }
  else if (reg) {
    const perto = (q) => reg.coords ? `https://www.google.com/maps/search/${encodeURIComponent(q)}/@${reg.coords.lat},${reg.coords.lng},15z` : `https://www.google.com/maps/search/${encodeURIComponent(q + ' perto de mim')}`;
    const tel = String((AppState.lojaDados && AppState.lojaDados.whatsapp) || '').replace(/\D/g, '');
    const hora = new Date(reg.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    partes.push(`<div class="mb-aviso-topo imprevisto" role="alert">
      <strong>🆘 ${esc(reg.tipo)} · ${hora}</strong>
      <span>${reg.enviado ? `✅ A loja foi avisada${reg.coords ? ' com a sua localização' : ' (sem GPS agora: diga onde está quando ligarem)'}. Fique em lugar seguro e aguarde o contato.` : '⏳ Ainda não chegou na loja (sem sinal?). Ligue para a loja se puder.'}</span>
      ${/Risco/.test(reg.tipo) ? '<span class="mb-aviso-forte">Em perigo agora? Ligue <a href="tel:190">190 (Polícia)</a>. Não reaja.</span>' : ''}
      ${/Acidente/.test(reg.tipo) ? '<span class="mb-aviso-forte">Alguém ferido? Ligue <a href="tel:192">192 (SAMU)</a>.</span>' : ''}
      <div class="mb-aviso-acoes">
        ${/Pneu/.test(reg.tipo) ? `<a class="btn-outline-sm" href="${perto('borracharia')}" target="_blank" rel="noopener">🔧 Borracharia perto</a>` : ''}
        <a class="btn-outline-sm" href="${perto('posto de gasolina')}" target="_blank" rel="noopener">⛽ Posto perto</a>
        ${tel.length >= 10 ? `<a class="btn-outline-sm" href="tel:+55${tel.replace(/^55(?=\d{10,11}$)/, '')}">📞 Ligar para a loja</a>` : ''}
        ${reg.enviado ? '' : '<button type="button" class="btn-outline-sm" data-imp-reenviar>↻ Avisar de novo</button>'}
        <button type="button" class="btn-primary" data-imp-ok>✅ Tudo resolvido</button>
      </div>
    </div>`);
  }
  if (ehNavegadorDeApp() && !sessionStorage.getItem('mb_webview_ok')) {
    const intent = `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=https;package=com.android.chrome;end`;
    partes.push(`<div class="mb-aviso-topo webview" role="alert">
      <strong>⚠️ Abra no ${ehIphone() ? 'Safari' : 'Chrome'}</strong>
      <span>Você abriu pelo WhatsApp/Instagram: aqui o GPS e a tela acesa podem falhar. ${ehIphone() ? 'Toque em ⋯ (ou no ícone de compartilhar) e escolha "Abrir no Safari".' : 'Toque no botão abaixo ou em ⋮ e "Abrir no Chrome".'}</span>
      <div class="mb-aviso-acoes">${ehIphone() ? '' : `<a class="btn-primary" href="${intent}">🌐 Abrir no Chrome</a>`}<button type="button" class="btn-outline-sm" data-webview-ok>Entendi</button></div>
    </div>`);
  }
  if (bateriaFraca()) {
    partes.push(`<div class="mb-aviso-topo bateria" role="status"><strong>🔋 Bateria em ${Math.round(bateria.level * 100)}%</strong><span>Ligue o celular no carregador da moto. Até lá o GPS envia a posição mais devagar para economizar.</span></div>`);
  }
  const desde = Number(lerJson('motoboy_ativo_desde', 0)) || 0;
  if (desde && !turnoEncerrado && Date.now() - desde >= PAUSA_MS && Date.now() >= (Number(lerJson('motoboy_pausa_depois', 0)) || 0)) {
    const h = Math.floor((Date.now() - desde) / 3600000);
    partes.push(`<div class="mb-aviso-topo pausa" role="status"><strong>💧 ${h} h de turno sem parar</strong><span>Quando estiver parado, beba água e descanse 5 minutos. Faz bem e evita acidente.</span>
      <div class="mb-aviso-acoes"><button type="button" class="btn-outline-sm" data-pausa-feita>✅ Fiz a pausa</button><button type="button" class="btn-outline-sm" data-pausa-depois>⏰ Lembrar em 1 h</button></div></div>`);
  }
  const html = partes.join('');
  if (html === avisosTopoHtml) return;
  const novoPausa = html.includes('data-pausa-feita') && !(avisosTopoHtml || '').includes('data-pausa-feita');
  avisosTopoHtml = html;
  box.innerHTML = html;
  if (novoPausa) { try { navigator.vibrate && navigator.vibrate(120); } catch (_) {} }
  box.querySelector('[data-imp-ok]')?.addEventListener('click', (e) => resolverImprevisto(e.currentTarget));
  box.querySelector('[data-imp-reenviar]')?.addEventListener('click', () => enviarImprevisto());
  box.querySelector('[data-webview-ok]')?.addEventListener('click', () => { try { sessionStorage.setItem('mb_webview_ok', '1'); } catch (_) {} desenharAvisosTopo(); });
  box.querySelector('[data-pausa-feita]')?.addEventListener('click', () => { gravarJson('motoboy_ativo_desde', Date.now()); showToast('💧 Boa! Próximo lembrete em 4 h.', 3000); desenharAvisosTopo(); });
  box.querySelector('[data-pausa-depois]')?.addEventListener('click', () => { gravarJson('motoboy_pausa_depois', Date.now() + 3600000); desenharAvisosTopo(); });
}

function escolherMotivo({ titulo, texto, opcoes }) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay mb-motivo';
    overlay.innerHTML = `<div class="card mb-motivo-card" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
      <h3>${esc(titulo)}</h3>
      <p class="gc-dica">${esc(texto)}</p>
      <div class="mb-motivo-opcoes">${opcoes.map((o, i) => `<button type="button" class="btn-outline-sm mb-motivo-btn" data-motivo="${i}">${esc(o)}</button>`).join('')}
        <button type="button" class="btn-outline-sm mb-motivo-btn" data-outro>✏️ Outro motivo</button></div>
      <div class="mb-motivo-outro hidden"><textarea data-texto maxlength="200" rows="2" placeholder="Escreva o motivo"></textarea>
        <button type="button" class="btn-primary" data-enviar>Enviar</button></div>
      <button type="button" class="btn-outline-sm" data-cancelar style="width:100%; margin-top:8px;">Cancelar</button>
    </div>`;
    const fim = (v) => { overlay.remove(); resolve(v); };
    overlay.querySelectorAll('[data-motivo]').forEach(b => { b.onclick = () => fim(opcoes[Number(b.dataset.motivo)]); });
    overlay.querySelector('[data-outro]').onclick = () => { overlay.querySelector('.mb-motivo-outro').classList.remove('hidden'); overlay.querySelector('[data-texto]').focus(); };
    overlay.querySelector('[data-enviar]').onclick = () => {
      const t = overlay.querySelector('[data-texto]').value.trim();
      if (t.length < 5) { showToast('Escreva pelo menos 5 letras.'); return; }
      fim(t);
    };
    overlay.querySelector('[data-cancelar]').onclick = () => fim(null);
    document.body.appendChild(overlay);
  });
}

// 4. Validação de Cerca de 100m + Justificativa Auditável + Fila Offline
async function tentarFinalizarEntrega(pedido, tipoAcao) {
  fecharMapa3D(); // concluiu/reportou: fecha a camada 3D e volta à tela principal
  let justificativa = '';

  if (pedido.destinoCoords && ultimaPosicao) {
    // Condomínio (portaria) e sítio/rural: tolerância maior para não travar a baixa
    const validacao = validarCercaEntrega(ultimaPosicao, pedido.destinoCoords, raioCerca(pedido));
    if (!validacao.permitido) {
      const motivo = await escolherMotivo({
        titulo: tipoAcao === 'ocorrencia' ? '⚠️ Problema longe do endereço' : '📍 Você está longe do endereço',
        texto: `Você está a ${validacao.distanciaMetros} m do destino (limite: ${validacao.limiteEfetivo} m). Toque no motivo:`,
        opcoes: tipoAcao === 'ocorrencia' ? MOTIVOS_OCORRENCIA : MOTIVOS_LONGE
      });
      if (!motivo) { showToast('Baixa cancelada.'); return; }
      justificativa = motivo;
    }
  } else if (tipoAcao === 'concluido') {
    // Sem GPS (ou pedido sem local no mapa): não dá para conferir a distância, então pede o motivo
    const motivo = await escolherMotivo({
      titulo: !pedido.destinoCoords ? '📍 Pedido sem local no mapa' : '📡 GPS sem sinal',
      texto: !pedido.destinoCoords
        ? 'Este pedido não tem o local marcado no mapa, então o app não confere a distância. Como você entregou?'
        : 'O GPS do celular está sem sinal, então o app não confere se você está no endereço. Como você entregou?',
      opcoes: MOTIVOS_SEM_GPS
    });
    if (!motivo) { showToast('Baixa cancelada.'); return; }
    justificativa = motivo;
  }

  if (tipoAcao === 'ocorrencia' && !justificativa) {
    const motivoOcorrencia = await escolherMotivo({ titulo: '⚠️ O que aconteceu?', texto: 'Toque no motivo. Depois, traga o pedido de volta para a loja.', opcoes: MOTIVOS_OCORRENCIA });
    if (!motivoOcorrencia) return;
    justificativa = motivoOcorrencia;
  }

  // ⏱ Ocorrência depois de esperar na porta: o tempo de espera vai junto (comprovante para o motoboy)
  const esperou = tipoAcao === 'ocorrencia' ? esperaDesde(pedido) : 0;
  if (esperou) justificativa = `${justificativa} · esperou ${Math.max(1, Math.round((Date.now() - esperou) / 60000))} min na porta`;
  const payload = {
    status: tipoAcao === 'concluido' ? 'concluido' : 'ocorrencia',
    entregueEm: new Date().toISOString(),
    coordsBaixa: ultimaPosicao || null,
    justificativaBaixa: justificativa || null
  };

  // Sem sinal (elevador, zona rural): guarda no celular com hora e GPS, libera a próxima parada e envia depois
  const guardarSemSinal = () => {
    salvarAcaoOffline({ lojaId: AppState.lojaId, pedidoId: pedido.id, numero: pedido.numeroPedido || pedido.id.slice(0, 4), payload: { ...payload, coordsBaixa: ultimaPosicao ? { ...ultimaPosicao, semSinal: true, registradoEm: payload.entregueEm } : { semSinal: true, registradoEm: payload.entregueEm } } });
    registrarNaViagem(pedido, tipoAcao);
    avisarBaixasGuardadas();
    assinaturaTela = '';
    if (auth.currentUser) processarEntregas(auth.currentUser.uid);
    aposBaixa(pedido);
    showToast('📤 Sem sinal: baixa guardada no celular com hora e GPS. Siga para a próxima — envia sozinho quando o sinal voltar.', 6000);
  };
  if (!navigator.onLine) { guardarSemSinal(); return; }

  try {
    // Sinal fraco: o envio pode ficar "pendurado". Depois de 8 s, segue viagem e o envio continua por trás
    const gravacao = updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', pedido.id), {
      ...payload,
      entregueEm: serverTimestamp()
    });
    const resultado = await Promise.race([gravacao.then(() => 'ok'), new Promise(r => setTimeout(() => r('lento'), 8000))]);
    if (resultado === 'lento') {
      // A gravação continua por trás: quando chegar, conta o pedido (a cópia guardada na fila vai ser recusada por já estar baixado)
      gravacao.then(() => { avisarCliente(pedido.id); if (tipoAcao === 'concluido') carimbarPedido(pedido.id); }).catch(() => {});
      guardarSemSinal(); return;
    }
    avisarCliente(pedido.id);
    if (tipoAcao === 'concluido') carimbarPedido(pedido.id);
    showToast(tipoAcao === 'concluido' ? 'Entrega concluída com sucesso!' : '⚠️ Ocorrência registrada. ↩️ Traga o pedido de volta para a loja.', 6000);
    registrarNaViagem(pedido, tipoAcao);
    aposBaixa(pedido);
    setTimeout(carregarExtrato, 3000);
  } catch (err) {
    guardarSemSinal();
  }
}

function renderizarFilaDisponivel(pedidos, motoboyUid, bloqueadoPorRotaAtiva) {
  const lista = document.getElementById('lista-entregas-disponiveis');
  if (!pedidos.length) {
    lista.innerHTML = `<div class="card"><p style="color:var(--text-muted);">Nenhuma entrega aguardando no momento. Quando o balcão liberar um pedido, ele aparece aqui com um aviso.</p></div>`;
    return;
  }
  const naRua = minhasEntregas.length > 0;
  const loja = AppState.lojaDados.localizacao;
  // v301: distância pelas ruas no cartão (uma chamada; quando voltar, redesenha a fila uma vez)
  if (loja && pedidos.some(x => x.destinoCoords && !pinoColadoNaLoja(x))) {
    const pontos = [loja, ...pedidos.filter(x => x.destinoCoords).map(x => x.destinoCoords)];
    if (!reguaDistancia(pontos).ruas) carregarDistanciasRuas(pontos).then(ok => { if (ok && document.body.contains(lista)) renderizarFilaDisponivel(pedidos, motoboyUid, bloqueadoPorRotaAtiva); }).catch(() => {});
  }
  const kmTxt = (m) => `${(m / 1000).toFixed(1).replace('.', ',')} km`;
  // Quanto cada pedido "custa" para ESTE motoboy: com bag, o desvio na rota dele; sem bag, a ida da loja até lá.
  // Pedido esperando há muito tempo ganha prioridade (comida não pode esfriar).
  const avaliados = pedidos.map(p => {
    const desvio = naRua ? desvioDoPedido(p) : 0;
    const ida = !naRua && loja && p.destinoCoords ? calcularDistanciaMetros(loja.lat, loja.lng, p.destinoCoords.lat, p.destinoCoords.lng) : 0;
    const espera = p.criadoEm && p.criadoEm.toMillis ? (Date.now() - p.criadoEm.toMillis()) / 60000 : 0;
    const custo = (naRua ? desvio : ida) - Math.min(espera, 40) * 40;
    return { p, desvio, ida, espera, custo, pronto: liberado(p) };
  });
  // Liberados primeiro (dá para pegar agora), do que combina mais para o que combina menos
  avaliados.sort((a, b) => (b.pronto - a.pronto) || (a.custo - b.custo));
  // Sem bag: sugere levar junto dois pedidos liberados que ficam perto um do outro
  const parDe = (x) => {
    if (naRua || !x.pronto || !x.p.destinoCoords) return null;
    let melhor = null;
    for (const y of avaliados) {
      if (y === x || !y.pronto || !y.p.destinoCoords) continue;
      const d = calcularDistanciaMetros(x.p.destinoCoords.lat, x.p.destinoCoords.lng, y.p.destinoCoords.lat, y.p.destinoCoords.lng);
      if (d <= 1500 && (!melhor || d < melhor.d)) melhor = { y, d };
    }
    return melhor;
  };
  const melhorId = bloqueadoPorRotaAtiva ? null : avaliados.find(a => a.pronto && !(naRua && a.desvio > limiteDesvio()))?.p.id;

  // Ainda na loja (GPS a até 300 m dela, ou sem GPS): pode juntar qualquer pedido liberado na bag.
  // Já na rua: só o que cabe no caminho (limite de desvio do dono); o resto, reserva para a volta.
  const aqui = ultimaLeitura || ultimaPosicao;
  const naLoja = !naRua || minhasEntregas.some(aindaNaLoja) || !aqui || !loja || calcularDistanciaMetros(aqui.lat, aqui.lng, loja.lat, loja.lng) <= 300;
  const avisoCheia = turnoEncerrado ? '' : bloqueadoPorRotaAtiva
    ? `<div class="card mb-aviso-cheia">🎒 Bag cheia: a loja deixa levar até <strong>${maxRota()}</strong> por vez. Entregue uma para pegar outra — ou reserve para a volta.</div>`
    : naRua ? `<div class="card mb-aviso-cheia mb-aviso-info">🛵 Você está com <strong>${minhasEntregas.length}</strong> na bag e pode levar até <strong>${maxRota()}</strong>. ${naLoja ? 'Ainda na loja: pegue os pedidos liberados com <strong>+ Levar junto</strong>.' : 'Na rua: pegue o que fica no caminho, ou reserve para a volta.'}</div>` : '';
  lista.innerHTML = avisoCheia + avaliados.map(({ p, desvio, espera, pronto }) => {
    const longe = naRua && desvio > limiteDesvio();
    const foraDaRota = longe && !naLoja;
    const travado = !pronto || bloqueadoPorRotaAtiva || foraDaRota || turnoEncerrado;
    const par = parDe(avaliados.find(a => a.p === p));
    const dicas = [];
    if (p.id === melhorId) dicas.push(`<span class="mb-sugestao">⭐ Melhor para você${naRua ? '' : ' agora'}</span>`);
    if (naRua && p.destinoCoords) dicas.push(foraDaRota ? `<small class="gc-dica">Longe da sua rota (≈ +${kmTxt(desvio)}): reserve para a próxima saída</small>`
      : longe ? `<small class="mb-cobrar">⚠ Fica fora do caminho das suas entregas (≈ +${kmTxt(desvio)})</small>`
      : `<small class="mb-combina">🧭 Combina com sua rota: ≈ +${kmTxt(desvio)}</small>`);
    if (par) dicas.push(`<small class="mb-combina">🔗 Leve junto com o #${esc(par.y.p.numeroPedido || '')} (ficam a ${par.d < 1000 ? Math.round(par.d) + ' m' : kmTxt(par.d)} um do outro)</small>`);
    if (espera >= 20) dicas.push(`<small class="mb-cobrar">⏰ Esperando há ${Math.round(espera)} min</small>`);
    // v301: tudo para decidir antes de aceitar
    const colado = pinoColadoNaLoja(p);
    const ruasM = !colado && loja && p.destinoCoords ? distanciaRuasGuardada(loja, p.destinoCoords) : null;
    const retaM = !colado && loja && p.destinoCoords ? calcularDistanciaMetros(loja.lat, loja.lng, p.destinoCoords.lat, p.destinoCoords.lng) : null;
    const distM = ruasM !== null ? ruasM : retaM;
    const linhaDist = colado
      ? '<small class="mb-cobrar" style="display:block;">⚠️ Pino colado na loja — confira o endereço. A distância do mapa não é confiável.</small>'
      : !p.destinoCoords ? '<small class="mb-cobrar" style="display:block;">⚠️ Sem pino confiável no mapa — confira o endereço escrito.</small>'
      : distM !== null ? `<small class="mb-combina" style="display:block;">🛵 Da loja até o cliente: ${fmtKm(distM)}${ruasM !== null ? ' pelas ruas' : ' em linha reta'} · ~${tempoEstimadoMin(distM)} min</small>` : '';
    const trocoP = trocoDoPedido(p);
    const linhaTroco = trocoP ? `<small class="mb-cobrar" style="display:block; font-size:14px;">💵 Você precisa levar <strong>${formatarCentavos(trocoP)} de troco</strong></small>` : '';
    const linhaAlto = valorAltoDinheiro(p) ? `<small class="mb-cobrar" style="display:block;">💵 <strong>Valor alto em dinheiro</strong> (${formatarCentavos(p.totalCentavos)}): confirme com a loja antes de sair e prefira Pix ou maquininha quando der.</small>` : '';
    const ri = resumoItens(p);
    const linhaItens = ri.qtd ? `<small class="gc-dica" style="display:block;">📦 ${ri.qtd} ${ri.qtd > 1 ? 'itens' : 'item'}${ri.pesoG ? ` · ~${ri.pesoG >= 1000 ? (ri.pesoG / 1000).toFixed(1).replace('.', ',') + ' kg' : Math.round(ri.pesoG) + ' g'}` : ''}: ${esc(ri.nomes)}${ri.resto ? ` e mais ${ri.resto}` : ''}</small>` : '';
    const seloCliente = p.clienteVip ? ' <span class="badge-vip">⭐ Cliente fiel</span>' : (p.clientePedidosAntes === 0 ? ' <span class="badge-vip">🆕 Cliente novo</span>' : '');
    const linhaEspera = espera >= 1 ? `<small class="gc-dica" style="display:block;">⏰ Pedido esperando há ${Math.round(espera)} min</small>` : '';
    return `
    <div class="card mb-pedido-fila${p.id === melhorId ? ' destaque' : ''}${pronto ? '' : ' na-cozinha'}">
      <div style="flex:1; min-width:0;">
        <strong>Pedido #${esc(p.numeroPedido || p.id.slice(0, 4))}${p.clienteNome ? ` · ${esc(String(p.clienteNome).split(/\s+/)[0])}` : ''}</strong>${seloCliente}
        <p style="font-size:13px; color:var(--text-muted);">${esc(p.enderecoPartes && p.enderecoPartes.bairro ? p.enderecoPartes.bairro + ' · ' : '')}${esc(p.enderecoTexto)}</p>
        ${linhaDist}${linhaTroco}${linhaAlto}${linhaItens}${linhaEspera}
        <span style="font-size:13px; font-weight:600;">${formatarCentavos(p.totalCentavos)} • ${esc((p.formaPagamento || '').toUpperCase())}${pago(p) ? ' · ✅ pago' : ''}</span>
        <small class="mb-ganho">💰 Você ganha ${formatarCentavos(calcularRepasse(AppState.lojaDados.repasse, { ...p, adicionalChuva: p.adicionalChuva }, AppState.lojaDados))}${p.adicionalChuva ? ' (com 🌧 adicional)' : ''}</small>
        ${pronto ? '<small class="mb-pago" style="display:block;">📤 Liberado pelo balcão: pode pegar</small>' : '<small class="gc-dica" style="display:block;">🍳 Ainda na cozinha: o balcão libera quando estiver pronto</small>'}
        ${dicas.join('')}
      </div>
      <div class="mb-botoes-fila">
      ${pronto ? `<button class="btn-primary" style="width:auto;" ${travado ? 'disabled' : ''} data-assumir="${p.id}" ${longe && naLoja ? `data-longe="${kmTxt(desvio)}"` : ''}>
        ${turnoEncerrado ? 'Turno encerrado' : bloqueadoPorRotaAtiva ? `🎒 Bag cheia (${maxRota()})` : foraDaRota ? 'Longe da rota' : naRua ? '+ Levar junto' : 'Pegar entrega'}
      </button>` : '<button class="btn-outline-sm" type="button" disabled>🍳 Esperando o balcão liberar</button>'}
      ${((naRua && !naLoja) || !pronto || bloqueadoPorRotaAtiva) && !turnoEncerrado ? `<button class="btn-outline-sm" type="button" data-reservar="${p.id}">📌 ${naRua ? 'Reservar para a volta' : 'Reservar para mim'}</button>` : ''}
      </div>
    </div>`;
  }).join('');
  lista.querySelectorAll('button[data-reservar]').forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true; btn.textContent = '⏳ Reservando...';
      const ok = await reservar(btn.dataset.reservar, 'reservar');
      if (ok) { try { navigator.vibrate && navigator.vibrate(40); } catch (_) {} showToast('📌 Reservado! Pegue na loja quando voltar. A cozinha segue preparando.', 5000); }
      else if (document.body.contains(btn)) { btn.disabled = false; btn.textContent = '📌 Reservar para a volta'; }
    };
  });

  lista.querySelectorAll('button[data-assumir]').forEach(btn => {
    btn.onclick = async () => {
      const texto = btn.textContent;
      if (btn.dataset.longe && !confirm(`Este pedido fica fora do caminho das suas entregas (+${btn.dataset.longe}). Levar junto mesmo assim?`)) return;
      const pedAceite = pedidos.find(x => x.id === btn.dataset.assumir);
      if (pedAceite && valorAltoDinheiro(pedAceite) && !confirm(`💵 Valor alto em dinheiro: ${formatarCentavos(pedAceite.totalCentavos)} para cobrar na entrega.\nConfirme com a loja antes de sair e prefira Pix ou maquininha quando der. Pegar mesmo assim?`)) return;
      if (pedAceite && pinoColadoNaLoja(pedAceite) && !confirm('⚠️ O pino deste pedido está colado na loja e a distância não é confiável.\nConfira o endereço escrito antes de sair. Pegar mesmo assim?')) return;
      btn.disabled = true; btn.textContent = '⏳ Reservando...';
      const ok = await assumirEntregaAtomica(btn.dataset.assumir, motoboyUid);
      if (ok) { try { navigator.vibrate && navigator.vibrate(40); } catch (_) {} }
      if (!ok && document.body.contains(btn)) { btn.disabled = false; btn.textContent = texto; }
    };
  });
}

// 5. Persistência Local (Offline Queue)
let sincronizando = false;
function salvarAcaoOffline(item) {
  const fila = JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
  fila.push(item);
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(fila));
}

async function sincronizarFilaOffline() {
  if (!navigator.onLine) return;
  const fila = JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
  if (!fila.length) return;

  if (sincronizando) return;
  sincronizando = true;
  const restantes = [];
  for (const item of fila) {
    try {
      const dados = { ...item.payload };
      if (typeof dados.entregueEm === 'string') dados.entregueEm = Timestamp.fromDate(new Date(dados.entregueEm)); // hora real da entrega
      await Promise.race([
        updateDoc(doc(db, 'lojas', item.lojaId, 'pedidos', item.pedidoId), dados),
        new Promise((_, rej) => setTimeout(() => rej(new Error('SEM_SINAL')), 15000))
      ]);
      if (item.payload && item.payload.status === 'concluido') carimbarPedido(item.pedidoId, item.lojaId);
      avisarCliente(item.pedidoId);
    } catch (err) {
      // Recusada: já baixado (envio que ficou pendurado ou o balcão), ou o balcão cancelou / passou para outro motoboy.
      // Não tenta de novo para sempre; se o pedido mudou, avisa o motoboy.
      if (err && (err.code === 'permission-denied' || err.code === 'not-found')) {
        let mudou = err.code === 'not-found';
        try {
          const atual = await getDoc(doc(db, 'lojas', item.lojaId, 'pedidos', item.pedidoId));
          const d = atual.exists() ? atual.data() : null;
          const meu = auth.currentUser && d && d.motoboyId === auth.currentUser.uid;
          mudou = !d || d.status === 'cancelado' || !meu;
          // A baixa já tinha chegado (envio lento que terminou depois): garante que o pedido foi contado (o servidor conta uma vez só)
          if (!mudou && d.status === 'concluido' && item.payload && item.payload.status === 'concluido') carimbarPedido(item.pedidoId, item.lojaId);
        } catch (_) { mudou = true; } // nem consegue ler: o pedido não é mais dele
        if (mudou) showToast(`⚠️ Pedido #${item.numero || item.pedidoId.slice(0, 4)} foi cancelado ou mudou no balcão: a baixa guardada foi descartada. Fale com a loja.`, 8000);
        continue;
      }
      restantes.push(item);
    }
  }
  sincronizando = false;
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(restantes));
  avisarBaixasGuardadas();
  if (restantes.length === 0) { showToast('✅ Baixas guardadas enviadas para a loja!'); setTimeout(carregarExtrato, 2000); }
}


// ===================== Viagem: transição entre paradas e acerto com o caixa =====================
function registrarNaViagem(p, tipoAcao) {
  const v = lerJson(CHAVE_VIAGEM(), []);
  if (!v.some(x => x.id === p.id)) {
    v.push({ id: p.id, numero: p.numeroPedido || p.id.slice(0, 4), nome: String(p.clienteNome || '').split(/\s+/)[0], forma: p.formaPagamento || '', valor: Number(p.totalCentavos) || 0, pago: pago(p), resultado: tipoAcao });
    gravarJson(CHAVE_VIAGEM(), v);
  }
}

function bipe(vezes = 2) {
  // 🔊 Som ligado por padrão (20/12/2026): o motoboy só desliga/liga de novo no botão do topo
  if (!somLigado('motoboy')) { try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch (_) {} return; }
  try {
    const ctx = contextoSom();
    if (ctx.state !== 'running') ctx.resume();
    for (let i = 0; i < vezes; i++) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880 + i * 220; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.25, ctx.currentTime + i * 0.18);
      o.start(ctx.currentTime + i * 0.18); o.stop(ctx.currentTime + i * 0.18 + 0.12);
    }
    if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
  } catch (_) {}
}

function aposBaixa(feito) {
  const restantes = ordemRota.map(id => minhasEntregas.find(p => p.id === id)).filter(p => p && p.id !== feito.id);
  bipe(restantes.length ? 2 : 3);
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay mb-transicao';
  if (restantes.length) {
    const prox = restantes[0];
    const url = prox.destinoCoords
      ? `https://www.google.com/maps/dir/?api=1&travelmode=two-wheeler&destination=${prox.destinoCoords.lat},${prox.destinoCoords.lng}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(prox.enderecoTexto || '')}`;
    overlay.innerHTML = `
      <div class="card mb-transicao-card">
        <p class="mb-transicao-ok">✅ Parada concluída!</p>
        <p>Próxima: <strong>#${esc(prox.numeroPedido || prox.id.slice(0, 4))} · ${esc(String(prox.clienteNome || '').split(/\s+/)[0])}</strong><br/><small>${esc(prox.enderecoPartes && prox.enderecoPartes.bairro ? prox.enderecoPartes.bairro : prox.enderecoTexto || '')}</small></p>
        <a class="btn-primary mb-botao-gigante" href="${url}" target="_blank" rel="noopener" data-ir data-aviso-externo="Google Maps">🧭 Ir para a próxima parada</a>
        <button class="btn-outline-sm" type="button" data-fechar style="width:100%; margin-top:8px;">Ver no painel</button>
      </div>`;
  } else {
    const v = lerJson(CHAVE_VIAGEM(), []);
    const soma = (f) => v.filter(f).reduce((a, x) => a + x.valor, 0);
    const dinheiro = soma(x => x.resultado === 'concluido' && !x.pago && x.forma === 'dinheiro');
    const cartao = soma(x => x.resultado === 'concluido' && !x.pago && /cartao/.test(x.forma));
    const jaPago = soma(x => x.resultado === 'concluido' && x.pago);
    const pixConferir = soma(x => x.resultado === 'concluido' && !x.pago && x.forma === 'pix');
    const voltar = v.filter(x => x.resultado !== 'concluido');
    overlay.innerHTML = `
      <div class="card mb-transicao-card">
        <p class="mb-transicao-ok">🏁 Viagem encerrada!</p>
        <strong>Acerto com o caixa</strong>
        <div class="mb-bag-total"><span>💵 Dinheiro recebido</span><strong>${formatarCentavos(dinheiro)}</strong></div>
        <div class="mb-bag-total"><span>💳 Na maquininha</span><strong>${formatarCentavos(cartao)}</strong></div>
        <div class="mb-bag-total"><span>✅ Já pago</span><strong>${formatarCentavos(jaPago)}</strong></div>
        ${pixConferir ? `<div class="mb-bag-total"><span>💠 Pix a confirmar com a loja</span><strong>${formatarCentavos(pixConferir)}</strong></div>` : ''}
        ${voltar.length ? `<p class="mb-cobrar" style="margin-top:6px;">⚠ Volte com ${voltar.length} pedido(s) com problema: ${voltar.map(x => '#' + esc(x.numero)).join(', ')}</p>` : ''}
        <div class="gc-dica" style="margin-top:6px;">${v.map(x => `#${esc(x.numero)} ${esc(x.nome)} · ${x.resultado === 'concluido' ? formatarCentavos(x.valor) + ' ' + esc(FORMA[x.forma] || x.forma) + (x.pago ? ' (pago)' : '') : 'ocorrência'}`).join('<br/>')}</div>
        <button class="btn-primary mb-botao-gigante" type="button" data-acertado>🧾 Encerrar turno e acertar no caixa</button>
        <p class="gc-dica" style="margin-top:6px;">O dinheiro só entra na gaveta quando o caixa conferir o acerto. Sem encerrar, ele continua pendente no seu nome.</p>
      </div>`;
  }
  document.body.appendChild(overlay);
  overlay.querySelector('[data-fechar]')?.addEventListener('click', () => overlay.remove());
  overlay.querySelector('[data-ir]')?.addEventListener('click', () => setTimeout(() => overlay.remove(), 300));
  overlay.querySelector('[data-acertado]')?.addEventListener('click', async (ev) => {
    // v298: o botão faz o acerto de verdade (encerra o turno e avisa o caixa), não só fecha a tela.
    const btn = ev.currentTarget; btn.disabled = true; btn.textContent = 'Avisando o caixa...';
    try {
      let caixas = [];
      try { caixas = (await chamarTurno('caixas')).caixas || []; } catch (_) { caixas = []; }
      if (caixas.length) {
        const r = await janelaEntregaCaixa(caixas, extratoAtual || { dinheiroRecebidoCentavos: dinheiro, cartaoCentavos: cartao, fundoTrocoCentavos: 0 });
        if (!r) { btn.disabled = false; btn.textContent = '🧾 Encerrar turno e acertar no caixa'; return; }
        extratoAtual = await chamarTurno('encerrar', { caixaTurnoId: r.turnoId, dinheiroCentavos: r.dinheiroCentavos, cartaoCentavos: r.cartaoCentavos });
      } else {
        extratoAtual = await chamarTurno('encerrar');
      }
      gravarJson(CHAVE_VIAGEM(), []); overlay.remove();
      showToast('🧾 Turno encerrado. Entregue o dinheiro no caixa: ele confere e o valor entra na gaveta.', 7000);
      mostrarAbaMotoboy('acerto');
    } catch (err) {
      btn.disabled = false; btn.textContent = '🧾 Encerrar turno e acertar no caixa';
      showToast(err.message || 'Não deu para encerrar agora. O dinheiro continua pendente no seu nome.', 6000);
    }
  });
}


// ===================== Placar de ganhos e fechamento do turno =====================
let turnoEncerrado = false;
let extratoAtual = null;
const CHAVE_OLHO = 'motoboy_ocultar_valores';
const ocultar = () => { try { return localStorage.getItem(CHAVE_OLHO) === '1'; } catch (_) { return false; } };
const val = (c) => (ocultar() ? 'R$ •••••' : formatarCentavos(c));

async function chamarTurno(acao, extra = {}) {
  const u = auth.currentUser;
  const r = await fetch('/api/motoboy/turno', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...extra, acao }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const err = new Error(d.erro || 'Não foi possível carregar.'); err.dados = d; throw err; }
  return d;
}

// 🟢 O caixa está ativo? (pedido do dono, 21/12/2026): a tela do caixa (PDV ou painel com o caixa aberto) dá sinal a cada minuto.
// Ativo = deu sinal nos últimos 3 min. Servidor antigo (sem a informação) não mostra nada.
export function statusCaixaHtml(c) {
  if (!c || typeof c.ativo !== 'boolean') return '';
  if (c.ativo) return '<em class="mb-cx-st on">🟢 Caixa ativo agora</em>';
  const m = Number(c.vivoMin);
  const quando = c.vivoMin === null || c.vivoMin === undefined || !Number.isFinite(m) ? 'sem sinal da tela do caixa'
    : m < 60 ? `tela do caixa fechada há ${m} min` : `tela do caixa fechada há ${Math.floor(m / 60)} h`;
  return `<em class="mb-cx-st off">⚪ ${quando}</em>`;
}
const caixaParado = (c) => c && c.ativo === false;
const confirmarCaixaParado = (c) => !caixaParado(c) || confirm(`O ${c.nome}${c.operadorNome ? ` (${c.operadorNome})` : ''} não está com a tela do caixa aberta agora: ninguém vai ver o seu aviso até alguém abrir o caixa. Entregar nele mesmo assim?`);
// 🏧 Em qual caixa ele vai entregar o dinheiro (20/12/2026): janela com um botão grande por caixa aberto.
// Devolve o turnoId escolhido, ou null se ele fechou a janela.
function escolherCaixa(caixas, titulo = 'Em qual caixa você vai entregar o dinheiro?') {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.innerHTML = `<div class="card gc-form mb-cx-janela" role="dialog" aria-modal="true" aria-labelledby="mb-cx-tit">
      <h3 id="mb-cx-tit">🏧 ${esc(titulo)}</h3>
      <p class="gc-dica">A loja tem mais de um caixa aberto. Toque no caixa onde você vai entregar o dinheiro.</p>
      <div class="mb-cx-lista">${caixas.map(c => `<button type="button" class="mb-cx-op" data-turno="${esc(c.turnoId)}"><b>${esc(c.nome)}</b>${c.operadorNome ? `<small>com ${esc(c.operadorNome)}</small>` : ''}${statusCaixaHtml(c)}</button>`).join('')}</div>
      <button type="button" class="btn-outline-sm" data-cancelar style="width:100%;">Cancelar</button>
    </div>`;
    document.body.appendChild(ov);
    const fim = (v) => { ov.remove(); resolve(v); };
    ov.querySelectorAll('[data-turno]').forEach(b => { b.onclick = () => { if (confirmarCaixaParado(caixas.find(c => c.turnoId === b.dataset.turno))) fim(b.dataset.turno); }; });
    ov.querySelector('[data-cancelar]').onclick = () => fim(null);
    ov.onclick = (ev) => { if (ev.target === ov) fim(null); };
  });
}

// 🧾 Encerrar o turno (20/12/2026): ele escolhe o caixa aberto pelo nome ("CX2 · Clea") e diz quanto vai entregar
// em dinheiro e em comprovantes da maquininha. O caixa escolhido recebe o aviso e responde se confere.
// Devolve { turnoId, dinheiroCentavos, cartaoCentavos } ou null se ele cancelou.
const lerReais = (v) => { const t = String(v || '').replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'); const n = Math.round(Number(t) * 100); return Number.isFinite(n) && n >= 0 ? n : null; };
const reaisCampo = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');

// v303: conta aberta do encerramento — cada parcela nomeada com os pedidos que somam.
// Antes: "Entregue R$ 0,00 em dinheiro + R$ 74,80 em comprovantes" sem dizer de onde vinha
// (era pedido antigo no cartão, ainda sem acerto, somado junto com o turno de hoje).
export function contaEntregaCaixaHtml(e) {
  const det = Array.isArray(e && e.entregaDetalhe) ? e.entregaDetalhe : [];
  const dia = (c) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(c.dia || c.em || '')); return m ? `${m[3]}/${m[2]}` : ''; };
  const lista = (campo) => det.filter(c => Number(c[campo]) > 0)
    .map(c => `#${c.numero ?? ''}${dia(c) ? ` (${dia(c)})` : ''} ${formatarCentavos(c[campo])}`).join(' · ');
  const linha = (rotulo, centavos, campo, nota) => `<div class="mb-bag-linha"><span>${rotulo}${campo && lista(campo) ? `<br><small>${esc(lista(campo))}</small>` : ''}${nota ? `<br><small>${nota}</small>` : ''}</span><strong>${formatarCentavos(centavos)}</strong></div>`;
  const din = Number(e && e.dinheiroRecebidoCentavos) || 0;
  const troco = Number(e && e.fundoTrocoCentavos) || 0;
  const cart = Number(e && e.cartaoCentavos) || 0;
  const pixPend = Number(e && e.pixPendenteCentavos) || 0;
  const online = Number(e && e.onlineCentavos) || 0;
  return `<div class="mb-conta-entrega">
    ${linha('💵 Dinheiro dos clientes (entregar)', din, 'dinheiroCentavos', din ? '' : 'Nenhum pedido em dinheiro pendente.')}
    ${troco ? linha('💵 Troco levado (volta para a loja)', troco, null, '') : ''}
    ${linha('💳 Maquininha — comprovantes de cartão (entregar)', cart, 'cartaoCentavos', cart ? 'Pedido antigo sem acerto entra aqui com o dia dele.' : 'Nenhum pedido na maquininha pendente.')}
    ${pixPend ? linha('💠 Pix ainda não confirmado pelo banco', pixPend, 'pixPendenteCentavos', 'Não é dinheiro para entregar: a loja confere no extrato.') : ''}
    ${online ? linha('✅ Pix/cartão online já pago na conta da loja', online, 'onlineCentavos', 'Já caiu na loja: não entrega nada disso.') : ''}
  </div>`;
}
export function janelaEntregaCaixa(caixas, e) {
  return new Promise((resolve) => {
    const din = (Number(e && e.dinheiroRecebidoCentavos) || 0) + (Number(e && e.fundoTrocoCentavos) || 0);
    const cart = Number(e && e.cartaoCentavos) || 0;
    let escolhido = caixas.length === 1 ? caixas[0].turnoId : null;
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.innerHTML = `<div class="card gc-form mb-cx-janela" role="dialog" aria-modal="true" aria-labelledby="mb-ent-tit">
      <h3 id="mb-ent-tit">🧾 Encerrar e entregar no caixa</h3>
      <p class="gc-dica">${caixas.length > 1 ? 'Toque no caixa onde você vai entregar.' : 'Caixa aberto agora:'}</p>
      <div class="mb-cx-lista">${caixas.map(c => `<button type="button" class="mb-cx-op ac-cx-op${c.turnoId === escolhido ? ' ativo' : ''}" data-turno="${esc(c.turnoId)}" aria-pressed="${c.turnoId === escolhido}"><b>${esc(c.nome)}</b>${c.operadorNome ? `<small>${esc(c.operadorNome)}</small>` : ''}${statusCaixaHtml(c)}</button>`).join('')}</div>
      <label class="mb-ent-campo">💵 Entregar em dinheiro (R$)
        <input data-din inputmode="decimal" autocomplete="off" value="${reaisCampo(din)}" /></label>
      <small class="gc-dica">Dinheiro dos clientes ${formatarCentavos(Number(e && e.dinheiroRecebidoCentavos) || 0)}${Number(e && e.fundoTrocoCentavos) ? ` + troco levado ${formatarCentavos(e.fundoTrocoCentavos)}` : ''}.</small>
      <label class="mb-ent-campo">💳 Entregar em comprovantes da maquininha (R$)
        <input data-cart inputmode="decimal" autocomplete="off" value="${reaisCampo(cart)}" /></label>
      <small class="gc-dica">${cart ? 'Confira os pedidos na conta abaixo — pedido antigo sem acerto aparece com o dia dele.' : 'Nenhum pedido na maquininha pendente.'}</small>
      ${contaEntregaCaixaHtml(e)}
      <p class="mb-ent-erro" data-erro role="alert" hidden></p>
      <button type="button" class="btn-primary" data-ok style="width:100%;">🧾 Encerrar e avisar o caixa</button>
      <button type="button" class="btn-outline-sm" data-cancelar style="width:100%; margin-top:6px;">Cancelar</button>
    </div>`;
    document.body.appendChild(ov);
    const fim = (v) => { ov.remove(); resolve(v); };
    const erro = (t) => { const el = ov.querySelector('[data-erro]'); el.textContent = t; el.hidden = !t; };
    ov.querySelectorAll('[data-turno]').forEach(b => { b.onclick = () => {
      escolhido = b.dataset.turno;
      ov.querySelectorAll('[data-turno]').forEach(x => { x.classList.toggle('ativo', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      erro('');
    }; });
    ov.querySelector('[data-ok]').onclick = () => {
      if (!escolhido) return erro('Toque no caixa onde você vai entregar.');
      const d = lerReais(ov.querySelector('[data-din]').value), c = lerReais(ov.querySelector('[data-cart]').value || '0');
      if (d === null || c === null) return erro('Confira os valores (ex.: 132,00).');
      if (!confirmarCaixaParado(caixas.find(x => x.turnoId === escolhido))) return;
      fim({ turnoId: escolhido, dinheiroCentavos: d, cartaoCentavos: c });
    };
    ov.querySelector('[data-cancelar]').onclick = () => fim(null);
    ov.onclick = (ev) => { if (ev.target === ov) fim(null); };
  });
}

// 💵 Troco levado: o balcão grava um espelho no cadastro do entregador; aqui o card atualiza na hora
let pararTroco = null;
let trocoAoVivo = null;   // centavos, ou null enquanto não chegou nada
let trocoMarca = null;
function escutarTrocoLevado(uid) {
  if (pararTroco) { try { pararTroco(); } catch (_) {} }
  trocoMarca = null;
  pararTroco = onSnapshot(doc(db, 'lojas', AppState.lojaId, 'entregadores', uid), (snap) => {
    if (!snap.exists()) return;
    const d = snap.data();
    const marca = d.trocoAtualizadoEm && d.trocoAtualizadoEm.toMillis ? d.trocoAtualizadoEm.toMillis() : 0;
    const novo = Number(d.trocoLevadoCentavos) || 0;
    const mudou = trocoMarca !== null && marca && marca !== trocoMarca;
    const antes = trocoAoVivo;
    trocoMarca = marca;
    trocoAoVivo = marca ? novo : null;
    if (mudou) {
      if (novo > (antes || 0)) { showToast(`💵 A loja te passou ${formatarCentavos(novo - (antes || 0))} de troco. Total com você: ${formatarCentavos(novo)}.`, 5000); try { navigator.vibrate && navigator.vibrate([100, 60, 100]); } catch (_) {} }
      carregarExtrato();
    }
    if (extratoAtual) desenharPlacar();
    // Ainda na loja esperando o troco: a trava do "Iniciar rota" libera na hora
    if (mudou && minhasEntregas.some(aindaNaLoja)) { assinaturaTela = ''; processarEntregas(uid); }
  }, () => {});
}

// 💵 Troco: quanto cada pedido precisa, quanto a loja já passou e quanto falta para poder sair
function trocoDoPedido(p) {
  return p && p.formaPagamento === 'dinheiro' && p.trocoParaCentavos > p.totalCentavos && !pago(p) ? p.trocoParaCentavos - p.totalCentavos : 0;
}
function trocoComigo() {
  return trocoAoVivo !== null ? trocoAoVivo : Number(extratoAtual && extratoAtual.fundoTrocoCentavos) || 0;
}
function faltaTroco(lista) {
  const precisa = (lista || []).filter(p => !p.trocoProprio).reduce((a, p) => a + trocoDoPedido(p), 0);
  return Math.max(0, precisa - trocoComigo());
}
async function confirmarTrocoProprio(btn, motoboyUid) {
  const pedidos = minhasEntregas.filter(p => !p.trocoProprio && trocoDoPedido(p));
  const total = pedidos.reduce((a, p) => a + trocoDoPedido(p), 0);
  if (!pedidos.length) return;
  // v301: confirmação na própria tela (o confirm() do navegador some para automação e é ruim de luva).
  // 1º toque arma e mostra o valor; 2º toque confirma. Retorno visual imediato.
  if (btn.dataset.armado !== '1') {
    btn.dataset.armado = '1';
    btn.classList.add('mb-troco-armado');
    btn.textContent = `Toque de novo para confirmar: ${formatarCentavos(total)} com seu dinheiro`;
    try { navigator.vibrate && navigator.vibrate(40); } catch (_) {}
    setTimeout(() => { if (document.body.contains(btn) && btn.dataset.armado === '1') { btn.dataset.armado = ''; btn.classList.remove('mb-troco-armado'); btn.textContent = 'Já estou com o troco (dinheiro meu)'; } }, 6000);
    return;
  }
  btn.dataset.armado = '';
  btn.disabled = true; btn.textContent = '⏳ Salvando...';
  try {
    await Promise.all(pedidos.map(p => updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), { trocoProprio: true, trocoProprioEm: serverTimestamp() })));
    pedidos.forEach(p => { p.trocoProprio = true; });
    showToast('✅ Anotado: troco com você. Pode iniciar a rota.', 4000);
    assinaturaTela = ''; renderizarEntregaAtiva(pedidoEmRotaAtual, motoboyUid);
  } catch (err) {
    console.error(err);
    btn.disabled = false; btn.classList.remove('mb-troco-armado'); btn.textContent = 'Já estou com o troco (dinheiro meu)';
    showToast(navigator.onLine ? 'Não foi possível salvar. Tente de novo.' : '📵 Sem internet para confirmar o troco.', 5000);
  }
}

let ultimoFundoExtrato = null;
async function carregarExtrato() {
  if (!auth.currentUser || !navigator.onLine) return;
  try {
    extratoAtual = await chamarTurno('extrato'); desenharPlacar();
    // v301: caixa mandou troco para dono/frota (sem espelho em entregadores): libera a trava ao vivo
    const fundo = Number(extratoAtual && extratoAtual.fundoTrocoCentavos) || 0;
    if (ultimoFundoExtrato !== null && fundo !== ultimoFundoExtrato && minhasEntregas.some(aindaNaLoja)) { assinaturaTela = ''; if (auth.currentUser) processarEntregas(auth.currentUser.uid); }
    ultimoFundoExtrato = fundo;
  } catch (_) {}
}
// Esperando troco ainda na loja: confere o extrato a cada 15 s para a trava liberar sozinha
setInterval(() => { if (minhasEntregas.some(aindaNaLoja) && faltaTroco(minhasEntregas) > 0) carregarExtrato(); }, 15000);

// ⚙️ Ajustes grandes para luva (v299): valores, voz, mapa padrão e ajuda — lembrados no aparelho
const mapaPadrao = () => { try { return localStorage.getItem('motoboy_mapa_padrao') === '3d' ? '3d' : '2d'; } catch (_) { return '2d'; } };
function pintarAjustesMotoboy() {
  const olho = document.getElementById('mb-olho-topo');
  if (olho) olho.textContent = ocultar() ? '👁 Mostrar valores' : '🙈 Esconder valores';
  const voz = document.getElementById('mb-voz-ajuste');
  if (voz) voz.textContent = lerJson('motoboy_voz', true) ? '🔊 Voz ligada' : '🔇 Voz desligada';
  const mapa = document.getElementById('mb-mapa-ajuste');
  if (mapa) mapa.textContent = mapaPadrao() === '3d' ? '🗺️ Mapa padrão: 3D' : '🗺️ Mapa padrão: 2D';
}
function ligarAjustesMotoboy() {
  pintarAjustesMotoboy();
  const olho = document.getElementById('mb-olho-topo');
  if (olho) olho.onclick = () => { try { localStorage.setItem(CHAVE_OLHO, ocultar() ? '0' : '1'); } catch (_) {} pintarAjustesMotoboy(); desenharPlacar(); assinaturaTela = ''; };
  const voz = document.getElementById('mb-voz-ajuste');
  if (voz) voz.onclick = () => { gravarJson('motoboy_voz', !lerJson('motoboy_voz', true)); pintarAjustesMotoboy(); showToast(lerJson('motoboy_voz', true) ? '🔊 Voz da navegação ligada' : '🔇 Voz da navegação desligada'); };
  const mapa = document.getElementById('mb-mapa-ajuste');
  if (mapa) mapa.onclick = () => { try { localStorage.setItem('motoboy_mapa_padrao', mapaPadrao() === '3d' ? '2d' : '3d'); } catch (_) {} pintarAjustesMotoboy(); showToast(mapaPadrao() === '3d' ? '🗺️ O mapa vai abrir em 3D' : '🗺️ O mapa vai abrir em 2D'); };
  const ajuda = document.getElementById('mb-ajuda-btn');
  if (ajuda) ajuda.onclick = () => {
    const box = document.getElementById('mb-ajuda');
    if (box) { box.innerHTML = ajudaHtml(AppState.lojaDados.nome); box.querySelector('[data-ajuda-voltar]').onclick = () => mostrarAbaMotoboy('fila'); }
    mostrarAbaMotoboy('ajuda');
  };
  if (!window.__dpMetaMotoboy) { window.__dpMetaMotoboy = true; document.addEventListener('dp:meta-motoboy', () => desenharPlacar()); }
}

function desenharPlacar() {
  const box = document.getElementById('mb-placar');
  const e = extratoAtual;
  // 💰 Topo da tela: dinheiro recebido dos clientes no turno (atualiza ~3 s depois de cada entrega)
  const recEl = document.getElementById('mb-recebido-valor');
  if (recEl && e) recEl.textContent = val(Number(e.dinheiroRecebidoCentavos) || 0);
  desenharHoje(document.getElementById('mb-hoje'), e, val);
  const faixa = document.getElementById('mb-ganhos-faixa');
  if (faixa && e) {
    const entreguesHoje = e.entregasHoje ?? e.entregas ?? 0;
    let metaPessoalFaixa = 0, metaTipoFaixa = 'entregas';
    try { metaPessoalFaixa = Math.max(0, Math.round(Number(localStorage.getItem('motoboy_meta_pessoal')) || 0)); metaTipoFaixa = localStorage.getItem('motoboy_meta_tipo') === 'valor' ? 'valor' : 'entregas'; } catch (_) {}
    const metaFaixa = Number(e.meta) || metaPessoalFaixa;
    const metaValorFaixa = !Number(e.meta) && metaTipoFaixa === 'valor';
    const feitoFaixa = metaValorFaixa ? (Number(e.ganhosHojeCentavos) || 0) : entreguesHoje;
    const pctFaixa = metaFaixa ? Math.min(100, Math.round((feitoFaixa / metaFaixa) * 100)) : 0;
    faixa.innerHTML = `💰 Ganhos de hoje: <strong>${val(Number(e.ganhosHojeCentavos) || 0)}</strong> · ${entreguesHoje} entrega${entreguesHoje === 1 ? '' : 's'}${metaFaixa ? ` · 🎯 Meta ${metaValorFaixa ? `${val(feitoFaixa)}/${val(metaFaixa)}` : `${entreguesHoje}/${metaFaixa}`}${feitoFaixa >= metaFaixa ? ' 🎉' : ''}<span class="mb-meta-mini" role="progressbar" aria-valuenow="${pctFaixa}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pctFaixa}%"></i></span>` : ''} <span aria-hidden="true">›</span>`;
    faixa.classList.remove('hidden');
    faixa.onclick = () => mostrarAbaMotoboy('hoje');
  }
  if (!box || !e) return;
  const eraEncerrado = turnoEncerrado;
  turnoEncerrado = e.status === 'aguardando_acerto';
  if (eraEncerrado !== turnoEncerrado) assinaturaTela = ''; // redesenha a fila (trava/destrava "Pegar entrega")
  const hojeQtd = e.entregasHoje ?? e.entregas;
  const pct = e.meta ? Math.min(100, Math.round((hojeQtd / e.meta) * 100)) : 0;
  const quando = (t) => (t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  // Troco levado: o espelho em tempo real vale mais que o extrato (que atualiza a cada poucos minutos)
  const troco = trocoAoVivo !== null ? trocoAoVivo : (Number(e.fundoTrocoCentavos) || 0);
  const rua = Number(e.dinheiroRecebidoCentavos) || 0;
  // ⏳ Corridas esperando acerto: desde quando (para cobrar a loja sabendo o valor certo)
  const datas = (e.corridas || []).map(c => new Date(c.em).getTime()).filter(Boolean);
  const desde = datas.length ? Math.min(...datas) : 0;
  const somaCorridas = (e.corridas || []).reduce((a, c) => a + (Number(c.repasseCentavos) || 0), 0);
  const atrasado = desde && Date.now() - desde > 20 * 3600000;
  const avisoAcerto = datas.length ? `<div class="mb-acerto-pendente${atrasado ? ' atrasado' : ''}">⏳ <strong>${datas.length} corrida${datas.length > 1 ? 's' : ''} esperando acerto</strong> desde ${quando(desde)} · ${val(somaCorridas)}
      <small>${atrasado ? 'Já passou de um dia: peça ao caixa para fazer o seu acerto. O valor de cada corrida está na lista abaixo.' : 'O caixa confere e acerta no fim do turno.'}</small></div>` : '';
  const an = e.antigas && e.antigas.qtd ? e.antigas : null;
  const avisoAntigas = an ? `<div class="mb-acerto-pendente atrasado">🕰 <strong>${an.qtd} corrida${an.qtd > 1 ? 's' : ''} com mais de 45 dias sem acerto</strong> · ${val(an.centavos)}
      <small>Elas não entram na conta sozinhas. Peça à loja para incluir no seu acerto (ou confirmar que já te pagou).</small></div>` : '';
  // 💰 Ganho já acertado que a loja ainda vai pagar: o dinheiro não sumiu, está guardado
  const guardado = Number(e.aPagarCentavos) || 0;
  const FREQ_TXT = { dia: 'todo dia', semana: 'toda semana', quinzena: 'a cada 15 dias', mes: 'a cada 30 dias' };
  const comb = { freq: e.freqPagamento, formaPagamento: e.formaPagamento, diaSemana: e.diaSemana, diaMes: e.diaMes, ultimoPagamentoEm: e.ultimoPagamentoEm, cicloDesdeEm: e.cicloDesdeEm };
  const avisoGuardado = guardado > 0 ? `<div class="mb-guardado-box">💰 <strong>Já acertado, falta a loja pagar: ${val(guardado)}</strong>
      <small>${e.freqPagamento ? `A loja paga ${textoCombinado(comb)}.` : 'Combine com a loja o dia do pagamento.'} Essas corridas saíram da lista porque o dinheiro dos clientes já foi devolvido.</small>
      ${(e.guardadoLista || []).length ? (e.guardadoLista || []).map(l => `<div class="mb-bag-linha"><span>Acerto de ${quando(l.em)}${l.entregas ? ` · ${l.entregas} entrega${l.entregas > 1 ? 's' : ''}` : ''}</span><strong>${val(l.valorCentavos)}</strong></div>`).join('') : ''}
    </div>` : '';
  // 💸 Vale (adiantamento) que ele ainda deve: a loja desconta do próximo pagamento
  const vale = Math.max(0, Number(e.valeCentavos) || 0);
  const avisoVale = vale > 0 ? `<div class="mb-guardado-box mb-vale-box">💸 <strong>Vale a descontar: ${val(vale)}</strong>
      <small>A loja te adiantou esse valor. Ele sai sozinho do próximo pagamento${guardado > 0 ? `: do guardado de ${val(guardado)}, você recebe ${val(Math.max(0, guardado - vale))}` : ''}.</small></div>` : '';
  // 📅 Próximo pagamento combinado com a loja (forma e dia)
  const proxPag = e.freqPagamento && (e.ultimoPagamentoEm || e.cicloDesdeEm) ? proximoVencimento(comb) : null;
  const hojeMN = new Date(); hojeMN.setHours(0, 0, 0, 0);
  const avisoProximo = e.freqPagamento ? `<div class="mb-prox-pag">📅 <span><strong>${proxPag ? (proxPag < hojeMN ? `Pagamento previsto: ${dataComDia(proxPag)}` : proxPag.getTime() === hojeMN.getTime() ? 'Hoje é dia de receber' : `Próximo pagamento: ${dataComDia(proxPag)}`) : 'Pagamento combinado'}${e.formaPagamento ? ` · por ${FORMAS[e.formaPagamento].replace(/^\S+\s/, '')}` : ''}</strong>
      <small>Combinado com a loja: ${textoCombinado(comb)}.${e.formaPagamento === 'pix' && !e.chavePix && !e.chavePixCombinada ? ' Cadastre sua chave Pix no menu para receber.' : ''}</small></span></div>` : '';
  const pendenteAcerto = Math.max(0, Number(e.receberCentavos) || 0);
  const guardadoLiquido = Math.max(0, guardado - vale);
  const receberAgora = pendenteAcerto + guardadoLiquido;
  box.innerHTML = `
    ${avisoAntigas}
    ${atrasado ? avisoAcerto : ''}
    <div class="mb-acerto-simples">
      <div class="mb-acerto-hero">
        <small>💰 Você ainda tem para receber no acerto</small>
        <strong>${val(pendenteAcerto)}</strong>
        <span>${e.entregas} entrega${e.entregas === 1 ? '' : 's'} sem acerto (período pendente) · ganhos de hoje ${val(Number(e.ganhosHojeCentavos) || 0)}</span>
        <button class="btn-outline-sm mb-ajuste-grande" type="button" data-olho title="Esconder/mostrar valores">${ocultar() ? '👁 Mostrar valores' : '🙈 Esconder valores'}</button>
      </div>
      ${guardado > 0 ? `<div class="mb-acerto-guardado">
        <small>💰 Já acertado, guardado para a loja pagar</small>
        <strong>${val(guardadoLiquido)}</strong>
        <span>${e.freqPagamento ? `Cai ${textoCombinado(comb)}${proxPag ? ` · próximo pagamento ${dataComDia(proxPag)}` : ' · combine a próxima data com a loja'}` : 'Combine com a loja o dia do pagamento.'}${vale > 0 ? ` · 💸 já descontado o vale de ${val(vale)}` : ''}</span>
      </div>` : ''}
      <div class="mb-acerto-entregar">
        <small>🏧 A entregar no caixa (pendente)</small>
        <strong>${val(rua + troco)}</strong>
        <span>${val(rua)} dos clientes + ${val(troco)} de troco</span>
      </div>
      ${avisoProximo || (guardado > 0 ? `<div class="mb-prox-pag">📅 <span><strong>${val(guardado)} já acertado, guardado para a loja pagar</strong><small>Combine com a loja o dia do pagamento.</small></span></div>` : '')}
      ${e.chuvaAtiva ? '<div class="mb-placar-dados"><span>🌧 Adicional de chuva ligado</span></div>' : ''}
      <details class="mb-extrato"><summary>Ver os detalhes da conta</summary>
        <div class="mb-bag-linha"><span>Diária</span><strong>${val(e.diariaCentavos)}</strong></div>
        <div class="mb-bag-linha"><span>Corridas sem acerto, período pendente (${e.entregas})</span><strong>${val(e.somaCorridasCentavos)}</strong></div>
        ${e.bonusCentavos ? `<div class="mb-bag-linha"><span>Bônus da meta</span><strong>${val(e.bonusCentavos)}</strong></div>` : ''}
        ${guardado > 0 ? `<div class="mb-bag-linha"><span>Já acertado, guardado</span><strong>${val(guardado)}</strong></div>` : ''}
        ${vale > 0 ? `<div class="mb-bag-linha"><span>Vale a descontar</span><strong>− ${val(vale)}</strong></div>` : ''}
        <div class="mb-bag-linha"><span><strong>Total geral a receber (pendente + guardado)</strong></span><strong>${val(receberAgora)}</strong></div>
        ${(e.guardadoLista || []).length ? (e.guardadoLista || []).map(l => `<div class="mb-bag-linha"><span>Acerto guardado de ${quando(l.em)}${l.entregas ? ` · ${l.entregas} entrega${l.entregas > 1 ? 's' : ''}` : ''}</span><strong>${val(l.valorCentavos)}</strong></div>`).join('') : ''}
        ${datas.length && !atrasado ? `<p class="gc-dica">⏳ ${datas.length} corrida${datas.length > 1 ? 's' : ''} esperando acerto desde ${quando(desde)}. O caixa confere no fim do turno.</p>` : ''}
      </details>
    </div>
    <details class="mb-extrato"><summary>Minhas corridas a receber (${e.corridas.length})</summary>
      ${e.corridas.length ? e.corridas.map(c => `<div class="mb-corrida">
        <div class="mb-bag-linha"><span>${quando(c.em)} · <strong>#${esc(c.numero || '')}</strong> ${esc(c.bairro || '')}</span><span class="mb-mais">${c.cancelado ? '⚠ Cancelado em rota ' : c.ocorrencia ? '↩️ Cliente não recebeu ' : ''}${c.subsidio ? '🎁' : '💵'} + ${val(c.repasseCentavos)}${c.chuva ? ' 🌧' : ''}${c.parada ? ' <small>(parada extra)</small>' : ''}</span></div>
        ${c.disputa ? `<small class="mb-disputa">⚠️ Divergência enviada: “${esc(c.divergencia || '')}”. O balcão vai conferir.</small>` : `<button class="mb-link" type="button" data-divergencia="${esc(c.id)}">Reportar divergência</button>`}
      </div>`).join('') : '<p class="gc-dica">Nenhuma corrida para receber.</p>'}
      <p class="gc-dica" style="margin-top:6px;">💵 = taxa de entrega · 🎁 = frete grátis pago pela loja · 🌧 = adicional</p>
    </details>
    ${e.ultimoAcerto && e.ultimoAcerto.caixaNome ? `<div class="mb-ult-acerto">✅ Último acerto: ${e.ultimoAcerto.devolveuCentavos ? `${val(e.ultimoAcerto.devolveuCentavos)} entregue no ` : 'feito no '}<strong>${esc(e.ultimoAcerto.caixaNome)}</strong>${e.ultimoAcerto.porNome ? `, conferido por ${esc(e.ultimoAcerto.porNome)}` : ''} · ${quando(e.ultimoAcerto.em)}</div>` : ''}
    ${htmlHistoricoPago(e, val)}
    <details class="mb-extrato"><summary>📲 Minha chave Pix ${e.chavePix ? '✔' : '(cadastre)'}</summary>
      <p class="gc-dica">A loja vê a chave na hora de te pagar por Pix.</p>
      <div style="display:flex; gap:6px;"><input data-chave-pix maxlength="80" placeholder="CPF, celular, e-mail ou chave aleatória" value="${esc(e.chavePix || '')}" style="flex:1;" /><button class="btn-outline-sm" type="button" data-salvar-pix>Salvar</button></div>
    </details>
    ${turnoEncerrado
      ? `<div class="mb-encerrado">🧾 <strong>Turno encerrado.</strong> ${e.entregaCaixa ? '' : 'Aguardando o balcão conferir o acerto.'}
          ${htmlEntregaCaixa(e)}
          ${e.caixaEscolhido ? `<div class="mb-cx-escolhido"><span>🏧 Entregar no <strong>${esc(e.caixaEscolhido.nome || 'caixa')}</strong>${e.caixaEscolhido.operadorNome ? ` (com ${esc(e.caixaEscolhido.operadorNome)})` : ''}</span><button type="button" class="mb-link" data-trocar-caixa>Trocar ou corrigir</button></div>` : ''}
          ${comprovanteHtml(e)}
          <button class="btn-primary" type="button" data-reabrir style="width:100%; margin-top:10px;">▶️ Iniciar turno de novo</button>
          <small class="gc-dica">Voltou a trabalhar? Toque acima para pegar entregas. O acerto que falta continua guardado e o caixa acerta tudo junto depois.</small></div>`
      : '<button class="btn-outline-sm" type="button" data-encerrar style="width:100%; margin-top:8px;">🧾 Encerrar meu turno</button>'}`;
  box.querySelector('[data-olho]').onclick = () => { try { localStorage.setItem(CHAVE_OLHO, ocultar() ? '0' : '1'); } catch (_) {} pintarAjustesMotoboy(); desenharPlacar(); };
  box.querySelectorAll('[data-divergencia]').forEach(b => b.onclick = async () => {
    const c = e.corridas.find(x => x.id === b.dataset.divergencia);
    const motivo = prompt(`Corrida #${c ? c.numero || '' : ''}: o que está errado?\n(ex.: o bairro era outro, o valor deveria ser R$ 9,00)`);
    if (!motivo || motivo.trim().length < 3) return;
    b.disabled = true;
    try { extratoAtual = await chamarTurno('divergencia', { pedidoId: b.dataset.divergencia, motivo: motivo.trim() }); desenharPlacar(); showToast('Enviado! O balcão vai conferir antes de te pagar.', 5000); }
    catch (err) { showToast(err.message, 5000); b.disabled = false; }
  });
  const sp = box.querySelector('[data-salvar-pix]');
  if (sp) sp.onclick = async () => {
    sp.disabled = true;
    try { extratoAtual = await chamarTurno('pix', { chavePix: box.querySelector('[data-chave-pix]').value.trim() }); desenharPlacar(); showToast('Chave Pix salva.'); }
    catch (err) { showToast(err.message, 5000); sp.disabled = false; }
  };
  const enc = box.querySelector('[data-encerrar]');
  if (enc) enc.onclick = async () => {
    if (minhasEntregas.length) { showToast('Conclua as entregas em rota antes de encerrar o turno.', 5000); return; }
    enc.disabled = true;
    try {
      // App novo: escolhe o caixa aberto pelo nome e diz quanto entrega em dinheiro e em comprovantes
      let caixas = [];
      try { caixas = (await chamarTurno('caixas')).caixas || []; } catch (_) { caixas = []; }
      if (caixas.length) {
        const r = await janelaEntregaCaixa(caixas, e);
        if (!r) { enc.disabled = false; return; }
        extratoAtual = await chamarTurno('encerrar', { caixaTurnoId: r.turnoId, dinheiroCentavos: r.dinheiroCentavos, cartaoCentavos: r.cartaoCentavos });
        desenharPlacar();
        const cx = extratoAtual.caixaEscolhido;
        showToast(`Turno encerrado. O ${cx ? cx.nome : 'caixa'} recebeu o aviso: entregue o dinheiro e os comprovantes lá.`, 7000);
        return;
      }
      if (!confirm('Encerrar o turno? Nenhum caixa está aberto agora: passe no balcão para o acerto.')) { enc.disabled = false; return; }
      try { extratoAtual = await chamarTurno('encerrar'); }
      catch (err) {
        // 2 ou mais caixas abertos: ele escolhe em qual vai entregar o dinheiro
        if (!(err.dados && err.dados.codigo === 'escolherCaixa')) throw err;
        const turno = await escolherCaixa(err.dados.caixas || []);
        if (!turno) { enc.disabled = false; return; }
        extratoAtual = await chamarTurno('encerrar', { caixaTurnoId: turno });
      }
      desenharPlacar();
      const cx = extratoAtual.caixaEscolhido;
      showToast(cx ? `Turno encerrado. Entregue o dinheiro no ${cx.nome}${cx.operadorNome ? ` (com ${cx.operadorNome})` : ''}.` : 'Turno encerrado. Passe no balcão para o acerto.', 7000);
    }
    catch (err) { showToast(err.message, 5000); enc.disabled = false; }
  };
  const reab = box.querySelector('[data-reabrir]');
  if (reab) reab.onclick = async () => {
    reab.disabled = true;
    try {
      extratoAtual = await chamarTurno('reabrir');
      desenharPlacar();
      showToast('▶️ Turno iniciado. Você já pode pegar entregas.', 5000);
    } catch (err) { showToast(err.message, 5000); reab.disabled = false; }
  };
  const trocarCx = box.querySelector('[data-trocar-caixa]');
  if (trocarCx) trocarCx.onclick = async () => {
    trocarCx.disabled = true;
    try {
      const { caixas } = await chamarTurno('caixas');
      if (!caixas.length) { showToast('Nenhum caixa aberto agora. Fale com o balcão.', 5000); return; }
      // Trocar o caixa ou corrigir os valores: manda o aviso de novo
      const r = await janelaEntregaCaixa(caixas, e);
      if (!r) return;
      extratoAtual = await chamarTurno('encerrar', { caixaTurnoId: r.turnoId, dinheiroCentavos: r.dinheiroCentavos, cartaoCentavos: r.cartaoCentavos });
      desenharPlacar();
      showToast(`Aviso enviado ao ${extratoAtual.caixaEscolhido ? extratoAtual.caixaEscolhido.nome : 'caixa'}.`, 5000);
    } catch (err) { showToast(err.message, 5000); }
    finally { trocarCx.disabled = false; }
  };
}

// Situação do aviso no caixa: esperando conferir, ou o caixa disse que não confere
function htmlEntregaCaixa(e) {
  const en = e && e.entregaCaixa;
  if (!en) return '';
  const valores = `${formatarCentavos(en.dinheiroCentavos)} em dinheiro${Number(en.cartaoCentavos) ? ` + ${formatarCentavos(en.cartaoCentavos)} em comprovantes da maquininha` : ''}`;
  if (en.status === 'recusado') return `<div class="mb-ent-st recusado">❌ <strong>O ${esc(en.nome || 'caixa')} disse que o valor não confere.</strong>
    <small>Você informou ${valores}.${en.recusa && en.recusa.motivo ? ` Motivo: “${esc(en.recusa.motivo)}”.` : ''} Vá até o balcão para conferir com o supervisor.</small></div>`;
  return `<div class="mb-ent-st">⏳ <strong>Esperando o ${esc(en.nome || 'caixa')}${en.operadorNome ? ` (${esc(en.operadorNome)})` : ''} conferir</strong>
    <small>Entregue ${valores}. O caixa confirma no aparelho dele.</small></div>`;
}

// No acerto: ele devolve todo o dinheiro dos clientes + o troco; o ganho fica guardado até o dia combinado (ou a loja paga na hora)
function comprovanteHtml(e) {
  const devolver = (Number(e.dinheiroRecebidoCentavos) || 0) + (Number(e.fundoTrocoCentavos) || 0);
  return `
    <div class="mb-comprovante">
      <div class="mb-bag-total"><span>Diária</span><strong>${formatarCentavos(e.diariaCentavos)}</strong></div>
      <div class="mb-bag-total"><span>Corridas (${e.entregas})</span><strong>${formatarCentavos(e.somaCorridasCentavos)}</strong></div>
      ${e.bonusCentavos ? `<div class="mb-bag-total"><span>Bônus da meta</span><strong>${formatarCentavos(e.bonusCentavos)}</strong></div>` : ''}
      <div class="mb-bag-total"><span><strong>Seu ganho</strong></span><strong>${formatarCentavos(e.receberCentavos)}</strong></div>
      <div class="mb-bag-total"><span>Dinheiro recebido dos clientes</span><strong>${formatarCentavos(e.dinheiroRecebidoCentavos)}</strong></div>
      ${e.fundoTrocoCentavos ? `<div class="mb-bag-total"><span>+ Troco levado (volta para a loja)</span><strong>${formatarCentavos(e.fundoTrocoCentavos)}</strong></div>` : ''}
      <div class="mb-saldo negativo">Você devolve no caixa <strong>${formatarCentavos(devolver)}</strong></div>
      ${contaEntregaCaixaHtml(e)}
      <p class="gc-dica">Seu ganho é pago no dia combinado com a loja${e.aPagarCentavos ? ` (já guardado: ${formatarCentavos(e.aPagarCentavos)})` : ''}. Se a loja pagar na hora, ela te avisa no acerto.</p>
    </div>`;
}
