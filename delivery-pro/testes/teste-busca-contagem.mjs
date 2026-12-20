// Teste: o número ao lado da categoria acompanha a busca da vitrine. Rodar: node testes/teste-busca-contagem.mjs js/vitrine.js (precisa do jsdom)
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
const src = readFileSync(process.argv[2], 'utf8');
const i = src.indexOf('  busca.oninput = (e) => {'); const j = src.indexOf('\n  };', i);
const corpo = src.slice(i, j + 5);
const dom = new JSDOM(`<div id="abas"><button data-alvo="sec-c1"></button><button data-alvo="sec-c2"></button></div><div id="c">
<section class="vt-secao" id="sec-c1"><h2>Pizzas <small class="vt2-cont">3</small></h2><button data-busca="calabresa"></button><button data-busca="mussarela"></button><button data-busca="calabresa especial"></button></section>
<section class="vt-secao" id="sec-c2"><h2>Bebidas <small class="vt2-cont">2</small></h2><button data-busca="coca"></button><button data-busca="guarana"></button></section>
<div id="vt-vazio"><p id="vt-vazio-texto"></p></div></div><input id="b"><button id="l"></button>`);
const { document, Event } = dom.window;
const f = new Function('document', 'container', 'abas', 'busca', 'btnLimpar', 'semAcento', 'grudada', 'subirBarra', 'Event', 'marcarPonta', corpo + '\nreturn busca;');
const busca = f(document, document.getElementById('c'), document.getElementById('abas'), document.getElementById('b'), document.getElementById('l'), s => s.toLowerCase(), () => false, () => {}, Event, () => {});
const conts = () => [...document.querySelectorAll('.vt2-cont')].map(x => x.textContent).join(',');
busca.value = 'calabresa'; busca.oninput({ target: busca }); const a = conts();
busca.value = ''; busca.oninput({ target: busca }); const b = conts();
console.log('busca "calabresa":', a, '| sem busca:', b, a.startsWith('2') && b === '3,2' ? 'OK' : 'FALHOU');
