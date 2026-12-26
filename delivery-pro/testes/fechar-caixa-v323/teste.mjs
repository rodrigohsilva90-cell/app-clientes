// v323: botão Fechar caixa nunca mudo — sem confirm()/prompt() nativos no
// fechamento e aviso do topo clicável de verdade.
// node testes/fechar-caixa-v323/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const raiz = fileURLToPath(new URL('../../', import.meta.url));
const ler = (p) => readFileSync(raiz + p, 'utf8');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v323', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v328';"));
const turno = ler('js/turno.js'), admin = ler('js/pdv-admin.js'), balcao = ler('js/balcao.js');
// Popup na própria tela, foco no botão seguro, Esc cancela
conf('confirmarNaTela existe e exporta', /export function confirmarNaTela/.test(turno));
conf('foco no botão seguro', turno.includes("ov.querySelector('[data-nao]').focus()"));
conf('Esc cancela a confirmação', turno.includes("e.key === 'Escape'"));
// Caixa ao vivo: sem confirm nativo, com popup e erro visível
conf('Caixa ao vivo usa popup na tela', admin.includes('confirmarNaTela({ titulo: `🔒 Fechar agora o caixa'));
conf('Caixa ao vivo sem confirm nativo de fechar', !admin.includes('confirm(`Fechar agora'));
conf('selar sem contagem usa popup na tela', admin.includes("titulo: 'Selar este turno sem contagem?'"));
conf('falha ao abrir fechamento avisa', admin.includes('Não foi possível abrir o fechamento agora'));
// Dentro do fechamento guiado
conf('motoboy pendente usa popup na tela', turno.includes("titulo: '🛵 Dinheiro ainda com motoboys'"));
conf('motoboy pendente sem confirm nativo', !turno.includes('confirm(`🛵'));
conf('reabrir pede motivo na tela', turno.includes('pedirMotivoNaTela') && !turno.includes("prompt('Reabrir"));
// Aviso do topo: toque abre o fechamento guiado
conf('aviso do topo clicável', balcao.includes("status.onclick = () => fecharCaixa(estadoCaixa"));
conf('aviso com cursor de botão', balcao.includes("status.style.cursor = 'pointer'"));
conf('title não sobrescreve o texto do aviso', !balcao.includes('status.title = nivelCx.texto || status.title;'));
// Caixa parado: erro visível, nunca mudo
conf('caixa parado avisa se falhar', balcao.includes("popupPainel('Não foi possível abrir o fechamento agora"));
console.log(`fechar-caixa-v323: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
