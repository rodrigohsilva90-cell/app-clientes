// Caixa por turno: abrir (com fundo de troco), acompanhar e fechar com resumo.
// O turno não depende do relógio (um turno das 18h às 02h fica inteiro).
// Estado atual: lojas/{lojaId}/publico/estado  |  Histórico: lojas/{lojaId}/turnos/{turnoId}
import { db, auth, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { calcularRepasse } from './frete.js';
import { abrirTrocoMotoboy } from './troco-motoboy.js';
import {
  doc, setDoc, updateDoc, getDoc, collection, query, where, getDocs, onSnapshot, serverTimestamp, arrayUnion, Timestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const NOMES_PAGAMENTO = { dinheiro: 'Dinheiro', cartao: 'Cartão', cartao_entrega: 'Cartão', debito: 'Débito', credito: 'Crédito', pix: 'Pix', consumo: 'Consumo interno', vale: 'Vale-troca', balcao: 'Balcão (antigo)' };
// Quanto entrou em cada forma: venda com pagamento misto (PDV) se divide; as outras usam a forma única do pedido
export function partesDoPagamento(p) {
  if (Array.isArray(p.pagamentos) && p.pagamentos.length) return p.pagamentos.map(x => ({ forma: x.forma, valorCentavos: Number(x.valorCentavos) || 0 }));
  return [{ forma: p.formaPagamento, valorCentavos: Number(p.totalCentavos) || 0 }];
}

const reaisParaCentavos = (t) => {
  let s = String(t ?? '').replace(/R\$|\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

const refEstado = () => doc(db, 'lojas', AppState.lojaId, 'publico', 'estado');

export function escutarEstadoCaixa(callback) {
  return onSnapshot(refEstado(),
    (snap) => callback(snap.exists() ? snap.data() : { caixaAberto: false }),
    (err) => { console.error(err); callback({ caixaAberto: false, erro: true }); });
}

// fundoTrocoCentavos/terminalId vêm do PDV quando abre sem internet (o valor já foi perguntado lá)
export async function abrirCaixa({ fundoTrocoCentavos = null, terminalId = null } = {}) {
  if (fundoTrocoCentavos === null) {
    const texto = prompt('Abrir caixa\n\nQuanto há de dinheiro no caixa para troco? (R$)', '0,00');
    if (texto === null) return false;
    fundoTrocoCentavos = reaisParaCentavos(texto);
    if (fundoTrocoCentavos === null) { showToast('Valor inválido. Use o formato 50,00.'); return false; }
  }
  try {
    // Número do turno (Turno #01, #02...): segue a contagem guardada no estado da loja
    let numeroTurno = 1;
    try { const e = await getDoc(refEstado()); numeroTurno = (Number(e.exists() && e.data().ultimoNumeroTurno) || 0) + 1; } catch (_) {}
    const turno = doc(collection(db, 'lojas', AppState.lojaId, 'turnos'));
    const gravando = Promise.all([
      setDoc(turno, {
        status: 'aberto',
        abertoEm: serverTimestamp(),
        abertoPor: auth.currentUser?.uid || null,
        fundoTrocoCentavos,
        numeroTurno,
        ...(terminalId ? { terminalId, operadorId: auth.currentUser?.uid || null } : {})
      }),
      setDoc(refEstado(), { caixaAberto: true, turnoId: turno.id, abertoEm: serverTimestamp(), fundoTrocoCentavos, numeroTurno, ultimoNumeroTurno: numeroTurno }, { merge: true })
    ]);
    // Sem internet o Firestore guarda no aparelho e sobe depois: não fica esperando a resposta
    if (navigator.onLine) await gravando; else gravando.catch(err => console.error('abrir caixa offline', err));
    showToast('Caixa aberto! Bom turno.');
    return true;
  } catch (err) {
    console.error(err);
    showToast(err.code === 'permission-denied' ? 'Sem permissão para abrir o caixa (atualize as regras do Firestore).' : 'Erro ao abrir o caixa.');
    return false;
  }
}

// Despesa (gás, gelo, troco pago a fornecedor...) ou sangria (dinheiro retirado da gaveta) no turno aberto
export function lancarMovimento(estado, { aoLancar = null, aoTransferir = null } = {}) {
  if (!estado?.caixaAberto || !estado.turnoId) { showToast('Abra o caixa primeiro.'); return; }
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.innerHTML = `
    <div class="card gc-form" style="max-width:400px; width:100%; margin:0;">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h3>💸 Despesa, sangria ou suprimento</h3><button class="btn-outline-sm" type="button" data-fechar>✕</button>
      </div>
      <div class="rl-periodos" style="margin:8px 0;">
        <button type="button" class="rl-chip ativo" data-tipo="despesa">🧾 Despesa</button>
        <button type="button" class="rl-chip" data-tipo="sangria">💵 Sangria</button>
        <button type="button" class="rl-chip" data-tipo="suprimento">➕ Suprimento</button>
        <button type="button" class="rl-chip" data-troco-motoboy>🛵 Troco ao motoboy</button>
        ${aoTransferir ? '<button type="button" class="rl-chip" data-transferir>🔁 Para outro caixa</button>' : ''}
      </div>
      <p class="gc-dica" data-explica>Algo que foi pago com o dinheiro da gaveta (gás, gelo, embalagem...).</p>
      <label>Valor (R$)<input type="text" inputmode="decimal" data-valor placeholder="0,00"/></label>
      <label>O que foi?<input type="text" maxlength="80" data-desc placeholder="Ex.: botijão de gás"/></label>
      <button class="btn-primary" type="button" data-salvar style="margin-top:10px;">Lançar</button>
    </div>`;
  document.body.appendChild(overlay);
  const $ = (q) => overlay.querySelector(q);
  let tipo = 'despesa';
  $('[data-fechar]').onclick = () => overlay.remove();
  if (aoTransferir) $('[data-transferir]').onclick = () => { overlay.remove(); aoTransferir(); };
  $('[data-troco-motoboy]').onclick = () => { overlay.remove(); abrirTrocoMotoboy({ turnoId: estado.turnoId, terminalId: estado.terminalId || null }); };
  overlay.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => {
    tipo = b.dataset.tipo;
    overlay.querySelectorAll('[data-tipo]').forEach(x => x.classList.toggle('ativo', x === b));
    $('[data-explica]').textContent = tipo === 'sangria' ? 'Dinheiro tirado da gaveta para guardar (cofre, banco, dono levou).' : tipo === 'suprimento' ? 'Dinheiro colocado na gaveta durante o turno (reforço de troco).' : 'Algo que foi pago com o dinheiro da gaveta (gás, gelo, embalagem...).';
    $('[data-desc]').placeholder = tipo === 'sangria' ? 'Ex.: levado para o cofre' : tipo === 'suprimento' ? 'Ex.: troco trazido pelo dono' : 'Ex.: botijão de gás';
  });
  $('[data-salvar]').onclick = async (e) => {
    const valorCentavos = reaisParaCentavos($('[data-valor]').value);
    const descricao = $('[data-desc]').value.trim().slice(0, 80);
    if (!valorCentavos) { showToast('Informe o valor. Ex.: 25,00'); return; }
    if (!descricao) { showToast('Escreva o que foi.'); return; }
    e.target.disabled = true;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId, 'turnos', estado.turnoId), {
        movimentos: arrayUnion({ tipo, valorCentavos, descricao, em: Timestamp.now(), por: auth.currentUser?.uid || null })
      });
      overlay.remove();
      if (aoLancar) { try { aoLancar(tipo, valorCentavos, descricao); } catch (_) {} }
      showToast(tipo === 'sangria' ? 'Sangria lançada.' : tipo === 'suprimento' ? 'Suprimento lançado.' : 'Despesa lançada.');
    } catch (err) {
      console.error(err);
      e.target.disabled = false;
      showToast('Não foi possível lançar agora.');
    }
  };
}

