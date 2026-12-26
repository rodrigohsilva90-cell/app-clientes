import { db, auth, formatarCentavos, showToast, esc, lerRapido, saudacao } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg, barraCfg, ligarCfg, ligarEscTelaCheia } from './ui.js';
import { abrirGestaoCardapio } from './gestao-cardapio.js';
import { abrirConfigEntrega } from './config-entrega.js';
import { escutarEstadoCaixa, abrirCaixa, fecharCaixa, pausarPedidos, lancarMovimento, baixaLonge, apiCaixa } from './turno.js';
import { abrirTrocoMotoboy } from './troco-motoboy.js';
import { ligarAvisosEntrega } from './entrega-motoboy.js';
import { iniciarKds } from './kds.js';
import { abrirPdv } from './pdv.js';
import { abrirEquipe } from './equipe.js';
import { ligarPresencaEquipe } from './presenca-equipe.js';
import { permissoesDaPessoa, exemplosInsumoDoRamo } from './frete.js';
import { situacaoLoja } from './horario.js';
import { limitesLoja } from './plano.js';
import { abrirConfigHorarios } from './config-horarios.js';
import { abrirConfigAparencia } from './config-aparencia.js';
import { statusAssinatura } from './plano.js';
import { abrirAvaliacoes } from './avaliacoes.js';
import { abrirCarrinhos } from './carrinhos.js';
import { abrirConfigPix } from './config-pix.js';
import { abrirConfigPixLoja, abrirPixLoja, pixLoja } from './pix-loja.js';
import { abrirImportarCardapio } from './importar-cardapio.js';
import { pedirAceiteTermos } from './termos.js';
import { abrirRelatorios } from './relatorios.js';
import { abrirClientes, abrirConfigFidelidade } from './clientes.js';
import { avisarCliente, carimbarPedido } from './notificar.js';
import { linkResumoWhats, resumoAoAceitarLigado } from './whats-pedido.js';
import { bannerAssinatura, telaBloqueio, exigirPro, cadeadoPro, lojaTemPro, recursoLoja, exigirRecurso, cadeadoRecurso } from './assinatura.js';
import { modoOperacaoAtual } from './frete.js';
import { qrSvg, abrirQrLoja } from './qr.js';
import { abrirConfigRepasse, abrirAcertos } from './repasse.js';
import { abrirEquipeAPagar } from './equipe-pagar.js';
import { calcularRepasse, estoqueAtual, usaGrade, controlaEstoque, situacaoEstoque, resumoEstoqueLoja, achaProdutoEstoque, diferencaContagem, LIMITE_ESTOQUE_BAIXO_PADRAO, temReceita, disponivelReceita, formatarQtdInsumo, situacaoInsumo, custoReceitaCentavos, UNIDADES_INSUMO, limiteSegurancaProduto, limiteSegurancaInsumo, limiteSegurancaInsumoPadrao, cruzouEstoqueSeguranca, entrouEstoqueSeguranca, textoLoja, coordsValidas, nivelCaixaAberto, horaFecharHoje, alertasFotoLoja, produtoPublicoTeste, buscarFuncoesPainel, FUNCOES_PAINEL } from './frete.js';
import { baixarBackupLoja } from './backup.js';
import { abrirLeitorCamera } from './codigo-barras.js';
import { montarOnboarding } from './onboarding.js';
import { lojaEmiteNfce, formatarDocumento, chamarFiscal, TEXTO_STATUS_NOTA } from './fiscal.js';
import { collection, query, where, onSnapshot, doc, getDoc, getDocFromServer, getDocs, updateDoc, setDoc, runTransaction, serverTimestamp, Timestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

let audioCtx = null;
let wakeLock = null;
let campainhaAtiva = false;
let pedidosConhecidos = new Set();
let ultimosPedidos = [];
let concluidosHoje = [];
let estadoCaixa = { caixaAberto: false };
let trocoDepoisDeAbrir = 0; // pediu troco com o caixa fechado: abre a tela do troco assim que o caixa abrir
let papel = null;

const MIN_ALERTA = 5;     // pedido novo sem aceite: alerta e campainha repetindo
const MIN_CANCELAR = 15;  // pedido novo sem aceite: aparece o botão grande de cancelar (não cancela sozinho)
// Pedido pago por Pix só chega ao balcão depois de pago: o relógio conta a partir do pagamento
const inicioDoPedido = (p) => (p.agendaLiberadaEm?.toMillis ? p.agendaLiberadaEm.toMillis() : p.pagoEm?.toMillis ? p.pagoEm.toMillis() : p.criadoEm?.toMillis ? p.criadoEm.toMillis() : null);
const minutosDesde = (p) => (inicioDoPedido(p) ? (Date.now() - inicioDoPedido(p)) / 60000 : 0);

export async function iniciarBalcao(opcoes = {}) {
  ligarEscTelaCheia(); // v325: Esc volta das telas cheias do painel
  const root = document.getElementById('app-root');

  // Nível de acesso: dono | balcao | cozinha (documento lojas/{id}/equipe/{uid})
  papel = null;
  let meuNome = '';
  let souGerente = false;
  let foraDoLimite = false;
  let desativado = false;
  let minhasPermissoes = null;
  let erroLeitura = false;
  // Só quem entrou com uma conta da equipe vê o painel (quem digita /painel no endereço cai no login)
  if (!auth.currentUser) return telaSoEquipe(root, 'login', opcoes.cozinha);
  if (auth.currentUser) {
    try {
      // Cópia do aparelho primeiro (abre na hora); se o papel mudou no servidor, recarrega
      const papelDe = (s) => (s.exists() ? (s.data().papel || 'balcao') : null);
      let papelLocal;
      const snap = await lerRapido(doc(db, 'lojas', AppState.lojaId, 'equipe', auth.currentUser.uid), (novo) => {
        Promise.resolve().then(() => {
          if (papelDe(novo) !== papelLocal) return location.reload();
          // 🆘 Suporte remoto: o dono deu mais tempo
          if (AppState.suporteSessao && novo.exists() && Number(novo.data().suporteAteMs)) AppState.suporteSessao.ateMs = Number(novo.data().suporteAteMs);
        });
      });
      papel = papelLocal = papelDe(snap);
      // 🆘 Suporte remoto (acesso temporário de dono): passou da hora = fora
      AppState.suporteSessao = null;
      if (snap.exists() && snap.data().suporte === true) {
        if (Number(snap.data().suporteAteMs) > Date.now()) AppState.suporteSessao = { ateMs: Number(snap.data().suporteAteMs) };
        else papel = null;
      }
      AppState.papelLoja = papel;
      meuNome = snap.exists() ? (snap.data().nome || '') : '';
      souGerente = snap.exists() && (snap.data().papel || 'balcao') === 'balcao' && snap.data().gerente === true;
      foraDoLimite = snap.exists() && snap.data().foraDoLimite === true && papel !== 'dono';
      desativado = snap.exists() && snap.data().desativado === true && papel !== 'dono';
      minhasPermissoes = snap.exists() ? permissoesDaPessoa({ ...snap.data(), papel }) : null;
      AppState.permissoesLoja = minhasPermissoes;
      AppState.gerenteLoja = souGerente;
      // 🔒 Saída do Modo Caixa liberada pelo gerente/dono (o servidor grava; vale 4 horas)
      AppState.saidaCaixaAteMs = snap.exists() ? Number(snap.data().saidaCaixaLiberadaAteMs) || 0 : 0;
    } catch (_) { papel = null; erroLeitura = true; }
  }
  if (!papel) return telaSoEquipe(root, erroLeitura ? 'erro' : 'fora', opcoes.cozinha);
  const assinatura = statusAssinatura(AppState.lojaDados);
  if (!assinatura.ativa) return telaBloqueio(assinatura, papel === 'dono');
  // Conta que passou do limite de funcionários do plano
  if (desativado) return telaSoEquipe(root, 'desativado', opcoes.cozinha);
  if (foraDoLimite) return telaSoEquipe(root, 'plano', opcoes.cozinha);
  ligarPresencaEquipe(opcoes.cozinha ? 'separacao' : opcoes.garcom ? 'mesas' : 'painel', meuNome);
  // Tela da cozinha: conta da cozinha sempre; dono e balcão quando abrem /cozinha (ou o botão 📦 Modo separador)
  // Garçom: só a tela das mesas. Dono e balcão também abrem em /garcom (ou no botão 🍽 Mesas)
  // 🎛 Recurso desligado pelo suporte (Master): cozinha e mesas mostram o aviso em vez da tela
  // 🔒 Operador do caixa (21/12/2026): balcão sem ser gerente, com "Balcão entra direto no Modo Caixa" ligado, fica só no caixa.
  // /cozinha e /garcom também abrem o caixa. Sair só com o PIN do gerente ou do dono (o servidor confere e trava as outras áreas).
  const travadoCaixa = papel === 'balcao' && !souGerente && AppState.lojaDados && AppState.lojaDados.balcaoAbreNoCaixa !== false && !(Number(AppState.saidaCaixaAteMs) > Date.now());
  if (travadoCaixa && (opcoes.cozinha || opcoes.garcom)) { opcoes = { ...opcoes, cozinha: false, garcom: false, pdv: true }; history.replaceState(null, '', `/${AppState.slug}/pdv`); }
  if ((papel === 'garcom' || opcoes.garcom) && !recursoLoja('mesas')) return telaSoEquipe(root, 'recurso-mesas');
  if ((papel === 'cozinha' || opcoes.cozinha) && !recursoLoja('kds')) return telaSoEquipe(root, 'recurso-kds', true);
  if (papel === 'garcom' || opcoes.garcom) {
    try { return (await import('./garcom.js')).iniciarGarcom(meuNome, { voltar: papel !== 'garcom', papel }); }
    catch (err) { console.error(err); root.innerHTML = '<div class="card"><h2>Não foi possível abrir as mesas.</h2><p>Confira a internet e abra de novo.</p></div>'; return; }
  }
  if (papel === 'cozinha' || opcoes.cozinha) return iniciarKds(meuNome, { voltar: papel !== 'cozinha' });
  const ehDono = papel === 'dono';
  const perm = minhasPermissoes || {};
  const podeProdutos = ehDono || perm.produtos === true;
  const podeEstoque = ehDono || perm.estoque === true;
  const podeFinanceiro = ehDono || souGerente || perm.financeiro === true;
  const podeRelatorios = ehDono || souGerente || perm.relatorios === true;
  const veIndicadores = podeFinanceiro || podeRelatorios;
  // Selo PRO nos botões do Pro quando a loja está no Essencial (o toque abre a janela do plano)
  const seloPro = lojaTemPro() ? '' : ' <em class="cfg2-pro">PRO</em>';

  // 📌 Mural: no computador fica numa coluna ao lado dos botões (Caixa / Loja); no celular, uma linha que abre ao tocar
  const muralLado = !window.matchMedia('(max-width: 760px)').matches;
  root.innerHTML = `
    ${ehDono && !window.matchMedia('(max-width: 760px)').matches ? '<div id="dp-onboarding" class="card"></div>' : ''}
    <!-- Dono/gerente: divergências (passagem de caixa, entrega concluída longe do endereço) com o caminho para ver -->
    <div id="dp-avisos-dono" class="dp-avisos-dono hidden" role="alert"></div>
    ${ehDono ? '<div id="dp-pagar-equipe" class="dp-pagar-equipe hidden" role="status"></div>' : ''}
    ${veIndicadores ? '<div id="dp-caixas-parados" class="dp-caixas-parados" hidden role="status"></div>' : ''}
    <div class="card painel-topo pt2">
      <div class="pt-cabeca">
        <div class="pt-ident">
          <div class="pt-loja">${ehDono && auth.currentUser && /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//i.test(String(auth.currentUser.photoURL || '')) ? `<img class="pt-foto-dono" src="${esc(auth.currentUser.photoURL)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}${esc(AppState.lojaDados.nome)}</div>
          ${saudacao(meuNome || (auth.currentUser && auth.currentUser.displayName), papel)}
        </div>
        <div class="pt-chips">
          <div id="status-loja" class="pt-chip">⏳ Verificando loja...</div>
          <div id="status-caixa" class="pt-chip">⏳ Verificando caixa...</div>
          <div id="status-rede" class="pt-chip"></div>
          <button id="status-som" type="button" class="pt-chip pt-chip-alerta">🔇 Campainha desligada · toque para ligar</button>
          ${ehDono ? '<button id="status-aviso-cel" type="button" class="pt-chip pt-chip-alerta" hidden></button>' : ''}
        </div>
        <div class="pt2-venda" data-num="hoje"><span>💰 Vendido hoje</span><b>0</b><button type="button" class="pt-olho" data-olho hidden title="Esconder o valor" aria-label="Esconder o valor">👁️</button></div>
        <button id="btn-pedido-manual" class="pt-cta" type="button"><span class="pt-cta-ico">🧾</span><span>Novo pedido<small>Balcão / Telefone</small></span></button>
      </div>
      ${ehDono ? '<div class="modo-op" id="modo-op"></div>' : ''}
      <div class="pt-busca-funcao">
        <input type="search" id="pt-busca-funcao" placeholder="🔎 O que você quer fazer? (ex.: mudar preço, fechar caixa)" aria-label="Buscar função do painel" autocomplete="off" />
        <div class="pt-favoritos" id="pt-favoritos" aria-label="Funções favoritas"></div>
        <div class="pt-busca-resultados" id="pt-busca-resultados" hidden></div>
      </div>
      <details class="pt-ferramentas" ${window.matchMedia('(max-width: 760px)').matches ? '' : 'open'}>
      <summary class="pt-ferr-tit">🧰 ${veIndicadores ? 'Financeiro e operação' : 'Caixa e loja'} <small>${veIndicadores ? 'caixa, fluxo, acertos, pausar, estoque, motoboys' : 'fechar caixa, troco, pausar, estoque, motoboys'}</small></summary>
      <div class="pt-ferr-corpo"><div class="pt-ferr-botoes">
      <!-- Tela inicial por intenção (pedido do dono, 20/12/2026): dinheiro num grupo, dia a dia da loja no outro.
           Dono e gerente: 💰 Financeiro e fluxo. Balcão: 💰 Caixa (sem fluxo, relatórios nem acertos). -->
      <div class="pt-grupo">${veIndicadores ? '💰 Financeiro e fluxo' : '💰 Caixa'}</div>
      <div class="painel-botoes pt-grade">
        ${veIndicadores ? '' : '<button id="btn-caixa" class="pt-tile" type="button" disabled><i>🔓</i><span>Caixa</span></button>'}
        ${podeFinanceiro ? '<button id="btn-fluxo" class="pt-tile" type="button"><i>📈</i><span>Fluxo de caixa' + seloPro + '</span><small class="pt-tile-sub">o que entrou e saiu, e como</small></button>' : ''}
        ${podeFinanceiro ? '<button id="btn-central-caixa" class="pt-tile" type="button"><i>🧮</i><span>Central do caixa</span><small class="pt-tile-sub">despesa, sangria, acertos</small></button>' : ''}
        ${veIndicadores ? '' : '<button id="btn-despesa" class="pt-tile" type="button" hidden><i>💸</i><span>Despesa / Sangria</span></button>'}
        ${veIndicadores ? '' : '<button id="btn-troco-motoboy" class="pt-tile" type="button"><i>💵</i><span>Troco ao motoboy</span></button>'}
        ${ehDono ? '<button id="btn-contas" class="pt-tile" type="button"><i>🧾</i><span>Contas a pagar' + seloPro + '</span><small class="pt-tile-sub">lançar boleto, aluguel, fornecedor</small></button>' : ''}
        ${podeFinanceiro ? '<button id="btn-acertos" class="pt-tile" type="button"><i>🤝</i><span>Acertos dos motoboys' + seloPro + '</span><small class="pt-tile-sub">repasse e dinheiro das entregas</small></button>' : ''}
        ${podeRelatorios ? '<button id="btn-relatorios" class="pt-tile" type="button"><i>📊</i><span>Relatórios</span></button>' : ''}
      </div>
      <div class="pt-grupo">🏪 Operação da loja</div>
      <div class="painel-botoes pt-grade">
        <button id="btn-pausa" class="pt-tile" type="button"><i>⏸️</i><span>Pausar pedidos</span></button>
        ${AppState.lojaDados.salao && AppState.lojaDados.salao.ativo && recursoLoja('mesas') ? `<a id="btn-mesas" class="pt-tile" href="/${encodeURIComponent(AppState.slug)}/garcom"><i>🍽</i><span>Mesas</span></a>` : ''}
        ${recursoLoja('kds') ? `<a id="btn-cozinha" class="pt-tile" href="/${encodeURIComponent(AppState.slug)}/cozinha"><i>🧺</i><span>Modo separador</span></a>` : ''}
        <button id="btn-frota" class="pt-tile" type="button"><i>🗺️</i><span>Motoboys</span></button>
        ${veIndicadores ? '<button id="btn-troco-motoboy" class="pt-tile" type="button"><i>💵</i><span>Troco ao motoboy</span></button>' : ''}
        ${podeEstoque ? '<button id="btn-estoque" class="pt-tile" type="button"><i>📦</i><span>Estoque</span></button>' : ''}
        ${podeProdutos ? '<button id="btn-produtos" class="pt-tile" type="button"><i>🏷️</i><span>Produtos e preços</span><small class="pt-tile-sub">cadastrar, preço, foto e pausa</small></button>' : ''}
        ${ehDono ? '<button id="btn-equipe" class="pt-tile" type="button"><i>👥</i><span>Equipe</span><small class="pt-tile-sub">acessos, gerente, motoboys</small></button>' : ''}
        ${ehDono ? '<button id="btn-config" class="pt-tile" type="button"><i>⚙</i><span>Configurações</span></button>' : '<button id="btn-carrinhos" class="pt-tile" type="button"><i>🛒</i><span>Carrinhos abandonados</span></button>'}
        ${ehDono ? '' : '<button id="btn-ajuda" class="pt-tile" type="button"><i>📘</i><span>Como usar</span></button>'}
      </div>
      </div>
      ${muralLado ? `<aside id="dp-mural" class="${veIndicadores ? 'mu-lado' : 'mu-lado mu-lado-recados'} hidden" aria-live="polite"></aside>` : ''}
      </div>
      </details>
    </div>

    <!-- 📌 Mural de avisos: dono/gerente veem o dia (turnos, caixas, pagamentos) e os recados; o resto da equipe, só os recados -->
    ${muralLado ? '' : `<div id="dp-mural" class="${veIndicadores ? 'card mu-card mu-recolhivel' : 'mu-faixa'} hidden" aria-live="polite"></div>`}

    <!-- Pix gerado e ainda não confirmado (o pedido só entra na fila depois de pago) -->
    <div id="pix-pendentes" class="card pix-pendentes hidden"></div>

    <!-- Pedidos agendados: entram sozinhos na fila de novos perto da hora -->
    <div id="agendados" class="card pix-pendentes agendados hidden"></div>

    <!-- Entregador chegou no cliente e pediu para a loja avisar (1 clique abre o WhatsApp da loja) -->
    <div id="chegadas-motoboy" class="chegadas-motoboy hidden" role="alert"></div>

    ${ehDono ? '<section id="bc-vendas-caixa" class="bc-vcx" hidden aria-label="Vendas do caixa hoje"></section>' : ''}

    <!-- Kanban de Pedidos (no celular vira abas com contador) -->
    <nav class="bc-abas pt2-abas" id="bc-abas">
      <button type="button" class="ativa" data-aba="novo" data-num="novo"><b data-cont="novo">0</b><span>🔔 Novos</span></button>
      <button type="button" data-aba="preparo" data-num="preparo"><b data-cont="preparo">0</b><span>${AppState.lojaDados.layoutVitrine === 'varejo' ? '📦 Separação' : '🔥 Preparo'}</span></button>
      <button type="button" data-aba="entrega" data-num="entrega"><b data-cont="entrega">0</b><span>🛵 Rota</span></button>
      <button type="button" data-aba="concluido"><b data-cont="concluido">0</b><span>✅ Feitos</span></button>
    </nav>
    <div class="kanban pt2-quadro" id="kanban">
      <div class="ativa" data-coluna="novo">
        <h3 class="pt2-colh">🔔 Novos <i class="pt2-c-novo" data-cont="novo">0</i></h3>
        <div id="col-novo"></div>
      </div>
      <div data-coluna="preparo">
        <h3 class="pt2-colh">${AppState.lojaDados.layoutVitrine === 'varejo' ? '📦 Em separação' : '🔥 Em preparo'} <i class="pt2-c-preparo" data-cont="preparo">0</i></h3>
        <div id="col-preparo"></div>
      </div>
      <div data-coluna="entrega">
        <h3 class="pt2-colh">🛵 Na rota <i class="pt2-c-entrega" data-cont="entrega">0</i></h3>
        <div id="col-entrega"></div>
      </div>
      <div data-coluna="concluido">
        <h3 class="pt2-colh">✅ Feitos hoje <i class="pt2-c-concluido" data-cont="concluido">0</i></h3>
        <div id="col-concluido"></div>
      </div>
    </div>

    ${ehDono && window.matchMedia('(max-width: 760px)').matches ? '<div id="dp-onboarding" class="card" style="margin-top:14px;"></div>' : ''}

    <!-- Barra fixa de baixo (só no celular), na zona do polegar -->
    <nav class="bc-nav" id="bc-nav">
      <button type="button" data-nav="pedidos">📋<span>Pedidos</span></button>
      ${veIndicadores ? '<button type="button" data-nav="indicadores">📊<span>Relatórios</span></button>' : ''}
      ${ehDono ? '' : '<button type="button" data-nav="cardapio">📦<span>Estoque</span></button>'}
      <button type="button" data-nav="caixa">💰<span>Caixa</span></button>
      <button type="button" data-nav="ajustes">${ehDono ? '⚙<span>Configurações</span>' : '➕<span>Pedido</span>'}</button>
    </nav>

    <!-- Área oculta exclusiva para Impressão Térmica (58mm/80mm) -->
    <div id="print-receipt"></div>
  `;

  // v317: botões principais ligados já ao desenhar e verificação com prazo.
  // Se qualquer parte auxiliar falhar depois, o painel continua utilizável e nada fica mudo.
  ligarBotoesPrincipaisPainel({ ehDono });
  vigiarVerificacaoPainel();
  prepararCampainha();
  if (AppState.lojaDados.pixOnline) escutarPixPendentes();
  if (papel !== 'cozinha') escutarAgendados();
  // Abas do celular: mostra uma coluna por vez
  const mostrarAba = (aba) => {
    document.querySelectorAll('#bc-abas [data-aba]').forEach(b => b.classList.toggle('ativa', b.dataset.aba === aba));
    document.querySelectorAll('#kanban [data-coluna]').forEach(c => c.classList.toggle('ativa', c.dataset.coluna === aba));
  };
  document.querySelectorAll('#bc-abas [data-aba]').forEach(b => { b.onclick = () => { mostrarAba(b.dataset.aba); window.scrollTo({ top: document.getElementById('bc-abas').offsetTop - 60, behavior: 'smooth' }); }; });
  document.querySelector('#bc-nav [data-nav="pedidos"]').onclick = () => { mostrarAba('novo'); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const navCardapio = document.querySelector('#bc-nav [data-nav="cardapio"]');
  if (navCardapio) navCardapio.onclick = () => (ehDono ? abrirGestaoCardapio() : abrirEstoqueRapido());
  // Dono e gerente: Indicadores (leitura e análise) e Central do caixa (fechamento, histórico, consolidado e CSV)
  const abrirTelaIndicadores = async () => {
    try {
      (await import('./indicadores.js')).abrirIndicadores({
        dono: ehDono,
        abrirConfigCaixa: ehDono ? (foco) => import('./config-caixa.js').then(m => m.abrirConfigCaixa(foco)) : null,
        atalhos: ehDono ? [
          { icone: '📊', nome: 'Relatório de vendas (pedidos)', abrir: () => exigirPro('O relatório de vendas') && abrirRelatorios() },
          { icone: '📇', nome: 'Clientes', abrir: () => abrirClientes() },
          { icone: '⭐', nome: 'Avaliações', abrir: () => abrirAvaliacoes() },
          { icone: '🛒', nome: 'Carrinhos abandonados', abrir: () => abrirCarrinhos() }
        ] : [{ icone: '🛒', nome: 'Carrinhos abandonados', abrir: () => abrirCarrinhos() }]
      });
    } catch (err) { console.error(err); showToast('Não foi possível abrir agora. Confira a internet.'); }
  };
  // 📊 Relatórios: tudo num lugar só (Dinheiro dia/mês/ano, Vendas, Caixas, Equipe, Auditoria e ➕ Mais)
  const abrirMenuRelatorios = (aba = 'dinheiro', extra = {}) => {
    const comPro = (nome) => nome.endsWith(' 🔒') ? `${esc(nome.slice(0, -3))} <em class="cfg2-pro" title="Do plano Pro">PRO</em>` : esc(nome);
    const mais = [
      { icone: '📈', nome: comPro(cadeadoPro('Como está a loja')), dica: 'Indicadores: tempo de entrega, alertas, mais vendidos', abrir: () => { if (!exigirPro('Indicadores da loja')) return; telaCheiaNaProxima(); abrirTelaIndicadores(); } },
      ...(ehDono ? [
        { icone: '📺', nome: esc('Caixa ao vivo'), dica: 'Cada caixa aberto agora', abrir: () => abrirPainelPdv('aovivo', { meuNome }) },
        { icone: '📥', nome: esc('Planilhas do mês (CSV)'), dica: 'Vendas e auditoria para o contador', abrir: () => abrirPainelPdv('csv') },
        { icone: '📇', nome: esc('Clientes'), dica: 'Quem compra mais e quem sumiu', abrir: () => abrirClientes() },
        { icone: '⭐', nome: esc('Avaliações'), dica: 'O que os clientes acharam dos pedidos', abrir: () => abrirAvaliacoes() }
      ] : []),
      { icone: '🛒', nome: esc('Carrinhos abandonados'), dica: 'Quem montou o pedido e não finalizou', abrir: () => abrirCarrinhos() }
    ];
    import('./relatorios-hub.js').then(m => m.abrirRelatoriosHub(aba, { dono: ehDono, mais, ...extra }))
      .catch(err => { console.error(err); showToast('Não foi possível abrir agora. Confira a internet.'); });
  };
  // O relatório aberto pelo menu ocupa a tela toda (marca a próxima janela que aparecer)
  const telaCheiaNaProxima = () => {
    const obs = new MutationObserver((muds) => {
      for (const m of muds) for (const no of m.addedNodes) {
        if (no.classList && no.classList.contains('gc-overlay')) { no.classList.add('dp-tela-cheia'); obs.disconnect(); return; }
      }
    });
    obs.observe(document.body, { childList: true });
    setTimeout(() => obs.disconnect(), 5000);
  };
  const abrirCentral = async () => {
    // Saldo em caixa e vendido do turno INTEIRO vêm do servidor (mesma conta do fechamento e de Como está a loja)
    let resumoServidor = null;
    if (estadoCaixa.caixaAberto && estadoCaixa.turnoId) {
      try { resumoServidor = await apiCaixa({ acao: 'saldoGaveta', turnoId: estadoCaixa.turnoId }); } catch (_) { resumoServidor = null; }
    }
    try {
      (await import('./indicadores.js')).abrirCentralCaixa({
        dono: ehDono, caixaAberto: Boolean(estadoCaixa.caixaAberto),
        turno: (() => {
          // Resumo do turno aberto para o cartão do topo (pedidos não cancelados deste turno)
          if (!estadoCaixa.caixaAberto) return {};
          const doTurno = estadoCaixa.turnoId ? [...ultimosPedidos, ...concluidosHoje].filter(p => p.turnoId === estadoCaixa.turnoId && p.status !== 'cancelado') : null;
          const concluidos = doTurno ? doTurno.filter(p => p.status === 'concluido') : null;
          const andamento = doTurno ? doTurno.filter(p => ['novo', 'preparo', 'entrega'].includes(p.status)) : null;
          return {
            abertoEm: estadoCaixa.abertoEm, terminalId: estadoCaixa.terminalId || '', fundoTrocoCentavos: estadoCaixa.fundoTrocoCentavos || 0,
            // Turno inteiro (servidor), não só hoje: turno aberto há dias é rotulado com a data de abertura na Central
            vendidoCentavos: resumoServidor && resumoServidor.vendidoTurnoCentavos != null ? resumoServidor.vendidoTurnoCentavos
              : concluidos ? concluidos.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0) : null,
            vendidoSoHoje: !(resumoServidor && resumoServidor.vendidoTurnoCentavos != null),
            saldoGavetaCentavos: resumoServidor && resumoServidor.saldoCentavos != null ? resumoServidor.saldoCentavos : null,
            contaSaldo: resumoServidor ? resumoServidor.contaSaldo || null : null,
            vendidoDiaCentavos: resumoServidor && resumoServidor.vendidoDiaCentavos != null ? resumoServidor.vendidoDiaCentavos : null,
            pedidosDia: resumoServidor && resumoServidor.pedidosDia != null ? resumoServidor.pedidosDia : null,
            pedidos: resumoServidor && resumoServidor.pedidosConcluidos != null ? resumoServidor.pedidosConcluidos : concluidos ? concluidos.length : null,
            emAndamento: resumoServidor && resumoServidor.emAndamentoQtd != null ? resumoServidor.emAndamentoQtd : andamento ? andamento.length : null,
            emAndamentoCentavos: resumoServidor && resumoServidor.emAndamentoCentavos != null ? resumoServidor.emAndamentoCentavos : andamento ? andamento.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0) : null
          };
        })(),
        // 🔒 Abrir e fechar o caixa é só do operador do caixa (pedido do dono, 20/12/2026): a Central não tem mais esse botão
        abrirFecharCaixa: null,
        despesa: () => lancarMovimento(estadoCaixa, { pedirPin: pedirPinMovimento }),
        troco: () => document.getElementById('btn-troco-motoboy').click(),
        acertos: () => exigirPro('O acerto dos motoboys') && abrirAcertos(),
        equipe: () => exigirPro('O pagamento da equipe') && abrirEquipeAPagar(),
        aDevolver: () => abrirMenuRelatorios('excecoes'),
        semPro: !lojaTemPro(),
        // Histórico e auditoria abrem em 📊 Relatórios (na aba certa); o resto continua no painel dos caixas
        painelCaixas: (aba) => (aba === 'geral' ? abrirMenuRelatorios('caixas') : aba === 'auditoria' ? abrirMenuRelatorios('auditoria') : abrirPainelPdv(aba, { gerente: !ehDono, meuNome, ...(ehDono ? {} : { pedirPinGerencial: pedirPinDono }) }))
      });
    } catch (err) { console.error(err); showToast('Não foi possível abrir agora. Confira a internet.'); }
  };
  // v317: a busca de função só liga depois que abrirCentral/abrirMenuRelatorios existem
  // (na v316 ela era chamada antes e derrubava toda a inicialização do painel).
  // Mesmo se ela falhar, o erro é explicado e o resto do painel segue funcionando.
  try {
    ligarBuscaFuncao({ ehDono, veIndicadores, abrirCentral: () => abrirCentral(), abrirMenuRelatorios: (aba, extra) => abrirMenuRelatorios(aba, extra), abrirCaixaPdv: () => abrirPdv({ papel, nome: meuNome, pedirPin: pedirPinDono, apiEstoque }) });
  } catch (err) {
    console.error('busca de função', err);
    const campoBusca = document.getElementById('pt-busca-funcao');
    if (campoBusca) campoBusca.oninput = () => popupPainel('A busca de função não carregou agora. Use os botões do painel abaixo — eles continuam funcionando. Se continuar assim, feche e abra o painel de novo.');
  }
  if (veIndicadores) {
    abrirIndicadoresDoAviso = () => { if (!exigirPro('Indicadores da loja')) return; telaCheiaNaProxima(); abrirTelaIndicadores(); };
    escutarDivergencias();
    document.querySelector('#bc-nav [data-nav="indicadores"]').onclick = () => abrirMenuRelatorios();
    const _br = document.getElementById('btn-relatorios'); if (_br) _br.onclick = () => abrirMenuRelatorios();
    const _bcc = document.getElementById('btn-central-caixa'); if (_bcc) _bcc.onclick = abrirCentral;
    // 🧾 Contas a pagar (só o dono): abre direto na tela de lançar; no dia do vencimento a conta aparece no 📌 Mural
    const btnContas = document.getElementById('btn-contas');
    if (btnContas) btnContas.onclick = () => exigirPro('As contas a pagar') && abrirMenuRelatorios('contas');
    // 📈 Fluxo de caixa do dia (dono e gerente; o servidor confere): cada entrada e saída, sem editar nem apagar.
    // O dono também abre o fluxo do mês (Relatórios › Contas e fluxo), com as contas a vencer.
    const _bf = document.getElementById('btn-fluxo'); if (_bf) _bf.onclick = () => {
      if (!exigirPro('O fluxo de caixa')) return;
      import('./fluxo-caixa.js').then(m => m.abrirFluxoCaixa({ dono: ehDono, abrirMes: ehDono ? () => abrirMenuRelatorios('contas', { subContas: 'fluxo' }) : null }))
        .catch(err => { console.error(err); showToast('Não foi possível abrir agora. Confira a internet.'); });
    };
    // 🤝 Acertos dos motoboys (dono e gerente): o mesmo da Central do caixa, sem passar por ela
    const _ba = document.getElementById('btn-acertos'); if (_ba) _ba.onclick = () => exigirPro('O acerto dos motoboys') && abrirAcertos();
  }
  // ⏸ Caixa parado há mais de 1 hora (pedido do dono, 20/12/2026): abrir e fechar é do operador do caixa, mas um caixa sem
  // venda nem lançamento há mais de 1 hora ganha o botão "Fechar caixa X" para o dono e o gerente (o servidor confere o tempo)
  if (veIndicadores) {
    const caixa = (c) => (c.terminalId ? `Caixa ${String(c.terminalId).replace(/^CX0*/, '')}` : 'Caixa da loja');
    const tempo = (min) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`);
    const vigiarParados = async () => {
      const box = document.getElementById('dp-caixas-parados');
      if (!box) return;
      let lista = [];
      try { lista = ((await apiCaixa({ acao: 'caixasParados' })).caixas || []).filter(c => c.podeFechar); } catch (_) { return; }
      box.hidden = !lista.length;
      box.innerHTML = lista.map(c => `<div class="dp-parado"><span>⏸ <b>${esc(caixa(c))}</b>${c.operadorNome ? ` (${esc(String(c.operadorNome).split(/\s+/)[0])})` : ''} está aberto e sem venda nem lançamento há ${tempo(c.paradoMin)}.</span>
          <button type="button" class="btn-primary" data-fechar-parado="${esc(c.turnoId)}">🔒 Fechar ${esc(caixa(c).toLowerCase())}</button></div>`).join('');
      box.querySelectorAll('[data-fechar-parado]').forEach(b => b.onclick = async () => {
        const c = lista.find(x => x.turnoId === b.dataset.fecharParado);
        if (!c) return;
        b.disabled = true; b.textContent = 'Abrindo o fechamento...';
        try { await fecharCaixa({ turnoId: c.turnoId, terminalId: c.terminalId, numeroTurno: c.numeroTurno, operadorNome: c.operadorNome, fundoTrocoCentavos: c.fundoTrocoCentavos,
          abertoEm: c.abertoEmMs ? Timestamp.fromMillis(c.abertoEmMs) : null },
          { dono: ehDono, secundario: !(estadoCaixa && estadoCaixa.turnoId === c.turnoId), operadorNome: meuNome, pedirPinGerencial: pedirPinDono }); }
        catch (err) { console.error(err); popupPainel('Não foi possível abrir o fechamento agora. Confira a internet e toque de novo.'); }
        vigiarParados();
      });
    };
    vigiarParados();
    setInterval(vigiarParados, 5 * 60000);
    window.addEventListener('dp:turno-fechado', () => setTimeout(vigiarParados, 1500));
  }
  // 📌 Mural de avisos (cada aviso com caminho leva para a tela certa)
  import('./mural.js').then(m => {
    const el = document.getElementById('dp-mural');
    if (!veIndicadores) return m.montarRecados(el);
    m.montarMural(el, { dono: ehDono, modo: muralLado ? 'lado' : 'recolhivel', abrir: {
      acertos: () => exigirPro('O acerto dos motoboys') && abrirAcertos(),
      caixas: () => abrirMenuRelatorios('caixas'),
      excecoes: () => abrirMenuRelatorios('excecoes'),
      fechamento: (e) => { if (e && e.fechamentoId) import('./indicadores.js').then(m => m.abrirFechamentoSelado(e.fechamentoId)).catch(() => abrirMenuRelatorios('caixas')); else abrirMenuRelatorios('caixas'); },
      estoque: () => abrirEstoqueRapido(),
      ...(ehDono ? { contas: () => exigirPro('As contas a pagar') && abrirMenuRelatorios('contas'), equipe: () => exigirPro('O pagamento da equipe') && abrirEquipeAPagar() } : {})
    } });
  }).catch(err => console.error('mural', err));
  document.querySelector('#bc-nav [data-nav="caixa"]').onclick = () => (veIndicadores ? abrirCentral() : document.getElementById('btn-caixa').click());
  // 🔔 Dono sem aviso no celular: etiqueta no topo para ligar (some quando liga)
  if (ehDono) import('./avisos-celular.js').then(m => m.montarChipAviso(document.getElementById('status-aviso-cel'))).catch(err => console.error('aviso celular', err));
  if (ehDono) montarOnboarding(document.getElementById('dp-onboarding'), {
    endereco: () => abrirConfigEntrega(), horario: () => abrirConfigHorarios(), pix: () => abrirConfigPixLoja(),
    aparencia: () => abrirConfigAparencia(), produtos: () => abrirGestaoCardapio(), frete: () => abrirConfigEntrega(), equipe: () => abrirEquipe(),
    caixa: () => showToast('Quem abre o caixa é o operador do balcão: cadastre a conta dele em 👥 Equipe e peça para ele entrar e abrir o turno.', 8000)
  });
  const abrirCaixaPdv = () => abrirPdv({ papel, nome: meuNome, pedirPin: pedirPinDono, apiEstoque });
  document.querySelector('#bc-nav [data-nav="ajustes"]').onclick = () => (ehDono ? abrirMenuConfig() : abrirCaixaPdv());
  if (ehDono) desenharModoOperacao();
  ligarIndicadorRede();
  document.getElementById('btn-pedido-manual').onclick = abrirCaixaPdv;
  // Endereço /{loja}/pdv abre direto o caixa (ao sair, volta para o painel).
  // 🧾 Balcão (sem ser gerente) também entra direto no Modo Caixa (pedido do dono, 20/12/2026; o dono desliga em ⚙ Caixa e taxas).
  // Quem sai do caixa para o painel fica no painel até fechar o navegador (recarregar não manda de volta).
  const chavePainel = `dp_painel_${AppState.lojaId}`;
  const lerPainel = () => { try { return sessionStorage.getItem(chavePainel) === '1'; } catch (_) { return false; } };
  const direto = opcoes.pdv || travadoCaixa || (papel === 'balcao' && !souGerente && !foraDoLimite && AppState.lojaDados && AppState.lojaDados.balcaoAbreNoCaixa !== false && !lerPainel());
  // Operador do caixa liberado pelo gerente: recarrega para o painel abrir já sem a trava
  if (direto) abrirPdv({ papel, nome: meuNome, pedirPin: pedirPinDono, apiEstoque, aoSair: () => { try { sessionStorage.setItem(chavePainel, '1'); } catch (_) {} if (travadoCaixa) { location.replace(`/${AppState.slug}/painel`); return; } history.replaceState(null, '', `/${AppState.slug}/painel`); } });
  const _be = document.getElementById('btn-estoque'); if (_be) _be.onclick = abrirEstoqueRapido;
  const _bp = document.getElementById('btn-produtos'); if (_bp) _bp.onclick = () => abrirGestaoCardapio();
  document.getElementById('btn-frota').onclick = async () => {
    try { (await import('./frota.js')).abrirMapaFrota({ concluidosHoje: () => concluidosHoje }); }
    catch (err) { console.error(err); showToast('Não foi possível abrir o mapa agora.'); }
  };
  // Sem endereço da loja, o cliente não vê mapa nem cálculo de entrega: avisa o dono
  // Sem horário, a loja aparece ABERTA 24 horas para o cliente: avisa também
  if (ehDono) {
    desenharAvisosLoja();
    document.addEventListener('loja-atualizada', desenharAvisosLoja);
    abrirEnderecoNoComeco(opcoes);
  }
  escutarPedidosDeAjuda();
  // Dono e gerente lançam despesa/sangria pela Central do caixa (um botão só); o caixa (balcão) tem o atalho
  if (document.getElementById('btn-despesa')) document.getElementById('btn-despesa').onclick = () => lancarMovimento(estadoCaixa, { pedirPin: pedirPinMovimento });
  // 💵 Troco ao motoboy: o botão fica sempre à vista. Com o caixa fechado, oferece abrir o caixa e já segue para o troco.
  const abrirTrocoDoCaixa = () => abrirTrocoMotoboy({ turnoId: estadoCaixa.turnoId, terminalId: estadoCaixa.terminalId || null });
  document.getElementById('btn-troco-motoboy').onclick = () => {
    if (estadoCaixa && estadoCaixa.caixaAberto) { abrirTrocoDoCaixa(); return; }
    if (veIndicadores) { showToast('O caixa está fechado. O troco sai da gaveta: peça ao operador do caixa para abrir o turno.', 7000); return; }
    if (document.getElementById('troco-caixa-fechado')) return;
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.id = 'troco-caixa-fechado';
    ov.innerHTML = `<div class="card gc-form tm-janela tm-caixa-fechado" role="dialog" aria-modal="true" aria-labelledby="tcf-titulo">
        <div class="tm-topo"><h3 id="tcf-titulo">💵 Troco para o motoboy</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button></div>
        <p class="tm-explica">O caixa está <strong>fechado</strong>. O troco sai da gaveta, então primeiro é preciso abrir o caixa.</p>
        <button class="btn-primary tm-enviar" type="button" data-abrir>🔓 Abrir caixa agora</button>
        <button class="btn-outline-sm" type="button" data-fechar>Agora não</button>
      </div>`;
    document.body.appendChild(ov);
    const fechar = () => ov.remove();
    ov.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = fechar; });
    ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
    ov.querySelector('[data-abrir]').onclick = async () => {
      fechar();
      trocoDepoisDeAbrir = Date.now();
      const abriu = await abrirCaixa();
      if (!abriu) { trocoDepoisDeAbrir = 0; return; }
      if (!campainhaAtiva) ativarSomEWakeLock();
      if (estadoCaixa && estadoCaixa.caixaAberto && trocoDepoisDeAbrir) { trocoDepoisDeAbrir = 0; abrirTrocoDoCaixa(); }
    };
  };
  if (ehDono) document.getElementById('btn-config').onclick = abrirMenuConfig;
  // 👥 Equipe (só o dono): a mesma tela de ⚙ Configurações › Equipe e entregadores
  if (ehDono) document.getElementById('btn-equipe').onclick = () => abrirEquipe();
  // 🆘 Suporte remoto em andamento (lembrete neste aparelho): mostra a faixa "Suporte online" no topo
  if (ehDono && !AppState.suporteSessao) { try { if (Number(localStorage.getItem(`dp_suporte_${AppState.lojaId}`)) > Date.now()) import('./suporte.js').then(m => m.atualizarFaixa()).catch(() => {}); } catch (_) {} }
  else document.getElementById('btn-carrinhos').onclick = abrirCarrinhos;
  const btnAjuda = document.getElementById('btn-ajuda');
  if (btnAjuda) btnAjuda.onclick = () => import('./ajuda.js').then(m => m.abrirAjuda()).catch(() => showToast('Não foi possível abrir o guia agora.'));

  document.getElementById('btn-pausa').onclick = () => {
    const sit = situacaoLoja(AppState.lojaDados, estadoCaixa);
    if (sit.pausada) return pausarPedidos(false); // retomar continua 1 toque
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay';
    overlay.innerHTML = `
      <div class="card" style="max-width:380px; width:100%; margin:0;">
        <h3>⏸️ Pausar os pedidos?</h3>
        <p class="gc-dica" style="margin:6px 0 12px;">Enquanto estiver pausado, <strong>o cliente não consegue pedir</strong> pela loja online. Os pedidos que já entraram continuam aqui normalmente.</p>
        <button class="btn-primary" type="button" data-pausa="15">Pausar por 15 minutos</button>
        <button class="btn-outline-sm" type="button" data-pausa="30" style="width:100%; margin-top:8px;">Pausar por 30 minutos</button>
        <button class="btn-outline-sm" type="button" data-pausa="0" style="width:100%; margin-top:8px;">Pausar até eu retomar</button>
        <button class="btn-outline-sm" type="button" data-fechar style="width:100%; margin-top:8px;">Cancelar</button>
        <p class="gc-dica" style="margin-top:10px;">Com tempo escolhido, a loja volta a receber sozinha quando o tempo acabar.</p>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
    overlay.querySelectorAll('[data-pausa]').forEach(b => b.onclick = () => { overlay.remove(); pausarPedidos(true, Number(b.dataset.pausa)); });
  };
  document.addEventListener('loja-atualizada', atualizarStatusLoja);

  // Caixa por turno
  // Caixa (balcão/gerente) que acabou de entrar com a senha: se o caixa estiver fechado, abre sozinho
  let loginRecente = false;
  try { loginRecente = papel === 'balcao' && !souGerente && sessionStorage.getItem('dp_login_recente') === '1'; sessionStorage.removeItem('dp_login_recente'); } catch (_) {}
  // 🛵 Motoboy que encerrou e vai entregar no caixa da loja: "o valor confere?" (com o PDV aberto, o aviso aparece lá)
  if (!window.__avisosEntregaPainel) {
    try { window.__avisosEntregaPainel = ligarAvisosEntrega({ turnoId: () => (estadoCaixa && estadoCaixa.caixaAberto && !document.body.classList.contains('pdv-aberto') && document.getElementById('status-caixa') ? estadoCaixa.turnoId : null), caixaNome: () => 'Caixa da loja' }); } catch (err) { console.error('avisos do motoboy', err); }
  }
  escutarEstadoCaixa((estado) => {
    estadoCaixa = estado;
    if (loginRecente && !estado.erro) {
      loginRecente = false;
      if (!estado.caixaAberto) {
        // Confere no servidor (a cópia do aparelho pode estar velha) antes de abrir
        getDocFromServer(doc(db, 'lojas', AppState.lojaId, 'publico', 'estado'))
          .then((s) => { if (!(s.exists() && s.data().caixaAberto)) return abrirCaixa({ automatico: true }); })
          .then((abriu) => { if (abriu && !campainhaAtiva) ativarSomEWakeLock(); })
          .catch((err) => console.error('abrir caixa automático', err));
      }
    }
    atualizarStatusLoja();
    adotarPedidosNoTurno();
    const status = document.getElementById('status-caixa');
    const btn = document.getElementById('btn-caixa');
    if (!status) return;
    if (btn) btn.disabled = false;
    const btnDesp = document.getElementById('btn-despesa');
    if (btnDesp) btnDesp.hidden = !estado.caixaAberto;
    // Pediu troco com o caixa fechado e acabou de abrir: segue direto para a tela do troco
    if (estado.caixaAberto && trocoDepoisDeAbrir && Date.now() - trocoDepoisDeAbrir < 5 * 60000) {
      trocoDepoisDeAbrir = 0;
      setTimeout(() => abrirTrocoMotoboy({ turnoId: estado.turnoId, terminalId: estado.terminalId || null }), 300);
    }
    if (estado.caixaAberto) {
      const desde = estado.abertoEm?.toDate ? estado.abertoEm.toDate().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
      const nivelCx = nivelCaixaAberto(estado.abertoEm?.toMillis ? estado.abertoEm.toMillis() : 0, Date.now(), horaFecharHoje(AppState.lojaDados));
      chipStatus(status, nivelCx.nivel >= 2 ? 'perigo' : nivelCx.nivel === 1 ? 'alerta' : 'ok',
        nivelCx.nivel ? `${nivelCx.titulo} · toque para fechar com conferência` : `Caixa aberto${desde ? ` desde ${desde}` : ''}`);
      status.title = `${nivelCx.texto ? nivelCx.texto + ' ' : ''}Fundo de troco: ${formatarCentavos(estado.fundoTrocoCentavos || 0)}`;
      // v323: o aviso diz "toque para fechar" — o toque abre o fechamento guiado de verdade
      status.style.cursor = 'pointer';
      status.setAttribute('role', 'button');
      status.onclick = () => fecharCaixa(estadoCaixa, { dono: ehDono, operadorNome: meuNome, pedirPinGerencial: pedirPinDono });
      // 🔐 O PIN é pedido no fim do fechamento: o de quem fecha e, se a gaveta não bater, o do supervisor (o servidor confere)
      if (btn) { tile(btn, '🔒', 'Fechar caixa', 'pt-tile-verde'); btn.onclick = () => fecharCaixa(estadoCaixa, { dono: ehDono, operadorNome: meuNome, pedirPinGerencial: pedirPinDono }); }
    } else {
      // Dono e gerente não abrem o caixa (só o operador do caixa): o aviso diz quem abre
      chipStatus(status, 'perigo', btn ? 'Caixa fechado · abra para começar o turno' : 'Caixa fechado · o operador do caixa abre');
      status.title = ''; status.removeAttribute('role');
      if (btn) {
        tile(btn, '🔓', 'Abrir caixa', 'pt-tile-forte');
        btn.onclick = async () => {
          if (await abrirCaixa() && !campainhaAtiva) ativarSomEWakeLock();
        };
      }
    }
  });

  bannerAssinatura(assinatura).then(html => { if (html) root.insertAdjacentHTML('afterbegin', html); });
  // 💰 Dia de pagar a equipe (dono): faixa no painel + aviso no celular. Veio do aviso (?pagar=1): abre a tela de pagar
  if (ehDono && lojaTemPro()) {
    avisoPagarEquipe();
    setInterval(avisoPagarEquipe, 30 * 60 * 1000);
    window.addEventListener('dp:equipe-paga', () => avisoPagarEquipe());
    if (new URLSearchParams(location.search).get('pagar') === '1') {
      history.replaceState(null, '', location.pathname);
      setTimeout(() => abrirEquipeAPagar(null, 'motoboy'), 600);
    }
  }
  if (ehDono && !AppState.lojaDados.demo && !AppState.suporteSessao) pedirAceiteTermos(); // loja de demonstração: o cliente aceita ao receber
  if (AppState.suporteSessao) import('./suporte.js').then(m => m.iniciarModoSuporte()).catch(() => {});
  escutarPedidosEmTempoReal();
  iniciarCaoDeGuarda();
}

// ── Campainha de pedido novo ──────────────────────────────────────────────
// Os navegadores só liberam som depois de um toque na página. Por isso: a escolha da loja fica
// guardada neste aparelho, o painel tenta ligar sozinho e, se o navegador bloquear, mostra uma
// faixa grande e liga no primeiro toque em qualquer lugar da tela.
let esperandoToqueSom = false;
let pedidoSemSom = false;
let campainhaOuvintes = false;
let ativandoSomEm = 0;
const chaveSom = () => 'dp_campainha_' + (AppState.lojaId || '');
function escolhaSom() { try { return localStorage.getItem(chaveSom()); } catch (_) { return null; } }
function guardarEscolhaSom(v) { try { localStorage.setItem(chaveSom(), v); } catch (_) {} }
const somLiberado = () => !!audioCtx && audioCtx.state === 'running';

function criarSom() {
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); } catch (_) {}
  return audioCtx;
}
// Precisa rodar dentro do toque: o iPhone só libera tocando algo nesse instante
function destravarSom() {
  const ctx = criarSom();
  if (!ctx) return null;
  let r = null;
  try { if (ctx.state !== 'running') r = ctx.resume(); } catch (_) {}
  try { const b = ctx.createBuffer(1, 1, 22050), f = ctx.createBufferSource(); f.buffer = b; f.connect(ctx.destination); f.start(0); } catch (_) {}
  return r;
}
async function pedirTelaAcordada() {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  if (wakeLock && !wakeLock.released) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch (_) {}
}

// Um toque gera vários eventos (dedo encosta, solta, clique): todos destravam o som, mas só um liga
let ativacaoEmCurso = null;
async function esperarSomLiberado(ms) {
  for (let t = 0; t < ms && !somLiberado(); t += 50) await new Promise(ok => setTimeout(ok, 50));
  return somLiberado();
}
function ativarSomEWakeLock() {
  ativandoSomEm = Date.now();
  destravarSom();
  if (ativacaoEmCurso) return ativacaoEmCurso;
  ativacaoEmCurso = (async () => {
    try {
      if (!audioCtx) throw new Error('sem áudio');
      if (!(await esperarSomLiberado(1500))) { campainhaAtiva = false; esperarToqueParaSom(); atualizarCampainha(); return; }
      campainhaAtiva = true;
      pedidoSemSom = false;
      guardarEscolhaSom('1');
      pararDeEsperarToque();
      limparTituloPedido();
      tocarBipeCampainha();
      await pedirTelaAcordada();
      atualizarCampainha();
    } catch (err) {
      showToast('Não foi possível ligar o som neste aparelho.');
    } finally { ativacaoEmCurso = null; }
  })();
  return ativacaoEmCurso;
}

function desligarCampainha() {
  if (!confirm('Desligar a campainha de pedidos novos neste aparelho?\nOs pedidos continuam chegando na tela, mas sem som.')) return;
  campainhaAtiva = false;
  pedidoSemSom = false;
  guardarEscolhaSom('0');
  pararDeEsperarToque();
  try { if (wakeLock) wakeLock.release(); } catch (_) {}
  wakeLock = null;
  atualizarCampainha();
}

// Liga no primeiro toque em qualquer lugar da página
function aoPrimeiroToque() {
  if (!esperandoToqueSom || campainhaAtiva) return;
  ativarSomEWakeLock();
}
function esperarToqueParaSom() {
  if (esperandoToqueSom) return;
  esperandoToqueSom = true;
  ['pointerdown', 'touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, aoPrimeiroToque, true));
}
function pararDeEsperarToque() {
  esperandoToqueSom = false;
  ['pointerdown', 'touchend', 'click', 'keydown'].forEach(ev => document.removeEventListener(ev, aoPrimeiroToque, true));
}

// Chip do topo + faixa grande quando o som está bloqueado
function atualizarCampainha() {
  const chip = document.getElementById('status-som');
  if (campainhaAtiva) chipStatus(chip, 'ok', wakeLock && !wakeLock.released ? '🔊 Campainha ligada · tela acordada' : '🔊 Campainha ligada');
  else if (escolhaSom() === '0') chipStatus(chip, 'alerta', '🔇 Campainha desligada · toque para ligar');
  else chipStatus(chip, 'perigo', '🔇 Som bloqueado · toque na tela');
  let faixa = document.getElementById('dp-aviso-som');
  const mostrar = !campainhaAtiva && escolhaSom() !== '0';
  if (!mostrar) { if (faixa) faixa.remove(); return; }
  if (!faixa) {
    const topo = document.querySelector('#app-root .painel-topo');
    if (!topo) return;
    faixa = document.createElement('button');
    faixa.type = 'button';
    faixa.id = 'dp-aviso-som';
    faixa.className = 'dp-aviso-som';
    faixa.setAttribute('role', 'alert');
    topo.insertAdjacentElement('beforebegin', faixa);
  }
  faixa.classList.toggle('dp-aviso-som-urgente', pedidoSemSom);
  faixa.innerHTML = pedidoSemSom
    ? '<b>🔔 Chegou pedido novo e o som está bloqueado</b><span>Toque aqui para ligar a campainha</span>'
    : '<b>🔔 Som ligado neste aparelho — toque para liberar</b><span>Sua escolha fica guardada aqui. O navegador é que pede um toque a cada vez que a página abre, para liberar o som.</span>';
}

// Chamado sempre que o painel abre
async function prepararCampainha() {
  const chip = document.getElementById('status-som');
  if (chip) chip.onclick = (e) => { e.stopPropagation(); if (Date.now() - ativandoSomEm < 2000) return; if (campainhaAtiva) desligarCampainha(); else ativarSomEWakeLock(); };
  if (!campainhaOuvintes) {
    campainhaOuvintes = true;
    // O navegador solta a tela acordada e às vezes pausa o som quando a aba some: retoma ao voltar
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState !== 'visible') return;
      if (campainhaAtiva && audioCtx && audioCtx.state !== 'running') {
        try { await Promise.race([audioCtx.resume(), new Promise(ok => setTimeout(ok, 800))]); } catch (_) {}
        if (!somLiberado()) { campainhaAtiva = false; esperarToqueParaSom(); }
      }
      if (campainhaAtiva) pedirTelaAcordada().then(atualizarCampainha);
      else atualizarCampainha();
      limparTituloPedido();
    });
  }
  if (campainhaAtiva && somLiberado()) { pedirTelaAcordada().then(atualizarCampainha); return; }
  campainhaAtiva = false;
  if (escolhaSom() === '0') { atualizarCampainha(); return; }
  // Tenta ligar sem toque (o navegador deixa em alguns casos, como no computador)
  const ctx = criarSom();
  if (ctx && ctx.state !== 'running') { try { await Promise.race([ctx.resume(), new Promise(ok => setTimeout(ok, 400))]); } catch (_) {} }
  if (somLiberado()) {
    campainhaAtiva = true;
    guardarEscolhaSom('1');
    await pedirTelaAcordada();
  } else {
    esperarToqueParaSom();
  }
  atualizarCampainha();
}

// Pedido novo com o som bloqueado: avisa de outro jeito
let tituloSemAviso = '';
function avisarPedidoSemSom() {
  if (escolhaSom() === '0') return;
  pedidoSemSom = true;
  atualizarCampainha();
  try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate([400, 150, 400, 150, 400]); } catch (_) {}
  if (document.visibilityState !== 'visible' && !document.title.startsWith('🔔 ')) { tituloSemAviso = document.title; document.title = '🔔 Pedido novo · ' + tituloSemAviso; }
}
function limparTituloPedido() { if (tituloSemAviso) { document.title = tituloSemAviso; tituloSemAviso = ''; } }

// Cão de guarda: alerta com 5 min sem aceite (bipe e aviso); com 15 min o cartão mostra "Cancelar pedido"
function iniciarCaoDeGuarda() {
  let tique = 0;
  setInterval(async () => {
    tique++;
    const novos = ultimosPedidos.filter(p => p.status === 'novo' && p.criadoEm?.toMillis);
    const atrasados = novos.filter(p => minutosDesde(p) >= MIN_ALERTA);
    if (atrasados.length && campainhaAtiva && tique % 2 === 0) tocarBipeCampainha(); // a cada ~30 s
    // Não cancela mais sozinho (o cliente pode já ter pago no Pix combinado): com 15 min o cartão mostra o botão de cancelar.
    renderizarColunas(); // atualiza os minutos nos cartões
    atualizarStatusLoja();
  }, 15000);
}

function tocarBipeCampainha() {
  if (!audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(880, audioCtx.currentTime);
  osc.frequency.setValueAtTime(1100, audioCtx.currentTime + 0.15);
  gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.5);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start();
  osc.stop(audioCtx.currentTime + 0.5);
}

// Cliente diz que pagou, mas o pedido não chegou? O balcão confere direto no Mercado Pago
function escutarPixPendentes() {
  const q = query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('status', '==', 'aguardando_pagamento'));
  onSnapshot(q, (snap) => {
    const box = document.getElementById('pix-pendentes');
    if (!box) return;
    const limite = Date.now() - 40 * 60000;
    const lista = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      // v295-B: Pix com valor divergente não some da tela depois de 40 min: fica até o dono resolver
      // (aceitar a diferença ou devolver, em Relatórios → Exceções → A devolver)
      .filter(p => (p.criadoEm?.toMillis ? p.criadoEm.toMillis() : 0) > limite || (p.pixDivergente && !p.pixDivergenteResolvido))
      .sort((a, b) => (b.criadoEm?.toMillis?.() || 0) - (a.criadoEm?.toMillis?.() || 0));
    box.classList.toggle('hidden', !lista.length);
    if (!lista.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<strong>⏳ Pix aguardando pagamento (${lista.length})</strong>
      <p class="gc-dica">Entram na fila sozinhos quando o banco confirma. Se o cliente disser que já pagou, toque em verificar.</p>
      <p class="mb-alerta-pino">🛡️ <strong>Print ou foto de comprovante não vale</strong>: pode ser falso, editado ou Pix agendado. Só vale quando o banco confirma (o pedido entra sozinho ou o "Verificar no banco" confirma).</p>
      ${lista.map(p => `<div class="mb-bag-linha" style="align-items:center;">
        <span>#${esc(p.numeroPedido || p.id.slice(0, 4))} · ${esc(String(p.clienteNome || '').split(/\s+/)[0])} · ${formatarCentavos(p.totalCentavos)} <small>· há ${Math.max(0, Math.round((Date.now() - (p.criadoEm?.toMillis?.() || Date.now())) / 60000))} min</small></span>
        <button type="button" class="btn-outline-sm" data-verificar-pix="${esc(p.id)}">🔄 Verificar no banco</button>
      </div>${p.pixDivergente ? `<p class="mb-alerta-pino">⚠️ #${esc(p.numeroPedido || '')}: o banco aprovou um Pix de ${formatarCentavos(p.pixDivergente.pagoCentavos)}, mas o pedido é de ${formatarCentavos(p.pixDivergente.esperadoCentavos)}. Resolva em Relatórios → ⚠️ Exceções → A devolver: aceitar a diferença ou devolver. Ele fica aqui até resolver.</p>` : ''}`).join('')}`;
    box.querySelectorAll('[data-verificar-pix]').forEach(b => {
      b.onclick = async () => {
        b.disabled = true; b.textContent = 'Conferindo...';
        try {
          const r = await fetch('/api/mp/verificar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: AppState.lojaDados.slug || AppState.slug, pedidoId: b.dataset.verificarPix }) });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(d.erro || 'Não foi possível conferir.');
          showToast(d.pago || d.status === 'novo' ? '✅ Pago! O pedido entrou na fila.' : d.status === 'cancelado' ? 'O Pix expirou ou foi cancelado.' : 'Ainda não consta pagamento no banco.', 6000);
        } catch (err) { showToast(err.message); }
        b.disabled = false; b.textContent = '🔄 Verificar no banco';
      };
    });
  }, (err) => console.error('pix pendentes', err));
}

