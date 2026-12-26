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
    cartao_online: `Digite o cartão <strong>só no formulário do Mercado Pago desta página</strong>. A loja nunca pede número, validade ou código do cartão por WhatsApp ou ligação.`,
    infinitepay: `Você vai para a página de pagamento da <strong>InfinitePay</strong> (endereço terminado em infinitepay.io), com o valor de ${v}. Pague só por ela: a loja nunca pede Pix ou cartão por WhatsApp ou ligação.`,
    pix: `Antes de pagar o Pix, confira no app do banco se o recebedor é <strong>${lojaNome}</strong> e se o valor é exatamente ${v}. Desconfie de outra chave ou de outro nome.`,
    cartao_entrega: `Na entrega, <strong>olhe o visor da maquininha</strong> antes de aproximar o cartão ou digitar a senha: tem que ser exatamente ${v}. Não entregue o cartão na mão de ninguém.`,
    dinheiro: `Pague exatamente ${v} na entrega (mais o troco combinado). A loja não cobra "taxa extra" por mensagem.`
  };
  if (!textos[forma]) return '';
  return `<div class="dp-seguro" role="note"><strong>🛡️ Compra segura</strong><p>${textos[forma]}</p></div>`;
}

// 👁 Olhinho para mostrar/esconder senha: liga sozinho em todo campo de senha que aparecer na tela
// (cadastro, login, senha do Pix, chaves). PIN de 4 números (caixa/supervisor) fica sem: ninguém revela o PIN
// do supervisor na tela do caixa. Campo com data-sem-olho também fica sem o botão.
export function ligarOlhoSenha(raiz = document) {
  const pôr = (inp) => {
    if (inp.dataset.olho || inp.hasAttribute('data-sem-olho') || inp.classList.contains('pin-campo') || (inp.maxLength > 0 && inp.maxLength <= 4) || !inp.parentNode) return;
    inp.dataset.olho = '1';
    const caixa = document.createElement('span');
    caixa.className = 'dp-senha';
    inp.parentNode.insertBefore(caixa, inp);
    caixa.appendChild(inp);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dp-senha-olho';
    b.textContent = '👁';
    b.setAttribute('aria-label', 'Mostrar senha');
    b.title = 'Mostrar senha';
    b.onclick = () => {
      const mostrar = inp.type === 'password';
      inp.type = mostrar ? 'text' : 'password';
      b.textContent = mostrar ? '🙈' : '👁';
      b.setAttribute('aria-label', mostrar ? 'Esconder senha' : 'Mostrar senha');
      b.title = b.getAttribute('aria-label');
      b.setAttribute('aria-pressed', String(mostrar));
      inp.focus();
    };
    caixa.appendChild(b);
  };
  const varrer = (no) => {
    if (no.nodeType !== 1) return;
    if (no.matches('input[type="password"]')) pôr(no);
    no.querySelectorAll && no.querySelectorAll('input[type="password"]').forEach(pôr);
  };
  varrer(raiz.body || raiz);
  new MutationObserver((ms) => ms.forEach(m => m.addedNodes.forEach(varrer))).observe(raiz.body || raiz, { childList: true, subtree: true });
}

// ── Padrão das telas de ⚙ Configurações ─────────────────────────────────────────────
// Cabeçalho igual em todas (ícone, título, 1 linha de explicação, ✕), chave liga/desliga grande,
// barra de salvar presa embaixo com "● Alterações não salvas" e pergunta antes de fechar sem salvar.
// Estrutura: <form class="card gc-form cfg-janela"> cabecalhoCfg + <div class="cfg-rolagem">…</div> + barraCfg </form>
export const cabecalhoCfg = (ic, titulo, sub = '') =>
  `<div class="cfg-cab"><span class="cfg-ic" aria-hidden="true">${ic}</span><div class="cfg-tit"><h3>${titulo}</h3>${sub ? `<small>${sub}</small>` : ''}</div>` +
  `<button class="cfg-x" type="button" data-fechar aria-label="Voltar">← Voltar</button></div>`;

// v325: Esc volta da tela cheia do painel (só da tela de cima; popup curto por
// cima continua cuidando do próprio Esc). Clica no botão de voltar da tela,
// então "sair sem salvar?" e as outras perguntas continuam valendo.
let escTelaCheiaLigado = false;
export function ligarEscTelaCheia() {
  if (escTelaCheiaLigado) return;
  escTelaCheiaLigado = true;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const alvo = e.target;
    // Busca com texto: o primeiro Esc limpa a busca (quem cuida é a própria tela)
    if (alvo && alvo.type === 'search' && alvo.value) return;
    // Edição de preço na lista e lista suspensa aberta: o Esc é deles
    if (alvo && (alvo.dataset?.precoLista || alvo.tagName === 'SELECT')) return;
    const telas = [...document.querySelectorAll('.gc-overlay')].filter(o => o.isConnected && !o.hidden);
    const topo = telas[telas.length - 1];
    if (!topo || !(topo.classList.contains('dp-tela-cheia') || topo.classList.contains('in-overlay'))) return;
    const voltar = topo.querySelector('.cfg-cab [data-fechar], #gc-fechar, [data-fechar]');
    if (!voltar) return;
    e.preventDefault();
    e.stopPropagation();
    voltar.click();
  }, true);
}

export const chaveCfg = (nome, ligado, titulo, sub = '', extra = '') =>
  `<label class="cfg-chave"><span><strong>${titulo}</strong>${sub ? `<small>${sub}</small>` : ''}</span>` +
  `<input type="checkbox" ${nome ? `name="${nome}"` : ''} ${ligado ? 'checked' : ''} ${extra} /><i aria-hidden="true"></i></label>`;

export const barraCfg = (texto = '💾 Salvar') =>
  `<div class="cfg-barra"><small data-sujo hidden>● Alterações não salvas</small><button class="btn-primary" type="submit">${texto}</button></div>`;

// Liga o ✕, o aviso de "não salvo" e a pergunta ao fechar. extra(): texto com o que mais conta como mudança
// (ex.: faixas escondidas). Campos dentro de [data-sem-sujo] não contam (ex.: cadastro de garçom que salva na hora).
export function ligarCfg(overlay, { extra = () => '' } = {}) {
  const janela = overlay.querySelector('.cfg-janela') || overlay;
  const estado = () => [...janela.querySelectorAll('input, select, textarea')]
    .filter(i => !i.closest('[data-sem-sujo]'))
    .map(i => (i.type === 'checkbox' || i.type === 'radio') ? (i.checked ? '1' : '0') : i.value).join('\u0001') + '\u0002' + extra();
  let inicial = estado();
  const sujo = () => estado() !== inicial;
  const aviso = janela.querySelector('[data-sujo]');
  const botao = janela.querySelector('.cfg-barra .btn-primary');
  const atualizar = () => {
    const s = sujo();
    if (aviso) aviso.hidden = !s;
    if (botao) botao.classList.toggle('cfg-salvar-quieto', !s);
  };
  const fechar = (forcar = false) => {
    if (!forcar && sujo() && !confirm('Sair sem salvar? As mudanças que você fez serão perdidas.')) return;
    overlay.remove();
  };
  janela.addEventListener('input', atualizar);
  janela.addEventListener('change', atualizar);
  overlay.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = () => fechar(); });
  atualizar();
  return { fechar, sujo, atualizar, limpar: () => { inicial = estado(); atualizar(); } };
}
