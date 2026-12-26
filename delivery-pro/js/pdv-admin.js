// Painel do dono para os caixas (PDV): Caixa ao vivo, configuração dos caixas, auditoria e planilhas do mês.
// A auditoria é gravada só pelo servidor (/api/pdv) e não pode ser apagada pelo app.
import { db, auth, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg, chaveCfg } from './ui.js';
import { exigirPro, lojaTemPro } from './assinatura.js';
import { partesDoPagamento, dinheiroAReceber, reabrirFechamento, fecharCaixa, confirmarNaTela } from './turno.js';
import { collection, query, where, onSnapshot, getDocs, getDoc, doc, Timestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const reais = (c) => formatarCentavos(c);
const NOME_ACAO = {
  LOGIN: 'Entrou', SUPORTE: 'Suporte remoto', ABERTURA_TURNO: 'Abriu o caixa', ABERTURA_DIVERGENTE: '⚠️ Abriu o caixa com diferença', VENDA: 'Venda', SANGRIA: 'Sangria', SUPRIMENTO: 'Suprimento', DESPESA: 'Despesa',
  CANCELAMENTO_ITEM: 'Tirou item / cancelou venda', DESCONTO: 'Desconto', CADASTRO_RELAMPAGO: 'Cadastro relâmpago', ENTRADA_ESTOQUE: 'Entrada de estoque',
  DEVOLUCAO_TROCA: 'Devolução / troca', SAIDA_TELA_CHEIA: 'Saiu da tela cheia', FECHAMENTO_TURNO: 'Fechou o caixa', ESTORNO: 'Estorno',
  CONSUMO_INTERNO: 'Consumo interno', TRANSFERENCIA_MOTOBOY: 'Dinheiro de motoboy p/ próximo turno', BLOQUEIO_INATIVIDADE: 'Tela bloqueada',
  TROCA_OPERADOR: 'Troca de operador', DIVERGENCIA_ESTOQUE: '⚠️ Divergência de estoque', AJUSTE_PAGAMENTO: 'Mudou forma de pagamento', PIN: 'PIN do supervisor',
  TRANSFERENCIA_TERMINAL: 'Dinheiro entre caixas', QUITACAO_MOTOBOY: 'Pagou motoboy', DIVERGENCIA_REPASSE: '⚠️ Motoboy reclamou de corrida', AJUSTE_REPASSE: 'Corrigiu corrida do motoboy', TRANSFERENCIA_PENDENCIAS: 'Passou pendências para outro caixa', TROCO_MOTOBOY: '💵 Troco enviado ao motoboy', REABERTURA_TURNO: '↺ Reabriu um fechamento (v2)', PAGAMENTO_EQUIPE: '💰 Pagou a equipe',
  PRECO_ABAIXO: '📉 Vendeu abaixo do cardápio', DEVOLUCAO_PIX: '↩ Devolveu Pix ao cliente', FECHAMENTO_DIA: '🌙 Fechou o dia', SAIDA_CAIXA_LIBERADA: '🔓 Gerente liberou a saída do caixa', CREDENCIAL_EQUIPE: '🔐 Dono trocou senha ou zerou PIN da equipe',
  DEVOLUCAO_CLIENTE: '↩ Devolveu ao cliente', DEVOLUCAO_CARTAO: '↩ Devolveu no cartão', VENDA_DIVERGENTE: '⚠️ Venda com valor divergente',
  VALE_SEM_BAIXA: '⚠️ Vale-troca que não baixou', CONTAGEM_REFEITA: '⚠️ Contagem refeita', MOTOBOY_REABRIU_TURNO: 'Entregador reabriu o turno',
  ENTREGA_MOTOBOY_NAO_CONFERE: '⚠️ Entrega que não confere', HISTORICO_PAGAMENTOS: 'Abriu o histórico de pagamentos',
  EQUIPE_DESATIVADA: '⏸ Desativou pessoa da equipe', EQUIPE_REATIVADA: '▶ Reativou pessoa da equipe', EQUIPE_ALTERADA: '👥 Desativou/reativou pessoa da equipe', BAIXA_FROTA: 'Baixa de entrega da frota', PRESENCA_MOTOBOY: 'Presença do entregador', QR_MESAS_TROCADOS: 'Trocou os QR das mesas',
  ESTORNO_MESA: 'Estornou item da mesa', TRANSFERIR_MESA: 'Transferiu mesa', EXCECAO_CONFERIDA: '✔ Conferiu uma exceção'
};
// v324: código que ainda não tem nome vira texto legível, nunca código cru na tela
const humanizar = (v) => String(v ?? '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, c => c.toUpperCase());
const nomeAcao = (acao) => NOME_ACAO[acao] || humanizar(String(acao || '').toLowerCase());
const NOME_PAPEL = { dono: 'Dono', gerente: 'Gerente', balcao: 'Atendimento', caixa: 'Caixa', motoboy: 'Entregador', entregador: 'Entregador', garcom: 'Atendimento de mesas', cozinha: 'Preparo/separação', separador: 'Preparo/separação', suporte: 'Suporte' };
const nomePapel = (papel) => NOME_PAPEL[papel] || humanizar(papel);
const VALOR_LEGIVEL = { proximo_turno: 'próximo turno', lancamento_em_aberto: 'lançamento em aberto', 'lancamento em aberto': 'lançamento em aberto', repasse_motoboy: 'acerto do entregador', dinheiro: 'dinheiro', pix: 'Pix', cartao: 'cartão', debito: 'débito', credito: 'crédito', vale: 'vale-troca', consumo: 'consumo interno' };
const valorLegivel = (v) => VALOR_LEGIVEL[String(v)] || (typeof v === 'string' && /^[a-z_]+$/.test(v) ? humanizar(v).toLowerCase() : v);
const ALERTA = new Set(['ABERTURA_DIVERGENTE', 'DIVERGENCIA_ESTOQUE', 'SAIDA_TELA_CHEIA', 'CANCELAMENTO_ITEM', 'ESTORNO', 'DEVOLUCAO_TROCA', 'CONSUMO_INTERNO', 'DESCONTO', 'AJUSTE_PAGAMENTO', 'DIVERGENCIA_REPASSE', 'TRANSFERENCIA_TERMINAL', 'AJUSTE_REPASSE', 'TRANSFERENCIA_PENDENCIAS', 'REABERTURA_TURNO', 'PRECO_ABAIXO', 'CONTAGEM_REFEITA', 'VENDA_DIVERGENTE', 'VALE_SEM_BAIXA', 'ENTREGA_MOTOBOY_NAO_CONFERE', 'HISTORICO_PAGAMENTOS', 'ESTORNO_MESA']);

async function apiPdv(corpo) {
  const u = auth.currentUser;
  const r = await fetch('/api/pdv', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível carregar agora.');
  return d;
}

export function abrirPainelCaixas(abaInicial = 'aovivo', opcoes = {}) {
  // Gerente (balcão): Caixa ao vivo (com o botão de fechar caixa) e histórico/consolidado. Auditoria, planilhas e configuração ficam com o dono.
  const soGeral = Boolean(opcoes.gerente);
  if (soGeral && abaInicial !== 'aovivo') abaInicial = 'geral';
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia';
  overlay.innerHTML = `
    <div class="card gc-form pa-janela cfg-janela">
      ${cabecalhoCfg('🖥', 'Caixas (PDV)', 'Caixa ao vivo, histórico, auditoria, planilhas e os aparelhos de caixa.')}
      <div class="rl-periodos pa-abas">
        ${soGeral ? '<button type="button" class="rl-chip" data-aba="aovivo">📺 Caixa ao vivo</button><button type="button" class="rl-chip" data-aba="geral">📊 Histórico e consolidado</button>' : `
        <button type="button" class="rl-chip" data-aba="aovivo">📺 Caixa ao vivo</button>
        <button type="button" class="rl-chip" data-aba="geral">📊 Histórico e consolidado</button>
        <button type="button" class="rl-chip" data-aba="auditoria">📜 Auditoria${lojaTemPro() ? '' : ' 🔒'}</button>
        <button type="button" class="rl-chip" data-aba="csv">📥 Planilhas do mês</button>
        <button type="button" class="rl-chip" data-aba="terminais">⚙ Caixas</button>`}
      </div>
      <div class="pa-rolagem" data-conteudo></div>
    </div>`;
  document.body.appendChild(overlay);
  const box = overlay.querySelector('[data-conteudo]');
  let parar = [];
  const limpar = () => { parar.forEach(f => { try { f(); } catch (_) {} }); parar = []; };
  const fechar = () => { limpar(); overlay.remove(); };
  overlay.querySelector('[data-fechar]').onclick = fechar;
  const abrirAba = (aba) => {
    if (aba === 'auditoria' && !exigirPro('A auditoria')) return;
    limpar();
    overlay.querySelectorAll('[data-aba]').forEach(b => b.classList.toggle('ativo', b.dataset.aba === aba));
    if (aba === 'aovivo') parar = caixaAoVivo(box, { dono: !soGeral, pedirPinGerencial: opcoes.pedirPinGerencial || null, meuNome: opcoes.meuNome || null });
    else if (aba === 'auditoria') auditoria(box);
    else if (aba === 'csv') planilhas(box);
    else if (aba === 'geral') fechamentoGeral(box);
    else terminais(box);
  };
  overlay.querySelectorAll('[data-aba]').forEach(b => b.onclick = () => abrirAba(b.dataset.aba));
  abrirAba(abaInicial);
}

// ===================== Caixa ao vivo: cada turno aberto, atualizando sozinho =====================
function caixaAoVivo(box, { dono = true, pedirPinGerencial = null, meuNome: nomeQuemFecha = null } = {}) {
  const turnos = new Map();     // id → dados do turno
  const pedidos = new Map();    // turnoId → pedidos
  const ouvintes = new Map();   // turnoId → parar
  let alertas = dono ? null : [];
  const fechando = new Set();
  // 🔒 Fechar o caixa de outra pessoa a qualquer hora (pedido do dono, 20/12/2026): o fechamento normal, com contagem cega,
  // PIN e supervisor. O servidor marca na Auditoria quem fechou no lugar do operador.
  box.onclick = async (e) => {
    const b = e.target.closest('[data-fechar-turno]');
    if (!b) return;
    const t = turnos.get(b.dataset.fecharTurno);
    if (!t || fechando.has(t.id)) return;
    const nomeCx = `${t.terminalId || 'Caixa'}${t.operadorNome ? ` de ${String(t.operadorNome).split(/\s+/)[0]}` : ''}`;
    if (!(await confirmarNaTela({ titulo: `🔒 Fechar agora o caixa ${nomeCx}?`, texto: 'Você conta a gaveta e confirma com o seu PIN. Se não bater, entra o supervisor. Na tela do caixa ele aparece como fechado, e o operador precisa abrir de novo para vender.', confirmar: 'Sim, fechar com conferência' }))) return;
    fechando.add(t.id); b.disabled = true; b.textContent = 'Fechando...';
    let principal = false;
    try { const est = await getDoc(doc(db, 'lojas', AppState.lojaId, 'publico', 'estado')); principal = est.exists() && est.data().turnoId === t.id; } catch (_) {}
    const meuNome = nomeQuemFecha || (auth.currentUser && auth.currentUser.displayName) || null;
    try {
      await fecharCaixa({ turnoId: t.id, terminalId: t.terminalId || null, numeroTurno: t.numeroTurno, operadorNome: t.operadorNome, fundoTrocoCentavos: t.fundoTrocoCentavos, abertoEm: t.abertoEm || null },
        { dono, secundario: !principal, operadorNome: meuNome, ...(pedirPinGerencial ? { pedirPinGerencial } : {}) });
    } catch (err) { console.error(err); showToast('Não foi possível abrir o fechamento agora. Confira a internet e toque de novo.', 7000); }
    finally { fechando.delete(t.id); render(); }
  };
  box.innerHTML = '<p class="gc-dica">Carregando...</p>';
  const render = () => {
    if (!box.isConnected) return;
    const lista = [...turnos.values()].sort((a, b) => String(a.terminalId || 'CX0').localeCompare(String(b.terminalId || 'CX0'), 'pt-BR', { numeric: true }));
    box.innerHTML = `
      <p class="gc-dica">Atualiza sozinho a cada venda. O dinheiro esperado é o fundo de troco + vendas em dinheiro − sangrias/despesas/pagamentos de motoboy + suprimentos ± dinheiro passado entre caixas.</p>
      ${lista.length ? lista.map(t => cartaoTurno(t, pedidos.get(t.id) || [], { fechavel: true, fechando: fechando.has(t.id) })).join('') : '<p class="gc-dica">Nenhum caixa aberto agora.</p>'}
      ${dono ? `<h4 class="gc-subtitulo">🚨 Alertas das últimas 24 horas</h4>
      <div data-alertas>${alertas === null ? '<p class="gc-dica">Carregando...</p>' : alertas.length ? alertas.slice(0, 30).map(linhaLog).join('') : '<p class="gc-dica">Nada fora do normal.</p>'}</div>` : ''}`;
  };
  const pararTurnos = onSnapshot(query(collection(db, 'lojas', AppState.lojaId, 'turnos'), where('status', '==', 'aberto')), (s) => {
    const vivos = new Set();
    s.docs.forEach(d => { vivos.add(d.id); turnos.set(d.id, { id: d.id, ...d.data() }); });
    for (const id of [...turnos.keys()]) if (!vivos.has(id)) { turnos.delete(id); pedidos.delete(id); const f = ouvintes.get(id); if (f) f(); ouvintes.delete(id); }
    for (const id of vivos) {
      if (ouvintes.has(id)) continue;
      ouvintes.set(id, onSnapshot(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('turnoId', '==', id)), (sp) => {
        pedidos.set(id, sp.docs.map(x => ({ id: x.id, ...x.data() })));
        render();
      }, (err) => console.error('ao vivo pedidos', err)));
    }
    render();
  }, (err) => { console.error(err); box.innerHTML = '<p class="gc-dica">Não foi possível acompanhar os caixas agora.</p>'; });
  if (dono) apiPdv({ acao: 'logs', deMs: Date.now() - 86400000 }).then(d => { alertas = (d.logs || []).filter(l => ehAlerta(l)); render(); })
    .catch(() => { alertas = []; render(); });
  return [pararTurnos, () => ouvintes.forEach(f => f())];
}

function cartaoTurno(t, lista, { fechavel = false, fechando = false } = {}) {
  const concluidos = lista.filter(p => p.status === 'concluido');
  const emAndamento = lista.filter(p => ['novo', 'preparo', 'pronto', 'entrega'].includes(p.status));
  const validos = concluidos; // faturamento/vendas: só concluído; em andamento vai em linha própria
  const porForma = {};
  let consumo = 0, descontos = 0;
  validos.forEach(p => {
    partesDoPagamento(p).forEach(x => { porForma[x.forma] = (porForma[x.forma] || 0) + x.valorCentavos; if (x.forma === 'consumo') consumo += x.valorCentavos; });
    descontos += Number(p.descontoCentavos) || 0;
  });
  const total = validos.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0) - consumo;
  const movs = Array.isArray(t.movimentos) ? t.movimentos : [];
  const soma = (tipo) => movs.filter(m => m.tipo === tipo).reduce((a, m) => a + (Number(m.valorCentavos) || 0), 0);
  // Dinheiro que ainda não está na gaveta: com o motoboy (até o acerto) ou de pedido "pagar na entrega/retirada" ainda não concluído
  const dinheiroMotoboy = [...validos, ...emAndamento].filter(p => (p.motoboyId && p.formaPagamento === 'dinheiro' && p.pagamentoStatus !== 'aprovado') || dinheiroAReceber(p)).reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0);
  const dinheiroEmAndamentoPago = emAndamento.reduce((a, p) => a + partesDoPagamento(p).filter(x => x.forma === 'dinheiro').reduce((b, x) => b + x.valorCentavos, 0), 0);
  const jaNaGaveta = lista.reduce((a, p) => a + Math.max(0, Number((p.pagamentoJaContado || {}).dinheiro) || Number(p.dinheiroJaNaGavetaCentavos) || 0), 0);
  const esperado = (Number(t.fundoTrocoCentavos) || 0) + (porForma.dinheiro || 0) + dinheiroEmAndamentoPago - jaNaGaveta - dinheiroMotoboy - soma('sangria') - soma('despesa') + soma('suprimento')
    + soma('entrada_motoboy') + soma('troco_motoboy_volta') - soma('saida_motoboy') - soma('troco_motoboy') + soma('transferencia_entrada') - soma('transferencia_saida') - soma('pagamento_equipe');
  const desde = t.abertoEm?.toDate ? t.abertoEm.toDate() : null;
  const minutos = desde ? Math.max(0, Math.round((Date.now() - desde.getTime()) / 60000)) : null;
  const ultima = validos.reduce((a, p) => Math.max(a, p.criadoEm?.toMillis ? p.criadoEm.toMillis() : 0), 0);
  const nomes = { dinheiro: '💵 Dinheiro', pix: '⚡ Pix', debito: '💳 Débito', credito: '💳 Crédito', cartao: '💳 Cartão', vale: '🎟️ Vale-troca', consumo: '🍽️ Consumo interno' };
  return `
    <div class="pa-turno">
      <div class="pa-turno-topo"><strong>${esc(t.terminalId || 'Painel')} · ${esc(t.terminalNome || 'Caixa')}</strong><span class="pa-verde">● aberto</span></div>
      <p class="gc-dica">👤 ${esc(String(t.operadorNome || '—').split(/\s+/)[0])}${t.numeroTurno ? ` · Turno #${String(t.numeroTurno).padStart(2, '0')}` : ''}${minutos !== null ? ` · há ${minutos >= 60 ? `${Math.floor(minutos / 60)}h${String(minutos % 60).padStart(2, '0')}` : `${minutos} min`}` : ''}${ultima ? ` · última venda ${new Date(ultima).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}</p>
      <div class="pa-numeros">
        <div><small>Vendas concluídas</small><strong>${validos.length}</strong></div>
        <div><small>Faturamento (concluídos)</small><strong>${reais(total)}</strong></div>
        <div><small>Na gaveta (esperado)</small><strong>${reais(esperado)}</strong></div>
      </div>
      ${emAndamento.length ? `<p class="gc-dica">🛵 Em andamento, fora do faturamento: <strong>${emAndamento.length} pedido(s) · ${reais(emAndamento.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0))}</strong> (conta quando concluir)</p>` : ''}
      <p class="gc-dica">${Object.entries(porForma).map(([f, v]) => `${esc(nomes[f] || f)} ${reais(v)}`).join(' · ') || 'Sem vendas concluídas ainda.'}</p>
      ${descontos || soma('sangria') || lista.some(p => p.estornado) ? `<p class="gc-dica">${descontos ? `Descontos ${reais(descontos)} · ` : ''}${soma('sangria') ? `Sangrias ${reais(soma('sangria'))} · ` : ''}${lista.filter(p => p.estornado).length ? `Estornos ${lista.filter(p => p.estornado).length}` : ''}</p>` : ''}
      ${t.reaberto === true ? '<p class="gc-dica">Reaberto para recontar.</p>' : ''}${fechavel ? `<div class="pa-turno-acoes"><button type="button" class="btn-outline-sm" data-fechar-turno="${esc(t.id)}"${fechando ? ' disabled' : ''}>${fechando ? 'Fechando...' : `🔒 Fechar ${esc(t.terminalId || 'caixa')}${t.numeroTurno ? ` · turno #${String(t.numeroTurno).padStart(2, '0')}` : ''}`}</button></div>` : ''}
    </div>`;
}

const ehAlerta = (l) => ALERTA.has(l.acao) || ehPinErrado(l) || (l.acao === 'FECHAMENTO_TURNO' && l.detalhes && l.detalhes.fechouPorOutro);
// v331: registro antigo de desativar/reativar gravado como PIN (sem autorizado/motivo) não é PIN errado
const acaoLog = (l) => { const d = (l && l.detalhes) || {};
  if (l && l.acao === 'PIN' && d.pessoaId && d.nome && ['equipe', 'entregadores'].includes(d.tipo) && d.autorizado === undefined && !d.motivo) return 'EQUIPE_ALTERADA';
  return (l && l.acao) || (l && l.tipo === 'pin' ? 'PIN' : ''); };
const ehPinErrado = (l) => acaoLog(l) === 'PIN' && l.detalhes && l.detalhes.autorizado === false;
// Selo consistente: dono é dono em todo registro (papel ou autorização), PIN só quando foi PIN
const seloQuem = (l) => (l.papel === 'dono' || l.autorizadoPorSupervisor === 'Dono' ? ' · ✔ Dono'
  : l.autorizadoPorSupervisor ? ` · ✔ ${esc(l.autorizadoPorSupervisor)}` : '');
const quemLog = (l) => String(l.operadorNome || '').split(/\s+/)[0] || nomePapel(l.papel) || '—';
function linhaLog(l, idx = null) {
  const quando = l.criadoEm ? new Date(l.criadoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const acao = acaoLog(l) || '?';
  const pinErrado = ehPinErrado(l);
  const tocavel = idx !== null;
  return `<div class="pa-log${ehAlerta({ ...l, acao }) ? ' alerta' : ''}${pinErrado ? ' pa-pin-errado' : ''}${tocavel ? ' pa-log-tocavel' : ''}"${tocavel ? ` role="button" tabindex="0" data-log="${idx}" title="Toque para ver o detalhe"` : ''}>
    <span><strong>${pinErrado ? '🚨 ' : ''}${esc(nomeAcao(acao))}</strong> <small>${esc(quando)} · ${esc(l.terminalId || 'sem caixa')} · ${esc(quemLog(l))}${seloQuem(l)}${tocavel ? ' · toque p/ detalhe ›' : ''}</small></span>
    <small>${esc(resumoDetalhes(acao, l.detalhes || {}))}</small>
  </div>`;
}
function resumoDetalhes(acao, d) {
  const v = (k) => (Number.isFinite(Number(d[k])) && d[k] !== null ? reais(Number(d[k])) : '');
  const partes = [];
  if (acao === 'SUPORTE') {
    const tempo = Number(d.minutos) >= 60 ? `${Number(d.minutos) / 60} hora(s)` : `${Number(d.minutos) || ''} minutos`;
    const telas = Array.isArray(d.telas) && d.telas.length ? ` · telas: ${d.telas.join(' → ')}` : '';
    return { suporte_entrou: `Suporte entrou com o código do dono (${d.modo === 'mexer' ? 'pode mexer' : 'só ver'}, ${tempo})`, suporte_saiu: `Suporte saiu${telas}`, cortou: `Dono encerrou o suporte${telas}` }[d.evento] || '';
  }
  if (d.codigoRecibo) partes.push(d.codigoRecibo);
  if (d.totalCentavos != null) partes.push(v('totalCentavos'));
  if (d.valorCentavos != null) partes.push(v('valorCentavos'));
  if (d.nome) partes.push(`${d.quantidade ? `${d.quantidade}x ` : ''}${d.nome}`);
  if (Array.isArray(d.itens)) partes.push(d.itens.join(', '));
  if (Array.isArray(d.faltas)) partes.push(d.faltas.map(f => `${f.nome || f.produtoId}: faltou ${f.faltou}`).join(', '));
  if (d.motivo) partes.push(valorLegivel(d.motivo));
  if (acao === 'FECHAMENTO_TURNO' && d.fechouPorOutro) partes.push(`fechou no lugar de ${d.operadorDoCaixa || 'outro operador'}${d.paradoMin != null ? ` (sem movimento havia ${d.paradoMin >= 60 ? `${Math.floor(d.paradoMin / 60)}h${String(d.paradoMin % 60).padStart(2, '0')}` : `${d.paradoMin} min`})` : ''}`);
  if (acao === 'FECHAMENTO_TURNO') {
    if (d.snapshotId) partes.push(`selo #${d.snapshotId}`);
    if (d.retirada != null) partes.push(`malote ${reais(d.retirada)}`);
    if (d.informado != null) partes.push(`contou ${reais(d.informado)}`);
    if (d.esperado != null) partes.push(`esperado ${reais(d.esperado)}`);
    if (d.diferenca != null) partes.push(d.diferenca === 0 ? 'bateu ✅' : `diferença ${reais(d.diferenca)}`);
    if (d.semContagem) partes.push('selado sem contagem');
    if (d.justificativa) partes.push(d.justificativa);
  }
  if (acao === 'ABERTURA_DIVERGENTE' && d.esperado != null) partes.push(`esperado ${reais(d.esperado)}, abriu com ${reais(d.informado)}${d.obs ? ` · “${d.obs}”` : ''}`);
  if (acao === 'PIN' && d.autorizado === true) partes.push('certo ✅');
  if (acao === 'PIN' && d.autorizado === false) partes.push('🚨 PIN ERRADO');
  if (d.de && d.para && acao !== 'AJUSTE_REPASSE') partes.push(`${valorLegivel(d.de)} → ${valorLegivel(d.para)}`);
  if (d.vale) partes.push(`vale ${d.vale}`);
  if (acao === 'QUITACAO_MOTOBOY') partes.push(`${d.entregas || 0} entrega(s) · ${d.pagoComo === 'pix' ? 'Pix' : 'dinheiro'}${d.periodo === 'dia' ? ' · só o dia' : ''}`);
  if (acao === 'TRANSFERENCIA_PENDENCIAS') partes.push(`${d.pedidos || 0} pedido(s)${d.valorCentavos ? ` · ${reais(d.valorCentavos)} com motoboys` : ''}`);
  if (acao === 'AJUSTE_REPASSE' && d.de != null) partes.push(`corrida ${reais(d.de)} → ${reais(d.para)}`);
  if (acao === 'PAGAMENTO_EQUIPE') partes.push(d.pagoComo === 'pix' ? 'Pix' : d.pagoComo === 'salario' ? `vale descontado do salário (sem dinheiro)${d.valeAbatido ? ` R$ ${(d.valeAbatido / 100).toFixed(2).replace('.', ',')}` : ''}` : d.pagoComo === 'vale' ? `vale abatido (sem dinheiro)${d.valeAbatido ? ` R$ ${(d.valeAbatido / 100).toFixed(2).replace('.', ',')}` : ''}` : d.pagoComo === 'banco' ? 'banco (transferência)' : `dinheiro da gaveta${d.caixaNome ? ` do ${d.caixaNome}${d.caixaOperadorNome ? ` (${d.caixaOperadorNome})` : ''}` : ''}`);
  if (d.numeroPedido) partes.push(`pedido #${d.numeroPedido}`);
  return partes.filter(Boolean).join(' · ').slice(0, 240);
}

