// v324: Auditoria — filtro na hora, quem/caixa/busca, códigos traduzidos,
// detalhe tocável, exportar com retorno, PIN errado em destaque.
// node testes/auditoria-v324/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const raiz = fileURLToPath(new URL('../../', import.meta.url));
const ler = (p) => readFileSync(raiz + p, 'utf8');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v324', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v326';"));
const admin = ler('js/pdv-admin.js'), css = ler('css/styles.css'), worker = ler('worker/index.js');
// Filtro na hora, sem botão Buscar escondido
conf('sem botão Buscar na auditoria', !admin.includes('data-buscar>🔎 Buscar</button>\n      <button type="button" class="btn-outline-sm" data-csv'));
conf('data/ação atualizam na hora', admin.includes("['[data-de]', '[data-ate]', '[data-filtro]'].forEach"));
conf('aviso do que está filtrado', admin.includes('Mostrando ${filtrados.length} de ${brutos.length}'));
conf('atalhos Hoje/7 dias/Mês', admin.includes('data-atalho="hoje"') && admin.includes('data-atalho="mes"'));
conf('filtro Quem e Caixa', admin.includes('data-quem') && admin.includes('data-caixa'));
conf('busca por texto', admin.includes('data-busca') && admin.includes('textoLog'));
conf('limpar filtros', admin.includes('data-limpar'));
// Códigos traduzidos e no filtro
for (const c of ['MOTOBOY_REABRIU_TURNO','CONTAGEM_REFEITA','HISTORICO_PAGAMENTOS','BAIXA_FROTA','ESTORNO_MESA','TRANSFERIR_MESA','QR_MESAS_TROCADOS','PRESENCA_MOTOBOY','VENDA_DIVERGENTE','VALE_SEM_BAIXA','DEVOLUCAO_CARTAO','DEVOLUCAO_CLIENTE','ENTREGA_MOTOBOY_NAO_CONFERE'])
  conf(`nome legível ${c}`, admin.includes(`${c}: '`));
conf('código desconhecido humanizado', admin.includes('const nomeAcao') && admin.includes('humanizar'));
conf('ação vista entra no filtro', admin.includes('data-resumo-acao') && admin.includes('insertAdjacentHTML'));
conf('servidor guarda código novo sem virar PIN', worker.includes("/^[A-Z][A-Z_]{2,39}$/"));
conf('servidor conhece códigos novos', worker.includes("'BAIXA_FROTA', 'PRESENCA_MOTOBOY'"));
conf('proximo_turno traduzido', admin.includes("proximo_turno: 'próximo turno'"));
// Selo dono consistente e PIN errado
conf('selo dono pelo papel', admin.includes("l.papel === 'dono'"));
conf('PIN errado em destaque', admin.includes('pa-pin-errado') && admin.includes('🚨 PIN ERRADO') && css.includes('.pa-pin-errado'));
// Detalhe tocável com fechamento completo
conf('registro tocável', admin.includes('data-log="${idx}"') && admin.includes('detalheLog(box, filtrados'));
conf('fechamento com malote/contagem/selo', admin.includes('malote ${reais(d.retirada)}') && admin.includes('selo #${d.snapshotId}'));
conf('link para o fechamento', admin.includes('data-ver-fechamento') && admin.includes('data-voltar-auditoria'));
// Exportar com retorno + imprimir
conf('CSV só filtrado com retorno', admin.includes('linhasLogsCsv(filtrados)') && admin.includes('só os filtrados que estão na tela'));
conf('imprimir/PDF', admin.includes('data-imprimir') && admin.includes('imprimirAuditoria'));
conf('exportar desabilitado explica', admin.includes('Nada para baixar'));
// Cabeçalho fixo, agrupar por dia, resumo, largura
conf('filtros fixos', css.includes('.au-topo { position: sticky'));
conf('agrupar por dia', admin.includes('au-dia'));
conf('resumo por tipo/pessoa', admin.includes('Por tipo') && admin.includes('Por pessoa'));
conf('janela usando a largura', css.includes('.cfg-janela.pa-janela { max-width: 1100px'));
console.log(`auditoria-v324: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
