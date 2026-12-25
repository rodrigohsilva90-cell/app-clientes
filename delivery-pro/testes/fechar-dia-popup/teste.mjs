import fs from 'node:fs'; let ok=0,f=0; const conf=(n,c)=>{c?ok++:(f++,console.log('FALHA',n))};
const pa=fs.readFileSync('js/pdv-admin.js','utf8'), wk=fs.readFileSync('worker/index.js','utf8'), sw=fs.readFileSync('sw.js','utf8');
conf('fecha proprio caixa', pa.includes('fechavel: true,'));
conf('popup existe', pa.includes('popupCaixaAberto') && pa.includes('Não é defeito do botão'));
conf('botao clicavel', !pa.includes("data-fechar-dia-btn ${bloqueia ? 'disabled'"));
conf('clique abre popup', pa.includes('if (bloqueia) { popupCaixaAberto'));
conf('aviso identifica turno', wk.includes('turno #'));
conf('sw v288', sw.includes("const CACHE_NAME = 'delivery-pro-v288';"));
console.log(ok+' ok, '+f+' falhas'); process.exit(f?1:0);
