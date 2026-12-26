// v321: presença da equipe — sinal leve (1x/min) para o dono ver quem está
// online agora e o último acesso de cada pessoa, em qualquer tipo de loja.
import { db, auth } from './config.js';
import { AppState } from './router.js';
import { doc, setDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

let ligado = false;
export function ligarPresencaEquipe(tela, nome = '') {
  if (ligado || !auth.currentUser || !AppState.lojaId) return;
  ligado = true;
  const uid = auth.currentUser.uid;
  const bater = () => {
    if (document.hidden) return;
    setDoc(doc(db, 'lojas', AppState.lojaId, 'presencaEquipe', uid), {
      nome: String(nome || auth.currentUser.displayName || 'Equipe').slice(0, 60),
      tela: String(tela || 'painel').slice(0, 30),
      em: Date.now()
    }).catch(() => {});
  };
  bater();
  setInterval(bater, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) bater(); });
}
