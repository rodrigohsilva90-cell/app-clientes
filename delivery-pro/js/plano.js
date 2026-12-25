// Situação da assinatura da loja. A MESMA conta existe no Worker — se mudar aqui, mude lá.
// loja.plano: 'teste' (até loja.trialAte) | 'essencial' | 'pro' (até loja.pagoAte + 48h de tolerância) | 'bloqueada'
// Downgrade pago (Pro→Essencial, ou Essencial assinado ainda no teste): o plano de agora continua
// até loja.planoPendenteEm e só então vale loja.planoPendente (o período já pago/grátis não é cortado).
// Lojas sem o campo "plano" (antigas) ficam liberadas.
export const CARENCIA_MS = 48 * 60 * 60 * 1000;
// Dias de teste grátis de loja nova. O Worker tem o MESMO número (DIAS_TESTE em worker/index.js): mude os dois juntos.
export const DIAS_TESTE = 30;
const DIA_MS = 24 * 60 * 60 * 1000;

const emMs = (v) => {
  if (!v) return null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  const n = Date.parse(v);
  return Number.isFinite(n) ? n : null;
};

// Recursos só do Pro (relatórios, auditoria, acerto e repasse dos motoboys): Essencial não tem.
// Teste grátis e lojas antigas sem plano ficam com o Pro. A MESMA regra existe no Worker.
// Plano que vale AGORA: se a troca agendada já chegou a hora, é o plano pendente.
export function planoEfetivo(loja, agora = Date.now()) {
  if (!loja) return null;
  const em = emMs(loja.planoPendenteEm);
  if (['essencial', 'pro'].includes(loja.planoPendente) && em && em <= agora) return loja.planoPendente;
  return loja.plano || null;
}
export function temPro(loja, agora = Date.now()) {
  return planoEfetivo(loja, agora) !== 'essencial';
}
// Quantos funcionários (além do dono), motoboys e caixas cada plano tem. O Master pode mudar por loja (loja.limites).
export const LIMITES_PLANO = { essencial: { equipe: 1, motoboys: 2, caixas: 1 }, pro: { equipe: 10, motoboys: 15, caixas: 8 } };
// O que cada plano tem, em grupos: usado no site (tabela de comparação), na janela "é do plano Pro" e na tela de assinar.
// [texto, Essencial, Pro]. Mude aqui e o site e o painel mudam juntos. A trava de verdade está em temPro (app, Worker e regras).
export const COMPARA_PLANOS = [
  { grupo: '🛍️ Vender online', resumo: 'Cardápio online, pedidos sem comissão, Pix, cupom e fidelidade', itens: [
    ['Cardápio online com seu link e QR Code', true, true],
    ['Pedidos ilimitados, sem comissão', true, true],
    ['Pix automático e QR Pix com o valor', true, true],
    ['Cupom de desconto, cashback e cartão fidelidade', true, true],
    ['Pedido agendado e avaliação depois da entrega', true, true]
  ] },
  { grupo: '🏪 Operar a loja', resumo: 'Balcão, caixa, cozinha, estoque e app do motoboy', itens: [
    ['Painel do balcão e caixa (PDV) com PIN e contagem cega', true, true],
    ['Tela da cozinha', true, true],
    ['Estoque e ficha dos clientes', true, true],
    ['Frete por distância ou bairro', true, true],
    ['App do motoboy e cliente vendo a moto no mapa', true, true]
  ] },
  { grupo: '📊 Gestão e controle', resumo: '', itens: [
    ['Relatórios de vendas, dinheiro e indicadores', false, true],
    ['Fluxo de caixa e contas a pagar', false, true],
    ['Auditoria do caixa e relatório de exceções', false, true],
    ['Acerto dos motoboys e pagamento da equipe', false, true],
    ['Mesas e app do garçom', false, true],
    ['CPF na nota (emissão de NFC-e em breve)', false, true]
  ] }
];
// 🎛 Chaves liga/desliga por loja (só o Master muda, em loja.recursos): 'on' = sempre ligado, 'off' = desligado,
// sem valor = padrão do plano (mesas: só Pro; cozinha, GPS e frete por km/área: todos). A MESMA regra está no Worker.
export const RECURSOS = [
  ['kds', '🍳', 'Tela da cozinha (KDS)'],
  ['mesas', '🍽', 'Mesas e app do garçom'],
  ['gps', '📍', 'Rastreio do motoboy (GPS)'],
  ['freteKm', '📏', 'Frete por km e áreas no mapa']
];
export function recursoLiberado(loja, chave) {
  const r = loja && loja.recursos && loja.recursos[chave];
  if (r === 'on') return true;
  if (r === 'off') return false;
  return chave === 'mesas' ? temPro(loja) : true;
}
// Frete por km/área desligado: 'distancia' e 'faixas' viram valor fixo (o fixo da loja, ou a taxa base, ou a menor faixa)
// e as áreas sem entrega deixam de valer. MESMA conta do Worker (freteSemKm).
export function freteSemKm(f) {
  if (!f) return f;
  const modo = f.modo || 'distancia';
  if (modo !== 'distancia' && modo !== 'faixas') return { ...f, areas: [] };
  const faixas = (Array.isArray(f.faixas) ? f.faixas : []).map(x => Number(x.centavos) || 0);
  const valor = Number(f.fixoCentavos) > 0 ? Number(f.fixoCentavos) : modo === 'faixas' ? (faixas.length ? Math.min(...faixas) : 0) : Number(f.baseCentavos) || 0;
  return { ...f, modo: 'fixo', fixoCentavos: valor, areas: [] };
}
export function limitesLoja(loja) {
  const base = { ...LIMITES_PLANO[temPro(loja) ? 'pro' : 'essencial'] };
  const extra = (loja && loja.limites) || {};
  for (const k of Object.keys(base)) { const n = Number(extra[k]); if (Number.isInteger(n) && n >= 0 && n <= 99) base[k] = n; }
  return base;
}

export function statusAssinatura(loja, agora = Date.now()) {
  const planoBruto = loja && loja.plano;
  if (!planoBruto) return { ativa: true, plano: 'livre' };
  if (planoBruto === 'bloqueada') return { ativa: false, plano: planoBruto, motivo: 'bloqueada' };
  const pendenteEm = emMs(loja.planoPendenteEm);
  const pendente = ['essencial', 'pro'].includes(loja.planoPendente) && pendenteEm ? loja.planoPendente : null;
  const plano = planoEfetivo(loja, agora);
  const proximo = pendente && pendenteEm > agora ? { planoPendente: pendente, planoPendenteEm: pendenteEm } : {};
  if (plano === 'teste') {
    const fim = emMs(loja.trialAte);
    if (!fim) return { ativa: true, plano, emTeste: true, ...proximo };
    return fim > agora
      ? { ativa: true, plano, emTeste: true, fim, diasRestantes: Math.ceil((fim - agora) / DIA_MS), ...proximo }
      : { ativa: false, plano, motivo: 'teste_vencido', fim };
  }
  const fim = emMs(loja.pagoAte);
  if (!fim) return { ativa: true, plano, ...proximo };
  if (fim > agora) return { ativa: true, plano, fim, diasRestantes: Math.ceil((fim - agora) / DIA_MS), ...proximo };
  if (fim + CARENCIA_MS > agora) return { ativa: true, plano, fim, emCarencia: true, ...proximo };
  return { ativa: false, plano, motivo: 'pagamento_vencido', fim };
}
