// PDV (ponto de venda) do balcão: venda rápida no balcão, pedido por telefone/entrega e cobrança das retiradas.
// Usa o MESMO cardápio/estoque do delivery (publico/cardapio_completo) e o MESMO caixa por turno (turno.js).
// Cada venda vira um pedido (canal 'balcao', origem 'pdv'), então relatórios, fechamento e fidelidade continuam iguais.
// Recibo NÃO FISCAL (controle interno). Sem internet: a venda entra na fila do aparelho e sobe sozinha depois.
// v2: cada aparelho é um terminal (CX1, CX2...) com turno próprio, recibo CX1-000001, modo quiosque (tela cheia travada),
// auditoria imutável no servidor (/api/pdv), vale-troca, cadastro relâmpago (F1), entrada de estoque (F7) e trava por inatividade.
import { db, auth, formatarCentavos, showToast, esc, FIREBASE_CONFIG } from './config.js';
import { signOut } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { AppState } from './router.js';
import { montarItem, opcaoPausada } from './cardapio.js';
import { estoqueAtual, usaGrade, totalGrade, chaveGradeNomes, ehVarejo, textoLoja, valorFreteKm, adicionaisAgora, produtoPausado, produtoOcultoVitrine, rotuloVendaBalcao } from './frete.js';
import { freteVazio, htmlFreteEntrega, ligarFreteEntrega, camposFretePedido, enderecoMudou } from './pdv-frete.js';
import { escutarEstadoCaixa, abrirCaixa, fecharCaixa, lancarMovimento, lerBastao, registrarPassagem, conferirAbertura, registrarDivergenciaAbertura, pinsAbertura } from './turno.js';
import { carimbarPedido, avisarCliente } from './notificar.js';
import { abrirAcertos } from './repasse.js';
import { abrirEquipeAPagar } from './equipe-pagar.js';
import { exigirPro, cadeadoPro, recursoLoja } from './assinatura.js';
import { abrirTrocoMotoboy } from './troco-motoboy.js';
import { ligarAvisosEntrega, abrirHistoricoPagamentos } from './entrega-motoboy.js';
import { somLigado, contextoSom, botaoSom } from './som.js';
import { abrirLeitorCamera, validarCodigoBarras, mensagemCodigoBarras, produtosComCodigoBarras, normalizarCodigoBarras } from './codigo-barras.js';
import { aplicarCorDaTela, limparCorDaTela } from './tema.js';
import { pixLoja, desenharPixLoja } from './pix-loja.js';
import { apiMesa, salaoDaLoja } from './config-salao.js';
import { lojaPedeCpf, lojaEmiteNfce, lerDocumento, ligarMascaraDocumento, mascaraDigitando, blocoFiscal, formatarDocumento, chamarFiscal, TEXTO_STATUS_NOTA } from './fiscal.js';
import { collection, query, where, onSnapshot, doc, setDoc, updateDoc, getDoc, getDocs, serverTimestamp, Timestamp, arrayUnion } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const FORMAS = [
  { id: 'dinheiro', nome: 'Dinheiro', tecla: '1', icone: '💵' },
  { id: 'pix', nome: 'Pix', tecla: '2', icone: '⚡' },
  { id: 'debito', nome: 'Débito', tecla: '3', icone: '💳' },
  { id: 'credito', nome: 'Crédito', tecla: '4', icone: '💳' },
  { id: 'consumo', nome: 'Consumo interno', tecla: '5', icone: '🍽️' }
];
// 📱 Apps de entrega (iFood, 99Food...): o cliente já pagou no app; a loja só faz a entrega
const PLATAFORMAS = [['ifood', 'iFood'], ['99food', '99Food'], ['rappi', 'Rappi'], ['keeta', 'Keeta'], ['aiqfome', 'Aiqfome'], ['anotaai', 'Anota AI'], ['outro', 'Outro app']];
const nomeApp = (p) => (p && p.plataforma && p.plataforma.nome) || 'app de entrega';
const NOME_FORMA = { app: 'App de entrega', dinheiro: 'Dinheiro', pix: 'Pix', debito: 'Débito', credito: 'Crédito', cartao: 'Cartão', cartao_entrega: 'Cartão', misto: 'Misto', consumo: 'Consumo interno', vale: 'Vale-troca' };
const INATIVIDADE_MS = 3 * 60 * 1000;
const KIOSK = 'pdv_kiosk_lock';
const ESTOQUE_BAIXO = 5;

let ctx = null;          // { papel, nome, pedirPin, apiEstoque, aoSair }
let raiz = null;
let produtos = [], categorias = [];
let estado = { caixaAberto: false };
let pedidosAbertos = [];
let avisosMotoboy = null; // 🛵 acertos dos motoboys que escolheram este caixa (entram pelo botão 🔔 Delivery)
let venda = null;
let catAtiva = 'todos';
let destaque = 0;
let ultimoRecibo = null;
let clientes = null;
let modais = [];
let desligar = [];
let terminal = null;          // este aparelho: { id: 'CX1', nome, possuiGavetaDinheiro, principal, ultimoRecibo, exigirPinRemoverItem }
let estadoLoja = { caixaAberto: false }; // publico/estado (turno do caixa principal)
let turnoTerminal = null;     // turno aberto de um caixa extra (CX2, CX3...)
let pararTurnoTerminal = null;
let rascunhoLido = false;
let ultimoNaoAchado = '';
let ultimoUso = Date.now();
let travado = false;
let saidaEsperada = false;    // abrir WhatsApp/impressora tira da tela cheia sem ser fuga

const reais = (c) => formatarCentavos(c);
const ehDono = () => ctx && ctx.papel === 'dono';
// 🔒 Abrir e fechar o caixa é só do operador do caixa (pedido do dono, 20/12/2026): dono e gerente não abrem nem fecham
const soOperadorAbre = () => Boolean(ctx && (ctx.papel === 'dono' || AppState.gerenteLoja === true));
// 🔒 Operador do caixa (21/12/2026): balcão sem ser gerente, com "Balcão entra direto no Modo Caixa" ligado. Não tem "Sair do Modo
// Caixa": só sai com o PIN do gerente ou do dono (o servidor grava a liberação por 4 horas e trava as outras áreas sem ela).
const travadoNoCaixa = () => Boolean(ctx && ctx.papel === 'balcao' && AppState.gerenteLoja !== true && AppState.lojaDados && AppState.lojaDados.balcaoAbreNoCaixa !== false
  && !(Number(AppState.saidaCaixaAteMs) > Date.now()));
const botaoSairPortao = (comTrocar = true) => (travadoNoCaixa()
  ? `${comTrocar ? '<button type="button" class="btn-outline-sm pdv-largo" data-trocar>👥 Trocar operador</button>' : ''}<button type="button" class="pdv-link" data-sair-portao>🔐 Gerente ou dono: liberar a saída do caixa</button>`
  : '<button type="button" class="btn-outline-sm pdv-largo" data-sair-portao>✕ Sair do Modo Caixa</button>');
const MSG_SO_CAIXA = 'O caixa está fechado. Abrir e fechar o caixa é só do operador do caixa (entre com a conta do balcão).';
const filaChave = () => `pdv_fila_offline_${AppState.lojaId}`;
// Fila de vendas sem internet: fica no IndexedDB do aparelho (cabe muito mais que o localStorage), com cópia na memória.
// Aparelho sem IndexedDB (ou com erro): continua no localStorage, como antes. Vendas antigas do localStorage são trazidas.
const lerFilaLS = () => { try { return JSON.parse(localStorage.getItem(filaChave()) || '[]'); } catch (_) { return []; } };
const gravarFilaLS = (f) => { try { localStorage.setItem(filaChave(), JSON.stringify(f)); } catch (_) {} };
let filaMem = null, filaSemIdb = false, filaGravando = Promise.resolve(), idbPromessa = null;
const idb = () => idbPromessa || (idbPromessa = new Promise((ok, erro) => {
  if (!window.indexedDB) return erro(new Error('sem IndexedDB'));
  const r = indexedDB.open('deliverypro-pdv', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('fila');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => erro(r.error);
}));
const idbOp = (modo, fn) => idb().then(d => new Promise((ok, erro) => {
  const tx = d.transaction('fila', modo); const req = fn(tx.objectStore('fila'));
  tx.oncomplete = () => ok(req.result); tx.onerror = tx.onabort = () => erro(tx.error || new Error('IndexedDB'));
}));
const lerFila = () => filaMem || lerFilaLS();
// Grava a fila inteira (em ordem: uma gravação nunca passa na frente da outra). Devolve a promessa da gravação.
function gravarFila(f) {
  if (filaMem === null || filaSemIdb) { if (filaMem !== null) filaMem = f; gravarFilaLS(f); return Promise.resolve(); }
  filaMem = f;
  const chave = filaChave(), copia = JSON.parse(JSON.stringify(f));
  filaGravando = filaGravando.then(() => idbOp('readwrite', s => s.put(copia, chave))).catch((err) => {
    console.error('pdv fila: IndexedDB falhou, usando localStorage', err);
    filaSemIdb = true; gravarFilaLS(filaMem || copia);
  });
  return filaGravando;
}
async function carregarFila() {
  const chave = filaChave();
  try {
    const salvo = await idbOp('readonly', s => s.get(chave));
    if (chave !== filaChave()) return;
    const lista = Array.isArray(salvo) ? salvo : [];
    const ls = lerFilaLS();
    for (const e of ls) if (!lista.some(x => x.id === e.id)) lista.push(e);
    filaMem = lista;
    if (ls.length) { await gravarFila(lista); if (!filaSemIdb) localStorage.removeItem(chave); }
  } catch (err) {
    console.warn('pdv fila: sem IndexedDB, usando localStorage', err);
    filaSemIdb = true; filaMem = lerFilaLS();
  }
}
const novaVenda = (modo = 'balcao') => ({ itens: [], vale: null, modo, tel: '', nome: '', tipo: 'retirada', endereco: '', freteCentavos: freteSugerido(), ...freteVazio(), forma: 'dinheiro', plataforma: 'ifood', plataformaOutro: '', pedidoApp: '', trocoPara: '', obs: '', cpf: '', descontoCentavos: 0, acrescimoCentavos: 0 });
const paraCentavos = (t) => {
  let s = String(t ?? '').replace(/R\$|\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

// Taxa sugerida no pedido por telefone: a menor da tabela da loja + adicionais valendo agora
function freteSugerido() {
  const f = AppState.lojaDados && AppState.lojaDados.frete;
  if (!f) return 0;
  return (valorFreteKm(f, 0) || 0) + (f.modo === 'gratis' ? 0 : adicionaisAgora(AppState.lojaDados).centavos);
}

// ===================== Abrir / fechar a tela =====================
export function abrirPdv(opcoes) {
  if (raiz) return;
  ctx = opcoes;
  venda = novaVenda();
  raiz = document.createElement('div');
  raiz.className = 'pdv';
  raiz.setAttribute('role', 'application');
  raiz.innerHTML = `
    <header class="pdv-topo">
      <div class="pdv-turno">
        <span class="pdv2-ic" aria-hidden="true"><img class="logo-rh-ic" src="/marca/icone-rh-64.png" alt="RH Delivery" width="32" height="32" /></span>
        <span class="pdv2-tit"><strong class="pdv-terminal" data-terminal>Caixa …</strong>
        <span class="pdv-op">Operador: ${esc(ctx.nome ? String(ctx.nome).split(/\s+/)[0] : 'Operador')}</span></span>
        <strong class="pdv-caixa" data-caixa>…</strong>
        <button type="button" class="pdv-link" data-turno>…</button>
      </div>
      <div class="pdv-acoes">
        <button type="button" class="pdv-btn-balcao" data-nova>🧾 Pedido Balcão / Telefone</button>
        <button type="button" class="pdv-btn-delivery" data-delivery>🔔 Delivery <b class="pdv2-cont" data-qtd-delivery>0</b></button>
        <button type="button" class="pdv-btn-mesas" data-mesas hidden>🍽 Mesas <b class="pdv2-cont" data-qtd-mesas>0</b><span class="pdv2-sub"> abertas</span></button>
        <span class="pdv-rede" data-rede>● Online</span>
        <span class="pdv-saldo" data-saldo title="Dinheiro esperado na gaveta agora"></span>
        <button type="button" class="pdv-sair-visivel" data-sair-visivel title="Sair do caixa">✕ Sair</button>
        <span class="pdv-mais-wrap">
          <button type="button" class="pdv-mais" data-mais aria-haspopup="true" aria-expanded="false">☰ Mais</button>
          <span class="pdv-mais-menu" data-mais-menu hidden>
            <button type="button" data-tecla="cadastro">➕ Cadastro rápido <kbd>Alt+1</kbd></button>
            <button type="button" data-tecla="estoque">📦 Entrada de estoque <kbd>Alt+7</kbd></button>
            <button type="button" data-tecla="sangria">💸 Sangria / Suprimento <kbd>Alt+5</kbd></button>
            <button type="button" data-tecla="reimprimir">🖨 Reimprimir recibo <kbd>Alt+0</kbd></button>
            <button type="button" data-historico>📜 Histórico de pagamentos</button>
            <span class="pdv-mais-linha"><span data-som-lugar></span><button type="button" class="pdv2-tema" data-tema title="Trocar entre tela escura e clara"></button></span>
            <button type="button" class="pdv-mais-fechar" data-sair>🔒 Fechar turno</button>
          </span>
        </span>
      </div>
    </header>
    <nav class="pdv-atalhos">
      <button type="button" data-tecla="busca"><kbd>Alt+2</kbd><small class="pdv-f">F2</small> Buscar</button>
      <button type="button" data-tecla="cliente"><kbd>Alt+3</kbd><small class="pdv-f">F3</small> Cliente</button>
      <button type="button" data-tecla="pagamento"><kbd>Alt+4</kbd><small class="pdv-f">F4</small> Pagamento</button>
      <button type="button" data-tecla="ajuste"><kbd>Alt+6</kbd><small class="pdv-f">F6</small> Desconto/Acréscimo</button>
      <button type="button" data-troco-motoboy class="pdv-troco-motoboy"><kbd>Alt+8</kbd><small class="pdv-f">F8</small> 💵 Troco Motoboy</button>
      <button type="button" data-tecla="limpar"><kbd>Alt+9</kbd><small class="pdv-f">F9</small> Limpar carrinho</button>

    </nav>
    <main class="pdv-corpo">
      <section class="pdv-esq">
        <div class="pdv-busca">
          <input id="pdv-busca" type="search" autocomplete="off" enterkeyhint="go" placeholder="Buscar produto ou bipar o código..." aria-label="Buscar produto, código de barras, recibo ou vale-troca" />
          <button type="button" class="pdv-camera" data-camera title="Ler código com a câmera" aria-label="Ler código de barras com a câmera">📷</button>
        </div>
        <div class="pdv-cats" data-cats></div>
        <div class="pdv-grade" data-grade></div>
      </section>
      <aside class="pdv-dir" data-dir>
        <div class="pdv-recibo">
          <button type="button" class="pdv-fechar-gaveta" data-fechar-gaveta>⌄ Voltar aos produtos</button>
          <div class="pdv-modo" role="tablist">
            <button type="button" data-modo="balcao">${esc(rotuloVendaBalcao(AppState.lojaDados))}</button>
            <button type="button" data-modo="telefone">Telefone / Entrega</button>
          </div>
          <div data-form-cliente></div>
          <div class="pdv-recibo-topo"><strong data-titulo-recibo>RECIBO NÃO FISCAL / BALCÃO</strong><small data-sub-recibo>Nova venda</small></div>
          <div class="pdv-itens" data-itens></div>
          <div class="pdv-totais" data-totais></div>
        </div>
        <div class="pdv-total"><span>TOTAL</span><strong data-total>R$ 0,00</strong></div>
        <button type="button" class="pdv-finalizar" data-finalizar>FINALIZAR VENDA <small class="pdv2-tecla">Alt+4</small></button>
      </aside>
    </main>
    <footer class="pdv-barra">
      <span data-barra-resumo>0 itens</span>
      <strong data-barra-total>R$ 0,00</strong>
      <button type="button" data-abrir-gaveta>Ver recibo / Finalizar</button>
    </footer>`;
  document.body.appendChild(raiz);
  document.body.classList.add('pdv-aberto');
  aplicarTemaPdv(temaPdv());
  ligarEventos();
  { const l = raiz.querySelector('[data-som-lugar]'); if (l) l.replaceWith(botaoSom('caixa', { classe: 'pdv2-tema' })); }
  renderFormCliente();
  renderRecibo();

  // Catálogo ao vivo (o Firestore guarda cópia no aparelho: funciona sem internet)
  desligar.push(onSnapshot(doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo'), (s) => {
    const d = s.exists() ? s.data() : {};
    produtos = (d.produtos || []).filter(p => !p.excluido);
    categorias = d.categorias || [];
    renderCategorias();
    renderGrade();
    renderRecibo(); // preço de atacado depende do cadastro
  }, (err) => console.error('pdv cardápio', err)));
  desligar.push(escutarEstadoCaixa((e) => { estadoLoja = e; atualizarEstado(); }));
  desligar.push(() => { if (pararTurnoTerminal) pararTurnoTerminal(); pararTurnoTerminal = null; });
  iniciarTerminal();
  ligarInatividade();
  // 🔒 Operador preso no caixa: liga a trava de tela (tela cheia, sem voltar/recarregar sem PIN).
  // Dono e gerente não são presos. (A trava existia mas nunca era ligada — auditoria 23/12/2026.)
  if (travadoNoCaixa()) ligarQuiosque();
  window.__pdvPodeAtualizar = () => !venda.itens.length;
  desligar.push(() => { delete window.__pdvPodeAtualizar; });
  desligar.push(onSnapshot(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('status', 'in', ['novo', 'preparo', 'entrega'])), (s) => {
    pedidosAbertos = s.docs.map(d => ({ id: d.id, ...d.data() }));
    renderQtdDelivery();
    const g = document.querySelector('.pdv-delivery');
    if (g && g.__render) g.__render();
  }, (err) => console.error('pdv pedidos', err)));
  const rede = () => { renderRede(); if (navigator.onLine) { processarFila(); enviarLogs(); } };
  window.addEventListener('online', rede);
  window.addEventListener('offline', rede);
  desligar.push(() => { window.removeEventListener('online', rede); window.removeEventListener('offline', rede); });
  renderRede();
  carregarFila().then(() => { renderRede(); processarFila(); });
  enviarLogs();
  try { ligarMesasPdv(); } catch (err) { console.error('mesas', err); }
  try { ligarProntosCozinha(); } catch (err) { console.error('prontos da cozinha', err); }
  // 🛵 Motoboy que encerrou e vai entregar neste caixa: "o valor confere?"
  // Não aparece por cima da venda: o número soma no botão 🔔 Delivery e o cartão fica dentro dele (pedido do dono, 21/12/2026)
  try {
    avisosMotoboy = ligarAvisosEntrega({
      turnoId: () => (estado.caixaAberto ? estado.turnoId : null),
      caixaNome: () => (terminal ? nomeCurto(terminal) : ''),
      aoMudar: () => { renderQtdDelivery(); const g = document.querySelector('.pdv-delivery'); if (g && g.__render) g.__render(); },
    });
    desligar.push(avisosMotoboy, () => { avisosMotoboy = null; });
  } catch (err) { console.error('avisos do motoboy', err); }
  focarBusca();
}

function fecharPdv() {
  desligar.forEach(f => { try { f(); } catch (_) {} });
  desligar = [];
  pararCamera();
  modais.slice().forEach(m => m.fechar());
  if (raiz) raiz.remove();
  raiz = null;
  terminal = null; turnoTerminal = null; rascunhoLido = false; travado = false; portao = null; clearTimeout(timerPortao);
  prontosCozinha = []; conhecidosProntos = new Set(); primeiraProntos = true;
  filaMem = null; filaSemIdb = false;
  document.body.classList.remove('pdv-aberto');
  document.body.classList.remove('pdv-tema-claro');
  limparCorDaTela(document.body);
  if (/\/pdv$/.test(location.pathname)) history.replaceState(null, '', `/${AppState.slug}/painel`);
  if (ctx && ctx.aoSair) ctx.aoSair();
  ctx = null;
}

const $ = (sel) => raiz.querySelector(sel);
const limparBuscaPdv = () => { const b = raiz && $('#pdv-busca'); if (b) b.value = ''; };
const focarBusca = () => { const b = raiz && $('#pdv-busca'); if (b && !modais.length && !raiz.querySelector('.pdv-dir.aberta') && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-form-cliente]'))) b.focus({ preventScroll: true }); };

// ===================== Eventos e atalhos =====================
function ligarEventos() {
  // Pedido do dono (20/12/2026): no lugar de "Sair do Modo Caixa", o botão do topo fecha o turno. Com o caixa fechado, sai.
  $('[data-sair]').onclick = () => (estado.caixaAberto && !soOperadorAbre() ? fecharTurno() : sair());
  $('[data-historico]').onclick = () => abrirHistoricoPagamentos({ turnoId: estado.caixaAberto ? estado.turnoId : null, terminalId: terminal ? terminal.id : null, dono: ehDono() });
  $('[data-tema]').onclick = () => { const novo = temaPdv() === 'claro' ? 'escuro' : 'claro'; try { localStorage.setItem('pdv_tema', novo); } catch (_) {} aplicarTemaPdv(novo); focarBusca(); };
  $('[data-nova]').onclick = async () => { if (venda.itens.length && !(await descartarVenda('Começar uma venda nova? A venda atual será descartada.'))) return; venda = novaVenda(venda.modo); renderFormCliente(); renderRecibo(); focarBusca(); };
  $('[data-delivery]').onclick = abrirDelivery;
  $('[data-turno]').onclick = () => (soOperadorAbre() ? showToast(estado.caixaAberto ? 'Fechar o caixa é só do operador do caixa.' : MSG_SO_CAIXA, 6000) : estado.caixaAberto ? fecharTurno() : mostrarPortao());
  if (soOperadorAbre()) $('[data-turno]').hidden = true;
  $('[data-camera]').onclick = abrirCamera;
  $('[data-finalizar]').onclick = finalizar;
  $('[data-abrir-gaveta]').onclick = () => $('[data-dir]').classList.add('aberta');
  $('[data-fechar-gaveta]').onclick = () => { $('[data-dir]').classList.remove('aberta'); focarBusca(); };
  raiz.querySelectorAll('[data-tecla]').forEach(b => b.onclick = () => tecla(b.dataset.tecla));
  { // ☰ Mais: o que é raro sai da tela e mora aqui (atalhos de teclado continuam valendo)
    const btnMais = $('[data-mais]'), menuMais = $('[data-mais-menu]');
    const fecharMais = () => { menuMais.hidden = true; btnMais.setAttribute('aria-expanded', 'false'); };
    btnMais.onclick = (e) => { e.stopPropagation(); menuMais.hidden = !menuMais.hidden; btnMais.setAttribute('aria-expanded', String(!menuMais.hidden)); };
    menuMais.addEventListener('click', fecharMais);
    const foraMais = (e) => { if (!menuMais.hidden && !e.target.closest('.pdv-mais-wrap')) fecharMais(); };
    document.addEventListener('pointerdown', foraMais, true);
    desligar.push(() => document.removeEventListener('pointerdown', foraMais, true));
  }
  $('[data-troco-motoboy]').onclick = () => enviarTrocoMotoboy();
  raiz.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => { venda.modo = b.dataset.modo; renderFormCliente(); renderRecibo(); });

  const busca = $('#pdv-busca');
  busca.oninput = () => { destaque = 0; renderGrade(); };
  busca.onkeydown = (e) => {
    const cards = [...raiz.querySelectorAll('[data-prod]:not([disabled])')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); destaque = Math.min(cards.length - 1, destaque + (e.key === 'ArrowDown' ? colunasGrade() : 1)); marcarDestaque(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); destaque = Math.max(0, destaque - (e.key === 'ArrowUp' ? colunasGrade() : 1)); marcarDestaque(); }
    else if (e.key === 'Enter') { e.preventDefault(); entrarBusca(); }
  };
  // Teclado do caixa: UM ouvinte global (fase de captura). Funciona até com o cursor na busca.
  // Atalho duplo: F-tecla ou Alt+número (para teclados de notebook sem F-teclas fáceis).
  const tec = (e) => {
    if (!raiz) return;
    if (selectAberto && document.activeElement && document.activeElement.tagName === 'SELECT') { // lista nativa aberta: as teclas são dela
      if (['Escape', 'Enter', 'Tab', ' '].includes(e.key)) selectAberto = false;
      return;
    }
    const cmd = comandoDaTecla(e);
    if (/^F\d{1,2}$/.test(e.key)) e.preventDefault();               // nenhuma F-tecla faz a ação do navegador (F3 busca, F5 recarrega, F11, F12…)
    if (BLOQUEAR.has(e.key)) e.stopPropagation();
    if (modais.length) {
      const m = modais[modais.length - 1];
      if (e.key === 'Escape') { e.preventDefault(); if (!m.fixo) m.fechar(); return; }
      if (cmd) e.preventDefault();
      // Alt+número vale como a F-tecla dentro das janelas do caixa (Alt+Enter = F10)
      if (m.teclas) m.teclas(cmd && e.altKey ? comoTecla(e, cmd) : e);
      return;
    }
    // Janela do painel por cima (fechar caixa, sangria, troco, PIN): Esc fecha; as outras teclas ficam com ela
    const ov = document.querySelector('.gc-overlay:not(.pdv-modal-fundo)');
    if (ov) {
      if (e.key === 'Escape') { const x = ov.querySelector('[data-fechar]'); if (x) { e.preventDefault(); e.stopPropagation(); x.click(); } }
      return;
    }
    if (cmd) { e.preventDefault(); e.stopPropagation(); tecla(cmd); }
  };
  // Lista de escolha (select) aberta com o mouse/toque: as setas e o Enter são dela
  const marcarSelect = (e) => { selectAberto = Boolean(e.target && e.target.tagName === 'SELECT'); };
  const soltarSelect = () => { selectAberto = false; };
  document.addEventListener('pointerdown', marcarSelect, true);
  document.addEventListener('change', soltarSelect, true);
  document.addEventListener('focusout', soltarSelect, true);
  desligar.push(() => { document.removeEventListener('pointerdown', marcarSelect, true); document.removeEventListener('change', soltarSelect, true); document.removeEventListener('focusout', soltarSelect, true); });
  document.addEventListener('keydown', tec, true);
  desligar.push(() => document.removeEventListener('keydown', tec, true));
}

// Mapa das teclas. F5/F11/F12 ficam bloqueadas (não recarregam nem saem da tela cheia sem querer).
const TECLAS_F = { F1: 'cadastro', F2: 'busca', F3: 'cliente', F4: 'pagamento', F6: 'ajuste', F7: 'estoque', F8: 'troco', F9: 'limpar', F10: 'concluir' };
const TECLAS_ALT = { 1: 'cadastro', 2: 'busca', 3: 'cliente', 4: 'pagamento', 5: 'sangria', 6: 'ajuste', 7: 'estoque', 8: 'troco', 9: 'limpar', 0: 'reimprimir' };
const BLOQUEAR = new Set(['F3', 'F4', 'F5', 'F6', 'F11', 'F12']);
const F_DO_COMANDO = { cadastro: 'F1', busca: 'F2', cliente: 'F3', pagamento: 'F4', ajuste: 'F6', estoque: 'F7', troco: 'F8', limpar: 'F9', concluir: 'F10', sangria: 'Alt5', reimprimir: 'Alt0' };
let selectAberto = false;
function comandoDaTecla(e) {
  if (e.key === 'Escape') return 'Escape';
  if (TECLAS_F[e.key] && !e.ctrlKey && !e.metaKey) return TECLAS_F[e.key];
  if (e.altKey && !e.ctrlKey && !e.metaKey) {
    if (e.key === 'Enter') return 'concluir';
    const m = /^Digit(\d)$/.exec(e.code || ''); // só a fileira de cima: no Windows, Alt+teclado numérico escreve símbolos (♦ ☺) // e.code: no Mac o Alt+número vira outro símbolo em e.key
    if (m) return TECLAS_ALT[m[1]] || null;
  }
  return null;
}
// Evento "como se fosse" a F-tecla, para as janelas que já entendem F4/F9/F10
const comoTecla = (e, cmd) => ({ key: F_DO_COMANDO[cmd] || e.key, code: e.code, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, target: e.target,
  preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() });

function tecla(t) {
  if (t === 'busca') { $('[data-dir]').classList.remove('aberta'); const b = $('#pdv-busca'); b.focus(); b.select(); }
  else if (t === 'cliente') focarCliente();
  else if (t === 'pagamento') finalizar();
  else if (t === 'ajuste') escolherAjuste();
  else if (t === 'troco') enviarTrocoMotoboy();
  else if (t === 'limpar') limparCarrinho();
  else if (t === 'concluir') showToast('Alt+Enter (ou F10) conclui a venda com a janela de pagamento aberta. Abra com Alt+4.');
  else if (t === 'cadastro') abrirCadastroRapido(ultimoNaoAchado);
  else if (t === 'estoque') abrirEntradaEstoque();
  else if (t === 'sangria') {
    if (!estado.caixaAberto) return showToast('Abra o caixa primeiro.');
    lancarMovimento(estado, {
      // v295-B: grava pelo servidor com a autorização do PIN (a auditoria também é do servidor)
      aoTransferir: terminal && terminal.possuiGavetaDinheiro ? abrirTransferencia : null,
      pedirPin: async (acao, aut) => { const r = await pedirSupervisor(acao, aut); return r ? { ok: true, autorizacaoId: ultimaAutorizacao } : false; }
    });
  }
  else if (t === 'reimprimir') reimprimir();
  else if (t === 'Escape') {
    const b = $('#pdv-busca');
    if ($('[data-dir]').classList.contains('aberta')) { $('[data-dir]').classList.remove('aberta'); focarBusca(); }
    else if (b.value) { b.value = ''; destaque = 0; renderGrade(); b.focus(); }
    else if (venda.itens.length) { descartarVenda('Cancelar esta venda? Os itens serão tirados do recibo.').then(ok => { if (ok) { venda = novaVenda(venda.modo); renderFormCliente(); renderRecibo(); focarBusca(); } }); }
    else sair();
  }
}

// F3: vai para os dados do cliente (telefone primeiro). Na venda de balcão, troca para "Telefone / Entrega".
function focarCliente() {
  if (venda.modo !== 'telefone') { venda.modo = 'telefone'; renderFormCliente(); renderRecibo(); }
  $('[data-dir]').classList.add('aberta');
  const campo = $('[data-form-cliente] [data-c="tel"]');
  if (campo) { campo.focus(); campo.select(); }
}

