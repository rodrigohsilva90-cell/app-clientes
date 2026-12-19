// Monta uma cópia do Worker para teste: troca só o login do Google/Firebase por um falso e exporta as funções.
import fs from 'fs';
const [orig, destino] = process.argv.slice(2);
let w = fs.readFileSync(orig, 'utf8');
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now()/1000) };\n');
w += '\nexport { criarPedidoSeguro, configMercadoPago, pdvApi, webhookMercadoPago, sincronizarPagamento, configInfinitePay, webhookInfinitePay, verificarInfinitePay, acompanharPedido };\n';
fs.writeFileSync(destino, w);
