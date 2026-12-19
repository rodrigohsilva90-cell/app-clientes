// Ativação relâmpago: importa um cardápio pronto por segmento ou uma planilha CSV.
// Os preços dos modelos são só sugestões — o dono ajusta depois em "⚙ Configurações → Produtos e preços".
import { db, showToast, esc, formatarCentavos } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg } from './ui.js';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const novoId = (prefixo) => `${prefixo}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const r$ = (v) => Math.round(v * 100);
const ops = (lista) => lista.map(([nome, preco]) => ({ nome, precoCentavos: r$(preco) }));
const item = (cat, nome, preco, descricao = '', grupos) => ({ cat, nome, preco, descricao, grupos });

// Varejo: tamanho (mesmo preço em todos) e cores — o dono liga o estoque por tamanho/cor depois
const tamanhos = (lista, preco) => ({ tipo: 'tamanho', titulo: 'Tamanho', minimo: 1, maximo: 1, regraDePreco: 'SOMA', opcoes: lista.map(nome => ({ nome, precoCentavos: r$(preco) })) });
const cores = (lista) => ({ tipo: 'cor', titulo: 'Cor', minimo: 1, maximo: 1, regraDePreco: 'SOMA', opcoes: lista.map(nome => ({ nome, precoCentavos: 0 })) });
const ROUPA = ['P', 'M', 'G', 'GG'];
const ROUPA_INF = ['2', '4', '6', '8', '10'];
const SAPATO_F = ['34', '35', '36', '37', '38', '39'];
const SAPATO_M = ['38', '39', '40', '41', '42', '43'];
const roupa = (cat, nome, preco, descricao, lista = ROUPA, listaCores = ['Preto', 'Branco']) => item(cat, nome, 0, descricao, [tamanhos(lista, preco), cores(listaCores)]);

const ADICIONAIS_LANCHE = { titulo: 'Adicionais', minimo: 0, maximo: 5, regraDePreco: 'SOMA', opcoes: ops([['Bacon', 5], ['Cheddar', 4], ['Ovo', 3], ['Hambúrguer extra', 9], ['Cebola caramelizada', 4]]) };

const MODELOS = {
  pizzaria: {
    nome: '🍕 Pizzaria', layout: 'gastronomia', cor: '#c0392b', tempo: '40-60 min',
    descricao: 'Pizzas no capricho, massa artesanal e entrega rápida. Peça meio a meio!',
    categorias: ['🍕 Pizzas', '🥤 Bebidas', '🍫 Sobremesas'],
    itens: [
      item('🍕 Pizzas', 'Pizza Grande (8 fatias)', 0, 'Escolha 1 ou 2 sabores (meio a meio). Cobra o sabor mais caro.', [
        { titulo: 'Sabores', minimo: 1, maximo: 2, regraDePreco: 'MAIOR_VALOR', opcoes: ops([['Mussarela', 42], ['Calabresa', 45], ['Marguerita', 46], ['Napolitana', 46], ['Frango com Catupiry', 49], ['Bacon', 50], ['Portuguesa', 52], ['Atum', 52], ['Quatro Queijos', 54], ['Chocolate', 48]]) },
        { titulo: 'Borda recheada', minimo: 0, maximo: 1, regraDePreco: 'SOMA', opcoes: ops([['Catupiry', 8], ['Cheddar', 8], ['Chocolate', 10]]) }
      ]),
      item('🍕 Pizzas', 'Pizza Broto (4 fatias)', 0, 'Um sabor.', [
        { titulo: 'Sabor', minimo: 1, maximo: 1, regraDePreco: 'SOMA', opcoes: ops([['Mussarela', 25], ['Calabresa', 27], ['Frango com Catupiry', 29], ['Portuguesa', 30]]) }
      ]),
      item('🥤 Bebidas', 'Refrigerante 2L', 12, 'Coca-Cola ou Guaraná'),
      item('🥤 Bebidas', 'Refrigerante lata 350ml', 6),
      item('🥤 Bebidas', 'Suco natural 500ml', 9, 'Laranja ou limão'),
      item('🥤 Bebidas', 'Água sem gás 500ml', 4),
      item('🍫 Sobremesas', 'Pudim de leite', 10),
      item('🍫 Sobremesas', 'Brownie com sorvete', 14)
    ]
  },
  hamburgueria: {
    nome: '🍔 Hamburgueria', layout: 'gastronomia', cor: '#d35400', tempo: '30-50 min',
    descricao: 'Hambúrgueres artesanais suculentos, batata crocante e combos que matam a fome.',
    categorias: ['🍔 Lanches', '🍟 Porções', '🎁 Combos', '🥤 Bebidas'],
    itens: [
      item('🍔 Lanches', 'X-Burger', 22, 'Pão, hambúrguer 150g e queijo', [ADICIONAIS_LANCHE]),
      item('🍔 Lanches', 'X-Salada', 25, 'Pão, hambúrguer 150g, queijo, alface e tomate', [ADICIONAIS_LANCHE]),
      item('🍔 Lanches', 'X-Bacon', 29, 'Pão, hambúrguer 150g, queijo e bacon', [ADICIONAIS_LANCHE]),
      item('🍔 Lanches', 'X-Egg', 26, 'Pão, hambúrguer 150g, queijo e ovo', [ADICIONAIS_LANCHE]),
      item('🍔 Lanches', 'X-Tudo', 35, 'Hambúrguer, queijo, bacon, ovo, presunto, alface e tomate', [ADICIONAIS_LANCHE]),
      item('🍔 Lanches', 'Smash Duplo', 32, 'Dois smash 90g, cheddar e molho da casa', [ADICIONAIS_LANCHE]),
      item('🍔 Lanches', 'Chicken Burger', 27, 'Frango empanado, queijo e maionese temperada', [ADICIONAIS_LANCHE]),
      item('🍔 Lanches', 'Burger Vegetariano', 28, 'Hambúrguer de grão-de-bico, queijo e salada'),
      item('🍟 Porções', 'Batata frita P', 15),
      item('🍟 Porções', 'Batata frita G', 25),
      item('🍟 Porções', 'Batata com cheddar e bacon', 32),
      item('🍟 Porções', 'Onion rings', 22),
      item('🍟 Porções', 'Nuggets (10 un.)', 20),
      item('🎁 Combos', 'Combo X-Burger + batata P + refri lata', 38),
      item('🎁 Combos', 'Combo Smash Duplo + batata P + refri lata', 46),
      item('🥤 Bebidas', 'Refrigerante lata 350ml', 6),
      item('🥤 Bebidas', 'Refrigerante 2L', 12),
      item('🥤 Bebidas', 'Suco natural 500ml', 9),
      item('🥤 Bebidas', 'Milkshake 400ml', 18, 'Chocolate, morango ou ovomaltine')
    ]
  },
  adega: {
    nome: '🍺 Adega', layout: 'varejo', cor: '#7f1d1d', tempo: '20-40 min',
    descricao: 'Cerveja gelada, destilados, vinhos e gelo na sua porta. Venda proibida para menores de 18 anos.',
    categorias: ['🍺 Cervejas (+18)', '🥃 Destilados (+18)', '🍷 Vinhos (+18)', '🧊 Gelo e conveniência'],
    itens: [
      item('🍺 Cervejas (+18)', 'Heineken long neck 330ml', 9),
      item('🍺 Cervejas (+18)', 'Corona long neck 330ml', 9),
      item('🍺 Cervejas (+18)', 'Stella Artois long neck 330ml', 8),
      item('🍺 Cervejas (+18)', 'Brahma lata 350ml', 4.5),
      item('🍺 Cervejas (+18)', 'Skol lata 350ml', 4.5),
      item('🍺 Cervejas (+18)', 'Budweiser lata 350ml', 5),
      item('🍺 Cervejas (+18)', 'Original 600ml', 11),
      item('🥃 Destilados (+18)', 'Vodka Smirnoff 998ml', 49.9),
      item('🥃 Destilados (+18)', 'Whisky Red Label 1L', 129.9),
      item('🥃 Destilados (+18)', "Whiskey Jack Daniel's 1L", 179.9),
      item('🥃 Destilados (+18)', 'Gin Tanqueray 750ml', 139.9),
      item('🥃 Destilados (+18)', 'Cachaça 51 965ml', 19.9),
      item('🍷 Vinhos (+18)', 'Vinho tinto suave 750ml', 29.9),
      item('🍷 Vinhos (+18)', 'Vinho tinto seco 750ml', 39.9),
      item('🧊 Gelo e conveniência', 'Gelo em cubos 5kg', 12),
      item('🧊 Gelo e conveniência', 'Energético 250ml', 12),
      item('🧊 Gelo e conveniência', 'Refrigerante 2L', 11),
      item('🧊 Gelo e conveniência', 'Carvão 3kg', 18),
      item('🧊 Gelo e conveniência', 'Copo descartável (50 un.)', 8)
    ]
  },
  acai: {
    nome: '🍇 Açaí', layout: 'gastronomia', cor: '#6b21a8', tempo: '20-40 min',
    descricao: 'Açaí cremoso do seu jeito, com os complementos que você ama.',
    categorias: ['🍇 Açaí', '🍦 Sorvetes', '🥤 Bebidas'],
    itens: [
      item('🍇 Açaí', 'Açaí 300ml', 14, 'Monte do seu jeito', [{ titulo: 'Complementos', minimo: 0, maximo: 5, regraDePreco: 'SOMA', opcoes: ops([['Leite condensado', 2], ['Granola', 2], ['Paçoca', 2], ['Banana', 2], ['Leite em pó', 2], ['Morango', 3], ['Creme de avelã', 5]]) }]),
      item('🍇 Açaí', 'Açaí 500ml', 19, 'Monte do seu jeito', [{ titulo: 'Complementos', minimo: 0, maximo: 6, regraDePreco: 'SOMA', opcoes: ops([['Leite condensado', 2], ['Granola', 2], ['Paçoca', 2], ['Banana', 2], ['Leite em pó', 2], ['Morango', 3], ['Creme de avelã', 5]]) }]),
      item('🍇 Açaí', 'Açaí 700ml', 25, 'Monte do seu jeito', [{ titulo: 'Complementos', minimo: 0, maximo: 8, regraDePreco: 'SOMA', opcoes: ops([['Leite condensado', 2], ['Granola', 2], ['Paçoca', 2], ['Banana', 2], ['Leite em pó', 2], ['Morango', 3], ['Creme de avelã', 5]]) }]),
      item('🍇 Açaí', 'Barca de açaí 1L (para dividir)', 39, 'Vem com 4 complementos à escolha da casa'),
      item('🍦 Sorvetes', 'Pote de sorvete 1,5L', 28, 'Creme, chocolate ou napolitano'),
      item('🍦 Sorvetes', 'Milkshake 400ml', 18, 'Chocolate, morango ou ovomaltine'),
      item('🥤 Bebidas', 'Água sem gás 500ml', 4),
      item('🥤 Bebidas', 'Refrigerante lata 350ml', 6)
    ]
  },
  marmitaria: {
    nome: '🍱 Marmitaria', layout: 'gastronomia', cor: '#15803d', tempo: '30-45 min',
    descricao: 'Comida caseira de verdade, feita no dia e entregue quentinha.',
    categorias: ['🍱 Marmitas', '🍽 Pratos do dia', '🥤 Bebidas e sobremesas'],
    itens: [
      item('🍱 Marmitas', 'Marmita P', 18, 'Arroz, feijão, salada e 1 proteína', [{ titulo: 'Proteína', minimo: 1, maximo: 1, regraDePreco: 'SOMA', opcoes: ops([['Frango grelhado', 0], ['Linguiça', 2], ['Bife acebolado', 3], ['Peixe empanado', 4]]) }]),
      item('🍱 Marmitas', 'Marmita M', 22, 'Arroz, feijão, salada, farofa e 1 proteína', [{ titulo: 'Proteína', minimo: 1, maximo: 1, regraDePreco: 'SOMA', opcoes: ops([['Frango grelhado', 0], ['Linguiça', 2], ['Bife acebolado', 3], ['Peixe empanado', 4]]) }]),
      item('🍱 Marmitas', 'Marmita G', 26, 'Tudo da M em tamanho grande', [{ titulo: 'Proteína', minimo: 1, maximo: 2, regraDePreco: 'SOMA', opcoes: ops([['Frango grelhado', 0], ['Linguiça', 2], ['Bife acebolado', 3], ['Peixe empanado', 4]]) }]),
      item('🍽 Pratos do dia', 'Feijoada completa (sábado)', 32),
      item('🍽 Pratos do dia', 'Parmegiana com arroz e fritas', 34),
      item('🍽 Pratos do dia', 'Strogonoff de frango', 28),
      item('🥤 Bebidas e sobremesas', 'Refrigerante lata 350ml', 6),
      item('🥤 Bebidas e sobremesas', 'Suco natural 500ml', 8),
      item('🥤 Bebidas e sobremesas', 'Pudim de leite', 8)
    ]
  },
  petshop: {
    nome: '🐾 Pet shop', layout: 'varejo', cor: '#1d4ed8', tempo: '40-60 min',
    descricao: 'Ração, petiscos e cuidados para o seu pet, sem sair de casa.',
    categorias: ['🐶 Cães', '🐱 Gatos', '🧼 Higiene e acessórios'],
    itens: [
      item('🐶 Cães', 'Ração cães adultos 15kg', 159.9),
      item('🐶 Cães', 'Ração cães filhotes 3kg', 59.9),
      item('🐶 Cães', 'Petisco bifinho 65g', 12.9),
      item('🐶 Cães', 'Osso mastigável', 9.9),
      item('🐱 Gatos', 'Ração gatos adultos 10kg', 139.9),
      item('🐱 Gatos', 'Sachê para gatos 85g', 3.5),
      item('🐱 Gatos', 'Areia sanitária 4kg', 24.9),
      item('🧼 Higiene e acessórios', 'Tapete higiênico (30 un.)', 49.9),
      item('🧼 Higiene e acessórios', 'Shampoo pet 500ml', 22.9),
      item('🧼 Higiene e acessórios', 'Brinquedo mordedor', 19.9),
      item('🧼 Higiene e acessórios', 'Coleira ajustável', 29.9),
      item('🧼 Higiene e acessórios', 'Comedouro inox', 14.9)
    ]
  },
  mercadinho: {
    nome: '🛒 Mercadinho', layout: 'varejo', cor: '#15803d', tempo: '40-60 min',
    descricao: 'As compras do dia a dia entregues rapidinho na sua casa.',
    categorias: ['🍚 Mercearia', '🥛 Frios e padaria', '🥤 Bebidas', '🧽 Limpeza e higiene'],
    itens: [
      item('🍚 Mercearia', 'Arroz 5kg', 27.9),
      item('🍚 Mercearia', 'Feijão carioca 1kg', 8.9),
      item('🍚 Mercearia', 'Café 500g', 19.9),
      item('🍚 Mercearia', 'Óleo de soja 900ml', 7.9),
      item('🍚 Mercearia', 'Açúcar 1kg', 4.99),
      item('🥛 Frios e padaria', 'Leite integral 1L', 5.49),
      item('🥛 Frios e padaria', 'Pão de forma', 9.9),
      item('🥛 Frios e padaria', 'Ovos (12 un.)', 12.9),
      item('🥤 Bebidas', 'Refrigerante 2L', 9.9),
      item('🥤 Bebidas', 'Água mineral 1,5L', 3.5),
      item('🧽 Limpeza e higiene', 'Papel higiênico (12 rolos)', 21.9),
      item('🧽 Limpeza e higiene', 'Detergente 500ml', 2.99),
      item('🧽 Limpeza e higiene', 'Sabão em pó 1kg', 14.9)
    ]
  },
  roupas: {
    nome: '👕 Loja de roupas', layout: 'varejo', cor: '#be185d', tempo: '1-2 dias',
    descricao: 'Moda feminina, masculina e infantil com entrega na sua casa. Escolha tamanho e cor!',
    categorias: ['👚 Feminino', '👕 Masculino', '🧒 Infantil', '👜 Acessórios'],
    itens: [
      roupa('👚 Feminino', 'Blusa básica de algodão', 49.9, 'Malha macia, gola redonda', ROUPA, ['Preto', 'Branco', 'Rosa']),
      roupa('👚 Feminino', 'Vestido midi estampado', 129.9, 'Tecido leve, ideal para o dia a dia', ROUPA, ['Floral azul', 'Floral vermelho']),
      roupa('👚 Feminino', 'Calça jeans skinny', 139.9, 'Cintura alta com elastano', ['36', '38', '40', '42', '44'], ['Azul claro', 'Azul escuro']),
      roupa('👚 Feminino', 'Cropped canelado', 39.9, '', ['P', 'M', 'G'], ['Preto', 'Off-white', 'Verde']),
      roupa('👕 Masculino', 'Camiseta básica', 49.9, '100% algodão', ROUPA, ['Preto', 'Branco', 'Cinza', 'Azul-marinho']),
      roupa('👕 Masculino', 'Camisa polo', 89.9, 'Piquet com bordado', ROUPA, ['Preto', 'Branco', 'Azul']),
      roupa('👕 Masculino', 'Bermuda de sarja', 79.9, '', ['38', '40', '42', '44', '46'], ['Bege', 'Preto']),
      roupa('👕 Masculino', 'Calça jeans reta', 149.9, '', ['38', '40', '42', '44', '46'], ['Azul', 'Preto']),
      roupa('🧒 Infantil', 'Conjunto moletom infantil', 89.9, 'Blusa e calça', ROUPA_INF, ['Cinza', 'Rosa', 'Azul']),
      roupa('🧒 Infantil', 'Camiseta infantil estampada', 34.9, '', ROUPA_INF, ['Branco', 'Amarelo']),
      item('👜 Acessórios', 'Boné aba curva', 59.9, 'Ajustável', [cores(['Preto', 'Branco', 'Bege'])]),
      item('👜 Acessórios', 'Bolsa transversal', 99.9, 'Couro sintético', [cores(['Preto', 'Caramelo'])]),
      item('👜 Acessórios', 'Meia (kit 3 pares)', 29.9, 'Tamanho único 35 a 42')
    ]
  },
  calcados: {
    nome: '👟 Loja de calçados', layout: 'varejo', cor: '#1e3a8a', tempo: '1-2 dias',
    descricao: 'Tênis, sandálias e sapatos com entrega rápida. Escolha o número e a cor.',
    categorias: ['👟 Tênis', '👡 Feminino', '👞 Masculino', '🧒 Infantil', '🧦 Acessórios'],
    itens: [
      roupa('👟 Tênis', 'Tênis casual de lona', 149.9, 'Confortável para o dia a dia', ['34', '35', '36', '37', '38', '39', '40', '41', '42', '43'], ['Preto', 'Branco']),
      roupa('👟 Tênis', 'Tênis de corrida', 249.9, 'Amortecimento leve', SAPATO_M, ['Preto/Vermelho', 'Cinza/Azul']),
      roupa('👡 Feminino', 'Sandália rasteira', 69.9, '', SAPATO_F, ['Nude', 'Preto', 'Dourado']),
      roupa('👡 Feminino', 'Sapatilha', 89.9, 'Bico redondo', SAPATO_F, ['Preto', 'Nude']),
      roupa('👡 Feminino', 'Bota cano curto', 199.9, 'Salto bloco 5 cm', SAPATO_F, ['Preto', 'Caramelo']),
      roupa('👞 Masculino', 'Sapatênis', 159.9, '', SAPATO_M, ['Marrom', 'Preto']),
      roupa('👞 Masculino', 'Chinelo slide', 49.9, '', SAPATO_M, ['Preto', 'Branco']),
      roupa('🧒 Infantil', 'Tênis infantil com velcro', 99.9, 'Fácil de calçar', ['24', '25', '26', '27', '28', '29', '30'], ['Azul', 'Rosa']),
      item('🧦 Acessórios', 'Palmilha de gel', 29.9, 'Recortável'),
      item('🧦 Acessórios', 'Kit limpeza de tênis', 39.9, 'Escova + espuma')
    ]
  },
  farmacia: {
    nome: '💊 Farmácia', layout: 'varejo', cor: '#0f766e', tempo: '30-50 min',
    descricao: 'Higiene, cuidados e conveniência com entrega rápida perto de você.',
    categorias: ['🪥 Higiene', '👶 Bebê', '🧴 Cuidados', '🥤 Conveniência'],
    itens: [
      item('🪥 Higiene', 'Creme dental 90g', 6.9),
      item('🪥 Higiene', 'Escova de dentes', 8.9),
      item('🪥 Higiene', 'Fio dental 50m', 9.9),
      item('🪥 Higiene', 'Desodorante aerosol', 15.9),
      item('🪥 Higiene', 'Sabonete em barra', 3.5),
      item('🪥 Higiene', 'Shampoo 350ml', 18.9),
      item('🪥 Higiene', 'Condicionador 350ml', 19.9),
      item('🪥 Higiene', 'Absorvente (8 un.)', 7.9),
      item('👶 Bebê', 'Fralda tamanho M (30 un.)', 49.9),
      item('👶 Bebê', 'Lenço umedecido (50 un.)', 12.9),
      item('👶 Bebê', 'Pomada para assaduras', 19.9),
      item('🧴 Cuidados', 'Protetor solar FPS 50', 49.9),
      item('🧴 Cuidados', 'Hidratante corporal', 22.9),
      item('🧴 Cuidados', 'Álcool em gel 70% 500ml', 12.9),
      item('🧴 Cuidados', 'Curativos (10 un.)', 6.9),
      item('🧴 Cuidados', 'Termômetro digital', 24.9),
      item('🧴 Cuidados', 'Preservativo (3 un.)', 9.9),
      item('🥤 Conveniência', 'Água mineral 500ml', 3),
      item('🥤 Conveniência', 'Isotônico 500ml', 7.9),
      item('🥤 Conveniência', 'Barra de cereal', 3.5)
    ]
  }
};

// Ramos disponíveis (para o Master criar loja de demonstração com o visual certo)
export const RAMOS = Object.fromEntries(Object.entries(MODELOS).map(([k, m]) => [k, { nome: m.nome, cor: m.cor, layout: m.layout, descricao: m.descricao, tempo: m.tempo, itens: m.itens.length }]));
// fotos = { termo: { url, autor, link } } (buscadas pelo Master no Unsplash). Sem fotos, sai sem imagem.
export function cardapioDoRamo(ramo, fotos = {}) {
  const m = MODELOS[ramo];
  if (!m) return null;
  const c = montarDoModelo(m);
  c.produtos.forEach(p => {
    const f = fotos[BUSCA_FOTO[p.nome]];
    if (f && f.url) { p.imagemUrl = f.url; p.imagemCredito = { autor: f.autor || '', link: f.link || '' }; }
  });
  return c;
}

// Termo de busca (inglês) da foto de cada produto no Unsplash. Produtos iguais usam a mesma foto.
export const BUSCA_FOTO = { "Absorvente (8 un.)": "feminine hygiene pads", "Areia sanitária 4kg": "cat litter box", "Arroz 5kg": "rice bag grocery", "Açaí 300ml": "acai bowl", "Açaí 500ml": "acai bowl granola", "Açaí 700ml": "acai bowl fruits", "Açúcar 1kg": "sugar bowl", "Barca de açaí 1L (para dividir)": "acai bowl sharing", "Barra de cereal": "granola bar", "Batata com cheddar e bacon": "cheese fries bacon", "Batata frita G": "french fries", "Batata frita P": "french fries basket", "Brahma lata 350ml": "beer can", "Brinquedo mordedor": "dog chew toy", "Brownie com sorvete": "brownie ice cream", "Budweiser lata 350ml": "beer cans cold", "Burger Vegetariano": "veggie burger", "Cachaça 51 965ml": "cachaca bottle", "Café 500g": "coffee beans bag", "Carvão 3kg": "charcoal barbecue", "Chicken Burger": "chicken burger", "Coleira ajustável": "dog collar", "Combo Smash Duplo + batata P + refri lata": "burger fries soda combo", "Combo X-Burger + batata P + refri lata": "burger and fries meal", "Comedouro inox": "dog food bowl", "Condicionador 350ml": "hair conditioner bottle", "Copo descartável (50 un.)": "disposable cups", "Corona long neck 330ml": "beer bottle lime", "Creme dental 90g": "toothpaste", "Curativos (10 un.)": "adhesive bandage", "Desodorante aerosol": "deodorant spray", "Detergente 500ml": "dish soap bottle", "Energético 250ml": "energy drink can", "Escova de dentes": "toothbrush", "Feijoada completa (sábado)": "feijoada", "Feijão carioca 1kg": "beans", "Fio dental 50m": "dental floss", "Fralda tamanho M (30 un.)": "baby diapers", "Gelo em cubos 5kg": "ice cubes", "Gin Tanqueray 750ml": "gin bottle", "Heineken long neck 330ml": "green beer bottle", "Hidratante corporal": "body lotion", "Isotônico 500ml": "sports drink bottle", "Leite integral 1L": "milk carton", "Lenço umedecido (50 un.)": "baby wipes", "Marmita G": "brazilian lunch plate rice beans", "Marmita M": "rice beans chicken plate", "Marmita P": "lunch box rice beans", "Milkshake 400ml": "milkshake", "Nuggets (10 un.)": "chicken nuggets", "Onion rings": "onion rings", "Original 600ml": "beer bottle", "Osso mastigável": "dog bone treat", "Ovos (12 un.)": "eggs carton", "Papel higiênico (12 rolos)": "toilet paper rolls", "Parmegiana com arroz e fritas": "chicken parmigiana", "Petisco bifinho 65g": "dog treats", "Pizza Broto (4 fatias)": "small pizza", "Pizza Grande (8 fatias)": "pizza", "Pomada para assaduras": "baby cream", "Pote de sorvete 1,5L": "ice cream tub", "Preservativo (3 un.)": "pharmacy shelf", "Protetor solar FPS 50": "sunscreen", "Pudim de leite": "flan caramel pudding", "Pão de forma": "sliced bread", "Ração cães adultos 15kg": "dog food", "Ração cães filhotes 3kg": "puppy eating", "Ração gatos adultos 10kg": "cat food", "Refrigerante 2L": "soda bottle", "Refrigerante lata 350ml": "soda can", "Sabonete em barra": "bar soap", "Sabão em pó 1kg": "laundry detergent", "Sachê para gatos 85g": "cat eating wet food", "Shampoo 350ml": "shampoo bottle", "Shampoo pet 500ml": "dog bath", "Skol lata 350ml": "beer can ice", "Smash Duplo": "smash burger", "Stella Artois long neck 330ml": "beer glass bottle", "Strogonoff de frango": "chicken stroganoff", "Suco natural 500ml": "orange juice", "Tapete higiênico (30 un.)": "puppy pad", "Termômetro digital": "digital thermometer", "Vinho tinto seco 750ml": "red wine bottle", "Vinho tinto suave 750ml": "red wine glass", "Vodka Smirnoff 998ml": "vodka bottle", "Whiskey Jack Daniel's 1L": "whiskey bottle", "Whisky Red Label 1L": "whisky glass", "X-Bacon": "bacon burger", "X-Burger": "cheeseburger", "X-Egg": "burger with egg", "X-Salada": "burger lettuce tomato", "X-Tudo": "loaded burger", "Água mineral 1,5L": "water bottle", "Água mineral 500ml": "mineral water bottle", "Água sem gás 500ml": "water bottle small", "Óleo de soja 900ml": "cooking oil bottle", "Álcool em gel 70% 500ml": "hand sanitizer" };

// Capa e logo de cada ramo (busca no Unsplash)
export const BUSCA_RAMO = {
  pizzaria: { capa: 'pizzeria wood oven', logo: 'pizza top view' },
  hamburgueria: { capa: 'burger restaurant', logo: 'burger close up' },
  adega: { capa: 'bar drinks shelf', logo: 'beer glass' },
  acai: { capa: 'acai bowls table', logo: 'acai bowl top view' },
  marmitaria: { capa: 'home cooked food table', logo: 'rice and beans' },
  petshop: { capa: 'pet shop dog', logo: 'happy dog' },
  mercadinho: { capa: 'grocery store aisle', logo: 'grocery basket' },
  farmacia: { capa: 'pharmacy store', logo: 'pharmacy cross' },
  roupas: { capa: 'clothing store rack', logo: 'folded t-shirts' },
  calcados: { capa: 'shoe store shelf', logo: 'sneakers' }
};

// Todas as buscas necessárias (sem repetir)
export function buscasDosModelos() {
  const termos = new Set(Object.values(BUSCA_FOTO));
  Object.values(BUSCA_RAMO).forEach(r => { termos.add(r.capa); termos.add(r.logo); });
  return [...termos];
}

// Modelo → formato do cardápio (categorias + produtos com IDs novos)
function montarDoModelo(m) {
  const cats = m.categorias.map(nome => ({ id: novoId('c'), nome }));
  const idDe = (nome) => cats.find(c => c.nome === nome).id;
  const produtos = m.itens.map(i => {
    const p = { id: novoId('p'), categoriaId: idDe(i.cat), nome: i.nome, descricao: i.descricao || '', precoCentavos: r$(i.preco) };
    if (i.grupos) p.grupos = JSON.parse(JSON.stringify(i.grupos));
    return p;
  });
  return { categorias: cats, produtos };
}

// ---- Planilha CSV: categoria;produto;descricao;preco;foto ----
const MODELO_CSV = 'categoria;produto;descricao;preco;foto\nPizzas;Pizza de Calabresa;Molho, mussarela e calabresa;45,90;\nBebidas;Refrigerante 2L;Coca-Cola ou Guaraná;12,00;\n';

function lerLinhasCsv(texto) {
  const linhas = String(texto).replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  if (!linhas.length) return { sep: ';', linhas: [] };
  const sep = (linhas[0].match(/;/g) || []).length >= (linhas[0].match(/,/g) || []).length ? ';' : ',';
  const quebrar = (linha) => {
    const campos = []; let atual = ''; let aspas = false;
    for (let i = 0; i < linha.length; i++) {
      const c = linha[i];
      if (c === '"') { if (aspas && linha[i + 1] === '"') { atual += '"'; i++; } else aspas = !aspas; }
      else if (c === sep && !aspas) { campos.push(atual); atual = ''; }
      else atual += c;
    }
    campos.push(atual);
    return campos.map(x => x.trim());
  };
  return { sep, linhas: linhas.map(quebrar) };
}
const precoDoTexto = (t) => {
  let s = String(t || '').replace(/R\$|\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};

function montarDoCsv(texto) {
  const { linhas } = lerLinhasCsv(texto);
  if (linhas.length < 2) return { erro: 'A planilha está vazia. Use o modelo (primeira linha com os títulos).' };
  const cab = linhas[0].map(h => h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  const col = (...nomes) => cab.findIndex(h => nomes.includes(h));
  const iCat = col('categoria'), iNome = col('produto', 'nome', 'item'), iDesc = col('descricao'), iPreco = col('preco', 'valor'), iFoto = col('foto', 'imagem', 'imagemurl');
  if (iNome < 0 || iPreco < 0) return { erro: 'A planilha precisa das colunas "produto" e "preco". Baixe o modelo para ver o formato.' };
  const cats = []; const produtos = []; const problemas = [];
  linhas.slice(1, 301).forEach((l, k) => {
    const nome = (l[iNome] || '').slice(0, 80);
    const preco = precoDoTexto(l[iPreco]);
    if (!nome) return;
    if (preco === null) { problemas.push(`linha ${k + 2} (${nome}): preço inválido`); return; }
    const nomeCat = ((iCat >= 0 && l[iCat]) || 'Outros').slice(0, 40);
    let cat = cats.find(c => c.nome.toLowerCase() === nomeCat.toLowerCase());
    if (!cat) { cat = { id: novoId('c'), nome: nomeCat }; cats.push(cat); }
    const p = { id: novoId('p'), categoriaId: cat.id, nome, descricao: ((iDesc >= 0 && l[iDesc]) || '').slice(0, 300), precoCentavos: preco };
    const foto = iFoto >= 0 ? (l[iFoto] || '') : '';
    if (/^https:\/\/\S+$/i.test(foto)) p.imagemUrl = foto;
    produtos.push(p);
  });
  if (!produtos.length) return { erro: 'Nenhum produto válido encontrado.', problemas };
  return { categorias: cats, produtos, problemas };
}

// ---- Texto colado de outra plataforma (MenuDino, iFood, Anota AI, Goomer, WhatsApp...) ----
// Lê o texto copiado da página do cardápio: linha sem preço = categoria, nome ou descrição; linha com preço fecha o produto.
// Tudo acontece no aparelho do dono; nada é enviado a outro site. O dono corrige na prévia antes de importar.
const PRECO_RE = /(?:R\$\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)|(?<![\w.,])(\d{1,3}(?:\.\d{3})*,\d{2}|\d+\.\d{2})(?![\w.,]))/gi;
const RUIDO_RE = /^(?:\+|-|–|—|•|·|\*|adicionar|adicionar ao carrinho|comprar|pedir|ver mais|ver tudo|ver item|mostrar mais|mais pedidos|os mais pedidos|destaques?|populares?|popular|novo|novidade|promo(?:ção|cao)?|oferta|esgotado|indispon[ií]vel|item indispon[ií]vel|dispon[ií]vel|fechado|aberto agora|selecione|escolha|personalizar|ver sacola|sacola|carrinho|início|inicio|buscar|pesquisar|filtrar|card[aá]pio|menu|entrar|login|favoritar|compartilhar|\d+\s*(?:itens?|produtos?)|serve\s+\d+(?:\s*a\s*\d+)?\s+pessoas?|-?\s*\d{1,2}\s*%(?:\s*off)?|\d[,.]\d\s*(?:\(\d+\))?|\d+\s*min(?:utos)?(?:\s*-\s*\d+\s*min(?:utos)?)?|grátis|gratis|entrega gr[aá]tis)$/i;
const limparLinha = (l) => String(l).replace(/[\u200b\u00a0\t]/g, ' ').replace(/^[\s*_~=#>|-]+|[\s*_~=#|]+$/g, '').replace(/\s{2,}/g, ' ').trim();
const valorDe = (m) => precoDoTexto((m[1] || m[2] || '').trim());
const nomeCategoria = (t) => t.replace(/:$/, '').replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '').trim().slice(0, 40);
const semAcento = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const NOMES_CATEGORIA = /^(pizzas?|bebidas?|lanches?|sobremesas?|porcoes|porcao|entradas?|pratos?|combos?|doces?|salgados?|acai|acais|burgers?|hamburgueres|hamburguers?|massas?|saladas?|sucos?|cervejas?|drinks?|vinhos?|destilados|promocoes|promocao|executivos?|marmitas?|marmitex|espetinhos?|petiscos?|sanduiches?|esfihas?|esfirras?|pasteis|pasteis|tapiocas?|cafes?|cafe da manha|bolos?|sorvetes?|kids|infantil|refrigerantes?|aguas?|calzones?|bordas?|adicionais|acompanhamentos?|guarnicoes|carnes?|frango|peixes?|frutos do mar|sushis?|temakis?|hot rolls?|yakisoba|lanches|grelhados|fit|veganos?|vegetarianos?|bebidas alcoolicas|cervejas artesanais|especiais|tradicionais|premium|mais vendidos)\b/;
// Quanto a linha parece descrição (2 ou mais = parece)
const notaDescricao = (t) => {
  let n = 0;
  if (/[,;]/.test(t)) n += 2;
  if (/^[a-zà-ú(]/.test(t)) n += 2;
  if (/^(acompanha|com|cont[eé]m|feit[oa]|recheio|recheada|recheado|molho|p[aã]o|massa|por[cç][aã]o|serve|mix|base|\d+\s*(?:x|un|g|ml|fatias|peda[cç]os|unidades)?)(?=[\s,.:]|$)/i.test(t)) n += 2;
  if (t.length > 30) n += 1;
  if (/\.$/.test(t)) n += 1;
  if (/\s(e|com|de|ao|à|no|na)\s/i.test(t) && t.split(/\s+/).length >= 3) n += 1;
  return n;
};
const pareceDescricao = (t) => notaDescricao(t) >= 2;
// Quanto a linha parece título de categoria (3 ou mais = parece)
const notaCategoria = (t) => {
  let n = 0;
  const limpo = semAcento(nomeCategoria(t)); const palavras = limpo.split(/\s+/);
  const exato = new RegExp(NOMES_CATEGORIA.source.replace(/\\b$/, '$')).test(limpo);
  if (exato || (NOMES_CATEGORIA.test(limpo) && palavras.length <= 3 && /s$/.test(palavras[0]))) n += 3;
  if (/:$/.test(t) || (t === t.toUpperCase() && /[A-ZÀ-Ú]{3}/.test(t)) || /^\p{Extended_Pictographic}/u.test(t)) n += 3;
  if (t.split(/\s+/).length <= 3) n += 1;
  if (/\d/.test(t)) n -= 2;
  return n;
};
const pareceCategoria = (t) => /:$/.test(t) || (t === t.toUpperCase() && /[A-ZÀ-Ú]{3}/.test(t)) || /^\p{Extended_Pictographic}/u.test(t);
// Duas linhas antes do preço: [categoria, nome] ou [nome, descrição]?
const eCategoriaENome = (a, b) => {
  const d = notaDescricao(b), c = notaCategoria(a);
  if (d >= 2 && c < 3) return false;
  if (c >= 3) return d < 3 || c >= 6;
  if (d >= 2) return false;
  return b.split(/\s+/).length < 4;
};

export function montarDoTexto(texto) {
  const bruto = String(texto || '').replace(/^\uFEFF/, '');
  if (bruto.length > 100 * 1024) return { erro: 'Texto grande demais (máximo 100 KB). Cole uma parte do cardápio de cada vez.' };
  const linhas = bruto.split(/\r?\n/).map(limparLinha).filter(Boolean);
  if (!linhas.length) return { erro: 'Cole o texto do cardápio na caixa.' };
  const cats = []; const produtos = []; const problemas = []; const avisos = [];
  let catAtual = null; let pendentes = []; let ultimo = null; let descDoUltimo = true; let ultimoFoiPreco = false;
  const categoria = (nome) => {
    const n = nomeCategoria(nome) || 'Outros';
    let c = cats.find(x => x.nome.toLowerCase() === n.toLowerCase());
    if (!c) { c = { id: novoId('c'), nome: n }; cats.push(c); }
    catAtual = c;
  };
  const criar = (nome, descricao, precos, linhaPreco) => {
    nome = nome.replace(/[\s.…:–-]+$/, '').trim().slice(0, 80);
    if (!nome) return;
    if (produtos.length >= 300) { if (!problemas.includes('Mais de 300 produtos: o resto ficou de fora')) problemas.push('Mais de 300 produtos: o resto ficou de fora'); return; }
    if (!catAtual) categoria('Cardápio');
    const validos = precos.filter(v => v !== null);
    const preco = validos.length ? Math.min(...validos) : 0;
    const p = { id: novoId('p'), categoriaId: catAtual.id, nome, descricao: (descricao || '').slice(0, 300), precoCentavos: preco };
    // Mesmo produto duas vezes (ex.: "Destaques" do iFood repete itens): fica o da categoria de verdade, que vem depois
    const repetido = produtos.findIndex(x => x.nome.toLowerCase() === nome.toLowerCase() && x.precoCentavos === preco);
    if (repetido >= 0) { if (!p.descricao) p.descricao = produtos[repetido].descricao; produtos.splice(repetido, 1); avisos.push(`${nome}: aparecia 2 vezes, ficou 1`); }
    if (new Set(validos).size > 1) avisos.push(`${nome}: ${validos.length} preços no texto (tamanhos?), usei o menor (${formatarCentavos(preco)})`);
    if (/a partir de/i.test(linhaPreco || '')) avisos.push(`${nome}: preço "a partir de", confira as opções depois`);
    produtos.push(p); ultimo = p;
  };
  // Resolve as linhas sem preço que vieram antes de um preço sozinho na linha
  const fecharComPreco = (precos, linhaPreco) => {
    let ts = pendentes; pendentes = [];
    if (!ts.length) {
      // Preço logo depois de outro preço: é o preço antigo/riscado (promoção) do mesmo produto
      if (ultimo && ultimoFoiPreco) {
        const validos = precos.filter(v => v !== null && v !== ultimo.precoCentavos);
        if (validos.length) { const menor = Math.min(ultimo.precoCentavos, ...validos); avisos.push(`${ultimo.nome}: 2 preços no texto, usei o menor (${formatarCentavos(menor)})`); ultimo.precoCentavos = menor; }
      } else problemas.push(`preço sem nome: ${linhaPreco}`);
      return;
    }
    let nome, desc = '';
    const n = ts.length;
    if (n === 2 && !eCategoriaENome(ts[0], ts[1])) { nome = ts[0]; desc = ts[1]; ts = []; }
    else if (n >= 3 && pareceDescricao(ts[n - 1]) && !pareceDescricao(ts[n - 2])) { desc = ts[n - 1]; nome = ts[n - 2]; ts = ts.slice(0, -2); }
    else if (n >= 3 && pareceDescricao(ts[n - 1]) && pareceDescricao(ts[n - 2])) { desc = ts[n - 2] + ' ' + ts[n - 1]; nome = ts[n - 3]; ts = ts.slice(0, -3); }
    else { nome = ts[n - 1]; ts = ts.slice(0, -1); }
    if (ts.length) categoria(ts[ts.length - 1]);
    criar(nome, desc, precos, linhaPreco);
    descDoUltimo = true; ultimoFoiPreco = true;
  };
  // Linha "Nome ..... R$ 10,00": as pendentes viram descrição do anterior (se parecem) e/ou categoria
  const fecharNaLinha = (nome, precos, linha) => {
    let ts = pendentes; pendentes = [];
    if (ultimo && !descDoUltimo && ts.length && pareceDescricao(ts[0]) && !pareceCategoria(ts[0])) { ultimo.descricao = ts.shift().slice(0, 300); }
    if (ts.length) categoria(ts[ts.length - 1]);
    let desc = '';
    const m = nome.match(/^(.{2,80}?)\s+[-–—:|]\s+(.{6,})$/);
    if (m && pareceDescricao(m[2])) { nome = m[1]; desc = m[2]; }
    criar(nome, desc, precos, linha);
    descDoUltimo = Boolean(desc); ultimoFoiPreco = true;
  };
  for (const l of linhas) {
    if (RUIDO_RE.test(l)) continue;
    const ms = [...l.matchAll(PRECO_RE)];
    if (!ms.length) {
      if (pareceCategoria(l) && pendentes.length && !(ultimo && !descDoUltimo && pendentes.length === 1 && pareceDescricao(pendentes[0]))) {
        // nova categoria clara: o que estava pendente sem preço era título solto
        problemas.push(`sem preço: ${pendentes.join(' / ').slice(0, 60)}`); pendentes = [];
      }
      if (pareceCategoria(l) && !pendentes.length) { descDoUltimo = true; ultimoFoiPreco = false; categoria(l); continue; }
      pendentes.push(l); ultimoFoiPreco = false;
      continue;
    }
    const antes = l.slice(0, ms[0].index).replace(/\b(a partir de|por|de|apenas|só|so)\s*$/i, '').replace(/[\s.…:–—|-]+$/, '').trim();
    const precos = ms.map(valorDe);
    if (antes.length >= 2 && /[a-zà-ú]/i.test(antes)) fecharNaLinha(antes, precos, l);
    else fecharComPreco(precos, l);
  }
  if (pendentes.length) {
    if (ultimo && !descDoUltimo && pendentes.length === 1 && pareceDescricao(pendentes[0])) ultimo.descricao = pendentes[0].slice(0, 300);
    else problemas.push(`sem preço no fim: ${pendentes.join(' / ').slice(0, 60)}`);
  }
  // Categoria que ficou sem produto (título que não era categoria) sai da lista
  const usadas = new Set(produtos.map(p => p.categoriaId));
  const categorias = cats.filter(c => usadas.has(c.id));
  if (!produtos.length) return { erro: 'Não achei produtos com preço nesse texto. Confira se copiou os preços junto (ex.: R$ 25,90).', problemas };
  return { categorias, produtos, problemas, avisos: [...new Set(avisos)] };
}

export function abrirImportarCardapio() {
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.innerHTML = `
    <div class="card gc-form cfg-janela imp2-janela">
      ${cabecalhoCfg('📥', 'Importar cardápio', 'Comece em 1 minuto. Depois é só ajustar preços e fotos em "Produtos e preços".')}
      <div class="cfg-rolagem">
        <section class="imp2-passo">
          <h4><i>1</i>Escolha um modelo pronto</h4>
          <div class="imp-modelos imp2-modelos">
            ${Object.entries(MODELOS).sort(([, a], [, b]) => (b.layout === (AppState.lojaDados.layoutVitrine || 'gastronomia')) - (a.layout === (AppState.lojaDados.layoutVitrine || 'gastronomia'))).map(([k, m]) => { const [ic, ...resto] = m.nome.split(' '); return `<button type="button" class="imp-modelo" data-modelo="${k}"><em>${ic}</em><strong>${resto.join(' ')}</strong><span>${m.itens.length} itens${m.layout === 'varejo' ? ' · varejo' : ''}</span></button>`; }).join('')}
          </div>
        </section>
        <section class="imp2-passo">
          <h4><i>2</i>Ou envie uma planilha</h4>
          <p class="gc-dica">Monte no Excel ou Google Planilhas e salve como CSV. Colunas: <code>categoria;produto;descricao;preco;foto</code>.</p>
          <div class="imp2-botoes">
            <button type="button" class="btn-outline-sm" id="imp-baixar">⬇ Planilha modelo</button>
            <label class="btn-outline-sm">📄 Escolher arquivo<input type="file" id="imp-arquivo" accept=".csv,text/csv" hidden /></label>
          </div>
        </section>
        <section class="imp2-passo">
          <h4><i>3</i>Ou cole o texto do cardápio</h4>
          <p class="gc-dica">Tem o cardápio no MenuDino, iFood, Anota AI, Goomer ou no WhatsApp? Abra a página do cardápio, selecione tudo, copie e cole aqui. Eu separo categoria, nome, descrição e preço, e você confere antes de importar.</p>
          <textarea id="imp-texto" class="imp3-texto" rows="6" maxlength="102400" placeholder="Pizzas&#10;Calabresa&#10;Molho, mussarela e calabresa&#10;R$ 45,90"></textarea>
          <button type="button" class="btn-outline-sm imp3-ler" id="imp-ler-texto">🔎 Ler o texto</button>
        </section>
        <section id="imp-previa" class="imp2-passo imp-previa hidden"></section>
      </div>
      <div class="cfg-barra">
        <small id="imp-resumo" class="imp2-resumo">Escolha um modelo, uma planilha ou cole o texto</small>
        <button class="btn-primary" type="button" id="imp-confirmar" disabled>✅ Importar agora</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();
  const previa = overlay.querySelector('#imp-previa');
  const btnImportar = overlay.querySelector('#imp-confirmar');
  btnImportar.onclick = () => { if (escolhido) importar(); };
  let escolhido = null; // { categorias, produtos, layout, origem }

  const precoEditavel = (c) => (c / 100).toFixed(2).replace('.', ',');
  // Prévia que dá para corrigir (texto colado): nome, preço, descrição, categoria e tirar item
  const listaEditavel = () => {
    const opcoesCat = (sel) => escolhido.categorias.map(c => `<option value="${esc(c.id)}"${c.id === sel ? ' selected' : ''}>${esc(c.nome)}</option>`).join('');
    return `<p class="gc-dica">Corrija o que eu li errado. Mude a categoria de um item no seletor, ou toque em ✕ para tirar.</p>
      <div class="imp3-lista">${escolhido.categorias.map(c => `
        <div class="imp3-cat" data-cat="${esc(c.id)}">
          <input class="imp3-catnome" value="${esc(c.nome)}" maxlength="40" aria-label="Nome da categoria" />
          ${escolhido.produtos.filter(p => p.categoriaId === c.id).map(p => `
          <div class="imp3-item" data-p="${esc(p.id)}">
            <input class="imp3-nome" value="${esc(p.nome)}" maxlength="80" aria-label="Nome do produto" />
            <input class="imp3-preco" value="${esc(precoEditavel(p.precoCentavos))}" inputmode="decimal" aria-label="Preço de ${esc(p.nome)}" />
            <button type="button" class="imp3-tirar" aria-label="Tirar ${esc(p.nome)}">✕</button>
            <input class="imp3-desc" value="${esc(p.descricao || '')}" maxlength="300" placeholder="Descrição (opcional)" aria-label="Descrição de ${esc(p.nome)}" />
            <select class="imp3-mover" aria-label="Categoria de ${esc(p.nome)}">${opcoesCat(c.id)}</select>
          </div>`).join('')}
        </div>`).join('')}
      </div>`;
  };
  // Lê o que o dono corrigiu na prévia. Devolve texto de erro ou null.
  const lerCorrecoes = () => {
    const nomes = {};
    previa.querySelectorAll('.imp3-cat').forEach(el => { nomes[el.dataset.cat] = (el.querySelector('.imp3-catnome').value.trim() || 'Outros').slice(0, 40); });
    const produtos = [];
    for (const el of previa.querySelectorAll('.imp3-item')) {
      const nome = el.querySelector('.imp3-nome').value.trim().slice(0, 80);
      const preco = precoDoTexto(el.querySelector('.imp3-preco').value);
      if (!nome) { el.querySelector('.imp3-nome').focus(); return 'Um produto ficou sem nome. Escreva o nome ou toque em ✕ para tirar.'; }
      if (preco === null) { el.querySelector('.imp3-preco').focus(); return `Preço inválido em "${nome}". Use o formato 25,90.`; }
      const antigo = escolhido.produtos.find(p => p.id === el.dataset.p) || {};
      produtos.push({ ...antigo, nome, precoCentavos: preco, descricao: el.querySelector('.imp3-desc').value.trim().slice(0, 300), categoriaId: el.querySelector('.imp3-mover').value });
    }
    if (!produtos.length) return 'Nenhum produto para importar.';
    const usadas = new Set(produtos.map(p => p.categoriaId));
    // Duas categorias com o mesmo nome viram uma só
    const categorias = []; const troca = {};
    escolhido.categorias.filter(c => usadas.has(c.id)).forEach(c => {
      const nome = nomes[c.id] || c.nome;
      const igual = categorias.find(x => x.nome.toLowerCase() === nome.toLowerCase());
      if (igual) troca[c.id] = igual.id; else { categorias.push({ ...c, nome }); troca[c.id] = c.id; }
    });
    escolhido.categorias = categorias;
    escolhido.produtos = produtos.map(p => ({ ...p, categoriaId: troca[p.categoriaId] }));
    return null;
  };
  const resumoEditavel = () => {
    const n = previa.querySelectorAll('.imp3-item').length;
    const t = previa.querySelector('.imp3-total'); if (t) t.textContent = `${escolhido.origem}: ${n} produtos`;
    overlay.querySelector('#imp-resumo').textContent = `${escolhido.origem} · ${n} itens`;
    btnImportar.disabled = n === 0;
  };

  const mostrarPrevia = () => {
    const porCat = escolhido.categorias.map(c => ({ c, n: escolhido.produtos.filter(p => p.categoriaId === c.id).length }));
    previa.classList.remove('hidden');
    previa.innerHTML = `
      <h4><i>4</i>Confira e escolha como importar</h4>
      <strong class="imp3-total">${esc(escolhido.origem)}: ${escolhido.produtos.length} produtos</strong>
      ${escolhido.editavel ? listaEditavel() : `<ul>${porCat.map(x => `<li>${esc(x.c.nome)} — ${x.n}</li>`).join('')}</ul>`}
      ${escolhido.avisos && escolhido.avisos.length ? `<p class="gc-dica imp3-avisos">Confira: ${esc(escolhido.avisos.slice(0, 8).join('; '))}${escolhido.avisos.length > 8 ? '…' : ''}</p>` : ''}
      ${escolhido.problemas && escolhido.problemas.length ? `<p class="gc-dica" style="color:var(--danger);">Ignorados: ${esc(escolhido.problemas.slice(0, 5).join('; '))}${escolhido.problemas.length > 5 ? '…' : ''}</p>` : ''}
      ${escolhido.editavel ? '' : `<p class="gc-dica">Exemplo: ${esc(escolhido.produtos[0].nome)} — ${escolhido.produtos[0].precoCentavos ? formatarCentavos(escolhido.produtos[0].precoCentavos) : 'preço pelas opções'}</p>`}
      <div class="cfg-opcoes coluna" role="radiogroup" aria-label="Como importar">
        <label class="cfg-opcao imp2-ok"><input type="radio" name="imp-modo" value="adicionar" checked /><span><b>Adicionar ao cardápio atual</b><small>Mantém o que você já tem</small></span></label>
        <label class="cfg-opcao imp2-perigo"><input type="radio" name="imp-modo" value="substituir" /><span><b>Substituir o cardápio atual</b><small>⚠️ Apaga o que existe hoje</small></span></label>
      </div>
      ${escolhido.layout ? `<label class="gc-check imp2-layout"><input type="checkbox" id="imp-layout" checked /> Usar o visual ${escolhido.layout === 'varejo' ? '"Varejo" (grade em 2 colunas)' : '"Gastronomia" (lista com foto)'}</label>` : ''}`;
    btnImportar.disabled = false;
    overlay.querySelector('#imp-resumo').textContent = `${escolhido.origem.replace(/^Modelo /, '')} · ${escolhido.produtos.length} itens`;
    if (escolhido.editavel) {
      previa.querySelectorAll('.imp3-tirar').forEach(b => { b.onclick = () => { b.closest('.imp3-item').remove(); resumoEditavel(); }; });
      // Nome da categoria mudou: atualiza o seletor dos itens
      previa.querySelectorAll('.imp3-catnome').forEach(inp => { inp.oninput = () => { const id = inp.closest('.imp3-cat').dataset.cat; previa.querySelectorAll('.imp3-mover option').forEach(o => { if (o.value === id) o.textContent = inp.value.trim() || 'Outros'; }); }; });
    }
    previa.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  overlay.querySelectorAll('[data-modelo]').forEach(b => {
    b.onclick = () => {
      const m = MODELOS[b.dataset.modelo];
      overlay.querySelectorAll('[data-modelo]').forEach(x => x.classList.toggle('ativo', x === b));
      escolhido = { ...montarDoModelo(m), layout: m.layout, origem: `Modelo ${m.nome.replace(/^\S+\s/, '')}` };
      mostrarPrevia();
    };
  });
  overlay.querySelector('#imp-baixar').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF' + MODELO_CSV], { type: 'text/csv;charset=utf-8' }));
    a.download = 'modelo-cardapio.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  overlay.querySelector('#imp-arquivo').onchange = async (e) => {
    const arq = e.target.files && e.target.files[0];
    if (!arq) return;
    if (arq.size > 500 * 1024) { showToast('Planilha grande demais (máximo 500 KB).'); return; }
    const r = montarDoCsv(await arq.text());
    if (r.erro) { showToast(r.erro, 6000); return; }
    overlay.querySelectorAll('[data-modelo]').forEach(x => x.classList.remove('ativo'));
    escolhido = { ...r, layout: null, origem: `Planilha "${arq.name}"` };
    mostrarPrevia();
  };

  overlay.querySelector('#imp-ler-texto').onclick = () => {
    const r = montarDoTexto(overlay.querySelector('#imp-texto').value);
    if (r.erro) { showToast(r.erro, 6000); return; }
    overlay.querySelectorAll('[data-modelo]').forEach(x => x.classList.remove('ativo'));
    escolhido = { ...r, layout: null, origem: 'Texto colado', editavel: true };
    mostrarPrevia();
  };

  async function importar() {
    if (escolhido.editavel) { const erro = lerCorrecoes(); if (erro) { showToast(erro, 6000); return; } }
    const modo = previa.querySelector('input[name="imp-modo"]:checked').value;
    if (modo === 'substituir' && !confirm('Substituir o cardápio atual? Os produtos que existem hoje serão apagados.')) return;
    const btn = btnImportar;
    btn.disabled = true; btn.textContent = 'Importando...';
    try {
      const ref = doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo');
      let base = { categorias: [], produtos: [] };
      if (modo === 'adicionar') {
        const snap = await getDoc(ref);
        if (snap.exists()) base = { categorias: snap.data().categorias || [], produtos: (snap.data().produtos || []).filter(p => !p.excluido) };
      }
      // Categoria com o mesmo nome é reaproveitada (não duplica)
      const categorias = [...base.categorias];
      const trocaId = {};
      escolhido.categorias.forEach(c => {
        const existe = categorias.find(x => x.nome.toLowerCase() === c.nome.toLowerCase());
        if (existe) trocaId[c.id] = existe.id; else { categorias.push(c); trocaId[c.id] = c.id; }
      });
      const produtos = [...base.produtos, ...escolhido.produtos.map(p => ({ ...p, categoriaId: trocaId[p.categoriaId] }))];
      if (produtos.length > 600) throw new Error('O cardápio passaria de 600 produtos. Importe menos itens.');
      await setDoc(ref, { categorias, produtos, atualizadoEm: serverTimestamp() });
      const usarLayout = escolhido.layout && previa.querySelector('#imp-layout')?.checked;
      if (usarLayout) {
        await updateDoc(doc(db, 'lojas', AppState.lojaId), { layoutVitrine: escolhido.layout });
        AppState.lojaDados.layoutVitrine = escolhido.layout;
      }
      overlay.remove();
      showToast(`✅ ${escolhido.produtos.length} produtos importados! Ajuste preços e fotos em "⚙ Configurações → Produtos e preços".`, 6000);
    } catch (err) {
      console.error(err);
      showToast(err.code === 'permission-denied' ? 'Só o dono pode importar o cardápio.' : (err.message || 'Erro ao importar.'), 6000);
      btn.disabled = false; btn.textContent = '✅ Importar agora';
    }
  }
}
