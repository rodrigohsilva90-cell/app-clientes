// ⚙ Configurações → Cupons, Cashback, Pedido agendado e Pixel/Analytics.
// Tudo é guardado pelo Worker em lojas/{id}/segredos/marketing (o app não lê nem grava direto):
// /api/marketing { acao: 'ler' | 'salvar' (secao) | 'salvarCupom' | 'apagarCupom' }. Só o dono.
import { auth, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg, chaveCfg, barraCfg, ligarCfg } from './ui.js';

async function api(corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo na sua conta.');
  const r = await fetch('/api/marketing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` },
    body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || 'Não foi possível agora. Confira a internet.');
  return j;
}
const reais = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
const centavos = (t) => Math.round((Number(String(t || '').replace(/\./g, '').replace(',', '.')) || 0) * 100);
const dataBr = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');

function janela(html) {
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia dp-forma';
  overlay.innerHTML = html;
  document.body.appendChild(overlay);
  return overlay;
}
async function carregar(overlay) {
  try { return await api({ acao: 'ler' }); }
  catch (err) { showToast(err.message, 5000); overlay.remove(); return null; }
}
const carregando = (ic, titulo) => `<div class="card gc-form cfg-janela">${cabecalhoCfg(ic, titulo)}<div class="cfg-rolagem"><p class="cfg-ajuda">Carregando...</p></div></div>`;

const abrirBanner = (c) => { if (c) import('./banner-cupom.js').then(m => m.abrirBannerCupom(c)).catch(() => showToast('Não foi possível abrir o banner agora.')); };

// ── 🏷️ Cupons ──────────────────────────────────────────────────────────────
const textoCupom = (c) => (c.tipo === 'frete' ? 'Entrega grátis' : c.tipo === 'percentual'
  ? `${c.valor}% de desconto${c.maxDescontoCentavos ? ` (até ${formatarCentavos(c.maxDescontoCentavos)})` : ''}`
  : `${formatarCentavos(c.valor)} de desconto`);
