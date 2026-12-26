# CONTINUIDADE — Delivery Pro / RH Delivery

> **Para o assistente que está lendo isto:** este arquivo existe para você continuar o
> projeto do ponto onde parou, em qualquer conta. Leia este arquivo inteiro e o
> `publish/LEIA-ME.txt` antes da primeira mudança. Confira o que está no ar antes
> de mexer. **Atualize este arquivo a cada versão publicada** (estado atual,
> pendências), junto com o registro no `publish/LEIA-ME.txt`.

## O que é o projeto

- **Delivery Pro / RH Delivery**: SaaS white-label multi-loja de delivery/varejo.
  Site: **rhdelivery.com.br**. Roda num **Cloudflare Worker** chamado
  `delivery-pro`, com **Firebase (Auth/Firestore)** por trás.
- Recursos: loja online/cardápio, carrinho, checkout, Pix via Mercado Pago,
  cupons, cashback, fidelidade; painel da loja (pedidos, separação/KDS,
  salão/garçom, estoque, equipe com PIN, relatórios, fluxo de caixa); PDV/caixa
  completo (vários caixas, venda offline, sangria, suprimento, fechamento,
  auditoria); app do motoboy (GPS, rota, navegação por voz, mapa 2D/3D, chat
  com o cliente, acerto); planos Essencial/Pro, teste grátis e painel Master.
- **Dono: Rodrigo.** Ele não é programador. Explique em **português do Brasil,
  simples e passo a passo**, sem jargão; traduza limite técnico em consequência
  prática. Mensagens dele são curtas e diretas. Ele testa no aparelho de verdade
  e volta com foto da tela — responda a partir do que a foto mostra.

## Onde fica tudo

- Repositório GitHub: **`rodrigohsilva90-cell/app-clientes`** (**público**).
- O Delivery Pro fica na pasta **`delivery-pro/`**, ramo **`delivery-pro-no-ar`**.
  Não existe repositório separado `delivery-pro`.
- No mesmo repositório, o ramo **`main`** é o **GestãoPro** (outro produto do
  Rodrigo: PWA para gerenciar clientes de assinaturas de TV — vencimentos,
  cobrança por Pix/WhatsApp, suporte, indicações, revendedores, portal do
  assinante e IA; Cloudflare Workers + Firebase + Gemini via Workers).
- Estrutura de publicação do Delivery Pro: `publish/build.mjs` junta
  `worker/index.js` + todos os arquivos do app num **`publish/worker.js` único**,
  que é o que vai para a Cloudflare. Gerar com `node publish/build.mjs .`
  dentro da pasta `delivery-pro` (o argumento `.` é obrigatório).
- Toda mudança em arquivo em cache exige **subir a versão no `sw.js`**
  (`CACHE_NAME = 'delivery-pro-vNNN'`) e atualizar os testes que afirmam a
  versão. Testes ficam em `testes/*/teste.mjs`; rode todos antes de publicar.
- Histórico completo de versões: **`delivery-pro/publish/LEIA-ME.txt`**.

## Estado atual (26/12/2026)