// F6: desconto ou acréscimo (D / A ou 1 / 2)
function escolherAjuste() {
  if (!venda.itens.length) return showToast('Coloque um produto no carrinho primeiro.');
  const m = abrirModal(`
    <h3>Desconto ou acréscimo?</h3>
    <div class="pdv-formas">
      <button type="button" data-aj="d">[D] ➖ Desconto</button>
      <button type="button" data-aj="a">[A] ➕ Acréscimo</button>
    </div>
    <p class="gc-dica">Esc fecha sem mudar nada.</p>`);
  const ir = (q) => { m.fechar(true); setTimeout(() => (q === 'd' ? editarDesconto() : editarAcrescimo()), 0); };
  m.el.querySelectorAll('[data-aj]').forEach(b => b.onclick = () => ir(b.dataset.aj));
  m.teclas = (e) => {
    const k = String(e.key || '').toLowerCase();
    if (k === 'd' || k === '1') { e.preventDefault(); ir('d'); }
    else if (k === 'a' || k === '2') { e.preventDefault(); ir('a'); }
  };
  m.el.querySelector('[data-aj="d"]').focus();
}

// F9: limpar o carrinho (pergunta antes; pode pedir o PIN, igual a cancelar a venda)
async function limparCarrinho() {
  if (!venda.itens.length) return showToast('O carrinho já está vazio.');
  if (!(await descartarVenda('Limpar o carrinho? Todos os itens serão tirados desta venda.'))) return;
  venda = novaVenda(venda.modo); renderFormCliente(); renderRecibo(); focarBusca();
  showToast('🧹 Carrinho limpo.');
}

// 💵 Troco ao motoboy: sai da gaveta deste caixa e volta no acerto dele (não é sangria)
function enviarTrocoMotoboy() {
  if (!estado.caixaAberto || !estado.turnoId) return showToast('Abra o caixa primeiro.');
  if (terminal && terminal.possuiGavetaDinheiro === false) return showToast('Este caixa não tem gaveta de dinheiro: envie o troco pelo caixa com gaveta.');
  abrirTrocoMotoboy({ turnoId: estado.turnoId, terminalId: terminal ? terminal.id : null });
}

// Sair do Modo Caixa: funcionário precisa do PIN do supervisor; o dono só confirma
async function sair() {
  if (venda.itens.length && !(await descartarVenda('Sair do caixa? A venda em andamento será descartada.'))) return;
  if (travadoNoCaixa()) { if (!(await liberarSaidaCaixa())) return; }
  else if (quiosqueAtivo() && !ehDono() && !(await pedirSupervisor('sair do Modo Caixa'))) return;
  desligarQuiosque();
  fecharPdv();
}

// 🔐 Saída do caixa do operador: o gerente ou o dono digita o PIN; o servidor confere e libera as outras telas por 4 horas
function liberarSaidaCaixa() {
  return new Promise((resolver) => {
    const m = abrirModal(`
      <form class="pdv-pin" novalidate>
        <h3>🔐 Liberar a saída do caixa</h3>
        <p class="gc-dica">O operador do caixa só usa o Modo Caixa. Para sair para o painel, o gerente ou o dono digita o PIN dele. A liberação vale 4 horas e fica na auditoria.</p>
        <input data-pin type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" placeholder="••••" aria-label="PIN do gerente ou do dono" />
        <p class="pdv-erro" data-erro></p>
        <button class="btn-primary" type="submit">Liberar a saída</button>
      </form>`, () => resolver(false));
    const inp = m.el.querySelector('[data-pin]');
    inp.focus();
    m.el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const btn = m.el.querySelector('button[type="submit"]');
      if (!/^\d{4,6}$/.test(inp.value.trim())) { m.el.querySelector('[data-erro]').textContent = 'Digite o PIN do gerente ou do dono.'; return; }
      btn.disabled = true;
      try {
        const d = await apiPdv({ acao: 'liberarSaidaCaixa', pin: inp.value.trim() });
        AppState.saidaCaixaAteMs = Number(d.ateMs) || Date.now() + 4 * 3600000;
        m.fechar(true); resolver(true);
      } catch (err) {
        m.el.querySelector('[data-erro]').textContent = err instanceof TypeError ? 'Sem internet: o PIN precisa ser conferido online.' : err.message;
        inp.value = ''; inp.focus(); btn.disabled = false;
      }
    };
  });
}

// Descartar a venda inteira conta como cancelamento de itens (com PIN, se o caixa exigir)
async function descartarVenda(pergunta) {
  if (!venda.itens.length) return true;
  if (!confirm(pergunta)) return false;
  let por = ehDono() ? 'dono' : null;
  if (terminal && terminal.exigirPinRemoverItem && !ehDono()) { por = await pedirSupervisor('cancelar a venda em andamento'); if (!por) return false; }
  registrarLog('CANCELAMENTO_ITEM', { motivo: 'venda cancelada', itens: venda.itens.map(i => `${i.quantidade}x ${i.nome}`), valorCentavos: subtotal() }, por);
  limparRascunho();
  return true;
}

// Enter na busca: "3*7891000100103" (3 unidades), código de barras, código interno ou o produto destacado
function entrarBusca() {
  const b = $('#pdv-busca');
  const texto = b.value.trim();
  if (!texto) return;
  if (/^#?CX\d{1,2}-\d{1,9}$/i.test(texto)) { b.value = ''; renderGrade(); abrirRecibo(texto.replace(/^#/, '').toUpperCase()); return; }
  if (/^VT-[A-Z0-9]{6}$/i.test(texto)) { b.value = ''; renderGrade(); aplicarVale(texto.toUpperCase()); return; }
  const m = texto.match(/^(\d{1,3})\s*[*xX]\s*(.+)$/);
  const qtd = m ? Math.max(1, Math.min(999, Number(m[1]))) : 1;
  const termo = (m ? m[2] : texto).trim();
  const achadosCodigo = acharProdutosPorCodigo(termo);
  if (achadosCodigo.length === 1) { adicionarProduto(achadosCodigo[0], qtd); b.value = ''; destaque = 0; renderGrade(); return; }
  if (achadosCodigo.length > 1) { escolherProdutoDuplicadoPdv(termo, achadosCodigo, qtd); return; }
  const lista = filtrados();
  if (/^\d{6,}$/.test(termo) || !lista.length) {
    bipe(false);
    if (/^[0-9A-Za-z-]{4,20}$/.test(termo)) ultimoNaoAchado = termo;
    const vCodigo = validarCodigoBarras(termo);
    showToast(vCodigo.estado === 'invalido'
      ? `⚠️ ${mensagemCodigoBarras(vCodigo)} Alt+1 cadastra com este código, se for interno.`
      : `Código "${termo}" não encontrado. Alt+1 = cadastro rápido com o código preenchido.`, 7000);
    b.select(); return;
  }
  adicionarProduto(lista[Math.min(destaque, lista.length - 1)], qtd);
  b.value = ''; destaque = 0; renderGrade();
}

// Todos os produtos com este código (de barras ou curto). Código repetido
// antigo devolve mais de um: quem chama mostra a escolha, nunca lança o errado.
function acharProdutosPorCodigo(termo) {
  const t = normalizarCodigoBarras(termo);
  if (!t) return [];
  const porBarras = produtosComCodigoBarras(produtos, t);
  if (porBarras.length) return porBarras;
  const semZeros = t.replace(/^0+/, '');
  return produtos.filter(p => p.codigo && (normalizarCodigoBarras(p.codigo) === t
    || (semZeros && normalizarCodigoBarras(p.codigo).replace(/^0+/, '') === semZeros)));
}
const acharPorCodigo = (termo) => {
  const achados = acharProdutosPorCodigo(termo);
  return achados.length === 1 ? achados[0] : null;
};
// ⚠️ Código em mais de um produto: escolha na tela antes de lançar
function escolherProdutoDuplicadoPdv(codigo, achados, qtd = 1, aoEscolher = null) {
  const m = abrirModal(`
    <h3>⚠️ Código em ${achados.length} produtos</h3>
    <p class="gc-dica">O código <strong>${esc(normalizarCodigoBarras(codigo))}</strong> está cadastrado em mais de um produto. Qual deles é este? Corrija o código de um deles em Produtos e preços para o bipar não confundir.</p>
    <div class="pdv-formas">
      ${achados.map(x => `<button type="button" data-duplicado="${esc(x.id)}">${esc(x.nome)}<br /><small>${esc(reais(x.precoCentavos || 0))}</small></button>`).join('')}
    </div>
    <button type="button" class="btn-outline-sm pdv-largo" data-cancelar-duplicado>Cancelar</button>`);
  m.el.querySelectorAll('[data-duplicado]').forEach(b => b.onclick = () => {
    const prod = achados.find(x => x.id === b.dataset.duplicado);
    m.fechar(true);
    if (!prod) return;
    if (aoEscolher) aoEscolher(prod);
    else { adicionarProduto(prod, qtd); limparBuscaPdv(); destaque = 0; renderGrade(); }
  });
  m.el.querySelector('[data-cancelar-duplicado]').onclick = () => m.fechar();
}

// Tela escura (padrão) ou clara: escolha guardada neste aparelho
function temaPdv() { try { return localStorage.getItem('pdv_tema') === 'claro' ? 'claro' : 'escuro'; } catch (_) { return 'escuro'; } }
function aplicarTemaPdv(tema) {
  document.body.classList.toggle('pdv-tema-claro', tema === 'claro');
  aplicarCorDaTela(document.body, tema !== 'claro'); // cor da loja legível no fundo do caixa
  const b = raiz && raiz.querySelector('[data-tema]');
  if (b) { b.innerHTML = tema === 'claro' ? '🌙<span class="pdv2-tema-txt"> Escuro</span>' : '☀️<span class="pdv2-tema-txt"> Claro</span>'; b.setAttribute('aria-label', tema === 'claro' ? 'Mudar para tela escura' : 'Mudar para tela clara'); }
}

// ===================== Cabeçalho =====================
let saldoPdvEm = 0;
async function atualizarSaldoPdv() {
  const el = raiz && raiz.querySelector('[data-saldo]');
  if (!el || !estado.caixaAberto || !estado.turnoId || Date.now() - saldoPdvEm < 60000) return;
  saldoPdvEm = Date.now();
  try {
    const d = await apiPdv({ acao: 'saldoGaveta', turnoId: estado.turnoId });
    if (!raiz || d.saldoCentavos == null) return;
    const desde = d.abertoEmMs ? new Date(d.abertoEmMs).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    const linhas = (d.contaSaldo && d.contaSaldo.linhas) || [];
    const maior = linhas.flatMap(l => (l.lancamentos || []).map(x => ({ ...x, linha: l.rotulo || l.titulo || '' })))
      .filter(x => Number(x.valorCentavos) > 0).sort((a, b) => b.valorCentavos - a.valorCentavos)[0];
    el.innerHTML = `💵 Gaveta <strong>${esc(reais(d.saldoCentavos))}</strong><small>desde ${esc(desde)}${maior ? ` · maior entrada ${esc(reais(maior.valorCentavos))}` : ''}</small>`;
    el.title = 'Dinheiro esperado na gaveta agora, desde a abertura do turno. A maior entrada explica saldo alto de um pedido só.';
  } catch (_) { /* sem internet: saldo some, venda continua */ }
}
function renderTurno() {
  if (!raiz) return;
  atualizarSaldoPdv();
  const sairVis = raiz.querySelector('[data-sair-visivel]');
  if (sairVis && !sairVis.onclick) sairVis.onclick = () => raiz.querySelector('[data-sair]')?.click();
  const el = $('[data-caixa]');
  const n = Number(estado.numeroTurno) || 0;
  $('[data-terminal]').textContent = terminal ? nomeCurto(terminal) : 'Caixa …';
  $('[data-terminal]').title = terminal ? `${terminal.nome} (${terminal.id})${terminal.possuiGavetaDinheiro ? '' : ' · sem gaveta de dinheiro'}` : '';
  if (estado.caixaAberto) {
    const outro = turnoDeOutro();
    el.textContent = `● Caixa aberto${n ? ` · Turno #${String(n).padStart(2, '0')}` : ''}${outro ? ` · turno de ${String(outro).split(/\s+/)[0]}` : ''}`;
    el.classList.remove('fechado');
    $('[data-turno]').textContent = '🔒 Fechar caixa';
    // Um botão só para fechar: o do topo ("Fechar turno"). O link pequeno some quando ele já está lá.
    $('[data-turno]').hidden = true;
    if (soOperadorAbre()) { $('[data-sair]').innerHTML = '✕ <span>Sair</span>'; $('[data-sair]').title = 'Sair do caixa'; }
    else { $('[data-sair]').innerHTML = '🔒 <span>Fechar turno</span>'; $('[data-sair]').title = 'Fechar o turno do caixa'; }
  } else {
    if (travadoNoCaixa()) { $('[data-sair]').innerHTML = '🔐 <span>Sair</span>'; $('[data-sair]').title = 'Sair do caixa: o gerente ou o dono libera com o PIN'; }
    else { $('[data-sair]').innerHTML = '✕ <span>Sair</span>'; $('[data-sair]').title = 'Sair do caixa'; }
    $('[data-turno]').hidden = soOperadorAbre();
    el.textContent = '● Caixa fechado';
    el.classList.add('fechado');
    $('[data-turno]').textContent = '🔓 Abrir caixa';
  }
  agendarPortao();
}
function renderRede() {
  if (!raiz) return;
  const fila = lerFila();
  const recusadas = fila.filter(e => e.recusada).length;
  const n = fila.length - recusadas;
  const el = $('[data-rede]');
  const on = navigator.onLine;
  el.textContent = (on ? (n ? `● Enviando (${n})` : '● Online') : `● Sem internet (fila: ${n})`) + (recusadas ? ` · ⚠️ ${recusadas} recusada${recusadas === 1 ? '' : 's'}` : '');
  el.classList.toggle('off', !on || n > 0);
}
function renderQtdDelivery() {
  if (!raiz) return;
  const acertos = avisosMotoboy ? avisosMotoboy.avisos().length : 0;
  const n = retiradasParaCobrar().length + pedidosAbertos.filter(p => p.status === 'entrega').length + entregasNaLoja().length + acertos;
  $('[data-qtd-delivery]').textContent = n;
  $('[data-delivery]').classList.toggle('tem', n > 0);
  $('[data-delivery]').classList.toggle('tem-acerto', acertos > 0);
  $('[data-delivery]').title = acertos ? `🛵 ${acertos} acerto${acertos === 1 ? '' : 's'} de motoboy esperando você conferir` : '';
}
const retiradasParaCobrar = () => pedidosAbertos.filter(p => p.tipoEntrega === 'retirada' && ['novo', 'preparo'].includes(p.status));
// Pedidos de entrega (site, telefone ou balcão) que ainda estão na loja: novo → em preparo → pronto p/ motoboy.
// "Pronto" = liberado para os motoboys (liberadoEm) ou marcado pronto pela cozinha (pronto: true), igual ao app do motoboy.
const liberadoMotoboy = (p) => Boolean(p.liberadoEm) || p.pronto === true;
const entregasNaLoja = () => pedidosAbertos.filter(p => p.tipoEntrega === 'entrega' && ['novo', 'preparo'].includes(p.status))
  .sort((a, b) => (a.criadoEm?.toMillis?.() || 0) - (b.criadoEm?.toMillis?.() || 0));
const etapaEntrega = (p) => (p.status === 'novo' ? 'novo' : liberadoMotoboy(p) ? 'pronto' : 'preparo');

const nomeCurto = (t) => String(t.nome || t.id).split(' - ')[0];
// Abrir com R$ 0,00 de troco é válido (gaveta vazia), mas pede confirmação para não abrir zerado sem querer
const confirmarGavetaVazia = () => confirm('Abrir o caixa com a gaveta vazia (R$ 0,00 de troco)?\n\nSe tiver dinheiro de troco na gaveta, toque em Cancelar e digite o valor.');
// Caixa extra com turno aberto por outra pessoa: só ela vende ali (sessão única por operador)
function turnoDeOutro() {
  if (!terminal || terminal.principal || !turnoTerminal || !turnoTerminal.operadorId || !auth.currentUser) return null;
  return turnoTerminal.operadorId !== auth.currentUser.uid ? (turnoTerminal.operadorNome || 'outro operador') : null;
}

// Abre o turno pelo servidor (número do turno, sessão única, auditoria). Sem internet, o caixa principal abre pelo aparelho.
// Fundo sugerido ao abrir: o que ficou na gaveta no último fechamento deste caixa; sem fechamento anterior, o fundo padrão da loja
async function fundoSugerido() {
  let v = null;
  try { v = await lerBastao(terminal.principal ? [terminal.id, 'painel'] : [terminal.id]); } catch (_) {}
  if (v != null) return { centavos: v, bastao: v };
  const padrao = Number(AppState.lojaDados && AppState.lojaDados.fundoTrocoPadraoCentavos) || 0;
  return { centavos: padrao, bastao: null };
}

// Valor da abertura diferente do esperado: a tela explica o motivo provável e o caminho de correção (turno.js conferirAbertura)
const conferirAberturaPdv = (valor, sug) => conferirAbertura({ api: apiPdv, terminalId: terminal.id, informadoCentavos: valor,
  esperadoLocal: sug && sug.bastao != null ? sug.bastao : (sug && sug.centavos > 0 ? sug.centavos : null),
  origemLocal: sug && sug.bastao != null ? 'fechamento' : (sug && sug.centavos > 0 ? 'padrao' : null) });

// confDigitado: o que a tela de divergência decidiu na tela "Abrir turno" (registra a diferença depois de abrir)
// pinCaixa: o PIN que o operador já digitou no portão (senão a janela dos PINs pede)
async function abrirTurno(fundoDigitado = null, confDigitado = null, pinCaixa = '') {
  if (soOperadorAbre()) { showToast(MSG_SO_CAIXA, 6000); return false; }
  if (!terminal) { showToast('Carregando o caixa... tente de novo em instantes.'); return false; }
  let fundo = 0;
  let bastao = null;
  let conf = confDigitado;
  if (fundoDigitado !== null) fundo = terminal.possuiGavetaDinheiro ? fundoDigitado : 0;
  else if (terminal.possuiGavetaDinheiro) {
    const sug = await fundoSugerido();
    bastao = sug.bastao;
    let sugestao = (sug.centavos / 100).toFixed(2).replace('.', ',');
    for (;;) {
      const t = prompt(`Abrir ${nomeCurto(terminal)}\n\nQuanto há de dinheiro na gaveta para troco? (R$)${bastao != null ? `\n\nO último fechamento deixou ${formatarCentavos(bastao)} na gaveta.` : ''}`, sugestao);
      if (t === null) return false;
      const valor = paraCentavos(t);
      if (valor === null) { showToast('Valor inválido. Use o formato 50,00.'); return false; }
      conf = await conferirAberturaPdv(valor, sug);
      if (!conf) return false;
      if (conf.acao === 'recontar') { sugestao = ''; continue; }
      fundo = conf.fundoCentavos;
      break;
    }
    if (fundo === 0 && !conf.mostrou && !confirmarGavetaVazia()) return false;
  }
  // 🔐 PIN de quem abre e, se o valor não bateu, o do supervisor (o servidor confere e o abrirTurno exige a autorização)
  let aut = { dono: true };
  if (!ehDono()) {
    aut = await pinsAbertura({ api: apiPdv, terminalId: terminal.id, informadoCentavos: fundo, divergente: Boolean(conf && conf.registrar), pinCaixa,
      pinSupervisor: conf && conf.registrar ? conf.registrar.pin : '' });
    if (!aut) return false;
    if (aut.autorizacaoId && conf) conf.autorizacaoId = aut.autorizacaoId;
  }
  try {
    if (aut.offline) throw new TypeError('sem internet');
    const d = await apiPdv({ acao: 'abrirTurno', fundoTrocoCentavos: fundo, ...(aut.autorizacaoId ? { autorizacaoId: aut.autorizacaoId } : {}) });
    terminal.turnoAtivoId = d.turnoId;
    if (!terminal.principal) { turnoTerminal = { id: d.turnoId, numeroTurno: d.numeroTurno, fundoTrocoCentavos: fundo, operadorId: auth.currentUser ? auth.currentUser.uid : null, operadorNome: ctx.nome || null }; atualizarEstado(); }
    showToast(d.recuperado ? 'Turno recuperado: continue de onde parou.' : `Caixa aberto! Turno #${String(d.numeroTurno || '').padStart(2, '0')}. Bom trabalho.`, 4000);
    if (!d.recuperado && d.turnoId) {
      if (conf && conf.registrar) registrarDivergenciaAbertura({ api: apiPdv, turnoId: d.turnoId, conf });
      else if (!conf && bastao != null && bastao !== fundo) registrarPassagem(d.turnoId, bastao, fundo);
    }
    focarBusca();
    return true;
  } catch (err) {
    if (err instanceof TypeError && terminal.principal) {
      const ok = await abrirCaixa({ fundoTrocoCentavos: fundo, terminalId: terminal.id, divergencia: conf, pinsConferidos: true });
      focarBusca();
      return ok;
    }
    if (err.dados && err.dados.outroTerminalId) { irParaCaixaAberto(err.dados); return false; }
    showToast(err instanceof TypeError ? 'Sem internet: este caixa precisa de internet para abrir o turno.' : err.message, 6000);
    return false;
  }
}
// O operador já tem turno aberto em outro caixa (ex.: limpou os dados do navegador e o aparelho virou um caixa novo):
// mostra qual é e deixa trazer aquele caixa para este aparelho, para continuar vendendo ou fechar.
async function irParaCaixaAberto(d) {
  const quando = d.outroAbertoEmMs ? new Date(d.outroAbertoEmMs).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const ok = confirm(`Você já tem o ${d.outroTerminalNome || d.outroTerminalId} aberto${d.outroNumeroTurno ? ` (turno #${String(d.outroNumeroTurno).padStart(2, '0')})` : ''}${quando ? `, desde ${quando}` : ''}.\n\n`
    + `Só dá para ter um caixa aberto por pessoa.\n\nToque em OK para usar o ${d.outroTerminalNome || d.outroTerminalId} neste aparelho: lá você continua vendendo ou fecha o caixa.`);
  if (!ok) return;
  try {
    const r = await apiPdv({ acao: 'terminal', terminalId: d.outroTerminalId });
    if (!r.terminal || r.terminal.id !== d.outroTerminalId) throw new Error('Não foi possível trocar de caixa agora.');
    usarTerminal(r.terminal);
    if (portao) { try { portao.fechar(true); } catch (_) {} portao = null; }
    showToast(`Este aparelho agora é o ${r.terminal.nome}. Continue vendendo ou toque em Fechar caixa.`, 7000);
  } catch (err) {
    showToast(err instanceof TypeError ? 'Sem internet: tente de novo.' : err.message, 6000);
  }
}
async function fecharTurno() {
  if (soOperadorAbre()) { showToast('Fechar o caixa é só do operador do caixa.', 6000); return; }
  // 🔐 Sem PIN do supervisor no começo: no fim, quem fecha digita o próprio PIN e, se a gaveta não bater, o supervisor também (o servidor confere)
  const turnoId = estado.turnoId;
  await fecharCaixa({ ...estado }, {
    dono: ehDono(),
    secundario: Boolean(terminal && !terminal.principal),
    filaPendente: lerFila().filter(e => !e.recusada).length,
    pedirPin: pedirSupervisor,
    operadorNome: ctx && ctx.nome ? ctx.nome : null,
    aoPendencias: (r) => pendenciasFechamento(turnoId, r),
    aoLog: registrarLog,
    aoFechar: () => {
      if (terminal) terminal.turnoAtivoId = null;
      if (terminal && !terminal.principal) { turnoTerminal = null; atualizarEstado(); }
      apiPdv({ acao: 'turnoFechado', turnoId }).catch(err => console.error('turno fechado', err));
    }
  });
}

// ===================== Produtos =====================
function renderCategorias() {
  const usadas = new Set(produtos.map(p => p.categoriaId));
  const cats = [{ id: 'todos', nome: 'Todos' }, ...categorias.filter(c => usadas.has(c.id))];
  if (!cats.some(c => c.id === catAtiva)) catAtiva = 'todos';
  $('[data-cats]').innerHTML = cats.map(c => `<button type="button" class="pdv-cat${c.id === catAtiva ? ' ativa' : ''}" data-cat="${esc(c.id)}">${esc(c.nome)}</button>`).join('');
  raiz.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { catAtiva = b.dataset.cat; destaque = 0; renderCategorias(); renderGrade(); focarBusca(); });
}

// Busca sem ligar para acento: "pao" acha "Pão"
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function filtrados() {
  const t = semAcento(($('#pdv-busca').value || '').trim()).replace(/^\d{1,3}\s*[*x]\s*/, '');
  return produtos.filter(p => (catAtiva === 'todos' || p.categoriaId === catAtiva)
    && (!t || semAcento(`${p.nome} ${p.subcategoriaNome || ''} ${p.codigo || ''} ${p.codigoBarras || ''}`).includes(t)));
}

// Quanto ainda dá para vender (Infinity = sem controle de estoque)
function disponivel(prod, variacao = null) {
  if (usaGrade(prod)) return variacao ? (Number(prod.estoqueGrade[variacao]) || 0) : totalGrade(prod);
  if (prod.controlarEstoque) return estoqueAtual(prod, AppState.lojaDados);
  return Infinity;
}
const noRecibo = (prodId, variacao = null) => venda.itens.filter(i => i.produtoId === prodId && (!variacao || i.variacao === variacao)).reduce((a, i) => a + i.quantidade, 0);

function renderGrade() {
  if (!raiz) return;
  const lista = filtrados();
  if (destaque >= lista.length) destaque = Math.max(0, lista.length - 1);
  const grade = $('[data-grade]');
  if (!produtos.length) { grade.innerHTML = `<p class="pdv-vazio">Nenhum produto cadastrado. Cadastre em ⚙ Configurações → ${esc(textoLoja('Cardápio', AppState.lojaDados))}.</p>`; return; }
  if (!lista.length) { grade.innerHTML = '<p class="pdv-vazio">Nenhum produto encontrado.</p>'; return; }
  grade.innerHTML = lista.map((p, i) => {
    const qtd = disponivel(p);
    const livre = qtd === Infinity ? Infinity : qtd - noRecibo(p.id);
    const pausado = produtoPausado(p);
    const zerado = pausado || (qtd !== Infinity && livre <= 0);
    const selo = qtd === Infinity ? '' : `<span class="pdv-selo ${zerado ? 'zero' : livre <= ESTOQUE_BAIXO ? 'baixo' : 'ok'}">${Math.max(0, livre)} un</span>`;
    const preco = p.precoCentavos ? reais(p.precoCentavos) : (p.grupos || []).length ? 'opções' : reais(0);
    const naVenda = noRecibo(p.id);
    return `<button type="button" class="pdv-prod${i === destaque ? ' destaque' : ''}${zerado ? ' zerado' : ''}" data-prod="${esc(p.id)}" ${zerado ? 'disabled' : ''}>
      ${naVenda ? `<span class="pdv2-q" title="Já na venda">${naVenda}</span>` : ''}
      <span class="pdv-prod-foto">${p.imagemUrl ? `<img src="${esc(p.imagemUrl)}" alt="" loading="lazy" onerror="this.replaceWith('🛍️')" />` : '🛍️'}</span>
      <span class="pdv-prod-nome">${esc(p.nome)}${p.subcategoriaNome ? ` <small>${esc(p.subcategoriaNome)}</small>` : ''}</span>
      <span class="pdv-prod-rodape"><strong>${esc(preco)}</strong>${pausado ? '<span class="pdv-selo zero">⏸ Pausado</span>' : selo}</span>
      ${temAtacado(p) ? `<span class="pdv-tag-atacado">Atacado ${esc(reais(p.precoAtacadoCentavos))} a partir de ${esc(p.qtdMinimaAtacado)} un</span>` : ''}
      ${p.cadastroIncompleto ? '<span class="pdv-tag-revisar">revisar cadastro</span>' : ''}
      ${produtoOcultoVitrine(p) ? '<span class="pdv-tag-oculto">🙈 só na loja</span>' : ''}
    </button>`;
  }).join('');
  grade.querySelectorAll('[data-prod]').forEach(b => b.onclick = () => {
    const p = produtos.find(x => x.id === b.dataset.prod);
    if (p) adicionarProduto(p, 1);
  });
}
function marcarDestaque() {
  const cards = [...raiz.querySelectorAll('[data-prod]')];
  cards.forEach((c, i) => c.classList.toggle('destaque', i === destaque));
  if (cards[destaque]) cards[destaque].scrollIntoView({ block: 'nearest' });
}
function colunasGrade() {
  const cards = [...raiz.querySelectorAll('[data-prod]')];
  if (cards.length < 2) return 1;
  const topo = cards[0].offsetTop;
  const n = cards.findIndex(c => c.offsetTop !== topo);
  return n > 0 ? n : cards.length;
}

// ===================== Recibo (itens) =====================
function adicionarProduto(prod, qtd = 1) {
  if (produtoPausado(prod)) return showToast(`"${prod.nome}" está pausado: a loja tirou este produto de venda.`);
  if ((prod.grupos || []).length) return abrirOpcoes(prod, qtd);
  const r = montarItem(prod, {}, AppState.lojaDados);
  if (r.erro) return showToast(r.erro);
  colocarNoRecibo(prod, r.item, qtd, null);
}

function colocarNoRecibo(prod, item, qtd, variacao) {
  const livre = disponivel(prod, variacao) - noRecibo(prod.id, variacao);
  if (livre < qtd) {
    bipe(false);
    showToast(livre <= 0 ? `"${prod.nome}" está sem estoque.` : `Só tem ${livre} un. de "${prod.nome}".`);
    return;
  }
  const chave = JSON.stringify([item.produtoId, item.detalhes, item.unitarioCentavos]);
  const igual = venda.itens.find(i => i.chave === chave);
  if (igual) igual.quantidade += qtd;
  else venda.itens.push({ ...item, chave, precoNormalCentavos: item.unitarioCentavos, quantidade: qtd, ...(variacao ? { variacao } : {}) });
  bipe(true);
  ultimoUso = Date.now();
  renderRecibo();
  renderGrade();
}

// Preço de atacado: a partir da quantidade mínima, a linha inteira passa para o preço de atacado (opções pagas continuam somando)
const temAtacado = (p) => Number(p.qtdMinimaAtacado) >= 2 && Number(p.precoAtacadoCentavos) > 0 && Number(p.precoAtacadoCentavos) < Number(p.precoCentavos);
function ajustarAtacado(linha) {
  const prod = produtos.find(p => p.id === linha.produtoId);
  const base = Number(linha.precoNormalCentavos ?? linha.unitarioCentavos) || 0;
  linha.precoNormalCentavos = base;
  if (prod && temAtacado(prod) && linha.quantidade >= Number(prod.qtdMinimaAtacado)) {
    linha.unitarioCentavos = Math.max(0, base - (Number(prod.precoCentavos) - Number(prod.precoAtacadoCentavos)));
    linha.atacado = true;
  } else { linha.unitarioCentavos = base; delete linha.atacado; }
}

// A3 (auditoria): menor preço que o cardápio permite para o produto (normal, atacado ou oferta), igual à conta do servidor
function precoMinimoCardapio(produtoId) {
  const prod = produtos.find(p => p.id === produtoId);
  if (!prod) return null;
  const v = [Number(prod.precoCentavos) || 0];
  if (Number(prod.precoAtacadoCentavos) > 0) v.push(Number(prod.precoAtacadoCentavos));
  if (prod.oferta && Number.isInteger(Number(prod.oferta.precoCentavos))) v.push(Number(prod.oferta.precoCentavos));
  return Math.min(...v);
}
// Quanto a venda fica abaixo do cardápio (só acontece com cardápio mudado com a venda aberta ou cardápio velho sem internet)
function abaixoDoCardapio() {
  let falta = 0; const nomes = [];
  for (const i of venda.itens) {
    const min = precoMinimoCardapio(i.produtoId);
    if (min == null || i.cortesia) continue;
    const u = Number(i.unitarioCentavos) || 0;
    if (u < min) { falta += (min - u) * (Number(i.quantidade) || 0); nomes.push(i.nome); }
  }
  return { falta, nomes };
}
// Sem PIN do supervisor, não vende abaixo do cardápio (o dono não precisa). Devolve false se cancelou.
async function liberarPrecoAbaixo() {
  const { falta, nomes } = abaixoDoCardapio();
  if (!falta || ehDono()) { delete venda.autorizacaoPrecoId; return true; }
  if (venda.autorizacaoPrecoId && Number(venda.precoAutorizadoCentavos) >= falta) return true;
  delete venda.autorizacaoPrecoId;
  const por = await pedirSupervisor(`vender abaixo do preço do cardápio (${nomes.slice(0, 3).join(', ')}: ${reais(falta)} a menos)`, { tipo: 'preco', pedidoId: idDaVenda(), valorCentavos: falta });
  if (!por) return false;
  venda.autorizacaoPrecoId = ultimaAutorizacao;
  venda.precoAutorizadoCentavos = falta;
  registrarLog('PRECO_ABAIXO', { faltaCentavos: falta, itens: nomes.slice(0, 10) }, por);
  return true;
}

// Tirar/diminuir item: com PIN do supervisor se o caixa exigir; sempre fica na auditoria
async function tirarItem(idx, qtd) {
  const i = venda.itens[idx];
  if (!i) return;
  let por = ehDono() ? 'dono' : null;
  if (terminal && terminal.exigirPinRemoverItem && !ehDono()) { por = await pedirSupervisor(`tirar "${i.nome}" da venda`); if (!por) return; }
  const atual = venda.itens.indexOf(i);
  if (atual < 0) return;
  const tirar = Math.min(qtd, i.quantidade);
  i.quantidade -= tirar;
  if (i.quantidade <= 0) venda.itens.splice(atual, 1);
  registrarLog('CANCELAMENTO_ITEM', { nome: i.nome, quantidade: tirar, valorCentavos: i.unitarioCentavos * tirar }, por);
  renderRecibo(); renderGrade(); focarBusca();
}

function renderRecibo() {
  if (!raiz) return;
  venda.itens.forEach(ajustarAtacado);
  if (!venda.itens.length) venda.vale = null;
  salvarRascunho();
  raiz.querySelectorAll('[data-modo]').forEach(b => b.classList.toggle('ativo', b.dataset.modo === venda.modo));
  $('[data-titulo-recibo]').textContent = `RECIBO NÃO FISCAL / ${venda.modo === 'balcao' ? 'BALCÃO' : 'TELEFONE'}`;
  $('[data-sub-recibo]').textContent = venda.itens.length ? `${venda.itens.reduce((a, i) => a + i.quantidade, 0)} item(ns)` : 'Nova venda';
  const box = $('[data-itens]');
  box.innerHTML = venda.itens.length ? venda.itens.map((i, idx) => `
    <div class="pdv-item">
      <div class="pdv-item-qtd">
        <button type="button" data-menos="${idx}" aria-label="Diminuir">−</button><strong>${i.quantidade}</strong><button type="button" data-mais="${idx}" aria-label="Aumentar">+</button>
      </div>
      <div class="pdv-item-nome">${esc(i.nome)}${i.atacado ? ' <span class="pdv-tag-atacado">ATACADO</span>' : ''}${i.detalhes && i.detalhes.length ? `<small>${esc(i.detalhes.join(' · '))}</small>` : ''}</div>
      <strong class="pdv-item-valor">${reais(i.unitarioCentavos * i.quantidade)}</strong>
      <button type="button" class="pdv-item-tirar" data-tirar="${idx}" aria-label="Tirar ${esc(i.nome)}">✕</button>
    </div>`).join('') : '<p class="pdv-vazio">Bipe ou toque nos produtos para adicionar.</p>';
  box.querySelectorAll('[data-tirar]').forEach(b => b.onclick = () => { const i = venda.itens[Number(b.dataset.tirar)]; if (i) tirarItem(Number(b.dataset.tirar), i.quantidade); });
  box.querySelectorAll('[data-menos]').forEach(b => b.onclick = () => tirarItem(Number(b.dataset.menos), 1));
  box.querySelectorAll('[data-mais]').forEach(b => b.onclick = () => {
    const i = venda.itens[Number(b.dataset.mais)];
    const prod = produtos.find(p => p.id === i.produtoId);
    if (prod && disponivel(prod, i.variacao || null) - noRecibo(prod.id, i.variacao || null) < 1) return showToast(`Sem mais estoque de "${prod.nome}".`);
    i.quantidade += 1; renderRecibo(); renderGrade();
  });
  renderTotais();
}

const subtotal = () => venda.itens.reduce((a, i) => a + i.unitarioCentavos * i.quantidade, 0);
const frete = () => (venda.modo === 'telefone' && venda.tipo === 'entrega' ? Math.max(0, Number(venda.freteCentavos) || 0) : 0);
const total = () => Math.max(0, subtotal() - venda.descontoCentavos + venda.acrescimoCentavos + frete());
const valeAbatido = () => (venda.vale && venda.modo === 'balcao' ? Math.min(Number(venda.vale.saldoCentavos) || 0, total()) : 0);

function renderTotais() {
  if (!raiz) return;
  $('[data-totais]').innerHTML = `
    <div><span>Subtotal:</span><strong>${reais(subtotal())}</strong></div>
    <div><button type="button" class="pdv-link" data-desconto>Desconto:</button><strong>${venda.descontoCentavos ? '− ' : ''}${reais(venda.descontoCentavos)}</strong></div>
    <div><button type="button" class="pdv-link" data-acrescimo>Acréscimo:</button><strong>${reais(venda.acrescimoCentavos)}</strong></div>
    ${venda.modo === 'telefone' && venda.tipo === 'entrega' ? `<div><span>Taxa de entrega:</span><strong>${reais(frete())}</strong></div>` : ''}
    ${valeAbatido() ? `<div class="pdv-vale"><span>Vale-troca ${esc(venda.vale.codigo)} <button type="button" class="pdv-link" data-tirar-vale>tirar</button></span><strong>− ${reais(valeAbatido())}</strong></div>` : ''}`;
  $('[data-desconto]').onclick = editarDesconto;
  $('[data-acrescimo]').onclick = editarAcrescimo;
  const tv = $('[data-tirar-vale]');
  if (tv) tv.onclick = () => { venda.vale = null; renderTotais(); salvarRascunho(); focarBusca(); };
  $('[data-total]').textContent = reais(total() - valeAbatido());
  $('[data-barra-total]').textContent = reais(total() - valeAbatido());
  const n = venda.itens.reduce((a, i) => a + i.quantidade, 0);
  $('[data-barra-resumo]').textContent = `${n} ${n === 1 ? 'item' : 'itens'}`;
  $('[data-finalizar]').innerHTML = `${venda.modo === 'balcao' ? 'FINALIZAR VENDA' : 'LANÇAR PEDIDO'} <small class="pdv2-tecla">Alt+4</small>`;
  $('[data-finalizar]').disabled = !venda.itens.length;
}

// ID da venda separado antes de gravar: a autorização do PIN (desconto, consumo) fica presa a esta venda
function idDaVenda() {
  if (!venda.pedidoIdReservado) venda.pedidoIdReservado = doc(collection(db, 'lojas', AppState.lojaId, 'pedidos')).id;
  return venda.pedidoIdReservado;
}
// Desconto: "5,00" ou "10%". Funcionário precisa do PIN do dono.
async function editarDesconto() {
  if (!venda.itens.length) return showToast('Adicione itens primeiro.');
  const t = prompt('Desconto em R$ (ex.: 5,00) ou em % (ex.: 10%). Vazio = sem desconto.', venda.descontoCentavos ? (venda.descontoCentavos / 100).toFixed(2).replace('.', ',') : '');
  if (t === null) return focarBusca();
  let v;
  if (/%\s*$/.test(t)) { const pct = Number(t.replace('%', '').replace(',', '.')); v = Number.isFinite(pct) && pct >= 0 && pct <= 100 ? Math.round(subtotal() * pct / 100) : null; }
  else v = paraCentavos(t);
  if (v === null || v > subtotal()) return showToast('Desconto inválido.');
  let por = ehDono() ? 'dono' : null;
  if (v > 0 && !ehDono()) {
    por = await pedirSupervisor(`dar desconto de ${reais(v)}`, { tipo: 'desconto', pedidoId: idDaVenda(), valorCentavos: v });
    if (!por) return;
    venda.autorizacaoDescontoId = ultimaAutorizacao;
  }
  venda.descontoCentavos = v;
  if (v > 0) registrarLog('DESCONTO', { valorCentavos: v, subtotalCentavos: subtotal(), itens: venda.itens.length }, por);
  renderTotais(); salvarRascunho(); focarBusca();
}
function editarAcrescimo() {
  if (!venda.itens.length) return showToast('Adicione itens primeiro.');
  const t = prompt('Acréscimo em R$ (ex.: taxa de serviço, embalagem). Vazio = sem acréscimo.', venda.acrescimoCentavos ? (venda.acrescimoCentavos / 100).toFixed(2).replace('.', ',') : '');
  if (t === null) return focarBusca();
  const v = paraCentavos(t);
  if (v === null || v > 10000000) return showToast('Valor inválido.');
  venda.acrescimoCentavos = v;
  renderTotais(); salvarRascunho(); focarBusca();
}

// ===================== Cliente (modo telefone/entrega) =====================
function renderFormCliente() {
  const box = $('[data-form-cliente]');
  if (venda.modo !== 'telefone') { box.innerHTML = ''; return; }
  box.innerHTML = `
    <div class="pdv-cliente">
      <label>Telefone<input data-c="tel" type="tel" inputmode="tel" autocomplete="off" value="${esc(venda.tel)}" placeholder="(11) 99999-9999" /></label>
      <div class="pdv-sugestao" data-sugestao></div>
      <label>Nome do cliente<input data-c="nome" value="${esc(venda.nome)}" maxlength="80" placeholder="Ex.: Maria" /></label>
      <div class="pdv-tipo">
        <button type="button" data-tipo="retirada" class="${venda.tipo === 'retirada' ? 'ativo' : ''}">🏪 Retirada no balcão</button>
        <button type="button" data-tipo="entrega" class="${venda.tipo === 'entrega' ? 'ativo' : ''}">🛵 Entrega motoboy</button>
      </div>
      ${venda.tipo === 'entrega' ? `
        <label>Endereço e referência<input data-c="endereco" value="${esc(venda.endereco)}" maxlength="250" placeholder="Rua, número - bairro" /></label>
        ${htmlFreteEntrega(venda)}
        <label>Taxa de entrega (R$)<input data-c="frete" inputmode="decimal" value="${(frete() / 100).toFixed(2).replace('.', ',')}" /></label>` : ''}
      <div class="pdv-linha2">
        <label>Pagamento<select data-c="forma">${['dinheiro', 'pix', 'cartao', 'app'].map(f => `<option value="${f}" ${venda.forma === f ? 'selected' : ''}>${f === 'app' ? '📱 Pago no app (iFood, 99Food...)' : NOME_FORMA[f]}</option>`).join('')}</select></label>
        <label${venda.forma === 'dinheiro' ? '' : ' class="hidden"'} data-troco>Troco para (R$)<input data-c="trocoPara" inputmode="decimal" value="${esc(venda.trocoPara)}" placeholder="Ex.: 100" /></label>
      </div>
      <div class="pdv-app${venda.forma === 'app' ? '' : ' hidden'}" data-app>
        <div class="pdv-linha2">
          <label>Qual app?<select data-c="plataforma">${PLATAFORMAS.map(([id, nome]) => `<option value="${id}" ${venda.plataforma === id ? 'selected' : ''}>${nome}</option>`).join('')}</select></label>
          <label>Nº do pedido no app<input data-c="pedidoApp" maxlength="30" value="${esc(venda.pedidoApp)}" placeholder="Ex.: 4821" autocomplete="off" /></label>
        </div>
        <label${venda.plataforma === 'outro' ? '' : ' class="hidden"'} data-app-outro>Nome do app<input data-c="plataformaOutro" maxlength="30" value="${esc(venda.plataformaOutro)}" placeholder="Ex.: Delivery Much" /></label>
        <p class="gc-dica">✅ O cliente já pagou no app: o motoboy <strong>não cobra nada</strong> e o valor não entra na gaveta. O telefone pode ficar em branco.</p>
      </div>
      <label>Observação<input data-c="obs" value="${esc(venda.obs)}" maxlength="200" placeholder="Ex.: sem cebola, portão azul" /></label>
      ${lojaPedeCpf(AppState.lojaDados) ? `<label>CPF/CNPJ na nota (opcional)<input data-c="cpf" inputmode="numeric" maxlength="18" autocomplete="off" value="${esc(mascaraDigitando(venda.cpf || ''))}" placeholder="Em branco = sem CPF" /></label>` : ''}
    </div>`;
  box.querySelectorAll('[data-c]').forEach(el => {
    // Campo de texto: a cada tecla; lista de escolha: ao trocar (assim tocar na sugestão não redesenha a lista no meio do toque)
    el[el.tagName === 'SELECT' ? 'onchange' : 'oninput'] = () => {
      const c = el.dataset.c;
      if (c === 'frete') { const v = paraCentavos(el.value); venda.freteCentavos = v === null ? 0 : v; venda.freteEditado = true; renderTotais(); salvarRascunho(); return; }
      venda[c] = el.value;
      if (c === 'endereco' && enderecoMudou(venda)) { const i = box.querySelector('[data-fr-info]'); if (i) i.textContent = 'endereço mudou: calcule de novo'; }
      salvarRascunho();
      if (c === 'forma') { box.querySelector('[data-troco]').classList.toggle('hidden', el.value !== 'dinheiro'); box.querySelector('[data-app]').classList.toggle('hidden', el.value !== 'app'); }
      if (c === 'plataforma') box.querySelector('[data-app-outro]').classList.toggle('hidden', el.value !== 'outro');
      if (c === 'tel') sugerirCliente();
    };
  });
  ligarMascaraDocumento(box.querySelector('[data-c="cpf"]'));
  box.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => { venda.tipo = b.dataset.tipo; renderFormCliente(); renderTotais(); });
  if (venda.tipo === 'entrega') ligarFreteEntrega(box, venda, { aoMudar: () => { renderFormCliente(); renderTotais(); salvarRascunho(); }, subtotalCentavos: () => subtotal() });
  carregarClientes();
}

