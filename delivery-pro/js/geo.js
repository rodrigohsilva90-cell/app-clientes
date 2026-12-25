// Cálculo exato de distância em metros entre duas coordenadas (Fórmula de Haversine)
export function calcularDistanciaMetros(lat1, lng1, lat2, lng2) {
  const R = 6371000; // Raio da Terra em metros
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

// Calcula o ângulo de direção (Bearing) para girar o ícone da moto na direção da rua
export function calcularAnguloDirecao(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const dLng = toRad(lng2 - lng1);
  const y = Math.sin(dLng) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

// Valida se o entregador está dentro do raio permitido (100m + margem de precisão do GPS)
export function validarCercaEntrega(motoCoords, destinoCoords, raioBaseMetros = 100) {
  const distancia = calcularDistanciaMetros(
    motoCoords.lat,
    motoCoords.lng,
    destinoCoords.lat,
    destinoCoords.lng
  );
  const margemPrecisao = Math.min(Number(motoCoords.accuracy) || 0, 40); // Limita tolerância extra a 40m
  const limiteEfetivo = raioBaseMetros + margemPrecisao;

  return {
    permitido: distancia <= limiteEfetivo,
    distanciaMetros: distancia,
    limiteEfetivo
  };
}

// Inicializa o mapa Leaflet com OpenStreetMap padrão oficial
export function criarMapaRastreamento(elementId, centroCoords, zoom = 15, opcoes = {}) {
  const map = L.map(elementId, opcoes).setView([centroCoords.lat, centroCoords.lng], zoom);

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap'
  }).addTo(map);

  return map;
}

// Complemento que deixa o mapa GIRAR (navegação com a frente da moto sempre para cima).
// Carregado só no app do motoboy, uma vez. Devolve true se o mapa pode girar.
let giroCarregando = null;
export function carregarGiroMapa() {
  if (typeof L === 'undefined') return Promise.resolve(false);
  if (L.Map.prototype.setBearing) return Promise.resolve(true);
  if (!giroCarregando) giroCarregando = new Promise((ok) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/leaflet-rotate@0.2.8/dist/leaflet-rotate.js';
    s.onload = () => ok(Boolean(L.Map.prototype.setBearing));
    s.onerror = () => { giroCarregando = null; ok(false); };
    document.head.appendChild(s);
    setTimeout(() => ok(Boolean(L.Map.prototype.setBearing)), 6000); // sem internet: segue sem girar
  });
  return giroCarregando;
}

// ---- Geometria do caminho (plano local em metros, suficiente para distâncias de cidade) ----
function emMetros(ref) {
  const kx = 111320 * Math.cos((ref.lat * Math.PI) / 180), ky = 110540;
  return { x: (p) => (p.lng - ref.lng) * kx, y: (p) => (p.lat - ref.lat) * ky };
}

// Ponto do caminho mais perto de "pos": { i (trecho), t (0..1 dentro do trecho), ponto, distancia (m) }
export function projetarNoCaminho(pontos, pos) {
  const m = emMetros(pos);
  let melhor = { i: 0, t: 0, ponto: pontos[0], distancia: Infinity };
  for (let i = 0; i < pontos.length - 1; i++) {
    const ax = m.x(pontos[i]), ay = m.y(pontos[i]), bx = m.x(pontos[i + 1]), by = m.y(pontos[i + 1]);
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const px = ax + t * dx, py = ay + t * dy, d = Math.sqrt(px * px + py * py);
    if (d < melhor.distancia) {
      melhor = { i, t, distancia: d, ponto: { lat: pontos[i].lat + (pontos[i + 1].lat - pontos[i].lat) * t, lng: pontos[i].lng + (pontos[i + 1].lng - pontos[i].lng) * t } };
    }
  }
  return melhor;
}

