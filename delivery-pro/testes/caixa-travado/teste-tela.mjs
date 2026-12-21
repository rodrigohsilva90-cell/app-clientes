// Tela do caixa travado (21/12/2026): código real de js/pdv.js (travadoNoCaixa, botaoSairPortao, liberarSaidaCaixa) no jsdom.
// Rodar: NODE_PATH=<pasta com jsdom> node teste-tela.mjs <pasta delivery-pro>   (npm i jsdom@24)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH.replace(/\/?$/, '/') : import.meta.url);
const { JSDOM } = require('jsdom');
const DIR = process.argv[2] || new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const pdv = readFileSync(DIR + '/js/pdv.js', 'utf8');
const ate = (src, ini, fim) => { const i = src.indexOf(ini); if (i < 0) throw new Error('não achei ' + ini); const f = src.indexOf(fim, i); return src.slice(i, f + fim.length); };
let ok = 0, falhou = 0;
const conf = (nome, cond, extra = '') => { if (cond) { ok++; console.log('OK  ', nome); } else { falhou++; console.log('FALHA', nome, extra); } };
const espera = (ms = 10) => new Promise(r => setTimeout(r, ms));
function ambiente({ papel = 'balcao', gerente = false, abreNoCaixa = true, liberadoAte = 0, api }) {
  const dom = new JSDOM('<!doctype html><body></body>');
  const d = dom.window.document;
  const chamadas = [];
  const AppState = { gerenteLoja: gerente, saidaCaixaAteMs: liberadoAte, lojaDados: abreNoCaixa ? {} : { balcaoAbreNoCaixa: false } };
  const abrirModal = (html, aoCancelar) => { const el = d.createElement('div'); el.innerHTML = html; d.body.appendChild(el); return { el, fechar: () => el.remove() }; };
  const apiPdv = async (c) => { chamadas.push(c); return api(c); };
  const codigo = [ate(pdv, 'const travadoNoCaixa =', 'Date.now()));\n'), ate(pdv, 'const botaoSairPortao =', "</button>');\n"), ate(pdv, 'function liberarSaidaCaixa() {', '\n}\n')].join('\n');
  const fn = new Function('ctx', 'AppState', 'abrirModal', 'apiPdv', `${codigo}\nreturn { travadoNoCaixa, botaoSairPortao, liberarSaidaCaixa };`)({ papel }, AppState, abrirModal, apiPdv);
  return { ...fn, d, AppState, chamadas };
}
// 1) Balcão (operador do caixa): sem "Sair do Modo Caixa"
{
  const t = ambiente({ api: async () => ({ ok: true }) });
  t.d.body.innerHTML = t.botaoSairPortao();
  const txt = t.d.body.textContent;
  conf('operador do caixa: travado', t.travadoNoCaixa() === true);
  conf('tela "Abrir turno" sem o botão "Sair do Modo Caixa"', !/Sair do Modo Caixa/.test(txt), txt);
  conf('mostra "Trocar operador" e o pedido de liberação do gerente', /Trocar operador/.test(txt) && /Gerente ou dono: liberar a saída/.test(txt), txt);
}
// 2) Gerente, dono, loja sem a trava e liberado: botão normal
for (const [nome, op] of [['gerente', { gerente: true }], ['dono', { papel: 'dono' }], ['loja que desligou "entra direto no caixa"', { abreNoCaixa: false }], ['liberado pelo gerente (dentro das 4 h)', { liberadoAte: Date.now() + 3600000 }]]) {
  const t = ambiente({ ...op, api: async () => ({}) });
  t.d.body.innerHTML = t.botaoSairPortao();
  conf(`${nome}: mostra "Sair do Modo Caixa"`, !t.travadoNoCaixa() && /Sair do Modo Caixa/.test(t.d.body.textContent));
}
{
  const t = ambiente({ liberadoAte: Date.now() - 1000, api: async () => ({}) });
  conf('liberação vencida: travado de novo', t.travadoNoCaixa() === true);
}
// 3) Liberar: PIN do gerente vai para o servidor e só sai com o "ok"
{
  const t = ambiente({ api: async (c) => { if (c.pin === '4444') return { ok: true, ateMs: Date.now() + 4 * 3600000 }; const e = new Error('PIN do supervisor errado.'); throw e; } });
  const p = t.liberarSaidaCaixa();
  await espera();
  conf('janela pede o PIN do gerente ou do dono', /Liberar a saída do caixa/.test(t.d.body.textContent));
  const inp = t.d.querySelector('[data-pin]'), form = t.d.querySelector('form');
  inp.value = '12'; form.dispatchEvent(new t.d.defaultView.Event('submit', { cancelable: true })); await espera();
  conf('PIN curto: pede o PIN sem chamar o servidor', t.chamadas.length === 0 && /Digite o PIN/.test(t.d.querySelector('[data-erro]').textContent));
  inp.value = '9999'; form.dispatchEvent(new t.d.defaultView.Event('submit', { cancelable: true })); await espera();
  conf('PIN errado: mostra o erro do servidor e não libera', t.chamadas.length === 1 && /errado/.test(t.d.querySelector('[data-erro]').textContent) && t.travadoNoCaixa());
  inp.value = '4444'; form.dispatchEvent(new t.d.defaultView.Event('submit', { cancelable: true }));
  const r = await p;
  conf('PIN certo: chama liberarSaidaCaixa e libera', r === true && t.chamadas[1].acao === 'liberarSaidaCaixa' && !t.travadoNoCaixa());
}
console.log(`\n${ok} de ${ok + falhou} ok`);
process.exit(falhou ? 1 : 0);
