/* Service Worker mínimo para notificações confiáveis no celular e desktop */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ("focus" in client) {
            client.postMessage({
              type: "OPEN_ATENDIMENTO",
              atendimentoId: data.atendimentoId || null,
              channel: data.channel || null,
              fromDigits: data.fromDigits || null,
              contactName: data.contactName || null,
            });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          const query = data.atendimentoId
            ? `/?atendimento=${encodeURIComponent(data.atendimentoId)}`
            : "/";
          return self.clients.openWindow(query);
        }
        return undefined;
      })
  );
});
