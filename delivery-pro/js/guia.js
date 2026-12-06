// Página /lojas: Guia com todas as lojas que quiseram aparecer (qualquer plano, sem comissão).
// Tocou na loja ou no produto → abre o cardápio que a loja já tem (/{slug}).
// Enquanto o Master não lança, só ele vê a lista; os outros veem "em breve".
import { auth, esc, formatarCentavos, showToast } from './config.js';
import { CATEGORIAS, categoria, cardLojaHtml, categoriaDoRamo, marcarTermo } from './guia-dados.js';

const CHAVE_LOCAL = 'dp_guia_local';
const CHAVE_ESTADO = 'dp_guia_estado'; // busca, categoria e rolagem (só nesta aba), para o Voltar não perder nada
function lerEstado() { try { return JSON.parse(sessionStorage.getItem(CHAVE_ESTADO) || '{}') || {}; } catch (_) { return {}; } }
function gravarEstado(e) { try { sessionStorage.setItem(CHAVE_ESTADO, JSON.stringify(e)); } catch (_) {} }
const textoFechada = (s) => String(s || 'Fechada').replace(/^Fechado/, 'Fechada').replace(/^Pausada no momento$/, 'Fechada · pausada agora');
const normal = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Pedidos feitos neste aparelho nas últimas 24h (qualquer loja), ainda não entregues: atalho "Acompanhar"
// (a vitrine guarda em meus_pedidos_<lojaId>; só aparecem os que têm o endereço da loja)
function pedidosEmAndamento() {
  const lista = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('meus_pedidos_')) continue;
      const itens = JSON.parse(localStorage.getItem(k) || '[]');
      (Array.isArray(itens) ? itens : []).forEach(p => {
        if (p && p.id && p.slug && !p.avaliar && Date.now() - Number(p.em) < 24 * 60 * 60 * 1000 && /^[a-z0-9-]{1,60}$/.test(p.slug)) lista.push(p);
      });
    }
  } catch (_) {}
  return lista.sort((a, b) => b.em - a.em).slice(0, 3);
}

// Favoritas (só neste aparelho). Na simulação ficam só na memória.
const CHAVE_FAVORITAS = 'dp_guia_favoritas';
let favoritasSim = [];
function lerFavoritas(sim) {
  if (sim) return favoritasSim;
  try { const l = JSON.parse(localStorage.getItem(CHAVE_FAVORITAS) || '[]'); return Array.isArray(l) ? l.filter(x => typeof x === 'string').slice(0, 50) : []; } catch (_) { return []; }
}
function gravarFavoritas(lista, sim) {
  if (sim) { favoritasSim = lista; return; }
  try { localStorage.setItem(CHAVE_FAVORITAS, JSON.stringify(lista.slice(0, 50))); } catch (_) {}
}
const idLoja = (l) => (l.simulada ? `sim-${l.ordem}` : String(l.slug || ''));

// Endereços que o cliente já salvou ao comprar em alguma loja (Casa, Trabalho, Outro) e que têm o ponto no mapa
function enderecosSalvos() {
  try {
    const lista = JSON.parse(localStorage.getItem('enderecos_v1') || '[]');
    return (Array.isArray(lista) ? lista : []).filter(e => e && typeof e.apelido === 'string' && typeof e.endereco === 'string'
      && e.destino && Number.isFinite(Number(e.destino.lat)) && Number.isFinite(Number(e.destino.lng))).slice(0, 3);
  } catch (_) { return []; }
}
const iconeApelido = (a) => (a === 'Casa' ? '🏠' : a === 'Trabalho' ? '💼' : '📍');

// fetch com limite de espera: internet travada não deixa a tela "carregando" para sempre
async function buscarComLimite(url, opcoes = {}, ms = 15000) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
  try { return await fetch(url, { ...opcoes, ...(ctrl ? { signal: ctrl.signal } : {}) }); }
  catch (e) { throw new Error(e && e.name === 'AbortError' ? 'A internet está lenta e as lojas não carregaram.' : 'Sem conexão com a internet agora.'); }
  finally { if (t) clearTimeout(t); }
}

function lerLocal() {
  try { const l = JSON.parse(localStorage.getItem(CHAVE_LOCAL) || 'null'); return l && Number.isFinite(l.lat) && Number.isFinite(l.lng) ? l : null; } catch (_) { return null; }
}
function gravarLocal(l) { try { localStorage.setItem(CHAVE_LOCAL, JSON.stringify(l)); } catch (_) {} }

