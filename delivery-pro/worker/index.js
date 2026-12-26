export default {
  // Tarefa diária (agendada na Cloudflare): apaga os registros de auditoria cujo prazo de guarda acabou
  async scheduled(event, env, ctx) {
    // 💰 9h da manhã (Brasília): avisa no celular do dono quem ele precisa pagar hoje
    if (event && event.cron === CRON_AVISO_PAGAMENTO) { ctx.waitUntil(avisarPagamentosEquipe(env).then(r => console.log('aviso pagamento', JSON.stringify(r))).catch(err => console.error('aviso pagamento', err && err.stack || err))); return; }
    ctx.waitUntil(limparAuditoriaVencida(env).then(r => console.log('limpeza auditoria', JSON.stringify(r))).catch(err => console.error('limpeza auditoria', err && err.stack || err)));
    ctx.waitUntil(limparSuportesVencidos(env).catch(err => console.error('limpeza suporte', err && err.stack || err)));
    ctx.waitUntil(aplicarPlanosPendentes(env).catch(err => console.error('planos pendentes', err && err.stack || err)));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathParts = url.pathname.split('/').filter(Boolean);

    // 0. Domínio próprio (SITE_URL, ex.: https://rhdelivery.com.br): www.dominio → dominio;
    //    pizzacome.dominio → dominio/pizzacome (atalho com o nome da loja na frente). O endereço antigo continua funcionando.
    const redir = redirecionarDominio(env, url, request.method);
    if (redir) return redir;

    // 🔐 Login com Google pelo próprio endereço do site: a janela do Google abre em /__/auth/... daqui
    //    (os celulares bloqueiam a conversa entre o site e uma janela de outro endereço). Só repassa para o Firebase.
    if (pathParts[0] === '__' && (pathParts[1] === 'auth' || pathParts[1] === 'firebase')) {
      return repassarLoginFirebase(request, url);
    }

    // 1. CORS Preflight para chamadas da API
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization'
        }
      });
    }

    // Fotos enviadas pelas lojas (guardadas no KV "FOTOS"; o endereço nunca muda, então o cache é longo)
    if (pathParts[0] === 'fotos' && pathParts.length === 3 && request.method === 'GET') {
      return servirFoto(env, `${pathParts[1]}/${pathParts[2]}`);
    }

    // 🔎 Buscadores (Google, Bing): regras de rastreio e lista de lojas
    if (url.pathname === '/robots.txt' && (request.method === 'GET' || request.method === 'HEAD')) {
      return robotsTxt(env, url);
    }
    if (url.pathname === '/sitemap.xml' && (request.method === 'GET' || request.method === 'HEAD')) {
      return sitemapXml(env, url, ctx);
    }

    // 2. Ícone e manifest (instalação do app) por loja
    if (url.pathname === '/icone.svg') {
      // Logo oficial do RH Delivery (v326); o endereço antigo continua valendo
      return new Response(null, { status: 302, headers: { Location: '/marca/icone-rh-192.png', 'Cache-Control': 'public, max-age=86400' } });
    }
    if (pathParts.length === 2 && (pathParts[1] === 'manifest.webmanifest' || pathParts[1] === 'icone.svg')) {
      const slug = pathParts[0].toLowerCase();
      const pub = await dadosPublicosLoja(env, slug, ctx);
      if (pathParts[1] === 'icone.svg') {
        return new Response(iconeSvg(pub ? pub.nome : slug, pub ? pub.cor : '#ea1d2c'), {
          headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=300' }
        });
      }
      const nome = pub ? pub.nome : slug;
      const curto = nome.length <= 12 ? nome : nome.split(/\s+/).filter(p => !/^(d[aeo]s?|e)$/i.test(p)).slice(0, 2).join(' ').slice(0, 12);
      const manifest = {
        id: `/${slug}`,
        name: nome,
        short_name: curto || nome.slice(0, 12),
        description: pub ? descricaoLoja(pub) : undefined,
        start_url: /^[A-Za-z0-9_]{8,100}$/.test(url.searchParams.get('pedido') || '') ? `/${slug}/pedido/${url.searchParams.get('pedido')}` : `/${slug}?origem=app`,
        scope: `/${slug}`,
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: pub ? pub.cor : '#ea1d2c',
        icons: [{ src: `/${slug}/icone.svg`, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }]
      };
      return new Response(JSON.stringify(manifest), {
        headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=300' }
      });
    }

    // 3. Endpoints de API Segura (Checkout, Pix, Webhooks)
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/health') {
        return jsonResponse({ status: 'ok', region: 'edge', timestamp: Date.now() });
      }
      if (url.pathname === '/api/pedidos' && request.method === 'POST') {
        return criarPedidoSeguro(request, env);
      }
      if (url.pathname === '/api/publico' && request.method === 'GET') {
        return jsonResponse({ turnstile: env.TURNSTILE_SITEKEY || null, push: chavePublicaPush(env) });
      }
      if (url.pathname === '/api/mp/webhook' && request.method === 'POST') {
        return webhookMercadoPago(request, env, url);
      }
      if (url.pathname === '/api/termos' && request.method === 'POST') {
        return aceitarTermos(request, env);
      }
      if (url.pathname === '/api/mp/webhook-saas' && request.method === 'POST') {
        return webhookSaas(request, env, url);
      }
      if (url.pathname === '/api/assinatura' && request.method === 'POST') {
        return pagarAssinatura(request, env);
      }
      if (url.pathname === '/api/contas-pagar' && request.method === 'POST') {
        return contasPagarApi(request, env);
      }
      if (url.pathname === '/api/mp/verificar' && request.method === 'POST') {
        return verificarPix(request, env);
      }
      if (url.pathname === '/api/mp/config' && request.method === 'POST') {
        return configMercadoPago(request, env);
      }
      // 💠 InfinitePay (alternativa ao Mercado Pago): aviso de pagamento, conferência pela tela do cliente e configuração
      if (url.pathname === '/api/ip/webhook' && request.method === 'POST') {
        return webhookInfinitePay(request, env, url);
      }
      if (url.pathname === '/api/ip/verificar' && request.method === 'POST') {
        return verificarInfinitePay(request, env);
      }
      if (url.pathname === '/api/ip/config' && request.method === 'POST') {
        return configInfinitePay(request, env);
      }
      if (url.pathname === '/api/carrinho' && request.method === 'POST') {
        return registrarCarrinho(request, env);
      }
      if (url.pathname === '/api/fidelidade' && request.method === 'GET') {
        return consultarFidelidade(request, env, url);
      }
      if (url.pathname === '/api/fidelidade/carimbar' && request.method === 'POST') {
        return carimbarPedido(request, env);
      }
      if (url.pathname === '/api/loja-extra' && request.method === 'GET') {
        return lojaExtraPublica(request, env, url);
      }
      if (url.pathname === '/api/vitrine' && request.method === 'GET') {
        return vitrineRapida(env, url, ctx);
      }
      if (url.pathname === '/api/agenda' && request.method === 'GET') {
        return agendaPublica(request, env, url);
      }
      if (url.pathname === '/api/cupom/validar' && request.method === 'POST') {
        return validarCupomPublico(request, env);
      }
      if (url.pathname === '/api/codigo' && request.method === 'POST') {
        return codigoWhatsApi(request, env);
      }
      if (url.pathname === '/api/cashback' && request.method === 'GET') {
        return consultarCashback(request, env, url);
      }
      if (url.pathname === '/api/conta' && request.method === 'POST') {
        return contaClienteApi(request, env);
      }
      if (url.pathname === '/api/marketing' && request.method === 'POST') {
        return marketingDono(request, env);
      }
      if (url.pathname === '/api/agendados' && request.method === 'POST') {
        return pedidosAgendados(request, env);
      }
      if (url.pathname === '/api/motoboy/turno' && request.method === 'POST') {
        return turnoMotoboy(request, env);
      }
      if (url.pathname === '/api/motoboy/reserva' && request.method === 'POST') {
        return reservaMotoboy(request, env);
      }
      if (url.pathname === '/api/acertos' && request.method === 'POST') {
        return acertosMotoboy(request, env);
      }
      if (url.pathname === '/api/estoque' && request.method === 'POST') {
        return ajustarEstoque(request, env);
      }
      if (url.pathname === '/api/numero' && request.method === 'POST') {
        return numeroPedidoBalcao(request, env);
      }
      if ((url.pathname === '/api/pin' || url.pathname === '/api/pdv/autorizar-pin') && request.method === 'POST') {
        return pinDono(request, env);
      }
      if (url.pathname === '/api/frete/calcular' && request.method === 'POST') {
        return await freteApi(request, env);
      }
      if ((url.pathname === '/api/fiscal' || url.pathname === '/api/fiscal/emitir-nfce') && request.method === 'POST') {
        return fiscalApi(request, env);
      }
      if (url.pathname === '/api/mesa' && request.method === 'POST') {
        return mesaApi(request, env);
      }
      if (url.pathname === '/api/mesa-qr' && request.method === 'POST') {
        return mesaQrApi(request, env);
      }
      if (url.pathname === '/api/pdv' && request.method === 'POST') {
        return pdvApi(request, env);
      }
      if (url.pathname === '/api/mural' && request.method === 'POST') {
        return muralApi(request, env);
      }
      if (url.pathname === '/api/ajuda' && request.method === 'POST') {
        return pedidoAjuda(request, env);
      }
      if (url.pathname === '/api/acompanhar' && request.method === 'POST') {
        return acompanharPedido(request, env);
      }
      if (url.pathname === '/api/chat-cliente' && request.method === 'POST') {
        return chatClienteEnviar(request, env);
      }
      if (url.pathname === '/api/chat-motoboy' && request.method === 'POST') {
        return chatMotoboyEnviar(request, env);
      }
      if (url.pathname === '/api/cheguei' && request.method === 'POST') {
        return clienteChegou(request, env);
      }
      if (url.pathname === '/api/entrega/tentativa' && request.method === 'POST') {
        return tentativaEntrega(request, env);
      }
      if (url.pathname === '/api/notificar-chegada' && request.method === 'POST') {
        return notificarChegada(request, env);
      }
      if (url.pathname === '/api/motoboy/imprevisto' && request.method === 'POST') {
        return imprevistoMotoboy(request, env);
      }
      if (url.pathname === '/api/motoboy/pino' && request.method === 'POST') {
        return corrigirPinoMotoboy(request, env);
      }
      if (url.pathname === '/api/clientes' && request.method === 'POST') {
        return painelClientes(request, env);
      }
      if (url.pathname === '/api/carrinhos' && request.method === 'POST') {
        return painelCarrinhos(request, env);
      }
      if (url.pathname === '/api/push' && request.method === 'POST') {
        return inscreverPush(request, env);
      }
      if (url.pathname === '/api/notificar' && request.method === 'POST') {
        return notificarCliente(request, env);
      }
      if (url.pathname === '/api/foto' && request.method === 'POST') {
        return receberFoto(request, env, url);
      }
      if (url.pathname === '/api/suporte' && request.method === 'POST') {
        return suporteLoja(request, env);
      }
      if (url.pathname === '/api/avaliar' && request.method === 'POST') {
        return avaliarPedido(request, env);
      }
      if (url.pathname === '/api/lojas' && request.method === 'POST') {
        return criarLoja(request, env);
      }
      if (url.pathname === '/api/equipe' && request.method === 'POST') {
        return gerenciarEquipe(request, env);
      }
      if (url.pathname === '/api/minhas-lojas' && request.method === 'POST') {
        return minhasLojasApi(request, env);
      }
      if (url.pathname === '/api/master' && request.method === 'POST') {
        return painelMaster(request, env);
      }
      if (url.pathname === '/api/saas' && request.method === 'GET') {
        return jsonResponse(await configSaasPublica(env));
      }
      if (url.pathname === '/api/guia') {
        return guiaDeLojas(request, env, url);
      }
      return jsonResponse({ error: 'Rota de API não encontrada' }, 404);
    }

    // 4. Fallback para os arquivos estáticos do Cloudflare Pages
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Worker ativo');
  }
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*'
    }
  });
}

// ==============================================================// CHECKOUT SEGURO: o navegador manda só O QUE foi escolhido; o preço é
// recalculado aqui com o cardápio oficial do Firestore e o pedido é gravado
// pelo Worker (conta de serviço). Clientes não gravam pedidos direto no banco.
// Secret necessário: FIREBASE_SERVICE_ACCOUNT (JSON da conta de serviço).
// =====================================================================

class ErroPedido extends Error {
  constructor(mensagem, status = 400, extra = null) { super(mensagem); this.status = status; this.extra = extra; }
}

const FORMAS_PAGAMENTO = ['pix', 'cartao_entrega', 'dinheiro', 'cartao_online', 'infinitepay'];
// 💳 Cartão de crédito online (Mercado Pago da loja): o número do cartão NUNCA passa por aqui.
// O navegador manda só o "token" de uso único que o formulário do Mercado Pago gerou.
function lerCartaoOnline(c) {
  if (!c || typeof c !== 'object') throw new ErroPedido('Preencha os dados do cartão de novo.');
  const token = String(c.token || '');
  const metodo = String(c.paymentMethodId || '').toLowerCase();
  const emissor = c.issuerId == null || c.issuerId === '' ? null : String(c.issuerId);
  const email = String(c.email || '').trim().toLowerCase().slice(0, 120);
  const docTipo = String(c.docTipo || '').toUpperCase();
  const docNumero = String(c.docNumero || '').replace(/\D/g, '');
  if (!/^[A-Za-z0-9]{20,64}$/.test(token)) throw new ErroPedido('Preencha os dados do cartão de novo.');
  if (!/^[a-z_]{2,30}$/.test(metodo)) throw new ErroPedido('Bandeira do cartão não reconhecida.');
  if (emissor !== null && !/^\d{1,12}$/.test(emissor)) throw new ErroPedido('Preencha os dados do cartão de novo.');
  if (!/^[^\s@]{1,64}@[^\s@]{1,100}\.[^\s@]{2,20}$/.test(email)) throw new ErroPedido('Informe um e-mail válido para o comprovante do cartão.');
  if (!['CPF', 'CNPJ'].includes(docTipo) || !(docTipo === 'CPF' ? docNumero.length === 11 : docNumero.length === 14)) throw new ErroPedido('Informe o CPF do dono do cartão.');
  const totalEsperado = Math.round(Number(c.totalEsperadoCentavos));
  return { token, metodo, emissor, email, docTipo, docNumero, totalEsperado: Number.isInteger(totalEsperado) && totalEsperado >= 0 ? totalEsperado : null,
    sessao: /^[A-Za-z0-9:_-]{8,120}$/.test(String(c.deviceId || '')) ? String(c.deviceId) : null };
}

// Limite simples por IP (por instância do Worker): no máximo 8 pedidos a cada 10 minutos
const tentativasPorIp = new Map();
function dentroDoLimite(ip, maximo = 8) {
  const agora = Date.now();
  const janela = 10 * 60 * 1000;
  const lista = (tentativasPorIp.get(ip) || []).filter(t => agora - t < janela);
  if (lista.length >= maximo) return false;
  lista.push(agora);
  tentativasPorIp.set(ip, lista);
  if (tentativasPorIp.size > 5000) tentativasPorIp.clear();
  return true;
}

// PIN: só os ERROS contam (8 erros em 10 min bloqueiam). Acertos não gastam tentativa (caixa movimentado autoriza muito).
function pinBloqueado(chave) {
  const agora = Date.now();
  return (tentativasPorIp.get(chave) || []).filter(t => agora - t < 10 * 60 * 1000).length >= 8;
}
function anotarErroPin(chave) {
  const agora = Date.now();
  const lista = (tentativasPorIp.get(chave) || []).filter(t => agora - t < 10 * 60 * 1000);
  lista.push(agora);
  tentativasPorIp.set(chave, lista);
}

async function criarPedidoSeguro(request, env) {
  let aoFalhar = null;
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Pedidos online temporariamente indisponíveis (configuração pendente na loja).', 503);

    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(ip)) throw new ErroPedido('Muitos pedidos em pouco tempo. Aguarde alguns minutos.', 429);

    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Pedido em formato inválido.'); }

    // ---- Dados do cliente ----
    const slug = String(corpo.slug || '').toLowerCase();
    if (!/^[a-z0-9-]{2,40}$/.test(slug)) throw new ErroPedido('Loja inválida.');
    const token = String(corpo.checkoutToken || '');
    if (!/^chk_[A-Za-z0-9_]{20,80}$/.test(token)) throw new ErroPedido('Atualize a página e tente de novo.');
    const nome = String(corpo.clienteNome || '').trim();
    const whatsapp = String(corpo.clienteWhatsapp || '').replace(/\D/g, '');
    const tipoEntrega = corpo.tipoEntrega === 'retirada' ? 'retirada' : 'entrega';
    const endereco = tipoEntrega === 'retirada' ? 'Retirada na loja' : String(corpo.enderecoTexto || '').trim();
    let destino = corpo.destinoCoords && coordsValidas({ lat: Number(corpo.destinoCoords.lat), lng: Number(corpo.destinoCoords.lng) })
      ? { lat: Number(corpo.destinoCoords.lat), lng: Number(corpo.destinoCoords.lng) } : null;
    // Pino conferido pelo cliente; "manual" = ele arrastou o mapa (o motoboy é avisado para ligar se precisar)
    const pinoManual = Boolean(destino && corpo.destinoCoords.pinoManual === true);
    const pinoConfirmado = Boolean(destino && corpo.destinoCoords.confirmado === true);
    const partes = corpo.enderecoPartes && typeof corpo.enderecoPartes === 'object' ? corpo.enderecoPartes : {};
    const enderecoPartes = tipoEntrega === 'entrega'
      ? Object.fromEntries(['rua', 'numero', 'bairro', 'compl', 'cep', 'apelido'].map(k => [k, String(partes[k] || '').trim().slice(0, 120)]))
      : null;
    // Tipo do local (muda a tolerância do GPS na baixa) e quem vai receber (pedido para outra pessoa)
    const tipoLocal = ['casa', 'condominio', 'rural'].includes(corpo.tipoLocal) ? corpo.tipoLocal : 'casa';
    const recebedorNome = tipoEntrega === 'entrega' ? String(corpo.recebedorNome || '').trim().slice(0, 60) : '';
    const recebedorWhats = tipoEntrega === 'entrega' ? String(corpo.recebedorWhats || '').replace(/\D/g, '').slice(0, 13) : '';
    // Observação do cliente ("sem cebola", "não tocar a campainha"): texto livre, curto, sem quebras/controles
    const observacao = String(corpo.observacao || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
    const optInMarketing = corpo.optInMarketing === true;
    const formaPagamento = String(corpo.formaPagamento || '');
    const trocoBruto = corpo.trocoParaCentavos;
    const trocoParaCentavos = (trocoBruto === undefined || trocoBruto === null || trocoBruto === '') ? 0 : Number(trocoBruto);
    const origem = String(corpo.origem || 'direto').replace(/[^a-z0-9_-]/gi, '').slice(0, 30) || 'direto';
    const docFiscal = lerDocumentoFiscal(corpo.cpfCnpj);
    if (!docFiscal.ok) throw new ErroPedido(docFiscal.erro);
    if (nome.length < 2 || nome.length > 80) throw new ErroPedido('Informe seu nome.');
    if (whatsapp.length < 10 || whatsapp.length > 13) throw new ErroPedido('Informe um WhatsApp válido com DDD.');
    if (endereco.length < 5 || endereco.length > 250) throw new ErroPedido('Informe o endereço completo.');
    if (!FORMAS_PAGAMENTO.includes(formaPagamento)) throw new ErroPedido('Forma de pagamento inválida.');
    const dadosCartao = formaPagamento === 'cartao_online' ? lerCartaoOnline(corpo.cartao) : null;
    if (!Number.isInteger(trocoParaCentavos) || trocoParaCentavos < 0 || trocoParaCentavos > 100000000) throw new ErroPedido('Valor de troco inválido.');
    // Cupom: só o CÓDIGO vem do navegador (o desconto é calculado aqui). Cashback: só "quero usar".
    const codigoCupom = String(corpo.cupom || '').toUpperCase().replace(/\s+/g, '').slice(0, 30);
    if (codigoCupom && !RE_CUPOM.test(codigoCupom)) throw new ErroPedido('Cupom não encontrado ou encerrado. Confira o código.');
    const usarCashback = corpo.usarCashback === true;
    const agendadoTexto = corpo.agendadoPara == null || corpo.agendadoPara === '' ? '' : String(corpo.agendadoPara).slice(0, 20);

    const itensPedidos = Array.isArray(corpo.itens) ? corpo.itens : [];
    if (!itensPedidos.length) throw new ErroPedido('Sua sacola está vazia.');
    if (itensPedidos.length > 50) throw new ErroPedido('Pedido com itens demais.');

    // ---- Dados oficiais da loja ----
    const fs = await firestore(env);
    const slugDoc = await fs.ler(`slugs/${slug}`);
    if (!slugDoc || !slugDoc.ativo || !slugDoc.lojaId) throw new ErroPedido('Loja não encontrada ou fechada.', 404);
    const lojaId = String(slugDoc.lojaId);
    const [loja, cardapio, estado, marketing] = await Promise.all([
      fs.ler(`lojas/${lojaId}`),
      fs.ler(`lojas/${lojaId}/publico/cardapio_completo`),
      fs.ler(`lojas/${lojaId}/publico/estado`),
      fs.ler(`lojas/${lojaId}/segredos/marketing`)
    ]);
    if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
    if (!statusAssinatura(loja).ativa) throw new ErroPedido('Esta loja está temporariamente indisponível para pedidos online.', 403);
    const mkt = marketing || {};
    const cfgAg = cfgAgenda(mkt);
    // Pedido agendado: o horário precisa estar dentro do funcionamento da loja (a loja pode estar fechada agora)
    let agenda = null;
    if (agendadoTexto) {
      if (!cfgAg.ativo) throw new ErroPedido('Esta loja não está aceitando pedidos agendados agora. Atualize a página.', 409);
      agenda = validarHorarioAgendado(loja, cfgAg, agendadoTexto);
    }
    const situacao = situacaoLoja(loja, estado);
    if (!agenda && !situacao.aberta) {
      throw new ErroPedido((situacao.pausada
        ? 'A loja pausou os pedidos por alguns minutos. Tente de novo em instantes.'
        : (situacao.texto === 'Fechado' ? 'A loja está fechada no momento.' : `A loja está fechada agora (${situacao.texto.replace('Fechado · ', '')}).`))
        + (cfgAg.ativo ? ' Você pode agendar o pedido para um horário em que ela estiver aberta.' : ''), 409);
    }
    if (tipoEntrega === 'entrega' && modoOperacaoAtual(loja, agenda ? agenda.ms : Date.now()) === 'retirada') {
      throw new ErroPedido(agenda ? 'Nesse horário a loja está só com retirada no balcão. Escolha "Retirar na loja" ou outro horário.' : 'Neste momento a loja está só com retirada no balcão. Escolha "Retirar na loja".', 409);
    }
    const produtos = (cardapio?.produtos || []).filter(p => !p.excluido);
    const caminho = `lojas/${lojaId}/pedidos/${token}`;

    // Mesmo pedido enviado de novo (internet oscilando): devolve o que já foi gravado
    const jaExiste = await fs.ler(caminho);
    if (jaExiste) return jsonResponse({ id: token, chave: jaExiste.chaveAcomp || null, numeroPedido: jaExiste.numeroPedido, totalCentavos: jaExiste.totalCentavos, duplicado: true,
      aguardandoPix: jaExiste.status === 'aguardando_pagamento' && jaExiste.formaPagamento === 'pix' && jaExiste.pagamentoOnline !== 'infinitepay', aguardandoCartao: jaExiste.status === 'aguardando_pagamento' && jaExiste.pagamentoOnline === 'cartao',
      ...respostaInfinitePay(jaExiste),
      pagoCartao: jaExiste.pagamentoOnline === 'cartao' && jaExiste.pagamentoStatus === 'aprovado', agendado: Boolean(jaExiste.agendadoPara) }, 200);

    // Anti-trote: verificação invisível do Cloudflare Turnstile
    if (env.TURNSTILE_SECRET && !(await turnstileValido(env, corpo.turnstileToken, ip))) {
      throw new ErroPedido('Não conseguimos confirmar a verificação de segurança. Toque em enviar de novo.', 403);
    }

    // Trava: um pedido de entrega em andamento por WhatsApp (agendado não conta: é para outro horário)
    if (tipoEntrega === 'entrega' && !agenda) {
      const doCliente = await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'clienteWhatsapp', whatsapp, 20);
      const limite = Date.now() - 4 * 60 * 60 * 1000;
      const aberto = doCliente.find(p => p.id !== token && p.tipoEntrega === 'entrega' && ['novo', 'preparo', 'entrega'].includes(p.status) && (Date.parse(p.criadoEm) || 0) > limite);
      if (aberto) throw new ErroPedido(`Você já tem um pedido em andamento (#${aberto.numeroPedido || ''}). Aguarde ele chegar antes de fazer outro, ou fale com a loja.`, 409);
    }

    // Escolhas pelo nome e observação de cada item (ex.: "sem cebola")
    itensPedidos.forEach(i => {
      if (!i || typeof i !== 'object') return;
      const pr = produtos.find(p => p.id === i.produtoId);
      if (pr) i.selecoes = resolverEscolhas(pr, i.selecoes, i.escolhas);
    });

    // ---- Recalcula cada item com o cardápio oficial ----
    const hojeLoja = diaDaLoja(loja);
    const pedidoPorProduto = {};
    itensPedidos.forEach(i => { pedidoPorProduto[i.produtoId] = (pedidoPorProduto[i.produtoId] || 0) + (Number(i.quantidade) || 0); });
    // Estoque por tamanho/cor (varejo): soma o pedido de cada variação
    const pedidoPorVariacao = {};
    itensPedidos.forEach(i => {
      const pr = produtos.find(p => p.id === i.produtoId);
      if (!pr || !usaGrade(pr)) return;
      const k = chaveGrade(pr, i.selecoes);
      if (k) pedidoPorVariacao[`${pr.id}#${k}`] = (pedidoPorVariacao[`${pr.id}#${k}`] || 0) + (Number(i.quantidade) || 0);
    });
    const itens = itensPedidos.map(pedido => {
      const prod = produtos.find(p => p.id === pedido.produtoId);
      if (!prod) throw new ErroPedido('Um item da sua sacola não está mais à venda. Remova-o e adicione de novo.');
      if (prod.pausado) throw new ErroPedido(`"${prod.nome}" está pausado: a loja tirou este produto de venda. Remova-o da sacola.`, 409);
      if (prod.ocultoVitrine) throw new ErroPedido(`"${prod.nome}" é vendido só na loja. Remova-o da sacola.`, 409);
      let variacao = null;
      if (usaGrade(prod)) {
        variacao = chaveGrade(prod, pedido.selecoes);
        if (!variacao) throw new ErroPedido(`Escolha o tamanho e a cor de "${prod.nome}".`);
        const tem = Number(prod.estoqueGrade[variacao]) || 0;
        const nomeVar = variacao.split('|').filter(x => x !== '-').join(' / ');
        if (tem <= 0) throw new ErroPedido(`"${prod.nome}" (${nomeVar}) está esgotado. Escolha outro tamanho ou cor.`);
        if (pedidoPorVariacao[`${prod.id}#${variacao}`] > tem) throw new ErroPedido(`Só temos ${tem} unidade(s) de "${prod.nome}" (${nomeVar}). Diminua a quantidade.`);
      } else if (prod.controlarEstoque) {
        const tem = estoqueAtual(prod, hojeLoja);
        if (tem <= 0) throw new ErroPedido(`"${prod.nome}" está esgotado.`);
        if (pedidoPorProduto[prod.id] > tem) throw new ErroPedido(`Só temos ${tem} unidade(s) de "${prod.nome}". Diminua a quantidade.`);
      }
      const quantidade = Number(pedido.quantidade);
      if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 50) throw new ErroPedido(`Quantidade inválida em "${prod.nome}".`);
      const { unitarioCentavos, detalhes } = calcularItemOficial(prod, pedido.selecoes || {}, loja);
      const obsItem = textoLimpo(pedido.obs, 120);
      if (obsItem) detalhes.push(`Obs: ${obsItem}`); // aparece no painel, na impressão, no WhatsApp e na cozinha
      return { produtoId: prod.id, nome: nomeNoPedido(prod), quantidade, unitarioCentavos, detalhes, ...(variacao ? { variacao } : {}) };
    });

    // v320: ficha técnica — sem insumo para montar, o produto está esgotado
    if (itens.some(i => temReceitaSrv(produtos.find(p => p.id === i.produtoId)))) {
      const insumosLoja = await lerInsumos(fs, lojaId);
      for (const i of itens) {
        const prod = produtos.find(p => p.id === i.produtoId);
        if (!temReceitaSrv(prod)) continue;
        const disp = disponivelReceitaSrv(prod, insumosLoja);
        if (disp <= 0) throw new ErroPedido(`"${prod.nome}" está esgotado.`, 409);
        if (pedidoPorProduto[prod.id] > disp) throw new ErroPedido(`Só temos ${disp} unidade(s) de "${prod.nome}". Diminua a quantidade.`, 409);
      }
    }
    const subtotalCentavos = itens.reduce((acc, i) => acc + i.unitarioCentavos * i.quantidade, 0);
    if (subtotalCentavos <= 0) throw new ErroPedido('Total do pedido inválido.');
    const minimo = Number(loja.pedidoMinimoCentavos) || 0;
    if (subtotalCentavos < minimo) throw new ErroPedido(`O pedido mínimo desta loja é ${reais(minimo)}.`);

    // 📍 Pino corrigido pelo motoboy numa entrega anterior neste endereço: vale mais que o pino
    // automático do endereço (mas não mais que o pino que o próprio cliente arrastou no mapa).
    let pinoCorrigido = false;
    if (tipoEntrega === 'entrega' && !pinoManual) {
      try {
        const chavePino = await chaveEndereco(enderecoPartes);
        const guardado = chavePino ? await fs.ler(`lojas/${lojaId}/pinosCorrigidos/${chavePino}`) : null;
        if (guardado && coordsValidas({ lat: Number(guardado.lat), lng: Number(guardado.lng) })) {
          destino = { lat: Number(guardado.lat), lng: Number(guardado.lng) };
          pinoCorrigido = true;
        }
      } catch (err) { console.error('pino corrigido', err && err.message); }
    }

    // ---- Frete recalculado no servidor ----
    let freteCentavos = 0;
    let distanciaKm = null;
    if (tipoEntrega === 'entrega') {
      // No modo "por bairro" o valor vem do bairro escrito pelo cliente
      const frete = calcularFrete(loja, { ...(destino || {}), bairro: enderecoPartes && enderecoPartes.bairro }, new Date(agenda ? agenda.ms : Date.now()), subtotalCentavos);
      if (frete.configurado) {
        if (frete.semLoja) throw new ErroPedido('A loja ainda não marcou o endereço dela no mapa, então não dá para calcular a entrega. Escolha retirar na loja.', 409);
        if (frete.precisaBairro) throw new ErroPedido('Escreva o bairro para calcularmos a entrega.');
        if (frete.precisaLocal) throw new ErroPedido('Marque sua localização no mapa para calcularmos a entrega.');
        if (frete.foraBairro) throw new ErroPedido(`A loja não entrega no bairro ${String(frete.bairro).slice(0, 60)}. Escolha retirar na loja.`);
        if (frete.fora) throw new ErroPedido(`Seu endereço (${frete.distanciaKm} km) fica fora da área de entrega. Escolha retirar na loja.`);
        if (frete.bloqueado) throw new ErroPedido(`Não entregamos em ${frete.area.nome} ${frete.area.sempre ? 'no momento' : `das ${frete.area.inicio} às ${frete.area.fim}`}. Escolha retirar na loja.`, 409);
        freteCentavos = frete.freteCentavos;
        distanciaKm = frete.distanciaKm;
      }
    }
    let totalCentavos = subtotalCentavos + freteCentavos;
    // Pix automático (Mercado Pago da própria loja): o pedido só vai para a cozinha depois de pago
    let pixOnline = formaPagamento === 'pix' && loja.pixOnline === true && Boolean(env.MP_CHAVE);
    // 💳 Cartão online: só com o Mercado Pago da loja conectado e a opção ligada (com a chave pública)
    let cartaoOnline = formaPagamento === 'cartao_online';
    if (cartaoOnline && !cartaoOnlineLigado(loja, env)) throw new ErroPedido('O pagamento com cartão online está desligado nesta loja agora. Escolha outra forma de pagamento.', 409);
    // 💠 InfinitePay: o cliente paga (Pix ou cartão) na página da InfinitePay; o pedido só vai para a cozinha depois de pago
    let ipOnline = formaPagamento === 'infinitepay';
    if (ipOnline && !infinitePayLigado(loja, env)) throw new ErroPedido('O pagamento online está desligado nesta loja agora. Escolha outra forma de pagamento.', 409);
    // pedidos da InfinitePay abandonados há mais de 30 min: cancela e devolve o estoque antes de contar
    if (ipOnline) await expirarInfinitePay(fs, lojaId).catch(err => console.error('expirar ip', err && err.message));
    // Anti-flood: no máximo 2 Pix esperando pagamento ao mesmo tempo por WhatsApp
    if (pixOnline || ipOnline) {
      const recentes = await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'clienteWhatsapp', whatsapp, 20);
      const desde = Date.now() - 35 * 60 * 1000;
      const esperando = recentes.filter(p => p.id !== token && p.status === 'aguardando_pagamento' && (Date.parse(p.criadoEm) || 0) > desde);
      if (esperando.length >= 2) throw new ErroPedido(ipOnline ? 'Você já tem 2 pedidos esperando pagamento. Pague um deles ou espere 30 minutos para fazer outro pedido.' : 'Você já tem 2 Pix esperando pagamento. Pague um deles ou espere 30 minutos para fazer outro pedido.', 429);
    }
    // A loja tem pagamento antecipado (Pix automático do Mercado Pago ou InfinitePay)? E este pedido já paga antes?
    const temPagaAntes = Boolean((loja.pixOnline === true && env.MP_CHAVE) || infinitePayLigado(loja, env));
    const pagandoAntes = pixOnline || cartaoOnline || ipOnline;
    const escolhaPagaAntes = infinitePayLigado(loja, env) ? 'Escolha "Pix ou cartão online" e pague antes de enviar.' : 'Escolha "Pix" e pague pelo QR Code.';

    const caminhoCliente = `lojas/${lojaId}/clientes/${whatsapp}`;
    const fichaCliente = await fs.ler(caminhoCliente);
    // 👤 Conta Google do cliente (opcional para pedir; obrigatória para o cashback)
    const contaCliente = await contaDoCliente(request, env);
    // 🛡️ Conta da própria equipe/dono comprando aqui (modo teste): sem cashback e sem cupom de 1ª compra
    const pedidoInterno = contaCliente ? await ehEquipeDaLoja(fs, lojaId, loja, contaCliente.uid) : false;
    // Cliente com 2 ausências seguidas (confirmadas pelo balcão): só com Pix antecipado, se a loja tiver Pix automático
    const restrito = Boolean(fichaCliente && Number(fichaCliente.ausenciasSeguidas) >= 2);
    if (restrito && tipoEntrega === 'entrega' && temPagaAntes && !pagandoAntes) {
      throw new ErroPedido(`Para este WhatsApp, a loja pede o pagamento ${infinitePayLigado(loja, env) ? 'online' : 'pelo Pix'} antes da entrega. ${escolhaPagaAntes}`, 409);
    }
    const clienteVip = Boolean(fichaCliente && Number(fichaCliente.totalPedidos) >= 5);
    // Anti-trote: primeira compra alta (WhatsApp sem pedido concluído na loja) só com Pix antecipado
    const at = loja.antiTrote;
    if (at && at.ativo && tipoEntrega === 'entrega' && temPagaAntes && !pagandoAntes
      && !(fichaCliente && Number(fichaCliente.totalPedidos) > 0) && subtotalCentavos >= (Number(at.limiteCentavos) || 8000)) {
      throw new ErroPedido(`Na primeira compra acima de ${reais(Number(at.limiteCentavos) || 8000)}, a loja pede o pagamento ${infinitePayLigado(loja, env) ? 'online' : 'pelo Pix'} antes da entrega. ${escolhaPagaAntes}`, 409);
    }

    if (pedidoInterno) {
      if (usarCashback && (cfgCashback(mkt).ativo || saldoCashback(fichaCliente) > 0)) throw new ErroPedido(MSG_INTERNO_CB, 409);
      const cIn = codigoCupom && (mkt.cupons || {})[codigoCupom];
      if (cIn && cIn.primeiraCompra) throw new ErroPedido(MSG_INTERNO_CUPOM, 409);
    }

    // 🛡️ Anti-prejuízo (20/12/2026): cupom, prêmio do cartão fidelidade e cashback NÃO se somam no mesmo pedido.
    // O dono pode liberar só "cupom + cashback" (cashback.acumularCupom). A vitrine já escolhe o que dá mais desconto;
    // aqui o servidor confere de novo (pedido montado por fora ou tela antiga em cache).
    {
      const cbCfg = cfgCashback(mkt);
      // Só conta o que de fato seria usado: prêmio disponível na ficha e saldo de cashback que ainda vale
      const fidCfg = loja.fidelidade && loja.fidelidade.ativo ? loja.fidelidade : null;
      const premiosLivres = fidCfg ? Math.floor((Number(fichaCliente && fichaCliente.carimbos) || 0) / Math.max(1, Number(fidCfg.meta) || 10)) - (Number(fichaCliente && fichaCliente.premiosUsados) || 0) : 0;
      const pedePremio = Boolean(fidCfg) && corpo.usarPremio === true && Number(fidCfg.premioCentavos) > 0 && premiosLivres > 0;
      const pedeCupom = Boolean(codigoCupom);
      const pedeCb = usarCashback && (cbCfg.ativo || cbCfg.existe) && saldoCashback(fichaCliente) > 0;
      const juntos = (pedePremio ? 1 : 0) + (pedeCupom ? 1 : 0) + (pedeCb ? 1 : 0);
      const liberado = juntos === 2 && pedeCupom && pedeCb && cbCfg.acumularCupom;
      if (juntos > 1 && !liberado) {
        throw new ErroPedido(cbCfg.acumularCupom
          ? 'O prêmio do cartão fidelidade não se soma com cupom ou cashback no mesmo pedido. Escolha um e envie de novo.'
          : 'Cupom, prêmio do cartão fidelidade e cashback não se somam no mesmo pedido nesta loja. Escolha um e envie de novo.', 409);
      }
    }

    // Tudo o que for reservado daqui em diante (prêmio, cupom, cashback, vaga do horário) é desfeito se o pedido não for gravado
    const desfazer = [];
    const desfazerTudo = async () => { while (desfazer.length) { const f = desfazer.pop(); try { await f(); } catch (err) { console.error('desfazer reserva', err && err.message); } } };
    aoFalhar = desfazerTudo;

    // Prêmio do cartão fidelidade (desconto). Reserva o prêmio de forma atômica antes de gravar.
    const fid = loja.fidelidade && loja.fidelidade.ativo ? loja.fidelidade : null;
    let descontoFidelidadeCentavos = 0;
    if (fid && corpo.usarPremio === true && Number(fid.premioCentavos) > 0) {
      const meta = Math.max(1, Number(fid.meta) || 10);
      const r = await fs.incrementar(caminhoCliente, { premiosUsados: 1, carimbos: 0 });
      if (r.premiosUsados <= Math.floor((r.carimbos || 0) / meta)) {
        descontoFidelidadeCentavos = Math.min(Number(fid.premioCentavos), subtotalCentavos);
        totalCentavos -= descontoFidelidadeCentavos;
        desfazer.push(() => fs.incrementar(caminhoCliente, { premiosUsados: -1 }));
      } else {
        await fs.incrementar(caminhoCliente, { premiosUsados: -1 });
      }
    }
    const devolverPremio = desfazerTudo;

    // Endereço normalizado (sem guardar o endereço em si): serve para a 1ª compra do cupom e para o cashback (M2/M3)
    const chaveEnd = tipoEntrega === 'entrega' ? await chaveEndereco(enderecoPartes) : null;
    // M2/M3: com o código ligado (provedor no Worker + opção da loja), cupom de 1ª compra e cashback pedem o WhatsApp confirmado
    if (codigoLigado(env, mkt)) {
      const cupomPrimeira = codigoCupom && (mkt.cupons || {})[codigoCupom] && (mkt.cupons || {})[codigoCupom].primeiraCompra;
      if (((usarCashback && saldoCashback(fichaCliente) > 0) || cupomPrimeira) && !(await tokenCodigoOk(env, lojaId, whatsapp, corpo.verificacao))) {
        await desfazerTudo(); throw new ErroPedido('Confirme seu WhatsApp com o código para usar o cupom ou o cashback.', 428);
      }
    }

    // Cupom com código: confere as regras e reserva 1 uso no total e 1 uso do cliente (contadores atômicos)
    let cupomAplicado = null;
    let descontoCupomCentavos = 0;
    if (codigoCupom) {
      const c = (mkt.cupons || {})[codigoCupom];
      const erroCupom = conferirCupom(c, hojeLoja, subtotalCentavos);
      if (erroCupom) { await desfazerTudo(); throw new ErroPedido(erroCupom, 409); }
      if (c.primeiraCompra && fichaCliente && (Number(fichaCliente.totalPedidos) > 0 || Number(fichaCliente.pedidosFeitos) > 0)) {
        await desfazerTudo(); throw new ErroPedido('Este cupom é só para a primeira compra na loja.', 409);
      }
      // M3 (auditoria): a 1ª compra também é por endereço; trocar o WhatsApp não libera o cupom de novo no mesmo endereço
      if (c.primeiraCompra && chaveEnd) {
        const visto = await fs.ler(`lojas/${lojaId}/enderecosPedidos/${chaveEnd}`).catch(() => null);
        if (visto && Number(visto.pedidos) > 0) { await desfazerTudo(); throw new ErroPedido('Este cupom é só para a primeira compra na loja, e este endereço já fez pedido.', 409); }
      }
      const calc = descontoDoCupom(c, { subtotalCentavos, descontoFidelidadeCentavos, freteCentavos, tipoEntrega });
      if (calc.erro) { await desfazerTudo(); throw new ErroPedido(calc.erro, 409); }
      const campo = `c_${codigoCupom}`;
      const caminhoUso = `lojas/${lojaId}/segredos/cuponsUso`;
      const rTotal = await fs.incrementar(caminhoUso, { [campo]: 1 });
      desfazer.push(() => fs.incrementar(caminhoUso, { [campo]: -1 }));
      if (Number(c.limiteUsos) > 0 && rTotal[campo] > Number(c.limiteUsos)) { await desfazerTudo(); throw new ErroPedido('Este cupom já atingiu o limite de usos.', 409); }
      const porCliente = c.porCliente == null ? 1 : Number(c.porCliente) || 0;
      const campoCliente = `cuponsUsados.${campo}`;
      const rCliente = await fs.incrementar(caminhoCliente, { [campoCliente]: 1 });
      desfazer.push(() => fs.incrementar(caminhoCliente, { [campoCliente]: -1 }));
      if (porCliente && rCliente[campoCliente] > porCliente) { await desfazerTudo(); throw new ErroPedido(porCliente === 1 ? 'Você já usou este cupom.' : `Você já usou este cupom ${porCliente} vezes (o limite).`, 409); }
      descontoCupomCentavos = Math.min(calc.desconto, Math.max(0, totalCentavos));
      totalCentavos -= descontoCupomCentavos;
      cupomAplicado = { codigo: codigoCupom, tipo: c.tipo };
    }

    // Cashback: usa o saldo que ainda vale, tirando de forma atômica (se o saldo mudou no meio, desfaz e avisa)
    let cashbackUsadoCentavos = 0;
    // Loja que desligou o cashback: não dá mais, mas o saldo de quem já tinha continua valendo até acabar
    if (usarCashback && totalCentavos > 0 && (cfgCashback(mkt).ativo || (cfgCashback(mkt).existe && saldoCashback(fichaCliente) > 0))) {
      if (!contaCliente) { await desfazerTudo(); throw new ErroPedido('Entre com a sua conta Google para usar o cashback.', 401); }
      if (!fichaDaConta(fichaCliente, contaCliente.uid)) { await desfazerTudo(); throw new ErroPedido('O cashback deste WhatsApp está em outra conta Google. Entre com ela ou desmarque "usar cashback".', 409); }
      if (tipoEntrega === 'entrega' && cfgCashback(mkt).conferirEndereco && saldoCashback(fichaCliente) > 0) {
        const visto = chaveEnd ? await fs.ler(`lojas/${lojaId}/enderecosPedidos/${chaveEnd}`).catch(() => null) : null;
        let conhecido = Boolean(visto && visto.w && Number(visto.w[`h${await chaveWhats(whatsapp)}`]) > 0);
        // Entregas de antes desta regra: procura nos pedidos concluídos deste número (e já anota para a próxima vez)
        if (!conhecido && chaveEnd) {
          const antigos = await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'clienteWhatsapp', whatsapp, 50).catch(() => []);
          for (const a of antigos) {
            if (a.status !== 'concluido' || a.tipoEntrega !== 'entrega' || !a.enderecoPartes) continue;
            if ((await chaveEndereco(a.enderecoPartes)) === chaveEnd) { conhecido = true; break; }
          }
          if (conhecido) await fs.incrementar(`lojas/${lojaId}/enderecosPedidos/${chaveEnd}`, { [`w.h${await chaveWhats(whatsapp)}`]: 1 }).catch(() => {});
        }
        if (!conhecido) {
          await desfazerTudo();
          throw new ErroPedido('O saldo de cashback deste número só vale na entrega para um endereço onde ele já recebeu pedido. Desmarque "usar cashback" ou escolha retirar na loja.', 409);
        }
      }
      // 🛡️ O cashback desconta só os produtos (subtotal menos os outros descontos dos itens), nunca a entrega
      const baseProdutos = Math.max(0, subtotalCentavos - descontoFidelidadeCentavos
        - (cupomAplicado && cupomAplicado.tipo !== 'frete' ? descontoCupomCentavos : 0));
      const uso = Math.min(saldoCashback(fichaCliente), baseProdutos, totalCentavos);
      if (uso > 0) {
        const r = await fs.incrementar(caminhoCliente, { cashbackCentavos: -uso });
        if (r.cashbackCentavos < 0) {
          await fs.incrementar(caminhoCliente, { cashbackCentavos: uso });
          await desfazerTudo();
          throw new ErroPedido('O seu saldo de cashback mudou agora há pouco. Atualize a página e tente de novo.', 409);
        }
        desfazer.push(() => fs.incrementar(caminhoCliente, { cashbackCentavos: uso }));
        cashbackUsadoCentavos = uso;
        totalCentavos -= uso;
      }
    }

    // Vaga no horário agendado (lotação por horário, se a loja definiu)
    if (agenda) {
      const cam = caminhoAgenda(lojaId, agenda.dia);
      const r = await fs.incrementar(cam, { [agenda.chave]: 1 }, { dia: agenda.dia });
      desfazer.push(() => fs.incrementar(cam, { [agenda.chave]: -1 }));
      if (cfgAg.maxPorHorario && r[agenda.chave] > cfgAg.maxPorHorario) { await desfazerTudo(); throw new ErroPedido('Esse horário acabou de lotar. Escolha outro horário.', 409); }
    }

    // Desconto cobriu tudo: não tem Pix para gerar
    if (totalCentavos <= 0) { totalCentavos = 0; pixOnline = false; cartaoOnline = false; ipOnline = false; }
    // A InfinitePay só cobra a partir de R$ 1,00
    if (ipOnline && totalCentavos < 100) {
      await desfazerTudo();
      throw new ErroPedido('O pagamento online começa em R$ 1,00. Escolha outra forma de pagamento.', 409);
    }
    // Cartão: o cliente viu um total na tela; se a conta do servidor deu outro, não cobra (mostra o valor certo)
    if (cartaoOnline && dadosCartao.totalEsperado !== null && dadosCartao.totalEsperado !== totalCentavos) {
      await desfazerTudo();
      throw new ErroPedido(`O total do pedido ficou ${reais(totalCentavos)}. Confira a sacola e toque em enviar de novo: nada foi cobrado.`, 409, { totalCentavos });
    }
    if (formaPagamento === 'dinheiro' && trocoParaCentavos && trocoParaCentavos < totalCentavos) {
      await desfazerTudo();
      throw new ErroPedido(`O troco precisa ser para um valor maior que o total (${reais(totalCentavos)}).`);
    }
    // B1 (auditoria): troco máximo que o motoboy leva, se a loja definiu (0 = sem limite, como antes)
    const trocoMax = Math.max(0, Math.round(Number(loja.trocoMaximoCentavos) || 0));
    if (formaPagamento === 'dinheiro' && trocoMax && trocoParaCentavos && trocoParaCentavos - totalCentavos > trocoMax) {
      await desfazerTudo();
      throw new ErroPedido(`O motoboy leva no máximo ${reais(trocoMax)} de troco. Informe uma nota menor (até ${reais(totalCentavos + trocoMax)}) ou escolha Pix ou cartão.`, 409);
    }

    // Estoque vivo: reserva ANTES de gravar o pedido, conferindo e baixando numa gravação só.
    // Dois clientes disputando a última unidade: um leva, o outro recebe "esgotado" (antes os dois levavam).
    const itensEstoque = itens.map(i => ({ produtoId: i.produtoId, quantidade: i.quantidade, variacao: i.variacao || null }));
    const temControle = itens.some(i => { const p = produtos.find(x => x.id === i.produtoId); return p && (p.controlarEstoque || usaGrade(p)); });
    let reservou = false;
    if (temControle) {
      const r = await reservarEstoque(fs, lojaId, loja, itensEstoque);
      if (!r.ok) {
        await devolverPremio();
        const f = r.faltas[0];
        throw new ErroPedido(`"${f.nome}"${f.variacao ? ` (${f.variacao.split('|').filter(x => x !== '-').join(' / ')})` : ''} acabou de esgotar ou não tem a quantidade pedida. Atualize a sacola.`, 409);
      }
      reservou = true;
    }
    const devolverEstoque = async () => { if (reservou) { try { await desfazerReserva(fs, lojaId, loja, itensEstoque); } catch (err) { console.error('desfazer reserva', err && err.message); } } };
    aoFalhar = async () => { await desfazerTudo(); await devolverEstoque(); reservou = false; };

    const pedido = {
      // 🔒 chave do cliente para ver o endereço no acompanhamento (só o aparelho que pediu e o link da loja têm)
      chaveAcomp: crypto.randomUUID().replace(/-/g, ''),
      checkoutToken: token,
      numeroPedido: await proximoNumeroPedido(fs, lojaId, loja),
      clienteNome: nome,
      clienteWhatsapp: whatsapp,
      enderecoTexto: endereco,
      tipoEntrega,
      destinoCoords: tipoEntrega === 'entrega' ? destino : null,
      pinoManual: tipoEntrega === 'entrega' ? pinoManual : false,
      pinoConfirmado: tipoEntrega === 'entrega' ? pinoConfirmado : false,
      pinoCorrigido: tipoEntrega === 'entrega' ? pinoCorrigido : false,
      enderecoPartes,
      tipoLocal: tipoEntrega === 'entrega' ? tipoLocal : null,
      recebedorNome: recebedorNome || null,
      recebedorWhats: recebedorWhats.length >= 10 ? recebedorWhats : null,
      observacao: observacao || null,
      clienteVip,
      clientePedidosAntes: Number(fichaCliente && fichaCliente.totalPedidos) || 0,
      clienteRestrito: restrito,
      descontoFidelidadeCentavos,
      ...(cupomAplicado ? { cupom: cupomAplicado, descontoCupomCentavos } : {}),
      ...(cashbackUsadoCentavos ? { cashbackUsadoCentavos } : {}),
      ...(contaCliente ? { clienteUid: contaCliente.uid } : {}),
      ...(pedidoInterno ? { pedidoInterno: true } : {}),
      ...(agenda ? { agendadoPara: new Date(agenda.ms), agendadoDia: agenda.dia, agendadoHora: agenda.hora, agendaContada: true } : {}),
      adicionalChuva: Boolean(loja.repasse && loja.repasse.chuvaAtiva),
      itens,
      subtotalCentavos,
      freteCentavos,
      distanciaKm,
      totalCentavos,
      // Cartão online fica gravado como "credito" (o resto do sistema já sabe que crédito + aprovado = pago online)
      formaPagamento: formaPagamento === 'cartao_online' ? 'credito' : ipOnline ? 'pix' : formaPagamento,
      ...(formaPagamento === 'cartao_online' ? { pagamentoOnline: 'cartao' } : {}),
      // InfinitePay: nasce como "pix"; quando a InfinitePay confirmar, vira "pix" ou "credito" (o que o cliente usou)
      ...(ipOnline ? { pagamentoOnline: 'infinitepay' } : {}),
      // Pedido de R$ 0,00 (cupom/cashback pagou tudo) não tem troco: ninguém cobra nada na entrega
      trocoParaCentavos: formaPagamento === 'dinheiro' && totalCentavos > 0 ? trocoParaCentavos : 0,
      // Frete congelado na criação (estado 1 de 4): o ganho do motoboy não muda depois, nem com cupom ou frete grátis
      ...(tipoEntrega === 'entrega' ? {
        freteEstado: 'frete_calculado', repasseMotoboyStatus: 'aguardando_entrega',
        repasseMotoboyCentavos: calcularRepasse(loja.repasse, { freteCentavos, distanciaKm, enderecoPartes, adicionalChuva: Boolean(loja.repasse && loja.repasse.chuvaAtiva) }, loja)
      } : {}),
      status: pixOnline || cartaoOnline || ipOnline ? 'aguardando_pagamento' : agenda ? 'agendado' : 'novo',
      origem,
      canal: 'vitrine',
      // CPF/CNPJ na nota (só Pro e se a loja pede): no pedido vai mascarado; o número fica em fiscalPedidos
      ...(docFiscal.numero && lojaPedeCpfServ(loja) ? { fiscal: blocoFiscalServ(docFiscal) } : {}),
      turnoId: estado && estado.caixaAberto && estado.turnoId ? String(estado.turnoId) : null
    };

    // O ID do pedido é o próprio token: clicar duas vezes não cria dois pedidos
    const criado = await fs.criarSeNaoExiste(caminho, pedido, ['criadoEm']);
    if (!criado) { await devolverPremio(); await devolverEstoque(); }
    aoFalhar = null; // gravado: as reservas agora pertencem ao pedido (o cancelamento devolve)
    if (criado && pedido.fiscal) {
      try { await fs.gravarJuntos([{ caminho: `lojas/${lojaId}/fiscalPedidos/${token}`, dados: { documento: docFiscal.numero, tipo: docFiscal.tipo, por: 'cliente', em: new Date() } }]); }
      catch (err) { console.error('fiscal pedido', err && err.message); }
    }
    if (criado && pixOnline) {
      try {
        const pix = await criarCobrancaPix(env, fs, lojaId, token, pedido, loja, new URL(request.url).origin);
        await fs.atualizar(caminho, { pix });
      } catch (err) {
        console.error('pix', err && err.message);
        try { await fs.apagar([caminho]); } catch (_) {}
        await devolverPremio();
        await devolverEstoque();
        throw new ErroPedido('O Pix automático está indisponível agora. Escolha outra forma de pagamento ou tente de novo em instantes.', 502);
      }
    }
    if (criado && ipOnline) {
      try {
        const infinitePay = await criarLinkInfinitePay(env, fs, lojaId, token, pedido, loja, new URL(request.url).origin, slug);
        await fs.atualizar(caminho, { infinitePay });
        pedido.infinitePay = infinitePay;
      } catch (err) {
        console.error('infinitepay', err && err.message);
        try { await fs.apagar([caminho]); } catch (_) {}
        await devolverPremio();
        await devolverEstoque();
        throw new ErroPedido('O pagamento online está indisponível agora. Escolha outra forma de pagamento ou tente de novo em instantes.', 502);
      }
    }
    let cartaoAprovado = false;
    if (criado && cartaoOnline) {
      // Cobra na hora. Recusado: o pedido some e tudo o que foi reservado volta (o cliente pode tentar outro cartão).
      let r;
      try { r = await cobrarCartao(env, fs, lojaId, token, pedido, loja, new URL(request.url).origin, dadosCartao, ip); }
      catch (err) { console.error('cartao', err && err.message); r = { erro: true }; }
      if (r.aprovado) {
        cartaoAprovado = true;
      } else if (r.pendente) {
        // Raro (análise do Mercado Pago): fica esperando; o aviso do Mercado Pago libera ou cancela o pedido
      } else {
        try { await fs.apagar([caminho]); } catch (_) {}
        await devolverPremio();
        await devolverEstoque();
        throw new ErroPedido(r.mensagem || 'Não foi possível cobrar no cartão agora. Nada foi cobrado. Tente de novo ou escolha Pix.', r.erro ? 502 : 402);
      }
    }
    if (criado) { try { await fs.apagar([`lojas/${lojaId}/carrinhos/${whatsapp}`]); } catch (_) {} }
    // (a baixa do estoque agora acontece antes de gravar: ver reservarEstoque)
    // Ficha do cliente (CRM da loja): só dados do último pedido + contadores, sem histórico duplicado
    if (criado) {
      try {
        if (chaveEnd) await fs.incrementar(`lojas/${lojaId}/enderecosPedidos/${chaveEnd}`, { pedidos: 1 }, { ultimoEm: new Date() }).catch((err) => console.error('endereco', err && err.message));
        await fs.incrementar(caminhoCliente, { pedidosFeitos: 1 }, {
          nome, whatsapp, ultimoPedidoEm: new Date(), optInMarketing,
          ...(tipoEntrega === 'entrega' ? { ultimoEnderecoTexto: endereco } : {}),
          // Usou o cashback com esta conta: o WhatsApp fica ligado a ela
          ...(contaCliente && cashbackUsadoCentavos && !(fichaCliente && fichaCliente.contaUid) ? { contaUid: contaCliente.uid } : {})
        });
        if (contaCliente) {
          await fs.incrementar(`lojas/${lojaId}/contasClientes/${contaCliente.uid}`, { pedidos: 1 },
            { nome: nome.slice(0, 80), email: contaCliente.email, whatsapp, ultimoPedidoEm: new Date() });
          // 🪪 Carteirinha: lista das lojas onde esta conta já pediu (só onde procurar; cada loja é conferida ao ler)
          await fs.gravarJuntos([{ caminho: `lojasDoCliente/${contaCliente.uid}`, dados: { atualizadoEm: new Date() }, uniao: { lojas: [lojaId] } }])
            .catch(err => console.error('lojasDoCliente', err && err.message));
        }
      } catch (err) { console.error('crm', err && err.message); }
    }
    const final = criado && !cartaoOnline ? pedido : await fs.ler(caminho);
    const esperando = final?.status === 'aguardando_pagamento';
    if (criado && final) await avisarDonoPedido(env, fs, lojaId, token, final, loja);
    return jsonResponse({ id: token, chave: final?.chaveAcomp || null, numeroPedido: final?.numeroPedido, totalCentavos: final?.totalCentavos, duplicado: !criado,
      aguardandoPix: esperando && final?.formaPagamento === 'pix' && final?.pagamentoOnline !== 'infinitepay', aguardandoCartao: esperando && final?.pagamentoOnline === 'cartao',
      ...respostaInfinitePay(final),
      pagoCartao: criado ? cartaoAprovado : final?.pagamentoOnline === 'cartao' && final?.pagamentoStatus === 'aprovado', agendado: Boolean(final?.agendadoPara) }, criado ? 201 : 200);
  } catch (err) {
    // Erro inesperado no meio: devolve o que já tinha sido reservado (prêmio, cupom, cashback, vaga, estoque)
    if (aoFalhar) { try { await aoFalhar(); } catch (_) {} }
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('criarPedidoSeguro', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível registrar o pedido agora. Tente novamente.' }, 500);
  }
}

// =====================================================================
// MARKETING: cupom com código, cashback, pedido agendado e pixel/Analytics
// lojas/{id}/segredos/marketing = { cupons: { CODIGO: {...} }, cashback: {...}, agendamento: {...}, rastreio: {...} }
// lojas/{id}/segredos/cuponsUso = { c_CODIGO: usos }  · lojas/{id}/segredos/agenda_AAAAMMDD = { hHHMM: pedidos }
// Só o Worker lê e grava (conta de serviço). O navegador manda só o CÓDIGO do cupom e o pedido de usar
// o cashback: o valor do desconto é sempre calculado aqui, com os limites reservados de forma atômica.
// =====================================================================
const RE_CUPOM = /^[A-Z0-9]{3,20}$/;
const RE_META_PIXEL = /^\d{10,20}$/;
const RE_GA4 = /^G-[A-Z0-9]{4,12}$/;
const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
const TIPOS_CUPOM = ['percentual', 'valor', 'frete'];
const inteiroEntre = (v, min, max, padrao) => { const n = Math.round(Number(v)); return Number.isFinite(n) && v !== '' && v !== null && v !== undefined ? Math.min(max, Math.max(min, n)) : padrao; };
const msDe = (v) => (v ? (typeof v === 'string' ? Date.parse(v) : v instanceof Date ? v.getTime() : Number(v)) || 0 : 0);
const dataBr = (dia) => (RE_DIA.test(dia || '') ? `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}` : '');

function cfgAgenda(m) {
  const a = (m && m.agendamento) || {};
  return {
    ativo: a.ativo === true,
    diasMax: inteiroEntre(a.diasMax, 0, 14, 3),
    intervaloMin: [15, 30, 60].includes(Number(a.intervaloMin)) ? Number(a.intervaloMin) : 30,
    antecedenciaMin: inteiroEntre(a.antecedenciaMin, 15, 1440, 60),
    maxPorHorario: inteiroEntre(a.maxPorHorario, 0, 200, 0),
    avisarMinAntes: inteiroEntre(a.avisarMinAntes, 10, 180, 40)
  };
}
function cfgCashback(m) {
  const c = (m && m.cashback) || {};
  const percentual = inteiroEntre(c.percentual, 0, 30, 0);
  // conferirEndereco (auditoria M2, ligado por padrão): na entrega, o saldo só vale num endereço onde esse WhatsApp
  // já recebeu um pedido concluído. Impede que outra pessoa gaste o saldo só sabendo o número.
  // acumularCupom (20/12/2026, desligado por padrão): o dono deixa o cliente usar cupom + cashback no mesmo pedido
  // ⏳ Validade (20/12/2026): 'dias' = vale X dias desde o último cashback ganho (o normal, como antes);
  // 'nunca' = não expira (vale até gastar); 'data' = vale até uma data fixa (campanha), às 23:59 no fuso da loja.
  const validadeData = RE_DIA.test(c.validadeData || '') ? c.validadeData : '';
  const validadeModo = c.validadeModo === 'nunca' ? 'nunca' : c.validadeModo === 'data' && validadeData ? 'data' : 'dias';
  // existe: a loja já teve cashback configurado. Desligado, ela para de DAR cashback, mas o saldo de quem tem continua valendo até acabar.
  return { ativo: c.ativo === true && percentual > 0, percentual, validadeDias: inteiroEntre(c.validadeDias, 7, 365, 60), validadeModo, validadeData,
    conferirEndereco: c.conferirEndereco !== false, codigoWhats: c.codigoWhats === true, acumularCupom: c.acumularCupom === true, existe: Boolean(m && m.cashback) };
}
// ⏳ Até quando vale o saldo depois de um cashback novo. Nunca encurta o prazo do saldo que o cliente já tem
// (se o dono trocar a regra para uma mais curta, quem já tinha saldo fica com o prazo maior). null = não expira.
function validadeDoCashback(cb, loja, ficha, agora = Date.now()) {
  let nova;
  if (cb.validadeModo === 'nunca') nova = null;
  else if (cb.validadeModo === 'data') {
    const fim = instanteNoFuso((loja && loja.fusoHorario) || 'America/Sao_Paulo', cb.validadeData, 23 * 60 + 59);
    // Data da campanha já passou: o cashback novo vale os dias de sempre (não nasce vencido)
    nova = fim > agora ? new Date(fim) : new Date(agora + cb.validadeDias * 86400000);
  } else nova = new Date(agora + cb.validadeDias * 86400000);
  if (nova && saldoCashback(ficha, agora) > 0) {
    const atual = msDe(ficha.cashbackValidoAte);
    // Saldo antigo sem vencimento (a loja era "não expira" e mudou): a partir deste cashback vale a regra nova, com o prazo inteiro
    if (atual && atual > nova.getTime()) return new Date(atual);
  }
  return nova;
}
function cfgRastreio(m) {
  const r = (m && m.rastreio) || {};
  return { metaPixelId: RE_META_PIXEL.test(r.metaPixelId || '') ? r.metaPixelId : '', ga4Id: RE_GA4.test(r.ga4Id || '') ? r.ga4Id : '' };
}
// Cupom guardado pelo dono, limpo campo a campo (nada de texto livre vai para o cliente além do código)
function limparCupom(c) {
  const codigo = String((c && c.codigo) || '').toUpperCase().replace(/\s+/g, '');
  if (!RE_CUPOM.test(codigo)) throw new ErroPedido('Código do cupom: de 3 a 20 letras ou números, sem espaço nem acento.');
  const tipo = TIPOS_CUPOM.includes(c.tipo) ? c.tipo : null;
  if (!tipo) throw new ErroPedido('Escolha o tipo do cupom.');
  let valor = 0;
  if (tipo === 'percentual') { valor = Math.round(Number(c.valor)); if (!(valor >= 1 && valor <= 100)) throw new ErroPedido('A porcentagem do cupom vai de 1% a 100%.'); }
  if (tipo === 'valor') { valor = Math.round(Number(c.valor)); if (!(valor >= 100 && valor <= 1000000)) throw new ErroPedido('O valor do cupom vai de R$ 1,00 a R$ 10.000,00.'); }
  const validoDe = RE_DIA.test(c.validoDe || '') ? c.validoDe : '';
  const validoAte = RE_DIA.test(c.validoAte || '') ? c.validoAte : '';
  if (validoDe && validoAte && validoAte < validoDe) throw new ErroPedido('A data final do cupom é antes da data de início.');
  return {
    codigo, tipo, valor,
    minimoCentavos: inteiroEntre(c.minimoCentavos, 0, 10000000, 0),
    maxDescontoCentavos: tipo === 'percentual' ? inteiroEntre(c.maxDescontoCentavos, 0, 10000000, 0) : 0,
    validoDe, validoAte,
    limiteUsos: inteiroEntre(c.limiteUsos, 0, 1000000, 0),
    porCliente: inteiroEntre(c.porCliente, 0, 100, 1),
    primeiraCompra: c.primeiraCompra === true,
    mostrarNaLoja: c.mostrarNaLoja === true,
    ativo: c.ativo !== false,
    criadoEm: c.criadoEm || new Date().toISOString()
  };
}
function conferirCupom(c, hoje, subtotalCentavos) {
  if (!c || c.ativo === false) return 'Cupom não encontrado ou encerrado. Confira o código.';
  if (c.validoDe && hoje < c.validoDe) return `Este cupom vale a partir de ${dataBr(c.validoDe)}.`;
  if (c.validoAte && hoje > c.validoAte) return 'Este cupom já venceu.';
  if (Number(c.minimoCentavos) > 0 && subtotalCentavos < Number(c.minimoCentavos)) return `Este cupom vale para pedidos a partir de ${reais(Number(c.minimoCentavos))} (sem contar a entrega).`;
  return null;
}
function descontoDoCupom(c, { subtotalCentavos, descontoFidelidadeCentavos = 0, freteCentavos = 0, tipoEntrega }) {
  if (c.tipo === 'frete') {
    if (tipoEntrega !== 'entrega') return { erro: 'Este cupom é de entrega grátis: vale só para pedidos com entrega.' };
    if (!(freteCentavos > 0)) return { erro: 'Este cupom é de entrega grátis, mas a sua entrega já está sem taxa.' };
    return { desconto: freteCentavos };
  }
  const base = Math.max(0, subtotalCentavos - descontoFidelidadeCentavos);
  let d = c.tipo === 'percentual' ? Math.floor(base * Number(c.valor) / 100) : Math.min(Number(c.valor) || 0, base);
  if (c.tipo === 'percentual' && Number(c.maxDescontoCentavos) > 0) d = Math.min(d, Number(c.maxDescontoCentavos));
  return { desconto: Math.max(0, d) };
}
const textoCupom = (c) => (c.tipo === 'frete' ? 'Entrega grátis' : c.tipo === 'percentual' ? `${c.valor}% de desconto${Number(c.maxDescontoCentavos) > 0 ? ` (até ${reais(Number(c.maxDescontoCentavos))})` : ''}` : `${reais(Number(c.valor))} de desconto`);
// Saldo de cashback que ainda vale (vencido = zero)
function saldoCashback(f, agora = Date.now()) {
  const s = Math.max(0, Math.round(Number(f && f.cashbackCentavos) || 0));
  if (!s) return 0;
  const ate = msDe(f.cashbackValidoAte);
  return ate && ate <= agora ? 0 : s;
}

// ---- Pedido agendado: horários da loja no fuso dela ----
function instanteNoFuso(fuso, dia, minutos) {
  const [y, m, d] = dia.split('-').map(Number);
  const alvo = Date.UTC(y, m - 1, d, Math.floor(minutos / 60), minutos % 60);
  let t = alvo;
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  for (let i = 0; i < 3; i++) {
    const p = fmt.formatToParts(new Date(t));
    const v = (k) => Number(p.find(x => x.type === k).value);
    const visto = Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute'));
    if (visto === alvo) break;
    t += alvo - visto;
  }
  return t;
}
// Mesma regra de situacaoLoja (faixas do dia e madrugada da faixa de ontem), sem a pausa (que é só do momento)
function abertoNoMinuto(loja, diaSemana, min) {
  const h = loja && loja.horarios;
  if (!h) return true;
  for (const faixa of h[DIAS[diaSemana]] || []) {
    const a = paraMin(faixa.abre), f = paraMin(faixa.fecha);
    if (a === null || f === null) continue;
    if (f > a ? (min >= a && min < f) : min >= a) return true;
  }
  for (const faixa of h[DIAS[(diaSemana + 6) % 7]] || []) {
    const a = paraMin(faixa.abre), f = paraMin(faixa.fecha);
    if (a === null || f === null) continue;
    if (f <= a && min < f) return true;
  }
  return false;
}
const diaSemanaDe = (dia) => { const [y, m, d] = dia.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
function diasDaAgenda(loja, cfg, agora = Date.now()) {
  const dias = [];
  for (let d = 0; d <= cfg.diasMax; d++) {
    const dia = diaDaLoja(loja, new Date(agora + d * 86400000));
    if (!dias.includes(dia)) dias.push(dia);
  }
  return dias;
}
// Horários livres de um dia (sem olhar a lotação)
function horariosDoDia(loja, cfg, dia, agora = Date.now()) {
  const fuso = (loja && loja.fusoHorario) || 'America/Sao_Paulo';
  const ds = diaSemanaDe(dia);
  const zero = instanteNoFuso(fuso, dia, 0);
  const lista = [];
  for (let min = 0; min < 1440; min += cfg.intervaloMin) {
    const ms = zero + min * 60000;
    if (ms < agora + cfg.antecedenciaMin * 60000) continue;
    if (!abertoNoMinuto(loja, ds, min)) continue;
    lista.push({ hora: paraHora(min), min, ms });
  }
  return lista;
}
// Confere o horário escolhido pelo cliente ("AAAA-MM-DDTHH:MM", no fuso da loja). Erro amigável se não vale.
function validarHorarioAgendado(loja, cfg, texto, agora = Date.now()) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(String(texto || ''));
  if (!m) throw new ErroPedido('Escolha o dia e o horário do agendamento.');
  const dia = m[1], min = Number(m[2]) * 60 + Number(m[3]);
  if (Number(m[2]) > 23 || Number(m[3]) > 59 || min % cfg.intervaloMin !== 0) throw new ErroPedido('Escolha um dos horários da lista.');
  if (!diasDaAgenda(loja, cfg, agora).includes(dia)) throw new ErroPedido(cfg.diasMax ? `Dá para agendar até ${cfg.diasMax} dia(s) à frente. Escolha outro dia.` : 'Hoje a loja só agenda para o mesmo dia.');
  const fuso = (loja && loja.fusoHorario) || 'America/Sao_Paulo';
  const ms = instanteNoFuso(fuso, dia, 0) + min * 60000;
  if (ms < agora + cfg.antecedenciaMin * 60000) throw new ErroPedido(`Agende com pelo menos ${cfg.antecedenciaMin >= 120 && cfg.antecedenciaMin % 60 === 0 ? `${cfg.antecedenciaMin / 60} horas` : `${cfg.antecedenciaMin} minutos`} de antecedência.`, 409);
  if (!abertoNoMinuto(loja, diaSemanaDe(dia), min)) throw new ErroPedido('A loja está fechada nesse horário. Escolha outro horário.', 409);
  return { ms, dia, hora: paraHora(min), chave: `h${paraHora(min).replace(':', '')}` };
}
const caminhoAgenda = (lojaId, dia) => `lojas/${lojaId}/segredos/agenda_${dia.replace(/-/g, '')}`;
const rotuloDia = (loja, dia, agora = Date.now()) => {
  if (dia === diaDaLoja(loja, new Date(agora))) return 'Hoje';
  if (dia === diaDaLoja(loja, new Date(agora + 86400000))) return 'Amanhã';
  return `${['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][diaSemanaDe(dia)]} ${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
};

// ---- Público: configurações que a vitrine precisa (sem a lista de cupons) ----
const cacheExtra = new Map();
async function lojaExtraPublica(request, env, url) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) return jsonResponse({});
    const slug = String(url.searchParams.get('slug') || '').toLowerCase();
    if (!/^[a-z0-9-]{2,40}$/.test(slug)) throw new ErroPedido('Loja inválida.');
    const c = cacheExtra.get(slug);
    if (c && Date.now() - c.em < 60000) return jsonResponse(c.dados);
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, slug);
    const m = (await fs.ler(`lojas/${lojaId}/segredos/marketing`)) || {};
    const dados = extraDaLoja(await fs.ler(`lojas/${lojaId}`), m);
    cacheExtra.set(slug, { em: Date.now(), dados });
    if (cacheExtra.size > 3000) cacheExtra.clear();
    return jsonResponse(dados);
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('lojaExtra', err && err.stack || err);
    return jsonResponse({}, 200);
  }
}

// 🏷️ Cupons que o dono marcou "Mostrar na loja" (21/12/2026): o cliente vê e toca em Usar. Só os que valem hoje;
// o limite de usos e o "1 por cliente" o servidor confere de novo ao aplicar e ao criar o pedido.
const MAX_CUPONS_LOJA = 8;
function cuponsDaLoja(m, hoje) {
  return Object.values((m && m.cupons) || {})
    .filter(c => c && c.mostrarNaLoja === true && c.ativo !== false && RE_CUPOM.test(String(c.codigo || ''))
      && !(c.validoAte && hoje > c.validoAte) && !(c.validoDe && hoje < c.validoDe))
    .sort((a, b) => String(a.criadoEm || '').localeCompare(String(b.criadoEm || '')))
    .slice(0, MAX_CUPONS_LOJA)
    .map(c => ({ codigo: c.codigo, tipo: c.tipo, texto: textoCupom(c), minimoCentavos: Number(c.minimoCentavos) || 0,
      validoAte: c.validoAte || null, ...(c.primeiraCompra ? { primeiraCompra: true } : {}) }));
}

// Cupom, cashback, agendamento e rastreio que a vitrine pode mostrar (só o resumo, nunca os segredos)
function extraDaLoja(loja, m) {
  const ag = cfgAgenda(m);
  const cb = cfgCashback(m);
  const hoje = diaDaLoja(loja);
  return {
    temCupons: Object.values(m.cupons || {}).some(x => x && x.ativo !== false && !(x.validoAte && hoje > x.validoAte)),
    cuponsLoja: cuponsDaLoja(m, hoje),
    cashback: cb.ativo ? { ativo: true, percentual: cb.percentual, validadeDias: cb.validadeDias, validadeModo: cb.validadeModo, validadeData: cb.validadeData, acumularCupom: cb.acumularCupom }
      : { ativo: false, ...(cb.existe ? { soSaldo: true } : {}) },
    agendamento: ag.ativo ? { ativo: true, diasMax: ag.diasMax, intervaloMin: ag.intervaloMin, antecedenciaMin: ag.antecedenciaMin } : { ativo: false },
    rastreio: cfgRastreio(m)
  };
}

// ⚡ Vitrine rápida: a loja, o cardápio, o aberto/fechado e o resumo do marketing num pacote só, lido aqui no servidor
// (perto do cliente) em vez de o celular abrir a conexão com o Firebase e buscar um documento atrás do outro.
// São os mesmos documentos que qualquer pessoa já pode ler (regras: lojas get, publico read). Guarda 15 s:
// o preço e o aberto/fechado são conferidos de novo pelo servidor quando o pedido chega.
const cachePacote = new Map();
const PACOTE_MS = 15000;
function deValorTipado(x) {
  if ('timestampValue' in x) return { __ts: x.timestampValue };
  if ('geoPointValue' in x) return { __geo: [Number(x.geoPointValue.latitude) || 0, Number(x.geoPointValue.longitude) || 0] };
  if ('arrayValue' in x) return (x.arrayValue.values || []).map(deValorTipado);
  if ('mapValue' in x) return deCamposTipados(x.mapValue.fields || {});
  if ('stringValue' in x || 'integerValue' in x || 'doubleValue' in x || 'booleanValue' in x || 'nullValue' in x) return deValor(x);
  throw new Error('tipo de campo que a vitrine rápida não conhece'); // o celular busca do jeito antigo
}
function deCamposTipados(campos) {
  const out = {};
  for (const [k, v] of Object.entries(campos)) out[k] = deValorTipado(v);
  return out;
}
async function pacoteVitrine(env, slug, ctx) {
  const pub = await dadosPublicosLoja(env, slug, ctx);
  if (!pub || !pub.lojaId) return null;
  const agora = Date.now();
  const mem = cachePacote.get(slug);
  if (mem && agora - mem.em < PACOTE_MS) return mem.dados;
  const chave = new Request(`https://cache-interno.delivery-pro/vitrine/${slug}`);
  try {
    const salvo = await caches.default.match(chave);
    if (salvo) {
      const dados = await salvo.json();
      if (dados && agora - dados.em < PACOTE_MS) { cachePacote.set(slug, { em: dados.em, dados }); return dados; }
    }
  } catch (_) {}
  const fs = await firestore(env);
  const id = pub.lojaId;
  const [l, c, e, m] = await Promise.all([
    fs.lerCru(`lojas/${id}`),
    fs.lerCru(`lojas/${id}/publico/cardapio_completo`),
    fs.lerCru(`lojas/${id}/publico/estado`).catch(() => null),
    fs.ler(`lojas/${id}/segredos/marketing`).catch(() => null)
  ]);
  if (!l) return null;
  const dados = {
    v: 1, em: agora, slug, lojaId: id,
    loja: deCamposTipados(l),
    cardapio: c ? deCamposTipados(c) : null,
    estado: e ? deCamposTipados(e) : null,
    extra: extraDaLoja(deCampos(l), m || {})
  };
  cachePacote.set(slug, { em: agora, dados });
  if (cachePacote.size > 500) cachePacote.clear();
  try {
    const gravar = caches.default.put(chave, new Response(JSON.stringify(dados), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=15' } }));
    if (ctx && ctx.waitUntil) ctx.waitUntil(gravar); else await gravar;
  } catch (_) {}
  return dados;
}
async function vitrineRapida(env, url, ctx) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) return jsonResponse({}, 404);
    const slug = String(url.searchParams.get('slug') || '').toLowerCase();
    if (!/^[a-z0-9-]{2,40}$/.test(slug)) return jsonResponse({}, 404);
    const dados = await pacoteVitrine(env, slug, ctx);
    return dados ? jsonResponse(dados) : jsonResponse({}, 404);
  } catch (err) {
    console.error('vitrineRapida', err && err.message);
    return jsonResponse({}, 404); // o celular busca do jeito antigo
  }
}
// O celular começa a buscar o pacote já no começo da página, junto com o código do app (não depois dele)
function comPacoteAdiantado(html, slug) {
  if (!/^[a-z0-9-]{2,40}$/.test(slug)) return html;
  const s = JSON.stringify(slug);
  return html.replace('<head>', () => `<head>\n  <script>try{window.__dpVitrine={slug:${s},p:fetch('/api/vitrine?slug='+${s}).then(function(r){return r.ok?r.json():null}).catch(function(){return null})}}catch(e){}</script>`);
}

// ---- Público: horários livres para agendar ----
async function agendaPublica(request, env, url) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`agenda:${ip}`, 40)) throw new ErroPedido('Muitas consultas. Aguarde alguns minutos.', 429);
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, url.searchParams.get('slug'));
    const [loja, m] = await Promise.all([fs.ler(`lojas/${lojaId}`), fs.ler(`lojas/${lojaId}/segredos/marketing`)]);
    const cfg = cfgAgenda(m);
    if (!loja || !cfg.ativo) return jsonResponse({ ativo: false, dias: [] });
    const agora = Date.now();
    const dias = diasDaAgenda(loja, cfg, agora);
    const lotacao = cfg.maxPorHorario ? await Promise.all(dias.map(d => fs.ler(caminhoAgenda(lojaId, d)).catch(() => null))) : [];
    const lista = dias.map((dia, i) => ({
      dia, rotulo: rotuloDia(loja, dia, agora),
      horarios: horariosDoDia(loja, cfg, dia, agora)
        .filter(h => !cfg.maxPorHorario || (Number(lotacao[i] && lotacao[i][`h${h.hora.replace(':', '')}`]) || 0) < cfg.maxPorHorario)
        .map(h => h.hora)
    })).filter(d => d.horarios.length);
    return jsonResponse({ ativo: true, intervaloMin: cfg.intervaloMin, dias: lista });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('agendaPublica', err && err.stack || err);
    return jsonResponse({ erro: 'Indisponível.' }, 500);
  }
}

// ---- Público: confere um cupom antes de enviar (só prévia; o pedido confere de novo e reserva) ----
async function validarCupomPublico(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    // Poucas tentativas por IP: ninguém fica chutando códigos
    if (!dentroDoLimite(`cupom:${ip}`, 12)) throw new ErroPedido('Muitas tentativas de cupom. Aguarde alguns minutos.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const codigo = String(corpo.codigo || '').toUpperCase().replace(/\s+/g, '').slice(0, 30);
    if (!RE_CUPOM.test(codigo)) throw new ErroPedido('Cupom não encontrado ou encerrado. Confira o código.', 404);
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, corpo.slug);
    const [loja, m] = await Promise.all([fs.ler(`lojas/${lojaId}`), fs.ler(`lojas/${lojaId}/segredos/marketing`)]);
    const c = ((m && m.cupons) || {})[codigo];
    const subtotalCentavos = inteiroEntre(corpo.subtotalCentavos, 0, 100000000, 0);
    const erro = conferirCupom(c, diaDaLoja(loja), subtotalCentavos);
    if (erro) throw new ErroPedido(erro, c ? 409 : 404);
    if (c.primeiraCompra) {
      const contaC = await contaDoCliente(request, env);
      if (contaC && await ehEquipeDaLoja(fs, lojaId, loja, contaC.uid)) throw new ErroPedido(MSG_INTERNO_CUPOM, 409);
    }
    const campo = `c_${codigo}`;
    if (Number(c.limiteUsos) > 0) {
      const uso = await fs.ler(`lojas/${lojaId}/segredos/cuponsUso`);
      if ((Number(uso && uso[campo]) || 0) >= Number(c.limiteUsos)) throw new ErroPedido('Este cupom já atingiu o limite de usos.', 409);
    }
    const whatsapp = String(corpo.whatsapp || '').replace(/\D/g, '');
    if (whatsapp.length >= 10 && whatsapp.length <= 13) {
      const f = await fs.ler(`lojas/${lojaId}/clientes/${whatsapp}`);
      const porCli = c.porCliente == null ? 1 : Number(c.porCliente) || 0;
      if (porCli && (Number(f && f.cuponsUsados && f.cuponsUsados[campo]) || 0) >= porCli) throw new ErroPedido(porCli === 1 ? 'Você já usou este cupom.' : `Você já usou este cupom ${porCli} vezes (o limite).`, 409);
      if (c.primeiraCompra && f && (Number(f.totalPedidos) > 0 || Number(f.pedidosFeitos) > 0)) throw new ErroPedido('Este cupom é só para a primeira compra na loja.', 409);
    } else if (c.primeiraCompra) {
      // sem WhatsApp ainda: avisa a regra; o envio do pedido confere
    }
    const d = descontoDoCupom(c, {
      subtotalCentavos,
      descontoFidelidadeCentavos: inteiroEntre(corpo.descontoFidelidadeCentavos, 0, subtotalCentavos, 0),
      freteCentavos: inteiroEntre(corpo.freteCentavos, 0, 10000000, 0),
      tipoEntrega: corpo.tipoEntrega === 'retirada' ? 'retirada' : 'entrega'
    });
    return jsonResponse({ ok: true, codigo, tipo: c.tipo, texto: textoCupom(c), primeiraCompra: c.primeiraCompra === true, descontoCentavos: d.desconto || 0, regra: { tipo: c.tipo, valor: Number(c.valor) || 0, maxDescontoCentavos: Number(c.maxDescontoCentavos) || 0, minimoCentavos: Number(c.minimoCentavos) || 0 }, ...(d.erro ? { aviso: d.erro } : {}) });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('validarCupom', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível conferir o cupom agora.' }, 500);
  }
}

// ---- Público: saldo de cashback (só números, nada de dados do cliente) ----
// ===================== Confirmação do WhatsApp por código (auditoria M2/M3) =====================
// DESLIGADA até existirem as duas coisas: um provedor configurado no Worker (variáveis abaixo) E a loja ligar
// "Pedir código do WhatsApp" no cashback. Nenhum serviço foi contratado; o código está pronto para 2 opções:
//  - CODIGO_PROVEDOR=whatsapp: API oficial do WhatsApp (Meta Cloud API). Precisa de WHATSAPP_TOKEN, WHATSAPP_PHONE_ID e
//    WHATSAPP_TEMPLATE_CODIGO (modelo de "autenticação" aprovado na Meta, com 1 parâmetro = o código; idioma pt_BR).
//  - CODIGO_PROVEDOR=twilio: Twilio Verify (SMS ou WhatsApp). Precisa de TWILIO_SID, TWILIO_TOKEN, TWILIO_VERIFY_SID
//    e, opcional, TWILIO_CANAL=sms|whatsapp (padrão sms).
// Sempre também CODIGO_SEGREDO (texto aleatório longo) para assinar a confirmação guardada no aparelho do cliente.
const CODIGO_VALIDO_MIN = 10;          // o código vale 10 minutos
const CONFIRMACAO_VALIDA_DIAS = 30;    // depois de confirmado, o aparelho não pede de novo por 30 dias
function provedorCodigo(env) {
  if (!env || !env.CODIGO_SEGREDO || String(env.CODIGO_SEGREDO).length < 24) return null;
  const p = String(env.CODIGO_PROVEDOR || '').toLowerCase();
  if (p === 'whatsapp' && env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID && env.WHATSAPP_TEMPLATE_CODIGO) return 'whatsapp';
  if (p === 'twilio' && env.TWILIO_SID && env.TWILIO_TOKEN && env.TWILIO_VERIFY_SID) return 'twilio';
  return null;
}
function codigoLigado(env, mkt) { return Boolean(provedorCodigo(env) && cfgCashback(mkt).codigoWhats); }
const numeroE164 = (w) => `+${w.length <= 11 ? '55' + w : w}`;
async function hmacHex(segredo, texto) {
  const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(texto)))].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function tokenCodigo(env, lojaId, whatsapp, expMs) { return `${expMs}.${(await hmacHex(env.CODIGO_SEGREDO, `${lojaId}|${whatsapp}|${expMs}`)).slice(0, 40)}`; }
async function tokenCodigoOk(env, lojaId, whatsapp, token) {
  const m = String(token || '').match(/^(\d{13})\.([0-9a-f]{40})$/);
  if (!m || Number(m[1]) < Date.now() || Number(m[1]) > Date.now() + (CONFIRMACAO_VALIDA_DIAS + 1) * 86400000) return false;
  return igualSeguro(await tokenCodigo(env, lojaId, whatsapp, Number(m[1])), token);
}
async function enviarCodigoProvedor(env, whatsapp, codigo) {
  const prov = provedorCodigo(env);
  if (prov === 'whatsapp') {
    const r = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(env.WHATSAPP_PHONE_ID)}/messages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.WHATSAPP_TOKEN}` },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: numeroE164(whatsapp).slice(1), type: 'template', template: { name: env.WHATSAPP_TEMPLATE_CODIGO, language: { code: 'pt_BR' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: codigo }] }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: codigo }] }] } })
    });
    if (!r.ok) throw new Error(`whatsapp ${r.status}`);
    return;
  }
  if (prov === 'twilio') {
    const corpo = new URLSearchParams({ To: numeroE164(whatsapp), Channel: env.TWILIO_CANAL === 'whatsapp' ? 'whatsapp' : 'sms', Locale: 'pt-BR' });
    const r = await fetch(`https://verify.twilio.com/v2/Services/${encodeURIComponent(env.TWILIO_VERIFY_SID)}/Verifications`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${btoa(`${env.TWILIO_SID}:${env.TWILIO_TOKEN}`)}` }, body: corpo
    });
    if (!r.ok) throw new Error(`twilio ${r.status}`);
    return;
  }
  throw new Error('sem provedor');
}
async function conferirCodigoTwilio(env, whatsapp, codigo) {
  const r = await fetch(`https://verify.twilio.com/v2/Services/${encodeURIComponent(env.TWILIO_VERIFY_SID)}/VerificationCheck`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${btoa(`${env.TWILIO_SID}:${env.TWILIO_TOKEN}`)}` },
    body: new URLSearchParams({ To: numeroE164(whatsapp), Code: codigo })
  });
  if (!r.ok) return false;
  const d = await r.json().catch(() => ({}));
  return d.status === 'approved';
}
// POST /api/codigo { acao: 'enviar' | 'conferir', slug, whats, codigo }
async function codigoWhatsApi(request, env) {
  try {
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const whatsapp = String(corpo.whats || '').replace(/\D/g, '');
    if (whatsapp.length < 10 || whatsapp.length > 13) throw new ErroPedido('WhatsApp inválido.');
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, corpo.slug);
    const mkt = await fs.ler(`lojas/${lojaId}/segredos/marketing`);
    if (!codigoLigado(env, mkt)) throw new ErroPedido('Esta loja não usa código de confirmação.', 404);
    const caminho = `lojas/${lojaId}/verificacoes/${await chaveWhats(whatsapp)}`;
    const v = (await fs.ler(caminho)) || {};
    const agora = Date.now();
    if (corpo.acao === 'enviar') {
      if (!dentroDoLimite(`cod:${ip}`, 6)) throw new ErroPedido('Muitos pedidos de código. Aguarde alguns minutos.', 429);
      // No máximo 3 envios por número a cada hora (cada envio custa para a loja)
      const janela = Number(v.janelaMs) > agora - 3600000 ? Number(v.janelaMs) : agora;
      const envios = janela === Number(v.janelaMs) ? (Number(v.envios) || 0) : 0;
      if (envios >= 3) throw new ErroPedido('Já enviamos 3 códigos para este número na última hora. Tente mais tarde.', 429);
      const codigo = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
      const sal = crypto.randomUUID();
      await enviarCodigoProvedor(env, whatsapp, codigo);
      const dados = { janelaMs: janela, envios: envios + 1, tentativas: 0, expiraMs: agora + CODIGO_VALIDO_MIN * 60000, expiraEm: new Date(agora + 86400000) };
      if (provedorCodigo(env) === 'whatsapp') Object.assign(dados, { sal, hash: await hmacHex(env.CODIGO_SEGREDO, `${sal}|${codigo}`) });
      await fs.gravarJuntos([{ caminho, dados }]);
      return jsonResponse({ ok: true, minutos: CODIGO_VALIDO_MIN });
    }
    if (corpo.acao === 'conferir') {
      const codigo = String(corpo.codigo || '').replace(/\D/g, '');
      if (!/^\d{4,8}$/.test(codigo)) throw new ErroPedido('Digite o código que chegou no seu celular.');
      if (!(Number(v.expiraMs) > agora)) throw new ErroPedido('O código venceu. Peça um novo.', 410);
      if ((Number(v.tentativas) || 0) >= 5) throw new ErroPedido('Muitas tentativas erradas. Peça um novo código.', 429);
      const ok = provedorCodigo(env) === 'twilio'
        ? await conferirCodigoTwilio(env, whatsapp, codigo)
        : Boolean(v.hash && v.sal && igualSeguro(await hmacHex(env.CODIGO_SEGREDO, `${v.sal}|${codigo}`), v.hash));
      if (!ok) { await fs.incrementar(caminho, { tentativas: 1 }); throw new ErroPedido('Código errado.', 403); }
      await fs.gravarJuntos([{ caminho, dados: { ...v, tentativas: 0, expiraMs: 0, hash: null, sal: null, confirmadoEm: new Date() } }]);
      const exp = agora + CONFIRMACAO_VALIDA_DIAS * 86400000;
      return jsonResponse({ ok: true, token: await tokenCodigo(env, lojaId, whatsapp, exp), validoAteMs: exp });
    }
    throw new ErroPedido('Ação inválida.');
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('codigoWhatsApi', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível enviar o código agora.' }, 502);
  }
}

// 👤 CONTA DO CLIENTE (v237): o cliente entra com a conta Google no site da loja. O cashback fica preso à conta:
// sem conta não ganha nem usa (decisão do dono, 19/12/2026). O WhatsApp da ficha (clientes/{whats}) fica ligado
// a UMA conta (contaUid), na primeira vez que essa conta usa ou ganha o cashback dele.
// lojas/{l}/contasClientes/{uid} = { nome, email, whatsapp, criadoEm, ultimoPedidoEm, pedidos } — só o servidor lê e grava.
async function contaDoCliente(request, env) {
  const h = request.headers.get('Authorization') || '';
  const t = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!t || t.length > 4096) return null;
  try {
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const u = await verificarTokenFirebase(t, conta.project_id);
    // Só conta Google (o login de e-mail e senha é da equipe das lojas)
    if (!u || !u.sub || !(u.firebase && u.firebase.sign_in_provider === 'google.com')) return null;
    return { uid: String(u.sub), email: String(u.email || '').slice(0, 120), nome: String(u.name || '').slice(0, 80) };
  } catch (_) { return null; }
}
// A ficha do WhatsApp é desta conta? (vazia = ainda não é de ninguém)
const fichaDaConta = (ficha, uid) => !ficha || !ficha.contaUid || ficha.contaUid === uid;
// 🛡️ Trava (20/12/2026): a conta Google é do dono, da equipe ou um motoboy DESTA loja? Então o pedido é "interno":
// não ganha nem usa cashback e não usa cupom de 1ª compra aqui. Em outra loja a mesma conta é cliente normal.
async function ehEquipeDaLoja(fs, lojaId, loja, uid) {
  if (!uid) return false;
  if (loja && String(loja.donoUid || '') === String(uid)) return true;
  const [e, m] = await Promise.all([
    fs.ler(`lojas/${lojaId}/equipe/${uid}`).catch(() => null),
    fs.ler(`lojas/${lojaId}/entregadores/${uid}`).catch(() => null)
  ]);
  return Boolean(e || m);
}
// 🏪 Escolher a loja (20/12/2026): quem trabalha em mais de uma loja escolhe qual abrir ao entrar.
// acessosEquipe/{uid}.lojas guarda as lojas onde a pessoa já foi cadastrada (só o servidor escreve; as regras do
// Firestore não liberam nada para o app). É só a lista de onde procurar: a equipe/entregadores de cada loja é conferida
// sempre. Pessoa sem a lista (cadastrada antes de 20/12): uma varredura única das lojas monta a lista.
const MAX_LOJAS_VARREDURA = 2000;
const TELA_DO_PAPEL = { entregador: 'motoboy', garcom: 'garcom' };
async function lojasDaPessoa(fs, uid, perfil, opcoes = {}) {
  const acesso = await fs.ler(`acessosEquipe/${uid}`).catch(() => null);
  const candidatas = new Set(acesso && Array.isArray(acesso.lojas) ? acesso.lojas.map(String) : []);
  if (perfil && perfil.lojaId) candidatas.add(String(perfil.lojaId));
  const varrer = !acesso || !acesso.conferidoEm;
  if (varrer) (await fs.listarIds('lojas', MAX_LOJAS_VARREDURA)).forEach(id => candidatas.add(id));
  const ids = [...candidatas].filter(id => /^[A-Za-z0-9_-]{2,60}$/.test(id) && id !== opcoes.semLoja);
  const fichas = await fs.lerVarios(ids.flatMap(id => [`lojas/${id}/equipe/${uid}`, `lojas/${id}/entregadores/${uid}`]));
  const membro = ids.filter(id => fichas[`lojas/${id}/equipe/${uid}`] || fichas[`lojas/${id}/entregadores/${uid}`]);
  const lojasDocs = await fs.lerVarios(membro.map(id => `lojas/${id}`));
  const lojas = [];
  for (const id of membro) {
    const loja = lojasDocs[`lojas/${id}`];
    if (!loja || !/^[a-z0-9-]{2,40}$/.test(String(loja.slug || ''))) continue;
    const eq = fichas[`lojas/${id}/equipe/${uid}`];
    const papel = eq ? String(eq.papel || 'balcao') : 'entregador';
    lojas.push({ lojaId: id, slug: loja.slug, nome: String(loja.nome || loja.slug).slice(0, 60), papel, tela: TELA_DO_PAPEL[papel] || 'painel', ativo: loja.ativo !== false });
  }
  // Atualiza a lista (junta as lojas achadas, tira as que não valem mais)
  const achadas = lojas.map(l => l.lojaId);
  const sobras = acesso && Array.isArray(acesso.lojas) ? acesso.lojas.map(String).filter(id => !achadas.includes(id) && id !== opcoes.semLoja) : [];
  const jaTinha = new Set(acesso && Array.isArray(acesso.lojas) ? acesso.lojas.map(String) : []);
  if (varrer || sobras.length || achadas.some(id => !jaTinha.has(id))) {
    const itens = [{ caminho: `acessosEquipe/${uid}`, dados: { conferidoEm: new Date() }, mascara: true, ...(achadas.length ? { uniao: { lojas: achadas } } : {}) }];
    if (sobras.length) itens.push({ caminho: `acessosEquipe/${uid}`, dados: {}, mascara: true, tirar: { lojas: sobras } });
    await fs.gravarJuntos(itens).catch(err => console.error('acessosEquipe', err && err.message));
  }
  const primeira = perfil && perfil.lojaId ? String(perfil.lojaId) : '';
  lojas.sort((a, b) => (b.lojaId === primeira) - (a.lojaId === primeira) || a.nome.localeCompare(b.nome, 'pt-BR'));
  return lojas;
}
// Perfil (usuarios/{uid}) apontando para uma das lojas da pessoa: é para onde o login leva quando ela não escolhe
function perfilDaLoja(l, base) {
  return {
    nome: String((base && base.nome) || '').slice(0, 60) || null, email: (base && base.email) || null, lojaId: l.lojaId, slug: l.slug,
    inicio: l.tela, roles: l.tela === 'motoboy' ? ['motoboy'] : l.tela === 'garcom' ? ['garcom'] : l.papel === 'dono' ? ['balcao', 'cliente'] : ['balcao']
  };
}
async function minhasLojasApi(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível no momento.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite('ml:' + ip, 30)) throw new ErroPedido('Muitas tentativas. Aguarde alguns minutos.', 429);
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo.', 401); }
    const fs = await firestore(env);
    const uid = usuario.sub;
    const perfil = await fs.ler(`usuarios/${uid}`);
    const lojas = await lojasDaPessoa(fs, uid, perfil);
    // O perfil aponta para uma loja onde a pessoa não está mais (ou não existe): passa a apontar para a primeira que vale
    if (lojas.length && !(perfil && lojas.some(l => l.lojaId === String(perfil.lojaId)))) {
      await fs.gravarJuntos([{ caminho: `usuarios/${uid}`, dados: perfilDaLoja(lojas[0], { nome: perfil && perfil.nome, email: (perfil && perfil.email) || usuario.email }), mascara: true }])
        .catch(err => console.error('perfil loja', err && err.message));
    }
    return jsonResponse({ lojas: lojas.map(({ slug, nome, papel, tela, ativo }) => ({ slug, nome, papel, tela, ativo })) });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('minhasLojas', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível ver as suas lojas agora.' }, 500);
  }
}
async function acessosDaConta(fs, env, uid) {
  const master = String(env.MASTER_UIDS || '').split(',').map(x => x.trim()).filter(Boolean).includes(uid);
  const [perfil, acesso] = await Promise.all([fs.ler(`usuarios/${uid}`).catch(() => null), fs.ler(`acessosEquipe/${uid}`).catch(() => null)]);
  const lojas = (perfil || acesso) ? await lojasDaPessoa(fs, uid, perfil).catch(() => []) : [];
  return { master, lojas: lojas.filter(l => l.ativo).slice(0, 20).map(({ slug, nome, papel, tela }) => ({ slug, nome, papel, tela })) };
}
const MSG_INTERNO_CB = 'Você é da equipe desta loja: pedido feito com a sua conta aqui não ganha nem usa cashback. Desmarque "usar cashback". Em outras lojas vale normal.';
const MSG_INTERNO_CUPOM = 'O cupom de primeira compra não vale para o dono e a equipe da própria loja.';

async function contaClienteApi(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível no momento.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`conta:${ip}`, 30)) throw new ErroPedido('Muitas consultas. Aguarde alguns minutos.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const conta = await contaDoCliente(request, env);
    if (!conta) throw new ErroPedido('Entre com a sua conta Google.', 401);
    const fs = await firestore(env);
    // 📍 Endereços da conta Google (20/12/2026): valem em todas as lojas e em qualquer aparelho
    if (['enderecos', 'salvarEndereco', 'apagarEndereco', 'principalEndereco'].includes(corpo.acao)) {
      // A leitura pode mandar a loja aberta (slug): serve para trazer o endereço dos pedidos quando a conta não tem nenhum
      const lojaEnd = corpo.acao === 'enderecos' && corpo.slug ? await lojaPeloSlug(fs, corpo.slug).catch(() => null) : null;
      return jsonResponse(await enderecosDaConta(fs, conta.uid, corpo, lojaEnd));
    }
    // 🪪 Carteirinha (20/12/2026): cashback, carimbos e agendados em todas as lojas onde a conta já pediu
    if (corpo.acao === 'carteirinha') return jsonResponse({ lojas: await carteirinhaDaConta(fs, conta.uid) });
    // 🧑‍💼 Acessos de trabalho desta conta Google (20/12/2026): Painel Master e as lojas onde ela é dono/equipe/motoboy.
    // Conta só de cliente (sem perfil e sem lista de acessos) não varre as lojas.
    if (corpo.acao === 'acessos') return jsonResponse(await acessosDaConta(fs, env, conta.uid));
    const lojaId = await lojaPeloSlug(fs, corpo.slug);
    const caminho = `lojas/${lojaId}/contasClientes/${conta.uid}`;
    const cad = (await fs.ler(caminho)) || {};
    // 🎁 Benefícios desta conta nesta loja (21/12/2026): o WhatsApp ligado à conta (para já vir preenchido no pedido),
    // o saldo do cashback e o cartão fidelidade. Leve: não lê os pedidos.
    if (corpo.acao === 'beneficios') {
      const whatsapp = /^\d{10,13}$/.test(String(cad.whatsapp || '')) ? String(cad.whatsapp) : '';
      const [loja, m, ficha] = await Promise.all([fs.ler(`lojas/${lojaId}`), fs.ler(`lojas/${lojaId}/segredos/marketing`),
        whatsapp ? fs.ler(`lojas/${lojaId}/clientes/${whatsapp}`) : null]);
      const equipe = await ehEquipeDaLoja(fs, lojaId, loja, conta.uid);
      const cb = cfgCashback(m);
      const minha = Boolean(ficha && ficha.contaUid === conta.uid);
      const outraConta = Boolean(ficha && ficha.contaUid && !minha);
      const saldo = !equipe && minha && (cb.ativo || cb.existe) ? saldoCashback(ficha) : 0;
      const fid = loja && loja.fidelidade && loja.fidelidade.ativo ? loja.fidelidade : null;
      const f = fid && whatsapp && !outraConta ? resumoFidelidade(fid, ficha) : null;
      return jsonResponse({
        whatsapp: whatsapp || null, ...(equipe ? { equipe: true } : {}), ...(outraConta ? { outraConta: true } : {}),
        cashback: cb.ativo || saldo ? { ativo: cb.ativo, percentual: cb.ativo ? cb.percentual : 0, saldoCentavos: saldo,
          validoAte: saldo && ficha.cashbackValidoAte ? String(ficha.cashbackValidoAte).slice(0, 10) : null } : null,
        fidelidade: f ? { carimbos: f.carimbos, meta: f.meta, premios: f.premios, premioCentavos: f.premioCentavos, minimoCentavos: f.minimoCentavos } : null
      });
    }
    if (corpo.acao === 'resumo') {
      const m = await fs.ler(`lojas/${lojaId}/segredos/marketing`);
      const cb = cfgCashback(m);
      const whatsapp = String(cad.whatsapp || '');
      const ficha = whatsapp ? await fs.ler(`lojas/${lojaId}/clientes/${whatsapp}`) : null;
      const minha = ficha && ficha.contaUid === conta.uid;
      const saldo = (cb.ativo || cb.existe) && minha ? saldoCashback(ficha) : 0;
      const lista = (await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'clienteUid', conta.uid, 60).catch(() => []))
        .sort((a, b) => msDe(b.criadoEm) - msDe(a.criadoEm));
      const pedidos = lista.slice(0, 15).map(p => ({
        id: p.id, numero: p.numeroPedido || null, em: p.criadoEm ? new Date(msDe(p.criadoEm)).toISOString() : null, status: p.status,
        totalCentavos: Number(p.totalCentavos) || 0, tipoEntrega: p.tipoEntrega, chave: p.chaveAcomp || null,
        itens: (Array.isArray(p.itens) ? p.itens : []).slice(0, 4).map(i => `${Number(i.quantidade) || 1}x ${String(i.nome || '').slice(0, 40)}`),
        cashbackGanhoCentavos: Number(p.cashbackGanhoCentavos) || 0, cashbackUsadoCentavos: Number(p.cashbackUsadoCentavos) || 0
      }));
      const vistos = new Set(); const enderecos = [];
      for (const p of lista) {
        if (p.tipoEntrega !== 'entrega' || !p.enderecoPartes || enderecos.length >= 5) continue;
        const e = p.enderecoPartes; const k = `${e.rua}|${e.numero}|${e.compl}`.toLowerCase();
        if (vistos.has(k)) continue; vistos.add(k);
        enderecos.push({ rua: e.rua || '', numero: e.numero || '', bairro: e.bairro || '', compl: e.compl || '', cep: e.cep || '', apelido: e.apelido || '' });
      }
      // 📋 Conta Google da equipe desta loja: a tela mostra o atalho para o painel (e que aqui os pedidos são de teste)
      const equipe = await ehEquipeDaLoja(fs, lojaId, await fs.ler(`lojas/${lojaId}`), conta.uid);
      return jsonResponse({ nome: cad.nome || conta.nome, email: conta.email, whatsapp: whatsapp || null, outraConta: Boolean(ficha && ficha.contaUid && !minha), ...(equipe ? { equipe: true } : {}),
        cashback: { ativo: cb.ativo, ...(!cb.ativo && saldo ? { soSaldo: true } : {}), percentual: cb.ativo ? cb.percentual : 0, saldoCentavos: saldo, validoAte: saldo && ficha.cashbackValidoAte ? String(ficha.cashbackValidoAte).slice(0, 10) : null },
        pedidos, enderecos });
    }
    throw new ErroPedido('Ação inválida.');
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('contaClienteApi', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível carregar agora.' }, 500);
  }
}

// 📍 Endereços na conta Google do cliente (20/12/2026). contasGoogle/{uid}.enderecos: até 3 (Casa, Trabalho, Outro),
// um deles "principal" (o que a loja já mostra ao abrir). Só o servidor lê e grava (as regras não liberam nada ao app).
// Não guarda quem recebe (nome e WhatsApp de outra pessoa) nem nada do pedido: só o endereço e o pino.
const APELIDOS_END = ['Casa', 'Trabalho', 'Outro'];
function limparEnderecoConta(e) {
  if (!e || typeof e !== 'object' || !APELIDOS_END.includes(e.apelido)) return null;
  const c = e.campos && typeof e.campos === 'object' ? e.campos : {};
  const campos = Object.fromEntries(['cep', 'rua', 'numero', 'bairro', 'compl', 'cidade', 'uf'].map(k => [k, String(c[k] || '').trim().slice(0, k === 'uf' ? 2 : 120)]));
  campos.cep = campos.cep.replace(/\D/g, '').slice(0, 8);
  campos.tipoLocal = ['casa', 'condominio', 'rural'].includes(c.tipoLocal) ? c.tipoLocal : 'casa';
  if (campos.rua.length < 2) return null;
  const d = e.destino && typeof e.destino === 'object' ? { lat: Number(e.destino.lat), lng: Number(e.destino.lng) } : null;
  const texto = String(e.endereco || '').trim().slice(0, 240) || [campos.rua, campos.numero, campos.bairro].filter(Boolean).join(', ');
  return { apelido: e.apelido, campos, endereco: texto, destino: coordsValidas(d) ? d : null, principal: e.principal === true };
}
async function enderecosDaConta(fs, uid, corpo, lojaId = null) {
  const caminho = `contasGoogle/${uid}`;
  const doc = (await fs.ler(caminho)) || {};
  let lista = (Array.isArray(doc.enderecos) ? doc.enderecos : []).map(limparEnderecoConta).filter(Boolean);
  const arrumar = (l) => {
    const unicos = APELIDOS_END.map(a => l.find(x => x.apelido === a)).filter(Boolean);
    const p = unicos.find(x => x.principal) || unicos[0];
    return unicos.map(x => ({ ...x, principal: x === p }));
  };
  if (corpo.acao === 'enderecos') {
    // 21/12/2026: conta sem endereço guardado, mas com pedido de entrega nesta loja: o endereço do último pedido
    // (que não foi para outra pessoa) entra na conta como principal. Uma vez só (importouPedidos): apagou, não volta.
    if (!lista.length && !doc.importouPedidos && lojaId) {
      const pedidos = (await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'clienteUid', uid, 30).catch(() => []))
        .filter(p => p.tipoEntrega === 'entrega' && p.enderecoPartes && !p.recebedorNome && !p.anonimizadoEm && p.status !== 'cancelado')
        .sort((a, b) => msDe(b.criadoEm) - msDe(a.criadoEm));
      const p = pedidos[0];
      const novo = p && limparEnderecoConta({
        apelido: APELIDOS_END.includes(p.enderecoPartes.apelido) ? p.enderecoPartes.apelido : 'Casa',
        campos: { ...p.enderecoPartes, tipoLocal: p.tipoLocal }, endereco: p.enderecoTexto, destino: p.destinoCoords, principal: true
      });
      if (novo) {
        lista = [novo];
        await fs.gravarJuntos([{ caminho, dados: { enderecos: lista, importouPedidos: true, atualizadoEm: new Date() } }]);
      }
    }
    return { enderecos: arrumar(lista) };
  }
  const apelido = String(corpo.apelido || (corpo.endereco && corpo.endereco.apelido) || '');
  if (!APELIDOS_END.includes(apelido)) throw new ErroPedido('Escolha Casa, Trabalho ou Outro.');
  if (corpo.acao === 'salvarEndereco') {
    const novo = limparEnderecoConta({ ...(corpo.endereco || {}), apelido });
    if (!novo) throw new ErroPedido('Endereço incompleto: falta a rua.');
    const eraPrincipal = lista.some(x => x.apelido === apelido && x.principal);
    novo.principal = corpo.principal === true || eraPrincipal || !lista.some(x => x.apelido !== apelido);
    lista = lista.filter(x => x.apelido !== apelido).map(x => (novo.principal ? { ...x, principal: false } : x));
    lista.unshift(novo);
  } else if (corpo.acao === 'apagarEndereco') {
    lista = lista.filter(x => x.apelido !== apelido);
  } else if (corpo.acao === 'principalEndereco') {
    if (!lista.some(x => x.apelido === apelido)) throw new ErroPedido('Esse endereço não está na sua conta.', 404);
    lista = lista.map(x => ({ ...x, principal: x.apelido === apelido }));
  }
  lista = arrumar(lista);
  await fs.gravarJuntos([{ caminho, dados: { enderecos: lista, ...(doc.importouPedidos ? { importouPedidos: true } : {}), atualizadoEm: new Date() } }]);
  return { ok: true, enderecos: lista };
}

// 🪪 Carteirinha do cliente (20/12/2026). lojasDoCliente/{uid}.lojas = lojas onde a conta já fez pedido (só o servidor
// lê e grava). Quem pediu antes desta versão ganha uma varredura única (procura lojas/{l}/contasClientes/{uid}).
// Só números da própria conta: saldo do cashback (da ficha que é desta conta), carimbos e prêmios, pedidos agendados.
const MAX_LOJAS_CARTEIRINHA = 30;
async function carteirinhaDaConta(fs, uid) {
  const idx = await fs.ler(`lojasDoCliente/${uid}`).catch(() => null);
  const jaTinha = new Set(idx && Array.isArray(idx.lojas) ? idx.lojas.map(String) : []);
  const candidatas = new Set(jaTinha);
  const varrer = !idx || !idx.conferidoEm;
  if (varrer) (await fs.listarIds('lojas', MAX_LOJAS_VARREDURA)).forEach(id => candidatas.add(id));
  const ids = [...candidatas].filter(id => /^[A-Za-z0-9_-]{2,60}$/.test(id));
  const cads = await fs.lerVarios(ids.map(id => `lojas/${id}/contasClientes/${uid}`));
  const achadas = ids.filter(id => cads[`lojas/${id}/contasClientes/${uid}`]);
  // Atualiza a lista (junta as achadas, tira as que não têm mais a conta)
  const sobras = [...jaTinha].filter(id => !achadas.includes(id));
  if (varrer || sobras.length || achadas.some(id => !jaTinha.has(id))) {
    const itens = [{ caminho: `lojasDoCliente/${uid}`, dados: { conferidoEm: new Date() }, mascara: true, ...(achadas.length ? { uniao: { lojas: achadas } } : {}) }];
    if (sobras.length) itens.push({ caminho: `lojasDoCliente/${uid}`, dados: {}, mascara: true, tirar: { lojas: sobras } });
    await fs.gravarJuntos(itens).catch(err => console.error('lojasDoCliente', err && err.message));
  }
  const cadDe = (id) => cads[`lojas/${id}/contasClientes/${uid}`];
  const minhas = achadas.sort((a, b) => msDe(cadDe(b).ultimoPedidoEm) - msDe(cadDe(a).ultimoPedidoEm)).slice(0, MAX_LOJAS_CARTEIRINHA);
  const whatsDe = (id) => { const w = String(cadDe(id).whatsapp || '').replace(/\D/g, ''); return w.length >= 10 && w.length <= 13 ? w : ''; };
  const docs = await fs.lerVarios(minhas.flatMap(id => [`lojas/${id}`, `lojas/${id}/segredos/marketing`, `lojas/${id}/equipe/${uid}`, `lojas/${id}/entregadores/${uid}`,
    ...(whatsDe(id) ? [`lojas/${id}/clientes/${whatsDe(id)}`] : [])]));
  const agora = Date.now();
  const agendadosPorLoja = await Promise.all(minhas.map(id => fs.consultarIgual(`lojas/${id}`, 'pedidos', 'clienteUid', uid, 60)
    .then(l => l.filter(p => p.status === 'agendado' && msDe(p.agendadoPara) > agora - 3 * 3600 * 1000)).catch(() => [])));
  const out = [];
  minhas.forEach((id, i) => {
    const loja = docs[`lojas/${id}`];
    if (!loja || !/^[a-z0-9-]{2,40}$/.test(String(loja.slug || ''))) return;
    const equipe = String(loja.donoUid || '') === uid || Boolean(docs[`lojas/${id}/equipe/${uid}`] || docs[`lojas/${id}/entregadores/${uid}`]);
    const w = whatsDe(id);
    const ficha = w ? docs[`lojas/${id}/clientes/${w}`] : null;
    const daConta = Boolean(ficha && (!ficha.contaUid || ficha.contaUid === uid));
    const cb = cfgCashback(docs[`lojas/${id}/segredos/marketing`]);
    const saldo = !equipe && ficha && ficha.contaUid === uid && (cb.ativo || cb.existe) ? saldoCashback(ficha) : 0;
    const fid = loja.fidelidade && loja.fidelidade.ativo ? loja.fidelidade : null;
    const f = fid && daConta && !equipe ? resumoFidelidade(fid, ficha) : null;
    const agendados = agendadosPorLoja[i].sort((a, b) => msDe(a.agendadoPara) - msDe(b.agendadoPara)).slice(0, 5).map(p => ({
      id: p.id, chave: p.chaveAcomp || null, numero: p.numeroPedido || null, quando: new Date(msDe(p.agendadoPara)).toISOString(), totalCentavos: Number(p.totalCentavos) || 0
    }));
    out.push({
      slug: loja.slug, nome: String(loja.nome || loja.slug).slice(0, 60), ...(equipe ? { equipe: true } : {}),
      cashback: saldo > 0 ? { saldoCentavos: saldo, validoAte: ficha.cashbackValidoAte ? String(ficha.cashbackValidoAte).slice(0, 10) : null, lojaDesligou: !cb.ativo } : null,
      fidelidade: f && (f.carimbos > 0 || f.premios > 0) ? { carimbos: f.carimbos, meta: f.meta, premios: f.premios, premioCentavos: f.premioCentavos } : null,
      agendados
    });
  });
  return out;
}

async function consultarCashback(request, env, url) {
  try {
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`cb:${ip}`, 20)) throw new ErroPedido('Muitas consultas. Aguarde alguns minutos.', 429);
    const whatsapp = String(url.searchParams.get('whats') || '').replace(/\D/g, '');
    if (whatsapp.length < 10 || whatsapp.length > 13) throw new ErroPedido('WhatsApp inválido.');
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, url.searchParams.get('loja'));
    const [m, f] = await Promise.all([fs.ler(`lojas/${lojaId}/segredos/marketing`), fs.ler(`lojas/${lojaId}/clientes/${whatsapp}`)]);
    const cb = cfgCashback(m);
    // 👤 Sem conta Google não tem cashback (nem ganha nem usa): a vitrine mostra "Entre com o Google"
    // Loja que desligou: só mostra o saldo que sobrou, para a conta dona dele (sem conta, não mostra nada)
    if (!cb.ativo) {
      if (!cb.existe || !(saldoCashback(f) > 0)) return jsonResponse({ ativo: false });
      const conta = await contaDoCliente(request, env);
      if (!conta || !fichaDaConta(f, conta.uid) || await ehEquipeDaLoja(fs, lojaId, await fs.ler(`lojas/${lojaId}`), conta.uid)) return jsonResponse({ ativo: false });
      const s0 = saldoCashback(f);
      return jsonResponse({ ativo: false, soSaldo: true, saldoCentavos: s0, validoAte: f.cashbackValidoAte ? String(f.cashbackValidoAte).slice(0, 10) : null });
    }
    if (cb.ativo) {
      const conta = await contaDoCliente(request, env);
      if (!conta) return jsonResponse({ ativo: true, percentual: cb.percentual, precisaConta: true });
      if (await ehEquipeDaLoja(fs, lojaId, await fs.ler(`lojas/${lojaId}`), conta.uid)) return jsonResponse({ ativo: true, percentual: cb.percentual, saldoCentavos: 0, equipe: true });
      if (!fichaDaConta(f, conta.uid)) return jsonResponse({ ativo: true, percentual: cb.percentual, saldoCentavos: 0, outraConta: true });
    }
    // Código ligado: o saldo só aparece para quem confirmou o número neste aparelho
    if (cb.ativo && codigoLigado(env, m) && !(await tokenCodigoOk(env, lojaId, whatsapp, url.searchParams.get('v')))) {
      return jsonResponse({ ativo: true, percentual: cb.percentual, precisaCodigo: true });
    }
    const saldo = saldoCashback(f);
    return jsonResponse({ ativo: cb.ativo, percentual: cb.ativo ? cb.percentual : 0, saldoCentavos: saldo, validoAte: saldo && f.cashbackValidoAte ? String(f.cashbackValidoAte).slice(0, 10) : null });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('consultarCashback', err && err.stack || err);
    return jsonResponse({ erro: 'Indisponível.' }, 500);
  }
}

// ---- Dono: ler e salvar cupons, cashback, agendamento e pixel/Analytics ----
async function marketingDono(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const ctx = await usuarioDaEquipe(request, env, lojaId, ['dono']);
    const { fs, uid } = ctx;
    const caminho = `lojas/${lojaId}/segredos/marketing`;
    const ler = async () => {
      const [m, uso] = await Promise.all([fs.ler(caminho), fs.ler(`lojas/${lojaId}/segredos/cuponsUso`)]);
      const cupons = Object.values((m && m.cupons) || {}).map(c => ({ ...c, usos: Math.max(0, Number(uso && uso[`c_${c.codigo}`]) || 0) }))
        .sort((a, b) => String(b.criadoEm || '').localeCompare(String(a.criadoEm || '')));
      return { cupons, cashback: cfgCashback(m), agendamento: cfgAgenda(m), rastreio: cfgRastreio(m), codigoDisponivel: Boolean(provedorCodigo(env)) };
    };
    if (corpo.acao === 'ler') return jsonResponse(await ler());
    semSuporte(ctx); // o suporte remoto vê, mas não muda
    const limparCache = async () => { cacheExtra.clear(); };
    const gravarCampo = async (campo, valor) => {
      await fs.incrementar(caminho, {}, { [campo]: valor, atualizadoEm: new Date(), atualizadoPor: uid });
      await limparCache();
    };
    if (corpo.acao === 'salvar') {
      const d = corpo.dados && typeof corpo.dados === 'object' ? corpo.dados : {};
      if (corpo.secao === 'cashback') {
        const percentual = inteiroEntre(d.percentual, 0, 30, 0);
        if (d.ativo === true && percentual < 1) throw new ErroPedido('Escolha quanto o cliente ganha de volta (de 1% a 30%).');
        const validadeModo = ['nunca', 'data'].includes(d.validadeModo) ? d.validadeModo : 'dias';
        const validadeData = RE_DIA.test(String(d.validadeData || '')) ? String(d.validadeData) : '';
        if (validadeModo === 'data') {
          if (!validadeData) throw new ErroPedido('Escolha a data em que o saldo do cashback vence.');
          const lojaV = await fs.ler(`lojas/${lojaId}`);
          if (validadeData < diaDaLoja(lojaV)) throw new ErroPedido('A data de vencimento do cashback já passou. Escolha uma data de hoje em diante.');
        }
        await gravarCampo('cashback', { ativo: d.ativo === true, percentual, validadeDias: inteiroEntre(d.validadeDias, 7, 365, 60), conferirEndereco: d.conferirEndereco !== false, codigoWhats: d.codigoWhats === true, acumularCupom: d.acumularCupom === true, validadeModo, validadeData: validadeModo === 'data' ? validadeData : '' });
      } else if (corpo.secao === 'agendamento') {
        await gravarCampo('agendamento', {
          ativo: d.ativo === true, diasMax: inteiroEntre(d.diasMax, 0, 14, 3),
          intervaloMin: [15, 30, 60].includes(Number(d.intervaloMin)) ? Number(d.intervaloMin) : 30,
          antecedenciaMin: inteiroEntre(d.antecedenciaMin, 15, 1440, 60), maxPorHorario: inteiroEntre(d.maxPorHorario, 0, 200, 0),
          avisarMinAntes: inteiroEntre(d.avisarMinAntes, 10, 180, 40)
        });
      } else if (corpo.secao === 'rastreio') {
        const metaPixelId = String(d.metaPixelId || '').trim();
        const ga4Id = String(d.ga4Id || '').trim().toUpperCase();
        if (metaPixelId && !RE_META_PIXEL.test(metaPixelId)) throw new ErroPedido('O ID do Pixel do Meta tem só números (de 10 a 20). Copie do Gerenciador de Eventos.');
        if (ga4Id && !RE_GA4.test(ga4Id)) throw new ErroPedido('O ID do Google Analytics começa com G- (ex.: G-ABC123XYZ9). Copie de Administrador → Fluxos de dados.');
        await gravarCampo('rastreio', { metaPixelId, ga4Id });
      } else throw new ErroPedido('Seção inválida.');
      return jsonResponse({ ok: true, ...(await ler()) });
    }
    if (corpo.acao === 'salvarCupom' || corpo.acao === 'apagarCupom') {
      for (let tentativa = 0; tentativa < 4; tentativa++) {
        const lido = await fs.lerComVersao(caminho);
        const cupons = { ...((lido && lido.dados.cupons) || {}) };
        if (corpo.acao === 'salvarCupom') {
          const novo = limparCupom(corpo.cupom || {});
          const antigo = cupons[novo.codigo];
          if (corpo.novo === true && antigo) throw new ErroPedido(`Já existe um cupom ${novo.codigo}. Use outro código ou edite o que já existe.`, 409);
          if (!antigo && Object.keys(cupons).length >= 100) throw new ErroPedido('Limite de 100 cupons. Apague os que não usa mais.', 409);
          cupons[novo.codigo] = { ...novo, criadoEm: (antigo && antigo.criadoEm) || novo.criadoEm };
        } else {
          const codigo = String(corpo.codigo || '').toUpperCase();
          if (!RE_CUPOM.test(codigo)) throw new ErroPedido('Cupom inválido.');
          delete cupons[codigo];
        }
        const dados = { cupons, atualizadoEm: new Date(), atualizadoPor: uid };
        const ok = lido ? await fs.atualizarSeVersao(caminho, dados, lido.versao) : await fs.criarSeNaoExiste(caminho, dados);
        if (ok) { await limparCache(); return jsonResponse({ ok: true, ...(await ler()) }); }
      }
      throw new ErroPedido('Outra pessoa mexeu nos cupons agora. Tente de novo.', 409);
    }
    throw new ErroPedido('Ação inválida.');
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('marketingDono', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível salvar agora.' }, 500);
  }
}

// ---- Equipe: pedidos agendados entram na fila na hora certa (ou antes, se a loja quiser) e podem ser cancelados ----
async function pedidosAgendados(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const { fs, uid } = await usuarioDaEquipe(request, env, lojaId, ['dono', 'balcao']);
    const pedidoId = corpo.pedidoId == null || corpo.pedidoId === '' ? '' : String(corpo.pedidoId);
    if (pedidoId && !/^[A-Za-z0-9_]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const [loja, m, estado] = await Promise.all([fs.ler(`lojas/${lojaId}`), fs.ler(`lojas/${lojaId}/segredos/marketing`), fs.ler(`lojas/${lojaId}/publico/estado`)]);
    if (corpo.acao === 'cancelar') {
      if (!pedidoId) throw new ErroPedido('Pedido inválido.');
      const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
      const lido = await fs.lerComVersao(caminho);
      if (!lido || lido.dados.status !== 'agendado') throw new ErroPedido('Este pedido não está mais agendado.', 409);
      const motivo = String(corpo.motivo || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120) || 'Cancelado pela loja';
      const ok = await fs.atualizarSeVersao(caminho, { status: 'cancelado', motivoCancelamento: motivo, canceladoEm: new Date(), canceladoPor: uid, atualizadoEm: new Date() }, lido.versao);
      if (!ok) throw new ErroPedido('O pedido mudou agora há pouco. Tente de novo.', 409);
      await devolverPedidoCancelado(fs, lojaId, loja, pedidoId);
      return jsonResponse({ ok: true, pago: lido.dados.pagamentoStatus === 'aprovado', totalCentavos: lido.dados.totalCentavos });
    }
    if (corpo.acao !== 'liberar') throw new ErroPedido('Ação inválida.');
    const cfg = cfgAgenda(m);
    let ids;
    if (pedidoId) ids = [pedidoId];
    else {
      const limite = Date.now() + cfg.avisarMinAntes * 60000;
      const lista = await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'status', 'agendado', 100);
      ids = lista.filter(p => msDe(p.agendadoPara) && msDe(p.agendadoPara) <= limite).map(p => p.id);
    }
    const liberados = [];
    for (const id of ids.slice(0, 30)) {
      const caminho = `lojas/${lojaId}/pedidos/${id}`;
      const lido = await fs.lerComVersao(caminho);
      if (!lido || lido.dados.status !== 'agendado') continue;
      const p = lido.dados;
      // Entra na fila como pedido novo de hoje: número do dia, relógio do aceite começando agora
      const ok = await fs.atualizarSeVersao(caminho, {
        status: 'novo', criadoEm: new Date(), agendaLiberadaEm: new Date(), agendaLiberadaPor: pedidoId ? uid : 'automatico',
        agendadoCriadoEm: p.criadoEm || null, numeroAgendado: p.numeroPedido || null,
        numeroPedido: await proximoNumeroPedido(fs, lojaId, loja),
        turnoId: estado && estado.caixaAberto && estado.turnoId ? String(estado.turnoId) : null,
        atualizadoEm: new Date()
      }, lido.versao);
      if (ok) liberados.push(id);
    }
    return jsonResponse({ ok: true, liberados });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('pedidosAgendados', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível agora.' }, 500);
  }
}

// Pedido cancelado: devolve o uso do cupom, o cashback usado e a vaga do horário agendado
async function devolverMarketing(fs, lojaId, p, wa) {
  const tarefas = [];
  const cliente = wa.length >= 10 ? `lojas/${lojaId}/clientes/${wa}` : null;
  if (p.cupom && RE_CUPOM.test(String(p.cupom.codigo || ''))) {
    const campo = `c_${p.cupom.codigo}`;
    tarefas.push(fs.incrementar(`lojas/${lojaId}/segredos/cuponsUso`, { [campo]: -1 }));
    if (cliente) tarefas.push(fs.incrementar(cliente, { [`cuponsUsados.${campo}`]: -1 }));
  }
  if (cliente && Number(p.cashbackUsadoCentavos) > 0) tarefas.push(fs.incrementar(cliente, { cashbackCentavos: Math.round(Number(p.cashbackUsadoCentavos)) }));
  // Pedido que já tinha sido concluído e contado na ficha do cliente: desfaz a compra, o carimbo e o cashback ganho
  // (o cashback que o cliente já gastou não fica negativo: tira só o que ainda tem)
  if (cliente && p.contabilizadoEm) {
    tarefas.push((async () => {
      const ficha = await fs.ler(cliente);
      if (!ficha) return;
      const menos = { totalPedidos: -1, totalGastoCentavos: -(Number(p.totalCentavos) || 0) };
      if (p.carimboGanho && Number(ficha.carimbos) > 0) menos.carimbos = -1;
      const ganho = Math.round(Number(p.cashbackGanhoCentavos) || 0);
      if (ganho > 0) menos.cashbackCentavos = -Math.min(ganho, Math.max(0, Math.round(Number(ficha.cashbackCentavos) || 0)));
      await fs.incrementar(cliente, menos);
    })());
  }
  if (p.agendaContada && RE_DIA.test(p.agendadoDia || '') && /^\d{2}:\d{2}$/.test(p.agendadoHora || '')) {
    tarefas.push(fs.incrementar(caminhoAgenda(lojaId, p.agendadoDia), { [`h${p.agendadoHora.replace(':', '')}`]: -1 }));
  }
  const r = await Promise.allSettled(tarefas);
  r.filter(x => x.status === 'rejected').forEach(x => console.error('devolver marketing', x.reason && x.reason.message));
}

// =====================================================================
// FOTOS: o painel enquadra e trata no celular (v312: produto 1200×1200,
// logo 800×800, capa 1600×900, WebP qualidade alta ou JPEG) e manda
// aqui. Só o dono da loja envia. Guardadas no KV (binding FOTOS).
// =====================================================================
const FOTO_MAX_BYTES = 450 * 1024;
const envios = new Map();
function dentroDoLimiteFotos(chave) {
  const agora = Date.now();
  const lista = (envios.get(chave) || []).filter(t => agora - t < 10 * 60 * 1000);
  if (lista.length >= 80) return false;
  lista.push(agora);
  envios.set(chave, lista);
  if (envios.size > 2000) envios.clear();
  return true;
}
function tipoDaImagem(b) {
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return ['webp', 'image/webp'];
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ['jpg', 'image/jpeg'];
  return null;
}
async function receberFoto(request, env, url) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT || !env.FOTOS) throw new ErroPedido('Envio de fotos indisponível no momento.', 503);
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo e tente outra vez.', 401); }
    if (!dentroDoLimiteFotos(usuario.sub)) throw new ErroPedido('Muitas fotos em pouco tempo. Aguarde alguns minutos.', 429);
    const lojaId = String(url.searchParams.get('loja') || '');
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
    const fs = await firestore(env);
    const eu = await fs.ler(`lojas/${lojaId}/equipe/${usuario.sub}`);
    if (!eu || eu.papel !== 'dono') throw new ErroPedido('Só o dono da loja pode enviar fotos.', 403);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.length) throw new ErroPedido('Foto vazia.');
    if (bytes.length > FOTO_MAX_BYTES) throw new ErroPedido('Foto grande demais. Tente outra.', 413);
    const tipo = tipoDaImagem(bytes);
    if (!tipo) throw new ErroPedido('Formato de foto não aceito. Use JPG, PNG ou WebP.');
    const nome = `${Date.now().toString(36)}${Array.from(crypto.getRandomValues(new Uint8Array(6))).map(x => x.toString(16).padStart(2, '0')).join('')}.${tipo[0]}`;
    await env.FOTOS.put(`${lojaId}/${nome}`, bytes, { metadata: { tipo: tipo[1], uid: usuario.sub } });
    return jsonResponse({ url: `${url.origin}/fotos/${lojaId}/${nome}` }, 201);
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('receberFoto', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível enviar a foto agora.' }, 500);
  }
}
async function servirFoto(env, chave) {
  if (!env.FOTOS || !/^[A-Za-z0-9_-]{2,60}\/[a-z0-9]{8,40}\.(webp|jpg)$/.test(chave)) return new Response('Foto não encontrada', { status: 404 });
  const { value, metadata } = await env.FOTOS.getWithMetadata(chave, { type: 'arrayBuffer', cacheTtl: 86400 });
  if (!value) return new Response('Foto não encontrada', { status: 404 });
  return new Response(value, {
    headers: {
      'Content-Type': (metadata && metadata.tipo) || (chave.endsWith('.jpg') ? 'image/jpeg' : 'image/webp'),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

// =====================================================================
// PIX AUTOMÁTICO — MERCADO PAGO (cada loja usa a SUA conta: o dinheiro cai
// direto para o lojista). O Access Token fica criptografado (AES-GCM, chave
// no secret MP_CHAVE) em lojas/{id}/segredos/mercadopago, que o navegador
// nunca lê. O pedido nasce "aguardando_pagamento" e só vira "novo" (toca
// no balcão) quando o Mercado Pago confirma o pagamento.
// =====================================================================
const MP_API = 'https://api.mercadopago.com';
const PIX_VALIDADE_MS = 30 * 60 * 1000;
async function chaveCripto(env) {
  return crypto.subtle.importKey('raw', b64uDec(env.MP_CHAVE), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function cifrarTexto(env, texto) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await chaveCripto(env), new TextEncoder().encode(texto));
  return { iv: b64uEnc(iv), dado: b64uEnc(c) };
}
async function decifrarTexto(env, obj) {
  const t = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64uDec(obj.iv) }, await chaveCripto(env), b64uDec(obj.dado));
  return new TextDecoder().decode(t);
}
async function tokenDaLoja(env, fs, lojaId) {
  const seg = await fs.ler(`lojas/${lojaId}/segredos/mercadopago`);
  if (!seg || !seg.token) throw new Error('loja sem Mercado Pago');
  return decifrarTexto(env, seg.token);
}
async function chamarMP(token, caminho, opcoes = {}) {
  const r = await fetch(MP_API + caminho, { ...opcoes, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opcoes.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`MP ${caminho} ${r.status}: ${(d && (d.message || d.error)) || ''}`);
  return d;
}

async function criarCobrancaPix(env, fs, lojaId, pedidoId, pedido, loja, origem) {
  const token = await tokenDaLoja(env, fs, lojaId);
  const expira = new Date(Date.now() + PIX_VALIDADE_MS);
  const wa = String(pedido.clienteWhatsapp || '').replace(/\D/g, '');
  const pag = await chamarMP(token, '/v1/payments', {
    method: 'POST',
    headers: { 'X-Idempotency-Key': pedidoId },
    body: JSON.stringify({
      transaction_amount: Math.round(pedido.totalCentavos) / 100,
      description: `Pedido #${pedido.numeroPedido} - ${String((loja && loja.nome) || 'Delivery').slice(0, 60)}`,
      payment_method_id: 'pix',
      payer: { email: `cliente${wa || 'pedido'}@pagamento.delivery-pro.app`, first_name: String(pedido.clienteNome || 'Cliente').split(/\s+/)[0].slice(0, 40) },
      external_reference: `${lojaId}:${pedidoId}`,
      notification_url: `${origem}/api/mp/webhook?loja=${encodeURIComponent(lojaId)}`,
      date_of_expiration: expira.toISOString().replace('Z', '-00:00')
    })
  });
  const dados = pag.point_of_interaction && pag.point_of_interaction.transaction_data;
  if (!dados || !dados.qr_code) throw new Error('MP sem QR Code');
  return { mpId: String(pag.id), qrCode: dados.qr_code, qrBase64: dados.qr_code_base64 || null, expiraEm: expira, status: pag.status || 'pending' };
}

// =====================================================================
// 💳 CARTÃO DE CRÉDITO ONLINE — MERCADO PAGO DA LOJA (mesma conta do Pix automático).
// O formulário do Mercado Pago (no navegador do cliente) transforma o cartão num token de uso único;
// aqui só chega esse token. A cobrança é na hora (binary_mode: aprova ou recusa, sem "em análise"
// na maioria das vezes), à vista (1x). Aprovado: o pedido vai para a cozinha já pago.
// =====================================================================
const RE_CHAVE_PUBLICA_MP = /^(APP_USR|TEST)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// 🔎 Conferência da Public Key (ao ligar o cartão): a chave tem que ser da MESMA aplicação do Access Token
// da loja. Se for de outra, o formulário do cliente gera tokens que a conta da loja não reconhece e TODA
// compra é recusada. Teste sem cobrar nada: cria um token de cartão de TESTE com a Public Key (só o token,
// nenhum pagamento) e pede esse token de volta com o Access Token da loja.
//   'ok' = confere · 'outra' = o MP diz "não encontrado" (chave de outra aplicação) · 'invalida' = o MP
//   recusa a própria chave · 'nao_confirmada' = qualquer outra resposta/falha (não bloqueia, só avisa).
const CARTAO_TESTE_MP = { card_number: '5031433215406351', security_code: '123', expiration_month: 11, expiration_year: 2030,
  cardholder: { name: 'APRO', identification: { type: 'CPF', number: '12345678909' } } };
async function conferirChavePublicaMP(accessToken, chave) {
  let idToken;
  try {
    const r = await fetch(`${MP_API}/v1/card_tokens?public_key=${encodeURIComponent(chave)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(CARTAO_TESTE_MP), signal: AbortSignal.timeout(8000) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return (r.status >= 400 && r.status < 500 && /public.?key/i.test(JSON.stringify(d))) ? 'invalida' : 'nao_confirmada';
    idToken = String((d && d.id) || '');
  } catch (_) { return 'nao_confirmada'; }
  if (!/^[A-Za-z0-9]{10,64}$/.test(idToken)) return 'nao_confirmada';
  try {
    const r = await fetch(`${MP_API}/v1/card_tokens/${idToken}`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000) });
    if (r.ok) return 'ok';
    return r.status === 404 ? 'outra' : 'nao_confirmada';
  } catch (_) { return 'nao_confirmada'; }
}
function cartaoOnlineLigado(loja, env) {
  return Boolean(env && env.MP_CHAVE && loja && loja.pixOnline === true && loja.cartaoOnline === true && RE_CHAVE_PUBLICA_MP.test(String(loja.mpPublicKey || '')));
}
const RECUSAS_CARTAO = {
  cc_rejected_bad_filled_card_number: 'Confira o número do cartão.',
  cc_rejected_bad_filled_date: 'Confira a validade do cartão.',
  cc_rejected_bad_filled_security_code: 'Confira o código de segurança (CVV) do cartão.',
  cc_rejected_bad_filled_other: 'Confira os dados do cartão.',
  cc_rejected_insufficient_amount: 'O cartão não tem limite suficiente.',
  cc_rejected_call_for_authorize: 'O banco pediu para você autorizar esta compra. Fale com o banco do cartão ou use outro cartão.',
  cc_rejected_card_disabled: 'O cartão está bloqueado ou ainda não foi ativado. Fale com o banco ou use outro cartão.',
  cc_rejected_duplicated_payment: 'Já existe um pagamento igual feito agora há pouco. Confira antes de tentar de novo.',
  cc_rejected_max_attempts: 'Muitas tentativas com este cartão. Use outro cartão ou pague com Pix.',
  cc_rejected_high_risk: 'A análise de segurança do Mercado Pago recusou o pagamento. Use outro cartão ou pague com Pix.',
  cc_rejected_blacklist: 'Este cartão não pode ser usado. Use outro cartão ou pague com Pix.',
  cc_rejected_card_type_not_allowed: 'Este tipo de cartão não é aceito. Use um cartão de crédito.'
};
function mensagemRecusaCartao(detalhe) {
  return `${RECUSAS_CARTAO[String(detalhe || '')] || 'O cartão foi recusado.'} Nada foi cobrado.`;
}
async function buscarPagamentoPorReferencia(token, ref) {
  const d = await chamarMP(token, `/v1/payments/search?external_reference=${encodeURIComponent(ref)}&sort=date_created&criteria=desc`);
  return (d && Array.isArray(d.results) && d.results[0]) || null;
}
// Devolve no cartão (total ou parte). O Mercado Pago devolve para o mesmo cartão que pagou.
async function estornarNoMP(token, mpId, centavos = null) {
  return chamarMP(token, `/v1/payments/${encodeURIComponent(mpId)}/refunds`, {
    method: 'POST',
    headers: { 'X-Idempotency-Key': `estorno-${mpId}-${centavos == null ? 'total' : centavos}` },
    body: JSON.stringify(centavos == null ? {} : { amount: Math.round(centavos) / 100 })
  });
}
async function cobrarCartao(env, fs, lojaId, pedidoId, pedido, loja, origem, c) {
  const token = await tokenDaLoja(env, fs, lojaId);
  const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
  const ref = `${lojaId}:${pedidoId}`;
  const nomes = String(pedido.clienteNome || 'Cliente').trim().split(/\s+/);
  const fone = String(pedido.clienteWhatsapp || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  const ep = pedido.enderecoPartes || {};
  const corpo = {
    transaction_amount: Math.round(pedido.totalCentavos) / 100,
    token: c.token,
    description: `Pedido #${pedido.numeroPedido} - ${String((loja && loja.nome) || 'Delivery').slice(0, 60)}`,
    installments: 1,
    payment_method_id: c.metodo,
    ...(c.emissor ? { issuer_id: Number(c.emissor) } : {}),
    payer: { email: c.email, identification: { type: c.docTipo, number: c.docNumero } },
    external_reference: ref,
    notification_url: `${origem}/api/mp/webhook?loja=${encodeURIComponent(lojaId)}`,
    binary_mode: true,
    capture: true,
    additional_info: {
      items: (pedido.itens || []).slice(0, 30).map(i => ({ id: String(i.produtoId || '').slice(0, 60), title: String(i.nome || 'Item').slice(0, 120), quantity: Number(i.quantidade) || 1, unit_price: (Number(i.unitarioCentavos) || 0) / 100 })),
      payer: { first_name: nomes[0].slice(0, 40), ...(nomes.length > 1 ? { last_name: nomes.slice(1).join(' ').slice(0, 60) } : {}),
        ...(fone.length >= 10 ? { phone: { area_code: fone.slice(0, 2), number: fone.slice(2) } } : {}) },
      ...(pedido.tipoEntrega === 'entrega' && ep.rua ? { shipments: { receiver_address: {
        street_name: String(ep.rua).slice(0, 120), street_number: String(ep.numero || 's/n').slice(0, 10),
        ...(String(ep.cep || '').replace(/\D/g, '').length === 8 ? { zip_code: String(ep.cep).replace(/\D/g, '') } : {}) } } } : {})
    }
  };
  let pag;
  try {
    pag = await chamarMP(token, '/v1/payments', {
      method: 'POST',
      headers: { 'X-Idempotency-Key': `cartao-${pedidoId}-${c.token.slice(0, 24)}`, ...(c.sessao ? { 'X-meli-session-id': c.sessao } : {}) },
      body: JSON.stringify(corpo)
    });
  } catch (err) {
    // A resposta pode ter se perdido no caminho: confere se o pagamento chegou a ser criado antes de dizer que falhou
    pag = await buscarPagamentoPorReferencia(token, ref).catch(() => null);
    if (!pag) {
      const recusouDados = / 400:/.test(String(err && err.message));
      return recusouDados ? { mensagem: 'O Mercado Pago não aceitou os dados do cartão. Confira e tente de novo. Nada foi cobrado.' } : { erro: true };
    }
  }
  const mpId = String(pag.id);
  const valorOk = Math.round(Number(pag.transaction_amount) * 100) === Math.round(Number(pedido.totalCentavos));
  if (pag.status === 'approved' && valorOk) {
    const final4 = String((pag.card && pag.card.last_four_digits) || '');
    const cartao = { mpId, bandeira: String(pag.payment_method_id || c.metodo).slice(0, 30), final: /^\d{4}$/.test(final4) ? final4 : null };
    try {
      await fs.atualizar(caminho, { status: pedido.agendadoPara ? 'agendado' : 'novo', pagoEm: new Date(), pagamentoStatus: 'aprovado', pagamentoMpId: mpId, cartao });
    } catch (err) {
      console.error('cartao gravar', err && err.message);
      await estornarNoMP(token, mpId).catch(e => console.error('cartao estorno', e && e.message));
      return { erro: true, mensagem: 'Não conseguimos registrar o pedido. A cobrança foi devolvida ao cartão. Tente de novo em instantes.' };
    }
    return { aprovado: true };
  }
  if (pag.status === 'approved') {
    await estornarNoMP(token, mpId).catch(e => console.error('cartao estorno', e && e.message));
    return { mensagem: 'O valor cobrado não bateu com o pedido e foi devolvido ao cartão. Tente de novo.' };
  }
  if (['in_process', 'pending', 'authorized'].includes(pag.status)) {
    await fs.atualizar(caminho, { cartao: { mpId, pendente: true, bandeira: String(pag.payment_method_id || c.metodo).slice(0, 30) } });
    return { pendente: true };
  }
  return { mensagem: mensagemRecusaCartao(pag.status_detail) };
}

// Confere o pagamento DIRETO no Mercado Pago (não confia no que chega de fora) e atualiza o pedido
async function sincronizarPagamento(env, fs, lojaId, mpId) {
  const token = await tokenDaLoja(env, fs, lojaId);
  const pag = await chamarMP(token, `/v1/payments/${encodeURIComponent(mpId)}`);
  const [refLoja, pedidoId] = String(pag.external_reference || '').split(':');
  if (refLoja !== lojaId || !/^[A-Za-z0-9_]{8,100}$/.test(pedidoId || '')) return { ignorado: true };
  const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
  const pedido = await fs.ler(caminho);
  if (!pedido || pedido.status !== 'aguardando_pagamento') return { pedidoId, status: pedido && pedido.status };
  // Cartão: só vale o aviso do pagamento que está no pedido (uma tentativa recusada antes, com o mesmo número de pedido, não cancela a nova)
  const doCartao = pedido.pagamentoOnline === 'cartao';
  if (doCartao && !(pedido.cartao && pedido.cartao.mpId === String(mpId))) return { pedidoId, status: pedido.status, ignorado: true };
  const valorOk = Math.round(Number(pag.transaction_amount) * 100) === Math.round(Number(pedido.totalCentavos));
  if (pag.status === 'approved' && valorOk) {
    const depois = pedido.agendadoPara ? 'agendado' : 'novo';
    await fs.atualizar(caminho, { status: depois, pagoEm: new Date(), pagamentoStatus: 'aprovado', pagamentoMpId: String(mpId),
      ...(doCartao ? { cartao: { ...pedido.cartao, pendente: false } } : {}) });
    await avisarDonoPedido(env, fs, lojaId, pedidoId, { ...pedido, status: depois, pagamentoStatus: 'aprovado' });
    return { pedidoId, status: depois, pago: true };
  }
  if (pag.status === 'approved' && !valorOk && doCartao) {
    await estornarNoMP(token, mpId).catch(e => console.error('cartao estorno', e && e.message));
    await fs.atualizar(caminho, { status: 'cancelado', motivoCancelamento: 'Valor do cartão diferente do pedido (devolvido)', canceladoEm: new Date() });
    try { await devolverPedidoCancelado(fs, lojaId, await fs.ler(`lojas/${lojaId}`), pedidoId); } catch (err) { console.error('devolver cartao', err && err.message); }
    return { pedidoId, status: 'cancelado' };
  }
  if (pag.status === 'approved' && !valorOk) {
    const pagoCentavos = Math.round(Number(pag.transaction_amount) * 100) || 0;
    if (!pedido.pixDivergente || pedido.pixDivergente.mpId !== String(mpId)) {
      await fs.atualizar(caminho, { pixDivergente: { mpId: String(mpId), pagoCentavos, esperadoCentavos: Math.round(Number(pedido.totalCentavos)) || 0, em: new Date() } });
    }
    return { pedidoId, status: 'aguardando_pagamento', divergente: true, pagoCentavos };
  }
  if (['cancelled', 'rejected', 'expired'].includes(pag.status)) {
    await fs.atualizar(caminho, { status: 'cancelado', motivoCancelamento: doCartao ? 'Pagamento no cartão recusado' : 'Pix não foi pago a tempo', canceladoEm: new Date() });
    try { await devolverPedidoCancelado(fs, lojaId, await fs.ler(`lojas/${lojaId}`), pedidoId); } catch (err) { console.error('devolver pix', err && err.message); }
    return { pedidoId, status: 'cancelado' };
  }
  return { pedidoId, status: 'aguardando_pagamento', mp: pag.status };
}

async function webhookMercadoPago(request, env, url) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT || !env.MP_CHAVE) return new Response('ok');
    const lojaId = String(url.searchParams.get('loja') || '');
    let corpo = {};
    try { corpo = await request.json(); } catch (_) {}
    const tipo = corpo.type || corpo.topic || url.searchParams.get('type') || url.searchParams.get('topic');
    const mpId = String((corpo.data && corpo.data.id) || url.searchParams.get('data.id') || url.searchParams.get('id') || '');
    if (tipo !== 'payment' || !/^\d{3,30}$/.test(mpId) || !/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) return new Response('ok');
    const fs = await firestore(env);
    await sincronizarPagamento(env, fs, lojaId, mpId);
    return new Response('ok');
  } catch (err) {
    console.error('webhookMP', err && err.stack || err);
    return new Response('erro', { status: 500 }); // o Mercado Pago tenta de novo depois
  }
}

// Botão "Já paguei" na tela do cliente (caso o aviso do Mercado Pago demore)
async function verificarPix(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT || !env.MP_CHAVE) throw new ErroPedido('Indisponível.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    // A tela do Pix confere sozinha a cada 10 s (caso o aviso do Mercado Pago atrase): limite maior aqui
    if (!dentroDoLimite(`pix:${ip}`, 90)) throw new ErroPedido('Aguarde um pouco e tente de novo.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_]{8,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, corpo.slug);
    const pedido = await fs.ler(`lojas/${lojaId}/pedidos/${pedidoId}`);
    if (!pedido) throw new ErroPedido('Pedido não encontrado.', 404);
    if (pedido.status !== 'aguardando_pagamento' || !pedido.pix || !pedido.pix.mpId) return jsonResponse({ status: pedido.status });
    return jsonResponse(await sincronizarPagamento(env, fs, lojaId, pedido.pix.mpId));
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('verificarPix', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível conferir agora.' }, 500);
  }
}

// =====================================================================
// 💠 INFINITEPAY (alternativa ao Mercado Pago, escolhida pela loja). O cliente paga Pix ou cartão
// na página da InfinitePay (não dá para pôr o formulário dentro do site) e volta para o acompanhamento.
// Nada que chega de fora é confiado: o aviso (webhook, sem assinatura) e a volta do cliente só trazem
// os números da transação; o servidor confere em /payment_check com a InfiniteTag DA LOJA e só aprova
// se pago = sim e o valor do link = total do pedido. Dinheiro cai direto na conta InfinitePay da loja.
// lojas/{id}/segredos/infinitepay = { tag, apiKey (criptografada, opcional), atualizadoEm }
// Sem a chave de API o link não vence sozinho: o pedido vence aqui em 30 min (expirarInfinitePay);
// pagamento que chegar depois fica em Exceções como "a devolver" (a InfinitePay não devolve pela API).
// =====================================================================
const IP_API = 'https://api.checkout.infinitepay.io';
const IP_VALIDADE_MS = 30 * 60 * 1000;
const IP_FOLGA_MS = 2 * 60 * 1000; // folga para o cliente que pagou no último minuto
const RE_INFINITE_TAG = /^[a-z0-9][a-z0-9_.-]{1,39}$/;
const RE_IP_API_KEY = /^inchk_[A-Za-z0-9_-]{10,200}$/;
const RE_IP_NSU = /^[A-Za-z0-9-]{6,80}$/;
const RE_IP_SLUG = /^[A-Za-z0-9_-]{3,80}$/;
const RE_IP_URL = /^https:\/\/([a-z0-9-]+\.)*infinitepay\.io\/[^\s"'<>]{1,400}$/;
function infinitePayLigado(loja, env) {
  return Boolean(env && env.MP_CHAVE && loja && loja.infinitePayOnline === true);
}
function limparTag(bruto) { return String(bruto || '').trim().replace(/^\$/, '').toLowerCase(); }
async function dadosInfinitePay(env, fs, lojaId) {
  const seg = await fs.ler(`lojas/${lojaId}/segredos/infinitepay`);
  if (!seg || !RE_INFINITE_TAG.test(String(seg.tag || ''))) throw new Error('loja sem InfinitePay');
  return { tag: seg.tag, apiKey: seg.apiKey ? await decifrarTexto(env, seg.apiKey) : null };
}
async function chamarIP(caminho, corpo, apiKey) {
  const r = await fetch(IP_API + caminho, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(apiKey ? { 'X-Api-Key': apiKey } : {}) },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(10000)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`IP ${caminho} ${r.status}: ${String((d && (d.message || d.error || d.code)) || '').slice(0, 120)}`);
  return d;
}
// Hora em Brasília no formato que a InfinitePay pede (2026-12-31T23:59:59-03:00)
function isoBrasilia(ms) { return new Date(ms - 3 * 3600000).toISOString().slice(0, 19) + '-03:00'; }
// O nome do campo com o endereço da página de pagamento não está na documentação: aceita os nomes prováveis,
// e só endereço https da própria InfinitePay
function urlDoLinkIP(d) {
  const cands = [d && d.url, d && d.link, d && d.checkout_url, d && d.payment_url, d && d.data && d.data.url, d && d.data && d.data.link];
  return cands.find(u => typeof u === 'string' && RE_IP_URL.test(u)) || null;
}
async function criarLinkInfinitePay(env, fs, lojaId, pedidoId, pedido, loja, origem, slugLoja) {
  const { tag, apiKey } = await dadosInfinitePay(env, fs, lojaId);
  const wa = String(pedido.clienteWhatsapp || '').replace(/\D/g, '');
  const agora = Date.now();
  const d = await chamarIP('/links', {
    handle: tag,
    // um item só, com o total do servidor (descontos e frete já aplicados): o valor conferido depois é este
    items: [{ quantity: 1, price: Math.round(Number(pedido.totalCentavos)), description: `Pedido #${pedido.numeroPedido} - ${String((loja && loja.nome) || 'Delivery').slice(0, 60)}` }],
    order_nsu: pedidoId,
    redirect_url: `${origem}/${slugLoja}/pedido/${pedidoId}`,
    webhook_url: `${origem}/api/ip/webhook?loja=${encodeURIComponent(lojaId)}`,
    customer: { name: String(pedido.clienteNome || 'Cliente').slice(0, 60), ...(wa.length >= 10 ? { phone_number: `+55${wa}` } : {}) },
    // com a chave de API: o link vence junto com o pedido e só aceita um pagamento
    ...(apiKey ? { options: { valid_until: isoBrasilia(agora + IP_VALIDADE_MS), single_payment: true } } : {})
  }, apiKey);
  const url = urlDoLinkIP(d);
  if (!url) throw new Error('InfinitePay sem endereço de pagamento');
  return { url, criadoEm: new Date(agora), expiraEm: new Date(agora + IP_VALIDADE_MS) };
}
function respostaInfinitePay(p) {
  const esperando = Boolean(p && p.status === 'aguardando_pagamento' && p.pagamentoOnline === 'infinitepay');
  return { aguardandoInfinitePay: esperando, infinitePayUrl: esperando && p.infinitePay && RE_IP_URL.test(String(p.infinitePay.url || '')) ? p.infinitePay.url : null };
}
// Confere UMA transação na InfinitePay e atualiza o pedido. transacao = { nsu, slug } (vêm do aviso ou da volta do cliente)
async function sincronizarInfinitePay(env, fs, lojaId, pedidoId, transacao) {
  const nsu = String((transacao && transacao.nsu) || '');
  const slug = String((transacao && transacao.slug) || '');
  if (!/^[A-Za-z0-9_]{8,100}$/.test(pedidoId) || !RE_IP_NSU.test(nsu) || !RE_IP_SLUG.test(slug)) return { ignorado: true };
  const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
  const pedido = await fs.ler(caminho);
  if (!pedido || pedido.pagamentoOnline !== 'infinitepay') return { ignorado: true };
  const ip = pedido.infinitePay || {};
  const extras = Array.isArray(ip.extras) ? ip.extras : [];
  if (ip.transactionNsu === nsu || extras.some(x => x && x.transactionNsu === nsu)) return { pedidoId, status: pedido.status, pago: pedido.pagamentoStatus === 'aprovado' };
  const { tag } = await dadosInfinitePay(env, fs, lojaId);
  const chk = await chamarIP('/payment_check', { handle: tag, order_nsu: pedidoId, transaction_nsu: nsu, slug });
  if (!(chk && chk.success === true && chk.paid === true)) return { pedidoId, status: pedido.status, pago: false };
  const valor = Math.round(Number(chk.amount));
  const metodo = chk.capture_method === 'pix' ? 'pix' : 'credito';
  const transacaoOk = { transactionNsu: nsu, slug, metodo, parcelas: Math.max(1, Math.round(Number(chk.installments) || 1)),
    pagoCentavos: Math.round(Number(chk.paid_amount)) || valor, valorCentavos: valor, em: new Date() };
  // Valor diferente do pedido (ex.: alguém criou outro link com o mesmo número de pedido): não aprova, só registra
  if (valor !== Math.round(Number(pedido.totalCentavos))) {
    if (!ip.divergente || ip.divergente.transactionNsu !== nsu) await fs.atualizar(caminho, { infinitePay: { ...ip, divergente: transacaoOk } });
    return { pedidoId, status: pedido.status, divergente: true };
  }
  if (pedido.status === 'aguardando_pagamento') {
    const depois = pedido.agendadoPara ? 'agendado' : 'novo';
    await fs.atualizar(caminho, { status: depois, pagoEm: new Date(), pagamentoStatus: 'aprovado', formaPagamento: metodo, infinitePay: { ...ip, ...transacaoOk } });
    await avisarDonoPedido(env, fs, lojaId, pedidoId, { ...pedido, status: depois, pagamentoStatus: 'aprovado' });
    return { pedidoId, status: depois, pago: true };
  }
  if (pedido.pagamentoStatus === 'aprovado') {
    // Pagou duas vezes o mesmo link (sem chave de API o link aceita mais de um pagamento): a segunda é para devolver
    if (extras.length < 5) await fs.atualizar(caminho, { infinitePay: { ...ip, extras: [...extras, transacaoOk] } });
    return { pedidoId, status: pedido.status, duplicado: true };
  }
  if (pedido.status === 'cancelado') {
    // Pagou depois que o pedido venceu ou foi cancelado: o dinheiro entrou e precisa voltar (Exceções › a devolver)
    await fs.atualizar(caminho, { pagamentoStatus: 'aprovado', formaPagamento: metodo, pagoEm: new Date(), infinitePay: { ...ip, ...transacaoOk, pagoDepoisDeCancelar: true } });
    return { pedidoId, status: 'cancelado', pagoDepoisDeCancelar: true };
  }
  return { pedidoId, status: pedido.status, ignorado: true };
}
function vencidoInfinitePay(p, agora = Date.now()) {
  const criado = Date.parse(p && p.criadoEm) || (p && p.criadoEm instanceof Date ? p.criadoEm.getTime() : 0);
  return Boolean(p && p.status === 'aguardando_pagamento' && p.pagamentoOnline === 'infinitepay' && criado && agora - criado > IP_VALIDADE_MS + IP_FOLGA_MS);
}
async function cancelarVencidoInfinitePay(fs, lojaId, pedidoId, loja) {
  const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
  const atual = await fs.ler(caminho); // lê de novo na hora: se pagou neste meio-tempo, não cancela
  if (!vencidoInfinitePay(atual)) return false;
  await fs.atualizar(caminho, { status: 'cancelado', motivoCancelamento: 'Pagamento online não foi feito a tempo', canceladoEm: new Date() });
  try { await devolverPedidoCancelado(fs, lojaId, loja || await fs.ler(`lojas/${lojaId}`), pedidoId); } catch (err) { console.error('devolver ip', err && err.message); }
  return true;
}
// Cancela os pedidos da InfinitePay desta loja abandonados há mais de 30 min (devolve estoque, cupom, cashback...)
async function expirarInfinitePay(fs, lojaId) {
  const lista = await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'status', 'aguardando_pagamento', 30);
  const vencidos = lista.filter(p => vencidoInfinitePay(p));
  if (!vencidos.length) return 0;
  const loja = await fs.ler(`lojas/${lojaId}`);
  let n = 0;
  for (const p of vencidos.slice(0, 10)) if (await cancelarVencidoInfinitePay(fs, lojaId, p.id, loja)) n++;
  return n;
}

async function webhookInfinitePay(request, env, url) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT || !env.MP_CHAVE) return new Response('ok');
    const lojaId = String(url.searchParams.get('loja') || '');
    let corpo = {};
    try { corpo = await request.json(); } catch (_) {}
    const pedidoId = String((corpo && corpo.order_nsu) || '');
    const transacao = { nsu: String((corpo && corpo.transaction_nsu) || ''), slug: String((corpo && (corpo.invoice_slug || corpo.slug)) || '') };
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId) || !/^[A-Za-z0-9_]{8,100}$/.test(pedidoId) || !RE_IP_NSU.test(transacao.nsu) || !RE_IP_SLUG.test(transacao.slug)) return new Response('ok');
    const fs = await firestore(env);
    await sincronizarInfinitePay(env, fs, lojaId, pedidoId, transacao);
    await expirarInfinitePay(fs, lojaId).catch(err => console.error('expirar ip', err && err.message));
    return new Response('ok');
  } catch (err) {
    console.error('webhookIP', err && err.stack || err);
    return new Response('erro', { status: 500 }); // a InfinitePay tenta de novo
  }
}

// A tela do cliente confere sozinha (e no botão "Já paguei"). Na volta da página da InfinitePay, ela traz
// transaction_nsu e slug no endereço: com eles o servidor confere direto na InfinitePay.
async function verificarInfinitePay(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT || !env.MP_CHAVE) throw new ErroPedido('Indisponível.', 503);
    const ipCliente = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`ipv:${ipCliente}`, 90)) throw new ErroPedido('Aguarde um pouco e tente de novo.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_]{8,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, corpo.slug);
    const pedido = await fs.ler(`lojas/${lojaId}/pedidos/${pedidoId}`);
    if (!pedido) throw new ErroPedido('Pedido não encontrado.', 404);
    if (pedido.pagamentoOnline !== 'infinitepay') return jsonResponse({ status: pedido.status });
    const transacao = { nsu: String(corpo.transactionNsu || ''), slug: String(corpo.invoiceSlug || '') };
    if (RE_IP_NSU.test(transacao.nsu) && RE_IP_SLUG.test(transacao.slug)) {
      const r = await sincronizarInfinitePay(env, fs, lojaId, pedidoId, transacao);
      if (r.pago || r.pagoDepoisDeCancelar || r.duplicado) return jsonResponse(r);
    }
    if (vencidoInfinitePay(pedido) && await cancelarVencidoInfinitePay(fs, lojaId, pedidoId)) return jsonResponse({ pedidoId, status: 'cancelado', vencido: true });
    return jsonResponse({ pedidoId, status: pedido.status, pago: pedido.pagamentoStatus === 'aprovado' });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('verificarIP', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível conferir agora.' }, 500);
  }
}

// Configuração (só o dono). Trocar ou desligar quem recebe o dinheiro pede a senha digitada há pouco (até 5 min),
// como no Mercado Pago. A loja usa UM dos dois: ligar a InfinitePay com o Mercado Pago conectado é recusado.
async function configInfinitePay(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT || !env.MP_CHAVE) throw new ErroPedido('Pagamento online indisponível no momento.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const { fs, authTime } = semSuporte(await usuarioDaEquipe(request, env, lojaId, ['dono']));
    const caminhoSeg = `lojas/${lojaId}/segredos/infinitepay`;
    if ((corpo.acao === 'salvar' || corpo.acao === 'desligar') && Date.now() / 1000 - authTime > 300) {
      throw new ErroPedido('Por segurança, confirme sua senha (ou sua conta Google) de novo para mexer na conta que recebe os pagamentos.', 428);
    }
    if (corpo.acao === 'status') {
      const [seg, loja, mp] = await Promise.all([fs.ler(caminhoSeg), fs.ler(`lojas/${lojaId}`), fs.ler(`lojas/${lojaId}/segredos/mercadopago`)]);
      return jsonResponse({ ligado: Boolean(loja && loja.infinitePayOnline), tag: (seg && seg.tag) || null, temChaveApi: Boolean(seg && seg.apiKey),
        mercadoPagoConectado: Boolean(mp && mp.token), atualizadoEm: (seg && seg.atualizadoEm) || null });
    }
    if (corpo.acao === 'salvar') {
      const mp = await fs.ler(`lojas/${lojaId}/segredos/mercadopago`);
      if (mp && mp.token) throw new ErroPedido('A loja já recebe pelo Mercado Pago. Desligue o Pix automático do Mercado Pago antes de ligar a InfinitePay.', 409);
      const tag = limparTag(corpo.tag);
      if (!RE_INFINITE_TAG.test(tag)) throw new ErroPedido('InfiniteTag inválida. Escreva a sua InfiniteTag (o nome que aparece no app da InfinitePay, com ou sem o $).');
      const chave = String(corpo.apiKey || '').trim();
      if (chave && !RE_IP_API_KEY.test(chave)) throw new ErroPedido('Chave de API inválida. Ela começa com inchk_. Se não tiver, deixe em branco.');
      const atual = await fs.ler(caminhoSeg);
      // chave em branco ao salvar de novo a MESMA tag mantém a chave guardada; trocar a tag apaga a chave antiga
      const apiKey = chave ? await cifrarTexto(env, chave) : (atual && atual.tag === tag && atual.apiKey) || null;
      await fs.gravarJuntos([{ caminho: caminhoSeg, dados: { tag, apiKey, atualizadoEm: new Date() } }]);
      await fs.atualizar(`lojas/${lojaId}`, { infinitePayOnline: true });
      cacheLojas.clear();
      return jsonResponse({ ok: true, tag, temChaveApi: Boolean(apiKey) });
    }
    if (corpo.acao === 'desligar') {
      await fs.apagar([caminhoSeg]);
      await fs.atualizar(`lojas/${lojaId}`, { infinitePayOnline: false });
      cacheLojas.clear();
      return jsonResponse({ ok: true });
    }
    throw new ErroPedido('Ação inválida.');
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('configIP', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível salvar agora.' }, 500);
  }
}

// =====================================================================
// TERMOS DE USO / PRIVACIDADE: mesma versão de js/termos.js. O aceite do
// dono fica registrado na loja (versão, data e quem aceitou).
// =====================================================================
const VERSAO_TERMOS = '2026-11-25';
async function aceitarTermos(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    if (corpo.versao !== VERSAO_TERMOS) throw new ErroPedido('Atualize a página e tente de novo.', 409);
    const lojaId = String(corpo.lojaId || '');
    const { fs, uid } = semSuporte(await usuarioDaEquipe(request, env, lojaId, ['dono']));
    await fs.atualizar(`lojas/${lojaId}`, { termosVersao: VERSAO_TERMOS, termosAceitoEm: new Date(), termosAceitoPor: uid });
    return jsonResponse({ ok: true });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('aceitarTermos', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível registrar agora.' }, 500);
  }
}

// Confere o Access Token direto no Mercado Pago antes de guardar
async function validarTokenMP(bruto) {
  const token = String(bruto || '').trim();
  if (!/^APP_USR-[A-Za-z0-9-]{20,200}$/.test(token)) {
    throw new ErroPedido(/^TEST-/.test(token) ? 'Esse é o token de TESTE. Use o "Access Token" de PRODUÇÃO (começa com APP_USR-).' : 'Token inválido. Copie o "Access Token" de produção (começa com APP_USR-).');
  }
  let eu;
  try { eu = await chamarMP(token, '/users/me'); }
  catch (_) { throw new ErroPedido('O Mercado Pago não aceitou esse token. Confira se copiou o Access Token de produção inteiro.'); }
  return { token, conta: String(eu.nickname || eu.email || eu.id || 'conta Mercado Pago').slice(0, 80), mpUserId: String(eu.id || '') };
}

// =====================================================================
// MENSALIDADES DAS LOJAS (Pix no Mercado Pago do dono do SaaS).
// O dono da loja paga pelo painel; quando o Mercado Pago confirma, a
// assinatura ganha +30 dias (somando ao que ainda falta, se renovar antes).
// cobrancasSaas/{mpId} = cobrança criada; assinaturasPagas/{mpId} = já
// aplicada (garante que um pagamento nunca vale duas vezes).
// =====================================================================
const DIAS_POR_PAGAMENTO = 30;
async function tokenDoSaas(env, fs) {
  const seg = await fs.ler('config/mercadopago');
  if (!seg || !seg.token) throw new ErroPedido('Pagamento online ainda não disponível. Fale com o suporte pelo WhatsApp.', 503);
  return decifrarTexto(env, seg.token);
}

async function pagarAssinatura(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT || !env.MP_CHAVE) throw new ErroPedido('Indisponível no momento.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const { fs } = semSuporte(await usuarioDaEquipe(request, env, lojaId, ['dono']));
    const tokenSaas = await tokenDoSaas(env, fs);

    if (corpo.acao === 'verificar') {
      const mpId = String(corpo.mpId || '');
      if (!/^\d{3,30}$/.test(mpId)) throw new ErroPedido('Cobrança inválida.');
      const cob = await fs.ler(`cobrancasSaas/${mpId}`);
      if (!cob || cob.lojaId !== lojaId) throw new ErroPedido('Cobrança não encontrada.', 404);
      return jsonResponse(await aplicarPagamentoSaas(env, fs, mpId, tokenSaas));
    }

    const plano = ['essencial', 'pro'].includes(corpo.plano) ? corpo.plano : null;
    if (!plano) throw new ErroPedido('Escolha o plano.');
    const [cfg, loja] = await Promise.all([fs.ler('config/saas'), fs.ler(`lojas/${lojaId}`)]);
    const valorCentavos = Number(plano === 'pro' ? cfg && cfg.precoProCentavos : cfg && cfg.precoEssencialCentavos) || 0;
    if (valorCentavos < 100) throw new ErroPedido('O preço deste plano ainda não foi definido. Fale com o suporte.');
    if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
    const usuarioEmail = await emailDoUsuario(request, env);
    const expiraEm = new Date(Date.now() + COBRANCA_SAAS_VALIDADE_MS);
    const ref = `assinatura:${lojaId}:${plano}:${crypto.randomUUID()}`;
    const origem = new URL(request.url).origin;
    const pag = await chamarMP(tokenSaas, '/v1/payments', {
      method: 'POST',
      headers: { 'X-Idempotency-Key': ref },
      body: JSON.stringify({
        transaction_amount: valorCentavos / 100,
        description: `RH Delivery - plano ${plano === 'pro' ? 'Pro' : 'Essencial'} (30 dias) - ${String(loja.nome || lojaId).slice(0, 50)}`,
        payment_method_id: 'pix',
        payer: { email: usuarioEmail || `loja-${lojaId.toLowerCase()}@pagamento.delivery-pro.app` },
        external_reference: ref,
        notification_url: `${origem}/api/mp/webhook-saas`,
        date_of_expiration: expiraEm.toISOString().replace('Z', '-00:00')
      })
    });
    const dados = pag.point_of_interaction && pag.point_of_interaction.transaction_data;
    if (!dados || !dados.qr_code) throw new Error('MP sem QR Code');
    const mpId = String(pag.id);
    await fs.gravarJuntos([{ caminho: `cobrancasSaas/${mpId}`, dados: { lojaId, lojaNome: loja.nome || null, plano, valorCentavos, ref, status: 'pendente', criadoEm: new Date(), expiraEm } }]);
    return jsonResponse({ mpId, qrCode: dados.qr_code, qrBase64: dados.qr_code_base64 || null, valorCentavos, plano, expiraEm: expiraEm.toISOString() });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('pagarAssinatura', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível gerar o Pix agora. Tente de novo em instantes.' }, 500);
  }
}

async function emailDoUsuario(request, env) {
  try {
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const t = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const u = await verificarTokenFirebase(t, conta.project_id);
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email || '') ? u.email : null;
  } catch (_) { return null; }
}

// Fim do período que a loja já tem (teste grátis ou pago). É daqui que os 30 dias novos somam:
// assinar ainda no teste NÃO perde os dias grátis que faltam, como a tela promete.
function fimVigenteAssinaturaMs(loja) {
  if (!loja) return null;
  if (loja.plano === 'teste') return emMs(loja.trialAte);
  if (['essencial', 'pro'].includes(loja.plano)) return emMs(loja.pagoAte);
  if (loja.plano === 'bloqueada') return loja.planoAntesDoBloqueio === 'teste' ? emMs(loja.trialAte) : emMs(loja.pagoAte);
  return null;
}
// O que muda na loja quando um pagamento de `dias` do plano `planoPago` é confirmado.
// Downgrade (Pro vigente pagando Essencial, ou Essencial assinado ainda no teste grátis, que tem
// os recursos do Pro): o plano de agora continua até o fim do período já pago/grátis e o Essencial
// só começa no próximo ciclo (planoPendente/planoPendenteEm). Upgrade e renovação valem na hora.
function calcularPagamentoAssinatura(loja, planoPago, agora = Date.now(), dias = DIAS_POR_PAGAMENTO) {
  loja = loja || {};
  const fimAtual = fimVigenteAssinaturaMs(loja);
  const base = Math.max(agora, fimAtual || 0);
  const pagoAte = new Date(base + dias * DIA_MS);
  const pendenteEmAtual = emMs(loja.planoPendenteEm);
  const pendenteVencido = ['essencial', 'pro'].includes(loja.planoPendente) && pendenteEmAtual && pendenteEmAtual <= agora;
  const atual = pendenteVencido ? loja.planoPendente : loja.plano;
  if (planoPago === 'essencial' && atual === 'pro' && fimAtual > agora) {
    // Já tinha downgrade agendado: a data da troca continua a mesma, só o fim total anda.
    const trocaEm = loja.planoPendente === 'essencial' && pendenteEmAtual > agora ? pendenteEmAtual : fimAtual;
    return { plano: 'pro', pagoAte, planoPendente: 'essencial', planoPendenteEm: new Date(trocaEm), downgradeAgendado: true };
  }
  if (planoPago === 'essencial' && atual === 'teste' && fimAtual > agora) {
    return { plano: 'teste', pagoAte, planoPendente: 'essencial', planoPendenteEm: new Date(fimAtual), downgradeAgendado: true };
  }
  return { plano: planoPago, pagoAte, planoPendente: null, planoPendenteEm: null, downgradeAgendado: false };
}
// Estorno da mensalidade: tira o prazo que aquele pagamento deu. Se nada mudou depois dele,
// volta exatamente como estava antes (plano, vencimento e troca agendada); se já houve outro
// pagamento depois, só subtrai os dias e cancela a troca agendada se o período dela sumiu.
function calcularRevogacaoAssinatura(loja, aplicado, agora = Date.now(), dias = DIAS_POR_PAGAMENTO) {
  loja = loja || {};
  if (aplicado && aplicado.pagoAteDepoisMs && emMs(loja.pagoAte) === Number(aplicado.pagoAteDepoisMs)
      && (loja.plano || null) === (aplicado.planoDepois || null)) {
    return {
      plano: aplicado.planoAntes || null,
      pagoAte: aplicado.pagoAteAntesMs ? new Date(Number(aplicado.pagoAteAntesMs)) : null,
      trialAte: aplicado.trialAteAntesMs ? new Date(Number(aplicado.trialAteAntesMs)) : (loja.trialAte ? new Date(emMs(loja.trialAte)) : null),
      planoPendente: aplicado.planoPendenteAntes || null,
      planoPendenteEm: aplicado.planoPendenteEmAntesMs ? new Date(Number(aplicado.planoPendenteEmAntesMs)) : null
    };
  }
  const novoFim = (emMs(loja.pagoAte) || agora) - dias * DIA_MS;
  const dados = { pagoAte: new Date(novoFim) };
  const pendenteEm = emMs(loja.planoPendenteEm);
  if (loja.planoPendente && pendenteEm && pendenteEm >= novoFim) { dados.planoPendente = null; dados.planoPendenteEm = null; }
  return dados;
}
const COBRANCA_SAAS_VALIDADE_MS = 24 * 60 * 60 * 1000;
function cobrancaSaasExpirada(cob, agora = Date.now()) {
  const expira = emMs(cob && cob.expiraEm) || (emMs(cob && cob.criadoEm) ? emMs(cob.criadoEm) + COBRANCA_SAAS_VALIDADE_MS : null);
  return Boolean(expira && expira <= agora);
}

// Confere no Mercado Pago e, se pago (valor certo), estende a assinatura UMA vez.
// Se o Mercado Pago estornou/contestou, revoga o prazo daquele pagamento (também uma vez só).
async function aplicarPagamentoSaas(env, fs, mpId, tokenSaas) {
  const pag = await chamarMP(tokenSaas || await tokenDoSaas(env, fs), `/v1/payments/${encodeURIComponent(mpId)}`);
  const cob = await fs.ler(`cobrancasSaas/${mpId}`);
  if (!cob || pag.external_reference !== cob.ref) return { ignorado: true };
  const valorOk = Math.round(Number(pag.transaction_amount) * 100) === Math.round(Number(cob.valorCentavos));
  const devolvidoCentavos = Math.round(Number(pag.transaction_amount_refunded || 0) * 100);
  const estornadoTotal = ['refunded', 'charged_back'].includes(pag.status)
    || (devolvidoCentavos > 0 && devolvidoCentavos >= Math.round(Number(cob.valorCentavos)));
  if (estornadoTotal) return revogarPagamentoSaas(fs, mpId, cob);
  if (cob.status === 'estornado') return { pago: false, status: 'estornado' };
  if (devolvidoCentavos > 0 && ['aprovado', 'estorno_parcial'].includes(cob.status)) {
    // Estorno parcial: o prazo continua (não foi devolvido tudo), mas fica registrado para o Master ver.
    if (cob.status !== 'estorno_parcial') await fs.atualizar(`cobrancasSaas/${mpId}`, { status: 'estorno_parcial', estornadoCentavos: devolvidoCentavos });
    return { pago: true, status: 'estorno_parcial' };
  }
  if (pag.status === 'approved' && valorOk && devolvidoCentavos === 0) {
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      if (await fs.ler(`assinaturasPagas/${mpId}`)) {
        await fs.atualizar(`cobrancasSaas/${mpId}`, { status: 'aprovado', pagoEm: cob.pagoEm ? new Date(emMs(cob.pagoEm)) : new Date() });
        return { pago: true, jaAplicado: true };
      }
      const lida = await fs.lerComVersao(`lojas/${cob.lojaId}`);
      const loja = lida ? lida.dados : null;
      const agora = Date.now();
      const calc = calcularPagamentoAssinatura(loja, cob.plano, agora);
      const { downgradeAgendado, ...dadosLoja } = calc;
      if (loja && loja.plano === 'bloqueada') { dadosLoja.planoAntesDoBloqueio = null; dadosLoja.bloqueadaEm = null; }
      // Foto de como estava, para o estorno conseguir voltar atrás sem tirar prazo de outro pagamento.
      const aplicado = {
        lojaId: cob.lojaId, plano: cob.plano, valorCentavos: cob.valorCentavos,
        planoAntes: (loja && loja.plano) || null, pagoAteAntesMs: emMs(loja && loja.pagoAte),
        trialAteAntesMs: emMs(loja && loja.trialAte),
        planoPendenteAntes: (loja && loja.planoPendente) || null, planoPendenteEmAntesMs: emMs(loja && loja.planoPendenteEm),
        planoDepois: dadosLoja.plano, pagoAteDepoisMs: dadosLoja.pagoAte.getTime(),
        planoPendenteDepois: dadosLoja.planoPendente, planoPendenteEmDepoisMs: dadosLoja.planoPendenteEm ? dadosLoja.planoPendenteEm.getTime() : null
      };
      // Marcador de idempotência + loja gravados juntos, só se ninguém mexeu na loja no meio:
      // dois avisos do mesmo pagamento (ou dois pagamentos ao mesmo tempo) não somam em dobro nem se apagam.
      const gravou = lida
        ? await fs.gravarJuntos([
            { caminho: `assinaturasPagas/${mpId}`, dados: aplicado, novo: true, horaServidor: ['aplicadoEm'] },
            { caminho: `lojas/${cob.lojaId}`, dados: dadosLoja, mascara: true, versao: lida.versao }
          ])
        : await fs.criarSeNaoExiste(`assinaturasPagas/${mpId}`, aplicado, ['aplicadoEm']);
      if (!gravou) continue;
      if (!lida) await fs.atualizar(`lojas/${cob.lojaId}`, dadosLoja);
      try { await aplicarLimites(fs, cob.lojaId, { ...(loja || {}), ...dadosLoja }); } catch (err) { console.error('limites', err && err.message); }
      cacheLojas.clear();
      await fs.atualizar(`cobrancasSaas/${mpId}`, { status: 'aprovado', pagoEm: new Date() });
      return { pago: true, downgradeAgendado, planoPendenteEm: dadosLoja.planoPendenteEm ? dadosLoja.planoPendenteEm.toISOString() : null, pagoAte: dadosLoja.pagoAte.toISOString() };
    }
    throw new Error('assinatura: conflito ao aplicar pagamento');
  }
  if (pag.status === 'approved' && (!valorOk || devolvidoCentavos > 0)) {
    // Pagou valor diferente (ou já voltou parte antes de aplicar): não libera prazo e não fica "aguardando".
    await fs.atualizar(`cobrancasSaas/${mpId}`, { status: 'divergente' });
    return { pago: false, status: 'divergente' };
  }
  if (['cancelled', 'rejected', 'expired'].includes(pag.status)) {
    await fs.atualizar(`cobrancasSaas/${mpId}`, { status: pag.status === 'rejected' ? 'recusado' : 'expirado' });
    return { pago: false, status: 'expirado' };
  }
  if (cobrancaSaasExpirada(cob)) {
    await fs.atualizar(`cobrancasSaas/${mpId}`, { status: 'expirado' });
    return { pago: false, status: 'expirado' };
  }
  return { pago: false, status: 'pendente' };
}

// Estorno/contestação no Mercado Pago: revoga o prazo daquele pagamento, uma vez só
// (marcador assinaturasEstornadas/{mpId} gravado junto com a loja, na mesma gravação).
async function revogarPagamentoSaas(fs, mpId, cob) {
  const aplicado = await fs.ler(`assinaturasPagas/${mpId}`);
  if (!aplicado) {
    // Nunca chegou a liberar prazo (estornou antes de aplicar): só marca a cobrança.
    if (cob.status !== 'estornado') await fs.atualizar(`cobrancasSaas/${mpId}`, { status: 'estornado', estornadoEm: new Date() });
    return { pago: false, status: 'estornado', revogado: false };
  }
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    if (await fs.ler(`assinaturasEstornadas/${mpId}`)) return { pago: false, status: 'estornado', jaRevogado: true };
    const lida = await fs.lerComVersao(`lojas/${cob.lojaId}`);
    const loja = lida ? lida.dados : null;
    const dadosLoja = calcularRevogacaoAssinatura(loja, aplicado);
    const gravou = await fs.gravarJuntos([
      { caminho: `assinaturasEstornadas/${mpId}`, dados: { lojaId: cob.lojaId, plano: cob.plano, valorCentavos: cob.valorCentavos }, novo: true, horaServidor: ['estornadoEm'] },
      ...(lida ? [{ caminho: `lojas/${cob.lojaId}`, dados: dadosLoja, mascara: true, versao: lida.versao }] : []),
      { caminho: `cobrancasSaas/${mpId}`, dados: { status: 'estornado', estornadoEm: new Date() }, mascara: true }
    ]);
    if (!gravou) continue;
    try { await aplicarLimites(fs, cob.lojaId, { ...(loja || {}), ...dadosLoja }); } catch (err) { console.error('limites', err && err.message); }
    cacheLojas.clear();
    return { pago: false, status: 'estornado', revogado: true };
  }
  throw new Error('assinatura: conflito ao revogar estorno');
}

// Troca de plano agendada que chegou a hora: grava o plano novo na loja (as regras do Firestore
// leem loja.plano direto). Roda na tarefa diária; antes disso, temPro/statusAssinatura já contam
// pela data, então a loja não ganha nem perde recurso no meio do caminho.
async function aplicarPlanosPendentes(env) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) return { trocadas: 0 };
  const fs = await firestore(env);
  const agora = Date.now();
  let trocadas = 0;
  for (const loja of await fs.listar('lojas')) {
    const em = emMs(loja.planoPendenteEm);
    if (!['essencial', 'pro'].includes(loja.planoPendente) || !em || em > agora || loja.plano === 'bloqueada') continue;
    await fs.atualizar(`lojas/${loja.id}`, { plano: loja.planoPendente, planoPendente: null, planoPendenteEm: null });
    try { await aplicarLimites(fs, loja.id, { ...loja, plano: loja.planoPendente, planoPendente: null, planoPendenteEm: null }); } catch (err) { console.error('limites', err && err.message); }
    trocadas++;
  }
  if (trocadas) cacheLojas.clear();
  return { trocadas };
}

async function webhookSaas(request, env, url) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT || !env.MP_CHAVE) return new Response('ok');
    let corpo = {};
    try { corpo = await request.json(); } catch (_) {}
    const tipo = corpo.type || corpo.topic || url.searchParams.get('type') || url.searchParams.get('topic');
    const mpId = String((corpo.data && corpo.data.id) || url.searchParams.get('data.id') || url.searchParams.get('id') || '');
    if (tipo !== 'payment' || !/^\d{3,30}$/.test(mpId)) return new Response('ok');
    const fs = await firestore(env);
    await aplicarPagamentoSaas(env, fs, mpId);
    return new Response('ok');
  } catch (err) {
    if (err instanceof ErroPedido) return new Response('ok');
    console.error('webhookSaas', err && err.stack || err);
    return new Response('erro', { status: 500 });
  }
}

// =====================================================================
// 🧾 CONTAS A PAGAR: pagar/cancelar pelo servidor (antes era direto do navegador).
// Motivo: duas telas pagando a mesma conta não podem lançar a despesa duas vezes
// na gaveta, baixa parcial precisa guardar o saldo e o histórico (quem/quando/
// forma), e a despesa do caixa precisa de um lançamento identificável
// (movimentos[].pagamentoId + contaPagarId) para o fluxo não contar em dobro.
// A gravação é uma só (conta + despesa do turno), com a "versão" dos dois
// documentos: se outra tela gravou no meio, esta relê e decide de novo.
// =====================================================================
const ORIGENS_CONTA = ['gaveta', 'banco', 'cofre', 'outro'];
function hojeNaLojaSrv(fuso = 'America/Sao_Paulo', agora = new Date()) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora); }
  catch (_) { return agora.toISOString().slice(0, 10); }
}
// Pagamentos já registrados de uma conta (conta antiga, de antes do histórico, vira um pagamento só)
function pagamentosDaConta(c) {
  if (Array.isArray(c.pagamentos) && c.pagamentos.length) return c.pagamentos;
  if (c.status === 'paga' && c.pagaEm) return [{ pagamentoId: null, valorCentavos: Number(c.pagaValorCentavos || c.valorCentavos) || 0, pagaEm: c.pagaEm, pagoDe: c.pagoDe || null, formaPagamento: c.formaPagamento || null, pagoTurnoId: c.pagoTurnoId || null }];
  return [];
}
const pagoDaContaCentavos = (c) => pagamentosDaConta(c).reduce((a, p) => a + (Number(p.valorCentavos) || 0), 0);
const saldoDaContaCentavos = (c) => Math.max(0, (Number(c.valorCentavos) || 0) - pagoDaContaCentavos(c));

async function contasPagarApi(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível no momento.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const ctx = semSuporte(await usuarioDaEquipe(request, env, lojaId, ['dono']));
    const fs = ctx.fs;
    const loja = await fs.ler(`lojas/${lojaId}`);
    if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
    if (!temPro(loja)) throw new ErroPedido(MSG_PRO, 403);
    const contaId = String(corpo.contaId || '');
    if (!/^[A-Za-z0-9_-]{2,80}$/.test(contaId)) throw new ErroPedido('Conta inválida.');
    const caminhoConta = `lojas/${lojaId}/contas_pagar/${contaId}`;
    const hoje = hojeNaLojaSrv(loja.fusoHorario || 'America/Sao_Paulo');

    if (corpo.acao === 'cancelar') {
      for (let tentativa = 0; tentativa < 4; tentativa++) {
        const lida = await fs.lerComVersao(caminhoConta);
        if (!lida) throw new ErroPedido('Conta não encontrada.', 404);
        const c = lida.dados;
        if (c.status === 'cancelada') return jsonResponse({ ok: true, jaCancelada: true });
        if (c.status === 'paga') throw new ErroPedido('Esta conta já está paga. O histórico dela fica guardado.', 409);
        // Baixas parciais já feitas NÃO somem: o histórico continua na conta cancelada.
        const gravou = await fs.gravarJuntos([{ caminho: caminhoConta, mascara: true, versao: lida.versao, dados: {
          status: 'cancelada', canceladaEm: hoje, canceladaPor: ctx.uid, canceladaPorNome: ctx.nome || null, atualizadoEm: new Date()
        } }]);
        if (gravou) return jsonResponse({ ok: true, pagamentos: pagamentosDaConta(c).length });
      }
      throw new ErroPedido('Alguém mexeu nesta conta agora há pouco. Atualize a tela e tente de novo.', 409);
    }

    if (corpo.acao !== 'pagar') throw new ErroPedido('Ação inválida.');
    const pagamentoId = String(corpo.pagamentoId || '');
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(pagamentoId)) throw new ErroPedido('Pagamento inválido. Feche a janela e tente de novo.');
    const origem = ORIGENS_CONTA.includes(corpo.origem) ? corpo.origem : null;
    if (!origem) throw new ErroPedido('Escolha de onde saiu o dinheiro.');
    const valor = Math.round(Number(corpo.valorCentavos));
    if (!Number.isInteger(valor) || valor <= 0 || valor > 100000000) throw new ErroPedido('Digite o valor pago.');
    const pagaEm = origem === 'gaveta' ? hoje : String(corpo.pagaEm || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pagaEm) || pagaEm > hoje) throw new ErroPedido('Escolha o dia do pagamento (hoje ou antes).');
    const forma = origem === 'banco' ? String(corpo.formaPagamento || 'Pix').slice(0, 30) : origem === 'outro' ? 'Outro' : 'Dinheiro';
    const turnoId = origem === 'gaveta' ? String(corpo.turnoId || '') : null;
    if (origem === 'gaveta' && !/^[A-Za-z0-9_-]{2,80}$/.test(turnoId)) throw new ErroPedido('Nenhum caixa aberto. Abra o caixa ou escolha outra opção.');
    const quitar = corpo.quitar === true; // pagou menos e é o valor final (desconto), não é baixa parcial

    for (let tentativa = 0; tentativa < 5; tentativa++) {
      const lida = await fs.lerComVersao(caminhoConta);
      if (!lida) throw new ErroPedido('Conta não encontrada.', 404);
      const c = lida.dados;
      const anteriores = pagamentosDaConta(c);
      // Mesma janela tentando de novo (internet caiu, clicou duas vezes): já está registrado, não dobra.
      if (anteriores.some(p => p.pagamentoId === pagamentoId)) {
        return jsonResponse({ ok: true, jaRegistrado: true, status: c.status, saldoCentavos: saldoDaContaCentavos(c), pagoCentavos: pagoDaContaCentavos(c) });
      }
      if (c.status === 'paga') throw new ErroPedido('Esta conta já foi paga (talvez em outra tela). Atualize a lista para ver.', 409);
      if (c.status === 'cancelada') throw new ErroPedido('Esta conta foi cancelada.', 409);
      const saldoAntes = saldoDaContaCentavos(c);
      if (saldoAntes <= 0) throw new ErroPedido('Esta conta já foi paga (talvez em outra tela). Atualize a lista para ver.', 409);
      const pagamento = {
        pagamentoId, valorCentavos: valor, pagaEm, pagoDe: origem, formaPagamento: forma,
        pagoTurnoId: turnoId, pagoPor: ctx.uid, pagoPorNome: ctx.nome || null, em: new Date()
      };
      const pagamentos = [...anteriores, pagamento];
      const pagoTotal = pagoDaContaCentavos(c) + valor;
      const saldoDepois = Math.max(0, (Number(c.valorCentavos) || 0) - pagoTotal);
      const quitada = saldoDepois === 0 || quitar;
      const dadosConta = {
        pagamentos, pagoCentavos: pagoTotal, saldoCentavos: quitada ? 0 : saldoDepois,
        status: quitada ? 'paga' : 'aberta', atualizadoEm: new Date(),
        // Campos de sempre (fluxo/mural antigos leem daqui): última baixa que quitou a conta
        ...(quitada ? {
          pagaEm, pagaValorCentavos: pagoTotal, formaPagamento: forma, pagoDe: origem, pagoTurnoId: turnoId,
          pagoPor: ctx.uid, pagoPorNome: ctx.nome || null,
          ...(saldoDepois > 0 ? { descontoCentavos: saldoDepois } : {})
        } : {})
      };
      const escritas = [{ caminho: caminhoConta, dados: dadosConta, mascara: true, versao: lida.versao }];
      if (origem === 'gaveta') {
        const turnoLido = await fs.lerComVersao(`lojas/${lojaId}/turnos/${turnoId}`);
        if (!turnoLido || turnoLido.dados.status !== 'aberto') throw new ErroPedido('Este caixa não está mais aberto. Escolha outro caixa ou outra opção.', 409);
        const movimentos = Array.isArray(turnoLido.dados.movimentos) ? turnoLido.dados.movimentos : [];
        // Lançamento identificável: pagamentoId é a chave de idempotência (a mesma da conta);
        // contaPagarId liga a despesa à conta. O fluxo usa isso para não contar a mesma saída duas vezes.
        if (!movimentos.some(m => m && m.pagamentoId === pagamentoId)) {
          escritas.push({ caminho: `lojas/${lojaId}/turnos/${turnoId}`, mascara: true, versao: turnoLido.versao, dados: {
            movimentos: [...movimentos, {
              tipo: 'despesa', valorCentavos: valor, descricao: `Conta: ${c.descricao || ''}`.slice(0, 80),
              em: new Date(), por: ctx.uid, origem: 'gaveta', contaPagarId: contaId, pagamentoId
            }]
          } });
        }
      }
      // Tudo ou nada, só se ninguém mexeu na conta (nem no caixa) desde a leitura.
      if (await fs.gravarJuntos(escritas)) {
        return jsonResponse({ ok: true, status: dadosConta.status, quitada, pagoCentavos: pagoTotal, saldoCentavos: dadosConta.saldoCentavos, pagamentoId });
      }
      // Conflito: outra tela gravou no meio. Relê e decide de novo (paga → aviso; parcial → saldo novo).
    }
    throw new ErroPedido('Alguém mexeu nesta conta agora há pouco. Atualize a tela e tente de novo.', 409);
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('contasPagarApi', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível registrar o pagamento agora. Confira a internet e tente de novo.' }, 500);
  }
}

// Painel do dono: conectar / ver / desligar o Mercado Pago da loja
async function configMercadoPago(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT || !env.MP_CHAVE) throw new ErroPedido('Pix automático indisponível no momento.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const { fs, authTime } = semSuporte(await usuarioDaEquipe(request, env, lojaId, ['dono']));
    const caminhoSeg = `lojas/${lojaId}/segredos/mercadopago`;
    // Antigolpe: trocar ou desligar a conta que recebe o Pix só com a senha digitada há pouco (até 5 min).
    // Assim, quem pegar o celular já logado (ou uma sessão roubada) não consegue desviar o dinheiro.
    if ((corpo.acao === 'salvar' || corpo.acao === 'desligar') && Date.now() / 1000 - authTime > 300) {
      throw new ErroPedido('Por segurança, confirme sua senha (ou sua conta Google) de novo para mexer na conta que recebe o Pix.', 428);
    }
    if (corpo.acao === 'status') {
      const [seg, loja] = await Promise.all([fs.ler(caminhoSeg), fs.ler(`lojas/${lojaId}`)]);
      return jsonResponse({ conectado: Boolean(seg && seg.token), conta: (seg && seg.conta) || null, atualizadoEm: (seg && seg.atualizadoEm) || null,
        cartaoOnline: Boolean(loja && loja.cartaoOnline), chavePublica: (loja && loja.mpPublicKey) || null });
    }
    // 💳 Cartão online: liga/desliga e guarda a chave pública (Public Key) da MESMA conta do Access Token.
    // A chave pública não é segredo (vai para a página do cliente). Não precisa da senha: ela não muda quem recebe.
    if (corpo.acao === 'cartao') {
      const seg = await fs.ler(caminhoSeg);
      if (!seg || !seg.token) throw new ErroPedido('Conecte o Mercado Pago (Pix automático) antes de ligar o cartão.', 409);
      const ativo = corpo.ativo === true;
      const chave = String(corpo.chavePublica || '').trim();
      if (ativo && !RE_CHAVE_PUBLICA_MP.test(chave)) throw new ErroPedido('Chave pública inválida. Copie a "Public Key" da mesma aplicação do Access Token (começa com APP_USR-).');
      // O Access Token conectado é sempre de PRODUÇÃO (APP_USR-), então uma chave TEST- nunca confere.
      if (ativo && /^TEST-/.test(chave)) throw new ErroPedido('Essa é a Public Key de TESTE. Use a Public Key de PRODUÇÃO (começa com APP_USR-), da mesma aplicação do Access Token.');
      let conferencia = null;
      if (ativo) {
        conferencia = await conferirChavePublicaMP(await decifrarTexto(env, seg.token), chave);
        if (conferencia === 'outra') throw new ErroPedido('Essa Public Key é de outra aplicação do Mercado Pago, e com ela toda compra no cartão seria recusada. No Mercado Pago, abra a MESMA aplicação do Access Token conectado aqui e copie a Public Key de lá.', 409);
        if (conferencia === 'invalida') throw new ErroPedido('O Mercado Pago não reconheceu essa Public Key. Copie de novo, inteira, das Credenciais de produção da mesma aplicação do Access Token.');
      }
      await fs.atualizar(`lojas/${lojaId}`, ativo ? { cartaoOnline: true, mpPublicKey: chave } : { cartaoOnline: false });
      cacheLojas.clear();
      return jsonResponse({ ok: true, cartaoOnline: ativo, chaveConferida: ativo ? conferencia === 'ok' : null });
    }
    if (corpo.acao === 'desligar') {
      await fs.apagar([caminhoSeg]);
      await fs.atualizar(`lojas/${lojaId}`, { pixOnline: false, cartaoOnline: false });
      cacheLojas.clear();
      return jsonResponse({ ok: true });
    }
    if (corpo.acao === 'salvar') {
      const lojaAgora = await fs.ler(`lojas/${lojaId}`);
      if (lojaAgora && lojaAgora.infinitePayOnline) throw new ErroPedido('A loja já recebe pela InfinitePay. Desligue a InfinitePay antes de conectar o Mercado Pago.', 409);
      const { token, conta, mpUserId } = await validarTokenMP(corpo.token);
      await fs.gravarJuntos([{ caminho: caminhoSeg, dados: { token: await cifrarTexto(env, token), conta, mpUserId, atualizadoEm: new Date() } }]);
      await fs.atualizar(`lojas/${lojaId}`, { pixOnline: true });
      cacheLojas.clear();
      return jsonResponse({ ok: true, conta });
    }
    throw new ErroPedido('Ação inválida.');
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('configMP', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível salvar agora.' }, 500);
  }
}

// =====================================================================
// ANTI-TROTE: Cloudflare Turnstile (invisível na maioria das vezes)
// =====================================================================
async function turnstileValido(env, token, ip) {
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  try {
    const form = new FormData();
    form.append('secret', env.TURNSTILE_SECRET);
    form.append('response', token);
    if (ip && ip !== 'local') form.append('remoteip', ip);
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const d = await r.json();
    return d.success === true;
  } catch (err) {
    console.error('turnstile', err && err.message);
    return true; // serviço fora do ar: não trava as vendas da loja
  }
}

// v321: permissões por pessoa (genéricas por função). Mesma regra do app (js/frete.js).
const PERMISSOES_EQUIPE_SRV = ['produtos', 'caixa', 'financeiro', 'estoque', 'relatorios'];
function permissoesPadraoSrv(papel, gerente = false) {
  if (papel === 'dono') return { produtos: true, caixa: true, financeiro: true, estoque: true, relatorios: true };
  if (papel === 'balcao') return { produtos: false, caixa: true, financeiro: Boolean(gerente), estoque: true, relatorios: Boolean(gerente) };
  return { produtos: false, caixa: false, financeiro: false, estoque: false, relatorios: false };
}
function permissoesDaPessoaSrv(p) {
  const base = permissoesPadraoSrv(p && (p.papel || 'balcao'), p && p.gerente);
  const g = p && p.permissoes && typeof p.permissoes === 'object' ? p.permissoes : {};
  const out = {};
  for (const k of PERMISSOES_EQUIPE_SRV) out[k] = typeof g[k] === 'boolean' ? g[k] : base[k];
  if (p && p.papel === 'dono') for (const k of PERMISSOES_EQUIPE_SRV) out[k] = true;
  return out;
}
const sanitizarPermissoesSrv = (v, papel, gerente = false) => {
  const base = permissoesPadraoSrv(papel, gerente); const out = {};
  for (const k of PERMISSOES_EQUIPE_SRV) out[k] = v && typeof v[k] === 'boolean' ? v[k] : base[k];
  return out;
};
const MSG_DESATIVADO = '🔒 Seu acesso a esta loja está desativado no momento. Fale com o dono da loja para reativar.';

// Login da equipe (token Firebase) + papel na loja
async function usuarioDaEquipe(request, env, lojaId, papeis) {
  const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  let usuario;
  try { usuario = await verificarTokenFirebase(token, conta.project_id); }
  catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo.', 401); }
  if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
  const fs = await firestore(env);
  const eu = await fs.ler(`lojas/${lojaId}/equipe/${usuario.sub}`);
  const papel = eu ? (eu.papel || 'balcao') : null; // conta sem papel = balcão (igual às regras do Firestore)
  if (!eu || (papeis && !papeis.includes(papel))) throw new ErroPedido('Sem permissão nesta loja.', 403);
  if (eu.desativado === true && papel !== 'dono') throw new ErroPedido(MSG_DESATIVADO, 403);
  if (eu.foraDoLimite === true && papel !== 'dono') throw new ErroPedido(MSG_LIMITE, 403);
  return { fs, uid: usuario.sub, papel, permissoes: permissoesDaPessoaSrv(eu), gerente: papel === 'balcao' && eu.gerente === true, nome: String(eu.nome || '').slice(0, 60), authTime: Number(usuario.auth_time) || 0, suporte: eu.suporte === true,
    saidaCaixaAteMs: Number(eu.saidaCaixaLiberadaAteMs) || 0 };
}
// 🔒 Operador do caixa (pedido do dono, 21/12/2026): balcão que não é gerente, com "Balcão entra direto no Modo Caixa" ligado
// (padrão), só usa o fluxo do caixa. Relatórios, configurações, gestão, estoque manual e carrinhos abandonados voltam 403,
// mesmo chamando o servidor direto. O gerente ou o dono liberam a saída com o PIN (/api/pdv liberarSaidaCaixa): vale 4 horas.
const MSG_SO_CAIXA = '🔒 Operador do caixa: esta área é do gerente ou do dono. Peça para o gerente liberar a saída do Modo Caixa.';
const SAIDA_CAIXA_HORAS = 4;
function travadoNoCaixa(ctx, loja) {
  return Boolean(ctx && ctx.papel === 'balcao' && !ctx.gerente && (!loja || loja.balcaoAbreNoCaixa !== false) && !(Number(ctx.saidaCaixaAteMs) > Date.now()));
}
function exigirForaDoCaixa(ctx, loja) { if (travadoNoCaixa(ctx, loja)) throw new ErroPedido(MSG_SO_CAIXA, 403); }
// 🆘 Suporte remoto: coisas que o suporte NÃO faz, mesmo entrando como dono (equipe, Pix, assinatura, termos, PIN)
const MSG_SUPORTE_BLOQUEADO = '🔒 O suporte não pode fazer isso. Só o dono da loja.';
function semSuporte(ctx) { if (ctx && ctx.suporte) throw new ErroPedido(MSG_SUPORTE_BLOQUEADO, 403); return ctx; }

async function lojaPeloSlug(fs, slug) {
  slug = String(slug || '').toLowerCase();
  if (!/^[a-z0-9-]{2,40}$/.test(slug)) throw new ErroPedido('Loja inválida.');
  const s = await fs.ler(`slugs/${slug}`);
  if (!s || !s.lojaId) throw new ErroPedido('Loja não encontrada.', 404);
  return String(s.lojaId);
}

// =====================================================================
// CARTÃO FIDELIDADE + FICHA DE CLIENTES (CRM) da loja
// lojas/{id}/clientes/{whatsapp}: { nome, whatsapp, pedidosFeitos, totalPedidos, totalGastoCentavos,
//   carimbos (total acumulado), premiosUsados, ultimoPedidoEm, ultimaCompraEm, ultimoEnderecoTexto }
// Prêmios disponíveis = floor(carimbos / meta) - premiosUsados. Só o Worker lê e grava.
// =====================================================================
function resumoFidelidade(fid, c) {
  const meta = Math.max(1, Number(fid.meta) || 10);
  const carimbos = Number(c && c.carimbos) || 0;
  const premios = Math.max(0, Math.floor(carimbos / meta) - (Number(c && c.premiosUsados) || 0));
  return { ativo: true, meta, carimbos: carimbos % meta, premios, premioCentavos: Number(fid.premioCentavos) || 0, minimoCentavos: Number(fid.minimoCentavos) || 0 };
}

// Público: devolve SÓ números (carimbos, meta, prêmios). Nunca nome, endereço ou histórico.
async function consultarFidelidade(request, env, url) {
  try {
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`fid:${ip}`)) throw new ErroPedido('Muitas consultas. Aguarde alguns minutos.', 429);
    const whatsapp = String(url.searchParams.get('whats') || '').replace(/\D/g, '');
    if (whatsapp.length < 10 || whatsapp.length > 13) throw new ErroPedido('WhatsApp inválido.');
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, url.searchParams.get('loja'));
    const loja = await fs.ler(`lojas/${lojaId}`);
    const fid = loja && loja.fidelidade && loja.fidelidade.ativo ? loja.fidelidade : null;
    if (!fid) return jsonResponse({ ativo: false });
    const c = await fs.ler(`lojas/${lojaId}/clientes/${whatsapp}`);
    return jsonResponse(resumoFidelidade(fid, c));
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('consultarFidelidade', err && err.stack || err);
    return jsonResponse({ erro: 'Indisponível.' }, 500);
  }
}

// Chamado pelo balcão ou pelo motoboy quando o pedido é concluído: soma na ficha do cliente e dá o carimbo.
// Cada pedido conta uma vez só (marca "contabilizadoEm" com trava de versão).
async function carimbarPedido(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId) || !/^[A-Za-z0-9_-]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo.', 401); }
    const fs = await firestore(env);
    const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
    const [eu, entregador, lido, loja] = await Promise.all([
      fs.ler(`lojas/${lojaId}/equipe/${usuario.sub}`),
      fs.ler(`lojas/${lojaId}/entregadores/${usuario.sub}`),
      fs.lerComVersao(caminho),
      fs.ler(`lojas/${lojaId}`)
    ]);
    if (!lido) throw new ErroPedido('Pedido não encontrado.', 404);
    const p = lido.dados;
    if (!eu && !(entregador && p.motoboyId === usuario.sub)) throw new ErroPedido('Sem permissão nesta loja.', 403);
    if (!eu && entregador.desativado === true) throw new ErroPedido(MSG_DESATIVADO, 403);
    if (!eu && entregador.foraDoLimite === true) throw new ErroPedido(MSG_LIMITE, 403);
    if (p.status !== 'concluido') return jsonResponse({ ok: true, contado: false });
    if (p.contabilizadoEm) return jsonResponse({ ok: true, contado: false, jaContado: true });
    // Repasse do motoboy desta corrida (regra da loja), gravado no pedido na conclusão
    const repasseCalc = p.motoboyId && p.repasseMotoboyCentavos == null ? { repasseMotoboyCentavos: calcularRepasse(loja && loja.repasse, p, loja) } : {};
    // Estado 3 de 4: entregue = frete devido ao motoboy (entra no "A receber"), com o dia da loja (fuso de SP)
    if (p.motoboyId && !p.acertoId && !['pago', 'disputa'].includes(p.repasseMotoboyStatus)) {
      Object.assign(repasseCalc, { freteEstado: 'frete_devido', repasseMotoboyStatus: 'pendente_acerto', dataOperacional: diaDaLoja(loja, p.entregueEm ? new Date(p.entregueEm) : new Date()) });
    }
    const whatsapp = String(p.clienteWhatsapp || '').replace(/\D/g, '');
    if (whatsapp.length < 10 || whatsapp.length > 13) {
      await fs.atualizarSeVersao(caminho, { contabilizadoEm: new Date(), ...repasseCalc }, lido.versao);
      return jsonResponse({ ok: true, contado: false, semWhatsapp: true });
    }
    // Trava: só quem conseguir marcar primeiro soma (evita contar duas vezes)
    if (!(await fs.atualizarSeVersao(caminho, { contabilizadoEm: new Date(), ...repasseCalc }, lido.versao))) return jsonResponse({ ok: true, contado: false, jaContado: true });
    const fid = loja && loja.fidelidade && loja.fidelidade.ativo ? loja.fidelidade : null;
    const valor = Number(p.totalCentavos) || 0;
    const ganhaCarimbo = Boolean(fid) && (Number(p.subtotalCentavos) || valor) >= (Number(fid.minimoCentavos) || 0);
    // Guarda no pedido que ele deu carimbo (se for cancelado depois, o carimbo sai da ficha)
    if (ganhaCarimbo) { try { await fs.atualizar(caminho, { carimboGanho: true }); } catch (_) {} }
    // Dia da semana e hora do pedido (horário da loja): para saber quando cada cliente costuma pedir
    const quando = agoraNoFuso((loja && loja.fusoHorario) || 'America/Sao_Paulo', p.criadoEm ? new Date(p.criadoEm) : new Date());
    const r = await fs.incrementar(`lojas/${lojaId}/clientes/${whatsapp}`,
      { totalPedidos: 1, totalGastoCentavos: valor, carimbos: ganhaCarimbo ? 1 : 0, premiosUsados: 0, [`dias.d${quando.dia}`]: 1, [`horas.h${Math.floor(quando.min / 60)}`]: 1 },
      // Entrega concluída: zera a contagem de ausências (tira a exigência de Pix antecipado)
      { ausenciasSeguidas: 0, whatsapp, nome: String(p.clienteNome || 'Cliente').slice(0, 80), ultimaCompraEm: new Date(),
        ...(p.tipoEntrega === 'entrega' && p.enderecoTexto ? { ultimoEnderecoTexto: String(p.enderecoTexto).slice(0, 250) } : {}) });
    // M2: entrega concluída neste endereço para este WhatsApp (o cashback na entrega só vale em endereço já atendido)
    if (p.tipoEntrega === 'entrega' && p.enderecoPartes) {
      try {
        const chaveEnd = await chaveEndereco(p.enderecoPartes);
        if (chaveEnd) await fs.incrementar(`lojas/${lojaId}/enderecosPedidos/${chaveEnd}`, { [`w.h${await chaveWhats(whatsapp)}`]: 1 });
      } catch (err) { console.error('endereco', err && err.message); }
    }
    // Cashback dos pedidos feitos pelo link: % do que o cliente pagou pelos itens (sem a entrega e sem descontos)
    let cashbackGanhoCentavos = 0;
    // 🛡️ Pedido da própria equipe/dono (marcado na criação ou conferido agora): não ganha cashback nesta loja
    const interno = p.canal === 'vitrine' && p.clienteUid ? (p.pedidoInterno === true || await ehEquipeDaLoja(fs, lojaId, loja, p.clienteUid)) : false;
    if (p.canal === 'vitrine' && p.clienteUid && !interno) {
      try {
        const cb = cfgCashback(await fs.ler(`lojas/${lojaId}/segredos/marketing`));
        const fichaAntes = cb.ativo ? await fs.ler(`lojas/${lojaId}/clientes/${whatsapp}`) : null;
        // 👤 Cashback só para a conta dona deste WhatsApp (o 1º que ganhar com uma conta liga o número a ela)
        if (cb.ativo && fichaDaConta(fichaAntes, p.clienteUid)) {
          if (!(fichaAntes && fichaAntes.contaUid)) await fs.atualizar(`lojas/${lojaId}/clientes/${whatsapp}`, { contaUid: p.clienteUid });
          const base = Math.max(0, (Number(p.subtotalCentavos) || 0) - (Number(p.descontoFidelidadeCentavos) || 0)
            - (p.cupom && p.cupom.tipo !== 'frete' ? Number(p.descontoCupomCentavos) || 0 : 0) - (Number(p.cashbackUsadoCentavos) || 0));
          cashbackGanhoCentavos = Math.floor(base * cb.percentual / 100);
          if (cashbackGanhoCentavos > 0) {
            const caminhoCli = `lojas/${lojaId}/clientes/${whatsapp}`;
            const ficha = await fs.ler(caminhoCli);
            const vencido = Number(ficha && ficha.cashbackCentavos) > 0 && !saldoCashback(ficha);
            if (vencido) await fs.incrementar(caminhoCli, { cashbackCentavos: -Math.round(Number(ficha.cashbackCentavos)) });
            await fs.incrementar(caminhoCli, { cashbackCentavos: cashbackGanhoCentavos }, { cashbackValidoAte: validadeDoCashback(cb, loja, vencido ? null : ficha) });
            await fs.atualizar(caminho, { cashbackGanhoCentavos });
          }
        }
      } catch (err) { console.error('cashback', err && err.message); }
    }
    return jsonResponse({ ok: true, contado: true, carimbo: ganhaCarimbo, fidelidade: fid ? resumoFidelidade(fid, r) : null, ...(cashbackGanhoCentavos ? { cashbackGanhoCentavos } : {}) });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('carimbarPedido', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível registrar.' }, 500);
  }
}

// =====================================================================
// GANHOS DO MOTOBOY: regra de repasse da loja, extrato do turno e acerto com o balcão
// lojas/{id}.repasse = { tipo: 'fixo'|'taxa'|'faixas'|'km', taxaBaseCentavos, porKmCentavos, regraEntregaAgrupada: 'integral_por_pedido'|'adicional_parada', adicionalParadaCentavos, diariaCentavos, porEntregaCentavos, percentualTaxa,
//   minimoCentavos, faixas: [{ ateKm, centavos }], adicionalChuvaCentavos, chuvaAtiva, metaEntregas, bonusMetaCentavos }
// lojas/{id}/turnosMotoboy/{uid} = { fundoTrocoCentavos, status: 'aberto'|'aguardando_acerto', encerradoEm }
// lojas/{id}/acertos_motoboy/{id} = resumo imutável do turno acertado (e os pedidos ganham acertoId)
// =====================================================================
// Quanto o motoboy ganha numa corrida (igual ao Worker): valor fixo, % da taxa, faixa de km ou por km
// (taxa base + R$ por km, km arredondado para cima de 0,5 em 0,5), nunca menos que o piso mínimo
// (frete grátis não tira o ganho dele) + adicional de chuva/horário nobre.
// O valor é calculado e CONGELADO quando o pedido é criado (repasseMotoboyCentavos).
function valorTabelaFrete(loja, p) {
  const f = loja && loja.frete;
  if (!f || f.modo === 'gratis') return 0;
  if (f.modo === 'bairro') { const vb = valorPorBairro(f, (p.enderecoPartes && p.enderecoPartes.bairro) || p.bairro); return vb ? vb.centavos : 0; }
  return Number(p.distanciaKm) > 0 ? valorFreteKm(f, Number(p.distanciaKm)) : 0;
}
const kmMeioEmMeio = (km) => Math.ceil((Number(km) || 0) * 2) / 2;
function calcularRepasse(rep, p, loja = null) {
  // Loja sem regra própria de repasse: o motoboy ganha a taxa de entrega do pedido. Frete grátis para o
  // cliente não zera o motoboy: vale o que a entrega custaria pela tabela de frete da loja.
  if (!rep || !rep.tipo) {
    let v = Number(p.freteCentavos) || 0;
    if (!v) v = valorTabelaFrete(loja, p);
    if (p.adicionalChuva) v += Number(rep && rep.adicionalChuvaCentavos) || 0;
    return Math.max(0, Math.round(v));
  }
  let v;
  if (rep.tipo === 'taxa') v = Math.round((Number(p.freteCentavos) || valorTabelaFrete(loja, p)) * (Number(rep.percentualTaxa) || 100) / 100);
  else if (rep.tipo === 'faixas') {
    const km = Number(p.distanciaKm) || 0;
    const faixas = (Array.isArray(rep.faixas) ? rep.faixas : []).filter(f => Number(f.centavos) >= 0).sort((a, b) => Number(a.ateKm) - Number(b.ateKm));
    const f = faixas.find(x => km <= Number(x.ateKm)) || faixas[faixas.length - 1];
    v = f ? Number(f.centavos) || 0 : 0;
  } else if (rep.tipo === 'km') v = (Number(rep.taxaBaseCentavos) || 0) + Math.round(kmMeioEmMeio(p.distanciaKm) * (Number(rep.porKmCentavos) || 0));
  else v = Number(rep.porEntregaCentavos) || 0;
  v = Math.max(v, Number(rep.minimoCentavos) || 0);
  if (p.adicionalChuva) v += Number(rep.adicionalChuvaCentavos) || 0;
  return Math.max(0, Math.round(v));
}

// Os 4 estados do frete de um pedido de entrega (igual ao Worker):
//  frete_calculado (pedido criado) → frete_reservado (aceito / em preparo / na rua) →
//  frete_devido (entregue: entra no "A receber" do motoboy) → frete_quitado (pago no acerto)
function estadoFrete(p) {
  if (!p) return null;
  if (p.acertoId || p.repasseMotoboyStatus === 'pago') return 'frete_quitado';
  if (corridaDevida(p)) return 'frete_devido';
  if (['preparo', 'pronto', 'entrega'].includes(p.status)) return 'frete_reservado';
  return 'frete_calculado';
}

// Saldo em dinheiro físico da gaveta de um turno (igual ao "dinheiro esperado" do fechamento)
function parcelasPagamento(p) {
  if (Array.isArray(p.pagamentos) && p.pagamentos.length) return p.pagamentos.map(x => ({ forma: x.forma, valorCentavos: Number(x.valorCentavos) || 0 }));
  return [{ forma: p.formaPagamento, valorCentavos: Number(p.totalCentavos) || 0 }];
}
// Pedido "pagar em dinheiro na entrega/retirada" que ainda não foi concluído: o dinheiro ainda não está na gaveta.
// (Venda paga no caixa tem a lista "pagamentos" e conta na hora.)
const dinheiroAReceber = (p) => !(Array.isArray(p.pagamentos) && p.pagamentos.length) && p.formaPagamento === 'dinheiro'
  && p.pagamentoStatus !== 'aprovado' && p.status !== 'concluido';
async function saldoGaveta(fs, lojaId, turnoId) {
  // Uma resposta só (v295): o saldo em caixa é a MESMA conta do fechamento (conferirCaixaServidor), incluindo
  // estorno de venda de caixa antigo feito neste turno e dinheiro que já veio no fundo (pedido passado de turno).
  const [tu, pedidos, deFora] = await Promise.all([
    fs.ler(`lojas/${lojaId}/turnos/${turnoId}`),
    fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'turnoId', turnoId, 2000),
    fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'estornoNoTurnoId', turnoId, 500).catch(() => [])
  ]);
  if (!tu) return null;
  return conferirCaixaServidor(pedidos, deFora, tu, null).esperadoCentavos;
}

// Corrida que o motoboy tem a receber: entregou, ou foi e voltou (ocorrência: cliente ausente, recusou...),
// ou o pedido foi cancelado com ele já na rua e a loja manteve o pagamento.
const corridaDevida = (p) => Boolean(p) && (p.status === 'concluido' || (p.status === 'ocorrencia' && Boolean(p.motoboyId)) || (p.status === 'cancelado' && p.manterRepasse));
const DIAS_EXTRATO = 45;
// Dia de TRABALHO do motoboy (diária e meta): entrega até as 5h da manhã conta no dia anterior.
// O turno da noite que passa da meia-noite é um turno só: uma diária e uma meta (antes contava 2 diárias e dividia a meta).
const VIRADA_DIA_TRABALHO_MS = 5 * 60 * 60 * 1000;
const diaTrabalho = (loja, ms) => diaDaLoja(loja, new Date((Number(ms) || 0) - VIRADA_DIA_TRABALHO_MS));
// 📊 Master, pedidos/vendas de 7 dias (v307): mesmo critério do painel da loja —
// pedido CONCLUÍDO, dia da loja virando às 5h, pela hora da entrega/conclusão.
// Janela: hoje (dia da loja) e os 6 dias anteriores, desde as 5h do primeiro dia.
// Cancelado/ocorrência/em andamento nunca contam como venda.
function inicioJanela7Dias(loja, agoraMs = Date.now()) {
  const hoje = diaTrabalho(loja, agoraMs);
  const [y, m, d] = hoje.split('-').map(Number);
  const primeiro = new Date(Date.UTC(y, m - 1, d - 6)).toISOString().slice(0, 10);
  return instanteNoFuso((loja && loja.fusoHorario) || 'America/Sao_Paulo', primeiro, 5 * 60);
}
function resumo7DiasMaster(pedidos, loja, agoraMs = Date.now()) {
  const inicio = inicioJanela7Dias(loja, agoraMs);
  const fim = inicio + 7 * 24 * 60 * 60 * 1000;
  const vistos = new Set();
  let qtd = 0, totalCentavos = 0;
  for (const p of (Array.isArray(pedidos) ? pedidos : [])) {
    if (!p || p.status !== 'concluido') continue;
    if (p.id) { if (vistos.has(p.id)) continue; vistos.add(p.id); }
    const quando = msDe(p.entregueEm || p.concluidoEm || p.criadoEm);
    if (!quando || quando < inicio || quando >= fim) continue;
    qtd++;
    totalCentavos += Number(p.totalCentavos) || 0;
  }
  return { pedidos: qtd, totalCentavos: Math.round(totalCentavos) };
}
// Motivo simples da falha de leitura, para a tela nomear o que quebrou (v307)
function motivoFalhaBanco(err) {
  const t = String((err && err.message) || err || '');
  if (/FAILED_PRECONDITION|requires an index|index/i.test(t)) return 'falta um índice no banco de dados';
  if (/PERMISSION_DENIED|403/.test(t)) return 'o banco recusou a leitura (permissão)';
  if (/UNAVAILABLE|DEADLINE|timeout|timed out/i.test(t)) return 'o banco demorou demais para responder';
  const codigo = (t.match(/Firestore \w+: (\d{3})/) || [])[1];
  return codigo ? `o banco respondeu com erro ${codigo}` : 'o banco não respondeu agora';
}
// Resumo de HOJE da loja inteira (v294): TODAS as entregas concluídas do dia de trabalho, de qualquer
// entregador — motoboy da loja, equipe ou entregador do app/frota (que não tem cartão de acerto).
// Antes o topo dos Acertos somava só os motoboys cadastrados: na fofurinhas, 3 das 4 entregas do dia
// eram do entregador do app e o topo dizia "1 entrega · R$ 324,80", contra o painel (4 · R$ 519,50).
// Baixa pelo app, pelo balcão ou manual contam igual: o critério é status concluído + dia da entrega.
function resumoEntregasHoje(pedidos, loja, hojeTrab, uidsAcerto = new Set()) {
  const rep = (loja && loja.repasse) || {};
  const quando = (p) => Date.parse(p.entregueEm || p.canceladoEm || p.criadoEm) || 0;
  const ganhoDe = (p) => p.repasseMotoboyCentavos != null && !(!rep.tipo && Number(p.repasseMotoboyCentavos) === 0)
    ? Number(p.repasseMotoboyCentavos) || 0 : calcularRepasse(rep, p, loja);
  const doDia = (Array.isArray(pedidos) ? pedidos : []).filter(p => p && p.status === 'concluido' && p.motoboyId && diaTrabalho(loja, quando(p)) === hojeTrab);
  const soma = (lista) => ({
    entregas: lista.length,
    vendidoCentavos: lista.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0),
    ganhoCentavos: lista.reduce((a, p) => a + ganhoDe(p), 0)
  });
  const fora = doDia.filter(p => !uidsAcerto.has(p.motoboyId));
  const porUid = new Map();
  for (const p of fora) {
    const x = porUid.get(p.motoboyId) || { uid: p.motoboyId, nome: String(p.motoboyNome || '').trim() || 'Entregador (app)', pedidos: [] };
    x.pedidos.push(p); porUid.set(p.motoboyId, x);
  }
  return {
    ...soma(doDia),
    foraDoAcerto: {
      ...soma(fora),
      porEntregador: [...porUid.values()].map(x => ({ uid: x.uid, nome: x.nome, ...soma(x.pedidos) }))
    }
  };
}
// v303: o que está FISICAMENTE com o motoboy num pedido concluído sem acerto, parcela nomeada.
// Causa dos "R$ 74,80 em comprovantes" (25/12/2026): o extrato soma TODAS as corridas sem acerto de
// até 45 dias — um pedido antigo no cartão (maquininha) entrava no encerramento de hoje sem dizer
// qual pedido/dia era. Agora cada parcela carrega os pedidos que somam, e a classificação fecha:
// débito/crédito na maquininha contam (antes o /cartao/ não pegava), online já aprovado não é
// comprovante para entregar, e venda com lista de pagamentos já foi paga no caixa (não está com ele).
const FORMAS_MAQUININHA = new Set(['cartao', 'cartao_entrega', 'debito', 'credito']);
function parcelasComMotoboy(p) {
  const zero = { dinheiroCentavos: 0, cartaoCentavos: 0, pixPendenteCentavos: 0, onlineCentavos: 0 };
  if (!p || p.status !== 'concluido') return zero;
  const valor = Number(p.totalCentavos) || 0;
  if (valor <= 0) return zero;
  if (p.pagamentoStatus === 'aprovado') return { ...zero, onlineCentavos: valor };
  if (Array.isArray(p.pagamentos) && p.pagamentos.length) return { ...zero, onlineCentavos: valor };
  if (p.formaPagamento === 'dinheiro') return { ...zero, dinheiroCentavos: valor };
  if (FORMAS_MAQUININHA.has(p.formaPagamento)) return { ...zero, cartaoCentavos: valor };
  if (p.formaPagamento === 'pix') return { ...zero, pixPendenteCentavos: valor };
  return zero;
}
// 💵 Dinheiro físico com entregador do app/frota (v298): quem não é motoboy cadastrado nem equipe/dono
// e concluiu entrega recebendo em dinheiro (ou na maquininha dele) fica PENDENTE visível até a loja
// dar baixa — o dinheiro nunca some da contabilidade. Retroativo: entrega antiga sem acerto aparece igual.
function pendentesFrota(pedidos, uidsConhecidos = new Set()) {
  const porUid = new Map();
  for (const p of Array.isArray(pedidos) ? pedidos : []) {
    if (!p || p.status !== 'concluido' || !p.motoboyId || uidsConhecidos.has(p.motoboyId)) continue;
    if (p.acertoId || p.repasseMotoboyStatus === 'pago') continue;
    const parc = parcelasComMotoboy(p);
    const dinheiro = parc.dinheiroCentavos;
    const cartao = parc.cartaoCentavos;
    if (!dinheiro && !cartao) continue;
    const x = porUid.get(p.motoboyId) || { uid: p.motoboyId, nome: String(p.motoboyNome || '').trim() || 'Entregador (app)', entregas: 0, dinheiroCentavos: 0, cartaoCentavos: 0, pedidos: [] };
    x.entregas++; x.dinheiroCentavos += dinheiro; x.cartaoCentavos += cartao;
    x.pedidos.push({ id: p.id, numero: p.numeroPedido || null, em: p.entregueEm || null, forma: p.formaPagamento, valorCentavos: Number(p.totalCentavos) || 0 });
    porUid.set(p.motoboyId, x);
  }
  return [...porUid.values()].map(x => ({ ...x, totalCentavos: x.dinheiroCentavos + x.cartaoCentavos }));
}
// 📅 Presença do motoboy: o dia em que ele veio trabalhar conta a diária mesmo sem nenhuma entrega
// (regra do dono, 19/12/2026: "diária apenas no dia que ele veio trabalhar"). Vale igual para quem acerta todo dia
// e para quem acerta a cada 15 dias. Marcada quando o caixa dá troco, quando ele encerra o turno no app,
// ou à mão pelo dono/balcão (com PIN). Só o servidor grava (lojas/{id}/presencasMotoboy/{uid}_{AAAA-MM-DD}).
async function marcarPresenca(fs, lojaId, loja, uid, origem, por = null) {
  const dia = diaTrabalho(loja, Date.now());
  try {
    const caminho = `lojas/${lojaId}/presencasMotoboy/${uid}_${dia}`;
    if (!(await fs.criarSeNaoExiste(caminho, { uid, dia, origem, por: por || uid, em: new Date(), removido: false }))) {
      const atual = await fs.ler(caminho);
      // Presença tirada à mão continua tirada; só o dono/balcão marca de novo
      if (atual && atual.removido && origem === 'balcao') await fs.atualizar(caminho, { removido: false, origem, por: por || uid, em: new Date() });
    }
  } catch (err) { console.error('presenca motoboy', err && err.message); }
  return dia;
}

// periodo: 'semana' (tudo que está pendente nos últimos 7 dias) ou 'dia' (só as corridas de hoje)
// incluirAntigas: soma também as corridas sem acerto com mais de 45 dias (o dono decide no acerto, com PIN)
async function extratoTurno(fs, lojaId, uid, loja, { periodo = 'semana', incluirAntigas = false } = {}) {
  const rep = (loja && loja.repasse) || {};
  const [turno, pedidos, acertosAnt, presencasLidas] = await Promise.all([
    fs.ler(`lojas/${lojaId}/turnosMotoboy/${uid}`),
    fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'motoboyId', uid, 2000),
    // Acertos anteriores: dias cuja diária já foi paga (inclusive acerto sem corrida, só com a diária do dia)
    fs.consultarIgual(`lojas/${lojaId}`, 'acertos_motoboy', 'uid', uid, 300).catch(() => []),
    fs.consultarIgual(`lojas/${lojaId}`, 'presencasMotoboy', 'uid', uid, 300).catch(() => [])
  ]);
  // Corridas ainda sem acerto dos últimos 45 dias (tem loja que acerta a cada 15 ou 30 dias).
  // As mais antigas não somem: voltam em "antigas" para o dono incluir no acerto ou marcar como pagas por fora.
  const limite = incluirAntigas ? 0 : Date.now() - DIAS_EXTRATO * 24 * 60 * 60 * 1000;
  const hoje = diaDaLoja(loja);
  const hojeTrab = diaTrabalho(loja, Date.now()); // "Só hoje" e diária do dia sem entrega: dia de trabalho
  const quando = (p) => Date.parse(p.entregueEm || p.canceladoEm || p.criadoEm) || 0;
  // Já pago online, ou desconto (cupom/cashback) cobriu tudo: R$ 0,00 não tem nada para cobrar
  const pago = (p) => p.pagamentoStatus === 'aprovado' || (p.totalCentavos != null && Number(p.totalCentavos) <= 0);
  const semAcerto = pedidos.filter(p => !p.acertoId && p.repasseMotoboyStatus !== 'pago' && corridaDevida(p));
  const pendentes = semAcerto.filter(p => quando(p) >= limite);
  const antigasLista = semAcerto.filter(p => quando(p) < limite);
  // Entrega agrupada: pedido que já estava na bag antes da entrega anterior terminar = mesma viagem.
  // Com a regra 'adicional_parada', a 1ª entrega da viagem paga cheio e as outras pagam o adicional por parada.
  const paradas = new Set();
  if (rep.regraEntregaAgrupada === 'adicional_parada') {
    const ms = (v) => Date.parse(v) || 0;
    let fimViagem = 0;
    pendentes.filter(p => p.status === 'concluido' && p.entregueEm).sort((a, b) => ms(a.entregueEm) - ms(b.entregueEm)).forEach(p => {
      const saiu = ms(p.saiuParaEntregaEm);
      if (saiu && fimViagem && saiu < fimViagem && !p.repasseAjustado) paradas.add(p.id);
      fimViagem = ms(p.entregueEm);
    });
  }
  const valorParada = (p) => (Number(rep.adicionalParadaCentavos) || 0) + (p.adicionalChuva ? Number(rep.adicionalChuvaCentavos) || 0 : 0);
  const corridas = pendentes
    .filter(p => periodo !== 'dia' || diaTrabalho(loja, quando(p)) === hojeTrab)
    .map(p => {
      const concluido = p.status === 'concluido';
      const ocorrencia = p.status === 'ocorrencia';
      const valor = Number(p.totalCentavos) || 0;
      const parc = parcelasComMotoboy(p);
      const dinheiro = parc.dinheiroCentavos;
      const cartao = parc.cartaoCentavos;
      // Como o cliente pagou: online (já caiu na conta da loja), dinheiro (está com o motoboy),
      // cartão na maquininha da loja, ou Pix ainda não confirmado pelo banco
      const forma = ocorrencia ? 'ocorrencia' : !concluido ? 'cancelado' : pago(p) || parc.onlineCentavos ? 'online' : p.formaPagamento === 'dinheiro' ? 'dinheiro' : FORMAS_MAQUININHA.has(p.formaPagamento) ? 'cartao' : p.formaPagamento === 'pix' ? 'pix_pendente' : 'outro';
      return {
        id: p.id, numero: p.numeroPedido || null, bairro: (p.enderecoPartes && p.enderecoPartes.bairro) || '',
        em: p.entregueEm || p.canceladoEm || null, cancelado: p.status === 'cancelado', ocorrencia,
        // Corrida gravada com R$ 0 quando a loja ainda não tinha regra: recalcula (padrão = taxa de entrega)
        repasseCentavos: paradas.has(p.id) ? valorParada(p) : p.repasseMotoboyCentavos != null && !(!rep.tipo && Number(p.repasseMotoboyCentavos) === 0) ? Number(p.repasseMotoboyCentavos) : calcularRepasse(rep, p, loja),
        parada: paradas.has(p.id),
        subsidio: !(Number(p.freteCentavos) > 0), chuva: Boolean(p.adicionalChuva), dinheiroCentavos: dinheiro, cartaoCentavos: cartao,
        forma, valorCentavos: concluido ? valor : 0, freteCentavos: Number(p.freteCentavos) || 0,
        pixPendenteCentavos: parc.pixPendenteCentavos, onlineCentavos: parc.onlineCentavos,
        dia: diaTrabalho(loja, quando(p)),
        disputa: p.repasseMotoboyStatus === 'disputa', divergencia: (p.divergenciaRepasse && p.divergenciaRepasse.motivo) || null
      };
    })
    .sort((a, b) => String(a.em).localeCompare(String(b.em)));
  const entregas = corridas.filter(c => !c.cancelado && !c.ocorrencia).length;
  const somaCorridas = corridas.reduce((a, c) => a + c.repasseCentavos, 0);
  // Diária e bônus da meta valem por dia trabalhado (quitação da semana paga cada dia).
  // Acerto parcial (dois acertos no mesmo dia): o dia que já recebeu diária num acerto anterior não recebe de novo,
  // e a meta conta todas as entregas do dia (as já acertadas também) — o bônus sai uma vez, no acerto que bate a meta.
  const diaDe = (p) => diaTrabalho(loja, quando(p));
  const acertadas = pedidos.filter(p => p.acertoId && corridaDevida(p) && quando(p) >= limite - 7 * 24 * 60 * 60 * 1000);
  const diariaPaga = new Set(acertadas.map(diaDe));
  for (const a of (Array.isArray(acertosAnt) ? acertosAnt : [])) for (const d of (Array.isArray(a.diasDiaria) ? a.diasDiaria : [])) diariaPaga.add(String(d));
  const entregasAcertadas = (d) => acertadas.filter(p => p.status === 'concluido' && diaDe(p) === d).length;
  // Dias de trabalho: os dias com corrida + os dias de presença (veio e não teve entrega), no mesmo período
  const diaLimite = incluirAntigas ? '' : diaTrabalho(loja, limite);
  const presencas = (Array.isArray(presencasLidas) ? presencasLidas : [])
    .filter(x => x && !x.removido && /^\d{4}-\d{2}-\d{2}$/.test(String(x.dia || '')) && String(x.dia) <= hojeTrab && String(x.dia) >= diaLimite)
    .filter(x => periodo !== 'dia' || String(x.dia) === hojeTrab);
  const dias = [...new Set([...corridas.map(c => c.dia), ...presencas.map(x => String(x.dia))])].sort();
  const diasDiaria = dias.filter(d => !diariaPaga.has(d));
  const corridaNoDia = new Set(corridas.map(c => c.dia));
  const presencasSemEntrega = presencas.filter(x => !corridaNoDia.has(String(x.dia)) && !diariaPaga.has(String(x.dia)))
    .map(x => ({ dia: String(x.dia), origem: x.origem || null })).sort((a, b) => a.dia.localeCompare(b.dia));
  const diaria = diasDiaria.length * (Number(rep.diariaCentavos) || 0);
  const meta = Number(rep.metaEntregas) || 0;
  const diasBonus = meta ? dias.filter(d => {
    const antes = entregasAcertadas(d);
    return antes < meta && antes + corridas.filter(c => c.dia === d && !c.cancelado && !c.ocorrencia).length >= meta;
  }) : [];
  const bonus = diasBonus.length * (Number(rep.bonusMetaCentavos) || 0);
  // Barra da meta no app: todas as entregas de hoje, inclusive as que já entraram num acerto
  const entregasHoje = corridas.filter(c => c.dia === hojeTrab && !c.cancelado && !c.ocorrencia).length + entregasAcertadas(hojeTrab);
  const fundoTroco = Number(turno && turno.fundoTrocoCentavos) || 0;
  const dinheiroRecebido = corridas.reduce((a, c) => a + c.dinheiroCentavos, 0);
  const receber = diaria + somaCorridas + bonus;
  const devolver = dinheiroRecebido + fundoTroco;
  // Aba "Hoje" do app do motoboy: tudo o que ele levou hoje (fuso da loja), com a etiqueta Em rota / A receber / Pago.
  // Pedido antigo sem o ganho gravado (legado) usa a regra atual da loja (padrão = taxa de entrega) e ganha a marca "Legado".
  const porId = new Map(corridas.map(c => [c.id, c]));
  const diaOp = (p) => p.dataOperacional || diaDaLoja(loja, new Date(Date.parse(p.saiuParaEntregaEm || p.entregueEm || p.criadoEm) || Date.now()));
  const hojeLista = pedidos
    .filter(p => p.status === 'entrega' || corridaDevida(p))
    .filter(p => diaOp(p) === hoje)
    .map(p => {
      const c = porId.get(p.id);
      const legado = p.repasseMotoboyCentavos == null;
      // Já acertado (prestou contas): "pago" só quando a loja pagou; guardado em "A pagar" aparece como a receber
      const pagoJa = p.repasseMotoboyStatus === 'pago' || (Boolean(p.acertoId) && p.repasseMotoboyStatus !== 'a_pagar');
      const valor = c ? c.repasseCentavos : pagoJa && p.repassePagoCentavos != null ? Number(p.repassePagoCentavos) : legado ? calcularRepasse(rep, p, loja) : Number(p.repasseMotoboyCentavos) || 0;
      return {
        id: p.id, numero: p.numeroPedido || null, bairro: (p.enderecoPartes && p.enderecoPartes.bairro) || '',
        km: Number(p.distanciaKm) > 0 ? Math.round(Number(p.distanciaKm) * 10) / 10 : null,
        etapa: p.status === 'entrega' ? 'em_rota' : pagoJa ? 'pago' : (p.acertoId && p.repasseMotoboyStatus === 'a_pagar') ? 'guardado' : 'a_receber', // v300: guardado em A pagar NÃO é 'sem acerto'
        repasseCentavos: valor, legado, parada: Boolean(c && c.parada), cancelado: p.status === 'cancelado', ocorrencia: p.status === 'ocorrencia',
        disputa: p.repasseMotoboyStatus === 'disputa', saiuEm: p.saiuParaEntregaEm || null, em: p.entregueEm || p.canceladoEm || null,
        // v299: resumo de hoje sem contradição — dinheiro já acertado não aparece como dívida
        acertado: Boolean(p.acertoId), valorCentavos: p.status === 'concluido' ? Number(p.totalCentavos) || 0 : 0,
        dinheiroCentavos: p.status === 'concluido' && !pago(p) && p.formaPagamento === 'dinheiro' ? Number(p.totalCentavos) || 0 : 0
      };
    })
    .sort((a, b) => String(b.saiuEm || b.em).localeCompare(String(a.saiuEm || a.em)));
  // Ganhos de hoje para o card do app do motoboy (v276): corridas entregues hoje + diária do dia + bônus se a meta bateu
  const corridasHojeCentavos = hojeLista.filter(c => c.etapa !== 'em_rota' && !c.cancelado && !c.ocorrencia).reduce((a, c) => a + (Number(c.repasseCentavos) || 0), 0);
  // Vendido nas entregas de HOJE (dia de trabalho, só concluídas, já acertadas ou não) — a tela de acertos
  // somava as pendentes de até 45 dias e chamava de "hoje" (v293: R$ 521,30 x R$ 519,50)
  const vendidoHojeCentavos = pedidos.filter(p => p.status === 'concluido' && diaTrabalho(loja, quando(p)) === hojeTrab).reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0);
  const diariaHojeCentavos = dias.includes(hojeTrab) ? (Number(rep.diariaCentavos) || 0) : 0;
  const bonusHojeCentavos = meta && entregasHoje >= meta ? (Number(rep.bonusMetaCentavos) || 0) : 0;
  // 📜 Histórico semana/mês do motoboy (v299, só leitura): entregas, ganhos, acertado x pendente
  const historico = (() => {
    const ganho = (p) => p.repasseMotoboyCentavos != null ? Number(p.repasseMotoboyCentavos) || 0 : calcularRepasse(rep, p, loja);
    const soma = (dias) => {
      const corte = Date.now() - dias * 24 * 60 * 60 * 1000;
      const lista = pedidos.filter(p => p.status === 'concluido' && quando(p) >= corte);
      return { entregas: lista.length, ganhosCentavos: lista.reduce((a, p) => a + ganho(p), 0),
        acertadoCentavos: lista.filter(p => p.acertoId || p.repasseMotoboyStatus === 'pago').reduce((a, p) => a + ganho(p), 0),
        pendenteCentavos: lista.filter(p => !p.acertoId && p.repasseMotoboyStatus !== 'pago').reduce((a, p) => a + ganho(p), 0) };
    };
    // v300: lista por dia (últimos 30 dias) para o histórico não ser só totais
    const corte30 = Date.now() - 30 * 86400000;
    const porDia = new Map();
    for (const p of pedidos.filter(p => p.status === 'concluido' && quando(p) >= corte30)) {
      const dia = diaTrabalho(loja, quando(p));
      const x = porDia.get(dia) || { dia, entregas: 0, ganhosCentavos: 0, acertadoCentavos: 0, pendenteCentavos: 0 };
      x.entregas++; x.ganhosCentavos += ganho(p);
      if (p.acertoId || p.repasseMotoboyStatus === 'pago') x.acertadoCentavos += ganho(p); else x.pendenteCentavos += ganho(p);
      porDia.set(dia, x);
    }
    return { semana: soma(7), mes: soma(30), dias: [...porDia.values()].sort((a,b)=>b.dia.localeCompare(a.dia)) };
  })();
  return {
    hoje, hojeLista, historico, corridasHojeCentavos, diariaHojeCentavos, bonusHojeCentavos, vendidoHojeCentavos,
    ganhosHojeCentavos: corridasHojeCentavos + diariaHojeCentavos + bonusHojeCentavos,
    status: (turno && turno.status) || 'aberto', encerradoEm: (turno && turno.encerradoEm) || null,
    caixaEscolhido: (turno && turno.caixaEscolhido && turno.caixaEscolhido.turnoId) ? turno.caixaEscolhido : null,
    entregaCaixa: (turno && turno.status === 'aguardando_acerto' && turno.entregaCaixa && turno.entregaCaixa.turnoId) ? turno.entregaCaixa : null,
    periodo, diasTrabalhados: dias.length, diasDiaria, diasBonus, entregasHoje, presencasSemEntrega, disputas: corridas.filter(c => c.disputa).length,
    pendentesForaDoPeriodo: pendentes.length - corridas.length,
    corridas, entregas, diariaCentavos: diaria, somaCorridasCentavos: somaCorridas, bonusCentavos: bonus,
    meta, bonusMetaCentavos: Number(rep.bonusMetaCentavos) || 0, fundoTrocoCentavos: fundoTroco,
    dinheiroRecebidoCentavos: dinheiroRecebido, cartaoCentavos: corridas.reduce((a, c) => a + c.cartaoCentavos, 0),
    pixPendenteCentavos: corridas.reduce((a, c) => a + (c.pixPendenteCentavos || 0), 0),
    onlineCentavos: corridas.reduce((a, c) => a + (c.onlineCentavos || 0), 0),
    // v303: conta aberta do encerramento — cada parcela com os pedidos que somam (número e dia)
    entregaDetalhe: corridas.filter(c => c.dinheiroCentavos || c.cartaoCentavos || c.pixPendenteCentavos || c.onlineCentavos)
      .map(c => ({ id: c.id, numero: c.numero, em: c.em, dia: c.dia, forma: c.forma, valorCentavos: c.valorCentavos,
        dinheiroCentavos: c.dinheiroCentavos, cartaoCentavos: c.cartaoCentavos,
        pixPendenteCentavos: c.pixPendenteCentavos || 0, onlineCentavos: c.onlineCentavos || 0 })),
    porForma: ['online', 'dinheiro', 'cartao', 'pix_pendente'].reduce((o, f) => { const cs = corridas.filter(c => c.forma === f); o[f] = { qtd: cs.length, centavos: cs.reduce((a, c) => a + c.valorCentavos, 0) }; return o; }, {}),
    vendidoCentavos: corridas.reduce((a, c) => a + c.valorCentavos, 0),
    cancelados: corridas.filter(c => c.cancelado).length, ocorrencias: corridas.filter(c => c.ocorrencia).length,
    // Corridas sem acerto com mais de 45 dias (fora da soma): o dono inclui no acerto ou marca como pagas por fora
    antigas: { qtd: antigasLista.length, centavos: antigasLista.reduce((a, p) => a + (p.repasseMotoboyCentavos != null ? Number(p.repasseMotoboyCentavos) || 0 : calcularRepasse(rep, p, loja)), 0),
      // Dinheiro de clientes dessas corridas antigas: também está na rua e some se marcar "pagas por fora"
      dinheiroCentavos: antigasLista.reduce((a, p) => a + (p.status === 'concluido' && !pago(p) && p.formaPagamento === 'dinheiro' ? Number(p.totalCentavos) || 0 : 0), 0),
      desde: antigasLista.length ? new Date(Math.min(...antigasLista.map(quando))).toISOString() : null, ids: antigasLista.slice(0, 450).map(p => p.id) },
    // Dinheiro na rua completo: clientes (45 dias) + troco levado + dinheiro das corridas antigas
    dinheiroNaRuaCentavos: dinheiroRecebido + fundoTroco + antigasLista.reduce((a, p) => a + (p.status === 'concluido' && !pago(p) && p.formaPagamento === 'dinheiro' ? Number(p.totalCentavos) || 0 : 0), 0),
    receberCentavos: receber, devolverCentavos: devolver, saldoCentavos: receber - devolver,
    emRota: pedidos.filter(p => p.status === 'entrega').length, chuvaAtiva: Boolean(rep.chuvaAtiva)
  };
}

// App do motoboy: ver o extrato do turno e pedir o encerramento (o balcão confirma o acerto)
// Motoboy na rua reserva o próximo pedido "para a volta": a cozinha segue normal (o pedido continua em preparo)
// e, quando ele chega na loja, toca em "Peguei na loja" (aí sim vira "saiu para entrega").
const RESERVA_VALIDA_MS = 90 * 60 * 1000;
// 📍 Motoboy corrige o pino: marca onde ele está (achou a casa) e a correção fica guardada
// para o endereço (hash rua+número, igual chaveEndereco) — o próximo pedido já nasce certo.
// Travas: só o motoboy da entrega, só a até 1,5 km do pino original, registro de quem/quando.
async function corrigirPinoMotoboy(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId) || !/^[A-Za-z0-9_]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const novo = { lat: Number(corpo.lat), lng: Number(corpo.lng) };
    if (!coordsValidas(novo)) throw new ErroPedido('Sem GPS agora. Espere o sinal pegar e tente de novo.');
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo.', 401); }
    const fs = await firestore(env);
    const entregador = await fs.ler(`lojas/${lojaId}/entregadores/${usuario.sub}`) || await fs.ler(`lojas/${lojaId}/equipe/${usuario.sub}`);
    if (!entregador) throw new ErroPedido('Sua conta não é de entregador desta loja.', 403);
    const p = await fs.ler(`lojas/${lojaId}/pedidos/${pedidoId}`);
    if (!p) throw new ErroPedido('Pedido não encontrado.', 404);
    if (p.motoboyId !== usuario.sub) throw new ErroPedido('Só o motoboy desta entrega pode corrigir o pino.', 403);
    if (!coordsValidas(p.destinoCoords)) throw new ErroPedido('Este pedido não tem pino para corrigir.', 409);
    const metros = Math.round(distanciaRetaKm(p.destinoCoords, novo) * 1000);
    if (metros > 1500) throw new ErroPedido(`Você está a ${metros} m do pino. A correção só vale perto do endereço (até 1,5 km).`, 409);
    const chave = await chaveEndereco(p.enderecoPartes);
    if (!chave) throw new ErroPedido('Este endereço não tem rua e número para guardar a correção.', 409);
    await fs.incrementar(`lojas/${lojaId}/pinosCorrigidos/${chave}`, { correcoes: 1 },
      { lat: novo.lat, lng: novo.lng, corrigidoPor: usuario.sub, corrigidoPorNome: String(entregador.nome || 'Entregador').slice(0, 40), corrigidoEm: new Date(), pedidoId, pinoOriginal: { lat: p.destinoCoords.lat, lng: p.destinoCoords.lng } });
    await fs.atualizar(`lojas/${lojaId}/pedidos/${pedidoId}`, { destinoCoords: novo, pinoCorrigido: true }).catch(() => {});
    return jsonResponse({ ok: true, metros });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('corrigirPinoMotoboy', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível guardar a correção agora.' }, 500);
  }
}

async function reservaMotoboy(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId) || !/^[A-Za-z0-9_]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo.', 401); }
    const fs = await firestore(env);
    const entregador = await fs.ler(`lojas/${lojaId}/entregadores/${usuario.sub}`);
    if (!entregador) throw new ErroPedido('Sua conta não é de entregador desta loja.', 403);
    if (entregador.desativado === true && entregador.papel !== 'dono') throw new ErroPedido(MSG_DESATIVADO, 403);
    if (entregador.foraDoLimite === true) throw new ErroPedido(MSG_LIMITE, 403);
    const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const lido = await fs.lerComVersao(caminho);
      if (!lido) throw new ErroPedido('Pedido não encontrado.', 404);
      const p = lido.dados;
      const reservaAtiva = p.reservadoPor && (Date.now() - (Date.parse(p.reservadoEm) || 0)) < RESERVA_VALIDA_MS;
      let dados;
      if (corpo.acao === 'cancelar') {
        if (p.reservadoPor !== usuario.sub) return jsonResponse({ ok: true });
        dados = { reservadoPor: null, reservadoNome: null, reservadoEm: null };
      } else {
        if (p.tipoEntrega === 'retirada') throw new ErroPedido('Este pedido é para o cliente retirar na loja.', 409);
        if (p.motoboyId || !['novo', 'preparo'].includes(p.status)) throw new ErroPedido('Este pedido já saiu com outro entregador.', 409);
        if (reservaAtiva && p.reservadoPor !== usuario.sub) throw new ErroPedido(`${p.reservadoNome || 'Outro entregador'} já reservou este pedido.`, 409);
        const minhas = (await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'reservadoPor', usuario.sub, 20))
          .filter(x => x.id !== pedidoId && ['novo', 'preparo'].includes(x.status) && !x.motoboyId && (Date.now() - (Date.parse(x.reservadoEm) || 0)) < RESERVA_VALIDA_MS);
        if (minhas.length >= 3) throw new ErroPedido('Você já reservou 3 pedidos. Busque esses primeiro.', 409);
        dados = { reservadoPor: usuario.sub, reservadoNome: String(entregador.nome || 'Entregador').slice(0, 40), reservadoEm: new Date() };
      }
      if (await fs.atualizarSeVersao(caminho, dados, lido.versao)) return jsonResponse({ ok: true });
    }
    throw new ErroPedido('Muita gente mexendo neste pedido agora. Tente de novo.', 409);
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('reservaMotoboy', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível reservar agora.' }, 500);
  }
}

async function turnoMotoboy(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo.', 401); }
    const fs = await firestore(env);
    const [ent0, loja] = await Promise.all([fs.ler(`lojas/${lojaId}/entregadores/${usuario.sub}`), fs.ler(`lojas/${lojaId}`)]);
    // Dono/balcão que fez entrega pelo app do entregador também encerra o turno e é acertado (fica na ficha da equipe)
    const entregador = ent0 || await fs.ler(`lojas/${lojaId}/equipe/${usuario.sub}`);
    const colPessoa = ent0 ? 'entregadores' : 'equipe';
    if (!entregador) throw new ErroPedido('Sua conta não é de entregador desta loja.', 403);
    if (entregador.desativado === true && entregador.papel !== 'dono') throw new ErroPedido(MSG_DESATIVADO, 403);
    if (entregador.foraDoLimite === true) throw new ErroPedido(MSG_LIMITE, 403);
    // 🏧 Caixas abertos (só os que têm gaveta): o motoboy escolhe em qual vai entregar o dinheiro
    if (corpo.acao === 'caixas') {
      const lista = (await caixasAbertosLista(fs, lojaId)).filter(c => c.gaveta);
      return jsonResponse({ caixas: lista.map(c => ({ turnoId: c.turnoId, nome: c.nome, operadorNome: c.operadorNome, ativo: c.ativo, vivoMin: c.vivoMin }))
        .sort((a, b) => Number(b.ativo) - Number(a.ativo)) });
    }
    // Caixa escolhido pelo motoboy (ao encerrar ou trocando depois): precisa estar aberto e ter gaveta
    let caixaEscolhido = null;
    if ((corpo.acao === 'encerrar' || corpo.acao === 'caixa') && corpo.caixaTurnoId) {
      const c = (await caixasAbertosLista(fs, lojaId)).find(x => x.turnoId === String(corpo.caixaTurnoId) && x.gaveta);
      if (!c) throw new ErroPedido('Este caixa fechou agora. Escolha outro caixa.', 409);
      caixaEscolhido = { turnoId: c.turnoId, terminalId: c.terminalId, nome: c.nome, operadorNome: c.operadorNome, em: new Date() };
    }
    if (corpo.acao === 'caixa') {
      if (!caixaEscolhido) throw new ErroPedido('Escolha o caixa.');
      const t0 = await fs.ler(`lojas/${lojaId}/turnosMotoboy/${usuario.sub}`);
      if (!t0 || t0.status !== 'aguardando_acerto') throw new ErroPedido('Encerre o turno primeiro.', 409);
      const ent0 = t0.entregaCaixa && t0.entregaCaixa.turnoId ? t0.entregaCaixa : null;
      await fs.atualizar(`lojas/${lojaId}/turnosMotoboy/${usuario.sub}`, { caixaEscolhido,
        ...(ent0 ? { entregaCaixa: { ...ent0, turnoId: caixaEscolhido.turnoId, terminalId: caixaEscolhido.terminalId, nome: caixaEscolhido.nome, operadorNome: caixaEscolhido.operadorNome, status: 'aguardando', em: new Date(), recusa: null } } : {}) });
    }
    // ▶️ Voltar a trabalhar depois de encerrar (20/12/2026): o turno volta a "aberto" e o acerto continua pendente
    // (o balcão acerta tudo junto depois). Nada de dinheiro muda; o aviso no caixa some.
    if (corpo.acao === 'reabrir') {
      const t0 = await fs.ler(`lojas/${lojaId}/turnosMotoboy/${usuario.sub}`);
      if (t0 && t0.status === 'aguardando_acerto') {
        await somarTrocoMotoboy(fs, lojaId, usuario.sub, (tAtual) => ({ fundoTrocoCentavos: Number(tAtual.fundoTrocoCentavos) || 0, status: 'aberto', caixaEscolhido: null, entregaCaixa: null, reabertoEm: new Date() }));
        await gravarLogPdv(fs, lojaId, { acao: 'MOTOBOY_REABRIU_TURNO', operadorId: usuario.sub, operadorNome: entregador.nome || 'Entregador', papel: 'motoboy', detalhes: {} }).catch(() => {});
      }
    }
    // Motoboy aponta que o valor/bairro de uma corrida está errado: fica "em disputa" e o balcão vê o alerta antes de pagar
    if (corpo.acao === 'divergencia') {
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9_]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
      const motivo = textoLimpo(corpo.motivo, 200);
      if (motivo.length < 3) throw new ErroPedido('Escreva o que está errado.');
      const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
      const p = await fs.ler(caminho);
      if (!p || p.motoboyId !== usuario.sub) throw new ErroPedido('Esta corrida não é sua.', 403);
      if (p.acertoId || p.repasseMotoboyStatus === 'pago') throw new ErroPedido('Esta corrida já foi paga. Fale com o balcão.', 409);
      if (p.repasseMotoboyStatus !== 'disputa') {
        await fs.atualizar(caminho, { repasseMotoboyStatus: 'disputa', divergenciaRepasse: { motivo, em: new Date() } });
        await gravarLogPdv(fs, lojaId, { acao: 'DIVERGENCIA_REPASSE', operadorId: usuario.sub, operadorNome: entregador.nome || 'Entregador', papel: 'motoboy', detalhes: { pedidoId, numeroPedido: p.numeroPedido || null, motivo } });
      }
    }
    // Chave Pix do motoboy (aparece para o balcão na hora de pagar por Pix)
    if (corpo.acao === 'pix') {
      const chave = textoLimpo(corpo.chavePix, 80);
      await fs.incrementar(`lojas/${lojaId}/${colPessoa}/${usuario.sub}`, {}, { chavePix: chave || null });
      entregador.chavePix = chave || null;
    }
    // Encerrar o turno no app = ele veio trabalhar hoje (conta a diária, mesmo sem entrega)
    if (corpo.acao === 'encerrar') await marcarPresenca(fs, lojaId, loja, usuario.sub, 'encerrou');
    let ext = await extratoTurno(fs, lojaId, usuario.sub, loja);
    // Já recebido no mês (acertos confirmados)
    const mes = diaDaLoja(loja).slice(0, 7);
    const [meus, pagos, contaAPagar] = await Promise.all([
      fs.consultarIgual(`lojas/${lojaId}`, 'acertos_motoboy', 'uid', usuario.sub, 500),
      fs.consultarIgual(`lojas/${lojaId}`, 'equipePagamentos', 'pessoaId', usuario.sub, 500).catch(() => []),
      fs.ler(`lojas/${lojaId}/equipeConta/${usuario.sub}`).catch(() => null)]);
    // O que ele já recebeu: acertos antigos (o ganho saía junto) + pagamentos da equipe (modelo novo)
    const recebidos = [
      ...meus.filter(a => a.confirmadoEm && !a.prestacao).map(a => ({ em: a.confirmadoEm, receberCentavos: Number(a.receberCentavos) || 0, entregas: Number(a.entregas) || 0, forma: a.pagoComo || null })),
      ...pagos.map(x => ({ em: x.em, receberCentavos: Number(x.valorCentavos) || 0, entregas: Number(x.entregas) || 0, forma: x.pagoComo || null, ...(x.valeAbatidoCentavos ? { valeAbatidoCentavos: Number(x.valeAbatidoCentavos) || 0 } : {}) }))
    ].filter(x => x.em).sort((a, b) => String(b.em).localeCompare(String(a.em)));
    const doMes = recebidos.filter(a => diaDaLoja(loja, new Date(a.em)).slice(0, 7) === mes);
    ext = { ...ext, recebidoMesCentavos: doMes.reduce((a, x) => a + x.receberCentavos, 0), acertosMes: doMes.length, chavePix: entregador.chavePix || null,
      // Guardado para o próximo pagamento (já acertou o dinheiro, falta a loja pagar o ganho)
      aPagarCentavos: Number(contaAPagar && contaAPagar.aPagarCentavos) || 0, valeCentavos: Math.max(0, Number(contaAPagar && contaAPagar.valeCentavos) || 0), freqPagamento: (contaAPagar && contaAPagar.freq) || null, ultimoPagamentoEm: (contaAPagar && contaAPagar.ultimoPagamentoEm) || null,
      cicloDesdeEm: (contaAPagar && contaAPagar.cicloDesdeEm) || null, ...(contaAPagar ? combinadoDaConta(contaAPagar) : {}),
      // Histórico do que já foi pago (aba Acerto)
      acertosRecentes: recebidos.slice(0, 10),
      historicoAcertos: { semana: { qtd: recebidos.filter(a => Date.parse(a.em) >= Date.now() - 7 * 86400000).length, centavos: recebidos.filter(a => Date.parse(a.em) >= Date.now() - 7 * 86400000).reduce((x, a) => x + a.receberCentavos, 0) },
        mes: { qtd: recebidos.filter(a => Date.parse(a.em) >= Date.now() - 30 * 86400000).length, centavos: recebidos.filter(a => Date.parse(a.em) >= Date.now() - 30 * 86400000).reduce((x, a) => x + a.receberCentavos, 0) } } };
    // 🏧 Onde foi o último acerto (em qual caixa ele entregou o dinheiro e quem conferiu)
    const ult = meus.filter(a => a.confirmadoEm).sort((a, b) => String(b.confirmadoEm).localeCompare(String(a.confirmadoEm)))[0];
    if (ult) ext.ultimoAcerto = { em: ult.confirmadoEm, caixaNome: ult.caixaNome || null, porNome: textoLimpo(String(ult.confirmadoPorNome || '').split(/\s+/)[0], 30) || null,
      devolveuCentavos: Number(ult.devolverCentavos) || 0 };
    // 💰 Acertos já feitos e ainda não pagos (guardados em "A pagar") desde o último pagamento: data, entregas e valor de cada um
    if (ext.aPagarCentavos > 0) {
      try {
        const corte = contaAPagar && contaAPagar.ultimoPagamentoEm ? String(contaAPagar.ultimoPagamentoEm) : '';
        ext.guardadoLista = (await fs.consultarIgual(`lojas/${lojaId}`, 'equipeLanc', 'pessoaId', usuario.sub, 300)).filter(l => l.em && String(l.em) > corte)
          .sort((x, y) => String(y.em).localeCompare(String(x.em))).slice(0, 30)
          .map(l => ({ em: l.em, valorCentavos: Number(l.valorCentavos) || 0, entregas: Number(l.entregas) || 0 }));
      } catch (err) { console.error('guardado motoboy', err.message); ext.guardadoLista = []; }
    }
    try { ext.pagoHistorico = await fs.somarPagoMotoboy(lojaId, usuario.sub); } catch (err) { console.error('soma pago motoboy', err.message); }
    if (corpo.acao === 'encerrar') {
      if (ext.emRota) throw new ErroPedido('Conclua as entregas em rota antes de encerrar o turno.', 409);
      // 💵💳 O que ele diz que vai entregar no caixa (app novo): dinheiro e comprovantes da maquininha
      const valorOk = (v) => { const n = Math.round(Number(v)); return Number.isInteger(n) && n >= 0 && n <= 5000000 ? n : null; };
      const informa = 'dinheiroCentavos' in corpo || 'cartaoCentavos' in corpo;
      const dinInf = valorOk(corpo.dinheiroCentavos), cartInf = valorOk(corpo.cartaoCentavos || 0);
      if (informa && (dinInf === null || cartInf === null)) throw new ErroPedido('Valor inválido.');
      // 🏧 Com 2 ou mais caixas abertos e dinheiro para devolver, ele diz em qual caixa vai entregar
      if (!caixaEscolhido) {
        const abertos = (await caixasAbertosLista(fs, lojaId)).filter(c => c.gaveta);
        const devolve = (Number(ext.dinheiroRecebidoCentavos) || 0) + (Number(ext.fundoTrocoCentavos) || 0);
        if (abertos.length > 1 && devolve > 0) return jsonResponse({ erro: 'Escolha em qual caixa você vai entregar o dinheiro.', codigo: 'escolherCaixa',
          caixas: abertos.map(c => ({ turnoId: c.turnoId, nome: c.nome, operadorNome: c.operadorNome })) }, 409);
        if (abertos.length === 1) caixaEscolhido = { turnoId: abertos[0].turnoId, terminalId: abertos[0].terminalId, nome: abertos[0].nome, operadorNome: abertos[0].operadorNome, em: new Date() };
      }
      // Só marca o turno como encerrado, sem regravar o troco: um troco enviado pelo caixa no mesmo instante não some.
      // (O troco que vale é o que está gravado agora; status e hora são gravados só se ninguém mexeu no documento no meio.)
      let entregaCaixa = null;
      const fundo = await somarTrocoMotoboy(fs, lojaId, usuario.sub, (tAtual) => {
        const f = Number(tAtual.fundoTrocoCentavos) || 0;
        entregaCaixa = informa && caixaEscolhido ? { turnoId: caixaEscolhido.turnoId, terminalId: caixaEscolhido.terminalId, nome: caixaEscolhido.nome, operadorNome: caixaEscolhido.operadorNome,
          dinheiroCentavos: dinInf, cartaoCentavos: cartInf, esperadoDinheiroCentavos: (Number(ext.dinheiroRecebidoCentavos) || 0) + f, esperadoCartaoCentavos: Number(ext.cartaoCentavos) || 0,
          status: 'aguardando', em: new Date(), recusa: null } : null;
        return { fundoTrocoCentavos: f, status: 'aguardando_acerto', encerradoEm: new Date(), nome: entregador.nome || tAtual.nome || 'Entregador',
          caixaEscolhido: caixaEscolhido || null, entregaCaixa };
      });
      ext = { ...ext, status: 'aguardando_acerto', caixaEscolhido: caixaEscolhido || null, entregaCaixa, fundoTrocoCentavos: fundo, devolverCentavos: ext.dinheiroRecebidoCentavos + fundo, saldoCentavos: ext.receberCentavos - (ext.dinheiroRecebidoCentavos + fundo) };
    }
    if (corpo.acao === 'caixa') ext = { ...ext, caixaEscolhido };
    return jsonResponse(ext);
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('turnoMotoboy', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível carregar o extrato.' }, 500);
  }
}

// Caixa aberto agora (lojas/{id}/publico/estado) → id do turno, ou null
async function caixaAberto(fs, lojaId) {
  const est = await fs.ler(`lojas/${lojaId}/publico/estado`);
  return est && est.caixaAberto && est.turnoId ? String(est.turnoId) : null;
}
// 🏧 Caixas abertos agora (20/12/2026): com 2 ou mais caixas o acerto do motoboy precisa dizer em qual entrou o dinheiro.
// Devolve [{ turnoId, terminalId, nome, operadorNome, numeroTurno, gaveta }] (gaveta = tem gaveta de dinheiro).
const CAIXA_VIVO_MIN = 3;
// 🔐 Acerto do motoboy com o PIN de quem está no caixa (pedido do dono, 21/12/2026): a operadora do caixa aberto em nome dela
// (e o gerente) confirma com o PIN dela, sem o supervisor. Quem não está num caixa aberto continua pedindo o supervisor.
function pinProprioNoAcerto(abertos, quem, papel, gerente, turnoId) {
  if (papel === 'dono') return null;
  const meu = abertos.find(c => c.operadorId === quem) || null;
  if (meu && (!turnoId || String(turnoId) === meu.turnoId)) return { turnoId: meu.turnoId };
  if (gerente) return { turnoId: null };
  return null;
}
async function conferirPinProprio(fs, lojaId, uid, papel, pin, motivo, extra = {}) {
  if (papel === 'dono') return 'dono';
  if (await pinBloqueadoFs(fs, lojaId, uid)) throw new ErroPedido('Muitas tentativas erradas. Aguarde 10 minutos ou chame o dono.', 429);
  const p = String(pin || '').trim();
  if (!p) throw new ErroPedido('Digite o seu PIN.', 403);
  const meu = await fs.ler(`lojas/${lojaId}/segredos/pinOp_${uid}`);
  const ok = Boolean(meu) && /^\d{4}$/.test(p) && (await hashPin(meu.sal, p)) === meu.hash;
  // O PIN do supervisor (dono ou gerente) também vale: ele pode vir ajudar no caixa
  const sup = ok ? null : await conferirPinSupervisorFs(fs, lojaId, uid, p).catch(() => null);
  const supOk = Boolean(sup && sup.ok);
  try { await gravarLogPdv(fs, lojaId, { acao: 'PIN', operadorId: uid, papel, ...extra, detalhes: { motivo: textoLimpo(motivo), autorizado: ok || supOk, proprio: ok, ...(supOk && sup.por === 'gerente' ? { supervisor: 'gerente', supervisorId: sup.supUid, supervisorNome: sup.supNome } : {}) } }); } catch (_) {}
  if (supOk) return 'pin';
  if (!ok) {
    await anotarErroPinFs(fs, lojaId, uid);
    if (!meu) throw new ErroPedido('Você ainda não tem o seu PIN. Crie o seu PIN no Modo Caixa (ou digite o PIN do supervisor).', 409);
    throw new ErroPedido('O seu PIN está errado.', 403);
  }
  return 'pin_proprio';
}
async function caixasAbertosLista(fs, lojaId) {
  const base = `lojas/${lojaId}`;
  const [turnos, terminais] = await Promise.all([
    fs.consultarIgual(base, 'turnos', 'status', 'aberto', 30).catch(() => []),
    fs.listar(`${base}/terminais`).catch(() => [])]);
  const term = new Map(terminais.map(t => [t.id, t]));
  return turnos.map(t => {
    const tm = t.terminalId ? term.get(t.terminalId) : null;
    const nome = textoLimpo((tm && tm.nome) || (t.terminalId ? `Caixa ${String(t.terminalId).replace(/^CX/, '').padStart(2, '0')}` : 'Caixa da loja'), 40);
    const vivo = msDe(t.caixaVivoEm);
    const vivoMin = vivo ? Math.max(0, Math.floor((Date.now() - vivo) / 60000)) : null;
    return { turnoId: t.id, terminalId: t.terminalId || null, nome, operadorNome: textoLimpo(String(t.operadorNome || '').split(/\s+/)[0], 30) || null,
      operadorId: t.operadorId || t.abertoPor || null,
      numeroTurno: Number(t.numeroTurno) || null, gaveta: !tm || tm.possuiGavetaDinheiro !== false,
      // 🟢 Tela do caixa aberta agora (21/12/2026): o PDV/painel do caixa confere os avisos a cada 20 s e marca caixaVivoEm (no máx. 1 vez/min)
      vivoMin, ativo: vivoMin !== null && vivoMin <= CAIXA_VIVO_MIN };
  }).sort((a, b) => a.nome.localeCompare(b.nome));
}
// Lança um movimento de dinheiro na gaveta do caixa aberto (troco do motoboy, acerto). Sem caixa aberto: não lança.
async function lancarNoCaixa(fs, lojaId, mov, turnoEscolhido = null) {
  try {
    const turnoId = turnoEscolhido || await caixaAberto(fs, lojaId);
    if (!turnoId) return false;
    await fs.adicionarNaLista(`lojas/${lojaId}/turnos/${turnoId}`, 'movimentos', [{ ...mov, valorCentavos: Math.round(mov.valorCentavos), em: new Date(), id: crypto.randomUUID() }]);
    return true;
  } catch (err) { console.error('lancarNoCaixa', err && err.message); return false; }
}

// Grava o troco do motoboy (turnosMotoboy/{uid}) só se ninguém mudou o documento desde a leitura; senão lê de novo e refaz.
// montar(tAtual) devolve os campos a gravar (e pode recusar com ErroPedido). Devolve o fundoTrocoCentavos gravado.
async function somarTrocoMotoboy(fs, lojaId, uid, montar) {
  const caminho = `lojas/${lojaId}/turnosMotoboy/${uid}`;
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const lido = await fs.lerComVersao(caminho);
    const dados = montar((lido && lido.dados) || {});
    const ok = lido ? await fs.atualizarSeVersao(caminho, dados, lido.versao) : await fs.criarSeNaoExiste(caminho, dados);
    if (ok) return dados.fundoTrocoCentavos;
  }
  throw new ErroPedido('Outro caixa mexeu no troco deste motoboy agora. Confira o valor e tente de novo.', 409);
}
// Troco com o motoboy: o app dele lê este espelho (entregadores/{uid}) para atualizar o card "Troco levado" na hora
async function espelharTroco(fs, lojaId, uid, centavos) {
  const dados = { trocoLevadoCentavos: Math.max(0, Math.round(centavos)), trocoAtualizadoEm: new Date() };
  try { await fs.atualizar(`lojas/${lojaId}/entregadores/${uid}`, dados); }
  catch (_) {
    // v301: dono/equipe/frota entregando pode não ter cadastro de entregador; cria só o espelho
    // do troco (inativo, fora das listas) para o app dele liberar a trava na hora.
    try { await fs.criarSeNaoExiste(`lojas/${lojaId}/entregadores/${uid}`, { ...dados, nome: 'Entregador', ativo: false, soEspelhoTroco: true }); }
    catch (err) { console.error('espelharTroco', err && err.message); }
  }
}
// No acerto: as saídas de troco "em trânsito" daquele motoboy viram "devolvido" (o dinheiro voltou no acerto)
const ISO_DATA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
async function marcarTrocoDevolvido(fs, lojaId, uid, turnoIds, acertoId) {
  const reviver = (m) => { if (!m || typeof m !== 'object') return m; const o = { ...m }; for (const k of Object.keys(o)) if (typeof o[k] === 'string' && ISO_DATA.test(o[k])) o[k] = new Date(o[k]); return o; };
  for (const tid of [...new Set(turnoIds.filter(t => /^[A-Za-z0-9]{6,40}$/.test(String(t || ''))))].slice(0, 20)) {
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      try {
        const r = await fs.lerComVersao(`lojas/${lojaId}/turnos/${tid}`);
        if (!r) break;
        const movs = Array.isArray(r.dados.movimentos) ? r.dados.movimentos : [];
        let mudou = false;
        const novos = movs.map(m => {
          const o = reviver(m);
          if (o && o.tipo === 'troco_motoboy' && o.motoboyId === uid && o.status === 'em_transito') { mudou = true; return { ...o, status: 'devolvido', devolvidoEm: new Date(), acertoId }; }
          return o;
        });
        if (!mudou) break;
        await fs.atualizarSeVersao(`lojas/${lojaId}/turnos/${tid}`, { movimentos: novos }, r.versao);
        break;
      } catch (err) { console.error('marcarTrocoDevolvido', tid, err && err.message); }
    }
  }
}

// Balcão: turnos dos motoboys, troco inicial, confirmação do acerto e histórico
// Caixa onde o dinheiro entra/sai: o turno do caixa do PDV (se veio) ou o caixa principal
async function caixaDoAcerto(fs, lojaId, corpo, emDinheiro) {
  let turnoId = null, terminalId = null;
  if (corpo.turnoId) {
    const tid = String(corpo.turnoId);
    const tu = /^[A-Za-z0-9]{6,40}$/.test(tid) ? await fs.ler(`lojas/${lojaId}/turnos/${tid}`) : null;
    if (!tu || tu.status !== 'aberto') throw new ErroPedido('O turno deste caixa não está aberto.', 409);
    turnoId = tid; terminalId = tu.terminalId || (TERMINAL_OK.test(String(corpo.terminalId || '')) ? String(corpo.terminalId) : null);
    if (terminalId && emDinheiro) {
      const term = await fs.ler(`lojas/${lojaId}/terminais/${terminalId}`);
      if (term && !term.possuiGavetaDinheiro) throw new ErroPedido('Este caixa não tem gaveta de dinheiro: pague por Pix ou use o caixa com gaveta.', 409);
    }
  } else turnoId = await caixaAberto(fs, lojaId);
  return { turnoId, terminalId };
}
// Trava de saldo físico: a gaveta precisa ter as cédulas para pagar
async function conferirGaveta(fs, lojaId, turnoId, precisa, entra = 0) {
  if (!(precisa > 0)) return;
  if (!turnoId) throw new ErroPedido('O caixa está fechado: não dá para pagar com dinheiro da gaveta. Pague por Pix ou abra o caixa.', 409);
  const saldo = await saldoGaveta(fs, lojaId, turnoId);
  if (saldo !== null && saldo + entra < precisa) {
    const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    throw new ErroPedido(`A gaveta deste caixa tem só ${brl(Math.max(0, saldo + entra))} e o pagamento é de ${brl(precisa)}. Pague por Pix ou por outro caixa.`, 409);
  }
}
const FREQ_PAGAMENTO = ['dia', 'semana', 'quinzena', 'mes'];
// Campos do pagamento combinado que vão para as telas (sem a conta inteira)
function combinadoDaConta(c) {
  return { formaPagamento: ['pix', 'dinheiro'].includes(c.formaPagamento) ? c.formaPagamento : null,
    diaSemana: Number.isInteger(c.diaSemana) ? c.diaSemana : null, diaMes: Number.isInteger(c.diaMes) ? c.diaMes : null,
    chavePixCombinada: c.chavePixCombinada || null };
}
// Próximo dia de pagamento ("AAAA-MM-DD", no fuso da loja). Mesma conta de js/pagamento-combinado.js
function vencimentoCombinado(loja, c, agora = new Date()) {
  if (!c || !FREQ_PAGAMENTO.includes(c.freq)) return null;
  const baseBruta = c.ultimoPagamentoEm || c.cicloDesdeEm;
  const [a, m, d] = diaDaLoja(loja, baseBruta ? new Date(baseBruta) : agora).split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  if (!baseBruta) dt.setUTCDate(dt.getUTCDate() - 1);
  const iso = (x) => x.toISOString().slice(0, 10);
  if (c.freq === 'semana' && Number.isInteger(c.diaSemana)) { dt.setUTCDate(dt.getUTCDate() + 1); while (dt.getUTCDay() !== c.diaSemana) dt.setUTCDate(dt.getUTCDate() + 1); return iso(dt); }
  if (c.freq === 'mes' && Number.isInteger(c.diaMes)) {
    const fim = (ano, mes) => new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
    let ano = dt.getUTCFullYear(); let mes = dt.getUTCMonth();
    let alvo = new Date(Date.UTC(ano, mes, Math.min(c.diaMes, fim(ano, mes))));
    if (alvo <= dt) { mes += 1; if (mes > 11) { mes = 0; ano += 1; } alvo = new Date(Date.UTC(ano, mes, Math.min(c.diaMes, fim(ano, mes)))); }
    return iso(alvo);
  }
  dt.setUTCDate(dt.getUTCDate() + ({ dia: 1, semana: 7, quinzena: 15, mes: 30 })[c.freq]);
  return iso(dt);
}
const NOME_TIPO_EQUIPE = { garcom: 'garçom', caixinha: 'caixinha dos garçons', motoboy: 'motoboy', balcao: 'balcão', cozinha: 'separador' };
// 💸 Vale também para o balcão e o separador (21/12/2026, pedido do dono): eles não têm ganho guardado no app, então o vale
// é descontado do salário pelo botão ✂ Descontar do salário (sem dinheiro, fica no histórico e na auditoria).
const PAPEIS_VALE_EQUIPE = ['balcao', 'cozinha'];
const idAleatorio = (pre) => pre + [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
// 💸 Vale (adiantamento além do que a pessoa já ganhou), pedido do dono em 20/12/2026: fica em equipeConta.valeCentavos e é
// descontado sozinho dos próximos pagamentos. Limite por pessoa: lojas/{id}.limiteValeCentavos (padrão R$ 300; 0 = sem vale; máx R$ 5.000).
const LIMITE_VALE_PADRAO = 30000;
const limiteValeEquipe = (loja) => { const v = loja && loja.limiteValeCentavos; if (v === undefined || v === null || v === '') return LIMITE_VALE_PADRAO; const n = Math.round(Number(v)); return Number.isInteger(n) && n > 0 ? Math.min(n, 500000) : 0; };
// O que falta pagar de fato (guardado menos o vale que a pessoa ainda deve)
const liquidoEquipe = (c) => Math.max(0, (Number(c && c.aPagarCentavos) || 0) - Math.max(0, Number(c && c.valeCentavos) || 0));
const brl = (c) => ((Number(c) || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
// Só o dono dá vale: logado como dono ou com o PIN do DONO (o PIN do gerente não vale aqui)
async function exigirDonoParaVale(fs, lojaId, uid, papel, pin, extra = {}) {
  if (papel === 'dono') return 'dono';
  if (await pinBloqueadoFs(fs, lojaId, uid)) throw new ErroPedido('Muitas tentativas erradas. Aguarde 10 minutos ou chame o dono.', 429);
  if (!String(pin || '').trim()) throw new ErroPedido('Vale além do que a pessoa ganhou: digite o PIN do dono.', 403);
  const r = await conferirPinSupervisorFs(fs, lojaId, uid, pin);
  if (r.semPin) throw new ErroPedido('O dono ainda não criou o PIN (⚙ Configurações → 🔐 PIN do dono).', 409);
  const ok = r.ok && r.por === 'dono';
  try { await gravarLogPdv(fs, lojaId, { acao: 'PIN', operadorId: uid, papel, ...extra, detalhes: { motivo: 'dar vale além do que a pessoa ganhou', autorizado: ok, ...(r.por === 'gerente' ? { recusado: 'PIN de gerente não vale para vale' } : {}) } }); } catch (_) {}
  if (!ok) { await anotarErroPinFs(fs, lojaId, uid); throw new ErroPedido(r.por === 'gerente' ? 'Vale além do que a pessoa ganhou só com o PIN do dono (o do gerente não vale aqui).' : 'PIN do dono errado.', 403); }
  return 'pin';
}

// Paga (no todo ou em parte) o que a pessoa tem em "A pagar". Grava o pagamento e, se for em dinheiro, a saída na gaveta.
// Vale que a pessoa deve é descontado primeiro. `vale` (o dono autorizou) deixa pagar além do que ela ganhou, até o limite da loja.
// 💸 soVale (21/12/2026, pedido do dono): "Abater o vale" sem pagar nada. O que ela ganhou quita o vale que ela deve
// (até o menor dos dois), sem dinheiro nem Pix e sem lançamento na gaveta. Sobra de vale continua para o próximo pagamento;
// sobra de ganho continua em "A pagar" (paga depois do jeito normal).
async function pagarEquipe(fs, lojaId, { pessoaId, valorCentavos, pagoComo, turnoId, terminalId, quem, nomeQuem, autorizado, dividirEntre, origem, vale = null, loja = null, soVale = false }) {
  const caminho = `lojas/${lojaId}/equipeConta/${pessoaId}`;
  let lido = await fs.lerComVersao(caminho);
  if (!lido && vale && vale.nova) {
    // Primeira vez (ninguém nunca recebeu nada guardado): cria a conta só para o vale
    await fs.criarSeNaoExiste(caminho, { nome: vale.nova.nome, tipo: vale.nova.tipo, aPagarCentavos: 0, lancamentos: 0, criadoEm: new Date() });
    lido = await fs.lerComVersao(caminho);
  }
  if (!lido) throw new ErroPedido('Não há nada a pagar para esta pessoa.', 404);
  const c = lido.dados;
  const saldo = Number(c.aPagarCentavos) || 0;
  const devia = Math.max(0, Number(c.valeCentavos) || 0);
  const liquido = Math.max(0, saldo - devia);
  if (soVale) {
    if (!devia) throw new ErroPedido('Esta pessoa não deve vale.', 409);
    if (!saldo) throw new ErroPedido(`Nada guardado para abater: o vale de ${brl(devia)} continua para o próximo pagamento.`, 409);
    if (c.tipo === 'caixinha') throw new ErroPedido('A caixinha dos garçons não tem vale.', 409);
    pagoComo = 'vale';
  }
  const valor = soVale ? 0 : valorCentavos == null ? liquido : Math.round(Number(valorCentavos));
  if (!soVale && (!Number.isInteger(valor) || valor < 1)) throw new ErroPedido(devia && !liquido && valorCentavos == null ? `Nada a pagar em dinheiro: o vale de ${brl(devia)} cobre tudo o que está guardado. Use 💸 Abater o vale.` : 'Valor inválido.');
  // O vale que ela deve sai primeiro do que ela ganhou; pagar além do que sobra é vale novo (precisa do dono)
  const valeAbatido = Math.min(devia, saldo);
  const valeNovo = Math.max(0, valor - liquido);
  const saldoDepois = Math.max(0, liquido - valor);
  const valeDepois = devia - valeAbatido + valeNovo;
  if (valeNovo > 0) {
    if (!vale) throw new ErroPedido(`O saldo a pagar é ${brl(liquido)}${devia ? ` (já descontado o vale de ${brl(devia)})` : ''}. Para pagar mais, use 💸 Dar vale (só o dono).`, 409);
    if (c.tipo === 'caixinha') throw new ErroPedido('A caixinha dos garçons não recebe vale. Dê o vale para o garçom.', 409);
    const limite = limiteValeEquipe(loja);
    if (!limite) throw new ErroPedido('A loja não dá vale além do que a pessoa ganhou (⚙ Caixa e taxas → limite de vale = 0).', 409);
    if (valeDepois > limite) throw new ErroPedido(`O vale passaria do limite de ${brl(limite)} por pessoa${devia ? ` (já deve ${brl(devia)})` : ''}. O máximo agora é ${brl(liquido + Math.max(0, limite - (devia - valeAbatido)))}.`, 409);
  }

  let partes = null;
  if (c.tipo === 'caixinha') {
    const lista = (Array.isArray(dividirEntre) ? dividirEntre : []).slice(0, 30)
      .map(x => ({ id: idPessoa(x && x.id), nome: textoLimpo(x && x.nome, 40) || 'Garçom' })).filter((x, i, arr) => x.id && arr.findIndex(y => y.id === x.id) === i);
    if (!lista.length) throw new ErroPedido('Marque os garçons que vão dividir a caixinha.');
    const cada = Math.floor(valor / lista.length);
    let resto = valor - cada * lista.length;
    partes = lista.map(x => ({ ...x, centavos: cada + (resto-- > 0 ? 1 : 0) }));
  }
  // 💸 Vale do garçom na caixinha (21/12/2026, pedido do dono: mesma lógica do motoboy): a parte de quem deve vale paga
  // primeiro o vale dele (até o menor dos dois); só o resto sai em dinheiro/Pix. Tudo gravado junto (conta de cada garçom).
  const contasGarcom = [];
  let valeCaixinha = 0;
  if (partes) {
    for (const x of partes) {
      const lg = await fs.lerComVersao(`lojas/${lojaId}/equipeConta/${x.id}`).catch(() => null);
      const deve = Math.max(0, Number(lg && lg.dados && lg.dados.valeCentavos) || 0);
      const ab = Math.min(deve, x.centavos);
      x.recebeCentavos = x.centavos - ab;
      if (ab) { x.valeAbatidoCentavos = ab; x.valeDepoisCentavos = deve - ab; valeCaixinha += ab; contasGarcom.push({ x, lg, deve, ab }); }
    }
  }
  // O que sai de fato (dinheiro/Pix): na caixinha, descontados os vales dos garçons
  const sai = partes ? partes.reduce((a, x) => a + x.recebeCentavos, 0) : valor;
  if (partes && !sai) pagoComo = 'vale';
  if (pagoComo === 'dinheiro') await conferirGaveta(fs, lojaId, turnoId, sai);
  const pagamentoId = idAleatorio('p_');
  const agora = new Date();
  const nome = String(c.nome || 'Equipe');
  // Pagamento em parte (a gaveta não tinha tudo): o ciclo continua contando desde o último pagamento COMPLETO
  // (lista do que está guardado, dia do próximo aviso e entregas cobertas ficam certos); só a quitação fecha o ciclo.
  // Só vale (nada guardado): não fecha ciclo nenhum.
  const quita = saldo > 0 && saldoDepois === 0;
  // Motoboy: quantas entregas este pagamento cobre (acertos guardados desde o último pagamento), para o "Já recebido" dele
  let entregas = 0;
  if (c.tipo === 'motoboy' && quita) {
    try {
      const corte = c.ultimoPagamentoEm ? String(c.ultimoPagamentoEm) : '';
      entregas = (await fs.consultarIgual(`lojas/${lojaId}`, 'equipeLanc', 'pessoaId', pessoaId, 300))
        .filter(l => l.em && String(l.em) > corte).reduce((a, l) => a + (Number(l.entregas) || 0), 0);
    } catch (err) { console.error('entregas do pagamento', err && err.message); }
  }
  // 🧾 De onde saiu o dinheiro (auditoria): caixa (gaveta), Pix ou banco; vale abatido não tem saída
  const origemDinheiro = sai > 0 ? ({ dinheiro: 'caixa', pix: 'pix', banco: 'banco' })[pagoComo] || null : null;
  const pagamento = { pessoaId, nome, tipo: c.tipo || 'garcom', valorCentavos: sai, ...(origemDinheiro ? { origemDinheiro } : {}), ...(partes ? { caixinhaCentavos: valor } : {}), ...(entregas ? { entregas } : {}), saldoAntesCentavos: saldo, saldoDepoisCentavos: saldoDepois,
    ...(devia || valeDepois ? { valeAntesCentavos: devia, valeDepoisCentavos: valeDepois } : {}), ...(valeAbatido || valeCaixinha ? { valeAbatidoCentavos: valeAbatido + valeCaixinha } : {}), ...(valeNovo ? { vale: true, valeCentavos: valeNovo, ...(vale && vale.motivo ? { motivoVale: vale.motivo } : {}) } : {}),
    ...(soVale ? { soVale: true, ...(quita ? { quitadoComVale: true } : {}) } : {}),
    pagoComo, em: agora, por: quem, porNome: nomeQuem || null, autorizadoPor: autorizado === 'pin' ? 'Supervisor (PIN)' : 'Dono', turnoId: pagoComo === 'dinheiro' ? turnoId : null, terminalId: terminalId || null,
    desdeEm: c.ultimoPagamentoEm || c.cicloDesdeEm || null, ...(partes ? { partes } : {}), ...(origem || {}) };
  const ok = await fs.gravarJuntos([
    { caminho, dados: { ...(quita ? { aPagarCentavos: 0, ultimoPagamentoEm: agora, ultimoPagamentoCentavos: valor } : { aPagarCentavos: saldoDepois, ultimoParcialEm: agora, ultimoParcialCentavos: valor }),
      ...(devia || valeDepois ? { valeCentavos: valeDepois } : {}), ...(valeNovo ? { ultimoValeEm: agora, ultimoValeCentavos: valeNovo } : {}) }, mascara: true, versao: lido.versao },
    { caminho: `lojas/${lojaId}/equipePagamentos/${pagamentoId}`, novo: true, dados: pagamento },
    ...contasGarcom.map(({ x, lg, deve, ab }) => ({ caminho: `lojas/${lojaId}/equipeConta/${x.id}`, mascara: true, versao: lg.versao,
      dados: { valeCentavos: deve - ab, ultimoValeAbatidoEm: agora, ultimoValeAbatidoCentavos: ab } }))]);
  if (!ok) throw new ErroPedido('Alguém mexeu nesta conta agora. Abra de novo e confira.', 409);
  let noCaixa = false;
  if (pagoComo === 'dinheiro') {
    noCaixa = await lancarNoCaixa(fs, lojaId, { tipo: 'pagamento_equipe', valorCentavos: sai, descricao: `${valeNovo ? 'Vale/pagamento' : 'Pagamento'} ${NOME_TIPO_EQUIPE[c.tipo] || 'equipe'} ${nome}${partes ? ` (${partes.length} garçons)` : ''}`,
      por: quem, pagamentoId, pessoaId, tipoPessoa: c.tipo || null, autorizadoPor: pagamento.autorizadoPor }, turnoId);
  }
  // Motoboy quitado por inteiro: as corridas guardadas viram "pagas"
  if (c.tipo === 'motoboy' && quita) {
    try {
      const ped = await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'repasseMotoboyStatus', 'a_pagar', 2000);
      const meus = ped.filter(p => p.motoboyId === pessoaId);
      if (meus.length) await fs.atualizarVarios(meus.map(p => ({ caminho: `lojas/${lojaId}/pedidos/${p.id}`, dados: { repasseMotoboyStatus: 'pago', repasseQuitadoEm: agora, repassePagamentoId: pagamentoId } })));
    } catch (err) { console.error('corridas pagas', err && err.message); }
  }
  await gravarLogPdv(fs, lojaId, { operadorId: quem, operadorNome: nomeQuem, terminalId, turnoId, acao: 'PAGAMENTO_EQUIPE', autorizadoPor: autorizado,
    detalhes: { pagamentoId, pessoaId, nome, tipo: c.tipo || null, valorCentavos: sai, pagoComo, ...(origemDinheiro ? { origemDinheiro } : {}),
      ...(pagamento.caixaNome ? { caixaNome: pagamento.caixaNome, ...(pagamento.caixaOperadorNome ? { caixaOperadorNome: pagamento.caixaOperadorNome } : {}) } : {}), ...(partes ? { caixinhaCentavos: valor, ...(valeCaixinha ? { valeGarcons: valeCaixinha } : {}) } : {}), ...(valeNovo ? { vale: valeNovo, deveDepois: valeDepois } : {}), ...(valeAbatido ? { valeAbatido } : {}),
      ...(soVale ? { soVale: true, deveDepois: valeDepois, aPagarDepois: saldoDepois } : {}) } });
  return { pagamento: { id: pagamentoId, ...pagamento, em: agora.toISOString() }, noCaixa };
}

// v302: lista da janela "Troco para o motoboy" (painel e PDV chamam trocoOpcoes).
// Causa do dono sumir ao vivo mesmo após a v301: a lista dependia SÓ da consulta de pedidos
// status='entrega' limitada a 40 sem ordem — pedido fora dessa página (ou ainda 'pronto'/'preparo'
// na bag) e o motoboy não aparecia. Agora são três fontes que se completam: cadastro, pedidos
// na mão (entrega/pronto/preparo) e turno de motoboy aberto — quem está entregando sempre aparece.
function montarOpcoesTroco({ ents = [], equipe = [], turnosMb = [], pedidosAbertos = [], loja = null } = {}) {
  const tm = new Map(turnosMb.map(t => [t.id, t]));
  const naMao = pedidosAbertos.filter(p => p.motoboyId && ['entrega', 'pronto', 'preparo'].includes(p.status));
  const rota = new Map();
  naMao.forEach(p => rota.set(p.motoboyId, (rota.get(p.motoboyId) || 0) + 1));
  const porUid = new Map();
  const por = (uid, nome) => {
    if (!uid) return;
    const t = tm.get(uid) || {};
    const atual = porUid.get(uid);
    if (atual) { if ((!atual.nome || atual.nome === 'Entregador') && nome) atual.nome = nome; return; }
    porUid.set(uid, { uid, nome: nome || 'Entregador', trocoCentavos: Number(t.fundoTrocoCentavos) || 0,
      encerrado: t.status === 'aguardando_acerto', emRota: rota.get(uid) || 0, noTurno: tm.has(uid) || rota.has(uid) });
  };
  // 1) Quem está com entrega na mão vem primeiro na montagem (dono, equipe ou frota, com ou sem cadastro)
  naMao.forEach(p => por(p.motoboyId, String(p.motoboyNome || '').trim() || (loja && loja.donoUid === p.motoboyId ? 'Dono (entregando)' : 'Entregador (app)')));
  // 2) Turno de motoboy aberto (ou aguardando acerto): está trabalhando, pode precisar de troco
  turnosMb.filter(t => t.status === 'aberto' || t.status === 'aguardando_acerto' || rota.has(t.id))
    .forEach(t => por(t.id, String(t.nome || '').trim() || (loja && loja.donoUid === t.id ? 'Dono (entregando)' : 'Entregador (app)')));
  // 3) Cadastrados ativos (espelho de troco só entra se estiver entregando/no turno, pelas fontes acima)
  ents.filter(e => e.ativo !== false && !e.soEspelhoTroco).slice(0, 60).forEach(e => por(e.id, e.nome));
  equipe.filter(m => rota.has(m.id)).forEach(m => por(m.id, m.nome));
  if (loja && loja.donoUid && rota.has(loja.donoUid)) por(loja.donoUid, 'Dono (entregando)');
  const entregadores = [...porUid.values()].sort((a, b) => (Number(b.emRota > 0) - Number(a.emRota > 0)) || (Number(b.noTurno) - Number(a.noTurno)) || a.nome.localeCompare(b.nome));
  const pedidos = pedidosAbertos.filter(p => p.tipoEntrega === 'entrega')
    .sort((a, b) => String(b.criadoEm || '').localeCompare(String(a.criadoEm || ''))).slice(0, 60).map(p => {
      const total = Number(p.totalCentavos) || 0, nota = Number(p.trocoParaCentavos) || 0;
      const precisa = p.formaPagamento === 'dinheiro' && p.pagamentoStatus !== 'aprovado' && total > 0 && nota > total ? nota - total : 0;
      return { id: p.id, numero: p.numeroPedido || null, status: p.status, motoboyId: p.motoboyId || null, bairro: (p.enderecoPartes && p.enderecoPartes.bairro) || '',
        trocoCentavos: precisa, trocoParaCentavos: precisa ? nota : 0 };
    });
  return { entregadores, pedidos };
}
const ACERTOS_LIVRES_ESSENCIAL = new Set(['historico', 'equipeLista', 'equipeFreq', 'avisoDonoPedidos', 'avisoDonoTeste', 'avisoDonoInscrever', 'avisoDonoSair', 'avisoDonoStatus',
  'fundoTroco', 'caixasAbertos', 'trocoOpcoes', 'enviarTroco',
  // Motoboy entrega o dinheiro no caixa (v262): o caixa confere e o ganho fica "A pagar". Faz parte do caixa, fica livre.
  'avisosCaixa', 'confirmarEntrega', 'recusarEntrega']);
async function acertosMotoboy(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const { fs, uid: quem, papel, nome: nomeQuem, gerente } = await usuarioDaEquipe(request, env, lojaId, ['dono', 'balcao']);
    const loja = await fs.ler(`lojas/${lojaId}`);
    // Plano (21/12/2026): acerto e repasse dos motoboys e pagamento da equipe são do Pro, agora conferido aqui também.
    // Ficam livres no Essencial só o que o caixa e o cadastro usam (troco, entrega do motoboy no caixa, lista da equipe, combinado, avisos) e o histórico (só leitura).
    if (!temPro(loja) && !ACERTOS_LIVRES_ESSENCIAL.has(String(corpo.acao || 'listar'))) throw new ErroPedido(MSG_PRO, 403);
    // 🛵🏧 Motoboy encerrou e disse que vai entregar neste caixa (20/12/2026): o caixa vê o aviso e responde "confere" ou "não confere"
    if (corpo.acao === 'avisosCaixa') {
      const turnoId = String(corpo.turnoId || '');
      if (!/^[A-Za-z0-9]{6,40}$/.test(turnoId)) return jsonResponse({ avisos: [] });
      try {
        const tu = await fs.ler(`lojas/${lojaId}/turnos/${turnoId}`);
        if (tu && tu.status === 'aberto' && Date.now() - msDe(tu.caixaVivoEm) > 60000) await fs.atualizar(`lojas/${lojaId}/turnos/${turnoId}`, { caixaVivoEm: new Date() });
      } catch (_) {}
      const lista = (await fs.listar(`lojas/${lojaId}/turnosMotoboy`).catch(() => []))
        .filter(t => t.status === 'aguardando_acerto' && t.entregaCaixa && t.entregaCaixa.turnoId === turnoId && t.entregaCaixa.status === 'aguardando');
      return jsonResponse({ avisos: lista.slice(0, 20).map(t => {
        const e = t.entregaCaixa;
        return { uid: t.id, nome: textoLimpo(t.nome || 'Motoboy', 40), dinheiroCentavos: Number(e.dinheiroCentavos) || 0, cartaoCentavos: Number(e.cartaoCentavos) || 0,
          esperadoDinheiroCentavos: Number(e.esperadoDinheiroCentavos) || 0, esperadoCartaoCentavos: Number(e.esperadoCartaoCentavos) || 0,
          confere: Number(e.dinheiroCentavos) === Number(e.esperadoDinheiroCentavos) && Number(e.cartaoCentavos) === Number(e.esperadoCartaoCentavos), em: e.em || null };
      }) });
    }
    let entregaConferida = null;
    if (corpo.acao === 'confirmarEntrega' || corpo.acao === 'recusarEntrega') {
      const uidMb = String(corpo.uid || '');
      const turnoId = String(corpo.turnoId || '');
      if (!/^[A-Za-z0-9]{6,128}$/.test(uidMb) || !/^[A-Za-z0-9]{6,40}$/.test(turnoId)) throw new ErroPedido('Dados inválidos.');
      const [tMb, tu] = await Promise.all([fs.ler(`lojas/${lojaId}/turnosMotoboy/${uidMb}`), fs.ler(`lojas/${lojaId}/turnos/${turnoId}`)]);
      const e = tMb && tMb.status === 'aguardando_acerto' && tMb.entregaCaixa;
      if (!e || e.turnoId !== turnoId || e.status !== 'aguardando') throw new ErroPedido('Este aviso já foi resolvido ou o motoboy trocou de caixa. Atualize a tela.', 409);
      if (!tu || tu.status !== 'aberto') throw new ErroPedido('O turno deste caixa não está aberto.', 409);
      // Responde quem está neste caixa (ou o dono/gerente)
      if (tu.operadorId && tu.operadorId !== quem && papel !== 'dono' && !gerente) throw new ErroPedido(`Este aviso é do caixa de ${tu.operadorNome || 'outro operador'}.`, 403);
      if (corpo.acao === 'recusarEntrega') {
        const motivo = textoLimpo(corpo.motivo, 120);
        await fs.atualizar(`lojas/${lojaId}/turnosMotoboy/${uidMb}`, { entregaCaixa: { ...e, status: 'recusado', recusa: { em: new Date(), por: quem, porNome: textoLimpo(String(nomeQuem || '').split(/\s+/)[0], 30) || null, motivo: motivo || null } } });
        await gravarLogPdv(fs, lojaId, { operadorId: quem, operadorNome: nomeQuem, papel, terminalId: tu.terminalId || null, turnoId, acao: 'ENTREGA_MOTOBOY_NAO_CONFERE',
          detalhes: { motoboyId: uidMb, nome: tMb.nome || null, dinheiroCentavos: Number(e.dinheiroCentavos) || 0, cartaoCentavos: Number(e.cartaoCentavos) || 0, motivo: motivo || null } }).catch(() => {});
        await espelharTroco(fs, lojaId, uidMb, Number(tMb.fundoTrocoCentavos) || 0); // o app dele atualiza na hora
        return jsonResponse({ ok: true });
      }
      if (!(Number(e.dinheiroCentavos) === Number(e.esperadoDinheiroCentavos) && Number(e.cartaoCentavos) === Number(e.esperadoCartaoCentavos)))
        throw new ErroPedido('O valor que ele informou é diferente do sistema. Use "Não confere" e faça o acerto pelo 🧾 Acerto dos motoboys com o supervisor.', 409);
      entregaConferida = e;
      corpo.uid = uidMb; corpo.turnoId = turnoId; corpo.terminalId = tu.terminalId || null; corpo.periodo = 'semana'; corpo.pagarAgora = 'a_pagar'; corpo.incluirAntigas = false;
      corpo.acao = 'confirmar';
    }
    if (corpo.acao === 'historico') {
      const lista = (await fs.listar(`lojas/${lojaId}/acertos_motoboy`)).sort((a, b) => String(b.confirmadoEm).localeCompare(String(a.confirmadoEm))).slice(0, 500);
      return jsonResponse({ acertos: lista.map(a => ({ id: a.id, nome: a.nome, confirmadoEm: a.confirmadoEm, entregas: a.entregas, receberCentavos: a.receberCentavos, devolverCentavos: a.devolverCentavos, saldoCentavos: a.saldoCentavos, diariaCentavos: a.diariaCentavos, somaCorridasCentavos: a.somaCorridasCentavos, bonusCentavos: a.bonusCentavos, fundoTrocoCentavos: a.fundoTrocoCentavos, dinheiroRecebidoCentavos: a.dinheiroRecebidoCentavos, cartaoCentavos: a.cartaoCentavos || 0, porForma: a.porForma || null, vendidoCentavos: a.vendidoCentavos || 0, pagoComo: a.pagoComo || null, uid: a.uid || null, terminalId: a.terminalId || null, turnoId: a.turnoId || null, periodo: a.periodo || null, caixaNome: a.caixaNome || null, caixaDiferente: Boolean(a.caixaDiferente), conferidoNoCaixa: Boolean(a.conferidoNoCaixa), comprovantesCartaoCentavos: Number(a.comprovantesCartaoCentavos) || 0 })) });
    }
    // ---------- Equipe: a pagar (10% dos garçons e ganho dos motoboys) ----------
    if (corpo.acao === 'equipeLista') {
      const base = `lojas/${lojaId}`;
      const desde = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000);
      const [contas, pagamentos, entregadores, equipe, garconsTablet] = await Promise.all([
        fs.listar(`${base}/equipeConta`), fs.consultarMaiorIgual(base, 'equipePagamentos', 'em', desde, 500).catch(() => []),
        fs.listar(`${base}/entregadores`), fs.listar(`${base}/equipe`), garconsDoSalao(fs, base)]);
      // Conta que nunca foi paga: o ciclo começa no 1º lançamento (guardado na conta para não buscar de novo)
      for (const c of contas.filter(c => !c.ultimoPagamentoEm && !c.cicloDesdeEm && (Number(c.aPagarCentavos) || 0) > 0).slice(0, 20)) {
        try {
          const lanc = await fs.consultarIgual(base, 'equipeLanc', 'pessoaId', c.id, 300);
          const min = lanc.reduce((a, l) => (!a || String(l.em) < a ? String(l.em) : a), null);
          if (min) { c.cicloDesdeEm = min; await fs.incrementar(`${base}/equipeConta/${c.id}`, {}, { cicloDesdeEm: new Date(min) }); }
        } catch (_) {}
      }
      const garcons = [...garconsTablet.map(g => ({ id: `g_${idPessoa(g.id)}`, nome: g.nome })),
        ...equipe.filter(m => m.papel === 'garcom').map(m => ({ id: idPessoa(m.id), nome: m.nome || 'Garçom' }))];
      const pessoas = new Map();
      const pessoa = (id, nome, tipo) => { if (!pessoas.has(id)) pessoas.set(id, { id, nome, tipo, aPagarCentavos: 0, freq: null, ultimoPagamentoEm: null, cicloDesdeEm: null, lancamentos: 0 }); return pessoas.get(id); };
      garcons.forEach(g => pessoa(g.id, g.nome, 'garcom'));
      const donoUidLista = (equipe.find(m => m.papel === 'dono' && m.suporte !== true) || {}).id || loja.donoUid || null;
      entregadores.forEach(e => { const p = pessoa(e.id, e.nome || 'Entregador', 'motoboy'); p.ehDono = e.id === donoUidLista; p.desativado = e.desativado === true; });
      equipe.filter(m => PAPEIS_VALE_EQUIPE.includes(m.papel) && idPessoa(m.id)).forEach(m => pessoa(idPessoa(m.id), m.nome || (m.papel === 'cozinha' ? 'Separador' : 'Balcão'), m.papel));
      contas.forEach(c => Object.assign(pessoa(c.id, c.nome || 'Equipe', c.tipo || 'garcom'), {
        nome: c.nome || 'Equipe', tipo: c.tipo || 'garcom', aPagarCentavos: Number(c.aPagarCentavos) || 0, valeCentavos: Math.max(0, Number(c.valeCentavos) || 0), freq: FREQ_PAGAMENTO.includes(c.freq) ? c.freq : null,
        ultimoPagamentoEm: c.ultimoPagamentoEm || null, cicloDesdeEm: c.cicloDesdeEm || null, lancamentos: Number(c.lancamentos) || 0, ...combinadoDaConta(c) }));
      // Chave Pix que o motoboy cadastrou no app (quando o dono não anotou outra)
      entregadores.forEach(e => { const p = pessoas.get(e.id); if (p && e.chavePix && !p.chavePixCombinada) p.chavePix = textoLimpo(e.chavePix, 80); });
      if (salaoDaLoja(loja).divisaoTaxa === 'caixinha') pessoa('caixinha', 'Caixinha dos garçons', 'caixinha');
      return jsonResponse({
        pessoas: [...pessoas.values()], garcons, divisaoTaxa: salaoDaLoja(loja).divisaoTaxa, caixaAberto: Boolean(await caixaAberto(fs, lojaId)), limiteValeCentavos: limiteValeEquipe(loja),
        pagamentos: pagamentos.sort((a, b) => String(b.em).localeCompare(String(a.em))).slice(0, 200)
          .map(x => ({ id: x.id, pessoaId: x.pessoaId, nome: x.nome, tipo: x.tipo, valorCentavos: Number(x.valorCentavos) || 0, pagoComo: x.pagoComo, em: x.em, porNome: x.porNome || '', desdeEm: x.desdeEm || null, partes: x.partes || null, entregas: x.entregas || null,
            valeCentavos: Number(x.valeCentavos) || 0, valeAbatidoCentavos: Number(x.valeAbatidoCentavos) || 0, motivoVale: x.motivoVale || null,
            origemDinheiro: x.origemDinheiro || null, caixaNome: x.caixaNome || null, caixaOperadorNome: x.caixaOperadorNome || null, motivoDesconto: x.motivoDesconto || null }))
      });
    }
    if (corpo.acao === 'equipeLancamentos') {
      const id = idPessoa(corpo.pessoaId);
      if (!id) throw new ErroPedido('Pessoa inválida.');
      const conta = await fs.ler(`lojas/${lojaId}/equipeConta/${id}`);
      const corte = conta && conta.ultimoPagamentoEm ? String(conta.ultimoPagamentoEm) : '';
      const lanc = (await fs.consultarIgual(`lojas/${lojaId}`, 'equipeLanc', 'pessoaId', id, 1000)).filter(l => String(l.em) > corte)
        .sort((a, b) => String(b.em).localeCompare(String(a.em))).slice(0, 300);
      return jsonResponse({ lancamentos: lanc.map(l => ({ em: l.em, valorCentavos: Number(l.valorCentavos) || 0, origem: l.origem || null, mesa: l.mesa || null, entregas: l.entregas || null })) });
    }
    // 🔔 Aviso no celular do dono quando chega o dia de pagar a equipe (v202)
    // 🛎️ Aviso de pedido novo (v234): liga/desliga só os pedidos (os aparelhos continuam recebendo o aviso de pagamento) e teste
    if (corpo.acao === 'avisoDonoPedidos' || corpo.acao === 'avisoDonoTeste') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono recebe esse aviso.', 403);
      const caminho = `avisosDono/${lojaId}`;
      const doc = await fs.ler(caminho);
      const lista = (doc && Array.isArray(doc.inscricoes) ? doc.inscricoes : []).filter(x => x && x.endpoint);
      if (corpo.acao === 'avisoDonoPedidos') {
        if (!doc) throw new ErroPedido('Ligue o aviso no celular primeiro.', 409);
        await fs.atualizar(caminho, { pedidos: corpo.ativo !== false, atualizadoEm: new Date() });
        return jsonResponse({ ok: true, pedidos: corpo.ativo !== false });
      }
      if (!lista.length) throw new ErroPedido('Nenhum aparelho com o aviso ligado.', 409);
      if (!env.VAPID_PRIVATE_JWK) throw new ErroPedido('Notificações indisponíveis.', 503);
      const slug = String((loja && loja.slug) || '');
      let ok = 0;
      for (const ins of lista) { const st = await enviarPush(env, ins, { title: '🛎️ Teste: pedido novo #00 · R$ 0,00', body: 'É assim que o aviso de pedido chega no seu celular.', url: `/${slug}/painel`, tag: 'teste-pedido', icon: `/${slug}/icone.svg` }, new URL(request.url).origin).catch(() => 0); if (st >= 200 && st < 300) ok++; }
      return jsonResponse({ ok: true, enviados: ok, aparelhos: lista.length });
    }
    if (corpo.acao === 'avisoDonoInscrever' || corpo.acao === 'avisoDonoSair' || corpo.acao === 'avisoDonoStatus') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono recebe esse aviso.', 403);
      const caminho = `avisosDono/${lojaId}`;
      const doc = await fs.ler(caminho);
      const lista = (doc && Array.isArray(doc.inscricoes) ? doc.inscricoes : []).filter(x => x && x.endpoint);
      const ins = corpo.inscricao || {};
      const nova = { endpoint: String(ins.endpoint || ''), p256dh: String((ins.keys && ins.keys.p256dh) || ''), auth: String((ins.keys && ins.keys.auth) || '') };
      if (corpo.acao === 'avisoDonoStatus') return jsonResponse({ ativo: lista.some(x => x.endpoint === nova.endpoint), aparelhos: lista.length, pedidos: !doc || doc.pedidos !== false });
      let resto = lista.filter(x => x.endpoint !== nova.endpoint);
      if (corpo.acao === 'avisoDonoInscrever') {
        if (!env.VAPID_PRIVATE_JWK) throw new ErroPedido('Notificações indisponíveis.', 503);
        if (!enderecoPushOk(nova.endpoint) || nova.endpoint.length > 1000 || !nova.p256dh || nova.p256dh.length > 200 || !nova.auth || nova.auth.length > 100) throw new ErroPedido('Inscrição inválida.');
        resto = [...resto, { ...nova, uid: quem, em: new Date().toISOString() }].slice(-5); // até 5 aparelhos
      }
      const dados = { lojaId, slug: String((loja && loja.slug) || ''), inscricoes: resto, atualizadoEm: new Date() };
      if (doc) await fs.atualizar(caminho, dados); else await fs.criarSeNaoExiste(caminho, dados);
      if (corpo.acao === 'avisoDonoInscrever') {
        const st = await enviarPush(env, nova, { title: '🔔 Avisos ligados neste aparelho', body: 'Você vai receber aviso de pedido novo, das encomendas do dia e do dia de pagar a equipe.', url: `/${dados.slug}/painel`, tag: 'pagar-equipe', icon: `/${dados.slug}/icone.svg` }, new URL(request.url).origin).catch(() => 0);
        return jsonResponse({ ok: true, teste: st });
      }
      return jsonResponse({ ok: true });
    }
    if (corpo.acao === 'equipeFreq') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono muda o combinado de pagamento.', 403);
      const id = idPessoa(corpo.pessoaId);
      const freq = FREQ_PAGAMENTO.includes(corpo.freq) ? corpo.freq : null;
      const tipo = ['garcom', 'motoboy', 'caixinha', ...PAPEIS_VALE_EQUIPE].includes(corpo.tipo) ? corpo.tipo : 'garcom';
      if (!id) throw new ErroPedido('Pessoa inválida.');
      // 💰 Combinado completo (v202): forma (Pix/dinheiro), dia da semana ou do mês e a chave Pix que o dono anotou
      const extra = {};
      if ('formaPagamento' in corpo) extra.formaPagamento = ['pix', 'dinheiro'].includes(corpo.formaPagamento) ? corpo.formaPagamento : null;
      if ('diaSemana' in corpo) extra.diaSemana = freq === 'semana' && Number.isInteger(corpo.diaSemana) && corpo.diaSemana >= 0 && corpo.diaSemana <= 6 ? corpo.diaSemana : null;
      if ('diaMes' in corpo) extra.diaMes = freq === 'mes' && Number.isInteger(corpo.diaMes) && corpo.diaMes >= 1 && corpo.diaMes <= 28 ? corpo.diaMes : null;
      if ('chavePix' in corpo) extra.chavePixCombinada = textoLimpo(corpo.chavePix, 80) || null;
      await fs.incrementar(`lojas/${lojaId}/equipeConta/${id}`, {}, { freq, nome: textoLimpo(corpo.nome, 40) || 'Equipe', tipo, ...extra });
      return jsonResponse({ ok: true });
    }
    // 💸 Abater o vale (21/12/2026): o ganho guardado quita o vale, sem dinheiro nem Pix. Supervisor (dono, PIN do dono ou do gerente).
    if (corpo.acao === 'equipeAbaterVale') {
      const id = idPessoa(corpo.pessoaId);
      if (!id) throw new ErroPedido('Pessoa inválida.');
      const autorizado = await exigirSupervisor(fs, lojaId, quem, papel, corpo.pin, 'abater o vale da equipe', { terminalId: corpo.terminalId, turnoId: corpo.turnoId });
      const r = await pagarEquipe(fs, lojaId, { pessoaId: id, valorCentavos: 0, pagoComo: 'vale', turnoId: null, terminalId: TERMINAL_OK.test(String(corpo.terminalId || '')) ? String(corpo.terminalId) : null,
        quem, nomeQuem, autorizado, soVale: true, loja });
      return jsonResponse({ ok: true, ...r });
    }
    // ✂ Descontar o vale do salário (21/12/2026): para quem não tem ganho guardado no app (balcão, separador) ou quando a loja
    // desconta no salário. Não sai dinheiro nem Pix e não mexe na gaveta. Supervisor (dono, PIN do dono ou do gerente).
    if (corpo.acao === 'equipeDescontarVale') {
      const id = idPessoa(corpo.pessoaId);
      if (!id) throw new ErroPedido('Pessoa inválida.');
      const valor = Math.round(Number(corpo.valorCentavos));
      if (!Number.isInteger(valor) || valor < 1) throw new ErroPedido('Digite quanto foi descontado do salário.');
      const autorizado = await exigirSupervisor(fs, lojaId, quem, papel, corpo.pin, 'descontar o vale do salário', { terminalId: corpo.terminalId, turnoId: corpo.turnoId });
      const caminho = `lojas/${lojaId}/equipeConta/${id}`;
      const lido = await fs.lerComVersao(caminho);
      const deve = Math.max(0, Number(lido && lido.dados && lido.dados.valeCentavos) || 0);
      if (!deve) throw new ErroPedido('Esta pessoa não deve vale.', 409);
      if (lido.dados.tipo === 'caixinha') throw new ErroPedido('A caixinha dos garçons não tem vale.', 409);
      if (valor > deve) throw new ErroPedido(`O vale é de ${brl(deve)}. Não dá para descontar mais do que isso.`, 409);
      const agora = new Date();
      const pagamentoId = idAleatorio('p_');
      const c = lido.dados;
      const pagamento = { pessoaId: id, nome: String(c.nome || 'Equipe'), tipo: c.tipo || 'garcom', valorCentavos: 0, pagoComo: 'salario', soVale: true, descontoSalario: true,
        valeAntesCentavos: deve, valeAbatidoCentavos: valor, valeDepoisCentavos: deve - valor, ...(textoLimpo(corpo.motivo, 120) ? { motivoDesconto: textoLimpo(corpo.motivo, 120) } : {}),
        saldoAntesCentavos: Number(c.aPagarCentavos) || 0, saldoDepoisCentavos: Number(c.aPagarCentavos) || 0,
        em: agora, por: quem, porNome: nomeQuem || null, autorizadoPor: autorizado === 'pin' ? 'Supervisor (PIN)' : 'Dono', turnoId: null,
        terminalId: TERMINAL_OK.test(String(corpo.terminalId || '')) ? String(corpo.terminalId) : null };
      const ok = await fs.gravarJuntos([
        { caminho, mascara: true, versao: lido.versao, dados: { valeCentavos: deve - valor, ultimoValeAbatidoEm: agora, ultimoValeAbatidoCentavos: valor } },
        { caminho: `lojas/${lojaId}/equipePagamentos/${pagamentoId}`, novo: true, dados: pagamento }]);
      if (!ok) throw new ErroPedido('Alguém mexeu nesta conta agora. Abra de novo e confira.', 409);
      await gravarLogPdv(fs, lojaId, { operadorId: quem, operadorNome: nomeQuem, terminalId: pagamento.terminalId, turnoId: null, acao: 'PAGAMENTO_EQUIPE', autorizadoPor: autorizado,
        detalhes: { pagamentoId, pessoaId: id, nome: pagamento.nome, tipo: pagamento.tipo, valorCentavos: 0, pagoComo: 'salario', valeAbatido: valor, deveDepois: deve - valor, descontoSalario: true } });
      return jsonResponse({ ok: true, pagamento: { id: pagamentoId, ...pagamento, em: agora.toISOString() }, noCaixa: false });
    }
    if (corpo.acao === 'equipePagar') {
      const id = idPessoa(corpo.pessoaId);
      if (!id) throw new ErroPedido('Pessoa inválida.');
      // 🧾 De onde saiu o dinheiro (21/12/2026, pedido do dono, para a auditoria): gaveta de um caixa, Pix ou banco (transferência)
      const pagoComo = corpo.pagoComo === 'pix' ? 'pix' : corpo.pagoComo === 'banco' ? 'banco' : 'dinheiro';
      // 💸 Vale além do que a pessoa ganhou: só o dono (logado ou o PIN do dono)
      const comVale = corpo.vale === true;
      const autorizado = comVale
        ? await exigirDonoParaVale(fs, lojaId, quem, papel, corpo.pin, { terminalId: corpo.terminalId, turnoId: corpo.turnoId })
        : await exigirSupervisor(fs, lojaId, quem, papel, corpo.pin, 'pagar a equipe', { terminalId: corpo.terminalId, turnoId: corpo.turnoId });
      let vale = null;
      if (comVale) {
        const motivo = textoLimpo(corpo.motivo, 120);
        if (motivo.length < 3) throw new ErroPedido('Escreva o motivo do vale.');
        // Pessoa que ainda não tem conta (nunca teve nada guardado): só garçom ou motoboy da loja
        let nova = null;
        if (!(await fs.ler(`lojas/${lojaId}/equipeConta/${id}`))) {
          const [ent, membro] = await Promise.all([fs.ler(`lojas/${lojaId}/entregadores/${id}`).catch(() => null), fs.ler(`lojas/${lojaId}/equipe/${id}`).catch(() => null)]);
          if (ent) nova = { nome: textoLimpo(ent.nome, 40) || 'Entregador', tipo: 'motoboy' };
          else if (membro && membro.papel === 'garcom') nova = { nome: textoLimpo(membro.nome, 40) || 'Garçom', tipo: 'garcom' };
          else if (membro && PAPEIS_VALE_EQUIPE.includes(membro.papel)) nova = { nome: textoLimpo(membro.nome, 40) || (membro.papel === 'cozinha' ? 'Separador' : 'Balcão'), tipo: membro.papel };
          else if (/^g_/.test(id)) nova = { nome: textoLimpo(corpo.nome, 40) || 'Garçom', tipo: 'garcom' };
          else throw new ErroPedido('Pessoa não encontrada na equipe.', 404);
        }
        vale = { motivo, nova };
      }
      // 🏧 Dinheiro pelo painel com 2 ou mais caixas com gaveta abertos: precisa dizer de qual caixa saiu (nada é gravado antes)
      const abertosCx = pagoComo === 'dinheiro' ? await caixasAbertosLista(fs, lojaId) : [];
      if (pagoComo === 'dinheiro' && !corpo.turnoId) {
        const comGaveta = abertosCx.filter(c => c.gaveta);
        if (comGaveta.length > 1) return jsonResponse({ erro: 'Escolha de qual caixa saiu o dinheiro. Nada foi gravado.', codigo: 'escolherCaixa', caixas: comGaveta }, 409);
        if (comGaveta.length === 1) corpo.turnoId = comGaveta[0].turnoId;
      }
      const { turnoId, terminalId } = await caixaDoAcerto(fs, lojaId, corpo, pagoComo === 'dinheiro');
      const cxInfo = pagoComo === 'dinheiro' ? abertosCx.find(c => c.turnoId === turnoId) || null : null;
      const r = await pagarEquipe(fs, lojaId, { pessoaId: id, valorCentavos: corpo.valorCentavos == null ? null : corpo.valorCentavos, pagoComo, turnoId, terminalId,
        quem, nomeQuem, autorizado, dividirEntre: corpo.dividirEntre, vale, loja,
        origem: cxInfo ? { caixaNome: cxInfo.nome, ...(cxInfo.operadorNome ? { caixaOperadorNome: cxInfo.operadorNome } : {}) } : null });
      return jsonResponse({ ok: true, ...r });
    }
    const uid = String(corpo.uid || '');
    if (corpo.acao !== 'listar' && corpo.acao !== 'trocoOpcoes' && corpo.acao !== 'caixasAbertos' && !/^[A-Za-z0-9_-]{6,128}$/.test(uid)) throw new ErroPedido('Entregador inválido.'); // v302: uid com hífen/underline (dono/demo) também recebe troco
    const turnoPdv = corpo.turnoId && /^[A-Za-z0-9]{6,40}$/.test(String(corpo.turnoId)) ? String(corpo.turnoId) : null;
    if (corpo.acao === 'fundoTroco') {
      const v = Math.round(Number(corpo.centavos) || 0);
      // v295-B: troco do motoboy com PIN do supervisor, log e o mesmo teto do "enviar troco" (R$ 5.000 com ele).
      // Diminuir um valor antigo acima do teto continua permitido (é devolução, não saída nova).
      const autorizadoFundo = await exigirSupervisor(fs, lojaId, quem, papel, corpo.pin, 'mudar o troco levado pelo motoboy', { terminalId: corpo.terminalId, turnoId: corpo.turnoId });
      if (v < 0 || v > 100000000) throw new ErroPedido('Valor inválido.');
      const [t0, ent] = await Promise.all([fs.ler(`lojas/${lojaId}/turnosMotoboy/${uid}`), fs.ler(`lojas/${lojaId}/entregadores/${uid}`)]);
      const t = t0 || {};
      const turnoUsado = turnoPdv || await caixaAberto(fs, lojaId);
      // Mais troco para o motoboy: sai da gaveta, então a gaveta precisa ter esse dinheiro
      if (v > 500000 && v > (Number(t.fundoTrocoCentavos) || 0)) throw new ErroPedido('Troco com o motoboy até R$ 5.000,00. Para mais que isso, faça o acerto primeiro.', 409);
      const aMais = v - (Number(t.fundoTrocoCentavos) || 0);
      if (aMais > 0 && turnoUsado) {
        const saldo = await saldoGaveta(fs, lojaId, turnoUsado);
        if (saldo !== null && saldo < aMais) throw new ErroPedido(`A gaveta tem só ${(Math.max(0, saldo) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}. Não dá para tirar ${(aMais / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} de troco. Faça um reforço primeiro.`, 409);
      }
      let antes = Number(t.fundoTrocoCentavos) || 0;
      await somarTrocoMotoboy(fs, lojaId, uid, (tAtual) => {
        antes = Number(tAtual.fundoTrocoCentavos) || 0;
        return { fundoTrocoCentavos: v, status: tAtual.status || 'aberto',
          trocoTurnos: [...new Set([...(Array.isArray(tAtual.trocoTurnos) ? tAtual.trocoTurnos : []), ...(turnoUsado ? [turnoUsado] : [])])].slice(-20) };
      });
      // O troco sai da gaveta do caixa (ou volta, se diminuiu)
      const dif = v - antes;
      const nomeEnt = (ent && ent.nome) || 'motoboy';
      const noCaixa = dif ? await lancarNoCaixa(fs, lojaId, dif > 0
        ? { tipo: 'troco_motoboy', status: 'em_transito', motoboyId: uid, motoboyNome: nomeEnt, criadoEm: new Date(), valorCentavos: dif, descricao: `Troco em trânsito — ${nomeEnt}`, por: quem }
        : { tipo: 'troco_motoboy_volta', motoboyId: uid, motoboyNome: nomeEnt, valorCentavos: -dif, descricao: `Troco devolvido por ${nomeEnt}`, por: quem }, turnoUsado) : false;
      await espelharTroco(fs, lojaId, uid, v);
      if (v > 0) await marcarPresenca(fs, lojaId, loja, uid, 'troco', quem);
      await gravarLogPdv(fs, lojaId, { operadorId: quem, operadorNome: nomeQuem, papel, terminalId: corpo.terminalId, turnoId: turnoUsado, acao: 'TROCO_MOTOBOY', autorizadoPor: autorizadoFundo,
        detalhes: { motoboyId: uid, nome: nomeEnt, deCentavos: antes, paraCentavos: v, diferencaCentavos: dif } }).catch(() => {});
      return jsonResponse({ ok: true, noCaixa });
    }
    // Lista curta para a janela "Enviar troco ao motoboy": entregadores (com o troco que já levam) e pedidos de entrega em aberto
    // 🏧 Caixas abertos (o acerto feito pelo painel escolhe em qual entrou o dinheiro)
    if (corpo.acao === 'caixasAbertos') return jsonResponse({ caixas: await caixasAbertosLista(fs, lojaId) });
    if (corpo.acao === 'trocoOpcoes') {
      // v302: limites maiores + status 'pronto' + turno aberto como fonte (ver montarOpcoesTroco)
      const [ents, equipe, turnosMb, emRota, pronto, preparo, novos] = await Promise.all([
        fs.listar(`lojas/${lojaId}/entregadores`), fs.listar(`lojas/${lojaId}/equipe`).catch(() => []), fs.listar(`lojas/${lojaId}/turnosMotoboy`),
        fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'status', 'entrega', 500),
        fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'status', 'pronto', 200).catch(() => []),
        fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'status', 'preparo', 200),
        fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'status', 'novo', 100)
      ]);
      return jsonResponse(montarOpcoesTroco({ ents, equipe, turnosMb, pedidosAbertos: [...emRota, ...pronto, ...preparo, ...novos], loja }));
    }
    // 💵 Enviar troco ao motoboy (separado de sangria/despesa): sai da gaveta agora e volta no acerto dele
    if (corpo.acao === 'enviarTroco') {
      const v = Math.round(Number(corpo.centavos) || 0);
      if (v <= 0 || v > 500000) throw new ErroPedido('Valor inválido (até R$ 5.000,00).');
      const turnoId = turnoPdv || await caixaAberto(fs, lojaId);
      if (!turnoId) throw new ErroPedido('Abra o caixa primeiro: o troco sai da gaveta.', 409);
      const [tu, t0, entCad] = await Promise.all([fs.ler(`lojas/${lojaId}/turnos/${turnoId}`), fs.ler(`lojas/${lojaId}/turnosMotoboy/${uid}`), lerEntregadorOuEquipe(fs, lojaId, uid)]);
      if (!tu || tu.status !== 'aberto') throw new ErroPedido('O turno deste caixa não está aberto.', 409);
      // v301: dono/equipe/frota com entrega na mão também recebe troco pelo caixa
      let ent = entCad;
      if (!ent && loja && loja.donoUid === uid) ent = { nome: 'Dono (entregando)' };
      if (!ent) {
        const naMao = await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'motoboyId', uid, 5).catch(() => []);
        const ativo = naMao.find(p => p.status === 'entrega' || p.status === 'preparo');
        if (ativo) ent = { nome: String(ativo.motoboyNome || '').trim() || 'Entregador (app)' };
      }
      if (!ent) throw new ErroPedido('Entregador não encontrado.', 404);
      const t = t0 || {};
      if (t.status === 'aguardando_acerto') throw new ErroPedido(`${ent.nome || 'Este entregador'} já encerrou o turno. Faça o acerto antes de enviar troco.`, 409);
      if (tu.terminalId) {
        const term = await fs.ler(`lojas/${lojaId}/terminais/${tu.terminalId}`);
        if (term && term.possuiGavetaDinheiro === false) throw new ErroPedido('Este caixa não tem gaveta de dinheiro: envie o troco pelo caixa com gaveta.', 409);
      }
      const saldo = await saldoGaveta(fs, lojaId, turnoId);
      if (saldo !== null && saldo < v) throw new ErroPedido(`A gaveta tem só ${(Math.max(0, saldo) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}. Não dá para tirar ${(v / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} de troco.`, 409);
      let pedido = null;
      const pedidoId = String(corpo.pedidoId || '');
      if (pedidoId) {
        if (!/^[A-Za-z0-9_]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
        const p = await fs.ler(`lojas/${lojaId}/pedidos/${pedidoId}`);
        if (p) pedido = { id: pedidoId, numero: p.numeroPedido || null };
      }
      const obs = String(corpo.obs || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 80);
      const nomeEnt = ent.nome || 'Entregador';
      // Soma ao troco que ele já leva conferindo a versão: dois caixas enviando ao mesmo tempo não perdem um dos envios
      const novo = await somarTrocoMotoboy(fs, lojaId, uid, (tAtual) => {
        if (tAtual.status === 'aguardando_acerto') throw new ErroPedido(`${nomeEnt} já encerrou o turno. Faça o acerto antes de enviar troco.`, 409);
        return { fundoTrocoCentavos: (Number(tAtual.fundoTrocoCentavos) || 0) + v, status: tAtual.status || 'aberto', nome: nomeEnt,
          trocoTurnos: [...new Set([...(Array.isArray(tAtual.trocoTurnos) ? tAtual.trocoTurnos : []), turnoId])].slice(-20) };
      });
      const noCaixa = await lancarNoCaixa(fs, lojaId, {
        tipo: 'troco_motoboy', status: 'em_transito', motoboyId: uid, motoboyNome: nomeEnt, valorCentavos: v, criadoEm: new Date(),
        descricao: `Troco em trânsito — ${nomeEnt}${pedido && pedido.numero ? ` · pedido #${pedido.numero}` : ''}${obs ? ` · ${obs}` : ''}`,
        pedidoId: pedido ? pedido.id : null, numeroPedido: pedido ? pedido.numero : null, obs: obs || null, por: quem
      }, turnoId);
      await espelharTroco(fs, lojaId, uid, novo);
      await marcarPresenca(fs, lojaId, loja, uid, 'troco', quem);
      await gravarLogPdv(fs, lojaId, { operadorId: quem, operadorNome: nomeQuem, papel, terminalId: tu.terminalId || corpo.terminalId, turnoId, acao: 'TROCO_MOTOBOY',
        detalhes: { motoboyId: uid, nome: nomeEnt, valorCentavos: v, totalComEleCentavos: novo, numeroPedido: pedido ? pedido.numero : null, obs: obs || null } });
      return jsonResponse({ ok: true, noCaixa, trocoCentavos: novo, nome: nomeEnt });
    }
    // 📅 Dono/balcão marca (ou tira) o dia em que o motoboy veio trabalhar e não teve entrega: vale a diária desse dia
    if (corpo.acao === 'presenca') {
      const hojeT = diaTrabalho(loja, Date.now());
      const dia = corpo.dia == null || corpo.dia === '' ? hojeT : String(corpo.dia);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) throw new ErroPedido('Dia inválido.');
      if (dia > hojeT || dia < diaTrabalho(loja, Date.now() - DIAS_EXTRATO * 24 * 60 * 60 * 1000)) throw new ErroPedido('Escolha hoje ou um dia dos últimos 45 dias.');
      const ent = await lerEntregadorOuEquipe(fs, lojaId, uid);
      if (!ent) throw new ErroPedido('Entregador não encontrado.', 404);
      const remover = corpo.remover === true;
      const autorizado = await exigirSupervisor(fs, lojaId, quem, papel, corpo.pin, remover ? 'tirar a presença do motoboy' : 'marcar a presença do motoboy', { terminalId: corpo.terminalId, turnoId: corpo.turnoId });
      const acs = await fs.consultarIgual(`lojas/${lojaId}`, 'acertos_motoboy', 'uid', uid, 300).catch(() => []);
      if (acs.some(a => Array.isArray(a.diasDiaria) && a.diasDiaria.includes(dia))) throw new ErroPedido('A diária deste dia já entrou num acerto.', 409);
      const caminho = `lojas/${lojaId}/presencasMotoboy/${uid}_${dia}`;
      const dados = { uid, dia, origem: 'balcao', por: quem, porNome: nomeQuem || null, em: new Date(), removido: remover };
      if (!(await fs.criarSeNaoExiste(caminho, dados))) await fs.atualizar(caminho, dados);
      await gravarLogPdv(fs, lojaId, { operadorId: quem, operadorNome: nomeQuem, papel, terminalId: corpo.terminalId, turnoId: corpo.turnoId, acao: 'PRESENCA_MOTOBOY', autorizadoPor: autorizado,
        detalhes: { motoboyId: uid, nome: ent.nome || null, dia, remover } }).catch(() => {});
      return jsonResponse({ ok: true, dia, remover });
    }
    if (corpo.acao === 'previa') {
      const ent = await lerEntregadorOuEquipe(fs, lojaId, uid);
      return jsonResponse({ ...(await extratoTurno(fs, lojaId, uid, loja, { periodo: corpo.periodo === 'dia' ? 'dia' : 'semana', incluirAntigas: corpo.incluirAntigas === true })), chavePix: (ent && ent.chavePix) || null });
    }
    // Corrida em disputa: o balcão corrige o valor (ou mantém) e ela volta a "pendente"
    if (corpo.acao === 'resolverDivergencia') {
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9_]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
      const v = Math.round(Number(corpo.valorCentavos));
      if (!Number.isInteger(v) || v < 0 || v > 1000000) throw new ErroPedido('Valor inválido.');
      const autorizado = await exigirSupervisor(fs, lojaId, quem, papel, corpo.pin, 'corrigir corrida do motoboy', { terminalId: corpo.terminalId, turnoId: corpo.turnoId });
      const p = await fs.ler(`lojas/${lojaId}/pedidos/${pedidoId}`);
      if (!p || p.motoboyId !== uid) throw new ErroPedido('Corrida não encontrada.', 404);
      if (p.acertoId || p.repasseMotoboyStatus === 'pago') throw new ErroPedido('Esta corrida já foi paga.', 409);
      const antes = p.repasseMotoboyCentavos != null ? Number(p.repasseMotoboyCentavos) : calcularRepasse(loja && loja.repasse, p, loja);
      await fs.atualizar(`lojas/${lojaId}/pedidos/${pedidoId}`, { repasseMotoboyCentavos: v, repasseMotoboyStatus: 'pendente_acerto', repasseAjustado: true });
      await gravarLogPdv(fs, lojaId, { operadorId: quem, operadorNome: nomeQuem, papel, terminalId: corpo.terminalId, turnoId: corpo.turnoId, acao: 'AJUSTE_REPASSE', autorizadoPor: autorizado, detalhes: { pedidoId, numeroPedido: p.numeroPedido || null, de: antes, para: v, motivo: (p.divergenciaRepasse && p.divergenciaRepasse.motivo) || null } });
      return jsonResponse({ ok: true });
    }
    if (corpo.acao === 'confirmar') {
      // App antigo (até a v172) não tinha "A pagar": o acerto pagava o motoboy na hora. Recusa: nada é gravado nem pago.
      if (!('pagarAgora' in corpo)) throw new ErroPedido('Seu app está desatualizado: feche e abra o app de novo para fazer o acerto. Nada foi gravado.', 409);
      // 💸 Motoboy com vale em aberto: o ganho vai para "A pagar", onde o vale é descontado (pagar na hora pularia o desconto)
      if (corpo.pagarAgora === 'dinheiro' || corpo.pagarAgora === 'pix') {
        const contaVale = await fs.ler(`lojas/${lojaId}/equipeConta/${uid}`).catch(() => null);
        const deve = Math.max(0, Number(contaVale && contaVale.valeCentavos) || 0);
        if (deve > 0) throw new ErroPedido(`Este motoboy deve um vale de ${brl(deve)}. Guarde o ganho em "A pagar" (o vale é descontado lá) e pague pela 💰 Equipe: a pagar. Nada foi gravado.`, 409);
      }
      // Caixa conferiu o que o motoboy entregou (valor igual ao do sistema, ganho guardado em "A pagar"): sem PIN
      let autorizado = 'caixa';
      if (!entregaConferida) {
        const proprio = pinProprioNoAcerto(await caixasAbertosLista(fs, lojaId).catch(() => []), quem, papel, gerente, corpo.turnoId);
        if (proprio && proprio.turnoId && !corpo.turnoId) corpo.turnoId = proprio.turnoId;
        autorizado = proprio ? await conferirPinProprio(fs, lojaId, quem, papel, corpo.pin, 'acerto do motoboy no próprio caixa', { terminalId: corpo.terminalId, turnoId: corpo.turnoId })
          : await exigirSupervisor(fs, lojaId, quem, papel, corpo.pin, 'pagar o motoboy', { terminalId: corpo.terminalId, turnoId: corpo.turnoId });
      }
      // 🔒 Um acerto por motoboy de cada vez: se outro aparelho confirmar junto, só o primeiro paga
      const trava = `lojas/${lojaId}/acertosTrava/${uid}`;
      if (!(await fs.criarSeNaoExiste(trava, { em: new Date(), por: quem }))) {
        const t = await fs.ler(trava);
        const velha = !t || !t.em || Date.now() - (Date.parse(t.em) || 0) > 120000;
        if (velha) await fs.apagar([trava]); // trava esquecida (mais de 2 minutos): libera
        if (!velha || !(await fs.criarSeNaoExiste(trava, { em: new Date(), por: quem }))) {
          throw new ErroPedido('Este acerto já está sendo feito agora em outro aparelho. Espere um pouco e atualize a tela.', 409);
        }
      }
      try {
        for (let tentativa = 1; ; tentativa++) {
          const r = await confirmarAcerto(autorizado);
          if (r) return r;
          if (tentativa >= 3) throw new ErroPedido('O caixa estava sendo mexido ao mesmo tempo. Nada foi gravado: tente de novo.', 409);
        }
      } finally {
        await fs.apagar([trava]).catch(() => {});
      }
    }
    // ✅ Acerto gravado de uma vez só (tudo ou nada): registro do acerto, corridas pagas, troco devolvido, turno do motoboy,
    // dinheiro na gaveta e "A pagar". Se qualquer parte falhar, nada fica gravado e o caixa pode tentar de novo.
    // Devolve null quando o caixa mudou no meio (outro lançamento no mesmo instante): quem chamou tenta de novo.
    async function confirmarAcerto(autorizado) {
      const ent = await lerEntregadorOuEquipe(fs, lojaId, uid);
      const periodo = corpo.periodo === 'dia' ? 'dia' : 'semana';
      const incluirAntigas = corpo.incluirAntigas === true;
      // Versão do turno do motoboy lida ANTES do extrato: se um troco for enviado no meio do acerto, a gravação falha e o acerto refaz a conta
      const lidoMb = await fs.lerComVersao(`lojas/${lojaId}/turnosMotoboy/${uid}`);
      const ext = await extratoTurno(fs, lojaId, uid, loja, { periodo, incluirAntigas });
      if (ext.emRota) throw new ErroPedido('Este entregador ainda tem entrega em rota.', 409);
      if (!ext.corridas.length && !ext.fundoTrocoCentavos && !ext.diariaCentavos) throw new ErroPedido('Nada para acertar neste período.', 409);
      if (ext.corridas.length > 420) throw new ErroPedido(`São ${ext.corridas.length} corridas: muitas para um acerto só. Faça o acerto "só de hoje" primeiro.`, 409);
      // O dinheiro mudou depois que ele encerrou (mais troco, corrida nova): não confirma pelo aviso
      if (entregaConferida && (ext.devolverCentavos !== Number(entregaConferida.dinheiroCentavos) || (Number(ext.cartaoCentavos) || 0) !== Number(entregaConferida.cartaoCentavos)))
        throw new ErroPedido('Os valores mudaram desde que o motoboy encerrou. Faça o acerto pelo 🧾 Acerto dos motoboys. Nada foi gravado.', 409);
      // Modelo novo (prestação de contas): o motoboy devolve TODO o dinheiro dos clientes + o troco (entra inteiro na gaveta)
      // e o ganho dele vai para "A pagar" — ou é pago agora (pagarAgora: 'dinheiro' | 'pix').
      // Telas antigas (sem pagarAgora) seguem o acerto antigo: desconta o ganho do dinheiro devolvido.
      const prestacao = 'pagarAgora' in corpo;
      const pagarAgora = corpo.pagarAgora === 'dinheiro' || corpo.pagarAgora === 'pix' ? corpo.pagarAgora : null;
      const pagoComo = prestacao ? (pagarAgora || 'a_pagar') : corpo.pagoComo === 'pix' ? 'pix' : 'dinheiro';

      const mexeGaveta = prestacao ? (ext.devolverCentavos > 0 || pagarAgora === 'dinheiro') : pagoComo === 'dinheiro';
      // 🏧 Acerto pelo painel (sem o caixa escolhido) com 2 ou mais caixas abertos: precisa dizer em qual entrou o dinheiro
      const abertosCx = await caixasAbertosLista(fs, lojaId);
      if (!corpo.turnoId && mexeGaveta) {
        const comGaveta = abertosCx.filter(c => c.gaveta);
        if (comGaveta.length > 1) return jsonResponse({ erro: 'Escolha em qual caixa o dinheiro do motoboy entrou. Nada foi gravado.', codigo: 'escolherCaixa', caixas: comGaveta }, 409);
        if (comGaveta.length === 1) corpo.turnoId = comGaveta[0].turnoId;
      }
      const caixa = await caixaDoAcerto(fs, lojaId, corpo, mexeGaveta);
      const terminalId = caixa.terminalId;
      const turnoId = caixa.turnoId || await caixaAberto(fs, lojaId);
      const cxInfo = abertosCx.find(c => c.turnoId === turnoId) || null;
      const escolhaMb = ext.caixaEscolhido || null;
      if (prestacao && ext.devolverCentavos > 0 && !turnoId) throw new ErroPedido('Abra o caixa para receber o dinheiro do motoboy.', 409);
      const naGaveta = prestacao ? ext.devolverCentavos - (pagarAgora === 'dinheiro' ? ext.receberCentavos : 0)
        : pagoComo === 'dinheiro' ? ext.devolverCentavos - ext.receberCentavos : ext.devolverCentavos;
      if (naGaveta < 0) await conferirGaveta(fs, lojaId, turnoId, -naGaveta);
      const acertoId = 'a_' + [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
      const agora = new Date();
      const nome = (ent && ent.nome) || 'Entregador';
      const autorizadoPor = autorizado === 'pin' ? 'Supervisor (PIN)' : autorizado === 'caixa' ? 'Caixa (conferiu o valor)' : autorizado === 'pin_proprio' ? 'Operador do caixa (PIN próprio)' : 'Dono';
      const resumo = { ...(entregaConferida ? { conferidoNoCaixa: true, comprovantesCartaoCentavos: Number(entregaConferida.cartaoCentavos) || 0 } : {}), uid, nome, confirmadoPor: quem, confirmadoPorNome: nomeQuem, confirmadoEm: agora, pagoComo, periodo, ...(prestacao ? { prestacao: true } : {}),
        ...(incluirAntigas ? { incluiuAntigas: true } : {}),
        terminalId, turnoId, caixaNome: cxInfo ? cxInfo.nome : null, caixaOperadorNome: cxInfo ? cxInfo.operadorNome : null,
        ...(escolhaMb ? { caixaEscolhidoMotoboy: { turnoId: escolhaMb.turnoId, nome: escolhaMb.nome || null }, ...(escolhaMb.turnoId !== turnoId ? { caixaDiferente: true } : {}) } : {}),
        chavePix: (ent && ent.chavePix) || null, diasTrabalhados: ext.diasTrabalhados, diasDiaria: ext.diasDiaria || [], diasBonus: ext.diasBonus || [],
        porForma: ext.porForma, vendidoCentavos: ext.vendidoCentavos,
        entregas: ext.entregas, ocorrencias: ext.ocorrencias || 0, diariaCentavos: ext.diariaCentavos, somaCorridasCentavos: ext.somaCorridasCentavos, bonusCentavos: ext.bonusCentavos,
        fundoTrocoCentavos: ext.fundoTrocoCentavos, dinheiroRecebidoCentavos: ext.dinheiroRecebidoCentavos, cartaoCentavos: ext.cartaoCentavos,
        receberCentavos: ext.receberCentavos, devolverCentavos: ext.devolverCentavos, saldoCentavos: ext.saldoCentavos,
        corridas: ext.corridas.map(c => ({ id: c.id, numero: c.numero, bairro: c.bairro, em: c.em, repasseCentavos: c.repasseCentavos, dinheiroCentavos: c.dinheiroCentavos, cancelado: c.cancelado, ocorrencia: Boolean(c.ocorrencia), parada: Boolean(c.parada) })) };
      const escritas = [{ caminho: `lojas/${lojaId}/acertos_motoboy/${acertoId}`, novo: true, dados: resumo }];
      // Cada corrida fica marcada como paga (não dá para pagar duas vezes)
      for (const c of ext.corridas) escritas.push({ caminho: `lojas/${lojaId}/pedidos/${c.id}`, mascara: true, existe: true,
        dados: { acertoId, repasseMotoboyStatus: pagoComo === 'a_pagar' ? 'a_pagar' : 'pago', freteEstado: 'frete_quitado', repassePagoCentavos: c.repasseCentavos, repasseQuitadoEm: agora, repasseQuitacaoId: acertoId } });
      // Turno do motoboy: sobrou corrida fora do período (quitou só o dia) → continua aberto sem o troco; senão, fecha
      const turnoMb = lidoMb ? lidoMb.dados : null;
      const condicaoMb = lidoMb ? { versao: lidoMb.versao } : { novo: true };
      if (ext.pendentesForaDoPeriodo > 0) escritas.push({ caminho: `lojas/${lojaId}/turnosMotoboy/${uid}`, mascara: true, ...condicaoMb, dados: { fundoTrocoCentavos: 0, status: 'aberto', nome, trocoTurnos: [], caixaEscolhido: null, entregaCaixa: null } });
      else if (turnoMb) escritas.push({ caminho: `lojas/${lojaId}/turnosMotoboy/${uid}`, apagar: true, ...condicaoMb });
      // Na gaveta: o motoboy entrega o dinheiro dos clientes + o troco; se a loja pagou em dinheiro, sai o ganho dele
      const movs = [];
      const sEnt = ext.entregas === 1 ? '' : 's';
      if (prestacao) {
        if (ext.dinheiroRecebidoCentavos > 0) movs.push({ tipo: 'entrada_motoboy', valorCentavos: ext.dinheiroRecebidoCentavos, descricao: `Acerto ${nome}: dinheiro dos clientes (${ext.entregas} entrega${sEnt})` });
        if (ext.fundoTrocoCentavos > 0) movs.push({ tipo: 'troco_motoboy_volta', valorCentavos: ext.fundoTrocoCentavos, descricao: `Troco devolvido por ${nome}` });
        if (pagarAgora === 'dinheiro' && ext.receberCentavos > 0) movs.push({ tipo: 'pagamento_equipe', valorCentavos: ext.receberCentavos, tipoPessoa: 'motoboy', pessoaId: uid, descricao: `Pagamento motoboy ${nome} (${ext.entregas} entrega${sEnt})` });
      } else {
        if (naGaveta > 0) movs.push({ tipo: 'entrada_motoboy', valorCentavos: naGaveta, descricao: `Acerto ${nome}: ${pagoComo === 'dinheiro' ? 'devolveu (já descontado o ganho dele)' : 'dinheiro dos clientes + troco'}` });
        if (naGaveta < 0) movs.push({ tipo: 'saida_motoboy', valorCentavos: -naGaveta, descricao: `Pagamento Motoboy ${nome} (${ext.entregas} entrega${sEnt})` });
      }
      const movsProntos = movs.map(m => ({ motoboyNome: nome, ...m, valorCentavos: Math.round(m.valorCentavos), pagoComo, por: quem, acertoId, motoboyId: uid, autorizadoPor, em: agora, id: crypto.randomUUID() }));
      // Turnos do caixa: o troco "em trânsito" deste motoboy vira "devolvido" e os lançamentos do acerto entram na gaveta.
      // Grava a lista inteira só se ninguém mexeu no turno desde a leitura (versão): se mexeu, tenta tudo de novo.
      const reviver = (m) => { if (!m || typeof m !== 'object') return m; const o = { ...m }; for (const k of Object.keys(o)) if (typeof o[k] === 'string' && ISO_DATA.test(o[k])) o[k] = new Date(o[k]); return o; };
      const turnosCaixa = [...new Set([...((turnoMb && Array.isArray(turnoMb.trocoTurnos)) ? turnoMb.trocoTurnos : []), turnoId].filter(t => /^[A-Za-z0-9]{6,40}$/.test(String(t || ''))))].slice(0, 20);
      let noCaixa = false;
      for (const tid of turnosCaixa) {
        const r = await fs.lerComVersao(`lojas/${lojaId}/turnos/${tid}`);
        if (!r) continue;
        let mudou = false;
        const lista = (Array.isArray(r.dados.movimentos) ? r.dados.movimentos : []).map(m => {
          const o = reviver(m);
          if (o && o.tipo === 'troco_motoboy' && o.motoboyId === uid && o.status === 'em_transito') { mudou = true; return { ...o, status: 'devolvido', devolvidoEm: agora, acertoId }; }
          return o;
        });
        if (tid === turnoId && movsProntos.length) { lista.push(...movsProntos); mudou = true; noCaixa = true; }
        if (mudou) escritas.push({ caminho: `lojas/${lojaId}/turnos/${tid}`, mascara: true, versao: r.versao, dados: { movimentos: lista } });
      }
      if (movsProntos.length && !noCaixa) throw new ErroPedido('Abra o caixa para lançar o acerto na gaveta.', 409);
      // Ganho do motoboy: guardado em "A pagar" (sai da gaveta só quando o gerente pagar) ou registrado como pago agora
      if (prestacao && ext.receberCentavos > 0) {
        const emMs = agora.getTime();
        if (pagoComo === 'a_pagar') escritas.push(...escritasAPagar(`lojas/${lojaId}`, [{ id: uid, nome, tipo: 'motoboy', centavos: ext.receberCentavos }], { origem: 'acerto', acertoId, entregas: ext.entregas }, acertoId, emMs));
        else escritas.push({ caminho: `lojas/${lojaId}/equipePagamentos/${idAleatorio('p_')}`, novo: true, dados: { pessoaId: uid, nome, tipo: 'motoboy', valorCentavos: ext.receberCentavos,
          pagoComo, em: agora, por: quem, porNome: nomeQuem || null, autorizadoPor, turnoId: pagoComo === 'dinheiro' ? turnoId : null,
          terminalId: terminalId || null, acertoId, entregas: ext.entregas, noAcerto: true } });
        // Pago na hora do acerto: anota a data do pagamento (tela "Equipe a pagar" e dia do próximo aviso).
        // Se ainda há valor guardado de antes, não mexe: aquele valor continua contando desde o último pagamento.
        if (pagoComo !== 'a_pagar') {
          const contaEq = await fs.ler(`lojas/${lojaId}/equipeConta/${uid}`);
          if (!((Number(contaEq && contaEq.aPagarCentavos) || 0) > 0)) {
            escritas.push({ caminho: `lojas/${lojaId}/equipeConta/${uid}`, mascara: true,
              dados: { nome, tipo: 'motoboy', ultimoPagamentoEm: agora, ultimoPagamentoCentavos: ext.receberCentavos, atualizadoEm: agora } });
          }
        }
      }
      if (escritas.length > 495) throw new ErroPedido('Acerto grande demais para gravar de uma vez. Faça o acerto "só de hoje" primeiro.', 409);
      // Tudo ou nada
      if (!(await fs.gravarJuntos(escritas))) return null;
      // Depois de gravado: espelho do troco no app do motoboy e o registro de auditoria (não mexem em dinheiro)
      await espelharTroco(fs, lojaId, uid, 0);
      await gravarLogPdv(fs, lojaId, { operadorId: quem, operadorNome: nomeQuem, papel, terminalId, turnoId, acao: 'QUITACAO_MOTOBOY', autorizadoPor: autorizado,
        detalhes: { acertoId, nome, motoboyId: uid, entregas: ext.entregas, ocorrencias: ext.ocorrencias || 0, valorCentavos: ext.receberCentavos, pagoComo, periodo, naGavetaCentavos: naGaveta, incluiuAntigas: incluirAntigas,
          caixaNome: cxInfo ? cxInfo.nome : null, ...(escolhaMb && escolhaMb.turnoId !== turnoId ? { caixaEscolhidoMotoboy: escolhaMb.nome || escolhaMb.turnoId } : {}) } }).catch(() => {});
      // 💸 Abater o vale junto com o acerto (21/12/2026): o ganho acabou de ir para "A pagar"; quita o vale que ele deve, sem dinheiro.
      // Se der errado, o acerto continua valendo e o vale pode ser abatido depois em 💰 Equipe: a pagar.
      let valeAcerto = null;
      if (corpo.abaterVale === true && prestacao && pagoComo === 'a_pagar' && ext.receberCentavos > 0) {
        try {
          const rv = await pagarEquipe(fs, lojaId, { pessoaId: uid, valorCentavos: 0, pagoComo: 'vale', turnoId: null, terminalId: terminalId || null, quem, nomeQuem, autorizado, soVale: true, loja, origem: { acertoId } });
          valeAcerto = { abatidoCentavos: rv.pagamento.valeAbatidoCentavos || 0, valeDepoisCentavos: rv.pagamento.valeDepoisCentavos || 0, aPagarDepoisCentavos: rv.pagamento.saldoDepoisCentavos || 0 };
        } catch (err) { valeAcerto = { erro: err instanceof ErroPedido ? err.message : 'Não deu para abater o vale agora. Abata em 💰 Equipe: a pagar.' }; }
      }
      return jsonResponse({ ok: true, acertoId, noCaixa: noCaixa || (!movsProntos.length && Boolean(turnoId)), resumo: { ...resumo, confirmadoEm: agora.toISOString() }, ...(valeAcerto ? { vale: valeAcerto } : {}) });
    }
    // 🕰 Corridas com mais de 45 dias sem acerto que a loja já pagou fora do app: ficam marcadas como pagas (com PIN), sem mexer no caixa
    if (corpo.acao === 'antigasPagasFora') {
      const autorizado = await exigirSupervisor(fs, lojaId, quem, papel, corpo.pin, 'marcar corridas antigas como pagas', { terminalId: corpo.terminalId, turnoId: corpo.turnoId });
      const ext = await extratoTurno(fs, lojaId, uid, loja);
      const ids = (ext.antigas && ext.antigas.ids) || [];
      if (!ids.length) throw new ErroPedido('Não há corridas antigas sem acerto.', 409);
      const marca = 'fora_' + [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, '0')).join('');
      const agora = new Date();
      await fs.atualizarVarios(ids.map(id => ({ caminho: `lojas/${lojaId}/pedidos/${id}`, dados: { acertoId: marca, repasseMotoboyStatus: 'pago', freteEstado: 'frete_quitado', repasseQuitadoEm: agora, repasseQuitacaoId: marca, repassePagoFora: true } })));
      await gravarLogPdv(fs, lojaId, { operadorId: quem, operadorNome: nomeQuem, papel, terminalId: corpo.terminalId, turnoId: corpo.turnoId, acao: 'AJUSTE_REPASSE', autorizadoPor: autorizado,
        detalhes: { tipo: 'corridas antigas pagas fora do app', motoboyId: uid, qtd: ids.length, centavos: ext.antigas.centavos, dinheiroClientesCentavos: ext.antigas.dinheiroCentavos || 0, marca } }).catch(() => {});
      return jsonResponse({ ok: true, qtd: ids.length, dinheiroClientesCentavos: ext.antigas.dinheiroCentavos || 0 });
    }
    // ↩️ Baixa do dinheiro com entregador do app/frota (v298): a loja recebeu o dinheiro dele de volta;
    // credita a gaveta (entrada_motoboy) e marca os pedidos — segunda baixa não credita de novo.
    if (corpo.acao === 'baixaFrota') {
      const autorizado = await exigirSupervisor(fs, lojaId, quem, papel, corpo.pin, 'dar baixa no dinheiro do entregador do app', { terminalId: corpo.terminalId, turnoId: corpo.turnoId });
      const conhecidos = new Set([...(await fs.listar(`lojas/${lojaId}/entregadores`)).map(e => e.id), ...(await fs.listar(`lojas/${lojaId}/equipe`)).map(m => m.id)]);
      if (conhecidos.has(uid)) throw new ErroPedido('Este entregador é da loja: faça o acerto normal dele.', 409);
      const pedidos = await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'motoboyId', uid, 2000);
      const pend = pendentesFrota(pedidos, conhecidos)[0];
      if (!pend) throw new ErroPedido('Nada pendente com este entregador. O dinheiro já foi baixado.', 409);
      const turnoId = corpo.turnoId || turnoPdv || await caixaAberto(fs, lojaId);
      if (pend.dinheiroCentavos > 0 && !turnoId) throw new ErroPedido('Abra o caixa para o dinheiro entrar na gaveta.', 409);
      const marca = 'frota_' + [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, '0')).join('');
      const agora = new Date();
      const escritas = pend.pedidos.map(x => ({ caminho: `lojas/${lojaId}/pedidos/${x.id}`, mascara: true, existe: true,
        dados: { acertoId: marca, repasseMotoboyStatus: 'pago', freteEstado: 'frete_quitado', repasseQuitadoEm: agora, repasseQuitacaoId: marca, baixaFrotaEm: agora, baixaFrotaPor: quem } }));
      if (pend.dinheiroCentavos > 0) {
        const r = await fs.lerComVersao(`lojas/${lojaId}/turnos/${turnoId}`);
        if (!r || r.dados.status !== 'aberto') throw new ErroPedido('O caixa escolhido não está aberto. Nada foi gravado.', 409);
        const mov = { tipo: 'entrada_motoboy', valorCentavos: pend.dinheiroCentavos, motoboyId: uid, motoboyNome: pend.nome, acertoId: marca,
          descricao: `Baixa entregador do app ${pend.nome}: dinheiro dos clientes (${pend.entregas} entrega${pend.entregas === 1 ? '' : 's'})`,
          por: quem, autorizadoPor: autorizado === 'pin' ? 'Supervisor (PIN)' : 'Dono', em: agora, id: crypto.randomUUID() };
        escritas.push({ caminho: `lojas/${lojaId}/turnos/${turnoId}`, mascara: true, versao: r.versao,
          dados: { movimentos: [...(Array.isArray(r.dados.movimentos) ? r.dados.movimentos : []), mov] } });
      }
      if (!(await fs.gravarJuntos(escritas))) throw new ErroPedido('O caixa estava sendo mexido ao mesmo tempo. Nada foi gravado: tente de novo.', 409);
      await gravarLogPdv(fs, lojaId, { operadorId: quem, operadorNome: nomeQuem, papel, terminalId: corpo.terminalId, turnoId, acao: 'BAIXA_FROTA',
        detalhes: { motoboyId: uid, nome: pend.nome, entregas: pend.entregas, dinheiroCentavos: pend.dinheiroCentavos, cartaoCentavos: pend.cartaoCentavos, marca } }).catch(() => {});
      return jsonResponse({ ok: true, entregas: pend.entregas, dinheiroCentavos: pend.dinheiroCentavos, cartaoCentavos: pend.cartaoCentavos, noCaixa: pend.dinheiroCentavos > 0 });
    }
    // listar: um resumo por entregador cadastrado
    const [entregadores0, acertos, equipe, contasEquipe] = await Promise.all([fs.listar(`lojas/${lojaId}/entregadores`), fs.listar(`lojas/${lojaId}/acertos_motoboy`), fs.listar(`lojas/${lojaId}/equipe`), fs.listar(`lojas/${lojaId}/equipeConta`).catch(() => [])]);
    const jaListados = new Set(entregadores0.map(e => e.id));
    // Equipe (dono, balcão, gerente, cozinha) que fez entrega pelo app do entregador: aparece só quando
    // tem algo para acertar. O DONO entra igual (v298): entrega dele em dinheiro é dinheiro da loja na
    // rua até o acerto creditar a gaveta — antes ele era classificado como frota e o valor sumia.
    const daEquipe = (await Promise.all(equipe.filter(m => !jaListados.has(m.id)).slice(0, 15).map(async (m) => {
      const ext = await extratoTurno(fs, lojaId, m.id, loja);
      return ext.corridas.length || ext.fundoTrocoCentavos || ext.emRota ? { ...m, nome: `${m.nome || 'Equipe'} (${m.papel === 'dono' ? 'dono' : 'equipe'})` } : null;
    }))).filter(Boolean);
    const entregadores = [...entregadores0, ...daEquipe];
    const hoje = diaDaLoja(loja);
    const deHoje = acertos.filter(a => a.confirmadoEm && diaDaLoja(loja, new Date(a.confirmadoEm)) === hoje);
    const lista = await Promise.all(entregadores.slice(0, 30).map(async (e) => {
      const ext = await extratoTurno(fs, lojaId, e.id, loja);
      const meus = deHoje.filter(a => a.uid === e.id);
      const mes = hoje.slice(0, 7);
      const doMes = acertos.filter(a => a.uid === e.id && a.confirmadoEm && diaDaLoja(loja, new Date(a.confirmadoEm)).slice(0, 7) === mes);
      const conta = contasEquipe.find(c => c.id === e.id);
      return { uid: e.id, nome: e.nome || 'Entregador', chavePix: e.chavePix || null, ...ext,
        aPagarCentavos: Number(conta && conta.aPagarCentavos) || 0, valeCentavos: Math.max(0, Number(conta && conta.valeCentavos) || 0), freqPagamento: (conta && conta.freq) || null,
        acertadoMes: { acertos: doMes.length, entregas: doMes.reduce((x, a) => x + (Number(a.entregas) || 0), 0), receberCentavos: doMes.reduce((x, a) => x + (Number(a.receberCentavos) || 0), 0) },
        acertadoHoje: { acertos: meus.length, entregas: meus.reduce((x, a) => x + (Number(a.entregas) || 0), 0), receberCentavos: meus.reduce((x, a) => x + (Number(a.receberCentavos) || 0), 0), vendidoCentavos: meus.reduce((x, a) => x + (Number(a.vendidoCentavos) || 0), 0) } };
    }));
    const caixasAbertos = await caixasAbertosLista(fs, lojaId).catch(() => []);
    // Totais de hoje da loja inteira (v294): inclui entregador do app/frota, que não tem cartão de acerto.
    // Busca pelas entregas recentes (entregueEm em carimbo ou texto ISO — os dois caminhos de baixa) e
    // filtra pelo dia de trabalho; diária/bônus de hoje dos motoboys da loja entram no ganho.
    const pedidosRecentes = await fs.consultarMaiorIgual(`lojas/${lojaId}`, 'pedidos', 'entregueEm', new Date(Date.now() - 36 * 60 * 60 * 1000), 2000).catch(() => []);
    const resumoHoje = resumoEntregasHoje(pedidosRecentes, loja, diaTrabalho(loja, Date.now()), new Set(lista.map(e => e.uid)));
    const totaisHoje = {
      entregas: resumoHoje.entregas,
      vendidoCentavos: resumoHoje.vendidoCentavos,
      ganhoCentavos: resumoHoje.ganhoCentavos + lista.reduce((a, e) => a + (Number(e.diariaHojeCentavos) || 0) + (Number(e.bonusHojeCentavos) || 0), 0),
      foraDoAcerto: resumoHoje.foraDoAcerto
    };
    // Frota com dinheiro/cartão da loja na mão (v298): pendente visível até dar baixa, inclusive retroativo.
    const conhecidos = new Set([...entregadores0.map(e => e.id), ...equipe.map(m => m.id)]);
    const concluidos = await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'status', 'concluido', 2000).catch(() => []);
    const frota = pendentesFrota(concluidos, conhecidos);
    return jsonResponse({ entregadores: lista, pendentesFrota: frota, totaisHoje, repasse: (loja && loja.repasse) || null, caixaAberto: Boolean(turnoPdv || caixasAbertos.length || await caixaAberto(fs, lojaId)), caixasAbertos,
      pinProprio: Boolean(pinProprioNoAcerto(caixasAbertos, quem, papel, gerente, corpo.turnoId)) });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('acertosMotoboy', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível carregar.' }, 500);
  }
}

// =====================================================================
// ESTOQUE VIVO: baixa automática na venda, reposição diária e ajuste de perda (−1 quebra/consumo)
// produto: { controlarEstoque, estoque, estoqueDiario?, estoqueRepostoEm? ('AAAA-MM-DD' no fuso da loja) }
// =====================================================================
function diaDaLoja(loja, data = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: (loja && loja.fusoHorario) || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(data);
}
// Com reposição diária, o primeiro movimento do dia começa da quantidade cheia
function estoqueAtual(prod, hoje) {
  if (Number(prod.estoqueDiario) > 0 && prod.estoqueRepostoEm !== hoje) return Number(prod.estoqueDiario);
  return Number(prod.estoque) || 0;
}
// Estoque por variação (varejo): produto.estoqueGrade = { "Tamanho|Cor": qtd } ("-" quando não tem o grupo)
const usaGrade = (p) => Boolean(p && p.controlarGrade && p.estoqueGrade && typeof p.estoqueGrade === 'object');
function chaveGrade(prod, selecoes) {
  const g = prod.grupos || [];
  const nomeDe = (tipo) => {
    const gi = g.findIndex(x => x.tipo === tipo);
    if (gi < 0) return '-';
    const idx = selecoes && Array.isArray(selecoes[gi]) ? selecoes[gi][0] : undefined;
    const o = Number.isInteger(idx) ? (g[gi].opcoes || [])[idx] : null;
    return o ? String(o.nome || '').trim() : null;
  };
  const t = nomeDe('tamanho'), c = nomeDe('cor');
  if (t === null || c === null || (t === '-' && c === '-')) return null;
  return `${t}|${c}`;
}
// Aplica uma mudança no estoque de vários produtos; tenta de novo se outro pedido gravou no meio
async function mexerNoEstoque(fs, lojaId, loja, mudar) {
  const caminho = `lojas/${lojaId}/publico/cardapio_completo`;
  const hoje = diaDaLoja(loja);
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const lido = await fs.lerComVersao(caminho);
    if (!lido) return null;
    const produtos = (lido.dados.produtos || []).map(p => ({ ...p }));
    let mexeu = false;
    const resultado = {};
    if (mudar.faltas) mudar.faltas.length = 0;
    for (const p of produtos) {
      // v314: venda na oferta programada conta para o limite (e a devolução
      // desconta). Só conta se a oferta está valendo agora.
      const deltaOferta = mudar.contarOferta ? Number(mudar.contarOferta[p.id]) || 0 : 0;
      if (deltaOferta && p.oferta && Number(p.oferta.limiteQtd) > 0 && ofertaDoDia(p, loja)) {
        p.oferta = { ...p.oferta, vendidos: Math.max(0, Math.round(Number(p.oferta.vendidos) || 0) + deltaOferta) };
        mexeu = true;
      }
      if (mudar.grade && usaGrade(p)) {
        const deltas = mudar.grade(p);
        if (!deltas) continue;
        const g = { ...p.estoqueGrade };
        for (const [k, v] of Object.entries(deltas)) {
          if (!(k in g)) continue;
          const conta = Math.round((Number(g[k]) || 0) + v);
          if (conta < 0 && mudar.faltas) mudar.faltas.push({ produtoId: p.id, nome: p.nome, variacao: k, faltou: -conta });
          g[k] = Math.max(0, conta);
        }
        p.estoqueGrade = g;
        resultado[p.id] = g;
        mexeu = true;
        continue;
      }
      if (!p.controlarEstoque && !mudar.forcar?.includes(p.id)) continue;
      const novo = mudar.calc(p, estoqueAtual(p, hoje));
      if (novo === undefined) continue;
      if (novo < 0 && mudar.faltas) mudar.faltas.push({ produtoId: p.id, nome: p.nome, faltou: -Math.round(novo) });
      p.estoque = Math.max(0, Math.round(novo));
      p.controlarEstoque = true;
      if (Number(p.estoqueDiario) > 0) p.estoqueRepostoEm = hoje;
      resultado[p.id] = p.estoque;
      mexeu = true;
    }
    if (!mexeu) return resultado;
    // Reserva de estoque do site: se faltar qualquer item, não grava nada (o pedido é recusado)
    if (mudar.tudoOuNada && mudar.faltas && mudar.faltas.length) return null;
    if (await fs.atualizarSeVersao(caminho, { produtos }, lido.versao)) {
      await verificarEstoqueSeguranca(fs, lojaId, loja, { produtos });
      return resultado;
    }
  }
  throw new Error('estoque: muitas gravações ao mesmo tempo');
}

// v320: insumos (pão, carne, queijo...) não vão para a vitrine; ficam no
// documento privado da loja. Produto com ficha técnica (receita) consome
// insumos a cada venda e esgota quando falta insumo para montar.
const caminhoInsumos = (lojaId) => `lojas/${lojaId}/segredos/estoqueInsumos`;
const arredInsumo = (q) => Math.round((Number(q) || 0) * 1000) / 1000;
const temReceitaSrv = (prod) => Array.isArray(prod && prod.receita) && prod.receita.some(r => r && r.insumoId && Number(r.qtd) > 0);
async function lerInsumos(fs, lojaId) {
  const doc = await fs.ler(caminhoInsumos(lojaId)).catch(() => null);
  return Array.isArray(doc && doc.insumos) ? doc.insumos : [];
}
function disponivelReceitaSrv(prod, insumos) {
  if (!temReceitaSrv(prod)) return null;
  const mapa = new Map((insumos || []).map(i => [i.id, i]));
  let disp = Infinity;
  for (const r of prod.receita) {
    const ins = mapa.get(r.insumoId);
    if (!ins || !(Number(r.qtd) > 0)) return 0;
    disp = Math.min(disp, Math.floor((Number(ins.saldo) || 0) / Number(r.qtd) + 1e-9));
  }
  return Math.max(0, disp === Infinity ? 0 : disp);
}
function consumoReceitaSrv(produtos, itens) {
  const mapa = new Map((produtos || []).map(p => [p.id, p]));
  const consumo = {};
  for (const i of itens || []) {
    const prod = mapa.get(i.produtoId);
    if (!temReceitaSrv(prod)) continue;
    for (const r of prod.receita) {
      if (!r.insumoId || !(Number(r.qtd) > 0)) continue;
      consumo[r.insumoId] = arredInsumo((consumo[r.insumoId] || 0) + Number(r.qtd) * (Number(i.quantidade) || 0));
    }
  }
  return consumo;
}
// Mexe nos saldos dos insumos com trava de versão. tudoOuNada: se faltar
// qualquer um, não grava nada. Sem tudoOuNada, nunca fica negativo e a
// falta volta em faltas (divergência para o dono conferir).
async function mexerInsumos(fs, lojaId, deltas, { tudoOuNada = false, faltas = null } = {}) {
  const ids = Object.keys(deltas || {}).filter(id => Number(deltas[id]) !== 0);
  if (!ids.length) return { ok: true, saldos: {} };
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const lido = await fs.lerComVersao(caminhoInsumos(lojaId));
    const insumos = (Array.isArray(lido && lido.dados.insumos) ? lido.dados.insumos : []).map(i => ({ ...i }));
    const saldos = {};
    const faltasTentativa = [];
    let mexeu = false;
    for (const ins of insumos) {
      if (!(ins.id in deltas)) continue;
      const novo = arredInsumo((Number(ins.saldo) || 0) + Number(deltas[ins.id]));
      if (novo < 0) faltasTentativa.push({ insumoId: ins.id, nome: ins.nome, faltou: arredInsumo(-novo), unidade: ins.unidade || 'un' });
      ins.saldo = Math.max(0, novo);
      saldos[ins.id] = ins.saldo;
      mexeu = true;
    }
    if (!mexeu) return { ok: true, saldos };
    if (tudoOuNada && faltasTentativa.length) { if (faltas) faltas.push(...faltasTentativa); return { ok: false, faltas: faltasTentativa, saldos: {} }; }
    const dados = { insumos, atualizadoEm: new Date().toISOString() };
    const gravou = lido ? await fs.atualizarSeVersao(caminhoInsumos(lojaId), dados, lido.versao)
      : await fs.criarSeNaoExiste(caminhoInsumos(lojaId), dados);
    if (gravou) {
      if (faltas) faltas.push(...faltasTentativa);
      await verificarEstoqueSeguranca(fs, lojaId, null, { insumos });
      return { ok: !faltasTentativa.length, faltas: faltasTentativa, saldos };
    }
  }
  throw new Error('insumos: muitas gravações ao mesmo tempo');
}

// 🛟 Estoque de segurança (v320): ao entrar no limite (antes de esgotar),
// o dono recebe aviso no mural. O estado fica guardado no servidor: o aviso
// nasce só no cruzamento, não repete a cada venda/baixa e só volta a nascer
// depois que o saldo sobe acima do limite e cruza de novo.
const caminhoSegurancaEstoque = (lojaId) => `lojas/${lojaId}/segredos/estoqueSeguranca`;
const ESTOQUE_SEGURANCA_PADRAO_SRV = 5;
function limiteSegurancaProdutoSrv(prod) {
  const bruto = prod && prod.estoqueSeguranca;
  const n = bruto === undefined || bruto === null || bruto === '' ? ESTOQUE_SEGURANCA_PADRAO_SRV : Number(bruto);
  return Number.isFinite(n) ? Math.min(999, Math.max(0, Math.round(n))) : ESTOQUE_SEGURANCA_PADRAO_SRV;
}
function limiteSegurancaInsumoSrv(insumo) {
  const padrao = ({ un: 5, kg: 1, g: 500, L: 1, ml: 500 })[insumo && insumo.unidade] ?? 5;
  const bruto = insumo && insumo.limite;
  const n = bruto === undefined || bruto === null || bruto === '' ? padrao : Number(bruto);
  return Number.isFinite(n) ? Math.max(0, arredInsumo(n)) : padrao;
}
const formatarQtdSegurancaSrv = (q, unidade = 'un') =>
  `${arredInsumo(q).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${unidade}`;
function hashSegurancaSrv(texto) {
  let h = 5381;
  const t = String(texto || '');
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
function alertasSegurancaAtuaisSrv(produtos, insumos, loja) {
  const hoje = diaDaLoja(loja);
  const alertas = [];
  for (const prod of produtos || []) {
    if (!prod || prod.excluido || prod.pausado) continue;
    const limite = limiteSegurancaProdutoSrv(prod);
    if (!(limite > 0)) continue;
    if (usaGrade(prod)) {
      for (const [variacao, qtd] of Object.entries(prod.estoqueGrade || {})) {
        const saldo = Math.max(0, Math.round(Number(qtd) || 0));
        if (saldo <= limite) alertas.push({ chave: `produto_${prod.id}_${hashSegurancaSrv(variacao)}`, tipoItem: 'produto',
          produtoId: prod.id, nome: String(prod.nome || 'Produto').slice(0, 80),
          variacao: variacao.split('|').filter(x => x !== '-').join(' · ') || null,
          saldo, limite, unidade: 'un', montar: [] });
      }
    } else if (prod.controlarEstoque) {
      const saldo = Math.max(0, Math.round(estoqueAtual(prod, hoje) || 0));
      if (saldo <= limite) alertas.push({ chave: `produto_${prod.id}`, tipoItem: 'produto', produtoId: prod.id,
        nome: String(prod.nome || 'Produto').slice(0, 80), variacao: null, saldo, limite, unidade: 'un', montar: [] });
    }
  }
  for (const ins of insumos || []) {
    const limite = limiteSegurancaInsumoSrv(ins);
    const saldo = Math.max(0, arredInsumo(ins.saldo));
    if (!(limite > 0) || saldo > limite) continue;
    const montar = (produtos || []).filter(prod => prod && !prod.excluido && !prod.pausado && temReceitaSrv(prod)
      && prod.receita.some(r => r.insumoId === ins.id)).slice(0, 6)
      .map(prod => ({ produtoId: prod.id, nome: String(prod.nome || 'Produto').slice(0, 80), quantidade: disponivelReceitaSrv(prod, insumos) }));
    alertas.push({ chave: `insumo_${ins.id}`, tipoItem: 'insumo', insumoId: ins.id,
      nome: String(ins.nome || 'Insumo').slice(0, 80), variacao: null, saldo, limite,
      unidade: ins.unidade || 'un', montar });
  }
  return alertas;
}
async function verificarEstoqueSeguranca(fs, lojaId, loja = null, conhecidos = {}) {
  try {
    const [produtos, insumos, lojaAtual] = await Promise.all([
      conhecidos.produtos ? Promise.resolve(conhecidos.produtos) : produtosDaLoja(fs, lojaId),
      conhecidos.insumos ? Promise.resolve(conhecidos.insumos) : lerInsumos(fs, lojaId),
      loja ? Promise.resolve(loja) : fs.ler(`lojas/${lojaId}`).catch(() => null)
    ]);
    const atuais = alertasSegurancaAtuaisSrv(produtos, insumos, lojaAtual);
    const caminho = caminhoSegurancaEstoque(lojaId);
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      const lido = await fs.lerComVersao(caminho);
      const anteriores = (lido && lido.dados && lido.dados.alertas) || {};
      const agoraMs = Date.now();
      const alertas = {};
      const novos = [];
      for (const a of atuais) {
        const antes = anteriores[a.chave];
        const item = { ...a, emMs: antes && Number(antes.emMs) ? Number(antes.emMs) : agoraMs };
        alertas[a.chave] = item;
        if (!antes) novos.push(item);
      }
      const mudou = JSON.stringify(alertas) !== JSON.stringify(anteriores);
      if (!mudou) return { alertas: Object.values(alertas), novos: [] };
      const dados = { alertas, atualizadoEm: new Date().toISOString() };
      const gravou = lido ? await fs.atualizarSeVersao(caminho, dados, lido.versao)
        : await fs.criarSeNaoExiste(caminho, dados);
      if (gravou) return { alertas: Object.values(alertas), novos };
    }
  } catch (err) { console.error('estoque seguranca', err && err.message); }
  return { alertas: [], novos: [] };
}
function textoAlertaSegurancaSrv(a) {
  const saldo = formatarQtdSegurancaSrv(a.saldo, a.unidade || 'un');
  const limite = formatarQtdSegurancaSrv(a.limite, a.unidade || 'un');
  const nome = `${a.nome}${a.variacao ? ` (${a.variacao})` : ''}`;
  const montar = Array.isArray(a.montar) && a.montar.length
    ? ` · ${a.montar.map(m => `${m.nome}: dá para montar ${m.quantidade}`).join(' · ')}` : '';
  return Number(a.saldo) <= 0
    ? `Estoque de segurança: ${nome} esgotou (segurança até ${limite})${montar} — repor para voltar a vender.`
    : `Estoque de segurança: ${nome} restam ${saldo} (avisa até ${limite})${montar} — repor antes de esgotar.`;
}
// Mantém receitaDisponivel no produto público para a vitrine mostrar
// esgotado sem expor os insumos. Só grava quando o número muda.
async function atualizarDisponibilidadeReceita(fs, lojaId) {
  try {
    const insumos = await lerInsumos(fs, lojaId);
    const caminho = `lojas/${lojaId}/publico/cardapio_completo`;
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const lido = await fs.lerComVersao(caminho);
      if (!lido) return;
      const produtos = (lido.dados.produtos || []).map(p => ({ ...p }));
      let mexeu = false;
      for (const prod of produtos) {
        if (!temReceitaSrv(prod)) continue;
        const disp = disponivelReceitaSrv(prod, insumos);
        if (Number(prod.receitaDisponivel) !== disp) { prod.receitaDisponivel = disp; mexeu = true; }
      }
      if (!mexeu) return;
      if (await fs.atualizarSeVersao(caminho, { produtos }, lido.versao)) return;
    }
  } catch (err) { console.error('disponibilidade receita', err && err.message); }
}
async function produtosDaLoja(fs, lojaId) {
  const cardapio = await fs.ler(`lojas/${lojaId}/publico/cardapio_completo`).catch(() => null);
  return (cardapio && cardapio.produtos) || [];
}
// Baixa/devolve os insumos da receita dos itens vendidos.
async function mexerInsumosDaVenda(fs, lojaId, itens, sinal, opcoes = {}) {
  const produtos = await produtosDaLoja(fs, lojaId);
  const consumo = consumoReceitaSrv(produtos, itens);
  const deltas = Object.fromEntries(Object.entries(consumo).map(([id, q]) => [id, sinal * q]));
  if (!Object.keys(deltas).length) return { ok: true, faltas: [] };
  const r = await mexerInsumos(fs, lojaId, deltas, opcoes);
  if (r.ok || !opcoes.tudoOuNada) await atualizarDisponibilidadeReceita(fs, lojaId);
  return r;
}
async function baixarEstoque(fs, lojaId, loja, itens, faltas = null) {
  const qtd = {};
  itens.forEach(i => { qtd[i.produtoId] = (qtd[i.produtoId] || 0) + (Number(i.quantidade) || 0); });
  // Produto com grade: baixa só a variação vendida (pela chave pronta ou pelas escolhas do item)
  const grade = (p) => {
    const deltas = {};
    itens.filter(i => i.produtoId === p.id).forEach(i => {
      const k = i.variacao || chaveGrade(p, i.selecoes);
      if (k) deltas[k] = (deltas[k] || 0) - (Number(i.quantidade) || 0);
    });
    return Object.keys(deltas).length ? deltas : null;
  };
  const resultado = await mexerNoEstoque(fs, lojaId, loja, { calc: (p, atual) => (qtd[p.id] ? atual - qtd[p.id] : undefined), grade, faltas, contarOferta: qtd });
  // v320: ficha técnica — a venda também consome os insumos (nunca negativo;
  // falta vira divergência para o dono conferir, igual ao produto)
  try { await mexerInsumosDaVenda(fs, lojaId, itens, -1, { faltas }); } catch (err) { console.error('insumos venda', err && err.message); }
  return resultado;
}

// Reserva atômica para o pedido do site: confere e baixa na MESMA gravação (trava de versão).
// Devolve { ok: false, faltas } se algum item não tiver quantidade suficiente — nesse caso nada é baixado.
async function reservarEstoque(fs, lojaId, loja, itens) {
  const faltas = [];
  const qtd = {};
  itens.forEach(i => { qtd[i.produtoId] = (qtd[i.produtoId] || 0) + (Number(i.quantidade) || 0); });
  const grade = (p) => {
    const deltas = {};
    itens.filter(i => i.produtoId === p.id).forEach(i => {
      const k = i.variacao || chaveGrade(p, i.selecoes);
      if (k) deltas[k] = (deltas[k] || 0) - (Number(i.quantidade) || 0);
    });
    return Object.keys(deltas).length ? deltas : null;
  };
  const faltasIns = [];
  const reservaIns = await mexerInsumosDaVenda(fs, lojaId, itens, -1, { tudoOuNada: true, faltas: faltasIns });
  if (!reservaIns.ok) return { ok: false, faltas: faltasIns };
  await mexerNoEstoque(fs, lojaId, loja, { calc: (p, atual) => (qtd[p.id] ? atual - qtd[p.id] : undefined), grade, faltas, tudoOuNada: true, contarOferta: qtd });
  if (faltas.length) { try { await mexerInsumosDaVenda(fs, lojaId, itens, 1); } catch (_) {} }
  return { ok: faltas.length === 0, faltas };
}
// Desfaz uma reserva (pedido repetido ou Pix que não pôde ser criado)
async function desfazerReserva(fs, lojaId, loja, itens) {
  const qtd = {};
  itens.forEach(i => { qtd[i.produtoId] = (qtd[i.produtoId] || 0) + (Number(i.quantidade) || 0); });
  const grade = (p) => {
    const deltas = {};
    itens.filter(i => i.produtoId === p.id).forEach(i => { if (i.variacao) deltas[i.variacao] = (deltas[i.variacao] || 0) + (Number(i.quantidade) || 0); });
    return Object.keys(deltas).length ? deltas : null;
  };
  const resultado = await mexerNoEstoque(fs, lojaId, loja, { calc: (p, atual) => (qtd[p.id] ? atual + qtd[p.id] : undefined), grade, contarOferta: Object.fromEntries(Object.entries(qtd).map(([k, v]) => [k, -v])) });
  try { await mexerInsumosDaVenda(fs, lojaId, itens, 1); } catch (err) { console.error('insumos desfazer', err && err.message); }
  return resultado;
}

// Pedido cancelado antes de sair da loja: devolve ao estoque o que foi baixado na venda e devolve o
// prêmio do cartão fidelidade usado. Uma vez só por pedido (marcador estoqueAjustes/devolve_{id}).
async function devolverPedidoCancelado(fs, lojaId, loja, pedidoId) {
  const p = await fs.ler(`lojas/${lojaId}/pedidos/${pedidoId}`);
  if (!p || p.status !== 'cancelado') return { devolvido: false };
  const wa = String(p.clienteWhatsapp || '').replace(/\D/g, '');
  if (p.canceladoEmRota) {
    // Já tinha saído com o motoboy: o estoque não volta sozinho, mas o cupom e o cashback do cliente voltam (uma vez só)
    if (await fs.criarSeNaoExiste(`lojas/${lojaId}/estoqueAjustes/devolveMkt_${pedidoId}`, { acao: 'devolver_marketing', pedidoId, em: new Date() })) await devolverMarketing(fs, lojaId, p, wa);
    return { devolvido: false, emRota: true };
  }
  if (!(await fs.criarSeNaoExiste(`lojas/${lojaId}/estoqueAjustes/devolve_${pedidoId}`, { acao: 'devolver', pedidoId, em: new Date() }))) return { devolvido: false, repetido: true };
  if (Number(p.descontoFidelidadeCentavos) > 0 && wa.length >= 10) {
    try { await fs.incrementar(`lojas/${lojaId}/clientes/${wa}`, { premiosUsados: -1 }); } catch (err) { console.error('devolver premio', err && err.message); }
  }
  await devolverMarketing(fs, lojaId, p, wa);
  // Pedido do site: baixou na criação. Pedido do balcão: só se houve a baixa (usa os itens dela)
  let itens = p.canal === 'vitrine' ? (p.itens || []) : null;
  if (!itens) { const venda = await fs.ler(`lojas/${lojaId}/estoqueAjustes/venda_${pedidoId}`); itens = venda ? (venda.itens || []) : []; }
  if (!itens.length) return { devolvido: true, estoque: null };
  // Reposição diária: pedido de outro dia não soma (o estoque do dia já foi reposto cheio)
  const mesmoDia = diaDaLoja(loja, new Date(p.agendadoCriadoEm || p.criadoEm || Date.now())) === diaDaLoja(loja);
  const qtd = {};
  itens.forEach(i => { qtd[i.produtoId] = (qtd[i.produtoId] || 0) + (Number(i.quantidade) || 0); });
  const grade = (prod) => {
    const deltas = {};
    itens.filter(i => i.produtoId === prod.id).forEach(i => {
      const k = i.variacao || chaveGrade(prod, i.selecoes);
      if (k) deltas[k] = (deltas[k] || 0) + (Number(i.quantidade) || 0);
    });
    return Object.keys(deltas).length ? deltas : null;
  };
  const estoque = await mexerNoEstoque(fs, lojaId, loja, { grade,
    calc: (prod, atual) => (qtd[prod.id] && (mesmoDia || !(Number(prod.estoqueDiario) > 0)) ? atual + qtd[prod.id] : undefined) });
  try { await mexerInsumosDaVenda(fs, lojaId, itens, 1); } catch (err) { console.error('insumos devolver', err && err.message); }
  return { devolvido: true, estoque };
}

// Número do pedido em sequência no dia (1, 2, 3...), no fuso da loja. Sem internet com o banco: sorteia.
async function proximoNumeroPedido(fs, lojaId, loja) {
  try {
    const dia = diaDaLoja(loja);
    const r = await fs.incrementar(`lojas/${lojaId}/contadores/pedidos_${dia}`, { n: 1 }, { dia });
    if (r.n > 0) return r.n;
  } catch (err) { console.error('numero', err && err.message); }
  return 100 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900);
}
// Balcão lança pedido por telefone: pega o próximo número da mesma sequência do site
async function numeroPedidoBalcao(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const { fs } = await usuarioDaEquipe(request, env, lojaId, ['dono', 'balcao']);
    return jsonResponse({ numero: await proximoNumeroPedido(fs, lojaId, await fs.ler(`lojas/${lojaId}`)) });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('numeroPedidoBalcao', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível pegar o número.' }, 500);
  }
}

// Balcão: −1 por quebra/consumo/brinde, +1, repor tudo, ou baixa de venda feita no balcão
async function ajustarEstoque(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const ctxEq = await usuarioDaEquipe(request, env, lojaId, ['dono', 'balcao']);
    const { fs, uid } = ctxEq;
    const porNome = textoLimpo(ctxEq.nome, 60) || null;
    const loja = await fs.ler(`lojas/${lojaId}`);
    // 🔒 Operador do caixa: só a baixa da venda e a devolução do cancelado (o resto é o "Estoque de hoje" do painel)
    if (corpo.acao !== 'venda' && corpo.acao !== 'devolver') exigirForaDoCaixa(ctxEq, loja);
    if (corpo.acao !== 'venda' && corpo.acao !== 'devolver' && ctxEq.papel !== 'dono' && !(ctxEq.permissoes && ctxEq.permissoes.estoque))
      throw new ErroPedido('Você não tem permissão de Estoque. Peça ao dono para liberar em Equipe.', 403);
    if (corpo.acao === 'venda') {
      const limparSel = (sel) => Object.fromEntries(Object.entries(sel && typeof sel === 'object' ? sel : {}).slice(0, 20).map(([k, v]) => [k, (Array.isArray(v) ? v : []).slice(0, 20).map(n => Math.round(Number(n))).filter(n => Number.isInteger(n) && n >= 0)]));
      const brutos = Array.isArray(corpo.itens) ? corpo.itens : [];
      // Só unidades inteiras (sem venda fracionada nem etiqueta de balança)
      if (brutos.some(i => !Number.isInteger(Number(i && i.quantidade)) || Number(i.quantidade) < 1 || Number(i.quantidade) > 999)) throw new ErroPedido('Quantidade inválida: só unidades inteiras (1 a 999).');
      const itens = brutos.slice(0, 80).map(i => ({ produtoId: String(i.produtoId || ''), quantidade: Number(i.quantidade), selecoes: limparSel(i.selecoes), ...(typeof i.variacao === 'string' && i.variacao ? { variacao: i.variacao.slice(0, 80) } : {}) }));
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9]{6,64}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
      // Uma baixa só por pedido (se o botão for tocado duas vezes ou a internet repetir o envio)
      if (!(await fs.criarSeNaoExiste(`lojas/${lojaId}/estoqueAjustes/venda_${pedidoId}`, { acao: 'venda', pedidoId, por: uid, em: new Date(), itens }))) return jsonResponse({ ok: true, repetido: true });
      const faltas = [];
      const estoque = await baixarEstoque(fs, lojaId, loja, itens, faltas);
      // Custo histórico (guardado fora do cardápio público): fica gravado na venda, para o lucro do dia não mudar depois
      try {
        const custos = (await fs.ler(`lojas/${lojaId}/segredos/custos`)) || {};
        const mapa = custos.produtos || {};
        if (Object.keys(mapa).length) {
          const custoTotal = itens.reduce((a, i) => a + (Number(mapa[i.produtoId]) || 0) * i.quantidade, 0);
          await fs.atualizar(`lojas/${lojaId}/pedidos/${pedidoId}`, { custoTotalItensCentavos: custoTotal, custosUnitarios: Object.fromEntries(itens.map(i => [i.produtoId, Number(mapa[i.produtoId]) || 0])) });
        }
      } catch (err) { console.error('custo', err && err.message); }
      // Dois caixas venderam o último item sem internet: o estoque fica em 0 e o dono recebe o alerta
      if (faltas.length) {
        try {
          await gravarLogPdv(fs, lojaId, { acao: 'DIVERGENCIA_ESTOQUE', operadorId: uid, detalhes: { pedidoId, faltas: faltas.slice(0, 20) } });
          await fs.atualizar(`lojas/${lojaId}/pedidos/${pedidoId}`, { divergenciaEstoque: faltas.slice(0, 20) });
        } catch (err) { console.error('divergencia', err && err.message); }
      }
      return jsonResponse({ ok: true, estoque, ...(faltas.length ? { divergencia: faltas.slice(0, 20) } : {}) });
    }
    // Pedido cancelado: o que foi vendido volta para o estoque (uma vez só por pedido)
    if (corpo.acao === 'devolver') {
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9_]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
      return jsonResponse({ ok: true, ...(await devolverPedidoCancelado(fs, lojaId, loja, pedidoId)) });
    }
    // 📜 Movimentações (v320: hoje/7/30 dias, por produto; entrada, baixa,
    // contagem, ativação, venda e devolução — quem, quando e por quê)
    if (corpo.acao === 'ajustes') {
      const dias = [1, 7, 30].includes(Math.round(Number(corpo.dias))) ? Math.round(Number(corpo.dias)) : 1;
      const inicioDia = instanteNoFuso((loja && loja.fusoHorario) || 'America/Sao_Paulo', diaDaLoja(loja), 0);
      const inicio = inicioDia - (dias - 1) * 86400000;
      const soProduto = typeof corpo.produtoId === 'string' && corpo.produtoId ? corpo.produtoId.slice(0, 60) : '';
      const [lista, cardapio, equipe] = await Promise.all([fs.consultarMaiorIgual(`lojas/${lojaId}`, 'estoqueAjustes', 'em', new Date(inicio), 1000).catch(() => []),
        fs.ler(`lojas/${lojaId}/publico/cardapio_completo`), fs.listar(`lojas/${lojaId}/equipe`).catch(() => [])]);
      const nomeProd = (id) => (((cardapio && cardapio.produtos) || []).find(p => p.id === id) || {}).nome || 'Produto';
      const nomeEq = (id) => ((equipe.find(e => e.id === id) || {}).nome) || null;
      const linhas = [];
      for (const a of lista) {
        const base = { variacao: a.variacao || null, porNome: a.porNome || nomeEq(a.por) || null, em: a.em,
          antes: a.antes == null ? null : Number(a.antes), depois: a.depois == null ? null : Number(a.depois) };
        if (a.insumoId) {
          linhas.push({ ...base, produtoId: null, insumoId: a.insumoId, nome: a.nome || 'Insumo', unidade: a.unidade || null,
            acao: a.acao, delta: a.delta == null ? null : Number(a.delta), valor: a.valor == null ? null : Number(a.valor), motivo: a.motivo || null });
        } else if (a.produtoId && ['delta', 'definir', 'ativar', 'receita'].includes(a.acao)) {
          linhas.push({ ...base, produtoId: a.produtoId, nome: nomeProd(a.produtoId), acao: a.acao,
            delta: a.delta == null ? null : Number(a.delta), valor: a.valor == null ? null : Number(a.valor), motivo: a.motivo || null });
        } else if (['venda', 'devolver', 'devolucao'].includes(a.acao) && Array.isArray(a.itens)) {
          for (const it of a.itens) {
            const q = Math.round(Number(it.quantidade) || 0);
            if (!it.produtoId || !q) continue;
            linhas.push({ ...base, antes: null, depois: null, produtoId: it.produtoId, nome: nomeProd(it.produtoId),
              variacao: it.variacao || null, acao: a.acao, delta: a.acao === 'venda' ? -q : q, valor: null,
              motivo: a.acao === 'venda' ? 'venda' : 'devolucao', pedidoId: a.pedidoId || null });
          }
        }
      }
      const ajustes = linhas.filter(a => !soProduto || a.produtoId === soProduto)
        .sort((a, b) => String(b.em).localeCompare(String(a.em))).slice(0, 200);
      return jsonResponse({ ajustes, dias, parcial: lista.length >= 1000 });
    }
    // ✅ Ativar controle (v320): um produto ou vários, com quantidade inicial.
    // Quem já controla (ou usa tamanho/cor) fica como está e volta nomeado.
    if (corpo.acao === 'ativar') {
      const brutos = Array.isArray(corpo.itens) ? corpo.itens.slice(0, 200) : [];
      const itens = brutos.map(i => ({ produtoId: String(i && i.produtoId || ''), quantidade: Math.round(Number(i && i.quantidade)),
        seguranca: i && i.seguranca !== undefined && i.seguranca !== null && i.seguranca !== '' ? Math.round(Number(i.seguranca)) : ESTOQUE_SEGURANCA_PADRAO_SRV }))
        .filter(i => /^[A-Za-z0-9_-]{1,60}$/.test(i.produtoId) && Number.isFinite(i.quantidade) && i.quantidade >= 0 && i.quantidade <= 100000
          && Number.isFinite(i.seguranca) && i.seguranca >= 0 && i.seguranca <= 999);
      if (!itens.length) throw new ErroPedido('Escolha ao menos um produto e a quantidade inicial (0 ou mais).');
      const quer = new Map(itens.map(i => [i.produtoId, i.quantidade]));
      const segurancaQuer = new Map(itens.map(i => [i.produtoId, i.seguranca]));
      const ativadosSet = new Set();
      const r = await mexerNoEstoque(fs, lojaId, loja, { forcar: [...quer.keys()], calc: (p) => {
        if (!quer.has(p.id) || p.controlarEstoque || usaGrade(p)) return undefined;
        ativadosSet.add(p.id);
        p.estoqueSeguranca = segurancaQuer.get(p.id);
        return quer.get(p.id);
      } });
      const ativados = [...ativadosSet];
      if (!ativados.length) throw new ErroPedido('Esses produtos já controlam o estoque (ou usam tamanho/cor). Nada mudou.', 409);
      for (const id of ativados) {
        try { await fs.criarSeNaoExiste(`lojas/${lojaId}/estoqueAjustes/${Date.now()}_${uid.slice(0, 8)}_${crypto.randomUUID().slice(0, 6)}`,
          { produtoId: id, acao: 'ativar', delta: null, valor: quer.get(id), antes: null, depois: r[id], porNome, motivo: 'ativar', por: uid, em: new Date(), resultado: r[id] }); } catch (_) {}
      }
      return jsonResponse({ ok: true, ativados, estoque: r });
    }

    // 🛟 Limite de segurança por produto (Por quantidade; grade vale por variação)
    if (corpo.acao === 'seguranca') {
      const produtoIdSeg = String(corpo.produtoId || '');
      const limiteSeg = Math.round(Number(corpo.limite));
      if (!/^[A-Za-z0-9_-]{1,60}$/.test(produtoIdSeg)) throw new ErroPedido('Produto inválido.');
      if (!Number.isFinite(limiteSeg) || limiteSeg < 0 || limiteSeg > 999)
        throw new ErroPedido('Estoque de segurança inválido: unidades inteiras de 0 a 999. Use 0 para desligar o aviso.');
      const caminhoSeg = `lojas/${lojaId}/publico/cardapio_completo`;
      for (let tentativa = 0; tentativa < 4; tentativa++) {
        const lido = await fs.lerComVersao(caminhoSeg);
        if (!lido) throw new ErroPedido('Cardápio não encontrado.', 404);
        const produtos = (lido.dados.produtos || []).map(pr => ({ ...pr }));
        const prod = produtos.find(pr => pr.id === produtoIdSeg);
        if (!prod) throw new ErroPedido('Produto não encontrado. Recarregue a tela.', 404);
        if (!prod.controlarEstoque && !usaGrade(prod)) throw new ErroPedido('Ative o controle por quantidade antes de definir o estoque de segurança.', 409);
        prod.estoqueSeguranca = limiteSeg;
        if (await fs.atualizarSeVersao(caminhoSeg, { produtos }, lido.versao)) {
          const seg = await verificarEstoqueSeguranca(fs, lojaId, loja, { produtos });
          return jsonResponse({ ok: true, produtoId: produtoIdSeg, limite: limiteSeg, alertasNovos: seg.novos });
        }
      }
      throw new ErroPedido('Muitas gravações ao mesmo tempo. Tente de novo.', 409);
    }

    // 🧾 Insumos e ficha técnica (v320)
    if (corpo.acao === 'insumos') {
      return jsonResponse({ insumos: await lerInsumos(fs, lojaId) });
    }
    if (corpo.acao === 'insumo-salvar' || corpo.acao === 'insumo-excluir' || corpo.acao === 'insumo-mov') {
      const caminho = caminhoInsumos(lojaId);
      for (let tentativa = 0; tentativa < 4; tentativa++) {
        const lido = await fs.lerComVersao(caminho);
        const insumos = (Array.isArray(lido && lido.dados.insumos) ? lido.dados.insumos : []).map(i => ({ ...i }));
        let registro = null;
        if (corpo.acao === 'insumo-salvar') {
          const e = corpo.insumo || {};
          const nome = textoLimpo(e.nome, 60);
          const unidade = ['un', 'kg', 'g', 'L', 'ml'].includes(e.unidade) ? e.unidade : null;
          if (!nome) throw new ErroPedido('Escreva o nome do insumo (ex.: Pão de hambúrguer).');
          if (!unidade) throw new ErroPedido('Escolha a unidade do insumo: un, kg, g, L ou ml.');
          const custo = Math.round(Number(e.custoCentavos) || 0);
          const limite = arredInsumo(Math.max(0, Number(e.limite) || 0));
          if (custo < 0 || custo > 10000000) throw new ErroPedido('Custo do insumo inválido.');
          const existente = e.id ? insumos.find(i => i.id === String(e.id)) : null;
          if (existente) {
            Object.assign(existente, { nome, unidade, custoCentavos: custo, limite, codigoBarras: textoLimpo(e.codigoBarras, 30) || null });
            registro = { insumoId: existente.id, nome, acao: 'insumo-editar' };
          } else {
            const saldo = arredInsumo(Number(e.saldo) || 0);
            if (saldo < 0 || saldo > 1000000) throw new ErroPedido('Quantidade inicial do insumo inválida (0 ou mais).');
            const novo = { id: `ins_${crypto.randomUUID().slice(0, 8)}`, nome, unidade, saldo, custoCentavos: custo, limite, codigoBarras: textoLimpo(e.codigoBarras, 30) || null };
            insumos.push(novo);
            registro = { insumoId: novo.id, nome, acao: 'insumo-criar', valor: saldo, depois: saldo };
          }
        } else if (corpo.acao === 'insumo-excluir') {
          const id = String(corpo.insumoId || '');
          const idx = insumos.findIndex(i => i.id === id);
          if (idx < 0) throw new ErroPedido('Insumo não encontrado. Recarregue a tela.', 404);
          const produtos = await produtosDaLoja(fs, lojaId);
          const usando = produtos.filter(pr => temReceitaSrv(pr) && pr.receita.some(r => r.insumoId === id)).map(pr => pr.nome);
          if (usando.length) throw new ErroPedido(`Este insumo está na ficha técnica de: ${usando.slice(0, 5).join(', ')}. Tire ele da ficha antes de excluir.`, 409);
          registro = { insumoId: id, nome: insumos[idx].nome, acao: 'insumo-excluir' };
          insumos.splice(idx, 1);
        } else {
          const id = String(corpo.insumoId || '');
          const ins = insumos.find(i => i.id === id);
          if (!ins) throw new ErroPedido('Insumo não encontrado. Recarregue a tela.', 404);
          const antes = arredInsumo(ins.saldo);
          let depois;
          if (corpo.definir !== undefined && corpo.definir !== null) {
            depois = arredInsumo(corpo.definir);
            if (!Number.isFinite(depois) || depois < 0 || depois > 1000000) throw new ErroPedido('Quantidade contada inválida (0 ou mais).');
          } else {
            const d = arredInsumo(corpo.delta);
            if (!d || Math.abs(d) > 100000) throw new ErroPedido('Quantidade inválida.');
            depois = arredInsumo(antes + d);
            if (depois < 0) throw new ErroPedido(`Só tem ${antes} ${ins.unidade} de ${ins.nome}. Não dá para dar baixa em ${Math.abs(d)}.`, 409);
          }
          ins.saldo = depois;
          registro = { insumoId: id, nome: ins.nome, unidade: ins.unidade, acao: corpo.definir != null ? 'insumo-definir' : 'insumo-delta',
            delta: corpo.definir != null ? null : arredInsumo(corpo.delta), valor: corpo.definir != null ? depois : null,
            antes, depois, motivo: ['quebra', 'consumo', 'brinde', 'acerto', 'reposicao', 'venda_balcao'].includes(corpo.motivo) ? corpo.motivo : 'acerto' };
        }
        const dados = { insumos, atualizadoEm: new Date().toISOString() };
        const gravou = lido ? await fs.atualizarSeVersao(caminho, dados, lido.versao) : await fs.criarSeNaoExiste(caminho, dados);
        if (!gravou) continue;
        if (registro) {
          try { await fs.criarSeNaoExiste(`lojas/${lojaId}/estoqueAjustes/${Date.now()}_${uid.slice(0, 8)}_${crypto.randomUUID().slice(0, 6)}`,
            { ...registro, porNome, por: uid, em: new Date() }); } catch (_) {}
        }
        await atualizarDisponibilidadeReceita(fs, lojaId);
        const segIns = await verificarEstoqueSeguranca(fs, lojaId, loja, { insumos });
        return jsonResponse({ ok: true, insumos, alertasNovos: segIns.novos });
      }
      throw new ErroPedido('Muitas gravações ao mesmo tempo. Tente de novo.', 409);
    }
    if (corpo.acao === 'receita') {
      const produtoId = String(corpo.produtoId || '');
      const insumos = await lerInsumos(fs, lojaId);
      const idsValidos = new Set(insumos.map(i => i.id));
      const receitaBruta = Array.isArray(corpo.receita) ? corpo.receita.slice(0, 30) : [];
      const receita = [];
      for (const r of receitaBruta) {
        const insumoId = String(r && r.insumoId || '');
        const qtd = arredInsumo(r && r.qtd);
        if (!idsValidos.has(insumoId)) throw new ErroPedido('Um insumo da ficha não existe mais. Recarregue a tela e monte a ficha de novo.');
        if (!(qtd > 0) || qtd > 10000) throw new ErroPedido('Quantidade da ficha inválida: quanto o produto consome de cada insumo por venda (maior que zero).');
        if (!receita.some(x => x.insumoId === insumoId)) receita.push({ insumoId, qtd });
      }
      const caminho = `lojas/${lojaId}/publico/cardapio_completo`;
      for (let tentativa = 0; tentativa < 4; tentativa++) {
        const lido = await fs.lerComVersao(caminho);
        if (!lido) throw new ErroPedido('Cardápio não encontrado.', 404);
        const produtos = (lido.dados.produtos || []).map(pr => ({ ...pr }));
        const prod = produtos.find(pr => pr.id === produtoId);
        if (!prod) throw new ErroPedido('Produto não encontrado. Recarregue a tela.', 404);
        if (receita.length) { prod.receita = receita; prod.receitaDisponivel = disponivelReceitaSrv(prod, insumos); }
        else { delete prod.receita; delete prod.receitaDisponivel; }
        if (await fs.atualizarSeVersao(caminho, { produtos }, lido.versao)) {
          try { await fs.criarSeNaoExiste(`lojas/${lojaId}/estoqueAjustes/${Date.now()}_${uid.slice(0, 8)}_${crypto.randomUUID().slice(0, 6)}`,
            { produtoId, nome: prod.nome, acao: 'receita', motivo: 'receita', porNome, por: uid, em: new Date() }); } catch (_) {}
          const segRec = await verificarEstoqueSeguranca(fs, lojaId, loja, { produtos, insumos });
          return jsonResponse({ ok: true, receita, receitaDisponivel: prod.receitaDisponivel ?? null, alertasNovos: segRec.novos });
        }
      }
      throw new ErroPedido('Muitas gravações ao mesmo tempo. Tente de novo.', 409);
    }
    const produtoId = String(corpo.produtoId || '');
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(produtoId)) throw new ErroPedido('Produto inválido.');
    // venda_balcao (21/12/2026): saiu no balcão sem passar pelo caixa
    const motivo = ['quebra', 'consumo', 'brinde', 'acerto', 'reposicao', 'venda_balcao'].includes(corpo.motivo) ? corpo.motivo : 'acerto';
    const variacao = typeof corpo.variacao === 'string' ? corpo.variacao.slice(0, 80) : '';
    if (variacao) {
      let res;
      const v = Math.round(Number(corpo.acao === 'definir' ? corpo.valor : corpo.delta));
      if (!Number.isFinite(v) || Math.abs(v) > 100000 || (corpo.acao === 'definir' && v < 0) || (corpo.acao !== 'definir' && !v)) throw new ErroPedido('Quantidade inválida.');
      // 🚫 Tirar mais do que tem: recusa (antes o estoque ia para 0 sem avisar)
      const faltasV = [];
      let antesV = null;
      const r = await mexerNoEstoque(fs, lojaId, loja, { calc: () => undefined, faltas: faltasV, tudoOuNada: corpo.acao !== 'definir', grade: (p) => {
        if (p.id !== produtoId || !(variacao in p.estoqueGrade)) return null;
        antesV = Number(p.estoqueGrade[variacao]) || 0;
        return { [variacao]: corpo.acao === 'definir' ? v - antesV : v };
      } });
      if (faltasV.length) throw new ErroPedido(`Só tem ${antesV ?? 0} un. nesta variação. Não dá para tirar ${Math.abs(v)}.`, 409);
      res = r && r[produtoId] ? r[produtoId][variacao] : undefined;
      if (res === undefined) throw new ErroPedido('Variação não encontrada.', 409);
      try { await fs.criarSeNaoExiste(`lojas/${lojaId}/estoqueAjustes/${Date.now()}_${uid.slice(0, 8)}_${crypto.randomUUID().slice(0, 6)}`, { produtoId, variacao, acao: corpo.acao || 'delta', delta: corpo.acao === 'definir' ? null : v, valor: corpo.acao === 'definir' ? v : null, antes: antesV, depois: res, porNome, motivo, por: uid, em: new Date(), resultado: res }); } catch (_) {}
      return jsonResponse({ ok: true, estoque: res });
    }
    let calc;
    let antes = null;
    if (corpo.acao === 'definir') {
      const v = Math.round(Number(corpo.valor));
      if (!Number.isFinite(v) || v < 0 || v > 100000) throw new ErroPedido('Quantidade inválida.');
      calc = (p, atual) => { if (p.id !== produtoId) return undefined; antes = atual; return v; };
    } else {
      const d = Math.round(Number(corpo.delta) || 0);
      if (!d || Math.abs(d) > 1000) throw new ErroPedido('Quantidade inválida.');
      calc = (p, atual) => { if (p.id !== produtoId) return undefined; antes = atual; return atual + d; };
    }
    // 🚫 Tirar mais do que tem: recusa e não grava nada (antes o estoque ia para 0 sem avisar)
    const faltas = [];
    const r = await mexerNoEstoque(fs, lojaId, loja, { calc, forcar: corpo.acao === 'definir' ? [produtoId] : [], faltas, tudoOuNada: corpo.acao !== 'definir' });
    if (faltas.length) throw new ErroPedido(`Só tem ${antes ?? 0} un. Não dá para tirar ${Math.abs(Math.round(Number(corpo.delta) || 0))}.`, 409);
    if (!r || r[produtoId] === undefined) throw new ErroPedido('Este produto não controla estoque.', 409);
    // Registro do ajuste (quem, quando, motivo) para o dono conferir perdas
    try { await fs.criarSeNaoExiste(`lojas/${lojaId}/estoqueAjustes/${Date.now()}_${uid.slice(0, 8)}_${crypto.randomUUID().slice(0, 6)}`, { produtoId, acao: corpo.acao || 'delta', delta: Number(corpo.delta) || null, valor: corpo.acao === 'definir' ? Number(corpo.valor) : null, antes, depois: r[produtoId], porNome, motivo, por: uid, em: new Date(), resultado: r[produtoId] }); } catch (_) {}
    return jsonResponse({ ok: true, estoque: r[produtoId] });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('ajustarEstoque', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível ajustar o estoque.' }, 500);
  }
}

// 🔐 Auditoria 17/12/2026: erros de PIN contados também no Firestore (lojas/{id}/segredos/pinErros_{uid}),
// porque a memória do Worker é de cada instância e o limite de 8 erros em 10 min podia ser contornado.
async function pinBloqueadoFs(fs, lojaId, uid) {
  if (pinBloqueado(`pin:${lojaId}:${uid}`)) return true;
  try {
    const d = await fs.ler(`lojas/${lojaId}/segredos/pinErros_${uid}`);
    const agora = Date.now();
    return Boolean(d && Array.isArray(d.erros) && d.erros.filter(t => agora - Number(t) < 10 * 60 * 1000).length >= 8);
  } catch (_) { return false; }
}
async function anotarErroPinFs(fs, lojaId, uid) {
  anotarErroPin(`pin:${lojaId}:${uid}`);
  try {
    const caminho = `lojas/${lojaId}/segredos/pinErros_${uid}`;
    const agora = Date.now();
    const d = await fs.ler(caminho);
    const erros = (d && Array.isArray(d.erros) ? d.erros : []).map(Number).filter(t => agora - t < 10 * 60 * 1000).slice(-20);
    erros.push(agora);
    await fs.gravarJuntos([{ caminho, dados: { erros, atualizadoEm: new Date() } }]);
  } catch (_) {}
}

// 🔐 Autorização do PIN (auditoria 17/12/2026): quando o PIN confere, o servidor guarda uma autorização curta
// (lojas/{id}/autorizacoes/{autId}) com o tipo, quem pediu, o pedido e o valor. As regras do Firestore só aceitam
// cancelar venda aceita, dar desconto, consumo interno, tirar a taxa e "Pix caiu" com uma autorização válida.
// preco (auditoria A3): vender abaixo do preço do cardápio; 12 h como o desconto, porque a venda pode ficar na fila sem internet
const TIPOS_AUTORIZACAO = { cancelar: 15, frete: 15, pix: 15, pagamento: 15, desconto: 12 * 60, consumo: 12 * 60, preco: 12 * 60, abertura: 30, movimento: 15 };
async function criarAutorizacao(fs, lojaId, { tipo, uid, papel, pedidoId, valorCentavos, motivo, via }) {
  if (!TIPOS_AUTORIZACAO[tipo]) return null;
  const id = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
  const dados = { tipo, por: uid, papel: papel || null, criadoEm: new Date(), expiraEm: new Date(Date.now() + TIPOS_AUTORIZACAO[tipo] * 60000),
    motivo: motivo || null, via: via || 'pin' };
  if (pedidoId && /^[A-Za-z0-9_-]{6,60}$/.test(String(pedidoId))) dados.pedidoId = String(pedidoId);
  const v = Math.round(Number(valorCentavos));
  if (Number.isFinite(v) && v >= 0) dados.valorCentavos = Math.min(v, 100000000);
  await fs.criarSeNaoExiste(`lojas/${lojaId}/autorizacoes/${id}`, dados);
  return id;
}
// Usa uma autorização no servidor (rotas que também aceitam o PIN): confere dono, tipo, pedido e validade, e marca usada
async function usarAutorizacao(fs, lojaId, autId, uid, tipo, pedidoId) {
  if (!/^[a-f0-9]{24}$/.test(String(autId || ''))) return false;
  const caminho = `lojas/${lojaId}/autorizacoes/${autId}`;
  const a = await fs.ler(caminho);
  const expira = a && (a.expiraEm instanceof Date ? a.expiraEm.getTime() : Date.parse(a.expiraEm));
  if (!a || a.por !== uid || a.tipo !== tipo || a.usadaEm || !(expira > Date.now()) || (a.pedidoId && a.pedidoId !== pedidoId)) return false;
  await fs.atualizar(caminho, { usadaEm: new Date() });
  return true;
}

// PIN de 4 dígitos do dono: o funcionário do balcão precisa dele para cancelar pedido aceito ou dar desconto.
// Guardado só como hash com sal em lojas/{id}/segredos/pinDono (o app não consegue ler).
const hashPin = async (sal, pin) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${sal}:${pin}`)))].map(b => b.toString(16).padStart(2, '0')).join('');
async function pinDono(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const { fs, uid, papel, suporte } = await usuarioDaEquipe(request, env, lojaId, ['dono', 'balcao']);
    const caminho = `lojas/${lojaId}/segredos/pinDono`;
    const pin = String(corpo.pin || '');
    if (corpo.acao === 'status') return jsonResponse({ temPin: Boolean(await fs.ler(caminho)) });
    if (corpo.acao === 'definir') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono pode criar o PIN.', 403);
      if (suporte) throw new ErroPedido(MSG_SUPORTE_BLOQUEADO, 403);
      // M5 (auditoria): o PIN do dono pode ter de 4 a 6 números (6 é bem mais difícil de adivinhar)
      if (!/^\d{4,6}$/.test(pin)) throw new ErroPedido('O PIN precisa ter de 4 a 6 números.');
      const sal = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
      await fs.gravarJuntos([{ caminho, dados: { sal, hash: await hashPin(sal, pin), criadoEm: new Date(), criadoPor: uid } }]);
      return jsonResponse({ ok: true });
    }
    // PIN esquecido: o dono entra com e-mail e senha no próprio caixa (login à parte) e o servidor confere que é o dono
    // Autorização pedida junto com o PIN (tipo/pedido/valor): o app manda e o servidor guarda, se o PIN conferir
    const pedidoAut = { tipo: String(corpo.tipo || ''), uid, papel, pedidoId: corpo.pedidoId ? String(corpo.pedidoId) : null,
      valorCentavos: corpo.valorCentavos, motivo: String(corpo.motivo || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 120) || null };
    if (corpo.acao === 'verificar' && corpo.tokenDono) {
      if (await pinBloqueadoFs(fs, lojaId, uid)) throw new ErroPedido('Muitas tentativas erradas. Aguarde 10 minutos.', 429);
      let dono = null;
      try { dono = await verificarTokenFirebase(String(corpo.tokenDono), JSON.parse(env.FIREBASE_SERVICE_ACCOUNT).project_id); } catch (_) {}
      const membro = dono ? await fs.ler(`lojas/${lojaId}/equipe/${dono.sub}`) : null;
      const ok = Boolean(membro && membro.papel === 'dono');
      const motivo = String(corpo.motivo || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 120) || null;
      try { await gravarLogPdv(fs, lojaId, { acao: 'PIN', operadorId: uid, papel, terminalId: corpo.terminalId, turnoId: corpo.turnoId, autorizadoPor: ok ? 'dono' : null, detalhes: { motivo, autorizado: ok, via: 'e-mail e senha do dono' } }); } catch (_) {}
      if (!ok) { await anotarErroPinFs(fs, lojaId, uid); throw new ErroPedido('Esta conta não é a do dono da loja.', 403); }
      const autorizacaoId = await criarAutorizacao(fs, lojaId, { ...pedidoAut, via: 'senha do dono' });
      return jsonResponse({ ok: true, ...(autorizacaoId ? { autorizacaoId } : {}) });
    }
    // verificar: no máximo 8 tentativas a cada 10 minutos por pessoa (evita "chutar" o PIN)
    if (await pinBloqueadoFs(fs, lojaId, uid)) throw new ErroPedido('Muitas tentativas erradas. Aguarde 10 minutos ou chame o dono.', 429);
    // PIN em branco não conta como tentativa errada (M5)
    if (!pin) throw new ErroPedido('Digite o PIN do supervisor.', 400);
    // Vale o PIN do dono ou o PIN de um gerente (nunca o de quem pede)
    const conf = await conferirPinSupervisorFs(fs, lojaId, uid, pin);
    if (conf.semPin) throw new ErroPedido('O dono ainda não criou o PIN (⚙ Configurações → 🔐 PIN do dono).', 409);
    const ok = Boolean(conf.ok);
    if (conf.por === 'gerente') pedidoAut.via = `PIN do gerente ${conf.supNome}`.slice(0, 60);
    // Registro de auditoria: quem pediu, para quê e se o PIN estava certo (o dono confere em lojas/{id}/auditoria)
    const motivo = String(corpo.motivo || corpo.acaoAutorizada || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 120) || null;
    try { await gravarLogPdv(fs, lojaId, { acao: 'PIN', operadorId: uid, papel, terminalId: corpo.terminalId, turnoId: corpo.turnoId, detalhes: { motivo, autorizado: ok, ...(conf.por === 'gerente' ? { supervisor: 'gerente', supervisorId: conf.supUid, supervisorNome: conf.supNome } : {}), ...(pedidoAut.tipo ? { tipo: pedidoAut.tipo } : {}), ...(pedidoAut.pedidoId ? { pedido: pedidoAut.pedidoId } : {}), ...(Number.isFinite(Number(corpo.valorCentavos)) ? { valor: Math.round(Number(corpo.valorCentavos)) } : {}) } }); } catch (err) { console.error('auditoria', err && err.message); }
    if (!ok) { await anotarErroPinFs(fs, lojaId, uid); throw new ErroPedido('PIN errado.', 403); }
    const autorizacaoId = await criarAutorizacao(fs, lojaId, pedidoAut);
    return jsonResponse({ ok: true, autorizado: true, ...(autorizacaoId ? { autorizacaoId } : {}) });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('pinDono', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível conferir o PIN.' }, 500);
  }
}

// =====================================================================
// PDV (caixa do balcão): terminais (CX1, CX2...), turno por terminal, registro de auditoria imutável,
// devolução com vale-troca, cadastro relâmpago, entrada de estoque e PIN rápido do operador.
// Tudo em lojas/{lojaId}/... (isolado por loja). Auditoria, terminais, vales e segredos: só o Worker grava
// (as regras do Firestore não dão acesso do navegador a essas coleções = ninguém altera nem apaga).
// =====================================================================
const ACOES_LOG = new Set(['LOGIN', 'ABERTURA_TURNO', 'VENDA', 'SANGRIA', 'SUPRIMENTO', 'DESPESA', 'CANCELAMENTO_ITEM', 'DESCONTO', 'CADASTRO_RELAMPAGO',
  'ENTRADA_ESTOQUE', 'DEVOLUCAO_TROCA', 'SAIDA_TELA_CHEIA', 'FECHAMENTO_TURNO', 'ESTORNO', 'CONSUMO_INTERNO', 'TRANSFERENCIA_MOTOBOY',
  'BLOQUEIO_INATIVIDADE', 'TROCA_OPERADOR', 'DIVERGENCIA_ESTOQUE', 'AJUSTE_PAGAMENTO', 'PIN',
  'TRANSFERENCIA_TERMINAL', 'QUITACAO_MOTOBOY', 'DIVERGENCIA_REPASSE', 'AJUSTE_REPASSE', 'TRANSFERENCIA_PENDENCIAS', 'TROCO_MOTOBOY', 'REABERTURA_TURNO', 'SUPORTE', 'PAGAMENTO_EQUIPE', 'PRECO_ABAIXO', 'DEVOLUCAO_PIX', 'DEVOLUCAO_CLIENTE', 'DEVOLUCAO_CARTAO', 'VENDA_DIVERGENTE', 'VALE_SEM_BAIXA', 'ABERTURA_DIVERGENTE', 'CONTAGEM_REFEITA', 'FECHAMENTO_DIA', 'MOTOBOY_REABRIU_TURNO', 'ENTREGA_MOTOBOY_NAO_CONFERE', 'HISTORICO_PAGAMENTOS', 'SAIDA_CAIXA_LIBERADA', 'CREDENCIAL_EQUIPE', 'EQUIPE_DESATIVADA', 'EQUIPE_REATIVADA', 'BAIXA_FROTA', 'PRESENCA_MOTOBOY', 'QR_MESAS_TROCADOS', 'ESTORNO_MESA', 'TRANSFERIR_MESA', 'EXCECAO_CONFERIDA']);
// Estas só o servidor grava (o caixa não consegue mandar uma falsa)
const ACOES_SO_SERVIDOR = ['DIVERGENCIA_ESTOQUE', 'PIN', 'ABERTURA_TURNO', 'FECHAMENTO_TURNO', 'TRANSFERENCIA_TERMINAL', 'QUITACAO_MOTOBOY', 'DIVERGENCIA_REPASSE', 'AJUSTE_REPASSE', 'TRANSFERENCIA_PENDENCIAS', 'TROCO_MOTOBOY', 'REABERTURA_TURNO', 'SUPORTE', 'PAGAMENTO_EQUIPE', 'DEVOLUCAO_PIX', 'DEVOLUCAO_CLIENTE', 'DEVOLUCAO_CARTAO', 'VENDA_DIVERGENTE', 'VALE_SEM_BAIXA', 'CONTAGEM_REFEITA', 'FECHAMENTO_DIA', 'SAIDA_CAIXA_LIBERADA', 'CREDENCIAL_EQUIPE', 'BAIXA_FROTA', 'PRESENCA_MOTOBOY', 'QR_MESAS_TROCADOS', 'ESTORNO_MESA', 'TRANSFERIR_MESA', 'MOTOBOY_REABRIU_TURNO', 'ENTREGA_MOTOBOY_NAO_CONFERE', 'HISTORICO_PAGAMENTOS', 'EXCECAO_CONFERIDA', 'EQUIPE_DESATIVADA', 'EQUIPE_REATIVADA'];
// Ocorrências críticas ficam 12 meses; rotina, 90 dias (campo expiraEm para a política TTL do Firestore)
const ACOES_CRITICAS = new Set(['CANCELAMENTO_ITEM', 'DESCONTO', 'DEVOLUCAO_TROCA', 'SAIDA_TELA_CHEIA', 'FECHAMENTO_TURNO', 'ESTORNO', 'CONSUMO_INTERNO',
  'TRANSFERENCIA_MOTOBOY', 'PAGAMENTO_EQUIPE', 'DIVERGENCIA_ESTOQUE', 'SANGRIA', 'CADASTRO_RELAMPAGO', 'ENTRADA_ESTOQUE', 'AJUSTE_PAGAMENTO',
  'TRANSFERENCIA_TERMINAL', 'QUITACAO_MOTOBOY', 'DIVERGENCIA_REPASSE', 'AJUSTE_REPASSE', 'TRANSFERENCIA_PENDENCIAS', 'TROCO_MOTOBOY', 'REABERTURA_TURNO', 'SUPORTE', 'PRECO_ABAIXO', 'DEVOLUCAO_PIX', 'DEVOLUCAO_CLIENTE', 'DEVOLUCAO_CARTAO', 'VENDA_DIVERGENTE', 'VALE_SEM_BAIXA', 'ABERTURA_DIVERGENTE', 'CONTAGEM_REFEITA', 'FECHAMENTO_DIA', 'ENTREGA_MOTOBOY_NAO_CONFERE', 'HISTORICO_PAGAMENTOS', 'SAIDA_CAIXA_LIBERADA', 'CREDENCIAL_EQUIPE', 'ESTORNO_MESA', 'QR_MESAS_TROCADOS', 'EXCECAO_CONFERIDA']);
const textoLimpo = (v, max = 120) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, max);
function detalhesLimpos(d, nivel = 0) {
  if (d === null || d === undefined) return null;
  if (typeof d === 'number') return Number.isFinite(d) ? d : null;
  if (typeof d === 'boolean') return d;
  if (typeof d === 'string') return textoLimpo(d, 200);
  if (nivel > 2) return null;
  if (Array.isArray(d)) return d.slice(0, 20).map(x => detalhesLimpos(x, nivel + 1));
  if (typeof d === 'object') return Object.fromEntries(Object.entries(d).slice(0, 25).map(([k, v]) => [textoLimpo(k, 40), detalhesLimpos(v, nivel + 1)]));
  return null;
}
// Cópia limpa do resumo/snapshot do fechamento (só números, textos curtos, listas e objetos rasos)
function snapshotLimpo(d, nivel = 0) {
  if (d === null || d === undefined) return null;
  if (typeof d === 'number') return Number.isFinite(d) ? d : null;
  if (typeof d === 'boolean') return d;
  if (typeof d === 'string') return textoLimpo(d, 300);
  if (nivel > 3) return null;
  if (Array.isArray(d)) return d.slice(0, 80).map(x => snapshotLimpo(x, nivel + 1));
  if (typeof d === 'object') return Object.fromEntries(Object.entries(d).slice(0, 80).map(([k, v]) => [textoLimpo(k, 40), snapshotLimpo(v, nivel + 1)]));
  return null;
}
// Campos financeiros líquidos: só o dono vê (gerente e balcão ficam com os indicadores operacionais)
const CAMPOS_GERENCIAIS = ['financeiro', 'saldoLiquidoCentavos', 'lucratividade'];
const semGerencial = (o) => { const c = { ...(o || {}) }; CAMPOS_GERENCIAIS.forEach(k => delete c[k]); return c; };

// ---------- Conferência do servidor no fechamento: refaz a conta do caixa a partir dos pedidos e movimentos gravados ----------
// Mesma regra de js/turno.js → calcularResumo (se mudar lá, mude aqui). O resumo que o app manda continua sendo o que
// aparece no fechamento; esta conta fica ao lado (conferenciaServidor) e marca o fechamento como divergente quando não bate.
const FORMAS_CARTAO_SRV = new Set(['cartao', 'cartao_entrega', 'debito', 'credito']);
const partesPagamentoSrv = (p) => (Array.isArray(p.pagamentos) && p.pagamentos.length)
  ? p.pagamentos.map(x => ({ forma: x && x.forma, valorCentavos: Number(x && x.valorCentavos) || 0 }))
  : [{ forma: p.formaPagamento, valorCentavos: Number(p.totalCentavos) || 0 }];
// A3: quais vendas abaixo do cardápio não têm autorização válida (tipo "preco", do mesmo pedido, de quem vendeu)
async function precosSemAutorizacao(fs, base, avisos, pedidos, tu) {
  const porPedido = new Map();
  for (const a of avisos || []) if (a && a.tipo === 'preco' && a.pedidoId) porPedido.set(a.pedidoId, a);
  if (!porPedido.size) return [];
  const donoUid = tu && tu.donoUid ? tu.donoUid : null;
  const loja = await fs.ler(base).catch(() => null);
  const dono = (loja && loja.donoUid) || donoUid;
  const semPin = [];
  for (const [pedidoId, a] of porPedido) {
    const p = (pedidos || []).find(x => x && x.id === pedidoId) || {};
    if (dono && p.operadorId === dono) continue;
    let ok = false;
    if (a.autorizacaoId && /^[A-Za-z0-9_-]{6,60}$/.test(a.autorizacaoId)) {
      const aut = await fs.ler(`${base}/autorizacoes/${a.autorizacaoId}`).catch(() => null);
      ok = Boolean(aut && aut.tipo === 'preco' && aut.pedidoId === pedidoId);
    }
    a.autorizado = ok;
    if (!ok) semPin.push(a.pedido);
  }
  return semPin;
}

// Pedido ainda em andamento (v295): NÃO entra no faturamento selado nem nos canais. Se já foi pago no balcão,
// o dinheiro/filipeta já está na gaveta/maquininha e entra só na conta física (esperado/contagem), à parte.
// Ao passar para o próximo turno, o pedido ganha pagamentoJaContado/dinheiroJaNaGavetaCentavos: quando concluir
// no turno seguinte, o faturamento entra lá (1ª vez) sem somar o dinheiro de novo (ele já veio no fundo de troco).
const STATUS_EM_ANDAMENTO = ['novo', 'preparo', 'pronto', 'entrega'];
const jaContadoDe = (p) => {
  const j = (p && p.pagamentoJaContado && typeof p.pagamentoJaContado === 'object') ? p.pagamentoJaContado : {};
  return { dinheiro: Math.max(0, Math.round(Number(j.dinheiro) || Number(p && p.dinheiroJaNaGavetaCentavos) || 0)),
    cartao: Math.max(0, Math.round(Number(j.cartao) || 0)), pix: Math.max(0, Math.round(Number(j.pix) || 0)) };
};
// Dia em que a venda se concluiu (para a venda sem turno cair no dia certo, mesmo criada em outro dia)
const msConclusao = (p) => msDe(p && (p.entregueEm || p.concluidoEm || p.criadoEm));
// Venda concluída sem turno (caixa fechado na hora): rede do servidor (v295). Entra em Dinheiro/fluxo/fechar o dia
// pelo dia da conclusão, sem gravar nada: se depois for adotada por um turno e selada, sai daqui e entra no
// fechamento (nunca conta duas vezes, porque aqui só entra quem continua sem turnoId).
function resumoVendasSemTurno(pedidos) {
  const lista = (Array.isArray(pedidos) ? pedidos : []).filter(p => p && p.status === 'concluido' && !p.turnoId);
  const canais = { online: { pix: 0, cartao: 0 }, presencial: { dinheiro: 0, cartao: 0, pix: 0, outros: 0 }, apps: {} };
  let total = 0, consumo = 0, taxa = 0, vale = 0;
  for (const p of lista) {
    total += Number(p.totalCentavos) || 0;
    if (Number(p.taxaServicoCentavos) > 0) taxa += Number(p.taxaServicoCentavos);
    const online = p.pagamentoStatus === 'aprovado' && (p.formaPagamento === 'pix' || FORMAS_CARTAO_SRV.has(p.formaPagamento));
    for (const parte of partesPagamentoSrv(p)) {
      if (parte.forma === 'app') { const app = textoLimpo((p.plataforma && p.plataforma.nome) || 'App de entrega', 30) || 'App de entrega'; canais.apps[app] = (canais.apps[app] || 0) + parte.valorCentavos; continue; }
      if (parte.forma === 'consumo') { consumo += parte.valorCentavos; continue; }
      if (parte.forma === 'vale') { vale += parte.valorCentavos; continue; }
      const cartao = FORMAS_CARTAO_SRV.has(parte.forma);
      if (online && parte.forma === 'pix') canais.online.pix += parte.valorCentavos;
      else if (online && cartao) canais.online.cartao += parte.valorCentavos;
      else if (parte.forma === 'dinheiro') canais.presencial.dinheiro += parte.valorCentavos;
      else if (cartao) canais.presencial.cartao += parte.valorCentavos;
      else if (parte.forma === 'pix') canais.presencial.pix += parte.valorCentavos;
      else canais.presencial.outros += parte.valorCentavos;
    }
  }
  return { pedidos: lista.length, faturamentoCentavos: total - consumo - taxa - vale, canais, lista };
}

// Indicadores "Como está a loja" (v297): vendas pelo MESMO critério do painel — pedido concluído
// pela entrega dentro do período (dia da loja vira às 5h, o cliente manda desde/fim nesse critério).
// Antes somava fechamentos pelo dia em que o caixa ABRIU: turno aberto em 20/12 e vendendo em 25/12
// zerava Vendas/Ticket/Tempo (6 pedidos, R$ 644,30 no painel x R$ 0,00 aqui). Faturamento segue a
// regra única do fechamento/Vendas: total − taxa de serviço − consumo interno − vale-troca.
function resumoIndicadoresPedidos(pedidos, inicioMs, fimMs) {
  const n = (v) => Number(v) || 0;
  const a = { faturamento: 0, pedidos: 0, cancelados: 0, entregas: 0, retiradas: 0, consumo: 0, taxaServico: 0,
    pagamentos: { pix: 0, cartao: 0, dinheiro: 0, outros: 0, apps: 0 }, tempoSoma: 0, tempoQtd: 0,
    semTurnoPedidos: 0, semTurnoCentavos: 0 };
  const prod = new Map();
  for (const p of Array.isArray(pedidos) ? pedidos : []) {
    if (!p) continue;
    if (p.status === 'cancelado') {
      const mc = msDe(p.canceladoEm) || msDe(p.criadoEm);
      if (mc >= inicioMs && mc < fimMs) a.cancelados++;
      continue;
    }
    if (p.status !== 'concluido') continue;
    const mc = msConclusao(p);
    if (!(mc >= inicioMs && mc < fimMs)) continue;
    const partes = partesPagamentoSrv(p);
    const consumo = partes.filter(x => x.forma === 'consumo').reduce((x, y) => x + n(y.valorCentavos), 0);
    const vale = partes.filter(x => x.forma === 'vale').reduce((x, y) => x + n(y.valorCentavos), 0);
    const taxa = n(p.taxaServicoCentavos);
    const valor = Math.max(0, n(p.totalCentavos) - taxa - consumo - vale);
    const conta = !(p.mesa && p.mesa.parte) && !(consumo && !valor);
    a.faturamento += valor; a.consumo += consumo; a.taxaServico += taxa;
    if (!p.turnoId && conta) { a.semTurnoPedidos++; a.semTurnoCentavos += valor; }
    if (conta) {
      a.pedidos++;
      if (p.tipoEntrega === 'retirada') a.retiradas++; else a.entregas++;
    }
    const online = p.pagamentoStatus === 'aprovado' && (p.formaPagamento === 'pix' || FORMAS_CARTAO_SRV.has(p.formaPagamento));
    for (const parte of partes) {
      if (parte.forma === 'consumo' || parte.forma === 'vale') continue; // fora do faturamento, fora do mix
      if (parte.forma === 'app') a.pagamentos.apps += n(parte.valorCentavos);
      else if (parte.forma === 'dinheiro') a.pagamentos.dinheiro += n(parte.valorCentavos);
      else if (FORMAS_CARTAO_SRV.has(parte.forma)) a.pagamentos.cartao += n(parte.valorCentavos);
      else if (parte.forma === 'pix') a.pagamentos.pix += n(parte.valorCentavos);
      else a.pagamentos.outros += n(parte.valorCentavos);
    }
    // Tempo de entrega: do pedido (ou pagamento/agenda liberada) até a entrega, só entrega de verdade
    const ini = msDe(p.agendaLiberadaEm) || msDe(p.pagoEm) || msDe(p.criadoEm);
    const fimEnt = msDe(p.entregueEm);
    if (p.tipoEntrega === 'entrega' && ini && fimEnt && fimEnt > ini && fimEnt - ini <= 3 * 3600000) {
      a.tempoSoma += (fimEnt - ini) / 60000; a.tempoQtd++;
    }
    if (valor) for (const i of Array.isArray(p.itens) ? p.itens : []) {
      const nome = textoLimpo(i && i.nome, 60); if (!nome) continue;
      const q = Number(i.quantidade) || 1;
      const x = prod.get(nome) || { nome, qtd: 0, valorCentavos: 0 };
      x.qtd += q; x.valorCentavos += n(i.unitarioCentavos) * q; prod.set(nome, x);
    }
  }
  a.ticket = a.pedidos ? Math.round(a.faturamento / a.pedidos) : 0;
  a.tempoMedioMin = a.tempoQtd ? Math.round(a.tempoSoma / a.tempoQtd) : null;
  a.topProdutos = [...prod.values()].sort((x, y) => y.qtd - x.qtd).slice(0, 12);
  delete a.tempoSoma;
  return a;
}
// Fechamento reaberto para recontar (v295): enquanto não houver versão nova selada do mesmo turno, o valor
// antigo continua nos relatórios (marcado reaberto) — as vendas não somem no meio da recontagem.
function fechamentosValidos(lista) {
  const chaveTurno = (f) => f.turnoId || String(f.id || '').replace(/_v\d+$/, '');
  const selados = new Set((lista || []).filter(f => f && f.status !== 'reaberto').map(chaveTurno));
  return (lista || []).filter(f => f && (f.status !== 'reaberto' || !selados.has(chaveTurno(f))));
}

// Ao passar um pedido em andamento para outro turno/caixa: marca o que já foi pago e contado neste turno,
// para o próximo não somar dinheiro/cartão/Pix duas vezes (o faturamento entra lá quando concluir).
function jaContadoAoPassar(p) {
  const anterior = jaContadoDe(p);
  const ja = { ...anterior };
  const online = p.pagamentoStatus === 'aprovado' && (p.formaPagamento === 'pix' || FORMAS_CARTAO_SRV.has(p.formaPagamento));
  const dinheiroComMotoboy = p.motoboyId && p.formaPagamento === 'dinheiro' && p.pagamentoStatus !== 'aprovado';
  const aReceber = !(Array.isArray(p.pagamentos) && p.pagamentos.length) && p.formaPagamento === 'dinheiro' && p.pagamentoStatus !== 'aprovado';
  for (const parte of partesPagamentoSrv(p)) {
    if (parte.forma === 'dinheiro' && !aReceber && !dinheiroComMotoboy) ja.dinheiro += parte.valorCentavos;
    else if (!online && FORMAS_CARTAO_SRV.has(parte.forma)) ja.cartao += parte.valorCentavos;
    else if (!online && parte.forma === 'pix') ja.pix += parte.valorCentavos;
  }
  return ja;
}

// ---------- v295-B: fila única "a devolver", venda do balcão conferida e movimento autorizado ----------
// Saldo a devolver NUNCA some por data: fica até zerar. Devolução parcial acumula no resumo
// (devolucaoPix/devolucaoCartao/devolucaoFrete/devolucaoEstorno/devolucaoPixDivergente:
//  { valorCentavos: total já devolvido, historico: [{valorCentavos, em, por, porNome, obs}] }).
const CAMPO_DEVOLUCAO = { pix_cancelado: 'devolucaoPix', cartao_cancelado: 'devolucaoCartao', frete_retirada: 'devolucaoFrete',
  estorno_manual: 'devolucaoEstorno', pix_divergente: 'devolucaoPixDivergente' };
const totalDevolvido = (resumo) => Math.max(0, Math.round(Number(resumo && resumo.valorCentavos) || 0));
function devolucoesDoPedido(p) {
  const n = (v) => Math.round(Number(v) || 0);
  const out = [];
  const add = (tipo, devidoCentavos, rotulo) => {
    const devido = Math.max(0, n(devidoCentavos));
    if (!devido) return;
    const devolvido = Math.min(devido, totalDevolvido(p[CAMPO_DEVOLUCAO[tipo]]));
    out.push({ tipo, rotulo, devidoCentavos: devido, devolvidoCentavos: devolvido, saldoCentavos: devido - devolvido });
  };
  const ipPago = p.pagamentoOnline === 'infinitepay' && p.pagamentoStatus === 'aprovado';
  if (p.status === 'cancelado' && p.pagamentoOnline === 'cartao' && p.pagamentoStatus === 'aprovado') add('cartao_cancelado', n(p.totalCentavos), 'Cartão online de pedido cancelado');
  else if (p.status === 'cancelado' && ((p.formaPagamento === 'pix' && p.pagamentoStatus === 'aprovado') || ipPago)) add('pix_cancelado', n(p.valorPagoCentavos) || n(p.totalCentavos), ipPago ? 'InfinitePay de pedido cancelado' : 'Pix de pedido cancelado');
  // Estorno no PDV/painel pago por Pix manual ou cartão (maquininha): o dinheiro não volta sozinho.
  // Dinheiro vivo sai da gaveta no estorno e vale/consumo não são devolução em dinheiro: fora da fila.
  else if (p.status === 'cancelado' && p.estornado) {
    const partes = partesPagamentoSrv(p).filter(x => x.forma === 'pix' || FORMAS_CARTAO_SRV.has(x.forma));
    add('estorno_manual', partes.reduce((a, x) => a + n(x.valorCentavos), 0), 'Estorno pago por Pix/cartão');
  }
  if (n(p.freteDevolverCentavos) > 0) add('frete_retirada', n(p.freteDevolverCentavos), 'Taxa de entrega (virou retirada)');
  const dv = p.pixDivergente;
  if (dv && !p.pixDivergenteResolvido && p.status === 'aguardando_pagamento') {
    const pago = n(dv.pagoCentavos), esperado = n(dv.esperadoCentavos) || n(p.totalCentavos);
    if (pago > esperado) add('pix_divergente', pago - esperado, 'Pix pago a mais');
    else if (pago > 0 && pago < esperado) out.push({ tipo: 'pix_divergente_menor', rotulo: 'Pix pago a menos', devidoCentavos: esperado - pago,
      devolvidoCentavos: 0, saldoCentavos: esperado - pago, pagoCentavos: pago, esperadoCentavos: esperado });
  }
  return out;
}
// Movimento da gaveta autorizado: gravado pelo servidor com PIN/dono (autorizadoPor) ou com o id da autorização.
// Lançamento direto antigo (sem isso) continua valendo na conta, mas aparece marcado para o dono.
const movimentoAutorizado = (m) => Boolean(m && (m.autorizadoPor === 'dono' || m.autorizadoPor === 'pin' || m.autorizacaoId));
const LIMITE_MOVIMENTO_ALTO_CENTAVOS = 20000; // R$ 200: sangria/despesa a partir daqui aparece no mural do dono
// Conferência da venda do balcão/telefone: itens × cardápio, soma × total, pagamentos × total.
// Produto fora do cardápio ou com preço livre (R$ 0: avulso/recarga) não bloqueia: volta em naoConferido.
function conferirVendaBalcao(p, cardapio) {
  const divergencias = [], naoConferido = [];
  if (!p || p.canal === 'vitrine' || p.plataforma || (p.mesa && p.mesa.parte)) return { ok: true, divergencias, naoConferido };
  const n = (v) => Math.round(Number(v) || 0);
  const itens = Array.isArray(p.itens) ? p.itens : [];
  const prods = new Map((cardapio && Array.isArray(cardapio.produtos) ? cardapio.produtos : []).filter(x => x && x.id).map(x => [x.id, x]));
  for (const i of itens) {
    if (!i || i.cortesia) continue;
    const prod = prods.get(i.produtoId);
    const u = n(i.unitarioCentavos);
    if (!prod || !(n(prod.precoCentavos) > 0)) { naoConferido.push({ item: String(i.nome || 'item').slice(0, 60), cobradoCentavos: u, motivo: prod ? 'preço livre no cardápio' : 'fora do cardápio (avulso/recarga)' }); continue; }
    const minimos = [n(prod.precoCentavos)];
    if (n(prod.precoAtacadoCentavos) > 0) minimos.push(n(prod.precoAtacadoCentavos));
    if (prod.oferta && Number.isInteger(Number(prod.oferta.precoCentavos))) minimos.push(n(prod.oferta.precoCentavos));
    const min = Math.min(...minimos);
    let max = Math.max(...minimos);
    for (const g of Array.isArray(prod.grupos) ? prod.grupos : []) {
      const precos = (Array.isArray(g.opcoes) ? g.opcoes : []).map(o => Math.max(0, n(o && o.precoCentavos))).sort((a, b) => b - a);
      max += precos.slice(0, Math.max(1, n(g.maximo) || 1)).reduce((a, x) => a + x, 0);
    }
    if (u < min) divergencias.push({ tipo: 'preco_abaixo', item: String(i.nome || '').slice(0, 60), cobradoCentavos: u, cardapioCentavos: min, comPin: Boolean(p.autorizacaoPrecoId) });
    else if (u > max) divergencias.push({ tipo: 'preco_acima', item: String(i.nome || '').slice(0, 60), cobradoCentavos: u, cardapioCentavos: max });
  }
  if (itens.length && p.subtotalCentavos != null) {
    const soma = itens.reduce((a, i) => a + n(i && i.unitarioCentavos) * (Number(i && i.quantidade) || 0), 0);
    if (soma !== n(p.subtotalCentavos)) divergencias.push({ tipo: 'subtotal', itensCentavos: soma, subtotalCentavos: n(p.subtotalCentavos) });
    const esperado = n(p.subtotalCentavos) - n(p.descontoCentavos) - n(p.descontoCupomCentavos) - n(p.descontoFidelidadeCentavos) - n(p.cashbackUsadoCentavos)
      + n(p.acrescimoCentavos) + n(p.freteCentavos) + n(p.taxaServicoCentavos);
    if (esperado !== n(p.totalCentavos)) divergencias.push({ tipo: 'total', esperadoCentavos: esperado, totalCentavos: n(p.totalCentavos) });
  }
  if (Array.isArray(p.pagamentos) && p.pagamentos.length) {
    const somaPag = p.pagamentos.reduce((a, x) => a + n(x && x.valorCentavos), 0);
    if (somaPag !== n(p.totalCentavos)) divergencias.push({ tipo: 'pagamentos', pagamentosCentavos: somaPag, totalCentavos: n(p.totalCentavos) });
  }
  const graves = divergencias.filter(d => d.tipo !== 'preco_abaixo' || !d.comPin);
  return { ok: !graves.length, divergencias, naoConferido: naoConferido.slice(0, 10) };
}


// v304: conta da gaveta linha a linha, cada linha expansível com os lançamentos que somam.
// Antes a linha "Acerto de motoboy R$ 2.060,60" agrupava acertos de hoje (R$ 1.995,70) + um
// acerto antigo do turno (R$ 64,90, turno aberto desde 20/12) sem nomear; e a sobra não tinha
// linha própria. Agora: total de cada linha = soma dos lançamentos listados, sempre; lançamento
// sem descrição/origem vira "lançamento antigo sem origem registrada" com a data, nunca escondido.
function montarContaGaveta(pedidos, estornosDeFora, tu, ajuda) {
  const ms = (v) => {
    if (!v) return null;
    if (v instanceof Date) return v.getTime() || null;
    if (typeof v === 'object' && Number(v._seconds)) return Number(v._seconds) * 1000;
    const n = typeof v === 'number' ? v : Date.parse(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const txt = (v, max = 90) => { const t = String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, max); return t || null; };
  const movs = Array.isArray(tu && tu.movimentos) ? tu.movimentos : [];
  const lancMov = (m) => {
    const descricao = txt(m && m.descricao);
    const quem = txt((m && (m.motoboyNome || m.porNome || m.pessoaNome || m.operadorNome)), 50);
    const origem = txt(m && (m.acertoId ? `acerto ${m.acertoId}` : m.pedidoNumero ? `pedido #${m.pedidoNumero}`
      : m.transferenciaId ? `transferência ${m.transferenciaId}` : m.origemTerminalId ? `veio do ${m.origemTerminalId}`
      : m.destinoTerminalId ? `foi para o ${m.destinoTerminalId}` : m.autorizadoPor ? `autorizado: ${m.autorizadoPor}` : null), 70);
    const semOrigem = !descricao && !origem && !quem;
    return {
      emMs: ms(m && (m.em || m.criadoEm || m.devolvidoEm)),
      tipo: txt(m && m.tipo, 40) || 'movimento',
      descricao: descricao || (semOrigem ? 'Lançamento antigo sem origem registrada' : 'Lançamento da gaveta'),
      quem, origem, semOrigem,
      valorCentavos: Math.round(Number(m && m.valorCentavos) || 0)
    };
  };
  const linha = (chave, rotulo, sinal, lancamentos) => ({
    chave, rotulo, sinal,
    totalCentavos: lancamentos.reduce((a, l) => a + l.valorCentavos, 0),
    lancamentos: [...lancamentos].sort((a, b) => (a.emMs || 0) - (b.emMs || 0))
  });
  const doTipo = (...tipos) => movs.filter(m => m && tipos.includes(m.tipo)).map(lancMov);
  const linhas = [];
  // Fundo e sobra: a sobra que ficou na gaveta na abertura ganha linha própria (antes ia escondida no fundo)
  const fundoTotal = Math.round(Number(tu && tu.fundoTrocoCentavos) || 0);
  const dv = tu && tu.divergenciaPassagem && typeof tu.divergenciaPassagem === 'object' ? tu.divergenciaPassagem : null;
  const esperadoAbertura = dv ? Math.round(Number(dv.esperadoCentavos) || 0) : null;
  const sobra = esperadoAbertura != null && fundoTotal > esperadoAbertura ? fundoTotal - esperadoAbertura : 0;
  const fundoBase = fundoTotal - sobra;
  const aberturaMs = ms(tu && tu.abertoEm);
  linhas.push(linha('fundo', 'Fundo de troco', 1, [{
    emMs: aberturaMs, tipo: 'abertura',
    descricao: sobra ? 'Fundo esperado na abertura do turno' : 'Valor informado na abertura do turno',
    quem: txt(tu && tu.operadorNome, 50), origem: tu && tu.numeroTurno ? `turno #${tu.numeroTurno}` : 'abertura do turno',
    semOrigem: false, valorCentavos: fundoBase
  }]));
  if (sobra > 0) linhas.push(linha('sobra', 'Sobra que ficou na gaveta', 1, [{
    emMs: ms(dv && dv.em) || aberturaMs, tipo: 'sobra_abertura',
    descricao: txt(dv && dv.motivoTexto) || 'Sobrou na gaveta em relação ao esperado na abertura',
    quem: txt(dv && dv.porNome, 50) || txt(tu && tu.operadorNome, 50), origem: 'diferença da abertura do turno',
    semOrigem: false, valorCentavos: sobra
  }]));
  // Dinheiro das vendas: pedidos que entraram e os descontos nomeados (com motoboy, a receber,
  // já estava na gaveta, estorno de outro caixa) — a soma dos lançamentos é o dinheiro no balcão
  const lancVendas = [];
  const nomeDe = ajuda.nomeDe, emPedido = (p) => ms(p && (p.entregueEm || p.concluidoEm || p.criadoEm));
  for (const p of ajuda.validos) {
    const v = ajuda.partesDinheiro(p);
    if (v) lancVendas.push({ emMs: emPedido(p), tipo: 'venda_dinheiro', descricao: `Pedido #${nomeDe(p)} — dinheiro recebido`,
      quem: txt(p.clienteNome || p.nomeCliente, 50), origem: p.canal === 'vitrine' ? 'loja online' : 'balcão/PDV', semOrigem: false, valorCentavos: v });
  }
  for (const p of pedidos.filter(ajuda.comMotoboy)) {
    const v = Math.round(Number(p.totalCentavos) || 0);
    if (v) lancVendas.push({ emMs: emPedido(p), tipo: 'dinheiro_com_motoboy', descricao: `Pedido #${nomeDe(p)} — dinheiro ainda com o motoboy (entra no acerto)`,
      quem: txt(p.motoboyNome, 50), origem: 'entrega em dinheiro', semOrigem: false, valorCentavos: -v });
  }
  for (const p of pedidos.filter(p => ajuda.aReceber(p) && !ajuda.comMotoboy(p))) {
    const v = Math.round(Number(p.totalCentavos) || 0);
    if (v) lancVendas.push({ emMs: emPedido(p), tipo: 'a_receber', descricao: `Pedido #${nomeDe(p)} — ainda a receber em dinheiro`,
      quem: txt(p.clienteNome || p.nomeCliente, 50), origem: 'pedido em andamento', semOrigem: false, valorCentavos: -v });
  }
  for (const p of [...ajuda.validos, ...pedidos.filter(p => p.status === 'cancelado' && !p.motoboyId)]) {
    const v = ajuda.jaContadoDinheiro(p);
    if (v) lancVendas.push({ emMs: emPedido(p), tipo: 'ja_na_gaveta', descricao: `Pedido #${nomeDe(p)} — já estava na gaveta do turno anterior`,
      quem: txt(p.clienteNome || p.nomeCliente, 50), origem: 'passagem de turno', semOrigem: false, valorCentavos: -v });
  }
  for (const p of estornosDeFora || []) {
    if (p.status !== 'cancelado' || !p.estornado || p.motoboyId) continue;
    const v = ajuda.partesDinheiro(p);
    if (v) lancVendas.push({ emMs: ms(p.canceladoEm) || emPedido(p), tipo: 'estorno_outro_caixa', descricao: `Pedido #${nomeDe(p)} — estorno em dinheiro de outro caixa`,
      quem: txt(p.clienteNome || p.nomeCliente, 50), origem: 'cancelamento/estorno', semOrigem: false, valorCentavos: -v });
  }
  linhas.push(linha('dinheiroVendas', 'Dinheiro das vendas do turno', 1, lancVendas));
  // Entradas: suprimento e sobra colocada separados; acerto, troco que voltou, outro caixa
  const suprimentos = doTipo('suprimento');
  const sobraColocada = suprimentos.filter(l => /sobra/i.test(l.descricao));
  const suprimentoPuro = suprimentos.filter(l => !/sobra/i.test(l.descricao));
  if (suprimentoPuro.length) linhas.push(linha('suprimento', 'Suprimento colocado na gaveta', 1, suprimentoPuro));
  if (sobraColocada.length) linhas.push(linha('sobraColocada', 'Sobra colocada na gaveta', 1, sobraColocada));
  const acertos = doTipo('entrada_motoboy');
  if (acertos.length) linhas.push(linha('acertoMotoboy', 'Acerto de motoboy (dinheiro dos clientes)', 1, acertos));
  const trocoVolta = doTipo('troco_motoboy_volta');
  if (trocoVolta.length) linhas.push(linha('trocoMotoboyVolta', 'Troco de motoboy que voltou', 1, trocoVolta));
  const transfEntra = doTipo('transferencia_entrada');
  if (transfEntra.length) linhas.push(linha('transferenciaEntrada', 'Veio de outro caixa', 1, transfEntra));
  // Saídas
  const despesas = movs.filter(m => m && m.tipo === 'despesa' && m.origem !== 'conta_pix').map(lancMov);
  if (despesas.length) linhas.push(linha('despesas', 'Despesas da gaveta', -1, despesas));
  const sangrias = doTipo('sangria');
  if (sangrias.length) linhas.push(linha('sangrias', 'Sangrias', -1, sangrias));
  const trocoSai = doTipo('saida_motoboy', 'troco_motoboy');
  if (trocoSai.length) linhas.push(linha('trocoAcerto', 'Troco/acerto que saiu', -1, trocoSai));
  const transfSai = doTipo('transferencia_saida');
  if (transfSai.length) linhas.push(linha('transferenciaSaida', 'Foi para outro caixa', -1, transfSai));
  const equipe = doTipo('pagamento_equipe');
  if (equipe.length) linhas.push(linha('equipe', 'Pagamento da equipe', -1, equipe));
  const totalLinha = (chave) => { const l = linhas.find(x => x.chave === chave); return l ? l.totalCentavos : 0; };
  return {
    linhas,
    fundoCentavos: fundoTotal, fundoBaseCentavos: fundoBase, sobraCentavos: sobra,
    suprimentoCentavos: suprimentoPuro.reduce((a, l) => a + l.valorCentavos, 0),
    sobraColocadaCentavos: sobraColocada.reduce((a, l) => a + l.valorCentavos, 0),
    saldoCentavos: linhas.reduce((a, l) => a + l.sinal * l.totalCentavos, 0),
    totalLinha
  };
}

function conferirCaixaServidor(pedidos, estornosDeFora, tu, cardapio) {
  const pagoOnline = (p) => p.pagamentoStatus === 'aprovado' && (p.formaPagamento === 'pix' || FORMAS_CARTAO_SRV.has(p.formaPagamento));
  const c = { online: { pix: 0, cartao: 0 }, presencial: { dinheiro: 0, cartao: 0, pix: 0, outros: 0 }, apps: {} };
  let total = 0, quantidade = 0, consumo = 0, taxa = 0, vale = 0, estornosDinheiro = 0, estornos = 0, descontos = 0, foraCentavos = 0, foraDinheiro = 0;
  let cancelados = 0, ocorrencias = 0, entregas = 0, retiradas = 0, pedidosSite = 0, pedidosBalcao = 0;
  const emAndamento = [];
  const contagemExtra = { cartao: 0, pix: 0 }; // filipeta/Pix de pedido em andamento já pago no balcão
  const jaContadoConcluidos = { cartao: 0, pix: 0 };
  const produtos = new Map();
  const avisos = [];
  const precoMinimo = new Map();
  for (const prod of (cardapio && Array.isArray(cardapio.produtos) ? cardapio.produtos : [])) {
    if (!prod || !prod.id) continue;
    const valores = [Number(prod.precoCentavos) || 0];
    if (Number(prod.precoAtacadoCentavos) > 0) valores.push(Number(prod.precoAtacadoCentavos));
    if (prod.oferta && Number.isInteger(Number(prod.oferta.precoCentavos))) valores.push(Number(prod.oferta.precoCentavos));
    precoMinimo.set(prod.id, Math.min(...valores));
  }
  const nomeDe = (p) => String(p.numeroPedido || String(p.id || '').slice(0, 6));
  for (const p of pedidos) {
    if (['aguardando_pagamento', 'agendado'].includes(p.status)) continue;
    if (p.status === 'cancelado') {
      cancelados++;
      const ja = jaContadoDe(p).dinheiro;
      if (ja > 0 && !p.motoboyId) { estornos += ja; estornosDinheiro += ja; } // dinheiro já estava na gaveta (veio no fundo) e voltou ao cliente
      else if (p.estornado && !p.motoboyId && !p.estornoNoTurnoId) {
        estornos += Number(p.totalCentavos) || 0;
        for (const parte of partesPagamentoSrv(p)) if (parte.forma === 'dinheiro') estornosDinheiro += parte.valorCentavos;
      }
      continue;
    }
    if (p.status === 'ocorrencia') { ocorrencias++; continue; }
    if (STATUS_EM_ANDAMENTO.includes(p.status)) {
      emAndamento.push({ numero: nomeDe(p), status: p.status, valorCentavos: Number(p.totalCentavos) || 0 });
      // Pago no balcão (lista de pagamentos) ou Pix/cartão presencial já recebido: a filipeta existe neste turno
      if (!pagoOnline(p)) for (const parte of partesPagamentoSrv(p)) {
        if (FORMAS_CARTAO_SRV.has(parte.forma)) contagemExtra.cartao += parte.valorCentavos;
        else if (parte.forma === 'pix') contagemExtra.pix += parte.valorCentavos;
      }
      continue; // fora do faturamento e dos canais selados
    }
    if (p.status !== 'concluido') continue;
    const ja = jaContadoDe(p);
    jaContadoConcluidos.cartao += ja.cartao; jaContadoConcluidos.pix += ja.pix;
    const partes = partesPagamentoSrv(p);
    if (!(p.mesa && p.mesa.parte) && !(partes.length && partes.every(x => x.forma === 'consumo'))) quantidade++;
    total += Number(p.totalCentavos) || 0;
    if (Number(p.taxaServicoCentavos) > 0) taxa += Number(p.taxaServicoCentavos);
    if (Number(p.descontoCentavos) > 0) descontos += Number(p.descontoCentavos);
    if (p.canal === 'vitrine') pedidosSite++; else pedidosBalcao++;
    if (p.tipoEntrega === 'retirada') retiradas++; else entregas++;
    for (const i of Array.isArray(p.itens) ? p.itens : []) {
      const nome = String((i && i.nome) || 'Item').slice(0, 60), q = Number(i && i.quantidade) || 1;
      const x = produtos.get(nome) || { nome, qtd: 0, valorCentavos: 0 };
      x.qtd += q; x.valorCentavos += (Number(i && i.unitarioCentavos) || 0) * q; produtos.set(nome, x);
    }
    const online = pagoOnline(p);
    for (const parte of partes) {
      if (parte.forma === 'app') { const app = textoLimpo((p.plataforma && p.plataforma.nome) || 'App de entrega', 30) || 'App de entrega'; c.apps[app] = (c.apps[app] || 0) + parte.valorCentavos; continue; }
      if (parte.forma === 'consumo') { consumo += parte.valorCentavos; continue; }
      if (parte.forma === 'vale') { vale += parte.valorCentavos; continue; }
      const cartao = FORMAS_CARTAO_SRV.has(parte.forma);
      if (online && parte.forma === 'pix') c.online.pix += parte.valorCentavos;
      else if (online && cartao) c.online.cartao += parte.valorCentavos;
      else if (parte.forma === 'dinheiro') c.presencial.dinheiro += parte.valorCentavos;
      else if (cartao) c.presencial.cartao += parte.valorCentavos;
      else if (parte.forma === 'pix') c.presencial.pix += parte.valorCentavos;
      else c.presencial.outros += parte.valorCentavos;
    }
    if (p.canal !== 'vitrine' && !p.plataforma && precoMinimo.size) {
      for (const i of Array.isArray(p.itens) ? p.itens : []) {
        const min = precoMinimo.get(i && i.produtoId);
        if (min == null || i.cortesia) continue;
        const u = Number(i.unitarioCentavos) || 0;
        if (u < min && avisos.length < 30) avisos.push({ tipo: 'preco', pedido: nomeDe(p), pedidoId: String(p.id || ''), item: String(i.nome || '').slice(0, 60), cobradoCentavos: u, cardapioCentavos: min, autorizacaoId: typeof p.autorizacaoPrecoId === 'string' ? p.autorizacaoPrecoId : null });
      }
    }
    if (Array.isArray(p.itens) && p.itens.length && p.subtotalCentavos != null) {
      const somaItens = p.itens.reduce((a, i) => a + (Number(i && i.unitarioCentavos) || 0) * (Number(i && i.quantidade) || 0), 0);
      if (somaItens !== Number(p.subtotalCentavos) && avisos.length < 30 && !(p.mesa && p.mesa.parte)) avisos.push({ tipo: 'subtotal', pedido: nomeDe(p), itensCentavos: somaItens, subtotalCentavos: Number(p.subtotalCentavos) || 0 });
    }
    // v295-B: total/pagamentos/preço inventado também viram aviso do fechamento (preço abaixo e subtotal já estão acima)
    if (p.canal !== 'vitrine' && !p.plataforma && !(p.mesa && p.mesa.parte)) {
      for (const d of conferirVendaBalcao(p, cardapio).divergencias) {
        if (['preco_abaixo', 'subtotal'].includes(d.tipo) || avisos.length >= 30) continue;
        avisos.push({ tipo: 'venda', pedido: nomeDe(p), pedidoId: String(p.id || ''), divergencia: d.tipo, item: d.item || null,
          cobradoCentavos: d.cobradoCentavos ?? d.pagamentosCentavos ?? d.totalCentavos ?? 0,
          cardapioCentavos: d.cardapioCentavos ?? d.esperadoCentavos ?? d.totalCentavos ?? 0 });
      }
    }
  }
  for (const p of estornosDeFora || []) {
    if (p.status !== 'cancelado' || !p.estornado || p.motoboyId) continue;
    foraCentavos += Number(p.totalCentavos) || 0;
    for (const parte of partesPagamentoSrv(p)) if (parte.forma === 'dinheiro') foraDinheiro += parte.valorCentavos;
  }
  const faturamento = total - consumo - taxa - vale - foraCentavos;
  const movs = Array.isArray(tu && tu.movimentos) ? tu.movimentos : [];
  const valor = (m) => Number(m && m.valorCentavos) || 0;
  const soma = (tipo) => movs.filter(m => m && m.tipo === tipo).reduce((a, m) => a + valor(m), 0);
  const dinheiroComMotoboy = (p) => p.motoboyId && p.formaPagamento === 'dinheiro' && p.pagamentoStatus !== 'aprovado' && !['cancelado', 'ocorrencia'].includes(p.status);
  const aReceber = (p) => !(Array.isArray(p.pagamentos) && p.pagamentos.length) && p.formaPagamento === 'dinheiro'
    && p.pagamentoStatus !== 'aprovado' && !['concluido', 'cancelado', 'ocorrencia', 'aguardando_pagamento', 'agendado'].includes(p.status);
  const validos = pedidos.filter(p => p.status === 'concluido' || STATUS_EM_ANDAMENTO.includes(p.status));
  const dinheiroVendas = validos.reduce((a, p) => a + partesPagamentoSrv(p).filter(x => x.forma === 'dinheiro').reduce((b, x) => b + x.valorCentavos, 0), 0);
  const jaNaGaveta = validos.reduce((a, p) => a + jaContadoDe(p).dinheiro, 0)
    + pedidos.filter(p => p.status === 'cancelado' && !p.motoboyId).reduce((a, p) => a + jaContadoDe(p).dinheiro, 0);
  const dinheiroBalcao = dinheiroVendas - pedidos.filter(dinheiroComMotoboy).reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0)
    - pedidos.filter(p => aReceber(p) && !dinheiroComMotoboy(p)).reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0) - foraDinheiro - jaNaGaveta;
  const despesasGaveta = movs.filter(m => m && m.tipo === 'despesa' && m.origem !== 'conta_pix').reduce((a, m) => a + valor(m), 0);
  const trocoTransito = movs.filter(m => m && m.tipo === 'troco_motoboy' && m.status === 'em_transito').reduce((a, m) => a + valor(m), 0);
  const manualDin = (tipo) => movs.filter(m => m && m.tipo === tipo && (!m.meio || m.meio === 'dinheiro')).reduce((a, m) => a + valor(m), 0);
  const esperado = (Number(tu && tu.fundoTrocoCentavos) || 0) + dinheiroBalcao - despesasGaveta - soma('sangria') + soma('suprimento')
    + manualDin('entrada_manual') - manualDin('saida_manual')
    + soma('entrada_motoboy') + soma('troco_motoboy_volta') - (soma('saida_motoboy') + soma('troco_motoboy') - trocoTransito) - trocoTransito
    + soma('transferencia_entrada') - soma('transferencia_saida') - soma('pagamento_equipe');
  // Conta aberta do saldo (v296/v303/v304): cada linha expansível com os lançamentos que somam
  // (data/hora, tipo, quem, origem). Total da linha = soma dos lançamentos, sempre; sobra com
  // linha própria; lançamento antigo sem origem rotulado, nunca somado escondido.
  const contaGaveta = montarContaGaveta(pedidos, estornosDeFora, tu, {
    validos, nomeDe,
    partesDinheiro: (p) => partesPagamentoSrv(p).filter(x => x.forma === 'dinheiro').reduce((b, x) => b + x.valorCentavos, 0),
    jaContadoDinheiro: (p) => jaContadoDe(p).dinheiro,
    comMotoboy: dinheiroComMotoboy, aReceber
  });
  const contaSaldo = {
    fundoCentavos: Number(tu && tu.fundoTrocoCentavos) || 0,
    fundoBaseCentavos: contaGaveta.fundoBaseCentavos,
    sobraCentavos: contaGaveta.sobraCentavos,
    dinheiroVendasCentavos: dinheiroBalcao,
    entradasCentavos: soma('suprimento') + soma('entrada_motoboy') + soma('troco_motoboy_volta') + soma('transferencia_entrada'),
    entradasDetalhe: {
      suprimentoCentavos: contaGaveta.suprimentoCentavos,
      sobraColocadaCentavos: contaGaveta.sobraColocadaCentavos,
      acertoMotoboyCentavos: soma('entrada_motoboy'),
      trocoMotoboyVoltaCentavos: soma('troco_motoboy_volta'),
      transferenciaEntradaCentavos: soma('transferencia_entrada')
    },
    despesasCentavos: despesasGaveta,
    sangriasCentavos: soma('sangria'),
    trocoAcertoCentavos: soma('saida_motoboy') + soma('troco_motoboy'),
    transferenciasSaidaCentavos: soma('transferencia_saida'),
    equipeCentavos: soma('pagamento_equipe'),
    linhas: contaGaveta.linhas,
    saldoCentavos: esperado
  };
  return { faturamentoCentavos: faturamento, quantidade, canais: c, esperadoCentavos: esperado, estornosCentavos: estornos,
    estornosDinheiroCentavos: estornosDinheiro, estornosDeOutroCaixaCentavos: foraCentavos, estornosDeOutroCaixaDinheiroCentavos: foraDinheiro,
    descontosCentavos: descontos, consumoInternoCentavos: consumo, taxaServicoCentavos: taxa, valeTrocaCentavos: vale,
    cancelados, ocorrencias, entregas, retiradas, pedidosSite, pedidosBalcao,
    ticketMedioCentavos: quantidade ? Math.round(faturamento / quantidade) : 0,
    topProdutos: [...produtos.values()].sort((a, b) => b.qtd - a.qtd).slice(0, 15),
    despesasCentavos: soma('despesa'), despesasContaCentavos: movs.filter(m => m && m.tipo === 'despesa' && m.origem === 'conta_pix').reduce((a, m) => a + valor(m), 0),
    sangriasCentavos: soma('sangria'), suprimentosCentavos: soma('suprimento'), pagamentosEquipeCentavos: soma('pagamento_equipe'),
    trocoTransitoCentavos: trocoTransito, contaSaldo, dinheiroBalcaoCentavos: dinheiroBalcao, dinheiroJaNaGavetaCentavos: jaNaGaveta,
    dinheiroPendenteMotoboyCentavos: pedidos.filter(p => dinheiroComMotoboy(p) && !p.acertoId).reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0),
    emAndamento: { pedidos: emAndamento.length, totalCentavos: emAndamento.reduce((a, x) => a + x.valorCentavos, 0), lista: emAndamento.slice(0, 50) },
    // Contagem às cegas de cartão/Pix: concluídos + em andamento já pago no balcão − o que já foi contado no turno anterior
    contagemCartaoEsperadoCentavos: c.presencial.cartao + contagemExtra.cartao - jaContadoConcluidos.cartao,
    contagemPixEsperadoCentavos: c.presencial.pix + contagemExtra.pix - jaContadoConcluidos.pix,
    pedidosLidos: pedidos.length, avisos };
}
// Compara o que o app mandou com a conta do servidor (diferença de mais de R$ 0,00 em algum total)
function diferencasFechamento(s, srv) {
  const d = [];
  const comparar = (nome, app, servidor) => { const a = Math.round(Number(app) || 0); if (a !== servidor) d.push({ campo: nome, appCentavos: a, servidorCentavos: servidor }); };
  comparar('faturamento', s.faturamentoCentavos, srv.faturamentoCentavos);
  comparar('dinheiroEsperado', s.esperadoCentavos, srv.esperadoCentavos);
  const c = s.canais || {};
  comparar('dinheiro', c.presencial && c.presencial.dinheiro, srv.canais.presencial.dinheiro);
  comparar('cartao', c.presencial && c.presencial.cartao, srv.canais.presencial.cartao);
  comparar('pix', c.presencial && c.presencial.pix, srv.canais.presencial.pix);
  comparar('online', (Number(c.online && c.online.pix) || 0) + (Number(c.online && c.online.cartao) || 0), srv.canais.online.pix + srv.canais.online.cartao);
  return d;
}

// Diferença entre o que o fechamento anterior deixou na gaveta e o que a abertura informou
function passagemDoSnapshot(s) {
  const d = s && s.divergenciaPassagem;
  if (d && typeof d === 'object') {
    const e = Number(d.esperadoCentavos) || 0, i = Number(d.informadoCentavos) || 0;
    return e === i ? null : { esperadoCentavos: e, informadoCentavos: i, ...(d.origem === 'padrao' ? { origem: 'padrao' } : {}), ...(d.motivoTexto ? { motivo: textoLimpo(d.motivoTexto, 80) } : {}) };
  }
  // Fechamentos antigos: só tinham a frase nas ocorrências
  const reais = (t) => Math.round(Number(String(t).replace(/\./g, '').replace(',', '.')) * 100);
  for (const o of Array.isArray(s && s.ocorrencias) ? s.ocorrencias : []) {
    const m = /passagem de turno: anterior deixou R\$\s*([\d.]+,\d{2}), abertura informou R\$\s*([\d.]+,\d{2})/.exec(String(o));
    if (m) { const e = reais(m[1]), i = reais(m[2]); if (Number.isFinite(e) && Number.isFinite(i) && e !== i) return { esperadoCentavos: e, informadoCentavos: i }; }
  }
  return null;
}

// ---------- Abertura do caixa com valor diferente do esperado: motivo provável e caminho de correção ----------
// Esperado = o que ficou na gaveta no último fechamento deste caixa (bastão); sem fechamento, o fundo padrão da loja.
// Só lê o que o sistema registrou: o fechamento anterior, o que estava com motoboy e os turnos abertos depois.
const MOTIVOS_ABERTURA = {
  contagem: 'Erro de contagem (agora ou no fechamento anterior)',
  retirada_ficou: 'A retirada do fechamento anterior ficou na gaveta',
  troco_motoboy: 'Troco do motoboy voltou ou saiu sem acerto',
  retirada_sem_lancamento: 'Dinheiro tirado da gaveta sem lançar',
  colocado_sem_lancamento: 'Dinheiro colocado na gaveta sem lançar',
  outro_caixa: 'Dinheiro foi para outro caixa ou veio dele',
  fundo_diferente: 'O fundo de troco de hoje é outro',
  nao_sei: 'Não sei o motivo'
};
const reaisSrv = (c) => ((Number(c) || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
function quandoSrv(loja, ms) {
  if (!ms) return '';
  return new Intl.DateTimeFormat('pt-BR', { timeZone: (loja && loja.fusoHorario) || 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
}
const msDeData = (v) => v instanceof Date ? v.getTime() : (v ? (Date.parse(v) || null) : null);
// Quais "bastões" valem para esta gaveta (igual ao app: o caixa principal pode ter fechado pelo painel ou pelo CX1)
async function gavetasDoCaixa(fs, base, terminalId) {
  if (!terminalId) return { ids: ['painel', 'CX1'], terminalId: null };
  const t = TERMINAL_OK.test(terminalId) ? await fs.ler(`${base}/terminais/${terminalId}`) : null;
  if (!t) throw new ErroPedido('Caixa não encontrado.', 404);
  return { ids: t.principal ? [terminalId, 'painel'] : [terminalId], terminalId, principal: Boolean(t.principal), semGaveta: t.possuiGavetaDinheiro === false };
}
async function analisarAbertura(fs, base, loja, ids, informado, { ignorarTurnoId = null } = {}) {
  const n = (v) => Number(v) || 0;
  let bastao = null;
  for (const id of ids) {
    const b = await fs.ler(`${base}/turnos/bastao_${id}`).catch(() => null);
    if (b && Number.isFinite(Number(b.fundoMantidoCentavos)) && (!bastao || n(b.emMs) > n(bastao.emMs))) bastao = { ...b, gaveta: id };
  }
  const padrao = Math.max(0, Math.round(n(loja && loja.fundoTrocoPadraoCentavos)));
  const origem = bastao ? 'fechamento' : padrao > 0 ? 'padrao' : null;
  const out = { origem, esperadoCentavos: null, informadoCentavos: informado, diferencaCentavos: 0, causas: [], caminhos: [], semMotivo: false, motivoSugerido: null, anterior: null };
  if (!origem) return out;
  const esperado = bastao ? Math.max(0, Math.round(n(bastao.fundoMantidoCentavos))) : padrao;
  const dif = informado - esperado;
  out.esperadoCentavos = esperado;
  out.diferencaCentavos = dif;
  if (!dif) return out;
  const causa = (codigo, nivel, texto) => out.causas.push({ codigo, nivel, texto });
  const caminho = (codigo, texto) => { if (!out.caminhos.some(c => c.codigo === codigo)) out.caminhos.push({ codigo, texto }); };
  const sobra = dif > 0;
  let sugerido = null;
  if (bastao) {
    let s = null, tu = null;
    try {
      tu = bastao.turnoId ? await fs.ler(`${base}/turnos/${bastao.turnoId}`) : null;
      const chave = (tu && tu.chaveFechamento) || null;
      s = chave ? await fs.ler(`${base}/fechamentos_caixa/${chave}`) : null;
    } catch (_) { /* segue só com o bastão */ }
    const fechouMs = n(s && s.fechadoEmMs) || n(bastao.emMs) || null;
    const ant = {
      numeroTurno: (s && s.numeroTurno) || (tu && tu.numeroTurno) || null, terminalId: (s && s.terminalId) || (tu && tu.terminalId) || null,
      fechou: textoLimpo((s && (s.fechou || s.fechadoPorNome)) || '', 40) || null, fechadoEmMs: fechouMs,
      contadoCentavos: s ? n(s.contadoCentavos) : null, esperadoCentavos: s ? n(s.esperadoCentavos) : null, diferencaCentavos: s ? n(s.diferencaCentavos) : null,
      retiradaCentavos: s ? n(s.retiradaCentavos) : null, fundoMantidoCentavos: esperado, trocoTransitoCentavos: s ? n(s.trocoTransitoCentavos) : 0,
      justificativa: s && s.justificativa ? textoLimpo(s.justificativa, 140) : null
    };
    out.anterior = ant;
    const quem = ant.fechou ? ` por ${ant.fechou.split(/\s+/)[0]}` : '';
    const turnoTxt = ant.numeroTurno ? `turno #${String(ant.numeroTurno).padStart(2, '0')}` : 'turno anterior';
    // 1) A retirada do fechamento ficou na gaveta
    if (sobra && n(ant.retiradaCentavos) > 0 && dif === n(ant.retiradaCentavos)) {
      causa('retirada_ficou', 'provavel', `No fechamento do ${turnoTxt}${quem}, a gaveta tinha ${reaisSrv(ant.contadoCentavos)}: ${reaisSrv(ant.retiradaCentavos)} eram para retirar e ${reaisSrv(esperado)} para ficar. A sobra de agora é exatamente o valor da retirada: parece que esse dinheiro não saiu da gaveta.`);
      caminho('tirar_retirada', `Se o dinheiro da retirada ainda está na gaveta, tire ${reaisSrv(ant.retiradaCentavos)}, guarde onde a loja guarda (cofre ou com o dono) e abra com ${reaisSrv(esperado)}.`);
      sugerido = sugerido || 'retirada_ficou';
    }
    // 2) Troco que estava com motoboy quando o caixa fechou
    const troco = n(ant.trocoTransitoCentavos);
    if (troco > 0 && sobra && dif === troco) {
      causa('troco_motoboy', 'provavel', `Quando o caixa fechou, ${reaisSrv(troco)} de troco estavam com motoboy, sem acerto. A sobra de agora é exatamente esse valor: parece que o troco voltou para a gaveta sem passar pelo acerto.`);
      caminho('acerto_troco', `Abra com ${reaisSrv(esperado)} e faça o acerto do troco com o motoboy (🛵 Motoboys › Acerto). O acerto lança a volta do troco neste caixa e a conta fecha certa.`);
      sugerido = sugerido || 'troco_motoboy';
    } else if (troco > 0) {
      causa('troco_motoboy_aberto', 'registrado', `Quando o caixa fechou, ${reaisSrv(troco)} de troco estavam com motoboy, sem acerto. Se parte desse dinheiro voltou para a gaveta sem acerto, a conta muda.`);
    }
    // 3) O fechamento anterior já não bateu
    if (ant.diferencaCentavos) {
      const pd = n(ant.diferencaCentavos);
      const txtAnt = `O fechamento do ${turnoTxt}${quem} já teve ${pd < 0 ? 'falta' : 'sobra'} de ${reaisSrv(Math.abs(pd))} (esperado ${reaisSrv(ant.esperadoCentavos)}, contado ${reaisSrv(ant.contadoCentavos)})${ant.justificativa ? `. Explicação dada: “${ant.justificativa}”` : ''}.`;
      if (dif === -pd) {
        causa('contagem_anterior', 'provavel', `${txtAnt} A diferença de agora é o contrário daquela: a contagem do fechamento anterior pode ter sido errada.`);
        sugerido = sugerido || 'contagem';
      } else causa('fechamento_divergente', 'registrado', txtAnt);
    }
    // 4) Turnos desta gaveta abertos depois do fechamento (ainda abertos, ou fechados sem contagem)
    try {
      if (fechouMs) {
        const depois = (await fs.consultarEntre(base, 'turnos', 'abertoEm', new Date(fechouMs + 1000), new Date(Date.now() + 60000), 50))
          .filter(t => t.id !== ignorarTurnoId && !String(t.id).startsWith('bastao_'))
          .filter(t => (t.terminalId ? ids.includes(t.terminalId) : ids.includes('painel')));
        for (const t of depois.slice(0, 3)) {
          const nt = t.numeroTurno ? `turno #${String(t.numeroTurno).padStart(2, '0')}` : 'um turno';
          const quando = quandoSrv(loja, msDeData(t.abertoEm));
          if (t.status === 'aberto') {
            causa('outro_turno_aberto', 'registrado', `Este caixa já tem o ${nt} aberto desde ${quando}${t.operadorNome ? ` (${textoLimpo(t.operadorNome, 30).split(/\s+/)[0]})` : ''}. O dinheiro da gaveta pode estar sendo contado nos dois turnos.`);
            caminho('outro_turno', 'Feche o outro turno aberto deste caixa (ou continue nele) antes de abrir um novo.');
          } else if (t.status === 'fechado' && !t.chaveFechamento) {
            causa('turno_sem_contagem', 'registrado', `Depois desse fechamento, o ${nt} deste caixa foi aberto (${quando}) e fechado sem a contagem da gaveta. O dinheiro desse turno não passou pela conferência.`);
          }
        }
      }
    } catch (_) { /* consulta opcional */ }
    // 5) Digitou o fundo padrão da loja em vez do que ficou
    if (padrao > 0 && informado === padrao && padrao !== esperado) {
      causa('fundo_padrao', 'provavel', `Você informou ${reaisSrv(padrao)}, que é o fundo de troco padrão da loja (⚙ Caixa e taxas), e não o que ficou no último fechamento (${reaisSrv(esperado)}).`);
      sugerido = sugerido || 'contagem';
    }
    // 6) Tempo com o caixa fechado (o sistema não vê a gaveta fechada)
    const horas = fechouMs ? (Date.now() - fechouMs) / 3600000 : 0;
    if (horas >= 12) {
      const tempo = horas >= 48 ? `${Math.floor(horas / 24)} dias` : `${Math.round(horas)} horas`;
      causa('tempo_fechado', 'possivel', `O caixa ficou fechado por ${tempo} (desde ${quandoSrv(loja, fechouMs)}). Com o caixa fechado o sistema não registra quem mexeu na gaveta.`);
    }
  } else {
    causa('sem_fechamento', 'registrado', `Este caixa ainda não tem fechamento com contagem. O esperado é o fundo de troco padrão da loja (${reaisSrv(padrao)}, em ⚙ Caixa e taxas).`);
    caminho('fundo_hoje', `Se hoje o fundo de troco é outro, está certo: abra com o valor contado e escolha “${MOTIVOS_ABERTURA.fundo_diferente}”. Para mudar o padrão, ⚙ Caixa e taxas.`);
    sugerido = sugerido || 'fundo_diferente';
  }
  if (informado === 0 && esperado > 0) causa('gaveta_vazia', 'possivel', `A gaveta está vazia. Se o dinheiro foi para o cofre, o banco ou ficou com o dono sem sangria, isso explica a falta.`);
  out.semMotivo = !out.causas.some(c => c.nivel === 'provavel') && origem === 'fechamento';
  // Caminhos de sempre (na ordem em que fazem sentido)
  out.caminhos.unshift({ codigo: 'recontar', texto: 'Conte a gaveta de novo, nota por nota e moeda por moeda. Muitas diferenças são de contagem.' });
  if (bastao) caminho('perguntar', `Pergunte a quem fechou o caixa${out.anterior && out.anterior.fechou ? ` (${out.anterior.fechou.split(/\s+/)[0]})` : ''} se tirou ou colocou dinheiro depois do fechamento.`);
  caminho('registrar', `Se o valor contado está certo, abra com ele e escolha o motivo: a diferença fica registrada e o dono vê em Relatórios › Exceções. Se o dinheiro aparecer depois, lance um suprimento; se for para tirar, uma sangria.`);
  caminho('supervisor', 'Chame o supervisor para conferir com você. Com o PIN dele, fica registrado que ele conferiu.');
  out.motivoSugerido = sugerido || (sobra ? 'contagem' : 'nao_sei');
  return out;
}

async function gravarLogPdv(fs, lojaId, l) {
  const agora = l.criadoEmMs && Math.abs(Date.now() - l.criadoEmMs) < 30 * 86400000 ? new Date(l.criadoEmMs) : new Date();
  const acao = ACOES_LOG.has(l.acao) || /^[A-Z][A-Z_]{2,39}$/.test(String(l.acao || '')) ? l.acao : 'PIN';
  const dias = ACOES_CRITICAS.has(acao) || (acao === 'PIN' && l.detalhes && l.detalhes.autorizado === false) ? 365 : 90;
  const id = `${Date.now()}_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await fs.criarSeNaoExiste(`lojas/${lojaId}/auditoria/${id}`, {
    lojaId, acao,
    terminalId: textoLimpo(l.terminalId, 10) || null,
    turnoId: textoLimpo(l.turnoId, 40) || null,
    operadorId: textoLimpo(l.operadorId, 60) || null,
    operadorNome: textoLimpo(l.operadorNome, 60) || null,
    papel: textoLimpo(l.papel, 20) || null,
    autorizadoPorSupervisor: l.autorizadoPor === 'pin' ? 'PIN do supervisor' : l.autorizadoPor === 'dono' ? 'Dono' : null,
    detalhes: detalhesLimpos(l.detalhes || {}),
    criadoEm: agora,
    registradoEm: new Date(),
    expiraEm: new Date(Date.now() + dias * 86400000)
  });
  return id;
}

// Limpeza diária da auditoria (substitui o TTL do Firebase, que exige plano pago).
// Apaga SÓ o que já passou do expiraEm gravado na criação: 90 dias para rotina, 12 meses para ocorrências críticas.
// Registro sem expiraEm nunca é apagado. Pelo app continua impossível apagar (regras do Firestore).
async function limparAuditoriaVencida(env, agora = new Date()) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) return { erro: 'sem conta' };
  const fs = await firestore(env);
  const lojas = await fs.listar('lojas');
  let apagados = 0;
  for (const loja of lojas) {
    for (let rodada = 0; rodada < 10; rodada++) { // até 5.000 por loja por dia
      const ids = await fs.consultarMenorQue(`lojas/${loja.id}`, 'auditoria', 'expiraEm', agora, 500);
      if (!ids.length) break;
      for (let i = 0; i < ids.length; i += 400) await fs.apagar(ids.slice(i, i + 400).map(id => `lojas/${loja.id}/auditoria/${id}`));
      apagados += ids.length;
      if (ids.length < 500) break;
    }
  }
  return { lojas: lojas.length, apagados };
}

// PIN do supervisor (o mesmo PIN do dono) conferido NO SERVIDOR. O dono logado não precisa digitar.
// 🔐 PIN do supervisor (pedido do dono, 20/12/2026): vale o PIN do dono (segredos/pinDono) OU o PIN rápido de um GERENTE
// (segredos/pinOp_{uid} de quem tem gerente: true na equipe). Nunca o de quem está pedindo: ninguém autoriza a si mesmo.
// Devolve { ok, por: 'dono'|'gerente', supUid, supNome } ou { semPin: true } quando a loja não tem nenhum PIN de supervisor.
async function conferirPinSupervisorFs(fs, lojaId, uid, pin) {
  const p = String(pin || '').trim();
  const sec = await fs.ler(`lojas/${lojaId}/segredos/pinDono`);
  let gerentes = [];
  try { gerentes = (await fs.consultarIgual(`lojas/${lojaId}`, 'equipe', 'gerente', true, 30)).filter(g => g && g.id !== uid && (g.papel || 'balcao') === 'balcao' && g.foraDoLimite !== true); } catch (_) {}
  const comPin = [];
  for (const g of gerentes) { const sg = await fs.ler(`lojas/${lojaId}/segredos/pinOp_${g.id}`).catch(() => null); if (sg && sg.sal && sg.hash) comPin.push({ g, sg }); }
  if (!sec && !comPin.length) return { semPin: true };
  if (!/^\d{4,6}$/.test(p)) return { ok: false };
  if (sec && (await hashPin(sec.sal, p)) === sec.hash) return { ok: true, por: 'dono', supUid: null, supNome: null };
  if (/^\d{4}$/.test(p)) for (const { g, sg } of comPin) {
    if ((await hashPin(sg.sal, p)) === sg.hash) return { ok: true, por: 'gerente', supUid: g.id, supNome: textoLimpo(g.nome, 40) || 'Gerente' };
  }
  return { ok: false };
}
// Confere o PIN do supervisor para uma ação do caixa. `saida` (opcional) recebe quem autorizou (dono ou o gerente, com o nome).
async function exigirSupervisor(fs, lojaId, uid, papel, pin, motivo, extra = {}, saida = null) {
  if (papel === 'dono') return 'dono';
  if (await pinBloqueadoFs(fs, lojaId, uid)) throw new ErroPedido('Muitas tentativas erradas. Aguarde 10 minutos ou chame o dono.', 429);
  // PIN em branco: só avisa (não conta como tentativa errada)
  if (!String(pin || '').trim()) throw new ErroPedido('Digite o PIN do supervisor.', 403);
  const r = await conferirPinSupervisorFs(fs, lojaId, uid, pin);
  if (r.semPin) throw new ErroPedido('O dono ainda não criou o PIN (⚙ Configurações → 🔐 PIN do dono).', 409);
  try { await gravarLogPdv(fs, lojaId, { acao: 'PIN', operadorId: uid, papel, ...extra, detalhes: { motivo: textoLimpo(motivo), autorizado: Boolean(r.ok), ...(r.por === 'gerente' ? { supervisor: 'gerente', supervisorId: r.supUid, supervisorNome: r.supNome } : {}) } }); } catch (_) {}
  if (!r.ok) { await anotarErroPinFs(fs, lojaId, uid); throw new ErroPedido('PIN do supervisor errado.', 403); }
  if (saida) Object.assign(saida, { supervisorPor: r.por, supervisorId: r.supUid || null, supervisorNome: r.supNome || null });
  return 'pin';
}

// ⚖️ Tolerância de diferença no fechamento (o dono escolhe em ⚙ Caixa e taxas): 0 a R$ 50,00, padrão 0 (qualquer diferença pede o supervisor)
const toleranciaCaixa = (loja) => { const n = Math.round(Number(loja && loja.toleranciaCaixaCentavos)); return Number.isInteger(n) && n > 0 ? Math.min(n, 5000) : 0; };
// 🔐 Fechamento do turno: confere o PIN de quem fecha e, se a gaveta não bateu, o do supervisor.
// Devolve o que fica gravado no fechamento e no turno. Erros vêm com `codigo` para a tela saber qual campo mostrar.
// 🔐 Diferença grande no caixa (pedido do dono, 20/12/2026): acima de R$ 50 o PIN do gerente só vale se o dono liberou
// aquele gerente na tela da Equipe (equipe/{uid}.aprovaDiferencaGrande). Sem isso, só o PIN do dono fecha (ou abre) o caixa.
const LIMITE_DIFERENCA_GERENTE_CENTAVOS = 5000;
async function conferirPinsFechamento(fs, lojaId, uid, papel, { pinCaixa, pinSupervisor, naoBateu, quem = {}, turnoId = null, avisoSupervisor = null, abrir = false, diferencaCentavos = 0 }) {
  const verbo = abrir ? 'abrir' : 'fechar';
  if (papel === 'dono') return { pinCaixa: 'dono', naoBateu: Boolean(naoBateu), diferencaAutorizadaPor: naoBateu ? 'dono' : null };
  if (await pinBloqueadoFs(fs, lojaId, uid)) throw new ErroPedido('Muitas tentativas erradas. Aguarde 10 minutos ou chame o dono.', 429, { codigo: 'pinBloqueado' });
  const meu = await fs.ler(`lojas/${lojaId}/segredos/pinOp_${uid}`);
  if (!meu) throw new ErroPedido(`Você ainda não tem o seu PIN do caixa. Crie o seu PIN para ${verbo}.`, 409, { codigo: 'semPinCaixa' });
  const pc = String(pinCaixa || '').trim();
  if (!pc) throw new ErroPedido(`Digite o seu PIN para ${verbo} o caixa.`, 403, { codigo: 'pinCaixa' });
  const ok = /^\d{4}$/.test(pc) && (await hashPin(meu.sal, pc)) === meu.hash;
  if (!ok) {
    await anotarErroPinFs(fs, lojaId, uid);
    try { await gravarLogPdv(fs, lojaId, { acao: 'PIN', operadorId: uid, papel, ...quem, turnoId, detalhes: { motivo: abrir ? 'PIN do caixa na abertura do turno' : 'PIN do caixa no fechamento do turno', autorizado: false } }); } catch (_) {}
    throw new ErroPedido('O seu PIN está errado.', 403, { codigo: 'pinCaixa' });
  }
  if (!naoBateu) return { pinCaixa: 'operador', naoBateu: false, diferencaAutorizadaPor: null };
  if (!String(pinSupervisor || '').trim()) throw new ErroPedido(avisoSupervisor || 'A gaveta não bateu: o PIN do supervisor é obrigatório para fechar.', 403, { codigo: 'precisaSupervisor' });
  try {
    const saida = {};
    const por = await exigirSupervisor(fs, lojaId, uid, papel, String(pinSupervisor).trim(), abrir ? 'abrir um caixa com valor diferente do esperado' : 'fechar um caixa que não bateu', { ...quem, turnoId }, saida);
    const grande = Math.abs(Math.round(Number(diferencaCentavos) || 0)) > LIMITE_DIFERENCA_GERENTE_CENTAVOS;
    if (grande && saida.supervisorPor === 'gerente') {
      const ger = saida.supervisorId ? await fs.ler(`lojas/${lojaId}/equipe/${saida.supervisorId}`).catch(() => null) : null;
      if (!(ger && ger.aprovaDiferencaGrande === true)) {
        try { await gravarLogPdv(fs, lojaId, { acao: 'PIN', operadorId: uid, papel, ...quem, turnoId, detalhes: { motivo: `diferença acima de R$ 50 (${abrir ? 'abertura' : 'fechamento'})`, autorizado: false, supervisor: 'gerente', supervisorId: saida.supervisorId, supervisorNome: saida.supervisorNome, semLiberacao: true, diferenca: Math.round(Number(diferencaCentavos) || 0) } }); } catch (_) {}
        throw new ErroPedido(`A diferença passa de R$ 50,00: o PIN do gerente${saida.supervisorNome ? ` ${saida.supervisorNome}` : ''} não vale aqui. Chame o dono para digitar o PIN dele.`, 403, { codigo: 'precisaDono' });
      }
    }
    return { pinCaixa: 'operador', naoBateu: true, diferencaAutorizadaPor: por, ...(saida.supervisorPor === 'gerente' ? { supervisorGerenteId: saida.supervisorId, supervisorGerenteNome: saida.supervisorNome, ...(grande ? { gerenteLiberadoAcima50: true } : {}) } : {}) };
  } catch (e) {
    if (e instanceof ErroPedido && !e.extra) e.extra = { codigo: e.status === 429 ? 'pinBloqueado' : 'precisaSupervisor' };
    throw e;
  }
}

// Autorização da abertura (PIN do caixa conferido, e o do supervisor quando o valor não bateu): mesma pessoa, valor e prazo
async function lerAutorizacaoAbertura(fs, lojaId, autId, uid, valorCentavos) {
  if (!/^[a-f0-9]{24}$/.test(String(autId || ''))) return null;
  const a = await fs.ler(`lojas/${lojaId}/autorizacoes/${autId}`);
  const expira = a && (a.expiraEm instanceof Date ? a.expiraEm.getTime() : Date.parse(a.expiraEm));
  if (!a || a.tipo !== 'abertura' || a.por !== uid || !(expira > Date.now()) || Math.round(Number(a.valorCentavos)) !== Math.round(Number(valorCentavos))) return null;
  return { ...a, id: autId, supervisor: a.via === 'pin+supervisor' };
}

const TERMINAL_OK = /^CX\d{1,2}$/;
function terminalPublico(t) {
  return { id: t.id, nome: t.nome, possuiGavetaDinheiro: Boolean(t.possuiGavetaDinheiro), principal: Boolean(t.principal), modoImpressao: t.modoImpressao || 'navegador_58mm',
    ultimoRecibo: Number(t.ultimoRecibo) || 0, turnoAtivoId: t.turnoAtivoId || null, operadorAtivoId: t.operadorAtivoId || null, operadorAtivoNome: t.operadorAtivoNome || null, exigirPinRemoverItem: Boolean(t.exigirPinRemoverItem) };
}

// =====================================================================
// 📌 MURAL DE AVISOS (tela principal do painel)
// ver: recados do dono (toda a equipe) + o que aconteceu hoje (só dono e gerente):
//   motoboy encerrou o turno / acerto feito, caixa aberto / fechado (diferença), garçons, contas a vencer (só o dono).
// recado / tirar: só o dono. lojas/{l}/mural/{id} = { texto, porNome, emMs, ateDia, ativo } — só o servidor lê e grava.
// =====================================================================
const MURAL_MAX_RECADOS = 15;
// v316: mural que zera — visto sai do selo, resolvido sai da lista e fica no
// histórico. Antifraude/falta de caixa exige ação nomeada (abrir a tela).
const TIPOS_MURAL_EXIGE_ACAO = new Set(['movimentoAlto', 'pinErradoRepetido', 'quebraOntem', 'caixaFechadoDivergente', 'divergencia', 'estoqueSeguranca']);
function chaveAvisoMuralSrv(e) {
  if (e && e.chave) return String(e.chave);
  const base = `${(e && e.tipo) || 'aviso'}:${(e && e.emMs) || ''}:${String((e && e.texto) || '').slice(0, 80)}`;
  let h = 5381;
  for (let i = 0; i < base.length; i++) h = ((h * 33) ^ base.charCodeAt(i)) >>> 0;
  return `${(e && e.tipo) || 'aviso'}_${h.toString(36)}`;
}
const ID_RECADO = /^r_[0-9a-f]{16}$/;
const DIA_OK = /^\d{4}-\d{2}-\d{2}$/;
function somarDias(dia, n) {
  const [y, m, d] = dia.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const brlDia = (c) => ((Number(c) || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
// ⚠️ Turno aberto desde outro dia da loja (o dia vira às 5h, igual ao resto) ou há mais de 14 horas: devolve o texto do aviso, ou null
function turnoEsquecido(loja, abertoEmMs, agoraMs = Date.now()) {
  if (!abertoEmMs) return null;
  const horas = Math.floor((agoraMs - abertoEmMs) / 3600000);
  const diaAbriu = diaDaLoja(loja, new Date(abertoEmMs - 5 * 3600000)), diaAgora = diaDaLoja(loja, new Date(agoraMs - 5 * 3600000));
  if (diaAbriu < diaAgora) return `aberto desde ${diaAbriu.slice(8, 10)}/${diaAbriu.slice(5, 7)} (${horas}h)`;
  if (horas >= 14) return `aberto há ${horas} horas`;
  return null;
}
async function muralApi(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const ctxEq = await usuarioDaEquipe(request, env, lojaId, ['dono', 'balcao', 'cozinha', 'garcom']);
    const { fs, uid, papel, nome, gerente } = ctxEq;
    const base = `lojas/${lojaId}`;
    const loja = await fs.ler(base);
    const fuso = (loja && loja.fusoHorario) || 'America/Sao_Paulo';
    const hoje = diaDaLoja(loja);
    const ehDono = papel === 'dono';
    const acao = String(corpo.acao || 'ver');

    if (acao === 'recado') {
      if (!ehDono) throw new ErroPedido('Só o dono escreve recados no mural.', 403);
      const texto = textoLimpo(corpo.texto, 200).replace(/\s+/g, ' ');
      if (texto.length < 3) throw new ErroPedido('Escreva o recado (pelo menos 3 letras).');
      let ateDia = corpo.ateDia ? String(corpo.ateDia) : null;
      if (ateDia && (!DIA_OK.test(ateDia) || ateDia < hoje || ateDia > somarDias(hoje, 60))) throw new ErroPedido('Data do recado inválida (até 60 dias).');
      const ativos = (await fs.listar(`${base}/mural`)).filter(r => r.ativo && (!r.ateDia || r.ateDia >= hoje));
      if (ativos.length >= MURAL_MAX_RECADOS) throw new ErroPedido(`O mural já tem ${MURAL_MAX_RECADOS} recados. Tire um antes de escrever outro.`, 409);
      const id = 'r_' + [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
      await fs.criarSeNaoExiste(`${base}/mural/${id}`, { texto, ateDia, ativo: true, porUid: uid, porNome: nome || 'Dono', em: new Date(), emMs: Date.now() });
      return jsonResponse({ ok: true, id });
    }
    if (acao === 'tirar') {
      if (!ehDono) throw new ErroPedido('Só o dono tira recados do mural.', 403);
      const id = String(corpo.id || '');
      if (!ID_RECADO.test(id)) throw new ErroPedido('Recado inválido.');
      const r = await fs.ler(`${base}/mural/${id}`);
      if (!r) throw new ErroPedido('Recado não encontrado.', 404);
      // Não apaga: fica guardado como tirado (quem e quando)
      if (r.ativo) await fs.atualizar(`${base}/mural/${id}`, { ativo: false, tiradoEmMs: Date.now(), tiradoPor: uid });
      return jsonResponse({ ok: true });
    }
    if (acao === 'marcar') {
      if (!ehDono && !gerente) throw new ErroPedido('Só o dono ou o gerente marca avisos do mural.', 403);
      const caminhoVistos = `${base}/muralVistos/${uid}`;
      const atual = (await fs.ler(caminhoVistos).catch(() => null)) || {};
      const vistos = { ...(atual.vistos || {}) }, resolvidos = { ...(atual.resolvidos || {}) };
      const lista = (Array.isArray(corpo.chaves) ? corpo.chaves : [corpo.chave]).map(x => String(x || '')).filter(x => /^[A-Za-z0-9_-]{1,80}$/.test(x)).slice(0, 100);
      if (!lista.length) throw new ErroPedido('Nenhum aviso para marcar.');
      const como = String(corpo.como || 'visto');
      for (const chave of lista) {
        const tipo = chave.split('_')[0];
        if (como === 'resolvido' && TIPOS_MURAL_EXIGE_ACAO.has(tipo) && !corpo.confirmouAcao)
          throw new ErroPedido('Este aviso pede ação: abra a tela do problema e resolva lá. Depois ele sai do mural.', 409);
        if (como === 'resolvido') { resolvidos[chave] = Date.now(); vistos[chave] = Date.now(); }
        else if (como === 'reabrir') { delete resolvidos[chave]; delete vistos[chave]; }
        else vistos[chave] = Date.now();
      }
      const corta = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 300));
      await fs.gravarJuntos([{ caminho: caminhoVistos, dados: { vistos: corta(vistos), resolvidos: corta(resolvidos), atualizadoEm: new Date() } }]);
      return jsonResponse({ ok: true });
    }
    if (acao !== 'ver') throw new ErroPedido('Ação inválida.');

    const recados = (await fs.listar(`${base}/mural`).catch(() => []))
      .filter(r => r.ativo && (!r.ateDia || r.ateDia >= hoje))
      .sort((a, b) => (Number(b.emMs) || 0) - (Number(a.emMs) || 0)).slice(0, MURAL_MAX_RECADOS)
      .map(r => ({ id: r.id, texto: String(r.texto || ''), porNome: r.porNome || 'Dono', emMs: Number(r.emMs) || null, ateDia: r.ateDia || null }));
    if (!ehDono && !gerente) return jsonResponse({ recados, eventos: null, hoje });

    const inicio = instanteNoFuso(fuso, hoje, 0);
    const pegar = (p) => p.catch((e) => { console.error('mural', e && e.message); return []; });
    const ms = (v) => (v ? new Date(v).getTime() || null : null);
    const [motoboys, acertos, abertos, fechados, presencas, mesas, terminais, equipe, contas, turnosHoje, pedidosHoje, fechadosOntem, logsHoje] = await Promise.all([
      pegar(fs.listar(`${base}/turnosMotoboy`)),
      pegar(fs.consultarEntre(base, 'acertos_motoboy', 'confirmadoEm', new Date(inicio), new Date(Date.now() + 60000), 200)),
      pegar(fs.consultarIgual(base, 'turnos', 'status', 'aberto', 30)),
      pegar(fs.consultarEntre(base, 'fechamentos_caixa', 'fechadoEmMs', inicio, Date.now() + 60000, 100)),
      pegar(fs.listar(`${base}/mesasPresenca`)),
      loja && loja.salao && loja.salao.ativo ? pegar(fs.consultarIgual(base, 'mesas', 'status', 'aberta', 200)) : Promise.resolve([]),
      pegar(fs.listar(`${base}/terminais`)),
      pegar(fs.listar(`${base}/equipe`)),
      ehDono && temPro(loja) ? pegar(fs.consultarIgual(base, 'contas_pagar', 'status', 'aberta', 300)) : Promise.resolve([]),
      pegar(fs.consultarEntre(base, 'turnos', 'abertoEm', new Date(inicio - 86400000), new Date(Date.now() + 60000), 100)),
      pegar(fs.consultarEntre(base, 'pedidos', 'criadoEm', new Date(inicio), new Date(Date.now() + 60000), 2000)),
      pegar(fs.consultarEntre(base, 'fechamentos_caixa', 'fechadoEmMs', inicio - 86400000, inicio, 100)),
      pegar(fs.consultarEntre(base, 'auditoria', 'criadoEm', new Date(inicio), new Date(Date.now() + 60000), 1000))
    ]);
    const nomeTerminal = (id) => { const t = terminais.find(x => x.id === id); return (t && t.nome) || (id ? `Caixa ${String(id).replace(/^CX/, '').padStart(2, '0')}` : 'Caixa da loja'); };
    const papelDe = new Map(equipe.map(e => [e.id, e.papel || 'balcao']));
    const nomeDe = new Map(equipe.map(e => [e.id, e.nome || '']));
    const eventos = [];
    const add = (e) => eventos.push(e);

    // 🛵 Motoboys
    for (const t of motoboys) {
      const em = ms(t.encerradoEm);
      if (t.status === 'aguardando_acerto') add({ tipo: 'motoboy', nivel: 'atencao', icone: '🛵', emMs: em, abrir: 'acertos',
        texto: `${textoLimpo(t.nome || 'Motoboy', 40)} encerrou o turno. Falta fazer o acerto${t.caixaEscolhido && t.caixaEscolhido.nome ? ` (vai entregar no ${textoLimpo(t.caixaEscolhido.nome, 40)})` : ''}.` });
    }
    for (const a of acertos) add({ tipo: 'acerto', nivel: 'ok', icone: '✅', emMs: ms(a.confirmadoEm), abrir: 'acertos',
      texto: `Acerto de ${textoLimpo(a.nome || 'motoboy', 40)} feito${a.confirmadoPorNome ? ` por ${textoLimpo(String(a.confirmadoPorNome).split(/\s+/)[0], 30)}` : ''} · ${Number(a.entregas) || 0} entrega${Number(a.entregas) === 1 ? '' : 's'}` });

    // 💰 Caixas
    // ⚠️ Turno aberto desde outro dia (ou há mais de 14 horas): alguém esqueceu de fechar (pedido do dono, 20/12/2026)
    for (const t of abertos) {
      const em = ms(t.abertoEm);
      const velho = turnoEsquecido(loja, em);
      add({ tipo: 'caixaAberto', nivel: velho ? 'atencao' : 'info', icone: velho ? '⚠️' : '🔓', emMs: em, ...(velho ? { abrir: 'caixas' } : {}),
        texto: `${textoLimpo(nomeTerminal(t.terminalId), 40)} aberto${t.operadorNome ? ` por ${textoLimpo(String(t.operadorNome).split(/\s+/)[0], 30)}` : ''}${t.numeroTurno ? ` · turno #${String(t.numeroTurno).padStart(2, '0')}` : ''}${velho ? ` · ${velho}: feche com conferência — sem fechar, a gaveta mistura os dias e o "hoje" não bate` : ''}` });
    }
    for (const f of fechados) {
      if (f.status === 'reaberto') continue;
      const dif = Number(f.diferencaCentavos) || 0;
      const quem = f.fechadoPorNome || f.fechou;
      const partes = [`${textoLimpo(nomeTerminal(f.terminalId), 40)} fechado${quem ? ` por ${textoLimpo(String(quem).split(/\s+/)[0], 30)}` : ''}`];
      if (f.semContagem) partes.push('sem contagem');
      else partes.push(dif === 0 ? 'gaveta bateu' : `${dif < 0 ? 'faltou' : 'sobrou'} ${(Math.abs(dif) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`);
      if (f.divergente) partes.push(`conta do aparelho não bateu com o servidor · vale o servidor: ${brlDia(f.faturamentoCentavos)} de vendas`);
      add({ tipo: dif !== 0 || f.divergente ? 'caixaFechadoDivergente' : 'caixaFechado', nivel: dif !== 0 || f.divergente ? 'atencao' : 'ok', icone: '🔒', emMs: Number(f.fechadoEmMs) || null, abrir: 'fechamento', fechamentoId: f.id, texto: partes.join(' · ') });
    }

    // 🍽 Garçons (quem mexeu nas mesas hoje) e mesas abertas
    for (const p of presencas) {
      const em = Number(p.em) || 0;
      if (em < inicio || papelDe.get(p.id) !== 'garcom') continue;
      const ativo = Date.now() - em < 15 * 60000;
      add({ tipo: 'garcom', nivel: 'info', icone: '🍽', emMs: em,
        texto: `${textoLimpo(p.nome || nomeDe.get(p.id) || 'Garçom', 40)} (garçom) ${ativo ? 'está nas mesas agora' : 'mexeu nas mesas pela última vez'}` });
    }
    if (mesas.length) add({ tipo: 'mesas', nivel: 'info', icone: '🍽', emMs: null, texto: `${mesas.length} mesa${mesas.length > 1 ? 's' : ''} aberta${mesas.length > 1 ? 's' : ''} agora` });

    // 🧾 Contas a pagar (só o dono): vencidas, hoje e amanhã
    const amanha = somarDias(hoje, 1);
    for (const c of contas) {
      const v = String(c.vencimento || '');
      if (!DIA_OK.test(v) || v > amanha) continue;
      const quando = v < hoje ? `venceu ${v.slice(8, 10)}/${v.slice(5, 7)}` : v === hoje ? 'vence hoje' : 'vence amanhã';
      add({ tipo: 'conta', nivel: v <= hoje ? 'atencao' : 'info', icone: '🧾', emMs: null, abrir: 'contas', vencimento: v,
        texto: `${textoLimpo(c.descricao || 'Conta', 60)} · ${((Number(c.valorCentavos) || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} · ${quando}` });
    }

    // 🛡️ Antifraude (v295-B): sangria/despesa do dia (alta ou sem PIN em destaque), cancelamento, desconto,
    // PIN errado repetido e quebra de ontem. Agrupado para não virar spam; detalhe fica nas Exceções.
    {
      const movsHoje = [];
      for (const t of turnosHoje) {
        if (String(t.id).startsWith('bastao_')) continue;
        for (const m of Array.isArray(t.movimentos) ? t.movimentos : []) {
          if (!m || !['sangria', 'despesa', 'suprimento'].includes(m.tipo)) continue;
          const em = ms(m.em);
          if (!em || em < inicio) continue;
          movsHoje.push({ ...m, emMs: em, terminalId: t.terminalId || null,
            quemNome: textoLimpo(m.porNome || nomeDe.get(m.por) || '', 40) || null });
        }
      }
      movsHoje.sort((a, b) => b.emMs - a.emMs);
      const saidas = movsHoje.filter(m => m.tipo !== 'suprimento');
      if (saidas.length) {
        const somaTipo = (tipo) => saidas.filter(m => m.tipo === tipo).reduce((a, m) => a + (Number(m.valorCentavos) || 0), 0);
        const qtdTipo = (tipo) => saidas.filter(m => m.tipo === tipo).length;
        const nomes = [...new Set(saidas.map(m => m.quemNome).filter(Boolean))].slice(0, 3).join(', ');
        const partes = [qtdTipo('sangria') ? `${qtdTipo('sangria')} sangria(s) ${brlDia(somaTipo('sangria'))}` : '',
          qtdTipo('despesa') ? `${qtdTipo('despesa')} despesa(s) ${brlDia(somaTipo('despesa'))}` : ''].filter(Boolean);
        add({ tipo: 'sangriasDia', nivel: 'info', icone: '💸', emMs: saidas[0].emMs, abrir: 'excecoes',
          texto: `Hoje no caixa: ${partes.join(' · ')}${nomes ? ` · lançou: ${nomes}` : ''}` });
      }
      let destaques = 0;
      for (const m of movsHoje) {
        const valor = Number(m.valorCentavos) || 0;
        const semAut = !movimentoAutorizado(m) && !m.reforcoVenda;
        if (!(valor >= LIMITE_MOVIMENTO_ALTO_CENTAVOS || (semAut && m.tipo !== 'suprimento'))) continue;
        if (++destaques > 6) break;
        add({ tipo: 'movimentoAlto', nivel: 'atencao', icone: '⚠️', emMs: m.emMs, abrir: 'excecoes',
          texto: `${m.tipo === 'sangria' ? 'Sangria' : m.tipo === 'despesa' ? 'Despesa' : 'Suprimento'} de ${brlDia(valor)}${m.quemNome ? ` por ${m.quemNome.split(/\s+/)[0]}` : ''}${textoLimpo(m.descricao, 60) ? ` · ${textoLimpo(m.descricao, 60)}` : ''}${semAut ? ' · sem PIN registrado' : ''}` });
      }
      const cancelados = pedidosHoje.filter(p => p.status === 'cancelado');
      if (cancelados.length) add({ tipo: 'cancelamentosDia', nivel: 'atencao', icone: '❌', emMs: Math.max(...cancelados.map(p => ms(p.canceladoEm) || ms(p.criadoEm) || 0)) || null, abrir: 'excecoes',
        texto: `${cancelados.length} cancelamento(s) hoje · ${brlDia(cancelados.reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0))}` });
      const comDesconto = pedidosHoje.filter(p => Number(p.descontoCentavos) > 0 && p.status !== 'cancelado');
      if (comDesconto.length) {
        const semPin = comDesconto.filter(p => !p.autorizacaoDescontoId).length;
        add({ tipo: 'descontosDia', nivel: semPin ? 'atencao' : 'info', icone: '🏷', emMs: Math.max(...comDesconto.map(p => ms(p.criadoEm) || 0)) || null, abrir: 'excecoes',
          texto: `${comDesconto.length} desconto(s) hoje · −${brlDia(comDesconto.reduce((a, p) => a + (Number(p.descontoCentavos) || 0), 0))}${semPin ? ` · ${semPin} sem PIN registrado` : ''}` });
      }
      const pinErradoPor = new Map();
      for (const l of logsHoje) {
        if ((l.acao === 'PIN' || l.tipo === 'pin') && l.detalhes && l.detalhes.autorizado === false) {
          const chave = l.operadorId || l.operadorNome || '?';
          const atual = pinErradoPor.get(chave) || { qtd: 0, nome: textoLimpo(l.operadorNome || nomeDe.get(l.operadorId) || '', 40), emMs: 0 };
          atual.qtd++; atual.emMs = Math.max(atual.emMs, ms(l.criadoEm) || 0);
          pinErradoPor.set(chave, atual);
        }
      }
      for (const x of pinErradoPor.values()) if (x.qtd >= 3) add({ tipo: 'pinErradoRepetido', nivel: 'atencao', icone: '🔐', emMs: x.emMs || null, abrir: 'excecoes',
        texto: `PIN do supervisor errado ${x.qtd}x hoje${x.nome ? ` · ${x.nome.split(/\s+/)[0]}` : ''}` });
      for (const f of fechadosOntem) {
        if (f.status === 'reaberto') continue;
        const dif = Number(f.diferencaCentavos) || 0;
        if (!dif) continue;
        const atualAberto = abertos.find(t => t.terminalId && f.terminalId && t.terminalId === f.terminalId);
        add({ tipo: 'quebraOntem', nivel: 'atencao', icone: '🧾', emMs: Number(f.fechadoEmMs) || null, abrir: 'excecoes',
          texto: `Ontem o turno anterior do ${textoLimpo(nomeTerminal(f.terminalId), 40)} fechou com ${dif < 0 ? 'falta' : 'sobra'} de ${brlDia(Math.abs(dif))}${atualAberto ? ` · o caixa atual segue aberto${ms(atualAberto.abertoEm) ? ` desde ${new Date(ms(atualAberto.abertoEm)).toLocaleString('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}` : ''}` });
      }
    }

    // 🛟 Estoque de segurança: aviso nasce no cruzamento e fica até repor
    // acima do limite. Verificar aqui também pega item que já estava abaixo
    // quando o recurso entrou; o estado guardado evita repetir a cada venda.
    const seguranca = await verificarEstoqueSeguranca(fs, lojaId, loja);
    for (const a of seguranca.alertas) add({ tipo: 'estoqueSeguranca', nivel: 'atencao', icone: '🛟',
      emMs: Number(a.emMs) || null, abrir: 'estoque', chave: `estoqueSeguranca_${a.chave}_${Number(a.emMs) || 0}`,
      texto: textoAlertaSegurancaSrv(a) });

    const peso = { atencao: 0, info: 1, ok: 2 };
    eventos.sort((a, b) => (peso[a.nivel] - peso[b.nivel]) || ((b.emMs || 0) - (a.emMs || 0)));
    const marcas = (await fs.ler(`${base}/muralVistos/${uid}`).catch(() => null)) || {};
    const vistos = marcas.vistos || {}, resolvidos = marcas.resolvidos || {};
    const anotados = eventos.map(e => {
      const chave = chaveAvisoMuralSrv(e);
      return { ...e, chave, visto: Boolean(vistos[chave]), resolvido: Boolean(resolvidos[chave]),
        exigeAcao: TIPOS_MURAL_EXIGE_ACAO.has(e.tipo) };
    });
    return jsonResponse({ recados, eventos: anotados.filter(e => !e.resolvido).slice(0, 40),
      historico: anotados.filter(e => e.resolvido).slice(0, 40),
      badge: anotados.filter(e => !e.resolvido && !e.visto && e.nivel === 'atencao').length,
      hoje, agoraMs: Date.now() });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('muralApi', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível carregar o mural.' }, 500);
  }
}

// ---------- 📈 Fluxo de caixa do dia, lançamento por lançamento (pedido do dono, 20/12/2026) ----------
// Só lê (nada é editado nem apagado aqui). Fontes, sem contar nada duas vezes:
//  - vendas: fechamentos selados do dia (dia do caixa = dia em que abriu), por meio (Pix, cartão, dinheiro, apps, outros);
//  - sobra/falta do fechamento (contado − esperado), separadas, com a justificativa e quem autorizou;
//  - lançamentos da gaveta (turnos do dia, abertos ou fechados): despesa, sangria, suprimento, troco e acerto do motoboy,
//    transferência entre caixas, pagamento da equipe em dinheiro;
//  - pagamentos fora da gaveta (Pix/banco: equipePagamentos sem turno) e contas pagas que não saíram da gaveta.
// Quem vê o quê (escolha do dono, 20/12/2026): o gerente vê só o caixa e os motoboys; pagamento da equipe
// (garçom, balcão, cozinha) e contas pagas só o dono. O gerente recebe só quantos lançamentos ficaram de fora.
function montarFluxoDia({ dia, loja, turnos = [], fechamentos = [], pagamentos = [], contas = [], pedidos = [], dono = false }) {
  const n = (v) => Math.round(Number(v) || 0);
  const diaDe = (ms) => diaTrabalho(loja, ms); // v322: mesmo dia da loja em todas as telas (vira às 5h)
  const nomeCx = (t) => (t && t.terminalId ? `Caixa ${String(t.terminalId).replace(/^CX0*/, '')}` : 'Caixa da loja');
  const linhas = [];
  let soDono = 0;
  const add = (l) => { if (n(l.valorCentavos) > 0) linhas.push({ ...l, dia, valorCentavos: n(l.valorCentavos) }); };
  const meioMov = (m) => (m.pagoComo === 'pix' || m.origem === 'conta_pix' ? 'pix' : 'dinheiro');
  // Vendas no dia em que o caixa ABRIU; sobra/falta SÓ no dia em que ele FECHOU (v295: antes a sobra de um
  // turno aberto num dia e fechado em outro aparecia nos dois dias). Reaberto sem versão nova continua contando.
  const validos = fechamentosValidos(fechamentos);
  const fechs = validos.filter(f => diaDe(n(f.abertoEmMs) || n(f.fechadoEmMs)) === dia);
  const fechsSobra = validos.filter(f => n(f.diferencaCentavos) && diaDe(n(f.fechadoEmMs)) === dia && !fechs.includes(f));
  for (const f of [...fechs, ...fechsSobra]) {
    const cx = `${nomeCx(f)}${f.numeroTurno ? ` (turno ${f.numeroTurno})` : ''}`;
    const base = { emMs: n(f.fechadoEmMs), caixa: cx, quem: textoLimpo(f.fechadoPorNome || f.fechou || '', 40) || null, origemTipo: 'fechamento', origemId: f.id || null };
    const cn = f.canais || {}, on = cn.online || {}, pr = cn.presencial || {};
    const soSobra = !fechs.includes(f); // fechou hoje mas abriu outro dia: só a sobra/falta é de hoje
    if (!soSobra) add({ ...base, tipo: 'entrada', categoria: 'Vendas', oque: `Vendas no Pix · ${cx}`, meio: 'pix', valorCentavos: n(on.pix) + n(pr.pix) });
    if (!soSobra) add({ ...base, tipo: 'entrada', categoria: 'Vendas', oque: `Vendas no cartão · ${cx}`, meio: 'cartao', valorCentavos: n(on.cartao) + n(pr.cartao) });
    if (!soSobra) add({ ...base, tipo: 'entrada', categoria: 'Vendas', oque: `Vendas em dinheiro · ${cx}`, meio: 'dinheiro', valorCentavos: n(pr.dinheiro) });
    if (!soSobra && cn.apps && typeof cn.apps === 'object') for (const [app, v] of Object.entries(cn.apps)) add({ ...base, tipo: 'entrada', categoria: 'Vendas', oque: `Vendas pelo ${textoLimpo(app, 30) || 'app'} · ${cx}`, meio: 'app', valorCentavos: v });
    if (!soSobra) add({ ...base, tipo: 'entrada', categoria: 'Vendas', oque: `Outras formas · ${cx}`, meio: 'outro', valorCentavos: n(pr.outros) });
    const dif = diaDe(n(f.fechadoEmMs)) === dia ? n(f.diferencaCentavos) : 0;
    if (dif) add({ ...base, tipo: 'ajuste', sinal: dif > 0 ? 1 : -1, categoria: dif > 0 ? 'Sobra no caixa' : 'Falta no caixa', meio: 'dinheiro', valorCentavos: Math.abs(dif),
      oque: `${dif > 0 ? 'Sobrou' : 'Faltou'} na gaveta ao fechar · ${cx}`, motivo: f.justificativa ? textoLimpo(f.justificativa, 140) : null,
      autorizou: f.supervisorGerenteNome ? `PIN do gerente ${textoLimpo(f.supervisorGerenteNome, 40)}` : f.diferencaAutorizadaPor ? textoLimpo(String(f.diferencaAutorizadaPor), 40) : null,
      dentroTolerancia: Boolean(f.dentroTolerancia), contagemTrocada: Boolean(f.contagemMudou) });
  }
  // Lançamentos da gaveta
  const TIPOS = {
    despesa: (m) => ({ tipo: 'saida', categoria: 'Despesa do caixa', meio: meioMov(m) }),
    sangria: () => ({ tipo: 'interno', categoria: 'Sangria (gaveta → cofre)', meio: 'dinheiro' }),
    suprimento: () => ({ tipo: 'interno', categoria: 'Suprimento (reforço de troco)', meio: 'dinheiro' }),
    troco_motoboy: () => ({ tipo: 'interno', categoria: 'Troco ao motoboy', meio: 'dinheiro' }),
    troco_motoboy_volta: () => ({ tipo: 'interno', categoria: 'Troco devolvido pelo motoboy', meio: 'dinheiro' }),
    entrada_motoboy: () => ({ tipo: 'interno', categoria: 'Dinheiro das entregas (motoboy)', meio: 'dinheiro' }),
    saida_motoboy: () => ({ tipo: 'saida', categoria: 'Pagamento do motoboy', meio: 'dinheiro' }),
    transferencia_entrada: () => ({ tipo: 'interno', categoria: 'Veio de outro caixa', meio: 'dinheiro' }),
    transferencia_saida: () => ({ tipo: 'interno', categoria: 'Foi para outro caixa', meio: 'dinheiro' }),
    pagamento_equipe: (m) => ({ tipo: 'saida', categoria: m.tipoPessoa === 'motoboy' ? 'Pagamento do motoboy' : 'Pagamento da equipe', meio: 'dinheiro', soDono: m.tipoPessoa !== 'motoboy' }),
    // v322: lançamento manual a partir do Fluxo, com categoria escolhida
    entrada_manual: (m) => ({ tipo: 'entrada', categoria: textoLimpo(m.categoria, 40) || 'Entrada manual', meio: ['pix','cartao','dinheiro','banco','outro'].includes(m.meio) ? m.meio : 'dinheiro' }),
    saida_manual: (m) => ({ tipo: 'saida', categoria: textoLimpo(m.categoria, 40) || 'Saída manual', meio: ['pix','cartao','dinheiro','banco','outro'].includes(m.meio) ? m.meio : 'dinheiro' })
  };
  for (const t of turnos) {
    const cx = `${nomeCx(t)}${t.numeroTurno ? ` (turno ${t.numeroTurno})` : ''}`;
    for (const m of Array.isArray(t.movimentos) ? t.movimentos : []) {
      const f = TIPOS[m && m.tipo];
      if (!f) continue;
      const c = f(m);
      if (c.soDono && !dono) { soDono++; continue; }
      if (diaDe(msDe(m.em) || msDe(t.abertoEm)) !== dia) continue; // lançamento conta no dia em que foi feito (v293)
      add({ ...c, soDono: undefined, emMs: msDe(m.em) || msDe(t.abertoEm), caixa: cx, oque: textoLimpo(m.descricao, 80) || c.categoria, valorCentavos: m.valorCentavos,
        quem: textoLimpo(m.motoboyNome || '', 40) || null, origemTipo: m.acertoId ? 'acerto' : 'turno', origemId: m.acertoId || t.id || null,
        ...(m.tipo === 'troco_motoboy' && m.status === 'em_transito' ? { situacao: 'na rua' } : {}) });
    }
  }
  // Pagamentos fora da gaveta (os com turno já entraram acima, como lançamento da gaveta)
  for (const p of pagamentos) {
    if (p.turnoId || diaDe(msDe(p.em)) !== dia) continue;
    if (!(Number(p.valorCentavos) > 0)) continue; // 💸 vale abatido: não saiu dinheiro
    const moto = p.tipo === 'motoboy';
    if (!moto && !dono) { soDono++; continue; }
    add({ tipo: 'saida', categoria: moto ? 'Pagamento do motoboy' : 'Pagamento da equipe', meio: p.pagoComo === 'pix' ? 'pix' : p.pagoComo === 'banco' ? 'banco' : p.pagoComo === 'dinheiro' ? 'dinheiro' : 'outro',
      oque: `${moto ? 'Motoboy' : 'Equipe'}: ${textoLimpo(p.nome, 40) || 'sem nome'}${p.vale ? ' (vale)' : ''}`, valorCentavos: p.valorCentavos, emMs: msDe(p.em),
      quem: textoLimpo(p.porNome || '', 40) || null, origemTipo: p.acertoId ? 'acerto' : 'pagamento', origemId: p.acertoId || p.id || null });
  }
  // Contas pagas que não saíram da gaveta (as da gaveta já são despesa do caixa, ligadas pelo pagamentoId).
  // Baixa parcial (v295): cada pagamento de contas_pagar.pagamentos[] conta no dia dele, mesmo com a conta
  // ainda aberta; conta antiga sem pagamentos[] usa o campo pagaEm. Gaveta nunca entra aqui (já é movimento).
  for (const c of contas) {
    const baixas = (Array.isArray(c.pagamentos) && c.pagamentos.length) ? c.pagamentos
      : (c.status === 'paga' && c.pagaEm ? [{ pagaEm: c.pagaEm, pagoDe: c.pagoDe, formaPagamento: c.formaPagamento, valorCentavos: c.pagaValorCentavos || c.valorCentavos }] : []);
    for (const b of baixas) {
      if (!b || b.pagaEm !== dia || b.pagoDe === 'gaveta') continue;
      if (!dono) { soDono++; continue; }
      const forma = String(b.formaPagamento || '').toLowerCase();
      add({ tipo: 'saida', categoria: textoLimpo(c.categoria, 40) || 'Conta paga', oque: `Conta: ${textoLimpo(c.descricao, 80) || 'sem descrição'}${c.fornecedor ? ` · ${textoLimpo(c.fornecedor, 40)}` : ''}`,
        meio: /pix/.test(forma) ? 'pix' : /cart/.test(forma) ? 'cartao' : b.pagoDe === 'cofre' ? 'dinheiro' : 'banco', valorCentavos: b.valorCentavos,
        emMs: msDe(b.em || c.pagaRegistradaEm || c.atualizadoEm) || null, origemTipo: 'conta', origemId: c.id || null });
    }
  }
  // Venda concluída sem turno (caixa fechado na hora): entra no dia em que concluiu, como entrada própria.
  // Se depois for adotada por um turno e selada, sai daqui e entra no fechamento (sem contar duas vezes).
  const semTurnoDia = (pedidos || []).filter(x => x && x.status === 'concluido' && !x.turnoId && msConclusao(x) && diaDe(msConclusao(x)) === dia);
  const semTurno = resumoVendasSemTurno(semTurnoDia);
  if (semTurno.pedidos) {
    const cn = semTurno.canais, baseST = { emMs: Math.max(...semTurnoDia.map(x => msConclusao(x) || 0)), caixa: 'Sem caixa (venda com o caixa fechado)', origemTipo: 'semTurno', origemId: null };
    const rot = `Venda sem caixa · ${semTurno.pedidos} pedido(s) concluído(s) com o caixa fechado`;
    add({ ...baseST, tipo: 'entrada', categoria: 'Vendas sem caixa', oque: `${rot} · Pix`, meio: 'pix', valorCentavos: n(cn.online.pix) + n(cn.presencial.pix) });
    add({ ...baseST, tipo: 'entrada', categoria: 'Vendas sem caixa', oque: `${rot} · cartão`, meio: 'cartao', valorCentavos: n(cn.online.cartao) + n(cn.presencial.cartao) });
    add({ ...baseST, tipo: 'entrada', categoria: 'Vendas sem caixa', oque: `${rot} · dinheiro`, meio: 'dinheiro', valorCentavos: n(cn.presencial.dinheiro) });
    for (const [app, v] of Object.entries(cn.apps || {})) add({ ...baseST, tipo: 'entrada', categoria: 'Vendas sem caixa', oque: `${rot} · ${textoLimpo(app, 30)}`, meio: 'app', valorCentavos: v });
    add({ ...baseST, tipo: 'entrada', categoria: 'Vendas sem caixa', oque: `${rot} · outras formas`, meio: 'outro', valorCentavos: n(cn.presencial.outros) });
  }
  linhas.sort((a, b) => (a.emMs || 0) - (b.emMs || 0));
  // Possível lançamento em dobro: mesmo valor no mesmo dia em saídas de fontes diferentes (só aviso, nada é bloqueado)
  const saidas = linhas.filter(l => l.tipo === 'saida' || (l.tipo === 'ajuste' && l.sinal < 0));
  for (const l of saidas) {
    const par = saidas.find(o => o !== l && o.valorCentavos === l.valorCentavos && (o.origemTipo !== l.origemTipo || o.categoria !== l.categoria) && !(l.origemId && o.origemId === l.origemId));
    if (par) l.possivelDobro = `Mesmo valor em "${par.categoria}"${par.caixa ? ` (${par.caixa})` : ''}. Confira se não é a mesma saída lançada duas vezes.`;
  }
  const soma = (f) => linhas.filter(f).reduce((a, l) => a + l.valorCentavos, 0);
  const totais = {
    entradas: soma(l => l.tipo === 'entrada'), saidas: soma(l => l.tipo === 'saida'),
    sobras: soma(l => l.tipo === 'ajuste' && l.sinal > 0), faltas: soma(l => l.tipo === 'ajuste' && l.sinal < 0),
    porMeio: ['pix', 'cartao', 'dinheiro', 'app', 'banco', 'outro'].reduce((o, m) => { o[m] = { entradas: soma(l => l.meio === m && l.tipo === 'entrada'), saidas: soma(l => l.meio === m && l.tipo === 'saida') }; return o; }, {})
  };
  totais.saldo = totais.entradas - totais.saidas + totais.sobras - totais.faltas;
  const abertosLista = turnos.filter(t => t.status === 'aberto');
  const abertos = abertosLista.length;
  // Dia x turno separados (v296): o DIA é o mesmo do painel (vira às 5h, concluído pela entrega) e bate com
  // o painel; o TURNO é o caixa aberto inteiro, mesmo aberto há dias, rotulado como turno com a data.
  // Antes o bloco "Dia em andamento" somava o turno inteiro chamando de hoje.
  const fuso = (loja && loja.fusoHorario) || 'America/Sao_Paulo';
  const iniDiaLoja = instanteNoFuso(fuso, dia, 300), fimDiaLoja = iniDiaLoja + 24 * 3600000;
  const concluidosDia = pedidos.filter(x => x.status === 'concluido' && msConclusao(x) >= iniDiaLoja && msConclusao(x) < fimDiaLoja);
  const diaLoja = { pedidos: concluidosDia.length, vendidoCentavos: concluidosDia.reduce((a, x) => a + (Number(x.totalCentavos) || 0), 0) };
  const idsAbertos = new Set(abertosLista.map(t => t.id));
  const concluidosTurno = pedidos.filter(x => x.status === 'concluido' && x.turnoId && idsAbertos.has(x.turnoId));
  const emRotaLista = pedidos.filter(x => STATUS_EM_ANDAMENTO.includes(x.status));
  const turnoAberto = abertosLista.length ? {
    caixas: abertosLista.map(t => ({ terminalId: t.terminalId || null, numeroTurno: t.numeroTurno || null, abertoEmMs: msDe(t.abertoEm) || null })),
    pedidos: concluidosTurno.length, vendidoCentavos: concluidosTurno.reduce((a, x) => a + (Number(x.totalCentavos) || 0), 0),
    emRota: emRotaLista.length, emRotaCentavos: emRotaLista.reduce((a, x) => a + (Number(x.totalCentavos) || 0), 0)
  } : null;
  // Compatibilidade: emAndamento continua sendo o turno (telas antigas), sem chamar de dia.
  const emAndamento = { pedidos: concluidosTurno.length, vendidoCentavos: turnoAberto ? turnoAberto.vendidoCentavos : 0,
    emRota: emRotaLista.length, emRotaCentavos: emRotaLista.reduce((a, x) => a + (Number(x.totalCentavos) || 0), 0) };
  return { dia, linhas, totais, caixasFechados: fechs.length, caixasAbertos: abertos, emAndamento, diaLoja, turnoAberto,
    semTurno: { pedidos: semTurno.pedidos, faturamentoCentavos: semTurno.faturamentoCentavos },
    criterioDia: 'Dia da loja, vira às 5h — o mesmo critério do painel, do mês e do mural. Vendas contam no dia da loja em que o caixa abriu; sobra/falta, no dia da loja em que fechou; lançamento, no dia da loja em que foi feito; venda sem caixa, no dia da loja em que concluiu. Conta paga conta na data do pagamento escolhida. Sangria e suprimento só mudam o dinheiro de lugar: não são despesa nem entrada, em nenhum período.',
    soDonoOcultos: dono ? 0 : soDono, possiveisDobros: linhas.filter(l => l.possivelDobro).length };
}

// ⏸ Caixa parado (pedido do dono, 20/12/2026): abrir e fechar o caixa é só do operador, mas um caixa sem venda nem
// lançamento há mais de 1 hora pode ser fechado pelo dono ou pelo gerente (botão "Fechar caixa X" no painel).
// Atividade = a mais recente entre: abertura do turno, lançamentos da gaveta e pedidos do turno (a contagem de quem fecha não conta)
// (criado, aceito, concluído ou mudado). Um turno reaberto para recontar não entra nessa regra.
const CAIXA_PARADO_MS = 60 * 60000;
async function atividadeDoTurno(fs, base, tu, turnoId) {
  let ult = msDe(tu.abertoEm) || msDe(tu.reabertoEm);
  for (const m of Array.isArray(tu.movimentos) ? tu.movimentos : []) ult = Math.max(ult, msDe(m && m.em));
  const peds = await fs.consultarIgual(base, 'pedidos', 'turnoId', turnoId, 2000).catch(() => []);
  for (const p of peds) for (const k of ['criadoEm', 'aceitoEm', 'concluidoEm', 'atualizadoEm', 'pagoEm', 'canceladoEm']) ult = Math.max(ult, msDe(p[k]));
  return { ultimaMs: ult || null, paradoMs: ult ? Math.max(0, Date.now() - ult) : null };
}
const operadorDoTurno = (tu) => tu.operadorId || tu.abertoPor || null;
// Ações do /api/pdv que não são do fluxo do caixa (o operador do caixa recebe 403 nelas)
// v308: preço válido de produto (mesma regra da tela): preço próprio, preço em
// todos os tamanhos, ou preço nas opções de um grupo obrigatório (pizza por sabor).
function precoValidoProdutoServidor(prod) {
  if (!prod || typeof prod !== 'object') return false;
  if (Number.isInteger(Number(prod.precoCentavos)) && Number(prod.precoCentavos) > 0) return true;
  const grupos = Array.isArray(prod.grupos) ? prod.grupos : [];
  const tam = grupos.find(g => g && g.tipo === 'tamanho');
  if (tam && (tam.opcoes || []).length && tam.opcoes.every(o => Number(o && o.precoCentavos) > 0)) return true;
  return grupos.some(g => g && Number(g.minimo) > 0 && (g.opcoes || []).some(o => Number(o && o.precoCentavos) > 0));
}
// Devolve a explicação do primeiro problema, ou null se o catálogo pode gravar.
// Só cobra nome/preço de item À VENDA (não pausado e não excluído).
// v309: estoque só muda quando a tela diz que o campo foi mexido
// (idsEstoqueEditado). Pausar, trocar preço ou salvar outra coisa nunca
// apaga o controle nem a quantidade gravados — a pausa antiga zerava o
// estoque e o salvamento seguinte gravava a perda por cima.
function preservarEstoqueCardapio(produtos, atuais, idsEstoqueEditado) {
  const editados = new Set(Array.isArray(idsEstoqueEditado) ? idsEstoqueEditado.map(String) : []);
  const servidor = new Map((atuais || []).filter(x => x && x.id).map(x => [x.id, x]));
  return (produtos || []).map(x => {
    const sv = x && servidor.get(x.id);
    if (!sv) return x;
    // v320: ficha técnica só muda pela tela Estoque; salvar o catálogo
    // nunca apaga nem inventa receita/disponibilidade.
    const comReceita = (obj) => {
      const out = { ...obj };
      if (Array.isArray(sv.receita) && sv.receita.length) { out.receita = sv.receita; out.receitaDisponivel = sv.receitaDisponivel ?? null; }
      else { delete out.receita; delete out.receitaDisponivel; }
      // 🛟 Limite de segurança só muda pela tela Estoque; salvar o catálogo não apaga.
      if (sv.estoqueSeguranca !== undefined && sv.estoqueSeguranca !== null) out.estoqueSeguranca = sv.estoqueSeguranca;
      return out;
    };
    if (editados.has(String(x.id))) return comReceita(x);
    if (x.controlarGrade && sv.estoqueGrade) return comReceita({ ...x, estoqueGrade: Object.fromEntries(Object.keys(x.estoqueGrade || {}).map(k => [k, k in sv.estoqueGrade ? Number(sv.estoqueGrade[k]) || 0 : x.estoqueGrade[k]])) });
    if (sv.controlarGrade && sv.estoqueGrade && !x.controlarEstoque && !x.controlarGrade) return comReceita({ ...x, controlarGrade: true, estoqueGrade: { ...sv.estoqueGrade } });
    if (sv.controlarEstoque && !x.controlarEstoque && !x.controlarGrade) return comReceita({ ...x, controlarEstoque: true, estoque: Number(sv.estoque) || 0, ...(Number(sv.estoqueDiario) > 0 ? { estoqueDiario: Number(sv.estoqueDiario) } : {}), ...(sv.estoqueRepostoEm ? { estoqueRepostoEm: sv.estoqueRepostoEm } : {}) });
    if (x.controlarEstoque) return comReceita({ ...x, estoque: Number(sv.estoque) || 0, ...(sv.estoqueRepostoEm ? { estoqueRepostoEm: sv.estoqueRepostoEm } : {}) });
    return comReceita(x);
  });
}
// v311: código de barras no servidor (mesma regra da tela, js/codigo-barras.js):
// EAN-13/EAN-8/UPC-A com dígito verificador certo; fora do padrão só com
// codigoBarrasInterno confirmado; duplicado nunca grava.
const normalizarCodigoBarrasServidor = (c) => String(c ?? '').trim().replace(/[\s-]/g, '').toUpperCase().slice(0, 20);
function digitoVerificadorOkServidor(digitos) {
  let soma = 0;
  for (let i = digitos.length - 2, peso = 3; i >= 0; i--, peso = peso === 3 ? 1 : 3) soma += Number(digitos[i]) * peso;
  return (10 - (soma % 10)) % 10 === Number(digitos[digitos.length - 1]);
}
function upcEOkServidor(d) {
  const [ns, a, b, c, e, f, g, dv] = d.split('');
  let fabricante, produto;
  if ('012'.includes(g)) { fabricante = `${a}${b}${g}00`; produto = `00${c}${e}${f}`; }
  else if (g === '3') { fabricante = `${a}${b}${c}00`; produto = `000${e}${f}`; }
  else if (g === '4') { fabricante = `${a}${b}${c}${e}0`; produto = `0000${f}`; }
  else { fabricante = `${a}${b}${c}${e}${f}`; produto = `0000${g}`; }
  return digitoVerificadorOkServidor(`${ns}${fabricante}${produto}${dv}`);
}
function validarCodigoBarrasServidor(codigo) {
  const limpo = normalizarCodigoBarrasServidor(codigo);
  if (!limpo) return { estado: 'vazio', tipo: null, codigo: '' };
  if (/^\d+$/.test(limpo)) {
    if (limpo.length === 13) return { estado: digitoVerificadorOkServidor(limpo) ? 'valido' : 'invalido', tipo: 'EAN-13', codigo: limpo };
    if (limpo.length === 12) return { estado: digitoVerificadorOkServidor(limpo) ? 'valido' : 'invalido', tipo: 'UPC-A', codigo: limpo };
    if (limpo.length === 8) return { estado: (digitoVerificadorOkServidor(limpo) || upcEOkServidor(limpo)) ? 'valido' : 'invalido', tipo: 'EAN-8', codigo: limpo };
    return { estado: 'interno', tipo: 'interno', codigo: limpo };
  }
  return { estado: 'interno', tipo: 'interno', codigo: limpo };
}
function erroCodigoBarrasProdutos(produtos) {
  const vistos = new Map();
  for (const p of produtos || []) {
    if (!p || typeof p !== 'object' || p.excluido) continue;
    const v = validarCodigoBarrasServidor(p.codigoBarras);
    if (v.estado === 'vazio') continue;
    const nome = String(p.nome || '').trim().slice(0, 60) || '(sem nome)';
    const outro = vistos.get(v.codigo);
    if (outro) return `O código ${v.codigo} está em "${outro}" e em "${nome}". Dois produtos com o mesmo código quebram o bipar no caixa: apague ou corrija o código de um deles antes de salvar.`;
    vistos.set(v.codigo, nome);
    if (v.estado !== 'valido' && !p.codigoBarrasInterno) {
      return v.estado === 'invalido'
        ? `O código ${v.codigo} de "${nome}" parece um ${v.tipo}, mas o último dígito (o verificador) não confere. Confira o código da embalagem ou confirme o uso como código interno antes de salvar.`
        : `O código ${v.codigo} de "${nome}" não é um código de barras padrão (EAN/UPC). Confirme o uso como código interno da loja ou corrija o código antes de salvar.`;
    }
  }
  return null;
}

// v314: histórico por produto (quem alterou o quê e quando, de → para) e
// foto do catálogo para conflito de edição. MESMA conta de js/frete.js
// (diferencasProduto/historicoDeCatalogos/hashCatalogo) — mudou lá, mude aqui.
const textoCentavosHistSrv = (c) => `R$ ${((Number(c) || 0) / 100).toFixed(2).replace('.', ',')}`;
function textoOfertaHistSrv(oferta) {
  if (!oferta || !(Number(oferta.precoCentavos) > 0)) return 'sem oferta';
  const partes = [textoCentavosHistSrv(oferta.precoCentavos)];
  if (Array.isArray(oferta.dias) && oferta.dias.length) partes.push(oferta.dias.join(', '));
  if (oferta.inicioEm || oferta.fimEm) partes.push(`${oferta.inicioEm ? String(oferta.inicioEm).slice(0, 16).replace('T', ' ') : '…'} até ${oferta.fimEm ? String(oferta.fimEm).slice(0, 16).replace('T', ' ') : '…'}`);
  if (Number(oferta.limiteQtd) > 0) partes.push(`limite ${Math.round(Number(oferta.limiteQtd))} un.`);
  return partes.join(' · ');
}
function totalGradeSrv(p) { return Object.values((p && p.estoqueGrade) || {}).reduce((a, n) => a + Math.max(0, Number(n) || 0), 0); }
function estoqueTextoHistSrv(p) {
  if (!p) return 'sem controle';
  if (p.controlarGrade && p.estoqueGrade) return `${totalGradeSrv(p)} un. (por tamanho/cor)`;
  if (p.controlarEstoque) return `${Math.round(Number(p.estoque) || 0)} un.`;
  return 'sem controle';
}
function diferencasProdutoServidor(antes, depois) {
  const out = [];
  if (!antes && depois) { out.push({ campo: 'novo', rotulo: 'Produto criado', de: '', para: String(depois.nome || '') }); return out; }
  if (antes && !depois) { out.push({ campo: 'excluido', rotulo: 'Produto excluído', de: String(antes.nome || ''), para: '' }); return out; }
  if (!antes || !depois) return out;
  if (String(antes.nome || '') !== String(depois.nome || ''))
    out.push({ campo: 'nome', rotulo: 'Nome', de: String(antes.nome || ''), para: String(depois.nome || '') });
  if ((Number(antes.precoCentavos) || 0) !== (Number(depois.precoCentavos) || 0))
    out.push({ campo: 'preco', rotulo: 'Preço', de: textoCentavosHistSrv(antes.precoCentavos), para: textoCentavosHistSrv(depois.precoCentavos),
      deCentavos: Math.round(Number(antes.precoCentavos) || 0), paraCentavos: Math.round(Number(depois.precoCentavos) || 0) });
  if (Boolean(antes.pausado) !== Boolean(depois.pausado))
    out.push({ campo: 'pausa', rotulo: 'Venda', de: antes.pausado ? 'pausado' : 'à venda', para: depois.pausado ? 'pausado' : 'à venda' });
  if (estoqueTextoHistSrv(antes) !== estoqueTextoHistSrv(depois))
    out.push({ campo: 'estoque', rotulo: 'Estoque', de: estoqueTextoHistSrv(antes), para: estoqueTextoHistSrv(depois) });
  if (String(antes.imagemUrl || '') !== String(depois.imagemUrl || ''))
    out.push({ campo: 'foto', rotulo: 'Foto', de: antes.imagemUrl ? 'com foto' : 'sem foto', para: depois.imagemUrl ? 'com foto' : 'sem foto' });
  const semVendidos = (o) => { if (!o) return ''; const { vendidos, ...resto } = o; return JSON.stringify(resto); };
  if (semVendidos(antes.oferta) !== semVendidos(depois.oferta))
    out.push({ campo: 'oferta', rotulo: 'Oferta', de: textoOfertaHistSrv(antes.oferta), para: textoOfertaHistSrv(depois.oferta) });
  return out;
}
function historicoDeCatalogosServidor(antes, depois, quem = '', em = new Date().toISOString()) {
  const mapaAntes = new Map((antes || []).filter(x => x && x.id).map(x => [x.id, x]));
  const mapaDepois = new Map((depois || []).filter(x => x && x.id).map(x => [x.id, x]));
  const itens = [];
  for (const id of new Set([...mapaAntes.keys(), ...mapaDepois.keys()])) {
    const a = mapaAntes.get(id), d = mapaDepois.get(id);
    for (const dif of diferencasProdutoServidor(a, d))
      itens.push({ produtoId: id, produtoNome: String((d && d.nome) || (a && a.nome) || '').slice(0, 80), ...dif, por: String(quem || '').slice(0, 60), em });
  }
  return itens;
}
function canonicoCatalogoServidor(categorias, produtos) {
  const limpar = (v) => {
    if (Array.isArray(v)) return v.map(x => limpar(x));
    if (v && typeof v === 'object') {
      const out = {};
      for (const k of Object.keys(v).sort()) {
        if (['estoque', 'estoqueGrade', 'estoqueRepostoEm', 'vendidos', 'atualizadoEm', 'salvoEm'].includes(k)) continue;
        out[k] = limpar(v[k]);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(limpar({ categorias: categorias || [], produtos: produtos || [] }));
}
function hashCatalogoServidor(categorias, produtos) {
  const s = canonicoCatalogoServidor(categorias, produtos);
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = ((h1 * 33) ^ c) >>> 0; h2 = ((h2 * 31) + c) >>> 0; }
  return `${s.length}:${h1.toString(36)}:${h2.toString(36)}`;
}
// v314: preço abaixo do custo (margem negativa) só salva com confirmação
// explícita da tela; o servidor nomeia os produtos em vez de gravar calado.
function produtosAbaixoDoCustoServidor(produtos, custos) {
  return (produtos || []).filter(x => x && !x.excluido && Number(x.precoCentavos) > 0
    && Number((custos || {})[x.id]) > 0 && Number(x.precoCentavos) <= Number(custos[x.id]))
    .map(x => String(x.nome || '(sem nome)').slice(0, 60));
}
function erroCardapioParaSalvar(categorias, produtos) {
  if (!Array.isArray(categorias) || !Array.isArray(produtos)) return 'Catálogo inválido: categorias e produtos precisam ser listas.';
  if (categorias.length > 200 || produtos.length > 3000) return 'Catálogo grande demais para salvar de uma vez.';
  const erroCodigo = erroCodigoBarrasProdutos(produtos);
  if (erroCodigo) return erroCodigo;
  // v313: importação e ação em massa gravam por aqui, então o servidor confere
  // também id repetido, preço e estoque impossíveis — nunca grava torto.
  const idsVistos = new Set();
  for (const p of produtos) {
    if (!p || typeof p !== 'object') return 'Catálogo inválido: produto sem dados na lista.';
    const nome = String(p.nome || '').trim().slice(0, 60) || '(sem nome)';
    if (!p.id || typeof p.id !== 'string') return `Produto "${nome}" sem identificação. Recarregue a tela e tente de novo.`;
    if (idsVistos.has(p.id)) return `O produto "${nome}" aparece duas vezes na lista. Recarregue a tela e tente de novo.`;
    idsVistos.add(p.id);
    const preco = Number(p.precoCentavos);
    if (!Number.isFinite(preco) || preco < 0 || preco > 10000000) return `Preço inválido em "${nome}". Confira o preço antes de salvar.`;
    if (p.controlarEstoque && (!Number.isFinite(Number(p.estoque)) || Number(p.estoque) < 0 || Number(p.estoque) > 1000000)) {
      return `Estoque inválido em "${nome}": só unidades inteiras, sem número negativo.`;
    }
    if (p.estoqueSeguranca !== undefined && p.estoqueSeguranca !== null
      && (!Number.isInteger(Number(p.estoqueSeguranca)) || Number(p.estoqueSeguranca) < 0 || Number(p.estoqueSeguranca) > 999)) {
      return `Estoque de segurança inválido em "${nome}": unidades inteiras de 0 a 999.`;
    }
    if (p.oferta && Number(p.oferta.precoCentavos) > 0 && preco > 0 && Number(p.oferta.precoCentavos) >= preco) {
      return `A oferta de "${nome}" precisa ser mais barata que o preço normal.`;
    }
    // v314: oferta programada — período e limite conferidos no servidor
    if (p.oferta && Number(p.oferta.precoCentavos) > 0) {
      const ini = p.oferta.inicioEm ? Date.parse(p.oferta.inicioEm) : null;
      const fim = p.oferta.fimEm ? Date.parse(p.oferta.fimEm) : null;
      if ((p.oferta.inicioEm && !Number.isFinite(ini)) || (p.oferta.fimEm && !Number.isFinite(fim)))
        return `Data da oferta de "${nome}" inválida. Confira o começo e o fim da oferta.`;
      if (Number.isFinite(ini) && Number.isFinite(fim) && fim <= ini)
        return `A oferta de "${nome}" termina antes de começar. Confira as datas da oferta.`;
      const lim = Number(p.oferta.limiteQtd);
      if (p.oferta.limiteQtd !== undefined && p.oferta.limiteQtd !== null && (!Number.isInteger(lim) || lim < 1 || lim > 100000))
        return `Limite da oferta de "${nome}" inválido: só quantidade inteira, de 1 em diante.`;
      const diasOk = Array.isArray(p.oferta.dias) && p.oferta.dias.length > 0;
      if (!diasOk && !Number.isFinite(ini) && !Number.isFinite(fim))
        return `Marque os dias ou o período da oferta de "${nome}".`;
    }
  }
  for (const p of produtos) {
    if (!p || typeof p !== 'object' || p.excluido || p.pausado) continue;
    const nome = String(p.nome || '').trim();
    if (!nome) {
      const cat = categorias.find(c => c && c.id === p.categoriaId);
      return `Produto sem nome${cat ? ` na categoria "${String(cat.nome || '').slice(0, 40)}"` : ''}: escreva o nome dele antes de salvar.`;
    }
    if (!precoValidoProdutoServidor(p)) return `"${nome.slice(0, 60)}" está sem preço: informe o preço dele antes de salvar.`;
  }
  return null;
}
const PDV_FORA_DO_CAIXA = new Set(['indicadores', 'fechamento', 'configTerminal', 'fecharDia', 'statusDia', 'reabrirTurno', 'excecoes', 'selarSemContagem',
  'devolucaoPix', 'devolucaoCartao', 'devolucaoCliente', 'resolverPixDivergente', 'caixasParados', 'fluxoDia', 'dinheiro', 'logs', 'custos', 'salvarCustos', 'salvarCardapio', 'historicoProdutos', 'excecaoConferida']);

// ⚠️ Exceções (v328): período pelo dia do calendário, incluindo o dia final inteiro.
// O cliente manda deMs = 00:00 do primeiro dia e ateMs = 00:00 do dia seguinte ao
// último (fim exclusivo). Cliente antigo mandava 23:59:59.999 — também entra inteiro.
function periodoExcecoes(deMsBruto, ateMsBruto, agoraMs = Date.now()) {
  const ateNum = Number(ateMsBruto), deNum = Number(deMsBruto);
  let ateMs = Math.min(Number.isFinite(ateNum) && ateNum > 0 ? ateNum : agoraMs + 60000, agoraMs + 86400000);
  let deMs = Number.isFinite(deNum) && deNum > 0 ? deNum : ateMs - 7 * 86400000;
  if (!(deMs < ateMs)) deMs = ateMs - 86400000;
  deMs = Math.max(deMs, ateMs - 62 * 86400000);
  return { deMs, ateMs };
}
const noPeriodoExcecoes = (emMs, deMs, ateMs) => emMs != null && emMs >= deMs && emMs < ateMs;
// v330: data de um registro de auditoria em qualquer formato gravado (timestamp, texto, número, objeto)
function emMsLogExcecao(l) {
  const msDe = (v) => { if (!v) return null; if (typeof v === 'number') return v > 1e11 ? v : v * 1000;
    if (typeof v === 'object') { const seg = v.seconds ?? v._seconds; if (seg != null) return Number(seg) * 1000; }
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) { const n = Number(v); return n > 1e11 ? n : n * 1000; }
    return new Date(v).getTime() || null; };
  return msDe(l && l.criadoEm) || msDe(l && l.registradoEm) || Number(String((l && l.id) || '').split('_')[0]) || null;
}
// v331: registro antigo de desativar/reativar da equipe (v321-v323) foi gravado como acao PIN,
// porque EQUIPE_DESATIVADA/EQUIPE_REATIVADA não estavam na lista de ações e o fallback era PIN.
// Ele tem pessoaId+nome+tipo (equipe/entregadores) e NÃO tem autorizado/motivo: não é PIN errado.
function acaoLogNormalizada(l) {
  const d = (l && l.detalhes) || {};
  if (l && l.acao === 'PIN' && d.pessoaId && d.nome && ['equipe', 'entregadores'].includes(d.tipo)
    && d.autorizado === undefined && !d.motivo) return 'EQUIPE_ALTERADA';
  return (l && l.acao) || (l && l.tipo === 'pin' ? 'PIN' : '');
}
// PIN errado das Exceções = acao PIN/tipo pin com detalhes.autorizado === false, sem exigir
// caixa nem contexto. Agrupa repetido no mesmo minuto.
function pinErradoDeLogs(logs, deMs, ateMs, nomeUid = () => null) {
  const vistos = new Map(); const out = [];
  for (const l of logs || []) {
    if (!l || acaoLogNormalizada(l) !== 'PIN' || !l.detalhes || l.detalhes.autorizado !== false) continue;
    const emMs = emMsLogExcecao(l);
    if (!noPeriodoExcecoes(emMs, deMs, ateMs)) continue;
    const operador = l.operadorNome || nomeUid(l.operadorId);
    const chavePin = [Math.floor(emMs / 60000), operador || '', l.detalhes.motivo || '', l.terminalId || ''].join('|');
    const ja = vistos.get(chavePin);
    if (ja) { ja.vezes = (ja.vezes || 1) + 1; continue; }
    const item = { emMs, operador, motivo: l.detalhes.motivo || null, terminalId: l.terminalId || null, vezes: 1 };
    vistos.set(chavePin, item); out.push(item);
  }
  return out;
}
async function pdvApi(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const ctxEq = await usuarioDaEquipe(request, env, lojaId, ['dono', 'balcao']);
    const { fs, uid, papel, nome, gerente } = ctxEq;
    const base = `lojas/${lojaId}`;
    const quem = { operadorId: uid, operadorNome: nome, papel, terminalId: corpo.terminalId, turnoId: corpo.turnoId };
    const acao = corpo.acao;
    // Plano: quantos caixas a loja pode usar; auditoria só no Pro
    const lojaPlano = await fs.ler(base);
    // 🔒 Operador do caixa: relatórios, configuração dos caixas, fechar o dia, reabrir fechamento, custos e auditoria ficam fora
    if (PDV_FORA_DO_CAIXA.has(acao)) exigirForaDoCaixa(ctxEq, lojaPlano);
    // 🔓 Gerente ou dono liberam a saída do Modo Caixa (PIN do supervisor). Vale SAIDA_CAIXA_HORAS horas.
    if (acao === 'liberarSaidaCaixa') {
      if (!travadoNoCaixa(ctxEq, lojaPlano)) return jsonResponse({ ok: true, livre: true });
      const autorizado = await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin, 'liberar a saída do Modo Caixa', quem);
      const ateMs = Date.now() + SAIDA_CAIXA_HORAS * 3600000;
      await fs.atualizar(`${base}/equipe/${uid}`, { saidaCaixaLiberadaAteMs: ateMs, saidaCaixaLiberadaEm: new Date() });
      await gravarLogPdv(fs, lojaId, { ...quem, acao: 'SAIDA_CAIXA_LIBERADA', autorizadoPor: autorizado, detalhes: { ateMs, horas: SAIDA_CAIXA_HORAS } }).catch(() => {});
      return jsonResponse({ ok: true, ateMs });
    }
    const limCaixas = limitesLoja(lojaPlano).caixas || 1;
    if (!temPro(lojaPlano) && (acao === 'logs' || acao === 'dinheiro' || acao === 'excecoes' || acao === 'excecaoConferida' || acao === 'fluxoDia' || acao === 'indicadores')) throw new ErroPedido(MSG_PRO, 403);

    // ---------- Terminal: na primeira vez cria o Caixa 01 (com gaveta). Cada aparelho guarda o seu ID. ----------
    if (acao === 'terminal') {
      const pedido = String(corpo.terminalId || '');
      // Caixas liberados pelo plano: os de número mais baixo. Aparelho num caixa fora do limite vai para o principal.
      const todos = (await fs.listar(`${base}/terminais`)).sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)));
      const liberados = todos.slice(0, limCaixas);
      const principalLiberado = () => liberados.find(x => x.principal) || liberados[0];
      if (TERMINAL_OK.test(pedido) && todos.some(x => x.id === pedido) && !liberados.some(x => x.id === pedido)) {
        const t = principalLiberado();
        return jsonResponse({ terminal: terminalPublico(t), limiteCaixas: limCaixas, temPin: Boolean(await fs.ler(`${base}/segredos/pinDono`)) });
      }
      if (TERMINAL_OK.test(pedido)) {
        const t = await fs.ler(`${base}/terminais/${pedido}`);
        if (t) {
          await fs.incrementar(`${base}/terminais/${pedido}`, {}, { ultimoAcessoEm: new Date() });
          return jsonResponse({ terminal: terminalPublico({ id: pedido, ...t }), temPin: Boolean(await fs.ler(`${base}/segredos/pinDono`)) });
        }
      }
      // Novo aparelho: o dono escolhe; o funcionário recebe o próximo número livre
      const existentes = await fs.listar(`${base}/terminais`);
      // Limite de caixas do plano já usado: este aparelho usa o caixa principal
      if (existentes.length >= limCaixas && liberados.length) {
        return jsonResponse({ terminal: terminalPublico(principalLiberado()), limiteCaixas: limCaixas, temPin: Boolean(await fs.ler(`${base}/segredos/pinDono`)) });
      }
      if (existentes.length >= 20) throw new ErroPedido('Limite de 20 caixas por loja.');
      for (let n = 1; n <= 20; n++) {
        const id = `CX${n}`;
        if (existentes.some(t => t.id === id)) continue;
        const primeiro = !existentes.length;
        const dados = { lojaId, nome: primeiro ? 'Caixa 01 - Balcão' : `Caixa ${String(n).padStart(2, '0')}`, possuiGavetaDinheiro: true, principal: primeiro,
          modoImpressao: 'navegador_58mm', ultimoRecibo: 0, criadoEm: new Date(), criadoPor: uid, ultimoAcessoEm: new Date() };
        if (await fs.criarSeNaoExiste(`${base}/terminais/${id}`, dados)) {
          return jsonResponse({ terminal: terminalPublico({ id, ...dados }), novo: true, temPin: Boolean(await fs.ler(`${base}/segredos/pinDono`)) });
        }
      }
      throw new ErroPedido('Não foi possível criar o caixa. Tente de novo.', 409);
    }

    // 📜 Histórico de pagamentos do turno (20/12/2026): o que entrou em Pix, dinheiro, cartão, consumo e o que o motoboy entregou.
    // Mostra o que a gaveta deveria ter, então só abre com o PIN do supervisor (o dono não precisa) e fica registrado:
    // no turno (historicoVisto) e na auditoria, para o dono saber que a contagem daquele turno não foi às cegas.
    if (acao === 'historicoPagamentos') {
      const turnoId = String(corpo.turnoId || '');
      if (!/^[A-Za-z0-9]{6,40}$/.test(turnoId)) throw new ErroPedido('Turno inválido.');
      const tu = await fs.ler(`${base}/turnos/${turnoId}`);
      if (!tu) throw new ErroPedido('Turno não encontrado.', 404);
      if (tu.operadorId && tu.operadorId !== uid && papel !== 'dono' && !gerente) throw new ErroPedido(`Este é o caixa de ${tu.operadorNome || 'outro operador'}.`, 403);
      const saida = {};
      const autorizado = await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin, 'ver o histórico de pagamentos', { terminalId: tu.terminalId || corpo.terminalId, turnoId }, saida);
      const [pedidos, acertos] = await Promise.all([fs.consultarIgual(base, 'pedidos', 'turnoId', turnoId, 2000), fs.consultarIgual(base, 'acertos_motoboy', 'turnoId', turnoId, 200).catch(() => [])]);
      const NOME_FORMA = { dinheiro: 'dinheiro', pix: 'Pix', cartao: 'cartão', cartao_entrega: 'cartão', debito: 'cartão de débito', credito: 'cartão de crédito', consumo: 'consumo interno', vale: 'vale-troca', app: 'app de entrega' };
      const grupo = (f) => (FORMAS_CARTAO_SRV.has(f) ? 'cartao' : ['dinheiro', 'pix', 'consumo', 'vale', 'app'].includes(f) ? f : 'outros');
      const totais = { dinheiro: 0, pix: 0, cartao: 0, consumo: 0, vale: 0, app: 0, outros: 0, motoboyDinheiro: 0, motoboyCartao: 0 };
      const linhas = [];
      const ms = (v) => (v instanceof Date ? v.getTime() : Date.parse(v) || 0);
      for (const p of pedidos) {
        if (['aguardando_pagamento', 'agendado', 'cancelado', 'ocorrencia'].includes(p.status)) continue;
        if (dinheiroAReceber(p)) continue; // pagar na entrega: ainda não chegou (vem no acerto do motoboy)
        const online = p.pagamentoStatus === 'aprovado' && p.canal === 'vitrine';
        for (const parte of partesPagamentoSrv(p)) {
          if (!(parte.valorCentavos > 0)) continue;
          const g = grupo(parte.forma);
          totais[g] += parte.valorCentavos;
          linhas.push({ emMs: ms(p.concluidoEm || p.criadoEm), tipo: 'venda',
            texto: `${p.motoboyId ? '🛵 Entrega' : p.tipoEntrega === 'retirada' ? 'Retirada' : 'Venda'}${p.numeroPedido ? ` #${textoLimpo(p.numeroPedido, 12)}` : ''}${online ? ' (pago online)' : ''}`,
            forma: NOME_FORMA[parte.forma] || textoLimpo(parte.forma, 20) || 'outro', grupo: g, valorCentavos: parte.valorCentavos });
        }
      }
      // Motoboys: o que cada um entregou neste caixa no acerto ("Motoboy Rodrigo - R$ 132,00 cartão")
      for (const a of acertos) {
        const nomeMb = textoLimpo(a.nome || 'Motoboy', 40);
        const din = (Number(a.dinheiroRecebidoCentavos) || 0) + (Number(a.fundoTrocoCentavos) || 0);
        const cart = Number(a.comprovantesCartaoCentavos != null ? a.comprovantesCartaoCentavos : a.cartaoCentavos) || 0;
        totais.motoboyDinheiro += din; totais.motoboyCartao += cart;
        if (din > 0) linhas.push({ emMs: ms(a.confirmadoEm), tipo: 'motoboy', texto: `🛵 Motoboy ${nomeMb}`, forma: 'dinheiro', grupo: 'motoboy', valorCentavos: din });
        if (cart > 0) linhas.push({ emMs: ms(a.confirmadoEm), tipo: 'motoboy', texto: `🛵 Motoboy ${nomeMb}`, forma: 'cartão (comprovantes)', grupo: 'motoboy', valorCentavos: cart });
      }
      linhas.sort((a, b) => b.emMs - a.emMs);
      const visto = { em: new Date(), por: uid, porNome: textoLimpo(nome, 40) || null, autorizado, ...(saida.supervisorNome ? { supervisorNome: saida.supervisorNome } : {}) };
      try { await fs.adicionarNaLista(`${base}/turnos/${turnoId}`, 'historicoVisto', [visto]); } catch (err) { console.error('historicoVisto', err && err.message); }
      await gravarLogPdv(fs, lojaId, { ...quem, terminalId: tu.terminalId || corpo.terminalId, turnoId, acao: 'HISTORICO_PAGAMENTOS', autorizadoPor: autorizado, detalhes: { linhas: linhas.length, ...(saida.supervisorNome ? { supervisorNome: saida.supervisorNome } : {}) } }).catch(() => {});
      return jsonResponse({ linhas: linhas.slice(0, 600), totais, numeroTurno: tu.numeroTurno || null });
    }

    if (acao === 'terminais') {
      const lista = await fs.listar(`${base}/terminais`);
      return jsonResponse({ terminais: lista.map(terminalPublico).sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2))) });
    }

    if (acao === 'configTerminal') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono configura os caixas.', 403);
      const id = String(corpo.terminalId || '');
      if (!TERMINAL_OK.test(id) || !(await fs.ler(`${base}/terminais/${id}`))) throw new ErroPedido('Caixa não encontrado.', 404);
      const dados = {};
      if (typeof corpo.nome === 'string' && textoLimpo(corpo.nome, 40)) dados.nome = textoLimpo(corpo.nome, 40);
      if (typeof corpo.possuiGavetaDinheiro === 'boolean') dados.possuiGavetaDinheiro = corpo.possuiGavetaDinheiro;
      if (typeof corpo.exigirPinRemoverItem === 'boolean') dados.exigirPinRemoverItem = corpo.exigirPinRemoverItem;
      if (!Object.keys(dados).length) throw new ErroPedido('Nada para mudar.');
      await fs.incrementar(`${base}/terminais/${id}`, {}, dados);
      return jsonResponse({ ok: true });
    }

    // ---------- Abrir turno no terminal (um operador = um turno aberto por vez) ----------
    if (acao === 'abrirTurno') {
      const terminalId = String(corpo.terminalId || '');
      const t = TERMINAL_OK.test(terminalId) ? await fs.ler(`${base}/terminais/${terminalId}`) : null;
      if (!t) throw new ErroPedido('Caixa não encontrado. Feche e abra o PDV de novo.', 404);
      const fundo = Math.round(Number(corpo.fundoTrocoCentavos) || 0);
      if (!Number.isInteger(fundo) || fundo < 0 || fundo > 100000000) throw new ErroPedido('Valor de abertura inválido.');
      // Turno deste terminal ainda aberto (queda de energia, navegador fechado): continua o mesmo
      if (t.turnoAtivoId) {
        const ativo = await fs.ler(`${base}/turnos/${t.turnoAtivoId}`);
        if (ativo && ativo.status === 'aberto') {
          if (ativo.operadorId && ativo.operadorId !== uid) throw new ErroPedido(`Este caixa está com o turno de ${ativo.operadorNome || 'outro operador'} aberto. Ele precisa fechar o turno primeiro.`, 409);
          return jsonResponse({ ok: true, turnoId: t.turnoAtivoId, numeroTurno: ativo.numeroTurno || null, recuperado: true });
        }
      }
      // Sessão única: o mesmo operador não abre turno em dois caixas ao mesmo tempo
      const meus = await fs.consultarIgual(base, 'turnos', 'operadorId', uid, 50);
      const outro = meus.find(x => x.status === 'aberto' && x.terminalId && x.terminalId !== terminalId);
      if (outro) {
        const nomeOutro = outro.terminalNome || outro.terminalId;
        const desdeMs = outro.abertoEm instanceof Date ? outro.abertoEm.getTime() : (Date.parse(outro.abertoEm) || null);
        throw new ErroPedido(`Você já tem o ${nomeOutro} aberto${outro.numeroTurno ? ` (turno #${String(outro.numeroTurno).padStart(2, '0')})` : ''}. Feche ele antes de abrir outro.`, 409,
          { outroTerminalId: outro.terminalId, outroTerminalNome: nomeOutro, outroAbertoEmMs: desdeMs, outroNumeroTurno: outro.numeroTurno || null });
      }
      const estado = (await fs.ler(`${base}/publico/estado`)) || {};
      // Caixa principal já aberto pelo painel (sem terminal): este terminal assume esse turno
      if (t.principal && estado.caixaAberto && estado.turnoId) {
        const tu = await fs.ler(`${base}/turnos/${estado.turnoId}`);
        if (tu && tu.status === 'aberto' && (!tu.terminalId || tu.terminalId === terminalId)) {
          await fs.incrementar(`${base}/turnos/${estado.turnoId}`, {}, { terminalId, ...(tu.operadorId ? {} : { operadorId: uid, operadorNome: nome }) });
          await fs.incrementar(`${base}/terminais/${terminalId}`, {}, { turnoAtivoId: estado.turnoId, operadorAtivoId: uid, operadorAtivoNome: nome, ultimoAcessoEm: new Date() });
          return jsonResponse({ ok: true, turnoId: estado.turnoId, numeroTurno: tu.numeroTurno || null, recuperado: true });
        }
      }
      // 🔐 Turno novo: o balcão precisa da autorização da abertura (PIN dele e, se o valor não bateu, o do supervisor)
      let autAbertura = null;
      if (papel !== 'dono') {
        autAbertura = await lerAutorizacaoAbertura(fs, lojaId, corpo.autorizacaoId, uid, fundo);
        if (!autAbertura || autAbertura.usadaEm) throw new ErroPedido('Confirme a abertura com o seu PIN.', 403, { codigo: 'precisaPinAbertura' });
        await fs.atualizar(`${base}/autorizacoes/${autAbertura.id}`, { usadaEm: new Date() });
      }
      const numeroTurno = (Number(estado.ultimoNumeroTurno) || 0) + 1;
      const turnoId = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
      await fs.gravarJuntos([{ caminho: `${base}/turnos/${turnoId}`, novo: true, horaServidor: ['abertoEm'], dados: {
        status: 'aberto', abertoPor: uid, operadorId: uid, operadorNome: nome, terminalId, terminalNome: t.nome || terminalId, fundoTrocoCentavos: fundo, numeroTurno, lojaId,
        aberturaPin: papel === 'dono' ? 'dono' : 'operador', aberturaSupervisor: papel === 'dono' ? 'dono' : (autAbertura && autAbertura.supervisor ? 'pin' : null) } }]);
      await fs.incrementar(`${base}/publico/estado`, {}, t.principal
        ? { caixaAberto: true, turnoId, abertoEm: new Date(), fundoTrocoCentavos: fundo, numeroTurno, ultimoNumeroTurno: numeroTurno }
        : { ultimoNumeroTurno: numeroTurno });
      await fs.incrementar(`${base}/terminais/${terminalId}`, {}, { turnoAtivoId: turnoId, operadorAtivoId: uid, operadorAtivoNome: nome, ultimoAcessoEm: new Date() });
      await gravarLogPdv(fs, lojaId, { ...quem, turnoId, acao: 'ABERTURA_TURNO', detalhes: { numeroTurno, fundoTrocoCentavos: fundo } });
      return jsonResponse({ ok: true, turnoId, numeroTurno });
    }

    // ---------- 🔐 PINs da abertura (pedido do dono, 19/12/2026): o balcão sempre confirma com o PRÓPRIO PIN; se o valor contado
    // for diferente do esperado (último fechamento ou fundo padrão), o PIN do supervisor também é obrigatório. O dono não precisa.
    // Devolve uma autorização curta (30 min) para o abrirTurno do PDV e para o registro da diferença.
    if (acao === 'autorizarAbertura') {
      const informado = Math.round(Number(corpo.informadoCentavos));
      if (!Number.isInteger(informado) || informado < 0 || informado > 100000000) throw new ErroPedido('Valor de abertura inválido.');
      if (papel === 'dono') return jsonResponse({ ok: true, dono: true });
      const tid = corpo.terminalId ? String(corpo.terminalId) : null;
      const g = await gavetasDoCaixa(fs, base, tid);
      const a = g.semGaveta ? null : await analisarAbertura(fs, base, lojaPlano, g.ids, informado);
      const divergente = Boolean(a && a.origem && a.diferencaCentavos);
      const r = await conferirPinsFechamento(fs, lojaId, uid, papel, { pinCaixa: corpo.pinCaixa, pinSupervisor: corpo.pinSupervisor, naoBateu: divergente, quem, abrir: true, diferencaCentavos: divergente ? a.diferencaCentavos : 0,
        avisoSupervisor: divergente ? `O valor da abertura é diferente do esperado (${(a.esperadoCentavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}): o PIN do supervisor é obrigatório para abrir.` : null });
      const autorizacaoId = await criarAutorizacao(fs, lojaId, { tipo: 'abertura', uid, papel, valorCentavos: informado, via: divergente ? 'pin+supervisor' : 'pin',
        motivo: divergente ? 'abertura com valor diferente do esperado' : 'abertura do caixa' });
      return jsonResponse({ ok: true, autorizacaoId, divergente, supervisor: r.diferencaAutorizadaPor || null });
    }

    // ---------- Abertura com valor diferente do esperado: explica o motivo provável e o caminho de correção (só lê) ----------
    if (acao === 'conferirAbertura') {
      const informado = Math.round(Number(corpo.informadoCentavos));
      if (!Number.isInteger(informado) || informado < 0 || informado > 100000000) throw new ErroPedido('Valor de abertura inválido.');
      const tid = corpo.terminalId ? String(corpo.terminalId) : null;
      const g = await gavetasDoCaixa(fs, base, tid);
      if (g.semGaveta) return jsonResponse({ origem: null, semGaveta: true });
      // Turno desta gaveta ainda aberto: abrir só continua o mesmo turno (não há passagem)
      const estado = (await fs.ler(`${base}/publico/estado`)) || {};
      if (tid) {
        const t = await fs.ler(`${base}/terminais/${tid}`);
        const ativo = t && t.turnoAtivoId ? await fs.ler(`${base}/turnos/${t.turnoAtivoId}`) : null;
        if (ativo && ativo.status === 'aberto') return jsonResponse({ origem: null, jaAberto: true });
        if (g.principal && estado.caixaAberto && estado.turnoId) {
          const tu = await fs.ler(`${base}/turnos/${estado.turnoId}`);
          if (tu && tu.status === 'aberto' && (!tu.terminalId || tu.terminalId === tid)) return jsonResponse({ origem: null, jaAberto: true });
        }
      } else if (estado.caixaAberto && estado.turnoId) {
        const tu = await fs.ler(`${base}/turnos/${estado.turnoId}`);
        if (tu && tu.status === 'aberto') return jsonResponse({ origem: null, jaAberto: true });
      }
      const a = await analisarAbertura(fs, base, lojaPlano, g.ids, informado);
      return jsonResponse({ ...a, motivos: MOTIVOS_ABERTURA, pedePin: papel !== 'dono' });
    }
    // Registra no turno aberto a diferença da abertura, com o motivo escolhido (e o PIN do supervisor, se ele conferiu).
    // Gravado pelo servidor: o esperado é recalculado aqui, não vem do aparelho. Aparece nas Exceções.
    if (acao === 'registrarAbertura') {
      const turnoId = String(corpo.turnoId || '');
      if (!/^[A-Za-z0-9]{6,40}$/.test(turnoId)) throw new ErroPedido('Turno inválido.');
      const tu = await fs.ler(`${base}/turnos/${turnoId}`);
      if (!tu || tu.status !== 'aberto') throw new ErroPedido('Este turno não está aberto.', 409);
      if (papel !== 'dono' && !gerente && tu.abertoPor !== uid && tu.operadorId !== uid) throw new ErroPedido('Só quem abriu o caixa registra a diferença da abertura.', 403);
      const dvAntes = tu.divergenciaPassagem && typeof tu.divergenciaPassagem === 'object' ? tu.divergenciaPassagem : null;
      if (dvAntes && dvAntes.motivo) throw new ErroPedido('A diferença desta abertura já foi registrada.', 409);
      const informado = Math.round(Number(tu.fundoTrocoCentavos) || 0);
      const g = await gavetasDoCaixa(fs, base, tu.terminalId || null).catch(() => ({ ids: ['painel', 'CX1'] }));
      const a = await analisarAbertura(fs, base, lojaPlano, g.ids, informado, { ignorarTurnoId: turnoId });
      if (!a.origem || !a.diferencaCentavos) return jsonResponse({ ok: true, semDiferenca: true });
      const motivo = Object.prototype.hasOwnProperty.call(MOTIVOS_ABERTURA, corpo.motivo) ? corpo.motivo : 'nao_sei';
      const obs = textoLimpo(corpo.obs, 140) || null;
      let autorizadoPor = papel === 'dono' ? 'dono' : null, pinErrado = false;
      // Abertura conferida pelo supervisor antes de abrir (autorizarAbertura)
      const autAb = papel !== 'dono' && corpo.autorizacaoId ? await lerAutorizacaoAbertura(fs, lojaId, corpo.autorizacaoId, uid, informado) : null;
      if (autAb && autAb.supervisor) autorizadoPor = 'pin';
      else if (papel !== 'dono' && String(corpo.pin || '').trim()) {
        try { autorizadoPor = await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin, 'conferir a diferença na abertura do caixa', quem); }
        catch (e) { if (!(e instanceof ErroPedido)) throw e; pinErrado = true; }
      }
      const registro = {
        esperadoCentavos: a.esperadoCentavos, informadoCentavos: informado, em: new Date(), origem: a.origem,
        motivo, motivoTexto: MOTIVOS_ABERTURA[motivo], obs, causas: a.causas.filter(c => c.nivel !== 'possivel').map(c => c.codigo).slice(0, 6),
        semMotivo: Boolean(a.semMotivo), por: uid, porNome: textoLimpo(nome, 40) || null, autorizadoPor, ...(pinErrado ? { pinErrado: true } : {})
      };
      await fs.atualizar(`${base}/turnos/${turnoId}`, { divergenciaPassagem: registro });
      await gravarLogPdv(fs, lojaId, { ...quem, terminalId: tu.terminalId || null, turnoId, autorizadoPor, acao: 'ABERTURA_DIVERGENTE', detalhes: {
        numeroTurno: tu.numeroTurno || null, esperado: a.esperadoCentavos, informado, diferenca: a.diferencaCentavos, origem: a.origem, motivo: MOTIVOS_ABERTURA[motivo], ...(obs ? { obs } : {}) } });
      return jsonResponse({ ok: true, registrado: true, pinErrado, conferidoPorSupervisor: autorizadoPor === 'pin' });
    }

    // Turno fechado no app: o terminal fica livre e o fechamento entra na auditoria
    if (acao === 'turnoFechado') {
      const terminalId = String(corpo.terminalId || '');
      const turnoId = String(corpo.turnoId || '');
      const tu = /^[A-Za-z0-9]{6,40}$/.test(turnoId) ? await fs.ler(`${base}/turnos/${turnoId}`) : null;
      if (!tu || tu.status !== 'fechado') throw new ErroPedido('Turno não está fechado.', 409);
      if (TERMINAL_OK.test(terminalId)) {
        const t = await fs.ler(`${base}/terminais/${terminalId}`);
        if (t && t.turnoAtivoId === turnoId) await fs.incrementar(`${base}/terminais/${terminalId}`, {}, { turnoAtivoId: null, operadorAtivoId: null, operadorAtivoNome: null });
      }
      const r = tu.resumo || {};
      if (tu.logFechado) return jsonResponse({ ok: true }); // selado pelo servidor: o registro já foi feito
      await gravarLogPdv(fs, lojaId, { ...quem, turnoId, acao: 'FECHAMENTO_TURNO', detalhes: { numeroTurno: tu.numeroTurno || null, esperado: r.dinheiroEsperadoCentavos ?? null, informado: r.informadoDinheiroGavetaCentavos ?? null, diferenca: r.diferencaDinheiroCentavos ?? null, total: r.totalCentavos ?? null, ...(tu.snapshotId ? { snapshotId: String(tu.snapshotId).slice(0, 40) } : {}), ...(tu.resumoFechamento && tu.resumoFechamento.justificativa ? { justificativa: String(tu.resumoFechamento.justificativa).slice(0, 300) } : {}), ...(tu.resumoFechamento ? { retirada: Number(tu.resumoFechamento.retiradaCentavos) || 0 } : {}) } });
      return jsonResponse({ ok: true });
    }

    // ---------- 🍳 Venda do balcão com item de cozinha: manda SÓ esses itens para a tela da cozinha (ticket em cozinha/) ----------
    // Lido do pedido gravado (não do aparelho). Uma vez por venda (repetir não cria outro). Pedido só de bebida etc.: nada vai.
    if (acao === 'ticketCozinha') {
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9]{6,64}$/.test(pedidoId)) throw new ErroPedido('Venda inválida.');
      if (!recursoLiberado(lojaPlano, 'kds')) return jsonResponse({ ok: true, semCozinha: true, ticketId: null });
      const p = await fs.ler(`${base}/pedidos/${pedidoId}`);
      if (!p) throw new ErroPedido('A venda ainda não chegou ao servidor. Tente de novo.', 409);
      if (p.status === 'cancelado') throw new ErroPedido('Esta venda foi cancelada.', 409);
      if (papel !== 'dono' && !gerente && p.operadorId && p.operadorId !== uid) throw new ErroPedido('Esta venda é de outro operador.', 403);
      const cardapio = await fs.ler(`${base}/publico/cardapio_completo`).catch(() => null);
      const produtos = (cardapio && cardapio.produtos) || [], categorias = (cardapio && cardapio.categorias) || [];
      const itens = Array.isArray(p.itens) ? p.itens : [];
      // Varejo (v293): venda de balcão já entregue só vai para a separação se o produto/categoria foi marcado
      // para isso (vaiParaKds true) — antes todo produto ia e a venda concluída virava "Novo" para separar
      const varejo = lojaPlano && lojaPlano.layoutVitrine === 'varejo';
      const daCozinha = itens.filter(i => { const prod = produtos.find(x => x.id === i.produtoId); const cat = categorias.find(x => x && prod && x.id === prod.categoriaId); return varejo ? (prod && prod.vaiParaKds === true) || (cat && cat.vaiParaKds === true && !(prod && prod.vaiParaKds === false)) : vaiParaCozinha(prod, categorias); });
      if (!daCozinha.length) return jsonResponse({ ok: true, ticketId: null, semItens: true });
      const ticketId = `pdv_${pedidoId}`;
      const agora = Date.now();
      const det = (i) => Array.isArray(i.detalhes) ? i.detalhes.map(d => textoLimpo(d, 60)).slice(0, 12)
        : Object.values(i.selecoes || {}).flat().map(x => textoLimpo(typeof x === 'string' ? x : (x && (x.nome || x.label)) || '', 60)).filter(Boolean).slice(0, 12);
      const t = TERMINAL_OK.test(String(p.terminalId || '')) ? p.terminalId : null;
      await fs.criarSeNaoExiste(`${base}/cozinha/${ticketId}`, {
        tipo: 'balcao', origem: 'caixa', pedidoId, numeroPedido: Number(p.numeroPedido) || Number(corpo.numeroPedido) || null,
        terminalId: t, terminalNome: textoLimpo(p.terminalNome || (t ? t.replace(/^CX0*(\d+)$/, 'Cx $1') : 'Balcão'), 30), operadorNome: textoLimpo(p.operadorNome || nome, 40),
        status: 'novo', pronto: false, itensSemCozinha: itens.length - daCozinha.length,
        itens: daCozinha.slice(0, 60).map((i, k) => ({ id: `b${k}`, nome: textoLimpo(i.nome, 80), quantidade: Math.max(1, Math.round(Number(i.quantidade) || 1)), detalhes: det(i), obs: textoLimpo(i.obs, 120) || null })),
        criadoEm: new Date(agora), criadoEmMs: agora });
      return jsonResponse({ ok: true, ticketId });
    }
    // ---------- 🍳 Venda cancelada: avisa a cozinha em vermelho ("CANCELADO — NÃO PREPARAR") ----------
    if (acao === 'cancelarTicketCozinha') {
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9]{6,64}$/.test(pedidoId)) throw new ErroPedido('Venda inválida.');
      const p = await fs.ler(`${base}/pedidos/${pedidoId}`);
      if (!p || p.status !== 'cancelado') throw new ErroPedido('Só avisa a cozinha de venda cancelada.', 409);
      const tickets = await fs.consultarIgual(base, 'cozinha', 'pedidoId', pedidoId, 10).catch(() => []);
      let avisados = 0;
      for (const tk of tickets) {
        if (tk.status === 'servido' || tk.cancelado) continue;
        await fs.atualizar(`${base}/cozinha/${tk.id}`, { cancelado: true, canceladoEm: new Date(), canceladoEmMs: Date.now(), canceladoPorNome: textoLimpo(nome, 40) || null, ciente: false });
        avisados++;
      }
      return jsonResponse({ ok: true, avisados });
    }

    // ---------- 🌙 Fechamento do dia (pedido do dono, 20/12/2026): confere caixas abertos, acertos dos motoboys, equipe a pagar ----------
    // vencida e pedidos em andamento; grava lojas/{id}/fechamentosDia/{dia} (só o servidor grava). Dono e gerente fecham.
    // Caixa aberto sempre impede (feche os caixas primeiro). O resto só passa com o dono (logado ou PIN do dono) e o motivo.
    if (acao === 'statusDia' || acao === 'fecharDia') {
      if (papel !== 'dono' && !gerente) throw new ErroPedido('Só o dono e o gerente fecham o dia.', 403);
      const fuso = (lojaPlano && lojaPlano.fusoHorario) || 'America/Sao_Paulo';
      // O dia da loja vira às 5h (quem fecha de madrugada fecha o dia anterior). Aceita fechar ONTEM (v295):
      // só o dia atual da loja ou o anterior, nunca futuro nem dia antigo solto.
      const diaAtual = diaDaLoja(lojaPlano, new Date(Date.now() - 5 * 3600000));
      const ontem = somarDias(diaAtual, -1);
      const diaPedido = String(corpo.dia || '');
      if (diaPedido && diaPedido !== diaAtual && diaPedido !== ontem) throw new ErroPedido('Só dá para fechar o dia de hoje ou o de ontem (o dia da loja vira às 5h).');
      const dia = diaPedido || diaAtual;
      const ehOntem = dia === ontem;
      const ini = instanteNoFuso(fuso, dia, 5 * 60), fim = ini + 24 * 3600000;
      const [ja, jaOntem, abertos, motoboys, contas, ativos, fechados, concluidosDia] = await Promise.all([
        fs.ler(`${base}/fechamentosDia/${dia}`),
        ehOntem ? Promise.resolve(null) : fs.ler(`${base}/fechamentosDia/${ontem}`).catch(() => null),
        fs.consultarIgual(base, 'turnos', 'status', 'aberto', 30).catch(() => []),
        fs.listar(`${base}/turnosMotoboy`).catch(() => []),
        fs.listar(`${base}/equipeConta`).catch(() => []),
        Promise.all(['novo', 'preparo', 'pronto', 'entrega'].map(st => fs.consultarIgual(base, 'pedidos', 'status', st, 100).catch(() => []))).then(l => l.flat()),
        fs.consultarMaiorIgual(base, 'fechamentos_caixa', 'fechadoEmMs', ini - 30 * 86400000, 1000).catch(() => []),
        fs.consultarEntre(base, 'pedidos', 'entregueEm', new Date(ini), new Date(fim), 1500).catch(() => [])
      ]);
      const nomeCx = (t) => (t.terminalId ? `Caixa ${String(t.terminalId).replace(/^CX0*/, '')}` : 'Caixa da loja');
      const pend = [];
      // Fechar ontem: caixa aberto HOJE não bloqueia; bloqueia o que abriu até ontem e continua aberto
      for (const t of abertos.filter(t => !ehOntem || (msDe(t.abertoEm) && msDe(t.abertoEm) < fim))) pend.push({ tipo: 'caixaAberto', bloqueia: true, texto: `${nomeCx(t)}${t.numeroTurno ? ` (turno #${String(t.numeroTurno).padStart(2, '0')})` : ''} está aberto${t.operadorNome ? ` (${textoLimpo(String(t.operadorNome).split(/\s+/)[0], 30)})` : ''}${turnoEsquecido(lojaPlano, msDe(t.abertoEm)) ? ` · ${turnoEsquecido(lojaPlano, msDe(t.abertoEm))}` : ''}. Feche o caixa antes.` });
      for (const m of ehOntem ? [] : motoboys) {
        if (m.status === 'aguardando_acerto') pend.push({ tipo: 'motoboy', texto: `${textoLimpo(m.nome || 'Motoboy', 40)} encerrou e falta o acerto.` });
        else if (m.status === 'aberto' && (Number(m.fundoTrocoCentavos) || 0) > 0) pend.push({ tipo: 'motoboy', texto: `${textoLimpo(m.nome || 'Motoboy', 40)} ainda está com ${brlDia(m.fundoTrocoCentavos)} de troco e sem acerto.` });
      }
      const hojeLoja = diaDaLoja(lojaPlano);
      for (const c of ehOntem ? [] : contas) {
        const liq = Math.max(0, (Number(c.aPagarCentavos) || 0) - Math.max(0, Number(c.valeCentavos) || 0));
        const venc = liq > 0 ? vencimentoCombinado(lojaPlano, c) : null;
        if (venc && venc <= hojeLoja) pend.push({ tipo: 'equipe', texto: `Pagar ${textoLimpo(c.nome || 'Equipe', 40)}: ${brlDia(liq)} (venceu ${venc.slice(8, 10)}/${venc.slice(5, 7)}).` });
      }
      const ativosDia = ativos.filter(x => !ehOntem || (msDe(x.criadoEm) && msDe(x.criadoEm) < fim));
      if (ativosDia.length) pend.push({ tipo: 'pedidos', texto: `${ativosDia.length} pedido${ativosDia.length > 1 ? 's' : ''} ainda em andamento (novo, em preparo, pronto ou em entrega).` });
      const n = (v) => Math.round(Number(v) || 0);
      const validos = fechamentosValidos(fechados).filter(f => { const ab = n(f.abertoEmMs) || n(f.fechadoEmMs); return ab >= ini && ab < fim; });
      // Venda concluída sem caixa neste dia da loja: alerta aqui e entra em Dinheiro/fluxo (não some)
      const semTurno = resumoVendasSemTurno(concluidosDia.filter(x => x.status === 'concluido' && !x.turnoId));
      if (semTurno.pedidos) pend.push({ tipo: 'semTurno', texto: `${semTurno.pedidos} venda(s) concluída(s) com o caixa fechado, sem turno: ${brlDia(semTurno.faturamentoCentavos)}. Elas já entram em Dinheiro e no fluxo pelo dia em que concluíram; abra o caixa para as próximas caírem num turno.` });
      const totais = { caixas: validos.length, faturamentoCentavos: validos.reduce((a, f) => a + n(f.faturamentoCentavos), 0),
        semTurnoPedidos: semTurno.pedidos, semTurnoCentavos: semTurno.faturamentoCentavos,
        retiradoCentavos: validos.reduce((a, f) => a + n(f.retiradaCentavos), 0), diferencaCentavos: validos.reduce((a, f) => a + n(f.diferencaCentavos), 0),
        comDiferenca: validos.filter(f => n(f.diferencaCentavos) !== 0 || f.divergente).length };
      totais.faturamentoComSemTurnoCentavos = totais.faturamentoCentavos + totais.semTurnoCentavos;
      // Venda depois de fechar o dia: o registro do dia nos relatórios atualiza sozinho; aqui fica o aviso com valores
      let avisoPosFechamento = null;
      if (ja) {
        const depoisST = resumoVendasSemTurno(concluidosDia.filter(x => x.status === 'concluido' && !x.turnoId && msConclusao(x) > n(ja.fechadoEmMs)));
        const caixasDepois = validos.filter(f => n(f.fechadoEmMs) > n(ja.fechadoEmMs));
        const valorDepois = depoisST.faturamentoCentavos + caixasDepois.reduce((a, f) => a + n(f.faturamentoCentavos), 0);
        if (depoisST.pedidos || caixasDepois.length) avisoPosFechamento = { pedidosSemTurno: depoisST.pedidos, caixas: caixasDepois.length, valorCentavos: valorDepois,
          texto: `Depois do fechamento deste dia entraram ${brlDia(valorDepois)} (${[depoisST.pedidos ? `${depoisST.pedidos} venda(s) sem caixa` : '', caixasDepois.length ? `${caixasDepois.length} caixa(s) fechado(s) depois` : ''].filter(Boolean).join(' · ')}). Dinheiro e fluxo já mostram o valor atualizado deste dia.` };
      }
      if (acao === 'statusDia') return jsonResponse({ dia, diaAtual, ontem, ontemFechado: ehOntem ? Boolean(ja) : Boolean(jaOntem), fechado: ja ? { emMs: n(ja.fechadoEmMs), porNome: ja.porNome || null, forcado: Boolean(ja.forcado) } : null, pendencias: pend, totais, avisoPosFechamento });
      if (ja) return jsonResponse({ ok: true, repetido: true, dia, fechado: { emMs: n(ja.fechadoEmMs), porNome: ja.porNome || null }, avisoPosFechamento });
      if (pend.some(x => x.bloqueia)) throw new ErroPedido('Feche os caixas abertos antes de fechar o dia.', 409, { codigo: 'caixaAberto', pendencias: pend });
      let forcado = false, motivo = null, autorizadoPor = papel === 'dono' ? 'dono' : null;
      if (pend.length) {
        if (!corpo.forcar) throw new ErroPedido('Ainda tem pendências do dia. Resolva ou feche mesmo assim com o dono.', 409, { codigo: 'pendencias', pendencias: pend });
        motivo = textoLimpo(corpo.motivo, 200);
        if (motivo.length < 5) throw new ErroPedido('Explique por que vai fechar o dia com pendências.', 400, { codigo: 'motivo', pendencias: pend });
        if (papel !== 'dono') {
          if (await pinBloqueadoFs(fs, lojaId, uid)) throw new ErroPedido('Muitas tentativas erradas. Aguarde 10 minutos ou chame o dono.', 429);
          const r = await conferirPinSupervisorFs(fs, lojaId, uid, corpo.pin);
          const ok = Boolean(r.ok && r.por === 'dono');
          try { await gravarLogPdv(fs, lojaId, { acao: 'PIN', operadorId: uid, papel, detalhes: { motivo: 'fechar o dia com pendências', autorizado: ok } }); } catch (_) {}
          if (!ok) { await anotarErroPinFs(fs, lojaId, uid); throw new ErroPedido(r.semPin ? 'O dono ainda não criou o PIN (⚙ Configurações → 🔐 PIN do dono).' : 'Fechar o dia com pendências precisa do PIN do dono.', 403, { codigo: 'pinDono', pendencias: pend }); }
          autorizadoPor = 'pin';
        }
        forcado = true;
      }
      const dados = { dia, fechadoEm: new Date(), fechadoEmMs: Date.now(), por: uid, porNome: textoLimpo(nome, 40) || null, papel, totais,
        pendencias: pend.slice(0, 30).map(x => ({ tipo: x.tipo, texto: x.texto })), forcado, ...(motivo ? { motivo } : {}), ...(autorizadoPor ? { autorizadoPor } : {}) };
      if (!(await fs.criarSeNaoExiste(`${base}/fechamentosDia/${dia}`, dados))) return jsonResponse({ ok: true, repetido: true, dia });
      await gravarLogPdv(fs, lojaId, { ...quem, acao: 'FECHAMENTO_DIA', autorizadoPor, detalhes: { dia, ...totais, pendencias: pend.length, forcado, ...(autorizadoPor === 'pin' ? { comPinDono: true } : {}), ...(motivo ? { motivo } : {}) } });
      return jsonResponse({ ok: true, dia, totais, forcado });
    }

    // ---------- Contagem cega blindada: grava a contagem confirmada ANTES de o app mostrar quanto deveria ter ----------
    // Só o servidor grava (turno.contagensFechamento). O selarFechamento compara o valor final com a primeira contagem desta versão.
    if (acao === 'registrarContagem') {
      const turnoId = String(corpo.turnoId || '');
      if (!/^[A-Za-z0-9]{6,40}$/.test(turnoId)) throw new ErroPedido('Turno inválido.');
      const contado = Math.round(Number(corpo.contadoCentavos));
      if (!Number.isInteger(contado) || contado < 0 || contado > 100000000) throw new ErroPedido('Valor contado inválido.');
      const tu = await fs.ler(`${base}/turnos/${turnoId}`);
      if (!tu || tu.status !== 'aberto') throw new ErroPedido('Este turno não está aberto.', 409);
      const versao = (Number(tu.versao) || 0) + 1;
      const lista = Array.isArray(tu.contagensFechamento) ? tu.contagensFechamento : [];
      if (lista.length >= 40) throw new ErroPedido('Muitas contagens neste turno. Chame o supervisor.', 409);
      const daVersao = lista.filter(c => c && Number(c.versao) === versao);
      // 💳 Cartão e Pix contados às cegas (soma das maquininhas e Pix recebido), quando a loja pede
      const opc = (v) => { if (v === undefined || v === null || v === '') return null; const n = Math.round(Number(v)); if (!Number.isInteger(n) || n < 0 || n > 100000000) throw new ErroPedido('Valor contado inválido.'); return n; };
      const cartao = opc(corpo.cartaoCentavos), pix = opc(corpo.pixCentavos);
      const item = { contadoCentavos: contado, versao, emMs: Date.now(), por: uid, porNome: textoLimpo(nome, 40) || null, tentativas: Math.min(9, Math.max(1, Math.round(Number(corpo.tentativas) || 1))),
        ...(cartao !== null ? { cartaoCentavos: cartao } : {}), ...(pix !== null ? { pixCentavos: pix } : {}) };
      await fs.adicionarNaLista(`${base}/turnos/${turnoId}`, 'contagensFechamento', [item]);
      if (daVersao.length && Math.round(Number(daVersao[0].contadoCentavos) || 0) !== contado) {
        await gravarLogPdv(fs, lojaId, { ...quem, terminalId: tu.terminalId || corpo.terminalId, turnoId, acao: 'CONTAGEM_REFEITA', detalhes: {
          numeroTurno: tu.numeroTurno || null, primeira: Math.round(Number(daVersao[0].contadoCentavos) || 0), nova: contado, contagens: daVersao.length + 1 } });
      }
      return jsonResponse({ ok: true, primeira: daVersao.length === 0 });
    }

    // ---------- Selar o fechamento: snapshot imutável em fechamentos_caixa/{turnoId}_v{versao} (repetir o envio não duplica) ----------
    if (acao === 'selarFechamento') {
      const turnoId = String(corpo.turnoId || '');
      if (!/^[A-Za-z0-9]{6,40}$/.test(turnoId)) throw new ErroPedido('Turno inválido.');
      const tu = await fs.ler(`${base}/turnos/${turnoId}`);
      if (!tu) throw new ErroPedido('Turno não encontrado.', 404);
      const s = snapshotLimpo(corpo.snapshot || {}) || {};
      const versao = (Number(tu.versao) || 0) + (tu.status === 'fechado' ? 0 : 1);
      const chave = `${turnoId}_v${versao}`;
      if (tu.status === 'fechado') {
        if (tu.chaveFechamento === chave && Number(s.versao) === versao) return jsonResponse({ ok: true, chave, repetido: true });
        throw new ErroPedido('Este turno já foi fechado.', 409);
      }
      if (Number(s.versao) !== versao) throw new ErroPedido('O fechamento mudou em outro aparelho. Feche esta tela e comece de novo.', 409);
      // 🔒 Dono e gerente podem fechar o caixa de outra pessoa a qualquer hora (pedido do dono, 20/12/2026: não travar a operação).
      // Fica marcado na Auditoria quem fechou no lugar do operador e há quanto tempo o caixa estava sem movimento.
      let porOutro = null;
      if ((papel === 'dono' || gerente) && operadorDoTurno(tu) && operadorDoTurno(tu) !== uid && tu.reaberto !== true) {
        const a = await atividadeDoTurno(fs, base, tu, turnoId).catch(() => ({ paradoMs: null }));
        porOutro = { fechouPorOutro: true, operadorDoCaixa: textoLimpo(tu.operadorNome || '', 40) || null, paradoMin: a.paradoMs === null ? null : Math.floor(a.paradoMs / 60000) };
      }
      let financeiro = snapshotLimpo(corpo.financeiro || null);
      // Número OFICIAL do fechamento (v295): recalculado pelo servidor a partir dos pedidos/movimentos gravados.
      // O snapshot do aparelho fica guardado à parte (snapshotAparelho) só para conferir a divergência.
      let conferenciaServidor = null;
      let pedidosDoTurno = [];
      try {
        const [doTurno, deFora, cardapio] = await Promise.all([
          fs.consultarIgual(base, 'pedidos', 'turnoId', turnoId, 2000),
          fs.consultarIgual(base, 'pedidos', 'estornoNoTurnoId', turnoId, 500),
          fs.ler(`${base}/publico/cardapio_completo`).catch(() => null)
        ]);
        pedidosDoTurno = doTurno;
        const srv = conferirCaixaServidor(doTurno, deFora, tu, cardapio);
        const diferencas = diferencasFechamento(s, srv);
        // A3: venda abaixo do preço do cardápio só passa com a autorização do PIN (tipo "preco") daquele pedido,
        // ou se quem vendeu foi o dono. Sem isso o fechamento fica divergente.
        const semPin = await precosSemAutorizacao(fs, base, srv.avisos, doTurno, tu);
        if (semPin.length) diferencas.push({ campo: 'precoAbaixoSemPin', esperado: 0, servidor: semPin.length, pedidos: semPin.slice(0, 10) });
        conferenciaServidor = { ...srv, diferencas, divergente: diferencas.length > 0, avisosPreco: srv.avisos.length, precoSemPin: semPin.length, conferidoEmMs: Date.now() };
      } catch (e) { console.error('selarFechamento conferencia', e && e.message); throw new ErroPedido('Não deu para conferir o fechamento no servidor agora. Confira a internet e tente selar de novo: nada foi fechado.', 503); }
      const srv = conferenciaServidor;
      // 🔐 PIN no fechamento (pedido do dono, 19/12/2026): quem está fechando confirma com o PRÓPRIO PIN (o PIN rápido do caixa,
      // segredos/pinOp_{uid}); se a gaveta não bateu (pela conta do app OU pela do servidor), o PIN do supervisor também é obrigatório.
      // O dono logado não precisa de nenhum dos dois. Os dois PINs são conferidos ANTES de gravar qualquer coisa.
      const contadoGaveta = Math.round(Number(s.contadoCentavos) || 0);
      // Contagem cega blindada: vale a PRIMEIRA contagem confirmada desta versão (gravada pelo servidor antes de o app mostrar o esperado).
      // Fechar com outro valor (ou sem contagem registrada) conta como "não bateu" e fica nas diferenças do fechamento.
      const contagensVersao = (Array.isArray(tu.contagensFechamento) ? tu.contagensFechamento : []).filter(c => c && Number(c.versao) === versao);
      const primeiraContagem = contagensVersao.length ? Math.round(Number(contagensVersao[0].contadoCentavos) || 0) : null;
      const contagemMudou = primeiraContagem === null || primeiraContagem !== contadoGaveta;
      if (contagemMudou) {
        if (!conferenciaServidor || !Array.isArray(conferenciaServidor.diferencas)) conferenciaServidor = { ...(conferenciaServidor || {}), diferencas: [] };
        conferenciaServidor.diferencas.push({ campo: 'contagemMudou', primeiraCentavos: primeiraContagem, finalCentavos: contadoGaveta, contagens: contagensVersao.length });
        conferenciaServidor.divergente = true;
        conferenciaServidor.contagemMudou = true;
      }
      // ⚖️ Tolerância do dono (⚙ Caixa e taxas, 0 a R$ 50,00; padrão 0): diferença até esse valor fecha só com o PIN de quem fecha
      // (fica anotada). Não vale para a contagem trocada: isso sempre pede o supervisor.
      const tolerancia = toleranciaCaixa(lojaPlano);
      const fora = (a, b) => Math.abs(Math.round(Number(a) || 0) - Math.round(Number(b) || 0)) > tolerancia;
      const srvEsperado = conferenciaServidor && Number.isFinite(conferenciaServidor.esperadoCentavos) ? conferenciaServidor.esperadoCentavos : null;
      const dinheiroFora = Math.abs(Math.round(Number(s.diferencaCentavos) || 0)) > tolerancia || fora(contadoGaveta, s.esperadoCentavos) || (srvEsperado !== null && fora(contadoGaveta, srvEsperado));
      // 💳 Cartão e Pix: a 1ª contagem desta versão (às cegas) contra a conta do servidor (cartão na maquininha e Pix do balcão)
      const primeira = contagensVersao[0] || null;
      const canaisSrv = conferenciaServidor && conferenciaServidor.canais && conferenciaServidor.canais.presencial;
      const contagemEsperadoSrv = { cartao: conferenciaServidor.contagemCartaoEsperadoCentavos, pix: conferenciaServidor.contagemPixEsperadoCentavos };
      const conferidos = {};
      for (const [k, campo] of [['cartao', 'cartaoCentavos'], ['pix', 'pixCentavos']]) {
        if (!primeira || !Number.isInteger(primeira[campo])) continue;
        const esperadoK = Number.isFinite(contagemEsperadoSrv[k]) ? Math.round(contagemEsperadoSrv[k]) : canaisSrv ? Math.round(Number(canaisSrv[k]) || 0) : Math.round(Number(s.canais && s.canais.presencial && s.canais.presencial[k]) || 0);
        const dif = primeira[campo] - esperadoK;
        conferidos[k] = { contadoCentavos: primeira[campo], esperadoCentavos: esperadoK, diferencaCentavos: dif, fora: Math.abs(dif) > tolerancia };
        if (dif !== 0) {
          if (!conferenciaServidor || !Array.isArray(conferenciaServidor.diferencas)) conferenciaServidor = { ...(conferenciaServidor || {}), diferencas: [] };
          conferenciaServidor.diferencas.push({ campo: k === 'cartao' ? 'cartaoContado' : 'pixContado', contadoCentavos: primeira[campo], servidorCentavos: esperadoK, dentroTolerancia: Math.abs(dif) <= tolerancia });
          if (Math.abs(dif) > tolerancia) conferenciaServidor.divergente = true;
        }
      }
      const cartaoPixFora = Object.values(conferidos).some(c => c.fora);
      // Divergência app x servidor acima da tolerância: supervisor obrigatório e marca no mural/Exceções (divergente)
      const difServidor = (conferenciaServidor.diferencas || []).filter(d => d.campo === 'precoAbaixoSemPin'
        || (Number.isFinite(d.appCentavos) && Math.abs(d.appCentavos - d.servidorCentavos) > tolerancia));
      const servidorFora = difServidor.length > 0;
      conferenciaServidor.divergente = Boolean(contagemMudou || cartaoPixFora || servidorFora);
      const naoBateu = contagemMudou || dinheiroFora || cartaoPixFora || servidorFora;
      const difDinheiro = srvEsperado !== null ? contadoGaveta - srvEsperado : Math.round(Number(s.diferencaCentavos) || 0);
      const dentroTolerancia = !naoBateu && (difDinheiro !== 0 || Object.values(conferidos).some(c => c.diferencaCentavos !== 0))
        ? { toleranciaCentavos: tolerancia, dinheiroCentavos: difDinheiro, ...(conferidos.cartao ? { cartaoCentavos: conferidos.cartao.diferencaCentavos } : {}), ...(conferidos.pix ? { pixCentavos: conferidos.pix.diferencaCentavos } : {}) } : null;
      const avisoCartaoPix = !contagemMudou && !dinheiroFora && cartaoPixFora
        ? `${Object.entries(conferidos).filter(([, c]) => c.fora).map(([k]) => (k === 'cartao' ? 'O cartão' : 'O Pix')).join(' e ')} não bateu com o sistema: o PIN do supervisor é obrigatório para fechar.` : null;
      const avisoServidor = !contagemMudou && servidorFora
        ? `A conta deste aparelho não bateu com a do servidor (servidor: faturamento ${(srv.faturamentoCentavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}). Vale o número do servidor. O PIN do supervisor é obrigatório para fechar.` : null;
      const maiorDiferenca = Math.max(Math.abs(difDinheiro), ...Object.values(conferidos).map(c => Math.abs(c.diferencaCentavos)),
        ...difServidor.map(d => Math.abs((d.appCentavos || 0) - (d.servidorCentavos || 0))),
        contagemMudou && primeiraContagem !== null ? Math.abs(contadoGaveta - primeiraContagem) : 0);
      const pinFechamento = await conferirPinsFechamento(fs, lojaId, uid, papel, { pinCaixa: corpo.pinCaixa, pinSupervisor: corpo.pinSupervisor, naoBateu, quem, turnoId, diferencaCentavos: maiorDiferenca,
        avisoSupervisor: contagemMudou ? (primeiraContagem === null ? 'A contagem da gaveta não foi registrada: o PIN do supervisor é obrigatório para fechar.'
          : `O valor é diferente da primeira contagem (${(primeiraContagem / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}): o PIN do supervisor é obrigatório para fechar.`) : (avisoServidor || avisoCartaoPix) });
      if (contagemMudou) pinFechamento.contagemMudou = { primeiraCentavos: primeiraContagem, finalCentavos: contadoGaveta, contagens: contagensVersao.length };
      if (Object.keys(conferidos).length) pinFechamento.contagemCartaoPix = conferidos;
      if (dentroTolerancia) pinFechamento.dentroTolerancia = dentroTolerancia;
      const fundoMantido = Math.min(Math.max(0, Math.round(Number(s.fundoMantidoCentavos) || 0)), Math.max(0, contadoGaveta));
      const publico = semGerencial({ ...s, chave, versao,
        // Oficiais (servidor): substituem os números do aparelho em todos os relatórios
        faturamentoCentavos: srv.faturamentoCentavos, canais: srv.canais, quantidade: srv.quantidade,
        ticketMedioCentavos: srv.ticketMedioCentavos, cancelados: srv.cancelados, pedidosComOcorrencia: srv.ocorrencias,
        entregas: srv.entregas, retiradas: srv.retiradas, pedidosSite: srv.pedidosSite, pedidosBalcao: srv.pedidosBalcao,
        consumoInternoCentavos: srv.consumoInternoCentavos, taxaServicoCentavos: srv.taxaServicoCentavos,
        despesasCentavos: srv.despesasCentavos, sangriasCentavos: srv.sangriasCentavos, suprimentosCentavos: srv.suprimentosCentavos,
        pagamentosEquipeCentavos: srv.pagamentosEquipeCentavos, trocoTransitoCentavos: srv.trocoTransitoCentavos,
        esperadoCentavos: srv.esperadoCentavos, diferencaCentavos: contadoGaveta - srv.esperadoCentavos,
        fundoInicialCentavos: Math.round(Number(tu.fundoTrocoCentavos) || 0), fundoMantidoCentavos: fundoMantido,
        retiradaCentavos: Math.max(0, contadoGaveta - fundoMantido),
        abertoEmMs: msDe(tu.abertoEm) || s.abertoEmMs || null, terminalId: tu.terminalId || s.terminalId || null,
        numeroTurno: tu.numeroTurno || s.numeroTurno || null, topProdutos: srv.topProdutos,
        emAndamentoForaCentavos: srv.emAndamento.totalCentavos, emAndamentoForaQtd: srv.emAndamento.pedidos,
        pedidosEmAndamento: srv.emAndamento.lista, oficialServidor: true,
        snapshotAparelho: { faturamentoCentavos: Math.round(Number(s.faturamentoCentavos) || 0), esperadoCentavos: Math.round(Number(s.esperadoCentavos) || 0),
          diferencaCentavos: Math.round(Number(s.diferencaCentavos) || 0), canais: s.canais || null, quantidade: Math.round(Number(s.quantidade) || 0) } });
      if (financeiro) financeiro = { ...financeiro, faturamentoCentavos: srv.faturamentoCentavos, despesasCentavos: srv.despesasCentavos,
        saldoLiquidoCentavos: srv.faturamentoCentavos - (Number(financeiro.corridasCentavos) || 0) - (Number(financeiro.diariasBonusCentavos) || 0)
          - srv.despesasCentavos - (Number(financeiro.taxasCentavos) || 0) };
      await fs.criarSeNaoExiste(`${base}/fechamentos_caixa/${chave}`, {
        ...publico, ...(financeiro ? { financeiro } : {}), conferenciaServidor, divergente: Boolean(conferenciaServidor && conferenciaServidor.divergente), turnoId, lojaId, status: 'selado',
        terminalId: publico.terminalId || tu.terminalId || null, numeroTurno: publico.numeroTurno || tu.numeroTurno || null,
        fechadoEm: new Date(), fechadoEmMs: Date.now(), fechadoPor: uid, fechadoPorNome: nome, papel, ...pinFechamento
      });
      const resumo = semGerencial(snapshotLimpo(corpo.resumo || {}) || {});
      Object.assign(resumo, { totalCentavos: srv.faturamentoCentavos, canais: srv.canais, quantidade: srv.quantidade,
        dinheiroEsperadoCentavos: srv.esperadoCentavos, diferencaDinheiroCentavos: contadoGaveta - srv.esperadoCentavos,
        emAndamentoCentavos: srv.emAndamento.totalCentavos, emAndamentoQtd: srv.emAndamento.pedidos, oficialServidor: true });
      await fs.atualizar(`${base}/turnos/${turnoId}`, {
        status: 'fechado', fechadoEm: new Date(), fechadoPor: uid, resumo, resumoFechamento: publico,
        snapshotId: textoLimpo(s.snapshotId, 40) || chave, versao, chaveFechamento: chave,
        fundoMantidoCentavos: fundoMantido, logFechado: true, ...pinFechamento
      });
      // Pedido em andamento passa de verdade para o próximo turno (v295): sai deste turno selado sem entrar
      // no faturamento; o próximo turno adota e o faturamento entra quando concluir (sem dobrar o já pago).
      const pendentesPassar = pedidosDoTurno.filter(x => STATUS_EM_ANDAMENTO.includes(x.status));
      if (pendentesPassar.length) {
        const agoraPassar = new Date();
        await fs.atualizarVarios(pendentesPassar.map(x => { const ja = jaContadoAoPassar(x); return { caminho: `${base}/pedidos/${x.id}`,
          dados: { turnoId: null, turnoOriginalId: x.turnoOriginalId || turnoId, pendenciaProximoTurnoEm: agoraPassar,
            pagamentoJaContado: ja, dinheiroJaNaGavetaCentavos: ja.dinheiro } }; })).catch(err => console.error('passar pendencias selar', err && err.message));
      }
      // Bastão (fundo que fica na gaveta) gravado pelo servidor: reabrir e refechar atualiza, não fica fundo velho
      await fs.gravarJuntos([{ caminho: `${base}/turnos/bastao_${tu.terminalId || 'painel'}`, dados: { bastao: true, fundoMantidoCentavos: fundoMantido, turnoId, snapshotId: textoLimpo(s.snapshotId, 40) || chave, emMs: Date.now() } }]).catch(() => {});
      if (tu.terminalId && TERMINAL_OK.test(tu.terminalId)) {
        const t = await fs.ler(`${base}/terminais/${tu.terminalId}`);
        if (t && t.turnoAtivoId === turnoId) await fs.incrementar(`${base}/terminais/${tu.terminalId}`, {}, { turnoAtivoId: null, operadorAtivoId: null, operadorAtivoNome: null });
      }
      await gravarLogPdv(fs, lojaId, { ...quem, terminalId: tu.terminalId || corpo.terminalId, turnoId, acao: 'FECHAMENTO_TURNO', autorizadoPor: pinFechamento.diferencaAutorizadaPor || null, detalhes: {
        pinCaixa: pinFechamento.pinCaixa, naoBateu: pinFechamento.naoBateu, ...(porOutro || {}),
        ...(pinFechamento.supervisorGerenteNome ? { supervisorGerente: pinFechamento.supervisorGerenteNome } : {}),
        ...(pinFechamento.dentroTolerancia ? { dentroTolerancia: pinFechamento.dentroTolerancia } : {}),
        numeroTurno: tu.numeroTurno || null, versao, snapshotId: textoLimpo(s.snapshotId, 40), esperado: srv.esperadoCentavos,
        informado: contadoGaveta, diferenca: contadoGaveta - srv.esperadoCentavos, total: srv.faturamentoCentavos,
        ...(srv.emAndamento.pedidos ? { emAndamentoFora: srv.emAndamento } : {}),
        retirada: Math.max(0, contadoGaveta - fundoMantido), ...(s.justificativa ? { justificativa: textoLimpo(s.justificativa, 300) } : {}),
        ...(conferenciaServidor && conferenciaServidor.divergente ? { divergente: true, diferencas: conferenciaServidor.diferencas.slice(0, 6) } : {}),
        ...(conferenciaServidor && conferenciaServidor.avisosPreco ? { avisosPreco: conferenciaServidor.avisosPreco } : {}) } });
      return jsonResponse({ ok: true, chave, divergente: Boolean(conferenciaServidor.divergente), avisosPreco: conferenciaServidor.avisosPreco || 0,
        oficial: { faturamentoCentavos: srv.faturamentoCentavos, esperadoCentavos: srv.esperadoCentavos, diferencaCentavos: contadoGaveta - srv.esperadoCentavos,
          emAndamentoQtd: srv.emAndamento.pedidos, emAndamentoCentavos: srv.emAndamento.totalCentavos } });
    }

    // ---------- Reabrir um fechamento (v1 → v2): PIN do supervisor + motivo. O v1 fica guardado como "reaberto". ----------
    if (acao === 'reabrirTurno') {
      const turnoId = String(corpo.turnoId || '');
      if (!/^[A-Za-z0-9]{6,40}$/.test(turnoId)) throw new ErroPedido('Turno inválido.');
      const motivo = textoLimpo(corpo.motivo, 200);
      if (motivo.length < 5) throw new ErroPedido('Escreva o motivo da reabertura.');
      const tu = await fs.ler(`${base}/turnos/${turnoId}`);
      if (!tu || tu.status !== 'fechado') throw new ErroPedido('Só dá para reabrir um turno que está fechado.', 409);
      const autorizado = await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin, 'reabrir um fechamento de caixa', quem);
      const versaoAnterior = Number(tu.versao) || 1;
      const chave = tu.chaveFechamento || `${turnoId}_v${versaoAnterior}`;
      if (await fs.ler(`${base}/fechamentos_caixa/${chave}`)) {
        await fs.atualizar(`${base}/fechamentos_caixa/${chave}`, { status: 'reaberto', reabertoEm: new Date(), reabertoEmMs: Date.now(), reabertoPor: uid, reabertoPorNome: nome, motivoReabertura: motivo });
      }
      await fs.atualizar(`${base}/turnos/${turnoId}`, { status: 'aberto', versao: versaoAnterior, reaberto: true, reabertoEm: new Date(), reabertoPor: uid, motivoReabertura: motivo, snapshotIdAnterior: tu.snapshotId || null, logFechado: false });
      await gravarLogPdv(fs, lojaId, { ...quem, terminalId: tu.terminalId || null, turnoId, autorizadoPor: autorizado, acao: 'REABERTURA_TURNO', detalhes: { numeroTurno: tu.numeroTurno || null, versaoAnterior, snapshotId: tu.snapshotId || null, motivo } });
      return jsonResponse({ ok: true, versaoNova: versaoAnterior + 1, turno: { turnoId, terminalId: tu.terminalId || null, numeroTurno: tu.numeroTurno || null, operadorNome: tu.operadorNome || null, fundoTrocoCentavos: Number(tu.fundoTrocoCentavos) || 0, abertoEmMs: tu.abertoEm ? Date.parse(tu.abertoEm) || null : null } });
    }

    // ---------- Corrigir a forma de pagamento de um pedido (turno ainda aberto), com PIN e registro na auditoria ----------
    if (acao === 'trocarPagamento') {
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9_-]{6,60}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
      const nova = String(corpo.forma || '');
      if (!['dinheiro', 'cartao', 'pix'].includes(nova)) throw new ErroPedido('Escolha a forma de pagamento.');
      const motivo = textoLimpo(corpo.motivo, 200);
      if (motivo.length < 5) throw new ErroPedido('Escreva o motivo da correção.');
      const p = await fs.ler(`${base}/pedidos/${pedidoId}`);
      if (!p) throw new ErroPedido('Pedido não encontrado.', 404);
      const tu = p.turnoId ? await fs.ler(`${base}/turnos/${p.turnoId}`) : null;
      if (!tu || tu.status !== 'aberto') throw new ErroPedido('Só dá para corrigir pedidos de um turno que ainda está aberto.', 409);
      if (['cancelado', 'aguardando_pagamento'].includes(p.status)) throw new ErroPedido('Este pedido não pode ser alterado.', 409);
      const de = String(p.formaPagamento || '');
      if (p.pagamentoStatus === 'aprovado' && ['pix', 'cartao', 'credito', 'debito'].includes(de)) throw new ErroPedido('Pagamento online não pode ser trocado.', 409);
      if (Array.isArray(p.pagamentos) && p.pagamentos.length > 1) throw new ErroPedido('Pagamento dividido não pode ser trocado aqui.', 409);
      if (p.acertoId) throw new ErroPedido('Este pedido já entrou no acerto do motoboy.', 409);
      if (!['dinheiro', 'cartao', 'cartao_entrega', 'debito', 'credito', 'pix'].includes(de)) throw new ErroPedido('Esta forma de pagamento não pode ser trocada aqui.', 409);
      const igual = (de === nova) || (nova === 'cartao' && ['cartao', 'cartao_entrega', 'debito', 'credito'].includes(de));
      if (igual) throw new ErroPedido('O pedido já está nessa forma de pagamento.');
      const autorizado = (papel !== 'dono' && corpo.autorizacaoId && await usarAutorizacao(fs, lojaId, corpo.autorizacaoId, uid, 'pagamento', pedidoId))
        ? 'pin' : await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin, 'trocar a forma de pagamento de um pedido', quem);
      const dados = { formaPagamento: nova, formaPagamentoAntes: de || null, atualizadoEm: new Date() };
      if (Array.isArray(p.pagamentos) && p.pagamentos.length === 1) dados.pagamentos = [{ ...p.pagamentos[0], forma: nova }];
      await fs.atualizar(`${base}/pedidos/${pedidoId}`, dados);
      try { await fs.adicionarNaLista(`${base}/pedidos/${pedidoId}`, 'trocasPagamento', [{ de, para: nova, por: uid, porNome: nome, motivo, em: new Date() }]); } catch (_) {}
      await gravarLogPdv(fs, lojaId, { ...quem, turnoId: p.turnoId, autorizadoPor: autorizado, acao: 'AJUSTE_PAGAMENTO', detalhes: { pedido: p.numeroPedido || pedidoId.slice(0, 8), de, para: nova, valor: Number(p.totalCentavos) || 0, motivo } });
      return jsonResponse({ ok: true });
    }

    // ---------- 📊 Relatórios → 💰 Dinheiro: quanto entrou por dia (mês) ou por mês (ano), lido dos fechamentos selados ----------
    // ---------- M1: relatório de exceções (tudo o que saiu da regra num período) + B5: Pix a devolver ----------

    // 💸 v295-B: sangria/despesa/suprimento SÓ pelo servidor, com PIN do supervisor (dono logado não digita).
    // A autorização fica gravada no movimento (autorizadoPor/autorizacaoId): vale mesmo se as regras do
    // Firestore ainda não foram publicadas. Lançamento direto antigo continua na conta, mas marcado nas Exceções/mural.
    if (acao === 'lancarMovimento') {
      const turnoId = String(corpo.turnoId || '');
      if (!/^[A-Za-z0-9]{6,40}$/.test(turnoId)) throw new ErroPedido('Caixa inválido. Abra o caixa e tente de novo.');
      const tipo = String(corpo.tipo || '');
      if (!['sangria', 'despesa', 'suprimento', 'entrada_manual', 'saida_manual'].includes(tipo)) throw new ErroPedido('Tipo de lançamento inválido.');
      const valor = Math.round(Number(corpo.valorCentavos) || 0);
      if (!(valor > 0) || valor > 10000000) throw new ErroPedido('Valor inválido (até R$ 100.000,00).');
      const descricao = textoLimpo(corpo.descricao, 80);
      if (descricao.length < 3) throw new ErroPedido('Escreva o que foi (ex.: levado para o cofre).');
      const origem = tipo === 'despesa' ? (corpo.origem === 'conta_pix' ? 'conta_pix' : 'gaveta') : null;
      const daGaveta = true; // despesa da conta/Pix também pede PIN: mexe no lucro da loja
      const tu = await fs.ler(`${base}/turnos/${turnoId}`);
      if (!tu || tu.status !== 'aberto') throw new ErroPedido('Este caixa não está aberto. Abra o caixa para lançar.', 409);
      if (tu.operadorId && tu.operadorId !== uid && papel !== 'dono' && !gerente) throw new ErroPedido('Este caixa está no turno de outro operador. Só ele, o gerente ou o dono lançam aqui.', 403);
      // Reforço de troco no meio da venda: quem está no caixa lança sem PIN, mas fica gravado e na auditoria
      const reforcoVenda = tipo === 'suprimento' && corpo.reforcoVenda === true;
      let autorizadoPor = papel === 'dono' ? 'dono' : null, autorizacaoId = null;
      if (daGaveta && papel !== 'dono' && !reforcoVenda) {
        if (corpo.pin) autorizadoPor = await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin,
          tipo === 'sangria' ? 'tirar dinheiro do caixa (sangria)' : tipo === 'suprimento' ? 'colocar dinheiro no caixa (suprimento)' : 'pagar uma despesa com o dinheiro do caixa', quem);
        else if (corpo.autorizacaoId && /^[a-f0-9]{24}$/.test(String(corpo.autorizacaoId))) {
          const caminhoAut = `${base}/autorizacoes/${corpo.autorizacaoId}`;
          const aut = await fs.ler(caminhoAut);
          const expira = aut && (aut.expiraEm instanceof Date ? aut.expiraEm.getTime() : Date.parse(aut.expiraEm));
          if (!aut || aut.por !== uid || aut.tipo !== 'movimento' || aut.usadaEm || !(expira > Date.now()) || Math.round(Number(aut.valorCentavos) || 0) < valor) {
            throw new ErroPedido('PIN do supervisor necessário para este lançamento. Peça ao supervisor digitar o PIN.', 403);
          }
          await fs.atualizar(caminhoAut, { usadaEm: new Date() });
          autorizadoPor = 'pin'; autorizacaoId = String(corpo.autorizacaoId);
        } else throw new ErroPedido('PIN do supervisor necessário para este lançamento. Peça ao supervisor digitar o PIN.', 403);
      }
      const manual = tipo === 'entrada_manual' || tipo === 'saida_manual';
      if (manual && papel !== 'dono' && !gerente) throw new ErroPedido('Só o dono e o gerente lançam entrada ou saída manual no Fluxo.', 403);
      const movimento = { tipo, valorCentavos: valor, descricao, em: new Date(), por: uid, porNome: textoLimpo(nome, 60) || null,
        ...(manual ? { categoria: textoLimpo(corpo.categoria, 40) || (tipo === 'entrada_manual' ? 'Entrada manual' : 'Saída manual'),
          meio: ['pix', 'cartao', 'dinheiro', 'banco', 'outro'].includes(corpo.meio) ? corpo.meio : 'dinheiro' } : {}),
        ...(origem ? { origem } : {}), ...(autorizadoPor ? { autorizadoPor } : {}), ...(autorizacaoId ? { autorizacaoId } : {}),
        ...(reforcoVenda && papel !== 'dono' ? { reforcoVenda: true } : {}) };
      await fs.adicionarNaLista(`${base}/turnos/${turnoId}`, 'movimentos', [{ ...movimento, id: crypto.randomUUID() }]);
      await gravarLogPdv(fs, lojaId, { ...quem, turnoId, terminalId: tu.terminalId || corpo.terminalId,
        acao: tipo === 'sangria' ? 'SANGRIA' : tipo === 'suprimento' ? 'SUPRIMENTO' : 'DESPESA', autorizadoPor,
        detalhes: { valorCentavos: valor, descricao, ...(origem ? { origem } : {}), ...(reforcoVenda ? { reforcoVenda: true } : {}) } }).catch(() => {});
      return jsonResponse({ ok: true, movimento: { ...movimento, em: movimento.em.toISOString() } });
    }

    // 🧾 v295-B: conferir a venda do balcão no servidor (prévia antes de gravar, ou carimbo depois da fila offline)
    if (acao === 'conferirVenda') {
      const cardapio = await fs.ler(`${base}/publico/cardapio_completo`).catch(() => null);
      if (corpo.pedidoId) {
        const pedidoId = String(corpo.pedidoId);
        if (!/^[A-Za-z0-9_-]{6,64}$/.test(pedidoId)) throw new ErroPedido('Venda inválida.');
        const caminho = `${base}/pedidos/${pedidoId}`;
        const pedido = await fs.ler(caminho);
        if (!pedido) throw new ErroPedido('Venda não encontrada.', 404);
        const conf = conferirVendaBalcao(pedido, cardapio);
        if (lojaPlano && lojaPlano.donoUid && pedido.operadorId === lojaPlano.donoUid) {
          conf.divergencias = conf.divergencias.filter(d => d.tipo !== 'preco_abaixo');
          conf.ok = !conf.divergencias.length;
        }
        await fs.atualizar(caminho, { conferenciaVenda: { ok: conf.ok, divergencias: conf.divergencias.slice(0, 10), naoConferido: conf.naoConferido, em: new Date() } });
        if (!conf.ok) await gravarLogPdv(fs, lojaId, { ...quem, turnoId: pedido.turnoId || corpo.turnoId, acao: 'VENDA_DIVERGENTE',
          detalhes: { pedidoId, pedido: String(pedido.numeroPedido || ''), totalCentavos: Number(pedido.totalCentavos) || 0, divergencias: conf.divergencias.map(d => d.tipo) } }).catch(() => {});
        return jsonResponse({ ok: conf.ok, divergencias: conf.divergencias, naoConferido: conf.naoConferido });
      }
      const dados = corpo.dados && typeof corpo.dados === 'object' ? corpo.dados : null;
      if (!dados) throw new ErroPedido('Dados da venda inválidos.');
      const conf = conferirVendaBalcao(dados, cardapio);
      if (papel === 'dono') { conf.divergencias = conf.divergencias.filter(d => d.tipo !== 'preco_abaixo'); conf.ok = !conf.divergencias.length; }
      return jsonResponse({ ok: conf.ok, divergencias: conf.divergencias, naoConferido: conf.naoConferido });
    }

    // 🎟️ v295-B: vale-troca que não baixou (ex.: usado em outro caixa): o desconto fica marcado na venda
    if (acao === 'marcarValeErro') {
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(pedidoId)) throw new ErroPedido('Venda inválida.');
      const caminho = `${base}/pedidos/${pedidoId}`;
      const pedido = await fs.ler(caminho);
      if (!pedido) throw new ErroPedido('Venda não encontrada.', 404);
      const valeErro = { codigo: textoLimpo(corpo.codigo, 20) || null, valorCentavos: Math.max(0, Math.round(Number(corpo.valorCentavos) || 0)),
        erro: textoLimpo(corpo.erro, 160) || 'não baixou', em: new Date(), por: uid, porNome: textoLimpo(nome, 60) || null };
      await fs.atualizar(caminho, { valeErro });
      await gravarLogPdv(fs, lojaId, { ...quem, turnoId: pedido.turnoId || corpo.turnoId, acao: 'VALE_SEM_BAIXA',
        detalhes: { pedidoId, pedido: String(pedido.numeroPedido || ''), codigo: valeErro.codigo, valorCentavos: valeErro.valorCentavos, erro: valeErro.erro } }).catch(() => {});
      return jsonResponse({ ok: true });
    }

    // ↩️ v295-B: devolução ao cliente (parcial ou total) da fila única "a devolver" — acumula até o saldo zerar
    if (acao === 'devolucaoCliente' || acao === 'resolverPixDivergente') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono marca devolução ao cliente.', 403);
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
      const caminho = `${base}/pedidos/${pedidoId}`;
      const pedido = await fs.ler(caminho);
      if (!pedido) throw new ErroPedido('Pedido não encontrado.', 404);
      if (acao === 'resolverPixDivergente') {
        const dv = pedido.pixDivergente;
        if (!dv || pedido.pixDivergenteResolvido || pedido.status !== 'aguardando_pagamento') throw new ErroPedido('Este pedido não tem Pix divergente para resolver.', 409);
        const pago = Math.round(Number(dv.pagoCentavos) || 0), esperado = Math.round(Number(dv.esperadoCentavos) || Number(pedido.totalCentavos) || 0);
        if (corpo.modo === 'aceitar') {
          await fs.atualizar(caminho, { status: pedido.agendadoPara ? 'agendado' : 'novo', pagamentoStatus: 'aprovado', valorPagoCentavos: pago, pagoEm: new Date(),
            pixDivergenteResolvido: { modo: 'aceitar', pagoCentavos: pago, esperadoCentavos: esperado, em: new Date(), por: uid, porNome: textoLimpo(nome, 60) || null } });
          await gravarLogPdv(fs, lojaId, { ...quem, acao: 'DEVOLUCAO_CLIENTE', detalhes: { pedidoId, tipo: 'pix_divergente_aceito', pago, esperado } }).catch(() => {});
          return jsonResponse({ ok: true, saldoCentavos: 0 });
        }
        if (corpo.modo === 'devolver_tudo' && pago > 0 && pago < esperado) {
          const resumo = { valorCentavos: pago, em: new Date(), por: uid, porNome: textoLimpo(nome, 60) || null,
            historico: [{ valorCentavos: pago, em: new Date(), por: uid, porNome: textoLimpo(nome, 60) || null, obs: textoLimpo(corpo.obs, 200) || null }] };
          await fs.atualizar(caminho, { status: 'cancelado', motivoCancelamento: 'Pix pago a menos, devolvido ao cliente', canceladoEm: new Date(),
            devolucaoPixDivergente: resumo, pixDivergenteResolvido: { modo: 'devolver_tudo', pagoCentavos: pago, esperadoCentavos: esperado, em: new Date(), por: uid } });
          await gravarLogPdv(fs, lojaId, { ...quem, acao: 'DEVOLUCAO_CLIENTE', detalhes: { pedidoId, tipo: 'pix_divergente_devolvido', valor: pago, esperado } }).catch(() => {});
          return jsonResponse({ ok: true, saldoCentavos: 0 });
        }
        throw new ErroPedido('Escolha aceitar a diferença ou devolver o Pix inteiro.', 409);
      }
      const tipo = String(corpo.tipo || '');
      if (!CAMPO_DEVOLUCAO[tipo]) throw new ErroPedido('Tipo de devolução inválido.');
      const entrada = devolucoesDoPedido(pedido).find(d => d.tipo === tipo);
      if (!entrada || entrada.saldoCentavos <= 0) throw new ErroPedido('Não há saldo a devolver neste pedido.', 409);
      const valor = Math.round(Number(corpo.valorCentavos));
      if (!(valor > 0) || valor > entrada.saldoCentavos) throw new ErroPedido(`Valor inválido. O saldo a devolver é ${(entrada.saldoCentavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`);
      let mpEstornoId = null;
      if (tipo === 'cartao_cancelado') {
        if (!env.MP_CHAVE || !(pedido.cartao && pedido.cartao.mpId)) throw new ErroPedido('Devolução no cartão indisponível agora. Devolva pelo app do Mercado Pago e marque aqui depois.', 503);
        try { const est = await estornarNoMP(await tokenDaLoja(env, fs, lojaId), pedido.cartao.mpId, valor === entrada.devidoCentavos && entrada.devolvidoCentavos === 0 ? null : valor); mpEstornoId = est && est.id != null ? String(est.id) : null; }
        catch (err) { console.error('devolucaoCliente cartao', err && err.message); throw new ErroPedido('O Mercado Pago não fez a devolução agora. Tente de novo.', 502); }
      }
      const campo = CAMPO_DEVOLUCAO[tipo];
      const antes = pedido[campo] && typeof pedido[campo] === 'object' ? pedido[campo] : {};
      const historico = [...(Array.isArray(antes.historico) ? antes.historico : []),
        { valorCentavos: valor, em: new Date(), por: uid, porNome: textoLimpo(nome, 60) || null, obs: textoLimpo(corpo.obs, 200) || null, ...(mpEstornoId ? { mpEstornoId } : {}) }].slice(-20);
      const resumo = { valorCentavos: entrada.devolvidoCentavos + valor, em: new Date(), por: uid, porNome: textoLimpo(nome, 60) || null, obs: textoLimpo(corpo.obs, 200) || null, historico };
      const saldo = entrada.saldoCentavos - valor;
      const dados = { [campo]: resumo };
      // Pix pago a mais e excesso devolvido por completo: o pedido vale como pago e entra na fila
      if (tipo === 'pix_divergente' && saldo === 0) {
        const esperado = Math.round(Number(pedido.pixDivergente && pedido.pixDivergente.esperadoCentavos) || Number(pedido.totalCentavos) || 0);
        Object.assign(dados, { status: pedido.agendadoPara ? 'agendado' : 'novo', pagamentoStatus: 'aprovado', valorPagoCentavos: esperado, pagoEm: new Date(),
          pixDivergenteResolvido: { modo: 'devolveu_excesso', pagoCentavos: Math.round(Number(pedido.pixDivergente.pagoCentavos) || 0), esperadoCentavos: esperado, em: new Date(), por: uid } });
      }
      await fs.atualizar(caminho, dados);
      await gravarLogPdv(fs, lojaId, { ...quem, acao: 'DEVOLUCAO_CLIENTE', detalhes: { pedidoId, pedido: String(pedido.numeroPedido || ''), tipo, valor, saldoCentavos: saldo, obs: resumo.obs } }).catch(() => {});
      return jsonResponse({ ok: true, saldoCentavos: saldo, devolvidoCentavos: resumo.valorCentavos });
    }

    if (acao === 'excecoes') {
      if (papel !== 'dono' && !gerente) throw new ErroPedido('Só o dono e o gerente veem as exceções.', 403);
      // v328: dia final inteiro dentro do período (fim exclusivo na virada do dia)
      const { deMs, ateMs } = periodoExcecoes(corpo.deMs, corpo.ateMs);
      // v328: se a auditoria falhar, avisa na tela — nunca some em silêncio
      // (PIN errado de hoje sumia e o dono achava que estava tudo limpo)
      let logsFalhou = false;
      const [pedidos, fechamentos, logs, conferidasDocs] = await Promise.all([
        fs.consultarEntre(base, 'pedidos', 'criadoEm', new Date(deMs), new Date(ateMs), 3000),
        fs.consultarEntre(base, 'fechamentos_caixa', 'fechadoEmMs', deMs, ateMs, 1000),
        // v329: auditoria pelo campo criadoEm E pelo ID, mesclados sem duplicar.
        // Só pelo ID crescente com limite cortava os registros mais novos (o PIN de hoje sumia).
        // v330: além da data/ID, busca PIN direto pela ação e os registros mais novos primeiro.
        // A busca antiga (crescente com limite) podia cortar justamente os mais novos — o PIN
        // errado de hoje (26/12 08:04, Master, sem caixa) aparecia na Auditoria e sumia aqui.
        Promise.all([
          fs.consultarMaiorIgual(base, 'auditoria', 'criadoEm', new Date(deMs), 2000).catch(() => null),
          fs.consultarIntervaloIds(base, 'auditoria', String(Math.floor(deMs)), String(Math.ceil(ateMs)), 2000).catch(() => null),
          fs.consultarIgual(base, 'auditoria', 'acao', 'PIN', 2000).catch(() => null),
          fs.consultarIgual(base, 'auditoria', 'tipo', 'pin', 500).catch(() => null)
        ]).then((listas) => {
          if (listas.every(x => !x)) { logsFalhou = true; return []; }
          const mapa = new Map();
          for (const l of listas.flatMap(x => x || [])) {
            if (!l) continue;
            const chave = l.id || [l.acao || l.tipo || '', emMsLogExcecao(l) || '', l.operadorId || l.operadorNome || '', (l.detalhes && l.detalhes.motivo) || ''].join('|');
            if (!mapa.has(chave)) mapa.set(chave, l);
          }
          return [...mapa.values()];
        }),
        fs.listar(`${base}/excecoesConferidas`).catch(() => [])
      ]);
      const conferidas = {};
      for (const c of conferidasDocs) if (c && c.id && c.conferidaEmMs && !c.reabertaEmMs)
        conferidas[c.id] = { porNome: c.porNome || null, emMs: Number(c.conferidaEmMs) || null, acaoNomeada: c.acaoNomeada || null };
      const equipe = new Map((await fs.listar(`${base}/equipe`).catch(() => [])).map(e => [e.id, e.nome || e.email || '']));
      if (lojaPlano && lojaPlano.donoUid) equipe.set(lojaPlano.donoUid, equipe.get(lojaPlano.donoUid) || 'Dono');
      const nomeUid = (u) => (u && equipe.get(u)) || null;
      const n = (v) => Number(v) || 0;
      const msDe = (v) => { if (!v) return null; if (typeof v === 'number') return v > 1e11 ? v : v * 1000;
        if (typeof v === 'object') { const seg = v.seconds ?? v._seconds; if (seg != null) return Number(seg) * 1000; }
        return new Date(v).getTime() || null; };
      const nomePed = (p) => String(p.numeroPedido || String(p.id || '').slice(0, 6));
      const linha = (p, extra) => ({ pedidoId: p.id, pedido: nomePed(p), emMs: msDe(p.criadoEm), totalCentavos: n(p.totalCentavos),
        operador: p.operadorNome || nomeUid(p.operadorId), turnoId: p.turnoId || null, ...extra });
      const turnosPer = await fs.consultarEntre(base, 'turnos', 'abertoEm', new Date(deMs - 31 * 86400000), new Date(ateMs), 1000).catch(() => []);
      const out = { cancelamentos: [], descontos: [], consumo: [], trocasPagamento: [], pixManual: [], pixADevolver: [], pixDevolvidos: [], infinitePayDuplicado: [], cartaoADevolver: [], cartaoDevolvidos: [], fechamentosDivergentes: [], precoAbaixo: [], pinErrado: [], turnosSemSelo: [], aberturasDivergentes: [],
        aDevolver: [], sangriasDespesas: [], vendaDivergente: [], valeSemBaixa: [] };
      const cardapioExc = await fs.ler(`${base}/publico/cardapio_completo`).catch(() => null);
      // 💵 Caixa aberto com valor diferente do esperado (último fechamento ou fundo padrão), com o motivo escolhido na abertura
      for (const t of turnosPer) {
        const dv = t.divergenciaPassagem;
        if (!dv || typeof dv !== 'object' || String(t.id).startsWith('bastao_')) continue;
        const e = n(dv.esperadoCentavos), i = n(dv.informadoCentavos);
        const em = t.abertoEm ? new Date(t.abertoEm).getTime() : msDe(dv.em);
        if (e === i || !em || em < deMs || em >= ateMs) continue;
        out.aberturasDivergentes.push({ turnoId: t.id, emMs: em, terminalId: t.terminalId || null, numeroTurno: t.numeroTurno || null, operador: t.operadorNome || nomeUid(t.operadorId || t.abertoPor),
          esperadoCentavos: e, informadoCentavos: i, diferencaCentavos: i - e, origem: dv.origem === 'padrao' ? 'padrao' : 'fechamento',
          motivo: textoLimpo(dv.motivoTexto, 80) || null, obs: textoLimpo(dv.obs, 140) || null, semMotivo: !dv.motivo || dv.motivo === 'nao_sei', semRegistro: Boolean(dv.semMotivo),
          comPin: dv.autorizadoPor === 'pin' || dv.autorizadoPor === 'dono', aberto: t.status === 'aberto' });
      }
      for (const t of turnosPer) if (t.status === 'fechado' && !t.chaveFechamento) out.turnosSemSelo.push({ turnoId: t.id, emMs: t.abertoEm ? new Date(t.abertoEm).getTime() : null, operador: t.operadorNome || nomeUid(t.operadorId), terminalId: t.terminalId || null, numeroTurno: t.numeroTurno || null });
      for (const p of pedidos) {
        if (p.status === 'cancelado') {
          out.cancelamentos.push(linha(p, { motivo: textoLimpo(p.motivoCancelamento, 200) || null, por: nomeUid(p.canceladoPor) || (p.canceladoPor ? 'outro usuário' : null),
            comPin: Boolean(p.canceladoComPin), estornado: Boolean(p.estornado), emRota: Boolean(p.canceladoEmRota), canceladoEmMs: msDe(p.canceladoEm) }));
          // Pago por Pix aprovado e depois cancelado: o cliente precisa receber de volta (o app não devolve sozinho)
          // 💠 Pago na InfinitePay (Pix ou cartão) e cancelado: devolve pelo app da InfinitePay e marca aqui (a API dela não devolve)
          const ipPago = p.pagamentoOnline === 'infinitepay' && p.pagamentoStatus === 'aprovado';
          const pixPago = (p.formaPagamento === 'pix' && p.pagamentoStatus === 'aprovado') || ipPago;
          // Pago no cartão online e cancelado: o dono devolve no cartão por aqui (o Mercado Pago faz o estorno)
          if (p.pagamentoOnline === 'cartao' && p.pagamentoStatus === 'aprovado') {
            if (p.devolucaoCartao) out.cartaoDevolvidos.push(linha(p, { devolvido: { valorCentavos: n(p.devolucaoCartao.valorCentavos), em: p.devolucaoCartao.em || null, por: p.devolucaoCartao.porNome || nomeUid(p.devolucaoCartao.por), obs: null } }));
            else out.cartaoADevolver.push(linha(p, { valorPagoCentavos: n(p.totalCentavos), final: (p.cartao && p.cartao.final) || null }));
          }
          if (pixPago) {
            if (p.devolucaoPix) out.pixDevolvidos.push(linha(p, { devolvido: { valorCentavos: n(p.devolucaoPix.valorCentavos), em: p.devolucaoPix.em || null, por: p.devolucaoPix.porNome || nomeUid(p.devolucaoPix.por), obs: p.devolucaoPix.obs || null } }));
            else out.pixADevolver.push(linha(p, { valorPagoCentavos: n(p.valorPagoCentavos) || n(p.totalCentavos), ...(ipPago ? { infinitePay: (p.infinitePay && p.infinitePay.metodo) || 'pix' } : {}) }));
          }
        }
        // 💠 Cliente pagou duas vezes o mesmo link da InfinitePay: a segunda volta pelo app da InfinitePay
        if (p.infinitePay && Array.isArray(p.infinitePay.extras) && p.infinitePay.extras.length) {
          out.infinitePayDuplicado.push(linha(p, { valorCentavos: p.infinitePay.extras.reduce((a, x) => a + n(x && x.valorCentavos), 0), vezes: p.infinitePay.extras.length }));
        }
        if (n(p.descontoCentavos) > 0) out.descontos.push(linha(p, { descontoCentavos: n(p.descontoCentavos), comPin: Boolean(p.autorizacaoDescontoId) }));
        if (n(p.consumoInternoCentavos) > 0) out.consumo.push(linha(p, { consumoCentavos: n(p.consumoInternoCentavos), comPin: Boolean(p.autorizacaoConsumoId) }));
        if (Array.isArray(p.trocasPagamento)) for (const t of p.trocasPagamento.slice(0, 10)) {
          out.trocasPagamento.push(linha(p, { de: t && t.de || null, para: t && t.para || null, por: (t && (t.porNome || nomeUid(t.por))) || null, motivo: textoLimpo(t && t.motivo, 200) || null }));
        }
        if (p.pixConferido && p.pixConferidoPor) out.pixManual.push(linha(p, { por: nomeUid(p.pixConferidoPor) || 'outro usuário' }));
      }
      // 💸 Sangrias/despesas/suprimentos do período, com quem lançou e se teve PIN/dono (v295-B)
      for (const t of turnosPer) {
        if (String(t.id).startsWith('bastao_')) continue;
        for (const m of Array.isArray(t.movimentos) ? t.movimentos : []) {
          if (!m || !['sangria', 'despesa', 'suprimento'].includes(m.tipo)) continue;
          const em = msDe(m.em);
          if (!em || em < deMs || em >= ateMs) continue;
          out.sangriasDespesas.push({ turnoId: t.id, terminalId: t.terminalId || null, numeroTurno: t.numeroTurno || null, emMs: em,
            tipo: m.tipo, valorCentavos: n(m.valorCentavos), descricao: textoLimpo(m.descricao, 80) || null,
            por: m.porNome || nomeUid(m.por) || (m.por ? 'outro usuário' : null), origem: m.origem || null,
            comAutorizacao: movimentoAutorizado(m), autorizadoPor: m.autorizadoPor || null, reforcoVenda: Boolean(m.reforcoVenda),
            alta: n(m.valorCentavos) >= LIMITE_MOVIMENTO_ALTO_CENTAVOS });
        }
      }
      // 🧾 Venda do balcão divergente e vale sem baixa (período)
      for (const p of pedidos) {
        if (p.valeErro) {
          const ve = typeof p.valeErro === 'object' ? p.valeErro : { erro: String(p.valeErro) };
          out.valeSemBaixa.push(linha(p, { codigo: ve.codigo || p.valeTroca || null, valorCentavos: n(ve.valorCentavos) || n(p.valeTrocaAbatidoCentavos),
            erro: textoLimpo(ve.erro, 160) || null, emMs: msDe(ve.em) || msDe(p.criadoEm) }));
        }
        if (p.status === 'cancelado' || p.canal === 'vitrine' || p.plataforma) continue;
        const conf = conferirVendaBalcao(p, cardapioExc);
        if (!conf.ok) out.vendaDivergente.push(linha(p, { divergencias: conf.divergencias.slice(0, 6), naoConferido: conf.naoConferido }));
      }
      // ↩️ Fila única "a devolver" SEM filtro de data: saldo fica até zerar (Pix/cartão cancelado, frete da
      // retirada, estorno Pix manual/cartão e Pix divergente). Busca os candidatos fora do período também.
      {
        const candidatos = new Map(pedidos.map(p => [p.id, p]));
        const extras = await Promise.all([
          fs.consultarIgual(base, 'pedidos', 'status', 'cancelado', 1000).catch(() => []),
          fs.consultarIgual(base, 'pedidos', 'convertidoRetirada', true, 500).catch(() => []),
          fs.consultarIgual(base, 'pedidos', 'status', 'aguardando_pagamento', 500).catch(() => []),
          fs.consultarIgual(base, 'pedidos', 'estornado', true, 500).catch(() => [])
        ]);
        for (const lista of extras) for (const p of lista) if (p && p.id && !candidatos.has(p.id)) candidatos.set(p.id, p);
        for (const p of candidatos.values()) {
          for (const d of devolucoesDoPedido(p)) {
            if (d.saldoCentavos <= 0) continue;
            out.aDevolver.push(linha(p, { tipo: d.tipo, rotulo: d.rotulo, devidoCentavos: d.devidoCentavos, devolvidoCentavos: d.devolvidoCentavos,
              saldoCentavos: d.saldoCentavos, valorPagoCentavos: d.saldoCentavos,
              ...(d.pagoCentavos != null ? { pagoCentavos: d.pagoCentavos, esperadoCentavos: d.esperadoCentavos } : {}),
              ...(p.pagamentoOnline === 'infinitepay' ? { infinitePay: (p.infinitePay && p.infinitePay.metodo) || 'pix' } : {}),
              final: (p.cartao && p.cartao.final) || null }));
          }
        }
        // Compatibilidade com telas antigas: Pix/cartão a devolver saem da mesma fila (saldo, sem data)
        out.pixADevolver = out.aDevolver.filter(x => x.tipo === 'pix_cancelado');
        out.cartaoADevolver = out.aDevolver.filter(x => x.tipo === 'cartao_cancelado');
      }
      // v329: cancelamento conta pelo dia em que cancelou, mesmo se o pedido foi criado antes do período
      {
        const jaTem = new Set(out.cancelamentos.map(x => x.pedidoId));
        const cancelados = await fs.consultarIgual(base, 'pedidos', 'status', 'cancelado', 1000).catch(() => []);
        for (const p of cancelados) {
          const cMs = msDe(p.canceladoEm);
          if (jaTem.has(p.id) || !noPeriodoExcecoes(cMs, deMs, ateMs)) continue;
          out.cancelamentos.push(linha(p, { motivo: textoLimpo(p.motivoCancelamento, 200) || null, por: nomeUid(p.canceladoPor) || (p.canceladoPor ? 'outro usuário' : null),
            comPin: Boolean(p.canceladoComPin), estornado: Boolean(p.estornado), emRota: Boolean(p.canceladoEmRota), canceladoEmMs: cMs }));
        }
      }
      for (const s of fechamentos) {
        const cs = s.conferenciaServidor || {};
        const base1 = { chave: s.id, emMs: n(s.fechadoEmMs), operador: s.operadorNome || s.fechadoPorNome || null, terminalId: s.terminalId || null, numeroTurno: s.numeroTurno || null };
        const cp = s.contagemCartaoPix && typeof s.contagemCartaoPix === 'object' ? s.contagemCartaoPix : null;
        const cpDif = cp ? Object.values(cp).some(c => c && n(c.diferencaCentavos) !== 0) : false;
        if (s.divergente || n(s.diferencaCentavos) !== 0 || cpDif) out.fechamentosDivergentes.push({ ...base1, diferencaCentavos: n(s.diferencaCentavos), divergenteServidor: Boolean(s.divergente), diferencas: (s.conferenciaServidor && Array.isArray(s.conferenciaServidor.diferencas)) ? s.conferenciaServidor.diferencas : [],
          supervisorGerente: s.supervisorGerenteNome || null, reaberto: s.status === 'reaberto', dentroTolerancia: s.dentroTolerancia && typeof s.dentroTolerancia === 'object' ? { toleranciaCentavos: n(s.dentroTolerancia.toleranciaCentavos) } : null,
          cartaoPix: cp ? Object.fromEntries(Object.entries(cp).filter(([k]) => k === 'cartao' || k === 'pix').map(([k, c]) => [k, { contadoCentavos: n(c && c.contadoCentavos), esperadoCentavos: n(c && c.esperadoCentavos), diferencaCentavos: n(c && c.diferencaCentavos) }])) : null,
          diferencas: Array.isArray(cs.diferencas) ? cs.diferencas.slice(0, 6) : [],
          // 🔐 PIN no fechamento: quem autorizou a diferença e se o valor final era diferente da 1ª contagem
          supervisor: s.diferencaAutorizadaPor || null, contagemMudou: s.contagemMudou && typeof s.contagemMudou === 'object'
            ? { primeiraCentavos: s.contagemMudou.primeiraCentavos == null ? null : n(s.contagemMudou.primeiraCentavos), finalCentavos: n(s.contagemMudou.finalCentavos) } : null });
        for (const a of Array.isArray(cs.avisos) ? cs.avisos : []) {
          if (a && a.tipo === 'preco') out.precoAbaixo.push({ ...base1, pedido: a.pedido, item: a.item, cobradoCentavos: n(a.cobradoCentavos), cardapioCentavos: n(a.cardapioCentavos), comPin: Boolean(a.autorizado) });
        }
      }
      out.pinErrado = pinErradoDeLogs(logs, deMs, ateMs, nomeUid);
      for (const k of Object.keys(out)) out[k].sort((a, b) => (b.emMs || 0) - (a.emMs || 0));
      return jsonResponse({ deMs, ateMs, ...out, conferidas, logsFalhou, criterio: 'Período pelo dia do calendário, incluindo o dia final inteiro (00:00 até 23:59). Cancelamento conta pelo dia em que cancelou. Fechamento reaberto continua na lista, marcado. A fila A devolver não tem filtro de data: o saldo fica até zerar.', limitado: pedidos.length >= 3000 });
    }

    // ✔ Exceção conferida (v328): o dono/gerente marca "já conferi" dizendo o que fez.
    // Antifraude: exige ação nomeada, fica guardado com quem/quando e entra na auditoria;
    // a exceção não some — aparece como conferida e dá para reabrir (histórico fica).
    if (acao === 'excecaoConferida') {
      if (papel !== 'dono' && !gerente) throw new ErroPedido('Só o dono e o gerente marcam exceção como conferida.', 403);
      const chave = String(corpo.chave || '');
      if (!/^[A-Za-z0-9_-]{3,120}$/.test(chave)) throw new ErroPedido('Exceção inválida.');
      const reabrir = corpo.modo === 'reabrir';
      const acaoNomeada = textoLimpo(corpo.acaoNomeada, 200);
      if (!reabrir && acaoNomeada.length < 5) throw new ErroPedido('Escreva o que você conferiu ou fez (ex.: falei com quem fechou e conferi a gaveta).');
      const caminho = `${base}/excecoesConferidas/${chave}`;
      const atual = (await fs.ler(caminho).catch(() => null)) || {};
      const historico = [...(Array.isArray(atual.historico) ? atual.historico : []),
        { modo: reabrir ? 'reabriu' : 'conferiu', por: uid, porNome: nome || null, emMs: Date.now(), acaoNomeada: reabrir ? null : acaoNomeada }].slice(-20);
      const dados = { tipo: textoLimpo(corpo.tipo, 40) || atual.tipo || null, historico, atualizadoEm: new Date(),
        ...(reabrir ? { reabertaEmMs: Date.now(), reabertaPorNome: nome || null }
          : { conferidaEmMs: Date.now(), reabertaEmMs: null, por: uid, porNome: nome || null, acaoNomeada }) };
      await fs.gravarJuntos([{ caminho, dados, mascara: true }]);
      await gravarLogPdv(fs, lojaId, { ...quem, acao: 'EXCECAO_CONFERIDA', detalhes: { chave, tipo: dados.tipo, modo: reabrir ? 'reabriu' : 'conferiu', motivo: reabrir ? null : acaoNomeada } }).catch(() => {});
      return jsonResponse({ ok: true, conferida: !reabrir, porNome: nome || null, emMs: dados.conferidaEmMs || null, acaoNomeada: reabrir ? null : acaoNomeada });
    }

    // A6: turno que ficou "fechado" sem selo (feito antes destas regras, ou por erro) — o dono sela com a conta do servidor,
    // sem contagem da gaveta. Assim as vendas desse turno voltam a aparecer no relatório Dinheiro.
    if (acao === 'selarSemContagem') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono sela um turno sem contagem.', 403);
      const turnoId = String(corpo.turnoId || '');
      if (!/^[A-Za-z0-9]{6,40}$/.test(turnoId)) throw new ErroPedido('Turno inválido.');
      const tu = await fs.ler(`${base}/turnos/${turnoId}`);
      if (!tu) throw new ErroPedido('Turno não encontrado.', 404);
      if (tu.status !== 'fechado' || tu.chaveFechamento) throw new ErroPedido('Este turno não está fechado sem selo.', 409);
      if ((await fs.consultarIgual(base, 'fechamentos_caixa', 'turnoId', turnoId, 1)).length) throw new ErroPedido('Este turno já tem fechamento selado.', 409);
      const [doTurno, deFora, cardapio] = await Promise.all([
        fs.consultarIgual(base, 'pedidos', 'turnoId', turnoId, 2000),
        fs.consultarIgual(base, 'pedidos', 'estornoNoTurnoId', turnoId, 500),
        fs.ler(`${base}/publico/cardapio_completo`).catch(() => null)
      ]);
      const srv = conferirCaixaServidor(doTurno, deFora, tu, cardapio);
      const semPin = await precosSemAutorizacao(fs, base, srv.avisos, doTurno, tu);
      const movs = Array.isArray(tu.movimentos) ? tu.movimentos : [];
      const soma = (f) => movs.filter(f).reduce((a, m) => a + (Number(m && m.valorCentavos) || 0), 0);
      const versao = (Number(tu.versao) || 0) + 1;
      const chave = `${turnoId}_v${versao}`;
      const abertoMs = tu.abertoEm ? new Date(tu.abertoEm).getTime() || null : null;
      const snapshot = {
        versao, turnoId, numeroTurno: tu.numeroTurno || null, terminalId: tu.terminalId || null, operadorNome: tu.operadorNome || null,
        abertoEmMs: abertoMs, faturamentoCentavos: srv.faturamentoCentavos, quantidade: srv.quantidade,
        canais: srv.canais, emAndamentoForaCentavos: srv.emAndamento.totalCentavos, emAndamentoForaQtd: srv.emAndamento.pedidos, pedidosEmAndamento: srv.emAndamento.lista, oficialServidor: true,
        esperadoCentavos: srv.esperadoCentavos, contadoCentavos: null, diferencaCentavos: 0,
        despesasCentavos: soma(m => m && m.tipo === 'despesa'), sangriasCentavos: soma(m => m && m.tipo === 'sangria'),
        pagamentosEquipeCentavos: soma(m => m && m.tipo === 'pagamento_equipe'),
        semContagem: true, justificativa: textoLimpo(corpo.motivo, 300) || 'Turno fechado sem selo; selado pelo dono com a conta do servidor.'
      };
      const conferenciaServidor = { ...srv, diferencas: semPin.length ? [{ campo: 'precoAbaixoSemPin', esperado: 0, servidor: semPin.length, pedidos: semPin.slice(0, 10) }] : [],
        divergente: semPin.length > 0, avisosPreco: srv.avisos.length, precoSemPin: semPin.length, conferidoEmMs: Date.now() };
      const criado = await fs.criarSeNaoExiste(`${base}/fechamentos_caixa/${chave}`, {
        ...snapshot, chave, conferenciaServidor, divergente: conferenciaServidor.divergente, lojaId, status: 'selado', semContagem: true,
        fechadoEm: new Date(), fechadoEmMs: Date.now(), fechadoPor: uid, fechadoPorNome: nome, papel
      });
      if (!criado) throw new ErroPedido('Este turno já tem fechamento selado.', 409);
      await fs.atualizar(`${base}/turnos/${turnoId}`, { versao, chaveFechamento: chave, logFechado: true, seladoSemContagem: true });
      await gravarLogPdv(fs, lojaId, { ...quem, terminalId: tu.terminalId || null, turnoId, acao: 'FECHAMENTO_TURNO', detalhes: {
        numeroTurno: tu.numeroTurno || null, versao, semContagem: true, esperado: srv.esperadoCentavos, total: srv.faturamentoCentavos, motivo: snapshot.justificativa } });
      return jsonResponse({ ok: true, chave, faturamentoCentavos: srv.faturamentoCentavos, esperadoCentavos: srv.esperadoCentavos });
    }

    // B5: o dono anota que devolveu o Pix de um pedido cancelado (a devolução em si é feita no banco)
    if (acao === 'devolucaoPix') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono marca devolução de Pix.', 403);
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9_-]{6,60}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
      const caminho = `${base}/pedidos/${pedidoId}`;
      const p = await fs.ler(caminho);
      if (!p) throw new ErroPedido('Pedido não encontrado.', 404);
      if (p.status !== 'cancelado' || !(p.formaPagamento === 'pix' || p.pagamentoOnline === 'infinitepay') || p.pagamentoStatus !== 'aprovado') throw new ErroPedido('Só pedido cancelado e pago por Pix aprovado.', 409);
      // v295-B: devolução parcial acumula; o saldo fica na fila "a devolver" até zerar
      const entrada = devolucoesDoPedido(p).find(d => d.tipo === 'pix_cancelado');
      if (!entrada || entrada.saldoCentavos <= 0) throw new ErroPedido('Este Pix já foi devolvido por completo.', 409);
      const valor = Math.round(Number(corpo.valorCentavos));
      if (!(valor > 0 && valor <= entrada.saldoCentavos)) throw new ErroPedido(`Valor inválido. O saldo a devolver é ${(entrada.saldoCentavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`);
      const antes = p.devolucaoPix && typeof p.devolucaoPix === 'object' ? p.devolucaoPix : {};
      const devolucaoPix = { valorCentavos: entrada.devolvidoCentavos + valor, em: new Date(), por: uid, porNome: textoLimpo(nome, 60) || null, obs: textoLimpo(corpo.obs, 200) || null,
        historico: [...(Array.isArray(antes.historico) ? antes.historico : []), { valorCentavos: valor, em: new Date(), por: uid, porNome: textoLimpo(nome, 60) || null, obs: textoLimpo(corpo.obs, 200) || null }].slice(-20) };
      await fs.atualizar(caminho, { devolucaoPix });
      await gravarLogPdv(fs, lojaId, { ...quem, acao: 'DEVOLUCAO_PIX', detalhes: { pedidoId, pedido: String(p.numeroPedido || ''), valor, pago: entrada.devidoCentavos, saldoCentavos: entrada.saldoCentavos - valor, obs: devolucaoPix.obs } });
      return jsonResponse({ ok: true, saldoCentavos: entrada.saldoCentavos - valor });
    }

    // 💳 Devolver no cartão (pedido pago no cartão online e cancelado): o Mercado Pago devolve ao mesmo cartão
    if (acao === 'devolucaoCartao') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono devolve pagamento no cartão.', 403);
      if (!env.MP_CHAVE) throw new ErroPedido('Indisponível no momento.', 503);
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9_-]{6,60}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
      const caminho = `${base}/pedidos/${pedidoId}`;
      const p = await fs.ler(caminho);
      if (!p) throw new ErroPedido('Pedido não encontrado.', 404);
      if (p.status !== 'cancelado' || p.pagamentoOnline !== 'cartao' || p.pagamentoStatus !== 'aprovado' || !(p.cartao && p.cartao.mpId)) throw new ErroPedido('Só pedido cancelado e pago no cartão online.', 409);
      const entrada = devolucoesDoPedido(p).find(d => d.tipo === 'cartao_cancelado');
      if (!entrada || entrada.saldoCentavos <= 0) throw new ErroPedido('Este pagamento já foi devolvido por completo.', 409);
      const pago = entrada.devidoCentavos;
      const valor = corpo.valorCentavos == null ? entrada.saldoCentavos : Math.round(Number(corpo.valorCentavos));
      if (!(valor > 0 && valor <= entrada.saldoCentavos)) throw new ErroPedido('Valor a devolver inválido.');
      const tokenMp = await tokenDaLoja(env, fs, lojaId);
      let est;
      try { est = await estornarNoMP(tokenMp, p.cartao.mpId, valor === pago && entrada.devolvidoCentavos === 0 ? null : valor); }
      catch (err) { console.error('devolucaoCartao', err && err.message); throw new ErroPedido('O Mercado Pago não fez a devolução agora. Tente de novo ou devolva pelo app do Mercado Pago.', 502); }
      const antesC = p.devolucaoCartao && typeof p.devolucaoCartao === 'object' ? p.devolucaoCartao : {};
      const devolucaoCartao = { valorCentavos: entrada.devolvidoCentavos + valor, em: new Date(), por: uid, porNome: textoLimpo(nome, 60) || null, mpEstornoId: est && est.id != null ? String(est.id) : null,
        historico: [...(Array.isArray(antesC.historico) ? antesC.historico : []), { valorCentavos: valor, em: new Date(), por: uid, porNome: textoLimpo(nome, 60) || null, mpEstornoId: est && est.id != null ? String(est.id) : null }].slice(-20) };
      await fs.atualizar(caminho, { devolucaoCartao });
      await gravarLogPdv(fs, lojaId, { ...quem, acao: 'DEVOLUCAO_CARTAO', detalhes: { pedidoId, pedido: String(p.numeroPedido || ''), valor, pago, saldoCentavos: entrada.saldoCentavos - valor } });
      return jsonResponse({ ok: true, valorCentavos: valor, saldoCentavos: entrada.saldoCentavos - valor });
    }

    if (acao === 'caixasParados') {
      if (papel !== 'dono' && !gerente) throw new ErroPedido('Só o dono e o gerente veem os caixas parados.', 403);
      const abertos = await fs.consultarIgual(base, 'turnos', 'status', 'aberto', 30).catch(() => []);
      const out = [];
      for (const t of abertos) {
        const a = await atividadeDoTurno(fs, base, t, t.id);
        const meu = operadorDoTurno(t) === uid;
        out.push({ turnoId: t.id, terminalId: t.terminalId || null, numeroTurno: t.numeroTurno || null, operadorNome: textoLimpo(t.operadorNome || '', 40) || null,
          abertoEmMs: msDe(t.abertoEm) || null, fundoTrocoCentavos: Math.round(Number(t.fundoTrocoCentavos) || 0), ultimaAtividadeMs: a.ultimaMs,
          paradoMin: a.paradoMs === null ? null : Math.floor(a.paradoMs / 60000), reaberto: t.reaberto === true,
          podeFechar: !meu && t.reaberto !== true && a.paradoMs !== null && a.paradoMs >= CAIXA_PARADO_MS });
      }
      return jsonResponse({ caixas: out, limiteMin: CAIXA_PARADO_MS / 60000 });
    }

    if (acao === 'fluxoDia') {
      if (papel !== 'dono' && !gerente) throw new ErroPedido('Só o dono e o gerente veem o fluxo de caixa.', 403);
      const loja = lojaPlano || {};
      const fuso = loja.fusoHorario || 'America/Sao_Paulo';
      const dono = papel === 'dono';
      const hojeLoja = diaTrabalho(loja, Date.now());
      const DIA_RE = /^\d{4}-\d{2}-\d{2}$/;
      const somaDiasIso = (iso, k) => { const [a, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d + k)).toISOString().slice(0, 10); };
      const diasEntre = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000) + 1;
      // v322: Dia / Semana / Mês / Intervalo, sempre no dia da loja (vira às 5h)
      const periodo = ['dia', 'semana', 'mes', 'intervalo'].includes(corpo.periodo) ? corpo.periodo : 'dia';
      let inicio, fimDia;
      if (periodo === 'intervalo') {
        inicio = DIA_RE.test(String(corpo.inicio || '')) ? String(corpo.inicio) : hojeLoja;
        fimDia = DIA_RE.test(String(corpo.fim || '')) ? String(corpo.fim) : inicio;
        if (fimDia < inicio) [inicio, fimDia] = [fimDia, inicio];
      } else if (periodo === 'semana') {
        const baseDia = DIA_RE.test(String(corpo.dia || '')) ? String(corpo.dia) : hojeLoja;
        const dow = new Date(baseDia + 'T12:00:00Z').getUTCDay(); // semana começa na segunda
        inicio = somaDiasIso(baseDia, -((dow + 6) % 7)); fimDia = somaDiasIso(inicio, 6);
      } else if (periodo === 'mes') {
        const baseDia = DIA_RE.test(String(corpo.dia || '')) ? String(corpo.dia) : hojeLoja;
        inicio = baseDia.slice(0, 8) + '01';
        const [a, m] = baseDia.split('-').map(Number);
        fimDia = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
      } else {
        inicio = fimDia = DIA_RE.test(String(corpo.dia || '')) ? String(corpo.dia) : hojeLoja;
      }
      const qtdDias = diasEntre(inicio, fimDia);
      if (!Number.isFinite(qtdDias) || qtdDias < 1 || qtdDias > 62) throw new ErroPedido('Escolha um período de até 62 dias.');
      if (inicio > somaDiasIso(hojeLoja, 1)) throw new ErroPedido('Dia inválido.');
      const ini = instanteNoFuso(fuso, inicio, 300), fim = instanteNoFuso(fuso, fimDia, 300) + 24 * 3600000;
      const iniAnt = ini - qtdDias * 86400000; // período anterior do mesmo tamanho, para comparar
      const [turnosDia, turnosAbertos, fechamentos, pagamentos, contas, pedidosDia, pedidosConcluidos] = await Promise.all([
        fs.consultarEntre(base, 'turnos', 'abertoEm', new Date(iniAnt - 30 * 86400000), new Date(fim + 3600000), 800).catch(() => []),
        fs.consultarIgual(base, 'turnos', 'status', 'aberto', 30).catch(() => []),
        fs.consultarMaiorIgual(base, 'fechamentos_caixa', 'fechadoEmMs', iniAnt - 30 * 86400000, 3000).catch(() => []),
        fs.consultarEntre(base, 'equipePagamentos', 'em', new Date(iniAnt - 3600000), new Date(fim + 3600000), 600).catch(() => []),
        dono ? fs.listar(`${base}/contas_pagar`).catch(() => []) : Promise.resolve([]),
        fs.consultarEntre(base, 'pedidos', 'criadoEm', new Date(iniAnt - 7 * 86400000), new Date(fim), 4000).catch(() => []),
        fs.consultarEntre(base, 'pedidos', 'entregueEm', new Date(iniAnt), new Date(fim), 4000).catch(() => [])
      ]);
      const pedidosTurnosAbertos = (await Promise.all(turnosAbertos.filter(t => !String(t.id).startsWith('bastao_'))
        .map(t => fs.consultarIgual(base, 'pedidos', 'turnoId', t.id, 2000).catch(() => [])))).flat();
      const pedidosFluxo = [...new Map([...pedidosDia, ...pedidosConcluidos, ...pedidosTurnosAbertos].map(x => [x.id, x])).values()];
      const turnos = [...new Map([...turnosDia, ...turnosAbertos].map(t => [t.id, t])).values()];
      const montarPeriodo = (iniIso, qtd) => {
        const porDia = [], linhas = [];
        let entradas = 0, saidas = 0, sobras = 0, faltas = 0, ocultos = 0, dobros = 0;
        const porMeio = {};
        let ultimo = null;
        for (let k = 0; k < qtd; k++) {
          const d = somaDiasIso(iniIso, k);
          const r = montarFluxoDia({ dia: d, loja, turnos, fechamentos, pagamentos, contas, pedidos: pedidosFluxo, dono });
          ultimo = r;
          porDia.push({ dia: d, entradas: r.totais.entradas, saidas: r.totais.saidas, sobras: r.totais.sobras, faltas: r.totais.faltas, saldo: r.totais.saldo });
          linhas.push(...r.linhas);
          entradas += r.totais.entradas; saidas += r.totais.saidas; sobras += r.totais.sobras; faltas += r.totais.faltas;
          ocultos += r.soDonoOcultos || 0; dobros += r.possiveisDobros || 0;
          for (const [m, v] of Object.entries(r.totais.porMeio || {})) {
            porMeio[m] = porMeio[m] || { entradas: 0, saidas: 0 };
            porMeio[m].entradas += v.entradas; porMeio[m].saidas += v.saidas;
          }
        }
        linhas.sort((a, b) => (a.emMs || 0) - (b.emMs || 0));
        return { porDia, linhas, ultimo, soDonoOcultos: ocultos, possiveisDobros: dobros,
          totais: { entradas, saidas, sobras, faltas, saldo: entradas - saidas + sobras - faltas, porMeio } };
      };
      const atual = montarPeriodo(inicio, qtdDias);
      const anterior = montarPeriodo(somaDiasIso(inicio, -qtdDias), qtdDias);
      // Categorias do período (tocáveis na tela: abrem os lançamentos que compõem o valor)
      const catMapa = new Map();
      for (const l of atual.linhas) {
        const k = `${l.tipo}|${l.categoria}`;
        const c = catMapa.get(k) || { tipo: l.tipo, categoria: l.categoria, totalCentavos: 0, qtd: 0 };
        c.totalCentavos += l.valorCentavos; c.qtd++; catMapa.set(k, c);
      }
      const categorias = [...catMapa.values()].sort((a, b) => b.totalCentavos - a.totalCentavos);
      // 💰 Quanto tenho agora: gaveta dos caixas abertos + online de hoje a cair no banco
      // + dinheiro na rua/a receber. O saldo acumulado do banco o sistema não conhece.
      let gavetaCentavos = 0; const caixasAgora = [];
      for (const t of turnosAbertos.filter(t => !String(t.id).startsWith('bastao_'))) {
        const [peds, deFora] = await Promise.all([fs.consultarIgual(base, 'pedidos', 'turnoId', t.id, 2000).catch(() => []),
          fs.consultarIgual(base, 'pedidos', 'estornoNoTurnoId', t.id, 500).catch(() => [])]);
        const srv = conferirCaixaServidor(peds, deFora, t, null);
        gavetaCentavos += Math.max(0, srv.esperadoCentavos);
        caixasAgora.push({ turnoId: t.id, terminalId: t.terminalId || null, numeroTurno: t.numeroTurno || null,
          abertoEmMs: msDe(t.abertoEm) || null, gavetaCentavos: Math.max(0, srv.esperadoCentavos) });
      }
      const iniHoje = instanteNoFuso(fuso, hojeLoja, 300);
      const onlineHojeCentavos = pedidosFluxo.filter(x => x.status === 'concluido' && msConclusao(x) >= iniHoje
        && (x.pagamentoOnline === 'pix' || x.pagamentoOnline === 'cartao') && x.pagamentoStatus === 'aprovado')
        .reduce((a, x) => a + (Number(x.totalCentavos) || 0), 0);
      const naRuaCentavos = pedidosFluxo.filter(x => x.motoboyId && x.formaPagamento === 'dinheiro'
        && x.pagamentoStatus !== 'aprovado' && !x.acertoId && !['cancelado', 'ocorrencia', 'aguardando_pagamento'].includes(x.status))
        .reduce((a, x) => a + (Number(x.totalCentavos) || 0), 0);
      const quantoTenho = { gavetaCentavos, onlineHojeCentavos, naRuaCentavos,
        totalCentavos: gavetaCentavos + onlineHojeCentavos + naRuaCentavos, caixas: caixasAgora,
        nota: 'Gaveta é o dinheiro esperado nos caixas abertos agora. Online de hoje é o que foi pago por Pix/cartão online hoje e cai no banco. Na rua é dinheiro de cliente com quem entrega, ainda sem acerto. O saldo acumulado da conta do banco o sistema não conhece.' };
      const baseResp = atual.ultimo || {};
      return jsonResponse({ ...baseResp, dia: fimDia, periodo, inicio, fim: fimDia, qtdDias,
        linhas: atual.linhas, totais: atual.totais, porDia: atual.porDia, categorias,
        anterior: { inicio: somaDiasIso(inicio, -qtdDias), fim: somaDiasIso(inicio, -1), totais: anterior.totais },
        quantoTenho, soDonoOcultos: atual.soDonoOcultos, possiveisDobros: atual.possiveisDobros,
        hoje: hojeLoja, dono });
    }

    if (acao === 'dinheiro') {
      if (papel !== 'dono' && !gerente) throw new ErroPedido('Só o dono e o gerente veem os relatórios.', 403);
      const ano = Math.round(Number(corpo.ano));
      const mes = corpo.mes == null ? null : Math.round(Number(corpo.mes));
      if (!(ano >= 2024 && ano <= 2100) || (mes !== null && !(mes >= 1 && mes <= 12))) throw new ErroPedido('Período inválido.');
      const loja = lojaPlano || {};
      // Dia do caixa = dia em que ele abriu (um caixa que fecha depois da meia-noite conta no dia em que trabalhou)
      const diaDe = (s) => diaTrabalho(loja, Number(s.abertoEmMs) || Number(s.fechadoEmMs) || 0); // v322: dia da loja (vira às 5h), igual ao Fluxo
      const ini = mes === null ? Date.UTC(ano, 0, 1) : Date.UTC(ano, mes - 1, 1);
      const fimPer = mes === null ? Date.UTC(ano + 1, 0, 1) : Date.UTC(ano, mes, 1);
      // Mês: também o mês anterior (para comparar no mesmo período)
      const iniBusca = (mes === null ? ini : Date.UTC(ano, mes - 2, 1)) - 2 * 86400000;
      // Sem teto de 3 dias (v295): caixa aberto no mês e fechado muito depois continua no mês da abertura.
      const lista = fechamentosValidos(await fs.consultarMaiorIgual(base, 'fechamentos_caixa', 'fechadoEmMs', iniBusca, 5000));
      const n = (v) => Number(v) || 0;
      const vazio = () => ({ pix: 0, cartao: 0, dinheiro: 0, apps: 0, outros: 0, total: 0, pedidos: 0, caixas: 0, caixasAbertos: 0, abertoTotal: 0, semTurno: 0, semTurnoTotal: 0, despesas: 0, sangrias: 0, equipe: 0, diferenca: 0, taxaServico: 0, divergentes: 0, avisosPreco: 0, retirada: 0 });
      const somar = (a, s) => {
        const cn = s.canais || {}, on = cn.online || {}, pr = cn.presencial || {};
        a.pix += n(on.pix) + n(pr.pix); a.cartao += n(on.cartao) + n(pr.cartao); a.dinheiro += n(pr.dinheiro); a.outros += n(pr.outros);
        if (cn.apps && typeof cn.apps === 'object') for (const v of Object.values(cn.apps)) a.apps += n(v);
        a.total += n(s.faturamentoCentavos); a.pedidos += n(s.quantidade);
        if (s.abertoAgora) { a.caixasAbertos++; a.abertoTotal += n(s.faturamentoCentavos); }
        else if (s.semTurno) { a.semTurno += n(s.quantidade); a.semTurnoTotal += n(s.faturamentoCentavos); }
        else a.caixas++;
        a.despesas += n(s.despesasCentavos); a.sangrias += n(s.sangriasCentavos); a.equipe += n(s.pagamentosEquipeCentavos);
        a.diferenca += n(s.diferencaCentavos); a.taxaServico += n(s.taxaServicoCentavos); a.retirada += n(s.retiradaCentavos);
        // Fechamento em que a conta do servidor não bateu com a do app
        if (s.divergente) a.divergentes++;
        a.avisosPreco += n(s.conferenciaServidor && s.conferenciaServidor.avisosPreco);
        return a;
      };
      const pref = mes === null ? String(ano) : `${ano}-${String(mes).padStart(2, '0')}`;
      const grupos = {};
      const total = vazio();
      for (const s of lista) {
        const d = diaDe(s);
        if (!d.startsWith(pref)) continue;
        const k = mes === null ? d.slice(0, 7) : d;
        somar(grupos[k] = grupos[k] || vazio(), s);
        somar(total, s);
      }
      // Caixa ainda aberto e venda sem caixa entram no mesmo critério (v295), marcados à parte: ao fechar/adotar,
      // o fechamento substitui esta conta provisória no mesmo dia — o total não dobra e o fluxo do mês bate com Dinheiro.
      const extras = [];
      try {
        const abertos = await fs.consultarIgual(base, 'turnos', 'status', 'aberto', 30).catch(() => []);
        for (const t of abertos) {
          if (String(t.id).startsWith('bastao_')) continue;
          const [peds, deFora] = await Promise.all([fs.consultarIgual(base, 'pedidos', 'turnoId', t.id, 2000).catch(() => []),
            fs.consultarIgual(base, 'pedidos', 'estornoNoTurnoId', t.id, 500).catch(() => [])]);
          const srv = conferirCaixaServidor(peds, deFora, t, null);
          extras.push({ id: t.id, abertoAgora: true, terminalId: t.terminalId || null, numeroTurno: t.numeroTurno || null,
            abertoEmMs: msDe(t.abertoEm) || null, fechadoEmMs: null, faturamentoCentavos: srv.faturamentoCentavos, canais: srv.canais,
            quantidade: srv.quantidade, despesasCentavos: srv.despesasCentavos, sangriasCentavos: srv.sangriasCentavos,
            pagamentosEquipeCentavos: srv.pagamentosEquipeCentavos, taxaServicoCentavos: srv.taxaServicoCentavos,
            saldoGavetaCentavos: srv.esperadoCentavos, emAndamentoQtd: srv.emAndamento.pedidos, emAndamentoCentavos: srv.emAndamento.totalCentavos });
        }
        const concluidos = await fs.consultarEntre(base, 'pedidos', 'entregueEm', new Date(iniBusca), new Date(fimPer + 2 * 86400000), 3000).catch(() => []);
        const porDiaST = new Map();
        for (const x of concluidos.filter(x => x.status === 'concluido' && !x.turnoId && msConclusao(x))) {
          const d = diaTrabalho(loja, msConclusao(x));
          if (!porDiaST.has(d)) porDiaST.set(d, []);
          porDiaST.get(d).push(x);
        }
        for (const [d, listaST] of porDiaST) {
          const rST = resumoVendasSemTurno(listaST);
          extras.push({ id: `semTurno_${d}`, semTurno: true, diaSemTurno: d, abertoEmMs: Math.max(...listaST.map(x => msConclusao(x) || 0)),
            faturamentoCentavos: rST.faturamentoCentavos, canais: rST.canais, quantidade: rST.pedidos });
        }
      } catch (e) { console.error('dinheiro extras', e && e.message); }
      const diaExtra = (x) => x.semTurno ? x.diaSemTurno : diaDe(x);
      for (const x of extras) {
        const d = diaExtra(x);
        if (!d.startsWith(pref)) continue;
        const k = mes === null ? d.slice(0, 7) : d;
        somar(grupos[k] = grupos[k] || vazio(), x);
        somar(total, x);
      }
      let anterior = null;
      if (mes !== null) {
        // Mesmo período do mês anterior (até o mesmo dia de hoje, se for o mês corrente)
        const hoje = diaDaLoja(loja);
        const ate = hoje.startsWith(pref) ? Number(hoje.slice(8, 10)) : 31;
        const dAnt = new Date(Date.UTC(ano, mes - 2, 1));
        const prefAnt = `${dAnt.getUTCFullYear()}-${String(dAnt.getUTCMonth() + 1).padStart(2, '0')}`;
        anterior = vazio();
        for (const s of lista) { const d = diaDe(s); if (d.startsWith(prefAnt) && Number(d.slice(8, 10)) <= ate) somar(anterior, s); }
        for (const x of extras) { const d = diaExtra(x); if (d.startsWith(prefAnt) && Number(d.slice(8, 10)) <= ate) somar(anterior, x); }
      }
      const maisAntigo = lista.reduce((m, s) => Math.min(m, n(s.abertoEmMs) || n(s.fechadoEmMs) || m), Infinity);
      // Caixas do dia pedido (para o detalhe ao tocar num dia)
      let caixasDoDia = null;
      if (corpo.dia && /^\d{4}-\d{2}-\d{2}$/.test(corpo.dia)) {
        caixasDoDia = lista.filter(s => diaDe(s) === corpo.dia).sort((a, b) => n(a.fechadoEmMs) - n(b.fechadoEmMs)).map(s => ({
          id: s.id, terminalId: s.terminalId || null, numeroTurno: s.numeroTurno || null, abriu: s.abriu || null, fechou: s.fechou || s.fechadoPorNome || null,
          abertoEmMs: n(s.abertoEmMs) || null, fechadoEmMs: n(s.fechadoEmMs), total: n(s.faturamentoCentavos), diferenca: n(s.diferencaCentavos), pedidos: n(s.quantidade),
          divergente: Boolean(s.divergente), totalServidor: s.conferenciaServidor && s.conferenciaServidor.faturamentoCentavos != null ? n(s.conferenciaServidor.faturamentoCentavos) : null,
          avisosPreco: n(s.conferenciaServidor && s.conferenciaServidor.avisosPreco), retirada: n(s.retiradaCentavos),
          reaberto: s.status === 'reaberto',
          diaFechou: s.fechadoEmMs ? diaTrabalho(loja, n(s.fechadoEmMs)) : null }))
          .concat(extras.filter(x => diaExtra(x) === corpo.dia).map(x => ({ id: x.id, terminalId: x.terminalId || null, numeroTurno: x.numeroTurno || null,
            abertoEmMs: x.abertoEmMs || null, fechadoEmMs: null, total: n(x.faturamentoCentavos), diferenca: 0, pedidos: n(x.quantidade),
            abertoAgora: Boolean(x.abertoAgora), semTurno: Boolean(x.semTurno), saldoGavetaCentavos: x.saldoGavetaCentavos != null ? n(x.saldoGavetaCentavos) : null,
            emAndamentoQtd: n(x.emAndamentoQtd), emAndamentoCentavos: n(x.emAndamentoCentavos), diaFechou: null })));
      }
      return jsonResponse({ grupos, total, anterior, caixasDoDia, maisAntigoMs: maisAntigo === Infinity ? null : maisAntigo, hoje: diaDaLoja(loja),
        criterio: 'Dia da loja, vira às 5h — igual ao Fluxo e ao painel. Vendas contam no dia da loja em que o caixa abriu (caixa aberto já entra, marcado; ao fechar, o fechamento substitui sem dobrar). Venda sem caixa conta no dia da loja em que concluiu. Sangria não é despesa: só muda o dinheiro de lugar.' });
    }

    // ---------- Indicadores do dono/gerente: lidos dos fechamentos selados (poucas leituras). Gerente não recebe o financeiro líquido. ----------
    if (acao === 'indicadores' || acao === 'fechamento') {
      if (papel !== 'dono' && !gerente) throw new ErroPedido('Só o dono e o gerente veem os indicadores.', 403);
      const soOperacional = papel !== 'dono';
      const filtrar = (o) => (soOperacional ? semGerencial(o) : o);
      if (acao === 'fechamento') {
        const id = String(corpo.id || '');
        if (!/^[A-Za-z0-9_]{6,60}$/.test(id)) throw new ErroPedido('Fechamento inválido.');
        const s = await fs.ler(`${base}/fechamentos_caixa/${id}`);
        if (!s) throw new ErroPedido('Fechamento não encontrado.', 404);
        return jsonResponse({ fechamento: filtrar({ id, ...s }), soOperacional });
      }
      const agora = Date.now();
      const desde = Math.max(agora - 62 * 86400000, Math.round(Number(corpo.desdeMs)) || 0);
      const antes = Math.min(desde, Math.max(agora - 124 * 86400000, Math.round(Number(corpo.antesMs)) || desde));
      // "Hoje" pode comparar com a média dos mesmos dias da semana anteriores (até 4 semanas)
      const porSemana = corpo.comparar === 'semana';
      const fim = Math.min(desde + 31 * 86400000, Math.max(desde + 3600000,
        Math.round(Number(corpo.fimMs)) || desde + (porSemana ? 86400000 : Math.max(86400000, desde - antes))));
      const [lista, loja, abertos, concluidosPeriodo, canceladosPeriodo] = await Promise.all([fs.consultarMaiorIgual(base, 'fechamentos_caixa', 'fechadoEmMs', antes, 1500), fs.ler(base),
        fs.consultarIgual(base, 'turnos', 'status', 'aberto', 30).catch(() => []),
        fs.consultarEntre(base, 'pedidos', 'entregueEm', new Date(antes), new Date(fim), 5000).catch(() => []),
        fs.consultarEntre(base, 'pedidos', 'canceladoEm', new Date(antes), new Date(fim), 1000).catch(() => [])]);
      const pedidosPeriodo = [...new Map([...(concluidosPeriodo || []), ...(canceladosPeriodo || [])].map(x => [x.id, x])).values()];
      const validos = fechamentosValidos(lista); // reaberto sem versão nova continua contando (v295)
      // Vendas (v297): pedido concluído pela entrega no período, igual ao painel (dia vira às 5h).
      // Fechamento só entra no que é dele: saldo operacional, quebra da gaveta e lista de caixas
      // fechados NO período (pelo fechamento, mesmo aberto dias antes).
      const fechouEm = (s) => Number(s.fechadoEmMs) || 0;
      const atual = validos.filter(s => fechouEm(s) >= desde && fechouEm(s) < fim);
      const janelasSemana = porSemana ? [1, 2, 3, 4].map(k => [desde - k * 7 * 86400000, desde - k * 7 * 86400000 + 86400000]) : [];
      const anterior = porSemana
        ? validos.filter(s => janelasSemana.some(([i, f]) => fechouEm(s) >= i && fechouEm(s) < f))
        : validos.filter(s => fechouEm(s) < desde && fechouEm(s) >= antes);
      const semanas = porSemana
        ? janelasSemana.filter(([i, f]) => resumoIndicadoresPedidos(pedidosPeriodo, i, f).pedidos > 0).length : 0;
      const n = (v) => Number(v) || 0;
      const somar = (l) => {
        const a = { pagamentos: { pix: 0, cartao: 0, dinheiro: 0, outros: 0, apps: 0 }, turnos: l.length, faturamento: 0, pedidos: 0, cancelados: 0, entregas: 0, retiradas: 0, consumo: 0, diferenca: 0, quebras: 0, retirada: 0, tempoSoma: 0, tempoQtd: 0, saldo: 0, saldoTurnos: 0, taxas: 0, saldoParcelas: { faturamentoCentavos: 0, corridasCentavos: 0, diariasBonusCentavos: 0, despesasCentavos: 0, taxasCentavos: 0 } };
        const prod = new Map();
        for (const s of l) {
          const cn = s.canais || {}, on = cn.online || {}, pr = cn.presencial || {};
          a.pagamentos.pix += n(on.pix) + n(pr.pix); a.pagamentos.cartao += n(on.cartao) + n(pr.cartao); a.pagamentos.dinheiro += n(pr.dinheiro); a.pagamentos.outros += n(pr.outros);
          if (cn.apps && typeof cn.apps === 'object') for (const v of Object.values(cn.apps)) a.pagamentos.apps += n(v); // 📱 iFood, 99Food...
          a.faturamento += n(s.faturamentoCentavos); a.pedidos += n(s.quantidade); a.cancelados += n(s.cancelados);
          a.entregas += n(s.entregas); a.retiradas += n(s.retiradas); a.consumo += n(s.consumoInternoCentavos); a.retirada += n(s.retiradaCentavos);
          if (n(s.diferencaCentavos)) { a.quebras++; a.diferenca += n(s.diferencaCentavos); }
          if (n(s.entregasComTempo) && n(s.tempoMedioEntregaMin)) { a.tempoSoma += n(s.tempoMedioEntregaMin) * n(s.entregasComTempo); a.tempoQtd += n(s.entregasComTempo); }
          if (s.financeiro && Number.isFinite(Number(s.financeiro.saldoLiquidoCentavos))) { a.saldo += n(s.financeiro.saldoLiquidoCentavos); a.saldoTurnos++; a.taxas += n(s.financeiro.taxasCentavos);
            a.saldoParcelas.faturamentoCentavos += n(s.financeiro.faturamentoCentavos != null ? s.financeiro.faturamentoCentavos : s.faturamentoCentavos);
            a.saldoParcelas.corridasCentavos += n(s.financeiro.corridasCentavos); a.saldoParcelas.diariasBonusCentavos += n(s.financeiro.diariasBonusCentavos);
            a.saldoParcelas.despesasCentavos += n(s.financeiro.despesasCentavos); a.saldoParcelas.taxasCentavos += n(s.financeiro.taxasCentavos); }
          for (const p of Array.isArray(s.topProdutos) ? s.topProdutos : []) {
            const nomeP = textoLimpo(p && p.nome, 60); if (!nomeP) continue;
            const x = prod.get(nomeP) || { nome: nomeP, qtd: 0, valorCentavos: 0 }; x.qtd += n(p.qtd); x.valorCentavos += n(p.valorCentavos); prod.set(nomeP, x);
          }
        }
        a.ticket = a.pedidos ? Math.round(a.faturamento / a.pedidos) : 0;
        a.tempoMedioMin = a.tempoQtd ? Math.round(a.tempoSoma / a.tempoQtd) : null;
        a.topProdutos = [...prod.values()].sort((x, y) => y.qtd - x.qtd).slice(0, 12);
        delete a.tempoSoma;
        if (soOperacional) { delete a.saldo; delete a.saldoTurnos; delete a.taxas; delete a.saldoParcelas; }
        return a;
      };
      const ra = somar(atual), rb = somar(anterior);
      // Vendas/ticket/tempo/mais vendidos: dos pedidos do período (não do fechamento) — turno aberto
      // há dias vendendo hoje aparece hoje, igual ao painel. Anterior no mesmo critério.
      const vendasAtual = resumoIndicadoresPedidos(pedidosPeriodo, desde, fim);
      const vendasAnterior = porSemana
        ? janelasSemana.reduce((acc, [i, f]) => { const v = resumoIndicadoresPedidos(pedidosPeriodo, i, f);
            acc.faturamento += v.faturamento; acc.pedidos += v.pedidos; return acc; }, { faturamento: 0, pedidos: 0 })
        : resumoIndicadoresPedidos(pedidosPeriodo, antes, desde);
      Object.assign(ra, vendasAtual);
      rb.faturamento = vendasAnterior.faturamento; rb.pedidos = vendasAnterior.pedidos;
      rb.ticket = rb.pedidos ? Math.round(rb.faturamento / rb.pedidos) : 0;
      // Caixa aberto + venda sem caixa no período (v295) e saldo em caixa: a MESMA conta da Central (saldoGaveta).
      const caixasAbertos = [];
      for (const t of (abertos || []).filter(t => !String(t.id).startsWith('bastao_'))) {
        const [peds, deFora] = await Promise.all([fs.consultarIgual(base, 'pedidos', 'turnoId', t.id, 2000).catch(() => []),
          fs.consultarIgual(base, 'pedidos', 'estornoNoTurnoId', t.id, 500).catch(() => [])]);
        const srv = conferirCaixaServidor(peds, deFora, t, null);
        caixasAbertos.push({ turnoId: t.id, terminalId: t.terminalId || null, numeroTurno: t.numeroTurno || null,
          operadorNome: textoLimpo(t.operadorNome || '', 40) || null, abertoEmMs: msDe(t.abertoEm) || null,
          saldoGavetaCentavos: srv.esperadoCentavos, contaSaldo: srv.contaSaldo, vendidoCentavos: srv.faturamentoCentavos, pedidos: srv.quantidade,
          emAndamentoQtd: srv.emAndamento.pedidos, emAndamentoCentavos: srv.emAndamento.totalCentavos, canais: srv.canais,
          entregas: srv.entregas, retiradas: srv.retiradas, cancelados: srv.cancelados, consumoInternoCentavos: srv.consumoInternoCentavos,
          topProdutos: srv.topProdutos });
      }
      const idsAbertos = new Set(caixasAbertos.map(t => t.turnoId));
      const vendasAberto = resumoIndicadoresPedidos(
        (pedidosPeriodo || []).filter(x => x.turnoId && idsAbertos.has(x.turnoId)), desde, fim);
      ra.caixasAbertos = caixasAbertos.length;
      ra.caixasAbertosNoPeriodo = new Set((pedidosPeriodo || [])
        .filter(x => x.status === 'concluido' && x.turnoId && idsAbertos.has(x.turnoId)
          && msConclusao(x) >= desde && msConclusao(x) < fim).map(x => x.turnoId)).size;
      ra.vendasCaixaAbertoCentavos = vendasAberto.faturamento;
      ra.saldoGavetaCentavos = caixasAbertos.reduce((a, t) => a + n(t.saldoGavetaCentavos), 0);
      const limite = n(loja && loja.limiteConsumoInternoCentavos);
      const mediaConsumo = atual.length ? ra.consumo / atual.length : 0;
      const alertas = [];
      // Alertas dos caixas FECHADOS no período (mesmo abertos antes): sobra/falta de hoje não some (v293)
      const paraAlerta = atual;
      for (const s of paraAlerta.sort((x, y) => n(y.fechadoEmMs) - n(x.fechadoEmMs))) {
        const motivos = [];
        if (n(s.diferencaCentavos)) motivos.push({ tipo: 'quebra', valorCentavos: n(s.diferencaCentavos) });
        if (n(s.consumoInternoCentavos) > 0 && n(s.consumoInternoCentavos) > (limite || 2 * mediaConsumo) && (limite || atual.length > 1)) motivos.push({ tipo: 'consumo', valorCentavos: n(s.consumoInternoCentavos) });
        if (s.acertosPendentes) motivos.push({ tipo: 'acerto' });
        const pass = passagemDoSnapshot(s);
        if (pass) motivos.push({ tipo: 'passagem', ...pass });
        const longe = (Array.isArray(s.baixasLonge) ? s.baixasLonge : []).filter(x => x && typeof x === 'object');
        if (longe.length) motivos.push({ tipo: 'longe', qtd: longe.length, itens: longe.slice(0, 5).map(x => ({ numero: textoLimpo(x.numero, 12), motoboy: textoLimpo(x.motoboy, 40), metros: Number.isFinite(Number(x.metros)) && x.metros !== null ? Math.round(Number(x.metros)) : null, motivo: textoLimpo(x.motivo, 140) })) });
        if (motivos.length) alertas.push({ id: s.id, snapshotId: s.snapshotId || s.id, terminalId: s.terminalId || null, fechadoEmMs: n(s.fechadoEmMs), motivos });
        if (alertas.length >= 15) break;
      }
      // Entrega longe do endereço em pedido já concluído, mesmo sem caixa fechado (v293: o aviso do painel
      // abria esta tela e a divergência não aparecia). Não repete o que já veio num fechamento.
      const jaAlertados = new Set(alertas.flatMap(x => x.motivos.filter(m => m.tipo === 'longe').flatMap(m => (m.itens || []).map(it => String(it.numero)))));
      const longePedidos = (pedidosPeriodo || []).filter(p => p.status === 'concluido' && p.tipoEntrega !== 'retirada' && p.justificativaBaixa && msConclusao(p) >= desde && msConclusao(p) < fim && !jaAlertados.has(String(p.numeroPedido || '')));
      if (longePedidos.length) {
        const itens = longePedidos.slice(0, 30).map(p => {
          const d = p.destinoCoords, b = p.coordsBaixa;
          const ok = (c) => c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng));
          return { numero: textoLimpo(p.numeroPedido || String(p.id || '').slice(0, 6), 12), motoboy: textoLimpo(p.motoboyNome || 'Motoboy', 40),
            metros: ok(d) && ok(b) ? Math.round(distanciaRetaKm(b, d) * 1000) : null, motivo: textoLimpo(p.justificativaBaixa, 140) };
        });
        alertas.unshift({ id: null, aberto: true, semCaixa: true, terminalId: null, motivos: [{ tipo: 'longe', qtd: longePedidos.length, itens }] });
      }
      // Caixas ainda abertos: a diferença na abertura já aparece (o dono não precisa esperar o fechamento)
      for (const t of (abertos || []).filter(t => t.divergenciaPassagem && typeof t.divergenciaPassagem === 'object').slice(0, 10)) {
        const e = n(t.divergenciaPassagem.esperadoCentavos), i = n(t.divergenciaPassagem.informadoCentavos);
        if (e === i) continue;
        const abertoMs = t.abertoEm instanceof Date ? t.abertoEm.getTime() : (Date.parse(t.abertoEm) || null);
        alertas.unshift({ id: null, aberto: true, terminalId: t.terminalId || null, numeroTurno: t.numeroTurno || null, abertoEmMs: abertoMs, operador: textoLimpo(t.operadorNome, 40) || null, motivos: [{ tipo: 'passagem', esperadoCentavos: e, informadoCentavos: i, ...(t.divergenciaPassagem.origem === 'padrao' ? { origem: 'padrao' } : {}), ...(t.divergenciaPassagem.motivoTexto ? { motivo: textoLimpo(t.divergenciaPassagem.motivoTexto, 80) } : {}) }] });
      }
      const turnos = [...atual].sort((x, y) => n(y.fechadoEmMs) - n(x.fechadoEmMs)).slice(0, 80).map(s => ({
        id: s.id, snapshotId: s.snapshotId || s.id, terminalId: s.terminalId || null, numeroTurno: s.numeroTurno || null, versao: n(s.versao) || 1,
        fechadoEmMs: n(s.fechadoEmMs), abertoEmMs: n(s.abertoEmMs) || null, faturamentoCentavos: n(s.faturamentoCentavos), diferencaCentavos: n(s.diferencaCentavos),
        retiradaCentavos: n(s.retiradaCentavos), quantidade: n(s.quantidade), fechou: s.fechou || s.fechadoPorNome || null }));
      const media = (v) => (semanas ? Math.round(v / semanas) : v);
      return jsonResponse({ atual: ra, caixasAbertos, criterioDia: 'Vendas contam pelo pedido concluído no período (dia da loja vira às 5h, igual ao painel), mesmo com o caixa ainda aberto ou aberto dias antes. Saldo operacional e quebra são dos caixas fechados no período. Saldo em caixa é o dinheiro esperado na gaveta agora, igual na Central do caixa.', anterior: { turnos: rb.turnos, faturamento: media(rb.faturamento), pedidos: media(rb.pedidos), ticket: rb.ticket, semanas, ...(soOperacional ? {} : { saldo: media(rb.saldo), saldoTurnos: rb.saldoTurnos }) }, alertas, turnos, soOperacional, maisAntigoMs: validos.reduce((m, s) => Math.min(m, Number(s.fechadoEmMs) || m), Infinity) === Infinity ? null : validos.reduce((m, s) => Math.min(m, Number(s.fechadoEmMs) || m), Infinity) });
    }

    // ---------- Transferência de dinheiro (troco) entre caixas: sai de um, entra no outro no mesmo envio ----------
    // Quanto há na gaveta deste turno agora (o PDV confere antes de dar troco)
    if (acao === 'saldoGaveta') {
      const tid = String(corpo.turnoId || '');
      if (!/^[A-Za-z0-9]{6,40}$/.test(tid)) throw new ErroPedido('Turno inválido.');
      const tu = await fs.ler(`${base}/turnos/${tid}`);
      if (!tu || tu.status !== 'aberto') return jsonResponse({ saldoCentavos: null });
      const [peds, deFora] = await Promise.all([fs.consultarIgual(base, 'pedidos', 'turnoId', tid, 2000).catch(() => []),
        fs.consultarIgual(base, 'pedidos', 'estornoNoTurnoId', tid, 500).catch(() => [])]);
      const srv = conferirCaixaServidor(peds, deFora, tu, null);
      // Dia da loja (vira às 5h, igual ao painel) separado do turno inteiro (v296)
      const lojaSG = lojaPlano || {};
      const iniDiaSG = instanteNoFuso(lojaSG.fusoHorario || 'America/Sao_Paulo', diaTrabalho(lojaSG, Date.now()), 300);
      const concluidosDiaSG = (await fs.consultarEntre(base, 'pedidos', 'entregueEm', new Date(iniDiaSG), new Date(iniDiaSG + 24 * 3600000), 1500).catch(() => []))
        .filter(x => x.status === 'concluido');
      return jsonResponse({ saldoCentavos: Math.max(0, srv.esperadoCentavos), saldoBrutoCentavos: srv.esperadoCentavos,
        contaSaldo: srv.contaSaldo,
        vendidoTurnoCentavos: srv.faturamentoCentavos, pedidosConcluidos: srv.quantidade,
        vendidoDiaCentavos: concluidosDiaSG.reduce((a, x) => a + (Number(x.totalCentavos) || 0), 0), pedidosDia: concluidosDiaSG.length,
        emAndamentoQtd: srv.emAndamento.pedidos, emAndamentoCentavos: srv.emAndamento.totalCentavos,
        abertoEmMs: msDe(tu.abertoEm) || null, terminalId: tu.terminalId || null, numeroTurno: tu.numeroTurno || null });
    }
    if (acao === 'transferencia') {
      const origemId = String(corpo.terminalId || ''), destinoId = String(corpo.destinoTerminalId || '');
      if (!TERMINAL_OK.test(origemId) || !TERMINAL_OK.test(destinoId) || origemId === destinoId) throw new ErroPedido('Escolha o caixa de destino.');
      const valor = Math.round(Number(corpo.valorCentavos));
      if (!Number.isInteger(valor) || valor < 1 || valor > 100000000) throw new ErroPedido('Valor inválido.');
      const [tOrig, tDest] = await Promise.all([fs.ler(`${base}/terminais/${origemId}`), fs.ler(`${base}/terminais/${destinoId}`)]);
      if (!tOrig || !tDest) throw new ErroPedido('Caixa não encontrado.', 404);
      if (!tOrig.possuiGavetaDinheiro || !tDest.possuiGavetaDinheiro) throw new ErroPedido('Os dois caixas precisam ter gaveta de dinheiro.', 409);
      const turnoDe = async (t) => {
        const id = t.turnoAtivoId || (t.principal ? await caixaAberto(fs, lojaId) : null);
        const tu = id ? await fs.ler(`${base}/turnos/${id}`) : null;
        return tu && tu.status === 'aberto' ? id : null;
      };
      const [turnoOrig, turnoDest] = await Promise.all([turnoDe(tOrig), turnoDe(tDest)]);
      if (!turnoOrig || (corpo.turnoId && String(corpo.turnoId) !== turnoOrig)) throw new ErroPedido('O turno deste caixa não está aberto.', 409);
      if (!turnoDest) throw new ErroPedido(`O ${tDest.nome || destinoId} está fechado. Ele precisa abrir o turno antes.`, 409);
      const autorizado = await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin, 'transferir dinheiro entre caixas', quem);
      const saldo = await saldoGaveta(fs, lojaId, turnoOrig);
      if (saldo !== null && saldo < valor) throw new ErroPedido(`A gaveta deste caixa tem só ${(Math.max(0, saldo) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`, 409);
      const motivo = textoLimpo(corpo.motivo, 80) || 'troco';
      const transferenciaId = crypto.randomUUID();
      const agora = new Date();
      const por = autorizado === 'pin' ? 'Supervisor (PIN)' : 'Dono';
      await fs.adicionarEmVarias([
        { caminho: `${base}/turnos/${turnoOrig}`, campo: 'movimentos', itens: [{ id: crypto.randomUUID(), tipo: 'transferencia_saida', valorCentavos: valor, descricao: `Para ${destinoId}: ${motivo}`, transferenciaId, destinoTerminalId: destinoId, por: uid, autorizadoPor: por, em: agora }] },
        { caminho: `${base}/turnos/${turnoDest}`, campo: 'movimentos', itens: [{ id: crypto.randomUUID(), tipo: 'transferencia_entrada', valorCentavos: valor, descricao: `De ${origemId}: ${motivo}`, transferenciaId, origemTerminalId: origemId, por: uid, autorizadoPor: por, em: agora }] }
      ]);
      await gravarLogPdv(fs, lojaId, { ...quem, turnoId: turnoOrig, acao: 'TRANSFERENCIA_TERMINAL', autorizadoPor: autorizado, detalhes: { de: origemId, para: destinoId, valorCentavos: valor, motivo, turnoDestino: turnoDest } });
      return jsonResponse({ ok: true });
    }
    // ---------- Troca de turno com pendências: pedidos em andamento e dinheiro com motoboy passam para outro caixa aberto ----------
    if (acao === 'transferirPendencias' || acao === 'pendencias') {
      const origemId = String(corpo.terminalId || '');
      const turnoOrig = String(corpo.turnoId || '');
      if (!TERMINAL_OK.test(origemId) || !/^[A-Za-z0-9]{6,40}$/.test(turnoOrig)) throw new ErroPedido('Caixa inválido.');
      const tu = await fs.ler(`${base}/turnos/${turnoOrig}`);
      if (!tu || tu.status !== 'aberto') throw new ErroPedido('O turno deste caixa não está aberto.', 409);
      if (tu.terminalId && tu.terminalId !== origemId) throw new ErroPedido('Este turno é de outro caixa.', 409);
      const pedidos = await fs.consultarIgual(base, 'pedidos', 'turnoId', turnoOrig, 2000);
      const emAndamento = (p) => ['novo', 'preparo', 'pronto', 'entrega'].includes(p.status);
      const dinheiroNaRua = (p) => p.motoboyId && p.formaPagamento === 'dinheiro' && p.pagamentoStatus !== 'aprovado' && !p.acertoId && !['cancelado', 'ocorrencia', 'aguardando_pagamento'].includes(p.status);
      const pend = pedidos.filter(p => emAndamento(p) || dinheiroNaRua(p));
      // Caixas abertos que podem receber as pendências
      const terms = await fs.listar(`${base}/terminais`);
      const destinos = [];
      for (const t of terms) {
        if (t.id === origemId) continue;
        const id = t.turnoAtivoId || (t.principal ? await caixaAberto(fs, lojaId) : null);
        const x = id && id !== turnoOrig ? await fs.ler(`${base}/turnos/${id}`) : null;
        if (x && x.status === 'aberto') destinos.push({ id: t.id, nome: t.nome || t.id, turnoId: id, operadorNome: x.operadorNome || null });
      }
      // Corridas entregues ainda sem acerto com o motoboy (o que a loja deve a ele): o caixa é avisado e segue;
      // o acerto fica com o dono/gerente (fica na auditoria)
      const semAcerto = tu.repassePendenteLiberado ? [] : pedidos.filter(p => p.repasseMotoboyStatus === 'pendente_acerto' && !p.acertoId);
      const resumo = {
        emAndamento: pend.filter(emAndamento).length,
        dinheiroMotoboyCentavos: pend.filter(dinheiroNaRua).reduce((a, p) => a + (Number(p.totalCentavos) || 0), 0),
        pedidos: pend.length,
        repassePendente: { corridas: semAcerto.length, centavos: semAcerto.reduce((a, p) => a + (Number(p.repasseMotoboyCentavos) || 0), 0) }
      };
      if (acao === 'pendencias') return jsonResponse({ ...resumo, destinos: destinos.map(({ turnoId, ...d }) => d) });
      if (!pend.length) return jsonResponse({ ok: true, ...resumo, transferidos: 0 });
      const destinoId = String(corpo.destinoTerminalId || '');
      const destino = destinos.find(d => d.id === destinoId);
      if (!destino) throw new ErroPedido('Escolha um caixa que esteja com o turno aberto.', 409);
      // Só pedidos em andamento pedem o PIN; dinheiro com motoboy e corridas sem acerto passam sem PIN (o supervisor acerta depois)
      const autorizado = resumo.emAndamento ? await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin, 'passar as pendências para outro caixa', quem) : (papel === 'dono' ? 'dono' : 'caixa');
      const agora = new Date();
      await fs.atualizarVarios(pend.map(p => { const ja = STATUS_EM_ANDAMENTO.includes(p.status) ? jaContadoAoPassar(p) : jaContadoDe(p);
        return { caminho: `${base}/pedidos/${p.id}`, dados: { turnoId: destino.turnoId, turnoOriginalId: p.turnoOriginalId || turnoOrig, pendenciaTransferidaEm: agora,
          pagamentoJaContado: ja, dinheiroJaNaGavetaCentavos: ja.dinheiro } }; }));
      await fs.atualizar(`${base}/turnos/${turnoOrig}`, { pendenciasTransferidas: { para: destino.id, turnoId: destino.turnoId, pedidos: pend.length, dinheiroMotoboyCentavos: resumo.dinheiroMotoboyCentavos, em: agora },
        ...(semAcerto.length ? { repassePendenteLiberado: { ...resumo.repassePendente, para: destino.id, por: autorizado, em: agora } } : {}) });
      await gravarLogPdv(fs, lojaId, { ...quem, turnoId: turnoOrig, acao: 'TRANSFERENCIA_PENDENCIAS', autorizadoPor: autorizado,
        detalhes: { de: origemId, para: destino.id, turnoDestino: destino.turnoId, pedidos: pend.length, emAndamento: resumo.emAndamento, valorCentavos: resumo.dinheiroMotoboyCentavos, numeros: pend.slice(0, 30).map(p => p.numeroPedido || p.codigoRecibo || p.id),
          ...(semAcerto.length ? { repassePendente: resumo.repassePendente } : {}) } });
      return jsonResponse({ ok: true, ...resumo, transferidos: pend.length, para: destino.id });
    }

    // Fechar com corridas sem acerto: o caixa segue (sem PIN); o acerto fica com o dono/gerente
    if (acao === 'liberarRepasse') {
      const origemId = String(corpo.terminalId || '');
      const turnoOrig = String(corpo.turnoId || '');
      if (!TERMINAL_OK.test(origemId) || !/^[A-Za-z0-9]{6,40}$/.test(turnoOrig)) throw new ErroPedido('Caixa inválido.');
      const tu = await fs.ler(`${base}/turnos/${turnoOrig}`);
      if (!tu || tu.status !== 'aberto') throw new ErroPedido('O turno deste caixa não está aberto.', 409);
      if (tu.terminalId && tu.terminalId !== origemId) throw new ErroPedido('Este turno é de outro caixa.', 409);
      if (tu.repassePendenteLiberado) return jsonResponse({ ok: true, ...tu.repassePendenteLiberado });
      const pedidos = await fs.consultarIgual(base, 'pedidos', 'turnoId', turnoOrig, 2000);
      const semAcerto = pedidos.filter(p => p.repasseMotoboyStatus === 'pendente_acerto' && !p.acertoId);
      const rp = { corridas: semAcerto.length, centavos: semAcerto.reduce((a, p) => a + (Number(p.repasseMotoboyCentavos) || 0), 0) };
      if (!rp.corridas) return jsonResponse({ ok: true, ...rp });
      const autorizado = papel === 'dono' ? 'dono' : 'caixa'; // o caixa não faz acerto: segue sem PIN e o dono/gerente acerta depois (fica na auditoria)
      const agora = new Date();
      await fs.atualizar(`${base}/turnos/${turnoOrig}`, { repassePendenteLiberado: { ...rp, para: 'proximo_turno', por: autorizado, em: agora } });
      await gravarLogPdv(fs, lojaId, { ...quem, turnoId: turnoOrig, acao: 'TRANSFERENCIA_PENDENCIAS', autorizadoPor: autorizado,
        detalhes: { de: origemId, para: 'proximo_turno', tipo: 'repasse_motoboy', repassePendente: rp, numeros: semAcerto.slice(0, 30).map(p => p.numeroPedido || p.codigoRecibo || p.id) } });
      return jsonResponse({ ok: true, ...rp });
    }

    // ---------- Registro de auditoria vindo do caixa (inclusive o que ficou na fila sem internet) ----------
    if (acao === 'log') {
      const lista = (Array.isArray(corpo.logs) ? corpo.logs : [corpo]).slice(0, 50);
      let maiorRecibo = 0;
      for (const l of lista) {
        if (!ACOES_LOG.has(l.acao) || ACOES_SO_SERVIDOR.includes(l.acao)) continue;
        await gravarLogPdv(fs, lojaId, { ...quem, terminalId: l.terminalId || corpo.terminalId, turnoId: l.turnoId || corpo.turnoId, acao: l.acao, autorizadoPor: l.autorizadoPor, detalhes: l.detalhes, criadoEmMs: Number(l.criadoEmMs) || 0 });
        const m = String((l.detalhes && l.detalhes.codigoRecibo) || '').match(/^CX\d{1,2}-(\d{1,9})$/);
        if (m) maiorRecibo = Math.max(maiorRecibo, Number(m[1]));
      }
      const terminalId = String(corpo.terminalId || '');
      if (maiorRecibo && TERMINAL_OK.test(terminalId)) {
        const t = await fs.ler(`${base}/terminais/${terminalId}`);
        if (t && maiorRecibo > (Number(t.ultimoRecibo) || 0)) await fs.incrementar(`${base}/terminais/${terminalId}`, {}, { ultimoRecibo: maiorRecibo });
      }
      return jsonResponse({ ok: true });
    }

    // ---------- Consultas do dono: auditoria por período ----------
    if (acao === 'logs') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono vê a auditoria.', 403);
      const de = Number(corpo.deMs) || Date.now() - 7 * 86400000;
      const ate = Number(corpo.ateMs) || Date.now() + 60000;
      const logs = await fs.consultarIntervaloIds(base, 'auditoria', String(Math.floor(de)), String(Math.ceil(ate)), 1000);
      const filtro = ACOES_LOG.has(corpo.filtroAcao) || /^[A-Z][A-Z_]{2,39}$/.test(String(corpo.filtroAcao || '')) ? corpo.filtroAcao : null;
      const norm = logs.map(l => ({ ...l, acao: acaoLogNormalizada(l) }));
      return jsonResponse({ logs: norm.filter(l => !filtro || l.acao === filtro) });
    }

    // ---------- PIN rápido do operador (desbloquear a tela depois de 3 min parado) ----------
    if (acao === 'pinOperador') {
      const caminho = `${base}/segredos/pinOp_${uid}`;
      const pin = String(corpo.pin || '');
      if (corpo.modo === 'status') return jsonResponse({ temPin: Boolean(await fs.ler(caminho)) });
      if (corpo.modo === 'definir') {
        if (!/^\d{4}$/.test(pin)) throw new ErroPedido('O PIN precisa ter 4 números.');
        if (await fs.ler(caminho)) throw new ErroPedido('Você já tem um PIN. Peça ao dono para trocar em Equipe.', 409);
        // v321: PIN único por pessoa — o mesmo PIN de outra pessoa confunde a auditoria
        const outros = (await fs.listar(`${base}/segredos`).catch(() => [])).filter(x => String(x.id).startsWith('pinOp_') && x.id !== `pinOp_${uid}` && x.sal && x.hash);
        for (const o of outros.slice(0, 60)) {
          if ((await hashPin(o.sal, pin)) === o.hash) throw new ErroPedido('Esse PIN já é de outra pessoa da equipe. Escolha um PIN só seu, diferente dos outros.', 409);
        }
        const sal = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
        await fs.gravarJuntos([{ caminho, dados: { sal, hash: await hashPin(sal, pin), criadoEm: new Date() } }]);
        return jsonResponse({ ok: true });
      }
      if (pinBloqueado(`pinop:${lojaId}:${uid}`)) throw new ErroPedido('Muitas tentativas erradas. Aguarde 10 minutos ou troque de operador.', 429);
      const sec = await fs.ler(caminho);
      if (!sec) throw new ErroPedido('Você ainda não criou seu PIN.', 409);
      if (!(/^\d{4}$/.test(pin) && (await hashPin(sec.sal, pin)) === sec.hash)) { anotarErroPin(`pinop:${lojaId}:${uid}`); throw new ErroPedido('PIN errado.', 403); }
      return jsonResponse({ ok: true });
    }

    // ---------- Vale-troca: consultar e usar (uma vez por venda) ----------
    if (acao === 'vale' || acao === 'usarVale') {
      const codigo = String(corpo.codigo || '').toUpperCase();
      if (!/^VT-[A-Z0-9]{6}$/.test(codigo)) throw new ErroPedido('Vale-troca inválido.');
      const caminho = `${base}/valesTroca/${codigo}`;
      for (let tentativa = 0; tentativa < 4; tentativa++) {
        const lido = await fs.lerComVersao(caminho);
        if (!lido) throw new ErroPedido('Vale-troca não encontrado.', 404);
        const v = lido.dados;
        if (acao === 'vale') return jsonResponse({ codigo, saldoCentavos: Number(v.saldoCentavos) || 0, valorCentavos: Number(v.valorCentavos) || 0, codigoRecibo: v.codigoRecibo || null });
        const pedidoId = String(corpo.pedidoId || '');
        if (!/^[A-Za-z0-9]{6,64}$/.test(pedidoId)) throw new ErroPedido('Venda inválida.');
        const usos = Array.isArray(v.usos) ? v.usos : [];
        if (usos.some(u => u.pedidoId === pedidoId)) return jsonResponse({ ok: true, repetido: true, saldoCentavos: Number(v.saldoCentavos) || 0 });
        const valor = Math.round(Number(corpo.valorCentavos) || 0);
        if (!Number.isInteger(valor) || valor < 1) throw new ErroPedido('Valor inválido.');
        if (valor > (Number(v.saldoCentavos) || 0)) throw new ErroPedido('O vale não tem saldo suficiente.', 409);
        const saldo = (Number(v.saldoCentavos) || 0) - valor;
        if (await fs.atualizarSeVersao(caminho, { saldoCentavos: saldo, usos: [...usos, { pedidoId, valorCentavos: valor, em: new Date(), por: uid }].slice(-20) }, lido.versao)) {
          return jsonResponse({ ok: true, saldoCentavos: saldo });
        }
      }
      throw new ErroPedido('Tente de novo.', 409);
    }

    // ---------- Devolução / troca por código do recibo (PIN do supervisor) ----------
    if (acao === 'devolucao') {
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9]{6,64}$/.test(pedidoId)) throw new ErroPedido('Venda inválida.');
      const chave = String(corpo.chave || '');
      if (!/^[A-Za-z0-9]{8,40}$/.test(chave)) throw new ErroPedido('Dados inválidos.');
      const autorizado = await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin, 'devolução/troca', quem);
      const caminhoPedido = `${base}/pedidos/${pedidoId}`;
      const p = await fs.ler(caminhoPedido);
      if (!p || p.status !== 'concluido') throw new ErroPedido('Só dá para devolver venda concluída.', 409);
      const itensVenda = Array.isArray(p.itens) ? p.itens : [];
      const ja = {};
      (Array.isArray(p.devolucoes) ? p.devolucoes : []).forEach(d => (d.itens || []).forEach(i => { ja[i.indice] = (ja[i.indice] || 0) + (Number(i.quantidade) || 0); }));
      const pedidos = (Array.isArray(corpo.itens) ? corpo.itens : []).slice(0, 80);
      if (!pedidos.length) throw new ErroPedido('Escolha o que está voltando.');
      const devolvidos = [];
      for (const d of pedidos) {
        const indice = Number(d.indice), qtd = Number(d.quantidade);
        const it = itensVenda[indice];
        if (!it || !Number.isInteger(qtd) || qtd < 1) throw new ErroPedido('Quantidade inválida: só unidades inteiras.');
        if (qtd > (Number(it.quantidade) || 0) - (ja[indice] || 0)) throw new ErroPedido(`"${it.nome}": quantidade maior que a vendida.`);
        devolvidos.push({ indice, produtoId: it.produtoId, nome: it.nome, quantidade: qtd, unitarioCentavos: Number(it.unitarioCentavos) || 0, ...(it.variacao ? { variacao: it.variacao } : {}), selecoes: it.selecoes || {} });
      }
      // O vale vale o que o cliente pagou pelos itens (com o desconto da venda, sem a taxa de entrega)
      const sub = Number(p.subtotalCentavos) || itensVenda.reduce((a, i) => a + (Number(i.unitarioCentavos) || 0) * (Number(i.quantidade) || 0), 0);
      const pago = Math.max(0, sub - (Number(p.descontoCentavos) || 0) + (Number(p.acrescimoCentavos) || 0)); // vale-troca usado conta como dinheiro pago
      const fator = sub > 0 ? Math.min(1, pago / sub) : 1;
      const valor = Math.round(devolvidos.reduce((a, i) => a + i.unitarioCentavos * i.quantidade, 0) * fator);
      // Uma vez só por pedido de devolução (toque duplo / internet repetindo)
      if (!(await fs.criarSeNaoExiste(`${base}/estoqueAjustes/devtroca_${chave}`, { acao: 'devolucao', pedidoId, por: uid, em: new Date(), itens: devolvidos }))) throw new ErroPedido('Esta devolução já foi registrada.', 409);
      let codigo = null;
      if (valor > 0) {
        for (let i = 0; i < 5 && !codigo; i++) {
          const c = 'VT-' + [...crypto.getRandomValues(new Uint8Array(6))].map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
          if (await fs.criarSeNaoExiste(`${base}/valesTroca/${c}`, { valorCentavos: valor, saldoCentavos: valor, pedidoId, codigoRecibo: p.codigoRecibo || null, criadoEm: new Date(), por: uid, usos: [] })) codigo = c;
        }
      }
      const reintegrar = Boolean(corpo.reintegrar);
      if (reintegrar) {
        const qtd = {};
        devolvidos.forEach(i => { qtd[i.produtoId] = (qtd[i.produtoId] || 0) + i.quantidade; });
        await mexerNoEstoque(fs, lojaId, await fs.ler(base), {
          calc: (prod, atual) => (qtd[prod.id] ? atual + qtd[prod.id] : undefined),
          grade: (prod) => {
            const deltas = {};
            devolvidos.filter(i => i.produtoId === prod.id).forEach(i => { const k = i.variacao || chaveGrade(prod, i.selecoes); if (k) deltas[k] = (deltas[k] || 0) + i.quantidade; });
            return Object.keys(deltas).length ? deltas : null;
          }
        });
      }
      const registro = { em: new Date(), por: uid, porNome: nome, itens: devolvidos.map(({ selecoes, ...i }) => i), valorCentavos: valor, vale: codigo, reintegrado: reintegrar, motivo: textoLimpo(corpo.motivo, 200) || null };
      await fs.adicionarNaLista(caminhoPedido, 'devolucoes', [registro]);
      await fs.incrementar(caminhoPedido, { devolvidoCentavos: valor }, { atualizadoEm: new Date() });
      await gravarLogPdv(fs, lojaId, { ...quem, acao: 'DEVOLUCAO_TROCA', autorizadoPor: autorizado, detalhes: { pedidoId, codigoRecibo: p.codigoRecibo || null, valorCentavos: valor, vale: codigo, reintegrado: reintegrar, itens: devolvidos.map(i => `${i.quantidade}x ${i.nome}`) } });
      return jsonResponse({ ok: true, vale: codigo, valorCentavos: valor });
    }

    // ---------- Cadastro relâmpago (F6): produto entra no cardápio marcado para revisão ----------
    if (acao === 'cadastroRapido') {
      const autorizado = await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin, 'cadastro relâmpago', quem);
      const nomeProd = textoLimpo(corpo.nome, 80);
      const preco = Math.round(Number(corpo.precoCentavos));
      const codigoBarras = normalizarCodigoBarrasServidor(String(corpo.codigoBarras || '').replace(/[^0-9A-Za-z-]/g, ''));
      const estoque = corpo.estoque === '' || corpo.estoque === null || corpo.estoque === undefined ? null : Number(corpo.estoque);
      if (nomeProd.length < 2) throw new ErroPedido('Digite o nome do produto.');
      if (!Number.isInteger(preco) || preco < 1 || preco > 10000000) throw new ErroPedido('Preço inválido.');
      if (estoque !== null && (!Number.isInteger(estoque) || estoque < 0 || estoque > 100000)) throw new ErroPedido('Estoque inválido: só unidades inteiras.');
      const caminho = `${base}/publico/cardapio_completo`;
      for (let tentativa = 0; tentativa < 4; tentativa++) {
        const lido = await fs.lerComVersao(caminho);
        const cat = lido ? lido.dados : {};
        const produtos = Array.isArray(cat.produtos) ? cat.produtos : [];
        const categorias = Array.isArray(cat.categorias) ? cat.categorias : [];
        const duplicado = codigoBarras ? produtos.find(p => !p.excluido && normalizarCodigoBarrasServidor(p.codigoBarras) === codigoBarras) : null;
        if (duplicado) throw new ErroPedido(`O código ${codigoBarras} já está no produto "${String(duplicado.nome || '').slice(0, 60)}". Bipe esse produto ou corrija o código.`, 409);
        const vCodigo = validarCodigoBarrasServidor(codigoBarras);
        if (vCodigo.estado !== 'vazio' && vCodigo.estado !== 'valido' && corpo.codigoInternoConfirmado !== true) {
          throw new ErroPedido(vCodigo.estado === 'invalido'
            ? `O código ${codigoBarras} parece um ${vCodigo.tipo}, mas o último dígito (o verificador) não confere. Confira a embalagem ou confirme o uso como código interno.`
            : `O código ${codigoBarras} não é um código de barras padrão (EAN/UPC). Confirme o uso como código interno da loja ou corrija o código.`, 400);
        }
        let categoria = categorias.find(c => c.id === 'cadastro_rapido');
        const novasCats = categoria ? categorias : [...categorias, (categoria = { id: 'cadastro_rapido', nome: 'Cadastro rápido (revisar)' })];
        const produto = { id: 'p' + crypto.randomUUID().replace(/-/g, '').slice(0, 12), categoriaId: categoria.id, nome: nomeProd, descricao: '', precoCentavos: preco,
          ...(codigoBarras ? { codigoBarras, ...(validarCodigoBarrasServidor(codigoBarras).estado !== 'valido' ? { codigoBarrasInterno: true } : {}) } : {}), ...(estoque !== null ? { controlarEstoque: true, estoque } : {}), cadastroIncompleto: true, cadastradoPor: uid, cadastradoEm: new Date().toISOString() };
        const dados = { categorias: novasCats, produtos: [...produtos, produto], atualizadoEm: new Date() };
        const gravou = lido ? await fs.atualizarSeVersao(caminho, dados, lido.versao) : await fs.criarSeNaoExiste(caminho, dados);
        if (gravou) {
          await gravarLogPdv(fs, lojaId, { ...quem, acao: 'CADASTRO_RELAMPAGO', autorizadoPor: autorizado, detalhes: { produtoId: produto.id, nome: nomeProd, precoCentavos: preco, codigoBarras: codigoBarras || null, estoque } });
          await verificarEstoqueSeguranca(fs, lojaId, lojaPlano, { produtos: [...produtos, produto] });
          return jsonResponse({ ok: true, produto });
        }
      }
      throw new ErroPedido('Muitas mudanças no cardápio ao mesmo tempo. Tente de novo.', 409);
    }

    // ---------- Entrada rápida de estoque (mercadoria chegou), com PIN ----------
    if (acao === 'entradaEstoque') {
      const produtoId = String(corpo.produtoId || '');
      if (!/^[A-Za-z0-9_-]{1,60}$/.test(produtoId)) throw new ErroPedido('Produto inválido.');
      const qtd = Number(corpo.quantidade);
      if (!Number.isInteger(qtd) || qtd < 1 || qtd > 100000) throw new ErroPedido('Quantidade inválida: só unidades inteiras.');
      const variacao = typeof corpo.variacao === 'string' ? corpo.variacao.slice(0, 80) : '';
      const autorizado = await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin, 'entrada de estoque', quem);
      const r = await mexerNoEstoque(fs, lojaId, await fs.ler(base), {
        forcar: variacao ? [] : [produtoId],
        calc: (p, atual) => (!variacao && p.id === produtoId ? atual + qtd : undefined),
        grade: (p) => (variacao && p.id === produtoId && p.estoqueGrade && variacao in p.estoqueGrade ? { [variacao]: qtd } : null)
      });
      const res = r && r[produtoId] !== undefined ? (variacao ? r[produtoId][variacao] : r[produtoId]) : undefined;
      if (res === undefined) throw new ErroPedido('Produto não encontrado.', 404);
      try { await fs.criarSeNaoExiste(`${base}/estoqueAjustes/${Date.now()}_${uid.slice(0, 8)}_${crypto.randomUUID().slice(0, 6)}`, { produtoId, ...(variacao ? { variacao } : {}), acao: 'delta', delta: qtd, motivo: 'reposicao', por: uid, em: new Date(), resultado: res }); } catch (_) {}
      await gravarLogPdv(fs, lojaId, { ...quem, acao: 'ENTRADA_ESTOQUE', autorizadoPor: autorizado, detalhes: { produtoId, variacao: variacao || null, quantidade: qtd, ficou: res } });
      return jsonResponse({ ok: true, estoque: res });
    }

    // ---------- Catálogo: o servidor confere e grava (v308) ----------
    // Item à venda sem nome ou sem preço nunca entra: produto vazio não vai à vitrine.
    // Pausado/rascunho pode estar incompleto, porque não está à venda.
    // v314: conflito de edição (foto da abertura), preço abaixo do custo só
    // com confirmação explícita, custos junto e histórico de quem mudou o quê.
    if (acao === 'salvarCardapio') {
      if (papel !== 'dono' && !(ctxEq.permissoes && ctxEq.permissoes.produtos)) throw new ErroPedido('Você não tem permissão de Produtos e preços. Peça ao dono para liberar em Equipe.', 403);
      const categorias = Array.isArray(corpo.categorias) ? corpo.categorias : null;
      const produtos = Array.isArray(corpo.produtos) ? corpo.produtos : null;
      const erro = erroCardapioParaSalvar(categorias, produtos);
      if (erro) throw new ErroPedido(erro, 400);
      const caminho = `${base}/publico/cardapio_completo`;
      const atual = await fs.ler(caminho).catch(() => null);
      // Conflito: outra pessoa salvou desde que esta tela abriu. Produto novo
      // do caixa não é conflito (entra junto); mudança em produto que já
      // existia é — e nunca é sobrescrita em silêncio.
      if (atual && corpo.baseHashes && typeof corpo.baseHashes === 'object' && !corpo.confirmouConflito) {
        const daTela = new Map(produtos.filter(x => x && x.id).map(x => [x.id, hashCatalogoServidor([], [x])]));
        const mexidosPorOutro = (atual.produtos || []).filter(x => x && x.id in corpo.baseHashes
          && hashCatalogoServidor([], [x]) !== String(corpo.baseHashes[x.id])
          && hashCatalogoServidor([], [x]) !== daTela.get(x.id));
        const excluidosPorOutro = Object.keys(corpo.baseHashes)
          .filter(id => !(atual.produtos || []).some(x => x && x.id === id) && daTela.has(id));
        if (mexidosPorOutro.length || excluidosPorOutro.length)
          throw new ErroPedido(`Outra pessoa salvou alterações enquanto você editava (${[...mexidosPorOutro.map(x => x.nome || x.id), ...excluidosPorOutro].slice(0, 5).join(', ')}). Recarregue a tela para ver o que mudou, ou confirme que quer manter as suas alterações por cima.`, 409);
      }
      // Produto criado no caixa enquanto a tela estava aberta entra junto, não some
      const idsNaAbertura = new Set(Array.isArray(corpo.idsNaAbertura) ? corpo.idsNaAbertura.map(String) : []);
      const daqui = new Set(produtos.map(p => p && p.id));
      const novos = ((atual && atual.produtos) || []).filter(x => x && !idsNaAbertura.has(x.id) && !daqui.has(x.id) && !x.excluido);
      const erroNovos = erroCardapioParaSalvar(categorias, novos);
      const novosOk = erroNovos ? [] : novos;
      const categoriasFinais = [...categorias];
      const categoriasNovas = [];
      novosOk.forEach(x => {
        if (!categoriasFinais.some(c => c && c.id === x.categoriaId)) {
          const cat = ((atual && atual.categorias) || []).find(c => c && c.id === x.categoriaId);
          if (cat) { categoriasFinais.push(cat); categoriasNovas.push(cat); }
        }
      });
      const erroCodigoJunto = erroCodigoBarrasProdutos([...produtos, ...novosOk]);
      if (erroCodigoJunto) throw new ErroPedido(erroCodigoJunto, 400);
      const produtosPreservados = preservarEstoqueCardapio(produtos, (atual && atual.produtos) || [], corpo.idsEstoqueEditado);
      // Oferta: a contagem de vendidos é do servidor (venda), nunca da tela
      const vendidosServidor = new Map(((atual && atual.produtos) || []).filter(x => x && x.oferta).map(x => [x.id, Math.max(0, Math.round(Number(x.oferta.vendidos) || 0))]));
      produtosPreservados.forEach(x => {
        if (x && x.oferta && Number(x.oferta.limiteQtd) > 0 && !corpo.zerarVendidosOferta)
          x.oferta = { ...x.oferta, vendidos: vendidosServidor.get(x.id) || 0 };
      });
      // Custos junto (quando a tela conseguiu ler): margem conferida aqui
      const caminhoCustos = `${base}/segredos/custos`;
      const custosAntes = ((await fs.ler(caminhoCustos).catch(() => null)) || {}).produtos || {};
      let custosFinais = custosAntes;
      if (corpo.custos && typeof corpo.custos === 'object') {
        const idsValidos = new Set([...produtosPreservados, ...novosOk].map(x => x && x.id));
        custosFinais = Object.fromEntries(Object.entries(corpo.custos).slice(0, 3000)
          .filter(([k, v]) => idsValidos.has(k) && Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) <= 10000000)
          .map(([k, v]) => [k, Number(v)]));
      }
      const abaixo = produtosAbaixoDoCustoServidor(produtosPreservados, custosFinais);
      if (abaixo.length && !corpo.confirmouAbaixoDoCusto)
        throw new ErroPedido(`Preço abaixo do custo em: ${abaixo.slice(0, 5).join(', ')}${abaixo.length > 5 ? ` e mais ${abaixo.length - 5}` : ''}. Você perde dinheiro em cada venda. Corrija o preço ou o custo, ou confirme na tela que quer vender assim mesmo.`, 400);
      // Histórico: quem alterou o quê e quando, de → para (últimos 500)
      const em = new Date().toISOString();
      const historicoNovos = historicoDeCatalogosServidor((atual && atual.produtos) || [], [...produtosPreservados, ...novosOk], nome, em)
        .filter(h => !(h.campo === 'novo' && novosOk.some(x => x.id === h.produtoId))); // produto do caixa já tem o log dele
      for (const [id, custoNovo] of Object.entries(custosFinais)) {
        const custoAntes = Number(custosAntes[id]) || 0;
        if (custoAntes !== custoNovo) {
          const prod = produtosPreservados.find(x => x.id === id);
          historicoNovos.push({ produtoId: id, produtoNome: String((prod && prod.nome) || '').slice(0, 80),
            campo: 'custo', rotulo: 'Custo', de: custoAntes ? textoCentavosHistSrv(custoAntes) : 'sem custo',
            para: textoCentavosHistSrv(custoNovo), por: String(nome || '').slice(0, 60), em });
        }
      }
      const caminhoHist = `${base}/segredos/historicoProdutos`;
      const histAntes = historicoNovos.length ? (((await fs.ler(caminhoHist).catch(() => null)) || {}).itens || []) : [];
      const escritas = [];
      if (atual) escritas.push({ caminho: `${base}/publico/cardapio_backup`, dados: { categorias: atual.categorias || [], produtos: atual.produtos || [], salvoEm: new Date(),
        rotulo: historicoNovos.length ? `${historicoNovos.length} alteração(ões) de produto` : 'salvamento do catálogo', salvoPor: String(nome || '').slice(0, 60) } });
      escritas.push({ caminho, dados: { categorias: categoriasFinais, produtos: [...produtosPreservados, ...novosOk], atualizadoEm: new Date() } });
      if (corpo.custos && typeof corpo.custos === 'object')
        escritas.push({ caminho: caminhoCustos, dados: { produtos: custosFinais, atualizadoEm: new Date() } });
      if (historicoNovos.length)
        escritas.push({ caminho: caminhoHist, dados: { itens: [...historicoNovos, ...histAntes].slice(0, 500), atualizadoEm: new Date() } });
      await fs.gravarJuntos(escritas);
      await verificarEstoqueSeguranca(fs, lojaId, lojaPlano, { produtos: [...produtosPreservados, ...novosOk] });
      return jsonResponse({ ok: true, novos: novosOk, categoriasNovas, sincronizadoEm: em,
        hash: hashCatalogoServidor(categoriasFinais, [...produtosPreservados, ...novosOk]) });
    }

    // ---------- Histórico dos produtos (só o dono): quem mudou o quê ----------
    if (acao === 'historicoProdutos') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono vê o histórico dos produtos.', 403);
      const doc = await fs.ler(`${base}/segredos/historicoProdutos`).catch(() => null);
      return jsonResponse({ itens: ((doc && doc.itens) || []).slice(0, 500) });
    }

    // ---------- Custo dos produtos (fora do cardápio público): o dono grava e lê ----------
    if (acao === 'custos' || acao === 'salvarCustos') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono vê os custos.', 403);
      const caminho = `${base}/segredos/custos`;
      if (acao === 'custos') return jsonResponse({ custos: ((await fs.ler(caminho)) || {}).produtos || {} });
      const entrada = corpo.custos && typeof corpo.custos === 'object' ? corpo.custos : {};
      const produtos = Object.fromEntries(Object.entries(entrada).slice(0, 3000)
        .filter(([k, v]) => /^[A-Za-z0-9_-]{1,60}$/.test(k) && Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) <= 10000000).map(([k, v]) => [k, Number(v)]));
      const antes = ((await fs.ler(caminho).catch(() => null)) || {}).produtos || {};
      const em = new Date().toISOString();
      const mudancas = Object.entries(produtos).filter(([k, v]) => (Number(antes[k]) || 0) !== v)
        .map(([k, v]) => ({ produtoId: k, produtoNome: '', campo: 'custo', rotulo: 'Custo',
          de: Number(antes[k]) > 0 ? textoCentavosHistSrv(antes[k]) : 'sem custo', para: textoCentavosHistSrv(v),
          por: String(nome || '').slice(0, 60), em }));
      const escritas = [{ caminho, dados: { produtos, atualizadoEm: new Date() } }];
      if (mudancas.length) {
        const caminhoHist = `${base}/segredos/historicoProdutos`;
        const histAntes = (((await fs.ler(caminhoHist).catch(() => null)) || {}).itens || []);
        escritas.push({ caminho: caminhoHist, dados: { itens: [...mudancas, ...histAntes].slice(0, 500), atualizadoEm: new Date() } });
      }
      await fs.gravarJuntos(escritas);
      return jsonResponse({ ok: true });
    }

    throw new ErroPedido('Ação inválida.');
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message, ...(err.extra || {}) }, err.status);
    console.error('pdvApi', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível concluir agora.' }, 500);
  }
}

// Cliente pede ajuda com o pedido (veio errado, faltou item, atrasou...). O ID do pedido funciona como senha do link.
// Grava no pedido: ajudaCliente { motivo, texto, em } e ajudaAberta = true (o balcão vê na hora e marca como resolvido).
const MOTIVOS_AJUDA = { errado: 'Pedido veio errado', faltando: 'Faltou item', atrasado: 'Pedido atrasado', qualidade: 'Problema na qualidade', outro: 'Outro problema' };
async function pedidoAjuda(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`ajd:${ip}`, 5)) throw new ErroPedido('Muitas tentativas. Aguarde alguns minutos ou chame a loja no WhatsApp.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const motivo = Object.prototype.hasOwnProperty.call(MOTIVOS_AJUDA, corpo.motivo) ? corpo.motivo : null;
    if (!motivo) throw new ErroPedido('Escolha o que aconteceu.');
    const texto = String(corpo.texto || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 300);
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, corpo.slug);
    const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
    const p = await fs.ler(caminho);
    if (!p || p.status === 'aguardando_pagamento') throw new ErroPedido('Pedido não encontrado.', 404);
    const criado = Date.parse(p.criadoEm) || 0;
    if (criado && Date.now() - criado > 3 * 24 * 60 * 60 * 1000) throw new ErroPedido('Este pedido é de mais de 3 dias atrás. Fale com a loja pelo WhatsApp.', 409);
    if (p.ajudaAberta && p.ajudaCliente && Date.now() - (Date.parse(p.ajudaCliente.em) || 0) < 10 * 60 * 1000) return jsonResponse({ ok: true, jaAvisado: true });
    await fs.atualizar(caminho, { ajudaCliente: { motivo, motivoTexto: MOTIVOS_AJUDA[motivo], texto, em: new Date() }, ajudaAberta: true });
    return jsonResponse({ ok: true });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('pedidoAjuda', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível avisar a loja agora.' }, 500);
  }
}

// Chat da entrega: a mensagem do CLIENTE (sem login) passa por aqui, com limite, para ninguém lotar o chat com um robô.
// Limites: 20 por IP a cada 10 min, 60 por pedido e 1,5 s entre uma e outra. O motoboy continua gravando direto (tem login).
// =====================================================================
// 🔒 ACOMPANHAMENTO DO PEDIDO SEM EXPOR TELEFONE NEM ENDEREÇO (auditoria B2, 17/12/2026)
// O documento do pedido não abre mais para quem só tem o link: a página pergunta aqui.
// - sem a chave do cliente: status, itens, total, Pix e chat; sem nome, WhatsApp, endereço, pino nem posição do motoboy.
// - com a chave (o aparelho que fez o pedido guarda; o link que a loja manda leva em #k=): vê tudo do próprio pedido.
// =====================================================================
const CAMPOS_PESSOAIS = ['clienteNome', 'clienteWhatsapp', 'enderecoTexto', 'enderecoPartes', 'destinoCoords', 'coordsBaixa',
  'recebedorNome', 'recebedorWhats', 'observacao', 'gpsAtualizadoEm', 'tentativaAusente', 'chegouLocal', 'fiscal'];
const CAMPOS_INTERNOS = ['chaveAcomp', 'clienteUid', 'operadorId', 'operadorNome', 'canceladoPor', 'autorizacaoId', 'autorizacaoDescontoId', 'autorizacaoConsumoId',
  'autorizacaoPrecoId', 'trocasPagamento', 'formaPagamentoAntes', 'repasseMotoboyCentavos', 'repasseCalc', 'acertoId', 'pixConferidoPor',
  'devolvidoLojaPor', 'devolucaoPix', 'chatClienteQtd', 'chatClienteEm', 'reservadoPor', 'reservadoEm', 'turnoId', 'estornoNoTurnoId',
  // marcas da loja sobre o cliente e dados do entregador: só a equipe vê (o cliente via "clienteRestrito" no link do pedido)
  'clienteRestrito', 'clienteVip', 'clientePedidosAntes', 'reservadoNome', 'repasseMotoboyStatus'];
function igualSeguro(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// ⏱ Hora prevista (ISO) a partir do "faltam X s" do motoboy e da hora em que a posição chegou; null sem previsão.
function previsaoEmDoPedido(c, gpsAtualizadoEm, agoraMs) {
  if (!c || c.chegou || c.naLoja) return null;
  const envio = Date.parse(gpsAtualizadoEm || '');
  const falta = Number(c.faltaSeg);
  if (!Number.isFinite(envio) || c.faltaSeg === undefined || c.faltaSeg === null || !Number.isFinite(falta) || falta < 0 || falta > 4 * 3600) return null;
  const idadeMs = agoraMs - envio;
  if (idadeMs < -60000 || idadeMs > 15 * 60000) return null;
  return new Date(envio + falta * 1000).toISOString();
}
async function acompanharPedido(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    // a página pergunta a cada 4 a 8 s enquanto o pedido está aberto; o limite só segura abuso
    if (!dentroDoLimite(`acomp:${ip}`, 600)) throw new ErroPedido('Muitas consultas seguidas. Aguarde alguns minutos.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(pedidoId)) throw new ErroPedido('Pedido não encontrado.', 404);
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, corpo.slug);
    const p = await fs.ler(`lojas/${lojaId}/pedidos/${pedidoId}`);
    if (!p) throw new ErroPedido('Pedido não encontrado.', 404);
    const dono = igualSeguro(corpo.chave, p.chaveAcomp);
    const saida = { ...p };
    for (const k of CAMPOS_INTERNOS) delete saida[k];
    if (!dono) for (const k of CAMPOS_PESSOAIS) delete saida[k];
    // o chat só precisa saber que há um entregador
    if (saida.motoboyId) saida.motoboyId = 'sim';
    // 📍 Rastreio desligado pelo Master (loja.recursos.gps = 'off'): a posição do motoboy não sai daqui (antes só a tela travava)
    if (saida.motoboyCoords && !recursoLiberado(await fs.ler(`lojas/${lojaId}`), 'gps')) { delete saida.motoboyCoords; delete saida.gpsAtualizadoEm; }
    // ⏱ Previsão de chegada: o app do motoboy manda "faltam X s" contados do envio da posição (gpsAtualizadoEm).
    // Aqui vira a hora prevista (previsaoEm), pelo relógio do servidor. Posição com mais de 15 min: sem previsão.
    if (saida.motoboyCoords) {
      const previsaoEm = previsaoEmDoPedido(saida.motoboyCoords, p.gpsAtualizadoEm, Date.now());
      const { faltaSeg, ...resto } = saida.motoboyCoords;
      saida.motoboyCoords = { ...resto, ...(previsaoEm ? { previsaoEm } : {}) };
    }
    // sem a chave: a posição do motoboy perto da casa mostraria o endereço; fica só "está chegando", quantas paradas faltam e a hora prevista
    if (saida.motoboyCoords && !dono) {
      const c = saida.motoboyCoords;
      saida.motoboyCoords = { ...(c.naLoja ? { naLoja: true } : {}), ...(c.chegou ? { chegou: true } : {}), ...(Number(c.antes) >= 1 ? { antes: Number(c.antes) } : {}), ...(c.previsaoEm ? { previsaoEm: c.previsaoEm } : {}) };
    }
    return jsonResponse({ pedido: saida, completo: dono });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('acompanhar', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível carregar o pedido agora.' }, 500);
  }
}

// M3 (auditoria): impressão digital do endereço (rua + número), sem acento, pontuação nem "Rua/Av.".
// Guarda só o hash em lojas/{l}/enderecosPedidos/{hash} (o Firebase não deixa o app ler essa coleção).
async function chaveEndereco(partes) {
  if (!partes || typeof partes !== 'object') return null;
  const rua = String(partes.rua || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/^(rua|r|avenida|av|travessa|tv|alameda|al|estrada|est|rodovia|rod|praca|pca)\b\.?\s*/, '').replace(/[^a-z0-9]/g, '');
  const num = String(partes.numero || '').replace(/\D/g, '').replace(/^0+/, '');
  if (!rua || !num) return null;
  // Rua de nome curto ("Rua A", "Rua 3") se repete em vários bairros: junta o CEP (ou o bairro) para não confundir
  let base = `${rua}|${num}`;
  if (rua.length < 3) {
    const cep = String(partes.cep || '').replace(/\D/g, '');
    const bairro = String(partes.bairro || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cep.length === 8) base += `|${cep}`; else if (bairro.length >= 3) base += `|${bairro}`; else return null;
  }
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(base)));
  return [...h.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// O número também vai só como hash nessa coleção (nada de telefone em claro; a anonimização da LGPD não precisa limpar)
async function chaveWhats(whatsapp) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`w|${whatsapp}`)));
  return [...h.slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function chatClienteEnviar(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`chat:${ip}`, 20)) throw new ErroPedido('Muitas mensagens seguidas. Aguarde alguns minutos.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const texto = String(corpo.texto || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 300);
    if (!texto) throw new ErroPedido('Escreva a mensagem.');
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, corpo.slug);
    const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
    const p = await fs.ler(caminho);
    if (!p) throw new ErroPedido('Pedido não encontrado.', 404);
    if (p.status !== 'entrega') throw new ErroPedido('O chat está fechado para este pedido.', 409);
    const qtd = Number(p.chatClienteQtd) || 0;
    if (qtd >= 60) throw new ErroPedido('Limite de mensagens deste pedido atingido. Ligue para a loja se precisar.', 429);
    if (Date.now() - (Date.parse(p.chatClienteEm) || 0) < 1500) throw new ErroPedido('Espere um instante antes de mandar outra.', 429);
    await fs.atualizar(caminho, { chatClienteQtd: qtd + 1, chatClienteEm: new Date() });
    await fs.criarSeNaoExiste(`${caminho}/chat_entrega/cli-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`, { de: 'cliente', texto }, ['criadoEm']);
    return jsonResponse({ ok: true });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('chatCliente', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível enviar agora.' }, 500);
  }
}

// Quem pode usar o chat e os avisos da entrega: motoboy cadastrado OU alguém da equipe (dono/balcão que pegou a entrega
// no app do entregador). O pedido ainda precisa estar com essa pessoa (p.motoboyId === uid), conferido em cada rota.
async function lerEntregadorOuEquipe(fs, lojaId, uid) {
  return (await fs.ler(`lojas/${lojaId}/entregadores/${uid}`)) || (await fs.ler(`lojas/${lojaId}/equipe/${uid}`));
}

// Chat da entrega: mensagem do MOTOBOY (com login). Grava no chat e manda notificação ao celular do cliente
// (se ele ativou as notificações), para ele ver mesmo com a página do pedido fechada. Sem WhatsApp.
async function chatMotoboyEnviar(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId) || !/^[A-Za-z0-9_-]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const texto = String(corpo.texto || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 300);
    if (!texto) throw new ErroPedido('Escreva a mensagem.');
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo.', 401); }
    if (!dentroDoLimite(`chatmb:${usuario.sub}`, 40)) throw new ErroPedido('Muitas mensagens seguidas. Aguarde alguns minutos.', 429);
    const fs = await firestore(env);
    const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
    const [entregador, p] = await Promise.all([lerEntregadorOuEquipe(fs, lojaId, usuario.sub), fs.ler(caminho)]);
    if (!entregador || !p || p.motoboyId !== usuario.sub) throw new ErroPedido('Sem permissão para este pedido.', 403);
    if (p.status !== 'entrega') throw new ErroPedido('O chat está fechado para este pedido.', 409);
    const agora = Date.now();
    await fs.criarSeNaoExiste(`${caminho}/chat_entrega/mb-${agora}-${crypto.randomUUID().slice(0, 8)}`, { de: 'motoboy', texto }, ['criadoEm']);

    // Notificação no celular do cliente (no máximo 1 a cada 3 s; a nova substitui a anterior na tela)
    let push = false;
    const ultimo = Date.parse(p.chatPushEm) || 0;
    if (env.VAPID_PRIVATE_JWK && agora - ultimo >= 3000) {
      try {
        const [ins, loja] = await Promise.all([fs.ler(`lojas/${lojaId}/pushPedidos/${pedidoId}`), fs.ler(`lojas/${lojaId}`)]);
        if (ins) {
          await fs.atualizar(caminho, { chatPushEm: new Date(agora) });
          const slug = /^[a-z0-9-]{2,40}$/.test(ins.slug || '') ? ins.slug : '';
          const st = await enviarPush(env, ins, { title: `💬 Entregador${loja && loja.nome ? ' · ' + String(loja.nome).slice(0, 40) : ''}`, body: texto.slice(0, 140), url: `/${slug}/pedido/${pedidoId}`, tag: `pedido-${pedidoId}-chat`, icon: `/${slug}/icone.svg` }, new URL(request.url).origin);
          push = st >= 200 && st < 300;
        }
      } catch (e) { console.error('chat push', e && e.message); }
    }
    return jsonResponse({ ok: true, push });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('chatMotoboy', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível enviar agora.' }, 500);
  }
}

// Retirada: o cliente avisa "Cheguei no balcão". O ID do pedido (longo e aleatório) funciona como senha do link.
async function clienteChegou(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`chg:${ip}`)) throw new ErroPedido('Muitas tentativas. Aguarde um pouco.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, corpo.slug);
    const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
    const p = await fs.ler(caminho);
    if (!p || p.tipoEntrega !== 'retirada' || !['novo', 'preparo'].includes(p.status)) throw new ErroPedido('Este pedido não está aguardando retirada.', 409);
    if (!p.clienteChegouEm) await fs.atualizar(caminho, { clienteChegouEm: new Date() });
    return jsonResponse({ ok: true });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('clienteChegou', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível avisar agora.' }, 500);
  }
}

// Motoboy chegou e o cliente não atendeu: registra a tentativa (hora + GPS) para o balcão ligar.
// O pedido continua com ele (vai para o fim da rota); não conta como ausência até o balcão confirmar.
async function tentativaEntrega(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId) || !/^[A-Za-z0-9_-]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo.', 401); }
    const fs = await firestore(env);
    const [entregador, p] = await Promise.all([lerEntregadorOuEquipe(fs, lojaId, usuario.sub), fs.ler(`lojas/${lojaId}/pedidos/${pedidoId}`)]);
    if (!entregador || !p || p.motoboyId !== usuario.sub || p.status !== 'entrega') throw new ErroPedido('Sem permissão para este pedido.', 403);
    const c = corpo.coords && Number.isFinite(Number(corpo.coords.lat)) && Number.isFinite(Number(corpo.coords.lng)) ? { lat: Number(corpo.coords.lat), lng: Number(corpo.coords.lng) } : null;
    // ⏱ Quanto tempo o motoboy esperou na porta (desde o "Cheguei"), para a loja ver
    const chegou = p.chegouLocal && p.chegouLocal.em ? new Date(p.chegouLocal.em).getTime() : 0;
    const esperaMin = chegou ? Math.max(0, Math.min(180, Math.round((Date.now() - chegou) / 60000))) : null;
    await fs.atualizar(`lojas/${lojaId}/pedidos/${pedidoId}`, { tentativaAusente: { em: new Date(), coords: c, esperaMin }, tentativasAusente: (Number(p.tentativasAusente) || 0) + 1 });
    return jsonResponse({ ok: true });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('tentativaEntrega', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível registrar.' }, 500);
  }
}

// 🆘 Imprevisto na rua (queda, pneu furado, rua alagada, risco): marca as entregas que estão com o motoboy,
// para o balcão ver na hora com a localização. "resolvido: true" fecha o aviso. Nunca liga para ninguém sozinho.
async function imprevistoMotoboy(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const ids = Array.isArray(corpo.pedidoIds) ? [...new Set(corpo.pedidoIds.map(String))].slice(0, 10) : [];
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId) || !ids.length || ids.some(id => !/^[A-Za-z0-9_-]{6,100}$/.test(id))) throw new ErroPedido('Pedido inválido.');
    const resolvido = corpo.resolvido === true;
    const tipo = String(corpo.tipo || '').replace(/[<>]/g, '').trim().slice(0, 120);
    if (!resolvido && tipo.length < 3) throw new ErroPedido('Escolha o que aconteceu.');
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo.', 401); }
    const fs = await firestore(env);
    const [entregador, ...pedidos] = await Promise.all([lerEntregadorOuEquipe(fs, lojaId, usuario.sub), ...ids.map(id => fs.ler(`lojas/${lojaId}/pedidos/${id}`))]);
    if (!entregador) throw new ErroPedido('Sem permissão.', 403);
    const meus = ids.filter((id, i) => pedidos[i] && pedidos[i].motoboyId === usuario.sub && pedidos[i].status === 'entrega');
    if (!meus.length) throw new ErroPedido('Nenhuma entrega sua em rota agora.', 409);
    const agora = new Date();
    const c = corpo.coords && Number.isFinite(Number(corpo.coords.lat)) && Number.isFinite(Number(corpo.coords.lng)) ? { lat: Number(corpo.coords.lat), lng: Number(corpo.coords.lng) } : null;
    const data = (v) => (v ? new Date(v) : null);
    await Promise.all(meus.map(id => {
      const im = pedidos[ids.indexOf(id)].imprevisto;
      if (resolvido && !(im && im.em)) return null;
      return fs.atualizar(`lojas/${lojaId}/pedidos/${id}`, {
        imprevisto: resolvido
          ? { tipo: String(im.tipo || ''), em: data(im.em), coords: im.coords || null, motoboyNome: String(im.motoboyNome || ''), vistoEm: data(im.vistoEm), resolvidoEm: agora }
          : { tipo, em: agora, coords: c, motoboyNome: String(entregador.nome || '').slice(0, 60), vistoEm: null, resolvidoEm: null }
      });
    }));
    return jsonResponse({ ok: true, pedidos: meus.length });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('imprevistoMotoboy', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível avisar a loja.' }, 500);
  }
}

// 📣 Entregador chegou e pede para a LOJA avisar o cliente (ele não vê o telefone do cliente).
// Marca o pedido (o balcão recebe bipe + cartão de 1 clique), escreve no chat da entrega e manda push ao cliente.
// Se a loja tiver a API oficial do WhatsApp configurada (WHATSAPP_TOKEN + WHATSAPP_PHONE_ID + WHATSAPP_TEMPLATE_CHEGADA),
// o aviso pelo WhatsApp sai sozinho; senão o balcão manda com 1 clique.
async function notificarChegada(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId) || !/^[A-Za-z0-9_-]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo.', 401); }
    const fs = await firestore(env);
    const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
    const [entregador, p] = await Promise.all([lerEntregadorOuEquipe(fs, lojaId, usuario.sub), fs.ler(caminho)]);
    if (!entregador || !p || p.motoboyId !== usuario.sub || p.status !== 'entrega') throw new ErroPedido('Sem permissão para este pedido.', 403);
    const ultimo = p.avisoChegadaEm ? (new Date(p.avisoChegadaEm).getTime() || 0) : 0;
    if (Date.now() - ultimo < 40000) return jsonResponse({ ok: true, repetido: true });
    const agora = new Date();
    const dados = { avisoChegadaSolicitado: true, avisoChegadaEm: agora };
    // ⏱ Comprovante de espera: a PRIMEIRA chegada fica gravada (hora do servidor + GPS) e não muda mais
    if (!p.chegouLocal) {
      const cc = corpo.coords && Number.isFinite(Number(corpo.coords.lat)) && Number.isFinite(Number(corpo.coords.lng)) ? { lat: Number(corpo.coords.lat), lng: Number(corpo.coords.lng) } : null;
      dados.chegouLocal = { em: agora, coords: cc };
    }

    // WhatsApp automático (só com a API oficial configurada pelo dono)
    let whatsAuto = false;
    const numero = String(p.clienteWhatsapp || '').replace(/\D/g, '');
    if (env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID && env.WHATSAPP_TEMPLATE_CHEGADA && numero.length >= 10) {
      try {
        const r = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(env.WHATSAPP_PHONE_ID)}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.WHATSAPP_TOKEN}` },
          body: JSON.stringify({ messaging_product: 'whatsapp', to: numero.startsWith('55') ? numero : '55' + numero, type: 'template',
            template: { name: env.WHATSAPP_TEMPLATE_CHEGADA, language: { code: 'pt_BR' } } })
        });
        whatsAuto = r.ok;
      } catch (_) {}
    }
    if (whatsAuto) { dados.avisoChegadaWhatsAuto = true; dados.avisoChegadaAtendidoEm = agora; }
    else dados.avisoChegadaWhatsAuto = false;
    await fs.atualizar(caminho, dados);

    // Mensagem no chat da entrega (o cliente vê na página do pedido)
    try {
      await fs.criarSeNaoExiste(`${caminho}/chat_entrega/chegada-${agora.getTime()}`, { de: 'motoboy', texto: '📣 Cheguei no seu endereço! A loja também foi avisada.' }, ['criadoEm']);
    } catch (e) { console.error('chegada chat', e && e.message); }

    // Push para o celular do cliente (se ele ativou as notificações)
    let push = false;
    if (env.VAPID_PRIVATE_JWK) {
      try {
        const [ins, loja] = await Promise.all([fs.ler(`lojas/${lojaId}/pushPedidos/${pedidoId}`), fs.ler(`lojas/${lojaId}`)]);
        if (ins) {
          const slug = /^[a-z0-9-]{2,40}$/.test(ins.slug || '') ? ins.slug : '';
          const st = await enviarPush(env, ins, { title: `${(loja && loja.nome) || 'Seu pedido'}: o entregador chegou! 🛵📍`, body: 'Ele está no seu endereço. Toque para abrir o chat.', url: `/${slug}/pedido/${pedidoId}`, tag: `pedido-${pedidoId}-chegada`, icon: `/${slug}/icone.svg` }, new URL(request.url).origin);
          push = st >= 200 && st < 300;
        }
      } catch (e) { console.error('chegada push', e && e.message); }
    }
    return jsonResponse({ ok: true, whatsAuto, push });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('notificarChegada', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível avisar.' }, 500);
  }
}

// Chave com o maior número num mapa de contagem ({ sex: 5, sab: 2 } → 'sex'); null se vazio
function maiorChave(m) {
  if (!m || typeof m !== 'object') return null;
  let melhor = null, n = 0;
  for (const [k, v] of Object.entries(m)) if (Number(v) > n) { n = Number(v); melhor = k; }
  return melhor;
}

// Painel: lista de clientes (dono e balcão) e anonimização a pedido do cliente (LGPD, só o dono)
async function painelClientes(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const { fs, papel } = await usuarioDaEquipe(request, env, lojaId, ['dono', 'balcao']);
    const loja = await fs.ler(`lojas/${lojaId}`);
    const fid = loja && loja.fidelidade && loja.fidelidade.ativo ? loja.fidelidade : null;
    // Ocorrência do motoboy: o balcão decide se foi culpa do cliente (ausente / endereço inexistente)
    if (corpo.acao === 'ocorrencia') {
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9_-]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
      const caminho = `lojas/${lojaId}/pedidos/${pedidoId}`;
      const lido = await fs.lerComVersao(caminho);
      if (!lido || lido.dados.status !== 'ocorrencia') throw new ErroPedido('Este pedido não está com ocorrência.', 409);
      if (lido.dados.ocorrenciaRevisada) return jsonResponse({ ok: true, jaRevisado: true });
      const culpa = corpo.culpaCliente === true;
      if (!(await fs.atualizarSeVersao(caminho, { ocorrenciaRevisada: culpa ? 'cliente' : 'loja' }, lido.versao))) return jsonResponse({ ok: true, jaRevisado: true });
      const wa = String(lido.dados.clienteWhatsapp || '').replace(/\D/g, '');
      let ausencias = 0;
      if (culpa && wa.length >= 10) ausencias = (await fs.incrementar(`lojas/${lojaId}/clientes/${wa}`, { ausenciasSeguidas: 1, ausenciasTotal: 1 }, { whatsapp: wa })).ausenciasSeguidas;
      return jsonResponse({ ok: true, ausencias, restrito: ausencias >= 2 });
    }
    if (corpo.acao === 'liberarCliente') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono pode liberar.', 403);
      const wa = String(corpo.whatsapp || '').replace(/\D/g, '');
      if (wa.length < 10 || wa.length > 13) throw new ErroPedido('WhatsApp inválido.');
      await fs.incrementar(`lojas/${lojaId}/clientes/${wa}`, {}, { ausenciasSeguidas: 0 });
      return jsonResponse({ ok: true });
    }
    if (corpo.acao === 'anonimizar') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono pode apagar os dados de um cliente.', 403);
      const wa = String(corpo.whatsapp || '').replace(/\D/g, '');
      if (wa.length < 10 || wa.length > 13) throw new ErroPedido('WhatsApp inválido.');
      const pedidos = await fs.consultarIgual(`lojas/${lojaId}`, 'pedidos', 'clienteWhatsapp', wa, 500);
      const emAndamento = pedidos.filter(x => ['novo', 'preparo', 'entrega', 'aguardando_pagamento', 'agendado'].includes(x.status));
      if (emAndamento.length) throw new ErroPedido('Este cliente tem um pedido em andamento. Conclua antes de apagar os dados.', 409);
      // Pedidos continuam no histórico (valores), mas sem nome, telefone e endereço
      await fs.atualizarVarios(pedidos.map(x => ({ caminho: `lojas/${lojaId}/pedidos/${x.id}`, dados: { clienteNome: 'Cliente anonimizado', clienteWhatsapp: '', enderecoTexto: x.tipoEntrega === 'entrega' ? 'Endereço removido (LGPD)' : (x.enderecoTexto || ''), destinoCoords: null, enderecoPartes: null, coordsBaixa: null, motoboyCoords: null, recebedorNome: null, recebedorWhats: null, observacao: null, tentativaAusente: null, chegouLocal: null, imprevisto: null, ajudaCliente: null, ajudaAberta: false, anonimizadoEm: new Date() } })));
      await fs.apagar([`lojas/${lojaId}/clientes/${wa}`, `lojas/${lojaId}/carrinhos/${wa}`]);
      return jsonResponse({ ok: true, pedidos: pedidos.length });
    }
    const clientes = (await fs.listar(`lojas/${lojaId}/clientes`))
      .filter(c => c.whatsapp)
      .map(c => ({
        nome: c.nome || 'Cliente', whatsapp: c.whatsapp, totalPedidos: Number(c.totalPedidos) || 0, pedidosFeitos: Number(c.pedidosFeitos) || 0,
        totalGastoCentavos: Number(c.totalGastoCentavos) || 0, ultimaCompraEm: c.ultimaCompraEm || c.ultimoPedidoEm || null,
        ultimoEnderecoTexto: c.ultimoEnderecoTexto || '', fidelidade: fid ? resumoFidelidade(fid, c) : null,
        optInMarketing: c.optInMarketing === true, ausenciasSeguidas: Number(c.ausenciasSeguidas) || 0,
        diaFavorito: maiorChave(c.dias), horaFavorita: maiorChave(c.horas)
      }))
      .sort((a, b) => b.totalGastoCentavos - a.totalGastoCentavos);
    const hoje = agoraNoFuso((loja && loja.fusoHorario) || 'America/Sao_Paulo', new Date()).dia;
    return jsonResponse({ clientes, hoje, fidelidade: fid ? { meta: Number(fid.meta) || 10 } : null });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('painelClientes', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível carregar.' }, 500);
  }
}

// =====================================================================
// CARRINHO ABANDONADO: o cardápio avisa quando o cliente (com WhatsApp
// preenchido) sai sem finalizar. Só aparece no painel depois de 20 min
// parado; some quando ele faz o pedido ou depois de 3 dias.
// =====================================================================
const CARRINHO_ESPERA_MS = 20 * 60 * 1000;
const CARRINHO_VALIDADE_MS = 3 * 24 * 60 * 60 * 1000;
async function registrarCarrinho(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`car:${ip}`)) throw new ErroPedido('Muitas tentativas.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const whatsapp = String(corpo.whatsapp || '').replace(/\D/g, '');
    const nome = String(corpo.nome || '').trim().slice(0, 80);
    if (whatsapp.length < 10 || whatsapp.length > 13) throw new ErroPedido('WhatsApp inválido.');
    const itensPedidos = Array.isArray(corpo.itens) ? corpo.itens.slice(0, 30) : [];
    if (!itensPedidos.length) throw new ErroPedido('Carrinho vazio.');
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, corpo.slug);
    const [loja, cardapio] = await Promise.all([fs.ler(`lojas/${lojaId}`), fs.ler(`lojas/${lojaId}/publico/cardapio_completo`)]);
    const produtos = (cardapio?.produtos || []).filter(p => !p.excluido);
    const itens = [];
    let totalCentavos = 0;
    for (const it of itensPedidos) {
      const prod = produtos.find(p => p.id === it.produtoId);
      const quantidade = Math.min(50, Math.max(1, Number(it.quantidade) || 1));
      if (!prod) continue;
      try {
        const { unitarioCentavos, detalhes } = calcularItemOficial(prod, it.selecoes || {}, loja);
        itens.push({ nome: nomeNoPedido(prod), quantidade, detalhes });
        totalCentavos += unitarioCentavos * quantidade;
      } catch (_) {}
    }
    if (!itens.length) throw new ErroPedido('Carrinho vazio.');
    const agora = Date.now();
    await fs.gravarJuntos([{ caminho: `lojas/${lojaId}/carrinhos/${whatsapp}`, dados: {
      nome: nome || null, whatsapp, itens, totalCentavos,
      atualizadoEm: new Date(agora), visivelApos: new Date(agora + CARRINHO_ESPERA_MS)
    } }]);
    return jsonResponse({ ok: true });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('registrarCarrinho', err && err.stack || err);
    return jsonResponse({ erro: 'Falhou.' }, 500);
  }
}

async function painelCarrinhos(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const ctxEq = await usuarioDaEquipe(request, env, lojaId, ['dono', 'balcao']);
    const { fs } = ctxEq;
    if (ctxEq.papel === 'balcao') exigirForaDoCaixa(ctxEq, await fs.ler(`lojas/${lojaId}`));
    if (corpo.acao === 'remover') {
      const wa = String(corpo.whatsapp || '').replace(/\D/g, '');
      if (wa.length < 10) throw new ErroPedido('WhatsApp inválido.');
      await fs.apagar([`lojas/${lojaId}/carrinhos/${wa}`]);
      return jsonResponse({ ok: true });
    }
    const agora = Date.now();
    const todos = await fs.listar(`lojas/${lojaId}/carrinhos`);
    const vencidos = todos.filter(c => (Date.parse(c.atualizadoEm) || 0) < agora - CARRINHO_VALIDADE_MS);
    if (vencidos.length) { try { await fs.apagar(vencidos.slice(0, 100).map(c => `lojas/${lojaId}/carrinhos/${c.id}`)); } catch (_) {} }
    const carrinhos = todos
      .filter(c => !vencidos.includes(c) && (Date.parse(c.visivelApos) || 0) <= agora)
      .sort((a, b) => String(b.atualizadoEm).localeCompare(String(a.atualizadoEm)))
      .map(c => ({ whatsapp: c.whatsapp || c.id, nome: c.nome, itens: c.itens || [], totalCentavos: c.totalCentavos || 0, atualizadoEm: c.atualizadoEm }));
    return jsonResponse({ carrinhos });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('painelCarrinhos', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível carregar.' }, 500);
  }
}

// =====================================================================
// NOTIFICAÇÕES NO CELULAR DO CLIENTE (Web Push, padrão aberto e grátis)
// Secret: VAPID_PRIVATE_JWK. A inscrição do aparelho fica em
// lojas/{id}/pushPedidos/{pedidoId} (só o Worker lê).
// =====================================================================
const encPush = new TextEncoder();
const b64uEnc = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uDec = (t) => { const x = String(t).replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(x + '='.repeat((4 - (x.length % 4)) % 4)), c => c.charCodeAt(0)); };
const juntarBytes = (...partes) => { const out = new Uint8Array(partes.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of partes) { out.set(p, o); o += p.length; } return out; };
let vapidCache = { raw: null, key: null, pub: null };
function chavePublicaPush(env) {
  if (!env.VAPID_PRIVATE_JWK) return null;
  try { const j = JSON.parse(env.VAPID_PRIVATE_JWK); return b64uEnc(juntarBytes(new Uint8Array([4]), b64uDec(j.x), b64uDec(j.y))); } catch (_) { return null; }
}
async function chavesVapid(env) {
  if (vapidCache.raw !== env.VAPID_PRIVATE_JWK) {
    const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    vapidCache = { raw: env.VAPID_PRIVATE_JWK, key, pub: juntarBytes(new Uint8Array([4]), b64uDec(jwk.x), b64uDec(jwk.y)) };
  }
  return vapidCache;
}
async function hkdfPush(salt, ikm, info, bytes) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, bytes * 8));
}
// RFC 8291 (aes128gcm)
async function cifrarPush(p256dh, authSecret, texto) {
  const uaPub = b64uDec(p256dh);
  const auth = b64uDec(authSecret);
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdfPush(auth, shared, juntarBytes(encPush.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdfPush(salt, ikm, encPush.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfPush(salt, ikm, encPush.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, juntarBytes(encPush.encode(texto), new Uint8Array([2]))));
  return juntarBytes(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPub.length]), asPub, cifrado);
}
function enderecoPushOk(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:') return false;
    const h = x.hostname;
    return h === 'fcm.googleapis.com' || h === 'updates.push.services.mozilla.com' || h === 'web.push.apple.com'
      || h.endsWith('.push.apple.com') || h.endsWith('.notify.windows.com') || h.endsWith('.push.services.mozilla.com');
  } catch (_) { return false; }
}
async function enviarPush(env, ins, msg, origem) {
  if (!ins || !enderecoPushOk(ins.endpoint) || !ins.p256dh || !ins.auth) return 400;
  const { key, pub } = await chavesVapid(env);
  const agora = Math.floor(Date.now() / 1000);
  const semAss = b64uEnc(encPush.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.' + b64uEnc(encPush.encode(JSON.stringify({ aud: new URL(ins.endpoint).origin, exp: agora + 12 * 3600, sub: origem })));
  const ass = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encPush.encode(semAss));
  const r = await fetch(ins.endpoint, {
    method: 'POST',
    headers: { Authorization: `vapid t=${semAss}.${b64uEnc(ass)}, k=${b64uEnc(pub)}`, TTL: '3600', Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' },
    body: await cifrarPush(ins.p256dh, ins.auth, JSON.stringify(msg))
  });
  return r.status;
}

async function inscreverPush(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT || !env.VAPID_PRIVATE_JWK) throw new ErroPedido('Notificações indisponíveis.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`push:${ip}`)) throw new ErroPedido('Muitas tentativas.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_]{8,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const ins = corpo.inscricao || {};
    const dados = { endpoint: String(ins.endpoint || ''), p256dh: String((ins.keys && ins.keys.p256dh) || ''), auth: String((ins.keys && ins.keys.auth) || '') };
    if (!enderecoPushOk(dados.endpoint) || dados.endpoint.length > 1000 || !dados.p256dh || dados.p256dh.length > 200 || !dados.auth || dados.auth.length > 100) throw new ErroPedido('Inscrição inválida.');
    const fs = await firestore(env);
    const lojaId = await lojaPeloSlug(fs, corpo.slug);
    const pedido = await fs.ler(`lojas/${lojaId}/pedidos/${pedidoId}`);
    if (!pedido) throw new ErroPedido('Pedido não encontrado.', 404);
    if (['concluido', 'cancelado', 'ocorrencia'].includes(pedido.status)) throw new ErroPedido('Este pedido já terminou.', 409);
    await fs.gravarJuntos([{ caminho: `lojas/${lojaId}/pushPedidos/${pedidoId}`, dados: { ...dados, slug: String(corpo.slug).toLowerCase(), ultimoAviso: pedido.status, criadoEm: new Date() } }]);
    return jsonResponse({ ok: true });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('inscreverPush', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível ativar agora.' }, 500);
  }
}

// A equipe chama depois de mudar o status; o Worker decide a mensagem e não repete aviso
async function notificarCliente(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT || !env.VAPID_PRIVATE_JWK) return jsonResponse({ ok: false, motivo: 'sem_push' });
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const { fs } = await usuarioDaEquipe(request, env, lojaId, null);
    const caminhoPush = `lojas/${lojaId}/pushPedidos/${pedidoId}`;
    const [ins, pedido, loja] = await Promise.all([fs.ler(caminhoPush), fs.ler(`lojas/${lojaId}/pedidos/${pedidoId}`), fs.ler(`lojas/${lojaId}`)]);
    if (!ins || !pedido) return jsonResponse({ ok: false, motivo: 'sem_inscricao' });
    const chegou = pedido.status === 'entrega' && pedido.motoboyCoords && pedido.motoboyCoords.chegou === true;
    const etapa = chegou ? 'chegou' : pedido.status;
    // Motoboy pegou, mas ainda não deslizou "Iniciar rota": o aviso de saída vem depois
    if (pedido.status === 'entrega' && pedido.motoboyCoords && pedido.motoboyCoords.naLoja) return jsonResponse({ ok: true, aguardandoSaida: true });
    if (etapa === ins.ultimoAviso) return jsonResponse({ ok: true, repetido: true });
    const n = pedido.numeroPedido ? ` #${pedido.numeroPedido}` : '';
    const varejo = loja && loja.layoutVitrine === 'varejo';
    const textos = {
      preparo: [`Pedido${n} aceito!`, varejo ? 'A loja já está separando seus produtos.' : 'A loja já está preparando seu pedido.'],
      entrega: [`Pedido${n} saiu para entrega 🛵`, 'Toque para ver a moto no mapa.'],
      chegou: ['O entregador está chegando! 🏁', 'Fique de olho no portão ou no interfone.'],
      concluido: [pedido.tipoEntrega === 'retirada' ? `Pedido${n} retirado ✅` : `Pedido${n} entregue ✅`, 'Obrigado! Toque para avaliar com 1 toque.'],
      cancelado: [`Pedido${n} cancelado`, pedido.motivoCancelamento ? `Motivo: ${pedido.motivoCancelamento}` : 'Fale com a loja se precisar.'],
      ocorrencia: [`Pedido${n}: houve um problema`, 'A loja vai entrar em contato com você.']
    };
    if (!textos[etapa]) return jsonResponse({ ok: true, ignorado: true });
    const origem = new URL(request.url).origin;
    const slug = /^[a-z0-9-]{2,40}$/.test(ins.slug || '') ? ins.slug : '';
    const status = await enviarPush(env, ins, { title: `${(loja && loja.nome) || 'Seu pedido'}: ${textos[etapa][0]}`, body: textos[etapa][1], url: `/${slug}/pedido/${pedidoId}`, tag: `pedido-${pedidoId}`, icon: `/${slug}/icone.svg` }, origem);
    if (status === 404 || status === 410 || ['concluido', 'cancelado', 'ocorrencia'].includes(etapa)) await fs.apagar([caminhoPush]);
    else await fs.atualizar(caminhoPush, { ultimoAviso: etapa });
    return jsonResponse({ ok: status >= 200 && status < 300, status });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('notificarCliente', err && err.stack || err);
    return jsonResponse({ erro: 'Falhou.' }, 500);
  }
}

// Oferta: MESMA conta de js/cardapio.js (se mudar lá, mude aqui).
// v314 programada: inicioEm/fimEm e limiteQtd com vendidos do servidor.
function ofertaDoDia(prod, loja, data = new Date()) {
  const o = prod && prod.oferta;
  const de = Number(prod && prod.precoCentavos) || 0;
  if (!o) return null;
  const por = Number(o.precoCentavos);
  if (!Number.isInteger(por) || por < 0 || por >= de) return null;
  const dias = Array.isArray(o.dias) ? o.dias : [];
  const inicio = o.inicioEm ? Date.parse(o.inicioEm) : null;
  const fim = o.fimEm ? Date.parse(o.fimEm) : null;
  if (!dias.length && !Number.isFinite(inicio) && !Number.isFinite(fim)) return null;
  const ms = data instanceof Date ? data.getTime() : Number(data) || Date.now();
  if (Number.isFinite(inicio) && ms < inicio) return null;
  if (Number.isFinite(fim) && ms > fim) return null;
  const limite = Math.round(Number(o.limiteQtd) || 0);
  const vendidos = Math.max(0, Math.round(Number(o.vendidos) || 0));
  if (limite > 0 && vendidos >= limite) return null;
  if (dias.length) {
    const { dia } = agoraNoFuso((loja && loja.fusoHorario) || 'America/Sao_Paulo', data instanceof Date ? data : new Date(ms));
    if (!dias.includes(DIAS[dia])) return null;
  }
  return { deCentavos: de, porCentavos: por,
    ...(limite > 0 ? { limiteQtd: limite, vendidos, restam: limite - vendidos } : {}),
    ...(Number.isFinite(fim) ? { terminaEm: fim } : {}) };
}

// =====================================================================
// AVALIAÇÃO DE 1 TOQUE: só pedido concluído e ainda não avaliado.
// Cruza o pino do cliente com o GPS da baixa do motoboy: se ficaram
// longe, marca alertaPinoMetros para o lojista conferir o endereço.
// =====================================================================
const LIMITE_PINO_M = 150;
async function avaliarPedido(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível no momento.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`av:${ip}`)) throw new ErroPedido('Muitas tentativas. Aguarde alguns minutos.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const slug = String(corpo.slug || '').toLowerCase();
    const pedidoId = String(corpo.pedidoId || '');
    const nota = Number(corpo.nota);
    if (!/^[a-z0-9-]{2,40}$/.test(slug) || !/^[A-Za-z0-9_]{8,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    if (!Number.isInteger(nota) || nota < 1 || nota > 5) throw new ErroPedido('Nota inválida.');
    const fs = await firestore(env);
    const slugDoc = await fs.ler(`slugs/${slug}`);
    if (!slugDoc || !slugDoc.lojaId) throw new ErroPedido('Loja não encontrada.', 404);
    const caminho = `lojas/${slugDoc.lojaId}/pedidos/${pedidoId}`;
    const pedido = await fs.ler(caminho);
    if (!pedido) throw new ErroPedido('Pedido não encontrado.', 404);
    if (pedido.status !== 'concluido') throw new ErroPedido('Só dá para avaliar depois da entrega.', 409);
    if (pedido.avaliado) throw new ErroPedido('Este pedido já foi avaliado.', 409);
    const dados = { avaliado: true, avaliacaoNota: nota, avaliadoEm: new Date() };
    const destino = pedido.destinoCoords;
    const baixa = pedido.coordsBaixa;
    if (pedido.tipoEntrega === 'entrega' && coordsValidas(destino) && coordsValidas(baixa)) {
      const metros = Math.round(distanciaRetaKm(destino, baixa) * 1000);
      if (metros > LIMITE_PINO_M) dados.alertaPinoMetros = metros;
    }
    await fs.atualizar(caminho, dados);
    // Média de estrelas da loja (aparece no cardápio e no Guia de Lojas a partir de 3 avaliações) + quantas de cada nota
    try { await fs.incrementar(`lojas/${slugDoc.lojaId}`, { avaliacoesSoma: nota, avaliacoesQtd: 1, [`avaliacoesN${nota}`]: 1 }); } catch (e) { console.error('avaliacoesLoja', e && e.message); }
    return jsonResponse({ ok: true });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('avaliarPedido', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível enviar agora.' }, 500);
  }
}

// =====================================================================
// 🆘 SUPORTE REMOTO: o dono toca em "Suporte" e vê um código de 6 números que muda a cada 60 segundos.
// Ele passa o código ao suporte; o Master digita e, se acertar, a sessão começa (dura o tempo escolhido pelo dono).
// Modo "mexer": o Master vira membro TEMPORÁRIO da equipe com papel de dono (equipe/{uid}.suporte = true, suporteAte).
//   As regras do Firebase e o servidor ignoram esse acesso quando o tempo acaba; encerrar apaga o acesso na hora.
//   Mesmo assim o suporte não mexe em equipe, Pix, assinatura, termos nem PIN do dono.
// Modo "ver": só o visor de leitura do Painel Master.
// Durante a sessão o dono vê se o suporte está online e em que tela ele está.
// suporte/{lojaId} = { codigo, codigoAteMs, duracaoMin, modo, ateMs, masterUid, masterOnlineMs, masterAba, masterOnde, telas, acessos } — só o servidor.
// =====================================================================
const ABAS_SUPORTE = { resumo: 'Resumo da loja', pedidos: 'Pedidos', cardapio: 'Cardápio', caixa: 'Caixa e equipe' };
const SUPORTE_ONLINE_MS = 40000;
const NOME_SUPORTE = 'Suporte RH Delivery';
// Dá ou tira o acesso temporário de dono (só no modo "mexer"). Nunca mexe em quem já é da equipe de verdade.
async function acessoSuporte(fs, lojaId, masterUid, ateMs) {
  if (!masterUid) return;
  const caminho = `lojas/${lojaId}/equipe/${masterUid}`;
  const atual = await lerBruto(fs, caminho);
  if (atual && atual.suporte !== true) return; // é da equipe de verdade: não toca
  if (ateMs > Date.now()) await fs.gravarJuntos([{ caminho, dados: { papel: 'dono', nome: NOME_SUPORTE, suporte: true, suporteAte: new Date(ateMs), suporteAteMs: ateMs, criadoEm: new Date(), foraDoLimite: false } }]);
  else if (atual) await fs.apagar([caminho]);
}
// Lê o documento mesmo com o suporte vencido (fs.ler normal esconde) — para conseguir apagar
const lerBruto = (fs, caminho) => fs.ler(caminho, { bruto: true });
// Telas por onde o suporte passou (vai para a auditoria quando a sessão acaba)
const trilhaSuporte = (sup) => (Array.isArray(sup.telas) ? sup.telas : []).slice(-15);
async function fimSuporte(fs, lojaId, sup, quem, evento) {
  if (sup && sup.modo === 'mexer') { try { await acessoSuporte(fs, lojaId, sup.masterUid, 0); } catch (e) { console.error('suporte acesso', e && e.message); } }
  try { await gravarLogPdv(fs, lojaId, { ...quem, acao: 'SUPORTE', detalhes: { evento, modo: (sup && sup.modo) || 'ver', telas: trilhaSuporte(sup || {}) } }); } catch (e) { console.error('log suporte', e && e.message); }
}
// 🔔 Aviso de PEDIDO NOVO no celular do dono (v234): para quem não fica com o painel aberto
// (ex.: quem faz salgado por encomenda e só olha o celular). Usa os mesmos aparelhos do aviso de pagamento
// (avisosDono/{loja}.inscricoes); o dono pode desligar só os pedidos (avisosDono.pedidos = false).
// Nunca atrapalha o pedido: qualquer erro aqui só vai para o log.
async function avisarDonoPedido(env, fs, lojaId, pedidoId, pedido, loja) {
  try {
    if (!env.VAPID_PRIVATE_JWK || !pedido || !['novo', 'agendado'].includes(pedido.status)) return 0;
    const d = await fs.ler(`avisosDono/${lojaId}`);
    const lista = (d && Array.isArray(d.inscricoes) ? d.inscricoes : []).filter(x => x && x.endpoint);
    if (!lista.length || d.pedidos === false) return 0;
    const lj = loja || await fs.ler(`lojas/${lojaId}`) || {};
    const slug = String(lj.slug || d.slug || '');
    const reais = (c) => 'R$ ' + ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
    const nome = String(pedido.clienteNome || '').trim().split(/\s+/)[0].slice(0, 20);
    const itens = (Array.isArray(pedido.itens) ? pedido.itens : []).slice(0, 3).map(i => `${Number(i.quantidade) || 1}x ${String(i.nome || 'item').slice(0, 30)}`).join(', ');
    const pago = pedido.pagamentoStatus === 'aprovado' ? ' · pago' : '';
    let quando = '';
    const ag = msDe(pedido.agendadoPara);
    if (pedido.status === 'agendado' && ag) {
      quando = new Intl.DateTimeFormat('pt-BR', { timeZone: lj.fusoHorario || 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ag));
    }
    const msg = {
      title: pedido.status === 'agendado' ? `📅 Nova encomenda #${pedido.numeroPedido || ''} · ${reais(pedido.totalCentavos)}` : `🛎️ Pedido novo #${pedido.numeroPedido || ''} · ${reais(pedido.totalCentavos)}`,
      body: [quando ? `Para ${quando}` : '', nome ? `${nome}${pedido.tipoEntrega === 'retirada' ? ' (retira)' : ' (entrega)'}` : '', itens].filter(Boolean).join(' · ').slice(0, 160) + pago,
      url: `/${slug}/painel`, tag: `pedido-${pedidoId}`, icon: `/${slug}/icone.svg`
    };
    let enviados = 0;
    const vivas = [];
    for (const ins of lista) {
      const st = await Promise.race([enviarPush(env, ins, msg, ORIGEM_SITE).catch(() => 0), new Promise(r => setTimeout(() => r(0), 4000))]);
      if (st !== 404 && st !== 410) vivas.push(ins); // aparelho que saiu: tira da lista
      if (st >= 200 && st < 300) enviados++;
    }
    if (vivas.length !== lista.length) await fs.atualizar(`avisosDono/${lojaId}`, { inscricoes: vivas });
    return enviados;
  } catch (err) { console.error('aviso pedido dono', err && err.message); return 0; }
}
// 💰 Aviso de pagamento da equipe: roda todo dia às 9h07 (Brasília). Só olha as lojas cujo dono ligou o aviso.
const CRON_AVISO_PAGAMENTO = '7 12 * * *';
const ORIGEM_SITE = 'https://delivery-pro.rodrigo-h-silva90.workers.dev';
async function avisarPagamentosEquipe(env, agora = new Date()) {
  if (!env.FIREBASE_SERVICE_ACCOUNT || !env.VAPID_PRIVATE_JWK) return { pulado: true };
  const fs = await firestore(env);
  const docs = await fs.listar('avisosDono');
  let enviados = 0;
  for (const d of docs) {
    try {
      const lista = (Array.isArray(d.inscricoes) ? d.inscricoes : []).filter(x => x && x.endpoint);
      if (!lista.length) continue;
      const loja = await fs.ler(`lojas/${d.id}`);
      if (!loja) continue;
      const hoje = diaDaLoja(loja, agora);
      // 📅 Encomendas de hoje (v234): um aviso de manhã com quantas e a que horas (quem faz por encomenda e não abre o painel)
      if (d.pedidos !== false && d.ultimoResumoDia !== hoje) {
        try {
          const ag = (await fs.consultarIgual(`lojas/${d.id}`, 'pedidos', 'status', 'agendado', 200)).filter(p => p.agendadoDia === hoje)
            .sort((a, b) => String(a.agendadoHora || '').localeCompare(String(b.agendadoHora || '')));
          if (ag.length) {
            const horas = ag.slice(0, 6).map(p => `${p.agendadoHora || '?'} ${String(p.clienteNome || '').split(/\s+/)[0].slice(0, 15)}`.trim()).join(' · ');
            const msgE = { title: `📅 Hoje: ${ag.length} encomenda${ag.length > 1 ? 's' : ''}`, body: horas + (ag.length > 6 ? ` · e mais ${ag.length - 6}` : ''),
              url: `/${loja.slug || d.slug || ''}/painel`, tag: 'encomendas-hoje', icon: `/${loja.slug || d.slug || ''}/icone.svg` };
            for (const ins of lista) { const st = await enviarPush(env, ins, msgE, ORIGEM_SITE).catch(() => 0); if (st >= 200 && st < 300) enviados++; }
          }
          await fs.atualizar(`avisosDono/${d.id}`, { ultimoResumoDia: hoje });
        } catch (err) { console.error('resumo encomendas', d.id, err && err.message); }
      }
      // ⚠️ Caixa esquecido aberto desde outro dia (ou há mais de 14 horas): um aviso por dia (pedido do dono, 20/12/2026)
      if (d.ultimoAvisoTurnoDia !== hoje) {
        try {
          const esquecidos = (await fs.consultarIgual(`lojas/${d.id}`, 'turnos', 'status', 'aberto', 30))
            .map(t => ({ t, txt: turnoEsquecido(loja, msDe(t.abertoEm), agora.getTime()) })).filter(x => x.txt);
          if (esquecidos.length) {
            const nomes = esquecidos.slice(0, 3).map(({ t, txt }) => `${t.terminalId ? `Caixa ${String(t.terminalId).replace(/^CX0*/, '')}` : 'Caixa da loja'}${t.operadorNome ? ` (${String(t.operadorNome).split(/\s+/)[0].slice(0, 15)})` : ''} ${txt}`);
            const msgT = { title: `⚠️ ${esquecidos.length === 1 ? 'Caixa aberto desde ontem' : `${esquecidos.length} caixas abertos desde ontem`}`, body: nomes.join(' · ') + '. Feche o caixa para o dia bater.',
              url: `/${loja.slug || d.slug || ''}/painel`, tag: 'turno-aberto', icon: `/${loja.slug || d.slug || ''}/icone.svg` };
            for (const ins of lista) { const st = await enviarPush(env, ins, msgT, ORIGEM_SITE).catch(() => 0); if (st >= 200 && st < 300) enviados++; }
          }
          await fs.atualizar(`avisosDono/${d.id}`, { ultimoAvisoTurnoDia: hoje });
        } catch (err) { console.error('aviso turno aberto', d.id, err && err.message); }
      }
      if (d.ultimoAvisoDia === hoje) continue; // já avisou hoje
      const contas = await fs.listar(`lojas/${d.id}/equipeConta`);
      const devidas = contas.map(c => ({ c, venc: vencimentoCombinado(loja, c, agora) }))
        .filter(x => x.venc && x.venc <= hoje && liquidoEquipe(x.c) > 0)
        .sort((a, b) => a.venc.localeCompare(b.venc));
      if (!devidas.length) continue;
      const reais = (c) => 'R$ ' + ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
      const dias = (v) => Math.round((Date.parse(hoje) - Date.parse(v)) / 86400000);
      const partes = devidas.slice(0, 4).map(({ c, venc }) => `${String(c.nome || 'Equipe').split(/\s+/)[0]} ${reais(liquidoEquipe(c))}${c.formaPagamento === 'pix' ? ' (Pix)' : c.formaPagamento === 'dinheiro' ? ' (dinheiro)' : ''}${dias(venc) > 0 ? ` · atrasado ${dias(venc)} dia${dias(venc) > 1 ? 's' : ''}` : ''}`);
      const total = devidas.reduce((a, x) => a + liquidoEquipe(x.c), 0);
      const msg = { title: `💰 Dia de pagar: ${reais(total)}`, body: partes.join(' · ') + (devidas.length > 4 ? ` · e mais ${devidas.length - 4}` : ''),
        url: `/${loja.slug || d.slug || ''}/painel?pagar=1`, tag: 'pagar-equipe', icon: `/${loja.slug || d.slug || ''}/icone.svg` };
      const vivas = [];
      for (const ins of lista) {
        const st = await enviarPush(env, ins, msg, ORIGEM_SITE).catch(() => 0);
        if (st !== 404 && st !== 410) vivas.push(ins); // aparelho que saiu: tira da lista
        if (st >= 200 && st < 300) enviados++;
      }
      await fs.atualizar(`avisosDono/${d.id}`, { ultimoAvisoDia: hoje, ...(vivas.length !== lista.length ? { inscricoes: vivas } : {}) });
    } catch (err) { console.error('aviso pagamento loja', d.id, err && err.message); }
  }
  return { lojas: docs.length, enviados };
}

// Rede de segurança (cron): tira acessos temporários de suporte que venceram sem ninguém encerrar
async function limparSuportesVencidos(env) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) return;
  const fs = await firestore(env);
  const agora = Date.now();
  for (const x of await fs.listar('suporte')) {
    if (x.modo !== 'mexer' || !x.masterUid || x.acessoLimpo || Number(x.ateMs) > agora) continue;
    try { await acessoSuporte(fs, x.id, x.masterUid, 0); await fs.atualizar(`suporte/${x.id}`, { acessoLimpo: true }); } catch (e) { console.error('limpeza suporte', x.id, e && e.message); }
  }
}
async function suporteLoja(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível no momento.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const { fs, uid, nome, suporte } = await usuarioDaEquipe(request, env, lojaId, ['dono']);
    const caminho = `suporte/${lojaId}`;
    const atual = (await fs.ler(caminho)) || {};
    const agora = Date.now();
    const acessos = Array.isArray(atual.acessos) ? atual.acessos.slice(-20) : [];
    const resposta = (d, extra = {}) => {
      const ativo = Number(d.ateMs) > Date.now();
      const online = ativo && Date.now() - (Number(d.masterOnlineMs) || 0) < SUPORTE_ONLINE_MS;
      return jsonResponse({ ok: true, ativo, modo: d.modo === 'ver' ? 'ver' : 'mexer', ateMs: ativo ? Number(d.ateMs) : 0, online,
        aba: online ? (d.masterOnde ? String(d.masterOnde).slice(0, 60) : (ABAS_SUPORTE[d.masterAba] || null)) : null,
        vistoMs: Number(d.masterOnlineMs) || 0, telas: ativo ? trilhaSuporte(d) : [], acessos: (d.acessos || []).slice(-10).map(a => Number(a.emMs) || 0), ...extra });
    };
    // O próprio suporte (dentro do painel da loja): avisa onde está e pode sair
    if (suporte) {
      if (!(Number(atual.ateMs) > agora) || atual.masterUid !== uid) throw new ErroPedido('A sessão de suporte acabou.', 403);
      if (corpo.acao === 'presenca') {
        const onde = textoLimpo(corpo.onde, 60) || 'Painel da loja';
        const telas = trilhaSuporte(atual);
        if (telas[telas.length - 1] !== onde) telas.push(onde);
        await fs.atualizar(caminho, { masterOnlineMs: corpo.saiu === true ? 0 : agora, masterOnde: onde, telas: telas.slice(-15) });
        return jsonResponse({ ok: true, ateMs: Number(atual.ateMs) });
      }
      if (corpo.acao === 'sair') {
        await fs.atualizar(caminho, { ateMs: 0, masterOnlineMs: 0, masterAba: null, masterOnde: null });
        await fimSuporte(fs, lojaId, atual, { operadorId: uid, operadorNome: NOME_SUPORTE, papel: 'suporte' }, 'suporte_saiu');
        return jsonResponse({ ok: true });
      }
      throw new ErroPedido(MSG_SUPORTE_BLOQUEADO, 403);
    }
    const quem = { operadorId: uid, operadorNome: nome, papel: 'dono' };
    // Sessão que venceu sozinha: tira o acesso que ficou para trás
    if (atual.modo === 'mexer' && atual.masterUid && Number(atual.ateMs) && !(Number(atual.ateMs) > agora) && !atual.acessoLimpo) {
      try { await acessoSuporte(fs, lojaId, atual.masterUid, 0); await fs.atualizar(caminho, { acessoLimpo: true }); } catch (e) { console.error('suporte limpeza', e && e.message); }
    }
    if (corpo.acao === 'status') return resposta(atual);
    // Código novo (vale 60 segundos). Não mexe numa sessão que já está aberta.
    if (corpo.acao === 'codigo') {
      if (!dentroDoLimite(`supgera:${lojaId}`, 40)) throw new ErroPedido('Muitos códigos seguidos. Aguarde alguns minutos.', 429);
      const minutos = [30, 60, 120].includes(Number(corpo.minutos)) ? Number(corpo.minutos) : 60;
      const modo = corpo.modo === 'ver' ? 'ver' : 'mexer';
      const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
      const codigo = String(n).padStart(6, '0');
      const dados = { ...atual, lojaId, codigo, codigoAteMs: agora + 60000, duracaoMin: minutos, modoPedido: modo, acessos };
      await fs.gravarJuntos([{ caminho, dados }]);
      return resposta(dados, { codigo, codigoAteMs: dados.codigoAteMs, duracaoMin: minutos, modoPedido: modo });
    }
    if (corpo.acao === 'cortar') {
      const tinha = Number(atual.ateMs) > agora;
      const dados = { ...atual, lojaId, codigo: null, codigoAteMs: 0, ateMs: 0, masterOnlineMs: 0, masterAba: null, masterOnde: null, cortadoEmMs: agora, acessos };
      await fs.gravarJuntos([{ caminho, dados }]);
      if (tinha) await fimSuporte(fs, lojaId, atual, quem, 'cortou');
      else if (atual.modo === 'mexer') { try { await acessoSuporte(fs, lojaId, atual.masterUid, 0); } catch (_) {} }
      return resposta(dados);
    }
    if (corpo.acao === 'mais') {
      if (!(Number(atual.ateMs) > agora)) throw new ErroPedido('O suporte não está conectado agora.', 409);
      const ateMs = Math.min(Number(atual.ateMs) + 30 * 60000, agora + 120 * 60000);
      const dados = { ...atual, ateMs };
      await fs.gravarJuntos([{ caminho, dados }]);
      if (atual.modo === 'mexer') await acessoSuporte(fs, lojaId, atual.masterUid, ateMs);
      return resposta(dados);
    }
    throw new ErroPedido('Ação inválida.');
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('suporteLoja', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível agora. Tente de novo.' }, 500);
  }
}

// Resumo do painel da loja para o suporte: só leitura, sem senhas, chaves, e-mails, telefones ou endereços de clientes
async function dadosSuporte(fs, lojaId) {
  const base = `lojas/${lojaId}`;
  const primeiro = (n) => String(n || '').trim().split(/\s+/)[0].slice(0, 30) || null;
  const ms = (v) => (v ? (Date.parse(v) || 0) : 0);
  const pegar = async (f) => { try { return await f(); } catch (e) { console.error('suporte leitura', e && e.message); return null; } };
  const [loja, estado, cardapio, equipe, entregadores, pedidos, turnos] = await Promise.all([
    fs.ler(base),
    pegar(() => fs.ler(`${base}/publico/estado`)),
    pegar(() => fs.ler(`${base}/publico/cardapio_completo`)),
    pegar(() => fs.listar(`${base}/equipe`)),
    pegar(() => fs.listar(`${base}/entregadores`)),
    pegar(() => fs.consultarMaiorIgual(base, 'pedidos', 'criadoEm', new Date(Date.now() - 2 * DIA_MS), 60)),
    pegar(() => fs.consultarIgual(base, 'turnos', 'status', 'aberto', 10))
  ]);
  if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
  let situacao = null;
  try { situacao = situacaoLoja(loja, estado); } catch (_) {}
  const ass = statusAssinatura(loja);
  const qtdAv = Number(loja.avaliacoesQtd) || 0;
  return {
    loja: {
      nome: loja.nome || lojaId, slug: loja.slug || null, ramo: loja.ramo || null,
      plano: ass.plano, assinaturaAtiva: Boolean(ass.ativa), emTeste: Boolean(ass.emTeste), vence: ass.fim || null,
      aberta: situacao ? Boolean(situacao.aberta) : null, situacaoTexto: situacao ? situacao.texto : null, pausada: Boolean(estado && estado.pausada),
      caixaAberto: Boolean(estado && estado.caixaAberto), temHorarios: Boolean(loja.horarios),
      modoOperacao: (() => { try { return modoOperacaoAtual(loja); } catch (_) { return null; } })(),
      frete: loja.frete && loja.frete.modo ? loja.frete.modo : (loja.taxaEntregaTexto ? 'texto' : 'nenhum'),
      temLocalizacao: Boolean(loja.localizacao && Number(loja.localizacao.lat)),
      pedidoMinimoCentavos: Number(loja.pedidoMinimoCentavos) || 0, tempoPreparo: loja.tempoPreparo || null,
      pixAutomatico: Boolean(loja.pixOnline), salao: Boolean(loja.salao && loja.salao.ativo), mesas: loja.salao ? Number(loja.salao.mesas) || 0 : 0,
      fidelidade: Boolean(loja.fidelidade && loja.fidelidade.ativo), guia: Boolean(loja.guia && loja.guia.ativo),
      estrelas: qtdAv >= 3 ? Math.round((Number(loja.avaliacoesSoma) || 0) / qtdAv * 10) / 10 : null, avaliacoes: qtdAv
    },
    equipe: (equipe || []).map(e => ({ papel: e.papel || 'balcao', nome: primeiro(e.nome), gerente: e.gerente === true })),
    entregadores: (entregadores || []).map(e => ({ nome: primeiro(e.nome) })),
    pedidos: (pedidos || []).slice(0, 60).map(p => ({
      numero: p.numeroPedido || p.codigoRecibo || null, status: p.status || null, tipoEntrega: p.tipoEntrega || null, origem: p.origem || p.canal || null,
      forma: p.formaPagamento || null, pagamentoStatus: p.pagamentoStatus || null, totalCentavos: Number(p.totalCentavos) || 0,
      criadoEmMs: ms(p.criadoEm), temMotoboy: Boolean(p.motoboyId), mesa: p.mesa || null, cliente: primeiro(p.clienteNome)
    })),
    cardapio: {
      categorias: ((cardapio && cardapio.categorias) || []).slice(0, 100).map(c => ({ id: c.id, nome: String(c.nome || '').slice(0, 60) })),
      produtos: ((cardapio && cardapio.produtos) || []).filter(p => !p.excluido).slice(0, 400).map(p => ({
        nome: String(p.nome || '').slice(0, 80), categoriaId: p.categoriaId || null, precoCentavos: Number(p.precoCentavos) || 0,
        foto: Boolean(p.imagemUrl), controlarEstoque: Boolean(p.controlarEstoque), estoque: p.controlarEstoque ? Number(p.estoque) || 0 : null, incompleto: p.cadastroIncompleto === true
      }))
    },
    turnos: (turnos || []).map(t => ({
      caixa: t.terminalNome || t.terminalId || 'Caixa', operador: primeiro(t.operadorNome), abertoEmMs: ms(t.abertoEm),
      numeroTurno: Number(t.numeroTurno) || null, fundoTrocoCentavos: Number(t.fundoTrocoCentavos) || 0, movimentos: Array.isArray(t.movimentos) ? t.movimentos.length : 0
    }))
  };
}

// Mesmas regras de preço da vitrine (js/cardapio.js), usando os índices das opções escolhidas
function calcularItemOficial(prod, selecoes, loja) {
  const oferta = ofertaDoDia(prod, loja);
  let total = oferta ? oferta.porCentavos : Number(prod.precoCentavos) || 0;
  const detalhes = oferta ? ['Oferta do dia'] : [];
  (prod.grupos || []).forEach((grp, gi) => {
    const opcoes = grp.opcoes || [];
    const idxs = Array.isArray(selecoes[gi]) ? selecoes[gi] : [];
    if (!idxs.every(n => Number.isInteger(n) && n >= 0 && n < opcoes.length) || new Set(idxs).size !== idxs.length) {
      throw new ErroPedido(`Opção inválida em "${prod.nome}". Remova o item e adicione de novo.`);
    }
    const minimo = Number(grp.minimo) || 0;
    const maximo = Number(grp.maximo) || 1;
    if (idxs.length < minimo || idxs.length > maximo) {
      throw new ErroPedido(`Em "${prod.nome}", escolha de ${minimo} a ${maximo} em "${grp.titulo}". Remova o item e adicione de novo.`);
    }
    if (!idxs.length) return;
    const escolhidas = idxs.map(n => opcoes[n]);
    const pausada = escolhidas.find(o => o && o.pausada);
    if (pausada) throw new ErroPedido(`"${pausada.nome}" acabou por enquanto. Remova "${prod.nome}" da sacola e escolha outra opção em "${grp.titulo}".`, 409);
    const precos = escolhidas.map(o => Number(o.precoCentavos) || 0);
    if (grp.regraDePreco === 'MAIOR_VALOR') total += Math.max(...precos);
    else if (grp.regraDePreco === 'MEDIA') total += Math.round(precos.reduce((a, b) => a + b, 0) / precos.length);
    else total += precos.reduce((a, b) => a + b, 0);
    detalhes.push(`${grp.titulo}: ${escolhidas.map(o => o.nome).join(' / ')}`);
  });
  return { unitarioCentavos: total, detalhes };
}

// Escolhas pelo NOME (grupo + opção), mandadas pelo app novo junto com a posição (selecoes).
// Se o dono apagou ou mudou a ordem das opções depois que o cliente montou o item, acha a opção certa
// pelo nome, em vez de pegar a que ficou naquela posição. Sem escolhas (app antigo, PDV, garçom) vale a posição, como antes.
function resolverEscolhas(prod, selecoes, escolhas) {
  if (!Array.isArray(escolhas) || !escolhas.length) return selecoes || {};
  const norm = (t) => String(t ?? '').trim().toLowerCase();
  const grupos = prod.grupos || [];
  const sel = selecoes && typeof selecoes === 'object' ? selecoes : {};
  const out = {};
  for (const e of escolhas.slice(0, 20)) {
    if (!e || typeof e !== 'object') continue;
    const dica = Number.isInteger(e.gi) ? e.gi : -1;
    const gi = grupos[dica] && norm(grupos[dica].titulo) === norm(e.grupo) ? dica : grupos.findIndex(g => norm(g.titulo) === norm(e.grupo));
    if (gi < 0) throw new ErroPedido(`A loja mudou as opções de "${prod.nome}". Remova da sacola e adicione de novo.`, 409);
    const opcoes = grupos[gi].opcoes || [];
    const antes = Array.isArray(sel[dica]) ? sel[dica] : [];
    const nomes = (Array.isArray(e.opcoes) ? e.opcoes : []).slice(0, 20);
    const idxs = nomes.map((n, k) => (opcoes[antes[k]] && norm(opcoes[antes[k]].nome) === norm(n) ? antes[k] : opcoes.findIndex(o => norm(o.nome) === norm(n))));
    if (idxs.some(i => i < 0)) throw new ErroPedido(`Uma opção de "${prod.nome}" não existe mais. Remova da sacola e adicione de novo.`, 409);
    out[gi] = idxs;
  }
  return out;
}

// ---- Frete: MESMA conta de js/frete.js (se mudar lá, mude aqui) ----
const FATOR_RUAS = 1.35;
function distanciaRetaKm(a, b) {
  const R = 6371;
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
// Igual ao app (js/frete.js): modo temporário vale até a data "ate"; depois volta ao modo padrão
function modoOperacaoAtual(loja, agora = Date.now()) {
  const m = loja && loja.modoOperacao;
  const ate = m && m.ate ? Date.parse(m.ate) : null;
  if (m && ['completo', 'retirada', 'propria'].includes(m.modo) && (!ate || ate > agora)) return m.modo;
  return ['completo', 'retirada', 'propria'].includes(loja && loja.modoPadrao) ? loja.modoPadrao : 'completo';
}

function coordsValidas(c) {
  return !!c && Number.isFinite(c.lat) && Number.isFinite(c.lng) && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180;
}
const paraMinFrete = (t) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t || '');
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
};
function dentroDoHorario(inicio, fim, loja, data = new Date()) {
  const a = paraMinFrete(inicio), b = paraMinFrete(fim);
  if (a === null || b === null || a === b) return false;
  const { min } = agoraNoFuso((loja && loja.fusoHorario) || 'America/Sao_Paulo', data);
  return b > a ? (min >= a && min < b) : (min >= a || min < b);
}
function pontoNaArea(p, pontos) {
  if (!Array.isArray(pontos) || pontos.length < 3) return false;
  let dentro = false;
  for (let i = 0, j = pontos.length - 1; i < pontos.length; j = i++) {
    const a = pontos[i], b = pontos[j];
    if (((a.lat > p.lat) !== (b.lat > p.lat)) && (p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng)) dentro = !dentro;
  }
  return dentro;
}
function areaBloqueada(loja, destino, data = new Date()) {
  const areas = (loja && loja.frete && Array.isArray(loja.frete.areas)) ? loja.frete.areas : [];
  return areas.find(a => pontoNaArea(destino, a.pontos) && (a.sempre || dentroDoHorario(a.inicio, a.fim, loja, data))) || null;
}
function adicionaisAgora(loja, data = new Date()) {
  const f = (loja && loja.frete) || {};
  let centavos = 0;
  const textos = [];
  if (f.adicionalAtivo && Number(f.adicionalCentavos) > 0) { centavos += Number(f.adicionalCentavos); textos.push(f.adicionalTexto || 'Adicional'); }
  if (f.noturnoAtivo && Number(f.noturnoCentavos) > 0 && dentroDoHorario(f.noturnoInicio, f.noturnoFim, loja, data)) { centavos += Number(f.noturnoCentavos); textos.push('Adicional noturno'); }
  return { centavos, texto: textos.length ? textos.join(' + ') : null };
}
// Nome do item no pedido: igual a nomeNoPedido() de js/cardapio.js
function nomeNoPedido(prod) {
  const sub = String(prod.subcategoriaNome || '').trim();
  const nome = String(prod.nome || '');
  return sub && !nome.toLowerCase().includes(sub.toLowerCase()) ? `${nome} (${sub})` : nome;
}

// MESMA conta de js/frete.js (se mudar lá, mude aqui)
// Valor da entrega para uma distância (sem adicionais). Modos:
//  'fixo'      = mesmo valor para qualquer endereço da área
//  'distancia' = taxa base com X km incluídos + R$ por km a mais (padrão das lojas antigas)
//  'faixas'    = tabela "até N km = R$ X"
//  'gratis'    = sem taxa
//  'bairro'    = tabela por bairro (ver valorPorBairro); aqui, sem bairro, vale o menor valor da tabela
function valorFreteKm(f, km) {
  const modo = f.modo || 'distancia';
  if (modo === 'gratis') return 0;
  if (modo === 'fixo') return Number(f.fixoCentavos) || 0;
  if (modo === 'bairro') { const v = (Array.isArray(f.bairros) ? f.bairros : []).map(b => Number(b.centavos) || 0); return v.length ? Math.min(...v) : 0; } // sem bairro: o menor valor da tabela
  if (modo === 'faixas') {
    const faixas = (Array.isArray(f.faixas) ? f.faixas : []).filter(x => Number(x.ateKm) > 0).sort((a, b) => Number(a.ateKm) - Number(b.ateKm));
    if (!faixas.length) return 0;
    const fx = faixas.find(x => km <= Number(x.ateKm)) || faixas[faixas.length - 1];
    return Number(fx.centavos) || 0;
  }
  const excedente = Math.max(0, km - (Number(f.kmInclusos) || 0));
  // arredonda o valor por km para cima, de 50 em 50 centavos
  return (Number(f.baseCentavos) || 0) + Math.ceil((excedente * (Number(f.porKmCentavos) || 0)) / 50) * 50;
}
// Modo 'bairro': tabela "bairro = R$ X". Bairro fora da lista usa o valor de "outros bairros" (ou não entrega).
// O nome é comparado sem acento, maiúscula ou pontuação ("Jd. São José" = "jd sao jose").
const normalizarBairro = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ABREV_BAIRRO = { jd: 'jardim', jdm: 'jardim', vl: 'vila', pq: 'parque', prq: 'parque', res: 'residencial', resid: 'residencial', cj: 'conjunto', conj: 'conjunto', sta: 'santa', sto: 'santo', nsa: 'nossa', sra: 'senhora' };
const chaveBairro = (s) => normalizarBairro(s).split(' ').map(p => ABREV_BAIRRO[p] || p).join(' ');
function valorPorBairro(f, bairro) {
  const n = chaveBairro(bairro);
  if (!n || !f) return null;
  const b = (Array.isArray(f.bairros) ? f.bairros : []).find(x => chaveBairro(x.nome) === n);
  if (b) return { centavos: Math.max(0, Number(b.centavos) || 0), nome: b.nome };
  const outros = f.bairroOutrosCentavos;
  return outros !== null && outros !== undefined && outros !== '' && Number(outros) >= 0 ? { centavos: Number(outros), nome: null, outros: true } : null;
}

// Faixas manuais (quando o endereço não é achado no mapa): o caixa escolhe a faixa e vale o km do fim da faixa
const FAIXAS_MANUAIS = [
  { id: 'ate2', rotulo: 'Até 2 km', km: 2 },
  { id: '2a4', rotulo: '2 a 4 km', km: 4 },
  { id: '4a7', rotulo: '4 a 7 km', km: 7 },
  { id: 'mais7', rotulo: 'Acima de 7 km', km: null }
];
function kmDaFaixa(f, id) {
  const fx = FAIXAS_MANUAIS.find(x => x.id === id);
  if (!fx) return null;
  return fx.km != null ? fx.km : Math.max(9, Number(f && f.raioMaxKm) || 0);
}

// Limite de segurança quando a loja não configurou a distância máxima de entrega
const LIMITE_PADRAO_KM = 50;
// destino = { lat, lng, bairro? } — no modo 'bairro' o valor vem do bairro (o mapa só confere o raio e as áreas sem entrega)
// Frete por km/área desligado pelo Master: 'distancia' e 'faixas' viram valor fixo (o fixo da loja, ou a taxa base,
// ou a menor faixa) e as áreas sem entrega (desenhadas no mapa) deixam de valer. A MESMA conta está em js/plano.js.
function freteSemKm(f) {
  if (!f) return f;
  const modo = f.modo || 'distancia';
  if (modo !== 'distancia' && modo !== 'faixas') return { ...f, areas: [] };
  const faixas = (Array.isArray(f.faixas) ? f.faixas : []).map(x => Number(x.centavos) || 0);
  const valor = Number(f.fixoCentavos) > 0 ? Number(f.fixoCentavos) : modo === 'faixas' ? (faixas.length ? Math.min(...faixas) : 0) : Number(f.baseCentavos) || 0;
  return { ...f, modo: 'fixo', fixoCentavos: valor, areas: [] };
}
function calcularFrete(loja, destino, data = new Date(), subtotalCentavos = 0) {
  if (loja && loja.frete && !recursoLiberado(loja, 'freteKm')) loja = { ...loja, frete: freteSemKm(loja.frete) };
  const f = loja && loja.frete;
  if (!f) return { configurado: false, freteCentavos: 0 };
  const origem = loja && loja.localizacao;
  const modo = f.modo || 'distancia';
  const porBairro = modo === 'bairro';
  // 'fixo', 'gratis' e 'bairro' não precisam do endereço da loja para o valor; 'distancia' e 'faixas' precisam
  const lojaNoMapa = coordsValidas(origem);
  if (!lojaNoMapa && !(porBairro || modo === 'fixo' || modo === 'gratis')) return { configurado: true, semLoja: true };
  // Ponto do cliente: (0,0) no meio do oceano = pino que não foi marcado de verdade
  const destinoOk = coordsValidas(destino) && !(Math.abs(destino.lat) < 1 && Math.abs(destino.lng) < 1);
  const bairro = destino && destino.bairro ? String(destino.bairro) : '';
  if (!destinoOk && !(porBairro && normalizarBairro(bairro))) return { configurado: true, precisaLocal: true };

  let km = null, distanciaKm = null;
  if (destinoOk && lojaNoMapa) {
    km = distanciaRetaKm(origem, destino) * FATOR_RUAS;
    distanciaKm = Math.round(km * 10) / 10;
    // Sem "distância máxima" configurada vale o limite de segurança de LIMITE_PADRAO_KM
    const limite = Number(f.raioMaxKm) > 0 ? Number(f.raioMaxKm) : LIMITE_PADRAO_KM;
    if (km > limite) return { configurado: true, fora: true, distanciaKm };
  }
  if (destinoOk) {
    const area = areaBloqueada(loja, destino, data);
    if (area) return { configurado: true, bloqueado: true, distanciaKm, area: { nome: area.nome || 'esta região', sempre: !!area.sempre, inicio: area.inicio, fim: area.fim } };
  }
  let base;
  if (porBairro) {
    if (!normalizarBairro(bairro)) return { configurado: true, precisaLocal: true, precisaBairro: true, distanciaKm };
    const vb = valorPorBairro(f, bairro);
    if (!vb) return { configurado: true, fora: true, foraBairro: true, bairro, distanciaKm };
    base = vb.centavos;
  } else base = valorFreteKm(f, km);

  // Frete grátis acima de um valor de pedido (opcional): zera a entrega, inclusive adicionais
  const gratisAcima = Number(f.gratisAcimaCentavos) || 0;
  if (gratisAcima > 0 && Number(subtotalCentavos) >= gratisAcima) return { configurado: true, freteCentavos: 0, distanciaKm, adicional: null, gratisPorValor: true };
  const extra = adicionaisAgora(loja, data);
  return { configurado: true, freteCentavos: base + extra.centavos, distanciaKm, adicional: extra.texto };
}

// =====================================================================
// FRETE NO CAIXA: POST /api/frete/calcular (dono e balcão). O caixa manda o endereço digitado (ou o bairro,
// ou a faixa de km escolhida à mão) e recebe a taxa do cliente + o ganho do motoboy, com a MESMA conta do site.
// Endereço → ponto no mapa (OpenStreetMap) fica guardado 30 dias no KV com a chave geo:<lojaId>:<hash>
// (só o hash do endereço, nunca o texto; nada de nome ou telefone do cliente).
// =====================================================================
const GEO_TTL = 30 * 24 * 3600;
async function geocodificarEndereco(env, loja, lojaId, partes) {
  const end = loja.endereco || {};
  const cep = String(partes.cep || '').replace(/\D/g, '');
  let { rua = '', numero = '', bairro = '' } = partes;
  let cidade = partes.cidade || end.cidade || '', uf = partes.uf || end.uf || '';
  if (cep.length === 8 && (!rua || !bairro)) {
    try {
      const v = await (await fetch(`https://viacep.com.br/ws/${cep}/json/`)).json();
      if (v && !v.erro) { rua = rua || v.logradouro || ''; bairro = bairro || v.bairro || ''; cidade = v.localidade || cidade; uf = v.uf || uf; }
    } catch (_) {}
  }
  const texto = String(partes.texto || '').trim();
  const consulta = (texto ? [texto, cidade, uf] : [[rua, numero].filter(Boolean).join(', '), bairro, cidade, uf]).filter(Boolean).join(', ');
  if (normalizarBairro(consulta).length < 4) return { achou: false, bairro };
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalizarBairro(consulta))))].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
  const chave = `geo:${lojaId}:${hash}`;
  const kv = env.FOTOS;
  if (kv) {
    const c = await kv.get(chave, { type: 'json' }).catch(() => null);
    if (c) return c.nada ? { achou: false, bairro, cache: true } : { achou: true, lat: c.lat, lng: c.lng, bairro: bairro || c.bairro || '', cache: true };
  }
  const q = new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'br', addressdetails: '1', 'accept-language': 'pt-BR', q: consulta });
  const o = loja.localizacao;
  if (coordsValidas(o)) { q.set('viewbox', `${o.lng - 0.3},${o.lat + 0.3},${o.lng + 0.3},${o.lat - 0.3}`); q.set('bounded', '1'); }
  let achado = null;
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?${q}`, { headers: { 'User-Agent': 'DeliveryPro/1.0 (calculo de frete)', 'Accept-Language': 'pt-BR' } });
    const d = r.ok ? await r.json() : null;
    const x = Array.isArray(d) && d[0];
    if (x && Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lon))) {
      const a = x.address || {};
      achado = { lat: Math.round(Number(x.lat) * 1e6) / 1e6, lng: Math.round(Number(x.lon) * 1e6) / 1e6, bairro: a.suburb || a.neighbourhood || a.quarter || a.city_district || '' };
    }
    if (kv && r.ok) await kv.put(chave, JSON.stringify(achado || { nada: true }), { expirationTtl: achado ? GEO_TTL : 86400 }).catch(() => {});
  } catch (_) {}
  return achado ? { achou: true, lat: achado.lat, lng: achado.lng, bairro: bairro || achado.bairro } : { achou: false, bairro };
}

async function freteApi(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const { fs } = await usuarioDaEquipe(request, env, lojaId, ['dono', 'balcao']);
    const loja = await fs.ler(`lojas/${lojaId}`);
    if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
    const f = loja.frete;
    if (!f) return jsonResponse({ configurado: false });
    const limpar = (v, n = 120) => String(v || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
    const partes = { texto: limpar(corpo.endereco, 250), cep: limpar(corpo.cep, 9), bairro: limpar(corpo.bairro, 60) };
    const subtotal = Math.max(0, Math.round(Number(corpo.subtotalCentavos) || 0));
    const chuva = Boolean(loja.repasse && loja.repasse.chuvaAtiva);
    const faixasManuais = () => FAIXAS_MANUAIS.map(x => {
      const km = kmDaFaixa(f, x.id);
      return { id: x.id, rotulo: x.rotulo, km, freteCentavos: valorFreteKm(f, km) + adicionaisAgora(loja).centavos };
    });
    const resposta = (r, extra) => {
      const p = { freteCentavos: r.freteCentavos || 0, distanciaKm: r.distanciaKm, enderecoPartes: { bairro: extra.bairro || '' }, adicionalChuva: chuva };
      return jsonResponse({ configurado: true, modo: f.modo || 'distancia', ...r, ...extra, repasseCentavos: r.fora || r.bloqueado || r.precisaLocal ? null : calcularRepasse(loja.repasse, p, loja) });
    };
    // 1) Faixa escolhida à mão (o endereço não foi achado no mapa)
    if (corpo.faixa) {
      const km = kmDaFaixa(f, String(corpo.faixa));
      if (km == null) throw new ErroPedido('Faixa inválida.');
      if (Number(f.raioMaxKm) > 0 && km > Number(f.raioMaxKm) && String(corpo.faixa) !== 'mais7') return resposta({ fora: true, distanciaKm: km }, { fonte: 'faixa' });
      const gratis = Number(f.gratisAcimaCentavos) > 0 && subtotal >= Number(f.gratisAcimaCentavos);
      const extra = adicionaisAgora(loja);
      return resposta({ freteCentavos: gratis ? 0 : valorFreteKm(f, km) + extra.centavos, distanciaKm: km, adicional: gratis ? null : extra.texto, gratisPorValor: gratis }, { fonte: 'faixa', faixa: String(corpo.faixa) });
    }
    // 2) Por bairro: o bairro escolhido manda (sem precisar do mapa)
    if (f.modo === 'bairro' && partes.bairro) {
      const r = calcularFrete({ ...loja, localizacao: null }, { bairro: partes.bairro }, new Date(), subtotal);
      return resposta(r, { fonte: 'bairro', bairro: partes.bairro });
    }
    // 3) Endereço digitado → mapa (com cache) → mesma conta do site
    if (!partes.texto && !partes.cep) throw new ErroPedido('Digite o endereço (rua, número e bairro).');
    const g = await geocodificarEndereco(env, loja, lojaId, partes);
    if (!g.achou) {
      if (f.modo === 'bairro' && g.bairro) return resposta(calcularFrete({ ...loja, localizacao: null }, { bairro: g.bairro }, new Date(), subtotal), { fonte: 'bairro', bairro: g.bairro });
      return jsonResponse({ configurado: true, modo: f.modo || 'distancia', naoAchou: true, faixas: f.modo === 'bairro' ? [] : faixasManuais(), bairros: f.modo === 'bairro' ? (f.bairros || []).map(b => b.nome) : [] });
    }
    const r = calcularFrete(loja, { lat: g.lat, lng: g.lng, bairro: g.bairro }, new Date(), subtotal);
    // 📍 Ponto achado no mapa volta junto: o caixa grava no pedido como pino APROXIMADO, para o motoboy ter mapa e rota
    return resposta(r, { fonte: g.cache ? 'cache' : 'mapa', bairro: g.bairro || '', faixas: faixasManuais(), destino: { lat: g.lat, lng: g.lng } });
  } catch (e) {
    if (e instanceof ErroPedido) return jsonResponse({ erro: e.message }, e.status);
    console.error('frete', e);
    return jsonResponse({ erro: 'Não foi possível calcular o frete.' }, 500);
  }
}

// ---- Horário de funcionamento: MESMA conta de js/horario.js (se mudar lá, mude aqui) ----
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
const NOMES_DIA = { dom: 'domingo', seg: 'segunda', ter: 'terça', qua: 'quarta', qui: 'quinta', sex: 'sexta', sab: 'sábado' };
const DIA_INGLES = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function agoraNoFuso(fuso, data) {
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: fuso, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(data);
  const v = (t) => partes.find(p => p.type === t)?.value;
  return { dia: DIA_INGLES[v('weekday')], min: Number(v('hour')) * 60 + Number(v('minute')) };
}
const paraMin = (t) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t || '');
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const paraHora = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
function situacaoLoja(loja, estado, data = new Date()) {
  // Pausa com hora para voltar (v293): passou da hora, a loja volta a receber sozinha
  if (estado && estado.pausada && !(Number(estado.pausadaAteMs) > 0 && Number(estado.pausadaAteMs) <= data.getTime())) return { aberta: false, pausada: true, pausadaAteMs: Number(estado.pausadaAteMs) || null, texto: 'Pausada no momento' };
  const h = loja && loja.horarios;
  if (!h) return { aberta: true, semHorario: true, texto: 'Aberto' };
  const { dia, min } = agoraNoFuso((loja && loja.fusoHorario) || 'America/Sao_Paulo', data);
  const hoje = h[DIAS[dia]] || [];
  const ontem = h[DIAS[(dia + 6) % 7]] || [];
  for (const faixa of hoje) {
    const a = paraMin(faixa.abre), f = paraMin(faixa.fecha);
    if (a === null || f === null) continue;
    if (f > a ? (min >= a && min < f) : min >= a) return { aberta: true, texto: `Aberto · fecha às ${paraHora(f)}` };
  }
  for (const faixa of ontem) {
    const a = paraMin(faixa.abre), f = paraMin(faixa.fecha);
    if (a === null || f === null) continue;
    if (f <= a && min < f) return { aberta: true, texto: `Aberto · fecha às ${paraHora(f)}` };
  }
  for (let d = 0; d < 8; d++) {
    const chave = DIAS[(dia + d) % 7];
    const aberturas = (h[chave] || []).map(x => paraMin(x.abre)).filter(x => x !== null).sort((x, y) => x - y);
    const proxima = aberturas.find(a => d > 0 || a > min);
    if (proxima !== undefined) {
      const quando = d === 0 ? 'hoje' : d === 1 ? 'amanhã' : NOMES_DIA[chave];
      return { aberta: false, texto: `Fechado · abre ${quando} às ${paraHora(proxima)}` };
    }
  }
  return { aberta: false, texto: 'Fechado' };
}

function reais(centavos) {
  return 'R$ ' + (centavos / 100).toFixed(2).replace('.', ',');
}

// ---------------- Firestore REST com conta de serviço ----------------
let tokenCache = { valor: null, expira: 0 };

async function tokenGoogle(conta) {
  const agora = Math.floor(Date.now() / 1000);
  if (tokenCache.valor && tokenCache.expira - 60 > agora) return tokenCache.valor;
  const b64url = (dados) => btoa(typeof dados === 'string' ? dados : String.fromCharCode(...new Uint8Array(dados)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const cabecalho = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const corpo = b64url(JSON.stringify({
    iss: conta.client_email,
    scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
    aud: 'https://oauth2.googleapis.com/token',
    iat: agora,
    exp: agora + 3600
  }));
  const pem = conta.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const chave = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const assinatura = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', chave, new TextEncoder().encode(`${cabecalho}.${corpo}`));
  const jwt = `${cabecalho}.${corpo}.${b64url(assinatura)}`;
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${jwt}`
  });
  const dados = await resp.json();
  if (!resp.ok || !dados.access_token) throw new Error('Falha ao autenticar no Google: ' + JSON.stringify(dados));
  tokenCache = { valor: dados.access_token, expira: agora + (dados.expires_in || 3600) };
  return tokenCache.valor;
}

async function firestore(env) {
  const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const base = `projects/${conta.project_id}/databases/(default)/documents`;
  const url = `https://firestore.googleapis.com/v1/${base}`;
  const cabecalhos = async () => ({ Authorization: `Bearer ${await tokenGoogle(conta)}`, 'Content-Type': 'application/json' });

  return {
    // Os campos como o Firebase manda (com os tipos), para a vitrine rápida
    async lerCru(caminho) {
      const resp = await fetch(`${url}/${caminho}`, { headers: await cabecalhos() });
      if (resp.status === 404) return null;
      if (!resp.ok) throw new Error(`Firestore GET ${caminho}: ${resp.status}`);
      return (await resp.json()).fields || {};
    },
    async ler(caminho, opcoes = {}) {
      const resp = await fetch(`${url}/${caminho}`, { headers: await cabecalhos() });
      if (resp.status === 404) return null;
      if (!resp.ok) throw new Error(`Firestore GET ${caminho}: ${resp.status} ${await resp.text()}`);
      const dados = deCampos((await resp.json()).fields || {});
      // 🆘 Suporte remoto com o tempo vencido: para o servidor é como se não fosse da equipe
      if (!opcoes.bruto && dados.suporte === true && /^lojas\/[^/]+\/equipe\/[^/]+$/.test(caminho) && !(Number(dados.suporteAteMs) > Date.now())) return null;
      return dados;
    },
    // Atualiza só os campos informados de um documento existente
    async atualizar(caminho, dados) {
      const resp = await fetch(`https://firestore.googleapis.com/v1/${base}:commit`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ writes: [{ update: { name: `${base}/${caminho}`, fields: paraCampos(dados) }, updateMask: { fieldPaths: Object.keys(dados) }, currentDocument: { exists: true } }] })
      });
      if (!resp.ok) throw new Error(`Firestore update ${caminho}: ${resp.status} ${await resp.text()}`);
    },
    // 🏪 Só os ids de uma coleção (sem baixar os campos), até "max" (20/12/2026)
    async listarIds(colecao, max = 2000) {
      const ids = [];
      let pagina = '';
      for (let i = 0; i < 20 && ids.length < max; i++) {
        const resp = await fetch(`${url}/${colecao}?pageSize=300&mask.fieldPaths=slug${pagina ? `&pageToken=${encodeURIComponent(pagina)}` : ''}`, { headers: await cabecalhos() });
        if (!resp.ok) throw new Error(`Firestore list ${colecao}: ${resp.status} ${await resp.text()}`);
        const r = await resp.json();
        (r.documents || []).forEach(d => ids.push(d.name.split('/').pop()));
        if (!r.nextPageToken) break;
        pagina = r.nextPageToken;
      }
      return ids.slice(0, max);
    },
    // 🏪 Lê vários documentos de uma vez: { caminho: dados | null } (20/12/2026)
    async lerVarios(caminhos) {
      const out = {};
      for (let i = 0; i < caminhos.length; i += 100) {
        const parte = caminhos.slice(i, i + 100);
        if (!parte.length) continue;
        const resp = await fetch(`https://firestore.googleapis.com/v1/${base}:batchGet`, {
          method: 'POST', headers: await cabecalhos(),
          body: JSON.stringify({ documents: parte.map(c => `${base}/${c}`) })
        });
        if (!resp.ok) throw new Error(`Firestore batchGet: ${resp.status} ${await resp.text()}`);
        for (const item of await resp.json()) {
          if (!item || !item.found) continue;
          const caminho = item.found.name.slice(base.length + 1);
          const dados = deCampos(item.found.fields || {});
          if (dados.suporte === true && /^lojas\/[^/]+\/equipe\/[^/]+$/.test(caminho) && !(Number(dados.suporteAteMs) > Date.now())) continue;
          out[caminho] = dados;
        }
      }
      for (const c of caminhos) if (!(c in out)) out[c] = null;
      return out;
    },
    // Lista todos os documentos de uma coleção (até 2000)
    async listar(colecao) {
      const docs = [];
      let pagina = '';
      for (let i = 0; i < 10; i++) {
        const resp = await fetch(`${url}/${colecao}?pageSize=200${pagina ? `&pageToken=${encodeURIComponent(pagina)}` : ''}`, { headers: await cabecalhos() });
        if (!resp.ok) throw new Error(`Firestore list ${colecao}: ${resp.status} ${await resp.text()}`);
        const r = await resp.json();
        (r.documents || []).forEach(d => docs.push({ id: d.name.split('/').pop(), ...deCampos(d.fields || {}) }));
        if (!r.nextPageToken) break;
        pagina = r.nextPageToken;
      }
      if (/\/equipe$/.test(colecao)) return docs.filter(x => !(x.suporte === true && !(Number(x.suporteAteMs) > Date.now())));
      return docs;
    },
    // Pedidos/vendas dos últimos 7 dias da loja, para o cartão do Master (v307).
    // Antes era runAggregationQuery (count + sum totalCentavos com desigualdade em
    // criadoEm): essa combinação exige índice composto criadoEm+totalCentavos, que
    // não existe no banco — falhava em TODAS as lojas (FAILED_PRECONDITION) e o
    // cartão mostrava "—", enquanto último pedido/caixa (runQuery simples) abriam.
    // Agora é a mesma consulta de campo único que o painel usa (entregueEm >=,
    // índice automático), somando aqui no servidor com o critério do painel.
    // entregueEm existe em carimbo e em texto ISO (baixa offline do motoboy):
    // busca dos dois jeitos e junta sem contar o mesmo pedido duas vezes.
    async resumoPedidos(lojaId, loja, agoraMs = Date.now()) {
      const inicio = inicioJanela7Dias(loja, agoraMs);
      const campos = ['status', 'totalCentavos', 'entregueEm', 'concluidoEm', 'criadoEm'];
      const buscar = async (valor) => {
        const resp = await fetch(`${url}/lojas/${lojaId}:runQuery`, {
          method: 'POST',
          headers: await cabecalhos(),
          body: JSON.stringify({ structuredQuery: {
            select: { fields: campos.map(fieldPath => ({ fieldPath })) },
            from: [{ collectionId: 'pedidos' }],
            where: { fieldFilter: { field: { fieldPath: 'entregueEm' }, op: 'GREATER_THAN_OR_EQUAL', value: valor } },
            limit: 5000
          } })
        });
        if (!resp.ok) throw new Error(`Firestore query: ${resp.status} ${await resp.text()}`);
        return (await resp.json()).filter(r => r.document)
          .map(r => ({ id: r.document.name.split('/').pop(), ...deCampos(r.document.fields || {}) }));
      };
      const [carimbo, texto] = await Promise.allSettled([
        buscar({ timestampValue: new Date(inicio).toISOString() }),
        buscar({ stringValue: new Date(inicio).toISOString() })
      ]);
      if (carimbo.status === 'rejected' && texto.status === 'rejected') throw carimbo.reason;
      const docs = [
        ...(carimbo.status === 'fulfilled' ? carimbo.value : []),
        ...(texto.status === 'fulfilled' ? texto.value : [])
      ];
      const parcial = carimbo.status === 'rejected' || texto.status === 'rejected' || docs.length >= 5000;
      return { ...resumo7DiasMaster(docs, loja, agoraMs), ...(parcial ? { parcial: true } : {}) };
    },
    // Soma nativa (sum) do que o motoboy já recebeu em corridas pagas, desde o início (usa o índice motoboyId + repasseMotoboyStatus)
    async somarPagoMotoboy(lojaId, uid) {
      const igual = (campo, v) => ({ fieldFilter: { field: { fieldPath: campo }, op: 'EQUAL', value: { stringValue: v } } });
      const resp = await fetch(`${url}/lojas/${lojaId}:runAggregationQuery`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ structuredAggregationQuery: {
          structuredQuery: { from: [{ collectionId: 'pedidos' }], where: { compositeFilter: { op: 'AND', filters: [igual('motoboyId', uid), igual('repasseMotoboyStatus', 'pago')] } } },
          aggregations: [{ alias: 'n', count: {} }, { alias: 'total', sum: { field: { fieldPath: 'repassePagoCentavos' } } }]
        } })
      });
      if (!resp.ok) throw new Error(`Firestore agg: ${resp.status} ${await resp.text()}`);
      const r = await resp.json();
      const campos = (r[0] && r[0].result && r[0].result.aggregateFields) || {};
      return { corridas: deValor(campos.n || { integerValue: '0' }) || 0, centavos: Math.round(deValor(campos.total || { integerValue: '0' }) || 0) };
    },
    async ultimoPedido(lojaId) {
      const resp = await fetch(`${url}/lojas/${lojaId}:runQuery`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'pedidos' }], orderBy: [{ field: { fieldPath: 'criadoEm' }, direction: 'DESCENDING' }], limit: 1, select: { fields: [{ fieldPath: 'criadoEm' }] } } })
      });
      if (!resp.ok) throw new Error(`Firestore query: ${resp.status} ${await resp.text()}`);
      const r = await resp.json();
      const d = r.find(x => x.document);
      return d ? deValor(d.document.fields.criadoEm || { nullValue: null }) : null;
    },
    // Último turno de caixa aberto (Monitor de saúde do Master): quando abriu e se ainda está aberto
    async ultimoTurno(lojaId) {
      const resp = await fetch(`${url}/lojas/${lojaId}:runQuery`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'turnos' }], orderBy: [{ field: { fieldPath: 'abertoEm' }, direction: 'DESCENDING' }], limit: 1, select: { fields: [{ fieldPath: 'abertoEm' }, { fieldPath: 'status' }] } } })
      });
      if (!resp.ok) throw new Error(`Firestore query: ${resp.status} ${await resp.text()}`);
      const r = await resp.json();
      const d = r.find(x => x.document);
      if (!d) return null;
      const f = d.document.fields || {};
      return { em: deValor(f.abertoEm || { nullValue: null }), aberto: deValor(f.status || { nullValue: null }) === 'aberto' };
    },
    // Apaga documentos (tudo ou nada)
    // Nomes das pastas (coleções) dentro de um documento
    async listarColecoes(caminhoDoc) {
      const ids = [];
      let pagina = '';
      for (let i = 0; i < 20; i++) {
        const resp = await fetch(`${url}/${caminhoDoc}:listCollectionIds`, {
          method: 'POST', headers: await cabecalhos(), body: JSON.stringify({ pageSize: 100, ...(pagina ? { pageToken: pagina } : {}) })
        });
        if (!resp.ok) throw new Error(`Firestore listCollectionIds ${caminhoDoc}: ${resp.status} ${await resp.text()}`);
        const r = await resp.json();
        ids.push(...(r.collectionIds || []));
        if (!r.nextPageToken) break;
        pagina = r.nextPageToken;
      }
      return ids;
    },
    // Caminhos (só os nomes, sem os dados) de todos os documentos de uma pasta debaixo de caminhoPai,
    // em qualquer nível (ex.: pedidos/X/chat_entrega), até "max"
    async caminhosDe(caminhoPai, colecao, max, orcamento) {
      const out = [];
      let ultimo = null;
      while (out.length < max && (!orcamento || orcamento.n < orcamento.max)) {
        if (orcamento) orcamento.n++;
        const limite = Math.min(1000, max - out.length);
        const structuredQuery = {
          from: [{ collectionId: colecao, allDescendants: true }],
          select: { fields: [{ fieldPath: '__name__' }] },
          orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
          limit: limite,
          ...(ultimo ? { startAt: { values: [{ referenceValue: ultimo }], before: false } } : {})
        };
        const resp = await fetch(`${url}/${caminhoPai}:runQuery`, { method: 'POST', headers: await cabecalhos(), body: JSON.stringify({ structuredQuery }) });
        if (!resp.ok) throw new Error(`Firestore runQuery ${colecao}: ${resp.status} ${await resp.text()}`);
        const linhas = (await resp.json()).filter(x => x && x.document && x.document.name);
        for (const x of linhas) out.push(x.document.name.slice(base.length + 1));
        if (linhas.length < limite) break;
        ultimo = linhas[linhas.length - 1].document.name;
      }
      return out;
    },
    async apagar(caminhos) {
      const resp = await fetch(`https://firestore.googleapis.com/v1/${base}:commit`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ writes: caminhos.map(c => ({ delete: `${base}/${c}` })) })
      });
      if (!resp.ok) throw new Error(`Firestore delete: ${resp.status} ${await resp.text()}`);
    },
    // Logins (Firebase Authentication) via Identity Toolkit
    async buscarLoginPorEmail(email) {
      const resp = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${conta.project_id}/accounts:lookup`, {
        method: 'POST', headers: await cabecalhos(), body: JSON.stringify({ email: [email] })
      });
      if (!resp.ok) throw new Error(`Auth lookup: ${resp.status} ${await resp.text()}`);
      const r = await resp.json();
      return r.users && r.users[0] ? r.users[0].localId : null;
    },
    // Quais destes logins entram com Google (conta de cliente também). Até 100 por consulta. Erro = joga (não apaga nada).
    async loginsComGoogle(uids) {
      const comGoogle = new Set();
      for (let i = 0; i < uids.length; i += 100) {
        const resp = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${conta.project_id}/accounts:lookup`, {
          method: 'POST', headers: await cabecalhos(), body: JSON.stringify({ localId: uids.slice(i, i + 100) })
        });
        if (!resp.ok) throw new Error(`Auth lookup: ${resp.status} ${await resp.text()}`);
        const r = await resp.json();
        for (const u of r.users || []) if ((u.providerUserInfo || []).some(p => p && p.providerId === 'google.com')) comGoogle.add(String(u.localId));
      }
      return comGoogle;
    },
    // Como a pessoa entra (21/12/2026, senhas da equipe): e-mail, se tem senha e se entra com Google. Nunca devolve a senha (a Google só guarda o hash).
    async infoLogin(uid) {
      const resp = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${conta.project_id}/accounts:lookup`, {
        method: 'POST', headers: await cabecalhos(), body: JSON.stringify({ localId: [uid] })
      });
      if (!resp.ok) throw new Error(`Auth lookup: ${resp.status} ${await resp.text()}`);
      const u = ((await resp.json()).users || [])[0];
      if (!u) return null;
      const prov = (u.providerUserInfo || []).map(p => p && p.providerId).filter(Boolean);
      return { email: u.email || null, google: prov.includes('google.com'), senha: Boolean(u.passwordHash) || prov.includes('password'), desativado: u.disabled === true };
    },
    async trocarSenhaLogin(uid, senha) {
      const resp = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${conta.project_id}/accounts:update`, {
        method: 'POST', headers: await cabecalhos(), body: JSON.stringify({ localId: uid, password: senha })
      });
      const r = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const msg = (r.error && r.error.message) || '';
        if (msg.includes('WEAK_PASSWORD')) throw new ErroPedido('Senha fraca: use pelo menos 6 caracteres.');
        throw new Error(`Auth update: ${resp.status} ${JSON.stringify(r)}`);
      }
      return true;
    },
    // Apaga logins (e-mail e senha) de vez. Até 1000 por vez. Devolve quantos a Google não conseguiu apagar.
    async apagarLogins(uids) {
      let falhas = 0;
      for (let i = 0; i < uids.length; i += 1000) {
        const resp = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${conta.project_id}/accounts:batchDelete`, {
          method: 'POST', headers: await cabecalhos(), body: JSON.stringify({ localIds: uids.slice(i, i + 1000), force: true })
        });
        const r = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(`Auth delete: ${resp.status} ${JSON.stringify(r)}`);
        falhas += (r.errors || []).length;
      }
      return falhas;
    },
    async criarLogin(email, senha, nome) {
      const resp = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${conta.project_id}/accounts`, {
        method: 'POST', headers: await cabecalhos(), body: JSON.stringify({ email, password: senha, displayName: nome })
      });
      const r = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const msg = r.error?.message || '';
        if (msg.includes('EMAIL_EXISTS')) return null;
        if (msg.includes('WEAK_PASSWORD')) throw new ErroPedido('Senha fraca: use pelo menos 6 caracteres.');
        if (msg.includes('INVALID_EMAIL')) throw new ErroPedido('E-mail inválido.');
        throw new Error(`Auth create: ${resp.status} ${JSON.stringify(r)}`);
      }
      return r.localId;
    },
    // Várias gravações juntas (tudo ou nada). Cada item: { caminho, dados, novo: true|false, versao (só se ninguém mexeu), existe (só se já existir),
    // mascara (grava só os campos enviados), horaServidor: [campos] } — ou { caminho, apagar: true }
    async gravarJuntos(itens) {
      const resp = await fetch(`https://firestore.googleapis.com/v1/${base}:commit`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({
          writes: itens.map(it => it.apagar ? { delete: `${base}/${it.caminho}`, ...(it.versao ? { currentDocument: { updateTime: it.versao } } : {}) } : ({
            update: { name: `${base}/${it.caminho}`, fields: paraCampos(it.dados) },
            // somas: soma nos campos (atômico) e grava só os campos enviados; mascara: grava só os campos enviados
            ...(it.somas || it.mascara || it.uniao || it.tirar ? { updateMask: { fieldPaths: Object.keys(it.dados) } } : {}),
            ...(it.versao ? { currentDocument: { updateTime: it.versao } } : it.novo ? { currentDocument: { exists: false } } : it.existe ? { currentDocument: { exists: true } } : {}),
            updateTransforms: [...(it.horaServidor || []).map(c => ({ fieldPath: c, setToServerValue: 'REQUEST_TIME' })),
              ...Object.entries(it.somas || {}).map(([c, n]) => ({ fieldPath: c, increment: paraValor(n) })),
              // uniao: junta itens a uma lista sem repetir; tirar: tira itens da lista
              ...Object.entries(it.uniao || {}).map(([c, v]) => ({ fieldPath: c, appendMissingElements: { values: v.map(paraValor) } })),
              ...Object.entries(it.tirar || {}).map(([c, v]) => ({ fieldPath: c, removeAllFromArray: { values: v.map(paraValor) } }))]
          }))
        })
      });
      if (resp.ok) return true;
      const texto = await resp.text();
      if (resp.status === 409 || /ALREADY_EXISTS|FAILED_PRECONDITION/.test(texto)) return false;
      throw new Error(`Firestore commit: ${resp.status} ${texto}`);
    },
    // Soma valores em campos numéricos (atômico) e grava outros campos junto. Cria o documento se não existir.
    // Retorna os valores DEPOIS da soma: { campo: novoValor }.
    async incrementar(caminho, somas, dados = {}) {
      const resp = await fetch(`https://firestore.googleapis.com/v1/${base}:commit`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ writes: [{
          update: { name: `${base}/${caminho}`, fields: paraCampos(dados) },
          updateMask: { fieldPaths: Object.keys(dados) },
          updateTransforms: Object.entries(somas).map(([c, n]) => ({ fieldPath: c, increment: paraValor(n) }))
        }] })
      });
      if (!resp.ok) throw new Error(`Firestore increment ${caminho}: ${resp.status} ${await resp.text()}`);
      const r = await resp.json();
      const valores = ((r.writeResults && r.writeResults[0] && r.writeResults[0].transformResults) || []).map(deValor);
      return Object.fromEntries(Object.keys(somas).map((c, i) => [c, Number(valores[i]) || 0]));
    },
    // Atualiza campos de vários documentos existentes (até 400 por envio)
    async atualizarVarios(lista) {
      for (let i = 0; i < lista.length; i += 400) {
        const resp = await fetch(`https://firestore.googleapis.com/v1/${base}:commit`, {
          method: 'POST',
          headers: await cabecalhos(),
          body: JSON.stringify({ writes: lista.slice(i, i + 400).map(it => ({ update: { name: `${base}/${it.caminho}`, fields: paraCampos(it.dados) }, updateMask: { fieldPaths: Object.keys(it.dados) }, currentDocument: { exists: true } })) })
        });
        if (!resp.ok) throw new Error(`Firestore commit: ${resp.status} ${await resp.text()}`);
      }
    },
    // Acrescenta itens numa lista do documento (como arrayUnion), sem reescrever o que já está lá
    async adicionarNaLista(caminho, campo, itens) {
      const resp = await fetch(`https://firestore.googleapis.com/v1/${base}:commit`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ writes: [{ transform: { document: `${base}/${caminho}`, fieldTransforms: [{ fieldPath: campo, appendMissingElements: { values: itens.map(paraValor) } }] }, currentDocument: { exists: true } }] })
      });
      if (!resp.ok) throw new Error(`Firestore lista ${caminho}: ${resp.status} ${await resp.text()}`);
    },
    // Acrescenta itens em listas de vários documentos num envio só (tudo ou nada)
    async adicionarEmVarias(lista) {
      const resp = await fetch(`https://firestore.googleapis.com/v1/${base}:commit`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ writes: lista.map(it => ({ transform: { document: `${base}/${it.caminho}`, fieldTransforms: [{ fieldPath: it.campo, appendMissingElements: { values: it.itens.map(paraValor) } }] }, currentDocument: { exists: true } })) })
      });
      if (!resp.ok) throw new Error(`Firestore listas: ${resp.status} ${await resp.text()}`);
    },
    // Lê com a "versão" do documento (para gravar só se ninguém mexeu antes)
    async lerComVersao(caminho) {
      const resp = await fetch(`${url}/${caminho}`, { headers: await cabecalhos() });
      if (resp.status === 404) return null;
      if (!resp.ok) throw new Error(`Firestore GET ${caminho}: ${resp.status} ${await resp.text()}`);
      const d = await resp.json();
      return { dados: deCampos(d.fields || {}), versao: d.updateTime };
    },
    async atualizarSeVersao(caminho, dados, versao) {
      const resp = await fetch(`https://firestore.googleapis.com/v1/${base}:commit`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ writes: [{ update: { name: `${base}/${caminho}`, fields: paraCampos(dados) }, updateMask: { fieldPaths: Object.keys(dados) }, currentDocument: { updateTime: versao } }] })
      });
      if (resp.ok) return true;
      const texto = await resp.text();
      if (resp.status === 409 || /FAILED_PRECONDITION/.test(texto)) return false;
      throw new Error(`Firestore commit ${caminho}: ${resp.status} ${texto}`);
    },
    // Documentos de uma subcoleção com campo == valor (índice simples, automático)
    async consultarIgual(pai, colecao, campo, valor, limite = 20) {
      const resp = await fetch(`${url}/${pai}:runQuery`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ structuredQuery: { from: [{ collectionId: colecao }], where: { fieldFilter: { field: { fieldPath: campo }, op: 'EQUAL', value: paraValor(valor) } }, limit: limite } })
      });
      if (!resp.ok) throw new Error(`Firestore query ${colecao}: ${resp.status} ${await resp.text()}`);
      return (await resp.json()).filter(r => r.document).map(r => ({ id: r.document.name.split('/').pop(), ...deCampos(r.document.fields || {}) }));
    },
    // Documentos cujo ID está entre deId e ateId (IDs que começam pela hora, ex.: auditoria), do mais novo para o mais antigo
    async consultarIntervaloIds(pai, colecao, deId, ateId, limite = 500) {
      const ref = (id) => ({ referenceValue: `${base}/${pai}/${colecao}/${id}` });
      const resp = await fetch(`${url}/${pai}:runQuery`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ structuredQuery: { from: [{ collectionId: colecao }], where: { compositeFilter: { op: 'AND', filters: [
          { fieldFilter: { field: { fieldPath: '__name__' }, op: 'GREATER_THAN_OR_EQUAL', value: ref(deId) } },
          { fieldFilter: { field: { fieldPath: '__name__' }, op: 'LESS_THAN', value: ref(ateId) } }
        ] } }, orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: limite } })
      });
      if (!resp.ok) throw new Error(`Firestore query ${colecao}: ${resp.status} ${await resp.text()}`);
      // Ordem crescente pelo ID (a decrescente exige um índice extra no Firebase); devolve do mais novo para o mais velho
      return (await resp.json()).filter(r => r.document).map(r => ({ id: r.document.name.split('/').pop(), ...deCampos(r.document.fields || {}) })).reverse();
    },
    // IDs dos documentos de uma subcoleção com campo < valor (índice simples, automático). Só os IDs, sem os dados.
    async consultarMenorQue(pai, colecao, campo, valor, limite = 500) {
      const resp = await fetch(`${url}/${pai}:runQuery`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ structuredQuery: { select: { fields: [{ fieldPath: '__name__' }] }, from: [{ collectionId: colecao }], where: { fieldFilter: { field: { fieldPath: campo }, op: 'LESS_THAN', value: paraValor(valor) } }, limit: limite } })
      });
      if (!resp.ok) throw new Error(`Firestore query ${colecao}: ${resp.status} ${await resp.text()}`);
      return (await resp.json()).filter(r => r.document).map(r => r.document.name.split('/').pop());
    },
    // Documentos de uma subcoleção com campo >= valor, do mais novo para o mais antigo (índice simples, automático)
    async consultarMaiorIgual(pai, colecao, campo, valor, limite = 500) {
      const resp = await fetch(`${url}/${pai}:runQuery`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ structuredQuery: { from: [{ collectionId: colecao }], where: { fieldFilter: { field: { fieldPath: campo }, op: 'GREATER_THAN_OR_EQUAL', value: paraValor(valor) } }, orderBy: [{ field: { fieldPath: campo }, direction: 'DESCENDING' }], limit: limite } })
      });
      if (!resp.ok) throw new Error(`Firestore query ${colecao}: ${resp.status} ${await resp.text()}`);
      return (await resp.json()).filter(r => r.document).map(r => ({ id: r.document.name.split('/').pop(), ...deCampos(r.document.fields || {}) }));
    },
    // Documentos com campo entre [de, ate) (o mesmo campo nos dois filtros: índice simples, automático)
    async consultarEntre(pai, colecao, campo, de, ate, limite = 500) {
      const resp = await fetch(`${url}/${pai}:runQuery`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({ structuredQuery: { from: [{ collectionId: colecao }], where: { compositeFilter: { op: 'AND', filters: [
          { fieldFilter: { field: { fieldPath: campo }, op: 'GREATER_THAN_OR_EQUAL', value: paraValor(de) } },
          { fieldFilter: { field: { fieldPath: campo }, op: 'LESS_THAN', value: paraValor(ate) } }] } }, limit: limite } })
      });
      if (!resp.ok) throw new Error(`Firestore query ${colecao}: ${resp.status} ${await resp.text()}`);
      return (await resp.json()).filter(r => r.document).map(r => ({ id: r.document.name.split('/').pop(), ...deCampos(r.document.fields || {}) }));
    },
    // Cria o documento só se ele ainda não existir. Retorna false se já existia.
    async criarSeNaoExiste(caminho, dados, camposHoraServidor = []) {
      const resp = await fetch(`https://firestore.googleapis.com/v1/${base}:commit`, {
        method: 'POST',
        headers: await cabecalhos(),
        body: JSON.stringify({
          writes: [{
            update: { name: `${base}/${caminho}`, fields: paraCampos(dados) },
            currentDocument: { exists: false },
            updateTransforms: camposHoraServidor.map(c => ({ fieldPath: c, setToServerValue: 'REQUEST_TIME' }))
          }]
        })
      });
      if (resp.ok) return true;
      const texto = await resp.text();
      if (resp.status === 409 || /ALREADY_EXISTS|FAILED_PRECONDITION/.test(texto)) return false;
      throw new Error(`Firestore commit ${caminho}: ${resp.status} ${texto}`);
    }
  };
}

function paraValor(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(paraValor) } };
  return { mapValue: { fields: paraCampos(v) } };
}
function paraCampos(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k] = paraValor(v);
  return out;
}
function deValor(x) {
  if ('stringValue' in x) return x.stringValue;
  if ('integerValue' in x) return Number(x.integerValue);
  if ('doubleValue' in x) return x.doubleValue;
  if ('booleanValue' in x) return x.booleanValue;
  if ('nullValue' in x) return null;
  if ('timestampValue' in x) return x.timestampValue;
  if ('arrayValue' in x) return (x.arrayValue.values || []).map(deValor);
  if ('mapValue' in x) return deCampos(x.mapValue.fields || {});
  return null;
}
function deCampos(campos) {
  const out = {};
  for (const [k, v] of Object.entries(campos)) out[k] = deValor(v);
  return out;
}

// =====================================================================
// CADASTRO DE LOJA (teste grátis): o dono cria o login no app e manda o
// token; aqui conferimos a assinatura do token (Web Crypto) e criamos
// loja + link + equipe + perfil numa gravação única.
// =====================================================================
const SLUGS_RESERVADOS = new Set(['api', 'master', 'admin', 'painel', 'motoboy', 'pedido', 'js', 'css', 'sw', 'www', 'app', 'login', 'entrar', 'cadastro', 'suporte', 'ajuda', 'termos', 'privacidade', 'manifest', 'fotos', 'publico', 'demo', 'lojas', 'garcom']);

async function criarLoja(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Cadastro temporariamente indisponível.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite('cad:' + ip)) throw new ErroPedido('Muitas tentativas. Aguarde alguns minutos.', 429);

    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo e tente outra vez.', 401); }

    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const nomeDono = String(corpo.nomeDono || '').trim().slice(0, 60);
    const nomeLoja = String(corpo.nomeLoja || '').trim().slice(0, 60);
    if (corpo.aceiteTermos !== VERSAO_TERMOS) throw new ErroPedido('Para criar a loja, aceite os Termos de Uso e a Política de Privacidade.');
    const slug = String(corpo.slug || '').toLowerCase();
    const whatsapp = String(corpo.whatsapp || '').replace(/\D/g, '');
    if (nomeDono.length < 2) throw new ErroPedido('Informe seu nome.');
    if (nomeLoja.length < 2) throw new ErroPedido('Informe o nome da loja.');
    if (!/^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$/.test(slug)) {
      const e = new ErroPedido('Endereço inválido: use de 3 a 30 letras minúsculas, números ou traço.'); e.campo = 'slug'; throw e;
    }
    if (SLUGS_RESERVADOS.has(slug)) { const e = new ErroPedido('Esse endereço é reservado. Escolha outro.'); e.campo = 'slug'; throw e; }
    if (whatsapp.length < 10 || whatsapp.length > 13) throw new ErroPedido('Informe o WhatsApp com DDD.');

    const fs = await firestore(env);
    const uid = usuario.sub;

    // Já tem loja? Não cria outra: devolve a existente
    const perfil = await fs.ler(`usuarios/${uid}`);
    if (perfil && perfil.slug) return jsonResponse({ slug: perfil.slug, jaExistia: true });

    if (await fs.ler(`slugs/${slug}`)) { const e = new ErroPedido('Esse endereço já está em uso. Escolha outro.', 409); e.campo = 'slug'; throw e; }

    const lojaId = 'l_' + [...crypto.getRandomValues(new Uint8Array(10))].map(b => b.toString(16).padStart(2, '0')).join('');
    const trialAte = new Date(Date.now() + DIAS_TESTE * DIA_MS);
    const ok = await fs.gravarJuntos([
      { caminho: `slugs/${slug}`, dados: { lojaId, ativo: true }, novo: true },
      {
        caminho: `lojas/${lojaId}`, novo: true, horaServidor: ['criadoEm'],
        dados: {
          nome: nomeLoja, slug, donoUid: uid, whatsapp,
          corPrimaria: '#ea1d2c', tempoEstimado: corpo.tipo === 'varejo' ? '1-2 dias' : '30-45 min',
          layoutVitrine: corpo.tipo === 'varejo' ? 'varejo' : 'gastronomia',
          plano: 'teste', trialAte, ativo: true, origemParceiro: String(corpo.parceiroRef || '').slice(0, 40) || null,
          termosVersao: VERSAO_TERMOS, termosAceitoEm: new Date(), termosAceitoPor: uid
        }
      },
      { caminho: `lojas/${lojaId}/equipe/${uid}`, dados: { papel: 'dono', nome: nomeDono, email: usuario.email || null }, novo: true },
      {
        caminho: `usuarios/${uid}`, horaServidor: ['criadoEm'],
        dados: { nome: nomeDono, email: usuario.email || null, lojaId, slug, roles: ['balcao', 'cliente'] }
      },
      { caminho: `acessosEquipe/${uid}`, dados: { atualizadoEm: new Date() }, uniao: { lojas: [lojaId] } }
    ]);
    if (!ok) { const e = new ErroPedido('Esse endereço acabou de ser usado. Escolha outro.', 409); e.campo = 'slug'; throw e; }
    return jsonResponse({ slug, lojaId, trialAte: trialAte.toISOString() }, 201);
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message, campo: err.campo || null }, err.status);
    console.error('criarLoja', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível criar a loja agora. Tente novamente.' }, 500);
  }
}

// ---- Validação do token de login do Firebase (JWT RS256) com Web Crypto ----
let chavesGoogleCache = { chaves: null, expira: 0 };

function base64urlParaBytes(texto) {
  const b64 = texto.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((texto.length + 3) % 4);
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}

async function chavesPublicasFirebase() {
  if (chavesGoogleCache.chaves && chavesGoogleCache.expira > Date.now()) return chavesGoogleCache.chaves;
  const resp = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!resp.ok) throw new Error('Não foi possível obter as chaves do Firebase');
  const idade = Number((resp.headers.get('Cache-Control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
  const { keys } = await resp.json();
  chavesGoogleCache = { chaves: keys, expira: Date.now() + idade * 1000 };
  return keys;
}

async function verificarTokenFirebase(token, projectId) {
  const partes = String(token || '').split('.');
  if (partes.length !== 3) throw new Error('token malformado');
  const [h, p, s] = partes;
  const texto = (b) => new TextDecoder().decode(base64urlParaBytes(b));
  const cabecalho = JSON.parse(texto(h));
  if (cabecalho.alg !== 'RS256' || !cabecalho.kid) throw new Error('algoritmo inválido');
  const jwk = (await chavesPublicasFirebase()).find(k => k.kid === cabecalho.kid);
  if (!jwk) throw new Error('chave desconhecida');
  const chave = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valido = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', chave, base64urlParaBytes(s), new TextEncoder().encode(`${h}.${p}`));
  if (!valido) throw new Error('assinatura inválida');
  const dados = JSON.parse(texto(p));
  const agora = Math.floor(Date.now() / 1000);
  if (dados.aud !== projectId) throw new Error('aud');
  if (dados.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('iss');
  if (!dados.sub || typeof dados.sub !== 'string') throw new Error('sub');
  if (!(dados.exp > agora) || dados.iat > agora + 300) throw new Error('tempo');
  return dados;
}

// =====================================================================
// EQUIPE: o dono adiciona/remove balcão, cozinha e entregadores.
// Conferimos o token e se quem pede é o DONO da loja informada.
// =====================================================================
async function gerenciarEquipe(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível no momento.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite('eq:' + ip)) throw new ErroPedido('Muitas tentativas. Aguarde alguns minutos.', 429);
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo e tente outra vez.', 401); }

    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');

    const fs = await firestore(env);
    const eu = await fs.ler(`lojas/${lojaId}/equipe/${usuario.sub}`);
    if (!eu || eu.papel !== 'dono') throw new ErroPedido('Só o dono da loja pode mexer na equipe.', 403);
    if (eu.suporte === true) throw new ErroPedido(MSG_SUPORTE_BLOQUEADO, 403);
    const loja = await fs.ler(`lojas/${lojaId}`);
    if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
    // Endereço (slug) da loja: o gravado nela, ou o enviado pelo app se apontar para esta loja
    let slugLoja = loja.slug || null;
    const slugEnviado = String(corpo.slug || '').toLowerCase();
    if (!slugLoja && /^[a-z0-9-]{2,40}$/.test(slugEnviado)) {
      const s = await fs.ler(`slugs/${slugEnviado}`);
      if (s && s.lojaId === lojaId) slugLoja = slugEnviado;
    }

    // 🔐 Senha e PIN da equipe (21/12/2026, pedido do dono). Senha e PIN ficam só como hash (a Google e o Firestore não guardam o texto):
    // dá para ver COMO a pessoa entra e REDEFINIR, nunca ler a senha antiga. Conta Google: nada aqui (a senha é da conta Google dela).
    // Conta usada em outra loja ou dona de loja: não troca (seria mexer no login dela fora desta loja); a pessoa usa "Esqueci minha senha".
    if (corpo.acao === 'credenciais' || corpo.acao === 'trocarSenha' || corpo.acao === 'zerarPin') {
      const uid = String(corpo.uid || '');
      if (!/^[A-Za-z0-9]{6,128}$/.test(uid)) throw new ErroPedido('Pessoa inválida.');
      if (uid === usuario.sub) throw new ErroPedido('Para a sua própria senha, use "Esqueci minha senha" na tela de entrar.', 409);
      const [membro, ent, acessos, perfil, pinOp] = await Promise.all([fs.ler(`lojas/${lojaId}/equipe/${uid}`), fs.ler(`lojas/${lojaId}/entregadores/${uid}`),
        fs.ler(`acessosEquipe/${uid}`).catch(() => null), fs.ler(`usuarios/${uid}`).catch(() => null), fs.ler(`lojas/${lojaId}/segredos/pinOp_${uid}`)]);
      const pessoa = membro || ent;
      if (!pessoa || (membro && membro.suporte === true)) throw new ErroPedido('Pessoa não encontrada na equipe.', 404);
      if (membro && membro.papel === 'dono') throw new ErroPedido('Não dá para mexer na senha de outro dono.', 403);
      const info = await fs.infoLogin(uid);
      const outrasLojas = (Array.isArray(acessos && acessos.lojas) ? acessos.lojas : []).filter(l => l !== lojaId);
      const deOutraLoja = outrasLojas.length > 0 || Boolean(perfil && perfil.lojaId && perfil.lojaId !== lojaId);
      const podeTrocarSenha = Boolean(info && info.senha && !info.google && !deOutraLoja);
      const nome = textoLimpo(pessoa.nome, 60) || 'Equipe';
      const ehBalcao = Boolean(membro && (membro.papel || 'balcao') === 'balcao');
      if (corpo.acao === 'credenciais') {
        return jsonResponse({ nome, email: (info && info.email) || pessoa.email || null, google: Boolean(info && info.google), temSenha: Boolean(info && info.senha),
          podeTrocarSenha, motivo: !info ? 'semLogin' : info.google ? 'google' : deOutraLoja ? 'outraLoja' : !info.senha ? 'semSenha' : null,
          pinCaixa: ehBalcao ? { temPin: Boolean(pinOp) } : null });
      }
      if (corpo.acao === 'trocarSenha') {
        if (!podeTrocarSenha) throw new ErroPedido(info && info.google ? 'Esta pessoa entra com a conta Google: a senha é da conta Google dela.' : deOutraLoja ? 'Esta pessoa usa a mesma conta em outra loja. Ela troca a senha em "Esqueci minha senha", na tela de entrar.' : 'Esta conta não tem senha para trocar.', 409);
        const senha = String(corpo.senha || '');
        if (senha.length < 6 || senha.length > 100) throw new ErroPedido('A senha nova precisa ter pelo menos 6 caracteres.');
        await fs.trocarSenhaLogin(uid, senha);
        await gravarLogPdv(fs, lojaId, { operadorId: usuario.sub, operadorNome: eu.nome || 'Dono', papel: 'dono', acao: 'CREDENCIAL_EQUIPE', autorizadoPor: 'dono', detalhes: { pessoaId: uid, nome, oque: 'senha' } }).catch(() => {});
        return jsonResponse({ ok: true });
      }
      // zerarPin: a pessoa cria um PIN novo na próxima vez que entrar no Modo Caixa
      if (!ehBalcao) throw new ErroPedido('Só quem é do balcão tem PIN do caixa.', 409);
      if (!pinOp) return jsonResponse({ ok: true, jaSemPin: true });
      await fs.apagar([`lojas/${lojaId}/segredos/pinOp_${uid}`, `lojas/${lojaId}/segredos/pinErros_${uid}`]);
      await gravarLogPdv(fs, lojaId, { operadorId: usuario.sub, operadorNome: eu.nome || 'Dono', papel: 'dono', acao: 'CREDENCIAL_EQUIPE', autorizadoPor: 'dono', detalhes: { pessoaId: uid, nome, oque: 'pin' } }).catch(() => {});
      return jsonResponse({ ok: true });
    }

    if (corpo.acao === 'remover') {
      const uid = String(corpo.uid || '');
      const tipo = corpo.tipo === 'entregadores' ? 'entregadores' : 'equipe';
      if (!/^[A-Za-z0-9]{6,128}$/.test(uid)) throw new ErroPedido('Pessoa inválida.');
      if (uid === usuario.sub) throw new ErroPedido('Você não pode remover a si mesmo.');
      const alvo = await fs.ler(`lojas/${lojaId}/${tipo}/${uid}`);
      if (!alvo) throw new ErroPedido('Essa pessoa já não está na equipe.', 404);
      if (alvo.papel === 'dono') throw new ErroPedido('O dono não pode ser removido.');
      const caminhos = [`lojas/${lojaId}/${tipo}/${uid}`];
      // 🏪 Ainda fica nesta loja pela outra lista (ex.: balcão e motoboy)? Então o login dela continua como está
      const outraLista = await fs.ler(`lojas/${lojaId}/${tipo === 'equipe' ? 'entregadores' : 'equipe'}/${uid}`).catch(() => null);
      const perfil = await fs.ler(`usuarios/${uid}`);
      let novoPerfil = null;
      if (!outraLista && perfil && perfil.lojaId === lojaId) {
        // Trabalha em outra loja? O login passa a levar para lá, em vez de ficar sem loja
        const outras = await lojasDaPessoa(fs, uid, null, { semLoja: lojaId }).catch(() => []);
        if (outras.length) novoPerfil = perfilDaLoja(outras[0], perfil);
        else caminhos.push(`usuarios/${uid}`);
      }
      await fs.apagar(caminhos);
      if (novoPerfil) await fs.gravarJuntos([{ caminho: `usuarios/${uid}`, dados: novoPerfil, mascara: true }]).catch(err => console.error('perfil', err && err.message));
      if (!outraLista) await fs.gravarJuntos([{ caminho: `acessosEquipe/${uid}`, dados: {}, tirar: { lojas: [lojaId] } }]).catch(() => {});
      try { await aplicarLimites(fs, lojaId, loja); } catch (err) { console.error('limites', err && err.message); }
      return jsonResponse({ ok: true });
    }

    // Uso do plano (tela Equipe do dono)
    if (corpo.acao === 'limites') return jsonResponse(await aplicarLimites(fs, lojaId, loja));

    // Gerente: conta do balcão que também vê os Indicadores (só os operacionais, sem o financeiro líquido)
    if (corpo.acao === 'gerente') {
      const uid = String(corpo.uid || '');
      if (!/^[A-Za-z0-9]{6,128}$/.test(uid)) throw new ErroPedido('Pessoa inválida.');
      const alvo = await fs.ler(`lojas/${lojaId}/equipe/${uid}`);
      if (!alvo) throw new ErroPedido('Essa pessoa não está na equipe.', 404);
      if ((alvo.papel || 'balcao') !== 'balcao') throw new ErroPedido('Só contas do balcão podem ser gerente.');
      await fs.atualizar(`lojas/${lojaId}/equipe/${uid}`, { gerente: corpo.ativo === true, ...(corpo.ativo === true ? {} : { aprovaDiferencaGrande: false }) });
      return jsonResponse({ ok: true });
    }
    // Gerente liberado para aprovar diferença de caixa acima de R$ 50 (só o dono liga; deixar de ser gerente desliga)
    if (corpo.acao === 'gerenteDiferencaGrande') {
      const uid = String(corpo.uid || '');
      if (!/^[A-Za-z0-9]{6,128}$/.test(uid)) throw new ErroPedido('Pessoa inválida.');
      const alvo = await fs.ler(`lojas/${lojaId}/equipe/${uid}`);
      if (!alvo) throw new ErroPedido('Essa pessoa não está na equipe.', 404);
      if ((alvo.papel || 'balcao') !== 'balcao' || alvo.gerente !== true) throw new ErroPedido('Primeiro marque essa pessoa como gerente.');
      await fs.atualizar(`lojas/${lojaId}/equipe/${uid}`, { aprovaDiferencaGrande: corpo.ativo === true });
      return jsonResponse({ ok: true });
    }

    // v321: desativar temporariamente / reativar (não entra, não conta no limite, histórico fica)
    if (corpo.acao === 'desativar' || corpo.acao === 'reativar') {
      const uid = String(corpo.uid || '');
      const tipo = corpo.tipo === 'entregadores' ? 'entregadores' : 'equipe';
      if (!/^[A-Za-z0-9]{6,128}$/.test(uid)) throw new ErroPedido('Pessoa inválida.');
      if (uid === usuario.sub) throw new ErroPedido('Você não pode desativar a si mesmo.');
      const alvo = await fs.ler(`lojas/${lojaId}/${tipo}/${uid}`);
      if (!alvo) throw new ErroPedido('Essa pessoa já não está na equipe.', 404);
      if (alvo.papel === 'dono') throw new ErroPedido('O dono não pode ser desativado.');
      const desativar = corpo.acao === 'desativar';
      await fs.atualizar(`lojas/${lojaId}/${tipo}/${uid}`, desativar
        ? { desativado: true, desativadoEm: new Date(), desativadoPor: usuario.sub, foraDoLimite: false }
        : { desativado: false, reativadoEm: new Date() });
      try { await aplicarLimites(fs, lojaId, loja); } catch (err) { console.error('limites', err && err.message); }
      await gravarLogPdv(fs, lojaId, { operadorId: usuario.sub, operadorNome: eu.nome || 'Dono', papel: 'dono', acao: desativar ? 'EQUIPE_DESATIVADA' : 'EQUIPE_REATIVADA', autorizadoPor: 'dono', detalhes: { pessoaId: uid, nome: alvo.nome || null, tipo } }).catch(() => {});
      return jsonResponse({ ok: true, desativado: desativar });
    }
    // v321: permissões por pessoa além do papel
    if (corpo.acao === 'permissoes') {
      const uid = String(corpo.uid || '');
      if (!/^[A-Za-z0-9]{6,128}$/.test(uid)) throw new ErroPedido('Pessoa inválida.');
      const alvo = await fs.ler(`lojas/${lojaId}/equipe/${uid}`);
      if (!alvo) throw new ErroPedido('Essa pessoa não está na equipe.', 404);
      if (alvo.papel === 'dono') throw new ErroPedido('O dono já tem todas as permissões.');
      const permissoes = sanitizarPermissoesSrv(corpo.permissoes, alvo.papel || 'balcao', alvo.gerente === true);
      await fs.atualizar(`lojas/${lojaId}/equipe/${uid}`, { permissoes });
      return jsonResponse({ ok: true, permissoes });
    }

    if (corpo.acao !== 'adicionar') throw new ErroPedido('Ação inválida.');
    const papel = ['balcao', 'cozinha', 'garcom', 'entregador'].includes(corpo.papel) ? corpo.papel : null;
    const nome = String(corpo.nome || '').trim().slice(0, 60);
    const email = String(corpo.email || '').trim().toLowerCase();
    const senha = String(corpo.senha || '');
    if (!papel) throw new ErroPedido('Escolha a função.');
    if (nome.length < 2) throw new ErroPedido('Informe o nome.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) throw new ErroPedido('E-mail inválido.');
    if (senha.length < 6 || senha.length > 100) throw new ErroPedido('A senha inicial precisa ter pelo menos 6 caracteres.');
    // Limite do plano: funcionários (sem contar o dono) e motoboys
    {
      const lim = limitesLoja(loja);
      const ehMoto = papel === 'entregador';
      const eqAtual = await fs.listar(`lojas/${lojaId}/equipe`);
      const donoUidAdd = (eqAtual.find(x => x.papel === 'dono' && x.suporte !== true) || {}).id || null;
      const atuais = ehMoto ? (await fs.listar(`lojas/${lojaId}/entregadores`)).filter(p => p.desativado !== true && p.id !== donoUidAdd)
        : eqAtual.filter(p => p.papel !== 'dono' && p.desativado !== true);
      const max = ehMoto ? lim.motoboys : lim.equipe;
      if (!atuais.some(p => String(p.email || '').toLowerCase() === email) && atuais.length >= max) {
        throw new ErroPedido(`O plano da loja permite ${max} ${ehMoto ? (max === 1 ? 'motoboy' : 'motoboys') : (max === 1 ? 'funcionário' : 'funcionários')} e já ${atuais.length === 1 ? 'tem 1 cadastrado' : `tem ${atuais.length} cadastrados`}. Remova alguém ou mude para o plano Pro.`, 403);
      }
    }

    let uid = await fs.criarLogin(email, senha, nome);
    const contaExistente = !uid;
    if (!uid) uid = await fs.buscarLoginPorEmail(email);
    if (!uid) throw new Error('login não encontrado após EMAIL_EXISTS');
    if (uid === usuario.sub) throw new ErroPedido('Esse é o seu próprio e-mail.');

    const itens = [];
    if (papel === 'entregador') {
      itens.push({ caminho: `lojas/${lojaId}/entregadores/${uid}`, dados: { nome, email, criadoEm: new Date(), foraDoLimite: false, desativado: false } });
    } else {
      const atual = await fs.ler(`lojas/${lojaId}/equipe/${uid}`);
      if (atual && atual.papel === 'dono') throw new ErroPedido('Essa pessoa já é dona desta loja.');
      const gerenteNovo = papel === 'balcao' && corpo.gerente === true;
      itens.push({ caminho: `lojas/${lojaId}/equipe/${uid}`, dados: { papel, nome, email, ...(atual ? {} : { criadoEm: new Date() }), foraDoLimite: false, desativado: false,
        gerente: gerenteNovo, permissoes: sanitizarPermissoesSrv(corpo.permissoes, papel, gerenteNovo) } });
    }
    // Perfil para o login levar direto à tela certa (não sobrescreve quem já é dono de outra loja)
    const perfil = await fs.ler(`usuarios/${uid}`);
    if (!perfil || !perfil.slug || perfil.lojaId === lojaId) {
      itens.push({
        caminho: `usuarios/${uid}`,
        dados: {
          nome, email, lojaId, slug: slugLoja,
          inicio: papel === 'entregador' ? 'motoboy' : papel === 'garcom' ? 'garcom' : 'painel',
          roles: papel === 'entregador' ? ['motoboy'] : papel === 'garcom' ? ['garcom'] : ['balcao']
        }
      });
    }
    // 🏪 Lista das lojas da pessoa (para escolher qual abrir quando trabalha em mais de uma)
    itens.push({ caminho: `acessosEquipe/${uid}`, dados: { atualizadoEm: new Date() }, uniao: { lojas: [lojaId] } });
    await fs.gravarJuntos(itens);
    try { await aplicarLimites(fs, lojaId, loja); } catch (err) { console.error('limites', err && err.message); }
    return jsonResponse({ ok: true, uid, contaExistente }, 201);
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('gerenciarEquipe', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível concluir agora. Tente novamente.' }, 500);
  }
}

// =====================================================================
// SALÃO / MESAS (plano Pro): o garçom lança rodadas na mesa, a cozinha recebe a rodada
// (lojas/{id}/cozinha, separado dos pedidos de entrega) e o caixa recebe a conta.
// - Mesa: lojas/{id}/mesas/{NN} (só o servidor grava; equipe lê). Valores em centavos, preço do cardápio no servidor.
// - Cada lançamento tem uma chave (idempotência): se a internet repetir o envio, não duplica.
// - Conta paga até zerar: a mesa fica livre e uma cópia vai para lojas/{id}/mesasFechadas.
// - 10% (taxa de serviço): guardado à parte em cada venda (taxaServicoCentavos), para pagar os garçons.
// =====================================================================
const MESA_OK = /^\d{2}$/;
function salaoDaLoja(loja) {
  const s = (loja && loja.salao) || {};
  const n = (v, d, min, max) => { const x = Math.round(Number(v)); return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : d; };
  return { ativo: s.ativo === true, mesas: n(s.mesas, 10, 1, 99), taxaServico: s.taxaServico !== false, taxaPct: n(s.taxaPct, 10, 0, 20), prioridadeMin: n(s.prioridadeMin ?? 10, 10, 0, 15),
    divisaoTaxa: s.divisaoTaxa === 'caixinha' ? 'caixinha' : 'por_garcom',
    // 📲 Pedido pelo QR Code da mesa: 'confirmar' (garçom confirma antes) · 'direto' (vai para a cozinha) · 'desligado' (só cardápio)
    qrModo: s.qrModo === 'direto' || s.qrModo === 'desligado' ? s.qrModo : 'confirmar' };
}
const itemAtivo = (i) => !i.cancelado;
const subtotalMesa = (m) => (m.itens || []).filter(itemAtivo).reduce((a, i) => a + (Number(i.unitarioCentavos) || 0) * (Number(i.quantidade) || 0), 0);
function contaMesa(m, salao) {
  const subtotal = subtotalMesa(m);
  const comTaxa = salao.taxaServico && m.semTaxa !== true;
  const taxa = comTaxa ? Math.round(subtotal * salao.taxaPct / 100) : 0;
  const pago = (m.pagamentos || []).reduce((a, p) => a + (Number(p.valorCentavos) || 0), 0);
  return { subtotal, taxa, comTaxa, total: subtotal + taxa, pago, falta: Math.max(0, subtotal + taxa - pago) };
}
const idCurto = () => [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(36).padStart(2, '0')).join('').slice(0, 10);

// Lê a mesa com a versão, aplica a mudança e grava só se ninguém mexeu no meio (tenta de novo até 5 vezes)
async function mexerNaMesa(fs, base, nn, mudar) {
  const caminho = `${base}/mesas/${nn}`;
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const lido = await fs.lerComVersao(caminho);
    const atual = lido && lido.dados.status && lido.dados.status !== 'livre' ? lido.dados : null;
    const r = await mudar(atual, lido ? lido.dados : null);
    if (!r || !r.mesa) return r ? r.resposta : null;
    const escrita = [{ caminho, dados: r.mesa, ...(lido ? { versao: lido.versao } : { novo: true }) }, ...(r.extras || [])];
    if (await fs.gravarJuntos(escrita)) return r.resposta;
  }
  throw new ErroPedido('A mesa está sendo mexida por outra pessoa. Tente de novo.', 409);
}
// Mesa livre (sem apagar o documento): guarda só o número e quando liberou
const mesaLivre = (nn) => ({ numero: nn, status: 'livre', liberadaEmMs: Date.now() });

// Estoque: devolve (+) o que foi estornado
async function devolverItensEstoque(fs, lojaId, loja, itens) {
  const qtd = {};
  itens.forEach(i => { qtd[i.produtoId] = (qtd[i.produtoId] || 0) + (Number(i.quantidade) || 0); });
  const grade = (p) => {
    const d = {};
    itens.filter(i => i.produtoId === p.id).forEach(i => { const k = i.variacao || chaveGrade(p, i.selecoes); if (k) d[k] = (d[k] || 0) + (Number(i.quantidade) || 0); });
    return Object.keys(d).length ? d : null;
  };
  return mexerNoEstoque(fs, lojaId, loja, { calc: (p, atual) => (qtd[p.id] ? atual + qtd[p.id] : undefined), grade });
}

// 10% de uma parte da conta → quem recebe (regra do dono em ⚙ Salão e mesas):
// 'por_garcom' = cada garçom fica com o 10% do que lançou na mesa (proporcional ao valor);
// 'caixinha'   = vai tudo para a caixinha, dividida em partes iguais no dia do pagamento.
const idPessoa = (x) => String(x || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120);
function partesTaxa(m, salao, taxa) {
  if (!(taxa > 0)) return [];
  const caixinha = [{ id: 'caixinha', nome: 'Caixinha dos garçons', tipo: 'caixinha', centavos: taxa }];
  if (salao.divisaoTaxa === 'caixinha') return caixinha;
  const porPessoa = new Map();
  // Itens lançados no caixa ou que foram direto do QR (sem garçom) não contam: o 10% deles vai para quem atende a mesa
  (m.itens || []).filter(i => itemAtivo(i) && !i.semGarcom).forEach(i => {
    const id = i.garcomId ? `g_${idPessoa(i.garcomId)}` : idPessoa(i.porUid);
    if (!id) return;
    const x = porPessoa.get(id) || { id, nome: String(i.porNome || 'Equipe').slice(0, 40), v: 0 };
    x.v += (Number(i.unitarioCentavos) || 0) * (Number(i.quantidade) || 0);
    porPessoa.set(id, x);
  });
  const lista = [...porPessoa.values()].filter(x => x.v > 0);
  const soma = lista.reduce((a, x) => a + x.v, 0);
  if (!soma) return caixinha;
  let resto = taxa;
  const partes = lista.map(x => { const c = Math.floor(taxa * x.v / soma); resto -= c; return { id: x.id, nome: x.nome, tipo: 'garcom', centavos: c }; })
    .sort((a, b) => b.centavos - a.centavos);
  partes[0].centavos += resto;
  return partes.filter(x => x.centavos > 0);
}
// Escritas que guardam o valor na conta "A pagar" da pessoa (vão no mesmo envio da venda: tudo ou nada)
function escritasAPagar(base, partes, origem, chave, emMs) {
  return partes.flatMap(x => [
    { caminho: `${base}/equipeConta/${x.id}`, dados: { nome: x.nome, tipo: x.tipo, atualizadoEm: new Date(emMs) }, somas: { aPagarCentavos: x.centavos, lancamentos: 1 } },
    { caminho: `${base}/equipeLanc/${chave}_${x.id}`.slice(0, 1400), novo: true, dados: { pessoaId: x.id, nome: x.nome, tipo: x.tipo, valorCentavos: x.centavos, em: new Date(emMs), ...origem } }
  ]);
}

async function garconsDoSalao(fs, base) {
  const sec = await fs.ler(`${base}/segredos/garconsSalao`);
  return Array.isArray(sec && sec.lista) ? sec.lista : [];
}
// Garçom do tablet compartilhado (nome + PIN de 4 dígitos), conferido no servidor
async function conferirGarcom(fs, base, lojaId, uid, g) {
  if (!g || !g.id) return null;
  const chave = `garcom:${lojaId}:${uid}`;
  if (pinBloqueado(chave)) throw new ErroPedido('Muitas tentativas de PIN erradas. Aguarde 10 minutos.', 429);
  const lista = await garconsDoSalao(fs, base);
  const x = lista.find(p => p.id === String(g.id));
  const ok = x && /^\d{4}$/.test(String(g.pin || '')) && (await hashPin(x.sal, String(g.pin))) === x.hash;
  if (!ok) { anotarErroPin(chave); throw new ErroPedido('PIN do garçom errado.', 403); }
  return { id: x.id, nome: x.nome };
}

// ---------- Rodada da mesa (usada pelo garçom, pelo caixa e pelo QR Code do cliente) ----------
const limparSelMesa = (sel) => Object.fromEntries(Object.entries(sel && typeof sel === 'object' ? sel : {}).slice(0, 20).map(([k, v]) => [k, (Array.isArray(v) ? v : []).slice(0, 20).map(n => Math.round(Number(n))).filter(n => Number.isInteger(n) && n >= 0)]));
// Itens com o preço oficial do cardápio (nunca o preço que veio do aparelho)
// 🍳 Vai para a cozinha? O produto pode ter exceção (vaiParaKds true/false); sem exceção, segue a categoria
// (categoria com vaiParaKds:false = "não vai"). Sem nada marcado = vai (como era antes).
function vaiParaCozinha(prod, categorias) {
  if (!prod) return true;
  if (prod.vaiParaKds === false) return false;
  if (prod.vaiParaKds === true) return true;
  const cat = (Array.isArray(categorias) ? categorias : []).find(c => c && c.id === prod.categoriaId);
  return !(cat && cat.vaiParaKds === false);
}
async function montarItensMesa(fs, base, loja, brutos, autor, agora) {
  const cardapio = await fs.ler(`${base}/publico/cardapio_completo`);
  const produtos = (cardapio && cardapio.produtos) || [];
  const categorias = (cardapio && cardapio.categorias) || [];
  const novos = brutos.map(b => {
    const prod = produtos.find(p => p.id === String(b && b.produtoId || ''));
    if (!prod) throw new ErroPedido('Um item não está mais no cardápio. Atualize a tela.');
    if (prod.pausado) throw new ErroPedido(`"${prod.nome}" está pausado: a loja tirou este produto de venda.`, 409);
    const q = Number(b.quantidade);
    if (!Number.isInteger(q) || q < 1 || q > 99) throw new ErroPedido('Quantidade inválida.');
    const selecoes = limparSelMesa(resolverEscolhas(prod, b.selecoes, b.escolhas));
    const { unitarioCentavos, detalhes } = calcularItemOficial(prod, selecoes, loja);
    return { id: `i${idCurto()}`, produtoId: prod.id, nome: nomeNoPedido(prod).slice(0, 80), quantidade: q, unitarioCentavos, detalhes,
      obs: textoLimpo(b.obs, 120) || null, selecoes, cozinha: vaiParaCozinha(prod, categorias), em: agora, ...autor,
      ...(typeof b.variacao === 'string' && b.variacao ? { variacao: b.variacao.slice(0, 80) } : {}) };
  });
  conferirEstoqueMesa(produtos, novos, loja);
  await conferirReceitaMesa(fs, lojaIdDeBase(base), produtos, novos);
  return { novos, produtos };
}
// Estoque na mesa (garçom, caixa e QR): mesma conferência do pedido do site. Esgotado ou quantidade maior que a do estoque = recusa.
function conferirEstoqueMesa(produtos, novos, loja) {
  const hoje = diaDaLoja(loja);
  const porProduto = {}, porVariacao = {};
  for (const i of novos) {
    const prod = produtos.find(p => p.id === i.produtoId);
    if (!prod) continue;
    if (usaGrade(prod)) {
      const v = i.variacao || chaveGrade(prod, i.selecoes);
      if (!v) continue;
      const k = `${prod.id}#${v}`;
      porVariacao[k] = (porVariacao[k] || 0) + i.quantidade;
      const tem = Number(prod.estoqueGrade[v]) || 0;
      const nomeVar = v.split('|').filter(x => x !== '-').join(' / ');
      if (tem <= 0) throw new ErroPedido(`"${prod.nome}" (${nomeVar}) está esgotado.`, 409);
      if (porVariacao[k] > tem) throw new ErroPedido(`Só temos ${tem} unidade(s) de "${prod.nome}" (${nomeVar}).`, 409);
    } else if (prod.controlarEstoque) {
      porProduto[prod.id] = (porProduto[prod.id] || 0) + i.quantidade;
      const tem = estoqueAtual(prod, hoje);
      if (tem <= 0) throw new ErroPedido(`"${prod.nome}" está esgotado.`, 409);
      if (porProduto[prod.id] > tem) throw new ErroPedido(`Só temos ${tem} unidade(s) de "${prod.nome}".`, 409);
    }
  }
}
const lojaIdDeBase = (base) => String(base || '').split('/')[1] || '';
async function conferirReceitaMesa(fs, lojaId, produtos, novos) {
  if (!novos.some(i => temReceitaSrv(produtos.find(p => p.id === i.produtoId)))) return;
  const insumos = await lerInsumos(fs, lojaId);
  const porProduto = {};
  novos.forEach(i => { porProduto[i.produtoId] = (porProduto[i.produtoId] || 0) + i.quantidade; });
  for (const i of novos) {
    const prod = produtos.find(p => p.id === i.produtoId);
    if (!temReceitaSrv(prod)) continue;
    const disp = disponivelReceitaSrv(prod, insumos);
    if (disp <= 0) throw new ErroPedido(`"${prod.nome}" está esgotado.`, 409);
    if (porProduto[prod.id] > disp) throw new ErroPedido(`Só temos ${disp} unidade(s) de "${prod.nome}".`, 409);
  }
}
// Pedidos do QR e chamados que ficam guardados até 3 horas (depois somem sozinhos)
const qrRecentes = (lista, agora) => (Array.isArray(lista) ? lista : []).filter(p => p && agora - (Number(p.em) || 0) < 3 * 3600000).slice(-15);
// Põe a rodada na mesa (abre a conta se estava livre) e monta o ticket da cozinha
function aplicarRodada(m, raw, nn, novos, chave, autor, salao, agora) {
  const mesa = m ? { ...m } : { numero: nn, status: 'aberta', abertaEmMs: agora, abertaPorNome: autor.porNome, itens: [], pagamentos: [], rodadas: 0, chaves: [],
    ...(raw && qrRecentes(raw.qrPedidos, agora).length ? { qrPedidos: qrRecentes(raw.qrPedidos, agora) } : {}),
    ...(raw && raw.chamado ? { chamado: raw.chamado } : {}) };
  if ((mesa.itens || []).length + novos.length > 300) throw new ErroPedido('Esta mesa já tem itens demais. Feche a conta e abra de novo.');
  const rodada = (Number(mesa.rodadas) || 0) + 1;
  const paraCozinha = novos.filter(i => i.cozinha);
  const ticketId = paraCozinha.length ? `${nn}_${agora}_${idCurto().slice(0, 4)}` : null;
  mesa.itens = [...(mesa.itens || []), ...novos.map(i => ({ ...i, rodada, ...(i.cozinha && ticketId ? { ticket: ticketId } : {}) }))];
  mesa.rodadas = rodada;
  mesa.status = 'aberta'; // lançou de novo: deixa de estar "fechando"
  mesa.chaves = [...(mesa.chaves || []), chave].slice(-40);
  mesa.subtotalCentavos = subtotalMesa(mesa);
  mesa.ultimoLancamentoMs = agora;
  mesa.atualizadoEmMs = agora;
  delete mesa.solicitadoPorNome; delete mesa.solicitadoEmMs;
  const extras = ticketId ? [{ caminho: `lojas/${autor.lojaId}/cozinha/${ticketId}`, novo: true, dados: {
    tipo: 'mesa', mesa: nn, rodada, garcomNome: autor.porNome, status: 'novo', pronto: false,
    ...(autor.origem ? { origem: autor.origem } : {}), ...(autor.clienteNome ? { clienteNome: autor.clienteNome } : {}),
    itens: paraCozinha.map(i => ({ id: i.id, nome: i.nome, quantidade: i.quantidade, detalhes: i.detalhes, obs: i.obs })),
    criadoEm: new Date(agora), criadoEmMs: agora, prioridadeMin: salao.prioridadeMin } }] : [];
  return { mesa, extras, rodada, ticketId };
}
// Estoque: baixa uma vez por lançamento (marcador com a chave)
async function baixarEstoqueRodada(fs, base, lojaId, loja, nn, chave, uid, novos, produtos) {
  try {
    const comEstoque = novos.filter(i => { const p = produtos.find(x => x.id === i.produtoId); return p && (p.controlarEstoque || usaGrade(p) || temReceitaSrv(p)); });
    if (comEstoque.length && await fs.criarSeNaoExiste(`${base}/estoqueAjustes/mesa_${nn}_${chave}`, { acao: 'mesa', mesa: nn, por: uid, em: new Date(), itens: comEstoque.map(i => ({ produtoId: i.produtoId, quantidade: i.quantidade, selecoes: i.selecoes })) })) {
      await baixarEstoque(fs, lojaId, loja, comEstoque);
    }
  } catch (err) { console.error('estoque mesa', err && err.message); }
}
// Código secreto de cada mesa (vai no QR Code). Fica só no servidor.
const codigoQr = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('');
async function codigosDasMesas(fs, base, salao, trocar) {
  const caminho = `${base}/segredos/mesasQr`;
  const atual = (await fs.ler(caminho)) || {};
  const chaves = trocar ? {} : { ...(atual.chaves || {}) };
  let mudou = Boolean(trocar);
  for (let i = 1; i <= salao.mesas; i++) {
    const n = String(i).padStart(2, '0');
    if (!chaves[n]) { chaves[n] = codigoQr(); mudou = true; }
  }
  if (mudou) await fs.gravarJuntos([{ caminho, dados: { chaves, atualizadoEm: new Date(), ...(trocar ? { trocadoEm: new Date() } : {}) } }]);
  cacheQrMesa.delete(base);
  return chaves;
}

async function mesaApi(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const { fs, uid, papel, nome } = await usuarioDaEquipe(request, env, lojaId, ['dono', 'balcao', 'garcom']);
    const base = `lojas/${lojaId}`;
    const loja = await fs.ler(base);
    if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
    if (!recursoLiberado(loja, 'mesas')) throw new ErroPedido(msgRecurso(loja, 'mesas'), 403);
    const salao = salaoDaLoja(loja);
    const acao = String(corpo.acao || '');
    const caixa = papel === 'dono' || papel === 'balcao';

    // ---------- Garçons do tablet (nome + PIN) ----------
    if (acao === 'garcons') {
      const lista = await garconsDoSalao(fs, base);
      return jsonResponse({ garcons: lista.map(g => ({ id: g.id, nome: g.nome })) });
    }
    if (acao === 'garconSalvar' || acao === 'garconRemover') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono cadastra os garçons.', 403);
      const lista = await garconsDoSalao(fs, base);
      if (acao === 'garconRemover') {
        const nova = lista.filter(g => g.id !== String(corpo.id || ''));
        await fs.gravarJuntos([{ caminho: `${base}/segredos/garconsSalao`, dados: { lista: nova, atualizadoEm: new Date() } }]);
        return jsonResponse({ ok: true });
      }
      const nomeG = textoLimpo(corpo.nome, 40);
      if (!nomeG || nomeG.length < 2) throw new ErroPedido('Escreva o nome do garçom.');
      const pin = String(corpo.pin || '');
      const id = String(corpo.id || '') || `g${idCurto()}`;
      const atual = lista.find(g => g.id === id);
      if (!atual && !/^\d{4}$/.test(pin)) throw new ErroPedido('O PIN precisa ter 4 números.');
      if (pin && !/^\d{4}$/.test(pin)) throw new ErroPedido('O PIN precisa ter 4 números.');
      if (!atual && lista.length >= 30) throw new ErroPedido('Limite de 30 garçons.');
      const sal = pin ? idCurto() : atual.sal;
      const novo = { id, nome: nomeG, sal, hash: pin ? await hashPin(sal, pin) : atual.hash };
      const nova = atual ? lista.map(g => (g.id === id ? novo : g)) : [...lista, novo];
      await fs.gravarJuntos([{ caminho: `${base}/segredos/garconsSalao`, dados: { lista: nova, atualizadoEm: new Date() } }]);
      return jsonResponse({ ok: true, id });
    }
    if (acao === 'garconEntrar') {
      const g = await conferirGarcom(fs, base, lojaId, uid, { id: corpo.id, pin: corpo.pin });
      return jsonResponse({ ok: true, garcom: g });
    }

    if (!salao.ativo) throw new ErroPedido('O salão (mesas) está desligado. O dono liga em ⚙ Configurações → 🍽 Salão e mesas.', 409);
    // ---------- 📲 Códigos dos QR das mesas (só o dono): ver/criar ou trocar todos ----------
    if (acao === 'qrCodigos' || acao === 'qrTrocar') {
      if (papel !== 'dono') throw new ErroPedido('Só o dono imprime ou troca os QR das mesas.', 403);
      const chaves = await codigosDasMesas(fs, base, salao, acao === 'qrTrocar');
      if (acao === 'qrTrocar') { try { await gravarLogPdv(fs, lojaId, { operadorId: uid, operadorNome: nome || 'Dono', papel, acao: 'QR_MESAS_TROCADOS', detalhes: { mesas: salao.mesas } }); } catch (_) {} }
      return jsonResponse({ ok: true, chaves, slug: loja.slug || null });
    }
    const nn = String(corpo.mesa || '').padStart(2, '0');
    if (!MESA_OK.test(nn) || Number(nn) < 1 || Number(nn) > salao.mesas) throw new ErroPedido('Mesa inválida.');
    // Quem lançou: o garçom escolhido no tablet (com PIN) ou a própria conta
    const garcom = corpo.garcom ? await conferirGarcom(fs, base, lojaId, uid, corpo.garcom) : null;
    const autor = { porUid: uid, porNome: (garcom ? garcom.nome : nome) || 'Equipe', ...(garcom ? { garcomId: garcom.id } : {}) };
    const agora = Date.now();

    // ---------- Lançar uma rodada (garçom; ou o caixa: "pôr na conta da mesa") ----------
    if (acao === 'lancar') {
      const chave = String(corpo.chave || '');
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(chave)) throw new ErroPedido('Envio inválido. Tente de novo.');
      const brutos = Array.isArray(corpo.itens) ? corpo.itens.slice(0, 60) : [];
      if (!brutos.length) throw new ErroPedido('Escolha pelo menos um item.');
      const peloCaixa = corpo.origem === 'caixa';
      if (peloCaixa && !caixa) throw new ErroPedido('Só o caixa lança pelo caixa.', 403);
      // Lançado no caixa: o 10% desses itens vai para o garçom que atende a mesa (regra do salão)
      const autorRodada = { ...autor, lojaId, ...(peloCaixa ? { origem: 'caixa', semGarcom: true } : {}) };
      const { novos, produtos } = await montarItensMesa(fs, base, loja, brutos, autorRodada, agora);
      novos.forEach(i => { delete i.lojaId; });
      const resp = await mexerNaMesa(fs, base, nn, (m, raw) => {
        if (m && (m.chaves || []).includes(chave)) return { resposta: { ok: true, repetido: true } };
        const r = aplicarRodada(m, raw, nn, novos, chave, autorRodada, salao, agora);
        return { mesa: r.mesa, extras: r.extras, resposta: { ok: true, rodada: r.rodada, ticketId: r.ticketId, conta: contaMesa(r.mesa, salao) } };
      });
      if (!resp.repetido) await baixarEstoqueRodada(fs, base, lojaId, loja, nn, chave, uid, novos, produtos);
      return jsonResponse(resp);
    }

    // ---------- 📲 Pedido que o cliente mandou pelo QR Code: confirmar (vai para a cozinha) ou recusar ----------
    if (acao === 'qrConfirmar' || acao === 'qrRecusar') {
      const qrId = String(corpo.qrId || '');
      const lido = await fs.ler(`${base}/mesas/${nn}`);
      const pq = lido && (lido.qrPedidos || []).find(p => p.id === qrId);
      if (!pq) throw new ErroPedido('Este pedido não está mais na mesa. Atualize a tela.', 404);
      if (acao === 'qrRecusar') {
        const motivo = textoLimpo(corpo.motivo, 80) || null;
        const resp = await mexerNaMesa(fs, base, nn, (m, raw) => {
          const fonte = m || raw;
          const atual = fonte && (fonte.qrPedidos || []).find(p => p.id === qrId);
          if (!atual) throw new ErroPedido('Este pedido não está mais na mesa.', 404);
          if (atual.status === 'recusado') return { resposta: { ok: true, repetido: true } };
          if (atual.status !== 'pendente') throw new ErroPedido('Este pedido já foi para a cozinha. Para tirar, use Estornar.', 409);
          const mesa = { ...fonte, qrPedidos: fonte.qrPedidos.map(p => (p.id === qrId ? { ...p, status: 'recusado', porNome: autor.porNome, motivo, respondidoEm: agora } : p)), atualizadoEmMs: agora };
          return { mesa, resposta: { ok: true } };
        });
        return jsonResponse(resp);
      }
      // Confirmar: o garçom pode ter mudado os itens antes (✏️ Mudar antes)
      const brutos = Array.isArray(corpo.itens) ? corpo.itens.slice(0, 60) : (pq.itens || []);
      if (!brutos.length) throw new ErroPedido('O pedido ficou sem itens. Use Recusar.');
      const chave = `qr_${qrId}`.slice(0, 64);
      const autorRodada = { ...autor, lojaId, origem: 'qr', clienteNome: pq.nome || null };
      const { novos, produtos } = await montarItensMesa(fs, base, loja, brutos, autorRodada, agora);
      novos.forEach(i => { delete i.lojaId; });
      const resp = await mexerNaMesa(fs, base, nn, (m, raw) => {
        const fonte = m || raw;
        const atual = fonte && (fonte.qrPedidos || []).find(p => p.id === qrId);
        if (!atual) throw new ErroPedido('Este pedido não está mais na mesa.', 404);
        if (atual.status === 'confirmado') return { resposta: { ok: true, repetido: true } };
        if (atual.status !== 'pendente') throw new ErroPedido('Este pedido foi recusado.', 409);
        const r = aplicarRodada(m, raw, nn, novos, chave, autorRodada, salao, agora);
        r.mesa.qrPedidos = (r.mesa.qrPedidos || fonte.qrPedidos).map(p => (p.id === qrId ? { ...p, status: 'confirmado', porNome: autor.porNome, rodada: r.rodada, ticket: r.ticketId, mudado: Array.isArray(corpo.itens), respondidoEm: agora } : p));
        return { mesa: r.mesa, extras: r.extras, resposta: { ok: true, rodada: r.rodada, ticketId: r.ticketId, conta: contaMesa(r.mesa, salao) } };
      });
      if (!resp.repetido) await baixarEstoqueRodada(fs, base, lojaId, loja, nn, chave, uid, novos, produtos);
      return jsonResponse(resp);
    }

    // ---------- 🙋 Chamado do cliente (garçom / conta) atendido ----------
    if (acao === 'atender') {
      const resp = await mexerNaMesa(fs, base, nn, (m, raw) => {
        const fonte = m || raw;
        if (!fonte || !fonte.chamado) return { resposta: { ok: true, repetido: true } };
        const mesa = { ...fonte, atualizadoEmMs: agora };
        delete mesa.chamado;
        return { mesa, resposta: { ok: true } };
      });
      return jsonResponse(resp);
    }

    // ---------- 💵 Caixa: "cobrar agora e levar na mesa" (já pago; não entra na conta da mesa) ----------
    if (acao === 'levarMesa') {
      if (!caixa) throw new ErroPedido('Só o caixa manda pedido pago para a mesa.', 403);
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9]{6,64}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
      const brutos = Array.isArray(corpo.itens) ? corpo.itens.slice(0, 60) : [];
      const { novos } = await montarItensMesa(fs, base, loja, brutos, {}, agora);
      const paraCozinha = novos.filter(i => i.cozinha);
      const ticketId = `${nn}_pdv_${pedidoId}`;
      if (paraCozinha.length) {
        await fs.criarSeNaoExiste(`${base}/cozinha/${ticketId}`, {
          tipo: 'mesa', mesa: nn, levar: true, pago: true, pedidoId, numeroPedido: Number(corpo.numeroPedido) || null, garcomNome: `Caixa · ${autor.porNome}`.slice(0, 60), origem: 'caixa',
          status: 'novo', pronto: false, itens: paraCozinha.map(i => ({ id: i.id, nome: i.nome, quantidade: i.quantidade, detalhes: i.detalhes, obs: i.obs })),
          criadoEm: new Date(agora), criadoEmMs: agora, prioridadeMin: salao.prioridadeMin });
      }
      return jsonResponse({ ok: true, ticketId: paraCozinha.length ? ticketId : null });
    }

    // ---------- Pedir / desfazer o fechamento ----------
    if (acao === 'pedirFechamento' || acao === 'reabrir') {
      const resp = await mexerNaMesa(fs, base, nn, (m) => {
        if (!m) throw new ErroPedido('Esta mesa está livre.', 409);
        const mesa = { ...m, atualizadoEmMs: agora };
        if (acao === 'pedirFechamento') { mesa.status = 'fechando'; mesa.solicitadoPorNome = autor.porNome; mesa.solicitadoEmMs = agora; }
        else { mesa.status = 'aberta'; delete mesa.solicitadoPorNome; delete mesa.solicitadoEmMs; }
        return { mesa, resposta: { ok: true, status: mesa.status } };
      });
      return jsonResponse(resp);
    }

    // ---------- Estornar item (precisa do PIN do supervisor) ----------
    if (acao === 'estornar') {
      const itemId = String(corpo.itemId || '');
      const motivo = textoLimpo(corpo.motivo, 80);
      if (!motivo || motivo.length < 3) throw new ErroPedido('Escreva o motivo do estorno.');
      const quem = { operadorId: uid, operadorNome: autor.porNome, papel, terminalId: corpo.terminalId, turnoId: corpo.turnoId };
      const autorizado = await exigirSupervisor(fs, lojaId, uid, papel, corpo.pin, 'estornar item da mesa', quem);
      let item = null;
      const resp = await mexerNaMesa(fs, base, nn, (m) => {
        if (!m) throw new ErroPedido('Esta mesa está livre.', 409);
        const alvo = (m.itens || []).find(i => i.id === itemId);
        if (!alvo) throw new ErroPedido('Item não encontrado.', 404);
        if (alvo.cancelado) return { resposta: { ok: true, repetido: true } };
        const mesa = { ...m, atualizadoEmMs: agora };
        mesa.itens = m.itens.map(i => (i.id === itemId ? { ...i, cancelado: { porNome: autor.porNome, motivo, em: agora, autorizado } } : i));
        mesa.subtotalCentavos = subtotalMesa(mesa);
        const conta = contaMesa(mesa, salao);
        if (conta.pago > conta.total) throw new ErroPedido('Esta mesa já pagou mais do que ficaria a conta. Estorne o pagamento no caixa antes.', 409);
        item = alvo;
        return { mesa, resposta: { ok: true, conta } };
      });
      if (item && !resp.repetido) {
        try { await gravarLogPdv(fs, lojaId, { ...quem, acao: 'ESTORNO_MESA', autorizadoPor: autorizado, detalhes: { mesa: nn, item: `${item.quantidade}x ${item.nome}`, valorCentavos: item.unitarioCentavos * item.quantidade, motivo } }); } catch (_) {}
        try { await devolverItensEstoque(fs, lojaId, loja, [item]); } catch (err) { console.error('estoque estorno mesa', err && err.message); }
        // Avisa a cozinha (se a rodada ainda está lá): o item aparece riscado
        if (item.ticket) {
          try {
            const t = await fs.lerComVersao(`${base}/cozinha/${item.ticket}`);
            if (t && t.dados.status !== 'servido') await fs.atualizarSeVersao(`${base}/cozinha/${item.ticket}`, { itens: (t.dados.itens || []).map(i => (i.id === item.id ? { ...i, cancelado: true } : i)) }, t.versao);
          } catch (err) { console.error('cozinha estorno', err && err.message); }
        }
      }
      return jsonResponse(resp);
    }

    // ---------- Transferir (mesa livre) ou juntar (mesa ocupada) ----------
    if (acao === 'transferir') {
      const para = String(corpo.para || '').padStart(2, '0');
      if (!MESA_OK.test(para) || Number(para) < 1 || Number(para) > salao.mesas || para === nn) throw new ErroPedido('Escolha outra mesa.');
      for (let tentativa = 0; tentativa < 5; tentativa++) {
        const [a, b] = await Promise.all([fs.lerComVersao(`${base}/mesas/${nn}`), fs.lerComVersao(`${base}/mesas/${para}`)]);
        const de = a && a.dados.status && a.dados.status !== 'livre' ? a.dados : null;
        if (!de) throw new ErroPedido('Esta mesa está livre.', 409);
        const destino = b && b.dados.status && b.dados.status !== 'livre' ? b.dados : null;
        const juntou = destino ? {
          ...destino, status: 'aberta', atualizadoEmMs: agora,
          itens: [...(destino.itens || []), ...(de.itens || [])].slice(0, 300),
          pagamentos: [...(destino.pagamentos || []), ...(de.pagamentos || [])],
          rodadas: Math.max(Number(destino.rodadas) || 0, Number(de.rodadas) || 0),
          chaves: [...(destino.chaves || []), ...(de.chaves || [])].slice(-40),
          juntadaCom: [...(destino.juntadaCom || []), nn],
          // Se uma das duas estava sem os 10%, a mesa juntada fica sem (o caixa pode pôr de volta)
          semTaxa: Boolean(destino.semTaxa || de.semTaxa),
          qrPedidos: [...qrRecentes(destino.qrPedidos, agora), ...qrRecentes(de.qrPedidos, agora)].slice(-15)
        } : { ...de, numero: para, atualizadoEmMs: agora, transferidaDe: nn };
        juntou.subtotalCentavos = subtotalMesa(juntou);
        const ok = await fs.gravarJuntos([
          { caminho: `${base}/mesas/${para}`, dados: juntou, ...(b ? { versao: b.versao } : { novo: true }) },
          { caminho: `${base}/mesas/${nn}`, dados: mesaLivre(nn), versao: a.versao }
        ]);
        if (ok) {
          try { await gravarLogPdv(fs, lojaId, { operadorId: uid, operadorNome: autor.porNome, papel, acao: 'TRANSFERIR_MESA', detalhes: { de: nn, para, juntou: Boolean(destino) } }); } catch (_) {}
          // A comida que ainda não foi servida passa a mostrar a mesa nova na cozinha (e o aviso "pronta" sai para ela)
          const tickets = [...new Set((de.itens || []).map(i => i.ticket).filter(Boolean))];
          await Promise.all(tickets.map(async (id) => {
            for (let t2 = 0; t2 < 3; t2++) {
              try {
                const t = await fs.lerComVersao(`${base}/cozinha/${id}`);
                if (!t || t.dados.status === 'servido' || t.dados.mesa === para) return;
                if (await fs.atualizarSeVersao(`${base}/cozinha/${id}`, { mesa: para, mesaAntes: nn }, t.versao)) return;
              } catch (err) { console.error('cozinha transferir', err && err.message); return; }
            }
          }));
          return jsonResponse({ ok: true, juntou: Boolean(destino) });
        }
      }
      throw new ErroPedido('As mesas estão sendo mexidas por outra pessoa. Tente de novo.', 409);
    }

    // ---------- Caixa: tirar/pôr os 10% ----------
    if (acao === 'taxa') {
      if (!caixa) throw new ErroPedido('Só o caixa mexe nos 10%.', 403);
      const resp = await mexerNaMesa(fs, base, nn, (m) => {
        if (!m) throw new ErroPedido('Esta mesa está livre.', 409);
        const mesa = { ...m, semTaxa: corpo.ativo === false, atualizadoEmMs: agora };
        const conta = contaMesa(mesa, salao);
        if (conta.pago > conta.total) throw new ErroPedido('Já foi pago mais do que a conta sem os 10%.', 409);
        return { mesa, resposta: { ok: true, conta } };
      });
      return jsonResponse(resp);
    }

    // ---------- Caixa: receber (total ou parte). Cada pagamento vira uma venda do turno (gravada pelo caixa com o mesmo ID). ----------
    if (acao === 'pagar') {
      if (!caixa) throw new ErroPedido('Só o caixa recebe a conta.', 403);
      const pedidoId = String(corpo.pedidoId || '');
      if (!/^[A-Za-z0-9]{6,64}$/.test(pedidoId)) throw new ErroPedido('Pagamento inválido.');
      const valor = Math.round(Number(corpo.valorCentavos));
      if (!Number.isInteger(valor) || valor < 1) throw new ErroPedido('Valor inválido.');
      const caminhoMesa = `${base}/mesas/${nn}`;
      for (let tentativa = 0; tentativa < 5; tentativa++) {
        const lido = await fs.lerComVersao(caminhoMesa);
        const m = lido && lido.dados.status && lido.dados.status !== 'livre' ? lido.dados : null;
        // Já recebido (repetiu o envio): devolve o mesmo resultado
        const antigo = (m && (m.pagamentos || []).find(p => p.pedidoId === pedidoId)) || null;
        if (antigo) return jsonResponse({ ok: true, repetido: true, pagamento: antigo, conta: contaMesa(m, salao) });
        if (!m) {
          const marca = await fs.ler(`${base}/mesasPagamentos/${pedidoId}`);
          if (marca) return jsonResponse({ ok: true, repetido: true, fechou: Boolean(marca.fechou), pagamento: marca.pagamento || null });
          throw new ErroPedido('Esta mesa está livre.', 409);
        }
        const conta = contaMesa(m, salao);
        if (valor > conta.falta) throw new ErroPedido(`Falta só ${reais(conta.falta)} nesta mesa.`, 409);
        const fecha = valor === conta.falta;
        const taxaAntes = (m.pagamentos || []).reduce((a, p) => a + (Number(p.taxaCentavos) || 0), 0);
        const taxaParte = !conta.comTaxa ? 0 : fecha ? Math.max(0, conta.taxa - taxaAntes) : Math.min(Math.max(0, conta.taxa - taxaAntes), Math.round(valor * salao.taxaPct / (100 + salao.taxaPct)));
        const pagamento = { pedidoId, valorCentavos: valor, taxaCentavos: taxaParte, em: agora, porNome: nome || 'Caixa', terminalId: String(corpo.terminalId || '').slice(0, 10) || null, turnoId: String(corpo.turnoId || '').slice(0, 60) || null };
        const mesa = { ...m, pagamentos: [...(m.pagamentos || []), pagamento], atualizadoEmMs: agora };
        const contaDepois = contaMesa(mesa, salao);
        // Itens juntos (para o recibo final): mesmo produto, preço e detalhes viram uma linha
        const consolidados = [];
        (m.itens || []).filter(itemAtivo).forEach(i => {
          const k = `${i.produtoId}|${i.unitarioCentavos}|${(i.detalhes || []).join(';')}`;
          const x = consolidados.find(c => c.k === k);
          if (x) x.quantidade += i.quantidade; else consolidados.push({ k, produtoId: i.produtoId, nome: i.nome, quantidade: i.quantidade, unitarioCentavos: i.unitarioCentavos, detalhes: i.detalhes || [] });
        });
        const itens = consolidados.map(({ k, ...i }) => i);
        const marca = { caminho: `${base}/mesasPagamentos/${pedidoId}`, novo: true, dados: { mesa: nn, fechou: fecha, pagamento, em: new Date(agora) } };
        // 10% desta parte: vai para o "A pagar" dos garçons (sai da gaveta só quando o gerente pagar)
        const partes = partesTaxa(m, salao, taxaParte);
        if (partes.length) pagamento.garcons = partes.map(x => ({ id: x.id, nome: x.nome, centavos: x.centavos }));
        const aPagar = escritasAPagar(base, partes, { origem: 'mesa', mesa: nn, pedidoId }, `t_${pedidoId}`, agora);
        const escrita = fecha
          ? [{ caminho: caminhoMesa, dados: mesaLivre(nn), versao: lido.versao },
             { caminho: `${base}/mesasFechadas/${nn}_${agora}`, novo: true, dados: { ...mesa, status: 'fechada', fechadaEmMs: agora, fechadaEm: new Date(agora), subtotalCentavos: conta.subtotal, taxaCentavos: conta.taxa } }, marca, ...aPagar]
          : [{ caminho: caminhoMesa, dados: mesa, versao: lido.versao }, marca, ...aPagar];
        if (await fs.gravarJuntos(escrita)) {
          return jsonResponse({ ok: true, fechou: fecha, pagamento, conta: contaDepois, ...(fecha ? { itens, subtotalCentavos: conta.subtotal, taxaTotalCentavos: conta.taxa, abertaEmMs: m.abertaEmMs || null } : {}) });
        }
      }
      throw new ErroPedido('A mesa está sendo mexida por outra pessoa. Tente de novo.', 409);
    }

    throw new ErroPedido('Ação inválida.');
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('mesaApi', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível concluir. Tente de novo.' }, 500);
  }
}

// =====================================================================
// 📲 PEDIDO PELO QR CODE DA MESA (público, sem login)
// - O QR de cada mesa tem um código secreto (segredos/mesasQr). Sem o código certo, nada é feito.
// - 'confirmar': o pedido fica esperando o garçom (qrPedidos na mesa). 'direto': vira rodada na hora.
// - O cliente vê só a conta da própria mesa (itens e valores; nunca dados de outras mesas).
// =====================================================================
const cacheQrMesa = new Map();
async function lojaEQrDaMesa(fs, base) {
  const agora = Date.now();
  const c = cacheQrMesa.get(base);
  if (c && c.expira > agora) return c;
  const [loja, seg] = await Promise.all([fs.ler(base), fs.ler(`${base}/segredos/mesasQr`)]);
  const x = { loja, chaves: (seg && seg.chaves) || {}, expira: agora + 60000 };
  cacheQrMesa.set(base, x);
  if (cacheQrMesa.size > 300) cacheQrMesa.clear();
  return x;
}
function mesmoTexto(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const ESTADO_TICKET = { novo: 'fila', preparo: 'preparo', servido: 'servido' };
function mesaParaCliente(m, salao, cid, tickets) {
  const conta = m ? contaMesa(m, salao) : { subtotal: 0, taxa: 0, comTaxa: false, total: 0, pago: 0, falta: 0 };
  const itens = m ? (m.itens || []).filter(itemAtivo).map(i => ({ nome: i.nome, quantidade: i.quantidade, valorCentavos: i.unitarioCentavos * i.quantidade, detalhes: (i.detalhes || []).slice(0, 6), rodada: i.rodada })) : [];
  const meus = (m ? m.qrPedidos : null) || [];
  return {
    aberta: Boolean(m), status: m ? m.status : 'livre', itens, conta: { ...conta, pct: salao.taxaPct },
    chamado: m && m.chamado ? { tipo: m.chamado.tipo, em: m.chamado.em } : null,
    pedidos: meus.filter(p => cid && p.cid === cid).slice(-5).map(p => {
      const t = p.ticket ? tickets[p.ticket] : null;
      const cozinha = p.status !== 'confirmado' ? null : !p.ticket ? 'sem_cozinha' : t === undefined ? null : !t ? 'servido' : t.pronto ? 'pronto' : (ESTADO_TICKET[t.status] || 'fila');
      return { id: p.id, status: p.status, cozinha, em: p.em, totalCentavos: p.totalCentavos, porNome: p.status === 'pendente' ? null : p.porNome || null, motivo: p.motivo || null,
        itens: (p.itens || []).map(i => ({ nome: i.nome, quantidade: i.quantidade })) };
    })
  };
}

async function mesaQrApi(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`mqr:${ip}`, 150)) throw new ErroPedido('Muitos toques seguidos. Espere um pouquinho.', 429);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
    const nn = String(corpo.mesa || '').padStart(2, '0');
    const k = String(corpo.k || '');
    if (!MESA_OK.test(nn) || !/^[A-Za-z0-9]{8,40}$/.test(k)) throw new ErroPedido('Este QR Code não é válido. Peça ajuda ao garçom.', 403);
    const fs = await firestore(env);
    const base = `lojas/${lojaId}`;
    const { loja, chaves } = await lojaEQrDaMesa(fs, base);
    if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
    const salao = salaoDaLoja(loja);
    if (!recursoLiberado(loja, 'mesas') || !salao.ativo || Number(nn) > salao.mesas || !mesmoTexto(chaves[nn], k)) {
      throw new ErroPedido('Este QR Code está desatualizado. Peça ajuda ao garçom.', 403);
    }
    const acao = String(corpo.acao || 'status');
    const cid = /^[A-Za-z0-9]{8,40}$/.test(String(corpo.cid || '')) ? String(corpo.cid) : '';
    const agora = Date.now();
    const modo = salao.qrModo;
    const ler = async () => {
      const lido = await fs.ler(`${base}/mesas/${nn}`);
      const m = lido && lido.status && lido.status !== 'livre' ? lido : null;
      // Estado na cozinha dos pedidos deste cliente (até 3 rodadas)
      const tickets = {};
      const ids = ((lido && lido.qrPedidos) || []).filter(p => cid && p.cid === cid && p.ticket).slice(-3).map(p => p.ticket);
      await Promise.all(ids.map(async id => { tickets[id] = await fs.ler(`${base}/cozinha/${id}`).catch(() => undefined); }));
      // Livre mas com pedido esperando o garçom: mostra os pedidos do cliente mesmo assim
      const vis = m || (lido && (lido.qrPedidos || []).length ? { ...lido, itens: [], pagamentos: [] } : null);
      const r = mesaParaCliente(vis, salao, cid, tickets);
      if (!m) { r.aberta = false; r.status = 'livre'; }
      return r;
    };
    const basico = { ok: true, mesa: nn, modo, loja: String(loja.nome || '').slice(0, 60), taxaPct: salao.taxaServico ? salao.taxaPct : 0 };

    if (acao === 'status' || acao === 'entrar') {
      if (modo === 'desligado') return jsonResponse(basico);
      return jsonResponse({ ...basico, ...(await ler()) });
    }
    if (modo === 'desligado') throw new ErroPedido('Nesta loja, os pedidos da mesa são feitos com o garçom.', 409);

    // ---------- Mandar um pedido para a mesa ----------
    if (acao === 'pedir') {
      if (!cid) throw new ErroPedido('Atualize a página e tente de novo.');
      const chave = String(corpo.chave || '');
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(chave)) throw new ErroPedido('Envio inválido. Tente de novo.');
      if (!dentroDoLimite(`mqrp:${lojaId}:${nn}`, 12)) throw new ErroPedido('Muitos pedidos seguidos nesta mesa. Chame o garçom.', 429);
      const brutos = Array.isArray(corpo.itens) ? corpo.itens.slice(0, 30) : [];
      if (!brutos.length) throw new ErroPedido('Escolha pelo menos um item.');
      const nomeCliente = textoLimpo(corpo.nome, 30) || null;
      const direto = modo === 'direto';
      const autor = direto ? { lojaId, porUid: 'qr', porNome: `📲 ${nomeCliente || 'Cliente'}`, origem: 'qr', semGarcom: true, ...(nomeCliente ? { clienteNome: nomeCliente } : {}) } : {};
      const { novos, produtos } = await montarItensMesa(fs, base, loja, brutos, autor, agora);
      novos.forEach(i => { delete i.lojaId; });
      if (novos.reduce((a, i) => a + i.quantidade, 0) > 40) throw new ErroPedido('Pedido grande demais pelo celular. Chame o garçom.');
      const qrId = `q${idCurto()}`;
      const resumo = { id: qrId, chave, cid, nome: nomeCliente, em: agora, totalCentavos: novos.reduce((a, i) => a + i.unitarioCentavos * i.quantidade, 0),
        itens: novos.map(i => ({ produtoId: i.produtoId, nome: i.nome, quantidade: i.quantidade, unitarioCentavos: i.unitarioCentavos, detalhes: i.detalhes, obs: i.obs, selecoes: i.selecoes, ...(i.variacao ? { variacao: i.variacao } : {}) })) };
      const resp = await mexerNaMesa(fs, base, nn, (m, raw) => {
        const fonte = m || raw;
        const lista = qrRecentes(fonte && fonte.qrPedidos, agora);
        const repetido = lista.find(p => p.chave === chave);
        if (repetido) return { resposta: { ok: true, repetido: true, id: repetido.id } };
        if (lista.filter(p => p.status === 'pendente').length >= 4) throw new ErroPedido('Já tem pedidos desta mesa esperando o garçom. Aguarde a confirmação.', 409);
        if (direto) {
          const r = aplicarRodada(m, raw, nn, novos, `qr_${qrId}`, autor, salao, agora);
          r.mesa.qrPedidos = [...qrRecentes(r.mesa.qrPedidos, agora).filter(p => p.id !== qrId), { ...resumo, status: 'confirmado', porNome: 'automático', rodada: r.rodada, ticket: r.ticketId, respondidoEm: agora }].slice(-15);
          r.mesa.alertaQrMs = agora;
          return { mesa: r.mesa, extras: r.extras, resposta: { ok: true, id: qrId, direto: true } };
        }
        const mesa = { ...(fonte || { numero: nn, status: 'livre' }), qrPedidos: [...lista, { ...resumo, status: 'pendente' }].slice(-15), alertaQrMs: agora, atualizadoEmMs: agora };
        return { mesa, resposta: { ok: true, id: qrId, direto: false } };
      });
      if (direto && !resp.repetido) await baixarEstoqueRodada(fs, base, lojaId, loja, nn, `qr_${qrId}`, 'qr', novos, produtos);
      return jsonResponse({ ...basico, ...resp, ...(await ler()) });
    }

    // ---------- 🙋 Chamar o garçom / 💳 Pedir a conta ----------
    if (acao === 'chamar') {
      const tipo = corpo.tipo === 'conta' ? 'conta' : 'garcom';
      const nomeCliente = textoLimpo(corpo.nome, 30) || null;
      if (!dentroDoLimite(`mqrc:${lojaId}:${nn}`, 10)) throw new ErroPedido('O garçom já foi chamado. Aguarde um pouquinho.', 429);
      await mexerNaMesa(fs, base, nn, (m, raw) => {
        const fonte = m || raw;
        if (tipo === 'conta' && !m) throw new ErroPedido('Ainda não tem conta aberta nesta mesa.', 409);
        if (fonte && fonte.chamado && fonte.chamado.tipo === tipo && agora - fonte.chamado.em < 30000) return { resposta: { ok: true, repetido: true } };
        const mesa = { ...(fonte || { numero: nn, status: 'livre' }), chamado: { tipo, em: agora, nome: nomeCliente }, atualizadoEmMs: agora };
        if (tipo === 'conta') { mesa.status = 'fechando'; mesa.solicitadoPorNome = `📲 ${nomeCliente || 'Cliente'} (pelo QR)`; mesa.solicitadoEmMs = agora; }
        return { mesa, resposta: { ok: true } };
      });
      return jsonResponse({ ...basico, ...(await ler()) });
    }

    throw new ErroPedido('Ação inválida.');
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('mesaQrApi', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível concluir. Tente de novo.' }, 500);
  }
}

// =====================================================================
// DADOS PÚBLICOS DA LOJA (nome, cor, fotos) para prévia do WhatsApp,
// manifest e ícone. Guardados 5 minutos para não gastar leituras.
// =====================================================================
const cacheLojas = new Map();

async function dadosPublicosLoja(env, slug, ctx) {
  // undefined = não deu para saber (sem conta, rota do app, erro); null = loja não existe
  if (!env.FIREBASE_SERVICE_ACCOUNT || SLUGS_RESERVADOS.has(slug)) return undefined;
  if (!/^[a-z0-9-]{2,40}$/.test(slug)) return null;
  const agora = Date.now();
  const naMemoria = cacheLojas.get(slug);
  if (naMemoria && naMemoria.expira > agora) return naMemoria.dados;

  const chave = new Request(`https://cache-interno.delivery-pro/loja/${slug}`);
  try {
    const salvo = await caches.default.match(chave);
    if (salvo) {
      const dados = await salvo.json();
      cacheLojas.set(slug, { dados, expira: agora + 300000 });
      return dados;
    }
  } catch (_) {}

  let dados = null;
  try {
    const fs = await firestore(env);
    const s = await fs.ler(`slugs/${slug}`);
    if (s && s.ativo && s.lojaId) {
      const l = await fs.ler(`lojas/${s.lojaId}`);
      if (l) {
        const https = (u) => (typeof u === 'string' && /^https:\/\/\S+$/i.test(u) ? u : null);
        dados = {
          lojaId: String(s.lojaId),
          nome: String(l.nome || slug).slice(0, 60),
          descricao: l.descricao ? String(l.descricao).slice(0, 160) : null,
          cor: /^#[0-9a-f]{6}$/i.test(l.corPrimaria || '') ? l.corPrimaria : '#ea1d2c',
          logoUrl: https(l.logoUrl),
          bannerUrl: https(l.bannerUrl),
          tempoEstimado: l.tempoEstimado ? String(l.tempoEstimado).slice(0, 20) : null,
          // Para os buscadores: loja de teste ou bloqueada não entra; endereço só se a loja já mostra na vitrine
          ativa: statusAssinatura(l).ativa === true,
          demo: l.demo === true,
          categoria: l.guia && GUIA_CATEGORIAS.includes(l.guia.categoria) ? l.guia.categoria : null,
          endereco: l.mostrarEndereco && l.enderecoTexto ? String(l.enderecoTexto).slice(0, 200) : null,
          geo: l.mostrarEndereco && coordsValidas(l.localizacao) ? { lat: Number(l.localizacao.lat), lng: Number(l.localizacao.lng) } : null,
          horarios: horariosPublicos(l.horarios)
        };
      }
    }
  } catch (err) {
    console.error('dadosPublicosLoja', err && err.message);
    return undefined;
  }
  cacheLojas.set(slug, { dados, expira: agora + 300000 });
  if (cacheLojas.size > 500) cacheLojas.clear();
  try {
    const gravar = caches.default.put(chave, new Response(JSON.stringify(dados), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' } }));
    if (ctx && ctx.waitUntil) ctx.waitUntil(gravar); else await gravar;
  } catch (_) {}
  return dados;
}


// SEO local (v290): categoria + cidade no título, pra loja disputar a busca regional
const UFS = new Set(['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO']);
const ROTULO_CATEGORIA = { restaurante: 'Restaurante', lanches: 'Lanches', pizzaria: 'Pizzaria', japonesa: 'Comida japonesa', marmita: 'Marmitas', acai: 'Açaí', doces: 'Doces e bolos', padaria: 'Padaria', mercado: 'Mercado', adega: 'Adega', farmacia: 'Farmácia', pet: 'Pet shop', roupas: 'Roupas' };
// Cidade/UF do endereço livre ("... - Biritiba Mirim/SP", "Cidade - UF", ", Cidade/UF"); sem certeza, null
function cidadeDoEndereco(endereco) {
  if (!endereco) return null;
  const m = String(endereco).match(/([A-Za-zÀ-ÿ'’.\- ]{2,40}?)\s*(?:\/|-|,)\s*([A-Z]{2})\s*\.?\s*$/);
  if (!m || !UFS.has(m[2])) return null;
  let cidade = m[1].split(/[-,]/).pop().trim().replace(/\s+/g, ' ');
  if (cidade.length < 2 || /\d/.test(cidade)) return null;
  cidade = cidade.split(' ').map(w => /^(de|da|do|das|dos|e)$/i.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  return { cidade, uf: m[2] };
}
function tituloLoja(pub) {
  const cat = ROTULO_CATEGORIA[pub.categoria] || null;
  const loc = cidadeDoEndereco(pub.endereco);
  let titulo;
  if (cat && loc) titulo = `${pub.nome} — ${cat} em ${loc.cidade}/${loc.uf} | Peça online`;
  else if (loc) titulo = `${pub.nome} — Peça online em ${loc.cidade}/${loc.uf}`;
  else if (cat) titulo = `${pub.nome} — ${cat} | Peça online`;
  else titulo = `${pub.nome} — Peça online`;
  if (titulo.length > 65) titulo = titulo.replace(' | Peça online', '');
  if (titulo.length > 65) titulo = titulo.slice(0, 64).trimEnd() + '…';
  return titulo;
}
function descricaoLoja(pub) {
  let desc = pub.descricao || `Faça seu pedido na ${pub.nome}${pub.tempoEstimado ? ` · entrega em ${pub.tempoEstimado}` : ''}. Acompanhe a entrega ao vivo.`;
  const loc = cidadeDoEndereco(pub.endereco);
  if (loc && !desc.toLowerCase().includes(loc.cidade.toLowerCase())) desc = desc.replace(/\.?\s*$/, '') + ` em ${loc.cidade}/${loc.uf}.`;
  return desc;
}

function escAttr(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function personalizarCasca(html, pub, slug, url, base = url.origin) {
  const titulo = tituloLoja(pub);
  const desc = descricaoLoja(pub);
  const img = pub.bannerUrl || pub.logoUrl;
  return html
    .replace(/<title[^>]*>[\s\S]*?<\/title>/, `<title id="page-title">${escAttr(titulo)}</title>`)
    .replace(/<meta name="theme-color"[^>]*>/, `<meta name="theme-color" content="${escAttr(pub.cor)}" id="meta-theme-color" />`)
    .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${escAttr(titulo)}" />`)
    .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${escAttr(desc)}" />\n  <meta name="description" content="${escAttr(desc)}" />`)
    .replace(/<link rel="manifest"[^>]*>/, `<link rel="manifest" href="/${slug}/manifest.webmanifest${/^\/[^/]+\/pedido\/[A-Za-z0-9_]{8,100}$/.test(url.pathname) ? `?pedido=${url.pathname.split('/')[3]}` : ''}" id="pwa-manifest" />`)
    .replace(/<link rel="icon"[^>]*>/, `<link rel="icon" href="/${slug}/icone.svg" type="image/svg+xml" id="pwa-icone" />`)
    .replace(/\s*<link rel="apple-touch-icon"[^>]*>/, pub.logoUrl ? `\n  <link rel="apple-touch-icon" href="${escAttr(pub.logoUrl)}" />` : '')
    .replace(/\s*<meta property="og:image"[^>]*>/, '')
    .replace(/\s*<meta name="twitter:card"[^>]*>/, '')
    .replace('</head>', `${pub.lojaId ? `  <meta name="loja-id" content="${escAttr(pub.lojaId)}" data-slug="${escAttr(slug)}" />\n` : ''}  <meta property="og:url" content="${escAttr(base + '/' + slug)}" />
  <link rel="canonical" href="${escAttr(base + '/' + slug)}" />
  <meta property="og:site_name" content="${escAttr(pub.nome)}" />
  <meta name="apple-mobile-web-app-title" content="${escAttr(pub.nome)}" />${img ? `
  <meta property="og:image" content="${escAttr(img)}" />
  <meta name="twitter:card" content="summary_large_image" />` : ''}
</head>`);
}

// =====================================================================
// BUSCADORES (Google, Bing): endereço oficial, robots.txt, sitemap.xml,
// telas internas fora das buscas, loja inexistente = 404, cardápio já no
// HTML da loja e dados estruturados (schema.org).
// =====================================================================
// Endereço oficial do site. Enquanto o domínio próprio não estiver no ar, vale o endereço em que a página foi aberta.
// Quando estiver (ex.: https://rhdelivery.com.br), basta criar a variável SITE_URL no Worker com esse endereço:
// canonical, og:url, robots.txt e sitemap.xml passam a apontar para ele, sem mudar o código.
function enderecoOficial(env, url) {
  const v = String((env && env.SITE_URL) || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(v) ? v.toLowerCase() : url.origin;
}

// Atalhos do domínio próprio (só GET/HEAD; o resto segue normal)
// 🗑 Excluir loja: acha todas as pastas dentro de lojas/{id} (e as de dentro delas, como pedidos/X/chat_entrega)
// e devolve o caminho de cada documento. Não lê os dados, só os nomes.
// Cada vez apaga uma parte (o servidor tem limite de chamadas por vez); a tela do Master repete sozinha até acabar.
const EXCLUIR_MAX_DOCS = 1500;   // documentos por vez (4 gravações)
const EXCLUIR_MAX_BUSCAS = 22;   // buscas no Firebase por vez
const SUBPASTAS_CONHECIDAS = ['chat_entrega'];
// Pastas que o app conhece e que não têm pastas dentro (não precisa olhar dentro delas)
const PASTAS_SEM_SUBPASTA = new Set(['equipe', 'entregadores', 'clientes', 'publico', 'turnos', 'segredos', 'carrinhos', 'pushPedidos', 'autorizacoes',
  'auditoria', 'terminais', 'acertos_motoboy', 'acertosTrava', 'turnosMotoboy', 'estoqueAjustes', 'contas_pagar', 'mesas', 'mesasFechadas',
  'mesasPagamentos', 'mesasPresenca', 'cozinha', 'equipeConta', 'equipePagamentos', 'fiscalPedidos', 'enderecosPedidos', 'verificacoes',
  'contadores', 'fechamentos_caixa', 'chat_entrega']);
async function caminhosDaLoja(fs, lojaId, max) {
  const raiz = `lojas/${lojaId}`;
  const orcamento = { n: 1, max: EXCLUIR_MAX_BUSCAS };
  const fila = [...new Set([...(await fs.listarColecoes(raiz)), ...SUBPASTAS_CONHECIDAS])];
  const vistos = new Set();
  const caminhos = new Set();
  while (fila.length) {
    if (orcamento.n >= orcamento.max) return { caminhos: [...caminhos], completo: false };
    const col = fila.shift();
    if (vistos.has(col)) continue;
    vistos.add(col);
    const antes = orcamento.n;
    const lista = await fs.caminhosDe(raiz, col, max - caminhos.size + 1, orcamento);
    lista.forEach(c => caminhos.add(c));
    if (caminhos.size > max) return { caminhos: [...caminhos].slice(0, max), completo: false };
    // a busca parou pelo limite de chamadas antes de acabar esta pasta: o resto fica para a próxima vez
    if (orcamento.n >= orcamento.max && lista.length >= 1000 * (orcamento.n - antes)) return { caminhos: [...caminhos], completo: false };
    // Pasta nova (que o app ainda não conhece): olha se tem pastas dentro do primeiro documento
    if (lista.length && !PASTAS_SEM_SUBPASTA.has(col) && orcamento.n < orcamento.max) {
      orcamento.n++;
      for (const sub of await fs.listarColecoes(lista[0])) if (!vistos.has(sub)) fila.push(sub);
    }
  }
  return { caminhos: [...caminhos], completo: true };
}

// Repassa as páginas de login do Firebase (/__/auth/handler, /__/auth/iframe, /__/firebase/init.json), sem guardar nada
const ORIGEM_LOGIN_FIREBASE = 'https://delivery-pro-38f75.firebaseapp.com';
async function repassarLoginFirebase(request, url) {
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) return new Response('Método não permitido', { status: 405 });
  const cab = new Headers();
  for (const k of ['accept', 'accept-language', 'content-type', 'user-agent']) { const v = request.headers.get(k); if (v) cab.set(k, v); }
  const r = await fetch(ORIGEM_LOGIN_FIREBASE + url.pathname + url.search, {
    method: request.method, headers: cab, redirect: 'manual',
    body: request.method === 'POST' ? await request.arrayBuffer() : undefined
  });
  const h = new Headers(r.headers);
  h.delete('set-cookie');
  const loc = h.get('location');
  if (loc && loc.startsWith(ORIGEM_LOGIN_FIREBASE)) h.set('location', url.origin + loc.slice(ORIGEM_LOGIN_FIREBASE.length));
  return new Response(r.body, { status: r.status, headers: h });
}
function redirecionarDominio(env, url, metodo) {
  if (metodo !== 'GET' && metodo !== 'HEAD') return null;
  const oficial = enderecoOficial(env, url);
  if (oficial === url.origin) return null;
  let base;
  try { base = new URL(oficial).hostname; } catch (_) { return null; }
  const host = url.hostname.toLowerCase();
  if (!host.endsWith('.' + base)) return null;
  const sub = host.slice(0, -(base.length + 1));
  if (sub === 'www') return Response.redirect(`${oficial}${url.pathname}${url.search}`, 301);
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(sub)) return null;
  const p = url.pathname;
  const caminho = p === '/' ? `/${sub}` : (p === `/${sub}` || p.startsWith(`/${sub}/`)) ? p : `/${sub}${p}`;
  return Response.redirect(`${oficial}${caminho}${url.search}`, 302);
}

function robotsTxt(env, url) {
  const base = enderecoOficial(env, url);
  // As telas internas (painel, cozinha, motoboy, pedido...) não são bloqueadas aqui de propósito:
  // o buscador precisa abrir para ver o aviso "noindex" que elas mandam.
  const txt = `User-agent: *\nAllow: /\nDisallow: /master\n\nSitemap: ${base}/sitemap.xml\n`;
  return new Response(txt, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}

const escXml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

// Lojas que entram nas buscas: endereço ativo, loja de verdade (não demo) e assinatura em dia
async function lojasParaBuscadores(env) {
  const fs = await firestore(env);
  const [slugs, lojas] = await Promise.all([fs.listar('slugs'), fs.listar('lojas')]);
  const porId = new Map(lojas.map(l => [String(l.id), l]));
  return slugs
    .filter(s => s && s.ativo === true && s.lojaId && /^[a-z0-9-]{2,40}$/.test(s.id) && !SLUGS_RESERVADOS.has(s.id))
    .map(s => ({ slug: s.id, loja: porId.get(String(s.lojaId)) }))
    .filter(x => x.loja && x.loja.demo !== true && statusAssinatura(x.loja).ativa)
    .map(x => x.slug)
    .sort();
}

let sitemapMemoria = { base: null, xml: null, expira: 0 };
async function sitemapXml(env, url, ctx) {
  const base = enderecoOficial(env, url);
  const agora = Date.now();
  const cab = { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' };
  if (sitemapMemoria.xml && sitemapMemoria.base === base && sitemapMemoria.expira > agora) return new Response(sitemapMemoria.xml, { headers: cab });
  const chave = new Request(`https://cache-interno.delivery-pro/sitemap?base=${encodeURIComponent(base)}`);
  try {
    const salvo = await caches.default.match(chave);
    if (salvo) {
      const xml = await salvo.text();
      sitemapMemoria = { base, xml, expira: agora + 600000 };
      return new Response(xml, { headers: cab });
    }
  } catch (_) {}
  if (!env.FIREBASE_SERVICE_ACCOUNT) return new Response('Indisponível', { status: 503, headers: { 'Retry-After': '3600' } });
  let slugs;
  try {
    slugs = await lojasParaBuscadores(env);
  } catch (err) {
    console.error('sitemap', err && err.message);
    return new Response('Indisponível', { status: 503, headers: { 'Retry-After': '3600' } });
  }
  const enderecos = [`${base}/`, ...slugs.map(s => `${base}/${s}`)];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${enderecos.map(u => `  <url><loc>${escXml(u)}</loc></url>`).join('\n')}\n</urlset>\n`;
  sitemapMemoria = { base, xml, expira: agora + 600000 };
  try {
    // Guardado 6 horas: loja nova aparece no sitemap em até 6 h (o buscador também não lê na hora)
    const gravar = caches.default.put(chave, new Response(xml, { headers: { 'Content-Type': 'application/xml', 'Cache-Control': 'public, max-age=21600' } }));
    if (ctx && ctx.waitUntil) ctx.waitUntil(gravar); else await gravar;
  } catch (_) {}
  return new Response(xml, { headers: cab });
}

// Horário da loja só com faixas válidas (HH:MM), para a página e os dados estruturados
function horariosPublicos(h) {
  if (!h || typeof h !== 'object') return null;
  const ok = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  const out = {};
  for (const d of ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab']) {
    const faixas = (Array.isArray(h[d]) ? h[d] : []).filter(f => f && ok(f.abre) && ok(f.fecha)).slice(0, 2).map(f => ({ abre: f.abre, fecha: f.fecha }));
    if (faixas.length) out[d] = faixas;
  }
  return Object.keys(out).length ? out : null;
}

// Cardápio resumido para a página (nome, descrição, categoria e menor preço). Guardado 5 minutos.
const cacheCardapioSeo = new Map();
async function cardapioPublico(env, lojaId, ctx) {
  const agora = Date.now();
  const naMemoria = cacheCardapioSeo.get(lojaId);
  if (naMemoria && naMemoria.expira > agora) return naMemoria.dados;
  const chave = new Request(`https://cache-interno.delivery-pro/cardapio-seo/${encodeURIComponent(lojaId)}`);
  try {
    const salvo = await caches.default.match(chave);
    if (salvo) {
      const dados = await salvo.json();
      cacheCardapioSeo.set(lojaId, { dados, expira: agora + 300000 });
      return dados;
    }
  } catch (_) {}
  let dados = null;
  try {
    const fs = await firestore(env);
    const c = await fs.ler(`lojas/${lojaId}/publico/cardapio_completo`);
    if (c) {
      const precoMinimo = (p) => {
        let total = Number(p.precoCentavos) || 0;
        for (const g of p.grupos || []) {
          const minimo = Number(g.minimo) || 0;
          const precos = (g.opcoes || []).filter(o => o && !o.pausada).map(o => Number(o.precoCentavos) || 0).sort((a, b) => a - b);
          if (!minimo || !precos.length) continue;
          total += g.regraDePreco === 'SOMA' || !g.regraDePreco ? precos.slice(0, minimo).reduce((a, b) => a + b, 0) : precos[0];
        }
        return total;
      };
      const categorias = (Array.isArray(c.categorias) ? c.categorias : []).filter(x => x && x.id && x.nome).slice(0, 60)
        .map(x => ({ id: String(x.id), nome: String(x.nome).slice(0, 60) }));
      const produtos = (Array.isArray(c.produtos) ? c.produtos : []).filter(p => p && !p.excluido && p.nome).slice(0, 300).map(p => ({
        n: String(p.nome).slice(0, 80),
        d: p.descricao ? String(p.descricao).replace(/\s+/g, ' ').trim().slice(0, 160) : '',
        c: p.categoriaId ? String(p.categoriaId) : '',
        p: precoMinimo(p),
        a: Boolean(p.grupos && p.grupos.length) // "a partir de"
      }));
      dados = { categorias, produtos };
    }
  } catch (err) {
    console.error('cardapioPublico', err && err.message);
    return null; // sem cardápio na página desta vez; o app carrega normalmente
  }
  cacheCardapioSeo.set(lojaId, { dados, expira: agora + 300000 });
  if (cacheCardapioSeo.size > 300) cacheCardapioSeo.clear();
  try {
    const gravar = caches.default.put(chave, new Response(JSON.stringify(dados), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' } }));
    if (ctx && ctx.waitUntil) ctx.waitUntil(gravar); else await gravar;
  } catch (_) {}
  return dados;
}

const reaisSeo = (c) => `R$ ${(Math.max(0, Number(c) || 0) / 100).toFixed(2).replace('.', ',')}`;
const DIAS_SEO = { dom: ['Sunday', 'Domingo'], seg: ['Monday', 'Segunda'], ter: ['Tuesday', 'Terça'], qua: ['Wednesday', 'Quarta'], qui: ['Thursday', 'Quinta'], sex: ['Friday', 'Sexta'], sab: ['Saturday', 'Sábado'] };
// Tipo da loja para o schema.org, pela categoria escolhida no Guia (sem categoria = estabelecimento de comida)
const TIPO_SEO = {
  restaurante: ['Restaurant'], lanches: ['FastFoodRestaurant', 'Lanches'], pizzaria: ['Restaurant', 'Pizza'], japonesa: ['Restaurant', 'Japonesa'],
  marmita: ['Restaurant', 'Marmita'], acai: ['FoodEstablishment', 'Açaí'], doces: ['FoodEstablishment', 'Doces'], padaria: ['Bakery'],
  mercado: ['GroceryStore'], adega: ['LiquorStore'], farmacia: ['Pharmacy'], pet: ['PetStore'], roupas: ['ClothingStore'], outros: ['LocalBusiness']
};
const COM_CARDAPIO = new Set(['Restaurant', 'FastFoodRestaurant', 'FoodEstablishment', 'Bakery']);

// Agrupa os produtos pelas categorias do cardápio (sem categoria = "Outros")
function secoesSeo(cardapio) {
  if (!cardapio) return [];
  const ids = new Set(cardapio.categorias.map(c => c.id));
  return [...cardapio.categorias.map(c => ({ nome: c.nome, itens: cardapio.produtos.filter(p => p.c === c.id) })),
    { nome: 'Outros', itens: cardapio.produtos.filter(p => !ids.has(p.c)) }].filter(s => s.itens.length);
}

function dadosEstruturados(pub, cardapio, slug, base) {
  const [tipo, cozinha] = TIPO_SEO[pub.categoria] || ['FoodEstablishment'];
  const endereco = `${base}/${slug}`;
  const img = pub.bannerUrl || pub.logoUrl;
  const d = {
    '@context': 'https://schema.org', '@type': tipo, '@id': `${endereco}#loja`,
    name: pub.nome, description: descricaoLoja(pub), url: endereco
  };
  if (img) d.image = img;
  if (pub.logoUrl) d.logo = pub.logoUrl;
  if (cozinha) d.servesCuisine = cozinha;
  if (pub.endereco) d.address = { '@type': 'PostalAddress', streetAddress: pub.endereco, addressCountry: 'BR' };
  if (pub.geo) d.geo = { '@type': 'GeoCoordinates', latitude: pub.geo.lat, longitude: pub.geo.lng };
  if (pub.horarios) {
    d.openingHoursSpecification = Object.entries(pub.horarios).flatMap(([dia, faixas]) => faixas.map(f => ({
      '@type': 'OpeningHoursSpecification', dayOfWeek: `https://schema.org/${DIAS_SEO[dia][0]}`, opens: f.abre, closes: f.fecha
    })));
  }
  const secoes = secoesSeo(cardapio);
  if (COM_CARDAPIO.has(tipo) && secoes.length) {
    d.hasMenu = {
      '@type': 'Menu', url: endereco, inLanguage: 'pt-BR',
      hasMenuSection: secoes.map(s => ({
        '@type': 'MenuSection', name: s.nome,
        hasMenuItem: s.itens.map(p => {
          const item = { '@type': 'MenuItem', name: p.n };
          if (p.d) item.description = p.d;
          if (p.p > 0) item.offers = { '@type': 'Offer', price: (p.p / 100).toFixed(2), priceCurrency: 'BRL' };
          return item;
        })
      }))
    };
  }
  d.potentialAction = { '@type': 'OrderAction', target: { '@type': 'EntryPoint', urlTemplate: endereco, actionPlatform: ['https://schema.org/DesktopWebPlatform', 'https://schema.org/MobileWebPlatform'] } };
  // "<" vira \u003c: nenhum texto do lojista consegue fechar o <script>
  return JSON.stringify(d).replace(/</g, '\\u003c');
}

// Conteúdo da loja já no HTML: o Google e o Bing leem sem rodar JavaScript.
// O app troca este bloco pela vitrine normal assim que carrega (iniciarVitrine reescreve o #app-root).
function colocarConteudoDaLoja(html, pub, cardapio, slug, base) {
  const horas = pub.horarios ? Object.entries(pub.horarios).map(([dia, f]) => `${DIAS_SEO[dia][1]} ${f.map(x => `${x.abre}–${x.fecha}`).join(' e ')}`).join(' · ') : '';
  const secoes = secoesSeo(cardapio);
  const corpo = `<main id="app-root" class="app-container">
    <div class="loader-screen seo-carregando"><div class="spinner"></div><p>Carregando cardápio...</p></div>
    <section class="seo-loja">
      <h1>${escAttr(pub.nome)}</h1>
      <p>${escAttr(descricaoLoja(pub))}</p>
      ${pub.endereco ? `<p>📍 ${escAttr(pub.endereco)}</p>` : ''}
      ${horas ? `<p>🕒 ${escAttr(horas)}</p>` : ''}
      ${secoes.map(s => `<h2>${escAttr(s.nome)}</h2>
      <ul>${s.itens.map(p => `<li><strong>${escAttr(p.n)}</strong>${p.p > 0 ? ` · ${p.a ? 'a partir de ' : ''}${reaisSeo(p.p)}` : ''}${p.d ? `<br /><small>${escAttr(p.d)}</small>` : ''}</li>`).join('')}</ul>`).join('\n      ')}
    </section>
  </main>`;
  const estilo = `  <style>.seo-carregando{height:auto;padding:24px 0}.seo-loja{max-width:760px;margin:0 auto;line-height:1.45}.seo-loja h1{font-size:24px;margin-bottom:6px}.seo-loja h2{font-size:18px;margin:18px 0 6px;text-transform:uppercase}.seo-loja p{color:var(--text-muted);margin:4px 0}.seo-loja ul{list-style:none}.seo-loja li{padding:8px 0;border-bottom:1px solid var(--border)}.seo-loja small{color:var(--text-muted)}</style>\n`;
  const ld = `  <script type="application/ld+json">${dadosEstruturados(pub, cardapio, slug, base)}</script>\n`;
  return html
    .replace(/<main id="app-root"[\s\S]*?<\/main>/, () => corpo)
    .replace('</head>', () => `${estilo}${ld}</head>`);
}

// Páginas do app (/{slug}, /{slug}/painel, /master, /...). Monta a casca index.html para cada caso.
async function paginaDoApp(env, ctx, url, pathParts, casca) {
  const base = enderecoOficial(env, url);
  const cab = { 'Content-Type': casca[0], 'Cache-Control': 'no-cache' };
  const foraDasBuscas = { ...cab, 'X-Robots-Tag': 'noindex' };
  const slugPagina = (pathParts[0] || '').toLowerCase();
  // Página inicial: só o endereço oficial (o site de vendas continua montado pelo app)
  if (!slugPagina) {
    return new Response(casca[1].replace('</head>', () => `  <link rel="canonical" href="${escAttr(base + '/')}" />\n</head>`), { headers: cab });
  }
  const interna = pathParts.length >= 2 || slugPagina === 'master' || slugPagina === 'demo';
  const pub = await dadosPublicosLoja(env, slugPagina, ctx);
  // Loja que não existe: o app mostra "Loja não encontrada", mas o buscador recebe 404 (não vira página no Google)
  if (pub === null) return new Response(casca[1], { status: 404, headers: foraDasBuscas });
  if (!pub) return new Response(casca[1], { headers: interna ? foraDasBuscas : cab });
  let html = personalizarCasca(casca[1], pub, slugPagina, url, base);
  // Painel, cozinha, motoboy, PDV, garçom e acompanhamento de pedido: abrem igual, mas ficam fora das buscas
  if (interna) return new Response(html, { headers: foraDasBuscas });
  html = comPacoteAdiantado(html, slugPagina);
  // Loja de teste ou com a assinatura parada: a vitrine mostra "indisponível", então não entra nas buscas
  if (pub.ativa === false || pub.demo) return new Response(html, { headers: foraDasBuscas });
  const cardapio = await cardapioPublico(env, pub.lojaId, ctx);
  html = colocarConteudoDaLoja(html, pub, cardapio, slugPagina, base);
  return new Response(html, { headers: cab });
}

// Ícone quadrado com as iniciais da loja na cor dela
function iconeSvg(nome, cor) {
  const palavras = String(nome || '?').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(p => p && !/^(d[aeo]s?|e)$/i.test(p));
  const ini = escAttr(((palavras[0] || '?')[0] + (palavras[1] ? palavras[1][0] : '')).toUpperCase());
  const corOk = /^#[0-9a-f]{6}$/i.test(cor || '') ? cor : '#ea1d2c';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="104" fill="${corOk}"/>` +
    `<text x="256" y="256" dy=".35em" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${ini.length > 1 ? 210 : 280}" fill="#ffffff">${ini}</text></svg>`;
}

// =====================================================================
// ASSINATURA: MESMA conta de js/plano.js (se mudar lá, mude aqui)
// =====================================================================
const CARENCIA_MS = 48 * 60 * 60 * 1000;
const DIA_MS = 24 * 60 * 60 * 1000;
// Dias de teste grátis de loja nova (cadastro e loja entregue pelo Master). O app tem o MESMO número em js/plano.js.
const DIAS_TESTE = 30;
const emMs = (v) => {
  if (!v) return null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  const n = Date.parse(v);
  return Number.isFinite(n) ? n : null;
};
// Recursos só do Pro (relatórios, auditoria, acerto e repasse) e limites por plano. Mesma regra de js/plano.js.
// Plano que vale AGORA (mesma conta de js/plano.js): troca agendada que já chegou a hora vale o pendente.
function planoEfetivo(loja, agora = Date.now()) {
  if (!loja) return null;
  const em = emMs(loja.planoPendenteEm);
  if (['essencial', 'pro'].includes(loja.planoPendente) && em && em <= agora) return loja.planoPendente;
  return loja.plano || null;
}
function temPro(loja, agora = Date.now()) { return planoEfetivo(loja, agora) !== 'essencial'; }
// Monitor de saúde do Master: 🟡 a partir de N dias sem pedido/caixa, 🔴 a partir de M (1 a 60, M > N). Padrão 3 e 7.
function diasSaude(a, r) {
  const ok = (v) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 60;
  let atencao = ok(a) ? Number(a) : 3, risco = ok(r) ? Number(r) : 7;
  if (risco <= atencao) risco = Math.min(60, atencao + 1);
  if (risco <= atencao) atencao = risco - 1;
  return { saudeAtencaoDias: atencao, saudeRiscoDias: risco };
}
const MSG_PRO = 'Este recurso é do plano Pro. Fale com o suporte para mudar de plano.';
// 🎛 Chaves liga/desliga por loja (só o Master muda, em loja.recursos): 'on' = sempre ligado, 'off' = desligado,
// sem valor = padrão do plano (mesas: só Pro; cozinha, GPS e frete por km/área: todos). A MESMA regra está em js/plano.js.
const RECURSOS = ['kds', 'mesas', 'gps', 'freteKm'];
function recursoLiberado(loja, chave) {
  const r = loja && loja.recursos && loja.recursos[chave];
  if (r === 'on') return true;
  if (r === 'off') return false;
  return chave === 'mesas' ? temPro(loja) : true;
}
const MSG_RECURSO = 'Este recurso não está liberado para a sua loja. Fale com o suporte.';
const msgRecurso = (loja, chave) => (loja && loja.recursos && loja.recursos[chave] === 'off' ? MSG_RECURSO : MSG_PRO);
const LIMITES_PLANO = { essencial: { equipe: 1, motoboys: 2, caixas: 1 }, pro: { equipe: 10, motoboys: 15, caixas: 8 } };
function limitesLoja(loja) {
  const base = { ...LIMITES_PLANO[temPro(loja) ? 'pro' : 'essencial'] };
  const extra = (loja && loja.limites) || {};
  for (const k of Object.keys(base)) { const n = Number(extra[k]); if (Number.isInteger(n) && n >= 0 && n <= 99) base[k] = n; }
  return base;
}
const MSG_LIMITE = 'Esta conta passou do limite do plano da loja. Peça ao dono para mudar de plano ou liberar o seu acesso.';

// =====================================================================
// NOTA FISCAL (plano Pro): CPF/CNPJ do consumidor e emissão de NFC-e (Nota Fiscal Paulista).
// Mesma conta de js/fiscal.js — se mudar aqui, mude lá.
// - Número completo: lojas/{id}/fiscalPedidos/{pedidoId} (sem regra no Firestore = só o servidor lê).
//   O pedido abre por link de acompanhamento, então nele fica só o número mascarado.
// - Certificado/CSC/chave do serviço de notas: lojas/{id}/segredos/fiscal, cifrados. O navegador nunca lê de volta.
// - O comprovante do sistema não é nota. Só a NFC-e autorizada pela SEFAZ-SP vale como Nota Fiscal Paulista.
// =====================================================================
const soDigitosFiscal = (v) => String(v ?? '').replace(/\D/g, '');
function cpfValidoFiscal(c) {
  c = soDigitosFiscal(c);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  for (const t of [9, 10]) {
    let s = 0;
    for (let i = 0; i < t; i++) s += Number(c[i]) * (t + 1 - i);
    if (((s * 10) % 11) % 10 !== Number(c[t])) return false;
  }
  return true;
}
function cnpjValidoFiscal(c) {
  c = soDigitosFiscal(c);
  if (c.length !== 14 || /^(\d)\1{13}$/.test(c)) return false;
  for (const t of [12, 13]) {
    let s = 0, p = t - 7;
    for (let i = 0; i < t; i++) { s += Number(c[i]) * p; p = p === 2 ? 9 : p - 1; }
    const d = s % 11 < 2 ? 0 : 11 - (s % 11);
    if (d !== Number(c[t])) return false;
  }
  return true;
}
function lerDocumentoFiscal(v) {
  const n = soDigitosFiscal(v);
  if (!n) return { ok: true, vazio: true };
  if (n.length === 11) return cpfValidoFiscal(n) ? { ok: true, tipo: 'cpf', numero: n } : { ok: false, erro: 'CPF inválido. Confira os números.' };
  if (n.length === 14) return cnpjValidoFiscal(n) ? { ok: true, tipo: 'cnpj', numero: n } : { ok: false, erro: 'CNPJ inválido. Confira os números.' };
  return { ok: false, erro: 'O CPF tem 11 números e o CNPJ tem 14.' };
}
function mascararDocumentoFiscal(n) {
  n = soDigitosFiscal(n);
  if (n.length === 11) return `***.${n.slice(3, 6)}.${n.slice(6, 9)}-**`;
  return n.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
}
const blocoFiscalServ = (d) => ({ solicitarNota: true, tipoDocumento: d.tipo, documentoMascarado: mascararDocumentoFiscal(d.numero), statusEmissao: 'pendente_emissao', modelo: 'NFC-e', chaveAcesso: null, numeroNota: null, urlDanfe: null, erroEmissao: null });
const lojaPedeCpfServ = (loja) => Boolean(temPro(loja) && loja && loja.fiscal && loja.fiscal.pedirCpf);

// Serviços de emissão de NFC-e. Para ligar um: escrever o adaptador aqui (nome → função) e escolher o nome na tela da loja.
// O adaptador recebe { env, loja, lojaId, pedidoId, pedido, documento, segredos: { cscId, cscToken, apiKey }, ambiente }
// e devolve { status: 'autorizada' | 'rejeitada' | 'emitindo' | 'erro', chaveAcesso, numeroNota, urlDanfe, erro }.
const PROVEDORES_NFCE = {};

async function fiscalApi(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível.', 503);
    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    const lojaId = String(corpo.lojaId || '');
    const acao = new URL(request.url).pathname.endsWith('/emitir-nfce') ? 'emitir' : String(corpo.acao || '');
    const soDono = acao === 'config' || acao === 'statusConfig';
    const { fs, uid, authTime } = await usuarioDaEquipe(request, env, lojaId, soDono ? ['dono'] : ['dono', 'balcao']);
    const loja = await fs.ler(`lojas/${lojaId}`);
    if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
    if (!temPro(loja)) throw new ErroPedido(MSG_PRO, 403);
    const caminhoSeg = `lojas/${lojaId}/segredos/fiscal`;
    const resumoSeg = (s) => ({ cscId: Boolean(s && s.cscId), cscToken: Boolean(s && s.cscToken), apiKey: Boolean(s && s.apiKey), provedores: Object.keys(PROVEDORES_NFCE) });

    if (acao === 'statusConfig') return jsonResponse(resumoSeg(await fs.ler(caminhoSeg)));
    if (acao === 'config') {
      // Igual à conta do Pix: mexer nas chaves fiscais pede a senha digitada há pouco (até 5 min)
      if (Date.now() / 1000 - authTime > 300) throw new ErroPedido('Por segurança, confirme sua senha (ou sua conta Google) de novo para mexer nas chaves da nota fiscal.', 428);
      if (!env.MP_CHAVE) throw new ErroPedido('Cofre de chaves indisponível no momento.', 503);
      const atual = (await fs.ler(caminhoSeg)) || {};
      const dados = { atualizadoEm: new Date(), atualizadoPor: uid };
      for (const k of ['cscId', 'cscToken', 'apiKey']) {
        if (typeof corpo[k] !== 'string') { dados[k] = atual[k] || null; continue; }
        const v = corpo[k].trim().slice(0, 300);
        dados[k] = v ? await cifrarTexto(env, v) : null; // vazio = apagar a chave
      }
      await fs.gravarJuntos([{ caminho: caminhoSeg, dados }]);
      return jsonResponse({ ok: true, ...resumoSeg(dados) });
    }

    const pedidoId = String(corpo.pedidoId || '');
    if (!/^[A-Za-z0-9_-]{6,100}$/.test(pedidoId)) throw new ErroPedido('Pedido inválido.');
    const caminhoPedido = `lojas/${lojaId}/pedidos/${pedidoId}`;
    const caminhoDoc = `lojas/${lojaId}/fiscalPedidos/${pedidoId}`;
    const pedido = await fs.ler(caminhoPedido);
    if (!pedido) throw new ErroPedido('Pedido não encontrado.', 404);

    // Caixa (PDV) informa o CPF/CNPJ da venda que acabou de gravar
    if (acao === 'guardar') {
      const d = lerDocumentoFiscal(corpo.documento);
      if (!d.ok) throw new ErroPedido(d.erro);
      if (d.vazio) return jsonResponse({ ok: true, vazio: true });
      if (pedido.fiscal && pedido.fiscal.statusEmissao === 'autorizada') throw new ErroPedido('Este pedido já tem NFC-e autorizada.', 409);
      const fiscal = blocoFiscalServ(d);
      await fs.gravarJuntos([{ caminho: caminhoDoc, dados: { documento: d.numero, tipo: d.tipo, por: uid, em: new Date() } }]);
      await fs.atualizar(caminhoPedido, { fiscal });
      return jsonResponse({ ok: true, fiscal });
    }
    // Número completo para a equipe emitir a nota no sistema fiscal da loja
    if (acao === 'ver') {
      const reg = await fs.ler(caminhoDoc);
      if (!reg || !reg.documento) throw new ErroPedido('Este pedido não tem CPF/CNPJ.', 404);
      return jsonResponse({ documento: reg.documento, tipo: reg.tipo || null });
    }
    if (acao === 'emitir') {
      const f = loja.fiscal || {};
      if (!f.emissaoAtiva) throw new ErroPedido('A emissão automática está desligada. Ligue em ⚙ Configurações → 🧾 Nota fiscal.', 409);
      if (pedido.status === 'cancelado') throw new ErroPedido('Pedido cancelado não emite nota.', 409);
      const base = pedido.fiscal || { solicitarNota: false, tipoDocumento: null, documentoMascarado: null, modelo: 'NFC-e', chaveAcesso: null, numeroNota: null, urlDanfe: null };
      if (base.statusEmissao === 'autorizada') return jsonResponse({ ok: true, jaEmitida: true, fiscal: base });
      if (base.statusEmissao === 'emitindo' && base.emitindoDesde && Date.now() - Date.parse(base.emitindoDesde) < 2 * 60 * 1000) throw new ErroPedido('A nota deste pedido já está sendo emitida. Aguarde um pouco.', 409);
      const seg = (await fs.ler(caminhoSeg)) || {};
      const adaptador = PROVEDORES_NFCE[f.provedorFiscal];
      const faltam = [];
      if (!String(f.razaoSocial || '').trim()) faltam.push('razão social');
      if (!cnpjValidoFiscal(f.cnpj)) faltam.push('CNPJ da loja');
      if (!String(f.inscricaoEstadual || '').trim()) faltam.push('inscrição estadual');
      if (!f.regimeTributario) faltam.push('regime tributário');
      if (!seg.cscId || !seg.cscToken) faltam.push('CSC (código da SEFAZ)');
      if (!adaptador) faltam.push('serviço de emissão de notas');
      else if (!seg.apiKey) faltam.push('chave do serviço de emissão');
      if (faltam.length) {
        const erro = `Falta configurar: ${faltam.join(', ')}.`;
        await fs.atualizar(caminhoPedido, { fiscal: { ...base, statusEmissao: 'aguardando_configuracao', erroEmissao: erro } });
        return jsonResponse({ ok: false, statusEmissao: 'aguardando_configuracao', faltam, erro: `A emissão automática ainda não está pronta. ${erro} Enquanto isso, emita a nota no seu sistema fiscal.` }, 409);
      }
      const reg = await fs.ler(caminhoDoc);
      const ambiente = f.ambienteSefaz === 'producao' ? 'producao' : 'homologacao';
      await fs.atualizar(caminhoPedido, { fiscal: { ...base, statusEmissao: 'emitindo', emitindoDesde: new Date().toISOString(), erroEmissao: null } });
      let r;
      try {
        const segredos = { cscId: await decifrarTexto(env, seg.cscId), cscToken: await decifrarTexto(env, seg.cscToken), apiKey: await decifrarTexto(env, seg.apiKey) };
        r = (await adaptador({ env, loja, lojaId, pedidoId, pedido, documento: reg ? reg.documento : null, segredos, ambiente })) || {};
      } catch (err) { r = { status: 'erro', erro: String((err && err.message) || err) }; }
      const fiscal = {
        ...base,
        statusEmissao: ['autorizada', 'rejeitada', 'emitindo'].includes(r.status) ? r.status : 'erro',
        chaveAcesso: r.chaveAcesso ? String(r.chaveAcesso).slice(0, 60) : null,
        numeroNota: r.numeroNota ? String(r.numeroNota).slice(0, 20) : null,
        urlDanfe: /^https:\/\//.test(String(r.urlDanfe || '')) ? String(r.urlDanfe).slice(0, 500) : null,
        erroEmissao: r.erro ? String(r.erro).slice(0, 200) : null,
        ambiente, emitidoPor: uid, emitidoEm: new Date().toISOString()
      };
      await fs.atualizar(caminhoPedido, { fiscal });
      return jsonResponse({ ok: fiscal.statusEmissao === 'autorizada', fiscal });
    }
    throw new ErroPedido('Ação inválida.');
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('fiscal', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível concluir agora.' }, 500);
  }
}
// Marca quem passou do limite (os mais antigos continuam). Roda quando o plano, o limite ou a equipe mudam.
async function aplicarLimites(fs, lojaId, loja) {
  if (!loja) loja = await fs.ler(`lojas/${lojaId}`);
  const lim = limitesLoja(loja);
  const [eq, ent] = await Promise.all([fs.listar(`lojas/${lojaId}/equipe`), fs.listar(`lojas/${lojaId}/entregadores`)]);
  const ordem = (a, b) => ((emMs(a.criadoEm) || 0) - (emMs(b.criadoEm) || 0)) || String(a.id).localeCompare(String(b.id));
  const marcar = async (lista, limite, tipo) => {
    const ord = lista.slice().sort(ordem);
    for (let i = 0; i < ord.length; i++) {
      const fora = i >= limite;
      if (Boolean(ord[i].foraDoLimite) !== fora) await fs.atualizar(`lojas/${lojaId}/${tipo}/${ord[i].id}`, { foraDoLimite: fora });
    }
    return ord.length;
  };
  const donoUid = (eq.find(p => p.papel === 'dono' && p.suporte !== true) || {}).id || loja.donoUid || null;
  const equipe = await marcar(eq.filter(p => p.papel !== 'dono' && p.suporte !== true && p.desativado !== true), lim.equipe, 'equipe');
  const motoboys = await marcar(ent.filter(p => p.desativado !== true && p.id !== donoUid), lim.motoboys, 'entregadores');
  // Desativado e dono-entregando nunca ficam marcados fora do limite
  for (const p of [...eq.filter(x => x.desativado === true), ...ent.filter(x => x.desativado === true || x.id === donoUid)]) {
    if (p.foraDoLimite === true) await fs.atualizar(`lojas/${lojaId}/${ent.includes(p) ? 'entregadores' : 'equipe'}/${p.id}`, { foraDoLimite: false }).catch(() => {});
  }
  return { limites: lim, uso: { equipe, motoboys } };
}
function statusAssinatura(loja, agora = Date.now()) {
  const planoBruto = loja && loja.plano;
  if (!planoBruto) return { ativa: true, plano: 'livre' };
  if (planoBruto === 'bloqueada') return { ativa: false, plano: planoBruto, motivo: 'bloqueada' };
  const pendenteEm = emMs(loja.planoPendenteEm);
  const pendente = ['essencial', 'pro'].includes(loja.planoPendente) && pendenteEm ? loja.planoPendente : null;
  const plano = planoEfetivo(loja, agora);
  const proximo = pendente && pendenteEm > agora ? { planoPendente: pendente, planoPendenteEm: pendenteEm } : {};
  if (plano === 'teste') {
    const fim = emMs(loja.trialAte);
    if (!fim) return { ativa: true, plano, emTeste: true, ...proximo };
    return fim > agora
      ? { ativa: true, plano, emTeste: true, fim, diasRestantes: Math.ceil((fim - agora) / DIA_MS), ...proximo }
      : { ativa: false, plano, motivo: 'teste_vencido', fim };
  }
  const fim = emMs(loja.pagoAte);
  if (!fim) return { ativa: true, plano, ...proximo };
  if (fim > agora) return { ativa: true, plano, fim, diasRestantes: Math.ceil((fim - agora) / DIA_MS), ...proximo };
  if (fim + CARENCIA_MS > agora) return { ativa: true, plano, fim, emCarencia: true, ...proximo };
  return { ativa: false, plano, motivo: 'pagamento_vencido', fim };
}

// Configuração pública do SaaS (WhatsApp de vendas, preços), guardada 5 min
let configSaasCache = { dados: null, expira: 0 };
async function configSaasPublica(env) {
  if (configSaasCache.dados && configSaasCache.expira > Date.now()) return configSaasCache.dados;
  let dados = {};
  try {
    if (env.FIREBASE_SERVICE_ACCOUNT) {
      const fsCfg = await firestore(env);
      const [c, mp] = await Promise.all([fsCfg.ler('config/saas'), fsCfg.ler('config/mercadopago')]);
      if (c) dados = {
        whatsappSuporte: c.whatsappSuporte || null,
        precoEssencialCentavos: Number(c.precoEssencialCentavos) || null,
        precoProCentavos: Number(c.precoProCentavos) || null,
        comissaoMarketplacePct: Number(c.comissaoMarketplacePct) || 20,
        responsavelNome: c.responsavelNome || null,
        responsavelDoc: c.responsavelDoc || null,
        emailContato: c.emailContato || null,
        guiaLancado: c.guiaLancado === true
      };
      dados.pagamentoOnline = Boolean(mp && mp.token && env.MP_CHAVE);
    }
  } catch (err) { console.error('configSaas', err && err.message); }
  configSaasCache = { dados, expira: Date.now() + 300000 };
  return dados;
}

// =====================================================================
// GUIA DE LOJAS (/lojas): vitrine com todas as lojas que quiserem aparecer, de qualquer plano, sem comissão.
// A loja liga em Configurações (loja.guia = { aparecer, categoria, produtosNaBusca }).
// Só aparece para os clientes depois que o Master liga a chave "guiaLancado" (config/saas).
// Antes disso só o Master vê a lista (para conferir). Coordenadas da loja nunca saem daqui.
// =====================================================================
const GUIA_CATEGORIAS = ['restaurante', 'lanches', 'pizzaria', 'japonesa', 'marmita', 'acai', 'doces', 'padaria', 'mercado', 'adega', 'farmacia', 'pet', 'roupas', 'outros'];
let guiaCache = { lista: null, expira: 0 };
let guiaCacheTodas = { lista: null, expira: 0 };
// todas = simulação do Master: todas as lojas criadas, mesmo as que não ligaram o guia (só o Master recebe)
async function guiaListaBase(fs, todas = false) {
  const cache = todas ? guiaCacheTodas : guiaCache;
  if (cache.lista && cache.expira > Date.now()) return cache.lista;
  const lojas = (await fs.listar('lojas')).filter(l => l.slug && (todas || (l.guia && l.guia.aparecer === true && l.demo !== true && statusAssinatura(l).ativa)));
  const https = (u) => (typeof u === 'string' && /^https:\/\/\S+$/i.test(u) ? u : null);
  const lista = (await Promise.all(lojas.slice(0, 300).map(async (l) => {
    const slug = String(l.slug).toLowerCase();
    const [s, estado, cardapio] = await Promise.all([
      fs.ler(`slugs/${slug}`),
      fs.ler(`lojas/${l.id}/publico/estado`),
      fs.ler(`lojas/${l.id}/publico/cardapio_completo`) // também para saber se há "Oferta do dia" (selo)
    ]);
    if (!s || !s.ativo || String(s.lojaId) !== String(l.id)) return null;
    const naBusca = todas || (l.guia && l.guia.produtosNaBusca === true);
    // Produtos com oferta cadastrada (o dia da semana é conferido na hora da consulta)
    const comOferta = ((cardapio && cardapio.produtos) || [])
      .filter(p => p && !p.excluido && p.oferta && Number(p.oferta.precoCentavos) > 0
        && ((Array.isArray(p.oferta.dias) && p.oferta.dias.length) || p.oferta.inicioEm || p.oferta.fimEm))
      .slice(0, 400).map(p => ({ precoCentavos: p.precoCentavos, oferta: { dias: p.oferta.dias || [], precoCentavos: p.oferta.precoCentavos,
        ...(p.oferta.inicioEm ? { inicioEm: p.oferta.inicioEm } : {}), ...(p.oferta.fimEm ? { fimEm: p.oferta.fimEm } : {}),
        ...(Number(p.oferta.limiteQtd) > 0 ? { limiteQtd: p.oferta.limiteQtd, vendidos: p.oferta.vendidos || 0 } : {}) } }));
    const produtos = (naBusca ? ((cardapio && cardapio.produtos) || []) : [])
      .filter(p => p && !p.excluido && p.nome && Number(p.precoCentavos) > 0)
      .slice(0, 400)
      .map(p => ({ id: p.id ? String(p.id).slice(0, 60) : null, n: String(p.nome).slice(0, 80), p: Number(p.precoCentavos) || 0, f: https(p.imagemUrl) }));
    return { loja: l, estado, slug, produtos, comOferta };
  }))).filter(Boolean);
  if (todas) guiaCacheTodas = { lista, expira: Date.now() + 60000 };
  else guiaCache = { lista, expira: Date.now() + 120000 };
  return lista;
}

// Selos do cartão no Guia (no máximo 2). Só promoções que a loja já aplica sozinha no pedido, valendo AGORA:
// 1º Oferta do dia em algum produto · 2º entrega grátis acima de um valor (se entrega no endereço) · 3º cartão fidelidade.
// Cupom com código ainda não existe: nada de selo de cupom (não prometer o que o pedido não aplica).
function guiaPromos(l, item, comOferta, agora) {
  const promos = [];
  const reais = (c) => (c % 100 ? `R$ ${(c / 100).toFixed(2).replace('.', ',')}` : `R$ ${c / 100}`);
  if (comOferta.some(p => ofertaDoDia(p, l, agora))) promos.push({ rotulo: 'Ofertas hoje', tipo: 'oferta' });
  const f = l.frete || {};
  const gratisAcima = Number(f.gratisAcimaCentavos) || 0;
  const entregaAqui = !item.soRetirada && (item.entrega === undefined || (item.entrega === 'ok' && Number(item.freteCentavos) > 0));
  if (gratisAcima > 0 && f.modo !== 'gratis' && entregaAqui) promos.push({ rotulo: `Grátis acima ${reais(gratisAcima)}`.slice(0, 22), tipo: 'frete' });
  if (l.fidelidade && l.fidelidade.ativo) promos.push({ rotulo: 'Cartão fidelidade', tipo: 'fidelidade' });
  return promos.slice(0, 2);
}

async function guiaDeLojas(request, env, url) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível no momento.', 503);
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');

    // Lojista liga/desliga a loja no guia (só o dono)
    if (request.method === 'POST') {
      let corpo;
      try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
      if (corpo.acao !== 'config') throw new ErroPedido('Ação inválida.');
      const lojaId = String(corpo.lojaId || '');
      const { fs } = await usuarioDaEquipe(request, env, lojaId, ['dono']);
      const categoria = GUIA_CATEGORIAS.includes(corpo.categoria) ? corpo.categoria : 'outros';
      const guia = { aparecer: corpo.aparecer === true, categoria, produtosNaBusca: corpo.produtosNaBusca !== false, atualizadoEm: new Date() };
      await fs.atualizar(`lojas/${lojaId}`, { guia });
      guiaCache = { lista: null, expira: 0 };
      guiaCacheTodas = { lista: null, expira: 0 };
      return jsonResponse({ ok: true, guia: { aparecer: guia.aparecer, categoria, produtosNaBusca: guia.produtosNaBusca } });
    }
    if (request.method !== 'GET') throw new ErroPedido('Rota de API não encontrada', 404);

    const cfg = await configSaasPublica(env);
    let ehMaster = false;
    if (token) {
      try {
        const u = await verificarTokenFirebase(token, conta.project_id);
        const masters = String(env.MASTER_UIDS || '').split(',').map(x => x.trim()).filter(Boolean);
        ehMaster = masters.includes(u.sub);
      } catch (_) {}
    }
    const todas = url.searchParams.get('todas') === '1';
    if (todas && !ehMaster) return jsonResponse({ lancado: cfg.guiaLancado === true, lojas: [] });
    const liberado = cfg.guiaLancado === true || ehMaster;
    if (!liberado) return jsonResponse({ lancado: false, lojas: [] });

    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!dentroDoLimite(`guia:${ip}`, 120)) throw new ErroPedido('Muitas consultas. Aguarde alguns minutos.', 429);
    const lat = Number(url.searchParams.get('lat')), lng = Number(url.searchParams.get('lng'));
    const destino = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng) ? { lat, lng } : null;
    const fs = await firestore(env);
    const base = await guiaListaBase(fs, todas);
    const agora = new Date();
    const lojas = base.map(({ loja: l, estado, slug, produtos, comOferta }) => {
      const sit = situacaoLoja(l, estado, agora);
      const qtd = Number(l.avaliacoesQtd) || 0;
      const item = {
        slug,
        nome: String(l.nome || slug).slice(0, 60),
        descricao: l.descricao ? String(l.descricao).slice(0, 120) : null,
        categoria: l.guia && GUIA_CATEGORIAS.includes(l.guia.categoria) ? l.guia.categoria : (todas ? null : 'outros'),
        cor: /^#[0-9a-f]{6}$/i.test(l.corPrimaria || '') ? l.corPrimaria : '#ea1d2c',
        logoUrl: typeof l.logoUrl === 'string' && /^https:\/\/\S+$/i.test(l.logoUrl) ? l.logoUrl : null,
        tempoEstimado: l.tempoEstimado ? String(l.tempoEstimado).slice(0, 20) : null,
        aberta: sit.aberta === true,
        situacao: sit.texto,
        nota: qtd >= 3 ? Math.round((Number(l.avaliacoesSoma) || 0) / qtd * 10) / 10 : null,
        avaliacoes: qtd >= 3 ? qtd : 0,
        soRetirada: modoOperacaoAtual(l) === 'retirada',
        ...(l.modoPadrao === 'retirada' ? { semEntrega: true } : {}),
        produtos
      };
      if (todas) {
        Object.assign(item, { real: true, ramo: l.ramo ? String(l.ramo).slice(0, 40) : null, noGuia: !(l.guia && l.guia.aparecer === true), inativa: !statusAssinatura(l).ativa, demo: l.demo === true });
      }
      // Simulação sem endereço: taxa de exemplo como se o cliente estivesse a ~1 km da loja
      const alvo = destino || (todas && coordsValidas(l.localizacao) ? { lat: l.localizacao.lat + 0.009, lng: l.localizacao.lng } : null);
      if (todas && !destino && alvo) item.freteExemplo = true;
      if (alvo) {
        const destino = alvo;
        const f = calcularFrete(l, destino, agora, 0);
        if (f.configurado && !f.precisaLocal && !f.semLoja) {
          item.distanciaKm = f.distanciaKm ?? null;
          item.entrega = f.fora ? 'fora' : f.bloqueado ? 'bloqueado' : 'ok';
          if (!f.fora && !f.bloqueado) item.freteCentavos = Number(f.freteCentavos) || 0;
        } else if (coordsValidas(l.localizacao)) {
          item.distanciaKm = Math.round(distanciaRetaKm(l.localizacao, destino) * FATOR_RUAS * 10) / 10;
        }
      }
      item.promos = guiaPromos(l, item, comOferta || [], agora);
      return item;
    });
    return jsonResponse({ lancado: cfg.guiaLancado === true, categorias: GUIA_CATEGORIAS, lojas });
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('guiaDeLojas', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível carregar agora.' }, 500);
  }
}

// =====================================================================
// PAINEL MASTER: só para os logins listados em MASTER_UIDS (variável do Worker)
// =====================================================================
async function painelMaster(request, env) {
  try {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ErroPedido('Indisponível no momento.', 503);
    const conta = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let usuario;
    try { usuario = await verificarTokenFirebase(token, conta.project_id); }
    catch (_) { throw new ErroPedido('Sessão inválida. Entre de novo.', 401); }
    const masters = String(env.MASTER_UIDS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!masters.includes(usuario.sub)) throw new ErroPedido('Acesso restrito ao administrador.', 403);

    let corpo;
    try { corpo = await request.json(); } catch (_) { throw new ErroPedido('Dados inválidos.'); }
    // Só confere se a conta é Master (a página inicial usa para levar ao painel certo depois do login)
    if (corpo.acao === 'souMaster') return jsonResponse({ ok: true });
    const fs = await firestore(env);

    if (corpo.acao === 'listar') {
      const lojas = (await fs.listar('lojas')).map(l => ({
        id: l.id, nome: l.nome || l.id, slug: l.slug || null, plano: l.plano || null, demo: l.demo === true, ramo: l.ramo || null,
        trialAte: l.trialAte || null, pagoAte: l.pagoAte || null, planoPendente: l.planoPendente || null, planoPendenteEm: l.planoPendenteEm || null, criadoEm: l.criadoEm || null,
        whatsapp: l.whatsapp || null, origemParceiro: l.origemParceiro || null, limitesExtra: l.limites || null, recursos: l.recursos || null
      }));
      // Lojas antigas sem "slug" gravado: busca no índice de endereços
      if (lojas.some(l => !l.slug)) {
        const slugs = await fs.listar('slugs');
        lojas.forEach(l => { if (!l.slug) { const s = slugs.find(x => x.lojaId === l.id); if (s) l.slug = s.id; } });
      }
      lojas.sort((a, b) => String(b.criadoEm || '').localeCompare(String(a.criadoEm || '')));
      return jsonResponse({ lojas });
    }

    // 🆘 Suporte remoto (só ver)
    // Sessões abertas por este Master (para voltar a uma loja)
    if (corpo.acao === 'suportes') {
      const agora = Date.now();
      const ativos = (await fs.listar('suporte')).filter(x => Number(x.ateMs) > agora && x.masterUid === usuario.sub).map(x => ({ lojaId: x.id, ateMs: Number(x.ateMs), modo: x.modo === 'ver' ? 'ver' : 'mexer' }));
      return jsonResponse({ ativos });
    }
    // O Master digita o código que o dono está vendo (muda a cada 60 s). Acertou: a sessão começa.
    if (corpo.acao === 'suporteEntrar') {
      const codigo = String(corpo.codigo || '').replace(/\D/g, '');
      if (codigo.length !== 6) throw new ErroPedido('Digite os 6 números que aparecem na tela do cliente.');
      if (!dentroDoLimite(`supcod:${usuario.sub}`, 10)) throw new ErroPedido('Muitas tentativas erradas. Aguarde 10 minutos.', 429);
      const agora = Date.now();
      const alvo = (await fs.listar('suporte')).find(x => x.codigo && String(x.codigo) === codigo && Number(x.codigoAteMs) > agora);
      if (!alvo) throw new ErroPedido('Código errado ou vencido. Peça o número que está aparecendo agora (ele muda a cada 60 segundos).', 403);
      const lojaId = alvo.id;
      const minutos = [30, 60, 120].includes(Number(alvo.duracaoMin)) ? Number(alvo.duracaoMin) : 60;
      let modo = alvo.modoPedido === 'ver' ? 'ver' : 'mexer';
      const ateMs = agora + minutos * 60000;
      const acessos = Array.isArray(alvo.acessos) ? alvo.acessos : [];
      const { id: _id, ...resto } = alvo;
      // Quem já é da equipe desta loja de verdade não precisa (nem pode) de acesso temporário
      const jaMembro = await fs.ler(`lojas/${lojaId}/equipe/${usuario.sub}`);
      if (modo === 'mexer' && jaMembro && jaMembro.suporte !== true) throw new ErroPedido('Você já é da equipe desta loja: abra o painel dela normalmente.', 409);
      // Sessão anterior de outro Master ainda com acesso: tira antes
      if (resto.modo === 'mexer' && resto.masterUid && resto.masterUid !== usuario.sub) { try { await acessoSuporte(fs, lojaId, resto.masterUid, 0); } catch (_) {} }
      await fs.gravarJuntos([{ caminho: `suporte/${lojaId}`, dados: { ...resto, codigo: null, codigoAteMs: 0, modo, ateMs, masterUid: usuario.sub, masterOnlineMs: agora, masterAba: 'resumo', masterOnde: modo === 'mexer' ? 'Entrando no painel' : null, telas: [], acessoLimpo: false, acessos: [...acessos, { emMs: agora }].slice(-20) } }]);
      if (modo === 'mexer') await acessoSuporte(fs, lojaId, usuario.sub, ateMs);
      try { await gravarLogPdv(fs, lojaId, { acao: 'SUPORTE', operadorId: usuario.sub, operadorNome: NOME_SUPORTE, papel: 'suporte', detalhes: { evento: 'suporte_entrou', minutos, modo, somenteVer: modo === 'ver' } }); } catch (e) { console.error('log suporte', e && e.message); }
      const loja = await fs.ler(`lojas/${lojaId}`);
      return jsonResponse({ ok: true, lojaId, nome: (loja && loja.nome) || lojaId, slug: (loja && loja.slug) || null, modo, ateMs });
    }
    const sessaoSuporte = async (lojaId) => {
      if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
      const sup = await fs.ler(`suporte/${lojaId}`);
      if (!sup || !(Number(sup.ateMs) > Date.now()) || sup.masterUid !== usuario.sub) throw new ErroPedido('A sessão de suporte desta loja acabou ou foi cortada pelo dono. Peça um código novo.', 403);
      return sup;
    };
    if (corpo.acao === 'suporteVer') {
      const lojaId = String(corpo.lojaId || '');
      const sup = await sessaoSuporte(lojaId);
      await fs.atualizar(`suporte/${lojaId}`, { masterOnlineMs: Date.now(), masterAba: ABAS_SUPORTE[corpo.aba] ? corpo.aba : (sup.masterAba || 'resumo') });
      return jsonResponse({ ok: true, ateMs: Number(sup.ateMs), ...(await dadosSuporte(fs, lojaId)) });
    }
    // "Estou aqui": a cada ~15 s e ao trocar de aba (o dono vê online e onde o suporte está olhando)
    if (corpo.acao === 'suportePresenca') {
      const lojaId = String(corpo.lojaId || '');
      const sup = await sessaoSuporte(lojaId);
      const saiu = corpo.saiu === true;
      await fs.atualizar(`suporte/${lojaId}`, { masterOnlineMs: saiu ? 0 : Date.now(), masterAba: ABAS_SUPORTE[corpo.aba] ? corpo.aba : (sup.masterAba || 'resumo'), masterOnde: null });
      return jsonResponse({ ok: true, ateMs: Number(sup.ateMs) });
    }
    if (corpo.acao === 'suporteSair') {
      const lojaId = String(corpo.lojaId || '');
      const sup = await sessaoSuporte(lojaId);
      await fs.atualizar(`suporte/${lojaId}`, { ateMs: 0, masterOnlineMs: 0, masterAba: null, masterOnde: null });
      await fimSuporte(fs, lojaId, sup, { operadorId: usuario.sub, operadorNome: NOME_SUPORTE, papel: 'suporte' }, 'suporte_saiu');
      return jsonResponse({ ok: true, ateMs: Number(sup.ateMs) });
    }

    if (corpo.acao === 'estatisticas') {
      const ids = (Array.isArray(corpo.lojaIds) ? corpo.lojaIds : []).filter(id => /^[A-Za-z0-9_-]{2,60}$/.test(id)).slice(0, 10);
      const estatisticas = {};
      await Promise.all(ids.map(async (id) => {
        // Cada parte falha sozinha e a loja SEMPRE volta na resposta (v306):
        // antes, um erro em qualquer consulta omitia a loja inteira e o cartão
        // ficava em "…" para sempre, sem aviso. Agora a tela mostra o que veio,
        // "—" no que falhou e botão de tentar de novo. A falha vai NOMEADA
        // (qual parte e o motivo simples), não só um aviso genérico (v307).
        const loja = await fs.ler(`lojas/${id}`).catch(() => null);
        const [r, ultimo, turno] = await Promise.allSettled([fs.resumoPedidos(id, loja), fs.ultimoPedido(id), fs.ultimoTurno(id)]);
        const falhas = [], falhasDetalhe = [];
        const anotar = (parte, res) => {
          if (res.status !== 'rejected') return;
          falhas.push(parte);
          falhasDetalhe.push({ parte, motivo: motivoFalhaBanco(res.reason) });
          console.error('estatisticas', parte, id, res.reason && res.reason.message);
        };
        anotar('pedidos', r); anotar('ultimoPedido', ultimo); anotar('caixa', turno);
        estatisticas[id] = {
          pedidos7d: r.status === 'fulfilled' ? r.value.pedidos : null,
          total7dCentavos: r.status === 'fulfilled' ? r.value.totalCentavos : null,
          ...(r.status === 'fulfilled' && r.value.parcial ? { parcial: true } : {}),
          // ultimoPedido: null = nunca teve pedido; ausente = não deu para ler agora
          ...(ultimo.status === 'fulfilled' ? { ultimoPedido: ultimo.value } : {}),
          // caixa: null = nunca abriu caixa (só delivery); ausente = não deu para ler agora
          ...(turno.status === 'fulfilled' ? { caixa: turno.value } : {}),
          ...(falhas.length ? { falhas, falhasDetalhe } : {}),
          ...(falhas.length === 3 ? { erro: true } : {})
        };
      }));
      return jsonResponse({ estatisticas });
    }

    if (corpo.acao === 'plano') {
      const lojaId = String(corpo.lojaId || '');
      if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
      const plano = ['teste', 'essencial', 'pro', 'bloqueada'].includes(corpo.plano) ? corpo.plano : null;
      if (!plano) throw new ErroPedido('Plano inválido.');
      const dias = Math.min(366, Math.max(0, Number(corpo.dias) || 0));
      const loja = await fs.ler(`lojas/${lojaId}`);
      if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
      const agora = Date.now();
      const dados = { plano };
      // Bloqueio manual: guarda o plano de antes, para o botão "Desbloquear" devolver a loja como estava
      if (plano === 'bloqueada' && loja.plano !== 'bloqueada') { dados.planoAntesDoBloqueio = loja.plano || null; dados.bloqueadaEm = new Date(); }
      if (plano !== 'bloqueada') { dados.planoAntesDoBloqueio = null; dados.bloqueadaEm = null; }
      if (plano === 'teste') {
        // soma a partir do fim atual do teste (se ainda vale) ou de agora; troca agendada some
        const base = Math.max(agora, emMs(loja.trialAte) || 0);
        dados.trialAte = new Date(base + (dias || 7) * DIA_MS);
        dados.planoPendente = null; dados.planoPendenteEm = null;
      } else if ((plano === 'essencial' || plano === 'pro') && corpo.manterData && emMs(loja.pagoAte)) {
        // Trocar Essencial ⇄ Pro sem mexer no vencimento, valendo já (decisão do Master, com aviso na tela)
        dados.planoPendente = null; dados.planoPendenteEm = null;
      } else if (plano === 'essencial' || plano === 'pro') {
        // Mesma conta do pagamento online: soma ao que falta (inclusive dias de teste grátis) e
        // downgrade Pro→Essencial só vale no próximo ciclo, sem cortar o período já pago.
        const calc = calcularPagamentoAssinatura(loja, plano, agora, dias || 30);
        dados.plano = calc.plano; dados.pagoAte = calc.pagoAte;
        dados.planoPendente = calc.planoPendente; dados.planoPendenteEm = calc.planoPendenteEm;
      }
      await fs.atualizar(`lojas/${lojaId}`, dados);
      cacheLojas.clear();
      try { await aplicarLimites(fs, lojaId, { ...loja, ...dados }); } catch (err) { console.error('limites', err && err.message); }
      return jsonResponse({ ok: true, loja: { plano: dados.plano, planoPendente: dados.planoPendente || null, planoPendenteEm: dados.planoPendenteEm ? dados.planoPendenteEm.toISOString() : null, trialAte: dados.trialAte ? dados.trialAte.toISOString() : loja.trialAte || null, pagoAte: dados.pagoAte ? dados.pagoAte.toISOString() : loja.pagoAte || null } });
    }

    // Limites da loja (funcionários, motoboys, caixas). Campo vazio = o padrão do plano.
    if (corpo.acao === 'limites') {
      const lojaId = String(corpo.lojaId || '');
      if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
      const loja = await fs.ler(`lojas/${lojaId}`);
      if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
      const limites = {};
      for (const k of ['equipe', 'motoboys', 'caixas']) {
        const v = corpo.limites && corpo.limites[k];
        if (v === null || v === undefined || v === '') continue;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0 || n > 99) throw new ErroPedido('Use números de 0 a 99.');
        limites[k] = n;
      }
      await fs.atualizar(`lojas/${lojaId}`, { limites: Object.keys(limites).length ? limites : null });
      cacheLojas.clear();
      const r = await aplicarLimites(fs, lojaId, { ...loja, limites });
      return jsonResponse({ ok: true, limitesExtra: Object.keys(limites).length ? limites : null, ...r });
    }

    // 🎛 Recursos da loja: o que está em uso agora (para avisar antes de desligar)
    if (corpo.acao === 'recursosUso' || corpo.acao === 'recursos') {
      const lojaId = String(corpo.lojaId || '');
      if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
      const loja = await fs.ler(`lojas/${lojaId}`);
      if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
      const [mesas, equipe] = await Promise.all([fs.listar(`lojas/${lojaId}/mesas`).catch(() => []), fs.listar(`lojas/${lojaId}/equipe`).catch(() => [])]);
      const fr = loja.frete || {};
      const uso = {
        mesasAbertas: mesas.filter(m => m.status && m.status !== 'livre').length,
        salaoLigado: Boolean(loja.salao && loja.salao.ativo),
        cozinha: equipe.filter(x => x.papel === 'cozinha').length,
        freteKm: Boolean(loja.frete) && ['distancia', 'faixas'].includes(fr.modo || 'distancia'),
        areas: Array.isArray(fr.areas) ? fr.areas.length : 0
      };
      if (corpo.acao === 'recursosUso') return jsonResponse({ recursos: loja.recursos || null, uso });
      const novos = {};
      for (const k of RECURSOS) {
        const v = corpo.recursos && corpo.recursos[k];
        if (v === 'on' || v === 'off') novos[k] = v;
        else if (v !== undefined && v !== null && v !== 'padrao') throw new ErroPedido('Valor inválido.');
      }
      // Dinheiro primeiro: não desliga as mesas com conta aberta (o caixa ficaria sem como receber)
      if (recursoLiberado(loja, 'mesas') && !recursoLiberado({ ...loja, recursos: novos }, 'mesas') && uso.mesasAbertas) {
        throw new ErroPedido(`A loja tem ${uso.mesasAbertas} mesa(s) com conta aberta. Peça para fechar as contas e tente de novo.`, 409);
      }
      const recursos = Object.keys(novos).length ? novos : null;
      await fs.atualizar(`lojas/${lojaId}`, { recursos });
      cacheLojas.clear();
      return jsonResponse({ ok: true, recursos, uso });
    }

    // Desbloquear: a loja volta para o plano que tinha antes do bloqueio (com as mesmas datas de vencimento)
    if (corpo.acao === 'desbloquear') {
      const lojaId = String(corpo.lojaId || '');
      if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
      const loja = await fs.ler(`lojas/${lojaId}`);
      if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
      if (loja.plano !== 'bloqueada') return jsonResponse({ ok: true, loja: { plano: loja.plano || null, trialAte: loja.trialAte || null, pagoAte: loja.pagoAte || null } });
      let anterior = ['teste', 'essencial', 'pro'].includes(loja.planoAntesDoBloqueio) ? loja.planoAntesDoBloqueio : null;
      // Bloqueadas antes deste botão existir: deduz pelo que a loja tinha (pagamento > teste > sem plano)
      if (!anterior && !loja.planoAntesDoBloqueio) anterior = loja.pagoAte ? 'essencial' : loja.trialAte ? 'teste' : null;
      await fs.atualizar(`lojas/${lojaId}`, { plano: anterior, planoAntesDoBloqueio: null, bloqueadaEm: null });
      cacheLojas.clear();
      try { await aplicarLimites(fs, lojaId, { ...loja, plano: anterior }); } catch (err) { console.error('limites', err && err.message); }
      return jsonResponse({ ok: true, loja: { plano: anterior, trialAte: loja.trialAte || null, pagoAte: loja.pagoAte || null } });
    }

    if (corpo.acao === 'eu') return jsonResponse({ ok: true }); // usado pelo simulador de rota (/demo)

    // Fotos dos modelos (Unsplash, chave no secret UNSPLASH_ACCESS_KEY). Guardadas em config/fotosModelos.
    if (corpo.acao === 'lerFotos') {
      const doc = await fs.ler('config/fotosModelos');
      return jsonResponse({ temChave: Boolean(env.UNSPLASH_ACCESS_KEY), fotos: (doc && doc.fotos) || {} });
    }
    if (corpo.acao === 'buscarFotos') {
      if (!env.UNSPLASH_ACCESS_KEY) throw new ErroPedido('Falta a chave do Unsplash no Cloudflare (UNSPLASH_ACCESS_KEY).', 400);
      const termos = (Array.isArray(corpo.termos) ? corpo.termos : []).map(t => String(t).toLowerCase().replace(/[^a-z0-9 ]/g, '').trim().slice(0, 60)).filter(Boolean).slice(0, 40);
      const atual = (await fs.ler('config/fotosModelos')) || {};
      const fotos = atual.fotos || {};
      let feitas = 0, limite = false, erro = null;
      for (const termo of termos) {
        if (fotos[termo]) continue;
        const r = await fetch(`https://api.unsplash.com/search/photos?query=${encodeURIComponent(termo)}&per_page=3&orientation=squarish&content_filter=high`, {
          headers: { Authorization: `Client-ID ${env.UNSPLASH_ACCESS_KEY}`, 'Accept-Version': 'v1' }
        });
        if (r.status === 401) { erro = 'A chave do Unsplash foi recusada. Confira se colou a "Chave de acesso" (Access Key).'; break; }
        if (r.status === 403 || r.status === 429) { limite = true; break; }
        if (!r.ok) continue;
        const d = await r.json();
        const f = d.results && d.results[0];
        if (f && f.urls && f.urls.raw) {
          fotos[termo] = { raw: f.urls.raw, autor: (f.user && f.user.name) || '', link: (f.user && f.user.links && f.user.links.html) || '', download: (f.links && f.links.download_location) || '' };
          feitas++;
        } else fotos[termo] = { raw: '', vazio: true };
        if (r.headers.get('X-Ratelimit-Remaining') === '0') { limite = true; break; }
      }
      if (feitas || termos.length) await fs.gravarJuntos([{ caminho: 'config/fotosModelos', dados: { fotos, atualizadoEm: new Date() } }]);
      if (erro) throw new ErroPedido(erro, 400);
      return jsonResponse({ ok: true, feitas, limite, total: Object.values(fotos).filter(x => x.raw).length });
    }

    // "Vitrine pronta": o Master cria a loja do cliente ANTES da visita, com o visual do ramo.
    // O Master fica como dono provisório (pode montar cardápio, logo, cores) até transferir.
    if (corpo.acao === 'criarLojaDemo') {
      const nome = String(corpo.nome || '').trim().slice(0, 60);
      const slug = String(corpo.slug || '').toLowerCase();
      const whatsapp = String(corpo.whatsapp || '').replace(/\D/g, '').slice(0, 13);
      const cor = /^#[0-9a-f]{6}$/i.test(corpo.cor || '') ? corpo.cor : '#ea1d2c';
      const ramo = String(corpo.ramo || '').replace(/[^a-z]/g, '').slice(0, 20) || null;
      if (nome.length < 2) throw new ErroPedido('Informe o nome da loja.');
      if (!/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/.test(slug) || SLUGS_RESERVADOS.has(slug)) throw new ErroPedido('Endereço inválido ou reservado. Use letras, números e traço.');
      if (await fs.ler(`slugs/${slug}`)) throw new ErroPedido('Esse endereço já está em uso. Escolha outro.', 409);
      const lojaId = 'l_' + [...crypto.getRandomValues(new Uint8Array(10))].map(b => b.toString(16).padStart(2, '0')).join('');
      const ok = await fs.gravarJuntos([
        { caminho: `slugs/${slug}`, dados: { lojaId, ativo: true }, novo: true },
        { caminho: `lojas/${lojaId}`, novo: true, horaServidor: ['criadoEm'], dados: {
          nome, slug, donoUid: usuario.sub, whatsapp: whatsapp || null, corPrimaria: cor,
          tempoEstimado: String(corpo.tempo || '30-45 min').slice(0, 20),
          descricao: String(corpo.descricao || '').slice(0, 160) || null,
          layoutVitrine: corpo.layout === 'varejo' ? 'varejo' : 'gastronomia',
          ramo, demo: true, ativo: true, plano: 'teste', trialAte: new Date(Date.now() + 30 * DIA_MS), origemParceiro: 'master',
          bannerUrl: /^https:\/\/images\.unsplash\.com\/\S+$/.test(corpo.bannerUrl || '') ? corpo.bannerUrl : null,
          logoUrl: /^https:\/\/images\.unsplash\.com\/\S+$/.test(corpo.logoUrl || '') ? corpo.logoUrl : null
        } },
        { caminho: `lojas/${lojaId}/equipe/${usuario.sub}`, dados: { papel: 'dono', nome: 'Master (demonstração)', email: usuario.email || null } }
      ]);
      if (!ok) throw new ErroPedido('Esse endereço acabou de ser usado. Escolha outro.', 409);
      // Regra do Unsplash: avisar quando uma foto é usada (endpoint de "download")
      if (env.UNSPLASH_ACCESS_KEY && Array.isArray(corpo.downloads)) {
        const urls = [...new Set(corpo.downloads.map(String))].filter(u => /^https:\/\/api\.unsplash\.com\/photos\/[A-Za-z0-9_-]+\/download(\?\S*)?$/.test(u)).slice(0, 30);
        await Promise.all(urls.map(u => fetch(u, { headers: { Authorization: `Client-ID ${env.UNSPLASH_ACCESS_KEY}` } }).catch(() => null)));
      }
      return jsonResponse({ ok: true, lojaId, slug });
    }

    // Coloca capa e logo (fotos do Unsplash) numa loja de demonstração que já existe
    if (corpo.acao === 'fotosLojaDemo') {
      const lojaId = String(corpo.lojaId || '');
      if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
      const loja = await fs.ler(`lojas/${lojaId}`);
      if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
      if (!loja.demo) throw new ErroPedido('Só dá para colocar as fotos de exemplo em lojas de demonstração.');
      const unsplash = (u) => /^https:\/\/images\.unsplash\.com\/\S+$/.test(u || '');
      const mudar = {};
      if (unsplash(corpo.bannerUrl) && (!loja.bannerUrl || unsplash(loja.bannerUrl))) mudar.bannerUrl = corpo.bannerUrl;
      if (unsplash(corpo.logoUrl) && (!loja.logoUrl || unsplash(loja.logoUrl))) mudar.logoUrl = corpo.logoUrl;
      if (Object.keys(mudar).length) await fs.atualizar(`lojas/${lojaId}`, mudar);
      if (env.UNSPLASH_ACCESS_KEY && Array.isArray(corpo.downloads)) {
        const urls = [...new Set(corpo.downloads.map(String))].filter(u => /^https:\/\/api\.unsplash\.com\/photos\/[A-Za-z0-9_-]+\/download(\?\S*)?$/.test(u)).slice(0, 30);
        await Promise.all(urls.map(u => fetch(u, { headers: { Authorization: `Client-ID ${env.UNSPLASH_ACCESS_KEY}` } }).catch(() => null)));
      }
      cacheLojas.clear();
      return jsonResponse({ ok: true, capa: Boolean(mudar.bannerUrl), logo: Boolean(mudar.logoUrl) });
    }

    // Exclui uma loja de vez: cardápio, pedidos, equipe, endereço e fotos. Não tem volta.
    // Para confirmar, o Master digita o endereço (slug) da loja.
    if (corpo.acao === 'excluirLoja') {
      const lojaId = String(corpo.lojaId || '');
      if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
      const loja = await fs.ler(`lojas/${lojaId}`);
      if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
      let slug = loja.slug || null;
      if (!slug) { const s = (await fs.listar('slugs')).find(x => x.lojaId === lojaId); if (s) slug = s.id; }
      const confirmar = String(corpo.confirmar || '').trim().toLowerCase();
      if (confirmar !== String(slug || loja.nome || '').toLowerCase()) throw new ErroPedido('Confirmação não confere. Digite exatamente o endereço da loja.');
      // TUDO o que está dentro da loja (todas as pastas, também as que surgirem no futuro e as de dentro dos pedidos).
      // Os logins (e-mail e senha) NÃO são apagados. Loja muito grande: apaga em partes (o dono aperta de novo).
      const { caminhos, completo } = await caminhosDaLoja(fs, lojaId, EXCLUIR_MAX_DOCS);
      const pessoas = new Set();
      for (const c of caminhos) { const m = /^lojas\/[^/]+\/(equipe|entregadores)\/([^/]+)$/.exec(c); if (m) pessoas.add(m[2]); }
      if (loja.donoUid) pessoas.add(String(loja.donoUid));
      // Login (e-mail e senha) de quem trabalhava SÓ nesta loja também é apagado (pedido do dono, 19/12/2026).
      // Nunca o do Master nem o de quem está em outra loja. A lista fica guardada na loja, porque a equipe
      // pode ser apagada numa parte e os logins só saem na última (loja grande apaga em partes).
      const masters = new Set(String(env.MASTER_UIDS || '').split(',').map(x => x.trim()).filter(Boolean));
      const logins = new Set(Array.isArray(loja.loginsParaApagar) ? loja.loginsParaApagar : []);
      // Perfil de quem trabalhava só nesta loja deixa de apontar para ela
      for (const uid of pessoas) {
        if (uid === usuario.sub || masters.has(uid)) continue;
        const perfil = await fs.ler(`usuarios/${uid}`);
        if (perfil && perfil.lojaId === lojaId) {
          // 🏪 (20/12/2026) Trabalha também em outra loja? O login fica e passa a levar para lá.
          // Se não der para conferir, o login também fica (só o perfil sai; no próximo login ele é refeito).
          const outras = await lojasDaPessoa(fs, uid, null, { semLoja: lojaId }).catch(() => null);
          if (outras && outras.length) { await fs.gravarJuntos([{ caminho: `usuarios/${uid}`, dados: perfilDaLoja(outras[0], perfil), mascara: true }]); continue; }
          caminhos.push(`usuarios/${uid}`);
          if (outras) logins.add(uid);
        }
        else if (!perfil && uid === String(loja.donoUid || '')) {
          const outras = await lojasDaPessoa(fs, uid, null, { semLoja: lojaId }).catch(() => null);
          if (outras && !outras.length) logins.add(uid);
        }
      }
      if (!completo && logins.size) await fs.atualizar(`lojas/${lojaId}`, { loginsParaApagar: [...logins].slice(0, 2000) });
      // Só na última parte: o endereço, o suporte, os avisos ao dono e a própria loja (assim dá para continuar se parar no meio)
      if (completo) {
        if (slug) caminhos.push(`slugs/${slug}`);
        caminhos.push(`suporte/${lojaId}`, `avisosDono/${lojaId}`, `lojas/${lojaId}`);
      }
      // Logins primeiro (se a Google falhar, a loja continua lá e dá para tentar de novo)
      let loginsApagados = 0;
      let loginsMantidos = 0;
      if (completo && logins.size) {
        let lista = [...logins].filter(uid => uid !== usuario.sub && !masters.has(uid));
        // 🛡️ Trava (20/12/2026): login que entra com Google também é a conta de CLIENTE da pessoa (cashback e pedidos
        // em todas as lojas). Esse nunca é apagado: só os de e-mail e senha. Se não der para conferir, não apaga nada.
        const google = await fs.loginsComGoogle(lista);
        loginsMantidos = lista.filter(uid => google.has(uid)).length;
        lista = lista.filter(uid => !google.has(uid));
        const falhas = lista.length ? await fs.apagarLogins(lista) : 0;
        loginsApagados = lista.length - falhas;
      }
      for (let i = 0; i < caminhos.length; i += 450) await fs.apagar(caminhos.slice(i, i + 450));
      if (!completo) return jsonResponse({ ok: true, apagados: caminhos.length, terminou: false });
      // Fotos enviadas pela loja (KV)
      if (env.FOTOS) {
        try {
          let cursor;
          for (let i = 0; i < 10; i++) {
            const lista = await env.FOTOS.list({ prefix: `${lojaId}/`, cursor });
            await Promise.all(lista.keys.map(k => env.FOTOS.delete(k.name)));
            if (lista.list_complete) break;
            cursor = lista.cursor;
          }
        } catch (_) {}
      }
      cacheLojas.clear();
      cachePacote.clear();
      if (slug) {
        try {
          await caches.default.delete(new Request(`https://cache-interno.delivery-pro/loja/${slug}`));
          await caches.default.delete(new Request(`https://cache-interno.delivery-pro/vitrine/${slug}`));
        } catch (_) {}
      }
      return jsonResponse({ ok: true, apagados: caminhos.length, terminou: true, loginsApagados, loginsMantidos });
    }

    // Entrega a loja de demonstração ao cliente: cria (ou usa) o login dele, passa a ser o dono
    // e o teste grátis (DIAS_TESTE dias) começa agora. O Master sai da equipe da loja.
    if (corpo.acao === 'transferirLoja') {
      const lojaId = String(corpo.lojaId || '');
      if (!/^[A-Za-z0-9_-]{2,60}$/.test(lojaId)) throw new ErroPedido('Loja inválida.');
      const email = String(corpo.email || '').trim().toLowerCase();
      const nomeDono = String(corpo.nomeDono || '').trim().slice(0, 60) || 'Dono';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErroPedido('E-mail do cliente inválido.');
      const loja = await fs.ler(`lojas/${lojaId}`);
      if (!loja) throw new ErroPedido('Loja não encontrada.', 404);
      if (!loja.demo) throw new ErroPedido('Esta loja já pertence a um cliente.');
      let uid = await fs.buscarLoginPorEmail(email);
      let senhaProvisoria = null;
      if (!uid) {
        const letras = 'abcdefghjkmnpqrstuvwxyz23456789';
        senhaProvisoria = [...crypto.getRandomValues(new Uint8Array(8))].map(b => letras[b % letras.length]).join('');
        uid = await fs.criarLogin(email, senhaProvisoria, nomeDono);
        if (!uid) throw new ErroPedido('Não foi possível criar o login. Tente de novo.');
      }
      if (uid === usuario.sub) throw new ErroPedido('Use o e-mail do cliente, não o seu.');
      const perfil = await fs.ler(`usuarios/${uid}`);
      const itens = [
        { caminho: `lojas/${lojaId}/equipe/${uid}`, dados: { papel: 'dono', nome: nomeDono, email } }
      ];
      // Perfil do cliente aponta para esta loja (se ele ainda não tiver outra)
      if (!perfil || !perfil.lojaId) itens.push({ caminho: `usuarios/${uid}`, horaServidor: ['criadoEm'], dados: { nome: nomeDono, email, lojaId, slug: loja.slug || null, roles: ['balcao', 'cliente'] } });
      await fs.gravarJuntos(itens);
      await fs.atualizar(`lojas/${lojaId}`, { donoUid: uid, demo: false, plano: 'teste', trialAte: new Date(Date.now() + DIAS_TESTE * DIA_MS), transferidaEm: new Date() });
      if (usuario.sub !== uid) await fs.apagar([`lojas/${lojaId}/equipe/${usuario.sub}`]);
      cacheLojas.clear();
      return jsonResponse({ ok: true, email, senhaProvisoria, jaTinhaLogin: !senhaProvisoria, slug: loja.slug || null });
    }

    // Mercado Pago do DONO do SaaS (recebe as mensalidades das lojas)
    if (corpo.acao === 'mpStatus') {
      const seg = await fs.ler('config/mercadopago');
      return jsonResponse({ conectado: Boolean(seg && seg.token), conta: (seg && seg.conta) || null });
    }
    if (corpo.acao === 'mpDesligar') {
      await fs.apagar(['config/mercadopago']);
      configSaasCache = { dados: null, expira: 0 };
      return jsonResponse({ ok: true });
    }
    if (corpo.acao === 'mpSalvar') {
      if (!env.MP_CHAVE) throw new ErroPedido('Indisponível no momento.', 503);
      const { token, conta, mpUserId } = await validarTokenMP(corpo.token);
      await fs.gravarJuntos([{ caminho: 'config/mercadopago', dados: { token: await cifrarTexto(env, token), conta, mpUserId, atualizadoEm: new Date() } }]);
      configSaasCache = { dados: null, expira: 0 };
      return jsonResponse({ ok: true, conta });
    }
    if (corpo.acao === 'cobrancas') {
      const lista = (await fs.listar('cobrancasSaas')).sort((a, b) => String(b.criadoEm || '').localeCompare(String(a.criadoEm || ''))).slice(0, 50);
      return jsonResponse({ cobrancas: lista.map(c => ({ id: c.id, lojaId: c.lojaId, lojaNome: c.lojaNome || null, plano: c.plano, valorCentavos: c.valorCentavos, status: c.status === 'pendente' && cobrancaSaasExpirada(c) ? 'expirado' : c.status, criadoEm: c.criadoEm || null, pagoEm: c.pagoEm || null })) });
    }

    if (corpo.acao === 'lerConfig') {
      return jsonResponse({ config: (await fs.ler('config/saas')) || {} });
    }

    // Guia de Lojas: liga/desliga para todos os clientes (chave de lançamento)
    if (corpo.acao === 'guiaLancar') {
      await fs.incrementar('config/saas', {}, { guiaLancado: corpo.lancado === true });
      configSaasCache = { dados: null, expira: 0 };
      guiaCache = { lista: null, expira: 0 };
      return jsonResponse({ ok: true, lancado: corpo.lancado === true });
    }

    if (corpo.acao === 'salvarConfig') {
      const c = corpo.config || {};
      const atualCfg = (await fs.ler('config/saas')) || {};
      const inteiro = (v) => (Number.isInteger(v) && v >= 0 && v < 100000000 ? v : 0);
      await fs.gravarJuntos([{ caminho: 'config/saas', dados: {
        whatsappSuporte: String(c.whatsappSuporte || '').replace(/\D/g, '').slice(0, 13) || null,
        precoEssencialCentavos: inteiro(c.precoEssencialCentavos),
        precoProCentavos: inteiro(c.precoProCentavos),
        comissaoMarketplacePct: Math.min(50, Math.max(0, Number(c.comissaoMarketplacePct) || 0)),
        responsavelNome: String(c.responsavelNome || '').trim().slice(0, 100) || null,
        responsavelDoc: String(c.responsavelDoc || '').replace(/[^0-9./-]/g, '').slice(0, 20) || null,
        emailContato: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.emailContato || '').trim()) ? String(c.emailContato).trim().slice(0, 100) : null,
        guiaLancado: atualCfg.guiaLancado === true,
        // Monitor de saúde: dias sem pedido/caixa para 🟡 atenção e 🔴 risco
        ...diasSaude(c.saudeAtencaoDias, c.saudeRiscoDias)
      } }]);
      configSaasCache = { dados: null, expira: 0 };
      return jsonResponse({ ok: true });
    }

    throw new ErroPedido('Ação inválida.');
  } catch (err) {
    if (err instanceof ErroPedido) return jsonResponse({ erro: err.message }, err.status);
    console.error('painelMaster', err && err.stack || err);
    return jsonResponse({ erro: 'Não foi possível concluir agora.' }, 500);
  }
}
