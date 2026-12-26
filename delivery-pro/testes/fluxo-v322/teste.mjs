// v322: Fluxo de caixa — quanto tenho agora, períodos, gráfico, categorias
// tocáveis, CSV, lançamento manual e critério único de dia (vira às 5h).
// node testes/fluxo-v322/teste.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';
const raiz = fileURLToPath(new URL('../../', import.meta.url));
const ler = (p) => readFileSync(raiz + p, 'utf8');
let ok = 0, falhas = 0;
const conf = (n, c, extra = '') => { if (c) ok++; else { falhas++; console.log('❌', n, extra); } };
conf('sw v322', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v331';"));

// Servidor: montarFluxoDia com critério único e lançamento manual
let w = ler('worker/index.js');
w = w.replace('async function tokenGoogle(conta) {', 'async function tokenGoogle(conta) { return "tok-falso";\n');
w = w.replace('async function verificarTokenFirebase(token, projectId) {', 'async function verificarTokenFirebase(token, projectId) { if (!token) throw new Error("x"); return { sub: token, auth_time: Math.floor(Date.now()/1000) };\n');
w += '\nexport { montarFluxoDia };\n';
writeFileSync('/tmp/fluxo-v322-worker.mjs', w);
const { montarFluxoDia } = await import('/tmp/fluxo-v322-worker.mjs');
const loja = { fusoHorario: 'America/Sao_Paulo' };
const sp = (d, h, m = 0) => new Date(Date.UTC(2026, 11, d, h + 3, m));
const turno = { id: 'T1', status: 'aberto', terminalId: 'CX01', numeroTurno: 2, abertoEm: sp(25, 11), movimentos: [
  { tipo: 'sangria', valorCentavos: 1500, descricao: 'Levado ao cofre', em: sp(25, 14) },
  { tipo: 'entrada_manual', valorCentavos: 5000, descricao: 'Venda de sucata', categoria: 'Outra entrada', meio: 'pix', em: sp(25, 15) },
  { tipo: 'saida_manual', valorCentavos: 2000, descricao: 'Embalagens', categoria: 'Fornecedor / mercadoria', meio: 'dinheiro', em: sp(26, 2) },
] };
const r25 = montarFluxoDia({ dia: '2026-12-25', loja, turnos: [turno], fechamentos: [], pagamentos: [], contas: [], pedidos: [], dono: true });
conf('manual entrada com categoria entra', r25.totais.entradas === 5000 && r25.linhas.some(l => l.categoria === 'Outra entrada' && l.meio === 'pix'));
conf('sangria interno, fora das saídas', r25.totais.saidas === 2000 && r25.linhas.some(l => l.tipo === 'interno' && /Sangria/.test(l.categoria)));
conf('saída manual da madrugada conta no dia da loja anterior (vira às 5h)', r25.linhas.some(l => l.categoria === 'Fornecedor / mercadoria' && l.dia === '2026-12-25'));
const r26 = montarFluxoDia({ dia: '2026-12-26', loja, turnos: [turno], fechamentos: [], pagamentos: [], contas: [], pedidos: [], dono: true });
conf('não repete no dia seguinte', r26.linhas.length === 0);
conf('critério escrito dia da loja 5h', /Dia da loja, vira às 5h/.test(r25.criterioDia) && /Sangria e suprimento só mudam/.test(r25.criterioDia));

// Tela: funções puras com stubs
process.chdir(raiz + 'testes/cartao-online');
process.env.RAIZ = raiz.replace(/\/$/, '');
globalThis.__avisos = []; globalThis.__AppState = { lojaId: 'L1', papelLoja: 'dono', lojaDados: {} };
register('./stubs/hooks.mjs', new URL('../cartao-online/', import.meta.url));
const m = await import(raiz + 'js/fluxo-caixa.js');
const resp = {
  periodo: 'semana', inicio: '2026-12-21', fim: '2026-12-27', dia: '2026-12-27', hoje: '2026-12-26',
  quantoTenho: { gavetaCentavos: 229020, onlineHojeCentavos: 9980, naRuaCentavos: 0, totalCentavos: 239000, caixas: [{ turnoId: 'T1', terminalId: 'CX01' }], nota: 'O saldo acumulado da conta do banco o sistema não conhece.' },
  totais: { entradas: 412223, saidas: 1500, sobras: 1000, faltas: 0, saldo: 411723, porMeio: { pix: { entradas: 9980, saidas: 0 } } },
  anterior: { inicio: '2026-12-14', fim: '2026-12-20', totais: { entradas: 200000, saidas: 1000, saldo: 199000 } },
  porDia: [{ dia: '2026-12-25', entradas: 9980, saidas: 0, sobras: 1000, faltas: 0, saldo: 10980 },
           { dia: '2026-12-26', entradas: 0, saidas: 1500, sobras: 0, faltas: 0, saldo: -1500 }],
  categorias: [{ tipo: 'entrada', categoria: 'Vendas', totalCentavos: 412223, qtd: 3 },
               { tipo: 'interno', categoria: 'Sangria (gaveta → cofre)', totalCentavos: 1500, qtd: 1 }],
  linhas: [
    { dia: '2026-12-25', tipo: 'entrada', categoria: 'Vendas', oque: 'Vendas no Pix', meio: 'pix', valorCentavos: 9980, emMs: Date.UTC(2026, 11, 25, 15) },
    { dia: '2026-12-25', tipo: 'interno', categoria: 'Sangria (gaveta → cofre)', oque: 'Levado ao cofre', meio: 'dinheiro', valorCentavos: 1500, emMs: Date.UTC(2026, 11, 25, 17) },
  ],
  criterioDia: 'Dia da loja, vira às 5h',
};
const h = m.htmlFluxoDia(resp);
conf('quanto tenho agora com partes', /Quanto tenho agora/.test(h) && /R\$ 2390,00|R\$ 2\.390,00/.test(h) && /Na gaveta/.test(h) && /Online de hoje/.test(h) && /Na rua \/ a receber/.test(h));
conf('saldo do período explicado', /Saldo do período/.test(h));
conf('comparação com anterior', /Comparando com o período anterior/.test(h) && /▲/.test(h));
conf('gráfico por dia', /fx-grafico/.test(h) && /fx-g-entra/.test(h) && /fx-g-sai/.test(h));
conf('categorias tocáveis', /data-categoria="entrada\|Vendas"/.test(h) && /toque para ver os lançamentos/.test(h));
const hCat = m.htmlFluxoDia(resp, 'tudo', 'interno|Sangria (gaveta → cofre)');
conf('categoria abre só os lançamentos dela', (hCat.match(/class="fx-linha/g) || []).length === 1 && /Mostrar todas as categorias/.test(hCat));
const csv = m.csvFluxo(resp);
conf('csv direto com cabeçalho e valores', csv.includes('Dia;Hora;Tipo;Categoria') && csv.includes('"2026-12-25"') && csv.includes('"99,80"') && csv.includes('"0,00"'));

// Fonte: períodos, manual, csv, mês sem trocar de tela, mural coerente
const tela = ler('js/fluxo-caixa.js'), worker = ler('worker/index.js'), contas = ler('js/contas-pagar.js');
conf('períodos dia semana mês intervalo', ['dia', 'semana', 'mes', 'intervalo'].every(k => tela.includes(`['${k}'`)) && tela.includes('data-aplicar'));
conf('exportar e lançar na tela', tela.includes('data-csv') && tela.includes('data-lancar') && tela.includes('entrada_manual') && tela.includes('popupFluxo'));
conf('mês sem trocar de tela', !tela.includes('Ver o mês (com contas'));
conf('servidor período e quanto tenho', worker.includes("periodo === 'semana'") && worker.includes('quantoTenho') && worker.includes('onlineHojeCentavos') && worker.includes('categorias'));
conf('servidor manual com categoria', worker.includes("'entrada_manual', 'saida_manual'") && worker.includes('manualDin'));
conf('mural turno anterior x caixa aberto', worker.includes('turno anterior do') && worker.includes('o caixa atual segue aberto'));
conf('contas sangria interno igual', contas.includes('Sangria (interno)') && contas.includes('não é saída nem despesa, em nenhum período'));

console.log(`\n${ok} ok, ${falhas} falhas`);
if (falhas) process.exit(1);
