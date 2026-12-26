// v313: importar produtos (planilha CSV/Excel, lista colada), cadastrar
// vários rápido, ações em massa, ordem e exportar — regras puras, sem tela,
// para poder testar. A tela fica em gestao-cardapio.js e quem grava continua
// sendo o servidor (salvarCardapio confere nome, preço e código duplicado).
import { validarCodigoBarras, normalizarCodigoBarras } from './codigo-barras.js';

export const COLUNAS_PLANILHA = ['categoria', 'produto', 'descricao', 'preco', 'codigo_barras', 'codigo_curto', 'estoque', 'custo', 'foto'];
export const MODELO_PLANILHA_CSV = [
  COLUNAS_PLANILHA.join(';'),
  'Rações;Ração para cães adultos 15kg;Sabor frango, porte médio;189,90;7891000100103;001;12;132,00;',
  'Brinquedos;Bolinha de borracha;Não tóxica;19,90;;002;30;8,50;'
].join('\n') + '\n';

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export const chaveNomeProduto = (nome) => semAcento(nome).replace(/\s+/g, ' ');

// "24,90" | "R$ 1.234,56" | "24.90" | 24.9 (Excel) -> centavos; null = inválido/vazio
export function precoTextoParaCentavos(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) && valor > 0 ? Math.round(valor * 100) : null;
  let s = String(valor ?? '').replace(/R\$|\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n > 0 && n <= 100000 ? Math.round(n * 100) : null;
}
const inteiroOuNull = (valor) => {
  if (valor === '' || valor === null || valor === undefined) return null;
  const n = Number(String(valor).replace(',', '.'));
  return Number.isInteger(n) && n >= 0 && n <= 100000 ? n : undefined; // undefined = inválido
};

// Uma linha lida vira produto candidato, com os erros nomeados da linha.
// linha: { numero, categoria, nome, descricao, precoCentavos, codigoBarras,
//          codigo, estoque, custoCentavos, foto, erros: [], avisos: [] }
function montarLinha(numero, campos) {
  const erros = [], avisos = [];
  const nome = String(campos.nome || '').trim().slice(0, 80);
  if (!nome) erros.push('sem nome do produto');
  const precoCentavos = precoTextoParaCentavos(campos.preco);
  if (precoCentavos === null) erros.push(`preço inválido${campos.preco ? ` ("${String(campos.preco).slice(0, 20)}")` : ' (vazio)'} — escreva como 24,90`);
  const codigoBarras = normalizarCodigoBarras(campos.codigoBarras || '');
  let codigoInterno = false;
  if (codigoBarras) {
    const v = validarCodigoBarras(codigoBarras);
    if (v.estado === 'invalido') erros.push(`código ${codigoBarras} com dígito verificador errado (o esperado seria ${v.digitoEsperado})`);
    else if (v.estado === 'interno') { codigoInterno = true; avisos.push(`código ${codigoBarras} fora do padrão EAN/UPC (entra como código interno se você confirmar)`); }
  }
  const estoque = inteiroOuNull(campos.estoque);
  if (estoque === undefined) erros.push(`estoque inválido ("${String(campos.estoque).slice(0, 20)}") — só unidades inteiras`);
  const custoCentavos = campos.custo === '' || campos.custo == null ? null : precoTextoParaCentavos(campos.custo);
  if (campos.custo && custoCentavos === null) avisos.push('custo inválido foi ignorado');
  const foto = String(campos.foto || '').trim();
  if (foto && !/^https:\/\/\S+$/i.test(foto)) avisos.push('foto ignorada (o link precisa começar com https://)');
  return {
    numero,
    categoria: String(campos.categoria || '').trim().slice(0, 40),
    nome,
    descricao: String(campos.descricao || '').trim().slice(0, 300),
    precoCentavos,
    codigoBarras,
    codigoInterno,
    codigo: String(campos.codigo || '').trim().replace(/[^0-9A-Za-z-]/g, '').slice(0, 10),
    estoque: estoque === undefined ? null : estoque,
    custoCentavos,
    foto: /^https:\/\/\S+$/i.test(foto) ? foto : '',
    erros, avisos
  };
}

