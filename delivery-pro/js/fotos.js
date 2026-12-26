// Fotos da loja (produto, logo e capa) — v312, padrão de foto:
// a foto enviada NUNCA é esticada nem espremida. Antes de salvar, o dono
// enquadra (arrastar, zoom com pinça/deslizar, girar) num corte na proporção
// exata do destino; o tratamento diminui para o padrão (produto 1200×1200,
// logo 800×800, capa 1600×900) em WebP de qualidade alta (JPEG reserva),
// sem ampliar foto pequena. Cancelar volta sem mexer em nada.
import { auth, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { padraoFoto, enquadramentoFoto, focoAposArrastar, avisoFotoPequena, orientacaoFoto } from './frete.js';

const paraBlob = (canvas, tipo, qualidade) => new Promise((r) => canvas.toBlob(r, tipo, qualidade));

function escolherArquivo() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp,image/avif,image/*';
    input.style.display = 'none';
    input.onchange = () => { resolve(input.files && input.files[0] ? input.files[0] : null); input.remove(); };
    document.body.appendChild(input);
    input.click();
  });
}

// Bitmap de arquivo ou de link. Link quebrado/bloqueado (sem permissão de
// leitura) devolve null com o motivo, para a tela explicar e manter a foto
// que já estava — nunca produto sem foto em silêncio.
async function bitmapDeArquivo(arquivo) {
  try { return await createImageBitmap(arquivo, { imageOrientation: 'from-image' }); }
  catch (_) { return createImageBitmap(arquivo); }
}
async function bitmapDeLink(url) {
  const limite = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('demorou')), ms))]);
  try {
    const r = await limite(fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' }), 15000);
    if (!r.ok) throw new Error(`o link respondeu ${r.status}`);
    const blob = await r.blob();
    if (!/^image\//.test(blob.type)) throw new Error('o link não é de uma foto');
    return await bitmapDeArquivo(blob);
  } catch (err) {
    // Alguns sites deixam ver a foto, mas não ler os pixels: tenta como imagem
    try {
      const img = await limite(new Promise((ok, rej) => {
        const i = new Image();
        i.crossOrigin = 'anonymous';
        i.referrerPolicy = 'no-referrer';
        i.onload = () => ok(i);
        i.onerror = () => rej(new Error('bloqueado'));
        i.src = url;
      }), 15000);
      return await createImageBitmap(img);
    } catch (_) { throw err; }
  }
}

// Foto girada (0/90/180/270) num canvas, para o corte ser sempre reto.
function girar(bmp, graus) {
  if (!graus) return bmp;
  const c = document.createElement('canvas');
  const troca = graus === 90 || graus === 270;
  c.width = troca ? bmp.height : bmp.width;
  c.height = troca ? bmp.width : bmp.height;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(graus * Math.PI / 180);
  ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
  return c;
}
const largDe = (f) => f.width, altDe = (f) => f.height;

function desenharCorte(canvas, fonte, enq, largura, altura) {
  canvas.width = Math.max(1, Math.round(largura));
  canvas.height = Math.max(1, Math.round(altura));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(fonte, enq.sx, enq.sy, enq.sw, enq.sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}

let webpOk = null;
async function suportaWebp() {
  if (webpOk !== null) return webpOk;
  const c = document.createElement('canvas'); c.width = c.height = 2;
  const b = await paraBlob(c, 'image/webp', 0.9);
  webpOk = Boolean(b && b.type === 'image/webp');
  return webpOk;
}

// Blob final no padrão: qualidade alta primeiro; só baixa a qualidade (e, no
// limite, o tamanho) se passar do alvo de peso. Nunca amplia.
async function blobDoEnquadramento(fonte, tipo, estado) {
  const pad = padraoFoto(tipo);
  const enq = enquadramentoFoto(largDe(fonte), altDe(fonte), tipo, estado);
  const webp = await suportaWebp();
  for (const fator of [1, 0.9, 0.8, 0.7]) {
    const canvas = document.createElement('canvas');
    if (!webp) { // JPEG não tem transparência: fundo branco, nunca preto
      canvas.width = Math.round(enq.destinoLargura * fator);
      canvas.height = Math.round(enq.destinoAltura * fator);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(fonte, enq.sx, enq.sy, enq.sw, enq.sh, 0, 0, canvas.width, canvas.height);
    } else {
      desenharCorte(canvas, fonte, enq, enq.destinoLargura * fator, enq.destinoAltura * fator);
    }
    for (const q of [0.92, 0.88, 0.84, 0.8, 0.75]) {
      const blob = await paraBlob(canvas, webp ? 'image/webp' : 'image/jpeg', q);
      if (blob && blob.size <= pad.bytesAlvo) return { blob, enq };
      if (blob && q === 0.75 && fator === 0.7) return { blob, enq };
    }
  }
  throw new Error('grande');
}

const TITULOS = { produto: '📷 Enquadrar a foto do produto', logo: '📷 Enquadrar o logo', capa: '📷 Enquadrar a capa da loja' };

// Tela de enquadrar: arrastar, pinça/deslizar para zoom, girar, prévia igual
// ao cliente (cartão e detalhe no produto; topo da loja na capa/logo).
// Devolve o blob tratado, ou null se cancelou (nada muda).
export function enquadrarFoto(bmp, tipo = 'produto', { previa = null, avisoExtra = '' } = {}) {
  return new Promise((resolve) => {
    const pad = padraoFoto(tipo);
    const estado = { zoom: 1, focoX: 0.5, focoY: 0.5, graus: 0 };
    let fonte = bmp;
    const overlay = document.createElement('div');
    overlay.className = 'gc-overlay foto-overlay';
    overlay.innerHTML = `
      <div class="card foto-janela" role="dialog" aria-modal="true" aria-label="${esc(TITULOS[tipo] || TITULOS.produto)}">
        <h3>${esc(TITULOS[tipo] || TITULOS.produto)}</h3>
        <p class="gc-dica">${esc(orientacaoFoto(tipo))} Arraste a foto para posicionar e use o zoom para aproximar. O que ficar dentro do quadro é o que o cliente vê, sem esticar nem espremer.</p>
        <p class="foto-aviso" data-aviso hidden></p>
        ${avisoExtra ? `<p class="foto-aviso">${esc(avisoExtra)}</p>` : ''}
        <div class="foto-palco" data-palco style="aspect-ratio:${pad.largura} / ${pad.altura}; width:min(100%, calc(52vh * ${pad.largura} / ${pad.altura}));">
          <canvas data-tela></canvas>
          <span class="foto-grade" aria-hidden="true"></span>
        </div>
        <div class="foto-controles">
          <label class="foto-zoom">🔍 Zoom
            <input type="range" min="1" max="4" step="0.01" value="1" data-zoom aria-label="Zoom da foto" />
          </label>
          <button type="button" class="btn-outline-sm" data-girar>↻ Girar</button>
          <button type="button" class="btn-outline-sm" data-centrar>◎ Centrar</button>
        </div>
        <div class="foto-previas" data-previas></div>
        <div class="foto-acoes">
          <button type="button" class="btn-outline-sm" data-cancelar>Cancelar</button>
          <button type="button" class="btn-primary" data-usar>✔ Usar esta foto</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const $ = (s) => overlay.querySelector(s);
    const palco = $('[data-palco]'), tela = $('[data-tela]'), zoomEl = $('[data-zoom]');

    const enqAtual = () => enquadramentoFoto(largDe(fonte), altDe(fonte), tipo, estado);
    const desenhar = () => {
      const enq = enqAtual();
      const larguraTela = Math.min(720, palco.clientWidth || 360);
      desenharCorte(tela, fonte, enq, larguraTela, larguraTela * pad.altura / pad.largura);
      const aviso = avisoFotoPequena(largDe(fonte), altDe(fonte), tipo);
      const el = $('[data-aviso]');
      el.hidden = !aviso;
      el.textContent = aviso ? `⚠️ ${aviso}` : '';
      desenharPrevias(enq);
    };
    const desenharPrevias = (enq) => {
      const caixa = $('[data-previas]');
      if (tipo === 'produto') {
        const nome = esc((previa && previa.nome) || 'Produto');
        const preco = esc((previa && previa.precoTexto) || '');
        caixa.innerHTML = `
          <figure class="foto-previa-cartao"><canvas data-previa="cartao"></canvas>
            <figcaption><strong>${nome}</strong>${preco ? `<span>${preco}</span>` : ''}<small>cartão na vitrine</small></figcaption></figure>
          <figure class="foto-previa-detalhe"><canvas data-previa="detalhe"></canvas>
            <figcaption><small>foto grande ao abrir o produto</small></figcaption></figure>`;
        desenharCorte(caixa.querySelector('[data-previa="cartao"]'), fonte, enq, 240, 240);
        desenharCorte(caixa.querySelector('[data-previa="detalhe"]'), fonte, enq, 360, 360);
      } else if (tipo === 'capa') {
        caixa.innerHTML = `<figure class="foto-previa-capa"><canvas data-previa="capa"></canvas>
          <figcaption><small>topo da loja, como o cliente vê</small></figcaption></figure>`;
        desenharCorte(caixa.querySelector('[data-previa="capa"]'), fonte, enq, 480, 270);
      } else {
        caixa.innerHTML = `<figure class="foto-previa-logo"><canvas data-previa="logo"></canvas>
          <figcaption><small>logo redondo no topo da loja</small></figcaption></figure>`;
        desenharCorte(caixa.querySelector('[data-previa="logo"]'), fonte, enq, 180, 180);
      }
    };

    // Arrastar (mouse e dedo) e pinça para zoom
    const ponteiros = new Map();
    let ultimo = null, distanciaPinca = 0;
    palco.style.touchAction = 'none';
    palco.onpointerdown = (e) => {
      palco.setPointerCapture(e.pointerId);
      ponteiros.set(e.pointerId, { x: e.clientX, y: e.clientY });
      ultimo = { x: e.clientX, y: e.clientY };
      if (ponteiros.size === 2) {
        const [a, b] = [...ponteiros.values()];
        distanciaPinca = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    palco.onpointermove = (e) => {
      if (!ponteiros.has(e.pointerId)) return;
      ponteiros.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ponteiros.size === 2) {
        const [a, b] = [...ponteiros.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (distanciaPinca > 0 && d > 0) {
          estado.zoom = Math.min(4, Math.max(1, estado.zoom * d / distanciaPinca));
          zoomEl.value = String(estado.zoom);
          desenhar();
        }
        distanciaPinca = d;
        ultimo = null;
        return;
      }
      if (!ultimo) { ultimo = { x: e.clientX, y: e.clientY }; return; }
      const dx = e.clientX - ultimo.x, dy = e.clientY - ultimo.y;
      ultimo = { x: e.clientX, y: e.clientY };
      const novo = focoAposArrastar(enqAtual(), largDe(fonte), altDe(fonte), dx, dy, palco.clientWidth, palco.clientHeight);
      estado.focoX = novo.focoX; estado.focoY = novo.focoY;
      desenhar();
    };
    const soltar = (e) => { ponteiros.delete(e.pointerId); if (!ponteiros.size) ultimo = null; distanciaPinca = 0; };
    palco.onpointerup = soltar;
    palco.onpointercancel = soltar;
    palco.onwheel = (e) => {
      e.preventDefault();
      estado.zoom = Math.min(4, Math.max(1, estado.zoom * (e.deltaY < 0 ? 1.08 : 0.93)));
      zoomEl.value = String(estado.zoom);
      desenhar();
    };
    zoomEl.oninput = () => { estado.zoom = Number(zoomEl.value) || 1; desenhar(); };
    $('[data-girar]').onclick = () => {
      estado.graus = (estado.graus + 90) % 360;
      fonte = girar(bmp, estado.graus);
      estado.focoX = estado.focoY = 0.5;
      desenhar();
    };
    $('[data-centrar]').onclick = () => {
      estado.zoom = 1; estado.focoX = estado.focoY = 0.5; zoomEl.value = '1';
      desenhar();
    };
    const fechar = (valor) => { overlay.remove(); resolve(valor); };
    $('[data-cancelar]').onclick = () => fechar(null);
    $('[data-usar]').onclick = async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Preparando a foto...';
      try {
        const { blob } = await blobDoEnquadramento(fonte, tipo, estado);
        fechar(blob);
      } catch (err) {
        console.error(err);
        showToast('Não deu para preparar essa foto. Tente outra (JPG ou PNG).');
        e.target.disabled = false;
        e.target.textContent = '✔ Usar esta foto';
      }
    };
    desenhar();
  });
}

async function subirBlob(blob) {
  const token = await auth.currentUser.getIdToken();
  const r = await fetch(`/api/foto?loja=${encodeURIComponent(AppState.lojaId)}`, {
    method: 'POST',
    headers: { 'Content-Type': blob.type, Authorization: `Bearer ${token}` },
    body: blob
  });
  const resp = await r.json().catch(() => ({}));
  if (!r.ok || !resp.url) throw new Error(resp.erro || 'Não foi possível enviar a foto.');
  return resp.url;
}

async function enquadrarESubir(bmp, tipo, opcoes) {
  const blob = await enquadrarFoto(bmp, tipo, opcoes);
  if (!blob) return null; // cancelou: nada muda
  showToast('Enviando a foto...');
  try {
    const url = await subirBlob(blob);
    showToast(`Foto pronta (${Math.round(blob.size / 1024)} KB, ${blob.type === 'image/webp' ? 'WebP' : 'JPEG'})!`);
    return url;
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Sem conexão para enviar a foto. Tente de novo.');
    return null;
  } finally {
    if (bmp.close) bmp.close();
  }
}

// Abre a galeria/câmera, enquadra e devolve o link https da foto (ou null).
// tipo: 'produto' (1200×1200) | 'logo' (800×800) | 'capa' (1600×900)
// opcoes.previa = { nome, precoTexto } para a prévia igual ao cliente.
export async function enviarFoto(tipo = 'produto', opcoes = {}) {
  const arquivo = await escolherArquivo();
  if (!arquivo) return null;
  if (!/^image\//.test(arquivo.type)) { showToast('Escolha um arquivo de imagem (foto JPG, PNG ou WebP).'); return null; }
  let bmp;
  try { bmp = await bitmapDeArquivo(arquivo); }
  catch (err) {
    console.error(err);
    showToast('Não deu para ler essa foto. Tente outra (JPG ou PNG).');
    return null;
  }
  return enquadrarESubir(bmp, tipo, opcoes);
}

// Foto por link: baixa, enquadra igual e guarda a cópia tratada na loja.
// Link quebrado ou bloqueado explica e devolve null (a foto atual fica).
export async function enviarFotoDeLink(url, tipo = 'produto', opcoes = {}) {
  const link = String(url || '').trim();
  if (!/^https:\/\/\S+$/i.test(link)) { showToast('Cole um link de foto que comece com https://'); return null; }
  showToast('Baixando a foto do link...');
  let bmp;
  try { bmp = await bitmapDeLink(link); }
  catch (err) {
    console.error(err);
    showToast('Não consegui baixar essa foto: o link pode estar quebrado ou o site bloqueia a leitura. A foto atual continua como está. Se puder, baixe a foto e envie pelo botão 📷.', 8000);
    return null;
  }
  return enquadrarESubir(bmp, tipo, opcoes);
}

// Reenquadrar a foto já salva, sem reenviar do aparelho. A original inteira
// não fica guardada (só a foto tratada), então o que já foi cortado antes
// não volta — a tela avisa isso.
export async function reenquadrarFoto(url, tipo = 'produto', opcoes = {}) {
  return enviarFotoDeLink(url, tipo, {
    ...opcoes,
    avisoExtra: 'Você está reenquadrando a foto já salva. O que foi cortado dela antes não volta; para recuperar a foto inteira, envie a original pelo botão de trocar foto.'
  });
}
