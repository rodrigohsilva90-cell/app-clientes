// Tela "Equipe" do dono: lista, adiciona e remove balcão, cozinha, garçom e entregadores.
// Quem cria os logins é o Worker (/api/equipe), depois de conferir que o pedido vem do dono.
import { db, auth, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { limitesLoja, temPro } from './plano.js';
import { collection, getDocs } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const FUNCOES = {
  balcao: { nome: 'Balcão', icone: '🧾', dica: 'Pedidos, caixa e pedido de balcão' },
  cozinha: { nome: 'Cozinha', icone: '🍳', dica: 'Só a tela da cozinha, sem valores' },
  garcom: { nome: 'Garçom', icone: '🍽', dica: 'Só as mesas: lança rodadas e pede a conta' },
  entregador: { nome: 'Entregador', icone: '🛵', dica: 'App do motoboy com GPS' },
  dono: { nome: 'Dono', icone: '👑', dica: 'Acesso completo' }
};

const salaoLigado = () => Boolean(AppState.lojaDados.salao && AppState.lojaDados.salao.ativo);

async function chamarApi(corpo) {
  const token = await auth.currentUser.getIdToken();
  const resp = await fetch('/api/equipe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ lojaId: AppState.lojaId, slug: AppState.slug, ...corpo })
  });
  const r = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(r.erro || 'Não foi possível concluir. Tente novamente.');
  return r;
}