function calcularResumo(pedidos, estado) {
  const r = {
    quantidade: 0, totalCentavos: 0, freteCentavos: 0,
    porPagamento: {}, porCanal: { vitrine: 0, balcao: 0 },
    cancelados: 0, ocorrencias: 0, emAberto: 0, retiradas: 0, entregas: 0
  };
  for (const p of pedidos) {
    if (p.status === 'aguardando_pagamento') continue; // Pix ainda não pago não é venda
    if (p.status === 'cancelado') { r.cancelados++; continue; }
    if (p.status === 'ocorrencia') { r.ocorrencias++; continue; }
    if (['novo', 'preparo', 'entrega'].includes(p.status)) r.emAberto++;
    r.quantidade++;
    r.totalCentavos += Number(p.totalCentavos) || 0;
    r.freteCentavos += Number(p.freteCentavos) || 0;
    for (const parte of partesDoPagamento(p)) {
      const forma = NOMES_PAGAMENTO[parte.forma] || parte.forma || 'Outro';
      r.porPagamento[forma] = (r.porPagamento[forma] || 0) + parte.valorCentavos;
      if (parte.forma === 'consumo') r.consumoInternoCentavos = (r.consumoInternoCentavos || 0) + parte.valorCentavos;
    }
    if (p.canal === 'vitrine') r.porCanal.vitrine++; else r.porCanal.balcao++;
    if (p.tipoEntrega === 'retirada') r.retiradas++; else r.entregas++;
  }
  r.totalCentavos -= r.consumoInternoCentavos || 0; // consumo interno/cortesia não é faturamento
  r.ticketMedioCentavos = r.quantidade ? Math.round(r.totalCentavos / r.quantidade) : 0;
  r.fundoTrocoCentavos = Number(estado.fundoTrocoCentavos) || 0;
  const movs = Array.isArray(estado.movimentos) ? estado.movimentos : [];
  r.despesasCentavos = movs.filter(m => m.tipo === 'despesa').reduce((a, m) => a + (Number(m.valorCentavos) || 0), 0);
  r.sangriasCentavos = movs.filter(m => m.tipo === 'sangria').reduce((a, m) => a + (Number(m.valorCentavos) || 0), 0);
  r.suprimentosCentavos = movs.filter(m => m.tipo === 'suprimento').reduce((a, m) => a + (Number(m.valorCentavos) || 0), 0);
  r.movimentos = movs.map(m => ({ tipo: m.tipo, valorCentavos: Number(m.valorCentavos) || 0, descricao: String(m.descricao || ''), status: m.status || null, motoboyNome: m.motoboyNome || '' }));
  // Dinheiro de entrega feita pelo motoboy do app fica com ele até o acerto: não está na gaveta ainda.
  // Quando o acerto é confirmado, entra aqui como movimento (entrada_motoboy / saida_motoboy).
  const dinheiroComMotoboy = (p) => p.motoboyId && p.formaPagamento === 'dinheiro' && p.pagamentoStatus !== 'aprovado' && !['cancelado', 'ocorrencia'].includes(p.status);
  const soma = (tipo) => movs.filter(m => m.tipo === tipo).reduce((a, m) => a + (Number(m.valorCentavos) || 0), 0);
  r.dinheiroBalcaoCentavos = (r.porPagamento.Dinheiro || 0) - pedidos.filter(dinheiroComMotoboy).reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0);
  r.dinheiroPendenteMotoboyCentavos = pedidos.filter(p => dinheiroComMotoboy(p) && !p.acertoId).reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0);
  r.motoboyEntradaCentavos = soma('entrada_motoboy') + soma('troco_motoboy_volta');
  // Troco enviado ao motoboy e ainda na rua: sai da gaveta "em trânsito" (não é furo de caixa) e volta no acerto dele
  r.trocoTransitoCentavos = movs.filter(m => m.tipo === 'troco_motoboy' && m.status === 'em_transito').reduce((a, m) => a + (Number(m.valorCentavos) || 0), 0);
  r.motoboySaidaCentavos = soma('saida_motoboy') + soma('troco_motoboy') - r.trocoTransitoCentavos;
  // Dinheiro passado de um caixa para outro (troco)
  r.transferidoEntradaCentavos = soma('transferencia_entrada');
  r.transferidoSaidaCentavos = soma('transferencia_saida');
  r.dinheiroEsperadoCentavos = r.fundoTrocoCentavos + r.dinheiroBalcaoCentavos - r.despesasCentavos - r.sangriasCentavos + r.suprimentosCentavos
    + r.motoboyEntradaCentavos - r.motoboySaidaCentavos - r.trocoTransitoCentavos + r.transferidoEntradaCentavos - r.transferidoSaidaCentavos;
  // Repasse das corridas dos motoboys deste turno (o que a loja paga por entrega)
  const rep = AppState.lojaDados && AppState.lojaDados.repasse;
  r.corridasMotoboyCentavos = pedidos.filter(p => p.motoboyId && p.status === 'concluido')
    .reduce((a, p) => a + (p.repasseMotoboyCentavos != null ? Number(p.repasseMotoboyCentavos) || 0 : calcularRepasse(rep, p, AppState.lojaDados)), 0);
  return r;
}

