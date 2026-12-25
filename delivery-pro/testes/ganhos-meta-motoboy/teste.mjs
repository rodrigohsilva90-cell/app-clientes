// Teste dos ganhos de hoje e meta do dia (v276). node testes/ganhos-meta-motoboy/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const fin = readFileSync(fileURLToPath(new URL('../../js/motoboy-financeiro.js', import.meta.url)), 'utf8');
const mot = readFileSync(fileURLToPath(new URL('../../js/motoboy.js', import.meta.url)), 'utf8');
const worker = readFileSync(fileURLToPath(new URL('../../worker/index.js', import.meta.url)), 'utf8');
const sw = readFileSync(fileURLToPath(new URL('../../sw.js', import.meta.url)), 'utf8');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('servidor manda ganhosHojeCentavos', worker.includes('ganhosHojeCentavos: corridasHojeCentavos + diariaHojeCentavos + bonusHojeCentavos'));
conf('faixa no topo', mot.includes('mb-ganhos-faixa'));
conf('sw atualizado', /^const CACHE_NAME = 'delivery-pro-v2\d\d';/m.test(sw));

// Roda desenharHoje de verdade com dados de mentira
function pegar(src, nome) {
  const i = src.indexOf(`function ${nome}(`);
  let j = src.indexOf('{', i), n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } }
}
const val = (c) => 'R$ ' + (Number(c || 0) / 100).toFixed(2).replace('.', ',');
const esc = (s) => String(s ?? '');
const desenharHoje = new Function('esc', 'skeleton', 'estadoVazio', 'localStorage', 'hora', 'historicoHtml', 'abrirMetaPessoal',
  pegar(fin, 'selo') + '\n' + pegar(fin, 'historicoHtml') + '\n' + pegar(fin, 'desenharHoje') + '\nreturn desenharHoje;')(
  esc, () => '', (o) => o.titulo, { getItem: () => null, setItem() {}, removeItem() {} }, () => '20:00', null, () => {});
const box = { innerHTML: '', querySelector: () => null };
const lista = Array.from({ length: 12 }, (_, i) => ({ numero: 100 + i, bairro: 'Centro', etapa: i < 9 ? 'a_receber' : 'pago', repasseCentavos: 800, em: '2026-12-23T20:00:00Z' }));
desenharHoje(box, { hoje: '2026-12-23', hojeLista: lista, meta: 15, bonusMetaCentavos: 3000, ganhosHojeCentavos: 14600, diariaHojeCentavos: 5000, bonusHojeCentavos: 0 }, val);
conf('mostra ganhos de hoje', box.innerHTML.includes('Ganhos de hoje') && box.innerHTML.includes('R$ 146,00'));
conf('mostra meta 12/15', box.innerHTML.includes('12 / 15 entregas'));
conf('faltam 3 para o bônus', box.innerHTML.includes('Faltam <strong>3 entregas</strong>') && box.innerHTML.includes('R$ 30,00'));
conf('barra em 80%', box.innerHTML.includes('width:80%'));
conf('média por entrega', box.innerHTML.includes('média R$ 8,00 por entrega'));
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
