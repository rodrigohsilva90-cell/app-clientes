// ============================================================
// PESQUISA PÓS-SUPORTE (menu rápido → ⭐, e pela notificação das 8h)
// - 7 dias depois que um atendimento foi FECHADO, o cliente entra na lista "Para enviar".
//   Janela: atendimento fechado entre 7 e 30 dias atrás, sem outro atendimento aberto agora,
//   cliente ativo e com telefone. Cada atendimento recebe uma pesquisa só (campo lastSurveyFor).
// - A pergunta vai pelo WhatsApp (fila de envio, um toque por cliente) e o cliente responde
//   com um número de 1 a 5 na própria conversa.
// - Aba "Anotar respostas": você registra a nota que o cliente mandou (surveyHistory).
//   Nota 1 ou 2 sugere abrir um atendimento.
// A MESMA regra de quem entra na lista está no Worker gestaopro-portal (resumo das 8h):
// se mudar aqui, mude lá também (função pesquisaPendente).
// ============================================================
(function () {
  'use strict';

  const MSG_KEY = 'survey_msg_v1';
  const DEFAULT_MSG = 'Olá, {nome}! Tudo bem? 😊\nHá alguns dias resolvemos o seu atendimento ({motivo}). Como está o aplicativo desde então?\n\nResponda só com um número:\n5 - Ótimo, tudo funcionando\n4 - Bom\n3 - Às vezes trava\n2 - Trava bastante\n1 - Não está funcionando\n\nSua resposta me ajuda a melhorar o serviço!';
  const NOTAS = { 5: 'Ótimo', 4: 'Bom', 3: 'Às vezes trava', 2: 'Trava bastante', 1: 'Não funciona' };
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dayNum = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : null; };
  const todayStr = () => (typeof safeGetTodayLocal === 'function' ? safeGetTodayLocal() : new Date().toISOString().slice(0, 10));
  const todayNum = () => dayNum(todayStr());
  const fs = () => ((typeof db !== 'undefined') ? db : firebase.firestore());

  function allClients() { try { return Array.isArray(clients) ? clients : []; } catch (e) { return []; } }
  function phoneOk(c) { return String(c.phone || '').replace(/\D/g, '').length >= 8; }

  // Último atendimento fechado e a chave que o identifica (igual no Worker)
  function lastTicket(c) {
    const hist = (Array.isArray(c.supportHistory) ? c.supportHistory : []).filter(h => h && dayNum(h.date) != null);
    if (!hist.length) return null;
    const key = (h) => String(h.closedAt || (h.date + ' ' + (h.time || '')));
    const h = hist.slice().sort((a, b) => key(a).localeCompare(key(b)))[hist.length - 1];
    return { h, key: key(h), dias: todayNum() - dayNum(h.date) };
  }

  // Entra na lista "Para enviar"?
  function pesquisaPendente(c) {
    if (!c || c.isArchived || c.isTrial || c.isDeleted || c.supportOpenAt || !phoneOk(c)) return null;
    const t = lastTicket(c);
    if (!t || t.dias < 7 || t.dias > 30) return null;
    if (c.lastSurveyFor === t.key) return null;
    return t;
  }
  function paraEnviar() {
    return allClients().map(c => ({ c, t: pesquisaPendente(c) })).filter(x => x.t).sort((a, b) => b.t.dias - a.t.dias);
  }
  // Pesquisas enviadas nos últimos 14 dias que ainda não têm nota anotada
  function paraAnotar() {
    const hoje = todayNum();
    return allClients().filter(c => {
      if (!c || c.isDeleted || !c.lastSurveyFor || !c.lastSurveyAt) return false;
      const d = dayNum(c.lastSurveyAt);
      if (d == null || hoje - d > 14) return false;
      return !(Array.isArray(c.surveyHistory) ? c.surveyHistory : []).some(s => s && s.for === c.lastSurveyFor);
    }).sort((a, b) => String(b.lastSurveyAt).localeCompare(String(a.lastSurveyAt)));
  }
  window.getSurveyPendingCount = function () { return paraEnviar().length; };

  function preencher(texto, c, t) {
    const primeiro = String(c.name || c.username || '').trim().split(/\s+/)[0] || '';
    const motivo = String((t && t.h && t.h.reason) || 'suporte');
    return String(texto || '').replace(/\{nome\}/gi, primeiro).replace(/\{motivo\}/gi, motivo).replace(/\{app\}/gi, String(c.macApp || 'aplicativo'));
  }

  // ---------- Tela ----------
  let st = null; // { aba: 'enviar' | 'anotar', sel: Set }

  function close() { const m = document.getElementById('surveyModal'); if (m) m.remove(); st = null; }

  function render() {
    const body = document.getElementById('surveyBody');
    if (!body || !st) return;
    const lista = paraEnviar();
    const anotar = paraAnotar();
    let h = `<div style="display:flex; gap:6px; margin-bottom:10px;">
      ${[['enviar', `Para enviar (${lista.length})`], ['anotar', `Anotar respostas (${anotar.length})`]].map(([k, t]) => `<button type="button" data-aba="${k}" class="btn-tool" style="flex:1; padding:7px; font-size:0.76rem; font-weight:700; background:${st.aba === k ? '#7c3aed' : 'var(--surface-alt)'}; color:${st.aba === k ? '#fff' : 'var(--text-main)'}; border:1px solid var(--border);">${t}</button>`).join('')}
    </div>`;

    if (st.aba === 'enviar') {
      h += `<div class="ai-hint" style="margin:0 0 8px;">Clientes cujo último atendimento foi fechado há 7 a 30 dias e ainda não receberam a pesquisa. Quem está com atendimento aberto fica de fora.</div>`;
      if (!lista.length) {
        h += `<div class="ai-box">Nenhuma pesquisa para enviar agora. 🎉</div>`;
      } else {
        const marcados = lista.filter(x => st.sel.has(x.c.id));
        h += `<div style="display:flex; justify-content:space-between; font-size:0.74rem; margin-bottom:4px;"><span>${marcados.length} selecionado${marcados.length === 1 ? '' : 's'}</span><span><a href="#" id="svTodos">marcar todos</a> · <a href="#" id="svNenhum">nenhum</a></span></div>`;
        h += `<div style="max-height:30vh; overflow-y:auto; border:1px solid var(--border); border-radius:10px; margin-bottom:10px;">` + lista.map(({ c, t }) => `
          <label style="display:flex; gap:8px; align-items:flex-start; padding:8px 10px; border-bottom:1px solid var(--border); font-size:0.8rem;">
            <input type="checkbox" data-cli="${esc(c.id)}" ${st.sel.has(c.id) ? 'checked' : ''} style="margin-top:3px;">
            <span style="flex:1; min-width:0;"><b>${esc(c.name || c.username)}</b>
              <span style="display:block; font-size:0.7rem; color:var(--text-muted);">${esc(t.h.reason || 'Atendimento')} · fechado há ${t.dias} dias${c.macApp ? ' · ' + esc(c.macApp) : ''}</span></span>
          </label>`).join('') + `</div>`;
        const msg = (() => { try { return localStorage.getItem(MSG_KEY) || DEFAULT_MSG; } catch (e) { return DEFAULT_MSG; } })();
        h += `<label for="svMsg" style="font-weight:700; font-size:0.8rem;">Mensagem</label>
          <div class="ai-hint" style="margin:2px 0 4px;">{nome} = primeiro nome · {motivo} = motivo do atendimento · {app} = aplicativo.</div>
          <textarea id="svMsg" rows="8" style="width:100%; box-sizing:border-box; font:inherit; font-size:0.8rem; padding:8px; border-radius:8px; border:1px solid var(--border);">${esc(msg)}</textarea>
          <div style="text-align:right; margin:2px 0 8px;"><a href="#" id="svPadrao" style="font-size:0.72rem;">voltar ao texto padrão</a></div>
          <button type="button" id="svEnviar" class="btn-auth" style="width:100%; background:#16a34a; padding:11px; font-weight:800;" ${marcados.length ? '' : 'disabled'}>💬 Enviar em sequência (${marcados.length})</button>
          <div class="ai-hint" style="margin-top:6px;">Depois que o cliente responder no WhatsApp, anote a nota na aba "Anotar respostas".</div>`;
      }
    } else {
      h += `<div class="ai-hint" style="margin:0 0 8px;">Pesquisas enviadas nos últimos 14 dias. Toque na nota que o cliente respondeu no WhatsApp.</div>`;
      h += anotar.length ? anotar.map(c => `
        <div style="border:1px solid var(--border); border-radius:10px; padding:8px 10px; margin-bottom:6px;">
          <div style="font-size:0.82rem;"><b>${esc(c.name || c.username)}</b> <span style="font-size:0.7rem; color:var(--text-muted);">· enviada em ${esc(String(c.lastSurveyAt).split('-').reverse().slice(0, 2).join('/'))}</span></div>
          <div style="display:flex; gap:4px; margin-top:6px;">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-nota="${n}" data-cli="${esc(c.id)}" title="${NOTAS[n]}" class="btn-tool" style="flex:1; padding:7px 0; font-weight:800; font-size:0.82rem; background:${n <= 2 ? '#dc2626' : n === 3 ? '#d97706' : '#16a34a'};">${n}</button>`).join('')}</div>
        </div>`).join('') : `<div class="ai-box">Nenhuma resposta para anotar.</div>`;
      const ult = allClients().flatMap(c => (Array.isArray(c.surveyHistory) ? c.surveyHistory : []).filter(s => s && dayNum(s.at) != null && todayNum() - dayNum(s.at) <= 90).map(s => s.nota)).filter(n => n >= 1 && n <= 5);
      if (ult.length) h += `<div class="ai-note">⭐ Média das notas nos últimos 90 dias: <b>${(ult.reduce((a, b) => a + b, 0) / ult.length).toFixed(1).replace('.', ',')}</b> (${ult.length} resposta${ult.length > 1 ? 's' : ''}).</div>`;
    }
    body.innerHTML = h;

    body.querySelectorAll('[data-aba]').forEach(b => b.addEventListener('click', () => { st.aba = b.getAttribute('data-aba'); render(); }));
    if (st.aba === 'enviar' && lista.length) {
      body.querySelectorAll('input[data-cli]').forEach(cb => cb.addEventListener('change', () => { const id = cb.getAttribute('data-cli'); if (cb.checked) st.sel.add(id); else st.sel.delete(id); render(); }));
      body.querySelector('#svTodos').addEventListener('click', (e) => { e.preventDefault(); lista.forEach(x => st.sel.add(x.c.id)); render(); });
      body.querySelector('#svNenhum').addEventListener('click', (e) => { e.preventDefault(); st.sel.clear(); render(); });
      const ta = body.querySelector('#svMsg');
      ta.addEventListener('input', () => { try { localStorage.setItem(MSG_KEY, ta.value); } catch (e) {} });
      body.querySelector('#svPadrao').addEventListener('click', (e) => { e.preventDefault(); ta.value = DEFAULT_MSG; try { localStorage.removeItem(MSG_KEY); } catch (er) {} });
      body.querySelector('#svEnviar').addEventListener('click', () => enviar(lista.filter(x => st.sel.has(x.c.id)), ta.value));
    }
    body.querySelectorAll('[data-nota]').forEach(b => b.addEventListener('click', () => anotarNota(b.getAttribute('data-cli'), Number(b.getAttribute('data-nota')))));
  }

  function enviar(itens, texto) {
    if (!itens.length) return;
    if (!String(texto || '').trim()) return alert('Escreva a mensagem antes de enviar.');
    const hoje = todayStr();
    const tickets = new Map(itens.map(x => [x.c.id, x.t]));
    close();
    window.startDailyQueueBilling({
      list: itens.map(x => x.c),
      isDone: (c) => c.lastSurveyFor === (tickets.get(c.id) || {}).key,
      verb: 'Perguntar a',
      doneTitle: 'Pesquisas enviadas',
      emptyMsg: 'Nenhuma pesquisa selecionada.',
      sub: (c) => { const t = tickets.get(c.id); return t ? `${t.h.reason || 'Atendimento'} · fechado há ${t.dias} dias` : ''; },
      send: (c) => {
        const t = tickets.get(c.id);
        openWhatsAppDirect(c.phone, preencher(texto, c, t));
        c.lastSurveyFor = t.key; c.lastSurveyAt = hoje;
        try {
          const p = fs().collection('clients').doc(c.id).update({ lastSurveyFor: t.key, lastSurveyAt: hoje });
          (typeof offlineSafe === 'function' ? offlineSafe(p) : p).catch(() => {});
        } catch (e) {}
      }
    });
  }

  function anotarNota(id, nota) {
    const c = allClients().find(x => x.id === id);
    if (!c || !(nota >= 1 && nota <= 5)) return;
    const entrada = { for: c.lastSurveyFor, at: todayStr(), nota, reason: (lastTicket(c) || { h: {} }).h.reason || '' };
    c.surveyHistory = (Array.isArray(c.surveyHistory) ? c.surveyHistory : []).concat([entrada]);
    try {
      const p = fs().collection('clients').doc(c.id).update({ surveyHistory: firebase.firestore.FieldValue.arrayUnion(entrada), lastSurveyNota: nota });
      (typeof offlineSafe === 'function' ? offlineSafe(p) : p).catch(() => {});
    } catch (e) {}
    render();
    if (nota <= 2) {
      if (confirm(`${c.name || c.username} deu nota ${nota} (${NOTAS[nota]}).\n\nQuer abrir um atendimento agora?`)) {
        close();
        if (typeof window.openSupportReasonModal === 'function') window.openSupportReasonModal(c.id);
      }
    } else if (typeof showToast === 'function') {
      showToast(`Nota ${nota} anotada para ${String(c.name || c.username).split(' ')[0]}.`);
    }
  }

  window.openSurveys = function (aba) {
    if (typeof closeFabMenu === 'function') closeFabMenu();
    const old = document.getElementById('surveyModal'); if (old) old.remove();
    const ov = document.createElement('div');
    ov.id = 'surveyModal'; ov.className = 'modal-backdrop'; ov.style.cssText = 'display:flex; z-index:10060;';
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    ov.innerHTML = `<div class="modal-card" style="max-width:520px; width:100%; max-height:90vh; overflow-y:auto; text-align:left; padding:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <h3 style="margin:0; font-size:1rem;">⭐ Pesquisa pós-suporte</h3>
        <button type="button" id="svClose" aria-label="Fechar" style="border:none; background:transparent; font-size:1.3rem; cursor:pointer; color:var(--text-muted);">✕</button>
      </div>
      <div id="surveyBody"></div></div>`;
    document.body.appendChild(ov);
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
    ov.querySelector('#svClose').addEventListener('click', close);
    st = { aba: aba === 'anotar' ? 'anotar' : 'enviar', sel: new Set(paraEnviar().map(x => x.c.id)) };
    render();
  };

  // exposto para testes
  window.__survey = { lastTicket, pesquisaPendente, paraEnviar, paraAnotar, preencher };
})();
