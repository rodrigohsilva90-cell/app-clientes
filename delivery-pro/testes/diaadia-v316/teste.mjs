// v316: pacote do dia a dia — caixa guiado, mural que zera, capa/teste/oculto,
// PDV, busca/favoritos, Master e textos pelo ramo.
// node testes/diaadia-v316/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { nivelCaixaAberto, horaFecharHoje, estadoMural, chaveAvisoMural, avisoExigeAcao,
  produtoPareceTeste, produtoPublicoTeste, produtoOcultoVitrine, alertasFotoLoja,
  buscarFuncoesPainel, proximaAcaoMaster, rotuloVendaBalcao, rotuloDesfazer } from '../../js/frete.js';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
conf('sw v316', ler('sw.js').includes("const CACHE_NAME = 'delivery-pro-v327';"));

// 1. Caixa aberto há dias: aviso crescente, nunca fecha sozinho
const agora = Date.now();
conf('caixa novo sem aviso', nivelCaixaAberto(agora - 3600000, agora).nivel === 0);
conf('caixa 5 dias nivel 3', nivelCaixaAberto(agora - 5 * 86400000, agora).nivel === 3);
conf('caixa 1 dia nivel 2', nivelCaixaAberto(agora - 30 * 3600000, agora).nivel === 2);
conf('texto explica mistura', nivelCaixaAberto(agora - 5 * 86400000, agora).texto.includes('mistura') || nivelCaixaAberto(agora - 5 * 86400000, agora).texto.includes('somam vários dias'));
conf('nada fecha sozinho', nivelCaixaAberto(agora - 5 * 86400000, agora).texto.includes('Nada fecha sozinho'));
const lojaHorario = { horarios: { dom: [{ abre: '08:00', fecha: '22:00' }], seg: [{ abre: '08:00', fecha: '22:00' }], ter: [], qua: [], qui: [], sex: [], sab: [] } };
conf('hora fechar hoje', [null, '22:00'].includes(horaFecharHoje(lojaHorario)));
const fechamento = ler('js/fechamento.js'), turno = ler('js/turno.js'), balcao = ler('js/balcao.js');
conf('fechamento guiado passos', fechamento.includes('Fechamento guiado') && fechamento.includes('Conte a gaveta') && fechamento.includes('acertos pendentes'));
conf('turno passa nivel', turno.includes('nivelCaixaAberto') && turno.includes('turnoVelho'));
conf('painel chip caixa crescente', balcao.includes('nivelCaixaAberto') && balcao.includes('fechar com conferência'));

// 2. Mural que zera
const evs = [
  { tipo: 'conta', nivel: 'atencao', texto: 'Conta vence hoje', emMs: 1 },
  { tipo: 'movimentoAlto', nivel: 'atencao', texto: 'Sangria alta', emMs: 2 },
  { tipo: 'acerto', nivel: 'ok', texto: 'Acerto feito', emMs: 3 }
];
const chaves = evs.map(chaveAvisoMural);
conf('chave estavel', chaveAvisoMural(evs[0]) === chaves[0] && chaves[0] !== chaves[1]);
conf('badge so nao visto atencao', estadoMural(evs, {}, {}).badge === 2);
conf('visto sai do selo', estadoMural(evs, { [chaves[0]]: 1 }, {}).badge === 1);
const est = estadoMural(evs, {}, { [chaves[0]]: 1 });
conf('resolvido sai e vai historico', est.ativos.length === 2 && est.historico.length === 1);
conf('antifraude exige acao', avisoExigeAcao(evs[1]) && !avisoExigeAcao(evs[0]));
const mural = ler('js/mural.js'), worker = ler('worker/index.js');
conf('mural marcar visto resolvido todos', mural.includes("data-marcar=\"visto\"") && mural.includes("data-marcar=\"resolvido\"") && mural.includes('data-marcar-todos'));
conf('mural historico reabrir', mural.includes('data-historico') && mural.includes("data-marcar=\"reabrir\""));
conf('servidor mural marcar', worker.includes("acao === 'marcar'") && worker.includes('muralVistos') && worker.includes('Este aviso pede ação'));
conf('divergencia por item', balcao.includes('data-aviso-item') && balcao.includes('Já vi esta'));

