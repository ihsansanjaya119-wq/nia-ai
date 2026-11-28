/* Nia AI — hook di halaman toko (disajikan server demo di /agent-hook.js).
   Tugasnya SATU: saat pelanggan menekan "Saya Sudah Transfer" (#paidBtn),
   kirim salinan pesanan ke API agen (/api/order) secara fire-and-forget.
   TIDAK BOLEH mengganggu alur WhatsApp yang sudah ada: tidak ada preventDefault,
   tidak ada alert, tidak ada perubahan tampilan. Kalau server tidak ada,
   fetch gagal diam-diam dan alur toko tetap jalan seperti biasa. */
(function () {
  'use strict';

  function readCart() {
    try {
      var raw = window.localStorage && localStorage.getItem('nia-cart');
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      var items = [];
      Object.keys(parsed || {}).forEach(function (id) {
        var qty = Math.floor(Number(parsed[id]));
        if (qty >= 1 && qty <= 99) items.push({ id: id, qty: qty });
      });
      return items;
    } catch (e) { return []; }
  }

  function selectedMethod() {
    var sel = document.querySelector('.method-btn.selected');
    var m = sel && sel.getAttribute('data-method');
    return m === 'dana' ? 'dana' : 'qris';
  }

  function reportOrder() {
    try {
      var items = readCart();
      if (!items.length) return;
      var namaEl = document.getElementById('cartNama');
      var nama = namaEl ? (namaEl.value || '').trim() : '';
      if (!nama) return; // nama kosong: situs sudah memblokir di validasinya sendiri
      var notesEl = document.getElementById('cartNotes');
      fetch('/api/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nama: nama,
          items: items,
          catatan: notesEl ? notesEl.value : '',
          method: selectedMethod()
        })
      }).catch(function () { /* server tidak ada — diam-diam gagal, alur WA tetap jalan */ });
    } catch (e) { /* jangan pernah merusak halaman toko */ }
  }

  function bind() {
    var btn = document.getElementById('paidBtn');
    if (btn) btn.addEventListener('click', reportOrder);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