// 📅 Pedidos agendados: caixa própria no painel. Quando chega perto da hora (⚙ Pedido agendado →
// "quanto tempo antes"), o Worker passa o pedido para "novo" (com número do dia e relógio do aceite
// começando ali). Qualquer painel aberto pede a liberação; o Worker garante que sai uma vez só.
let agendadosAtuais = [];
async function apiAgendados(corpo) {
  const u = auth.currentUser;
  const r = await fetch('/api/agendados', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível agora. Confira a internet.');
  return d;
}
const msAgendado = (p) => (p.agendadoPara?.toMillis ? p.agendadoPara.toMillis() : 0);
function quandoAgendado(p) {
  const ms = msAgendado(p);
  if (!ms) return '';
  const d = new Date(ms), hoje = new Date(), amanha = new Date(Date.now() + 864e5);
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === hoje.toDateString()) return `hoje às ${hora}`;
  if (d.toDateString() === amanha.toDateString()) return `amanhã às ${hora}`;
  return `${d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })} às ${hora}`;
}
function escutarAgendados() {
  const q = query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('status', '==', 'agendado'));
  onSnapshot(q, (snap) => {
    agendadosAtuais = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => msAgendado(a) - msAgendado(b));
    desenharAgendados();
    liberarAgendadosNaHora();
  }, (err) => console.error('agendados', err));
  setInterval(liberarAgendadosNaHora, 60000);
}
function desenharAgendados() {
  const box = document.getElementById('agendados');
  if (!box) return;
  const lista = agendadosAtuais;
  box.classList.toggle('hidden', !lista.length);
  if (!lista.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<strong>📅 Agendados (${lista.length})</strong>
    <p class="gc-dica">Entram sozinhos na fila de pedidos novos perto do horário. Para fazer antes, toque em "Começar agora".</p>
    ${lista.slice(0, 30).map(p => `<div class="mb-bag-linha ag-linha">
      <span><strong>${esc(quandoAgendado(p))}</strong> · ${esc(String(p.clienteNome || '').split(/\s+/)[0])} · ${p.tipoEntrega === 'retirada' ? 'retirada' : esc(p.enderecoPartes?.bairro || 'entrega')} · ${formatarCentavos(p.totalCentavos)}${p.pagamentoStatus === 'aprovado' ? ' · <b>PAGO</b>' : ''}
        <small>${(p.itens || []).map(i => `${esc(i.quantidade)}x ${esc(i.nome)}`).join(', ').slice(0, 140)}</small></span>
      <span class="ag-botoes"><button type="button" class="btn-outline-sm" data-ag-comecar="${esc(p.id)}">▶ Começar agora</button>
        <button type="button" class="btn-outline-sm" data-ag-cancelar="${esc(p.id)}">✕ Cancelar</button></span>
    </div>`).join('')}`;
  box.querySelectorAll('[data-ag-comecar]').forEach(b => {
    b.onclick = async () => {
      b.disabled = true;
      try { await apiAgendados({ acao: 'liberar', pedidoId: b.dataset.agComecar }); showToast('Pedido agendado foi para a fila de novos.'); }
      catch (err) { showToast(err.message, 5000); b.disabled = false; }
    };
  });
  box.querySelectorAll('[data-ag-cancelar]').forEach(b => {
    b.onclick = async () => {
      const p = agendadosAtuais.find(x => x.id === b.dataset.agCancelar);
      if (!p) return;
      const pago = p.pagamentoStatus === 'aprovado';
      const motivo = prompt(`Cancelar o pedido agendado de ${String(p.clienteNome || '').split(/\s+/)[0]} (${quandoAgendado(p)})?${pago ? `\n\nATENÇÃO: o cliente JÁ PAGOU ${p.pagamentoOnline === 'cartao' ? 'no cartão. Devolva o valor no cartão.' : p.pagamentoOnline === 'infinitepay' ? 'pela InfinitePay. Devolva pelo app da InfinitePay.' : 'pelo Pix. Devolva o dinheiro pelo Mercado Pago.'}` : ''}\n\nMotivo (o cliente vê):`, 'Não vamos conseguir atender nesse horário');
      if (motivo === null) return;
      b.disabled = true;
      try { await apiAgendados({ acao: 'cancelar', pedidoId: p.id, motivo }); avisarCliente(p.id); showToast(pago ? (p.pagamentoOnline === 'cartao' ? 'Cancelado. Devolva o valor no cartão em Relatórios › Exceções.' : p.pagamentoOnline === 'infinitepay' ? 'Cancelado. Devolva o valor pelo app da InfinitePay e marque em Relatórios › Exceções.' : 'Cancelado. Lembre de devolver o Pix ao cliente.') : 'Pedido agendado cancelado.', 6000); }
      catch (err) { showToast(err.message, 5000); b.disabled = false; }
    };
  });
}
let liberandoAgendados = false;
async function liberarAgendadosNaHora() {
  // O Worker decide quem já pode sair (pela antecedência que o dono escolheu); aqui só evita chamar à toa
  if (liberandoAgendados || !agendadosAtuais.some(p => msAgendado(p) && msAgendado(p) - Date.now() < 3 * 3600000)) return;
  liberandoAgendados = true;
  try { const r = await apiAgendados({ acao: 'liberar' }); if (r.liberados && r.liberados.length) showToast(`📅 ${r.liberados.length} pedido(s) agendado(s) entrou(aram) na fila.`, 6000); }
  catch (err) { console.error('liberar agendados', err); }
  liberandoAgendados = false;
}

function escutarPedidosEmTempoReal() {
  const q = query(
    collection(db, 'lojas', AppState.lojaId, 'pedidos'),
    where('status', 'in', ['novo', 'preparo', 'entrega'])
  );

  // Concluídos do dia da loja (vira às 5h, igual fechar o dia): de madrugada, ainda é o dia anterior
  const inicioDiaLoja = new Date();
  inicioDiaLoja.setHours(5, 0, 0, 0);
  if (Date.now() < inicioDiaLoja.getTime()) inicioDiaLoja.setDate(inicioDiaLoja.getDate() - 1);
  onSnapshot(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('entregueEm', '>=', inicioDiaLoja)), (snap) => {
    const ms = (p) => (p.entregueEm?.toMillis ? p.entregueEm.toMillis() : 0);
    concluidosHoje = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => p.status === 'concluido' || p.status === 'ocorrencia').sort((a, b) => ms(b) - ms(a));
    renderizarConcluidos();
    desenharVendasCaixa();
    desenharAvisosDono();
    adotarPedidosNoTurno();
    desenharNumeros();
  }, (err) => console.error('concluídos', err));

  onSnapshot(q, (snapshot) => {
    // Ordena por chegada aqui no navegador (dispensa índice composto no Firestore)
    const tempo = (p) => (p.criadoEm?.toMillis ? p.criadoEm.toMillis() : Date.now());
    ultimosPedidos = snapshot.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => tempo(a) - tempo(b));

    let temNovoPedido = false;
    ultimosPedidos.forEach((p) => {
      if (p.status === 'novo' && !pedidosConhecidos.has(p.id)) temNovoPedido = true;
      pedidosConhecidos.add(p.id);
    });
    renderizarColunas();
    adotarPedidosNoTurno();
    renderizarChegadasMotoboy();
    if (temNovoPedido && campainhaAtiva && somLiberado()) tocarBipeCampainha();
    else if (temNovoPedido) avisarPedidoSemSom();
  }, (err) => {
    console.error(err);
    document.getElementById('col-novo').innerHTML = err.code === 'permission-denied'
      ? '<div class="card">🔒 Entre com uma conta da equipe desta loja (botão "Entrar" no topo).</div>'
      : '<div class="card">Erro ao carregar pedidos. Veja o console (F12).</div>';
  });
}

// Pedido que chegou com o caixa fechado (sem turno) entra no turno aberto agora, para não sumir do fechamento.
// Vale para os em andamento e os concluídos hoje. Cancelados não importam.
const adotados = new Set();
function adotarPedidosNoTurno() {
  if (papel === 'cozinha' || !estadoCaixa.caixaAberto || !estadoCaixa.turnoId) return;
  for (const p of [...ultimosPedidos, ...concluidosHoje]) {
    if (p.turnoId || adotados.has(p.id) || p.status === 'cancelado') continue;
    adotados.add(p.id);
    p.turnoId = estadoCaixa.turnoId;
    updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), { turnoId: estadoCaixa.turnoId })
      .catch(err => { console.error('turno', err); adotados.delete(p.id); p.turnoId = null; });
  }
}

// Topo do painel: etiqueta colorida de situação (ok = verde, alerta = amarelo, perigo = vermelho, neutro = cinza)
function chipStatus(el, tipo, texto) {
  if (!el) return;
  el.onclick = null; el.style.cursor = ''; el.title = '';
  el.className = `pt-chip pt-chip-${tipo}`;
  el.innerHTML = `${tipo === 'ok' ? '<span class="pt-ponto"></span>' : ''}${esc(texto)}`;
}
// Topo do painel: quadrado com ícone grande
function tile(btn, icone, texto, extra) {
  if (!btn) return;
  btn.className = `pt-tile${extra ? ' ' + extra : ''}`;
  btn.innerHTML = `<i>${icone}</i><span>${esc(texto)}</span>`;
}
// Contadores ao vivo do topo: novos, em preparo, na rota e vendido hoje (valor só para dono/gerente)
function desenharNumeros() {
  if (!document.getElementById('bc-abas')) return;
  const box = document;
  const conta = (st) => ultimosPedidos.filter(p => p.status === st).length;
  const pinta = (chave, valor, texto) => {
    const c = box.querySelector(`[data-num="${chave}"]`);
    if (!c) return;
    c.querySelector('b').textContent = valor;
    if (texto) c.querySelector('span').textContent = texto;
  };
  const novos = conta('novo');
  pinta('novo', novos);
  box.querySelector('[data-num="novo"]').classList.toggle('pt-num-alerta', novos > 0);
  pinta('preparo', conta('preparo'));
  pinta('entrega', conta('entrega'));
  const feitos = concluidosHoje.filter(p => p.status === 'concluido');
  const qtd = feitos.length;
  const olho = box.querySelector('[data-olho]');
  if (papel === 'dono' || AppState.gerenteLoja) {
    // 👁️ Olhinho: esconde o valor vendido (fica lembrado neste aparelho)
    let oculto = false;
    try { oculto = localStorage.getItem('dp_ocultar_vendido') === '1'; } catch (_) {}
    const valor = formatarCentavos(feitos.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0));
    pinta('hoje', oculto ? 'R$ ••••' : valor, `💰 Vendido no dia da loja (vira às 5h) · ${qtd} ${qtd === 1 ? 'pedido' : 'pedidos'} concluído(s)`);
    if (olho) {
      olho.hidden = false;
      olho.textContent = oculto ? '🙈' : '👁️';
      olho.title = olho.ariaLabel = oculto ? 'Mostrar o valor' : 'Esconder o valor';
      olho.onclick = () => { try { localStorage.setItem('dp_ocultar_vendido', oculto ? '0' : '1'); } catch (_) {} desenharNumeros(); };
    }
  } else pinta('hoje', qtd, `✅ ${qtd === 1 ? 'Pedido feito' : 'Pedidos feitos'} hoje`);
}

// Faixas de aviso do dono: loja sem endereço e loja sem horário (somem sozinhas quando ele arruma)
function desenharAvisosLoja() {
  const loja = AppState.lojaDados || {};
  const lugar = document.getElementById('pt-atalhos') || document.querySelector('.painel-topo');
  if (!lugar) return;
  const faixa = (id, mostrar, html, botao, abrir) => {
    let el = document.getElementById(id);
    if (!mostrar) { if (el) el.remove(); return; }
    if (el) return;
    lugar.insertAdjacentHTML('afterend', `<div class="card aviso-endereco" id="${id}">⚠ <span>${html}</span><button class="btn-primary" type="button" style="width:auto;">${botao}</button></div>`);
    document.querySelector(`#${id} button`).onclick = abrir;
  };
  // A segunda chamada entra logo depois do topo, então o horário vem primeiro e o endereço fica em cima
  faixa('aviso-sem-horario', !loja.horarios, '<strong>A loja não tem horário.</strong> Para os clientes ela aparece ABERTA 24 horas, até de madrugada.', '🕒 Colocar horário', () => abrirConfigHorarios());
  faixa('aviso-sem-endereco', !coordsValidas(loja.localizacao), '<strong>A loja ainda não tem endereço.</strong> Sem ele, o cliente não vê o mapa nem o valor da entrega.', '📍 Colocar endereço', () => abrirConfigEntrega());
  // v316: capa/logo ruins e produto de teste público avisam no painel
  for (const a of alertasFotoLoja(loja))
    faixa(`aviso-foto-${a.tipo}`, true, `<strong>${a.tipo === 'capa' ? 'Foto de capa' : 'Logo'}:</strong> ${esc(a.texto)}`, '✂️ Reenquadrar', () => abrirConfigAparencia());
  avisarProdutoTestePublico();
}
let checouTesteEm = 0;
async function avisarProdutoTestePublico() {
  if (Date.now() - checouTesteEm < 60000) return;
  checouTesteEm = Date.now();
  try {
    const snap = await getDoc(doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo'));
    const dados = snap.exists() ? snap.data() : {};
    const cats = new Map((dados.categorias || []).map(c => [c.id, c.nome]));
    const testes = (dados.produtos || []).filter(x => produtoPublicoTeste(x, cats.get(x.categoriaId)));
    const lugar = document.getElementById('pt-atalhos') || document.querySelector('.painel-topo');
    let el = document.getElementById('aviso-produto-teste');
    if (!testes.length) { if (el) el.remove(); return; }
    if (!lugar || el) return;
    lugar.insertAdjacentHTML('afterend', `<div class="card aviso-endereco" id="aviso-produto-teste">🧪 <span><strong>${testes.length} produto(s) de teste à venda para cliente real:</strong> ${testes.slice(0, 3).map(x => esc(x.nome)).join(', ')}. Pause ou marque como oculto só para a loja.</span>
      <button class="btn-primary" type="button" style="width:auto;" data-pausar-testes>⏸ Pausar agora</button>
      <button class="btn-outline-sm" type="button" data-ver-testes>Ver produtos</button></div>`);
    el = document.getElementById('aviso-produto-teste');
    el.querySelector('[data-ver-testes]').onclick = () => abrirGestaoCardapio();
    el.querySelector('[data-pausar-testes]').onclick = async (e) => {
      e.currentTarget.disabled = true;
      try {
        const produtos = (dados.produtos || []).map(x => testes.some(t => t.id === x.id) ? { ...x, pausado: true } : x);
        await apiCaixa({ acao: 'salvarCardapio', categorias: dados.categorias || [], produtos,
          idsNaAbertura: (dados.produtos || []).map(x => x.id), confirmouAbaixoDoCusto: true });
        showToast('⏸ Produto(s) de teste pausado(s). Cliente não vê mais à venda.');
        el.remove(); checouTesteEm = 0;
      } catch (err) { e.currentTarget.disabled = false; showToast(err.message, 6000); }
    };
  } catch (_) { /* sem cardápio agora: tenta na próxima */ }
}
// Loja nova sem endereço: a tela do endereço abre sozinha (uma vez por dia, até ele ser colocado)
function abrirEnderecoNoComeco(opcoes) {
  if (opcoes.pdv || AppState.suporteSessao || coordsValidas((AppState.lojaDados || {}).localizacao)) return;
  const chave = `dp_endereco_auto_${AppState.lojaId}`;
  const hoje = new Date().toLocaleDateString('pt-BR');
  try { if (localStorage.getItem(chave) === hoje) return; } catch (_) { return; }
  // Espera outra janela fechar (ex.: aceite dos termos); só marca o dia quando a tela abre de verdade
  let tentativas = 0;
  const tentar = () => {
    if (coordsValidas((AppState.lojaDados || {}).localizacao) || !document.getElementById('aviso-sem-endereco')) return;
    if (document.querySelector('.gc-overlay')) { if (++tentativas < 150) setTimeout(tentar, 2000); return; }
    try { localStorage.setItem(chave, hoje); } catch (_) {}
    abrirConfigEntrega({ aviso: 'Primeiro passo: coloque o endereço da loja. É com ele que o app calcula o frete e mostra o mapa para o cliente e para o motoboy.' });
  };
  setTimeout(tentar, 900);
}

// Mostra se a loja está aceitando pedidos online agora (horário + pausa)
function atualizarStatusLoja() {
  const el = document.getElementById('status-loja');
  const btn = document.getElementById('btn-pausa');
  if (!el || !btn) return;
  const sit = situacaoLoja(AppState.lojaDados, estadoCaixa);
  const modo = modoOperacaoAtual(AppState.lojaDados);
  const sufixoModo = modo === 'retirada' ? ' · 🟡 só retirada' : modo === 'propria' ? ' · 🔵 entrega própria' : '';
  if (sit.pausada) chipStatus(el, 'perigo', `⏸️ Pedidos online PAUSADOS${sit.pausadaAteMs ? ` até ${new Date(sit.pausadaAteMs).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''} · clientes não conseguem pedir`);
  else if (sit.aberta) chipStatus(el, modo === 'completo' ? 'ok' : 'alerta', `${sit.semHorario ? 'Recebendo pedidos · sem horário (sempre aberto)' : `Recebendo pedidos · ${sit.texto.replace('Aberto · ', '')}`}${sufixoModo}`);
  else chipStatus(el, 'neutro', `🌙 Fora do horário · ${sit.texto.replace('Fechado · ', '')}`);
  if (sit.pausada) tile(btn, '▶️', 'Pausado · retomar', 'pt-tile-laranja');
  else tile(btn, '⏸️', 'Pausar pedidos', '');
}

function renderizarColunas() {
  const colunas = {
    novo: document.getElementById('col-novo'),
    preparo: document.getElementById('col-preparo'),
    entrega: document.getElementById('col-entrega')
  };
  if (!colunas.novo) return;
  Object.values(colunas).forEach(c => { c.innerHTML = ''; });
  ultimosPedidos.forEach((p) => {
    if (colunas[p.status]) colunas[p.status].appendChild(criarCardPedidoBalcao(p));
  });
  desenharNumeros();
  for (const st of ['novo', 'preparo', 'entrega']) {
    const n = ultimosPedidos.filter(p => p.status === st).length;
    document.querySelectorAll(`[data-cont="${st}"]`).forEach(b => { b.textContent = n; b.classList.toggle('tem', n > 0); });
  }
}

// ===== Avisos de divergência para o dono/gerente (aparecem na hora, com o caminho para ver depois) =====
let abrirIndicadoresDoAviso = null;
let turnosRecentes = [];
const avisosJaMostrados = new Set();
const inicioAvisos = Date.now();
const chaveVistos = () => `dp-avisos-vistos-${AppState.lojaId}`;
function avisosVistos() { try { return new Set(JSON.parse(localStorage.getItem(chaveVistos()) || '[]')); } catch (_) { return new Set(); } }
function marcarVistos(ids) {
  try { const s = avisosVistos(); ids.forEach(i => s.add(i)); localStorage.setItem(chaveVistos(), JSON.stringify([...s].slice(-300))); } catch (_) { /* navegador sem armazenamento */ }
}
function escutarDivergencias() {
  const desde = new Date(Date.now() - 2 * 86400000);
  onSnapshot(query(collection(db, 'lojas', AppState.lojaId, 'turnos'), where('abertoEm', '>=', desde)), (snap) => {
    turnosRecentes = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    desenharAvisosDono();
  }, (err) => console.error('avisos turnos', err));
}
function desenharAvisosDono() {
  const box = document.getElementById('dp-avisos-dono');
  if (!box || !abrirIndicadoresDoAviso) return;
  const vistos = avisosVistos();
  const itens = [];
  for (const t of turnosRecentes) {
    const dv = t.divergenciaPassagem;
    if (!dv || Number(dv.esperadoCentavos) === Number(dv.informadoCentavos)) continue;
    const id = `pass-${t.id}`;
    if (vistos.has(id)) continue;
    const dif = (Number(dv.informadoCentavos) || 0) - (Number(dv.esperadoCentavos) || 0);
    const hora = t.abertoEm?.toDate ? t.abertoEm.toDate().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    itens.push({ id, tipo: 'passagem', dif, html: `<b>💵 Diferença na passagem de caixa${t.terminalId ? ` (${esc(t.terminalId)})` : ''}</b>
      <span>${dv.origem === 'padrao' ? `O fundo de troco padrão é <b>${formatarCentavos(dv.esperadoCentavos)}</b>` : `O fechamento anterior deixou <b>${formatarCentavos(dv.esperadoCentavos)}</b> na gaveta`} e ${esc(String(t.operadorNome || 'a abertura').split(/\s+/)[0])} abriu com <b>${formatarCentavos(dv.informadoCentavos)}</b>: ${dif < 0 ? `faltou ${formatarCentavos(-dif)}` : `sobrou ${formatarCentavos(dif)}`}.${dv.motivoTexto ? ` Motivo: ${esc(String(dv.motivoTexto))}${dv.obs ? ` (“${esc(String(dv.obs))}”)` : ''}.` : ''}${hora ? ` (${hora})` : ''}</span>` });
  }
  for (const p of concluidosHoje) {
    const bl = baixaLonge(p);
    if (!bl) continue;
    const id = `longe-${p.id}`;
    if (vistos.has(id)) continue;
    itens.push({ id, tipo: 'longe', html: `<b>📍 Pedido #${esc(bl.numero)} entregue ${bl.metros != null ? `a ${bl.metros >= 1000 ? `${(bl.metros / 1000).toFixed(1).replace('.', ',')} km` : `${bl.metros} m`}` : 'longe'} do endereço</b>
      <span>${esc(bl.motoboy.split(/\s+/)[0])} explicou: “${esc(bl.motivo)}”</span>` });
  }
  if (!itens.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  // Divergência nova chegando com o painel aberto: avisa uma vez
  const novos = itens.filter(i => !avisosJaMostrados.has(i.id));
  if (novos.length && Date.now() - inicioAvisos > 5000) showToast('⚠️ Nova divergência no caixa: veja o aviso no topo do painel.', 6000);
  itens.forEach(i => avisosJaMostrados.add(i.id));
  box.classList.remove('hidden');
  box.innerHTML = `
    <strong>⚠️ ${itens.length === 1 ? 'Divergência para você conferir' : `${itens.length} divergências para você conferir`}</strong>
    <ul>${itens.slice(0, 6).map(i => `<li>${i.html} <button type="button" class="btn-outline-sm" data-aviso-item="${esc(i.id)}">✓ Já vi esta</button></li>`).join('')}</ul>
    ${itens.length > 6 ? `<small>…e mais ${itens.length - 6}.</small>` : ''}
    <p class="dp-avisos-caminho">${lojaTemPro() ? 'Onde ver depois: <b>📊 Relatórios → Como está a loja → ⚠️ Precisa da sua atenção</b>' : 'Toque em <b>Ver agora</b> para ver tudo e saber como acertar'}${concluidosHoje.some(p => baixaLonge(p)) ? '. As entregas longe também aparecem em <b>✅ Feitos</b>, no cartão do pedido' : ''}.</p>
    <div class="dp-avisos-botoes">
      <button type="button" class="btn-primary" data-aviso-ver>Ver agora</button>
      <button type="button" class="btn-outline-sm" data-aviso-ok>Ok, já vi</button>
    </div>`;
  box.querySelector('[data-aviso-ver]').onclick = () => (lojaTemPro() ? abrirIndicadoresDoAviso() : detalheAvisos(itens));
  box.querySelector('[data-aviso-ok]').onclick = () => { marcarVistos(itens.map(i => i.id)); desenharAvisosDono(); };
  box.querySelectorAll('[data-aviso-item]').forEach(b => { b.onclick = () => { marcarVistos([b.dataset.avisoItem]); desenharAvisosDono(); }; });
}

// Plano Essencial (sem relatórios): mostra as divergências direto, com o que fazer em cada uma
function detalheAvisos(itens) {
  document.querySelectorAll('.dp-avisos-detalhe').forEach(e => e.remove());
  const dica = (i) => i.tipo === 'passagem'
    ? (i.dif < 0
      ? `Faltou dinheiro na gaveta. Pergunte a quem fechou e a quem abriu o caixa. Se o dinheiro aparecer, lance um <b>suprimento</b> (💰 Caixa → Despesa, sangria ou suprimento).`
      : `Sobrou dinheiro na gaveta. Confira a contagem. Se o valor certo era o do fechamento, tire a diferença com uma <b>sangria</b> (💰 Caixa → Despesa, sangria ou suprimento).`)
    : 'Confira com o motoboy e, se precisar, ligue para o cliente para confirmar que recebeu. O pedido também aparece em <b>✅ Feitos</b>, no cartão do pedido.';
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-avisos-detalhe';
  overlay.innerHTML = `
    <div class="card gc-form" style="max-width:520px; width:100%; max-height:92vh; overflow-y:auto; margin:0;">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h3>⚠️ ${itens.length === 1 ? 'Divergência' : `${itens.length} divergências`}</h3>
        <button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button>
      </div>
      ${itens.map(i => `<div class="dp-detalhe-item"><div class="dp-detalhe-txt">${i.html}</div><p class="gc-dica">👉 ${dica(i)}</p></div>`).join('')}
      <div class="dp-avisos-botoes">
        <button type="button" class="btn-primary" data-ok>Ok, já vi tudo</button>
        <button type="button" class="btn-outline-sm" data-fechar>Fechar</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const fechar = () => overlay.remove();
  overlay.querySelectorAll('[data-fechar]').forEach(b => b.onclick = fechar);
  overlay.onclick = (e) => { if (e.target === overlay) fechar(); };
  overlay.querySelector('[data-ok]').onclick = () => { fechar(); marcarVistos(itens.map(i => i.id)); desenharAvisosDono(); };
}

// 🧾 Vendas do caixa (v234): a venda do PDV já nasce concluída, então não passa por Novos/Preparo/Rota.
// Esta faixa mostra ao dono o que cada caixa vendeu hoje e as últimas vendas, sem abrir relatório.
const ehVendaCaixa = (p) => p.canal === 'balcao' && Boolean(p.terminalId);
function desenharVendasCaixa() {
  const el = document.getElementById('bc-vendas-caixa');
  if (!el) return;
  const vendas = concluidosHoje.filter(p => p.status === 'concluido' && ehVendaCaixa(p));
  if (!vendas.length) { el.hidden = true; el.innerHTML = ''; return; }
  const hora = (p) => (p.entregueEm?.toDate ? p.entregueEm.toDate().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
  const porCaixa = new Map();
  for (const p of vendas) {
    const c = porCaixa.get(p.terminalId) || { n: 0, total: 0, ultima: p };
    c.n++; c.total += Number(p.totalCentavos) || 0;
    porCaixa.set(p.terminalId, c);
  }
  const total = vendas.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0);
  el.hidden = false;
  el.innerHTML = `
    <div class="bc-vcx-topo"><strong>🧾 Vendas do caixa hoje</strong><span>${vendas.length} venda${vendas.length > 1 ? 's' : ''} · <b>${formatarCentavos(total)}</b></span></div>
    <div class="bc-vcx-caixas">${[...porCaixa.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([t, c]) => `
      <div class="bc-vcx-cx"><b>${esc(t)}</b><span>${c.n} venda${c.n > 1 ? 's' : ''}</span><strong>${formatarCentavos(c.total)}</strong><small>última ${hora(c.ultima)}</small></div>`).join('')}</div>
    <ul class="bc-vcx-ult">${vendas.slice(0, 4).map(p => `
      <li><span>${hora(p)}</span><span>#${esc(p.numeroPedido || p.id.slice(0, 4))} · ${esc(p.terminalId)}${p.operadorNome ? ` · ${esc(String(p.operadorNome).split(/\s+/)[0])}` : ''}</span><b>${formatarCentavos(p.totalCentavos)}</b></li>`).join('')}</ul>
    <small class="bc-vcx-dica">Venda do caixa já sai paga e entregue: ela aparece aqui e em ✅ Feitos.</small>`;
}

function renderizarConcluidos() {
  const col = document.getElementById('col-concluido');
  if (!col) return;
  const ok = concluidosHoje.filter(p => p.status === 'concluido');
  const total = ok.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0);
  document.querySelectorAll('[data-cont="concluido"]').forEach(c => { c.textContent = concluidosHoje.length; });
  col.innerHTML = `
    <div class="card conc-resumo"><span>${ok.length} pedido(s) hoje</span>${papel === 'dono' ? `<strong>${formatarCentavos(total)}</strong>` : ''}</div>
    ${concluidosHoje.slice(0, 30).map(p => `
      <div class="card conc-item${p.status === 'ocorrencia' ? ' ocorrencia' : ''}">
        <div><strong>#${esc(p.numeroPedido || p.id.slice(0, 4))}</strong> · ${esc(String(p.clienteNome || '').split(/\s+/)[0])}
          <small>${p.status === 'ocorrencia' ? '⚠ ocorrência' : ehVendaCaixa(p) ? `🧾 Caixa ${esc(p.terminalId)}` : p.tipoEntrega === 'retirada' ? '🏪 retirou' : `🛵 ${esc(p.motoboyNome || 'entregue')}`}${p.entregueEm?.toDate ? ` · ${p.entregueEm.toDate().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}${p.avaliacaoNota ? ` · ${'★'.repeat(p.avaliacaoNota)}` : ''}</small>
        </div>
        <span>${formatarCentavos(p.totalCentavos)}</span>
        ${(() => { const bl = baixaLonge(p); return bl ? `<div class="conc-longe"><small><b>📍 Baixa ${bl.metros != null ? `a ${bl.metros >= 1000 ? `${(bl.metros / 1000).toFixed(1).replace('.', ',')} km` : `${bl.metros} m`}` : 'longe'} do endereço</b> · Motoboy: “${esc(bl.motivo)}”</small></div>` : ''; })()}
        ${p.status === 'ocorrencia' ? `
          <div class="conc-ocorrencia">
            ${p.justificativaBaixa ? `<small>Motoboy: "${esc(p.justificativaBaixa)}"</small>` : ''}
            ${p.motoboyId ? (p.devolvidoLojaEm
              ? '<small>✔ Pedido devolvido na loja</small>'
              : `<div class="conc-devolver"><small>↩️ ${esc(p.motoboyNome || 'O motoboy')} está trazendo o pedido de volta.</small>
                   <button class="btn-outline-sm" type="button" data-devolvido="${esc(p.id)}">📦 Recebi o pedido de volta</button></div>`) : ''}
            ${p.ocorrenciaRevisada
              ? `<small>${p.ocorrenciaRevisada === 'cliente' ? '✔ Marcado como culpa do cliente' : '✔ Marcado como problema da loja/entrega'}</small>`
              : `<small>Foi culpa do cliente (ausente / endereço não existe)?</small>
                 <div class="conc-ocorrencia-botoes">
                   <button class="btn-outline-sm" type="button" data-ocorr="${esc(p.id)}" data-culpa="1">Sim, do cliente</button>
                   <button class="btn-outline-sm" type="button" data-ocorr="${esc(p.id)}" data-culpa="0">Não</button>
                 </div>`}
          </div>` : ''}
      </div>`).join('') || '<p class="gc-dica">Nenhum pedido concluído ainda hoje.</p>'}`;
  // Ocorrência só conta contra o cliente depois que o balcão confirma (evita punir por erro do motoboy/GPS).
  // Com 2 ausências seguidas confirmadas, o cliente passa a pagar pelo Pix antes (se a loja tiver Pix automático).
  col.querySelectorAll('[data-devolvido]').forEach(b => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', b.dataset.devolvido), { devolvidoLojaEm: serverTimestamp(), devolvidoLojaPor: (auth.currentUser && auth.currentUser.uid) || null });
        const p = concluidosHoje.find(x => x.id === b.dataset.devolvido);
        if (p) p.devolvidoLojaEm = new Date();
        showToast('📦 Anotado: o pedido voltou para a loja. O aviso sumiu do app do motoboy.', 4000);
        renderizarConcluidos();
      } catch (err) { console.error(err); showToast('Não foi possível marcar.'); b.disabled = false; }
    };
  });
  col.querySelectorAll('[data-ocorr]').forEach(b => {
    b.onclick = async () => {
      const culpa = b.dataset.culpa === '1';
      if (culpa && !confirm('Confirmar que o cliente estava ausente ou o endereço não existe?\n\nCom 2 ocorrências seguidas confirmadas, os próximos pedidos desse WhatsApp só poderão ser pagos pelo Pix antecipado. Uma entrega concluída libera de novo.')) return;
      b.disabled = true;
      try {
        const u = auth.currentUser;
        const r = await fetch('/api/clientes', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, acao: 'ocorrencia', pedidoId: b.dataset.ocorr, culpaCliente: culpa }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.erro || 'Não foi possível registrar.');
        const p = concluidosHoje.find(x => x.id === b.dataset.ocorr);
        if (p) p.ocorrenciaRevisada = culpa ? 'cliente' : 'loja';
        showToast(d.restrito ? '⚠ 2ª ausência seguida: os próximos pedidos desse cliente serão pagos pelo Pix antecipado.' : 'Registrado.', 6000);
        renderizarConcluidos();
      } catch (err) { showToast(err.message, 5000); b.disabled = false; }
    };
  });
}

