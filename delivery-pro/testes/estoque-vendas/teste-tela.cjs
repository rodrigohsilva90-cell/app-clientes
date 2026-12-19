// Teste das telas da v234: Estoque (➕ Entrada / ➖ Baixa) e faixa "Vendas do caixa".
// Roda o código real tirado de js/balcao.js num Chromium, com banco e servidor de mentira.
// node testes/estoque-vendas/teste-tela.cjs [pasta-das-fotos]
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const raiz = path.join(__dirname, '..', '..');
const src = fs.readFileSync(path.join(raiz, 'js/balcao.js'), 'utf8');
const fotos = process.argv[2] || '';
function pegar(nome, tipo = 'function') {
  const marca = tipo === 'async' ? `async function ${nome}(` : `function ${nome}(`;
  const i = src.indexOf(marca); if (i < 0) throw new Error('não achei ' + nome);
  let n = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}' && !--n) return src.slice(i, k + 1); }
}
const linha = (ini) => src.split('\n').find(l => l.startsWith(ini));
const codigo = `
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const formatarCentavos = (c) => 'R$ ' + ((Number(c)||0)/100).toFixed(2).replace('.', ',');
  const cabecalhoCfg = (ic, titulo, sub = '') => '<div class="cfg-cab"><span class="cfg-ic">'+ic+'</span><div class="cfg-tit"><h3>'+titulo+'</h3>'+(sub?'<small>'+sub+'</small>':'')+'</div><button class="cfg-x" type="button" data-fechar>✕</button></div>';
  const usaGrade = (p) => Boolean(p && p.controlarGrade && p.estoqueGrade && typeof p.estoqueGrade === 'object');
  const estoqueAtual = (p) => Number(p.estoque) || 0;
  const AppState = { lojaId: 'L1', lojaDados: {} };
  window.toasts = []; const showToast = (m) => window.toasts.push(m);
  window.chamadas = [];
  window.banco = { produtos: [
    { id: 'cox', nome: 'Coxinha', controlarEstoque: true, estoque: 40 },
    { id: 'kib', nome: 'Kibe', controlarEstoque: true, estoque: 2 },
    { id: 'cam', nome: 'Camiseta', controlarGrade: true, estoqueGrade: { 'P|Azul': 3, 'M|Azul': 0 } },
    { id: 'ref', nome: 'Refri lata', controlarEstoque: true, estoque: 0 },
    { id: 'pas', nome: 'Pastel', controlarEstoque: true, estoque: 12 },
    { id: 'emp', nome: 'Empada', controlarEstoque: true, estoque: 7 },
    { id: 'sem', nome: 'Sem controle' } ] };
  const db = {}; const doc = () => ({}); const getDoc = async () => ({ exists: () => true, data: () => structuredClone(window.banco) });
  async function apiEstoque(corpo) {
    window.chamadas.push(corpo);
    const p = window.banco.produtos.find(x => x.id === corpo.produtoId);
    if (corpo.variacao) { p.estoqueGrade[corpo.variacao] += corpo.delta; return { estoque: p.estoqueGrade[corpo.variacao] }; }
    p.estoque = Math.max(0, p.estoque + corpo.delta); return { estoque: p.estoque };
  }
  ${pegar('abrirEstoqueRapido', 'async')}
  let concluidosHoje = [];
  ${linha('const ehVendaCaixa')}
  ${pegar('desenharVendasCaixa')}
  window.t = { abrirEstoqueRapido, desenharVendasCaixa, set: (l) => { concluidosHoje = l; } };`;
