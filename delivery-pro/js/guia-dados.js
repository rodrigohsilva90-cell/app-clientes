// Guia de Lojas: categorias e o "cartão" da loja (usado na página /lojas e na prévia das configurações da loja)
import { esc, formatarCentavos } from './config.js';

export const CATEGORIAS = [
  ['restaurante', '🍽️', 'Restaurante'],
  ['lanches', '🍔', 'Lanches'],
  ['pizzaria', '🍕', 'Pizza'],
  ['japonesa', '🍣', 'Japonesa'],
  ['marmita', '🍱', 'Marmita'],
  ['acai', '🍧', 'Açaí e sorvete'],
  ['doces', '🍰', 'Doces e bolos'],
  ['padaria', '🥖', 'Padaria'],
  ['mercado', '🛒', 'Mercado'],
  ['adega', '🍺', 'Adega e bebidas'],
  ['farmacia', '💊', 'Farmácia'],
  ['pet', '🐾', 'Pet shop'],
  ['roupas', '👕', 'Roupas e calçados'],
  ['outros', '🏪', 'Outros']
];
export const categoria = (id) => CATEGORIAS.find(c => c[0] === id) || CATEGORIAS[CATEGORIAS.length - 1];

// Sugestão de categoria pelo ramo escolhido no cadastro da loja
export function categoriaDoRamo(ramo) {
  const r = String(ramo || '').toLowerCase();
  const mapa = [['pizz', 'pizzaria'], ['lanch', 'lanches'], ['hamb', 'lanches'], ['japon', 'japonesa'], ['sushi', 'japonesa'], ['marmit', 'marmita'], ['acai', 'acai'], ['açaí', 'acai'], ['sorvet', 'acai'], ['doce', 'doces'], ['bolo', 'doces'], ['padar', 'padaria'], ['mercad', 'mercado'], ['adega', 'adega'], ['bebid', 'adega'], ['farm', 'farmacia'], ['pet', 'pet'], ['roup', 'roupas'], ['calç', 'roupas'], ['calc', 'roupas'], ['restaur', 'restaurante']];
  const achou = mapa.find(([k]) => r.includes(k));
  return achou ? achou[1] : 'outros';
}

const km = (n) => `${String(n).replace('.', ',')} km`;

export function cardLojaHtml(l, { link = true } = {}) {
  const [, emoji] = categoria(l.categoria);
  const cor = /^#[0-9a-f]{6}$/i.test(l.cor || '') ? l.cor : '#ea1d2c';
  const logo = l.logoUrl
    ? `<img class="gd-logo" src="${esc(l.logoUrl)}" alt="" loading="lazy" />`
    : `<span class="gd-logo" style="background:${cor}22">${emoji}</span>`;
  const linha1 = [
    l.aberta ? '<span class="gd-aberta">● Aberta</span>' : '',
    l.nota ? `⭐ ${String(l.nota.toFixed(1)).replace('.', ',')}` : '',
    l.tempoEstimado ? esc(l.tempoEstimado) : ''
  ].filter(Boolean).join(' · ');
  let entrega = '';
  if (l.soRetirada) entrega = '🏪 Só retirada agora';
  else if (l.entrega === 'fora') entrega = '🚫 Não entrega no seu endereço';
  else if (l.entrega === 'bloqueado') entrega = '🚫 Sem entrega na sua região agora';
  else if (l.entrega === 'ok') entrega = l.freteCentavos ? `🛵 ${formatarCentavos(l.freteCentavos)}` : '<span class="gd-gratis">🛵 Entrega grátis</span>';
  const linha2 = [entrega, l.distanciaKm != null ? km(l.distanciaKm) : ''].filter(Boolean).join(' · ');
  const tag = link ? 'a' : 'div';
  const avisos = l.real ? [
    '<span class="gd-tag-real">Sua loja · real</span>',
    l.noGuia ? '<span class="gd-tag-alerta">Guia desligado: ligue em Configurações</span>' : '',
    l.inativa ? '<span class="gd-tag-alerta">Assinatura vencida: não apareceria</span>' : '',
    l.freteExemplo && l.entrega === 'ok' ? '<span class="gd-tag-cinza">taxa de exemplo</span>' : ''
  ].filter(Boolean).join(' ') : '';
  return `<${tag} class="gd-loja${l.aberta ? '' : ' gd-off'}${l.real ? ' gd-real' : ''}"${link ? ` href="/${esc(l.slug)}?origem=guia"` : ''}${l.real ? ' data-real' : ''}>
    ${logo}
    <span class="gd-loja-txt">
      <strong>${esc(l.nome)}</strong>
      ${l.aberta ? '' : `<span class="gd-selo-fechada">● ${esc(String(l.situacao || 'Fechada').replace(/^Fechado/, 'Fechada').replace(/^Pausada no momento$/, 'Fechada · pausada agora'))}</span>`}
      ${linha1 ? `<span class="gd-info">${linha1}</span>` : ''}
      ${linha2 ? `<span class="gd-info">${linha2}</span>` : ''}
      ${avisos ? `<span class="gd-tags">${avisos}</span>` : ''}
    </span>
  </${tag}>`;
}
