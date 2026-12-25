# CONTINUIDADE — projetos do Rodrigo

> **Para o assistente que está lendo isto:** este repositório tem **dois
> produtos** do Rodrigo. Leia este arquivo antes da primeira mudança, confira o
> que está no ar antes de mexer e atualize os arquivos de continuidade a cada
> versão publicada. Repositório **público**: nunca coloque senhas, chaves,
> tokens, IDs de conta ou dados de clientes nele.

## Os dois produtos

1. **GestãoPro** (ramo **`main`**, raiz deste repositório): PWA em português
   para gerenciar clientes de assinaturas de TV — vencimentos, cobrança por
   Pix/WhatsApp, suporte, indicações, revendedores, portal do assinante,
   relatórios e IA. Roda em Cloudflare Workers com Firebase (Auth/Firestore) e
   Gemini via Workers. O ramo `main` é a fonte da verdade.
2. **Delivery Pro / RH Delivery** (pasta **`delivery-pro/`**, ramo
   **`delivery-pro-no-ar`**): SaaS white-label multi-loja de delivery/varejo,
   site **rhdelivery.com.br**, Cloudflare Worker `delivery-pro` com
   Firebase/Firestore. Loja online, painel da loja, PDV/caixa, app do motoboy
   com GPS/mapa 2D/3D, planos e painel Master.
   **Arquivo de continuidade detalhado dele: `delivery-pro/CONTINUIDADE.md` no
   ramo `delivery-pro-no-ar`** — leia esse arquivo para trabalhar no Delivery
   Pro (estado atual, fluxo de publicação, regras e pendências). Histórico de
   versões em `delivery-pro/publish/LEIA-ME.txt`, no mesmo ramo.

## Quem é o dono

**Rodrigo**, não é programador. Explique em **português do Brasil, simples e
passo a passo**, sem jargão. Ele testa no aparelho de verdade e volta com foto
da tela. Ele também mexe no código pelo Claude no computador — **antes de
qualquer mudança, confira o que está no ar e no repositório** para não
sobrescrever trabalho dele.

## Regras que valem para os dois produtos

- Fluxo: **mudança → GitHub → Cloudflare → conferir que o que está no ar ficou
  igual ao repositório**.
- **Mudança visual só publica com foto de prévia aprovada** pelo Rodrigo.
- **Confirme antes de ação arriscada** ou difícil de desfazer.
- Botão travado esperando uma ação anterior mostra **popup só com a explicação
  direta do que fazer** (sem "não é defeito do botão").
- Em tela de dinheiro, valores a receber/entregar **visíveis sem abrir
  detalhe**.
- **Nunca peça nem receba senha, token ou chave no chat**; acesso novo só pelo
  link/cofre seguro. Numa conta nova, o GitHub se conecta pelo fluxo seguro e
  a Cloudflare precisa de token novo criado pelo Rodrigo (a conexão comum não
  publica Workers).

## Estado em 25/12/2026

- Delivery Pro: **v294 no ar**, conferida idêntica ao repositório. Detalhes e
  pendências no `delivery-pro/CONTINUIDADE.md` do ramo `delivery-pro-no-ar`.
- E-mail `rodrigo@rhdelivery.com.br` funcionando (recebe via Cloudflare, cai
  no Gmail; enviar como esse endereço também funciona).

---

*Última atualização: 25/12/2026.*
