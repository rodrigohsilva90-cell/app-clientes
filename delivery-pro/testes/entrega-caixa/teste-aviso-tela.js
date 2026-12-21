// Aviso "Acerto do motoboy X — o valor confere?" (pedidos do dono, 21/12/2026).
// MODO CAIXA (/caixa): NÃO aparece nada por cima da venda; o número soma no botão 🔔 Delivery e o cartão fica dentro da gaveta.
// PAINEL (/painel): cartão flutuante na frente da tela (antes ficava atrás do Modo Caixa por causa do z-index).
// Código real do js/entrega-motoboy.js e do css/styles.css no Chromium (Playwright); config.js, router.js e o servidor são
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
// Modo Caixa: botão Delivery com contador e gaveta (o mesmo jeito do js/pdv.js: aoMudar → número; abrir → desenharEm)
const PAGINA_CAIXA = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/css/design-tokens.css"><link rel="stylesheet" href="/css/styles.css"></head>
<body class="pdv-aberto"><div class="pdv" style="padding:20px"><header><button type="button" class="pdv-btn-delivery" data-delivery>🔔 Delivery <b class="pdv2-cont" data-qtd>0</b></button></header>
<h1>Modo Caixa</h1><p>Venda em andamento.</p><div class="pdv-delivery" data-gaveta hidden><div class="pdv-del-acertos" data-acertos-moto></div></div></div>
<script type="module">
import { ligarAvisosEntrega } from '/js/entrega-motoboy.js';
const bt = document.querySelector('[data-delivery]'), gav = document.querySelector('[data-gaveta]');
const h = ligarAvisosEntrega({ turnoId: () => 'T1', caixaNome: () => 'CX2', intervaloMs: 600000,
  aoMudar: (av) => { bt.querySelector('[data-qtd]').textContent = av.length; bt.classList.toggle('tem-acerto', av.length > 0); if (!gav.hidden) h.desenharEm(gav.querySelector('[data-acertos-moto]')); } });
bt.onclick = () => { gav.hidden = false; h.desenharEm(gav.querySelector('[data-acertos-moto]')); };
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
      if (u.pathname === '/painel') return route.fulfill({ contentType: 'text/html', body: PAGINA });
      if (u.pathname === '/caixa') return route.fulfill({ contentType: 'text/html', body: PAGINA_CAIXA });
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
    // --- Modo Caixa: pelo botão 🔔 Delivery ---
    await p.goto(HOST + '/caixa');
    await p.waitForFunction(() => document.querySelector('[data-qtd]').textContent === '1', null, { timeout: 6000 }).catch(() => {});
    ok((await p.locator('[data-qtd]').textContent()) === '1' && (await p.locator('.pdv-btn-delivery.tem-acerto').count()) === 1, `${tela.nome} caixa: o botão Delivery mostra 1 e pisca`);
    ok((await p.locator('.pdv-ent-avisos').count()) === 0 && (await p.locator('[data-aviso]').count()) === 0, `${tela.nome} caixa: nada aparece por cima da venda`);
    if (FOTOS) await p.screenshot({ path: `${FOTOS}/${tela.nome}-caixa-botao.png` });
    await p.click('[data-delivery]');
    ok((await p.locator('[data-acertos-moto] [data-aviso]').count()) === 1 && (await p.locator('[data-min]').count()) === 0, `${tela.nome} caixa: abrindo o Delivery aparece o acerto (sem o "—")`);
    if (FOTOS) await p.screenshot({ path: `${FOTOS}/${tela.nome}-caixa-gaveta.png` });
    await p.click('[data-acertos-moto] [data-sim]');
    await p.waitForTimeout(400);
    ok(chamadas.includes('confirmarEntrega') && (await p.locator('[data-aviso]').count()) === 0 && (await p.locator('[data-qtd]').textContent()) === '0', `${tela.nome} caixa: "Sim, confere" grava, o cartão some e o botão volta a 0`);
    chamadas.length = 0;
    // --- Painel: cartão flutuante ---
    await p.goto(HOST + '/painel');
    await p.waitForSelector('[data-aviso]', { timeout: 6000 }).catch(() => {});
    // O ponto do meio do botão "Sim, confere" tem que ser o próprio botão (não a tela do caixa por cima)
    const naFrente = await p.evaluate(() => {
      const b = document.querySelector('[data-sim]'); if (!b) return 'sem aviso';
      const r = b.getBoundingClientRect(); const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return el === b || b.contains(el) ? 'ok' : (el && el.className) || 'nada';
    });
    ok(naFrente === 'ok', `${tela.nome} painel: aviso do acerto aparece na frente do Modo Caixa (${naFrente})`);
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