function regrasCupom(c) {
  const r = [];
  if (c.minimoCentavos) r.push(`pedido a partir de ${formatarCentavos(c.minimoCentavos)}`);
  if (c.validoDe || c.validoAte) r.push(c.validoDe && c.validoAte ? `de ${dataBr(c.validoDe)} a ${dataBr(c.validoAte)}` : c.validoAte ? `até ${dataBr(c.validoAte)}` : `a partir de ${dataBr(c.validoDe)}`);
  r.push(c.porCliente ? `${c.porCliente}× por cliente` : 'sem limite por cliente');
  if (c.primeiraCompra) r.push('só 1ª compra');
  r.push(c.mostrarNaLoja ? 'aparece na loja' : 'só com o código');
  return r.join(' · ');
}
export async function abrirConfigCupons() {
  const overlay = janela(carregando('🏷️', 'Cupons de desconto'));
  const dados = await carregar(overlay);
  if (!dados) return;
  let cupons = dados.cupons || [];
  overlay.innerHTML = `
    <div class="card gc-form cfg-janela">
      ${cabecalhoCfg('🏷️', 'Cupons de desconto', 'O cliente digita o código no pedido, ou toca em Usar nos que aparecem na loja')}
      <div class="cfg-rolagem">
        <button type="button" class="btn-primary" data-novo style="width:100%;margin-top:4px;">➕ Criar cupom</button>
        <div data-lista class="mk-lista"></div>
        <p class="cfg-dica-box">Divulgue o código no Instagram, no WhatsApp ou num panfleto: toque em "🖼️ Banner" para baixar uma imagem pronta com o cupom. O desconto é conferido pelo sistema na hora do pedido: o cliente não consegue mudar o valor nem usar mais vezes do que você deixou.</p>
      </div>
    </div>`;
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
  const lista = overlay.querySelector('[data-lista]');
  const desenhar = () => {
    lista.innerHTML = cupons.length ? cupons.map(c => `
      <div class="mk-cupom ${c.ativo === false ? 'desligado' : ''}">
        <div><strong class="mk-codigo">${esc(c.codigo)}</strong> <span class="mk-selo">${esc(textoCupom(c))}</span>
          <small>${esc(regrasCupom(c))}</small>
          <small>Usado ${Number(c.usos) || 0}${c.limiteUsos ? ` de ${c.limiteUsos}` : ''} vez(es)${c.ativo === false ? ' · desligado' : ''}</small></div>
        <div class="mk-acoes"><button type="button" class="btn-secondary" data-banner="${esc(c.codigo)}" aria-label="Banner do cupom ${esc(c.codigo)}">🖼️ Banner</button>
          <button type="button" class="btn-secondary" data-editar="${esc(c.codigo)}">Editar</button>
          <button type="button" class="btn-secondary" data-apagar="${esc(c.codigo)}" aria-label="Apagar cupom ${esc(c.codigo)}">🗑</button></div>
      </div>`).join('') : '<p class="cfg-ajuda" style="margin:16px 0;">Nenhum cupom ainda. Toque em "Criar cupom".</p>';
    lista.querySelectorAll('[data-editar]').forEach(b => { b.onclick = () => formCupom(cupons.find(c => c.codigo === b.dataset.editar)); });
    lista.querySelectorAll('[data-banner]').forEach(b => { b.onclick = () => abrirBanner(cupons.find(c => c.codigo === b.dataset.banner)); });
    lista.querySelectorAll('[data-apagar]').forEach(b => {
      b.onclick = async () => {
        if (!confirm(`Apagar o cupom ${b.dataset.apagar}? Quem tiver o código não consegue mais usar.`)) return;
        b.disabled = true;
        try { cupons = (await api({ acao: 'apagarCupom', codigo: b.dataset.apagar })).cupons; desenhar(); showToast('Cupom apagado.'); }
        catch (err) { showToast(err.message, 5000); b.disabled = false; }
      };
    });
  };
  overlay.querySelector('[data-novo]').onclick = () => formCupom(null);
  desenhar();

  function formCupom(c) {
    const novo = !c;
    c = c || { tipo: 'percentual', valor: 10, porCliente: 1, ativo: true };
    const ov = janela(`
      <form class="card gc-form cfg-janela" novalidate>
        ${cabecalhoCfg('🏷️', novo ? 'Novo cupom' : `Cupom ${esc(c.codigo)}`, 'Regras do desconto')}
        <div class="cfg-rolagem">
          ${chaveCfg('ativo', c.ativo !== false, 'Cupom ligado', 'Desligado, o código para de funcionar na hora.')}
          <label>Código que o cliente digita<input name="codigo" maxlength="20" autocapitalize="characters" autocomplete="off" placeholder="EX: PIZZA10" value="${esc(c.codigo || '')}" ${novo ? '' : 'readonly'} /></label>
          <p class="cfg-ajuda">De 3 a 20 letras ou números, sem espaço nem acento.</p>
          <p class="cfg-secao">Desconto</p>
          <label>Tipo<select name="tipo">
            <option value="percentual" ${c.tipo === 'percentual' ? 'selected' : ''}>% sobre os itens</option>
            <option value="valor" ${c.tipo === 'valor' ? 'selected' : ''}>Valor fixo em R$</option>
            <option value="frete" ${c.tipo === 'frete' ? 'selected' : ''}>Entrega grátis</option></select></label>
          <div class="cfg-linha2" data-valor>
            <label data-pct>Porcentagem<input name="pct" type="number" min="1" max="100" inputmode="numeric" value="${c.tipo === 'percentual' ? esc(c.valor) : 10}" /></label>
            <label data-teto>Desconto máximo (R$, opcional)<input name="teto" inputmode="decimal" placeholder="0,00" value="${c.maxDescontoCentavos ? reais(c.maxDescontoCentavos) : ''}" /></label>
            <label data-rs>Valor do desconto (R$)<input name="rs" inputmode="decimal" placeholder="10,00" value="${c.tipo === 'valor' ? reais(c.valor) : ''}" /></label>
          </div>
          <label>Pedido mínimo (R$, sem a entrega)<input name="minimo" inputmode="decimal" placeholder="0,00" value="${reais(c.minimoCentavos || 0)}" /></label>
          <p class="cfg-secao">Validade e limites</p>
          <div class="cfg-linha2">
            <label>Vale a partir de<input name="de" type="date" value="${esc(c.validoDe || '')}" /></label>
            <label>Vale até<input name="ate" type="date" value="${esc(c.validoAte || '')}" /></label>
          </div>
          <div class="cfg-linha2">
            <label>Usos no total (0 = sem limite)<input name="limite" type="number" min="0" inputmode="numeric" value="${Number(c.limiteUsos) || 0}" /></label>
            <label>Vezes por cliente (0 = sem limite)<input name="porCliente" type="number" min="0" max="100" inputmode="numeric" value="${c.porCliente == null ? 1 : Number(c.porCliente)}" /></label>
          </div>
          ${chaveCfg('primeira', c.primeiraCompra === true, 'Só para a primeira compra', 'Cliente que já pediu na loja (mesmo WhatsApp) não consegue usar.')}
          ${chaveCfg('mostrar', c.mostrarNaLoja === true, 'Mostrar na loja', 'O cliente vê este cupom na página da loja e no fim do pedido, com o botão Usar. Desligado, só quem tem o código consegue usar.')}
        <p class="cfg-dica-box" data-previa></p>
          <p class="cfg-ajuda">Cada cliente é reconhecido pelo WhatsApp. Quem trocar de número consegue usar de novo: para cupons grandes, use "usos no total".</p>
        </div>
        ${barraCfg()}
      </form>`);
    const f = ov.querySelector('form');
    const cfg = ligarCfg(ov);
    const montar = () => ({
      codigo: String(f.codigo.value || '').toUpperCase().replace(/\s+/g, ''), tipo: f.tipo.value, ativo: f.ativo.checked,
      valor: f.tipo.value === 'percentual' ? Number(f.pct.value) : f.tipo.value === 'valor' ? centavos(f.rs.value) : 0,
      maxDescontoCentavos: f.tipo.value === 'percentual' ? centavos(f.teto.value) : 0,
      minimoCentavos: centavos(f.minimo.value), validoDe: f.de.value, validoAte: f.ate.value,
      limiteUsos: Number(f.limite.value) || 0, porCliente: Number(f.porCliente.value) || 0, primeiraCompra: f.primeira.checked, mostrarNaLoja: f.mostrar.checked
    });
    const previa = () => {
      const t = f.tipo.value;
      ov.querySelector('[data-pct]').hidden = t !== 'percentual';
      ov.querySelector('[data-teto]').hidden = t !== 'percentual';
      ov.querySelector('[data-rs]').hidden = t !== 'valor';
      const x = montar();
      ov.querySelector('[data-previa]').innerHTML = `Como o cliente vê: <strong>${esc(x.codigo || 'CODIGO')}</strong> · ${esc(textoCupom(x))}<br><small>${esc(regrasCupom(x))}</small>`;
    };
    f.oninput = previa; f.onchange = previa; previa();
    f.codigo.oninput = () => { const p = f.codigo.selectionStart; f.codigo.value = f.codigo.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); try { f.codigo.setSelectionRange(p, p); } catch (_) {} previa(); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const btn = f.querySelector('button[type="submit"]');
      btn.disabled = true; btn.textContent = 'Salvando...';
      try {
        cupons = (await api({ acao: 'salvarCupom', novo, cupom: montar() })).cupons;
        showToast(novo ? '🏷️ Cupom criado! Já pode baixar o banner para divulgar.' : 'Cupom salvo.');
        cfg.fechar(true); desenhar();
        if (novo) abrirBanner(cupons.find(x => x.codigo === montar().codigo));
      } catch (err) { showToast(err.message, 6000); btn.disabled = false; btn.textContent = '💾 Salvar'; }
    };
  }
}

