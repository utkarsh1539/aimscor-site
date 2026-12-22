// Only for "Notify me when approved": Android browsers show page notifications through a service worker.
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if (list[i].url.indexOf(self.registration.scope) === 0 && 'focus' in list[i] && url === self.registration.scope) return list[i].focus();
    return clients.openWindow(url);
  }));
});

// A message from the server (reg-notify): the team's status or slot changed.
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: 'AimScor', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'AimScor', { body: d.body || '', data: { url: d.url || self.registration.scope }, tag: d.tag || 'reg-status', renotify: true }));
});
