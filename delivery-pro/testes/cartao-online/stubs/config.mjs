export const FIREBASE_CONFIG = {}; export const WORKER_API_URL = ''; export const app = {}; export const auth = { currentUser: null }; export const db = {};
export const pacoteVitrine = () => null; export const lerRapido = async () => null; export const saudacao = () => 'Olá';
export function deDadosDoPacote(v){return v;}
export function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
export function formatarCentavos(c){return 'R$ '+((Number(c)||0)/100).toFixed(2).replace('.',',');}
export function showToast(m){globalThis.__avisos.push(String(m));}
export const ICONE_GOOGLE = '<svg width="20" height="20"></svg>';
