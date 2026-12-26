// Cálculo do frete por distância. A MESMA conta existe no Worker (worker/index.js),
// que recalcula no servidor — se mudar aqui, mude lá também.
//
// loja.localizacao = { lat, lng }
// loja.frete = { baseCentavos, kmInclusos, porKmCentavos, raioMaxKm, adicionalAtivo, adicionalCentavos, adicionalTexto,
//   noturnoAtivo, noturnoCentavos, noturnoInicio: '22:00', noturnoFim: '06:00',
//   areas: [{ nome, pontos: [{lat,lng},...], sempre: bool, inicio: '20:00', fim: '06:00' }] }  (áreas sem entrega)
import { agoraNoFuso } from './horario.js';
import { recursoLiberado, freteSemKm } from './plano.js';

export const FATOR_RUAS = 1.35; // linha reta x 1,35 ≈ distância real pelas ruas

export function distanciaRetaKm(a, b) {
  const R = 6371;
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function coordsValidas(c) {
  return !!c && Number.isFinite(c.lat) && Number.isFinite(c.lng) && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180;
}

const paraMin = (t) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t || '');
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
};
// Está dentro da faixa de horário (no fuso da loja)? Faixa que "termina" antes de "começar" atravessa a meia-noite.
export function dentroDoHorario(inicio, fim, loja, data = new Date()) {
  const a = paraMin(inicio), b = paraMin(fim);
  if (a === null || b === null || a === b) return false;
  const { min } = agoraNoFuso((loja && loja.fusoHorario) || 'America/Sao_Paulo', data);
  return b > a ? (min >= a && min < b) : (min >= a || min < b);
}

// Ponto dentro do polígono (contorno desenhado no mapa)
export function pontoNaArea(p, pontos) {
  if (!Array.isArray(pontos) || pontos.length < 3) return false;
  let dentro = false;
  for (let i = 0, j = pontos.length - 1; i < pontos.length; j = i++) {
    const a = pontos[i], b = pontos[j];
    if (((a.lat > p.lat) !== (b.lat > p.lat)) && (p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng)) dentro = !dentro;
  }
  return dentro;
}

// Área sem entrega que vale agora para esse destino (ou null)
export function areaBloqueada(loja, destino, data = new Date()) {
  const areas = (loja && loja.frete && Array.isArray(loja.frete.areas)) ? loja.frete.areas : [];
  return areas.find(a => pontoNaArea(destino, a.pontos) && (a.sempre || dentroDoHorario(a.inicio, a.fim, loja, data))) || null;
}

// Adicionais valendo agora: chuva (ligado à mão) + noturno (automático pelo horário)
export function adicionaisAgora(loja, data = new Date()) {
  const f = (loja && loja.frete) || {};
  let centavos = 0;
  const textos = [];
  if (f.adicionalAtivo && Number(f.adicionalCentavos) > 0) { centavos += Number(f.adicionalCentavos); textos.push(f.adicionalTexto || 'Adicional'); }
  if (f.noturnoAtivo && Number(f.noturnoCentavos) > 0 && dentroDoHorario(f.noturnoInicio, f.noturnoFim, loja, data)) { centavos += Number(f.noturnoCentavos); textos.push('Adicional noturno'); }
  return { centavos, texto: textos.length ? textos.join(' + ') : null };
}

// Retorna: { configurado:false } | { precisaLocal:true } | { fora:true, distanciaKm } | { bloqueado:true, area, distanciaKm } | { freteCentavos, distanciaKm, adicional }
// Valor da entrega para uma distância (sem adicionais). Modos:
//  'fixo'      = mesmo valor para qualquer endereço da área
//  'distancia' = taxa base com X km incluídos + R$ por km a mais (padrão das lojas antigas)
//  'faixas'    = tabela "até N km = R$ X"
//  'gratis'    = sem taxa
//  'bairro'    = tabela por bairro (ver valorPorBairro); aqui, sem bairro, vale o menor valor da tabela
export function valorFreteKm(f, km) {
  const modo = f.modo || 'distancia';
  if (modo === 'gratis') return 0;
  if (modo === 'fixo') return Number(f.fixoCentavos) || 0;
  if (modo === 'bairro') { const v = (Array.isArray(f.bairros) ? f.bairros : []).map(b => Number(b.centavos) || 0); return v.length ? Math.min(...v) : 0; } // sem bairro: o menor valor da tabela
  if (modo === 'faixas') {
    const faixas = (Array.isArray(f.faixas) ? f.faixas : []).filter(x => Number(x.ateKm) > 0).sort((a, b) => Number(a.ateKm) - Number(b.ateKm));
    if (!faixas.length) return 0;
    const fx = faixas.find(x => km <= Number(x.ateKm)) || faixas[faixas.length - 1];
    return Number(fx.centavos) || 0;
  }
  const excedente = Math.max(0, km - (Number(f.kmInclusos) || 0));
  // arredonda o valor por km para cima, de 50 em 50 centavos
  return (Number(f.baseCentavos) || 0) + Math.ceil((excedente * (Number(f.porKmCentavos) || 0)) / 50) * 50;
}

// Modo 'bairro': tabela "bairro = R$ X". Bairro fora da lista usa o valor de "outros bairros" (ou não entrega).
// O nome é comparado sem acento, maiúscula ou pontuação ("Jd. São José" = "jd sao jose").
export const normalizarBairro = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ABREV_BAIRRO = { jd: 'jardim', jdm: 'jardim', vl: 'vila', pq: 'parque', prq: 'parque', res: 'residencial', resid: 'residencial', cj: 'conjunto', conj: 'conjunto', sta: 'santa', sto: 'santo', nsa: 'nossa', sra: 'senhora' };
export const chaveBairro = (s) => normalizarBairro(s).split(' ').map(p => ABREV_BAIRRO[p] || p).join(' ');
export function valorPorBairro(f, bairro) {
  const n = chaveBairro(bairro);
  if (!n || !f) return null;
  const b = (Array.isArray(f.bairros) ? f.bairros : []).find(x => chaveBairro(x.nome) === n);
  if (b) return { centavos: Math.max(0, Number(b.centavos) || 0), nome: b.nome };
  const outros = f.bairroOutrosCentavos;
  return outros !== null && outros !== undefined && outros !== '' && Number(outros) >= 0 ? { centavos: Number(outros), nome: null, outros: true } : null;
}

// Faixas manuais (quando o endereço não é achado no mapa): o caixa escolhe a faixa e vale o km do fim da faixa
export const FAIXAS_MANUAIS = [
  { id: 'ate2', rotulo: 'Até 2 km', km: 2 },
  { id: '2a4', rotulo: '2 a 4 km', km: 4 },
  { id: '4a7', rotulo: '4 a 7 km', km: 7 },
  { id: 'mais7', rotulo: 'Acima de 7 km', km: null }
];
export function kmDaFaixa(f, id) {
  const fx = FAIXAS_MANUAIS.find(x => x.id === id);
  if (!fx) return null;
  return fx.km != null ? fx.km : Math.max(9, Number(f && f.raioMaxKm) || 0);
}

// Limite de segurança quando a loja não configurou a distância máxima de entrega
export const LIMITE_PADRAO_KM = 50;
// destino = { lat, lng, bairro? } — no modo 'bairro' o valor vem do bairro (o mapa só confere o raio e as áreas sem entrega)
export function calcularFrete(loja, destino, data = new Date(), subtotalCentavos = 0) {
  if (loja && loja.frete && !recursoLiberado(loja, 'freteKm')) loja = { ...loja, frete: freteSemKm(loja.frete) };
  const f = loja && loja.frete;
  if (!f) return { configurado: false, freteCentavos: 0 };
  const origem = loja && loja.localizacao;
  const modo = f.modo || 'distancia';
  const porBairro = modo === 'bairro';
  // 'fixo', 'gratis' e 'bairro' não precisam do endereço da loja para o valor; 'distancia' e 'faixas' precisam
  const lojaNoMapa = coordsValidas(origem);
  if (!lojaNoMapa && !(porBairro || modo === 'fixo' || modo === 'gratis')) return { configurado: true, semLoja: true };
  // Ponto do cliente: (0,0) no meio do oceano = pino que não foi marcado de verdade
  const destinoOk = coordsValidas(destino) && !(Math.abs(destino.lat) < 1 && Math.abs(destino.lng) < 1);
  const bairro = destino && destino.bairro ? String(destino.bairro) : '';
  if (!destinoOk && !(porBairro && normalizarBairro(bairro))) return { configurado: true, precisaLocal: true };

  let km = null, distanciaKm = null;
  if (destinoOk && lojaNoMapa) {
    km = distanciaRetaKm(origem, destino) * FATOR_RUAS;
    distanciaKm = Math.round(km * 10) / 10;
    // Sem "distância máxima" configurada vale o limite de segurança de LIMITE_PADRAO_KM
    const limite = Number(f.raioMaxKm) > 0 ? Number(f.raioMaxKm) : LIMITE_PADRAO_KM;
    if (km > limite) return { configurado: true, fora: true, distanciaKm };
  }
  if (destinoOk) {
    const area = areaBloqueada(loja, destino, data);
    if (area) return { configurado: true, bloqueado: true, distanciaKm, area: { nome: area.nome || 'esta região', sempre: !!area.sempre, inicio: area.inicio, fim: area.fim } };
  }
  let base;
  if (porBairro) {
    if (!normalizarBairro(bairro)) return { configurado: true, precisaLocal: true, precisaBairro: true, distanciaKm };
    const vb = valorPorBairro(f, bairro);
    if (!vb) return { configurado: true, fora: true, foraBairro: true, bairro, distanciaKm };
    base = vb.centavos;
  } else base = valorFreteKm(f, km);

  // Frete grátis acima de um valor de pedido (opcional): zera a entrega, inclusive adicionais
  const gratisAcima = Number(f.gratisAcimaCentavos) || 0;
  if (gratisAcima > 0 && Number(subtotalCentavos) >= gratisAcima) return { configurado: true, freteCentavos: 0, distanciaKm, adicional: null, gratisPorValor: true };
  const extra = adicionaisAgora(loja, data);
  return { configurado: true, freteCentavos: base + extra.centavos, distanciaKm, adicional: extra.texto };
}

