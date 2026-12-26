// Faixa de "teste grátis" no painel e tela de bloqueio persuasiva quando o teste/plano vence.
import { db, auth, formatarCentavos, esc } from './config.js';
import { AppState } from './router.js';
import { temPro, LIMITES_PLANO, DIAS_TESTE, recursoLiberado, COMPARA_PLANOS } from './plano.js';
import { collection, query, where, getDocs } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const DIA_MS = 24 * 60 * 60 * 1000;
let configCache = null;

export async function configSaas() {
  if (configCache) return configCache;
  try {
    const r = await fetch('/api/saas');
    configCache = r.ok ? await r.json() : {};
  } catch (_) { configCache = {}; }
  return configCache;
}

function linkAssinar(cfg, plano) {
  const numero = String(cfg.whatsappSuporte || '').replace(/\D/g, '');
  if (!numero) return null;
  const texto = `Olá! Quero assinar o plano ${plano} para a loja "${AppState.lojaDados.nome}" (${window.location.origin}/${AppState.slug}).`;
  return `https://wa.me/${numero.startsWith('55') ? numero : '55' + numero}?text=${encodeURIComponent(texto)}`;
}

// ---- Pagamento da mensalidade por Pix (Mercado Pago do RH Delivery) ----
const nomePlano = (p) => (p === 'pro' ? 'Pro' : 'Essencial');
// O que cada plano tem: [texto, Essencial, Pro]. Vem de COMPARA_PLANOS (plano.js), o mesmo do site.
// Grupo que os dois têm vira uma linha só (o resumo); o que é só do Pro aparece item por item.
const RECURSOS_PLANO = COMPARA_PLANOS.flatMap(g => (g.resumo && g.itens.every(i => i[1] && i[2]) ? [[g.resumo, true, true]] : g.itens));
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const textoLimites = (p) => { const l = LIMITES_PLANO[p]; return `${plural(l.equipe, 'funcionário', 'funcionários')} · ${plural(l.motoboys, 'motoboy', 'motoboys')} · ${plural(l.caixas, 'caixa', 'caixas')}`; };
const precoPlano = (cfg, p) => (p === 'pro' ? cfg.precoProCentavos : cfg.precoEssencialCentavos);
async function chamarAssinatura(corpo) {
  const token = await auth.currentUser.getIdToken();
  const r = await fetch('/api/assinatura', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível concluir.');
  return d;
}

// Abre a janela de pagamento. Sem plano: deixa escolher Essencial ou Pro.
export async function abrirPagamentoAssinatura(plano) {
  const cfg = await configSaas();
  document.querySelectorAll('.pl-pagar').forEach(e => e.remove());
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay lc-overlay pl-pagar';
  overlay.innerHTML = `<div class="lc-janela" role="dialog" aria-modal="true" aria-labelledby="pl-tit">
    <div class="lc-cab">
      <span class="lc-ic lc-ic-logo" aria-hidden="true" data-ic><img class="logo-rh-ic" src="/marca/icone-rh-64.png" alt="" width="32" height="32" /></span>
      <div><h3 id="pl-tit" data-tit>Assinar o RH Delivery</h3><small data-sub>Pagamento por Pix · libera 30 dias</small></div>
      <button class="lc-x" type="button" data-fechar aria-label="Fechar">✕</button>
    </div>
    <div id="ass-pix"></div></div>`;
  document.body.appendChild(overlay);
  let verificador = null;
  const fechar = () => { if (verificador) clearInterval(verificador); overlay.remove(); };
  overlay.querySelector('[data-fechar]').onclick = fechar;
  overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
  const box = overlay.querySelector('#ass-pix');
  const cabecalho = (ic, tit, sub) => {
    overlay.querySelector('[data-ic]').innerHTML = '<img class="logo-rh-ic" src="/marca/icone-rh-64.png" alt="" width="32" height="32" />';
    overlay.querySelector('[data-tit]').textContent = tit;
    overlay.querySelector('[data-sub]').textContent = sub;
  };

  const escolher = () => {
    const opcoes = ['essencial', 'pro'].filter(p => precoPlano(cfg, p));
    let marcado = opcoes.includes('pro') ? 'pro' : opcoes[0];
    const resumo = {
      essencial: ['Pedidos ilimitados, caixa, cozinha e app do motoboy', textoLimites('essencial')],
      pro: ['Tudo do Essencial + gestão: relatórios, fluxo de caixa e contas a pagar', 'Acerto dos motoboys, equipe, mesas e CPF na nota', textoLimites('pro')]
    };
    box.innerHTML = `
      <div class="pl-opcoes" role="radiogroup" aria-label="Plano">
        ${opcoes.map(p => `
          <button class="pl-op" type="button" role="radio" data-plano="${p}">
            ${p === 'pro' ? '<span class="pl-selo">⭐ Mais completo</span>' : ''}
            <span class="pl-op-t"><i aria-hidden="true"></i><strong>${nomePlano(p)}</strong><span class="pl-op-p">${formatarCentavos(precoPlano(cfg, p))}<small>/30 dias</small></span></span>
            <ul>${resumo[p].map(t => `<li>✓ ${t}</li>`).join('')}</ul>
          </button>`).join('')}
      </div>
      <p class="pl-info">ℹ️ <span data-info-plano>Se ainda faltar tempo na sua assinatura, os 30 dias novos são <strong>somados</strong>.</span></p>
      <button class="lc-btn" type="button" data-gerar></button>`;
    const marcar = (p) => {
      marcado = p;
      box.querySelectorAll('[data-plano]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.plano === p)));
      box.querySelector('[data-gerar]').textContent = `Gerar Pix de ${formatarCentavos(precoPlano(cfg, p))} ➜`;
      // A promessa tem que bater com a conta do servidor: dias que faltam somam, e o Essencial
      // assinado com Pro/teste vigente só começa quando o período atual acabar.
      const loja = AppState.lojaDados || {};
      const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : v ? Date.parse(v) : null);
      const data = (t) => new Date(t).toLocaleDateString('pt-BR');
      const info = box.querySelector('[data-info-plano]');
      const fimTeste = loja.plano === 'teste' ? ms(loja.trialAte) : null;
      const fimPago = ['essencial', 'pro'].includes(loja.plano) ? ms(loja.pagoAte) : null;
      if (p === 'essencial' && loja.plano === 'pro' && fimPago > Date.now()) {
        info.innerHTML = `Você continua no <strong>Pro até ${data(fimPago)}</strong> (período já pago) e o <strong>Essencial começa em seguida</strong>, por 30 dias. Nada do que você já pagou é cortado.`;
      } else if (fimTeste > Date.now()) {
        info.innerHTML = `Seu teste grátis vai até <strong>${data(fimTeste)}</strong>: os 30 dias do plano <strong>${nomePlano(p)}</strong> são <strong>somados</strong> depois dele${p === 'essencial' ? ' (até lá, tudo do Pro continua liberado)' : ''}. Você não perde nenhum dia grátis.`;
      } else if (fimPago > Date.now()) {
        info.innerHTML = `Sua assinatura vai até <strong>${data(fimPago)}</strong>: os 30 dias novos são <strong>somados</strong> depois dela.`;
      } else {
        info.innerHTML = 'Se ainda faltar tempo na sua assinatura, os 30 dias novos são <strong>somados</strong>.';
      }
    };
    box.querySelectorAll('[data-plano]').forEach(b => { b.onclick = () => marcar(b.dataset.plano); });
    box.querySelector('[data-gerar]').onclick = () => gerar(marcado);
    if (marcado) marcar(marcado); else box.innerHTML = '<p class="gc-dica">Os preços ainda não foram configurados. Fale com o suporte.</p>';
  };

  const gerar = async (p) => {
    cabecalho('⚡', 'Pagar com Pix', `Plano ${nomePlano(p)} · 30 dias`);
    box.innerHTML = '<p class="pl-esp"><i></i>Gerando o Pix...</p>';
    let cob;
    try { cob = await chamarAssinatura({ acao: 'pagar', plano: p }); }
    catch (err) { box.innerHTML = `<p class="pl-erro">${esc(err.message)}</p><button class="lc-btn lc-btn-cl" type="button" data-voltar>← Voltar</button>`; box.querySelector('[data-voltar]').onclick = () => { cabecalho('💳', 'Assinar o RH Delivery', 'Pagamento por Pix · libera 30 dias'); escolher(); }; return; }
    box.innerHTML = `
      <div class="pl-pix">
        <p class="pl-valor"><small>Valor</small><strong>${formatarCentavos(cob.valorCentavos)}</strong></p>
        ${cob.qrBase64 ? `<img class="pl-qr" alt="QR Code Pix" src="data:image/png;base64,${esc(cob.qrBase64)}" />` : ''}
        <ol class="pl-passos">
          <li><span>1</span>Abra o app do seu banco e escolha <strong>Pix</strong></li>
          <li><span>2</span>Leia o QR Code ou use <strong>Pix copia e cola</strong></li>
          <li><span>3</span>Pronto! Esta tela confere sozinha</li>
        </ol>
        <button class="lc-btn lc-btn-verde" type="button" id="ass-copiar">📋 Copiar código Pix</button>
        <textarea class="pix-codigo pl-codigo" readonly rows="2" aria-label="Código Pix copia e cola">${esc(cob.qrCode)}</textarea>
        <p class="pl-esp" id="ass-status" role="status"><i></i><span>Aguardando o pagamento...</span></p>
        <button class="lc-btn lc-btn-cl" type="button" id="ass-verificar">Já paguei, conferir agora</button>
      </div>`;
    const status = (txt, classe) => { const s = box.querySelector('#ass-status'); if (!s) return; s.className = `pl-esp ${classe || ''}`; s.querySelector('span').textContent = txt; };
    box.querySelector('#ass-copiar').onclick = async () => {
      try { await navigator.clipboard.writeText(cob.qrCode); } catch (_) { box.querySelector('textarea').select(); document.execCommand('copy'); }
      box.querySelector('#ass-copiar').textContent = '✅ Copiado! Cole no app do banco';
    };
    const conferir = async () => {
      try {
        const r = await chamarAssinatura({ acao: 'verificar', mpId: cob.mpId });
        if (r.pago) {
          if (verificador) clearInterval(verificador);
          cabecalho('✅', 'Pagamento confirmado!', `Plano ${nomePlano(cob.plano)} · 30 dias`);
          box.innerHTML = '<div class="pl-ok"><span aria-hidden="true">🎉</span><strong>Assinatura renovada!</strong><small>Abrindo o painel de novo...</small></div>';
          setTimeout(() => window.location.reload(), 2000);
        } else if (r.status === 'expirado') {
          if (verificador) clearInterval(verificador);
          status('⌛ Este Pix expirou. Feche e gere outro.', 'pl-esp-erro');
        } else if (r.status === 'estornado') {
          if (verificador) clearInterval(verificador);
          status('↩️ Este pagamento foi estornado e o prazo dele foi retirado. Gere um novo Pix para assinar.', 'pl-esp-erro');
        } else if (r.status === 'divergente') {
          if (verificador) clearInterval(verificador);
          status('⚠️ O valor pago ficou diferente do plano e o prazo não foi liberado. Fale com o suporte.', 'pl-esp-erro');
        } else if (cob.expiraEm && Date.parse(cob.expiraEm) <= Date.now()) {
          if (verificador) clearInterval(verificador);
          status('⌛ Este Pix expirou. Feche e gere outro.', 'pl-esp-erro');
        } else status('Ainda não chegou. Esta tela continua conferindo...');
      } catch (_) {}
    };
    box.querySelector('#ass-verificar').onclick = () => { status('Conferindo...'); conferir(); };
    verificador = setInterval(conferir, 8000);
  };

  if (!cfg.pagamentoOnline) {
    const link = linkAssinar(cfg, nomePlano(plano));
    box.innerHTML = `<p class="pl-info">ℹ️ <span>O pagamento online ainda não está disponível. Fale com a gente para assinar.</span></p>${link ? `<a class="lc-btn lc-btn-verde" href="${esc(link)}" target="_blank" rel="noopener">💬 Falar no WhatsApp</a>` : '<p class="gc-dica">Fale com o suporte para assinar.</p>'}`;
    return;
  }
  if (plano) gerar(plano); else escolher();
}

// Botões de pagar (em qualquer lugar da tela) abrem o Pix
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pagar-assinatura]');
  if (!b) return;
  e.preventDefault();
  abrirPagamentoAssinatura(b.dataset.pagarAssinatura || null);
});

