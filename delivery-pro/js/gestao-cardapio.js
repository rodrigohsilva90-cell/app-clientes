// Gerenciador de cardápio do painel da loja: categorias, produtos, preços, fotos e grupos de opções.
// Edita um rascunho em memória e grava tudo de uma vez no documento único publico/cardapio_completo.
import { db, auth, formatarCentavos, showToast, esc } from './config.js';
import { recursoLoja } from './assinatura.js';
// 🍳 A loja usa a tela da cozinha (ou o salão): mostra "vai para a cozinha" na categoria e no produto
const temCozinha = () => { try { return recursoLoja('kds') || Boolean(AppState.lojaDados.salao && AppState.lojaDados.salao.ativo); } catch (_) { return true; } };
import { AppState } from './router.js';
import { enviarFoto, enviarFotoDeLink, reenquadrarFoto } from './fotos.js';
import { abrirLeitorCamera, validarCodigoBarras, mensagemCodigoBarras, produtosComCodigoBarras, normalizarCodigoBarras } from './codigo-barras.js';
import { diaDaLoja, esgotadoAgora, estoqueAtual, usaGrade, chaveGradeNomes, totalGrade, textoLoja, rotuloPreparo, produtoPausado, faltaNoProduto, reservaFotoProduto, preservarEstoqueServidor, LIMITE_ESTOQUE_BAIXO_PADRAO, seloEstoqueProduto, estoqueBaixoProduto, passaFiltroProduto, ocultosAtivosProduto, exemplosDoRamo, previaAjustePrecos, aplicarAjustePrecos, orientacaoFoto, margemProduto, margemMediaCategoria, precoAbaixoDoCusto, modelosVariacaoDoRamo, grupoDeModeloVariacao, resumoEstoqueGrade, modeloDescricaoDoRamo, sugestaoDescricao, UNIDADES_VENDA, precoPorPesoCentavos, sufixoUnidade, estadoOfertaProgramada, textoContagemOferta, hashCatalogo, mudancasDesdeAbertura, rotuloDesfazer } from './frete.js';
import { MODELO_PLANILHA_CSV, ROTULOS_CAMPO_IMPORTACAO, linhasDeCelulas, lerCsvProdutos, lerXlsxProdutos, lerTextoColadoProdutos, analisarImportacao, aplicarImportacao, linhasDaGradeRapida, previaMassa, aplicarMassa, moverProdutoPara, reordenarPorArrastar, ordenarCategoria, exportarCatalogoCsv } from './importacao.js';
import { doc, getDoc, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const REGRAS = [
  { valor: 'SOMA', nome: 'Soma (cada opção cobra o seu preço)' },
  { valor: 'MAIOR_VALOR', nome: 'Cobra a mais cara (meio a meio)' },
  { valor: 'MEDIA', nome: 'Média dos preços' }
];

const DIAS_OFERTA = [['seg', 'Seg'], ['ter', 'Ter'], ['qua', 'Qua'], ['qui', 'Qui'], ['sex', 'Sex'], ['sab', 'Sáb'], ['dom', 'Dom']];

const ehVarejo = () => AppState.lojaDados && AppState.lojaDados.layoutVitrine === 'varejo';
// Linhas (tamanhos) e colunas (cores) da grade de estoque; ['-'] quando o produto não tem o grupo
function eixosGrade(p) {
  const nomes = (tipo) => { const g = (p.grupos || []).find(x => x.tipo === tipo); return g ? g.opcoes.map(o => String(o.nome || '').trim()).filter(Boolean) : ['-']; };
  return { tamanhos: nomes('tamanho'), cores: nomes('cor') };
}
const chavesGrade = (p) => { const { tamanhos, cores } = eixosGrade(p); return tamanhos.flatMap(t => cores.map(c => chaveGradeNomes(t === '-' ? null : t, c === '-' ? null : c))); };
const novoId = (prefixo) => `${prefixo}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const copia = (obj) => JSON.parse(JSON.stringify(obj));
const urlSegura = (u) => (typeof u === 'string' && /^https:\/\//i.test(u.trim()) ? u.trim() : '');

// "42,50" | "42.5" | "R$ 1.234,00" -> centavos inteiros (ou null se inválido)
function reaisParaCentavos(texto) {
  let s = String(texto ?? '').replace(/R\$|\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
const centavosParaTexto = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');

export async function abrirGestaoCardapio() {
  let rascunho;
  // v314: foto do catálogo como estava ao abrir (conflito de edição) e
  // última sincronização visível na barra
  let baseServidor = { categorias: [], produtos: [] };
  let sincronizadoEm = null;
  try {
    const snap = await getDoc(doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo'));
    const dados = snap.exists() ? snap.data() : {};
    baseServidor = { categorias: copia(dados.categorias || []), produtos: copia(dados.produtos || []) };
    sincronizadoEm = (() => { const a = dados.atualizadoEm; if (!a) return null;
      const d = a.toDate ? a.toDate() : a.seconds ? new Date(a.seconds * 1000) : new Date(a);
      return Number.isNaN(d.getTime()) ? null : d; })();
    rascunho = { categorias: copia(dados.categorias || []), produtos: copia(dados.produtos || []) };
  } catch (err) {
    console.error(err);
    showToast('Erro ao carregar o cardápio.');
    return;
  }
  rascunho.produtos = rascunho.produtos.filter(p => !p.excluido);
  // Fotos extras (varejo): a 1ª foto continua em imagemUrl; as outras ficam em fotosExtras enquanto edita
  rascunho.produtos.forEach(p => { p.fotosExtras = (Array.isArray(p.fotos) ? p.fotos.slice(1) : []).filter(u => urlSegura(u)); });

  // Custo de cada produto: fica guardado à parte (só o dono vê), nunca no cardápio público
  let custos = {};
  let custosMudou = false;
  let custosCarregados = false; // sem ler, nunca manda custos (não apaga os do servidor)
  const idsNaAbertura = new Set(rascunho.produtos.map(p => p.id));
  let custosIniciais = {};
  apiCustos({ acao: 'custos' }).then(d => { custos = d.custos || {}; custosIniciais = copia(custos); custosCarregados = true; renderLista(); if (selecionadoId) renderEditor(); }).catch(() => {});
  // v314: histórico guardado no servidor (quem mudou o quê), lido uma vez
  let historico = [];
  apiCustos({ acao: 'historicoProdutos' }).then(d => { historico = Array.isArray(d.itens) ? d.itens : []; if (selecionadoId) renderEditor(); }).catch(() => {});

  let selecionadoId = null;  // produto aberto no formulário
  let zerarVendidosOferta = false; // v314: dono pediu zerar a contagem da oferta
  // v310: chave Básico/Completo lembrada por aparelho e loja; Básico é o
  // padrão (só nome, preço, foto, categoria, descrição, venda e estoque).
  const guardarLocal = (chave, valor) => { try { localStorage.setItem(chave, valor); } catch (_) {} };
  const lerLocal = (chave) => { try { return localStorage.getItem(chave); } catch (_) { return null; } };
  let modo = lerLocal(`gc-modo-${AppState.lojaId}`) === 'completo' ? 'completo' : 'basico';
  const completo = () => modo === 'completo';
  const limiteGuardado = lerLocal(`gc-estoque-baixo-${AppState.lojaId}`);
  let limiteEstoqueBaixo = limiteGuardado === null || limiteGuardado === ''
    ? LIMITE_ESTOQUE_BAIXO_PADRAO
    : Math.min(999, Math.max(0, Math.round(Number(limiteGuardado) || 0)));
  let filtroLista = 'todos'; // todos | pausados | sem-foto | estoque
  let editandoPrecoId = null; // preço editável direto na lista
  // v313: importar, cadastrar vários, ações em massa e ordem arrastando
  let selecionando = false; // modo selecionar vários produtos
  const selecionados = new Set();
  let desfazerSnapshot = null; // { rotulo, categorias, produtos, custos } de antes da importação/ação em massa
  const exemplos = exemplosDoRamo(AppState.lojaDados);
  const estoqueEditado = new Set(); // produtos cujo estoque foi mexido aqui (os outros mantêm o valor do servidor ao salvar)
  let alterado = false;
  let ultimoExcluido = null; // { produto, indice } para desfazer a exclusão antes de salvar
  // Foto do cardápio como veio do servidor: "alterado" é a diferença para ela,
  // então descartar um rascunho novo volta a ficar sem alteração nenhuma.
  const fotoDoRascunho = () => JSON.stringify({ categorias: rascunho.categorias, produtos: rascunho.produtos },
    (k, v) => ((k === 'grupos' || k === 'fotosExtras') && Array.isArray(v) && !v.length ? undefined : v));
  let fotoInicial = fotoDoRascunho();

  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia';
  overlay.innerHTML = `
    <div class="gc-janela">
      <header class="gc-topo gc2-topo">
        <button class="btn-outline-sm gc-voltar" id="gc-voltar" type="button">← Lista</button>
        <div class="cfg-ic gc2-ic">${ehVarejo() ? '🏷️' : '🍕'}</div>
        <div class="cfg-tit">
          <h3><span class="gc2-tit-lista">Produtos e preços</span><span class="gc2-tit-prod" id="gc-tit-prod"></span></h3>
          <small><span class="gc2-tit-lista" id="gc-contagem"></span><span class="gc2-tit-prod" id="gc-sub-prod"></span></small>
        </div>
        ${recursoLoja('kds') ? '<button class="btn-outline-sm gc2-separador" id="gc-separador" type="button" title="Abrir a tela que separa e prepara os pedidos">🧺 Modo separador</button>' : ''}
        <button class="cfg-x" id="gc-fechar" type="button" aria-label="Voltar">← Voltar</button>
      </header>
      <div class="gc-modo" role="group" aria-label="Modo da tela de produtos">
        <div class="gc-modo-chave">
          <button type="button" data-modo="basico">🌱 Básico</button>
          <button type="button" data-modo="completo">🧰 Completo</button>
        </div>
        <small id="gc-modo-dica"></small>
      </div>
      <div class="gc-corpo">
        <aside class="gc-lista" id="gc-lista">
          <div class="gc-novo-linha">
            <button class="btn-primary gc-novo-produto" type="button" id="gc-novo-produto">+ Novo produto</button>
            <button class="gc2-nova-cat-btn" type="button" id="gc-mostrar-nova-cat">+ Categoria</button>
          </div>
          <div class="gc2-busca">
            <input id="gc-busca" type="search" maxlength="40" placeholder="🔎 Buscar ou bipar o código…" aria-label="Buscar produto por nome, código de barras ou código curto. Bipe com a leitora e aperte Enter para abrir o produto." autocomplete="off" enterkeyhint="go" />
            <button class="gc-camera-btn" type="button" id="gc-busca-camera" title="Ler o código com a câmera e abrir o produto" aria-label="Ler código com a câmera e abrir o produto">📷</button>
          </div>
          <p class="gc-dica gc-busca-dica" id="gc-busca-dica">🔫 Bipe com a leitora nesta busca e aperte <strong>Enter</strong> para abrir o produto — ou toque em 📷 para ler com a câmera.</p>
          <div id="gc-lista-itens"></div>
        </aside>
        <section class="gc-editor" id="gc-editor"></section>
      </div>
      <div class="cfg-barra gc2-barra">
        <button class="btn-outline-sm" id="gc-desfazer" type="button" title="Desfazer o último salvamento do catálogo (a tela diz o que será desfeito e quem salvou)">↩ Desfazer último salvamento</button>
        <button class="btn-outline-sm gc-perigo" id="gc-descartar" type="button" hidden title="Jogar fora as mudanças desta tela e voltar ao cardápio salvo">🗑️ Descartar alterações</button>
        <button class="btn-outline-sm" id="gc-desfazer-exclusao" type="button" hidden>↩ Desfazer exclusão</button>
        <small id="gc-status" class="gc-status"></small><small class="gc-atalhos" title="Ctrl+S salvar · Ctrl+K buscar · Alt+N novo produto · ? ver atalhos">⌨️ Ctrl+S salvar · Ctrl+K buscar · Alt+N novo</small>
        <button class="btn-outline-sm" id="gc-fechar2" type="button">Fechar</button>
        <button class="btn-primary cfg-salvar-quieto" id="gc-salvar" type="button">💾 Salvar</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
  const $ = (sel) => overlay.querySelector(sel);
  const pintarModo = () => {
    overlay.querySelectorAll('[data-modo]').forEach(b => {
      const on = b.dataset.modo === modo;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $('#gc-modo-dica').textContent = completo()
      ? 'Completo: atacado, custo, códigos, tamanhos, opções, oferta e preço em massa.'
      : 'Básico: só o essencial. O que você já preencheu no Completo continua valendo.';
    const dicaBusca = $('#gc-busca-dica'); if (dicaBusca) dicaBusca.hidden = !completo();
  };
  overlay.querySelectorAll('[data-modo]').forEach(b => {
    b.onclick = () => {
      if (modo === b.dataset.modo) return;
      modo = b.dataset.modo;
      guardarLocal(`gc-modo-${AppState.lojaId}`, modo);
      pintarModo();
      renderLista();
      renderEditor();
    };
  });
  pintarModo();
  // 📦 Atalho para o Modo separador (21/12/2026): com mudança sem salvar, pergunta antes de sair
  if ($('#gc-separador')) $('#gc-separador').onclick = async () => {
    if (alterado && !(await resolverAlteracoes('sair para o Modo separador'))) return;
    window.location.href = `/${encodeURIComponent(AppState.slug)}/cozinha`;
  };

  // Popup só com a explicação do que fazer (sem frase de defeito)
  function popupExplicacao(msg) {
    document.querySelectorAll('.gc-popup-explica').forEach(x => x.remove());
    const ov = document.createElement('div');
    ov.className = 'gc-overlay gc-popup-explica';
    ov.innerHTML = `<div class="card gc-form tm-janela" role="dialog" aria-modal="true">
      <p class="tm-explica">${esc(msg)}</p>
      <button class="btn-primary tm-enviar" type="button" data-fechar>Entendi</button>
    </div>`;
    document.body.appendChild(ov);
    const fecharPopup = () => ov.remove();
    ov.querySelector('[data-fechar]').onclick = fecharPopup;
    ov.addEventListener('click', (e) => { if (e.target === ov) fecharPopup(); });
    ov.querySelector('[data-fechar]').focus();
  }
  // Popup de escolha na própria tela (botões grandes). Nada de confirm()/
  // prompt() do navegador: a janelinha nativa some para quem usa luva e para
  // a automação — foi assim que "Excluir produto" parecia não responder.
  function popupEscolha(msg, botoes, focoId = null) {
    return new Promise((resolve) => {
      document.querySelectorAll('.gc-popup-explica').forEach(x => x.remove());
      const ov = document.createElement('div');
      ov.className = 'gc-overlay gc-popup-explica';
      ov.innerHTML = `<div class="card gc-form tm-janela" role="dialog" aria-modal="true">
        <p class="tm-explica">${esc(msg)}</p>
        <div class="gc-escolha-botoes">${botoes.map(b => `<button type="button" class="${b.classe || 'btn-outline-sm'}" data-escolha="${esc(b.id)}">${esc(b.texto)}</button>`).join('')}</div>
      </div>`;
      document.body.appendChild(ov);
      const fim = (id) => { ov.remove(); resolve(id); };
      ov.querySelectorAll('[data-escolha]').forEach(b => { b.onclick = () => fim(b.dataset.escolha); });
      ov.addEventListener('click', (e) => { if (e.target === ov) fim(botoes[botoes.length - 1].id); });
      // v318: foco no botão seguro (nunca no destrutivo: Enter sem querer não descarta)
      const alvoFoco = (focoId && ov.querySelector(`[data-escolha="${focoId}"]`)) || ov.querySelector('[data-escolha]');
      if (alvoFoco) alvoFoco.focus();
    });
  }
  const popupConfirmacao = async (msg, textoConfirmar) =>
    (await popupEscolha(msg, [
      { id: 'confirmar', texto: textoConfirmar, classe: 'btn-primary' },
      { id: 'cancelar', texto: 'Não, voltar' }
    ], 'cancelar')) === 'confirmar';
  function popupTexto(msg, valorInicial) {
    return new Promise((resolve) => {
      document.querySelectorAll('.gc-popup-explica').forEach(x => x.remove());
      const ov = document.createElement('div');
      ov.className = 'gc-overlay gc-popup-explica';
      ov.innerHTML = `<div class="card gc-form tm-janela" role="dialog" aria-modal="true">
        <p class="tm-explica">${esc(msg)}</p>
        <input class="gc-popup-campo" maxlength="40" value="${esc(valorInicial || '')}" />
        <div class="gc-escolha-botoes">
          <button type="button" class="btn-primary" data-ok>Confirmar</button>
          <button type="button" class="btn-outline-sm" data-cancelar>Não, voltar</button>
        </div>
      </div>`;
      document.body.appendChild(ov);
      const campo = ov.querySelector('.gc-popup-campo');
      const fim = (v) => { ov.remove(); resolve(v); };
      ov.querySelector('[data-ok]').onclick = () => fim(campo.value);
      ov.querySelector('[data-cancelar]').onclick = () => fim(null);
      ov.addEventListener('click', (e) => { if (e.target === ov) fim(null); });
      campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fim(campo.value); } });
      campo.focus();
      campo.select();
    });
  }
  // 💲 Ajuste de preço em massa da categoria (só no Completo): prévia de
  // cada preço novo antes de confirmar; cancelar não mexe em nada.
  function popupAjustePrecos(categoria, itens) {
    return new Promise((resolve) => {
      document.querySelectorAll('.gc-popup-explica').forEach(x => x.remove());
      const ov = document.createElement('div');
      ov.className = 'gc-overlay gc-popup-explica';
      ov.innerHTML = `<div class="card gc-form tm-janela gc-ajuste" role="dialog" aria-modal="true">
        <p class="tm-explica">💲 Ajustar os preços de "${esc(categoria.nome)}" de uma vez. Confira a prévia: nada muda até você confirmar, e depois ainda precisa tocar em 💾 Salvar.</p>
        <div class="gc-linha">
          <div><label>Tipo de ajuste</label>
            <select data-ajuste-tipo>
              <option value="percentual">Porcentagem (%)</option>
              <option value="reais">Valor em R$</option>
            </select></div>
          <div><label>Quanto <small>(use - para baixar)</small></label>
            <input data-ajuste-valor inputmode="decimal" placeholder="Ex.: 5 ou -2,50" /></div>
        </div>
        <div class="gc-ajuste-previa" data-ajuste-previa></div>
        <div class="gc-escolha-botoes">
          <button type="button" class="btn-primary" data-ajuste-ok disabled>Aplicar nos preços</button>
          <button type="button" class="btn-outline-sm" data-ajuste-cancelar>Não, voltar</button>
        </div>
      </div>`;
      document.body.appendChild(ov);
      const campoTipo = ov.querySelector('[data-ajuste-tipo]');
      const campoValor = ov.querySelector('[data-ajuste-valor]');
      const previaEl = ov.querySelector('[data-ajuste-previa]');
      const btnOk = ov.querySelector('[data-ajuste-ok]');
      const lerValor = () => {
        const bruto = campoValor.value.trim().replace(/\./g, '').replace(',', '.');
        const n = Number(bruto);
        if (!bruto || !Number.isFinite(n) || n === 0) return null;
        return campoTipo.value === 'percentual' ? n : Math.round(n * 100);
      };
      const pintarPrevia = () => {
        const valor = lerValor();
        const previa = valor === null ? [] : previaAjustePrecos(itens, campoTipo.value, valor);
        btnOk.disabled = !previa.length;
        previaEl.innerHTML = valor === null
          ? '<p class="gc-dica">Digite quanto quer ajustar para ver os preços novos aqui.</p>'
          : previa.length ? `<ul>${previa.map(x => `<li><span>${esc(x.nome)}${x.comTamanhos ? ' <small>(tamanhos)</small>' : ''}${x.temOferta ? ' <small>🔥 oferta ajusta junto</small>' : ''}</span><strong>${formatarCentavos(x.de)} → ${formatarCentavos(x.para)}</strong></li>`).join('')}</ul>`
          : '<p class="gc-dica">Nenhum produto desta categoria tem preço para ajustar.</p>';
      };
      campoTipo.onchange = pintarPrevia;
      campoValor.oninput = pintarPrevia;
      pintarPrevia();
      const fim = (aplicou) => { ov.remove(); resolve(aplicou); };
      ov.querySelector('[data-ajuste-cancelar]').onclick = () => fim(false);
      ov.addEventListener('click', (e) => { if (e.target === ov) fim(false); });
      btnOk.onclick = () => {
        const valor = lerValor();
        if (valor === null) return;
        aplicarAjustePrecos(itens, campoTipo.value, valor);
        fim(true);
      };
      campoValor.focus();
    });
  }
  // v314: rascunho automático neste aparelho — fechou a aba no meio, ao
  // reabrir dá para recuperar ou descartar. Limpa ao salvar/descartar.
  const chaveRascunho = `gc-rascunho-${AppState.lojaId}`;
  let timerRascunho = null;
  const guardarRascunhoLocal = () => {
    clearTimeout(timerRascunho);
    timerRascunho = setTimeout(() => {
      try {
        if (!alterado) { localStorage.removeItem(chaveRascunho); return; }
        localStorage.setItem(chaveRascunho, JSON.stringify({
          em: new Date().toISOString(), categorias: rascunho.categorias, produtos: rascunho.produtos,
          custos, custosMudou, selecionadoId, baseHash: hashCatalogo(baseServidor.categorias, baseServidor.produtos)
        }));
      } catch (_) { /* aparelho sem espaço: o popup de sair continua protegendo */ }
    }, 600);
  };
  const limparRascunhoLocal = () => { clearTimeout(timerRascunho); try { localStorage.removeItem(chaveRascunho); } catch (_) {} };
  const textoSincronizado = () => {
    if (!sincronizadoEm) return '✓ Sincronizado';
    // v318: hora no fuso da loja e com o dia quando não é hoje ("ontem às
    // 21:58" não confunde com o relógio de agora de manhã)
    const fuso = (AppState.lojaDados && AppState.lojaDados.fusoHorario) || 'America/Sao_Paulo';
    try {
      const dia = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
      const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit' }).format(sincronizadoEm);
      const hoje = dia(new Date());
      const ontem = dia(new Date(Date.now() - 86400000));
      const quando = dia(sincronizadoEm) === hoje ? `hoje às ${hora}`
        : dia(sincronizadoEm) === ontem ? `ontem às ${hora}`
        : `${new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit' }).format(sincronizadoEm)} às ${hora}`;
      return `✓ Sincronizado ${quando}`;
    } catch (_) { return '✓ Sincronizado'; }
  };
  const atualizarEstadoAlterado = () => {
    alterado = custosMudou || fotoDoRascunho() !== fotoInicial;
    $('#gc-status').textContent = alterado ? '● Alterações não salvas (rascunho guardado neste aparelho)' : textoSincronizado();
    $('#gc-salvar').classList.toggle('cfg-salvar-quieto', !alterado);
    $('#gc-descartar').hidden = !alterado;
    guardarRascunhoLocal();
    return alterado;
  };
  const marcarAlterado = () => { atualizarEstadoAlterado(); };
  // Busca da lista e o campo "nova categoria" (aparece ao tocar em "+ Categoria", ou sozinho quando não há nenhuma)
  let busca = '';
  let mostrarNovaCat = false;
  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  $('#gc-busca').addEventListener('input', (e) => { busca = semAcento(e.target.value.trim()); renderLista(); });
  // 🔫 Bipar para achar: Enter abre o produto do código (ou o único achado);
  // código repetido antigo mostra a escolha, nunca abre o errado em silêncio
  $('#gc-busca').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const termo = e.target.value.trim();
    if (!termo) return;
    const exatos = produtosPorCodigoExato(termo);
    if (exatos.length === 1) { abrirProdutoDaBusca(exatos[0]); return; }
    if (exatos.length > 1) { await escolherProdutoDuplicado(termo, exatos); return; }
    const achados = rascunho.produtos.filter(x => semAcento(`${x.nome} ${x.codigo || ''} ${x.codigoBarras || ''}`).includes(semAcento(termo)));
    if (achados.length === 1) { abrirProdutoDaBusca(achados[0]); return; }
    showToast(achados.length ? `${achados.length} produtos achados: toque no produto para abrir.` : `Nenhum produto com "${termo}". Confira o código ou cadastre o produto.`, 5000);
    e.target.select();
  });
  $('#gc-busca-camera').onclick = () => {
    abrirLeitorCamera({
      titulo: '📷 Achar produto pelo código',
      instrucao: 'Aponte para o código de barras do produto que você quer abrir.',
      aoLer: async (codigo, controles) => {
        const achados = produtosPorCodigoExato(codigo);
        if (achados.length === 1) { abrirProdutoDaBusca(achados[0]); return true; }
        if (achados.length > 1) {
          const id = await controles.escolher(`⚠️ O código ${normalizarCodigoBarras(codigo)} está em ${achados.length} produtos. Qual você quer abrir? Corrija o código de um deles para o bipar não confundir.`,
            achados.map(x => ({ id: x.id, texto: x.nome || '(sem nome)' })));
          const escolhido = achados.find(x => x.id === id);
          if (escolhido) { abrirProdutoDaBusca(escolhido); return true; }
          return false;
        }
        controles.status(`Código ${normalizarCodigoBarras(codigo)} não está em nenhum produto. Feche e cadastre o produto, bipando o código no cadastro dele.`);
        return false;
      },
      aoFechar: () => { const b = $('#gc-busca'); if (b) b.focus({ preventScroll: true }); }
    });
  };
  $('#gc-mostrar-nova-cat').onclick = () => {
    mostrarNovaCat = !mostrarNovaCat || !$('#gc-nova-cat-nome');
    renderLista();
    const campo = $('#gc-nova-cat-nome');
    if (campo) { campo.focus(); $('#gc-lista').scrollTop = 0; }
  };
  // v318: "+ Novo produto" em destaque no topo; pergunta a categoria só
  // quando há mais de uma (e lembra a do produto aberto)
  const criarProdutoNovo = (categoriaId, subcategoriaId = null) => {
    const novo = { id: novoId('p'), categoriaId, nome: '', descricao: '', precoCentavos: 0, grupos: [], pausado: true, ...(subcategoriaId ? { subcategoriaId } : {}) };
    rascunho.produtos.push(novo);
    selecionadoId = novo.id;
    marcarAlterado(); renderLista(); renderEditor();
    const campo = $('#gc-editor [data-campo="nome"]'); if (campo) campo.focus();
    return novo;
  };
  const novoProdutoGlobal = async () => {
    const cats = rascunho.categorias;
    if (!cats.length) {
      mostrarNovaCat = true; renderLista();
      popupExplicacao('Crie uma categoria primeiro (ex.: ' + exemplos.categoria + '), depois o produto entra dentro dela.');
      const campo = $('#gc-nova-cat-nome'); if (campo) campo.focus();
      return;
    }
    if (cats.length === 1) { criarProdutoNovo(cats[0].id); return; }
    const atual = rascunho.produtos.find(x => x.id === selecionadoId);
    const escolha = await popupEscolha('O produto novo entra em qual categoria?', [
      ...cats.map(c => ({ id: c.id, texto: c.nome, ...(atual && atual.categoriaId === c.id ? { classe: 'btn-primary' } : {}) })),
      { id: '__voltar', texto: 'Não, voltar' }
    ], atual ? atual.categoriaId : cats[0].id);
    if (escolha === '__voltar') return;
    criarProdutoNovo(escolha);
  };
  $('#gc-novo-produto').onclick = novoProdutoGlobal;

  const fecharDeVez = () => { if (!alterado) limparRascunhoLocal(); overlay.remove(); document.body.style.overflow = ''; };
  // Alterações não salvas: a pessoa escolhe salvar, descartar ou continuar.
  // Devolve true quando pode sair da tela.
  async function resolverAlteracoes(paraOnde) {
    if (!atualizarEstadoAlterado()) return true;
    const escolha = await popupEscolha(`Existem alterações nos produtos que ainda não foram salvas. O que você quer fazer antes de ${paraOnde}?`, [
      { id: 'salvar', texto: '💾 Salvar e sair', classe: 'btn-primary' },
      { id: 'descartar', texto: '🗑️ Descartar alterações e sair', classe: 'btn-outline-sm gc-perigo' },
      { id: 'continuar', texto: 'Continuar editando' }
    ], 'continuar');
    if (escolha === 'continuar') return false;
    if (escolha === 'salvar') return salvarCardapio();
    limparRascunhoLocal(); alterado = false;
    return true; // descartar: sai sem gravar; o cardápio salvo continua como estava
  }
  const fechar = async () => { if (await resolverAlteracoes('fechar')) fecharDeVez(); };
  $('#gc-fechar').onclick = fechar;
  $('#gc-fechar2').onclick = fechar;
  $('#gc-descartar').onclick = async () => {
    if (!await popupConfirmacao('Descartar as alterações desta tela? O cardápio volta a ficar como está salvo, e o que você mexeu aqui se perde.', '🗑️ Descartar alterações')) return;
    // v318: volta ao salvo aqui mesmo, mantendo busca e posição na lista
    const rolLista = $('#gc-lista').scrollTop;
    const rolEditor = $('#gc-editor').scrollTop;
    limparRascunhoLocal();
    rascunho = { categorias: copia(baseServidor.categorias), produtos: copia(baseServidor.produtos.filter(x => !x.excluido)) };
    rascunho.produtos.forEach(x => { x.fotosExtras = (Array.isArray(x.fotos) ? x.fotos.slice(1) : []).filter(u => urlSegura(u)); });
    custos = copia(custosIniciais); custosMudou = false;
    estoqueEditado.clear(); selecionados.clear(); selecionando = false;
    editandoPrecoId = null; ultimoExcluido = null; desfazerSnapshot = null;
    $('#gc-desfazer-exclusao').hidden = true;
    if (!rascunho.produtos.some(x => x.id === selecionadoId)) selecionadoId = null;
    fotoInicial = fotoDoRascunho();
    atualizarEstadoAlterado();
    renderLista(); renderEditor();
    $('#gc-lista').scrollTop = rolLista;
    $('#gc-editor').scrollTop = rolEditor;
    showToast('Alterações descartadas: a lista voltou ao cardápio salvo.');
  };
  $('#gc-desfazer-exclusao').onclick = () => {
    if (!ultimoExcluido) return;
    rascunho.produtos.splice(Math.min(ultimoExcluido.indice, rascunho.produtos.length), 0, ultimoExcluido.produto);
    selecionadoId = ultimoExcluido.produto.id;
    ultimoExcluido = null;
    $('#gc-desfazer-exclusao').hidden = true;
    marcarAlterado();
    renderLista();
    renderEditor();
    showToast('Produto de volta na lista. Toque em 💾 Salvar para confirmar.');
  };
  $('#gc-lista').addEventListener('change', (e) => {
    if (e.target.id !== 'gc-limite-estoque') return;
    limiteEstoqueBaixo = Math.min(999, Math.max(0, Math.round(Number(e.target.value) || 0)));
    guardarLocal(`gc-estoque-baixo-${AppState.lojaId}`, String(limiteEstoqueBaixo));
    renderLista();
    showToast(`🛟 Estoque de segurança padrão: avisar com até ${limiteEstoqueBaixo} un. nos produtos sem limite próprio.`);
  });
  $('#gc-lista').addEventListener('keydown', (e) => {
    if (e.target.dataset && e.target.dataset.precoLista) {
      if (e.key === 'Enter') { e.preventDefault(); const b = $('#gc-lista [data-acao="preco-confirmar"]'); if (b) b.click(); }
      if (e.key === 'Escape') { e.preventDefault(); editandoPrecoId = null; renderLista(); }
      return;
    }
    if (e.key === 'Enter' && e.target.id === 'gc-nova-cat-nome') { e.preventDefault(); $('#gc-lista [data-acao="nova-categoria"]').click(); }
  });
  $('#gc-voltar').onclick = () => { selecionadoId = null; renderLista(); renderEditor(); };
  const secoesAbertas = new Map(); // seção do formulário aberta/fechada (por produto)
  $('#gc-editor').addEventListener('toggle', (e) => {
    const d = e.target;
    if (d.tagName === 'DETAILS' && d.dataset.secao && selecionadoId) secoesAbertas.set(`${selecionadoId}:${d.dataset.secao}`, d.open);
  }, true);
  const aberta = (secao, padrao) => ((secoesAbertas.get(`${selecionadoId}:${secao}`) ?? padrao) ? 'open' : '');
  // Preço que aparece na lista: o normal, ou "a partir de" quando depende das opções
  const precoNaLista = (p) => {
    const base = Number(p.precoCentavos) || 0;
    const obrig = (p.grupos || []).filter(g => Number(g.minimo) > 0 && (g.opcoes || []).length);
    const extra = obrig.reduce((a, g) => { const ok = g.opcoes.filter(o => !o.pausada); return a + Math.min(...(ok.length ? ok : g.opcoes).map(o => Number(o.precoCentavos) || 0)); }, 0);
    if (!base && !extra) return (p.grupos || []).length ? 'preço nas opções' : '<em>sem preço</em>';
    return `${obrig.length ? 'a partir de ' : ''}${formatarCentavos(base + extra)}`;
  };

  // ---------- Código de barras (v311) ----------
  const produtosPorCodigoExato = (termo) => {
    const alvo = normalizarCodigoBarras(termo);
    if (!alvo) return [];
    const porBarras = produtosComCodigoBarras(rascunho.produtos, alvo);
    if (porBarras.length) return porBarras;
    const semZeros = alvo.replace(/^0+/, '');
    return rascunho.produtos.filter(x => !x.excluido && x.codigo
      && (normalizarCodigoBarras(x.codigo) === alvo
        || (semZeros && normalizarCodigoBarras(x.codigo).replace(/^0+/, '') === semZeros)));
  };
  function abrirProdutoDaBusca(prod) {
    selecionadoId = prod.id;
    busca = '';
    const campo = $('#gc-busca');
    if (campo) campo.value = '';
    renderLista();
    renderEditor();
    setTimeout(() => { $('#gc-editor').scrollTop = 0; }, 0);
    showToast(`✔ "${prod.nome || 'Produto'}" aberto.`);
  }
  async function escolherProdutoDuplicado(codigo, achados) {
    const escolha = await popupEscolha(
      `⚠️ O código ${normalizarCodigoBarras(codigo)} está em ${achados.length} produtos (${achados.map(x => `"${x.nome || '(sem nome)'}"`).join(', ')}). Qual você quer abrir? Corrija o código de um deles para o bipar não confundir.`,
      [...achados.map(x => ({ id: x.id, texto: `Abrir "${x.nome || '(sem nome)'}"` })), { id: 'voltar', texto: 'Não, voltar' }]);
    const escolhido = achados.find(x => x.id === escolha);
    if (escolhido) abrirProdutoDaBusca(escolhido);
  }
  // Linha de estado embaixo do campo: válido, duplicado nomeado ou fora do
  // padrão esperando a confirmação de código interno
  function estadoCodigoBarras(p) {
    const v = validarCodigoBarras(p.codigoBarras);
    if (v.estado === 'vazio') return '';
    const duplicados = produtosComCodigoBarras(rascunho.produtos, v.codigo, p.id);
    if (duplicados.length) {
      return `<p class="gc-codigo-estado erro" role="alert">⚠️ Este código já está em "${esc(duplicados[0].nome || '(sem nome)')}". Dois produtos com o mesmo código quebram o bipar no caixa: apague ou corrija o código de um deles.</p>`;
    }
    if (v.estado === 'valido') return `<p class="gc-codigo-estado ok">✔ ${esc(v.tipo)} válido — o caixa lê este código.</p>`;
    if (p.codigoBarrasInterno) return '<p class="gc-codigo-estado ok">✔ Código interno da loja (confirmado por você) — o caixa lê este código.</p>';
    return `<p class="gc-codigo-estado erro" role="alert">⚠️ ${esc(mensagemCodigoBarras(v))}</p>
      <button type="button" class="btn-outline-sm gc-codigo-confirmar" data-acao="confirmar-codigo-interno">Usar como código interno</button>`;
  }
  // Confere o código que acabou de ser digitado/bipado/lido: duplicado avisa
  // nomeando o outro produto; fora do padrão só entra com confirmação.
  // Devolve true quando o código pode ficar no produto.
  let conferindoCodigo = false;
  async function conferirCodigoProduto(p, codigo, { daCamera = false } = {}) {
    const v = validarCodigoBarras(codigo);
    if (v.estado === 'vazio') { delete p.codigoBarrasInterno; return true; }
    const duplicados = produtosComCodigoBarras(rascunho.produtos, v.codigo, p.id);
    if (duplicados.length) {
      const outro = duplicados[0];
      const escolha = await popupEscolha(
        `⚠️ O código ${v.codigo} já está no produto "${outro.nome || '(sem nome)'}". Dois produtos com o mesmo código quebram o bipar no caixa. Apague ou corrija o código de um deles.`,
        [{ id: 'abrir', texto: `Abrir "${outro.nome || '(sem nome)'}"` }, { id: 'corrigir', texto: 'Corrigir o código aqui', classe: 'btn-primary' }]);
      if (escolha === 'abrir') { abrirProdutoDaBusca(outro); return false; }
      if (!daCamera) focarCampoCodigo();
      return false;
    }
    if (v.estado === 'valido') { delete p.codigoBarrasInterno; return true; }
    if (p.codigoBarrasInterno && normalizarCodigoBarras(p.codigoBarras) === v.codigo) return true;
    const escolha = await popupEscolha(mensagemCodigoBarras(v), [
      { id: 'interno', texto: 'Usar como código interno', classe: 'btn-primary' },
      { id: 'corrigir', texto: daCamera ? 'Ler de novo' : 'Corrigir o código' }
    ]);
    if (escolha === 'interno') { p.codigoBarrasInterno = true; marcarAlterado(); return true; }
    if (!daCamera) focarCampoCodigo();
    return false;
  }
  function focarCampoCodigo() {
    const campo = $('#gc-editor [data-campo="codigoBarras"]');
    if (!campo) return;
    campo.classList.add('gc-erro-campo');
    campo.focus({ preventScroll: false });
    campo.select();
    campo.addEventListener('input', () => campo.classList.remove('gc-erro-campo'), { once: true });
  }

  // ---------- v313: importar, vários rápido, massa, ordem, exportar ----------
  const guardarSnapshot = (rotulo) => {
    desfazerSnapshot = { rotulo, categorias: copia(rascunho.categorias), produtos: copia(rascunho.produtos), custos: { ...custos } };
  };
  async function desfazerSnapshotAgora() {
    if (!desfazerSnapshot) return;
    const snap = desfazerSnapshot;
    const escolha = await popupEscolha(`Desfazer ${snap.rotulo}? A lista volta a ficar como estava antes. Se você já salvou, toque em 💾 Salvar depois para valer para os clientes.`, [
      { id: 'desfazer', texto: '↩ Desfazer agora', classe: 'btn-primary' },
      { id: 'voltar', texto: 'Não, voltar' }
    ]);
    if (escolha !== 'desfazer') return;
    rascunho.categorias = copia(snap.categorias);
    rascunho.produtos = copia(snap.produtos);
    custos = { ...snap.custos };
    custosMudou = true;
    rascunho.produtos.forEach(p => { p.fotosExtras = (Array.isArray(p.fotos) ? p.fotos.slice(1) : []).filter(u => urlSegura(u)); estoqueEditado.add(p.id); });
    selecionados.clear();
    selecionadoId = null;
    desfazerSnapshot = null;
    marcarAlterado();
    renderLista();
    renderEditor();
    showToast('↩ Desfeito na lista. Toque em 💾 Salvar para valer para os clientes.', 6000);
  }
  const baixarArquivo = (nome, conteudo, tipo = 'text/csv;charset=utf-8') => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + conteudo], { type: tipo }));
    a.download = nome;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  // Janela grande reutilizável (importar / vários rápido)
  function janelaGrande(titulo, html) {
    document.querySelectorAll('.gc-janela-grande').forEach(x => x.remove());
    const ov = document.createElement('div');
    ov.className = 'gc-overlay gc-janela-grande';
    ov.innerHTML = `<div class="card gc-form gc-janela-caixa" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
      <div class="gc-janela-topo"><h3>${esc(titulo)}</h3><button type="button" class="cfg-x" data-fechar-janela aria-label="Fechar">✕</button></div>
      <div class="gc-janela-corpo">${html}</div>
    </div>`;
    document.body.appendChild(ov);
    const fecharJanela = () => ov.remove();
    ov.querySelector('[data-fechar-janela]').onclick = fecharJanela;
    ov.addEventListener('click', (e) => { if (e.target === ov) fecharJanela(); });
    return { ov, fecharJanela, $: (s) => ov.querySelector(s), $$: (s) => [...ov.querySelectorAll(s)] };
  }

  // 📥 Importar: planilha CSV/Excel ou lista colada, sempre com prévia,
  // erros linha a linha e escolha do que fazer com duplicado.
  function abrirImportar() {
    let linhasLidas = null, avisoLeitura = '', leituraLida = null, fonteLida = null;
    let abasLidas = null, abaEscolhida = '', bufferXlsx = null;
    const { ov, fecharJanela, $, $$ } = janelaGrande('📥 Importar produtos', `
      <p class="gc-dica">Traga os produtos de uma planilha ou de uma lista colada. <strong>Pode ser a sua planilha do seu jeito, sem modelo</strong>: eu acho os títulos das colunas (nome, preço, estoque…) mesmo com título da loja antes deles, e mostro o que entendi para você corrigir. <strong>Nada entra sem você conferir a prévia</strong> e confirmar. Depois de importar, ainda precisa tocar em 💾 Salvar — e dá para desfazer a importação inteira.</p>
      <div class="gc-imp-fontes">
        <label class="btn-outline-sm">📄 Planilha CSV ou Excel (.xlsx)<input type="file" data-imp-arquivo accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden /></label>
        <button type="button" class="btn-outline-sm" data-imp-modelo>⬇️ Baixar modelo de planilha</button>
      </div>
      <label>Ou cole a lista aqui <small>(um produto por linha: nome e preço)</small></label>
      <textarea data-imp-texto rows="5" placeholder="Rações:&#10;Ração para cães 15kg - R$ 189,90&#10;Bolinha de borracha 19,90"></textarea>
      <button type="button" class="btn-outline-sm" data-imp-ler-texto>🔎 Ler a lista colada</button>
      <div class="gc-linha gc-imp-opcoes">
        <div><label>Categoria dos importados</label>
          <select data-imp-categoria>
            <option value="">Usar a categoria da planilha/lista (cria a que não existir)</option>
            ${rascunho.categorias.map(c => `<option value="${esc(c.id)}">Todos em ${esc(c.nome)}</option>`).join('')}
          </select></div>
        <div><label>Produto repetido (mesmo código ou nome)</label>
          <select data-imp-duplicado>
            <option value="pular">Pular o repetido (não mexe no que já tem)</option>
            <option value="atualizar">Atualizar preço e estoque do que já tem</option>
            <option value="criar">Criar outro produto mesmo assim</option>
          </select></div>
      </div>
      <label class="gc-check"><input type="checkbox" data-imp-pausados checked /> Importar pausados (você confere e põe à venda depois)</label>
      <label class="gc-check"><input type="checkbox" data-imp-internos /> Aceitar código fora do padrão como código interno da loja</label>
      <div data-imp-previa><p class="gc-dica">Escolha a planilha ou cole a lista para ver a prévia aqui.</p></div>
      <div class="gc-escolha-botoes">
        <button type="button" class="btn-primary" data-imp-confirmar disabled>Importar para a lista</button>
        <button type="button" class="btn-outline-sm" data-imp-cancelar>Não, voltar</button>
      </div>`);
    const opcoes = () => ({
      acaoDuplicado: $('[data-imp-duplicado]').value,
      nascemPausados: $('[data-imp-pausados]').checked,
      categoriaDestinoId: $('[data-imp-categoria]').value || null,
      aceitarInternos: $('[data-imp-internos]').checked,
      hoje: diaDaLoja(AppState.lojaDados)
    });
    const pintarPrevia = () => {
      const caixa = $('[data-imp-previa]');
      const btn = $('[data-imp-confirmar]');
      if (!linhasLidas) { btn.disabled = true; return; }
      const analisadas = analisarImportacao(linhasLidas, rascunho.produtos);
      const ops = opcoes();
      const simulacao = aplicarImportacao(rascunho, analisadas, ops);
      const r = simulacao.resumo;
      const destinoNome = ops.categoriaDestinoId
        ? (rascunho.categorias.find(c => c.id === ops.categoriaDestinoId) || {}).nome : null;
      // v319: o que entendi de cada coluna, com troca manual; e a aba do Excel
      const htmlAbas = abasLidas && abasLidas.length > 1 ? `
        <div class="gc-imp-aba"><label>Aba da planilha</label>
          <select data-imp-aba>${abasLidas.map(a => `<option value="${esc(a.nome)}"${a.nome === abaEscolhida ? ' selected' : ''}>${esc(a.nome)} (${a.produtos} produto(s))</option>`).join('')}</select></div>` : '';
      const htmlColunas = leituraLida && leituraLida.colunas.length ? `
        <details class="gc-imp-colunas" open>
          <summary>🧭 O que entendi das colunas (títulos na linha ${leituraLida.cabecalhoLinha}) — toque para corrigir</summary>
          <div class="gc-imp-colunas-grade">
          ${leituraLida.colunas.map(c => `
            <label><span>${esc(c.titulo)}</span>
              <select data-imp-coluna="${c.coluna}" aria-label="Coluna ${esc(c.titulo)} é o quê?">
                <option value="">Não usar</option>
                ${Object.entries(ROTULOS_CAMPO_IMPORTACAO).map(([campo, rotulo]) => `<option value="${campo}"${c.campo === campo ? ' selected' : ''}>${esc(rotulo)}</option>`).join('')}
              </select></label>`).join('')}
          </div>
          <p class="gc-dica">Se eu entendi alguma coluna errado, troque aqui que a prévia refaz na hora. Coluna em "Não usar" fica de fora da importação.</p>
        </details>` : '';
      caixa.innerHTML = `
        ${avisoLeitura ? `<p class="gc-imp-aviso">⚠️ ${esc(avisoLeitura)}</p>` : ''}
        ${htmlAbas}${htmlColunas}
        <p class="gc-imp-resumo"><strong>${analisadas.length} linha(s) lidas:</strong>
          ${r.criados} novo(s)${ops.nascemPausados ? ' pausado(s)' : ' à venda'} ·
          ${r.atualizados} atualizado(s) · ${r.pulados} repetido(s) pulado(s) ·
          ${r.erros} com erro (ficam de fora)
          ${r.categoriasCriadas.length ? `· categoria(s) nova(s): ${esc(r.categoriasCriadas.join(', '))}` : ''}
          ${destinoNome ? `· todos em "${esc(destinoNome)}"` : ''}
          ${r.semCodigo ? `· ${r.semCodigo} cópia(s) sem código de barras (código repetido)` : ''}</p>
        <div class="gc-imp-tabela-caixa"><table class="gc-imp-tabela">
          <tr><th>Linha</th><th>Produto</th><th>Categoria</th><th>Preço</th><th>Custo</th><th>Código</th><th>Estoque</th><th>Situação</th></tr>
          ${analisadas.slice(0, 200).map(l => {
            const situacao = l.erros.length ? `❌ ${esc(l.erros.join('; '))}`
              : l.codigoInterno && !ops.aceitarInternos ? '⚠️ código interno — marque a caixa acima para aceitar'
              : l.duplicado ? (ops.acaoDuplicado === 'pular'
                  ? `⏭️ repetido (${l.duplicado.tipo === 'codigo' ? 'mesmo código' : 'mesmo nome'} de "${esc(l.duplicado.nome)}") — pula`
                  : ops.acaoDuplicado === 'atualizar' && l.duplicado.produtoId
                    ? `🔁 repetido — atualiza "${esc(l.duplicado.nome)}"`
                    : '➕ repetido — cria outro')
              : '✔ novo';
            return `<tr class="${l.erros.length ? 'erro' : l.duplicado ? 'duplicado' : ''}">
              <td>${l.numero}</td><td>${esc(l.nome || '(sem nome)')}</td><td>${esc(destinoNome || l.categoria || 'Importados')}</td>
              <td>${l.precoCentavos ? formatarCentavos(l.precoCentavos) : '—'}</td>
              <td>${l.custoCentavos ? formatarCentavos(l.custoCentavos) : '—'}</td>
              <td>${esc(l.codigoBarras || l.codigo || '—')}</td><td>${l.estoque === null ? '—' : l.estoque}</td>
              <td>${situacao}${l.avisos.length ? `<br /><small>${esc(l.avisos.join('; '))}</small>` : ''}</td></tr>`;
          }).join('')}
        </table></div>
        ${analisadas.length > 200 ? '<p class="gc-dica">Mostrando as primeiras 200 linhas na prévia; a importação vale para todas.</p>' : ''}`;
      btn.disabled = !(r.criados + r.atualizados > 0);
      btn.textContent = `Importar ${r.criados + r.atualizados} produto(s) para a lista`;
      // Troca manual de coluna: relê a mesma planilha com o mapa do dono
      caixa.querySelectorAll('[data-imp-coluna]').forEach(sel => {
        sel.onchange = () => {
          const mapaManual = {};
          caixa.querySelectorAll('[data-imp-coluna]').forEach(s => { mapaManual[s.dataset.impColuna] = s.value; });
          const resultado = linhasDeCelulas(fonteLida.matriz, { mapaManual, cabecalhoLinha: fonteLida.cabecalhoLinha });
          if (resultado.erro) { popupExplicacao(resultado.erro); pintarPrevia(); return; }
          linhasLidas = resultado.linhas;
          avisoLeitura = resultado.aviso || '';
          leituraLida = resultado.leitura;
          fonteLida = resultado.fonte;
          pintarPrevia();
        };
      });
      const selAba = caixa.querySelector('[data-imp-aba]');
      if (selAba) selAba.onchange = async () => {
        try { receber(await lerXlsxProdutos(bufferXlsx, { aba: selAba.value })); }
        catch (err) { popupExplicacao(err.message || 'Não consegui ler esta aba. Escolha outra aba da planilha.'); pintarPrevia(); }
      };
      return analisadas;
    };
    const receber = (resultado) => {
      if (resultado.erro) { popupExplicacao(resultado.erro); if (linhasLidas) pintarPrevia(); return; }
      linhasLidas = resultado.linhas;
      avisoLeitura = resultado.aviso || '';
      leituraLida = resultado.leitura || null;
      fonteLida = resultado.fonte || null;
      abasLidas = resultado.abas || null;
      abaEscolhida = resultado.abaEscolhida || '';
      pintarPrevia();
    };
    $('[data-imp-arquivo]').onchange = async (e) => {
      const arquivo = e.target.files && e.target.files[0];
      if (!arquivo) return;
      try {
        if (/\.xlsx$/i.test(arquivo.name)) {
          bufferXlsx = await arquivo.arrayBuffer();
          receber(await lerXlsxProdutos(bufferXlsx));
        } else { bufferXlsx = null; receber(lerCsvProdutos(await arquivo.text())); }
      } catch (err) { popupExplicacao(err.message || 'Não consegui ler este arquivo. Salve a planilha como CSV e tente de novo.'); }
      e.target.value = '';
    };
    $('[data-imp-ler-texto]').onclick = () => { bufferXlsx = null; receber(lerTextoColadoProdutos($('[data-imp-texto]').value)); };
    $('[data-imp-modelo]').onclick = () => baixarArquivo('modelo-produtos.csv', MODELO_PLANILHA_CSV);
    $$('[data-imp-categoria], [data-imp-duplicado], [data-imp-pausados], [data-imp-internos]')
      .forEach(el => { el.onchange = pintarPrevia; });
    $('[data-imp-cancelar]').onclick = fecharJanela;
    $('[data-imp-confirmar]').onclick = () => {
      const analisadas = analisarImportacao(linhasLidas || [], rascunho.produtos);
      guardarSnapshot('a importação');
      const resultado = aplicarImportacao(rascunho, analisadas, opcoes());
      rascunho.categorias = resultado.categorias;
      rascunho.produtos = resultado.produtos;
      resultado.idsEstoqueEditado.forEach(id => estoqueEditado.add(id));
      Object.assign(custos, resultado.custos);
      if (Object.keys(resultado.custos).length) custosMudou = true;
      rascunho.produtos.forEach(p => { if (!p.fotosExtras) p.fotosExtras = []; });
      fecharJanela();
      marcarAlterado();
      renderLista();
      renderEditor();
      const r = resultado.resumo;
      showToast(`📥 ${r.criados} produto(s) importado(s)${r.atualizados ? ` e ${r.atualizados} atualizado(s)` : ''}. Confira e toque em 💾 Salvar. Para voltar atrás: ↩ Desfazer importação.`, 8000);
    };
  }

  // ⚡ Cadastrar vários rápido: grade nome + preço + código, bipando em sequência
  function abrirGradeRapida() {
    const { ov, fecharJanela, $, $$ } = janelaGrande('⚡ Cadastrar vários rápido', `
      <p class="gc-dica">Um produto por linha: nome, preço e código de barras. Bipe com a leitora no campo do código (Enter pula para a próxima linha) ou toque em 📷 para ler vários seguidos com a câmera. Erro aparece na linha, nomeado.</p>
      <div class="gc-linha">
        <div><label>Categoria</label>
          <select data-grade-categoria>
            ${rascunho.categorias.map(c => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join('')}
            <option value="__nova">+ Nova categoria…</option>
          </select></div>
        <div data-grade-nova-cat hidden><label>Nome da nova categoria</label>
          <input data-grade-nova-nome maxlength="40" placeholder="${esc(exemplos.categoria)}" /></div>
      </div>
      <label class="gc-check"><input type="checkbox" data-grade-pausados checked /> Cadastrar pausados (confere depois)</label>
      <div class="gc-grade-rapida" data-grade-linhas></div>
      <div class="gc-imp-fontes">
        <button type="button" class="btn-outline-sm" data-grade-mais>+ Linha</button>
        <button type="button" class="btn-outline-sm" data-grade-camera>📷 Bipar vários com a câmera</button>
      </div>
      <div data-grade-erros></div>
      <div class="gc-escolha-botoes">
        <button type="button" class="btn-primary" data-grade-salvar>Adicionar todos à lista</button>
        <button type="button" class="btn-outline-sm" data-grade-cancelar>Não, voltar</button>
      </div>`);
    const caixaLinhas = $('[data-grade-linhas]');
    const novaLinha = (focoNome = false) => {
      const div = document.createElement('div');
      div.className = 'gc-grade-linha';
      div.innerHTML = `
        <input data-g-nome maxlength="80" placeholder="${esc(exemplos.nome)}" aria-label="Nome do produto" />
        <input data-g-preco inputmode="decimal" placeholder="0,00" aria-label="Preço" />
        <span class="gc-codigo-linha"><input data-g-codigo inputmode="numeric" maxlength="20" placeholder="código (bipe aqui)" aria-label="Código de barras" />
        <button type="button" class="gc-camera-btn" data-g-camera title="Ler com a câmera" aria-label="Ler código com a câmera">📷</button></span>
        <button type="button" class="btn-outline-sm" data-g-remover aria-label="Remover linha">✕</button>
        <small class="gc-grade-erro" data-g-erro></small>`;
      caixaLinhas.appendChild(div);
      div.querySelector('[data-g-remover]').onclick = () => div.remove();
      div.querySelector('[data-g-camera]').onclick = () => {
        abrirLeitorCamera({
          titulo: '📷 Ler código de barras',
          instrucao: 'Aponte para o código da embalagem.',
          aoLer: (codigo) => {
            div.querySelector('[data-g-codigo]').value = normalizarCodigoBarras(codigo);
            const nome = div.querySelector('[data-g-nome]');
            if (!nome.value.trim()) nome.focus(); else div.querySelector('[data-g-preco]').focus();
            return true;
          }
        });
      };
      div.querySelector('[data-g-codigo]').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const linhas = $$('.gc-grade-linha');
        const i = linhas.indexOf(div);
        if (i === linhas.length - 1) novaLinha(true);
        else linhas[i + 1].querySelector('[data-g-nome]').focus();
      });
      if (focoNome) div.querySelector('[data-g-nome]').focus();
      return div;
    };
    for (let i = 0; i < 5; i++) novaLinha();
    $('[data-grade-mais]').onclick = () => novaLinha(true);
    $('[data-grade-categoria]').onchange = (e) => {
      $('[data-grade-nova-cat]').hidden = e.target.value !== '__nova';
      if (e.target.value === '__nova') $('[data-grade-nova-nome]').focus();
    };
    $('[data-grade-camera]').onclick = () => {
      abrirLeitorCamera({
        titulo: '📷 Bipar vários produtos',
        instrucao: 'Aponte para cada embalagem, uma de cada vez. Cada código vira uma linha nova; depois você escreve nome e preço.',
        continuo: true,
        aoLer: (codigo, controles) => {
          const cod = normalizarCodigoBarras(codigo);
          const jaTem = $$('[data-g-codigo]').some(c => normalizarCodigoBarras(c.value) === cod)
            || rascunho.produtos.some(p => normalizarCodigoBarras(p.codigoBarras) === cod);
          if (jaTem) { controles.status(`⚠️ O código ${cod} já está na lista ou num produto da loja. Pulei este.`); return false; }
          const vazia = $$('.gc-grade-linha').find(d => !d.querySelector('[data-g-codigo]').value.trim()
            && !d.querySelector('[data-g-nome]').value.trim());
          const linha = vazia || novaLinha();
          linha.querySelector('[data-g-codigo]').value = cod;
          controles.status(`✔ ${cod} entrou na grade. Aponte para o próximo ou toque em Pronto.`);
          return true;
        }
      });
    };
    $('[data-grade-cancelar]').onclick = fecharJanela;
    $('[data-grade-salvar]').onclick = () => {
      const sel = $('[data-grade-categoria]');
      let categoriaId = sel.value, categoriaNome = '';
      if (sel.value === '__nova') {
        categoriaNome = $('[data-grade-nova-nome]').value.trim().slice(0, 40);
        if (!categoriaNome) { popupExplicacao('Escreva o nome da nova categoria, ou escolha uma que já existe.'); return; }
        categoriaId = null;
      } else {
        categoriaNome = (rascunho.categorias.find(c => c.id === categoriaId) || {}).nome || '';
      }
      const grade = $$('.gc-grade-linha').map(d => ({
        nome: d.querySelector('[data-g-nome]').value,
        preco: d.querySelector('[data-g-preco]').value,
        codigoBarras: d.querySelector('[data-g-codigo]').value,
        el: d
      }));
      const linhas = analisarImportacao(linhasDaGradeRapida(grade, categoriaNome), rascunho.produtos);
      // Erro por linha, pintado na própria linha; duplicado também barra aqui
      let temErro = false;
      const preenchidas = grade.filter(g => g.nome.trim() || g.preco.trim() || g.codigoBarras.trim());
      preenchidas.forEach((g, i) => {
        const l = linhas[i];
        const problemas = [...(l ? l.erros : []),
          ...(l && l.duplicado ? [`repetido: ${l.duplicado.tipo === 'codigo' ? 'mesmo código' : 'mesmo nome'} de "${l.duplicado.nome}"`] : []),
          ...(l && l.codigoInterno ? ['código fora do padrão: confira ou apague o código'] : [])];
        const erroEl = g.el.querySelector('[data-g-erro]');
        erroEl.textContent = problemas.length ? `❌ ${problemas.join('; ')}` : '';
        g.el.classList.toggle('com-erro', problemas.length > 0);
        if (problemas.length) temErro = true;
      });
      if (!linhas.length) { popupExplicacao('Escreva pelo menos um produto: nome e preço.'); return; }
      if (temErro) { popupExplicacao('Tem linha com problema na grade (marcada em vermelho). Corrija ou apague a linha para adicionar todos de uma vez.'); return; }
      guardarSnapshot('o cadastro rápido');
      const resultado = aplicarImportacao(rascunho, linhas, {
        acaoDuplicado: 'pular',
        nascemPausados: $('[data-grade-pausados]').checked,
        categoriaDestinoId: categoriaId,
        aceitarInternos: false,
        hoje: diaDaLoja(AppState.lojaDados)
      });
      rascunho.categorias = resultado.categorias;
      rascunho.produtos = resultado.produtos;
      rascunho.produtos.forEach(p => { if (!p.fotosExtras) p.fotosExtras = []; });
      fecharJanela();
      marcarAlterado();
      renderLista();
      renderEditor();
      showToast(`⚡ ${resultado.resumo.criados} produto(s) adicionado(s) à lista. Confira e toque em 💾 Salvar.`, 7000);
    };
  }

  // ☑️ Ação em massa com prévia do que muda e desfazer
  async function acaoEmMassa(acao) {
    const ids = [...selecionados];
    if (!ids.length) { popupExplicacao('Selecione pelo menos um produto na lista (toque na caixinha dele) para usar a ação em massa.'); return; }
    let params = { hoje: diaDaLoja(AppState.lojaDados) };
    let titulo = '';
    if (acao === 'pausar') titulo = '⏸ Pausar os selecionados';
    else if (acao === 'reativar') titulo = '▶ Voltar os selecionados à venda';
    else if (acao === 'excluir') titulo = '🗑️ Excluir os selecionados';
    else if (acao === 'tirar-oferta') titulo = '🔥 Tirar a oferta dos selecionados';
    else if (acao === 'mover') {
      const escolha = await popupEscolha('Mover os produtos selecionados para qual categoria?', [
        ...rascunho.categorias.map(c => ({ id: c.id, texto: c.nome })),
        { id: '__voltar', texto: 'Não, voltar' }
      ]);
      if (escolha === '__voltar') return;
      params.categoriaId = escolha;
      params.categoriaNome = (rascunho.categorias.find(c => c.id === escolha) || {}).nome || '';
      titulo = `↪ Mover para "${params.categoriaNome}"`;
    } else if (acao === 'oferta') {
      const texto = await popupTexto('Desconto da oferta em % (ex.: 10 = 10% mais barato, todos os dias). Para preço fixo ou dias certos, ajuste no produto.', '10');
      if (texto === null) return;
      const pct = Number(String(texto).replace(',', '.'));
      if (!Number.isFinite(pct) || pct <= 0 || pct >= 100) { popupExplicacao('Escreva o desconto em porcentagem, entre 1 e 99. Ex.: 10 para 10% mais barato.'); return; }
      params.descontoPercentual = pct;
      titulo = `🔥 Oferta de ${pct}% nos selecionados`;
    } else if (acao === 'estoque') {
      const modo = await popupEscolha('Ajustar o estoque dos selecionados como?', [
        { id: 'somar', texto: 'Somar unidades (chegou mercadoria)', classe: 'btn-primary' },
        { id: 'definir', texto: 'Definir a quantidade exata' },
        { id: 'voltar', texto: 'Não, voltar' }
      ]);
      if (modo === 'voltar') return;
      const texto = await popupTexto(modo === 'somar' ? 'Quantas unidades somar em cada um? (use - para tirar)' : 'Quantidade exata de cada um:', '');
      if (texto === null) return;
      const valor = Math.round(Number(String(texto).replace(',', '.')));
      if (!Number.isFinite(valor) || (modo === 'definir' && valor < 0) || valor === 0) {
        popupExplicacao('Escreva a quantidade em unidades inteiras. Para somar, pode usar número negativo para tirar.'); return;
      }
      params = { ...params, modo, valor };
      titulo = modo === 'somar' ? `📦 Somar ${valor} un. no estoque` : `📦 Estoque de ${valor} un. para cada um`;
    } else if (acao === 'preco') {
      const tipo = await popupEscolha('Ajustar o preço dos selecionados como?', [
        { id: 'percentual', texto: 'Porcentagem (%)', classe: 'btn-primary' },
        { id: 'reais', texto: 'Valor em R$' },
        { id: 'voltar', texto: 'Não, voltar' }
      ]);
      if (tipo === 'voltar') return;
      const texto = await popupTexto(tipo === 'percentual' ? 'Quantos %? (use - para baixar)' : 'Quantos R$? (use - para baixar)', '');
      if (texto === null) return;
      const bruto = Number(String(texto).trim().replace(/\./g, '').replace(',', '.'));
      if (!Number.isFinite(bruto) || bruto === 0) { popupExplicacao('Escreva quanto ajustar. Ex.: 5 para subir 5%, -2,50 para baixar R$ 2,50.'); return; }
      params = { ...params, tipo, valor: tipo === 'percentual' ? bruto : Math.round(bruto * 100) };
      titulo = '💲 Ajustar preço dos selecionados';
    }
    const previa = previaMassa(rascunho.produtos, ids, acao, params);
    // v318: ação simples e reversível aplica direto (a prévia vira o aviso
    // com desfazer); excluir/mover/oferta/estoque/preço mantêm a prévia
    if (['pausar', 'reativar', 'tirar-oferta'].includes(acao) && previa.alterados.length) {
      guardarSnapshot('a ação em massa');
      const resultado = aplicarMassa(rascunho, ids, acao, params);
      rascunho.produtos = resultado.produtos;
      marcarAlterado(); renderLista(); renderEditor();
      showToast(`✔ ${resultado.previa.alterados.length} produto(s): ${previa.alterados.slice(0, 3).map(x => `"${x.nome}"`).join(', ')}${previa.alterados.length > 3 ? ` e mais ${previa.alterados.length - 3}` : ''}. Toque em 💾 Salvar para valer. Para voltar: ↩ Desfazer.`, 7000);
      return;
    }
    if (!previa.alterados.length) {
      popupExplicacao(`Nada para mudar: ${previa.ignorados.map(x => `"${x.nome}" (${x.motivo})`).join('; ') || 'nenhum produto selecionado'}.`);
      return;
    }
    const valorTexto = (x, lado) => x.dinheiro ? formatarCentavos(x[lado]) : x[lado];
    const { ov, fecharJanela, $ } = janelaGrande(titulo, `
      <p class="gc-dica">Confira o que muda. Nada muda até você confirmar, e depois ainda precisa tocar em 💾 Salvar. Dá para desfazer aqui na tela.</p>
      <div class="gc-imp-tabela-caixa"><table class="gc-imp-tabela">
        <tr><th>Produto</th><th>De</th><th>Para</th></tr>
        ${previa.alterados.slice(0, 200).map(x => `<tr><td>${esc(x.nome)}${x.comTamanhos ? ' <small>(tamanhos)</small>' : ''}</td><td>${esc(valorTexto(x, 'de'))}</td><td><strong>${esc(valorTexto(x, 'para'))}</strong></td></tr>`).join('')}
      </table></div>
      ${previa.ignorados.length ? `<p class="gc-dica">Ficam de fora: ${previa.ignorados.map(x => `"${esc(x.nome)}" (${esc(x.motivo)})`).join('; ')}.</p>` : ''}
      <div class="gc-escolha-botoes">
        <button type="button" class="btn-primary" data-massa-confirmar>Aplicar em ${previa.alterados.length} produto(s)</button>
        <button type="button" class="btn-outline-sm" data-massa-cancelar>Não, voltar</button>
      </div>`);
    $('[data-massa-cancelar]').onclick = fecharJanela;
    $('[data-massa-confirmar]').onclick = () => {
      guardarSnapshot('a ação em massa');
      const resultado = aplicarMassa(rascunho, ids, acao, params);
      rascunho.produtos = resultado.produtos;
      resultado.idsEstoqueEditado.forEach(id => estoqueEditado.add(id));
      if (acao === 'excluir' && selecionadoId && !rascunho.produtos.some(p => p.id === selecionadoId)) selecionadoId = null;
      fecharJanela();
      marcarAlterado();
      renderLista();
      renderEditor();
      showToast(`✔ ${resultado.previa.alterados.length} produto(s) alterado(s) na lista. Toque em 💾 Salvar para valer. Para voltar: ↩ Desfazer.`, 7000);
    };
  }

  // ---------- Lista da esquerda: categorias e produtos ----------
  function renderLista() {
    const lista = $('#gc-lista-itens');
    const semCategoria = rascunho.produtos.filter(p => !rascunho.categorias.some(c => c.id === p.categoriaId));
    const acha = (p) => !busca || semAcento(`${p.nome} ${p.codigo || ''} ${p.codigoBarras || ''}`).includes(busca);
    const todos = [
      ...rascunho.categorias.map((c, ci) => ({ cat: c, ci, itens: rascunho.produtos.filter(p => p.categoriaId === c.id) })),
      ...(semCategoria.length ? [{ cat: { id: '', nome: 'Sem categoria' }, ci: -1, itens: semCategoria }] : [])
    ];
    // Com busca ou filtro rápido: só as categorias com produto que passa
    const passa = (p) => acha(p) && passaFiltroProduto(p, filtroLista, AppState.lojaDados, limiteEstoqueBaixo, custos);
    const filtrando = Boolean(busca) || filtroLista !== 'todos';
    const blocos = filtrando ? todos.map(b => ({ ...b, itens: b.itens.filter(passa) })).filter(b => b.itens.length) : todos;
    const baixos = rascunho.produtos.filter(p => estoqueBaixoProduto(p, AppState.lojaDados, limiteEstoqueBaixo));
    const contagemFiltro = (f) => f === 'todos' ? rascunho.produtos.length : rascunho.produtos.filter(p => passaFiltroProduto(p, f, AppState.lojaDados, limiteEstoqueBaixo, custos)).length;
    const nCat = rascunho.categorias.length, nProd = rascunho.produtos.length;
    $('#gc-contagem').textContent = `${nProd} ${nProd === 1 ? 'produto' : 'produtos'} · ${nCat} ${nCat === 1 ? 'categoria' : 'categorias'}`;
    const novaCatAberta = mostrarNovaCat || !nCat;
    $('#gc-mostrar-nova-cat').classList.toggle('ativo', novaCatAberta);

    const visiveis = blocos.flatMap(b => b.itens);
    lista.innerHTML = `
      ${completo() || desfazerSnapshot ? `<div class="gc-ferramentas" role="group" aria-label="Importar, cadastrar vários, selecionar e exportar">
        ${completo() ? `<button type="button" data-acao="importar">📥 Importar</button>
        <button type="button" data-acao="grade-rapida">⚡ Vários rápido</button>
        <button type="button" data-acao="selecionar" class="${selecionando ? 'on' : ''}" aria-pressed="${selecionando}">☑️ Selecionar vários</button>
        <button type="button" data-acao="exportar">⬇️ Exportar</button>` : ''}
        ${desfazerSnapshot ? `<button type="button" data-acao="desfazer-snapshot">↩ Desfazer ${esc(desfazerSnapshot.rotulo)}</button>` : ''}
      </div>` : ''}
      ${selecionando ? `<div class="gc-massa-barra" role="group" aria-label="Ações em massa">
        <strong>${selecionados.size ? `${selecionados.size} selecionado(s)` : 'Toque nos produtos para selecionar'}</strong>
        <button type="button" data-acao="sel-visiveis">Selecionar os ${visiveis.length} da tela</button>
        ${selecionados.size ? '<button type="button" data-acao="sel-limpar">Limpar seleção</button>' : ''}
        <button type="button" data-acao="sel-sair">✕ Sair da seleção</button>
        <span class="gc-massa-acoes">
          ${[['pausar', '⏸ Pausar'], ['reativar', '▶ Reativar'], ['mover', '↪ Mover'], ['oferta', '🔥 Oferta'], ['tirar-oferta', 'Tirar oferta'], ['estoque', '📦 Estoque'], ['preco', '💲 Preço'], ['excluir', '🗑️ Excluir']].map(([a, t]) =>
            `<button type="button" ${a === 'excluir' ? 'class="gc-perigo" ' : ''}data-massa="${a}" ${selecionados.size ? '' : 'disabled title="Selecione pelo menos um produto primeiro"'}>${t}</button>`).join('')}
        </span>
      </div>` : ''}
      <div class="gc-filtros" role="group" aria-label="Filtros rápidos">
        ${[['todos', 'Todos'], ['pausados', '⏸ Pausados'], ['sem-foto', '🖼️ Sem foto'],
          ...(completo() ? [['estoque', '⚠️ Estoque baixo'], ['sem-custo', '🧾 Sem custo'], ['abaixo-custo', '📉 Abaixo do custo']] : [])].map(([f, t]) =>
          `<button type="button" data-acao="filtro" data-filtro="${f}" class="${filtroLista === f ? 'on' : ''}" aria-pressed="${filtroLista === f}">${t} <small>${contagemFiltro(f)}</small></button>`).join('')}
      </div>
      ${baixos.length ? `<div class="gc-alerta-estoque" role="alert">
        <button type="button" data-acao="filtro" data-filtro="estoque">🛟 ${baixos.length} ${baixos.length === 1 ? 'produto' : 'produtos'} no estoque de segurança ou esgotado: ${esc(baixos.slice(0, 3).map(x => x.nome || '(sem nome)').join(', '))}${baixos.length > 3 ? ` e mais ${baixos.length - 3}` : ''}. Toque para ver.</button>
        ${completo() ? `<label>🛟 Segurança padrão — avisar com até <input id="gc-limite-estoque" type="number" min="0" max="999" inputmode="numeric" value="${limiteEstoqueBaixo}" aria-label="Estoque de segurança padrão em unidades" /> un.</label>` : ''}
      </div>` : completo() ? `<p class="gc-dica gc-estoque-ok">🛟 Estoque de segurança padrão: avisar com até ${limiteEstoqueBaixo} un. nos produtos sem limite próprio. <label class="gc-limite-inline">Mudar para <input id="gc-limite-estoque" type="number" min="0" max="999" inputmode="numeric" value="${limiteEstoqueBaixo}" aria-label="Estoque de segurança padrão em unidades" /></label></p>` : ''}
      ${novaCatAberta ? `<div class="gc-nova-cat">
        <input id="gc-nova-cat-nome" maxlength="40" placeholder="Nova categoria (${exemplos.categoria})" aria-label="Nome da nova categoria" />
        <button class="btn-primary" type="button" data-acao="nova-categoria">+ Criar</button>
      </div>` : ''}
      ${!todos.length ? `<p class="gc-dica">Comece criando uma categoria (${esc(exemplos.categoria)}). Depois toque em "+ Produto" dentro dela.</p>` : ''}
      ${busca && !blocos.length ? '<p class="gc-dica gc2-nada">Nenhum produto encontrado. Confira a busca ou o filtro acima.</p>' : ''}
      ${blocos.map(b => `
        <div class="gc-cat">
          <div class="gc-cat-topo">
            <strong>${esc(b.cat.nome)} <small class="gc-cat-qtd">${filtrando ? `${b.itens.length} de ${todos.find(x => x.cat.id === b.cat.id).itens.length}` : b.itens.length}</small>${completo() && b.itens.length ? (() => { const mm = margemMediaCategoria(b.itens, custos); return mm.percentual !== null ? ` <small class="gc-cat-margem" title="Margem média de quem tem custo cadastrado${mm.semCusto ? ` · ${mm.semCusto} sem custo` : ''}${mm.abaixoDoCusto ? ` · ${mm.abaixoDoCusto} abaixo do custo` : ''}">📈 margem média ${mm.percentual}%${mm.abaixoDoCusto ? ` · 📉 ${mm.abaixoDoCusto} abaixo do custo` : ''}</small>` : (mm.semCusto ? ` <small class="gc-cat-margem">🧾 ${mm.semCusto} sem custo</small>` : ''); })() : ''}</strong>
            ${b.ci >= 0 ? `
              <span class="gc-acoes">
                <button title="Subir categoria" aria-label="Subir categoria" data-acao="cat-subir" data-i="${b.ci}">↑</button>
                <button title="Descer categoria" aria-label="Descer categoria" data-acao="cat-descer" data-i="${b.ci}">↓</button>
                <button title="Renomear categoria" aria-label="Renomear categoria" data-acao="cat-renomear" data-i="${b.ci}">✏️</button>
                ${completo() && temCozinha() ? (() => { const r = rotuloPreparo(AppState.lojaDados); return `<button title="${b.cat.vaiParaKds === false ? `Esta categoria NÃO vai para a ${r.nome} (toque para mandar)` : `Esta categoria vai para a ${r.nome} (toque para não mandar)`}" data-acao="cat-cozinha" data-i="${b.ci}" class="gc-cat-coz${b.cat.vaiParaKds === false ? ' gc-cat-coz-nao' : ''}">${b.cat.vaiParaKds === false ? r.sem : `${r.icone} ${r.nome}`}</button>`; })() : ''}
                ${completo() && b.itens.length ? `<button title="Ajustar os preços desta categoria de uma vez (+% ou +R$)" data-acao="cat-precos" data-i="${b.ci}">💲 Preços</button>` : ''}
                ${completo() && b.itens.length > 1 ? `<button title="Ordenar os produtos desta categoria por nome ou preço" data-acao="cat-ordenar" data-i="${b.ci}">⇅ Ordenar</button>` : ''}
                ${selecionando && b.itens.length ? `<button title="Selecionar todos os produtos desta categoria" data-acao="sel-categoria" data-i="${b.ci}">☑️ Categoria</button>` : ''}
                <button title="Excluir categoria" aria-label="Excluir categoria" data-acao="cat-excluir" data-i="${b.ci}">🗑️</button>
              </span>` : ''}
          </div>
          ${listaDaCategoria(b)}
          ${b.ci >= 0 ? `<div class="gc-add-linha">
            <button class="gc-add-prod" data-acao="novo-produto" data-cat="${esc(b.cat.id)}">+ Produto em ${esc(b.cat.nome)}</button>
            ${completo() ? `<button class="gc-add-sub" data-acao="nova-sub" data-i="${b.ci}" title="Ex.: Broto e Grande dentro de Pizzas">+ Subcategoria</button>` : ''}
          </div>` : ''}
        </div>
      `).join('')}
    `;
  }

  // Um produto na lista da esquerda
  const itemDaLista = (p) => {
    const pausado = produtoPausado(p);
    const esg = !pausado && Boolean(esgotadoAgora(p, AppState.lojaDados));
    const falta = faltaNoProduto(p);
    const cat = rascunho.categorias.find(c => c.id === p.categoriaId);
    const reserva = reservaFotoProduto(p, cat);
    const estado = pausado ? 'pausado' : esg ? 'esgotado' : 'venda';
    const selo = seloEstoqueProduto(p, AppState.lojaDados, limiteEstoqueBaixo);
    const temTamanhos = (p.grupos || []).some(g => g.tipo === 'tamanho');
    const editandoPreco = editandoPrecoId === p.id;
    // v315: no modo selecionar vários o cartão fica enxuto — caixinha, foto,
    // nome legível, preço e o selo essencial. Ordem/duplicar/interruptor somem
    // nesse modo (era o que espremia o nome letra por letra na lista estreita)
    // e tocar no cartão seleciona/desseleciona.
    if (selecionando) {
      const essencial = pausado && falta ? '📝 Rascunho — ainda não está à venda'
        : pausado ? '⏸ Pausado'
        : esg ? '⛔ Esgotado'
        : selo && selo.tipo === 'baixo' ? selo.texto : '';
      return `
            <div class="gc-item gc-item-selecionando${estado !== 'venda' ? ' gc2-esgotado' : ''}${selecionados.has(p.id) ? ' selecionado' : ''}" data-acao="abrir" data-id="${esc(p.id)}" role="checkbox" aria-checked="${selecionados.has(p.id) ? 'true' : 'false'}" aria-label="Selecionar ${esc(p.nome || 'produto')}">
              <input type="checkbox" class="gc-sel-caixa" data-sel="${esc(p.id)}" ${selecionados.has(p.id) ? 'checked' : ''} tabindex="-1" aria-hidden="true" />
              <span class="gc-item-foto" style="background:${reserva.cor}" aria-hidden="true"><span class="gc-reserva">${esc(reserva.texto)}</span>${urlSegura(p.imagemUrl) ? `<img src="${esc(urlSegura(p.imagemUrl))}" alt="" loading="lazy" style="position:absolute; inset:0;" onerror="this.remove()" />` : ''}</span>
              <span class="gc-item-info">
                <span class="gc-item-nome">${p.destaque ? '⭐ ' : ''}${esc(p.nome || '(sem nome)')}${p.oferta && p.oferta.precoCentavos ? ' 🔥' : ''}</span>
                <small class="gc-item-preco">${precoNaLista(p)}</small>
                ${essencial ? `<small class="gc-selo-essencial">${esc(essencial)}</small>` : ''}
              </span>
            </div>
          `;
    }
    return `
            <div class="gc-item${p.id === selecionadoId ? ' ativo' : ''}${estado !== 'venda' ? ' gc2-esgotado' : ''}${selecionados.has(p.id) ? ' selecionado' : ''}" data-acao="abrir" data-id="${esc(p.id)}">
              ${selecionando ? `<input type="checkbox" class="gc-sel-caixa" data-sel="${esc(p.id)}" ${selecionados.has(p.id) ? 'checked' : ''} aria-label="Selecionar ${esc(p.nome || 'produto')}" />` : ''}
              <button type="button" class="gc-arrastar" data-arrastar="${esc(p.id)}" title="Segure e arraste para mudar a ordem" aria-label="Arrastar ${esc(p.nome || 'produto')} para mudar a ordem">⠿</button>
              <span class="gc-item-foto" style="background:${reserva.cor}" aria-hidden="true"><span class="gc-reserva">${esc(reserva.texto)}</span>${urlSegura(p.imagemUrl) ? `<img src="${esc(urlSegura(p.imagemUrl))}" alt="" loading="lazy" style="position:absolute; inset:0;" onerror="this.remove()" />` : ''}</span>
              <span class="gc-item-info">
                <span class="gc-item-nome">${p.destaque ? '⭐ ' : ''}${esc(p.nome || '(sem nome)')}${p.seloNovo ? ' <span class="gc-selo-novo">✨ novo</span>' : ''}${p.ocultoVitrine ? ' <span class="gc-selo-oculto">🙈 oculto</span>' : ''}${p.oferta && p.oferta.precoCentavos ? ' 🔥' : ''}${p.cadastroIncompleto ? ' <span class="gc-revisar">⚠️ revisar</span>' : ''}</span>
                ${editandoPreco ? `<span class="gc-preco-edita" data-preco-caixa>
                    <span aria-hidden="true">R$</span>
                    <input data-preco-lista="${esc(p.id)}" inputmode="decimal" value="${centavosParaTexto(p.precoCentavos)}" aria-label="Novo preço de ${esc(p.nome || 'produto')}" />
                    <button type="button" data-acao="preco-confirmar" data-id="${esc(p.id)}" aria-label="Confirmar novo preço">✓</button>
                    <button type="button" data-acao="preco-cancelar" data-id="${esc(p.id)}" aria-label="Cancelar edição do preço">✕</button>
                  </span>`
                : temTamanhos ? `<small class="gc-item-preco" title="O preço é o de cada tamanho: abra o produto no modo Completo">${precoNaLista(p)}</small>`
                : `<button type="button" class="gc-item-preco gc-preco-btn" data-acao="preco-editar" data-id="${esc(p.id)}" title="Toque para mudar o preço sem abrir o produto" aria-label="Mudar preço de ${esc(p.nome || 'produto')}, hoje ${esc(precoNaLista(p).replace(/<[^>]+>/g, ''))}">${precoNaLista(p)} <span class="gc-preco-lapis" aria-hidden="true">✏️ mudar</span></button>`}
                ${selo && selo.tipo !== 'esgotado' ? `<small class="gc-selo-estoque ${selo.tipo}">${selo.texto}</small>` : ''}
                ${resumoEstoqueGrade(p) ? `<small class="gc-grade-resumo">📦 ${esc(resumoEstoqueGrade(p))}</small>` : ''}
                ${completo() ? (() => { const m = margemProduto(p.precoCentavos, custos[p.id]);
                    if (m) return `<small class="gc-margem-lista${m.abaixoDoCusto ? ' ruim' : ''}">${m.abaixoDoCusto ? '📉 abaixo do custo' : `📈 margem ${m.percentual}%`} · lucro ${formatarCentavos(m.lucroCentavos)}</small>`;
                    return Number(p.precoCentavos) > 0 ? '<small class="gc-margem-lista sem">🧾 sem custo cadastrado</small>' : ''; })() : ''}
                ${precoPorPesoCentavos(p) ? `<small class="gc-preco-peso">${formatarCentavos(precoPorPesoCentavos(p).valorCentavos)}${precoPorPesoCentavos(p).rotulo}</small>` : ''}
                ${pausado && falta ? `<small class="gc2-pausado">📝 Rascunho — falta ${falta === 'nome' ? 'o nome' : 'o preço'}; ainda não está à venda</small>`
                  : pausado ? '<small class="gc2-pausado">⏸ Pausado — a loja tirou de venda</small>'
                  : esg ? '<small class="gc2-esg">⛔ Esgotado — acabou o estoque</small>' : ''}
                ${(() => { const ps = (p.grupos || []).flatMap(g => (g.opcoes || []).filter(o => o.pausada).map(o => o.nome)); return ps.length ? `<small class="gc2-pausadas">⏸ Acabou: ${esc(ps.slice(0, 3).join(', '))}${ps.length > 3 ? ` +${ps.length - 3}` : ''}</small>` : ''; })()}
              </span>
              ${completo() ? `<span class="gc-acoes gc2-mover">
                <button type="button" title="Duplicar produto" aria-label="Duplicar ${esc(p.nome || 'produto')}" data-acao="prod-duplicar" data-id="${esc(p.id)}">📄</button>
                <button type="button" title="Mover para o topo da categoria" aria-label="Mover ${esc(p.nome || 'produto')} para o topo" data-acao="prod-topo" data-id="${esc(p.id)}">⤒</button>
                <button type="button" title="Subir" aria-label="Subir ${esc(p.nome || 'produto')}" data-acao="prod-subir" data-id="${esc(p.id)}">↑</button>
                <button type="button" title="Descer" aria-label="Descer ${esc(p.nome || 'produto')}" data-acao="prod-descer" data-id="${esc(p.id)}">↓</button>
                <button type="button" title="Mover para o fim da categoria" aria-label="Mover ${esc(p.nome || 'produto')} para o fim" data-acao="prod-fim" data-id="${esc(p.id)}">⤓</button>
              </span>` : ''}
              <span class="gc-venda-caixa">
                <button type="button" role="switch" aria-checked="${estado === 'venda' ? 'true' : 'false'}" title="${estado === 'pausado' ? 'Pausado: toque para voltar a vender' : estado === 'esgotado' ? 'Esgotado: acabou o estoque — reponha o estoque para voltar' : 'À venda: toque para pausar'}" aria-label="${estado === 'pausado' ? 'Pausado' : estado === 'esgotado' ? 'Esgotado' : 'À venda'}" class="gc2-sw${estado === 'venda' ? ' on' : estado === 'pausado' ? ' pausado' : ''}" data-acao="prod-venda" data-id="${esc(p.id)}"><i></i></button>
                <small class="gc-venda-rotulo ${estado}">${estado === 'venda' ? 'À venda' : estado === 'pausado' ? 'Pausado' : 'Esgotado'}</small>
              </span>
            </div>
          `;
  };
  // Produtos da categoria: os sem subcategoria primeiro, depois cada subcategoria com o seu título
  function listaDaCategoria(b) {
    const subs = (b.cat.subcategorias || []);
    if (!subs.length) return b.itens.map(itemDaLista).join('');
    const ids = new Set(subs.map(x => x.id));
    const soltos = b.itens.filter(p => !ids.has(p.subcategoriaId));
    return soltos.map(itemDaLista).join('') + subs.map((sb, si) => {
      const itens = b.itens.filter(p => p.subcategoriaId === sb.id);
      return `<div class="gc-sub">
        <div class="gc-sub-topo">
          <span>↳ <strong>${esc(sb.nome)}</strong> <small class="gc-cat-qtd">${itens.length}</small></span>
          <span class="gc-acoes">
            <button title="Renomear" data-acao="sub-renomear" data-i="${b.ci}" data-s="${si}">✏️</button>
            <button title="Excluir" data-acao="sub-excluir" data-i="${b.ci}" data-s="${si}">🗑️</button>
          </span>
        </div>
        ${itens.map(itemDaLista).join('')}
        <button class="gc-add-prod gc-add-prod-sub" data-acao="novo-produto" data-cat="${esc(b.cat.id)}" data-sub="${esc(sb.id)}">+ Produto em ${esc(sb.nome)}</button>
      </div>`;
    }).join('');
  }

  // Duplicar: cópia pausada logo abaixo, sem inventar estoque (a quantidade
  // da cópia começa zerada quando há controle; confira antes de vender)
  function duplicarProduto(p) {
    const c = copia(p);
    c.id = novoId('p');
    c.nome = `${p.nome || 'Produto'} (cópia)`;
    c.pausado = true;
    delete c.cadastroIncompleto;
    // v311: a cópia não leva o código de barras (dois produtos com o mesmo
    // código quebram o bipar no caixa) — bipe/digite o código da cópia
    delete c.codigoBarras;
    delete c.codigoBarrasInterno;
    if (c.oferta) c.oferta = { ...c.oferta, vendidos: 0 }; // contagem da oferta é da cópia, do zero
    if (c.controlarEstoque) c.estoque = 0;
    if (c.estoqueGrade) c.estoqueGrade = Object.fromEntries(Object.keys(c.estoqueGrade).map(k => [k, 0]));
    rascunho.produtos.splice(rascunho.produtos.indexOf(p) + 1, 0, c);
    return c;
  }

  // Move o produto para cima/baixo entre os da mesma categoria
  function moverProduto(id, direcao) {
    const p = rascunho.produtos.find(x => x.id === id);
    const mesmos = rascunho.produtos.filter(x => x.categoriaId === p.categoriaId);
    const pos = mesmos.indexOf(p);
    const vizinho = mesmos[pos + direcao];
    if (!vizinho) return;
    const a = rascunho.produtos.indexOf(p);
    const b = rascunho.produtos.indexOf(vizinho);
    [rascunho.produtos[a], rascunho.produtos[b]] = [rascunho.produtos[b], rascunho.produtos[a]];
    marcarAlterado();
  }

  $('#gc-lista').onclick = async (e) => {
    if (e.target.closest('[data-sel]') || e.target.closest('[data-arrastar]')) return; // selecionar/arrastar não abre o produto
    if (e.target.closest('[data-preco-caixa]') && !e.target.closest('button')) return;
    const alvo = e.target.closest('[data-acao]');
    if (!alvo) return;
    const acao = alvo.dataset.acao;
    const i = Number(alvo.dataset.i);
    const cats = rascunho.categorias;

    if (acao === 'importar') { abrirImportar(); return; }
    else if (acao === 'grade-rapida') { abrirGradeRapida(); return; }
    else if (acao === 'exportar') {
      baixarArquivo('produtos-da-loja.csv', exportarCatalogoCsv(rascunho.categorias, rascunho.produtos, custos));
      showToast('⬇️ Planilha baixada com os produtos da lista (o mesmo formato da importação: serve de backup).', 6000);
      return;
    }
    else if (acao === 'desfazer-snapshot') { await desfazerSnapshotAgora(); return; }
    else if (acao === 'selecionar') {
      selecionando = !selecionando;
      if (!selecionando) selecionados.clear();
      else showToast('☑️ Toque nos produtos para selecionar e escolha a ação em massa no topo da lista.', 5000);
    }
    else if (acao === 'sel-visiveis') {
      $('#gc-lista').querySelectorAll('.gc-item[data-id]').forEach(el => selecionados.add(el.dataset.id));
    }
    else if (acao === 'sel-limpar') selecionados.clear();
    else if (acao === 'sel-sair') { selecionando = false; selecionados.clear(); }
    else if (acao === 'sel-categoria') {
      rascunho.produtos.filter(x => x.categoriaId === cats[i].id).forEach(x => selecionados.add(x.id));
    }
    else if (acao === 'cat-ordenar') {
      const escolha = await popupEscolha(`Ordenar os produtos de "${cats[i].nome}" como? A ordem nova vale depois de 💾 Salvar.`, [
        { id: 'nome', texto: '🔤 Por nome (A–Z)', classe: 'btn-primary' },
        { id: 'preco', texto: '💲 Por preço (menor primeiro)' },
        { id: 'voltar', texto: 'Não, voltar' }
      ]);
      if (escolha === 'voltar') return;
      guardarSnapshot('a ordenação');
      rascunho.produtos = ordenarCategoria(rascunho.produtos, cats[i].id, escolha);
      marcarAlterado();
      showToast(`⇅ "${cats[i].nome}" ordenada por ${escolha === 'nome' ? 'nome' : 'preço'}. Toque em 💾 Salvar.`, 5000);
    }
    else if (acao === 'prod-topo' || acao === 'prod-fim') {
      e.stopPropagation();
      rascunho.produtos = moverProdutoPara(rascunho.produtos, alvo.dataset.id, acao === 'prod-topo' ? 'topo' : 'fim');
      marcarAlterado();
    }
    else if (acao === 'filtro') {
      filtroLista = alvo.dataset.filtro || 'todos';
    } else if (acao === 'preco-editar') {
      e.stopPropagation();
      editandoPrecoId = alvo.dataset.id;
      renderLista();
      const campo = $('#gc-lista [data-preco-lista]');
      if (campo) { campo.focus(); campo.select(); }
      return;
    } else if (acao === 'preco-cancelar') {
      e.stopPropagation();
      editandoPrecoId = null;
    } else if (acao === 'preco-confirmar') {
      e.stopPropagation();
      const p = rascunho.produtos.find(x => x.id === alvo.dataset.id);
      const campo = $('#gc-lista [data-preco-lista]');
      if (!p || !campo) return;
      const novo = reaisParaCentavos(campo.value);
      const podeZero = (p.grupos || []).length > 0;
      if (novo === null || (!podeZero && !(novo > 0))) {
        popupExplicacao(`Preço inválido para "${p.nome || 'este produto'}". Escreva o preço no formato 24,90${podeZero ? '' : ', maior que zero'}.`);
        campo.focus(); campo.select();
        return;
      }
      p.precoCentavos = novo;
      editandoPrecoId = null;
      marcarAlterado();
      showToast(`Preço de "${p.nome}" agora é ${formatarCentavos(novo)}. Toque em 💾 Salvar para os clientes verem.`, 5000);
    } else if (acao === 'prod-duplicar') {
      e.stopPropagation();
      const p = rascunho.produtos.find(x => x.id === alvo.dataset.id);
      if (!p) return;
      const c = duplicarProduto(p);
      selecionadoId = c.id;
      marcarAlterado();
      showToast(`"${c.nome}" criado pausado, logo abaixo do original, sem código de barras. Bipe o código da cópia e toque em 💾 Salvar.`, 6000);
    } else if (acao === 'cat-precos') {
      const itens = rascunho.produtos.filter(x => x.categoriaId === cats[i].id);
      if (await popupAjustePrecos(cats[i], itens)) {
        marcarAlterado();
        showToast(`Preços de "${cats[i].nome}" ajustados na lista. Toque em 💾 Salvar para os clientes verem.`, 6000);
      }
    } else if (acao === 'nova-categoria') {
      const campo = $('#gc-nova-cat-nome');
      const nome = campo ? campo.value : '';
      if (!nome || !nome.trim()) { showToast(`Escreva o nome da categoria (${exemplos.categoria.toLowerCase()}).`); if (campo) campo.focus(); return; }
      if (cats.some(c => c.nome.trim().toLowerCase() === nome.trim().toLowerCase())) { showToast('Já existe uma categoria com esse nome.'); return; }
      cats.push({ id: novoId('cat'), nome: nome.trim().slice(0, 40) });
      mostrarNovaCat = false;
      marcarAlterado();
      showToast(`Categoria "${nome.trim()}" criada. Agora toque em "+ Produto em ${nome.trim()}".`);
    } else if (acao === 'cat-renomear') {
      const nome = await popupTexto('Novo nome da categoria:', cats[i].nome);
      if (!nome || !nome.trim()) return;
      cats[i].nome = nome.trim().slice(0, 40);
      marcarAlterado();
    } else if (acao === 'cat-subir' && i > 0) {
      [cats[i - 1], cats[i]] = [cats[i], cats[i - 1]];
      marcarAlterado();
    } else if (acao === 'cat-descer' && i < cats.length - 1) {
      [cats[i + 1], cats[i]] = [cats[i], cats[i + 1]];
      marcarAlterado();
    } else if (acao === 'nova-sub') {
      const nome = await popupTexto(`Nova subcategoria dentro de "${cats[i].nome}" (${exemplos.tamanhos.toLowerCase()}):`, '');
      if (!nome || !nome.trim()) return;
      cats[i].subcategorias = cats[i].subcategorias || [];
      if (cats[i].subcategorias.some(x => x.nome.trim().toLowerCase() === nome.trim().toLowerCase())) { showToast('Já existe essa subcategoria.'); return; }
      if (cats[i].subcategorias.length >= 12) { showToast('Limite de 12 subcategorias por categoria.'); return; }
      cats[i].subcategorias.push({ id: novoId('sub'), nome: nome.trim().slice(0, 30) });
      marcarAlterado();
      showToast(`Subcategoria "${nome.trim()}" criada. Toque em "+ Produto em ${nome.trim()}".`);
    } else if (acao === 'sub-renomear') {
      const sb = cats[i].subcategorias[Number(alvo.dataset.s)];
      const nome = await popupTexto('Novo nome da subcategoria:', sb.nome);
      if (!nome || !nome.trim()) return;
      sb.nome = nome.trim().slice(0, 30);
      marcarAlterado();
    } else if (acao === 'sub-excluir') {
      const sb = cats[i].subcategorias[Number(alvo.dataset.s)];
      const dela = rascunho.produtos.filter(p => p.subcategoriaId === sb.id);
      if (!await popupConfirmacao(`Excluir a subcategoria "${sb.nome}"?${dela.length ? ` Os ${dela.length} produto(s) dela continuam em "${cats[i].nome}", só sem subcategoria.` : ''}`, '🗑️ Excluir subcategoria')) return;
      dela.forEach(p => { delete p.subcategoriaId; });
      cats[i].subcategorias.splice(Number(alvo.dataset.s), 1);
      marcarAlterado();
    } else if (acao === 'cat-cozinha') {
      // 🍳 Padrão da categoria: os produtos seguem, menos os que têm exceção própria
      if (cats[i].vaiParaKds === false) delete cats[i].vaiParaKds; else cats[i].vaiParaKds = false;
      const excecoes = rascunho.produtos.filter(p => p.categoriaId === cats[i].id && typeof p.vaiParaKds === 'boolean').length;
      showToast(`${cats[i].nome}: ${cats[i].vaiParaKds === false ? `não vai para a ${rotuloPreparo(AppState.lojaDados).nome}` : `vai para a ${rotuloPreparo(AppState.lojaDados).nome}`}.${excecoes ? ` ${excecoes} produto(s) com exceção própria não mudam.` : ''}`, 5000);
      marcarAlterado();
    } else if (acao === 'cat-excluir') {
      const qtd = rascunho.produtos.filter(p => p.categoriaId === cats[i].id).length;
      if (qtd) { showToast(`Esta categoria tem ${qtd} produto(s). Mova ou exclua os produtos antes.`); return; }
      if (!await popupConfirmacao(`Excluir a categoria "${cats[i].nome}"? Ela some da vitrine depois de salvar.`, '🗑️ Excluir categoria')) return;
      cats.splice(i, 1);
      marcarAlterado();
    } else if (acao === 'novo-produto') {
      criarProdutoNovo(alvo.dataset.cat, alvo.dataset.sub || null);
      return;
    } else if (acao === 'abrir') {
      // v315: no modo selecionar vários, tocar no cartão seleciona (não abre)
      if (selecionando) {
        if (selecionados.has(alvo.dataset.id)) selecionados.delete(alvo.dataset.id);
        else selecionados.add(alvo.dataset.id);
      } else {
        selecionadoId = alvo.dataset.id;
        setTimeout(() => { $('#gc-editor').scrollTop = 0; }, 0);
      }
    } else if (acao === 'prod-venda') {
      e.stopPropagation();
      const p = rascunho.produtos.find(x => x.id === alvo.dataset.id);
      if (!p) return;
      if (produtoPausado(p)) {
        // Só volta à venda com nome e preço válidos (rascunho não vai para a vitrine)
        const falta = faltaNoProduto(p);
        if (falta) {
          selecionadoId = p.id;
          popupExplicacao(`"${p.nome || 'Produto novo'}" ainda é um rascunho: falta ${falta === 'nome' ? 'escrever o nome' : 'informar o preço'} para ele ir à venda.`);
          renderLista(); renderEditor(); return;
        }
        delete p.pausado;
        showToast(esgotadoAgora(p, AppState.lojaDados)
          ? `"${p.nome}" saiu da pausa, mas está esgotado: reponha o estoque para voltar a vender. Toque em 💾 Salvar.`
          : `"${p.nome}" voltou à venda. Toque em 💾 Salvar para os clientes verem.`, 5000);
      } else if (esgotadoAgora(p, AppState.lojaDados)) {
        // Esgotado não é pausa: o interruptor não mexe no estoque
        selecionadoId = p.id; secoesAbertas.set(`${p.id}:estoque`, true);
        popupExplicacao(`"${p.nome}" está esgotado porque o estoque acabou. Para voltar a vender, reponha a quantidade em Estoque e toque em 💾 Salvar.`);
        renderLista(); renderEditor(); return;
      } else {
        p.pausado = true;
        showToast(`"${p.nome}" pausado: a loja tirou de venda (o estoque fica como está). Toque em 💾 Salvar.`, 5000);
      }
      marcarAlterado();
    } else if (acao === 'prod-subir' || acao === 'prod-descer') {
      e.stopPropagation();
      moverProduto(alvo.dataset.id, acao === 'prod-subir' ? -1 : 1);
    }
    renderLista();
    renderEditor();
  };

  // ☑️ Caixinha de seleção e botões da barra de ações em massa
  $('#gc-lista').addEventListener('change', (e) => {
    if (!e.target.dataset || !e.target.dataset.sel) return;
    if (e.target.checked) selecionados.add(e.target.dataset.sel);
    else selecionados.delete(e.target.dataset.sel);
    renderLista();
  });
  $('#gc-lista').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-massa]');
    if (btn) { e.stopPropagation(); acaoEmMassa(btn.dataset.massa); }
  }, true);
  // ⠿ Arrastar para mudar a ordem (dedo ou mouse), dentro da categoria.
  // As setinhas e topo/fim continuam para quem preferir tocar.
  let arrastando = null;
  $('#gc-lista').addEventListener('pointerdown', (e) => {
    const pega = e.target.closest('[data-arrastar]');
    if (!pega) return;
    e.preventDefault();
    e.stopPropagation();
    const item = pega.closest('.gc-item');
    arrastando = { id: pega.dataset.arrastar, item, alvoId: null, antes: true };
    item.classList.add('arrastando');
    try { pega.setPointerCapture(e.pointerId); } catch (_) {}
  });
  $('#gc-lista').addEventListener('pointermove', (e) => {
    if (!arrastando) return;
    e.preventDefault();
    const listaEl = $('#gc-lista');
    const caixaLista = listaEl.getBoundingClientRect();
    if (e.clientY < caixaLista.top + 48) listaEl.scrollTop -= 14;
    else if (e.clientY > caixaLista.bottom - 48) listaEl.scrollTop += 14;
    const sob = document.elementFromPoint(e.clientX, e.clientY);
    const itemAlvo = sob && sob.closest ? sob.closest('.gc-item[data-id]') : null;
    listaEl.querySelectorAll('.gc-item.solta-antes, .gc-item.solta-depois')
      .forEach(el => el.classList.remove('solta-antes', 'solta-depois'));
    if (!itemAlvo || itemAlvo.dataset.id === arrastando.id) { arrastando.alvoId = null; return; }
    const caixa = itemAlvo.getBoundingClientRect();
    arrastando.antes = e.clientY < caixa.top + caixa.height / 2;
    arrastando.alvoId = itemAlvo.dataset.id;
    itemAlvo.classList.add(arrastando.antes ? 'solta-antes' : 'solta-depois');
  });
  const soltarArrasto = () => {
    if (!arrastando) return;
    const { id, alvoId, antes, item } = arrastando;
    arrastando = null;
    if (item) item.classList.remove('arrastando');
    $('#gc-lista').querySelectorAll('.gc-item.solta-antes, .gc-item.solta-depois')
      .forEach(el => el.classList.remove('solta-antes', 'solta-depois'));
    if (!alvoId) return;
    const antesOrdem = rascunho.produtos.map(p => p.id).join(',');
    rascunho.produtos = reordenarPorArrastar(rascunho.produtos, id, alvoId, antes);
    if (rascunho.produtos.map(p => p.id).join(',') !== antesOrdem) {
      marcarAlterado();
      showToast('Ordem mudada na lista. Toque em 💾 Salvar para os clientes verem.', 4000);
    }
    renderLista();
    renderEditor();
  };
  $('#gc-lista').addEventListener('pointerup', soltarArrasto);
  $('#gc-lista').addEventListener('pointercancel', soltarArrasto);

  // ---------- Editor da direita: um produto ----------
  function renderEditor() {
    const ed = $('#gc-editor');
    const p = rascunho.produtos.find(x => x.id === selecionadoId);
    overlay.querySelector('.gc-janela').classList.toggle('editando', Boolean(p)); // celular: lista OU produto
    $('#gc-tit-prod').textContent = p ? (p.nome || 'Produto novo') : '';
    $('#gc-sub-prod').textContent = p ? ((rascunho.categorias.find(c => c.id === p.categoriaId) || {}).nome || '') : '';
    if (!p) {
      ed.innerHTML = `
        <div class="gc-vazio">
          <p>👈 Escolha um produto na lista para editar, ou toque em <strong>+ Novo produto</strong> no topo da lista.</p>
          <p class="gc-dica">As mudanças só aparecem para os clientes depois de tocar em <strong>💾 Salvar</strong>.</p>
        </div>`;
      return;
    }
    const esgotado = Boolean(esgotadoAgora(p, AppState.lojaDados));
    const gT = (p.grupos || []).findIndex(g => g.tipo === 'tamanho');
    const tamanhos = gT >= 0 ? p.grupos[gT] : null;
    const gC = (p.grupos || []).findIndex(g => g.tipo === 'cor');
    const cores = gC >= 0 ? p.grupos[gC] : null;
    const outrosGrupos = (p.grupos || []).filter(g => g.tipo !== 'tamanho' && g.tipo !== 'cor').length;
    const varejo = ehVarejo();
    const grade = usaGrade(p);
    const foto = urlSegura(p.imagemUrl);
    p.grupos = p.grupos || [];

    // v310 Básico: só informações, foto e estoque simples. Completo: tudo.
    // O que fica escondido continua valendo (aviso abaixo lista o que está ativo).
    ed.classList.toggle('gc-basico', !completo());
    const ocultos = completo() ? [] : ocultosAtivosProduto(p, custos[p.id]);
    const atalhos = completo()
      ? [['info', '📝 Informações'], ['foto', '📷 Foto'], ['tamanhos', '📏 Tamanhos'], ...(varejo ? [['cores', '🎨 Cores']] : []), ['estoque', '📦 Estoque'], ['oferta', '🔥 Oferta'], ['opcoes', '🧩 Opções'], ['historico', '🕘 Histórico']]
      : [['info', '📝 Informações'], ['foto', '📷 Foto'], ['estoque', '📦 Estoque']];
    ed.innerHTML = `
      <nav class="gc2-chips" aria-label="Partes do produto">${atalhos.map(([k, t]) => `<button type="button" data-ir="${k}">${t}</button>`).join('')}</nav>
      <div class="gc-form">
        ${ocultos.length ? `<p class="gc-ocultos">🧰 No modo Completo este produto tem: ${esc(ocultos.join(', '))}. Continua valendo aqui no Básico. <button type="button" class="btn-outline-sm" data-acao="ver-completo">Ver no Completo</button></p>` : ''}
        ${p.cadastroIncompleto ? `<div class="tr-alerta">⚡ Cadastrado às pressas no caixa (cadastro relâmpago). Confira nome, preço, categoria, foto e custo.
          <button type="button" class="btn-outline-sm" data-acao="revisado" data-id="${esc(p.id)}">✔ Marcar como revisado</button></div>` : ''}
        <section class="gc-secao" data-secao-ir="info">
        <h4 class="gc-secao-titulo"><i>📝</i>Informações</h4>
        <label>Nome do produto <span class="gc-obrigatorio" title="Obrigatório">*</span></label>
        <input data-campo="nome" value="${esc(p.nome)}" maxlength="80" placeholder="${esc(exemplos.nome)}" />

        <label>Descrição curta <small>(opcional)</small> <small class="gc-contador" data-contador-descricao>${(p.descricao || '').length}/300</small></label>
        <textarea data-campo="descricao" rows="2" maxlength="300" placeholder="${esc(exemplos.descricao)}">${esc(p.descricao || '')}</textarea>
        <div class="gc-desc-ajuda">
          <button type="button" class="btn-outline-sm" data-acao="descricao-modelo" title="Modelo pelo ramo da loja: para que serve, tamanho, para quem">📝 Usar modelo</button>
          <button type="button" class="btn-outline-sm" data-acao="descricao-sugerir" title="Monta a descrição só com o que já está no cadastro (nome, categoria, tamanhos), sem inventar">✨ Sugerir pelo nome</button>
          <button type="button" class="btn-outline-sm" data-acao="descricao-copiar" title="Reaproveitar a descrição de um produto parecido da mesma categoria">📄 Copiar de parecido</button>
        </div>

        <div class="gc-linha">
          <div><label>Código de barras <small>(opcional)</small></label><p class="gc-dica">O código impresso na embalagem: bipe com a leitora, leia com a câmera ou digite. No caixa, bipar lança o produto na hora.</p>
            <div class="gc-codigo-linha">
              <input data-campo="codigoBarras" inputmode="numeric" maxlength="20" autocomplete="off" value="${esc(p.codigoBarras || '')}" placeholder="Ex: 7891000100103" aria-label="Código de barras" />
              <button type="button" class="gc-camera-btn" data-acao="ler-codigo" title="Ler o código com a câmera" aria-label="Ler código de barras com a câmera">📷</button>
            </div>
            ${estadoCodigoBarras(p)}
          </div>
          <div class="gc-so-completo"><label>Código curto <small>(opcional)</small></label><p class="gc-dica">Um número curto seu para achar rápido no caixa. Ex.: 015.</p>
            <input data-campo="codigo" maxlength="10" value="${esc(p.codigo || '')}" placeholder="Ex: 015" /></div>
        </div>

        <div class="gc-linha">
          <div>
            <label>Categoria <span class="gc-obrigatorio" title="Obrigatório">*</span></label>
            <select data-campo="categoriaId">
              ${rascunho.categorias.map(c => `<option value="${esc(c.id)}" ${c.id === p.categoriaId ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}
            </select>
          </div>
          ${(() => {
            const cat = rascunho.categorias.find(c => c.id === p.categoriaId);
            const subs = (cat && cat.subcategorias) || [];
            return subs.length ? `<div>
            <label>Subcategoria</label>
            <select data-campo="subcategoriaId">
              <option value="">— nenhuma —</option>
              ${subs.map(sb => `<option value="${esc(sb.id)}" ${sb.id === p.subcategoriaId ? 'selected' : ''}>${esc(sb.nome)}</option>`).join('')}
            </select>
          </div>` : '';
          })()}
          <div>
            <label>Preço (R$) <span class="gc-obrigatorio" title="Obrigatório">*</span></label>
            ${tamanhos ? `<input value="no tamanho" disabled title="O preço vem do tamanho escolhido" />` : `<input class="gc2-preco" data-campo="preco" inputmode="decimal" value="${centavosParaTexto(p.precoCentavos)}" placeholder="0,00" />`}
          </div>
        </div>
        <p class="gc-dica">${tamanhos ? 'O preço é o de cada tamanho (veja abaixo).' : p.grupos.length ? 'Produto com opções: o preço acima é somado ao das opções escolhidas. Para pizza por sabor, deixe 0,00.' : 'Preço final do produto.'}</p>
        <div class="gc-linha gc-so-completo">
          ${tamanhos ? '' : `<div><label>Preço de atacado (R$) <small>(opcional)</small></label><p class="gc-dica">Preço menor para quem compra em quantidade, no caixa.</p>
            <input data-campo="atacadoPreco" inputmode="decimal" value="${p.precoAtacadoCentavos ? centavosParaTexto(p.precoAtacadoCentavos) : ''}" placeholder="vazio = sem atacado" /></div>
          <div><label>A partir de (un.)</label><p class="gc-dica">Quantidade mínima para valer o atacado.</p>
            <input data-campo="atacadoQtd" inputmode="numeric" value="${p.qtdMinimaAtacado || ''}" placeholder="Ex.: 6" /></div>`}
          <div><label>Custo (R$) <small>(opcional) 🔒 só você vê</small></label><p class="gc-dica">Quanto você paga pelo produto, para ver sua margem.</p>
            <input data-campo="custo" inputmode="decimal" value="${custos[p.id] ? centavosParaTexto(custos[p.id]) : ''}" placeholder="quanto você paga" /></div>
        </div>
        ${!tamanhos && p.precoAtacadoCentavos && p.qtdMinimaAtacado ? `<p class="gc-dica gc-so-completo">No caixa, levando ${esc(p.qtdMinimaAtacado)} ou mais, cada um sai por ${formatarCentavos(p.precoAtacadoCentavos)}.</p>` : ''}
        ${(() => { const m = margemProduto(p.precoCentavos, custos[p.id]);
          if (!m) return Number(p.precoCentavos) > 0 ? '<p class="gc-dica gc-so-completo">🧾 Sem custo cadastrado: informe o custo acima para ver a margem deste produto.</p>' : '';
          return `<span class="gc2-margem gc-so-completo${m.abaixoDoCusto ? ' ruim' : ''}">${m.abaixoDoCusto
            ? `📉 Preço abaixo do custo: você perde ${formatarCentavos(-m.lucroCentavos)} em cada venda (margem ${m.percentual}%). Ao salvar, a tela pede confirmação.`
            : `📈 Margem ${m.percentual}% · lucro ${formatarCentavos(m.lucroCentavos)} por unidade`}</span>`; })()}
        <div class="gc-linha gc-so-completo">
          <label class="gc-check"><input type="checkbox" data-campo="destaque" ${p.destaque ? 'checked' : ''} /> ⭐ Destaque na vitrine</label>
          <label class="gc-check"><input type="checkbox" data-campo="seloNovo" ${p.seloNovo ? 'checked' : ''} /> ✨ Selo de novo</label>
          <label class="gc-check"><input type="checkbox" data-campo="ocultoVitrine" ${p.ocultoVitrine ? 'checked' : ''} /> 🙈 Oculto na vitrine (só vende na loja/PDV)</label>
        </div>
        <div class="gc-linha gc-so-completo">
          <div><label>Unidade de venda</label><p class="gc-dica">Para mercadinho, açougue e hortifruti: o preço pode ser por quilo ou litro.</p>
            <select data-campo="unidadeVenda">${UNIDADES_VENDA.map(([v, t]) => `<option value="${v}" ${(p.unidadeVenda || 'un') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
          <div><label>Peso (gramas) <small>(opcional)</small></label><p class="gc-dica">Com o peso, o cliente vê o preço por quilo.</p>
            <input data-campo="pesoGramas" type="number" min="0" inputmode="numeric" value="${Number(p.pesoGramas) > 0 ? esc(p.pesoGramas) : ''}" placeholder="ex.: 500" /></div>
        </div>
        ${precoPorPesoCentavos(p) ? `<p class="gc-dica gc-so-completo">Preço por peso para o cliente: <strong>${formatarCentavos(precoPorPesoCentavos(p).valorCentavos)}${precoPorPesoCentavos(p).rotulo}</strong>${sufixoUnidade(p) ? ` (preço cadastrado${sufixoUnidade(p)})` : ''}.</p>` : ''}

        </section>
        <details class="gc-secao gc-so-completo" data-secao="tamanhos" ${aberta('tamanhos', Boolean(tamanhos))}>
        <summary>📏 Tamanhos e preços <small>${tamanhos ? tamanhos.opcoes.map(o => esc(o.nome || '?')).join(' · ') : esc(exemplos.tamanhos.toLowerCase())}</small></summary>
        ${tamanhos ? `
          <p class="gc-dica">O cliente toca no produto, vê os tamanhos com o preço de cada um e escolhe um.</p>
          ${tamanhos.opcoes.map((o, oi) => `
            <div class="gc-opcao gc-opcao-pausa${o.pausada ? ' pausada' : ''}">
              <input data-g="${gT}" data-o="${oi}" data-ocampo="nome" data-antes="${esc(o.nome || '')}" value="${esc(o.nome || '')}" placeholder="${esc(exemplos.tamanhos)}" />
              <input data-g="${gT}" data-o="${oi}" data-ocampo="preco" inputmode="decimal" value="${centavosParaTexto(o.precoCentavos)}" placeholder="0,00" />
              <button class="btn-outline-sm gc-pausar${o.pausada ? ' on' : ''}" data-acao="pausar-opcao" data-g="${gT}" data-o="${oi}" title="${o.pausada ? 'Acabou: toque para voltar a vender' : 'Toque quando este tamanho acabar'}" aria-pressed="${o.pausada ? 'true' : 'false'}">${o.pausada ? '▶ Voltar' : '⏸ Acabou'}</button>
              <button class="btn-outline-sm" data-acao="rem-opcao" data-g="${gT}" data-o="${oi}" title="Remover tamanho">✕</button>
            </div>`).join('')}
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="btn-outline-sm" data-acao="add-opcao" data-g="${gT}">+ Tamanho</button>
            <button class="btn-outline-sm gc-perigo" data-acao="rem-tamanhos">Tirar tamanhos</button>
          </div>`
        : `<p class="gc-dica">Use quando o mesmo produto tem vários tamanhos com preços diferentes. Comece por um modelo pronto do seu ramo e só ajuste os preços:</p>
           <div class="gc-modelos">${modelosVariacaoDoRamo(AppState.lojaDados).map(m => `<button type="button" class="btn-outline-sm" data-acao="modelo-variacao" data-modelo="${esc(m.id)}">📏 ${esc(m.titulo)}: ${esc(m.opcoes.join(' · '))}</button>`).join('')}</div>
           <button class="btn-outline-sm gc-largo" data-acao="add-tamanhos">+ Adicionar tamanhos na mão</button>`}
        </details>
        ${varejo ? `
        <details class="gc-secao gc-so-completo" data-secao="cores" ${aberta('cores', Boolean(cores))}>
        <summary>🎨 Cores <small>${cores ? cores.opcoes.map(o => esc(o.nome || '?')).join(' · ') : esc(exemplos.cores.toLowerCase())}</small></summary>
        ${cores ? `
          <p class="gc-dica">O cliente escolhe uma cor. Todas custam o mesmo preço do tamanho.</p>
          ${cores.opcoes.map((o, oi) => `
            <div class="gc-opcao gc-opcao-cor">
              <input data-g="${gC}" data-o="${oi}" data-ocampo="nome" data-antes="${esc(o.nome || '')}" value="${esc(o.nome || '')}" placeholder="${esc(exemplos.cores)}" />
              <button class="btn-outline-sm" data-acao="rem-opcao" data-g="${gC}" data-o="${oi}" title="Remover cor">✕</button>
            </div>`).join('')}
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="btn-outline-sm" data-acao="add-opcao" data-g="${gC}">+ Cor</button>
            <button class="btn-outline-sm gc-perigo" data-acao="rem-cores">Tirar cores</button>
          </div>`
        : `<p class="gc-dica">Para roupa, sapato, capinha... O cliente escolhe a cor na hora de comprar.</p>
           <button class="btn-outline-sm gc-largo" data-acao="add-cores">+ Adicionar cores</button>`}
        </details>` : ''}
        <section class="gc-secao" data-secao-ir="foto">
        <h4 class="gc-secao-titulo"><i>📷</i>Foto</h4>
        <p class="gc-dica">${esc(orientacaoFoto('produto'))}</p>
        <div class="gc-foto-linha">
          <div class="gc-foto" style="background:${reservaFotoProduto(p, rascunho.categorias.find(c => c.id === p.categoriaId)).cor}"><span class="gc-reserva" aria-hidden="true">${esc(reservaFotoProduto(p, rascunho.categorias.find(c => c.id === p.categoriaId)).texto)}</span>${foto ? `<img src="${esc(foto)}" alt="" style="position:absolute; inset:0;" onerror="this.remove();var a=document.querySelector('[data-foto-quebrada]');if(a)a.hidden=false;" />` : ''}</div>
          <div style="flex:1; display:flex; flex-direction:column; gap:6px;">
            <button class="btn-outline-sm" data-acao="enviar-foto">📷 ${foto ? 'Trocar foto' : 'Enviar foto'}</button>
            ${foto ? '<button class="btn-outline-sm" data-acao="reenquadrar-foto">✂️ Reenquadrar foto atual</button>' : ''}
            <input class="gc-so-completo" data-campo="imagemUrl" value="${esc(p.imagemUrl || '')}" placeholder="ou cole um link https://..." />
            <button class="btn-outline-sm gc-so-completo" data-acao="foto-do-link">🔗 Usar o link e enquadrar</button>
          </div>
        </div>
        <p class="gc-foto-quebrada" data-foto-quebrada hidden>⚠️ Esta foto não carregou: o link pode estar quebrado ou o site bloqueia a leitura. Para o cliente aparece a reserva colorida. Envie a foto pelo botão 📷 ou cole outro link e toque em "Usar o link e enquadrar".</p>
        ${foto ? `<div class="gc-foto-previa-cliente" aria-label="Prévia como o cliente vê">
          <figure class="previa-cartao"><img src="${esc(foto)}" alt="" onerror="this.closest('figure').style.display='none'" /><figcaption>cartão na vitrine<br /><strong>${esc(p.nome || 'Produto')}</strong>${p.precoCentavos ? ` · ${esc(formatarCentavos(p.precoCentavos))}` : ''}</figcaption></figure>
          <figure class="previa-detalhe"><img src="${esc(foto)}" alt="" onerror="this.closest('figure').style.display='none'" /><figcaption>foto grande ao abrir o produto</figcaption></figure>
        </div>` : ''}
        ${varejo ? `
          <label class="gc-so-completo" style="margin-top:12px;">Mais fotos <small>(até 4: costas, detalhe, no corpo...)</small></label>
          <div class="gc-galeria gc-so-completo">
            ${(p.fotosExtras || []).map((u, i) => `
              <div class="gc-galeria-item"><img src="${esc(urlSegura(u))}" alt="" loading="lazy" onerror="this.style.display='none'" />
                <button type="button" class="gc-foto-reenquadrar" title="Reenquadrar esta foto" data-acao="foto-extra-reenquadrar" data-i="${i}">✂️</button>
                <button type="button" title="Usar como foto principal" data-acao="foto-principal" data-i="${i}">★</button>
                <button type="button" title="Remover foto" data-acao="foto-remover" data-i="${i}">✕</button>
              </div>`).join('')}
            ${(p.fotosExtras || []).length < 4 ? `<button type="button" class="gc-galeria-add" data-acao="foto-extra" ${foto ? '' : 'disabled title="Envie a foto principal primeiro"'}>📷<span>+ Foto</span></button>` : ''}
          </div>` : ''}

        </section>
        <details class="gc-secao" data-secao="estoque" ${aberta('estoque', esgotado || p.controlarEstoque)}>
        <summary>📦 Disponibilidade e estoque <small>${produtoPausado(p) ? (faltaNoProduto(p) ? '📝 rascunho' : '⏸ pausado') : esgotado ? '⛔ esgotado' : grade ? `${totalGrade(p)} em estoque` : p.controlarEstoque ? `${esc(estoqueAtual(p, AppState.lojaDados))} em estoque` : 'à venda'}</small></summary>
        <label class="gc-check"><input type="checkbox" data-campo="pausado" ${produtoPausado(p) ? 'checked' : ''} /> ⏸ Pausado (a loja tirou de venda)</label>
        <p class="gc-dica" style="margin-top:-4px;">Pausado é a loja que tirou de venda e volta quando você desmarcar. Esgotado é o estoque que acabou: volta repondo a quantidade. São coisas diferentes.</p>
        ${grade && !completo() ? `<p class="gc-dica">📦 ${totalGrade(p)} em estoque no total. O estoque por tamanho/cor fica no modo Completo.</p>` : ''}
        ${varejo && (tamanhos || cores) ? `
          <label class="gc-check gc-so-completo"><input type="checkbox" data-campo="controlarGrade" ${grade ? 'checked' : ''} /> Controlar estoque por ${tamanhos && cores ? 'tamanho e cor' : tamanhos ? 'tamanho' : 'cor'}</label>
          ${grade ? (() => {
            const { tamanhos: ts, cores: cs } = eixosGrade(p);
            return `<div class="gc-grade-scroll gc-so-completo"><table class="gc-grade">
              <tr><th></th>${cs.map(c => `<th>${c === '-' ? 'Qtd.' : esc(c)}</th>`).join('')}</tr>
              ${ts.map(t => `<tr><th>${t === '-' ? 'Qtd.' : esc(t)}</th>${cs.map(c => { const k = chaveGradeNomes(t === '-' ? null : t, c === '-' ? null : c); return `<td><input type="number" min="0" inputmode="numeric" data-grade="${esc(k)}" value="${Number(p.estoqueGrade[k]) || 0}" aria-label="${esc(k.replace('|', ' '))}" /></td>`; }).join('')}</tr>`).join('')}
            </table></div>
            <p class="gc-dica gc-so-completo">Quantas peças tem de cada uma. Cada venda tira 1 da combinação escolhida; com 0, o cliente não consegue escolher aquela opção.</p>`;
          })() : ''}` : ''}
        ${grade ? '' : `${esgotado && !produtoPausado(p) ? '<p class="gc-dica">⛔ <strong>Esgotado:</strong> o estoque acabou. Reponha a quantidade abaixo para voltar a vender.</p>' : ''}
        <div class="gc-linha">
          <div><label>📦 Quantidade em estoque <small>(vazio = sem controle)</small></label>
            <input data-campo="estoqueQtd" type="number" min="0" inputmode="numeric" placeholder="ex: 24" value="${p.controlarEstoque ? esc(estoqueAtual(p, AppState.lojaDados)) : ''}" /></div>
          <div class="gc-so-completo"><label>🔁 Repor todo dia para <small>(opcional)</small></label>
            <input data-campo="estoqueDiario" type="number" min="0" inputmode="numeric" placeholder="ex: 30" value="${Number(p.estoqueDiario) > 0 ? esc(p.estoqueDiario) : ''}" /></div>
        </div>
        <p class="gc-dica" style="margin-top:-4px;">Cada venda tira do estoque sozinha. Quando chega a 0, aparece "Esgotado" no cardápio${Number(p.estoqueDiario) > 0 ? ' e volta cheio no dia seguinte' : ''}.</p>`}
        ${temCozinha() ? (() => {
          const cat = rascunho.categorias.find(c => c.id === p.categoriaId);
          const daCat = !(cat && cat.vaiParaKds === false);
          const v = p.vaiParaKds === true ? 'sim' : p.vaiParaKds === false ? 'nao' : '';
          const rot = rotuloPreparo(AppState.lojaDados);
          return `<label class="gc-so-completo">${rot.icone} Vai para a tela da ${rot.nome}?</label>
        <select class="gc-so-completo" data-campo="vaiParaKds">
          <option value="" ${v === '' ? 'selected' : ''}>Igual à categoria${cat ? ` (${esc(cat.nome)}: ${daCat ? 'vai' : 'não vai'})` : ''}</option>
          <option value="sim" ${v === 'sim' ? 'selected' : ''}>Sim, sempre vai</option>
          <option value="nao" ${v === 'nao' ? 'selected' : ''}>Não vai (o balcão entrega direto)</option>
        </select>
        <p class="gc-dica gc-so-completo" style="margin-top:4px;">Vale para o balcão, as mesas e os pedidos do site. Ex.: em Bebidas sem cozinha, marque "Sim" só no suco natural.</p>`;
        })() : ''}

        </details>
        <details class="gc-secao gc-so-completo" data-secao="oferta" ${aberta('oferta', Boolean(p.oferta && p.oferta.precoCentavos))}>
        <summary>🔥 Oferta <small>${p.oferta && p.oferta.precoCentavos ? `por ${formatarCentavos(p.oferta.precoCentavos)}${textoContagemOferta(p.oferta) ? ` · ${esc(textoContagemOferta(p.oferta))}` : ''}` : 'nenhuma'}</small></summary>
        <div class="gc-linha">
          <div>
            <label>De (preço normal)</label>
            <input value="${centavosParaTexto(p.precoCentavos)}" disabled />
          </div>
          <div>
            <label>Por (preço da oferta)</label>
            <input data-campo="ofertaPreco" inputmode="decimal" value="${p.oferta && p.oferta.precoCentavos ? centavosParaTexto(p.oferta.precoCentavos) : ''}" placeholder="vazio = sem oferta" />
          </div>
        </div>
        <div class="gc-dias">
          ${DIAS_OFERTA.map(([d, nome]) => `<label class="gc-dia"><input type="checkbox" data-dia="${d}" ${p.oferta && (p.oferta.dias || []).includes(d) ? 'checked' : ''} /> ${nome}</label>`).join('')}
        </div>
        <p class="gc-dica">Nos dias marcados o cliente vê "de ${formatarCentavos(p.precoCentavos || 0)} por ..." e paga o preço da oferta. Nos outros dias vale o preço normal.</p>
        <div class="gc-linha">
          <div><label>Começa em <small>(opcional)</small></label><p class="gc-dica">Oferta programada: ex. sexta às 18h.</p>
            <input data-campo="ofertaInicio" type="datetime-local" value="${esc((p.oferta && p.oferta.inicioEm ? String(p.oferta.inicioEm).slice(0, 16) : ''))}" /></div>
          <div><label>Termina em <small>(opcional)</small></label><p class="gc-dica">Ex. domingo às 23h59. Depois volta o preço normal sozinho.</p>
            <input data-campo="ofertaFim" type="datetime-local" value="${esc((p.oferta && p.oferta.fimEm ? String(p.oferta.fimEm).slice(0, 16) : ''))}" /></div>
          <div><label>Limite de quantidade <small>(opcional)</small></label><p class="gc-dica">Ex.: só 20 un. na oferta. A contagem é do servidor, pelas vendas.</p>
            <input data-campo="ofertaLimite" type="number" min="1" inputmode="numeric" value="${p.oferta && Number(p.oferta.limiteQtd) > 0 ? esc(p.oferta.limiteQtd) : ''}" placeholder="sem limite" /></div>
        </div>
        ${(() => { const e = estadoOfertaProgramada(p.oferta);
          if (!e || (!e.limiteQtd && !e.inicioEm && !e.fimEm)) return '';
          return `<p class="gc-dica">🔥 ${e.aindaNaoComecou ? 'Ainda não começou. ' : e.jaTerminou ? 'Já terminou. ' : e.esgotouLimite ? 'Limite esgotado: vale o preço normal. ' : 'Valendo agora. '}${e.limiteQtd ? `Vendidos na oferta: ${e.vendidos} de ${e.limiteQtd} (restam ${e.restam}).` : ''} ${textoContagemOferta(p.oferta) ? esc(textoContagemOferta(p.oferta)) + '.' : ''}</p>
          ${e.vendidos > 0 ? '<button type="button" class="btn-outline-sm" data-acao="oferta-zerar-vendidos">↩ Zerar a contagem de vendidos</button>' : ''}`; })()}

        </details>
        <details class="gc-secao gc-so-completo" data-secao="opcoes" ${aberta('opcoes', outrosGrupos > 0)}>
        <summary>🧩 Opções: sabores, bordas, adicionais <small>${outrosGrupos ? `${outrosGrupos} grupo(s)` : 'nenhuma'}</small></summary>
        <p class="gc-dica">Use para o cliente escolher: sabores da pizza, ponto da carne, borda, adicionais. Ex.: grupo "Sabores", escolha de 1 até 2.</p>
        <div id="gc-grupos">
          ${p.grupos.map((g, gi) => (g.tipo === 'tamanho' || g.tipo === 'cor') ? '' : `
            <div class="gc-grupo">
              <div class="gc-linha">
                <div style="flex:2;">
                  <label>Título do grupo</label>
                  <input data-g="${gi}" data-gcampo="titulo" value="${esc(g.titulo || '')}" placeholder="${esc(exemplos.grupo)}" />
                </div>
                <div>
                  <label>Mínimo</label>
                  <input data-g="${gi}" data-gcampo="minimo" type="number" min="0" value="${Number(g.minimo) || 0}" />
                </div>
                <div>
                  <label>Máximo</label>
                  <input data-g="${gi}" data-gcampo="maximo" type="number" min="1" value="${Number(g.maximo) || 1}" />
                </div>
              </div>
              <label>Como cobrar</label>
              <select data-g="${gi}" data-gcampo="regraDePreco">
                ${REGRAS.map(r => `<option value="${r.valor}" ${(g.regraDePreco || 'SOMA') === r.valor ? 'selected' : ''}>${r.nome}</option>`).join('')}
              </select>
              <div class="gc-opcoes">
                ${(g.opcoes || []).map((o, oi) => `
                  <div class="gc-opcao gc-opcao-pausa${o.pausada ? ' pausada' : ''}">
                    <input data-g="${gi}" data-o="${oi}" data-ocampo="nome" value="${esc(o.nome || '')}" placeholder="${esc(exemplos.opcao)}" />
                    <input data-g="${gi}" data-o="${oi}" data-ocampo="preco" inputmode="decimal" value="${centavosParaTexto(o.precoCentavos)}" placeholder="0,00" />
                    <button class="btn-outline-sm gc-pausar${o.pausada ? ' on' : ''}" data-acao="pausar-opcao" data-g="${gi}" data-o="${oi}" title="${o.pausada ? 'Acabou: toque para voltar a vender' : 'Toque quando esta opção acabar'}" aria-pressed="${o.pausada ? 'true' : 'false'}">${o.pausada ? '▶ Voltar' : '⏸ Acabou'}</button>
                    <button class="btn-outline-sm" data-acao="rem-opcao" data-g="${gi}" data-o="${oi}" title="Remover opção">✕</button>
                  </div>
                `).join('')}
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button class="btn-outline-sm" data-acao="add-opcao" data-g="${gi}">+ Opção</button>
                <button class="btn-outline-sm gc-perigo" data-acao="rem-grupo" data-g="${gi}">Remover grupo</button>
              </div>
            </div>
          `).join('')}
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn-outline-sm gc-largo" data-acao="add-grupo">+ Adicionar grupo de opções</button>
          <button class="btn-outline-sm gc-largo" data-acao="copiar-opcoes" title="Copiar tamanhos, cores e grupos de outro produto">📄 Copiar opções de outro produto</button>
        </div>
        </details>

        <details class="gc-secao gc-so-completo" data-secao="historico" ${aberta('historico', false)}>
        <summary>🕘 Histórico <small>quem alterou o quê e quando</small></summary>
        ${(() => { const doProduto = historico.filter(h => h.produtoId === p.id).slice(0, 30);
          if (!doProduto.length) return '<p class="gc-dica">Nenhuma alteração guardada ainda. Preço, estoque, pausa, nome, foto, oferta e custo passam a ficar registrados aqui a cada salvamento, com quem mudou.</p>';
          return `<ul class="gc-historico">${doProduto.map(h => `<li>
            <span><strong>${esc(h.rotulo || h.campo)}</strong>: ${esc(h.de || '—')} → <strong>${esc(h.para || '—')}</strong>
            <small>${h.em ? new Date(h.em).toLocaleString('pt-BR') : ''}${h.por ? ` · por ${esc(h.por)}` : ''}</small></span>
            ${h.campo === 'preco' && Number(h.deCentavos) > 0 && Number(h.deCentavos) !== Number(p.precoCentavos)
              ? `<button type="button" class="btn-outline-sm" data-acao="voltar-preco" data-preco="${Number(h.deCentavos)}" title="Voltar o preço para ${esc(h.de)}">↩ Voltar para ${esc(h.de)}</button>` : ''}
          </li>`).join('')}</ul>`; })()}
        </details>

        <div class="gc-rodape">
          <button class="btn-outline-sm" data-acao="duplicar">📄 Duplicar</button>
          <button class="btn-outline-sm gc-perigo" data-acao="excluir">${idsNaAbertura.has(p.id) ? '🗑️ Excluir produto' : '🗑️ Descartar rascunho'}</button>
        </div>
      </div>
    `;
  }

  // Digitação nos campos: atualiza o rascunho sem redesenhar (para não perder o cursor)
  $('#gc-editor').oninput = (e) => {
    const p = rascunho.produtos.find(x => x.id === selecionadoId);
    if (!p) return;
    const el = e.target;
    const campo = el.dataset.campo;
    if (campo === 'nome' || campo === 'descricao') {
      p[campo] = el.value;
      if (campo === 'descricao') { const c = $('#gc-editor [data-contador-descricao]'); if (c) c.textContent = `${el.value.length}/300`; }
    }
    else if (campo === 'pesoGramas') { const n = Math.round(Number(el.value) || 0); if (n > 0) p.pesoGramas = Math.min(n, 1000000); else delete p.pesoGramas; }
    else if (campo === 'ofertaInicio' || campo === 'ofertaFim') {
      p.oferta = p.oferta || { precoCentavos: 0, dias: [] };
      const chave = campo === 'ofertaInicio' ? 'inicioEm' : 'fimEm';
      if (el.value) p.oferta[chave] = new Date(el.value).toISOString(); else delete p.oferta[chave];
    }
    else if (campo === 'ofertaLimite') {
      p.oferta = p.oferta || { precoCentavos: 0, dias: [] };
      const n = Math.round(Number(el.value) || 0);
      if (n >= 1) p.oferta.limiteQtd = Math.min(n, 100000); else delete p.oferta.limiteQtd;
    }
    else if (campo === 'codigoBarras') { p.codigoBarras = el.value.replace(/[^0-9A-Za-z-]/g, '').slice(0, 20); delete p.codigoBarrasInterno; }
    else if (campo === 'codigo') p.codigo = el.value.replace(/[^0-9A-Za-z-]/g, '').slice(0, 10);
    else if (campo === 'imagemUrl') p.imagemUrl = el.value.trim();
    else if (el.dataset.grade !== undefined) {
      estoqueEditado.add(p.id);
      p.estoqueGrade = p.estoqueGrade || {};
      p.estoqueGrade[el.dataset.grade] = Math.max(0, Math.round(Number(el.value) || 0));
    }
    else if (campo === 'estoqueQtd') {
      estoqueEditado.add(p.id);
      if (el.value.trim() === '' && !(Number(p.estoqueDiario) > 0)) { delete p.controlarEstoque; delete p.estoque; }
      else { p.controlarEstoque = true; p.estoque = Math.max(0, Math.round(Number(el.value) || 0)); p.estoqueRepostoEm = diaDaLoja(AppState.lojaDados); }
    } else if (campo === 'estoqueDiario') {
      estoqueEditado.add(p.id);
      const n = Math.max(0, Math.round(Number(el.value) || 0));
      if (n > 0) { p.estoqueDiario = n; if (!p.controlarEstoque) { p.controlarEstoque = true; p.estoque = n; } p.estoqueRepostoEm = diaDaLoja(AppState.lojaDados); }
      else delete p.estoqueDiario;
    }
    else if (campo === 'preco') p.precoCentavos = reaisParaCentavos(el.value);
    else if (campo === 'atacadoPreco') { const v = el.value.trim() ? reaisParaCentavos(el.value) : 0; if (v > 0) p.precoAtacadoCentavos = v; else delete p.precoAtacadoCentavos; }
    else if (campo === 'atacadoQtd') { const n = Math.round(Number(el.value) || 0); if (n >= 2) p.qtdMinimaAtacado = Math.min(n, 9999); else delete p.qtdMinimaAtacado; }
    else if (campo === 'custo') { const v = el.value.trim() ? reaisParaCentavos(el.value) : 0; if (v > 0) custos[p.id] = v; else delete custos[p.id]; custosMudou = true; }
    else if (campo === 'ofertaPreco') {
      p.oferta = p.oferta || { dias: [] };
      p.oferta.precoCentavos = el.value.trim() ? reaisParaCentavos(el.value) : 0;
    }
    else if (el.dataset.gcampo) {
      const g = p.grupos[Number(el.dataset.g)];
      g[el.dataset.gcampo] = el.dataset.gcampo === 'titulo' ? el.value : Number(el.value);
    } else if (el.dataset.ocampo) {
      const o = p.grupos[Number(el.dataset.g)].opcoes[Number(el.dataset.o)];
      if (el.dataset.ocampo === 'nome') o.nome = el.value;
      else o.precoCentavos = reaisParaCentavos(el.value);
    } else return;
    marcarAlterado();
    if (campo === 'nome') $('#gc-tit-prod').textContent = p.nome || 'Produto novo';
    if (campo === 'nome' || campo === 'preco' || el.dataset.ocampo === 'preco') renderLista();
  };

  // Mudanças que redesenham (selects, checkbox, foto)
  $('#gc-editor').onchange = (e) => {
    const p = rascunho.produtos.find(x => x.id === selecionadoId);
    if (!p) return;
    const el = e.target;
    if (el.dataset.dia) {
      p.oferta = p.oferta || { precoCentavos: 0, dias: [] };
      p.oferta.dias = DIAS_OFERTA.map(([d]) => d).filter(d => d === el.dataset.dia ? el.checked : (p.oferta.dias || []).includes(d));
      marcarAlterado();
      return;
    }
    if (el.dataset.campo === 'categoriaId') {
      p.categoriaId = el.value;
      const cat = rascunho.categorias.find(c => c.id === p.categoriaId);
      if (!(cat && (cat.subcategorias || []).some(sb => sb.id === p.subcategoriaId))) delete p.subcategoriaId;
    } else if (el.dataset.ocampo === 'nome' && el.dataset.antes !== undefined) {
      // Renomeou um tamanho/cor: a quantidade da grade acompanha o nome novo
      const g = p.grupos[Number(el.dataset.g)];
      const antes = el.dataset.antes.trim(), depois = el.value.trim();
      if (usaGrade(p) && antes && depois && antes !== depois) {
        const pos = g.tipo === 'cor' ? 1 : 0;
        p.estoqueGrade = Object.fromEntries(Object.entries(p.estoqueGrade).map(([k, v]) => { const partes = k.split('|'); if (partes[pos] === antes) partes[pos] = depois; return [partes.join('|'), v]; }));
      }
      if (usaGrade(p)) { const antigo = p.estoqueGrade; p.estoqueGrade = Object.fromEntries(chavesGrade(p).map(k => [k, Number(antigo[k]) || 0])); }
    } else if (el.dataset.campo === 'controlarGrade') {
      estoqueEditado.add(p.id);
      if (el.checked) {
        const antigo = p.estoqueGrade || {};
        p.estoqueGrade = Object.fromEntries(chavesGrade(p).map(k => [k, Number(antigo[k]) || 0]));
        // A quantidade que já tinha não some: entra na primeira combinação
        const tinha = p.controlarEstoque ? Math.max(0, Math.round(Number(p.estoque) || 0)) : 0;
        if (tinha > 0 && totalGrade(p) === 0) p.estoqueGrade[chavesGrade(p)[0]] = tinha;
        p.controlarGrade = true;
        delete p.controlarEstoque; delete p.estoque; delete p.estoqueDiario;
        secoesAbertas.set(`${p.id}:estoque`, true);
      } else {
        // Desligar a grade vira estoque único com o total — nunca apaga a quantidade
        const total = totalGrade(p);
        delete p.controlarGrade; delete p.estoqueGrade;
        p.controlarEstoque = true; p.estoque = total; p.estoqueRepostoEm = diaDaLoja(AppState.lojaDados);
      }
    } else if (el.dataset.campo === 'subcategoriaId') {
      if (el.value) p.subcategoriaId = el.value; else delete p.subcategoriaId;
    }
    else if (el.dataset.campo === 'vaiParaKds') {
      if (el.value === 'sim') p.vaiParaKds = true; else if (el.value === 'nao') p.vaiParaKds = false; else delete p.vaiParaKds;
    }
    else if (el.dataset.campo === 'pausado') {
      if (el.checked) p.pausado = true;
      else {
        const falta = faltaNoProduto(p);
        if (falta) {
          el.checked = true;
          popupExplicacao(`"${p.nome || 'Produto novo'}" ainda é um rascunho: falta ${falta === 'nome' ? 'escrever o nome' : 'informar o preço'} para ele ir à venda.`);
          return;
        }
        delete p.pausado;
      }
    }
    else if (el.dataset.campo === 'esgotado') {
      estoqueEditado.add(p.id);
      if (el.checked) { p.controlarEstoque = true; p.estoque = 0; p.estoqueRepostoEm = diaDaLoja(AppState.lojaDados); }
      else if (Number(p.estoqueDiario) > 0) { p.estoque = Number(p.estoqueDiario); p.estoqueRepostoEm = diaDaLoja(AppState.lojaDados); }
      else { delete p.controlarEstoque; delete p.estoque; }
    } else if (el.dataset.gcampo === 'regraDePreco') {
      p.grupos[Number(el.dataset.g)].regraDePreco = el.value;
      marcarAlterado();
      return;
    } else if (el.dataset.campo === 'codigoBarras') {
      // Ao sair do campo: duplicado e dígito verificador conferidos na hora
      if (conferindoCodigo) return;
      conferindoCodigo = true;
      conferirCodigoProduto(p, p.codigoBarras)
        .then(() => { renderEditor(); })
        .finally(() => { conferindoCodigo = false; });
      marcarAlterado();
      return;
    } else if (el.dataset.campo === 'destaque' || el.dataset.campo === 'seloNovo' || el.dataset.campo === 'ocultoVitrine') {
      if (el.checked) p[el.dataset.campo] = true; else delete p[el.dataset.campo];
    } else if (el.dataset.campo === 'unidadeVenda') {
      if (el.value && el.value !== 'un') p.unidadeVenda = el.value; else delete p.unidadeVenda;
    } else if (el.dataset.campo !== 'imagemUrl') return;
    marcarAlterado();
    renderLista();
    renderEditor();
  };

  $('#gc-editor').onclick = async (e) => {
    // Atalhos do topo: abre a parte escolhida e rola até ela
    const ir = e.target.closest('[data-ir]');
    if (ir) {
      const sec = $('#gc-editor').querySelector(`[data-secao="${ir.dataset.ir}"], [data-secao-ir="${ir.dataset.ir}"]`);
      if (!sec) return;
      if (sec.tagName === 'DETAILS') sec.open = true;
      $('#gc-editor').querySelectorAll('[data-ir]').forEach(b => b.classList.toggle('on', b === ir));
      const chips = $('#gc-editor').querySelector('.gc2-chips');
      const ed = $('#gc-editor');
      ed.scrollTo({ top: Math.max(0, sec.getBoundingClientRect().top - ed.getBoundingClientRect().top + ed.scrollTop - (chips ? chips.offsetHeight : 0) - 8), behavior: 'smooth' });
      return;
    }
    const alvo = e.target.closest('[data-acao]');
    if (!alvo) return;
    const p = rascunho.produtos.find(x => x.id === selecionadoId);
    if (!p) return;
    const gi = Number(alvo.dataset.g);
    const acao = alvo.dataset.acao;

    if (acao === 'ler-codigo') {
      abrirLeitorCamera({
        titulo: '📷 Ler código de barras',
        instrucao: `Aponte para o código da embalagem de "${p.nome || 'produto novo'}".`,
        aoLer: async (codigo) => {
          if (String(codigo).trim().length > 20) {
            popupExplicacao('Isso que a câmera leu é um QR ou texto longo, não um código de barras de produto. Aponte para o código de barras da embalagem.');
            return false;
          }
          const v = validarCodigoBarras(codigo);
          const aceito = await conferirCodigoProduto(p, v.codigo, { daCamera: true });
          if (!aceito) { renderEditor(); return selecionadoId !== p.id; } // abriu o outro produto: fecha a câmera junto
          p.codigoBarras = v.codigo;
          marcarAlterado();
          renderLista();
          renderEditor();
          showToast(`✔ Código ${v.codigo} lido. Toque em 💾 Salvar para valer.`, 5000);
          return true;
        },
        aoFechar: () => focarCampoCodigo()
      });
      return;
    }
    if (acao === 'confirmar-codigo-interno') {
      p.codigoBarrasInterno = true;
      marcarAlterado();
      renderEditor();
      showToast('✔ Código interno confirmado. Toque em 💾 Salvar para valer.');
      return;
    }
    if (acao === 'ver-completo') {
      modo = 'completo';
      guardarLocal(`gc-modo-${AppState.lojaId}`, modo);
      pintarModo();
      renderLista();
      renderEditor();
      return;
    }
    if (acao === 'revisado') { delete p.cadastroIncompleto; marcarAlterado(); renderLista(); renderEditor(); showToast('✔ Marcado como revisado. Toque em 💾 Salvar.'); return; }
    if (acao === 'foto-extra') {
      alvo.disabled = true;
      enviarFoto('produto', { previa: { nome: p.nome, precoTexto: p.precoCentavos ? formatarCentavos(p.precoCentavos) : '' } }).then(url => {
        alvo.disabled = false;
        if (!url || !rascunho.produtos.includes(p)) return;
        p.fotosExtras = [...(p.fotosExtras || []), url].slice(0, 4);
        marcarAlterado(); renderEditor();
        showToast('Foto adicionada! Toque em 💾 Salvar para publicar.');
      });
      return;
    }
    if (acao === 'foto-extra-reenquadrar') {
      const i = Number(alvo.dataset.i);
      alvo.disabled = true;
      reenquadrarFoto((p.fotosExtras || [])[i], 'produto', { previa: { nome: p.nome, precoTexto: p.precoCentavos ? formatarCentavos(p.precoCentavos) : '' } }).then(url => {
        alvo.disabled = false;
        if (!url || !rascunho.produtos.includes(p)) return;
        p.fotosExtras[i] = url;
        marcarAlterado(); renderEditor();
        showToast('Foto reenquadrada! Toque em 💾 Salvar para publicar.');
      });
      return;
    }
    if (acao === 'foto-principal' || acao === 'foto-remover') {
      const i = Number(alvo.dataset.i);
      const extras = [...(p.fotosExtras || [])];
      if (acao === 'foto-principal') { const nova = extras[i]; extras[i] = p.imagemUrl; p.imagemUrl = nova; }
      else extras.splice(i, 1);
      p.fotosExtras = extras.filter(u => urlSegura(u));
      marcarAlterado(); renderLista(); renderEditor();
      return;
    }
    if (acao === 'enviar-foto' || acao === 'reenquadrar-foto' || acao === 'foto-do-link') {
      alvo.disabled = true;
      const previaFoto = { nome: p.nome, precoTexto: p.precoCentavos ? formatarCentavos(p.precoCentavos) : '' };
      const pedir = acao === 'enviar-foto' ? enviarFoto('produto', { previa: previaFoto })
        : acao === 'reenquadrar-foto' ? reenquadrarFoto(p.imagemUrl, 'produto', { previa: previaFoto })
        : enviarFotoDeLink(p.imagemUrl, 'produto', { previa: previaFoto });
      pedir.then(url => {
        alvo.disabled = false;
        if (!url || !rascunho.produtos.includes(p)) return;
        p.imagemUrl = url;
        marcarAlterado();
        renderLista();
        renderEditor();
        showToast('Foto pronta! Toque em 💾 Salvar para publicar.');
      });
      return;
    }
    if (acao === 'descricao-modelo' || acao === 'descricao-sugerir' || acao === 'descricao-copiar') {
      const aplicarDescricao = async (texto, origem) => {
        if (!texto) { popupExplicacao('Não achei o que usar aqui ainda. Escreva o nome do produto primeiro, ou copie de um produto parecido que já tenha descrição.'); return; }
        if ((p.descricao || '').trim() && !await popupConfirmacao(`Trocar a descrição atual por ${origem}? A descrição de agora se perde nesta tela (dá para descartar as alterações antes de salvar).`, 'Trocar descrição')) return;
        p.descricao = texto.slice(0, 300);
        marcarAlterado(); renderEditor();
        showToast('📝 Descrição pronta. Confira o texto e toque em 💾 Salvar.', 5000);
      };
      if (acao === 'descricao-modelo') { await aplicarDescricao(modeloDescricaoDoRamo(AppState.lojaDados), 'o modelo do ramo'); return; }
      if (acao === 'descricao-sugerir') {
        await aplicarDescricao(sugestaoDescricao(p, rascunho.categorias.find(c => c.id === p.categoriaId)), 'a sugestão pelo nome');
        return;
      }
      const parecidos = rascunho.produtos.filter(x => x.id !== p.id && x.categoriaId === p.categoriaId && String(x.descricao || '').trim());
      const outros = rascunho.produtos.filter(x => x.id !== p.id && x.categoriaId !== p.categoriaId && String(x.descricao || '').trim());
      const lista = [...parecidos, ...outros].slice(0, 8);
      if (!lista.length) { popupExplicacao('Nenhum outro produto tem descrição ainda para copiar. Use o modelo ou a sugestão pelo nome.'); return; }
      const escolha = await popupEscolha('Copiar a descrição de qual produto parecido?', [
        ...lista.map(x => ({ id: x.id, texto: `${x.nome || '(sem nome)'}: ${String(x.descricao).slice(0, 60)}` })),
        { id: 'voltar', texto: 'Não, voltar' }
      ]);
      const fonte = lista.find(x => x.id === escolha);
      if (fonte) await aplicarDescricao(String(fonte.descricao).trim(), `a descrição de "${fonte.nome}"`);
      return;
    }
    if (acao === 'modelo-variacao') {
      const modelo = modelosVariacaoDoRamo(AppState.lojaDados).find(m => m.id === alvo.dataset.modelo);
      if (!modelo) return;
      p.grupos.unshift(grupoDeModeloVariacao(modelo, p.precoCentavos));
      p.precoCentavos = 0;
      secoesAbertas.set(`${p.id}:tamanhos`, true);
      marcarAlterado(); renderLista(); renderEditor();
      showToast(`📏 Modelo "${modelo.titulo}" aplicado (${modelo.opcoes.join(' · ')}). Confira o preço de cada tamanho e toque em 💾 Salvar.`, 6000);
      return;
    }
    if (acao === 'copiar-opcoes') {
      const fontes = rascunho.produtos.filter(x => x.id !== p.id && (x.grupos || []).length).slice(0, 8);
      if (!fontes.length) { popupExplicacao('Nenhum outro produto tem tamanhos ou opções para copiar ainda.'); return; }
      const escolha = await popupEscolha('Copiar tamanhos, cores e opções de qual produto? Isso substitui os grupos atuais deste produto (dá para descartar as alterações antes de salvar).', [
        ...fontes.map(x => ({ id: x.id, texto: `${x.nome || '(sem nome)'} (${(x.grupos || []).map(g => g.titulo || g.tipo).join(', ')})` })),
        { id: 'voltar', texto: 'Não, voltar' }
      ]);
      const fonte = fontes.find(x => x.id === escolha);
      if (!fonte) return;
      p.grupos = copia(fonte.grupos).map(g => ({ ...g, opcoes: (g.opcoes || []).map(o => { const { pausada, ...resto } = o; return resto; }) }));
      if (p.grupos.some(g => g.tipo === 'tamanho')) p.precoCentavos = 0;
      marcarAlterado(); renderLista(); renderEditor();
      showToast(`📄 Opções de "${fonte.nome}" copiadas. Confira preços e toque em 💾 Salvar.`, 6000);
      return;
    }
    if (acao === 'oferta-zerar-vendidos') {
      if (!await popupConfirmacao('Zerar a contagem de vendidos desta oferta? O limite volta a valer do começo depois de salvar.', '↩ Zerar contagem')) return;
      if (p.oferta) p.oferta.vendidos = 0;
      zerarVendidosOferta = true;
      marcarAlterado(); renderEditor();
      showToast('↩ Contagem zerada nesta tela. Toque em 💾 Salvar para valer.');
      return;
    }
    if (acao === 'voltar-preco') {
      const preco = Math.round(Number(alvo.dataset.preco) || 0);
      if (!(preco > 0)) return;
      if (!await popupConfirmacao(`Voltar o preço de "${p.nome}" para ${formatarCentavos(preco)}? Vale depois de tocar em 💾 Salvar.`, '↩ Voltar preço')) return;
      p.precoCentavos = preco;
      marcarAlterado(); renderLista(); renderEditor();
      showToast(`↩ Preço voltou para ${formatarCentavos(preco)} nesta tela. Toque em 💾 Salvar.`, 5000);
      return;
    }
    if (acao === 'add-tamanhos') {
      // O preço que já estava vira o primeiro tamanho; o produto passa a custar o tamanho escolhido
      const base = Number(p.precoCentavos) || 0;
      p.grupos.unshift({ tipo: 'tamanho', titulo: 'Tamanho', minimo: 1, maximo: 1, regraDePreco: 'SOMA', opcoes: [{ nome: '', precoCentavos: base }, { nome: '', precoCentavos: 0 }] });
      p.precoCentavos = 0;
      secoesAbertas.set(`${p.id}:tamanhos`, true);
    } else if (acao === 'rem-tamanhos') {
      if (!await popupConfirmacao('Tirar os tamanhos deste produto? Depois informe o preço único dele.', 'Tirar tamanhos')) return;
      const i = p.grupos.findIndex(g => g.tipo === 'tamanho');
      if (i >= 0) { p.precoCentavos = Number(p.grupos[i].opcoes[0]?.precoCentavos) || 0; p.grupos.splice(i, 1); }
    } else if (acao === 'add-cores') {
      const iT = p.grupos.findIndex(g => g.tipo === 'tamanho');
      p.grupos.splice(iT + 1, 0, { tipo: 'cor', titulo: 'Cor', minimo: 1, maximo: 1, regraDePreco: 'SOMA', opcoes: [{ nome: '', precoCentavos: 0 }, { nome: '', precoCentavos: 0 }] });
      secoesAbertas.set(`${p.id}:cores`, true);
    } else if (acao === 'rem-cores') {
      if (!await popupConfirmacao('Tirar as cores deste produto?', 'Tirar cores')) return;
      const i = p.grupos.findIndex(g => g.tipo === 'cor');
      if (i >= 0) p.grupos.splice(i, 1);
    } else if (acao === 'add-grupo') {
      p.grupos.push({ titulo: '', minimo: 0, maximo: 1, regraDePreco: 'SOMA', opcoes: [{ nome: '', precoCentavos: 0 }] });
    } else if (acao === 'rem-grupo') {
      if (!await popupConfirmacao('Remover este grupo de opções?', 'Remover grupo')) return;
      p.grupos.splice(gi, 1);
    } else if (acao === 'add-opcao') {
      p.grupos[gi].opcoes = p.grupos[gi].opcoes || [];
      p.grupos[gi].opcoes.push({ nome: '', precoCentavos: 0 });
    } else if (acao === 'rem-opcao') {
      p.grupos[gi].opcoes.splice(Number(alvo.dataset.o), 1);
    } else if (acao === 'pausar-opcao') {
      // ⏸ Acabou: o sabor/borda/adicional some da escolha do cliente sem apagar nada; ▶ Voltar devolve
      const o = (p.grupos[gi].opcoes || [])[Number(alvo.dataset.o)];
      if (!o) return;
      const pausar = !o.pausada;
      const nome = String(o.nome || '').trim();
      const chave = semAcento(nome);
      const iguais = [];
      if (chave) rascunho.produtos.forEach(x => (x.grupos || []).forEach(g => { if (g.tipo === 'cor') return; (g.opcoes || []).forEach(y => { if (y !== o && semAcento(String(y.nome || '').trim()) === chave && Boolean(y.pausada) !== pausar) iguais.push({ x, y }); }); }));
      const produtosIguais = [...new Set(iguais.map(i => i.x))];
      const todos = produtosIguais.length && await popupConfirmacao(`"${nome}" também aparece em ${produtosIguais.length} ${produtosIguais.length === 1 ? 'outro produto' : 'outros produtos'} (${produtosIguais.slice(0, 3).map(x => x.nome).join(', ')}${produtosIguais.length > 3 ? '…' : ''}). ${pausar ? 'Marcar que acabou' : 'Voltar a vender'} em todos?`, pausar ? 'Marcar em todos' : 'Voltar em todos');
      [{ y: o }, ...(todos ? iguais : [])].forEach(({ y }) => { if (pausar) y.pausada = true; else delete y.pausada; });
      const grupoObrig = (p.grupos || []).find(g => Number(g.minimo) > 0 && (g.opcoes || []).filter(y => !y.pausada).length < Number(g.minimo));
      showToast(`${pausar ? `"${nome}" marcado como acabou` : `"${nome}" voltou`}${todos ? ` em ${produtosIguais.length + 1} produtos` : ''}. Toque em 💾 Salvar para os clientes verem.${grupoObrig ? ` Atenção: "${grupoObrig.titulo}" ficou sem opção, então "${p.nome}" aparece esgotado.` : ''}`, 7000);
    } else if (acao === 'duplicar') {
      const c = duplicarProduto(p);
      selecionadoId = c.id;
      showToast(`"${c.nome}" criado pausado, sem código de barras. Bipe o código da cópia e toque em 💾 Salvar.`, 6000);
    } else if (acao === 'excluir') {
      const ehRascunho = !idsNaAbertura.has(p.id);
      const nomeProd = (p.nome || '').trim() || 'este rascunho sem nome';
      const confirmou = await popupConfirmacao(
        ehRascunho
          ? `Descartar "${nomeProd}"? Ele ainda não foi salvo, então some da lista agora e nada muda para os clientes.`
          : `Excluir "${nomeProd}" do cardápio? Ele some da vitrine depois que você tocar em 💾 Salvar. Antes de salvar, dá para desfazer aqui na tela.`,
        ehRascunho ? '🗑️ Descartar rascunho' : '🗑️ Excluir produto');
      if (!confirmou) return;
      ultimoExcluido = { produto: p, indice: rascunho.produtos.indexOf(p) };
      rascunho.produtos.splice(ultimoExcluido.indice, 1);
      selecionadoId = null;
      $('#gc-desfazer-exclusao').hidden = false;
      showToast(ehRascunho ? 'Rascunho descartado.' : `"${nomeProd}" excluído da lista. Toque em 💾 Salvar para valer, ou em ↩ Desfazer exclusão.`, 6000);
    } else return;
    marcarAlterado();
    renderLista();
    renderEditor();
  };

  // ---------- Conferência e gravação ----------
  // ⚠️ Onde está o erro: guarda o campo para pintar de vermelho depois de abrir o produto
  let alvoErro = null;
  function validar() {
    alvoErro = null;
    if (!rascunho.categorias.length) { alvoErro = { sel: '#gc-nova-cat-nome', lista: true }; return 'Crie pelo menos uma categoria.'; }
    for (const p of rascunho.produtos) {
      const nome = (p.nome || '').trim();
      const abrir = (sel) => { selecionadoId = p.id; renderLista(); renderEditor(); alvoErro = { sel, id: p.id }; };
      const gs = p.grupos || [];
      const campoOp = (g, oi, c = 'nome') => `[data-g="${gs.indexOf(g)}"][data-o="${Math.max(0, oi)}"][data-ocampo="${c}"]`;
      const botaoAdd = (g) => `[data-acao="add-opcao"][data-g="${gs.indexOf(g)}"]`;
      const vCodigo = validarCodigoBarras(p.codigoBarras);
      if (vCodigo.estado !== 'vazio') {
        const duplicados = produtosComCodigoBarras(rascunho.produtos, vCodigo.codigo, p.id);
        if (duplicados.length) { abrir('[data-campo="codigoBarras"]'); return `O código ${vCodigo.codigo} está em "${nome || '(sem nome)'}" e em "${duplicados[0].nome || '(sem nome)'}". Dois produtos com o mesmo código quebram o bipar no caixa: apague ou corrija o código de um deles antes de salvar.`; }
        if (vCodigo.estado !== 'valido' && !p.codigoBarrasInterno) { abrir('[data-campo="codigoBarras"]'); return `${mensagemCodigoBarras(vCodigo)} Toque em "Usar como código interno" no produto "${nome || '(sem nome)'}" para confirmar, ou corrija o código.`; }
      }
      if (!nome) { abrir('[data-campo="nome"]'); const cat = rascunho.categorias.find(c => c.id === p.categoriaId); return `Produto sem nome${cat ? ` na categoria "${cat.nome}"` : ''}: escreva o nome dele antes de salvar.`; }
      if (!rascunho.categorias.some(c => c.id === p.categoriaId)) { abrir('[data-campo="categoriaId"]'); return `"${nome}" está sem categoria.`; }
      if (p.precoCentavos === null) { abrir('[data-campo="preco"]'); return `Preço inválido em "${nome}". Use o formato 25,90.`; }
      if (!gs.length && !(p.precoCentavos > 0)) { abrir('[data-campo="preco"]'); return `"${nome}" está sem preço: informe o preço dele antes de salvar.`; }
      if (p.oferta && (p.oferta.precoCentavos || (p.oferta.dias || []).length || p.oferta.inicioEm || p.oferta.fimEm)) {
        const por = p.oferta.precoCentavos;
        if (por === null) { abrir('[data-campo="ofertaPreco"]'); return `Preço da oferta inválido em "${nome}". Use o formato 19,90.`; }
        if (!por) { abrir('[data-campo="ofertaPreco"]'); return `Informe o preço da oferta de "${nome}" (ou desmarque os dias e apague o período).`; }
        if (por >= (p.precoCentavos || 0)) { abrir('[data-campo="ofertaPreco"]'); return `A oferta de "${nome}" precisa ser mais barata que o preço normal.`; }
        const ini = p.oferta.inicioEm ? Date.parse(p.oferta.inicioEm) : null;
        const fim = p.oferta.fimEm ? Date.parse(p.oferta.fimEm) : null;
        if (Number.isFinite(ini) && Number.isFinite(fim) && fim <= ini) { abrir('[data-campo="ofertaFim"]'); return `A oferta de "${nome}" termina antes de começar. Confira o começo e o fim.`; }
        if (!(p.oferta.dias || []).length && !Number.isFinite(ini) && !Number.isFinite(fim)) { abrir('.gc-dias'); return `Marque em quais dias vale a oferta de "${nome}", ou programe o começo e o fim dela.`; }
      }
      const cor = gs.find(g => g.tipo === 'cor');
      if (cor) {
        const i = cor.opcoes.findIndex(o => !(o.nome || '').trim());
        if (i >= 0) { abrir(campoOp(cor, i)); return `"${nome}": dê um nome para cada cor.`; }
      }
      for (const gv of [gs.find(g => g.tipo === 'tamanho'), cor].filter(Boolean)) {
        const nomes = gv.opcoes.map(o => String(o.nome || '').trim().toLowerCase());
        const rep = nomes.findIndex((n, i) => nomes.indexOf(n) !== i);
        if (rep >= 0) { abrir(campoOp(gv, rep)); return `"${nome}": há ${gv.tipo === 'cor' ? 'cores' : 'tamanhos'} com o mesmo nome.`; }
        const barra = nomes.findIndex(n => n.includes('|'));
        if (barra >= 0) { abrir(campoOp(gv, barra)); return `"${nome}": não use o sinal | nos nomes.`; }
      }
      const tam = gs.find(g => g.tipo === 'tamanho');
      if (tam) {
        if ((tam.opcoes || []).length < 1) { abrir(botaoAdd(tam)); return `"${nome}": adicione pelo menos um tamanho.`; }
        let i = tam.opcoes.findIndex(o => !(o.nome || '').trim());
        if (i >= 0) { abrir(campoOp(tam, i)); return `"${nome}": dê um nome para cada tamanho (ex.: Inteiro, Fatia).`; }
        i = tam.opcoes.findIndex(o => !(Number(o.precoCentavos) > 0));
        if (i >= 0) { abrir(campoOp(tam, i, 'preco')); return `"${nome}": informe o preço de cada tamanho.`; }
        if (p.oferta && p.oferta.precoCentavos) { abrir('[data-campo="ofertaPreco"]'); return `"${nome}" tem tamanhos: a oferta do dia não vale para produto com tamanhos. Tire a oferta.`; }
      }
      for (const g of gs) {
        const titulo = (g.titulo || '').trim();
        const opcoes = g.opcoes || [];
        const gi = gs.indexOf(g);
        if (!titulo) { abrir(`[data-g="${gi}"][data-gcampo="titulo"]`); return `Um grupo de opções de "${nome}" está sem título.`; }
        if (!opcoes.length) { abrir(botaoAdd(g)); return `O grupo "${titulo}" de "${nome}" não tem opções.`; }
        let i = opcoes.findIndex(o => !(o.nome || '').trim());
        if (i >= 0) { abrir(campoOp(g, i)); return `Há uma opção sem nome em "${titulo}" (${nome}).`; }
        i = opcoes.findIndex(o => o.precoCentavos === null);
        if (i >= 0) { abrir(campoOp(g, i, 'preco')); return `Preço inválido numa opção de "${titulo}" (${nome}).`; }
        const min = Number(g.minimo) || 0;
        const max = Number(g.maximo) || 0;
        if (max < 1 || min < 0 || min > max) { abrir(`[data-g="${gi}"][data-gcampo="${max < 1 ? 'maximo' : 'minimo'}"]`); return `Em "${titulo}" (${nome}), o mínimo deve ser menor ou igual ao máximo, e o máximo pelo menos 1.`; }
        if (min > opcoes.length) { abrir(`[data-g="${gi}"][data-gcampo="minimo"]`); return `Em "${titulo}" (${nome}), o mínimo é maior que o número de opções.`; }
      }
    }
    return null;
  }

  // Pinta o campo com problema de vermelho, escreve o que arrumar logo abaixo, rola até ele e põe o cursor lá.
  // Some sozinho assim que a pessoa mexe no campo.
  function marcarErro(msg) {
    overlay.querySelectorAll('.gc-erro-campo').forEach(e => e.classList.remove('gc-erro-campo'));
    overlay.querySelectorAll('.gc-erro-msg').forEach(e => e.remove());
    overlay.querySelectorAll('.gc-item-erro').forEach(e => e.classList.remove('gc-item-erro'));
    if (!alvoErro) return;
    const onde = alvoErro.lista ? $('#gc-lista') : $('#gc-editor');
    const campo = onde && onde.querySelector(alvoErro.sel);
    if (alvoErro.id) { const item = $('#gc-lista').querySelector(`.gc-item[data-id="${CSS.escape(alvoErro.id)}"]`); if (item) item.classList.add('gc-item-erro'); }
    if (!campo) return;
    for (let d = campo.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true;
    campo.classList.add('gc-erro-campo');
    const aviso = document.createElement('div');
    aviso.className = 'gc-erro-msg';
    aviso.setAttribute('role', 'alert');
    aviso.textContent = `⚠️ ${msg}`;
    const linha = campo.closest('.gc-opcao') || campo;
    linha.insertAdjacentElement('afterend', aviso);
    const limpar = () => { campo.classList.remove('gc-erro-campo'); aviso.remove(); const it = $('#gc-lista').querySelector('.gc-item-erro'); if (it) it.classList.remove('gc-item-erro'); };
    campo.addEventListener('input', limpar, { once: true });
    campo.addEventListener('change', limpar, { once: true });
    setTimeout(() => { try { campo.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { campo.scrollIntoView(); } if (campo.focus && !campo.classList.contains('gc-dias')) campo.focus({ preventScroll: true }); }, 50);
  }

  // Limpa o produto antes de gravar (só os campos que a vitrine usa)
  function limpar(p) {
    const out = {
      id: p.id,
      categoriaId: p.categoriaId,
      ...(() => {
        const cat = rascunho.categorias.find(c => c.id === p.categoriaId);
        const sb = cat && (cat.subcategorias || []).find(x => x.id === p.subcategoriaId);
        return sb ? { subcategoriaId: sb.id, subcategoriaNome: sb.nome } : {};
      })(),
      nome: p.nome.trim(),
      descricao: (p.descricao || '').trim(),
      precoCentavos: p.precoCentavos || 0
    };
    if (p.codigoBarras) {
      out.codigoBarras = normalizarCodigoBarras(p.codigoBarras);
      if (p.codigoBarrasInterno && validarCodigoBarras(out.codigoBarras).estado !== 'valido') out.codigoBarrasInterno = true;
    }
    const atacado = Math.round(Number(p.precoAtacadoCentavos) || 0), minimo = Math.round(Number(p.qtdMinimaAtacado) || 0);
    if (atacado > 0 && minimo >= 2 && atacado < (Number(p.precoCentavos) || 0) && !(p.grupos || []).some(g => g.tipo === 'tamanho')) { out.precoAtacadoCentavos = atacado; out.qtdMinimaAtacado = minimo; }
    if (p.cadastroIncompleto) { out.cadastroIncompleto = true; if (p.cadastradoPor) out.cadastradoPor = String(p.cadastradoPor).slice(0, 60); if (p.cadastradoEm) out.cadastradoEm = String(p.cadastradoEm).slice(0, 40); }
    if (p.codigo) out.codigo = String(p.codigo).slice(0, 10);
    if (p.pausado) out.pausado = true; // pausado/rascunho: fora de venda, sem mexer no estoque
    if (typeof p.vaiParaKds === 'boolean') out.vaiParaKds = p.vaiParaKds; // exceção do produto à regra da categoria (cozinha)
    const foto = urlSegura(p.imagemUrl);
    if (foto) out.imagemUrl = foto;
    const extras = (p.fotosExtras || []).map(urlSegura).filter(u => u && u !== foto).slice(0, 4);
    if (foto && extras.length && ehVarejo()) out.fotos = [foto, ...extras];
    // Crédito do fotógrafo (fotos de exemplo do Unsplash): só vale enquanto a foto for a do Unsplash
    if (foto && p.imagemCredito && /^https:\/\/images\.unsplash\.com\//.test(foto)) out.imagemCredito = { autor: String(p.imagemCredito.autor || '').slice(0, 80), link: String(p.imagemCredito.link || '').slice(0, 300) };
    if (usaGrade(p) && (p.grupos || []).some(g => g.tipo === 'tamanho' || g.tipo === 'cor')) {
      out.controlarGrade = true;
      out.estoqueGrade = Object.fromEntries(chavesGrade(p).map(k => [k, Math.max(0, Math.round(Number(p.estoqueGrade[k]) || 0))]));
    } else if (p.controlarGrade && p.estoqueGrade) { out.controlarEstoque = true; out.estoque = totalGrade(p); }
    else if (p.controlarEstoque) { out.controlarEstoque = true; out.estoque = Number(p.estoque) || 0; }
    if (p.controlarEstoque && Number(p.estoqueDiario) > 0) { out.estoqueDiario = Number(p.estoqueDiario); if (p.estoqueRepostoEm) out.estoqueRepostoEm = String(p.estoqueRepostoEm); }
    if (p.destaque) out.destaque = true;
    if (p.seloNovo) out.seloNovo = true;
    if (p.ocultoVitrine) out.ocultoVitrine = true; // v316: só loja/PDV, fora da vitrine
    if (p.unidadeVenda && p.unidadeVenda !== 'un') out.unidadeVenda = p.unidadeVenda;
    if (Number(p.pesoGramas) > 0) out.pesoGramas = Math.round(Number(p.pesoGramas));
    if (p.oferta && p.oferta.precoCentavos > 0 && ((p.oferta.dias || []).length || p.oferta.inicioEm || p.oferta.fimEm)) {
      out.oferta = { precoCentavos: p.oferta.precoCentavos, dias: [...(p.oferta.dias || [])] };
      if (p.oferta.inicioEm) out.oferta.inicioEm = String(p.oferta.inicioEm);
      if (p.oferta.fimEm) out.oferta.fimEm = String(p.oferta.fimEm);
      if (Number(p.oferta.limiteQtd) > 0) {
        out.oferta.limiteQtd = Math.round(Number(p.oferta.limiteQtd));
        out.oferta.vendidos = Math.max(0, Math.round(Number(p.oferta.vendidos) || 0));
      }
    }
    if (p.grupos?.length) {
      out.grupos = p.grupos.map(g => ({
        titulo: g.titulo.trim(),
        minimo: Number(g.minimo) || 0,
        maximo: Number(g.maximo) || 1,
        regraDePreco: g.regraDePreco || 'SOMA',
        ...(g.tipo === 'tamanho' || g.tipo === 'cor' ? { tipo: g.tipo } : {}),
        opcoes: g.opcoes.map(o => ({ nome: o.nome.trim(), precoCentavos: o.precoCentavos || 0, ...(o.pausada && g.tipo !== 'cor' ? { pausada: true } : {}) }))
      }));
    }
    return out;
  }

  // ↩ Desfazer: volta o cardápio para a versão salva antes da última alteração (o estoque atual é mantido)
  $('#gc-desfazer').onclick = async () => {
    try {
      const refAtual = doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo');
      const refBackup = doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_backup');
      const b = await getDoc(refBackup);
      if (!b.exists()) { showToast('Ainda não há uma versão anterior para voltar.'); return; }
      const anterior = b.data();
      const quando = anterior.salvoEm?.toDate ? anterior.salvoEm.toDate().toLocaleString('pt-BR') : 'antes do último salvamento';
      // v314: desfazer nomeia a ação que será desfeita (e quem salvou)
      const oQue = anterior.rotulo ? `${rotuloDesfazer(anterior.rotulo, anterior.salvoPor)} e voltar o cardápio para como estava em ${quando}?`
        : `Voltar o cardápio para como estava em ${quando}?`;
      if (!await popupConfirmacao(`${oQue} A versão de agora fica guardada: se mudar de ideia, toque em ↩ Desfazer de novo.`, '↩ Voltar versão anterior')) return;
      const atual = (await getDoc(refAtual)).data() || {};
      const estoqueAgora = new Map((atual.produtos || []).map(x => [x.id, x]));
      const produtos = (anterior.produtos || []).map(x => {
        const ag = estoqueAgora.get(x.id);
        return ag && ag.controlarEstoque && x.controlarEstoque ? { ...x, estoque: ag.estoque, ...(ag.estoqueRepostoEm ? { estoqueRepostoEm: ag.estoqueRepostoEm } : {}) } : x;
      });
      await setDoc(refBackup, { categorias: atual.categorias || [], produtos: atual.produtos || [], salvoEm: serverTimestamp() });
      await setDoc(refAtual, { categorias: anterior.categorias || [], produtos, atualizadoEm: serverTimestamp() });
      alterado = false;
      overlay.remove();
      showToast(textoLoja('↩ Cardápio restaurado!', AppState.lojaDados));
      abrirGestaoCardapio();
    } catch (err) { console.error(err); showToast('Não foi possível desfazer agora.'); }
  };

  async function salvarCardapio() {
    const erro = validar();
    if (erro) {
      // O campo com problema pode estar escondido no Básico: abre o Completo
      // para a pessoa ver onde arrumar (a chave fica lembrada assim)
      if (!completo()) { modo = 'completo'; guardarLocal(`gc-modo-${AppState.lojaId}`, modo); pintarModo(); renderLista(); renderEditor(); }
      popupExplicacao(erro);
      marcarErro(erro);
      return false;
    }
    const btn = $('#gc-salvar');
    btn.disabled = true;
    btn.textContent = 'Salvando...';
    try {
      const ref = doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo');
      const atual = await getDoc(ref);
      const doServidor = atual.exists() ? atual.data() : null;
      // v314: conflito de edição — outra pessoa salvou enquanto esta tela
      // estava aberta. Nomeia o que mudou e oferece recarregar ou manter as
      // minhas alterações por cima; nunca sobrescreve em silêncio. (Venda
      // mexendo no estoque/contagem da oferta não é conflito.)
      let confirmouConflito = false;
      if (doServidor) {
        const mud = mudancasDesdeAbertura(baseServidor, doServidor);
        if (mud.temConflito) {
          const linhas = mud.itens.slice(0, 8).map(h => `• ${h.produtoNome}: ${h.rotulo} ${h.de || '—'} → ${h.para || '—'}`);
          if (mud.categoriasMudaram) linhas.push('• Categorias foram renomeadas ou reorganizadas');
          if (mud.itens.length > 8) linhas.push(`• e mais ${mud.itens.length - 8} alteração(ões)`);
          const escolha = await popupEscolha(`Outra pessoa salvou alterações nos produtos enquanto você editava:\n${linhas.join('\n')}\n\nRecarregar mostra o catálogo como está salvo e descarta as suas alterações desta tela. Manter as minhas grava as suas por cima dessas.`, [
            { id: 'recarregar', texto: '↩ Recarregar o catálogo salvo', classe: 'btn-primary' },
            { id: 'manter', texto: 'Manter as minhas alterações por cima' },
            { id: 'voltar', texto: 'Voltar sem salvar' }
          ]);
          if (escolha === 'voltar') return false;
          if (escolha === 'recarregar') {
            limparRascunhoLocal();
            alterado = false;
            fecharDeVez();
            abrirGestaoCardapio();
            return false;
          }
          confirmouConflito = true;
        }
      }
      // v314: preço abaixo do custo só salva com confirmação explícita
      let confirmouAbaixoDoCusto = false;
      const abaixo = rascunho.produtos.filter(x => precoAbaixoDoCusto(x, custos[x.id]));
      if (abaixo.length) {
        const ok = await popupConfirmacao(`Preço abaixo do custo em: ${abaixo.slice(0, 5).map(x => `"${x.nome}" (vende ${formatarCentavos(x.precoCentavos)}, custa ${formatarCentavos(custos[x.id])})`).join(', ')}${abaixo.length > 5 ? ` e mais ${abaixo.length - 5}` : ''}. Você perde dinheiro em cada venda desses produtos. Salvar assim mesmo?`, 'Salvar mesmo abaixo do custo');
        if (!ok) return false;
        confirmouAbaixoDoCusto = true;
      }
      // Estoque só muda se o campo foi mexido aqui: pausar/preço/outra edição
      // nunca apaga o controle nem a quantidade que estão no servidor (v309)
      const produtosFinais = preservarEstoqueServidor(rascunho.produtos.map(limpar), (doServidor && doServidor.produtos) || [], estoqueEditado);
      // Produto criado no caixa (cadastro relâmpago) enquanto esta tela estava aberta: entra junto, não some
      const daqui = new Set(produtosFinais.map(x => x.id));
      const novosDoCaixa = (doServidor && doServidor.produtos || []).filter(x => !idsNaAbertura.has(x.id) && !daqui.has(x.id) && !x.excluido);
      novosDoCaixa.forEach(x => {
        produtosFinais.push(x);
        if (!rascunho.categorias.some(c => c.id === x.categoriaId)) {
          const cat = (doServidor.categorias || []).find(c => c.id === x.categoriaId);
          if (cat) rascunho.categorias.push(copia(cat));
        }
        rascunho.produtos.push(copia(x));
        idsNaAbertura.add(x.id);
      });
      // v308: quem grava é o servidor, que confere de novo e recusa catálogo
      // com item à venda sem nome ou sem preço (produto vazio nunca vai à vitrine)
      const gravado = await apiCustos({
        acao: 'salvarCardapio',
        categorias: rascunho.categorias.map(c => ({ id: c.id, nome: c.nome, ...(c.vaiParaKds === false ? { vaiParaKds: false } : {}), ...((c.subcategorias || []).length ? { subcategorias: c.subcategorias.map(sb => ({ id: sb.id, nome: sb.nome.trim().slice(0, 30) })) } : {}) })),
        produtos: produtosFinais,
        idsNaAbertura: [...idsNaAbertura],
        idsEstoqueEditado: [...estoqueEditado],
        // v314: foto da abertura por produto (conflito), confirmações e custos junto
        baseHashes: Object.fromEntries(baseServidor.produtos.filter(x => x && x.id).map(x => [x.id, hashCatalogo([], [x])])),
        confirmouConflito,
        confirmouAbaixoDoCusto,
        zerarVendidosOferta,
        ...(custosCarregados ? { custos } : {})
      });
      // Produto do caixa que entrou enquanto salvava: o servidor juntou e devolveu
      (gravado.novos || []).forEach(x => {
        if (!rascunho.produtos.some(y => y.id === x.id)) rascunho.produtos.push(copia(x));
        idsNaAbertura.add(x.id);
      });
      (gravado.categoriasNovas || []).forEach(c => {
        if (!rascunho.categorias.some(y => y.id === c.id)) rascunho.categorias.push(copia(c));
      });
      estoqueEditado.clear();
      zerarVendidosOferta = false;
      rascunho.produtos.forEach(x => idsNaAbertura.add(x.id));
      ultimoExcluido = null;
      $('#gc-desfazer-exclusao').hidden = true;
      if (custosCarregados) custosMudou = false; // custos foram junto no salvarCardapio
      // v314: a base do conflito e a sincronização passam a ser esta versão
      baseServidor = { categorias: copia(rascunho.categorias), produtos: copia(produtosFinais) };
      sincronizadoEm = gravado.sincronizadoEm ? new Date(gravado.sincronizadoEm) : new Date();
      apiCustos({ acao: 'historicoProdutos' }).then(d => { historico = Array.isArray(d.itens) ? d.itens : historico; if (selecionadoId) renderEditor(); }).catch(() => {});
      fotoInicial = fotoDoRascunho();
      atualizarEstadoAlterado();
      if (!alterado) limparRascunhoLocal();
      renderLista();
      renderEditor();
      // v308: salvar NÃO fecha — continua em Produtos para seguir editando;
      // sair é pelo botão Fechar (ou ✕)
      showToast(textoLoja('✅ Cardápio salvo! Os clientes já veem a versão nova.', AppState.lojaDados));
      return true;
    } catch (err) {
      console.error(err);
      popupExplicacao(err.code === 'permission-denied' ? 'Sem permissão para alterar o cardápio.' : (err.message || 'Erro ao salvar. Tente de novo.'));
      return false;
    } finally {
      btn.disabled = false;
      btn.textContent = '💾 Salvar';
    }
  }
  $('#gc-salvar').onclick = () => salvarCardapio();

  // v314: atalhos de teclado anunciados (Ctrl+S salvar, Ctrl+K buscar,
  // Alt+N novo produto, ? lista os atalhos, Esc fecha com a pergunta)
  overlay.addEventListener('keydown', async (e) => {
    const digitando = /INPUT|TEXTAREA|SELECT/.test((e.target && e.target.tagName) || '');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); salvarCardapio(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); const b = $('#gc-busca'); if (b) { b.focus(); b.select(); } return; }
    if (e.altKey && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      novoProdutoGlobal();
      return;
    }
    if (digitando) return;
    if (e.key === '?') {
      popupExplicacao('Atalhos desta tela: Ctrl+S salva o catálogo · Ctrl+K vai para a busca (bipe e aperte Enter para abrir o produto) · Alt+N cria um produto novo · Esc fecha (perguntando antes se houver alteração não salva).');
    } else if (e.key === 'Escape') { fechar(); }
  });

  renderLista();
  renderEditor();
  atualizarEstadoAlterado();
  // v314: rascunho guardado neste aparelho de uma edição interrompida
  (async () => {
    let guardado = null;
    try { guardado = JSON.parse(localStorage.getItem(chaveRascunho) || 'null'); } catch (_) {}
    if (!guardado || !Array.isArray(guardado.produtos)) return;
    const fotoGuardada = JSON.stringify({ categorias: guardado.categorias || [], produtos: guardado.produtos },
      (k, v) => ((k === 'grupos' || k === 'fotosExtras') && Array.isArray(v) && !v.length ? undefined : v));
    if (fotoGuardada === fotoInicial && !guardado.custosMudou) { limparRascunhoLocal(); return; }
    const quando = guardado.em ? new Date(guardado.em).toLocaleString('pt-BR') : 'antes';
    const escolha = await popupEscolha(`Você tinha alterações nos produtos sem salvar, guardadas neste aparelho em ${quando} (a aba pode ter fechado no meio). Quer recuperar essas alterações ou descartar e ficar com o catálogo salvo?`, [
      { id: 'recuperar', texto: '↩ Recuperar alterações', classe: 'btn-primary' },
      { id: 'descartar', texto: '🗑️ Descartar e ficar com o salvo' }
    ]);
    if (escolha !== 'recuperar') { limparRascunhoLocal(); return; }
    rascunho.categorias = copia(guardado.categorias || []);
    rascunho.produtos = copia(guardado.produtos || []);
    rascunho.produtos.forEach(x => { x.fotosExtras = (Array.isArray(x.fotos) ? x.fotos.slice(1) : []).filter(u => urlSegura(u)); });
    if (guardado.custos && typeof guardado.custos === 'object') { custos = guardado.custos; custosMudou = Boolean(guardado.custosMudou); }
    selecionadoId = rascunho.produtos.some(x => x.id === guardado.selecionadoId) ? guardado.selecionadoId : null;
    marcarAlterado();
    renderLista();
    renderEditor();
    showToast('↩ Alterações recuperadas. Confira e toque em 💾 Salvar para valer.', 6000);
  })();
  // 🔫 Foco garantido na busca para bipar direto (no celular, sem abrir o teclado sozinho)
  try {
    if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) $('#gc-busca').focus({ preventScroll: true });
  } catch (_) {}
}

// Custos dos produtos (servidor, área privada do dono)
async function apiCustos(corpo) {
  const u = auth.currentUser;
  const r = await fetch('/api/pdv', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível salvar o custo.');
  return d;
}