// Modo de operação da loja: 'completo' (entrega + retirada), 'retirada' (só retirada no balcão) ou
// 'propria' (entrega feita pela própria loja, sem app de motoboy). Um modo temporário ("só hoje")
// tem data de validade e volta sozinho ao modo padrão no dia seguinte.
export function modoOperacaoAtual(loja, agora = Date.now()) {
  const m = loja && loja.modoOperacao;
  const ate = m && m.ate ? (m.ate.toMillis ? m.ate.toMillis() : Date.parse(m.ate)) : null;
  if (m && ['completo', 'retirada', 'propria'].includes(m.modo) && (!ate || ate > agora)) return m.modo;
  return ['completo', 'retirada', 'propria'].includes(loja && loja.modoPadrao) ? loja.modoPadrao : 'completo';
}

// Quanto o motoboy ganha numa corrida (igual ao Worker): valor fixo, % da taxa, faixa de km ou por km
// (taxa base + R$ por km, km arredondado para cima de 0,5 em 0,5), nunca menos que o piso mínimo
// (frete grátis não tira o ganho dele) + adicional de chuva/horário nobre.
// O valor é calculado e CONGELADO quando o pedido é criado (repasseMotoboyCentavos).
export function valorTabelaFrete(loja, p) {
  const f = loja && loja.frete;
  if (!f || f.modo === 'gratis') return 0;
  if (f.modo === 'bairro') { const vb = valorPorBairro(f, (p.enderecoPartes && p.enderecoPartes.bairro) || p.bairro); return vb ? vb.centavos : 0; }
  return Number(p.distanciaKm) > 0 ? valorFreteKm(f, Number(p.distanciaKm)) : 0;
}
export const kmMeioEmMeio = (km) => Math.ceil((Number(km) || 0) * 2) / 2;
export function calcularRepasse(rep, p, loja = null) {
  // Loja sem regra própria de repasse: o motoboy ganha a taxa de entrega do pedido. Frete grátis para o
  // cliente não zera o motoboy: vale o que a entrega custaria pela tabela de frete da loja.
  if (!rep || !rep.tipo) {
    let v = Number(p.freteCentavos) || 0;
    if (!v) v = valorTabelaFrete(loja, p);
    if (p.adicionalChuva) v += Number(rep && rep.adicionalChuvaCentavos) || 0;
    return Math.max(0, Math.round(v));
  }
  let v;
  if (rep.tipo === 'taxa') v = Math.round((Number(p.freteCentavos) || valorTabelaFrete(loja, p)) * (Number(rep.percentualTaxa) || 100) / 100);
  else if (rep.tipo === 'faixas') {
    const km = Number(p.distanciaKm) || 0;
    const faixas = (Array.isArray(rep.faixas) ? rep.faixas : []).filter(f => Number(f.centavos) >= 0).sort((a, b) => Number(a.ateKm) - Number(b.ateKm));
    const f = faixas.find(x => km <= Number(x.ateKm)) || faixas[faixas.length - 1];
    v = f ? Number(f.centavos) || 0 : 0;
  } else if (rep.tipo === 'km') v = (Number(rep.taxaBaseCentavos) || 0) + Math.round(kmMeioEmMeio(p.distanciaKm) * (Number(rep.porKmCentavos) || 0));
  else v = Number(rep.porEntregaCentavos) || 0;
  v = Math.max(v, Number(rep.minimoCentavos) || 0);
  if (p.adicionalChuva) v += Number(rep.adicionalChuvaCentavos) || 0;
  return Math.max(0, Math.round(v));
}

// Os 4 estados do frete de um pedido de entrega (igual ao Worker):
//  frete_calculado (pedido criado) → frete_reservado (aceito / em preparo / na rua) →
//  frete_devido (entregue: entra no "A receber" do motoboy) → frete_quitado (pago no acerto)
export function estadoFrete(p) {
  if (!p) return null;
  if (p.acertoId || p.repasseMotoboyStatus === 'pago') return 'frete_quitado';
  if (p.status === 'concluido' || (p.status === 'ocorrencia' && p.motoboyId) || (p.status === 'cancelado' && p.manterRepasse)) return 'frete_devido';
  if (['preparo', 'pronto', 'entrega'].includes(p.status)) return 'frete_reservado';
  return 'frete_calculado';
}

// Estoque (igual ao Worker): com "repor todo dia", o primeiro movimento do dia começa da quantidade cheia
export function diaDaLoja(loja, data = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: (loja && loja.fusoHorario) || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(data);
}
export function estoqueAtual(prod, loja) {
  if (Number(prod.estoqueDiario) > 0 && prod.estoqueRepostoEm !== diaDaLoja(loja)) return Number(prod.estoqueDiario);
  return Number(prod.estoque) || 0;
}
// Palavras de restaurante viram palavras de loja quando o tipo da loja é Varejo (roupa, sapato, mercadinho...)
export const ehVarejo = (loja) => Boolean(loja && loja.layoutVitrine === 'varejo');
// v308: o vocabulário segue o RAMO da loja, não só o layout da vitrine —
// pet shop/mercadinho/farmácia/roupas/calçados/adega separam, não cozinham,
// mesmo se a vitrine estiver no layout de gastronomia.
const RAMOS_SEPARACAO = new Set(['petshop', 'mercadinho', 'farmacia', 'roupas', 'calcados', 'adega']);
export const usaSeparacao = (loja) => ehVarejo(loja) || Boolean(loja && RAMOS_SEPARACAO.has(String(loja.ramo || '').toLowerCase()));
export const rotuloPreparo = (loja) => (usaSeparacao(loja)
  ? { nome: 'separação', titulo: 'Separação', icone: '🧺', sem: '🥤 sem separação' }
  : { nome: 'cozinha', titulo: 'Cozinha', icone: '🍳', sem: '🥤 sem cozinha' });