async function buscarLista(local, todas = false) {
  const p = new URLSearchParams();
  if (local && !local.exemplo) { p.set('lat', local.lat.toFixed(5)); p.set('lng', local.lng.toFixed(5)); }
  if (todas) p.set('todas', '1');
  const q = p.toString() ? `?${p}` : '';
  const headers = {};
  if (auth.currentUser) { try { headers.Authorization = `Bearer ${await auth.currentUser.getIdToken()}`; } catch (_) {} }
  const r = await buscarComLimite(`/api/guia${q}`, { headers });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível carregar as lojas.');
  return d;
}

// CEP → ponto no mapa (ViaCEP + OpenStreetMap). Só o CEP sai do aparelho.
async function localPorCep(cep) {
  const v = await (await buscarComLimite(`https://viacep.com.br/ws/${cep}/json/`, {}, 12000)).json();
  if (!v || v.erro) throw new Error('CEP não encontrado.');
  const consulta = [v.logradouro, v.bairro, v.localidade, v.uf].filter(Boolean).join(', ');
  const q = new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'br', q: consulta });
  let d = await (await buscarComLimite(`https://nominatim.openstreetmap.org/search?${q}`, { headers: { 'Accept-Language': 'pt-BR' } }, 12000)).json();
  if (!Array.isArray(d) || !d[0]) {
    q.set('q', [v.localidade, v.uf].join(', '));
    d = await (await buscarComLimite(`https://nominatim.openstreetmap.org/search?${q}`, { headers: { 'Accept-Language': 'pt-BR' } }, 12000)).json();
  }
  if (!Array.isArray(d) || !d[0]) throw new Error('Não achamos esse CEP no mapa. Tente usar a localização.');
  return { lat: Number(d[0].lat), lng: Number(d[0].lon), rotulo: [v.logradouro, v.bairro || v.localidade].filter(Boolean).join(' · ') || `CEP ${cep}`, cep };
}

// Caixinhas cinzas enquanto a lista chega (no 4G fraco a tela não fica vazia)
function esqueleto() {
  return `<div class="gd-grade" aria-hidden="true">${'<div class="gd-loja gd-sk"><span class="gd-logo sk-foto"></span><span class="gd-loja-txt"><span class="sk-linha" style="width:70%"></span><span class="sk-linha" style="width:45%"></span><span class="sk-linha" style="width:55%"></span></span></div>'.repeat(6)}</div><p class="sr-only">Carregando lojas...</p>`;
}

