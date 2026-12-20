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

// ---- Regras da lista (usadas pela página /lojas e pelos testes em testes/guia-tela.js) ----
// Texto para comparar na busca: sem acento, minúsculo, sem espaço nas pontas
export const normalizar = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
// Loja aberta que não entrega no endereço (dá para retirar)
export const entregaLonge = (l) => l.entrega === 'fora' || l.entrega === 'bloqueado';
// Ordem das lojas: ABERTAS SEMPRE ANTES DAS FECHADAS (regra do dono). Dentro de cada grupo: as que entregam no endereço
// antes, depois a distância, depois o nome. Na simulação, a loja real vem primeiro dentro do seu grupo.
export function ordenarLojas(lista) {
  const peso = (l) => (l.aberta ? 0 : 10) + (entregaLonge(l) ? 2 : 0) + (l.real ? -1 : 0);
  return lista.sort((a, b) => peso(a) - peso(b) || (a.distanciaKm ?? 999) - (b.distanciaKm ?? 999) || String(a.nome).localeCompare(String(b.nome)));
}
// Produtos achados na busca: de loja aberta primeiro, depois o mais barato
export function ordenarProdutos(produtos) {
  return produtos.sort((a, b) => (a.loja.aberta ? 0 : 1) - (b.loja.aberta ? 0 : 1) || a.p - b.p);
}

const km = (n) => `${String(n).replace('.', ',')} km`;

// Marca o termo buscado no texto (ignora acentos e maiúsculas). Devolve HTML já escapado.
export function marcarTermo(texto, termo) {
  const t = String(texto ?? '');
  const alvo = String(termo || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  if (alvo.length < 2) return esc(t);
  let norm = '';
  const origem = []; // para cada letra "normalizada", a posição no texto original
  for (let i = 0; i < t.length; i++) {
    const n = t[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    for (let k = 0; k < n.length; k++) { norm += n[k]; origem.push(i); }
  }
  const pos = norm.indexOf(alvo);
  if (pos < 0) return esc(t);
  const ini = origem[pos], fim = origem[pos + alvo.length - 1] + 1;
  return `${esc(t.slice(0, ini))}<mark class="gd-marca-busca">${esc(t.slice(ini, fim))}</mark>${esc(t.slice(fim))}`;
}

export function cardLojaHtml(l, { link = true, termo = '' } = {}) {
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
  if (l.soRetirada) entrega = l.semEntrega ? '🏪 Não faz entrega (só retirada)' : '🏪 Só retirada agora';
  else if (l.entrega === 'fora') entrega = '🚫 Não entrega no seu endereço';
  else if (l.entrega === 'bloqueado') entrega = '🚫 Sem entrega na sua região agora';
  else if (l.entrega === 'ok') entrega = l.freteCentavos ? `🛵 ${formatarCentavos(l.freteCentavos)}` : '<span class="gd-gratis">🛵 Entrega grátis</span>';
  const linha2 = [entrega, l.distanciaKm != null ? km(l.distanciaKm) : ''].filter(Boolean).join(' · ');
  // Selos de promoção (no máximo 2, numa linha própria). Só o que a loja já aplica no pedido.
  const ICONE_SELO = { oferta: '🔥', frete: '🛵', fidelidade: '🎁' };
  const selos = (Array.isArray(l.promos) ? l.promos : []).filter(x => x && x.rotulo).slice(0, 2)
    .map(x => ({ tipo: ICONE_SELO[x.tipo] ? x.tipo : 'outro', rotulo: String(x.rotulo).slice(0, 22) }));
  const tag = link ? 'a' : 'div';
  // Frase para leitor de tela (lê tudo de uma vez, na ordem certa)
  const falado = [l.nome, l.aberta ? 'aberta' : String(l.situacao || 'fechada').replace(/^Fechado/, 'fechada'), l.nota ? `nota ${String(l.nota).replace('.', ',')}` : '',
    l.tempoEstimado || '', ...selos.map(x => x.rotulo), entrega.replace(/<[^>]+>/g, '').replace(/^\S+\s/, ''), l.distanciaKm != null ? km(l.distanciaKm) : ''].filter(Boolean).join(', ');
  const avisos = l.real ? [
    '<span class="gd-tag-real">Sua loja · real</span>',
    l.noGuia ? '<span class="gd-tag-alerta">Guia desligado: ligue em Configurações</span>' : '',
    l.inativa ? '<span class="gd-tag-alerta">Assinatura vencida: não apareceria</span>' : '',
    l.freteExemplo && l.entrega === 'ok' ? '<span class="gd-tag-cinza">taxa de exemplo</span>' : ''
  ].filter(Boolean).join(' ') : '';
  return `<${tag} class="gd-loja${l.aberta ? '' : ' gd-off'}${l.real ? ' gd-real' : ''}"${link ? ` href="/${esc(l.slug)}?origem=guia"` : ''}${l.real ? ' data-real' : ''}${link ? ` aria-label="${esc(falado)}"` : ''}>
    ${logo}
    <span class="gd-loja-txt">
      <strong>${marcarTermo(l.nome, termo)}</strong>
      ${l.aberta ? '' : `<span class="gd-selo-fechada">● ${esc(String(l.situacao || 'Fechada').replace(/^Fechado/, 'Fechada').replace(/^Pausada no momento$/, 'Fechada · pausada agora'))}</span>`}
      ${linha1 ? `<span class="gd-info">${linha1}</span>` : ''}
      ${selos.length ? `<span class="gd-selos">${selos.map(x => `<span class="gd-selo gd-selo-${x.tipo}">${ICONE_SELO[x.tipo] || '🏷️'} ${esc(x.rotulo)}</span>`).join('')}</span>` : ''}
      ${linha2 ? `<span class="gd-info">${linha2}</span>` : ''}
      ${avisos ? `<span class="gd-tags">${avisos}</span>` : ''}
    </span>
  </${tag}>`;
}
