// Frete no pedido por telefone/entrega do caixa (PDV), com a MESMA conta do site e do servidor (js/frete.js).
//  • Endereço digitado → servidor (/api/frete/calcular) acha no mapa (guarda 30 dias) e devolve km + taxa + ganho do motoboy.
//  • Endereço não achado → faixas de km (Até 2 km, 2 a 4, 4 a 7, Acima de 7) para não travar o atendimento.
//  • Loja "por bairro" → o caixa escolhe o bairro na lista (funciona até sem internet).
// O valor do motoboy é congelado no pedido quando ele é lançado (repasseMotoboyCentavos).
import { auth, formatarCentavos, esc } from './config.js';
import { AppState } from './router.js';
import { calcularRepasse, valorPorBairro, valorFreteKm, adicionaisAgora, kmDaFaixa, FAIXAS_MANUAIS, normalizarBairro } from './frete.js';

const loja = () => AppState.lojaDados || {};
const cfg = () => loja().frete || null;
const porBairro = () => Boolean(cfg() && cfg().modo === 'bairro');
const NOME_FONTE = { mapa: 'pelo mapa', cache: 'pelo mapa', faixa: 'faixa escolhida', bairro: 'pelo bairro', manual: 'digitado à mão' };

// Campos novos da venda (entram em novaVenda e no rascunho)
export const freteVazio = () => ({ distanciaKm: null, bairro: '', freteFonte: null, freteAviso: null, faixasAbertas: false, destinoAprox: null });

// 📍 Ponto que o servidor achou no mapa para o endereço digitado (só vale com o frete calculado "pelo mapa")
const pontoValido = (c) => Boolean(c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng))
  && Math.abs(Number(c.lat)) <= 90 && Math.abs(Number(c.lng)) <= 180 && !(Number(c.lat) === 0 && Number(c.lng) === 0));

// Ganho do motoboy desta entrega, pela regra da loja (igual ao servidor)
export function repasseDaVenda(venda, freteCentavos) {
  const l = loja();
  return calcularRepasse(l.repasse, {
    freteCentavos, distanciaKm: venda.distanciaKm, bairro: venda.bairro,
    adicionalChuva: Boolean(l.repasse && l.repasse.chuvaAtiva)
  }, l);
}

// Campos que vão para o pedido de entrega (estado 1 de 4 do frete: calculado e congelado)
export function camposFretePedido(venda, freteCentavos) {
  return {
    distanciaKm: Number(venda.distanciaKm) > 0 ? Number(venda.distanciaKm) : null,
    ...(venda.bairro ? { bairro: String(venda.bairro).slice(0, 60) } : {}),
    freteFonte: venda.freteFonte || 'manual',
    freteEstado: 'frete_calculado',
    repasseMotoboyStatus: 'aguardando_entrega',
    repasseMotoboyCentavos: repasseDaVenda(venda, freteCentavos),
    // Pino APROXIMADO (endereço digitado no caixa, achado no mapa): o motoboy ganha mapa e rota, com aviso para conferir
    ...((venda.freteFonte === 'mapa' || venda.freteFonte === 'cache') && pontoValido(venda.destinoAprox)
      ? { destinoCoords: { lat: Number(venda.destinoAprox.lat), lng: Number(venda.destinoAprox.lng) }, pinoAproximado: true }
      : {})
  };
}

// HTML que fica embaixo do endereço
export function htmlFreteEntrega(venda) {
  const f = cfg();
  if (!f) return '';
  const bairros = porBairro() ? (Array.isArray(f.bairros) ? f.bairros : []) : [];
  const info = venda.freteFonte
    ? `${venda.distanciaKm ? `${String(venda.distanciaKm).replace('.', ',')} km · ` : ''}${venda.bairro ? `${esc(venda.bairro)} · ` : ''}${NOME_FONTE[venda.freteFonte] || ''}`
    : '';
  const faixas = venda.faixasAbertas && !porBairro() ? `
    <div class="pdv-frete-faixas">
      <small>Não achamos o endereço no mapa. Escolha a distância:</small>
      <div>${FAIXAS_MANUAIS.map(x => `<button type="button" class="btn-outline-sm" data-fr-faixa="${x.id}">${x.rotulo}<b>${formatarCentavos(valorFaixa(x.id))}</b></button>`).join('')}</div>
    </div>` : '';
  return `
    <div class="pdv-frete" data-fr>
      ${porBairro() ? `
        <label>Bairro<input data-fr-bairro list="pdv-bairros" value="${esc(venda.bairro)}" maxlength="60" placeholder="Escolha ou digite o bairro" autocomplete="off" /></label>
        <datalist id="pdv-bairros">${bairros.map(b => `<option value="${esc(b.nome)}">${formatarCentavos(b.centavos)}</option>`).join('')}</datalist>` : ''}
      <div class="pdv-frete-acoes">
        ${porBairro() ? '' : '<button type="button" class="btn-outline-sm" data-fr-calcular>📍 Calcular frete</button>'}
        ${porBairro() ? '' : `<button type="button" class="btn-outline-sm" data-fr-abrir-faixas>📏 Por faixa de km</button>`}
        <span class="pdv-frete-info" data-fr-info>${info}${venda.freteAviso ? ` <em>${esc(venda.freteAviso)}</em>` : ''}</span>
      </div>
      ${faixas}
    </div>`;
}

function valorFaixa(id) {
  const f = cfg();
  return valorFreteKm(f, kmDaFaixa(f, id)) + (f.modo === 'gratis' ? 0 : adicionaisAgora(loja()).centavos);
}

