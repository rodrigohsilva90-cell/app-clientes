// 💠 Chave Pix da loja (opcional, o dono cadastra em ⚙ Configurações).
// Gera o "Pix Copia e Cola" (padrão BR Code do Banco Central) já com o valor, e o QR Code dele.
// Não passa por nenhum servidor nem banco: o dinheiro cai direto na chave da loja.
// A loja só deve contar como pago quando o valor aparecer no extrato (comprovante pode ser falso).
import { db, showToast, esc, formatarCentavos } from './config.js';
import { doc, updateDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { AppState } from './router.js';
import { qrSvg } from './qr.js';
import { confirmarSenha } from './config-pix.js';

const TIPOS = { cpf: 'CPF', cnpj: 'CNPJ', celular: 'Celular', email: 'E-mail', aleatoria: 'Chave aleatória' };

// Texto sem acento, só letras/números/espaço (o banco do cliente mostra esse nome)
const limpo = (t, max) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, max);

function digitosOk(d, pesos) {
  const calc = (n) => { const s = pesos.slice(pesos.length - n).reduce((a, p, i) => a + p * Number(d[i]), 0) % 11; return s < 2 ? 0 : 11 - s; };
  const n = d.length - 2;
  return calc(n) === Number(d[n]) && calc(n + 1) === Number(d[n + 1]);
}
const cpfOk = (d) => /^\d{11}$/.test(d) && !/^(\d)\1+$/.test(d) && digitosOk(d, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
const cnpjOk = (d) => /^\d{14}$/.test(d) && !/^(\d)\1+$/.test(d) && digitosOk(d, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);

// Confere e deixa a chave no formato que o Pix exige. Devolve { chave } ou { erro }.
export function normalizarChave(tipo, texto) {
  const t = String(texto || '').trim();
  const d = t.replace(/\D/g, '');
  if (tipo === 'cpf') return cpfOk(d) ? { chave: d } : { erro: 'CPF inválido. Confira os números.' };
  if (tipo === 'cnpj') return cnpjOk(d) ? { chave: d } : { erro: 'CNPJ inválido. Confira os números.' };
  if (tipo === 'celular') {
    const n = d.length >= 12 && d.startsWith('55') ? d.slice(2) : d;
    return /^[1-9]{2}9?\d{8}$/.test(n) ? { chave: `+55${n}` } : { erro: 'Celular inválido. Use DDD + número. Ex.: (11) 99999-9999' };
  }
  if (tipo === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) && t.length <= 77 ? { chave: t.toLowerCase() } : { erro: 'E-mail inválido.' };
  if (tipo === 'aleatoria') return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t) ? { chave: t.toLowerCase() } : { erro: 'Chave aleatória inválida. Copie do app do banco (tem 32 letras/números com tracinhos).' };
  return { erro: 'Escolha o tipo da chave.' };
}

// Chave Pix da loja, se o dono cadastrou e deixou ligada
export function pixLoja(loja = AppState.lojaDados) {
  const p = loja && loja.pixLoja;
  return p && p.ativo && p.chave ? p : null;
}

