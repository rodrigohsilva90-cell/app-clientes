// Código de barras (v311): validação do dígito verificador, duplicado e
// leitura pela câmera, compartilhados pelo cadastro de produtos e pelo PDV.
// A leitora física (USB/Bluetooth) já funciona como teclado + Enter nas buscas;
// aqui entra a câmera do celular/tablet: BarcodeDetector nativo quando o
// aparelho tem (sem internet) e, onde não tem (iPhone), a biblioteca
// html5-qrcode baixada na hora — essa reserva precisa de internet na
// primeira vez e depois fica guardada no aparelho pelo service worker.

const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Forma de comparar/guardar: sem espaços nem hífens, letras maiúsculas.
export function normalizarCodigoBarras(codigo) {
  return String(codigo ?? '').trim().replace(/[\s-]/g, '').toUpperCase().slice(0, 20);
}

function digitoVerificadorOk(digitos) {
  // Vale para EAN-13, EAN-8 e UPC-A: da direita para a esquerda (sem o
  // último dígito), pesos alternados 3, 1, 3, 1...
  let soma = 0;
  for (let i = digitos.length - 2, peso = 3; i >= 0; i--, peso = peso === 3 ? 1 : 3) {
    soma += Number(digitos[i]) * peso;
  }
  return (10 - (soma % 10)) % 10 === Number(digitos[digitos.length - 1]);
}
function digitoEsperado(digitos) {
  let soma = 0;
  for (let i = digitos.length - 2, peso = 3; i >= 0; i--, peso = peso === 3 ? 1 : 3) {
    soma += Number(digitos[i]) * peso;
  }
  return (10 - (soma % 10)) % 10;
}
// UPC-E (8 dígitos comprimidos) expandido para UPC-A, para conferir o dígito
function upcEOk(d) {
  const [ns, a, b, c, e, f, g, dv] = d.split('');
  let fabricante, produto;
  if ('012'.includes(g)) { fabricante = `${a}${b}${g}00`; produto = `00${c}${e}${f}`; }
  else if (g === '3') { fabricante = `${a}${b}${c}00`; produto = `000${e}${f}`; }
  else if (g === '4') { fabricante = `${a}${b}${c}${e}0`; produto = `0000${f}`; }
  else { fabricante = `${a}${b}${c}${e}${f}`; produto = `0000${g}`; }
  return digitoVerificadorOk(`${ns}${fabricante}${produto}${dv}`);
}

// estado: 'vazio' | 'valido' (EAN-13/EAN-8/UPC com dígito certo) |
// 'invalido' (parece EAN/UPC, mas o dígito verificador não confere) |
// 'interno' (fora do padrão: código da própria loja, Code 128, QR etc. —
// pode usar, mas só com confirmação explícita, nunca em silêncio)
export function validarCodigoBarras(codigo) {
  const limpo = normalizarCodigoBarras(codigo);
  if (!limpo) return { estado: 'vazio', tipo: null, codigo: '' };
  if (/^\d+$/.test(limpo)) {
    if (limpo.length === 13) return { estado: digitoVerificadorOk(limpo) ? 'valido' : 'invalido', tipo: 'EAN-13', codigo: limpo, digitoEsperado: digitoEsperado(limpo) };
    if (limpo.length === 12) return { estado: digitoVerificadorOk(limpo) ? 'valido' : 'invalido', tipo: 'UPC-A', codigo: limpo, digitoEsperado: digitoEsperado(limpo) };
    if (limpo.length === 8) {
      const ok = digitoVerificadorOk(limpo) || upcEOk(limpo);
      return { estado: ok ? 'valido' : 'invalido', tipo: 'EAN-8', codigo: limpo, digitoEsperado: digitoEsperado(limpo) };
    }
    return { estado: 'interno', tipo: 'interno', codigo: limpo };
  }
  return { estado: 'interno', tipo: 'interno', codigo: limpo };
}

export function mensagemCodigoBarras(validacao) {
  if (!validacao || validacao.estado === 'vazio' || validacao.estado === 'valido') return '';
  if (validacao.estado === 'invalido') {
    return `O código ${validacao.codigo} parece um ${validacao.tipo}, mas o último dígito (o verificador) não confere — o esperado seria ${validacao.digitoEsperado}. Confira se digitou ou bipou certo. Se o código da embalagem é esse mesmo, use como código interno da loja.`;
  }
  return `O código ${validacao.codigo} não é um código de barras padrão (EAN/UPC). Se é um código interno da sua loja, confirme para usar assim mesmo.`;
}

// Produtos (não excluídos) com este código, ignorando o próprio produto
export function produtosComCodigoBarras(produtos, codigo, excetoId = null) {
  const alvo = normalizarCodigoBarras(codigo);
  if (!alvo) return [];
  return (produtos || []).filter(p => p && !p.excluido && p.id !== excetoId
    && normalizarCodigoBarras(p.codigoBarras) === alvo);
}

