// Teste das regras do financeiro (auditoria): PIN do supervisor, desconto, cancelamento, estorno de caixa fechado,
// Pix conferido na mão, campos de dinheiro travados e venda que ninguém apaga.
// Como rodar: igual ao teste-regras.mjs (emulador do Firestore na porta 8089, projeto demo-regras).
// REGRAS=caminho/do/arquivo.rules troca o arquivo testado.
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, deleteDoc, serverTimestamp, Timestamp } from 'firebase/firestore';
import fs from 'fs';
const arquivo = process.env.REGRAS || new URL('../firestore.rules', import.meta.url).pathname;
const env = await initializeTestEnvironment({ projectId: 'demo-regras', firestore: { rules: fs.readFileSync(arquivo, 'utf8'), host: '127.0.0.1', port: Number(process.env.PORTA || 8089) } });
const daqui = (min) => Timestamp.fromMillis(Date.now() + min * 60000);
const preparar = async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    const s = (p, d) => setDoc(doc(db, p), d);
    await s('lojas/L1', { nome: 'Loja' });
    await s('lojas/L1/equipe/dono1', { papel: 'dono' });
    await s('lojas/L1/equipe/bal1', { papel: 'balcao' });
    await s('lojas/L1/equipe/bal2', { papel: 'balcao' });
    await s('lojas/L1/turnos/tAberto', { status: 'aberto' });
    await s('lojas/L1/turnos/tFechado', { status: 'fechado' });
    await s('lojas/L1/pedidos/novo1', { status: 'novo', totalCentavos: 5000 });
    await s('lojas/L1/pedidos/prep1', { status: 'preparo', totalCentavos: 3000, turnoId: 'tAberto' });
    await s('lojas/L1/pedidos/rota1', { status: 'entrega', totalCentavos: 4000, freteCentavos: 700, motoboyId: 'm1', turnoId: 'tAberto' });
    await s('lojas/L1/pedidos/conc1', { status: 'concluido', totalCentavos: 2000, turnoId: 'tAberto', formaPagamento: 'dinheiro' });
    await s('lojas/L1/pedidos/concVelho', { status: 'concluido', totalCentavos: 2500, turnoId: 'tFechado', formaPagamento: 'pix' });
    await s('lojas/L1/pedidos/ret1', { status: 'preparo', totalCentavos: 3000, tipoEntrega: 'retirada', turnoId: 'tAberto' });
    await s('lojas/L1/pedidos/retVelho', { status: 'preparo', totalCentavos: 3000, tipoEntrega: 'retirada', turnoId: 'tFechado' });
    await s('lojas/L1/pedidos/pago1', { status: 'preparo', totalCentavos: 3000, pagamentoStatus: 'aprovado', formaPagamento: 'pix', turnoId: 'tAberto' });
    await s('lojas/L1/pedidos/ent1', { status: 'preparo', totalCentavos: 3700, freteCentavos: 700, tipoEntrega: 'entrega', turnoId: 'tAberto' });
    await s('lojas/L1/pedidos/pix1', { status: 'entrega', totalCentavos: 3000, formaPagamento: 'pix', motoboyId: 'm1', pixConferirEm: new Date() });
    // autorizações que o servidor criaria depois do PIN certo
    const a = (id, tipo, pedidoId, valorCentavos, por = 'bal1', min = 10) => s('lojas/L1/autorizacoes/' + id, { tipo, pedidoId, valorCentavos, por, papel: 'gerente', criadoEm: new Date(), expiraEm: daqui(min) });
    await a('autDesc000001', 'desconto', 'venda9', 500);
    await a('autDescOutro01', 'desconto', 'outraVenda', 500);
    await a('autDescBal2001', 'desconto', 'venda9', 500, 'bal2');
    await a('autDescVenc001', 'desconto', 'venda9', 500, 'bal1', -1);
    await a('autCons000001', 'consumo', 'venda9', 3000);
    await a('autCanc000001', 'cancelar', 'prep1', 3000);
    await a('autCancConc01', 'cancelar', 'conc1', 2000);
    await a('autCancVelho1', 'cancelar', 'concVelho', 2500);
    await a('autCancRota01', 'cancelar', 'rota1', 4000);
    await a('autPix0000001', 'pix', 'pix1', 3000);
    await a('autFrete00001', 'frete', 'ent1', 700);
    await a('autPreco00001', 'preco', 'venda9', 1000);
    await s('lojas/L1/pedidos/pixCanc1', { status: 'cancelado', totalCentavos: 3000, formaPagamento: 'pix', pagamentoStatus: 'aprovado', turnoId: 'tAberto' });
    await s('lojas/L1/contas_pagar/c1', { descricao: 'Queijo', valorCentavos: 15000, vencimento: '2026-12-20', status: 'aberta', criadoPor: 'dono1' });
    await s('lojas/L1/contas_pagar/cCanc', { descricao: 'Errada', valorCentavos: 100, vencimento: '2026-12-20', status: 'cancelada', criadoPor: 'dono1' });
  });
};
const db = (uid) => env.authenticatedContext(uid).firestore();
const P = (d, id) => doc(d, 'lojas/L1/pedidos/' + id);
const res = [];
const t = async (nome, esperado, fn) => {
  await preparar();
  try { await (esperado ? assertSucceeds(fn()) : assertFails(fn())); res.push(`✅ ${nome}`); }
  catch (e) { res.push(`❌ ${nome} — ${e.message.split('\n')[0]}`); }
};
const venda = (extra = {}) => ({ status: 'concluido', totalCentavos: 2500, subtotalCentavos: 3000, formaPagamento: 'dinheiro', turnoId: 'tAberto', operadorId: 'bal1', ...extra });
const cancelar = (uid, extra = {}) => ({ status: 'cancelado', canceladoEm: serverTimestamp(), atualizadoEm: serverTimestamp(), motivoCancelamento: 'Cliente desistiu', canceladoPor: uid, ...extra });

