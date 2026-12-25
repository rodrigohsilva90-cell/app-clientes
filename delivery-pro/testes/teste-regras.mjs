// Teste das regras do Firestore no simulador oficial (cozinha, balcão, dono, motoboy, cliente, auditoria imutável).
// Como rodar (numa pasta com firebase-tools@13.29.1, @firebase/rules-unit-testing@3.0.4 e firebase@10.14.1):
//   npx firebase emulators:exec --only firestore --project demo-regras "node teste-regras.mjs"
// (firebase.json com emulators.firestore.port = 8089 e rules apontando para delivery-pro/firestore.rules)
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, getDocs, serverTimestamp, writeBatch, query, where, arrayUnion, Timestamp } from 'firebase/firestore';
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
    await setDoc(doc(db, 'lojas/L1/equipe/gar1'), { papel: 'garcom' });
    await setDoc(doc(db, 'lojas/L1/entregadores/m1'), { nome: 'Zé' });
    await setDoc(doc(db, 'lojas/L1/pedidos/p1'), { status: 'novo', totalCentavos: 5000 });
    await setDoc(doc(db, 'lojas/L1/pedidos/p2'), { status: 'preparo', totalCentavos: 3000 });
    await setDoc(doc(db, 'lojas/L1/pedidos/p3'), { status: 'preparo', totalCentavos: 2000, motoboyId: null, pronto: true });
    await setDoc(doc(db, 'lojas/L1/publico/estado'), { caixaAberto: false });
    await setDoc(doc(db, 'lojas/L1/pedidos/p4'), { status: 'entrega', totalCentavos: 2000, motoboyId: 'm1', motoboyCoords: { naLoja: true } });
    await setDoc(doc(db, 'lojas/L1/pedidos/p5'), { status: 'cancelado', totalCentavos: 2000, motoboyId: 'm1', canceladoEmRota: true });
    await setDoc(doc(db, 'lojas/L1/pedidos/p6'), { status: 'concluido', totalCentavos: 2000, motoboyId: 'm1' });
    await setDoc(doc(db, 'lojas/L1/pedidos/p7'), { status: 'ocorrencia', totalCentavos: 2000, motoboyId: 'm1' });
    await setDoc(doc(db, 'lojas/L1/turnos/t1'), { status: 'aberto' });
    await setDoc(doc(db, 'lojas/L1/turnos/t2'), { status: 'aberto', operadorId: 'bal1', movimentos: [] });
    await setDoc(doc(db, 'lojas/L1/autorizacoes/autmov1'), { tipo: 'movimento', por: 'bal1', valorCentavos: 30000, expiraEm: new Date(Date.now() + 600000) });
    await setDoc(doc(db, 'lojas/L1/auditoria/a1'), { acao: 'SANGRIA', expiraEm: new Date() });
    await setDoc(doc(db, 'lojas/L1/acertos_motoboy/x1'), { uid: 'm1', receberCentavos: 900 });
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
await t('balcão muda campo comum (libera o pedido)', true, () => updateDoc(P(db('bal1'), 'p2'), { liberadoEm: serverTimestamp() }));
await t('balcão NÃO muda o valor (auditoria: dinheiro travado)', false, () => updateDoc(P(db('bal1'), 'p2'), { totalCentavos: 2500, liberadoEm: serverTimestamp() }));
await t('balcão cria pedido de telefone', true, () => setDoc(P(db('bal1'), 'novo2'), { status: 'preparo', totalCentavos: 1 }));
await t('balcão abre o caixa', true, () => setDoc(doc(db('bal1'), 'lojas/L1/publico/estado'), { caixaAberto: true }, { merge: true }));
await t('balcão cria turno', true, () => addDoc(collection(db('bal1'), 'lojas/L1/turnos'), { status: 'aberto', abertoEm: serverTimestamp(), abertoPor: 'bal1', fundoTrocoCentavos: 5000, numeroTurno: 1 }));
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
await t('motoboy NÃO dá baixa em pedido cancelado (baixa atrasada sem sinal)', false, () => updateDoc(P(db('m1'), 'p5'), { status: 'concluido', entregueEm: serverTimestamp(), coordsBaixa: { lat: 1, lng: 1 } }));
await t('motoboy NÃO mexe em pedido já concluído', false, () => updateDoc(P(db('m1'), 'p6'), { status: 'ocorrencia', justificativaBaixa: 'teste' }));
await t('motoboy marca "troco com ele (dinheiro dele)"', true, () => updateDoc(P(db('m1'), 'p4'), { trocoProprio: true, trocoProprioEm: serverTimestamp() }));
await t('motoboy NÃO marca troco em pedido de outro', false, () => updateDoc(P(db('m1'), 'p3'), { trocoProprio: true }));
await t('motoboy pede para a loja conferir o Pix', true, () => updateDoc(P(db('m1'), 'p4'), { pixConferirEm: serverTimestamp() }));
await t('motoboy NÃO grava hora inventada do Pix', false, () => updateDoc(P(db('m1'), 'p4'), { pixConferirEm: new Date(2020, 0, 1) }));
await t('motoboy NÃO responde o Pix sozinho', false, () => updateDoc(P(db('m1'), 'p4'), { pixConferido: 'caiu', pixConferidoEm: serverTimestamp() }));
await t('motoboy NÃO marca devolvido na loja', false, () => updateDoc(P(db('m1'), 'p7'), { devolvidoLojaEm: serverTimestamp() }));
await t('motoboy lista as próprias ocorrências', true, () => getDocs(query(collection(db('m1'), 'lojas/L1/pedidos'), where('motoboyId', '==', 'm1'), where('status', '==', 'ocorrencia'))));
await t('balcão responde "o Pix não caiu" e marca devolvido', true, () => updateDoc(P(db('bal1'), 'p7'), { pixConferido: 'nao', pixConferidoEm: serverTimestamp(), pixConferidoPor: 'bal1', devolvidoLojaEm: serverTimestamp() }));
await t('balcão NÃO diz "o Pix caiu" sem o PIN (auditoria)', false, () => updateDoc(P(db('bal1'), 'p7'), { pixConferido: 'caiu', pixConferidoEm: serverTimestamp(), pixConferidoPor: 'bal1' }));
await t('motoboy lê o pedido dele que foi cancelado', true, () => getDoc(P(db('m1'), 'p5')));
await t('motoboy conclui depois de uma ocorrência', true, () => updateDoc(P(db('m1'), 'p7'), { status: 'concluido', entregueEm: serverTimestamp() }));
// CLIENTE SEM LOGIN
// 🔒 auditoria B2: o link abre pelo servidor (/api/acompanhar), não lendo o banco direto (tinha telefone e endereço)
await t('quem só tem o link NÃO lê o pedido direto', false, () => getDoc(P(db(null), 'p1')));
await t('garçom NÃO lê pedido de delivery', false, () => getDoc(P(db('gar1'), 'p1')));
await t('cliente NÃO lista pedidos', false, () => getDocs(collection(db(null), 'lojas/L1/pedidos')));
await t('cliente NÃO altera pedido', false, () => updateDoc(P(db(null), 'p1'), { status: 'concluido' }));
// BLOCO 3: botões em sequência do Delivery no caixa (balcão)
await t('balcão aceita pedido de entrega', true, () => updateDoc(P(db('bal1'), 'p1'), { status: 'preparo', aceitoEm: serverTimestamp(), atualizadoEm: serverTimestamp() }));
await t('balcão marca pronto (libera p/ motoboys)', true, () => updateDoc(P(db('bal1'), 'p2'), { pronto: true, prontoEm: serverTimestamp(), liberadoEm: serverTimestamp(), atualizadoEm: serverTimestamp() }));
await t('balcão vincula motoboy e sai p/ entrega', true, () => updateDoc(P(db('bal1'), 'p3'), { status: 'entrega', motoboyId: 'm1', motoboyNome: 'Zé', saiuParaEntregaEm: serverTimestamp(), motoboyCoords: { naLoja: true }, atualizadoEm: serverTimestamp() }));
// BLOCO 4: auditoria imutável e áreas só do servidor
await t('dono consulta a auditoria', true, () => getDocs(collection(db('dono1'), 'lojas/L1/auditoria')));
await t('balcão NÃO lê a auditoria', false, () => getDocs(collection(db('bal1'), 'lojas/L1/auditoria')));
await t('dono NÃO cria log falso', false, () => setDoc(doc(db('dono1'), 'lojas/L1/auditoria/falso'), { acao: 'SANGRIA' }));
await t('balcão NÃO cria log falso', false, () => setDoc(doc(db('bal1'), 'lojas/L1/auditoria/falso'), { acao: 'SANGRIA' }));
await t('dono NÃO altera log', false, () => updateDoc(doc(db('dono1'), 'lojas/L1/auditoria/a1'), { acao: 'VENDA' }));
await t('dono NÃO apaga log', false, () => deleteDoc(doc(db('dono1'), 'lojas/L1/auditoria/a1')));
await t('motoboy NÃO lê acertos direto', false, () => getDoc(doc(db('m1'), 'lojas/L1/acertos_motoboy/x1')));
await t('dono NÃO mexe em acertos direto', false, () => setDoc(doc(db('dono1'), 'lojas/L1/acertos_motoboy/x2'), { receberCentavos: 1 }));
await t('balcão NÃO cria caixa direto', false, () => setDoc(doc(db('bal1'), 'lojas/L1/terminais/CX9'), { nome: 'x' }));
// v295-B: sangria/despesa direta só dono ou com autorização do PIN (caminho normal é o servidor)
const mov = (extra = {}) => ({ tipo: 'sangria', valorCentavos: 10000, descricao: 'cofre', em: Timestamp.now(), por: 'bal1', ...extra });
await t('balcão NÃO lança sangria direta sem PIN', false, () => updateDoc(doc(db('bal1'), 'lojas/L1/turnos/t2'), { movimentos: arrayUnion(mov()) }));
await t('balcão lança sangria com autorização do PIN', true, () => updateDoc(doc(db('bal1'), 'lojas/L1/turnos/t2'), { movimentos: arrayUnion(mov({ autorizacaoId: 'autmov1' })) }));
await t('balcão NÃO lança despesa conta/Pix direta sem PIN', false, () => updateDoc(doc(db('bal1'), 'lojas/L1/turnos/t2'), { movimentos: arrayUnion({ tipo: 'despesa', valorCentavos: 1000, descricao: 'gas', em: Timestamp.now(), por: 'bal1', origem: 'conta_pix' }) }));
await t('dono lança despesa direta (conta a pagar da gaveta)', true, () => updateDoc(doc(db('dono1'), 'lojas/L1/turnos/t2'), { movimentos: arrayUnion({ tipo: 'despesa', valorCentavos: 1000, descricao: 'Conta: luz', em: Timestamp.now(), por: 'dono1', origem: 'gaveta' }) }));
await t('balcão NÃO cria venda com valeErro/conferencia forjados', false, () => setDoc(P(db('bal1'), 'novo3'), { status: 'concluido', totalCentavos: 100, valeErro: { codigo: 'x' } }));
console.log(res.join('\n'));
console.log(`\n${res.filter(r => r.startsWith('✅')).length} de ${res.length} ok`);
await env.cleanup();