// Faixa no topo do painel: teste grátis, renovação próxima (5 dias) ou tolerância de pagamento
export async function bannerAssinatura(ass) {
  const renovarLogo = ass && !ass.emTeste && !ass.emCarencia && ['essencial', 'pro'].includes(ass.plano) && ass.diasRestantes && ass.diasRestantes <= 5;
  if (!ass || !(ass.emTeste || ass.emCarencia || renovarLogo)) return '';
  const cfg = await configSaas();
  const link = linkAssinar(cfg, 'Essencial');
  const ate = ass.fim ? new Date(ass.fim).toLocaleDateString('pt-BR') : '';
  const ateCurto = ate.slice(0, 5);
  const dias = Number(ass.diasRestantes) || 0;
  const troca = ass.planoPendente && ass.planoPendenteEm
    ? ` · ${nomePlano(ass.planoPendente)} a partir de ${new Date(ass.planoPendenteEm).toLocaleDateString('pt-BR').slice(0, 5)}` : '';
  const [icone, titulo, sub] = ass.emCarencia
    ? ['⚠️', `Assinatura venceu${ateCurto ? ` em ${ateCurto}` : ''}`, 'Renove em até 48h para a loja não pausar']
    : renovarLogo
      ? ['📅', `Sua assinatura ${nomePlano(ass.plano)} vence ${dias === 1 ? 'amanhã' : `em ${dias} dias`}`, `${ate ? `Até ${ate}` : 'Renove para não pausar a loja'}${troca}`]
      : ['🎁', `Teste grátis: ${dias === 1 ? 'último dia' : dias ? `faltam ${dias} dias` : 'tudo liberado'}`, `${ate ? `Até ${ate} · ` : ''}tudo liberado${troca}`];
  // Barrinha do teste: quanto ainda falta dos dias grátis
  const barra = ass.emTeste && dias
    ? `<span class="pl-barra${dias <= 5 ? ' pouco' : ''}" aria-hidden="true"><i style="width:${Math.max(4, Math.min(100, Math.round(dias / DIAS_TESTE * 100)))}%"></i></span>` : '';
  const planoAtual = ['essencial', 'pro'].includes(ass.plano) ? ass.plano : '';
  const rotulo = ass.emTeste ? 'Assinar' : 'Renovar';
  const botao = cfg.pagamentoOnline
    ? `<button class="pl-fx-btn" type="button" data-pagar-assinatura="${planoAtual}">${rotulo}</button>`
    : (link ? `<a class="pl-fx-btn" href="${esc(link)}" target="_blank" rel="noopener">${rotulo}</a>` : '');
  return `<div class="ass-faixa pl-fx${ass.emCarencia || renovarLogo ? ' alerta' : ' discreta'}" role="status">
    <span class="pl-fx-ic" aria-hidden="true">${icone}</span>
    <span class="pl-fx-txt"><strong>${titulo}</strong><small>${sub}</small>${barra}</span>
    ${botao}
  </div>`;
}

