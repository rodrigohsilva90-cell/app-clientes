// (19/12: a abertura com valor diferente do esperado agora passa pela tela da divergência, aqui imitada por telaFalsa;
//  o teste dela é testes/abertura-divergencia/teste-tela.mjs)
// Teste das 2 mudanças do caixa (fundo sugerido no PDV + confirmar abertura com R$ 0,00), com o código real extraído dos arquivos
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
const DIR = process.argv[2] || new URL('..', import.meta.url).pathname.replace(/\/$/, ''); // precisa do jsdom (npm i jsdom)
const pdv = readFileSync(DIR + '/js/pdv.js', 'utf8'), turno = readFileSync(DIR + '/js/turno.js', 'utf8');
const pega = (src, ini) => { const i = src.indexOf(ini); if (i < 0) throw new Error('não achei ' + ini); const fim = ini.startsWith('const ') ? '\n};\n' : '\n}\n'; const f = src.indexOf(fim, i); return src.slice(i, f + fim.length); };
const linha = (src, ini) => { const i = src.indexOf(ini); return src.slice(i, src.indexOf('\n', i) + 1); };
const fmt = (c) => 'R$ ' + ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
const telaFalsa = (log) => ({
  conferirAbertura: async (o) => (o.esperadoLocal != null && o.esperadoLocal !== o.informadoCentavos
    ? { acao: 'abrir', fundoCentavos: o.informadoCentavos, registrar: { motivo: 'nao_sei' }, mostrou: true, esperadoCentavos: o.esperadoLocal }
    : { acao: 'abrir', fundoCentavos: o.informadoCentavos, registrar: null, mostrou: false }),
  registrarDivergenciaAbertura: (o) => log.passagem.push([o.turnoId, o.conf.esperadoCentavos, o.conf.fundoCentavos])
});
const ateTxt = (src, ini, fim) => { const i = src.indexOf(ini); if (i < 0) throw new Error('não achei ' + ini); return src.slice(i, src.indexOf(fim, i) + fim.length); };
let ok = 0, falhou = 0;
const conf = (nome, cond, extra = '') => { if (cond) { ok++; console.log('OK  ', nome); } else { falhou++; console.log('FALHA', nome, extra); } };

