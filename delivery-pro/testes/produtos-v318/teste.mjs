// v318: tela principal de produtos (simulação 26/12)
// node testes/produtos-v318/teste.mjs
import { readFileSync } from 'node:fs';
const ler = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
let ok = 0, falhas = 0;
const conf = (nome, cond) => { if (cond) ok++; else { falhas++; console.log('FALHOU:', nome); } };
const gc = ler('js/gestao-cardapio.js');
const css = ler('css/styles.css');
const balcao = ler('js/balcao.js');
const config = ler('js/config.js');

conf('sw v318', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v330';"));
// 1 lista larga / grade / sem corte
conf('janela larga', css.includes('.gc-janela { width: min(1280px, 100%); }'));
conf('sem editor vazio ocupando', css.includes('.gc-janela:not(.editando) .gc-editor { display: none; }'));
conf('grade 2-3 colunas', css.includes('grid-template-columns: repeat(auto-fill, minmax(350px, 1fr))'));
conf('busca fixa no topo da lista', css.includes('.gc-lista .gc2-busca { position: sticky') || css.includes('position: sticky; z-index: 4'));
conf('categoria quebra linha', css.includes('.gc-cat-topo { flex-wrap: wrap; }'));
conf('abas do editor sem corte', css.includes('.gc2-chips { flex-wrap: wrap; overflow-x: visible; }'));
conf('filtros sem corte', css.includes('.gc-filtros { flex-wrap: wrap; overflow-x: visible; }'));
// 2 novo produto global
conf('botão novo produto', gc.includes('id="gc-novo-produto">+ Novo produto</button>'));
conf('categoria secundária', gc.includes('gc-novo-linha') && gc.includes('+ Categoria</button>'));
conf('pergunta categoria', gc.includes('O produto novo entra em qual categoria?'));
conf('sem categoria explica', gc.includes('Crie uma categoria primeiro'));
conf('contagem todos consistente', gc.includes("f === 'todos' ? rascunho.produtos.length"));
conf('contagem filtrando x de y', gc.includes('de ${todos.find'));
// 3 básico de verdade
conf('ferramentas só completo', gc.includes('${completo() || desfazerSnapshot ? `<div class="gc-ferramentas"'));
conf('filtros avançados só completo', gc.includes("...(completo() ? [['estoque', '⚠️ Estoque baixo'], ['sem-custo'"));
conf('limite estoque só completo', gc.includes("${completo() ? `<label>🛟 Segurança padrão — avisar com até"));
conf('ordem só completo', gc.includes('${completo() ? `<span class="gc-acoes gc2-mover">'));
conf('interruptor rotulado', gc.includes('gc-venda-rotulo') && gc.includes("'À venda' : estado === 'pausado' ? 'Pausado'"));
conf('preço lápis visível', gc.includes('gc-preco-lapis') && gc.includes('✏️ mudar'));
// 4 rodapé/descartar/foco/toast/sincronizado
conf('rodapé quebra sem cortar', css.includes('.gc2-barra { flex-wrap: wrap; }') && css.includes('.gc2-barra #gc-salvar { flex: 0 0 auto;'));
conf('descartar mantém posição', gc.includes('const rolLista') && gc.includes("$('#gc-lista').scrollTop = rolLista;"));
conf('descartar não reabre', !gc.includes("fecharDeVez();\n    abrirGestaoCardapio(); // reabre"));
conf('foco seguro confirmação', gc.includes("], 'cancelar')) === 'confirmar'"));
conf('foco seguro sair', gc.includes("], 'continuar');"));
conf('toast fechar máx 2', config.includes('toast-fechar') && config.includes('container.children.length >= 2'));
conf('sincronizado ontem/fuso', gc.includes('ontem às ${hora}') && gc.includes('fusoHorario'));
conf('sincronizado parse segundos', gc.includes('a.seconds ? new Date(a.seconds * 1000)'));
// 5 selecionar vários
conf('ações só com seleção', gc.includes('disabled title="Selecione pelo menos um produto primeiro"'));
conf('sair da seleção claro', gc.includes('✕ Sair da seleção') && gc.includes("acao === 'sel-sair'"));
conf('barra fixa sem empurrar', css.includes('.gc-massa-barra { position: sticky;'));
conf('massa simples direta', gc.includes("['pausar', 'reativar', 'tirar-oferta'].includes(acao)"));
// 6 busca de função
conf('busca esconde resto', balcao.includes("classList.toggle('buscando-funcao'") && css.includes('.painel-topo.buscando-funcao .pt-ferramentas'));
conf('busca sem duplicar favorito', css.includes('.painel-topo.buscando-funcao .pt-favoritos { display: none; }'));
conf('busca restaura ao abrir', balcao.includes("classList.remove('buscando-funcao')"));

console.log(`produtos-v318: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
