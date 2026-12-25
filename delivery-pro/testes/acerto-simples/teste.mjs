// Teste da aba Acerto simples (v278). node testes/acerto-simples/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const mot = ler('js/motoboy.js'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw atualizado', /^const CACHE_NAME = 'delivery-pro-v2\d\d';/m.test(sw));
conf('quanto vai receber em destaque', mot.includes('Você ainda tem para receber no acerto'));
conf('quanto entrega no caixa', mot.includes('A entregar no caixa (pendente)'));
conf('detalhes escondidos', mot.includes('Ver os detalhes da conta'));
conf('meta não duplica no acerto', !mot.includes('class="mb-meta"><div class="mb-meta-barra"'));
conf('botões preservados', ['data-olho', 'data-divergencia', 'data-salvar-pix', 'data-encerrar'].every((a) => mot.includes(a)));
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
