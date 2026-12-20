// Cópia do Worker para teste: login falso (o token é o próprio uid) e exporta o que o teste chama.
import fs from 'fs';
const [orig, destino] = process.argv.slice(2);
let w = fs.readFileSync(orig, 'utf8');
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, email: token + "@x.com", auth_time: Math.floor(Date.now()/1000) };\n');
w += '\nexport { minhasLojasApi, gerenciarEquipe, lojasDaPessoa, firestore };\n';
fs.writeFileSync(destino, w);
