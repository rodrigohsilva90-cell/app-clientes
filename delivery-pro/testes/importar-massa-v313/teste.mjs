// v313: importar produtos (CSV/Excel/texto colado) com prévia e duplicados,
// cadastrar vários rápido, ações em massa, ordem arrastando e exportar.
// node testes/importar-massa-v313/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const gestao = ler('js/gestao-cardapio.js'), worker = ler('worker/index.js'),
  css = ler('css/styles.css'), sw = ler('sw.js'), build = ler('publish/build.mjs');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v314', sw.includes("const CACHE_NAME = 'delivery-pro-v330';"));
conf('importacao no cache e no bundle', sw.includes("'/js/importacao.js'") && build.includes("'js/importacao.js'"));

const m = await import(new URL('../../js/importacao.js', import.meta.url));

// --- Modelo e CSV ---
conf('modelo tem as colunas', m.MODELO_PLANILHA_CSV.startsWith('categoria;produto;descricao;preco;codigo_barras;codigo_curto;estoque;custo;foto'));
const doModelo = m.lerCsvProdutos(m.MODELO_PLANILHA_CSV);
conf('modelo le 2 produtos sem erro', doModelo.linhas.length === 2 && doModelo.linhas.every(l => !l.erros.length));
conf('modelo preco e codigo', doModelo.linhas[0].precoCentavos === 18990 && doModelo.linhas[0].codigoBarras === '7891000100103' && doModelo.linhas[0].estoque === 12);
const csvVirgula = m.lerCsvProdutos('produto,preco\nArroz 5kg,"24,90"\nFeijão,8.50');
conf('csv com virgula e aspas', csvVirgula.linhas.length === 2 && csvVirgula.linhas[0].precoCentavos === 2490 && csvVirgula.linhas[1].precoCentavos === 850);
const csvErros = m.lerCsvProdutos('categoria;produto;preco;codigo_barras\nRações;;10,00;\nRações;Ração X;abc;\nRações;Ração Y;10,00;7891000100105\nRações;Ração Z;10,00;12345');
conf('erro sem nome nomeado', csvErros.linhas[0].erros.some(e => /sem nome/.test(e)));
conf('erro preco nomeado', csvErros.linhas[1].erros.some(e => /preço inválido/.test(e)));
conf('erro digito nomeado', csvErros.linhas[2].erros.some(e => /dígito verificador errado/.test(e)));
conf('codigo interno avisa', !csvErros.linhas[3].erros.length && csvErros.linhas[3].codigoInterno);
conf('csv vazio explica', Boolean(m.lerCsvProdutos('').erro));
conf('csv sem colunas explica', Boolean(m.lerCsvProdutos('foo\nbar').erro));
const semCab = m.lerCsvProdutos('Arroz 5kg;24,90\nFeijão;8,50');
conf('csv sem cabecalho produto preco', semCab.linhas.length === 2 && semCab.linhas[0].nome === 'Arroz 5kg');

// --- Texto colado ---
const texto = m.lerTextoColadoProdutos([
  'Rações:',
  'Ração para cães 15kg - R$ 189,90',
  'Bolinha de borracha 19,90 7891000100103',
  'Petisco;12,50',
  'BRINQUEDOS',
  'Osso de nylon | 24,90',
  '20,00 Corda de algodão',
  'Produto sem preco'
].join('\n'));
conf('texto le 5 com preco', texto.linhas.filter(l => !l.erros.length).length === 5);
conf('texto categoria dos dois pontos', texto.linhas[0].categoria === 'Rações' && texto.linhas[0].precoCentavos === 18990);
conf('texto codigo sai do nome', texto.linhas[1].nome === 'Bolinha de borracha' && texto.linhas[1].codigoBarras === '7891000100103');
conf('texto categoria maiuscula', texto.linhas[3].categoria === 'BRINQUEDOS');
conf('texto preco na frente', texto.linhas[4].nome === 'Corda de algodão' && texto.linhas[4].precoCentavos === 2000);
conf('texto sem preco vira erro nomeado', texto.linhas[5].erros.length > 0);

