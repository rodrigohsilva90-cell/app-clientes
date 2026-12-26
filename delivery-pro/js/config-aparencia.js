// Painel do dono: nome, descrição, cor, logo, capa, tempo estimado e pedido mínimo da loja.
// Esses dados aparecem no cardápio, na prévia do WhatsApp e no ícone do app instalado.
import { db, showToast, esc, formatarCentavos } from './config.js';
import { AppState } from './router.js';
import { enviarFoto, enviarFotoDeLink, reenquadrarFoto } from './fotos.js';
import { orientacaoFoto } from './frete.js';
import { PALETAS, textoSobre, contraste, aplicarTema } from './tema.js';
import { doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const urlOk = (u) => !u || /^https:\/\/\S+$/i.test(u);
const reaisParaCentavos = (t) => {
  let s = String(t ?? '').replace(/R\$|\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

// Cores de 1 toque (a bolinha colorida no fim escolhe qualquer outra)
const CORES = ['#ea1d2c', '#f97316', '#ca8a04', '#16a34a', '#0d9488', '#1d4ed8', '#7c3aed', '#db2777', '#111827'];
const SUGESTOES_AVISO = ['🎉 Frete grátis acima de R$ 60', '🔥 Promoção do dia!', '🕒 Aberto até as 23h', '🆕 Novidades no cardápio!'];

export function abrirConfigAparencia() {
  const l = AppState.lojaDados || {};
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia dp-forma';
  const fotoUrl = (u) => (urlOk(u) && u ? u : '');
  overlay.innerHTML = `
    <form class="card ap-janela" novalidate>
      <div class="ap-cab">
        <h3>🎨 Aparência</h3>
        <div class="ap-cab-acoes">
          ${l.slug || AppState.slug ? '<button class="btn-outline-sm" type="button" data-ver>👁️ Ver loja</button>' : ''}
          <button class="btn-outline-sm" type="button" data-fechar aria-label="Voltar">← Voltar</button>
        </div>
      </div>

      <div class="ap-rolagem">
        <div class="ap-loja-previa" id="ap-loja-previa" aria-hidden="true"></div>
        <p class="ap-ao-vivo">Prévia ao vivo: muda enquanto você edita</p>

        <div class="ap-abas" role="tablist">
          <button type="button" role="tab" data-aba="visual" class="ativa">🖼 Visual</button>
          <button type="button" role="tab" data-aba="info">📝 Informações</button>
          <button type="button" role="tab" data-aba="zap">📲 WhatsApp</button>
        </div>

        <!-- 🖼 Visual -->
        <section data-painel="visual">
          <label class="ap-rot">Fotos</label>
          <div class="ap-fotos">
            ${['logo', 'capa'].map(t => `
            <div class="ap-foto-bloco">
              <button type="button" class="ap-foto ap-foto-${t}" data-foto="${t}" aria-label="${t === 'logo' ? 'Trocar o logo' : 'Trocar a capa'}"></button>
              <div class="ap-foto-acoes">
                <button type="button" class="ap-link" data-reenquadrar="${t}">✂️ Reenquadrar</button>
                <button type="button" class="ap-link" data-remover="${t}">Remover</button>
                <button type="button" class="ap-link" data-colar="${t}">Colar link</button>
              </div>
              <input name="${t === 'logo' ? 'logo' : 'banner'}" value="${esc((t === 'logo' ? l.logoUrl : l.bannerUrl) || '')}" placeholder="https://..." class="ap-campo" hidden />
            </div>`).join('')}
          </div>
          <p class="gc-dica" style="margin:4px 0 0;">Logo: ${esc(orientacaoFoto('logo'))}<br />Capa: ${esc(orientacaoFoto('capa'))}</p>
          <p class="gc-foto-quebrada" data-foto-quebrada-ap hidden>⚠️ Uma das fotos não carregou: o link pode estar quebrado ou o site bloqueia a leitura. Envie a foto pelo botão 📷 ou cole outro link e toque em "Usar o link e enquadrar".</p>

          <label class="ap-rot">Cor da loja</label>
          <div class="ap-cores">
            ${CORES.map(c => `<button type="button" class="ap-cor" data-cor="${c}" style="--c:${c}" aria-label="Cor ${c}"></button>`).join('')}
            <label class="ap-cor ap-cor-outra" title="Escolher outra cor"><input name="cor" type="color" value="${/^#[0-9a-f]{6}$/i.test(l.corPrimaria || '') ? l.corPrimaria : '#ea1d2c'}" aria-label="Outra cor" /></label>
          </div>
          <div class="ap-botao-previa" id="ap-botao-previa"></div>

          <label class="ap-rot">Ou uma paleta pronta (1 toque)</label>
          <div class="ap-paletas">
            ${PALETAS.map((p, i) => `<button type="button" class="ap-paleta" data-paleta="${i}" style="--c:${p.cor}; ${p.escuro ? 'background:#111827; color:#e5e7eb;' : ''}"><span></span>${esc(p.nome)}${p.escuro ? ' 🌙' : ''}</button>`).join('')}
          </div>
          <label class="ap-chave"><span>🌙 Modo escuro no cardápio<small>Fica bonito em hamburgueria, adega e lojas noturnas.</small></span><input type="checkbox" name="escuro" ${l.modoEscuro ? 'checked' : ''} /><i></i></label>

          <label class="ap-rot">Tipo de cardápio</label>
          <div class="ap-layouts">
            <label class="ap-layout"><input type="radio" name="layout" value="gastronomia" ${l.layoutVitrine !== 'varejo' ? 'checked' : ''} />
              <strong>🍕 Gastronomia</strong><small>Lista com foto grande. Pizzaria, lanchonete, restaurante.</small></label>
            <label class="ap-layout"><input type="radio" name="layout" value="varejo" ${l.layoutVitrine === 'varejo' ? 'checked' : ''} />
              <strong>🛒 Varejo</strong><small>Grade em 2 colunas. Adega, farmácia, mercadinho, pet shop.</small></label>
          </div>
        </section>

        <!-- 📝 Informações -->
        <section data-painel="info" hidden>
          <label class="ap-rot">Nome da loja</label>
          <input name="nome" maxlength="60" value="${esc(l.nome || '')}" class="ap-campo" />

          <label class="ap-rot">Descrição curta <span class="ap-conta" data-conta>0/160</span></label>
          <textarea name="descricao" maxlength="160" rows="2" placeholder="Ex: Pizzas artesanais no forno a lenha. Entrega rápida no Centro e região." class="ap-campo">${esc(l.descricao || '')}</textarea>

          <label class="ap-rot">Faixa de aviso no topo <span class="ap-conta">(opcional, até 80 letras)</span></label>
          <input name="aviso" maxlength="80" placeholder="Ex: Frete grátis acima de R$ 60 🎉" value="${esc(l.avisoTopo || '')}" class="ap-campo" />
          <div class="ap-sugestoes">
            ${SUGESTOES_AVISO.map(t => `<button type="button" class="ap-sug" data-sug="${esc(t)}">${esc(t)}</button>`).join('')}
            <button type="button" class="ap-sug" data-sug="">✕ Sem faixa</button>
          </div>

          <div class="gc-linha">
            <div>
              <label class="ap-rot">Tempo de entrega</label>
              <input name="tempo" maxlength="20" value="${esc(l.tempoEstimado || '30-45 min')}" class="ap-campo" />
            </div>
            <div>
              <label class="ap-rot">Pedido mínimo (R$)</label>
              <input name="minimo" inputmode="decimal" value="${((Number(l.pedidoMinimoCentavos) || 0) / 100).toFixed(2).replace('.', ',')}" class="ap-campo" />
            </div>
          </div>
          <p class="gc-dica" style="margin:-4px 0 6px;">Pedido mínimo 0,00 = sem mínimo.</p>
          <label class="ap-rot">Troco máximo que o motoboy leva (R$)</label>
          <input name="trocomax" inputmode="decimal" value="${((Number(l.trocoMaximoCentavos) || 0) / 100).toFixed(2).replace('.', ',')}" class="ap-campo" />
          <p class="gc-dica" style="margin:-4px 0 6px;">0,00 = sem limite. Ex.: 100,00 recusa "troco para R$ 200" num pedido de R$ 50.</p>

          <label class="ap-rot">Instagram da loja (opcional)</label>
          <input name="instagram" maxlength="40" placeholder="@sualoja" value="${esc(l.instagram ? '@' + l.instagram : '')}" class="ap-campo" />
        </section>

        <!-- 📲 WhatsApp -->
        <section data-painel="zap" hidden>
          <label class="ap-rot">WhatsApp da loja (com DDD)</label>
          <input name="whatsapp" type="tel" inputmode="numeric" maxlength="20" placeholder="(11) 98765-4321" value="${esc(String(l.whatsapp || '').replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3'))}" class="ap-campo" />
          <p class="gc-dica" style="margin:0 0 10px;">O cliente usa este número quando precisa de ajuda com o pedido (na página de acompanhamento).</p>
          <label class="ap-chave"><span>📲 Mandar o resumo no WhatsApp do cliente ao aceitar<small>Ao tocar em "Aceitar", o WhatsApp abre com o número do pedido, itens, total, tempo de entrega e o link para acompanhar. É só tocar em enviar.</small></span><input type="checkbox" name="resumoaceite" ${l.whatsResumoAceite !== false ? 'checked' : ''} /><i></i></label>

          <label class="ap-rot">Como o link da loja aparece no WhatsApp</label>
          <div class="ap-previa" id="ap-previa"></div>
          <p class="gc-dica">O WhatsApp pode levar algumas horas para atualizar uma prévia antiga.</p>
        </section>
      </div>

      <div class="ap-barra">
        <small data-sujo></small>
        <button class="btn-primary" type="submit">💾 Salvar</button>
      </div>
    </form>
  `;
  document.body.appendChild(overlay);
  const form = overlay.querySelector('form');

  // Alterações não salvas: compara com o que estava ao abrir
  const estado = () => JSON.stringify([...new FormData(form).entries()].concat([['escuro', form.escuro.checked], ['resumoaceite', form.resumoaceite.checked]]));
  let inicial = '';
  const sujo = () => estado() !== inicial;
  const fechar = () => {
    if (sujo() && !confirm('Sair sem salvar? As mudanças que você fez serão perdidas.')) return;
    overlay.remove();
  };
  overlay.querySelector('[data-fechar]').onclick = fechar;

  // Abas (irAba também é usada pelo Salvar para mostrar o campo com problema)
  const irAba = (aba, campo) => {
    overlay.querySelectorAll('[data-aba]').forEach(x => x.classList.toggle('ativa', x.dataset.aba === aba));
    overlay.querySelectorAll('[data-painel]').forEach(p => { p.hidden = p.dataset.painel !== aba; });
    if (campo) setTimeout(() => { try { campo.focus(); campo.scrollIntoView({ block: 'center' }); } catch (_) {} }, 50);
  };
  overlay.querySelectorAll('[data-aba]').forEach(b => { b.onclick = () => irAba(b.dataset.aba); });

  // 👁️ Ver a loja como o cliente vê (tela cheia), e voltar a editar com 1 toque
  const slugLoja = l.slug || AppState.slug || '';
  const btnVer = overlay.querySelector('[data-ver]');
  if (btnVer) {
    btnVer.onclick = () => {
      const quadro = document.createElement('iframe');
      quadro.className = 'ap-quadro-previa';
      quadro.title = 'Sua loja como o cliente vê';
      quadro.src = `/${encodeURIComponent(slugLoja)}?previa=${Date.now()}`;
      const voltar = document.createElement('button');
      voltar.type = 'button';
      voltar.className = 'ap-ver-ao-vivo';
      voltar.textContent = '✏️ Voltar a editar';
      voltar.onclick = () => { quadro.remove(); voltar.remove(); };
      overlay.append(quadro, voltar);
      showToast(sujo() ? 'Mostrando o que já foi salvo. Salve para ver as mudanças novas.' : 'Assim o cliente vê a sua loja.', 4000);
    };
  }

  const nomeOuPadrao = () => form.nome.value.trim() || 'Minha loja';
  // Prévia ao vivo da loja (topo da tela)
  const desenharLoja = () => {
    const cor = form.cor.value;
    const txt = textoSobre(cor);
    const escuro = form.escuro.checked;
    const capa = fotoUrl(form.banner.value.trim());
    const logo = fotoUrl(form.logo.value.trim());
    const aviso = form.aviso.value.trim();
    const desc = form.descricao.value.trim();
    overlay.querySelector('#ap-loja-previa').innerHTML = `
      <div class="alp${escuro ? ' alp-escuro' : ''}">
        ${aviso ? `<div class="alp-faixa" style="background:${esc(cor)}; color:${txt};">${esc(aviso)}</div>` : ''}
        <div class="alp-capa" style="${capa ? `background-image:url('${esc(capa)}')` : `background:linear-gradient(135deg, ${esc(cor)}, ${esc(cor)}99)`}">
          <div class="alp-logo" style="${logo ? `background-image:url('${esc(logo)}')` : `background:${esc(cor)}; color:${txt};`}">${logo ? '' : esc(nomeOuPadrao().slice(0, 1).toUpperCase())}</div>
        </div>
        <div class="alp-info">
          <strong>${esc(nomeOuPadrao())}</strong>
          <small>⏱️ ${esc(form.tempo.value.trim() || '30-45 min')}${desc ? ` · ${esc(desc)}` : ''}</small>
          <span class="alp-botao" style="background:${esc(cor)}; color:${txt};">Finalizar pedido</span>
        </div>
      </div>`;
    // Quadros das fotos
    for (const [t, url] of [['logo', logo], ['capa', capa]]) {
      const q = overlay.querySelector(`[data-foto="${t}"]`);
      q.style.backgroundImage = url ? `url('${url.replace(/'/g, '%27')}')` : '';
      q.classList.toggle('cheia', !!url);
      q.innerHTML = url ? `<em>📷 Trocar ${t === 'logo' ? 'logo' : 'capa'}</em>` : `<span>📷</span>${t === 'logo' ? 'Enviar logo' : 'Enviar capa'}`;
      overlay.querySelector(`[data-remover="${t}"]`).hidden = !url;
      overlay.querySelector(`[data-reenquadrar="${t}"]`).hidden = !url;
      if (url) { const teste = new Image(); teste.referrerPolicy = 'no-referrer'; teste.onerror = () => { const a = overlay.querySelector('[data-foto-quebrada-ap]'); if (a) a.hidden = false; }; teste.src = url; }
    }
  };
  // Como o link aparece no WhatsApp
  const desenharPrevia = () => {
    const nome = nomeOuPadrao();
    const img = fotoUrl(form.banner.value.trim()) || fotoUrl(form.logo.value.trim());
    const desc = form.descricao.value.trim() || `Faça seu pedido na ${nome} · entrega em ${form.tempo.value.trim() || '30-45 min'}. Acompanhe a entrega ao vivo.`;
    overlay.querySelector('#ap-previa').innerHTML = `
      ${img ? `<div class="ap-img" style="background-image:url('${esc(img)}')"></div>` : `<div class="ap-img ap-sem" style="background:${esc(form.cor.value)}">${esc(nome.slice(0, 1).toUpperCase())}</div>`}
      <div class="ap-txt">
        <strong>${esc(nome)} — Peça online</strong>
        <span>${esc(desc)}</span>
        <small>${esc(window.location.host)}</small>
      </div>`;
  };
  // Prévia do botão com o texto de contraste automático (branco ou grafite)
  const desenharBotao = () => {
    const cor = form.cor.value;
    const txt = textoSobre(cor);
    const fraco = contraste(cor, form.escuro.checked ? '#111827' : '#ffffff') < 3;
    overlay.querySelector('#ap-botao-previa').innerHTML = `<small>${fraco ? '⚠ Cor muito parecida com o fundo: textos coloridos podem ficar fracos. O texto dos botões é ajustado sozinho.' : '✅ Boa leitura: o texto dos botões fica ' + (txt === '#ffffff' ? 'branco' : 'escuro') + ' automaticamente.'}</small>`;
    overlay.querySelectorAll('[data-cor]').forEach(b => b.classList.toggle('ativa', b.dataset.cor.toLowerCase() === cor.toLowerCase()));
    const outra = overlay.querySelector('.ap-cor-outra');
    const ehOutra = !CORES.includes(cor.toLowerCase());
    outra.classList.toggle('ativa', ehOutra);
    outra.style.setProperty('--c', ehOutra ? cor : '');
  };
  const atualizar = () => {
    desenharLoja(); desenharPrevia(); desenharBotao();
    overlay.querySelector('[data-conta]').textContent = `${form.descricao.value.length}/160`;
    const s = sujo();
    overlay.querySelector('[data-sujo]').textContent = s ? '● Alterações não salvas' : '';
    form.querySelector('button[type="submit"]').classList.toggle('ap-salvar-quieto', !s);
  };
  form.oninput = atualizar;
  form.onchange = atualizar;
  overlay.querySelectorAll('[data-cor]').forEach(b => { b.onclick = () => { form.cor.value = b.dataset.cor; atualizar(); }; });
  overlay.querySelectorAll('[data-paleta]').forEach(b => {
    b.onclick = () => {
      const pl = PALETAS[Number(b.dataset.paleta)];
      form.cor.value = pl.cor;
      form.escuro.checked = pl.escuro;
      atualizar();
    };
  });
  overlay.querySelectorAll('[data-sug]').forEach(b => {
    b.onclick = () => { form.aviso.value = b.dataset.sug; atualizar(); if (b.dataset.sug) form.aviso.focus(); };
  });
  const campoFoto = (t) => (t === 'logo' ? form.logo : form.banner);
  overlay.querySelectorAll('[data-foto]').forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      const url = await enviarFoto(btn.dataset.foto);
      btn.disabled = false;
      if (!url) return;
      campoFoto(btn.dataset.foto).value = url;
      atualizar();
      showToast('Foto pronta! Toque em 💾 Salvar.');
    };
  });
  overlay.querySelectorAll('[data-remover]').forEach(b => { b.onclick = () => { campoFoto(b.dataset.remover).value = ''; atualizar(); }; });
  overlay.querySelectorAll('[data-colar]').forEach(b => {
    b.onclick = () => {
      const c = campoFoto(b.dataset.colar);
      c.hidden = !c.hidden;
      let btn = b.parentElement.parentElement.querySelector('[data-usar-link]');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'btn-outline-sm'; btn.dataset.usarLink = b.dataset.colar;
        btn.textContent = '🔗 Usar o link e enquadrar';
        btn.style.marginTop = '6px';
        c.after(btn);
        btn.onclick = async () => {
          btn.disabled = true;
          const url = await enviarFotoDeLink(campoFoto(btn.dataset.usarLink).value, btn.dataset.usarLink);
          btn.disabled = false;
          if (!url) return;
          campoFoto(btn.dataset.usarLink).value = url;
          atualizar();
          showToast('Foto pronta! Toque em 💾 Salvar.');
        };
      }
      btn.hidden = c.hidden;
      if (!c.hidden) c.focus();
    };
  });
  overlay.querySelectorAll('[data-reenquadrar]').forEach(b => {
    b.onclick = async () => {
      b.disabled = true;
      const url = await reenquadrarFoto(campoFoto(b.dataset.reenquadrar).value, b.dataset.reenquadrar);
      b.disabled = false;
      if (!url) return;
      campoFoto(b.dataset.reenquadrar).value = url;
      atualizar();
      showToast('Foto reenquadrada! Toque em 💾 Salvar.');
    };
  });
  inicial = estado();
  atualizar();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const dados = {
      nome: form.nome.value.trim().slice(0, 60),
      descricao: form.descricao.value.trim().slice(0, 160) || null,
      corPrimaria: form.cor.value,
      tempoEstimado: form.tempo.value.trim().slice(0, 20) || '30-45 min',
      pedidoMinimoCentavos: reaisParaCentavos(form.minimo.value),
      trocoMaximoCentavos: reaisParaCentavos(form.trocomax.value),
      logoUrl: form.logo.value.trim() || null,
      bannerUrl: form.banner.value.trim() || null,
      layoutVitrine: form.layout.value === 'varejo' ? 'varejo' : 'gastronomia',
      modoEscuro: form.escuro.checked,
      whatsResumoAceite: form.resumoaceite.checked,
      avisoTopo: form.aviso.value.trim().slice(0, 80) || null,
      instagram: form.instagram.value.trim().replace(/^@/, '').replace(/[^A-Za-z0-9._]/g, '').slice(0, 30) || null,
      temaVersao: Date.now()
    };
    // WhatsApp: só números, com DDD (tira o 55 do Brasil se vier junto)
    let zap = form.whatsapp.value.replace(/\D/g, '');
    if (/^55\d{10,11}$/.test(zap)) zap = zap.slice(2);
    if (zap && !/^\d{10,11}$/.test(zap)) return irAba('zap', form.whatsapp) || showToast('WhatsApp inválido. Digite com DDD, ex.: (11) 98765-4321.');
    dados.whatsapp = zap || null;
    if (dados.nome.length < 2) return irAba('info', form.nome) || showToast('Informe o nome da loja.');
    if (dados.pedidoMinimoCentavos === null) return irAba('info', form.minimo) || showToast('Pedido mínimo inválido. Use o formato 20,00.');
    if (dados.trocoMaximoCentavos === null) return irAba('info', form.trocomax) || showToast('Troco máximo inválido. Use o formato 100,00 (ou 0,00 para sem limite).');
    if (!urlOk(dados.logoUrl) || !urlOk(dados.bannerUrl)) { form.logo.hidden = form.banner.hidden = false; return irAba('visual', urlOk(dados.logoUrl) ? form.banner : form.logo) || showToast('Os links de imagem precisam começar com https://'); }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId), dados);
      AppState.lojaDados = { ...AppState.lojaDados, ...dados };
      aplicarTema({ ...AppState.lojaDados, modoEscuro: false }); // no painel fica sempre claro
      inicial = estado();
      showToast(`Aparência salva!${dados.pedidoMinimoCentavos ? ` Pedido mínimo: ${formatarCentavos(dados.pedidoMinimoCentavos)}.` : ''}`);
      overlay.remove();
    } catch (err) {
      console.error(err);
      showToast(err.code === 'permission-denied' ? 'Só o dono pode alterar a aparência.' : 'Erro ao salvar.');
      btn.disabled = false;
    }
  };
}
