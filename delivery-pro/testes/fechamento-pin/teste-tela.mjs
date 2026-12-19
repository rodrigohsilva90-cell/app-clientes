// Tela do fechamento do turno com o PIN de quem fecha e o do supervisor: código real (js/fechamento.js) num navegador simulado (jsdom).
// O servidor é de mentira (responde como o /api/pdv selarFechamento). Nada sai deste computador.
// Rodar da pasta testes/cartao-online (tem os stubs): RAIZ=$(cd ../.. && pwd) NODE_PATH=<pasta com jsdom>/node_modules node --import ./stubs/registrar.mjs ../fechamento-pin/teste-tela.mjs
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
function abrir({ contado = 10000, dono = false, servidor }) {
  const chamadas = [];
  const p = telaRevisao({ r: resumo(), estado: { turnoId: 'T' + Math.random().toString(36).slice(2, 9), terminalId: 'CX1', operadorNome: 'Bia Lima', numeroTurno: 4 }, contado, cedulas: null, tentativas: 1,
    ocorrencias: [], acertosPendentes: false, operadorFechou: 'Bia Lima', podeVerGerencial: dono, liberarGerencial: async () => false, calcularLucro: async () => null, media: async () => null,
    corrigirPagamento: async () => false, aoSelar: async (snapshot, lucro, pins) => { chamadas.push({ snapshot, pins }); return servidor(pins, snapshot); } });
  return { p, chamadas };
}
const marcarChecklist = () => w.document.querySelectorAll('[data-chk]').forEach(i => { i.checked = true; });
const selar = async () => { $('[data-selar]').click(); await espera(); };
const erro = () => $('[data-erro]').textContent;
const fechar = () => { const x = $('[data-fechar]'); if (x) x.click(); };

// Servidor de mentira: Bia tem PIN 1111, supervisor 4321; esperado pelo servidor = 10000
const servidor = ({ semPin = false, esperadoSrv = 10000 } = {}) => (pins, s) => {
  if (semPin && !pins.criarPin) return { codigo: 'semPinCaixa', erro: 'Você ainda não tem o seu PIN do caixa. Crie o seu PIN para fechar.' };
  const pinBia = semPin ? pins.pinCaixa : '1111';
  if (!pins.pinCaixa) return { codigo: 'pinCaixa', erro: 'Digite o seu PIN para fechar o caixa.' };
  if (pins.pinCaixa !== pinBia) return { codigo: 'pinCaixa', erro: 'O seu PIN está errado.' };
  const naoBateu = s.diferencaCentavos !== 0 || s.contadoCentavos !== esperadoSrv;
  if (naoBateu && !pins.pinSupervisor) return { codigo: 'precisaSupervisor', erro: 'A gaveta não bateu: o PIN do supervisor é obrigatório para fechar.' };
  if (naoBateu && pins.pinSupervisor !== '4321') return { codigo: 'precisaSupervisor', erro: 'PIN do supervisor errado.' };
  return true;
};