// Pedidos com "Ver detalhes" aberto (continuam abertos quando a lista atualiza)
const cardsAbertos = new Set();

// Janela para recusar/cancelar um pedido novo: motivos prontos (um toque) ou escrito. Devolve o motivo ou null.
const MOTIVOS_RECUSA = [
  ['🚫', 'Loja sem condições de atender agora'],
  ['📍', 'Endereço fora da área de entrega'],
  ['📦', 'Produto em falta'],
  ['❓', 'Pedido suspeito ou trote'],
  ['📵', 'Não conseguimos falar com o cliente']
];
function escolherMotivoRecusa(p, { pago = false, pixCombinado = false, atrasado = false } = {}) {
  return new Promise((resolver) => {
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay';
    overlay.innerHTML = `
      <div class="card fc-modal rc-modal" role="dialog" aria-modal="true" aria-labelledby="rc-tit">
        <div class="fc-cab">
          <span class="fc-ic fc-ic-verm" aria-hidden="true">✕</span>
          <div><h3 id="rc-tit">${atrasado ? 'Cancelar' : 'Recusar'} o pedido #${esc(p.numeroPedido || '')}?</h3>
          <small>O cliente verá que o pedido foi cancelado e o motivo.</small></div>
          <button type="button" class="fc-xr" data-rc-voltar aria-label="Voltar">✕</button>
        </div>
        ${pago && p.pagamentoOnline === 'infinitepay' ? '<div class="pedido-aviso">💸 <strong>Este cliente JÁ PAGOU pela InfinitePay.</strong> Depois de cancelar, devolva o valor pelo app da InfinitePay. O pedido fica em Relatórios → ⚠️ Exceções → "Pix a devolver" até você marcar como devolvido.</div>' : ''}
        ${pago && p.pagamentoOnline === 'cartao' ? '<div class="pedido-aviso">💸 <strong>Este cliente JÁ PAGOU no cartão.</strong> Depois de cancelar, devolva o valor no cartão em Relatórios → ⚠️ Exceções.</div>' : ''}
        ${pago && p.pagamentoOnline !== 'infinitepay' && p.pagamentoOnline !== 'cartao' ? '<div class="pedido-aviso">💸 <strong>Este cliente JÁ PAGOU no Pix.</strong> Depois de cancelar, devolva o dinheiro pelo seu banco. O pedido fica em Relatórios → ⚠️ Exceções → "Pix a devolver" até você marcar como devolvido.</div>' : ''}
        ${pixCombinado ? '<div class="pedido-aviso">🛡️ Pix combinado: confira no extrato da sua conta se o cliente já mandou o Pix. Se mandou, devolva o dinheiro a ele.</div>' : ''}
        <p class="rc-sub">Escolha o motivo:</p>
        <div class="rc-motivos">
          ${MOTIVOS_RECUSA.map(([ic, t], i) => `<button type="button" class="btn-outline rc-motivo" data-rc="${i}">${ic} ${esc(t)}</button>`).join('')}
          <button type="button" class="btn-outline rc-motivo" data-rc-outro>✏️ Outro motivo (escrever)</button>
        </div>
        <div class="rc-outro" hidden>
          <input type="text" maxlength="120" placeholder="Escreva o motivo" data-rc-texto>
          <button type="button" class="btn-danger" data-rc-ok>Cancelar o pedido</button>
        </div>
        <button type="button" class="btn-outline-sm rc-voltar" data-rc-voltar>Voltar (não cancelar)</button>
      </div>`;
    const fechar = (v) => { overlay.remove(); document.removeEventListener('keydown', tecla); resolver(v); };
    const tecla = (ev) => { if (ev.key === 'Escape') fechar(null); };
    document.addEventListener('keydown', tecla);
    overlay.addEventListener('click', (ev) => { if (ev.target === overlay) fechar(null); });
    overlay.querySelectorAll('[data-rc-voltar]').forEach(b => b.addEventListener('click', () => fechar(null)));
    overlay.querySelectorAll('[data-rc]').forEach(b => b.addEventListener('click', () => fechar(MOTIVOS_RECUSA[Number(b.dataset.rc)][1])));
    const caixaOutro = overlay.querySelector('.rc-outro'), txt = overlay.querySelector('[data-rc-texto]');
    overlay.querySelector('[data-rc-outro]').addEventListener('click', () => { caixaOutro.hidden = false; txt.focus(); });
    const confirmarOutro = () => { const v = txt.value.trim(); if (!v) { txt.focus(); showToast('Escreva o motivo.'); return; } fechar(v); };
    overlay.querySelector('[data-rc-ok]').addEventListener('click', confirmarOutro);
    txt.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') confirmarOutro(); });
    document.body.appendChild(overlay);
  });
}