// ── 💸 Cashback ────────────────────────────────────────────────────────────
export async function abrirConfigCashback() {
  const overlay = janela(carregando('💸', 'Cashback'));
  const dados = await carregar(overlay);
  if (!dados) return;
  const c = dados.cashback || {};
  const codigoDisponivel = dados.codigoDisponivel === true;
  overlay.innerHTML = `
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('💸', 'Cashback', 'Parte do pedido volta como saldo para a próxima compra')}
      <div class="cfg-rolagem">
        ${chaveCfg('ativo', c.ativo, 'Ligar o cashback', 'Vale para pedidos feitos pelo link da loja. O saldo fica no WhatsApp do cliente.')}
        <div class="cfg-linha2">
          <label>Quanto volta (%)<input name="percentual" type="number" min="1" max="30" inputmode="numeric" value="${Number(c.percentual) || 5}" /></label>
        </div>
        <p class="cfg-secao">Validade do saldo</p>
        <div class="cfg-validade">
          <label class="chk-lembrar"><input type="radio" name="validadeModo" value="nunca" ${c.validadeModo === 'nunca' ? 'checked' : ''} /> <span><strong>Não expira</strong> (vale até o cliente gastar)</span></label>
          <label class="chk-lembrar"><input type="radio" name="validadeModo" value="dias" ${c.validadeModo !== 'nunca' && c.validadeModo !== 'data' ? 'checked' : ''} /> <span><strong>Expira se ficar sem comprar</strong>: cada cashback novo renova o prazo</span></label>
          <label data-linha-dias>Dias sem comprar até vencer<input name="validade" type="number" min="7" max="365" inputmode="numeric" value="${Number(c.validadeDias) || 60}" /></label>
          <label class="chk-lembrar"><input type="radio" name="validadeModo" value="data" ${c.validadeModo === 'data' ? 'checked' : ''} /> <span><strong>Vence numa data fixa</strong> (campanha)</span></label>
          <label data-linha-data>Data do vencimento<input name="validadeData" type="date" value="${esc(c.validadeData || '')}" /></label>
        </div>
        <p class="cfg-dica-box" data-resumo-validade></p>
        ${chaveCfg('conferirEndereco', c.conferirEndereco !== false, 'Saldo só no endereço já atendido', 'Na entrega, o cashback só pode ser usado num endereço onde aquele WhatsApp já recebeu pedido. Evita que outra pessoa gaste o saldo só sabendo o número. Na retirada vale normal.')}
        ${chaveCfg('codigoWhats', c.codigoWhats === true, 'Pedir código do WhatsApp', codigoDisponivel ? 'Para ver e usar o saldo (e o cupom de 1ª compra), o cliente digita um código que chega no WhatsApp ou SMS. Cada código enviado tem custo no serviço de mensagens.' : 'Ainda não funciona: falta contratar e configurar o serviço de mensagens no servidor. Pode deixar ligado; começa a valer quando ele for configurado.')}
        ${chaveCfg('acumularCupom', c.acumularCupom === true, 'Deixar usar cupom + cashback juntos', 'Desligado (o normal): cupom, prêmio do cartão fidelidade e cashback não se somam no mesmo pedido; o site usa o que dá mais desconto ao cliente. Ligado: o cliente pode usar um cupom e o cashback no mesmo pedido. O prêmio do cartão fidelidade continua sozinho.')}
        <p class="cfg-dica-box" data-previa></p>
        <p class="cfg-ajuda">O saldo entra quando o pedido é concluído e é calculado sobre o que o cliente pagou pelos itens (sem a entrega e sem outros descontos). O cashback desconta só os produtos, nunca a entrega. Pedido cancelado devolve o saldo usado. Desligar o cashback para de dar saldo novo, mas quem já tem pode gastar até acabar.</p>
      </div>
      ${barraCfg()}
    </form>`;
  const f = overlay.querySelector('form');
  const cfg = ligarCfg(overlay);
  const modoAntes = c.validadeModo === 'nunca' || c.validadeModo === 'data' ? c.validadeModo : 'dias';
  const modo = () => (f.querySelector('input[name="validadeModo"]:checked') || {}).value || 'dias';
  const dataBr = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : '');
  const previa = () => {
    const p = Math.min(30, Math.max(1, Number(f.percentual.value) || 0));
    const dias = Number(f.validade.value) || 60;
    const m = modo();
    overlay.querySelector('[data-linha-dias]').classList.toggle('hidden', m !== 'dias');
    overlay.querySelector('[data-linha-data]').classList.toggle('hidden', m !== 'data');
    const prazo = m === 'nunca' ? 'quando quiser (não expira)' : m === 'data' ? `até ${dataBr(f.validadeData.value) || 'a data escolhida'}` : `em até ${dias} dias`;
    overlay.querySelector('[data-previa]').innerHTML = `Exemplo: num pedido de R$ 50,00 o cliente ganha <strong>${formatarCentavos(Math.floor(5000 * p / 100))}</strong> para usar ${prazo}.`;
    // ⏳ Resumo da regra, em palavras, antes de salvar
    let resumo = m === 'nunca' ? 'O saldo do cliente <strong>não vence</strong>: vale até ele gastar.'
      : m === 'data' ? `O saldo do cliente <strong>vence em ${dataBr(f.validadeData.value) || '(escolha a data)'}</strong>, às 23:59.`
      : `Aviso: o saldo do cliente é <strong>zerado depois de ${dias} dias sem novos pedidos</strong>. Cada cashback novo renova o prazo.`;
    if (m !== modoAntes && modoAntes === 'nunca') resumo += '<br/>Quem já tem saldo continua sem vencimento até ganhar um cashback novo; a partir daí vale a regra nova (com o prazo inteiro).';
    else if (m !== modoAntes) resumo += '<br/>A regra nova vale para os próximos cashbacks. Quem já tem saldo nunca fica com prazo menor do que já tinha.';
    overlay.querySelector('[data-resumo-validade]').innerHTML = resumo;
  };
  f.oninput = previa; f.onchange = previa; previa();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Salvando...';
    try {
      await api({ acao: 'salvar', secao: 'cashback', dados: { ativo: f.ativo.checked, percentual: Number(f.percentual.value), validadeDias: Number(f.validade.value), validadeModo: modo(), validadeData: f.validadeData.value, conferirEndereco: f.conferirEndereco.checked, codigoWhats: f.codigoWhats.checked, acumularCupom: f.acumularCupom.checked } });
      showToast(f.ativo.checked ? '💸 Cashback ligado!' : 'Cashback desligado.');
      cfg.fechar(true);
    } catch (err) { showToast(err.message, 6000); btn.disabled = false; btn.textContent = '💾 Salvar'; }
  };
}

