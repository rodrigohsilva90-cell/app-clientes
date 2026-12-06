// ⚙ Configurações → 🗺️ Guia de Lojas (só o dono, qualquer plano, sem comissão).
// A loja escolhe se aparece na página /lojas, a categoria e se os produtos entram na busca.
import { auth, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { CATEGORIAS, cardLojaHtml, categoriaDoRamo } from './guia-dados.js';

// Selos que a loja ganha no Guia (a "Oferta do dia" só aparece no dia em que algum produto está em oferta)
function promosDaLoja(loja) {
  const p = [];
  const f = loja.frete || {};
  const g = Number(f.gratisAcimaCentavos) || 0;
  if (g > 0 && f.modo !== 'gratis') p.push({ rotulo: `Grátis acima ${g % 100 ? `R$ ${(g / 100).toFixed(2).replace('.', ',')}` : `R$ ${g / 100}`}`, tipo: 'frete' });
  if (loja.fidelidade && loja.fidelidade.ativo) p.push({ rotulo: 'Cartão fidelidade', tipo: 'fidelidade' });
  return p.slice(0, 2);
}

export async function abrirConfigGuia() {
  const loja = AppState.lojaDados || {};
  const g = loja.guia || {};
  let lancado = false;
  try { const r = await fetch('/api/saas'); if (r.ok) lancado = (await r.json()).guiaLancado === true; } catch (_) {}
  const catAtual = g.categoria || categoriaDoRamo(loja.ramo);

  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.innerHTML = `
    <form class="card gc-form" style="max-width:460px; width:100%; margin:0;" novalidate>
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h3>🗺️ Guia de Lojas</h3><button class="btn-outline-sm" type="button" data-fechar>✕</button>
      </div>
      <p class="gc-dica">Uma página com as lojas da região num lugar só. O cliente acha a sua loja, toca e cai no <b>seu cardápio</b> de sempre. <b>Sem comissão</b> e vale para qualquer plano.</p>
      ${lancado ? '' : '<p class="gd-embreve-tag">🚀 Em breve: o guia ainda não está aberto para os clientes. Você já pode deixar tudo pronto: sua loja aparece assim que ele for lançado.</p>'}
      <label class="gc-check"><input type="checkbox" name="aparecer" ${g.aparecer ? 'checked' : ''} /> <b>Mostrar minha loja no Guia de Lojas</b></label>
      <p class="gc-dica">Aparecem nome, logo, se está aberta, tempo de entrega, taxa e distância até o cliente. O endereço da loja não aparece.</p>
      <label>Categoria
        <select name="categoria">${CATEGORIAS.map(([id, em, nome]) => `<option value="${id}" ${catAtual === id ? 'selected' : ''}>${em} ${esc(nome)}</option>`).join('')}</select>
      </label>
      <label class="gc-check"><input type="checkbox" name="produtos" ${g.produtosNaBusca !== false ? 'checked' : ''} /> Meus produtos aparecem na busca</label>
      <p class="gc-dica">Ex.: quem buscar "pizza calabresa" ou "dipirona" encontra o produto e a sua loja.</p>
      <div class="gd-previa"><small>COMO SUA LOJA APARECE</small><div data-previa></div></div>
      <button class="btn-primary" type="submit" style="margin-top:12px;">Salvar</button>
    </form>`;
  document.body.appendChild(overlay);
  const form = overlay.querySelector('form');
  overlay.querySelector('[data-fechar]').onclick = () => overlay.remove();

  const previa = () => {
    overlay.querySelector('[data-previa]').innerHTML = cardLojaHtml({
      slug: loja.slug, nome: loja.nome || 'Minha loja', categoria: form.categoria.value, cor: loja.corPrimaria, logoUrl: loja.logoUrl,
      tempoEstimado: loja.tempoEstimado, aberta: true,
      nota: (Number(loja.avaliacoesQtd) || 0) >= 3 ? Math.round(loja.avaliacoesSoma / loja.avaliacoesQtd * 10) / 10 : null,
      entrega: 'ok', freteCentavos: 500, distanciaKm: 1.2, promos: promosDaLoja(loja)
    }, { link: false }) + '<p class="gc-dica" style="margin:6px 0 0">Taxa e distância de exemplo: cada cliente vê as do endereço dele. As estrelas aparecem depois de 3 avaliações. Selos de promoção (🔥 Ofertas hoje, 🛵 entrega grátis acima de um valor, 🎁 cartão fidelidade) aparecem sozinhos quando estão valendo.</p>';
  };
  form.categoria.onchange = previa;
  previa();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const u = auth.currentUser;
      if (!u) throw new Error('Entre de novo.');
      const r = await fetch('/api/guia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` },
        body: JSON.stringify({ acao: 'config', lojaId: AppState.lojaId, aparecer: form.aparecer.checked, categoria: form.categoria.value, produtosNaBusca: form.produtos.checked })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.erro || 'Não foi possível salvar.');
      AppState.lojaDados.guia = d.guia;
      showToast(d.guia.aparecer ? (lancado ? '✅ Sua loja está no Guia de Lojas!' : '✅ Pronto! Sua loja aparece quando o guia for lançado.') : 'Sua loja não aparece no guia.');
      overlay.remove();
    } catch (err) { showToast(err.message); btn.disabled = false; }
  };
}