// Tela de bloqueio: mostra os números reais do período para convencer o dono a assinar
export async function telaBloqueio(ass, ehDono) {
  const root = document.getElementById('app-root');
  if (!ehDono) {
    root.innerHTML = `<div class="pl-tela"><div class="pl-hero"><span class="pl-hero-ic" aria-hidden="true">🔒</span><div><h2>Acesso pausado</h2><p>O painel desta loja está pausado. Fale com o dono da loja.</p></div></div></div>`;
    return;
  }
  root.innerHTML = '<div class="card"><p>Carregando...</p></div>';
  const cfg = await configSaas();
  const fim = ass.fim || Date.now();
  let qtd = 0, totalCentavos = 0;
  try {
    const snap = await getDocs(query(collection(db, 'lojas', AppState.lojaId, 'pedidos'), where('criadoEm', '>=', new Date(fim - 7 * DIA_MS))));
    snap.docs.forEach(d => {
      const p = d.data();
      if (p.status === 'cancelado' || p.status === 'ocorrencia') return;
      qtd++;
      totalCentavos += Number(p.totalCentavos) || 0;
    });
  } catch (err) { console.error(err); }
  const pct = Number(cfg.comissaoMarketplacePct) || 20;
  const economia = Math.round(totalCentavos * pct / 100);
  const titulo = ass.motivo === 'teste_vencido' ? 'Seu teste grátis terminou' : ass.motivo === 'pagamento_vencido' ? 'Sua assinatura venceu' : 'Sua loja está pausada';
  const planos = [
    { id: 'essencial', ic: '🛵', frase: 'Para quem está começando' },
    { id: 'pro', ic: '🚀', frase: 'Para quem tem equipe e motoboys' }
  ];
  const itensPlano = (id) => {
    const pro = id === 'pro';
    const lista = pro
      ? [['Tudo do Essencial', true], ...RECURSOS_PLANO.filter(r => !r[1]).map(r => [r[0], true]), [textoLimites('pro'), true]]
      : [...RECURSOS_PLANO.filter(r => r[1]).map(r => [r[0], true]), [textoLimites('essencial'), true], ...RECURSOS_PLANO.filter(r => !r[1]).map(r => [r[0], false])];
    return lista.map(([t, tem]) => `<li class="${tem ? '' : 'nao'}"><b aria-hidden="true">${tem ? '✓' : '✕'}</b><span>${tem ? '' : '<span class="sr-only">Não inclui: </span>'}${t}</span></li>`).join('');
  };
  root.innerHTML = `
    <div class="pl-tela">
      <div class="pl-hero">
        <span class="pl-hero-ic" aria-hidden="true">⏸</span>
        <div><h2>${titulo}</h2><p>O cardápio está pausado para os clientes. Assine e volte a vender <strong>na hora</strong>.</p></div>
        <ul class="pl-garantias"><li>✔ Nada foi apagado</li><li>✔ Pix cai na hora</li><li>✔ Sem fidelidade</li></ul>
      </div>
      <div class="pl-kpis">
        <div><small>Pedidos na última semana</small><strong>${qtd}</strong></div>
        <div><small>Vendido na última semana</small><strong>${formatarCentavos(totalCentavos)}</strong></div>
        <div class="pl-kpi-verde"><small>Você deixou de pagar em comissão de app (${pct}%)</small><strong>${formatarCentavos(economia)}</strong></div>
      </div>
      <div class="pl-planos">
        ${planos.map(p => {
          const nome = nomePlano(p.id);
          const preco = precoPlano(cfg, p.id);
          const link = linkAssinar(cfg, nome);
          const pro = p.id === 'pro';
          const classeBtn = pro ? 'lc-btn' : 'lc-btn lc-btn-cl pl-btn-sec';
          return `
            <div class="pl-plano${pro ? ' pl-plano-pro' : ''}">
              ${pro ? '<span class="pl-selo">⭐ Mais completo</span>' : ''}
              <h3><span aria-hidden="true">${p.ic}</span> ${nome}</h3>
              <div class="pl-preco">${preco ? `${formatarCentavos(preco)}<small>/mês</small>` : 'Consulte'}</div>
              <p class="pl-frase">${p.frase}</p>
              <ul class="pl-itens">${itensPlano(p.id)}</ul>
              ${cfg.pagamentoOnline && preco
                ? `<button class="${classeBtn}" type="button" data-pagar-assinatura="${p.id}">Assinar ${nome} com Pix</button>${link ? `<a class="pl-link" href="${esc(link)}" target="_blank" rel="noopener">Dúvidas? Falar no WhatsApp</a>` : ''}`
                : link ? `<a class="${classeBtn}" href="${esc(link)}" target="_blank" rel="noopener">Quero assinar o ${nome}</a>`
                     : '<p class="gc-dica">Fale com o suporte para assinar.</p>'}
            </div>`;
        }).join('')}
      </div>
    </div>`;
}

