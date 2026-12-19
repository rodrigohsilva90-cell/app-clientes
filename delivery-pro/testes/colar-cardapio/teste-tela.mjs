// Tela "Importar cardápio" com o texto colado: código real (importar-cardapio.js) num navegador simulado (jsdom).
// O Firestore é de mentira (guarda o que seria gravado). Nada sai deste computador.
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
const RAIZ = process.env.RAIZ;
let passou = 0, falhou = 0;
const ok = (c, n, extra = '') => { console.log(c ? '✔' : '✘', n, c ? '' : extra); c ? passou++ : falhou++; };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://loja.teste/admin', pretendToBeVisual: true });
const w = dom.window;
for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'getComputedStyle', 'location', 'Blob'])
  try { globalThis[k] = w[k]; } catch (_) { Object.defineProperty(globalThis, k, { value: w[k], configurable: true }); }
w.HTMLElement.prototype.scrollIntoView = function () {};
globalThis.__avisos = [];
globalThis.__AppState = { lojaId: 'L1', lojaDados: { nome: 'Loja Teste', layoutVitrine: 'gastronomia' } };
const ATUAL = { categorias: [{ id: 'c_antiga', nome: 'Bebidas' }], produtos: [{ id: 'p_antigo', categoriaId: 'c_antiga', nome: 'Água 500ml', precoCentavos: 300, descricao: '' }] };
let gravado = null, lido = 0, confirmar = true;
globalThis.confirm = w.confirm = () => confirmar;
globalThis.__fb = {
  doc: (_db, ...p) => p.join('/'),
  getDoc: async () => { lido++; return { exists: () => true, data: () => JSON.parse(JSON.stringify(ATUAL)) }; },
  setDoc: async (ref, dados) => { gravado = { ref, dados }; },
  updateDoc: async () => {},
  serverTimestamp: () => 'agora',
};
const { abrirImportarCardapio } = await import(RAIZ + '/js/importar-cardapio.js');
const $ = (s, el = w.document) => el.querySelector(s);
const $$ = (s, el = w.document) => [...el.querySelectorAll(s)];
const clicar = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const digitar = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
const novaTela = () => { w.document.body.innerHTML = ''; abrirImportarCardapio(); };
const abrir = (texto) => { novaTela(); $('#imp-texto').value = texto; clicar($('#imp-ler-texto')); };

const ifood = fs.readFileSync(new URL('./exemplos/ifood.txt', import.meta.url), 'utf8');
novaTela();
ok(Boolean($('#imp-texto')) && /cole o texto/i.test($('#imp-texto').closest('section').textContent), 'a opção "Ou cole o texto do cardápio" aparece em Importar cardápio');
ok($('#imp-confirmar').disabled, 'botão de importar começa desligado');
$('#imp-texto').value = 'Pizzas\nCalabresa';
clicar($('#imp-ler-texto'));
ok(/Não achei produtos/.test(globalThis.__avisos.at(-1) || '') && $('#imp-previa').classList.contains('hidden'), 'texto sem preço: aviso e nenhuma prévia');

abrir(ifood);
ok(!$('#imp-previa').classList.contains('hidden') && $$('.imp3-item').length === 6 && $$('.imp3-cat').length === 3, 'iFood: prévia com 6 produtos em 3 categorias', `${$$('.imp3-item').length}/${$$('.imp3-cat').length}`);
ok($$('.imp3-catnome').map(i => i.value).join('|') === 'Lanches|Combos|Bebidas', 'nomes das categorias na prévia');
ok($('.imp3-item .imp3-nome').value === 'X-Burger' && $('.imp3-item .imp3-preco').value === '24,90' && /hambúrguer 150g/.test($('.imp3-item .imp3-desc').value), 'nome, preço e descrição editáveis do primeiro item');
ok(/Confira:.*X-Bacon Especial/.test($('.imp3-avisos')?.textContent || ''), 'avisos (promoção e repetido) aparecem para conferir');
ok(!$('#imp-confirmar').disabled && /Texto colado · 6 itens/.test($('#imp-resumo').textContent), 'barra de baixo: "Texto colado · 6 itens" e botão ligado');

