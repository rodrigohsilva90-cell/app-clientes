// 🔒 Caixa de cada operador: dois caixas (Ana no CX2, Beto no CX3), o caixa da loja aberto pelo painel, gerente e dono.
// Como rodar: igual ao teste-regras.mjs (firebase emulators:exec --only firestore "node teste-caixa-operador.mjs").
// REGRAS=caminho/do/arquivo.rules troca o arquivo testado (para comparar com as regras de antes).
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, getDocs, query, where, serverTimestamp, arrayUnion, Timestamp } from 'firebase/firestore';
import fs from 'fs';
const arquivo = process.env.REGRAS || new URL('../firestore.rules', import.meta.url);
const env = await initializeTestEnvironment({ projectId: 'demo-regras', firestore: { rules: fs.readFileSync(arquivo, 'utf8'), host: '127.0.0.1', port: Number(process.env.PORTA || 8089) } });
const sangriaAna = { tipo: 'sangria', valorCentavos: 10000, descricao: 'levado para o cofre', em: Timestamp.fromMillis(1765900000000), por: 'ana' };
const trocoServ = { id: 'x1', tipo: 'troco_motoboy', status: 'em_transito', valorCentavos: 2000, descricao: 'troco', motoboyId: 'm1', em: Timestamp.fromMillis(1765900100000) };
const preparar = async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'lojas/L1'), { nome: 'Loja' });
    await setDoc(doc(db, 'lojas/L1/equipe/dono1'), { papel: 'dono' });
    await setDoc(doc(db, 'lojas/L1/equipe/ana'), { papel: 'balcao' });
    await setDoc(doc(db, 'lojas/L1/equipe/beto'), { papel: 'balcao' });
    await setDoc(doc(db, 'lojas/L1/equipe/ger1'), { papel: 'balcao', gerente: true });
    await setDoc(doc(db, 'lojas/L1/equipe/coz1'), { papel: 'cozinha' });
    // Turno da Ana no CX2 (aberto pelo servidor), turno do Beto no CX3, caixa da loja aberto pelo painel (sem operador)
    await setDoc(doc(db, 'lojas/L1/turnos/tAna'), { status: 'aberto', abertoPor: 'ana', operadorId: 'ana', operadorNome: 'Ana', terminalId: 'CX2', fundoTrocoCentavos: 10000, numeroTurno: 5, movimentos: [sangriaAna, trocoServ] });
    await setDoc(doc(db, 'lojas/L1/turnos/tBeto'), { status: 'aberto', abertoPor: 'beto', operadorId: 'beto', operadorNome: 'Beto', terminalId: 'CX3', fundoTrocoCentavos: 5000, numeroTurno: 6 });
    await setDoc(doc(db, 'lojas/L1/turnos/tLoja'), { status: 'aberto', abertoPor: 'dono1', fundoTrocoCentavos: 8000, numeroTurno: 4 });
    // Turno da Ana já fechado pelo servidor, com o fundo que ficou na gaveta
    await setDoc(doc(db, 'lojas/L1/turnos/tAnaFechado'), { status: 'fechado', abertoPor: 'ana', operadorId: 'ana', terminalId: 'CX2', fechadoPor: 'ana', fundoMantidoCentavos: 7000, movimentos: [sangriaAna] });
    await setDoc(doc(db, 'lojas/L1/turnos/tLojaFechado'), { status: 'fechado', abertoPor: 'dono1', fechadoPor: 'beto', fundoMantidoCentavos: 6000 });
    await setDoc(doc(db, 'lojas/L1/turnos/bastao_CX2'), { bastao: true, fundoMantidoCentavos: 7000, turnoId: 'tAnaFechado', snapshotId: 's1', emMs: 1 });
  });
};
const db = (uid) => env.authenticatedContext(uid).firestore();
const T = (d, id) => doc(d, 'lojas/L1/turnos/' + id);
const mov = (por, extra = {}) => ({ tipo: 'sangria', valorCentavos: 5000, descricao: 'cofre', em: Timestamp.now(), por, ...extra });
const res = [];
const t = async (nome, esperado, fn) => {
  await preparar();
  try { await (esperado ? assertSucceeds(fn()) : assertFails(fn())); res.push(`✅ ${nome}`); }
  catch (e) { res.push(`❌ ${nome} — ${e.message.split('\n')[0]}`); }
};

