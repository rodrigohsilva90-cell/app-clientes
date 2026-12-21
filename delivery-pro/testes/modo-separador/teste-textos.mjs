// Teste: "Modo cozinha" virou "Modo separador" no que a equipe vê, com atalho na tela de produtos (21/12/2026).
// Os endereços (/loja/cozinha e /loja/kds), o papel "cozinha" e os campos (vaiParaKds) continuam iguais.
// Rodar: node teste-textos.mjs <pasta delivery-pro>
import { readFileSync, readdirSync } from 'node:fs';
const DIR = process.argv[2] || new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const ler = (f) => readFileSync(`${DIR}/${f}`, 'utf8');
let ok = 0, falhou = 0;
const conf = (nome, cond, extra = '') => { if (cond) { ok++; console.log('OK  ', nome); } else { falhou++; console.log('FALHA', nome, extra); } };
const js = readdirSync(`${DIR}/js`).filter(f => f.endsWith('.js'));
const comModoCozinha = js.filter(f => /Modo [Cc]ozinha/.test(ler('js/' + f).replace(/^\s*\/\/.*$/gm, '')));
conf('nenhuma tela mostra "Modo cozinha"', comModoCozinha.length === 0, comModoCozinha.join(', '));
const router = ler('js/router.js');
conf('topo e troca de modo: "Modo separador"', /cozinha: 'Modo separador'/.test(router));
conf('endereço /cozinha e /kds continuam abrindo a mesma tela', /partes\[1\] === 'cozinha' \|\| partes\[1\] === 'kds'/.test(router) && /subRota === 'kds'\) subRota = 'cozinha'/.test(router));
const kds = ler('js/kds.js');
conf('selo da tela: "Modo separador" (comida e varejo)', (kds.match(/area: 'Modo separador'/g) || []).length === 2);
const balcao = ler('js/balcao.js');
conf('painel: botão "📦 Modo separador" leva a /cozinha', /id="btn-cozinha"[^>]*href="\/\$\{encodeURIComponent\(AppState\.slug\)\}\/cozinha"><i>📦<\/i><span>Modo separador<\/span>/.test(balcao));
const gc = ler('js/gestao-cardapio.js');
conf('tela de produtos: atalho "📦 Modo separador" (só com a tela liberada no plano)', /recursoLoja\('kds'\) \? '<button[^']*id="gc-separador"[^']*>📦 Modo separador<\/button>'/.test(gc));
conf('atalho pergunta antes de sair com mudança sem salvar e vai para /cozinha', /gc-separador'\)\.onclick[\s\S]{0,200}alterado && !confirm[\s\S]{0,200}\/cozinha`/.test(gc));
console.log(`\n${ok} de ${ok + falhou} ok`);
process.exit(falhou ? 1 : 0);