export function abrirEquipe() {
  const campo = 'width:100%; padding:10px; margin:4px 0 10px; border:1px solid var(--border); border-radius:8px; font-size:15px;';
  const rotulo = 'display:block; font-size:13px; font-weight:600;';
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay';
  overlay.innerHTML = `
    <div class="card" style="max-width:520px; width:100%; max-height:94vh; overflow-y:auto; margin:0;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
        <h3>👥 Equipe da loja</h3>
        <button class="btn-outline-sm" data-fechar>✕</button>
      </div>
      <div id="eq-lista"><p class="gc-dica">Carregando...</p></div>

      <h4 style="margin:18px 0 6px;">➕ Adicionar pessoa</h4>
      <form id="eq-form" novalidate>
        <label style="${rotulo}">Função</label>
        <div class="eq-funcoes">
          ${['balcao', 'cozinha', 'garcom', 'entregador'].map((f, i) => `
            <label><input type="radio" name="papel" value="${f}" ${i === 0 ? 'checked' : ''} />
              <span>${FUNCOES[f].icone} <strong>${FUNCOES[f].nome}</strong><small>${FUNCOES[f].dica}${f === 'garcom' && !salaoLigado() ? ' · precisa ligar o Salão e mesas' : ''}</small></span>
            </label>`).join('')}
        </div>
        <div class="eq-aviso-salao" data-aviso-salao hidden>
          <p>🍽 <strong>Para ter garçom, ligue primeiro o Salão e mesas.</strong> É lá que você escolhe quantas mesas tem e se cobra os 10%. Depois volte aqui e cadastre o garçom.</p>
          <button type="button" class="btn-primary" data-ligar-salao style="width:auto;">Ligar agora</button>
        </div>
        <label style="${rotulo}">Nome</label>
        <input name="nome" maxlength="60" placeholder="Ex: Maria" style="${campo}" />
        <label style="${rotulo}">E-mail da pessoa</label>
        <input name="email" type="email" placeholder="maria@email.com" autocomplete="off" style="${campo}" />
        <label style="${rotulo}">Senha inicial (mínimo 6)</label>
        <input name="senha" type="text" placeholder="A pessoa pode trocar depois" autocomplete="off" style="${campo}" />
        <button class="btn-primary" type="submit">Adicionar à equipe</button>
      </form>
      <div id="eq-resultado"></div>
    </div>
  `;
  document.body.appendChild(overlay);
  const $ = (s) => overlay.querySelector(s);
  $('[data-fechar]').onclick = () => overlay.remove();

  // Garçom com o salão desligado: avisa e leva para ligar (não cadastra um garçom que não teria tela para usar)
  const avisoSalao = $('[data-aviso-salao]');
  const conferirGarcom = () => {
    const escolheuGarcom = $('#eq-form').papel.value === 'garcom';
    avisoSalao.hidden = !(escolheuGarcom && !salaoLigado());
    $('#eq-form button[type="submit"]').disabled = escolheuGarcom && !salaoLigado();
    if (!avisoSalao.hidden) avisoSalao.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  overlay.querySelectorAll('input[name="papel"]').forEach(r => r.addEventListener('change', conferirGarcom));
  $('[data-ligar-salao]').onclick = async () => {
    const { exigirPro } = await import('./assinatura.js');
    if (!exigirPro('O salão com mesas (garçom)')) return;
    overlay.remove();
    (await import('./config-salao.js')).abrirConfigSalao();
  };

  async function carregarLista() {
    const lista = $('#eq-lista');
    try {
      const [eq, ent] = await Promise.all([
        getDocs(collection(db, 'lojas', AppState.lojaId, 'equipe')),
        getDocs(collection(db, 'lojas', AppState.lojaId, 'entregadores'))
      ]);
      // 🆘 Suporte remoto (acesso temporário): aparece à parte, não conta no limite e some quando o tempo acaba
      const suporteAtivo = eq.docs.map(d => d.data()).find(x => x.suporte === true && Number(x.suporteAteMs) > Date.now());
      const pessoas = [
        ...eq.docs.filter(d => d.data().suporte !== true).map(d => ({ uid: d.id, tipo: 'equipe', papel: d.data().papel || 'balcao', ...d.data() })),
        ...ent.docs.map(d => ({ uid: d.id, tipo: 'entregadores', papel: 'entregador', ...d.data() }))
      ];
      // Uso do plano: funcionários (sem o dono) e motoboys
      const lim = limitesLoja(AppState.lojaDados);
      const nEq = pessoas.filter(p => p.tipo === 'equipe' && p.papel !== 'dono').length;
      const nMoto = pessoas.filter(p => p.tipo === 'entregadores').length;
      const cheio = (n, max) => (n >= max ? ' <b class="eq-cheio">(limite)</b>' : '');
      const resumo = `<div class="eq-plano">
          <span>👥 Funcionários: <strong>${nEq} de ${lim.equipe}</strong>${cheio(nEq, lim.equipe)}</span>
          <span>🛵 Motoboys: <strong>${nMoto} de ${lim.motoboys}</strong>${cheio(nMoto, lim.motoboys)}</span>
          <small>Plano ${temPro(AppState.lojaDados) ? 'Pro' : 'Essencial'}. O dono não conta no limite.${!temPro(AppState.lojaDados) ? ' Para cadastrar mais pessoas, mude para o plano Pro.' : ''}</small>
        </div>`;
      const linhaSuporte = suporteAtivo ? `<div class="eq-pessoa"><div><strong>🆘 Suporte Delivery Pro</strong> <small>(temporário)</small><div class="gc-dica" style="margin:2px 0 0;">Acesso de suporte até ${new Date(Number(suporteAtivo.suporteAteMs)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Para encerrar: ⚙ Configurações → 🆘 Suporte remoto.</div></div></div>` : '';
      lista.innerHTML = resumo + linhaSuporte + (pessoas.length ? pessoas.map(p => {
        const f = FUNCOES[p.papel] || FUNCOES.balcao;
        const souEu = p.uid === auth.currentUser?.uid;
        return `
          <div class="eq-pessoa">
            <div>
              <strong>${f.icone} ${esc(p.nome || 'Sem nome')}</strong>${souEu ? ' <small>(você)</small>' : ''}${p.foraDoLimite ? ' <small class="eq-fora">🔒 fora do limite do plano (não consegue entrar)</small>' : ''}
              <div class="gc-dica" style="margin:2px 0 0;">${esc(f.nome)}${p.papel === 'balcao' && p.gerente ? ' · 📈 Gerente' : ''}${p.email ? ` · ${esc(p.email)}` : ''}</div>
              ${p.tipo === 'equipe' && p.papel === 'balcao' ? `<label class="gc-check" style="margin-top:4px; font-size:13px;"><input type="checkbox" data-gerente="${esc(p.uid)}" ${p.gerente ? 'checked' : ''} /> Gerente (vê os Indicadores da operação, sem saldo e lucro)</label>` : ''}
            </div>
            ${souEu || p.papel === 'dono' ? '' : `<button class="btn-outline-sm gc-perigo" data-remover="${esc(p.uid)}" data-tipo="${p.tipo}" data-nome="${esc(p.nome || '')}">Remover</button>`}
          </div>`;
      }).join('') : '<p class="gc-dica">Ninguém cadastrado ainda.</p>');

      lista.querySelectorAll('[data-gerente]').forEach(chk => {
        chk.onchange = async () => {
          chk.disabled = true;
          try {
            await chamarApi({ acao: 'gerente', uid: chk.dataset.gerente, ativo: chk.checked });
            showToast(chk.checked ? 'Agora é gerente. Ela vê a aba Indicadores (sem saldo e lucro) ao entrar de novo.' : 'Deixou de ser gerente.');
            carregarLista();
          } catch (err) { showToast(err.message); chk.checked = !chk.checked; chk.disabled = false; }
        };
      });
      lista.querySelectorAll('[data-remover]').forEach(btn => {
        btn.onclick = async () => {
          if (!confirm(`Remover ${btn.dataset.nome || 'esta pessoa'} da equipe? Ela perde o acesso ao painel desta loja.`)) return;
          btn.disabled = true;
          try {
            await chamarApi({ acao: 'remover', uid: btn.dataset.remover, tipo: btn.dataset.tipo });
            showToast('Removido da equipe.');
            carregarLista();
          } catch (err) {
            showToast(err.message);
            btn.disabled = false;
          }
        };
      });
    } catch (err) {
      console.error(err);
      lista.innerHTML = '<p class="gc-dica">Não foi possível carregar a equipe.</p>';
    }
  }

  $('#eq-form').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const dados = {
      acao: 'adicionar',
      papel: form.papel.value,
      nome: form.nome.value.trim(),
      email: form.email.value.trim().toLowerCase(),
      senha: form.senha.value
    };
    if (dados.papel === 'garcom' && !salaoLigado()) return showToast('Ligue primeiro o Salão e mesas (botão "Ligar agora").');
    if (dados.nome.length < 2) return showToast('Informe o nome.');
    if (!/^\S+@\S+\.\S+$/.test(dados.email)) return showToast('Informe um e-mail válido.');
    if (dados.senha.length < 6) return showToast('A senha inicial precisa ter pelo menos 6 caracteres.');

    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = 'Cadastrando...';
    try {
      const r = await chamarApi(dados);
      const caminho = dados.papel === 'entregador' ? 'motoboy' : dados.papel === 'garcom' ? 'garcom' : 'painel';
      const link = `${window.location.origin}/${AppState.slug}/${caminho}`;
      const mensagem = `Olá ${dados.nome}! Seu acesso à ${AppState.lojaDados.nome} (${FUNCOES[dados.papel].nome}):\n` +
        `👉 ${link}\nE-mail: ${dados.email}\n` +
        (r.contaExistente ? 'Use a senha que você já tem.' : 'Senha: a que eu te passei (você pode trocar em "Esqueci minha senha").');
      $('#eq-resultado').innerHTML = `
        <div class="eq-ok">
          ✅ <strong>${esc(dados.nome)}</strong> agora faz parte da equipe como <strong>${FUNCOES[dados.papel].nome}</strong>.
          ${r.contaExistente ? '<br/><small>Esse e-mail já tinha conta: a senha dele não foi alterada.</small>' : ''}
          <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap;">
            <a class="btn-outline-sm" style="text-decoration:none;" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(mensagem)}">📲 Enviar acesso no WhatsApp</a>
            <button class="btn-outline-sm" type="button" data-copiar>📋 Copiar link</button>
          </div>
        </div>`;
      $('[data-copiar]').onclick = () => navigator.clipboard?.writeText(link).then(() => showToast('Link copiado!'));
      form.reset();
      form.papel.value = dados.papel;
      carregarLista();
    } catch (err) {
      showToast(err.message, 6000);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Adicionar à equipe';
    }
  };

  carregarLista();
}
