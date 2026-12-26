// Tela do 📈 Fluxo de caixa (js/fluxo-caixa.js): as funções que montam o HTML, com uma resposta do servidor de mentira.
// Rodar da pasta testes/cartao-online (tem os stubs, sem Firebase):
//   RAIZ=$(cd ../.. && pwd) node --import ./stubs/registrar.mjs ../fluxo-caixa/teste-tela.mjs
globalThis.__avisos = []; globalThis.__AppState = { lojaId: 'L1', papelLoja: 'dono', lojaDados: {} };
const m = await import(process.env.RAIZ + '/js/fluxo-caixa.js');
let ok = 0, falhas = 0;
const conferir = (nome, c, extra = '') => { if (c) { ok++; console.log('✔', nome); } else { falhas++; console.log('✘', nome, extra); } };
const r = {
  dia: '2026-12-18', hoje: '2026-12-20', caixasAbertos: 1, soDonoOcultos: 2, possiveisDobros: 1,
  totais: { entradas: 73000, saidas: 37500, sobras: 300, faltas: 1500, saldo: 34300, porMeio: { pix: { entradas: 15000, saidas: 9000 }, cartao: { entradas: 20000, saidas: 0 }, dinheiro: { entradas: 31000, saidas: 28500 }, app: { entradas: 7000, saidas: 0 }, banco: { entradas: 0, saidas: 0 }, outro: { entradas: 0, saidas: 0 } } },
  linhas: [
    { tipo: 'entrada', categoria: 'Vendas', oque: 'Vendas no Pix · Caixa 1 (turno 4)', meio: 'pix', valorCentavos: 15000, emMs: Date.UTC(2026, 11, 19, 2) },
    { tipo: 'saida', categoria: 'Despesa do caixa', oque: 'Botijão de <gás>', meio: 'dinheiro', valorCentavos: 12000, emMs: Date.UTC(2026, 11, 18, 15), caixa: 'Caixa 1 (turno 4)', possivelDobro: 'Mesmo valor em "Pagamento do motoboy".' },
    { tipo: 'interno', categoria: 'Sangria (gaveta → cofre)', oque: 'Levado ao cofre', meio: 'dinheiro', valorCentavos: 20000, emMs: Date.UTC(2026, 11, 18, 17) },
    { tipo: 'interno', categoria: 'Troco ao motoboy', oque: 'Troco Rui', meio: 'dinheiro', valorCentavos: 3000, situacao: 'na rua', quem: 'Rui' },
    { tipo: 'ajuste', sinal: -1, categoria: 'Falta no caixa', oque: 'Faltou na gaveta ao fechar · Caixa 1', meio: 'dinheiro', valorCentavos: 1500, motivo: 'Troco errado', autorizou: 'PIN do gerente Gil' },
    { tipo: 'ajuste', sinal: 1, categoria: 'Sobra no caixa', oque: 'Sobrou na gaveta ao fechar · Caixa 3', meio: 'dinheiro', valorCentavos: 300, dentroTolerancia: true }
  ]
};
let h = m.htmlFluxoDia(r);
conferir('resumo com entradas, saídas, sobra, falta e saldo', /Entradas<\/small><b class="fx-pos">R\$ 730,00/.test(h) && /Saídas<\/small><b class="fx-neg">R\$ 375,00/.test(h) && /Sobra no caixa<\/small><b class="fx-atencao">\+R\$ 3,00/.test(h) && /Falta no caixa<\/small><b class="fx-neg">−R\$ 15,00/.test(h) && /Saldo do dia<\/small><b class="fx-pos">R\$ 343,00/.test(h));
conferir('por meio: Pix entra e sai, cartão só entra; banco zerado some', /⚡ Pix: \+R\$ 150,00 −R\$ 90,00/.test(h) && /💳 Cartão: \+R\$ 200,00/.test(h) && !/🏦 Banco:/.test(h));
conferir('avisa caixa aberto, lançamentos só do dono e possível lançamento em dobro', /1 caixa ainda está aberto/.test(h) && /2 lançamentos de pagamento da equipe só o dono vê/.test(h) && /1 saída\(s\) com o mesmo valor/.test(h));
conferir('nenhum botão de editar ou apagar', !/editar|apagar|excluir|data-editar|data-apagar/i.test(h.replace(/Nada aqui se edita nem se apaga/, '')));
conferir('texto do lançamento escapado (sem HTML de fora)', /Botijão de &lt;gás&gt;/.test(h) && !/<gás>/.test(h));
conferir('saída com − em vermelho, entrada com + em verde, interno sem sinal', /fx-neg">−R\$ 120,00/.test(h) && /fx-pos">\+R\$ 150,00/.test(h) && /fx-neutro">R\$ 200,00/.test(h));
conferir('falta mostra o motivo e quem autorizou', /Motivo: Troco errado · 🔐 PIN do gerente Gil/.test(h));
conferir('sobra dentro da tolerância marcada', /dentro da tolerância/.test(h));
conferir('troco na rua marcado', /<b>na rua<\/b>/.test(h));
conferir('linha com possível dobro destacada', /fx-dobro/.test(h) && /⚠️ Mesmo valor em &quot;Pagamento do motoboy&quot;/.test(h));
// Separado por caixa (pedido do dono, 20/12/2026)
const gr = m.gruposPorCaixa([
  { tipo: 'entrada', valorCentavos: 15000, caixa: 'Caixa 2 (turno 3)' }, { tipo: 'saida', valorCentavos: 8000 },
  { tipo: 'entrada', valorCentavos: 5000, caixa: 'Caixa 1 (turno 4)' }, { tipo: 'saida', valorCentavos: 1200, caixa: 'Caixa 1 (turno 4)' },
  { tipo: 'ajuste', sinal: -1, valorCentavos: 1500, caixa: 'Caixa 1 (turno 4)' }, { tipo: 'interno', valorCentavos: 20000, caixa: 'Caixa 1 (turno 4)' }]);
conferir('grupos por caixa em ordem (Caixa 1, Caixa 2) e o que não passou pela gaveta no fim', gr.map(g => g.nome).join(' | ') === `Caixa 1 (turno 4) | Caixa 2 (turno 3) | ${m.FORA_DO_CAIXA}`, gr.map(g => g.nome).join(' | '));
conferir('subtotal de cada caixa (entradas, saídas, falta; interno fora da conta)', gr[0].entradas === 5000 && gr[0].saidas === 1200 && gr[0].faltas === 1500 && gr[1].entradas === 15000 && gr[2].saidas === 8000);
h = m.htmlFluxoDia(r);
conferir('a tela mostra um bloco por caixa, com o subtotal no título', (h.match(/class="fx-caixa"/g) || []).length === 2 && /data-caixa="Caixa 1 \(turno 4\)"/.test(h) && /🏦 Fora do caixa/.test(h));
h = m.htmlFluxoDia(r, 'ajuste');
conferir('filtro Sobra e falta mostra só os ajustes', (h.match(/class="fx-linha/g) || []).length === 2 && /data-filtro="ajuste">⚖️ Sobra e falta/.test(h) && /rl-chip ativo" data-filtro="ajuste"/.test(h));
h = m.htmlFluxoDia(r, 'saida');
conferir('filtro Saídas não mostra sangria nem troco (só mudam o dinheiro de lugar)', (h.match(/class="fx-linha/g) || []).length === 1 && !/Sangria/.test(h.split('fx-lista')[1]));
h = m.htmlFluxoDia({ dia: '2026-12-19', hoje: '2026-12-20', linhas: [], totais: { entradas: 0, saidas: 0, sobras: 0, faltas: 0, saldo: 0, porMeio: {} } });
conferir('dia sem movimento', /Nenhum movimento neste período/.test(h) && !/caixa ainda está aberto/.test(h));
console.log(`\n${ok} de ${ok + falhas} ok`);
if (falhas) process.exit(1);