const ALIASES_COLUNA = {
  categoria: ['categoria', 'grupo', 'secao'],
  nome: ['produto', 'nome', 'item', 'descricao do produto'],
  descricao: ['descricao', 'detalhe', 'observacao'],
  preco: ['preco', 'valor', 'preco de venda', 'preco venda'],
  codigoBarras: ['codigo_barras', 'codigo de barras', 'codigobarras', 'ean', 'gtin', 'codigo ean'],
  codigo: ['codigo_curto', 'codigo curto', 'codigo', 'sku', 'referencia', 'ref'],
  estoque: ['estoque', 'quantidade', 'qtd', 'saldo'],
  custo: ['custo', 'preco de custo', 'custo unitario'],
  foto: ['foto', 'imagem', 'imagemurl', 'imagem url', 'url da foto']
};
// Linhas de células (CSV ou Excel) -> linhas de produto. Com cabeçalho usa os
// nomes das colunas; sem cabeçalho, a ordem do modelo.
export function linhasDeCelulas(matriz) {
  const linhas = (matriz || []).filter(l => Array.isArray(l) && l.some(c => String(c ?? '').trim() !== ''));
  if (!linhas.length) return { linhas: [], erro: 'A planilha está vazia. Baixe o modelo para ver o formato.' };
  const cab = linhas[0].map(h => semAcento(h).replace(/_/g, ' ').trim());
  const indice = {};
  for (const [campo, aliases] of Object.entries(ALIASES_COLUNA)) {
    indice[campo] = cab.findIndex(h => aliases.includes(h) || aliases.includes(h.replace(/ /g, '_')));
  }
  const temCabecalho = indice.nome >= 0 && indice.preco >= 0;
  if (!temCabecalho && linhas[0].length < 2) {
    return { linhas: [], erro: 'Não achei as colunas "produto" e "preco" na planilha. Baixe o modelo para ver o formato.' };
  }
  const ordemModelo = ['categoria', 'nome', 'descricao', 'preco', 'codigoBarras', 'codigo', 'estoque', 'custo', 'foto'];
  const dados = temCabecalho ? linhas.slice(1) : linhas;
  const primeiraLinha = temCabecalho ? 2 : 1;
  const saida = dados.slice(0, 1000).map((celulas, k) => {
    const campos = {};
    if (temCabecalho) {
      for (const campo of Object.keys(ALIASES_COLUNA)) campos[campo] = indice[campo] >= 0 ? celulas[indice[campo]] : '';
    } else if (celulas.length === 2) {
      campos.nome = celulas[0]; campos.preco = celulas[1];
    } else {
      ordemModelo.forEach((campo, i) => { campos[campo] = celulas[i] ?? ''; });
    }
    return montarLinha(primeiraLinha + k, campos);
  });
  const cortadas = dados.length > 1000 ? dados.length - 1000 : 0;
  return { linhas: saida, ...(cortadas ? { aviso: `A planilha tem ${dados.length} linhas: importei as primeiras 1000 e ${cortadas} ficaram de fora. Importe o resto depois.` } : {}) };
}

// CSV com ; , ou tabulação, aspas e BOM (Excel brasileiro salva com ;)
export function lerCsvProdutos(texto) {
  const bruto = String(texto || '').replace(/^﻿/, '');
  if (!bruto.trim()) return { linhas: [], erro: 'O arquivo está vazio. Baixe o modelo para ver o formato.' };
  const primeira = bruto.split(/\r?\n/).find(l => l.trim()) || '';
  const conta = (c) => (primeira.match(new RegExp(c === '\t' ? '\\t' : `\\${c}`, 'g')) || []).length;
  const sep = [';', '\t', ','].sort((a, b) => conta(b) - conta(a))[0];
  const matriz = [];
  let linha = [], atual = '', aspas = false;
  for (let i = 0; i < bruto.length; i++) {
    const c = bruto[i];
    if (aspas) {
      if (c === '"') { if (bruto[i + 1] === '"') { atual += '"'; i++; } else aspas = false; }
      else atual += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(atual.trim()); atual = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && bruto[i + 1] === '\n') i++;
      linha.push(atual.trim()); atual = '';
      if (linha.some(x => x !== '')) matriz.push(linha);
      linha = [];
    } else atual += c;
  }
  linha.push(atual.trim());
  if (linha.some(x => x !== '')) matriz.push(linha);
  return linhasDeCelulas(matriz);
}

