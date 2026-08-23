// ============================================================================
// firebase-config.js — Configuración de Firebase para Quesitos.
// Sigue los pasos del README.md para crear tu proyecto gratis.
// ============================================================================

export const firebaseConfig = {
  apiKey: "AIzaSyCQYCxF4QMXv1viTgPN6kiBS1B3b8clBb0",
  authDomain: "preguntas2-d2cca.firebaseapp.com",
  databaseURL: "https://preguntas2-d2cca-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "preguntas2-d2cca",
  storageBucket: "preguntas2-d2cca.firebasestorage.app",
  messagingSenderId: "516737682225",
  appId: "1:516737682225:web:d74ab2c9983e16abe13e10",
  measurementId: "G-63MYCKLX5J"
};

export function isFirebaseConfigured() {
  return Object.values(firebaseConfig).every(
    (v) => v && !String(v).includes("PEGA_AQUI") && !String(v).includes("TU_PROYECTO")
  );
}
