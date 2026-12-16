// 💰 Pagamento combinado da equipe (motoboy e garçom): forma (Pix ou dinheiro) e quando (todo dia, dia da semana,
// a cada 15 dias ou dia do mês). Usado no cadastro da equipe, em "Equipe a pagar", na faixa do painel e no app do motoboy.
// A mesma conta é feita no Worker (aviso no celular do dono): manter as duas iguais.
import { auth } from './config.js';
import { AppState } from './router.js';

// Chamada ao servidor (/api/acertos: só o dono grava o combinado)
export async function apiEquipe(corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo na sua conta.');
  const r = await fetch('/api/acertos', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId: AppState.lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível salvar agora.');
  return d;
}
export const salvarCombinado = (pessoa, v) => apiEquipe({ acao: 'equipeFreq', pessoaId: pessoa.id, nome: pessoa.nome, tipo: pessoa.tipo || 'motoboy', freq: v.freq, formaPagamento: v.formaPagamento, diaSemana: v.diaSemana, diaMes: v.diaMes, chavePix: v.chavePix });

export const FREQ = { dia: ['Todo dia', 1], semana: ['Toda semana', 7], quinzena: ['A cada 15 dias', 15], mes: ['Todo mês', 30] };
export const DIAS_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export const FORMAS = { pix: '📲 Pix', dinheiro: '💵 Dinheiro' };

const meiaNoite = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const ultimoDiaDoMes = (ano, mes) => new Date(ano, mes + 1, 0).getDate();

// Próximo dia de pagamento depois de "base" (último pagamento ou 1º valor guardado). Sem base: a partir de hoje.
export function proximoVencimento(c, hoje = new Date()) {
  if (!c || !c.freq || !FREQ[c.freq]) return null;
  const baseBruta = c.ultimoPagamentoEm || c.cicloDesdeEm;
  const base = meiaNoite(baseBruta ? new Date(baseBruta) : hoje);
  if (!baseBruta) base.setDate(base.getDate() - 1); // sem histórico: hoje já pode ser o dia
  const d = new Date(base);
  if (c.freq === 'semana' && Number.isInteger(c.diaSemana) && c.diaSemana >= 0 && c.diaSemana <= 6) {
    d.setDate(d.getDate() + 1);
    while (d.getDay() !== c.diaSemana) d.setDate(d.getDate() + 1);
    return d;
  }
  if (c.freq === 'mes' && Number.isInteger(c.diaMes) && c.diaMes >= 1 && c.diaMes <= 31) {
    let ano = d.getFullYear(); let mes = d.getMonth();
    let alvo = new Date(ano, mes, Math.min(c.diaMes, ultimoDiaDoMes(ano, mes)));
    if (alvo <= d) { mes += 1; if (mes > 11) { mes = 0; ano += 1; } alvo = new Date(ano, mes, Math.min(c.diaMes, ultimoDiaDoMes(ano, mes))); }
    return alvo;
  }
  d.setDate(d.getDate() + FREQ[c.freq][1]);
  return d;
}

// Dias até o vencimento (negativo = atrasado). null sem combinado.
export function diasParaVencer(c, hoje = new Date()) {
  const v = proximoVencimento(c, hoje);
  return v ? Math.round((v - meiaNoite(hoje)) / 86400000) : null;
}

// "toda segunda · 📲 Pix"
export function textoCombinado(c) {
  if (!c || !c.freq || !FREQ[c.freq]) return 'Sem dia combinado';
  let quando = FREQ[c.freq][0].toLowerCase();
  if (c.freq === 'semana' && Number.isInteger(c.diaSemana)) quando = `toda ${DIAS_SEMANA[c.diaSemana]}`.replace('toda sábado', 'todo sábado').replace('toda domingo', 'todo domingo');
  if (c.freq === 'mes' && Number.isInteger(c.diaMes)) quando = `todo dia ${c.diaMes}`;
  if (c.freq === 'dia') quando = 'todo dia, no fim do turno';
  return `${quando}${c.formaPagamento && FORMAS[c.formaPagamento] ? ` · ${FORMAS[c.formaPagamento]}` : ''}`;
}

// "segunda, 22/12"
export function dataComDia(d) {
  if (!d) return '';
  return `${DIAS_SEMANA[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// Campos do formulário (cadastro e edição). valores = conta atual.
export function camposCombinado(v = {}, prefixo = 'pc') {
  const opt = (val, txt, sel) => `<option value="${val}" ${sel ? 'selected' : ''}>${txt}</option>`;
  return `
    <div class="pc-campos" data-pc>
      <span class="cfg-rot">Como você vai pagar?</span>
      <div class="pc-formas" role="radiogroup" aria-label="Forma de pagamento">
        <label class="pc-forma"><input type="radio" name="${prefixo}-forma" value="pix" ${v.formaPagamento !== 'dinheiro' ? 'checked' : ''} /><span>📲 Pix</span></label>
        <label class="pc-forma"><input type="radio" name="${prefixo}-forma" value="dinheiro" ${v.formaPagamento === 'dinheiro' ? 'checked' : ''} /><span>💵 Dinheiro</span></label>
      </div>
      <label>Quando?<select name="${prefixo}-freq">
        ${opt('dia', 'Todo dia, no fim do turno', v.freq === 'dia')}
        ${opt('semana', 'Toda semana', v.freq === 'semana' || !v.freq)}
        ${opt('quinzena', 'A cada 15 dias', v.freq === 'quinzena')}
        ${opt('mes', 'Todo mês', v.freq === 'mes')}
      </select></label>
      <label data-pc-semana>Em qual dia da semana?<select name="${prefixo}-diasemana">
        ${DIAS_SEMANA.map((n, i) => opt(i, n[0].toUpperCase() + n.slice(1), (Number.isInteger(v.diaSemana) ? v.diaSemana : 1) === i)).join('')}
      </select></label>
      <label data-pc-mes>Em qual dia do mês?<select name="${prefixo}-diames">
        ${Array.from({ length: 28 }, (_, i) => opt(i + 1, `Dia ${i + 1}`, (Number.isInteger(v.diaMes) ? v.diaMes : 5) === i + 1)).join('')}
      </select></label>
      <label data-pc-pix>Chave Pix dele <small>(se ele já cadastrou no app, aparece sozinha)</small><input name="${prefixo}-pix" maxlength="80" autocomplete="off" value="${String(v.chavePixCombinada || v.chavePix || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" placeholder="CPF, celular, e-mail ou chave aleatória" /></label>
    </div>`;
}

// Liga o mostrar/esconder dos campos e devolve uma função que lê os valores
export function ligarCampos(raiz, prefixo = 'pc') {
  const q = (n) => raiz.querySelector(`[name="${prefixo}-${n}"]`);
  const atualizar = () => {
    const f = q('freq').value;
    raiz.querySelector('[data-pc-semana]').hidden = f !== 'semana';
    raiz.querySelector('[data-pc-mes]').hidden = f !== 'mes';
    const forma = raiz.querySelector(`[name="${prefixo}-forma"]:checked`);
    raiz.querySelector('[data-pc-pix]').hidden = !forma || forma.value !== 'pix';
  };
  raiz.querySelectorAll(`[name^="${prefixo}-"]`).forEach(el => el.addEventListener('change', atualizar));
  atualizar();
  return () => {
    const freq = q('freq').value;
    const forma = raiz.querySelector(`[name="${prefixo}-forma"]:checked`);
    return {
      freq,
      formaPagamento: forma ? forma.value : 'pix',
      diaSemana: freq === 'semana' ? Number(q('diasemana').value) : null,
      diaMes: freq === 'mes' ? Number(q('diames').value) : null,
      chavePix: forma && forma.value === 'pix' ? q('pix').value.trim() : ''
    };
  };
}
