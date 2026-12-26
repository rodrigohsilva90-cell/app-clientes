// v319: importar planilha comum, sem modelo — título antes do cabeçalho,
// sinônimos de coluna, linha de total, aba de resumo e troca manual.
// Fixture equivalente ao arquivo real de Rodrigo (produtos_petshop_venda.xlsx:
// título nas linhas 1-2, cabeçalho na 4 com 16 colunas, 10 produtos, total
// na 15 e aba "Resumo e Simulação"). O arquivo real foi conferido à parte:
// 10 produtos com nome/preço/custo/estoque/categoria/descrição certos.
// node testes/importar-sem-modelo-v319/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const gestao = ler('js/gestao-cardapio.js'), ativar = ler('js/importar-cardapio.js'),
  css = ler('css/styles.css'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v319', sw.includes("const CACHE_NAME = 'delivery-pro-v319';"));

const m = await import(new URL('../../js/importacao.js', import.meta.url));

// --- CSV sem modelo: título, sinônimos, total no fim ---
const csvSemModelo = m.lerCsvProdutos([
  'Catálogo da Loja — preços em R$, confira antes',
  '',
  'SKU;Nome do Produto;Categoria;Marca;Custo Unit. (R$);Preço Venda (R$);Estoque Inicial;Status;Peso (kg);Descrição Comercial',
  'PET-001;Ração Cães 10,1kg;Alimentação;Marca X;128,00;189,90;6;Ativo;10,1;Alto giro mensal',
  'PET-002;Shampoo Neutro 500ml;Higiene;Marca Y;16,00;39,90;15;Pausado;0,55;Limpa sem ressecar',
  'TOTAL / MÉDIA DO CATÁLOGO;;;;;;;'
].join('\n'));
conf('csv sem modelo le 2', csvSemModelo.linhas.length === 2 && csvSemModelo.linhas.every(l => !l.erros.length));
conf('csv cabecalho na linha 3', csvSemModelo.leitura.cabecalhoLinha === 3 && csvSemModelo.leitura.linhasAntesIgnoradas === 1);
conf('csv valores certos', (() => { const l = csvSemModelo.linhas[0];
  return l.nome === 'Ração Cães 10,1kg' && l.precoCentavos === 18990 && l.custoCentavos === 12800
    && l.estoque === 6 && l.categoria === 'Alimentação' && l.codigo === 'PET-001'
    && l.descricao === 'Alto giro mensal' && l.pesoGramas === 10100 && l.statusPausado === false && l.numero === 4; })());
conf('csv status pausado', csvSemModelo.linhas[1].statusPausado === true);
conf('csv coluna extra ignorada com aviso', csvSemModelo.leitura.ignoradas.includes('Marca')
  && /Colunas que não usei: Marca/.test(csvSemModelo.aviso));
conf('csv total fora', /total\/resumo/.test(csvSemModelo.aviso));

// --- Troca manual da correspondência ---
const trocado = m.linhasDeCelulas(csvSemModelo.fonte.matriz, {
  cabecalhoLinha: csvSemModelo.fonte.cabecalhoLinha,
  mapaManual: { 0: 'codigo', 1: 'nome', 2: 'categoria', 3: 'descricao', 4: 'custo', 5: 'preco', 6: 'estoque', 7: 'status', 8: 'peso', 9: '' }
});
conf('mapa manual marca vira descricao', trocado.linhas[0].descricao === 'Marca X' && trocado.linhas[0].precoCentavos === 18990);
const semPreco = m.linhasDeCelulas(csvSemModelo.fonte.matriz, {
  cabecalhoLinha: csvSemModelo.fonte.cabecalhoLinha,
  mapaManual: { 1: 'nome', 5: '' }
});
conf('mapa sem preco explica', /qual coluna é o nome do produto e qual é o preço/.test(semPreco.erro));

// --- Peso e status soltos ---
conf('peso kg no titulo', m.pesoParaGramas('10,1', 'kg') === 10100);
conf('peso gramas na celula', m.pesoParaGramas('500g') === 500 && m.pesoParaGramas('1,5 kg') === 1500);
conf('peso numero puro', m.pesoParaGramas(0.55) === 550 && m.pesoParaGramas(500) === 500);
conf('peso invalido', m.pesoParaGramas('abc') === undefined && m.pesoParaGramas('') === null);
conf('status sinonimos', m.statusParaPausado('Ativo') === false && m.statusParaPausado('Inativo') === true
  && m.statusParaPausado('') === null && m.statusParaPausado('talvez') === undefined);

// --- Excel .xlsx sem modelo, 2 abas (zip montado aqui) ---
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
const escXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const letra = (i) => String.fromCharCode(65 + i);
const linhaXml = (numero, celulas) => `<row r="${numero}">` + celulas.map((c, i) => c === '' || c === null
  ? ''
  : typeof c === 'number'
    ? `<c r="${letra(i)}${numero}"><v>${c}</v></c>`
    : `<c r="${letra(i)}${numero}" t="inlineStr"><is><t>${escXml(c)}</t></is></c>`).join('') + '</row>';
const cabecalhoReal = ['SKU', 'Nome do Produto', 'Categoria', 'Espécie', 'Porte / Indicação', 'Marca Sugerida',
  'Unid. / Embalagem', 'Peso (kg)', 'Custo Unit. (R$)', 'Preço Venda (R$)', 'Lucro Unit. (R$)',
  'Margem (%)', 'Markup (%)', 'Estoque Inicial', 'Status', 'Descrição Comercial / Argumento de Venda'];
const produtosReais = [
  ['PET-001', 'Ração Seca Super Premium Cães Adultos 10,1kg', 'Alimentação', 'Cães', 'Pequeno Porte', 'Marca A', 'Saco 10,1 kg', 10.1, 128, 189.9, '', '', '', 6, 'Ativo', 'Alto giro e compra recorrente'],
  ['PET-002', 'Ração Seca Gatos Castrados Frango 3kg', 'Alimentação', 'Gatos', 'Castrados', 'Marca B', 'Saco 3 kg', 3, 48, 79.9, '', '', '', 10, 'Ativo', 'Controle de peso'],
  ['PET-003', 'Tapete Higiênico Descartável (Pct. 30 unid.)', 'Higiene', 'Cães', 'Todos', 'Marca C', 'Pacote 30 un.', 1.6, 42, 74.9, '', '', '', 15, 'Ativo', 'Alta absorção'],
  ['PET-004', 'Antipulgas Mastigável (4,5 a 10 kg)', 'Farmácia / Saúde', 'Cães', 'Pequeno', 'Marca D', 'Caixa 1 comp.', 0.05, 95, 149.9, '', '', '', 8, 'Ativo', 'Proteção eficaz'],
  ['PET-005', 'Areia Higiênica Biodegradável 4kg', 'Higiene', 'Gatos', 'Todas', 'Marca E', 'Pacote 4 kg', 4, 26, 49.9, '', '', '', 12, 'Ativo', 'Torrões firmes'],
  ['PET-006', 'Bifinho Natural Petisco para Cães 500g', 'Petiscos / Snacks', 'Cães', 'Todos', 'Marca F', 'Pacote 500g', 0.5, 14.5, 34.9, '', '', '', 25, 'Ativo', 'Venda por impulso'],
  ['PET-007', 'Shampoo Neutro Hipoalergênico 500ml', 'Higiene e Beleza', 'Cães e Gatos', 'Peles Sensíveis', 'Marca G', 'Frasco 500ml', 0.55, 16, 39.9, '', '', '', 15, 'Ativo', 'Limpa sem ressecar'],
  ['PET-008', 'Brinquedo Mordedor Interativo', 'Brinquedos', 'Cães', 'Médio', 'Marca H', 'Unidade', 0.25, 22, 54.9, '', '', '', 15, 'Ativo', 'Reduz ansiedade'],
  ['PET-009', 'Kit Passeio: Peitoral + Guia', 'Acessórios', 'Cães', 'Médio (M)', 'Marca I', 'Kit', 0.35, 38, 89.9, '', '', '', 10, 'Ativo', 'Material resistente'],
  ['PET-010', 'Bebedouro Fonte Elétrica Bivolt 2L', 'Acessórios', 'Gatos e Cães', 'Pequenos', 'Marca J', 'Caixa', 0.85, 68, 139.9, '', '', '', 6, 'Ativo', 'Água sempre fresca']
];
const abaProdutos = '<?xml version="1.0"?><worksheet><sheetData>'
  + linhaXml(1, ['Catálogo Estratégico — 10 Produtos de Pet Shop para Venda'])
  + linhaXml(2, ['Dados completos de precificação, margem, estoque e descrição (valores em R$).'])
  + linhaXml(4, cabecalhoReal)
  + produtosReais.map((p, i) => linhaXml(5 + i, p)).join('')
  + linhaXml(15, ['TOTAL / MÉDIA DO CATÁLOGO'])
  + '</sheetData></worksheet>';
const abaResumo = '<?xml version="1.0"?><worksheet><sheetData>'
  + linhaXml(1, ['Resumo Financeiro & Simulação de Estoque Inicial'])
  + linhaXml(7, ['Produto', 'Categoria', 'Margem (%)', 'Estoque Inicial', 'Receita Projetada (R$)', 'Lucro Projetado (R$)'])
  + linhaXml(18, ['TOTAL PROJETADO'])
  + '</sheetData></worksheet>';
const xlsx = montarZip({
  'xl/workbook.xml': '<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
    + '<sheet name="Produtos para Venda" sheetId="1" r:id="rId1"/><sheet name="Resumo e Simulação" sheetId="2" r:id="rId2"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships>'
    + '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml': abaProdutos,
  'xl/worksheets/sheet2.xml': abaResumo
});
const bufXlsx = xlsx.buffer.slice(xlsx.byteOffset, xlsx.byteOffset + xlsx.byteLength);
const doExcel = await m.lerXlsxProdutos(bufXlsx);
conf('xlsx sem modelo le 10', doExcel.linhas.length === 10 && doExcel.linhas.every(l => !l.erros.length));
conf('xlsx aba de produtos escolhida', doExcel.abaEscolhida === 'Produtos para Venda'
  && doExcel.abas.length === 2 && doExcel.abas[1].produtos === 0);
conf('xlsx cabecalho linha 4', doExcel.leitura.cabecalhoLinha === 4 && doExcel.linhas[0].numero === 5);
conf('xlsx primeiro produto certo', (() => { const l = doExcel.linhas[0];
  return l.nome.startsWith('Ração Seca Super Premium') && l.precoCentavos === 18990 && l.custoCentavos === 12800
    && l.estoque === 6 && l.categoria === 'Alimentação' && l.codigo === 'PET-001' && l.pesoGramas === 10100
    && l.descricao === 'Alto giro e compra recorrente' && l.statusPausado === false; })());
conf('xlsx ultimo produto certo', (() => { const l = doExcel.linhas[9];
  return l.codigo === 'PET-010' && l.precoCentavos === 13990 && l.custoCentavos === 6800 && l.estoque === 6 && l.pesoGramas === 850; })());
conf('xlsx colunas extras nomeadas', ['Espécie', 'Marca Sugerida', 'Lucro Unit. (R$)', 'Margem (%)']
  .every(t => doExcel.leitura.ignoradas.includes(t)));
conf('xlsx aviso da aba', /Usei a aba "Produtos para Venda"/.test(doExcel.aviso));
const abaErrada = await m.lerXlsxProdutos(bufXlsx, { aba: 'Resumo e Simulação' });
conf('xlsx aba de resumo explica', /não achei uma tabela de produtos/.test(abaErrada.erro) && abaErrada.abas.length === 2);

// --- Aplicar: peso e status entram no produto ---
const aplicado = m.aplicarImportacao({ categorias: [], produtos: [] },
  m.analisarImportacao(doExcel.linhas, []), { nascemPausados: false, hoje: '2026-12-26' });
conf('aplicar cria 10 com peso e estoque', aplicado.resumo.criados === 10
  && aplicado.produtos[0].pesoGramas === 10100 && aplicado.produtos[0].estoque === 6
  && aplicado.produtos[0].codigo === 'PET-001' && !aplicado.produtos[0].pausado);
conf('aplicar categorias da planilha', aplicado.resumo.categoriasCriadas.includes('Alimentação')
  && aplicado.resumo.categoriasCriadas.includes('Farmácia / Saúde'));
const pausadoStatus = m.aplicarImportacao({ categorias: [], produtos: [] },
  m.analisarImportacao(csvSemModelo.linhas, []), { nascemPausados: false });
conf('status pausado nasce pausado', pausadoStatus.produtos.find(p => p.codigo === 'PET-002').pausado === true
  && !pausadoStatus.produtos.find(p => p.codigo === 'PET-001').pausado);

// --- Tela ---
conf('tela previa das colunas com troca', gestao.includes('data-imp-coluna') && gestao.includes('O que entendi das colunas')
  && gestao.includes('ROTULOS_CAMPO_IMPORTACAO') && gestao.includes('linhasDeCelulas(fonteLida.matriz'));
conf('tela escolha de aba', gestao.includes('data-imp-aba') && gestao.includes('lerXlsxProdutos(bufferXlsx, { aba:'));
conf('tela sem modelo explicado', gestao.includes('sem modelo') && css.includes('.gc-imp-colunas'));
conf('ativacao usa o mesmo leitor', ativar.includes('lerXlsxProdutos') && ativar.includes('montarDaPlanilha')
  && ativar.includes('sem modelo'));
conf('popup so explicacao', !gestao.includes('window.confirm') && !gestao.includes('window.prompt')
  && !/[^a-zA-Z]confirm\(/.test(gestao.replace(/confirm\(\)\/\s*\n?\s*\/\/ prompt\(\)/, '')));

console.log(`importar-sem-modelo-v319: ${ok} ok, ${falhas} falhas`);
if (falhas) process.exit(1);
