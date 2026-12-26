// 🧾 Contas a pagar e fluxo de caixa (versão enxuta, auditoria 17/12/2026).
// Contas: lojas/{l}/contas_pagar (só o dono lê e grava; ninguém apaga, errou → "cancelada").
// Fluxo: entradas e saídas do caixa vêm dos fechamentos selados (/api/pdv acao 'dinheiro', Pro);
// contas pagas entram no dia em que foram pagas; contas abertas viram a previsão dos próximos dias.
import { db, auth, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { apiCaixa, gavetaAgora } from './turno.js';
import { collection, query, where, getDocs, addDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const reais = (c) => formatarCentavos(Number(c) || 0);
const n = (v) => Number(v) || 0;
const dd = (x) => String(x).padStart(2, '0');
export const CATEGORIAS = ['Fornecedor / ingredientes', 'Embalagens', 'Aluguel', 'Luz, água e gás', 'Internet e telefone', 'Impostos e taxas', 'Equipe', 'Manutenção', 'Marketing', 'Outros'];
const FORMAS = ['Pix', 'Boleto', 'Transferência', 'Cartão', 'Débito automático'];
// De onde saiu o dinheiro de uma conta paga (pagoDe). 'gaveta' também lança a despesa no caixa aberto,
// então no fluxo ela entra em "Despesas do caixa" (quando o caixa fecha) e não de novo em "Contas pagas".
export const ORIGENS = {
  gaveta: { icone: '💵', nome: 'Da gaveta do caixa', dica: 'Lança a despesa no caixa aberto: a gaveta continua batendo.' },
  banco: { icone: '🏦', nome: 'Da conta do banco / Pix da loja', dica: 'Não mexe na gaveta.' },
  cofre: { icone: '🔐', nome: 'Do cofre (dinheiro já tirado do caixa)', dica: 'Malote ou sangria guardada. Não mexe na gaveta.' },
  outro: { icone: '👤', nome: 'Outro (dinheiro do dono, cartão pessoal)', dica: 'Não mexe na gaveta.' }
};
// Conta paga entra no fluxo como "Contas pagas"? (a da gaveta já entra como despesa do caixa)
export const contaNoFluxo = (c) => c.pagoDe !== 'gaveta';
// Histórico de baixas da conta (quem/quando/forma/origem). Conta antiga, de antes do histórico,
// vira uma baixa só, com os campos de sempre. Baixa parcial fica aqui e o saldo continua em aberto.
export function pagamentosDaConta(c) {
  if (Array.isArray(c.pagamentos) && c.pagamentos.length) return c.pagamentos;
  if (c.status === 'paga' && c.pagaEm) return [{ pagamentoId: null, valorCentavos: n(c.pagaValorCentavos || c.valorCentavos), pagaEm: c.pagaEm, pagoDe: c.pagoDe || null, formaPagamento: c.formaPagamento || null, pagoTurnoId: c.pagoTurnoId || null, pagoPorNome: c.pagoPorNome || null }];
  return [];
}
export const pagoDaContaCentavos = (c) => pagamentosDaConta(c).reduce((a, p) => a + n(p.valorCentavos), 0);
export const saldoDaContaCentavos = (c) => Math.max(0, n(c.valorCentavos) - pagoDaContaCentavos(c));
// Pagar/cancelar vai pelo servidor (/api/contas-pagar): é ele que garante que duas telas não
// lançam a mesma despesa duas vezes e que a baixa parcial guarda o saldo e o histórico.
async function apiContas(corpo) {
  const token = await auth.currentUser.getIdToken();
  const r = await fetch('/api/contas-pagar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível concluir agora.');
  return d;
}

// Dia de hoje no fuso da loja (YYYY-MM-DD)
export function hojeNaLoja(fuso = 'America/Sao_Paulo', agora = new Date()) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora); }
  catch (_) { return agora.toISOString().slice(0, 10); }
}
export function somarDias(iso, dias) {
  const [a, m, d] = iso.split('-').map(Number);
  const x = new Date(Date.UTC(a, m - 1, d + dias));
  return `${x.getUTCFullYear()}-${dd(x.getUTCMonth() + 1)}-${dd(x.getUTCDate())}`;
}
const dataBr = (iso) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '';
function centavosDe(texto) {
  const v = Math.round(Number(String(texto || '').trim().replace(/\s|R\$/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) * 100);
  return Number.isFinite(v) ? v : NaN;
}

// Fluxo do mês, dia a dia (pura, para teste): grupos = resposta 'dinheiro' por dia; pagas = contas pagas no mês
export function montarFluxo(ano, mes, grupos, pagas, abertas, hoje) {
  const dias = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const pref = `${ano}-${dd(mes)}`;
  const linhas = [];
  let acumulado = 0;
  for (let d = 1; d <= dias; d++) {
    const dia = `${pref}-${dd(d)}`;
    const g = grupos[dia] || {};
    const entradas = n(g.total);
    const saidasCaixa = n(g.despesas) + n(g.equipe);
    // Cada baixa conta no dia e na origem dela (baixa parcial do banco entra; a da gaveta já é despesa do caixa)
    const contas = pagas.reduce((a, c) => a + pagamentosDaConta(c)
      .filter(p => p.pagaEm === dia && p.pagoDe !== 'gaveta')
      .reduce((x, p) => x + n(p.valorCentavos), 0), 0);
    // Depois de hoje: o que está para vencer entra como previsão (só o saldo que falta)
    const previstas = dia > hoje ? abertas.filter(c => c.vencimento === dia).reduce((a, c) => a + saldoDaContaCentavos(c), 0) : 0;
    const sangrias = n(g.sangrias); // interno: só muda o dinheiro de lugar, não é despesa (igual ao Fluxo)
    const saldo = entradas - saidasCaixa - contas - previstas;
    acumulado += saldo;
    if (entradas || saidasCaixa || contas || previstas) linhas.push({ dia, entradas, saidasCaixa, contas, previstas, sangrias, saldo, acumulado });
  }
  const tot = linhas.reduce((a, l) => ({ entradas: a.entradas + l.entradas, saidasCaixa: a.saidasCaixa + l.saidasCaixa, contas: a.contas + l.contas, previstas: a.previstas + l.previstas }), { entradas: 0, saidasCaixa: 0, contas: 0, previstas: 0 });
  // Vencidas: abertas com vencimento antes de hoje (qualquer mês)
  const vencidas = abertas.filter(c => c.vencimento < hoje);
  return { linhas, tot, saldoMes: tot.entradas - tot.saidasCaixa - tot.contas - tot.previstas, vencidasCentavos: vencidas.reduce((a, c) => a + saldoDaContaCentavos(c), 0), vencidas: vencidas.length };
}

export function montarContasEFluxo(box, { inicio = 'contas' } = {}) {
  const fuso = (AppState.lojaDados && AppState.lojaDados.fusoHorario) || 'America/Sao_Paulo';
  const hoje = hojeNaLoja(fuso);
  const col = () => collection(db, 'lojas', AppState.lojaId, 'contas_pagar');
  const st = { aba: 'contas', mes: hoje.slice(0, 7), abertas: [], pagasMes: [] };
  box.innerHTML = `
    <div class="rl-periodos" style="margin-bottom:10px;">
      <button type="button" class="rl-chip" data-sub="contas">🧾 Contas a pagar</button>
      <button type="button" class="rl-chip" data-sub="fluxo">📈 Fluxo de caixa</button>
    </div>
    <div data-sub-corpo></div>`;
  const corpo = box.querySelector('[data-sub-corpo]');

  async function carregarAbertas() {
    const s = await getDocs(query(col(), where('status', '==', 'aberta')));
    st.abertas = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)));
  }
  async function carregarPagas(mesIso) {
    const [a, m] = mesIso.split('-').map(Number);
    const fim = `${m === 12 ? a + 1 : a}-${dd(m === 12 ? 1 : m + 1)}-01`;
    const s = await getDocs(query(col(), where('pagaEm', '>=', `${mesIso}-01`), where('pagaEm', '<', fim)));
    const pagas = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => c.status === 'paga');
    // Baixa parcial de conta ainda aberta (ou cancelada depois) também é dinheiro que saiu no mês:
    // entra pelo histórico, sem duplicar a conta que já veio como paga.
    const ids = new Set(pagas.map(c => c.id));
    for (const c of st.abertas) {
      if (!ids.has(c.id) && pagamentosDaConta(c).some(pg => pg.pagaEm >= `${mesIso}-01` && pg.pagaEm < fim)) pagas.push(c);
    }
    return pagas;
  }

  async function telaContas() {
    corpo.innerHTML = `
      <form class="card" data-nova style="padding:12px; margin-bottom:12px;">
        <strong>Nova conta</strong>
        <div class="gc-linha">
          <div><label>Descrição<input name="descricao" maxlength="120" required placeholder="Ex.: queijo, aluguel de janeiro" /></label></div>
          <div><label>Fornecedor<input name="fornecedor" maxlength="80" placeholder="Opcional" /></label></div>
        </div>
        <div class="gc-linha">
          <div><label>Categoria<select name="categoria">${CATEGORIAS.map(c => `<option>${esc(c)}</option>`).join('')}</select></label></div>
          <div><label>Valor (R$)<input name="valor" inputmode="decimal" required placeholder="0,00" /></label></div>
          <div><label>Vencimento<input name="vencimento" type="date" required value="${hoje}" /></label></div>
        </div>
        <p class="gc-dica" style="margin:6px 0;">📌 Um dia antes e no dia do vencimento, a conta aparece no <b>Mural de avisos</b> da tela inicial. Vencida e sem pagar, continua lá em vermelho até você marcar "Pagar".</p>
        <button type="submit" class="btn-primary">➕ Lançar conta</button>
      </form>
      <div data-lista><p class="gc-dica">Carregando...</p></div>`;
    corpo.querySelector('[data-nova]').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      const valor = centavosDe(f.valor.value);
      if (!(valor > 0)) return showToast('Digite o valor da conta.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f.vencimento.value)) return showToast('Escolha o vencimento.');
      const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
      try {
        await addDoc(col(), {
          descricao: f.descricao.value.trim().slice(0, 120), fornecedor: f.fornecedor.value.trim().slice(0, 80) || null, categoria: f.categoria.value,
          valorCentavos: valor, vencimento: f.vencimento.value, status: 'aberta', criadoPor: auth.currentUser.uid, criadoEm: serverTimestamp()
        });
        showToast('Conta lançada.');
        f.reset(); f.vencimento.value = hoje;
        await listar();
      } catch (err) { console.error(err); showToast('Não foi possível lançar agora.'); }
      btn.disabled = false;
    };
    await listar();
  }

  async function listar() {
    const lista = corpo.querySelector('[data-lista]');
    try {
      await carregarAbertas();
      const pagas = (await carregarPagas(hoje.slice(0, 7))).sort((a, b) => String(b.pagaEm).localeCompare(String(a.pagaEm)));
      const em7 = somarDias(hoje, 7);
      const vencidas = st.abertas.filter(c => c.vencimento < hoje);
      const semana = st.abertas.filter(c => c.vencimento >= hoje && c.vencimento <= em7);
      const soma = (l) => l.reduce((a, c) => a + saldoDaContaCentavos(c), 0);
      const linha = (c) => {
        const jaPago = pagoDaContaCentavos(c);
        return `<div class="pa-log${c.vencimento < hoje ? ' alerta' : ''}">
          <span><strong>${esc(c.descricao)}</strong> · ${jaPago ? `falta <b>${reais(saldoDaContaCentavos(c))}</b> de ${reais(c.valorCentavos)} (já pago ${reais(jaPago)})` : reais(c.valorCentavos)} · vence ${dataBr(c.vencimento)}${c.vencimento < hoje ? ' (vencida)' : c.vencimento === hoje ? ' (hoje)' : ''}
          <small>${esc(c.categoria || '')}${c.fornecedor ? ` · ${esc(c.fornecedor)}` : ''}</small></span>
          <span style="display:flex; gap:6px;"><button type="button" class="btn-outline-sm" data-pagar="${c.id}">Pagar</button><button type="button" class="btn-outline-sm" data-cancelar="${c.id}">Cancelar</button></span>
        </div>`;
      };
      // Histórico do mês, baixa por baixa: quem pagou, quando, de onde e como. Não some se a conta
      // ainda está aberta (parcial) nem se for cancelada depois.
      const baixasMes = pagas.flatMap(c => pagamentosDaConta(c)
        .filter(pg => String(pg.pagaEm || '').startsWith(hoje.slice(0, 7)))
        .map(pg => ({ c, pg })))
        .sort((x, y) => String(y.pg.pagaEm).localeCompare(String(x.pg.pagaEm)));
      const linhaBaixa = ({ c, pg }) => `<div class="pa-log"><span>${esc(c.descricao)} · <b>${reais(pg.valorCentavos)}</b> · pago ${dataBr(pg.pagaEm)}${ORIGENS[pg.pagoDe] ? ` · ${ORIGENS[pg.pagoDe].icone} ${esc(ORIGENS[pg.pagoDe].nome.replace(/ \(.*\)$/, ''))}` : ''}${pg.formaPagamento ? ` · ${esc(pg.formaPagamento)}` : ''}${pg.pagoPorNome ? ` · por ${esc(String(pg.pagoPorNome).split(/\s+/)[0])}` : ''}${c.status === 'aberta' ? ` · <b>falta ${reais(saldoDaContaCentavos(c))}</b>` : c.status === 'cancelada' ? ' · conta cancelada depois' : ''}</span></div>`;
      lista.innerHTML = `
        <p class="gc-dica">${vencidas.length ? `⚠️ ${vencidas.length} vencida(s): ${reais(soma(vencidas))}. ` : ''}Próximos 7 dias: ${reais(soma(semana))}. Em aberto no total: ${reais(soma(st.abertas))}.</p>
        <h4 style="margin:12px 0 6px;">A pagar (${st.abertas.length})</h4>
        ${st.abertas.map(linha).join('') || '<p class="gc-dica">Nenhuma conta em aberto.</p>'}
        <h4 style="margin:14px 0 6px;">Pagamentos neste mês (${baixasMes.length})</h4>
        ${baixasMes.map(linhaBaixa).join('') || '<p class="gc-dica">Nenhum pagamento ainda.</p>'}
        <p class="gc-dica">Ao tocar em <b>Pagar</b>, escolha de onde saiu o dinheiro. Se foi <b>da gaveta</b>, a despesa entra sozinha no caixa aberto e a gaveta continua batendo.</p>`;
      lista.querySelectorAll('[data-pagar]').forEach(b => b.onclick = () => pagar(st.abertas.find(c => c.id === b.dataset.pagar)));
      lista.querySelectorAll('[data-cancelar]').forEach(b => b.onclick = async () => {
        const c = st.abertas.find(x => x.id === b.dataset.cancelar);
        const jaPago = c ? pagoDaContaCentavos(c) : 0;
        if (!confirm(jaPago
          ? `Cancelar esta conta? Ela sai da lista, mas o pagamento de ${reais(jaPago)} já feito continua no histórico.`
          : 'Cancelar esta conta? Ela sai da lista, mas fica guardada.')) return;
        try { await apiContas({ acao: 'cancelar', contaId: b.dataset.cancelar }); await listar(); }
        catch (err) { console.error(err); showToast(err.message || 'Não foi possível cancelar agora.'); }
      });
    } catch (err) { console.error(err); lista.innerHTML = '<p class="gc-dica">Não foi possível carregar as contas agora.</p>'; }
  }

  async function caixasAbertos() {
    const s = await getDocs(query(collection(db, 'lojas', AppState.lojaId, 'turnos'), where('status', '==', 'aberto')));
    const lista = s.docs.map(d => ({ id: d.id, ...d.data() }));
    // Quanto tem na gaveta de cada um agora (não deixa pagar mais do que tem)
    await Promise.all(lista.map(async t => { try { t.gaveta = await gavetaAgora(t.id); } catch (err) { console.error(err); t.gaveta = null; } }));
    return lista;
  }
  const nomeCaixa = (t) => `${t.terminalId || 'Caixa da loja'}${t.numeroTurno ? ` · turno ${dd(t.numeroTurno)}` : ''}${t.operadorNome ? ` · ${String(t.operadorNome).split(/\s+/)[0]}` : ''}${t.gaveta != null ? ` · tem ${reais(t.gaveta)}` : ''}`;

  // 💸 Pagar: pergunta DE ONDE saiu o dinheiro. Quem grava é o servidor (conta + despesa do caixa
  // numa gravação só, com chave de idempotência): duas telas não lançam a mesma despesa duas vezes.
  async function pagar(c) {
    if (!c) return;
    const saldo = saldoDaContaCentavos(c);
    const jaPago = pagoDaContaCentavos(c);
    // Chave desta janela: se a internet cair e tentar de novo aqui, o servidor reconhece e não dobra.
    const pagamentoId = (crypto.randomUUID ? crypto.randomUUID() : `pg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    let abertos = [];
    try { abertos = await caixasAbertos(); } catch (err) { console.error(err); }
    const ov = document.createElement('div');
    ov.className = 'gc-overlay';
    ov.innerHTML = `
      <div class="card gc-form cp-janela" role="dialog" aria-modal="true" aria-labelledby="cp-tit" style="max-width:440px; width:100%;">
        <h3 id="cp-tit">💸 Pagar conta</h3>
        <p class="gc-dica" style="margin:0 0 8px;"><b>${esc(c.descricao)}</b> · ${jaPago ? `falta <b>${reais(saldo)}</b> de ${reais(c.valorCentavos)} (já pago ${reais(jaPago)})` : reais(c.valorCentavos)} · vence ${dataBr(c.vencimento)}</p>
        <strong class="cp-perg">1. De onde saiu o dinheiro?</strong>
        <div class="cp-origens">${Object.entries(ORIGENS).map(([k, o]) => {
          const off = k === 'gaveta' && !abertos.length;
          return `<button type="button" class="cp-origem" data-origem="${k}" ${off ? 'disabled' : ''}><i>${o.icone}</i><span>${esc(o.nome)}<small>${off ? 'Nenhum caixa aberto agora' : k === 'gaveta' && abertos.length === 1 && abertos[0].gaveta != null ? `Na gaveta agora: ${reais(abertos[0].gaveta)}. ${esc(o.dica)}` : esc(o.dica)}</small></span></button>`;
        }).join('')}</div>
        <div data-passo2 hidden>
          <strong class="cp-perg">2. Confirme</strong>
          <label data-qual-caixa hidden style="display:none">Qual caixa?<select data-turno>${abertos.map(t => `<option value="${esc(t.id)}">${esc(nomeCaixa(t))}</option>`).join('')}</select></label>
          <label data-forma>Como pagou?<select data-forma-sel>${FORMAS.map(f => `<option>${esc(f)}</option>`).join('')}</select></label>
          <div class="gc-linha">
            <div><label>Valor pago (R$)<input data-valor inputmode="decimal" value="${(saldo / 100).toFixed(2).replace('.', ',')}" /></label></div>
            <div><label>Dia do pagamento<input data-dia type="date" value="${hoje}" max="${hoje}" /></label></div>
          </div>
          <label data-quitar-linha hidden style="display:none"><input type="checkbox" data-quitar /> É o valor final (teve desconto): quitar a conta assim mesmo</label>
          <p class="gc-dica cp-efeito" data-efeito></p>
        </div>
        <p class="mu-erro" role="alert" hidden data-erro></p>
        <div class="mu-botoes" style="display:flex; gap:8px; justify-content:flex-end; margin-top:10px;">
          <button type="button" class="btn-outline" data-cancelar>Cancelar</button>
          <button type="button" class="btn-primary" data-ok disabled>✅ Marcar como paga</button>
        </div>
      </div>`;
    document.body.appendChild(ov);
    const $ = (q) => ov.querySelector(q);
    let origem = null;
    const fechar = () => ov.remove();
    $('[data-cancelar]').onclick = fechar;
    ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
    const turnoEscolhido = () => { const id = $('[data-turno]').value || (abertos[0] && abertos[0].id); return abertos.find(t => t.id === id) || null; };
    const efeito = () => {
      if (!origem) return;
      const v = centavosDe($('[data-valor]').value);
      const val = v > 0 ? reais(v) : 'o valor';
      const t = origem === 'gaveta' ? turnoEscolhido() : null;
      const falta = t && t.gaveta != null && v > t.gaveta;
      $('[data-ok]').disabled = !origem || Boolean(falta);
      if (falta) {
        $('[data-efeito]').innerHTML = `⛔ <b>A gaveta não tem esse dinheiro.</b> Pelo caixa, tem <b>${reais(Math.max(0, t.gaveta))}</b> agora e a conta é de <b>${val}</b>. Se pagou com dinheiro de fora (cofre, banco, do seu bolso), escolha outra opção acima. Se colocou dinheiro na gaveta, lance antes um <b>suprimento</b> no caixa.`;
        return;
      }
      const parcial = v > 0 && v < saldo && !$('[data-quitar]').checked;
      const linhaQuitar = $('[data-quitar-linha]');
      linhaQuitar.hidden = !(v > 0 && v < saldo);
      linhaQuitar.style.display = v > 0 && v < saldo ? '' : 'none';
      $('[data-ok]').textContent = parcial ? `✅ Registrar pagamento de ${val}` : '✅ Marcar como paga';
      const resto = parcial
        ? `<br>🧾 Pagamento parcial: a conta continua aberta faltando <b>${reais(saldo - v)}</b>${jaPago ? ` (já pago ${reais(jaPago + v)} de ${reais(c.valorCentavos)})` : ''}.`
        : v > 0 && v < saldo ? `<br>🧾 Com desconto de <b>${reais(saldo - v)}</b>: a conta fica quitada.` : '';
      $('[data-efeito]').innerHTML = (origem === 'gaveta'
        ? `${t && t.gaveta != null ? `💵 Na gaveta agora: <b>${reais(t.gaveta)}</b>. Depois de pagar: <b>${reais(t.gaveta - v)}</b>.<br>` : ''}➖ Sai <b>${val}</b> da gaveta do caixa escolhido (vira uma despesa "Conta: ${esc(c.descricao.slice(0, 60))}"). No fluxo de caixa ela aparece em <b>Despesas do caixa</b>, uma vez só.`
        : `A gaveta do caixa <b>não muda</b>. No fluxo de caixa, <b>${val}</b> entra em <b>Contas pagas</b> no dia escolhido.`) + resto;
    };
    ov.querySelectorAll('[data-origem]').forEach(b => b.onclick = () => {
      origem = b.dataset.origem;
      ov.querySelectorAll('[data-origem]').forEach(x => x.classList.toggle('ativo', x === b));
      $('[data-passo2]').hidden = false;
      // (style.display: o CSS dos rótulos do formulário passa por cima do atributo hidden)
      const mostra = (q, sim) => { const el = $(q); el.hidden = !sim; el.style.display = sim ? '' : 'none'; };
      mostra('[data-qual-caixa]', origem === 'gaveta' && abertos.length > 1);
      mostra('[data-forma]', origem === 'banco');
      // Da gaveta é sempre hoje (o dinheiro sai do caixa aberto agora)
      const dia = $('[data-dia]');
      if (origem === 'gaveta') { dia.value = hoje; dia.disabled = true; } else dia.disabled = false;
      efeito();
    });
    $('[data-valor]').oninput = efeito;
    $('[data-quitar]').onchange = efeito;
    $('[data-turno]').onchange = efeito;
    $('[data-ok]').onclick = async (e) => {
      const btn = e.currentTarget;
      const erro = $('[data-erro]');
      const mostrar = (t) => { erro.textContent = t; erro.hidden = false; };
      const valor = centavosDe($('[data-valor]').value);
      if (!(valor > 0)) return mostrar('Digite o valor pago. Ex.: 150,00');
      const pagaEm = origem === 'gaveta' ? hoje : $('[data-dia]').value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(pagaEm) || pagaEm > hoje) return mostrar('Escolha o dia do pagamento (hoje ou antes).');
      const forma = origem === 'banco' ? $('[data-forma-sel]').value : origem === 'outro' ? 'Outro' : 'Dinheiro';
      const turnoId = origem === 'gaveta' ? ($('[data-turno]').value || (abertos[0] && abertos[0].id)) : null;
      if (origem === 'gaveta' && !turnoId) return mostrar('Nenhum caixa aberto. Abra o caixa ou escolha outra opção.');
      if (origem === 'gaveta') {
        // Confere de novo na hora (alguém pode ter tirado dinheiro desde que a janela abriu)
        try { const agora = await gavetaAgora(turnoId); if (valor > agora) return mostrar(`A gaveta deste caixa tem só ${reais(Math.max(0, agora))} agora. Escolha outra opção ou lance um suprimento antes.`); }
        catch (err) { console.error(err); return mostrar('Não deu para conferir quanto tem na gaveta agora. Confira a internet e tente de novo.'); }
      }
      btn.disabled = true;
      try {
        const r = await apiContas({
          acao: 'pagar', contaId: c.id, pagamentoId, origem, valorCentavos: valor,
          pagaEm, formaPagamento: forma, turnoId, quitar: $('[data-quitar]').checked
        });
        fechar();
        showToast(r.jaRegistrado
          ? '✅ Este pagamento já estava registrado. Nada foi lançado duas vezes.'
          : !r.quitada
            ? `✅ Pagamento de ${reais(valor)} registrado. Falta ${reais(r.saldoCentavos)} nesta conta.`
            : origem === 'gaveta' ? '✅ Conta paga e despesa lançada no caixa.' : '✅ Conta paga.');
        await listar();
      } catch (err) {
        console.error(err);
        mostrar(err.message || 'Não foi possível marcar como paga agora. Confira a internet.');
        btn.disabled = false;
      }
    };
  }

  async function telaFluxo() {
    corpo.innerHTML = `
      <label>Mês<input type="month" data-mes value="${st.mes}" /></label>
      <div data-fluxo><p class="gc-dica">Carregando...</p></div>`;
    const inp = corpo.querySelector('[data-mes]');
    const desenhar = async () => {
      const alvo = corpo.querySelector('[data-fluxo]');
      st.mes = inp.value || st.mes;
      const [ano, mes] = st.mes.split('-').map(Number);
      alvo.innerHTML = '<p class="gc-dica">Carregando...</p>';
      let grupos = {};
      let aviso = '';
      try { grupos = (await apiCaixa({ acao: 'dinheiro', ano, mes })).grupos || {}; }
      catch (err) { aviso = err.status === 403 ? 'As vendas do caixa entram aqui no plano Pro. Abaixo, só as contas.' : 'Não foi possível ler as vendas agora; abaixo, só as contas.'; }
      try {
        await carregarAbertas();
        const pagas = await carregarPagas(st.mes);
        const f = montarFluxo(ano, mes, grupos, pagas, st.abertas, hoje);
        alvo.innerHTML = `
          ${aviso ? `<p class="gc-dica">${esc(aviso)}</p>` : ''}
          <div class="gc-linha" style="margin:8px 0;">
            <div><small>Entradas (vendas)</small><br><strong>${reais(f.tot.entradas)}</strong></div>
            <div><small>Saídas</small><br><strong>${reais(f.tot.saidasCaixa + f.tot.contas)}</strong></div>
            <div><small>A vencer no mês</small><br><strong>${reais(f.tot.previstas)}</strong></div>
            <div><small>Saldo do mês</small><br><strong>${reais(f.saldoMes)}</strong></div>
          </div>
          ${f.vencidas ? `<p class="gc-dica">⚠️ ${f.vencidas} conta(s) vencida(s) sem pagar: ${reais(f.vencidasCentavos)} (fora da conta acima).</p>` : ''}
          <div style="overflow-x:auto;"><table class="rl-tabela" style="width:100%; font-size:13px;">
            <thead><tr><th>Dia</th><th>Entradas</th><th>Despesas do caixa</th><th>Contas pagas</th><th>Sangria (interno)</th><th>A vencer</th><th>Saldo</th><th>Acumulado</th></tr></thead>
            <tbody>${f.linhas.map(l => `<tr${l.dia === hoje ? ' style="font-weight:600;"' : ''}><td>${dataBr(l.dia)}</td><td>${reais(l.entradas)}</td><td>${l.saidasCaixa ? reais(l.saidasCaixa) : ''}</td><td>${l.contas ? reais(l.contas) : ''}</td><td>${l.sangrias ? reais(l.sangrias) : ''}</td><td>${l.previstas ? reais(l.previstas) : ''}</td><td>${reais(l.saldo)}</td><td>${reais(l.acumulado)}</td></tr>`).join('') || '<tr><td colspan="8">Nada neste mês.</td></tr>'}</tbody>
          </table></div>
          <p class="gc-dica">Conta paga com dinheiro da gaveta aparece em <b>Despesas do caixa</b> (quando o caixa fecha), não em Contas pagas, para não contar duas vezes. Entradas são as vendas dos caixas fechados, pelo dia em que o caixa abriu; cartão e apps caem no banco depois (o app não sabe quando). Sangria não é saída nem despesa, em nenhum período: o dinheiro só muda de lugar (coluna Sangria (interno), fora do saldo). Dia da loja, vira às 5h — o mesmo critério do Fluxo e do painel.</p>`;
      } catch (err) { console.error(err); alvo.innerHTML = '<p class="gc-dica">Não foi possível montar o fluxo agora.</p>'; }
    };
    inp.onchange = desenhar;
    await desenhar();
  }

  const abrir = (aba) => {
    st.aba = aba;
    box.querySelectorAll('[data-sub]').forEach(b => b.classList.toggle('ativo', b.dataset.sub === aba));
    (aba === 'fluxo' ? telaFluxo() : telaContas()).catch(err => { console.error(err); corpo.innerHTML = '<p class="gc-dica">Não foi possível abrir agora.</p>'; });
  };
  box.querySelectorAll('[data-sub]').forEach(b => b.onclick = () => abrir(b.dataset.sub));
  abrir(inicio === 'fluxo' ? 'fluxo' : 'contas');
}