- **v329 no ar**, aprovada por Rodrigo em 26/12/2026 às 09:44, publicada e
  conferida idêntica ao repositório (site 200, `sw.js` servindo
  `delivery-pro-v329`; 9 bindings mantidos). Exceções corrigidas depois da
  conferência da v328: PIN de hoje não some (auditoria por criadoEm e ID
  mesclados), sem duplicar no mesmo minuto, cancelamento pelo dia que
  cancelou, fechamento reaberto marcado na lista, sangria de turno antigo
  entra, regras escritas na tela. A v328 (09:39) foram as Exceções fáceis de conferir:
  período incluindo hoje de verdade (PIN errado não some), filtro na hora
  com atalhos/tipo/quem/busca, item tocável com detalhe e caminhos,
  "já conferi" com ação nomeada e histórico (não some, reabre), códigos
  traduzidos, sobra × falta claras, resumo com dinheiro em risco, ordem
  por gravidade, busca do painel achando Exceções e tela completa.
  A v327 (09:19) foram as sobras das conferências:
  logo RH sem duplicar no painel, rodapé da vitrine com espaço, favicon
  conferido, cabeçalho fixo compacto sem esconder a lista, campo curto
  sem esticar, papel de mesas só com salão ativo com mesas e exemplo de
  insumo pelo ramo (pet shop não vê X-burger). A v326 (08:58) foi o logo
  oficial em tudo da marca: Logo oficial do RH Delivery
  (foto + GIF mandados por Rodrigo) em tudo que é da marca: página
  inicial, abertura com GIF animado, login/cadastro/assinatura, painel,
  Master, PDV, motoboy, cozinha, mesas, favicon, ícone/manifest PWA,
  og:image e selo "Tecnologia RH Delivery"; loja do cliente continua
  white-label. Arquivos em `marca/` embutidos no Worker (`/marca/*`);
  as imagens não subiram ao GitHub pelo conector (só aceita texto) —
  originais guardados localmente, Worker publicado tem tudo embutido.
  A v325 (08:46) foi a tela completa no painel todo:
  Produtos, Estoque, Equipe, Clientes, Avaliações, Carrinhos, Acertos,
  Equipe a pagar, Frota, Importar, Caixas/Auditoria, Central do caixa,
  Entrega e frete, menu e telas de Configurações ocupam largura e altura
  toda (conteúdo em coluna de leitura; formulários em 880px), com
  ← Voltar visível, cabeçalho preso e Esc voltando só da tela de cima
  (sair sem salvar continua valendo). Popup curto continua popup; fechar
  caixa, PDV e campainha de pedido novo intactos. A v324 (08:33) foi a
  Auditoria fácil de usar:
  filtro na hora com aviso e atalhos Hoje/7 dias/Mês, filtro Quem/Caixa e
  busca por texto, códigos crus traduzidos e no filtro, selo Dono
  consistente, registro tocável com detalhe (fechamento com selo/malote/
  contagem/diferença), PIN errado em vermelho, exportar CSV dos filtrados
  com retorno + Imprimir/PDF, filtros fixos, agrupado por dia e resumo
  tocável. Limites: Quem/Caixa/busca filtram os até 1.000 registros do
  período; imprimir abre janela nova. A v323 (08:21) corrigiu o fechar
  caixa sem botão mudo:
  o "Fechar CX1" e o aviso do topo não abriam nada (confirm() nativo que
  não aparece; aviso sem clique); agora popup de confirmação na própria
  tela e aviso abrindo o fechamento guiado, com a mesma varredura nos
  iguais (motoboy pendente no fechamento, reabrir fechamento, selar sem
  contagem, caixa parado). Abrir caixa ainda usa prompt() nativo. A v322
  (08:11) arrumou o Fluxo de caixa:
  número principal "Quanto tenho agora" (gaveta + online de hoje +
  dinheiro na rua/a receber), sangria/suprimento/sobra com o mesmo
  rótulo no dia e no mês, critério único de dia da loja (vira às 5h)
  escrito na tela, períodos Dia/Semana/Mês/Intervalo com gráfico e
  comparação, categoria tocável, lançamento manual com categoria e
  exportar CSV direto no Fluxo. A v321 (07:51) arrumou a Equipe
  genérica por função/módulo (vários ramos): Remover funcionando,
  desativar/reativar, presença online/último acesso e caixa aberto por
  pessoa, dono que também entrega sem duplicar, permissões por pessoa
  já no cadastro e PIN único; o `firestore.rules` da v321 foi
  publicado no Firebase em 26/12/2026 às 07:56 (538 linhas). A v320
  (07:40) arrumou o Estoque nos dois controles
  genéricos pedidos por Rodrigo: **Por quantidade** (produto da vitrine
  com saldo próprio; todos aparecem, sem controle com ativar, Contar
  funcionando, busca com código de barras, limite visível, histórico
  hoje/7/30 dias) e **Por insumo** (insumos fora da vitrine + ficha
  técnica; venda baixa os insumos, faltou insumo o produto aparece
  esgotado). **Estoque de segurança**: aviso ao dono no mural antes de
  esgotar, sem repetir a cada venda. A v319 (07:20) importou planilha
  sem modelo, a v318 (07:10) melhorou a tela de produtos e a v317
  (06:57) corrigiu o travamento do painel da v316.
