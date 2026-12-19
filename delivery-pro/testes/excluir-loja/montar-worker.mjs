// Cópia do Worker para teste: login falso (o token é o próprio uid), exporta o painel Master.
// MAX=n troca o limite de documentos por vez (para testar loja grande, que apaga em partes).
import fs from 'fs';
const [orig, destino] = process.argv.slice(2);
let w = fs.readFileSync(orig, 'utf8');
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now()/1000) };\n');
if (process.env.MAX) w = w.replace(/const EXCLUIR_MAX_DOCS = \d+;/, `const EXCLUIR_MAX_DOCS = ${Number(process.env.MAX)};`);
w += '\nexport { painelMaster };\n';
fs.writeFileSync(destino, w);