function criarCardPedidoBalcao(p) {
  const div = document.createElement('div');
  const minutos = Math.floor(minutosDesde(p));
  const emAberto = ['novo', 'preparo', 'entrega'].includes(p.status);
  // Tempo desde o pedido: verde até 25 min, amarelo até 35, vermelho pulsante depois
  const sla = !emAberto || !p.criadoEm?.toMillis ? '' : minutos >= 35 ? ' sla-vermelho' : minutos >= 25 ? ' sla-amarelo' : ' sla-verde';
  const chegou = p.tipoEntrega === 'retirada' && p.clienteChegouEm && emAberto;
  div.className = `card pc2 pc2-${p.status}${p.status === 'novo' && minutos >= MIN_ALERTA ? ' pedido-atrasado' : ''}${sla}${chegou ? ' cliente-chegou' : ''}`;
  if (chegou && !clientesChegaramAvisados.has(p.id)) { clientesChegaramAvisados.add(p.id); tocarAvisoChegada(); }

  // Cartão enxuto: na frente só o essencial e o botão principal; o resto fica em "Ver detalhes"
  const naBagNaLoja = p.status === 'entrega' && p.motoboyCoords && p.motoboyCoords.naLoja;
  const primeiroNome = String(p.clienteNome || '').trim().split(/\s+/)[0] || 'Cliente';
  const qtdItens = (p.itens || []).reduce((a, i) => a + (Number(i.quantidade) || 0), 0);
  const pagoOk = p.pagamentoStatus === 'aprovado';
  const bairro = p.enderecoPartes && p.enderecoPartes.bairro;

  let principal = '';
  let secundarios = '';
  if (p.status === 'novo') {
    principal = minutos >= MIN_CANCELAR
      ? `<div class="pc-acoes"><button class="btn-primary pc2-aceitar" data-next="preparo">✓ Aceitar</button><button class="btn-danger pc2-cancelar-atraso" data-recusar="1">✕ Cancelar pedido</button></div>`
      : `<div class="pc-acoes"><button class="btn-primary pc2-aceitar" data-next="preparo">✓ Aceitar</button><button class="btn-outline-sm gc-perigo" data-recusar="1">Recusar</button></div>`;
  } else if (p.status === 'preparo') {
    if (p.tipoEntrega === 'retirada') principal = `<button class="btn-primary" data-next="concluido">✅ Cliente retirou</button>`;
    else if (p.liberadoEm) {
      principal = '';
      secundarios += `<button class="btn-outline-sm" data-desliberar="1">↩ Voltar para a cozinha (desfazer liberação)</button>
        <button class="btn-outline-sm" data-next="entrega">Escolher motoboy / entregar sem o app</button>`;
    } else {
      principal = `<button class="btn-primary" data-liberar="1">📤 Liberar para os motoboys</button>`;
      secundarios += `<button class="btn-outline-sm" data-next="entrega">Escolher motoboy / entregar sem o app</button>`;
    }
  } else if (p.status === 'entrega') {
    principal = `<button class="btn-outline-sm pc-largo" data-next="concluido">Marcar entregue</button>`;
  }
  if (p.status === 'entrega' && !naBagNaLoja && linkAvisoWhats(p)) secundarios += `<a class="btn-outline-sm btn-whats" data-avisar="1" href="${esc(linkAvisoWhats(p))}" target="_blank" rel="noopener">${p.avisoWhatsEm ? '✓ Cliente avisado · avisar de novo' : '📲 Avisar cliente no WhatsApp'}</a>`;
  if (p.tipoEntrega === 'retirada' && p.status === 'preparo' && linkProntoWhats(p)) secundarios += `<a class="btn-outline-sm btn-whats" href="${esc(linkProntoWhats(p))}" target="_blank" rel="noopener">📲 Avisar: pronto para retirada</a>`;
  if (['preparo', 'entrega'].includes(p.status) && linkResumoWhats(p)) secundarios += `<a class="btn-outline-sm btn-whats" href="${esc(linkResumoWhats(p))}" target="_blank" rel="noopener">📲 Reenviar resumo do pedido no WhatsApp</a>`;
  secundarios += `<button class="btn-outline-sm" type="button" data-print="1">🖨️ ${textoLoja('Imprimir Comanda', AppState.lojaDados)}</button>`;
  if (p.tipoEntrega === 'entrega' && ['preparo', 'entrega'].includes(p.status)) secundarios += '<button class="btn-outline-sm" type="button" data-resumo>📋 Copiar resumo para motoboy avulso</button>';
  if (p.tipoEntrega === 'entrega' && ['novo', 'preparo'].includes(p.status)) secundarios += '<button class="btn-outline-sm" type="button" data-converter>🔄 Sem entregador? Converter para retirada</button>';
  if (p.status === 'preparo') secundarios += '<button class="btn-outline-sm gc-perigo" type="button" data-cancelar-aceito>✖ Cancelar pedido</button>';
  if (p.status === 'entrega') secundarios += '<button class="btn-outline-sm gc-perigo" type="button" data-cancelar-rota>✖ Cancelar entrega em rota</button>';

  // Situação em uma linha (só a que vale agora)
  const situacao = chegou ? '<div class="pedido-chegou">🙋 <strong>O cliente chegou no balcão!</strong> Entregue o pedido.</div>'
    : p.status === 'novo' && minutos >= MIN_ALERTA && pagoOk ? `<div class="pedido-aviso">⚠️ Cliente JÁ PAGOU e espera aceite há ${minutos} min. Aceite agora.</div>`
    : p.status === 'novo' && minutos >= MIN_CANCELAR ? `<div class="pedido-aviso">⏰ ${minutos} min sem resposta: o cliente está esperando. Aceite ou cancele o pedido.</div>`
    : p.status === 'novo' && minutos >= MIN_ALERTA ? `<div class="pedido-aviso">⚠️ Aguardando aceite há ${minutos} min. Aceite o pedido ou recuse.</div>`
    : p.status === 'entrega' && p.tentativaAusente ? `<div class="pedido-aviso">📵 Cliente não atendeu o motoboy${Number.isFinite(p.tentativaAusente.esperaMin) ? ` (esperou ${p.tentativaAusente.esperaMin} min na porta)` : ''}. ${p.clienteWhatsapp ? `<a href="https://wa.me/55${esc(String(p.clienteWhatsapp).replace(/\D/g, '').replace(/^55/, ''))}" target="_blank" rel="noopener">📲 Chamar o cliente</a>` : 'Ligue para o cliente.'}</div>`
    : naBagNaLoja ? `<div class="pedido-na-cozinha">🏪 Com ${esc(p.motoboyNome || 'o motoboy')}, ainda na loja</div>`
    : p.status === 'entrega' ? `<div class="pc-linha">🛵 Com <strong>${esc(p.motoboyNome || (p.motoboyId ? 'entregador (app)' : 'sem entregador'))}</strong>${p.entregaPropria ? ' · entrega própria' : ''}</div>`
    : p.status === 'preparo' && p.liberadoEm ? `<div class="pedido-liberado">📤 Liberado${p.liberadoEm.toMillis ? ` há ${Math.max(0, Math.round((Date.now() - p.liberadoEm.toMillis()) / 60000))} min` : ''} — esperando motoboy${p.pronto ? ' · ✅ pronto' : ' · 🍳 preparando'}</div>`
    : p.status === 'preparo' && p.reservadoPor && p.reservadoEm?.toMillis && Date.now() - p.reservadoEm.toMillis() < 90 * 60000 ? `<div class="pedido-reserva">📌 ${esc(p.reservadoNome || 'Entregador')} reservou${p.pronto ? ' · ✅ pronto' : ' · 🍳 preparando'}</div>`
    : p.status === 'preparo' && p.pronto ? `<div class="pedido-pronto">✅ ${textoLoja('Cozinha', AppState.lojaDados)}: pronto</div>`
    : p.status === 'preparo' ? `<div class="pedido-na-cozinha">🍳 ${textoLoja('Cozinha', AppState.lojaDados)}: preparando</div>` : '';

  // Cartão: faixa colorida, nº, nome, tempo; etiquetas; valor com a forma de pagamento
  const atrasoNovo = p.status === 'novo' && minutos >= MIN_ALERTA;
  const corTempo = atrasoNovo || minutos >= 35 ? 'vermelho' : minutos >= 25 ? 'amarelo' : 'verde';
  const trocoCent = p.formaPagamento === 'dinheiro' && p.trocoParaCentavos > p.totalCentavos ? p.trocoParaCentavos - p.totalCentavos : 0;
  const nomePlat = p.plataforma && p.plataforma.nome ? ` no ${esc(p.plataforma.nome)}${p.plataforma.pedido ? ` #${esc(p.plataforma.pedido)}` : ''}` : '';
  const pg = pagoOk ? ['pago', `✅ PAGO${nomePlat || (p.pagamentoOnline === 'cartao' ? ' no cartão online' : p.pagamentoOnline === 'infinitepay' ? ' na InfinitePay' : p.formaPagamento === 'pix' ? ' no Pix' : '')}`]
    : p.formaPagamento === 'dinheiro' ? ['din', `💵 Dinheiro${trocoCent ? ` · troco ${formatarCentavos(trocoCent)}${p.trocoProprio ? ' (com o motoboy, dinheiro dele)' : ''}` : ''}`]
    : ['cartao', 'cartao_entrega'].includes(p.formaPagamento) ? ['car', `💳 Cartão${p.formaPagamento === 'cartao_entrega' || p.tipoEntrega !== 'retirada' ? ' na entrega' : ''}`]
    : p.formaPagamento === 'pix' ? ['pix', '💠 Pix']
    : ['outro', esc(p.formaPagamento || '')];
  const obsCurta = p.observacao ? String(p.observacao).trim() : '';
  const previa = (p.itens || []).map(i => `${i.quantidade}x ${i.nome}`).join(', ');
  div.innerHTML = `
    <div class="pc2-faixa"></div>
    <div class="pc-topo pc2-topo">
      <span class="pc2-num">#${esc(p.numeroPedido || p.id.slice(0, 4))}</span>
      <strong class="pc2-nome">${esc(primeiroNome)}${p.clienteVip ? ' <span class="badge-vip" title="Cliente fiel">⭐</span>' : ''}</strong>
      ${p.criadoEm?.toMillis ? `<span class="pedido-idade pc2-tempo pc2-t-${emAberto ? corTempo : 'neutro'}${atrasoNovo || (emAberto && minutos >= 35) ? ' alerta' : ''}">⏱ ${minutos} min</span>` : ''}
    </div>
    <div class="pc2-tags">
      <span class="pc2-tag">${p.tipoEntrega === 'retirada' ? '🏪 Retirada' : `🛵 ${esc(bairro || 'Entrega')}`}</span>
      <span class="pc2-tag">${qtdItens} ${qtdItens === 1 ? 'item' : 'itens'}</span>
      ${obsCurta ? `<span class="pc2-tag pc2-tag-obs" title="Observação do cliente">📝 ${esc(obsCurta.length > 40 ? obsCurta.slice(0, 38) + '…' : obsCurta)}</span>` : ''}
      ${p.fiscal ? '<span class="pc2-tag" title="Cliente pediu CPF/CNPJ na nota">🧾 CPF na nota</span>' : ''}
      ${p.origem === 'guia' ? '<span class="pc2-tag" title="O cliente achou a loja pelo Guia de Lojas">🗺️ Guia</span>' : ''}
      ${p.agendadoHora ? `<span class="pc2-tag" title="Pedido agendado pelo cliente">📅 Para ${esc(p.agendadoHora)}</span>` : ''}
    </div>
    <div class="pc2-valor">
      <b>${formatarCentavos(p.totalCentavos)}</b>
      <span class="pc2-pg pc2-pg-${pg[0]}${pagoOk ? ' pago-ok' : ''}">${pg[1]}</span>
    </div>
    ${p.formaPagamento === 'pix' && !pagoOk && !['concluido', 'cancelado'].includes(p.status) ? `<div class="pc-troco">🛡️ Pix combinado: só conte como pago quando o dinheiro aparecer no extrato da sua conta. Print de comprovante não vale.${pixLoja() ? ' <button type="button" class="btn-outline-sm" data-pix-qr>💠 QR Pix</button>' : ''}</div>` : ''}
    ${situacao}
    ${principal ? `<div class="pc2-acao">${principal}</div>` : ''}
    <details class="pc-detalhes pc2-det" data-detalhes${cardsAbertos.has(p.id) ? ' open' : ''}>
      <summary><span class="pc2-previa">${esc(previa || 'Ver o pedido')}</span><span class="pc2-ver">Ver detalhes</span></summary>
      <p class="pc-linha"><strong>${esc(p.clienteNome)}</strong> ${p.clienteWhatsapp ? `· ${esc(p.clienteWhatsapp)}` : ''}</p>
      ${p.clienteVip ? `<p class="gc-dica">⭐ Cliente fiel (${esc(p.clientePedidosAntes)} pedidos): que tal um mimo ou prioridade no preparo?</p>` : ''}
      ${p.recebedorNome ? `<p class="pc-linha">👤 Quem recebe: <strong>${esc(p.recebedorNome)}</strong>${p.recebedorWhats ? ` (${esc(p.recebedorWhats)})` : ''}</p>` : ''}
      ${p.clienteRestrito ? '<p class="pc-linha" style="color:#9a3412;">⚠ Cliente com 2 ausências seguidas</p>' : ''}
      ${p.tipoEntrega !== 'retirada' ? `<p class="pc-linha" style="color:var(--text-muted);">📍 ${esc(p.enderecoTexto)}</p>` : ''}
      ${p.pinoManual ? '<p class="pc-linha" style="color:#92400e;">📍 Pino ajustado à mão pelo cliente</p>' : ''}
      ${p.pinoAproximado ? '<p class="pc-linha" style="color:#92400e;">📍 Pino aproximado (endereço digitado no caixa)</p>' : ''}
      ${p.observacao ? `<p class="pc-linha">📝 <strong>${esc(p.observacao)}</strong></p>` : ''}
      ${p.fiscal || lojaEmiteNfce(AppState.lojaDados) ? `<div class="pc-fiscal">
        ${p.fiscal && p.fiscal.documentoMascarado ? `<span>🧾 CPF/CNPJ na nota: <strong data-doc-nota>${esc(p.fiscal.documentoMascarado)}</strong></span> <button type="button" class="btn-outline-sm" data-ver-doc>👁 Ver completo</button>` : '<span>🧾 Sem CPF/CNPJ na nota</span>'}
        ${p.fiscal && p.fiscal.statusEmissao ? `<small>Nota: ${esc(TEXTO_STATUS_NOTA[p.fiscal.statusEmissao] || p.fiscal.statusEmissao)}${p.fiscal.numeroNota ? ` nº ${esc(p.fiscal.numeroNota)}` : ''}${p.fiscal.erroEmissao ? ` · ${esc(p.fiscal.erroEmissao)}` : ''}${p.fiscal.urlDanfe ? ` · <a href="${esc(p.fiscal.urlDanfe)}" target="_blank" rel="noopener">abrir a nota</a>` : ''}</small>` : ''}
        ${lojaEmiteNfce(AppState.lojaDados) && p.status !== 'cancelado' && !(p.fiscal && p.fiscal.statusEmissao === 'autorizada') ? '<button type="button" class="btn-outline-sm" data-nfce>🧾 Emitir NFC-e</button>' : ''}
      </div>` : ''}
      ${p.descontoFidelidadeCentavos ? `<div class="pedido-premio">🎁 Prêmio fidelidade usado: −${formatarCentavos(p.descontoFidelidadeCentavos)} (já descontado do total)</div>` : ''}
      ${p.descontoCupomCentavos ? `<div class="pedido-premio">🏷️ Cupom ${esc(p.cupom?.codigo || '')}: −${formatarCentavos(p.descontoCupomCentavos)} (já descontado do total)</div>` : ''}
      ${p.cashbackUsadoCentavos ? `<div class="pedido-premio">💸 Cashback usado: −${formatarCentavos(p.cashbackUsadoCentavos)} (já descontado do total)</div>` : ''}
      ${(p.itens || []).length ? `<div class="pc-itens">
        ${p.itens.map(i => { const unit = Number(i.unitarioCentavos ?? i.precoCentavos); return `<div class="pc-item-linha"><span>${esc(i.quantidade)}x ${esc(i.nome)} ${i.detalhes?.length ? `(${esc(i.detalhes.join(', '))})` : ''}</span>${Number.isFinite(unit) && unit > 0 ? `<b>${formatarCentavos(unit * (Number(i.quantidade) || 1))}</b>` : ''}</div>`; }).join('')}
      </div>` : ''}
      ${(() => { const sub = (p.itens || []).reduce((a, i) => { const u = Number(i.unitarioCentavos ?? i.precoCentavos); return Number.isFinite(u) ? a + u * (Number(i.quantidade) || 1) : a; }, 0); const desc = (Number(p.descontoCupomCentavos) || 0) + (Number(p.descontoFidelidadeCentavos) || 0) + (Number(p.cashbackUsadoCentavos) || 0);
        return `<div class="pc-quebra">
          ${sub ? `<div class="pc-linha pc-resumo"><span>Subtotal dos itens</span><span>${formatarCentavos(sub)}</span></div>` : ''}
          ${p.freteCentavos ? `<div class="pc-linha pc-resumo"><span>🛵 Entrega${p.distanciaKm ? ` (${esc(p.distanciaKm)} km)` : ''}</span><span>${formatarCentavos(p.freteCentavos)}</span></div>` : ''}
          ${desc ? `<div class="pc-linha pc-resumo"><span>Descontos</span><span>− ${formatarCentavos(desc)}</span></div>` : ''}
          <div class="pc-linha pc-resumo pc-total-linha"><span>Total</span><b>${formatarCentavos(p.totalCentavos)}</b></div>
        </div>`; })()}
      ${p.motoboyId || p.motoboyNome ? `<p class="pc-linha">🛵 Entregador: <strong>${esc(p.motoboyNome || 'entregador do app (sem nome no pedido)')}</strong>${p.entregaPropria ? ' · entrega própria' : ''}</p>` : ''}
      ${(() => { const h = (t) => (t && t.toDate ? t.toDate().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : (t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''));
        const partes = [p.criadoEm ? `Pedido às ${h(p.criadoEm)}` : '', p.saiuParaEntregaEm ? `saiu às ${h(p.saiuParaEntregaEm)}` : '', p.entregueEm ? `entregue às ${h(p.entregueEm)}` : ''].filter(Boolean);
        return partes.length ? `<p class="pc-linha" style="color:var(--text-muted);">🕒 ${partes.join(' · ')}</p>` : ''; })()}
      <div class="pc-sec">${secundarios}</div>
    </details>
  `;
  const det = div.querySelector('[data-detalhes]');
  det.addEventListener('toggle', () => { if (det.open) cardsAbertos.add(p.id); else cardsAbertos.delete(p.id); });

  div.querySelector('[data-pix-qr]')?.addEventListener('click', () => abrirPixLoja({ valorCentavos: p.totalCentavos, txid: `PED${p.numeroPedido || ''}`, titulo: `Pix do pedido #${p.numeroPedido || p.id.slice(0, 4)}`, whatsapp: p.clienteWhatsapp }));
  div.querySelector('[data-print]')?.addEventListener('click', () => imprimirComandaTermica(p));
  div.querySelector('[data-ver-doc]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const d = await chamarFiscal(AppState.lojaId, { acao: 'ver', pedidoId: p.id });
      div.querySelector('[data-doc-nota]').textContent = formatarDocumento(d.documento);
      b.remove();
    } catch (err) { showToast(err.message, 6000); b.disabled = false; }
  });
  div.querySelector('[data-nfce]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true; b.textContent = '🧾 Emitindo...';
    try {
      const d = await chamarFiscal(AppState.lojaId, { acao: 'emitir', pedidoId: p.id });
      const f = d.fiscal || {};
      showToast(f.statusEmissao === 'autorizada' ? `✅ NFC-e autorizada${f.numeroNota ? ` nº ${f.numeroNota}` : ''}.` : `⚠️ Nota ${TEXTO_STATUS_NOTA[f.statusEmissao] || f.statusEmissao}${f.erroEmissao ? `: ${f.erroEmissao}` : ''}`, 7000);
    } catch (err) { showToast(err.message, 8000); }
    b.disabled = false; b.textContent = '🧾 Emitir NFC-e';
  });
  div.querySelector('[data-resumo]')?.addEventListener('click', () => copiarResumoAvulso(p));
  div.querySelector('[data-converter]')?.addEventListener('click', () => converterParaRetirada(p));
  div.querySelector('[data-cancelar-rota]')?.addEventListener('click', () => cancelarEmRota(p));
  div.querySelector('[data-cancelar-aceito]')?.addEventListener('click', () => cancelarAceito(p));
  div.querySelector('[data-avisar]')?.addEventListener('click', () => marcarAvisado(p));
  div.querySelector('[data-recusar]')?.addEventListener('click', async (e) => {
    const pago = p.pagamentoStatus === 'aprovado';
    const pixCombinado = p.formaPagamento === 'pix' && !pago;
    const motivo = await escolherMotivoRecusa(p, { pago, pixCombinado, atrasado: minutosDesde(p) >= MIN_CANCELAR });
    if (motivo === null) return;
    e.target.disabled = true;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), {
        status: 'cancelado',
        motivoCancelamento: motivo.trim().slice(0, 120) || 'Recusado pela loja',
        canceladoEm: serverTimestamp(),
        atualizadoEm: serverTimestamp()
      });
      avisarCliente(p.id);
      devolverEstoque(p.id);
      showToast(pago ? (p.pagamentoOnline === 'cartao'
        ? `Pedido #${p.numeroPedido || ''} cancelado. Devolva o valor no cartão em Relatórios → ⚠️ Exceções.`
        : `Pedido #${p.numeroPedido || ''} cancelado. Devolva ${p.pagamentoOnline === 'infinitepay' ? 'o valor pelo app da InfinitePay' : 'o Pix ao cliente'} (Relatórios → ⚠️ Exceções → Pix a devolver).`) : `Pedido #${p.numeroPedido || ''} cancelado.`, pago ? 8000 : 3000);
    } catch (err) { console.error(err); e.target.disabled = false; showToast('Não foi possível cancelar agora. Tente de novo.'); }
  });

  // Liberar: o pedido vai para a lista dos motoboys e cada um escolhe se pega (o app sugere o que combina com a rota)
  div.querySelector('[data-liberar]')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), { liberadoEm: serverTimestamp(), atualizadoEm: serverTimestamp() });
      try { navigator.vibrate && navigator.vibrate(40); } catch (_) {}
      showToast(`📤 Pedido #${p.numeroPedido || ''} liberado: os motoboys já estão vendo.`);
    } catch (err) { console.error(err); e.target.disabled = false; showToast('Não foi possível liberar agora.'); }
  });
  div.querySelector('[data-desliberar]')?.addEventListener('click', async () => {
    try { await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), { liberadoEm: null, atualizadoEm: serverTimestamp() }); }
    catch (err) { console.error(err); showToast('Não foi possível agora.'); }
  });

  const btnNext = div.querySelector('[data-next]');
  if (btnNext) {
    btnNext.onclick = async () => {
      const novoStatus = btnNext.dataset.next;
      try { navigator.vibrate && navigator.vibrate(40); } catch (_) {}
      if (novoStatus === 'entrega') return despacharParaEntregador(p);
      // Aceitou: abre o WhatsApp do cliente com o resumo pronto (antes de esperar o servidor, senão o celular bloqueia a janela)
      const zapResumo = p.status === 'novo' && novoStatus === 'preparo' && resumoAoAceitarLigado() ? linkResumoWhats(p) : null;
      if (zapResumo) { try { window.open(zapResumo, '_blank'); } catch (_) {} }
      await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), {
        status: novoStatus,
        atualizadoEm: serverTimestamp(),
        ...(novoStatus === 'concluido' ? { entregueEm: serverTimestamp() } : {})
      });
      avisarCliente(p.id);
      if (novoStatus === 'concluido') carimbarPedido(p.id);
      showToast(`Pedido #${esc(p.numeroPedido)} movido para ${novoStatus.toUpperCase()}`);
    };
  }

  return div;
}