- Resumo das versões recentes (detalhes no `publish/LEIA-ME.txt`):
  - v275: aviso antes de sair para Waze/Google Maps (GPS pausa fora do app).
  - v276: ganhos de hoje e meta do dia do motoboy.
  - v277: abertura rápida do app do motoboy.
  - v278: aba Acerto simples do motoboy (vale visível).
  - v279: tela do PDV simples (essencial + ☰ Mais).
  - v280: trava do Modo Caixa funcionando.
  - v281: zoom de navegação e rota pelas ruas no mapa do motoboy.
  - v282: visual estilo Google Maps (câmera adiantada, velocímetro, ETA).
  - v283: tela escura em rota longa, acorda com voz.
  - v284: modo noturno + chegada automática.
  - v285: trava de 2 leituras de GPS fora da rota.
  - v286: corrigir e guardar o pino do cliente ("Marcar aqui").
  - v287: pino conferido no pedido, corrigir até 1,5 km, GPS fraco sem chegada falsa.
  - v288: fechar caixa/dia sem armadilha (popup explicativo + botão fechar em todo caixa).
  - v289: pacote visual + popup do acerto travado.
  - v290: SEO — categoria e Cidade/UF no título das lojas.
  - v291: velocímetro grande + mapa 3D/2D do motoboy (MapLibre/OpenFreeMap).
  - v292: correção da tela azul do 3D (aviso de carregando, reserva, volta ao 2D).
  - v293: correções dos testes ao vivo do painel (números do financeiro,
    pausar com confirmação e tempo, divergência visível, separador, detalhes
    do pedido, textos de varejo e contrastes).
  - v294: resumo de acertos contando todas as entregas de hoje (loja + app).
  - v295: pacote financeiro da auditoria (fechamento oficial do servidor,
    venda em andamento fora do selo, fluxo sem dobrar sobra, sangria com
    PIN, fila "a devolver" com saldo, assinatura somando o teste, saldo em
    caixa único, mural antifraude). As `firestore.rules` foram publicadas
    no console do Firebase em 25/12/2026 às 19:31 — trava de lançamento
    direto valendo.
  - v296: dia da loja separado do turno aberto no Fluxo/Central, saldo
    em caixa com conta aberta e mesmo número em "Como está a loja",
    divergências com o mesmo critério nas telas, fila "a devolver" sempre
    visível, dinheiro na rua com quebra.
  - v297: indicadores de "Como está a loja" no mesmo critério do painel
    (dia da loja vira às 5h, pedidos concluídos); saldo operacional só de
    caixas fechados no período, com conta aberta ou "—" explicado.
  - v298: dono/equipe entregando é motoboy da loja no acerto; frota com
    dinheiro/cartão vira pendente visível; baixa credita na gaveta sem
    dobrar; distância do cartão pelas ruas, igual à barra do mapa.
  - v299: app do motoboy — acerto com número principal e data do
    guardado, resumo de hoje sem contradição, meta do dia funcionando
    com progresso, esconder valores, ajuda, histórico semana/mês e
    ajustes grandes para luva (voz e mapa padrão 2D/3D).
  - v300: rótulo do acerto alinhado (Hoje e Acerto contam a mesma
    história: já acertado / sem acerto / já pago), data do A pagar
    sem inventar, histórico dia a dia e meta em entregas ou em
    valor diário, o motoboy escolhe.
  - v301: Assumir e Rota do motoboy — distância pelas ruas e alerta
    de pino colado na loja, selo de valor alto em dinheiro, troco
    em destaque antes de aceitar, itens/endereço/selo do cliente no
    cartão, troco pelo caixa para quem está com a entrega (dono/
    equipe/frota), botão de troco próprio de dois toques e chegada
    só com pino confiável.
  - v302: distância/tempo únicos sempre visíveis no cartão da
    rota (pino colado avisa que não é confiável, sem sumir) e
    lista de troco do caixa/PDV com três fontes — quem está
    entregando sempre aparece, dono primeiro.
  - v303: encerramento do turno do motoboy com conta aberta —
    cada parcela nomeada com pedido e dia (o "comprovantes" de
    R$ 74,80 era pedido antigo na maquininha sem acerto); Pix/
    cartão online já pago fora; entradas da gaveta nomeadas em
    linhas separadas somando o total.
  - v304: conta da gaveta com lançamentos nomeados — cada linha
    abre data/hora, tipo, quem e origem, total = soma dos
    lançamentos; sobra com linha própria; lançamento antigo sem
    origem rotulado com a data (os R$ 64,90 agrupados no acerto
    eram movimento antigo do turno aberto desde 20/12).
  - v305: tela do Master sem beco sem saída — espera o login
    carregar antes de decidir (admin abre direto); sessão sem
    admin mostra quem está logado e oferece trocar de conta
    ou voltar para a loja; sem sessão, botão de entrar na
    própria tela; "Modo Master" no Alternar Perfil só para
    administrador.
  - v306: indicadores do Painel Master loja a loja — servidor
    nunca omite a loja (cada parte falha sozinha, falhas
    nomeadas), cliente busca progressivo com timeout, erro
    vira "—" com aviso e tentar de novo só daquela loja, loja
    sem dados mostra zero explicado; nada de "..." eterno.
  - v307: pedidos/vendas (7 dias) do Master carregando — a
    consulta antiga exigia índice composto inexistente no
    banco; agora campo único `entregueEm`, mesmo critério do
    painel (concluído, 7 dias da loja virando às 5h),
    cancelado fora, erro nomeado no cartão.
  - v308: produtos — novo nasce rascunho pausado e só vai à
    venda com nome/preço válidos (servidor recusa item à
    venda sem nome/preço); salvar não fecha a tela; reserva
    sem foto (emoji/iniciais); pausado × esgotado distintos
    sem mexer no estoque; vocabulário pelo ramo; botão
    direto "Produtos e preços" no painel.
  - v309: produtos — popup na própria tela no lugar do
    `confirm()` nativo; descartar rascunho, desfazer exclusão,
    descartar alterações e fechar perguntando salvar/descartar/
    continuar; estoque só muda quando o campo é mexido (tela e
    servidor restauram controle/quantidade/grade; pausar,
    reativar e trocar preço não tocam no estoque).
  - v310: produtos — chave 🌱 Básico | 🧰 Completo lembrada
    por loja (nada se perde ao trocar; oculto ativo avisado);
    preço editável direto na lista; estoque visível com
    alerta de baixo (limite configurável, padrão 5); duplicar
    no cartão; filtros rápidos e busca por código; exemplos
    pelo ramo; alvos de toque maiores; ajuste de preço em
    massa por categoria no Completo, com prévia.
  - v311: código de barras — câmera no cadastro (também no
    Básico) e no PDV lendo EAN/UPC/QR (nativo sem internet;
    iPhone precisa de internet na primeira leitura), dígito
    verificador conferido com aviso e confirmação de código
    interno, duplicado nomeando o outro produto na tela e no
    servidor, bipar na busca abre o produto.
  - v312: padrão de foto — produto 1200×1200, logo 800×800,
    capa 1600×900, WebP qualidade alta (JPEG reserva), foto
    pequena nunca ampliada e avisa; enquadrar arrastando com
    zoom/pinça/girar e grade dos terços (produto, extras,
    logo, capa), cancelar sem mexer; prévia igual ao cartão
    e ao detalhe do cliente; foto por link tratada igual e
    link quebrado avisado com reserva; reenquadrar foto já
    salva sem reenviar; nenhuma tela estica ou espreme.
  - v313: importar produtos (CSV/Excel .xlsx no aparelho,
    lista colada, modelo para baixar) sempre com prévia,
    erros linha a linha, duplicado com escolha
    pular/atualizar/criar, pausado ou à venda, desfazer a
    importação; cadastrar vários bipando em sequência;
    ações em massa com prévia de → para e desfazer; ordem
    arrastando/topo/fim/ordenar; exportar catálogo em CSV;
    servidor confere id/preço/estoque/oferta.
  - v314: margem R$/% com alerta abaixo do custo (confirmação
    explícita, servidor confere); histórico por produto de
    quem alterou o quê (começa nesta versão) com voltar preço;
    oferta programada por data/hora com limite e contagem;
    variações com modelo por ramo e copiar opções; descrição
    com ajuda; conflito de edição avisado sem sobrescrever,
    rascunho automático e última sincronização; atalhos,
    destaque, selo de novo e preço por quilo.
  - v315: nome legível no Selecionar vários (cartão enxuto,
    tocar seleciona); nome nunca quebra letra a letra em
    Produtos, PDV, pedido, garçom e cozinha.
  - v316: pacote do dia a dia — caixa aberto há dias com
    fechamento guiado; mural que zera (já vi/resolvido,
    antifraude exige ação); alerta de capa/logo e produto
    de teste público, modo oculto só na loja; PDV sem
    corte e saldo com contexto; busca de função com
    favoritos; próxima ação clara no Master.
  - v317: correção do travamento do painel (busca de
    função ligada na ordem certa e protegida, botões
    principais ligados ao desenhar, verificação com
    prazo e tentar de novo).
  - v318: tela principal de produtos — lista em grade
    larga, "+ Novo produto" no topo, Básico enxuto na
    lista, interruptor com rótulo, preço com "mudar",
    rodapé sem cortar, descartar mantém o lugar,
    sincronizado com dia/fuso, massa sem confirmação
    dupla e busca de função sem duplicar.
  - v319: importar planilha sem modelo — cabeçalho em
    qualquer linha, sinônimos de coluna, abas, prévia
    do que entendeu com troca manual.
  - v320: estoque Por quantidade e Por insumo (ficha
    técnica), Contar funcionando, sem controle visível
    com ativar, busca, histórico por período e estoque
    de segurança com aviso antes de esgotar.

