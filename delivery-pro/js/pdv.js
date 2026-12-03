// PDV (ponto de venda) do balcão: venda rápida no balcão, pedido por telefone/entrega e cobrança das retiradas.
// Usa o MESMO cardápio/estoque do delivery (publico/cardapio_completo) e o MESMO caixa por turno (turno.js).
// Cada venda vira um pedido (canal 'balcao', origem 'pdv'), então relatórios, fechamento e fidelidade continuam iguais.
// Recibo NÃO FISCAL (controle interno). Sem internet: a venda entra na fila do aparelho e sobe sozinha depois.
import { db, auth, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { montarItem } from './cardapio.js';
import { estoqueAtual, usaGrade, totalGrade, chaveGradeNomes, ehVarejo, textoLoja, valorFreteKm, adicionaisAgora } from './frete.js';
import { escutarEstadoCaixa, abrirCaixa, fecharCaixa, lancarMovimento } from './turno.js';
import { carimbarPedido } from './notificar.js';
import { abrirAcertos } from './repasse.js';
import { collection, query, where, onSnapshot, doc, setDoc, updateDoc, serverTimestamp, Timestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const FORMAS = [
  { id: 'dinheiro', nome: 'Dinheiro', tecla: '1', icone: '💵' },
  { id: 'pix', nome: 'Pix', tecla: '2', icone: '⚡' },
  { id: 'debito', nome: 'Débito', tecla: '3', icone: '💳' },
  { id: 'credito', nome: 'Crédito', tecla: '4', icone: '💳' }
];
const NOME_FORMA = { dinheiro: 'Dinheiro', pix: 'Pix', debito: 'Débito', credito: 'Crédito', cartao: 'Cartão', cartao_entrega: 'Cartão', misto: 'Misto' };
const ESTOQUE_BAIXO = 5;

let ctx = null;          // { papel, nome, pedirPin, apiEstoque, aoSair }
let raiz = null;
let produtos = [], categorias = [];
let estado = { caixaAberto: false };
let pedidosAbertos = [];
let venda = null;
let catAtiva = 'todos';
let destaque = 0;
let ultimoRecibo = null;
let clientes = null;
let modais = [];
let desligar = [];

const reais = (c) => formatarCentavos(c);
const ehDono = () => ctx && ctx.papel === 'dono';
const filaChave = () => `pdv_fila_offline_${AppState.lojaId}`;
const lerFila = () => { try { return JSON.parse(localStorage.getItem(filaChave()) || '[]'); } catch (_) { return []; } };
const gravarFila = (f) => { try { localStorage.setItem(filaChave(), JSON.stringify(f)); } catch (_) {} };
const novaVenda = (modo = 'balcao') => ({ itens: [], modo, tel: '', nome: '', tipo: 'retirada', endereco: '', freteCentavos: freteSugerido(), forma: 'dinheiro', trocoPara: '', obs: '', descontoCentavos: 0, acrescimoCentavos: 0 });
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
        <strong class="pdv-caixa" data-caixa>…</strong>
        <span class="pdv-op">👤 ${esc(ctx.nome ? `Operador: ${String(ctx.nome).split(/\s+/)[0]}` : 'Operador')}</span>
        <button type="button" class="pdv-link" data-turno>…</button>
      </div>
      <div class="pdv-acoes">
        <button type="button" class="pdv-btn-balcao" data-nova>🧾 Pedido Balcão / Telefone</button>
        <button type="button" class="pdv-btn-delivery" data-delivery>🔔 Delivery (<span data-qtd-delivery>0</span>)</button>
        <span class="pdv-rede" data-rede>● ONLINE</span>
        <button type="button" class="pdv-sair" data-sair title="Sair do caixa (ESC)">✕</button>
      </div>
    </header>
    <nav class="pdv-atalhos">
      <button type="button" data-tecla="F2">[F2] Buscar</button>
      <button type="button" data-tecla="F4">[F4] Pagamento</button>
      <button type="button" data-tecla="F8">[F8] Sangria/Suprimento</button>
      <button type="button" data-tecla="F9">[F9] Reimprimir</button>
      <button type="button" data-tecla="Escape">[ESC] Cancelar/Voltar</button>
    </nav>
    <main class="pdv-corpo">
      <section class="pdv-esq">
        <div class="pdv-busca">
          <input id="pdv-busca" type="search" autocomplete="off" enterkeyhint="go" placeholder="Bipe o código de barras ou digite (ex: 3*789...)" aria-label="Buscar produto ou código de barras" />
          <button type="button" class="pdv-camera" data-camera title="Ler código com a câmera">📷</button>
        </div>
        <div class="pdv-cats" data-cats></div>
        <div class="pdv-grade" data-grade></div>
      </section>
      <aside class="pdv-dir" data-dir>
        <div class="pdv-recibo">
          <button type="button" class="pdv-fechar-gaveta" data-fechar-gaveta>⌄ Voltar aos produtos</button>
          <div class="pdv-modo" role="tablist">
            <button type="button" data-modo="balcao">Balcão (Venda Rápida)</button>
            <button type="button" data-modo="telefone">Telefone / Entrega</button>
          </div>
          <div data-form-cliente></div>
          <div class="pdv-recibo-topo"><strong data-titulo-recibo>RECIBO NÃO FISCAL / BALCÃO</strong><small data-sub-recibo>Nova venda</small></div>
          <div class="pdv-itens" data-itens></div>
          <div class="pdv-totais" data-totais></div>
        </div>
        <div class="pdv-total"><span>TOTAL</span><strong data-total>R$ 0,00</strong></div>
        <button type="button" class="pdv-finalizar" data-finalizar>FINALIZAR VENDA (F4)</button>
      </aside>
    </main>
    <footer class="pdv-barra">
      <span data-barra-resumo>0 itens</span>
      <strong data-barra-total>R$ 0,00</strong>
      <button type="button" data-abrir-gaveta>Ver recibo / Finalizar</button>
    </footer>`;
  document.body.appendChild(raiz);
  document.body.classList.add('pdv-aberto');
  ligarEventos();
  renderFormCliente();
  renderRecibo();

  // Catálogo ao vivo (o Firestore guarda cópia no aparelho: funciona sem internet)
  desligar.push(onSnapshot(doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo'), (s) => {
    const d = s.exists() ? s.data() : {};
    produtos = (d.produtos || []).filter(p => !p.excluido);
    categorias = d.categorias || [];
    renderCategorias();
    renderGrade();
  }, (err) => console.error('pdv cardápio', err)));
  desligar.push(escutarEstadoCaixa((e) => { estado = e; renderTurno(); }));
  desligar.push(onSnapshot(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('status', 'in', ['novo', 'preparo', 'entrega'])), (s) => {
    pedidosAbertos = s.docs.map(d => ({ id: d.id, ...d.data() }));
    renderQtdDelivery();
    const g = document.querySelector('.pdv-delivery');
    if (g && g.__render) g.__render();
  }, (err) => console.error('pdv pedidos', err)));
  const rede = () => { renderRede(); if (navigator.onLine) processarFila(); };
  window.addEventListener('online', rede);
  window.addEventListener('offline', rede);
  desligar.push(() => { window.removeEventListener('online', rede); window.removeEventListener('offline', rede); });
  renderRede();
  processarFila();
  focarBusca();
}

function fecharPdv() {
  desligar.forEach(f => { try { f(); } catch (_) {} });
  desligar = [];
  pararCamera();
  modais.slice().forEach(m => m.fechar());
  if (raiz) raiz.remove();
  raiz = null;
  document.body.classList.remove('pdv-aberto');
  if (ctx && ctx.aoSair) ctx.aoSair();
  ctx = null;
}

const $ = (sel) => raiz.querySelector(sel);
const focarBusca = () => { const b = raiz && $('#pdv-busca'); if (b && !modais.length && !raiz.querySelector('.pdv-dir.aberta') && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-form-cliente]'))) b.focus({ preventScroll: true }); };

// ===================== Eventos e atalhos =====================
function ligarEventos() {
  $('[data-sair]').onclick = sair;
  $('[data-nova]').onclick = () => { if (venda.itens.length && !confirm('Começar uma venda nova? A venda atual será descartada.')) return; venda = novaVenda(venda.modo); renderFormCliente(); renderRecibo(); focarBusca(); };
  $('[data-delivery]').onclick = abrirDelivery;
  $('[data-turno]').onclick = () => (estado.caixaAberto ? fecharTurno() : abrirTurno());
  $('[data-camera]').onclick = abrirCamera;
  $('[data-finalizar]').onclick = finalizar;
  $('[data-abrir-gaveta]').onclick = () => $('[data-dir]').classList.add('aberta');
  $('[data-fechar-gaveta]').onclick = () => { $('[data-dir]').classList.remove('aberta'); focarBusca(); };
  raiz.querySelectorAll('[data-tecla]').forEach(b => b.onclick = () => tecla(b.dataset.tecla));
  raiz.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => { venda.modo = b.dataset.modo; renderFormCliente(); renderRecibo(); });

  const busca = $('#pdv-busca');
  busca.oninput = () => { destaque = 0; renderGrade(); };
  busca.onkeydown = (e) => {
    const cards = [...raiz.querySelectorAll('[data-prod]:not([disabled])')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); destaque = Math.min(cards.length - 1, destaque + (e.key === 'ArrowDown' ? colunasGrade() : 1)); marcarDestaque(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); destaque = Math.max(0, destaque - (e.key === 'ArrowUp' ? colunasGrade() : 1)); marcarDestaque(); }
    else if (e.key === 'Enter') { e.preventDefault(); entrarBusca(); }
  };
  const tec = (e) => {
    if (!raiz) return;
    if (modais.length) { const m = modais[modais.length - 1]; if (e.key === 'Escape') { e.preventDefault(); m.fechar(); return; } if (m.teclas) m.teclas(e); return; }
    if (['F2', 'F4', 'F8', 'F9', 'Escape'].includes(e.key)) { e.preventDefault(); tecla(e.key); }
  };
  document.addEventListener('keydown', tec, true);
  desligar.push(() => document.removeEventListener('keydown', tec, true));
}

function tecla(t) {
  if (t === 'F2') { $('[data-dir]').classList.remove('aberta'); const b = $('#pdv-busca'); b.focus(); b.select(); }
  else if (t === 'F4') finalizar();
  else if (t === 'F8') { if (!estado.caixaAberto) return showToast('Abra o caixa primeiro.'); lancarMovimento(estado); }
  else if (t === 'F9') reimprimir();
  else if (t === 'Escape') {
    const b = $('#pdv-busca');
    if ($('[data-dir]').classList.contains('aberta')) { $('[data-dir]').classList.remove('aberta'); focarBusca(); }
    else if (b.value) { b.value = ''; destaque = 0; renderGrade(); b.focus(); }
    else if (venda.itens.length) { if (confirm('Cancelar esta venda? Os itens serão tirados do recibo.')) { venda = novaVenda(venda.modo); renderFormCliente(); renderRecibo(); focarBusca(); } }
    else sair();
  }
}

function sair() {
  if (venda.itens.length && !confirm('Sair do caixa? A venda em andamento será descartada.')) return;
  fecharPdv();
}

// Enter na busca: "3*7891000100103" (3 unidades), código de barras, código interno ou o produto destacado
function entrarBusca() {
  const b = $('#pdv-busca');
  const texto = b.value.trim();
  if (!texto) return;
  const m = texto.match(/^(\d{1,3})\s*[*xX]\s*(.+)$/);
  const qtd = m ? Math.max(1, Math.min(999, Number(m[1]))) : 1;
  const termo = (m ? m[2] : texto).trim();
  const prod = acharPorCodigo(termo);
  if (prod) { adicionarProduto(prod, qtd); b.value = ''; destaque = 0; renderGrade(); return; }
  const lista = filtrados();
  if (/^\d{6,}$/.test(termo) || !lista.length) { bipe(false); showToast(`Código "${termo}" não encontrado.`); b.select(); return; }
  adicionarProduto(lista[Math.min(destaque, lista.length - 1)], qtd);
  b.value = ''; destaque = 0; renderGrade();
}

function acharPorCodigo(termo) {
  const t = String(termo).trim();
  if (!t) return null;
  const semZeros = t.replace(/^0+/, '');
  return produtos.find(p => p.codigoBarras && String(p.codigoBarras) === t)
    || produtos.find(p => p.codigo && (String(p.codigo) === t || (semZeros && String(p.codigo).replace(/^0+/, '') === semZeros)))
    || null;
}

// ===================== Cabeçalho =====================
function renderTurno() {
  if (!raiz) return;
  const el = $('[data-caixa]');
  const n = Number(estado.numeroTurno) || 0;
  if (estado.caixaAberto) {
    el.textContent = `CAIXA ABERTO${n ? ` • Turno #${String(n).padStart(2, '0')}` : ''}`;
    el.classList.remove('fechado');
    $('[data-turno]').textContent = 'Fechar turno';
  } else {
    el.textContent = 'CAIXA FECHADO';
    el.classList.add('fechado');
    $('[data-turno]').textContent = '🔓 Abrir caixa';
  }
}
function renderRede() {
  if (!raiz) return;
  const n = lerFila().length;
  const el = $('[data-rede]');
  const on = navigator.onLine;
  el.textContent = on ? (n ? `● ENVIANDO (${n})` : '● ONLINE') : `● OFFLINE (Fila: ${n})`;
  el.classList.toggle('off', !on || n > 0);
}
function renderQtdDelivery() {
  if (!raiz) return;
  const n = retiradasParaCobrar().length + pedidosAbertos.filter(p => p.status === 'entrega').length;
  $('[data-qtd-delivery]').textContent = n;
  $('[data-delivery]').classList.toggle('tem', n > 0);
}
const retiradasParaCobrar = () => pedidosAbertos.filter(p => p.tipoEntrega === 'retirada' && ['novo', 'preparo'].includes(p.status));

async function abrirTurno() {
  await abrirCaixa();
  focarBusca();
}
async function fecharTurno() {
  if (!ehDono() && !(await ctx.pedirPin('fechar o caixa'))) return;
  await fecharCaixa(estado, { dono: ehDono() });
}

// ===================== Produtos =====================
function renderCategorias() {
  const usadas = new Set(produtos.map(p => p.categoriaId));
  const cats = [{ id: 'todos', nome: 'Todos' }, ...categorias.filter(c => usadas.has(c.id))];
  if (!cats.some(c => c.id === catAtiva)) catAtiva = 'todos';
  $('[data-cats]').innerHTML = cats.map(c => `<button type="button" class="pdv-cat${c.id === catAtiva ? ' ativa' : ''}" data-cat="${esc(c.id)}">${esc(c.nome)}</button>`).join('');
  raiz.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { catAtiva = b.dataset.cat; destaque = 0; renderCategorias(); renderGrade(); focarBusca(); });
}

function filtrados() {
  const t = ($('#pdv-busca').value || '').trim().toLowerCase().replace(/^\d{1,3}\s*[*x]\s*/, '');
  return produtos.filter(p => (catAtiva === 'todos' || p.categoriaId === catAtiva)
    && (!t || `${p.nome} ${p.subcategoriaNome || ''} ${p.codigo || ''} ${p.codigoBarras || ''}`.toLowerCase().includes(t)));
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
    const zerado = qtd !== Infinity && livre <= 0;
    const selo = qtd === Infinity ? '' : `<span class="pdv-selo ${zerado ? 'zero' : livre <= ESTOQUE_BAIXO ? 'baixo' : 'ok'}">${Math.max(0, livre)} un</span>`;
    const preco = p.precoCentavos ? reais(p.precoCentavos) : (p.grupos || []).length ? 'opções' : reais(0);
    return `<button type="button" class="pdv-prod${i === destaque ? ' destaque' : ''}${zerado ? ' zerado' : ''}" data-prod="${esc(p.id)}" ${zerado ? 'disabled' : ''}>
      <span class="pdv-prod-foto">${p.imagemUrl ? `<img src="${esc(p.imagemUrl)}" alt="" loading="lazy" />` : '🛍️'}</span>
      <span class="pdv-prod-nome">${esc(p.nome)}${p.subcategoriaNome ? ` <small>${esc(p.subcategoriaNome)}</small>` : ''}</span>
      <span class="pdv-prod-rodape"><strong>${esc(preco)}</strong>${selo}</span>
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
  else venda.itens.push({ ...item, chave, quantidade: qtd, ...(variacao ? { variacao } : {}) });
  bipe(true);
  renderRecibo();
  renderGrade();
}

function renderRecibo() {
  if (!raiz) return;
  raiz.querySelectorAll('[data-modo]').forEach(b => b.classList.toggle('ativo', b.dataset.modo === venda.modo));
  $('[data-titulo-recibo]').textContent = `RECIBO NÃO FISCAL / ${venda.modo === 'balcao' ? 'BALCÃO' : 'TELEFONE'}`;
  $('[data-sub-recibo]').textContent = venda.itens.length ? `${venda.itens.reduce((a, i) => a + i.quantidade, 0)} item(ns)` : 'Nova venda';
  const box = $('[data-itens]');
  box.innerHTML = venda.itens.length ? venda.itens.map((i, idx) => `
    <div class="pdv-item">
      <div class="pdv-item-qtd">
        <button type="button" data-menos="${idx}" aria-label="Diminuir">−</button><strong>${i.quantidade}x</strong><button type="button" data-mais="${idx}" aria-label="Aumentar">+</button>
      </div>
      <div class="pdv-item-nome">${esc(i.nome)}${i.detalhes && i.detalhes.length ? `<small>${esc(i.detalhes.join(' · '))}</small>` : ''}</div>
      <strong class="pdv-item-valor">${reais(i.unitarioCentavos * i.quantidade)}</strong>
      <button type="button" class="pdv-item-tirar" data-tirar="${idx}" aria-label="Tirar ${esc(i.nome)}">✕</button>
    </div>`).join('') : '<p class="pdv-vazio">Bipe ou toque nos produtos para adicionar.</p>';
  box.querySelectorAll('[data-tirar]').forEach(b => b.onclick = () => { venda.itens.splice(Number(b.dataset.tirar), 1); renderRecibo(); renderGrade(); focarBusca(); });
  box.querySelectorAll('[data-menos]').forEach(b => b.onclick = () => {
    const i = venda.itens[Number(b.dataset.menos)];
    i.quantidade -= 1;
    if (i.quantidade <= 0) venda.itens.splice(Number(b.dataset.menos), 1);
    renderRecibo(); renderGrade();
  });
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

function renderTotais() {
  if (!raiz) return;
  $('[data-totais]').innerHTML = `
    <div><span>Subtotal:</span><strong>${reais(subtotal())}</strong></div>
    <div><button type="button" class="pdv-link" data-desconto>Desconto:</button><strong>${venda.descontoCentavos ? '− ' : ''}${reais(venda.descontoCentavos)}</strong></div>
    <div><button type="button" class="pdv-link" data-acrescimo>Acréscimo:</button><strong>${reais(venda.acrescimoCentavos)}</strong></div>
    ${venda.modo === 'telefone' && venda.tipo === 'entrega' ? `<div><span>Taxa de entrega:</span><strong>${reais(frete())}</strong></div>` : ''}`;
  $('[data-desconto]').onclick = editarDesconto;
  $('[data-acrescimo]').onclick = editarAcrescimo;
  $('[data-total]').textContent = reais(total());
  $('[data-barra-total]').textContent = reais(total());
  const n = venda.itens.reduce((a, i) => a + i.quantidade, 0);
  $('[data-barra-resumo]').textContent = `${n} ${n === 1 ? 'item' : 'itens'}`;
  $('[data-finalizar]').textContent = venda.modo === 'balcao' ? 'FINALIZAR VENDA (F4)' : 'LANÇAR PEDIDO (F4)';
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
  if (v > 0 && !ehDono() && !(await ctx.pedirPin(`dar desconto de ${reais(v)}`))) return;
  venda.descontoCentavos = v;
  renderTotais(); focarBusca();
}
function editarAcrescimo() {
  if (!venda.itens.length) return showToast('Adicione itens primeiro.');
  const t = prompt('Acréscimo em R$ (ex.: taxa de serviço, embalagem). Vazio = sem acréscimo.', venda.acrescimoCentavos ? (venda.acrescimoCentavos / 100).toFixed(2).replace('.', ',') : '');
  if (t === null) return focarBusca();
  const v = paraCentavos(t);
  if (v === null || v > 10000000) return showToast('Valor inválido.');
  venda.acrescimoCentavos = v;
  renderTotais(); focarBusca();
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
        <label>Taxa de entrega (R$)<input data-c="frete" inputmode="decimal" value="${(frete() / 100).toFixed(2).replace('.', ',')}" /></label>` : ''}
      <div class="pdv-linha2">
        <label>Pagamento<select data-c="forma">${['dinheiro', 'pix', 'cartao'].map(f => `<option value="${f}" ${venda.forma === f ? 'selected' : ''}>${NOME_FORMA[f]}</option>`).join('')}</select></label>
        <label${venda.forma === 'dinheiro' ? '' : ' class="hidden"'} data-troco>Troco para (R$)<input data-c="trocoPara" inputmode="decimal" value="${esc(venda.trocoPara)}" placeholder="Ex.: 100" /></label>
      </div>
      <label>Observação<input data-c="obs" value="${esc(venda.obs)}" maxlength="200" placeholder="Ex.: sem cebola, portão azul" /></label>
    </div>`;
  box.querySelectorAll('[data-c]').forEach(el => {
    // Campo de texto: a cada tecla; lista de escolha: ao trocar (assim tocar na sugestão não redesenha a lista no meio do toque)
    el[el.tagName === 'SELECT' ? 'onchange' : 'oninput'] = () => {
      const c = el.dataset.c;
      if (c === 'frete') { const v = paraCentavos(el.value); venda.freteCentavos = v === null ? 0 : v; renderTotais(); return; }
      venda[c] = el.value;
      if (c === 'forma') box.querySelector('[data-troco]').classList.toggle('hidden', el.value !== 'dinheiro');
      if (c === 'tel') sugerirCliente();
    };
  });
  box.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => { venda.tipo = b.dataset.tipo; renderFormCliente(); renderTotais(); });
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
    <p class="gc-dica">Use ← → para andar, Enter para marcar e F4 para adicionar.</p>
    ${grupos.map((g, gi) => `
      <div class="pdv-grupo"><strong>${esc(g.titulo)}</strong> <small>${g.minimo ? `escolha ${g.minimo === (g.maximo || 1) ? g.minimo : `${g.minimo} a ${g.maximo || 1}`}` : `até ${g.maximo || 1}`}</small>
        <div class="pdv-opcoes">${(g.opcoes || []).map((o, oi) => `<button type="button" class="pdv-opcao" data-g="${gi}" data-o="${oi}">${esc(o.nome)}${Number(o.precoCentavos) ? ` <small>+${reais(o.precoCentavos)}</small>` : ''}</button>`).join('')}</div>
      </div>`).join('')}
    <p class="pdv-aviso" data-aviso-var></p>
    <button type="button" class="btn-primary" data-ok>Adicionar (F4)</button>`);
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
  const botoes = [...m.el.querySelectorAll('.pdv-opcao')];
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
    if (await abrirCaixa()) setTimeout(finalizar, 400);
    return;
  }
  if (venda.modo === 'telefone') return lancarTelefone();
  const pagamentos = await pedirPagamento(total());
  if (!pagamentos) return;
  await registrar({ status: 'concluido', pagamentos });
}

async function lancarTelefone() {
  const tel = String(venda.tel || '').replace(/\D/g, '');
  const nome = String(venda.nome || '').trim();
  if (!nome) return showToast('Informe o nome do cliente.');
  if (tel && tel.length < 10) return showToast('Telefone com DDD, por favor.');
  if (venda.tipo === 'entrega' && String(venda.endereco || '').trim().length < 5) return showToast('Informe o endereço de entrega.');
  const troco = venda.forma === 'dinheiro' ? paraCentavos(venda.trocoPara) || 0 : 0;
  if (troco && troco < total()) return showToast(`O troco precisa ser para mais que ${reais(total())}.`);
  await registrar({ status: 'preparo', trocoParaCentavos: troco });
}

// Grava a venda (pela fila: funciona igual com ou sem internet)
async function registrar({ status, pagamentos = null, trocoParaCentavos = 0 }) {
  const ref = doc(collection(db, 'lojas', AppState.lojaId, 'pedidos'));
  const telefone = venda.modo === 'telefone';
  const entrega = telefone && venda.tipo === 'entrega';
  const agora = Date.now();
  const itens = venda.itens.map(({ chave, ...i }) => i);
  const formas = pagamentos ? [...new Set(pagamentos.map(p => p.forma))] : [];
  const dados = {
    clienteNome: String(venda.nome || '').trim() || 'Cliente balcão',
    clienteWhatsapp: String(venda.tel || '').replace(/\D/g, ''),
    enderecoTexto: entrega ? String(venda.endereco).trim() : telefone ? 'Retirada no balcão' : 'Venda no balcão',
    tipoEntrega: entrega ? 'entrega' : 'retirada',
    itens,
    subtotalCentavos: subtotal(),
    descontoCentavos: venda.descontoCentavos,
    acrescimoCentavos: venda.acrescimoCentavos,
    freteCentavos: frete(),
    totalCentavos: total(),
    formaPagamento: pagamentos ? (formas.length === 1 ? formas[0] : 'misto') : venda.forma,
    ...(pagamentos ? { pagamentos } : {}),
    trocoParaCentavos,
    observacao: String(venda.obs || '').trim().slice(0, 200) || null,
    status,
    origem: telefone ? 'telefone' : 'pdv',
    canal: 'balcao',
    turnoId: estado.caixaAberto ? estado.turnoId : null,
    operadorId: auth.currentUser ? auth.currentUser.uid : null,
    operadorNome: ctx.nome || null,
    adicionalChuva: Boolean(entrega && AppState.lojaDados.repasse && AppState.lojaDados.repasse.chuvaAtiva)
  };
  const baixa = itens.filter(i => { const p = produtos.find(x => x.id === i.produtoId); return p && (p.controlarEstoque || usaGrade(p)); })
    .map(i => ({ produtoId: i.produtoId, quantidade: i.quantidade, selecoes: i.selecoes || {} }));
  const entrada = { id: ref.id, dados, criadoEmMs: agora, concluido: status === 'concluido', baixa, numero: null };
  gravarFila([...lerFila(), entrada]);
  renderRede();
  const recibo = { ...dados, id: ref.id, criadoEmMs: agora, numeroPedido: null };
  venda = novaVenda(venda.modo);
  renderFormCliente(); renderRecibo(); renderGrade();
  $('[data-dir]').classList.remove('aberta');
  await processarFila();
  const salvo = lerFila().find(x => x.id === ref.id);
  recibo.numeroPedido = salvo ? salvo.numero : (entradaNumeros.get(ref.id) || null);
  recibo.pendente = Boolean(salvo);
  ultimoRecibo = recibo;
  telaConcluida(recibo);
}

// Fila do aparelho: número → grava o pedido (mesmo ID, então repetir não duplica) → baixa o estoque (uma vez por pedido)
const entradaNumeros = new Map();
let processando = null;
function processarFila() {
  if (processando) return processando;
  processando = (async () => {
    let fila = lerFila();
    for (const e of fila) {
      if (!navigator.onLine) break;
      try {
        if (!e.numero) { e.numero = await numeroDoPedido(); gravarFila(fila); }
        const ts = Timestamp.fromMillis(e.criadoEmMs);
        // Grava uma vez só: se já subiu, não regrava (o balcão pode ter mudado o status depois)
        if (!e.gravado) await comPrazo(setDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', e.id), {
          ...e.dados, numeroPedido: e.numero, criadoEm: ts, atualizadoEm: serverTimestamp(),
          ...(e.concluido ? { entregueEm: ts } : {}),
          ...(Date.now() - e.criadoEmMs > 60000 ? { pendenteConferenciaOffline: true } : {})
        }), 10000);
        e.gravado = true; gravarFila(fila);
        if (e.baixa.length) {
          try { await ctx.apiEstoque({ acao: 'venda', pedidoId: e.id, itens: e.baixa }); }
          catch (err) {
            if (err instanceof TypeError) throw err; // sem internet: tenta depois
            showToast(`⚠️ Venda #${e.numero} gravada, mas o estoque não baixou: ${err.message}`, 7000);
          }
        }
        if (e.concluido && e.dados.clienteWhatsapp && e.dados.clienteWhatsapp.length >= 10) carimbarPedido(e.id);
        entradaNumeros.set(e.id, e.numero);
        fila = lerFila().filter(x => x.id !== e.id);
        gravarFila(fila);
      } catch (err) {
        console.error('pdv fila', err);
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
function pedirPagamento(valorTotal) {
  return new Promise((resolver) => {
    const linhas = [];
    let forma = 'dinheiro';
    const pago = () => linhas.reduce((a, l) => a + l.valorCentavos, 0);
    const falta = () => Math.max(0, valorTotal - pago());
    const m = abrirModal(`
      <h3>💰 Pagamento</h3>
      <div class="pdv-pag-total"><span>Total</span><strong>${reais(valorTotal)}</strong></div>
      <p class="gc-dica">Teclas 1 a 4 escolhem a forma. Enter lança o valor. Dá para misturar (ex.: parte no Pix, parte em dinheiro).</p>
      <div class="pdv-formas">${FORMAS.map(f => `<button type="button" data-forma="${f.id}">[${f.tecla}] ${f.icone} ${f.nome}</button>`).join('')}</div>
      <label data-rotulo>Valor recebido (R$)<input data-valor inputmode="decimal" autocomplete="off" /></label>
      <div class="pdv-troco" data-troco></div>
      <button type="button" class="btn-outline-sm" data-add>➕ Lançar este pagamento (Enter)</button>
      <div class="pdv-pag-linhas" data-linhas></div>
      <div class="pdv-pag-falta" data-falta></div>
      <button type="button" class="pdv-finalizar" data-confirmar>CONFIRMAR VENDA (F4)</button>`, () => resolver(null));
    const el = m.el;
    const inp = el.querySelector('[data-valor]');
    const render = () => {
      el.querySelectorAll('[data-forma]').forEach(b => b.classList.toggle('ativo', b.dataset.forma === forma));
      el.querySelector('[data-rotulo]').firstChild.textContent = forma === 'dinheiro' ? 'Valor recebido (R$)' : `Valor no ${NOME_FORMA[forma]} (R$)`;
      const v = paraCentavos(inp.value) || 0;
      const troco = forma === 'dinheiro' && v > falta() ? v - falta() : 0;
      el.querySelector('[data-troco]').innerHTML = troco ? `TROCO: <strong>${reais(troco)}</strong>` : '';
      el.querySelector('[data-linhas]').innerHTML = linhas.map((l, i) => `<div><span>${NOME_FORMA[l.forma]}${l.trocoCentavos ? ` <small>(recebeu ${reais(l.recebidoCentavos)}, troco ${reais(l.trocoCentavos)})</small>` : ''}</span><strong>${reais(l.valorCentavos)}</strong><button type="button" data-tirar-pag="${i}" aria-label="Tirar">✕</button></div>`).join('');
      el.querySelectorAll('[data-tirar-pag]').forEach(b => b.onclick = () => { linhas.splice(Number(b.dataset.tirarPag), 1); inp.value = (falta() / 100).toFixed(2).replace('.', ','); render(); inp.focus(); });
      el.querySelector('[data-falta]').innerHTML = falta() ? `Falta: <strong>${reais(falta())}</strong>` : '✅ Pago';
      el.querySelector('[data-confirmar]').disabled = falta() > 0 && !(forma && v >= falta() && v > 0);
    };
    // focarCampo: vai para o valor (para digitar quanto recebeu); sem ele, o foco fica nas formas (teclas 1 a 4)
    const escolher = (f, focarCampo = false) => {
      forma = f; inp.value = (falta() / 100).toFixed(2).replace('.', ','); render();
      if (focarCampo) { inp.focus(); inp.select(); } else el.querySelector(`[data-forma="${f}"]`).focus();
    };
    const lancar = () => {
      if (!falta()) return true;
      const v = paraCentavos(inp.value);
      if (!v) { showToast('Digite o valor.'); return false; }
      if (forma !== 'dinheiro' && v > falta()) { showToast(`No ${NOME_FORMA[forma]} o valor não pode passar de ${reais(falta())}.`); return false; }
      const valor = Math.min(v, falta());
      linhas.push({ forma, valorCentavos: valor, ...(forma === 'dinheiro' ? { recebidoCentavos: v, trocoCentavos: v - valor } : {}) });
      inp.value = falta() ? (falta() / 100).toFixed(2).replace('.', ',') : '';
      render();
      return true;
    };
    const confirmar = () => {
      if (falta() && !lancar()) return;
      if (falta()) return;
      m.fechar(true);
      resolver(linhas);
    };
    el.querySelectorAll('[data-forma]').forEach(b => b.onclick = () => escolher(b.dataset.forma, true));
    el.querySelector('[data-add]').onclick = () => { if (lancar() && falta()) escolher(forma); };
    el.querySelector('[data-confirmar]').onclick = confirmar;
    inp.oninput = render;
    m.teclas = (e) => {
      const f = FORMAS.find(x => x.tecla === e.key);
      if (f && document.activeElement !== inp) { e.preventDefault(); escolher(f.id, true); return; }
      if (e.key === 'F4') { e.preventDefault(); confirmar(); }
      else if (e.key === 'Enter') {
        if (document.activeElement && document.activeElement.matches('[data-tirar-pag]')) return;
        e.preventDefault();
        if (!falta()) return confirmar();
        if (lancar()) { if (!falta()) confirmar(); else escolher(forma); } // pagamento misto: escolha a próxima forma (1 a 4)
      }
    };
    escolher('dinheiro');
  });
}

// ===================== Venda concluída: recibo, WhatsApp, RawBT =====================
function telaConcluida(r) {
  const tel = String(r.clienteWhatsapp || '').replace(/\D/g, '');
  const android = /Android/i.test(navigator.userAgent);
  const troco = (r.pagamentos || []).reduce((a, p) => a + (p.trocoCentavos || 0), 0);
  const m = abrirModal(`
    <div class="pdv-ok">
      <div class="pdv-ok-icone">✅</div>
      <h3>${r.status === 'concluido' ? 'Venda concluída' : textoLoja('Pedido enviado para a cozinha', AppState.lojaDados)}</h3>
      <p>${r.numeroPedido ? `Pedido <strong>#${esc(r.numeroPedido)}</strong>` : `Nº provisório <strong>${esc(codigoProvisorio(r))}</strong>`} · ${reais(r.totalCentavos)}</p>
      ${troco ? `<p class="pdv-troco">TROCO: <strong>${reais(troco)}</strong></p>` : ''}
      ${r.pendente ? '<p class="pdv-aviso">📶 Sem internet: a venda ficou guardada neste aparelho e sobe sozinha quando a conexão voltar.</p>' : ''}
      <div class="pdv-ok-botoes">
        <button type="button" class="btn-outline-sm" data-imprimir>🖨 Imprimir (F9)</button>
        ${android ? `<a class="btn-outline-sm" data-rawbt href="${esc(linkRawbt(r))}">🖨 Impressora Bluetooth (RawBT)</a>` : ''}
        ${tel.length >= 10 ? `<a class="btn-outline-sm btn-whats" target="_blank" rel="noopener" href="https://wa.me/55${esc(tel.replace(/^55/, ''))}?text=${encodeURIComponent(textoRecibo(r))}">📲 Enviar no WhatsApp</a>` : ''}
      </div>
      <label class="gc-check"><input type="checkbox" data-sempre ${lerPref('imprimirSempre') ? 'checked' : ''} /> Imprimir sempre ao finalizar</label>
      <button type="button" class="pdv-finalizar" data-nova-venda>NOVA VENDA (Enter)</button>
    </div>`);
  m.el.querySelector('[data-imprimir]').onclick = () => imprimir(r);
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
    <div class="c"><strong>${esc(String(AppState.lojaDados.nome || '').toUpperCase())}</strong><br/>RECIBO NÃO FISCAL<br/>${r.numeroPedido ? `Pedido #${esc(r.numeroPedido)}` : esc(codigoProvisorio(r))}<br/>${esc(data)}</div>
    <div class="s"></div>
    ${r.operadorNome ? `Operador: ${esc(String(r.operadorNome).split(/\s+/)[0])}<br/>` : ''}
    ${r.clienteNome && r.clienteNome !== 'Cliente balcão' ? `Cliente: ${esc(r.clienteNome)}<br/>` : ''}
    ${r.tipoEntrega === 'entrega' ? `Entrega: ${esc(r.enderecoTexto)}<br/>` : ''}
    ${r.observacao ? `Obs: ${esc(r.observacao)}<br/>` : ''}
    <div class="s"></div>
    ${(r.itens || []).map(i => `${linha(`${esc(i.quantidade)}x ${esc(i.nome)}`, reais(i.unitarioCentavos * i.quantidade))}${i.detalhes && i.detalhes.length ? `<small>  ${esc(i.detalhes.join(' | '))}</small><br/>` : ''}`).join('')}
    <div class="s"></div>
    ${linha('Subtotal', reais(r.subtotalCentavos))}
    ${r.descontoCentavos ? linha('Desconto', '-' + reais(r.descontoCentavos)) : ''}
    ${r.acrescimoCentavos ? linha('Acréscimo', reais(r.acrescimoCentavos)) : ''}
    ${r.freteCentavos ? linha('Entrega', reais(r.freteCentavos)) : ''}
    <div class="l g"><span>TOTAL</span><span>${reais(r.totalCentavos)}</span></div>
    <div class="s"></div>
    ${(r.pagamentos || []).map(p => `${linha(NOME_FORMA[p.forma] || p.forma, reais(p.recebidoCentavos || p.valorCentavos))}${p.trocoCentavos ? linha('Troco', reais(p.trocoCentavos)) : ''}`).join('')}
    ${!r.pagamentos ? linha('Pagamento', esc(NOME_FORMA[r.formaPagamento] || r.formaPagamento)) + (r.trocoParaCentavos ? linha('Troco p/', reais(r.trocoParaCentavos)) : '') : ''}
    <div class="s"></div>
    <div class="c"><small>Documento sem valor fiscal.<br/>Obrigado pela preferência!</small></div>
  </body></html>`;
}
function imprimir(r) {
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
  fr.srcdoc = htmlRecibo(r);
}

// Texto simples (32 colunas) para WhatsApp e impressora Bluetooth (app RawBT no Android)
function textoRecibo(r) {
  const col = (a, b) => { a = String(a); b = String(b); const n = Math.max(1, 32 - a.length - b.length); return a.length + b.length >= 32 ? `${a}\n${' '.repeat(Math.max(0, 32 - b.length))}${b}` : a + ' '.repeat(n) + b; };
  const s = '-'.repeat(32);
  return [
    String(AppState.lojaDados.nome || '').toUpperCase(),
    'RECIBO NAO FISCAL',
    r.numeroPedido ? `Pedido #${r.numeroPedido}` : codigoProvisorio(r),
    new Date(r.criadoEmMs || Date.now()).toLocaleString('pt-BR'),
    s,
    ...(r.itens || []).map(i => col(`${i.quantidade}x ${i.nome}`.slice(0, 40), reais(i.unitarioCentavos * i.quantidade))),
    s,
    ...(r.descontoCentavos ? [col('Desconto', '-' + reais(r.descontoCentavos))] : []),
    ...(r.acrescimoCentavos ? [col('Acrescimo', reais(r.acrescimoCentavos))] : []),
    ...(r.freteCentavos ? [col('Entrega', reais(r.freteCentavos))] : []),
    col('TOTAL', reais(r.totalCentavos)),
    ...(r.pagamentos || []).flatMap(p => [col(NOME_FORMA[p.forma] || p.forma, reais(p.recebidoCentavos || p.valorCentavos)), ...(p.trocoCentavos ? [col('Troco', reais(p.trocoCentavos))] : [])]),
    s,
    'Documento sem valor fiscal.'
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
  const render = () => {
    const ret = retiradasParaCobrar();
    const rua = pedidosAbertos.filter(p => p.status === 'entrega');
    box.innerHTML = `
      <div class="pdv-del-topo"><h3>🔔 Delivery</h3><button type="button" class="btn-outline-sm" data-fechar-modal>✕</button></div>
      <h4>🏪 Retiradas para cobrar (${ret.length})</h4>
      ${ret.map(p => `<div class="pdv-del-linha">
        <span><strong>#${esc(p.numeroPedido || p.id.slice(0, 4))}</strong> ${esc(String(p.clienteNome || '').split(/\s+/)[0])} · ${reais(p.totalCentavos)}
          <small>${p.pagamentoStatus === 'aprovado' ? '✅ já pago online' : esc(NOME_FORMA[p.formaPagamento] || p.formaPagamento || '')}${p.status === 'novo' ? ' · aguardando aceite' : p.pronto ? ' · pronto' : ' · em preparo'}${p.clienteChegouEm ? ' · 🙋 chegou' : ''}</small></span>
        <button type="button" class="btn-primary" data-cobrar="${esc(p.id)}">${p.pagamentoStatus === 'aprovado' ? '✅ Entregar' : '💰 Cobrar'}</button>
      </div>`).join('') || '<p class="gc-dica">Nenhuma retirada esperando.</p>'}
      <h4>🛵 Entregas na rua (${rua.length})</h4>
      ${rua.map(p => `<div class="pdv-del-linha"><span><strong>#${esc(p.numeroPedido || p.id.slice(0, 4))}</strong> ${esc(p.motoboyNome || 'motoboy')} · ${reais(p.totalCentavos)} <small>${esc(NOME_FORMA[p.formaPagamento] || p.formaPagamento || '')}${p.formaPagamento === 'dinheiro' && p.trocoParaCentavos > p.totalCentavos ? ` · levar troco ${reais(p.trocoParaCentavos - p.totalCentavos)}` : ''}</small></span></div>`).join('') || '<p class="gc-dica">Nenhuma entrega na rua.</p>'}
      <button type="button" class="btn-outline-sm pdv-largo" data-acertos>🛵 Troco e acerto dos motoboys</button>
      <h4>🧾 Vendas do balcão neste turno (${vendasTurno.length})</h4>
      ${!estado.turnoId ? '<p class="gc-dica">Abra o caixa para ver as vendas do turno.</p>' : vendasTurno.slice(0, 40).map(p => `<div class="pdv-del-linha">
        <span><strong>#${esc(p.numeroPedido || '')}</strong> ${p.criadoEm?.toDate ? p.criadoEm.toDate().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''} · ${reais(p.totalCentavos)} <small>${esc(NOME_FORMA[p.formaPagamento] || p.formaPagamento || '')}</small></span>
        <span class="pdv-del-botoes"><button type="button" class="btn-outline-sm" data-reimp="${esc(p.id)}">🖨</button><button type="button" class="btn-outline-sm gc-perigo" data-estornar="${esc(p.id)}">Estornar</button></span>
      </div>`).join('') || '<p class="gc-dica">Nenhuma venda ainda.</p>'}`;
    box.querySelector('[data-fechar-modal]').onclick = () => m.fechar();
    box.querySelector('[data-acertos]').onclick = () => { m.fechar(); abrirAcertos(); };
    box.querySelectorAll('[data-cobrar]').forEach(b => b.onclick = () => cobrarRetirada(pedidosAbertos.find(p => p.id === b.dataset.cobrar), m));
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
const paraRecibo = (p) => ({ ...p, criadoEmMs: p.criadoEm?.toMillis ? p.criadoEm.toMillis() : Date.now() });

// Retirada do site/telefone: cobra no caixa (o estoque já foi baixado quando o pedido foi feito)
async function cobrarRetirada(p, modalDelivery) {
  if (!p) return;
  if (!estado.caixaAberto) { showToast('Abra o caixa primeiro.'); return; }
  let pagamentos = null;
  if (p.pagamentoStatus !== 'aprovado') {
    modalDelivery.fechar();
    pagamentos = await pedirPagamento(Number(p.totalCentavos) || 0);
    if (!pagamentos) return;
  } else if (!confirm(`Entregar o pedido #${p.numeroPedido || ''} (já pago online)?`)) return;
  const formas = pagamentos ? [...new Set(pagamentos.map(x => x.forma))] : [];
  try {
    await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), {
      status: 'concluido', entregueEm: serverTimestamp(), atualizadoEm: serverTimestamp(),
      ...(pagamentos ? { pagamentos, formaPagamento: formas.length === 1 ? formas[0] : 'misto', recebidoNoCaixaPor: auth.currentUser ? auth.currentUser.uid : null } : {}),
      ...(!p.turnoId && estado.turnoId ? { turnoId: estado.turnoId } : {})
    });
    if (p.clienteWhatsapp) carimbarPedido(p.id);
    const r = paraRecibo({ ...p, status: 'concluido', ...(pagamentos ? { pagamentos, formaPagamento: formas.length === 1 ? formas[0] : 'misto' } : {}) });
    ultimoRecibo = r;
    telaConcluida(r);
  } catch (err) { console.error(err); showToast('Não foi possível concluir. Tente de novo.'); }
}

// Estorno: PIN do dono (para funcionário), motivo e se os itens voltam ao estoque
async function estornar(p) {
  if (!p) return;
  if (!ehDono() && !(await ctx.pedirPin(`estornar a venda #${p.numeroPedido || ''}`))) return;
  const varejo = ehVarejo(AppState.lojaDados);
  const m = abrirModal(`
    <h3>↩ Estornar venda #${esc(p.numeroPedido || '')}</h3>
    <p>${reais(p.totalCentavos)} · ${esc(NOME_FORMA[p.formaPagamento] || p.formaPagamento || '')}</p>
    <label>Motivo<input data-motivo maxlength="200" placeholder="Ex.: cliente desistiu" /></label>
    <label class="gc-check"><input type="checkbox" data-reintegrar ${varejo ? 'checked' : ''} /> Reintegrar itens ao estoque?</label>
    <p class="gc-dica">${varejo ? 'Desmarque se o produto não voltou inteiro.' : 'Comida pronta normalmente não volta ao estoque.'} O valor sai do caixa deste turno.</p>
    <button type="button" class="btn-primary gc-perigo" data-ok>Confirmar estorno</button>`);
  m.el.querySelector('[data-motivo]').focus();
  m.el.querySelector('[data-ok]').onclick = async () => {
    const motivo = m.el.querySelector('[data-motivo]').value.trim();
    if (motivo.length < 3) return showToast('Escreva o motivo.');
    const reintegrar = m.el.querySelector('[data-reintegrar]').checked;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), {
        status: 'cancelado', estornado: true, canceladoEm: serverTimestamp(), atualizadoEm: serverTimestamp(),
        motivoCancelamento: `Estorno: ${motivo}`.slice(0, 200), canceladoPor: auth.currentUser ? auth.currentUser.uid : null, canceladoComPin: !ehDono()
      });
      if (reintegrar) await ctx.apiEstoque({ acao: 'devolver', pedidoId: p.id }).catch(err => showToast('⚠️ Estornado, mas o estoque não voltou: ' + err.message, 6000));
      m.fechar();
      showToast(`Venda #${p.numeroPedido || ''} estornada.${reintegrar ? ' Itens de volta ao estoque.' : ''}`, 5000);
    } catch (err) { console.error(err); showToast('Não foi possível estornar.'); }
  };
}

