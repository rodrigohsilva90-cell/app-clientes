// Regras de preço do cardápio, usadas pela vitrine (cliente) e pelo pedido de balcão.
// Valores sempre em centavos inteiros. A MESMA conta existe no Worker (calcularItemOficial / ofertaDoDia).
import { agoraNoFuso, DIAS } from './horario.js';

// Oferta: prod.oferta = { precoCentavos, dias: ['seg','sex',...] } (dia da
// semana no fuso da loja). v314 programada: inicioEm/fimEm (data e hora) e
// limiteQtd com vendidos contados pelo servidor — vale só dentro do período,
// antes de esgotar o limite e, se houver dias marcados, nesses dias.
export function ofertaDoDia(prod, loja, data = new Date()) {
  const o = prod && prod.oferta;
  const de = Number(prod && prod.precoCentavos) || 0;
  if (!o) return null;
  const por = Number(o.precoCentavos);
  if (!Number.isInteger(por) || por < 0 || por >= de) return null;
  const dias = Array.isArray(o.dias) ? o.dias : [];
  const inicio = o.inicioEm ? Date.parse(o.inicioEm) : null;
  const fim = o.fimEm ? Date.parse(o.fimEm) : null;
  if (!dias.length && !Number.isFinite(inicio) && !Number.isFinite(fim)) return null;
  const ms = data instanceof Date ? data.getTime() : Number(data) || Date.now();
  if (Number.isFinite(inicio) && ms < inicio) return null;
  if (Number.isFinite(fim) && ms > fim) return null;
  const limite = Math.round(Number(o.limiteQtd) || 0);
  const vendidos = Math.max(0, Math.round(Number(o.vendidos) || 0));
  if (limite > 0 && vendidos >= limite) return null;
  if (dias.length) {
    const { dia } = agoraNoFuso((loja && loja.fusoHorario) || 'America/Sao_Paulo', data instanceof Date ? data : new Date(ms));
    if (!dias.includes(DIAS[dia])) return null;
  }
  return { deCentavos: de, porCentavos: por,
    ...(limite > 0 ? { limiteQtd: limite, vendidos, restam: limite - vendidos } : {}),
    ...(Number.isFinite(fim) ? { terminaEm: fim } : {}) };
}

// prod: produto do cardápio | selecoes: { indiceDoGrupo: [opcoesEscolhidas] }
// Devolve { item } pronto para a sacola, ou { erro } com a mensagem para o usuário.
// Nome do item no pedido/comanda: com a subcategoria (ex.: "Calabresa (Broto)"), sem repetir se já estiver no nome
export function nomeNoPedido(prod) {
  const sub = String(prod.subcategoriaNome || '').trim();
  const nome = String(prod.nome || '');
  return sub && !nome.toLowerCase().includes(sub.toLowerCase()) ? `${nome} (${sub})` : nome;
}

// Opção pausada pelo dono (ex.: sabor que acabou hoje): aparece riscada e não pode ser escolhida
export const opcaoPausada = (o) => Boolean(o && o.pausada);
// Grupo obrigatório sem opções suficientes à venda (ex.: todos os sabores pausados): o produto não dá para pedir agora
export function semOpcaoParaPedir(prod) {
  return (prod && prod.grupos || []).some(g => (Number(g.minimo) || 0) > (g.opcoes || []).filter(o => !opcaoPausada(o)).length);
}

export function montarItem(prod, selecoes, loja) {
  const oferta = ofertaDoDia(prod, loja);
  let totalCentavos = oferta ? oferta.porCentavos : Number(prod.precoCentavos) || 0;
  const detalhes = [];
  const indices = {}; // { indiceDoGrupo: [indicesDasOpcoes] } -> enviado ao servidor para recalcular o preço
  const escolhas = []; // as mesmas escolhas pelo NOME: se o dono mudar a ordem ou apagar opções, o servidor acha a certa
  const grupos = prod.grupos || [];

  for (let i = 0; i < grupos.length; i++) {
    const grp = grupos[i];
    const escolhidos = selecoes[i] || [];
    if (escolhidos.length < (grp.minimo || 0)) {
      return { erro: `Selecione pelo menos ${grp.minimo} em "${grp.titulo}".` };
    }
    const pausada = escolhidos.find(opcaoPausada);
    if (pausada) return { erro: `"${pausada.nome}" acabou por enquanto. Escolha outra opção em "${grp.titulo}".` };
    if (escolhidos.length > 0) {
      const precos = escolhidos.map(e => Number(e.precoCentavos) || 0);
      if (grp.regraDePreco === 'MAIOR_VALOR') {
        totalCentavos += Math.max(...precos);
      } else if (grp.regraDePreco === 'MEDIA') {
        totalCentavos += Math.round(precos.reduce((a, b) => a + b, 0) / precos.length);
      } else {
        totalCentavos += precos.reduce((a, b) => a + b, 0);
      }
      detalhes.push(`${grp.titulo}: ${escolhidos.map(e => e.nome).join(' / ')}`);
      indices[i] = escolhidos.map(e => (grp.opcoes || []).indexOf(e));
      escolhas.push({ gi: i, grupo: grp.titulo, opcoes: escolhidos.map(e => e.nome) });
    }
  }

  return {
    item: { produtoId: prod.id, nome: nomeNoPedido(prod), quantidade: 1, unitarioCentavos: totalCentavos, detalhes: oferta ? ['Oferta do dia', ...detalhes] : detalhes, selecoes: indices, ...(escolhas.length ? { escolhas } : {}) }
  };
}