// Som + vibração da leitura (o "bipe" de quem usa a câmera)
let audioLeitor = null;
export function somLeitura(ok) {
  try { if (navigator.vibrate) navigator.vibrate(ok ? 80 : [60, 60, 60]); } catch (_) {}
  try {
    audioLeitor = audioLeitor || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioLeitor.createOscillator(), g = audioLeitor.createGain();
    o.frequency.value = ok ? 1500 : 300;
    g.gain.setValueAtTime(0.15, audioLeitor.currentTime);
    g.gain.exponentialRampToValueAtTime(0.01, audioLeitor.currentTime + (ok ? 0.08 : 0.3));
    o.connect(g); g.connect(audioLeitor.destination);
    o.start(); o.stop(audioLeitor.currentTime + (ok ? 0.08 : 0.3));
  } catch (_) {}
}

// Uma detecção com o BarcodeDetector (separado para poder testar com mock)
export async function detectarComBarcodeDetector(detector, video) {
  const achados = await detector.detect(video);
  const primeiro = (achados || []).find(x => x && x.rawValue);
  return primeiro ? { codigo: String(primeiro.rawValue).trim(), formato: primeiro.format || '' } : null;
}

const FORMATOS_CAMERA = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'];

function carregarScriptLeitor(src, documento = document) {
  return new Promise((ok, erro) => {
    if (documento.querySelector(`script[src="${src}"]`)) return ok();
    const s = documento.createElement('script');
    const limite = setTimeout(() => erro(new Error('tempo esgotado')), 12000);
    s.src = src;
    s.onload = () => { clearTimeout(limite); ok(); };
    s.onerror = () => { clearTimeout(limite); erro(new Error('script')); };
    documento.head.appendChild(s);
  });
}

function mensagemErroCamera(err, reserva) {
  const nome = String((err && err.name) || '');
  const texto = String((err && err.message) || err || '');
  if (nome === 'NotAllowedError' || nome === 'SecurityError' || /permission|denied|not allowed/i.test(texto)) {
    return 'A câmera não foi liberada neste aparelho. Toque no cadeado da barra de endereço, permita a câmera para este site e tente de novo — ou digite o código, ou bipe com a leitora.';
  }
  if (nome === 'NotFoundError' || nome === 'OverconstrainedError' || /no camera|not found/i.test(texto)) {
    return 'Não achei uma câmera neste aparelho. Digite o código ou bipe com a leitora física.';
  }
  if (reserva) {
    return 'Neste aparelho a leitura pela câmera precisa carregar um leitor da internet e não deu agora. Confira a internet e tente de novo — ou digite o código, ou bipe com a leitora.';
  }
  return 'Não foi possível abrir a câmera agora. Digite o código ou bipe com a leitora física.';
}