// Aviso de "saiu para entrega" pelo WhatsApp do próprio atendente (grátis), com o link de acompanhamento
function linkAvisoWhats(p) {
  const numero = String(p.clienteWhatsapp || '').replace(/\D/g, '');
  if (numero.length < 10) return null;
  const primeiroNome = String(p.clienteNome || '').trim().split(/\s+/)[0] || '';
  const link = `${window.location.origin}/${AppState.slug}/pedido/${encodeURIComponent(p.id)}${p.chaveAcomp ? `#k=${p.chaveAcomp}` : ''}`;
  const texto = `Olá${primeiroNome ? `, ${primeiroNome}` : ''}! Seu pedido #${p.numeroPedido || ''} da ${AppState.lojaDados.nome} saiu para entrega 🛵\nAcompanhe a moto ao vivo: ${link}`;
  return `https://wa.me/${numero.startsWith('55') ? numero : '55' + numero}?text=${encodeURIComponent(texto)}`;
}
// 📣 Entregador na porta do cliente pediu para a loja avisar: bipe + cartão de 1 clique
function linkChegadaWhats(p) {
  const numero = String(p.clienteWhatsapp || '').replace(/\D/g, '');
  if (numero.length < 10) return null;
  const primeiro = String(p.clienteNome || '').trim().split(/\s+/)[0] || '';
  const url = `${window.location.origin}/${AppState.slug}/pedido/${encodeURIComponent(p.id)}${p.chaveAcomp ? `#k=${p.chaveAcomp}` : ''}`;
  const texto = `Olá${primeiro ? ` ${primeiro}` : ''}, seu pedido da ${AppState.lojaDados.nome} acabou de chegar! Acompanhe ou fale com o entregador pelo link: ${url}`;
  return `https://wa.me/${numero.startsWith('55') ? numero : '55' + numero}?text=${encodeURIComponent(texto)}`;
}
const chegadasTocadas = new Set();
function renderizarChegadasMotoboy() {
  const box = document.getElementById('chegadas-motoboy');
  if (!box || papel === 'cozinha') return;
  const ms = (t) => (t?.toMillis ? t.toMillis() : 0);
  const lista = ultimosPedidos.filter(p => p.status === 'entrega' && p.avisoChegadaSolicitado && ms(p.avisoChegadaEm) > ms(p.avisoChegadaAtendidoEm));
  // 🆘 Imprevisto na rua (queda, pneu, alagamento, risco): um cartão por motoboy, até a loja marcar "Ciente" ou ele "Resolvido"
  const imprevistos = [];
  ultimosPedidos.forEach(p => {
    const im = p.status === 'entrega' && p.imprevisto;
    if (!im || !im.em || im.resolvidoEm || im.vistoEm) return;
    const chave = (p.motoboyId || '') + ':' + ms(im.em);
    const ja = imprevistos.find(x => x.chave === chave);
    if (ja) ja.pedidos.push(p); else imprevistos.push({ chave, im, pedidos: [p] });
  });
  const impNovos = imprevistos.filter(x => !chegadasTocadas.has('imp:' + x.chave));
  impNovos.forEach(x => chegadasTocadas.add('imp:' + x.chave));
  if (impNovos.length) { [0, 600, 1200, 1800].forEach(t => setTimeout(tocarAvisoChegada, t)); try { navigator.vibrate && navigator.vibrate([300, 100, 300, 100, 300]); } catch (_) {} }
  // 💠 Motoboy na porta pedindo para conferir um Pix
  const pixes = ultimosPedidos.filter(p => p.status === 'entrega' && p.formaPagamento === 'pix' && p.pagamentoStatus !== 'aprovado' && p.pixConferirEm && ms(p.pixConferirEm) > ms(p.pixConferidoEm));
  const novos = lista.filter(p => !chegadasTocadas.has(p.id + ':' + ms(p.avisoChegadaEm)));
  novos.forEach(p => chegadasTocadas.add(p.id + ':' + ms(p.avisoChegadaEm)));
  const pixNovos = pixes.filter(p => !chegadasTocadas.has('pix:' + p.id + ':' + ms(p.pixConferirEm)));
  pixNovos.forEach(p => chegadasTocadas.add('pix:' + p.id + ':' + ms(p.pixConferirEm)));
  if (novos.length || pixNovos.length) { tocarAvisoChegada(); setTimeout(tocarAvisoChegada, 700); if (pixNovos.length) setTimeout(tocarAvisoChegada, 1400); try { navigator.vibrate && navigator.vibrate([150, 80, 150]); } catch (_) {} }
  box.classList.toggle('hidden', !lista.length && !pixes.length && !imprevistos.length);
  if (!lista.length && !pixes.length && !imprevistos.length) { box.innerHTML = ''; return; }
  box.innerHTML = imprevistos.map(({ im, pedidos }) => {
    const min = Math.max(0, Math.round((Date.now() - ms(im.em)) / 60000));
    const c = im.coords && Number.isFinite(Number(im.coords.lat)) ? im.coords : null;
    return `<div class="card chegada-card imprevisto-card">
      <div class="chegada-topo"><strong>🆘 Imprevisto com ${esc(im.motoboyNome || pedidos[0].motoboyNome || 'o entregador')}</strong><small>${min ? `há ${min} min` : 'agora'}</small></div>
      <p><strong>${esc(im.tipo || '')}</strong></p>
      <p class="gc-dica">Está com ${pedidos.length > 1 ? `${pedidos.length} pedidos` : 'o pedido'}: ${pedidos.map(p => '#' + esc(p.numeroPedido || p.id.slice(0, 4))).join(', ')}. Ligue para ele e combine o que fazer (outro motoboy, avisar o cliente...).</p>
      <div class="chegada-acoes">
        ${c ? `<a class="btn-primary" href="https://www.google.com/maps/search/?api=1&query=${Number(c.lat)},${Number(c.lng)}" target="_blank" rel="noopener">📍 Ver onde ele está</a>` : '<p class="gc-dica">Sem GPS no momento do aviso.</p>'}
        <button type="button" class="btn-outline-sm" data-imprevisto-ok="${esc(pedidos.map(p => p.id).join(','))}">✓ Ciente</button>
      </div>
    </div>`;
  }).join('') + pixes.map(p => {
    const min = Math.max(0, Math.round((Date.now() - ms(p.pixConferirEm)) / 60000));
    return `<div class="card chegada-card pix-conferir-card">
      <div class="chegada-topo"><strong>💠 O Pix caiu? · Pedido #${esc(p.numeroPedido || p.id.slice(0, 4))}</strong><small>${esc(p.motoboyNome || 'Entregador')} esperando na porta · ${min ? `há ${min} min` : 'agora'}</small></div>
      <p>Confira no banco da loja um Pix de <strong>${formatarCentavos(p.totalCentavos)}</strong>${p.clienteNome ? ` de ${esc(String(p.clienteNome).split(/\s+/)[0])}` : ''}.</p>
      <div class="chegada-acoes">
        <button type="button" class="btn-primary" data-pix-resp="caiu" data-pix-id="${esc(p.id)}">✅ Caiu</button>
        <button type="button" class="btn-outline-sm" data-pix-resp="nao" data-pix-id="${esc(p.id)}">❌ Não caiu</button>
      </div>
    </div>`;
  }).join('') + lista.map(p => {
    const link = linkChegadaWhats(p);
    const min = Math.max(0, Math.round((Date.now() - ms(p.avisoChegadaEm)) / 60000));
    return `<div class="card chegada-card">
      <div class="chegada-topo"><strong>📣 Entregador chegou · Pedido #${esc(p.numeroPedido || p.id.slice(0, 4))}</strong><small>${esc(p.motoboyNome || 'Entregador')} · ${min ? `há ${min} min` : 'agora'}</small></div>
      <p>${esc(String(p.clienteNome || 'Cliente').split(/\s+/)[0])} · ${esc(p.enderecoPartes && p.enderecoPartes.rua ? `${p.enderecoPartes.rua}${p.enderecoPartes.numero ? ', ' + p.enderecoPartes.numero : ''}` : p.enderecoTexto || '')}</p>
      ${p.avisoChegadaWhatsAuto ? '<p class="chegada-ok">✅ O cliente já foi avisado automaticamente pelo WhatsApp da loja.</p>' : ''}
      <div class="chegada-acoes">
        ${link && !p.avisoChegadaWhatsAuto ? `<a class="btn-primary btn-whats" href="${esc(link)}" target="_blank" rel="noopener" data-chegada-whats="${esc(p.id)}">📲 Enviar aviso de chegada no WhatsApp da Loja</a>` : ''}
        ${!link && !p.avisoChegadaWhatsAuto ? '<p class="gc-dica">Pedido sem WhatsApp do cliente: ligue para ele.</p>' : ''}
        <button type="button" class="btn-outline-sm" data-chegada-ok="${esc(p.id)}">✓ Resolvido</button>
      </div>
    </div>`;
  }).join('');
  const resolver = (id) => updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', id), { avisoChegadaAtendidoEm: serverTimestamp() }).catch(err => { console.error(err); showToast('Não foi possível marcar.'); });
  box.querySelectorAll('[data-chegada-whats]').forEach(a => a.addEventListener('click', () => {
    const id = a.dataset.chegadaWhats;
    updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', id), { avisoChegadaAtendidoEm: serverTimestamp(), avisoChegadaWhatsEm: serverTimestamp() }).catch(() => {});
  }));
  box.querySelectorAll('[data-chegada-ok]').forEach(b => { b.onclick = () => resolver(b.dataset.chegadaOk); });
  box.querySelectorAll('[data-imprevisto-ok]').forEach(b => {
    b.onclick = () => {
      b.disabled = true;
      Promise.all(b.dataset.imprevistoOk.split(',').map(id => updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', id), { 'imprevisto.vistoEm': serverTimestamp() })))
        .catch(err => { console.error(err); b.disabled = false; showToast('Não foi possível marcar. Tente de novo.'); });
    };
  });
  box.querySelectorAll('[data-pix-resp]').forEach(b => {
    b.onclick = async () => {
      const caiu = b.dataset.pixResp === 'caiu';
      if (!caiu && !confirm('Confirmar que o Pix NÃO apareceu no banco da loja?\nO motoboy vai ver isso e não entrega até o cliente resolver.')) return;
      // "O Pix caiu" conferido na mão libera a entrega: dono direto, funcionário com o PIN (fica registrado)
      if (caiu && !(await pedirPinDono('confirmar que o Pix caiu no banco', { tipo: 'pix', pedidoId: b.dataset.pixId }))) return;
      box.querySelectorAll(`[data-pix-id="${b.dataset.pixId}"]`).forEach(x => { x.disabled = true; });
      try {
        await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', b.dataset.pixId), { pixConferido: caiu ? 'caiu' : 'nao', pixConferidoEm: serverTimestamp(), pixConferidoPor: (auth.currentUser && auth.currentUser.uid) || null, ...(caiu ? comAutorizacao() : {}) });
        showToast(caiu ? '✅ O motoboy já viu: pode entregar.' : '❌ O motoboy foi avisado que o Pix não caiu.', 4000);
      } catch (err) { console.error(err); showToast('Não foi possível responder. Tente de novo.'); box.querySelectorAll(`[data-pix-id="${b.dataset.pixId}"]`).forEach(x => { x.disabled = false; }); }
    };
  });
}

function marcarAvisado(p) {
  updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), { avisoWhatsEm: serverTimestamp() }).catch(() => {});
}

function imprimirComandaTermica(p) {
  const area = document.getElementById('print-receipt');
  area.innerHTML = `
    <div style="text-align:center; border-bottom:1px dashed #000; padding-bottom:6px;">
      <strong>${esc(String(AppState.lojaDados.nome || '').toUpperCase())}</strong><br/>
      PEDIDO #${esc(p.numeroPedido || p.id.slice(0, 4))}<br/>
      ${new Date().toLocaleString('pt-BR')}
    </div>
    <div style="padding:6px 0; border-bottom:1px dashed #000;">
      Cliente: ${esc(p.clienteNome)}${p.clienteVip ? ' *VIP*' : ''}<br/>
      Tel: ${esc(p.clienteWhatsapp)}<br/>
      ${p.recebedorNome ? `Recebe: ${esc(p.recebedorNome)}${p.recebedorWhats ? ' ' + esc(p.recebedorWhats) : ''}<br/>` : ''}
      ${p.enderecoPartes && p.enderecoPartes.rua
        ? `${p.enderecoPartes.bairro ? `<strong style="font-size:15px;">${esc(p.enderecoPartes.bairro.toUpperCase())}</strong><br/>` : ''}${esc(p.enderecoPartes.rua)}${p.enderecoPartes.numero ? ', ' + esc(p.enderecoPartes.numero) : ''}<br/>${p.enderecoPartes.compl ? `<strong>REF: ${esc(p.enderecoPartes.compl)}</strong><br/>` : ''}${p.enderecoPartes.apelido ? `(${esc(p.enderecoPartes.apelido)})` : ''}${p.tipoLocal === 'condominio' ? ' [CONDOMINIO]' : p.tipoLocal === 'rural' ? ' [RURAL]' : ''}`
        : `End: ${esc(p.enderecoTexto)}`}
    </div>
    <div style="padding:6px 0; border-bottom:1px dashed #000;">
      ${(p.itens || []).map(i => `
        <div>${esc(i.quantidade)}x ${esc(i.nome)} - ${formatarCentavos(i.unitarioCentavos * i.quantidade)}</div>
        ${i.detalhes?.length ? `<div style="font-size:11px;">  * ${esc(i.detalhes.join(' | '))}</div>` : ''}
      `).join('')}
    </div>
    <div style="padding-top:6px;">
      ${p.freteCentavos ? `Subtotal: ${formatarCentavos(p.subtotalCentavos ?? (p.totalCentavos - p.freteCentavos))}<br/>Entrega: ${formatarCentavos(p.freteCentavos)}<br/>` : ''}
      ${p.tipoEntrega === 'retirada' ? '*** RETIRADA NA LOJA ***<br/>' : ''}
      ${p.observacao ? `<strong>OBS: ${esc(p.observacao)}</strong><br/>` : ''}
      ${p.fiscal && p.fiscal.documentoMascarado ? `CPF/CNPJ na nota: ${esc(p.fiscal.documentoMascarado)}<br/>` : ''}
      ${p.descontoFidelidadeCentavos ? `Premio fidelidade: -${formatarCentavos(p.descontoFidelidadeCentavos)}<br/>` : ''}
      ${p.descontoCupomCentavos ? `Cupom ${esc(p.cupom?.codigo || '')}: -${formatarCentavos(p.descontoCupomCentavos)}<br/>` : ''}
      ${p.cashbackUsadoCentavos ? `Cashback: -${formatarCentavos(p.cashbackUsadoCentavos)}<br/>` : ''}
      ${p.numeroAgendado || p.agendadoHora ? `<strong>AGENDADO PARA ${esc(p.agendadoHora || '')}${p.agendadoDia ? ` (${esc(p.agendadoDia.slice(8, 10))}/${esc(p.agendadoDia.slice(5, 7))})` : ''}</strong><br/>` : ''}
      <strong>TOTAL: ${formatarCentavos(p.totalCentavos)}</strong><br/>
      Pagamento: ${esc((p.formaPagamento || '').toUpperCase())}
      ${p.trocoParaCentavos > p.totalCentavos ? `<br/>TROCO P/ ${formatarCentavos(p.trocoParaCentavos)}: ${formatarCentavos(p.trocoParaCentavos - p.totalCentavos)}` : ''}
    </div>
  `;
  window.print();
}

// Cria um cardápio de teste (pizza meio a meio + bebidas) no documento único da vitrine
// Despacha o pedido para um entregador escolhido da lista (ele passa a ver no app na hora)
// Despacho com conferência (transação): se um motoboy pegou o pedido pelo app neste meio-tempo, ou ele foi
// cancelado/concluído, o balcão NÃO passa por cima; avisa quem está com ele.
async function despacharSeguro(pedidoId, dados) {
  const ref = doc(db, 'lojas', AppState.lojaId, 'pedidos', pedidoId);
  await runTransaction(db, async (tx) => {
    const atual = await tx.get(ref);
    const d = atual.exists() ? atual.data() : null;
    if (!d) throw Object.assign(new Error('Pedido não encontrado.'), { aviso: true });
    if (['cancelado', 'concluido', 'ocorrencia'].includes(d.status)) throw Object.assign(new Error(`O pedido #${d.numeroPedido || ''} já está ${d.status === 'cancelado' ? 'cancelado' : 'finalizado'}.`), { aviso: true });
    if (d.status === 'entrega' && (d.motoboyId || d.entregaPropria) && d.motoboyId !== dados.motoboyId) {
      throw Object.assign(new Error(`O pedido #${d.numeroPedido || ''} já saiu com ${d.motoboyNome || 'outro entregador'}. Nada foi mudado.`), { aviso: true });
    }
    tx.update(ref, dados);
  });
}

export async function despacharParaEntregador(p, { caixa = null } = {}) {
  let entregadores = [];
  try {
    const snap = await getDocs(collection(db, 'lojas', AppState.lojaId, 'entregadores'));
    entregadores = snap.docs.map(d => ({ uid: d.id, nome: d.data().nome || 'Entregador', trocoCentavos: Number(d.data().trocoLevadoCentavos) || 0 }));
  } catch (err) {
    console.error(err);
    showToast('Erro ao carregar a lista de entregadores.');
    return;
  }

  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.6); z-index:1000; display:flex; align-items:center; justify-content:center; padding:16px;';
  overlay.innerHTML = `
    <div class="card" style="max-width:380px; width:100%; margin:0;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <h3>Quem vai entregar o #${esc(p.numeroPedido || p.id.slice(0, 4))}?</h3>
        <button class="btn-outline-sm" data-fechar>✕</button>
      </div>
      ${entregadores.map(e => `
        <button class="btn-outline-sm" data-uid="${esc(e.uid)}" style="width:100%; text-align:left; padding:12px; margin-bottom:8px; font-size:15px;">🛵 ${esc(e.nome)}${p.reservadoPor === e.uid ? ' <small>📌 reservou este</small>' : ''}</button>
      `).join('')}
      <button class="btn-outline-sm" data-propria="1" style="width:100%; text-align:left; padding:12px; margin-bottom:8px; font-size:15px;">🙋 Eu mesmo / entregador sem o app</button>
      ${entregadores.length ? '' : '<p class="gc-dica">Nenhum motoboy cadastrado com o app. Cadastre em ⚙ Configurações → Equipe, ou faça a entrega você mesmo.</p>'}
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
  overlay.querySelector('[data-propria]').onclick = async () => {
    try {
      await despacharSeguro(p.id, {
        status: 'entrega', motoboyId: null, motoboyNome: 'Entregador da loja', entregaPropria: true,
        saiuParaEntregaEm: serverTimestamp(), atualizadoEm: serverTimestamp()
      });
      avisarCliente(p.id);
      const rota = urlRota(p);
      let qr = '';
      try { qr = await qrSvg(rota, 5); } catch (_) {}
      const link = linkAvisoWhats(p);
      overlay.querySelector('.card').innerHTML = `
        <h3>🛵 Pedido #${esc(p.numeroPedido || '')} saiu com a loja</h3>
        <p class="gc-dica">Quem vai entregar aponta a câmera do celular para o QR Code e o mapa abre direto no endereço do cliente.</p>
        ${qr ? `<div class="qr-img" style="display:flex; justify-content:center; margin:8px 0;">${qr}</div>` : ''}
        <button class="btn-outline-sm" type="button" data-resumo style="width:100%;">📋 Copiar resumo (endereço, mapa, valor e telefone)</button>
        ${link ? `<a class="btn-primary btn-whats" style="margin-top:8px;" href="${esc(link)}" target="_blank" rel="noopener" data-avisar>📲 Avisar cliente no WhatsApp</a>` : ''}
        <button class="btn-outline-sm" data-fechar style="width:100%; margin-top:8px;">Fechar</button>`;
      overlay.querySelector('[data-resumo]').onclick = () => copiarResumoAvulso(p);
      overlay.querySelector('[data-avisar]')?.addEventListener('click', () => marcarAvisado(p));
      overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
    } catch (err) { console.error(err); showToast(err && err.aviso ? `⚠️ ${err.message}` : 'Erro ao despachar o pedido.', 6000); if (err && err.aviso) overlay.remove(); }
  };
  overlay.querySelectorAll('[data-uid]').forEach(btn => {
    btn.onclick = async () => {
      const escolhido = entregadores.find(e => e.uid === btn.dataset.uid);
      btn.disabled = true;
      try {
        await despacharSeguro(p.id, {
          status: 'entrega',
          motoboyId: escolhido.uid,
          motoboyNome: escolhido.nome,
          saiuParaEntregaEm: serverTimestamp(),
          motoboyCoords: { naLoja: true }, // o cliente é avisado quando o motoboy desliza "Iniciar rota"
          atualizadoEm: serverTimestamp()
        });
        const troco = p.formaPagamento === 'dinheiro' && p.trocoParaCentavos > p.totalCentavos && !(p.pagamentoStatus === 'aprovado') ? p.trocoParaCentavos - p.totalCentavos : 0;
        if (!troco) {
          overlay.remove();
          showToast(`Pedido #${p.numeroPedido || ''} na bag de ${escolhido.nome}. O cliente é avisado quando ele iniciar a rota.`, 5000);
          return;
        }
        // 💵 Pedido com troco: o app do motoboy só deixa sair com o troco. Já oferece mandar agora.
        const cx = caixa || (estadoCaixa && estadoCaixa.caixaAberto ? { turnoId: estadoCaixa.turnoId, terminalId: estadoCaixa.terminalId || null } : null);
        overlay.querySelector('.card').innerHTML = `
          <h3>🛵 #${esc(p.numeroPedido || '')} na bag de ${esc(escolhido.nome)}</h3>
          <div class="dp-troco-aviso">💵 Este pedido precisa de <strong>${formatarCentavos(troco)}</strong> de troco (cliente paga com ${formatarCentavos(p.trocoParaCentavos)}).
            <small>O app do motoboy <strong>só deixa sair</strong> com o troco: registrado aqui no caixa ou confirmado por ele (dinheiro dele).</small>
            ${escolhido.trocoCentavos ? `<small>Ele já está com ${formatarCentavos(escolhido.trocoCentavos)} de troco da loja.</small>` : ''}</div>
          <button class="btn-primary" type="button" data-enviar-troco style="width:100%;">💵 Enviar troco agora (${formatarCentavos(troco)})</button>
          <button class="btn-outline-sm" type="button" data-fechar style="width:100%; margin-top:8px;">Fechar</button>`;
        overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
        overlay.querySelector('[data-enviar-troco]').onclick = () => {
          overlay.remove();
          abrirTrocoMotoboy({ turnoId: cx && cx.turnoId, terminalId: cx && cx.terminalId, uid: escolhido.uid, centavos: troco, pedidoId: p.id, obs: `troco do pedido #${p.numeroPedido || ''}` });
        };
      } catch (err) {
        console.error(err);
        btn.disabled = false;
        showToast(err && err.aviso ? `⚠️ ${err.message}` : 'Erro ao despachar o pedido.', 6000);
        if (err && err.aviso) overlay.remove();
      }
    };
  });
}

// Pedido cancelado antes de sair: o servidor devolve ao estoque o que foi vendido (e o prêmio fidelidade usado).
// Uma vez só por pedido, mesmo se dois aparelhos pedirem ao mesmo tempo.
function devolverEstoque(pedidoId) {
  if (papel === 'cozinha') return;
  apiEstoque({ acao: 'devolver', pedidoId }).catch(err => showToast('⚠️ Cancelado, mas o estoque não voltou: ' + err.message, 6000));
}

