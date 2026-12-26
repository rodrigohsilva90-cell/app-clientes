// Site de vendas do RH Delivery (página inicial, sem loja na URL).
// Preços e WhatsApp vêm da configuração do Master (/api/saas).
import { esc, formatarCentavos } from './config.js';
import { LIMITES_PLANO, DIAS_TESTE, COMPARA_PLANOS } from './plano.js';

const RECURSOS = [
  ['🛍️', 'Cardápio com a sua marca', 'Link próprio e QR Code para Instagram, WhatsApp e mesa. Fotos, tamanhos, adicionais e ofertas do dia.', 'vermelho'],
  ['💠', 'Pix automático', 'O cliente paga pelo Pix e o pedido só chega na loja depois de confirmado. Sem conferir comprovante.', 'verde'],
  ['🔳', 'QR Pix com o valor', 'Cadastre a chave Pix da loja: no caixa, no balcão e na porta do cliente aparece o QR Code já com o valor certo.', 'verde'],
  ['🖥️', 'Caixa (PDV) completo', 'Leitor de código de barras, vários caixas, atalhos de teclado, recibo, pagamento misto e troco calculado.', 'azul'],
  ['📍', 'Frete por distância ou bairro', 'Valor fixo, por km, por faixas ou por bairro, frete grátis acima de um valor e áreas sem entrega no mapa.', 'laranja'],
  ['🧾', 'Balcão e cozinha', 'Painel com alerta sonoro, tela da cozinha sem valores, impressão de comanda e pedido por telefone.', 'vermelho'],
  ['🛵', 'App do motoboy', 'Ele escolhe as entregas, o app monta a melhor rota e o cliente acompanha a moto ao vivo no mapa.', 'azul'],
  ['💬', 'Chat com o entregador', 'Cliente e motoboy conversam pelo app, sem trocar telefone. O chat fecha quando o pedido é entregue.', 'roxo'],
  ['🔔', 'Avisos no celular', 'O cliente recebe aviso quando o pedido sai e quando o motoboy está chegando. Menos ligação para a loja.', 'roxo'],
  ['💰', 'Caixa e acerto', 'Abertura e fechamento, sangria, troco levado pelo motoboy e acerto do fim do dia com recibo, tudo somado.', 'laranja'],
  ['🛡️', 'Proteção antigolpe', 'PIN do dono para cancelar, senha para mexer no Pix, aviso de comprovante falso e histórico de tudo no caixa.', 'verde'],
  ['📦', 'Estoque e varejo', 'Estoque por tamanho e cor, várias fotos e lupa. Serve para roupas, calçados, adega e mercadinho.', 'azul'],
  ['⭐', 'Clientes e fidelidade', 'Ficha de cada cliente, cartão fidelidade automático e avaliação em 1 toque depois da entrega.', 'laranja'],
  ['📊', 'Relatórios', 'Faturamento, mais vendidos, horário de pico e planilha do mês para o contador.', 'roxo'],
  ['🧾', 'CPF na nota', 'O cliente informa CPF ou CNPJ no cardápio ou no caixa, o sistema confere o número e ele sai no pedido e no comprovante. Em breve: emissão da NFC-e (Nota Fiscal Paulista) direto pelo sistema.', 'verde', true],
  ['👥', 'Cada um no seu acesso', 'Dono, balcão, cozinha e motoboy entram com login próprio e só veem o que é da função deles.', 'vermelho'],
  ['📶', 'Funciona sem internet', 'Caiu a internet? O caixa continua vendendo e tudo sobe sozinho quando a conexão voltar.', 'azul']
];

// Abas dos recursos: cada aba mostra só os cartões do assunto (pelo título do cartão)
const ABAS_RECURSOS = [
  ['vender', '🛍️ Vender', ['Cardápio com a sua marca', 'Pix automático', 'QR Pix com o valor', 'Clientes e fidelidade']],
  ['caixa', '🖥️ Caixa', ['Caixa (PDV) completo', 'Balcão e cozinha', 'Caixa e acerto', 'Estoque e varejo', 'Funciona sem internet']],
  ['entrega', '🛵 Entrega', ['Frete por distância ou bairro', 'App do motoboy', 'Chat com o entregador', 'Avisos no celular']],
  ['controle', '🛡️ Controle', ['Proteção antigolpe', 'Relatórios', 'CPF na nota', 'Cada um no seu acesso']]
];
const abaDoRecurso = (titulo) => (ABAS_RECURSOS.find(a => a[2].includes(titulo)) || ABAS_RECURSOS[0])[0];

