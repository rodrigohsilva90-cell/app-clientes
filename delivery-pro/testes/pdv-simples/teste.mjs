// Teste do PDV simples (v279). node testes/pdv-simples/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const pdv = ler('js/pdv.js'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw atualizado', /^const CACHE_NAME = 'delivery-pro-v2\d\d';/m.test(sw));
conf('botão Mais existe', pdv.includes('data-mais') && pdv.includes('☰ Mais'));
conf('raros no menu', ['cadastro','estoque','sangria','reimprimir'].every((t) => pdv.includes(`data-tecla="${t}"`)));
conf('histórico e fechar turno no menu', pdv.includes('data-historico') && pdv.includes('data-sair'));
conf('atalhos de toda hora ficam', ['busca','cliente','pagamento','ajuste','limpar'].every((t) => pdv.includes(`data-tecla="${t}"`)));
conf('sem barra de atalhos raros', !pdv.includes('pdv-atalho-2'));
conf('busca curta', pdv.includes('Buscar produto ou bipar o código'));
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