// ── 📅 Pedido agendado ─────────────────────────────────────────────────────
export async function abrirConfigAgendamento() {
  const overlay = janela(carregando('📅', 'Pedido agendado'));
  const dados = await carregar(overlay);
  if (!dados) return;
  const a = dados.agendamento || {};
  const opc = (v, lista, txt) => lista.map(x => `<option value="${x}" ${Number(v) === x ? 'selected' : ''}>${txt(x)}</option>`).join('');
  overlay.innerHTML = `
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('📅', 'Pedido agendado', 'O cliente escolhe o dia e a hora, mesmo com a loja fechada')}
      <div class="cfg-rolagem">
        ${chaveCfg('ativo', a.ativo, 'Aceitar pedidos agendados', 'Só aparecem horários em que a loja está aberta (⚙ Horários).')}
        <div class="cfg-linha2">
          <label>Até quantos dias à frente<select name="dias">${opc(a.diasMax ?? 3, [0, 1, 2, 3, 5, 7, 14], x => (x ? `${x} dia(s)` : 'Só hoje'))}</select></label>
          <label>Horários de<select name="intervalo">${opc(a.intervaloMin || 30, [15, 30, 60], x => `${x} em ${x} min`)}</select></label>
        </div>
        <div class="cfg-linha2">
          <label>Antecedência mínima<select name="antecedencia">${opc(a.antecedenciaMin || 60, [15, 30, 45, 60, 90, 120, 180, 240, 1440], x => (x >= 1440 ? '1 dia' : x >= 60 && x % 60 === 0 ? `${x / 60} h` : `${x} min`))}</select></label>
          <label>Pedidos por horário (0 = sem limite)<input name="max" type="number" min="0" max="200" inputmode="numeric" value="${Number(a.maxPorHorario) || 0}" /></label>
        </div>
        <label>Mandar para a fila quanto tempo antes<select name="avisar">${opc(a.avisarMinAntes || 40, [10, 20, 30, 40, 60, 90, 120, 180], x => `${x} min antes`)}</select></label>
        <p class="cfg-dica-box">No painel, o pedido agendado fica numa caixa própria ("📅 Agendados") e entra sozinho na fila de pedidos novos no tempo que você escolheu acima, com o relógio do aceite começando nessa hora. Dá para começar antes ("Começar agora") ou cancelar.</p>
        <p class="cfg-ajuda">O painel precisa estar aberto em algum aparelho para mandar o pedido para a fila na hora. Se estiver fechado, ele entra assim que alguém abrir.</p>
      </div>
      ${barraCfg()}
    </form>`;
  const f = overlay.querySelector('form');
  const cfg = ligarCfg(overlay);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Salvando...';
    try {
      await api({ acao: 'salvar', secao: 'agendamento', dados: { ativo: f.ativo.checked, diasMax: Number(f.dias.value), intervaloMin: Number(f.intervalo.value), antecedenciaMin: Number(f.antecedencia.value), maxPorHorario: Number(f.max.value) || 0, avisarMinAntes: Number(f.avisar.value) } });
      AppState.agendamentoAtivo = f.ativo.checked;
      showToast(f.ativo.checked ? '📅 Pedido agendado ligado!' : 'Pedido agendado desligado.');
      cfg.fechar(true);
    } catch (err) { showToast(err.message, 6000); btn.disabled = false; btn.textContent = '💾 Salvar'; }
  };
}