// ---- 🎛 Chaves por loja (o Master liga/desliga em loja.recursos). Mesas sem chave = regra do Pro ----
export const recursoLoja = (chave) => recursoLiberado(AppState.lojaDados, chave);
const desligadoPeloSuporte = (chave) => Boolean(AppState.lojaDados && AppState.lojaDados.recursos && AppState.lojaDados.recursos[chave] === 'off');
export const cadeadoRecurso = (chave, texto) => (recursoLoja(chave) ? texto : `${texto} 🔒`);
// Devolve true se a loja pode usar; se não, mostra o aviso (Pro ou "não liberado") e devolve false
export function exigirRecurso(chave, nome) {
  if (recursoLoja(chave)) return true;
  if (desligadoPeloSuporte(chave)) avisoRecursoDesligado(nome); else avisoPro(nome);
  return false;
}
export async function avisoRecursoDesligado(nome) {
  document.querySelectorAll('.pro-aviso').forEach(e => e.remove());
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay lc-overlay pro-aviso';
  overlay.innerHTML = `<div class="lc-janela pro-janela" role="dialog" aria-modal="true" aria-labelledby="pl-rec-tit">
    <div class="lc-cab">
      <span class="lc-ic" aria-hidden="true">🔒</span>
      <div><h3 id="pl-rec-tit">${esc(nome || 'Este recurso')}</h3><small>Não está liberado para a sua loja</small></div>
      <button class="lc-x" type="button" data-fechar-x aria-label="Fechar">✕</button>
    </div>
    <p class="pl-info">ℹ️ <span>Este recurso não está liberado para a sua loja. Fale com o suporte para liberar.</span></p>
    <div data-acoes class="pl-acoes"></div>
    <button class="pl-agora-nao" type="button" data-fechar>Fechar</button>
  </div>`;
  document.body.appendChild(overlay);
  const fechar = () => overlay.remove();
  overlay.querySelectorAll('[data-fechar], [data-fechar-x]').forEach(b => { b.onclick = fechar; });
  overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
  overlay.onclick = (e) => { if (e.target === overlay) fechar(); };
  const numero = String((await configSaas()).whatsappSuporte || '').replace(/\D/g, '');
  if (numero) {
    const texto = `Olá! Quero liberar "${nome}" na loja "${AppState.lojaDados.nome}" (${window.location.origin}/${AppState.slug}).`;
    overlay.querySelector('[data-acoes]').insertAdjacentHTML('beforeend', `<a class="lc-btn" href="https://wa.me/${numero.startsWith('55') ? numero : '55' + numero}?text=${encodeURIComponent(texto)}" target="_blank" rel="noopener">💬 Falar com o suporte</a>`);
  }
}