// Linha do extrato do caixa. Troco do motoboy: "Troco em trânsito — Nome: −R$ 50,00" até o acerto; depois "devolvido".
const SAIDAS = new Set(['sangria', 'despesa', 'troco_motoboy', 'saida_motoboy', 'transferencia_saida']);
function textoMovimento(m) {
  if (m.tipo === 'troco_motoboy' && m.status === 'em_transito') return `🛵 ${esc(m.descricao || `Troco em trânsito — ${m.motoboyNome}`)}`;
  if (m.tipo === 'troco_motoboy' && m.status === 'devolvido') return `🛵 Troco (saiu e voltou no acerto) — ${esc(m.motoboyNome || m.descricao)}`;
  const nome = ({ sangria: '💵 Sangria', despesa: '🧾 Despesa', troco_motoboy: '🛵 Troco entregue', troco_motoboy_volta: '🛵 Troco devolvido', suprimento: '➕ Suprimento', entrada_motoboy: '🛵 Acerto (entrou)', saida_motoboy: '🛵 Pagamento motoboy', transferencia_entrada: '🔁 Veio de outro caixa', transferencia_saida: '🔁 Foi para outro caixa' })[m.tipo] || esc(m.tipo);
  return `${nome}: ${esc(m.descricao)}`;
}

