// Ficha de clientes (CRM) e Cartão Fidelidade da loja.
// A lista vem do Worker (só a equipe vê). O cliente nunca vê dados de outra pessoa.
import { auth, db, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg, chaveCfg, barraCfg, ligarCfg } from './ui.js';
import { doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

async function api(corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo na sua conta.');
  const r = await fetch('/api/clientes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` },
    body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível carregar.');
  return d;
}

export function formatarWhats(n) {
  const d = String(n || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
}

const dataBr = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
const NOME_DIA = { d0: 'domingo', d1: 'segunda', d2: 'terça', d3: 'quarta', d4: 'quinta', d5: 'sexta', d6: 'sábado' };
const pediuHoje = (iso) => iso && new Date(iso).toDateString() === new Date().toDateString();
const sumido = (c) => !!c.ultimaCompraEm && Date.now() - Date.parse(c.ultimaCompraEm) > 30 * 864e5;
const iniciais = (nome) => {
  const p = String(nome || '?').trim().split(/\s+/).filter(Boolean);
  return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
};
const corAvatar = (nome) => [...String(nome || '')].reduce((a, ch) => (a + ch.charCodeAt(0)) % 5, 0) + 1;
// "hoje", "ontem", "há 5 dias"; depois de 60 dias mostra a data
const quandoFoi = (iso) => {
  if (!iso) return '—';
  const d0 = new Date(iso); d0.setHours(0, 0, 0, 0);
  const h0 = new Date(); h0.setHours(0, 0, 0, 0);
  const dias = Math.round((h0 - d0) / 864e5);
  if (dias <= 0) return 'hoje';
  if (dias === 1) return 'ontem';
  return dias <= 60 ? `há ${dias} dias` : dataBr(iso);
};

export async function abrirClientes() {
  const ehDono = true; // esta tela só abre pelo menu ⚙ Configurações, que é exclusivo do dono (o Worker confere de novo)
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia';
  overlay.innerHTML = `
    <div class="card gc-form cfg-janela cl2-janela">
      ${cabecalhoCfg('📇', 'Clientes', 'Quem já pediu com WhatsApp')}
      <div class="cfg-rolagem cl2-rolagem">
        <div class="cl2-resumo" id="cl-filtros">
          <button type="button" class="cl2-r cl2-r-todos ativo" data-filtro="todos"><b>–</b>👥 Todos</button>
          <button type="button" class="cl2-r cl2-r-campanha" data-filtro="campanha"><b>–</b>📣 Oferta hoje</button>
          <button type="button" class="cl2-r cl2-r-vip" data-filtro="vip"><b>–</b>⭐ VIP</button>
          <button type="button" class="cl2-r cl2-r-sumidos" data-filtro="sumidos"><b>–</b>💤 Sumidos</button>
        </div>
        <input id="cl-busca" type="search" placeholder="🔎 Buscar por nome ou telefone..." class="cl2-busca" autocomplete="off" />
        <p class="cl2-dica hidden" id="cl-dica-filtro"></p>
        <div id="cl-lista" class="cl2-lista"><p class="gc-dica">Carregando...</p></div>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = () => overlay.remove(); });
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  const lista = overlay.querySelector('#cl-lista');
  let dados;
  try { dados = await api({ acao: 'listar' }); } catch (err) { lista.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; return; }

  let filtro = 'todos';
  const hoje = `d${dados.hoje}`;
  const desenhar = () => {
    const termo = overlay.querySelector('#cl-busca').value.trim().toLowerCase();
    const soNum = termo.replace(/\D/g, '');
    const dica = overlay.querySelector('#cl-dica-filtro');
    const textos = {
      campanha: `Clientes que <strong>aceitaram receber promoções</strong>, costumam pedir na ${NOME_DIA[hoje] || 'hoje'} e ainda não pediram hoje. Mande uma mensagem por vez (envio em massa pode bloquear seu WhatsApp).`,
      vip: 'Clientes com 5 ou mais pedidos concluídos.',
      sumidos: 'Clientes que não pedem há mais de 30 dias. Só mande oferta para quem aceitou receber promoções.'
    };
    dica.classList.toggle('hidden', filtro === 'todos');
    dica.innerHTML = textos[filtro] || '';
    const regra = {
      todos: () => true,
      campanha: (c) => c.optInMarketing && c.diaFavorito === hoje && !pediuHoje(c.ultimaCompraEm),
      vip: (c) => c.totalPedidos >= 5,
      sumidos: (c) => sumido(c)
    };
    overlay.querySelectorAll('[data-filtro]').forEach(x => {
      x.querySelector('b').textContent = dados.clientes.filter(regra[x.dataset.filtro]).length;
      x.classList.toggle('ativo', x.dataset.filtro === filtro);
    });
    const filtrados = dados.clientes.filter(c => !termo || String(c.nome).toLowerCase().includes(termo) || (soNum && c.whatsapp.includes(soNum)))
      .filter(regra[filtro]);
    if (!dados.clientes.length) { lista.innerHTML = '<p class="gc-dica">Ainda não há clientes. Eles aparecem aqui depois do primeiro pedido com WhatsApp.</p>'; return; }
    if (!filtrados.length) { lista.innerHTML = `<p class="gc-dica">Nenhum cliente ${termo ? 'com esse nome ou telefone' : 'nesse grupo'}.${filtro !== 'todos' ? ' Toque no quadrinho de novo para ver todos.' : ''}</p>`; return; }
    lista.innerHTML = `<p class="cl2-cont">${filtrados.length === dados.clientes.length ? `${filtrados.length} cliente(s)` : `${filtrados.length} de ${dados.clientes.length} cliente(s)`}</p>` + filtrados.slice(0, 200).map(c => {
      const f = c.fidelidade;
      const zap = c.whatsapp.length <= 11 ? '55' + c.whatsapp : c.whatsapp;
      const primeiroNome = String(c.nome).split(/\s+/)[0];
      const oferta = `Olá, ${primeiroNome}! Aqui é da ${AppState.lojaDados.nome || 'loja'} 😊 Hoje tem novidade no cardápio: ${window.location.origin}/${AppState.lojaDados.slug || ''}\n(Se não quiser mais receber, é só responder SAIR.)`;
      const podeOferta = c.optInMarketing && (filtro === 'campanha' || filtro === 'sumidos');
      const vip = c.totalPedidos >= 5;
      const meta = f ? Math.max(1, Number(f.meta) || 1) : 1;
      const pct = f ? Math.min(100, Math.round((Number(f.carimbos) || 0) * 100 / meta)) : 0;
      return `<div class="cl2-c${vip ? ' cl2-vip' : sumido(c) ? ' cl2-sum' : ''}">
        <div class="cl2-topo">
          <span class="cl2-av cl2-a${corAvatar(c.nome)}" aria-hidden="true">${esc(iniciais(c.nome))}</span>
          <span class="cl2-nm"><strong>${esc(c.nome)}</strong>${vip ? '<span class="cl2-vipb">⭐ VIP</span>' : ''}<small>${esc(formatarWhats(c.whatsapp))}${c.optInMarketing ? ' · 📣 aceita promoções' : ''}</small></span>
          <span class="cl2-gasto"><b>${formatarCentavos(c.totalGastoCentavos)}</b><small>gastou no total</small></span>
        </div>
        <div class="cl2-nums">
          <div><b>${c.totalPedidos}</b>pedido(s)</div>
          <div><b>${c.totalPedidos ? formatarCentavos(Math.round(c.totalGastoCentavos / c.totalPedidos)) : '—'}</b>ticket médio</div>
          <div><b>${quandoFoi(c.ultimaCompraEm)}</b>último pedido</div>
        </div>
        ${c.diaFavorito ? `<div class="cl2-ln">📅 Costuma pedir: <strong>${NOME_DIA[c.diaFavorito] || '—'}${c.horaFavorita ? `, por volta das ${esc(String(c.horaFavorita).replace('h', ''))}h` : ''}</strong></div>` : ''}
        ${c.ultimoEnderecoTexto ? `<div class="cl2-ln cl2-end">📍 ${esc(c.ultimoEnderecoTexto)}</div>` : ''}
        ${f ? `<div class="cl2-car" title="Cartão fidelidade">🎁 <span class="cl2-barra"><i style="width:${pct}%"></i></span><strong>${Number(f.carimbos) || 0}/${meta} carimbos</strong>${f.premios ? `<span class="cl2-premio">${Number(f.premios)} prêmio(s)</span>` : ''}</div>` : ''}
        ${c.ausenciasSeguidas >= 2 ? `<div class="cl2-alerta"><span>⚠ ${c.ausenciasSeguidas} ausências seguidas: os pedidos desse cliente pedem Pix antes.</span><button type="button" data-liberar="${esc(c.whatsapp)}">Liberar</button></div>` : ''}
        <div class="cl2-acoes">
          <a class="cl2-zap${podeOferta ? ' cl2-oferta' : ''}" href="https://wa.me/${esc(zap)}${podeOferta ? `?text=${encodeURIComponent(oferta)}` : ''}" target="_blank" rel="noopener">${podeOferta ? '📣 Enviar oferta' : '💬 WhatsApp'}</a>
          ${ehDono ? `<button class="cl2-lgpd" type="button" data-anonimizar="${esc(c.whatsapp)}" title="Apagar dados do cliente (LGPD)">🗑 LGPD</button>` : ''}
        </div>
      </div>`;
    }).join('');
    lista.querySelectorAll('[data-liberar]').forEach(b => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          await api({ acao: 'liberarCliente', whatsapp: b.dataset.liberar });
          const c = dados.clientes.find(x => x.whatsapp === b.dataset.liberar);
          if (c) c.ausenciasSeguidas = 0;
          showToast('Cliente liberado: pode pagar na entrega de novo.');
          desenhar();
        } catch (err) { showToast(err.message, 5000); b.disabled = false; }
      };
    });
    lista.querySelectorAll('[data-anonimizar]').forEach(b => {
      b.onclick = async () => {
        const c = dados.clientes.find(x => x.whatsapp === b.dataset.anonimizar);
        if (!confirm(`Apagar os dados de ${c.nome}?\n\nUse só quando o cliente pedir. O nome, o telefone e os endereços dele somem desta lista e dos pedidos antigos (os valores das vendas continuam nos relatórios). Os carimbos do cartão fidelidade também são apagados. Não tem como desfazer.`)) return;
        b.disabled = true; b.textContent = 'Apagando...';
        try {
          const r = await api({ acao: 'anonimizar', whatsapp: c.whatsapp });
          dados.clientes = dados.clientes.filter(x => x !== c);
          showToast(`Dados apagados (${r.pedidos} pedido(s) anonimizados).`, 5000);
          desenhar();
        } catch (err) { showToast(err.message, 6000); b.disabled = false; b.textContent = '🗑 LGPD'; }
      };
    });
  };
  overlay.querySelector('#cl-busca').oninput = desenhar;
  overlay.querySelectorAll('[data-filtro]').forEach(b => {
    b.onclick = () => {
      filtro = filtro === b.dataset.filtro ? 'todos' : b.dataset.filtro;
      desenhar();
    };
  });
  desenhar();
}

export function abrirConfigFidelidade() {
  const f = AppState.lojaDados.fidelidade || {};
  const reais = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
  const centavos = (t) => Math.round((Number(String(t || '').replace(/\./g, '').replace(',', '.')) || 0) * 100);
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia dp-forma';
  overlay.innerHTML = `
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('🎁', 'Cartão fidelidade', 'Cada pedido vira um carimbo. Cartão cheio = desconto.')}
      <div class="cfg-rolagem">
        ${chaveCfg('ativo', f.ativo, 'Ligar o cartão fidelidade', 'O carimbo fica ligado ao WhatsApp do cliente: sem senha e sem cadastro.')}
        <div class="fd2-cartao" data-cartao></div>
        <p class="cfg-secao">Regras</p>
        <label>Quantos pedidos para ganhar o prêmio?<input name="meta" type="number" min="3" max="30" inputmode="numeric" value="${esc(f.meta || 10)}" /></label>
        <label>Valor do prêmio (desconto em R$)<input name="premio" inputmode="decimal" placeholder="10,00" value="${f.premioCentavos ? reais(f.premioCentavos) : '10,00'}" /></label>
        <label>Pedido mínimo para ganhar carimbo (R$, sem a entrega)<input name="minimo" inputmode="decimal" placeholder="0,00" value="${reais(f.minimoCentavos || 0)}" /></label>
        <p class="cfg-ajuda">Deixe 0,00 para todo pedido valer carimbo.</p>
        <p class="cfg-dica-box" id="fd-previa"></p>
        <p class="cfg-ajuda">Ao completar o cartão, o cliente ganha o desconto no próximo pedido pelo link. Pedidos lançados no balcão com WhatsApp também contam.</p>
      </div>
      ${barraCfg()}
    </form>`;
  document.body.appendChild(overlay);
  const form = overlay.querySelector('form');
  const cfg = ligarCfg(overlay);
  const previa = () => {
    const meta = Math.min(30, Math.max(3, Number(form.meta.value) || 10));
    const premio = formatarCentavos(centavos(form.premio.value));
    const feitos = Math.min(3, meta - 1);
    const cartao = overlay.querySelector('[data-cartao]');
    cartao.classList.toggle('desligado', !form.ativo.checked);
    cartao.innerHTML = `<div class="fd2-topo"><strong>🎁 ${esc(AppState.lojaDados.nome || 'Minha loja')}</strong><span>${form.ativo.checked ? 'Como o cliente vê' : 'Desligado'}</span></div>
      <div class="fd2-selos" style="grid-template-columns:repeat(${meta > 10 ? 10 : 5},1fr)">${Array.from({ length: meta }, (_, n) =>
        `<span class="${n < feitos ? 'cheio' : n === meta - 1 ? 'premio' : ''}">${n < feitos ? '✅' : n === meta - 1 ? '🎁' : ''}</span>`).join('')}</div>
      <div class="fd2-rodape">Exemplo: ${feitos} de ${meta} carimbos. Faltam <strong>${meta - feitos}</strong> pedidos para ganhar <strong>${premio}</strong> de desconto.</div>`;
    overlay.querySelector('#fd-previa').innerHTML = `Como o cliente vê: <strong>"A cada ${meta} pedidos você ganha ${formatarCentavos(centavos(form.premio.value))} de desconto"</strong>${centavos(form.minimo.value) ? ` (pedidos a partir de ${formatarCentavos(centavos(form.minimo.value))})` : ''}.`;
  };
  form.oninput = previa;
  previa();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const dados = {
      ativo: form.ativo.checked,
      meta: Math.min(30, Math.max(3, Number(form.meta.value) || 10)),
      premioCentavos: Math.min(100000, centavos(form.premio.value)),
      minimoCentavos: Math.min(1000000, centavos(form.minimo.value))
    };
    if (dados.ativo && dados.premioCentavos < 100) { showToast('Informe o valor do prêmio (mínimo R$ 1,00).'); return; }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Salvando...';
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId), { fidelidade: dados });
      AppState.lojaDados.fidelidade = dados;
      showToast(dados.ativo ? '🎁 Cartão fidelidade ligado!' : 'Cartão fidelidade desligado.');
      cfg.fechar(true);
    } catch (err) {
      console.error(err);
      showToast('Não foi possível salvar. Tente de novo.');
      btn.disabled = false; btn.textContent = '💾 Salvar';
    }
  };
}
