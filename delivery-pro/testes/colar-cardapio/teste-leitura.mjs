// Leitura do texto colado: código real do importar-cardapio.js (montarDoTexto) com exemplos no jeito de cada plataforma.
// Os exemplos foram escritos à mão imitando o que sai ao copiar a página; não são cópias de lojas reais.
import fs from 'node:fs';
const RAIZ = process.env.RAIZ;
const { montarDoTexto } = await import(RAIZ + '/js/importar-cardapio.js');
let passou = 0, falhou = 0;
const ok = (c, n, extra = '') => { console.log(c ? '✔' : '✘', n, c ? '' : extra); c ? passou++ : falhou++; };
const ler = (f) => montarDoTexto(fs.readFileSync(new URL('./exemplos/' + f, import.meta.url), 'utf8'));
const mapa = (r) => r.categorias.map(c => [c.nome, r.produtos.filter(p => p.categoriaId === c.id).map(p => [p.nome, p.precoCentavos, p.descricao])]);
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const esperado = {
  'menudino.txt': [['Pizzas Tradicionais', [['Calabresa', 4590, 'Molho de tomate, mussarela, calabresa fatiada e cebola'], ['Margherita', 4290, 'Molho de tomate, mussarela, tomate e manjericão'], ['Portuguesa', 3990, 'Mussarela, presunto, ovo, cebola, ervilha e azeitona']]], ['Pizzas Doces', [['Chocolate com morango', 4990, 'Chocolate ao leite e morangos frescos']]], ['Bebidas', [['Coca-Cola 2L', 1400, ''], ['Guaraná Antarctica lata 350ml', 600, '']]]],
  'ifood.txt': [['Lanches', [['X-Burger', 2490, 'Pão, hambúrguer 150g, queijo e molho especial'], ['X-Bacon Especial', 3290, 'Pão brioche, hambúrguer 180g, bacon crocante, cheddar e maionese da casa'], ['X-Salada', 2690, 'Pão, hambúrguer, queijo, alface e tomate']]], ['Combos', [['Combo Família', 8990, '2 X-Burger, 1 batata G e 1 refrigerante 2L']]], ['Bebidas', [['Suco de laranja 500ml', 900, ''], ['Água mineral sem gás', 450, '']]]],
  'anotaai.txt': [['PIZZAS', [['Pizza Calabresa', 3990, 'Calabresa, cebola e azeitona'], ['Pizza Frango com Catupiry', 4490, 'Frango desfiado com catupiry original']]], ['PORÇÕES', [['Batata frita', 2800, 'Porção de 400g']]], ['BEBIDAS', [['Refrigerante Lata', 600, ''], ['Cerveja Heineken long neck', 990, '']]]],
  'goomer.txt': [['Entradas', [['Bruschetta', 2200, 'Pão italiano, tomate, manjericão e azeite']]], ['Pratos principais', [['Filé à parmegiana', 5490, 'Acompanha arroz e fritas'], ['Risoto de cogumelos', 4900, 'Arroz arbóreo, mix de cogumelos e parmesão']]], ['Sobremesas', [['Pudim', 1200, ''], ['Petit gâteau', 2100, 'Com sorvete de creme']]]],
  'whatsapp.txt': [['PIZZAS', [['Calabresa', 4000, ''], ['Mussarela', 3800, 'mussarela, tomate e orégano'], ['Frango c/ catupiry', 4500, ''], ['Pizza Grande', 3000, '']]], ['BEBIDAS', [['Coca 2L', 1200, ''], ['Água 1,5L', 500, '']]]],
};
for (const [f, e] of Object.entries(esperado)) { const r = ler(f); ok(!r.erro && igual(mapa(r), e), `${f}: categorias, nomes, descrições e preços certos`, JSON.stringify(mapa(r))); }
const ifood = ler('ifood.txt');
ok(ifood.avisos.some(a => /X-Bacon Especial: 2 preços/.test(a)) && ifood.avisos.some(a => /aparecia 2 vezes/.test(a)), 'iFood: preço de promoção (usa o menor) e item repetido em "Destaques" ficam avisados');
ok(ler('anotaai.txt').avisos.filter(a => /a partir de/.test(a)).length === 2, 'Anota AI: "a partir de" fica avisado para conferir');
ok(ler('whatsapp.txt').avisos.some(a => /Pizza Grande: 2 preços.*tamanhos/.test(a)), 'WhatsApp: dois preços na mesma linha (tamanhos) fica avisado');
ok(/Cole o texto/.test(montarDoTexto('   \n  ').erro || ''), 'texto vazio: pede para colar');
ok(/Não achei produtos/.test(montarDoTexto('Pizzas\nCalabresa\nMussarela').erro || ''), 'texto sem preço: explica o que faltou');
ok(/grande demais/.test(montarDoTexto('x'.repeat(102401)).erro || ''), 'texto acima de 100 KB: recusado');
const muitos = montarDoTexto(Array.from({ length: 320 }, (_, i) => `Produto ${i} R$ 10,00`).join('\n'));
ok(muitos.produtos.length === 300 && muitos.problemas.some(p => /300/.test(p)), 'mais de 300 produtos: para em 300 e avisa');
const html = montarDoTexto('Lanches\n<img src=x onerror=alert(1)>\nR$ 10,00');
ok(html.produtos[0].nome === '<img src=x onerror=alert(1)>', 'texto com HTML fica como texto (a tela escapa)');
const id = montarDoTexto('Bebidas\nRefrigerante lata\nR$ 6,00\nSuco\nR$ 8,00');
ok(id.produtos.every(p => /^p_/.test(p.id) && id.categorias.some(c => c.id === p.categoriaId)) && id.categorias.every(c => /^c_/.test(c.id)), 'ids no mesmo formato da planilha (c_/p_)');
const milhar = montarDoTexto('Combos\nCombo festa 50 pessoas\nR$ 1.250,00');
ok(milhar.produtos[0].precoCentavos === 125000, 'preço com milhar (R$ 1.250,00)');
const gramas = montarDoTexto('Porções\nBatata 400g ... R$ 28,90\nRefri 1.5L R$ 9,00');
ok(igual(gramas.produtos.map(p => [p.nome, p.precoCentavos]), [['Batata 400g', 2890], ['Refri 1.5L', 900]]), 'números do nome (400g, 1.5L) não viram preço');
console.log(`\n${passou} de ${passou + falhou}`); process.exit(falhou ? 1 : 0);
