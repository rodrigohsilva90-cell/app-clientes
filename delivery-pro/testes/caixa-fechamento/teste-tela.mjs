// Tela do bloco 2 do caixa: cartão e Pix às cegas na contagem, tolerância e PIN do supervisor (dono ou gerente).
// Código real (js/fechamento.js) num navegador simulado (jsdom). O servidor é de mentira. Nada sai deste computador.
// Rodar da pasta testes/cartao-online (tem os stubs): RAIZ=$(cd ../.. && pwd) NODE_PATH=<pasta com jsdom>/node_modules node --import ./stubs/registrar.mjs ../caixa-fechamento/teste-tela.mjs
import { createRequire } from 'node:module';
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH.replace(/\/?$/, '/') : import.meta.url);
const { JSDOM } = require('jsdom');
const RAIZ = process.env.RAIZ;
let passou = 0, falhou = 0;
const ok = (c, n, extra = '') => { console.log(c ? '✔' : '✘', n, c ? '' : extra); c ? passou++ : falhou++; };
const espera = (ms = 15) => new Promise(r => setTimeout(r, ms));
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://loja.teste/painel', pretendToBeVisual: true });
const w = dom.window;
for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'location', 'Blob', 'localStorage', 'sessionStorage', 'CustomEvent'])
  try { globalThis[k] = w[k]; } catch (_) { Object.defineProperty(globalThis, k, { value: w[k], configurable: true }); }
w.HTMLElement.prototype.scrollIntoView = function () {};
// jsdom não dá acesso aos campos do formulário pelo nome (form.valor); o navegador dá
Object.defineProperty(w.HTMLFormElement.prototype, 'valor', { get() { return this.elements.namedItem('valor'); } });
globalThis.__avisos = [];
globalThis.__AppState = { lojaId: 'L1', lojaDados: { nome: 'Loja Teste' } };
const { telaRevisao, contagemCega } = await import(RAIZ + '/js/fechamento.js');
const $ = (s) => w.document.querySelector(s);

const resumo = (esperado = 10000) => ({ dinheiroEsperadoCentavos: esperado, fundoTrocoCentavos: 10000, totalCentavos: 0, quantidade: 0, ticketMedioCentavos: 0,
  canais: { online: { pix: 0, cartao: 0 }, presencial: { dinheiro: 0, cartao: 0, pix: 0, outros: 0 } }, porCanal: { vitrine: 0, balcao: 0 }, motoboys: [], topProdutos: [],
  vendasDinheiroBrutoCentavos: 0, reforcosCentavos: 0, saidasGavetaCentavos: 0, estornosDinheiroCentavos: 0, pagamentosEquipeCentavos: 0, transferidoLiquidoCentavos: 0, dinheiroAReceberCentavos: 0, dinheiroPendenteMotoboyCentavos: 0 });

function abrir({ contado = 10000, tolerancia = 0, cartaoPix = null, servidor = () => true }) {
  const chamadas = [];
  const p = telaRevisao({ r: resumo(), estado: { turnoId: 'T' + Math.random().toString(36).slice(2, 9), terminalId: 'CX1', operadorNome: 'Bia Lima', numeroTurno: 4 }, contado, cedulas: null, tentativas: 1,
    ocorrencias: [], acertosPendentes: false, operadorFechou: 'Bia Lima', podeVerGerencial: false, liberarGerencial: async () => false, calcularLucro: async () => null, media: async () => null,
    corrigirPagamento: async () => false, tolerancia, cartaoPix, aoSelar: async (snapshot, lucro, pins) => { chamadas.push({ snapshot, pins }); return servidor(pins, snapshot); } });
  return { p, chamadas };
}
const marcarChecklist = () => w.document.querySelectorAll('[data-chk]').forEach(i => { i.checked = true; });
const selar = async () => { $('[data-selar]').click(); await espera(); };
const erro = () => $('[data-erro]').textContent;
const fechar = () => { const x = $('[data-fechar]'); if (x) x.click(); };
const supVisivel = () => !$('[data-bloco-sup]').classList.contains('hidden');

