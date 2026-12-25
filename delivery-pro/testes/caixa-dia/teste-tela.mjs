// Tela do bloco 4 do caixa: 🌙 Fechar o dia (lista de pendências, caixa aberto impede, motivo e PIN do dono para forçar).
// Código real (js/pdv-admin.js) num navegador simulado (jsdom). O servidor é de mentira. Nada sai deste computador.
// Rodar da pasta testes/cartao-online (tem os stubs): RAIZ=$(cd ../.. && pwd) NODE_PATH=<pasta com jsdom>/node_modules node --import ./stubs/registrar.mjs ../caixa-dia/teste-tela.mjs
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH.replace(/\/?$/, '/') : import.meta.url);
const { JSDOM } = require('jsdom');
const RAIZ = process.env.RAIZ;
let passou = 0, falhou = 0;
const ok = (c, n, extra = '') => { console.log(c ? '✔' : '✘', n, c ? '' : extra); c ? passou++ : falhou++; };
const espera = (ms = 20) => new Promise(r => setTimeout(r, ms));
const dom = new JSDOM('<!doctype html><html><body><div id="box"></div></body></html>', { url: 'https://loja.teste/painel', pretendToBeVisual: true });
const w = dom.window;
for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'location', 'Blob', 'localStorage', 'sessionStorage', 'CustomEvent'])
  try { globalThis[k] = w[k]; } catch (_) { Object.defineProperty(globalThis, k, { value: w[k], configurable: true }); }
w.HTMLElement.prototype.scrollIntoView = function () {};
globalThis.__avisos = [];
globalThis.__AppState = { lojaId: 'L1', lojaDados: { nome: 'Loja Teste' }, papelLoja: 'balcao' };
const cfg = await import(pathToFileURL(process.cwd() + '/stubs/config.mjs').href);
cfg.auth.currentUser = { getIdToken: async () => 'tok' };
// Servidor de mentira
let estado = null; const pedidos = [];
globalThis.fetch = async (url, op) => {
  const corpo = JSON.parse(op.body); pedidos.push(corpo);
  const r = (st, j) => ({ ok: st < 300, status: st, json: async () => j });
  if (corpo.acao === 'statusDia') return r(200, estado);
  if (corpo.acao === 'fecharDia') {
    if (estado.pendencias.length && (!corpo.forcar || (corpo.pin && corpo.pin !== '4321'))) return r(403, { erro: 'Fechar o dia com pendências precisa do PIN do dono.' });
    estado = { ...estado, fechado: { emMs: Date.UTC(2026, 11, 21, 2, 30), porNome: 'Gil', forcado: Boolean(corpo.forcar) } };
    return r(200, { ok: true });
  }
  return r(404, {});
};
const { painelFecharDia } = await import(RAIZ + '/js/pdv-admin.js');
const box = w.document.getElementById('box');
const $ = (s) => box.querySelector(s);
const totais = { caixas: 2, faturamentoCentavos: 13345, retiradoCentavos: 5000, diferencaCentavos: -200, comDiferenca: 1 };

// 1) Caixa aberto: botão desligado, aviso em vermelho
estado = { dia: '2026-12-20', fechado: null, totais, pendencias: [{ tipo: 'caixaAberto', bloqueia: true, texto: 'Caixa 2 está aberto (Bia). Feche o caixa antes.' }] };
await painelFecharDia(box); await espera();
ok(/Fechar o dia 20\/12/.test(box.textContent), 'título com o dia da loja');
ok($('.fd-bloqueia') && /Caixa 2 está aberto/.test($('.fd-bloqueia').textContent), 'caixa aberto aparece como impedimento');
$('[data-fechar-dia-btn]').click(); await espera();
ok(/Feche os caixas abertos primeiro/.test($('[data-fechar-dia-btn]').textContent) && /O dia ainda não pode fechar/.test(w.document.body.textContent), 'v295: botão travado mostra popup com o que fazer');
w.document.querySelector('[data-entendi]')?.click();
ok($('[data-forcar]').hidden, 'sem campo de motivo quando o caixa está aberto');
ok(/R\$ 133,45/.test(box.textContent) && /R\$ 50,00/.test(box.textContent), 'mostra faturamento e retirado do dia');