// Autocompletar pelo telefone: busca a lista de clientes da loja uma vez
async function carregarClientes() {
  if (clientes) return;
  clientes = [];
  try {
    const u = auth.currentUser;
    const r = await fetch('/api/clientes', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) clientes = d.clientes || [];
  } catch (_) {}
}
function sugerirCliente() {
  const box = raiz.querySelector('[data-sugestao]');
  const tel = String(venda.tel || '').replace(/\D/g, '');
  if (!box) return;
  if (tel.length < 4 || !clientes || !clientes.length) { box.innerHTML = ''; return; }
  const achados = clientes.filter(c => String(c.whatsapp).includes(tel)).slice(0, 3);
  box.innerHTML = achados.map((c, i) => `<button type="button" data-cli="${i}">👤 ${esc(c.nome)} · ${esc(c.whatsapp)}${c.ultimoEnderecoTexto ? `<small>${esc(c.ultimoEnderecoTexto)}</small>` : ''}</button>`).join('');
  box.querySelectorAll('[data-cli]').forEach(b => b.onclick = () => {
    const c = achados[Number(b.dataset.cli)];
    venda.tel = c.whatsapp; venda.nome = c.nome;
    if (c.ultimoEnderecoTexto) venda.endereco = c.ultimoEnderecoTexto;
    renderFormCliente();
  });
}

// ===================== Opções do produto (tamanho, cor, sabores...) =====================
function abrirOpcoes(prod, qtd) {
  const grupos = prod.grupos || [];
  const sel = {};
  const m = abrirModal(`
    <h3>${esc(prod.nome)}</h3>
    <p class="gc-dica">Use ← → para andar, Enter para marcar e Alt+4 para adicionar.</p>
    ${grupos.map((g, gi) => `
      <div class="pdv-grupo"><strong>${esc(g.titulo)}</strong> <small>${g.minimo ? `escolha ${g.minimo === (g.maximo || 1) ? g.minimo : `${g.minimo} a ${g.maximo || 1}`}` : `até ${g.maximo || 1}`}</small>
        <div class="pdv-opcoes">${(g.opcoes || []).map((o, oi) => `<button type="button" class="pdv-opcao${opcaoPausada(o) ? ' pausada' : ''}" data-g="${gi}" data-o="${oi}"${opcaoPausada(o) ? ' disabled title="Acabou por enquanto"' : ''}>${esc(o.nome)}${opcaoPausada(o) ? ' <small>· acabou</small>' : Number(o.precoCentavos) ? ` <small>+${reais(o.precoCentavos)}</small>` : ''}</button>`).join('')}</div>
      </div>`).join('')}
    <p class="pdv-aviso" data-aviso-var></p>
    <button type="button" class="btn-primary" data-ok>Adicionar (Alt+4)</button>`);
  const marcar = (b) => {
    const gi = Number(b.dataset.g), g = grupos[gi], o = g.opcoes[Number(b.dataset.o)];
    sel[gi] = sel[gi] || [];
    if (sel[gi].includes(o)) sel[gi] = sel[gi].filter(x => x !== o);
    else if ((g.maximo || 1) === 1) sel[gi] = [o];
    else if (sel[gi].length < (g.maximo || 1)) sel[gi].push(o);
    else return showToast(`Máximo de ${g.maximo} em "${g.titulo}".`);
    m.el.querySelectorAll(`[data-g="${gi}"]`).forEach(x => x.classList.toggle('ativo', sel[gi].includes(g.opcoes[Number(x.dataset.o)])));
    const v = variacaoDe(prod, sel);
    m.el.querySelector('[data-aviso-var]').textContent = v ? `Estoque desta opção: ${Math.max(0, disponivel(prod, v) - noRecibo(prod.id, v))} un.` : '';
  };
  m.el.querySelectorAll('.pdv-opcao').forEach(b => b.onclick = () => marcar(b));
  const ok = () => {
    const r = montarItem(prod, sel, AppState.lojaDados);
    if (r.erro) return showToast(r.erro);
    const v = variacaoDe(prod, sel);
    if (usaGrade(prod) && !v) return showToast('Escolha o tamanho e a cor.');
    m.fechar();
    colocarNoRecibo(prod, r.item, qtd, v);
  };
  m.el.querySelector('[data-ok]').onclick = ok;
  const botoes = [...m.el.querySelectorAll('.pdv-opcao:not([disabled])')];
  if (botoes[0]) botoes[0].focus();
  m.teclas = (e) => {
    const i = botoes.indexOf(document.activeElement);
    if (e.key === 'F4') { e.preventDefault(); ok(); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); (botoes[i + 1] || botoes[0]).focus(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); (botoes[i - 1] || botoes[botoes.length - 1]).focus(); }
  };
}
// Chave "Tamanho|Cor" da variação escolhida (só para produto com estoque por tamanho/cor)
function variacaoDe(prod, sel) {
  if (!usaGrade(prod)) return null;
  const g = prod.grupos || [];
  const nomeDe = (tipo) => { const gi = g.findIndex(x => x.tipo === tipo); if (gi < 0) return null; const o = (sel[gi] || [])[0]; return o ? o.nome : undefined; };
  const t = nomeDe('tamanho'), c = nomeDe('cor');
  if (t === undefined || c === undefined || (t === null && c === null)) return null;
  return chaveGradeNomes(t, c);
}

// ===================== Finalizar =====================
async function finalizar() {
  if (modais.length) return;
  if (!venda.itens.length) { showToast('Adicione itens primeiro.'); return focarBusca(); }
  if (!estado.caixaAberto) {
    showToast('Abra o caixa para vender.');
    if (await abrirTurno()) setTimeout(finalizar, 400);
    return;
  }
  const outro = turnoDeOutro();
  if (outro) return showToast(`Este caixa está com o turno de ${outro} aberto. Só essa pessoa vende aqui, ou feche o turno dela primeiro.`, 6000);
  if (!(await liberarPrecoAbaixo())) return;
  if (venda.modo === 'telefone') return lancarTelefone();
  const iniciais = valeAbatido() ? [{ forma: 'vale', valorCentavos: valeAbatido(), codigo: venda.vale.codigo }] : [];
  const salao = salaoDaLoja(AppState.lojaDados);
  const pag = await pedirPagamento(total(), iniciais, { mesa: salao.ativo && venda.modo === 'balcao' && !iniciais.length, pedidoId: idDaVenda() });
  if (!pag) return;
  if (pag.porMesa) return porNaContaDaMesa();
  await registrar({ status: 'concluido', pagamentos: pag.linhas, autorizadoConsumo: pag.autorizadoConsumo, autorizacaoConsumoId: pag.autorizacaoConsumoId, docNota: pag.docNota, levarMesa: pag.levarMesa || null });
}

// 🍽 Cliente pediu no caixa e vai comer na mesa: os itens entram na conta da mesa (não cobra agora).
// A cozinha recebe como rodada da mesa; o 10% desses itens vai para o garçom que atende a mesa.
function escolherMesa(titulo, dica) {
  return new Promise((resolver) => {
    const salao = salaoDaLoja(AppState.lojaDados);
    const ocupadas = new Map(mesasAbertas.map(x => [x.id, x]));
    const m = abrirModal(`<h3>${titulo}</h3><p class="gc-dica">${dica}</p>
      <div class="pdv-mesa-grade">${Array.from({ length: salao.mesas }, (_, i) => String(i + 1).padStart(2, '0')).map(n => {
        const x = ocupadas.get(n);
        return `<button type="button" data-n="${n}" class="${x ? 'ocupada' : ''}"><b>${n}</b><small>${x ? reais(contaMesaPdv(x).total) : 'livre'}</small></button>`;
      }).join('')}</div>
      <button type="button" class="btn-outline-sm" data-voltar style="margin-top:10px;">Voltar (Esc)</button>`, () => resolver(null));
    m.el.querySelectorAll('[data-n]').forEach(b => b.onclick = () => { m.fechar(true); resolver(b.dataset.n); });
    m.el.querySelector('[data-voltar]').onclick = () => m.fechar();
    setTimeout(() => m.el.querySelector('[data-n]')?.focus(), 30);
  });
}
async function porNaContaDaMesa() {
  if (venda.descontoCentavos || venda.acrescimoCentavos) return showToast('Desconto ou acréscimo não vai para a conta da mesa. Tire o ajuste (Alt+6) e dê o desconto quando fechar a conta da mesa.', 7000);
  const mesa = await escolherMesa('🍽 Pôr na conta de qual mesa?', 'Não cobra agora: os itens entram na conta da mesa e vão para a cozinha. O cliente paga tudo no fim.');
  if (!mesa) return;
  const itens = venda.itens.map(i => ({ produtoId: i.produtoId, quantidade: i.quantidade, selecoes: i.selecoes || {}, ...(i.escolhas ? { escolhas: i.escolhas } : {}), obs: i.obs || '', ...(i.variacao ? { variacao: i.variacao } : {}) }));
  const total0 = total();
  try {
    const r = await apiMesa({ acao: 'lancar', origem: 'caixa', mesa, chave: `cx${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`, itens });
    registrarLog('MESA_CAIXA', { mesa, totalCentavos: total0, itens: venda.itens.map(i => `${i.quantidade}x ${i.nome}`) });
    limparRascunho();
    venda = novaVenda(venda.modo);
    limparBuscaPdv();
    renderFormCliente(); renderRecibo(); renderGrade();
    showToast(`✅ Lançado na conta da mesa ${mesa}${r.ticketId ? ' e mandado para a cozinha' : ''}. Total da mesa: ${reais(r.conta ? r.conta.total : total0)}.`, 6000);
  } catch (err) {
    showToast(err instanceof TypeError || !err.status ? '📵 Sem internet: não deu para lançar na mesa. Tente de novo.' : err.message, 7000);
  }
}

async function lancarTelefone() {
  const tel = String(venda.tel || '').replace(/\D/g, '');
  const nome = String(venda.nome || '').trim();
  if (!nome) return showToast('Informe o nome do cliente.');
  if (tel && tel.length < 10) return showToast('Telefone com DDD, por favor.');
  if (venda.tipo === 'entrega' && String(venda.endereco || '').trim().length < 5) return showToast('Informe o endereço de entrega.');
  if (venda.forma === 'app' && venda.plataforma === 'outro' && String(venda.plataformaOutro || '').trim().length < 2) return showToast('Escreva o nome do app de entrega.');
  const troco = venda.forma === 'dinheiro' ? paraCentavos(venda.trocoPara) || 0 : 0;
  if (troco && troco < total()) return showToast(`O troco precisa ser para mais que ${reais(total())}.`);
  if (venda.forma === 'dinheiro' && terminal && !terminal.possuiGavetaDinheiro && venda.tipo === 'retirada') return showToast('Este caixa não tem gaveta de dinheiro: escolha Pix ou cartão, ou cobre a retirada no caixa com gaveta.', 6000);
  const docNota = lojaPedeCpf(AppState.lojaDados) ? lerDocumento(venda.cpf) : { ok: true, vazio: true };
  if (!docNota.ok) return showToast(`${docNota.erro} Ou deixe o CPF/CNPJ em branco.`, 6000);
  await registrar({ status: 'preparo', trocoParaCentavos: troco, docNota });
}

