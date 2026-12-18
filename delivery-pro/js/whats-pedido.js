// Resumo do pedido para o WhatsApp do cliente quando a loja aceita.
// Grátis: abre o WhatsApp do próprio aparelho com o texto pronto; o atendente só toca em enviar.
import { formatarCentavos } from './config.js';
import { AppState } from './router.js';

const PAGAMENTO = {
  dinheiro: 'Dinheiro', pix: 'Pix', cartao: 'Cartão', cartao_entrega: 'Cartão na entrega',
  credito: 'Crédito', debito: 'Débito'
};

// A loja pode desligar nas Configurações › Aparência (vem ligado)
export function resumoAoAceitarLigado(loja = AppState.lojaDados) {
  return !loja || loja.whatsResumoAceite !== false;
}

function numeroZap(p) {
  const n = String(p.clienteWhatsapp || '').replace(/\D/g, '');
  if (n.length < 10) return null;
  return n.startsWith('55') && n.length >= 12 ? n : '55' + n;
}

function telefoneBonito(tel) {
  const n = String(tel || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (n.length === 11) return `(${n.slice(0, 2)}) ${n[2]} ${n.slice(3, 7)}-${n.slice(7)}`;
  if (n.length === 10) return `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
  return String(tel || '');
}

export function textoResumoPedido(p, loja = AppState.lojaDados || {}, slug = AppState.slug) {
  const retirada = p.tipoEntrega === 'retirada';
  const pago = p.pagamentoStatus === 'aprovado';
  const pagamento = (PAGAMENTO[p.formaPagamento] || p.formaPagamento || '—') + (pago ? ' (já pago ✅)' : '');
  const troco = p.formaPagamento === 'dinheiro' && Number(p.trocoParaCentavos) > Number(p.totalCentavos)
    ? ` (troco para ${formatarCentavos(p.trocoParaCentavos)})` : '';
  const tempo = retirada ? (loja.tempoPreparo || '15-25 min') : (loja.tempoEstimado || '30-45 min');
  const itens = (p.itens || []).map(i => {
    const det = Array.isArray(i.detalhes) && i.detalhes.length ? ` (${i.detalhes.join(', ')})` : '';
    const preco = Number(i.unitarioCentavos) ? ` ${formatarCentavos(i.unitarioCentavos)}` : '';
    return `👉 ${i.quantidade}x ${i.nome}${det}${preco}`;
  });
  const link = `${window.location.origin}/${slug}/pedido/${encodeURIComponent(p.id)}${p.chaveAcomp ? `#k=${p.chaveAcomp}` : ''}`;
  const linhas = [
    `*NÚMERO DO PEDIDO*: ${p.numeroPedido || p.id.slice(0, 6)}`,
    `Loja: ${loja.nome || ''}`,
    `Nome do cliente: ${p.clienteNome || ''}`,
    p.clienteWhatsapp ? `Telefone: ${telefoneBonito(p.clienteWhatsapp)}` : null,
    `Forma de pagamento: ${pagamento}${troco}`,
    `Tipo de entrega: ${retirada ? 'Retirada no balcão' : 'Entrega'}`,
    retirada ? `*Pronto para retirar em: ${tempo}*` : `*Tempo estimado de entrega: ${tempo}*`,
    !retirada && p.enderecoTexto ? `Endereço para entrega: ${p.enderecoTexto}` : null,
    '',
    '*RESUMO DO PEDIDO*:',
    ...itens,
    '',
    Number(p.descontoFidelidadeCentavos) ? `🎁 Desconto fidelidade: −${formatarCentavos(p.descontoFidelidadeCentavos)}` : null,
    Number(p.descontoCupomCentavos) ? `🏷️ Cupom ${p.cupom?.codigo || ''}: −${formatarCentavos(p.descontoCupomCentavos)}` : null,
    Number(p.cashbackUsadoCentavos) ? `💸 Cashback usado: −${formatarCentavos(p.cashbackUsadoCentavos)}` : null,
    !retirada ? `*Taxa de entrega*: ${Number(p.freteCentavos) ? formatarCentavos(p.freteCentavos) : 'Grátis'}` : null,
    `*TOTAL*: ${formatarCentavos(p.totalCentavos)}`,
    '',
    'Acompanhe seu pedido através do link abaixo:',
    link
  ];
  return linhas.filter(l => l !== null).join('\n');
}

export function linkResumoWhats(p, loja, slug) {
  const numero = numeroZap(p);
  if (!numero) return null;
  return `https://wa.me/${numero}?text=${encodeURIComponent(textoResumoPedido(p, loja, slug))}`;
}
