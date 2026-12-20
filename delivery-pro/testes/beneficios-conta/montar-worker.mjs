// Cópia do Worker para teste: o token é "g:<uid>" (conta Google) ou "s:<uid>" (e-mail e senha); exporta a API da conta.
import fs from 'fs';
const [orig, destino] = process.argv.slice(2);
let w = fs.readFileSync(orig, 'utf8');
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { const [t, u] = String(token).split(":"); if (!u) throw new Error("x"); return { sub: u, email: u + "@x.com", name: u, firebase: { sign_in_provider: t === "g" ? "google.com" : "password" } };\n');
w += '\nexport { contaClienteApi, extraDaLoja, limparCupom };\n';
fs.writeFileSync(destino, w);