export function textoLoja(texto, loja) {
  if (ehVarejo(loja)) {
    return String(texto)
      .replace(/Cardápio/g, 'Catálogo').replace(/cardápio/g, 'catálogo')
      .replace(/Cozinha/g, 'Separação').replace(/cozinha/g, 'separação')
      .replace(/Comanda/g, 'Pedido').replace(/comanda/g, 'pedido')
      .replace(/🍕/g, '🏷️');
  }
  if (usaSeparacao(loja)) return String(texto).replace(/Cozinha/g, 'Separação').replace(/cozinha/g, 'separação');
  return texto;
}
// v308: pausado (a loja tirou de venda) é diferente de esgotado (acabou o estoque).
// Produto novo nasce pausado (rascunho) e só vai à venda com nome e preço válidos.
export const produtoPausado = (prod) => Boolean(prod && prod.pausado);
export function precoValidoProduto(prod) {
  if (!prod) return false;
  if (Number.isInteger(Number(prod.precoCentavos)) && Number(prod.precoCentavos) > 0) return true;
  const grupos = Array.isArray(prod.grupos) ? prod.grupos : [];
  const tam = grupos.find(g => g && g.tipo === 'tamanho');
  if (tam && (tam.opcoes || []).length && tam.opcoes.every(o => Number(o && o.precoCentavos) > 0)) return true;
  // Pizza por sabor e afins: preço nas opções de um grupo obrigatório
  return grupos.some(g => g && Number(g.minimo) > 0 && (g.opcoes || []).some(o => Number(o && o.precoCentavos) > 0));
}
export function faltaNoProduto(prod) {
  if (!prod || !String(prod.nome || '').trim()) return 'nome';
  if (!precoValidoProduto(prod)) return 'preco';
  return null;
}
// v308: reserva quando o produto não tem foto — emoji da categoria ou as
// iniciais do produto, sempre sobre um fundo colorido (nunca espaço vazio).
const CORES_RESERVA = ['#dbeafe', '#dcfce7', '#fef3c7', '#fce7f3', '#e0e7ff', '#ffedd5', '#ccfbf1', '#f3e8ff'];
export function reservaFotoProduto(prod, categoria) {
  const nomeCat = String((categoria && categoria.nome) || '');
  const emoji = (nomeCat.match(/\p{Extended_Pictographic}\uFE0F?/u) || [])[0] || '';
  const nome = String((prod && prod.nome) || '').trim();
  const iniciais = nome.split(/\s+/).filter(w => /^[\p{L}\p{N}]/u.test(w) && w.length > 2).slice(0, 2).map(w => w[0]).join('').toUpperCase()
    || nome.charAt(0).toUpperCase() || '?';
  let h = 0;
  for (const ch of `${nomeCat}|${nome}`) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return { texto: emoji || iniciais, cor: CORES_RESERVA[h % CORES_RESERVA.length], emoji: Boolean(emoji) };
}
// Estoque por tamanho/cor (varejo): estoqueGrade = { "Tamanho|Cor": qtd } ("-" quando o produto não tem o grupo)
export const usaGrade = (p) => Boolean(p && p.controlarGrade && p.estoqueGrade && typeof p.estoqueGrade === 'object');
export const chaveGradeNomes = (tamanho, cor) => `${tamanho == null ? '-' : String(tamanho).trim()}|${cor == null ? '-' : String(cor).trim()}`;
export const totalGrade = (p) => Object.values(p.estoqueGrade || {}).reduce((a, n) => a + Math.max(0, Number(n) || 0), 0);
// v309: estoque só muda quando o campo de estoque foi mexido nesta tela.
// Pausar, trocar preço ou salvar qualquer outra coisa nunca apaga o controle
// nem a quantidade que estão no servidor (a pausa antiga zerava o estoque e
// o salvar seguinte gravava a perda por cima).
export function preservarEstoqueServidor(produtos, doServidor, estoqueEditado) {
  const editados = estoqueEditado instanceof Set ? estoqueEditado : new Set(estoqueEditado || []);
  const servidor = new Map((doServidor || []).filter(x => x && x.id).map(x => [x.id, x]));
  return (produtos || []).map(x => {
    const sv = servidor.get(x.id);
    if (!sv || editados.has(x.id)) return x;
    if (x.controlarGrade && sv.estoqueGrade) return { ...x, estoqueGrade: Object.fromEntries(Object.keys(x.estoqueGrade || {}).map(k => [k, k in sv.estoqueGrade ? Number(sv.estoqueGrade[k]) || 0 : x.estoqueGrade[k]])) };
    if (sv.controlarGrade && sv.estoqueGrade && !x.controlarEstoque && !x.controlarGrade) return { ...x, controlarGrade: true, estoqueGrade: { ...sv.estoqueGrade } };
    if (sv.controlarEstoque && !x.controlarEstoque && !x.controlarGrade) return { ...x, controlarEstoque: true, estoque: Number(sv.estoque) || 0, ...(Number(sv.estoqueDiario) > 0 ? { estoqueDiario: Number(sv.estoqueDiario) } : {}), ...(sv.estoqueRepostoEm ? { estoqueRepostoEm: sv.estoqueRepostoEm } : {}) };
    if (x.controlarEstoque) return { ...x, estoque: Number(sv.estoque) || 0, ...(sv.estoqueRepostoEm ? { estoqueRepostoEm: sv.estoqueRepostoEm } : {}) };
    return x;
  });
}
// v310: Produtos e preços fácil — chave Básico/Completo e atalhos da lista.
// Estoque visível: quantidade que a lista mostra (grade soma as combinações;
// "repor todo dia" vale a quantidade cheia no primeiro movimento do dia).
export const LIMITE_ESTOQUE_BAIXO_PADRAO = 5;
// v320: estoque de segurança — o dono é avisado ao ENTRAR no limite, antes
// de esgotar. Produto sem limite próprio usa o padrão da tela (5 un.).
export const ESTOQUE_SEGURANCA_PADRAO = LIMITE_ESTOQUE_BAIXO_PADRAO;
export function limiteSegurancaProduto(prod, padrao = ESTOQUE_SEGURANCA_PADRAO) {
  const bruto = prod && prod.estoqueSeguranca;
  const n = bruto === undefined || bruto === null || bruto === '' ? Number(padrao) : Number(bruto);
  return Number.isFinite(n) ? Math.min(999, Math.max(0, Math.round(n))) : ESTOQUE_SEGURANCA_PADRAO;
}
export function limiteSegurancaInsumoPadrao(unidade = 'un') {
  return ({ un: 5, kg: 1, g: 500, L: 1, ml: 500 })[unidade] ?? 5;
}
export function limiteSegurancaInsumo(insumo) {
  const bruto = insumo && insumo.limite;
  const n = bruto === undefined || bruto === null || bruto === ''
    ? limiteSegurancaInsumoPadrao(insumo && insumo.unidade) : Number(bruto);
  return Number.isFinite(n) ? Math.max(0, Math.round(n * 1000) / 1000) : limiteSegurancaInsumoPadrao(insumo && insumo.unidade);
}
// Cruzou = estava acima do limite e ficou nele/abaixo (zero incluído).
// Limite 0 desliga o aviso de segurança; já estar abaixo não repete.
export function cruzouEstoqueSeguranca(antes, depois, limite) {
  const lim = Number(limite) || 0;
  return lim > 0 && Number(antes) > lim && Number(depois) <= lim;
}
export function entrouEstoqueSeguranca(saldo, limite) {
  const lim = Number(limite) || 0;
  return lim > 0 && Number(saldo) <= lim;
}
export function quantidadeEstoqueProduto(prod, loja) {
  if (!prod) return null;
  if (usaGrade(prod)) return totalGrade(prod);
  if (prod.controlarEstoque) return estoqueAtual(prod, loja);
  return null; // sem controle: não inventa quantidade
}
export function seloEstoqueProduto(prod, loja, limite = LIMITE_ESTOQUE_BAIXO_PADRAO) {
  const qtd = quantidadeEstoqueProduto(prod, loja);
  if (qtd === null) return null;
  const lim = limiteSegurancaProduto(prod, limite);
  if (qtd <= 0) return { tipo: 'esgotado', qtd: 0, texto: '⛔ esgotado' };
  if (qtd <= lim) return { tipo: 'baixo', qtd, texto: qtd === 1 ? '⚠️ resta 1' : `⚠️ restam ${qtd}` };
  return { tipo: 'ok', qtd, texto: `📦 ${qtd} em estoque` };
}
export const estoqueBaixoProduto = (prod, loja, limite) => {
  const selo = seloEstoqueProduto(prod, loja, limite);
  return Boolean(selo && selo.tipo !== 'ok');
};

