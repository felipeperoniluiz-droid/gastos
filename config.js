// Configuração do Firebase (projeto gastos-do-mes-3dcb1).
// Estes valores são públicos por natureza: quem protege os dados são as regras do Firestore.
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCbops5JqMsIHUyJ5oFf261CBCZSiSXALo",
  authDomain: "gastos-do-mes-3dcb1.firebaseapp.com",
  projectId: "gastos-do-mes-3dcb1",
  appId: "1:148639773065:web:0e027ac2f1178bc8b33158"
};

// Leitura da nota com IA (Cloudflare Worker). Vazio = usa a leitura simples (QR + OCR).
window.AI_ENDPOINT = "";
window.AI_SECRET = "";

// Notificações no celular (Cloudflare Worker gastos-push). Sem segredo: o servidor confere o login do Firebase.
window.PUSH_ENDPOINT = "https://gastos-push.felipeperoniluiz.workers.dev";