// ===================== Fechamento geral do dia: A) cada caixa · B) pago online · C) motoboys =====================
const NOMES_FORMA = { dinheiro: 'Dinheiro', pix: 'Pix', debito: 'Débito', credito: 'Crédito', cartao: 'Cartão', cartao_entrega: 'Cartão', vale: 'Vale-troca', consumo: 'Consumo interno' };
async function apiAcertos(corpo) {
  const u = auth.currentUser;
  const r = await fetch('/api/acertos', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível carregar.');
  return d;
}
// ===================== 🌙 Fechar o dia (pedido do dono, 20/12/2026) =====================
// Confere caixas abertos, acertos dos motoboys, equipe a pagar vencida e pedidos em andamento, e grava o fechamento do dia.
// Caixa aberto sempre impede. As outras pendências só passam com o dono (logado ou PIN do dono) e o motivo.
function popupCaixaAberto(bloqueios) {
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `<div class="card gc-form" role="alertdialog" aria-label="Caixa ainda aberto">
    <h3>🔒 O dia ainda não pode fechar</h3>
    <p>O fechamento do dia só libera depois que todos os caixas fecham.</p>
    <ul class="fd-lista">${bloqueios.map(p => `<li class="fd-bloqueia">⛔ ${esc(p.texto)}</li>`).join('')}</ul>
    <p><strong>O que fazer:</strong> abra <strong>Caixas → Caixa ao vivo</strong> e toque em <strong>🔒 Fechar caixa</strong> em cada caixa aberto (conte a gaveta e confirme com seu PIN). Depois volte aqui e feche o dia.</p>
    <button type="button" class="btn-primary" data-entendi>Entendi</button>
  </div>`;
  document.body.appendChild(ov);
  const fecharPopup = () => ov.remove();
  ov.querySelector('[data-entendi]').onclick = fecharPopup;
  ov.onclick = (e) => { if (e.target === ov) fecharPopup(); };
}
export async function painelFecharDia(el, aoFechar = null, diaAlvo = null) {
  if (!el) return;
  const dono = AppState.papelLoja === 'dono';
  const hora = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const diaBr = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  el.innerHTML = '<p class="gc-dica">Conferindo o dia...</p>';
  let st;
  try { st = await apiPdv({ acao: 'statusDia', ...(diaAlvo ? { dia: diaAlvo } : {}) }); } catch (e) { el.innerHTML = `<p class="gc-dica">${esc(e.message)}</p>`; return; }
  const t = st.totais || {};
  const resumo = `<div class="pa-numeros"><div><small>Caixas fechados</small><strong>${t.caixas || 0}</strong></div><div><small>Faturamento dos caixas</small><strong>${reais(t.faturamentoCentavos || 0)}</strong></div>${t.semTurnoPedidos ? `<div><small>Vendas sem caixa (${t.semTurnoPedidos})</small><strong>${reais(t.semTurnoCentavos || 0)}</strong></div>` : ''}<div><small>Retirado das gavetas</small><strong>${reais(t.retiradoCentavos || 0)}</strong></div><div><small>Quebra/sobra</small><strong>${reais(t.diferencaCentavos || 0)}</strong></div></div>
    <p class="gc-dica">Dia da loja: das 5h às 5h. Venda concluída com o caixa fechado entra aqui como "sem caixa" e em Dinheiro/fluxo pelo dia em que concluiu.</p>
    ${st.avisoPosFechamento ? `<p class="gc-dica">⚠️ ${esc(st.avisoPosFechamento.texto)}</p>` : ''}
    ${!diaAlvo && st.ontem && !st.ontemFechado ? `<p><button type="button" class="btn-outline-sm" data-fechar-ontem>🌙 Fechar ontem (${diaBr(st.ontem)})</button></p>` : ''}
    ${diaAlvo ? '<p><button type="button" class="btn-outline-sm" data-voltar-hoje>← Voltar para hoje</button></p>' : ''}`;
  const ligarNavegacaoDia = () => {
    const bOntem = el.querySelector('[data-fechar-ontem]'); if (bOntem) bOntem.onclick = () => painelFecharDia(el, aoFechar, st.ontem);
    const bHoje = el.querySelector('[data-voltar-hoje]'); if (bHoje) bHoje.onclick = () => painelFecharDia(el, aoFechar);
  };
  if (st.fechado) {
    el.innerHTML = `<h4 class="gc-subtitulo">🌙 Dia ${diaBr(st.dia)} fechado</h4><p class="gc-dica">Fechado às ${hora(st.fechado.emMs)}${st.fechado.porNome ? ` por ${esc(st.fechado.porNome)}` : ''}${st.fechado.forcado ? ', com pendências (motivo em Auditoria)' : ''}.</p>${resumo}`;
    ligarNavegacaoDia();
    return;
  }
  const pend = Array.isArray(st.pendencias) ? st.pendencias : [];
  const bloqueia = pend.some(p => p.bloqueia);
  el.innerHTML = `
    <h4 class="gc-subtitulo">🌙 Fechar o dia ${diaBr(st.dia)}</h4>
    ${pend.length ? `<ul class="fd-lista">${pend.map(p => `<li class="${p.bloqueia ? 'fd-bloqueia' : 'fd-pend'}">${p.bloqueia ? '⛔' : '⚠️'} ${esc(p.texto)}</li>`).join('')}</ul>` : '<p class="gc-dica">✅ Caixas fechados, motoboys acertados, equipe em dia e nenhum pedido em andamento.</p>'}
    ${resumo}
    <div data-forcar hidden>
      <label>Por que fechar com pendências?<input type="text" data-motivo maxlength="200" placeholder="Ex.: motoboy acerta amanhã cedo" /></label>
      ${dono ? '' : '<label>PIN do dono<input type="password" inputmode="numeric" maxlength="6" data-pin autocomplete="off" /></label>'}
    </div>
    <p class="gc-dica" data-erro-dia></p>
    <button type="button" class="btn-primary" data-fechar-dia-btn>${bloqueia ? 'Feche os caixas abertos primeiro' : pend.length ? '🌙 Fechar o dia mesmo assim' : '🌙 Fechar o dia'}</button>`;
  ligarNavegacaoDia();
  const forcar = el.querySelector('[data-forcar]'), erro = el.querySelector('[data-erro-dia]'), btn = el.querySelector('[data-fechar-dia-btn]');
  if (pend.length && !bloqueia) forcar.hidden = false;
  btn.onclick = async () => {
    if (bloqueia) { popupCaixaAberto(pend.filter(p => p.bloqueia)); return; }
    erro.textContent = '';
    const corpo = { acao: 'fecharDia', ...(diaAlvo ? { dia: diaAlvo } : {}) };
    if (pend.length) {
      corpo.forcar = true;
      corpo.motivo = el.querySelector('[data-motivo]').value.trim();
      if (corpo.motivo.length < 5) { erro.textContent = 'Explique por que vai fechar o dia com pendências.'; return; }
      if (!dono) { corpo.pin = el.querySelector('[data-pin]').value.trim(); if (!corpo.pin) { erro.textContent = 'Fechar o dia com pendências precisa do PIN do dono.'; return; } }
    }
    btn.disabled = true;
    try {
      await apiPdv(corpo);
      showToast('🌙 Dia fechado.');
      await painelFecharDia(el, aoFechar, diaAlvo);
      if (aoFechar) aoFechar();
    } catch (e) { erro.textContent = e.message; btn.disabled = false; }
  };
}

export function fechamentoGeral(box) {
  const h = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  box.innerHTML = `
    <div style="display:flex; gap:8px; align-items:flex-end; flex-wrap:wrap;">
      <label style="flex:1; min-width:160px;">Dia<input type="date" data-dia value="${iso(h)}" max="${iso(h)}" /></label>
      <button type="button" class="btn-outline-sm" data-csv disabled>📥 Baixar (CSV)</button>
    </div>
    <div data-fechar-dia class="fd-caixa"></div>
    <div data-geral><p class="gc-dica">Carregando...</p></div>`;
  const alvo = box.querySelector('[data-geral]');
  painelFecharDia(box.querySelector('[data-fechar-dia]'), () => carregar());
  let linhasCsv = [];
  const carregar = async () => {
    const dia = box.querySelector('[data-dia]').value;
    const ini = new Date(dia + 'T05:00:00'), fim = new Date(ini.getTime() + 86400000); // dia da loja: 5h às 5h
    if (isNaN(ini)) return;
    alvo.innerHTML = '<p class="gc-dica">Carregando...</p>';
    try {
      const ehHoje = dia === iso(new Date(Date.now() - 5 * 3600000));
      const [sp, spc, st, sa, mot] = await Promise.all([
        getDocs(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('criadoEm', '>=', Timestamp.fromDate(ini)), where('criadoEm', '<', Timestamp.fromDate(fim)))),
        getDocs(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('entregueEm', '>=', Timestamp.fromDate(ini)), where('entregueEm', '<', Timestamp.fromDate(fim)))).catch(() => ({ docs: [] })),
        getDocs(query(collection(db, 'lojas', AppState.lojaId, 'turnos'), where('abertoEm', '>=', Timestamp.fromDate(new Date(ini.getTime() - 30 * 86400000))), where('abertoEm', '<', Timestamp.fromDate(fim)))),
        ehHoje ? getDocs(query(collection(db, 'lojas', AppState.lojaId, 'turnos'), where('status', '==', 'aberto'))) : Promise.resolve({ docs: [] }),
        ehHoje ? apiAcertos({ acao: 'listar' }).catch(() => null) : Promise.resolve(null)
      ]);
      const mapaPedidos = new Map();
      [...sp.docs, ...spc.docs].forEach(d => mapaPedidos.set(d.id, { id: d.id, ...d.data() }));
      const todosDia = [...mapaPedidos.values()].filter(p => !['cancelado', 'aguardando_pagamento', 'agendado', 'ocorrencia'].includes(p.status));
      // Faturamento só de pedido concluído (v293): em rota aparece separado, não soma como venda do dia
      const pedidos = todosDia.filter(p => p.status === 'concluido');
      const emAndamentoDia = todosDia.filter(p => p.status !== 'concluido');
      const turnos = new Map();
      [...st.docs, ...sa.docs].forEach(d => { const t = { id: d.id, ...d.data() };
        const ab = t.abertoEm?.toMillis ? t.abertoEm.toMillis() : 0;
        const fe = (t.resumoFechamento && t.resumoFechamento.fechadoEmMs) || 0;
        if ((ab >= ini.getTime() && ab < fim.getTime()) || (fe >= ini.getTime() && fe < fim.getTime()) || t.status === 'aberto') turnos.set(d.id, t); });
      // Bloco A: uma linha por caixa/turno (só o que foi pago no caixa: sem os pedidos pagos online)
      const presencial = pedidos.filter(p => p.pagamentoStatus !== 'aprovado');
      const doApp = (p) => p.pagamentoStatus === 'aprovado' && p.formaPagamento === 'app'; // 📱 iFood, 99Food...: o app repassa depois
      const grupos = new Map();
      presencial.forEach(p => { const k = p.turnoId || '_sem'; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(p); });
      for (const id of turnos.keys()) if (!grupos.has(id)) grupos.set(id, []);
      const linhasA = [...grupos.entries()].map(([id, lista]) => {
        const t = turnos.get(id) || {};
        const f = {};
        lista.forEach(p => partesDoPagamento(p).forEach(x => { const k = x.forma === 'cartao_entrega' ? 'cartao' : x.forma; f[k] = (f[k] || 0) + x.valorCentavos; }));
        const movs = Array.isArray(t.movimentos) ? t.movimentos : [];
        const soma = (...tipos) => movs.filter(m => tipos.includes(m.tipo)).reduce((a, m) => a + (Number(m.valorCentavos) || 0), 0);
        const r = t.resumo || null;
        return {
          caixa: id === '_sem' ? 'Sem turno' : (t.terminalId || 'Painel'), operador: String(t.operadorNome || '').split(/\s+/)[0] || '—',
          turno: t.numeroTurno ? `#${String(t.numeroTurno).padStart(2, '0')}` : '', status: t.status || '',
          dinheiro: f.dinheiro || 0, pix: f.pix || 0, debito: f.debito || 0, credito: f.credito || 0, cartao: f.cartao || 0, outros: (f.vale || 0) + (f.consumo || 0),
          sangrias: soma('sangria', 'despesa'), motoboy: soma('saida_motoboy', 'troco_motoboy', 'pagamento_equipe'),
          motoboyTroco: soma('troco_motoboy'), motoboySaida: soma('saida_motoboy'), equipePago: soma('pagamento_equipe'),
          abertoEmMs: t.abertoEm?.toMillis ? t.abertoEm.toMillis() : null,
          fechadoEmMs: (t.resumoFechamento && t.resumoFechamento.fechadoEmMs) || null,
          transf: soma('transferencia_entrada') - soma('transferencia_saida'),
          diferenca: r && t.status === 'fechado' ? Number(r.diferencaDinheiroCentavos) || 0 : null,
          retirada: t.status === 'fechado' && t.resumoFechamento ? Number(t.resumoFechamento.retiradaCentavos) || 0 : null,
          revisado: Number(t.versao) > 1, versao: Number(t.versao) || 1, snapshotId: t.snapshotId || '', id, reaberto: t.status === 'aberto' && Boolean(t.reaberto)
        };
      }).sort((a, b) => String(a.caixa).localeCompare(String(b.caixa), 'pt-BR', { numeric: true }));
      // Bloco B: pago online direto na conta da loja
      const online = pedidos.filter(p => p.pagamentoStatus === 'aprovado' && !doApp(p));
      const apps = new Map();
      pedidos.filter(doApp).forEach(p => { const n = (p.plataforma && p.plataforma.nome) || 'App de entrega'; const x = apps.get(n) || { qtd: 0, valor: 0 }; x.qtd++; x.valor += Number(p.totalCentavos) || 0; apps.set(n, x); });
      const totalApps = [...apps.values()].reduce((a, x) => a + x.valor, 0);
      const totalOnline = online.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0);
      // Bloco C: motoboys
      const motos = mot && Array.isArray(mot.entregadores) ? mot.entregadores : null;
      // Entregador do app/frota (v294): entregou hoje; dinheiro com ele fica pendente nos Acertos até dar baixa — entra no bloco C
      // com as entregas de hoje, senão o relatório conta menos entregas que o painel.
      const motosFora = mot && mot.totaisHoje && mot.totaisHoje.foraDoAcerto && Array.isArray(mot.totaisHoje.foraDoAcerto.porEntregador)
        ? mot.totaisHoje.foraDoAcerto.porEntregador : [];
      // Consolidado do dia: soma faturamento, canais, saídas e o que foi retirado das gavetas.
      // O fundo de troco NÃO entra (ele passa de um turno para o outro no mesmo caixa).
      const consumo = pedidos.reduce((a, p) => a + partesDoPagamento(p).filter(x => x.forma === 'consumo').reduce((b, x) => b + x.valorCentavos, 0), 0);
      const faturamentoDia = pedidos.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0) - consumo;
      const presencialDia = faturamentoDia - totalOnline - totalApps;
      const saidasDia = linhasA.reduce((a, l) => a + l.sangrias, 0);
      const retiradasDia = linhasA.reduce((a, l) => a + (l.retirada || 0), 0);
      const fechadosSemSelo = linhasA.filter(l => l.status === 'fechado' && l.retirada === null).length;
      const situacao = (l) => (l.reaberto ? '<span class="fc-pilula fc-amarela">Reaberto</span>' : l.status !== 'fechado' ? '<span class="fc-pilula">Aberto</span>' : `${l.diferenca ? '<span class="fc-pilula fc-vermelha">Diferença</span>' : '<span class="fc-pilula fc-verde">Bateu</span>'}${l.revisado ? ` <span class="fc-pilula">Revisado v${l.versao}</span>` : ''}`)
        + (l.id === '_sem' ? '' : l.reaberto ? `<br/><button type="button" class="btn-outline-sm" data-refechar="${esc(l.id)}">🔒 Fechar de novo</button>` : l.status === 'fechado' ? `<br/><button type="button" class="btn-outline-sm" data-reabrir="${esc(l.id)}" title="Reabrir com PIN e motivo (gera a versão seguinte)">↺ Reabrir</button>` : '');
      const dif = (v) => (v === null ? '<small>aberto</small>' : v === 0 ? '✅ 0,00' : v > 0 ? `<span class="pa-verde">sobra ${reais(v)}</span>` : `<span style="color:#dc2626;">falta ${reais(-v)}</span>`);
      alvo.innerHTML = `
        <h4 class="gc-subtitulo">📊 Consolidado do dia</h4>
        <div class="pa-numeros"><div><small>Faturamento</small><strong>${reais(faturamentoDia)}</strong></div><div><small>Online (automático)</small><strong>${reais(totalOnline)}</strong></div>${totalApps ? `<div><small>📱 Apps de entrega</small><strong>${reais(totalApps)}</strong></div>` : ''}<div><small>Presencial</small><strong>${reais(presencialDia)}</strong></div>
          <div><small>Sangrias e despesas</small><strong>${reais(saidasDia)}</strong></div><div><small>Retirado das gavetas</small><strong>${reais(retiradasDia)}</strong></div><div><small>Consumo interno</small><strong>${reais(consumo)}</strong></div></div>
        ${emAndamentoDia.length ? `<p class="gc-dica">🕒 <strong>Em andamento, fora do faturamento:</strong> ${emAndamentoDia.length} pedido(s) · ${reais(emAndamentoDia.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0))} (ex.: em rota). Entra no faturamento quando concluir. É por isso que este total bate com o painel, e o fluxo de caixa só recebe as vendas quando o caixa fecha.</p>` : ''}
        <p class="gc-dica">O fundo de troco não é somado (ele fica na gaveta e passa para o próximo turno). A coluna <strong>Cartão</strong> junta débito, crédito e cartão na entrega (maquininha). A coluna <strong>Motoboys (saiu da gaveta)</strong> é o dinheiro que saiu da gaveta para motoboy (troco levado + pagamento), não o ganho dele — o ganho está no bloco C e nos Acertos.${fechadosSemSelo ? ` ${fechadosSemSelo} caixa(s) fechado(s) no modelo antigo não têm o valor retirado.` : ''}</p>
        <h4 class="gc-subtitulo">A) Caixas da loja</h4>
        ${linhasA.length ? `<div class="pa-tabela"><table>
          <thead><tr><th>Caixa</th><th>Operador</th><th>Dinheiro</th><th>Pix</th><th>Débito</th><th>Cartão</th><th>Sangria/despesa</th><th>Motoboys (saiu da gaveta)</th><th>Quebra/sobra</th><th>Retirado</th><th>Situação</th></tr></thead>
          <tbody>${linhasA.map(l => `<tr><td><strong>${esc(l.caixa === 'Sem turno' ? 'Vendas sem caixa' : l.caixa)}</strong> <small>${esc(l.turno)}</small>${l.abertoEmMs ? `<br/><small>abriu ${new Date(l.abertoEmMs).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}${l.fechadoEmMs ? ` · fechou ${new Date(l.fechadoEmMs).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}</small>` : ''}${l.snapshotId ? `<br/><small>#${esc(l.snapshotId)}</small>` : ''}</td><td>${esc(l.operador)}</td><td>${reais(l.dinheiro)}</td><td>${reais(l.pix)}</td><td>${reais(l.debito)}</td><td>${reais(l.credito + l.cartao)}</td><td>${reais(l.sangrias)}</td><td>${reais(l.motoboy)}${l.motoboy ? `<br/><small>troco levado ${reais(l.motoboyTroco)} · pago ao motoboy ${reais(l.motoboySaida)}${l.equipePago ? ` · equipe (não motoboy) ${reais(l.equipePago)}` : ''}</small>` : ''}</td><td>${dif(l.diferenca)}</td><td>${l.retirada === null ? '—' : reais(l.retirada)}</td><td>${situacao(l)}</td></tr>`).join('')}</tbody>
        </table></div>` : '<p class="gc-dica">Nenhum caixa neste dia.</p>'}
        <h4 class="gc-subtitulo">B) Pago online no app <small>(pedidos concluídos neste dia da loja, das 5h às 5h${online.some(p => !p.turnoId) ? ` · inclui ${online.filter(p => !p.turnoId).length} venda(s) sem caixa` : ''})</small></h4>
        <div class="pa-numeros"><div><small>Pedidos</small><strong>${online.length}</strong></div><div><small>Caiu na conta da loja</small><strong>${reais(totalOnline)}</strong></div></div>
        ${apps.size ? `<h4 class="gc-subtitulo">📱 Pago nos apps de entrega <small>(o app repassa depois; não entra nas gavetas)</small></h4>
        <div class="pa-numeros">${[...apps.entries()].map(([n, x]) => `<div><small>${esc(n)} · ${x.qtd} pedido(s)</small><strong>${reais(x.valor)}</strong></div>`).join('')}</div>` : ''}
        <h4 class="gc-subtitulo">C) Motoboys</h4>
        ${motos === null ? `<p class="gc-dica">${ehHoje ? 'Não foi possível carregar os motoboys agora.' : 'Os motoboys aparecem só no dia de hoje. Para dias antigos, veja 💰 Motoboys → Histórico.'}</p>`
          : motos.length || motosFora.length ? `<div class="pa-tabela"><table><thead><tr><th>Motoboy</th><th>Entregas hoje</th><th>Já pago hoje</th><th>A pagar</th></tr></thead>
            <tbody>${motos.map(e => `<tr><td>${esc(e.nome)}${e.disputas ? ' ⚠️' : ''}</td><td>${Number(e.entregasHoje) || 0}</td><td>${reais((e.acertadoHoje && e.acertadoHoje.receberCentavos) || 0)}</td><td><strong>${reais(e.receberCentavos)}</strong></td></tr>`).join('')}${motosFora.map(e => `<tr><td>${esc(e.nome)} <small>(app)</small></td><td>${Number(e.entregas) || 0}</td><td>—</td><td>—</td></tr>`).join('')}</tbody></table></div>`
          : '<p class="gc-dica">Nenhum motoboy cadastrado.</p>'}`;
      linhasCsv = [['Bloco', 'Caixa / Motoboy', 'Operador', 'Dinheiro', 'Pix', 'Débito', 'Cartão', 'Sangria/despesa', 'Motoboys (saiu da gaveta)', 'Quebra/sobra', 'Entregas', 'Já pago', 'A pagar', 'Online', 'Retirado da gaveta', 'Situação', 'ID do fechamento']]
        .concat([['Consolidado', 'Dia', '', '', '', '', '', num(saidasDia), '', '', '', '', '', num(totalOnline), num(retiradasDia), `Faturamento ${num(faturamentoDia)}`, '']])
        .concat(linhasA.map(l => ['A Caixas', `${l.caixa} ${l.turno}`, l.operador, num(l.dinheiro), num(l.pix), num(l.debito), num(l.credito + l.cartao), num(l.sangrias), num(l.motoboy), l.diferenca === null ? 'aberto' : num(l.diferenca), '', '', '', '', l.retirada === null ? '' : num(l.retirada), l.status !== 'fechado' ? 'Aberto' : (l.diferenca ? 'Diferença' : 'Bateu') + (l.revisado ? ' (Revisado v2)' : ''), l.snapshotId]))
        .concat([['B Online', 'Pago no app', '', '', '', '', '', '', '', '', String(online.length), '', '', num(totalOnline), '', '', '']])
        .concat((motos || []).map(e => ['C Motoboys', e.nome, '', '', '', '', '', '', '', '', String(Number(e.entregasHoje) || 0), num((e.acertadoHoje && e.acertadoHoje.receberCentavos) || 0), num(e.receberCentavos), '', '', '', '']))
        .concat(motosFora.map(e => ['C Motoboys', `${e.nome} (app)`, '', '', '', '', '', '', '', '', String(Number(e.entregas) || 0), '', '', '', '', '', '']));
      box.querySelector('[data-csv]').disabled = false;
      const dono = AppState.papelLoja === 'dono';
      alvo.querySelectorAll('[data-reabrir]').forEach(b => b.onclick = async () => { if (await reabrirFechamento(b.dataset.reabrir, { dono })) carregar(); else carregar(); });
      alvo.querySelectorAll('[data-refechar]').forEach(b => b.onclick = async () => {
        const t = turnos.get(b.dataset.refechar) || {};
        await fecharCaixa({ turnoId: b.dataset.refechar, terminalId: t.terminalId || null, numeroTurno: t.numeroTurno, operadorNome: t.operadorNome, fundoTrocoCentavos: t.fundoTrocoCentavos, abertoEm: t.abertoEm || null }, { dono, secundario: true, semBastao: true });
        carregar();
      });
    } catch (err) { console.error(err); alvo.innerHTML = '<p class="gc-dica">Não foi possível montar o fechamento agora.</p>'; }
  };
  box.querySelector('[data-dia]').onchange = carregar;
  box.querySelector('[data-csv]').onclick = () => baixarCsv(`fechamento-geral-${box.querySelector('[data-dia]').value}.csv`, linhasCsv);
  carregar();
}

// ===================== Auditoria (v324: filtro na hora, quem/caixa/busca, detalhe, exportar com retorno) =====================
export function auditoria(box, opcoes = {}) {
  const hoje = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const br = (v) => v ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : '';
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  box.innerHTML = `
    <div class="au-topo">
      <div class="rl-periodos au-atalhos" role="group" aria-label="Período rápido">
        <button type="button" class="rl-chip" data-atalho="hoje">Hoje</button>
        <button type="button" class="rl-chip ativo" data-atalho="7dias">7 dias</button>
        <button type="button" class="rl-chip" data-atalho="mes">Mês</button>
      </div>
      <div class="au-filtros">
        <label>De<input type="date" data-de value="${iso(new Date(hoje.getTime() - 6 * 86400000))}" /></label>
        <label>Até<input type="date" data-ate value="${iso(hoje)}" /></label>
        <label>O quê<select data-filtro><option value="">Tudo</option>${Object.entries(NOME_ACAO).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('')}</select></label>
        <label>Quem<select data-quem><option value="">Todo mundo</option></select></label>
        <label>Caixa<select data-caixa><option value="">Todos os caixas</option></select></label>
        <label class="au-busca">Buscar<input type="search" data-busca placeholder="nome, pedido, valor, motivo..." value="${esc(opcoes.buscaInicial || '')}" /></label>
      </div>
      <div class="au-acoes">
        <button type="button" class="btn-outline-sm" data-csv disabled>📥 Baixar planilha (CSV)</button>
        <button type="button" class="btn-outline-sm" data-imprimir disabled>🖨️ Imprimir / PDF</button>
        <button type="button" class="btn-outline-sm" data-limpar>Limpar filtros</button>
      </div>
      <p class="gc-dica au-aviso" data-aviso aria-live="polite">Carregando...</p>
    </div>
    <div data-resumo></div>
    <p class="gc-dica">Os registros não podem ser apagados nem mudados pelo app. Rotina fica 90 dias; ocorrências importantes (desconto, estorno, devolução, saída da tela cheia...) ficam 12 meses. Toque num registro para ver o detalhe.</p>
    <div data-lista></div>`;
  const el = (sel) => box.querySelector(sel);
  let brutos = [], filtrados = [], carregando = false, timer = null;
  const filtrosAtuais = () => ({ de: el('[data-de]').value, ate: el('[data-ate]').value, acao: el('[data-filtro]').value, quem: el('[data-quem]').value, caixa: el('[data-caixa]').value, busca: el('[data-busca]').value.trim() });
  const textoLog = (l) => semAcento([nomeAcao(l.acao || ''), quemLog(l), l.operadorNome, nomePapel(l.papel), l.terminalId, resumoDetalhes(l.acao || '', l.detalhes || {})].join(' '));
  function aplicarFiltrosLocais() {
    const f = filtrosAtuais();
    filtrados = brutos.filter(l => (!f.quem || quemLog(l) === f.quem)
      && (!f.caixa || (l.terminalId || 'sem caixa') === f.caixa)
      && (!f.busca || textoLog(l).includes(semAcento(f.busca))));
    render();
  }
  function popularQuemCaixa() {
    const f = filtrosAtuais();
    const quem = [...new Set(brutos.map(quemLog))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const caixas = [...new Set(brutos.map(l => l.terminalId || 'sem caixa'))].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
    el('[data-quem]').innerHTML = '<option value="">Todo mundo</option>' + quem.map(q => `<option${q === f.quem ? ' selected' : ''}>${esc(q)}</option>`).join('');
    el('[data-caixa]').innerHTML = '<option value="">Todos os caixas</option>' + caixas.map(c => `<option${c === f.caixa ? ' selected' : ''}>${esc(c)}</option>`).join('');
    // ação que apareceu nos registros mas não estava no filtro entra na lista
    const sel = el('[data-filtro]');
    [...new Set(brutos.map(l => l.acao).filter(Boolean))].forEach(a => {
      if (!sel.querySelector(`option[value="${CSS.escape(a)}"]`)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(a)}">${esc(nomeAcao(a))}</option>`);
    });
  }
  function render() {
    const f = filtrosAtuais();
    const partes = [`${br(f.de)} a ${br(f.ate)}`, f.acao ? nomeAcao(f.acao) : 'tudo', f.quem || 'todo mundo', f.caixa || 'todos os caixas', f.busca ? `busca “${f.busca}”` : null].filter(Boolean);
    el('[data-aviso]').textContent = carregando ? 'Atualizando...'
      : `Mostrando ${filtrados.length} de ${brutos.length} registro(s) · ${partes.join(' · ')}${brutos.length >= 1000 ? ' · máximo de 1000: diminua o período' : ''}`;
    const semNada = !filtrados.length;
    el('[data-csv]').disabled = semNada; el('[data-imprimir]').disabled = semNada;
    el('[data-csv]').title = semNada ? 'Nada para baixar: nenhum registro com esses filtros.' : 'Baixa só os registros filtrados que estão na tela.';
    el('[data-imprimir]').title = semNada ? 'Nada para imprimir: nenhum registro com esses filtros.' : 'Imprime só os registros filtrados que estão na tela.';
    // Resumo por tipo e por pessoa (tocável: filtra)
    const conta = (fn) => { const m = new Map(); filtrados.forEach(l => { const k = fn(l); m.set(k, (m.get(k) || 0) + 1); }); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
    const porTipo = conta(l => l.acao || 'PIN').slice(0, 8), porPessoa = conta(quemLog).slice(0, 8);
    el('[data-resumo]').innerHTML = filtrados.length ? `<div class="au-resumo">
      <div><strong>Por tipo</strong> ${porTipo.map(([a, q]) => `<button type="button" class="rl-chip" data-resumo-acao="${esc(a)}">${esc(nomeAcao(a))} · ${q}</button>`).join(' ')}</div>
      <div><strong>Por pessoa</strong> ${porPessoa.map(([q2, q]) => `<button type="button" class="rl-chip" data-resumo-quem="${esc(q2)}">${esc(q2)} · ${q}</button>`).join(' ')}</div>
    </div>` : '';
    el('[data-resumo]').querySelectorAll('[data-resumo-acao]').forEach(b => b.onclick = () => { el('[data-filtro]').value = b.dataset.resumoAcao; buscar(); });
    el('[data-resumo]').querySelectorAll('[data-resumo-quem]').forEach(b => b.onclick = () => { el('[data-quem]').value = b.dataset.resumoQuem; aplicarFiltrosLocais(); });
    // Agrupado por dia, do mais novo para o mais antigo
    let html = '', diaAtual = '';
    filtrados.forEach((l, i) => {
      const d = l.criadoEm ? new Date(l.criadoEm) : null;
      const dia = d ? d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Sem data';
      if (dia !== diaAtual) { diaAtual = dia; html += `<h4 class="gc-subtitulo au-dia">${esc(dia)}</h4>`; }
      html += linhaLog(l, i);
    });
    el('[data-lista]').innerHTML = html || '<p class="gc-dica">Nenhum registro com esses filtros. Toque em Limpar filtros para ver tudo do período.</p>';
    el('[data-lista]').querySelectorAll('[data-log]').forEach(div => {
      const abrir = () => detalheLog(box, filtrados[Number(div.dataset.log)]);
      div.onclick = abrir;
      div.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } };
    });
  }
  async function buscar() {
    const f = filtrosAtuais();
    const de = new Date(f.de + 'T00:00:00'), ate = new Date(f.ate + 'T23:59:59');
    if (isNaN(de) || isNaN(ate) || de > ate) { el('[data-aviso]').textContent = 'Período inválido: a data inicial está depois da final. Ajuste as datas que a lista atualiza sozinha.'; return; }
    carregando = true; render();
    try {
      const d = await apiPdv({ acao: 'logs', deMs: de.getTime(), ateMs: ate.getTime() + 999, filtroAcao: f.acao || undefined });
      brutos = (d.logs || []).slice().sort((a, b) => (b.criadoEm || 0) - (a.criadoEm || 0));
      popularQuemCaixa();
    } catch (err) { brutos = []; el('[data-lista]').innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; }
    carregando = false; aplicarFiltrosLocais();
  }
  const buscarLogo = () => { clearTimeout(timer); timer = setTimeout(buscar, 250); };
  ['[data-de]', '[data-ate]', '[data-filtro]'].forEach(sel => el(sel).onchange = () => { box.querySelectorAll('[data-atalho]').forEach(b => b.classList.remove('ativo')); buscarLogo(); });
  ['[data-quem]', '[data-caixa]'].forEach(sel => el(sel).onchange = aplicarFiltrosLocais);
  el('[data-busca]').oninput = () => { clearTimeout(timer); timer = setTimeout(aplicarFiltrosLocais, 200); };
  box.querySelectorAll('[data-atalho]').forEach(b => b.onclick = () => {
    box.querySelectorAll('[data-atalho]').forEach(x => x.classList.toggle('ativo', x === b));
    const h = new Date();
    el('[data-ate]').value = iso(h);
    el('[data-tipo]').value = ''; el('[data-quem]').value = ''; el('[data-busca]').value = '';
    el('[data-de]').value = b.dataset.atalho === 'hoje' ? iso(h)
      : b.dataset.atalho === 'mes' ? iso(new Date(h.getFullYear(), h.getMonth(), 1))
      : iso(new Date(h.getTime() - 6 * 86400000));
    buscar();
  });
  el('[data-limpar]').onclick = () => {
    el('[data-filtro]').value = ''; el('[data-quem]').value = ''; el('[data-caixa]').value = ''; el('[data-busca]').value = '';
    buscar();
  };
  el('[data-csv]').onclick = () => {
    const f = filtrosAtuais();
    const nome = `auditoria-${f.de}-a-${f.ate}.csv`;
    baixarCsv(nome, linhasLogsCsv(filtrados));
    el('[data-aviso]').textContent = `✅ Baixou ${nome} com ${filtrados.length} registro(s) — só os filtrados que estão na tela.`;
    showToast(`✅ Baixou ${nome} (${filtrados.length} registros filtrados).`, 6000);
  };
  el('[data-imprimir]').onclick = () => imprimirAuditoria(filtrados, filtrosAtuais());
  buscar();
}
// Detalhe de um registro: tudo traduzido; fechamento com malote/contagem/selo e caminho para o fechamento
function detalheLog(box, l) {
  if (!l) return;
  const acao = acaoLog(l);
  const d = l.detalhes || {};
  const rotulo = { numeroTurno: 'Turno', snapshotId: 'Selo do fechamento', retirada: 'Malote retirado', informado: 'Contou na gaveta', esperado: 'Esperado na gaveta', diferenca: 'Diferença', total: 'Vendas do turno', totalCentavos: 'Total', valorCentavos: 'Valor', motivo: 'Motivo', justificativa: 'Justificativa', numeroPedido: 'Pedido', codigoRecibo: 'Recibo', nome: 'Item', quantidade: 'Quantidade', itens: 'Itens', de: 'De', para: 'Para', vale: 'Vale-troca', autorizado: 'PIN certo?', via: 'Como conferiu', operadorDoCaixa: 'Operador do caixa', fechouPorOutro: 'Fechou no lugar de outro', semContagem: 'Selado sem contagem', versao: 'Versão', versaoAnterior: 'Versão anterior', obs: 'Observação', mesas: 'Mesas', mesa: 'Mesa', item: 'Item', entregas: 'Entregas', pagoComo: 'Pago como', periodo: 'Período', linhas: 'Linhas', supervisorNome: 'Supervisor', supervisorGerente: 'Gerente que autorizou', dentroTolerancia: 'Dentro da tolerância', divergente: 'Conta do aparelho diferente do servidor', pinCaixa: 'PIN do caixa', naoBateu: 'Não bateu na 1ª contagem', evento: 'Evento', modo: 'Modo', minutos: 'Minutos', telas: 'Telas', pedido: 'Pedido', valor: 'Valor', pago: 'Pago', saldoCentavos: 'Saldo', tipo: 'Tipo' };
  const ehCentavos = (k) => /centavos$/i.test(k) || ['retirada', 'informado', 'esperado', 'diferenca', 'total', 'valor', 'pago'].includes(k);
  const valor = (k, v) => v === null || v === undefined || v === '' ? '—'
    : typeof v === 'boolean' ? (v ? 'sim' : 'não')
    : Array.isArray(v) ? v.map(x => typeof x === 'object' ? Object.entries(x).map(([a, b]) => `${humanizar(a)}: ${valor(a, b)}`).join(', ') : valorLegivel(x)).join(' · ')
    : typeof v === 'object' ? Object.entries(v).map(([a, b]) => `${rotulo[a] || humanizar(a)}: ${valor(a, b)}`).join(' · ')
    : ehCentavos(k) && Number.isFinite(Number(v)) ? reais(Number(v))
    : k === 'snapshotId' ? `#${v}` : valorLegivel(v);
  const linhas = Object.entries(d).filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `<div class="au-det-linha"><span>${esc(rotulo[k] || humanizar(k))}</span><strong>${esc(String(valor(k, v)))}</strong></div>`).join('');
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `<div class="card gc-form au-detalhe" role="dialog" aria-modal="true" aria-label="Detalhe do registro">
    <h3>${ehPinErrado(l) ? '🚨 ' : ''}${esc(nomeAcao(acao))}</h3>
    <p class="gc-dica">${esc(l.criadoEm ? new Date(l.criadoEm).toLocaleString('pt-BR') : '')} · ${esc(l.terminalId || 'sem caixa')} · ${esc(quemLog(l))}${l.papel ? ` (${esc(nomePapel(l.papel))})` : ''}${seloQuem(l)}</p>
    ${resumoDetalhes(acao, d) ? `<p>${esc(resumoDetalhes(acao, d))}</p>` : ''}
    ${linhas || '<p class="gc-dica">Sem detalhes extras neste registro.</p>'}
    <div class="au-acoes">
      ${acao === 'FECHAMENTO_TURNO' ? '<button type="button" class="btn-outline-sm" data-ver-fechamento>🧾 Ver o fechamento do dia</button>' : ''}
      <button type="button" class="btn-primary" data-fechar-det>Fechar</button>
    </div>
  </div>`;
  document.body.appendChild(ov);
  const fechar = () => ov.remove();
  ov.querySelector('[data-fechar-det]').onclick = fechar;
  ov.onclick = (e) => { if (e.target === ov) fechar(); };
  ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
  const ver = ov.querySelector('[data-ver-fechamento]');
  if (ver) ver.onclick = () => {
    fechar();
    fechamentoGeral(box);
    box.insertAdjacentHTML('afterbegin', '<p><button type="button" class="btn-outline-sm" data-voltar-auditoria>← Voltar à auditoria</button></p>');
    box.querySelector('[data-voltar-auditoria]').onclick = () => auditoria(box);
  };
  ov.querySelector('[data-fechar-det]').focus();
}
function imprimirAuditoria(logs, f) {
  const w = window.open('', '_blank');
  if (!w) return showToast('O navegador bloqueou a janela de impressão. Libere pop-ups deste site e toque de novo.', 7000);
  const linhas = logs.map(l => `<tr><td>${esc(l.criadoEm ? new Date(l.criadoEm).toLocaleString('pt-BR') : '')}</td><td>${esc(nomeAcao(l.acao || ''))}</td><td>${esc(l.terminalId || 'sem caixa')}</td><td>${esc(quemLog(l))}${seloQuem(l)}</td><td>${esc(resumoDetalhes(l.acao || '', l.detalhes || {}))}</td></tr>`).join('');
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Auditoria</title><style>body{font-family:system-ui,sans-serif;margin:24px;color:#111}table{border-collapse:collapse;width:100%;font-size:12px}th,td{border-bottom:1px solid #ddd;padding:6px;text-align:left;vertical-align:top}</style></head><body>
    <h1>Auditoria</h1><p>${logs.length} registro(s) filtrados · ${esc(f.de)} a ${esc(f.ate)}${f.acao ? ` · ${esc(nomeAcao(f.acao))}` : ''}${f.quem ? ` · ${esc(f.quem)}` : ''}${f.caixa ? ` · ${esc(f.caixa)}` : ''}${f.busca ? ` · busca “${esc(f.busca)}”` : ''}</p>
    <table><thead><tr><th>Data e hora</th><th>O quê</th><th>Caixa</th><th>Quem</th><th>Detalhes</th></tr></thead><tbody>${linhas}</tbody></table>
    <script>window.onload=()=>window.print()<\/script></body></html>`);
  w.document.close();
}

// ===================== ⚠️ Exceções: tudo o que saiu da regra num período (M1) + Pix a devolver (B5) =====================
// v328: período incluindo o dia final inteiro, filtro na hora (tipo/pessoa/busca),
// resumo com dinheiro em risco, ordem por gravidade, item tocável com detalhe e
// "já conferi" com ação nomeada (fica guardado, não some sozinho).
const CODIGO_CRU = {
  contagemMudou: 'contagem mudou', cartaoContado: 'cartão contado', pixContado: 'Pix contado',
  fechamentoRefeito: 'fechamento refeito', precoAbaixoSemPin: 'venda abaixo do preço sem PIN',
  pix_divergente_menor: 'Pix pago a menos', pix_cancelado: 'Pix cancelado', cartao_cancelado: 'cartão cancelado',
  frete_retirada: 'frete que virou retirada', estorno_pix: 'estorno de Pix', estorno_cartao: 'estorno no cartão'
};
// Código técnico que escapou num texto vira português (nunca código cru na tela)
const traduzirCru = (v) => String(v ?? '')
  .replace(/[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+/g, (m) => CODIGO_CRU[m] || humanizar(m).toLowerCase())
  .replace(/\b[a-z]+(?:[A-Z][a-z]+)+\b/g, (m) => CODIGO_CRU[m] || m.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
const escCru = (v) => esc(traduzirCru(v));
// Popup na própria tela pedindo um texto (nada de prompt/confirm nativo: botão nunca mudo)
function pedirTextoNaTela({ titulo, dica, confirmar = 'Continuar', minimo = 5, valor = '' }) {
  return new Promise((resolver) => {
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.innerHTML = `<div class="card gc-form" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
      <h3>${esc(titulo)}</h3>
      <label>${esc(dica)}<input type="text" data-texto maxlength="200" autocomplete="off" value="${esc(valor)}" /></label>
      <p class="gc-dica" data-erro></p>
      <button type="button" class="btn-primary" data-sim>${esc(confirmar)}</button>
      <button type="button" class="btn-outline-sm" data-nao style="width:100%; margin-top:8px;">Não, voltar</button>
    </div>`;
    document.body.appendChild(ov);
    const campo = ov.querySelector('[data-texto]');
    const fim = (v) => { document.removeEventListener('keydown', teclas, true); ov.remove(); resolver(v); };
    const teclas = (e) => { if (e.key === 'Escape') { e.preventDefault(); fim(null); } };
    document.addEventListener('keydown', teclas, true);
    ov.querySelector('[data-sim]').onclick = () => {
      const v = campo.value.trim();
      if (v.length < minimo) { ov.querySelector('[data-erro]').textContent = 'Escreva com mais detalhes para ficar registrado.'; campo.focus(); return; }
      fim(v);
    };
    ov.querySelector('[data-nao]').onclick = () => fim(null);
    ov.addEventListener('click', (e) => { if (e.target === ov) fim(null); });
    campo.focus();
  });
}
export function excecoes(box) {
  const hoje = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const br = (v) => v ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : '';
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  box.innerHTML = `
    <div class="au-topo ex-topo">
      <div class="rl-periodos au-atalhos" role="group" aria-label="Período rápido">
        <button type="button" class="rl-chip" data-atalho="hoje">Hoje</button>
        <button type="button" class="rl-chip ativo" data-atalho="7dias">7 dias</button>
        <button type="button" class="rl-chip" data-atalho="mes">Mês</button>
      </div>
      <div class="au-filtros">
        <label>De<input type="date" data-de value="${iso(new Date(hoje.getTime() - 6 * 86400000))}" /></label>
        <label>Até<input type="date" data-ate value="${iso(hoje)}" /></label>
        <label>Tipo<select data-tipo><option value="">Todos os tipos</option></select></label>
        <label>Quem<select data-quem><option value="">Todo mundo</option></select></label>
        <label class="au-busca">Buscar<input type="search" data-busca placeholder="pedido, pessoa, motivo, valor..." /></label>
        <label class="ex-conferidas"><input type="checkbox" data-mostrar-conferidas checked /> Mostrar já conferidas</label>
      </div>
      <p class="gc-dica au-aviso" data-aviso aria-live="polite">Carregando...</p>
    </div>
    <div data-resumo></div>
    <p class="gc-dica">📅 <strong>Período pelo dia do calendário, incluindo o dia final inteiro</strong> (00:00 até 23:59) — o que aconteceu hoje entra em “Hoje”. Cancelamento conta pelo dia em que cancelou e fechamento reaberto continua na lista, marcado. A fila <strong>A devolver</strong> não tem filtro de data: o saldo fica até zerar (pode devolver em partes). Toque numa exceção para ver o detalhe, ir ao caixa/auditoria e marcar <strong>✔ Já conferi</strong> dizendo o que você fez: fica guardado com quem e quando, e não some sozinho.</p>
    <div data-lista></div>`;
  const el = (sel) => box.querySelector(sel);
  const quando = (ms) => ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const pin = (x) => x ? ' · ✔ PIN' : '';
  const quem = (x) => x ? ` · ${esc(String(x).split(/\s+/)[0])}` : '';
  // Sobra × falta com sinal e cor certos (sobra não é falta)
  const sobraFalta = (dif) => dif > 0 ? `<span class="ex-sobra">sobrou ${reais(dif)} (a mais na gaveta)</span>`
    : dif < 0 ? `<span class="ex-falta">faltou ${reais(-dif)} (a menos na gaveta)</span>`
    : '<span class="ex-sobra">gaveta bateu</span>';
  // gravidade: menor = mais grave (ordem das seções na tela)
  const SECOES = [
    ['aDevolver', 1, '↩️ A devolver ao cliente (saldo até zerar, sem filtro de data)', (x) => `Pedido ${esc(x.pedido)} · ${escCru(x.rotulo || 'Devolução')}${x.infinitePay ? ` na InfinitePay (${x.infinitePay === 'pix' ? 'Pix' : 'cartão'}): devolva pelo app da InfinitePay` : ''}${x.final ? ` · cartão final ${esc(x.final)}` : ''} · devido ${reais(x.devidoCentavos)}${x.devolvidoCentavos ? ` · já devolvido ${reais(x.devolvidoCentavos)}` : ''} · <strong>saldo ${reais(x.saldoCentavos)}</strong>${x.tipo === 'pix_divergente_menor' ? ` (pagou ${reais(x.pagoCentavos)} de ${reais(x.esperadoCentavos)})` : ''}${quem(x.operador)} · ${quando(x.emMs)}`],
    ['pinErrado', 2, '🚨 PIN do supervisor errado', (x) => `${esc(String(x.operador || '?').split(/\s+/)[0])}${x.terminalId ? ` · ${esc(x.terminalId)}` : ''} · ${escCru(x.motivo || '')}${x.vezes > 1 ? ` · ${x.vezes} registros no mesmo minuto (contado 1 vez)` : ''} · ${quando(x.emMs)}`],
    ['turnosSemSelo', 3, '🔓 Turno fechado sem selo (fora do relatório Dinheiro)', (x) => `${esc(x.terminalId || '')} turno ${esc(x.numeroTurno || '')}${quem(x.operador)} · aberto ${quando(x.emMs)}`],
    ['fechamentosDivergentes', 4, '🧾 Caixa que não bateu (falta e sobra)', (x) => `${esc(x.terminalId || '')} turno ${esc(x.numeroTurno || '')}${quem(x.operador)} · ${sobraFalta(x.diferencaCentavos)}${x.reaberto ? ' · ↩ fechamento reaberto depois' : ''}${(x.diferencas || []).map(d => d.campo === 'precoAbaixoSemPin' ? ` · ${d.servidor} venda(s) abaixo do preço sem PIN` : d.campo === 'quantidade' ? ` · pedidos: aparelho ${d.snapshot} × servidor ${d.servidor}` : ` · ${{ faturamento: 'vendas', esperado: 'gaveta esperada', canais: 'formas de pagamento', contagemCartao: 'cartão contado', contagemPix: 'Pix contado' }[d.campo] || traduzirCru(d.campo)}: aparelho ${reais(d.snapshot)} × servidor ${reais(d.servidor)}`).join('')}${x.contagemMudou ? (x.contagemMudou.primeiraCentavos == null ? ' · ⚠️ contagem não registrada' : ` · ⚠️ 1ª contagem ${reais(x.contagemMudou.primeiraCentavos)}, fechou com ${reais(x.contagemMudou.finalCentavos)}`) : ''}${x.cartaoPix && x.cartaoPix.cartao && x.cartaoPix.cartao.diferencaCentavos ? ` · 💳 cartão ${sobraFalta(x.cartaoPix.cartao.diferencaCentavos)} (contado ${reais(x.cartaoPix.cartao.contadoCentavos)}, sistema ${reais(x.cartaoPix.cartao.esperadoCentavos)})` : ''}${x.cartaoPix && x.cartaoPix.pix && x.cartaoPix.pix.diferencaCentavos ? ` · 💠 Pix ${sobraFalta(x.cartaoPix.pix.diferencaCentavos)} (contado ${reais(x.cartaoPix.pix.contadoCentavos)}, sistema ${reais(x.cartaoPix.pix.esperadoCentavos)})` : ''}${x.dentroTolerancia ? ` · ⚖️ dentro da tolerância de ${reais(x.dentroTolerancia.toleranciaCentavos)}` : ''}${x.supervisor === 'pin' ? (x.supervisorGerente ? ` · 🔐 com PIN do gerente ${esc(String(x.supervisorGerente).split(/\s+/)[0])}` : ' · 🔐 com PIN do supervisor') : x.supervisor === 'dono' ? ' · fechado pelo dono' : ''} · ${quando(x.emMs)}`],
    ['aberturasDivergentes', 5, '💵 Caixa aberto com valor diferente do esperado', (x) => `${esc(x.terminalId || 'Caixa da loja')} turno ${esc(x.numeroTurno || '')}${quem(x.operador)} · abriu com ${reais(x.informadoCentavos)}, esperado ${reais(x.esperadoCentavos)} (${x.origem === 'padrao' ? 'fundo padrão' : 'último fechamento'}) · ${sobraFalta(x.diferencaCentavos)} · ${x.motivo ? `motivo: ${escCru(x.motivo)}` : 'sem motivo informado'}${x.obs ? ` · “${escCru(x.obs)}”` : ''}${x.comPin ? ' · ✔ supervisor conferiu' : ''}${x.aberto ? ' · caixa ainda aberto' : ''} · ${quando(x.emMs)}`],
    ['valeSemBaixa', 6, '🎟️ Vale-troca que não baixou (desconto mantido)', (x) => `Pedido ${esc(x.pedido)} · vale ${esc(x.codigo || '')} −${reais(x.valorCentavos)}${quem(x.operador)} · ${escCru(x.erro || '')} · ${quando(x.emMs)}`],
    ['infinitePayDuplicado', 6, '💸 Pago duas vezes', (x) => `Pedido ${esc(x.pedido)} · ${reais(x.valorCentavos)} pago a mais (${x.vezes}x): devolva pelo app de pagamento · ${quando(x.emMs)}`],
    ['vendaDivergente', 7, '🧾 Venda do balcão com valor divergente', (x) => `Pedido ${esc(x.pedido)} · ${reais(x.totalCentavos)}${quem(x.operador)} · ${(x.divergencias || []).map(d => d.tipo === 'preco_acima' || d.tipo === 'preco_abaixo' ? `${esc(d.item)} ${reais(d.cobradoCentavos)} (cardápio ${reais(d.cardapioCentavos)})` : d.tipo === 'pagamentos' ? `pagamentos ${reais(d.pagamentosCentavos)} × total ${reais(d.totalCentavos)}` : d.tipo === 'total' ? `soma ${reais(d.esperadoCentavos)} × total ${reais(d.totalCentavos)}` : 'soma dos itens não bate').join(' · ')} · ${quando(x.emMs)}`],
    ['precoAbaixo', 7, '📉 Venda abaixo do cardápio', (x) => `Pedido ${esc(x.pedido)} · ${esc(x.item)} por ${reais(x.cobradoCentavos)} (cardápio ${reais(x.cardapioCentavos)})${quem(x.operador)} · ${x.comPin ? '✔ PIN' : '⚠️ sem PIN'}`],
    ['sangriasDespesas', 8, '💸 Sangrias, despesas e suprimentos (quem lançou)', (x) => `${x.tipo === 'sangria' ? 'Sangria' : x.tipo === 'despesa' ? 'Despesa' : 'Suprimento'} ${reais(x.valorCentavos)}${x.descricao ? ` · ${escCru(x.descricao)}` : ''}${quem(x.por)}${x.terminalId ? ` · ${esc(x.terminalId)}` : ''}${x.origem === 'conta_pix' ? ' · conta/Pix' : ''}${x.comAutorizacao ? ' · ✔ PIN/dono' : x.reforcoVenda ? ' · reforço de troco da venda' : ' · ⚠️ sem PIN registrado'}${x.alta ? ' · valor alto' : ''} · ${quando(x.emMs)}`],
    ['cancelamentos', 9, '❌ Cancelamentos e estornos', (x) => `Pedido ${esc(x.pedido)} · ${reais(x.totalCentavos)}${x.estornado ? ' · estorno' : ''}${x.emRota ? ' · em rota' : ''}${quem(x.por)}${pin(x.comPin)} · ${escCru(x.motivo || 'sem motivo')} · ${quando(x.canceladoEmMs || x.emMs)}`],
    ['descontos', 10, '🏷 Descontos', (x) => `Pedido ${esc(x.pedido)} · −${reais(x.descontoCentavos)} de ${reais(x.totalCentavos + x.descontoCentavos)}${quem(x.operador)}${pin(x.comPin)} · ${quando(x.emMs)}`],
    ['consumo', 10, '🍽 Consumo interno', (x) => `Pedido ${esc(x.pedido)} · ${reais(x.consumoCentavos)}${quem(x.operador)}${pin(x.comPin)} · ${quando(x.emMs)}`],
    ['trocasPagamento', 11, '🔁 Troca de forma de pagamento', (x) => `Pedido ${esc(x.pedido)} · ${escCru(x.de || '?')} → ${escCru(x.para || '?')}${quem(x.por)} · ${escCru(x.motivo || '')}`],
    ['pixManual', 11, '✅ Pix conferido na mão', (x) => `Pedido ${esc(x.pedido)} · ${reais(x.totalCentavos)}${quem(x.por)} · ${quando(x.emMs)}`],
    ['cartaoDevolvidos', 12, '↩ Cartão online já devolvido', (x) => `Pedido ${esc(x.pedido)} · ${reais(x.devolvido.valorCentavos)} devolvido no cartão${quem(x.devolvido.por)}`],
    ['pixDevolvidos', 12, '↩ Pix já devolvidos', (x) => `Pedido ${esc(x.pedido)} · ${reais(x.devolvido.valorCentavos)} devolvido${quem(x.devolvido.por)}${x.devolvido.obs ? ` · ${escCru(x.devolvido.obs)}` : ''}`]
  ];
  const alertaDe = (k, x) => k === 'aDevolver' || k === 'pinErrado' || k === 'turnosSemSelo' || k === 'vendaDivergente' || k === 'valeSemBaixa' || k === 'infinitePayDuplicado'
    || (k === 'fechamentosDivergentes' && x.diferencaCentavos < 0) || (k === 'aberturasDivergentes' && x.semMotivo)
    || (k === 'precoAbaixo' && !x.comPin) || (k === 'sangriasDespesas' && (!x.comAutorizacao && !x.reforcoVenda || x.alta));
  // Dinheiro em risco: o que pode ter saído ou falta devolver (sobra não entra)
  const riscoDe = (k, x) => k === 'aDevolver' ? Math.max(0, x.saldoCentavos || 0)
    : k === 'fechamentosDivergentes' || k === 'aberturasDivergentes' ? Math.max(0, -(x.diferencaCentavos || 0))
    : k === 'valeSemBaixa' || k === 'infinitePayDuplicado' ? Math.max(0, x.valorCentavos || 0) : 0;
  const pessoaDe = (x) => String(x.operador || x.por || '').split(/\s+/)[0] || '';
  // Chave estável da exceção (para o "já conferi" ficar guardado no servidor)
  const chaveDe = (k, x) => {
    const base = [k, x.pedidoId || x.turnoId || x.chave || '', x.terminalId || '', x.numeroTurno || '', x.emMs || x.canceladoEmMs || '', x.tipo || '', x.descricao || '', x.motivo || ''].join('|');
    let h = 5381; for (let i = 0; i < base.length; i++) h = ((h << 5) + h + base.charCodeAt(i)) >>> 0;
    return `${k}_${h.toString(36)}`;
  };
  let dados = null, carregando = false, timer = null, seqBusca = 0;
  const filtros = () => ({ de: el('[data-de]').value, ate: el('[data-ate]').value, tipo: el('[data-tipo]').value, quem: el('[data-quem]').value, busca: el('[data-busca]').value.trim(), mostrarConferidas: el('[data-mostrar-conferidas]').checked });
  const itens = () => {
    if (!dados) return [];
    const f = filtros();
    const todos = [];
    for (const [k, grav, titulo, fmt] of SECOES) for (const x of dados[k] || []) {
      const chave = chaveDe(k, x);
      todos.push({ k, grav, titulo, fmt, x, chave, conferida: (dados.conferidas || {})[chave] || null });
    }
    return todos.filter(it => (!f.tipo || it.k === f.tipo)
      && (!f.quem || pessoaDe(it.x) === f.quem)
      && (f.mostrarConferidas || !it.conferida)
      && (!f.busca || semAcento(it.titulo + ' ' + it.fmt(it.x).replace(/<[^>]+>/g, ' ')).includes(semAcento(f.busca))));
  };
  function popularFiltros() {
    if (!dados) return;
    const f = filtros();
    const tipos = SECOES.filter(([k]) => (dados[k] || []).length);
    el('[data-tipo]').innerHTML = '<option value="">Todos os tipos</option>' + tipos.map(([k, , t]) => `<option value="${k}"${k === f.tipo ? ' selected' : ''}>${esc(t)} (${dados[k].length})</option>`).join('');
    const pessoas = [...new Set(SECOES.flatMap(([k]) => (dados[k] || []).map(pessoaDe)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    el('[data-quem]').innerHTML = '<option value="">Todo mundo</option>' + pessoas.map(p => `<option${p === f.quem ? ' selected' : ''}>${esc(p)}</option>`).join('');
  }
  function render() {
    const f = filtros();
    const lista = itens();
    const pendentes = lista.filter(it => !it.conferida);
    const conferidas = lista.length - pendentes.length;
    const risco = pendentes.reduce((a, it) => a + riscoDe(it.k, it.x), 0);
    el('[data-aviso]').textContent = carregando ? 'Atualizando...'
      : `Mostrando ${lista.length} exceção(ões) · ${br(f.de)} a ${br(f.ate)} (dia final inteiro)${f.tipo ? ` · ${(SECOES.find(s => s[0] === f.tipo) || [])[2] || f.tipo}` : ''}${f.quem ? ` · ${f.quem}` : ''}${f.busca ? ` · busca “${f.busca}”` : ''}`;
    el('[data-resumo]').innerHTML = dados ? `<div class="ex-resumo">
      <div><small>⚠️ Pendentes de conferir</small><b>${pendentes.length}</b></div>
      <div><small>✔ Já conferidas</small><b>${conferidas}</b></div>
      <div><small>💸 Dinheiro em risco</small><b>${reais(risco)}</b><small>a devolver + faltas no caixa + vale que não baixou</small></div>
    </div>${dados.logsFalhou ? '<p class="gc-dica ex-falta">⚠️ A auditoria não carregou agora: PIN errado pode estar faltando nesta lista. Toque num atalho de período para tentar de novo.</p>' : ''}${dados.limitado ? '<p class="gc-dica">⚠️ Período com muitos pedidos: diminua as datas para ver tudo.</p>' : ''}` : '';
    const filaVazia = dados && !(dados.aDevolver || []).length && !f.tipo && !f.busca && !f.quem ? `<h4 class="gc-subtitulo">↩️ A devolver ao cliente (0)</h4>
      <p class="gc-dica">✅ <strong>Nada a devolver.</strong> Quando um Pix/cartão pago for cancelado, o frete de uma entrega virar retirada ou um Pix vier com valor diferente, o saldo aparece aqui e fica até zerar (pode devolver em partes). Também fica em <b>🧮 Central do caixa → ↩️ A devolver ao cliente</b>.</p>` : '';
    const porSecao = new Map();
    for (const it of lista) { if (!porSecao.has(it.k)) porSecao.set(it.k, []); porSecao.get(it.k).push(it); }
    const secoes = [...porSecao.entries()].sort((a, b) => SECOES.find(s => s[0] === a[0])[1] - SECOES.find(s => s[0] === b[0])[1]);
    const html = secoes.map(([k, its]) => {
      const titulo = SECOES.find(s => s[0] === k)[2];
      const ordenados = its.slice().sort((a, b) => (a.conferida ? 1 : 0) - (b.conferida ? 1 : 0)
        || riscoDe(k, b.x) - riscoDe(k, a.x) || (b.x.emMs || b.x.canceladoEmMs || 0) - (a.x.emMs || a.x.canceladoEmMs || 0));
      return `<h4 class="gc-subtitulo">${esc(titulo)} (${its.length})</h4>
        <div class="ex-lista">${ordenados.slice(0, 200).map(it => `
          <div class="pa-log ex-item${alertaDe(k, it.x) && !it.conferida ? ' alerta' : ''}${it.conferida ? ' ex-conferida' : ''}" role="button" tabindex="0" data-ex="${esc(it.chave)}" aria-label="Ver detalhe da exceção">
            <span>${it.fmt(it.x)}</span>
            ${it.conferida ? `<small class="ex-conferida-selo">✔ Conferido por ${esc(String(it.conferida.porNome || 'dono').split(/\s+/)[0])} · ${quando(it.conferida.emMs)}${it.conferida.acaoNomeada ? ` · “${escCru(it.conferida.acaoNomeada)}”` : ''}</small>` : ''}
            <span class="ex-acoes">
              ${k === 'turnosSemSelo' ? `<button type="button" class="btn-outline-sm" data-selar="${esc(it.x.turnoId)}">Selar sem contagem</button>` : ''}
              ${k === 'aDevolver' && it.x.tipo === 'pix_divergente_menor' ? `<button type="button" class="btn-outline-sm" data-aceitar-diferenca="${esc(it.x.pedidoId)}">Aceitar a diferença</button><button type="button" class="btn-outline-sm" data-devolver-tudo="${esc(it.x.pedidoId)}" data-valor="${it.x.pagoCentavos}">Devolver o Pix inteiro</button>` : ''}
              ${k === 'aDevolver' && it.x.tipo !== 'pix_divergente_menor' ? `<button type="button" class="btn-outline-sm" data-devolver-cliente="${esc(it.x.pedidoId)}" data-tipo="${esc(it.x.tipo)}" data-valor="${it.x.saldoCentavos}">${it.x.tipo === 'cartao_cancelado' ? 'Devolver no cartão' : 'Marcar devolvido'}</button>` : ''}
              <button type="button" class="btn-outline-sm" data-conferir="${esc(it.chave)}">${it.conferida ? '↩ Reabrir' : '✔ Já conferi'}</button>
            </span>
          </div>`).join('')}</div>`;
    }).join('');
    el('[data-lista]').innerHTML = filaVazia + (html || '<p class="gc-dica">Nenhuma exceção com esses filtros neste período. 👍</p>');
    ligarAcoes(lista);
  }
  function ligarAcoes(lista) {
    const alvo = el('[data-lista]');
    alvo.querySelectorAll('[data-ex]').forEach(div => {
      const it = lista.find(i => i.chave === div.dataset.ex);
      const abrir = (e) => { if (e.target.closest('button')) return; detalheExcecao(it); };
      div.onclick = abrir;
      div.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('button')) { e.preventDefault(); detalheExcecao(it); } };
    });
    alvo.querySelectorAll('[data-conferir]').forEach(b => b.onclick = () => marcarConferida(lista.find(i => i.chave === b.dataset.conferir), b));
    alvo.querySelectorAll('[data-selar]').forEach(b => b.onclick = async () => {
      if (!(await confirmarNaTela({ titulo: 'Selar este turno sem contagem?', texto: 'O turno é selado com a conta do servidor, sem contagem da gaveta. As vendas dele passam a contar no relatório Dinheiro.', confirmar: 'Sim, selar sem contagem' }))) return;
      b.disabled = true;
      try { const r = await apiPdv({ acao: 'selarSemContagem', turnoId: b.dataset.selar }); showToast(`Turno selado: ${reais(r.faturamentoCentavos)} de vendas.`); buscar(); }
      catch (err) { b.disabled = false; showToast(err.message); }
    });
    alvo.querySelectorAll('[data-devolver-cliente]').forEach(b => b.onclick = async () => {
      const saldo = Number(b.dataset.valor) || 0;
      const cartao = b.dataset.tipo === 'cartao_cancelado';
      const v = await pedirTextoNaTela({ titulo: cartao ? 'Devolver no cartão' : 'Marcar devolvido',
        dica: cartao ? `Quanto devolver no cartão do cliente (R$)? Saldo: ${reais(saldo)}. Pode ser em partes; o Mercado Pago devolve ao mesmo cartão.`
          : `Quanto você devolveu ao cliente (R$)? Saldo: ${reais(saldo)}. Faça a devolução no app do banco antes de marcar. Pode ser em partes.`,
        confirmar: 'Continuar', minimo: 1, valor: (saldo / 100).toFixed(2).replace('.', ',') });
      if (v == null) return;
      const centavos = Math.round(Number(String(v).replace(/\./g, '').replace(',', '.')) * 100);
      if (!(centavos > 0) || centavos > saldo) return showToast(`Valor inválido. O saldo é ${reais(saldo)}.`);
      const obs = cartao ? '' : ((await pedirTextoNaTela({ titulo: 'Observação', dica: 'Observação (opcional, ex.: comprovante, data):', confirmar: 'Marcar devolvido', minimo: 0 })) || '');
      b.disabled = true;
      try {
        const r = await apiPdv({ acao: 'devolucaoCliente', pedidoId: b.dataset.devolverCliente, tipo: b.dataset.tipo, valorCentavos: centavos, obs });
        showToast(r.saldoCentavos > 0 ? `Devolução anotada. Ainda falta devolver ${reais(r.saldoCentavos)}.` : 'Devolução completa: saldo zerado.', 6000);
        buscar();
      } catch (err) { b.disabled = false; showToast(err.message, 7000); }
    });
    alvo.querySelectorAll('[data-aceitar-diferenca]').forEach(b => b.onclick = async () => {
      if (!(await confirmarNaTela({ titulo: 'Aceitar a diferença?', texto: 'Aceitar o Pix pago a menos e liberar o pedido como pago? A diferença fica registrada.', confirmar: 'Sim, aceitar a diferença' }))) return;
      b.disabled = true;
      try { await apiPdv({ acao: 'resolverPixDivergente', pedidoId: b.dataset.aceitarDiferenca, modo: 'aceitar' }); showToast('Diferença aceita: pedido liberado como pago.'); buscar(); }
      catch (err) { b.disabled = false; showToast(err.message, 7000); }
    });
    alvo.querySelectorAll('[data-devolver-tudo]').forEach(b => b.onclick = async () => {
      const valor = reais(Number(b.dataset.valor) || 0);
      if (!(await confirmarNaTela({ titulo: 'Devolver o Pix inteiro?', texto: `Você já devolveu ${valor} ao cliente pelo banco? O pedido será cancelado e a diferença sai da fila.`, confirmar: 'Sim, já devolvi' }))) return;
      b.disabled = true;
      try { await apiPdv({ acao: 'resolverPixDivergente', pedidoId: b.dataset.devolverTudo, modo: 'devolver_tudo' }); showToast('Devolução anotada e pedido cancelado.'); buscar(); }
      catch (err) { b.disabled = false; showToast(err.message, 7000); }
    });
  }
  async function marcarConferida(it, b) {
    if (!it) return;
    if (it.conferida) {
      if (!(await confirmarNaTela({ titulo: 'Reabrir esta exceção?', texto: 'Ela volta para as pendentes. O histórico de quem conferiu continua guardado.', confirmar: 'Sim, reabrir' }))) return;
      b.disabled = true;
      try { await apiPdv({ acao: 'excecaoConferida', chave: it.chave, tipo: it.k, modo: 'reabrir' }); showToast('Exceção reaberta.'); buscar(); }
      catch (err) { b.disabled = false; showToast(err.message, 7000); }
      return;
    }
    const acaoNomeada = await pedirTextoNaTela({ titulo: '✔ Já conferi', dica: 'O que você conferiu ou fez? (ex.: falei com quem fechou e conferi a gaveta)', confirmar: 'Marcar como conferida' });
    if (!acaoNomeada) return;
    b.disabled = true;
    try {
      const r = await apiPdv({ acao: 'excecaoConferida', chave: it.chave, tipo: it.k, acaoNomeada });
      if (dados) { dados.conferidas = dados.conferidas || {}; dados.conferidas[it.chave] = { porNome: r.porNome, emMs: r.emMs, acaoNomeada: r.acaoNomeada }; }
      showToast('✔ Conferida e guardada no histórico. Ela continua na lista como conferida.', 6000);
      render();
    } catch (err) { b.disabled = false; showToast(err.message, 7000); }
  }
  function detalheExcecao(it) {
    if (!it) return;
    const x = it.x;
    const rotulo = { pedido: 'Pedido', terminalId: 'Caixa', numeroTurno: 'Turno', operador: 'Quem', por: 'Quem', emMs: 'Quando', canceladoEmMs: 'Cancelado em', totalCentavos: 'Total', valorCentavos: 'Valor', saldoCentavos: 'Saldo a devolver', devidoCentavos: 'Devido', devolvidoCentavos: 'Já devolvido', diferencaCentavos: 'Diferença no caixa', esperadoCentavos: 'Esperado', informadoCentavos: 'Informado na abertura', descontoCentavos: 'Desconto', consumoCentavos: 'Consumo interno', cobradoCentavos: 'Cobrado', cardapioCentavos: 'Preço do cardápio', motivo: 'Motivo', descricao: 'Descrição', obs: 'Observação', tipo: 'Tipo', rotulo: 'O que é', item: 'Item', codigo: 'Vale-troca', erro: 'Erro', comPin: 'Com PIN do supervisor', comAutorizacao: 'Com PIN/dono', estornado: 'Estornado', emRota: 'Estava em rota', divergenteServidor: 'Conta do aparelho diferente do servidor', supervisor: 'Quem autorizou a diferença', dentroTolerancia: 'Dentro da tolerância', contagemMudou: 'Contagem mudou', cartaoPix: 'Cartão e Pix contados', diferencas: 'Diferenças aparelho × servidor', divergencias: 'Divergências da venda', de: 'De', para: 'Para', final: 'Cartão final', aberto: 'Caixa ainda aberto', semMotivo: 'Sem motivo informado', alta: 'Valor alto' };
    const valor = (k, v) => v === null || v === undefined || v === '' ? '—'
      : typeof v === 'boolean' ? (v ? 'sim' : 'não')
      : k === 'emMs' || k === 'canceladoEmMs' ? quando(v)
      : k === 'diferencaCentavos' ? (v > 0 ? `sobrou ${reais(v)} (a mais na gaveta)` : v < 0 ? `faltou ${reais(-v)} (a menos na gaveta)` : 'bateu')
      : /Centavos$/.test(k) && Number.isFinite(Number(v)) ? reais(Number(v))
      : Array.isArray(v) ? v.map(i => typeof i === 'object' ? Object.entries(i).map(([a, b]) => `${rotulo[a] || traduzirCru(a)}: ${valor(a, b)}`).join(', ') : traduzirCru(i)).join(' · ')
      : typeof v === 'object' ? Object.entries(v).map(([a, b]) => `${rotulo[a] || traduzirCru(a)}: ${valor(a, b)}`).join(' · ')
      : traduzirCru(v);
    const linhas = Object.entries(x).filter(([k, v]) => v !== null && v !== undefined && v !== '' && !['pedidoId', 'turnoId', 'chave', 'valorPagoCentavos', 'reforcoVenda', 'semRegistro', 'origem', 'autorizadoPor', 'supervisorGerente', 'vezes', 'pagoCentavos', 'diferencas', 'divergenteServidor'].includes(k))
      .map(([k, v]) => `<div class="au-det-linha"><span>${esc(rotulo[k] || traduzirCru(k))}</span><strong>${esc(String(valor(k, v)))}</strong></div>`).join('');
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.innerHTML = `<div class="card gc-form au-detalhe" role="dialog" aria-modal="true" aria-label="Detalhe da exceção">
      <h3>${esc(it.titulo)}</h3>
      <p>${it.fmt(x)}</p>
      ${it.conferida ? `<p class="gc-dica">✔ Conferido por ${esc(String(it.conferida.porNome || 'dono').split(/\s+/)[0])} · ${quando(it.conferida.emMs)}${it.conferida.acaoNomeada ? ` · “${escCru(it.conferida.acaoNomeada)}”` : ''}</p>` : ''}
      ${linhas}
      <div class="au-acoes">
        ${x.chave ? '<button type="button" class="btn-outline-sm" data-ver-fechamento>🧾 Ver o fechamento</button>' : ''}
        <button type="button" class="btn-outline-sm" data-ver-auditoria>📜 Ver na auditoria</button>
        <button type="button" class="btn-outline-sm" data-ver-caixas>🔒 Ver os caixas</button>
        <button type="button" class="btn-primary" data-conferir-det>${it.conferida ? '↩ Reabrir' : '✔ Já conferi'}</button>
        <button type="button" class="btn-outline-sm" data-fechar-det>Fechar</button>
      </div>
    </div>`;
    document.body.appendChild(ov);
    const fechar = () => ov.remove();
    ov.querySelector('[data-fechar-det]').onclick = fechar;
    ov.onclick = (e) => { if (e.target === ov) fechar(); };
    ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
    ov.querySelector('[data-conferir-det]').onclick = (e) => { fechar(); marcarConferida(it, e.target); };
    const verFech = ov.querySelector('[data-ver-fechamento]');
    if (verFech) verFech.onclick = async () => { fechar(); (await import('./indicadores.js')).abrirFechamentoSelado(x.chave); };
    ov.querySelector('[data-ver-auditoria]').onclick = () => {
      fechar();
      auditoria(box, { buscaInicial: x.pedido ? String(x.pedido) : pessoaDe(x) });
      box.insertAdjacentHTML('afterbegin', '<p><button type="button" class="btn-outline-sm" data-voltar-excecoes>← Voltar às exceções</button></p>');
      box.querySelector('[data-voltar-excecoes]').onclick = () => excecoes(box);
    };
    ov.querySelector('[data-ver-caixas]').onclick = () => {
      fechar();
      fechamentoGeral(box);
      box.insertAdjacentHTML('afterbegin', '<p><button type="button" class="btn-outline-sm" data-voltar-excecoes>← Voltar às exceções</button></p>');
      box.querySelector('[data-voltar-excecoes]').onclick = () => excecoes(box);
    };
    ov.querySelector('[data-fechar-det]').focus();
  }
  async function buscar() {
    const f = filtros();
    const de = new Date(f.de + 'T00:00:00');
    const ateDia = new Date(f.ate + 'T00:00:00');
    if (isNaN(de) || isNaN(ateDia) || de > ateDia) { el('[data-aviso]').textContent = 'Período inválido: a data inicial está depois da final. Ajuste as datas que a lista atualiza sozinha.'; return; }
    if (ateDia - de > 61 * 86400000) { el('[data-aviso]').textContent = 'Escolha no máximo 62 dias. Ajuste as datas que a lista atualiza sozinha.'; return; }
    carregando = true; render();
    const minhaSeq = ++seqBusca;
    try {
      // ateMs = virada do dia seguinte: o dia final entra inteiro, até 23:59
      const resposta = await apiPdv({ acao: 'excecoes', deMs: de.getTime(), ateMs: ateDia.getTime() + 86400000 });
      if (minhaSeq !== seqBusca) return; // resposta antiga não sobrescreve o período novo
      dados = resposta;
      popularFiltros();
    } catch (err) { if (minhaSeq !== seqBusca) return; dados = null; el('[data-lista]').innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; }
    carregando = false; render();
  }
  const buscarLogo = () => { clearTimeout(timer); timer = setTimeout(buscar, 250); };
  ['[data-de]', '[data-ate]'].forEach(sel => el(sel).onchange = () => { box.querySelectorAll('[data-atalho]').forEach(b => b.classList.remove('ativo')); buscarLogo(); });
  ['[data-tipo]', '[data-quem]', '[data-mostrar-conferidas]'].forEach(sel => el(sel).onchange = render);
  el('[data-busca]').oninput = () => { clearTimeout(timer); timer = setTimeout(render, 200); };
  box.querySelectorAll('[data-atalho]').forEach(b => b.onclick = () => {
    box.querySelectorAll('[data-atalho]').forEach(x => x.classList.toggle('ativo', x === b));
    const h = new Date();
    el('[data-ate]').value = iso(h);
    el('[data-tipo]').value = ''; el('[data-quem]').value = ''; el('[data-busca]').value = '';
    el('[data-de]').value = b.dataset.atalho === 'hoje' ? iso(h)
      : b.dataset.atalho === 'mes' ? iso(new Date(h.getFullYear(), h.getMonth(), 1))
      : iso(new Date(h.getTime() - 6 * 86400000));
    buscar();
  });
  buscar();
}

// ===================== Planilhas do mês (CSV com acentos certos no Excel) =====================
function planilhas(box) {
  const h = new Date();
  const mesAtual = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
  box.innerHTML = `
    <label>Mês<input type="month" data-mes value="${mesAtual}" max="${mesAtual}" /></label>
    <div style="display:flex; gap:8px; flex-wrap:wrap; margin:10px 0;">
      <button type="button" class="btn-primary" data-vendas>📥 Vendas do mês</button>
      <button type="button" class="btn-outline-sm" data-logs>📥 Auditoria do mês${lojaTemPro() ? '' : ' 🔒'}</button>
    </div>
    <p class="gc-dica">Abre no Excel ou no Google Planilhas. As vendas trazem o recibo (CX1-000123), o caixa, o operador, a forma de pagamento e, quando você cadastrou o custo do produto, o lucro bruto de cada venda.</p>
    <p class="gc-dica" data-status></p>`;
  const periodo = () => {
    const [a, m] = box.querySelector('[data-mes]').value.split('-').map(Number);
    if (!a || !m) return null;
    return { de: new Date(a, m - 1, 1), ate: new Date(a, m, 1), nome: `${a}-${String(m).padStart(2, '0')}` };
  };
  const status = box.querySelector('[data-status]');
  box.querySelector('[data-vendas]').onclick = async (e) => {
    const p = periodo(); if (!p) return showToast('Escolha o mês.');
    e.target.disabled = true; status.textContent = 'Juntando as vendas...';
    try {
      const s = await getDocs(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('criadoEm', '>=', Timestamp.fromDate(p.de)), where('criadoEm', '<', Timestamp.fromDate(p.ate))));
      const pedidos = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.criadoEm?.toMillis?.() || 0) - (b.criadoEm?.toMillis?.() || 0));
      baixarCsv(`vendas-${p.nome}.csv`, linhasVendasCsv(pedidos));
      status.textContent = `✅ ${pedidos.length} pedido(s) no arquivo.`;
    } catch (err) { console.error(err); status.textContent = 'Não foi possível juntar as vendas agora.'; }
    e.target.disabled = false;
  };
  box.querySelector('[data-logs]').onclick = async (e) => {
    if (!exigirPro('A auditoria')) return;
    const p = periodo(); if (!p) return showToast('Escolha o mês.');
    e.target.disabled = true; status.textContent = 'Juntando a auditoria...';
    try {
      // Em pedaços de ~1 semana (o servidor devolve até 1000 por vez)
      const todos = [];
      for (let ini = p.de.getTime(); ini < p.ate.getTime(); ini += 7 * 86400000) {
        const d = await apiPdv({ acao: 'logs', deMs: ini, ateMs: Math.min(p.ate.getTime(), ini + 7 * 86400000) });
        todos.push(...(d.logs || []));
      }
      todos.sort((a, b) => String(a.criadoEm).localeCompare(String(b.criadoEm)));
      baixarCsv(`auditoria-${p.nome}.csv`, linhasLogsCsv(todos));
      status.textContent = `✅ ${todos.length} registro(s) no arquivo.`;
    } catch (err) { status.textContent = err.message; }
    e.target.disabled = false;
  };
}

const num = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
function linhasVendasCsv(pedidos) {
  const cab = ['Data', 'Hora', 'Recibo', 'Pedido', 'Caixa', 'Operador', 'Canal', 'Origem', 'Status', 'Forma de pagamento', 'Itens', 'Subtotal', 'Desconto', 'Acréscimo', 'Entrega', 'Total', 'Consumo interno', 'Vale-troca usado', 'Devolvido', 'Custo dos itens', 'Lucro bruto'];
  const linhas = pedidos.map(p => {
    const d = p.criadoEm?.toDate ? p.criadoEm.toDate() : null;
    const formas = partesDoPagamento(p).map(x => `${x.forma} ${num(x.valorCentavos)}`).join(' + ');
    const custo = p.custoTotalItensCentavos != null ? Number(p.custoTotalItensCentavos) : null;
    const valido = p.status === 'concluido';
    const liquido = (Number(p.totalCentavos) || 0) - (Number(p.freteCentavos) || 0) - (Number(p.consumoInternoCentavos) || 0) - (Number(p.devolvidoCentavos) || 0);
    return [d ? d.toLocaleDateString('pt-BR') : '', d ? d.toLocaleTimeString('pt-BR') : '', p.codigoRecibo || '', p.numeroPedido || '', p.terminalId || p.recebidoNoTerminal || '',
      String(p.operadorNome || '').split(/\s+/)[0], p.canal || '', p.origem || '', p.status || '', formas,
      (p.itens || []).map(i => `${i.quantidade}x ${i.nome}`).join(' | '),
      num(p.subtotalCentavos), num(p.descontoCentavos), num(p.acrescimoCentavos), num(p.freteCentavos), num(p.totalCentavos),
      num(p.consumoInternoCentavos), num(p.valeTrocaAbatidoCentavos), num(p.devolvidoCentavos),
      custo === null ? '' : num(custo), custo === null || !valido ? '' : num(liquido - custo)];
  });
  return [cab, ...linhas];
}
function linhasLogsCsv(logs) {
  const cab = ['Data e hora', 'Ação', 'Caixa', 'Operador', 'Papel', 'Autorizado por', 'Detalhes', 'Turno'];
  return [cab, ...logs.map(l => {
    const acao = acaoLog(l);
    return [l.criadoEm ? new Date(l.criadoEm).toLocaleString('pt-BR') : '', nomeAcao(acao), l.terminalId || '', l.operadorNome || '', l.papel || '', l.autorizadoPorSupervisor || '', resumoDetalhes(acao, l.detalhes || {}), l.turnoId || ''];
  })];
}
// ";" separa as colunas (Excel em português); BOM no começo para os acentos saírem certos
function baixarCsv(nome, linhas) {
  const cel = (v) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s) && !/^-\d+(,\d+)?$/.test(s)) s = `'${s}`; return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const texto = '﻿' + linhas.map(l => l.map(cel).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ===================== Configuração dos caixas (terminais) =====================
async function terminais(box) {
  box.innerHTML = '<p class="gc-dica">Carregando...</p>';
  let lista;
  try { lista = (await apiPdv({ acao: 'terminais' })).terminais || []; }
  catch (err) { box.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; return; }
  box.innerHTML = `
    <p class="cfg-dica-box">Cada aparelho que abre o PDV vira um caixa (CX1, CX2...). O <strong>CX1</strong> é o caixa principal: é o mesmo caixa do painel e recebe os pedidos do site. Caixa sem gaveta não aceita dinheiro.</p>
    ${lista.length ? lista.map(t => `
      <div class="pa-turno pa-terminal" data-t="${esc(t.id)}">
        <div class="eq-topo"><span class="eq-avatar" aria-hidden="true">🖥</span><div class="eq-quem"><strong>${esc(t.id)}${t.principal ? ' · principal' : ''}</strong><small>${t.ultimoRecibo ? `último recibo ${esc(t.id)}-${String(t.ultimoRecibo).padStart(6, '0')}` : 'sem vendas'}${t.operadorAtivoNome ? ` · agora: ${esc(String(t.operadorAtivoNome).split(/\s+/)[0])}` : ''}</small></div></div>
        <label class="cfg-rot">Nome<input data-nome maxlength="40" value="${esc(t.nome)}" /></label>
        ${chaveCfg('', t.possuiGavetaDinheiro, '💵 Tem gaveta de dinheiro', 'Sem gaveta, este caixa não aceita dinheiro.', 'data-gaveta')}
        ${chaveCfg('', t.exigirPinRemoverItem, '🔐 PIN para tirar item da venda', 'Pede o PIN do supervisor antes de tirar um item.', 'data-pinitem')}
        <button type="button" class="btn-primary" data-salvar style="margin-top:8px; min-height:44px;">💾 Salvar ${esc(t.id)}</button>
      </div>`).join('') : '<p class="cfg-dica-box">Nenhum caixa ainda. Abra o PDV (🧾 Pedido Balcão) no aparelho do caixa: ele vira o Caixa 01.</p>'}`;
  box.querySelectorAll('[data-t]').forEach(el => {
    el.querySelector('[data-salvar]').onclick = async (e) => {
      e.target.disabled = true;
      try {
        await apiPdv({ acao: 'configTerminal', terminalId: el.dataset.t, nome: el.querySelector('[data-nome]').value, possuiGavetaDinheiro: el.querySelector('[data-gaveta]').checked, exigirPinRemoverItem: el.querySelector('[data-pinitem]').checked });
        showToast(`${el.dataset.t} salvo. Vale na próxima vez que o caixa abrir o PDV.`, 5000);
      } catch (err) { showToast(err.message, 5000); }
      e.target.disabled = false;
    };
  });
}
