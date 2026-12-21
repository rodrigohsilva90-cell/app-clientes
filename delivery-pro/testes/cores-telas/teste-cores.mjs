// Cores do caixa e do app do motoboy (claro e noite): nenhuma letra difícil de ler, com qualquer cor de loja.
// Rodar da pasta delivery-pro: NODE_PATH=<pasta com jsdom>/node_modules node testes/cores-telas/teste-cores.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH.replace(/\/?$/, '/') : import.meta.url);
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://loja.teste/x/pdv' });
globalThis.document = dom.window.document; globalThis.getComputedStyle = dom.window.getComputedStyle; globalThis.localStorage = dom.window.localStorage;
const { corLegivel, contraste, textoSobre, aplicarCorDaTela, limparCorDaTela, aplicarTema } = await import('../../js/tema.js');
let ok = 0, falha = 0;
const conf = (c, n) => { console.log(c ? '✔' : '✘', n); c ? ok++ : falha++; };

// 1. 4.096 cores (passo de 17 em cada canal): a cor ajustada lê no fundo e no cartão, e o texto em cima dela também
const FC = ['#ffffff', '#e2e8f0', '#f8fafc', '#eef2f7'], FE = ['#0b1220', '#1e293b', '#0f172a', '#151f35'];
let pioresC = 99, pioresE = 99, pioresT = 99;
for (let r = 0; r < 256; r += 17) for (let g = 0; g < 256; g += 17) for (let b = 0; b < 256; b += 17) {
  const hex = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  const c = corLegivel(hex, false), e = corLegivel(hex, true);
  pioresC = Math.min(pioresC, ...FC.slice(0, 2).map(f => contraste(c, f)));
  pioresE = Math.min(pioresE, ...FE.slice(0, 2).map(f => contraste(e, f)));
  pioresT = Math.min(pioresT, contraste(c, textoSobre(c)), contraste(e, textoSobre(e)));
}
conf(pioresC >= 4.5, `claro: a cor da loja como letra lê no fundo e no cartão (pior ${pioresC.toFixed(2)})`);
conf(pioresE >= 4.5, `noite: a cor da loja como letra lê no fundo e no cartão (pior ${pioresE.toFixed(2)})`);
conf(pioresT >= 4.5, `letra em cima da cor da loja (pior ${pioresT.toFixed(2)})`);
conf(Math.min(...FC.map(f => contraste(corLegivel('#facc15', false), f))) >= 4.4, 'amarelo no caixa claro também lê no fundo #f8fafc/#eef2f7');

// 2. Cor que já lê bem não muda
conf(corLegivel('#1e3a8a', false) === '#1e3a8a', 'azul-escuro no claro fica igual');
conf(corLegivel('#facc15', true) === '#facc15', 'amarelo na noite fica igual');

// 3. aplicarCorDaTela usa a cor da loja e limpa ao sair
aplicarTema({ corPrimaria: '#facc15' });
const body = document.body;
aplicarCorDaTela(body, false);
const p = body.style.getPropertyValue('--primary');
conf(p && p !== '#facc15' && contraste(p, '#ffffff') >= 4.5, `caixa claro com loja amarela: ${p}`);
conf(body.style.getPropertyValue('--primary-text') === textoSobre(p), 'texto em cima da cor conferido');
aplicarCorDaTela(body, true);
conf(body.style.getPropertyValue('--primary') === '#facc15', 'noite com loja amarela: amarelo mesmo');
aplicarTema({ corPrimaria: '#000000' });
conf(contraste(body.style.getPropertyValue('--primary'), '#1e293b') >= 4.5, 'loja preta muda depois: a tela aberta recalcula (noite)');
limparCorDaTela(body);
conf(!body.style.getPropertyValue('--primary') && !body.dataset.corTela, 'ao sair do caixa a cor volta à da loja');

// 4. CSS: nenhuma regra com fundo na cor da loja e letra branca fixa
const css = readFileSync(new URL('../../css/styles.css', import.meta.url), 'utf8');
const ruins = css.split('\n').filter(l => /background:\s*var\(--primary[,)]/.test(l) && /(^|[;{\s])color:\s*(#fff\b|#ffffff\b|white\b)/i.test(l));
conf(ruins.length === 0, `sem letra branca fixa em cima da cor da loja (${ruins.length})`);
if (ruins.length) ruins.forEach(l => console.log('   ', l.slice(0, 120)));

// 5. Os dois arquivos usam a conta
const pdv = readFileSync(new URL('../../js/pdv.js', import.meta.url), 'utf8');
const mb = readFileSync(new URL('../../js/motoboy.js', import.meta.url), 'utf8');
conf(/aplicarCorDaTela\(document\.body, tema !== 'claro'\)/.test(pdv) && /limparCorDaTela\(document\.body\)/.test(pdv), 'caixa ajusta a cor no claro/escuro e limpa ao sair');
conf(/aplicarCorDaTela\(document\.body, noite\)/.test(mb) && /mb_tema/.test(mb) && /botaoLuzMotoboy/.test(mb), 'motoboy: botão Claro / Noite / Auto e cor ajustada');
console.log(`${ok} de ${ok + falha} ok`);
process.exit(falha ? 1 : 0);
