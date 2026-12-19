// Teste da tela "gaveta não bate" na abertura do caixa: código real de js/turno.js e js/pdv.js no jsdom, com dados falsos.
// Rodar: NODE_PATH=<pasta com jsdom> node teste-tela.mjs <pasta delivery-pro>   (precisa do jsdom: npm i jsdom@24)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH.replace(/\/?$/, '/') : import.meta.url);
const { JSDOM } = require('jsdom');
const DIR = process.argv[2] || new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const turno = readFileSync(DIR + '/js/turno.js', 'utf8'), pdv = readFileSync(DIR + '/js/pdv.js', 'utf8');
const ate = (src, ini, fim) => { const i = src.indexOf(ini); if (i < 0) throw new Error('não achei ' + ini); const f = src.indexOf(fim, i); return src.slice(i, f + fim.length); };
const pega = (src, ini) => ate(src, ini, ini.startsWith('const ') || ini.startsWith('export const') ? '\n};\n' : '\n}\n');
const fmt = (c) => 'R$ ' + ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
let ok = 0, falhou = 0;
const conf = (nome, cond, extra = '') => { if (cond) { ok++; console.log('OK  ', nome); } else { falhou++; console.log('FALHA', nome, extra); } };
const espera = (ms = 10) => new Promise(r => setTimeout(r, ms));

const analise = (extra = {}) => ({ origem: 'fechamento', esperadoCentavos: 10000, informadoCentavos: 15000, diferencaCentavos: 5000, semMotivo: false, motivoSugerido: 'retirada_ficou', pedePin: true,
  anterior: { numeroTurno: 6, fechou: 'Ana Souza', fechadoEmMs: Date.now() - 7200000, retiradaCentavos: 5000 },
  causas: [{ codigo: 'retirada_ficou', nivel: 'provavel', texto: 'A sobra de agora é exatamente o valor da retirada.' }, { codigo: 'tempo_fechado', nivel: 'possivel', texto: 'O caixa ficou fechado por 14 horas.' }],
  caminhos: [{ codigo: 'recontar', texto: 'Conte a gaveta de novo.' }, { codigo: 'tirar_retirada', texto: 'Tire R$ 50,00.' }, { codigo: 'registrar', texto: 'Abra com ele e escolha o motivo.' }],
  motivos: { contagem: 'Erro de contagem', retirada_ficou: 'A retirada ficou', nao_sei: 'Não sei o motivo' }, ...extra });

function ambiente({ api, extra = {} }) {
  const dom = new JSDOM('<!doctype html><body></body>');
  const d = dom.window.document;
  const log = { api: [], passagem: [], toasts: [], prompts: [], confirms: 0, gravou: [] };
  const ctxv = {
    document: d, esc: (v) => String(v ?? '').replace(/</g, '&lt;'), formatarCentavos: fmt, showToast: (m) => log.toasts.push(m),
    apiCaixa: async (c) => { log.api.push(c); return api(c); }, registrarPassagem: (...a) => log.passagem.push(a), AppState: { lojaId: 'L1', papelLoja: 'balcao' }, ...extra
  };
  const codigo = [pega(turno, 'const MOTIVOS_ABERTURA_APP ='), pega(turno, 'export async function conferirAbertura(').replace('export ', ''),
    pega(turno, 'function telaDivergenciaAbertura('), pega(turno, 'export async function registrarDivergenciaAbertura(').replace('export ', '')].join('\n');
  const fn = new Function(...Object.keys(ctxv), `${codigo}\nreturn { conferirAbertura, registrarDivergenciaAbertura };`)(...Object.values(ctxv));
  return { ...fn, d, log, ctxv };
}
const clicar = (d, sel) => { const b = d.querySelector(sel); if (!b) throw new Error('sem botão ' + sel); b.click(); };

