// v325: painel em tela completa — telas ocupam largura/altura toda, ← Voltar
// visível, Esc volta só da tela de cima, popup curto continua popup.
// node testes/tela-cheia-v325/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const raiz = fileURLToPath(new URL('../../', import.meta.url));
const ler = (p) => readFileSync(raiz + p, 'utf8');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v325', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v329';"));
const css = ler('css/styles.css'), ui = ler('js/ui.js'), balcao = ler('js/balcao.js');

// Telas do painel marcadas como tela cheia
const telas = {
  'Produtos': 'js/gestao-cardapio.js', 'Equipe': 'js/equipe.js', 'Clientes': 'js/clientes.js',
  'Avaliações': 'js/avaliacoes.js', 'Carrinhos': 'js/carrinhos.js', 'Equipe a pagar': 'js/equipe-pagar.js',
  'Frota': 'js/frota.js', 'Importar': 'js/importar-cardapio.js', 'Caixas/Auditoria': 'js/pdv-admin.js',
  'Central do caixa': 'js/indicadores.js', 'Entrega e frete': 'js/config-entrega.js',
  'Fluxo': 'js/fluxo-caixa.js', 'Relatórios': 'js/relatorios-hub.js', 'Ajuda': 'js/ajuda.js'
};
for (const [nome, arq] of Object.entries(telas))
  conf(`${nome} em tela cheia`, ler(arq).includes('gc-overlay dp-tela-cheia'));
conf('Estoque em tela cheia', balcao.includes("abrirEstoqueRapido() {\n  const overlay = document.createElement('div');\n  overlay.className = 'gc-overlay dp-tela-cheia';"));
conf('Menu Configurações em tela cheia', balcao.includes("cfg-janela cfg2-menu") && balcao.includes("overlay.className = 'gc-overlay dp-tela-cheia';\n  overlay.innerHTML = `\n    <div class=\"card gc-form cfg-janela cfg2-menu\">"));
// Formulários de configuração: tela cheia com coluna de leitura
for (const arq of ['js/config-aparencia.js','js/config-caixa.js','js/config-fiscal.js','js/config-guia.js','js/config-horarios.js','js/config-marketing.js','js/config-pix.js','js/config-salao.js','js/pix-loja.js','js/suporte.js','js/avisos-celular.js'])
  conf(`${arq} tela cheia forma`, ler(arq).includes('gc-overlay dp-tela-cheia dp-forma'));
conf('repasse config forma + acertos larga', (ler('js/repasse.js').match(/dp-tela-cheia dp-forma/g) || []).length === 1 && (ler('js/repasse.js').match(/dp-tela-cheia';/g) || []).length === 1);

// Popup curto continua popup (confirmação, PIN, fechamento, PDV)
conf('popup explicação continua popup', ler('js/gestao-cardapio.js').includes('gc-overlay gc-popup-explica'));
conf('popup equipe continua popup', ler('js/equipe.js').includes('gc-overlay eq-popup'));
conf('fechamento não virou tela cheia', !ler('js/fechamento.js').includes('dp-tela-cheia'));
conf('PDV não virou tela cheia', !ler('js/pdv.js').includes('dp-tela-cheia'));
conf('PIN do dono (pedir) continua popup', balcao.includes("form class=\"card\" style=\"max-width:340px;"));

// CSS: largura/altura toda, coluna de leitura, listas em grade
conf('overlay tela cheia sem respiro', css.includes('.gc-overlay.dp-tela-cheia { padding: 0;'));
conf('quadro ocupa tudo', css.includes('height: 100dvh; max-height: none !important;'));
conf('coluna de leitura', css.includes('calc((100% - var(--larg-max, 1100px)) / 2)'));
conf('forma mais estreita', css.includes('.gc-overlay.dp-tela-cheia.dp-forma { --larg-max: 880px; }'));
conf('listas em grade', css.includes('.gc-overlay.dp-tela-cheia #eq-lista { display: grid;') && css.includes('repeat(3, minmax(0, 1fr))'));
conf('abas relatórios largura toda', css.includes('.gc-overlay.dp-tela-cheia .rh-abas { max-width: none;'));
conf('master largura toda', css.includes('.app-container:has(.ms-cab-card) { max-width: var(--larg-max, 1100px); }'));

// ← Voltar visível
conf('cabeçalho padrão com Voltar', ui.includes('aria-label="Voltar">← Voltar</button>'));
for (const arq of ['js/gestao-cardapio.js','js/frota.js','js/carrinhos.js','js/equipe-pagar.js'])
  conf(`${arq} com Voltar`, ler(arq).includes('← Voltar'));

// Esc volta (ligado no painel, só da tela de cima)
conf('Esc ligado no painel', balcao.includes('ligarEscTelaCheia();'));
conf('Esc só tela cheia de cima', ui.includes("topo.classList.contains('dp-tela-cheia')") && ui.includes('telas[telas.length - 1]'));
conf('Esc respeita busca com texto', ui.includes("alvo.type === 'search' && alvo.value"));
conf('Esc clica no Voltar (pergunta sem salvar vale)', ui.includes('voltar.click()'));

// Comportamento do Esc com DOM de mentira
{
  const ouvintes = [];
  const botao = { clicou: 0, click() { this.clicou++; } };
  const tela = (classes) => ({ isConnected: true, hidden: false, classList: { contains: (c) => classes.includes(c) }, querySelector: () => botao });
  let pilha = [];
  globalThis.document = {
    addEventListener: (tipo, fn, cap) => ouvintes.push({ tipo, fn, cap }),
    querySelectorAll: () => pilha
  };
  const trecho = ui.slice(ui.indexOf('let escTelaCheiaLigado'), ui.indexOf('\n}\n', ui.indexOf('export function ligarEscTelaCheia')) + 3);
  eval(trecho.replace('export function', 'function') + '\nligarEscTelaCheia();');
  const tecla = ouvintes.find(o => o.tipo === 'keydown').fn;
  const ev = (alvo = {}) => ({ key: 'Escape', target: alvo, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} });
  pilha = [tela(['gc-overlay', 'dp-tela-cheia'])]; tecla(ev());
  conf('Esc fecha a tela cheia', botao.clicou === 1);
  pilha = [tela(['gc-overlay', 'dp-tela-cheia']), tela(['gc-overlay', 'gc-popup-explica'])]; tecla(ev());
  conf('Esc com popup por cima não fecha a tela', botao.clicou === 1);
  pilha = [tela(['gc-overlay', 'dp-tela-cheia'])]; tecla(ev({ type: 'search', value: 'pizza' }));
  conf('Esc na busca com texto não fecha', botao.clicou === 1);
  tecla(ev({ type: 'search', value: '' }));
  conf('Esc na busca vazia fecha', botao.clicou === 2);
  delete globalThis.document;
}
console.log(`tela-cheia-v325: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
