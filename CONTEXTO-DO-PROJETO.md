# CONTEXTO DO PROJETO — leia isto antes de qualquer coisa

> **Para a IA que está lendo:** este arquivo existe para que QUALQUER assistente (Claude, Gemini, ChatGPT etc.), em QUALQUER conta, consiga continuar o trabalho sem conhecer o projeto. Leia inteiro antes de mudar algo. No fim da sua sessão, **atualize a seção "Histórico" e "Onde paramos"** e salve no repositório.
>
> **Para o dono:** se a IA nova não tiver acesso ao GitHub, abra este arquivo no navegador, copie tudo e cole no começo da conversa, dizendo: "Este é o contexto do meu projeto. Continue a partir daqui."

⚠️ **O repositório é PÚBLICO.** Nunca escreva aqui (nem em nenhum arquivo do repositório) senhas, chaves de API, tokens, conteúdo de secrets ou dados de clientes.

---

## 1. O que é

**GestãoPro** — app (PWA) para um revendedor brasileiro de assinaturas de TV gerenciar clientes: vencimentos, cobrança por Pix e WhatsApp, suporte técnico, indicações, revendedores (sub-contas com teste de 7 dias e licença paga), relatórios e IA.

- Idioma de tudo (app, mensagens, commits, explicações): **português do Brasil**.
- O dono **não é programador**: explique em linguagem simples, com passo a passo, e confirme antes de ações arriscadas.
- O dono usa o app pelo celular, **instalado pelo Chrome** ("Instalar app"). Existe também um APK feito no AppsGeyser, mas ele **não recebe notificações** (WebView não suporta Web Push).

## 2. Onde cada coisa está

| Peça | Onde | Observação |
|---|---|---|
| Código-fonte | GitHub `rodrigohsilva90-cell/app-clientes`, branch **`main`** | Fonte da verdade. Toda mudança publicada precisa estar aqui. |
| App + portal (site) | Cloudflare Worker **`muddy-cake-74a0`** (só arquivos estáticos) | https://muddy-cake-74a0.rodrigo-h-silva90.workers.dev |
| Backend do portal, notificações | Cloudflare Worker **`gestaopro-portal`** | Código: `portal-worker.js` |
| IA do Master | Cloudflare Worker **`gestaopro-ai`** | Código: `ai-worker.js` |
| Banco de dados e login | Firebase, projeto **`gestao-clientes-2355c`** (Auth + Firestore) | Config pública em `firebase-config.js`; regras em `firestore.rules` |
| IA | Google Gemini (AI Studio), chamado **só pelos Workers** | Chave fica como secret nos Workers |
| Outros Workers da conta (não são deste app) | `livro-pdf`, `voz-livro-tts`, `old-pine-1a9c` | Não mexer |

### Secrets e ligações dos Workers (só os NOMES — os valores ficam na Cloudflare)
- `gestaopro-portal`: `FIREBASE_SERVICE_ACCOUNT` (secret), `GEMINI_API_KEY` (secret), `VAPID_PRIVATE_JWK` (secret, chave privada das notificações), `ALLOWED_ORIGIN` (texto, endereço do app), KV `PIN_KV`. Agendamento (cron): `0 11 * * *` (8h de Brasília).
- `gestaopro-ai`: `GEMINI_API_KEY` (secret), `GEMINI_MODEL`, `FIREBASE_PROJECT_ID`, `MASTER_EMAIL`, `ALLOWED_ORIGIN`.
- Ao publicar código novo num Worker pela API, **mantenha as ligações** (`keep_bindings: ["secret_text","plain_text","kv_namespace"]`), senão os secrets somem.

## 3. Arquivos do app (o que cada um faz)