// 🍳 Vai para a cozinha? Exceção do produto (vaiParaKds true/false) ou o padrão da categoria (vaiParaKds:false = não vai).
export function vaiParaCozinha(prod, cats) {
  if (!prod) return true;
  if (prod.vaiParaKds === false) return false;
  if (prod.vaiParaKds === true) return true;
  const c = (cats || []).find(x => x && x.id === prod.categoriaId);
  return !(c && c.vaiParaKds === false);
}
// Manda o ticket da venda para a cozinha (tenta de novo algumas vezes: a venda pode estar subindo da fila do aparelho)
async function mandarParaCozinha(pedidoId, numero, tentativa = 0) {
  try {
    const r = await apiPdv({ acao: 'ticketCozinha', pedidoId, numeroPedido: numero || null });
    if (r.ticketId) showToast(AppState.lojaDados.layoutVitrine === 'varejo' ? `🧺 Mandado para a separação${numero ? ` (#${numero})` : ''}.` : `🍳 Mandado para a cozinha${numero ? ` (#${numero})` : ''}.`, 3500);
  } catch (err) {
    if (tentativa < 4 && (err instanceof TypeError || err.status === 409)) { setTimeout(() => mandarParaCozinha(pedidoId, numero, tentativa + 1), 4000 * (tentativa + 1)); return; }
    showToast(AppState.lojaDados.layoutVitrine === 'varejo' ? `⚠️ A separação não foi avisada${numero ? ` do #${numero}` : ''} (${err.message}). Avise quem separa.` : `⚠️ A cozinha não foi avisada${numero ? ` do #${numero}` : ''} (${err.message}). Avise a cozinha.`, 9000);
  }
}
// 🔔 Pedido do balcão pronto na cozinha: aparece no caixa com som até tocar em "Entregue"
let prontosCozinha = [], conhecidosProntos = new Set(), primeiraProntos = true;
function ligarProntosCozinha() {
  if (!recursoLoja('kds')) return;
  desligar.push(onSnapshot(query(collection(db, 'lojas', AppState.lojaId, 'cozinha'), where('status', 'in', ['novo', 'preparo'])), (snap) => {
    prontosCozinha = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(t => t.tipo === 'balcao' && t.pronto && !t.cancelado && (!terminal || !t.terminalId || t.terminalId === terminal.id))
      .sort((a, b) => (Number(a.criadoEmMs) || 0) - (Number(b.criadoEmMs) || 0));
    let novo = false;
    prontosCozinha.forEach(t => { if (!conhecidosProntos.has(t.id)) { conhecidosProntos.add(t.id); if (!primeiraProntos) novo = true; } });
    primeiraProntos = false;
    if (novo) bipeMesa();
    renderProntosCozinha();
  }, (err) => console.error('pdv prontos da cozinha', err)));
}
function renderProntosCozinha() {
  if (!raiz) return;
  let caixa = raiz.querySelector('.pdv-prontos-cozinha');
  if (!prontosCozinha.length) { if (caixa) caixa.remove(); return; }
  if (!caixa) { caixa = document.createElement('div'); caixa.className = 'pdv-prontos-cozinha'; caixa.setAttribute('role', 'status'); raiz.appendChild(caixa); }
  caixa.innerHTML = `<strong>🔔 Pronto na cozinha</strong>${prontosCozinha.slice(0, 6).map(t => `
    <div class="pdv-pronto-linha"><span>#${esc(t.numeroPedido || t.pedidoId.slice(0, 5))} · ${esc((t.itens || []).map(i => `${i.quantidade}x ${i.nome}`).join(', ').slice(0, 60))}</span>
      <button type="button" class="btn-primary" data-entregue="${esc(t.id)}">Entregue</button></div>`).join('')}`;
  caixa.querySelectorAll('[data-entregue]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await updateDoc(doc(db, 'lojas', AppState.lojaId, 'cozinha', b.dataset.entregue), { status: 'servido', servidoEm: serverTimestamp(), atualizadoEm: serverTimestamp() }); }
    catch (err) { console.error(err); b.disabled = false; showToast('Não foi possível marcar. Tente de novo.'); }
  });
}

// Grava a venda (pela fila: funciona igual com ou sem internet)
async function registrar({ status, pagamentos = null, trocoParaCentavos = 0, autorizadoConsumo = null, autorizacaoConsumoId = null, docNota = null, levarMesa = null }) {
  const ref = doc(db, 'lojas', AppState.lojaId, 'pedidos', idDaVenda());
  const telefone = venda.modo === 'telefone';
  const entrega = telefone && venda.tipo === 'entrega';
  const agora = Date.now();
  const itens = venda.itens.map(({ chave, ...i }) => i);
  const formas = pagamentos ? [...new Set(pagamentos.map(p => p.forma))] : [];
  const codigoRecibo = proximoRecibo();
  const vale = pagamentos ? pagamentos.find(p => p.forma === 'vale') : null;
  const consumo = pagamentos ? pagamentos.filter(p => p.forma === 'consumo').reduce((a, p) => a + p.valorCentavos, 0) : 0;
  const dados = {
    codigoRecibo,
    terminalId: terminal ? terminal.id : null,
    terminalNome: terminal ? nomeCurto(terminal) : null,
    ...(vale ? { valeTroca: vale.codigo, valeTrocaAbatidoCentavos: vale.valorCentavos } : {}),
    ...(consumo ? { consumoInternoCentavos: consumo } : {}),
    clienteNome: String(venda.nome || '').trim() || 'Cliente balcão',
    clienteWhatsapp: String(venda.tel || '').replace(/\D/g, ''),
    enderecoTexto: entrega ? String(venda.endereco).trim() : telefone ? 'Retirada no balcão' : 'Venda no balcão',
    tipoEntrega: entrega ? 'entrega' : 'retirada',
    itens,
    subtotalCentavos: subtotal(),
    descontoCentavos: venda.descontoCentavos,
    // Autorizações do PIN (o Firebase recusa desconto/consumo interno do funcionário sem elas)
    ...(venda.descontoCentavos > 0 && venda.autorizacaoDescontoId && !ehDono() ? { autorizacaoDescontoId: venda.autorizacaoDescontoId } : {}),
    ...(consumo && autorizacaoConsumoId && !ehDono() ? { autorizacaoConsumoId } : {}),
    ...(venda.autorizacaoPrecoId && !ehDono() ? { autorizacaoPrecoId: venda.autorizacaoPrecoId } : {}),
    acrescimoCentavos: venda.acrescimoCentavos,
    freteCentavos: frete(),
    totalCentavos: total(),
    formaPagamento: pagamentos ? (formas.length === 1 ? formas[0] : 'misto') : venda.forma,
    // 📱 Pago no app de entrega: já está pago (motoboy não cobra) e não é dinheiro/Pix/cartão da loja
    ...(telefone && !pagamentos && venda.forma === 'app' ? (() => {
      const id = PLATAFORMAS.some(([x]) => x === venda.plataforma) ? venda.plataforma : 'outro';
      const nome = id === 'outro' ? (String(venda.plataformaOutro || '').trim().slice(0, 30) || 'Outro app') : PLATAFORMAS.find(([x]) => x === id)[1];
      return { pagamentoStatus: 'aprovado', plataforma: { id, nome, pedido: String(venda.pedidoApp || '').trim().slice(0, 30) || null } };
    })() : {}),
    ...(pagamentos ? { pagamentos } : {}),
    trocoParaCentavos,
    observacao: String(venda.obs || '').trim().slice(0, 200) || null,
    ...(levarMesa ? { levarMesa } : {}),
    // CPF/CNPJ na nota: no pedido só mascarado; o número completo sobe para o servidor pela fila (fiscalDoc)
    ...(docNota && docNota.numero ? { fiscal: blocoFiscal(docNota) } : {}),
    status,
    origem: telefone ? 'telefone' : 'pdv',
    canal: 'balcao',
    turnoId: estado.caixaAberto ? estado.turnoId : null,
    operadorId: auth.currentUser ? auth.currentUser.uid : null,
    operadorNome: ctx.nome || null,
    adicionalChuva: Boolean(entrega && AppState.lojaDados.repasse && AppState.lojaDados.repasse.chuvaAtiva),
    // Frete congelado na criação: km, de onde veio o valor e o ganho do motoboy
    ...(entrega ? { ...camposFretePedido(venda, frete()), ...(venda.freteEditado ? { freteEditado: true } : {}) } : {})
  };
  const baixa = itens.filter(i => { const p = produtos.find(x => x.id === i.produtoId); return p && (p.controlarEstoque || usaGrade(p)); })
    .map(i => ({ produtoId: i.produtoId, quantidade: i.quantidade, selecoes: i.selecoes || {} }));
  // v295-B: com internet, o servidor confere itens × cardápio, soma × total e pagamentos × total antes de gravar.
  // Divergência bloqueia aqui (produto avulso/recarga fora do cardápio não bloqueia: fica marcado p/ o dono).
  if (navigator.onLine) {
    try {
      const conf = await comPrazo(apiPdv({ acao: 'conferirVenda', dados }), 6000);
      if (!conf.ok) {
        const d0 = (conf.divergencias || [])[0] || {};
        const detalhe = d0.tipo === 'preco_acima' || d0.tipo === 'preco_abaixo' ? `${d0.item}: ${reais(d0.cobradoCentavos)} (cardápio ${reais(d0.cardapioCentavos)})`
          : d0.tipo === 'pagamentos' ? `pagamentos ${reais(d0.pagamentosCentavos)} × total ${reais(d0.totalCentavos)}`
          : d0.tipo === 'total' ? `soma ${reais(d0.esperadoCentavos)} × total ${reais(d0.totalCentavos)}` : 'soma dos itens não bate';
        showToast(`⚠️ Venda não gravada: ${detalhe}. Corrija o item/valor e conclua de novo.`, 9000);
        return;
      }
    } catch (err) { if (err && err.status) { showToast(err.message, 7000); return; } /* sem resposta: grava na fila e o servidor carimba depois */ }
  }
  const entrada = { id: ref.id, dados, criadoEmMs: agora, concluido: status === 'concluido', baixa, numero: null, ...(vale ? { vale: { codigo: vale.codigo, valorCentavos: vale.valorCentavos } } : {}), ...(docNota && docNota.numero ? { fiscalDoc: docNota.numero } : {}) };
  await gravarFila([...lerFila(), entrada]); // só limpa o carrinho depois que a venda está guardada no aparelho
  registrarLog('VENDA', { codigoRecibo, pedidoId: ref.id, totalCentavos: dados.totalCentavos, formas, itens: itens.reduce((a, i) => a + i.quantidade, 0), tipo: telefone ? (entrega ? 'entrega' : 'retirada') : 'balcao', ...(dados.descontoCentavos ? { descontoCentavos: dados.descontoCentavos } : {}) });
  if (consumo) registrarLog('CONSUMO_INTERNO', { codigoRecibo, pedidoId: ref.id, valorCentavos: consumo, itens: itens.map(i => `${i.quantidade}x ${i.nome}`) }, autorizadoConsumo);
  renderRede();
  const recibo = { ...dados, id: ref.id, criadoEmMs: agora, numeroPedido: null, ...(docNota && docNota.numero ? { documentoNota: docNota.numero } : {}) };
  limparRascunho();
  venda = novaVenda(venda.modo);
  limparBuscaPdv();
  renderFormCliente(); renderRecibo(); renderGrade();
  $('[data-dir]').classList.remove('aberta');
  await processarFila();
  const salvo = lerFila().find(x => x.id === ref.id);
  recibo.numeroPedido = salvo ? salvo.numero : (entradaNumeros.get(ref.id) || null);
  recibo.pendente = Boolean(salvo);
  // 🍳 Venda do balcão com item que vai para a cozinha (categoria/produto): só esses itens aparecem na tela da cozinha.
  // Venda só de bebida etc. não vai. O servidor lê o pedido gravado e cria o ticket uma vez só.
  if (!levarMesa && status === 'concluido' && !telefone && recursoLoja('kds') && itens.some(i => vaiParaCozinha(produtos.find(x => x.id === i.produtoId), categorias))) {
    mandarParaCozinha(ref.id, recibo.numeroPedido);
  }
  // 💵 Pago agora e levar na mesa: a cozinha recebe como "levar na mesa NN · já pago" (não entra na conta da mesa)
  if (levarMesa) {
    apiMesa({ acao: 'levarMesa', mesa: levarMesa, pedidoId: ref.id, numeroPedido: recibo.numeroPedido, itens: itens.map(i => ({ produtoId: i.produtoId, quantidade: i.quantidade, selecoes: i.selecoes || {}, ...(i.escolhas ? { escolhas: i.escolhas } : {}), obs: i.obs || '' })) })
      .then(r => showToast(r.ticketId ? `🍽 Mandado para a cozinha: levar na mesa ${levarMesa} (já pago).` : `🍽 Avise o garçom: levar na mesa ${levarMesa}.`, 5000))
      .catch(err => showToast(`⚠️ Venda feita, mas a cozinha não foi avisada (${err.message}). Avise: levar na mesa ${levarMesa}.`, 9000));
  }
  ultimoRecibo = recibo;
  telaConcluida(recibo);
}

// Fila do aparelho: número → grava o pedido (mesmo ID, então repetir não duplica) → baixa o estoque (uma vez por pedido)
const entradaNumeros = new Map();
let processando = null;
function processarFila() {
  if (processando) return processando;
  processando = (async () => {
    // Cada passo regrava a fila ATUAL (com a venda que entrou no meio), nunca uma cópia antiga
    const salvar = (e) => gravarFila(lerFila().map(x => (x.id === e.id ? e : x)));
    for (const e of lerFila().slice()) {
      if (!navigator.onLine) break;
      // recusada pelo Firebase: fica guardada no aparelho, sem travar as outras (com o dono logado, tenta de novo)
      if (e.recusada && !ehDono()) continue;
      try {
        if (!e.numero) { e.numero = await numeroDoPedido(); salvar(e); }
        if (e.vale && !e.valeUsado) {
          try { await apiPdv({ acao: 'usarVale', codigo: e.vale.codigo, valorCentavos: e.vale.valorCentavos, pedidoId: e.id }); }
          catch (err) {
            if (err instanceof TypeError) throw err;
            // v295-B: vale não baixou (ex.: usado em outro caixa): o desconto fica, mas marcado na venda
            // pelo servidor e visível nas Exceções do dono — não some em silêncio.
            e.valeErro = { codigo: e.vale.codigo, valorCentavos: e.vale.valorCentavos, erro: String(err.message).slice(0, 160) };
            showToast(`⚠️ Vale ${e.vale.codigo}: ${err.message} A venda ${e.dados.codigoRecibo} ficou marcada para o dono conferir em Exceções.`, 9000);
          }
          e.valeUsado = true; salvar(e);
        }
        const ts = Timestamp.fromMillis(e.criadoEmMs);
        // Grava uma vez só: se já subiu, não regrava (o balcão pode ter mudado o status depois)
        if (!e.gravado) await comPrazo(setDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', e.id), {
          ...e.dados, numeroPedido: e.numero, criadoEm: ts, atualizadoEm: serverTimestamp(),
          ...(e.concluido ? { entregueEm: ts } : {}),
          ...(Date.now() - e.criadoEmMs > 60000 ? { pendenteConferenciaOffline: true } : {})
        }), 10000);
        e.gravado = true; salvar(e);
        if (e.valeErro && !e.valeErroMarcado) {
          try { await apiPdv({ acao: 'marcarValeErro', pedidoId: e.id, ...e.valeErro }); e.valeErroMarcado = true; salvar(e); }
          catch (err) { if (err instanceof TypeError || !err.status) throw err; e.valeErroMarcado = true; salvar(e); }
        }
        if (!e.conferidoServidor) {
          // Carimbo da conferência (itens/total/pagamentos); se falhar, as Exceções recalculam do mesmo jeito
          try {
            const conf = await apiPdv({ acao: 'conferirVenda', pedidoId: e.id });
            if (!conf.ok) showToast(`⚠️ Venda ${e.dados.codigoRecibo}: o servidor marcou divergência de valor para o dono conferir em Exceções.`, 9000);
          } catch (_) {}
          e.conferidoServidor = true; salvar(e);
        }
        if (e.fiscalDoc && !e.fiscalGuardado) {
          try { await chamarFiscal(AppState.lojaId, { acao: 'guardar', pedidoId: e.id, documento: e.fiscalDoc }); }
          catch (err) {
            if (err instanceof TypeError) throw err; // sem internet: tenta depois
            showToast(`⚠️ Venda ${e.dados.codigoRecibo}: o CPF/CNPJ não foi guardado (${err.message})`, 7000);
          }
          e.fiscalGuardado = true; delete e.fiscalDoc; salvar(e);
        }
        if (e.baixa.length) {
          try { await ctx.apiEstoque({ acao: 'venda', pedidoId: e.id, itens: e.baixa }); }
          catch (err) {
            if (err instanceof TypeError) throw err; // sem internet: tenta depois
            showToast(`⚠️ Venda #${e.numero} gravada, mas o estoque não baixou: ${err.message}`, 7000);
          }
        }
        if (e.concluido && e.dados.clienteWhatsapp && e.dados.clienteWhatsapp.length >= 10) carimbarPedido(e.id);
        entradaNumeros.set(e.id, e.numero);
        gravarFila(lerFila().filter(x => x.id !== e.id));
      } catch (err) {
        console.error('pdv fila', err);
        // Recusa das regras (ex.: desconto/consumo com autorização do PIN vencida): não adianta repetir.
        // A venda fica guardada neste aparelho e as próximas continuam subindo.
        if (!e.gravado && String(err && err.code || '').includes('permission-denied')) {
          e.recusada = 'O Firebase recusou a venda (desconto ou consumo interno sem PIN válido, ou venda guardada de outro operador).';
          salvar(e);
          showToast(`⚠️ Venda ${e.dados.codigoRecibo || ''} recusada: ${e.recusada} Ela ficou guardada neste aparelho; chame o dono.`, 10000);
          registrarLog('VENDA_RECUSADA', { pedidoId: e.id, codigoRecibo: e.dados.codigoRecibo || null, totalCentavos: Number(e.dados.totalCentavos) || 0 });
          continue;
        }
        break; // tenta de novo quando a internet voltar
      }
    }
    renderRede();
  })().finally(() => { processando = null; });
  return processando;
}
const comPrazo = (promessa, ms) => Promise.race([promessa, new Promise((_, rej) => setTimeout(() => rej(new Error('sem resposta do servidor')), ms))]);

// Próximo número na mesma sequência do site (1, 2, 3... no dia). Sem resposta: sorteia, para não travar o caixa.
async function numeroDoPedido() {
  try {
    const u = auth.currentUser;
    const r = await comPrazo(fetch('/api/numero', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId }) }), 8000);
    const d = await r.json().catch(() => ({}));
    if (r.ok && Number.isInteger(d.numero) && d.numero > 0) return d.numero;
  } catch (_) {}
  return Math.floor(100 + Math.random() * 900);
}

// ===================== Pagamento misto com troco (F4) =====================
// Devolve { linhas, autorizadoConsumo } ou null. iniciais: vale-troca já abatido.
function pedirPagamento(valorTotal, iniciais = [], opc = {}) {
  return new Promise((resolver) => {
    const linhas = [...iniciais];
    const gaveta = !terminal || terminal.possuiGavetaDinheiro;
    let forma = gaveta ? 'dinheiro' : 'pix';
    let autorizadoConsumo = null, autorizacaoConsumoId = null;
    const pago = () => linhas.reduce((a, l) => a + l.valorCentavos, 0);
    const falta = () => Math.max(0, valorTotal - pago());
    // Troco × gaveta: o saldo da gaveta é buscado ao abrir (sem internet, segue sem conferir)
    const saldoAntes = gaveta && estado.turnoId && navigator.onLine
      ? apiPdv({ acao: 'saldoGaveta' }).then(d => (d && Number.isFinite(d.saldoCentavos) ? d.saldoCentavos : null)).catch(() => null)
      : Promise.resolve(null);
    let reforcado = 0, conferindo = false;
    const m = abrirModal(`
      <h3>💰 Pagamento</h3>
      <div class="pdv-pag-total"><span>Total</span><strong>${reais(valorTotal)}</strong></div>
      ${lojaPedeCpf(AppState.lojaDados) ? `<label class="pdv-cpf">🧾 CPF/CNPJ na nota? <small>(opcional)</small><input data-cpf inputmode="numeric" maxlength="18" autocomplete="off" placeholder="Em branco = sem CPF" /></label>` : ''}
      ${opc.mesa ? `<div class="pdv-mesa-opc">
        <button type="button" class="btn-outline-sm" data-por-mesa>🍽 Pôr na conta da mesa <small>não cobra agora</small></button>
        <label class="pdv-levar"><input type="checkbox" data-levar /> <span>💵 Cobrar agora e <b>levar na mesa</b></span>
          <select data-levar-mesa aria-label="Número da mesa">${Array.from({ length: salaoDaLoja(AppState.lojaDados).mesas }, (_, i) => String(i + 1).padStart(2, '0')).map(n => `<option value="${n}">Mesa ${n}</option>`).join('')}</select></label>
      </div>` : ''}
      <p class="gc-dica">Teclas 1 a 5 escolhem a forma. Enter lança o valor. Dá para misturar (ex.: parte no Pix, parte em dinheiro).</p>
      <div class="pdv-formas">${FORMAS.map(f => `<button type="button" data-forma="${f.id}" ${f.id === 'dinheiro' && !gaveta ? 'disabled title="Este caixa não tem gaveta de dinheiro"' : ''}><span class="pdv2-fi" aria-hidden="true">${f.icone}</span>${f.nome}<kbd class="pdv2-k">${f.tecla}</kbd></button>`).join('')}</div>
      ${gaveta ? '' : '<p class="gc-dica">💡 Este caixa não tem gaveta: dinheiro só no caixa com gaveta.</p>'}
      <label data-rotulo>Valor recebido (R$)<input data-valor inputmode="decimal" autocomplete="off" /></label>
      <div class="pdv-troco" data-troco></div>
      <div class="pdv-pixqr hidden" data-pixqr></div>
      <button type="button" class="btn-outline-sm" data-add>➕ Lançar este pagamento (Enter)</button>
      <div class="pdv-pag-linhas" data-linhas></div>
      <div class="pdv-pag-falta" data-falta></div>
      <button type="button" class="pdv-finalizar" data-confirmar>CONFIRMAR VENDA <small class="pdv2-tecla">Alt+Enter</small></button>`, () => resolver(null));
    const el = m.el;
    const inp = el.querySelector('[data-valor]');
    const render = () => {
      el.querySelectorAll('[data-forma]').forEach(b => b.classList.toggle('ativo', b.dataset.forma === forma));
      el.querySelector('[data-rotulo]').firstChild.textContent = forma === 'dinheiro' ? 'Valor recebido (R$)' : forma === 'consumo' ? 'Valor de consumo interno / cortesia (R$)' : `Valor no ${NOME_FORMA[forma]} (R$)`;
      const v = paraCentavos(inp.value) || 0;
      const troco = forma === 'dinheiro' && v > falta() ? v - falta() : 0;
      el.querySelector('[data-troco]').innerHTML = troco ? `TROCO: <strong>${reais(troco)}</strong>` : '';
      // Pix: QR Code da chave da loja já com o valor (se o dono cadastrou a chave)
      const boxPix = el.querySelector('[data-pixqr]');
      const valorPix = forma === 'pix' && pixLoja() ? Math.min(v || falta(), falta()) : 0;
      boxPix.classList.toggle('hidden', !valorPix);
      if (!valorPix) boxPix.dataset.valor = '';
      else if (boxPix.dataset.valor !== String(valorPix)) {
        boxPix.dataset.valor = String(valorPix);
        clearTimeout(boxPix._t);
        boxPix._t = setTimeout(() => { if (el.isConnected && boxPix.dataset.valor === String(valorPix)) desenharPixLoja(boxPix, { valorCentavos: valorPix, compacto: true }); }, 250);
      }
      el.querySelector('[data-linhas]').innerHTML = linhas.map((l, i) => `<div><span>${NOME_FORMA[l.forma]}${l.codigo ? ` ${esc(l.codigo)}` : ''}${l.trocoCentavos ? ` <small>(recebeu ${reais(l.recebidoCentavos)}, troco ${reais(l.trocoCentavos)})</small>` : ''}</span><strong>${reais(l.valorCentavos)}</strong><button type="button" data-tirar-pag="${i}" aria-label="Tirar">✕</button></div>`).join('');
      el.querySelectorAll('[data-tirar-pag]').forEach(b => b.onclick = () => { linhas.splice(Number(b.dataset.tirarPag), 1); inp.value = (falta() / 100).toFixed(2).replace('.', ','); render(); inp.focus(); });
      el.querySelector('[data-falta]').innerHTML = falta() ? `Falta: <strong>${reais(falta())}</strong>` : '✅ Pago';
      el.querySelector('[data-confirmar]').disabled = falta() > 0; // só libera com o pagamento lançado (v293)
    };
    // focarCampo: vai para o valor (para digitar quanto recebeu); sem ele, o foco fica nas formas (teclas 1 a 5)
    const escolher = async (f, focarCampo = false) => {
      if (f === 'dinheiro' && !gaveta) { showToast('Este caixa não tem gaveta de dinheiro: use Pix ou cartão.'); return; }
      if (f === 'consumo' && !autorizadoConsumo) {
        if (!opc.pedidoId && !ehDono()) { showToast('Aqui o consumo interno não pode ser lançado: faça uma venda no caixa.', 6000); return; }
        autorizadoConsumo = await pedirSupervisor('lançar consumo interno / cortesia', { tipo: 'consumo', pedidoId: opc.pedidoId, valorCentavos: valorTotal });
        autorizacaoConsumoId = ultimaAutorizacao;
        if (!autorizadoConsumo || !el.isConnected) return;
      }
      forma = f; inp.value = (falta() / 100).toFixed(2).replace('.', ','); render();
      if (focarCampo) { inp.focus(); inp.select(); } else el.querySelector(`[data-forma="${f}"]`).focus();
    };
    const lancar = () => {
      if (!falta()) return true;
      const v = paraCentavos(inp.value);
      if (!v) { showToast('Digite o valor.'); return false; }
      if (forma === 'consumo' && !autorizadoConsumo) { showToast('Consumo interno precisa do PIN do supervisor.'); return false; }
      if (forma !== 'dinheiro' && v > falta()) { showToast(`No ${NOME_FORMA[forma]} o valor não pode passar de ${reais(falta())}.`); return false; }
      const valor = Math.min(v, falta());
      linhas.push({ forma, valorCentavos: valor, ...(forma === 'dinheiro' ? { recebidoCentavos: v, trocoCentavos: v - valor } : {}) });
      inp.value = falta() ? (falta() / 100).toFixed(2).replace('.', ',') : '';
      render();
      return true;
    };
    const campoCpf = el.querySelector('[data-cpf]');
    ligarMascaraDocumento(campoCpf);
    const confirmar = async () => {
      if (conferindo) return;
      const docNota = campoCpf ? lerDocumento(campoCpf.value) : { ok: true, vazio: true };
      if (!docNota.ok) { showToast(`${docNota.erro} Ou deixe em branco.`, 5000); campoCpf.focus(); return; }
      if (falta() && !lancar()) return;
      if (falta()) return;
      // Troco maior que o dinheiro que havia na gaveta antes da venda: a nota do cliente não vira troco
      const troco = linhas.reduce((a, l) => a + (l.trocoCentavos || 0), 0);
      if (troco > 0) {
        conferindo = true;
        const saldo = await Promise.race([saldoAntes, new Promise(r => setTimeout(() => r(null), 3000))]);
        if (saldo !== null && troco > saldo + reforcado) {
          const escolha = await avisoTrocoSemGaveta(troco, Math.max(0, saldo + reforcado));
          conferindo = false;
          if (!el.isConnected) return;
          if (escolha === 'exato') { linhas.forEach(l => { if (l.trocoCentavos) { l.recebidoCentavos = l.valorCentavos; l.trocoCentavos = 0; } }); render(); }
          else if (typeof escolha === 'number' && escolha > 0) reforcado += escolha;
          else { render(); return; }
        }
        conferindo = false;
        if (!el.isConnected) return;
      }
      m.fechar(true);
      const levar = el.querySelector('[data-levar]');
      resolver({ linhas, autorizadoConsumo: linhas.some(l => l.forma === 'consumo') ? autorizadoConsumo : null,
        autorizacaoConsumoId: linhas.some(l => l.forma === 'consumo') ? autorizacaoConsumoId : null, docNota,
        ...(levar && levar.checked ? { levarMesa: el.querySelector('[data-levar-mesa]').value } : {}) });
    };
    const porMesa = el.querySelector('[data-por-mesa]');
    if (porMesa) porMesa.onclick = () => { m.fechar(true); resolver({ porMesa: true }); };
    const levarSel = el.querySelector('[data-levar-mesa]');
    if (levarSel) levarSel.onchange = () => { el.querySelector('[data-levar]').checked = true; };
    el.querySelectorAll('[data-forma]').forEach(b => b.onclick = () => escolher(b.dataset.forma, true));
    el.querySelector('[data-add]').onclick = () => { if (lancar() && falta()) escolher(forma); };
    el.querySelector('[data-confirmar]').onclick = confirmar;
    inp.oninput = render;
    m.teclas = (e) => {
      const f = FORMAS.find(x => x.tecla === e.key);
      if (f && document.activeElement !== inp && document.activeElement !== campoCpf) { e.preventDefault(); escolher(f.id, true); return; }
      if (e.key === 'F4' || e.key === 'F10') { e.preventDefault(); confirmar(); }
      else if (e.key === 'Enter') {
        if (document.activeElement && document.activeElement.matches('[data-tirar-pag]')) return;
        e.preventDefault();
        if (!falta()) return confirmar();
        if (lancar()) { if (!falta()) confirmar(); else escolher(forma); } // pagamento misto: escolha a próxima forma (1 a 5)
      }
    };
    escolher(forma);
  });
}

// Troco sem dinheiro na gaveta: reforço (suprimento), cliente deu o valor certo, ou voltar
// Devolve o valor do reforço (número), 'exato' ou null (voltar)
function avisoTrocoSemGaveta(troco, saldo) {
  return new Promise((resolver) => {
    const m = abrirModal(`
      <h3>⚠️ Troco sem dinheiro na gaveta</h3>
      <div class="pdv-pag-total"><span>Troco</span><strong>${reais(troco)}</strong></div>
      <p class="pdv-aviso pdv-aviso-troco">A gaveta está com <b>${reais(saldo)}</b>. A nota do cliente não serve de troco. De onde vai sair o troco de <b>${reais(troco)}</b>?</p>
      <div class="pdv-troco-ops">
        <button type="button" class="pdv-finalizar" data-reforco>➕ Coloquei dinheiro na gaveta (reforço)</button>
        <form class="pdv-troco-ref hidden" data-form-ref novalidate>
          <label>Quanto você colocou na gaveta? (R$)<input data-ref inputmode="decimal" autocomplete="off" value="${((troco - saldo) / 100).toFixed(2).replace('.', ',')}" /></label>
          <button type="submit" class="btn-primary">Lançar reforço e concluir</button>
        </form>
        <button type="button" class="btn-outline-sm" data-exato>O cliente deu o valor certo (sem troco)</button>
        <button type="button" class="btn-outline-sm" data-voltar>Voltar</button>
      </div>
      <p class="pdv-erro" data-erro></p>`, () => resolver(null));
    const $m = (q) => m.el.querySelector(q);
    $m('[data-voltar]').onclick = () => m.fechar();
    $m('[data-exato]').onclick = () => { m.fechar(true); resolver('exato'); };
    $m('[data-reforco]').onclick = () => { $m('[data-form-ref]').classList.remove('hidden'); $m('[data-reforco]').classList.add('hidden'); const i = $m('[data-ref]'); i.focus(); i.select(); };
    $m('[data-form-ref]').onsubmit = async (e) => {
      e.preventDefault();
      const v = paraCentavos($m('[data-ref]').value) || 0;
      if (v < troco - saldo) { $m('[data-erro]').textContent = `Para dar o troco, coloque pelo menos ${reais(troco - saldo)}.`; return; }
      const btn = e.submitter || $m('[data-form-ref] button');
      btn.disabled = true;
      try {
        // v295-B: reforço grava pelo servidor (quem/valor na auditoria). Sem internet, grava direto
        // para não travar a venda — fica sem autorização e aparece marcado nas Exceções do dono.
        try {
          await comPrazo(apiPdv({ acao: 'lancarMovimento', turnoId: estado.turnoId, tipo: 'suprimento', valorCentavos: v, descricao: 'Reforço de troco (venda no caixa)', reforcoVenda: true }), 6000);
        } catch (err) {
          if (err && err.status) throw err; // servidor recusou (ex.: turno de outro operador): não grava por fora
          await Promise.race([
            updateDoc(doc(db, 'lojas', AppState.lojaId, 'turnos', estado.turnoId), {
              movimentos: arrayUnion({ tipo: 'suprimento', valorCentavos: v, descricao: 'Reforço de troco (venda no caixa)', em: Timestamp.now(), por: auth.currentUser?.uid || null })
            }),
            new Promise((_, rej) => setTimeout(() => rej(new Error('tempo')), 6000))
          ]);
          registrarLog('SUPRIMENTO', { valorCentavos: v, descricao: 'Reforço de troco (venda no caixa)', semServidor: true });
        }
        showToast(`Reforço de ${reais(v)} lançado.`);
        m.fechar(true); resolver(v);
      } catch (err) {
        console.error(err);
        btn.disabled = false;
        $m('[data-erro]').textContent = 'Não foi possível lançar o reforço agora. Confira a internet.';
      }
    };
  });
}