// 1) Sobra = retirada: a tela mostra números, motivo provável, caminhos e os 3 botões
{
  const t = ambiente({ api: async () => analise() });
  const p = t.conferirAbertura({ api: t.ctxv.apiCaixa, informadoCentavos: 15000, terminalId: 'CX1' });
  await espera();
  const txt = t.d.body.textContent;
  conf('tela abre com o título de sobra', /Está sobrando dinheiro na gaveta/.test(txt));
  conf('mostra esperado, contado e diferença', /Esperado\s*R\$ 100,00/.test(txt) && /Você contou\s*R\$ 150,00/.test(txt) && /Sobram\s*R\$ 50,00/.test(txt), txt.slice(0, 300));
  conf('diz de onde vem o esperado (turno, quem fechou)', /último fechamento \(turno #06, Ana/.test(txt));
  conf('lista o motivo provável e o "pode ser"', /Provável\s*A sobra de agora/.test(txt) && /Pode ser\s*O caixa ficou fechado/.test(txt));
  conf('não diz "não deu para descobrir" quando há motivo provável', !/Não deu para descobrir/.test(txt));
  conf('lista os caminhos de correção na ordem', [...t.d.querySelectorAll('.ab-caminhos li')].map(l => l.textContent).join('|') === 'Conte a gaveta de novo.|Tire R$ 50,00.|Abra com ele e escolha o motivo.');
  conf('motivo já vem escolhido (o provável)', t.d.querySelector('[data-motivo]').value === 'retirada_ficou');
  conf('campo do PIN do supervisor (opcional) para o balcão', Boolean(t.d.querySelector('[data-pin]')));
  conf('botão de corrigir: tirar a retirada e abrir com o esperado', /Tirei a retirada: abrir com R\$ 100,00/.test(t.d.querySelector('[data-esperado]').textContent));
  conf('passou o terminal ao servidor', t.log.api[0].acao === 'conferirAbertura' && t.log.api[0].terminalId === 'CX1' && t.log.api[0].informadoCentavos === 15000);
  clicar(t.d, '[data-esperado]');
  const r = await p;
  conf('"Tirei a retirada" abre com R$ 100,00 e sem registrar diferença', r.acao === 'abrir' && r.fundoCentavos === 10000 && r.registrar === null && r.mostrou === true);
  conf('a tela some depois da escolha', !t.d.querySelector('.ab-overlay'));
}
// 2) Abrir e registrar com motivo, observação e PIN
{
  const t = ambiente({ api: async () => analise() });
  const p = t.conferirAbertura({ informadoCentavos: 15000 });
  await espera();
  t.d.querySelector('[data-motivo]').value = 'contagem';
  t.d.querySelector('[data-obs]').value = '  contei duas vezes  ';
  t.d.querySelector('[data-pin]').value = '4321';
  clicar(t.d, '[data-abrir]');
  const r = await p;
  conf('"Abrir com o contado" devolve o motivo, a observação e o PIN', r.acao === 'abrir' && r.fundoCentavos === 15000 && r.registrar.motivo === 'contagem' && r.registrar.obs === 'contei duas vezes' && r.registrar.pin === '4321' && r.esperadoCentavos === 10000, JSON.stringify(r));
  t.log.api.length = 0;
  t.ctxv.apiCaixa = undefined;
  const api2 = async (c) => { t.log.api.push(c); return { ok: true, registrado: true, conferidoPorSupervisor: true }; };
  await t.registrarDivergenciaAbertura({ api: api2, turnoId: 'T9', conf: r });
  conf('registra pelo servidor com o turno e o motivo', t.log.api[0] && t.log.api[0].acao === 'registrarAbertura' && t.log.api[0].turnoId === 'T9' && t.log.api[0].motivo === 'contagem' && t.log.api[0].pin === '4321');
  conf('avisa que ficou registrado e onde o dono vê', /registrada, conferida pelo supervisor\. O dono vê em Relatórios › Exceções/.test(t.log.toasts.at(-1)));
  await t.registrarDivergenciaAbertura({ api: async () => { throw new TypeError('sem rede'); }, turnoId: 'T9', conf: r });
  conf('sem internet ao registrar: grava os números pelo aparelho', t.log.passagem.length === 1 && t.log.passagem[0][0] === 'T9' && t.log.passagem[0][1] === 10000 && t.log.passagem[0][2] === 15000);
  await t.registrarDivergenciaAbertura({ api: async () => ({ ok: true, registrado: true, pinErrado: true }), turnoId: 'T9', conf: r });
  conf('PIN errado: avisa que registrou sem a conferência', /PIN do supervisor errado/.test(t.log.toasts.at(-1)));
}
// 2b) 19/12: abrir com valor diferente sem o PIN do supervisor não deixa
{
  const t = ambiente({ api: async () => analise() });
  const p = t.conferirAbertura({ informadoCentavos: 15000 });
  await espera();
  conf('o campo diz que o PIN do supervisor é obrigatório', /obrigatório/.test(t.d.querySelector('[data-pin]').closest('label').textContent));
  clicar(t.d, '[data-abrir]');
  await espera();
  conf('sem o PIN do supervisor: não abre e avisa', Boolean(t.d.querySelector('.ab-overlay')) && /supervisor digitar o PIN/.test(t.d.querySelector('[data-erro-ab]').textContent));
  t.d.querySelector('[data-pin]').value = '4321';
  clicar(t.d, '[data-abrir]');
  const r = await p;
  conf('com o PIN: segue (o servidor confere logo depois)', r.acao === 'abrir' && r.registrar.pin === '4321');
}
// 3) Contar de novo e cancelar
{
  const t = ambiente({ api: async () => analise() });
  let p = t.conferirAbertura({ informadoCentavos: 15000 });
  await espera(); clicar(t.d, '[data-recontar]');
  conf('"Contar de novo" volta para digitar', (await p).acao === 'recontar');
  p = t.conferirAbertura({ informadoCentavos: 15000 });
  await espera(); clicar(t.d, '[data-cancelar]');
  conf('✕ cancela (não abre)', (await p) === null);
  p = t.conferirAbertura({ informadoCentavos: 15000 });
  await espera(); t.d.dispatchEvent(new t.d.defaultView.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  conf('Esc cancela', (await p) === null);
}
// 4) Falta sem nenhum registro: diz claramente que não deu para descobrir
{
  const t = ambiente({ api: async () => analise({ informadoCentavos: 8000, diferencaCentavos: -2000, semMotivo: true, motivoSugerido: 'nao_sei', causas: [], pedePin: false }) });
  const p = t.conferirAbertura({ informadoCentavos: 8000 });
  await espera();
  const txt = t.d.body.textContent;
  conf('falta: título e "Faltam R$ 20,00"', /Está faltando dinheiro/.test(txt) && /Faltam\s*R\$ 20,00/.test(txt));
  conf('sem motivo: diz "Não deu para descobrir o motivo"', /Não deu para descobrir o motivo\. O sistema não tem nenhum registro que explique/.test(txt));
  conf('dono não vê campo de PIN', !t.d.querySelector('[data-pin]'));
  conf('sem motivo provável não oferece "abrir com o esperado"', !t.d.querySelector('[data-esperado]'));
  conf('motivo sugerido "não sei"', t.d.querySelector('[data-motivo]').value === 'nao_sei');
  clicar(t.d, '[data-cancelar]'); await p;
}
// 5) Sem diferença, caixa já aberto ou sem gaveta: nem mostra a tela
for (const [nome, resp] of [['sem diferença', { origem: 'fechamento', diferencaCentavos: 0, esperadoCentavos: 10000 }], ['caixa já aberto', { jaAberto: true, origem: null }], ['sem gaveta', { semGaveta: true, origem: null }], ['nada a comparar', { origem: null }]]) {
  const t = ambiente({ api: async () => resp });
  const r = await t.conferirAbertura({ informadoCentavos: 12000 });
  conf(`${nome}: abre direto, sem tela`, r.acao === 'abrir' && r.fundoCentavos === 12000 && r.registrar === null && r.mostrou === false && !t.d.querySelector('.ab-overlay'));
}
// 6) Sem internet: mostra a diferença com o que o aparelho sabe
{
  const t = ambiente({ api: async () => { throw new TypeError('Failed to fetch'); } });
  const p = t.conferirAbertura({ informadoCentavos: 9000, esperadoLocal: 10000, origemLocal: 'fechamento' });
  await espera();
  const txt = t.d.body.textContent;
  conf('sem internet: mostra a diferença e avisa que não consultou', /Faltam\s*R\$ 10,00/.test(txt) && /Sem internet agora: não foi possível ver o que o sistema registrou/.test(txt));
  conf('sem internet: o balcão também vê o PIN do supervisor (obrigatório)', Boolean(t.d.querySelector('[data-pin]')));
  t.d.querySelector('[data-pin]').value = '4321';
  clicar(t.d, '[data-abrir]');
  const r = await p;
  conf('sem internet: marca para gravar pelo aparelho', r.local === true && r.registrar && r.esperadoCentavos === 10000);
  await t.registrarDivergenciaAbertura({ api: async () => { throw new Error('não deveria chamar'); }, turnoId: 'T7', conf: r });
  conf('sem internet: grava os números pelo aparelho, sem chamar o servidor', t.log.passagem.length === 1 && t.log.passagem[0][2] === 9000);
  const t2 = ambiente({ api: async () => { throw new TypeError('x'); } });
  const r2 = await t2.conferirAbertura({ informadoCentavos: 9000, esperadoLocal: 9000, origemLocal: 'fechamento' });
  conf('sem internet e valor igual: abre direto', r2.acao === 'abrir' && r2.mostrou === false);
  const t3 = ambiente({ api: async () => { throw new TypeError('x'); } });
  const r3 = await t3.conferirAbertura({ informadoCentavos: 9000 });
  conf('sem internet e sem nada guardado: abre direto', r3.acao === 'abrir' && r3.mostrou === false);
}
// 7) Fundo padrão (caixa sem fechamento)
{
  const t = ambiente({ api: async () => analise({ origem: 'padrao', anterior: null, informadoCentavos: 5000, diferencaCentavos: -5000, motivoSugerido: 'fundo_diferente', causas: [{ codigo: 'sem_fechamento', nivel: 'registrado', texto: 'Este caixa ainda não tem fechamento.' }], motivos: { fundo_diferente: 'O fundo de troco de hoje é outro', nao_sei: 'Não sei' } }) });
  const p = t.conferirAbertura({ informadoCentavos: 5000 });
  await espera();
  const txt = t.d.body.textContent;
  conf('fundo padrão: explica que o esperado é o padrão da loja', /fundo de troco padrão da loja/.test(txt) && /Registrado\s*Este caixa ainda não tem fechamento/.test(txt) && !/Não deu para descobrir/.test(txt));
  conf('fundo padrão: motivo sugerido "fundo de hoje é outro"', t.d.querySelector('[data-motivo]').value === 'fundo_diferente');
  clicar(t.d, '[data-cancelar]'); await p;
}
// 8) Texto que vem do servidor não vira HTML
{
  const t = ambiente({ api: async () => analise({ causas: [{ codigo: 'x', nivel: 'registrado', texto: '<img src=x onerror=alert(1)>' }] }) });
  const p = t.conferirAbertura({ informadoCentavos: 15000 });
  await espera();
  conf('texto do servidor é escapado', !t.d.querySelector('.ab-causas img'));
  clicar(t.d, '[data-cancelar]'); await p;
}

// ---------- Painel: abrirCaixa (prompt → tela → abre → registra) ----------
async function painel({ bastao = 10000, padrao = 0, resp = [], respostas = [], opcoes = {}, acao = null }) {
  const t = ambiente({ api: async (c) => (c.acao === 'conferirAbertura' ? (respostas.length ? respostas.shift() : { origem: 'fechamento', diferencaCentavos: 0 }) : { ok: true, registrado: true }) });
  const reg = [];
  const extra = {
    lerBastao: async () => bastao, AppState: { lojaId: 'L1', lojaDados: { fundoTrocoPadraoCentavos: padrao } }, formatarCentavos: fmt,
    prompt: (m, d) => { t.log.prompts.push([m, d]); return resp.length ? resp.shift() : d; }, confirm: () => { t.log.confirms++; return true; },
    refEstado: () => ({}), showToast: (m) => t.log.toasts.push(m), getDoc: async () => ({ exists: () => false }), doc: () => ({ id: 'T1' }), collection: () => ({}), db: {},
    setDoc: async (r, dd) => t.log.gravou.push(dd), serverTimestamp: () => 0, auth: { currentUser: { uid: 'u' } }, navigator: { onLine: true },
    registrarPassagem: (...a) => t.log.passagem.push(a), apiCaixa: t.ctxv.apiCaixa,
    conferirAbertura: (o) => { const pr = t.conferirAbertura(o); if (acao) espera().then(() => { const a = acao.shift && acao.shift(); const pin = t.d.querySelector('[data-pin]'); if (pin) pin.value = '4321'; if (a) clicar(t.d, a); }); return pr; },
    registrarDivergenciaAbertura: (o) => { reg.push(o); return Promise.resolve(); },
    pinsAbertura: async (o) => { t.log.pins = [...(t.log.pins || []), o]; return { autorizacaoId: 'a'.repeat(24) }; }
  };
  const codigo = [pega(turno, 'const reaisParaCentavos ='), pega(turno, 'export async function abrirCaixa(').replace('export ', '')].join('\n');
  const fn = new Function(...Object.keys(extra), `${codigo}\nreturn abrirCaixa;`)(...Object.values(extra));
  const r = await fn(opcoes);
  return { r, t, reg };
}
{
  const p = await painel({ resp: ['150,00', '100,00'], respostas: [analise(), { origem: 'fechamento', diferencaCentavos: 0, esperadoCentavos: 10000 }], acao: ['[data-recontar]'] });
  conf('Painel: digitou 150 → tela → Contar de novo → pergunta de novo (campo vazio)', p.t.log.prompts.length === 2 && p.t.log.prompts[1][1] === '', JSON.stringify(p.t.log.prompts));
  conf('Painel: depois de recontar 100,00 abre sem registrar diferença', p.r === true && p.t.log.gravou[0].fundoTrocoCentavos === 10000 && !p.reg.length && !p.t.log.passagem.length);
  conf('Painel (19/12): valor igual pede só o PIN de quem abre', p.t.log.pins && p.t.log.pins[0].divergente === false);
}
{
  const p = await painel({ resp: ['150,00'], respostas: [analise()], acao: ['[data-abrir]'] });
  conf('Painel: abrir com o contado registra a diferença no turno aberto', p.r === true && p.t.log.gravou[0].fundoTrocoCentavos === 15000 && p.reg.length === 1 && p.reg[0].turnoId === 'T1' && p.reg[0].conf.registrar.motivo === 'retirada_ficou');
  conf('Painel (19/12): pede os PINs antes de abrir, com o do supervisor porque não bateu', p.t.log.pins && p.t.log.pins.length === 1 && p.t.log.pins[0].divergente === true && p.t.log.pins[0].informadoCentavos === 15000);
  conf('Painel (19/12): a diferença vai registrada com a autorização dos PINs', p.reg[0].conf.autorizacaoId === 'a'.repeat(24));
}
{
  const p = await painel({ resp: ['150,00'], respostas: [analise()], acao: ['[data-cancelar]'] });
  conf('Painel: ✕ na tela não abre o caixa', p.r === false && !p.t.log.gravou.length);
}
{
  const p = await painel({ resp: ['0'], respostas: [analise({ informadoCentavos: 0, diferencaCentavos: -10000, causas: [], semMotivo: true })], acao: ['[data-abrir]'] });
  conf('Painel: 0 com diferença não pergunta "gaveta vazia" de novo (a tela já perguntou)', p.r === true && p.t.log.confirms === 0 && p.t.log.gravou[0].fundoTrocoCentavos === 0);
}
{
  const p = await painel({ bastao: null, resp: ['0'] });
  conf('Painel: 0 sem nada para comparar continua pedindo a confirmação da gaveta vazia', p.r === true && p.t.log.confirms === 1);
}
{
  const p = await painel({ opcoes: { automatico: true } });
  conf('Painel: abertura automática continua sem perguntar nem conferir', p.r === true && p.t.log.prompts.length === 0 && !p.t.log.api.length);
  conf('Painel (19/12): abertura automática depois do login não pede PIN', !p.t.log.pins);
}
{
  const conf0 = { acao: 'abrir', fundoCentavos: 9000, registrar: { motivo: 'nao_sei' }, mostrou: true, esperadoCentavos: 10000, local: true };
  const p = await painel({ opcoes: { fundoTrocoCentavos: 9000, terminalId: 'CX1', divergencia: conf0 } });
  conf('Painel: PDV sem internet passa o que a tela decidiu e o painel registra', p.r === true && p.reg.length === 1 && p.reg[0].conf === conf0 && !p.t.log.passagem.length);
  const p2 = await painel({ opcoes: { fundoTrocoCentavos: 9000, terminalId: 'CX1' } });
  conf('Painel: valor vindo de fora sem a tela marca a diferença do jeito antigo', p2.r === true && p2.t.log.passagem.length === 1 && p2.t.log.passagem[0][1] === 10000);
}

// ---------- PDV: abrirTurno (prompt) e tela "Abrir turno" ----------
function montarPdv({ bastao = 10000, resp = [], conferir }) {
  const log = { prompts: [], confirms: 0, api: [], reg: [], passagem: [], toasts: [], caixa: [] };
  const ctxv = {
    terminal: { id: 'CX1', principal: true, possuiGavetaDinheiro: true, nome: 'CX1 - Balcão' },
    lerBastao: async () => bastao, AppState: { lojaDados: { fundoTrocoPadraoCentavos: 0 } }, formatarCentavos: fmt,
    prompt: (m, d) => { log.prompts.push([m, d]); return resp.length ? resp.shift() : d; }, confirm: () => { log.confirms++; return true; },
    showToast: (m) => log.toasts.push(m), apiPdv: async (c) => { log.api.push(c); if (log.semRede) throw new TypeError('x'); return { turnoId: 'T9', numeroTurno: 3 }; },
    registrarPassagem: (...a) => log.passagem.push(a), focarBusca: () => {}, abrirCaixa: async (o) => { log.caixa.push(o); return true; },
    auth: { currentUser: { uid: 'op1' } }, ctx: { nome: 'Rita' }, atualizarEstado: () => {}, turnoTerminal: null,
    conferirAbertura: async (o) => { log.conferiu = o; return conferir(o); }, registrarDivergenciaAbertura: (o) => log.reg.push(o), irParaCaixaAberto: () => {},
    ehDono: () => false, pinsAbertura: async (o) => { log.pins = [...(log.pins || []), o]; return { autorizacaoId: 'b'.repeat(24) }; }
  };
  const codigo = [ate(pdv, 'const nomeCurto =', '\n'), ate(pdv, 'const confirmarGavetaVazia =', '\n'), pega(pdv, 'const paraCentavos ='), pega(pdv, 'async function fundoSugerido('),
    ate(pdv, 'const conferirAberturaPdv =', "'padrao' : null) });\n"), pega(pdv, 'async function abrirTurno(')].join('\n');
  const fn = new Function(...Object.keys(ctxv), `${codigo}\nreturn { abrirTurno };`)(...Object.values(ctxv));
  return { ...fn, log };
}
{
  const fila = [{ acao: 'recontar' }, { acao: 'abrir', fundoCentavos: 9000, registrar: { motivo: 'contagem' }, mostrou: true, esperadoCentavos: 10000 }];
  const t = montarPdv({ resp: ['80,00', '90,00'], conferir: () => fila.shift() });
  const r = await t.abrirTurno();
  conf('PDV: Contar de novo pergunta outra vez, sem o valor antigo', t.log.prompts.length === 2 && t.log.prompts[1][1] === '');
  conf('PDV: manda o esperado guardado no aparelho (para sem internet)', t.log.conferiu.esperadoLocal === 10000 && t.log.conferiu.origemLocal === 'fechamento' && t.log.conferiu.informadoCentavos === 9000 && t.log.conferiu.terminalId === 'CX1');
  conf('PDV: abre com 90 e registra a diferença no turno do servidor', r === true && t.log.api[0].fundoTrocoCentavos === 9000 && t.log.reg.length === 1 && t.log.reg[0].turnoId === 'T9' && !t.log.passagem.length);
  conf('PDV (19/12): pede os PINs (com supervisor) e manda a autorização ao abrir o turno', t.log.pins[0].divergente === true && t.log.api[0].autorizacaoId === 'b'.repeat(24) && t.log.reg[0].conf.autorizacaoId === 'b'.repeat(24));
}
{
  const t = montarPdv({ resp: ['80,00'], conferir: () => null });
  conf('PDV: ✕ na tela não abre', (await t.abrirTurno()) === false && !t.log.api.length);
}
{
  const t = montarPdv({ resp: ['80,00'], conferir: () => ({ acao: 'abrir', fundoCentavos: 8000, registrar: { motivo: 'nao_sei' }, mostrou: true, esperadoCentavos: 10000 }) });
  t.log.semRede = true;
  const r = await t.abrirTurno();
  conf('PDV sem internet: abre pelo aparelho levando o que a tela decidiu', r === true && t.log.caixa[0].fundoTrocoCentavos === 8000 && t.log.caixa[0].divergencia && t.log.caixa[0].divergencia.registrar.motivo === 'nao_sei');
  conf('PDV sem internet: o painel não pede os PINs de novo', t.log.caixa[0].pinsConferidos === true);
}
{
  const t = montarPdv({ conferir: (o) => ({ acao: 'abrir', fundoCentavos: o.informadoCentavos, registrar: null, mostrou: false }) });
  const r = await t.abrirTurno();
  conf('PDV: valor igual abre sem tela e sem registro', r === true && t.log.api[0].fundoTrocoCentavos === 10000 && !t.log.reg.length && !t.log.passagem.length);
}
// Tela "Abrir turno" (portão)
async function portao({ bastao = 20000, digitar = null, conferir }) {
  const dom = new JSDOM('<!doctype html><body><div id="raiz"></div></body>');
  const d = dom.window.document;
  const log = { confirms: 0, abriu: [], conferiu: null };
  const abrirModal = (html) => { const el = d.createElement('div'); el.innerHTML = html; d.body.appendChild(el); el.querySelectorAll('form').forEach(fm => { for (const n of ['fundo', 'pin']) Object.defineProperty(fm, n, { get: () => fm.elements.namedItem(n) }); }); return { el, fechar: () => el.remove() }; };
  const ctxv = {
    raiz: d.getElementById('raiz'), terminal: { id: 'CX1', principal: true, possuiGavetaDinheiro: true, nome: 'CX1', turnoAtivoId: 'T9' },
    estado: { caixaAberto: false }, turnoDeOutro: () => null, temPinOperador: false, ctx: { nome: 'Rita' }, esc: (v) => String(v ?? ''),
    portao: null, sair: () => {}, abrirModal, registrarLog: () => {}, enviarLogs: async () => {}, signOut: async () => {}, auth: {}, location: {},
    apiPdv: async () => ({}), guardarPinLocal: async () => {}, chavePinLocal: () => '', hashLocal: async () => '', localStorage: { getItem: () => null },
    lerBastao: async () => bastao, AppState: { lojaDados: { fundoTrocoPadraoCentavos: 0 } }, formatarCentavos: fmt,
    confirm: () => { log.confirms++; return true; }, abrirTurno: async (f, c) => { log.abriu.push([f, c]); return true; },
    registrarPassagem: () => {}, Event: dom.window.Event,
    conferirAbertura: async (o) => { log.conferiu = o; return conferir(o); }, apiPdvX: null
  };
  const codigo = [ate(pdv, 'const nomeCurto =', '\n'), ate(pdv, 'const confirmarGavetaVazia =', '\n'), pega(pdv, 'const paraCentavos ='), pega(pdv, 'async function fundoSugerido('),
    ate(pdv, 'const conferirAberturaPdv =', "'padrao' : null) });\n"), pega(pdv, 'function mostrarPortao(')].join('\n');
  const mostrar = new Function(...Object.keys(ctxv), `${codigo}\nreturn mostrarPortao;`)(...Object.values(ctxv));
  mostrar();
  await espera(20);
  const f = d.querySelector('form');
  if (digitar !== null) f.fundo.value = digitar;
  await f.onsubmit({ preventDefault() {} });
  await espera(20);
  return { log, f, erro: (d.querySelector('[data-erro]') || {}).textContent || '' };
}
{
  const r = await portao({ digitar: '150,00', conferir: () => ({ acao: 'recontar' }) });
  conf('Tela de abertura: Contar de novo limpa o campo e não abre', r.f.fundo.value === '' && !r.log.abriu.length && /Conte a gaveta de novo/.test(r.erro));
  conf('Tela de abertura: confere com o que ficou no fechamento', r.log.conferiu.esperadoLocal === 20000 && r.log.conferiu.informadoCentavos === 15000);
}
{
  const c = { acao: 'abrir', fundoCentavos: 15000, registrar: { motivo: 'contagem' }, mostrou: true, esperadoCentavos: 20000 };
  const r = await portao({ digitar: '150,00', conferir: () => c });
  conf('Tela de abertura: abre com o contado e leva a decisão para registrar', r.log.abriu.length === 1 && r.log.abriu[0][0] === 15000 && r.log.abriu[0][1] === c);
}
{
  const r = await portao({ digitar: '', conferir: () => null });
  conf('Tela de abertura: ✕ na tela não abre', !r.log.abriu.length);
}
{
  const r = await portao({ bastao: null, digitar: '', conferir: (o) => ({ acao: 'abrir', fundoCentavos: o.informadoCentavos, registrar: null, mostrou: false }) });
  conf('Tela de abertura: campo vazio sem nada para comparar ainda pede a confirmação da gaveta vazia', r.log.confirms === 1 && r.log.abriu[0][0] === 0);
}
console.log(`\n${ok} certos, ${falhou} com falha`);
process.exit(falhou ? 1 : 0);