const NUMEROS = [
  ['0%', 'de comissão por pedido'],
  ['2 min', 'para criar a sua loja'],
  [`${DIAS_TESTE} dias`, 'grátis, sem cartão'],
  ['100%', 'no celular ou no computador']
];

const PASSOS = [
  ['1', 'Crie sua loja', 'Nome, WhatsApp e o que você vende. Leva 2 minutos e não pede cartão.'],
  ['2', 'Monte o cardápio', 'Comece por um modelo pronto do seu ramo ou importe uma planilha. Ajuste preços e fotos.'],
  ['3', 'Divulgue e receba', 'Mande o link para os clientes. Os pedidos chegam no painel com som, já calculados.']
];

const RAMOS = ['🍕 Pizzarias', '🍔 Lanchonetes', '🍱 Restaurantes', '🍰 Docerias', '🍺 Adegas', '💊 Farmácias', '🛒 Mercadinhos', '👕 Roupas', '👟 Calçados'];

const FAQ = [
  ['Preciso de computador?', 'Não. Tudo funciona no celular: o painel da loja, a cozinha, o app do motoboy e o cardápio do cliente. Pode instalar como aplicativo direto pelo navegador.'],
  ['Vocês cobram comissão por pedido?', 'Não. Você paga só a mensalidade do plano. Pode vender 10 ou 10 mil pedidos no mês: o valor é o mesmo.'],
  ['O dinheiro do Pix cai para quem?', 'Direto na conta da sua loja: pelo seu Mercado Pago (Pix automático) ou pela sua chave Pix (QR Code com o valor). O RH Delivery não passa a mão no seu dinheiro.'],
  ['Funciona sem internet?', 'O caixa continua vendendo: a venda fica guardada no aparelho e sobe sozinha quando a internet voltar.'],
  ['Posso usar leitor de código de barras e impressora?', 'Pode. O caixa aceita leitor USB ou Bluetooth e imprime recibo e comanda em impressora térmica (58 mm), inclusive Bluetooth no Android.'],
  ['Funcionário pode cancelar pedido ou mexer no caixa escondido?', 'Não sem você saber. Cancelar e tirar item pedem o PIN do dono ou do supervisor, e tudo fica registrado num histórico que ninguém apaga.'],
  ['Meus motoboys precisam baixar algo?', 'Não. Eles entram pelo link que o app gera no cadastro da equipe, com e-mail e senha.'],
  ['Posso usar com motoboy de aplicativo ou avulso?', 'Pode. Dá para entregar com a sua equipe pelo app, ou mandar o resumo e o mapa para um motoboy avulso pelo WhatsApp.'],
  ['Quantas pessoas posso cadastrar?', `No Essencial: ${LIMITES_PLANO.essencial.equipe} funcionário, ${LIMITES_PLANO.essencial.motoboys} motoboys e ${LIMITES_PLANO.essencial.caixas} caixa. No Pro: ${LIMITES_PLANO.pro.equipe} funcionários, ${LIMITES_PLANO.pro.motoboys} motoboys e ${LIMITES_PLANO.pro.caixas} caixas. O dono não conta. Precisa de mais? Fale com a gente que liberamos um limite maior para a sua loja.`],
  ['Dá para colocar CPF na nota e emitir Nota Fiscal Paulista?', 'O CPF na nota já dá, no plano Pro: você liga a pergunta "CPF ou CNPJ na nota?" e ela aparece no cardápio online e no caixa. O número sai no comprovante e no pedido, para você emitir a nota no sistema fiscal que já usa. A emissão da NFC-e direto pelo RH Delivery chega em breve. Para usar, a loja vai precisar de Inscrição Estadual, certificado digital e o código CSC da Secretaria da Fazenda (o seu contador ajuda). O comprovante do sistema sozinho não é nota fiscal.'],
  ['Posso mudar de plano depois?', 'Pode, quando quiser. Ao mudar, os dias que você já pagou não se perdem: eles são somados ao novo período.'],
  ['E se eu não gostar?', `Você testa grátis por ${DIAS_TESTE} dias, sem cartão. Se não fizer sentido, é só não assinar.`]
];