## Fluxo de trabalho obrigatório

1. **Antes de qualquer mudança, confira o que está no ar e no repositório.**
   Rodrigo também mexe no código pelo Claude no computador; nunca sobrescreva
   trabalho dele. Baixe o Worker no ar e compare com o `publish/worker.js` do
   repositório antes de editar.
2. **Mudança → GitHub → Cloudflare → conferir que o que está no ar ficou igual
   ao repositório.** Nessa ordem, sempre.
3. **Mudança visual só publica com foto de prévia aprovada pelo Rodrigo**
   ("aprovado, pode publicar"). Sem aprovação, não publica.
4. **Confirme antes de ação arriscada** ou difícil de desfazer no app.
5. Ao publicar na Cloudflare, **mantenha os bindings** existentes do Worker
   (segredos e configurações) — nunca apague nem recrie por cima. Mantenha
   também a data de compatibilidade já configurada.
6. Depois de publicar: baixar o Worker de novo, conferir igualdade com o
   repositório, site respondendo e `sw.js` na versão nova; registrar a
   publicação no `publish/LEIA-ME.txt` (commit separado) e **atualizar este
   arquivo**.

## Regras do Rodrigo

- **Botão travado esperando uma ação anterior** (fechar caixa/dia, acerto etc.)
  mostra **popup só com a explicação direta do que fazer** — sem frase do tipo
  "não é defeito do botão". Botão bloqueado nunca fica mudo.