// Simulação (/lojas?simulacao): lojas de exemplo, nada é gravado e nenhum pedido é feito
const P = (n, p) => ({ n, p });
const SIMULADAS = [
  ['Pizzaria Forno Bom', 'pizzaria', '#dc2626', '30–45 min', true, 4.8, 500, 1.2, [P('Pizza Calabresa Grande', 4990), P('Pizza Mussarela Grande', 4490), P('Pizza Portuguesa', 5290), P('Refrigerante 2L', 1200)]],
  ['Farma Saúde', 'farmacia', '#0f766e', '20–30 min', true, 4.9, 0, 0.8, [P('Dipirona 500mg 10 comprimidos', 990), P('Protetor solar FPS 50', 5990), P('Fralda G 30 unidades', 6490)]],
  ['Lanchonete do Bairro', 'lanches', '#f59e0b', '25–40 min', true, 4.6, 400, 2.0, [P('X-Salada', 2200), P('X-Bacon', 2600), P('X-Calabresa', 2500), P('Batata frita grande', 1800)]],
  ['Sushi Kento', 'japonesa', '#111827', '40–60 min', true, 4.7, 800, 3.4, [P('Combinado 20 peças', 6990), P('Temaki salmão', 2990), P('Hot roll 10 peças', 2490)]],
  ['Açaí da Praça', 'acai', '#7c3aed', '15–25 min', true, null, 300, 0.6, [P('Açaí 500ml', 1990), P('Açaí 700ml com 3 adicionais', 2690)]],
  ['Marmitaria da Vó', 'marmita', '#b45309', '30–40 min', true, 4.5, 350, 1.7, [P('Marmita grande frango', 2200), P('Marmita feijoada', 2600)]],
  ['Padaria Pão Quente', 'padaria', '#a16207', '15–25 min', true, 4.4, 300, 0.9, [P('Pão francês (10 unidades)', 1000), P('Bolo de cenoura', 2500), P('Pão de calabresa', 1200)]],
  ['Mercadinho Bom Preço', 'mercado', '#16a34a', '30–50 min', true, 4.3, 600, 1.5, [P('Arroz 5kg', 2890), P('Leite integral 1L', 549), P('Café 500g', 1890)]],
  ['Doce Encanto', 'doces', '#db2777', '35–50 min', true, 4.9, 700, 2.8, [P('Bolo de pote', 1200), P('Brigadeiro gourmet (6)', 1800)]],
  ['Adega Gelada', 'adega', '#4f46e5', '20–35 min', false, 4.6, 600, 3.1, [P('Cerveja lata (12)', 4990), P('Gelo 5kg', 1200)]],
  ['Pet Amigo', 'pet', '#0891b2', '40–60 min', true, null, 900, 4.2, [P('Ração cães 10kg', 11990), P('Areia para gatos 4kg', 2290)]],
  ['Restaurante Sabor Caseiro', 'restaurante', '#ea580c', '35–50 min', true, 4.7, null, 9.6, [P('Prato feito', 2490), P('Parmegiana de frango', 3490)]],
  ['Pizzaria Napolitana', 'pizzaria', '#b91c1c', '35–50 min', true, 4.9, 600, 2.4, [P('Pizza Margherita', 5490), P('Pizza Calabresa Especial', 5690), P('Pizza Quatro Queijos', 5990)]],
  ['Pizza na Brasa', 'pizzaria', '#9a3412', '40–55 min', true, 4.5, 0, 1.9, [P('Pizza Frango com Catupiry', 4890), P('Pizza Calabresa com Cebola', 4590), P('Esfiha de carne', 590)]],
  ['Pizzaria do Zé', 'pizzaria', '#e11d48', '30–40 min', false, 4.2, 400, 1.1, [P('Pizza Mussarela Média', 3490), P('Pizza Chocolate', 3990)]],
  ['Burger House', 'lanches', '#ca8a04', '25–35 min', true, 4.8, 500, 1.6, [P('Smash Burger Duplo', 2990), P('Cheddar Bacon', 3290), P('Milkshake', 1890)]],
  ['Cachorrão do Tio', 'lanches', '#dc2626', '15–25 min', true, 4.4, 300, 0.7, [P('Cachorro-quente completo', 1500), P('Cachorro-quente duplo', 1900)]],
  ['Espetinho & Cia', 'lanches', '#78350f', '30–45 min', true, null, 500, 2.6, [P('Espetinho de carne', 900), P('Espetinho de calabresa', 800)]],
  ['Temaki Express', 'japonesa', '#0f172a', '30–45 min', true, 4.6, 700, 2.1, [P('Temaki salmão completo', 3190), P('Combinado 15 peças', 4990), P('Yakisoba', 3490)]],
  ['Drogaria Popular', 'farmacia', '#15803d', '25–35 min', true, 4.7, 400, 1.8, [P('Dipirona gotas 20ml', 790), P('Vitamina C 1g', 2490), P('Álcool em gel 500ml', 1290)]],
  ['Farmácia 24 Horas', 'farmacia', '#2563eb', '20–30 min', true, 4.5, 500, 2.5, [P('Paracetamol 750mg', 1190), P('Soro fisiológico 500ml', 890)]],
  ['Açaí Mania', 'acai', '#6d28d9', '20–30 min', true, 4.8, 0, 1.4, [P('Açaí 300ml', 1490), P('Açaí na tigela 500ml', 2190), P('Sorvete 2 bolas', 1290)]],
  ['Sorveteria Gelato', 'acai', '#0ea5e9', '25–35 min', false, 4.6, 500, 2.2, [P('Pote de sorvete 1,5L', 3290), P('Picolé de frutas', 690)]],
  ['Marmitex Express', 'marmita', '#c2410c', '25–35 min', true, 4.3, 300, 1.3, [P('Marmita média carne', 1900), P('Marmita fitness', 2400)]],
  ['Padaria Trigo de Ouro', 'padaria', '#92400e', '20–30 min', true, 4.6, 400, 1.6, [P('Pão de queijo (10)', 1500), P('Sonho de creme', 650), P('Café com leite', 700)]],
  ['Supermercado Econômico', 'mercado', '#059669', '40–60 min', true, 4.1, 0, 2.9, [P('Feijão carioca 1kg', 899), P('Óleo de soja 900ml', 799), P('Açúcar 5kg', 2290)]],
  ['Hortifruti Verde Vida', 'mercado', '#65a30d', '30–45 min', true, 4.7, 500, 2.0, [P('Banana prata (kg)', 690), P('Tomate (kg)', 899), P('Cesta de frutas', 4990)]],
  ['Confeitaria Delícia', 'doces', '#be185d', '40–60 min', true, 4.8, 800, 3.2, [P('Torta de morango', 7990), P('Bolo de chocolate', 5490)]],
  ['Adega 24h', 'adega', '#312e81', '20–30 min', true, 4.4, 500, 1.4, [P('Cerveja long neck (6)', 3290), P('Refrigerante 2L', 1100), P('Gelo 5kg', 1100)]],
  ['Distribuidora Bebida Boa', 'adega', '#1e40af', '30–45 min', true, 4.2, 700, 3.8, [P('Água mineral 20L', 1800), P('Energético 473ml', 1290)]],
  ['Mundo Pet', 'pet', '#0d9488', '35–50 min', true, 4.6, 600, 2.7, [P('Ração gatos 3kg', 5490), P('Petisco para cães', 1590)]],
  ['Churrascaria Fogo Bom', 'restaurante', '#991b1b', '40–60 min', true, 4.8, 900, 3.5, [P('Picanha na chapa', 6990), P('Marmita de churrasco', 3290)]],
  ['Cantina Italiana', 'restaurante', '#047857', '45–60 min', true, 4.9, 1000, 4.1, [P('Lasanha à bolonhesa', 4290), P('Espaguete ao sugo', 3290)]],
  ['Loja Estilo', 'roupas', '#7e22ce', '1–2 horas', true, 4.5, 800, 3.0, [P('Camiseta básica', 4990), P('Calça jeans', 12990), P('Tênis casual', 19990)]],
  ['Calçados Passo Certo', 'roupas', '#a21caf', '1–2 horas', true, null, 1000, 4.4, [P('Chinelo', 3990), P('Tênis esportivo', 24990)]],
  ['Bazar do Centro', 'outros', '#475569', '40–60 min', true, 4.3, 600, 1.0, [P('Pilhas AA (4)', 1590), P('Carregador de celular', 3990)]]
];
// Selos de exemplo (no real vêm do servidor: oferta do dia, entrega grátis acima de X, cartão fidelidade)
const PR = { oferta: { rotulo: 'Ofertas hoje', tipo: 'oferta' }, fid: { rotulo: 'Cartão fidelidade', tipo: 'fidelidade' }, g: (v) => ({ rotulo: `Grátis acima R$ ${v}`, tipo: 'frete' }) };
const PROMOS_SIMULADAS = {
  'Pizzaria Forno Bom': [PR.oferta, PR.g(60)], 'Lanchonete do Bairro': [PR.fid], 'Sushi Kento': [PR.g(100)], 'Açaí da Praça': [PR.oferta, PR.fid],
  'Mercadinho Bom Preço': [PR.oferta, PR.g(80)], 'Adega Gelada': [PR.oferta], 'Pizzaria Napolitana': [PR.fid], 'Burger House': [PR.oferta, PR.fid],
  'Drogaria Popular': [PR.g(50)], 'Supermercado Econômico': [PR.oferta], 'Confeitaria Delícia': [PR.g(120), PR.fid], 'Cantina Italiana': [PR.oferta]
};
function lojasSimuladas() {
  return SIMULADAS.map(([nome, cat, cor, tempo, aberta, nota, frete, km, produtos], i) => ({
    slug: 'demo', nome, categoria: cat, cor, tempoEstimado: tempo, aberta,
    situacao: aberta ? 'Aberto' : 'Fechado · abre hoje às 18:00', nota,
    entrega: frete === null ? 'fora' : 'ok', freteCentavos: frete ?? undefined, distanciaKm: km,
    produtos: produtos.map(p => ({ ...p, f: null })), simulada: true, ordem: i,
    promos: PROMOS_SIMULADAS[nome] || []
  }));
}