// Pedaço do caminho entre duas projeções (seguindo as curvas da rua)
export function trechoDoCaminho(pontos, de, ate) {
  const depois = ate.i > de.i || (ate.i === de.i && ate.t >= de.t);
  if (!depois) return [de.ponto, ate.ponto];
  return [de.ponto, ...pontos.slice(de.i + 1, ate.i + 1), ate.ponto];
}

// Pedaço do caminho entre duas distâncias (em metros) desde o início — usado no simulador
export function trechoPorDistancia(pontos, d0, d1) {
  const pontoEm = (alvo) => {
    let resto = alvo;
    for (let i = 0; i < pontos.length - 1; i++) {
      const seg = calcularDistanciaMetros(pontos[i].lat, pontos[i].lng, pontos[i + 1].lat, pontos[i + 1].lng);
      if (resto <= seg || i === pontos.length - 2) {
        const t = seg ? Math.min(1, resto / seg) : 0;
        return { i, t, ponto: { lat: pontos[i].lat + (pontos[i + 1].lat - pontos[i].lat) * t, lng: pontos[i].lng + (pontos[i + 1].lng - pontos[i].lng) * t } };
      }
      resto -= seg;
    }
    return { i: 0, t: 0, ponto: pontos[0] };
  };
  return trechoDoCaminho(pontos, pontoEm(d0), pontoEm(d1));
}

export function comprimentoCaminho(pontos) {
  let total = 0;
  for (let i = 1; i < pontos.length; i++) total += calcularDistanciaMetros(pontos[i - 1].lat, pontos[i - 1].lng, pontos[i].lat, pontos[i].lng);
  return total;
}

// Cria o marcador da moto. Ela anda SEMPRE por um caminho (lista de pontos), em velocidade
// constante, seguindo as curvas. O desenho 🛵 olha para a esquerda: em vez de girar (ficaria de
// cabeça para baixo), ele é espelhado — e só troca de lado quando a moto vai claramente para
// leste ou oeste (indo para norte/sul ele mantém o lado, para não ficar "dançando").
export function criarMarcadorMoto(map, coordsIniciais) {
  const motoIcon = L.divIcon({
    className: 'moto-marker-wrapper',
    html: '<div class="moto-icone"><span class="moto-emoji">🛵</span></div>',
    iconSize: [48, 48],
    iconAnchor: [24, 24]
  });

  const marker = L.marker([coordsIniciais.lat, coordsIniciais.lng], { icon: motoIcon, zIndexOffset: 1000 }).addTo(map);
  let posAtual = { ...coordsIniciais };
  let animFrame = null;
  let ladoDireito = false;

  function virarPara(a, b) {
    if (calcularDistanciaMetros(a.lat, a.lng, b.lat, b.lng) < 4) return;
    const ang = calcularAnguloDirecao(a.lat, a.lng, b.lat, b.lng);
    let novo = ladoDireito;
    if (ang > 25 && ang < 155) novo = true;        // leste
    else if (ang > 205 && ang < 335) novo = false; // oeste
    if (novo !== ladoDireito) {
      ladoDireito = novo;
      const emoji = marker.getElement() && marker.getElement().querySelector('.moto-emoji');
      if (emoji) emoji.style.transform = ladoDireito ? 'scaleX(-1)' : 'scaleX(1)';
    }
  }

  function moverPeloCaminho(caminho, duracaoMs = 2000) {
    if (animFrame) cancelAnimationFrame(animFrame);
    const pts = [posAtual, ...caminho.filter(Boolean)];
    const segs = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = calcularDistanciaMetros(pts[i - 1].lat, pts[i - 1].lng, pts[i].lat, pts[i].lng);
      segs.push(d); total += d;
    }
    const destino = pts[pts.length - 1];
    if (total < 0.5) { posAtual = { ...destino }; marker.setLatLng([destino.lat, destino.lng]); return; }
    const inicio = performance.now();
    function step(agora) {
      const andado = Math.min((agora - inicio) / duracaoMs, 1) * total;
      let resto = andado, i = 0;
      while (i < segs.length - 1 && resto > segs[i]) { resto -= segs[i]; i++; }
      const t = segs[i] ? Math.min(1, resto / segs[i]) : 1;
      const a = pts[i], b = pts[i + 1];
      virarPara(a, b);
      // posAtual acompanha a tela a cada quadro: se chegar posição nova no meio, continua daqui (sem voltar)
      posAtual = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
      marker.setLatLng([posAtual.lat, posAtual.lng]);
      if (andado < total) animFrame = requestAnimationFrame(step);
      else posAtual = { ...destino };
    }
    animFrame = requestAnimationFrame(step);
  }

  const moverSuavemente = (novasCoords, duracaoMs = 2000) => moverPeloCaminho([novasCoords], duracaoMs);
  return { marker, moverSuavemente, moverPeloCaminho, posicao: () => ({ ...posAtual }) };
}

