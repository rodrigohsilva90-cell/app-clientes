// Cópia do Worker para o teste da validade do cashback (20/12/2026): login falso e funções exportadas.
// Token "g-<uid>" = conta Google do cliente; "e-<uid>" = login de e-mail e senha; outro texto = equipe da loja (uid = o texto).
import fs from 'fs';
const [orig, destino] = process.argv.slice(2);
let w = fs.readFileSync(orig, 'utf8');
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', `async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x");
  if (/^[ge]-/.test(token)) return { sub: token.slice(2), email: token.slice(2) + '@exemplo.com', name: 'Cliente ' + token.slice(2), firebase: { sign_in_provider: token[0] === 'g' ? 'google.com' : 'password' }, auth_time: Math.floor(Date.now()/1000) };
  return { sub: token, firebase: { sign_in_provider: 'password' }, auth_time: Math.floor(Date.now()/1000) };
`);
w += "\nexport { criarPedidoSeguro, carimbarPedido, consultarCashback, contaClienteApi, marketingDono, extraDaLoja, cfgCashback, validadeDoCashback };\n";
fs.writeFileSync(destino, w);
