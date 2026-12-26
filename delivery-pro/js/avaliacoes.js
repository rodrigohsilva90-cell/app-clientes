// Painel do dono: notas que os clientes deram (1 toque) e alertas de pino de endereço errado.
// O alerta aparece quando o motoboy deu baixa longe (mais de 150 m) do pino marcado pelo cliente.
import { db, esc, showToast } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg, chaveCfg } from './ui.js';
import { collection, query, where, getDocs, doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const ms = (v) => (v && v.toMillis ? v.toMillis() : (Date.parse(v) || 0));

export async function abrirAvaliacoes() {
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia';
  overlay.innerHTML = `
    <div class="card cfg-janela av2-janela" style="max-width:560px;">
      ${cabecalhoCfg('⭐', 'Avaliações dos clientes', 'Notas de 1 toque e pinos de endereço para conferir.')}
      <div class="cfg-rolagem">
        <div data-opcao></div>
        <div id="av-conteudo"><p>Carregando...</p></div>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
  const box = overlay.querySelector('#av-conteudo');
  // Selo de estrelas no topo do cardápio (vem ligado; o dono pode esconder)
  const ld = AppState.lojaDados || {};
  const qtdLoja = Number(ld.avaliacoesQtd) || 0;
  const mediaLoja = qtdLoja >= 3 ? (ld.avaliacoesSoma / qtdLoja).toFixed(1).replace('.', ',') : null;
  const opcao = overlay.querySelector('[data-opcao]');
  opcao.innerHTML = chaveCfg('', ld.mostrarAvaliacoes !== false, 'Mostrar as estrelas no cardápio', 'Os clientes veem só a média e quantas notas de cada; nunca nomes. Muda na hora.') +
    `<div class="av2-previa"><span>No topo do cardápio:</span><span class="av2-selo" data-selo>${mediaLoja ? `⭐ ${mediaLoja} <small style="font-weight:500">(${qtdLoja})</small>` : '🆕 Loja nova'}</span></div>` +
    (mediaLoja ? '' : '<p class="cfg-ajuda">Com menos de 3 avaliações aparece "🆕 Loja nova".</p>');
  const chk = opcao.querySelector('input');
  const selo = () => opcao.querySelector('[data-selo]').classList.toggle('apagado', !chk.checked);
  selo();
  chk.onchange = async () => {
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId), { mostrarAvaliacoes: chk.checked });
      AppState.lojaDados = { ...AppState.lojaDados, mostrarAvaliacoes: chk.checked };
      showToast(chk.checked ? '⭐ As estrelas aparecem no cardápio.' : 'Estrelas escondidas do cardápio.');
    } catch (err) { console.error(err); chk.checked = !chk.checked; showToast('Não foi possível salvar agora.'); }
    selo();
  };

  let lista = [];
  try {
    const snap = await getDocs(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('avaliado', '==', true)));
    lista = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => ms(b.avaliadoEm) - ms(a.avaliadoEm));
  } catch (err) {
    console.error(err);
    box.innerHTML = '<p>Não foi possível carregar as avaliações.</p>';
    return;
  }
  if (!lista.length) {
    box.innerHTML = '<p class="cfg-dica-box">Ainda não há avaliações. Quando um pedido é entregue, o cliente pode dar a nota com 1 toque na tela de acompanhamento.</p>';
    return;
  }

  const recentes = lista.slice(0, 100);
  const media = recentes.reduce((a, p) => a + (Number(p.avaliacaoNota) || 0), 0) / recentes.length;
  const alertas = recentes.filter(p => p.alertaPinoMetros);
  const estrelas = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
  const primeiroNome = (n) => esc(String(n || 'Cliente').trim().split(/\s+/)[0]);

  box.innerHTML = `
    <div class="ass-numeros">
      <div><strong>${media.toFixed(1).replace('.', ',')} ★</strong><span>nota média (${recentes.length} avaliações)</span></div>
      <div${alertas.length ? ' class="av-alerta-box"' : ''}><strong>${alertas.length}</strong><span>pinos de endereço para conferir</span></div>
    </div>
    ${alertas.length ? `
      <h4 class="gc-subtitulo">📍 Pinos para conferir</h4>
      <p class="gc-dica">O motoboy entregou longe do ponto que o cliente marcou no mapa. Peça para o cliente ajustar o pino no próximo pedido.</p>
      ${alertas.slice(0, 20).map(p => `
        <div class="av-linha alerta">
          <span>#${esc(p.numeroPedido || '')} · ${primeiroNome(p.clienteNome)}</span>
          <span>${esc(p.enderecoTexto || '')}</span>
          <strong>a ${p.alertaPinoMetros >= 1000 ? `${(p.alertaPinoMetros / 1000).toFixed(1).replace('.', ',')} km` : `${p.alertaPinoMetros} m`}</strong>
        </div>`).join('')}` : ''}
    <h4 class="gc-subtitulo">Últimas notas</h4>
    ${recentes.slice(0, 50).map(p => `
      <div class="av-linha">
        <span>#${esc(p.numeroPedido || '')} · ${primeiroNome(p.clienteNome)}</span>
        <span class="av-nota${Number(p.avaliacaoNota) <= 2 ? ' baixa' : ''}">${estrelas(Number(p.avaliacaoNota) || 0)}</span>
        <small>${ms(p.avaliadoEm) ? new Date(ms(p.avaliadoEm)).toLocaleDateString('pt-BR') : ''}</small>
      </div>`).join('')}
  `;
}