// ---- Recursos do plano Pro: no Essencial aparece um cadeado e esta janela ----
export const lojaTemPro = () => temPro(AppState.lojaDados);
export const cadeadoPro = (texto) => (lojaTemPro() ? texto : `${texto} 🔒`);
// Devolve true se a loja pode usar; se não, mostra o aviso e devolve false
export function exigirPro(recurso) {
  if (lojaTemPro()) return true;
  avisoPro(recurso);
  return false;
}
export async function avisoPro(recurso) {
  document.querySelectorAll('.pro-aviso').forEach(e => e.remove());
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay lc-overlay pro-aviso';
  const E = LIMITES_PLANO.essencial, P = LIMITES_PLANO.pro;
  const linhas = [
    ...RECURSOS_PLANO.filter(r => !r[1]).map(r => [r[0], false, true]),
    ['Funcionários', E.equipe, P.equipe], ['Motoboys', E.motoboys, P.motoboys], ['Caixas', E.caixas, P.caixas]
  ];
  const cel = (v) => (v === true ? '<em class="sim">✓<span class="sr-only"> sim</span></em>' : v === false ? '<em class="nao">✕<span class="sr-only"> não</span></em>' : `<em>${v}</em>`);
  overlay.innerHTML = `<div class="lc-janela pro-janela" role="dialog" aria-modal="true" aria-labelledby="pl-pro-tit">
    <div class="lc-cab">
      <span class="lc-ic" aria-hidden="true">🔒</span>
      <div><h3 id="pl-pro-tit">${esc(recurso || 'Este recurso')} é do plano Pro</h3><small>Sua loja está no Essencial</small></div>
      <button class="lc-x" type="button" data-fechar-x aria-label="Fechar">✕</button>
    </div>
    <table class="pl-cmp">
      <thead><tr><th scope="col">O que você ganha</th><th scope="col">Essencial</th><th scope="col">Pro</th></tr></thead>
      <tbody>${linhas.map(([t, e, p], i) => `<tr${i === 0 ? ' class="dest"' : ''}><th scope="row">${t}</th><td>${cel(e)}</td><td class="pro">${cel(p)}</td></tr>`).join('')}</tbody>
    </table>
    <div data-acoes class="pl-acoes"></div>
    <button class="pl-agora-nao" type="button" data-fechar>Agora não</button>
  </div>`;
  document.body.appendChild(overlay);
  const fechar = () => overlay.remove();
  overlay.querySelectorAll('[data-fechar], [data-fechar-x]').forEach(b => { b.onclick = fechar; });
  overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
  overlay.onclick = (e) => { if (e.target === overlay) fechar(); };
  const cfg = await configSaas();
  const acoes = overlay.querySelector('[data-acoes]');
  const link = linkAssinar(cfg, 'Pro');
  const souDono = AppState.papelLoja === 'dono';
  if (souDono && cfg.pagamentoOnline && cfg.precoProCentavos) {
    const b = document.createElement('button');
    b.className = 'lc-btn'; b.type = 'button';
    b.textContent = `Mudar para o Pro · ${formatarCentavos(cfg.precoProCentavos)}/mês`;
    b.onclick = () => { fechar(); abrirPagamentoAssinatura('pro'); };
    acoes.appendChild(b);
  }
  if (link) acoes.insertAdjacentHTML('beforeend', `<a class="${acoes.children.length ? 'lc-btn lc-btn-cl' : 'lc-btn'}" href="${esc(link)}" target="_blank" rel="noopener">💬 Falar com o suporte</a>`);
  if (!souDono) acoes.insertAdjacentHTML('beforeend', '<p class="pl-info">ℹ️ <span>Peça ao dono da loja para mudar o plano.</span></p>');
}
