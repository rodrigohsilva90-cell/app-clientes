// Peças visuais do Design System (prefixo .dp-*): ícones do sprite, "carregando" (skeleton) e lista vazia.
// Só devolvem HTML; quem chama decide onde colocar. Os estilos estão em css/design-tokens.css.

// Ícone do arquivo /icons.svg (ex.: icone('rota')). Nomes: novo, preparo, rota, pronto, check, alerta, fechar,
// caixa, dinheiro, pix, cartao, carrinho, busca, imprimir, mapa, relogio, usuario, config, loja, paleta, lista,
// vazio, sol, lua, whatsapp.
export const icone = (nome, titulo = '') =>
  `<svg class="dp-icone" ${titulo ? `role="img" aria-label="${titulo}"` : 'aria-hidden="true"'}><use href="/icons.svg#i-${nome}"></use></svg>`;

// Blocos cinza piscando no lugar do conteúdo enquanto ele carrega
export function skeleton(linhas = 3, { titulo = true, blocos = 0 } = {}) {
  const partes = [];
  if (titulo) partes.push('<span class="dp-skeleton dp-skeleton--titulo"></span>');
  for (let i = 0; i < blocos; i++) partes.push('<span class="dp-skeleton dp-skeleton--bloco"></span>');
  for (let i = 0; i < linhas; i++) partes.push(`<span class="dp-skeleton dp-skeleton--linha${i === linhas - 1 ? ' dp-skeleton--curta' : ''}"></span>`);
  return `<div aria-busy="true" aria-label="Carregando">${partes.join('')}</div>`;
}

// Lista vazia com desenho leve e uma frase do que fazer
export const estadoVazio = ({ icone: ic = 'vazio', titulo = 'Nada por aqui', texto = '' } = {}) =>
  `<div class="dp-vazio">${icone(ic)}<strong>${titulo}</strong>${texto ? `<small>${texto}</small>` : ''}</div>`;
