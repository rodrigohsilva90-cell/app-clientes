// "Entregar em" da loja (bloco de js/vitrine.js de 20/12/2026) com uma página de mentira e o frete de verdade (js/frete.js).
// Rodar: node teste-tela.mjs ../../js/vitrine.js
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
const arq = process.argv[2];
const frete = await import(pathToFileURL(path.resolve(path.dirname(arq), 'frete.js')).href);
const src = fs.readFileSync(arq, 'utf8');
const ini = src.indexOf('// 📍 Endereços da conta Google (20/12/2026)');
const fim = src.indexOf('\n}\n', src.indexOf('async function carregarEnderecosDaConta(')) + 3;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const formatarCentavos = c => 'R$ ' + (c / 100).toFixed(2).replace('.', ',');
const guarda = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
globalThis.sessionStorage = guarda();
// Caixa "Entregar em" de mentira: guarda o HTML e acha os botões por atributo
const box = { innerHTML: '', classes: new Set(['hidden']), classList: { add: c => box.classes.add(c), remove: c => box.classes.delete(c), toggle: (c, on) => (on ? box.classes.add(c) : box.classes.delete(c)) },
  botoes: (attr) => [...box.innerHTML.matchAll(new RegExp(`${attr}(?:="([^"]*)")?`, 'g'))].map(m => m[1]) };
let lista = null, chamadas = [];
const ctx = {
  calcularFrete: frete.calcularFrete, coordsValidas: frete.coordsValidas, esc, formatarCentavos, APELIDOS: ['Casa', 'Trabalho', 'Outro'],
  AppState: { slug: 'loja-teste' }, ehAparelhoDaLoja: () => false, contaAtual: () => ({ uid: 'ana' }), showToast: () => {},
  enderecosConta: async (acao, extra) => { chamadas.push([acao, extra]); return lista; }
};
globalThis.document = { getElementById: id => (id === 'vt-entregar-em' ? Object.assign(box, { querySelector: () => ({ onclick: null, classList: { toggle() {} } }), querySelectorAll: () => [] }) : null) };
const f = new Function(...Object.keys(ctx), 'let rascunho = null;\n' + src.slice(ini, fim) + '\nreturn { mesclarEnderecos, enderecoEscolhidoDaConta, entregaNoEndereco, desenharEntregarEm, carregarEnderecosDaConta, marcarTemporario, set: (l) => { enderecosDaConta = l; } };')(...Object.values(ctx));
let ok = 0, falhas = 0;
const c = (n, cond, x = '') => { if (cond) { ok++; console.log('✔', n); } else { falhas++; console.log('✘', n, x); } };

const loja = { frete: { modo: 'fixo', fixoCentavos: 700, raioMaxKm: 5 }, localizacao: { lat: -23.55, lng: -46.63 } };
const perto = { apelido: 'Casa', campos: { rua: 'Rua A', bairro: 'Centro' }, endereco: 'Rua A, 10 - Centro', destino: { lat: -23.551, lng: -46.631 }, principal: true };
const longe = { apelido: 'Trabalho', campos: { rua: 'Rua B', bairro: 'Longe' }, endereco: 'Rua B, 20 - Longe <b>', destino: { lat: -23.80, lng: -46.90 }, principal: false };
const semPino = { apelido: 'Outro', campos: { rua: 'Rua C' }, endereco: 'Rua C', destino: null, principal: false };

let e = f.entregaNoEndereco(loja, perto);
c('perto: mostra o valor da entrega desta loja', e.ok && /Entrega <strong>R\$ 7,00/.test(e.html), e.html);
e = f.entregaNoEndereco(loja, longe);
c('longe: fora da área, com retirada', !e.ok && /Fora da área de entrega desta loja/.test(e.html) && /retirar na loja/.test(e.html), e.html);
e = f.entregaNoEndereco(loja, semPino);
c('sem pino: calcula ao finalizar', e.ok && /ao finalizar/.test(e.html), e.html);
e = f.entregaNoEndereco({ ...loja, frete: { modo: 'bairro', bairros: [{ nome: 'Centro', centavos: 500 }] } }, { ...longe, destino: null });
c('loja por bairro: bairro sem entrega avisa', !e.ok && /não entrega no bairro Longe/.test(e.html), e.html);

const m = f.mesclarEnderecos([{ apelido: 'Casa', endereco: 'velho' }, { apelido: 'Outro', endereco: 'do aparelho' }], [perto, longe]);
c('mescla: conta primeiro, aparelho só no que falta', m.map(x => x.apelido + (x.conta ? '*' : '')).join() === 'Casa*,Trabalho*,Outro' && m[0].endereco === perto.endereco);

f.set([perto, longe, semPino]);
c('escolhido: o principal', f.enderecoEscolhidoDaConta().apelido === 'Casa');
f.marcarTemporario('Trabalho');
c('só neste pedido: o temporário', f.enderecoEscolhidoDaConta().apelido === 'Trabalho');
f.marcarTemporario('_novo');
c('digitar outro: nenhum', f.enderecoEscolhidoDaConta() === null);
f.marcarTemporario('Sumiu');
c('temporário que não existe mais: volta ao principal', f.enderecoEscolhidoDaConta().apelido === 'Casa');
f.marcarTemporario('');

f.desenharEntregarEm(loja);
c('caixa aparece com "Entregar em" e "Não é nesse endereço?"', !box.classes.has('hidden') && /Entregar em <strong>Casa<\/strong>/.test(box.innerHTML) && /Não é nesse endereço\?/.test(box.innerHTML));
c('lista mostra os outros com as duas opções', box.botoes('data-ent-temp').includes('Trabalho') && box.botoes('data-ent-princ').includes('Outro') && box.botoes('data-ent-temp').includes('_novo'));
c('nome do endereço não vira código', !/<b>/.test(box.innerHTML) && /&lt;b&gt;/.test(box.innerHTML));
f.marcarTemporario('Trabalho'); f.desenharEntregarEm(loja);
c('temporário longe: marca "só neste pedido" e avisa fora da área', /só neste pedido/.test(box.innerHTML) && box.classes.has('vt-ent-fora') && /Fora da área/.test(box.innerHTML) && box.botoes('data-ent-voltar').length === 1);
f.marcarTemporario('_novo'); f.desenharEntregarEm(loja);
c('digitar outro: avisa e oferece voltar', /outro endereço/.test(box.innerHTML) && box.botoes('data-ent-voltar').length === 1);
f.marcarTemporario('');
f.set([]); f.desenharEntregarEm(loja);
c('conta sem endereço: caixa some', box.classes.has('hidden'));
lista = [perto]; await f.carregarEnderecosDaConta(loja);
c('ao entrar com o Google: busca os endereços e mostra', chamadas.length === 1 && chamadas[0][0] === 'enderecos' && chamadas[0][1].slug === 'loja-teste' && !box.classes.has('hidden'));
ctx.contaAtual = () => null;
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