// ===== O que o Beto (outro caixa) tenta fazer no turno da Ana =====
await t('Beto NÃO apaga a sangria da Ana', false, () => updateDoc(T(db('beto'), 'tAna'), { movimentos: [trocoServ] }));
await t('Beto NÃO muda o valor da sangria da Ana', false, () => updateDoc(T(db('beto'), 'tAna'), { movimentos: [{ ...sangriaAna, valorCentavos: 100 }, trocoServ] }));
await t('Beto NÃO lança sangria no turno da Ana', false, () => updateDoc(T(db('beto'), 'tAna'), { movimentos: arrayUnion(mov('beto')) }));
await t('Beto NÃO põe entrada falsa (transferência) na Ana', false, () => updateDoc(T(db('beto'), 'tAna'), { movimentos: arrayUnion({ tipo: 'transferencia_entrada', valorCentavos: 9000, descricao: 'x', em: Timestamp.now(), por: 'beto' }) }));
await t('Beto NÃO muda o fundo da Ana', false, () => updateDoc(T(db('beto'), 'tAna'), { fundoTrocoCentavos: 0 }));
await t('Beto NÃO fecha o turno da Ana direto', false, () => updateDoc(T(db('beto'), 'tAna'), { status: 'fechado' }));
await t('Beto NÃO troca o operador do turno da Ana', false, () => updateDoc(T(db('beto'), 'tAna'), { operadorId: 'beto' }));
await t('Beto NÃO grava divergência no turno da Ana', false, () => updateDoc(T(db('beto'), 'tAna'), { divergenciaPassagem: { esperadoCentavos: 1, informadoCentavos: 2, em: Timestamp.now() } }));
await t('Beto NÃO passa dinheiro de motoboy no turno da Ana', false, () => updateDoc(T(db('beto'), 'tAna'), { motoboyTransferidoCentavos: 5000, motoboyTransferidoPor: 'beto' }));
await t('Beto NÃO troca o fundo deixado no CX2 (bastão)', false, () => setDoc(T(db('beto'), 'bastao_CX2'), { bastao: true, fundoMantidoCentavos: 2000, turnoId: 'tAnaFechado', snapshotId: 's1', emMs: 2 }));
await t('Beto NÃO abre turno em nome da Ana', false, () => addDoc(collection(db('beto'), 'lojas/L1/turnos'), { status: 'aberto', abertoEm: serverTimestamp(), abertoPor: 'ana', operadorId: 'ana', fundoTrocoCentavos: 0, numeroTurno: 9 }));
await t('Beto NÃO cria turno com lançamentos prontos', false, () => addDoc(collection(db('beto'), 'lojas/L1/turnos'), { status: 'aberto', abertoEm: serverTimestamp(), abertoPor: 'beto', fundoTrocoCentavos: 0, numeroTurno: 9, movimentos: [mov('beto')] }));
await t('Beto NÃO apaga o turno da Ana', false, () => deleteDoc(T(db('beto'), 'tAna')));
// ===== A própria Ana =====
await t('Ana lança sangria no próprio turno', true, () => updateDoc(T(db('ana'), 'tAna'), { movimentos: arrayUnion(mov('ana')) }));
await t('Ana lança despesa paga pela conta/Pix', true, () => updateDoc(T(db('ana'), 'tAna'), { movimentos: arrayUnion(mov('ana', { tipo: 'despesa', origem: 'conta_pix' })) }));
await t('Ana lança suprimento (reforço de troco do PDV)', true, () => updateDoc(T(db('ana'), 'tAna'), { movimentos: arrayUnion({ tipo: 'suprimento', valorCentavos: 3000, descricao: 'Reforço de troco (venda no caixa)', em: Timestamp.now(), por: 'ana' }) }));
await t('Ana NÃO apaga a própria sangria', false, () => updateDoc(T(db('ana'), 'tAna'), { movimentos: [trocoServ] }));
await t('Ana NÃO lança em nome do Beto', false, () => updateDoc(T(db('ana'), 'tAna'), { movimentos: arrayUnion(mov('beto')) }));
await t('Ana NÃO lança valor negativo', false, () => updateDoc(T(db('ana'), 'tAna'), { movimentos: arrayUnion(mov('ana', { valorCentavos: -5000 })) }));
await t('Ana NÃO lança 2 de uma vez escondendo troca', false, () => updateDoc(T(db('ana'), 'tAna'), { movimentos: [sangriaAna, mov('ana'), mov('ana', { valorCentavos: 1 })] }));
await t('Ana NÃO fecha o próprio turno direto (só pelo servidor)', false, () => updateDoc(T(db('ana'), 'tAna'), { status: 'fechado' }));
await t('Ana NÃO muda o próprio fundo', false, () => updateDoc(T(db('ana'), 'tAna'), { fundoTrocoCentavos: 1 }));
await t('Ana grava a divergência da passagem (1 vez)', true, () => updateDoc(T(db('ana'), 'tAna'), { divergenciaPassagem: { esperadoCentavos: 10000, informadoCentavos: 9000, em: Timestamp.now() } }));
await t('Ana passa dinheiro de motoboy p/ próximo turno', true, () => updateDoc(T(db('ana'), 'tAna'), { motoboyTransferidoCentavos: 4500, motoboyTransferidoPor: 'ana' }));
await t('Ana grava o bastão do turno que fechou', true, () => setDoc(T(db('ana'), 'bastao_CX2'), { bastao: true, fundoMantidoCentavos: 7000, turnoId: 'tAnaFechado', snapshotId: 's2', emMs: 3 }));
await t('Ana NÃO grava bastão com outro valor', false, () => setDoc(T(db('ana'), 'bastao_CX2'), { bastao: true, fundoMantidoCentavos: 1000, turnoId: 'tAnaFechado', snapshotId: 's2', emMs: 3 }));
await t('Ana NÃO grava bastão de turno ainda aberto', false, () => setDoc(T(db('ana'), 'bastao_CX2'), { bastao: true, fundoMantidoCentavos: 10000, turnoId: 'tAna', snapshotId: 's2', emMs: 3 }));
await t('Ana NÃO mexe em turno fechado', false, () => updateDoc(T(db('ana'), 'tAnaFechado'), { movimentos: arrayUnion(mov('ana')) }));
await t('Ana lê o histórico de turnos (como antes)', true, () => getDocs(query(collection(db('ana'), 'lojas/L1/turnos'), where('abertoEm', '>=', Timestamp.fromMillis(0)))));
// ===== Caixa da loja aberto pelo painel (sem operador): compartilhado =====
await t('Beto lança despesa no caixa da loja (painel)', true, () => updateDoc(T(db('beto'), 'tLoja'), { movimentos: arrayUnion(mov('beto', { tipo: 'despesa', origem: 'gaveta' })) }));
await t('Beto NÃO apaga lançamento do caixa da loja', false, () => updateDoc(T(db('beto'), 'tLoja'), { movimentos: [] }));
await t('Beto grava bastão do painel após fechar o caixa da loja', true, () => setDoc(T(db('beto'), 'bastao_painel'), { bastao: true, fundoMantidoCentavos: 6000, turnoId: 'tLojaFechado', snapshotId: 's3', emMs: 4 }));
await t('Beto abre o caixa pelo painel (turno em nome dele)', true, () => addDoc(collection(db('beto'), 'lojas/L1/turnos'), { status: 'aberto', abertoEm: serverTimestamp(), abertoPor: 'beto', fundoTrocoCentavos: 5000, numeroTurno: 7 }));
await t('Beto abre o caixa principal sem internet (CX1)', true, () => addDoc(collection(db('beto'), 'lojas/L1/turnos'), { status: 'aberto', abertoEm: serverTimestamp(), abertoPor: 'beto', fundoTrocoCentavos: 5000, numeroTurno: 7, terminalId: 'CX1', operadorId: 'beto' }));
// ===== Gerente e dono =====
await t('Gerente lança sangria no turno da Ana', true, () => updateDoc(T(db('ger1'), 'tAna'), { movimentos: arrayUnion(mov('ger1')) }));
await t('Gerente NÃO apaga a sangria da Ana', false, () => updateDoc(T(db('ger1'), 'tAna'), { movimentos: [trocoServ] }));
await t('Dono lança sangria no turno da Ana', true, () => updateDoc(T(db('dono1'), 'tAna'), { movimentos: arrayUnion(mov('dono1')) }));
await t('Dono NÃO apaga a sangria da Ana', false, () => updateDoc(T(db('dono1'), 'tAna'), { movimentos: [trocoServ] }));
await t('Dono lê o turno da Ana', true, () => getDoc(T(db('dono1'), 'tAna')));
await t('Dono grava bastão de turno fechado por outro', true, () => setDoc(T(db('dono1'), 'bastao_CX2'), { bastao: true, fundoMantidoCentavos: 7000, turnoId: 'tAnaFechado', snapshotId: 's4', emMs: 5 }));
await t('Cozinha NÃO lê nem lança no caixa', false, () => updateDoc(T(db('coz1'), 'tLoja'), { movimentos: arrayUnion(mov('coz1')) }));

console.log(res.join('\n'));
console.log(`\n${res.filter(r => r.startsWith('✅')).length} de ${res.length} ok`);
await env.cleanup();