// --- Excel .xlsx (zip montado aqui, com deflate de verdade) ---
function crc32(buf) {
  let tabela = crc32.t;
  if (!tabela) {
    tabela = crc32.t = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; tabela[n] = c >>> 0; }
  }
  let crc = 0xFFFFFFFF;
  for (const b of buf) crc = tabela[(crc ^ b) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function montarZip(arquivos) {
  const partes = [], central = [];
  let desloc = 0;
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    const nomeBuf = Buffer.from(nome), dados = Buffer.from(conteudo);
    const comprimido = deflateRawSync(dados);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(dados), 14); local.writeUInt32LE(comprimido.length, 18); local.writeUInt32LE(dados.length, 22);
    local.writeUInt16LE(nomeBuf.length, 26);
    partes.push(local, nomeBuf, comprimido);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc32(dados), 16); cen.writeUInt32LE(comprimido.length, 20); cen.writeUInt32LE(dados.length, 24);
    cen.writeUInt16LE(nomeBuf.length, 28); cen.writeUInt32LE(desloc, 42);
    central.push(cen, nomeBuf);
    desloc += 30 + nomeBuf.length + comprimido.length;
  }
  const tamCentral = central.reduce((a, b) => a + b.length, 0);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(Object.keys(arquivos).length, 8); fim.writeUInt16LE(Object.keys(arquivos).length, 10);
  fim.writeUInt32LE(tamCentral, 12); fim.writeUInt32LE(desloc, 16);
  return Buffer.concat([...partes, ...central, fim]);
}
const xlsx = montarZip({
  'xl/workbook.xml': '<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Produtos" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<?xml version="1.0"?><sst><si><t>categoria</t></si><si><t>produto</t></si><si><t>preco</t></si><si><t>estoque</t></si><si><t>Rações</t></si><si><t>Ração &amp; cia 15kg</t></si></sst>',
  'xl/worksheets/sheet1.xml': '<?xml version="1.0"?><worksheet><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>'
    + '<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2" t="s"><v>5</v></c><c r="C2"><v>189.9</v></c><c r="D2"><v>12</v></c></row>'
    + '<row r="3"><c r="A3" t="inlineStr"><is><t>Brinquedos</t></is></c><c r="B3" t="inlineStr"><is><t>Bolinha</t></is></c><c r="C3"><v>19.9</v></c></row>'
    + '</sheetData></worksheet>'
});
const doExcel = await m.lerXlsxProdutos(xlsx.buffer.slice(xlsx.byteOffset, xlsx.byteOffset + xlsx.byteLength));
conf('xlsx le 2 produtos', doExcel.linhas.length === 2 && doExcel.linhas.every(l => !l.erros.length));
conf('xlsx preco numerico e estoque', doExcel.linhas[0].precoCentavos === 18990 && doExcel.linhas[0].estoque === 12 && doExcel.linhas[0].nome === 'Ração & cia 15kg');
conf('xlsx inlineStr', doExcel.linhas[1].nome === 'Bolinha' && doExcel.linhas[1].categoria === 'Brinquedos');
await m.lerXlsxProdutos(new ArrayBuffer(10)).then(
  () => conf('xlsx invalido explica', false),
  (e) => conf('xlsx invalido explica', /não parece um Excel/.test(e.message)));

// --- Duplicados e aplicar importação ---
const rascunho = {
  categorias: [{ id: 'cat1', nome: 'Rações' }],
  produtos: [
    { id: 'p1', categoriaId: 'cat1', nome: 'Ração para cães adultos 15kg', precoCentavos: 18000, codigoBarras: '7891000100103', controlarEstoque: true, estoque: 3 },
    { id: 'p2', categoriaId: 'cat1', nome: 'Petisco dental', precoCentavos: 1200 }
  ]
};
const linhasImp = m.analisarImportacao(m.lerCsvProdutos([
  'categoria;produto;preco;codigo_barras;estoque',
  'Rações;Ração para cães adultos 15kg;189,90;7891000100103;12',
  'Rações;petisco dental;13,50;;20',
  'Brinquedos;Bolinha;19,90;;30',
  'Brinquedos;Bolinha;19,90;;30'
].join('\n')).linhas, rascunho.produtos);
conf('duplicado por codigo', linhasImp[0].duplicado && linhasImp[0].duplicado.tipo === 'codigo' && linhasImp[0].duplicado.produtoId === 'p1');
conf('duplicado por nome sem acento/caixa', linhasImp[1].duplicado && linhasImp[1].duplicado.tipo === 'nome');
conf('duplicado dentro do arquivo', linhasImp[3].duplicado && linhasImp[3].duplicado.onde === 'arquivo');
const pulando = m.aplicarImportacao(rascunho, linhasImp, { acaoDuplicado: 'pular', nascemPausados: true, hoje: '2026-12-25' });
conf('pular: so o novo entra', pulando.resumo.criados === 1 && pulando.resumo.pulados === 3 && pulando.produtos.length === 3);
conf('novo nasce pausado com estoque', (() => { const p = pulando.produtos.find(x => x.nome === 'Bolinha'); return p.pausado && p.controlarEstoque && p.estoque === 30; })());
conf('categoria nova criada', pulando.resumo.categoriasCriadas.includes('Brinquedos'));
conf('rascunho original intacto', rascunho.produtos.length === 2 && rascunho.categorias.length === 1);
const atualizando = m.aplicarImportacao(rascunho, linhasImp, { acaoDuplicado: 'atualizar', nascemPausados: false, hoje: '2026-12-25' });
conf('atualizar preco e estoque', (() => { const p = atualizando.produtos.find(x => x.id === 'p1'); return p.precoCentavos === 18990 && p.estoque === 12; })());
conf('atualizar conta e cria o resto', atualizando.resumo.atualizados === 2 && atualizando.resumo.criados === 2);
conf('a venda quando escolhido', atualizando.produtos.filter(x => x.nome === 'Bolinha').every(x => !x.pausado));
const criando = m.aplicarImportacao(rascunho, linhasImp, { acaoDuplicado: 'criar', nascemPausados: true });
conf('criar outro sem codigo repetido', criando.resumo.criados === 4 && criando.resumo.semCodigo === 1
  && criando.produtos.filter(x => x.codigoBarras === '7891000100103').length === 1);
