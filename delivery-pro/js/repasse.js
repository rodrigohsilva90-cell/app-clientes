// Painel do dono: regra de repasse dos motoboys e acerto de turno (com histórico e planilha).
import { auth, db, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg, chaveCfg, barraCfg, ligarCfg } from './ui.js';
import { abrirEquipeAPagar } from './equipe-pagar.js';
import { doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const reais = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
const centavos = (t) => Math.round((Number(String(t || '').replace(/\./g, '').replace(',', '.')) || 0) * 100);

// Aberto pelo caixa (PDV): o dinheiro entra/sai da gaveta DESTE caixa. ctx = { terminalId, terminalNome, turnoId, gaveta, dono, operador }
let CTX = null;
// 🔐 Quem está no próprio caixa aberto (ou o gerente) confirma o acerto com o PIN dele (pedido do dono, 21/12/2026); o servidor diz qual
let PIN_PROPRIO = false;
const rotuloPin = () => (PIN_PROPRIO ? 'Seu PIN (o mesmo de entrar no caixa)' : 'PIN do supervisor');
const souDono = () => (CTX ? Boolean(CTX.dono) : AppState.papelLoja === 'dono');
async function api(corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo na sua conta.');
  const doCaixa = CTX && CTX.turnoId ? { terminalId: CTX.terminalId, turnoId: CTX.turnoId } : {};
  const r = await fetch('/api/acertos', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...doCaixa, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const err = new Error(d.erro || 'Não foi possível carregar.'); err.dados = d; throw err; }
  return d;
}

// ---------------- Regra de repasse ----------------
export function abrirConfigRepasse() {
  const r = AppState.lojaDados.repasse || {};
  const faixas = Array.isArray(r.faixas) && r.faixas.length ? r.faixas : [{ ateKm: 2, centavos: 500 }, { ateKm: 4, centavos: 700 }, { ateKm: 99, centavos: 1000 }];
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia dp-forma';
  overlay.innerHTML = `
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('🛵', 'Repasse dos motoboys', 'Quanto cada motoboy ganha. O acerto do fim do dia sai calculado.')}
      <div class="cfg-rolagem">
        <div class="cfg-exemplo" data-exemplo></div>
        <p class="cfg-secao">💵 Diária</p>
        <label>Diária por dia trabalhado (R$, 0 se não paga)<input name="diaria" inputmode="decimal" value="${reais(r.diariaCentavos)}" /></label>
        <p class="cfg-secao">🛵 Cada entrega</p>
        <div class="cfg-opcoes coluna" role="radiogroup" aria-label="Como paga cada entrega">
          <label class="cfg-opcao"><input type="radio" name="tipo" value="fixo" ${!r.tipo || r.tipo === 'fixo' ? 'checked' : ''} /><span>Valor fixo por entrega<small>O mesmo valor em qualquer corrida.</small></span></label>
          <label class="cfg-opcao"><input type="radio" name="tipo" value="taxa" ${r.tipo === 'taxa' ? 'checked' : ''} /><span>Parte da taxa de entrega<small>Uma % do que o cliente pagou de entrega.</small></span></label>
          <label class="cfg-opcao"><input type="radio" name="tipo" value="faixas" ${r.tipo === 'faixas' ? 'checked' : ''} /><span>Por distância (faixas de km)<small>Ex.: até 2 km R$ 5, até 4 km R$ 7.</small></span></label>
          <label class="cfg-opcao"><input type="radio" name="tipo" value="km" ${r.tipo === 'km' ? 'checked' : ''} /><span>Por km<small>Taxa base + um valor por km.</small></span></label>
        </div>
        <div data-bloco="fixo"><label>Valor por entrega (R$)<input name="porEntrega" inputmode="decimal" value="${reais(r.porEntregaCentavos || 500)}" /></label></div>
        <div data-bloco="taxa"><label>Quanto da taxa vai para o motoboy (%)<input name="percentual" type="number" min="1" max="100" value="${esc(r.percentualTaxa || 100)}" /></label></div>
        <div data-bloco="km">
          <div class="cfg-linha2">
            <label>Taxa base (R$)<input name="taxaBase" inputmode="decimal" value="${reais(r.taxaBaseCentavos ?? 300)}" /></label>
            <label>Por km (R$)<input name="porKm" inputmode="decimal" value="${reais(r.porKmCentavos ?? 100)}" /></label>
          </div>
          <p class="cfg-ajuda" data-sim-km></p>
        </div>
        <div data-bloco="faixas">
          ${faixas.slice(0, 4).map((f, i) => `<div class="cfg-linha2"><label>${i + 1}ª faixa: até (km)<input name="km${i}" inputmode="decimal" value="${esc(String(f.ateKm).replace('.', ','))}" /></label><label>Paga (R$)<input name="vf${i}" inputmode="decimal" value="${reais(f.centavos)}" /></label></div>`).join('')}
        </div>
        <label>Piso mínimo por corrida (R$)<input name="minimo" inputmode="decimal" value="${reais(r.minimoCentavos)}" /></label>
        <p class="cfg-ajuda">Vale também quando o cliente ganha frete grátis.</p>
        <p class="cfg-secao">📦 Vários pedidos na mesma saída</p>
        <div class="cfg-opcoes coluna" role="radiogroup" aria-label="Vários pedidos na mesma saída">
          <label class="cfg-opcao"><input type="radio" name="agrupada" value="integral_por_pedido" ${r.regraEntregaAgrupada !== 'adicional_parada' ? 'checked' : ''} /><span>Paga cada pedido inteiro<small>Cada entrega conta como uma corrida.</small></span></label>
          <label class="cfg-opcao"><input type="radio" name="agrupada" value="adicional_parada" ${r.regraEntregaAgrupada === 'adicional_parada' ? 'checked' : ''} /><span>1º pedido inteiro + adicional por parada<small>As outras paradas pagam só o adicional.</small></span></label>
        </div>
        <div data-agrupada><label>Adicional por parada extra (R$)<input name="adicionalParada" inputmode="decimal" value="${reais(r.adicionalParadaCentavos ?? 200)}" /></label></div>
        <p class="cfg-secao">🌧 Chuva / horário nobre</p>
        <label>Adicional por entrega (R$)<input name="chuva" inputmode="decimal" value="${reais(r.adicionalChuvaCentavos)}" /></label>
        ${chaveCfg('chuvaAtiva', r.chuvaAtiva, 'Adicional ligado agora', 'Vale para os pedidos que entrarem a partir de agora.')}
        <p class="cfg-secao">🎯 Meta do turno</p>
        <div class="cfg-linha2">
          <label>Entregas (0 = sem meta)<input name="meta" type="number" min="0" max="200" value="${esc(r.metaEntregas || 0)}" /></label>
          <label>Bônus (R$)<input name="bonus" inputmode="decimal" value="${reais(r.bonusMetaCentavos)}" /></label>
        </div>
      </div>
      ${barraCfg()}
    </form>`;
  document.body.appendChild(overlay);
  const form = overlay.querySelector('form');
  const cfg = ligarCfg(overlay);
  const mostrar = () => overlay.querySelectorAll('[data-bloco]').forEach(b => b.classList.toggle('hidden', b.dataset.bloco !== form.tipo.value));
  form.querySelectorAll('input[name="tipo"]').forEach(x => x.onchange = mostrar);
  mostrar();
  // Prévia do "por km" (1, 3 e 5 km), com o piso mínimo; o km é arredondado para cima de 0,5 em 0,5
  const simular = () => {
    const base = centavos(form.taxaBase.value), km = centavos(form.porKm.value), piso = centavos(form.minimo.value);
    overlay.querySelector('[data-sim-km]').innerHTML = 'Exemplo: ' + [1, 3, 5].map(k => `${k} km = <strong>${formatarCentavos(Math.max(base + k * km, piso))}</strong>`).join(' · ');
    overlay.querySelector('[data-agrupada]').classList.toggle('hidden', form.agrupada.value !== 'adicional_parada');
    // Exemplo de um turno: 10 entregas de 3 km com taxa de R$ 7,00 cobrada do cliente
    const n = 10, kmEx = 3, taxaEx = 700;
    let corrida = 0;
    if (form.tipo.value === 'fixo') corrida = centavos(form.porEntrega.value);
    else if (form.tipo.value === 'taxa') corrida = Math.round(taxaEx * Math.min(100, Math.max(1, Number(form.percentual.value) || 100)) / 100);
    else if (form.tipo.value === 'km') corrida = base + kmEx * km;
    else {
      const fx = [0, 1, 2, 3].filter(i => form[`km${i}`]).map(i => ({ ate: Number(String(form[`km${i}`].value).replace(',', '.')) || 0, c: centavos(form[`vf${i}`].value) })).filter(f => f.ate > 0).sort((x, y) => x.ate - y.ate);
      corrida = (fx.find(f => kmEx <= f.ate) || fx[fx.length - 1] || { c: 0 }).c;
    }
    corrida = Math.max(corrida, piso);
    const diaria = centavos(form.diaria.value);
    const chuva = form.chuvaAtiva.checked ? centavos(form.chuva.value) : 0;
    const meta = Number(form.meta.value) || 0;
    const bonus = meta > 0 && n >= meta ? centavos(form.bonus.value) : 0;
    const total = diaria + n * (corrida + chuva) + bonus;
    overlay.querySelector('[data-exemplo]').innerHTML = `🧮 <b>Exemplo de um turno</b> (${n} entregas de ${kmEx} km${form.tipo.value === 'taxa' ? `, taxa do cliente ${formatarCentavos(taxaEx)}` : ''}):<br>` +
      `${diaria ? `diária ${formatarCentavos(diaria)} + ` : ''}${n} × ${formatarCentavos(corrida + chuva)}${chuva ? ' (com chuva)' : ''}${bonus ? ` + bônus ${formatarCentavos(bonus)}` : ''} = <strong>${formatarCentavos(total)}</strong>`;
  };
  form.addEventListener('input', simular);
  form.addEventListener('change', simular);
  simular();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fx = [0, 1, 2, 3].filter(i => form[`km${i}`]).map(i => ({ ateKm: Number(String(form[`km${i}`].value).replace(',', '.')) || 0, centavos: centavos(form[`vf${i}`].value) })).filter(f => f.ateKm > 0);
    const dados = {
      tipo: form.tipo.value, diariaCentavos: centavos(form.diaria.value), porEntregaCentavos: centavos(form.porEntrega.value),
      percentualTaxa: Math.min(100, Math.max(1, Number(form.percentual.value) || 100)), faixas: fx, minimoCentavos: centavos(form.minimo.value),
      taxaBaseCentavos: centavos(form.taxaBase.value), porKmCentavos: centavos(form.porKm.value),
      regraEntregaAgrupada: form.agrupada.value === 'adicional_parada' ? 'adicional_parada' : 'integral_por_pedido',
      adicionalParadaCentavos: centavos(form.adicionalParada.value),
      adicionalChuvaCentavos: centavos(form.chuva.value), chuvaAtiva: form.chuvaAtiva.checked,
      metaEntregas: Math.max(0, Math.min(200, Number(form.meta.value) || 0)), bonusMetaCentavos: centavos(form.bonus.value)
    };
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId), { repasse: dados });
      AppState.lojaDados.repasse = dados;
      showToast('Repasse salvo!');
      cfg.fechar(true);
    } catch (err) { console.error(err); showToast('Não foi possível salvar.'); }
  };
}

