// 💰 Equipe: a pagar — o 10% dos garçons e o ganho dos motoboys ficam guardados aqui.
// O caixa fecha com todo o dinheiro; o valor só sai da gaveta quando o gerente toca em "Pagar"
// (no dia combinado com cada um: todo dia, semana, 15 ou 30 dias). Pagamento com PIN e recibo em 2 vias.
// Servidor: /api/acertos (equipeLista, equipeLancamentos, equipeFreq, equipePagar).
import { auth, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { proximoVencimento, textoCombinado, FORMAS } from './pagamento-combinado.js';

const reais = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
const centavos = (t) => Math.round((Number(String(t || '').replace(/\./g, '').replace(',', '.')) || 0) * 100);
const FREQ = { dia: ['Todo dia', 1], semana: ['Toda semana', 7], quinzena: ['A cada 15 dias', 15], mes: ['A cada 30 dias', 30] };
const dataCurta = (t) => (t ? new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '');
const ICONE = { garcom: '🧑‍🍳', caixinha: '🫙', motoboy: '🛵', balcao: '🧾', cozinha: '📦' };
// 💸 Balcão e separador (21/12/2026): sem ganho guardado no app, só vale, descontado do salário
const OUTROS = ['balcao', 'cozinha'];
const NOME_PAPEL = { balcao: 'Balcão', cozinha: 'Separador' };
const abaDe = (p) => (p.tipo === 'motoboy' ? 'motoboy' : OUTROS.includes(p.tipo) ? 'outros' : 'garcom');
// 💸 O que falta pagar de fato: o guardado menos o vale que a pessoa ainda deve (o servidor faz a mesma conta)
const liquido = (p) => Math.max(0, (Number(p.aPagarCentavos) || 0) - Math.max(0, Number(p.valeCentavos) || 0));
// 💸 Quanto do vale o que ela ganhou consegue quitar agora (o menor dos dois)
const abativel = (p) => Math.min(Math.max(0, Number(p.valeCentavos) || 0), Math.max(0, Number(p.aPagarCentavos) || 0));
const COMO_PAGO = { pix: '📲 Pix', banco: '🏦 banco', dinheiro: '💵 gaveta', vale: '💸 abatido do vale', salario: '✂ descontado do salário' };
// 🧾 De onde saiu o dinheiro (21/12/2026): no dinheiro, o nome do caixa
const comoPago = (x) => (x.pagoComo === 'dinheiro' && x.caixaNome ? `💵 ${esc(x.caixaNome)}` : COMO_PAGO[x.pagoComo] || '💵 gaveta');

let CTX = null; // { terminalId, terminalNome, turnoId, gaveta, dono } quando vem do caixa (PDV)
const souDono = () => (CTX && 'dono' in CTX ? Boolean(CTX.dono) : AppState.papelLoja === 'dono');
async function api(corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo na sua conta.');
  const doCaixa = CTX && CTX.turnoId ? { terminalId: CTX.terminalId, turnoId: CTX.turnoId } : {};
  const r = await fetch('/api/acertos', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...doCaixa, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível carregar.');
  return d;
}

// Quando vence o próximo pagamento (último pagamento ou 1º valor guardado + o combinado: dia da semana, do mês...)
const vencimento = (p) => (p.freq && FREQ[p.freq] && (p.ultimoPagamentoEm || p.cicloDesdeEm) ? proximoVencimento(p) : null);
function etiqueta(p) {
  if (!(liquido(p) > 0)) return p.valeCentavos > 0 ? '<span class="ep-tag ep-vale">💸 Com vale</span>' : '<span class="ep-tag ep-ok">Nada a pagar</span>';
  const v = vencimento(p);
  if (!v) return p.freq ? '' : '<span class="ep-tag">Sem dia combinado</span>';
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dias = Math.round((v - hoje) / 86400000);
  if (dias < 0) return `<span class="ep-tag ep-atraso">Venceu ${dataCurta(v)}</span>`;
  if (dias === 0) return '<span class="ep-tag ep-hoje">Vence hoje</span>';
  return `<span class="ep-tag ep-ok">Vence ${dataCurta(v)}${dias <= 2 ? ` · faltam ${dias} dia${dias === 1 ? '' : 's'}` : ''}</span>`;
}
const venceu = (p) => { const v = vencimento(p); if (!v || !(liquido(p) > 0)) return false; const h = new Date(); h.setHours(0, 0, 0, 0); return v <= h; };

export function abrirEquipeAPagar(ctx = null, abaInicial = null, { pagarId = null } = {}) {
  CTX = ctx;
  const ov = document.createElement('div');
  ov.className = 'gc-overlay dp-tela-cheia';
  ov.innerHTML = `
    <div class="card gc-form ep-janela">
      <div class="ep-topo"><h3>💰 Equipe: a pagar${ctx && ctx.terminalId ? ` <small>· ${esc(ctx.terminalNome || ctx.terminalId)}</small>` : ''}</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Voltar">← Voltar</button></div>
      <p class="gc-dica">O 10% dos garçons e o ganho dos motoboys ficam guardados aqui. O dinheiro só sai da gaveta quando você tocar em <strong>Pagar</strong>.</p>
      <div class="rl-periodos" role="tablist">
        <button type="button" class="rl-chip" data-aba="garcom" role="tab">🍽 Garçons</button>
        <button type="button" class="rl-chip" data-aba="motoboy" role="tab">🛵 Motoboys</button>
        <button type="button" class="rl-chip" data-aba="outros" role="tab">🧾 Balcão e separador</button>
        <button type="button" class="rl-chip" data-aba="historico" role="tab">📜 Histórico</button>
      </div>
      <div data-corpo><p class="gc-dica">Carregando...</p></div>
    </div>`;
  document.body.appendChild(ov);
  const fechar = () => ov.remove();
  ov.querySelector('[data-fechar]').onclick = fechar;
  ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
  const corpo = ov.querySelector('[data-corpo]');
  let dados = null, aba = abaInicial;

  async function carregar() {
    corpo.innerHTML = '<p class="gc-dica">Carregando...</p>';
    try { dados = await api({ acao: 'equipeLista' }); }
    catch (err) { corpo.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; return; }
    if (!aba) {
      const temG = dados.pessoas.some(p => abaDe(p) === 'garcom' && liquido(p) > 0);
      const temM = dados.pessoas.some(p => p.tipo === 'motoboy' && liquido(p) > 0);
      aba = temG || !temM ? 'garcom' : 'motoboy';
    }
    desenhar();
    // Veio do cartão do motoboy ("Pagar agora"): abre direto o pagamento dele
    const alvo = pagarId && dados.pessoas.find(p => p.id === pagarId && (liquido(p) > 0 || abativel(p) > 0));
    // 💸 Vale cobre tudo o que está guardado: abre direto o "Abater o vale"
    if (alvo) { pagarId = null; if (liquido(alvo) > 0) pagar(alvo); else abaterVale(alvo); }
  }
  function desenhar() {
    ov.querySelectorAll('[data-aba]').forEach(b => { b.classList.toggle('ativo', b.dataset.aba === aba); b.setAttribute('aria-selected', String(b.dataset.aba === aba)); });
    if (aba === 'historico') return historico();
    const lista = dados.pessoas.filter(p => abaDe(p) === aba)
      .sort((a, b) => (venceu(b) - venceu(a)) || (liquido(b) - liquido(a)) || String(a.nome).localeCompare(String(b.nome)));
    const total = lista.reduce((a, p) => a + liquido(p), 0);
    const totalVale = lista.reduce((a, p) => a + (Number(p.valeCentavos) || 0), 0);
    const vazio = aba === 'motoboy' ? 'Nenhum motoboy cadastrado. Cadastre em ⚙ Configurações → Equipe.' : aba === 'outros' ? 'Ninguém do balcão ou do separador cadastrado. Cadastre em ⚙ Configurações → Equipe.' : 'Nenhum garçom ainda. O 10% das mesas aparece aqui assim que uma conta com serviço for paga.';
    corpo.innerHTML = `
      ${aba === 'outros' ? `<div class="ep-total"><span>Vales em aberto do balcão e do separador</span><strong>${formatarCentavos(totalVale)}</strong></div>
      <p class="gc-dica">Eles não têm ganho guardado aqui: o vale é descontado do salário em <strong>✂ Descontar do salário</strong>. Não sai dinheiro da gaveta no desconto.</p>`
      : `<div class="ep-total"><span>Total a pagar ${aba === 'motoboy' ? 'aos motoboys' : 'aos garçons'}${totalVale ? ` <small>(já descontados ${formatarCentavos(totalVale)} de vales)</small>` : ''}</span><strong>${formatarCentavos(total)}</strong></div>`}
      ${aba === 'garcom' ? `<p class="gc-dica">Divisão do 10%: <strong>${dados.divisaoTaxa === 'caixinha' ? '🫙 caixinha para todos (partes iguais)' : '🧑 cada garçom recebe o das suas mesas'}</strong>${souDono() ? ' · muda em ⚙ Configurações → 🍽 Salão e mesas' : ''}.</p>` : ''}
      ${dados.caixaAberto || (CTX && CTX.turnoId) ? '' : '<p class="mb-alerta-pino">🔒 O caixa está fechado: dá para pagar por Pix. Para pagar com dinheiro da gaveta, abra o caixa.</p>'}
      ${lista.length ? lista.map(cartao).join('') : `<p class="gc-dica">${vazio}</p>`}`;
    corpo.querySelectorAll('[data-pagar]').forEach(b => b.onclick = () => pagar(dados.pessoas.find(p => p.id === b.dataset.pagar)));
    corpo.querySelectorAll('[data-vale]').forEach(b => b.onclick = () => pagar(dados.pessoas.find(p => p.id === b.dataset.vale), { vale: true }));
    corpo.querySelectorAll('[data-abater]').forEach(b => b.onclick = () => abaterVale(dados.pessoas.find(p => p.id === b.dataset.abater)));
    corpo.querySelectorAll('[data-descontar]').forEach(b => b.onclick = () => descontarVale(dados.pessoas.find(p => p.id === b.dataset.descontar)));
    corpo.querySelectorAll('[data-detalhe]').forEach(b => b.onclick = () => detalhe(dados.pessoas.find(p => p.id === b.dataset.detalhe), b));
    corpo.querySelectorAll('[data-freq]').forEach(b => b.onclick = async () => {
      const p = dados.pessoas.find(x => x.id === b.dataset.freq);
      const { editarCombinado } = await import('./equipe.js');
      editarCombinado(p, (v) => { Object.assign(p, v, { chavePixCombinada: v.chavePix || null }); if (!p.ultimoPagamentoEm && !p.cicloDesdeEm) p.cicloDesdeEm = new Date().toISOString(); desenhar(); });
    });
  }
  // Vale: só o dono autoriza (logado ou com o PIN do dono). Caixinha não recebe vale. Limite por pessoa vem da loja.
  const podeDarVale = (p) => p.tipo !== 'caixinha' && (Number(dados.limiteValeCentavos) || 0) > Math.max(0, (Number(p.valeCentavos) || 0) - (Number(p.aPagarCentavos) || 0));
  // 💸 Guardado, vale e líquido em linhas (21/12/2026, mesma lógica do acerto do motoboy, também para o garçom)
  function contas(p) {
    const g = Number(p.aPagarCentavos) || 0, v = Math.max(0, Number(p.valeCentavos) || 0);
    if (p.tipo === 'caixinha') {
      const comVale = (dados.pessoas || []).filter(x => x.tipo === 'garcom' && x.valeCentavos > 0);
      return comVale.length ? `<p class="ep-vale-linha">💸 ${comVale.length} garçom(ns) com vale (${formatarCentavos(comVale.reduce((a, x) => a + x.valeCentavos, 0))}): no pagamento, o vale sai da parte de cada um.</p>` : '';
    }
    if (!v) return '';
    const deveDepois = Math.max(0, v - g);
    return `<div class="ac-linhas ep-contas">
      ${g ? `<div class="ac-linha"><span>Guardado para pagar ${p.tipo === 'motoboy' ? '(ganho)' : '(10% das mesas)'}</span><b>${formatarCentavos(g)}</b></div>` : ''}
      <div class="ac-linha ac-linha-menos"><span>💸 Saldo do vale (deve)</span><b>− ${formatarCentavos(v)}</b></div>
      ${g ? `<div class="ac-linha ac-linha-tot"><span>Líquido a pagar</span><b>${formatarCentavos(liquido(p))}</b></div>` : ''}
      <p class="ep-vale-nota">${!g ? (OUTROS.includes(p.tipo) ? 'Desconte do salário em ✂ Descontar do salário.' : p.tipo === 'motoboy' ? 'Sai sozinho do próximo ganho dele.' : dados.divisaoTaxa === 'caixinha' ? 'Sai sozinho da parte dele na próxima caixinha.' : 'Sai sozinho do próximo 10% dele.') : liquido(p) > 0 ? 'O vale sai no pagamento.' : `O vale cobre tudo: toque em 💸 Abater o vale${deveDepois ? ` (ficam ${formatarCentavos(deveDepois)} de vale para o próximo)` : ''}.`}</p>
    </div>`;
  }
  function cartao(p) {
    if (OUTROS.includes(p.tipo)) return cartaoOutros(p);
    const desde = p.ultimoPagamentoEm ? `último pagamento ${dataCurta(p.ultimoPagamentoEm)}` : p.cicloDesdeEm ? `guardando desde ${dataCurta(p.cicloDesdeEm)}` : 'ainda não recebeu por aqui';
    const freq = `<span class="ep-freq">${p.freq ? `Paga ${esc(textoCombinado(p))}` : ''}${souDono() ? ` <button type="button" class="tm-link" data-freq="${esc(p.id)}">${p.freq ? 'mudar' : 'combinar'}</button>` : ''}</span>`;
    return `
      <div class="ep-pessoa ${venceu(p) ? 'ep-vence' : ''}">
        <div class="ep-linha1"><div><strong>${ICONE[p.tipo] || '🧑'} ${esc(p.nome)}</strong><small>${desde}</small></div><span class="ep-valor">${formatarCentavos(liquido(p))}</span></div>
        ${contas(p)}
        <div class="ep-linha2">${freq}${etiqueta(p)}</div>
        <div class="ep-acoes">
          ${p.lancamentos ? `<button class="btn-outline-sm" type="button" data-detalhe="${esc(p.id)}">📋 De onde veio</button>` : ''}
          ${podeDarVale(p) ? `<button class="btn-outline-sm" type="button" data-vale="${esc(p.id)}">💸 Dar vale</button>` : ''}
          ${abativel(p) > 0 && p.tipo !== 'caixinha' ? `<button class="${liquido(p) > 0 ? 'btn-outline-sm' : 'btn-primary'}" type="button" data-abater="${esc(p.id)}">💸 Abater o vale (${formatarCentavos(abativel(p))})</button>` : ''}
          ${liquido(p) > 0 ? `<button class="btn-primary" type="button" data-pagar="${esc(p.id)}">Pagar ${formatarCentavos(liquido(p))}</button>` : ''}
        </div>
        <div data-lanc="${esc(p.id)}" hidden></div>
      </div>`;
  }
  // 🧾 Balcão e separador: só vale (dar e descontar do salário)
  function cartaoOutros(p) {
    const v = Math.max(0, Number(p.valeCentavos) || 0);
    return `
      <div class="ep-pessoa">
        <div class="ep-linha1"><div><strong>${ICONE[p.tipo] || '🧑'} ${esc(p.nome)}</strong><small>${NOME_PAPEL[p.tipo] || 'Equipe'}</small></div><span class="ep-valor">${v ? `− ${formatarCentavos(v)}` : formatarCentavos(0)}</span></div>
        ${contas(p)}
        <div class="ep-linha2"><span class="ep-freq"></span>${v ? '<span class="ep-tag ep-vale">💸 Com vale</span>' : '<span class="ep-tag ep-ok">Sem vale</span>'}</div>
        <div class="ep-acoes">
          ${podeDarVale(p) ? `<button class="btn-outline-sm" type="button" data-vale="${esc(p.id)}">💸 Dar vale</button>` : ''}
          ${v ? `<button class="btn-primary" type="button" data-descontar="${esc(p.id)}">✂ Descontar do salário</button>` : ''}
        </div>
      </div>`;
  }
  // ---------- ✂ Descontar do salário: baixa o vale sem dinheiro (balcão, separador ou quem a loja desconta na folha) ----------
  function descontarVale(p) {
    if (!p) return;
    const deve = Math.max(0, Number(p.valeCentavos) || 0);
    const m = document.createElement('div');
    m.className = 'gc-overlay';
    m.innerHTML = `
      <div class="card gc-form ep-pagar">
        <div class="ep-topo"><h3>✂ Descontar do salário: ${esc(p.nome)}</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button></div>
        <div class="mb-bag-linha"><span>Saldo do vale</span><b>${formatarCentavos(deve)}</b></div>
        <label>Quanto foi descontado do salário (R$)<input name="valor" inputmode="decimal" value="${reais(deve)}" autocomplete="off" /></label>
        <p class="ep-vale-conta" data-conta></p>
        <label>Observação (opcional)<input name="motivo" maxlength="120" autocomplete="off" placeholder="Ex.: salário de dezembro" /></label>
        <p class="cfg-ajuda">Não sai dinheiro da gaveta nem Pix: fica registrado que o vale foi descontado do salário. Fica no histórico e na auditoria.</p>
        ${souDono() ? '' : '<label>PIN do supervisor (dono ou gerente)<input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" /></label>'}
        <p class="gc-dica" data-erro style="color:var(--danger); min-height:18px;"></p>
        <button class="btn-primary" type="button" data-ok>✂ Descontar do vale</button>
      </div>`;
    document.body.appendChild(m);
    const $ = (q) => m.querySelector(q);
    $('[data-fechar]').onclick = () => m.remove();
    const conta = () => {
      const v = centavos($('[name="valor"]').value);
      $('[data-conta]').innerHTML = v > deve ? `O vale é de <b>${formatarCentavos(deve)}</b>: não dá para descontar mais.`
        : v > 0 ? (deve - v ? `Fica devendo <b>${formatarCentavos(deve - v)}</b> de vale.` : 'O vale fica quitado.') : '';
    };
    conta();
    $('[name="valor"]').oninput = conta;
    $('[data-ok]').onclick = async (ev) => {
      const v = centavos($('[name="valor"]').value);
      const pin = m.querySelector('[name="pin"]');
      const erro = (t) => { $('[data-erro]').textContent = t; };
      if (!(v > 0)) return erro('Digite quanto foi descontado.');
      if (v > deve) return erro(`O máximo é ${formatarCentavos(deve)}.`);
      if (pin && !/^\d{4,6}$/.test(pin.value.trim())) return erro('Digite o PIN do supervisor.');
      ev.target.disabled = true;
      try {
        const r = await api({ acao: 'equipeDescontarVale', pessoaId: p.id, valorCentavos: v, motivo: $('[name="motivo"]').value.trim(), pin: pin ? pin.value.trim() : '' });
        m.remove();
        const x = r.pagamento || {};
        showToast(`✂ ${formatarCentavos(x.valeAbatidoCentavos)} descontados do salário.${x.valeDepoisCentavos ? ` Ainda deve ${formatarCentavos(x.valeDepoisCentavos)}.` : ' Vale quitado.'}`, 6000);
        recibo(x);
        try { window.dispatchEvent(new CustomEvent('dp:equipe-paga')); } catch (_) {}
        carregar();
      } catch (err) { erro(err.message); if (pin) pin.value = ''; ev.target.disabled = false; }
    };
  }
  async function detalhe(p, botao) {
    const caixa = corpo.querySelector(`[data-lanc="${CSS.escape(p.id)}"]`);
    if (!caixa.hidden) { caixa.hidden = true; return; }
    caixa.hidden = false;
    caixa.innerHTML = '<p class="gc-dica">Carregando...</p>';
    try {
      const { lancamentos } = await api({ acao: 'equipeLancamentos', pessoaId: p.id });
      caixa.innerHTML = lancamentos.length ? `<div class="ep-lanc">${lancamentos.map(l => `<div class="mb-bag-linha"><span>${dataCurta(l.em)} ${new Date(l.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · ${l.origem === 'mesa' ? `10% da mesa ${esc(l.mesa || '')}` : `acerto do dia${l.entregas ? ` (${l.entregas} entrega${l.entregas === 1 ? '' : 's'})` : ''}`}</span><b>${formatarCentavos(l.valorCentavos)}</b></div>`).join('')}</div>`
        : '<p class="gc-dica">Nada guardado desde o último pagamento.</p>';
    } catch (err) { caixa.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; }
    botao.blur();
  }
  function historico() {
    const lista = dados.pagamentos || [];
    const total = lista.reduce((a, x) => a + x.valorCentavos, 0);
    corpo.innerHTML = lista.length ? `
      <div class="ep-total"><span>Pago nos últimos 4 meses</span><strong>${formatarCentavos(total)}</strong></div>
      ${lista.map(x => `<div class="mb-bag-linha"><span>${dataCurta(x.em)} · ${ICONE[x.tipo] || '🧑'} ${esc(x.nome)}${x.valeCentavos ? ` <small>💸 vale ${formatarCentavos(x.valeCentavos)}${x.motivoVale ? `: ${esc(x.motivoVale)}` : ''}</small>` : ''}${x.valeAbatidoCentavos ? ` <small>(descontado vale de ${formatarCentavos(x.valeAbatidoCentavos)})</small>` : ''}${x.partes ? ` <small>(${x.partes.map(y => esc(y.nome)).join(', ')})</small>` : ''} · ${comoPago(x)}${x.porNome ? ` · por ${esc(String(x.porNome).split(/\s+/)[0])}` : ''}</span><b>${formatarCentavos(x.valorCentavos)}</b></div>`).join('')}`
      : '<p class="gc-dica">Nenhum pagamento ainda.</p>';
  }
  ov.querySelectorAll('[data-aba]').forEach(b => b.onclick = () => { aba = b.dataset.aba; if (dados) desenhar(); });

  // ---------- Pagar ----------
  function pagar(p, { vale = false } = {}) {
    const gaveta = !CTX || CTX.gaveta !== false;
    const temCaixa = dados.caixaAberto || (CTX && CTX.turnoId);
    // Forma combinada já vem marcada (dinheiro só se houver caixa aberto com gaveta)
    let como = p.formaPagamento === 'pix' ? 'pix' : p.formaPagamento === 'dinheiro' ? (gaveta && temCaixa ? 'dinheiro' : 'pix') : (gaveta && temCaixa ? 'dinheiro' : 'pix');
    const chavePix = p.chavePixCombinada || p.chavePix || '';
    // Vale: paga o que falta (líquido) + até o limite da loja, menos o vale que continua devendo depois de descontar o que ganhou
    // (mesma conta do servidor)
    const deveDepoisDoDesconto = Math.max(0, (Number(p.valeCentavos) || 0) - (Number(p.aPagarCentavos) || 0));
    const maxVale = liquido(p) + Math.max(0, (Number(dados.limiteValeCentavos) || 0) - deveDepoisDoDesconto);
    const caixinha = p.tipo === 'caixinha';
    const garcons = dados.garcons || [];
    const valeDe = (id) => { const x = (dados.pessoas || []).find(y => y.id === id); return Math.max(0, Number(x && x.valeCentavos) || 0); };
    const m = document.createElement('div');
    m.className = 'gc-overlay';
    m.innerHTML = `
      <div class="card gc-form ep-pagar">
        <div class="ep-topo"><h3>${vale ? `💸 Dar vale para ${esc(p.nome)}` : `Pagar ${esc(p.nome)}`}</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button></div>
        ${OUTROS.includes(p.tipo) ? `<div class="mb-bag-total"><span>${NOME_PAPEL[p.tipo]}${p.valeCentavos > 0 ? ' · já deve de vale' : ''}</span><strong>${p.valeCentavos > 0 ? formatarCentavos(p.valeCentavos) : ''}</strong></div>` : `<div class="mb-bag-total"><span>Guardado ${p.ultimoPagamentoEm ? `desde ${dataCurta(p.ultimoPagamentoEm)}` : p.cicloDesdeEm ? `desde ${dataCurta(p.cicloDesdeEm)}` : ''}${p.lancamentos ? ` (${p.lancamentos} lançamento${p.lancamentos === 1 ? '' : 's'})` : ''}</span><strong>${formatarCentavos(p.aPagarCentavos)}</strong></div>`}
        ${p.valeCentavos > 0 && !OUTROS.includes(p.tipo) ? `<div class="mb-bag-linha"><span>− Saldo do vale abatido</span><b>${formatarCentavos(abativel(p))}</b></div><div class="mb-bag-linha"><span><b>Líquido a pagar</b></span><b>${formatarCentavos(liquido(p))}</b></div>` : ''}
        <label>${vale ? 'Valor do vale (R$)' : 'Valor a pagar agora (R$)'}<input name="valor" inputmode="decimal" value="${vale ? '' : reais(liquido(p))}" placeholder="0,00" autocomplete="off" /></label>
        <p class="cfg-ajuda">${vale ? `${OUTROS.includes(p.tipo) ? 'Fica como vale e é descontado do salário (✂ Descontar do salário).' : `Vai além do que ${esc(String(p.nome).split(/\s+/)[0])} já ganhou: fica como vale e é descontado sozinho dos próximos pagamentos.`} Máximo agora: <strong>${formatarCentavos(maxVale)}</strong> (limite da loja ${formatarCentavos(dados.limiteValeCentavos)} por pessoa).` : 'Pode pagar menos (um adiantamento): o resto continua guardado. Para pagar além do que ganhou, use 💸 Dar vale.'}</p>
        ${vale ? '<label>Motivo do vale (obrigatório)<input name="motivo" maxlength="120" autocomplete="off" placeholder="Ex.: adiantamento para o aluguel" /></label>' : ''}
        ${caixinha ? `<p style="margin:10px 0 4px;"><b>Quem divide a caixinha (partes iguais)</b></p>
          ${garcons.length ? garcons.map(g => `<label class="ac-opcao"><input type="checkbox" data-g="${esc(g.id)}" data-nome="${esc(g.nome)}" checked /> <span>🧑‍🍳 ${esc(g.nome)}${valeDe(g.id) ? ` <small class="ep-deve">deve ${formatarCentavos(valeDe(g.id))} de vale</small>` : ''}<br/><small data-parte="${esc(g.id)}"></small></span></label>`).join('') : '<p class="gc-dica">Nenhum garçom cadastrado (⚙ Salão e mesas ou ⚙ Equipe).</p>'}
          <p class="gc-dica" data-cada></p>` : ''}
        ${!vale && p.valeCentavos > 0 ? '<p class="ep-vale-conta" data-vale-conta></p>' : ''}
        <p style="margin:10px 0 4px;"><b>Como vai pagar?</b>${p.formaPagamento ? ` <small class="ep-combinado">combinado: ${FORMAS[p.formaPagamento]}</small>` : ''}</p>
        ${p.formaPagamento === 'dinheiro' && !(gaveta && temCaixa) ? '<p class="mb-alerta-pino">O combinado é dinheiro, mas o caixa está fechado. Abra o caixa ou pague por Pix.</p>' : ''}
        <label class="ac-opcao"><input type="radio" name="como" value="dinheiro" ${como === 'dinheiro' ? 'checked' : ''} ${gaveta && temCaixa ? '' : 'disabled'} /> <span>💵 Dinheiro da gaveta${CTX && CTX.terminalId ? ` (${esc(CTX.terminalNome || CTX.terminalId)})` : ''}<br/><small>Sai do caixa aberto hoje e aparece no fechamento dele.</small></span></label>
        <div class="ep-cx" data-cx-escolha hidden></div>
        <label class="ac-opcao"><input type="radio" name="como" value="pix" ${como === 'pix' ? 'checked' : ''} /> <span>📲 Pix da conta da loja<br/><small>Não mexe na gaveta.${chavePix ? `</small><small class="ep-chave">Chave dele: <strong>${esc(chavePix)}</strong> <button type="button" class="tm-link" data-copiar-chave>copiar</button>` : ''}</small></span></label>
        <label class="ac-opcao"><input type="radio" name="como" value="banco" /> <span>🏦 Banco (transferência ou TED)<br/><small>Saiu da conta da loja no banco. Não mexe na gaveta.</small></span></label>
        ${souDono() ? '' : `<label>${vale ? 'PIN do dono (o do gerente não vale para vale)' : 'PIN do supervisor (dono ou gerente)'}<input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" /></label>`}
        <p class="gc-dica" data-erro style="color:var(--danger); min-height:18px;"></p>
        <button class="btn-primary" type="button" data-ok>${vale ? '💸 Confirmar vale' : '✅ Confirmar pagamento'}</button>
      </div>`;
    document.body.appendChild(m);
    const $ = (q) => m.querySelector(q);
    $('[data-fechar]').onclick = () => m.remove();
    const cop = $('[data-copiar-chave]');
    if (cop) cop.onclick = (e) => { e.preventDefault(); navigator.clipboard?.writeText(chavePix).then(() => showToast('Chave Pix copiada.')).catch(() => {}); };
    const escolhidos = () => [...m.querySelectorAll('[data-g]:checked')].map(c => ({ id: c.dataset.g, nome: c.dataset.nome }));
    const atualizarCada = () => {
      if (!caixinha) return;
      const esc2 = escolhidos(), n = esc2.length, v = centavos($('[name="valor"]').value);
      m.querySelectorAll('[data-parte]').forEach(el => { el.textContent = ''; });
      if (!n) { $('[data-cada]').textContent = 'Marque pelo menos um garçom.'; return; }
      // Mesma divisão do servidor: partes iguais, os centavos que sobram vão para os primeiros; o vale sai da parte de quem deve
      const cada = Math.floor(v / n); let resto = v - cada * n, sai = 0, vales = 0;
      for (const g of esc2) {
        const parte = cada + (resto-- > 0 ? 1 : 0), ab = Math.min(valeDe(g.id), parte);
        sai += parte - ab; vales += ab;
        const el = [...m.querySelectorAll('[data-parte]')].find(x => x.dataset.parte === g.id);
        if (el) el.textContent = ab ? `Parte ${formatarCentavos(parte)} − vale ${formatarCentavos(ab)} = recebe ${formatarCentavos(parte - ab)}` : `Recebe ${formatarCentavos(parte)}`;
      }
      $('[data-cada]').innerHTML = vales ? `Sai de fato <b>${formatarCentavos(sai)}</b> (${formatarCentavos(vales)} de vales descontados das partes, sem dinheiro).` : `Cada um recebe ${formatarCentavos(cada)}${v % n ? ' (os centavos que sobram vão para os primeiros)' : ''}.`;
    };
    // 💸 Conta ao vivo do vale: o que sai do vale, o que fica devendo e o que continua guardado
    const atualizarVale = () => {
      const box = $('[data-vale-conta]'); if (!box) return;
      const v = centavos($('[name="valor"]').value);
      const fica = Math.max(0, liquido(p) - v);
      const deveDepois = Math.max(0, (Number(p.valeCentavos) || 0) - abativel(p));
      box.innerHTML = `💸 Vale abatido agora: <b>${formatarCentavos(abativel(p))}</b>${deveDepois ? ` · fica devendo <b>${formatarCentavos(deveDepois)}</b> de vale` : ' · o vale fica quitado'}${fica ? ` · continua guardado <b>${formatarCentavos(fica)}</b>` : ''}.`;
    };
    atualizarCada(); atualizarVale();
    m.querySelectorAll('[data-g]').forEach(c => c.onchange = atualizarCada);
    $('[name="valor"]').oninput = () => { atualizarCada(); atualizarVale(); };
    // 🏧 Dinheiro pelo painel com 2 ou mais caixas com gaveta abertos: escolher de qual caixa saiu (fica na auditoria)
    let caixasCx = null, turnoCx = null;
    const desenharCx = () => {
      const box = $('[data-cx-escolha]');
      const mostrar = como === 'dinheiro' && !(CTX && CTX.turnoId) && caixasCx && caixasCx.length > 1;
      box.hidden = !mostrar;
      if (!mostrar) return;
      box.innerHTML = `<strong class="ac-cx-perg">🏧 De qual caixa sai o dinheiro?</strong><div class="ac-cx-lista">${caixasCx.map(c => `<button type="button" class="ac-cx-op${c.turnoId === turnoCx ? ' ativo' : ''}" data-cx="${esc(c.turnoId)}" aria-pressed="${c.turnoId === turnoCx}"><b>${esc(c.nome)}</b>${c.operadorNome ? `<small>${esc(c.operadorNome)}</small>` : ''}</button>`).join('')}</div>`;
      box.querySelectorAll('[data-cx]').forEach(b => { b.onclick = () => { turnoCx = b.dataset.cx; desenharCx(); }; });
    };
    if (!(CTX && CTX.turnoId)) api({ acao: 'caixasAbertos' }).then(d => { caixasCx = (d.caixas || []).filter(c => c.gaveta); desenharCx(); }).catch(() => {});
    m.querySelectorAll('[name="como"]').forEach(r => r.onchange = () => { como = r.value; desenharCx(); });
    $('[data-ok]').onclick = async (ev) => {
      const valor = centavos($('[name="valor"]').value);
      const pin = m.querySelector('[name="pin"]');
      const erro = (t) => { $('[data-erro]').textContent = t; };
      if (!(valor > 0)) return erro('Digite o valor.');
      if (!vale && valor > liquido(p)) return erro(`O máximo é ${formatarCentavos(liquido(p))}. Para pagar mais, use 💸 Dar vale.`);
      if (vale && valor <= liquido(p)) return erro(`Até ${formatarCentavos(liquido(p))} é pagamento normal (o que já ganhou). Use Pagar.`);
      if (vale && valor > maxVale) return erro(`O máximo do vale agora é ${formatarCentavos(maxVale)}.`);
      const motivo = vale ? $('[name="motivo"]').value.trim() : '';
      if (vale && motivo.length < 3) return erro('Escreva o motivo do vale.');
      if (caixinha && !escolhidos().length) return erro('Marque quem divide a caixinha.');
      if (pin && !/^\d{4,6}$/.test(pin.value.trim())) return erro(vale ? 'Digite o PIN do dono.' : 'Digite o PIN do supervisor.');
      if (como === 'dinheiro' && !(CTX && CTX.turnoId) && caixasCx && caixasCx.length > 1 && !turnoCx) return erro('Escolha de qual caixa sai o dinheiro.');
      ev.target.disabled = true;
      try {
        const r = await api({ acao: 'equipePagar', pessoaId: p.id, valorCentavos: valor, pagoComo: como, pin: pin ? pin.value.trim() : '', ...(caixinha ? { dividirEntre: escolhidos() } : {}),
          ...(como === 'dinheiro' && turnoCx && !(CTX && CTX.turnoId) ? { turnoId: turnoCx } : {}),
          ...(vale ? { vale: true, motivo, nome: p.nome } : {}) });
        m.remove();
        showToast(como === 'dinheiro' ? (r.noCaixa ? `✅ Pago e lançado no ${r.pagamento && r.pagamento.caixaNome ? r.pagamento.caixaNome : 'caixa de hoje'}.` : '✅ Pago (não achei caixa aberto para lançar a saída).') : como === 'banco' ? '✅ Pagamento pelo banco registrado.' : '✅ Pagamento por Pix registrado.', 5000);
        recibo(r.pagamento);
        try { window.dispatchEvent(new CustomEvent('dp:equipe-paga')); } catch (_) {}
        carregar();
      } catch (err) {
        if (err.dados && err.dados.codigo === 'escolherCaixa') { caixasCx = (err.dados.caixas || []).filter(c => c.gaveta); turnoCx = null; desenharCx(); }
        erro(err.message); if (pin) pin.value = ''; ev.target.disabled = false;
      }
    };
  }
  // ---------- 💸 Abater o vale: o que ela ganhou quita o vale, sem dinheiro nem Pix ----------
  function abaterVale(p) {
    if (!p) return;
    const ab = abativel(p);
    const deveDepois = Math.max(0, (Number(p.valeCentavos) || 0) - ab);
    const ficaGuardado = Math.max(0, (Number(p.aPagarCentavos) || 0) - ab);
    const m = document.createElement('div');
    m.className = 'gc-overlay';
    m.innerHTML = `
      <div class="card gc-form ep-pagar">
        <div class="ep-topo"><h3>💸 Abater o vale de ${esc(p.nome)}</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button></div>
        <div class="mb-bag-total"><span>Guardado para pagar</span><strong>${formatarCentavos(p.aPagarCentavos)}</strong></div>
        <div class="mb-bag-linha"><span>Saldo do vale</span><b>${formatarCentavos(p.valeCentavos)}</b></div>
        <div class="mb-bag-linha"><span><b>Abatido agora</b></span><b>${formatarCentavos(ab)}</b></div>
        <div class="mb-bag-linha"><span>${deveDepois ? 'Fica de vale para o próximo pagamento' : 'Vale'}</span><b>${deveDepois ? formatarCentavos(deveDepois) : 'quitado'}</b></div>
        <div class="mb-bag-linha"><span>${ficaGuardado ? 'Continua guardado (líquido a pagar)' : 'A pagar'}</span><b>${ficaGuardado ? formatarCentavos(ficaGuardado) : 'quitado'}</b></div>
        <p class="cfg-ajuda">Não sai dinheiro da gaveta nem Pix: o que ${esc(String(p.nome).split(/\s+/)[0])} ganhou paga o vale que pegou antes. Fica no histórico e na auditoria.</p>
        ${souDono() ? '' : '<label>PIN do supervisor (dono ou gerente)<input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" /></label>'}
        <p class="gc-dica" data-erro style="color:var(--danger); min-height:18px;"></p>
        <button class="btn-primary" type="button" data-ok>💸 Abater ${formatarCentavos(ab)} do vale</button>
      </div>`;
    document.body.appendChild(m);
    const $ = (q) => m.querySelector(q);
    $('[data-fechar]').onclick = () => m.remove();
    $('[data-ok]').onclick = async (ev) => {
      const pin = m.querySelector('[name="pin"]');
      if (pin && !/^\d{4,6}$/.test(pin.value.trim())) { $('[data-erro]').textContent = 'Digite o PIN do supervisor.'; return; }
      ev.target.disabled = true;
      try {
        const r = await api({ acao: 'equipeAbaterVale', pessoaId: p.id, pin: pin ? pin.value.trim() : '' });
        m.remove();
        const x = r.pagamento || {};
        showToast(`✅ ${formatarCentavos(x.valeAbatidoCentavos)} abatidos do vale.${x.valeDepoisCentavos ? ` Ainda deve ${formatarCentavos(x.valeDepoisCentavos)}.` : ' Vale quitado.'}${x.saldoDepoisCentavos ? ` Falta pagar ${formatarCentavos(x.saldoDepoisCentavos)}.` : ''}`, 6000);
        recibo(x);
        try { window.dispatchEvent(new CustomEvent('dp:equipe-paga')); } catch (_) {}
        carregar();
      } catch (err) { $('[data-erro]').textContent = err.message; if (pin) pin.value = ''; ev.target.disabled = false; }
    };
  }
  carregar();
}

// Recibo não fiscal em 2 vias (loja e funcionário) + WhatsApp
function recibo(x) {
  if (!x) return;
  const loja = String(AppState.lojaDados.nome || '').toUpperCase();
  const data = new Date(x.em || Date.now()).toLocaleString('pt-BR');
  const titulo = x.pagoComo === 'salario' ? 'VALE DESCONTADO DO SALÁRIO' : OUTROS.includes(x.tipo) ? `VALE (${(NOME_PAPEL[x.tipo] || 'EQUIPE').toUpperCase()})` : x.tipo === 'motoboy' ? 'PAGAMENTO DE MOTOBOY' : x.tipo === 'caixinha' ? 'CAIXINHA DOS GARÇONS (10%)' : 'PAGAMENTO DE GARÇOM (10%)';
  const linha = (a, b) => `<div style="display:flex;justify-content:space-between;gap:4px;"><span>${a}</span><span>${b}</span></div>`;
  const periodo = x.desdeEm ? `Período: ${dataCurta(x.desdeEm)} a ${dataCurta(x.em)}<br/>` : '';
  const recebe = (y) => (y.recebeCentavos != null ? y.recebeCentavos : y.centavos);
  const assinaturas = x.partes ? x.partes.map(y => `${linha(esc(y.nome), reais(recebe(y)))}${y.valeAbatidoCentavos ? `<small>(parte ${reais(y.centavos)}, vale descontado ${reais(y.valeAbatidoCentavos)}${y.valeDepoisCentavos ? `, ainda deve ${reais(y.valeDepoisCentavos)}` : ''})</small>` : ''}<br/>______________________________<br/>Assinatura<br/><br/>`).join('') : `______________________________<br/>Assinatura de ${esc(x.nome)}<br/><br/>`;
  const via = (nome) => `
    <div class="c"><strong>${esc(loja)}</strong><br/>RECIBO NÃO FISCAL<br/>${titulo}<br/>${esc(data)}<br/>OP: ${esc(String(x.porNome || '').split(/\s+/)[0] || '-')}</div>
    ------------------------------<br/>
    ${x.tipo === 'caixinha' ? '' : `Para: <strong>${esc(x.nome)}</strong><br/>`}${periodo}
    ${x.caixinhaCentavos ? linha('Caixinha dividida', reais(x.caixinhaCentavos)) : ''}
    ${linha('<strong>Valor pago</strong>', `<strong>${reais(x.valorCentavos)}</strong>`)}
    ${x.valeAbatidoCentavos ? linha('Vale descontado', reais(x.valeAbatidoCentavos)) : ''}
    ${x.valeCentavos ? linha('<strong>Vale (adiantamento)</strong>', reais(x.valeCentavos)) : ''}
    ${x.valeDepoisCentavos ? linha('Fica devendo de vale', reais(x.valeDepoisCentavos)) : ''}
    ${x.motivoVale ? `Motivo: ${esc(x.motivoVale)}<br/>` : ''}
    ${x.saldoDepoisCentavos > 0 ? linha('Continua guardado', reais(x.saldoDepoisCentavos)) : ''}
    ${x.motivoDesconto ? `Obs.: ${esc(x.motivoDesconto)}<br/>` : ''}
    ${x.pagoComo === 'salario' ? 'Descontado do salário (sem dinheiro)' : x.pagoComo === 'vale' ? 'Quitado com o vale (sem dinheiro)' : `Pago em: ${x.pagoComo === 'pix' ? 'Pix' : x.pagoComo === 'banco' ? 'banco (transferência)' : `dinheiro da gaveta${x.caixaNome ? ` do ${esc(x.caixaNome)}` : ''}`}`}<br/>
    ------------------------------<br/><br/>${assinaturas}
    <div class="c">Via ${nome}</div>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page { size: 58mm auto; margin: 0; } body { width: 48mm; margin: 0 auto; padding: 2mm 0; font: 11px/1.35 'Courier New', monospace; } .c { text-align: center; } .corte { border-top: 1px dashed #000; margin: 6mm 0; }</style></head><body>${via('da loja')}<div class="corte"></div>${via(x.tipo === 'motoboy' ? 'do motoboy' : OUTROS.includes(x.tipo) ? 'do funcionário' : 'do garçom')}</body></html>`;
  const texto = `*${titulo}*\n${AppState.lojaDados.nome || ''}\n${data}\n\n${x.partes ? x.partes.map(y => `${y.nome}: R$ ${reais(recebe(y))}${y.valeAbatidoCentavos ? ` (vale descontado R$ ${reais(y.valeAbatidoCentavos)})` : ''}`).join('\n') : `Para: ${x.nome}`}\nTotal: R$ ${reais(x.valorCentavos)}${x.valeCentavos ? `\nVale (adiantamento): R$ ${reais(x.valeCentavos)}` : ''}${x.valeDepoisCentavos ? `\nFica devendo de vale: R$ ${reais(x.valeDepoisCentavos)}` : ''}\n${x.pagoComo === 'salario' ? `Descontado do salário: R$ ${reais(x.valeAbatidoCentavos)} (sem dinheiro)` : x.pagoComo === 'vale' ? `Vale descontado: R$ ${reais(x.valeAbatidoCentavos)} (sem dinheiro)` : `Pago em: ${x.pagoComo === 'pix' ? 'Pix' : x.pagoComo === 'banco' ? 'banco (transferência)' : `dinheiro${x.caixaNome ? ` do ${x.caixaNome}` : ''}`}`}\n(recibo não fiscal)`;
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `
    <div class="card gc-form" style="max-width:380px; width:100%; margin:0; text-align:center;">
      <h3>🧾 Recibo do pagamento</h3>
      <p>${esc(x.nome)} · <strong>${formatarCentavos(x.valorCentavos)}</strong></p>
      <button class="btn-primary" type="button" data-imp>🖨 Imprimir (2 vias)</button>
      <a class="btn-outline-sm" style="display:block; margin-top:8px;" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(texto)}">📲 Enviar no WhatsApp</a>
      <button class="btn-outline-sm" type="button" data-fechar style="width:100%; margin-top:8px;">Fechar</button>
    </div>`;
  document.body.appendChild(ov);
  ov.querySelector('[data-fechar]').onclick = () => ov.remove();
  ov.querySelector('[data-imp]').onclick = () => {
    const fr = document.createElement('iframe');
    fr.style.cssText = 'position:fixed; width:0; height:0; border:0; right:0; bottom:0;';
    fr.onload = () => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (_) {} setTimeout(() => fr.remove(), 60000); };
    fr.srcdoc = html;
    document.body.appendChild(fr);
  };
}
