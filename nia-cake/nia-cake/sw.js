/* Nia AI — Service Worker untuk notifikasi pesanan (Web Push).
   File ini HARUS tetap file terpisah di root situs (/sw.js) — JANGAN
   di-inline ke single-file build, karena Service Worker hanya bisa
   didaftarkan dari file sendiri. Scope-nya / (seluruh situs).
   Menampilkan notifikasi dari pesan push server; klik notifikasi
   membuka dashboard. Tidak mengubah halaman toko sama sekali. */
'use strict';

self.addEventListener('push', function (event) {
  var data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }
  var title = data.title || 'Pesanan baru!';
  var options = {
    body: data.body || '',
    icon: '/images/klepon.jpg',
    tag: data.tag || 'nia-order',
    data: { url: data.url || '/dashboard' },
    vibrate: [200, 100, 200]
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || '/dashboard';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        try {
          if (new URL(list[i].url).pathname === url) return list[i].focus();
        } catch (e) { /* abaikan URL yang tidak bisa diparse */ }
      }
      return self.clients.openWindow(url);
    })
  );
});