// Liga os botões. aoMudar() redesenha o formulário e os totais.
// subtotalCentavos() = subtotal da venda, para o "grátis acima de"
export function ligarFreteEntrega(box, venda, { aoMudar, subtotalCentavos }) {
  const f = cfg();
  if (!f) return;
  const gratis = () => Number(f.gratisAcimaCentavos) > 0 && subtotalCentavos() >= Number(f.gratisAcimaCentavos);
  // Qualquer frete que não veio do mapa (bairro, faixa, aviso) apaga o ponto aproximado antigo
  const aplicar = (dados) => { if ('freteCentavos' in dados) dados.freteEditado = false; if (('freteFonte' in dados || 'freteCentavos' in dados) && !('destinoAprox' in dados)) dados.destinoAprox = null; Object.assign(venda, dados); aoMudar(); };

  const campoBairro = box.querySelector('[data-fr-bairro]');
  if (campoBairro) campoBairro.onchange = () => {
    const nome = campoBairro.value.trim();
    if (!nome) return aplicar({ bairro: '', freteFonte: null, freteAviso: null });
    const certo = (f.bairros || []).find(b => normalizarBairro(b.nome) === normalizarBairro(nome));
    const vb = valorPorBairro(f, nome);
    if (!vb) return aplicar({ bairro: nome, freteFonte: null, freteAviso: '⚠ A loja não entrega nesse bairro (fora da tabela).' });
    aplicar({
      bairro: certo ? certo.nome : nome, freteFonte: 'bairro', distanciaKm: null,
      freteAviso: vb.outros ? 'bairro fora da lista: valor de "outros bairros"' : null,
      freteCentavos: gratis() ? 0 : vb.centavos + adicionaisAgora(loja()).centavos
    });
  };

  const abrir = box.querySelector('[data-fr-abrir-faixas]');
  if (abrir) abrir.onclick = () => aplicar({ faixasAbertas: !venda.faixasAbertas });
  box.querySelectorAll('[data-fr-faixa]').forEach(b => b.onclick = () => {
    const id = b.dataset.frFaixa;
    aplicar({ distanciaKm: kmDaFaixa(f, id), freteFonte: 'faixa', freteAviso: null, faixasAbertas: false, freteCentavos: gratis() ? 0 : valorFaixa(id) });
  });

  const calc = box.querySelector('[data-fr-calcular]');
  if (calc) calc.onclick = async () => {
    const endereco = String(venda.endereco || '').trim();
    if (endereco.length < 5) { aplicar({ freteAviso: 'Digite o endereço primeiro (rua, número e bairro).' }); return; }
    calc.disabled = true; calc.textContent = '⏳ Calculando...';
    try {
      const d = await calcularNoServidor({ endereco, subtotalCentavos: subtotalCentavos() });
      if (d.naoAchou) return aplicar({ faixasAbertas: true, freteAviso: null });
      if (d.foraBairro) return aplicar({ freteAviso: `⚠ A loja não entrega no bairro ${d.bairro}.`, distanciaKm: d.distanciaKm || null });
      if (d.fora) return aplicar({ freteAviso: `⚠ Fora da área de entrega (${String(d.distanciaKm).replace('.', ',')} km).`, distanciaKm: d.distanciaKm });
      if (d.bloqueado) return aplicar({ freteAviso: `⚠ Sem entrega em ${d.area && d.area.nome} agora.`, distanciaKm: d.distanciaKm });
      if (d.semLoja) return aplicar({ freteAviso: '⚠ A loja não marcou o endereço dela no mapa (Configurações → Entrega): digite a taxa.' });
      if (!d.configurado) return aplicar({ freteAviso: 'Frete não configurado: digite a taxa.' });
      aplicar({
        freteCentavos: Number(d.freteCentavos) || 0, distanciaKm: d.distanciaKm || null, bairro: d.bairro || venda.bairro || '',
        freteFonte: d.fonte || 'mapa', faixasAbertas: false,
        destinoAprox: (d.fonte === 'mapa' || d.fonte === 'cache') && pontoValido(d.destino) ? { lat: Number(d.destino.lat), lng: Number(d.destino.lng) } : null,
        freteAviso: [d.adicional, d.gratisPorValor ? 'grátis pelo valor do pedido' : null].filter(Boolean).join(' · ') || null
      });
    } catch (e) {
      // Sem internet ou servidor fora: segue pelas faixas
      aplicar({ faixasAbertas: true, freteAviso: e.message || 'Sem conexão: escolha a faixa.' });
    }
  };
}

async function calcularNoServidor(corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo na sua conta.');
  const controle = new AbortController();
  const t = setTimeout(() => controle.abort(), 9000);
  try {
    const r = await fetch('/api/frete/calcular', {
      method: 'POST', signal: controle.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` },
      body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || 'Não foi possível calcular.');
    return d;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Demorou demais: escolha a faixa.');
    throw e;
  } finally { clearTimeout(t); }
}

// O endereço mudou depois do cálculo pelo mapa: a distância antiga não vale mais
export function enderecoMudou(venda) {
  venda.destinoAprox = null; // o ponto era do endereço antigo
  if (venda.freteFonte === 'mapa' || venda.freteFonte === 'cache') {
    Object.assign(venda, { distanciaKm: null, freteFonte: null, freteAviso: 'endereço mudou: calcule de novo', ...(porBairro() ? {} : { bairro: '' }) });
    return true;
  }
  return false;
}
