// Motivos rápidos da diferença no fechamento (js/fechamento.js motivosRapidos). Rodar da pasta testes/cartao-online:
//   RAIZ=$(cd ../.. && pwd) node --import ./stubs/registrar.mjs ../fluxo-caixa/teste-motivos.mjs
globalThis.__avisos = []; globalThis.__AppState = { lojaId: 'L1', lojaDados: {} };
const m = await import(process.env.RAIZ + '/js/fechamento.js');
let ok = 0, falhas = 0;
const conferir = (n, c) => { c ? ok++ : falhas++; console.log(c ? '✔' : '✘', n); };
conferir('falta: motivos de falta (troco errado, sangria não lançada...)', m.motivosRapidos(-1500).includes('Troco dado errado') && m.motivosRapidos(-1500).includes('Sangria ou despesa não lançada') && !m.motivosRapidos(-1500).includes('Venda não registrada'));
conferir('sobra: motivos de sobra (venda não registrada, troco recebido a mais...)', m.motivosRapidos(300).includes('Venda não registrada') && m.motivosRapidos(300).includes('Troco recebido a mais') && !m.motivosRapidos(300).includes('Troco dado errado'));
conferir('só cartão/Pix não bateu: motivo da maquininha', m.motivosRapidos(0).includes('Maquininha ou Pix com valor diferente'));
conferir('todo motivo tem 5 letras ou mais (passa na justificativa obrigatória)', [...m.motivosRapidos(-1), ...m.motivosRapidos(1), ...m.motivosRapidos(0)].every(x => x.length >= 5));
console.log(`\n${ok} de ${ok + falhas} ok`); if (falhas) process.exit(1);
