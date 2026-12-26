// Tela "Equipe" do dono: lista, adiciona e remove balcão, cozinha, garçom e entregadores.
// Quem cria os logins é o Worker (/api/equipe), depois de conferir que o pedido vem do dono.
import { db, auth, showToast, esc } from './config.js';
import { AppState } from './router.js';
import { cabecalhoCfg, chaveCfg } from './ui.js';
import { limitesLoja, temPro, recursoLiberado } from './plano.js';
import { PERMISSOES_EQUIPE, permissoesPadraoEquipe, permissoesDaPessoa, papeisDisponiveisEquipe, contagemEquipe, estadoPresenca, pessoaDesativada } from './frete.js';
import { camposCombinado, ligarCampos, textoCombinado, salvarCombinado, apiEquipe, proximoVencimento, dataComDia } from './pagamento-combinado.js';
import { collection, getDocs, query, where } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const FUNCOES = {
  balcao: { nome: 'Atendimento e caixa', icone: '🧾', dica: 'Pedidos, atendimento e caixa' },
  cozinha: { nome: 'Preparo / separação', icone: '🧺', dica: 'Só a tela de preparo/separação, sem valores' },
  garcom: { nome: 'Atendimento de mesas', icone: '🍽', dica: 'Só as mesas: lança itens e pede a conta' },
  entregador: { nome: 'Entrega', icone: '🛵', dica: 'App de entregas com GPS' },
  dono: { nome: 'Dono', icone: '👑', dica: 'Acesso completo' }
};

// Popup na própria tela (botões grandes, foco no botão seguro). Nada de
// confirm()/prompt() nativo: a janelinha do navegador some para automação
// e luva — foi assim que "Remover" parecia botão mudo (v321).
function popupEquipe(msg, botoes) {
  return new Promise((resolve) => {
    document.querySelectorAll('.eq-popup').forEach(x => x.remove());
    const ov = document.createElement('div');
    ov.className = 'gc-overlay eq-popup';
    ov.innerHTML = `<div class="card gc-form tm-janela" role="dialog" aria-modal="true">
      <p class="tm-explica">${esc(msg)}</p>
      <div class="gc-escolha-botoes">${botoes.map(b => `<button type="button" class="${b.classe || 'btn-outline-sm'}" data-eq-escolha="${esc(b.id)}">${esc(b.texto)}</button>`).join('')}</div>
    </div>`;
    document.body.appendChild(ov);
    const fim = (id) => { ov.remove(); resolve(id); };
    ov.querySelectorAll('[data-eq-escolha]').forEach(b => { b.onclick = () => fim(b.dataset.eqEscolha); });
    ov.addEventListener('click', (e) => { if (e.target === ov) fim(botoes[botoes.length - 1].id); });
    const seguro = ov.querySelector('[data-eq-escolha="cancelar"]') || ov.querySelector('[data-eq-escolha]');
    if (seguro) seguro.focus();
  });
}
const confirmarEquipe = async (msg, texto) =>
  (await popupEquipe(msg, [{ id: 'confirmar', texto, classe: 'btn-primary' }, { id: 'cancelar', texto: 'Não, voltar' }])) === 'confirmar';
const explicarEquipe = (msg) => popupEquipe(msg, [{ id: 'cancelar', texto: 'Entendi', classe: 'btn-primary' }]);
const htmlPermissoes = (prefixo, atuais) => PERMISSOES_EQUIPE.map(([k, ic, nome, dica]) =>
  chaveCfg('', atuais[k], `${ic} ${nome}`, dica, `data-${prefixo}="${k}"`)).join('');