// ---------- PDV: abrirTurno (prompt) ----------
function montarPdv({ bastao = null, padrao = 0, gaveta = true, resp = [], confirmar = true }) {
  const log = { prompts: [], confirms: 0, api: [], passagem: [], toasts: [] };
  const ctxv = {
    terminal: { id: 'CX1', principal: true, possuiGavetaDinheiro: gaveta, nome: 'CX1 - Balcão' },
    lerBastao: async () => bastao, AppState: { lojaDados: { fundoTrocoPadraoCentavos: padrao } }, formatarCentavos: fmt,
    prompt: (m, d) => { log.prompts.push([m, d]); return resp.length ? resp.shift() : d; },
    confirm: (m) => { log.confirms++; log.ultimoConfirm = m; return confirmar; },
    showToast: (m) => log.toasts.push(m), apiPdv: async (c) => { log.api.push(c); return { turnoId: 'T9', numeroTurno: 3 }; },
    registrarPassagem: (...a) => log.passagem.push(a), focarBusca: () => {}, abrirCaixa: async () => true,
    auth: { currentUser: { uid: 'op1' } }, ctx: { nome: 'Rita' }, atualizarEstado: () => {}, turnoTerminal: null,
    ehDono: () => false, pinsAbertura: async () => ({ autorizacaoId: 'a'.repeat(24) }), // 19/12: PINs da abertura (teste próprio em testes/fechamento-pin)
  };
  Object.assign(ctxv, telaFalsa(log));
  const codigo = [linha(pdv, 'const nomeCurto ='), linha(pdv, 'const confirmarGavetaVazia ='), pega(pdv, 'const paraCentavos ='), pega(pdv, 'async function fundoSugerido('), ateTxt(pdv, 'const conferirAberturaPdv =', "'padrao' : null) });\n"), pega(pdv, 'async function abrirTurno(')].join('\n');
  const fn = new Function(...Object.keys(ctxv), `${codigo}\nreturn { abrirTurno, fundoSugerido };`)(...Object.values(ctxv));
  return { ...fn, log };
}
{
  const t = montarPdv({ bastao: 15000 });
  const r = await t.abrirTurno();
  conf('PDV: prompt sugere o que ficou no último fechamento (150,00)', t.log.prompts[0][1] === '150,00', JSON.stringify(t.log.prompts));
  conf('PDV: prompt avisa quanto o último fechamento deixou', /deixou R\$ 150,00/.test(t.log.prompts[0][0]));
  conf('PDV: abriu com 150,00 sem pedir confirmação', r === true && t.log.api[0].fundoTrocoCentavos === 15000 && t.log.confirms === 0);
  conf('PDV: mesmo valor do fechamento não marca divergência', t.log.passagem.length === 0);
}
{
  const t = montarPdv({ bastao: null, padrao: 10000 });
  await t.abrirTurno();
  conf('PDV: sem fechamento anterior sugere o fundo padrão (100,00)', t.log.prompts[0][1] === '100,00');
}
{
  const t = montarPdv({ bastao: null, padrao: 0 });
  await t.abrirTurno();
  conf('PDV: sem nada guardado sugere 0,00 e pede confirmação', t.log.prompts[0][1] === '0,00' && t.log.confirms === 1, JSON.stringify(t.log));
  conf('PDV: texto da confirmação fala em gaveta vazia', /gaveta vazia/.test(t.log.ultimoConfirm || ''));
}
{
  // Sem nada para comparar: continua a confirmação da gaveta vazia (com fechamento anterior, quem pergunta é a tela da divergência)
  const t = montarPdv({ bastao: null, resp: ['0'], confirmar: false });
  const r = await t.abrirTurno();
  conf('PDV: digitou 0 e tocou Cancelar na confirmação: NÃO abre', r === false && t.log.api.length === 0);
}
{
  const t = montarPdv({ bastao: 15000, resp: ['0'], confirmar: true });
  const r = await t.abrirTurno();
  conf('PDV: digitou 0 e confirmou: abre com R$ 0,00', r === true && t.log.api[0].fundoTrocoCentavos === 0);
  conf('PDV: 0 diferente dos 150 do fechamento marca divergência na passagem', t.log.passagem.length === 1 && t.log.passagem[0][1] === 15000 && t.log.passagem[0][2] === 0);
}
{
  const t = montarPdv({ resp: ['abc'] });
  const r = await t.abrirTurno();
  conf('PDV: texto inválido continua recusado', r === false && t.log.api.length === 0 && /inválido/.test(t.log.toasts[0] || ''));
}
{
  const t = montarPdv({ gaveta: false });
  const r = await t.abrirTurno();
  conf('PDV: caixa sem gaveta abre sem perguntar e sem confirmar', r === true && t.log.prompts.length === 0 && t.log.confirms === 0 && t.log.api[0].fundoTrocoCentavos === 0);
}
{
  const t = montarPdv({});
  const r = await t.abrirTurno(0);
  conf('PDV: valor que já veio digitado da tela de abertura não pergunta de novo', r === true && t.log.prompts.length === 0 && t.log.confirms === 0);
}

// ---------- PDV: tela "Abrir turno" (portão) ----------
async function portao({ bastao = null, padrao = 0, digitar = null, confirmar = true }) {
  const dom = new JSDOM('<!doctype html><body><div id="raiz"></div></body>');
  const d = dom.window.document;
  const log = { confirms: 0, abriu: [], passagem: [] };
  const abrirModal = (html) => { const el = d.createElement('div'); el.innerHTML = html; d.body.appendChild(el); el.querySelectorAll('form').forEach(fm => { for (const n of ['fundo', 'pin']) Object.defineProperty(fm, n, { get: () => fm.elements.namedItem(n) }); }); return { el, fechar: () => el.remove() }; };
  const ctxv = {
    raiz: d.getElementById('raiz'), terminal: { id: 'CX1', principal: true, possuiGavetaDinheiro: true, nome: 'CX1', turnoAtivoId: 'T9' },
    estado: { caixaAberto: false }, turnoDeOutro: () => null, temPinOperador: false, ctx: { nome: 'Rita' }, esc: (v) => String(v ?? ''),
    portao: null, sair: () => {}, abrirModal, registrarLog: () => {}, enviarLogs: async () => {}, signOut: async () => {}, auth: {}, location: {},
    apiPdv: async () => ({}), guardarPinLocal: async () => {}, chavePinLocal: () => '', hashLocal: async () => '', localStorage: { getItem: () => null },
    lerBastao: async () => bastao, AppState: { lojaDados: { fundoTrocoPadraoCentavos: padrao } }, formatarCentavos: fmt,
    confirm: () => { log.confirms++; return confirmar; }, abrirTurno: async (f) => { log.abriu.push(f); return true; },
    registrarPassagem: (...a) => log.passagem.push(a), Event: dom.window.Event,
  };
  Object.assign(ctxv, telaFalsa(log), { abrirTurno: async (f, c) => { log.abriu.push(f); if (c && c.registrar) log.passagem.push(['T9', c.esperadoCentavos, f]); return true; } });
  const codigo = [linha(pdv, 'const nomeCurto ='), linha(pdv, 'const confirmarGavetaVazia ='), pega(pdv, 'const paraCentavos ='), pega(pdv, 'async function fundoSugerido('), ateTxt(pdv, 'const conferirAberturaPdv =', "'padrao' : null) });\n"), pega(pdv, 'function mostrarPortao(')].join('\n');
  const mostrar = new Function(...Object.keys(ctxv), `${codigo}\nreturn mostrarPortao;`)(...Object.values(ctxv));
  mostrar();
  await new Promise(r => setTimeout(r, 20));
  const f = d.querySelector('form');
  const sugerido = f.fundo.value;
  if (digitar !== null) f.fundo.value = digitar;
  f.onsubmit({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 20));
  return { sugerido, log, erro: (d.querySelector('[data-erro]') || {}).textContent || '' };
}
{
  const r = await portao({ bastao: 20000 });
  conf('Tela de abertura: traz o que ficou no último fechamento (200,00)', r.sugerido === '200,00');
  conf('Tela de abertura: abre com 200,00 sem confirmação', r.log.abriu[0] === 20000 && r.log.confirms === 0);
}
{
  const r = await portao({ padrao: 5000 });
  conf('Tela de abertura: sem fechamento anterior traz o fundo padrão (50,00)', r.sugerido === '50,00' && r.log.abriu[0] === 5000);
}
{
  const r = await portao({ confirmar: false });
  conf('Tela de abertura: campo vazio (= R$ 0) pede confirmação e Cancelar não abre', r.sugerido === '' && r.log.confirms === 1 && r.log.abriu.length === 0);
}
{
  const r = await portao({ bastao: 20000, digitar: '0,00', confirmar: true });
  conf('Tela de abertura: 0,00 confirmado abre com 0 e marca a divergência', r.log.abriu[0] === 0 && r.log.passagem.length === 1);
}