// ===================== Venda concluída: recibo, WhatsApp, RawBT =====================
function telaConcluida(r, { voltarMesa = null } = {}) {
  const tel = String(r.clienteWhatsapp || '').replace(/\D/g, '');
  const android = /Android/i.test(navigator.userAgent);
  const troco = (r.pagamentos || []).reduce((a, p) => a + (p.trocoCentavos || 0), 0);
  const m = abrirModal(`
    <div class="pdv-ok">
      <div class="pdv-ok-icone">✅</div>
      <h3>${r.status === 'concluido' ? 'Venda concluída' : textoLoja('Pedido enviado para a cozinha', AppState.lojaDados)}</h3>
      <p>${r.codigoRecibo ? `Recibo <strong>${esc(r.codigoRecibo)}</strong> · ` : ''}${r.numeroPedido ? `Pedido <strong>#${esc(r.numeroPedido)}</strong>` : `Nº provisório <strong>${esc(codigoProvisorio(r))}</strong>`} · ${reais(r.totalCentavos)}</p>
      ${troco ? `<p class="pdv-troco">TROCO: <strong>${reais(troco)}</strong></p>` : ''}
      ${r.pendente ? '<p class="pdv-aviso">📶 Sem internet: a venda ficou guardada neste aparelho e sobe sozinha quando a conexão voltar.</p>' : ''}
      <div class="pdv-ok-botoes">
        <button type="button" class="btn-outline-sm" data-imprimir>🖨 Imprimir</button>
        ${android ? `<a class="btn-outline-sm" data-externo data-rawbt href="${esc(linkRawbt(r))}">🖨 Impressora Bluetooth (RawBT)</a>` : ''}
        <a class="btn-outline-sm btn-whats" data-externo target="_blank" rel="noopener" href="https://wa.me/${tel.length >= 10 ? '55' + esc(tel.replace(/^55/, '')) : ''}?text=${encodeURIComponent(textoRecibo(r))}">📲 Enviar no WhatsApp</a>
        <button type="button" class="btn-outline-sm" data-copiar>📋 Copiar recibo</button>
        ${lojaEmiteNfce(AppState.lojaDados) && !r.pendente ? '<button type="button" class="btn-outline-sm" data-nfce>🧾 Emitir NFC-e</button>' : ''}
      </div>
      <p class="gc-dica" data-nfce-res></p>
      <label class="gc-check"><input type="checkbox" data-sempre ${lerPref('imprimirSempre') ? 'checked' : ''} /> Imprimir sempre ao finalizar</label>
      ${voltarMesa ? `<button type="button" class="pdv-finalizar pdv-voltar-mesa" data-voltar-mesa>${esc(voltarMesa.texto)}</button>` : ''}
      <button type="button" class="${voltarMesa ? 'btn-outline-sm pdv-nova-sec' : 'pdv-finalizar'}" data-nova-venda>NOVA VENDA (Enter)</button>
    </div>`);
  if (voltarMesa) m.el.querySelector('[data-voltar-mesa]').onclick = () => { m.fechar(true); abrirContaMesa(voltarMesa.numero); };
  m.el.querySelector('[data-imprimir]').onclick = () => imprimir(r);
  const btnNfce = m.el.querySelector('[data-nfce]');
  if (btnNfce) btnNfce.onclick = () => emitirNfce(r.id, btnNfce, m.el.querySelector('[data-nfce-res]'));
  m.el.querySelector('[data-copiar]').onclick = () => copiarTexto(textoRecibo(r)).then(ok => showToast(ok ? '📋 Recibo copiado. Cole no WhatsApp ou onde quiser.' : 'Não foi possível copiar neste aparelho.'));
  m.el.querySelectorAll('[data-externo]').forEach(a => a.addEventListener('click', () => { saidaEsperada = true; }));
  m.el.querySelector('[data-sempre]').onchange = (e) => gravarPref('imprimirSempre', e.target.checked);
  m.el.querySelector('[data-nova-venda]').onclick = () => { m.fechar(); focarBusca(); };
  m.teclas = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); m.fechar(); focarBusca(); }
    if (e.key === 'F9') { e.preventDefault(); imprimir(r); }
  };
  m.el.querySelector('[data-nova-venda]').focus();
  if (lerPref('imprimirSempre')) imprimir(r);
}
const codigoProvisorio = (r) => `OFF-${String(r.id).slice(-4).toUpperCase()}`;
const lerPref = (k) => { try { return localStorage.getItem(`pdv_${k}`) === '1'; } catch (_) { return false; } };
const gravarPref = (k, v) => { try { localStorage.setItem(`pdv_${k}`, v ? '1' : '0'); } catch (_) {} };

function reimprimir() {
  if (!ultimoRecibo) return showToast('Nenhuma venda para reimprimir ainda.');
  imprimir(ultimoRecibo);
}

// Recibo de 58 mm em um iframe escondido (não mexe na tela do caixa)
function htmlRecibo(r) {
  const linha = (a, b) => `<div class="l"><span>${a}</span><span>${b}</span></div>`;
  const data = new Date(r.criadoEmMs || Date.now()).toLocaleString('pt-BR');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Recibo</title><style>
    @page { size: 58mm auto; margin: 0; }
    body { width: 48mm; margin: 0 auto; padding: 2mm 0; font: 11px/1.35 'Courier New', monospace; color: #000; }
    .c { text-align: center; } .s { border-top: 1px dashed #000; margin: 4px 0; } .l { display: flex; justify-content: space-between; gap: 4px; }
    .g { font-size: 14px; font-weight: bold; } small { font-size: 9px; }
  </style></head><body>
    <div class="c"><strong>${esc(String(AppState.lojaDados.nome || '').toUpperCase())}</strong><br/>RECIBO NÃO FISCAL<br/>${r.codigoRecibo ? `<strong>${esc(r.codigoRecibo)}</strong><br/>` : ''}${r.numeroPedido ? `Pedido #${esc(r.numeroPedido)}` : esc(codigoProvisorio(r))}<br/>${esc(data)}</div>
    <div class="s"></div>
    ${esc(cabecalhoTerminal(r))}<br/>
    ${r.mesa ? `<strong>MESA ${esc(r.mesa.numero)}</strong>${r.mesa.parte ? ' · pagamento de parte da conta' : ' · conta fechada'}<br/>` : r.clienteNome && r.clienteNome !== 'Cliente balcão' ? `Cliente: ${esc(r.clienteNome)}<br/>` : ''}
    ${r.tipoEntrega === 'entrega' ? `Entrega: ${esc(r.enderecoTexto)}<br/>` : ''}
    ${r.observacao ? `Obs: ${esc(r.observacao)}<br/>` : ''}
    ${r.plataforma ? `<strong>📱 PAGO NO ${esc(nomeApp(r).toUpperCase())}${r.plataforma.pedido ? ` · pedido ${esc(r.plataforma.pedido)}` : ''}: NÃO COBRAR</strong><br/>` : ''}
    ${r.fiscal ? `CPF/CNPJ consumidor: ${esc(r.documentoNota ? formatarDocumento(r.documentoNota) : r.fiscal.documentoMascarado || '')}<br/>` : ''}
    <div class="s"></div>
    ${(r.itens || []).map(i => `${linha(`${esc(i.quantidade)}x ${esc(i.nome)}${i.atacado ? ' (atacado)' : ''}`, reais(i.unitarioCentavos * i.quantidade))}${i.detalhes && i.detalhes.length ? `<small>  ${esc(i.detalhes.join(' | '))}</small><br/>` : ''}`).join('')}
    <div class="s"></div>
    ${r.mesa && !r.mesa.parte ? `${linha('Consumo da mesa', reais(r.mesa.consumoCentavos))}${r.mesa.taxaTotalCentavos ? linha('Serviço (garçom)', reais(r.mesa.taxaTotalCentavos)) : ''}${r.mesa.pagoAntesCentavos ? linha('Pago antes', '-' + reais(r.mesa.pagoAntesCentavos)) : ''}`
      : r.mesa ? `${linha('Parte da conta', reais(r.subtotalCentavos))}${r.taxaServicoCentavos ? linha('Serviço (garçom)', reais(r.taxaServicoCentavos)) : ''}`
      : linha('Subtotal', reais(r.subtotalCentavos))}
    ${r.descontoCentavos ? linha('Desconto', '-' + reais(r.descontoCentavos)) : ''}
    ${r.acrescimoCentavos ? linha('Acréscimo', reais(r.acrescimoCentavos)) : ''}
    ${r.freteCentavos ? linha('Entrega', reais(r.freteCentavos)) : ''}
    <div class="l g"><span>TOTAL</span><span>${reais(r.totalCentavos)}</span></div>
    <div class="s"></div>
    ${(r.pagamentos || []).map(p => `${linha(esc(`${NOME_FORMA[p.forma] || p.forma}${p.codigo ? ` ${p.codigo}` : ''}`), reais(p.recebidoCentavos || p.valorCentavos))}${p.trocoCentavos ? linha('Troco', reais(p.trocoCentavos)) : ''}`).join('')}
    ${!r.pagamentos ? linha('Pagamento', esc(NOME_FORMA[r.formaPagamento] || r.formaPagamento)) + (r.trocoParaCentavos ? linha('Troco p/', reais(r.trocoParaCentavos)) : '') : ''}
    <div class="s"></div>
    <div class="c"><small>Documento sem valor fiscal.${r.fiscal ? '<br/>Comprovante com CPF/CNPJ para emissão fiscal. Não é a Nota Fiscal Paulista.' : ''}<br/>Obrigado pela preferência!</small></div>
  </body></html>`;
}
// "TERMINAL: CX1 | OP: Rodrigo" (venda de outro caixa mostra o caixa dela; cobrança de retirada mostra este caixa)
function cabecalhoTerminal(r) {
  const t = r.terminalId || (terminal && terminal.id) || '-';
  const op = String(r.operadorNome || (ctx && ctx.nome) || '-').split(/\s+/)[0];
  return `TERMINAL: ${t} | OP: ${op}`;
}
function imprimir(r) { imprimirHtml(htmlRecibo(r)); }
function imprimirHtml(html) {
  let fr = document.getElementById('pdv-iframe-recibo');
  if (!fr) {
    fr = document.createElement('iframe');
    fr.id = 'pdv-iframe-recibo';
    fr.setAttribute('aria-hidden', 'true');
    fr.style.cssText = 'position:fixed; width:0; height:0; border:0; right:0; bottom:0; visibility:hidden;';
    document.body.appendChild(fr);
  }
  const voltar = document.activeElement;
  fr.onload = () => {
    try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (err) { console.error(err); showToast('Não foi possível imprimir.'); }
    // Depois da impressão, o teclado volta para o caixa (senão Enter/F4 iriam para o recibo escondido)
    setTimeout(() => { try { window.focus(); if (voltar && voltar.isConnected) voltar.focus(); else focarBusca(); } catch (_) {} }, 0);
  };
  fr.srcdoc = html;
}

// Texto simples (32 colunas) para WhatsApp e impressora Bluetooth (app RawBT no Android)
function textoRecibo(r) {
  const col = (a, b) => { a = String(a); b = String(b); const n = Math.max(1, 32 - a.length - b.length); return a.length + b.length >= 32 ? `${a}\n${' '.repeat(Math.max(0, 32 - b.length))}${b}` : a + ' '.repeat(n) + b; };
  const s = '-'.repeat(32);
  return [
    String(AppState.lojaDados.nome || '').toUpperCase(),
    'RECIBO NAO FISCAL',
    ...(r.codigoRecibo ? [r.codigoRecibo] : []),
    r.numeroPedido ? `Pedido #${r.numeroPedido}` : codigoProvisorio(r),
    new Date(r.criadoEmMs || Date.now()).toLocaleString('pt-BR'),
    cabecalhoTerminal(r),
    ...(r.fiscal ? [`CPF/CNPJ: ${r.documentoNota ? formatarDocumento(r.documentoNota) : r.fiscal.documentoMascarado || ''}`] : []),
    s,
    ...(r.mesa ? [`MESA ${r.mesa.numero}${r.mesa.parte ? ' (parte da conta)' : ' (conta fechada)'}`] : []),
    ...(r.itens || []).map(i => col(`${i.quantidade}x ${i.nome}`.slice(0, 40), reais(i.unitarioCentavos * i.quantidade))),
    s,
    ...(r.mesa && r.mesa.taxaTotalCentavos ? [col('Servico (garcom)', reais(r.mesa.taxaTotalCentavos))] : r.taxaServicoCentavos ? [col('Servico (garcom)', reais(r.taxaServicoCentavos))] : []),
    ...(r.mesa && r.mesa.pagoAntesCentavos ? [col('Pago antes', '-' + reais(r.mesa.pagoAntesCentavos))] : []),
    ...(r.descontoCentavos ? [col('Desconto', '-' + reais(r.descontoCentavos))] : []),
    ...(r.acrescimoCentavos ? [col('Acrescimo', reais(r.acrescimoCentavos))] : []),
    ...(r.freteCentavos ? [col('Entrega', reais(r.freteCentavos))] : []),
    col('TOTAL', reais(r.totalCentavos)),
    ...(r.pagamentos || []).flatMap(p => [col(NOME_FORMA[p.forma] || p.forma, reais(p.recebidoCentavos || p.valorCentavos)), ...(p.trocoCentavos ? [col('Troco', reais(p.trocoCentavos))] : [])]),
    s,
    'Documento sem valor fiscal.',
    ...(r.fiscal ? ['Comprovante com CPF/CNPJ para', 'emissao fiscal. Nao e a NFP.'] : [])
  ].join('\n');
}
function linkRawbt(r) {
  const bytes = new TextEncoder().encode(textoRecibo(r) + '\n\n\n');
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return `rawbt:base64,${btoa(bin)}`;
}

// ===================== Gaveta "Delivery": retiradas para cobrar, motoboys e vendas do turno =====================
function abrirDelivery() {
  const m = abrirModal('<div class="pdv-delivery" data-conteudo></div>', null, 'pdv-modal-lateral');
  const box = m.el.querySelector('[data-conteudo]');
  let vendasTurno = [];
  let pararVendas = null;
  let filtro = null; // 'novo' | 'preparo' | 'pronto' | null (todos): os contadores viram filtro
  const abertosItens = new Set();
  let verVendas = false;
  const minDesde = (t) => { const ms = t?.toMillis ? t.toMillis() : (t ? Date.parse(t) : 0); return ms ? Math.max(0, Math.round((Date.now() - ms) / 60000)) : null; };
  const haMin = (t) => { const n = minDesde(t); return n === null ? '' : n < 1 ? 'agora' : n < 60 ? `há ${n} min` : `há ${Math.floor(n / 60)} h ${n % 60} min`; };
  const trocoDe = (p) => (p.formaPagamento === 'dinheiro' && p.pagamentoStatus !== 'aprovado' && Number(p.totalCentavos) > 0 && p.trocoParaCentavos > p.totalCentavos ? p.trocoParaCentavos - p.totalCentavos : 0);
  const pagamentoDe = (p) => (p.plataforma ? `📱 pago no ${esc(nomeApp(p))}` : p.pagamentoStatus === 'aprovado' ? '✅ pago online' : esc(NOME_FORMA[p.formaPagamento] || p.formaPagamento || ''));
  const numero = (p) => `#${esc(p.numeroPedido || p.id.slice(0, 4))}`;
  const nome1 = (p) => esc(String(p.clienteNome || '').split(/\s+/)[0]);
  const bairro = (p) => esc((p.enderecoPartes && p.enderecoPartes.bairro) || '');
  const itensDe = (p) => (abertosItens.has(p.id) ? `<ul class="pdv-del-itens">${(p.itens || []).map(i => `<li>${esc(i.quantidade)}x ${esc(i.nome)}${i.detalhes?.length ? ` <small>(${esc(i.detalhes.join(', '))})</small>` : ''}</li>`).join('') || '<li>Sem itens</li>'}${p.observacao ? `<li class="pdv-del-obs">📝 ${esc(p.observacao)}</li>` : ''}</ul>` : '');
  const secao = (titulo, n, corpo, vazio) => (n ? `<h4>${titulo} (${n})</h4>${corpo}` : `<p class="pdv-del-vazio">${titulo}: ${vazio}</p>`);
  const render = () => {
    const ret = retiradasParaCobrar();
    const rua = pedidosAbertos.filter(p => p.status === 'entrega');
    const naLoja = entregasNaLoja();
    const qtd = (et) => naLoja.filter(p => etapaEntrega(p) === et).length;
    const ORDEM = { novo: 0, preparo: 1, pronto: 2 };
    const lista = (filtro ? naLoja.filter(p => etapaEntrega(p) === filtro) : naLoja).slice().sort((a, b) => (ORDEM[etapaEntrega(a)] ?? 3) - (ORDEM[etapaEntrega(b)] ?? 3));
    const NOME_ETAPA = { novo: 'Novos', preparo: 'Em preparo', pronto: 'Prontos p/ motoboy' };
    const botaoEtapa = (p) => {
      const et = etapaEntrega(p);
      if (et === 'novo') return `<button type="button" class="btn-primary pdv-del-passo" data-aceitar="${esc(p.id)}">✅ Aceitar</button>`;
      if (et === 'preparo') return `<button type="button" class="btn-primary pdv-del-passo" data-pronto="${esc(p.id)}">📦 Está pronto</button>`;
      return `<button type="button" class="btn-primary pdv-del-passo" data-despachar="${esc(p.id)}">🛵 Escolher motoboy</button>`;
    };
    const contador = (et, icone) => `<button type="button" class="pdv-del-cont${qtd(et) ? ' tem-' + et : ''}${filtro === et ? ' ativo' : ''}" data-filtro="${et}" aria-pressed="${filtro === et}"><strong>${icone} ${qtd(et)}</strong><small>${NOME_ETAPA[et]}</small></button>`;
    const cardLoja = (p) => {
      const t = trocoDe(p);
      return `<div class="pdv-del-card pdv-del-${etapaEntrega(p)}">
        <div class="pdv-del-cab"><strong>${numero(p)} · ${nome1(p)}</strong><span>${reais(p.totalCentavos)}</span></div>
        <small>${bairro(p) ? '📍 ' + bairro(p) + ' · ' : ''}${haMin(p.criadoEm)}${p.canal === 'balcao' ? ' · balcão/telefone' : ' · site'}${p.reservadoPor ? ' · 📌 reservado' : ''}</small>
        <small>💳 ${pagamentoDe(p)}</small>
        ${t ? `<div class="pdv-del-troco">💵 Levar troco ${reais(t)} <small>(cliente paga com ${reais(p.trocoParaCentavos)})</small></div>` : ''}
        ${itensDe(p)}
        <div class="pdv-del-acoes"><button type="button" class="btn-outline-sm" data-itens="${esc(p.id)}">${abertosItens.has(p.id) ? 'Esconder itens' : 'Ver itens'}</button>${botaoEtapa(p)}</div>
      </div>`;
    };
    box.innerHTML = `
      <div class="pdv-del-topo"><h3>🔔 Delivery</h3><button type="button" class="btn-outline-sm" data-fechar-modal>✕</button></div>
      ${avisosMotoboy && avisosMotoboy.avisos().length ? `<h4 class="pdv-del-acerto-tit">🛵 Motoboy entregando no caixa (${avisosMotoboy.avisos().length})</h4><div class="pdv-del-acertos" data-acertos-moto></div>` : ''}
      <h4>🛵 Pedidos de entrega na loja (${naLoja.length})</h4>
      <div class="pdv-del-contadores" role="group" aria-label="Mostrar só">
        ${contador('novo', '🆕')}<span class="pdv-del-seta" aria-hidden="true">→</span>${contador('preparo', '🍳')}<span class="pdv-del-seta" aria-hidden="true">→</span>${contador('pronto', '📦')}
      </div>
      ${filtro ? `<p class="pdv-del-filtro">Mostrando só: <strong>${NOME_ETAPA[filtro]}</strong> <button type="button" class="tm-link" data-filtro="">Ver todos</button></p>` : ''}
      ${lista.map(cardLoja).join('') || `<p class="pdv-del-vazio">${filtro ? `Nenhum pedido em “${NOME_ETAPA[filtro]}”.` : 'Nenhum pedido de entrega na loja agora.'}</p>`}
      ${secao('🛵 Na rua', rua.length, rua.map(p => {
        const t = trocoDe(p);
        return `<div class="pdv-del-card pdv-del-rua">
          <div class="pdv-del-cab"><strong>${numero(p)} · 🛵 ${esc(p.motoboyNome || 'motoboy')}</strong><span>${reais(p.totalCentavos)}</span></div>
          <small>${bairro(p) ? '📍 ' + bairro(p) + ' · ' : ''}${p.saiuParaEntregaEm ? 'saiu ' + haMin(p.saiuParaEntregaEm) : 'na rua'} · 💳 ${pagamentoDe(p)}</small>
          ${t ? `<div class="pdv-del-troco">💵 Leva troco ${reais(t)}</div>` : ''}
          ${p.pagamentoStatus === 'aprovado' ? '' : `<div class="pdv-del-acoes"><button type="button" class="btn-outline-sm" data-forma-real="${esc(p.id)}" title="O cliente pagou de outro jeito">💱 Cliente pagou diferente</button></div>`}
        </div>`;
      }).join(''), 'nenhuma entrega')}
      ${secao('🏪 Retiradas para cobrar', ret.length, ret.map(p => `<div class="pdv-del-linha">
        <span><strong>#${esc(p.numeroPedido || p.id.slice(0, 4))}</strong> ${esc(String(p.clienteNome || '').split(/\s+/)[0])} · ${reais(p.totalCentavos)}
          <small>${p.plataforma ? `📱 já pago no ${esc(nomeApp(p))}${p.plataforma.pedido ? ` #${esc(p.plataforma.pedido)}` : ''}` : p.pagamentoStatus === 'aprovado' ? '✅ já pago online' : esc(NOME_FORMA[p.formaPagamento] || p.formaPagamento || '')}${p.status === 'novo' ? ' · aguardando aceite' : p.pronto ? ' · pronto' : ' · em preparo'}${p.clienteChegouEm ? ' · 🙋 chegou' : ''}</small></span>
        <button type="button" class="btn-primary" data-cobrar="${esc(p.id)}">${p.pagamentoStatus === 'aprovado' ? '✅ Entregar' : '💰 Cobrar'}</button>
      </div>`).join(''), 'nenhuma esperando')}
      <h4>💰 Dinheiro dos motoboys</h4>
      <div class="pdv-del-dinheiro">
        <button type="button" class="btn-outline-sm pdv-largo" data-troco-moto>💵 Dar troco ao motoboy</button>
        <button type="button" class="btn-outline-sm pdv-largo" data-acertos>${cadeadoPro('🧾 Acerto dos motoboys')}</button>
        <button type="button" class="btn-outline-sm pdv-largo" data-equipe-pagar>${cadeadoPro('💰 Equipe a pagar')}</button>
      </div>
      ${!estado.turnoId ? '<p class="pdv-del-vazio">🧾 Vendas do balcão: abra o caixa para ver as vendas do turno.</p>' : `
      <button type="button" class="btn-outline-sm pdv-largo pdv-del-vervendas" data-ver-vendas aria-expanded="${verVendas}">${verVendas ? '▾' : '▸'} 🧾 ${verVendas ? 'Esconder' : 'Ver'} vendas do balcão (${vendasTurno.length})</button>
      ${verVendas ? (vendasTurno.slice(0, 40).map(p => `<div class="pdv-del-linha">
        <span><strong>#${esc(p.numeroPedido || '')}</strong> ${p.criadoEm?.toDate ? p.criadoEm.toDate().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''} · ${reais(p.totalCentavos)} <small>${esc(NOME_FORMA[p.formaPagamento] || p.formaPagamento || '')}</small></span>
        <span class="pdv-del-botoes"><button type="button" class="btn-outline-sm" data-reimp="${esc(p.id)}">🖨 Reimprimir</button><button type="button" class="btn-outline-sm gc-perigo" data-estornar="${esc(p.id)}">Estornar</button></span>
      </div>`).join('') || '<p class="pdv-del-vazio">Nenhuma venda ainda.</p>') : ''}`}`;
    box.querySelector('[data-fechar-modal]').onclick = () => m.fechar();
    if (avisosMotoboy) avisosMotoboy.desenharEm(box.querySelector('[data-acertos-moto]'));
    box.querySelectorAll('[data-filtro]').forEach(b => b.onclick = () => { const f = b.dataset.filtro || null; filtro = filtro === f ? null : f; render(); });
    box.querySelectorAll('[data-itens]').forEach(b => b.onclick = () => { const id = b.dataset.itens; if (abertosItens.has(id)) abertosItens.delete(id); else abertosItens.add(id); render(); });
    const bv = box.querySelector('[data-ver-vendas]');
    if (bv) bv.onclick = () => { verVendas = !verVendas; render(); };
    box.querySelector('[data-troco-moto]').onclick = () => { if (!estado.caixaAberto || !estado.turnoId) { showToast('Abra o caixa primeiro: o troco sai da gaveta.'); return; } m.fechar(); enviarTrocoMotoboy(); };
    box.querySelector('[data-acertos]').onclick = () => { if (!exigirPro('O acerto dos motoboys')) return; m.fechar(); abrirAcertos(contextoAcerto()); };
    box.querySelector('[data-equipe-pagar]').onclick = () => { if (!exigirPro('O pagamento da equipe')) return; m.fechar(); abrirEquipeAPagar(contextoAcerto()); };
    box.querySelectorAll('[data-cobrar]').forEach(b => b.onclick = () => cobrarRetirada(pedidosAbertos.find(p => p.id === b.dataset.cobrar), m));
    box.querySelectorAll('[data-aceitar]').forEach(b => b.onclick = () => avancarEntrega(pedidosAbertos.find(p => p.id === b.dataset.aceitar), 'aceitar', b));
    box.querySelectorAll('[data-pronto]').forEach(b => b.onclick = () => avancarEntrega(pedidosAbertos.find(p => p.id === b.dataset.pronto), 'pronto', b));
    box.querySelectorAll('[data-despachar]').forEach(b => b.onclick = async () => {
      const p = pedidosAbertos.find(x => x.id === b.dataset.despachar);
      if (!p) return;
      m.fechar();
      // Mesma tela "Quem vai entregar?" do painel do Balcão (motoboy do app ou entregador da loja)
      try { const { despacharParaEntregador } = await import('./balcao.js'); await despacharParaEntregador(p, { caixa: estado && estado.turnoId ? { turnoId: estado.turnoId, terminalId: terminal ? terminal.id : null } : null }); }
      catch (err) { console.error(err); showToast('Não foi possível abrir a lista de motoboys.'); }
    });
    box.querySelectorAll('[data-forma-real]').forEach(b => b.onclick = () => trocarFormaReal(pedidosAbertos.find(p => p.id === b.dataset.formaReal)));
    box.querySelectorAll('[data-reimp]').forEach(b => b.onclick = () => { const p = vendasTurno.find(x => x.id === b.dataset.reimp); if (p) imprimir(paraRecibo(p)); });
    box.querySelectorAll('[data-estornar]').forEach(b => b.onclick = () => estornar(vendasTurno.find(x => x.id === b.dataset.estornar)));
  };
  m.el.querySelector('.pdv-delivery').__render = render;
  render();
  if (estado.turnoId) {
    pararVendas = onSnapshot(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('turnoId', '==', estado.turnoId)), (s) => {
      vendasTurno = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => p.canal === 'balcao' && p.status === 'concluido')
        .sort((a, b) => (b.criadoEm?.toMillis?.() || 0) - (a.criadoEm?.toMillis?.() || 0));
      if (box.isConnected) render();
    }, (err) => console.error('vendas turno', err));
  }
  m.aoFechar = () => { if (pararVendas) pararVendas(); };
}
// Botões em sequência do pedido de entrega: Aceitar (novo → em preparo) e Marcar pronto (libera para os motoboys)
async function avancarEntrega(p, passo, botao) {
  if (!p) return;
  if (botao) botao.disabled = true;
  try {
    const ref = doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id);
    if (passo === 'aceitar') {
      if (p.status !== 'novo') return;
      await updateDoc(ref, { status: 'preparo', aceitoEm: serverTimestamp(), atualizadoEm: serverTimestamp() });
      avisarCliente(p.id);
      showToast(`Pedido #${p.numeroPedido || ''} aceito: foi para o preparo.`);
    } else {
      if (p.status !== 'preparo') return;
      await updateDoc(ref, { pronto: true, prontoEm: serverTimestamp(), liberadoEm: serverTimestamp(), atualizadoEm: serverTimestamp() });
      showToast(`📦 Pedido #${p.numeroPedido || ''} pronto: os motoboys já estão vendo.`);
    }
    try { navigator.vibrate && navigator.vibrate(40); } catch (_) {}
  } catch (err) { console.error(err); showToast('Não foi possível agora. Tente de novo.'); if (botao) botao.disabled = false; }
}
const paraRecibo = (p) => ({ ...p, criadoEmMs: p.criadoEm?.toMillis ? p.criadoEm.toMillis() : Date.now() });

// Retirada do site/telefone: cobra no caixa (o estoque já foi baixado quando o pedido foi feito)
async function cobrarRetirada(p, modalDelivery) {
  if (!p) return;
  if (!estado.caixaAberto) { showToast('Abra o caixa primeiro.'); return; }
  let pagamentos = null;
  if (p.pagamentoStatus !== 'aprovado') {
    modalDelivery.fechar();
    const pag = await pedirPagamento(Number(p.totalCentavos) || 0);
    if (!pag) return;
    pagamentos = pag.linhas;
  } else if (!confirm(`Entregar o pedido #${p.numeroPedido || ''} (${p.plataforma ? `já pago no ${nomeApp(p)}` : 'já pago online'})?`)) return;
  const formas = pagamentos ? [...new Set(pagamentos.map(x => x.forma))] : [];
  try {
    await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), {
      status: 'concluido', entregueEm: serverTimestamp(), atualizadoEm: serverTimestamp(),
      ...(pagamentos ? { pagamentos, formaPagamento: formas.length === 1 ? formas[0] : 'misto', recebidoNoCaixaPor: auth.currentUser ? auth.currentUser.uid : null } : {}),
      // o dinheiro entra no caixa aberto que cobrou (as regras recusam cobrar num caixa já fechado)
      ...(estado.turnoId && p.turnoId !== estado.turnoId ? { turnoId: estado.turnoId } : {}),
      ...(terminal ? { recebidoNoTerminal: terminal.id } : {})
    });
    registrarLog('VENDA', { pedidoId: p.id, numeroPedido: p.numeroPedido || null, totalCentavos: Number(p.totalCentavos) || 0, tipo: 'cobranca_retirada', formas });
    if (p.clienteWhatsapp) carimbarPedido(p.id);
    const r = paraRecibo({ ...p, status: 'concluido', ...(pagamentos ? { pagamentos, formaPagamento: formas.length === 1 ? formas[0] : 'misto' } : {}) });
    ultimoRecibo = r;
    telaConcluida(r);
  } catch (err) { console.error(err); showToast('Não foi possível concluir. Tente de novo.'); }
}