// 1) Gaveta bateu: só o PIN de quem fecha
{
  const t = abrir({ servidor: servidor() });
  await espera();
  ok(Boolean($('[data-pin-meu]')), 'bateu: aparece o campo "Seu PIN"');
  ok(/Bia/.test($('[data-bloco-meu]').textContent), 'o campo diz de quem é o PIN (Bia)');
  ok($('[data-bloco-sup]').classList.contains('hidden'), 'bateu: o PIN do supervisor fica escondido');
  marcarChecklist();
  await selar();
  ok(t.chamadas.length === 0 && /Digite o seu PIN/.test(erro()), 'sem PIN: não envia e pede o PIN', erro());
  $('[data-pin-meu]').value = '12';
  await selar();
  ok(t.chamadas.length === 0, 'PIN com menos de 4 números: não envia');
  $('[data-pin-meu]').value = '9999';
  await selar();
  ok(t.chamadas.length === 1 && /errado/.test(erro()) && $('[data-pin-meu]').value === '', 'PIN errado: o servidor recusa, a tela avisa e limpa o campo', erro());
  ok(!$('[data-selar]').disabled && Boolean($('.fc-overlay')), 'a tela continua aberta para tentar de novo');
  $('[data-pin-meu]').value = '1111';
  await selar();
  const r = await t.p;
  ok(r === true && t.chamadas[1].pins.pinCaixa === '1111' && !t.chamadas[1].pins.pinSupervisor, 'PIN certo: fecha mandando só o PIN de quem fecha');
  ok(!$('.fc-overlay'), 'a tela some depois de selar');
}
// 2) Gaveta não bateu: o PIN do supervisor aparece e é obrigatório
{
  const t = abrir({ contado: 9000, servidor: servidor() });
  await espera();
  ok(!$('[data-bloco-sup]').classList.contains('hidden') && /não bateu/.test($('[data-bloco-sup]').textContent), 'não bateu: o campo do supervisor aparece já de cara');
  marcarChecklist();
  $('[data-just]').value = 'Troco dado a mais';
  $('[data-pin-meu]').value = '1111';
  await selar();
  ok(t.chamadas.length === 0 && /supervisor/.test(erro()), 'sem o PIN do supervisor: não envia', erro());
  $('[data-pin-sup]').value = '0000';
  await selar();
  ok(t.chamadas.length === 1 && /supervisor errado/.test(erro()) && $('[data-pin-sup]').value === '', 'supervisor errado: avisa e limpa o campo', erro());
  $('[data-pin-sup]').value = '4321';
  await selar();
  const r = await t.p;
  ok(r === true && t.chamadas[1].pins.pinCaixa === '1111' && t.chamadas[1].pins.pinSupervisor === '4321', 'os dois PINs certos: fecha');
}
// 3) O app achou que bateu, mas o servidor não: a tela mostra o campo do supervisor
{
  const t = abrir({ servidor: servidor({ esperadoSrv: 12000 }) });
  await espera();
  marcarChecklist();
  $('[data-pin-meu]').value = '1111';
  await selar();
  ok(t.chamadas.length === 1 && !$('[data-bloco-sup]').classList.contains('hidden') && /não bateu com o que o sistema registrou/.test($('[data-bloco-sup]').textContent), 'servidor diz que não bateu: aparece o campo do supervisor', $('[data-bloco-sup]').textContent);
  $('[data-pin-sup]').value = '4321';
  await selar();
  ok(await t.p === true, 'com o supervisor: fecha');
}
// 4) Quem ainda não tem PIN cria ali mesmo (duas vezes igual)
{
  const t = abrir({ servidor: servidor({ semPin: true }) });
  await espera();
  marcarChecklist();
  $('[data-pin-meu]').value = '3333';
  await selar();
  ok(!$('[data-bloco-criar]').classList.contains('hidden') && /Crie/.test(erro() + $('[data-bloco-criar]').textContent), 'sem PIN: a tela pede para criar (repetir o PIN)');
  $('[data-pin-meu]').value = '3333'; $('[data-pin-novo2]').value = '3334';
  await selar();
  ok(/diferentes/.test(erro()) && t.chamadas.length === 1, 'PINs diferentes: não envia', erro());
  $('[data-pin-novo2]').value = '3333';
  await selar();
  const r = await t.p;
  ok(r === true && t.chamadas[1].pins.criarPin === true && t.chamadas[1].pins.pinCaixa === '3333', 'PINs iguais: cria o PIN e fecha');
}
// 5) Dono: nenhum campo de PIN
{
  const t = abrir({ contado: 9000, dono: true, servidor: () => true });
  await espera();
  ok(!$('[data-pin-meu]') && !$('[data-pin-sup]'), 'dono: a tela não pede PIN nenhum');
  marcarChecklist();
  $('[data-just]').value = 'Contei errado';
  await selar();
  ok(await t.p === true && Object.keys(t.chamadas[0].pins).length === 0, 'dono fecha com diferença sem PIN');
}
// 6) Enter nunca sela (nem no campo do PIN)
{
  const t = abrir({ servidor: servidor() });
  await espera();
  marcarChecklist();
  $('[data-pin-meu]').value = '1111';
  $('[data-pin-meu]').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await espera();
  ok(t.chamadas.length === 0, 'Enter no campo do PIN não sela sozinho');
  fechar(); await t.p;
}
// 7) Contagem cega blindada
{
  const registrados = [];
  let falharRegistro = true;
  const p = contagemCega({ turnoId: 'TC' + Date.now(), esperado: 10000, registrar: async (c, t) => { registrados.push([c, t]); if (falharRegistro) throw new Error('Sem internet agora. Tente de novo quando a conexão voltar.'); return { ok: true }; } });
  await espera();
  const f = w.document.querySelector('.fc-modal');
  f.valor.value = '90,00';
  f.querySelector('button[type="submit"]').click(); await espera();
  const av = w.document.querySelector('[data-aviso]').textContent;
  ok(/não bateu/.test(av) && !/10,00|90,00|100,00|Faltou|Sobrou|-|\+/.test(av), '1ª contagem diferente: avisa sem mostrar valor nem se faltou ou sobrou', av);
  ok(registrados.length === 0, 'a 1ª contagem diferente não vai para o servidor (só pede para contar de novo)');
  f.querySelector('button[type="submit"]').click(); await espera();
  ok(registrados.length === 1 && registrados[0][0] === 9000 && registrados[0][1] === 2, 'confirmou: manda a contagem ao servidor antes de mostrar o esperado');
  ok(Boolean(w.document.querySelector('.fc-modal')) && /Não deu para registrar/.test(w.document.querySelector('[data-aviso]').textContent), 'sem internet: não segue (não mostra o esperado) e avisa');
  falharRegistro = false;
  f.querySelector('button[type="submit"]').click(); await espera();
  const r = await p;
  ok(r && r.contado === 9000 && !w.document.querySelector('.fc-modal'), 'registrou: segue para a revisão com o valor contado');
}
// 8) Janela dos PINs da abertura (js/turno.js pinsAbertura)
{
  const { pinsAbertura } = await import(RAIZ + '/js/turno.js');
  const chamadas = [];
  // servidor de mentira: Bia 1111, supervisor 4321, esperado 10000
  const api = async (c) => {
    chamadas.push(c);
    if (c.acao !== 'autorizarAbertura') return { ok: true };
    const erro = (m, codigo) => { const e = new Error(m); e.status = 403; e.codigo = codigo; throw e; };
    if (c.pinCaixa !== '1111') erro('O seu PIN está errado.', 'pinCaixa');
    if (c.informadoCentavos !== 10000 && !c.pinSupervisor) erro('O valor da abertura é diferente do esperado (R$ 100,00): o PIN do supervisor é obrigatório para abrir.', 'precisaSupervisor');
    if (c.informadoCentavos !== 10000 && c.pinSupervisor !== '4321') erro('PIN do supervisor errado.', 'precisaSupervisor');
    return { ok: true, autorizacaoId: 'c'.repeat(24), divergente: c.informadoCentavos !== 10000 };
  };
  globalThis.__AppState.papelLoja = 'balcao';
  let p = pinsAbertura({ api, informadoCentavos: 10000 });
  await espera();
  ok(Boolean($('[data-pin-meu]')) && !$('[data-pin-sup]'), 'abertura com valor igual: pede só o PIN de quem abre');
  $('[data-pin-meu]').value = '9999'; $('.ab-pins').dispatchEvent(new w.Event('submit', { cancelable: true })); await espera();
  ok(/errado/.test($('[data-erro]').textContent) && $('[data-pin-meu]').value === '', 'PIN errado: avisa e pede de novo');
  $('[data-pin-meu]').value = '1111'; $('.ab-pins').dispatchEvent(new w.Event('submit', { cancelable: true }));
  ok((await p).autorizacaoId === 'c'.repeat(24), 'PIN certo: devolve a autorização');
  // diferença: a tela da diferença já pegou o PIN do supervisor e o portão o do operador -> vai direto
  chamadas.length = 0;
  let r = await pinsAbertura({ api, informadoCentavos: 12000, divergente: true, pinCaixa: '1111', pinSupervisor: '4321' });
  ok(r.autorizacaoId && chamadas.length === 1 && !$('.ab-pins'), 'os dois PINs já digitados: confere direto, sem abrir a janela');
  // diferença sem saber (o aparelho achou que batia): o servidor pede o supervisor
  p = pinsAbertura({ api, informadoCentavos: 12000, pinCaixa: '1111' });
  await espera();
  ok(Boolean($('[data-pin-sup]')) && /obrigatório/.test($('[data-erro]').textContent), 'o servidor diz que não bateu: a janela pede o PIN do supervisor');
  $('[data-pin-sup]').value = '0000'; $('.ab-pins').dispatchEvent(new w.Event('submit', { cancelable: true })); await espera();
  ok(/supervisor errado/.test($('[data-erro]').textContent) && $('[data-pin-sup]').value === '', 'supervisor errado: avisa e limpa');
  $('[data-pin-sup]').value = '4321'; $('.ab-pins').dispatchEvent(new w.Event('submit', { cancelable: true }));
  ok((await p).autorizacaoId, 'supervisor certo: libera');
  // cancelar
  p = pinsAbertura({ api, informadoCentavos: 10000 }); await espera();
  $('[data-cancelar]').click();
  ok((await p) === null, 'Cancelar: não abre');
  // sem internet com diferença: não libera
  const semRede = async () => { throw new TypeError('Failed to fetch'); };
  p = pinsAbertura({ api: semRede, informadoCentavos: 12000, divergente: true, pinCaixa: '1111', pinSupervisor: '4321' }); await espera();
  ok(/Sem internet/.test($('[data-erro]').textContent) && Boolean($('.ab-pins')), 'sem internet com diferença: não deixa abrir (o supervisor precisa ser conferido online)');
  $('[data-cancelar]').click(); await p;
  // dono: nada
  globalThis.__AppState.papelLoja = 'dono';
  r = await pinsAbertura({ api, informadoCentavos: 12000, divergente: true });
  ok(r.dono === true && !$('.ab-pins'), 'dono: não pede PIN');
}
console.log(`\n${passou} de ${passou + falhou} passaram.`);
process.exit(falhou ? 1 : 0);
