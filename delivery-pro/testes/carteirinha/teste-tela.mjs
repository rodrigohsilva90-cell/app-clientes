// Carteirinha na "Minha conta" (htmlCarteirinha de js/conta-cliente.js).
// Rodar (de testes/cartao-online): RAIZ=$(cd ../.. && pwd) node --import ./stubs/registrar.mjs ../carteirinha/teste-tela.mjs
const { htmlCarteirinha } = await import(process.env.RAIZ + '/js/conta-cliente.js');
let ok = 0, falhas = 0;
const c = (n, cond, x = '') => { if (cond) { ok++; console.log('✔', n); } else { falhas++; console.log('✘', n, x); } };
const lojas = [
  { slug: 'pizza-a', nome: 'Pizza <b>A</b>', cashback: { saldoCentavos: 840, validoAte: '2027-01-09' }, fidelidade: { carimbos: 3, meta: 10, premios: 1, premioCentavos: 1500 }, agendados: [{ id: 'p1', chave: 'k1', numero: 41, quando: '2026-12-21T15:00:00.000Z', totalCentavos: 5990 }] },
  { slug: 'burguer-b', nome: 'Burguer B', cashback: { saldoCentavos: 300, validoAte: null, lojaDesligou: true }, fidelidade: null, agendados: [] },
  { slug: 'vazia', nome: 'Sem nada', cashback: null, fidelidade: null, agendados: [] },
  { slug: '../x', nome: 'Estranha', cashback: { saldoCentavos: 1 }, agendados: [] }
];
const h = htmlCarteirinha(lojas, 'pizza-a');
c('título e soma do cashback', /Minha carteirinha/.test(h) && /11,40/.test(h) && /Cada saldo só vale na loja dele/.test(h), h.slice(0, 300));
c('saldo com validade e "não expira"', /vale até 09\/01/.test(h) && /não expira/.test(h));
c('fidelidade com carimbos e prêmio', /3 de 10<\/b> carimbos/.test(h) && /1 prêmio<\/b>/.test(h));
c('agendado com link do acompanhamento', h.includes('/pizza-a/pedido/p1#k=k1') && /Agendado #41/.test(h));
c('loja que desligou o cashback avisa', /não dá mais cashback/.test(h));
c('loja sem nada e endereço estranho ficam de fora', !/Sem nada/.test(h) && !/Estranha/.test(h));
c('nome não vira código, esta loja marcada', !/<b>A<\/b>/.test(h) && /&lt;b&gt;/.test(h) && /esta loja/.test(h));
c('sem nada em loja nenhuma: some', htmlCarteirinha([lojas[2]], 'x') === '' && htmlCarteirinha(null, 'x') === '');
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