// 1) Contagem às cegas com cartão e Pix
{
  const registrados = [];
  const p = contagemCega({ turnoId: 'TCP' + Date.now(), esperado: 10000, cartaoPix: { cartao: 8000, pix: 3000 }, tolerancia: 0,
    registrar: async (c, t, cp) => { registrados.push([c, t, cp]); return { ok: true }; } });
  await espera();
  const f = $('.fc-modal');
  ok(Boolean($('[data-cp="cartao"]')) && Boolean($('[data-cp="pix"]')), 'contagem pede cartão e Pix');
  ok(!/80,00|30,00/.test(f.textContent), 'a tela da contagem não mostra quanto deveria ter de cartão e Pix');
  f.valor.value = '100,00';
  f.querySelector('button[type="submit"]').click(); await espera();
  ok(registrados.length === 0 && /cartão/.test(globalThis.__avisos.slice(-1)[0]), 'sem o cartão preenchido: não segue e pede o valor', globalThis.__avisos.slice(-1)[0]);
  $('[data-cp="cartao"]').value = '60,00';
  $('[data-cp="pix"]').value = '30,00';
  f.querySelector('button[type="submit"]').click(); await espera();
  const av = $('[data-aviso]').textContent;
  ok(/não bateu \(o cartão\)/.test(av) && !/60,00|80,00|20,00|Faltou|Sobrou/.test(av), '1ª contagem: diz que o cartão não bateu, sem mostrar valores', av);
  ok(registrados.length === 0, 'ainda não manda ao servidor (pede para conferir de novo)');
  f.querySelector('button[type="submit"]').click(); await espera();
  const r = await p;
  ok(registrados.length === 1 && registrados[0][0] === 10000 && registrados[0][2].cartao === 6000 && registrados[0][2].pix === 3000, 'confirmou: manda gaveta, cartão e Pix ao servidor', JSON.stringify(registrados));
  ok(r && r.cartao === 6000 && r.pix === 3000, 'devolve cartão e Pix contados para a revisão');
}
// 2) Contagem dentro da tolerância não pede recontagem
{
  const registrados = [];
  const p = contagemCega({ turnoId: 'TCT' + Date.now(), esperado: 10000, cartaoPix: { cartao: 8000, pix: 0 }, tolerancia: 500,
    registrar: async (c, t, cp) => { registrados.push([c, t, cp]); return { ok: true }; } });
  await espera();
  const f = $('.fc-modal');
  f.valor.value = '97,00'; $('[data-cp="cartao"]').value = '80,00'; $('[data-cp="pix"]').value = '0';
  f.querySelector('button[type="submit"]').click(); await espera();
  const r = await p;
  ok(r && r.contado === 9700 && registrados.length === 1, 'faltou R$ 3 com tolerância de R$ 5: segue sem pedir recontagem');
}
// 3) Sem cartão/Pix (loja desligou): só a gaveta
{
  const p = contagemCega({ turnoId: 'TSC' + Date.now(), esperado: 10000, registrar: async () => ({ ok: true }) });
  await espera();
  ok(!$('[data-cp="cartao"]'), 'loja sem cartão/Pix às cegas: só pede a gaveta');
  const f = $('.fc-modal'); f.valor.value = '100,00';
  f.querySelector('button[type="submit"]').click(); await espera();
  const r = await p;
  ok(r && r.cartao === undefined, 'resultado sem cartão e Pix');
}
// 4) Revisão: tolerância
{
  const { p, chamadas } = abrir({ contado: 9700, tolerancia: 500 });
  await espera();
  ok(/Dentro da tolerância/.test($('.fc-tela').textContent), 'revisão: mostra que a diferença está dentro da tolerância');
  ok(!supVisivel(), 'dentro da tolerância: não pede o PIN do supervisor');
  marcarChecklist();
  $('[data-pin-meu]').value = '1111';
  await selar();
  ok(chamadas.length === 0 && /Explique/.test(erro()), 'ainda pede a justificativa da diferença', erro());
  $('[data-just]').value = 'troco errado para um cliente';
  await selar();
  const r = await p;
  ok(r === true && chamadas.length === 1 && !chamadas[0].pins.pinSupervisor && chamadas[0].snapshot.toleranciaCentavos === 500, 'fecha só com o PIN de quem fecha', JSON.stringify(chamadas.map(c => c.pins)));
}
{
  const { p } = abrir({ contado: 9400, tolerancia: 500 });
  await espera();
  ok(supVisivel() && /dono ou de um gerente/.test($('[data-bloco-sup]').textContent), 'acima da tolerância: pede o PIN do supervisor (dono ou gerente)');
  fechar(); await p;
}
// 5) Revisão: cartão e Pix
{
  const { p, chamadas } = abrir({ contado: 10000, cartaoPix: { cartao: { contado: 6000, esperado: 8000 }, pix: { contado: 3000, esperado: 3000 } } });
  await espera();
  const txt = $('.fc-tela').textContent;
  ok(/Cartão: contado R\$ 60,00 · sistema R\$ 80,00/.test(txt) && /Pix: contado R\$ 30,00 · sistema R\$ 30,00/.test(txt), 'revisão mostra cartão e Pix contados e do sistema', txt.slice(0, 200));
  ok(supVisivel() && /o cartão não bateu/.test($('[data-motivo-sup]').textContent), 'cartão não bateu: pede o supervisor e diz o motivo', $('[data-motivo-sup]').textContent);
  marcarChecklist();
  $('[data-pin-meu]').value = '1111';
  $('[data-just]').value = 'maquininha do motoboy não fechou';
  await selar();
  ok(chamadas.length === 0 && /supervisor/.test(erro()), 'sem o PIN do supervisor: não envia', erro());
  $('[data-pin-sup]').value = '4444';
  await selar();
  const r = await p;
  ok(r === true && chamadas[0].pins.pinSupervisor === '4444' && chamadas[0].snapshot.cartaoPixContado.cartao.contadoCentavos === 6000, 'com o PIN do gerente: envia com cartão e Pix no fechamento', JSON.stringify(chamadas[0] && chamadas[0].snapshot.cartaoPixContado));
}
{
  const { p } = abrir({ contado: 10000, cartaoPix: { cartao: { contado: 8000, esperado: 8000 }, pix: { contado: 3000, esperado: 3000 } } });
  await espera();
  ok(!supVisivel() && !$('[data-just]'), 'tudo bateu (gaveta, cartão e Pix): nem supervisor nem justificativa');
  fechar(); await p;
}

console.log(`\n${passou} de ${passou + falhou} ok`);
process.exit(falhou ? 1 : 0);