function htmlResumo(r, estado, paraImpressao = false) {
  const linha = (a, b) => paraImpressao ? `${a}: ${b}<br/>` : `<div class="tr-linha"><span>${a}</span><strong>${b}</strong></div>`;
  const abertoEm = estado.abertoEm?.toDate ? estado.abertoEm.toDate().toLocaleString('pt-BR') : '-';
  return `
    ${linha('Aberto em', esc(abertoEm))}
    ${linha('Fechado em', new Date().toLocaleString('pt-BR'))}
    ${paraImpressao ? '<br/>' : '<hr/>'}
    ${linha('Pedidos válidos', r.quantidade)}
    ${linha('Faturamento', formatarCentavos(r.totalCentavos))}
    ${linha('Ticket médio', formatarCentavos(r.ticketMedioCentavos))}
    ${linha('Taxas de entrega', formatarCentavos(r.freteCentavos))}
    ${linha('Entregas / Retiradas', `${r.entregas} / ${r.retiradas}`)}
    ${linha('Pelo site / No balcão', `${r.porCanal.vitrine} / ${r.porCanal.balcao}`)}
    ${paraImpressao ? '<br/>' : '<hr/>'}
    ${Object.entries(r.porPagamento).map(([forma, v]) => linha(esc(forma), formatarCentavos(v))).join('') || linha('Vendas', 'nenhuma')}
    ${paraImpressao ? '<br/>' : '<hr/>'}
    ${linha('Fundo de troco', formatarCentavos(r.fundoTrocoCentavos))}
    ${r.despesasCentavos ? linha('Despesas pagas da gaveta', '− ' + formatarCentavos(r.despesasCentavos)) : ''}
    ${r.sangriasCentavos ? linha('Sangrias (dinheiro retirado)', '− ' + formatarCentavos(r.sangriasCentavos)) : ''}
    ${r.suprimentosCentavos ? linha('Suprimentos (dinheiro colocado)', '+ ' + formatarCentavos(r.suprimentosCentavos)) : ''}
    ${r.motoboyEntradaCentavos ? linha('Acertos dos motoboys (entrou na gaveta)', '+ ' + formatarCentavos(r.motoboyEntradaCentavos)) : ''}
    ${r.motoboySaidaCentavos ? linha('Troco/pagamento a motoboys (saiu da gaveta)', '− ' + formatarCentavos(r.motoboySaidaCentavos)) : ''}
    ${r.trocoTransitoCentavos ? linha('🛵 Troco em trânsito (com motoboys, volta no acerto)', '− ' + formatarCentavos(r.trocoTransitoCentavos)) : ''}
    ${r.transferidoEntradaCentavos ? linha('Veio de outro caixa', '+ ' + formatarCentavos(r.transferidoEntradaCentavos)) : ''}
    ${r.transferidoSaidaCentavos ? linha('Foi para outro caixa', '− ' + formatarCentavos(r.transferidoSaidaCentavos)) : ''}
    ${linha('Dinheiro esperado na gaveta', formatarCentavos(r.dinheiroEsperadoCentavos))}
    ${r.informadoDinheiroGavetaCentavos != null ? `${linha('Dinheiro contado na gaveta', formatarCentavos(r.informadoDinheiroGavetaCentavos))}${linha(r.diferencaDinheiroCentavos === 0 ? 'Diferença' : r.diferencaDinheiroCentavos > 0 ? 'Sobra' : 'Falta (quebra de caixa)', (r.diferencaDinheiroCentavos > 0 ? '+ ' : r.diferencaDinheiroCentavos < 0 ? '− ' : '') + formatarCentavos(Math.abs(r.diferencaDinheiroCentavos)))}` : ''}
    ${r.dinheiroPendenteMotoboyCentavos ? (paraImpressao ? linha('Ainda com motoboys (sem acerto)', formatarCentavos(r.dinheiroPendenteMotoboyCentavos)) : `<div class="tr-alerta">🛵 Motoboys ainda estão com ${formatarCentavos(r.dinheiroPendenteMotoboyCentavos)} em dinheiro de clientes. Faça o acerto em 🗺️ Motoboys → 💰 Hoje e acerto antes de fechar, para esse dinheiro entrar na gaveta.</div>`) : ''}
    ${linha('Cancelados', r.cancelados)}
    ${linha('Com ocorrência', r.ocorrencias)}
    ${r.movimentos.length ? (paraImpressao ? '<br/>' : '<hr/>') + r.movimentos.map(m => linha(textoMovimento(m), (SAIDAS.has(m.tipo) ? '−' : '+') + formatarCentavos(m.valorCentavos))).join('') : ''}
    ${r.lucro ? (paraImpressao ? '<br/>' : '<hr/>') + `
      ${linha('Faturamento', formatarCentavos(r.totalCentavos))}
      ${linha('− Corridas dos motoboys', formatarCentavos(r.lucro.corridasCentavos))}
      ${linha('− Diárias e bônus acertados', formatarCentavos(r.lucro.diariasBonusCentavos))}
      ${linha('− Despesas do turno', formatarCentavos(r.despesasCentavos))}
      ${linha('= Lucro operacional', formatarCentavos(r.lucro.lucroCentavos))}
      ${paraImpressao ? '' : '<p class="gc-dica">Antes de descontar o custo dos produtos (ingredientes, mercadoria). Diárias e bônus entram quando o acerto do motoboy é confirmado.</p>'}` : ''}
  `;
}