// Caminho pelas ruas (OSRM / OpenStreetMap, gratuito).
// 1º servidor: FOSSGIS (routing.openstreetmap.de), mais estável que o servidor de teste do OSRM;
// se falhar ou demorar, tenta o outro. Pede até 3 caminhos e fica com o MAIS CURTO em km
// (desde que não demore muito mais que o mais rápido) — fica mais perto do que o Google Maps mostra.
const SERVIDORES_ROTA = [
  'https://routing.openstreetmap.de/routed-car/route/v1/driving',
  'https://router.project-osrm.org/route/v1/driving'
];
const FOLGA_TEMPO = 1.25; // aceita um caminho até 25% mais demorado se ele for mais curto
const cacheRotas = new Map();
const chavePonto = (p) => `${Number(p.lng).toFixed(5)},${Number(p.lat).toFixed(5)}`;

// Entre os caminhos que o servidor devolveu: o mais curto entre os que não demoram muito mais que o mais rápido
export function escolherRotaMaisCurta(rotas) {
  const ok = (rotas || []).filter(r => r && Number.isFinite(r.distance) && r.geometry);
  if (!ok.length) return null;
  const maisRapida = Math.min(...ok.map(r => Number(r.duration) || Infinity));
  const aceitas = ok.filter(r => !(Number(r.duration) > maisRapida * FOLGA_TEMPO));
  return (aceitas.length ? aceitas : ok).reduce((m, r) => (r.distance < m.distance ? r : m));
}

// Um trecho de A até B: devolve a rota escolhida (formato OSRM) ou null. Guarda por 3 min (o mapa redesenha várias vezes).
async function rotaDoTrecho(a, b, passos = false) {
  const chave = `${chavePonto(a)};${chavePonto(b)}${passos ? '|p' : ''}`;
  const guardada = cacheRotas.get(chave);
  if (guardada && Date.now() - guardada.em < 3 * 60000) return guardada.rota;
  for (const base of SERVIDORES_ROTA) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 8000) : null;
    try {
      const r = await fetch(`${base}/${chavePonto(a)};${chavePonto(b)}?overview=full&geometries=geojson&alternatives=3${passos ? '&steps=true' : ''}`, ctl ? { signal: ctl.signal } : undefined);
      if (!r.ok) continue;
      const d = await r.json();
      const rota = d && d.code === 'Ok' ? escolherRotaMaisCurta(d.routes) : null;
      if (!rota) continue;
      if (cacheRotas.size > 40) cacheRotas.delete(cacheRotas.keys().next().value);
      cacheRotas.set(chave, { rota, em: Date.now() });
      return rota;
    } catch (_) { /* tenta o próximo servidor */ } finally { if (timer) clearTimeout(timer); }
  }
  return null;
}
const pontosDaRota = (rota) => rota.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));