// Liga/desliga o adicional de chuva em 1 toque
export async function alternarChuva() {
  const r = { ...(AppState.lojaDados.repasse || {}) };
  r.chuvaAtiva = !r.chuvaAtiva;
  await updateDoc(doc(db, 'lojas', AppState.lojaId), { repasse: r });
  AppState.lojaDados.repasse = r;
  return r.chuvaAtiva;
}

// ---------------- Acerto dos motoboys ----------------
// Janela própria (menu ⚙) — o mesmo conteúdo também aparece na aba 🗺️ Motoboys → 💰 Hoje e acerto
export async function abrirAcertos(ctx = null) {
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia';
  overlay.innerHTML = `
    <div class="card gc-form cl-caixa" style="max-width:640px; width:100%; margin:0;">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h3>💰 Motoboys: hoje e acerto${ctx && ctx.terminalId ? ` <small>· ${esc(ctx.terminalNome || ctx.terminalId)}</small>` : ''}</h3><button class="btn-outline-sm" type="button" data-fechar>← Voltar</button>
      </div>
      <button class="btn-outline-sm ep-atalho" type="button" data-equipe>💰 Equipe: a pagar (ganho dos motoboys e 10% dos garçons)</button>
      <div id="ac-caixa"></div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
  overlay.querySelector('[data-equipe]').onclick = () => { overlay.remove(); abrirEquipeAPagar(ctx, 'motoboy'); };
  montarAcertos(overlay.querySelector('#ac-caixa'), ctx);
}

const FORMAS = [
  ['online', '✅ Pago pelo site (Pix/cartão online)', 'já está na conta da loja'],
  ['dinheiro', '💵 Dinheiro', 'está com o motoboy até o acerto'],
  ['cartao', '💳 Cartão na maquininha', 'cai na conta da maquininha'],
  ['pix_pendente', '⏳ Pix ainda não confirmado', 'confira no banco']
];
const hora = (t) => (t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
const dataHora = (t) => (t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
// 📅 Dia digitado (dd/mm ou dd/mm/aaaa) → AAAA-MM-DD; vazio = hoje (null); inválido = false
function diaDigitado(t) {
  const txt = String(t || '').trim();
  if (!txt) return null;
  const m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(txt);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 31 || Number(m[2]) < 1 || Number(m[2]) > 12) return false;
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: (AppState.lojaDados && AppState.lojaDados.fusoHorario) || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const ano = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : Number(hoje.slice(0, 4));
  let d = `${ano}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (!m[3] && d > hoje) d = `${ano - 1}${d.slice(4)}`;
  return d;
}
const diaBr = (d) => `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}`;
const FREQ_NOME = { dia: 'todo dia', semana: 'toda semana', quinzena: 'a cada 15 dias', mes: 'a cada 30 dias' };
const NOME_FORMA = { online: 'pago no site', dinheiro: 'dinheiro', cartao: 'maquininha', pix_pendente: 'Pix pendente', cancelado: 'cancelado', ocorrencia: '↩️ cliente não recebeu', outro: 'outro' };