// ===================== Estoque (todos da equipe) =====================
// v320: todos os produtos aparecem (com e sem controle), Contar na própria
// tela (antes era prompt() nativo, invisível/bloqueável — botão mudo),
// busca com código de barras, limite de "acabando" visível e histórico
// por período/produto. Um vocabulário só: Entrada, Baixa e Contar.
async function apiEstoque(corpo) {
  const u = auth.currentUser;
  const r = await fetch('/api/estoque', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível mexer no estoque.');
  return d;
}

async function abrirEstoqueRapido() {
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia';
  const lerLocal = (c) => { try { return localStorage.getItem(c); } catch (_) { return null; } };
  const guardarLocal = (c, v) => { try { localStorage.setItem(c, v); } catch (_) {} };
  const limiteGuardado = lerLocal(`gc-estoque-baixo-${AppState.lojaId}`);
  let limite = limiteGuardado === null || limiteGuardado === '' ? LIMITE_ESTOQUE_BAIXO_PADRAO
    : Math.min(999, Math.max(0, Math.round(Number(limiteGuardado) || 0)));
  overlay.innerHTML = `
    <div class="card gc-form cfg-janela es2-janela">
      ${cabecalhoCfg('📦', 'Estoque', 'Entrada, baixa e contagem de todos os produtos')}
      <div class="cfg-rolagem es2-rolagem">
        <div class="es2-resumo" data-resumo hidden>
          <button type="button" class="es2-r es2-r-tot" data-filtro=""><b>0</b>📦 Produtos da loja</button>
          <button type="button" class="es2-r es2-r-esg" data-filtro="esg"><b>0</b>❌ Esgotados</button>
          <button type="button" class="es2-r es2-r-aca" data-filtro="aca"><b>0</b><span data-aca-rot>🛟 Segurança / acabando</span></button>
          <button type="button" class="es2-r es2-r-ok" data-filtro="ok"><b>0</b>✅ Com estoque</button>
          <button type="button" class="es2-r es2-r-sem" data-filtro="sem"><b>0</b>➖ Sem controle</button>
        </div>
        <p class="es2-limite" data-limite hidden>🛟 <span><b>Estoque de segurança:</b> Avisar que está acabando quando restarem até
          <input type="number" min="0" max="999" inputmode="numeric" data-limite-campo value="${limite}" aria-label="Estoque de segurança padrão em unidades" /> un. nos produtos sem limite próprio. Ao entrar nesse limite, o dono recebe aviso no mural antes de esgotar; o aviso não repete a cada venda.</span></p>
        <div data-seguranca></div>
        <div class="es2-busca-linha" data-busca-linha hidden>
          <input type="search" class="es2-busca" data-busca placeholder="🔎 Procurar por nome ou bipar o código..." autocomplete="off" />
          <button type="button" class="es2-b es2-def" data-camera aria-label="Ler código de barras com a câmera">📷</button>
        </div>
        <div class="es2-atalhos" data-atalhos hidden>
          <button type="button" class="es2-at es2-at-ent" data-mov="entrada"><span aria-hidden="true">➕</span><b>Entrada</b><small>Chegou mercadoria</small></button>
          <button type="button" class="es2-at es2-at-bx" data-mov="baixa"><span aria-hidden="true">➖</span><b>Baixa</b><small>Saiu sem ser venda</small></button>
          <button type="button" class="es2-at es2-at-ct" data-mov="contar"><span aria-hidden="true">✏️</span><b>Contar</b><small>Conferir na prateleira</small></button>
        </div>
        <button type="button" class="btn-outline-sm es2-hist-bt" data-historico hidden>📜 Movimentações (quem, quando e por quê)</button>
        <div data-hist class="es2-hist" hidden>
          <div class="es2-hist-filtros">
            <span data-hist-dias>
              <button type="button" class="es2-chip ativo" data-dias="1">Hoje</button>
              <button type="button" class="es2-chip" data-dias="7">7 dias</button>
              <button type="button" class="es2-chip" data-dias="30">30 dias</button>
            </span>
            <select data-hist-prod aria-label="Movimentações de um produto"><option value="">Todos os produtos</option></select>
          </div>
          <div data-hist-lista></div>
        </div>
        <p class="es2-dica">Em cada produto: <strong>➕ Entrada</strong> (chegou mercadoria), <strong>➖ Baixa</strong> (perda, avaria, uso interno) ou <strong>✏️ Contar</strong> (quantidade conferida na prateleira). As vendas do caixa e do site descontam sozinhas. O estoque nunca fica negativo.</p>
        <div data-lista><p class="gc-dica">Carregando...</p></div>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = () => overlay.remove(); });
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  const lista = overlay.querySelector('[data-lista]');
  const campoBusca = overlay.querySelector('[data-busca]');
  let todos = [];
  let insumos = [];
  let filtro = '';
  const controlados = () => todos.filter(p => controlaEstoque(p));
  const semControle = () => todos.filter(p => !controlaEstoque(p));
  const totalDe = (p) => (usaGrade(p) ? Object.values(p.estoqueGrade).reduce((a, q) => a + Math.max(0, Number(q) || 0), 0) : estoqueAtual(p, AppState.lojaDados));
  const limProduto = (p) => limiteSegurancaProduto(p, limite);
  const sitProduto = (p) => {
    if (!controlaEstoque(p)) return 'sem';
    if (!usaGrade(p)) return situacaoEstoque(totalDe(p), limProduto(p));
    const qs = Object.values(p.estoqueGrade).map(q => Number(q) || 0);
    return totalDe(p) <= 0 ? 'esg' : qs.some(q => situacaoEstoque(q, limProduto(p)) !== 'ok') ? 'aca' : 'ok';
  };
  const editorSegurancaProduto = (p) => {
    const lim = limProduto(p), st = sitProduto(p);
    return `<div class="es2-seguranca es2-seguranca-${st}">
      <span>${st === 'esg' ? '❌ <b>Esgotado</b>' : st === 'aca' ? '🛟 <b>Entrou no estoque de segurança</b> — repor antes de esgotar' : '🛟 Estoque de segurança'} · avisar o dono com até</span>
      <input type="number" min="0" max="999" inputmode="numeric" value="${lim}" data-seguranca-campo="${esc(p.id)}" aria-label="Estoque de segurança de ${esc(p.nome)} em unidades" />
      <span>un.${usaGrade(p) ? ' por tamanho/cor' : ''}</span>
      <button type="button" class="es2-b es2-def" data-seguranca-salvar="${esc(p.id)}">Salvar limite</button>
      <small>0 desliga o aviso deste produto.</small>
    </div>`;
  };
  const qtdTexto = (q) => (q <= 0 ? 'Esgotado' : `${q} un.`);
  const nomeVar = (k) => k.split('|').filter(x => x !== '-').join(' · ');
  const MOTIVOS_BAIXA = [['quebra', '💥 Perda ou avaria'], ['venda_balcao', '🧾 Venda no balcão (sem passar no caixa)'], ['consumo', '🍽 Consumo da equipe'], ['brinde', '🎁 Brinde ou cortesia'], ['acerto', '🔢 Ajuste de contagem']];
  const MOTIVOS_ENTRADA = [['reposicao', '📦 Reposição (chegou mercadoria)'], ['acerto', '🔢 Ajuste de contagem']];
  const MOTIVOS_CONTAR = [['acerto', '🔢 Contagem na prateleira'], ['quebra', '💥 Perda ou avaria achada na contagem'], ['consumo', '🍽 Uso interno achado na contagem']];
  const NOME_MOTIVO = { quebra: 'Perda ou avaria', venda_balcao: 'Venda no balcão', consumo: 'Consumo da equipe', brinde: 'Brinde ou cortesia',
    acerto: 'Ajuste de contagem', reposicao: 'Reposição', venda: 'Venda', devolucao: 'Devolução', ativar: 'Controle ativado' };

  function cartaoControlado(p) {
    const st = sitProduto(p);
    if (usaGrade(p)) {
      return `<div class="es2-pr es2-${st}">
        <div class="es2-pl"><strong>${esc(p.nome)}</strong><span class="es2-qt">${qtdTexto(totalDe(p))}</span></div>
        <div class="es2-sub">Por tamanho e cor</div>
        ${editorSegurancaProduto(p)}
        ${resumoReceita(p)}
        <div class="es2-vars">${Object.entries(p.estoqueGrade).map(([k, q]) => `
          <div class="es2-vl es2-${situacaoEstoque(q, limProduto(p))}">
            <span class="es2-vn">${esc(nomeVar(k))} <small>${q <= 0 ? 'esgotado' : q + ' un.'}</small></span>
            <button type="button" class="es2-b es2-perda" data-baixa="${esc(p.id)}" data-var="${esc(k)}" aria-label="Baixa">➖</button>
            <button type="button" class="es2-b es2-mais" data-entrada="${esc(p.id)}" data-var="${esc(k)}" aria-label="Entrada">➕</button>
            <button type="button" class="es2-b es2-def" data-contar="${esc(p.id)}" data-var="${esc(k)}" aria-label="Contar">✏️</button>
          </div>`).join('')}</div>
      </div>`;
    }
    const q = totalDe(p);
    return `<div class="es2-pr es2-${st}">
      <div class="es2-pl"><strong>${esc(p.nome)}</strong><span class="es2-qt">${qtdTexto(q)}</span></div>
      ${Number(p.estoqueDiario) > 0 ? `<div class="es2-sub">repõe ${Number(p.estoqueDiario)} todo dia</div>` : ''}
      ${editorSegurancaProduto(p)}
      ${resumoReceita(p)}
      <div class="es2-bts">
        <button type="button" class="es2-b es2-perda" data-baixa="${esc(p.id)}">➖ Baixa</button>
        <button type="button" class="es2-b es2-mais" data-entrada="${esc(p.id)}">➕ Entrada</button>
        <button type="button" class="es2-b es2-def" data-contar="${esc(p.id)}">✏️ Contar</button>
      </div>
      <div class="es2-bts es2-bts-1"><button type="button" class="es2-b es2-def" data-ficha="${esc(p.id)}">🧾 Ficha técnica — Por insumo${temReceita(p) ? '' : ' (montar com insumos)'}</button></div>
    </div>`;
  }
  // 🧾 Ficha técnica: o que o produto consome de insumo por venda
  const insumoPorId = (id) => insumos.find(i => i.id === id);
  function resumoReceita(p) {
    if (!temReceita(p)) return '';
    const disp = disponivelReceita(p, insumos);
    const partes = p.receita.map(r => {
      const ins = insumoPorId(r.insumoId);
      return ins ? `${esc(ins.nome)} ${formatarQtdInsumo(r.qtd, ins.unidade)}` : 'insumo removido';
    }).join(' · ');
    const custo = custoReceitaCentavos(p, insumos);
    return `<div class="es2-receita">🧾 Por insumo — consome por venda: ${partes}<br>
      ${disp > 0 ? `✅ Dá para montar <b>${disp}</b>` : '❌ <b>Esgotado: falta insumo para montar</b>'}${custo != null ? ` · custo dos insumos ${formatarCentavos(custo)}` : ''}</div>`;
  }
  function abrirFicha(p) {
    if (!insumos.length) {
      popupPainel('Primeiro cadastre os insumos na seção "🧺 Por insumo" desta tela (ex.: pão, carne, queijo). Depois volte aqui e monte a ficha técnica do produto.');
      return;
    }
    const caixa = document.createElement('div');
    caixa.className = 'gc-overlay';
    let linhas = (p.receita || []).map(r => ({ insumoId: r.insumoId, qtd: r.qtd }));
    if (!linhas.length) linhas = [{ insumoId: insumos[0].id, qtd: 1 }];
    caixa.innerHTML = `<div class="card gc-form cfg-janela es2-mov">
      ${cabecalhoCfg('🧾', 'Ficha técnica — Por insumo', p.nome)}
      <div class="cfg-rolagem cfg2-rolagem">
        <p class="es2-dica">Quanto este produto consome de cada insumo <strong>por venda</strong>. Ex.: ${esc(exemplosInsumoDoRamo(AppState.lojaDados).produto)} consome ${esc(exemplosInsumoDoRamo(AppState.lojaDados).insumos)}. Cada venda baixa os insumos sozinha; quando falta insumo para montar, o produto aparece esgotado na vitrine.</p>
        <div data-linhas></div>
        <button type="button" class="btn-outline-sm es2-add-insumo" data-add>+ Adicionar insumo</button>
        <p class="es2-mov-efeito" data-efeito></p>
      </div>
      <div class="es2-mov-rodape">
        <button type="button" class="btn-primary es2-mov-ok" data-ok>💾 Salvar a ficha técnica</button>
        ${temReceita(p) ? '<button type="button" class="btn-outline-sm" data-tirar>Tirar a ficha técnica deste produto</button>' : ''}
      </div>
    </div>`;
    document.body.appendChild(caixa);
    const fechar = () => caixa.remove();
    caixa.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = fechar; });
    caixa.onclick = (e) => { if (e.target === caixa) fechar(); };
    const box = caixa.querySelector('[data-linhas]'), efeito = caixa.querySelector('[data-efeito]'), ok = caixa.querySelector('[data-ok]');
    function pintar() {
      box.innerHTML = linhas.map((l, idx) => {
        const ins = insumoPorId(l.insumoId) || insumos[0];
        return `<div class="es2-ficha-linha">
          <select data-f-insumo="${idx}" aria-label="Insumo">${insumos.map(i => `<option value="${esc(i.id)}" ${i.id === l.insumoId ? 'selected' : ''}>${esc(i.nome)} (tem ${formatarQtdInsumo(i.saldo, i.unidade)})</option>`).join('')}</select>
          <input type="number" min="0" step="any" inputmode="decimal" value="${l.qtd}" data-f-qtd="${idx}" aria-label="Quantidade por venda" />
          <span>${esc(ins.unidade)}</span>
          <button type="button" class="es2-b es2-perda" data-f-remover="${idx}" aria-label="Tirar este insumo da ficha">✕</button>
        </div>`;
      }).join('');
      box.querySelectorAll('[data-f-insumo]').forEach(sel => sel.onchange = () => { linhas[Number(sel.dataset.fInsumo)].insumoId = sel.value; pintar(); });
      box.querySelectorAll('[data-f-qtd]').forEach(inp => inp.oninput = () => { linhas[Number(inp.dataset.fQtd)].qtd = Number(String(inp.value).replace(',', '.')); conta(); });
      box.querySelectorAll('[data-f-remover]').forEach(b => b.onclick = () => { linhas.splice(Number(b.dataset.fRemover), 1); pintar(); });
      conta();
    }
    function conta() {
      const validas = linhas.filter(l => l.insumoId && Number(l.qtd) > 0);
      const disp = validas.length ? disponivelReceita({ receita: validas }, insumos) : null;
      efeito.innerHTML = validas.length
        ? (disp > 0 ? `Com o estoque de hoje, dá para montar <b>${disp}</b> deste produto.` : '❌ Com o estoque de hoje, <b>não dá para montar nenhum</b>: o produto fica esgotado na vitrine até chegar insumo.')
        : 'Escolha ao menos um insumo e quanto o produto consome dele por venda.';
      ok.disabled = !validas.length || validas.length !== linhas.length;
    }
    caixa.querySelector('[data-add]').onclick = () => { linhas.push({ insumoId: insumos[0].id, qtd: 1 }); pintar(); };
    const salvar = async (receita) => {
      ok.disabled = true; ok.textContent = 'Salvando...';
      try {
        const d = await apiEstoque({ acao: 'receita', produtoId: p.id, receita });
        showToast(receita.length ? `🧾 Ficha de ${p.nome} salva: dá para montar ${d.receitaDisponivel}.` : `🧾 Ficha de ${p.nome} retirada.`);
        fechar();
      } catch (err) { popupPainel(err.message); ok.disabled = false; ok.textContent = '💾 Salvar a ficha técnica'; }
      await carregar();
    };
    ok.onclick = () => { if (!ok.disabled) salvar(linhas.map(l => ({ insumoId: l.insumoId, qtd: Number(l.qtd) }))); };
    const btTirar = caixa.querySelector('[data-tirar]');
    if (btTirar) btTirar.onclick = () => salvar([]);
    pintar();
  }

  // 🧺 Por insumo: cadastro, entrada/baixa/contagem (quantidade pode ser quebrada)
  function abrirInsumoCadastro(insumo = null) {
    const caixa = document.createElement('div');
    caixa.className = 'gc-overlay';
    caixa.innerHTML = `<div class="card gc-form cfg-janela es2-mov">
      ${cabecalhoCfg('🧺', insumo ? 'Editar insumo' : 'Novo insumo', 'Por insumo: não aparece na vitrine, é o que a loja usa para montar os produtos')}
      <div class="cfg-rolagem cfg2-rolagem">
        <label class="es2-mov-l">Nome</label>
        <input type="text" class="es2-campo" data-i-nome maxlength="60" placeholder="Ex.: Pão de hambúrguer" value="${esc(insumo?.nome || '')}" />
        <label class="es2-mov-l">Unidade</label>
        <select class="es2-mov-sel" data-i-unidade>${UNIDADES_INSUMO.map(u => `<option value="${u}" ${insumo?.unidade === u ? 'selected' : ''}>${u}</option>`).join('')}</select>
        ${insumo ? `<p class="es2-dica">Saldo de hoje: <b>${formatarQtdInsumo(insumo.saldo, insumo.unidade)}</b>. Para mudar o saldo, use Entrada, Baixa ou Contar no cartão do insumo.</p>`
          : `<label class="es2-mov-l">Quantidade que tem hoje</label>
             <input type="number" class="es2-campo" data-i-saldo min="0" step="any" inputmode="decimal" value="0" />`}
        <label class="es2-mov-l">Custo por unidade (R$)</label>
        <input type="number" class="es2-campo" data-i-custo min="0" step="any" inputmode="decimal" value="${insumo ? (Number(insumo.custoCentavos) || 0) / 100 : 0}" />
        <label class="es2-mov-l">🛟 Estoque de segurança — avisar o dono quando restarem até</label>
        <input type="number" class="es2-campo" data-i-limite min="0" step="any" inputmode="decimal" value="${insumo ? limiteSegurancaInsumo(insumo) : limiteSegurancaInsumoPadrao('un')}" />
        <p class="es2-dica">Ao entrar nesse limite, o dono recebe aviso no mural antes de esgotar, com quantos produtos ainda dá para montar. O aviso não repete a cada venda. 0 desliga.</p>
        <label class="es2-mov-l">Código de barras (se tiver)</label>
        <input type="text" class="es2-campo" data-i-codigo maxlength="30" value="${esc(insumo?.codigoBarras || '')}" />
      </div>
      <div class="es2-mov-rodape">
        <button type="button" class="btn-primary es2-mov-ok" data-ok>💾 Salvar o insumo</button>
        ${insumo ? '<button type="button" class="btn-outline-sm" data-excluir>🗑 Excluir este insumo</button>' : ''}
      </div>
    </div>`;
    document.body.appendChild(caixa);
    const fechar = () => caixa.remove();
    caixa.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = fechar; });
    caixa.onclick = (e) => { if (e.target === caixa) fechar(); };
    const ok = caixa.querySelector('[data-ok]');
    if (!insumo) caixa.querySelector('[data-i-unidade]').onchange = (e) => { caixa.querySelector('[data-i-limite]').value = limiteSegurancaInsumoPadrao(e.target.value); };
    ok.onclick = async () => {
      const nome = caixa.querySelector('[data-i-nome]').value.trim();
      if (!nome) { popupPainel('Escreva o nome do insumo (ex.: Pão de hambúrguer, Carne moída, Queijo).'); return; }
      ok.disabled = true; ok.textContent = 'Salvando...';
      try {
        await apiEstoque({ acao: 'insumo-salvar', insumo: {
          id: insumo?.id || null, nome,
          unidade: caixa.querySelector('[data-i-unidade]').value,
          saldo: insumo ? undefined : Number(String(caixa.querySelector('[data-i-saldo]').value).replace(',', '.')) || 0,
          custoCentavos: Math.round((Number(String(caixa.querySelector('[data-i-custo]').value).replace(',', '.')) || 0) * 100),
          limite: Number(String(caixa.querySelector('[data-i-limite]').value).replace(',', '.')) || 0,
          codigoBarras: caixa.querySelector('[data-i-codigo]').value.trim() || null
        } });
        showToast(`🧺 Insumo ${nome} salvo.`);
        fechar();
      } catch (err) { popupPainel(err.message); ok.disabled = false; ok.textContent = '💾 Salvar o insumo'; }
      await carregar();
    };
    const btExcluir = caixa.querySelector('[data-excluir]');
    if (btExcluir) btExcluir.onclick = async () => {
      btExcluir.disabled = true;
      try {
        await apiEstoque({ acao: 'insumo-excluir', insumoId: insumo.id });
        showToast(`🗑 Insumo ${insumo.nome} excluído.`);
        fechar();
      } catch (err) { popupPainel(err.message); btExcluir.disabled = false; }
      await carregar();
    };
    setTimeout(() => caixa.querySelector('[data-i-nome]').focus(), 50);
  }
  function abrirMovInsumo(insumo, tipo) {
    const entrada = tipo === 'entrada', contar = tipo === 'contar';
    const caixa = document.createElement('div');
    caixa.className = 'gc-overlay';
    caixa.innerHTML = `<div class="card gc-form cfg-janela es2-mov">
      ${cabecalhoCfg(entrada ? '➕' : contar ? '✏️' : '➖', `${entrada ? 'Entrada' : contar ? 'Contar' : 'Baixa'} — ${insumo.nome}`, `Tem ${formatarQtdInsumo(insumo.saldo, insumo.unidade)}`)}
      <div class="cfg-rolagem cfg2-rolagem">
        <label class="es2-mov-l">${contar ? `Quantas (${insumo.unidade}) você contou?` : `Quantas (${insumo.unidade})?`}</label>
        <input type="number" class="es2-campo es2-campo-grande" data-qtd min="0" step="any" inputmode="decimal" value="${contar ? insumo.saldo : 1}" />
        <label class="es2-mov-l">Motivo</label>
        <div class="es2-mov-mot">${(entrada ? MOTIVOS_ENTRADA : contar ? MOTIVOS_CONTAR : MOTIVOS_BAIXA).map(([m, t], i) =>
          `<label><input type="radio" name="es2-imot" value="${m}" ${i === 0 ? 'checked' : ''}/> ${t}</label>`).join('')}</div>
      </div>
      <div class="es2-mov-rodape">
        <p class="es2-mov-efeito" data-efeito></p>
        <button type="button" class="btn-primary es2-mov-ok" data-ok>${entrada ? '➕ Dar entrada' : contar ? '✏️ Salvar a contagem' : '➖ Dar baixa'}</button>
      </div>
    </div>`;
    document.body.appendChild(caixa);
    const fechar = () => caixa.remove();
    caixa.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = fechar; });
    caixa.onclick = (e) => { if (e.target === caixa) fechar(); };
    const campo = caixa.querySelector('[data-qtd]'), efeito = caixa.querySelector('[data-efeito]'), ok = caixa.querySelector('[data-ok]');
    const qtd = () => Number(String(campo.value).replace(',', '.'));
    const conta = () => {
      const q = qtd(), at = Number(insumo.saldo) || 0;
      let pode = Number.isFinite(q) && q >= 0;
      if (contar) efeito.innerHTML = pode ? `Tem ${formatarQtdInsumo(at, insumo.unidade)} e você contou ${formatarQtdInsumo(q, insumo.unidade)}: o saldo passa a ser <b>${formatarQtdInsumo(q, insumo.unidade)}</b>.` : 'Digite a quantidade contada (0 ou mais).';
      else if (!pode || q <= 0) { pode = false; efeito.textContent = 'Digite a quantidade (maior que zero).'; }
      else if (!entrada && q > at) { pode = false; efeito.innerHTML = `⛔ Só tem ${formatarQtdInsumo(at, insumo.unidade)}. Não dá para dar baixa em ${formatarQtdInsumo(q, insumo.unidade)}.`; }
      else efeito.innerHTML = `Tem ${formatarQtdInsumo(at, insumo.unidade)} → vai ficar <b>${formatarQtdInsumo(entrada ? at + q : at - q, insumo.unidade)}</b>.`;
      if (pode) {
        const depois = contar ? q : entrada ? at + q : at - q;
        const lim = limiteSegurancaInsumo(insumo);
        if (cruzouEstoqueSeguranca(at, depois, lim)) efeito.innerHTML += `<br>🛟 Ao salvar, entra no <b>estoque de segurança</b> (até ${formatarQtdInsumo(lim, insumo.unidade)}) e o dono recebe aviso no mural antes de esgotar.`;
        else if (entrouEstoqueSeguranca(depois, lim) && entrouEstoqueSeguranca(at, lim)) efeito.innerHTML += `<br>🛟 Já está no estoque de segurança (até ${formatarQtdInsumo(lim, insumo.unidade)}); o aviso não repete.`;
      }
      ok.disabled = !pode;
    };
    campo.oninput = conta; conta();
    ok.onclick = async () => {
      if (ok.disabled) return;
      const rotulo = ok.textContent;
      ok.disabled = true; ok.textContent = 'Salvando...';
      try {
        const motivo = caixa.querySelector('input[name="es2-imot"]:checked')?.value || 'acerto';
        await apiEstoque({ acao: 'insumo-mov', insumoId: insumo.id, motivo,
          ...(contar ? { definir: qtd() } : { delta: entrada ? qtd() : -qtd() }) });
        showToast(`🧺 ${insumo.nome} atualizado.`);
        fechar();
      } catch (err) { popupPainel(err.message); ok.disabled = false; ok.textContent = rotulo; }
      await carregar();
    };
    setTimeout(() => { campo.focus(); campo.select(); }, 50);
  }
  function secaoInsumos(termo, filtroSit = '') {
    const vis = insumos.filter(i => achaProdutoEstoque(i, termo) && (!filtroSit || situacaoInsumo(i) === filtroSit));
    const cab = `<h3 class="es2-secao">🧺 Por insumo — não vão para a vitrine (${insumos.length})</h3>
      <p class="es2-dica">É o que a loja usa para montar os produtos: o cliente compra o produto pronto (ex.: ${esc(exemplosInsumoDoRamo(AppState.lojaDados).produto)}), mas o estoque guarda os insumos dele (ex.: ${esc(exemplosInsumoDoRamo(AppState.lojaDados).insumos)}). Monte a <strong>🧾 ficha técnica</strong> no cartão do produto e cada venda baixa os insumos sozinha.</p>
      <button type="button" class="btn-outline-sm es2-ativar-todos" data-novo-insumo>+ Novo insumo</button>`;
    if (!insumos.length) return cab + '<p class="gc-dica">Nenhum insumo cadastrado. Se cada produto da vitrine já tem saldo próprio no controle 📦 Por quantidade, você não precisa cadastrar insumo.</p>';
    if (!vis.length) return cab + '<p class="gc-dica">Nenhum insumo com esse nome, código ou situação.</p>';
    return cab + `<div class="es2-lista">${vis.map(i => {
      const st = situacaoInsumo(i);
      const usados = todos.filter(p => temReceita(p) && p.receita.some(r => r.insumoId === i.id));
      const usadoEm = usados.map(p => p.nome);
      const limIns = limiteSegurancaInsumo(i);
      const montar = usados.slice(0, 4).map(p => `${p.nome}: dá para montar ${disponivelReceita(p, insumos)}`).join(' · ');
      return `<div class="es2-pr es2-${st}">
        <div class="es2-pl"><strong>${esc(i.nome)}</strong><span class="es2-qt">${formatarQtdInsumo(i.saldo, i.unidade)}</span></div>
        <div class="es2-sub">${st === 'esg' ? `❌ <b>esgotado</b> (segurança até ${formatarQtdInsumo(limIns, i.unidade)})` : st === 'aca' ? `🛟 <b>entrou no estoque de segurança</b> (avisa até ${formatarQtdInsumo(limIns, i.unidade)}) — repor antes de esgotar` : `🛟 segurança: avisa até ${formatarQtdInsumo(limIns, i.unidade)}`}${Number(i.custoCentavos) > 0 ? ` · custo ${formatarCentavos(i.custoCentavos)}/${esc(i.unidade)}` : ''}${usadoEm.length ? `<br>🧾 Usado em: ${esc(usadoEm.slice(0, 4).join(', '))}${montar ? `<br>${esc(montar)}` : ''}` : ''}</div>
        <div class="es2-bts es2-bts-4">
          <button type="button" class="es2-b es2-perda" data-i-baixa="${esc(i.id)}">➖ Baixa</button>
          <button type="button" class="es2-b es2-mais" data-i-entrada="${esc(i.id)}">➕ Entrada</button>
          <button type="button" class="es2-b es2-def" data-i-contar="${esc(i.id)}">✏️ Contar</button>
          <button type="button" class="es2-b es2-def" data-i-editar="${esc(i.id)}">⚙️ Editar</button>
        </div>
      </div>`;
    }).join('')}</div>`;
  }

  function desenhar() {
    const termo = campoBusca.value.trim();
    const r = resumoEstoqueLoja(todos, AppState.lojaDados, limite);
    const cont = { '': r.total, esg: r.esg, aca: r.aca, ok: r.ok, sem: r.semControle };
    overlay.querySelectorAll('[data-filtro]').forEach(b => {
      b.querySelector('b').textContent = cont[b.dataset.filtro];
      b.classList.toggle('ativo', filtro === b.dataset.filtro);
    });
    overlay.querySelector('[data-aca-rot]').textContent = `🛟 Segurança / acabando`;
    const emSeguranca = [];
    for (const p of controlados()) {
      const lim = limProduto(p);
      if (usaGrade(p)) for (const [k, q] of Object.entries(p.estoqueGrade || {})) if (entrouEstoqueSeguranca(q, lim)) emSeguranca.push(`${p.nome} (${nomeVar(k)}): ${q} un. · segurança até ${lim} un.`);
      else if (entrouEstoqueSeguranca(totalDe(p), lim)) emSeguranca.push(`${p.nome}: ${totalDe(p)} un. · segurança até ${lim} un.`);
    }
    for (const i of insumos) {
      const lim = limiteSegurancaInsumo(i);
      if (!entrouEstoqueSeguranca(i.saldo, lim)) continue;
      const montar = todos.filter(p => temReceita(p) && p.receita.some(r => r.insumoId === i.id)).slice(0, 4)
        .map(p => `${p.nome}: dá para montar ${disponivelReceita(p, insumos)}`).join(' · ');
      emSeguranca.push(`${i.nome}: ${formatarQtdInsumo(i.saldo, i.unidade)} · segurança até ${formatarQtdInsumo(lim, i.unidade)}${montar ? ` · ${montar}` : ''}`);
    }
    overlay.querySelector('[data-seguranca]').innerHTML = emSeguranca.length
      ? `<div class="es2-alerta-seguranca" role="alert"><b>🛟 Estoque de segurança — repor antes de esgotar (${emSeguranca.length})</b><ul>${emSeguranca.slice(0, 12).map(x => `<li>${esc(x)}</li>`).join('')}</ul>${emSeguranca.length > 12 ? `<small>e mais ${emSeguranca.length - 12} item(ns) abaixo.</small>` : ''}</div>` : '';
    const passa = (p) => achaProdutoEstoque(p, termo);
    const visCtrl = controlados().filter(p => passa(p) && (!filtro || sitProduto(p) === filtro));
    const visSem = semControle().filter(p => passa(p) && (!filtro || filtro === 'sem'));
    let html = '';
    if (visCtrl.length) html += `<h3 class="es2-secao">📦 Por quantidade (${visCtrl.length})</h3><p class="es2-dica">Produto da vitrine com saldo próprio: cada venda desconta a quantidade dele.</p><div class="es2-lista">${visCtrl.map(cartaoControlado).join('')}</div>`;
    if (visSem.length) {
      html += `<h3 class="es2-secao">📦 Por quantidade — sem controle ainda (${visSem.length})</h3>
        <p class="es2-dica">Estes produtos vendem sem descontar de lugar nenhum. Ative o controle por quantidade com o saldo que tem hoje — depois, cada venda desconta sozinha. Se o produto é montado com insumos, monte a ficha técnica no controle 🧺 Por insumo.</p>
        ${visSem.length > 1 ? '<button type="button" class="btn-outline-sm es2-ativar-todos" data-ativar-todos>✅ Ativar por quantidade em todos estes</button>' : ''}
        <div class="es2-lista">${visSem.map(p => `<div class="es2-pr es2-sem">
          <div class="es2-pl"><strong>${esc(p.nome)}</strong><span class="es2-qt es2-qt-sem">sem controle</span></div>
          ${resumoReceita(p)}
          <div class="es2-bts es2-bts-2"><button type="button" class="es2-b es2-mais" data-ativar="${esc(p.id)}">✅ Ativar por quantidade</button><button type="button" class="es2-b es2-def" data-ficha="${esc(p.id)}">🧾 Ficha técnica — Por insumo</button></div>
        </div>`).join('')}</div>`;
    }
    if (!filtro || filtro === 'sem') html += secaoInsumos(termo);
    else if (['esg', 'aca', 'ok'].includes(filtro)) html += secaoInsumos(termo, filtro);
    if (!html) html = `<p class="gc-dica">Nenhum produto ${termo ? 'com esse nome ou código' : 'nessa situação'}.${filtro ? ' Toque no quadrinho de novo para ver todos.' : ''}</p>`;
    lista.innerHTML = html;
    const abrir = (tipo) => (b) => {
      const p = todos.find(x => x.id === (b.dataset.baixa || b.dataset.entrada || b.dataset.contar));
      const q = b.dataset.var ? Number(p.estoqueGrade[b.dataset.var]) || 0 : totalDe(p);
      if (tipo === 'baixa' && q <= 0) { popupPainel(`"${p.nome}" está esgotado: não tem unidade para dar baixa. Quando chegar mercadoria, use ➕ Entrada.`); return; }
      abrirMovimento(tipo, { produtoId: p.id, variacao: b.dataset.var });
    };
    lista.querySelectorAll('[data-baixa]').forEach(b => b.onclick = () => abrir('baixa')(b));
    lista.querySelectorAll('[data-entrada]').forEach(b => b.onclick = () => abrir('entrada')(b));
    lista.querySelectorAll('[data-contar]').forEach(b => b.onclick = () => abrir('contar')(b));
    lista.querySelectorAll('[data-ativar]').forEach(b => b.onclick = () => abrirAtivar([todos.find(x => x.id === b.dataset.ativar)]));
    const btTodos = lista.querySelector('[data-ativar-todos]');
    if (btTodos) btTodos.onclick = () => abrirAtivar(visSem);
    lista.querySelectorAll('[data-ficha]').forEach(b => b.onclick = () => abrirFicha(todos.find(x => x.id === b.dataset.ficha)));
    lista.querySelectorAll('[data-seguranca-salvar]').forEach(b => b.onclick = async () => {
      const prod = todos.find(x => x.id === b.dataset.segurancaSalvar);
      const campo = lista.querySelector(`[data-seguranca-campo="${CSS.escape(prod.id)}"]`);
      const valor = Math.round(Number(campo.value));
      if (!Number.isFinite(valor) || valor < 0 || valor > 999) { popupPainel('Digite o estoque de segurança em unidades inteiras, de 0 a 999. Use 0 para desligar o aviso deste produto.'); return; }
      b.disabled = true; b.textContent = 'Salvando...';
      try {
        const d = await apiEstoque({ acao: 'seguranca', produtoId: prod.id, limite: valor });
        showToast(valor ? `🛟 ${prod.nome}: avisar o dono com até ${valor} un.${d.alertasNovos && d.alertasNovos.length ? ' Já entrou no estoque de segurança: aviso no mural.' : ''}` : `🛟 ${prod.nome}: aviso de segurança desligado.`);
      } catch (err) { popupPainel(err.message); }
      await carregar();
    });
    const btNovoInsumo = lista.querySelector('[data-novo-insumo]');
    if (btNovoInsumo) btNovoInsumo.onclick = () => abrirInsumoCadastro();
    const movInsumo = (tipo) => (b) => {
      const ins = insumos.find(i => i.id === (b.dataset.iBaixa || b.dataset.iEntrada || b.dataset.iContar));
      if (tipo === 'baixa' && !(Number(ins.saldo) > 0)) { popupPainel(`"${ins.nome}" está esgotado: não tem saldo para dar baixa. Quando chegar, use ➕ Entrada.`); return; }
      abrirMovInsumo(ins, tipo);
    };
    lista.querySelectorAll('[data-i-baixa]').forEach(b => b.onclick = () => movInsumo('baixa')(b));
    lista.querySelectorAll('[data-i-entrada]').forEach(b => b.onclick = () => movInsumo('entrada')(b));
    lista.querySelectorAll('[data-i-contar]').forEach(b => b.onclick = () => movInsumo('contar')(b));
    lista.querySelectorAll('[data-i-editar]').forEach(b => b.onclick = () => abrirInsumoCadastro(insumos.find(i => i.id === b.dataset.iEditar)));
  }

  // ✅ Ativar controle: quantidade inicial de cada um, com prévia antes de gravar
  function abrirAtivar(produtos) {
    const caixa = document.createElement('div');
    caixa.className = 'gc-overlay';
    caixa.innerHTML = `<div class="card gc-form cfg-janela es2-mov">
      ${cabecalhoCfg('✅', 'Ativar controle — Por quantidade', produtos.length === 1 ? produtos[0].nome : `${produtos.length} produtos`)}
      <div class="cfg-rolagem cfg2-rolagem">
        <p class="es2-dica">Digite quantas unidades tem hoje e o <b>estoque de segurança</b> de cada um. Depois de ativar, cada venda desconta sozinha; ao entrar na segurança, o dono recebe aviso no mural antes de esgotar.</p>
        ${produtos.map(p => `<div class="es2-ativar-linha"><span>${esc(p.nome)}</span>
          <label>tem <input type="number" min="0" max="100000" inputmode="numeric" value="0" data-ativar-qtd="${esc(p.id)}" aria-label="Quantidade inicial de ${esc(p.nome)}" /> un.</label>
          <label>🛟 avisar até <input type="number" min="0" max="999" inputmode="numeric" value="${limProduto(p)}" data-ativar-seguranca="${esc(p.id)}" aria-label="Estoque de segurança de ${esc(p.nome)}" /> un.</label></div>`).join('')}
        <p class="es2-mov-efeito" data-efeito></p>
      </div>
      <div class="es2-mov-rodape"><button type="button" class="btn-primary es2-mov-ok" data-ok>✅ Ativar ${produtos.length === 1 ? 'o controle' : `os ${produtos.length} produtos`}</button></div>
    </div>`;
    document.body.appendChild(caixa);
    const fechar = () => caixa.remove();
    caixa.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = fechar; });
    caixa.onclick = (e) => { if (e.target === caixa) fechar(); };
    const efeito = caixa.querySelector('[data-efeito]'), ok = caixa.querySelector('[data-ok]');
    const ler = () => produtos.map(p => ({ produtoId: p.id, nome: p.nome,
      quantidade: Math.round(Number(caixa.querySelector(`[data-ativar-qtd="${CSS.escape(p.id)}"]`).value)),
      seguranca: Math.round(Number(caixa.querySelector(`[data-ativar-seguranca="${CSS.escape(p.id)}"]`).value)) }));
    const conta = () => {
      const itens = ler();
      const valido = itens.every(i => Number.isFinite(i.quantidade) && i.quantidade >= 0 && i.quantidade <= 100000 && Number.isFinite(i.seguranca) && i.seguranca >= 0 && i.seguranca <= 999);
      efeito.innerHTML = valido
        ? itens.map(i => `${esc(i.nome)}: começa com <b>${i.quantidade} un.</b> · 🛟 avisar até <b>${i.seguranca} un.</b>${entrouEstoqueSeguranca(i.quantidade, i.seguranca) ? ' — já entra na segurança e avisa o dono' : ''}`).join('<br>')
        : 'Digite a quantidade inicial (0 ou mais) e o estoque de segurança (0 a 999) de cada produto.';
      ok.disabled = !valido;
    };
    caixa.querySelectorAll('[data-ativar-qtd], [data-ativar-seguranca]').forEach(i => { i.oninput = conta; });
    conta();
    ok.onclick = async () => {
      if (ok.disabled) return;
      ok.disabled = true; ok.textContent = 'Ativando...';
      try {
        const d = await apiEstoque({ acao: 'ativar', itens: ler().map(({ produtoId, quantidade, seguranca }) => ({ produtoId, quantidade, seguranca })) });
        showToast(`✅ Controle ativado em ${d.ativados.length} produto(s).`);
        fechar();
      } catch (err) { popupPainel(err.message); ok.disabled = false; ok.textContent = '✅ Ativar o controle'; }
      await carregar();
    };
  }

  // Entrada / Baixa / Contar numa tela só, com prévia e confirmar sempre visíveis
  function abrirMovimento(tipo, pre = null) {
    const entrada = tipo === 'entrada', contar = tipo === 'contar';
    const motivos = entrada ? MOTIVOS_ENTRADA : contar ? MOTIVOS_CONTAR : MOTIVOS_BAIXA;
    const titulo = entrada ? 'Entrada no estoque' : contar ? 'Contar o estoque' : 'Baixa no estoque';
    const caixa = document.createElement('div');
    caixa.className = 'gc-overlay';
    caixa.innerHTML = `<div class="card gc-form cfg-janela es2-mov">
      ${cabecalhoCfg(entrada ? '➕' : contar ? '✏️' : '➖', titulo, entrada ? 'Chegou mercadoria' : contar ? 'Quantidade conferida na prateleira' : 'Saiu sem ser venda')}
      <div class="cfg-rolagem cfg2-rolagem">
        <label class="es2-mov-l">Produto</label>
        <div class="es2-busca-linha">
          <input type="search" class="es2-busca" data-mbusca placeholder="🔎 Procurar por nome ou bipar o código..." autocomplete="off" />
          <button type="button" class="es2-b es2-def" data-mcamera aria-label="Ler código de barras com a câmera">📷</button>
        </div>
        <select data-mprod class="es2-mov-sel" size="5"></select>
        <div data-mvarw hidden><label class="es2-mov-l">Tamanho / cor</label><select data-mvar class="es2-mov-sel"></select></div>
        <label class="es2-mov-l">${contar ? 'Quantas unidades você contou?' : 'Quantas unidades?'}</label>
        <div class="es2-mov-qtd">
          <button type="button" class="es2-b" data-mmenos aria-label="Menos">−</button>
          <input type="number" inputmode="numeric" min="${contar ? 0 : 1}" max="100000" step="1" value="${contar ? 0 : 1}" data-mqtd />
          <button type="button" class="es2-b" data-mmais aria-label="Mais">+</button>
        </div>
        <label class="es2-mov-l">${entrada ? 'Motivo' : 'O que aconteceu?'}</label>
        <div class="es2-mov-mot">${motivos.map(([m, t], i) => `<label><input type="radio" name="es2-mot" value="${m}" ${i === 0 ? 'checked' : ''}/> ${t}</label>`).join('')}</div>
      </div>
      <div class="es2-mov-rodape">
        <p class="es2-mov-efeito" data-mefeito></p>
        <button type="button" class="btn-primary es2-mov-ok" data-mok>${entrada ? '➕ Dar entrada' : contar ? '✏️ Salvar a contagem' : '➖ Dar baixa'}</button>
      </div>
    </div>`;
    document.body.appendChild(caixa);
    const fechar = () => caixa.remove();
    caixa.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = fechar; });
    caixa.onclick = (e) => { if (e.target === caixa) fechar(); };
    const selP = caixa.querySelector('[data-mprod]'), selV = caixa.querySelector('[data-mvar]'), wV = caixa.querySelector('[data-mvarw]');
    const campoQ = caixa.querySelector('[data-mqtd]'), efeito = caixa.querySelector('[data-mefeito]'), ok = caixa.querySelector('[data-mok]');
    const busca = caixa.querySelector('[data-mbusca]');
    const prod = () => controlados().find(x => x.id === selP.value);
    const atualDe = (p) => (!p ? 0 : usaGrade(p) ? Number(p.estoqueGrade[selV.value]) || 0 : estoqueAtual(p, AppState.lojaDados));
    const qtd = () => Math.round(Number(campoQ.value));
    function listar() {
      const termo = busca.value.trim();
      const antes = selP.value;
      const vis = controlados().filter(p => achaProdutoEstoque(p, termo));
      selP.innerHTML = vis.map(p => `<option value="${esc(p.id)}">${esc(p.nome)} (${qtdTexto(totalDe(p))})</option>`).join('');
      if (vis.some(p => p.id === antes)) selP.value = antes; else if (vis.length) selP.value = vis[0].id;
      variacoes();
    }
    function variacoes() {
      const p = prod();
      if (p && usaGrade(p)) {
        const antes = selV.value;
        selV.innerHTML = Object.entries(p.estoqueGrade).map(([k, q]) => `<option value="${esc(k)}">${esc(nomeVar(k))} (${Number(q) <= 0 ? 'esgotado' : q + ' un.'})</option>`).join('');
        if (antes in p.estoqueGrade) selV.value = antes;
        wV.hidden = false;
      } else { selV.innerHTML = ''; wV.hidden = true; }
      if (contar && p) campoQ.value = String(atualDe(p));
      conta();
    }
    function conta() {
      const p = prod(), q = qtd(), at = atualDe(p);
      let msg = '', pode = Boolean(p);
      if (!p) msg = controlados().length ? 'Nenhum produto com controle tem esse nome ou código. Limpe a busca para ver todos.' : 'Nenhum produto controla o estoque ainda. Feche esta tela e ative o controle na lista de "Sem controle".';
      else if (contar) {
        const d = diferencaContagem(at, q);
        if (!d) { pode = false; msg = 'Digite a quantidade contada (0 ou mais).'; }
        else msg = `${esc(d.texto)}${d.diferenca ? ` O estoque passa a ser <b>${d.contado} un.</b>` : ''}`;
      } else if (!Number.isFinite(q) || q < 1 || q > 1000) { pode = false; msg = 'Digite de 1 a 1000 unidades.'; }
      else if (!entrada && q > at) { pode = false; msg = `⛔ Só tem ${at} un. Não dá para dar baixa em ${q}.`; }
      else msg = `Tem ${at} un. → vai ficar <b>${entrada ? at + q : at - q} un.</b>`;
      if (pode && p) {
        const depois = contar ? q : entrada ? at + q : at - q;
        const lim = limProduto(p);
        if (cruzouEstoqueSeguranca(at, depois, lim)) msg += `<br>🛟 Ao salvar, entra no <b>estoque de segurança</b> (até ${lim} un.) e o dono recebe aviso no mural antes de esgotar.`;
        else if (entrouEstoqueSeguranca(depois, lim) && entrouEstoqueSeguranca(at, lim)) msg += `<br>🛟 Já está no estoque de segurança (até ${lim} un.); o aviso não repete.`;
      }
      efeito.innerHTML = msg;
      ok.disabled = !pode;
    }
    busca.oninput = listar;
    caixa.querySelector('[data-mcamera]').onclick = () => lerCodigo((codigo) => { busca.value = codigo; listar(); });
    selP.onchange = variacoes; selV.onchange = () => { if (contar && prod()) campoQ.value = String(atualDe(prod())); conta(); };
    campoQ.oninput = conta;
    caixa.querySelector('[data-mmenos]').onclick = () => { campoQ.value = String(Math.max(contar ? 0 : 1, (qtd() || 0) - 1)); conta(); };
    caixa.querySelector('[data-mmais]').onclick = () => { campoQ.value = String(Math.min(100000, (qtd() || 0) + 1)); conta(); };
    ok.onclick = async () => {
      const p = prod(), q = qtd();
      if (!p || ok.disabled) return;
      const motivo = caixa.querySelector('input[name="es2-mot"]:checked')?.value || motivos[0][0];
      const rotulo = ok.textContent;
      ok.disabled = true; ok.textContent = 'Salvando...';
      try {
        const corpo = contar
          ? { acao: 'definir', produtoId: p.id, valor: q, motivo, ...(usaGrade(p) ? { variacao: selV.value } : {}) }
          : { produtoId: p.id, delta: entrada ? q : -q, motivo, ...(usaGrade(p) ? { variacao: selV.value } : {}) };
        const d = await apiEstoque(corpo);
        showToast(contar ? `✏️ ${p.nome}: estoque contado em ${d.estoque} un.`
          : `${entrada ? '➕' : '➖'} ${q} un. de ${p.nome}${d.estoque != null ? ` · agora: ${d.estoque} un.` : ''}`);
        fechar();
      } catch (err) { popupPainel(err.message); ok.disabled = false; ok.textContent = rotulo; }
      await carregar();
    };
    listar();
    if (pre && pre.produtoId && controlados().some(x => x.id === pre.produtoId)) {
      selP.value = pre.produtoId; variacoes();
      if (pre.variacao && prod() && usaGrade(prod()) && pre.variacao in prod().estoqueGrade) {
        selV.value = pre.variacao;
        if (contar) campoQ.value = String(atualDe(prod()));
        conta();
      }
      setTimeout(() => { campoQ.focus(); campoQ.select(); }, 50);
    } else setTimeout(() => busca.focus(), 50);
  }
  function lerCodigo(aoLer) {
    try { abrirLeitorCamera({ titulo: '📷 Ler código de barras', aoLer: (codigo) => { aoLer(codigo); return true; } }); }
    catch (_) { popupPainel('Não consegui abrir a câmera agora. Digite o nome do produto ou o código na busca.'); }
  }

  // 📜 Movimentações por período e produto
  const btHist = overlay.querySelector('[data-historico]'), boxHist = overlay.querySelector('[data-hist]');
  const histLista = overlay.querySelector('[data-hist-lista]'), histProd = overlay.querySelector('[data-hist-prod]');
  let histDias = 1;
  async function carregarHistorico() {
    histLista.innerHTML = '<p class="gc-dica">Carregando...</p>';
    try {
      const filtroInsumo = histProd.value.startsWith('insumo:') ? histProd.value.slice(7) : '';
      const resposta = await apiEstoque({ acao: 'ajustes', dias: histDias, produtoId: filtroInsumo ? undefined : (histProd.value || undefined) });
      const ajustes = filtroInsumo ? resposta.ajustes.filter(a => a.insumoId === filtroInsumo) : resposta.ajustes;
      const parcial = resposta.parcial;
      const rotuloAcao = (a) => a.acao === 'definir' ? `contou ${a.valor} un.`
        : a.acao === 'ativar' ? `ativou com ${a.valor} un.`
        : a.acao === 'receita' ? '🧾 ficha técnica'
        : a.insumoId ? (a.acao === 'insumo-definir' ? `contou ${formatarQtdInsumo(a.valor, a.unidade || 'un')}`
          : a.delta == null ? 'cadastro' : `${a.delta > 0 ? '➕' : '➖'} ${formatarQtdInsumo(Math.abs(a.delta), a.unidade || 'un')}`)
        : `${a.delta > 0 ? '➕' : '➖'} ${Math.abs(a.delta)} un.`;
      histLista.innerHTML = (ajustes.length ? ajustes.map(a => {
        const quando = a.em ? new Date(a.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
        return `<div class="mb-bag-linha"><span>${esc(quando)} · ${esc(a.nome)}${a.variacao ? ` (${esc(nomeVar(a.variacao))})` : ''} · ${esc(NOME_MOTIVO[a.motivo] || a.motivo || '')}${a.pedidoId ? ` · pedido ${esc(String(a.pedidoId).slice(0, 12))}` : ''}${a.porNome ? ` · ${esc(String(a.porNome).split(/\s+/)[0])}` : ''}${a.antes != null && a.depois != null ? ` <small>(${a.antes} → ${a.depois})</small>` : ''}</span><b>${rotuloAcao(a)}</b></div>`;
      }).join('') : `<p class="gc-dica">Nenhuma movimentação ${histDias === 1 ? 'hoje' : `nos últimos ${histDias} dias`}${histProd.value ? ' deste produto' : ''}.</p>`)
        + (parcial ? '<p class="gc-dica">Mostrando as movimentações mais recentes do período.</p>' : '');
    } catch (err) { histLista.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; }
  }
  btHist.onclick = () => {
    boxHist.hidden = !boxHist.hidden;
    if (!boxHist.hidden) carregarHistorico();
  };
  overlay.querySelectorAll('[data-dias]').forEach(b => b.onclick = () => {
    histDias = Number(b.dataset.dias);
    overlay.querySelectorAll('[data-dias]').forEach(x => x.classList.toggle('ativo', x === b));
    carregarHistorico();
  });
  histProd.onchange = carregarHistorico;

  overlay.querySelectorAll('[data-filtro]').forEach(b => { b.onclick = () => { filtro = filtro === b.dataset.filtro ? '' : b.dataset.filtro; desenhar(); }; });
  overlay.querySelectorAll('[data-mov]').forEach(b => { b.onclick = () => {
    if (!controlados().length) { popupPainel('Nenhum produto controla o estoque ainda. Na lista "Sem controle" abaixo, toque em ✅ Ativar controle e digite a quantidade que tem hoje.'); return; }
    abrirMovimento(b.dataset.mov);
  }; });
  campoBusca.oninput = desenhar;
  overlay.querySelector('[data-camera]').onclick = () => lerCodigo((codigo) => { campoBusca.value = codigo; desenhar(); });
  overlay.querySelector('[data-limite-campo]').onchange = (e) => {
    limite = Math.min(999, Math.max(0, Math.round(Number(e.target.value) || 0)));
    e.target.value = limite;
    guardarLocal(`gc-estoque-baixo-${AppState.lojaId}`, String(limite));
    showToast(`🛟 Estoque de segurança padrão: avisar com até ${limite} un. nos produtos sem limite próprio.`);
    desenhar();
  };
  async function carregar() {
    try {
      const [snap, dadosInsumos] = await Promise.all([
        getDoc(doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo')),
        apiEstoque({ acao: 'insumos' }).catch(() => ({ insumos: [] }))
      ]);
      todos = (snap.exists() && snap.data().produtos) || [];
      insumos = dadosInsumos.insumos || [];
    } catch (err) { lista.innerHTML = '<p class="gc-dica">Não foi possível carregar. Confira a internet e abra o Estoque de novo.</p>'; return; }
    overlay.querySelector('[data-resumo]').hidden = false;
    overlay.querySelector('[data-limite]').hidden = false;
    overlay.querySelector('[data-busca-linha]').hidden = false;
    overlay.querySelector('[data-atalhos]').hidden = false;
    btHist.hidden = false;
    const prodAntes = histProd.value;
    histProd.innerHTML = '<option value="">Todos os produtos e insumos</option>' + todos.map(p => `<option value="${esc(p.id)}">${esc(p.nome)}</option>`).join('') + insumos.map(i => `<option value="insumo:${esc(i.id)}">🧺 ${esc(i.nome)}</option>`).join('');
    if (todos.some(p => p.id === prodAntes) || insumos.some(i => 'insumo:' + i.id === prodAntes)) histProd.value = prodAntes;
    if (!todos.length) { lista.innerHTML = '<p class="gc-dica">A loja ainda não tem produtos. Cadastre em Produtos e preços e volte aqui para ativar o controle.</p>'; return; }
    desenhar();
  }
  carregar();
}


// ===================== Menu único de configurações do dono =====================
// Tudo o que é ajuste da loja fica aqui, separado por assunto, para o painel ter poucos botões.
const menuConfig = () => [
  { titulo: '📘 Ajuda', itens: [
    { icone: '📘', busca: 'ajuda guia manual tutorial como usar duvida aprender passo a passo explicacao', nome: 'Como usar o sistema', dica: 'Guia com pesquisa por palavra: pix, caixa, motoboy...', abrir: () => import('./ajuda.js').then(m => m.abrirAjuda()).catch(() => showToast('Não foi possível abrir o guia agora.')) }
  ] },
  { titulo: '🔔 Avisos', itens: [
    { icone: '🔔', busca: 'aviso avisos notificacao notificacoes celular push pedido novo encomenda tocar alerta', nome: 'Avisos no celular', dica: 'Pedido novo e encomendas no celular, mesmo com o painel fechado', abrir: () => import('./avisos-celular.js').then(m => m.abrirAvisosCelular()).catch(() => showToast('Não foi possível abrir agora.')) }
  ] },
  { titulo: '🍕 Cardápio', itens: [
    { icone: '🍕', busca: 'cardapio produto preco foto oferta promocao estoque item adicional sabor tamanho', nome: 'Produtos e preços', dica: 'Adicionar, editar, fotos, ofertas e estoque', abrir: () => abrirGestaoCardapio() },
    { icone: '📥', busca: 'planilha modelo excel copiar ramo', nome: 'Importar cardápio', dica: 'Modelo pronto do seu ramo ou planilha', abrir: () => abrirImportarCardapio() }
  ] },
  { titulo: '🏪 Página da loja', itens: [
    { icone: '🎨', busca: 'logo capa cor cores tema descricao whatsapp nome foto banner', nome: 'Aparência', dica: 'Logo, capa, cores, descrição e WhatsApp da loja', abrir: () => abrirConfigAparencia() },
    { icone: '⭐', busca: 'estrela estrelas avaliacao avaliacoes nota classificacao selo loja nova', nome: 'Estrelas no cardápio', dica: 'Mostrar a nota que os clientes deram à loja', abrir: () => abrirAvaliacoes() },
    { icone: '🕒', busca: 'horario abrir fechar aberto fechado dia feriado funcionamento', nome: 'Horários', dica: 'Dias e horas de funcionamento', abrir: () => abrirConfigHorarios() },
    { icone: '🛵', busca: 'taxa entrega frete bairro km distancia raio area endereco motoboy retirada pedido minimo', nome: 'Entrega e frete', dica: 'Endereço da loja, taxas e áreas', abrir: () => abrirConfigEntrega() },
    { icone: '🍽', busca: 'salao mesa mesas garcom garcons 10% dez por cento servico gorjeta comanda cozinha', nome: cadeadoRecurso('mesas', 'Salão e mesas (garçom)'), dica: 'Mesas, 10% do garçom, PIN dos garçons e prioridade na cozinha', abrir: () => exigirRecurso('mesas', 'O salão com mesas') && import('./config-salao.js').then(m => m.abrirConfigSalao()) },
    { icone: '🔳', busca: 'qr qrcode cartaz imprimir mesa link', nome: 'QR Code para mesa', dica: 'Cartaz para imprimir: o cliente pede pelo celular', abrir: () => abrirQrLoja() },
    { icone: '💠', busca: 'pix chave qr pagamento', nome: 'Chave Pix da loja', dica: 'QR Code com o valor no caixa, balcão e motoboy', abrir: () => abrirConfigPixLoja() },
    { icone: '💳', busca: 'pix mercado pago automatico online pagamento cartao', nome: 'Pix automático', dica: 'Receber pelo Mercado Pago', abrir: () => abrirConfigPix() },
    { icone: '🎁', busca: 'fidelidade cartao desconto premio cliente fiel selo', nome: 'Cartão fidelidade', dica: 'A cada X pedidos o cliente ganha desconto', abrir: () => abrirConfigFidelidade() },
    { icone: '🏷️', busca: 'cupom cupons codigo desconto promocao instagram primeira compra', nome: 'Cupons de desconto', dica: 'Código que o cliente digita no pedido', abrir: () => import('./config-marketing.js').then(m => m.abrirConfigCupons()).catch(() => showToast('Não foi possível abrir agora.')) },
    { icone: '💸', busca: 'cashback saldo volta dinheiro de volta credito cliente', nome: 'Cashback', dica: 'Parte do pedido volta como saldo para a próxima compra', abrir: () => import('./config-marketing.js').then(m => m.abrirConfigCashback()).catch(() => showToast('Não foi possível abrir agora.')) },
    { icone: '📅', busca: 'agendar agendado agendamento horario marcar encomenda depois amanha', nome: 'Pedido agendado', dica: 'Cliente escolhe dia e hora, mesmo com a loja fechada', abrir: () => import('./config-marketing.js').then(m => m.abrirConfigAgendamento()).catch(() => showToast('Não foi possível abrir agora.')) },
    { icone: '📈', busca: 'pixel meta facebook instagram google analytics ga4 anuncio anuncios rastreio campanha', nome: 'Pixel e Analytics', dica: 'Pixel do Meta e Google Analytics no link da loja', abrir: () => import('./config-marketing.js').then(m => m.abrirConfigRastreio()).catch(() => showToast('Não foi possível abrir agora.')) },
    { icone: '🗺️', busca: 'guia lojas regiao aparecer divulgar vitrine', nome: 'Guia de Lojas', dica: 'Aparecer na página com as lojas da região (sem comissão)', abrir: () => import('./config-guia.js').then(m => m.abrirConfigGuia()) }
  ] },
  { titulo: '💰 Caixa', itens: [
    { icone: '💰', busca: 'caixa taxa maquininha cartao debito credito troco fundo meta', nome: 'Caixa e taxas', dica: 'Taxa % de pagamento, fundo de troco padrão, meta de entrega', abrir: () => import('./config-caixa.js').then(m => m.abrirConfigCaixa()) },
    { icone: '⚙', busca: 'caixa caixas pdv terminal gaveta pin tirar item', nome: limitesLoja(AppState.lojaDados).caixas > 1 ? `Configurar caixas (até ${limitesLoja(AppState.lojaDados).caixas})` : 'Configurar o caixa', dica: 'Nome, gaveta de dinheiro e PIN para tirar item', abrir: () => abrirPainelPdv('terminais') },
    { icone: '🆘', busca: 'suporte ajuda remoto assistencia acesso ver problema atendimento socorro', nome: 'Suporte remoto', dica: 'Código para o suporte ver o seu painel (sem mudar nada)', abrir: () => import('./suporte.js').then(m => m.abrirSuporteRemoto()).catch(() => showToast('Não foi possível abrir agora.')) },
    { icone: '🔐', busca: 'pin senha cancelar cancelamento reabrir estorno estornar supervisor autorizar', nome: 'PIN do dono', dica: 'Funcionário só cancela, reabre ou corrige com seu PIN', abrir: () => abrirConfigPin() },
    { icone: '🧾', busca: 'nota fiscal nfce nfc-e cpf cnpj cupom sefaz paulista', nome: cadeadoPro('Nota fiscal (CPF e NFC-e)'), dica: 'CPF/CNPJ na nota e emissão da Nota Fiscal Paulista', abrir: () => exigirPro('A nota fiscal') && import('./config-fiscal.js').then(m => m.abrirConfigFiscal()) }
  ] },
  { titulo: '👥 Equipe', itens: [
    { icone: '👥', busca: 'equipe funcionario funcionarios balcao gerente cozinha garcom motoboy entregador login acesso usuario', nome: 'Equipe e entregadores', dica: 'Quem trabalha na loja e o que cada um pode abrir', abrir: () => abrirEquipe() },
    { icone: '🛵', busca: 'repasse motoboy entregador diaria pagamento chuva meta acerto', nome: cadeadoPro('Repasse dos motoboys'), dica: 'Diária, valor por entrega, chuva e meta', abrir: () => exigirPro('O repasse dos motoboys') && abrirConfigRepasse() }
  ] },
  { titulo: '🔒 Segurança', itens: [
    { icone: '📦', busca: 'backup copia baixar seguranca dados exportar arquivo', nome: 'Baixar backup da loja', dica: 'Arquivo com cardápio, pedidos, clientes e acertos', abrir: () => baixarBackupLoja() }
  ] }
];

async function abrirPainelPdv(aba, opcoes = {}) {
  try { (await import('./pdv-admin.js')).abrirPainelCaixas(aba, opcoes); }
  catch (err) { console.error(err); showToast('Não foi possível abrir agora. Confira a internet.'); }
}

// 🆘 O suporte remoto entra como dono, mas não mexe em dinheiro, pessoas nem dados de clientes
const BLOQUEADOS_SUPORTE = ['Chave Pix da loja', 'Pix automático', 'PIN do dono', 'Equipe e entregadores', 'Baixar backup da loja', 'Suporte remoto'];
const bloqueadoSuporte = (it) => BLOQUEADOS_SUPORTE.some(n => String(it.nome || '').startsWith(n));
function abrirMenuConfig() {
  const MENU_CONFIG = menuConfig();
  // Aviso único (por aparelho) da mudança de lugar dos relatórios
  let avisoMigracao = false;
  try { avisoMigracao = !localStorage.getItem('dp_aviso_indicadores_v1'); localStorage.setItem('dp_aviso_indicadores_v1', '1'); } catch (_) {}
  const slug = AppState.lojaDados.slug || AppState.slug || '';
  const linkLoja = `${window.location.origin}/${slug}`;
  const logoLoja = /^https:\/\//i.test(String(AppState.lojaDados.logoUrl || '').trim()) ? String(AppState.lojaDados.logoUrl).trim() : '';
  const CORES_GRUPO = ['azul', 'laranja', 'rosa', 'verde', 'roxo', 'cinza'];
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia';
  overlay.innerHTML = `
    <div class="card gc-form cfg-janela cfg2-menu">
      ${cabecalhoCfg('⚙️', 'Configurações', 'Tudo da sua loja num lugar só')}
      <div class="cfg-rolagem cfg2-rolagem">
        <div class="cfg2-loja">
          <span class="cfg2-logo" aria-hidden="true">${logoLoja ? `<img src="${esc(logoLoja)}" alt="" />` : '🏪'}</span>
          <div class="cfg2-loja-tx">
            <strong>${esc(AppState.lojaDados.nome || 'Sua loja')}</strong>
            <a href="${esc(linkLoja)}" target="_blank" rel="noopener">🔗 ${esc(linkLoja.replace(/^https?:\/\//, ''))}</a>
          </div>
          <div class="cfg2-loja-bt">
            <button type="button" data-copiar>📋 Copiar link</button>
            <a href="${esc(linkLoja)}" target="_blank" rel="noopener">👀 Ver a loja</a>
          </div>
        </div>
        <input type="search" class="cfg-busca" data-busca placeholder="🔎 O que você quer ajustar? (ex.: horário, senha, taxa)" aria-label="Pesquisar nas configurações" autocomplete="off" />
        <p class="gc-dica cfg-nada" data-nada hidden>Nada encontrado. Tente outra palavra (ex.: frete, logo, PIN).</p>
        ${avisoMigracao ? `<div class="cfg-migracao" data-migracao><span>📈 <strong>Novidade:</strong> os relatórios e indicadores agora ficam no botão <strong>📊 Relatórios</strong>. O caixa (histórico, auditoria e acertos) fica na aba <strong>Caixa</strong>.</span><button class="btn-primary" type="button" data-ir-indicadores style="width:auto;">Abrir Relatórios</button></div>` : ''}
        <div class="cfg2-grupos">
        ${MENU_CONFIG.map((g, gi) => `
          <section class="cfg2-grupo cfg2-cor-${CORES_GRUPO[gi % CORES_GRUPO.length]}" data-grupo="${gi}">
            <h4 class="cfg2-gt">${textoLoja(g.titulo, AppState.lojaDados)}</h4>
            <div class="cfg2-lista">
              ${g.itens.map((it, ii) => { const nome = textoLoja(it.nome, AppState.lojaDados); const pro = nome.endsWith(' 🔒'); return `<button type="button" class="cfg-item cfg2-item" data-g="${gi}" data-i="${ii}"><span class="cfg2-q" aria-hidden="true">${textoLoja(it.icone, AppState.lojaDados)}</span><span class="cfg2-t"><strong>${esc(pro ? nome.slice(0, -3) : nome)}${pro ? ' <em class="cfg2-pro" title="Do plano Pro">PRO</em>' : ''}${AppState.suporteSessao && bloqueadoSuporte(it) ? ' 🔒' : ''}</strong><small>${esc(textoLoja(it.dica, AppState.lojaDados))}</small></span><span class="cfg2-chev" aria-hidden="true">›</span></button>`; }).join('')}
            </div>
          </section>`).join('')}
        </div>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const fechar = () => overlay.remove();
  overlay.querySelector('[data-fechar]').onclick = fechar;
  overlay.onclick = (e) => { if (e.target === overlay) fechar(); };
  overlay.querySelector('[data-copiar]').onclick = async () => {
    try { await navigator.clipboard.writeText(linkLoja); showToast('Link copiado!'); } catch (_) { showToast(linkLoja, 6000); }
  };
  overlay.querySelectorAll('.cfg-item').forEach(b => {
    b.onclick = () => {
      const it = MENU_CONFIG[b.dataset.g].itens[b.dataset.i];
      if (AppState.suporteSessao && bloqueadoSuporte(it)) { showToast('🔒 O suporte não pode mexer nisto. Só o dono da loja.', 5000); return; }
      fechar(); it.abrir();
    };
  });
  // 🔎 Pesquisar: filtra pelo nome, pela explicação e por palavras do dia a dia (sem ligar para acento)
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const textoItem = (it) => semAcento(`${textoLoja(it.nome, AppState.lojaDados)} ${textoLoja(it.dica, AppState.lojaDados)} ${it.busca || ''}`);
  const campoBusca = overlay.querySelector('[data-busca]');
  campoBusca.oninput = () => {
    const palavras = semAcento(campoBusca.value).split(/\s+/).filter(Boolean);
    let achou = 0;
    MENU_CONFIG.forEach((g, gi) => {
      let doGrupo = 0;
      g.itens.forEach((it, ii) => {
        const ok = !palavras.length || palavras.every(p => textoItem(it).includes(p));
        overlay.querySelector(`.cfg-item[data-g="${gi}"][data-i="${ii}"]`).hidden = !ok;
        if (ok) doGrupo++;
      });
      overlay.querySelectorAll(`[data-grupo="${gi}"]`).forEach(el => { el.hidden = !doGrupo; });
      achou += doGrupo;
    });
    overlay.querySelector('[data-nada]').hidden = achou > 0;
    const mig = overlay.querySelector('[data-migracao]');
    if (mig) mig.hidden = palavras.length > 0;
  };
  campoBusca.onkeydown = (e) => {
    if (e.key === 'Enter') { const primeiro = overlay.querySelector('.cfg-item:not([hidden])'); if (primeiro) primeiro.click(); }
    if (e.key === 'Escape' && campoBusca.value) { e.stopPropagation(); campoBusca.value = ''; campoBusca.oninput(); }
  };
  if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) setTimeout(() => campoBusca.focus(), 50);
  const irInd = overlay.querySelector('[data-ir-indicadores]');
  if (irInd) irInd.onclick = () => { fechar(); const b = document.getElementById('btn-relatorios'); if (b) b.click(); };
}


// ===================== Modos de operação, entrega própria e retirada =====================
const clientesChegaramAvisados = new Set();
function tocarAvisoChegada() {
  try {
    const ctx = somLiberado() ? audioCtx : new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.25].forEach((t, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 660 + i * 330; o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(0.3, ctx.currentTime + t); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.18); });
  } catch (_) {}
}

function urlRota(p) {
  return p.destinoCoords
    ? `https://www.google.com/maps/dir/?api=1&travelmode=two-wheeler&destination=${p.destinoCoords.lat},${p.destinoCoords.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.enderecoTexto || '')}`;
}

function linkProntoWhats(p) {
  const numero = String(p.clienteWhatsapp || '').replace(/\D/g, '');
  if (numero.length < 10) return null;
  const primeiro = String(p.clienteNome || '').trim().split(/\s+/)[0] || '';
  const texto = `Olá${primeiro ? `, ${primeiro}` : ''}! Seu pedido #${p.numeroPedido || ''} da ${AppState.lojaDados.nome} está PRONTO para retirada 🛍️ É só falar o número ${p.numeroPedido || ''} no balcão.`;
  return `https://wa.me/${numero.startsWith('55') ? numero : '55' + numero}?text=${encodeURIComponent(texto)}`;
}

// Texto pronto para mandar no WhatsApp de um motoboy avulso (cooperativa, app de entregas, conhecido)
async function copiarResumoAvulso(p) {
  const ep = p.enderecoPartes || {};
  const cobrar = p.pagamentoStatus === 'aprovado' ? (p.plataforma && p.plataforma.nome ? `JÁ PAGO NO ${String(p.plataforma.nome).toUpperCase()}${p.plataforma.pedido ? ` (pedido ${p.plataforma.pedido})` : ''} (não cobrar)` : 'JÁ PAGO (não cobrar)')
    : p.formaPagamento === 'dinheiro' ? `Cobrar ${formatarCentavos(p.totalCentavos)} em DINHEIRO${p.trocoParaCentavos > p.totalCentavos ? ` (troco para ${formatarCentavos(p.trocoParaCentavos)}: levar ${formatarCentavos(p.trocoParaCentavos - p.totalCentavos)})` : ''}`
    : p.formaPagamento === 'pix' ? `Pix: confirmar com a loja (${formatarCentavos(p.totalCentavos)})`
    : `Cobrar ${formatarCentavos(p.totalCentavos)} na MAQUININHA`;
  const linhas = [
    `🛵 Entrega ${AppState.lojaDados.nome} · Pedido #${p.numeroPedido || ''}`,
    ep.bairro ? `📍 ${ep.bairro.toUpperCase()}` : null,
    `🏠 ${ep.rua ? `${ep.rua}${ep.numero ? ', ' + ep.numero : ''}` : (p.enderecoTexto || '')}`,
    ep.compl ? `Ref.: ${ep.compl}` : null,
    p.observacao ? `📝 Obs.: ${p.observacao}` : null,
    `🗺 Mapa: ${urlRota(p)}`,
    `👤 ${p.recebedorNome || p.clienteNome || ''}${p.recebedorWhats || p.clienteWhatsapp ? ` · 📞 ${p.recebedorWhats || p.clienteWhatsapp}` : ''}`,
    `💵 ${cobrar}`
  ].filter(Boolean).join('\n');
  try { await navigator.clipboard.writeText(linhas); showToast('📋 Resumo copiado! Cole no WhatsApp do entregador.'); }
  catch (_) { prompt('Copie o resumo:', linhas); }
}

// Sem entregador: vira retirada, tira a taxa do total e abre o WhatsApp do cliente com a mensagem pronta
async function converterParaRetirada(p) {
  const frete = Number(p.freteCentavos) || 0;
  const pagoPix = p.pagamentoStatus === 'aprovado';
  if (!confirm(`Converter o pedido #${p.numeroPedido || ''} para RETIRADA no balcão?\n\nA taxa de entrega (${formatarCentavos(frete)}) sai do total.${pagoPix && frete ? ' Como já foi pago no Pix, devolva a taxa ao cliente pelo Pix.' : ''}`)) return;
  if (frete && !(await pedirPinDono('tirar a taxa de entrega do pedido', { tipo: 'frete', pedidoId: p.id, valorCentavos: frete }))) return;
  try {
    await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), {
      tipoEntrega: 'retirada', freteCentavos: 0, totalCentavos: Math.max(0, (Number(p.totalCentavos) || 0) - frete),
      convertidoRetirada: true, freteDevolverCentavos: pagoPix ? frete : 0, atualizadoEm: serverTimestamp(), ...(frete ? comAutorizacao() : {})
    });
    const numero = String(p.clienteWhatsapp || '').replace(/\D/g, '');
    if (numero.length >= 10) {
      const primeiro = String(p.clienteNome || '').trim().split(/\s+/)[0] || '';
      const texto = `Olá${primeiro ? `, ${primeiro}` : ''}! Aqui é da ${AppState.lojaDados.nome}. Tivemos um imprevisto com o entregador agora 😕 Podemos deixar seu pedido #${p.numeroPedido || ''} pronto para retirada no balcão?${frete ? (pagoPix ? ` Devolvemos o valor da taxa de entrega (${formatarCentavos(frete)}) pelo Pix.` : ` A taxa de entrega (${formatarCentavos(frete)}) foi retirada do total.`) : ''}`;
      window.open(`https://wa.me/${numero.startsWith('55') ? numero : '55' + numero}?text=${encodeURIComponent(texto)}`, '_blank');
    }
    showToast('Pedido convertido para retirada.');
  } catch (err) { console.error(err); showToast('Não foi possível converter o pedido.'); }
}

