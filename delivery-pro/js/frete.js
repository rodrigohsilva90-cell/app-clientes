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
export const esgotadoAgora = (prod, loja) => (usaGrade(prod) ? totalGrade(prod) <= 0 : Boolean(prod.controlarEstoque) && estoqueAtual(prod, loja) <= 0);
