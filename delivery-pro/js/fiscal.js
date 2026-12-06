// Nota fiscal (plano Pro): CPF/CNPJ do consumidor no pedido e emissão da NFC-e.
// Regras que valem no app e no Worker (a MESMA conta existe lá — se mudar aqui, mude lá):
// - O número completo NUNCA fica no pedido (o pedido abre por link de acompanhamento). Ele vai para
//   lojas/{id}/fiscalPedidos/{pedidoId}, que só o servidor lê. No pedido fica só o bloco "fiscal" com o número mascarado.
// - O comprovante do sistema NÃO é nota fiscal. Só vale como Nota Fiscal Paulista a NFC-e autorizada pela SEFAZ-SP.
import { temPro } from './plano.js';
import { auth } from './config.js';

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

export function cpfValido(c) {
  c = soDigitos(c);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  for (const t of [9, 10]) {
    let s = 0;
    for (let i = 0; i < t; i++) s += Number(c[i]) * (t + 1 - i);
    if (((s * 10) % 11) % 10 !== Number(c[t])) return false;
  }
  return true;
}

export function cnpjValido(c) {
  c = soDigitos(c);
  if (c.length !== 14 || /^(\d)\1{13}$/.test(c)) return false;
  for (const t of [12, 13]) {
    let s = 0, p = t - 7;
    for (let i = 0; i < t; i++) { s += Number(c[i]) * p; p = p === 2 ? 9 : p - 1; }
    const d = s % 11 < 2 ? 0 : 11 - (s % 11);
    if (d !== Number(c[t])) return false;
  }
  return true;
}

// Vazio = cliente não quer nota (ok). Devolve { ok, vazio, tipo: 'cpf'|'cnpj', numero, erro }
export function lerDocumento(v) {
  const n = soDigitos(v);
  if (!n) return { ok: true, vazio: true };
  if (n.length === 11) return cpfValido(n) ? { ok: true, tipo: 'cpf', numero: n } : { ok: false, erro: 'CPF inválido. Confira os números.' };
  if (n.length === 14) return cnpjValido(n) ? { ok: true, tipo: 'cnpj', numero: n } : { ok: false, erro: 'CNPJ inválido. Confira os números.' };
  return { ok: false, erro: 'O CPF tem 11 números e o CNPJ tem 14.' };
}

export function formatarDocumento(n) {
  n = soDigitos(n);
  if (n.length === 11) return n.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (n.length === 14) return n.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return n;
}

// CPF é dado pessoal: no pedido aparece só o meio. CNPJ é dado de empresa (público): aparece inteiro.
export function mascararDocumento(n) {
  n = soDigitos(n);
  if (n.length === 11) return `***.${n.slice(3, 6)}.${n.slice(6, 9)}-**`;
  return formatarDocumento(n);
}

// Máscara enquanto digita: até 11 números vira CPF, de 12 a 14 vira CNPJ
export function mascaraDigitando(v) {
  const n = soDigitos(v).slice(0, 14);
  if (n.length <= 11) return n.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/(\d{3})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3-$4');
  return n.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{0,2})/, '$1.$2.$3/$4-$5');
}
export function ligarMascaraDocumento(input) {
  if (!input) return;
  input.addEventListener('input', () => { input.value = mascaraDigitando(input.value); input.setCustomValidity(''); });
}

// A loja pede CPF/CNPJ na finalização? (só no Pro e se o dono ligou)
export function lojaPedeCpf(loja) {
  return Boolean(temPro(loja) && loja && loja.fiscal && loja.fiscal.pedirCpf);
}
// A loja ligou a emissão automática de NFC-e? (só no Pro)
export function lojaEmiteNfce(loja) {
  return Boolean(temPro(loja) && loja && loja.fiscal && loja.fiscal.emissaoAtiva);
}

// Bloco gravado no pedido (sem o número completo)
export function blocoFiscal(doc) {
  return {
    solicitarNota: true,
    tipoDocumento: doc.tipo,
    documentoMascarado: mascararDocumento(doc.numero),
    statusEmissao: 'pendente_emissao',
    modelo: 'NFC-e',
    chaveAcesso: null,
    numeroNota: null,
    urlDanfe: null,
    erroEmissao: null
  };
}

export const TEXTO_STATUS_NOTA = {
  pendente_emissao: 'aguardando emissão',
  emitindo: 'emitindo...',
  autorizada: 'NFC-e autorizada',
  rejeitada: 'rejeitada pela SEFAZ',
  erro: 'erro na emissão',
  aguardando_configuracao: 'emissão automática ainda não configurada'
};

// Chamada ao servidor (/api/fiscal). acao: 'guardar' | 'ver' | 'emitir' | 'config' | 'statusConfig'
export async function chamarFiscal(lojaId, corpo) {
  const u = auth.currentUser;
  if (!u) throw new Error('Entre de novo.');
  const r = await fetch('/api/fiscal', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await u.getIdToken()}` }, body: JSON.stringify({ lojaId, ...corpo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.erro || 'Não foi possível concluir agora.'); e.status = r.status; e.dados = d; throw e; }
  return d;
}