// v320: tela Estoque completa — todos os produtos contam, com ou sem controle.
export const controlaEstoque = (prod) => Boolean(prod && (prod.controlarEstoque || usaGrade(prod)));
export function situacaoEstoque(qtd, limite = LIMITE_ESTOQUE_BAIXO_PADRAO) {
  const lim = Math.min(999, Math.max(0, Math.round(Number(limite) || 0)));
  const q = Math.round(Number(qtd) || 0);
  return q <= 0 ? 'esg' : q <= lim ? 'aca' : 'ok';
}
export function resumoEstoqueLoja(produtos, loja, limite = LIMITE_ESTOQUE_BAIXO_PADRAO) {
  const r = { total: 0, esg: 0, aca: 0, ok: 0, semControle: 0, controlados: 0 };
  for (const prod of produtos || []) {
    r.total++;
    if (!controlaEstoque(prod)) { r.semControle++; continue; }
    r.controlados++;
    const lim = limiteSegurancaProduto(prod, limite);
    if (usaGrade(prod)) {
      const qs = Object.values(prod.estoqueGrade || {}).map(q => Math.round(Number(q) || 0));
      const total = qs.reduce((a, q) => a + Math.max(0, q), 0);
      r[total <= 0 ? 'esg' : qs.some(q => situacaoEstoque(q, lim) !== 'ok') ? 'aca' : 'ok']++;
    } else r[situacaoEstoque(quantidadeEstoqueProduto(prod, loja), lim)]++;
  }
  return r;
}
const semAcentoEstoque = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function achaProdutoEstoque(prod, termo) {
  const t = semAcentoEstoque(termo).trim();
  if (!t) return true;
  const digitos = t.replace(/\D/g, '');
  if (digitos.length >= 4 && [prod.codigoBarras, prod.codigo].some(c => String(c || '').replace(/\D/g, '') === digitos)) return true;
  return semAcentoEstoque([prod.nome, prod.codigo, prod.codigoBarras].filter(Boolean).join(' ')).includes(t);
}
// v320: insumos (não vão para a vitrine) e ficha técnica do produto.
// Ex.: X-burger consome pão 1 un, carne 0,15 kg, queijo 1 un por venda.
export const UNIDADES_INSUMO = ['un', 'kg', 'g', 'L', 'ml'];
export const arredondarInsumo = (q) => Math.round((Number(q) || 0) * 1000) / 1000;
export function formatarQtdInsumo(q, unidade = 'un') {
  const n = arredondarInsumo(q);
  return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${unidade}`;
}
export function disponivelReceita(prod, insumos) {
  if (!temReceita(prod)) return null;
  const mapa = new Map((insumos || []).map(i => [i.id, i]));
  let disp = Infinity;
  for (const r of prod.receita) {
    const ins = mapa.get(r.insumoId);
    const qtd = Number(r.qtd);
    if (!ins || !(qtd > 0)) return 0; // insumo sumiu: não dá para montar
    disp = Math.min(disp, Math.floor((Number(ins.saldo) || 0) / qtd + 1e-9));
  }
  return Math.max(0, disp === Infinity ? 0 : disp);
}
export function consumoReceita(produtos, itens) {
  const mapa = new Map((produtos || []).map(p => [p.id, p]));
  const consumo = {};
  for (const i of itens || []) {
    const prod = mapa.get(i.produtoId);
    if (!temReceita(prod)) continue;
    for (const r of prod.receita) {
      if (!r.insumoId || !(Number(r.qtd) > 0)) continue;
      consumo[r.insumoId] = arredondarInsumo((consumo[r.insumoId] || 0) + Number(r.qtd) * (Number(i.quantidade) || 0));
    }
  }
  return consumo;
}
export function situacaoInsumo(insumo) {
  const saldo = Number(insumo && insumo.saldo) || 0;
  const limite = limiteSegurancaInsumo(insumo);
  return saldo <= 0 ? 'esg' : entrouEstoqueSeguranca(saldo, limite) ? 'aca' : 'ok';
}
export function custoReceitaCentavos(prod, insumos) {
  if (!temReceita(prod)) return null;
  const mapa = new Map((insumos || []).map(i => [i.id, i]));
  let total = 0;
  for (const r of prod.receita) {
    const ins = mapa.get(r.insumoId);
    if (!ins) return null;
    total += (Number(ins.custoCentavos) || 0) * (Number(r.qtd) || 0);
  }
  return Math.round(total);
}
export function diferencaContagem(atual, contado) {
  const a = Math.round(Number(atual) || 0), c = Math.round(Number(contado));
  if (!Number.isFinite(c) || c < 0 || c > 100000) return null;
  const dif = c - a;
  return { atual: a, contado: c, diferenca: dif,
    texto: dif === 0 ? `Tem ${a} un. e você contou ${c}: bateu, nada muda.`
      : dif > 0 ? `Tem ${a} un. e você contou ${c}: sobraram ${dif} un.`
      : `Tem ${a} un. e você contou ${c}: faltaram ${Math.abs(dif)} un.` };
}
// Filtros rápidos da lista de produtos
export function passaFiltroProduto(prod, filtro, loja, limite, custos = {}) {
  if (!filtro || filtro === 'todos') return true;
  if (filtro === 'pausados') return produtoPausado(prod);
  if (filtro === 'sem-foto') return !String((prod && prod.imagemUrl) || '').trim();
  if (filtro === 'estoque') return estoqueBaixoProduto(prod, loja, limite);
  // v314: margem — sem custo cadastrado e preço abaixo do custo
  if (filtro === 'sem-custo') return Number(prod && prod.precoCentavos) > 0 && !(Number(custos[prod && prod.id]) > 0);
  if (filtro === 'abaixo-custo') return precoAbaixoDoCusto(prod, custos[prod && prod.id]);
  return true;
}
// O que está ativo no Completo e fica escondido no Básico (aviso discreto;
// nada se perde nem deixa de valer ao trocar a chave)
export function ocultosAtivosProduto(prod, custoCentavos = 0) {
  if (!prod) return [];
  const out = [];
  const grupos = Array.isArray(prod.grupos) ? prod.grupos : [];
  if (prod.oferta && Number(prod.oferta.precoCentavos) > 0) out.push('oferta do dia ligada');
  if (Number(prod.precoAtacadoCentavos) > 0) out.push('preço de atacado');
  if (Number(custoCentavos) > 0) out.push('custo anotado');
  // v311: código de barras aparece também no Básico (com câmera), então não é oculto
  if (prod.codigo) out.push('código curto');
  if (grupos.some(g => g && g.tipo === 'tamanho')) out.push('tamanhos com preço');
  if (grupos.some(g => g && g.tipo === 'cor')) out.push('cores');
  const opcoes = grupos.filter(g => g && g.tipo !== 'tamanho' && g.tipo !== 'cor').length;
  if (opcoes) out.push(opcoes === 1 ? '1 grupo de opções' : `${opcoes} grupos de opções`);
  if (usaGrade(prod)) out.push('estoque por tamanho/cor');
  else if (Number(prod.estoqueDiario) > 0) out.push('repor estoque todo dia');
  if (typeof prod.vaiParaKds === 'boolean') out.push('regra própria de separação/cozinha');
  if (Array.isArray(prod.fotos) && prod.fotos.length > 1) out.push('fotos extras');
  if (prod.destaque) out.push('destaque na vitrine');
  if (prod.seloNovo) out.push('selo de novo');
  if (prod.unidadeVenda && prod.unidadeVenda !== 'un') out.push(`venda por ${prod.unidadeVenda}`);
  return out;
}
// Exemplos pelo ramo da loja: pet shop não sugere pizza
const EXEMPLOS_RAMO = {
  petshop: { nome: 'Ex: Ração para cães adultos 15kg', descricao: 'Ex: sabor frango, para cães de porte médio', categoria: 'Ex: Rações, Brinquedos, Higiene', tamanhos: 'Ex.: 1kg, 3kg, 10kg', cores: 'Ex.: Vermelho, Azul, Preto', grupo: 'Ex: Tamanho da embalagem', opcao: 'Ex: 1kg' },
  mercadinho: { nome: 'Ex: Arroz branco 5kg', descricao: 'Ex: pacote de 5kg, tipo 1', categoria: 'Ex: Mercearia, Bebidas, Limpeza', tamanhos: 'Ex.: 1kg, 5kg', cores: 'Ex.: Branco, Azul', grupo: 'Ex: Embalagem', opcao: 'Ex: Pacote' },
  farmacia: { nome: 'Ex: Dipirona 500mg (20 comprimidos)', descricao: 'Ex: caixa com 20 comprimidos', categoria: 'Ex: Remédios, Higiene, Vitaminas', tamanhos: 'Ex.: 10 un., 20 un.', cores: 'Ex.: Branco', grupo: 'Ex: Apresentação', opcao: 'Ex: Caixa' },
  roupas: { nome: 'Ex: Camiseta básica algodão', descricao: 'Ex: 100% algodão, gola redonda', categoria: 'Ex: Camisetas, Calças, Vestidos', tamanhos: 'Ex.: P, M, G, GG', cores: 'Ex.: Preto, Branco, Azul', grupo: 'Ex: Modelagem', opcao: 'Ex: Slim' },
  calcados: { nome: 'Ex: Tênis corrida masculino', descricao: 'Ex: solado macio, para corrida e caminhada', categoria: 'Ex: Tênis, Sandálias, Botas', tamanhos: 'Ex.: 38, 39, 40, 41', cores: 'Ex.: Preto, Branco', grupo: 'Ex: Numeração', opcao: 'Ex: 40' },
  adega: { nome: 'Ex: Cerveja long neck 330ml', descricao: 'Ex: gelada, pronta para beber (+18)', categoria: 'Ex: Cervejas, Vinhos, Gelo', tamanhos: 'Ex.: Lata, Long neck, Litrão', cores: 'Ex.: Dourada', grupo: 'Ex: Embalagem', opcao: 'Ex: Unidade' },
  pizzaria: { nome: 'Ex: Pizza Grande', descricao: 'Ex: 8 fatias, molho artesanal', categoria: 'Ex: Pizzas, Bebidas, Sobremesas', tamanhos: 'Ex.: Broto, Grande', cores: 'Ex.: Preto, Branco', grupo: 'Ex: Sabores', opcao: 'Ex: Calabresa' },
  hamburgueria: { nome: 'Ex: X-Burger', descricao: 'Ex: pão, hambúrguer 150g e queijo', categoria: 'Ex: Lanches, Porções, Bebidas', tamanhos: 'Ex.: Simples, Duplo', cores: 'Ex.: Preto, Branco', grupo: 'Ex: Adicionais', opcao: 'Ex: Bacon' },
  acai: { nome: 'Ex: Açaí 500ml', descricao: 'Ex: com leite ninho e morango', categoria: 'Ex: Açaí, Cremes, Bebidas', tamanhos: 'Ex.: 300ml, 500ml, 700ml', cores: 'Ex.: Roxo', grupo: 'Ex: Acompanhamentos', opcao: 'Ex: Leite ninho' },
  marmitaria: { nome: 'Ex: Marmita executiva', descricao: 'Ex: arroz, feijão, frango grelhado e salada', categoria: 'Ex: Marmitas, Bebidas, Sobremesas', tamanhos: 'Ex.: Pequena, Média, Grande', cores: 'Ex.: Branco', grupo: 'Ex: Acompanhamentos', opcao: 'Ex: Farofa' }
};
// Exemplo de insumo pelo ramo: pet shop nao ve X-burger (v327)
const EXEMPLOS_INSUMO_RAMO = {
  petshop: { produto: 'kit banho', insumos: 'shampoo pet 0,05 L, condicionador 0,03 L e toalha 1 un' },
  mercadinho: { produto: 'cesta basica montada', insumos: 'arroz 1 un, feijao 1 un e oleo 1 un' },
  farmacia: { produto: 'kit curativo', insumos: 'gaze 2 un, esparadrapo 1 un e antisseptico 0,02 L' },
  roupas: { produto: 'conjunto', insumos: 'camiseta 1 un e bermuda 1 un' },
  calcados: { produto: 'kit corrida', insumos: 'tenis 1 un e meia 1 un' },
  adega: { produto: 'combo festa', insumos: 'cerveja 6 un, gelo 1 kg e copo 6 un' },
  pizzaria: { produto: 'pizza grande', insumos: 'massa 1 un, molho 0,15 kg e mussarela 0,2 kg' },
  hamburgueria: { produto: 'X-burger', insumos: 'pao 1 un, carne 0,15 kg e queijo 1 un' },
  acai: { produto: 'acai 500ml', insumos: 'polpa de acai 0,4 kg, leite ninho 0,03 kg e morango 0,05 kg' },
  marmitaria: { produto: 'marmita executiva', insumos: 'arroz 0,2 kg, feijao 0,15 kg e frango 0,12 kg' }
};
export function exemplosInsumoDoRamo(loja) {
  const ramo = String((loja && loja.ramo) || '').toLowerCase();
  return EXEMPLOS_INSUMO_RAMO[ramo] || { produto: 'produto pronto', insumos: 'insumo A 1 un e insumo B 0,1 kg' };
}
export function exemplosDoRamo(loja) {
  const ramo = String((loja && loja.ramo) || '').toLowerCase();
  if (EXEMPLOS_RAMO[ramo]) return EXEMPLOS_RAMO[ramo];
  return usaSeparacao(loja)
    ? { nome: 'Ex: Nome do produto', descricao: 'Ex: tamanho, peso ou o que vem na embalagem', categoria: 'Ex: Categoria do produto', tamanhos: 'Ex.: P, M, G', cores: 'Ex.: Preto, Branco, Azul', grupo: 'Ex: Opções do produto', opcao: 'Ex: Opção' }
    : EXEMPLOS_RAMO.pizzaria;
}
// Ajuste de preço em massa (categoria): +% ou +R$ (pode ser negativo).
// Ajusta o preço base, os tamanhos e a oferta junto (a oferta continua mais
// barata que o normal). Devolve a prévia [{id, nome, de, para}] sem mexer
// nos produtos; aplicarAjustePrecos grava de verdade.
function precoAjustado(centavos, tipo, valor) {
  const de = Math.round(Number(centavos) || 0);
  if (de <= 0) return de;
  const para = tipo === 'percentual' ? Math.round(de * (1 + Number(valor) / 100)) : de + Math.round(Number(valor) || 0);
  return Math.max(1, para);
}
export function previaAjustePrecos(produtos, tipo, valor) {
  return (produtos || []).map(p => {
    const tam = (p.grupos || []).find(g => g && g.tipo === 'tamanho');
    const de = tam ? Math.min(...(tam.opcoes || []).map(o => Number(o.precoCentavos) || 0).filter(v => v > 0), Infinity)
      : Math.round(Number(p.precoCentavos) || 0);
    if (!Number.isFinite(de) || de <= 0) return null;
    return { id: p.id, nome: p.nome || '(sem nome)', de, para: precoAjustado(de, tipo, valor), temOferta: Boolean(p.oferta && Number(p.oferta.precoCentavos) > 0), comTamanhos: Boolean(tam) };
  }).filter(Boolean);
}
export function aplicarAjustePrecos(produtos, tipo, valor) {
  const previa = previaAjustePrecos(produtos, tipo, valor);
  const ids = new Set(previa.map(x => x.id));
  (produtos || []).forEach(p => {
    if (!ids.has(p.id)) return;
    if (Number(p.precoCentavos) > 0) p.precoCentavos = precoAjustado(p.precoCentavos, tipo, valor);
    (p.grupos || []).filter(g => g && g.tipo === 'tamanho').forEach(g => (g.opcoes || []).forEach(o => { o.precoCentavos = precoAjustado(o.precoCentavos, tipo, valor); }));
    if (p.oferta && Number(p.oferta.precoCentavos) > 0) p.oferta.precoCentavos = precoAjustado(p.oferta.precoCentavos, tipo, valor);
  });
  return previa;
}
// v320: produto com ficha técnica esgota quando falta insumo para montar
// (receitaDisponivel é calculado pelo servidor a cada movimento de insumo).
export const temReceita = (prod) => Array.isArray(prod && prod.receita) && prod.receita.some(r => r && r.insumoId && Number(r.qtd) > 0);
export const esgotadoAgora = (prod, loja) => (temReceita(prod) && prod.receitaDisponivel != null && Number(prod.receitaDisponivel) <= 0)
  || (usaGrade(prod) ? totalGrade(prod) <= 0 : Boolean(prod.controlarEstoque) && estoqueAtual(prod, loja) <= 0);

// v312: padrão de foto. A foto enviada nunca é esticada nem espremida: o
// enquadramento corta um retângulo na proporção exata do destino (produto
// quadrado, logo quadrada, capa deitada) e só diminui — foto pequena nunca
// é ampliada (ampliar borra). Qualidade alta em WebP (JPEG reserva).
export const PADRAO_FOTO = {
  produto: { largura: 1200, altura: 1200, rotulo: 'quadrada 1200×1200', bytesAlvo: 400 * 1024, minimoBom: 800 },
  logo: { largura: 800, altura: 800, rotulo: 'quadrada 800×800', bytesAlvo: 250 * 1024, minimoBom: 512 },
  capa: { largura: 1600, altura: 900, rotulo: 'deitada 1600×900', bytesAlvo: 420 * 1024, minimoBom: 1200 }
};
export const padraoFoto = (tipo) => PADRAO_FOTO[tipo] || PADRAO_FOTO.produto;
const limitar = (v, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(v)) ? Number(v) : min));
// Retângulo de corte na foto original (já girada) para o destino, com zoom
// (1 = maior corte possível, até 4) e foco (0..1). destino = tamanho final
// gravado: nunca maior que o corte (sem ampliar) nem maior que o padrão.
export function enquadramentoFoto(largura, altura, tipo = 'produto', { zoom = 1, focoX = 0.5, focoY = 0.5 } = {}) {
  const pad = padraoFoto(tipo);
  const L = Math.max(1, Math.round(Number(largura) || 1));
  const A = Math.max(1, Math.round(Number(altura) || 1));
  const proporcao = pad.largura / pad.altura;
  const z = limitar(zoom, 1, 4);
  let sw = Math.min(L, A * proporcao) / z;
  let sh = sw / proporcao;
  if (sh > A) { sh = A / z; sw = sh * proporcao; }
  const fx = limitar(focoX, 0, 1), fy = limitar(focoY, 0, 1);
  const sx = limitar(fx * L - sw / 2, 0, Math.max(0, L - sw));
  const sy = limitar(fy * A - sh / 2, 0, Math.max(0, A - sh));
  const escala = Math.min(1, pad.largura / sw, pad.altura / sh);
  const destinoLargura = Math.max(1, Math.round(sw * escala));
  const destinoAltura = Math.max(1, Math.round(sh * escala));
  return {
    sx, sy, sw, sh, zoom: z, focoX: fx, focoY: fy,
    destinoLargura, destinoAltura,
    ampliou: destinoLargura > sw + 1 || destinoAltura > sh + 1,
    pequena: Math.min(sw, sh * proporcao) < pad.minimoBom,
    proporcaoDestino: destinoLargura / destinoAltura
  };
}
// Arrastar na tela vira foco novo: dx/dy em pixels da área de enquadrar.
export function focoAposArrastar(enq, largura, altura, dx, dy, larguraTela, alturaTela) {
  const L = Math.max(1, Number(largura) || 1), A = Math.max(1, Number(altura) || 1);
  return {
    focoX: limitar(enq.focoX - (Number(dx) || 0) * (enq.sw / Math.max(1, larguraTela)) / L, 0, 1),
    focoY: limitar(enq.focoY - (Number(dy) || 0) * (enq.sh / Math.max(1, alturaTela)) / A, 0, 1)
  };
}
export function avisoFotoPequena(largura, altura, tipo = 'produto') {
  const enq = enquadramentoFoto(largura, altura, tipo);
  if (!enq.pequena) return '';
  return `Esta foto é pequena (${Math.round(largura)}×${Math.round(altura)}). Ela entra sem ampliar, para não borrar, mas pode ficar menos nítida na tela grande do cliente. Se tiver a foto maior, prefira ela.`;
}
export const orientacaoFoto = (tipo = 'produto') =>
  `Foto ${padraoFoto(tipo).rotulo}, JPG, PNG ou WebP. Você enquadra antes de salvar; a foto nunca é esticada nem espremida.`;

// ================= v314: margem, histórico, oferta, modelos, conflito =====
// Margem: custo (só o dono vê) vira lucro em R$ e % sobre o preço de venda.
export function margemProduto(precoCentavos, custoCentavos) {
  const preco = Math.round(Number(precoCentavos) || 0);
  const custo = Math.round(Number(custoCentavos) || 0);
  if (!(preco > 0) || !(custo > 0)) return null;
  const lucroCentavos = preco - custo;
  return { precoCentavos: preco, custoCentavos: custo, lucroCentavos,
    percentual: Math.round(lucroCentavos / preco * 100), abaixoDoCusto: preco <= custo };
}
export const precoAbaixoDoCusto = (prod, custoCentavos) => {
  const m = margemProduto(prod && prod.precoCentavos, custoCentavos);
  return Boolean(m && m.abaixoDoCusto);
};
// Margem média da categoria: média do % de quem tem custo e preço;
// quem não tem custo é contado à parte (nunca entra como zero).
export function margemMediaCategoria(produtos, custos = {}) {
  const margens = [];
  let semCusto = 0, abaixo = 0;
  for (const p of produtos || []) {
    const m = margemProduto(p && p.precoCentavos, custos[p && p.id]);
    if (!m) { if (Number(p && p.precoCentavos) > 0) semCusto++; continue; }
    margens.push(m.percentual);
    if (m.abaixoDoCusto) abaixo++;
  }
  return { percentual: margens.length ? Math.round(margens.reduce((a, b) => a + b, 0) / margens.length) : null,
    comCusto: margens.length, semCusto, abaixoDoCusto: abaixo };
}

// Histórico por produto: o que mudou, de → para. A MESMA conta existe no
// Worker (historicoDeCatalogosServidor) — se mudar aqui, mude lá.
const textoCentavosHist = (c) => `R$ ${((Number(c) || 0) / 100).toFixed(2).replace('.', ',')}`;
export function textoOfertaHist(oferta) {
  if (!oferta || !(Number(oferta.precoCentavos) > 0)) return 'sem oferta';
  const partes = [textoCentavosHist(oferta.precoCentavos)];
  if (Array.isArray(oferta.dias) && oferta.dias.length) partes.push(oferta.dias.join(', '));
  if (oferta.inicioEm || oferta.fimEm) partes.push(`${oferta.inicioEm ? String(oferta.inicioEm).slice(0, 16).replace('T', ' ') : '…'} até ${oferta.fimEm ? String(oferta.fimEm).slice(0, 16).replace('T', ' ') : '…'}`);
  if (Number(oferta.limiteQtd) > 0) partes.push(`limite ${Math.round(Number(oferta.limiteQtd))} un.`);
  return partes.join(' · ');
}
const estoqueTextoHist = (p) => {
  if (!p) return 'sem controle';
  if (usaGrade(p)) return `${totalGrade(p)} un. (por tamanho/cor)`;
  if (p.controlarEstoque) return `${Math.round(Number(p.estoque) || 0)} un.`;
  return 'sem controle';
};
export function diferencasProduto(antes, depois) {
  const out = [];
  if (!antes && depois) { out.push({ campo: 'novo', rotulo: 'Produto criado', de: '', para: String(depois.nome || '') }); return out; }
  if (antes && !depois) { out.push({ campo: 'excluido', rotulo: 'Produto excluído', de: String(antes.nome || ''), para: '' }); return out; }
  if (!antes || !depois) return out;
  if (String(antes.nome || '') !== String(depois.nome || ''))
    out.push({ campo: 'nome', rotulo: 'Nome', de: String(antes.nome || ''), para: String(depois.nome || '') });
  if ((Number(antes.precoCentavos) || 0) !== (Number(depois.precoCentavos) || 0))
    out.push({ campo: 'preco', rotulo: 'Preço', de: textoCentavosHist(antes.precoCentavos), para: textoCentavosHist(depois.precoCentavos),
      deCentavos: Math.round(Number(antes.precoCentavos) || 0), paraCentavos: Math.round(Number(depois.precoCentavos) || 0) });
  if (Boolean(antes.pausado) !== Boolean(depois.pausado))
    out.push({ campo: 'pausa', rotulo: 'Venda', de: antes.pausado ? 'pausado' : 'à venda', para: depois.pausado ? 'pausado' : 'à venda' });
  if (estoqueTextoHist(antes) !== estoqueTextoHist(depois))
    out.push({ campo: 'estoque', rotulo: 'Estoque', de: estoqueTextoHist(antes), para: estoqueTextoHist(depois) });
  if (String(antes.imagemUrl || '') !== String(depois.imagemUrl || ''))
    out.push({ campo: 'foto', rotulo: 'Foto', de: antes.imagemUrl ? 'com foto' : 'sem foto', para: depois.imagemUrl ? 'com foto' : 'sem foto' });
  // vendidos da oferta é contagem de venda, não edição: fora do histórico
  const semVendidos = (o) => { if (!o) return ''; const { vendidos, ...resto } = o; return JSON.stringify(resto); };
  if (semVendidos(antes.oferta) !== semVendidos(depois.oferta))
    out.push({ campo: 'oferta', rotulo: 'Oferta', de: textoOfertaHist(antes.oferta), para: textoOfertaHist(depois.oferta) });
  return out;
}
export function historicoDeCatalogos(antes, depois, quem = '', em = new Date().toISOString()) {
  const mapaAntes = new Map((antes || []).filter(p => p && p.id).map(p => [p.id, p]));
  const mapaDepois = new Map((depois || []).filter(p => p && p.id).map(p => [p.id, p]));
  const itens = [];
  for (const id of new Set([...mapaAntes.keys(), ...mapaDepois.keys()])) {
    const a = mapaAntes.get(id), d = mapaDepois.get(id);
    for (const dif of diferencasProduto(a, d))
      itens.push({ produtoId: id, produtoNome: String((d && d.nome) || (a && a.nome) || '').slice(0, 80), ...dif, por: String(quem || '').slice(0, 60), em });
  }
  return itens;
}

// Oferta programada: dias da semana continuam; período e limite são extras.
// (A conta de "está valendo agora" fica em cardapio.js ofertaDoDia + Worker.)
export function estadoOfertaProgramada(oferta, agora = new Date()) {
  if (!oferta || !(Number(oferta.precoCentavos) > 0)) return null;
  const ms = agora instanceof Date ? agora.getTime() : Number(agora) || Date.now();
  const inicio = oferta.inicioEm ? Date.parse(oferta.inicioEm) : null;
  const fim = oferta.fimEm ? Date.parse(oferta.fimEm) : null;
  const limite = Math.round(Number(oferta.limiteQtd) || 0);
  const vendidos = Math.max(0, Math.round(Number(oferta.vendidos) || 0));
  return { inicioEm: Number.isFinite(inicio) ? inicio : null, fimEm: Number.isFinite(fim) ? fim : null,
    limiteQtd: limite > 0 ? limite : null, vendidos,
    restam: limite > 0 ? Math.max(0, limite - vendidos) : null,
    aindaNaoComecou: Number.isFinite(inicio) && ms < inicio,
    jaTerminou: Number.isFinite(fim) && ms > fim,
    esgotouLimite: limite > 0 && vendidos >= limite };
}
export function textoContagemOferta(oferta, agora = new Date()) {
  const e = estadoOfertaProgramada(oferta, agora);
  if (!e) return '';
  const partes = [];
  if (e.restam !== null) partes.push(e.restam === 1 ? 'resta 1 un. na oferta' : `restam ${e.restam} un. na oferta`);
  if (e.fimEm) {
    const faltaMs = e.fimEm - (agora instanceof Date ? agora.getTime() : Number(agora) || Date.now());
    if (faltaMs > 0 && faltaMs <= 48 * 3600000) {
      const h = Math.floor(faltaMs / 3600000), min = Math.round((faltaMs % 3600000) / 60000);
      partes.push(h >= 1 ? `termina em ${h}h${min ? ` ${min}min` : ''}` : `termina em ${Math.max(1, min)}min`);
    }
  }
  return partes.join(' · ');
}

// Modelos de variação prontos por ramo (preço e estoque por variação depois)
const MODELOS_VARIACAO = {
  petshop: [{ id: 'racao', titulo: 'Ração por peso', opcoes: ['1kg', '3kg', '10kg', '15kg'] }, { id: 'embalagem', titulo: 'Embalagem', opcoes: ['Pequena', 'Média', 'Grande'] }],
  mercadinho: [{ id: 'peso', titulo: 'Peso', opcoes: ['500g', '1kg', '5kg'] }, { id: 'embalagem', titulo: 'Embalagem', opcoes: ['Unidade', 'Pacote', 'Caixa'] }],
  farmacia: [{ id: 'apresentacao', titulo: 'Apresentação', opcoes: ['10 un.', '20 un.', '30 un.'] }],
  roupas: [{ id: 'roupa', titulo: 'Tamanho', opcoes: ['P', 'M', 'G', 'GG'] }],
  calcados: [{ id: 'calcado', titulo: 'Numeração', opcoes: ['34', '35', '36', '37', '38', '39', '40', '41', '42'] }],
  adega: [{ id: 'embalagem', titulo: 'Embalagem', opcoes: ['Lata', 'Long neck', 'Garrafa 1L'] }],
  pizzaria: [{ id: 'pizza', titulo: 'Tamanho', opcoes: ['Broto', 'Média', 'Grande'] }],
  hamburgueria: [{ id: 'lanche', titulo: 'Tamanho', opcoes: ['Simples', 'Duplo', 'Triplo'] }],
  acai: [{ id: 'acai', titulo: 'Tamanho', opcoes: ['300ml', '500ml', '700ml'] }],
  marmitaria: [{ id: 'marmita', titulo: 'Tamanho', opcoes: ['Pequena', 'Média', 'Grande'] }]
};
export function modelosVariacaoDoRamo(loja) {
  const ramo = String((loja && loja.ramo) || '').toLowerCase();
  const base = MODELOS_VARIACAO[ramo] || [{ id: 'pmg', titulo: 'Tamanho', opcoes: ['P', 'M', 'G'] }, { id: 'peso', titulo: 'Peso', opcoes: ['500g', '1kg'] }];
  return base.map(m => ({ ...m, opcoes: [...m.opcoes] }));
}
// Aplica o modelo: nomes prontos, preço atual entra na opção do meio (a mais
// comum) para a pessoa só ajustar; as outras começam zeradas para preencher.
export function grupoDeModeloVariacao(modelo, precoAtualCentavos = 0) {
  const nomes = (modelo && modelo.opcoes) || [];
  const meio = Math.floor(nomes.length / 2);
  return { tipo: 'tamanho', titulo: 'Tamanho', minimo: 1, maximo: 1, regraDePreco: 'SOMA',
    opcoes: nomes.map((nome, i) => ({ nome, precoCentavos: i === meio ? Math.round(Number(precoAtualCentavos) || 0) : 0 })) };
}
// Estoque por variação visível na lista: "P: 3 · M: 0 · G: 5"
export function resumoEstoqueGrade(prod) {
  if (!usaGrade(prod)) return '';
  return Object.entries(prod.estoqueGrade || {})
    .map(([k, v]) => `${k.split('|').filter(x => x !== '-').join('/') || 'Qtd.'}: ${Math.max(0, Math.round(Number(v) || 0))}`)
    .join(' · ');
}

// Descrição com ajuda: modelo pelo ramo e sugestão só com fato que já está
// no cadastro (nome, categoria, tamanhos, unidade) — nada inventado.
const MODELOS_DESCRICAO = {
  petshop: 'Para que serve: … · Para quem: (cães/gatos, porte, idade) · Peso/quantidade: …',
  mercadinho: 'O que é: … · Peso/quantidade: … · Marca: …',
  farmacia: 'Para que serve: … · Quantidade: … · Atenção: siga a orientação do médico/farmacêutico.',
  roupas: 'Tecido: … · Modelagem: … · Para quem: …',
  calcados: 'Material: … · Para que serve: (corrida, dia a dia) · Solado: …',
  adega: 'Tipo: … · Volume: … · Gelada/pronta para beber: sim/não (+18)',
  pizzaria: 'Fatias: … · Ingredientes: … · Serve quantas pessoas: …',
  hamburgueria: 'O que vem: … · Peso do hambúrguer: … · Acompanha: …',
  acai: 'Tamanho: … · Acompanhamentos: … · Cremes inclusos: …',
  marmitaria: 'O que vem: arroz, feijão, … · Serve: 1 pessoa · Peso aprox.: …'
};
export function modeloDescricaoDoRamo(loja) {
  const ramo = String((loja && loja.ramo) || '').toLowerCase();
  return MODELOS_DESCRICAO[ramo] || 'Para que serve: … · Tamanho/quantidade: … · Para quem: …';
}
export function sugestaoDescricao(prod, categoria) {
  if (!prod) return '';
  const partes = [];
  const nome = String(prod.nome || '').trim();
  if (nome) partes.push(nome.endsWith('.') ? nome : `${nome}.`);
  const cat = String((categoria && categoria.nome) || '').replace(/\p{Extended_Pictographic}️?/gu, '').trim();
  if (cat && nome && !nome.toLowerCase().includes(cat.toLowerCase())) partes.push(`Categoria: ${cat}.`);
  const tam = (prod.grupos || []).find(g => g && g.tipo === 'tamanho');
  const nomesTam = tam ? (tam.opcoes || []).map(o => String(o.nome || '').trim()).filter(Boolean) : [];
  if (nomesTam.length) partes.push(`Tamanhos: ${nomesTam.join(', ')}.`);
  if (prod.unidadeVenda && prod.unidadeVenda !== 'un') partes.push(`Vendido por ${prod.unidadeVenda}.`);
  if (Number(prod.pesoGramas) > 0) partes.push(`Peso: ${Number(prod.pesoGramas) >= 1000 ? `${String(Number(prod.pesoGramas) / 1000).replace('.', ',')}kg` : `${Math.round(Number(prod.pesoGramas))}g`}.`);
  return partes.join(' ').slice(0, 300);
}

// Unidade de venda e preço por peso (mercadinho, açougue, hortifruti…)
export const UNIDADES_VENDA = [['un', 'unidade'], ['kg', 'quilo (kg)'], ['g', 'grama (g)'], ['L', 'litro (L)'], ['ml', 'mililitro (ml)']];
export function precoPorPesoCentavos(prod) {
  if (!prod || !(Number(prod.precoCentavos) > 0)) return null;
  if (prod.unidadeVenda === 'kg') return { valorCentavos: Math.round(Number(prod.precoCentavos)), rotulo: '/kg' };
  if (prod.unidadeVenda === 'L') return { valorCentavos: Math.round(Number(prod.precoCentavos)), rotulo: '/L' };
  if (Number(prod.pesoGramas) > 0) return { valorCentavos: Math.round(Number(prod.precoCentavos) / Number(prod.pesoGramas) * 1000), rotulo: '/kg' };
  return null;
}
export const sufixoUnidade = (prod) => (prod && prod.unidadeVenda && prod.unidadeVenda !== 'un' ? `/${prod.unidadeVenda}` : '');

// Conflito de edição: foto do catálogo ignorando o que a VENDA mexe sozinha
// (estoque e contagem da oferta), para venda não parecer edição de outra
// pessoa. A MESMA conta existe no Worker (hashCatalogoServidor).
export function canonicoCatalogo(categorias, produtos) {
  const limpar = (v, chave) => {
    if (Array.isArray(v)) return v.map(x => limpar(x, ''));
    if (v && typeof v === 'object') {
      const out = {};
      for (const k of Object.keys(v).sort()) {
        if (['estoque', 'estoqueGrade', 'estoqueRepostoEm', 'vendidos', 'atualizadoEm', 'salvoEm'].includes(k)) continue;
        out[k] = limpar(v[k], k);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(limpar({ categorias: categorias || [], produtos: produtos || [] }, ''));
}
export function hashCatalogo(categorias, produtos) {
  const s = canonicoCatalogo(categorias, produtos);
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = ((h1 * 33) ^ c) >>> 0; h2 = ((h2 * 31) + c) >>> 0; }
  return `${s.length}:${h1.toString(36)}:${h2.toString(36)}`;
}
// O que mudou no servidor desde que a tela abriu (para nomear no aviso).
// Produto novo do caixa não é conflito: ele entra junto ao salvar.
export function mudancasDesdeAbertura(base, atual) {
  const idsBase = new Set(((base && base.produtos) || []).map(p => p && p.id));
  const antes = ((base && base.produtos) || []);
  const depois = ((atual && atual.produtos) || []).filter(p => p && idsBase.has(p.id));
  // estoque muda pela venda sozinha: não é edição de outra pessoa
  const itens = historicoDeCatalogos(antes, depois).filter(h => h.campo !== 'estoque');
  const catsAntes = JSON.stringify(((base && base.categorias) || []).map(c => [c && c.id, c && c.nome]));
  const catsDepois = JSON.stringify(((atual && atual.categorias) || []).filter(c => ((base && base.categorias) || []).some(x => x && x.id === (c && c.id))).map(c => [c && c.id, c && c.nome]));
  return { itens, categoriasMudaram: catsAntes !== catsDepois, temConflito: itens.length > 0 || catsAntes !== catsDepois };
}

// ===================== v316: pacote do dia a dia =====================
// Caixa aberto há dias mistura os dias: o aviso cresce com o tempo e com o
// horário de fechar da loja. Nunca fecha sozinho — fechar é com conferência.
export function nivelCaixaAberto(abertoEmMs, agoraMs = Date.now(), fechaHHMM = null) {
  const aberto = Number(abertoEmMs) || 0;
  if (!aberto || agoraMs <= aberto) return { nivel: 0, horas: 0, dias: 0, titulo: '', texto: '', lembrete: false };
  const horas = Math.floor((agoraMs - aberto) / 3600000);
  const dias = Math.floor(horas / 24);
  let passouFechar = false;
  if (fechaHHMM && /^\d{1,2}:\d{2}$/.test(String(fechaHHMM))) {
    const [h, m] = String(fechaHHMM).split(':').map(Number);
    const agora = new Date(agoraMs);
    passouFechar = agora.getHours() * 60 + agora.getMinutes() >= h * 60 + m && horas >= 4;
  }
  const nivel = dias >= 2 ? 3 : dias >= 1 ? 2 : (horas >= 14 || passouFechar) ? 1 : 0;
  if (!nivel) return { nivel: 0, horas, dias, titulo: '', texto: '', lembrete: false };
  const desde = dias >= 1 ? `há ${dias} dia${dias > 1 ? 's' : ''}` : `há ${horas} horas`;
  return {
    nivel, horas, dias, lembrete: passouFechar,
    titulo: nivel >= 3 ? `⚠️ Caixa aberto ${desde} — feche hoje` : nivel === 2 ? `⚠️ Caixa aberto ${desde}` : '🌙 Hora de fechar o caixa',
    texto: 'Enquanto o caixa não fecha, a gaveta e o vendido do turno somam vários dias juntos e o "hoje" não bate com o dinheiro. Feche com conferência: pedidos em andamento, acertos pendentes e contagem da gaveta. Nada fecha sozinho.'
  };
}
// Horário de fechar de hoje (última faixa do dia), para o lembrete
export function horaFecharHoje(loja, data = new Date()) {
  const dias = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
  const faixas = loja && loja.horarios && loja.horarios[dias[data.getDay()]];
  if (!Array.isArray(faixas) || !faixas.length) return null;
  const fechas = faixas.map(f => String((f && f.fecha) || '')).filter(f => /^\d{1,2}:\d{2}$/.test(f));
  return fechas.length ? fechas.sort().at(-1) : null;
}

// Mural que zera: cada aviso tem chave estável; visto sai do selo, resolvido
// sai da lista e fica no histórico. Antifraude/falta de caixa exige ação
// nomeada: não dá para só marcar resolvido sem abrir a tela do problema.
export const TIPOS_MURAL_EXIGE_ACAO = new Set(['movimentoAlto', 'pinErradoRepetido', 'quebraOntem', 'caixaFechadoDivergente', 'divergencia']);
export function chaveAvisoMural(e) {
  if (!e) return '';
  if (e.chave) return String(e.chave);
  const base = `${e.tipo || 'aviso'}:${e.emMs || ''}:${String(e.texto || '').slice(0, 80)}`;
  let h = 5381;
  for (let i = 0; i < base.length; i++) h = ((h * 33) ^ base.charCodeAt(i)) >>> 0;
  return `${e.tipo || 'aviso'}_${h.toString(36)}`;
}
export const avisoExigeAcao = (e) => Boolean(e && (e.exigeAcao || TIPOS_MURAL_EXIGE_ACAO.has(e.tipo)));
export function estadoMural(eventos, vistos = {}, resolvidos = {}) {
  const lista = (eventos || []).map(e => {
    const chave = chaveAvisoMural(e);
    return { ...e, chave, visto: Boolean(vistos[chave]), resolvido: Boolean(resolvidos[chave]), exigeAcao: avisoExigeAcao(e) };
  });
  const ativos = lista.filter(e => !e.resolvido);
  return {
    ativos,
    historico: lista.filter(e => e.resolvido),
    naoVistos: ativos.filter(e => !e.visto && e.nivel === 'atencao'),
    badge: ativos.filter(e => !e.visto && e.nivel === 'atencao').length
  };
}

// Produto de teste publicado e produto oculto só para a loja
const RE_TESTE = /\b(teste|testes|simula[cç][aã]o|exemplo|demo|demonstra[cç][aã]o)\b/i;
export const produtoPareceTeste = (prod, categoriaNome = '') =>
  Boolean(prod && !prod.excluido && (RE_TESTE.test(String(prod.nome || '')) || RE_TESTE.test(String(categoriaNome || ''))));
export const produtoOcultoVitrine = (prod) => Boolean(prod && prod.ocultoVitrine);
export const produtoPublicoTeste = (prod, categoriaNome = '') =>
  produtoPareceTeste(prod, categoriaNome) && !produtoPausado(prod) && !produtoOcultoVitrine(prod);

// Capa/logo que prejudicam a primeira impressão
export function alertasFotoLoja(loja) {
  const out = [];
  if (!loja) return out;
  if (!String(loja.bannerUrl || '').trim()) out.push({ tipo: 'capa', texto: 'A loja está sem foto de capa: é a primeira coisa que o cliente vê.' });
  else if (loja.capaQuebrada) out.push({ tipo: 'capa', texto: 'A foto de capa não carregou. Reenquadre ou envie outra.' });
  if (!String(loja.logoUrl || '').trim()) out.push({ tipo: 'logo', texto: 'A loja está sem logo.' });
  else if (loja.logoQuebrada) out.push({ tipo: 'logo', texto: 'O logo não carregou. Reenquadre ou envie outro.' });
  return out;
}

// Busca de função do painel ("onde muda o preço") + favoritos
export const FUNCOES_PAINEL = [
  { id: 'produtos', icone: '🏷️', nome: 'Produtos e preços', busca: 'preco preço produto cadastrar foto oferta estoque pausa onde muda', dica: 'Mudar preço, cadastrar, foto e pausa' },
  { id: 'caixa', icone: '🧮', nome: 'Central do caixa', busca: 'caixa gaveta saldo fechar turno despesa sangria', dica: 'Saldo da gaveta, despesa, sangria e acertos' },
  { id: 'fluxo', icone: '📈', nome: 'Fluxo de caixa', busca: 'fluxo entrou saiu dinheiro dia', dica: 'O que entrou e saiu, e como' },
  { id: 'relatorios', icone: '📊', nome: 'Relatórios', busca: 'relatorio vendas indicadores historico auditoria', dica: 'Vendas, caixas, equipe e auditoria' },
  { id: 'acertos', icone: '🤝', nome: 'Acertos dos motoboys', busca: 'acerto motoboy entregador repasse dinheiro entrega', dica: 'Repasse e dinheiro das entregas' },
  { id: 'contas', icone: '🧾', nome: 'Contas a pagar', busca: 'conta boleto aluguel fornecedor pagar vencimento', dica: 'Lançar boleto, aluguel e fornecedor' },
  { id: 'pausa', icone: '⏸️', nome: 'Pausar pedidos', busca: 'pausar parar fechar pedidos agora', dica: 'Parar de receber pedidos por um tempo' },
  { id: 'estoque', icone: '📦', nome: 'Estoque', busca: 'estoque quantidade entrada baixa falta seguranca acabando repor', dica: 'Entrada, baixa e estoque de segurança' },
  { id: 'equipe', icone: '👥', nome: 'Equipe', busca: 'equipe funcionario acesso gerente motoboy login', dica: 'Acessos, gerente e motoboys' },
  { id: 'config', icone: '⚙', nome: 'Configurações', busca: 'configuracao horario logo capa frete pix senha aparencia', dica: 'Horário, logo, capa, frete e Pix' },
  { id: 'frota', icone: '🗺️', nome: 'Motoboys', busca: 'motoboy mapa frota rota entregador onde esta', dica: 'Mapa e entregadores na rua' },
  { id: 'troco', icone: '💵', nome: 'Troco ao motoboy', busca: 'troco motoboy entregar dinheiro', dica: 'Entregar troco para a entrega' },
  { id: 'excecoes', icone: '⚠️', nome: 'Exceções', busca: 'excecao excecoes pin errado caixa nao bateu falta sobra cancelamento desconto sangria devolver conferir', dica: 'O que fugiu do normal para o dono conferir' },
  { id: 'auditoria', icone: '📜', nome: 'Auditoria', busca: 'auditoria quem fez registro historico pin', dica: 'Quem fez o quê, com detalhe' }
];
export function buscarFuncoesPainel(termo) {
  const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const palavras = norm(termo).split(/\s+/).filter(p => p.length > 1 && !['onde', 'como', 'muda', 'mudar', 'quero', 'para'].includes(p));
  if (!palavras.length) return FUNCOES_PAINEL.slice();
  return FUNCOES_PAINEL
    .map(f => ({ f, pontos: palavras.reduce((a, p) => a + (norm(f.nome).includes(p) ? 3 : norm(f.busca).includes(p) ? 2 : norm(f.dica).includes(p) ? 1 : 0), 0) }))
    .filter(x => x.pontos > 0).sort((a, b) => b.pontos - a.pontos).map(x => x.f);
}

// Master: a próxima ação clara de cada loja
export function proximaAcaoMaster({ ass = {}, saude = null, vencendo = false } = {}) {
  if (ass.motivo === 'teste_vencido' || ass.motivo === 'pagamento_vencido' || ass.ativa === false)
    return { texto: 'Chamar no WhatsApp e oferecer reativar', acao: 'whatsapp' };
  if (vencendo || (ass.emTeste && Number(ass.diasRestantes) <= 2))
    return { texto: 'Teste vencendo: chamar agora e fechar o plano', acao: 'whatsapp' };
  if (saude && saude.nivel === 'risco') return { texto: 'Ligar para o dono antes que desista', acao: 'whatsapp' };
  if (saude && saude.nivel === 'atencao') return { texto: 'Mandar WhatsApp perguntando se travou em algo', acao: 'whatsapp' };
  if (ass.emTeste) return { texto: 'Acompanhar o teste e oferecer o plano', acao: 'plano' };
  return { texto: 'Sem ação agora', acao: null };
}

// Vocabulário residual pelo ramo + desfazer nomeando a ação
export const rotuloVendaBalcao = (loja) => (usaSeparacao(loja) ? 'Venda no caixa' : 'Balcão (Venda Rápida)');
export const rotuloDesfazer = (rotulo, por = '') =>
  `↩ Desfazer ${String(rotulo || 'última alteração').trim()}${por ? ` (salvo por ${String(por).split(/\s+/)[0]})` : ''}`;

// ===== Equipe v321: papéis e permissões genéricos por função/módulo =====
// Nada aqui presume ramo: o que aparece depende dos módulos ativos da loja
// (mesas, separação/preparo, entrega, caixa), não do tipo de negócio.
export const PERMISSOES_EQUIPE = [
  ['produtos', '🏷️', 'Produtos e preços', 'Cadastrar produto, mudar preço, foto e pausa'],
  ['caixa', '💰', 'Caixa', 'Abrir/fechar o caixa, vender e lançar no turno'],
  ['financeiro', '📈', 'Financeiro', 'Fluxo, central do caixa, acertos e contas'],
  ['estoque', '📦', 'Estoque', 'Entrada, baixa, contagem e insumos'],
  ['relatorios', '📊', 'Relatórios', 'Indicadores e relatórios de vendas e caixas']
];
export function permissoesPadraoEquipe(papel, gerente = false) {
  if (papel === 'dono') return { produtos: true, caixa: true, financeiro: true, estoque: true, relatorios: true };
  if (papel === 'balcao') return { produtos: false, caixa: true, financeiro: Boolean(gerente), estoque: true, relatorios: Boolean(gerente) };
  return { produtos: false, caixa: false, financeiro: false, estoque: false, relatorios: false };
}
export function permissoesDaPessoa(p) {
  const base = permissoesPadraoEquipe(p && p.papel, p && p.gerente);
  const gravadas = p && p.permissoes && typeof p.permissoes === 'object' ? p.permissoes : {};
  const out = {};
  for (const [k] of PERMISSOES_EQUIPE) out[k] = typeof gravadas[k] === 'boolean' ? gravadas[k] : base[k];
  if (p && p.papel === 'dono') for (const [k] of PERMISSOES_EQUIPE) out[k] = true;
  return out;
}
export const sanitizarPermissoes = (v, papel, gerente = false) => {
  const base = permissoesPadraoEquipe(papel, gerente);
  const out = {};
  for (const [k] of PERMISSOES_EQUIPE) out[k] = v && typeof v[k] === 'boolean' ? v[k] : base[k];
  return out;
};
// Papéis oferecidos conforme os módulos ativos: mesas → atendimento de mesas;
// separação/preparo → tela de preparo; entrega → entregador; caixa/painel sempre.
export function papeisDisponiveisEquipe(modulos = {}) {
  const lista = ['balcao'];
  if (modulos.separacao !== false) lista.push('cozinha');
  if (modulos.mesas) lista.push('garcom');
  if (modulos.entrega !== false) lista.push('entregador');
  return lista;
}
export const pessoaDesativada = (p) => Boolean(p && p.desativado === true);
// Dono que também entrega: é a mesma pessoa, não conta como entregador do plano
// nem exige pagamento combinado.
export const ehDonoEntregando = (p, donoUid) => Boolean(p && donoUid && p.uid === donoUid && p.tipo === 'entregadores');
export function contagemEquipe(pessoas, donoUid = null) {
  const lista = Array.isArray(pessoas) ? pessoas : [];
  return {
    funcionarios: lista.filter(p => p.tipo === 'equipe' && p.papel !== 'dono' && !pessoaDesativada(p) && !p.suporte).length,
    entregadores: lista.filter(p => p.tipo === 'entregadores' && !pessoaDesativada(p) && !ehDonoEntregando(p, donoUid)).length,
    desativados: lista.filter(p => pessoaDesativada(p)).length
  };
}
// Presença: online = sinal nos últimos 3 minutos
export const PRESENCA_ONLINE_MS = 3 * 60000;
export function estadoPresenca(emMs, agoraMs = Date.now()) {
  const em = Number(emMs) || 0;
  if (!em) return { online: false, texto: 'sem acesso registrado' };
  const dif = Math.max(0, agoraMs - em);
  if (dif <= PRESENCA_ONLINE_MS) return { online: true, texto: 'online agora' };
  const min = Math.floor(dif / 60000);
  const hora = new Date(em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (min < 60) return { online: false, texto: `visto há ${min} min (${hora})` };
  const dia = new Date(em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return { online: false, texto: `último acesso ${dia} às ${hora}` };
}