// DESCONTO NO CAIXA (regra 3)
await t('caixa NÃO dá desconto sem PIN', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ descontoCentavos: 500 })));
await t('caixa dá desconto com a autorização do PIN', true, () => setDoc(P(db('bal1'), 'venda9'), venda({ descontoCentavos: 500, autorizacaoDescontoId: 'autDesc000001' })));
await t('caixa NÃO dá desconto maior que o autorizado', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ descontoCentavos: 900, autorizacaoDescontoId: 'autDesc000001' })));
await t('caixa NÃO usa autorização de outra venda', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ descontoCentavos: 500, autorizacaoDescontoId: 'autDescOutro01' })));
await t('caixa NÃO usa autorização de outro operador', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ descontoCentavos: 500, autorizacaoDescontoId: 'autDescBal2001' })));
await t('caixa NÃO usa autorização vencida', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ descontoCentavos: 500, autorizacaoDescontoId: 'autDescVenc001' })));
await t('caixa NÃO inventa autorização', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ descontoCentavos: 500, autorizacaoDescontoId: 'naoExiste123' })));
await t('dono dá desconto sem PIN', true, () => setDoc(P(db('dono1'), 'venda9'), venda({ descontoCentavos: 500, operadorId: 'dono1' })));
await t('caixa vende sem desconto (normal)', true, () => setDoc(P(db('bal1'), 'venda9'), venda()));
await t('caixa NÃO lança consumo interno sem PIN', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ formaPagamento: 'consumo', consumoInternoCentavos: 3000 })));
await t('caixa lança consumo interno com PIN', true, () => setDoc(P(db('bal1'), 'venda9'), venda({ formaPagamento: 'consumo', consumoInternoCentavos: 3000, autorizacaoConsumoId: 'autCons000001' })));
await t('caixa NÃO cria venda já cancelada', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ status: 'cancelado' })));
await t('caixa NÃO cria venda "paga" sem app de entrega', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ pagamentoStatus: 'aprovado' })));
await t('caixa NÃO cria venda em nome de outro operador', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ operadorId: 'bal2' })));
await t('dono sobe venda guardada de outro operador', true, () => setDoc(P(db('dono1'), 'venda9'), venda({ operadorId: 'bal2' })));
// CANCELAR / ESTORNAR (regras 1 e 4)
await t('caixa recusa pedido novo sem PIN (como antes)', true, () => updateDoc(P(db('bal1'), 'novo1'), cancelar('bal1')));
await t('caixa NÃO cancela pedido aceito sem PIN', false, () => updateDoc(P(db('bal1'), 'prep1'), cancelar('bal1')));
await t('caixa cancela pedido aceito com PIN', true, () => updateDoc(P(db('bal1'), 'prep1'), cancelar('bal1', { canceladoComPin: true, autorizacaoId: 'autCanc000001' })));
await t('caixa NÃO usa PIN de outro pedido para cancelar', false, () => updateDoc(P(db('bal1'), 'prep1'), cancelar('bal1', { autorizacaoId: 'autCancConc01' })));
await t('caixa NÃO cancela em nome de outro', false, () => updateDoc(P(db('bal1'), 'prep1'), cancelar('bal2', { autorizacaoId: 'autCanc000001' })));
await t('dono cancela pedido aceito sem PIN', true, () => updateDoc(P(db('dono1'), 'prep1'), cancelar('dono1')));
await t('caixa estorna venda concluída com PIN', true, () => updateDoc(P(db('bal1'), 'conc1'), cancelar('bal1', { estornado: true, canceladoComPin: true, autorizacaoId: 'autCancConc01' })));
await t('caixa NÃO estorna venda concluída sem PIN', false, () => updateDoc(P(db('bal1'), 'conc1'), cancelar('bal1', { estornado: true })));
await t('estorno de caixa fechado sem dizer de onde sai', false, () => updateDoc(P(db('bal1'), 'concVelho'), cancelar('bal1', { estornado: true, autorizacaoId: 'autCancVelho1' })));
await t('estorno de caixa fechado sai do caixa aberto', true, () => updateDoc(P(db('bal1'), 'concVelho'), cancelar('bal1', { estornado: true, autorizacaoId: 'autCancVelho1', estornoNoTurnoId: 'tAberto' })));
await t('estorno NÃO sai de outro caixa fechado', false, () => updateDoc(P(db('bal1'), 'concVelho'), cancelar('bal1', { estornado: true, autorizacaoId: 'autCancVelho1', estornoNoTurnoId: 'tFechado' })));
await t('estorno do caixa atual não marca outro caixa', false, () => updateDoc(P(db('bal1'), 'conc1'), cancelar('bal1', { estornado: true, autorizacaoId: 'autCancConc01', estornoNoTurnoId: 'tAberto' })));
await t('caixa cancela em rota com PIN (corrida mantida)', true, () => updateDoc(P(db('bal1'), 'rota1'), cancelar('bal1', { canceladoEmRota: true, canceladoComPin: true, manterRepasse: true, repasseMotoboyCentavos: 700, autorizacaoId: 'autCancRota01' })));
await t('cancelar NÃO muda o valor junto', false, () => updateDoc(P(db('dono1'), 'prep1'), cancelar('dono1', { totalCentavos: 0 })));
await t('nada volta de cancelado', false, () => updateDoc(P(db('dono1'), 'conc1'), { status: 'cancelado' }).then(() => updateDoc(P(db('dono1'), 'conc1'), { status: 'concluido' })));
// NINGUÉM APAGA VENDA FECHADA (regra 2)
await t('dono NÃO apaga venda concluída', false, () => deleteDoc(P(db('dono1'), 'conc1')));
await t('dono apaga pedido ainda aberto (como antes)', true, () => deleteDoc(P(db('dono1'), 'novo1')));
await t('caixa NÃO apaga pedido', false, () => deleteDoc(P(db('bal1'), 'novo1')));
// CAMPOS DE DINHEIRO TRAVADOS
await t('caixa NÃO muda o total', false, () => updateDoc(P(db('bal1'), 'prep1'), { totalCentavos: 100 }));
await t('dono NÃO muda o total direto', false, () => updateDoc(P(db('dono1'), 'conc1'), { totalCentavos: 100 }));
await t('caixa NÃO troca a forma de pagamento direto (só pelo servidor)', false, () => updateDoc(P(db('bal1'), 'conc1'), { formaPagamento: 'cartao' }));
await t('caixa NÃO muda o turno de uma venda', false, () => updateDoc(P(db('bal1'), 'conc1'), { turnoId: 'tFechado' }));
await t('caixa NÃO desmarca o estorno', false, () => updateDoc(P(db('bal1'), 'conc1'), { estornado: false }));
await t('caixa libera pedido (campo comum)', true, () => updateDoc(P(db('bal1'), 'prep1'), { liberadoEm: serverTimestamp(), atualizadoEm: serverTimestamp() }));
await t('caixa aceita e conclui entrega (como antes)', true, () => updateDoc(P(db('bal1'), 'novo1'), { status: 'preparo', atualizadoEm: serverTimestamp() }));
// COBRAR NO CAIXA
await t('caixa cobra retirada no caixa aberto', true, () => updateDoc(P(db('bal1'), 'ret1'), { status: 'concluido', entregueEm: serverTimestamp(), formaPagamento: 'pix', pagamentos: [{ forma: 'pix', valorCentavos: 3000 }], recebidoNoCaixaPor: 'bal1' }));
await t('cobrar NÃO cai em caixa fechado', false, () => updateDoc(P(db('bal1'), 'retVelho'), { status: 'concluido', formaPagamento: 'pix', recebidoNoCaixaPor: 'bal1' }));
await t('cobrança de caixa fechado vai para o caixa aberto', true, () => updateDoc(P(db('bal1'), 'retVelho'), { status: 'concluido', formaPagamento: 'pix', recebidoNoCaixaPor: 'bal1', turnoId: 'tAberto' }));
await t('cobrar NÃO muda o total', false, () => updateDoc(P(db('bal1'), 'ret1'), { status: 'concluido', formaPagamento: 'pix', totalCentavos: 10 }));
await t('pedido já pago online só é entregue', true, () => updateDoc(P(db('bal1'), 'pago1'), { status: 'concluido', entregueEm: serverTimestamp() }));
await t('pedido já pago online NÃO recebe outra forma', false, () => updateDoc(P(db('bal1'), 'pago1'), { status: 'concluido', formaPagamento: 'dinheiro' }));
await t('cobrar NÃO grava recebido por outro', false, () => updateDoc(P(db('bal1'), 'ret1'), { status: 'concluido', formaPagamento: 'pix', recebidoNoCaixaPor: 'bal2' }));
// CONVERTER ENTREGA EM RETIRADA
await t('caixa NÃO tira a taxa sem PIN', false, () => updateDoc(P(db('bal1'), 'ent1'), { tipoEntrega: 'retirada', freteCentavos: 0, totalCentavos: 3000, convertidoRetirada: true }));
await t('caixa tira a taxa com PIN', true, () => updateDoc(P(db('bal1'), 'ent1'), { tipoEntrega: 'retirada', freteCentavos: 0, totalCentavos: 3000, convertidoRetirada: true, autorizacaoId: 'autFrete00001' }));
await t('converter NÃO baixa o total além da taxa', false, () => updateDoc(P(db('dono1'), 'ent1'), { tipoEntrega: 'retirada', freteCentavos: 0, totalCentavos: 1000, convertidoRetirada: true }));
await t('dono tira a taxa sem PIN', true, () => updateDoc(P(db('dono1'), 'ent1'), { tipoEntrega: 'retirada', freteCentavos: 0, totalCentavos: 3000, convertidoRetirada: true }));
// PIX CONFERIDO NA MÃO (regra 5)
await t('caixa NÃO diz "o Pix caiu" sem PIN', false, () => updateDoc(P(db('bal1'), 'pix1'), { pixConferido: 'caiu', pixConferidoEm: serverTimestamp(), pixConferidoPor: 'bal1' }));
await t('caixa diz "o Pix caiu" com PIN', true, () => updateDoc(P(db('bal1'), 'pix1'), { pixConferido: 'caiu', pixConferidoEm: serverTimestamp(), pixConferidoPor: 'bal1', autorizacaoId: 'autPix0000001' }));
await t('dono diz "o Pix caiu" sem PIN', true, () => updateDoc(P(db('dono1'), 'pix1'), { pixConferido: 'caiu', pixConferidoEm: serverTimestamp(), pixConferidoPor: 'dono1' }));
await t('caixa diz "o Pix não caiu" sem PIN', true, () => updateDoc(P(db('bal1'), 'pix1'), { pixConferido: 'nao', pixConferidoEm: serverTimestamp(), pixConferidoPor: 'bal1' }));
await t('caixa NÃO assina o Pix em nome de outro', false, () => updateDoc(P(db('dono1'), 'pix1'), { pixConferido: 'caiu', pixConferidoPor: 'bal1' }));
// AUTORIZAÇÕES: só o servidor
await t('caixa NÃO cria autorização', false, () => setDoc(doc(db('bal1'), 'lojas/L1/autorizacoes/falsa123456'), { tipo: 'desconto', por: 'bal1', pedidoId: 'x', valorCentavos: 99999, expiraEm: daqui(60) }));
await t('dono NÃO cria autorização', false, () => setDoc(doc(db('dono1'), 'lojas/L1/autorizacoes/falsa123456'), { tipo: 'desconto', por: 'dono1', expiraEm: daqui(60) }));
await t('caixa NÃO lê autorizações', false, () => import('firebase/firestore').then(f => f.getDoc(doc(db('bal1'), 'lojas/L1/autorizacoes/autDesc000001'))));

