/* Nia AI — hook di halaman toko (disajikan server demo di /agent-hook.js).
   Tugasnya SATU: saat pelanggan menekan "Saya Sudah Transfer" (#paidBtn),
   kirim salinan pesanan ke API agen (/api/order) secara fire-and-forget,
   beserta foto bukti transfer (data URL) kalau pelanggan sudah mengunggahnya.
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
      var senderEl = document.getElementById('paySender');
      var waEl = document.getElementById('payWa');
      var payload = {
        nama: nama,
        items: items,
        catatan: notesEl ? notesEl.value : '',
        method: selectedMethod(),
        // Data konfirmasi pembayaran (wajib diisi di langkah bayar —
        // situs sudah memvalidasinya; server memvalidasi lagi).
        senderName: senderEl ? senderEl.value : '',
        waNumber: waEl ? waEl.value : ''
      };
      // Pre-order, voucher, ongkir (7 fitur baru) — dibaca dari
      // window.KueNia. Kalau tidak ada (situs statis), tidak dikirim dan
      // server memakai nilai default (hari ini, tanpa voucher, ambil sendiri).
      try {
        if (window.KueNia) {
          var f = window.KueNia.getFulfil && window.KueNia.getFulfil();
          if (f) payload.fulfil = f;
          var v = window.KueNia.getVoucher && window.KueNia.getVoucher();
          if (v && v.code) payload.voucherCode = v.code;
          var dl = window.KueNia.getDelivery && window.KueNia.getDelivery();
          if (dl && dl.method) payload.delivery = dl;
        }
      } catch (e) { /* abaikan */ }
      // Foto bukti transfer (diunggah pelanggan di langkah pembayaran,
      // disimpan situs di window.__niaProof sebagai data URL).
      // Kalau tidak ada, pesanan tetap dikirim tanpa bukti — server
      // menerimanya sebagai proofUrl null.
      try {
        var p = window.__niaProof;
        if (p && p.dataUrl) payload.proof = p.dataUrl;
      } catch (e) { /* abaikan */ }
      // Sesi login member (Gelombang C): token dari localStorage ikut
      // sebagai header Authorization supaya pesanan terikat ke akun
      // (poin + tier dari akun). Tanpa token, pesanan tetap jalan
      // sebagai tamu seperti biasa.
      var orderHeaders = { 'Content-Type': 'application/json' };
      try {
        var tok = window.localStorage && localStorage.getItem('nia-session');
        if (tok) orderHeaders.Authorization = 'Bearer ' + tok;
      } catch (e) { /* abaikan */ }
      fetch('/api/order', {
        method: 'POST',
        headers: orderHeaders,
        body: JSON.stringify(payload)
      }).then(function (r) {
        // Server boleh menolak (400 — mis. stok tidak cukup): itu bukan
        // kegagalan halaman. Pesanan tetap jalan lewat WhatsApp.
        if (!r || !r.ok) return null;
        return r.json().catch(function () { return null; });
      }).then(function (d) {
        // Tangkap kode pesanan dari respons 201 supaya pelanggan bisa
        // melacak pesanannya — tanpa pernah memblokir alur WhatsApp.
        try {
          if (d && d.order && d.order.id) {
            window.__niaOrderId = d.order.id;
            try { localStorage.setItem('nia-last-order', d.order.id); } catch (e) {}
            if (window.KueNia && window.KueNia.setOrderId) window.KueNia.setOrderId(d.order.id);
          }
        } catch (e) { /* abaikan */ }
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
