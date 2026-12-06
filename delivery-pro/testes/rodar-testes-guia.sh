#!/usr/bin/env bash
# Roda todos os testes do Guia de Lojas de uma vez e diz no fim se está tudo certo.
# Como rodar (de qualquer pasta):  bash delivery-pro/testes/rodar-testes-guia.sh
# Precisa de: Node.js e Playwright com o Chromium (já vêm instalados no ambiente do Claude Code na nuvem).
# Não usa internet, GPS, Firebase nem a Cloudflare: tudo é simulado dentro dos testes. Não publica nada.
cd "$(dirname "$0")/.." || exit 1
falhas=0

echo "=============================================="
echo " 1/2  Servidor do Guia (/api/guia)"
echo "=============================================="
node testes/guia-servidor.mjs || falhas=$((falhas + 1))

echo
echo "=============================================="
echo " 2/2  Tela do Guia e chegada na loja"
echo "=============================================="
node testes/guia-tela.js || falhas=$((falhas + 1))

echo
if [ "$falhas" -eq 0 ]; then
  echo "✅ TUDO CERTO: todos os testes do Guia passaram."
else
  echo "❌ ATENÇÃO: $falhas parte(s) com teste falhando. Veja as linhas com ✘ acima."
  exit 1
fi