// Fechamento cego: a pessoa conta o dinheiro da gaveta ANTES de ver quanto deveria ter
function contarGaveta(emAberto) {
  return new Promise((resolver) => {
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay';
    overlay.innerHTML = `
      <form class="card" style="max-width:400px; width:100%; margin:0;" novalidate>
        <h3>🔒 Fechar caixa: contagem</h3>
        ${emAberto ? `<div class="tr-alerta">⚠️ Ainda há ${emAberto} pedido(s) em andamento neste turno.</div>` : ''}
        <p class="gc-dica" style="margin:8px 0;">Conte TODO o dinheiro da gaveta (notas e moedas, incluindo o troco) e digite o total. O sistema só mostra quanto deveria ter depois da contagem.</p>
        <label>Dinheiro contado (R$)<input name="valor" type="text" inputmode="decimal" placeholder="0,00" autocomplete="off" /></label>
        <button class="btn-primary" type="submit" style="margin-top:10px;">Conferir</button>
        <button class="btn-outline-sm" type="button" data-fechar style="width:100%; margin-top:8px;">Cancelar</button>
      </form>`;
    document.body.appendChild(overlay);
    const f = overlay.querySelector('form');
    f.valor.focus();
    const fim = (v) => { overlay.remove(); resolver(v); };
    overlay.querySelector('[data-fechar]').onclick = () => fim(null);
    f.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fim(null); } };
    f.onsubmit = (e) => {
      e.preventDefault();
      if (!f.valor.value.trim()) { showToast('Digite quanto contou (pode ser 0,00).'); return; }
      const v = reaisParaCentavos(f.valor.value);
      if (v === null) { showToast('Valor inválido. Use o formato 150,00.'); return; }
      fim(v);
    };
  });
}

