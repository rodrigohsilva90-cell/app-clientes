// ============================================================
// ABA "🛠️ SUPORTE" (barra de baixo, entre Financeiro e Ajustes)
// Junta tudo que é de suporte num lugar só:
// - números do suporte (abertos, últimos 30 dias, tempo médio, pesquisas pendentes)
// - atendimentos abertos (fechar / histórico)
// - buscar cliente → abrir atendimento, ver histórico, scripts de ajuda
// - ferramentas: pesquisa pós-suporte, clientes por app, relatório com IA (Master),
//   notificações e portal do assinante (atalhos para Ajustes)
// - últimos atendimentos fechados
// Não grava nada: só chama as telas que já existem (clients.js, survey.js, app-groups.js,
// support-report.js, push.js).
// ============================================================
(function () {
  'use strict';

  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dayNum = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : null; };
  const todayStr = () => (typeof safeGetTodayLocal === 'function' ? safeGetTodayLocal() : new Date().toISOString().slice(0, 10));
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function allClients() { try { return Array.isArray(clients) ? clients : []; } catch (e) { return []; } }
  function isMasterOwn() {
    const u = window.currentUser;
    return !!(u && u.email && window.MASTER_ADMIN_EMAIL && u.email.toLowerCase() === window.MASTER_ADMIN_EMAIL.toLowerCase() && window.activeOwnerId === u.uid);
  }
  function horasDesde(iso) { const t = Date.parse(iso); return isFinite(t) ? Math.max(0, Math.round((Date.now() - t) / 3600000)) : null; }
  function tempo(h) { return h == null ? '' : (h < 1 ? 'há poucos minutos' : h < 24 ? `há ${h}h` : `há ${Math.round(h / 24)} dia${Math.round(h / 24) > 1 ? 's' : ''}`); }
  function dur(h) { return h == null || !isFinite(h) ? '' : (h < 1 ? Math.round(h * 60) + ' min' : (h < 48 ? (Math.round(h * 10) / 10).toString().replace('.', ',') + ' h' : Math.round(h / 24) + ' dias')); }
  function ddmm(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? `${m[3]}/${m[2]}` : ''; }

  let busca = '';
  let filtroAtv = 'atencao';

  function dados() {
    const hoje = dayNum(todayStr());
    const ativos = allClients().filter(c => c && !c.isDeleted);
    const reinc = (c) => (Array.isArray(c.supportHistory) ? c.supportHistory : []).filter(h => h && dayNum(h.date) != null && hoje - dayNum(h.date) <= 30).length;
    const abertos = ativos.filter(c => c.supportOpenAt && !c.isArchived).map(c => ({ c, h: horasDesde(c.supportOpenAt), r: reinc(c) })).sort((a, b) => (b.h || 0) - (a.h || 0));
    const fechados = [];
    ativos.forEach(c => (Array.isArray(c.supportHistory) ? c.supportHistory : []).forEach(h => { if (h && dayNum(h.date) != null) fechados.push({ c, h }); }));
    fechados.sort((a, b) => String(b.h.closedAt || b.h.date + ' ' + (b.h.time || '')).localeCompare(String(a.h.closedAt || a.h.date + ' ' + (a.h.time || ''))));
    const ult30 = fechados.filter(x => hoje - dayNum(x.h.date) <= 30);
    const horas = ult30.map(x => x.h.durationHours).filter(v => v != null && isFinite(v));
    const media = horas.length ? horas.reduce((a, b) => a + b, 0) / horas.length : null;
    const pesquisas = typeof window.getSurveyPendingCount === 'function' ? window.getSurveyPendingCount() : 0;
    return { abertos, fechados, ult30, media, pesquisas };
  }

  function sec(titulo, inner, dica) {
    return `<section class="settings-card" style="margin-bottom:10px;"><h3 style="margin:0 0 6px;">${titulo}</h3>${dica ? `<p class="settings-card-desc" style="margin-top:0;">${dica}</p>` : ''}${inner}</section>`;
  }
  const btn = (attrs, txt, cor) => `<button type="button" ${attrs} class="btn-tool" style="background:${cor}; padding:6px 9px; font-size:0.72rem; font-weight:700; white-space:nowrap;">${txt}</button>`;

  function resultadosBusca() {
    const q = norm(busca).trim();
    if (q.length < 2) return '<p class="settings-card-desc" style="margin:6px 0 0;">Digite pelo menos 2 letras do nome, usuário ou telefone.</p>';
    const qd = q.replace(/\D/g, '');
    const achados = allClients().filter(c => c && !c.isDeleted && (
      norm(c.name).includes(q) || norm(c.username).includes(q) || (qd.length >= 4 && String(c.phone || '').replace(/\D/g, '').includes(qd))
    )).slice(0, 8);
    if (!achados.length) return '<p class="settings-card-desc" style="margin:6px 0 0;">Nenhum cliente encontrado.</p>';
    return achados.map(c => {
      const n = Array.isArray(c.supportHistory) ? c.supportHistory.length : 0;
      return `<div style="border:1px solid var(--border); border-radius:10px; padding:8px 10px; margin-top:6px;">
        <div style="font-size:0.84rem;"><b>${esc(c.name || c.username)}</b>${c.isArchived ? ' <small style="color:var(--text-muted)">(arquivado)</small>' : ''}
          <span style="display:block; font-size:0.7rem; color:var(--text-muted);">${esc(c.macApp || 'app não informado')} · ${esc(c.assignedServer || 'sem servidor')} · ${n} atendimento${n === 1 ? '' : 's'}${c.supportOpenAt ? ' · ⏳ aberto' : ''}</span></div>
        <div style="display:flex; gap:5px; flex-wrap:wrap; margin-top:6px;">
          ${c.supportOpenAt ? btn(`data-sh-fechar="${esc(c.id)}"`, '✅ Fechar atendimento', '#16a34a') : btn(`data-sh-abrir="${esc(c.id)}"`, '🤝 Abrir atendimento', '#0d9488')}
          ${btn(`data-sh-hist="${esc(c.id)}"`, '🕘 Histórico', '#475569')}
          ${btn(`data-sh-receita="${esc(c.id)}"`, '📋 Enviar receita', '#2563eb')}
          ${btn(`data-sh-reserva="${esc(c.id)}"`, '🔁 DNS alternativo', '#0891b2')}
          ${btn(`data-sh-vercliente="${esc(c.id)}"`, '👁 Ver como cliente', '#64748b')}
          ${btn(`data-sh-scripts="${esc(c.id)}"`, '📚 Scripts de ajuda', '#7c3aed')}
        </div>
      </div>`;
    }).join('');
  }

  window.renderSupportHub = function () {
    const box = document.getElementById('supportHubBody');
    if (!box) return;
    const d = dados();
    let h = '';

    h += `<div class="ai-kpis" style="margin-bottom:10px;">
      <div><b style="color:${d.abertos.length ? '#dc2626' : 'inherit'}">${d.abertos.length}</b><span>abertos agora</span></div>
      <div><b>${d.ult30.length}</b><span>atendimentos em 30 dias</span></div>
      <div><b>${d.media == null ? '—' : dur(d.media)}</b><span>tempo médio p/ resolver</span></div>
      <div><b style="color:${d.pesquisas ? '#7c3aed' : 'inherit'}">${d.pesquisas}</b><span>pesquisas p/ enviar</span></div>
    </div>`;

    // Abertos
    h += sec(`⏳ Atendimentos abertos (${d.abertos.length})`, d.abertos.length ? d.abertos.map(({ c, h: hr, r }) => `
      <div style="display:flex; gap:8px; align-items:center; border:1px solid ${hr >= 24 ? '#fca5a5' : 'var(--border)'}; border-radius:10px; padding:8px 10px; margin-bottom:6px;">
        <span style="flex:1; min-width:0; font-size:0.82rem;"><b>${esc(c.name || c.username)}</b>${r >= 2 ? ` <span style="font-size:0.66rem; background:#fef3c7; color:#92400e; padding:1px 6px; border-radius:99px;">🔁 ${r}º em 30 dias</span>` : ''}
          <span style="display:block; font-size:0.7rem; color:${hr >= 24 ? '#b91c1c' : 'var(--text-muted)'};">${esc(c.supportOpenReason || 'Atendimento')} · aberto ${tempo(hr)}${c.supportOpenNotes ? ' · ' + esc(String(c.supportOpenNotes).slice(0, 60)) : ''}</span></span>
        ${btn(`data-sh-receita="${esc(c.id)}"`, '📋', '#2563eb')}
        ${btn(`data-sh-fechar="${esc(c.id)}"`, '✅ Fechar', '#16a34a')}
      </div>`).join('') : '<p class="settings-card-desc" style="margin:0;">Nenhum atendimento aberto. 🎉</p>',
      d.abertos.some(x => x.h >= 24) ? 'Os de borda vermelha estão abertos há mais de 24 horas. 📋 manda uma receita.' : (d.abertos.length ? '📋 manda uma receita de suporte para o cliente.' : ''));

    // Buscar cliente
    h += sec('🔎 Atender um cliente', `<input type="search" id="shBusca" value="${esc(busca)}" placeholder="Nome, usuário ou telefone" autocomplete="off" style="width:100%; box-sizing:border-box; padding:9px 10px; border-radius:8px; border:1px solid var(--border); font:inherit; font-size:0.85rem;"><div id="shResultados">${resultadosBusca()}</div>`,
      'Abra ou feche um atendimento, veja o histórico ou use os scripts prontos.');

    // Ferramentas
    const ferr = [
      ['data-sh-tool="receitas"', '📋 Receitas de suporte', '#16a34a', 'Passo a passo que você cadastra e manda com 1 toque (geral e por aplicativo).'],
      ['data-sh-tool="aviso"', '📣 Avisar clientes de um servidor', '#dc2626', 'Trocou o DNS? Avise os clientes do servidor em lotes de 15.'],
      ['data-sh-tool="pesquisa"', `⭐ Pesquisa pós-suporte${d.pesquisas ? ` (${d.pesquisas})` : ''}`, '#7c3aed', 'Pergunte como está o app 7 dias depois do atendimento.'],
      ['data-sh-tool="apps"', '📺 Clientes por aplicativo', '#2563eb', 'Veja quem usa cada app e mande "está tudo bem?".'],
      isMasterOwn() ? ['data-sh-tool="relatorio"', '🤖 Relatório de suportes com IA', '#0d9488', 'Causas, padrões e roteiros prontos.'] : null,
      ['data-sh-tool="notificacoes"', '🔔 Notificações no celular', '#475569', 'Aviso quando um cliente pede ajuda ou troca o aparelho no portal.'],
      ['data-sh-tool="portal"', '🌐 Portal do assinante', '#475569', 'Ajuda com IA, troca de app/MAC e o que o cliente vê.'],
    ].filter(Boolean);
    h += sec('🧰 Ferramentas de suporte', ferr.map(([a, t, cor, dica]) => `
      <button type="button" ${a} style="display:block; width:100%; text-align:left; background:var(--surface-alt); border:1px solid var(--border); border-left:4px solid ${cor}; border-radius:10px; padding:9px 11px; margin-bottom:6px; cursor:pointer; color:var(--text-main);">
        <b style="font-size:0.84rem;">${t}</b><span style="display:block; font-size:0.72rem; color:var(--text-muted); margin-top:2px;">${dica}</span>
      </button>`).join(''));

    // Atividades da ajuda guiada no portal (portalSupportLog) — últimos 7 dias
    const quando = (x) => { const t = x && x.toDate ? x.toDate().getTime() : Date.parse(x); return isFinite(t) ? t : 0; };
    const sessoes = allClients().filter(c => c && !c.isDeleted && Array.isArray(c.portalSupportLog) && c.portalSupportLog.length).map(c => {
      const log = c.portalSupportLog.slice().sort((a, b) => quando(a.at) - quando(b.at));
      const ult = log[log.length - 1];
      return { c, ult, t: quando(ult.at), log };
    }).filter(x => Date.now() - x.t <= 7 * 86400000).sort((a, b) => b.t - a.t);
    const COR = { resolveu: ['#16a34a', 'resolveu sozinho'], whatsapp: ['#dc2626', 'pediu WhatsApp'], copiou: ['#d97706', 'copiou e não confirmou'], abriu: ['#d97706', 'abriu e não confirmou'] };
    const SINT_TXT = { lista: 'canais não abrem', travando: 'travando', licenca: 'licença do app', troca: 'trocou de TV/app', pagamento: 'assinatura vencida' };
    const filtradas = filtroAtv === 'atencao' ? sessoes.filter(x => x.ult.evento !== 'resolveu') : sessoes;
    const horaBr = (t) => new Date(t).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const filtroHtml = sessoes.length ? `<div style="display:flex; gap:6px; margin-bottom:8px;">${[['atencao', `Atenção (${sessoes.filter(x => x.ult.evento !== 'resolveu').length})`], ['todos', `Todos (${sessoes.length})`]].map(([k, t]) => `<button type="button" data-sh-filtro="${k}" class="btn-tool" style="flex:1; padding:5px; font-size:0.72rem; font-weight:700; background:${filtroAtv === k ? '#2563eb' : 'var(--surface-alt)'}; color:${filtroAtv === k ? '#fff' : 'var(--text-main)'}; border:1px solid var(--border);">${t}</button>`).join('')}</div>` : '';
    h += sec('📲 Atividades recentes no portal', !sessoes.length ? '' : filtroHtml + (filtradas.length ? '' : '<p class="settings-card-desc" style="margin:0;">Ninguém precisando de atenção agora. 🎉</p>'), null).replace('</section>', '');
    h += (sessoes.length ? filtradas : []).slice(0, 15).map(({ c, ult, t }) => {
      const [cor, txt] = COR[ult.evento] || COR.abriu;
      const h2 = Math.max(0, Math.round((Date.now() - t) / 3600000));
      return `<div style="display:flex; gap:8px; align-items:center; border:1px solid var(--border); border-left:4px solid ${cor}; border-radius:10px; padding:7px 10px; margin-bottom:6px;">
        <span style="flex:1; min-width:0; font-size:0.8rem;"><b>${esc(c.name || c.username)}</b>
          <span style="display:block; font-size:0.7rem; color:${cor};">${txt}${SINT_TXT[ult.sintoma] ? ' · ' + SINT_TXT[ult.sintoma] : ''}${ult.appEscolhido ? ' · usa ' + esc(ult.appEscolhido) : ''}${ult.receita ? ' · ' + esc(ult.receita) : ''}${ult.detalhe === 'alternativo' ? ' · testou o alternativo' : ''} · ${horaBr(t)}</span></span>
        ${ult.evento === 'whatsapp' ? (c.supportOpenAt ? btn(`data-sh-fechar="${esc(c.id)}"`, 'Ver atendimento aberto', '#475569') : btn(`data-sh-portal-abrir="${esc(c.id)}"`, '🤝 Abrir atendimento', '#dc2626')) : ''}
        ${ult.evento !== 'resolveu' && ult.evento !== 'whatsapp' && c.phone ? btn(`data-sh-chamar="${esc(c.id)}"`, '💬 Chamar', '#16a34a') : ''}
      </div>`;
    }).join('') + (sessoes.length ? '<p class="settings-card-desc" style="margin:6px 0 0;">Últimos 7 dias, horário de Brasília. Verde = resolveu · amarelo = parou no meio · vermelho = pediu WhatsApp.</p></section>' : '');
    if (!sessoes.length) h += sec('📲 Atividades recentes no portal', '<p class="settings-card-desc" style="margin:0;">🚧 Em construção: aparece aqui quando um cliente usar o botão "🛠️ Ajuda e atualização do app" no portal.</p>');

    // Termômetro de eficácia por receita (30 dias): resolveu x pediu WhatsApp
    const porReceita = new Map();
    allClients().forEach(c => (Array.isArray(c && c.portalSupportLog) ? c.portalSupportLog : []).forEach(e => {
      if (!e || !e.receita || Date.now() - quando(e.at) > 30 * 86400000) return;
      const o = porReceita.get(e.receita) || { ok: 0, wa: 0, acessos: 0 }; o.acessos++;
      if (e.evento === 'resolveu') o.ok++; else if (e.evento === 'whatsapp') o.wa++;
      porReceita.set(e.receita, o);
    }));
    const termo = [...porReceita.entries()].filter(([, o]) => o.ok + o.wa > 0).map(([r, o]) => ({ r, ...o, taxa: o.ok / (o.ok + o.wa) })).sort((a, b) => a.taxa - b.taxa);
    h += sec('🌡️ Termômetro das receitas', termo.length ? termo.map(x => `
      <div style="display:flex; justify-content:space-between; gap:8px; font-size:0.8rem; padding:6px 0; border-bottom:1px solid var(--border);">
        <span style="min-width:0;">${x.taxa < 0.5 ? '⚠️ ' : ''}<b>${esc(x.r)}</b><span style="display:block; font-size:0.7rem; color:var(--text-muted);">👆 ${x.acessos} registros · ✅ ${x.ok} resolveram · 🆘 ${x.wa} pediram WhatsApp</span></span>
        <b style="color:${x.taxa < 0.5 ? '#d97706' : '#16a34a'}; white-space:nowrap;">${Math.round(x.taxa * 100)}%</b>
      </div>`).join('') : '<p class="settings-card-desc" style="margin:0;">🚧 Em construção: mostra quanto cada receita resolve sozinha, assim que os clientes começarem a usar a ajuda do portal.</p>',
      termo.some(x => x.taxa < 0.5) ? '⚠️ Receita abaixo de 50% de resolução: vale revisar o passo a passo.' : 'Últimos 30 dias.');

    // Últimos fechados
    const ult = d.fechados.slice(0, 10);
    h += sec('🕘 Últimos atendimentos fechados', ult.length ? ult.map(({ c, h: t }) => `
      <button type="button" data-sh-hist="${esc(c.id)}" style="display:block; width:100%; text-align:left; background:transparent; border:none; border-bottom:1px solid var(--border); padding:7px 2px; cursor:pointer; color:var(--text-main);">
        <span style="font-size:0.8rem;"><b>${esc(c.name || c.username)}</b> · ${esc(t.reason || 'Atendimento')}</span>
        <span style="display:block; font-size:0.7rem; color:var(--text-muted);">${ddmm(t.date)}${t.durationHours != null ? ' · resolvido em ' + dur(t.durationHours) : ''}${t.notes ? ' · ' + esc(String(t.notes).slice(0, 70)) : ''}</span>
      </button>`).join('') : '<p class="settings-card-desc" style="margin:0;">Nenhum atendimento fechado ainda.</p>', 'Toque para ver o histórico completo do cliente.');

    box.innerHTML = h;
    const inp = box.querySelector('#shBusca');
    inp.addEventListener('input', () => { busca = inp.value; const r = box.querySelector('#shResultados'); if (r) r.innerHTML = resultadosBusca(); });
    atualizarBadge(d.abertos.length);
  };

  // Cliques (delegados: funcionam também nos resultados da busca, que são redesenhados)
  document.addEventListener('click', function (ev) {
    const t = ev.target.closest && ev.target.closest('#supportHubBody [data-sh-abrir], #supportHubBody [data-sh-fechar], #supportHubBody [data-sh-hist], #supportHubBody [data-sh-scripts], #supportHubBody [data-sh-tool], #supportHubBody [data-sh-receita], #supportHubBody [data-sh-chamar], #supportHubBody [data-sh-reserva], #supportHubBody [data-sh-portal-abrir], #supportHubBody [data-sh-filtro], #supportHubBody [data-sh-vercliente]');
    if (!t) return;
    const id = t.getAttribute('data-sh-abrir') || t.getAttribute('data-sh-fechar') || t.getAttribute('data-sh-hist') || t.getAttribute('data-sh-scripts') || t.getAttribute('data-sh-receita');
    if (t.hasAttribute('data-sh-receita') && window.openSendPlaybook) return window.openSendPlaybook(id);
    if (t.hasAttribute('data-sh-filtro')) { filtroAtv = t.getAttribute('data-sh-filtro'); return window.renderSupportHub(); }
    // Pré-visualização do portal do cliente: &teste=1 não registra log nem notificação (o link enviado ao cliente nunca leva isso)
    if (t.hasAttribute('data-sh-vercliente')) {
      const c = allClients().find(x => x.id === t.getAttribute('data-sh-vercliente'));
      if (!c) return;
      const aba = window.open('about:blank', '_blank');
      const abrir = (l) => { if (!l) { if (aba) aba.close(); return alert('Este cliente está com o portal desativado.'); } const u = l + (l.includes('?') ? '&' : '?') + 'teste=1&a=1'; if (aba) aba.location.href = u; else window.open(u, '_blank'); };
      if (typeof window.portalLinkFor === 'function' && window.portalLinkFor(c)) abrir(window.portalLinkFor(c));
      else if (window.ensurePortalLink) window.ensurePortalLink(c).then(abrir).catch(() => abrir(''));
      return;
    }
    if (t.hasAttribute('data-sh-reserva') && window.sendReserveDns) return window.sendReserveDns(t.getAttribute('data-sh-reserva'));
    // Cliente pediu WhatsApp pelo portal: abre atendimento já com o motivo (nunca por cima de um aberto)
    if (t.hasAttribute('data-sh-portal-abrir')) {
      const c = allClients().find(x => x.id === t.getAttribute('data-sh-portal-abrir'));
      if (!c) return;
      if (c.supportOpenAt) return window.openSupportCloseModal && window.openSupportCloseModal(c.id);
      const ult = (c.portalSupportLog || []).slice(-1)[0] || {};
      if (window.openSupportReasonModal) window.openSupportReasonModal(c.id);
      setTimeout(() => {
        const sel = document.getElementById('supportReasonSelect');
        const motivo = { lista: 'Configuração de DNS', travando: 'Travamentos / Canais', licenca: 'Troca / Instalação de App' }[ult.sintoma] || 'Travamentos / Canais';
        if (sel) sel.value = motivo;
        const obs = document.getElementById('supportCustomReason');
        if (obs && !obs.value) obs.value = `Pediu ajuda pelo portal${ult.receita ? ' (' + ult.receita + ')' : ''}${ult.detalhe === 'alternativo' ? ', já testou o DNS alternativo' : ''}.`;
      }, 50);
      return;
    }
    if (t.hasAttribute('data-sh-chamar')) {
      const c = allClients().find(x => x.id === t.getAttribute('data-sh-chamar'));
      if (c && typeof openWhatsAppDirect === 'function') {
        const ult = (c.portalSupportLog || []).slice(-1)[0] || {};
        openWhatsAppDirect(c.phone, `Olá, ${String(c.name || '').split(' ')[0]}! Vi que você usou a ajuda do ${c.macApp || 'aplicativo'} no portal${ult.receita ? ` (${ult.receita})` : ''}. Conseguiu resolver? Se quiser, te ajudo por aqui. 😊`);
      }
      return;
    }
    if (t.hasAttribute('data-sh-abrir') && window.openSupportReasonModal) return window.openSupportReasonModal(id);
    if (t.hasAttribute('data-sh-fechar') && window.openSupportCloseModal) return window.openSupportCloseModal(id);
    if (t.hasAttribute('data-sh-hist') && window.openSupportHistoryModal) return window.openSupportHistoryModal(id);
    if (t.hasAttribute('data-sh-scripts') && window.openSupportScriptsModal) return window.openSupportScriptsModal(id);
    const tool = t.getAttribute('data-sh-tool');
    if (tool === 'receitas' && window.openPlaybooks) return window.openPlaybooks();
    if (tool === 'aviso' && window.openServerNotice) return window.openServerNotice();
    if (tool === 'pesquisa' && window.openSurveys) return window.openSurveys();
    if (tool === 'apps' && window.openAppGroups) return window.openAppGroups();
    if (tool === 'relatorio' && window.openSupportReport) return window.openSupportReport();
    if (tool === 'notificacoes' || tool === 'portal') {
      if (window.switchAppTab) window.switchAppTab('settings');
      setTimeout(() => {
        const alvo = tool === 'notificacoes' ? document.getElementById('pushCard') : document.getElementById('portal_showUser');
        const card = alvo && (alvo.closest('section, details') || alvo);
        if (card) { if (card.tagName === 'DETAILS') card.open = true; card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      }, 250);
    }
  });

  // Contador vermelho na aba (atendimentos abertos)
  function atualizarBadge(n) {
    const b = document.getElementById('tabNavSupport');
    if (!b) return;
    let s = b.querySelector('.nav-badge');
    if (!n) { if (s) s.remove(); return; }
    if (!s) { s = document.createElement('span'); s.className = 'nav-badge'; s.style.cssText = 'display:inline-block; min-width:16px; padding:0 4px; margin-left:3px; border-radius:99px; background:#dc2626; color:#fff; font-size:0.62rem; line-height:16px; vertical-align:1px;'; b.appendChild(s); }
    s.textContent = n > 99 ? '99+' : String(n);
  }

  // Mantém a aba e o contador em dia quando os clientes mudam (sem redesenhar enquanto digita a busca)
  let assinatura = '';
  setInterval(function () {
    const lista = allClients();
    const abertos = lista.filter(c => c && c.supportOpenAt && !c.isArchived && !c.isDeleted).length;
    const sig = lista.length + '|' + abertos + '|' + lista.reduce((n, c) => n + (Array.isArray(c && c.supportHistory) ? c.supportHistory.length : 0), 0) + '|' + lista.reduce((n, c) => n + (c && c.lastSurveyFor ? 1 : 0), 0) + '|' + lista.reduce((n, c) => n + (Array.isArray(c && c.portalSupportLog) ? c.portalSupportLog.length : 0), 0);
    atualizarBadge(abertos);
    if (sig === assinatura) return;
    assinatura = sig;
    const aba = document.getElementById('tabContentSupport');
    const digitando = document.activeElement && document.activeElement.id === 'shBusca';
    if (aba && aba.style.display !== 'none' && !digitando) window.renderSupportHub();
  }, 2000);
})();