// ---------- Painel: abrirCaixa (turno.js) ----------
async function painel({ bastao = null, padrao = 0, resp = [], confirmar = true, opcoes = {} }) {
  const log = { prompts: [], confirms: 0, gravou: [] };
  const ctxv = {
    lerBastao: async () => bastao, AppState: { lojaId: 'L1', lojaDados: { fundoTrocoPadraoCentavos: padrao } }, formatarCentavos: fmt,
    prompt: (m, d) => { log.prompts.push([m, d]); return resp.length ? resp.shift() : d; }, confirm: () => { log.confirms++; return confirmar; },
    refEstado: () => ({}), showToast: () => {}, getDoc: async () => ({ exists: () => false }), doc: () => ({ id: 'T1' }), collection: () => ({}), db: {},
    setDoc: async (r, d) => log.gravou.push(d), serverTimestamp: () => 0, auth: { currentUser: { uid: 'u' } }, navigator: { onLine: true }, registrarPassagem: () => {}, pinsAbertura: async () => ({ autorizacaoId: 'a'.repeat(24) }),
    apiCaixa: async () => ({}), passagem: []
  };
  Object.assign(ctxv, telaFalsa(ctxv));
  const codigo = [pega(turno, 'const reaisParaCentavos ='), pega(turno, 'export async function abrirCaixa(').replace('export ', '')].join('\n');
  const fn = new Function(...Object.keys(ctxv), `${codigo}\nreturn abrirCaixa;`)(...Object.values(ctxv));
  const r = await fn(opcoes);
  return { r, log };
}
{
  const p = await painel({ bastao: 8000 });
  conf('Painel: com 80,00 sugerido abre sem confirmação', p.r === true && p.log.confirms === 0 && p.log.gravou[0].fundoTrocoCentavos === 8000);
}
{
  const p = await painel({ resp: ['0'], confirmar: false });
  conf('Painel: 0 e Cancelar na confirmação não abre', p.r === false && p.log.gravou.length === 0);
}
{
  const p = await painel({ resp: ['0'], confirmar: true });
  conf('Painel: 0 confirmado abre com R$ 0,00', p.r === true && p.log.gravou[0].fundoTrocoCentavos === 0);
}
{
  const p = await painel({ opcoes: { automatico: true } });
  conf('Painel: abertura automática (depois do login) continua sem perguntar', p.r === true && p.log.prompts.length === 0 && p.log.confirms === 0);
}
{
  const p = await painel({ opcoes: { fundoTrocoCentavos: 0, terminalId: 'CX1' } });
  conf('Painel: valor vindo do PDV sem internet não pergunta de novo', p.r === true && p.log.confirms === 0);
}
console.log(`\n${ok} certos, ${falhou} com falha`);
process.exit(falhou ? 1 : 0);
