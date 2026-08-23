// Service Worker básico para Quesitos.
// Permite mostrar notificaciones locales mientras la app está abierta o en
// segundo plano. No implementa push real (eso requeriría un backend).

self.addEventListener("install", (e) => {
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(clients.claim());
});

self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "notify") {
    self.registration.showNotification(e.data.title, {
      body: e.data.body,
      icon: "assets/icon.svg",
      badge: "assets/icon.svg",
      tag: "quesitos-turno",
      renotify: true,
    });
  }
});
