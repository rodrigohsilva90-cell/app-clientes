import fs from 'node:fs'; let ok=0,f=0; const conf=(n,c)=>{c?ok++:(f++,console.log('FALHA',n))};
const r=p=>fs.readFileSync(p,'utf8');
const ass=r('js/assinatura.js'), bal=r('js/balcao.js'), ges=r('js/gestao-cardapio.js'), kds=r('js/kds.js'),
ce=r('js/config-entrega.js'), rep=r('js/repasse.js'), cc=r('js/conta-cliente.js'), css=r('css/styles.css'), sw=r('sw.js');
conf('1 faixa teste discreta direita', ass.includes("' discreta'") && css.includes('.pl-fx.discreta') && css.includes('margin-left:auto'));
conf('2 separador cesta, estoque caixa', bal.includes('🧺</i><span>Modo separador') && bal.includes('📦</i><span>Estoque') && ges.includes('🧺 Modo separador') && kds.includes("icone: '🧺'"));
conf('3 toggle entrega compacto junto opcao2', ce.indexOf('ce-faz-entrega-compacta') < ce.indexOf('Quanto cobrar pela entrega') && ce.indexOf('ce-faz-entrega-compacta') > ce.indexOf('ce-corpo'));
conf('4 acerto clicavel com popup', rep.includes('popupAcertoTravado') && !rep.includes('defeito do botão') && !rep.includes('disabled title="Ainda tem entrega na rua"'));
conf('5 modo op menor direita', css.includes('.pt2 .modo-op { align-items:flex-end') && css.includes('.pt2 .modo-op-btn'));
conf('6 foto dono google titulo', bal.includes('pt-foto-dono') && bal.includes('auth.currentUser.photoURL'));
conf('7 historico 3 + ver mais', cc.includes('i >= 3') && cc.includes('cc-ver-mais'));
conf('sw v289', sw.includes("const CACHE_NAME = 'delivery-pro-v297';"));
console.log(ok+' ok, '+f+' falhas'); process.exit(f?1:0);