// 🛣 DISTÂNCIA PELAS RUAS entre vários pontos (para escolher a ordem das paradas e o desvio de um pedido extra).
// Uma chamada só (/table do mesmo servidor gratuito da rota) traz todos os pares; cada par fica guardado 20 min.
// Sem internet ou servidor fora: quem chama segue pela linha reta, como antes.
const paresRuas = new Map(); // "a>b" -> { m, em }
const VALIDADE_PAR = 20 * 60000;
const pontoOk = (p) => Boolean(p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)));
const chavePar = (a, b) => `${chavePonto(a)}>${chavePonto(b)}`;
export function distanciaRuasGuardada(a, b) {
  if (!pontoOk(a) || !pontoOk(b)) return null;
  if (chavePonto(a) === chavePonto(b)) return 0;
  const g = paresRuas.get(chavePar(a, b));
  return g && Date.now() - g.em < VALIDADE_PAR ? g.m : null;
}
// Mede uma lista de pontos: se TODOS os pares já vieram pelas ruas, mede pelas ruas; se faltar algum, mede
// tudo em linha reta (nunca mistura as duas réguas numa mesma comparação). Devolve { dist(a,b), ruas }.
export function reguaDistancia(pontos) {
  const ps = pontos.filter(pontoOk);
  const ruas = ps.length > 1 && ps.every(a => ps.every(b => distanciaRuasGuardada(a, b) !== null));
  return {
    ruas,
    dist: (a, b) => {
      if (ruas) { const m = distanciaRuasGuardada(a, b); if (m !== null) return m; }
      return calcularDistanciaMetros(a.lat, a.lng, b.lat, b.lng);
    }
  };
}
const emAndamento = new Map();
const falhouEm = new Map(); // não insiste no servidor por 2 min depois de uma falha (ele pede uso leve)
// Busca (uma vez) as distâncias pelas ruas entre os pontos. Devolve true se agora estão todas guardadas.
export async function carregarDistanciasRuas(pontos) {
  const unicos = [];
  pontos.filter(pontoOk).forEach(p => { if (!unicos.some(u => chavePonto(u) === chavePonto(p))) unicos.push({ lat: Number(p.lat), lng: Number(p.lng) }); });
  if (unicos.length < 2 || unicos.length > 25) return false; // até 25 pontos numa chamada (limite dos servidores)
  if (reguaDistancia(unicos).ruas) return true;
  const coords = unicos.map(chavePonto).join(';');
  if (emAndamento.has(coords)) return emAndamento.get(coords);
  if (Date.now() - (falhouEm.get(coords) || 0) < 2 * 60000) return false;
  const tarefa = (async () => {
    for (const base of SERVIDORES_ROTA) {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), 8000) : null;
      try {
        const r = await fetch(`${base.replace('/route/v1/', '/table/v1/')}/${coords}?annotations=distance`, ctl ? { signal: ctl.signal } : undefined);
        if (!r.ok) continue;
        const d = await r.json();
        const m = d && d.code === 'Ok' && Array.isArray(d.distances) ? d.distances : null;
        if (!m || m.length !== unicos.length) continue;
        const em = Date.now();
        if (paresRuas.size > 2000) paresRuas.clear();
        m.forEach((linha, i) => (linha || []).forEach((v, j) => {
          if (i !== j && Number.isFinite(v) && v >= 0) paresRuas.set(chavePar(unicos[i], unicos[j]), { m: v, em });
        }));
        if (reguaDistancia(unicos).ruas) return true;
        break; // respondeu, mas faltou algum par (ponto sem rua por perto): fica na linha reta
      } catch (_) { /* tenta o próximo servidor */ } finally { if (timer) clearTimeout(timer); }
    }
    if (falhouEm.size > 50) falhouEm.clear();
    falhouEm.set(coords, Date.now());
    return false;
  })();
  emAndamento.set(coords, tarefa);
  try { return await tarefa; } finally { emAndamento.delete(coords); }
}

