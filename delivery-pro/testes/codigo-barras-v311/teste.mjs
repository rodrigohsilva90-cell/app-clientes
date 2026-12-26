// v311: código de barras — câmera no cadastro e no PDV, dígito verificador,
// duplicado nomeado (tela e servidor) e bipar para achar no catálogo.
// node testes/codigo-barras-v311/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const modulo = ler('js/codigo-barras.js'), gestao = ler('js/gestao-cardapio.js'),
  pdv = ler('js/pdv.js'), worker = ler('worker/index.js'), css = ler('css/styles.css'),
  sw = ler('sw.js'), build = ler('publish/build.mjs'), frete = ler('js/frete.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v311', sw.includes("const CACHE_NAME = 'delivery-pro-v328';"));
conf('modulo no cache e no build', sw.includes("'/js/codigo-barras.js'") && build.includes("'js/codigo-barras.js'"));

const api = await import(new URL('../../js/codigo-barras.js', import.meta.url));

// --- Dígito verificador ---
conf('EAN-13 valido', api.validarCodigoBarras('7891000100103').estado === 'valido');
conf('EAN-13 invalido nomeia esperado', (() => { const v = api.validarCodigoBarras('7891000100104'); return v.estado === 'invalido' && v.tipo === 'EAN-13' && v.digitoEsperado === 3; })());
conf('EAN-8 valido', api.validarCodigoBarras('96385074').estado === 'valido');
conf('EAN-8 invalido', api.validarCodigoBarras('96385075').estado === 'invalido');
conf('UPC-A valido', api.validarCodigoBarras('036000291452').estado === 'valido');
conf('UPC-A invalido', api.validarCodigoBarras('036000291453').estado === 'invalido');
conf('UPC-E valido nao vira invalido', api.validarCodigoBarras('10000016').estado === 'valido');
conf('curto e interno', api.validarCodigoBarras('123456').estado === 'interno');
conf('alfanumerico e interno', api.validarCodigoBarras('ABC-123').estado === 'interno');
conf('vazio', api.validarCodigoBarras('  ').estado === 'vazio');
conf('normaliza espacos e hifen', api.normalizarCodigoBarras('7891 000-100103') === '7891000100103');
conf('mensagem invalido explica verificador', /verificador/.test(api.mensagemCodigoBarras(api.validarCodigoBarras('7891000100104'))));
conf('mensagem interno pede confirmacao', /interno/.test(api.mensagemCodigoBarras(api.validarCodigoBarras('123456'))));

// --- Duplicado ---
const catalogo = [
  { id: 'a', nome: 'Ração 15kg', codigoBarras: '7891000100103' },
  { id: 'b', nome: 'Ração cópia', codigoBarras: '7891 000100103' },
  { id: 'c', nome: 'Brinquedo', codigoBarras: '96385074' },
  { id: 'd', nome: 'Apagado', codigoBarras: '7891000100103', excluido: true }
];
conf('duplicado acha os dois e ignora excluido', api.produtosComCodigoBarras(catalogo, '7891000100103').map(p => p.id).join() === 'a,b');
conf('duplicado exceto o proprio', api.produtosComCodigoBarras(catalogo, '7891000100103', 'a').map(p => p.id).join() === 'b');
conf('sem duplicado', api.produtosComCodigoBarras(catalogo, '4006381333931').length === 0);