export async function renderizarSite(root, { abrirCadastro, abrirLogin }) {
  document.body.classList.add('pagina-site');
  root.innerHTML = `
    <div class="st st2">
      <div class="st-hero-fundo">
      <header class="st-topo">
        <span class="st-marca"><img class="logo-rh-ic" src="/marca/icone-rh-64.png" alt="" width="32" height="32" />RH Delivery</span>
        <nav class="st-nav">
          <a href="#recursos">Recursos</a><a href="#planos">Planos</a><a class="st-nav-sim" href="/demo" data-simular>🎬 Simular</a><a href="#duvidas">Dúvidas</a>
          <button class="st-btn-link" type="button" data-entrar>Entrar</button>
          <button class="st-nav-cta" type="button" data-cadastro>Testar grátis</button>
        </nav>
      </header>

      <section class="st-hero">
        <div class="st-hero-texto">
          <span class="st-selo">✔ Sem comissão por pedido</span>
          <h1>Seu delivery próprio, com a sua marca e o <span class="st-destaque">motoboy no mapa ao vivo</span></h1>
          <p>Cardápio online, Pix automático, caixa com leitor de código de barras, cozinha e app do motoboy com rota inteligente. Tudo no celular, por uma mensalidade fixa.</p>
          <div class="st-acoes" id="st-acoes">
            <button class="st-btn" type="button" data-cadastro>🚀 Testar grátis por ${DIAS_TESTE} dias</button>
            <button class="st-btn st-btn-sec" type="button" data-entrar>Já tenho conta · Entrar</button>
          </div>
          <ul class="st-garantias"><li>✔ Sem cartão de crédito</li><li>✔ Pronto em minutos</li><li>✔ Funciona no celular</li></ul>
          <div class="st-hero-ramos">${RAMOS.slice(0, 4).map(r => `<span>${r}</span>`).join('')}<span>+${RAMOS.length - 4} ramos</span></div>
        </div>
        <div class="st-celular" aria-hidden="true">
          <div class="st-tela">
            <div class="st-tela-topo">Pedido #128 · Ana <small>✅ Pago</small></div>
            <div class="st-mapa">
              <span class="st-rua st-rua1"></span><span class="st-rua st-rua2"></span><span class="st-rua st-rua3"></span>
              <span class="st-rota"></span>
              <span class="st-pino-loja">🏪</span><span class="st-pino-moto">🛵</span><span class="st-pino-casa">🏠</span>
            </div>
            <div class="st-tela-status"><strong>🛵 Saiu para entrega</strong><span>Chega em ~12 min · R$ 64,90 no Pix</span><i class="st-tela-barra"><b></b></i></div>
          </div>
          <div class="st-bolha st-bolha1">🔔 Novo pedido! #129</div>
          <div class="st-bolha st-bolha2">💬 "Estou no portão"</div>
        </div>
      </section>
      </div>

      <section class="st-numeros">
        ${NUMEROS.map(([n, t]) => `<div><strong>${n}</strong><span>${t}</span></div>`).join('')}
      </section>

      <section class="st-sec st-compara">
        <h2>Pare de dividir o seu lucro</h2>
        <p class="st-sub">No marketplace, uma parte de cada pedido vai embora em comissão. No seu delivery próprio, ela fica com você.</p>
        <div class="st-duo">
          <div class="st-tabela">
            <div class="st-linha st-cab"><span></span><span>Marketplace</span><span>RH Delivery</span></div>
            <div class="st-linha"><span>Comissão por pedido</span><span class="nao">✕ A cada venda</span><span class="sim">✓ Zero</span></div>
            <div class="st-linha"><span>O cliente é seu</span><span class="nao">✕ Não</span><span class="sim">✓ Com ficha e fidelidade</span></div>
            <div class="st-linha"><span>Sua marca e seu link</span><span class="nao">✕ No meio dos concorrentes</span><span class="sim">✓ Só a sua loja</span></div>
            <div class="st-linha"><span>Dinheiro do Pix</span><span class="nao">✕ Repassado depois</span><span class="sim">✓ Na sua conta na hora</span></div>
          </div>

          <div class="st-calc">
            <h3>💸 Quanto você deixaria de pagar?</h3>
            <div class="st-calc-campos">
              <label>Pedidos por mês<input type="number" min="0" inputmode="numeric" id="st-c-pedidos" value="600"></label>
              <label>Valor médio (R$)<input type="number" min="0" inputmode="decimal" id="st-c-ticket" value="55"></label>
              <label>Comissão hoje (%)<input type="number" min="0" max="50" inputmode="decimal" id="st-c-taxa" value="20"></label>
            </div>
            <div class="st-calc-res" id="st-c-res" aria-live="polite"></div>
            <p class="st-nota">Conta simples: pedidos × valor médio × comissão. Ajuste com os números da sua loja.</p>
          </div>
        </div>
      </section>

      <section class="st-sec" id="recursos">
        <h2>Tudo o que a sua loja precisa, num app só</h2>
        <p class="st-sub">Toque num assunto para ver os recursos.</p>
        <div class="st-abas" role="tablist" aria-label="Assuntos">
          ${ABAS_RECURSOS.map(([id, nome], i) => `<button type="button" role="tab" id="st-aba-${id}" aria-controls="st-painel-${id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-aba="${id}">${nome}</button>`).join('')}
        </div>
        ${ABAS_RECURSOS.map(([id], i) => `
        <div class="st-grade st-grade-aba" role="tabpanel" id="st-painel-${id}" aria-labelledby="st-aba-${id}"${i === 0 ? '' : ' hidden'}>
          ${RECURSOS.filter(r => abaDoRecurso(r[1]) === id).map(([ic, t, d, cor, pro]) => `<div class="st-card"><span class="st-icone st-cor-${cor}">${ic}</span><h3>${t}${pro ? ' <span class="st-tag-pro">Plano Pro</span>' : ''}</h3><p>${d}</p></div>`).join('')}
        </div>`).join('')}
      </section>

      <section class="st-sec st-pdv">
        <div class="st-pdv-tela" aria-hidden="true">
          <div class="st-pdv-barra"><span>Caixa 01 · Turno #05</span><span class="st-pdv-ok">● CAIXA ABERTO</span></div>
          <div class="st-pdv-corpo">
            <div class="st-pdv-itens">
              <div><span>2x Refrigerante 2L</span><strong>R$ 19,00</strong></div>
              <div><span>1x Pão de forma</span><strong>R$ 7,90</strong></div>
              <div><span>3x Água 500ml <small>atacado</small></span><strong>R$ 7,50</strong></div>
              <div class="st-pdv-total"><span>TOTAL</span><strong>R$ 34,40</strong></div>
            </div>
            <div class="st-pdv-pix"><div class="st-pdv-qr"></div><span>Pix<br/><strong>R$ 34,40</strong></span></div>
          </div>
          <div class="st-pdv-teclas"><kbd>F2</kbd> Buscar <kbd>F4</kbd> Pagar <kbd>F8</kbd> Troco motoboy <kbd>F9</kbd> Limpar</div>
        </div>
        <div>
          <span class="st-etiqueta">Para mercadinho, adega, loja de roupas e balcão</span>
          <h2>Caixa de loja de verdade</h2>
          <ul class="st-lista">
            <li>🔫 Bipe o código de barras e o produto entra na hora.</li>
            <li>🔳 Escolheu Pix? O QR Code aparece na tela com o valor certo.</li>
            <li>💵 Pagamento misto (parte no Pix, parte em dinheiro) com troco calculado.</li>
            <li>🖨️ Recibo na impressora térmica ou pelo WhatsApp do cliente.</li>
            <li>🧮 Vários caixas, cada um com sua gaveta, sangria e fechamento.</li>
            <li>📶 Caiu a internet? Continua vendendo e sincroniza depois.</li>
          </ul>
        </div>
      </section>

      <section class="st-protecao">
        <div class="st-sec">
          <h2>🛡️ Seu dinheiro protegido</h2>
          <p class="st-sub">Golpe de comprovante falso, cancelamento escondido, troca da chave Pix… O RH Delivery foi feito para fechar essas portas.</p>
          <div class="st-grade st-grade-protecao">
            <div class="st-card"><span class="st-icone">🔐</span><h3>PIN do dono</h3><p>Cancelar pedido, tirar item ou dar desconto pede o PIN do dono ou do supervisor.</p></div>
            <div class="st-card"><span class="st-icone">🧾</span><h3>Histórico que ninguém apaga</h3><p>Quem vendeu, quem cancelou, quem abriu a gaveta. Fica gravado, nem o dono apaga.</p></div>
            <div class="st-card"><span class="st-icone">🚫</span><h3>Print não vale</h3><p>O sistema lembra a equipe: Pix só conta quando aparece no extrato. Pix automático confirma sozinho.</p></div>
            <div class="st-card"><span class="st-icone">🔑</span><h3>Chave Pix trancada</h3><p>Trocar a conta ou a chave que recebe o Pix pede a senha do dono de novo.</p></div>
          </div>
        </div>
      </section>

      <section class="st-sec st-motoboy">
        <div>
          <h2>O motoboy que sabe o melhor caminho</h2>
          <ul class="st-lista">
            <li>📤 O balcão libera o pedido e todos os motoboys são avisados.</li>
            <li>🧭 O app sugere o que combina com a rota de cada um.</li>
            <li>🗺️ Antes de sair, ele vê no mapa todas as entregas na melhor ordem.</li>
            <li>🛵 O cliente só recebe "saiu para entrega" quando ele inicia a rota.</li>
            <li>💬 Chat com o cliente sem trocar telefone, e QR Pix para cobrar na porta.</li>
            <li>💰 No fim do dia, o acerto já sai calculado, com recibo, e entra no caixa.</li>
          </ul>
        </div>
        <div class="st-rota-demo" aria-hidden="true">
          <div class="st-rd-item"><span>1</span>#101 · Centro <small>1,2 km</small></div>
          <div class="st-rd-item"><span>2</span>#103 · Vila Nova <small>+0,8 km</small></div>
          <div class="st-rd-item"><span>3</span>#102 · Jardim <small>+1,5 km</small></div>
          <div class="st-rd-botao">Deslize para iniciar rota →</div>
        </div>
      </section>

      <section class="st-sec st-simulador">
        <h2>🎬 Veja funcionando agora</h2>
        <p class="st-sub">Simule uma entrega de verdade, com a moto andando pelas ruas reais até onde você está, ou vários motoboys entregando ao mesmo tempo. Não precisa cadastro.</p>
        <div class="st-sim-botoes">
          <a class="st-btn" href="/demo" data-simular>🛵 Abrir o simulador de rotas</a>
        </div>
        <p class="st-limites-nota">É só demonstração: nenhum pedido de verdade é criado.</p>
      </section>

      <section class="st-sec">
        <h2>Comece hoje, em 3 passos</h2>
        <div class="st-passos">
          ${PASSOS.map(([n, t, d]) => `<div class="st-passo"><span>${n}</span><h3>${t}</h3><p>${d}</p></div>`).join('')}
        </div>
        <div class="st-ramos">${RAMOS.map(r => `<span>${r}</span>`).join('')}</div>
      </section>

      <section class="st-sec" id="planos">
        <h2>Planos sem surpresa</h2>
        <p class="st-sub">Mensalidade fixa, sem comissão e sem fidelidade. O teste grátis vem com tudo do Pro, para você conhecer o sistema inteiro antes de decidir.</p>
        <div class="st-planos" id="st-planos"><p class="st-sub">Carregando os planos...</p></div>
      </section>

      <section class="st-sec" id="duvidas">
        <h2>Perguntas frequentes</h2>
        <div class="st-faq">
          ${FAQ.map(([q, r]) => `<details><summary>${q}</summary><p>${r}</p></details>`).join('')}
        </div>
      </section>

      <section class="st-final">
        <img class="logo-rh-completo st-final-logo" src="/marca/logo-rh.webp" alt="RH Delivery" width="91" height="140" />
        <h2>Seu delivery, suas regras, seu lucro.</h2>
        <p>Crie sua loja agora e receba o primeiro pedido ainda hoje.</p>
        <button class="st-btn" type="button" data-cadastro>🚀 Testar grátis por ${DIAS_TESTE} dias</button>
        <div id="st-whats"></div>
      </section>

      <footer class="st-rodape">
        <span class="st-rodape-marca"><img class="logo-rh-completo" src="/marca/logo-rh.webp" alt="RH Delivery" width="65" height="100" /></span>
        <a href="/termos">Termos de uso</a><a href="/privacidade">Privacidade</a>
      </footer>
    </div>`;

  root.querySelectorAll('[data-cadastro]').forEach(b => { b.onclick = abrirCadastro; });
  root.querySelectorAll('[data-entrar]').forEach(b => { b.onclick = abrirLogin; });
  root.querySelectorAll('[data-simular]').forEach(a => { a.onclick = (e) => { e.preventDefault(); abrirSimulador(); }; });

  // Calculadora de economia
  const $ = (id) => root.querySelector('#' + id);
  const calcular = () => {
    const n = Math.max(0, Number($('st-c-pedidos').value) || 0);
    const t = Math.max(0, Number(String($('st-c-ticket').value).replace(',', '.')) || 0);
    const c = Math.min(50, Math.max(0, Number(String($('st-c-taxa').value).replace(',', '.')) || 0));
    const mes = Math.round(n * t * c);  // em centavos: n × R$ × % = n × t × c centavos
    $('st-c-res').innerHTML = mes
      ? `<small>Fica no seu bolso por mês</small><strong>${formatarCentavos(mes)}</strong><em>${formatarCentavos(mes * 12)} por ano</em>`
      : '<small>Preencha os números da sua loja.</small>';
  };
  ['st-c-pedidos', 'st-c-ticket', 'st-c-taxa'].forEach(id => $(id).addEventListener('input', calcular));
  calcular();

  // Abas dos recursos (setas do teclado trocam de aba)
  const abas = [...root.querySelectorAll('[data-aba]')];
  const abrirAba = (b, focar) => {
    abas.forEach(x => {
      const on = x === b;
      x.setAttribute('aria-selected', String(on));
      x.tabIndex = on ? 0 : -1;
      const painel = root.querySelector('#st-painel-' + x.dataset.aba);
      if (painel) painel.hidden = !on;
    });
    if (focar) b.focus();
  };
  abas.forEach((b, i) => {
    b.onclick = () => abrirAba(b);
    b.onkeydown = (e) => {
      const passo = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (passo) { e.preventDefault(); abrirAba(abas[(i + passo + abas.length) % abas.length], true); }
    };
  });

  // QR de verdade na demonstração do caixa (se não carregar, fica o desenho)
  import('./qr.js').then(m => m.qrSvg(window.location.origin + '/?ref=caixa', 3)).then(svg => {
    const q = root.querySelector('.st-pdv-qr');
    if (q) { q.innerHTML = svg; q.classList.add('st-pdv-qr-real'); }
  }).catch(() => {});

  // Planos e WhatsApp do Master
  let cfg = {};
  try { const r = await fetch('/api/saas'); if (r.ok) cfg = await r.json(); } catch (_) {}
  // Guia de Lojas lançado pelo Master: link no topo do site
  const nav = root.querySelector('.st-nav');
  if (cfg.guiaLancado === true && nav && !nav.querySelector('[data-guia]')) nav.insertAdjacentHTML('afterbegin', '<a href="/lojas" data-guia>🗺️ Lojas</a>');
  const zap = String(cfg.whatsappSuporte || '').replace(/\D/g, '');
  const linkZap = zap ? `https://wa.me/${zap.startsWith('55') ? zap : '55' + zap}?text=${encodeURIComponent('Olá! Quero saber mais sobre o RH Delivery.')}` : '';
  // Cartões curtos (preço, limites e a frase que diferencia) + tabela "Compare os planos" com ✓ e ✕, linha a linha.
  // A lista vem de COMPARA_PLANOS (plano.js), a mesma da janela "é do plano Pro" no painel.
  const planos = [
    { id: 'essencial', nome: 'Essencial', ic: '🛵', subtitulo: 'Para vender e operar a loja', preco: cfg.precoEssencialCentavos, limites: LIMITES_PLANO.essencial,
      itens: ['Cardápio online e pedidos sem comissão', 'Pix, cupom e fidelidade', 'Balcão, caixa, cozinha e app do motoboy'], semItens: ['Relatórios, fluxo de caixa e contas a pagar', 'Acerto dos motoboys e mesas'] },
    { id: 'pro', nome: 'Pro', ic: '🚀', subtitulo: 'Tudo do Essencial + gestão e controle', preco: cfg.precoProCentavos, destaque: true, limites: LIMITES_PLANO.pro,
      itens: ['Tudo do Essencial', 'Relatórios, fluxo de caixa e contas a pagar', 'Auditoria do caixa e acerto dos motoboys', 'Mesas e app do garçom', 'Mais equipe, motoboys e caixas'] }
  ];
  const elPlanos = $('st-planos');
  if (elPlanos) elPlanos.innerHTML = planos.map(p => `
    <div class="st-plano${p.destaque ? ' destaque' : ''}">
      ${p.destaque ? '<span class="st-plano-selo">⭐ Mais completo</span>' : ''}
      <h3><span aria-hidden="true">${p.ic}</span> ${p.nome}</h3>
      <p class="st-plano-sub">${p.subtitulo}</p>
      <p class="st-preco">${p.preco ? `${formatarCentavos(p.preco)}<small>/mês</small>` : '<small>Fale com a gente</small>'}</p>
      <div class="st-limites">
        <div><strong>${p.limites.equipe}</strong><span>${p.limites.equipe === 1 ? 'funcionário' : 'funcionários'}</span></div>
        <div><strong>${p.limites.motoboys}</strong><span>motoboys</span></div>
        <div><strong>${p.limites.caixas}</strong><span>${p.limites.caixas === 1 ? 'caixa' : 'caixas'}</span></div>
      </div>
      <p class="st-limites-nota">Além do dono, que não conta no limite.</p>
      <ul>${p.itens.map(i => `<li>✔ ${i}</li>`).join('')}${(p.semItens || []).map(i => `<li class="nao"><span aria-hidden="true">✕</span> <span class="sr-only">Não inclui: </span>${i}</li>`).join('')}</ul>
      <button class="st-btn${p.destaque ? '' : ' st-btn-sec'}" type="button" data-cadastro>Começar teste grátis</button>
    </div>`).join('');
  // Tabela de comparação, logo abaixo dos cartões
  if (elPlanos && !document.getElementById('st-compara')) {
    const cel = (v, plano) => (v === true ? `<td class="sim"><span aria-hidden="true">✓</span><span class="sr-only">${plano} tem</span></td>`
      : v === false ? `<td class="nao"><span aria-hidden="true">✕</span><span class="sr-only">${plano} não tem</span></td>` : `<td><b>${v}</b></td>`);
    const E = LIMITES_PLANO.essencial, P = LIMITES_PLANO.pro;
    const limites = [['Funcionários (além do dono)', E.equipe, P.equipe], ['Motoboys', E.motoboys, P.motoboys], ['Caixas abertos ao mesmo tempo', E.caixas, P.caixas]];
    const grupos = [...COMPARA_PLANOS, { grupo: '👥 Tamanho da equipe', itens: limites }];
    elPlanos.insertAdjacentHTML('afterend', `
      <div class="st-compara" id="st-compara">
        <h3>Compare os planos</h3>
        <p class="st-compara-sub">O Essencial já vende e opera a loja inteira. O Pro soma a gestão: relatórios, controle do dinheiro e da equipe.</p>
        <div class="st-compara-rolar">
          <table>
            <thead><tr><th scope="col"><span class="sr-only">Recurso</span></th><th scope="col">🛵 Essencial</th><th scope="col" class="pro">🚀 Pro</th></tr></thead>
            ${grupos.map(g => `<tbody>
              <tr class="st-compara-grupo"><th scope="colgroup" colspan="3">${g.grupo}</th></tr>
              ${g.itens.map(([t, e, pr]) => `<tr><th scope="row">${t}</th>${cel(e, 'Essencial')}${cel(pr, 'Pro')}</tr>`).join('')}
            </tbody>`).join('')}
          </table>
        </div>
        <p class="st-compara-nota">O teste grátis de ${DIAS_TESTE} dias vem com tudo do Pro. Pode mudar de plano quando quiser.</p>
      </div>`);
  }
  elPlanos?.querySelectorAll('[data-cadastro]').forEach(b => { b.onclick = abrirCadastro; });
  const elZap = $('st-whats');
  if (elZap && linkZap) elZap.innerHTML = `<a class="st-zap" href="${esc(linkZap)}" target="_blank" rel="noopener">💬 Tirar dúvidas no WhatsApp</a>`;
  if (linkZap && root.querySelector('.st') && !root.querySelector('.st-zap-flutuante')) {
    root.querySelector('.st').insertAdjacentHTML('beforeend', `<a class="st-zap-flutuante" href="${esc(linkZap)}" target="_blank" rel="noopener" aria-label="Falar no WhatsApp">💬<span>Dúvidas? Fale com a gente</span></a>`);
  }
  // Celular: barra fixa embaixo com "Testar grátis" (e o WhatsApp, se tiver)
  const st = root.querySelector('.st');
  if (st && !root.querySelector('.st-barra-cel')) {
    st.insertAdjacentHTML('beforeend', `<div class="st-barra-cel">
      <button class="st-btn" type="button" data-cadastro>🚀 Testar grátis ${DIAS_TESTE} dias</button>
      ${linkZap ? `<a class="st-barra-zap" href="${esc(linkZap)}" target="_blank" rel="noopener" aria-label="Falar no WhatsApp">💬</a>` : ''}
    </div>`);
    st.querySelector('.st-barra-cel [data-cadastro]').onclick = abrirCadastro;
  }
}