| Arquivo | Função |
|---|---|
| `index.html` | Tela do app (abas, modais, cartões de Ajustes) |
| `style.css` | Estilos |
| `firebase-config.js` | Config do Firebase, `MASTER_ADMIN_EMAIL`, `MASTER_ADMIN_PHONE`, variáveis globais (`activeOwnerId`) |
| `auth.js` | Login, cadastro, revendedores, bloqueio por assinatura |
| `app.js` | Navegação, painel, botões do Master |
| `clients.js` | Núcleo: lista de clientes, Ações do Dia, cobrança, fila "Cobrar em sequência" (`startDailyQueueBilling`), suporte (abrir/fechar/histórico), indicações, backup. **Usa quebra de linha CRLF — preserve ao editar.** |
| `admin.js` | Painel Master (revendedores, feedbacks) |
| `utils.js` | Funções gerais (`openWhatsAppDirect`, `showToast`, datas) |
| `smart-paste.js` | Colar dados de cliente de forma inteligente |
| `ai-config.js` / `ai-report.js` | Endereço do Worker de IA / Análise da carteira com IA (só Master) |
| `support-report.js` | Relatório de suportes com IA (só Master) |
| `app-groups.js` | "📺 Clientes por App": agrupa por aplicativo, mensagem em sequência |
| `support-hub.js` | Aba **🛠️ Suporte** (barra de baixo, entre Financeiro e Ajustes): números do suporte, atendimentos abertos, busca de cliente (abrir/fechar atendimento, histórico, scripts), ferramentas (pesquisa, clientes por app, relatório com IA, atalhos para notificações e portal) e últimos atendimentos. Só chama telas que já existem. Contador vermelho de abertos na aba. |
| `playbooks.js` | **Receitas de suporte (sem IA)**: formatador `{{dns_atual}}` (sempre com porta, `:80` padrão) e `{{m3u_atual}}` (sem `:80`, `output` do servidor: `ts`/`mpegts`/`m3u8`, usuário/senha com `encodeURIComponent`, vazio se faltar login/senha); cadastro manual em `settings/{uid}.supportPlaybooks` (até 30; camada `geral`/`app`; tipo `site`/`no_app`/`geral`; status `aprovada`/`rascunho`); enviar receita a um cliente; aviso por servidor em lotes de 15 (`lastServerNoticeFor`); tags rápidas no fechamento do atendimento; prévia ao vivo no formulário de servidor. |
| `survey.js` | "⭐ Pesquisa pós-suporte": lista quem teve atendimento fechado há 7–30 dias, envia a pergunta pelo WhatsApp e deixa anotar a nota (1 a 5). **A regra de quem entra está repetida no Worker (`pesquisaPendente`)** |
| `push.js` | Cartão de notificações em Ajustes; abre a fila de cobrança vinda da notificação (`?acao=cobrar`) |
| `whatsnew.js` | Tour de novidades |
| `sw.js` | Service worker: cache offline, recebe notificações. **Suba `CACHE_VERSION` a cada publicação** e inclua arquivos novos em `STATIC_ASSETS`. |
| `manifest.json`, `icons/` | Instalação do app (PWA) |
| `_headers` | Cabeçalhos de segurança/cache aplicados pela Cloudflare |
| `portal.html`, `portal-config.js` | Portal do assinante (o cliente final vê vencimento, Pix, dados de acesso, ajuda com IA) |
| `portal-worker.js`, `ai-worker.js` | **Cópias** do código dos Workers (não vão para o site) |
| `firestore.rules` | Regras de segurança do Firestore (publicadas no console do Firebase) |
| `referrals.js` | Vazio de propósito (lógica foi para `clients.js`) |
| `appstore-images.zip` | Imagens de ícones (sobra do PWABuilder), não faz parte do app (não publicar) |

## 4. Dados no Firestore (principais)

