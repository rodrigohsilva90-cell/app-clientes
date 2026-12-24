// Teste do aviso antes de sair para Waze/Google Maps (v275).
// node testes/aviso-externo-motoboy/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const src = readFileSync(fileURLToPath(new URL('../../js/motoboy.js', import.meta.url)), 'utf8');
const css = readFileSync(fileURLToPath(new URL('../../css/styles.css', import.meta.url)), 'utf8');
const sw = readFileSync(fileURLToPath(new URL('../../sw.js', import.meta.url)), 'utf8');
let ok = 0, falhas = 0;
const conf = (nome, cond) => { if (cond) ok++; else { falhas++; console.log('❌', nome); } };

// Os 4 links externos estão marcados (Waze, Maps, rota completa, próxima parada)
conf('4 links marcados', (src.match(/data-aviso-externo="/g) || []).length === 4);
conf('link do Waze marcado', src.includes('data-aviso-externo="Waze"'));
conf('aviso ligado na entrega ativa', src.includes('ligarAvisoExterno();'));
conf('clique é barrado antes de abrir', src.includes("a[data-aviso-externo]") && src.includes('e.preventDefault()'));
conf('css do aviso existe', css.includes('.mb-aviso-externo-card'));
conf('sw atualizado', /^const CACHE_NAME = 'delivery-pro-v2\d\d';/m.test(sw));

// Roda a função de verdade com um DOM de mentira
function pegar(nome) {
  const i = src.indexOf(`function ${nome}(`);
  let j = src.indexOf('{', i), n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } }
}
class El {
  constructor() { this.filhos = {}; this.ouvintes = {}; this.classList = { _s: new Set(), add(c){this._s.add(c)}, remove(c){this._s.delete(c)}, toggle(c){this._s.has(c)?this._s.delete(c):this._s.add(c)}, contains(c){return this._s.has(c)} }; }
  set innerHTML(v) { this._html = v; for (const m of v.matchAll(/data-(\w+)/g)) this.filhos[m[1]] = new El(); if (v.includes('data-passos')) this.filhos.passos.classList.add('hidden'); }
  get innerHTML() { return this._html; }
  querySelector(sel) { const m = sel.match(/data-(\w+)/); return m ? this.filhos[m[1]] : null; }
  addEventListener(tipo, fn) { this.ouvintes[tipo] = fn; }
  click() { this.ouvintes.click?.({ target: this }); }
  focus() {}
  remove() { this.removido = true; }
}
let overlayCriado = null, aberto = null, mapaCheioClicado = false;
const documentFalso = {
  querySelector: () => null,
  createElement: () => (overlayCriado = new El()),
  body: { appendChild() {} },
  getElementById: (id) => id === 'btn-mapa-cheio' ? { click: () => { mapaCheioClicado = true; } } : null,
};
const windowFalso = { open: (url) => { aberto = url; } };
const esc = (s) => String(s);
const mostrar = new Function('document', 'window', 'esc', pegar('mostrarAvisoExterno') + '\nreturn mostrarAvisoExterno;')(documentFalso, windowFalso, esc);

mostrar('https://waze.com/ul?ll=1,2&navigate=yes', 'Waze');
conf('aviso aparece', !!overlayCriado && overlayCriado.innerHTML.includes('cliente para de ver você'));
conf('nome do app no aviso', overlayCriado.innerHTML.includes('Waze'));
conf('não abriu o Waze ainda', aberto === null);
overlayCriado.filhos.dividir.click();
conf('passos da tela dividida abrem', !overlayCriado.filhos.passos.classList.contains('hidden'));
overlayCriado.filhos.ficar.click();
conf('ficar fecha e abre o mapa do app', overlayCriado.removido && mapaCheioClicado && aberto === null);

mostrar('https://www.google.com/maps/dir/?api=1', 'Google Maps');
overlayCriado.filhos.sair.click();
conf('sair mesmo assim abre o app externo', aberto === 'https://www.google.com/maps/dir/?api=1');

console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