// Simulador de rotas em meia tela (painel por cima do site), para o visitante não sair da página de vendas
function abrirSimulador() {
  let painel = document.getElementById('st-sim-painel');
  if (painel) { painel.classList.add('aberto'); return; }
  painel = document.createElement('div');
  painel.id = 'st-sim-painel';
  painel.className = 'st-sim-painel';
  painel.setAttribute('role', 'dialog');
  painel.setAttribute('aria-label', 'Simulador de entregas');
  painel.innerHTML = `
    <div class="st-sim-barra">
      <strong>🛵 Simulador de entregas</strong>
      <button type="button" class="st-sim-fechar" aria-label="Fechar o simulador">✕</button>
    </div>
    <iframe src="/demo?embed=1" title="Simulador de entregas" allow="geolocation"></iframe>`;
  document.body.appendChild(painel);
  const fechar = () => {
    painel.remove(); // tira o iframe: a simulação para e não fica rodando escondida
    window.removeEventListener('message', aoReceber);
    document.removeEventListener('keydown', aoTeclar);
  };
  const aoReceber = (e) => {
    if (e.origin !== window.location.origin || !e.data || e.data.dp !== 'ver-planos') return;
    fechar();
    document.getElementById('planos')?.scrollIntoView({ behavior: 'smooth' });
  };
  const aoTeclar = (e) => { if (e.key === 'Escape') fechar(); };
  painel.querySelector('.st-sim-fechar').onclick = fechar;
  window.addEventListener('message', aoReceber);
  document.addEventListener('keydown', aoTeclar);
  requestAnimationFrame(() => painel.classList.add('aberto'));
}
