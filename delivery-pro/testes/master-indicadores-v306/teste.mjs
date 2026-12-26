// v306: indicadores do Painel Master ficavam em "…" para sempre.
// Causa: erro engolido dos dois lados — o servidor omitia a loja da resposta
// quando qualquer consulta falhava e o cliente só fazia console.error, sem
// timeout, sem estado de erro e renderizando só no fim do lote.
// node testes/master-indicadores-v306/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const master = ler('js/master.js'), worker = ler('worker/index.js'), sw = ler('sw.js'), css = ler('css/styles.css');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v306', sw.includes("const CACHE_NAME = 'delivery-pro-v306';"));
function pegar(src, nome) { const i = src.indexOf(nome); let j = src.indexOf(') {', i) + 2, n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }
const DIA = 24 * 60 * 60 * 1000;
const stubs = `
const formatarCentavos = (c) => 'R$ ' + ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
const diasDesde = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / ${DIA}) : null);
`;
const valores = new Function(stubs + pegar(master, 'function valoresIndicadores') + '\nreturn valoresIndicadores;')();

// Carregando: "…" só enquanto carrega de verdade
const carregando = valores(null, 'carregando');
conf('carregando mostra reticencias', carregando.pedidos === '…' && !carregando.erro);

// Erro total: "—" em tudo + aviso (nunca "…" eterno)
const erro = valores(null, 'erro');
conf('erro mostra travessao', erro.pedidos === '—' && erro.vendas === '—' && erro.ultimo === '—' && erro.caixa === '—' && erro.erro);
conf('erro do servidor idem', valores({ erro: true }, 'ok').erro && valores({ erro: true }, 'ok').pedidos === '—');

// Loja com dados: valores reais
const hoje = new Date().toISOString();
const boa = valores({ pedidos7d: 8, total7dCentavos: 264000, ultimoPedido: hoje, caixa: { em: hoje, aberto: true } }, 'ok');
conf('dados reais', boa.pedidos === '8' && boa.vendas === 'R$ 2640,00' && boa.ultimo === 'hoje' && boa.caixa === 'aberto agora' && !boa.erro);

// Loja em teste sem pedido e sem caixa: zero real / nunca / não usa (não é erro)
const vazia = valores({ pedidos7d: 0, total7dCentavos: 0, ultimoPedido: null, caixa: null }, 'ok');
conf('sem dado vira zero explicado', vazia.pedidos === '0' && vazia.vendas === 'R$ 0,00' && vazia.ultimo === 'nunca' && vazia.caixa === 'não usa' && !vazia.erro);

// Falha parcial: o que veio aparece, o que falhou vira "—" com aviso
const parcial = valores({ pedidos7d: null, total7dCentavos: null, ultimoPedido: hoje, falhas: ['pedidos', 'caixa'] }, 'ok');
conf('falha parcial', parcial.pedidos === '—' && parcial.vendas === '—' && parcial.ultimo === 'hoje' && parcial.caixa === '—' && parcial.erro);

// Cliente: loja a loja, timeout, estado de erro e tentar de novo
conf('cliente busca loja a loja', master.includes('lojaIds: [id]') && master.includes('trabalhador(), trabalhador(), trabalhador()'));
conf('cliente tem timeout de 15s', master.includes('15000') && master.includes('AbortController'));
conf('cliente marca erro em vez de engolir', master.includes("statsEstado[id] = 'erro'"));
conf('cartao tem tentar de novo', master.includes('data-stats-retry') && master.includes('Não consegui carregar os indicadores desta loja agora.'));
conf('retry recarrega so aquela loja', master.includes('carregarEstatisticas([b.dataset.statsRetry])'));
conf('css do aviso', css.includes('.ms-ind-erro'));

// Servidor: cada parte falha sozinha e a loja sempre volta na resposta
conf('servidor usa allSettled', worker.includes('Promise.allSettled([fs.resumoPedidos(id, desde), fs.ultimoPedido(id), fs.ultimoTurno(id)])'));
conf('servidor nomeia falhas', worker.includes("falhas.push('pedidos')") && worker.includes("falhas.push('ultimoPedido')") && worker.includes("falhas.push('caixa')"));
conf('servidor marca erro total', worker.includes("falhas.length === 3 ? { erro: true }"));
conf('servidor nao omite a loja', !worker.includes("catch (err) { console.error('estatisticas', id"));

console.log(`master-indicadores-v306: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
