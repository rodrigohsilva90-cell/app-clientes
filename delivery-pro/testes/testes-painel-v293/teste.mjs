import { readFileSync } from 'node:fs';
const ler = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const worker = ler('worker/index.js'), balcao = ler('js/balcao.js'), pdv = ler('js/pdv.js'),
  fluxo = ler('js/fluxo-caixa.js'), ind = ler('js/indicadores.js'), repasse = ler('js/repasse.js'),
  admin = ler('js/pdv-admin.js'), kds = ler('js/kds.js'), som = ler('js/som.js'), css = ler('css/styles.css'),
  sw = ler('sw.js'), horario = ler('js/horario.js'), turno = ler('js/turno.js'), mural = ler('js/mural.js'), equipe = ler('js/equipe.js');
let ok = 0, falhas = 0; const conf = (n, c) => { c ? ok++ : (falhas++, console.log('FALHOU:', n)); };
// 1 números
conf('fluxo sobra no dia do fechamento', worker.includes('fechsSobra') && worker.includes('diaDe(n(f.fechadoEmMs)) === dia'));
conf('fluxo caixas abertos qualquer dia + em andamento', worker.includes("turnos.filter(t => t.status === 'aberto')") && worker.includes('emAndamento'));
conf('fluxo tela explica dia x turno (v296)', fluxo.includes('Dia da loja (vira às 5h, igual ao painel)') && fluxo.includes('Turno aberto inteiro'));
conf('central mesmo critério concluídos', balcao.includes("concluidos = doTurno ? doTurno.filter(p => p.status === 'concluido')") && ind.includes('Vendido no turno inteiro') && ind.includes('Em andamento (não somado)'));
conf('central desde com data', ind.includes('turno aberto'));
conf('acertos vendido hoje servidor', worker.includes('vendidoHojeCentavos'));
conf('acertos totais hoje de verdade', repasse.includes('e.vendidoHojeCentavos') && repasse.includes('Vendido nas entregas hoje') && !repasse.includes('e.vendidoCentavos + e.acertadoHoje'));
conf('faturamento só concluídos + em andamento separado', admin.includes("pedidos = todosDia.filter(p => p.status === 'concluido')") && admin.includes('Em andamento, fora do faturamento'));
conf('coluna cartão e motoboys explicados', admin.includes('<th>Cartão</th>') && admin.includes('Motoboys (saiu da gaveta)') && admin.includes('não o ganho dele'));
// 2 pausar
conf('pausar com confirmação e tempo', balcao.includes('Pausar por 15 minutos') && balcao.includes('o cliente não consegue pedir') && balcao.includes('Pausar até eu retomar'));
conf('pausa volta sozinha cliente+servidor', horario.includes('pausadaAteMs') && worker.includes('pausadaAteMs') && turno.includes('pausadaAteMs: ateMs'));
conf('retomar 1 toque', balcao.includes('if (sit.pausada) return pausarPedidos(false)'));
// 3 divergência
conf('atenção antes do vazio', ind.indexOf('desenharAtencao();') < ind.indexOf('if (!n(a.pedidos)'));
conf('longe de pedido concluído no servidor', worker.includes('longePedidos') && worker.includes('semCaixa: true'));
conf('mural abre fechamento', worker.includes('fechamentoId: f.id') && balcao.includes('abrirFechamentoSelado(e.fechamentoId)') && mural.includes('abrir[e.abrir](e)'));
// 4 separador
conf('tempo h/dias + antigo', kds.includes('tempoTexto') && kds.includes('antigo — confira se ainda vale'));
conf('origem caixa no número', kds.includes('p.terminalId'));
conf('varejo ticket só marcado', worker.includes("layoutVitrine === 'varejo'") && worker.includes('prod.vaiParaKds === true'));
conf('voltar sem confirm', !kds.includes("confirm('Sair da cozinha"));
conf('som sessão religa', som.includes('dp_som_liberado'));
conf('toast separação', pdv.includes('Mandado para a separação'));
// 5 detalhes
conf('quebra valores pedido', balcao.includes('Subtotal dos itens') && balcao.includes('pc-total-linha'));
conf('entregador e horários', balcao.includes('Entregador:') && balcao.includes('saiu às'));
conf('entregas hoje mesmo critério', admin.includes('e.entregasHoje'));
// 6 textos/contraste
conf('equipe generica por modulo', equipe.includes('conforme os módulos da sua loja')); // v321: genérico, sem presumir ramo
conf('badge contraste', css.includes('.badge { background: #111827; color: #fff;'));
conf('abas quebram linha', css.includes('.rl-periodos { flex-wrap: wrap;'));
conf('chip ativo contraste', css.includes('.rl-chip.ativo { background: #111827;'));
conf('selo só retirada', balcao.includes('só retirada') && balcao.includes('entrega própria'));
conf('teclas 1 a 5', pdv.includes('Teclas 1 a 5') && !pdv.includes('1 a 4'));
conf('alt+9 só limpar', !pdv.includes('Imprimir (Alt+9)'));
conf('confirmar só com pagamento', pdv.includes("querySelector('[data-confirmar]').disabled = falta() > 0;"));
conf('finalizar sem itens desabilitado', pdv.includes("$('[data-finalizar]').disabled = !venda.itens.length;"));
conf('busca limpa após venda', pdv.includes('limparBuscaPdv();'));
conf('sem frase defeito botão', ![balcao, pdv, ind].some(x => x.includes('não é defeito do botão')));
conf('sw v293', sw.includes("const CACHE_NAME = 'delivery-pro-v330';"));
console.log(`testes-painel-v293: ${ok} ok, ${falhas} falhas`); process.exit(falhas ? 1 : 0);
