// Bloco 1 do login (20/12/2026): atalho "Ir para o painel" (função mostrarAtalhoPainel de js/router.js) com uma página de mentira.
// Rodar: node teste-atalho.mjs ../../js/router.js
import fs from 'fs';
const src = fs.readFileSync(process.argv[2], 'utf8');
const ini = src.indexOf('function mostrarAtalhoPainel(');
const fim = src.indexOf('\n}\n', ini) + 3;
const els = new Map();
const pai = { filhos: [], insertBefore(a, b) { this.filhos.splice(this.filhos.indexOf(b), 0, a); els.set(a.id, a); } };
const authBtn = { parentNode: pai }; pai.filhos.push(authBtn);
globalThis.document = {
  getElementById: id => (els.has(id) && pai.filhos.includes(els.get(id)) ? els.get(id) : null),
  createElement: () => ({ remove() { pai.filhos.splice(pai.filhos.indexOf(this), 1); els.delete(this.id); } })
};
const mostrar = new Function(src.slice(ini, fim) + '\nreturn mostrarAtalhoPainel;')();
let ok = 0, f = 0;
const c = (n, cond, x = '') => { if (cond) { ok++; console.log('✔', n); } else { f++; console.log('✘', n, x); } };
mostrar({ slug: 'pizza-boa', inicio: 'painel' }, authBtn);
let a = document.getElementById('btn-ir-painel');
c('equipe logada na página da loja: aparece "Ir para o painel"', a && a.href === '/pizza-boa/painel' && /painel/.test(a.textContent) && pai.filhos.indexOf(a) === 0, JSON.stringify(a));
mostrar({ slug: 'pizza-boa', inicio: 'motoboy' }, authBtn);
a = document.getElementById('btn-ir-painel');
c('motoboy: leva ao app do motoboy, sem repetir o botão', a.href === '/pizza-boa/motoboy' && pai.filhos.length === 2, JSON.stringify(pai.filhos.length));
mostrar(null, authBtn);
c('saiu (ou não é página de loja): o atalho some', !document.getElementById('btn-ir-painel') && pai.filhos.length === 1);
mostrar({ slug: '../x', inicio: 'painel' }, authBtn);
c('endereço de loja estranho: não mostra', !document.getElementById('btn-ir-painel'));
console.log(`\n${ok} de ${ok + f} ok`);
process.exit(f ? 1 : 0);
