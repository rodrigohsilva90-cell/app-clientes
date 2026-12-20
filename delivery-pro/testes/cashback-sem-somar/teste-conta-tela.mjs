// Teste da conta da tela de finalizar (20/12/2026): pega o trecho "não somar" de js/vitrine.js e roda com valores de mentira.
// Confere que a tela escolhe o maior desconto permitido e que o cashback nunca desconta a entrega (a mesma conta do Worker).
// Rodar: node teste-conta-tela.mjs ../../js/vitrine.js
import fs from 'fs';
const src = fs.readFileSync(process.argv[2], 'utf8');
const ini = src.indexOf('    // 🛡️ Cupom, prêmio do cartão fidelidade e cashback NÃO se somam');
const fim = src.indexOf('    document.getElementById(\'chk-linha-premio\')', ini);
if (ini < 0 || fim < 0) { console.log('✘ trecho não encontrado'); process.exit(1); }
const trecho = src.slice(ini, fim);
// contaCupom igual à da vitrine
const iC = src.indexOf('function contaCupom(');
const fC = src.indexOf('\n}\n', iC) + 3;
const contaCupomSrc = src.slice(iC, fC);
const rodar = new Function('e', `${contaCupomSrc}
  let { retirada, freteAtual, usarPremio, descontoPremio, subtotalCentavos, cupomAtual, usarCb, saldoCb, extra } = e;
  const cashbackAtivo = () => Boolean(extra.cashback && extra.cashback.ativo);
  const cashbackSoSaldo = () => Boolean(extra.cashback && !extra.cashback.ativo && extra.cashback.soSaldo);
  let premioAplicado = 0, descontoCupom = 0, descontoCb = 0, avisoCupom = '', totalAtual = 0;
  ${trecho}
  return { premioAplicado, descontoCupom, descontoCb, totalAtual, nome: melhor.nome, avisoCupom };`);
let ok = 0, falhas = 0;
const conferir = (nome, cond, extra = '') => { if (cond) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const base = { retirada: false, freteAtual: { freteCentavos: 700 }, usarPremio: false, descontoPremio: 0, subtotalCentavos: 3000, cupomAtual: null, usarCb: false, saldoCb: 0, extra: { cashback: { ativo: true } } };
const DEZ = { codigo: 'DEZ', regra: { tipo: 'percentual', valor: 10 } };
const FRETE = { codigo: 'FRETE', regra: { tipo: 'frete', valor: 0 } };
let r = rodar({ ...base, usarCb: true, saldoCb: 5000 });
conferir('cashback R$ 50 num pedido de R$ 30 + R$ 7: usa R$ 30, paga a entrega', r.descontoCb === 3000 && r.totalAtual === 700, JSON.stringify(r));
r = rodar({ ...base, retirada: true, usarCb: true, saldoCb: 1000 });
conferir('retirada: usa o saldo de R$ 10 inteiro', r.descontoCb === 1000 && r.totalAtual === 2000, JSON.stringify(r));
r = rodar({ ...base, cupomAtual: DEZ, usarCb: true, saldoCb: 500 });
conferir('cupom R$ 3 x cashback R$ 5: fica só o cashback', r.descontoCb === 500 && r.descontoCupom === 0 && r.totalAtual === 3200 && /cashback/.test(r.nome) && r.avisoCupom, JSON.stringify(r));
r = rodar({ ...base, cupomAtual: DEZ, usarCb: true, saldoCb: 100 });
conferir('cupom R$ 3 x cashback R$ 1: fica só o cupom', r.descontoCupom === 300 && r.descontoCb === 0 && r.totalAtual === 3400, JSON.stringify(r));
r = rodar({ ...base, usarPremio: true, descontoPremio: 1500, cupomAtual: DEZ, usarCb: true, saldoCb: 500 });
conferir('prêmio R$ 15 x cupom x cashback: fica o prêmio', r.premioAplicado === 1500 && !r.descontoCupom && !r.descontoCb && r.totalAtual === 2200, JSON.stringify(r));
r = rodar({ ...base, cupomAtual: DEZ, usarCb: true, saldoCb: 5000, extra: { cashback: { ativo: true, acumularCupom: true } } });
conferir('liberado: cupom R$ 3 + cashback R$ 27, entrega paga', r.descontoCupom === 300 && r.descontoCb === 2700 && r.totalAtual === 700, JSON.stringify(r));
r = rodar({ ...base, cupomAtual: FRETE, usarCb: true, saldoCb: 5000, extra: { cashback: { ativo: true, acumularCupom: true } } });
conferir('liberado: entrega grátis + cashback R$ 30 = R$ 0', r.descontoCupom === 700 && r.descontoCb === 3000 && r.totalAtual === 0, JSON.stringify(r));
r = rodar({ ...base, usarPremio: true, descontoPremio: 1500, cupomAtual: DEZ, usarCb: true, saldoCb: 500, extra: { cashback: { ativo: true, acumularCupom: true } } });
conferir('liberado: prêmio R$ 15 ainda ganha de cupom + cashback (R$ 8)', r.premioAplicado === 1500 && !r.descontoCupom && !r.descontoCb, JSON.stringify(r));
r = rodar({ ...base, cupomAtual: DEZ, usarCb: true, saldoCb: 5000, extra: { cashback: { ativo: false } } });
conferir('loja sem cashback: só o cupom', r.descontoCupom === 300 && !r.descontoCb, JSON.stringify(r));
r = rodar({ ...base, usarCb: true, saldoCb: 800, extra: { cashback: { ativo: false, soSaldo: true } } });
conferir('loja desligou o cashback: o saldo que sobrou ainda desconta (só os produtos)', r.descontoCb === 800 && r.totalAtual === 2900, JSON.stringify(r));
r = rodar(base);
conferir('sem nada: total = produtos + entrega', r.totalAtual === 3700 && !r.premioAplicado && !r.descontoCupom && !r.descontoCb, JSON.stringify(r));
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