// 2) Pendências que passam com motivo e PIN do dono (gerente)
estado = { dia: '2026-12-20', fechado: null, totais, pendencias: [{ tipo: 'motoboy', texto: 'Rui encerrou e falta o acerto.' }, { tipo: 'equipe', texto: 'Pagar Ana: R$ 50,00 (venceu 18/12).' }] };
await painelFecharDia(box); await espera();
ok(box.querySelectorAll('.fd-pend').length === 2, 'lista as duas pendências');
ok(!$('[data-forcar]').hidden && $('[data-pin]'), 'gerente vê motivo e PIN do dono');
ok(/mesmo assim/.test($('[data-fechar-dia-btn]').textContent), 'botão diz "mesmo assim"');
pedidos.length = 0;
$('[data-fechar-dia-btn]').click(); await espera();
ok(/Explique/.test($('[data-erro-dia]').textContent) && !pedidos.length, 'sem motivo: pede para explicar e não chama o servidor');
$('[data-motivo]').value = 'motoboy acerta amanhã';
$('[data-fechar-dia-btn]').click(); await espera();
ok(/PIN do dono/.test($('[data-erro-dia]').textContent) && !pedidos.length, 'sem PIN: pede o PIN do dono');
$('[data-pin]').value = '1111';
$('[data-fechar-dia-btn]').click(); await espera();
ok(/PIN do dono/.test($('[data-erro-dia]').textContent) && !$('[data-fechar-dia-btn]').disabled, 'PIN errado: mostra o erro e deixa tentar de novo');
$('[data-pin]').value = '4321';
let recarregou = 0;
await painelFecharDia(box, () => { recarregou++; }); await espera();
$('[data-motivo]').value = 'motoboy acerta amanhã'; $('[data-pin]').value = '4321';
$('[data-fechar-dia-btn]').click(); await espera(40);
const ult = pedidos.filter(p => p.acao === 'fecharDia').pop();
ok(ult && ult.acao === 'fecharDia' && ult.forcar === true && ult.motivo === 'motoboy acerta amanhã' && ult.pin === '4321', 'manda forçar, motivo e PIN', JSON.stringify(ult));
ok(/Dia 20\/12 fechado/.test(box.textContent) && /por Gil/.test(box.textContent) && /com pendências/.test(box.textContent), 'depois mostra o dia fechado, com pendências');
ok(recarregou === 1 && globalThis.__avisos.some(a => /Dia fechado/.test(a)), 'avisa e atualiza o consolidado');

// 3) Dono, dia limpo: sem motivo nem PIN
globalThis.__AppState.papelLoja = 'dono';
estado = { dia: '2026-12-20', fechado: null, totais, pendencias: [] };
await painelFecharDia(box); await espera();
ok(/Caixas fechados, motoboys acertados/.test(box.textContent) && $('[data-forcar]').hidden && !$('[data-pin]'), 'dia limpo: só o botão');
pedidos.length = 0;
$('[data-fechar-dia-btn]').click(); await espera(40);
ok(pedidos[0] && pedidos[0].acao === 'fecharDia' && !pedidos[0].forcar && !('pin' in pedidos[0]), 'dono fecha sem PIN', JSON.stringify(pedidos[0]));

// 4) Erro do servidor ao abrir
globalThis.fetch = async () => ({ ok: false, status: 403, json: async () => ({ erro: 'Só o dono e o gerente fecham o dia.' }) });
await painelFecharDia(box); await espera();
ok(/Só o dono e o gerente/.test(box.textContent), 'mostra o erro do servidor');

console.log(`\n${passou} ok, ${falhou} falha(s)`);
process.exit(falhou ? 1 : 0);