// Opções do PDV: secundario (caixa extra: não mexe no estado da loja), filaPendente (vendas sem internet ainda no aparelho),
// pedirPin (supervisor), aoLog(acao, detalhes, autorizadoPor) e aoFechar(turnoId). Devolve true quando o caixa foi fechado.
export async function fecharCaixa(estado, opcoes = {}) {
  const { dono = false, secundario = false, filaPendente = 0, pedirPin = null, aoLog = null, aoFechar = null, aoPendencias = null } = opcoes;
  if (!estado?.turnoId) return false;
  if (filaPendente > 0) {
    showToast(`⚠️ ${filaPendente} venda(s) feitas sem internet ainda não subiram. Conecte a internet e espere enviar antes de fechar o caixa.`, 7000);
    return false;
  }
  let pedidos;
  try {
    const snap = await getDocs(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('turnoId', '==', estado.turnoId)));
    pedidos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const t = await getDoc(doc(db, 'lojas', AppState.lojaId, 'turnos', estado.turnoId));
    if (t.exists()) estado = { ...estado, movimentos: t.data().movimentos || [], motoboyTransferidoCentavos: Number(t.data().motoboyTransferidoCentavos) || 0, terminalId: estado.terminalId || t.data().terminalId || null };
  } catch (err) {
    console.error(err);
    showToast('Erro ao carregar os pedidos do turno.');
    return false;
  }
  const r = calcularResumo(pedidos, estado);
  if (estado.motoboyTransferidoCentavos) r.motoboyTransferidoCentavos = estado.motoboyTransferidoCentavos;
  // PDV: pedidos em andamento, dinheiro com motoboy ou corridas sem acerto travam o fechamento
  // (ou passam para outro caixa aberto / próximo turno com PIN). O servidor confere tudo.
  if (aoPendencias) {
    const escolha = await aoPendencias(r);
    if (escolha === 'transferido') return fecharCaixa(estado, opcoes);
    if (escolha !== 'motoboy_proximo' && escolha !== 'seguir') return false;
  }
  // Dinheiro ainda com motoboy: no PDV o fechamento fica travado até o acerto, ou passa para o próximo turno com PIN
  if (pedirPin && r.dinheiroPendenteMotoboyCentavos > 0 && !estado.motoboyTransferidoCentavos) {
    const passar = aoPendencias ? true : confirm(`🛵 Motoboys ainda estão com ${formatarCentavos(r.dinheiroPendenteMotoboyCentavos)} em dinheiro de clientes (sem acerto).\n\nOK = passar esse valor para o próximo turno (precisa do PIN do supervisor).\nCancelar = fazer o acerto antes de fechar.`);
    if (!passar) return false;
    const autorizado = await pedirPin('passar o dinheiro dos motoboys para o próximo turno');
    if (!autorizado) return false;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId, 'turnos', estado.turnoId), { motoboyTransferidoCentavos: r.dinheiroPendenteMotoboyCentavos, motoboyTransferidoPor: auth.currentUser?.uid || null });
    } catch (err) { console.error(err); showToast('Não foi possível registrar. Tente de novo.'); return false; }
    if (aoLog) aoLog('TRANSFERENCIA_MOTOBOY', { valorCentavos: r.dinheiroPendenteMotoboyCentavos }, dono ? 'Dono' : 'PIN do supervisor');
    r.motoboyTransferidoCentavos = r.dinheiroPendenteMotoboyCentavos;
  }
  const contado = await contarGaveta(r.emAberto);
  if (contado === null) return false;
  r.informadoDinheiroGavetaCentavos = contado;
  r.diferencaDinheiroCentavos = contado - r.dinheiroEsperadoCentavos;
  // Só o dono vê o lucro do dia (o funcionário não vê o total do dia)
  if (dono) {
    let diariasBonusCentavos = 0;
    try {
      const desde = estado.abertoEm?.toMillis ? estado.abertoEm.toMillis() : 0;
      const u = auth.currentUser;
      const resp = await fetch('/api/acertos', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, acao: 'historico' }) });
      const d = await resp.json().catch(() => ({}));
      for (const a of (resp.ok && d.acertos) || []) {
        if (a.confirmadoEm && new Date(a.confirmadoEm).getTime() >= desde) diariasBonusCentavos += (Number(a.diariaCentavos) || 0) + (Number(a.bonusCentavos) || 0);
      }
    } catch (_) { /* sem internet: mostra sem as diárias */ }
    r.lucro = { corridasCentavos: r.corridasMotoboyCentavos, diariasBonusCentavos,
      lucroCentavos: r.totalCentavos - r.corridasMotoboyCentavos - diariasBonusCentavos - r.despesasCentavos };
  }

  return new Promise((resolverFechou) => {
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  const textoWhats = `*FECHAMENTO DE CAIXA*\n${AppState.lojaDados.nome || ''}${estado.terminalId ? ` · ${estado.terminalId}` : ''}${estado.numeroTurno ? ` · Turno #${String(estado.numeroTurno).padStart(2, '0')}` : ''}\n${new Date().toLocaleString('pt-BR')}\n\n`
    + `Pedidos: ${r.quantidade}\nFaturamento: ${formatarCentavos(r.totalCentavos)}\n`
    + Object.entries(r.porPagamento).map(([f, v]) => `${f}: ${formatarCentavos(v)}`).join('\n')
    + `\n\nDinheiro esperado: ${formatarCentavos(r.dinheiroEsperadoCentavos)}\nDinheiro contado: ${formatarCentavos(contado)}\n`
    + (r.diferencaDinheiroCentavos === 0 ? 'Diferença: R$ 0,00 ✅' : r.diferencaDinheiroCentavos > 0 ? `Sobra: ${formatarCentavos(r.diferencaDinheiroCentavos)}` : `Falta: ${formatarCentavos(-r.diferencaDinheiroCentavos)} ⚠️`)
    + (r.motoboyTransferidoCentavos ? `\nCom motoboys (passou p/ próximo turno): ${formatarCentavos(r.motoboyTransferidoCentavos)}` : '');
  overlay.innerHTML = `
    <div class="card" style="max-width:440px; width:100%; max-height:92vh; overflow-y:auto; margin:0;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
        <h3>🔒 Fechar caixa</h3>
        <button class="btn-outline-sm" data-fechar>✕</button>
      </div>
      ${r.emAberto ? `<div class="tr-alerta">⚠️ Ainda há ${r.emAberto} pedido(s) em andamento. Eles ficam neste turno, mas confira antes de fechar.</div>` : ''}
      <div class="tr-alerta" style="${r.diferencaDinheiroCentavos ? '' : 'background:#dcfce7; color:#14532d; border-color:#86efac;'}">${r.diferencaDinheiroCentavos === 0 ? '✅ A gaveta bateu certinho.' : r.diferencaDinheiroCentavos > 0 ? `Sobrou ${formatarCentavos(r.diferencaDinheiroCentavos)} na gaveta.` : `⚠️ Faltou ${formatarCentavos(-r.diferencaDinheiroCentavos)} na gaveta (quebra de caixa).`}</div>
      <div class="tr-resumo">${htmlResumo(r, estado)}</div>
      <div style="display:flex; gap:8px; margin-top:14px; flex-wrap:wrap;">
        <button class="btn-outline-sm" data-imprimir>🖨️ Imprimir resumo</button>
        <a class="btn-outline-sm" data-whats target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(textoWhats)}">📲 WhatsApp</a>
        <button class="btn-primary" data-confirmar style="flex:1;">Confirmar fechamento</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-fechar]').onclick = () => { overlay.remove(); resolverFechou(false); };
  overlay.querySelector('[data-imprimir]').onclick = () => {
    const area = document.getElementById('print-receipt');
    if (!area) return;
    area.innerHTML = `
      <div style="text-align:center; border-bottom:1px dashed #000; padding-bottom:6px;">
        <strong>${esc((AppState.lojaDados.nome || '').toUpperCase())}</strong><br/>FECHAMENTO DE CAIXA
      </div>
      <div style="padding-top:6px;">${htmlResumo(r, estado, true)}</div>
    `;
    window.print();
  };
  overlay.querySelector('[data-confirmar]').onclick = async (e) => {
    e.target.disabled = true;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId, 'turnos', estado.turnoId), {
        status: 'fechado', fechadoEm: serverTimestamp(), fechadoPor: auth.currentUser?.uid || null, resumo: (({ lucro, ...resto }) => resto)(r)
      });
      if (!secundario) await setDoc(refEstado(), { caixaAberto: false, turnoId: null, ultimoTurnoId: estado.turnoId, fechadoEm: serverTimestamp() }, { merge: true });
      overlay.remove();
      showToast('Caixa fechado. Resumo salvo.');
      if (aoFechar) { try { aoFechar(estado.turnoId); } catch (_) {} }
      window.dispatchEvent(new CustomEvent('dp:turno-fechado')); // troca de turno: boa hora para atualizar o app
      resolverFechou(true);
    } catch (err) {
      console.error(err);
      e.target.disabled = false;
      showToast('Erro ao fechar o caixa.');
    }
  };
  });
}

// Pausa/retoma os pedidos online na hora (imprevisto, cozinha lotada...)
export async function pausarPedidos(pausar) {
  try {
    await setDoc(refEstado(), { pausada: !!pausar, pausadaEm: pausar ? serverTimestamp() : null }, { merge: true });
    showToast(pausar ? '⏸ Pedidos online pausados.' : '▶ Pedidos online liberados.');
  } catch (err) {
    console.error(err);
    showToast('Não foi possível alterar. Confira as regras do Firestore.');
  }
}