// ⏱ PREVISÃO DE CHEGADA (tempo pelas ruas de onde o motoboy está até cada parada, na ordem da rota).
// Uma chamada só (/route com todas as paradas, sem o desenho) no mesmo servidor gratuito da rota.
// Guarda 60 s (pontos arredondados ~100 m); depois de uma falha espera 2 min (o servidor pede uso leve).
// Os tempos do servidor são de carro; para a moto é uma estimativa (por isso a tela mostra uma faixa).
export const PARADA_SEG = 180;       // tempo médio entregando em cada parada antes (hipótese: 3 min)
const VELOCIDADE_RETA = 20 / 3.6;    // sem servidor: 20 km/h ...
const FATOR_RUAS = 1.4;              // ... sobre a linha reta x 1,4 (as ruas dão 1,4 a 1,7 vez a reta em Resende)
const temposGuardados = new Map();   // chave -> { trechos, em }
let temposFalhouEm = 0;
const chaveTempo = (p) => `${Number(p.lng).toFixed(3)},${Number(p.lat).toFixed(3)}`;
// Segundos de cada trecho (ponto 0 -> 1, 1 -> 2...) pelas ruas, ou null.
export async function buscarTemposParadas(pontos) {
  const ps = (pontos || []).filter(pontoOk);
  if (ps.length < 2 || ps.length !== (pontos || []).length || ps.length > 25) return null;
  const chave = ps.map(chaveTempo).join(';');
  const g = temposGuardados.get(chave);
  if (g && Date.now() - g.em < 60000) return g.trechos;
  if (Date.now() - temposFalhouEm < 2 * 60000) return null;
  const coords = ps.map(chavePonto).join(';');
  for (const base of SERVIDORES_ROTA) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 8000) : null;
    try {
      const r = await fetch(`${base}/${coords}?overview=false&alternatives=false&steps=false`, ctl ? { signal: ctl.signal } : undefined);
      if (!r.ok) continue;
      const d = await r.json();
      const legs = d && d.code === 'Ok' && d.routes && d.routes[0] && d.routes[0].legs;
      if (!Array.isArray(legs) || legs.length !== ps.length - 1 || !legs.every(l => Number.isFinite(l.duration) && l.duration >= 0)) continue;
      const trechos = legs.map(l => l.duration);
      if (temposGuardados.size > 30) temposGuardados.delete(temposGuardados.keys().next().value);
      temposGuardados.set(chave, { trechos, em: Date.now() });
      return trechos;
    } catch (_) { /* tenta o próximo servidor */ } finally { if (timer) clearTimeout(timer); }
  }
  temposFalhouEm = Date.now();
  return null;
}
// Sem servidor: estimativa pela linha reta (mesmos trechos).
export function temposEmLinhaReta(pontos) {
  const ps = (pontos || []).filter(pontoOk);
  return ps.slice(1).map((b, i) => (calcularDistanciaMetros(ps[i].lat, ps[i].lng, b.lat, b.lng) * FATOR_RUAS) / VELOCIDADE_RETA);
}
// Tempo acumulado até cada parada: soma os trechos e o tempo entregando nas paradas que vêm antes.
export function previsaoDasParadas(trechosSeg, paradaSeg = PARADA_SEG) {
  let t = 0;
  return (trechosSeg || []).map((s, i) => { t += (Number(s) || 0) + (i > 0 ? paradaSeg : 0); return Math.round(t); });
}
// Faixa para mostrar (o tempo do servidor é o mais cedo; até +30% e +2 min pelo trânsito, semáforos e portão).
export function faixaPrevisao(seg) {
  const s = Math.max(0, Number(seg) || 0);
  const min = Math.max(1, Math.round(s / 60));
  const max = Math.max(min + 2, Math.round((s * 1.3 + 120) / 60));
  return { min, max, folgaSeg: (max - min) * 60 };
}

// Devolve [{lat,lng}...] ou null.
export async function buscarRota(a, b) {
  const rota = await rotaDoTrecho(a, b);
  const pts = rota && pontosDaRota(rota);
  return pts && pts.length > 1 ? pts : null;
}