// Estorno: PIN do dono (para funcionário), motivo e se os itens voltam ao estoque
async function estornar(p) {
  if (!p) return;
  const por = await pedirSupervisor(`estornar a venda ${p.codigoRecibo || `#${p.numeroPedido || ''}`}`, { tipo: 'cancelar', pedidoId: p.id, valorCentavos: Number(p.totalCentavos) || 0 });
  if (!por) return;
  const autorizacaoId = ultimaAutorizacao;
  // Venda de um caixa já fechado (selado): o fechamento antigo não muda; o valor sai do caixa aberto agora
  let estornoNoTurnoId = null;
  if (p.turnoId && p.turnoId !== estado.turnoId) {
    try {
      const t = await getDoc(doc(db, 'lojas', AppState.lojaId, 'turnos', p.turnoId));
      if (t.exists() && t.data().status === 'fechado') {
        if (!estado.caixaAberto || !estado.turnoId) return showToast('Esta venda é de um caixa já fechado: abra o caixa para fazer o estorno (o valor sai do caixa aberto agora).', 7000);
        estornoNoTurnoId = estado.turnoId;
      }
    } catch (_) { return showToast('Sem internet: o estorno precisa conferir o caixa da venda.'); }
  }
  const varejo = ehVarejo(AppState.lojaDados);
  const m = abrirModal(`
    <h3>↩ Estornar venda #${esc(p.numeroPedido || '')}</h3>
    <p>${reais(p.totalCentavos)} · ${esc(NOME_FORMA[p.formaPagamento] || p.formaPagamento || '')}</p>
    <label>Motivo<input data-motivo maxlength="200" placeholder="Ex.: cliente desistiu" /></label>
    <label class="gc-check"><input type="checkbox" data-reintegrar ${varejo ? 'checked' : ''} /> Reintegrar itens ao estoque?</label>
    <p class="gc-dica">${varejo ? 'Desmarque se o produto não voltou inteiro.' : 'Comida pronta normalmente não volta ao estoque.'} O valor sai do caixa deste turno.${estornoNoTurnoId ? ' A venda é de um caixa já fechado: o fechamento dele não muda.' : ''}</p>
    <button type="button" class="btn-primary gc-perigo" data-ok>Confirmar estorno</button>`);
  m.el.querySelector('[data-motivo]').focus();
  m.el.querySelector('[data-ok]').onclick = async () => {
    const motivo = m.el.querySelector('[data-motivo]').value.trim();
    if (motivo.length < 3) return showToast('Escreva o motivo.');
    const reintegrar = m.el.querySelector('[data-reintegrar]').checked;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), {
        status: 'cancelado', estornado: true, canceladoEm: serverTimestamp(), atualizadoEm: serverTimestamp(),
        motivoCancelamento: `Estorno: ${motivo}`.slice(0, 200), canceladoPor: auth.currentUser ? auth.currentUser.uid : null, canceladoComPin: !ehDono(),
        ...(autorizacaoId && !ehDono() ? { autorizacaoId } : {}), ...(estornoNoTurnoId ? { estornoNoTurnoId } : {})
      });
      registrarLog('ESTORNO', { pedidoId: p.id, codigoRecibo: p.codigoRecibo || null, totalCentavos: Number(p.totalCentavos) || 0, motivo, reintegrado: reintegrar }, por);
      // 🍳 A cozinha vê "CANCELADO — NÃO PREPARAR" no ticket desta venda (se tiver)
      apiPdv({ acao: 'cancelarTicketCozinha', pedidoId: p.id }).catch(err => console.error('avisar cozinha', err));
      if (reintegrar) await ctx.apiEstoque({ acao: 'devolver', pedidoId: p.id }).catch(err => showToast('⚠️ Estornado, mas o estoque não voltou: ' + err.message, 6000));
      m.fechar();
      showToast(`Venda #${p.numeroPedido || ''} estornada.${reintegrar ? ' Itens de volta ao estoque.' : ''}`, 5000);
    } catch (err) { console.error(err); showToast('Não foi possível estornar.'); }
  };
}

// ===================== Câmera (celular/tablet) =====================
// v311: leitor compartilhado (js/codigo-barras.js) — BarcodeDetector nativo
// ou reserva html5-qrcode, com som/vibração, lanterna e erro explicado.
// A câmera fica ligada para ler vários seguidos, igual à leitora física.
let leitorCameraPdv = null;
function abrirCamera() {
  if (leitorCameraPdv) return;
  let ultimoProd = null;
  leitorCameraPdv = abrirLeitorCamera({
    titulo: '📷 Ler código de barras',
    instrucao: 'Aponte para o código. A câmera fica ligada: pode ler vários seguidos.',
    continuo: true,
    aoLer: async (codigo, controles) => {
      const c = normalizarCodigoBarras(codigo);
      if (String(codigo).trim().length > 20) {
        controles.status('Isso que a câmera leu é um QR ou texto longo, não um código de barras de produto. Aponte para o código da embalagem.');
        controles.acaoExtra(null);
        return false;
      }
      const achados = acharProdutosPorCodigo(c);
      if (achados.length > 1) {
        controles.acaoExtra(null);
        const id = await controles.escolher(
          `⚠️ O código ${c} está em ${achados.length} produtos. Qual deles é este? Corrija o código de um deles em Produtos e preços.`,
          achados.map(x => ({ id: x.id, texto: `${x.nome} · ${reais(x.precoCentavos || 0)}` })));
        const escolhido = achados.find(x => x.id === id);
        if (!escolhido) return false;
        ultimoProd = escolhido;
        adicionarProduto(escolhido, 1);
        controles.status(`✔ ${escolhido.nome} · ${venda.itens.reduce((a, i) => a + i.quantidade, 0)} item(ns) na venda`);
        controles.acaoExtra(`+1 ${escolhido.nome.slice(0, 18)}`, () => { adicionarProduto(escolhido, 1); controles.status(`✔ +1 ${escolhido.nome} · ${venda.itens.reduce((a, i) => a + i.quantidade, 0)} item(ns) na venda`); });
        return true;
      }
      if (achados.length === 1) {
        const prod = achados[0];
        ultimoProd = prod;
        ultimoNaoAchado = '';
        adicionarProduto(prod, 1);
        controles.status(`✔ ${prod.nome} · ${venda.itens.reduce((a, i) => a + i.quantidade, 0)} item(ns) na venda`);
        // "+1": mesmo produto de novo sem mirar outra vez (ex.: 6 latas iguais)
        controles.acaoExtra(`+1 ${prod.nome.slice(0, 18)}`, () => { adicionarProduto(prod, 1); controles.status(`✔ +1 ${prod.nome} · ${venda.itens.reduce((a, i) => a + i.quantidade, 0)} item(ns) na venda`); });
        return true;
      }
      ultimoProd = null;
      ultimoNaoAchado = c;
      const vCodigo = validarCodigoBarras(c);
      controles.status(vCodigo.estado === 'invalido'
        ? `⚠️ ${mensagemCodigoBarras(vCodigo)}`
        : `Código ${c} não cadastrado.`);
      controles.acaoExtra('➕ Cadastrar com este código', () => { pararCamera(); abrirCadastroRapido(c); });
      return false;
    },
    aoFechar: () => { leitorCameraPdv = null; focarBusca(); }
  });
}
function pararCamera() {
  if (!leitorCameraPdv) return;
  const leitor = leitorCameraPdv;
  leitorCameraPdv = null;
  leitor.fechar();
}

// ===================== Utilidades =====================
let audio = null;
function bipe(ok) {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = ok ? 1500 : 300;
    g.gain.setValueAtTime(0.15, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.01, audio.currentTime + (ok ? 0.08 : 0.3));
    o.connect(g); g.connect(audio.destination);
    o.start(); o.stop(audio.currentTime + (ok ? 0.08 : 0.3));
  } catch (_) {}
}

// Janela por cima do PDV (ESC fecha). aoCancelar roda quando fecha sem concluir.
function abrirModal(html, aoCancelar = null, classe = '', { fixo = false } = {}) {
  const el = document.createElement('div');
  el.className = `gc-overlay pdv-modal-fundo ${classe}`;
  el.innerHTML = `<div class="card pdv-modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(el);
  const m = { el, teclas: null, aoFechar: null, fechar: (concluido = false) => {
    if (!el.isConnected) return;
    el.remove();
    modais = modais.filter(x => x !== m);
    if (m.aoFechar) m.aoFechar();
    if (!concluido && aoCancelar) aoCancelar();
    setTimeout(focarBusca, 0);
  } };
  m.fixo = fixo;
  if (!fixo) el.addEventListener('click', (e) => { if (e.target === el) m.fechar(); });
  modais.push(m);
  return m;
}

// ===================== Servidor do PDV =====================
async function apiPdv(corpo) {
  const u = auth.currentUser;
  const r = await fetch('/api/pdv', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` },
    body: JSON.stringify({ lojaId: AppState.lojaId, terminalId: terminal ? terminal.id : undefined, turnoId: estado.turnoId || undefined, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.erro || 'Não foi possível concluir agora.'); e.status = r.status; e.dados = d; e.codigo = d.codigo || null; throw e; }
  return d;
}
async function apiPin(corpo) {
  const u = auth.currentUser;
  const r = await fetch('/api/pin', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` },
    body: JSON.stringify({ lojaId: AppState.lojaId, terminalId: terminal ? terminal.id : undefined, turnoId: estado.turnoId || undefined, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.erro || 'Não foi possível conferir o PIN.'); e.status = r.status; throw e; }
  return d;
}

// ===================== Terminal (este aparelho) =====================
const chaveTerminal = () => `pdv_terminal_${AppState.lojaId}`;
async function iniciarTerminal() {
  let salvo = null;
  try { salvo = JSON.parse(localStorage.getItem(chaveTerminal()) || 'null'); } catch (_) {}
  if (salvo && salvo.id) usarTerminal(salvo);
  try {
    const d = await apiPdv({ acao: 'terminal', terminalId: salvo && salvo.id ? salvo.id : '' });
    if (!raiz) return;
    if (!d.terminal || !/^CX\d{1,2}$/.test(String(d.terminal.id))) throw new Error('Resposta inválida do servidor.');
    usarTerminal(d.terminal);
    if (d.novo) showToast(`Este aparelho agora é o ${d.terminal.nome} (${d.terminal.id}).`, 5000);
    if (!d.temPin && ehDono()) sugerirCriarPin();
    conferirPinOperador();
  } catch (err) {
    console.error('pdv terminal', err);
    if (!raiz) return;
    // Sem internet na primeira vez: trabalha como Caixa 01 até o servidor responder
    if (!terminal) usarTerminal({ id: 'CX1', nome: 'Caixa 01', possuiGavetaDinheiro: true, principal: true, ultimoRecibo: 0, provisorio: true });
    if (!(err instanceof TypeError)) showToast(err.message, 5000);
  }
}
function usarTerminal(t) {
  const mudou = !terminal || terminal.id !== t.id || Boolean(terminal.principal) !== Boolean(t.principal);
  terminal = { ...t, ultimoRecibo: Math.max(Number(t.ultimoRecibo) || 0, terminal && terminal.id === t.id ? Number(terminal.ultimoRecibo) || 0 : 0) };
  try { localStorage.setItem(chaveTerminal(), JSON.stringify(terminal)); } catch (_) {}
  if (mudou) {
    if (pararTurnoTerminal) { pararTurnoTerminal(); pararTurnoTerminal = null; }
    turnoTerminal = null;
    if (!terminal.principal) {
      pararTurnoTerminal = onSnapshot(query(collection(db, 'lojas', AppState.lojaId, 'turnos'), where('terminalId', '==', terminal.id), where('status', '==', 'aberto')), (s) => {
        const d = s.docs[0];
        turnoTerminal = d ? { id: d.id, ...d.data() } : null;
        atualizarEstado();
      }, (err) => console.error('pdv turno do caixa', err));
    }
    restaurarRascunho();
  }
  atualizarEstado();
}
// O caixa principal (CX1) usa o caixa da loja (publico/estado), o mesmo do painel; os extras usam o turno deles
let adotando = null;
function atualizarEstado() {
  if (!terminal || terminal.principal) {
    estado = { ...estadoLoja, terminalId: terminal ? terminal.id : null };
    // Caixa aberto pelo painel: o CX1 passa a ser o dono desse turno (o servidor confere)
    if (terminal && !terminal.provisorio && estadoLoja.caixaAberto && estadoLoja.turnoId && terminal.turnoAtivoId !== estadoLoja.turnoId && adotando !== estadoLoja.turnoId && navigator.onLine) {
      adotando = estadoLoja.turnoId;
      apiPdv({ acao: 'abrirTurno', fundoTrocoCentavos: 0 }).then(d => { if (terminal) terminal.turnoAtivoId = d.turnoId; }).catch(() => {});
    }
  } else {
    const t = turnoTerminal;
    estado = t ? { caixaAberto: true, turnoId: t.id, numeroTurno: t.numeroTurno, fundoTrocoCentavos: t.fundoTrocoCentavos, abertoEm: t.abertoEm, terminalId: terminal.id }
      : { caixaAberto: false, terminalId: terminal.id };
  }
  renderTurno();
}

// Código do recibo: CX1-000001, CX1-000002... (contador do aparelho, nunca abaixo do último que o servidor viu)
function proximoRecibo() {
  const t = terminal || { id: 'CX1', ultimoRecibo: 0 };
  const k = `pdv_recibo_${AppState.lojaId}_${t.id}`;
  let n = 0;
  try { n = Number(localStorage.getItem(k)) || 0; } catch (_) {}
  n = Math.max(n, Number(t.ultimoRecibo) || 0) + 1;
  try { localStorage.setItem(k, String(n)); } catch (_) {}
  if (terminal) { terminal.ultimoRecibo = n; try { localStorage.setItem(chaveTerminal(), JSON.stringify(terminal)); } catch (_) {} }
  return `${t.id}-${String(n).padStart(6, '0')}`;
}

// ===================== Auditoria (fila no aparelho → servidor, que grava sem deixar apagar) =====================
const logsChave = () => `pdv_logs_${AppState.lojaId}`;
const lerLogs = () => { try { return JSON.parse(localStorage.getItem(logsChave()) || '[]'); } catch (_) { return []; } };
function registrarLog(acao, detalhes = {}, autorizadoPor = null) {
  const f = lerLogs();
  f.push({ acao, detalhes, autorizadoPor: autorizadoPor === 'dono' || autorizadoPor === 'Dono' ? 'dono' : autorizadoPor ? 'pin' : null,
    terminalId: terminal ? terminal.id : null, turnoId: estado.turnoId || null, criadoEmMs: Date.now() });
  try { localStorage.setItem(logsChave(), JSON.stringify(f.slice(-500))); } catch (_) {}
  enviarLogs();
}
let enviandoLogs = null;
function enviarLogs() {
  if (enviandoLogs || !navigator.onLine || !AppState.lojaId) return enviandoLogs;
  enviandoLogs = (async () => {
    for (let volta = 0; volta < 10; volta++) {
      const lote = lerLogs().slice(0, 50);
      if (!lote.length) break;
      try { await apiPdv({ acao: 'log', logs: lote }); }
      catch (err) { if (err instanceof TypeError || !err.status || err.status >= 500 || err.status === 429) break; } // 4xx: lote inválido, descarta
      try { localStorage.setItem(logsChave(), JSON.stringify(lerLogs().slice(lote.length))); } catch (_) {}
    }
  })().finally(() => { enviandoLogs = null; });
  return enviandoLogs;
}

// ===================== PIN do supervisor (= PIN do dono, conferido no servidor) =====================
// Devolve 'dono' (dono logado, sem digitar), 'pin' (PIN certo) ou null (cancelou)
// aut = { tipo, pedidoId, valorCentavos }: o servidor guarda uma autorização para AQUELE pedido e devolve o id
// em ultimaAutorizacao (as regras do Firebase pedem esse id para cancelar, dar desconto, consumo interno...)
let ultimaAutorizacao = null;
function pedirSupervisor(acao, aut = null) {
  ultimaAutorizacao = null;
  if (ehDono()) return Promise.resolve('dono');
  return new Promise((resolver) => {
    const m = abrirModal(`
      <form class="pdv-pin" novalidate>
        <h3>🔐 PIN do supervisor</h3>
        <p class="gc-dica">Para ${esc(acao)}, peça ao supervisor digitar o PIN.</p>
        <input data-pin type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" placeholder="••••" aria-label="PIN do supervisor" />
        <p class="pdv-erro" data-erro></p>
        <button class="btn-primary" type="submit">Confirmar</button>
        <button class="pdv-link" type="button" data-senha-dono>Esqueceu o PIN? O dono confirma com e-mail e senha</button>
      </form>`, () => resolver(null));
    const inp = m.el.querySelector('[data-pin]');
    inp.focus();
    m.el.querySelector('[data-senha-dono]').onclick = async () => {
      const ok = await confirmarComSenhaDono(acao, aut);
      if (ok) { m.fechar(true); resolver('pin'); }
    };
    m.el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const btn = m.el.querySelector('button[type="submit"]');
      btn.disabled = true;
      try { const d = await apiPin({ acao: 'verificar', pin: inp.value.trim(), motivo: acao, ...(aut || {}) }); ultimaAutorizacao = d.autorizacaoId || null; m.fechar(true); resolver('pin'); }
      catch (err) {
        m.el.querySelector('[data-erro]').textContent = err instanceof TypeError ? 'Sem internet: o PIN precisa ser conferido online.' : err.message;
        inp.value = ''; inp.focus(); btn.disabled = false;
      }
    };
  });
}

// PIN esquecido: o dono digita o e-mail e a senha dele aqui mesmo (login separado, não troca quem está no caixa).
// O servidor confere que a conta é a do dono e registra na auditoria.
function confirmarComSenhaDono(acao, aut = null) {
  return new Promise((resolver) => {
    const m = abrirModal(`
      <form class="pdv-pin" novalidate>
        <h3>🔑 Confirmação do dono</h3>
        <p class="gc-dica">Para ${esc(acao)}: o dono entra com o e-mail e a senha da conta dele. Quem está no caixa continua logado.</p>
        <label>E-mail do dono<input name="email" type="email" autocomplete="off" /></label>
        <label>Senha<input name="senha" type="password" autocomplete="off" /></label>
        <p class="pdv-erro" data-erro></p>
        <button class="btn-primary" type="submit">Confirmar</button>
      </form>`, () => resolver(false));
    const f = m.el.querySelector('form');
    f.email.focus();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const erro = m.el.querySelector('[data-erro]');
      const btn = f.querySelector('button[type="submit"]');
      btn.disabled = true; erro.textContent = '';
      let app2 = null;
      try {
        const [{ initializeApp }, { initializeAuth, inMemoryPersistence, signInWithEmailAndPassword, signOut: sair }] = await Promise.all([
          import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'), import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js')]);
        app2 = initializeApp(FIREBASE_CONFIG, `supervisor-${Date.now()}`);
        const auth2 = initializeAuth(app2, { persistence: inMemoryPersistence });
        const cred = await signInWithEmailAndPassword(auth2, f.email.value.trim(), f.senha.value);
        const tokenDono = await cred.user.getIdToken();
        await sair(auth2).catch(() => {});
        const d = await apiPin({ acao: 'verificar', tokenDono, motivo: acao, ...(aut || {}) });
        ultimaAutorizacao = d.autorizacaoId || null;
        m.fechar(true);
        resolver(true);
      } catch (err) {
        const c = String(err && err.code || '');
        erro.textContent = err instanceof TypeError ? 'Sem internet.' : /wrong-password|invalid-credential|user-not-found|invalid-email/.test(c) ? 'E-mail ou senha errados.' : /too-many/.test(c) ? 'Muitas tentativas. Aguarde alguns minutos.' : err.message;
        f.senha.value = ''; btn.disabled = false;
      } finally {
        if (app2) import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js').then(({ deleteApp }) => deleteApp(app2)).catch(() => {});
      }
    };
  });
}

// Acerto/troco dos motoboys feito por este caixa: o dinheiro entra/sai da gaveta DELE
function contextoAcerto() {
  return terminal && estado.turnoId ? { terminalId: terminal.id, terminalNome: nomeCurto(terminal), turnoId: estado.turnoId, gaveta: Boolean(terminal.possuiGavetaDinheiro), dono: ehDono() } : { dono: ehDono() };
}

// Alt+5 (Sangria/Suprimento) → "Para outro caixa": troco passado de uma gaveta para outra (sai daqui e entra lá no mesmo instante)
async function abrirTransferencia() {
  if (!estado.caixaAberto || !estado.turnoId) return showToast('Abra o caixa primeiro.');
  let lista = [];
  try { lista = ((await apiPdv({ acao: 'terminais' })).terminais || []).filter(t => t.id !== terminal.id && t.possuiGavetaDinheiro); }
  catch (err) { return showToast(err instanceof TypeError ? 'A transferência precisa de internet.' : err.message, 5000); }
  if (!lista.length) return showToast('Não há outro caixa com gaveta de dinheiro.', 5000);
  const m = abrirModal(`
    <form novalidate>
      <h3>🔁 Dinheiro para outro caixa</h3>
      <p class="gc-dica">Sai da gaveta do <strong>${esc(nomeCurto(terminal))}</strong> e entra na gaveta do caixa escolhido. O outro caixa precisa estar com o turno aberto.</p>
      <label>Para qual caixa?<select name="destino">${lista.map(t => `<option value="${esc(t.id)}">${esc(t.id)} · ${esc(t.nome)}${t.turnoAtivoId ? '' : ' (fechado)'}</option>`).join('')}</select></label>
      <label>Valor (R$)<input name="valor" inputmode="decimal" autocomplete="off" placeholder="0,00" /></label>
      <label>Motivo<input name="motivo" maxlength="80" placeholder="Ex.: troco em moedas" /></label>
      ${ehDono() ? '' : '<label>PIN do supervisor<input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" /></label>'}
      <p class="pdv-erro" data-erro></p>
      <button class="btn-primary" type="submit">Transferir</button>
    </form>`);
  const f = m.el.querySelector('form');
  f.valor.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const erro = m.el.querySelector('[data-erro]');
    const v = paraCentavos(f.valor.value);
    if (!v) { erro.textContent = 'Digite o valor. Ex.: 50,00'; return; }
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await apiPdv({ acao: 'transferencia', destinoTerminalId: f.destino.value, valorCentavos: v, motivo: f.motivo.value.trim(), pin: f.pin ? f.pin.value.trim() : '' });
      m.fechar(true);
      showToast(`🔁 ${reais(v)} enviados para o ${f.destino.value}.`, 5000);
    } catch (err) {
      erro.textContent = err instanceof TypeError ? 'Sem internet: a transferência precisa de internet.' : err.message;
      if (f.pin) f.pin.value = '';
      btn.disabled = false;
    }
  };
}

// Copiar para a área de transferência (com plano B para navegadores antigos)
async function copiarTexto(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch (_) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = texto; ta.style.cssText = 'position:fixed; opacity:0; top:0; left:0;';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.parentNode.removeChild(ta);
    return ok;
  } catch (_) { return false; }
}

// ===================== Portão do caixa: sem turno aberto, nada funciona =====================
// Tela inteira travada até abrir o turno (fundo de troco + PIN do operador). Fecha sozinha quando o caixa abre.
let portao = null, timerPortao = null;
function agendarPortao() {
  clearTimeout(timerPortao);
  if (!raiz) return;
  const precisa = terminal && (!estado.caixaAberto || turnoDeOutro());
  if (!precisa) { if (portao) { portao.fechar(true); portao = null; } return; }
  // espera os dados do caixa chegarem (evita piscar a trava enquanto carrega)
  timerPortao = setTimeout(() => { if (raiz && terminal && (!estado.caixaAberto || turnoDeOutro())) mostrarPortao(); }, 900);
}
function mostrarPortao() {
  if (!raiz || !terminal) return;
  const outro = estado.caixaAberto ? turnoDeOutro() : null;
  const chave = `${terminal.id}|${outro || ''}|${temPinOperador === false ? 'sem' : 'com'}`;
  if (portao && portao.el.isConnected && portao.chave === chave) return;
  if (portao) portao.fechar(true);
  const gaveta = Boolean(terminal.possuiGavetaDinheiro);
  const pedePin = temPinOperador !== false;
  const m = abrirModal(!outro && soOperadorAbre() ? `
    <div class="pdv-portao">
      <div class="pdv-ok-icone">🔒</div>
      <h3>${esc(nomeCurto(terminal))} está fechado</h3>
      <p class="gc-dica">Abrir e fechar o caixa é só do operador do caixa. Peça para quem está no balcão entrar com a conta dele e abrir o turno. Você acompanha tudo no 📈 Fluxo de caixa do painel.</p>
      ${botaoSairPortao()}
    </div>` : outro ? `
    <div class="pdv-portao">
      <div class="pdv-ok-icone">🔒</div>
      <h3>${esc(nomeCurto(terminal))} está em uso</h3>
      <p class="gc-dica">Este caixa está com o turno de <strong>${esc(String(outro).split(/\s+/)[0])}</strong> aberto. Só essa pessoa vende aqui até fechar o turno. Cada caixa tem a sua gaveta e o seu fechamento.</p>
      <button type="button" class="btn-outline-sm pdv-largo" data-trocar>👥 Trocar operador</button>
      ${botaoSairPortao(false)}
    </div>` : `
    <form class="pdv-portao" novalidate>
      <div class="pdv-ok-icone">🔐</div>
      <h3>Abrir turno · ${esc(nomeCurto(terminal))}</h3>
      <p class="gc-dica">O caixa está fechado. Para vender, abra o seu turno. Cada caixa (${esc(terminal.id)}) tem gaveta e fechamento próprios.</p>
      <p class="pdv-portao-quem">👤 ${esc(ctx && ctx.nome ? ctx.nome : 'Operador')}</p>
      ${gaveta ? '<label>Fundo de troco na gaveta (R$)<input name="fundo" inputmode="decimal" autocomplete="off" placeholder="0,00" /></label>' : '<p class="gc-dica">Este caixa não tem gaveta de dinheiro (só Pix e cartão).</p>'}
      ${pedePin ? '<label>Seu PIN<input name="pin" type="password" inputmode="numeric" maxlength="4" autocomplete="off" class="pin-campo" placeholder="••••" /></label>' : '<p class="gc-dica">Crie o seu PIN rápido na janela ao lado para continuar.</p>'}
      <p class="pdv-erro" data-erro></p>
      <button class="pdv-finalizar" type="submit">🔓 ABRIR TURNO</button>
      ${botaoSairPortao()}
    </form>`, null, 'pdv-modal-trava pdv-modal-portao', { fixo: true });
  m.chave = chave;
  portao = m;
  m.aoFechar = () => { if (portao === m) portao = null; };
  const sairBtn = m.el.querySelector('[data-sair-portao]');
  if (sairBtn) sairBtn.onclick = () => sair();
  const trocar = m.el.querySelector('[data-trocar]');
  if (trocar) trocar.onclick = async () => {
    if (!confirm('Trocar de operador? Você sai da conta neste aparelho; a próxima pessoa entra com o login dela.')) return;
    registrarLog('TROCA_OPERADOR', { saiu: ctx.nome || null });
    try { await Promise.race([enviarLogs(), new Promise(r => setTimeout(r, 3000))]); } catch (_) {}
    // Sai também da conta de cliente deste aparelho e limpa a aba (computador do balcão)
    await import('./conta-cliente.js').then(m => m.sairDeTudo(auth)).catch(() => signOut(auth).catch(() => {}));
    location.reload();
  };
  const f = m.el.querySelector('form');
  if (!f) return;
  (f.fundo || f.pin || f.querySelector('button')).focus();
  // Passagem de bastão: já traz o fundo que ficou na gaveta no último fechamento deste caixa
  // Sem fechamento anterior: sugere o fundo padrão da loja (⚙ Caixa e taxas), se houver
  let sugPortao = null;
  if (f.fundo) fundoSugerido().then((sug) => {
    sugPortao = sug;
    if ((sug.bastao != null || sug.centavos > 0) && f.fundo.isConnected && !f.fundo.value.trim()) { f.fundo.value = (sug.centavos / 100).toFixed(2).replace('.', ','); f.fundo.select(); }
  }).catch(() => {});
  f.onsubmit = async (e) => {
    e.preventDefault();
    const erro = m.el.querySelector('[data-erro]');
    erro.textContent = '';
    let fundo = 0, conf = null;
    if (f.fundo) {
      fundo = f.fundo.value.trim() ? paraCentavos(f.fundo.value) : 0;
      if (fundo === null) { erro.textContent = 'Valor do fundo inválido. Ex.: 100,00'; return; }
    }
    if (f.pin) {
      const pin = f.pin.value.trim();
      if (!/^\d{4}$/.test(pin)) { erro.textContent = 'Digite o seu PIN (4 números).'; return; }
      try { await apiPdv({ acao: 'pinOperador', modo: 'verificar', pin }); await guardarPinLocal(pin); }
      catch (err) {
        let ok = false;
        if (err instanceof TypeError) { try { ok = localStorage.getItem(chavePinLocal()) === await hashLocal(pin); } catch (_) {} }
        if (!ok) { erro.textContent = err instanceof TypeError ? 'Sem internet e o PIN não confere com o guardado neste aparelho.' : err.message; f.pin.value = ''; f.pin.focus(); return; }
      }
    }
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    if (f.fundo) {
      // Valor diferente do esperado: explica o motivo provável e o caminho de correção antes de abrir
      conf = await conferirAberturaPdv(fundo, sugPortao);
      if (!conf || conf.acao === 'recontar') {
        btn.disabled = false;
        if (conf) { f.fundo.value = ''; erro.textContent = 'Conte a gaveta de novo e digite o valor.'; }
        f.fundo.focus();
        return;
      }
      fundo = conf.fundoCentavos;
      if (fundo === 0 && !conf.mostrou && !confirmarGavetaVazia()) { btn.disabled = false; f.fundo.focus(); return; }
    }
    const ok = await abrirTurno(fundo, conf, f.pin ? f.pin.value.trim() : '');
    btn.disabled = false;
    if (ok) { m.fechar(true); if (portao === m) portao = null; }
  };
}

// Fechar com pendências: pedidos em andamento / dinheiro com motoboy. Passa para outro caixa aberto (PIN) ou volta para resolver.
async function pendenciasFechamento(turnoId, r) {
  let info = null;
  try { info = await apiPdv({ acao: 'pendencias', turnoId }); }
  catch (err) { showToast(err instanceof TypeError ? 'Sem internet: conecte para conferir as pendências antes de fechar.' : err.message, 6000); return 'cancelar'; }
  const emAndamento = info.emAndamento, naRua = info.dinheiroMotoboyCentavos;
  const rp = info.repassePendente || { corridas: 0, centavos: 0 };
  if (!info.pedidos) return rp.corridas ? repassePendenteFechamento(turnoId, rp) : 'seguir';
  const destinos = info.destinos || [];
  const escolha = await new Promise((resolver) => {
    const m = abrirModal(`
      <form novalidate>
        <h3>⛔ Ainda não dá para fechar</h3>
        <p class="gc-dica">Este turno tem pendências:</p>
        <ul class="pdv-pendencias">
          ${emAndamento ? `<li>📦 <strong>${emAndamento}</strong> pedido(s) em preparo ou em rota</li>` : ''}
          ${naRua ? `<li>🛵 <strong>${reais(naRua)}</strong> em dinheiro de clientes com motoboys (sem acerto)</li>` : ''}
          ${rp.corridas ? `<li>🧾 <strong>${rp.corridas}</strong> corrida(s) entregue(s) sem acerto com o motoboy (${reais(rp.centavos)} a pagar). O acerto fica com o dono ou gerente.</li>` : ''}
        </ul>
        ${destinos.length ? `
          <p class="gc-dica">Troca de turno: passe as pendências para um caixa que está aberto. ${emAndamento ? '' : 'Não precisa de PIN: o supervisor faz o acerto com o motoboy depois. '}Fica registrado na auditoria.</p>
          <label>Passar para<select name="destino">${destinos.map(d => `<option value="${esc(d.id)}">${esc(d.id)} · ${esc(d.nome)}${d.operadorNome ? ` (${esc(String(d.operadorNome).split(/\s+/)[0])})` : ''}</option>`).join('')}</select></label>
          ${ehDono() || !emAndamento ? '' : '<label>PIN do supervisor<input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" /></label>'}
          <p class="pdv-erro" data-erro></p>
          <button class="btn-primary" type="submit">🔁 Passar pendências e fechar</button>`
        : emAndamento ? '<p class="mb-alerta-pino">Termine (ou cancele) os pedidos em andamento, ou abra outro caixa para receber as pendências.</p>'
        : '<p class="gc-dica">Nenhum outro caixa aberto: o dinheiro com os motoboys passa para o próximo turno deste caixa, sem PIN. O supervisor faz o acerto com o motoboy depois (fica na auditoria).</p><button class="btn-primary" type="button" data-proximo>🛵 Passar para o próximo turno</button>'}
        <button class="btn-outline-sm pdv-largo" type="button" data-voltar>Voltar e resolver</button>
      </form>`, () => resolver('cancelar'));
    m.el.querySelector('[data-voltar]').onclick = () => { m.fechar(true); resolver('cancelar'); };
    const prox = m.el.querySelector('[data-proximo]');
    if (prox) prox.onclick = () => { m.fechar(true); resolver('motoboy_proximo'); };
    const f = m.el.querySelector('form');
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!f.destino) return;
      const erro = m.el.querySelector('[data-erro]');
      if (f.pin && !/^\d{4}$/.test(f.pin.value.trim())) { erro.textContent = 'Digite o PIN do supervisor.'; return; }
      const btn = f.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const d = await apiPdv({ acao: 'transferirPendencias', turnoId, destinoTerminalId: f.destino.value, pin: f.pin ? f.pin.value.trim() : '' });
        m.fechar(true);
        showToast(`🔁 ${d.transferidos} pendência(s) passaram para o ${d.para}.`, 5000);
        resolver('transferido');
      } catch (err) {
        erro.textContent = err instanceof TypeError ? 'Sem internet.' : err.message;
        if (f.pin) f.pin.value = '';
        btn.disabled = false;
      }
    };
  });
  // Passou o dinheiro para o próximo turno: ainda falta liberar as corridas sem acerto (outro PIN)
  if (escolha === 'motoboy_proximo' && rp.corridas) return (await repassePendenteFechamento(turnoId, rp)) === 'seguir' ? 'motoboy_proximo' : 'cancelar';
  return escolha;
}

// Corridas entregues sem acerto com o motoboy: o caixa não faz acerto. Só avisa, registra e segue; o dono/gerente acerta depois
function repassePendenteFechamento(turnoId, rp) {
  return new Promise((resolver) => {
    const m = abrirModal(`
      <form novalidate>
        <h3>🛵 Corridas sem acerto</h3>
        <p>🧾 <strong>${rp.corridas}</strong> corrida(s) deste turno foram entregues e ainda não tiveram <strong>acerto com o motoboy</strong> (${reais(rp.centavos)} a pagar).</p>
        <p class="gc-dica">O acerto é feito pelo dono ou gerente depois. Pode fechar o caixa normalmente: fica registrado na auditoria.</p>
        <p class="pdv-erro" data-erro></p>
        <button class="btn-primary" type="submit">Entendi, continuar o fechamento ➜</button>
        <button class="btn-outline-sm pdv-largo" type="button" data-voltar>Voltar</button>
      </form>`, () => resolver('cancelar'));
    m.el.querySelector('[data-voltar]').onclick = () => { m.fechar(true); resolver('cancelar'); };
    const f = m.el.querySelector('form');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const erro = m.el.querySelector('[data-erro]');
      const btn = f.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        await apiPdv({ acao: 'liberarRepasse', turnoId });
        m.fechar(true);
        resolver('seguir');
      } catch (err) {
        erro.textContent = err instanceof TypeError ? 'Sem internet.' : err.message;
        btn.disabled = false;
      }
    };
  });
}

// Primeira vez do dono no PDV: criar o PIN do supervisor
function sugerirCriarPin() {
  const m = abrirModal(`
    <form class="pdv-pin" novalidate>
      <h3>🔐 Crie o PIN do supervisor</h3>
      <p class="gc-dica">O caixa vai pedir este PIN para: sair do Modo Caixa, dar desconto, tirar item, devolução/troca, consumo interno, cadastro rápido e fechar o caixa. Você, logado como dono, não precisa digitar.</p>
      <label>PIN (4 números)<input data-p1 type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" class="pin-campo" /></label>
      <label>Repita o PIN<input data-p2 type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" class="pin-campo" /></label>
      <p class="pdv-erro" data-erro></p>
      <button class="btn-primary" type="submit">💾 Salvar PIN</button>
      <button class="btn-outline-sm pdv-largo" type="button" data-depois>Depois</button>
    </form>`);
  m.el.querySelector('[data-p1]').focus();
  m.el.querySelector('[data-depois]').onclick = () => m.fechar();
  m.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const p1 = m.el.querySelector('[data-p1]').value.trim(), p2 = m.el.querySelector('[data-p2]').value.trim();
    const erro = m.el.querySelector('[data-erro]');
    if (!/^\d{4}$/.test(p1)) { erro.textContent = 'O PIN precisa ter 4 números.'; return; }
    if (p1 !== p2) { erro.textContent = 'Os dois PINs estão diferentes.'; return; }
    if (['0000', '1111', '1234', '4321', '2222', '9999'].includes(p1)) { erro.textContent = 'Esse PIN é fácil demais. Escolha outro.'; return; }
    try { await apiPin({ acao: 'definir', pin: p1 }); m.fechar(true); showToast('🔐 PIN do supervisor salvo!'); }
    catch (err) { erro.textContent = err.message; }
  };
}

// ===================== Rascunho: a venda em andamento sobrevive a queda de energia / navegador fechado =====================
const chaveRascunho = () => `pdv_rascunho_${terminal ? terminal.id : 'CX'}`;
function salvarRascunho() {
  if (!terminal || !rascunhoLido) return;
  try {
    if (venda.itens.length) localStorage.setItem(chaveRascunho(), JSON.stringify({ lojaId: AppState.lojaId, em: Date.now(), venda }));
    else localStorage.removeItem(chaveRascunho());
  } catch (_) {}
}
function limparRascunho() { try { if (terminal) localStorage.removeItem(chaveRascunho()); } catch (_) {} }
function restaurarRascunho() {
  rascunhoLido = true;
  let r = null;
  try { r = JSON.parse(localStorage.getItem(chaveRascunho()) || 'null'); } catch (_) {}
  if (!r || r.lojaId !== AppState.lojaId || !r.venda || !Array.isArray(r.venda.itens) || !r.venda.itens.length) return salvarRascunho();
  if (venda.itens.length) return salvarRascunho(); // já começou outra venda neste meio tempo
  venda = { ...novaVenda(r.venda.modo), ...r.venda };
  renderFormCliente(); renderRecibo(); renderGrade();
  showToast(`↩ Venda em andamento recuperada (${venda.itens.reduce((a, i) => a + i.quantidade, 0)} item(ns)).`, 5000);
}

// ===================== Recibo pelo código (CX1-000123): histórico, reimpressão, devolução/troca =====================
async function abrirRecibo(codigo) {
  let p = null;
  try {
    const s = await getDocs(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('codigoRecibo', '==', codigo)));
    if (!s.empty) p = { id: s.docs[0].id, ...s.docs[0].data() };
  } catch (err) { console.error(err); }
  if (!p) {
    const naFila = lerFila().find(e => e.dados && e.dados.codigoRecibo === codigo);
    bipe(false);
    return showToast(naFila ? `A venda ${codigo} ainda está na fila deste aparelho (sem internet). Espere subir.` : `Recibo ${codigo} não encontrado.`, 5000);
  }
  const devolvidos = {};
  (p.devolucoes || []).forEach(d => (d.itens || []).forEach(i => { devolvidos[i.indice] = (devolvidos[i.indice] || 0) + (Number(i.quantidade) || 0); }));
  const data = p.criadoEm?.toDate ? p.criadoEm.toDate().toLocaleString('pt-BR') : '';
  const m = abrirModal(`
    <h3>🧾 Recibo ${esc(codigo)}</h3>
    <p class="gc-dica">${esc(data)}${p.numeroPedido ? ` · Pedido #${esc(p.numeroPedido)}` : ''} · ${esc(p.terminalId || '')} · ${esc(String(p.operadorNome || '').split(/\s+/)[0])} · <strong>${esc(({ concluido: 'concluída', cancelado: 'cancelada/estornada' })[p.status] || p.status)}</strong></p>
    <div class="pdv-pag-linhas">${(p.itens || []).map((i, idx) => `<div><span>${esc(i.quantidade)}x ${esc(i.nome)}${devolvidos[idx] ? ` <small>(${devolvidos[idx]} devolvido)</small>` : ''}</span><strong>${reais(i.unitarioCentavos * i.quantidade)}</strong></div>`).join('')}</div>
    <div class="pdv-pag-total"><span>Total</span><strong>${reais(p.totalCentavos)}</strong></div>
    <p class="gc-dica">${(p.pagamentos || [{ forma: p.formaPagamento, valorCentavos: p.totalCentavos }]).map(x => `${esc(NOME_FORMA[x.forma] || x.forma)} ${reais(x.valorCentavos)}`).join(' · ')}</p>
    ${(p.devolucoes || []).map(d => `<p class="pdv-aviso">↩ Devolução ${reais(d.valorCentavos)}${d.vale ? ` · vale ${esc(d.vale)}` : ''}${d.motivo ? ` · ${esc(d.motivo)}` : ''}</p>`).join('')}
    <div class="pdv-ok-botoes">
      <button type="button" class="btn-outline-sm" data-reimp>🖨 Reimprimir</button>
      ${p.status === 'concluido' ? '<button type="button" class="btn-primary" data-devolver>↩ Devolução / Troca</button>' : ''}
    </div>`);
  m.el.querySelector('[data-reimp]').onclick = () => imprimir(paraRecibo(p));
  const dv = m.el.querySelector('[data-devolver]');
  if (dv) dv.onclick = () => { m.fechar(true); abrirDevolucao(p, devolvidos); };
}

function abrirDevolucao(p, devolvidos) {
  const itens = (p.itens || []).map((i, indice) => ({ i, indice, resta: (Number(i.quantidade) || 0) - (devolvidos[indice] || 0), volta: 0 })).filter(x => x.resta > 0);
  if (!itens.length) return showToast('Todos os itens desta venda já foram devolvidos.');
  const chave = [...crypto.getRandomValues(new Uint8Array(12))].map(b => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
  const varejo = ehVarejo(AppState.lojaDados);
  const m = abrirModal(`
    <form novalidate>
      <h3>↩ Devolução / Troca · ${esc(p.codigoRecibo || '')}</h3>
      <p class="gc-dica">Escolha o que está voltando (só unidades inteiras). O cliente recebe um <strong>vale-troca</strong> com o valor pago pelos itens.</p>
      <div class="pdv-dev-itens">${itens.map((x, k) => `<div class="pdv-item"><div class="pdv-item-qtd"><button type="button" data-dmenos="${k}">−</button><strong data-dq="${k}">0</strong><button type="button" data-dmais="${k}">+</button></div><div class="pdv-item-nome">${esc(x.i.nome)}<small>até ${x.resta} un · ${reais(x.i.unitarioCentavos)} cada</small></div></div>`).join('')}</div>
      <label>Motivo<input name="motivo" maxlength="200" placeholder="Ex.: tamanho errado, defeito" /></label>
      <label class="gc-check"><input type="checkbox" name="reintegrar" ${varejo ? 'checked' : ''} /> Reintegrar itens ao estoque?</label>
      ${ehDono() ? '' : '<label>PIN do supervisor<input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" /></label>'}
      <p class="pdv-erro" data-erro></p>
      <button class="btn-primary" type="submit">Confirmar devolução</button>
    </form>`);
  const f = m.el.querySelector('form');
  const mudar = (k, d) => { const x = itens[k]; x.volta = Math.max(0, Math.min(x.resta, x.volta + d)); m.el.querySelector(`[data-dq="${k}"]`).textContent = x.volta; };
  m.el.querySelectorAll('[data-dmenos]').forEach(b => b.onclick = () => mudar(Number(b.dataset.dmenos), -1));
  m.el.querySelectorAll('[data-dmais]').forEach(b => b.onclick = () => mudar(Number(b.dataset.dmais), 1));
  if (itens.length === 1) mudar(0, itens[0].resta);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const erro = m.el.querySelector('[data-erro]');
    const lista = itens.filter(x => x.volta > 0).map(x => ({ indice: x.indice, quantidade: x.volta }));
    if (!lista.length) { erro.textContent = 'Escolha pelo menos 1 item.'; return; }
    if (f.motivo.value.trim().length < 3) { erro.textContent = 'Escreva o motivo.'; return; }
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const d = await apiPdv({ acao: 'devolucao', pedidoId: p.id, chave, pin: f.pin ? f.pin.value.trim() : '', itens: lista, reintegrar: f.reintegrar.checked, motivo: f.motivo.value.trim() });
      m.fechar(true);
      mostrarVale(d, p);
    } catch (err) {
      erro.textContent = err instanceof TypeError ? 'Sem internet: a devolução precisa de internet.' : err.message;
      if (f.pin) { f.pin.value = ''; }
      btn.disabled = false;
    }
  };
}
function mostrarVale(d, p) {
  if (!d.vale) { showToast('Devolução registrada.', 4000); return; }
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page { size: 58mm auto; margin: 0; } body { width: 48mm; margin: 0 auto; padding: 2mm 0; font: 11px/1.4 'Courier New', monospace; text-align: center; } .g { font-size: 16px; font-weight: bold; }</style></head><body>
    <strong>${esc(String(AppState.lojaDados.nome || '').toUpperCase())}</strong><br/>VALE-TROCA<br/>---------------------<br/>
    <span class="g">${esc(d.vale)}</span><br/>Valor: <strong>${reais(d.valorCentavos)}</strong><br/>Ref.: ${esc(p.codigoRecibo || '')}<br/>${esc(new Date().toLocaleString('pt-BR'))}<br/>${esc(cabecalhoTerminal({}))}<br/>---------------------<br/>
    <small>Apresente este código no caixa. Vale uma vez até acabar o saldo.</small></body></html>`;
  const m = abrirModal(`
    <div class="pdv-ok">
      <div class="pdv-ok-icone">🎟️</div>
      <h3>Vale-troca gerado</h3>
      <p class="pdv-vale-codigo">${esc(d.vale)}</p>
      <p>Valor: <strong>${reais(d.valorCentavos)}</strong></p>
      <p class="gc-dica">Para usar: na venda, bipe ou digite o código ${esc(d.vale)} na busca.</p>
      <div class="pdv-ok-botoes"><button type="button" class="btn-primary" data-imp>🖨 Imprimir vale</button></div>
    </div>`);
  m.el.querySelector('[data-imp]').onclick = () => imprimirHtml(html);
  imprimirHtml(html);
}

// Vale-troca na venda: abate do total (conferido online; o uso é gravado quando a venda sobe)
async function aplicarVale(codigo) {
  if (venda.modo !== 'balcao') return showToast('O vale-troca é usado na venda do balcão.');
  if (!venda.itens.length) return showToast('Passe os produtos da troca primeiro, depois o vale.');
  try {
    const d = await apiPdv({ acao: 'vale', codigo });
    if (!(d.saldoCentavos > 0)) { bipe(false); return showToast(`O vale ${codigo} já foi todo usado.`); }
    venda.vale = { codigo, saldoCentavos: d.saldoCentavos };
    bipe(true);
    renderTotais(); salvarRascunho();
    showToast(`🎟️ Vale ${codigo}: saldo ${reais(d.saldoCentavos)}. Abatido no total.`, 5000);
  } catch (err) { bipe(false); showToast(err instanceof TypeError ? 'O vale-troca precisa de internet para ser conferido.' : err.message, 5000); }
}

// ===================== F1: cadastro relâmpago =====================
function abrirCadastroRapido(codigo = '') {
  const m = abrirModal(`
    <form novalidate>
      <h3>⚡ Cadastro relâmpago (Alt+1)</h3>
      <p class="gc-dica">O produto entra na hora para vender e fica marcado <strong>“revisar cadastro”</strong> para o dono completar depois (foto, categoria, custo).</p>
      <label>Nome do produto<input name="nome" maxlength="80" autocomplete="off" /></label>
      <label>Preço de venda (R$)<input name="preco" inputmode="decimal" autocomplete="off" placeholder="0,00" /></label>
      <label>Código de barras
        <span class="pdv-codigo-linha"><input name="codigo" inputmode="numeric" maxlength="20" autocomplete="off" value="${esc(codigo)}" />
        <button type="button" class="btn-outline-sm" data-camera-cadastro title="Ler o código com a câmera" aria-label="Ler código de barras com a câmera">📷</button></span>
      </label>
      <label>Estoque agora (vazio = sem controle)<input name="estoque" inputmode="numeric" autocomplete="off" /></label>
      ${ehDono() ? '' : '<label>PIN do supervisor<input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" /></label>'}
      <label class="gc-check"><input type="checkbox" name="adicionar" checked /> Colocar 1 na venda atual</label>
      <p class="pdv-erro" data-erro></p>
      <button class="btn-primary" type="submit">Cadastrar</button>
    </form>`);
  const f = m.el.querySelector('form');
  let codigoInternoConfirmado = false;
  f.codigo.addEventListener('input', () => { codigoInternoConfirmado = false; });
  m.el.querySelector('[data-camera-cadastro]').onclick = () => {
    abrirLeitorCamera({
      titulo: '📷 Ler código de barras',
      instrucao: 'Aponte para o código da embalagem do produto novo.',
      aoLer: (lido) => {
        if (String(lido).trim().length > 20) { showToast('Isso é um QR ou texto longo, não um código de barras de produto.'); return false; }
        f.codigo.value = normalizarCodigoBarras(lido);
        codigoInternoConfirmado = false;
        return true;
      },
      aoFechar: () => f.nome.focus()
    });
  };
  f.nome.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const erro = m.el.querySelector('[data-erro]');
    const preco = paraCentavos(f.preco.value);
    const est = f.estoque.value.trim();
    if (f.nome.value.trim().length < 2) { erro.textContent = 'Digite o nome.'; return; }
    if (!preco) { erro.textContent = 'Digite o preço. Ex.: 12,90'; return; }
    if (est && !/^\d{1,6}$/.test(est)) { erro.textContent = 'Estoque: só números inteiros.'; return; }
    // v311: duplicado nomeado e dígito verificador conferidos antes de gravar
    const codigoNovo = normalizarCodigoBarras(f.codigo.value);
    if (codigoNovo) {
      const duplicados = produtosComCodigoBarras(produtos, codigoNovo);
      if (duplicados.length) {
        erro.textContent = `⚠️ O código ${codigoNovo} já está no produto "${duplicados[0].nome}". Feche e bipe esse produto, ou corrija o código.`;
        f.codigo.focus(); f.codigo.select();
        return;
      }
      const vCodigo = validarCodigoBarras(codigoNovo);
      if (vCodigo.estado !== 'valido' && !codigoInternoConfirmado) {
        erro.textContent = `⚠️ ${mensagemCodigoBarras(vCodigo)} Toque em Cadastrar de novo para usar como código interno, ou corrija o código.`;
        codigoInternoConfirmado = true;
        f.codigo.focus(); f.codigo.select();
        return;
      }
    }
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const d = await apiPdv({ acao: 'cadastroRapido', nome: f.nome.value.trim(), precoCentavos: preco, codigoBarras: normalizarCodigoBarras(f.codigo.value), codigoInternoConfirmado, estoque: est === '' ? null : Number(est), pin: f.pin ? f.pin.value.trim() : '' });
      m.fechar(true);
      if (!produtos.some(p => p.id === d.produto.id)) produtos.push(d.produto);
      ultimoNaoAchado = '';
      showToast(`⚡ "${d.produto.nome}" cadastrado.`, 4000);
      if (f.adicionar.checked) adicionarProduto(d.produto, 1);
      renderGrade();
    } catch (err) {
      erro.textContent = err instanceof TypeError ? 'Sem internet: o cadastro precisa de internet.' : err.message;
      if (f.pin) f.pin.value = '';
      btn.disabled = false;
    }
  };
}

