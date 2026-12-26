// v331: registro real 26/12 08:04 — desativar Gerente Teste gravado como PIN na v321
// (EQUIPE_DESATIVADA fora da lista de ações, fallback PIN), sem autorizado/motivo/caixa.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
let ok = 0, falhas = 0;
const conf = (n, c, extra = '') => { if (c) ok++; else { falhas++; console.log('❌', n, extra); } };
const ler = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
conf('sw v331', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v331';"));
const worker = ler('worker/index.js'), tela = ler('js/pdv-admin.js');
conf('ações de equipe na lista', worker.includes("'EQUIPE_DESATIVADA', 'EQUIPE_REATIVADA'"));
conf('tela nomeia equipe', tela.includes('EQUIPE_ALTERADA') && tela.includes('Desativou pessoa da equipe'));
conf('tela PIN ERRADO só com autorizado false', tela.includes("d.autorizado === false) partes.push('🚨 PIN ERRADO')"));
let w = worker;
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now() / 1000) };\n');
w += '\nexport { periodoExcecoes, pinErradoDeLogs, acaoLogNormalizada };\n';
const arq = join(mkdtempSync(join(tmpdir(), 'v331-')), 'worker.mjs');
writeFileSync(arq, w);
const { periodoExcecoes, pinErradoDeLogs, acaoLogNormalizada } = await import(arq);
const p = periodoExcecoes(Date.parse('2026-12-26T03:00:00Z'), Date.parse('2026-12-27T03:00:00Z'), Date.parse('2026-12-26T13:00:00Z'));
// Registro exato investigado (pessoaId fictício no teste)
const real = { id: '1798283040000_abc', acao: 'PIN', operadorNome: 'Master', papel: 'dono', terminalId: null,
  autorizadoPorSupervisor: 'Dono', criadoEm: '2026-12-26T11:04:00.000Z',
  detalhes: { pessoaId: 'pessoa-teste', nome: 'Gerente Teste', tipo: 'equipe' } };
conf('registro real reclassificado como equipe', acaoLogNormalizada(real) === 'EQUIPE_ALTERADA');
conf('registro real NÃO é PIN errado nas Exceções', pinErradoDeLogs([real], p.deMs, p.ateMs).length === 0);
// PIN errado de verdade, sem caixa e sem contexto, entra sempre
const pinReal = { ...real, id: '1798283100000_def', detalhes: { autorizado: false } };
conf('PIN errado sem caixa/contexto entra', pinErradoDeLogs([pinReal], p.deMs, p.ateMs).length === 1);
const pinMotivo = { ...real, id: '1798283160000_ghi', detalhes: { motivo: 'fechar caixa', autorizado: false } };
conf('PIN errado com motivo entra', pinErradoDeLogs([pinMotivo], p.deMs, p.ateMs).length === 1);
conf('PIN certo não entra', pinErradoDeLogs([{ ...pinReal, detalhes: { autorizado: true } }], p.deMs, p.ateMs).length === 0);
console.log(`excecoes-v331: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
