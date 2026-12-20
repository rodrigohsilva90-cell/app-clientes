// Quadro "Seus benefícios aqui" da página da loja (bloco de js/vitrine.js de 21/12/2026), numa página jsdom.
// Rodar: NODE_PATH=<pasta com jsdom> node teste-tela.mjs ../../js/vitrine.js
import fs from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const src = fs.readFileSync(process.argv[2], 'utf8');
const ini = src.indexOf('// 🎁 Quadro "Seus benefícios aqui"');
const fim = src.indexOf('async function carregarEnderecosDaConta(');
const dom = new JSDOM('<div id="vt-beneficios"></div>');
globalThis.document = dom.window.document;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const formatarCentavos = c => 'R$ ' + (c / 100).toFixed(2).replace('.', ',');
let conta = null, avisos = [], checkouts = 0, entrou = 0, respostaApi = null;
const estado = { extra: {}, carrinho: [], lojaDados: {} };
const ctx = {
  esc, formatarCentavos, showToast: (t) => avisos.push(t), contaAtual: () => conta, ehAparelhoDaLoja: () => false,
  beneficiosConta: async () => respostaApi, entrarComAviso: async () => { entrou++; return false; },
  abrirModalCheckout: () => { checkouts++; }, modoOperacaoAtual: (l) => (l && l.modoPadrao === 'retirada' ? 'retirada' : 'completo'),
  AppState: { slug: 'pizza-a', get lojaDados() { return estado.lojaDados; } }
};
const f = new Function(...Object.keys(ctx), `let beneficios = null; const escolhaBenef = { cupom: null, cb: false };
  const est = arguments[arguments.length - 1];
  const cashbackAtivo = () => Boolean(est.extra.cashback && est.extra.cashback.ativo);
  ${src.slice(ini, fim).replace(/\bextra\./g, 'est.extra.').replace(/\bcarrinho\./g, 'est.carrinho.')}
  return { carregarBeneficios, desenharBeneficios, escolha: escolhaBenef, set: (b) => { beneficios = b; } };`)(...Object.values(ctx), estado);
let ok = 0, falhas = 0;
const c = (n, cond, x = '') => { if (cond) { ok++; console.log('✔', n); } else { falhas++; console.log('✘', n, x); } };
const box = () => document.getElementById('vt-beneficios');
const botoes = () => [...box().querySelectorAll('[data-benef]')];

// Visitante sem nada: quadro vazio
f.desenharBeneficios({});
c('sem cupons nem conta: nada aparece', box().innerHTML === '' && !box().className);
// Visitante numa loja com cashback: convite para entrar
estado.extra = { cashback: { ativo: true, percentual: 5 } };
f.desenharBeneficios({});
c('visitante: "Ganhe 5% de volta" com Entrar', /Ganhe 5% de volta/.test(box().innerHTML) && box().querySelector('[data-benef-entrar]'), box().innerHTML);
box().querySelector('[data-benef-entrar]').click();
await new Promise(r => setTimeout(r, 0));
c('Entrar chama o login do Google', entrou === 1);
// Cupons da loja (aparecem para todos)
estado.extra.cuponsLoja = [{ codigo: 'BEMVINDO', tipo: 'percentual', texto: '10% de desconto', minimoCentavos: 3000, primeiraCompra: true, validoAte: '2026-12-31' },
  { codigo: 'FRETE', tipo: 'frete', texto: 'Entrega grátis' }, { codigo: 'X<b>', tipo: 'valor', texto: '<img src=x>' }];
f.desenharBeneficios({});
c('título "Descontos desta loja" para visitante', /Descontos desta loja/.test(box().innerHTML));
c('cupom com regras', /10% de desconto/.test(box().innerHTML) && /cupom BEMVINDO · a partir de R\$ 30,00 · até 31\/12 · só na 1ª compra/.test(box().innerHTML), box().innerHTML);
c('texto do cupom não vira código', !box().querySelector('img') && !box().querySelector('b b'));
c('3 botões Usar e a nota de "não se somam"', botoes().length === 3 && /não se somam/.test(box().innerHTML));
// Usar cupom com a sacola vazia: guarda e avisa
botoes()[0].click();
c('Usar com sacola vazia: guarda o cupom e avisa', f.escolha.cupom === 'BEMVINDO' && /BEMVINDO entra quando você finalizar/.test(avisos.at(-1)) && checkouts === 0, avisos);
c('botão vira "✓ No pedido"', /✓ No pedido/.test(botoes()[0].textContent));
// Loja sem entrega: cupom de entrega grátis some
estado.lojaDados = { modoPadrao: 'retirada' };
f.desenharBeneficios({});
c('loja sem entrega: cupom de entrega grátis não aparece', !/Entrega grátis/.test(box().innerHTML) && botoes().length === 2);
estado.lojaDados = {};
// Conta Google com saldo e prêmio
conta = { uid: 'ana' };
respostaApi = { whatsapp: '11987654321', cashback: { ativo: true, percentual: 5, saldoCentavos: 840, validoAte: '2027-01-10' }, fidelidade: { carimbos: 2, meta: 10, premios: 1, premioCentavos: 1500 } };
await f.carregarBeneficios({}, conta);
c('conta: "Seus benefícios aqui"', /Seus benefícios aqui/.test(box().innerHTML));
c('conta: cashback R$ 8,40 vale até 10/01', /R\$ 8,40 de cashback/.test(box().innerHTML) && /vale até 10\/01/.test(box().innerHTML), box().innerHTML);
c('conta: 1 prêmio de R$ 15,00', /1 prêmio de R\$ 15,00/.test(box().innerHTML));
c('conta: não mostra mais o convite de entrar', !box().querySelector('[data-benef-entrar]'));
// Usar o cashback com produtos na sacola: abre o fim do pedido
estado.carrinho = [{ id: 1 }];
box().querySelector('[data-benef="cb"]').click();
c('Usar cashback com sacola: marca e abre o pedido', f.escolha.cb === true && checkouts === 1);
// Só carimbos (sem prêmio)
respostaApi = { whatsapp: '1', cashback: { ativo: true, percentual: 5, saldoCentavos: 0 }, fidelidade: { carimbos: 3, meta: 10, premios: 0, premioCentavos: 1500 } };
estado.extra.cuponsLoja = [];
await f.carregarBeneficios({}, conta);
c('só carimbos: "3 de 10" sem botão', /Cartão fidelidade: 3 de 10/.test(box().innerHTML) && /Faltam 7 pedido/.test(box().innerHTML) && botoes().length === 0, box().innerHTML);
// Equipe da loja: não mostra cashback nem fidelidade
respostaApi = { equipe: true, cashback: { ativo: true, percentual: 5, saldoCentavos: 300 }, fidelidade: { carimbos: 3, meta: 10, premios: 2, premioCentavos: 1500 } };
await f.carregarBeneficios({}, conta);
c('equipe: quadro vazio', box().innerHTML === '');
// Outra conta
respostaApi = { outraConta: true, cashback: { ativo: true, percentual: 5, saldoCentavos: 0 }, fidelidade: null };
await f.carregarBeneficios({}, conta);
c('outra conta: avisa para entrar com a conta certa', /outra conta Google/.test(box().innerHTML));
// Saiu da conta: volta ao convite
conta = null;
await f.carregarBeneficios({}, null);
c('saiu: volta o convite de entrar', /Ganhe 5% de volta/.test(box().innerHTML));
console.log(`\n${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
