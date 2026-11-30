// ============================================================
// RECEITAS DE SUPORTE (suporte guiado, sem IA) — Entrega 1
// - Formatador de endereços: {{dns_atual}} sempre com porta (:80 se não houver outra)
//   e {{m3u_atual}} sem :80, no formato de cada servidor (ts = Bit, mpegts = Alpha, m3u8).
// - Receitas cadastradas À MÃO pelo dono em settings/{uid}.supportPlaybooks (até 30):
//   camada 'geral' ou 'app' (por aplicativo, nomes normalizados como em app-groups.js),
//   tipo 'site' (atualiza por site externo), 'no_app' (direto na TV) ou 'geral' (diagnóstico),
//   status 'aprovada' (pode enviar) ou 'rascunho'.
// - Enviar receita a um cliente (1 toque, WhatsApp) e aviso por servidor em lotes de 15
//   (campo lastServerNoticeFor no cliente evita repetir o mesmo aviso).
// - Tags rápidas no fechamento do atendimento (só preenchem o texto "Como foi resolvido?").
// Não mexe em clients.js. Usa: srvList / serverDnsForM3u (app.js/utils.js),
// openWhatsAppDirect, startDailyQueueBilling, portalLinkFor (clients.js).
// ============================================================
(function () {
  'use strict';

  const MAX_RECEITAS = 30;
  const LOTE = 15;
  const FORMATOS = { ts: 'ts (Bit)', mpegts: 'mpegts (Alpha)', m3u8: 'm3u8' };
  const TIPOS = { site: '🌐 Por site do app', no_app: '📺 Direto no app da TV', geral: '🩺 Diagnóstico geral' };
  const SINTOMAS = { lista: '📺 Canais não abrem / erro na lista', travando: '🔄 Travando ou rodando bolinha', licenca: '💳 App pedindo pagamento / código expirado', geral: '🩺 Geral' };
  const sintomaDe = (r) => SINTOMAS[r.sintoma] ? r.sintoma : (r.tipo === 'geral' ? 'travando' : 'lista');
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const normApp = (s) => String(s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  function allClients() { try { return Array.isArray(clients) ? clients : []; } catch (e) { return []; } }
  function servers() { try { return typeof srvList === 'function' ? srvList() : []; } catch (e) { return []; } }
  const fsdb = () => ((typeof db !== 'undefined') ? db : firebase.firestore());
  const ownerId = () => window.activeOwnerId || (window.currentUser && window.currentUser.uid) || '';

  // ---------- Formatador ----------
  // "dominio.com", "http://dominio.com/", " http://dominio.com:80 " → partes do endereço
  function partesEndereco(raw) {
    let s = String(raw || '').trim().replace(/\s+/g, '');
    if (!s) return null;
    if (!/^https?:\/\//i.test(s)) s = 'http://' + s.replace(/^\/+/, '');
    let u;
    try { u = new URL(s); } catch (e) { return null; }
    if (!u.hostname) return null;
    return { proto: u.protocol, host: u.hostname, port: u.port }; // port vazio = padrão (80 no http)
  }
  // {{dns_atual}}: http://DOMINIO:80 (mantém outra porta, ex.: :8080)
  function formatDns(raw) {
    const p = partesEndereco(raw);
    if (!p) return '';
    if (p.proto === 'https:') return `https://${p.host}${p.port ? ':' + p.port : ''}`;
    return `http://${p.host}:${p.port || '80'}`;
  }
  // {{m3u_atual}}: sem :80; vazio se faltar usuário ou senha (não entrega link quebrado)
  function formatM3u(raw, usuario, senha, formato) {
    const p = partesEndereco(raw);
    const u = String(usuario == null ? '' : usuario).trim();
    const s = String(senha == null ? '' : senha).trim();
    if (!p || !u || !s) return '';
    const porta = p.port && !(p.proto === 'http:' && p.port === '80') ? ':' + p.port : '';
    const out = FORMATOS[formato] ? formato : 'ts';
    return `${p.proto}//${p.host}${porta}/get.php?username=${encodeURIComponent(u)}&password=${encodeURIComponent(s)}&type=m3u_plus&output=${out}`;
  }
  window.gpFormatDns = formatDns;
  // Auditor: clientes ativos que não casam com nenhum servidor cadastrado
  function semServidor() { return allClients().filter(c => c && !c.isArchived && !c.isDeleted && !c.isTrial && !serverOf(c)); }
  window.gpClientesSemServidor = () => semServidor().length;
  window.gpFormatM3u = formatM3u;
  // Endereço "limpo" (domínio ou IP, porta opcional, sem anotações tipo "alternativo Vivo")
  function enderecoLimpo(raw) {
    const s = String(raw || '').trim().replace(/\/+$/, '');
    return /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z0-9-]+(:\d{1,5})?$/i.test(s) ? s : '';
  }
  // DNS alternativo = próximo endereço válido e diferente do principal (URLs primeiro, depois IPs)
  function reservaDe(urls, ips, principal) {
    const p = formatDns(principal).toLowerCase();
    for (const v of (urls || []).concat(ips || [])) { const l = enderecoLimpo(v); if (l && formatDns(l) && formatDns(l).toLowerCase() !== p) return l; }
    return '';
  }
  function listasDo(srv) {
    const urls = Array.isArray(srv && srv.dnsUrls) ? srv.dnsUrls : (srv && srv.dnsUrl ? [srv.dnsUrl] : []);
    const ips = Array.isArray(srv && srv.dnsIps) ? srv.dnsIps : (srv && srv.dnsIp ? [srv.dnsIp] : []);
    return { urls, ips };
  }

  function serverOf(c) {
    const l = servers();
    const n = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return l.find(s => c && c.serverId && s.id === c.serverId) || l.find(s => c && s.name === c.assignedServer)
      || (c && c.assignedServer ? l.find(s => n(s.name) === n(c.assignedServer)) : null) || null;
  }
  function dnsBase(srv) { try { return srv ? (window.serverDnsForM3u ? window.serverDnsForM3u(srv) : (srv.dns || '')) : ''; } catch (e) { return ''; } }

  // Valores das etiquetas {{...}} para um cliente
  function valores(c, receita) {
    const srv = serverOf(c);
    const base = dnsBase(srv);
    const l = listasDo(srv);
    const reserva = srv ? reservaDe(l.urls, l.ips, base) : '';
    return {
      dns_reserva: formatDns(reserva),
      m3u_reserva: reserva ? formatM3u(reserva, c.username, c.serverPassword, srv && srv.m3uFormat) : '',
      nome: String(c.name || c.username || '').trim().split(/\s+/)[0] || '',
      app: String(c.macApp || '').trim() || 'aplicativo',
      servidor: srv ? srv.name : (c.assignedServer || ''),
      dns_atual: formatDns(base),
      m3u_atual: formatM3u(base, c.username, c.serverPassword, srv && srv.m3uFormat),
      usuario: String(c.username || '').trim(),
      senha: String(c.serverPassword || '').trim(),
      mac: String(c.macAddress || '').trim(),
      site_app: String((receita && receita.siteUrl) || '').trim(),
      portal: (typeof window.portalLinkFor === 'function' ? window.portalLinkFor(c) : '') || ''
    };
  }
  // Troca as etiquetas. Linha com etiqueta sem valor é removida (e vira aviso para o dono).
  function preencher(texto, v) {
    const faltando = new Set();
    texto = String(texto || '').replace(/(^|[^{])\{(\w+)\}(?!\})/g, '$1{{$2}}'); // {nome} → {{nome}}
    const linhas = String(texto || '').split('\n').filter(l => {
      let ok = true;
      l.replace(/\{\{(\w+)\}\}/g, (m, k) => { if (!(k in v) || !v[k]) { ok = false; faltando.add(k); } return m; });
      return ok;
    }).map(l => l.replace(/\{\{(\w+)\}\}/g, (m, k) => v[k]));
    return { texto: linhas.join('\n'), faltando: [...faltando] };
  }
  const NOMES_ETIQUETA = { dns_reserva: 'DNS alternativo', m3u_reserva: 'link M3U alternativo', dns_atual: 'DNS do servidor', m3u_atual: 'link M3U (falta usuário ou senha no cadastro)', usuario: 'usuário', senha: 'senha', mac: 'MAC', site_app: 'site do app', portal: 'link do portal', servidor: 'servidor' };

  const PASSO_FINAL_SITE = 'Passo final obrigatório: depois de salvar no site, tire a TV da tomada por 30 segundos e abra o aplicativo novamente.';
  function montarMensagem(receita, c) {
    const v = valores(c, receita);
    if (String(receita.mensagemWhatsapp || '').trim()) return preencher(receita.mensagemWhatsapp, v);
    const passos = (receita.passos || []).filter(Boolean).concat(receita.tipo === 'site' ? [PASSO_FINAL_SITE] : []);
    let corpo = `Olá, {{nome}}! 😊\nSegue o passo a passo: *${receita.titulo}*\n`;
    if (receita.tipo === 'site') corpo += '\n⚠️ Antes de começar: deixe o {{app}} ABERTO na TV, para aparecer o MAC / Device Key.\n';
    corpo += '\n' + passos.map((p, i) => `${i + 1}. ${p}`).join('\n');
    if (receita.tipo === 'site' && receita.siteUrl) corpo += '\n\nSite: {{site_app}}';
    corpo += '\n\nSe não funcionar, me chame aqui que eu te ajudo.';
    return preencher(corpo, v);
  }

  // ---------- Receitas (settings/{uid}.supportPlaybooks) ----------
  let cache = null;
  let portalCfg = { guidedHelp: true, pushPortalOpen: true, pushPortalResolved: true };
  let tutoriaisAntigos = [];
  async function carregar(forcar) {
    if (cache && !forcar) return cache;
    const snap = await fsdb().collection('settings').doc(ownerId()).get();
    const d = (snap.exists && snap.data()) || {};
    cache = Array.isArray(d.supportPlaybooks) ? d.supportPlaybooks : [];
    portalCfg = { guidedHelp: d.guidedHelp !== false, pushPortalOpen: d.pushPortalOpen !== false, pushPortalResolved: d.pushPortalResolved !== false };
    tutoriaisAntigos = Array.isArray(d.portalTutorials) ? d.portalTutorials : [];
    return cache;
  }
  async function salvar(lista) {
    cache = lista.slice(0, MAX_RECEITAS);
    await fsdb().collection('settings').doc(ownerId()).set({ supportPlaybooks: cache }, { merge: true });
  }
  function receitasPara(c, lista) {
    const k = normApp(c && c.macApp);
    const ok = lista.filter(r => r.status === 'aprovada');
    return {
      doApp: k ? ok.filter(r => r.camada === 'app' && r.appKey === k) : [],
      gerais: ok.filter(r => r.camada === 'geral'),
      outros: ok.filter(r => r.camada === 'app' && r.appKey !== k)
    };
  }
  const EXEMPLOS = [
    { titulo: 'Internet e aparelho (diagnóstico)', camada: 'geral', tipo: 'geral', status: 'aprovada', passos: [
      'Desligue a TV e o roteador da tomada por 1 minuto.',
      'Ligue primeiro o roteador e espere as luzes ficarem normais (uns 2 minutos).',
      'Ligue a TV e abra o {{app}} de novo.',
      'Se continuar, teste no celular com o 4G ligado (Wi-Fi desligado) para saber se o problema é a internet de casa.'
    ] },
    { titulo: 'Atualizar o endereço no aplicativo da TV (modelo — revise antes de aprovar)', camada: 'geral', tipo: 'no_app', sintoma: 'lista', status: 'rascunho', passos: [
      'Abra o {{app}} e toque em **Configurações** (ou **Lista**).',
      'Troque o endereço do servidor por: {{dns_atual}}',
      'Confira usuário {{usuario}} e senha {{senha}} e toque em **Salvar**.',
      'Feche o aplicativo e abra de novo.'
    ] },
    { titulo: 'Atualizar pelo site do aplicativo (modelo — revise antes de aprovar)', camada: 'geral', tipo: 'site', sintoma: 'lista', status: 'rascunho', passos: [
      'Abra o {{app}} na TV e anote o código **MAC** (ou **Chave**) que aparece na tela.',
      'No site, cole o link da sua lista no campo **Playlist** (ou **URL**).',
      'Toque em **Salvar** (ou **Enviar**).'
    ] }
  ];

  // ---------- Janela base ----------
  function modal(id, titulo) {
    const old = document.getElementById(id); if (old) old.remove();
    const ov = document.createElement('div');
    ov.id = id; ov.className = 'modal-backdrop'; ov.style.cssText = 'display:flex; z-index:10070;';
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    ov.innerHTML = `<div class="modal-card" style="max-width:540px; width:100%; max-height:90vh; overflow-y:auto; text-align:left; padding:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <h3 style="margin:0; font-size:1rem;">${titulo}</h3>
        <button type="button" data-fechar aria-label="Fechar" style="border:none; background:transparent; font-size:1.3rem; cursor:pointer; color:var(--text-muted);">✕</button>
      </div><div data-corpo></div></div>`;
    document.body.appendChild(ov);
    const fechar = () => ov.remove();
    ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-fechar]')) fechar(); });
    return { ov, corpo: ov.querySelector('[data-corpo]'), fechar };
  }
  const campo = 'width:100%; box-sizing:border-box; padding:8px; border-radius:8px; border:1px solid var(--border); font:inherit; font-size:0.82rem;';
  const botao = (attrs, txt, cor, extra) => `<button type="button" ${attrs} class="btn-tool" style="background:${cor}; padding:7px 10px; font-size:0.76rem; font-weight:700; ${extra || ''}">${txt}</button>`;

  // ---------- Gerenciar receitas ----------
  window.openPlaybooks = async function () {
    if (typeof closeFabMenu === 'function') closeFabMenu();
    const m = modal('playbooksModal', '📋 Receitas de suporte');
    m.corpo.innerHTML = '<div class="ai-box">Carregando…</div>';
    let lista;
    try { lista = (await carregar(true)).slice(); } catch (e) { m.corpo.innerHTML = `<div class="ai-box">Não consegui carregar as receitas: ${esc(e.message)}</div>`; return; }
    const appsConhecidos = () => [...new Map(allClients().filter(c => c && c.macApp).map(c => [normApp(c.macApp), String(c.macApp).trim()])).values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));

    function lista_() {
      const grupo = (titulo, itens) => itens.length ? `<div class="ai-sec-t" style="margin-top:10px;">${titulo}</div>` + itens.map(r => `
        <button type="button" data-editar="${esc(r.id)}" style="display:block; width:100%; text-align:left; background:var(--surface-alt); border:1px solid var(--border); border-radius:10px; padding:8px 10px; margin-bottom:6px; cursor:pointer; color:var(--text-main);">
          <b style="font-size:0.82rem;">${esc(r.titulo)}</b>${r.status !== 'aprovada' ? ' <span style="font-size:0.68rem; background:#fef3c7; color:#92400e; padding:1px 6px; border-radius:99px;">rascunho</span>' : ''}
          <span style="display:block; font-size:0.7rem; color:var(--text-muted);">${SINTOMAS[sintomaDe(r)]} · ${TIPOS[r.tipo] || ''}${r.camada === 'app' ? ' · ' + esc(r.app) : ''} · ${(r.passos || []).length} passo${(r.passos || []).length === 1 ? '' : 's'}${r.revisadaEm ? ' · revisada ' + new Date(r.revisadaEm).toLocaleDateString('pt-BR') : ''}</span>
        </button>`).join('') : '';
      const aprovadas = lista.filter(r => r.status === 'aprovada').length;
      let h = `<div class="ai-box" style="margin-bottom:10px;">
        <label style="display:flex; gap:8px; align-items:flex-start; font-size:0.82rem;"><input type="checkbox" data-cfg="guidedHelp" ${portalCfg.guidedHelp ? 'checked' : ''} style="margin-top:3px;"> <span><b>Ajuda guiada no portal</b> (botão "🛠️ Ajuda e atualização do app")<br><span style="font-size:0.72rem; color:var(--text-muted);">${!portalCfg.guidedHelp ? 'Desligada: o portal mostra os tutoriais antigos e o WhatsApp.' : aprovadas ? `Ligada com ${aprovadas} receita(s) aprovada(s).` : '🚧 Ligada, mas sem receita aprovada: o cliente vê os dados para copiar e "em construção" no passo a passo.'} A ajuda por IA está desligada no portal.</span></span></label>
        <label style="display:flex; gap:8px; align-items:center; font-size:0.78rem; margin-top:6px;"><input type="checkbox" data-cfg="pushPortalOpen" ${portalCfg.pushPortalOpen ? 'checked' : ''}> Notificar quando o cliente só abrir a ajuda ou copiar o endereço (no máx. 1 vez por hora).</label>
        <label style="display:flex; gap:8px; align-items:center; font-size:0.78rem; margin-top:4px;"><input type="checkbox" data-cfg="pushPortalResolved" ${portalCfg.pushPortalResolved ? 'checked' : ''}> Notificar quando o cliente tocar em "Deu certo!". "Ainda não funcionou" sempre avisa.</label>
      </div>`;
      h += `<div class="ai-hint" style="margin:0 0 8px;">Passos que você escreve uma vez e manda para o cliente com 1 toque. Só as <b>aprovadas</b> aparecem para enviar e no portal. Até ${MAX_RECEITAS} receitas.</div>`;
      h += `<div style="display:flex; gap:6px; margin-bottom:6px;">${botao('data-nova', '➕ Nova receita', '#2563eb', 'flex:1;')}${!lista.length ? botao('data-exemplos', '✨ Criar exemplos', '#7c3aed', 'flex:1;') : ''}</div>`;
      h += grupo('🩺 Gerais (servem para qualquer app)', lista.filter(r => r.camada === 'geral'));
      const porApp = lista.filter(r => r.camada === 'app').sort((a, b) => String(a.app).localeCompare(String(b.app), 'pt-BR'));
      h += grupo('📺 Por aplicativo', porApp);
      if (!lista.length) h += '<div class="ai-box">Nenhuma receita ainda. Toque em "Criar exemplos" para começar com 2 modelos.</div>';
      const semSrv = semServidor().length;
      if (semSrv) h = `<div class="ai-box" style="border-color:#fcd34d; color:#92400e; margin-bottom:8px;">⚠️ ${semSrv} cliente(s) ativo(s) sem servidor vinculado corretamente: eles não recebem endereço nas receitas nem no portal. Corrija o servidor no cadastro deles.</div>` + h;
      if (tutoriaisAntigos.length) h += `<details style="margin-top:10px;"><summary style="cursor:pointer; font-size:0.78rem; font-weight:700;">📜 Ver tutoriais antigos do portal (para copiar texto) — ${tutoriaisAntigos.length}</summary>${tutoriaisAntigos.map(t => `<div class="ai-box" style="margin-top:6px; white-space:pre-wrap; font-size:0.76rem;"><b>${esc(t.title || t.app || 'Tutorial')}</b>${t.app ? ' · ' + esc(t.app) : ''}\n${esc(t.text || '')}</div>`).join('')}<div class="ai-hint">Continuam salvos. Com o suporte guiado ligado, o portal mostra as receitas no lugar deles.</div></details>`;
      h += `<div style="display:flex; gap:6px; margin-top:12px; border-top:1px solid var(--border); padding-top:10px;">${botao('data-exportar', '⬇️ Exportar receitas (.json)', '#475569', 'flex:1;')}${botao('data-importar', '⬆️ Importar receitas', '#475569', 'flex:1;')}</div>
        <div class="ai-hint" style="margin-top:4px;">O arquivo tem só as receitas e os sites dos apps — nenhum dado de cliente.</div>`;
      m.corpo.innerHTML = h;
    }
    function form(r) {
      const novo = !r;
      r = r || { id: 'pb_' + Date.now().toString(36), titulo: '', camada: 'geral', app: '', tipo: 'geral', siteUrl: '', passos: [], status: 'rascunho' };
      const apps = appsConhecidos();
      m.corpo.innerHTML = `
        ${botao('data-voltar', '‹ Voltar', 'transparent; color:var(--text-muted); border:1px solid var(--border)', 'margin-bottom:8px;')}
        <label style="font-weight:700; font-size:0.8rem;">Título</label>
        <input data-f="titulo" maxlength="80" value="${esc(r.titulo)}" placeholder="Ex.: Atualizar DNS no Quick Player" style="${campo}">
        <div style="display:flex; gap:6px; margin-top:8px;">
          <div style="flex:1;"><label style="font-weight:700; font-size:0.8rem;">Vale para</label>
            <select data-f="camada" style="${campo}"><option value="geral" ${r.camada === 'geral' ? 'selected' : ''}>Qualquer app (geral)</option><option value="app" ${r.camada === 'app' ? 'selected' : ''}>Um aplicativo</option></select></div>
          <div style="flex:1;"><label style="font-weight:700; font-size:0.8rem;">Tipo</label>
            <select data-f="tipo" style="${campo}">${Object.entries(TIPOS).map(([k, t]) => `<option value="${k}" ${r.tipo === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        </div>
        <label style="font-weight:700; font-size:0.8rem; display:block; margin-top:8px;">Sintoma (botão do portal onde aparece)</label>
        <select data-f="sintoma" style="${campo}">${Object.entries(SINTOMAS).map(([k, t]) => `<option value="${k}" ${sintomaDe(r) === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <div data-bloco="app" style="margin-top:8px; ${r.camada === 'app' ? '' : 'display:none;'}">
          <label style="font-weight:700; font-size:0.8rem;">Aplicativo</label>
          <input data-f="app" list="pbApps" maxlength="40" value="${esc(r.app)}" placeholder="Ex.: Quick Player" style="${campo}">
          <datalist id="pbApps">${apps.map(a => `<option value="${esc(a)}">`).join('')}</datalist>
          <div class="ai-hint" style="margin-top:2px;">Grafias diferentes ("quick player", "QuickPlayer") contam como o mesmo app.</div>
        </div>
        <div data-bloco="site" style="margin-top:8px; ${r.tipo === 'site' ? '' : 'display:none;'}">
          <label style="font-weight:700; font-size:0.8rem;">Site oficial do app (você confere e cola aqui)</label>
          <div style="display:flex; gap:6px;"><input data-f="siteUrl" inputmode="url" maxlength="200" value="${esc(r.siteUrl)}" placeholder="https://…" style="${campo} flex:1;">${botao('data-testar', '🔗 Testar link', '#475569')}</div>
        </div>
        <label style="font-weight:700; font-size:0.8rem; display:block; margin-top:8px;">Vídeo de 30s (opcional — link "Não listado" do YouTube, gravado com cliente-teste)</label>
        <input data-f="linkVideo" inputmode="url" maxlength="200" value="${esc(r.linkVideo || '')}" placeholder="https://youtu.be/…" style="${campo}">
        <label style="font-weight:700; font-size:0.8rem; display:block; margin-top:8px;">Passos (um por linha — ideal: até 4, uma frase curta cada)</label>
        <textarea data-f="passos" rows="7" style="${campo}" placeholder="1 passo por linha">${esc((r.passos || []).join('\n'))}</textarea>
        <div class="ai-hint" style="margin-top:2px;">Escreva para leigo: em vez de "DNS"/"M3U", diga "endereço do servidor"/"link da sua lista". Use **negrito** só no nome do botão.<br>Etiquetas: {{nome}} {{app}} {{servidor}} {{dns_atual}} {{m3u_atual}} {{usuario}} {{senha}} {{mac}} {{site_app}} {{portal}}. Linha com etiqueta sem dado no cadastro do cliente não é enviada.</div>
        <details style="margin-top:8px;"${r.mensagemWhatsapp ? ' open' : ''}><summary style="cursor:pointer; font-size:0.8rem; font-weight:700;">Mensagem de WhatsApp personalizada (opcional)</summary>
          <textarea data-f="mensagemWhatsapp" rows="5" style="${campo} margin-top:4px;" placeholder="Vazio = o app monta a mensagem com os passos. Pode usar {nome}, {app}, {{dns_atual}}, {{m3u_atual}}, {{dns_reserva}}, {{site_app}}, {{mac}}…">${esc(r.mensagemWhatsapp || '')}</textarea></details>
        <div class="ai-hint" style="margin-top:4px;">${r.tipo === 'site' || true ? 'Receita "por site": o passo final "tire a TV da tomada por 30 segundos" entra sozinho na mensagem e no portal.' : ''}${r.revisadaEm ? ` · Revisada em ${new Date(r.revisadaEm).toLocaleDateString('pt-BR')}` : ''}</div>
        <label style="display:flex; gap:8px; align-items:center; font-size:0.82rem; margin-top:8px;"><input type="checkbox" data-f="aprovada" ${r.status === 'aprovada' ? 'checked' : ''}> Aprovada (pode ser enviada aos clientes e aparece no portal)</label>
        <div style="display:flex; gap:6px; margin-top:10px;">${botao('data-salvar', '💾 Salvar', '#16a34a', 'flex:1;')}${!novo ? botao('data-apagar', '🗑️ Apagar', '#dc2626') : ''}</div>
        <div data-msg class="ai-hint" style="margin-top:6px;"></div>`;
      const q = (k) => m.corpo.querySelector(`[data-f="${k}"]`);
      q('camada').addEventListener('change', () => { m.corpo.querySelector('[data-bloco="app"]').style.display = q('camada').value === 'app' ? '' : 'none'; });
      q('tipo').addEventListener('change', () => { m.corpo.querySelector('[data-bloco="site"]').style.display = q('tipo').value === 'site' ? '' : 'none'; });
      m.corpo.querySelector('[data-voltar]').onclick = lista_;
      const t = m.corpo.querySelector('[data-testar]');
      if (t) t.onclick = () => {
        const u = q('siteUrl').value.trim();
        if (!/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(u)) return alert('Cole um endereço completo, começando com https:// (ou http://).');
        window.open(u, '_blank', 'noopener');
      };
      const msg = (x) => { m.corpo.querySelector('[data-msg]').textContent = x; };
      m.corpo.querySelector('[data-salvar]').onclick = async () => {
        const dados = {
          id: r.id, titulo: q('titulo').value.trim().slice(0, 80), camada: q('camada').value === 'app' ? 'app' : 'geral',
          app: q('app').value.trim().slice(0, 40), tipo: TIPOS[q('tipo').value] ? q('tipo').value : 'geral',
          siteUrl: q('siteUrl').value.trim().slice(0, 200),
          passos: q('passos').value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 15).map(s => s.slice(0, 300)),
          status: q('aprovada').checked ? 'aprovada' : 'rascunho', updatedAt: new Date().toISOString(),
          sintoma: SINTOMAS[q('sintoma').value] ? q('sintoma').value : 'geral',
          mensagemWhatsapp: q('mensagemWhatsapp').value.trim().slice(0, 1500),
          linkVideo: q('linkVideo').value.trim().slice(0, 200),
          revisadaEm: q('aprovada').checked ? new Date().toISOString() : (r.revisadaEm || '')
        };
        if (!dados.titulo) return msg('Escreva um título.');
        if (!dados.passos.length) return msg('Escreva pelo menos 1 passo.');
        if (dados.camada === 'app' && !normApp(dados.app)) return msg('Escreva o nome do aplicativo.');
        if (dados.tipo === 'site' && dados.siteUrl && !/^https?:\/\//i.test(dados.siteUrl)) return msg('O site precisa começar com https:// ou http://');
        if (dados.linkVideo && !/^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(dados.linkVideo)) return msg('O vídeo precisa ser um link do YouTube (https://youtu.be/… ou https://www.youtube.com/…).');
        if (dados.passos.length > 4 && !confirm(`Esta receita tem ${dados.passos.length} passos. O ideal para o cliente é até 4. Salvar assim mesmo?`)) return;
        if (dados.tipo === 'site' && !dados.siteUrl && dados.status === 'aprovada') return msg('Receita "por site" precisa do site para ser aprovada.');
        dados.appKey = dados.camada === 'app' ? normApp(dados.app) : '';
        const i = lista.findIndex(x => x.id === dados.id);
        if (i < 0 && lista.length >= MAX_RECEITAS) return msg(`Limite de ${MAX_RECEITAS} receitas. Apague alguma antes.`);
        const nova = lista.slice(); if (i >= 0) nova[i] = dados; else nova.push(dados);
        msg('Salvando…');
        try { await salvar(nova); lista = nova; lista_(); if (typeof showToast === 'function') showToast('Receita salva.'); }
        catch (e) { msg('Erro ao salvar: ' + e.message); }
      };
      const ap = m.corpo.querySelector('[data-apagar]');
      if (ap) ap.onclick = async () => {
        if (!confirm(`Apagar a receita "${r.titulo}"?`)) return;
        const nova = lista.filter(x => x.id !== r.id);
        try { await salvar(nova); lista = nova; lista_(); } catch (e) { msg('Erro ao apagar: ' + e.message); }
      };
    }
    m.corpo.addEventListener('change', async (e) => {
      const k = e.target.getAttribute && e.target.getAttribute('data-cfg');
      if (!k) return;
      const v = e.target.checked;
      try { await fsdb().collection('settings').doc(ownerId()).set({ [k]: v }, { merge: true }); portalCfg[k] = v; lista_(); if (typeof showToast === 'function') showToast('Salvo.'); }
      catch (er) { e.target.checked = !v; alert('Não consegui salvar: ' + er.message); }
    });
    m.corpo.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-nova], [data-editar], [data-exemplos], [data-exportar], [data-importar]');
      if (!b) return;
      if (b.hasAttribute('data-exportar')) {
        const blob = new Blob([JSON.stringify({ tipo: 'gestaopro-receitas', versao: 1, exportadoEm: new Date().toISOString(), receitas: lista }, null, 2)], { type: 'application/json' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `receitas-suporte-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
        return;
      }
      if (b.hasAttribute('data-importar')) {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
        inp.onchange = async () => {
          const f = inp.files && inp.files[0]; if (!f) return;
          try {
            const dados = JSON.parse(await f.text());
            const vindas = (Array.isArray(dados) ? dados : dados.receitas || []).filter(r => r && r.titulo && Array.isArray(r.passos));
            if (!vindas.length) return alert('Nenhuma receita encontrada neste arquivo.');
            const limpas = vindas.map(r => ({ id: String(r.id || ('pb_' + Math.random().toString(36).slice(2))).slice(0, 40), titulo: String(r.titulo).slice(0, 80), camada: r.camada === 'app' ? 'app' : 'geral', app: String(r.app || '').slice(0, 40), appKey: r.camada === 'app' ? normApp(r.app) : '', tipo: TIPOS[r.tipo] ? r.tipo : 'geral', sintoma: SINTOMAS[r.sintoma] ? r.sintoma : '', siteUrl: /^https?:\/\//i.test(String(r.siteUrl || '')) ? String(r.siteUrl).slice(0, 200) : '', passos: r.passos.map(x => String(x).slice(0, 300)).filter(Boolean).slice(0, 15), mensagemWhatsapp: String(r.mensagemWhatsapp || '').slice(0, 1500), status: 'rascunho', revisadaEm: '', updatedAt: new Date().toISOString() }));
            const porId = new Map(lista.map(r => [r.id, r]));
            limpas.forEach(r => porId.set(r.id, r));
            const nova = [...porId.values()].slice(0, MAX_RECEITAS);
            if (!confirm(`Importar ${limpas.length} receita(s)? Elas entram como RASCUNHO (revise e aprove uma por uma). Receitas com o mesmo código serão substituídas.`)) return;
            await salvar(nova); lista = nova; lista_();
          } catch (er) { alert('Arquivo inválido: ' + er.message); }
        };
        inp.click();
        return;
      }
      if (b.hasAttribute('data-nova')) return form(null);
      if (b.hasAttribute('data-editar')) return form(lista.find(x => x.id === b.getAttribute('data-editar')));
      if (b.hasAttribute('data-exemplos')) {
        const nova = EXEMPLOS.map((x, i) => ({ ...x, id: 'pb_ex' + i + Date.now().toString(36), app: '', appKey: '', siteUrl: '', updatedAt: new Date().toISOString() }));
        try { await salvar(nova); lista = nova; lista_(); } catch (er) { alert('Erro: ' + er.message); }
      }
    });
    lista_();
  };

  // ---------- Enviar receita para um cliente ----------
  window.openSendPlaybook = async function (clientId) {
    const c = allClients().find(x => x.id === clientId);
    if (!c) return;
    const m = modal('sendPlaybookModal', '📋 Enviar receita');
    m.corpo.innerHTML = '<div class="ai-box">Carregando…</div>';
    let lista;
    try { lista = await carregar(); } catch (e) { m.corpo.innerHTML = `<div class="ai-box">Não consegui carregar as receitas: ${esc(e.message)}</div>`; return; }
    const g = receitasPara(c, lista);
    let receitaAtual = null;
    const item = (r) => `<button type="button" data-rec="${esc(r.id)}" style="display:block; width:100%; text-align:left; background:var(--surface-alt); border:1px solid var(--border); border-radius:10px; padding:8px 10px; margin-bottom:6px; cursor:pointer; color:var(--text-main);"><b style="font-size:0.82rem;">${esc(r.titulo)}</b><span style="display:block; font-size:0.7rem; color:var(--text-muted);">${TIPOS[r.tipo] || ''}${r.camada === 'app' ? ' · ' + esc(r.app) : ''}</span></button>`;
    function escolher() {
      let h = `<div class="ai-box" style="margin-bottom:8px;"><b>${esc(c.name || c.username)}</b><br><span style="font-size:0.74rem; color:var(--text-muted);">${esc(c.macApp || 'app não informado')} · ${esc((serverOf(c) || {}).name || c.assignedServer || 'sem servidor')}</span></div>`;
      if (g.doApp.length) h += `<div class="ai-sec-t">📺 Do ${esc(c.macApp)}</div>` + g.doApp.map(item).join('');
      if (g.gerais.length) h += `<div class="ai-sec-t">🩺 Gerais</div>` + g.gerais.map(item).join('');
      if (g.outros.length) h += `<details style="margin-top:6px;"><summary style="cursor:pointer; font-size:0.78rem; font-weight:700;">Ver receitas de outros aplicativos (${g.outros.length})</summary><div style="margin-top:6px;">${g.outros.map(item).join('')}</div></details>`;
      if (!g.doApp.length && !g.gerais.length && !g.outros.length) h += `<div class="ai-box">Nenhuma receita aprovada ainda. ${botao('data-gerenciar', '📋 Cadastrar receitas', '#2563eb')}</div>`;
      m.corpo.innerHTML = h;
    }
    function previa(r) {
      const { texto, faltando } = montarMensagem(r, c);
      m.corpo.innerHTML = `${botao('data-voltar', '‹ Escolher outra', 'transparent; color:var(--text-muted); border:1px solid var(--border)', 'margin-bottom:8px;')}
        ${faltando.length ? `<div class="ai-box" style="border-color:#fcd34d; color:#92400e;">⚠️ Fica de fora por falta de dado no cadastro: ${faltando.map(k => esc(NOMES_ETIQUETA[k] || k)).join(', ')}.</div>` : ''}
        <label style="font-weight:700; font-size:0.8rem;">Mensagem (pode editar antes de enviar)</label>
        <textarea data-txt rows="12" style="${campo}">${esc(texto)}</textarea>
        <div style="display:flex; gap:6px; margin-top:8px;">${botao('data-enviar', '💬 Enviar passo a passo', '#16a34a', 'flex:1;')}${botao('data-copiar', '📋 Copiar', '#475569')}</div>
        ${enderecoIsolado(r) ? `${botao('data-isolado', '2️⃣ Enviar só o endereço (bolha separada)', '#0d9488', 'width:100%; margin-top:6px;')}<div class="ai-hint" style="margin-top:2px;">Manda <b>só</b> o link/endereço numa mensagem separada: o cliente segura o dedo e copia sem pegar o texto junto.</div>` : ''}
        ${botao('data-portal', '🔗 Enviar só o link do portal (mensagem curta)', '#475569', 'width:100%; margin-top:6px;')}`;
    }
    function enderecoIsolado(r) {
      const v = valores(c, r);
      return (r && r.tipo === 'site' && v.m3u_atual) ? v.m3u_atual : v.dns_atual;
    }
    m.corpo.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rec], [data-voltar], [data-enviar], [data-copiar], [data-gerenciar], [data-isolado], [data-portal]');
      if (!b) return;
      if (b.hasAttribute('data-rec')) { receitaAtual = lista.find(x => x.id === b.getAttribute('data-rec')); return previa(receitaAtual); }
      if (b.hasAttribute('data-voltar')) return escolher();
      if (b.hasAttribute('data-gerenciar')) { m.fechar(); return window.openPlaybooks(); }
      if (!c.phone && (b.hasAttribute('data-enviar') || b.hasAttribute('data-isolado') || b.hasAttribute('data-portal'))) return alert('Este cliente está sem telefone.');
      if (b.hasAttribute('data-isolado')) { openWhatsAppDirect(c.phone, enderecoIsolado(receitaAtual)); b.textContent = '✅ Endereço enviado'; return; }
      if (b.hasAttribute('data-portal')) {
        const link = typeof window.portalLinkFor === 'function' ? window.portalLinkFor(c) : '';
        if (link) { openWhatsAppDirect(c.phone, `Olá, ${valores(c, null).nome}! Seu passo a passo e seus dados estão no seu portal: ${link}`); return; }
        b.textContent = 'Gerando o link do portal…';
        (window.ensurePortalLink ? window.ensurePortalLink(c) : Promise.resolve('')).then(l => { b.textContent = l ? '🔗 Link pronto: toque de novo para enviar' : 'Portal desativado para este cliente'; }).catch(() => { b.textContent = 'Não consegui gerar o link'; });
        return;
      }
      const txt = m.corpo.querySelector('[data-txt]').value;
      if (b.hasAttribute('data-enviar')) { openWhatsAppDirect(c.phone, txt); b.textContent = '✅ Passo a passo enviado'; }
      if (b.hasAttribute('data-copiar') && navigator.clipboard) navigator.clipboard.writeText(txt).then(() => { b.textContent = '✅ Copiado'; });
    });
    escolher();
  };

  // ---------- Atalho: mandar o DNS alternativo (bloqueio da operadora) ----------
  window.sendReserveDns = function (clientId) {
    const c = allClients().find(x => x.id === clientId);
    if (!c) return;
    const v = valores(c, null);
    if (!v.dns_reserva) return alert('O servidor deste cliente não tem DNS alternativo válido cadastrado (aba Servidores: cadastre um 2º endereço).');
    if (!c.phone) return alert('Este cliente está sem telefone.');
    const { texto } = preencher('Olá, {{nome}}! Sua operadora pode estar bloqueando o endereço principal. Tente este endereço alternativo no {{app}}:\n{{dns_reserva}}\nLink M3U alternativo:\n{{m3u_reserva}}\n\nDepois de salvar, tire a TV da tomada por 30 segundos e abra o aplicativo novamente. Qualquer coisa, me chame aqui.', v);
    openWhatsAppDirect(c.phone, texto);
  };

  // ---------- Aviso por servidor (DNS mudou) em lotes ----------
  const AVISO_PADRAO = '⚠️ *Atualização do seu serviço*\nOlá, {{nome}}! O endereço do servidor mudou. Para continuar assistindo no {{app}}, atualize o DNS para:\n{{dns_atual}}\n{{passos}}\nPasso a passo e seus dados no portal: {{portal}}\nQualquer dúvida, é só me chamar aqui.';
  window.openServerNotice = async function () {
    if (typeof closeFabMenu === 'function') closeFabMenu();
    const m = modal('serverNoticeModal', '📣 Avisar clientes de um servidor');
    let lista = [];
    try { lista = await carregar(); } catch (e) {}
    const ativos = servers().filter(s => s.active !== false);
    let srvId = (ativos[0] || {}).id || '';
    const chaveAviso = (s) => `${s.id}|${s.dnsUpdatedAt || formatDns(dnsBase(s))}`;
    const clientesDo = (s) => allClients().filter(c => c && !c.isArchived && !c.isTrial && !c.isDeleted && String(c.phone || '').replace(/\D/g, '').length >= 8 && serverOf(c) && serverOf(c).id === s.id);
    function render() {
      const s = ativos.find(x => x.id === srvId);
      if (!s) { m.corpo.innerHTML = '<div class="ai-box">Nenhum servidor ativo cadastrado.</div>'; return; }
      const chave = chaveAviso(s);
      const todos = clientesDo(s);
      const faltam = todos.filter(c => c.lastServerNoticeFor !== chave);
      const lote = faltam.slice(0, LOTE);
      const dns = formatDns(dnsBase(s));
      const quando = s.dnsUpdatedAt ? new Date(s.dnsUpdatedAt).toLocaleDateString('pt-BR') : '';
      const semApp = faltam.filter(c => !receitasPara(c, lista).doApp.length).length;
      const semPortal = faltam.filter(c => !c.portalToken).length;
      m.corpo.innerHTML = `
        <label style="font-weight:700; font-size:0.8rem;">Servidor</label>
        <select data-srv style="${campo}">${ativos.map(x => `<option value="${esc(x.id)}" ${x.id === srvId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
        <div class="ai-box" style="margin-top:8px;">DNS atual: <b style="font-family:monospace;">${esc(dns || 'não cadastrado')}</b>${quando ? `<br><span style="font-size:0.72rem; color:var(--text-muted);">DNS alterado em ${quando}</span>` : ''}<br><span style="font-size:0.74rem;">${todos.length} cliente(s) com telefone · <b>${faltam.length}</b> ainda sem este aviso</span></div>
        ${semApp || semPortal ? `<div class="ai-box" style="border-color:#fcd34d; color:#92400e;">Conferência: ${semApp ? `${semApp} sem aplicativo com receita (recebem "atualize seu aplicativo pelo link do portal")` : ''}${semApp && semPortal ? ' · ' : ''}${semPortal ? `${semPortal} sem link do portal (o app cria o link antes de enviar)` : ''}.</div>` : ''}
        ${!dns ? '<div class="ai-box" style="border-color:#fca5a5; color:#991b1b;">Cadastre o DNS deste servidor na aba Servidores antes de avisar.</div>' : ''}
        <label style="font-weight:700; font-size:0.8rem;">Mensagem</label>
        <div class="ai-hint" style="margin:2px 0 4px;">{{passos}} vira a receita aprovada do aplicativo de cada cliente (se houver).</div>
        <textarea data-txt rows="9" style="${campo}">${esc(localStorage.getItem('server_notice_msg_v1') || AVISO_PADRAO)}</textarea>
        ${botao(`data-lote ${lote.length && dns ? '' : 'disabled'}`, `💬 Enviar lote de ${lote.length} (de ${faltam.length})`, '#16a34a', 'width:100%; margin-top:8px; padding:11px;')}
        <div class="ai-hint" style="margin-top:6px;">Para não correr risco de bloqueio no WhatsApp, o envio é em lotes de até ${LOTE}. Espere um pouco entre um lote e outro. Quem já recebeu este aviso é pulado.</div>`;
      m.corpo.querySelector('[data-srv]').onchange = (e) => { srvId = e.target.value; render(); };
      const ta = m.corpo.querySelector('[data-txt]');
      ta.oninput = () => { try { localStorage.setItem('server_notice_msg_v1', ta.value); } catch (e) {} };
      const b = m.corpo.querySelector('[data-lote]');
      if (b) b.onclick = async () => {
        const modelo = ta.value;
        // Garante o link do portal de quem ainda não tem (antes de abrir o WhatsApp)
        b.disabled = true; b.textContent = 'Preparando links do portal…';
        if (window.ensurePortalLink) { for (const c of lote) { if (!c.portalToken && c.portalEnabled !== false) { try { await window.ensurePortalLink(c); } catch (e) {} } } }
        m.fechar();
        window.startDailyQueueBilling({
          list: lote,
          isDone: (c) => c.lastServerNoticeFor === chave,
          verb: 'Avisar',
          doneTitle: 'Lote enviado',
          sub: (c) => `${c.macApp || 'app não informado'} · ${s.name}`,
          send: (c) => {
            const rec = receitasPara(c, lista).doApp[0];
            const passos = rec ? (rec.passos || []).map((p, i) => `${i + 1}. ${p}`).join('\n') : 'Atualize seu aplicativo pelo link do portal abaixo.';
            const v = valores(c, rec);
            if (!rec) v.app = 'seu aplicativo'; // app vazio ou genérico ("TV Samsung"): não cita o texto estranho
            const { texto } = preencher(modelo.replace('{{passos}}', passos), v);
            openWhatsAppDirect(c.phone, texto);
            c.lastServerNoticeFor = chave;
            try { const p = fsdb().collection('clients').doc(c.id).update({ lastServerNoticeFor: chave }); (typeof offlineSafe === 'function' ? offlineSafe(p) : p).catch(() => {}); } catch (e) {}
          }
        });
      };
    }
    render();
  };

  // ---------- Prévia ao vivo no formulário de servidor ----------
  function atualizarPrevia() {
    const box = document.getElementById('srvFormPreview');
    if (!box) return;
    const urls = [...document.querySelectorAll('#srvFormUrlList .srv-url-inp')].map(i => i.value.trim()).filter(Boolean);
    const ips = [...document.querySelectorAll('#srvFormIpList .srv-ip-inp')].map(i => i.value.trim()).filter(Boolean);
    const base = urls[0] || ips[0] || '';
    const fmt = (document.getElementById('srvFormM3u') || {}).value || 'ts';
    if (!base) { box.innerHTML = '⚠️ Sem DNS preenchido: receitas dinâmicas ficarão desativadas para este servidor.'; box.style.color = '#b45309'; return; }
    box.style.color = '';
    const reserva = reservaDe(urls, ips, base);
    const anotacoes = urls.concat(ips).filter(v => v !== base && !enderecoLimpo(v));
    box.innerHTML = `<div><b>DNS principal</b> <span style="font-family:monospace;">${esc(formatDns(base) || 'endereço inválido')}</span></div>
      <div style="margin-top:3px;"><b>M3U principal</b> <span style="font-family:monospace; word-break:break-all;">${esc(formatM3u(base, 'USUARIO', 'SENHA', fmt) || '—')}</span></div>
      <div style="margin-top:6px;"><b>DNS alternativo</b> <span style="font-family:monospace;">${reserva ? esc(formatDns(reserva)) : '<i>nenhum (cadastre um 2º endereço válido)</i>'}</span></div>
      ${reserva ? `<div style="margin-top:3px;"><b>M3U alternativo</b> <span style="font-family:monospace; word-break:break-all;">${esc(formatM3u(reserva, 'USUARIO', 'SENHA', fmt))}</span></div>` : ''}
      ${anotacoes.length ? `<div style="margin-top:6px; color:#b45309;">⚠️ Ignorado por não ser um endereço limpo: ${anotacoes.map(esc).join(', ')}</div>` : ''}`;
  }
  window.updateServerPreview = atualizarPrevia;
  document.addEventListener('input', (e) => { if (e.target.closest && e.target.closest('#serverFormCard')) atualizarPrevia(); });
  document.addEventListener('change', (e) => { if (e.target && e.target.id === 'srvFormM3u') atualizarPrevia(); });
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#serverFormCard') && /addServerDnsRow|applyServerPaste|✕/.test((e.target.getAttribute('onclick') || '') + e.target.textContent)) setTimeout(atualizarPrevia, 0); });

  // ---------- Tags rápidas no "Fechar atendimento" ----------
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-close-tag]');
    if (!b) return;
    const ta = document.getElementById('supportCloseNotes');
    if (!ta) return;
    const tag = `[${b.getAttribute('data-close-tag')}]`;
    const atual = ta.value.trim();
    if (atual.toLowerCase().includes(tag.toLowerCase())) return;
    ta.value = atual ? `${tag} ${atual}` : `${tag} `;
    ta.focus();
  });

  // ---------- Ajustes → Portal: chaves do suporte guiado ----------
  const CHAVES = ['guidedHelp', 'pushPortalOpen', 'pushPortalResolved'];
  async function carregarChaves() {
    if (!document.getElementById('portal_guidedHelp') || !ownerId()) return;
    try { await carregar(true); CHAVES.forEach(k => { const el = document.getElementById('portal_' + k); if (el) el.checked = portalCfg[k] !== false; }); } catch (e) {}
  }
  document.addEventListener('change', async (e) => {
    const id = e.target && e.target.id;
    const k = id && id.startsWith('portal_') ? id.slice(7) : '';
    if (!CHAVES.includes(k)) return;
    const v = e.target.checked;
    try { await fsdb().collection('settings').doc(ownerId()).set({ [k]: v }, { merge: true }); portalCfg[k] = v; if (typeof showToast === 'function') showToast(k === 'guidedHelp' ? (v ? 'Suporte guiado LIGADO no portal.' : 'Suporte guiado DESLIGADO no portal.') : 'Salvo.'); }
    catch (er) { e.target.checked = !v; alert('Não consegui salvar: ' + er.message); }
  });
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#tabNavSettings')) setTimeout(carregarChaves, 300); });

  // exposto para testes
  window.__playbooks = { partesEndereco, formatDns, formatM3u, preencher, valores, montarMensagem, receitasPara, normApp, reservaDe, enderecoLimpo, serverOf, semServidor, carregarChaves };
})();
