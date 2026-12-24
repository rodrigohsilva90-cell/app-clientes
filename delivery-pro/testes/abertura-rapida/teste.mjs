// Teste da abertura rápida (v277). node testes/abertura-rapida/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const index = ler('index.html'), router = ler('js/router.js'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw atualizado', /^const CACHE_NAME = 'delivery-pro-v2\d\d';/m.test(sw));
conf('página guardada abre na hora', sw.includes('abre a cópia guardada NA HORA') && !sw.includes('setTimeout(usarCopia, 3000)'));
conf('login e loja ao mesmo tempo', router.includes('const authPronto = auth.authStateReady();') && router.includes('\nresolverRota();') && !router.includes('auth.authStateReady().then(resolverRota)'));
conf('espera o login antes de abrir a tela', (router.match(/await authPronto;/g) || []).length >= 2);
conf('preload do código do motoboy', index.includes("'/js/motoboy.js'") && index.includes("tela === 'motoboy'"));
conf('preload do Firebase', index.includes('firebase-firestore.js'));
conf('texto de abertura do entregador', index.includes('Abrindo o app do entregador...'));
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