// Modo de operação: 🟢 entrega + retirada · 🟡 só retirada · 🔵 entrega própria (sem app de motoboy)
const MODOS = [
  { id: 'completo', icone: '🟢', nome: 'Entrega + Retirada' },
  { id: 'retirada', icone: '🟡', nome: 'Só retirada' },
  { id: 'propria', icone: '🔵', nome: 'Entrega própria' }
];
function desenharModoOperacao() {
  const box = document.getElementById('modo-op');
  if (!box) return;
  const l = AppState.lojaDados;
  const atual = modoOperacaoAtual(l);
  const padrao = ['completo', 'retirada', 'propria'].includes(l.modoPadrao) ? l.modoPadrao : 'completo';
  box.innerHTML = `
    <div class="modo-op-botoes">${MODOS.map(m => `<button type="button" class="modo-op-btn${m.id === atual ? ' ativo' : ''}" data-modo="${m.id}">${m.icone} ${m.nome}</button>`).join('')}</div>
    ${atual !== padrao ? `<small class="modo-op-aviso">⏳ Modo temporário: volta sozinho para "${MODOS.find(m => m.id === padrao).nome}" amanhã de manhã.</small>` : ''}`;
  box.querySelectorAll('[data-modo]').forEach(b => {
    b.onclick = () => escolherModo(b.dataset.modo, padrao);
  });
}
function escolherModo(modo, padrao) {
  const nome = MODOS.find(m => m.id === modo).nome;
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.innerHTML = `
    <div class="card" style="max-width:380px; width:100%; margin:0;">
      <h3>${MODOS.find(m => m.id === modo).icone} ${nome}</h3>
      <p class="gc-dica" style="margin:6px 0 12px;">${modo === 'retirada' ? 'Novos clientes só conseguem pedir para retirar no balcão. Pedidos de entrega que já entraram continuam aqui para você despachar.' : modo === 'propria' ? 'Você mesmo (ou um entregador sem o app) faz as entregas: no pedido, toque em "Despachar" e escolha "Eu mesmo".' : 'Volta ao normal: entrega com motoboys + retirada.'}</p>
      ${modo === padrao ? '' : '<button class="btn-primary" type="button" data-quando="hoje">Só hoje (volta sozinho amanhã)</button>'}
      <button class="btn-outline-sm" type="button" data-quando="sempre" style="width:100%; margin-top:8px;">Deixar sempre assim</button>
      <button class="btn-outline-sm" type="button" data-fechar style="width:100%; margin-top:8px;">Cancelar</button>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
  overlay.querySelectorAll('[data-quando]').forEach(b => {
    b.onclick = async () => {
      // "Só hoje" vale até as 5h da manhã seguinte
      const ate = new Date(); ate.setDate(ate.getDate() + (ate.getHours() < 5 ? 0 : 1)); ate.setHours(5, 0, 0, 0);
      const dados = b.dataset.quando === 'hoje'
        ? { modoOperacao: { modo, ate: Timestamp.fromDate(ate) } }
        : { modoPadrao: modo, modoOperacao: null };
      try {
        await updateDoc(doc(db, 'lojas', AppState.lojaId), dados);
        Object.assign(AppState.lojaDados, dados);
        overlay.remove();
        desenharModoOperacao();
        showToast(`Modo: ${nome}${b.dataset.quando === 'hoje' ? ' (só hoje)' : ''}`);
      } catch (err) { console.error(err); showToast('Não foi possível mudar o modo.'); }
    };
  });
}

// 🟢 Online / 🟠 sem internet (os pedidos já recebidos continuam na tela e sincronizam ao voltar)
function ligarIndicadorRede() {
  const el = document.getElementById('status-rede');
  if (!el) return;
  const desenhar = () => {
    if (navigator.onLine) chipStatus(el, 'ok', 'Online');
    else chipStatus(el, 'alerta', '🟠 Sem internet: os pedidos na tela continuam valendo e tudo sincroniza quando a conexão voltar');
  };
  window.addEventListener('online', desenhar);
  window.addEventListener('offline', desenhar);
  desenhar();
}


// Pedido já saiu com o motoboy e precisa ser cancelado: o balcão decide se o motoboy recebe a corrida
function cancelarEmRota(p) {
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  const valor = calcularRepasse(AppState.lojaDados.repasse, p, AppState.lojaDados);
  overlay.innerHTML = `
    <div class="card" style="max-width:400px; width:100%; margin:0;">
      <h3>✖ Cancelar o pedido #${esc(p.numeroPedido || '')} em rota</h3>
      <p class="gc-dica" style="margin:6px 0 12px;">O entregador já saiu. Ele recebe pela viagem?</p>
      <button class="btn-primary" type="button" data-manter="1">Cancelar e PAGAR a corrida ao motoboy${valor ? ` (${formatarCentavos(valor)})` : ''}</button>
      <button class="btn-outline-sm" type="button" data-manter="0" style="width:100%; margin-top:8px;">Cancelar SEM pagar (ele nem chegou a sair)</button>
      <button class="btn-outline-sm" type="button" data-fechar style="width:100%; margin-top:8px;">Voltar</button>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
  overlay.querySelectorAll('[data-manter]').forEach(b => {
    b.onclick = async () => {
      const manter = b.dataset.manter === '1' && Boolean(p.motoboyId);
      const turno = await turnoDoEstorno(p);
      if (!turno) return;
      if (!(await pedirPinDono('cancelar um pedido em rota', { tipo: 'cancelar', pedidoId: p.id, valorCentavos: Number(p.totalCentavos) || 0 }))) return;
      try {
        await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), {
          status: 'cancelado', canceladoEmRota: true, canceladoEm: serverTimestamp(), atualizadoEm: serverTimestamp(),
          motivoCancelamento: 'Cancelado em rota', canceladoPor: auth.currentUser ? auth.currentUser.uid : null, canceladoComPin: papel !== 'dono',
          manterRepasse: manter, ...(manter ? { repasseMotoboyCentavos: valor } : {}), ...comAutorizacao(), ...turno
        });
        avisarCliente(p.id);
        devolverEstoque(p.id); // em rota: o estoque não volta sozinho, mas o cupom e o cashback do cliente voltam
        overlay.remove();
        showToast(`${manter ? 'Cancelado. A corrida entra no extrato do motoboy.' : 'Pedido cancelado.'} Se o produto voltou inteiro para a loja, devolva ao estoque em 📦 Estoque.`, 7000);
      } catch (err) { console.error(err); showToast('Não foi possível cancelar.'); }
    };
  });
}


