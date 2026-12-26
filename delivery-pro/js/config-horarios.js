// Painel do dono: horário de funcionamento por dia da semana (até 2 faixas por dia)
import { db, showToast } from './config.js';
import { AppState } from './router.js';
import { DIAS, NOMES_DIA, situacaoLoja, agoraNoFuso } from './horario.js';
import { cabecalhoCfg, barraCfg, ligarCfg } from './ui.js';
import { doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const ORDEM = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];
const CURTO = { seg: 'Seg', ter: 'Ter', qua: 'Qua', qui: 'Qui', sex: 'Sex', sab: 'Sáb', dom: 'Dom' };

export function abrirConfigHorarios() {
  const atuais = AppState.lojaDados.horarios || {};
  const hojeChave = DIAS[agoraNoFuso(AppState.lojaDados.fusoHorario || 'America/Sao_Paulo', new Date()).dia];
  const linha = (dia) => {
    const faixas = atuais[dia] || [];
    const f1 = faixas[0] || { abre: '18:00', fecha: '23:00' };
    const f2 = faixas[1] || null;
    return `
      <div class="hr2-dia${dia === hojeChave ? ' hoje' : ''}" data-dia="${dia}">
        <label class="hr2-nome"><input type="checkbox" data-abre ${faixas.length ? 'checked' : ''} aria-label="Abre ${NOMES_DIA[dia]}" /><i aria-hidden="true"></i><span>${CURTO[dia]}${dia === hojeChave ? '<small class="hr2-hoje-tag">HOJE</small>' : ''}</span></label>
        <div class="hr2-faixas">
          <span class="hr2-fechado-txt">Fechado</span>
          <div class="hr2-faixa"><input type="time" data-a="1" value="${f1.abre}" aria-label="${NOMES_DIA[dia]}: abre" /> até <input type="time" data-f="1" value="${f1.fecha}" aria-label="${NOMES_DIA[dia]}: fecha" />
            <button type="button" data-mais title="Adicionar 2º horário" aria-label="Adicionar 2º horário" ${f2 ? 'hidden' : ''}>＋</button></div>
          <div class="hr2-faixa" data-segunda ${f2 ? '' : 'hidden'}><input type="time" data-a="2" value="${f2 ? f2.abre : '11:00'}" aria-label="${NOMES_DIA[dia]}: abre (2º)" /> até <input type="time" data-f="2" value="${f2 ? f2.fecha : '14:00'}" aria-label="${NOMES_DIA[dia]}: fecha (2º)" />
            <button type="button" data-tirar title="Remover 2º horário" aria-label="Remover 2º horário">✕</button></div>
        </div>
      </div>`;
  };

  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia dp-forma';
  overlay.innerHTML = `
    <form class="card gc-form cfg-janela" novalidate>
      ${cabecalhoCfg('🕒', 'Horário de funcionamento', 'Fora destes horários o cardápio mostra "Fechado" e não aceita pedidos.')}
      <div class="cfg-rolagem">
        <div class="hr2-hoje" id="hr-hoje"></div>
        <div id="hr-lista" style="margin-top:6px">${ORDEM.map(linha).join('')}</div>
        <div class="hr2-acoes">
          <button type="button" class="btn-outline-sm" id="hr-copiar">📋 Copiar segunda para todos os dias</button>
        </div>
        <p class="cfg-ajuda">Toque na chave do dia para abrir ou fechar. ＋ coloca um 2º horário (ex.: almoço e jantar). Se fechar depois da meia-noite, é só colocar o horário (ex.: 18:00 até 02:00).</p>
        <p class="cfg-ajuda" id="hr-previa"></p>
      </div>
      ${barraCfg('💾 Salvar horários')}
    </form>
  `;
  document.body.appendChild(overlay);
  const $ = (s) => overlay.querySelector(s);
  const cfg = ligarCfg(overlay, { extra: () => [...overlay.querySelectorAll('[data-segunda]')].map(x => x.hidden ? 0 : 1).join('') });

  const ler = () => {
    const horarios = {};
    overlay.querySelectorAll('.hr2-dia').forEach(el => {
      const dia = el.dataset.dia;
      if (!el.querySelector('[data-abre]').checked) { horarios[dia] = []; return; }
      const faixas = [{ abre: el.querySelector('[data-a="1"]').value, fecha: el.querySelector('[data-f="1"]').value }];
      if (!el.querySelector('[data-segunda]').hidden) {
        faixas.push({ abre: el.querySelector('[data-a="2"]').value, fecha: el.querySelector('[data-f="2"]').value });
      }
      horarios[dia] = faixas;
    });
    return horarios;
  };
  const previa = () => {
    const h = ler();
    const s = situacaoLoja({ ...AppState.lojaDados, horarios: h }, null);
    $('#hr-previa').textContent = `Com estes horários, agora o cardápio mostraria: "${s.texto}".`;
    const hoje = h[hojeChave] || [];
    const caixa = $('#hr-hoje');
    caixa.classList.toggle('fechada', !hoje.length);
    caixa.textContent = hoje.length
      ? `🟢 Hoje (${NOMES_DIA[hojeChave]}): aberto ${[...hoje].sort((x, y) => (x.abre || '').localeCompare(y.abre || '')).map(f => `das ${f.abre || '--:--'} às ${f.fecha || '--:--'}`).join(' e ')}`
      : `🔴 Hoje (${NOMES_DIA[hojeChave]}): fechado o dia todo`;
    cfg.atualizar();
  };

  overlay.querySelectorAll('.hr2-dia').forEach(el => {
    const atualizarAtivo = () => el.classList.toggle('fechado', !el.querySelector('[data-abre]').checked);
    el.querySelector('[data-abre]').onchange = () => { atualizarAtivo(); previa(); };
    el.querySelector('[data-mais]').onclick = () => {
      el.querySelector('[data-segunda]').hidden = false;
      el.querySelector('[data-mais]').hidden = true;
      previa();
    };
    el.querySelector('[data-tirar]').onclick = () => {
      el.querySelector('[data-segunda]').hidden = true;
      el.querySelector('[data-mais]').hidden = false;
      previa();
    };
    el.querySelectorAll('input[type="time"]').forEach(i => i.oninput = previa);
    atualizarAtivo();
  });

  $('#hr-copiar').onclick = () => {
    const base = overlay.querySelector('.hr2-dia[data-dia="seg"]');
    const valores = [...base.querySelectorAll('input[type="time"]')].map(i => i.value);
    const temSegunda = !base.querySelector('[data-segunda]').hidden;
    let n = 0;
    overlay.querySelectorAll('.hr2-dia').forEach(el => {
      if (el === base || !el.querySelector('[data-abre]').checked) return;
      el.querySelectorAll('input[type="time"]').forEach((i, x) => { i.value = valores[x]; });
      el.querySelector('[data-segunda]').hidden = !temSegunda;
      el.querySelector('[data-mais]').hidden = temSegunda;
      n++;
    });
    previa();
    showToast(n ? `Horário de segunda copiado para ${n} dia(s) abertos. Confira e toque em Salvar.` : 'Ligue a chave dos dias que abrem para copiar.');
  };

  overlay.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const horarios = ler();
    for (const dia of DIAS) {
      for (const f of horarios[dia]) {
        if (!f.abre || !f.fecha) { showToast(`Preencha os horários de ${NOMES_DIA[dia]}.`); return; }
      }
    }
    if (!DIAS.some(d => horarios[d].length)) {
      if (!confirm('Nenhum dia marcado: a loja ficará sempre fechada. Continuar?')) return;
    }
    btn.disabled = true;
    try {
      await updateDoc(doc(db, 'lojas', AppState.lojaId), { horarios, fusoHorario: 'America/Sao_Paulo' });
      AppState.lojaDados = { ...AppState.lojaDados, horarios, fusoHorario: 'America/Sao_Paulo' };
      showToast('Horários salvos!');
      cfg.fechar(true);
      document.dispatchEvent(new CustomEvent('loja-atualizada'));
    } catch (err) {
      console.error(err);
      showToast(err.code === 'permission-denied' ? 'Só o dono pode alterar os horários.' : 'Erro ao salvar.');
      btn.disabled = false;
    }
  };
  previa();
}