// ===================== F7: entrada rápida de estoque (mercadoria chegou) =====================
function abrirEntradaEstoque() {
  let escolhido = null;
  const m = abrirModal(`
    <form novalidate>
      <h3>📦 Entrada de estoque (Alt+7)</h3>
      <label>Produto (bipe o código ou digite o nome)<input name="busca" autocomplete="off" /></label>
      <div class="pdv-opcoes" data-achados></div>
      <div data-escolhido></div>
      <label>Quantidade que chegou<input name="qtd" inputmode="numeric" autocomplete="off" placeholder="Ex.: 12" /></label>
      ${ehDono() ? '' : '<label>PIN do supervisor<input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" /></label>'}
      <p class="pdv-erro" data-erro></p>
      <button class="btn-primary" type="submit">Dar entrada</button>
    </form>`);
  const f = m.el.querySelector('form');
  const achados = m.el.querySelector('[data-achados]');
  const escolher = (p) => {
    escolhido = p;
    const grade = usaGrade(p) ? Object.keys(p.estoqueGrade || {}) : [];
    m.el.querySelector('[data-escolhido]').innerHTML = `<p class="pdv-aviso">✔ ${esc(p.nome)} · estoque agora: ${disponivel(p) === Infinity ? 'sem controle' : `${disponivel(p)} un`}</p>
      ${grade.length ? `<label>Tamanho / cor<select name="variacao">${grade.map(k => `<option value="${esc(k)}">${esc(k.replace('|', ' / '))} (${Number(p.estoqueGrade[k]) || 0})</option>`).join('')}</select></label>` : ''}`;
    achados.innerHTML = '';
    f.qtd.focus();
  };
  f.busca.oninput = () => {
    const t = semAcento(f.busca.value.trim());
    const lista = t.length < 2 ? [] : produtos.filter(p => semAcento(`${p.nome} ${p.codigo || ''} ${p.codigoBarras || ''}`).includes(t)).slice(0, 6);
    achados.innerHTML = lista.map(p => `<button type="button" class="pdv-opcao" data-ep="${esc(p.id)}">${esc(p.nome)}</button>`).join('');
    achados.querySelectorAll('[data-ep]').forEach(b => b.onclick = () => escolher(produtos.find(p => p.id === b.dataset.ep)));
  };
  f.busca.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault();
    const porCodigo = acharProdutosPorCodigo(f.busca.value);
    if (porCodigo.length > 1) {
      achados.innerHTML = porCodigo.map(p => `<button type="button" class="pdv-opcao" data-ep="${esc(p.id)}">${esc(p.nome)}</button>`).join('');
      achados.querySelectorAll('[data-ep]').forEach(b => b.onclick = () => escolher(produtos.find(p => p.id === b.dataset.ep)));
      showToast(`⚠️ Este código está em ${porCodigo.length} produtos. Toque no produto certo.`, 6000);
      return;
    }
    const p = porCodigo[0] || produtos.find(x => x.id === (achados.querySelector('[data-ep]') || {}).dataset?.ep);
    if (p) escolher(p); else showToast('Produto não encontrado. Use Alt+1 para cadastrar.');
  } };
  f.busca.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const erro = m.el.querySelector('[data-erro]');
    if (!escolhido) { erro.textContent = 'Escolha o produto.'; return; }
    if (!/^\d{1,6}$/.test(f.qtd.value.trim()) || Number(f.qtd.value) < 1) { erro.textContent = 'Quantidade: só números inteiros (1 ou mais).'; return; }
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const d = await apiPdv({ acao: 'entradaEstoque', produtoId: escolhido.id, variacao: f.variacao ? f.variacao.value : undefined, quantidade: Number(f.qtd.value), pin: f.pin ? f.pin.value.trim() : '' });
      m.fechar(true);
      showToast(`📦 ${escolhido.nome}: +${f.qtd.value} (agora ${d.estoque} un).`, 4000);
    } catch (err) {
      erro.textContent = err instanceof TypeError ? 'Sem internet: a entrada precisa de internet.' : err.message;
      if (f.pin) f.pin.value = '';
      btn.disabled = false;
    }
  };
}

// Entrega na rua: o cliente pagou de outro jeito (ex.: era dinheiro, pagou Pix ao motoboy). Fica na auditoria.
async function trocarFormaReal(p) {
  if (!p) return;
  const opcoes = [['dinheiro', 'Dinheiro'], ['pix', 'Pix'], ['cartao', 'Cartão (maquininha)']].filter(([f]) => f !== p.formaPagamento);
  const t = prompt(`Pedido #${p.numeroPedido || ''}: era ${NOME_FORMA[p.formaPagamento] || p.formaPagamento}. Como o cliente pagou de verdade?\n\n${opcoes.map(([, n], i) => `${i + 1} = ${n}`).join('\n')}`);
  if (t === null) return;
  const escolha = opcoes[Number(t) - 1];
  if (!escolha) return showToast('Opção inválida.');
  const motivo = (prompt('Motivo da correção (ex.: cliente pagou Pix ao motoboy):') || '').trim();
  if (motivo.length < 5) return showToast('Escreva o motivo da correção.');
  const por = await pedirSupervisor(`mudar a forma de pagamento do pedido #${p.numeroPedido || ''}`, { tipo: 'pagamento', pedidoId: p.id, valorCentavos: Number(p.totalCentavos) || 0 });
  if (!por) return;
  try {
    // Pelo servidor: confere o PIN (autorização), o turno aberto e grava quem trocou na auditoria
    await apiPdv({ acao: 'trocarPagamento', pedidoId: p.id, forma: escolha[0], motivo, ...(ultimaAutorizacao ? { autorizacaoId: ultimaAutorizacao } : {}) });
    showToast(`Pedido #${p.numeroPedido || ''}: agora ${escolha[1]}.`);
  } catch (err) { console.error(err); showToast(err.message || 'Não foi possível mudar agora.', 6000); }
}

// ===================== Modo quiosque (Modo Caixa) =====================
// Tela cheia + trava no aparelho: recarregar ou abrir outra tela da loja volta para o PDV. Sair só com PIN do supervisor.
function ligarQuiosque() {
  try { localStorage.setItem(KIOSK, AppState.slug); } catch (_) {}
  const url = `/${AppState.slug}/pdv`;
  history.replaceState({ pdv: 1 }, '', url);
  history.pushState({ pdv: 1 }, '', url);
  const voltar = () => { if (raiz && quiosqueAtivo()) history.pushState({ pdv: 1 }, '', url); };
  const teclas = (e) => {
    if (!raiz || !quiosqueAtivo()) return;
    const k = String(e.key || '').toLowerCase();
    if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && k === 'r') || (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) || e.key === 'BrowserBack') {
      e.preventDefault(); e.stopPropagation();
      showToast('Modo Caixa: use o botão “Sair do Modo Caixa”.');
    }
  };
  const antesDeSair = (e) => { if (raiz && quiosqueAtivo() && venda.itens.length) { e.preventDefault(); e.returnValue = ''; } };
  const mudouTela = () => aoMudarTelaCheia();
  window.addEventListener('popstate', voltar);
  window.addEventListener('keydown', teclas, true);
  window.addEventListener('beforeunload', antesDeSair);
  document.addEventListener('fullscreenchange', mudouTela);
  desligar.push(() => {
    window.removeEventListener('popstate', voltar);
    window.removeEventListener('keydown', teclas, true);
    window.removeEventListener('beforeunload', antesDeSair);
    document.removeEventListener('fullscreenchange', mudouTela);
  });
  entrarTelaCheia();
  const primeiroToque = () => { if (raiz && quiosqueAtivo() && !document.fullscreenElement) entrarTelaCheia(); };
  document.addEventListener('pointerdown', primeiroToque);
  desligar.push(() => document.removeEventListener('pointerdown', primeiroToque));
}
const quiosqueAtivo = () => { try { return localStorage.getItem(KIOSK) === AppState.slug; } catch (_) { return false; } };
function entrarTelaCheia() {
  const el = document.documentElement;
  if (!document.fullscreenEnabled || document.fullscreenElement || !el.requestFullscreen) return Promise.resolve(false);
  return el.requestFullscreen({ navigationUI: 'hide' }).then(() => true).catch(() => false);
}
function desligarQuiosque() {
  try { localStorage.removeItem(KIOSK); } catch (_) {}
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
}
let avisoTelaCheia = null;
function aoMudarTelaCheia() {
  if (!raiz || !quiosqueAtivo() || document.fullscreenElement || avisoTelaCheia) return;
  const esperada = saidaEsperada;
  saidaEsperada = false;
  if (!esperada) registrarLog('SAIDA_TELA_CHEIA', { motivo: 'saiu da tela cheia', vendaEmAndamento: venda.itens.length > 0 });
  avisoTelaCheia = abrirModal(`
    <div class="pdv-ok">
      <div class="pdv-ok-icone">⛶</div>
      <h3>Você saiu da tela cheia</h3>
      <p class="gc-dica">O Modo Caixa fica em tela cheia. ${esperada ? '' : 'Esta saída ficou registrada.'}</p>
      <button type="button" class="pdv-finalizar" data-voltar>⛶ Voltar para Tela Cheia</button>
      <button type="button" class="btn-outline-sm pdv-largo" data-desbloquear>🔓 Desbloquear Saída (PIN Supervisor)</button>
    </div>`, null, 'pdv-modal-trava', { fixo: true });
  const m = avisoTelaCheia;
  m.aoFechar = () => { avisoTelaCheia = null; };
  m.el.querySelector('[data-voltar]').onclick = async () => { await entrarTelaCheia(); m.fechar(true); };
  m.el.querySelector('[data-desbloquear]').onclick = async () => {
    if (!(await pedirSupervisor('sair do Modo Caixa'))) return;
    m.fechar(true);
    if (venda.itens.length) { registrarLog('CANCELAMENTO_ITEM', { motivo: 'saída do Modo Caixa com venda aberta', itens: venda.itens.map(i => `${i.quantidade}x ${i.nome}`), valorCentavos: subtotal() }, ehDono() ? 'dono' : 'pin'); limparRascunho(); venda = novaVenda(); }
    desligarQuiosque();
    fecharPdv();
  };
  m.el.querySelector('[data-voltar]').focus();
}