export function montarAcertos(raiz, ctx = null) {
  CTX = ctx;
  raiz.innerHTML = `
    <div class="rl-periodos"><button type="button" class="rl-chip ativo" data-aba="turnos">Hoje (por motoboy)</button><button type="button" class="rl-chip" data-aba="historico">Histórico</button></div>
    <div data-corpo><p class="gc-dica">Carregando...</p></div>`;
  const corpo = raiz.querySelector('[data-corpo]');
  raiz.querySelectorAll('[data-aba]').forEach(b => {
    b.onclick = () => { raiz.querySelectorAll('[data-aba]').forEach(x => x.classList.toggle('ativo', x === b)); (b.dataset.aba === 'turnos' ? turnos : historico)(); };
  });

  async function turnos() {
    corpo.innerHTML = '<p class="gc-dica">Carregando...</p>';
    let d;
    try { d = await api({ acao: 'listar' }); } catch (err) { corpo.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; return; }
    PIN_PROPRIO = d.pinProprio === true;
    // Totais de HOJE da loja inteira (v294): o servidor soma TODAS as entregas concluídas do dia,
    // inclusive as do entregador do app/frota (sem cartão de acerto). Somar só os cartões dizia
    // "1 entrega" num dia de 4 entregas. Sem totaisHoje (servidor antigo), cai na soma dos cartões.
    const th = d.totaisHoje || null;
    // v295-B: dinheiro na rua completo = dinheiro dos clientes + troco levado + corridas antigas (>45 dias)
    const ruaDe = (e) => Number(e.dinheiroNaRuaCentavos) || ((Number(e.dinheiroRecebidoCentavos) || 0) + (Number(e.fundoTrocoCentavos) || 0) + (Number(e.antigas && e.antigas.dinheiroCentavos) || 0));
    const frotaPend = Array.isArray(d.pendentesFrota) ? d.pendentesFrota : [];
    const frotaRua = frotaPend.reduce((a, f) => a + (Number(f.dinheiroCentavos) || 0), 0);
    const ruaPartes = d.entregadores.reduce((a, e) => ({ clientes: a.clientes + (Number(e.dinheiroRecebidoCentavos) || 0),
      troco: a.troco + (Number(e.fundoTrocoCentavos) || 0), antigas: a.antigas + (Number(e.antigas && e.antigas.dinheiroCentavos) || 0) }), { clientes: frotaRua, troco: 0, antigas: 0 });
    const tot = th
      ? { entregas: Number(th.entregas) || 0, vendido: Number(th.vendidoCentavos) || 0, ganho: Number(th.ganhoCentavos) || 0, rua: d.entregadores.reduce((a, e) => a + ruaDe(e), 0) + frotaRua }
      : d.entregadores.reduce((a, e) => ({ entregas: a.entregas + (Number(e.entregasHoje) || 0), vendido: a.vendido + (Number(e.vendidoHojeCentavos) || 0), ganho: a.ganho + (Number(e.ganhosHojeCentavos) || 0), rua: a.rua + ruaDe(e) }), { entregas: 0, vendido: 0, ganho: 0, rua: 0 });
    const fora = th && th.foraDoAcerto && th.foraDoAcerto.entregas ? th.foraDoAcerto : null;
    corpo.innerHTML = `
      ${d.repasse && d.repasse.tipo ? '' : '<p class="gc-dica">ℹ️ Sem regra própria de pagamento: cada motoboy ganha a <strong>taxa de entrega que o cliente pagou</strong>. Para pagar diferente (valor fixo, por km, diária), configure em ⚙ Configurações → 🛵 Repasse dos motoboys.</p>'}
      ${d.caixaAberto ? (CTX && CTX.terminalId ? `<p class="gc-dica">💵 Dinheiro do acerto entra/sai da gaveta do <strong>${esc(CTX.terminalNome || CTX.terminalId)}</strong>.</p>` : '') : '<p class="mb-alerta-pino">🔒 O caixa está fechado: o acerto fica registrado, mas o dinheiro só entra na gaveta do caixa se ele estiver aberto. Abra o caixa antes de acertar.</p>'}
      <div class="ac-totais">
        <div><small>Entregas hoje</small><strong>${tot.entregas}</strong></div>
        <div><small>Vendido nas entregas hoje</small><strong>${formatarCentavos(tot.vendido)}</strong></div>
        <div><small>Ganho dos motoboys hoje</small><strong>${formatarCentavos(tot.ganho)}</strong></div>
        <div><small>Dinheiro na rua</small><strong>${formatarCentavos(tot.rua)}</strong></div>
      </div>
      <p class="gc-dica">💵 Dinheiro na rua, por parte: dinheiro dos clientes <strong>${formatarCentavos(ruaPartes.clientes)}</strong> + troco levado <strong>${formatarCentavos(ruaPartes.troco)}</strong> + corridas antigas <strong>${formatarCentavos(ruaPartes.antigas)}</strong> = <strong>${formatarCentavos(tot.rua)}</strong>.${d.entregadores.length ? ` Por motoboy: ${d.entregadores.map(e => `${esc(String(e.nome || 'Motoboy').split(/\s+/)[0])} ${formatarCentavos(ruaDe(e))}`).join(' · ')}.` : ''}${tot.rua ? '' : ' Nada na rua agora: nenhum cliente pagou em dinheiro sem acerto e nenhum troco está levado.'}</p>
      ${fora ? `<p class="gc-dica">🛵 Destas, <strong>${fora.entregas} entrega(s)</strong> foram do <strong>entregador do app</strong>: vendido ${formatarCentavos(fora.vendidoCentavos)}, ganho ${formatarCentavos(fora.ganhoCentavos)} (quem paga ele é a plataforma). Se ele recebeu em dinheiro ou na maquininha dele, o valor fica <strong>pendente abaixo</strong> até a loja dar baixa. O cartão de cada motoboy abaixo mostra as entregas <strong>sem acerto</strong> dele, de hoje e de dias anteriores.</p>` : ''}
      ${frotaPend.map(f => `<div class="ac-cartao"><strong>🛵 ${esc(f.nome)} (app) — dinheiro da loja com ele</strong>
        <p class="gc-dica">${f.entregas} entrega(s) sem baixa${f.dinheiroCentavos ? ` · 💵 dinheiro <strong>${formatarCentavos(f.dinheiroCentavos)}</strong>` : ''}${f.cartaoCentavos ? ` · 💳 na maquininha dele <strong>${formatarCentavos(f.cartaoCentavos)}</strong>` : ''}<br/>${(f.pedidos || []).map(x => `#${esc(x.numero || '')} ${formatarCentavos(x.valorCentavos)}`).join(' · ')}</p>
        <button type="button" class="btn-primary" data-baixa-frota="${esc(f.uid)}">✅ Recebi o dinheiro — dar baixa${f.dinheiroCentavos ? ` (${formatarCentavos(f.dinheiroCentavos)} na gaveta)` : ''}</button></div>`).join('')}
      <button class="btn-outline-sm" type="button" data-chuva style="margin:8px 0;">${d.repasse && d.repasse.chuvaAtiva ? '🌧 Adicional de chuva: LIGADO (tocar para desligar)' : '☀ Adicional de chuva: desligado (tocar para ligar)'}</button>
      ${d.entregadores.length ? '' : '<p class="gc-dica">Nenhum motoboy cadastrado. Cadastre em ⚙ Configurações → Equipe.</p>'}
      ${d.entregadores.map(cartao).join('')}`;
    corpo.querySelector('[data-chuva]').onclick = async () => {
      try { const lig = await alternarChuva(); showToast(lig ? '🌧 Adicional ligado para os próximos pedidos.' : 'Adicional desligado.'); turnos(); } catch (_) { showToast('Não foi possível mudar.'); }
    };
    corpo.querySelectorAll('[data-baixa-frota]').forEach(b => {
      b.onclick = async () => {
        const f = frotaPend.find(x => x.uid === b.dataset.baixaFrota);
        if (!f || !confirm(`Dar baixa em ${formatarCentavos(f.totalCentavos)} com ${f.nome}?\n\n${f.dinheiroCentavos ? `O dinheiro (${formatarCentavos(f.dinheiroCentavos)}) entra na gaveta do caixa aberto.` : 'Sem dinheiro físico: só marca como recebido.'}`)) return;
        let pin = '';
        if (!souDono()) { pin = prompt('PIN do supervisor para dar baixa:') || ''; if (!pin) return; }
        b.disabled = true;
        try { const r = await api({ acao: 'baixaFrota', uid: f.uid, pin }); showToast(r.noCaixa ? `✅ Baixa feita: ${formatarCentavos(r.dinheiroCentavos)} entrou na gaveta.` : '✅ Baixa registrada.', 5000); turnos(); }
        catch (err) { showToast(err.message, 5000); b.disabled = false; }
      };
    });
    corpo.querySelectorAll('[data-troco]').forEach(b => {
      b.onclick = async () => {
        const e = d.entregadores.find(x => x.uid === b.dataset.troco);
        const v = prompt(`Quanto de troco você deu para ${e.nome} levar? (R$, até 5.000,00 com ele)\n\nEsse valor sai da gaveta do caixa e volta no acerto.`, reais(e.fundoTrocoCentavos || 5000));
        if (v === null) return;
        let pin = '';
        if (!souDono()) { pin = prompt('PIN do supervisor para mudar o troco levado:') || ''; if (!pin) return; }
        try { const r = await api({ acao: 'fundoTroco', uid: e.uid, centavos: centavos(v), pin }); showToast(r.noCaixa ? '💵 Troco registrado e tirado da gaveta do caixa.' : 'Troco registrado (caixa fechado: não mexeu na gaveta).', 5000); turnos(); } catch (err) { showToast(err.message, 5000); }
      };
    });
    // 📅 Veio trabalhar e não teve entrega: marca a presença do dia (conta a diária no próximo acerto)
    corpo.querySelectorAll('[data-presenca]').forEach(b => {
      b.onclick = async () => {
        const e = d.entregadores.find(x => x.uid === b.dataset.presenca);
        const t = prompt(`Dia em que ${e.nome} veio trabalhar e não teve entrega (dd/mm).\nDeixe em branco para hoje.\n\nA diária desse dia entra no próximo acerto.`, '');
        if (t === null) return;
        const dia = diaDigitado(t);
        if (dia === false) { showToast('Digite o dia assim: 09/12.', 4000); return; }
        const ja = dia && (e.presencasSemEntrega || []).some(x => x.dia === dia);
        if (ja && !confirm(`${e.nome} já tem presença em ${diaBr(dia)}. Tirar a presença desse dia?`)) return;
        let pin = '';
        if (!souDono()) { pin = prompt('PIN do supervisor:') || ''; if (!pin) return; }
        b.disabled = true;
        try {
          const r = await api({ acao: 'presenca', uid: e.uid, dia: dia || null, remover: Boolean(ja), pin });
          showToast(r.remover ? `Presença de ${diaBr(r.dia)} tirada.` : `📅 Presença marcada em ${diaBr(r.dia)}.`, 5000);
          turnos();
        } catch (err) { showToast(err.message, 5000); b.disabled = false; }
      };
    });
    corpo.querySelectorAll('[data-corridas]').forEach(b => {
      b.onclick = () => { const el = corpo.querySelector(`[data-lista="${b.dataset.corridas}"]`); const fechado = el.classList.toggle('hidden'); b.setAttribute('aria-expanded', String(!fechado)); b.textContent = fechado ? '📋 Ver detalhes' : '📋 Esconder detalhes'; };
    });
    // 💰 Ganho já acertado e guardado: abre "Equipe: a pagar" direto no pagamento deste motoboy
    corpo.querySelectorAll('[data-pagar-guardado]').forEach(b => {
      b.onclick = () => { const ov = raiz.closest('.gc-overlay'); if (ov) ov.remove(); abrirEquipeAPagar(ctx, 'motoboy', { pagarId: b.dataset.pagarGuardado }); };
    });
    corpo.querySelectorAll('[data-confirmar]').forEach(b => {
      b.onclick = () => { const e = d.entregadores.find(x => x.uid === b.dataset.confirmar); if (e && e.emRota) return popupAcertoTravado(e); confirmarAcerto(e, d.caixaAberto, turnos, { caixas: d.caixasAbertos }); };
    });
    // 🕰 Corridas com mais de 45 dias sem acerto: incluir neste acerto (com PIN no confirmar) ou marcar como pagas por fora
    corpo.querySelectorAll('[data-antigas-incluir]').forEach(b => {
      b.onclick = () => { const e = d.entregadores.find(x => x.uid === b.dataset.antigasIncluir); if (e && e.emRota) return popupAcertoTravado(e); confirmarAcerto(e, d.caixaAberto, turnos, { incluirAntigas: true, caixas: d.caixasAbertos }); };
    });
    corpo.querySelectorAll('[data-antigas-fora]').forEach(b => {
      b.onclick = async () => {
        const e = d.entregadores.find(x => x.uid === b.dataset.antigasFora);
        const a = e.antigas || {};
        if (!confirm(`Marcar ${a.qtd} corrida(s) antigas de ${e.nome} como JÁ PAGAS fora do app?\n\nIsso apaga da conta dele o ganho de ${formatarCentavos(a.centavos)}${a.dinheiroCentavos ? ` E TAMBÉM ${formatarCentavos(a.dinheiroCentavos)} de dinheiro de clientes dessas corridas (esse dinheiro não entra no caixa)` : ''}.\n\nSó faça se ele já prestou contas de tudo por fora. Fica registrado na auditoria.`)) return;
        let pin = '';
        if (!souDono()) { pin = prompt('PIN do supervisor:') || ''; if (!pin) return; }
        b.disabled = true;
        try { const r = await api({ acao: 'antigasPagasFora', uid: e.uid, pin }); showToast(`✅ ${r.qtd} corrida(s) antigas marcadas como pagas.`, 5000); turnos(); }
        catch (err) { showToast(err.message, 5000); b.disabled = false; }
      };
    });
    corpo.querySelectorAll('[data-resolver]').forEach(b => {
      b.onclick = () => {
        const e = d.entregadores.find(x => x.uid === b.dataset.uid);
        const c = e && e.corridas.find(x => x.id === b.dataset.resolver);
        if (c) resolverDivergencia(e, c, turnos);
      };
    });
  }

  function popupAcertoTravado(e) {
    const ov = document.createElement('div'); ov.className = 'gc-overlay';
    ov.innerHTML = `<div class="card gc-form" role="alertdialog" aria-label="Acerto ainda não liberado">
      <h3>🛵 O acerto ainda não pode ser feito</h3>
      <p><strong>${esc(e.nome)}</strong> ainda tem <strong>${e.emRota} entrega(s) na rua</strong>.</p>
      <p><strong>O que fazer:</strong> espere ele terminar as entregas da bag e encerrar o turno no app do motoboy. Depois volte aqui e toque em <strong>✅ Fazer acerto</strong>.</p>
      <button type="button" class="btn-primary" data-entendi>Entendi</button></div>`;
    document.body.appendChild(ov);
    const fechar = () => ov.remove();
    ov.querySelector('[data-entendi]').onclick = fechar;
    ov.onclick = (ev) => { if (ev.target === ov) fechar(); };
  }
  // Cartão de cada motoboy (21/12/2026, "informações confusas e misturadas"): em seções separadas.
  // 🧾 Acerto do turno (o que ele devolve e o que ganhou agora) · 💰 Já acertado, falta pagar (guardado e vale) · detalhes embaixo
  function cartao(e) {
    const pf = e.porForma || {};
    const formas = FORMAS.filter(([f]) => pf[f] && pf[f].qtd).map(([f, nome, onde]) =>
      `<div class="mb-bag-total"><span>${nome} <small>· ${pf[f].qtd}x · ${onde}</small></span><strong>${formatarCentavos(pf[f].centavos)}</strong></div>`).join('');
    const ah = e.acertadoHoje || {};
    const temAcerto = e.corridas.length || e.status === 'aguardando_acerto' || e.diariaCentavos > 0;
    const pres = Array.isArray(e.presencasSemEntrega) ? e.presencasSemEntrega : [];
    const an = e.antigas && e.antigas.qtd ? e.antigas : null;
    const vale = Math.max(0, Number(e.valeCentavos) || 0), guardado = Math.max(0, Number(e.aPagarCentavos) || 0);
    const troco = Number(e.fundoTrocoCentavos) || 0;
    const status = e.status === 'aguardando_acerto' ? `🧾 Encerrou o turno: falta o acerto${e.caixaEscolhido && e.caixaEscolhido.nome ? ` · 🏧 vai entregar no ${esc(e.caixaEscolhido.nome)}` : ''}`
      : e.emRota ? `🟢 Na rua agora (${e.emRota} na bag)` : e.corridas.length ? '🟢 Turno aberto' : '⚪ Sem corridas para acertar';
    const partesGanho = ['corridas', e.diariaCentavos ? 'diária' : '', e.bonusCentavos ? 'bônus' : ''].filter(Boolean).join(' + ');
    const info = [
      `📅 Hoje: ${Number(e.entregasHoje) || 0} entrega(s) · vendido ${formatarCentavos(e.vendidoHojeCentavos || 0)} · ganho ${formatarCentavos(e.ganhosHojeCentavos || 0)}`,
      ah.acertos ? `✔ Já acertado hoje: ${ah.entregas} entrega(s), ganhou ${formatarCentavos(ah.receberCentavos)}` : '',
      pres.length ? `📅 Veio sem entrega (conta a diária): ${pres.map(x => diaBr(x.dia)).join(', ')}` : '',
      troco ? `💵 Levou ${formatarCentavos(troco)} de troco` : ''
    ].filter(Boolean);
    return `
      <div class="cl-item ac-motoboy">
        <div class="cl-topo"><div><strong>🛵 ${esc(e.nome)}</strong><small>${status}</small></div>
          <strong>${e.entregas} entrega(s) sem acerto</strong></div>
        ${e.disputas ? `<div class="mb-alerta-pino">⚠️ ${e.disputas} corrida(s) que o motoboy disse estar com valor/bairro errado. Confira antes de acertar:
          ${e.corridas.filter(c => c.disputa).map(c => `<div class="mb-bag-linha"><span>#${esc(c.numero || '')} ${esc(c.bairro || '')} · ${formatarCentavos(c.repasseCentavos)} · “${esc(c.divergencia || '')}”</span><button class="btn-outline-sm" type="button" data-resolver="${esc(c.id)}" data-uid="${esc(e.uid)}">Resolver</button></div>`).join('')}</div>` : ''}
        ${an ? `<div class="mb-alerta-pino ac-antigas">🕰 <strong>${an.qtd} corrida(s) com mais de 45 dias sem acerto</strong> (ganho ${formatarCentavos(an.centavos)}${an.dinheiroCentavos ? ` + dinheiro de clientes ${formatarCentavos(an.dinheiroCentavos)} na rua` : ''})${an.desde ? `, desde ${new Date(an.desde).toLocaleDateString('pt-BR')}` : ''}. Elas não entram na conta sozinhas.
          <div class="cl-acoes" style="margin-top:6px; flex-wrap:wrap;">
            <button class="btn-outline-sm" type="button" data-antigas-incluir="${esc(e.uid)}" >➕ Incluir neste acerto</button>
            <button class="btn-outline-sm" type="button" data-antigas-fora="${esc(e.uid)}">✔ Já paguei por fora</button>
          </div></div>` : ''}
        ${temAcerto ? `
        <div class="ac-sec">
          <div class="ac-sec-tit">🧾 Acerto do turno${e.diasTrabalhados > 1 ? ` <small>· ${e.diasTrabalhados} dias sem acerto</small>` : ''}</div>
          <div class="ac-resumo">
            <div><small>Ele devolve no caixa</small><strong>${formatarCentavos(e.devolverCentavos)}</strong><small>dinheiro dos clientes${troco ? ' + troco' : ''}</small></div>
            <div><small>Ganho dele</small><strong>${formatarCentavos(e.receberCentavos)}</strong><small>${partesGanho}</small></div>
          </div>
          <button class="btn-primary ac-acertar" type="button" data-confirmar="${esc(e.uid)}" >✅ Fazer acerto</button>
          ${e.emRota ? '<p class="gc-dica">O acerto libera quando ele terminar as entregas que estão na bag.</p>' : ''}
        </div>` : ''}
        ${guardado || vale ? `
        <div class="ac-sec ac-sec-pagar">
          <div class="ac-sec-tit">💰 Já acertado, falta pagar${guardado && e.freqPagamento ? ` <small>· recebe ${FREQ_NOME[e.freqPagamento] || ''}</small>` : ''}</div>
          <div class="ac-linhas">
            ${guardado ? `<div class="ac-linha"><span>Guardado para pagar a ele</span><b>${formatarCentavos(guardado)}</b></div>` : ''}
            ${vale ? `<div class="ac-linha ac-linha-menos"><span>💸 Saldo do vale (ele deve)</span><b>− ${formatarCentavos(vale)}</b></div>` : ''}
            ${guardado && vale ? `<div class="ac-linha ac-linha-tot"><span>Líquido a pagar</span><b>${formatarCentavos(Math.max(0, guardado - vale))}</b></div>` : ''}
          </div>
          ${guardado ? `<button class="btn-primary ac-pagar-bt" type="button" data-pagar-guardado="${esc(e.uid)}">${vale >= guardado ? '💸 Abater o vale' : 'Pagar agora'}</button>`
            : '<p class="gc-dica">O vale é abatido no próximo acerto ou pagamento.</p>'}
        </div>` : ''}
        ${info.length ? `<ul class="ac-info">${info.map(t => `<li>${t}</li>`).join('')}</ul>` : ''}
        <div class="cl-acoes ac-acoes">
          <button class="btn-outline-sm" type="button" data-troco="${esc(e.uid)}">💵 Troco ${troco ? `(${formatarCentavos(troco)})` : 'para levar'}</button>
          <button class="btn-outline-sm" type="button" data-presenca="${esc(e.uid)}">📅 Presença</button>
          ${e.corridas.length ? `<button class="btn-outline-sm" type="button" data-corridas="${esc(e.uid)}" aria-expanded="false">📋 Ver detalhes</button>` : ''}
        </div>
        ${e.corridas.length ? `
        <div data-lista="${esc(e.uid)}" class="hidden ac-detalhes">
          <div class="ac-bloco"><b>Como os clientes pagaram</b> <small>(vendido: ${formatarCentavos(e.vendidoCentavos)})</small>
            ${formas || '<p class="gc-dica">—</p>'}
            ${e.cancelados ? `<p class="gc-dica">${e.cancelados} cancelado(s) com corrida paga ao motoboy.</p>` : ''}
            ${e.ocorrencias ? `<p class="gc-dica">↩️ ${e.ocorrencias} ocorrência(s) (cliente não recebeu): a corrida é paga, não tem dinheiro a devolver.</p>` : ''}
          </div>
          <div class="ac-bloco"><b>Quanto o motoboy ganhou</b>
            <div class="mb-bag-total"><span>Diária</span><strong>${formatarCentavos(e.diariaCentavos)}</strong></div>
            <div class="mb-bag-total"><span>Corridas (${e.corridas.length})</span><strong>${formatarCentavos(e.somaCorridasCentavos)}</strong></div>
            ${e.bonusCentavos ? `<div class="mb-bag-total"><span>Bônus da meta</span><strong>${formatarCentavos(e.bonusCentavos)}</strong></div>` : ''}
            <div class="mb-bag-total"><span><b>Total do motoboy</b></span><strong>${formatarCentavos(e.receberCentavos)}</strong></div>
          </div>
          <div class="ac-bloco"><b>Dinheiro que ele devolve</b>
            <div class="mb-bag-total"><span>Dinheiro dos clientes que está com ele</span><strong>${formatarCentavos(e.dinheiroRecebidoCentavos)}</strong></div>
            <div class="mb-bag-total"><span>+ Troco que você deu para ele levar</span><strong>${formatarCentavos(e.fundoTrocoCentavos)}</strong></div>
            <div class="mb-saldo positivo">Ele devolve no caixa: <strong>${formatarCentavos(e.devolverCentavos)}</strong></div>
          </div>
          <div class="ac-bloco"><b>Corridas</b>
            ${e.corridas.map(c => `<div class="mb-bag-linha${c.ocorrencia ? ' ac-ocorrencia' : ''}"><span>${c.disputa ? '⚠️ ' : ''}${dataHora(c.em)} · #${esc(c.numero || '')} ${esc(c.bairro || '')} · ${NOME_FORMA[c.forma] || ''}${c.valorCentavos ? ' ' + formatarCentavos(c.valorCentavos) : ''}</span><span>ganho ${formatarCentavos(c.repasseCentavos)}${c.parada ? ' (parada extra)' : ''}</span></div>`).join('')}
          </div>
        </div>` : ''}
      </div>`;
  }

  async function historico() {
    corpo.innerHTML = '<p class="gc-dica">Carregando...</p>';
    let d;
    try { d = await api({ acao: 'historico' }); } catch (err) { corpo.innerHTML = `<p class="gc-dica">${esc(err.message)}</p>`; return; }
    const lista = d.acertos;
    const total = lista.reduce((a, x) => a + (x.receberCentavos || 0), 0);
    corpo.innerHTML = `
      <p class="gc-dica">${lista.length} acerto(s) · custo total com motoboys: <strong>${formatarCentavos(total)}</strong></p>
      <button class="btn-outline-sm" type="button" data-csv>⬇ Baixar planilha (Excel)</button>
      ${lista.map(x => `<div class="mb-bag-linha"><span>${x.confirmadoEm ? new Date(x.confirmadoEm).toLocaleDateString('pt-BR') : ''} · ${esc(x.nome)} · ${x.entregas} entrega(s)${x.pagoComo ? ` · pago em ${x.pagoComo === 'pix' ? 'Pix' : 'dinheiro'}` : ''}${x.caixaNome ? ` · 🏧 ${esc(x.caixaNome)}${x.caixaDiferente ? ' ⚠️ (ele tinha dito outro caixa)' : ''}` : ''}${x.terminalId ? ` · ${esc(x.terminalId)}` : ''}</span><span>${formatarCentavos(x.receberCentavos)}</span></div>`).join('') || '<p class="gc-dica">Nenhum acerto ainda.</p>'}`;
    corpo.querySelector('[data-csv]').onclick = () => {
      const pf = (x, f) => (x.porForma && x.porForma[f] ? x.porForma[f].centavos : 0);
      const linhas = [['data', 'motoboy', 'entregas', 'vendido', 'pago_no_site', 'dinheiro', 'maquininha', 'pix_pendente', 'diaria', 'corridas', 'bonus', 'ganho_motoboy', 'troco_inicial', 'saldo', 'pago_como', 'caixa']]
        .concat(lista.map(x => [x.confirmadoEm ? new Date(x.confirmadoEm).toLocaleString('pt-BR') : '', x.nome, x.entregas,
          reais(x.vendidoCentavos), reais(pf(x, 'online')), reais(x.dinheiroRecebidoCentavos), reais(x.cartaoCentavos), reais(pf(x, 'pix_pendente')),
          reais(x.diariaCentavos), reais(x.somaCorridasCentavos), reais(x.bonusCentavos), reais(x.receberCentavos), reais(x.fundoTrocoCentavos), reais(x.saldoCentavos), x.pagoComo || '', x.caixaNome || '']
          .map(v => String(v ?? ''))));
      const csv = '﻿' + linhas.map(l => l.map(c => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `acertos-motoboys-${AppState.lojaDados.slug || 'loja'}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
    };
  }

  turnos();
}

// Acerto do motoboy (prestação de contas): ele devolve TODO o dinheiro dos clientes + o troco (entra inteiro na gaveta).
// O ganho dele vai para 💰 Equipe: a pagar — ou é pago agora (dinheiro da gaveta ou Pix). PIN do supervisor,
// trava de saldo da gaveta (conferida no servidor) e recibo em 2 vias.
function confirmarAcerto(e0, caixaAberto, depois, { incluirAntigas = false, caixas = null } = {}) {
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  const gaveta = !CTX || CTX.gaveta !== false;
  // Quem recebe todo dia já vem com "pagar agora"; com dia combinado (semana, quinzena, mês) guarda em "A pagar".
  // Sem dia combinado: não vem nada marcado, o caixa tem que escolher "A pagar" ou "Pagar agora" (pedido do dono).
  const perguntar = !e0.freqPagamento;
  let e = e0, periodo = 'semana', ganho = e0.freqPagamento === 'dia' ? (gaveta ? 'dinheiro' : 'pix') : perguntar ? null : 'guardar';
  // 💸 Deve vale (21/12/2026): pagar na hora fica bloqueado; o ganho vai para "A pagar" e já pode abater o vale aqui mesmo
  const deveVale = Math.max(0, Number(e0.valeCentavos) || 0);
  let abaterVale = deveVale > 0;
  if (deveVale > 0) ganho = 'guardar';
  // Janela do acerto (21/12/2026): 3 partes numeradas, cada uma com um assunto só.
  // 1 Dinheiro que ele entrega no caixa · 2 Ganho dele e como pagar (com o vale) · 3 Como a gaveta fica (e em qual caixa)
  const travado = deveVale ? '<br/><small class="ac-bloq">Bloqueado: ele deve vale</small>' : '';
  ov.innerHTML = `
    <div class="card gc-form ac-janela" style="max-width:460px; width:100%; margin:0;">
      <div style="display:flex; justify-content:space-between; align-items:center;"><h3>✅ Acerto de ${esc(e.nome)}</h3><button class="btn-outline-sm" type="button" data-fechar>✕</button></div>
      ${e.diasTrabalhados > 1 ? `<p class="mb-alerta-pino" style="margin:6px 0;">📅 Tem corridas de outros dias sem acerto (${e.diasTrabalhados} dias). Escolha o que acertar agora:</p>
      <div class="rl-periodos" style="margin:6px 0; flex-wrap:wrap;">
        <button type="button" class="rl-chip ativo" data-periodo="semana">Tudo sem acerto</button>
        <button type="button" class="rl-chip" data-periodo="dia">Só hoje</button>
      </div>` : ''}
      ${incluirAntigas ? `<p class="mb-alerta-pino" style="margin:6px 0;">🕰 Este acerto inclui as corridas com mais de 45 dias sem acerto.</p>` : ''}
      ${caixaAberto ? '' : '<p class="mb-alerta-pino">🔒 O caixa está fechado: o dinheiro que ele devolve só entra na gaveta com o caixa aberto.</p>'}
      <div data-resumo></div>
      <section class="ac-passo ac-passo-1">
        <div class="ac-passo-tit"><span class="ac-num">1</span>Dinheiro que ele entrega no caixa</div>
        <div data-entrega></div>
      </section>
      <section class="ac-passo ac-passo-2">
        <div class="ac-passo-tit"><span class="ac-num">2</span>Ganho dele <b class="ac-passo-valor" data-ganho></b></div>
        <div data-ganho-conta></div>
        <div class="ac-como">Como pagar o ganho?</div>
        ${perguntar ? '<p class="mb-alerta-pino ac-pergunta" data-pergunta style="margin:6px 0;">❓ Ele não tem dia de pagamento combinado. <strong>Escolha</strong> uma das opções.</p>' : ''}
        <label class="ac-opcao"><input type="radio" name="ganho" value="guardar" ${ganho === 'guardar' ? 'checked' : ''} /> <span>💰 Guardar em “A pagar”<br/><small>${e.freqPagamento ? `Paga no dia combinado (${FREQ_NOME[e.freqPagamento] || ''})` : 'Paga depois'}. Não mexe na gaveta.</small></span></label>
        <label class="ac-opcao"><input type="radio" name="ganho" value="dinheiro" ${ganho === 'dinheiro' ? 'checked' : ''} ${gaveta && !deveVale ? '' : 'disabled'} /> <span>💵 Pagar agora em dinheiro<br/><small>Sai da gaveta${CTX && CTX.terminalId ? ` do ${esc(CTX.terminalNome || CTX.terminalId)}` : ''}.</small>${travado}</span></label>
        <label class="ac-opcao"><input type="radio" name="ganho" value="pix" ${ganho === 'pix' ? 'checked' : ''} ${deveVale ? 'disabled' : ''} /> <span>📲 Pagar agora por Pix da loja<br/><small data-pix></small>${travado}</span></label>
        ${deveVale ? `<div class="ac-vale">
          <p class="ac-vale-tit">💸 Saldo do vale: <b>${formatarCentavos(deveVale)}</b>. Por isso o ganho vai para “A pagar”.</p>
          <label class="ac-opcao"><input type="checkbox" data-abater-vale checked /> <span><b>Abater o vale agora</b><br/><small data-vale-conta></small></span></label>
        </div>` : ''}
      </section>
      <section class="ac-passo ac-passo-3">
        <div class="ac-passo-tit"><span class="ac-num">3</span>Como a gaveta fica</div>
        <div data-gaveta-final></div>
        <div class="ac-caixa" data-caixa></div>
      </section>
      ${souDono() ? '' : `<label>${rotuloPin()}<input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="pin-campo" /></label>`}
      <p class="gc-dica" data-erro style="color:var(--danger); min-height:18px;"></p>
      ${caixaAberto || !document.getElementById('btn-caixa') ? '' : '<button class="btn-primary" type="button" data-abrir-caixa>🔓 Abrir o caixa</button>'}
      <button class="${caixaAberto || !document.getElementById('btn-caixa') ? 'btn-primary' : 'btn-outline-sm ac-mesmo-assim'}" type="button" data-ok>${caixaAberto || !document.getElementById('btn-caixa') ? 'Confirmar acerto' : 'Acertar mesmo assim (sem mexer na gaveta)'}</button>
    </div>`;
  document.body.appendChild(ov);
  const $ = (q) => ov.querySelector(q);
  $('[data-fechar]').onclick = () => ov.remove();
  const naGaveta = () => e.devolverCentavos - (ganho === 'dinheiro' ? e.receberCentavos : 0);
  const linha = (rot, val, cls = '') => `<div class="ac-linha${cls ? ' ' + cls : ''}"><span>${rot}</span><b>${val}</b></div>`;
  const desenhar = () => {
    // Topo: só a contagem e os avisos que mudam a conta
    $('[data-resumo]').innerHTML = `
      <p class="ac-sub">${e.entregas} entrega(s)${e.ocorrencias ? ` + ${e.ocorrencias} ocorrência(s) (corrida paga)` : ''}${e.diasTrabalhados > 1 && periodo !== 'dia' ? ` em ${e.diasTrabalhados} dias` : ''}</p>
      ${e.disputas ? `<p class="mb-alerta-pino">⚠️ ${e.disputas} corrida(s) em disputa entram neste acerto. Se o valor estiver errado, feche e toque em “Resolver”.</p>` : ''}
      ${periodo === 'dia' && e.pendentesForaDoPeriodo ? `<p class="gc-dica">Ficam para depois ${e.pendentesForaDoPeriodo} corrida(s) de outros dias.</p>` : ''}`;
    // 1) O que ele entrega
    const cli = Number(e.dinheiroRecebidoCentavos) || 0, troco = Number(e.fundoTrocoCentavos) || 0;
    const pf = e.porForma || {};
    const fora = [['online', 'pago no site'], ['cartao', 'na maquininha']].filter(([f]) => pf[f] && pf[f].centavos).map(([f, n]) => `${formatarCentavos(pf[f].centavos)} ${n}`);
    $('[data-entrega]').innerHTML = cli || troco ? `
      ${linha('💵 Dinheiro dos clientes', formatarCentavos(cli))}
      ${troco ? linha('🪙 Troco que ele levou e devolve', formatarCentavos(troco)) : ''}
      ${linha('Ele entrega', formatarCentavos(e.devolverCentavos), 'ac-linha-tot')}
      ${troco && periodo === 'dia' && e.pendentesForaDoPeriodo ? '<p class="gc-dica">Se ele for continuar rodando, dê o troco de novo em “💵 Troco”.</p>' : ''}
      ${fora.length ? `<p class="ac-nota">Não passa por ele: ${fora.join(' e ')}.</p>` : ''}`
      : `<p class="ac-nota">Nada em dinheiro: ${fora.length ? `os clientes pagaram ${fora.join(' e ')}` : 'nenhum cliente pagou em dinheiro com ele'}.</p>`;
    // 2) O ganho
    $('[data-ganho]').textContent = formatarCentavos(e.receberCentavos);
    const pres = (e.presencasSemEntrega || []).length;
    $('[data-ganho-conta]').innerHTML = `
      ${linha(`Corridas (${(e.corridas || []).length || e.entregas})`, formatarCentavos(e.somaCorridasCentavos))}
      ${e.diariaCentavos ? linha(`Diária${pres ? ` <small>(inclui ${pres} dia(s) sem entrega: ${e.presencasSemEntrega.map(x => diaBr(x.dia)).join(', ')})</small>` : ''}`, formatarCentavos(e.diariaCentavos)) : ''}
      ${e.bonusCentavos ? linha('Bônus da meta', formatarCentavos(e.bonusCentavos)) : ''}`;
    // Sem ganho a receber (ex.: só devolve o troco), não precisa perguntar
    if (perguntar && !ganho && !(e.receberCentavos > 0)) ganho = 'guardar';
    // A pergunta some depois da escolha (ou quando não há ganho para decidir)
    const perg = $('[data-pergunta]'); if (perg) perg.hidden = ov.dataset.escolheu === '1' || !(e.receberCentavos > 0);
    // 3) A gaveta
    const v = naGaveta(), sai = ganho === 'dinheiro' ? (Number(e.receberCentavos) || 0) : 0;
    $('[data-gaveta-final]').innerHTML = `
      ${e.devolverCentavos ? linha('Entra o que ele entrega', `+ ${formatarCentavos(e.devolverCentavos)}`) : ''}
      ${sai ? linha('Sai o ganho dele em dinheiro', `− ${formatarCentavos(sai)}`, 'ac-linha-menos') : ''}
      ${!ganho ? '<p class="ac-nota">Escolha como pagar o ganho (parte 2).</p>' : ganho === 'pix' ? '<p class="ac-nota">O ganho vai por Pix: não mexe na gaveta.</p>' : ganho === 'guardar' && e.receberCentavos ? '<p class="ac-nota">O ganho fica guardado: não mexe na gaveta.</p>' : ''}
      <div class="ac-q-final ${v < 0 ? 'neg' : ''}">${v > 0 ? `➕ A gaveta fica com <b>${formatarCentavos(v)}</b> a mais` : v < 0 ? `➖ Saem <b>${formatarCentavos(-v)}</b> da gaveta` : 'A gaveta não muda'}</div>`;
    $('[data-pix]').innerHTML = e.chavePix ? `Chave Pix dele: <strong>${esc(e.chavePix)}</strong>` : 'Ele ainda não cadastrou a chave Pix no app.';
    $('[data-ok]').disabled = (!e.corridas.length && !e.fundoTrocoCentavos && !e.diariaCentavos) || !ganho;
    const vc = $('[data-vale-conta]');
    if (vc) {
      // Mesma conta do servidor: o que fica guardado depois do acerto quita o vale até o menor dos dois
      const guardado = (Number(e.aPagarCentavos) || 0) + (Number(e.receberCentavos) || 0);
      const ab = Math.min(deveVale, guardado);
      vc.innerHTML = abaterVale
        ? `Abate ${formatarCentavos(ab)} · ${deveVale - ab ? `fica ${formatarCentavos(deveVale - ab)} de vale para o próximo` : 'vale quitado'} · ${guardado - ab ? `líquido a pagar ${formatarCentavos(guardado - ab)}` : 'nada a pagar em dinheiro'}. Não sai dinheiro da gaveta.`
        : `Fica tudo guardado (${formatarCentavos(guardado)}) e o vale continua ${formatarCentavos(deveVale)} até alguém abater ou pagar.`;
    }
    desenharCaixa();
  };
  // 🏧 Em qual caixa o dinheiro entrou (20/12/2026). No caixa (PDV): é este caixa. No painel, com 2 ou mais
  // caixas com gaveta abertos, é obrigatório escolher (já vem marcado o que o motoboy disse).
  let listaCx = Array.isArray(caixas) ? caixas.filter(c => c.gaveta) : null;
  let turnoCx = null;
  const escolha = e0.caixaEscolhido || null;
  const desenharCaixa = () => {
    const box = $('[data-caixa]'); if (!box) return;
    const mexe = naGaveta() !== 0;
    if (CTX && CTX.turnoId) {
      box.innerHTML = escolha && escolha.turnoId !== CTX.turnoId && mexe
        ? `<p class="mb-alerta-pino">🏧 Ele disse que ia entregar no <b>${esc(escolha.nome || 'outro caixa')}</b>. O dinheiro vai entrar <b>neste caixa${CTX.terminalNome ? ` (${esc(CTX.terminalNome)})` : ''}</b>.</p>` : '';
      return;
    }
    if (!listaCx || !mexe) { box.innerHTML = ''; return; }
    if (listaCx.length === 1) { turnoCx = listaCx[0].turnoId; box.innerHTML = `<p class="gc-dica">🏧 O dinheiro entra no <b>${esc(listaCx[0].nome)}</b>${listaCx[0].operadorNome ? ` (com ${esc(listaCx[0].operadorNome)})` : ''}.</p>`; return; }
    if (listaCx.length < 2) { box.innerHTML = ''; return; }
    if (!turnoCx && escolha && listaCx.some(c => c.turnoId === escolha.turnoId)) turnoCx = escolha.turnoId;
    box.innerHTML = `<strong class="ac-cx-perg">🏧 Em qual caixa ele entregou o dinheiro?</strong>
      ${escolha ? `<small class="gc-dica">Ele disse: ${esc(escolha.nome || '')}</small>` : ''}
      <div class="ac-cx-lista">${listaCx.map(c => `<button type="button" class="ac-cx-op${c.turnoId === turnoCx ? ' ativo' : ''}" data-cx="${esc(c.turnoId)}" aria-pressed="${c.turnoId === turnoCx}"><b>${esc(c.nome)}</b>${c.operadorNome ? `<small>${esc(c.operadorNome)}</small>` : ''}</button>`).join('')}</div>`;
    box.querySelectorAll('[data-cx]').forEach(b => { b.onclick = () => { turnoCx = b.dataset.cx; desenharCaixa(); }; });
  };
  desenhar();
  // Incluindo as antigas: recalcula a prévia com elas antes de confirmar
  if (incluirAntigas) {
    $('[data-resumo]').innerHTML = '<p class="gc-dica">Calculando com as corridas antigas...</p>';
    api({ acao: 'previa', uid: e0.uid, periodo, incluirAntigas: true }).then(x => { e = { ...e0, ...x }; desenhar(); }).catch(err => { $('[data-erro]').textContent = err.message; });
  }
  ov.querySelectorAll('input[name="ganho"]').forEach(r => r.onchange = () => { ganho = r.value; ov.dataset.escolheu = '1'; desenhar(); });
  const chkVale = $('[data-abater-vale]');
  if (chkVale) chkVale.onchange = () => { abaterVale = chkVale.checked; desenhar(); };
  const btAbrir = $('[data-abrir-caixa]');
  if (btAbrir) btAbrir.onclick = () => { ov.remove(); document.querySelectorAll('.gc-overlay').forEach(o => { if (o.querySelector('#ac-caixa')) o.remove(); }); const b = document.getElementById('btn-caixa'); if (b && !b.disabled) b.click(); };
  ov.querySelectorAll('[data-periodo]').forEach(b => b.onclick = async () => {
    if (b.dataset.periodo === periodo) return;
    periodo = b.dataset.periodo;
    ov.querySelectorAll('[data-periodo]').forEach(x => x.classList.toggle('ativo', x === b));
    $('[data-resumo]').innerHTML = '<p class="gc-dica">Calculando...</p>';
    try { e = { ...e0, ...(await api({ acao: 'previa', uid: e0.uid, periodo, incluirAntigas })) }; desenhar(); }
    catch (err) { $('[data-erro]').textContent = err.message; }
  });
  $('[data-ok]').onclick = async (ev) => {
    const pin = ov.querySelector('[name="pin"]');
    if (!ganho) { $('[data-erro]').textContent = 'Escolha: guardar em “A pagar” ou pagar agora.'; return; }
    if (pin && !/^\d{4,6}$/.test(pin.value.trim())) { $('[data-erro]').textContent = PIN_PROPRIO ? 'Digite o seu PIN.' : 'Digite o PIN do supervisor.'; return; }
    const precisaCx = !(CTX && CTX.turnoId) && listaCx && listaCx.length > 1 && naGaveta() !== 0;
    if (precisaCx && !turnoCx) { $('[data-erro]').textContent = 'Escolha em qual caixa ele entregou o dinheiro.'; return; }
    ev.target.disabled = true;
    try {
      const r = await api({ acao: 'confirmar', uid: e.uid, pagarAgora: ganho === 'guardar' ? null : ganho, periodo, incluirAntigas, pin: pin ? pin.value.trim() : '',
        ...(deveVale && abaterVale && ganho === 'guardar' ? { abaterVale: true } : {}),
        ...(!(CTX && CTX.turnoId) && turnoCx && naGaveta() !== 0 ? { turnoId: turnoCx } : {}) });
      ov.remove();
      const v = r.vale || null;
      showToast(ganho === 'guardar' ? `✅ Acerto feito. ${formatarCentavos(r.resumo.receberCentavos)} guardado em “A pagar”.${v && !v.erro ? ` 💸 ${formatarCentavos(v.abatidoCentavos)} abatidos do vale${v.valeDepoisCentavos ? ` (ainda deve ${formatarCentavos(v.valeDepoisCentavos)})` : ' (vale quitado)'}${v.aPagarDepoisCentavos ? `; líquido a pagar ${formatarCentavos(v.aPagarDepoisCentavos)}` : ''}.` : ''}${v && v.erro ? ` ⚠️ Vale: ${v.erro}` : ''}` : r.noCaixa ? '✅ Acerto feito e motoboy pago.' : '✅ Acerto feito (caixa fechado: não entrou na gaveta).', 8000);
      reciboAcerto(r.resumo, naGaveta());
      depois();
    } catch (err) {
      if (err.dados && err.dados.codigo === 'escolherCaixa') { listaCx = err.dados.caixas || []; turnoCx = null; desenharCaixa(); }
      $('[data-erro]').textContent = err.message; if (pin) pin.value = ''; ev.target.disabled = false;
    }
  };
}

// Corrida em disputa: o balcão confere e corrige o valor (fica na auditoria)
function resolverDivergencia(e, c, depois) {
  const t = prompt(`Corrida #${c.numero || ''} ${c.bairro || ''}\nO motoboy disse: “${c.divergencia || ''}”\n\nValor certo da corrida (R$):`, reais(c.repasseCentavos));
  if (t === null) return;
  const v = centavos(t);
  let pin = '';
  if (!souDono()) { pin = prompt('PIN do supervisor:') || ''; if (!pin) return; }
  api({ acao: 'resolverDivergencia', uid: e.uid, pedidoId: c.id, valorCentavos: v, pin })
    .then(() => { showToast('Corrida corrigida.'); depois(); })
    .catch(err => showToast(err.message, 5000));
}

// Recibo do pagamento do motoboy: 58 mm, duas vias (loja e motoboy) + WhatsApp
function reciboAcerto(r, naGaveta) {
  if (!r) return;
  const loja = String(AppState.lojaDados.nome || '').toUpperCase();
  const data = new Date(r.confirmadoEm || Date.now()).toLocaleString('pt-BR');
  const linha = (a, b) => `<div style="display:flex;justify-content:space-between;gap:4px;"><span>${a}</span><span>${b}</span></div>`;
  const via = (nome) => `
    <div class="c"><strong>${esc(loja)}</strong><br/>RECIBO NÃO FISCAL<br/>${r.pagoComo === 'a_pagar' ? 'ACERTO DE MOTOBOY' : 'PAGAMENTO DE MOTOBOY'}<br/>${esc(data)}<br/>${esc(r.caixaNome ? `CAIXA: ${r.caixaNome}${r.caixaOperadorNome ? ` (${r.caixaOperadorNome})` : ''} | ` : r.terminalId ? `TERMINAL: ${r.terminalId} | ` : '')}OP: ${esc(String(r.confirmadoPorNome || '').split(/\s+/)[0] || '-')}</div>
    ------------------------------<br/>
    Motoboy: <strong>${esc(r.nome)}</strong><br/>
    ${linha(`Entregas (${r.entregas})`, reais(r.somaCorridasCentavos))}
    ${r.diariaCentavos ? linha(`Diária${r.diasTrabalhados > 1 ? ` (${r.diasTrabalhados} dias)` : ''}`, reais(r.diariaCentavos)) : ''}
    ${r.bonusCentavos ? linha('Bônus meta', reais(r.bonusCentavos)) : ''}
    ${linha('<strong>Ganho</strong>', `<strong>${reais(r.receberCentavos)}</strong>`)}
    ${r.prestacao ? '------------------------------<br/>DEVOLVEU NA LOJA<br/>' : ''}
    ${r.dinheiroRecebidoCentavos ? linha('Dinheiro de clientes', (r.prestacao ? '' : '- ') + reais(r.dinheiroRecebidoCentavos)) : ''}
    ${r.fundoTrocoCentavos ? linha('Troco devolvido', (r.prestacao ? '' : '- ') + reais(r.fundoTrocoCentavos)) : ''}
    ------------------------------<br/>
    ${r.pagoComo === 'a_pagar' ? 'Ganho: guardado em "A pagar"' : `Ganho pago em: ${r.pagoComo === 'pix' ? `Pix${r.chavePix ? ` (${esc(r.chavePix)})` : ''}` : 'dinheiro da gaveta'}`}<br/>
    ${naGaveta > 0 ? `Entrou na gaveta: R$ ${reais(naGaveta)}` : naGaveta < 0 ? `Saiu da gaveta: R$ ${reais(-naGaveta)}` : ''}<br/><br/>
    ______________________________<br/>Assinatura do motoboy<br/><br/>
    <div class="c">Via ${nome}</div>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page { size: 58mm auto; margin: 0; } body { width: 48mm; margin: 0 auto; padding: 2mm 0; font: 11px/1.35 'Courier New', monospace; } .c { text-align: center; } .corte { border-top: 1px dashed #000; margin: 6mm 0; }</style></head><body>${via('da loja')}<div class="corte"></div>${via('do motoboy')}</body></html>`;
  const texto = `*PAGAMENTO DE MOTOBOY*\n${AppState.lojaDados.nome || ''}\n${data}\n\nMotoboy: ${r.nome}\nEntregas: ${r.entregas}\nGanho: R$ ${reais(r.receberCentavos)}\n${r.caixaNome ? `Caixa: ${r.caixaNome}${r.caixaOperadorNome ? ` (${r.caixaOperadorNome})` : ''}\n` : ''}${r.pagoComo === 'a_pagar' ? 'Guardado em "A pagar"' : `Pago em: ${r.pagoComo === 'pix' ? 'Pix' : 'dinheiro'}`}\n(recibo não fiscal)`;
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `
    <div class="card gc-form" style="max-width:380px; width:100%; margin:0; text-align:center;">
      <h3>🧾 Recibo do ${r.pagoComo === 'a_pagar' ? 'acerto' : 'pagamento'}</h3>
      <p>${esc(r.nome)} · <strong>${formatarCentavos(r.receberCentavos)}</strong></p>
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
