// Regras do Firestore para a conta do cliente (v237): ninguém grava clienteUid pelo app e ninguém lê as contas.
// Roda no emulador (porta 8089, projeto demo-regras).
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, getDoc } from 'firebase/firestore';
import fs from 'fs';
const env = await initializeTestEnvironment({ projectId: 'demo-regras', firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8089 } });
await env.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  await setDoc(doc(db, 'lojas/L1'), { nome: 'Loja' });
  await setDoc(doc(db, 'lojas/L1/equipe/dono1'), { papel: 'dono' });
  await setDoc(doc(db, 'lojas/L1/equipe/bal1'), { papel: 'balcao' });
  await setDoc(doc(db, 'lojas/L1/pedidos/v1'), { status: 'novo', totalCentavos: 3000, formaPagamento: 'dinheiro', canal: 'vitrine', clienteUid: 'ana' });
  await setDoc(doc(db, 'lojas/L1/contasClientes/ana'), { email: 'ana@exemplo.com', whatsapp: '11987654321' });
  await setDoc(doc(db, 'lojas/L1/clientes/11987654321'), { contaUid: 'ana', cashbackCentavos: 250 });
});
const dono = env.authenticatedContext('dono1').firestore();
const bal = env.authenticatedContext('bal1').firestore();
const ana = env.authenticatedContext('ana', { firebase: { sign_in_provider: 'google.com' } }).firestore();
let ok = 0, f = 0;
const t = async (nome, p) => { try { await p; ok++; console.log('✔', nome); } catch (e) { f++; console.log('✘', nome, e.message); } };
await t('balcão não troca a conta do pedido', assertFails(updateDoc(doc(bal, 'lojas/L1/pedidos/v1'), { clienteUid: 'bia' })));
await t('dono não troca a conta do pedido', assertFails(updateDoc(doc(dono, 'lojas/L1/pedidos/v1'), { clienteUid: 'bia' })));
await t('balcão ainda aceita o pedido', assertSucceeds(updateDoc(doc(bal, 'lojas/L1/pedidos/v1'), { status: 'preparo' })));
await t('balcão não cria venda com clienteUid', assertFails(setDoc(doc(bal, 'lojas/L1/pedidos/v2'), { status: 'novo', totalCentavos: 100, formaPagamento: 'dinheiro', operadorId: 'bal1', clienteUid: 'ana' })));
await t('balcão cria venda normal (sem clienteUid)', assertSucceeds(setDoc(doc(bal, 'lojas/L1/pedidos/v3'), { status: 'novo', totalCentavos: 100, formaPagamento: 'dinheiro', operadorId: 'bal1' })));
await t('cliente com conta Google não lê a conta dele direto', assertFails(getDoc(doc(ana, 'lojas/L1/contasClientes/ana'))));
await t('cliente com conta Google não grava a conta', assertFails(setDoc(doc(ana, 'lojas/L1/contasClientes/ana'), { email: 'x' })));
await t('cliente com conta Google não lê a ficha do cashback', assertFails(getDoc(doc(ana, 'lojas/L1/clientes/11987654321'))));
await t('cliente com conta Google não muda o saldo', assertFails(updateDoc(doc(ana, 'lojas/L1/clientes/11987654321'), { cashbackCentavos: 99999 })));
await t('cliente com conta Google não lê pedido', assertFails(getDoc(doc(ana, 'lojas/L1/pedidos/v1'))));
await t('balcão não lê as contas dos clientes', assertFails(getDoc(doc(bal, 'lojas/L1/contasClientes/ana'))));
console.log(`\n${ok} de ${ok + f} conferências certas`);
await env.cleanup();
if (f) process.exit(1);