// ===================== Trava por inatividade (3 min) =====================
function ligarInatividade() {
  ultimoUso = Date.now();
  const mexeu = () => { if (!travado) ultimoUso = Date.now(); };
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, mexeu, true));
  const timer = setInterval(() => { if (raiz && !travado && Date.now() - ultimoUso > INATIVIDADE_MS && !leitorCameraPdv) travar(); }, 10000);
  desligar.push(() => { clearInterval(timer); ['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.removeEventListener(ev, mexeu, true)); });
}
const chavePinLocal = () => `pdv_pinop_${AppState.lojaId}_${auth.currentUser ? auth.currentUser.uid : ''}`;
async function hashLocal(pin) {
  const dados = new TextEncoder().encode(`${auth.currentUser ? auth.currentUser.uid : ''}:${AppState.lojaId}:${pin}`);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', dados))].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function guardarPinLocal(pin) { try { localStorage.setItem(chavePinLocal(), await hashLocal(pin)); } catch (_) {} }
let temPinOperador = null;
// Cada operador tem um PIN rápido de 4 números para destravar a tela (criado na primeira vez)
async function conferirPinOperador() {
  try { temPinOperador = (await apiPdv({ acao: 'pinOperador', modo: 'status' })).temPin; } catch (_) { return; }
  if (!temPinOperador && raiz) { agendarPortao(); criarPinOperador(); }
}
function criarPinOperador(aoCriar = null) {
  const m = abrirModal(`
    <form class="pdv-pin" novalidate>
      <h3>🔑 Seu PIN rápido</h3>
      <p class="gc-dica">Depois de 3 minutos sem uso, o caixa trava sozinho. Crie um PIN de 4 números só seu para destravar.</p>
      <label>PIN (4 números)<input data-p1 type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" class="pin-campo" /></label>
      <label>Repita o PIN<input data-p2 type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" class="pin-campo" /></label>
      <p class="pdv-erro" data-erro></p>
      <button class="btn-primary" type="submit">💾 Criar meu PIN</button>
    </form>`, null, aoCriar ? 'pdv-modal-trava' : '', { fixo: Boolean(aoCriar) });
  m.el.querySelector('[data-p1]').focus();
  m.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const p1 = m.el.querySelector('[data-p1]').value.trim(), p2 = m.el.querySelector('[data-p2]').value.trim();
    const erro = m.el.querySelector('[data-erro]');
    if (!/^\d{4}$/.test(p1)) { erro.textContent = 'O PIN precisa ter 4 números.'; return; }
    if (p1 !== p2) { erro.textContent = 'Os dois PINs estão diferentes.'; return; }
    try {
      await apiPdv({ acao: 'pinOperador', modo: 'definir', pin: p1 });
      await guardarPinLocal(p1);
      temPinOperador = true;
      m.fechar(true);
      showToast('🔑 PIN criado!');
      agendarPortao();
      if (aoCriar) aoCriar();
    } catch (err) { erro.textContent = err instanceof TypeError ? 'Sem internet: crie o PIN quando a conexão voltar.' : err.message; }
  };
  return m;
}
function travar() {
  if (travado || !raiz) return;
  travado = true;
  const destravar = () => { travado = false; ultimoUso = Date.now(); m.fechar(true); };
  const m = abrirModal(`
    <form class="pdv-pin" novalidate>
      <div class="pdv-ok-icone">🔒</div>
      <h3>Caixa bloqueado</h3>
      <p class="gc-dica">${esc(terminal ? nomeCurto(terminal) : 'Caixa')} · ${esc(ctx.nome ? String(ctx.nome).split(/\s+/)[0] : '')} · parado há mais de 3 minutos.${venda.itens.length ? ' A venda em andamento continua guardada.' : ''}</p>
      <input data-pin type="password" inputmode="numeric" maxlength="4" autocomplete="off" class="pin-campo" placeholder="••••" aria-label="Seu PIN" />
      <p class="pdv-erro" data-erro></p>
      <button class="btn-primary" type="submit">🔓 Desbloquear</button>
      <button class="btn-outline-sm pdv-largo" type="button" data-trocar>👥 Trocar operador</button>
    </form>`, null, 'pdv-modal-trava', { fixo: true });
  const inp = m.el.querySelector('[data-pin]');
  const erro = m.el.querySelector('[data-erro]');
  inp.focus();
  m.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const pin = inp.value.trim();
    if (!/^\d{4}$/.test(pin)) { erro.textContent = 'Digite seus 4 números.'; return; }
    try {
      await apiPdv({ acao: 'pinOperador', modo: 'verificar', pin });
      await guardarPinLocal(pin);
      destravar();
    } catch (err) {
      if (err instanceof TypeError) {
        // Sem internet: confere com a cópia protegida guardada no aparelho
        let local = null;
        try { local = localStorage.getItem(chavePinLocal()); } catch (_) {}
        if (local && local === await hashLocal(pin)) return destravar();
        erro.textContent = local ? 'PIN errado.' : 'Sem internet e sem PIN guardado neste aparelho. Use “Trocar operador”.';
      } else if (err.status === 409 && temPinOperador === false) {
        m.fechar(true); travado = false; criarPinOperador(() => { ultimoUso = Date.now(); });
        return;
      } else erro.textContent = err.message;
      inp.value = ''; inp.focus();
    }
  };
  m.el.querySelector('[data-trocar]').onclick = async () => {
    if (!confirm('Trocar de operador? Você sai da conta neste aparelho; a próxima pessoa entra com o login dela.' + (venda.itens.length ? '\n\nA venda em andamento fica guardada.' : ''))) return;
    registrarLog('TROCA_OPERADOR', { saiu: ctx.nome || null });
    try { await Promise.race([enviarLogs(), new Promise(r => setTimeout(r, 3000))]); } catch (_) {}
    // Sai também da conta de cliente deste aparelho e limpa a aba (computador do balcão)
    await import('./conta-cliente.js').then(m => m.sairDeTudo(auth)).catch(() => signOut(auth).catch(() => {}));
    location.reload();
  };
}

// Emissão da NFC-e (plano Pro, se o dono ligou e configurou o serviço de notas)
export async function emitirNfce(pedidoId, botao, saida) {
  if (botao) { botao.disabled = true; botao.textContent = '🧾 Emitindo...'; }
  try {
    const d = await chamarFiscal(AppState.lojaId, { acao: 'emitir', pedidoId });
    const f = d.fiscal || {};
    const msg = f.statusEmissao === 'autorizada' ? `✅ NFC-e autorizada${f.numeroNota ? ` nº ${f.numeroNota}` : ''}.` : `⚠️ Nota ${TEXTO_STATUS_NOTA[f.statusEmissao] || f.statusEmissao}${f.erroEmissao ? `: ${f.erroEmissao}` : ''}`;
    if (saida) saida.innerHTML = `${esc(msg)}${f.urlDanfe ? ` <a href="${esc(f.urlDanfe)}" target="_blank" rel="noopener">Abrir a nota</a>` : ''}`;
    else showToast(msg, 6000);
  } catch (err) {
    if (saida) saida.textContent = `⚠️ ${err.message}`; else showToast(err.message, 7000);
  } finally {
    if (botao) { botao.disabled = false; botao.textContent = '🧾 Emitir NFC-e'; }
  }
}

// ===================== 🍽 Mesas (salão): o caixa recebe a conta =====================
// A conta da mesa fica no servidor (lojas/{id}/mesas). Cada pagamento (tudo ou uma parte) vira uma venda
// deste turno: primeiro o servidor anota o pagamento na mesa (mesmo ID da venda: repetir não cobra duas vezes),
// depois a venda entra na fila do caixa como as outras. O estoque já baixou quando o garçom lançou.
let mesasAbertas = [];
let renderContaMesa = null; // conta aberta na tela: redesenha quando a mesa muda (garçom lançou, outro caixa recebeu)
const fechandoVistos = new Set();
// Divisão da conta por pessoas: fica guardada neste aparelho até a mesa fechar (vale mesmo fechando a tela ou recarregando).
// Cada parte é calculada sobre o que ainda falta, dividido por quem ainda não pagou: a última parte fecha a conta certinho.
const chaveDivMesa = () => `pdv_divMesa_${AppState.lojaId}`;
const lerDivs = () => { try { return JSON.parse(localStorage.getItem(chaveDivMesa()) || '{}') || {}; } catch (_) { return {}; } };
const gravarDivs = (d) => { try { if (Object.keys(d).length) localStorage.setItem(chaveDivMesa(), JSON.stringify(d)); else localStorage.removeItem(chaveDivMesa()); } catch (_) {} };
function divMesa(x) {
  const d = lerDivs()[x.id];
  return d && d.abertaEm === (Number(x.abertaEmMs) || 0) ? { pessoas: d.pessoas, pagas: d.pagas || 0 } : { pessoas: 1, pagas: 0 };
}
function gravarDivMesa(x, div) {
  const d = lerDivs();
  if (div && div.pessoas > 1) d[x.id] = { abertaEm: Number(x.abertaEmMs) || 0, pessoas: div.pessoas, pagas: div.pagas || 0 };
  else delete d[x.id];
  gravarDivs(d);
}
function limparDivsFechadas() {
  const d = lerDivs();
  let mudou = false;
  for (const k of Object.keys(d)) {
    const x = mesasAbertas.find(m => m.id === k);
    if (!x || (Number(x.abertaEmMs) || 0) !== d[k].abertaEm) { delete d[k]; mudou = true; }
  }
  if (mudou) gravarDivs(d);
}
export function calcDivisao(falta, div) {
  const pessoas = Math.max(1, Math.min(30, Math.floor(Number(div && div.pessoas) || 1)));
  const pagas = Math.max(0, Math.min(pessoas, Math.floor(Number(div && div.pagas) || 0)));
  const restantes = pessoas - pagas;
  return { pessoas, pagas, restantes, parte: pessoas > 1 && restantes > 0 ? Math.ceil(falta / restantes) : falta };
}
function ligarMesasPdv() {
  if (!salaoDaLoja(AppState.lojaDados).ativo) return;
  const btn = $('[data-mesas]');
  if (!btn) return;
  btn.hidden = false;
  btn.onclick = abrirMesasCaixa;
  let primeira = true;
  desligar.push(onSnapshot(collection(db, 'lojas', AppState.lojaId, 'mesas'), (s) => {
    mesasAbertas = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(m => m.status && m.status !== 'livre').sort((a, b) => Number(a.id) - Number(b.id));
    limparDivsFechadas();
    const fechando = mesasAbertas.filter(m => m.status === 'fechando');
    const nova = fechando.some(m => !fechandoVistos.has(`${m.id}:${m.solicitadoEmMs || 0}`));
    fechando.forEach(m => fechandoVistos.add(`${m.id}:${m.solicitadoEmMs || 0}`));
    if (nova && !primeira) { bipeMesa(); showToast(`🧾 Mesa ${fechando.map(m => m.id).join(', ')} pediu a conta.`, 6000); }
    primeira = false;
    const q = btn.querySelector('[data-qtd-mesas]');
    if (q) q.textContent = mesasAbertas.length;
    btn.classList.toggle('pdv-pulsar', fechando.length > 0);
    btn.title = fechando.length ? `${fechando.length} mesa(s) pediram a conta` : 'Mesas abertas';
    const lista = document.querySelector('.pdv-mesas-lista');
    if (lista && lista.__render) lista.__render();
    if (renderContaMesa) renderContaMesa();
  }, (err) => console.error('pdv mesas', err)));
}
function bipeMesa() {
  if (!somLigado('caixa')) return; // 🔊 ligado por padrão; o caixa só desliga/liga no botão do topo
  try {
    const a = contextoSom();
    if (a.state !== 'running') a.resume();
    [0, 0.25].forEach(t => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 784; g.gain.setValueAtTime(0.25, a.currentTime + t); g.gain.exponentialRampToValueAtTime(0.01, a.currentTime + t + 0.2); o.connect(g); g.connect(a.destination); o.start(a.currentTime + t); o.stop(a.currentTime + t + 0.2); });
  } catch (_) {}
}
function contaMesaPdv(m) {
  const salao = salaoDaLoja(AppState.lojaDados);
  const subtotal = (m.itens || []).filter(i => !i.cancelado).reduce((a, i) => a + i.unitarioCentavos * i.quantidade, 0);
  const comTaxa = salao.taxaServico && m.semTaxa !== true;
  const taxa = comTaxa ? Math.round(subtotal * salao.taxaPct / 100) : 0;
  const pago = (m.pagamentos || []).reduce((a, p) => a + (Number(p.valorCentavos) || 0), 0);
  return { subtotal, taxa, comTaxa, pct: salao.taxaPct, taxaLigada: salao.taxaServico, total: subtotal + taxa, pago, falta: Math.max(0, subtotal + taxa - pago) };
}
function itensJuntos(m) {
  const out = [];
  (m.itens || []).filter(i => !i.cancelado).forEach(i => {
    const k = `${i.produtoId}|${i.unitarioCentavos}|${(i.detalhes || []).join(';')}`;
    const x = out.find(c => c.k === k);
    if (x) x.quantidade += i.quantidade; else out.push({ k, nome: i.nome, quantidade: i.quantidade, unitarioCentavos: i.unitarioCentavos, detalhes: i.detalhes || [] });
  });
  return out;
}

function abrirMesasCaixa() {
  if (modais.length) return;
  const m = abrirModal(`<h3>🍽 Mesas abertas</h3><div class="pdv-mesas-lista"></div>
    <button type="button" class="btn-outline-sm" data-fechar-mesas style="margin-top:10px;">Fechar (Esc)</button>`);
  const lista = m.el.querySelector('.pdv-mesas-lista');
  lista.__render = () => {
    lista.innerHTML = mesasAbertas.length ? mesasAbertas.map(x => {
      const c = contaMesaPdv(x);
      return `<button type="button" class="pdv-mesa-card ${x.status === 'fechando' ? 'pdv-mesa-fechando' : ''}" data-mesa="${esc(x.id)}">
        <strong>Mesa ${esc(x.id)}</strong><span>${reais(c.falta)}${c.pago ? ` <small>(de ${reais(c.total)})</small>` : ''}</span>
        <small>${x.status === 'fechando' ? `🧾 pediu a conta${x.solicitadoPorNome ? ` · ${esc(x.solicitadoPorNome)}` : ''}` : `${(x.itens || []).filter(i => !i.cancelado).length} itens · desde ${new Date(x.abertaEmMs || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`}</small>
        ${(x.qrPedidos || []).some(p => p.status === 'pendente') ? '<small class="pdv-mesa-qr">📲 pedido do cliente esperando o garçom</small>' : ''}
        ${x.chamado && x.chamado.tipo === 'garcom' ? '<small class="pdv-mesa-qr">🙋 chamou o garçom</small>' : ''}
      </button>`;
    }).join('') : '<p class="gc-dica">Nenhuma mesa aberta agora.</p>';
    lista.querySelectorAll('[data-mesa]').forEach(b => b.onclick = () => { m.fechar(true); abrirContaMesa(b.dataset.mesa); });
  };
  lista.__render();
  m.el.querySelector('[data-fechar-mesas]').onclick = () => m.fechar();
}

function abrirContaMesa(numero) {
  let mudando = false; // "Mudar divisão" depois que alguém já pagou
  let outroAberto = false, outroTexto = ''; // "Receber outro valor" com o campo na própria tela
  const m = abrirModal('<div data-conta></div>', null, 'pdv-modal-mesa');
  const caixa = m.el.querySelector('[data-conta]');
  const render = () => {
    const ativo = document.activeElement;
    const focoOutro = Boolean(ativo && ativo.matches && ativo.matches('[data-outro-valor]') && caixa.contains(ativo));
    const x = mesasAbertas.find(y => y.id === numero);
    if (!x) { caixa.innerHTML = `<h3>Mesa ${esc(numero)}</h3><p>✅ Conta fechada. A mesa está livre.</p><button type="button" class="pdv-finalizar" data-ok>OK</button>`; caixa.querySelector('[data-ok]').onclick = () => m.fechar(); return; }
    const c = contaMesaPdv(x);
    const d = calcDivisao(c.falta, divMesa(x));
    const { pessoas, parte } = d;
    const minimo = d.pagas + 1;
    const mudarPessoas = (n) => {
      n = Math.max(minimo, Math.min(30, Math.floor(Number(n) || 0)));
      gravarDivMesa(x, { pessoas: n, pagas: d.pagas });
      render();
    };
    const travado = d.pagas > 0 && !mudando;
    const s = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
    caixa.innerHTML = `
      <h3>🍽 Mesa ${esc(numero)} ${x.status === 'fechando' ? '<small class="pdv-mesa-tag">🧾 pediu a conta</small>' : ''}</h3>
      <div class="pdv-mesa-itens">${itensJuntos(x).map(i => `<div class="pdv-mesa-item"><span>${i.quantidade}x ${esc(i.nome)}${i.detalhes.length ? `<small>${esc(i.detalhes.join(' • '))}</small>` : ''}</span><b>${reais(i.unitarioCentavos * i.quantidade)}</b></div>`).join('') || '<p class="gc-dica">Sem itens.</p>'}</div>
      <div class="pdv-mesa-totais">
        <div><span>Consumo</span><b>${reais(c.subtotal)}</b></div>
        ${c.taxaLigada ? `<div><label class="pdv-mesa-taxa"><input type="checkbox" data-taxa ${c.comTaxa ? 'checked' : ''} /> Serviço ${c.pct}% (garçom)</label><b>${c.comTaxa ? reais(c.taxa) : 'sem 10%'}</b></div>` : ''}
        <div class="pdv-mesa-total"><span>Total</span><b>${reais(c.total)}</b></div>
        ${c.pago ? `<div><span>Já pago</span><b>− ${reais(c.pago)}</b></div><div class="pdv-mesa-total"><span>Falta</span><b>${reais(c.falta)}</b></div>` : ''}
      </div>
      ${travado ? `
      <div class="pdv-mesa-dividir pdv-mesa-div-info">
        <span>Dividida por <b>${pessoas}</b>: ${d.restantes ? `pessoa <b>${d.pagas + 1} de ${pessoas}</b> · ${reais(parte)} por pessoa · falta${d.restantes === 1 ? '' : 'm'} ${s(d.restantes, 'pessoa', 'pessoas')}` : `as ${pessoas} partes já foram pagas`}</span>
        <button type="button" class="btn-outline-sm" data-mudar-div>Mudar divisão</button></div>` : `
      <div class="pdv-mesa-dividir"><span>Dividir por</span>
        <button type="button" data-pmenos aria-label="Menos uma pessoa" ${pessoas <= minimo ? 'disabled' : ''}>−</button><input type="number" inputmode="numeric" min="${minimo}" max="30" value="${pessoas}" data-pessoas aria-label="Número de pessoas" /><button type="button" data-pmais aria-label="Mais uma pessoa" ${pessoas >= 30 ? 'disabled' : ''}>+</button>
        <span>${pessoas > 1 ? `= <strong>${reais(parte)}</strong> por pessoa${d.pagas ? ` · já ${d.pagas === 1 ? 'pagou 1' : `pagaram ${d.pagas}`}` : ''}` : 'pessoa'}</span>
        ${d.pagas ? '<button type="button" class="btn-outline-sm" data-div-ok>Pronto</button>' : ''}</div>
      <div class="pdv-mesa-atalhos" aria-label="Dividir rápido">${[2, 3, 4, 5, 6].filter(n => n >= minimo).map(n => `<button type="button" class="${n === pessoas ? 'ativo' : ''}" data-patalho="${n}">${n} pessoas</button>`).join('')}</div>`}
      ${d.pagas && !d.restantes && c.falta ? `<p class="gc-dica">Todo mundo já pagou a sua parte, mas ainda falta ${reais(c.falta)}. Receba o resto ou mude a divisão.</p>` : ''}
      <div class="pdv-mesa-botoes">
        <button type="button" class="pdv-finalizar" data-receber="${c.falta}" ${c.falta ? '' : 'disabled'}>RECEBER TUDO · ${reais(c.falta)}</button>
        ${pessoas > 1 && d.restantes > 1 && c.falta > parte ? `<button type="button" class="btn-outline-sm" data-receber="${parte}" data-pessoa>Receber 1 parte (pessoa ${d.pagas + 1} de ${pessoas}) · ${reais(parte)}</button>` : ''}
        <button type="button" class="btn-outline-sm" data-outro ${outroAberto ? 'hidden' : ''}>Receber outro valor</button>
        ${outroAberto ? `<div class="pdv-mesa-outro">
          <label>Quanto vai receber agora? <small>(falta ${reais(c.falta)}${pessoas > 1 && d.restantes > 0 ? ` · conta como a parte da pessoa ${d.pagas + 1} de ${pessoas}` : ''})</small></label>
          <div><span>R$</span><input data-outro-valor inputmode="decimal" placeholder="0,00" value="${esc(outroTexto)}" autocomplete="off" /><button type="button" class="pdv-finalizar" data-outro-ok>Receber</button><button type="button" class="btn-outline-sm" data-outro-x aria-label="Cancelar">✕</button></div>
        </div>` : ''}
        <button type="button" class="btn-outline-sm" data-voltar-mesas>← Outras mesas</button>
      </div>`;
    const q = (sel) => caixa.querySelector(sel);
    if (q('[data-pmenos]')) q('[data-pmenos]').onclick = () => mudarPessoas(pessoas - 1);
    if (q('[data-pmais]')) q('[data-pmais]').onclick = () => mudarPessoas(pessoas + 1);
    const campo = q('[data-pessoas]');
    if (campo) {
      campo.onfocus = () => campo.select();
      campo.onchange = () => mudarPessoas(campo.value);
      campo.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); campo.blur(); } };
    }
    if (q('[data-mudar-div]')) q('[data-mudar-div]').onclick = () => { mudando = true; render(); const f = q('[data-pessoas]'); if (f) f.focus(); };
    if (q('[data-div-ok]')) q('[data-div-ok]').onclick = () => { mudando = false; render(); };
    caixa.querySelector('[data-voltar-mesas]').onclick = () => { m.fechar(true); abrirMesasCaixa(); };
    const tx = caixa.querySelector('[data-taxa]');
    if (tx) tx.onchange = async () => {
      tx.disabled = true;
      try { await apiMesa({ acao: 'taxa', mesa: numero, ativo: tx.checked }); }
      catch (err) { showToast(err instanceof TypeError ? 'Sem internet. Tente de novo.' : err.message, 6000); tx.checked = !tx.checked; tx.disabled = false; }
    };
    caixa.querySelectorAll('[data-receber]').forEach(b => b.onclick = () => receberMesa(numero, Number(b.dataset.receber), m, b.hasAttribute('data-pessoa')));
    caixa.querySelectorAll('[data-patalho]').forEach(b => b.onclick = () => mudarPessoas(Number(b.dataset.patalho)));
    caixa.querySelector('[data-outro]').onclick = () => { outroAberto = true; render(); const f = q('[data-outro-valor]'); if (f) f.focus(); };
    const campoOutro = q('[data-outro-valor]');
    if (campoOutro) {
      const receberOutro = () => {
        const dividida = pessoas > 1 && d.restantes > 0;
        const v = paraCentavos(campoOutro.value);
        if (!v || v < 1) { showToast('Valor inválido. Use o formato 50,00.'); campoOutro.focus(); return; }
        if (v > c.falta) { showToast(`Falta só ${reais(c.falta)}.`); campoOutro.focus(); return; }
        outroAberto = false; outroTexto = '';
        receberMesa(numero, v, m, dividida);
      };
      campoOutro.oninput = () => { outroTexto = campoOutro.value; };
      campoOutro.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); receberOutro(); } };
      q('[data-outro-ok]').onclick = receberOutro;
      q('[data-outro-x]').onclick = () => { outroAberto = false; outroTexto = ''; render(); };
    }
    if (focoOutro && campoOutro) { campoOutro.focus(); campoOutro.setSelectionRange(campoOutro.value.length, campoOutro.value.length); }
  };
  renderContaMesa = render;
  m.aoFechar = () => { if (renderContaMesa === render) renderContaMesa = null; };
  render();
}

async function receberMesa(numero, valor, modalConta, contaPessoa = false) {
  const mx = mesasAbertas.find(y => y.id === numero); // guarda a mesa de agora (a divisão é por abertura da mesa)
  if (!estado.caixaAberto || !estado.turnoId) { showToast('Abra o caixa primeiro.'); return; }
  const outro = turnoDeOutro();
  if (outro) return showToast(`Este caixa está com o turno de ${outro} aberto.`, 6000);
  modalConta.fechar(true);
  const pedidoId = doc(collection(db, 'lojas', AppState.lojaId, 'pedidos')).id;
  const pag = await pedirPagamento(valor, [], { pedidoId });
  if (!pag) return abrirContaMesa(numero);
  // Anota no servidor (tenta de novo se a internet falhar: o mesmo ID não cobra duas vezes)
  let r = null;
  while (!r) {
    try { r = await apiMesa({ acao: 'pagar', mesa: numero, pedidoId, valorCentavos: valor, terminalId: terminal ? terminal.id : null, turnoId: estado.turnoId }); }
    catch (err) {
      const semNet = err instanceof TypeError || !err.status;
      if (!semNet) { showToast(err.message, 7000); return abrirContaMesa(numero); }
      if (!confirm('📵 Sem internet: o pagamento da mesa ainda não foi anotado. Tentar de novo? (Cancelar = não registra a venda; devolva o valor ao cliente)')) return;
    }
  }
  // Divisão por pessoas: mais uma pessoa pagou (ou a mesa fechou e a divisão some)
  if (mx) {
    if (r.fechou) gravarDivMesa(mx, null);
    else if (contaPessoa) { const dv = divMesa(mx); if (dv.pessoas > 1) gravarDivMesa(mx, { pessoas: dv.pessoas, pagas: Math.min(dv.pessoas, dv.pagas + 1) }); }
  }
  await registrarMesa({ numero, pedidoId, valor, r, pagamentos: pag.linhas, autorizadoConsumo: pag.autorizadoConsumo, autorizacaoConsumoId: pag.autorizacaoConsumoId, docNota: pag.docNota });
}

async function registrarMesa({ numero, pedidoId, valor, r, pagamentos, autorizadoConsumo, autorizacaoConsumoId = null, docNota }) {
  const agora = Date.now();
  const taxa = Number(r.pagamento && r.pagamento.taxaCentavos) || 0;
  const fechou = Boolean(r.fechou);
  const formas = [...new Set(pagamentos.map(p => p.forma))];
  const consumo = pagamentos.filter(p => p.forma === 'consumo').reduce((a, p) => a + p.valorCentavos, 0);
  const codigoRecibo = proximoRecibo();
  const itens = fechou && Array.isArray(r.itens) ? r.itens.map(i => ({ produtoId: i.produtoId, nome: i.nome, quantidade: i.quantidade, unitarioCentavos: i.unitarioCentavos, detalhes: i.detalhes || [] })) : [];
  const pagoAntes = fechou ? Math.max(0, (Number(r.subtotalCentavos) || 0) + (Number(r.taxaTotalCentavos) || 0) - valor) : 0;
  const dados = {
    codigoRecibo,
    terminalId: terminal ? terminal.id : null,
    terminalNome: terminal ? nomeCurto(terminal) : null,
    ...(consumo ? { consumoInternoCentavos: consumo } : {}),
    ...(consumo && autorizacaoConsumoId && !ehDono() ? { autorizacaoConsumoId } : {}),
    clienteNome: `Mesa ${numero}`,
    clienteWhatsapp: '',
    enderecoTexto: `Mesa ${numero}`,
    tipoEntrega: 'retirada',
    itens,
    subtotalCentavos: valor - taxa,
    descontoCentavos: 0,
    acrescimoCentavos: 0,
    freteCentavos: 0,
    totalCentavos: valor,
    taxaServicoCentavos: taxa, // 10% do garçom: separado no fechamento do caixa
    mesa: { numero, parte: !fechou, ...(fechou ? { consumoCentavos: Number(r.subtotalCentavos) || 0, taxaTotalCentavos: Number(r.taxaTotalCentavos) || 0, pagoAntesCentavos: pagoAntes } : {}) },
    formaPagamento: formas.length === 1 ? formas[0] : 'misto',
    pagamentos,
    trocoParaCentavos: 0,
    observacao: null,
    ...(docNota && docNota.numero ? { fiscal: blocoFiscal(docNota) } : {}),
    status: 'concluido',
    origem: 'mesa',
    canal: 'balcao',
    turnoId: estado.turnoId,
    operadorId: auth.currentUser ? auth.currentUser.uid : null,
    operadorNome: ctx.nome || null,
    adicionalChuva: false
  };
  const entrada = { id: pedidoId, dados, criadoEmMs: agora, concluido: true, baixa: [], numero: null, ...(docNota && docNota.numero ? { fiscalDoc: docNota.numero } : {}) };
  await gravarFila([...lerFila(), entrada]);
  registrarLog('VENDA', { codigoRecibo, pedidoId, totalCentavos: valor, formas, itens: itens.reduce((a, i) => a + i.quantidade, 0), tipo: 'mesa', mesa: numero, ...(taxa ? { taxaServicoCentavos: taxa } : {}) });
  if (consumo) registrarLog('CONSUMO_INTERNO', { codigoRecibo, pedidoId, valorCentavos: consumo, itens: [`Mesa ${numero}`] }, autorizadoConsumo);
  renderRede();
  const recibo = { ...dados, id: pedidoId, criadoEmMs: agora, numeroPedido: null, ...(docNota && docNota.numero ? { documentoNota: docNota.numero } : {}) };
  await processarFila();
  const salvo = lerFila().find(x => x.id === pedidoId);
  recibo.numeroPedido = salvo ? salvo.numero : (entradaNumeros.get(pedidoId) || null);
  recibo.pendente = Boolean(salvo);
  ultimoRecibo = recibo;
  // Mesa ainda aberta (pagou uma parte): botão para voltar direto à conta, já com a divisão
  let voltarMesa = null;
  if (!fechou) {
    const mx = mesasAbertas.find(y => y.id === numero);
    const d = mx ? calcDivisao(Number(r.conta && r.conta.falta) || 0, divMesa(mx)) : null;
    voltarMesa = { numero, texto: `🍽 Voltar à mesa ${numero}${d && d.pessoas > 1 && d.restantes ? ` (falta${d.restantes === 1 ? '' : 'm'} ${d.restantes} ${d.restantes === 1 ? 'pessoa' : 'pessoas'})` : ` (falta ${reais(Number(r.conta && r.conta.falta) || 0)})`}` };
  }
  telaConcluida(recibo, { voltarMesa });
  if (!fechou) showToast(`Recebido ${reais(valor)} da mesa ${numero}. Falta ${reais(Number(r.conta && r.conta.falta) || 0)}.`, 6000);
  else showToast(`✅ Mesa ${numero} fechada e livre.`, 5000);
}