- `clients/{id}`: `ownerId`, `name`, `username`, `phone`, `dueDate` (AAAA-MM-DD), `price`, `assignedServer`/`serverId`, `macApp` (aplicativo, texto livre), `macAddress`, `serverPassword`, `isArchived`, `isTrial`, `isDeleted`, `isBlocked`, `paymentHistory[]`, `supportHistory[]` (`date`, `reason`, `notes`, `durationHours`…), `supportOpenAt/Reason/Notes`, `lastChargedAt` (dia em que foi cobrado), `lastAppCheckAt` (dia em que recebeu a mensagem "está tudo bem?"), `lastSurveyFor` (chave do atendimento já pesquisado: `closedAt` ou `date time`), `lastSurveyAt`, `surveyHistory[]` (`for`, `at`, `nota` 1–5, `reason`), `lastSurveyNota`, `deviceChangedAt`/`deviceChangedByClient`/`deviceHistory[]` (troca de aparelho pelo portal), `lastServerNoticeFor` (`serverId|dnsUpdatedAt` do último aviso de servidor recebido), `portalSupportLog[]` (ajuda guiada do portal: `at`, `evento` abriu/copiou/resolveu/whatsapp, `receita`, `app`, `sintoma`, `detalhe`; máx. 10), `portalLastAccess`, `referredBy`/`referredById`, `pendingDiscount`.
- `settings/{uid}`: `pixKey`, `pixKeyType`, `supportWhatsapp`, `servers[]` (cada servidor agora tem `m3uFormat` e `dnsUpdatedAt`), `supportPlaybooks[]` (receitas), `guidedHelp` (ajuda guiada no portal; padrão ligada), `pushPortalOpen` (avisar abriu/copiou), `portalSettings`, `portalTutorials`, `referralGoal/Discount/FirstDiscount`, notificações: `pushEnabled`, `pushDaily`, `pushHelp`, `pushSubs{ s<hash>: {endpoint, p256dh, auth, device, at} }`.
- Outras coleções: `resellers`, `reseller_invites`, `portal_tokens` (hash do link do portal), `portal_ai_usage` (limite diário da ajuda com IA), `custom_apps`, `feedback`, `public_config`.

## 5. Regras do dono (obrigatórias)

1. **Sempre salvar no repositório.** Tudo que for publicado (site ou Workers) também vai para o GitHub, e o `main` fica igual ao que está no ar. Fluxo usado: commit num branch → pull request → merge no `main`.
2. Ao mudar um Worker, atualizar `portal-worker.js` / `ai-worker.js` com a **cópia exata** do que está no ar e conferir o sha256.
3. **Privacidade:** nome, login, telefone, MAC, senha e e-mail de clientes **não vão para a IA**. Só códigos (ex.: `c` + id) e números; textos livres passam por limpeza antes (veja `scrub` em `support-report.js`).
4. Explicar tudo em português simples para o dono.
5. Testar antes de publicar (o dono não sabe depurar).

## 6. Como publicar

### Site (`muddy-cake-74a0`)
- **Jeito simples (dono, pelo painel):** Cloudflare → Workers → `muddy-cake-74a0` → enviar os arquivos do site. Envie **todos** os arquivos do site de uma vez (inclusive `icons/`): a publicação substitui o conjunto inteiro, o que faltar some do ar.
- **Jeito por API (IA):** (1) `POST /accounts/{id}/workers/scripts/muddy-cake-74a0/assets-upload-session` com o manifesto `{ "/caminho": { hash: 32 hex, size } }` de TODOS os arquivos; (2) enviar os arquivos pedidos em `buckets` para `POST /accounts/{id}/workers/assets/upload?base64=true` com `Authorization: Bearer <jwt da sessão>` (corpo multipart: campo = hash, valor = arquivo em base64); (3) `PUT /accounts/{id}/workers/scripts/muddy-cake-74a0` com `metadata.assets = { jwt: <token final>, config: { html_handling: "auto-trailing-slash", not_found_handling: "none", _headers: <conteúdo do _headers> } }`. Não publicar: `portal-worker.js`, `ai-worker.js`, `firestore.rules`, `*.zip`, `*.txt`, `notepadd++`, arquivos `.md`.
- Obs.: `/index.html` redireciona para `/` (por causa do `auto-trailing-slash`). Para conferir o que está no ar, baixe `/`.

