// v302: distância visível na rota + dono na lista de troco do caixa/PDV.
// Simula a chamada exata da tela (trocoOpcoes -> montarOpcoesTroco) com o cenário ao vivo:
// Master/dono em rota com o #8 precisando de R$ 172,70, só rodrigo cadastrado.
// node testes/rota-troco-v302/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const mot = ler('js/motoboy.js'), worker = ler('worker/index.js'), sw = ler('sw.js'), trocoJs = ler('js/troco-motoboy.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v302', sw.includes("const CACHE_NAME = 'delivery-pro-v322';"));
conf('tela chama trocoOpcoes', trocoJs.includes("acao: 'trocoOpcoes'"));
conf('servidor monta com 3 fontes', worker.includes('montarOpcoesTroco') && worker.includes("'pronto', 200") && worker.includes("'entrega', 500"));
conf('distancia atualiza com navegacao', mot.includes('atualizarCerca(); // v302'));
conf('distancia sem exigir gps/botao', !mot.includes('if (!el || !btn || !p || !p.destinoCoords || !ultimaPosicao) return;'));

function pegar(src, nome) { const i = src.indexOf(nome); let j = src.indexOf(') {', i) + 2, n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }

// --- textoDistanciaRota (cartão da rota, fora do mapa cheio) ---
const fmtKm = (m) => m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(m)} m`;
const textoDistanciaRota = new Function('fmtKm', pegar(mot, 'function textoDistanciaRota') + '\nreturn textoDistanciaRota;')(fmtKm);
conf('normal: ruas+tempo', textoDistanciaRota({ faltaRuas: 2400, minutos: 6 }) === '📍 Faltam 2,4 km pelas ruas · cerca de 6 min.');
conf('pino colado: diz nao confiavel, nao some', /distância não confiável/.test(textoDistanciaRota({ pinoColado: true, faltaRuas: 100 })));
conf('sem pino: diz nao confiavel', /distância não confiável/.test(textoDistanciaRota({ semPino: true })));
conf('sem gps ainda: calculando visivel', /Calculando a distância/.test(textoDistanciaRota({})));
conf('so pino: numero visivel', /Faltam 800 m/.test(textoDistanciaRota({ faltaPino: 800 })));
conf('chegou', /Você chegou \(30 m/.test(textoDistanciaRota({ chegou: true, faltaPino: 30 })));

// --- montarOpcoesTroco: cenário exato da conferência ao vivo ---
const montarOpcoesTroco = new Function(pegar(worker, 'function montarOpcoesTroco') + '\nreturn montarOpcoesTroco;')();
const base = {
  ents: [{ id: 'uid-rodrigo', nome: 'rodrigo', ativo: true }, { id: 'uid-master', nome: 'Master', ativo: true, soEspelhoTroco: true }],
  equipe: [], loja: { donoUid: 'uid-master' },
  turnosMb: [{ id: 'uid-master', nome: 'Master (demonstração)', status: 'aberto', fundoTrocoCentavos: 17270 }],
  pedidosAbertos: [{ id: 'ped8', numeroPedido: 8, status: 'entrega', tipoEntrega: 'entrega', motoboyId: 'uid-master', motoboyNome: 'Master',
    formaPagamento: 'dinheiro', totalCentavos: 182730, trocoParaCentavos: 200000, enderecoPartes: { bairro: 'Cruz das Almas' }, criadoEm: '2026-12-25T23:20:00Z' }]
};
let r = montarOpcoesTroco(base);
conf('dono em rota aparece na lista', r.entregadores.some(e => e.uid === 'uid-master' && e.emRota === 1));
conf('dono vem primeiro (em rota)', r.entregadores[0].uid === 'uid-master');
conf('rodrigo cadastrado continua', r.entregadores.some(e => e.uid === 'uid-rodrigo'));
conf('pedido #8 com troco 172,70', r.pedidos[0].trocoCentavos === 17270 && r.pedidos[0].motoboyId === 'uid-master');
// pedido fora da página da consulta antiga: só o turno aberto salva
r = montarOpcoesTroco({ ...base, pedidosAbertos: [] });
conf('sem pedido na consulta, turno aberto mantem dono', r.entregadores.some(e => e.uid === 'uid-master' && e.noTurno));
// ainda na bag (pronto/preparo) também conta
r = montarOpcoesTroco({ ...base, turnosMb: [], pedidosAbertos: [{ ...base.pedidosAbertos[0], status: 'pronto' }] });
conf('pedido pronto na bag mantem dono', r.entregadores.some(e => e.uid === 'uid-master' && e.emRota === 1));
// frota sem cadastro nem turno, só com a entrega
r = montarOpcoesTroco({ ents: base.ents, equipe: [], turnosMb: [], loja: { donoUid: 'outro' },
  pedidosAbertos: [{ ...base.pedidosAbertos[0], motoboyId: 'uid-frota', motoboyNome: '' }] });
conf('frota aparece como Entregador (app)', r.entregadores.some(e => e.uid === 'uid-frota' && e.nome === 'Entregador (app)'));
// espelho de troco parado (sem turno/entrega) não polui a lista
r = montarOpcoesTroco({ ...base, turnosMb: [], pedidosAbertos: [] });
conf('espelho parado fora da lista', !r.entregadores.some(e => e.uid === 'uid-master'));
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
