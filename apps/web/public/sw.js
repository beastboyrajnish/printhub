/* Print Hub Service Worker — Windows / OS Native Order Notification Handler */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  const action = event.action; // 'accept' | 'reject' | ''
  const data = event.notification.data || {};
  event.notification.close();

  if ((action === 'accept' || action === 'reject') && data.orderId && data.apiBaseUrl && data.token) {
    const endpoint = `${data.apiBaseUrl.replace(/\/$/, '')}/orders/${data.orderId}/${action}`;
    const body = action === 'reject' ? JSON.stringify({ reason: 'Rejected by shopkeeper' }) : '{}';

    event.waitUntil(
      fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${data.token}`,
        },
        body,
      })
        .catch(() => null)
        .then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
        .then((clients) => {
          for (const client of clients) {
            client.postMessage({
              type: 'ORDER_ACTION_DONE',
              orderId: data.orderId,
              action,
            });
          }
        }),
    );
    return;
  }

  // Fallback click on body: focus or open /dashboard
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('/dashboard');
      }
      return undefined;
    }),
  );
});
