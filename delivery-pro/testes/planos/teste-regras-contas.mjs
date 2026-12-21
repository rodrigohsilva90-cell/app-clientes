// Contas a pagar no plano Pro (21/12/2026): as regras do Firestore recusam o Essencial.
// Rodar numa pasta com firebase-tools@13.29.1, @firebase/rules-unit-testing@3.0.4 e firebase@10.14.1, com o emulador na porta 8089:
//   npx firebase emulators:exec --only firestore --project demo-regras "node <caminho>/teste-regras-contas.mjs"
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, collection, getDocs } from 'firebase/firestore';
import fs from 'fs';
const env = await initializeTestEnvironment({ projectId: 'demo-regras', firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8089 } });
const conta = (extra = {}) => ({ descricao: 'Aluguel', valorCentavos: 150000, vencimento: '2026-12-30', status: 'aberta', criadoPor: 'dono1', criadoEm: new Date(), ...extra });
await env.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  for (const [l, plano] of [['LE', 'essencial'], ['LP', 'pro'], ['LT', 'teste'], ['LS', null]]) {
    await setDoc(doc(db, 'lojas', l), { nome: l, ...(plano ? { plano } : {}) });
    await setDoc(doc(db, 'lojas', l, 'equipe', 'dono1'), { papel: 'dono', nome: 'Dono' });
    await setDoc(doc(db, 'lojas', l, 'equipe', 'balc01'), { papel: 'balcao', nome: 'Bia' });
    await setDoc(doc(db, 'lojas', l, 'contas_pagar', 'c1'), conta());
  }
});
let ok = 0, falhas = 0;
const t = async (nome, p) => { try { await p; ok++; console.log('✔', nome); } catch (e) { falhas++; console.log('✘', nome, e.message.slice(0, 120)); } };
const dono = env.authenticatedContext('dono1').firestore();
const balc = env.authenticatedContext('balc01').firestore();
await t('Essencial: dono não lê as contas', assertFails(getDoc(doc(dono, 'lojas/LE/contas_pagar/c1'))));
await t('Essencial: dono não lista as contas', assertFails(getDocs(collection(dono, 'lojas/LE/contas_pagar'))));
await t('Essencial: dono não lança conta nova', assertFails(setDoc(doc(dono, 'lojas/LE/contas_pagar/c2'), conta())));
await t('Essencial: dono não paga a conta', assertFails(updateDoc(doc(dono, 'lojas/LE/contas_pagar/c1'), { status: 'paga', pagaEm: '2026-12-21', pagaValorCentavos: 150000 })));
for (const l of ['LP', 'LT', 'LS']) {
  await t(`${l}: dono lê`, assertSucceeds(getDoc(doc(dono, `lojas/${l}/contas_pagar/c1`))));
  await t(`${l}: dono lança`, assertSucceeds(setDoc(doc(dono, `lojas/${l}/contas_pagar/c2`), conta())));
  await t(`${l}: dono paga`, assertSucceeds(updateDoc(doc(dono, `lojas/${l}/contas_pagar/c1`), { status: 'paga', pagaEm: '2026-12-21', pagaValorCentavos: 150000 })));
}
await t('Pro: balcão continua sem ler', assertFails(getDoc(doc(balc, 'lojas/LP/contas_pagar/c1'))));
await env.cleanup();
console.log(`\n${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
