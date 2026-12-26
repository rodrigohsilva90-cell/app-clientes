// v312: padrão de foto — enquadrar (arrastar/zoom/girar), tratamento sem
// ampliar, prévia igual ao cliente, link quebrado avisa e mantém reserva.
// node testes/foto-v312/teste.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ler = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');
const fotos = ler('js/fotos.js'), gestao = ler('js/gestao-cardapio.js'),
  aparencia = ler('js/config-aparencia.js'), vitrine = ler('js/vitrine.js'),
  pdv = ler('js/pdv.js'), css = ler('css/styles.css'), sw = ler('sw.js');
let ok = 0, falhas = 0;
const conf = (n, c) => { if (c) ok++; else { falhas++; console.log('❌', n); } };
const perto = (a, b, t = 0.01) => Math.abs(a - b) <= t;
conf('sw v312', sw.includes("const CACHE_NAME = 'delivery-pro-v312';"));

const api = await import(new URL('../../js/frete.js', import.meta.url));

// --- Padrões ---
conf('produto 1200x1200', api.PADRAO_FOTO.produto.largura === 1200 && api.PADRAO_FOTO.produto.altura === 1200);
conf('logo 800x800', api.PADRAO_FOTO.logo.largura === 800 && api.PADRAO_FOTO.logo.altura === 800);
conf('capa 1600x900', api.PADRAO_FOTO.capa.largura === 1600 && api.PADRAO_FOTO.capa.altura === 900);
conf('alvo de peso cabe no servidor (450KB)', Object.values(api.PADRAO_FOTO).every(p => p.bytesAlvo < 450 * 1024));

// --- Enquadramento: proporção exata, nunca estica/espreme ---
for (const [l, a, tipo] of [[4000, 3000, 'produto'], [3000, 4000, 'produto'], [1920, 1080, 'capa'], [800, 2000, 'capa'], [500, 500, 'logo'], [4000, 1000, 'produto']]) {
  const e = api.enquadramentoFoto(l, a, tipo);
  const pad = api.padraoFoto(tipo);
  conf(`proporcao ${tipo} ${l}x${a}`, perto(e.sw / e.sh, pad.largura / pad.altura, 0.001) && perto(e.proporcaoDestino, pad.largura / pad.altura, 0.01));
  conf(`corte dentro da foto ${tipo} ${l}x${a}`, e.sx >= 0 && e.sy >= 0 && e.sx + e.sw <= l + 0.01 && e.sy + e.sh <= a + 0.01);
  conf(`sem ampliar ${tipo} ${l}x${a}`, !e.ampliou && e.destinoLargura <= pad.largura && e.destinoAltura <= pad.altura);
}
conf('foto grande diminui para o padrao', (() => { const e = api.enquadramentoFoto(4000, 3000, 'produto'); return e.destinoLargura === 1200 && e.destinoAltura === 1200; })());
conf('foto pequena nao amplia e avisa', (() => { const e = api.enquadramentoFoto(400, 300, 'produto'); return e.destinoLargura === 300 && e.pequena && /pequena/.test(api.avisoFotoPequena(400, 300, 'produto')); })());
conf('foto boa sem aviso', api.avisoFotoPequena(3000, 3000, 'produto') === '');
conf('zoom corta menor na mesma proporcao', (() => { const e = api.enquadramentoFoto(4000, 3000, 'produto', { zoom: 2 }); return e.sw === 1500 && e.sh === 1500 && e.destinoLargura === 1200; })());
conf('zoom limitado a 4', api.enquadramentoFoto(4000, 3000, 'produto', { zoom: 99 }).zoom === 4);
conf('foco nas bordas nao sai da foto', (() => { const e = api.enquadramentoFoto(4000, 3000, 'produto', { focoX: 0, focoY: 1 }); return e.sx === 0 && perto(e.sy + e.sh, 3000); })());
conf('arrastar move o foco ao contrario', (() => {
  const e = api.enquadramentoFoto(4000, 3000, 'produto');
  const f = api.focoAposArrastar(e, 4000, 3000, 100, 0, 500, 500);
  return f.focoX < 0.5 && f.focoY === 0.5;
})());
conf('orientacao visivel', /1200×1200/.test(api.orientacaoFoto('produto')) && /nunca é esticada/.test(api.orientacaoFoto('capa')));

