// v327: 4 sobras — logo duplicado/rodape/favicon, cabecalho fixo/campo,
// papel de mesas so com salao ativo, exemplo de insumo pelo ramo.
import { readFileSync } from 'node:fs';
import { exemplosInsumoDoRamo, papeisDisponiveisEquipe } from '../../js/frete.js';
let ok=0, falhas=0;
const conf=(n,c)=>{ if(c) ok++; else { falhas++; console.log('FALHOU',n);} };
const ler=p=>readFileSync(new URL('../../'+p, import.meta.url),'utf8');
conf('sw v327', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v329';"));
const balcao=ler('js/balcao.js'), vitrine=ler('js/vitrine.js'), index=ler('index.html'), css=ler('css/styles.css'), equipe=ler('js/equipe.js');
conf('logo nao duplicado no painel', !balcao.includes('pt-logo-rh'));
conf('logo segue na barra superior', index.includes('topbar-logo-rh'));
conf('rodape com espaco', vitrine.includes('Cardápio digital · <span class="vt-selo-rh">'));
conf('favicon 64+32', index.includes('/marca/icone-rh-64.png') && index.includes('/marca/icone-rh-32.png'));
conf('cabecalho compacto', css.includes('v327: sobras') && css.includes('scroll-padding-top: 72px'));
conf('au-topo nao fixo', css.includes('.gc-overlay.dp-tela-cheia .au-topo { position: static; }'));
conf('campo curto', css.includes('input[type="number"]') && css.includes('max-width: 220px'));
conf('mesas exige salao ativo com mesas', equipe.includes('salao.ativo && Number(AppState.lojaDados.salao.mesas) > 0'));
conf('sem mesas sem papel garcom', !papeisDisponiveisEquipe({mesas:false,separacao:true,entrega:true}).includes('garcom'));
conf('com mesas tem papel garcom', papeisDisponiveisEquipe({mesas:true}).includes('garcom'));
conf('cabecalho equipe conforme modulo', equipe.includes('salaoLigado() ?'));
conf('petshop sem X-burger', !JSON.stringify(exemplosInsumoDoRamo({ramo:'petshop'})).toLowerCase().includes('burger'));
conf('hamburgueria com X-burger', exemplosInsumoDoRamo({ramo:'hamburgueria'}).produto==='X-burger');
conf('ramo desconhecido generico', exemplosInsumoDoRamo({}).produto==='produto pronto');
conf('balcao usa exemplo do ramo', (balcao.match(/exemplosInsumoDoRamo/g)||[]).length>=3 && !balcao.includes('X-burger'));
console.log(`sobras-v327: ${ok} ok, ${falhas} falhas`);
process.exit(falhas?1:0);
