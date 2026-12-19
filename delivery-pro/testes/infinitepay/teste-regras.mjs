// Regras do Firestore da InfinitePay (emulador): só o servidor liga a InfinitePay e grava os dados do pagamento.
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import fs from 'fs';
const env = await initializeTestEnvironment({ projectId: 'demo-regras', firestore: { rules: fs.readFileSync(process.env.REGRAS || new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8089 } });
await env.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  await setDoc(doc(db, 'lojas/L1'), { nome: 'Loja' });
  await setDoc(doc(db, 'lojas/L1/equipe/dono1'), { papel: 'dono' });
  await setDoc(doc(db, 'lojas/L1/equipe/bal1'), { papel: 'balcao' });
  await setDoc(doc(db, 'lojas/L1/pedidos/i1'), { status: 'novo', totalCentavos: 3500, formaPagamento: 'pix', pagamentoStatus: 'aprovado', pagamentoOnline: 'infinitepay', infinitePay: { transactionNsu: 'n1', metodo: 'pix' } });
});
const dono = env.authenticatedContext('dono1').firestore();
const bal = env.authenticatedContext('bal1').firestore();
let ok = 0, f = 0;
const t = async (nome, p) => { try { await p; ok++; console.log('✔', nome); } catch (e) { f++; console.log('✘', nome, e.message); } };
await t('dono não liga a InfinitePay direto no banco', assertFails(updateDoc(doc(dono, 'lojas/L1'), { infinitePayOnline: true })));
await t('dono continua mudando o nome da loja', assertSucceeds(updateDoc(doc(dono, 'lojas/L1'), { nome: 'Loja 2' })));
await t('balcão não muda os dados do pagamento da InfinitePay', assertFails(updateDoc(doc(bal, 'lojas/L1/pedidos/i1'), { infinitePay: { transactionNsu: 'n9' } })));
await t('dono não muda os dados do pagamento da InfinitePay', assertFails(updateDoc(doc(dono, 'lojas/L1/pedidos/i1'), { infinitePay: { pagoDepoisDeCancelar: true } })));
await t('balcão ainda aceita o pedido pago na InfinitePay', assertSucceeds(updateDoc(doc(bal, 'lojas/L1/pedidos/i1'), { status: 'preparo' })));
await t('balcão não cria venda com dados da InfinitePay', assertFails(setDoc(doc(bal, 'lojas/L1/pedidos/i2'), { status: 'novo', totalCentavos: 100, formaPagamento: 'pix', infinitePay: { transactionNsu: 'x' } })));
console.log(`\n${ok} de ${ok + f} conferências certas`);
await env.cleanup();
if (f) process.exit(1);
