// Página /lojas: Guia com todas as lojas que quiseram aparecer (qualquer plano, sem comissão).
// Tocou na loja ou no produto → abre o cardápio que a loja já tem (/{slug}).
// Enquanto o Master não lança, só ele vê a lista; os outros veem "em breve".
import { auth, esc, formatarCentavos } from './config.js';
import { CATEGORIAS, categoria, cardLojaHtml } from './guia-dados.js';

const CHAVE_LOCAL = 'dp_guia_local';
const normal = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

function lerLocal() {
  try { const l = JSON.parse(localStorage.getItem(CHAVE_LOCAL) || 'null'); return l && Number.isFinite(l.lat) && Number.isFinite(l.lng) ? l : null; } catch (_) { return null; }
}
function gravarLocal(l) { try { localStorage.setItem(CHAVE_LOCAL, JSON.stringify(l)); } catch (_) {} }

async function buscarLista(local) {
  const q = local ? `?lat=${local.lat.toFixed(5)}&lng=${local.lng.toFixed(5)}` : '';
  const headers = {};
  if (auth.currentUser) { try { headers.Authorization = `Bearer ${await auth.currentUser.getIdToken()}`; } catch (_) {} }
  const r = await fetch(`/api/guia${q}`, { headers });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível carregar as lojas.');
  return d;
}

// CEP → ponto no mapa (ViaCEP + OpenStreetMap). Só o CEP sai do aparelho.
async function localPorCep(cep) {
  const v = await (await fetch(`https://viacep.com.br/ws/${cep}/json/`)).json();
  if (!v || v.erro) throw new Error('CEP não encontrado.');
  const consulta = [v.logradouro, v.bairro, v.localidade, v.uf].filter(Boolean).join(', ');
  const q = new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'br', q: consulta });
  let d = await (await fetch(`https://nominatim.openstreetmap.org/search?${q}`, { headers: { 'Accept-Language': 'pt-BR' } })).json();
  if (!Array.isArray(d) || !d[0]) {
    q.set('q', [v.localidade, v.uf].join(', '));
    d = await (await fetch(`https://nominatim.openstreetmap.org/search?${q}`, { headers: { 'Accept-Language': 'pt-BR' } })).json();
  }
  if (!Array.isArray(d) || !d[0]) throw new Error('Não achamos esse CEP no mapa. Tente usar a localização.');
  return { lat: Number(d[0].lat), lng: Number(d[0].lon), rotulo: [v.logradouro, v.bairro || v.localidade].filter(Boolean).join(' · ') || `CEP ${cep}` };
}