// 3. Capa/logo, teste público, oculto
conf('sem capa alerta', alertasFotoLoja({}).some(a => a.tipo === 'capa'));
conf('com foto sem alerta', alertasFotoLoja({ bannerUrl: 'https://x/c.jpg', logoUrl: 'https://x/l.jpg' }).length === 0);
conf('produto teste detectado', produtoPareceTeste({ nome: 'Produto Teste Simulação' }, 'Testes'));
conf('teste publico', produtoPublicoTeste({ nome: 'Produto Teste' }, ''));
conf('teste pausado nao publico', !produtoPublicoTeste({ nome: 'Produto Teste', pausado: true }, ''));
conf('oculto nao publico', produtoOcultoVitrine({ ocultoVitrine: true }) && !produtoPublicoTeste({ nome: 'Teste', ocultoVitrine: true }, ''));
conf('painel avisa teste pausar', balcao.includes('aviso-produto-teste') && balcao.includes('data-pausar-testes') && balcao.includes('alertasFotoLoja'));
const gestao = ler('js/gestao-cardapio.js'), vitrine = ler('js/vitrine.js'), pdv = ler('js/pdv.js');
conf('editor oculto', gestao.includes('ocultoVitrine') && gestao.includes('Oculto na vitrine'));
conf('vitrine esconde oculto', vitrine.includes('!produtoOcultoVitrine(p)'));
conf('pdv marca oculto', pdv.includes('só na loja'));
conf('servidor recusa oculto online', worker.includes('prod.ocultoVitrine') && worker.includes('vendido só na loja'));

// 4. PDV
conf('pdv sair visivel', pdv.includes('data-sair-visivel'));
conf('pdv saldo contexto', pdv.includes('data-saldo') && pdv.includes('maior entrada') && pdv.includes('desde'));
const css = ler('css/styles.css');
const bloco = css.slice(css.indexOf('/* v316:'));
conf('pdv foto sem cortar topo', bloco.includes('.pdv-prod-foto') && bloco.includes('object-fit: contain'));
conf('atalhos sem transbordar', bloco.includes('.pdv-atalhos { flex-wrap: wrap;'));
conf('contraste textos pequenos', bloco.includes('.gc-dica') && bloco.includes('#374151'));

// 5. Busca de função, favoritos, som
conf('busca preco acha produtos', buscarFuncoesPainel('onde muda o preço')[0].id === 'produtos');
conf('busca fechar caixa', buscarFuncoesPainel('fechar caixa').length > 0);
conf('painel busca favoritos', balcao.includes('pt-busca-funcao') && balcao.includes('dp_favoritos_') && balcao.includes('data-estrela'));
conf('som lembrado explicado', balcao.includes('Som ligado neste aparelho') && balcao.includes('escolha fica guardada'));

// 6. Ramo, Master, desfazer
conf('balcao pelo ramo', rotuloVendaBalcao({ ramo: 'petshop' }) === 'Venda no caixa' && rotuloVendaBalcao({ ramo: 'pizzaria' }).includes('Balcão'));
conf('master proxima acao teste vencendo', proximaAcaoMaster({ ass: { emTeste: true, diasRestantes: 1 }, vencendo: true }).acao === 'whatsapp');
conf('master proxima acao risco', proximaAcaoMaster({ ass: { ativa: true }, saude: { nivel: 'risco' } }).texto.includes('Ligar'));
const master = ler('js/master.js');
conf('master mostra proxima', master.includes('Próxima ação') && master.includes('proximaAcaoMaster'));
conf('desfazer nomeia', rotuloDesfazer('importação de 10 produtos', 'Rodrigo Silva').includes('importação') && rotuloDesfazer('x', 'Rodrigo Silva').includes('Rodrigo'));
conf('kds separador pelo ramo', ler('js/kds.js').includes('usaSeparacao(AppState.lojaDados)'));

console.log(`\ndiaadia-v316: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