// ===================== Câmera (celular/tablet) =====================
let camera = null;
async function abrirCamera() {
  const m = abrirModal(`
    <h3>📷 Ler código de barras</h3>
    <div class="pdv-camera-caixa" id="pdv-camera-caixa"><video playsinline muted></video></div>
    <p class="gc-dica" data-status>Aponte para o código. Pode ler vários seguidos.</p>
    <button type="button" class="btn-primary" data-pronto>Pronto</button>`, () => pararCamera());
  m.el.querySelector('[data-pronto]').onclick = () => m.fechar();
  const status = m.el.querySelector('[data-status]');
  let ultimo = '', ultimoEm = 0;
  const lido = (codigo) => {
    const c = String(codigo || '').trim();
    if (!c || (c === ultimo && Date.now() - ultimoEm < 1800)) return;
    ultimo = c; ultimoEm = Date.now();
    const prod = acharPorCodigo(c);
    if (prod) { adicionarProduto(prod, 1); status.textContent = `✔ ${prod.nome}`; }
    else { bipe(false); status.textContent = `Código ${c} não cadastrado.`; }
  };
  try {
    if ('BarcodeDetector' in window) {
      const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'] });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const video = m.el.querySelector('video');
      video.srcObject = stream;
      await video.play();
      camera = { parar: () => stream.getTracks().forEach(t => t.stop()), timer: setInterval(async () => {
        try { const r = await detector.detect(video); if (r[0]) lido(r[0].rawValue); } catch (_) {}
      }, 300) };
    } else {
      await carregarScript('https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js');
      m.el.querySelector('video').remove();
      const leitor = new window.Html5Qrcode('pdv-camera-caixa');
      await leitor.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 260, height: 140 } }, lido, () => {});
      camera = { parar: () => leitor.stop().catch(() => {}) };
    }
  } catch (err) {
    console.error(err);
    status.textContent = 'Não foi possível abrir a câmera. Libere o acesso à câmera nas permissões do navegador.';
  }
}
function pararCamera() {
  if (!camera) return;
  if (camera.timer) clearInterval(camera.timer);
  try { camera.parar(); } catch (_) {}
  camera = null;
}
function carregarScript(src) {
  return new Promise((ok, erro) => {
    if (document.querySelector(`script[src="${src}"]`)) return ok();
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => erro(new Error('script'));
    document.head.appendChild(s);
  });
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
function abrirModal(html, aoCancelar = null, classe = '') {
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
  el.addEventListener('click', (e) => { if (e.target === el) m.fechar(); });
  modais.push(m);
  return m;
}