const destino = m.aplicarImportacao(rascunho, linhasImp, { acaoDuplicado: 'pular', categoriaDestinoId: 'cat1' });
conf('categoria escolhida para todos', destino.produtos.find(x => x.nome === 'Bolinha').categoriaId === 'cat1' && !destino.resumo.categoriasCriadas.length);

// --- Grade rápida ---
const grade = m.linhasDaGradeRapida([
  { nome: 'Arroz 5kg', preco: '24,90', codigoBarras: '7891000100103' },
  { nome: '', preco: '', codigoBarras: '' },
  { nome: 'Feijão', preco: 'abc', codigoBarras: '' }
], 'Mercearia');
conf('grade ignora linha vazia', grade.length === 2);
conf('grade erro por linha', grade[1].erros.some(e => /preço inválido/.test(e)));

// --- Ações em massa ---
const catalogo = {
  categorias: [{ id: 'c1', nome: 'A' }, { id: 'c2', nome: 'B' }],
  produtos: [
    { id: 'a', categoriaId: 'c1', nome: 'Arroz', precoCentavos: 2000, controlarEstoque: true, estoque: 5 },
    { id: 'b', categoriaId: 'c1', nome: 'Feijão', precoCentavos: 1000, pausado: true },
    { id: 'c', categoriaId: 'c2', nome: 'Rascunho', precoCentavos: 0, pausado: true },
    { id: 'd', categoriaId: 'c2', nome: 'Grade', precoCentavos: 5000, controlarGrade: true, estoqueGrade: { 'P|-': 2 } }
  ]
};
conf('previa pausar ignora ja pausado', (() => { const p = m.previaMassa(catalogo.produtos, ['a', 'b'], 'pausar'); return p.alterados.length === 1 && p.ignorados.length === 1; })());
conf('previa nao mexe', !catalogo.produtos[0].pausado);
conf('reativar ignora rascunho', m.previaMassa(catalogo.produtos, ['b', 'c'], 'reativar').ignorados.some(x => /rascunho/.test(x.motivo)));
const massaEstoque = m.aplicarMassa(catalogo, ['a', 'd'], 'estoque', { modo: 'somar', valor: 10, hoje: '2026-12-25' });
conf('estoque soma e grade fica de fora', massaEstoque.produtos[0].estoque === 15
  && massaEstoque.previa.ignorados.some(x => /tamanho\/cor/.test(x.motivo))
  && massaEstoque.idsEstoqueEditado.includes('a'));
conf('estoque definir', m.aplicarMassa(catalogo, ['b'], 'estoque', { modo: 'definir', valor: 7 }).produtos[1].estoque === 7);
const massaOferta = m.aplicarMassa(catalogo, ['a', 'b'], 'oferta', { descontoPercentual: 10 });
conf('oferta percentual', massaOferta.produtos[0].oferta.precoCentavos === 1800 && massaOferta.produtos[1].oferta.precoCentavos === 900);
conf('tirar oferta', !m.aplicarMassa(massaOferta, ['a'], 'tirar-oferta').produtos[0].oferta);
const massaPreco = m.aplicarMassa(catalogo, ['a'], 'preco', { tipo: 'percentual', valor: 5 });
conf('preco massa percentual', massaPreco.produtos[0].precoCentavos === 2100 && massaPreco.previa.alterados[0].dinheiro);
const massaMover = m.aplicarMassa(catalogo, ['a', 'd'], 'mover', { categoriaId: 'c2', categoriaNome: 'B' });
conf('mover categoria', massaMover.produtos[0].categoriaId === 'c2' && massaMover.previa.ignorados.length === 1);
conf('excluir massa', m.aplicarMassa(catalogo, ['a', 'b'], 'excluir').produtos.length === 2);

