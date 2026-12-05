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

// 🛡️ Aviso antigolpe para o cliente (checkout e acompanhamento). valor = texto pronto ("R$ 42,00") ou vazio.
// forma: pix | pix_online | cartao_entrega | dinheiro | pago
export function avisoCompraSegura(forma, valor = '', lojaNome = 'a loja') {
  const v = valor ? `<strong class="dp-money">${valor}</strong>` : 'o valor do pedido';
  const textos = {
    pago: `✅ <strong>Já está pago.</strong> Não pague nada a mais na entrega. Se alguém cobrar, recuse e fale com a loja.`,
    pix_online: `Pague <strong>só pelo QR Code desta página</strong>. A loja nunca pede Pix por WhatsApp, ligação ou para outra chave.`,
    pix: `Antes de pagar o Pix, confira no app do banco se o recebedor é <strong>${lojaNome}</strong> e se o valor é exatamente ${v}. Desconfie de outra chave ou de outro nome.`,
    cartao_entrega: `Na entrega, <strong>olhe o visor da maquininha</strong> antes de aproximar o cartão ou digitar a senha: tem que ser exatamente ${v}. Não entregue o cartão na mão de ninguém.`,
    dinheiro: `Pague exatamente ${v} na entrega (mais o troco combinado). A loja não cobra "taxa extra" por mensagem.`
  };
  if (!textos[forma]) return '';
  return `<div class="dp-seguro" role="note"><strong>🛡️ Compra segura</strong><p>${textos[forma]}</p></div>`;
}