// Abre a janela da câmera. aoLer(codigo, controles, formato) devolve:
// true = leu certo (som/vibração; fecha se não for contínuo),
// false = não serviu (som de erro; a câmera continua aberta para tentar de novo).
// controles: status(texto), acaoExtra(rotulo, fn|null), escolher(texto, opcoes)
// -> Promise<id|null>, fechar().
export function abrirLeitorCamera({ titulo = '📷 Ler código de barras', instrucao = 'Aponte para o código de barras da embalagem.', continuo = false, aoLer, aoFechar = null } = {}) {
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay leitor-overlay';
  overlay.innerHTML = `<div class="card leitor-janela" role="dialog" aria-modal="true" aria-label="${escHtml(titulo)}">
    <h3>${escHtml(titulo)}</h3>
    <div class="leitor-caixa" data-caixa><video playsinline muted></video><div class="leitor-mira" aria-hidden="true"></div></div>
    <p class="gc-dica leitor-status" data-status role="status">${escHtml(instrucao)}</p>
    <div class="leitor-escolhas" data-escolhas></div>
    <div class="leitor-botoes">
      <button type="button" class="btn-outline-sm hidden" data-lanterna>🔦 Lanterna</button>
      <button type="button" class="btn-outline-sm hidden" data-extra></button>
      <button type="button" class="btn-primary" data-pronto>Pronto</button>
    </div>
  </div>`;
  document.body.appendChild(overlay);
  const statusEl = overlay.querySelector('[data-status]');
  const caixa = overlay.querySelector('[data-caixa]');
  const video = overlay.querySelector('video');
  const btnExtra = overlay.querySelector('[data-extra]');
  const btnLanterna = overlay.querySelector('[data-lanterna]');
  const escolhasEl = overlay.querySelector('[data-escolhas]');
  let fechado = false, parar = null, timer = null, ocupado = false;
  let ultimo = '', ultimoEm = 0;

  const controles = {
    status: (texto) => { statusEl.textContent = texto; },
    acaoExtra: (rotulo, fn) => {
      if (!rotulo || !fn) { btnExtra.classList.add('hidden'); btnExtra.onclick = null; return; }
      btnExtra.textContent = rotulo;
      btnExtra.classList.remove('hidden');
      btnExtra.onclick = () => fn();
    },
    escolher: (texto, opcoes) => new Promise((resolve) => {
      statusEl.textContent = texto;
      escolhasEl.innerHTML = opcoes.map(o => `<button type="button" class="btn-outline-sm leitor-escolha" data-escolha="${escHtml(o.id)}">${escHtml(o.texto)}</button>`).join('');
      escolhasEl.querySelectorAll('[data-escolha]').forEach(b => {
        b.onclick = () => { escolhasEl.innerHTML = ''; resolve(b.dataset.escolha); };
      });
      const primeiro = escolhasEl.querySelector('[data-escolha]');
      if (primeiro) primeiro.focus();
    }),
    fechar: () => fechar()
  };

  async function lido(codigo, formato = '') {
    const c = String(codigo || '').trim();
    if (!c || fechado || ocupado) return;
    if (c === ultimo && Date.now() - ultimoEm < 1800) return; // mesmo código segurado na frente da câmera
    ultimo = c; ultimoEm = Date.now();
    ocupado = true;
    try {
      const aceito = aoLer ? await aoLer(c, controles, formato) : true;
      if (fechado) return;
      somLeitura(aceito !== false);
      if (aceito !== false && !continuo) fechar();
    } catch (err) {
      console.error('leitor de código', err);
      somLeitura(false);
      statusEl.textContent = 'Não consegui usar esse código agora. Tente de novo ou digite o código.';
    } finally { ocupado = false; }
  }

  function fechar() {
    if (fechado) return;
    fechado = true;
    if (timer) clearInterval(timer);
    try { if (parar) parar(); } catch (_) {}
    overlay.remove();
    document.removeEventListener('keydown', tecla, true);
    if (aoFechar) aoFechar();
  }
  const tecla = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); } };
  document.addEventListener('keydown', tecla, true);
  overlay.querySelector('[data-pronto]').onclick = fechar;
  overlay.addEventListener('click', (e) => { if (e.target === overlay) fechar(); });

  let luz = false;
  const ligarLanterna = (aplicar, temLuz) => {
    if (!temLuz) return;
    btnLanterna.classList.remove('hidden');
    btnLanterna.onclick = async () => {
      try { luz = !luz; await aplicar(luz); btnLanterna.classList.toggle('ativo', luz); }
      catch (_) { statusEl.textContent = 'Não foi possível ligar a lanterna.'; }
    };
  };

  (async () => {
    try {
      if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        statusEl.textContent = 'A câmera só abre no endereço seguro do site (https). Digite o código ou bipe com a leitora física.';
        return;
      }
      if ('BarcodeDetector' in window) {
        let formatos = FORMATOS_CAMERA;
        try {
          const suportados = window.BarcodeDetector.getSupportedFormats
            ? await window.BarcodeDetector.getSupportedFormats() : null;
          if (Array.isArray(suportados) && suportados.length) {
            formatos = FORMATOS_CAMERA.filter(f => suportados.includes(f));
            if (!formatos.length) formatos = suportados.slice(0, 7);
          }
        } catch (_) {}
        const detector = new window.BarcodeDetector({ formats: formatos });
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (fechado) { stream.getTracks().forEach(t => t.stop()); return; }
        video.srcObject = stream;
        await video.play();
        const trilha = stream.getVideoTracks()[0];
        try {
          const cap = trilha && trilha.getCapabilities ? trilha.getCapabilities() : {};
          ligarLanterna((on) => trilha.applyConstraints({ advanced: [{ torch: on }] }), Boolean(cap.torch));
        } catch (_) {}
        parar = () => stream.getTracks().forEach(t => t.stop());
        timer = setInterval(async () => {
          if (ocupado || fechado) return;
          try {
            const achado = await detectarComBarcodeDetector(detector, video);
            if (achado) lido(achado.codigo, achado.formato);
          } catch (_) {}
        }, 300);
      } else {
        // Reserva (iPhone e afins): biblioteca baixada na hora; o service
        // worker guarda a cópia para as próximas vezes.
        await carregarScriptLeitor('https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js');
        if (fechado) return;
        video.remove();
        caixa.querySelector('.leitor-mira')?.remove();
        caixa.id = 'leitor-caixa-reserva';
        const formatosReserva = window.Html5QrcodeSupportedFormats
          ? ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'CODE_128', 'CODE_39', 'QR_CODE']
            .map(n => window.Html5QrcodeSupportedFormats[n]).filter(v => v !== undefined)
          : undefined;
        const leitor = new window.Html5Qrcode('leitor-caixa-reserva',
          formatosReserva && formatosReserva.length ? { formatsToSupport: formatosReserva, verbose: false } : undefined);
        await leitor.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 260, height: 140 } },
          (texto, resultado) => lido(texto, String((resultado && resultado.result && resultado.result.format && resultado.result.format.formatName) || '').toLowerCase()),
          () => {});
        try {
          const cap = leitor.getRunningTrackCapabilities ? leitor.getRunningTrackCapabilities() : {};
          ligarLanterna((on) => leitor.applyVideoConstraints({ advanced: [{ torch: on }] }), Boolean(cap.torch));
        } catch (_) {}
        parar = () => { try { leitor.stop().catch(() => {}); } catch (_) {} };
        if (fechado) parar();
      }
    } catch (err) {
      console.error('câmera do código de barras', err);
      if (!fechado) statusEl.textContent = mensagemErroCamera(err, !('BarcodeDetector' in window));
    }
  })();

  return { fechar, controles };
}