// ── 📈 Pixel do Meta e Google Analytics ─────────────────────────────────────
export async function abrirConfigRastreio() {
  const overlay = janela(carregando('📈', 'Pixel e Analytics'));
  const dados = await carregar(overlay);
  if (!dados) return;
  const r = dados.rastreio || {};
  overlay.innerHTML = `
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('📈', 'Pixel do Meta e Google Analytics', 'Medir quem visita e quem compra pelo link da loja')}
      <div class="cfg-rolagem">
        <label>ID do Pixel do Meta (Facebook/Instagram)<input name="pixel" inputmode="numeric" autocomplete="off" placeholder="Só números, ex.: 123456789012345" value="${esc(r.metaPixelId || '')}" /></label>
        <p class="cfg-ajuda">No Gerenciador de Eventos do Meta: Fontes de dados → seu Pixel → o número embaixo do nome.</p>
        <label>ID do Google Analytics 4<input name="ga" autocomplete="off" autocapitalize="characters" placeholder="G-XXXXXXXXXX" value="${esc(r.ga4Id || '')}" /></label>
        <p class="cfg-ajuda">No Google Analytics: Administrador → Fluxos de dados → seu site → "ID da métrica".</p>
        <p class="cfg-dica-box">Eventos enviados: visita à loja, produto visto, item na sacola, início do pedido e compra (com o valor). Deixe em branco para não enviar nada. O cliente vê um aviso e só é medido se tocar em "Aceitar".</p>
      </div>
      ${barraCfg()}
    </form>`;
  const f = overlay.querySelector('form');
  const cfg = ligarCfg(overlay);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Salvando...';
    try {
      await api({ acao: 'salvar', secao: 'rastreio', dados: { metaPixelId: f.pixel.value.trim(), ga4Id: f.ga.value.trim() } });
      showToast('📈 Salvo! Vale para quem abrir a loja a partir de agora.');
      cfg.fechar(true);
    } catch (err) { showToast(err.message, 6000); btn.disabled = false; btn.textContent = '💾 Salvar'; }
  };
}