function crc16(txt) {
  let crc = 0xFFFF;
  for (let i = 0; i < txt.length; i++) {
    crc ^= txt.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
const campo = (id, valor) => `${id}${String(valor.length).padStart(2, '0')}${valor}`;

// Pix Copia e Cola (BR Code estático) com o valor já preenchido
export function montarPix({ chave, nome, cidade, valorCentavos = 0, txid = '' }) {
  const id = String(txid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const corpo = campo('00', '01')
    + campo('26', campo('00', 'br.gov.bcb.pix') + campo('01', chave))
    + campo('52', '0000') + campo('53', '986')
    + (valorCentavos > 0 ? campo('54', (valorCentavos / 100).toFixed(2)) : '')
    + campo('58', 'BR') + campo('59', limpo(nome, 25) || 'LOJA') + campo('60', limpo(cidade, 15) || 'BRASIL')
    + campo('62', campo('05', id)) + '6304';
  return corpo + crc16(corpo);
}

export function codigoPixLoja(valorCentavos, txid = '', loja = AppState.lojaDados) {
  const p = pixLoja(loja);
  return p ? montarPix({ ...p, valorCentavos, txid }) : '';
}

export async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch (_) {}
  try {
    const t = document.createElement('textarea');
    t.value = texto; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  } catch (_) { return false; }
}

// Preenche um elemento com o QR + "Copiar código". Devolve o código (ou '' se a loja não tem chave).
export async function desenharPixLoja(alvo, { valorCentavos, txid = '', loja = AppState.lojaDados, compacto = false } = {}) {
  const p = pixLoja(loja);
  if (!p || !alvo) return '';
  const codigo = montarPix({ ...p, valorCentavos, txid });
  const vez = String(Math.random());
  alvo.dataset.pixVez = vez;
  alvo.innerHTML = `<div class="pixl-box${compacto ? ' pixl-compacto' : ''}">
      <div class="pixl-qr" data-pixl-qr><small>Gerando QR Code…</small></div>
      <div class="pixl-info">
        <strong class="pixl-valor">${valorCentavos > 0 ? formatarCentavos(valorCentavos) : 'Valor livre'}</strong>
        <span class="pixl-quem">Para: <strong>${esc(limpo(p.nome, 25))}</strong><br/>${esc(TIPOS[p.tipo] || 'Chave')}: ${esc(p.chave)}</span>
        <button type="button" class="btn-outline-sm" data-pixl-copiar>📋 Copiar código Pix</button>
      </div>
    </div>`;
  alvo.querySelector('[data-pixl-copiar]').onclick = async (e) => {
    const ok = await copiar(codigo);
    e.currentTarget.textContent = ok ? '✅ Copiado!' : 'Não deu para copiar';
  };
  try {
    const svg = await qrSvg(codigo, 5);
    if (alvo.dataset.pixVez === vez && alvo.querySelector('[data-pixl-qr]')) alvo.querySelector('[data-pixl-qr]').innerHTML = svg;
  } catch (err) {
    if (alvo.dataset.pixVez === vez && alvo.querySelector('[data-pixl-qr]')) alvo.querySelector('[data-pixl-qr]').innerHTML = `<small>${esc(err.message)} Use o botão Copiar.</small>`;
  }
  return codigo;
}

// Janela com o QR grande (balcão, app do motoboy). whatsapp: telefone do cliente para mandar o código.
export async function abrirPixLoja({ valorCentavos, txid = '', titulo = 'Pagar com Pix', whatsapp = '' } = {}) {
  if (!pixLoja()) { showToast('Cadastre a chave Pix da loja em ⚙ Configurações → Chave Pix da loja.'); return; }
  if (document.getElementById('pixl-janela')) return;
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.id = 'pixl-janela';
  ov.innerHTML = `<div class="card pixl-janela" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
      <div class="tm-topo"><h3>💠 ${esc(titulo)}</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button></div>
      <p class="gc-dica">O cliente aponta a câmera do app do banco para o QR Code. O valor já vem preenchido.</p>
      <div data-pixl></div>
      <div data-zap></div>
      <p class="pixl-aviso">🛡️ Só conte como pago quando o dinheiro <strong>aparecer no extrato</strong> da conta da loja. Print de comprovante não vale.</p>
    </div>`;
  document.body.appendChild(ov);
  const fechar = () => { ov.remove(); document.removeEventListener('keydown', teclas, true); };
  const teclas = (e) => {
    if (!ov.isConnected) { document.removeEventListener('keydown', teclas, true); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); }
  };
  document.addEventListener('keydown', teclas, true);
  ov.querySelector('[data-fechar]').onclick = fechar;
  ov.addEventListener('click', (e) => { if (e.target === ov) fechar(); });
  const codigo = await desenharPixLoja(ov.querySelector('[data-pixl]'), { valorCentavos, txid });
  const tel = String(whatsapp || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (codigo && tel.length >= 10) {
    const msg = `Olá! Segue o Pix da ${AppState.lojaDados.nome || 'loja'} no valor de ${formatarCentavos(valorCentavos)}.\nAbra o app do banco → Pix → Pix Copia e Cola e cole o código:\n\n${codigo}`;
    ov.querySelector('[data-zap]').innerHTML = `<a class="btn-outline-sm btn-whats" target="_blank" rel="noopener" href="https://wa.me/55${esc(tel)}?text=${encodeURIComponent(msg)}">📲 Mandar o código no WhatsApp do cliente</a>`;
  }
}

// ⚙ Configuração do dono: cadastrar / trocar / desligar a chave
export function abrirConfigPixLoja() {
  const l = AppState.lojaDados || {};
  const atual = l.pixLoja || {};
  const ov = document.createElement('div');
  ov.className = 'gc-overlay';
  ov.innerHTML = `<form class="card gc-form pixl-config" novalidate>
      <div class="tm-topo"><h3>💠 Chave Pix da loja</h3><button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕</button></div>
      <p class="gc-dica">Opcional. Com a chave cadastrada, quando escolherem <strong>Pix</strong> no caixa aparece um <strong>QR Code com o valor certo</strong>. Serve também no balcão, no app do motoboy e na tela do pedido do cliente. O dinheiro cai direto na sua conta, sem taxa do sistema.</p>
      <label class="gc-check"><input type="checkbox" name="ativo" ${atual.ativo !== false && atual.chave ? 'checked' : !atual.chave ? 'checked' : ''} /> Usar a chave Pix da loja</label>
      <label for="pixl-tipo">Tipo da chave</label>
      <select id="pixl-tipo" name="tipo">${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}" ${atual.tipo === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <label for="pixl-chave">Chave Pix</label>
      <input id="pixl-chave" name="chave" maxlength="80" autocomplete="off" value="${esc(atual.chave || '')}" placeholder="Ex.: 12.345.678/0001-90" />
      <label for="pixl-nome">Nome de quem recebe <small>(como está no banco, até 25 letras)</small></label>
      <input id="pixl-nome" name="nome" maxlength="25" autocomplete="off" value="${esc(atual.nome || limpo(l.nome, 25))}" />
      <label for="pixl-cidade">Cidade <small>(até 15 letras)</small></label>
      <input id="pixl-cidade" name="cidade" maxlength="15" autocomplete="off" value="${esc(atual.cidade || limpo(l.endereco && l.endereco.cidade, 15))}" />
      <label class="gc-check"><input type="checkbox" name="cliente" ${atual.mostrarCliente === false ? '' : 'checked'} /> Mostrar o QR também para o cliente que pediu pelo cardápio e escolheu Pix</label>
      <p class="gc-dica">🔒 A chave aparece para quem vai pagar (como em qualquer Pix). Se não quiser mostrar seu CPF, use <strong>CNPJ, e-mail ou chave aleatória</strong>.</p>
      <p class="gc-dica">🛡️ Para proteger o seu dinheiro, salvar pede a sua senha de novo.</p>
      <div data-teste></div>
      <button class="btn-outline-sm" type="button" data-testar>🔳 Ver o QR de teste (R$ 1,00)</button>
      <button class="btn-primary" type="submit" style="width:100%; margin-top:8px;">Salvar chave Pix</button>
    </form>`;
  document.body.appendChild(ov);
  const f = ov.querySelector('form');
  const fechar = () => ov.remove();
  ov.querySelector('[data-fechar]').onclick = fechar;
  const exemplos = { cpf: '123.456.789-09', cnpj: '12.345.678/0001-90', celular: '(11) 99999-9999', email: 'pix@minhaloja.com.br', aleatoria: 'abcd1234-ab12-cd34-ef56-abcdef123456' };
  f.tipo.onchange = () => { f.chave.placeholder = `Ex.: ${exemplos[f.tipo.value]}`; };
  f.tipo.onchange();

  const ler = () => {
    const n = normalizarChave(f.tipo.value, f.chave.value);
    if (n.erro) { showToast(n.erro, 5000); f.chave.focus(); return null; }
    const nome = limpo(f.nome.value, 25);
    const cidade = limpo(f.cidade.value, 15);
    if (nome.length < 3) { showToast('Escreva o nome de quem recebe.'); f.nome.focus(); return null; }
    if (cidade.length < 2) { showToast('Escreva a cidade.'); f.cidade.focus(); return null; }
    return { ativo: f.ativo.checked, tipo: f.tipo.value, chave: n.chave, nome, cidade, mostrarCliente: f.cliente.checked };
  };
  ov.querySelector('[data-testar]').onclick = () => {
    const d = ler();
    if (d) desenharPixLoja(ov.querySelector('[data-teste]'), { valorCentavos: 100, txid: 'TESTE', loja: { pixLoja: { ...d, ativo: true } } });
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const desligando = !f.ativo.checked;
    const d = desligando && !f.chave.value.trim() ? { ativo: false } : ler();
    if (!d) return;
    if (!(await confirmarSenha())) return;
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const pixLojaNovo = desligando && !d.chave ? { ...atual, ativo: false } : d;
      await updateDoc(doc(db, 'lojas', AppState.lojaId), { pixLoja: { ...pixLojaNovo, atualizadoEm: serverTimestamp() } });
      AppState.lojaDados.pixLoja = pixLojaNovo;
      showToast(pixLojaNovo.ativo ? '💠 Chave Pix salva! O QR já aparece no caixa.' : 'Chave Pix desligada.');
      fechar();
    } catch (err) {
      console.error(err);
      showToast('Não foi possível salvar. Tente de novo.');
      btn.disabled = false;
    }
  };
}