// --- Ordem ---
const ordem = [
  { id: '1', categoriaId: 'c1', nome: 'Banana', precoCentavos: 300 },
  { id: 'x', categoriaId: 'c2', nome: 'Outra', precoCentavos: 100 },
  { id: '2', categoriaId: 'c1', nome: 'Abacaxi', precoCentavos: 900 },
  { id: '3', categoriaId: 'c1', nome: 'Caju', precoCentavos: 500 }
];
conf('topo', m.moverProdutoPara(ordem, '3', 'topo').filter(p => p.categoriaId === 'c1')[0].id === '3');
conf('fim', m.moverProdutoPara(ordem, '1', 'fim').filter(p => p.categoriaId === 'c1').at(-1).id === '1');
conf('arrastar antes', m.reordenarPorArrastar(ordem, '3', '1', true).filter(p => p.categoriaId === 'c1').map(p => p.id).join() === '3,1,2');
conf('arrastar depois', m.reordenarPorArrastar(ordem, '1', '2', false).filter(p => p.categoriaId === 'c1').map(p => p.id).join() === '2,1,3');
conf('arrastar outra categoria nao mexe', m.reordenarPorArrastar(ordem, '1', 'x', true) === ordem);
conf('ordenar nome', m.ordenarCategoria(ordem, 'c1', 'nome').filter(p => p.categoriaId === 'c1').map(p => p.nome).join() === 'Abacaxi,Banana,Caju');
conf('ordenar preco', m.ordenarCategoria(ordem, 'c1', 'preco').filter(p => p.categoriaId === 'c1').map(p => p.precoCentavos).join() === '300,500,900');
conf('ordenar nao mexe nas outras', m.ordenarCategoria(ordem, 'c1', 'nome')[1].id === 'x');

// --- Exportar volta na importação ---
const exportado = m.exportarCatalogoCsv(rascunho.categorias, rascunho.produtos, { p1: 13200 });
const volta = m.lerCsvProdutos(exportado);
conf('exportar mesmo formato', exportado.startsWith(m.COLUNAS_PLANILHA.join(';')) && volta.linhas.length === 2);
conf('exportar volta preco codigo custo', volta.linhas[0].precoCentavos === 18000
  && volta.linhas[0].codigoBarras === '7891000100103' && volta.linhas[0].custoCentavos === 13200 && volta.linhas[0].estoque === 3);

// --- Tela e servidor ---
conf('tela importar com previa', gestao.includes('abrirImportar') && gestao.includes('data-imp-previa') && gestao.includes('Nada entra sem você conferir a prévia'));
conf('tela modelo baixar', gestao.includes('MODELO_PLANILHA_CSV') && gestao.includes('modelo-produtos.csv'));
conf('tela duplicado escolha', gestao.includes('data-imp-duplicado') && gestao.includes('Atualizar preço e estoque'));
conf('tela nascem pausados escolha', gestao.includes('data-imp-pausados'));
conf('desfazer importacao', gestao.includes('guardarSnapshot') && gestao.includes('desfazerSnapshotAgora'));
conf('grade rapida camera continuo', gestao.includes('abrirGradeRapida') && gestao.includes('continuo: true'));
conf('selecionar varios e massa', gestao.includes('selecionando') && gestao.includes("'pausar', '⏸ Pausar'") && gestao.includes('acaoEmMassa'));
conf('selecionar categoria e tela', gestao.includes('sel-categoria') && gestao.includes('sel-visiveis'));
conf('arrastar ordem', gestao.includes('data-arrastar') && gestao.includes('reordenarPorArrastar') && css.includes('.gc-item.solta-antes'));
conf('topo fim ordenar', gestao.includes('prod-topo') && gestao.includes('prod-fim') && gestao.includes('cat-ordenar'));
conf('exportar na tela', gestao.includes('exportarCatalogoCsv') && gestao.includes('produtos-da-loja.csv'));
conf('servidor confere id preco estoque', worker.includes('aparece duas vezes na lista')
  && worker.includes('Estoque inválido em') && worker.includes('erroCardapioParaSalvar(categorias, produtos)'));
conf('popup so explicacao', !gestao.includes('window.confirm') && !gestao.includes('window.prompt') && !/[^a-zA-Z]confirm\(/.test(gestao.replace(/confirm\(\)\/\s*\n?\s*\/\/ prompt\(\)/, '')));

console.log(`importar-massa-v313: ${ok} ok, ${falhas} falhas`);
if (falhas) process.exit(1);