// Correções do dono
const itens = $$('.imp3-item');
digitar($('.imp3-preco', itens[0]), '25,50');            // X-Burger: novo preço
digitar($('.imp3-nome', itens[2]), 'X-Salada da casa');   // renomeia
clicar($('.imp3-tirar', itens[3]));                        // tira o Combo Família
digitar($$('.imp3-catnome')[0], 'Hambúrgueres');           // renomeia categoria
ok($$('.imp3-mover')[0].selectedOptions[0].textContent === 'Hambúrgueres', 'renomear categoria atualiza os seletores');
const suco = $$('.imp3-item').find(el => $('.imp3-nome', el).value === 'Suco de laranja 500ml');
$('.imp3-mover', suco).value = $$('.imp3-cat')[0].dataset.cat;  // move o suco para Hambúrgueres
ok($$('.imp3-item').length === 5 && /Texto colado · 5 itens/.test($('#imp-resumo').textContent), 'tirar item atualiza a contagem');

// Preço inválido bloqueia
digitar($('.imp3-preco', $$('.imp3-item')[1]), 'abc');
clicar($('#imp-confirmar')); await espera(20);
ok(gravado === null && /Preço inválido em "X-Bacon Especial"/.test(globalThis.__avisos.at(-1)), 'preço inválido: não grava e diz qual item');
digitar($('.imp3-preco', $$('.imp3-item')[1]), '33,90');
digitar($('.imp3-nome', $$('.imp3-item')[1]), '  ');
clicar($('#imp-confirmar')); await espera(20);
ok(gravado === null && /sem nome/.test(globalThis.__avisos.at(-1)), 'nome vazio: não grava e pede o nome');
digitar($('.imp3-nome', $$('.imp3-item')[1]), 'X-Bacon Especial');

// Adicionar ao cardápio atual (padrão)
clicar($('#imp-confirmar')); await espera(30);
ok(gravado && gravado.ref === 'lojas/L1/publico/cardapio_completo' && lido === 1, 'grava no cardápio da loja (lendo o atual antes)');
const d = gravado.dados;
const nomeCat = (id) => d.categorias.find(c => c.id === id)?.nome;
const prod = (n) => d.produtos.find(p => p.nome === n);
ok(prod('Água 500ml') && d.produtos.length === 6, 'adicionar: mantém o produto que já existia (1 + 5)', d.produtos.length);
ok(prod('X-Burger').precoCentavos === 2550 && prod('X-Bacon Especial').precoCentavos === 3390 && prod('X-Salada da casa') && !prod('Combo Família'), 'correções de preço e nome valem; item tirado não entra');
ok(nomeCat(prod('X-Burger').categoriaId) === 'Hambúrgueres' && nomeCat(prod('Suco de laranja 500ml').categoriaId) === 'Hambúrgueres', 'categoria renomeada e item movido');
ok(prod('Água mineral sem gás').categoriaId === 'c_antiga' && d.categorias.filter(c => c.nome === 'Bebidas').length === 1, 'categoria com o mesmo nome (Bebidas) é reaproveitada, sem duplicar');
ok(!d.categorias.some(c => c.nome === 'Combos'), 'categoria que ficou vazia não entra');
ok(d.produtos.every(p => Object.keys(p).every(k => ['id', 'categoriaId', 'nome', 'descricao', 'precoCentavos'].includes(k))), 'produtos gravados só com os campos de sempre (sem campos novos)');
ok(!$('#imp-texto') && /5 produtos importados/.test(globalThis.__avisos.at(-1)), 'fecha a janela e confirma "5 produtos importados"');

// Substituir
gravado = null; lido = 0;
abrir('PIZZAS\nCalabresa ... R$ 40,00\nMussarela ... R$ 38,00');
$('input[name="imp-modo"][value="substituir"]').checked = true;
confirmar = false; clicar($('#imp-confirmar')); await espera(20);
ok(gravado === null, 'substituir: se o dono cancelar a confirmação, nada é gravado');
confirmar = true; clicar($('#imp-confirmar')); await espera(30);
ok(gravado && lido === 0 && gravado.dados.produtos.length === 2 && !gravado.dados.produtos.some(p => p.nome === 'Água 500ml'), 'substituir: grava só os 2 itens do texto');

// HTML no texto não vira HTML na tela
abrir('Lanches\n<img src=x onerror="window.__xss=1">\nR$ 10,00');
ok(!$('.imp3-lista img') && $('.imp3-nome').value === '<img src=x onerror="window.__xss=1">' && !w.__xss, 'texto com HTML aparece como texto, sem rodar nada');

// Modelo pronto continua com a prévia de antes
novaTela();
clicar($('[data-modelo]'));
ok(!$('.imp3-lista') && $('#imp-previa ul') && !$('#imp-confirmar').disabled, 'modelo pronto: prévia de antes (sem edição)');
console.log(`\n${passou} de ${passou + falhou}`); process.exit(falhou ? 1 : 0);