export async function renderizarGuia(root) {
  const simulacao = new URLSearchParams(location.search).has('simulacao');
  document.title = 'Lojas perto de você — Delivery Pro';
  document.body.classList.add('gd-pagina');
  if (simulacao) document.title = 'Simulação do Guia de Lojas — Delivery Pro';
  let local = lerLocal();
  const salvo = lerEstado();
  let dados = null, filtroCat = salvo.cat || 'todos', busca = salvo.busca || '';
  const filtros = { abertas: false, gratis: false, entregam: false, ...(salvo.filtros || {}) };
  let favoritas = lerFavoritas(simulacao);
  const guardar = () => gravarEstado({ busca, cat: filtroCat, filtros, y: window.scrollY });

  root.innerHTML = `
    <div class="gd">
      <header class="gd-topo">
        <div class="gd-topo-in">
          <div class="gd-marca"><span>🛵 Delivery Pro</span><a href="/" class="gd-lojista">Sou lojista</a></div>
          <div class="gd-topo-linha">
            <button class="gd-end" type="button" data-end aria-haspopup="dialog">Entregar em<br><b data-end-txt>📍 Escolher endereço ▾</b></button>
            <label class="gd-busca"><span aria-hidden="true">🔎</span><input type="search" placeholder="Buscar loja ou produto" aria-label="Buscar loja ou produto" data-busca autocomplete="off" /></label>
          </div>
        </div>
      </header>
      <div class="gd-corpo">
        <div class="gd-aviso hidden" data-aviso></div>
        ${simulacao ? '' : pedidosEmAndamento().map(p => `<a class="gd-pedido" href="/${esc(p.slug)}/pedido/${encodeURIComponent(p.id)}">
          <span>📦 Pedido <b>#${esc(String(p.numero || '').replace(/[^0-9]/g, ''))}</b>${p.loja ? ` · ${esc(p.loja)}` : ''}</span><b>Acompanhar →</b></a>`).join('')}
        <div class="gd-chips" data-chips role="group" aria-label="Categorias"></div>
        <div class="gd-chips gd-filtros" data-filtros role="group" aria-label="Filtros"></div>
        <p class="sr-only" aria-live="polite" data-falado></p>
        <main data-lista aria-busy="true">${esqueleto()}</main>
      </div>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const elLista = $('[data-lista]');

  const falar = (t) => { const el = $('[data-falado]'); if (el && el.textContent !== t) el.textContent = t; };
  const mostrarEndereco = () => { $('[data-end-txt]').textContent = local ? `📍 ${local.rotulo || 'Minha localização'} ▾` : '📍 Escolher endereço ▾'; };
  mostrarEndereco();

  // Cartão + coração de favorita (o coração fica fora do link, para não abrir a loja sem querer)
  const grade = (lista, termo = '') => `<div class="gd-grade">${lista.map(l => {
    const id = idLoja(l), fav = favoritas.includes(id);
    return `<div class="gd-card-wrap">${cardLojaHtml(l, { termo })}<button type="button" class="gd-fav${fav ? ' on' : ''}" data-fav="${esc(id)}" aria-pressed="${fav}" aria-label="${fav ? 'Tirar' : 'Pôr'} ${esc(l.nome)} nas favoritas">${fav ? '❤️' : '🤍'}</button></div>`;
  }).join('')}</div>`;

  function desenhar() {
    if (!dados) return;
    const lojas = dados.lojas || [];
    const presentes = CATEGORIAS.filter(c => lojas.some(l => l.categoria === c[0]));
    $('[data-chips]').innerHTML = presentes.length > 1
      ? [['todos', '', 'Todos'], ...presentes].map(([id, em, nome]) => `<button type="button" class="gd-chip${filtroCat === id ? ' on' : ''}" data-cat="${id}" aria-pressed="${filtroCat === id}">${em} ${esc(nome)}</button>`).join('')
      : '';
    root.querySelectorAll('[data-cat]').forEach(b => { b.onclick = () => { filtroCat = b.dataset.cat; guardar(); desenhar(); }; });
    if (filtroCat !== 'todos' && !presentes.some(c => c[0] === filtroCat)) filtroCat = 'todos';
    // Filtros rápidos ("Entregam em mim" só faz sentido com endereço escolhido)
    if (!local) filtros.entregam = false;
    const opcoes = [['abertas', '🟢 Só abertas'], ['gratis', '🛵 Entrega grátis'], ...(local ? [['entregam', '📍 Entregam em mim']] : [])];
    $('[data-filtros]').innerHTML = lojas.length > 1 ? opcoes.map(([k, t]) => `<button type="button" class="gd-chip gd-chip-filtro${filtros[k] ? ' on' : ''}" data-filtro="${k}" aria-pressed="${Boolean(filtros[k])}">${t}</button>`).join('') : '';
    root.querySelectorAll('[data-filtro]').forEach(b => { b.onclick = () => { filtros[b.dataset.filtro] = !filtros[b.dataset.filtro]; guardar(); desenhar(); }; });

    const termo = normal(busca);
    const filtrosAtivos = Object.values(filtros).some(Boolean);
    let lista = lojas.filter(l => (filtroCat === 'todos' || l.categoria === filtroCat)
      && (!filtros.abertas || l.aberta)
      && (!filtros.gratis || (l.entrega === 'ok' && !l.soRetirada && !Number(l.freteCentavos)))
      && (!filtros.entregam || (l.entrega === 'ok' && !l.soRetirada)));
    // Abertas sempre antes das fechadas; dentro de cada grupo: entregam no endereço antes, depois a distância.
    // (Na simulação, a loja real vem primeiro dentro do seu grupo.)
    const longe = (l) => l.entrega === 'fora' || l.entrega === 'bloqueado';
    const ordem = (l) => (l.aberta ? 0 : 10) + (longe(l) ? 2 : 0) + (l.real ? -1 : 0);
    lista.sort((a, b) => ordem(a) - ordem(b) || (a.distanciaKm ?? 999) - (b.distanciaKm ?? 999) || a.nome.localeCompare(b.nome));

    let html = '';
    if (termo.length >= 2) {
      const lojasAchadas = lista.filter(l => normal(l.nome).includes(termo) || normal(categoria(l.categoria)[2]).includes(termo) || normal(l.descricao).includes(termo));
      const produtos = [];
      for (const l of lista) {
        if (l.entrega === 'fora' || l.entrega === 'bloqueado') continue;
        for (const p of l.produtos || []) if (normal(p.n).includes(termo)) produtos.push({ ...p, loja: l });
      }
      produtos.sort((a, b) => (a.loja.aberta ? 0 : 1) - (b.loja.aberta ? 0 : 1) || a.p - b.p);
      if (produtos.length) {
        html += `<h3 class="gd-sec">Produtos <small>${produtos.length > 40 ? 'os 40 primeiros' : `${produtos.length}`}</small></h3>`;
        html += '<div class="gd-grade">' + produtos.slice(0, 40).map(p => `<a class="gd-prod${p.loja.aberta ? '' : ' gd-off'}" href="/${esc(p.loja.slug)}?${p.id ? `item=${encodeURIComponent(p.id)}&` : ''}origem=guia"${p.loja.real ? ' data-real' : ''}>
          ${p.f ? `<img class="gd-prod-ft" src="${esc(p.f)}" alt="" loading="lazy" />` : `<span class="gd-prod-ft">${categoria(p.loja.categoria)[1]}</span>`}
          <span class="gd-prod-txt"><b>${marcarTermo(p.n, busca)}</b><small>${esc(p.loja.nome)}</small>${p.loja.aberta ? '' : `<span class="gd-selo-fechada">● ${esc(textoFechada(p.loja.situacao))}</span>`}</span>
          <span class="gd-prod-pr">${formatarCentavos(p.p)}</span></a>`).join('') + '</div>';
      }
      html += lojasAchadas.length ? `<h3 class="gd-sec">Lojas</h3>${grade(lojasAchadas, busca)}` : '';
      if (!html) html = `<p class="gd-vazio">Nada encontrado para "${esc(busca)}"${filtrosAtivos ? ' com os filtros escolhidos' : ''}.</p>`;
      falar(`${produtos.length} ${produtos.length === 1 ? 'produto' : 'produtos'} e ${lojasAchadas.length} ${lojasAchadas.length === 1 ? 'loja' : 'lojas'} encontrados`);
    } else {
      // Favoritas primeiro (abertas antes das fechadas, como no resto); não repetem nas outras seções
      const favs = lista.filter(l => favoritas.includes(idLoja(l)));
      const resto = lista.filter(l => !favoritas.includes(idLoja(l)));
      const entregam = resto.filter(l => l.aberta && !longe(l));
      const retirar = resto.filter(l => l.aberta && longe(l));
      const fechadas = resto.filter(l => !l.aberta);
      const qtd = (n) => `${n} ${n === 1 ? 'loja' : 'lojas'}`;
      if (!lista.length) html = filtrosAtivos || filtroCat !== 'todos'
        ? '<p class="gd-vazio">Nenhuma loja com esses filtros. <button class="btn-outline-sm" type="button" data-limpar>Limpar filtros</button></p>'
        : `<p class="gd-vazio">Nenhuma loja por aqui ainda.${local ? ' Tente outro endereço no topo.' : ''}</p>`;
      if (favs.length) html += `<h3 class="gd-sec">❤️ Suas favoritas <small>${qtd(favs.length)}</small></h3>${grade(favs)}`;
      if (entregam.length) html += `<h3 class="gd-sec">${local ? 'Abertas · entregam em você' : 'Abertas agora'} <small>${qtd(entregam.length)}</small></h3>${grade(entregam)}`;
      if (retirar.length) html += `<h3 class="gd-sec">Abertas mais longe <small>dá para retirar na loja</small></h3>${grade(retirar)}`;
      if (fechadas.length) html += `<h3 class="gd-sec">Fechadas agora <small>dá para ver o cardápio</small></h3>${grade(fechadas)}`;
      if (!local && lista.length) html = '<p class="gd-dica">Escolha seu endereço no topo para ver a taxa de entrega e a distância de cada loja.</p>' + html;
    }
    if (termo.length < 2) falar(`${lista.length} ${lista.length === 1 ? 'loja' : 'lojas'} na lista`);
    elLista.innerHTML = html;
    elLista.setAttribute('aria-busy', 'false');
    const limpar = elLista.querySelector('[data-limpar]');
    if (limpar) limpar.onclick = () => { filtroCat = 'todos'; Object.keys(filtros).forEach(k => { filtros[k] = false; }); guardar(); desenhar(); };
    if (rolarPara) { const y = rolarPara; rolarPara = 0; requestAnimationFrame(() => window.scrollTo(0, y)); }
  }

  // Coração: põe/tira das favoritas sem abrir a loja
  elLista.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fav]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const id = b.dataset.fav;
    const era = favoritas.includes(id);
    favoritas = era ? favoritas.filter(x => x !== id) : [id, ...favoritas];
    gravarFavoritas(favoritas, simulacao);
    showToast(era ? 'Saiu das favoritas.' : '❤️ Loja salva nas favoritas: ela aparece primeiro.');
    desenhar();
  });

  async function carregar() {
    elLista.innerHTML = esqueleto();
    elLista.setAttribute('aria-busy', 'true');
    try {
      if (simulacao) {
        if (!local) { local = { lat: 0, lng: 0, rotulo: 'Rua das Flores, 120 · Centro', exemplo: true }; mostrarEndereco(); }
        // Master logado: as lojas de verdade entram na simulação (marcadas como "real")
        let reais = [];
        if (auth.currentUser) {
          try { reais = ((await buscarLista(local, true)).lojas || []).map(l => ({ ...l, categoria: l.categoria || categoriaDoRamo(l.ramo) })); } catch (_) {}
        }
        dados = { lancado: true, lojas: [...reais, ...lojasSimuladas()] };
        const aviso = $('[data-aviso]');
        aviso.textContent = reais.length
          ? `🧪 Simulação: ${reais.length === 1 ? 'sua loja real aparece' : `suas ${reais.length} lojas reais aparecem`} primeiro, com os dados de verdade e a etiqueta "Sua loja · real" (tocando, abre a vitrine dela). As outras são de exemplo.${local.exemplo ? ' A taxa das lojas reais é de exemplo, a ~1 km da loja: escolha um endereço no topo para ver a taxa certa.' : ''}`
          : `🧪 Simulação: estas lojas são de exemplo, só para ver como o guia fica.${auth.currentUser ? '' : ' Entre como Master para ver as suas lojas reais aqui também.'}`;
        aviso.classList.remove('hidden');
        desenhar();
        return;
      }
      dados = await buscarLista(local);
      if (dados.lancado === false && !(dados.lojas || []).length) {
        root.querySelector('.gd-busca').classList.add('hidden');
        root.querySelector('[data-end]').classList.add('hidden');
        elLista.innerHTML = `<div class="gd-embreve"><div style="font-size:48px">🗺️</div><h2>Em breve</h2>
          <p>Aqui você vai encontrar todas as lojas da sua região num lugar só, com o cardápio de cada uma.</p>
          <a class="btn-primary" href="/">Conhecer o Delivery Pro</a></div>`;
        return;
      }
      const aviso = $('[data-aviso]');
      if (dados.lancado === false) { aviso.textContent = '🔒 Prévia do Master: os clientes ainda não veem esta página.'; aviso.classList.remove('hidden'); }
      desenhar();
    } catch (err) {
      elLista.setAttribute('aria-busy', 'false');
      elLista.innerHTML = `<p class="gd-vazio" role="alert">${esc(err.message)}<br><button class="btn-outline-sm" type="button" data-tentar>Tentar de novo</button></p>`;
      $('[data-tentar]').onclick = carregar;
    }
  }

  // Na simulação as lojas não existem: o toque só explica o que aconteceria
  if (simulacao) root.addEventListener('click', (e) => {
    const a = e.target.closest('.gd-loja, .gd-prod');
    if (!a || a.dataset.real !== undefined) return; // loja real: abre a vitrine de verdade
    e.preventDefault();
    const nome = a.querySelector('strong, small')?.textContent || 'a loja';
    showToast(`Na versão real, abre o cardápio de ${nome.split(' · ')[0]} para o cliente pedir.`, 4000);
  });

  let espera;
  $('[data-busca]').value = busca;
  $('[data-busca]').oninput = (e) => { clearTimeout(espera); espera = setTimeout(() => { busca = e.target.value; guardar(); desenhar(); }, 150); };
  // Antes de abrir uma loja, guarda onde o cliente estava (o Voltar devolve a mesma tela)
  root.addEventListener('click', (e) => { if (e.target.closest('a.gd-loja, a.gd-prod')) guardar(); }, true);
  let rolarPara = Number(salvo.y) || 0;

  $('[data-end]').onclick = () => {
    const salvos = simulacao ? [] : enderecosSalvos();
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'gd-end-titulo');
    overlay.innerHTML = `
      <div class="card gc-form" style="max-width:400px; width:100%; margin:0;">
        <div style="display:flex; justify-content:space-between; align-items:center;"><h3 id="gd-end-titulo">📍 Onde você está?</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button></div>
        ${salvos.length ? `<p class="gc-dica" style="margin:6px 0 4px;">Seus endereços salvos</p>${salvos.map((e, i) => `<button type="button" class="gd-end-salvo" data-salvo="${i}"><b>${iconeApelido(e.apelido)} ${esc(e.apelido)}</b><small>${esc(e.endereco)}</small></button>`).join('')}<p class="gc-dica" style="text-align:center; margin:10px 0;">ou</p>` : ''}
        <button class="btn-primary" type="button" data-gps style="margin-top:8px;">📡 Usar minha localização</button>
        <p class="gc-dica" style="text-align:center; margin:10px 0;">ou</p>
        <label>Seu CEP<input inputmode="numeric" maxlength="9" placeholder="00000-000" data-cep /></label>
        <button class="btn-outline-sm" type="button" data-ok-cep style="margin-top:8px; width:100%;">Buscar pelo CEP</button>
        <p class="gc-dica" data-msg aria-live="polite"></p>
      </div>`;
    document.body.appendChild(overlay);
    const msg = overlay.querySelector('[data-msg]');
    const fechar = () => { overlay.remove(); $('[data-end]').focus(); };
    overlay.querySelector('[data-fechar]').onclick = fechar;
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
    const usar = (l) => { local = l; if (!simulacao) gravarLocal(l); mostrarEndereco(); fechar(); carregar(); };
    overlay.querySelectorAll('[data-salvo]').forEach(b => {
      b.onclick = () => {
        const e = salvos[Number(b.dataset.salvo)];
        const cep = String((e.campos && e.campos.cep) || '').replace(/\D/g, '');
        usar({ lat: Number(e.destino.lat), lng: Number(e.destino.lng), rotulo: `${e.apelido} · ${String(e.endereco).slice(0, 40)}`, apelido: e.apelido, ...(cep.length === 8 ? { cep } : {}) });
      };
    });
    (overlay.querySelector('[data-salvo]') || overlay.querySelector('[data-gps]')).focus();
    overlay.querySelector('[data-gps]').onclick = () => {
      if (!navigator.geolocation) { msg.textContent = 'Este aparelho não informa a localização. Use o CEP.'; return; }
      msg.textContent = 'Procurando você...';
      navigator.geolocation.getCurrentPosition(
        (p) => usar({ lat: p.coords.latitude, lng: p.coords.longitude, rotulo: 'Minha localização' }),
        () => { msg.textContent = 'Não deu para pegar a localização. Libere a permissão ou use o CEP.'; },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 }
      );
    };
    overlay.querySelector('[data-ok-cep]').onclick = async () => {
      const cep = overlay.querySelector('[data-cep]').value.replace(/\D/g, '');
      if (cep.length !== 8) { msg.textContent = 'Digite os 8 números do CEP.'; return; }
      msg.textContent = 'Procurando o CEP...';
      try { usar(await localPorCep(cep)); } catch (err) { msg.textContent = err.message || 'Não foi possível buscar agora.'; }
    };
  };

  carregar();
}