// --- Tela de enquadrar ---
conf('arrastar com ponteiros', fotos.includes('onpointerdown') && fotos.includes('focoAposArrastar'));
conf('pinca para zoom', fotos.includes('distanciaPinca') && fotos.includes('ponteiros.size === 2'));
conf('deslizar e rodinha para zoom', fotos.includes('data-zoom') && fotos.includes('onwheel'));
conf('girar', fotos.includes('data-girar') && fotos.includes('(estado.graus + 90) % 360'));
conf('cancelar volta sem mexer', fotos.includes("data-cancelar") && fotos.includes('fechar(null)') && fotos.includes('cancelou: nada muda'));
conf('previa cartao e detalhe', fotos.includes('cartão na vitrine') && fotos.includes('foto grande ao abrir o produto'));
conf('previa capa e logo', fotos.includes('topo da loja, como o cliente vê') && fotos.includes('logo redondo'));
conf('webp qualidade alta, jpeg reserva', fotos.includes("'image/webp'") && fotos.includes("'image/jpeg'") && fotos.includes('[0.92, 0.88, 0.84, 0.8, 0.75]'));
conf('suavizacao alta', fotos.includes("imageSmoothingQuality = 'high'"));
conf('orientacao EXIF da camera', fotos.includes("imageOrientation: 'from-image'"));
conf('link quebrado explica e mantem', fotos.includes('link pode estar quebrado') && fotos.includes('A foto atual continua como está'));
conf('reenquadrar avisa original nao guardada', fotos.includes('O que foi cortado dela antes não volta'));
conf('aviso foto pequena na tela', fotos.includes('avisoFotoPequena') && fotos.includes('data-aviso'));

// --- Editor de produtos / aparencia ---
conf('orientacao no editor', gestao.includes("orientacaoFoto('produto')"));
conf('previa do cliente no editor', gestao.includes('gc-foto-previa-cliente') && gestao.includes('cartão na vitrine'));
conf('reenquadrar no editor e extras', gestao.includes('reenquadrar-foto') && gestao.includes('foto-extra-reenquadrar'));
conf('link com enquadramento no editor', gestao.includes('foto-do-link') && gestao.includes('enviarFotoDeLink(p.imagemUrl'));
conf('foto quebrada avisa no editor', gestao.includes('data-foto-quebrada') && gestao.includes('Esta foto não carregou'));
conf('reserva atras da foto na lista', gestao.includes('onerror="this.remove()"') && gestao.includes('gc-reserva'));
conf('orientacao logo e capa', aparencia.includes("orientacaoFoto('logo')") && aparencia.includes("orientacaoFoto('capa')"));
conf('reenquadrar logo e capa', aparencia.includes('data-reenquadrar') && aparencia.includes('reenquadrarFoto(campoFoto'));
conf('link com enquadramento na aparencia', aparencia.includes('Usar o link e enquadrar') && aparencia.includes('enviarFotoDeLink(campoFoto'));
conf('foto quebrada avisa na aparencia', aparencia.includes('data-foto-quebrada-ap'));

// --- Exibicao sem distorcao ---
conf('sem object-fit fill', !/object-fit:\s*fill/.test(css));
conf('detalhe quadrado sem corte extra', css.includes('.vt-gaveta:not(.vt2-varejo) .vt2-gfoto .vt-galeria img { aspect-ratio: 1 / 1; object-fit: cover; }'));
conf('pdv preenche sem distorcer', css.includes('.pdv-prod-foto img { width: 100%; height: 100%; max-height: none; object-fit: cover;'));
conf('vitrine reserva se foto quebrar', vitrine.includes('onerror="this.remove()"') && vitrine.includes('vt2-iniciais'));
conf('pdv reserva se foto quebrar', pdv.includes("onerror=\"this.replaceWith('🛍️')\""));
conf('palco mantem proporcao', fotos.includes('calc(52vh * ${pad.largura} / ${pad.altura})') && css.includes('.foto-palco canvas'));

console.log(`foto-v312: ${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