- **Nada de WhatsApp ou ligação direta do motoboy com o cliente** — protege os
  dados do usuário. Contato só pelo chat do app, com telefone protegido. Não
  sugira isso de novo.
- Em **tela de dinheiro**, desconto e valor que a pessoa recebe/entrega têm que
  estar **visíveis sem abrir detalhe**. Na prévia, mostre onde a ação acontece
  de verdade.
- Rodrigo gosta que o assistente **faça remotamente no Chrome dele**, de forma
  visível (Search Console, Cloudflare, Gmail), em vez de só guiar passo a passo.
- **Nunca peça nem receba senha, token ou chave no chat**, e nada disso vai para
  este repositório público. Acesso novo só pelo link/cofre seguro, explicando
  em uma frase o que a permissão permite.

## Limites técnicos conhecidos

- Como site/PWA, **não dá para garantir GPS em segundo plano**: sair para o
  Waze/Google Maps pode pausar o GPS e congelar a posição vista pelo cliente
  até o motoboy voltar. A solução definitiva seria um app Android nativo do
  motoboy. O aviso antes de sair (v275) foi o passo escolhido.
- **Mapa 3D** (MapLibre/OpenFreeMap) precisa de internet na primeira abertura,
  gasta mais bateria/dados que o 2D e prédios levantados dependem dos dados da
  região no OpenStreetMap (cidade pequena pode ter poucos/nenhum).
