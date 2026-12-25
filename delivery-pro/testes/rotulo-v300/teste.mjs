// v300: rótulo Hoje x Acerto, data A pagar, histórico por dia, meta em R$. node testes/rotulo-v300/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const fin = ler('js/motoboy-financeiro.js'), mot = ler('js/motoboy.js'), worker = ler('worker/index.js'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v300', sw.includes("const CACHE_NAME = 'delivery-pro-v304';"));
conf('servidor etapa guardado', worker.includes("? 'guardado' : 'a_receber'"));
conf('hoje tres caixas', fin.includes('já acertado (guardado em A pagar)') && fin.includes('ainda sem acerto') && fin.includes('já pago'));
conf('nunca sem acerto guardado', !fin.includes('a receber (sem acerto)'));
conf('selo guardado', fin.includes('Já acertado, guardado'));
conf('data sem base nao inventa', mot.includes('combine a próxima data com a loja') && mot.includes('próximo pagamento'));
conf('historico por dia servidor', worker.includes('porDia') && worker.includes('dias: [...porDia.values()]'));
conf('historico por dia tela', fin.includes('Dia a dia (últimos 30 dias)'));
conf('meta em valor', fin.includes('motoboy_meta_tipo') && fin.includes('Em R$') && fin.includes('metaEmValor'));
conf('faixa meta valor', mot.includes('metaValorFaixa'));
conf('meta loja prevalece', fin.includes('const metaEmValor = !metaLoja'));
// roda desenharHoje: R$25 guardado conta a mesma história do Acerto
function pegar(src, nome) { const i = src.indexOf(`function ${nome}(`); let j = src.indexOf('{', i), n = 0;
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}') { n--; if (!n) return src.slice(i, k + 1); } } }
const val = (c) => 'R$ ' + (Number(c || 0) / 100).toFixed(2).replace('.', ',');
const desenharHoje = new Function('esc','skeleton','estadoVazio','localStorage','hora','historicoHtml','abrirMetaPessoal',
  pegar(fin,'selo')+'\n'+pegar(fin,'historicoHtml')+'\n'+pegar(fin,'desenharHoje')+'\nreturn desenharHoje;')(
  (s)=>String(s??''), ()=>'', (o)=>o.titulo, {getItem:(k)=>k==='motoboy_meta_tipo'?'valor':k==='motoboy_meta_pessoal'?'5000':null,setItem(){},removeItem(){}}, ()=>'19:54', null, ()=>{});
const box = { innerHTML:'', querySelector:()=>null };
desenharHoje(box, { hoje:'2026-12-25', meta:0, ganhosHojeCentavos:2500, dinheiroRecebidoCentavos:0, fundoTrocoCentavos:0,
  historico:{semana:{entregas:5,ganhosCentavos:2500,acertadoCentavos:2500,pendenteCentavos:0},mes:{entregas:8,ganhosCentavos:4000,acertadoCentavos:2500,pendenteCentavos:1500},
    dias:[{dia:'2026-12-25',entregas:5,ganhosCentavos:2500,acertadoCentavos:2500,pendenteCentavos:0},{dia:'2026-12-20',entregas:3,ganhosCentavos:1500,acertadoCentavos:0,pendenteCentavos:1500}]},
  historicoAcertos:{semana:{qtd:1,centavos:2500},mes:{qtd:1,centavos:2500}},
  hojeLista:[1,2,3,4,5].map(n=>({numero:n,bairro:'Vertentes',etapa:'guardado',repasseCentavos:500,acertado:true,dinheiroCentavos:0,em:'2026-12-25T22:54:00Z'})) }, val);
conf('25 guardado, 0 sem acerto', box.innerHTML.includes('já acertado (guardado em A pagar)') && box.innerHTML.includes('R$ 25,00') && box.innerHTML.includes('ainda sem acerto'));
conf('meta valor 25/50 barra 50', box.innerHTML.includes('R$ 25,00 / R$ 50,00') && box.innerHTML.includes('width:50%'));
conf('historico dia a dia renderiza', box.innerHTML.includes('25/12/2026') && box.innerHTML.includes('20/12/2026'));
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