let ok = 0, falhas = 0;
const conf = (n, c, x = '') => { if (c) ok++; else { falhas++; console.log('❌', n, x); } };
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 420, height: 860 }, deviceScaleFactor: fotos ? 2 : 1 });
  const css = fs.readFileSync(path.join(raiz, 'css/design-tokens.css'), 'utf8') + fs.readFileSync(path.join(raiz, 'css/styles.css'), 'utf8');
  await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body style="background:#eee"><div id="bc-vendas-caixa" class="bc-vcx" hidden></div></body></html>`);
  p.on('pageerror', e => { falhas++; console.log('❌ erro na página', e.message); });
  await p.addScriptTag({ content: codigo });
  const espera = () => p.waitForTimeout(150);

  await p.evaluate(() => t.abrirEstoqueRapido()); await espera();
  conf('botões Entrada e Baixa aparecem', await p.isVisible('[data-mov="entrada"]') && await p.isVisible('[data-mov="baixa"]'));
  if (fotos) await p.screenshot({ path: path.join(fotos, 'estoque-1-botoes.png') });

  // Entrada de 24 coxinhas
  await p.click('[data-mov="entrada"]'); await espera();
  await p.selectOption('[data-mprod]', 'cox'); await p.fill('[data-mqtd]', '24'); await p.dispatchEvent('[data-mqtd]', 'input');
  conf('entrada mostra como vai ficar', (await p.textContent('[data-mefeito]')).includes('Tem 40 un. → vai ficar 64 un.'), await p.textContent('[data-mefeito]'));
  if (fotos) await p.screenshot({ path: path.join(fotos, 'estoque-2-entrada.png') });
  await p.click('[data-mok]'); await espera();
  let ch = await p.evaluate(() => chamadas.at(-1));
  conf('entrada manda +24 reposição', ch.produtoId === 'cox' && ch.delta === 24 && ch.motivo === 'reposicao', JSON.stringify(ch));
  conf('janela da entrada fecha', !(await p.$('.es2-mov')));
  conf('aviso de entrada', (await p.evaluate(() => toasts.at(-1))).includes('➕ 24 un. de Coxinha · agora: 64'));

  // Baixa maior que o estoque é bloqueada
  await p.click('[data-mov="baixa"]'); await espera();
  await p.selectOption('[data-mprod]', 'kib'); await p.dispatchEvent('[data-mprod]', 'change');
  await p.fill('[data-mqtd]', '5'); await p.dispatchEvent('[data-mqtd]', 'input');
  conf('baixa acima do estoque bloqueada', await p.isDisabled('[data-mok]') && (await p.textContent('[data-mefeito]')).includes('Só tem 2 un.'));
  await p.click('[data-mmenos]'); await p.click('[data-mmenos]'); await p.click('[data-mmenos]');
  conf('botão − ajusta a quantidade', (await p.inputValue('[data-mqtd]')) === '2' && !(await p.isDisabled('[data-mok]')));
  await p.check('input[name="es2-mot"][value="consumo"]');
  if (fotos) await p.screenshot({ path: path.join(fotos, 'estoque-3-baixa.png') });
  await p.click('[data-mok]'); await espera();
  ch = await p.evaluate(() => chamadas.at(-1));
  conf('baixa manda −2 consumo', ch.produtoId === 'kib' && ch.delta === -2 && ch.motivo === 'consumo', JSON.stringify(ch));

  // Produto com tamanho/cor
  await p.click('[data-mov="entrada"]'); await espera();
  await p.selectOption('[data-mprod]', 'cam'); await p.dispatchEvent('[data-mprod]', 'change');
  conf('tamanho/cor aparece', await p.isVisible('[data-mvar]'));
  await p.selectOption('[data-mvar]', 'M|Azul'); await p.dispatchEvent('[data-mvar]', 'change');
  await p.fill('[data-mqtd]', '6'); await p.dispatchEvent('[data-mqtd]', 'input');
  await p.click('[data-mok]'); await espera();
  ch = await p.evaluate(() => chamadas.at(-1));
  conf('entrada na variação certa', ch.variacao === 'M|Azul' && ch.delta === 6, JSON.stringify(ch));

  // Busca
  await p.click('[data-mov="baixa"]'); await espera();
  await p.fill('[data-mbusca]', 'emp'); await p.dispatchEvent('[data-mbusca]', 'input');
  const opts = await p.$$eval('[data-mprod] option', o => o.map(x => x.value));
  conf('busca filtra produto', opts.length === 1 && opts[0] === 'emp', JSON.stringify(opts));
  await p.fill('[data-mqtd]', '0'); await p.dispatchEvent('[data-mqtd]', 'input');
  conf('zero não deixa salvar', await p.isDisabled('[data-mok]'));
  await p.click('.es2-mov [data-fechar]');
  conf('sem controle não aparece', !(await p.evaluate(() => [...document.querySelectorAll('.es2-pr strong')].some(s => s.textContent === 'Sem controle'))));
  await p.evaluate(() => document.querySelectorAll('.gc-overlay').forEach(o => o.remove()));

  // Faixa Vendas do caixa
  await p.evaluate(() => { t.set([]); t.desenharVendasCaixa(); });
  conf('sem venda do caixa: faixa escondida', await p.isHidden('#bc-vendas-caixa'));
  await p.evaluate(() => {
    const h = (hh, mm) => ({ toDate: () => new Date(2026, 11, 19, hh, mm) });
    t.set([
      { id: 'a1', numeroPedido: 31, status: 'concluido', canal: 'balcao', terminalId: 'CX1', operadorNome: 'Ana Paula', totalCentavos: 2500, entregueEm: h(14, 32) },
      { id: 'a2', numeroPedido: 30, status: 'concluido', canal: 'site', tipoEntrega: 'entrega', totalCentavos: 9900, entregueEm: h(14, 10) },
      { id: 'a3', numeroPedido: 29, status: 'concluido', canal: 'balcao', terminalId: 'CX2', totalCentavos: 1250, entregueEm: h(13, 55) },
      { id: 'a4', numeroPedido: 28, status: 'concluido', canal: 'balcao', terminalId: 'CX1', operadorNome: 'Ana', totalCentavos: 4000, entregueEm: h(12, 1) },
      { id: 'a5', numeroPedido: 27, status: 'ocorrencia', canal: 'balcao', terminalId: 'CX1', totalCentavos: 777, entregueEm: h(11, 0) } ]);
    t.desenharVendasCaixa();
  });
  const txt = await p.textContent('#bc-vendas-caixa');
  conf('faixa aparece com total só do caixa', !(await p.isHidden('#bc-vendas-caixa')) && txt.includes('3 vendas') && txt.includes('R$ 77,50'), txt);
  const cx = await p.$$eval('.bc-vcx-cx', l => l.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  conf('CX1 2 vendas R$ 65,00 última 14:32', cx[0].includes('CX1') && cx[0].includes('2 vendas') && cx[0].includes('R$ 65,00') && cx[0].includes('14:32'), cx[0]);
  conf('CX2 1 venda R$ 12,50', cx[1].includes('CX2') && cx[1].includes('1 venda') && cx[1].includes('R$ 12,50'), cx[1]);
  const ult = await p.$$eval('.bc-vcx-ult li', l => l.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  conf('últimas vendas sem pedido do site', ult.length === 3 && ult[0].includes('#31') && ult[0].includes('Ana') && !ult.join().includes('#30'), JSON.stringify(ult));
  if (fotos) { await p.setViewportSize({ width: 420, height: 330 }); await p.screenshot({ path: path.join(fotos, 'vendas-caixa.png') }); }
  console.log(`${ok} de ${ok + falhas} ok`);
  await b.close(); process.exit(falhas ? 1 : 0);
})();