- **Sem trânsito ao vivo** sem serviço pago de rotas.
- Tela escura do mapa: o PWA não apaga a tela nem baixa o brilho; é camada
  preta por cima (economia maior em tela OLED).

## Pendências e próximos passos


- **Teste do mapa 3D (v292+) no aparelho** do Rodrigo ainda pendente.
- **SEO, opção 4** — conteúdo/páginas para atrair dono de loja (ex.: "vender
  sem pagar comissão", "cardápio digital grátis", "sistema de delivery com
  Pix"). Rodrigo disse que fazem depois; fazer quando ele pedir.
- **Ideias do mapa** ainda não decididas: rota/tiles offline, evitar
  terra/pedágio/balsa, registrar o trajeto feito.
- **Loja dinotv recusada no Google como soft 404** (página considerada vazia
  pelo robô). Proposta ainda não aprovada: entregar as páginas das lojas ao
  robô já com nome/descrição/produtos escritos no HTML.
- **Acompanhar a indexação no Search Console**: domínio verificado via
  Cloudflare, sitemap enviado, indexação pedida para a página inicial e as
  lojas cleoperfumaria, la-dolce-massa e lachonete-da-ge (25/12/2026). Sem
  garantia de prazo. Sitemap é automático (loja nova entra em até 6h se o
  endereço estiver ativo, não for demonstração e a assinatura/teste valer).
- **E-mail próprio funcionando**: `rodrigo@rhdelivery.com.br` recebe via
  Cloudflare Email Routing e cai no Gmail do Rodrigo; "enviar como" esse
  endereço também funciona pelo Gmail (confirmado e testado em 25/12/2026).
- Outras ideias já levantadas e não escolhidas: lembrete após sair para o
  Waze, prova de entrega por foto/código, rota de volta/próxima corrida perto,
  comando de voz, favoritos no PDV, pagamento em 1 toque, fechamento guiado.

## Acessos numa conta nova

- **GitHub**: conecte a conta do Rodrigo pelo fluxo seguro do assistente.
- **Cloudflare**: a conexão comum não lista nem publica Workers. Para baixar/
  publicar o Worker é preciso um **token da Cloudflare criado pelo próprio
  Rodrigo** (permissão de Workers Scripts: leitura para conferir, edição para
  publicar), entregue **pelo link/cofre seguro — nunca no chat**.
- **Repositório público**: nunca coloque senhas, chaves, tokens, IDs de conta
  ou dados de clientes nele. Se um segredo vazar para o repositório, ele deve
  ser trocado.

---

*Última atualização: 26/12/2026, com a v329 no ar.*
