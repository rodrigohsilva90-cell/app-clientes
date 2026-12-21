// Aviso "Acerto do motoboy X — o valor confere?" por cima do Modo Caixa (pedido do dono, 21/12/2026: o aviso ficava ATRÁS da tela
// do caixa). Código real do js/entrega-motoboy.js e do css/styles.css no Chromium (Playwright); config.js, router.js e o servidor são
// de mentira (nada sai do computador). Confere: o cartão está na frente do caixa e dá para tocar; "—" minimiza para o botão
// "🔔 ... Abrir", que reabre o cartão; "Sim, confere" chama confirmarEntrega e some.
// Rodar (na pasta delivery-pro):  node testes/entrega-caixa/teste-aviso-tela.js     Fotos: FOTOS=/pasta
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const RAIZ = process.env.RAIZ || path.join(__dirname, '..', '..');
const FOTOS = process.env.FOTOS || '';
const HOST = 'https://painel.teste';
let passou = 0, falhou = 0;
const ok = (c, nome) => { console.log(c ? '✔' : '✘ FALHOU', nome); if (c) passou++; else { falhou++; process.exitCode = 1; } };

const CONFIG_FALSO = `
export const auth = { currentUser: { getIdToken: async () => 't' } };
export function formatarCentavos(c) { return ((Number(c) || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
export function showToast(t) { window.__toasts = (window.__toasts || []).concat(t); }
export function esc(v) { return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }`;
const AVISO = { uid: 'm1', nome: 'Rodrigo', em: 1, dinheiroCentavos: 13200, cartaoCentavos: 3200, confere: true, esperadoDinheiroCentavos: 13200, esperadoCartaoCentavos: 3200 };
const PAGINA = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/css/design-tokens.css"><link rel="stylesheet" href="/css/styles.css"></head>
<body class="pdv-aberto"><div class="pdv" style="padding:20px"><h1>Modo Caixa</h1><p>Tela do caixa aberta por cima do painel.</p></div>
<script type="module">
import { ligarAvisosEntrega } from '/js/entrega-motoboy.js';
window.__desligar = ligarAvisosEntrega({ turnoId: () => 'T1', caixaNome: () => 'CX2', intervaloMs: 600000 });
</script></body></html>`;

(async () => {
  const nav = await chromium.launch();
  for (const tela of [{ nome: 'celular', viewport: { width: 390, height: 844 } }, { nome: 'computador', viewport: { width: 1280, height: 800 } }]) {
    const ctx = await nav.newContext({ viewport: tela.viewport });
    const p = await ctx.newPage(); p.setDefaultTimeout(3000);
    const erros = []; p.on('pageerror', e => erros.push(e.message));
    const chamadas = [];
    await p.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === '/caixa') return route.fulfill({ contentType: 'text/html', body: PAGINA });
      if (u.pathname === '/js/config.js') return route.fulfill({ contentType: 'application/javascript', body: CONFIG_FALSO });
      if (u.pathname === '/js/router.js') return route.fulfill({ contentType: 'application/javascript', body: "export const AppState = { lojaId: 'L1' };" });
      if (u.pathname === '/api/acertos') {
        const corpo = JSON.parse(route.request().postData() || '{}'); chamadas.push(corpo.acao);
        if (corpo.acao === 'avisosCaixa') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ avisos: chamadas.includes('confirmarEntrega') ? [] : [AVISO] }) });
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true }) });
      }
      const arq = path.join(RAIZ, u.pathname);
      if (fs.existsSync(arq) && fs.statSync(arq).isFile()) return route.fulfill({ path: arq, contentType: arq.endsWith('.js') ? 'application/javascript' : arq.endsWith('.css') ? 'text/css' : undefined });
      return route.fulfill({ status: 404, body: '' });
    });
    await p.goto(HOST + '/caixa');
    await p.waitForSelector('[data-aviso]', { timeout: 6000 }).catch(() => {});
    // O ponto do meio do botão "Sim, confere" tem que ser o próprio botão (não a tela do caixa por cima)
    const naFrente = await p.evaluate(() => {
      const b = document.querySelector('[data-sim]'); if (!b) return 'sem aviso';
      const r = b.getBoundingClientRect(); const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return el === b || b.contains(el) ? 'ok' : (el && el.className) || 'nada';
    });
    ok(naFrente === 'ok', `${tela.nome}: aviso do acerto aparece na frente do Modo Caixa (${naFrente})`);
    if (FOTOS) await p.screenshot({ path: `${FOTOS}/${tela.nome}-aviso.png` });
    await p.click('[data-min]');
    const pil = await p.locator('[data-abrir]').count();
    ok(pil === 1 && (await p.locator('[data-aviso]').count()) === 0, `${tela.nome}: "—" minimiza para o botão 🔔 Abrir`);
    if (FOTOS) await p.screenshot({ path: `${FOTOS}/${tela.nome}-minimizado.png` });
    await p.click('[data-abrir]');
    ok((await p.locator('[data-aviso]').count()) === 1, `${tela.nome}: o botão Abrir reabre o cartão`);
    await p.click('[data-sim]');
    await p.waitForTimeout(400);
    ok(chamadas.includes('confirmarEntrega') && (await p.locator('[data-aviso]').count()) === 0, `${tela.nome}: "Sim, confere" grava e o cartão some`);
    ok(!erros.length, `${tela.nome}: sem erro na página ${erros.join(' | ')}`);
    await ctx.close();
  }
  await nav.close();
  console.log(`\n${passou} passaram, ${falhou} falharam`);
})();