### Workers (`gestaopro-portal`, `gestaopro-ai`)
- Pegue o código **atual do ar** (`GET .../workers/scripts/{nome}/content/v2`), aplique a mudança e publique (`PUT .../workers/scripts/{nome}` com `main_module: "worker.js"`, mesma `compatibility_date` e `keep_bindings`).
- Para copiar o código exato para o repositório existe a rota `POST https://gestaopro-portal.rodrigo-h-silva90.workers.dev/?acao=exportar` com o cabeçalho `x-export-chave`: grave antes, no KV `PIN_KV`, a chave em `export-chave` e o texto em `export-blob` (expiram em 10 min; são apagados após a leitura).

### Depois de publicar
- O app guarda arquivos no celular: peça ao dono para fechar e abrir o app uma vez.

## 7. Funcionalidades prontas (resumo)

- **Cobrança:** Ações do Dia (vence em até 2 dias / atrasado até 7 dias), fila "Cobrar em sequência" (um toque por cliente no WhatsApp; marca `lastChargedAt`). O WhatsApp **não permite envio 100% automático** sem a API paga da Meta — decisão do dono: manter o toque manual.
- **Notificações no celular (Web Push com VAPID próprio, sem FCM):** resumo às 8h ("💬 X cobranças para enviar hoje" → toque abre a fila só com quem não foi cobrado) e aviso quando cliente pede ajuda no portal. Ativação em Ajustes → 🔔.
- **Portal do assinante:** dados de acesso, Pix copia e cola, indicações, tutoriais, PIN opcional, "Ajuda com a tela" (foto e/ou texto → Gemini; 3 por dia por cliente; mensagem ao suporte já leva o resumo).
- **IA do Master (`gestaopro-ai`):** análise da carteira, triagem de suporte, mensagens personalizadas, **relatório de suportes** (lê os comentários de abertura/fechamento, aponta causas, roteiros prontos).
- **Clientes por App:** agrupa por aplicativo (junta grafias diferentes), destaca apps com mais suporte que a média, manda "está tudo bem?" em sequência (`lastAppCheckAt`).

## 8. Armadilhas conhecidas

- `clients.js` usa **CRLF**: ao editar com script, preserve as quebras de linha (senão o diff mostra o arquivo inteiro mudado).
- Algumas ferramentas de escrita de arquivo transformam `\u0300` (texto de escape) em caracteres reais. Depois de escrever código com `\uXXXX`, confira.
- Toda mudança de arquivo em cache exige subir `CACHE_VERSION` no `sw.js`.
- Notificações não funcionam no APK do AppsGeyser nem com dados do Chrome apagados; no iPhone só com o app adicionado à Tela de Início.
- O Cloudflare pode levar até 15 min para ativar um agendamento (cron) novo.

## 9. Onde paramos

- Tudo está publicado **e** no `main` (último: refinamentos finais do suporte guiado — relatório complementar Parte 2, 30/11 — Worker `guiada-4-receber`, sha256 `e7c81abc…`, site cache v73).
- Repositório continua **público** por decisão do dono (30/11: "não precisa mudar agora"). Não cobrar de novo; seguir sem segredos nem dados de clientes nos arquivos.
- Suporte guiado (Entregas 1 e 2 do relatório) **feito e visível**; o que não tem receita mostra "em construção". **A ajuda com IA saiu do portal** (sai sempre que a ajuda guiada está ligada). Falta o dono: escolher `mpegts` no Alpha, conferir o 2º endereço (DNS alternativo) do Bit e do Alpha, cadastrar/aprovar receitas por sintoma e fazer os 5 testes do relatório (cliente ativo pelo navegador do WhatsApp, vencido, sem senha).
- **Link M3U**: o card do cliente (`utils.js` → `buildM3uLinks`) agora segue a mesma regra do portal (sem `:80`, sem caminho, `output=` do formato do servidor). O formato só muda depois que o dono escolher em **Servidores → editar → Formato do link M3U** (padrão `ts`; Alpha = `mpegts`).
- Alpha já está em `mpegts` (dono conferiu no card e no portal, 30/11). O formato é escolhido por servidor, não pelo nome. Falta o dono: corrigir os clientes que o auditor aponta "sem servidor vinculado"; gravar vídeos de 30s só com cliente-teste (link "Não listado" do YouTube); testar o portal com "👁 Ver como cliente" (`&teste=1`, não registra).
- Nada pendente em andamento.
- Ideias que o dono ainda não pediu para fazer: APK de verdade (TWA via PWABuilder) para notificações dentro do APK; backup automático diário dos clientes no R2; mais avisos (cadastro de revendedor, fim de teste, feedback); conferir se `firestore.rules` do repositório é a versão publicada no Firebase.

