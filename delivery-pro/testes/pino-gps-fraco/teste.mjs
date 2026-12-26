import fs from 'node:fs';
let ok=0,falhas=0; const conf=(n,c)=>{c?ok++:(falhas++,console.log('FALHA',n))};
const vit=fs.readFileSync('js/vitrine.js','utf8'), mot=fs.readFileSync('js/motoboy.js','utf8'),
geo=fs.readFileSync('js/geo.js','utf8'), wk=fs.readFileSync('worker/index.js','utf8'), sw=fs.readFileSync('sw.js','utf8');
conf('confere rua do pino', vit.includes('suspeito') && vit.includes('ruaAchada') && vit.includes('addressdetails'));
conf('avisa pino na rua errada', vit.includes('O pino caiu na'));
conf('limite correcao 1,5km', wk.includes('metros > 1500'));
conf('chegada so GPS bom', mot.includes('gpsFraco = precisao > 50') && mot.includes('!gpsFraco && pinoConfiavel(p) && !aindaNaLoja(p) && ateDestino'));
conf('desvio desconta GPS', geo.includes('desvioEfetivo'));
conf('sw v287', sw.includes("const CACHE_NAME = 'delivery-pro-v317';"));
console.log(ok+' ok, '+falhas+' falhas'); process.exit(falhas?1:0);
