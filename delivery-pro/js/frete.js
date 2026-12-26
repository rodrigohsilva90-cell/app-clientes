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
export function quantidadeEstoqueProduto(prod, loja) {
  if (!prod) return null;
  if (usaGrade(prod)) return totalGrade(prod);
  if (prod.controlarEstoque) return estoqueAtual(prod, loja);
  return null; // sem controle: não inventa quantidade
}
export function seloEstoqueProduto(prod, loja, limite = LIMITE_ESTOQUE_BAIXO_PADRAO) {
  const qtd = quantidadeEstoqueProduto(prod, loja);
  if (qtd === null) return null;
  const lim = Math.max(0, Math.round(Number(limite) || 0));
  if (qtd <= 0) return { tipo: 'esgotado', qtd: 0, texto: '⛔ esgotado' };
  if (qtd <= lim) return { tipo: 'baixo', qtd, texto: qtd === 1 ? '⚠️ resta 1' : `⚠️ restam ${qtd}` };
  return { tipo: 'ok', qtd, texto: `📦 ${qtd} em estoque` };
}
export const estoqueBaixoProduto = (prod, loja, limite) => {
  const selo = seloEstoqueProduto(prod, loja, limite);
  return Boolean(selo && selo.tipo !== 'ok');
};
// Filtros rápidos da lista de produtos
export function passaFiltroProduto(prod, filtro, loja, limite) {
  if (!filtro || filtro === 'todos') return true;
  if (filtro === 'pausados') return produtoPausado(prod);
  if (filtro === 'sem-foto') return !String((prod && prod.imagemUrl) || '').trim();
  if (filtro === 'estoque') return estoqueBaixoProduto(prod, loja, limite);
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
export const esgotadoAgora = (prod, loja) => (usaGrade(prod) ? totalGrade(prod) <= 0 : Boolean(prod.controlarEstoque) && estoqueAtual(prod, loja) <= 0);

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