// PREÇO ABAIXO DO CARDÁPIO (A3): a venda só leva autorização do tipo certo, deste pedido
await t('caixa grava venda com autorização de preço do PIN', true, () => setDoc(P(db('bal1'), 'venda9'), venda({ autorizacaoPrecoId: 'autPreco00001' })));
await t('caixa NÃO usa autorização de desconto como de preço', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ autorizacaoPrecoId: 'autDesc000001' })));
await t('caixa NÃO inventa autorização de preço', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ autorizacaoPrecoId: 'naoExiste123' })));
await t('caixa NÃO troca a autorização de preço depois', false, () => updateDoc(P(db('bal1'), 'conc1'), { autorizacaoPrecoId: 'autPreco00001' }));
// DEVOLUÇÃO DO PIX (B5) e chave do acompanhamento (B2): só o servidor
await t('caixa NÃO marca Pix devolvido', false, () => updateDoc(P(db('bal1'), 'pixCanc1'), { devolucaoPix: { valorCentavos: 3000 } }));
await t('dono NÃO marca Pix devolvido direto (só pelo servidor)', false, () => updateDoc(P(db('dono1'), 'pixCanc1'), { devolucaoPix: { valorCentavos: 3000 } }));
await t('venda NÃO nasce com Pix devolvido', false, () => setDoc(P(db('bal1'), 'venda9'), venda({ devolucaoPix: { valorCentavos: 1 } })));
await t('caixa NÃO troca a chave do acompanhamento', false, () => updateDoc(P(db('bal1'), 'prep1'), { chaveAcomp: 'x' }));
// CONTAS A PAGAR: só o dono, ninguém apaga
const C = (d, id) => doc(d, 'lojas/L1/contas_pagar/' + id);
const conta = (extra = {}) => ({ descricao: 'Aluguel', categoria: 'Aluguel', fornecedor: null, valorCentavos: 200000, vencimento: '2027-01-05', status: 'aberta', criadoPor: 'dono1', ...extra });
await t('dono lança conta', true, () => setDoc(C(db('dono1'), 'n1'), conta()));
await t('caixa NÃO lança conta', false, () => setDoc(C(db('bal1'), 'n1'), conta({ criadoPor: 'bal1' })));
await t('caixa NÃO lê contas', false, () => import('firebase/firestore').then(f => f.getDoc(C(db('bal1'), 'c1'))));
await t('dono NÃO lança conta já paga', false, () => setDoc(C(db('dono1'), 'n1'), conta({ status: 'paga', pagaEm: '2026-12-18', pagaValorCentavos: 200000 })));
await t('dono NÃO lança conta de R$ 0', false, () => setDoc(C(db('dono1'), 'n1'), conta({ valorCentavos: 0 })));
await t('dono NÃO lança com vencimento fora do formato', false, () => setDoc(C(db('dono1'), 'n1'), conta({ vencimento: '20/12/2026' })));
await t('dono paga a conta', true, () => updateDoc(C(db('dono1'), 'c1'), { status: 'paga', pagaEm: '2026-12-18', pagaValorCentavos: 15000, formaPagamento: 'Pix', atualizadoEm: serverTimestamp() }));
await t('dono NÃO paga sem data', false, () => updateDoc(C(db('dono1'), 'c1'), { status: 'paga', pagaValorCentavos: 15000 }));
await t('dono cancela a conta', true, () => updateDoc(C(db('dono1'), 'c1'), { status: 'cancelada', canceladaEm: '2026-12-18' }));
await t('conta cancelada NÃO volta', false, () => updateDoc(C(db('dono1'), 'cCanc'), { status: 'aberta' }));
await t('dono NÃO apaga conta', false, () => import('firebase/firestore').then(f => f.deleteDoc(C(db('dono1'), 'c1'))));
await t('dono NÃO troca quem lançou', false, () => updateDoc(C(db('dono1'), 'c1'), { criadoPor: 'bal1' }));
// PAGAR CONTA: de onde saiu o dinheiro (v232). Da gaveta = despesa no caixa aberto + conta paga, no mesmo lote
await preparar();
const { writeBatch, arrayUnion } = await import('firebase/firestore');
const pagaDe = (extra) => ({ status: 'paga', pagaEm: '2026-12-19', pagaValorCentavos: 15000, formaPagamento: 'Dinheiro', atualizadoEm: serverTimestamp(), ...extra });
const loteGaveta = (uid, turno, conta = pagaDe({ pagoDe: 'gaveta', pagoTurnoId: turno })) => {
  const d = db(uid); const b = writeBatch(d);
  b.update(doc(d, 'lojas/L1/turnos/' + turno), { movimentos: arrayUnion({ tipo: 'despesa', valorCentavos: 15000, descricao: 'Conta: Queijo', em: Timestamp.now(), por: uid, origem: 'gaveta' }) });
  b.update(C(d, 'c1'), conta);
  return b.commit();
};
await t('dono paga conta DA GAVETA (despesa no caixa aberto junto)', true, () => loteGaveta('dono1', 'tAberto'));
await preparar();
await t('pagar da gaveta NÃO grava num caixa fechado (nada é gravado)', false, () => loteGaveta('dono1', 'tFechado'));
await t('…e a conta continua em aberto', true, () => import('firebase/firestore').then(async f => { const x = await f.getDoc(C(db('dono1'), 'c1')); if (x.data().status !== 'aberta') throw new Error('mudou'); }));
await t('dono paga conta pelo BANCO', true, () => updateDoc(C(db('dono1'), 'c1'), pagaDe({ pagoDe: 'banco', pagoTurnoId: null, formaPagamento: 'Boleto' })));
await preparar();
await t('dono paga conta pelo COFRE', true, () => updateDoc(C(db('dono1'), 'c1'), pagaDe({ pagoDe: 'cofre', pagoTurnoId: null })));
await preparar();
await t('dono paga conta com OUTRO dinheiro', true, () => updateDoc(C(db('dono1'), 'c1'), pagaDe({ pagoDe: 'outro', pagoTurnoId: null })));
await preparar();
await t('NÃO aceita origem inventada', false, () => updateDoc(C(db('dono1'), 'c1'), pagaDe({ pagoDe: 'bolso' })));
await t('NÃO aceita "da gaveta" sem dizer qual caixa', false, () => updateDoc(C(db('dono1'), 'c1'), pagaDe({ pagoDe: 'gaveta', pagoTurnoId: null })));
await t('caixa NÃO paga conta (nem da gaveta)', false, () => loteGaveta('bal1', 'tAberto'));

console.log(res.join('\n'));
console.log(`\n${res.filter(r => r.startsWith('✅')).length} de ${res.length} ok`);
await env.cleanup();
process.exit(res.some(r => r.startsWith('❌')) ? 1 : 0);