// --- Câmera mockada ---
class DetectorMock {
  constructor(opcoes) { this.formatos = opcoes.formats; }
  async detect() { return [{ rawValue: '7891000100103', format: 'ean_13' }]; }
}
const lidoMock = await api.detectarComBarcodeDetector(new DetectorMock({ formats: ['ean_13'] }), {});
conf('camera mockada le EAN-13', lidoMock.codigo === '7891000100103' && lidoMock.formato === 'ean_13');
const vazioMock = await api.detectarComBarcodeDetector({ detect: async () => [] }, {});
conf('camera mockada sem codigo', vazioMock === null);
conf('formatos da camera', ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code'].every(f => modulo.includes(`'${f}'`)));
conf('reserva html5-qrcode', modulo.includes('html5-qrcode@2.3.8') && modulo.includes('Html5Qrcode'));
conf('camera negada explica permissao', modulo.includes('NotAllowedError') && modulo.includes('permita a câmera'));
conf('sem camera explica', modulo.includes('Não achei uma câmera'));
conf('reserva sem internet explica', modulo.includes('precisa carregar um leitor da internet'));
conf('som e vibracao na leitura', modulo.includes('navigator.vibrate') && modulo.includes('somLeitura(aceito !== false)'));
conf('lanterna', modulo.includes('data-lanterna') && modulo.includes('torch'));
conf('mesmo codigo nao repete', modulo.includes('Date.now() - ultimoEm < 1800'));

// --- Cadastro de produtos ---
conf('campo codigo no basico com camera', gestao.includes('data-acao="ler-codigo"')
  && !gestao.includes('<div class="gc-linha gc-so-completo">\n          <div><label>Código de barras'));
conf('codigo nao e mais oculto do basico', !frete.includes("out.push('código de barras')"));
conf('camera preenche e confere', gestao.includes('conferirCodigoProduto(p, v.codigo, { daCamera: true })') && gestao.includes('p.codigoBarras = v.codigo;'));
conf('conferir ao sair do campo', gestao.includes("el.dataset.campo === 'codigoBarras'") && gestao.includes('conferindoCodigo'));
conf('duplicado nomeia outro produto', gestao.includes('já está no produto "${outro.nome') && gestao.includes('quebram o bipar no caixa'));
conf('interno so com confirmacao', gestao.includes('Usar como código interno') && gestao.includes('codigoBarrasInterno = true'));
conf('mexer no codigo desfaz confirmacao', gestao.includes('delete p.codigoBarrasInterno;'));
conf('estado do codigo embaixo do campo', gestao.includes('estadoCodigoBarras(p)') && gestao.includes('gc-codigo-estado'));
conf('validar barra duplicado e invalido', gestao.includes('produtosComCodigoBarras(rascunho.produtos, vCodigo.codigo, p.id)')
  && gestao.includes("vCodigo.estado !== 'valido' && !p.codigoBarrasInterno"));
conf('copia sem codigo de barras', gestao.includes('delete c.codigoBarras;'));
conf('busca bipar sinalizada', gestao.includes('Bipe com a leitora nesta busca') && gestao.includes('id="gc-busca-camera"'));
conf('enter abre produto do codigo', gestao.includes('produtosPorCodigoExato(termo)') && gestao.includes('abrirProdutoDaBusca(exatos[0])'));
conf('enter duplicado escolhe', gestao.includes('escolherProdutoDuplicado(termo, exatos)'));
conf('foco na busca ao abrir', gestao.includes("(pointer: fine)") && gestao.includes("$('#gc-busca').focus"));

// --- PDV ---
conf('botao camera sempre visivel', css.includes('.pdv-camera { display: block;') && !css.includes('.pdv-camera { display: none;'));
conf('pdv usa leitor compartilhado', pdv.includes("from './codigo-barras.js'") && pdv.includes('abrirLeitorCamera({'));
conf('pdv camera lanca produto', pdv.includes('adicionarProduto(prod, 1);') && pdv.includes('continuo: true'));
conf('pdv desconhecido oferece cadastro preenchido', pdv.includes("controles.acaoExtra('➕ Cadastrar com este código'") && pdv.includes('abrirCadastroRapido(c)'));
conf('pdv duplicado escolhe na camera e na leitora', pdv.includes('controles.escolher(') && pdv.includes('escolherProdutoDuplicadoPdv(termo, achadosCodigo, qtd)'));
conf('pdv digito invalido explica', pdv.includes("vCodigo.estado === 'invalido'") && pdv.includes('mensagemCodigoBarras(vCodigo)'));
conf('cadastro rapido com camera', pdv.includes('data-camera-cadastro'));
conf('cadastro rapido confere duplicado e digito', pdv.includes('produtosComCodigoBarras(produtos, codigoNovo)')
  && pdv.includes('codigoInternoConfirmado') && pdv.includes('Toque em Cadastrar de novo para usar como código interno'));
conf('entrada estoque duplicado escolhe', pdv.includes('Este código está em ${porCodigo.length} produtos. Toque no produto certo.'));

// --- Servidor ---
function pegar(src, nome) { const i = src.indexOf(nome); let j = src.indexOf(') {', i) + 2, n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }
const ini = worker.indexOf('const normalizarCodigoBarrasServidor');
const fim = worker.indexOf('function erroCardapioParaSalvar');
const servidor = new Function(`${worker.slice(ini, fim)}
  return { validarCodigoBarrasServidor, erroCodigoBarrasProdutos };`)();
conf('servidor EAN valido/invalido', servidor.validarCodigoBarrasServidor('7891000100103').estado === 'valido'
  && servidor.validarCodigoBarrasServidor('7891000100104').estado === 'invalido');
conf('servidor duplicado nomeia os dois', (() => {
  const e = servidor.erroCodigoBarrasProdutos(catalogo.filter(p => p.id !== 'd'));
  return /Ração 15kg/.test(e) && /Ração cópia/.test(e);
})());
conf('servidor invalido sem confirmacao recusa', /verificador/.test(servidor.erroCodigoBarrasProdutos([{ id: 'x', nome: 'Teste', codigoBarras: '7891000100104' }])));
conf('servidor interno confirmado aceita', servidor.erroCodigoBarrasProdutos([{ id: 'x', nome: 'Teste', codigoBarras: '123456', codigoBarrasInterno: true }]) === null);
conf('servidor interno sem confirmar recusa', /interno/.test(servidor.erroCodigoBarrasProdutos([{ id: 'x', nome: 'Teste', codigoBarras: '123456' }])));
conf('servidor salvar confere codigo', worker.includes('const erroCodigo = erroCodigoBarrasProdutos(produtos);')
  && worker.includes('erroCodigoBarrasProdutos([...produtos, ...novosOk])'));
conf('servidor cadastro rapido confere', worker.includes('corpo.codigoInternoConfirmado !== true')
  && worker.includes('já está no produto "${String(duplicado.nome'));

console.log(`codigo-barras-v311: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
