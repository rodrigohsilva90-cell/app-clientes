// Painel do dono: local da loja no mapa e regras do frete (salvo no documento da loja)
import { db, formatarCentavos, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg, chaveCfg, ligarCfg } from './ui.js';
import { calcularFrete, coordsValidas, valorFreteKm, calcularRepasse, modoOperacaoAtual } from './frete.js';
import { recursoLiberado, freteSemKm } from './plano.js';
import { doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const reaisParaCentavos = (t) => {
  let s = String(t ?? '').replace(/R\$|\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
const centavosTexto = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');
const numero = (t) => {
  const n = Number(String(t ?? '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export function abrirConfigEntrega({ aviso = '' } = {}) {
  const loja = AppState.lojaDados || {};
  const f = loja.frete || {};
  let local = coordsValidas(loja.localizacao) ? { ...loja.localizacao } : null;
  let pontoTeste = null;
  // Áreas sem entrega (polígonos desenhados no mapa)
  let areas = (Array.isArray(f.areas) ? f.areas : []).map(a => ({ nome: a.nome || 'Área', pontos: (a.pontos || []).map(p => ({ lat: p.lat, lng: p.lng })), sempre: !!a.sempre, inicio: a.inicio || '20:00', fim: a.fim || '06:00' }));
  let desenhando = null; // pontos da área sendo desenhada
  // 🎛 Frete por km e áreas no mapa desligado pelo Master: esses jeitos ficam travados
  const kmLiberado = recursoLiberado(loja, 'freteKm');
  const usaKmTravado = !kmLiberado && loja.frete && ['distancia', 'faixas'].includes(f.modo || 'distancia');
  const end0 = loja.endereco || {};
  // Jeito de cobrar: lojas antigas continuam "pela distância"; loja nova começa com taxa única (mais simples)
  let modo = ['fixo', 'distancia', 'faixas', 'bairro', 'gratis'].includes(f.modo) ? f.modo : (loja.frete ? 'distancia' : 'fixo');
  let faixas = (Array.isArray(f.faixas) && f.faixas.length ? f.faixas : [{ ateKm: 3, centavos: 500 }, { ateKm: 6, centavos: 800 }])
    .map(x => ({ ateKm: Number(x.ateKm) || 0, centavos: Number(x.centavos) || 0 }));
  // Tabela por bairro (modo 'bairro')
  let bairros = (Array.isArray(f.bairros) && f.bairros.length ? f.bairros : [{ nome: 'Centro', centavos: 500 }])
    .map(x => ({ nome: String(x.nome || ''), centavos: Number(x.centavos) || 0 }));
  const horaOk = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || '');

  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia';
  overlay.innerHTML = `
    <div class="gc-janela cfg-janela ce-janela">
      ${cabecalhoCfg('🛵', 'Entrega e frete', 'Endereço da loja, quanto cobrar, adicionais, áreas e motoboys.').replace('data-fechar', 'data-fechar id="ce-fechar"')}
      <div class="ce-corpo">
        <div>
          ${aviso ? `<p class="ce-aviso-inicio">📍 ${esc(aviso)}</p>` : ''}
          <p class="cfg-secao ce-passo"><b>1</b> Onde fica a loja?</p>
          <p class="gc-dica">Escreva o endereço e toque em <strong>🔎 Achar no mapa</strong> — ou toque direto no mapa. Arraste o pino para acertar a porta.</p>
          <div class="gc-form ce-endereco">
            <div class="gc-linha">
              <div><label>CEP</label><input id="ce-cep" inputmode="numeric" maxlength="9" placeholder="00000-000" value="${esc(end0.cep || '')}" /></div>
              <div style="flex:2;"><label>Rua / Avenida</label><input id="ce-rua" maxlength="80" placeholder="Rua das Flores" value="${esc(end0.rua || '')}" /></div>
            </div>
            <div class="gc-linha">
              <div><label>Número</label><input id="ce-num" maxlength="10" inputmode="numeric" placeholder="123" value="${esc(end0.numero || '')}" /></div>
              <div style="flex:2;"><label>Bairro</label><input id="ce-bairro" maxlength="60" placeholder="Centro" value="${esc(end0.bairro || '')}" /></div>
            </div>
            <div class="gc-linha">
              <div style="flex:2;"><label>Cidade</label><input id="ce-cidade" maxlength="60" value="${esc(end0.cidade || '')}" /></div>
              <div><label>UF</label><input id="ce-uf" maxlength="2" placeholder="SP" value="${esc(end0.uf || '')}" /></div>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;">
              <button class="btn-primary" type="button" id="ce-achar" style="width:auto;">🔎 Achar no mapa</button>
              <button class="btn-outline-sm" type="button" id="ce-gps">📍 Estou na loja (usar GPS)</button>
            </div>
            <p class="gc-dica" id="ce-end-status"></p>
          </div>
          <div id="ce-mapa" class="ce-mapa"></div>
          ${chaveCfg('', loja.mostrarEndereco, 'Mostrar o endereço da loja para os clientes', 'Aparece no topo do cardápio, com link para o mapa, e na opção "Retirar na loja".', 'id="ce-mostrar"')}
          <p class="gc-dica" id="ce-teste">Quer conferir um endereço? Ligue <strong>Simular</strong> e toque no mapa onde o cliente mora.</p>
          <div data-sem-sujo>${chaveCfg('', false, '🧪 Simular frete', 'Toque no mapa = casa de um cliente. Não muda nada na loja.', 'id="ce-simular"')}</div>
        </div>
        <div class="gc-form">
                <div class="ce-faz-entrega ce-faz-entrega-compacta" data-sem-sujo>
        ${chaveCfg('', loja.modoPadrao !== 'retirada', '🛵 A loja faz entrega', 'Desligado, o cliente vê na página da loja que ela não faz entrega e só consegue pedir para retirar no balcão. Vale na hora, sem precisar salvar.', 'id="ce-faz-entrega ce-faz-entrega-compacta"')}
        <p class="gc-dica" id="ce-faz-entrega-st"></p>
      </div>
<p class="cfg-secao ce-passo"><b>2</b> Quanto cobrar pela entrega?</p>
          ${usaKmTravado ? `<p class="cfg-dica-box">🔒 O frete por km não está liberado para a sua loja. Hoje os clientes pagam a <strong>taxa única de ${formatarCentavos(freteSemKm(f).fixoCentavos)}</strong>. Escolha outro jeito de cobrar ou fale com o suporte.</p>` : ''}
          <div class="ce-modos">
            ${[['fixo', '🎯 Taxa única', 'Mesmo valor para qualquer endereço. O mais simples.'],
               ['distancia', '📏 Pela distância', 'Um valor até alguns km e um tanto a mais por km.'],
               ['faixas', '📊 Por faixas de km', 'Ex.: até 3 km R$ 5, até 6 km R$ 8.'],
               ['bairro', '🏘 Por bairro', 'Cada bairro com o seu valor. Ex.: Centro R$ 5, Vila Nova R$ 8.'],
               ['gratis', '🎁 Grátis', 'Não cobra entrega de ninguém.']].map(([v, t, d]) => `
              <label class="ce-modo"><input type="radio" name="ce-modo" value="${v}" ${modo === v ? 'checked' : ''} ${!kmLiberado && (v === 'distancia' || v === 'faixas') ? 'disabled' : ''} /><span><strong>${t}</strong><small>${d}${!kmLiberado && (v === 'distancia' || v === 'faixas') ? ' 🔒 Não liberado para a sua loja.' : ''}</small></span></label>`).join('')}
          </div>
          <div data-modo-campos="fixo">
            <label>Valor da entrega (R$)</label><input id="ce-fixo" inputmode="decimal" value="${centavosTexto(f.fixoCentavos ?? f.baseCentavos ?? 500)}" />
          </div>
          <div data-modo-campos="distancia">
            <div class="gc-linha">
              <div><label>Até quantos km</label><input id="ce-inclusos" inputmode="decimal" value="${f.kmInclusos ?? 2}" /></div>
              <div><label>custa (R$)</label><input id="ce-base" inputmode="decimal" value="${centavosTexto(f.baseCentavos ?? 500)}" /></div>
            </div>
            <label>Cada km a mais (R$)</label><input id="ce-porkm" inputmode="decimal" value="${centavosTexto(f.porKmCentavos ?? 150)}" />
          </div>
          <div data-modo-campos="faixas">
            <div id="ce-faixas"></div>
            <button class="btn-outline-sm" type="button" id="ce-add-faixa">+ Adicionar faixa</button>
            <p class="gc-dica">Mais longe que a última faixa (até o limite de "Entrega até"), vale o valor da última faixa.</p>
          </div>
          <div data-modo-campos="bairro">
            <div id="ce-bairros"></div>
            <button class="btn-outline-sm" type="button" id="ce-add-bairro">+ Adicionar bairro</button>
            <label style="margin-top:8px;">Outros bairros (R$) <small>vazio = não entrega fora da lista</small></label>
            <input id="ce-bairro-outros" inputmode="decimal" placeholder="vazio = não entrega" value="${f.bairroOutrosCentavos != null && f.bairroOutrosCentavos !== '' ? centavosTexto(f.bairroOutrosCentavos) : ''}" />
            <p class="gc-dica">O valor vem do bairro que o cliente escreve (sem diferença de acento ou maiúscula). O mapa continua conferindo o limite de "Entrega até" e as áreas sem entrega.</p>
          </div>
          <div class="gc-linha">
            <div><label>Entrega até (km)</label><input id="ce-raio" inputmode="decimal" value="${f.raioMaxKm ?? 8}" /></div>
            <div><label>Grátis acima de (R$) <small>opcional</small></label><input id="ce-gratis-acima" inputmode="decimal" placeholder="ex: 80,00" value="${Number(f.gratisAcimaCentavos) > 0 ? centavosTexto(f.gratisAcimaCentavos) : ''}" /></div>
          </div>
          <div class="ce-exemplos" id="ce-exemplos"></div>
          <p class="gc-dica">A distância é estimada pelas ruas, a partir do endereço da loja. Mais longe que "Entrega até", o cliente só pode retirar na loja.</p>

          <p class="cfg-secao ce-passo"><b>3</b> Adicional (chuva, madrugada…)</p>
          ${chaveCfg('', f.adicionalAtivo, '🌧 Cobrar adicional agora', 'Ligue quando chover ou o movimento apertar.', 'id="ce-adic-ativo"')}
          <div class="gc-linha">
            <div><label>Valor (R$)</label><input id="ce-adic-valor" inputmode="decimal" value="${centavosTexto(f.adicionalCentavos)}" /></div>
            <div><label>Motivo mostrado ao cliente</label><input id="ce-adic-texto" maxlength="30" value="${esc(f.adicionalTexto || 'Adicional chuva')}" /></div>
          </div>

          <p class="cfg-secao ce-passo"><b>4</b> Adicional noturno (automático)</p>
          ${chaveCfg('', f.noturnoAtivo, '🌙 Cobrar sozinho nesse horário', 'Liga e desliga sozinho pelo relógio.', 'id="ce-not-ativo"')}
          <div class="gc-linha">
            <div><label>Valor (R$)</label><input id="ce-not-valor" inputmode="decimal" value="${centavosTexto(f.noturnoCentavos)}" /></div>
            <div><label>Das</label><input id="ce-not-ini" type="time" value="${esc(f.noturnoInicio || '22:00')}" /></div>
            <div><label>Até</label><input id="ce-not-fim" type="time" value="${esc(f.noturnoFim || '06:00')}" /></div>
          </div>
          <p class="gc-dica">O cliente vê "Adicional noturno" no frete só dentro desse horário. Pode somar com o adicional de chuva.</p>

          <p class="cfg-secao ce-passo"><b>5</b> Áreas sem entrega</p>
          <p class="gc-dica">Desenhe no mapa os bairros ou ruas onde vocês não entregam (sempre ou só à noite). Quem estiver dentro recebe a opção de <strong>retirar na loja</strong>.</p>
          ${kmLiberado ? '' : '<p class="cfg-dica-box">🔒 As áreas desenhadas no mapa não estão liberadas para a sua loja: elas não valem agora. Fale com o suporte para liberar.</p>'}
          <div id="ce-areas"></div>
          <button class="btn-outline-sm gc-largo${kmLiberado ? '' : ' hidden'}" id="ce-nova-area" type="button">✏ Desenhar área no mapa</button>
          <div id="ce-desenho" class="ce-desenho hidden">
            <span id="ce-desenho-txt">Toque no mapa para marcar os cantos da área (pelo menos 3).</span>
            <div style="display:flex; gap:6px; margin-top:6px;">
              <button class="btn-primary" id="ce-area-ok" type="button" style="width:auto;">✔ Concluir área</button>
              <button class="btn-outline-sm" id="ce-area-desfazer" type="button">↶ Desfazer ponto</button>
              <button class="btn-outline-sm" id="ce-area-cancelar" type="button">Cancelar</button>
            </div>
          </div>

          <p class="cfg-secao ce-passo"><b>6</b> Motoboys: quanto cada um leva</p>
          <p class="gc-dica">Depende do ramo: pizza e lanche esfriam (2 ou 3 por vez); farmácia, mercado e roupas aguentam mais.</p>
          <div class="gc-linha">
            <div><label>Entregas por vez (cada motoboy)</label>
              <select id="ce-max-entregas">${[1, 2, 3, 4, 5, 6, 8, 10].map(n => `<option value="${n}" ${Number(loja.motoboyMaxEntregas || 3) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
            <div><label>Pode desviar da rota até (km)</label><input id="ce-desvio" inputmode="decimal" value="${String(loja.motoboyDesvioKm || 2.5).replace('.', ',')}" /></div>
          </div>
          <p class="gc-dica">O app do motoboy só deixa pegar mais um pedido se ele ainda tiver espaço e se o desvio no caminho for até esse valor. Acima disso, sugere reservar para a próxima saída.</p>

          <p class="cfg-secao ce-passo"><b>7</b> Texto no topo do cardápio (opcional)</p>
          <input id="ce-texto-taxa" maxlength="30" placeholder="Ex: R$ 5 a R$ 15 (vazio = automático)" value="${esc(loja.taxaEntregaTexto || '')}" />
        </div>
      </div>
      <div class="cfg-barra"><small data-sujo hidden>● Alterações não salvas</small><button class="btn-primary" type="button" id="ce-salvar">💾 Salvar</button></div>
    </div>
  `;
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
  const $ = (s) => overlay.querySelector(s);
  // Mapa, faixas, bairros e áreas não são campos do formulário: entram na conta do "não salvo" por aqui
  const cfg = ligarCfg(overlay, { extra: () => JSON.stringify([modo, local, faixas, bairros, areas]) });
  // 🛵 Chave "A loja faz entrega" (21/12/2026): grava na hora o modo padrão (sem entrega = 'retirada') e tira o "só hoje"
  const statusEntrega = () => {
    const l = AppState.lojaDados || {};
    const st = $('#ce-faz-entrega-st');
    const hoje = modoOperacaoAtual(l);
    const padraoSem = l.modoPadrao === 'retirada';
    st.textContent = padraoSem ? '🏪 Hoje os clientes só pedem para retirar na loja. As regras de frete abaixo ficam guardadas para quando você ligar de novo.'
      : hoje === 'retirada' ? '⏳ Só hoje está em "Só retirada" (volta sozinho amanhã de manhã).' : '';
    st.hidden = !st.textContent;
  };
  statusEntrega();
  $('#ce-faz-entrega').onchange = async (ev) => {
    const liga = ev.target.checked;
    const l = AppState.lojaDados || {};
    if (!liga && !confirm('Desligar a entrega? Os clientes só vão conseguir pedir para retirar na loja. Pedidos de entrega que já entraram continuam normais.')) { ev.target.checked = true; return; }
    const dados = { modoPadrao: liga ? (l.modoPadrao === 'propria' ? 'propria' : 'completo') : 'retirada', modoOperacao: null };
    ev.target.disabled = true;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId), dados);
      AppState.lojaDados = { ...AppState.lojaDados, ...dados };
      showToast(liga ? '🛵 Entrega ligada: os clientes já podem pedir entrega.' : '🏪 Entrega desligada: a loja aparece como "só retirada".', 5000);
      document.dispatchEvent(new CustomEvent('loja-atualizada'));
    } catch (err) {
      console.error(err);
      ev.target.checked = !liga;
      showToast(err.code === 'permission-denied' ? 'Só o dono da loja pode ligar ou desligar a entrega.' : 'Não foi possível mudar agora. Tente de novo.');
    } finally { ev.target.disabled = false; statusEntrega(); }
  };
  const fecharTudo = (forcar = false) => { cfg.fechar(forcar); if (!overlay.isConnected) document.body.style.overflow = ''; };
  $('#ce-fechar').onclick = () => fecharTudo();

  const lerFrete = () => ({
    modo,
    fixoCentavos: reaisParaCentavos($('#ce-fixo').value),
    faixas: faixas.map(x => ({ ateKm: Number(x.ateKm) || 0, centavos: Number(x.centavos) || 0 })).filter(x => x.ateKm > 0).sort((a, b) => a.ateKm - b.ateKm).slice(0, 12),
    gratisAcimaCentavos: reaisParaCentavos($('#ce-gratis-acima').value),
    bairros: bairros.map(b => ({ nome: b.nome.trim().slice(0, 60), centavos: Number(b.centavos) || 0 })).filter(b => b.nome).slice(0, 80),
    bairroOutrosCentavos: $('#ce-bairro-outros').value.trim() ? reaisParaCentavos($('#ce-bairro-outros').value) : null,
    baseCentavos: reaisParaCentavos($('#ce-base').value),
    kmInclusos: numero($('#ce-inclusos').value),
    porKmCentavos: reaisParaCentavos($('#ce-porkm').value),
    raioMaxKm: numero($('#ce-raio').value),
    adicionalAtivo: $('#ce-adic-ativo').checked,
    adicionalCentavos: reaisParaCentavos($('#ce-adic-valor').value),
    adicionalTexto: $('#ce-adic-texto').value.trim().slice(0, 30),
    noturnoAtivo: $('#ce-not-ativo').checked,
    noturnoCentavos: reaisParaCentavos($('#ce-not-valor').value),
    noturnoInicio: $('#ce-not-ini').value,
    noturnoFim: $('#ce-not-fim').value,
    areas: areas.map(a => ({
      nome: (a.nome || 'Área').trim().slice(0, 40) || 'Área',
      pontos: a.pontos.slice(0, 60).map(p => ({ lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 })),
      sempre: !!a.sempre, inicio: a.inicio, fim: a.fim
    }))
  });

  // ---- Mapa ----
  if (typeof L === 'undefined') {
    $('#ce-mapa').innerHTML = '<p style="padding:20px;">Mapa indisponível. Verifique a internet e reabra.</p>';
  }
  const centro = local || { lat: -23.55, lng: -46.63 };
  const mapa = typeof L !== 'undefined' ? L.map($('#ce-mapa')).setView([centro.lat, centro.lng], local ? 15 : 11) : null;
  let pino = null, circulo = null, pinoTeste = null;
  let camadaAreas = null, linhaDesenho = null;
  if (mapa) {
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapa);
    setTimeout(() => mapa.invalidateSize(), 150);
  }

  function desenhar() {
    queueMicrotask(() => cfg.atualizar()); // mapa e áreas mudam fora dos campos
    if (!mapa) return;
    if (local) {
      if (!pino) {
        pino = L.marker([local.lat, local.lng], { draggable: true, title: 'Loja' }).addTo(mapa).bindTooltip('🏪 Loja', { permanent: true, direction: 'top', offset: [-15, -10] });
        pino.on('dragend', () => { const p = pino.getLatLng(); local = { lat: p.lat, lng: p.lng }; desenhar(); preencherPeloMapa(); });
      } else pino.setLatLng([local.lat, local.lng]);
      const raioKm = numero($('#ce-raio').value) || 0;
      // círculo aproximado da área (raio em linha reta = raio de ruas / 1,35)
      if (circulo) circulo.remove();
      if (raioKm > 0) circulo = L.circle([local.lat, local.lng], { radius: (raioKm / 1.35) * 1000, color: '#16a34a', weight: 1, fillOpacity: 0.06 }).addTo(mapa);
    }
    atualizarTeste();
  }

  // Desenha as áreas sem entrega (vermelho) e a área que está sendo desenhada (tracejado)
  function desenharAreas() {
    queueMicrotask(() => cfg.atualizar()); // mapa e áreas mudam fora dos campos
    if (!mapa) return;
    if (camadaAreas) camadaAreas.remove();
    camadaAreas = L.layerGroup(areas.map(a => L.polygon(a.pontos.map(p => [p.lat, p.lng]), { color: '#dc2626', weight: 2, fillOpacity: 0.18 })
      .bindTooltip(`⛔ ${esc(a.nome)}${a.sempre ? '' : ` (${esc(a.inicio)}–${esc(a.fim)})`}`))).addTo(mapa);
    if (linhaDesenho) { linhaDesenho.remove(); linhaDesenho = null; }
    if (desenhando && desenhando.length) {
      linhaDesenho = L.layerGroup([
        L.polygon(desenhando.map(p => [p.lat, p.lng]), { color: '#dc2626', dashArray: '6 6', weight: 2, fillOpacity: 0.08 }),
        ...desenhando.map(p => L.circleMarker([p.lat, p.lng], { radius: 5, color: '#dc2626', fillOpacity: 1 }))
      ]).addTo(mapa);
    }
  }

  function listarAreas() {
    const box = $('#ce-areas');
    box.innerHTML = areas.length ? areas.map((a, i) => `
      <div class="ce-area">
        <div class="gc-linha">
          <div style="flex:2;"><label>Nome</label><input data-area="${i}" data-campo="nome" maxlength="40" value="${esc(a.nome)}" /></div>
          <div><label>Quando</label>
            <select data-area="${i}" data-campo="sempre">
              <option value="noite" ${a.sempre ? '' : 'selected'}>Num horário</option>
              <option value="sempre" ${a.sempre ? 'selected' : ''}>Sempre</option>
            </select>
          </div>
        </div>
        ${a.sempre ? '' : `
          <div class="gc-linha">
            <div><label>Das</label><input type="time" data-area="${i}" data-campo="inicio" value="${esc(a.inicio)}" /></div>
            <div><label>Até</label><input type="time" data-area="${i}" data-campo="fim" value="${esc(a.fim)}" /></div>
          </div>`}
        <button class="btn-outline-sm gc-perigo" type="button" data-remover-area="${i}">🗑 Remover área</button>
      </div>`).join('') : '<p class="gc-dica" style="margin:0 0 6px;">Nenhuma área bloqueada.</p>';
  }
  $('#ce-areas').addEventListener('input', (e) => {
    const i = e.target.dataset.area;
    if (i === undefined) return;
    const a = areas[Number(i)];
    const campo = e.target.dataset.campo;
    if (campo === 'sempre') { a.sempre = e.target.value === 'sempre'; listarAreas(); }
    else a[campo] = e.target.value;
    desenharAreas();
    atualizarTeste();
  });
  $('#ce-areas').addEventListener('change', (e) => { if (e.target.dataset.campo === 'sempre') e.target.dispatchEvent(new Event('input', { bubbles: true })); });
  $('#ce-areas').addEventListener('click', (e) => {
    const b = e.target.closest('[data-remover-area]');
    if (!b || !confirm(`Remover a área "${areas[Number(b.dataset.removerArea)].nome}"?`)) return;
    areas.splice(Number(b.dataset.removerArea), 1);
    listarAreas(); desenharAreas(); atualizarTeste();
  });

  const modoDesenho = (ligado) => {
    desenhando = ligado ? [] : null;
    $('#ce-desenho').classList.toggle('hidden', !ligado);
    $('#ce-nova-area').classList.toggle('hidden', ligado);
    $('#ce-desenho-txt').textContent = 'Toque no mapa para marcar os cantos da área (pelo menos 3).';
    desenharAreas();
    if (ligado) { $('#ce-mapa').scrollIntoView({ behavior: 'smooth', block: 'center' }); showToast('Toque no mapa, canto por canto, em volta da área.'); }
  };
  $('#ce-nova-area').onclick = () => {
    if (!mapa) { showToast('Mapa indisponível.'); return; }
    if (areas.length >= 20) { showToast('Limite de 20 áreas.'); return; }
    modoDesenho(true);
  };
  $('#ce-area-cancelar').onclick = () => modoDesenho(false);
  $('#ce-area-desfazer').onclick = () => { if (desenhando && desenhando.length) { desenhando.pop(); desenharAreas(); } };
  $('#ce-area-ok').onclick = () => {
    if (!desenhando || desenhando.length < 3) { showToast('Marque pelo menos 3 cantos no mapa.'); return; }
    areas.push({ nome: `Área ${areas.length + 1}`, pontos: desenhando, sempre: false, inicio: '20:00', fim: '06:00' });
    modoDesenho(false);
    listarAreas();
    desenharAreas();
    atualizarTeste();
    showToast('Área criada! Dê um nome, escolha o horário e toque em 💾 Salvar.');
  };

  function atualizarTeste() {
    const caixa = $('#ce-teste');
    if (!pontoTeste || !local) return;
    const r = calcularFrete({ localizacao: local, frete: lerFrete(), fusoHorario: loja.fusoHorario, recursos: loja.recursos }, pontoTeste);
    if (r.precisaBairro) { caixa.innerHTML = `📍 Ponto de teste a <strong>${r.distanciaKm} km</strong>: dentro da área. No modo <strong>por bairro</strong>, o valor sai do bairro que o cliente escreve (veja a tabela).`; return; }
    caixa.innerHTML = r.fora
      ? `📍 Ponto de teste a <strong>${r.distanciaKm} km</strong>: <strong style="color:var(--danger);">fora da área de entrega</strong>.`
      : r.bloqueado
      ? `📍 Ponto de teste a <strong>${r.distanciaKm} km</strong>: <strong style="color:var(--danger);">⛔ dentro de "${esc(r.area.nome)}" — sem entrega agora</strong> (cliente pode retirar na loja).`
      : `📍 Ponto de teste a <strong>${r.distanciaKm} km</strong>: frete de <strong>${formatarCentavos(r.freteCentavos)}</strong>${r.adicional ? ` (inclui ${esc(r.adicional)})` : ''}.`;
  }

  if (mapa) {
    mapa.on('click', (e) => {
      const p = { lat: e.latlng.lat, lng: e.latlng.lng };
      if (desenhando) {
        desenhando.push(p);
        $('#ce-desenho-txt').textContent = `${desenhando.length} canto(s) marcado(s).${desenhando.length >= 3 ? ' Toque em ✔ Concluir área quando terminar.' : ''}`;
        desenharAreas();
        return;
      }
      if ($('#ce-simular').checked && local) {
        pontoTeste = p;
        if (!pinoTeste) pinoTeste = L.circleMarker([p.lat, p.lng], { radius: 8, color: '#dc2626' }).addTo(mapa);
        else pinoTeste.setLatLng([p.lat, p.lng]);
        atualizarTeste();
      } else {
        local = p;
        desenhar();
        preencherPeloMapa();
      }
    });
  }
  overlay.addEventListener('input', (e) => {
    const i = e.target;
    if (i.dataset && i.dataset.bairro !== undefined) {
      const b = bairros[Number(i.dataset.bairro)];
      if (i.dataset.bcampo === 'nome') b.nome = i.value; else b.centavos = reaisParaCentavos(i.value) || 0;
    }
    if (i.dataset && i.dataset.faixa !== undefined) {
      const fx = faixas[Number(i.dataset.faixa)];
      if (i.dataset.fcampo === 'km') fx.ateKm = numero(i.value) || 0; else fx.centavos = reaisParaCentavos(i.value) || 0;
    }
    if (i.id === 'ce-raio') desenhar(); else atualizarTeste();
    mostrarExemplos();
  });
  // ---- Jeito de cobrar ----
  function mostrarModo() {
    overlay.querySelectorAll('[data-modo-campos]').forEach(d => d.classList.toggle('hidden', d.dataset.modoCampos !== modo));
    overlay.querySelectorAll('.ce-modo').forEach(l => l.classList.toggle('ativo', l.querySelector('input').value === modo));
    mostrarExemplos();
  }
  overlay.querySelectorAll('input[name="ce-modo"]').forEach(r => { r.onchange = () => { modo = r.value; mostrarModo(); atualizarTeste(); }; });
  function listarFaixas() {
    $('#ce-faixas').innerHTML = faixas.map((x, i) => `
      <div class="ce-faixa">
        <span>${i === 0 ? 'Até' : 'De ' + String(faixas[i - 1].ateKm).replace('.', ',') + ' até'}</span>
        <input data-faixa="${i}" data-fcampo="km" inputmode="decimal" value="${String(x.ateKm).replace('.', ',')}" aria-label="km" /><span>km:</span>
        <span>R$</span><input data-faixa="${i}" data-fcampo="valor" inputmode="decimal" value="${centavosTexto(x.centavos)}" aria-label="valor" />
        <button class="btn-outline-sm" type="button" data-rem-faixa="${i}" aria-label="Remover faixa">✕</button>
      </div>`).join('');
  }
  $('#ce-faixas').addEventListener('change', listarFaixas);
  $('#ce-faixas').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rem-faixa]');
    if (!b) return;
    if (faixas.length <= 1) { showToast('Deixe pelo menos uma faixa.'); return; }
    faixas.splice(Number(b.dataset.remFaixa), 1); listarFaixas(); mostrarExemplos(); atualizarTeste();
  });
  $('#ce-add-faixa').onclick = () => {
    if (faixas.length >= 12) return;
    const ult = faixas[faixas.length - 1] || { ateKm: 0, centavos: 500 };
    faixas.push({ ateKm: (Number(ult.ateKm) || 0) + 3, centavos: (Number(ult.centavos) || 0) + 300 });
    listarFaixas(); mostrarExemplos();
  };
  function listarBairros() {
    $('#ce-bairros').innerHTML = bairros.map((b, i) => `
      <div class="ce-faixa">
        <input data-bairro="${i}" data-bcampo="nome" maxlength="60" value="${esc(b.nome)}" placeholder="Nome do bairro" aria-label="bairro" style="flex:2;" />
        <span>R$</span><input data-bairro="${i}" data-bcampo="valor" inputmode="decimal" value="${centavosTexto(b.centavos)}" aria-label="valor" />
        <button class="btn-outline-sm" type="button" data-rem-bairro="${i}" aria-label="Remover bairro">✕</button>
      </div>`).join('');
  }
  $('#ce-bairros').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rem-bairro]');
    if (!b) return;
    bairros.splice(Number(b.dataset.remBairro), 1); listarBairros(); mostrarExemplos();
  });
  $('#ce-add-bairro').onclick = () => {
    if (bairros.length >= 80) { showToast('Limite de 80 bairros.'); return; }
    bairros.push({ nome: '', centavos: (bairros[bairros.length - 1] || { centavos: 500 }).centavos });
    listarBairros();
    const ult = $('#ce-bairros').querySelector('.ce-faixa:last-child input');
    if (ult) ult.focus();
  };
  listarBairros();
  // Tabela "quanto o cliente paga" — o jeito mais fácil de entender a regra
  function mostrarExemplos() {
    const fr = lerFrete();
    const raio = Number(fr.raioMaxKm) || 0;
    const kms = [...new Set([1, 2, 3, 5, 8, 12].filter(k => !raio || k <= raio).concat(raio ? [raio] : []))].sort((a, b) => a - b).slice(0, 6);
    const valor = (k) => { const v = valorFreteKm(fr, k); return v === 0 ? 'Grátis' : (v == null || Number.isNaN(v) ? '—' : formatarCentavos(v)); };
    // Quanto o motoboy ganha na mesma distância (regra do menu "Repasse dos motoboys")
    const lojaSim = { frete: fr };
    const motoboy = (p) => formatarCentavos(calcularRepasse(loja.repasse, p, lojaSim));
    if (fr.modo === 'bairro') {
      const lista = fr.bairros.slice(0, 12);
      $('#ce-exemplos').innerHTML = `<strong>Quanto o cliente paga (e o motoboy ganha):</strong>
        <div class="ce-exemplos-grade">${lista.map(b => `<div><span>${esc(b.nome)}</span><b>${b.centavos ? formatarCentavos(b.centavos) : 'Grátis'}</b><small>🛵 ${motoboy({ freteCentavos: b.centavos, bairro: b.nome })}</small></div>`).join('') || '<div><span>Nenhum bairro</span><b>—</b></div>'}
        <div class="${fr.bairroOutrosCentavos == null ? 'fora' : ''}"><span>Outros bairros</span><b>${fr.bairroOutrosCentavos == null ? 'não entrega' : formatarCentavos(fr.bairroOutrosCentavos)}</b></div></div>
        ${Number(fr.gratisAcimaCentavos) > 0 ? `<small>🎁 Pedidos a partir de ${formatarCentavos(fr.gratisAcimaCentavos)}: entrega grátis.</small>` : ''}`;
      return;
    }
    $('#ce-exemplos').innerHTML = `<strong>Quanto o cliente paga (e o motoboy ganha):</strong>
      <div class="ce-exemplos-grade">${kms.map(k => `<div><span>${String(k).replace('.', ',')} km</span><b>${valor(k)}</b><small>🛵 ${motoboy({ freteCentavos: valorFreteKm(fr, k), distanciaKm: k })}</small></div>`).join('')}
      ${raio ? `<div class="fora"><span>+${String(raio).replace('.', ',')} km</span><b>não entrega</b></div>` : ''}</div>
      ${Number(fr.gratisAcimaCentavos) > 0 && fr.modo !== 'gratis' ? `<small>🎁 Pedidos a partir de ${formatarCentavos(fr.gratisAcimaCentavos)}: entrega grátis.</small>` : ''}
      ${(fr.adicionalAtivo || fr.noturnoAtivo) ? '<small>+ adicionais (chuva / noturno) quando estiverem ligados.</small>' : ''}`;
  }

  // ---- Endereço da loja (escrever ↔ mapa) ----
  const statusEnd = (t) => { $('#ce-end-status').innerHTML = t; };
  const lerEndereco = () => ({
    cep: $('#ce-cep').value.replace(/\D/g, '').slice(0, 8), rua: $('#ce-rua').value.trim().slice(0, 80), numero: $('#ce-num').value.trim().slice(0, 10),
    bairro: $('#ce-bairro').value.trim().slice(0, 60), cidade: $('#ce-cidade').value.trim().slice(0, 60), uf: $('#ce-uf').value.trim().toUpperCase().slice(0, 2)
  });
  const textoEndereco = (e) => [[e.rua, e.numero].filter(Boolean).join(', '), e.bairro, [e.cidade, e.uf].filter(Boolean).join('/')].filter(Boolean).join(' - ');
  // Busca o CEP assim que o 8º número é digitado (no celular o "sair do campo" quase nunca acontece)
  let ultimoCep = '';
  const buscarCepLoja = async () => {
    const cep = $('#ce-cep').value.replace(/\D/g, '').slice(0, 8);
    $('#ce-cep').value = cep.length > 5 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : cep;
    if (cep.length !== 8 || cep === ultimoCep) return;
    ultimoCep = cep;
    statusEnd('🔎 Buscando o CEP...');
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const d = await r.json();
      if (d.erro) { statusEnd('CEP não encontrado. Confira os números.'); return; }
      if (d.logradouro) $('#ce-rua').value = d.logradouro;
      if (d.bairro) $('#ce-bairro').value = d.bairro;
      if (d.localidade) $('#ce-cidade').value = d.localidade;
      if (d.uf) $('#ce-uf').value = d.uf;
      statusEnd('✅ CEP encontrado. Coloque o número e toque em 🔎 Achar no mapa.');
      $('#ce-num').focus();
    } catch (_) { ultimoCep = ''; statusEnd('Sem internet para buscar o CEP. Preencha à mão.'); }
  };
  $('#ce-cep').addEventListener('input', buscarCepLoja);
  $('#ce-cep').addEventListener('blur', buscarCepLoja);
  $('#ce-achar').onclick = async () => {
    const e = lerEndereco();
    if (!e.rua || !e.cidade) { statusEnd('Preencha pelo menos a rua e a cidade (ou o CEP).'); return; }
    statusEnd('🔎 Procurando no mapa...');
    const tentar = async (params) => {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&${new URLSearchParams(params)}`, { headers: { 'Accept-Language': 'pt-BR' } });
      const d = await r.json();
      return d && d[0] ? { lat: Number(d[0].lat), lng: Number(d[0].lon) } : null;
    };
    try {
      const p = await tentar({ street: [e.numero, e.rua].filter(Boolean).join(' '), city: e.cidade, state: e.uf, ...(e.cep ? { postalcode: e.cep.replace(/^(\d{5})(\d{3})$/, '$1-$2') } : {}) })
        || await tentar({ street: e.rua, city: e.cidade, state: e.uf })
        || await tentar({ q: textoEndereco(e) });
      if (!p) { statusEnd('Não achei esse endereço no mapa. Toque no mapa onde fica a loja.'); return; }
      local = p;
      if (mapa) mapa.setView([p.lat, p.lng], 17);
      desenhar();
      statusEnd('📍 Achei! Confira se o pino está na porta da loja — se não estiver, arraste o pino.');
    } catch (_) { statusEnd('Sem internet para procurar. Toque no mapa onde fica a loja.'); }
  };
  // Tocou/arrastou no mapa: preenche o endereço escrito sozinho
  let ultimaBuscaReversa = 0;
  async function preencherPeloMapa() {
    if (!local) return;
    const minha = ++ultimaBuscaReversa;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=18&addressdetails=1&lat=${local.lat}&lon=${local.lng}`, { headers: { 'Accept-Language': 'pt-BR' } });
      const d = await r.json();
      if (minha !== ultimaBuscaReversa || !d || !d.address) return;
      const a = d.address;
      const uf = (a['ISO3166-2-lvl4'] || '').replace(/^BR-/, '');
      if (a.road && $('#ce-rua').value.trim().toLowerCase() !== a.road.toLowerCase()) $('#ce-num').value = ''; // outra rua: o número antigo não vale
      if (a.road) $('#ce-rua').value = a.road;
      let bairro = a.suburb || a.neighbourhood || a.quarter || a.city_district || a.residential || a.borough || a.district || a.hamlet;
      // O mapa não sabe o bairro? O CEP da rua sabe (ViaCEP)
      const cepMapa = String(a.postcode || '').replace(/\D/g, '');
      if (!bairro && cepMapa.length === 8) { try { const v = await (await fetch(`https://viacep.com.br/ws/${cepMapa}/json/`)).json(); if (v && !v.erro) bairro = v.bairro || ''; } catch (_) {} }
      if (minha !== ultimaBuscaReversa) return;
      if (bairro) $('#ce-bairro').value = bairro;
      const cidade = a.city || a.town || a.village || a.municipality;
      if (cidade) $('#ce-cidade').value = cidade;
      if (uf) $('#ce-uf').value = uf;
      if (a.postcode) $('#ce-cep').value = a.postcode;
      const resumo = [a.road, bairro, [cidade, uf].filter(Boolean).join('/')].filter(Boolean).join(' – ');
      statusEnd(`<span class="ce-pergunta">📍 Preenchemos pelo mapa: <strong>${esc(resumo || 'local marcado')}</strong>.<br><strong>O endereço está certo?</strong> Coloque só o <strong>número</strong>.</span>
        <span class="ce-pergunta-botoes"><button type="button" class="btn-primary" data-end-ok style="width:auto;">✅ Sim, está certo</button>
        <button type="button" class="btn-outline-sm" data-end-corrigir>✏️ Corrigir</button></span>`);
      const st = $('#ce-end-status');
      st.querySelector('[data-end-ok]').onclick = () => {
        if (!$('#ce-num').value.trim()) { showToast('Coloque o número da loja.'); $('#ce-num').focus(); return; }
        statusEnd('✅ Endereço confirmado. Toque em 💾 Salvar para guardar.');
      };
      st.querySelector('[data-end-corrigir]').onclick = () => { statusEnd('✏️ Corrija os campos acima ou arraste o pino até a porta da loja.'); $('#ce-rua').focus(); };
      if (!$('#ce-num').value.trim()) $('#ce-num').focus({ preventScroll: true });
    } catch (_) { /* sem internet: o endereço escrito fica como está */ }
  }

  $('#ce-gps').onclick = () => {
    if (!navigator.geolocation) { showToast('GPS indisponível neste aparelho.'); return; }
    showToast('Buscando sua localização...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        local = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (mapa) mapa.setView([local.lat, local.lng], 17);
        desenhar();
        preencherPeloMapa();
      },
      () => showToast('Não foi possível obter a localização. Toque no mapa para marcar.'),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  $('#ce-salvar').onclick = async () => {
    const frete = lerFrete();
    if (!local) { showToast('Marque no mapa onde fica a loja.'); return; }
    if ([frete.baseCentavos, frete.porKmCentavos, frete.adicionalCentavos, frete.fixoCentavos, frete.gratisAcimaCentavos].includes(null)) { showToast('Confira os valores em R$ (use o formato 5,00).'); return; }
    if (frete.modo === 'faixas' && !frete.faixas.length) { showToast('Preencha pelo menos uma faixa de km.'); return; }
    if (frete.modo === 'bairro' && !frete.bairros.length) { showToast('Escreva pelo menos um bairro com o valor.'); return; }
    if (frete.modo === 'bairro' && $('#ce-bairro-outros').value.trim() && frete.bairroOutrosCentavos === null) { showToast('Confira o valor de "Outros bairros" (formato 8,00).'); return; }
    const endereco = lerEndereco();
    const enderecoTexto = textoEndereco(endereco);
    if ($('#ce-mostrar').checked && !endereco.rua) { showToast('Para mostrar o endereço aos clientes, preencha a rua.'); return; }
    if (frete.kmInclusos === null || frete.raioMaxKm === null || frete.raioMaxKm <= 0) { showToast('Confira os campos de km (o raio de entrega precisa ser maior que zero).'); return; }
    if (frete.noturnoCentavos === null) { showToast('Confira o valor do adicional noturno (formato 3,00).'); return; }
    if (frete.noturnoAtivo && (!horaOk(frete.noturnoInicio) || !horaOk(frete.noturnoFim) || frete.noturnoInicio === frete.noturnoFim)) { showToast('Confira o horário do adicional noturno.'); return; }
    const areaRuim = frete.areas.find(a => !a.sempre && (!horaOk(a.inicio) || !horaOk(a.fim) || a.inicio === a.fim));
    if (areaRuim) { showToast(`Confira o horário da área "${areaRuim.nome}".`); return; }
    if (desenhando) { showToast('Termine (✔ Concluir área) ou cancele o desenho antes de salvar.'); return; }
    const motoboyMaxEntregas = Math.round(Number($('#ce-max-entregas').value) || 3);
    const motoboyDesvioKm = Number(String($('#ce-desvio').value).replace(',', '.'));
    if (!(motoboyDesvioKm >= 0.5 && motoboyDesvioKm <= 20)) { showToast('O desvio dos motoboys precisa ficar entre 0,5 e 20 km.'); return; }
    const btn = $('#ce-salvar');
    btn.disabled = true;
    try {
      const textoTaxa = $('#ce-texto-taxa').value.trim().slice(0, 30);
      await updateDoc(doc(db, 'lojas', AppState.lojaId), {
        localizacao: { lat: local.lat, lng: local.lng },
        frete,
        taxaEntregaTexto: textoTaxa || null,
        endereco, enderecoTexto: enderecoTexto || null, mostrarEndereco: $('#ce-mostrar').checked,
        motoboyMaxEntregas, motoboyDesvioKm
      });
      AppState.lojaDados = { ...AppState.lojaDados, localizacao: local, frete, taxaEntregaTexto: textoTaxa || null, endereco, enderecoTexto: enderecoTexto || null, mostrarEndereco: $('#ce-mostrar').checked, motoboyMaxEntregas, motoboyDesvioKm };
      showToast('✅ Configuração de entrega salva!');
      document.dispatchEvent(new CustomEvent('loja-atualizada'));
      fecharTudo(true); // deu tudo certo: volta para o menu do painel
    } catch (err) {
      console.error(err);
      showToast(err.code === 'permission-denied' ? 'Só o dono da loja pode alterar o frete.' : 'Erro ao salvar. Tente de novo.');
    } finally {
      btn.disabled = false;
    }
  };

  desenhar();
  listarAreas();
  desenharAreas();
  listarFaixas();
  mostrarModo();
  if (mapa && areas.length && !local) mapa.fitBounds(L.polygon(areas[0].pontos.map(p => [p.lat, p.lng])).getBounds());
  cfg.limpar(); // faixas e bairros acabaram de ser desenhados: o ponto de partida do "não salvo" é aqui
}
