// v330: PIN errado de hoje (26/12 08:04, Master, sem caixa, "Gerente Teste") entra nas Exceções.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
let ok = 0, falhas = 0;
const conf = (n, c, extra = '') => { if (c) ok++; else { falhas++; console.log('❌', n, extra); } };
const ler = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
conf('sw v330', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v330';"));
const worker = ler('worker/index.js');
conf('busca PIN direto pela ação', worker.includes("consultarIgual(base, 'auditoria', 'acao', 'PIN'"));
conf('busca mais novos primeiro', worker.includes("consultarMaiorIgual(base, 'auditoria', 'criadoEm'"));
conf('exceções sem busca crescente que corta os novos', worker.includes('v330: além da data/ID, busca PIN direto'));
let w = worker;
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now() / 1000) };\n');
w += '\nexport { periodoExcecoes, pinErradoDeLogs, emMsLogExcecao };\n';
const arq = join(mkdtempSync(join(tmpdir(), 'v330-')), 'worker.mjs');
writeFileSync(arq, w);
const { periodoExcecoes, pinErradoDeLogs } = await import(arq);
const deHoje = Date.parse('2026-12-26T03:00:00Z'), ateHoje = Date.parse('2026-12-27T03:00:00Z');
const p = periodoExcecoes(deHoje, ateHoje, Date.parse('2026-12-26T12:50:00Z'));
// Caso exato ao vivo: Master, sem caixa, motivo Gerente Teste, 08:04 local (11:04Z)
const real = { id: '1798283040000_abc123', acao: 'PIN', operadorNome: 'Master', papel: 'dono', terminalId: null,
  criadoEm: '2026-12-26T11:04:00.000Z', detalhes: { motivo: 'Gerente Teste', autorizado: false } };
const r1 = pinErradoDeLogs([real], p.deMs, p.ateMs);
conf('caso exato entra no Hoje', r1.length === 1 && r1[0].operador === 'Master' && r1[0].terminalId === null, JSON.stringify(r1));
// Variantes de formato que a Auditoria mostra e não podem sumir
const variantes = [
  { ...real, id: 'idAleatorioSemHora', criadoEm: '2026-12-26T11:04:00.000Z' },
  { ...real, id: 'x2', criadoEm: { seconds: 1798283040 } },
  { ...real, id: 'x3', criadoEm: 1798283040 },
  { ...real, id: 'x4', criadoEm: '1798283040000' },
  { ...real, id: '1798283040000_y', criadoEm: null },
  { ...real, id: 'x6', acao: undefined, tipo: 'pin' },
];
conf('variantes de formato entram', variantes.every(v => pinErradoDeLogs([v], p.deMs, p.ateMs).length === 1));
conf('PIN certo não entra', pinErradoDeLogs([{ ...real, detalhes: { motivo: 'x', autorizado: true } }], p.deMs, p.ateMs).length === 0);
conf('fora do período não entra', pinErradoDeLogs([{ ...real, criadoEm: '2026-12-20T11:04:00.000Z', id: '1797764640000_z' }], p.deMs, p.ateMs).length === 0);
const dup = pinErradoDeLogs([real, { ...real, id: '1766747060000_b' }], p.deMs, p.ateMs);
conf('duplicado no mesmo minuto conta 1', dup.length === 1 && dup[0].vezes === 2);
console.log(`excecoes-v330: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
