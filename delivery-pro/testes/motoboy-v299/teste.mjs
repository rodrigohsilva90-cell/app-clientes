// v299: auditoria do app do motoboy. node testes/motoboy-v299/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const fin = ler('js/motoboy-financeiro.js'), mot = ler('js/motoboy.js'), worker = ler('worker/index.js'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v299', sw.includes("const CACHE_NAME = 'delivery-pro-v309';"));
// meta: handler vivo, modal, sem prompt
conf('meta sem codigo morto', !fin.includes("prompt('Quantas entregas"));
conf('meta abre janela', fin.includes('abrirMetaPessoal') && fin.includes('data-meta-salvar'));
conf('meta salva e avisa faixa', fin.includes("localStorage.setItem('motoboy_meta_pessoal'") && fin.includes('dp:meta-motoboy'));
conf('faixa com progresso', mot.includes('mb-meta-mini') && mot.includes('Ganhos de hoje'));
// acerto numero principal
conf('acerto numero principal', mot.includes('Você ainda tem para receber no acerto') && mot.includes('pendenteAcerto'));
conf('guardado com quando cai', mot.includes('Já acertado, guardado para a loja pagar') && mot.includes('próximo pagamento'));
conf('entregar pendente destaque', mot.includes('A entregar no caixa (pendente)'));
// resumo hoje
conf('resumo sem contradicao', fin.includes('Dinheiro já acertado hoje') && fin.includes('já entrou no caixa, não deve mais'));
conf('servidor manda acertado/dinheiro hoje', worker.includes('acertado: Boolean(p.acertoId)') && worker.includes('dinheiroCentavos: p.status'));
// historico servidor + tela
conf('historico semana/mes servidor', worker.includes('historicoAcertos') && worker.includes('semana: soma(7)') && worker.includes('mes: soma(30)'));
conf('historico tela', fin.includes('Últimos 7 dias') && fin.includes('Últimos 30 dias'));
// olho/ajustes/ajuda
conf('olho no topo', mot.includes('mb-olho-topo') && mot.includes('motoboy_ocultar_valores'));
conf('ajustes voz/mapa lembrados', mot.includes('motoboy_mapa_padrao') && mot.includes('mb-voz-ajuste') && mot.includes("mapaPadrao() === '3d'"));
conf('ajuda emergencia', fin.includes('tel:190') && fin.includes('tel:192'));
conf('ajuda sem whatsapp cliente', !/whatsapp/i.test(fin.slice(fin.indexOf('ajudaHtml'))));
// roda desenharHoje de verdade: cenario da auditoria (168,40 ja acertado)
function pegar(src, nome) { const i = src.indexOf(`function ${nome}(`); let j = src.indexOf('{', i), n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }
const val = (c) => 'R$ ' + (Number(c || 0) / 100).toFixed(2).replace('.', ',');
const desenharHoje = new Function('esc','skeleton','estadoVazio','localStorage','hora','historicoHtml','abrirMetaPessoal',
  pegar(fin,'selo')+'\n'+pegar(fin,'historicoHtml')+'\n'+pegar(fin,'desenharHoje')+'\nreturn desenharHoje;')(
  (s)=>String(s??''), ()=>'', (o)=>o.titulo, {getItem:()=>null,setItem(){},removeItem(){}}, ()=>'19:54', null, ()=>{});
const box = { innerHTML:'', querySelector:()=>null };
desenharHoje(box, { hoje:'2026-12-25', meta:0, ganhosHojeCentavos:2500, dinheiroRecebidoCentavos:0, fundoTrocoCentavos:0,
  historico:{semana:{entregas:5,ganhosCentavos:2500,acertadoCentavos:2500,pendenteCentavos:0},mes:{entregas:8,ganhosCentavos:4000,acertadoCentavos:2500,pendenteCentavos:1500}},
  historicoAcertos:{semana:{qtd:1,centavos:2500},mes:{qtd:1,centavos:2500}},
  hojeLista:[{numero:7,bairro:'Vertentes',etapa:'a_receber',repasseCentavos:500,acertado:true,dinheiroCentavos:16840,em:'2026-12-25T22:54:00Z'}] }, val);
conf('168,40 como ja acertado', box.innerHTML.includes('Dinheiro já acertado hoje') && box.innerHTML.includes('R$ 168,40'));
conf('pendente zerado em destaque', box.innerHTML.includes('A entregar no caixa (pendente)') && box.innerHTML.includes('R$ 0,00'));
conf('historico renderiza', box.innerHTML.includes('Últimos 30 dias') && box.innerHTML.includes('R$ 40,00'));
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