// Caminho pelas ruas COM as manobras (para a navegação "vire à direita na Rua X"). Devolve { pontos, passos, metros } ou null.
export async function buscarRotaComPassos(a, b) {
  const rota = await rotaDoTrecho(a, b, true);
  if (!rota) return null;
  const pontos = pontosDaRota(rota);
  const passos = [];
  (rota.legs || []).forEach(leg => (leg.steps || []).forEach(st => {
    const m = st.maneuver || {};
    if (!Array.isArray(m.location)) return;
    passos.push({ lat: m.location[1], lng: m.location[0], tipo: m.type || '', mod: m.modifier || '', saida: m.exit || null, rua: st.name || st.ref || '' });
  }));
  return pontos.length > 1 ? { pontos, passos, metros: rota.distance } : null;
}

// Texto da manobra em português + seta (estilo GPS de carro)
export function textoManobra(p) {
  if (!p) return { seta: '⬆', texto: 'Siga em frente', rua: '' };
  const lado = { right: 'à direita', 'slight right': 'levemente à direita', 'sharp right': 'bem à direita', left: 'à esquerda', 'slight left': 'levemente à esquerda', 'sharp left': 'bem à esquerda' }[p.mod];
  const seta = { right: '↱', 'slight right': '↗', 'sharp right': '↘', left: '↰', 'slight left': '↖', 'sharp left': '↙', uturn: '↶', straight: '⬆' }[p.mod] || '⬆';
  const rua = p.rua || '';
  if (p.tipo === 'arrive') return { seta: '🏁', texto: 'Você chegou ao cliente', rua: '' };
  if (p.tipo === 'depart') return { seta: '⬆', texto: rua ? 'Siga pela' : 'Siga em frente', rua };
  if (p.tipo === 'roundabout' || p.tipo === 'rotary' || p.tipo === 'roundabout turn') return { seta: '⟳', texto: p.saida ? `Na rotatória, pegue a ${p.saida}ª saída` : 'Entre na rotatória', rua };
  if (p.tipo === 'exit roundabout' || p.tipo === 'exit rotary') return { seta, texto: 'Saia da rotatória', rua };
  if (p.mod === 'uturn') return { seta: '↶', texto: 'Faça o retorno', rua };
  if (p.mod === 'straight' || !lado) return { seta: '⬆', texto: rua ? 'Continue pela' : 'Siga em frente', rua };
  if (p.tipo === 'fork') return { seta, texto: `Mantenha-se ${lado.replace('levemente ', '').replace('bem ', '')}`, rua };
  if (p.tipo === 'end of road') return { seta, texto: `No fim da rua, vire ${lado}`, rua };
  if (p.tipo === 'merge' || p.tipo === 'on ramp') return { seta, texto: `Entre ${lado}`, rua };
  if (p.tipo === 'off ramp') return { seta, texto: `Pegue a saída ${lado}`, rua };
  return { seta, texto: `Vire ${lado}`, rua };
}

// Caminho pelas ruas passando por várias paradas, na ordem. Cada trecho é buscado separado, escolhendo
// o mais curto (o OSRM só dá caminhos alternativos entre 2 pontos).
// Devolve { pontos, metros, segundos, trechos:[{metros,segundos}] } ou null (se algum trecho falhar).
export async function buscarRotaVarias(paradas) {
  const ok = paradas.filter(p => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)));
  if (ok.length < 2) return null;
  const rotas = await Promise.all(ok.slice(1).map((b, i) => rotaDoTrecho(ok[i], b)));
  if (rotas.some(r => !r)) return null;
  const pontos = [];
  rotas.forEach(r => { const pts = pontosDaRota(r); pontos.push(...(pontos.length ? pts.slice(1) : pts)); });
  return {
    pontos,
    metros: rotas.reduce((t, r) => t + r.distance, 0),
    segundos: rotas.reduce((t, r) => t + r.duration, 0),
    trechos: rotas.map(r => ({ metros: r.distance, segundos: r.duration }))
  };
}

