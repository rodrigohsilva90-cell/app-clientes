// Cartão "Primeiros passos" do painel do dono: 1. Endereço → 2. Horário → 3. Logo e cor → 4. Produtos → 5. Taxa de frete
// → 6. Chave Pix → 7. Cadastrar equipe (pedido do dono, 20/12/2026) → 8. Abrir o caixa CX1. Cada passo se marca sozinho quando a loja já tem aquilo; com todos feitos o cartão some.
import { db, esc } from './config.js';
import { AppState } from './router.js';
import { icone } from './ui.js';
import { coordsValidas } from './frete.js';
import { pixLoja } from './pix-loja.js';
import { doc, collection, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const CHAVE_OCULTO = (lojaId) => `onb_oculto_${lojaId}`;

export function montarOnboarding(box, acoes) {
  if (!box) return () => {};
  try { if (localStorage.getItem(CHAVE_OCULTO(AppState.lojaId)) === '1') { box.remove(); return () => {}; } } catch (_) {}
  const st = { loja: AppState.lojaDados || {}, produtos: null, estado: null, equipe: null };
  const parar = [];
  const pararTudo = () => { parar.splice(0).forEach(f => { try { f(); } catch (_) {} }); };
  const ouvir = (ref, cb) => parar.push(onSnapshot(ref, (s) => { cb(s.exists() ? s.data() : null); desenhar(); }, () => {}));
  ouvir(doc(db, 'lojas', AppState.lojaId), (d) => { if (d) st.loja = { ...(AppState.lojaDados || {}), ...d }; });
  ouvir(doc(db, 'lojas', AppState.lojaId, 'publico', 'cardapio_completo'), (d) => { st.produtos = Array.isArray(d && d.produtos) ? d.produtos.length : 0; });
  ouvir(doc(db, 'lojas', AppState.lojaId, 'publico', 'estado'), (d) => { st.estado = d || {}; });
  // 👥 Equipe: conta quem não é o dono (nem o acesso do suporte) e os motoboys (ficam em entregadores)
  const contagem = { equipe: null, motoboys: null };
  const somar = () => { st.equipe = contagem.equipe === null || contagem.motoboys === null ? null : contagem.equipe + contagem.motoboys; desenhar(); };
  parar.push(onSnapshot(collection(db, 'lojas', AppState.lojaId, 'equipe'), (s) => {
    contagem.equipe = s.docs.filter(d => { const x = d.data() || {}; return (x.papel || 'balcao') !== 'dono' && x.suporte !== true; }).length; somar();
  }, () => { contagem.equipe = 0; somar(); }));
  parar.push(onSnapshot(collection(db, 'lojas', AppState.lojaId, 'entregadores'), (s) => { contagem.motoboys = s.size; somar(); }, () => { contagem.motoboys = 0; somar(); }));

  function desenhar() {
    if (!box.isConnected) { pararTudo(); return; }
    const l = st.loja || {};
    const passos = [
      { id: 'endereco', titulo: 'Endereço da loja', dica: 'Para o frete e o mapa', ic: 'mapa', feito: coordsValidas(l.localizacao) },
      { id: 'horario', titulo: 'Horário', dica: 'Quando a loja abre', ic: 'relogio', feito: Boolean(l.horarios) },
      { id: 'aparencia', titulo: 'Logo e cor', dica: 'A cara da sua loja', ic: 'paleta', feito: Boolean(l.logoUrl && l.corPrimaria) },
      { id: 'produtos', titulo: 'Produtos', dica: 'Cadastre o cardápio', ic: 'lista', feito: st.produtos > 0 },
      { id: 'frete', titulo: 'Taxa de frete', dica: 'Quanto cobrar na entrega', ic: 'rota', feito: Boolean(l.frete && l.frete.modo) },
      { id: 'pix', titulo: 'Chave Pix', dica: 'QR com o valor certo', ic: 'pix', feito: Boolean(pixLoja(l)) },
      { id: 'equipe', titulo: 'Cadastrar equipe', dica: 'Balcão, cozinha, motoboys', ic: 'usuario', feito: st.equipe > 0 },
      { id: 'caixa', titulo: 'Abrir caixa CX1', dica: 'Comece a vender', ic: 'caixa', feito: Boolean(st.estado && (st.estado.caixaAberto || st.estado.ultimoNumeroTurno || st.estado.turnoId)) }
    ];
    // Ainda carregando produtos/caixa: não mostra nada para não piscar
    if (st.produtos === null || st.estado === null || st.equipe === null) return;
    const feitos = passos.filter(p => p.feito).length;
    if (feitos === passos.length) { pararTudo(); box.remove(); return; }
    const pct = Math.round((feitos / passos.length) * 100);
    box.innerHTML = `<div class="dp-onboarding">
      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
        <div><h3>${icone('loja')} Primeiros passos da ${esc(l.nome || 'loja')}</h3><small class="gc-dica">${feitos} de ${passos.length} prontos · toque no passo para fazer</small></div>
        <button type="button" class="btn-outline-sm" data-onb-ocultar title="Esconder este cartão">${icone('fechar', 'Esconder')}</button>
      </div>
      <div class="dp-onb-barra" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div style="width:${pct}%"></div></div>
      <div class="dp-onb-passos">${passos.map((p, i) => `<button type="button" class="dp-onb-passo${p.feito ? ' feito' : ''}" data-onb="${p.id}" ${p.feito ? 'disabled' : ''}>
        <span class="dp-onb-num">${p.feito ? '✓' : i + 1}</span><strong>${icone(p.ic)} ${p.titulo}</strong><small>${p.feito ? 'Feito' : p.dica}</small></button>`).join('')}</div>
    </div>`;
    box.querySelectorAll('[data-onb]').forEach(b => b.onclick = () => { const f = acoes[b.dataset.onb]; if (f) f(); });
    box.querySelector('[data-onb-ocultar]').onclick = () => { try { localStorage.setItem(CHAVE_OCULTO(AppState.lojaId), '1'); } catch (_) {} pararTudo(); box.remove(); };
  }
  return pararTudo;
}