// ---- Excel .xlsx sem internet: o arquivo é um zip de XML; lê a 1ª aba ----
async function inflar(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Este aparelho não consegue abrir Excel (.xlsx) aqui. Salve a planilha como CSV no Excel (Arquivo → Salvar como → CSV) e envie o CSV, ou cole a lista em texto.');
  }
  const fluxo = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(fluxo).arrayBuffer());
}
async function lerZip(buffer) {
  const dados = new Uint8Array(buffer);
  const vista = new DataView(buffer);
  let eocd = -1;
  for (let i = dados.length - 22; i >= Math.max(0, dados.length - 66000); i--) {
    if (vista.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Este arquivo não parece um Excel (.xlsx) válido. Salve como CSV e tente de novo.');
  const total = vista.getUint16(eocd + 10, true);
  let pos = vista.getUint32(eocd + 16, true);
  const arquivos = new Map();
  const dec = new TextDecoder();
  for (let n = 0; n < total; n++) {
    if (vista.getUint32(pos, true) !== 0x02014b50) break;
    const metodo = vista.getUint16(pos + 10, true);
    const tamanho = vista.getUint32(pos + 20, true);
    const tamNome = vista.getUint16(pos + 28, true);
    const tamExtra = vista.getUint16(pos + 30, true);
    const tamComentario = vista.getUint16(pos + 32, true);
    const deslocLocal = vista.getUint32(pos + 42, true);
    const nome = dec.decode(dados.slice(pos + 46, pos + 46 + tamNome));
    const tamNomeLocal = vista.getUint16(deslocLocal + 26, true);
    const tamExtraLocal = vista.getUint16(deslocLocal + 28, true);
    const inicio = deslocLocal + 30 + tamNomeLocal + tamExtraLocal;
    const conteudo = dados.slice(inicio, inicio + tamanho);
    arquivos.set(nome, metodo === 8 ? await inflar(conteudo) : conteudo);
    pos += 46 + tamNome + tamExtra + tamComentario;
  }
  return arquivos;
}
const desescaparXml = (s) => String(s || '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&amp;/g, '&');
export async function lerXlsxProdutos(buffer) {
  const arquivos = await lerZip(buffer);
  const dec = new TextDecoder();
  const textoDe = (nome) => arquivos.has(nome) ? dec.decode(arquivos.get(nome)) : '';
  const compartilhados = [];
  const xmlCompartilhados = textoDe('xl/sharedStrings.xml');
  if (xmlCompartilhados) {
    for (const m of xmlCompartilhados.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      compartilhados.push([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => desescaparXml(x[1])).join(''));
    }
  }
  // Primeira aba: workbook.xml aponta o r:id; os rels dizem o arquivo
  let caminhoAba = 'xl/worksheets/sheet1.xml';
  const workbook = textoDe('xl/workbook.xml');
  const rels = textoDe('xl/_rels/workbook.xml.rels');
  const primeiraAba = workbook.match(/<sheet[^>]*r:id="([^"]+)"/);
  if (primeiraAba && rels) {
    const rel = [...rels.matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)]
      .find(m => m[1] === primeiraAba[1]);
    if (rel) caminhoAba = rel[2].startsWith('/') ? rel[2].slice(1) : `xl/${rel[2].replace(/^\.\//, '')}`;
  }
  const xmlAba = textoDe(caminhoAba) || textoDe('xl/worksheets/sheet1.xml');
  if (!xmlAba) throw new Error('Não achei nenhuma aba de planilha neste Excel. Salve como CSV e tente de novo.');
  const matriz = [];
  for (const mLinha of xmlAba.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const celulas = [];
    for (const m of mLinha[1].matchAll(/<c\s+([^>]*)>([\s\S]*?)<\/c>|<c\s+([^>]*)\/>/g)) {
      const attrs = m[1] || m[3] || '';
      const ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1] || '';
      const tipo = (attrs.match(/t="([^"]+)"/) || [])[1] || '';
      const dentro = m[2] || '';
      let valor = '';
      if (tipo === 'inlineStr') valor = [...dentro.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => desescaparXml(x[1])).join('');
      else {
        const v = (dentro.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        if (v !== undefined) valor = tipo === 's' ? (compartilhados[Number(v)] ?? '') : desescaparXml(v);
      }
      let coluna = 0;
      for (const ch of ref) coluna = coluna * 26 + (ch.charCodeAt(0) - 64);
      celulas[Math.max(0, coluna - 1)] = valor;
    }
    matriz.push(celulas.map(c => c ?? ''));
  }
  return linhasDeCelulas(matriz);
}

// ---- Lista colada em texto: nome e preço por linha, vários formatos ----
// "Ração 15kg - R$ 189,90" · "Ração 15kg 189,90" · "Ração;189,90;7891000100103"
// "189,90 Ração" · tabulação de Excel · "Rações:" vira a categoria das linhas seguintes
export function lerTextoColadoProdutos(texto) {
  const bruto = String(texto || '');
  if (!bruto.trim()) return { linhas: [], erro: 'Cole a lista na caixa: um produto por linha, com nome e preço.' };
  const linhas = [];
  let categoriaAtual = '';
  bruto.split(/\r?\n/).forEach((bruta, k) => {
    const l = bruta.replace(/[ ​]/g, ' ').trim();
    if (!l) return;
    const numero = k + 1;
    // Linha de categoria: termina com : e não tem preço, ou TUDO MAIÚSCULO sem preço
    const temPreco = /(?:R\$\s*)?\d{1,3}(?:\.\d{3})*,\d{2}\b|\b\d+\.\d{2}\b/.test(l);
    if (!temPreco && (/:\s*$/.test(l) || (l.length >= 3 && l === l.toUpperCase() && /[A-ZÀ-Ú]/.test(l)))) {
      categoriaAtual = l.replace(/:\s*$/, '').trim().slice(0, 40);
      return;
    }
    if (l.includes('\t') || (l.includes(';') && l.split(';').length >= 2)) {
      const partes = l.split(l.includes('\t') ? '\t' : ';').map(x => x.trim());
      // categoria;produto;preço ou produto;preço;código — acha o preço e o código
      const iPreco = partes.findIndex(p => precoTextoParaCentavos(p) !== null && /^R?\$?\s*[\d.,]+$/.test(p));
      const iCodigo = partes.findIndex((p, i) => i !== iPreco && /^\d{8,14}$/.test(p.replace(/[\s-]/g, '')));
      const textos = partes.filter((_, i) => i !== iPreco && i !== iCodigo);
      const nome = textos.length > 1 ? textos[textos.length - 1] : textos[0] || '';
      const categoria = textos.length > 1 ? textos[0] : categoriaAtual;
      linhas.push(montarLinha(numero, {
        categoria, nome,
        preco: iPreco >= 0 ? partes[iPreco] : '',
        codigoBarras: iCodigo >= 0 ? partes[iCodigo] : ''
      }));
      return;
    }
    // Código de barras solto na linha (8 a 14 dígitos) sai do nome
    let resto = l, codigoBarras = '';
    const mCodigo = resto.match(/\b(\d{13}|\d{12}|\d{8})\b/);
    if (mCodigo && validarCodigoBarras(mCodigo[1]).estado === 'valido') {
      codigoBarras = mCodigo[1];
      resto = resto.replace(mCodigo[0], ' ').replace(/\s{2,}/g, ' ').trim();
    }
    const mPreco = resto.match(/(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+\.\d{2}|\d+,\d{1,2})\s*$/)
      || resto.match(/^\s*(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+\.\d{2})\s*[-–—:|]?\s+(.+)$/);
    if (!mPreco) {
      linhas.push(montarLinha(numero, { categoria: categoriaAtual, nome: resto.replace(/[-–—:|]\s*$/, ''), preco: '', codigoBarras }));
      return;
    }
    const precoNoFim = mPreco.length === 2;
    const nome = (precoNoFim ? resto.slice(0, mPreco.index) : mPreco[2])
      .replace(/[\s\-–—:|.…]+$/, '').replace(/^[\s\-–—:|•·*]+/, '').trim();
    linhas.push(montarLinha(numero, {
      categoria: categoriaAtual, nome,
      preco: precoNoFim ? mPreco[1] : mPreco[1], codigoBarras
    }));
  });
  if (!linhas.length) return { linhas: [], erro: 'Não achei produtos nessa lista. Escreva um produto por linha, com nome e preço (ex.: Ração 15kg - R$ 189,90).' };
  return { linhas: linhas.slice(0, 1000) };
}

// ---- Duplicados: por código de barras ou por nome igual ----
export function analisarImportacao(linhas, produtosExistentes) {
  const existentes = (produtosExistentes || []).filter(p => p && !p.excluido);
  const porCodigo = new Map(existentes.filter(p => p.codigoBarras).map(p => [normalizarCodigoBarras(p.codigoBarras), p]));
  const porNome = new Map(existentes.map(p => [chaveNomeProduto(p.nome), p]));
  const codigosNoArquivo = new Map(), nomesNoArquivo = new Map();
  return (linhas || []).map(linha => {
    const l = { ...linha, duplicado: null };
    if (l.erros.length) return l;
    const codigo = normalizarCodigoBarras(l.codigoBarras);
    if (codigo && porCodigo.has(codigo)) {
      const p = porCodigo.get(codigo);
      l.duplicado = { tipo: 'codigo', produtoId: p.id, nome: p.nome || '(sem nome)', onde: 'loja' };
    } else if (codigo && codigosNoArquivo.has(codigo)) {
      l.duplicado = { tipo: 'codigo', produtoId: null, nome: codigosNoArquivo.get(codigo), onde: 'arquivo' };
    } else if (porNome.has(chaveNomeProduto(l.nome))) {
      const p = porNome.get(chaveNomeProduto(l.nome));
      l.duplicado = { tipo: 'nome', produtoId: p.id, nome: p.nome || '(sem nome)', onde: 'loja' };
    } else if (nomesNoArquivo.has(chaveNomeProduto(l.nome))) {
      l.duplicado = { tipo: 'nome', produtoId: null, nome: nomesNoArquivo.get(chaveNomeProduto(l.nome)), onde: 'arquivo' };
    }
    if (codigo && !codigosNoArquivo.has(codigo)) codigosNoArquivo.set(codigo, l.nome);
    if (!nomesNoArquivo.has(chaveNomeProduto(l.nome))) nomesNoArquivo.set(chaveNomeProduto(l.nome), l.nome);
    return l;
  });
}

const novoIdImportacao = (prefixo) => `${prefixo}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
// Aplica a importação numa cópia do rascunho. Nada entra sem passar por aqui
// depois da prévia confirmada. opcoes: { acaoDuplicado: 'pular'|'atualizar'|
// 'criar', nascemPausados, categoriaDestinoId (null = categoria da linha,
// criando a que não existir), aceitarInternos, hoje }
export function aplicarImportacao(rascunho, linhasAnalisadas, opcoes = {}) {
  const {
    acaoDuplicado = 'pular', nascemPausados = true,
    categoriaDestinoId = null, aceitarInternos = false, hoje = ''
  } = opcoes;
  const categorias = JSON.parse(JSON.stringify(rascunho.categorias || []));
  const produtos = JSON.parse(JSON.stringify(rascunho.produtos || []));
  const resumo = { criados: 0, atualizados: 0, pulados: 0, erros: 0, semCodigo: 0, categoriasCriadas: [] };
  const idsCriados = [], idsEstoqueEditado = [], custos = {};
  const categoriaDaLinha = (linha) => {
    if (categoriaDestinoId) return categorias.find(c => c.id === categoriaDestinoId) || null;
    const nome = (linha.categoria || '').trim() || 'Importados';
    let cat = categorias.find(c => chaveNomeProduto(c.nome) === chaveNomeProduto(nome));
    if (!cat) {
      cat = { id: novoIdImportacao('cat'), nome: nome.slice(0, 40) };
      categorias.push(cat);
      resumo.categoriasCriadas.push(cat.nome);
    }
    return cat;
  };
  for (const linha of linhasAnalisadas || []) {
    if (linha.erros.length || (linha.codigoInterno && !aceitarInternos)) { resumo.erros++; continue; }
    if (linha.duplicado && acaoDuplicado === 'pular') { resumo.pulados++; continue; }
    if (linha.duplicado && acaoDuplicado === 'atualizar' && linha.duplicado.produtoId) {
      const p = produtos.find(x => x.id === linha.duplicado.produtoId);
      if (!p) { resumo.pulados++; continue; }
      p.precoCentavos = linha.precoCentavos;
      if (linha.descricao) p.descricao = linha.descricao;
      if (linha.foto) p.imagemUrl = linha.foto;
      if (linha.codigo) p.codigo = linha.codigo;
      if (linha.codigoBarras && !p.codigoBarras) {
        p.codigoBarras = linha.codigoBarras;
        if (linha.codigoInterno) p.codigoBarrasInterno = true;
      }
      if (linha.estoque !== null && !p.controlarGrade) {
        p.controlarEstoque = true;
        p.estoque = linha.estoque;
        if (hoje) p.estoqueRepostoEm = hoje;
        idsEstoqueEditado.push(p.id);
      }
      if (linha.custoCentavos) custos[p.id] = linha.custoCentavos;
      resumo.atualizados++;
      continue;
    }
    const cat = categoriaDaLinha(linha);
    if (!cat) { resumo.erros++; continue; }
    const p = {
      id: novoIdImportacao('p'), categoriaId: cat.id, nome: linha.nome,
      descricao: linha.descricao || '', precoCentavos: linha.precoCentavos, grupos: []
    };
    // Criar outro com o mesmo código quebraria o bipar: a cópia nasce sem código
    const codigoRepetido = linha.codigoBarras && produtos.some(x => !x.excluido
      && normalizarCodigoBarras(x.codigoBarras) === normalizarCodigoBarras(linha.codigoBarras));
    if (linha.codigoBarras && !codigoRepetido) {
      p.codigoBarras = linha.codigoBarras;
      if (linha.codigoInterno) p.codigoBarrasInterno = true;
    } else if (codigoRepetido) resumo.semCodigo++;
    if (linha.codigo) p.codigo = linha.codigo;
    if (linha.foto) p.imagemUrl = linha.foto;
    if (linha.estoque !== null) {
      p.controlarEstoque = true;
      p.estoque = linha.estoque;
      if (hoje) p.estoqueRepostoEm = hoje;
      idsEstoqueEditado.push(p.id);
    }
    if (nascemPausados) p.pausado = true;
    produtos.push(p);
    idsCriados.push(p.id);
    if (linha.custoCentavos) custos[p.id] = linha.custoCentavos;
    resumo.criados++;
  }
  return { categorias, produtos, resumo, idsCriados, idsEstoqueEditado, custos };
}

// ---- Cadastrar vários rápido: grade nome + preço + código ----
// linhasGrade: [{ nome, preco (texto), codigoBarras }] -> linhas analisadas
export function linhasDaGradeRapida(linhasGrade, categoriaNome = '') {
  return (linhasGrade || [])
    .filter(l => String(l.nome || '').trim() || String(l.preco || '').trim() || String(l.codigoBarras || '').trim())
    .map((l, i) => montarLinha(i + 1, {
      categoria: categoriaNome, nome: l.nome, preco: l.preco, codigoBarras: l.codigoBarras
    }));
}

// ---- Ações em massa: prévia sem mexer, aplicar só depois de confirmar ----
// acao: 'pausar' | 'reativar' | 'mover' | 'excluir' | 'oferta' | 'tirar-oferta'
//       | 'estoque' | 'preco'
// params: mover {categoriaId, categoriaNome}; oferta {precoCentavos} ou
// {descontoPercentual} + {dias}; estoque {modo:'somar'|'definir', valor};
// preco {tipo:'percentual'|'reais', valor}
const nomeDe = (p) => p.nome || '(sem nome)';
export function previaMassa(produtos, idsSelecionados, acao, params = {}) {
  const ids = new Set(idsSelecionados || []);
  const escolhidos = (produtos || []).filter(p => ids.has(p.id));
  const alterados = [], ignorados = [];
  const precoAjustado = (centavos) => {
    const de = Math.round(Number(centavos) || 0);
    if (de <= 0) return de;
    const para = params.tipo === 'percentual'
      ? Math.round(de * (1 + Number(params.valor) / 100))
      : de + Math.round(Number(params.valor) || 0);
    return Math.max(1, para);
  };
  for (const p of escolhidos) {
    if (acao === 'pausar') {
      if (p.pausado) ignorados.push({ id: p.id, nome: nomeDe(p), motivo: 'já está pausado' });
      else alterados.push({ id: p.id, nome: nomeDe(p), de: 'à venda', para: 'pausado' });
    } else if (acao === 'reativar') {
      if (!p.pausado) ignorados.push({ id: p.id, nome: nomeDe(p), motivo: 'já está à venda' });
      else if (!String(p.nome || '').trim() || !(Number(p.precoCentavos) > 0 || (p.grupos || []).length)) {
        ignorados.push({ id: p.id, nome: nomeDe(p), motivo: 'rascunho sem nome ou sem preço' });
      } else alterados.push({ id: p.id, nome: nomeDe(p), de: 'pausado', para: 'à venda' });
    } else if (acao === 'mover') {
      if (p.categoriaId === params.categoriaId) ignorados.push({ id: p.id, nome: nomeDe(p), motivo: 'já está nessa categoria' });
      else alterados.push({ id: p.id, nome: nomeDe(p), de: 'categoria atual', para: params.categoriaNome || 'outra categoria' });
    } else if (acao === 'excluir') {
      alterados.push({ id: p.id, nome: nomeDe(p), de: 'no catálogo', para: 'excluído' });
    } else if (acao === 'tirar-oferta') {
      if (!(p.oferta && Number(p.oferta.precoCentavos) > 0)) ignorados.push({ id: p.id, nome: nomeDe(p), motivo: 'sem oferta' });
      else alterados.push({ id: p.id, nome: nomeDe(p), de: 'com oferta', para: 'preço normal' });
    } else if (acao === 'oferta') {
      const base = Math.round(Number(p.precoCentavos) || 0);
      if (!(base > 0)) { ignorados.push({ id: p.id, nome: nomeDe(p), motivo: 'preço nas opções/tamanhos' }); continue; }
      const para = params.precoCentavos
        ? Math.round(Number(params.precoCentavos))
        : Math.round(base * (1 - Number(params.descontoPercentual || 0) / 100));
      if (!(para > 0) || para >= base) { ignorados.push({ id: p.id, nome: nomeDe(p), motivo: 'oferta precisa ser mais barata que o preço' }); continue; }
      alterados.push({ id: p.id, nome: nomeDe(p), de: base, para, dinheiro: true });
    } else if (acao === 'estoque') {
      if (p.controlarGrade) { ignorados.push({ id: p.id, nome: nomeDe(p), motivo: 'estoque por tamanho/cor (ajuste no produto)' }); continue; }
      const atual = p.controlarEstoque ? Math.max(0, Math.round(Number(p.estoque) || 0)) : 0;
      const valor = Math.round(Number(params.valor) || 0);
      const para = params.modo === 'definir' ? Math.max(0, valor) : Math.max(0, atual + valor);
      alterados.push({ id: p.id, nome: nomeDe(p), de: p.controlarEstoque ? `${atual} un.` : 'sem controle', para: `${para} un.`, estoquePara: para });
    } else if (acao === 'preco') {
      const tam = (p.grupos || []).find(g => g && g.tipo === 'tamanho');
      const de = tam
        ? Math.min(...(tam.opcoes || []).map(o => Number(o.precoCentavos) || 0).filter(v => v > 0), Infinity)
        : Math.round(Number(p.precoCentavos) || 0);
      if (!Number.isFinite(de) || de <= 0) { ignorados.push({ id: p.id, nome: nomeDe(p), motivo: 'sem preço para ajustar' }); continue; }
      alterados.push({ id: p.id, nome: nomeDe(p), de, para: precoAjustado(de), dinheiro: true, comTamanhos: Boolean(tam) });
    }
  }
  return { alterados, ignorados };
}
export function aplicarMassa(rascunho, idsSelecionados, acao, params = {}) {
  const previa = previaMassa(rascunho.produtos, idsSelecionados, acao, params);
  const porId = new Map(previa.alterados.map(x => [x.id, x]));
  const idsEstoqueEditado = [];
  let produtos = rascunho.produtos;
  if (acao === 'excluir') {
    produtos = produtos.filter(p => !porId.has(p.id));
  } else {
    produtos = produtos.map(p => {
      const plano = porId.get(p.id);
      if (!plano) return p;
      const q = { ...p };
      if (acao === 'pausar') q.pausado = true;
      else if (acao === 'reativar') delete q.pausado;
      else if (acao === 'mover') { q.categoriaId = params.categoriaId; delete q.subcategoriaId; }
      else if (acao === 'tirar-oferta') delete q.oferta;
      else if (acao === 'oferta') q.oferta = { precoCentavos: plano.para, dias: params.dias && params.dias.length ? [...params.dias] : ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'] };
      else if (acao === 'estoque') {
        q.controlarEstoque = true;
        q.estoque = plano.estoquePara;
        if (params.hoje) q.estoqueRepostoEm = params.hoje;
        idsEstoqueEditado.push(q.id);
      } else if (acao === 'preco') {
        const ajustar = (centavos) => {
          const de = Math.round(Number(centavos) || 0);
          if (de <= 0) return de;
          const para = params.tipo === 'percentual'
            ? Math.round(de * (1 + Number(params.valor) / 100))
            : de + Math.round(Number(params.valor) || 0);
          return Math.max(1, para);
        };
        if (Number(q.precoCentavos) > 0) q.precoCentavos = ajustar(q.precoCentavos);
        q.grupos = (q.grupos || []).map(g => g && g.tipo === 'tamanho'
          ? { ...g, opcoes: (g.opcoes || []).map(o => ({ ...o, precoCentavos: ajustar(o.precoCentavos) })) }
          : g);
        if (q.oferta && Number(q.oferta.precoCentavos) > 0) q.oferta = { ...q.oferta, precoCentavos: ajustar(q.oferta.precoCentavos) };
      }
      return q;
    });
  }
  return { produtos, previa, idsEstoqueEditado };
}

// ---- Ordem: arrastar, topo/fim e ordenar (sempre dentro da categoria) ----
function reordenarNaCategoria(produtos, categoriaId, novaOrdemIds) {
  const posicoes = [];
  produtos.forEach((p, i) => { if (p.categoriaId === categoriaId) posicoes.push(i); });
  const porId = new Map(produtos.map(p => [p.id, p]));
  const saida = [...produtos];
  posicoes.forEach((pos, k) => { saida[pos] = porId.get(novaOrdemIds[k]); });
  return saida;
}
export function moverProdutoPara(produtos, id, destino) {
  const p = (produtos || []).find(x => x.id === id);
  if (!p) return produtos;
  const ids = produtos.filter(x => x.categoriaId === p.categoriaId).map(x => x.id);
  const de = ids.indexOf(id);
  ids.splice(de, 1);
  const para = destino === 'topo' ? 0 : destino === 'fim' ? ids.length
    : Math.min(ids.length, Math.max(0, Math.round(Number(destino) || 0)));
  ids.splice(para, 0, id);
  return reordenarNaCategoria(produtos, p.categoriaId, ids);
}
export function reordenarPorArrastar(produtos, idArrastado, idAlvo, antes = true) {
  const arrastado = (produtos || []).find(x => x.id === idArrastado);
  const alvo = (produtos || []).find(x => x.id === idAlvo);
  if (!arrastado || !alvo || arrastado.categoriaId !== alvo.categoriaId || idArrastado === idAlvo) return produtos;
  const ids = produtos.filter(x => x.categoriaId === arrastado.categoriaId).map(x => x.id);
  ids.splice(ids.indexOf(idArrastado), 1);
  const posAlvo = ids.indexOf(idAlvo);
  ids.splice(antes ? posAlvo : posAlvo + 1, 0, idArrastado);
  return reordenarNaCategoria(produtos, arrastado.categoriaId, ids);
}
export function ordenarCategoria(produtos, categoriaId, criterio) {
  const daCategoria = (produtos || []).filter(p => p.categoriaId === categoriaId);
  const precoDe = (p) => {
    const tam = (p.grupos || []).find(g => g && g.tipo === 'tamanho');
    if (tam) return Math.min(...(tam.opcoes || []).map(o => Number(o.precoCentavos) || 0).filter(v => v > 0), Infinity);
    return Number(p.precoCentavos) || 0;
  };
  const ordenados = [...daCategoria].sort((a, b) => criterio === 'preco'
    ? precoDe(a) - precoDe(b) || chaveNomeProduto(a.nome).localeCompare(chaveNomeProduto(b.nome))
    : chaveNomeProduto(a.nome).localeCompare(chaveNomeProduto(b.nome)));
  return reordenarNaCategoria(produtos, categoriaId, ordenados.map(p => p.id));
}

// ---- Exportar: mesmo formato da importação (backup que volta) ----
const celulaCsv = (v) => {
  const s = String(v ?? '');
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const centavosTexto = (c) => (Math.round(Number(c) || 0) / 100).toFixed(2).replace('.', ',');
export function exportarCatalogoCsv(categorias, produtos, custos = {}) {
  const nomeCat = new Map((categorias || []).map(c => [c.id, c.nome || '']));
  const linhas = [COLUNAS_PLANILHA.join(';')];
  for (const p of produtos || []) {
    if (!p || p.excluido) continue;
    const tam = (p.grupos || []).find(g => g && g.tipo === 'tamanho');
    const preco = tam
      ? Math.min(...(tam.opcoes || []).map(o => Number(o.precoCentavos) || 0).filter(v => v > 0), Infinity)
      : Math.round(Number(p.precoCentavos) || 0);
    const estoque = p.controlarGrade
      ? Object.values(p.estoqueGrade || {}).reduce((a, n) => a + Math.max(0, Number(n) || 0), 0)
      : p.controlarEstoque ? Math.max(0, Math.round(Number(p.estoque) || 0)) : '';
    linhas.push([
      nomeCat.get(p.categoriaId) || '', p.nome || '', p.descricao || '',
      Number.isFinite(preco) && preco > 0 ? centavosTexto(preco) : '',
      p.codigoBarras || '', p.codigo || '', estoque,
      custos[p.id] ? centavosTexto(custos[p.id]) : '', p.imagemUrl || ''
    ].map(celulaCsv).join(';'));
  }
  return linhas.join('\n') + '\n';
}
