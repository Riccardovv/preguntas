// ============================================================================
// notifications.js — Notificaciones locales de turno.
// Usa la Web Notification API + un Service Worker para que funcionen incluso
// cuando la app PWA está en segundo plano.
// AVISO: las notificaciones push reales (app cerrada) requieren un backend.
// ============================================================================

let swRegistration = null;

export async function init() {
  if (!("serviceWorker" in navigator)) return;
  try {
    // Limpiamos cualquier SW antiguo para evitar que sirva caché vieja
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const r of regs) await r.unregister();
    swRegistration = await navigator.serviceWorker.register("sw.js?v=3");
  } catch (err) {
    // Ignoramos errores de SW: las notificaciones seguirán funcionando en foreground
  }
}

export function isSupported() {
  return "Notification" in window;
}

export function getPermission() {
  if (!isSupported()) return "denied";
  return Notification.permission;
}

export async function requestPermission() {
  if (!isSupported()) return false;
  const result = await Notification.requestPermission();
  return result === "granted";
}

export async function notify(title, body) {
  if (!isSupported() || Notification.permission !== "granted") return;

  // Preferimos el Service Worker: funciona también con la app en segundo plano
  if (swRegistration && swRegistration.active) {
    swRegistration.active.postMessage({ type: "notify", title, body });
    return;
  }

  // Fallback: notificación directa (solo foreground)
  try {
    new Notification(title, { body, icon: "assets/icon.svg" });
  } catch {
    // ignorar
  }
}
