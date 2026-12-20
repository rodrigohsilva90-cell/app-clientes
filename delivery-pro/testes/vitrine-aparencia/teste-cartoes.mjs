// Cartões de produto da vitrine (aparência, 20/12/2026): roda o renderizarProdutos de verdade (js/vitrine.js) no jsdom.
// Como rodar (precisa do jsdom acessível): node testes/vitrine-aparencia/teste-cartoes.mjs [pasta delivery-pro]
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = readFileSync(join(RAIZ, 'js/vitrine.js'), 'utf8');
const fn = src.slice(src.indexOf('function renderizarProdutos('), src.indexOf('function abrirModalProduto('));
const semAcentoSrc = src.match(/const semAcento = .*\n/)[0];

function montar() {
  const dom = new JSDOM(`<!doctype html><body><div id="vt-barra-marco"></div>
<div class="vt-barra" id="vt-barra"><div class="vt-barra-linha"><button id="vt-todas" class="vt-todas hidden"></button><button id="vt-lupa-btn"></button><nav class="vt-abas" id="vt-abas"></nav></div>
<div class="vt-busca-caixa"><input id="vt-busca" class="vt-busca" type="search"><button id="vt-busca-limpar" class="hidden"></button></div></div>
<div id="lista-categorias"></div></body>`, { pretendToBeVisual: true, url: 'https://x.test/' });
  const w = dom.window;
  w.matchMedia = () => ({ matches: true });
  w.scrollTo = () => {};
  w.requestAnimationFrame = (f) => f();
  w.document.getElementById('vt-barra-marco').getBoundingClientRect = () => ({ top: 300 });
  const ctx = {
    document: w.document, window: w, Event: w.Event, setTimeout: (f) => f(), requestAnimationFrame: (f) => f(),
    esc: (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    ofertaDoDia: () => null, esgotadoAgora: (p) => Boolean(p.esgotado), semOpcaoParaPedir: () => false, opcaoPausada: (o) => !!(o && o.pausada),
    precoMinimo: () => 1000, formatarCentavos: (c) => `R$ ${(c / 100).toFixed(2)}`, AppState: { lojaDados: {} }, abrirModalProduto: () => {},
  };
  const run = new Function(...Object.keys(ctx), `${semAcentoSrc}\n${fn}\nreturn renderizarProdutos;`)(...Object.values(ctx));
  return { run, doc: w.document };
}

let ok = 0, total = 0;
const confere = (nome, cond) => { total++; if (cond) ok++; console.log(`${cond ? 'OK  ' : 'FALHOU'} ${nome}`); };
const FOTO = 'https://fotos.teste/a.webp';
const dados = {
  categorias: [{ id: 'c1', nome: 'Lanches' }, { id: 'c2', nome: 'Doces' }],
  produtos: [
    { id: 'p1', categoriaId: 'c1', nome: 'X-Burger', precoCentavos: 2200, imagemUrl: FOTO },
    { id: 'p2', categoriaId: 'c1', nome: 'X-Tudo', precoCentavos: 3500 },
    { id: 'p3', categoriaId: 'c1', nome: 'Batata', precoCentavos: 1500, esgotado: true },
    { id: 'p4', categoriaId: 'c2', nome: 'Brigadeiro gourmet', precoCentavos: 1800 },
  ],
};

// Cardápio de comida (padrão)
{
  const { run, doc } = montar();
  run(dados, 'gastronomia');
  const card = (id) => doc.querySelector(`[data-prod-id="${id}"]`);
  confere('com foto: mostra a foto e o + na foto', card('p1').querySelector('.vt-foto img') && card('p1').querySelector('.vt-foto .vt-mais') && !card('p1').classList.contains('vt2-sem-foto'));
  confere('sem foto: sem o quadrado vazio', card('p2').classList.contains('vt2-sem-foto') && !card('p2').querySelector('.vt-foto'));
  confere('sem foto: o + fica no cartão', Boolean(card('p2').querySelector('.vt-mais.vt2-mais-solto')));
  confere('sem foto e esgotado: sem +, preço diz Esgotado', !card('p3').querySelector('.vt-mais') && /Esgotado/.test(card('p3').querySelector('.vt-preco').textContent) && card('p3').disabled);
  confere('sem 🍽️ no cardápio de comida', !doc.getElementById('lista-categorias').textContent.includes('🍽️'));
  confere('nenhuma grade deitada (vt2-um) fora do varejo', !doc.querySelector('.vt2-um'));
  confere('busca continua com os textos do produto', card('p2').dataset.busca.includes('x-tudo'));
}
// Varejo
{
  const { run, doc } = montar();
  run(dados, 'varejo');
  const card = (id) => doc.querySelector(`[data-prod-id="${id}"]`);
  confere('varejo sem foto: letras do produto no lugar da foto', card('p4').querySelector('.vt-foto.sem-foto .vt2-iniciais')?.textContent === 'BG');
  confere('varejo sem foto: X-Tudo vira "X"', card('p2').querySelector('.vt2-iniciais')?.textContent === 'X');
  confere('varejo: categoria com 1 produto ganha vt2-um', doc.querySelector('#sec-c2 .vt-grade').classList.contains('vt2-um'));
  confere('varejo: categoria com 3 produtos não ganha vt2-um', !doc.querySelector('#sec-c1 .vt-grade').classList.contains('vt2-um'));
  confere('varejo: botão Adicionar continua', Boolean(card('p4').querySelector('.vt-add')));
  confere('varejo: nada de vt2-sem-foto (só no cardápio de comida)', !doc.querySelector('.vt2-sem-foto'));
}
// Nome com HTML não vira HTML nas letras
{
  const { run, doc } = montar();
  run({ categorias: [{ id: 'c', nome: 'A' }], produtos: [{ id: 'z', categoriaId: 'c', nome: '<img src=x onerror=1>', precoCentavos: 100 }] }, 'varejo');
  confere('letras do produto são escapadas', !doc.querySelector('.vt2-iniciais img'));
}
console.log(`${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