// Linha azul do caminho que FALTA até o cliente. Busca a rota de novo a cada ~1 min (ou se a
// moto sair do caminho). A moto é "encaixada" na linha: a posição do GPS (que oscila uns metros)
// vira o ponto mais perto da rua, e a moto anda pelas curvas até lá.
// cor: cor da linha (o mapa do dono usa a cor de cada motoboy). Padrão: azul.
export function criarLinhaRota(map, { cor = '#2563eb' } = {}) {
  const andado = L.polyline([], { color: '#94a3b8', weight: 7, opacity: 0.85, interactive: false }).addTo(map);
  const contorno = L.polyline([], { color: '#ffffff', weight: 12, opacity: 0.9, interactive: false }).addTo(map);
  const linha = L.polyline([], { color: cor, weight: 7, opacity: 0.95, interactive: false }).addTo(map);
  let pontos = null;
  let buscadaEm = 0;
  let destinoUsado = null;
  let versao = 0;
  let ultimaProj = null;
  let passos = [];          // manobras com a distância (m) desde o começo do caminho
  let acumulado = [];       // distância acumulada até cada ponto do caminho
  let aoInstrucao = null;   // quem quer saber da próxima manobra (a faixa de navegação)
  let recalculou = false;   // a rota acabou de ser refeita porque a moto saiu do caminho
  let semRota = false;      // servidor de rotas não respondeu: a linha é só a reta até o cliente (tracejada)
  let buscando = null;      // uma busca por vez (GPS chama várias vezes; sem isso uma resposta velha sobrescreve a nova)
  let leiturasFora = 0;     // trava: só recalcula por desvio após 2 leituras seguidas fora (salto isolado do GPS não conta)

  function prepararDistancias() {
    acumulado = [0];
    for (let i = 1; i < pontos.length; i++) acumulado.push(acumulado[i - 1] + calcularDistanciaMetros(pontos[i - 1].lat, pontos[i - 1].lng, pontos[i].lat, pontos[i].lng));
  }
  const aoLongo = (proj) => (acumulado[proj.i] || 0) + (pontos[proj.i + 1] ? calcularDistanciaMetros(pontos[proj.i].lat, pontos[proj.i].lng, pontos[proj.i + 1].lat, pontos[proj.i + 1].lng) * proj.t : 0);

  async function garantirRota(pos, destino) {
    if (buscando) return buscando;
    const proj = pontos ? projetarNoCaminho(pontos, pos) : null;
    const desvioEfetivo = proj ? Math.max(0, proj.distancia - Math.min(Number(pos.accuracy) || 0, 40)) : 0; // GPS fraco: pulo de leitura não é sair da rota
    leiturasFora = proj && desvioEfetivo > 40 ? leiturasFora + 1 : 0;
    const destinoMudou = !destinoUsado || destinoUsado.lat !== destino.lat || destinoUsado.lng !== destino.lng;
    const pertoDoCliente = calcularDistanciaMetros(pos.lat, pos.lng, destino.lat, destino.lng) <= 70;
    // Sem rota de verdade (só a reta), tenta de novo em 10 s — antes esperava 90 s e a reta ficava grudada.
    // Com rota, refaz ao sair do caminho ou a cada 90 s (perto do cliente, não mexe).
    const precisa = !pontos || destinoMudou || (semRota && Date.now() - buscadaEm > 10000)
      || (!pertoDoCliente && !semRota && (leiturasFora >= 2 || Date.now() - buscadaEm > 90000));
    if (!precisa) return;
    buscando = (async () => {
      if (pontos && !semRota && !destinoMudou && leiturasFora >= 2) recalculou = true;
      buscadaEm = Date.now();
      destinoUsado = destino;
      const r = await buscarRotaComPassos(pos, destino);
      if (r) {
        pontos = r.pontos; semRota = false;
        prepararDistancias();
        passos = r.passos.map(p => ({ ...p, d: aoLongo(projetarNoCaminho(pontos, p)) }));
      } else if (!pontos || semRota || destinoMudou) {
        // Nunca teve rota (ou mudou o destino): reta tracejada até o servidor responder
        pontos = [pos, destino]; semRota = true; passos = [];
        prepararDistancias();
      }
      // Se já tinha rota pelas ruas e a nova busca falhou, mantém a rota antiga (nunca troca pela reta)
      linha.setStyle({ dashArray: semRota ? '2 10' : null, opacity: semRota ? 0.7 : 0.95 });
      versao++;
      ultimaProj = null;
    })();
    try { await buscando; } finally { buscando = null; }
  }

  // Próxima manobra à frente da moto (e a seguinte, para "depois")
  function avisarManobra(proj, pos) {
    if (!aoInstrucao) return;
    const aqui = aoLongo(proj);
    const total = acumulado[acumulado.length - 1] || 0;
    const futuras = passos.filter(p => p.tipo !== 'depart' && p.d > aqui + 8);
    const prox = futuras[0] || { tipo: 'arrive', d: total };
    // Distância em linha reta até o pino do cliente: é ela que diz se ele já chegou
    // (o caminho de moto pode dar a volta no quarteirão por causa de mão única ou do pino perto de outra rua)
    const ateDestino = destinoUsado ? calcularDistanciaMetros(pos.lat, pos.lng, destinoUsado.lat, destinoUsado.lng) : Infinity;
    const rotaNova = recalculou; recalculou = false;
    aoInstrucao({ passo: prox, metros: Math.max(0, prox.d - aqui), depois: futuras[1] || null, faltaTotal: Math.max(0, total - aqui), foraDaRota: Math.max(0, proj.distancia - Math.min(Number(pos.accuracy) || 0, 40)) > 60, desvio: Math.max(0, proj.distancia - Math.min(Number(pos.accuracy) || 0, 40)), ateDestino, precisao: Number(pos.accuracy) || 0, recalculou: rotaNova, semRota });
  }

  function desenhar(proj) {
    const resto = [[proj.ponto.lat, proj.ponto.lng], ...pontos.slice(proj.i + 1).map(p => [p.lat, p.lng])];
    contorno.setLatLngs(resto);
    linha.setLatLngs(resto);
    andado.setLatLngs([...pontos.slice(0, proj.i + 1).map(p => [p.lat, p.lng]), [proj.ponto.lat, proj.ponto.lng]]);
  }

  // Atualiza a linha com a posição nova e move a moto POR CIMA dela
  async function acompanhar(pos, destino, moto, duracaoMs = 2000) {
    if (!pos || !destino) return;
    const versaoAntes = versao;
    await garantirRota(pos, destino);
    const proj = projetarNoCaminho(pontos, pos);
    // Só "encaixa" a moto na linha quando o GPS está de fato em cima da rua do caminho (até ~20 m).
    // Mais longe que isso (rua paralela, atalho, posto), a moto aparece onde o GPS diz que ela está.
    const encaixar = proj.distancia <= Math.max(20, Math.min(30, Number(pos.accuracy) || 0));
    if (moto) {
      if (!encaixar) moto.moverSuavemente(pos, duracaoMs);
      else if (ultimaProj && ultimaProj.encaixada && versao === versaoAntes) moto.moverPeloCaminho(trechoDoCaminho(pontos, ultimaProj, proj).slice(1), duracaoMs);
      else moto.moverPeloCaminho([proj.ponto], duracaoMs);
    }
    proj.encaixada = encaixar;
    ultimaProj = proj;
    desenhar(proj);
    avisarManobra(proj, pos);
  }

  // Compatível com o uso antigo (só desenha a linha)
  const atualizar = (pos, destino) => acompanhar(pos, destino, null);

  // Para o simulador: usa um caminho já conhecido
  function definir(caminho) { pontos = caminho; semRota = false; prepararDistancias(); passos = []; buscadaEm = Date.now(); destinoUsado = caminho[caminho.length - 1]; versao++; ultimaProj = null; }
  function remover() { andado.remove(); contorno.remove(); linha.remove(); }

  return { atualizar, acompanhar, definir, remover, caminho: () => pontos, aoInstrucao: (fn) => { aoInstrucao = fn; } };
}
