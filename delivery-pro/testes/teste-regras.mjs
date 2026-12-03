// Teste das regras do Firestore no simulador oficial (29 situações: cozinha, balcão, dono, motoboy, cliente).
// Como rodar (numa pasta com firebase-tools@13.29.1, @firebase/rules-unit-testing@3.0.4 e firebase@10.14.1):
//   npx firebase emulators:exec --only firestore --project demo-regras "node teste-regras.mjs"
// (firebase.json com emulators.firestore.port = 8089 e rules apontando para delivery-pro/firestore.rules)
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, getDocs, serverTimestamp, writeBatch } from 'firebase/firestore';
import fs from 'fs';
const env = await initializeTestEnvironment({ projectId: 'demo-regras', firestore: { rules: fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8089 } });
const preparar = async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'lojas/L1'), { nome: 'Loja' });
    await setDoc(doc(db, 'lojas/L1/equipe/dono1'), { papel: 'dono' });
    await setDoc(doc(db, 'lojas/L1/equipe/bal1'), { papel: 'balcao' });
    await setDoc(doc(db, 'lojas/L1/equipe/coz1'), { papel: 'cozinha' });
    await setDoc(doc(db, 'lojas/L1/equipe/antigo1'), { nome: 'sem papel' });
    await setDoc(doc(db, 'lojas/L1/entregadores/m1'), { nome: 'Zé' });
    await setDoc(doc(db, 'lojas/L1/pedidos/p1'), { status: 'novo', totalCentavos: 5000 });
    await setDoc(doc(db, 'lojas/L1/pedidos/p2'), { status: 'preparo', totalCentavos: 3000 });
    await setDoc(doc(db, 'lojas/L1/pedidos/p3'), { status: 'preparo', totalCentavos: 2000, motoboyId: null });
    await setDoc(doc(db, 'lojas/L1/publico/estado'), { caixaAberto: false });
    await setDoc(doc(db, 'lojas/L1/pedidos/p4'), { status: 'entrega', totalCentavos: 2000, motoboyId: 'm1', motoboyCoords: { naLoja: true } });
    await setDoc(doc(db, 'lojas/L1/turnos/t1'), { status: 'aberto' });
  });
};
const db = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
const res = [];
const t = async (nome, esperado, fn) => {
  await preparar();
  try { await (esperado ? assertSucceeds(fn()) : assertFails(fn())); res.push(`✅ ${nome}`); }
  catch (e) { res.push(`❌ ${nome} — ${e.message.split('\n')[0]}`); }
};
const P = (d, id) => doc(d, 'lojas/L1/pedidos/' + id);
// COZINHA
await t('cozinha lê pedido', true, () => getDoc(P(db('coz1'), 'p1')));
await t('cozinha lista pedidos', true, () => getDocs(collection(db('coz1'), 'lojas/L1/pedidos')));
await t('cozinha aceita (novo → preparo)', true, () => updateDoc(P(db('coz1'), 'p1'), { status: 'preparo', aceitoEm: serverTimestamp(), atualizadoEm: serverTimestamp() }));
await t('cozinha marca pronto', true, () => updateDoc(P(db('coz1'), 'p2'), { pronto: true, prontoEm: serverTimestamp(), atualizadoEm: serverTimestamp() }));
await t('cozinha NÃO muda valor', false, () => updateDoc(P(db('coz1'), 'p2'), { totalCentavos: 1 }));
await t('cozinha NÃO conclui', false, () => updateDoc(P(db('coz1'), 'p2'), { status: 'concluido', atualizadoEm: serverTimestamp() }));
await t('cozinha NÃO cancela', false, () => updateDoc(P(db('coz1'), 'p1'), { status: 'cancelado', atualizadoEm: serverTimestamp() }));
await t('cozinha NÃO volta preparo → novo', false, () => updateDoc(P(db('coz1'), 'p2'), { status: 'novo' }));
await t('cozinha NÃO põe motoboy', false, () => updateDoc(P(db('coz1'), 'p2'), { motoboyId: 'm1' }));
await t('cozinha NÃO cria pedido', false, () => setDoc(P(db('coz1'), 'novo1'), { status: 'preparo', totalCentavos: 1 }));
await t('cozinha NÃO apaga pedido', false, () => deleteDoc(P(db('coz1'), 'p1')));
await t('cozinha NÃO mexe no caixa (estado)', false, () => setDoc(doc(db('coz1'), 'lojas/L1/publico/estado'), { caixaAberto: true }));
await t('cozinha NÃO mexe nos turnos do caixa', false, () => updateDoc(doc(db('coz1'), 'lojas/L1/turnos/t1'), { status: 'fechado' }));
// BALCÃO / CONTA ANTIGA SEM PAPEL / DONO
await t('balcão muda qualquer campo', true, () => updateDoc(P(db('bal1'), 'p2'), { totalCentavos: 2500, liberadoEm: serverTimestamp() }));
await t('balcão cria pedido de telefone', true, () => setDoc(P(db('bal1'), 'novo2'), { status: 'preparo', totalCentavos: 1 }));
await t('balcão abre o caixa', true, () => setDoc(doc(db('bal1'), 'lojas/L1/publico/estado'), { caixaAberto: true }, { merge: true }));
await t('balcão cria turno', true, () => addDoc(collection(db('bal1'), 'lojas/L1/turnos'), { status: 'aberto' }));
await t('balcão NÃO apaga pedido', false, () => deleteDoc(P(db('bal1'), 'p1')));
await t('conta antiga sem papel = balcão', true, () => updateDoc(P(db('antigo1'), 'p2'), { liberadoEm: serverTimestamp() }));
await t('dono apaga pedido', true, () => deleteDoc(P(db('dono1'), 'p1')));
await t('dono muda cardápio', true, () => setDoc(doc(db('dono1'), 'lojas/L1/publico/cardapio_completo'), { produtos: [] }));
await t('cozinha NÃO muda cardápio', false, () => setDoc(doc(db('coz1'), 'lojas/L1/publico/cardapio_completo'), { produtos: [] }));
// MOTOBOY
await t('motoboy assume pedido livre (na loja)', true, () => updateDoc(P(db('m1'), 'p3'), { motoboyId: 'm1', status: 'entrega', saiuParaEntregaEm: serverTimestamp(), motoboyCoords: { naLoja: true } }));
await t('motoboy NÃO muda valor', false, () => updateDoc(P(db('m1'), 'p3'), { totalCentavos: 1 }));
await t('motoboy inicia a rota (tira o naLoja)', true, () => updateDoc(P(db('m1'), 'p4'), { motoboyCoords: { antes: 0, saiuEm: Date.now() }, gpsAtualizadoEm: serverTimestamp() }));
await t('motoboy dá baixa na entrega dele', true, () => updateDoc(P(db('m1'), 'p4'), { status: 'concluido', entregueEm: serverTimestamp(), coordsBaixa: { lat: 1, lng: 1 } }));
// CLIENTE SEM LOGIN
await t('cliente abre o próprio pedido pelo link', true, () => getDoc(P(db(null), 'p1')));
await t('cliente NÃO lista pedidos', false, () => getDocs(collection(db(null), 'lojas/L1/pedidos')));
await t('cliente NÃO altera pedido', false, () => updateDoc(P(db(null), 'p1'), { status: 'concluido' }));
console.log(res.join('\n'));
console.log(`\n${res.filter(r => r.startsWith('✅')).length} de ${res.length} ok`);
await env.cleanup();
