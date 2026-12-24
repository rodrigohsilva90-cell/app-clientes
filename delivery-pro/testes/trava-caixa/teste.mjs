// Teste da trava do Modo Caixa (v280). node testes/trava-caixa/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const pdv = ler('js/pdv.js'), router = ler('js/router.js'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v280', sw.includes("const CACHE_NAME = 'delivery-pro-v280';"));
conf('trava liga para operador preso', pdv.includes('if (travadoNoCaixa()) ligarQuiosque();'));
conf('router não destrava no reload', !router.includes("localStorage.removeItem('pdv_kiosk_lock')"));
conf('saída continua com PIN', pdv.includes('liberarSaidaCaixa'));
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