## 10. Histórico (mais recente primeiro — acrescente uma linha a cada sessão)

- **08/12/2026** — Campo "👤 Indicado por": a lista nativa do navegador (`datalist`) não aparecia no celular; trocada por lista própria (`setupReferralPicker` em `clients.js`) que busca por nome **ou** usuário em qualquer parte, mostra até 8 clientes ativos (fora de teste/arquivados, sem o próprio) e grava o usuário ao tocar. Cache v73.
- **06/12/2026** — Botão **📅 Mudar data** no quadro "A receber" do card (`changeOwedDate`): escolhe hoje ou data futura e grava `owedPromiseDate` (limpa `owedRemindedAt`), sem precisar desfazer a renovação. Serve também para os clientes que ficaram "a receber" antes da data combinada existir. Cache v72.
- **06/12/2026** — "Amanhã eu pago": ao renovar sem "Já pagou" aparece **📅 Vai pagar em** (padrão amanhã) → `owedPromiseDate`; a mensagem de renovação diz "pagamento combinado para dd/mm". No dia combinado: aviso laranja no topo do app "💳 N ficaram de pagar até hoje" com **📲 Lembrar em sequência** (mensagem com valor + Pix, grava `owedRemindedAt`), card mostra "vai pagar dd/mm" (vermelho se passou), e a notificação das 8h inclui "N ficaram de pagar hoje" (toque abre a fila; `?acao=receber`). "✓ Marcar pago"/Desfazer limpam as datas. Worker `guiada-4-receber` (sha256 `e7c81abc…`). Cache v71.
- **06/12/2026** — Renovar **sem** "Já pagou" agora liga a pendência financeira (`hasPending: true` + `pendingFromRenewal: true`, além do `owedAmount`): o portal mostra o aviso de pendência e uma nova renovação fica bloqueada (mensagem com o valor) até tocar em "✓ Marcar pago", que libera (só a pendência que veio da renovação; a marcada à mão no cadastro continua). Desfazer a renovação a receber também tira a pendência. Clientes com valor a receber de antes já ficam bloqueados para renovar, mas só ganham o aviso no portal na próxima renovação a receber. Cache v70.
- **03/12/2026** — Convite de indicação passou a ir em **mensagem separada** depois da "Renovação confirmada" (janela "🎁 Enviar o convite de indicação?" com 1 toque, `offerRenewalReferral`), com texto neutro para o cliente encaminhar ao amigo sem levar usuário, senha nem link do portal. Pedido do dono após testar. Cache v69.
- **03/12/2026** — Pedido de indicação em toda "✅ Renovação confirmada" (`clients.js`: `renewalReferralBlock` + `referralWaLinkFor`, reaproveitado pelo "Indique e Ganhe"): texto com a meta de amigos para 1 mês grátis e o link do WhatsApp do suporte com "vim indicado por <nome>". Quem saiu do programa (`referralOptOut`) não recebe. Suporte guiado: já vem ligado (`guidedHelp` só desliga se for `false`; chave em Ajustes → Portal). Cache v68.
- **30/11/2026** — Refinamentos finais do suporte guiado (relatório complementar Parte 2). Worker `guiada-3-blindagem`: servidor por nome normalizado (espaço/maiúscula), `&teste=1` não registra acesso/log/push, IA de foto só com `settings.enablePortalAi === true` (padrão desligada, resposta "atualize a página"), conta em teste (`isTrial`) recebe só receitas gerais e nenhum endereço, `linkVideo` (só https YouTube), `appEscolhido` no log, `pushPortalResolved` silencia "Deu certo" ("Ainda não funcionou" sempre avisa). Portal: linguagem simples ("endereço do servidor", "link da sua lista"), faixa "Modo teste", tutoriais antigos escondidos com a ajuda guiada ligada, mini-seletor "Qual aplicativo você usa na TV?" para app vazio/genérico, botão "▶️ Ver vídeo de 30s", anti-duplo clique no "Deu certo!", conta em teste vai direto ao WhatsApp. App: auditor "clientes ativos sem servidor vinculado", "📜 Ver tutoriais antigos", campo de vídeo + aviso de até 4 passos + exemplos no padrão, tags de fechamento `[Troca de DNS]`, envio em 2 toques (passo a passo + endereço isolado) e "🔗 só o link do portal" (`ensurePortalLink`), aviso por servidor com conferência (app sem receita → "atualize seu aplicativo pelo link do portal"; cria links do portal antes de enviar), chaves em Ajustes → Portal (`guidedHelp`, `pushPortalOpen`, `pushPortalResolved`, salvam na hora), aba Suporte com filtro Atenção/Todos, horário de Brasília e "👁 Ver como cliente". `dnsUpdatedAt` só muda quando o DNS muda de verdade (sem espaço/maiúscula/barra). **Correção:** link M3U do card do cliente (`utils.js`) seguia `output=ts` e `:80` — agora igual ao portal. Cache v67.
- **30/11/2026** — Suporte guiado conforme o relatório "Novo Suporte Guiado": **DNS alternativo** = próximo endereço válido e diferente do principal (URLs, depois IPs; anotações como "alternativo Vivo" são ignoradas) → `{{dns_reserva}}`/`{{m3u_reserva}}`; prévia mostra principal + alternativo. Receitas ganharam `sintoma` (lista/travando/licenca/geral), `mensagemWhatsapp`, `revisadaEm`, passo final obrigatório "tirar a TV da tomada 30s" no tipo `site` e exportar/importar `.json` (importadas entram como rascunho). Portal: Portão 1 (vencido/bloqueado → só "Copiar Pix" e "Já paguei"), Portão 2 (4 sintomas), botões numerados "1. Copiar" → "2. Abrir site" com plano B de cópia (clipboard → textarea → caixinha selecionada), DNS alternativo progressivo no "Ainda não funcionou" com "Chamar no WhatsApp agora" sempre visível, etiqueta "Atualização disponível". Worker: `statusAcesso`, `dnsReserva`/`m3uReserva`, `faltaLogin`, `usuario`/`senha` (se liberados), log com `sintoma` e `detalhe` (principal/alternativo); IA de foto desligada sempre que a ajuda guiada está ligada. Aba Suporte: 🔁 DNS alternativo em 1 toque, "🤝 Abrir atendimento" (motivo pré-preenchido) ou "Ver atendimento aberto" para quem pediu WhatsApp, termômetro com nº de registros. Nomes mantidos do que já estava no ar: `m3uFormat` (o relatório chama de `m3uOutput`), eventos `abriu/copiou/resolveu/whatsapp`, `siteUrl`. Cache v66.
- **30/11/2026** — Suporte guiado, **Entrega 2** (visível, com "em construção"): portal com botão "🛠️ Ajuda e atualização do app" + janela (DNS/M3U/MAC para copiar, passo a passo do app do cliente, "outro aplicativo", aviso de 7 dias após `dnsUpdatedAt`, rodapé "Deu certo!" / "Ainda não funcionou" com resumo no WhatsApp). Worker: pacote filtrado `guided` (só receitas aprovadas, etiquetas trocadas no servidor, nada para bloqueado/inativo), rota `?acao=suporte-log` (`portalSupportLog` máx. 10, 4 estados, trava 1h para abriu/copiou, push ao dono; `pushPortalOpen` silencia abriu/copiou). `settings.guidedHelp` (padrão ligado). Ajuda com IA no portal sai sozinha quando existe ≥1 receita aprovada (`aiHelp`). App: chaves em 📋 Receitas, blocos "📲 Atividades recentes no portal" e "🌡️ Termômetro das receitas" na aba Suporte. Cache v65.
- **30/11/2026** — Portal: link M3U passou a seguir a regra do app (sem `:80`, mantém outras portas, formato `m3uFormat` do servidor: `ts`/`mpegts`/`m3u8`; `ts` se não definido). Removidos do repositório `notepadd++` e os dois `.txt` antigos.
- **30/11/2026** — Suporte guiado sem IA, **Entrega 1** (só site): `playbooks.js` (formatador DNS `:80`/M3U, receitas manuais, enviar receita, aviso por servidor em lotes de 15, tags no fechamento); aba Servidores com formato do M3U (`ts` Bit / `mpegts` Alpha / `m3u8`), prévia ao vivo e `dnsUpdatedAt`; aba Suporte com 📋 Receitas, 📣 Avisar servidor, 📋 Enviar receita e selo 🔁 de reincidente. Cache v64. Decisões do dono (relatório "Conselho de 5 Supermentes"): suporte sem IA, R$ 0, rastrear todo uso do portal, portal compacto.
- **29/11/2026** — Nova aba **🛠️ Suporte** na barra de navegação (`support-hub.js`; `app.js` ganhou `support` em `tabButtons`/`tabContents`), juntando tudo de suporte. Os itens do menu rápido continuam lá também. Cache v63.
- **29/11/2026** — Pesquisa pós-suporte (`survey.js`, menu ⭐): 7 a 30 dias após fechar um atendimento, pergunta pelo WhatsApp "como está o app?" com resposta de 1 a 5; aba para anotar a nota (nota 1–2 sugere abrir atendimento). O resumo das 8h conta as pesquisas pendentes (toque abre a pesquisa quando não há cobrança: `?acao=pesquisa`). Decisão do dono: resposta pelo WhatsApp (não por link). Cache v62.
- **29/11/2026** — Portal: cliente pode trocar o aplicativo e o MAC (rota `POST ?t=…&acao=aparelho` no `gestaopro-portal`, limite de 5 trocas/dia, histórico em `deviceHistory`, notificação ao dono). Ajustes → Portal ganhou a chave "Cliente pode trocar o aplicativo e o MAC" (`allowDeviceEdit`); o cartão do cliente mostra "📲 Trocou o aparelho pelo portal" por 7 dias. Cache v61.
- **28/11/2026** — Criado este arquivo de contexto (+ `GEMINI.md`, `AGENTS.md`, `CLAUDE.md` apontando para ele).
- **27/11/2026** — Dono conectou o Gemini ao MCP da Cloudflare (recomendado acesso "Read only"). Mudanças feitas pelo Gemini nos Workers precisam ser copiadas para o repositório.
- **26/11/2026** — "📺 Clientes por App" + links no relatório de suportes (PR #3).
- **24/11/2026** — Notificação das 8h abre a fila de cobrança (PR #2). Relatório de suportes com IA. Backup dos Workers no repositório + rota `exportar`. Notificações no celular (resumo 8h e pedido de ajuda). Portal: ajuda com IA aceita texto do cliente e manda resumo ao suporte. Publicação da versão nova do app (enviada pelo dono ao GitHub) no `muddy-cake-74a0` (PR #1).
