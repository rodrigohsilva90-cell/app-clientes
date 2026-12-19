// 🖼️ Banner do cupom: monta uma imagem pronta para divulgar (Instagram, Status do WhatsApp, panfleto)
// com a cor, o logo e o nome da loja, o desconto, o código, as regras e o link da loja.
// Tudo é desenhado no próprio aparelho (canvas): nada vai para o servidor.
import { formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { textoSobre } from './tema.js';

const FORMATOS = {
  feed: { w: 1080, h: 1350, nome: '📷 Post' },
  story: { w: 1080, h: 1920, nome: '📱 Story / Status' }
};
const HEX = /^#[0-9a-f]{6}$/i;
const FONTE = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
const dataBr = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');

function escurecer(hex, t) {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return '#' + c.map(v => Math.round(v * (1 - t)).toString(16).padStart(2, '0')).join('');
}
// Título grande do desconto + linha de apoio
const reaisCurto = (cent) => (cent % 100 ? formatarCentavos(cent) : `R$ ${Math.round(cent / 100)}`).replace(/\s/g, ' ');
function chamada(c) {
  if (c.tipo === 'frete') return ['ENTREGA', 'GRÁTIS', 'no seu pedido'];
  if (c.tipo === 'percentual') return [`${c.valor}%`, 'DE DESCONTO', c.maxDescontoCentavos ? `no pedido (até ${reaisCurto(c.maxDescontoCentavos)})` : 'no seu pedido'];
  return [reaisCurto(c.valor), 'DE DESCONTO', 'no seu pedido'];
}
function regras(c) {
  const r = [];
  if (c.minimoCentavos) r.push(`Pedido a partir de ${formatarCentavos(c.minimoCentavos)}`);
  if (c.validoAte) r.push(c.validoDe ? `De ${dataBr(c.validoDe)} a ${dataBr(c.validoAte)}` : `Válido até ${dataBr(c.validoAte)}`);
  else if (c.validoDe) r.push(`A partir de ${dataBr(c.validoDe)}`);
  if (c.primeiraCompra) r.push('Só na primeira compra');
  if (c.porCliente === 1) r.push('1 uso por cliente');
  return r;
}
export function linkDaLoja() {
  const slug = AppState.lojaDados?.slug || AppState.slug || '';
  return `${window.location.origin}/${slug}`;
}
export function legendaCupom(c) {
  const [a, b, sub] = chamada(c);
  const r = regras(c);
  return `🏷️ ${c.tipo === 'frete' ? 'Entrega grátis' : `${a} ${b.toLowerCase()} ${sub}`} na ${AppState.lojaDados?.nome || 'nossa loja'}!\n`
    + `Use o cupom *${c.codigo}* no pedido pelo link:\n${linkDaLoja()}`
    + (r.length ? `\n\n${r.join(' · ')}` : '');
}

function carregarLogo(url) {
  return new Promise((resolver) => {
    if (!/^https:\/\//i.test(String(url || '').trim())) return resolver(null);
    const img = new Image();
    img.crossOrigin = 'anonymous'; // sem permissão do site da imagem, não carrega (e o banner sai sem logo, mas sai)
    const t = setTimeout(() => resolver(null), 5000);
    img.onload = () => { clearTimeout(t); resolver(img); };
    img.onerror = () => { clearTimeout(t); resolver(null); };
    img.src = String(url).trim();
  });
}

// Escreve o texto no maior tamanho que caiba na largura (até o máximo)
function textoQueCabe(ctx, txt, x, y, larguraMax, tamMax, peso = 900, tamMin = 24) {
  let tam = tamMax;
  do { ctx.font = `${peso} ${tam}px ${FONTE}`; if (ctx.measureText(txt).width <= larguraMax) break; tam -= 4; } while (tam > tamMin);
  ctx.fillText(txt, x, y);
  return tam;
}
function retanguloRedondo(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

export async function desenharBanner(canvas, cupom, formato = 'feed', logoImg = null) {
  // Se o conteúdo não couber acima do rodapé (logo + nome comprido + muitas regras), desenha de novo mais apertado
  for (let k = 1; k >= 0.6; k -= 0.08) { if (desenharUmaVez(canvas, cupom, formato, logoImg, k)) return; }
}
function desenharUmaVez(canvas, cupom, formato, logoImg, k) {
  const { w, h } = FORMATOS[formato];
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const K = (v) => Math.round(v * k);
  const loja = AppState.lojaDados || {};
  const cor = HEX.test(loja.corPrimaria || '') ? loja.corPrimaria : '#ea1d2c';
  const tinta = textoSobre(cor);
  const story = formato === 'story';
  const cx = w / 2;

  // Fundo: cor da loja em degradê, com dois círculos suaves de enfeite
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, cor); g.addColorStop(1, escurecer(cor, 0.35));
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 0.10; ctx.fillStyle = tinta;
  ctx.beginPath(); ctx.arc(w * 0.92, h * 0.08, w * 0.32, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(w * 0.05, h * 0.9, w * 0.28, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = tinta;
  let y = K(story ? 210 : 110);

  // Logo (redondo) + nome da loja
  if (logoImg) {
    const r = K(story ? 105 : 80);
    ctx.save(); ctx.beginPath(); ctx.arc(cx, y + r, r, 0, Math.PI * 2); ctx.closePath();
    ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.clip();
    const s = Math.max((2 * r) / logoImg.width, (2 * r) / logoImg.height);
    ctx.drawImage(logoImg, cx - (logoImg.width * s) / 2, y + r - (logoImg.height * s) / 2, logoImg.width * s, logoImg.height * s);
    ctx.restore();
    y += 2 * r + K(66);
  } else y += 40;
  ctx.fillStyle = tinta;
  textoQueCabe(ctx, String(loja.nome || 'Nossa loja'), cx, y, w - 160, K(story ? 64 : 56), 800);
  y += K(story ? 150 : 105);

  // Chamada do desconto
  const [grande, off, apoio] = chamada(cupom);
  if (cupom.tipo === 'frete') {
    textoQueCabe(ctx, grande, cx, y + K(60), w - 140, K(story ? 170 : 150), 900);
    y += K(story ? 230 : 200);
    textoQueCabe(ctx, off, cx, y + K(40), w - 140, K(story ? 170 : 150), 900);
    y += K(story ? 110 : 95);
  } else {
    textoQueCabe(ctx, grande, cx, y + K(120), w - 140, K(story ? 260 : 230), 900);
    y += K(story ? 240 : 205);
    textoQueCabe(ctx, off, cx, y + K(30), w - 160, K(story ? 96 : 84), 900);
    y += K(story ? 100 : 88);
  }
  ctx.globalAlpha = 0.92;
  textoQueCabe(ctx, apoio, cx, y, w - 160, K(story ? 50 : 44), 600);
  ctx.globalAlpha = 1;
  y += K(story ? 100 : 70);

  // Cartão branco com o código (borda tracejada de cupom)
  const cw = w - 220, ch = K(story ? 260 : 230), cxEsq = (w - cw) / 2;
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 10;
  retanguloRedondo(ctx, cxEsq, y, cw, ch, 36); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.restore();
  ctx.setLineDash([18, 14]); ctx.lineWidth = 5; ctx.strokeStyle = cor;
  retanguloRedondo(ctx, cxEsq + 22, y + 22, cw - 44, ch - 44, 24); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#475569';
  ctx.font = `700 ${K(story ? 38 : 34)}px ${FONTE}`;
  ctx.fillText('USE O CUPOM', cx, y + K(story ? 92 : 84));
  ctx.fillStyle = HEX.test(cor) && textoSobre(cor) === '#ffffff' ? cor : '#0f172a';
  textoQueCabe(ctx, cupom.codigo, cx, y + K(story ? 200 : 180), cw - 100, K(story ? 110 : 100), 900);
  y += ch + K(story ? 90 : 66);

  // Regras (até 2 linhas)
  const rs = regras(cupom);
  ctx.fillStyle = tinta; ctx.globalAlpha = 0.95;
  if (rs.length) {
    const linhas = rs.length > 2 ? [rs.slice(0, 2).join(' · '), rs.slice(2).join(' · ')] : [rs.join(' · ')];
    for (const l of linhas) { textoQueCabe(ctx, l, cx, y, w - 140, K(story ? 40 : 36), 600, 20); y += K(story ? 58 : 50); }
  }
  ctx.globalAlpha = 1;

  // Rodapé: onde pedir
  const rodape = story ? h - 260 : h - 170;
  const ultimaLinha = rs.length ? y - K(story ? 58 : 50) : y - K(story ? 90 : 66); // base da última coisa desenhada
  if (ultimaLinha > rodape - 80 && k > 0.61) return false;
  const link = linkDaLoja().replace(/^https?:\/\//, '');
  ctx.font = `600 ${story ? 40 : 34}px ${FONTE}`; ctx.fillStyle = tinta;
  ctx.fillText('Peça pelo link', cx, rodape);
  const bw = Math.min(w - 120, Math.max(520, ctx.measureText(link).width + 140)), bh = story ? 100 : 88;
  retanguloRedondo(ctx, cx - bw / 2, rodape + 26, bw, bh, bh / 2); ctx.fillStyle = tinta; ctx.fill();
  ctx.fillStyle = cor;
  textoQueCabe(ctx, link, cx, rodape + 26 + bh / 2 + (story ? 15 : 13), bw - 80, story ? 44 : 38, 800, 20);
  return true;
}

function canvasParaBlob(canvas) {
  return new Promise((ok, falha) => {
    try { canvas.toBlob(b => (b ? ok(b) : falha(new Error('vazio'))), 'image/png'); } catch (e) { falha(e); }
  });
}

// Janela do banner: prévia, escolha do formato, compartilhar, baixar e copiar a legenda
export async function abrirBannerCupom(cupom) {
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `
    <div class="card gc-form cfg-janela bc-janela" role="dialog" aria-modal="true" aria-labelledby="bc-tit">
      <div class="bc-cab"><h3 id="bc-tit">🖼️ Banner do cupom ${esc(cupom.codigo)}</h3>
        <button type="button" class="fc-xr" data-fechar aria-label="Fechar">✕</button></div>
      <div class="cfg-rolagem">
        <div class="bc-formatos" role="group" aria-label="Formato">
          ${Object.entries(FORMATOS).map(([k, f], i) => `<button type="button" class="${i ? 'btn-outline' : 'btn-primary'}" data-formato="${k}">${f.nome}</button>`).join('')}
        </div>
        <div class="bc-previa"><canvas data-canvas aria-label="Prévia do banner"></canvas></div>
        <div class="bc-acoes">
          <button type="button" class="btn-primary" data-compartilhar hidden>📲 Compartilhar</button>
          <button type="button" class="btn-primary" data-baixar>⬇️ Baixar imagem</button>
          <button type="button" class="btn-outline" data-legenda>📋 Copiar texto para a legenda</button>
        </div>
        <p class="cfg-ajuda">Poste no Instagram, no Status do WhatsApp ou imprima. O desconto só vale com o código digitado no pedido pelo link da loja.</p>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const fechar = () => ov.remove();
  ov.querySelector('[data-fechar]').onclick = fechar;
  ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
  const canvas = ov.querySelector('[data-canvas]');
  const logo = await carregarLogo(AppState.lojaDados?.logoUrl);
  let formato = 'feed';
  const desenhar = async () => {
    await desenharBanner(canvas, cupom, formato, logo);
    ov.querySelectorAll('[data-formato]').forEach(b => { b.className = b.dataset.formato === formato ? 'btn-primary' : 'btn-outline'; });
  };
  await desenhar();
  ov.querySelectorAll('[data-formato]').forEach(b => { b.onclick = () => { formato = b.dataset.formato; desenhar(); }; });
  const nomeArquivo = () => `cupom-${String(cupom.codigo).toLowerCase()}-${formato}.png`;

  const btnComp = ov.querySelector('[data-compartilhar]');
  try {
    const teste = new File([new Blob(['x'], { type: 'image/png' })], 'x.png', { type: 'image/png' });
    btnComp.hidden = !(navigator.canShare && navigator.canShare({ files: [teste] }));
  } catch (_) { btnComp.hidden = true; }
  btnComp.onclick = async () => {
    try {
      const blob = await canvasParaBlob(canvas);
      const texto = legendaCupom(cupom);
      try { await navigator.clipboard.writeText(texto); } catch (_) {}
      await navigator.share({ files: [new File([blob], nomeArquivo(), { type: 'image/png' })], text: texto });
    } catch (err) { if (err && err.name !== 'AbortError') showToast('Não deu para compartilhar. Use "Baixar imagem".', 5000); }
  };
  ov.querySelector('[data-baixar]').onclick = async () => {
    try {
      const blob = await canvasParaBlob(canvas);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = nomeArquivo();
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      showToast('⬇️ Imagem salva. Procure em Downloads ou na Galeria.');
    } catch (_) { showToast('Não deu para salvar. Segure o dedo na imagem e escolha "Salvar imagem".', 6000); }
  };
  ov.querySelector('[data-legenda]').onclick = async () => {
    try { await navigator.clipboard.writeText(legendaCupom(cupom)); showToast('📋 Texto copiado. Cole na legenda do post.'); }
    catch (_) { prompt('Copie o texto:', legendaCupom(cupom)); }
  };
}
