// Monta uma cópia do Worker para teste: login falso; exporta o /api/pdv, o PIN do dono e a equipe.
import fs from 'fs';
const [orig, destino] = process.argv.slice(2);
let w = fs.readFileSync(orig, 'utf8');
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now()/1000) };\n');
w += '\nexport { pdvApi, pinDono, gerenciarEquipe };\n';
fs.writeFileSync(destino, w);