// ===================== PIN do dono =====================
// Funcionário do balcão: cancelar pedido aceito ou mexer no valor exige o PIN de 4 dígitos do dono.
// O dono logado não precisa digitar. O PIN é conferido no servidor (o app nunca vê o PIN guardado).
async function apiPin(corpo) {
  const u = auth.currentUser;
  const r = await fetch('/api/pin', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível conferir o PIN.');
  return d;
}

// aut = { tipo, pedidoId, valorCentavos }: o servidor guarda uma autorização presa a AQUELE pedido e o id fica em
// ultimaAutorizacao (as regras do Firebase pedem esse id para cancelar, tirar a taxa e confirmar Pix na mão)
let ultimaAutorizacao = null;
// v295-B: lançamento da gaveta grava pelo servidor com a autorização do PIN presa ao valor
async function pedirPinMovimento(acao, aut = null) {
  const ok = await pedirPinDono(acao, aut);
  return ok ? { ok: true, autorizacaoId: ultimaAutorizacao } : false;
}
function pedirPinDono(acao, aut = null) {
  ultimaAutorizacao = null;
  if (papel === 'dono') return Promise.resolve(true);
  return new Promise((resolver) => {
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay';
    overlay.innerHTML = `
      <form class="card" style="max-width:340px; width:100%; margin:0; text-align:center;" novalidate>
        <h3>🔐 PIN do dono</h3>
        <p class="gc-dica" style="margin:6px 0 10px;">Para ${esc(acao)}, peça ao dono digitar o PIN.</p>
        <input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" placeholder="••••" />
        <p class="gc-dica" id="pin-erro" style="color:var(--danger); min-height:18px;"></p>
        <button class="btn-primary" type="submit">Confirmar</button>
        <button class="btn-outline-sm" type="button" data-fechar style="width:100%; margin-top:8px;">Cancelar</button>
      </form>`;
    document.body.appendChild(overlay);
    const f = overlay.querySelector('form');
    const fim = (ok) => { overlay.remove(); resolver(ok); };
    f.pin.focus();
    overlay.querySelector('[data-fechar]').onclick = () => fim(false);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const btn = f.querySelector('button[type="submit"]');
      btn.disabled = true;
      try { const d = await apiPin({ acao: 'verificar', pin: f.pin.value.trim(), motivo: acao, ...(aut && typeof aut === 'object' ? aut : {}) }); ultimaAutorizacao = d.autorizacaoId || null; fim(true); }
      catch (err) { overlay.querySelector('#pin-erro').textContent = err.message; f.pin.value = ''; f.pin.focus(); btn.disabled = false; }
    };
  });
}

// PIN em 4 quadradinhos: cada um aceita 1 número e pula para o próximo; apagar volta; colar 4 números preenche tudo.
// O valor junto fica num campo escondido com o nome dado (o resto do código lê f.pin.value como antes).
const PINS_FACEIS = ['0000', '1111', '1234', '4321', '2222', '9999'];
const caixasPin = (nome) => `<div class="cfg-pin" data-pin-de="${nome}">${[0, 1, 2, 3, 4, 5].map(n =>
  `<input type="password" inputmode="numeric" autocomplete="off" data-sem-olho aria-label="${nome === 'pin' ? 'Novo PIN' : 'Repita o PIN'}, número ${n + 1}" />`).join('')}<input type="hidden" name="${nome}" /></div>`;
function ligarCaixasPin(form, mudou) {
  const grupos = [...form.querySelectorAll('.cfg-pin')];
  const todas = grupos.flatMap(g => [...g.querySelectorAll('input:not([type=hidden])')]);
  const juntar = () => { grupos.forEach(g => { g.querySelector('input[type=hidden]').value = [...g.querySelectorAll('input:not([type=hidden])')].map(i => i.value).join(''); }); mudou(); };
  todas.forEach((inp, n) => {
    inp.addEventListener('input', () => {
      const dig = inp.value.replace(/\D/g, '');
      if (dig.length > 1) { // colou vários números
        dig.split('').forEach((d, x) => { if (todas[n + x]) todas[n + x].value = d; });
        (todas[Math.min(n + dig.length, todas.length - 1)]).focus();
      } else {
        inp.value = dig;
        if (dig && todas[n + 1]) todas[n + 1].focus();
      }
      juntar();
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !inp.value && todas[n - 1]) { todas[n - 1].value = ''; todas[n - 1].focus(); juntar(); e.preventDefault(); }
    });
    inp.addEventListener('focus', () => inp.select());
  });
}

// Dono: criar ou trocar o PIN
async function abrirConfigPin() {
  let temPin = false;
  try { temPin = (await apiPin({ acao: 'status' })).temPin; } catch (_) {}
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia dp-forma';
  overlay.innerHTML = `
    <form class="card gc-form cfg-janela" style="max-width:420px;" novalidate>
      ${cabecalhoCfg('🔐', 'PIN do dono', temPin ? '✅ Sua loja já tem PIN. Digite um novo para trocar.' : 'Crie um PIN de 4 a 6 números.')}
      <div class="cfg-rolagem">
        <p class="cfg-dica-box">O funcionário do balcão vai precisar dele para <strong>cancelar um pedido já aceito</strong> ou <strong>tirar a taxa de entrega</strong>. Você, logado como dono, não precisa digitar.</p>
        <span class="cfg-rot" style="text-align:center">Novo PIN</span>
        ${caixasPin('pin')}
        <span class="cfg-rot" style="text-align:center">Repita o PIN</span>
        ${caixasPin('pin2')}
        <p class="cfg-pin-ok" data-pin-ok></p>
        <p class="cfg-ajuda" style="text-align:center">Use de 4 a 6 números (para usar 4, deixe as duas últimas casas vazias). Com 6 fica bem mais difícil de adivinhar. Não use datas fáceis como 1234 ou o ano de nascimento.</p>
      </div>
      ${barraCfg('💾 Salvar PIN')}
    </form>`;
  document.body.appendChild(overlay);
  const f = overlay.querySelector('form');
  const cfg = ligarCfg(overlay);
  ligarCaixasPin(f, () => {
    const p1 = f.pin.value, p2 = f.pin2.value, ok = f.querySelector('[data-pin-ok]');
    ok.className = 'cfg-pin-ok';
    if (p1.length >= 4 && PINS_FACEIS.includes(p1)) { ok.textContent = '⚠️ Esse PIN é fácil demais.'; ok.classList.add('ruim'); }
    else if (p1.length >= 4 && p2.length >= p1.length) { const igual = p1 === p2; ok.textContent = igual ? '✅ Os dois PINs são iguais.' : '❌ Os dois PINs estão diferentes.'; ok.classList.add(igual ? 'bom' : 'ruim'); }
    else ok.textContent = '';
    cfg.atualizar();
  });
  f.querySelector('.cfg-pin input').focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const pin = f.pin.value.trim();
    if (!/^\d{4,6}$/.test(pin)) return showToast('O PIN precisa ter de 4 a 6 números.');
    if (pin !== f.pin2.value.trim()) return showToast('Os dois PINs estão diferentes.');
    if (PINS_FACEIS.includes(pin)) return showToast('Esse PIN é fácil demais. Escolha outro.');
    try { await apiPin({ acao: 'definir', pin }); showToast('🔐 PIN salvo!'); cfg.fechar(true); }
    catch (err) { showToast(err.message, 5000); }
  };
}

// Pedido de um caixa já fechado (selado): o fechamento antigo não muda e o valor sai do caixa aberto agora.
// Devolve {} (caixa do pedido ainda aberto), { estornoNoTurnoId } ou null (não dá: sem caixa aberto / sem internet).
async function turnoDoEstorno(p) {
  if (!p.turnoId) return {};
  try {
    const t = await getDoc(doc(db, 'lojas', AppState.lojaId, 'turnos', p.turnoId));
    if (!(t.exists() && t.data().status === 'fechado')) return {};
  } catch (_) { showToast('Sem internet: o cancelamento precisa conferir o caixa do pedido.'); return null; }
  if (!estadoCaixa || !estadoCaixa.caixaAberto || !estadoCaixa.turnoId) { showToast('Este pedido é de um caixa já fechado: abra o caixa para cancelar (o valor sai do caixa aberto agora).', 7000); return null; }
  // o dinheiro já tinha entrado no caixa fechado: volta para o cliente pelo caixa aberto agora (conta como estorno)
  return { estornoNoTurnoId: estadoCaixa.turnoId, estornado: true };
}
const comAutorizacao = () => (papel !== 'dono' && ultimaAutorizacao ? { autorizacaoId: ultimaAutorizacao } : {});

// Cancelar pedido já aceito (em preparo): dono direto; funcionário com PIN. Guarda o motivo e quem cancelou.
async function cancelarAceito(p) {
  const motivo = prompt(`Cancelar o pedido #${p.numeroPedido || ''}? Escreva o motivo:`);
  if (motivo === null) return;
  if (motivo.trim().length < 3) { showToast('Escreva o motivo do cancelamento.'); return; }
  const turno = await turnoDoEstorno(p);
  if (!turno) return;
  if (!(await pedirPinDono('cancelar um pedido aceito', { tipo: 'cancelar', pedidoId: p.id, valorCentavos: Number(p.totalCentavos) || 0 }))) return;
  try {
    await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', p.id), {
      status: 'cancelado', canceladoEm: serverTimestamp(), atualizadoEm: serverTimestamp(),
      motivoCancelamento: motivo.trim().slice(0, 200), canceladoPor: auth.currentUser ? auth.currentUser.uid : null, canceladoComPin: papel !== 'dono',
      ...comAutorizacao(), ...turno
    });
    avisarCliente(p.id);
    devolverEstoque(p.id);
    showToast(`Pedido #${p.numeroPedido || ''} cancelado.`);
  } catch (err) { console.error(err); showToast('Não foi possível cancelar.'); }
}


// Painel e cozinha são só da equipe: sem login (ou com uma conta de fora), mostra a porta de entrada
function telaSoEquipe(root, motivo, cozinha) {
  const area = cozinha ? 'Modo separador' : motivo === 'recurso-mesas' ? 'Mesas' : 'Painel da loja';
  const msg = motivo === 'recurso-kds' || motivo === 'recurso-mesas'
    ? `${motivo === 'recurso-kds' ? 'O Modo separador' : 'As mesas e o app do garçom'} não ${motivo === 'recurso-kds' ? 'está liberado' : 'estão liberados'} para a <strong>${esc(AppState.lojaDados.nome)}</strong>. Fale com o suporte para liberar.`
    : motivo === 'login'
    ? `Esta é a área da equipe da <strong>${esc(AppState.lojaDados.nome)}</strong>. Entre com o e-mail e a senha que o dono cadastrou para você.`
    : motivo === 'desativado'
      ? `Seu acesso à <strong>${esc(AppState.lojaDados.nome)}</strong> está desativado no momento. Fale com o dono da loja para reativar.`
    : motivo === 'plano'
      ? `A <strong>${esc(AppState.lojaDados.nome)}</strong> chegou ao limite de funcionários do plano, e esta conta ficou fora. Peça ao dono para mudar para o plano Pro ou remover outra pessoa da equipe.`
    : motivo === 'erro'
      ? 'Não foi possível conferir o seu acesso agora (internet?). Tente de novo em instantes.'
      : `A conta <strong>${esc((auth.currentUser && auth.currentUser.email) || '')}</strong> não faz parte da equipe da <strong>${esc(AppState.lojaDados.nome)}</strong>. Peça ao dono para te cadastrar em ⚙ Configurações → Equipe, ou entre com outra conta.`;
  root.innerHTML = `
    <div class="card so-equipe">
      <img class="logo-rh-completo" src="/marca/logo-rh.webp" alt="RH Delivery" width="78" height="120" />
      <h2>🔒 ${esc(area)}</h2>
      <p>${msg}</p>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
        ${motivo === 'login' ? '<button class="btn-primary" type="button" data-entrar style="width:auto;">Entrar</button>'
          : motivo === 'recurso-kds' || motivo === 'recurso-mesas' ? `<a class="btn-primary" style="width:auto; text-decoration:none;" href="/${encodeURIComponent(AppState.slug)}/painel">Voltar ao painel</a>`
          : motivo === 'erro' || motivo === 'plano' ? '<button class="btn-primary" type="button" data-recarregar style="width:auto;">Tentar de novo</button>'
          : '<button class="btn-primary" type="button" data-sair style="width:auto;">Entrar com outra conta</button>'}
        <a class="btn-outline-sm" style="text-decoration:none;" href="/${encodeURIComponent(AppState.slug)}">Ver o cardápio</a>
      </div>
    </div>`;
  root.querySelector('[data-entrar]')?.addEventListener('click', () => document.getElementById('btn-auth-action')?.click());
  root.querySelector('[data-recarregar]')?.addEventListener('click', () => location.reload());
  root.querySelector('[data-sair]')?.addEventListener('click', () => import('./conta-cliente.js').then(m => m.sairDeTudo(auth)).catch(() => auth.signOut()).finally(() => location.reload()));
}


// ===================== 🆘 Cliente pediu ajuda (veio errado, faltou item, atrasou...) =====================
// Alerta vermelho no topo do painel, com som, até alguém marcar como resolvido.
let ajudasVistas = null;
function escutarPedidosDeAjuda() {
  if (!document.getElementById('bc-ajudas')) (document.getElementById('pt-atalhos') || document.querySelector('.painel-topo'))?.insertAdjacentHTML('afterend', '<div id="bc-ajudas"></div>');
  onSnapshot(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('ajudaAberta', '==', true)), (snap) => {
    const lista = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const novos = ajudasVistas ? lista.filter(p => !ajudasVistas.has(p.id)) : [];
    ajudasVistas = new Set(lista.map(p => p.id));
    if (novos.length) { try { tocarAvisoChegada(); } catch (_) {} try { navigator.vibrate && navigator.vibrate([120, 80, 120]); } catch (_) {} showToast(`🆘 Cliente do pedido #${novos[0].numeroPedido || ''} pediu ajuda!`, 6000); }
    const box = document.getElementById('bc-ajudas');
    if (!box) return;
    box.innerHTML = lista.map(p => {
      const aj = p.ajudaCliente || {};
      const hora = aj.em && aj.em.toDate ? aj.em.toDate().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
      const zap = String(p.clienteWhatsapp || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
      const msg = `Olá, ${String(p.clienteNome || '').split(/\s+/)[0]}! Aqui é da ${AppState.lojaDados.nome}. Vimos seu aviso sobre o pedido #${p.numeroPedido || ''} (${aj.motivoTexto || ''}). Vamos resolver:`;
      return `<div class="card bc-ajuda">
        <div class="bc-ajuda-topo"><strong>🆘 Pedido #${esc(p.numeroPedido || '')} · ${esc(String(p.clienteNome || '').split(/\s+/)[0])}</strong><small>${esc(hora)}</small></div>
        <p><strong>${esc(aj.motivoTexto || 'Pediu ajuda')}</strong>${aj.texto ? `: “${esc(aj.texto)}”` : ''}</p>
        <div class="bc-ajuda-botoes">
          ${zap.length >= 10 ? `<a class="btn-primary btn-whats" href="https://wa.me/55${esc(zap)}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">💬 Chamar cliente</a>` : ''}
          <button type="button" class="btn-outline-sm" data-resolver="${esc(p.id)}">✅ Resolvido</button>
        </div>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-resolver]').forEach(b => {
      b.onclick = async () => {
        b.disabled = true;
        try { await updateDoc(doc(db, 'lojas', AppState.lojaId, 'pedidos', b.dataset.resolver), { ajudaAberta: false, ajudaResolvidaEm: serverTimestamp() }); showToast('✅ Marcado como resolvido. O cliente vê na tela dele.'); }
        catch (err) { console.error(err); b.disabled = false; showToast('Não foi possível marcar agora.'); }
      };
    });
  }, (err) => console.error('ajudas', err));
}

// ===================== 💰 Dia de pagar a equipe (só o dono) =====================
// Faixa amarela no topo do painel: quem vence hoje ou está atrasado, com o valor e a forma combinada.
// Some sozinha quando o pagamento é feito. Também oferece ligar o aviso no celular (Web Push).
async function avisoPagarEquipe() {
  const box = document.getElementById('dp-pagar-equipe');
  if (!box) return;
  let pessoas = [];
  try {
    const { apiEquipe } = await import('./pagamento-combinado.js');
    pessoas = (await apiEquipe({ acao: 'equipeLista' })).pessoas || [];
  } catch (err) { console.error('aviso pagar equipe', err); return; }
  const { proximoVencimento, diasParaVencer, FORMAS } = await import('./pagamento-combinado.js');
  const devidas = pessoas.filter(p => (p.aPagarCentavos - (p.valeCentavos || 0)) > 0 && p.freq && (p.ultimoPagamentoEm || p.cicloDesdeEm) && proximoVencimento(p))
    .map(p => ({ p, dias: diasParaVencer(p) })).filter(x => x.dias !== null && x.dias <= 0).sort((a, b) => a.dias - b.dias);
  const semCombinado = pessoas.filter(p => p.tipo === 'motoboy' && !p.freq && !p.ehDono && !p.desativado).length;
  const pushOk = await avisoCelularLigado();
  if (!devidas.length && !semCombinado) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  const total = devidas.reduce((a, x) => a + Math.max(0, x.p.aPagarCentavos - (x.p.valeCentavos || 0)), 0);
  box.classList.remove('hidden');
  box.classList.toggle('so-dica', !devidas.length);
  box.innerHTML = `
    ${devidas.length ? `<div class="dp-pe-tit">💰 ${devidas.some(x => x.dias < 0) ? 'Pagamento da equipe atrasado' : 'Hoje é dia de pagar a equipe'} · <strong>${formatarCentavos(total)}</strong></div>
    <ul class="dp-pe-lista">${devidas.slice(0, 6).map(({ p, dias }) => `<li><span>${p.tipo === 'motoboy' ? '🛵' : '🧑‍🍳'} ${esc(p.nome)}${p.formaPagamento ? ` <small>${FORMAS[p.formaPagamento]}</small>` : ''}${dias < 0 ? ` <b class="dp-pe-atraso">atrasado há ${-dias} dia${dias === -1 ? '' : 's'}</b>` : ''}</span><strong>${formatarCentavos(Math.max(0, p.aPagarCentavos - (p.valeCentavos || 0)))}</strong></li>`).join('')}</ul>
    <button type="button" class="btn-primary dp-pe-pagar" data-pe-pagar>Pagar agora</button>` : ''}
    ${semCombinado ? `<p class="dp-pe-dica">🛵 ${semCombinado} motoboy${semCombinado > 1 ? 's' : ''} sem pagamento combinado. <button type="button" class="tm-link" data-pe-equipe>Combinar agora</button></p>` : ''}
    ${pushOk === false ? '<p class="dp-pe-dica">🔔 Quer receber este aviso no celular, mesmo com o app fechado? <button type="button" class="tm-link" data-pe-push>Ligar aviso no celular</button></p>' : ''}`;
  const bp = box.querySelector('[data-pe-pagar]');
  if (bp) bp.onclick = () => abrirEquipeAPagar(null, devidas[0].p.tipo === 'motoboy' ? 'motoboy' : 'garcom');
  const be = box.querySelector('[data-pe-equipe]');
  if (be) be.onclick = async () => (await import('./equipe.js')).abrirEquipe();
  const bpush = box.querySelector('[data-pe-push]');
  if (bpush) bpush.onclick = () => ligarAvisoCelular(bpush);
}
// true = ligado neste aparelho; false = dá para ligar; null = este aparelho não suporta (não oferece)
async function avisoCelularLigado() {
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) return null;
  if (Notification.permission === 'denied') return null;
  try { if (localStorage.getItem(`dp_aviso_pagar_${AppState.lojaId}`) === '1' && Notification.permission === 'granted') return true; } catch (_) {}
  return false;
}
async function ligarAvisoCelular(botao) {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !(window.matchMedia('(display-mode: standalone)').matches || navigator.standalone);
  if (ios) { showToast('No iPhone: toque em Compartilhar → "Adicionar à Tela de Início", abra o painel pelo ícone e ligue o aviso de lá.', 8000); return; }
  botao.disabled = true; botao.textContent = 'Ligando…';
  try {
    const { configPublica } = await import('./push-cliente.js');
    const cfg = await configPublica();
    if (!cfg.push) throw new Error('Avisos indisponíveis agora.');
    if (await Notification.requestPermission() !== 'granted') throw new Error('Você não permitiu as notificações.');
    const reg = await navigator.serviceWorker.ready;
    const b64 = cfg.push.replace(/-/g, '+').replace(/_/g, '/');
    const chave = Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), c => c.charCodeAt(0));
    const ins = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave });
    const { apiEquipe } = await import('./pagamento-combinado.js');
    await apiEquipe({ acao: 'avisoDonoInscrever', inscricao: ins.toJSON() });
    try { localStorage.setItem(`dp_aviso_pagar_${AppState.lojaId}`, '1'); } catch (_) {}
    showToast('🔔 Pronto! No dia de pagar, você recebe um aviso às 9h neste aparelho.', 6000);
    avisoPagarEquipe();
  } catch (err) {
    showToast(err.message || 'Não foi possível ligar o aviso.', 6000);
    botao.disabled = false; botao.textContent = 'Ligar aviso no celular';
  }
}


// v316: busca de função ("onde muda o preço") e favoritos fixáveis no topo.
// Favorito fica guardado neste aparelho, por loja.
function ligarBuscaFuncao({ ehDono, veIndicadores, abrirCentral, abrirMenuRelatorios, abrirCaixaPdv }) {
  const campo = document.getElementById('pt-busca-funcao');
  const caixaRes = document.getElementById('pt-busca-resultados');
  const caixaFav = document.getElementById('pt-favoritos');
  if (!campo || !caixaRes || !caixaFav) return;
  const chaveFav = `dp_favoritos_${AppState.lojaId}`;
  const lerFav = () => { try { return JSON.parse(localStorage.getItem(chaveFav) || '[]'); } catch (_) { return []; } };
  const acoes = {
    produtos: () => ehDono ? abrirGestaoCardapio() : showToast('Só o dono muda produtos e preços.'),
    caixa: () => veIndicadores ? abrirCentral() : document.getElementById('btn-caixa')?.click(),
    fluxo: () => document.getElementById('btn-fluxo')?.click(),
    relatorios: () => abrirMenuRelatorios(),
    acertos: () => document.getElementById('btn-acertos')?.click(),
    contas: () => document.getElementById('btn-contas')?.click(),
    pausa: () => document.getElementById('btn-pausa')?.click(),
    estoque: () => document.getElementById('btn-estoque')?.click(),
    equipe: () => document.getElementById('btn-equipe')?.click(),
    config: () => ehDono ? abrirMenuConfig() : showToast('Só o dono abre as configurações.'),
    frota: () => document.getElementById('btn-frota')?.click(),
    troco: () => document.getElementById('btn-troco-motoboy')?.click(),
    excecoes: () => ehDono ? abrirMenuRelatorios('excecoes') : showToast('Só o dono e o gerente veem as exceções.'),
    auditoria: () => ehDono ? abrirMenuRelatorios('auditoria') : showToast('Só o dono vê a auditoria.')
  };
  const disponivel = (f) => acoes[f.id] && (!['produtos', 'equipe', 'config', 'excecoes', 'auditoria'].includes(f.id) || ehDono);
  const desenharFav = () => {
    const favs = lerFav().map(id => FUNCOES_PAINEL.find(f => f.id === id)).filter(f => f && disponivel(f));
    caixaFav.innerHTML = favs.map(f => `<button type="button" class="pt-fav" data-fav="${f.id}" title="${esc(f.dica)}">${f.icone} ${esc(f.nome)}</button>`).join('');
    caixaFav.querySelectorAll('[data-fav]').forEach(b => { b.onclick = () => acoes[b.dataset.fav](); });
  };
  const desenharRes = () => {
    const termo = campo.value.trim();
    // v318: buscando, o resto some (favoritos e grades) — só o resultado,
    // sem a mesma função duplicada na tela
    const topo = campo.closest('.painel-topo');
    if (topo) topo.classList.toggle('buscando-funcao', Boolean(termo));
    if (!termo) { caixaRes.hidden = true; caixaRes.innerHTML = ''; return; }
    const achadas = buscarFuncoesPainel(termo).filter(disponivel).slice(0, 6);
    const favs = new Set(lerFav());
    caixaRes.hidden = false;
    caixaRes.innerHTML = achadas.length ? achadas.map(f => `
      <div class="pt-busca-item">
        <button type="button" class="pt-busca-ir" data-ir="${f.id}"><span>${f.icone} <strong>${esc(f.nome)}</strong><small>${esc(f.dica)}</small></span><span aria-hidden="true">›</span></button>
        <button type="button" class="pt-busca-estrela" data-estrela="${f.id}" aria-label="${favs.has(f.id) ? 'Tirar dos favoritos' : 'Fixar nos favoritos'}" title="Fixar no topo">${favs.has(f.id) ? '⭐' : '☆'}</button>
      </div>`).join('')
      : '<p class="gc-dica">Nada encontrado. Tente "preço", "caixa", "horário" ou "motoboy".</p>';
    caixaRes.querySelectorAll('[data-ir]').forEach(b => { b.onclick = () => { caixaRes.hidden = true; campo.value = ''; const t = campo.closest('.painel-topo'); if (t) t.classList.remove('buscando-funcao'); acoes[b.dataset.ir](); }; });
    caixaRes.querySelectorAll('[data-estrela]').forEach(b => {
      b.onclick = () => {
        const atual = new Set(lerFav());
        if (atual.has(b.dataset.estrela)) atual.delete(b.dataset.estrela); else atual.add(b.dataset.estrela);
        try { localStorage.setItem(chaveFav, JSON.stringify([...atual].slice(0, 6))); } catch (_) {}
        desenharFav(); desenharRes();
      };
    });
  };
  campo.oninput = desenharRes;
  campo.onkeydown = (e) => { if (e.key === 'Enter') caixaRes.querySelector('[data-ir]')?.click(); };
  desenharFav();
}


// v317: popup só com a explicação do que fazer (botão nunca mudo)
function popupPainel(mensagem) {
  if (document.getElementById('dp-popup-painel')) return;
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.id = 'dp-popup-painel';
  ov.innerHTML = `<div class="card" role="alertdialog" aria-modal="true" style="max-width:380px; width:100%; margin:0;">
      <p style="margin:0 0 14px;">${esc(mensagem)}</p>
      <button class="btn-primary" type="button" data-fechar>Entendi</button>
    </div>`;
  document.body.appendChild(ov);
  const fechar = () => ov.remove();
  ov.querySelector('[data-fechar]').onclick = fechar;
  ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
}

// v317: liga os botões principais assim que o painel é desenhado, antes de qualquer
// parte auxiliar. As ligações completas mais abaixo substituem estas quando carregam.
function ligarBotoesPrincipaisPainel({ ehDono }) {
  const ligar = (id, fn) => { const b = document.getElementById(id); if (b && !b.onclick) b.onclick = () => { try { fn(); } catch (err) { console.error(id, err); popupPainel('Esta parte não carregou agora. Confira a internet, feche e abra o painel de novo.'); } }; };
  if (ehDono) ligar('btn-produtos', () => abrirGestaoCardapio());
  ligar('btn-estoque', () => abrirEstoqueRapido());
  if (ehDono) ligar('btn-config', () => abrirMenuConfig());
  if (ehDono) ligar('btn-equipe', () => abrirEquipe());
}

// v317: "Verificando loja/caixa..." nunca é eterno. Em 12s sem resposta, o selo
// explica o que aconteceu e vira botão de tentar de novo (recarregar o painel).
function vigiarVerificacaoPainel() {
  const vigiar = (id, nome) => {
    setTimeout(() => {
      const el = document.getElementById(id);
      if (!el || !/Verificando/.test(el.textContent || '')) return;
      chipStatus(el, 'alerta', `⚠️ Não consegui verificar ${nome} · toque para tentar de novo`);
      el.style.cursor = 'pointer';
      el.title = 'Toque para recarregar o painel e tentar de novo';
      el.onclick = () => location.reload();
    }, 12000);
  };
  vigiar('status-loja', 'a loja');
  vigiar('status-caixa', 'o caixa');
}