const salaoLigado = () => Boolean(AppState.lojaDados.salao && AppState.lojaDados.salao.ativo && Number(AppState.lojaDados.salao.mesas) > 0 && recursoLiberado(AppState.lojaDados, 'mesas'));
const kdsLiberado = () => recursoLiberado(AppState.lojaDados, 'kds');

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
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia';
  overlay.innerHTML = `
    <div class="card cfg-janela eq-janela">
      ${cabecalhoCfg('👥', 'Equipe da loja', salaoLigado() ? 'Quem entra no painel, no preparo/separação, nas mesas e nas entregas.' : 'Quem entra no painel, no preparo/separação e nas entregas — conforme os módulos da sua loja.')}
      <div class="cfg-rolagem">
        <div id="eq-lista"><p class="cfg-ajuda">Carregando...</p></div>
        <button type="button" class="btn-primary eq-abrir-add" data-abrir-add>➕ Adicionar pessoa</button>
        <form id="eq-form" class="gc-form eq-add" novalidate hidden>
          <p class="cfg-secao">➕ Nova pessoa</p>
          <span class="cfg-rot">O que ela vai fazer?</span>
          <div class="cfg-opcoes coluna" role="radiogroup" aria-label="Função">
            ${papeisDisponiveisEquipe({ mesas: salaoLigado(), separacao: kdsLiberado(), entrega: true }).map((f, i) => `
              <label class="cfg-opcao"><input type="radio" name="papel" value="${f}" ${i === 0 ? 'checked' : ''} />
                <span>${FUNCOES[f].icone} ${FUNCOES[f].nome}<small>${FUNCOES[f].dica}</small></span>
              </label>`).join('')}
          </div>
          <div class="eq-aviso-salao" data-aviso-salao hidden>
            <p>🍽 <strong>Para ter garçom, ligue primeiro o Salão e mesas.</strong> É lá que você escolhe quantas mesas tem e se cobra os 10%. Depois volte aqui e cadastre o garçom.</p>
            <button type="button" class="btn-primary" data-ligar-salao style="width:auto;">Ligar agora</button>
          </div>
          <label>Nome<input name="nome" maxlength="60" placeholder="Ex: Maria" /></label>
          <label>E-mail da pessoa<input name="email" type="email" placeholder="maria@email.com" autocomplete="off" /></label>
          <label>Senha inicial (mínimo 6)<input name="senha" type="text" placeholder="A pessoa pode trocar depois" autocomplete="off" /></label>
          <div data-eq-permissoes>
            <p class="cfg-secao">🔑 Permissões desta pessoa</p>
            <p class="cfg-ajuda">Além da função, escolha o que ela pode abrir. Dá para mudar depois no cartão dela.</p>
            <div data-eq-perm-lista>${htmlPermissoes('perm-nova', permissoesPadraoEquipe('balcao'))}</div>
            <div data-eq-gerente>${chaveCfg('', false, '📈 Gerente', 'Vê os Indicadores da operação, sem saldo e lucro.', 'data-gerente-nova="1"')}</div>
          </div>
          <div class="eq-pagamento" data-eq-pagamento hidden>
            <p class="cfg-secao">💰 Pagamento combinado</p>
            <p class="cfg-ajuda">Escolha agora como e quando você vai pagar este motoboy. No dia, você recebe um aviso e a forma já vem marcada.</p>
            ${camposCombinado({}, 'eqpc')}
          </div>
          <div class="eq-add-botoes">
            <button class="btn-outline-sm" type="button" data-cancelar-add>Cancelar</button>
            <button class="btn-primary" type="submit">Adicionar à equipe</button>
          </div>
        </form>
        <div id="eq-resultado"></div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const $ = (s) => overlay.querySelector(s);
  $('[data-fechar]').onclick = () => overlay.remove();
  const mostrarAdd = (sim) => {
    $('#eq-form').hidden = !sim; $('[data-abrir-add]').hidden = sim;
    if (sim) { $('#eq-form').scrollIntoView({ block: 'start', behavior: 'smooth' }); setTimeout(() => $('#eq-form').nome.focus(), 250); }
  };
  $('[data-abrir-add]').onclick = () => { $('#eq-resultado').innerHTML = ''; mostrarAdd(true); };
  $('[data-cancelar-add]').onclick = () => { $('#eq-form').reset(); conferirGarcom(); mostrarAdd(false); };

  // Garçom com o salão desligado: avisa e leva para ligar (não cadastra um garçom que não teria tela para usar)
  const avisoSalao = $('[data-aviso-salao]');
  const conferirGarcom = () => {
    const escolheuGarcom = $('#eq-form').papel.value === 'garcom';
    avisoSalao.hidden = !(escolheuGarcom && !salaoLigado());
    $('#eq-form button[type="submit"]').disabled = escolheuGarcom && !salaoLigado();
    if (!avisoSalao.hidden) avisoSalao.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const lerCombinado = ligarCampos($('[data-eq-pagamento]'), 'eqpc');
  const conferirMotoboy = () => {
    const papelNovo = $('#eq-form').papel.value;
    $('[data-eq-pagamento]').hidden = papelNovo !== 'entregador';
    $('[data-eq-permissoes]').hidden = papelNovo === 'entregador';
    $('[data-eq-gerente]').hidden = papelNovo !== 'balcao';
    const padrao = permissoesPadraoEquipe(papelNovo, $('[data-gerente-nova]')?.checked);
    overlay.querySelectorAll('[data-perm-nova]').forEach(chk => { chk.checked = Boolean(padrao[chk.dataset.permNova]); });
  };
  $('[data-gerente-nova]')?.addEventListener('change', conferirMotoboy);
  overlay.querySelectorAll('input[name="papel"]').forEach(r => r.addEventListener('change', () => { conferirGarcom(); conferirMotoboy(); }));
  $('[data-ligar-salao]').onclick = async () => {
    const { exigirPro } = await import('./assinatura.js');
    if (!exigirPro('O salão com mesas (garçom)')) return;
    overlay.remove();
    (await import('./config-salao.js')).abrirConfigSalao();
  };

  async function carregarLista() {
    const lista = $('#eq-lista');
    try {
      const [eq, ent, contas, pres, turnos] = await Promise.all([
        getDocs(collection(db, 'lojas', AppState.lojaId, 'equipe')),
        getDocs(collection(db, 'lojas', AppState.lojaId, 'entregadores')),
        apiEquipe({ acao: 'equipeLista' }).then(r => r.pessoas || []).catch(() => null),
        getDocs(collection(db, 'lojas', AppState.lojaId, 'presencaEquipe')).catch(() => ({ docs: [] })),
        getDocs(query(collection(db, 'lojas', AppState.lojaId, 'turnos'), where('status', '==', 'aberto'))).catch(() => ({ docs: [] }))
      ]);
      const contaDe = (uid) => (contas || []).find(c => c.id === uid) || { id: uid, tipo: 'motoboy' };
      const presencaDe = new Map(pres.docs.map(d => [d.id, d.data()]));
      const turnoDe = new Map();
      turnos.docs.forEach(d => { const t = d.data(); const uid = t.operadorId || t.abertoPor; if (uid) turnoDe.set(uid, t); });
      const suporteAtivo = eq.docs.map(d => d.data()).find(x => x.suporte === true && Number(x.suporteAteMs) > Date.now());
      const todas = [
        ...eq.docs.filter(d => d.data().suporte !== true).map(d => ({ uid: d.id, tipo: 'equipe', papel: d.data().papel || 'balcao', ...d.data() })),
        ...ent.docs.map(d => ({ uid: d.id, tipo: 'entregadores', papel: 'entregador', ...d.data() }))
      ];
      const dono = todas.find(p => p.tipo === 'equipe' && p.papel === 'dono');
      const donoUid = dono ? dono.uid : null;
      const donoEntrega = Boolean(donoUid && todas.some(p => p.tipo === 'entregadores' && p.uid === donoUid));
      // Dono que também entrega é a mesma pessoa: um cartão só, sem duplicar
      const pessoas = todas.filter(p => !(p.tipo === 'entregadores' && p.uid === donoUid));
      const lim = limitesLoja(AppState.lojaDados);
      const cont = contagemEquipe(todas, donoUid);
      const cheio = (n, max) => (n >= max ? ' <b class="eq-cheio">(limite)</b>' : '');
      const resumo = `<div class="eq-plano">
          <span>👥 Funcionários: <strong>${cont.funcionarios} de ${lim.equipe}</strong>${cheio(cont.funcionarios, lim.equipe)}</span>
          <span>🛵 Entregadores: <strong>${cont.entregadores} de ${lim.motoboys}</strong>${cheio(cont.entregadores, lim.motoboys)}</span>
          ${cont.desativados ? `<span>⏸ Desativados: <strong>${cont.desativados}</strong> (não contam no limite)</span>` : ''}
          <small>Plano ${temPro(AppState.lojaDados) ? 'Pro' : 'Essencial'}. O dono não conta no limite, mesmo entregando.${!temPro(AppState.lojaDados) ? ' Para cadastrar mais pessoas, mude para o plano Pro.' : ''}</small>
        </div>`;
      const linhaSuporte = suporteAtivo ? `<div class="eq-pessoa"><div><strong>🆘 Suporte RH Delivery</strong> <small>(temporário)</small><div class="gc-dica" style="margin:2px 0 0;">Acesso de suporte até ${new Date(Number(suporteAtivo.suporteAteMs)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Para encerrar: ⚙ Configurações → 🆘 Suporte remoto.</div></div></div>` : '';
      const horaDe = (v) => { const d = v && v.toDate ? v.toDate() : v ? new Date(v) : null; return d && !isNaN(d) ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''; };
      lista.innerHTML = resumo + linhaSuporte + (pessoas.length ? pessoas.map(p => {
        const f = FUNCOES[p.papel] || FUNCOES.balcao;
        const souEu = p.uid === auth.currentUser?.uid;
        const desativada = pessoaDesativada(p);
        const presenca = estadoPresenca(presencaDe.get(p.uid)?.em);
        const turno = turnoDe.get(p.uid);
        const permissoes = permissoesDaPessoa(p);
        return `
          <div class="eq-cartao${desativada ? ' eq-desativada' : ''}">
            <div class="eq-topo">
              <span class="eq-avatar" aria-hidden="true">${f.icone}</span>
              <div class="eq-quem">
                ${souEu || p.papel === 'dono' ? `<strong>${esc(p.nome || 'Sem nome')}</strong>` : `<button type="button" class="eq-nome-btn" data-cred="${esc(p.uid)}" title="Ver e trocar a senha"><strong>${esc(p.nome || 'Sem nome')}</strong> <span aria-hidden="true">🔐</span></button>`}${souEu ? ' <small>(você)</small>' : ''}
                <small>${esc(f.nome)}${p.papel === 'dono' && donoEntrega ? ' · 🛵 também entrega' : ''}${p.papel === 'balcao' && p.gerente ? ' · 📈 Gerente' : ''}${p.email ? ` · ${esc(p.email)}` : ''}</small>
                <small class="${presenca.online ? 'eq-online' : ''}">${presenca.online ? '🟢' : '⚪'} ${esc(presenca.texto)}${presencaDe.get(p.uid)?.tela ? ` · ${esc(presencaDe.get(p.uid).tela)}` : ''}${turno ? ` · 💰 caixa aberto${turno.terminalId ? ` (${esc(turno.terminalId)})` : ''} desde ${horaDe(turno.abertoEm)}` : ''}</small>
                ${desativada ? '<small class="eq-fora">⏸ Desativada temporariamente — não entra e não conta no limite. O histórico fica guardado.</small>' : ''}
                ${p.foraDoLimite && !desativada ? '<small class="eq-fora">🔒 fora do limite do plano (não consegue entrar)</small>' : ''}
              </div>
              ${souEu || p.papel === 'dono' ? '' : `<div class="eq-acoes">
                ${desativada
                  ? `<button class="btn-outline-sm" data-reativar="${esc(p.uid)}" data-tipo="${p.tipo}" data-nome="${esc(p.nome || '')}">▶ Reativar</button>`
                  : `<button class="btn-outline-sm" data-desativar="${esc(p.uid)}" data-tipo="${p.tipo}" data-nome="${esc(p.nome || '')}">⏸ Desativar</button>`}
                <button class="btn-outline-sm gc-perigo" data-remover="${esc(p.uid)}" data-tipo="${p.tipo}" data-nome="${esc(p.nome || '')}">Remover</button>
              </div>`}
            </div>
            ${p.tipo === 'entregadores' && contas && !desativada ? (() => { const c = contaDe(p.uid); const v = proximoVencimento(c); return `<div class="eq-pag-linha${c.freq ? '' : ' eq-pag-falta'}">
              <span>💰 ${c.freq ? `Paga ${esc(textoCombinado(c))}${v ? `<small>Próximo: ${esc(dataComDia(v))}</small>` : ''}` : '<strong>Sem pagamento combinado</strong><small>Combine para receber o aviso no dia.</small>'}</span>
              <button type="button" class="btn-outline-sm" data-combinar="${esc(p.uid)}" data-nome="${esc(p.nome || '')}">${c.freq ? '💰 Mudar' : '💰 Combinar'}</button></div>`; })() : ''}
            ${p.tipo === 'equipe' && p.papel !== 'dono' && !desativada ? `<details class="eq-permissoes"><summary>🔑 Permissões</summary>
              ${htmlPermissoes(`perm-${p.uid}`, permissoes)}
              <div data-desfazer-box="${esc(p.uid)}"></div>
            </details>` : ''}
            ${p.tipo === 'equipe' && p.papel === 'balcao' && !desativada ? chaveCfg('', p.gerente, '📈 Gerente', 'Vê os Indicadores da operação, sem saldo e lucro.', `data-gerente="${esc(p.uid)}" data-nome="${esc(p.nome || '')}"`) : ''}
            ${p.tipo === 'equipe' && p.papel === 'balcao' && p.gerente && !desativada ? chaveCfg('', p.aprovaDiferencaGrande === true, '💵 Aprova diferença de caixa acima de R$ 50', 'Desligado: acima de R$ 50 só o seu PIN fecha ou abre o caixa que não bateu.', `data-dif-grande="${esc(p.uid)}"`) : ''}
          </div>`;
      }).join('') : '<p class="cfg-dica-box">Ninguém cadastrado ainda. Toque em ➕ Adicionar pessoa.</p>');

      lista.querySelectorAll('[data-cred]').forEach(btn => { btn.onclick = () => abrirCredenciais(btn.dataset.cred, carregarLista); });
      lista.querySelectorAll('[data-combinar]').forEach(btn => {
        btn.onclick = () => editarCombinado({ ...contaDe(btn.dataset.combinar), nome: btn.dataset.nome, tipo: 'motoboy', chavePix: (ent.docs.find(d => d.id === btn.dataset.combinar)?.data() || {}).chavePix || '' }, carregarLista);
      });
      // Interruptor com confirmação antes e desfazer visível depois
      const ligarInterruptor = (chk, rotulo, aplicar) => {
        chk.onchange = async () => {
          const novo = chk.checked;
          if (!await confirmarEquipe(`${novo ? 'Ligar' : 'Desligar'} "${rotulo}"? Vale na próxima vez que a pessoa entrar.`, novo ? 'Ligar' : 'Desligar')) { chk.checked = !novo; return; }
          chk.disabled = true;
          try {
            await aplicar(novo);
            showToast(novo ? `✅ "${rotulo}" ligado.` : `"${rotulo}" desligado.`);
            carregarLista();
          } catch (err) { await explicarEquipe(err.message); chk.checked = !novo; chk.disabled = false; }
        };
      };
      lista.querySelectorAll('[data-gerente]').forEach(chk => {
        ligarInterruptor(chk, `Gerente de ${chk.dataset.nome || 'pessoa'}`, (ativo) => chamarApi({ acao: 'gerente', uid: chk.dataset.gerente, ativo }));
      });
      lista.querySelectorAll('[data-dif-grande]').forEach(chk => {
        ligarInterruptor(chk, 'Aprova diferença acima de R$ 50', (ativo) => chamarApi({ acao: 'gerenteDiferencaGrande', uid: chk.dataset.difGrande, ativo }));
      });
      // Permissões por pessoa: confirma, grava e deixa desfazer na tela
      pessoas.filter(p => p.tipo === 'equipe' && p.papel !== 'dono').forEach(p => {
        lista.querySelectorAll(`[data-perm-${CSS.escape(p.uid)}]`).forEach(chk => {
          chk.onchange = async () => {
            const chave = chk.dataset[`perm${p.uid}`] || chk.getAttribute(`data-perm-${p.uid}`);
            const antes = permissoesDaPessoa(p);
            const depois = { ...antes, [chave]: chk.checked };
            const nomePerm = (PERMISSOES_EQUIPE.find(([k]) => k === chave) || [])[2] || chave;
            if (!await confirmarEquipe(`${chk.checked ? 'Liberar' : 'Tirar'} "${nomePerm}" de ${p.nome || 'esta pessoa'}? Vale na próxima vez que ela entrar.`, chk.checked ? 'Liberar' : 'Tirar')) { chk.checked = !chk.checked; return; }
            chk.disabled = true;
            try {
              await chamarApi({ acao: 'permissoes', uid: p.uid, permissoes: depois });
              p.permissoes = depois;
              showToast(`✅ Permissão "${nomePerm}" ${chk.checked ? 'liberada' : 'tirada'}.`);
              const box = lista.querySelector(`[data-desfazer-box="${CSS.escape(p.uid)}"]`);
              if (box) {
                box.innerHTML = `<button type="button" class="btn-outline-sm" data-desfazer-perm>↩ Desfazer esta mudança</button>`;
                box.querySelector('[data-desfazer-perm]').onclick = async () => {
                  try { await chamarApi({ acao: 'permissoes', uid: p.uid, permissoes: antes }); showToast('↩ Mudança desfeita.'); carregarLista(); }
                  catch (err) { await explicarEquipe(err.message); }
                };
              }
              chk.disabled = false;
            } catch (err) { await explicarEquipe(err.message); chk.checked = !chk.checked; chk.disabled = false; }
          };
        });
      });
      const acaoPessoa = (seletor, montar) => lista.querySelectorAll(seletor).forEach(btn => {
        btn.onclick = async () => {
          const nome = btn.dataset.nome || 'esta pessoa';
          const { msg, texto, corpo, feito } = montar(nome, btn);
          if (!await confirmarEquipe(msg, texto)) return;
          btn.disabled = true;
          try { await chamarApi(corpo); showToast(feito); carregarLista(); }
          catch (err) { await explicarEquipe(err.message); btn.disabled = false; }
        };
      });
      acaoPessoa('[data-remover]', (nome, btn) => ({
        msg: `Remover ${nome} da equipe? Ela perde o acesso a esta loja. O histórico de vendas, entregas e pagamentos dela continua guardado. Para só pausar o acesso, use Desativar.`,
        texto: 'Remover da equipe',
        corpo: { acao: 'remover', uid: btn.dataset.remover, tipo: btn.dataset.tipo },
        feito: `${nome} removido(a) da equipe.`
      }));
      acaoPessoa('[data-desativar]', (nome, btn) => ({
        msg: `Desativar ${nome} temporariamente? Ela não consegue entrar, não conta no limite do plano e o histórico fica guardado. Dá para reativar quando quiser.`,
        texto: '⏸ Desativar',
        corpo: { acao: 'desativar', uid: btn.dataset.desativar, tipo: btn.dataset.tipo },
        feito: `${nome} desativado(a).`
      }));
      acaoPessoa('[data-reativar]', (nome, btn) => ({
        msg: `Reativar ${nome}? Ela volta a entrar com a mesma senha e volta a contar no limite do plano.`,
        texto: '▶ Reativar',
        corpo: { acao: 'reativar', uid: btn.dataset.reativar, tipo: btn.dataset.tipo },
        feito: `${nome} reativado(a).`
      }));
    } catch (err) {
      console.error(err);
      lista.innerHTML = '<p class="gc-dica">Não foi possível carregar a equipe.</p>';
    }
  }


  $('#eq-form').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const permissoesNovas = {};
    overlay.querySelectorAll('[data-perm-nova]').forEach(chk => { permissoesNovas[chk.dataset.permNova] = chk.checked; });
    const dados = {
      acao: 'adicionar',
      papel: form.papel.value,
      gerente: form.papel.value === 'balcao' && Boolean($('[data-gerente-nova]')?.checked),
      permissoes: permissoesNovas,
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
      let avisoCombinado = '';
      if (dados.papel === 'entregador' && r.uid) {
        const v = lerCombinado();
        try { await salvarCombinado({ id: r.uid, nome: dados.nome, tipo: 'motoboy' }, v); avisoCombinado = `<br/><small>💰 Pagamento combinado: ${esc(textoCombinado(v))}.</small>`; }
        catch (err) { avisoCombinado = '<br/><small>⚠️ Não deu para salvar o pagamento combinado agora. Toque em “💰 Mudar” no cartão dele.</small>'; }
      }
      const caminho = dados.papel === 'entregador' ? 'motoboy' : dados.papel === 'garcom' ? 'garcom' : 'painel';
      const link = `${window.location.origin}/${AppState.slug}/${caminho}`;
      const mensagem = `Olá ${dados.nome}! Seu acesso à ${AppState.lojaDados.nome} (${FUNCOES[dados.papel].nome}):\n` +
        `👉 ${link}\nE-mail: ${dados.email}\n` +
        (r.contaExistente ? 'Use a senha que você já tem.' : 'Senha: a que eu te passei (você pode trocar em "Esqueci minha senha").');
      $('#eq-resultado').innerHTML = `
        <div class="eq-ok">
          ✅ <strong>${esc(dados.nome)}</strong> agora faz parte da equipe como <strong>${FUNCOES[dados.papel].nome}</strong>.
          ${r.contaExistente ? '<br/><small>Esse e-mail já tinha conta: a senha dele não foi alterada.</small>' : ''}${avisoCombinado}
          <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap;">
            <a class="btn-outline-sm" style="text-decoration:none;" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(mensagem)}">📲 Enviar acesso no WhatsApp</a>
            <button class="btn-outline-sm" type="button" data-copiar>📋 Copiar link</button>
          </div>
        </div>`;
      $('[data-copiar]').onclick = () => navigator.clipboard?.writeText(link).then(() => showToast('Link copiado!'));
      form.reset();
      form.papel.value = dados.papel;
      mostrarAdd(false);
      $('#eq-resultado').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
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

// 💰 Janela para combinar (ou mudar) como e quando o motoboy recebe
export function editarCombinado(pessoa, depois = null) {
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.id = 'eq-combinado-janela';
  ov.innerHTML = `<form class="card gc-form eq-combinado" role="dialog" aria-modal="true" aria-labelledby="eqc-titulo" novalidate>
      <div class="tm-topo"><h3 id="eqc-titulo">💰 Pagamento de ${esc(String(pessoa.nome || 'motoboy').split(/\s+/)[0])}</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button></div>
      <p class="cfg-ajuda">No dia combinado você recebe um aviso no painel (e no celular, se ligar os avisos), e a forma já vem marcada na hora de pagar.</p>
      ${camposCombinado(pessoa, 'edpc')}
      <button class="btn-primary" type="submit">Salvar combinado</button>
    </form>`;
  document.body.appendChild(ov);
  const fechar = () => ov.remove();
  ov.querySelector('[data-fechar]').onclick = fechar;
  ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
  const ler = ligarCampos(ov, 'edpc');
  ov.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Salvando…';
    try {
      const v = ler();
      // Chave igual à que o motoboy cadastrou no app: não fixa uma cópia (se ele trocar a chave, vale a nova)
      if (!pessoa.chavePixCombinada && pessoa.chavePix && v.chavePix === String(pessoa.chavePix).trim()) v.chavePix = '';
      await salvarCombinado(pessoa, v);
      showToast(`✅ Combinado: ${textoCombinado(v)}.`);
      fechar();
      if (depois) depois(v);
    } catch (err) { showToast(err.message, 5000); btn.disabled = false; btn.textContent = 'Salvar combinado'; }
  };
}

// 🔐 Senha e PIN de quem é da equipe (21/12/2026, pedido do dono). A senha e o PIN ficam guardados só embaralhados (hash):
// nem o sistema consegue mostrar a senha antiga. O dono vê como a pessoa entra e define uma senha nova, ou zera o PIN do caixa.
// Conta Google: a senha é da conta Google dela, não aparece nem muda aqui. O servidor confere tudo de novo (/api/equipe).
export async function abrirCredenciais(uid, aoMudar = null) {
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `<div class="card cfg-janela eq-cred">${cabecalhoCfg('🔐', 'Senha e PIN', 'Carregando...')}<div class="cfg-rolagem" data-corpo><p class="cfg-ajuda">Carregando...</p></div></div>`;
  document.body.appendChild(ov);
  const fechar = () => ov.remove();
  ov.querySelectorAll('[data-fechar]').forEach(b => { b.onclick = fechar; });
  ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
  const corpo = ov.querySelector('[data-corpo]');
  let c;
  try { c = await chamarApi({ acao: 'credenciais', uid }); }
  catch (err) { corpo.innerHTML = `<p class="cfg-dica-box">${esc(err.message)}</p>`; return; }
  const sub = ov.querySelector('.cfg-cab small, .cfg-cab p, [data-sub]');
  if (sub) sub.textContent = c.nome;
  const primeiro = esc(String(c.nome || '').split(/\s+/)[0] || 'a pessoa');
  const blocoSenha = c.google
    ? `<p class="cfg-dica-box">🔒 ${primeiro} entra com a <strong>conta Google</strong>${c.email ? ` (${esc(c.email)})` : ''}. A senha é da conta Google dela: não aparece e não muda aqui.</p>`
    : c.motivo === 'outraLoja'
      ? `<p class="cfg-dica-box">🔒 ${primeiro} usa a mesma conta em outra loja. Para não mexer no login dela fora daqui, a troca é dela: na tela de entrar, “Esqueci minha senha”.</p>`
      : !c.podeTrocarSenha
        ? '<p class="cfg-dica-box">Esta conta não tem senha para trocar.</p>'
        : `<p class="cfg-ajuda">Entra com <strong>${esc(c.email || 'e-mail e senha')}</strong>.</p>
          <p class="cfg-dica-box">🔐 Senha protegida por criptografia: nem o sistema consegue ver a senha atual. Se ${primeiro} esqueceu, defina uma nova aqui e conte para ${primeiro}.</p>
          <form class="gc-form eq-cred-form" data-form-senha novalidate>
            <label>Definir nova senha (mínimo 6)<input name="senha" type="text" autocomplete="off" maxlength="100" placeholder="Nova senha" /></label>
            <p class="gc-dica" data-erro-senha style="color:var(--danger); min-height:16px;"></p>
            <button class="btn-primary" type="submit">Salvar nova senha</button>
          </form>`;
  const blocoPin = c.pinCaixa
    ? `<p class="cfg-secao">🔑 PIN do caixa</p>
      <p class="cfg-ajuda">${c.pinCaixa.temPin ? `${primeiro} já criou o PIN de 4 números. Ele também fica protegido por criptografia e não aparece aqui.` : `${primeiro} ainda não tem PIN: cria na próxima vez que entrar no Modo Caixa.`}</p>
      ${c.pinCaixa.temPin ? `<button class="btn-outline-sm" type="button" data-zerar-pin>🔄 Zerar o PIN</button>
      <p class="gc-dica">Zerado, ${primeiro} cria um PIN novo na próxima vez que entrar no Modo Caixa. O PIN é único por pessoa: se ela escolher o PIN de outra pessoa, o sistema pede outro. Você não fica sabendo o PIN dela: assim a auditoria continua mostrando quem fez cada coisa.</p>` : ''}`
    : '';
  corpo.innerHTML = `<p class="cfg-secao">🔐 Senha de entrar</p>${blocoSenha}${blocoPin}`;
  const f = corpo.querySelector('[data-form-senha]');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const senha = f.senha.value;
    const erro = corpo.querySelector('[data-erro-senha]');
    if (senha.length < 6) { erro.textContent = 'Use pelo menos 6 caracteres.'; return; }
    if (!await confirmarEquipe(`Trocar a senha de ${c.nome}? A senha antiga deixa de valer.`, 'Trocar a senha')) return;
    const b = f.querySelector('button'); b.disabled = true;
    try {
      await chamarApi({ acao: 'trocarSenha', uid, senha });
      f.innerHTML = `<p class="cfg-dica-box">✅ Senha trocada. Conte para ${primeiro} a senha nova que você digitou.</p>`;
      showToast('Senha trocada.');
      if (aoMudar) aoMudar();
    } catch (err) { erro.textContent = err.message; b.disabled = false; }
  };
  const z = corpo.querySelector('[data-zerar-pin]');
  if (z) z.onclick = async () => {
    if (!await confirmarEquipe(`Zerar o PIN do caixa de ${c.nome}? Na próxima vez que entrar no Modo Caixa, ${c.nome} cria um PIN novo, diferente do PIN das outras pessoas.`, '🔄 Zerar o PIN')) return;
    z.disabled = true;
    try { await chamarApi({ acao: 'zerarPin', uid }); z.outerHTML = '<p class="cfg-dica-box">✅ PIN zerado. Na próxima vez no Modo Caixa, a pessoa cria um novo.</p>'; showToast('PIN zerado.'); }
    catch (err) { showToast(err.message); z.disabled = false; }
  };
}