export async function renderizarGuia(root) {
  document.title = 'Lojas perto de você — Delivery Pro';
  document.body.classList.add('gd-pagina');
  let local = lerLocal();
  let dados = null, filtroCat = 'todos', busca = '';

  root.innerHTML = `
    <div class="gd">
      <header class="gd-topo">
        <div class="gd-marca"><span>🛵 Delivery Pro</span><a href="/" class="gd-lojista">Sou lojista</a></div>
        <button class="gd-end" type="button" data-end>Entregar em<br><b data-end-txt>📍 Escolher endereço ▾</b></button>
        <label class="gd-busca">🔎<input type="search" placeholder="Buscar loja ou produto" data-busca autocomplete="off" /></label>
      </header>
      <div class="gd-aviso hidden" data-aviso></div>
      <div class="gd-chips" data-chips></div>
      <main data-lista><p class="gd-vazio">Carregando lojas...</p></main>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const elLista = $('[data-lista]');

  const mostrarEndereco = () => { $('[data-end-txt]').textContent = local ? `📍 ${local.rotulo || 'Minha localização'} ▾` : '📍 Escolher endereço ▾'; };
  mostrarEndereco();

  function desenhar() {
    if (!dados) return;
    const lojas = dados.lojas || [];
    const presentes = CATEGORIAS.filter(c => lojas.some(l => l.categoria === c[0]));
    $('[data-chips]').innerHTML = presentes.length > 1
      ? [['todos', '', 'Todos'], ...presentes].map(([id, em, nome]) => `<button type="button" class="gd-chip${filtroCat === id ? ' on' : ''}" data-cat="${id}">${em} ${esc(nome)}</button>`).join('')
      : '';
    root.querySelectorAll('[data-cat]').forEach(b => { b.onclick = () => { filtroCat = b.dataset.cat; desenhar(); }; });

    const termo = normal(busca);
    let lista = lojas.filter(l => filtroCat === 'todos' || l.categoria === filtroCat);
    const ordem = (l) => (l.entrega === 'fora' || l.entrega === 'bloqueado' ? 2 : 0) + (l.aberta ? 0 : 1);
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
        html += produtos.slice(0, 40).map(p => `<a class="gd-prod${p.loja.aberta ? '' : ' gd-off'}" href="/${esc(p.loja.slug)}">
          ${p.f ? `<img class="gd-prod-ft" src="${esc(p.f)}" alt="" loading="lazy" />` : `<span class="gd-prod-ft">${categoria(p.loja.categoria)[1]}</span>`}
          <span class="gd-prod-txt"><b>${esc(p.n)}</b><small>${esc(p.loja.nome)}${p.loja.aberta ? '' : ' · fechada'}</small></span>
          <span class="gd-prod-pr">${formatarCentavos(p.p)}</span></a>`).join('');
      }
      html += lojasAchadas.length ? `<h3 class="gd-sec">Lojas</h3>${lojasAchadas.map(l => cardLojaHtml(l)).join('')}` : '';
      if (!html) html = `<p class="gd-vazio">Nada encontrado para "${esc(busca)}".</p>`;
    } else {
      const entregam = lista.filter(l => l.entrega !== 'fora' && l.entrega !== 'bloqueado');
      const outras = lista.filter(l => l.entrega === 'fora' || l.entrega === 'bloqueado');
      if (!lista.length) html = '<p class="gd-vazio">Nenhuma loja por aqui ainda.</p>';
      if (entregam.length) html += `<h3 class="gd-sec">${local ? 'Lojas que entregam em você' : 'Lojas'} <small>${entregam.length} ${entregam.length === 1 ? 'loja' : 'lojas'}</small></h3>${entregam.map(l => cardLojaHtml(l)).join('')}`;
      if (outras.length) html += `<h3 class="gd-sec">Mais longe <small>dá para retirar na loja</small></h3>${outras.map(l => cardLojaHtml(l)).join('')}`;
      if (!local && lista.length) html = '<p class="gd-dica">Escolha seu endereço no topo para ver a taxa de entrega e a distância de cada loja.</p>' + html;
    }
    elLista.innerHTML = html;
  }

  async function carregar() {
    elLista.innerHTML = '<p class="gd-vazio">Carregando lojas...</p>';
    try {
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
      elLista.innerHTML = `<p class="gd-vazio">${esc(err.message)}<br><button class="btn-outline-sm" type="button" data-tentar>Tentar de novo</button></p>`;
      $('[data-tentar]').onclick = carregar;
    }
  }

  let espera;
  $('[data-busca]').oninput = (e) => { clearTimeout(espera); espera = setTimeout(() => { busca = e.target.value; desenhar(); }, 150); };

  $('[data-end]').onclick = () => {
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay';
    overlay.innerHTML = `
      <div class="card gc-form" style="max-width:400px; width:100%; margin:0;">
        <div style="display:flex; justify-content:space-between; align-items:center;"><h3>📍 Onde você está?</h3><button class="btn-outline-sm" type="button" data-fechar>✕</button></div>
        <button class="btn-primary" type="button" data-gps style="margin-top:8px;">📡 Usar minha localização</button>
        <p class="gc-dica" style="text-align:center; margin:10px 0;">ou</p>
        <label>Seu CEP<input inputmode="numeric" maxlength="9" placeholder="00000-000" data-cep /></label>
        <button class="btn-outline-sm" type="button" data-ok-cep style="margin-top:8px; width:100%;">Buscar pelo CEP</button>
        <p class="gc-dica" data-msg></p>
      </div>`;
    document.body.appendChild(overlay);
    const msg = overlay.querySelector('[data-msg]');
    const fechar = () => overlay.remove();
    overlay.querySelector('[data-fechar]').onclick = fechar;
    const usar = (l) => { local = l; gravarLocal(l); mostrarEndereco(); fechar(); carregar(); };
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
