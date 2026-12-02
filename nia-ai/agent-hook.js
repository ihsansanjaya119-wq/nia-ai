/* Nia AI — hook di halaman toko (disajikan server demo di /agent-hook.js).
   Tugasnya SATU: saat pelanggan menekan "Saya Sudah Transfer" (#paidBtn),
   kirim salinan pesanan ke API agen (/api/order) secara fire-and-forget,
   beserta foto bukti transfer (data URL) kalau pelanggan sudah mengunggahnya.
   TIDAK BOLEH mengganggu alur WhatsApp yang sudah ada: tidak ada preventDefault,
   tidak ada alert, tidak ada perubahan tampilan. Kalau server tidak ada,
   fetch gagal diam-diam dan alur toko tetap jalan seperti biasa. */
(function () {
  'use strict';

  /* C3 (ronde 4): kunci keranjang beracun ("constructor" dst.) dari
     localStorage jangan ikut terkirim sebagai item pesanan. */
  var KNOWN_IDS = ['risol', 'onde', 'nona', 'klepon', 'lapis', 'dadar'];
  function readCart() {
    try {
      var raw = window.localStorage && localStorage.getItem('nia-cart');
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      var items = [];
      Object.keys(parsed || {}).forEach(function (id) {
        if (KNOWN_IDS.indexOf(id) === -1) return;
        var qty = Math.floor(Number(parsed[id]));
        if (qty >= 1 && qty <= 99) items.push({ id: id, qty: qty });
      });
      return items;
    } catch (e) { return []; }
  }

  /* Metode bayar dibaca dari state toko (window.KueNia.getPayMethod),
     bukan dari DOM: tombol-tombol .method-btn lain (pengiriman,
     fulfil) juga memakai class .selected, jadi selector
     '.method-btn.selected' menangkap tombol "Ambil Sendiri" yang tidak
     punya data-method dan selalu jatuh ke "qris" (bug K4). Fallback
     tetap membaca DOM, tapi hanya tombol yang punya data-method. */
  function selectedMethod() {
    try {
      if (window.KueNia && window.KueNia.getPayMethod) {
        var s = window.KueNia.getPayMethod();
        if (s === 'dana' || s === 'qris') return s;
      }
    } catch (e) { /* abaikan, pakai fallback DOM */ }
    var sel = document.querySelector('[data-method].selected');
    var m = sel && sel.getAttribute('data-method');
    return m === 'dana' ? 'dana' : 'qris';
  }

  /* SALDO NIA: metode bayar saldo dibaca dari toko
     (window.KueNia.getSaldoPayment — dibuat W-UI): {method:
     'saldo'|'saldo_partial', idempotencyKey} — kunci unik per
     percobaan bayar, dipakai ulang sampai pesanan berhasil. Di luar
     metode saldo, toko mengembalikan null. Bila fungsi tidak ada
     (hook dipanggil dari konteks lain / situs lama) atau bentuknya
     tidak dikenal, kembalikan null — pesanan diperlakukan sebagai
     transfer biasa (jangan crash, jangan kirim payment palsu). */
  function saldoPayment() {
    try {
      if (window.KueNia && window.KueNia.getSaldoPayment) {
        var sp = window.KueNia.getSaldoPayment();
        if (sp && (sp.method === 'saldo' || sp.method === 'saldo_partial')) return sp;
      }
    } catch (e) { /* abaikan, perlakukan sebagai transfer biasa */ }
    return null;
  }

  /* SALDO NIA: sisa tagihan yang masih harus dibayar via transfer
     pada 'saldo_partial' = total layar − saldo member. Dipakai
     gerbang bukti: bukti hanya wajib bila sisa > 0. Bila total /
     saldo tidak bisa dibaca (fungsi toko tidak ada), kembalikan 1 —
     arah aman: bukti tetap diminta seperti dulu. */
  function saldoRemainDue() {
    try {
      var total = null;
      if (window.KueNia && window.KueNia.getExpectedTotal) {
        var exp = window.KueNia.getExpectedTotal();
        if (typeof exp === 'number' && isFinite(exp)) total = exp;
      } else if (window.KueNia && window.KueNia.cartTotals) {
        var ct = window.KueNia.cartTotals();
        if (ct && typeof ct.total === 'number' && isFinite(ct.total)) total = ct.total;
      }
      var bal = null;
      if (window.KueNia && window.KueNia.getSaldoBalance) {
        var b = window.KueNia.getSaldoBalance();
        if (typeof b === 'number' && isFinite(b)) bal = b;
      }
      if (total === null || bal === null) return 1;
      return Math.max(0, total - bal);
    } catch (e) { return 1; }
  }

  /* Idempotency (bug K5 + R2-07 + R3-35): satu percobaan checkout = SATU
     kunci acak (crypto.randomUUID, fallback timestamp+random) yang dikirim
     sebagai header `Idempotency-Key` — server menyimpan kunci + id
     pesanan (TTL 24 jam) dan mengembalikan pesanan yang sama bila
     kunci yang sama masuk lagi, tanpa potong stok kedua.
     R3-35: kunci yang SAMA dipakai ulang sampai server menjawab 201
     definitif (atau pesanan baru yang disengaja sesudah sukses) —
     JANGAN buat kunci baru / reset di .catch, 409, atau 400. Alasannya:
     bila POST pertama sudah sampai server tapi respons 201-nya hilang
     (koneksi putus), retry dengan kunci BARU membuat pesanan ganda +
     stok terpotong 2x, sementara retry dengan kunci yang sama didedupe
     server menjadi pesanan yang sama. `lastReportKey` (hash isi payload)
     tetap direset saat gagal supaya klik ulang benar-benar mengirim
     ulang (dengan kunci idempotency yang sama); yang dipertahankan
     hanya `lastAttemptKey`. Kunci juga disimpan di sessionStorage
     supaya retry sesudah reload halaman tetap memakai kunci yang sama. */
  var lastReportKey = null;
  var lastAttemptKey = null;
  try {
    var savedAttemptKey = window.sessionStorage && sessionStorage.getItem('nia-attempt-key');
    if (savedAttemptKey) lastAttemptKey = String(savedAttemptKey);
  } catch (e) { /* abaikan */ }
  function persistAttemptKey() {
    try {
      if (lastAttemptKey) sessionStorage.setItem('nia-attempt-key', lastAttemptKey);
      else sessionStorage.removeItem('nia-attempt-key');
    } catch (e) { /* abaikan */ }
  }
  function newAttemptKey() {
    try {
      if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    } catch (e) { /* fallback di bawah */ }
    return 'att-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
  }
  /* R2-21: hash bukti masuk ke kunci idempotency, supaya bukti yang
     BERBEDA = percobaan berbeda (dulu: klik susulan dengan bukti
     dianggap duplikat dan buktinya hilang). Hash FNV-1a 32-bit atas
     seluruh string data URL — cukup sebagai pembeda isi, bukan
     pengaman kriptografis (server menyimpan SHA-256 aslinya). */
  function proofHash(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16);
  }
  function reportKey(payload) {
    try {
      return JSON.stringify([
        payload.items, payload.nama, payload.senderName, payload.waNumber,
        payload.method, payload.fulfil || null,
        payload.voucherCode || null, payload.delivery || null,
        // SALDO NIA: metode payment membedakan percobaan (saldo vs
        // transfer dengan isi keranjang yang sama bukan duplikat).
        payload.payment ? payload.payment.method : null,
        payload.proof ? proofHash(payload.proof) : null
      ]);
    } catch (e) { return null; }
  }

  // Tombol bayar dinonaktifkan toko begitu klik pertama lolos validasi
  // (K5); kalau hook ternyata tidak mengirim apa-apa (keranjang kosong,
  // nama kosong, atau duplikat), tombol diaktifkan lagi supaya tidak
  // terkunci selamanya — pengiriman ganda tetap dicegah kunci idempotency.
  function reenablePaidButton() {
    try { if (window.KueNia && window.KueNia.resetPaidButton) window.KueNia.resetPaidButton(); } catch (e) {}
  }

  function reportOrder() {
    try {
      var items = readCart();
      if (!items.length) { reenablePaidButton(); return; }
      var namaEl = document.getElementById('cartNama');
      var nama = namaEl ? (namaEl.value || '').trim() : '';
      if (!nama) { reenablePaidButton(); return; } // nama kosong: situs sudah memblokir di validasinya sendiri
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
      // SALDO NIA: metode bayar saldo dibaca dari toko
      // (window.KueNia.getSaldoPayment — dibuat W-UI) dan dilampirkan
      // sebagai payload.payment {method, idempotencyKey} untuk
      // POST /api/order (kontrak COORDINATOR.md). Tanpa fungsi itu
      // (konteks lain / situs lama), saldoPayment() mengembalikan
      // null dan pesanan jalan sebagai transfer biasa seperti dulu.
      var saldoPay = saldoPayment();
      if (saldoPay) {
        payload.payment = { method: saldoPay.method };
        if (typeof saldoPay.idempotencyKey === 'string' && saldoPay.idempotencyKey) {
          payload.payment.idempotencyKey = saldoPay.idempotencyKey;
        }
      }
      // Foto bukti transfer (diunggah pelanggan di langkah pembayaran,
      // disimpan situs di window.__niaProof sebagai data URL).
      // R2-21: TANPA bukti, hook BATAL kirim — jangan POST dan jangan
      // tandai terkirim. Validasi toko sendiri yang menampilkan
      // peringatan "bukti wajib ada"; pesanan tanpa bukti tidak boleh
      // tercatat di server.
      // SALDO NIA: pengecualian bukti hanya untuk pembayaran saldo —
      // 'saldo' lunas dari saldo (tanpa transfer, tanpa bukti);
      // 'saldo_partial' butuh bukti hanya bila masih ada sisa yang
      // dibayar via transfer (saldoRemainDue() > 0). Bila sisa 0,
      // tidak ada transfer yang perlu dibuktikan. qris/dana tetap
      // wajib bukti seperti dulu.
      try {
        var p = window.__niaProof;
        if (p && p.dataUrl) payload.proof = p.dataUrl;
      } catch (e) { /* abaikan */ }
      var needsProof = true;
      if (payload.payment && payload.payment.method === 'saldo') needsProof = false;
      else if (payload.payment && payload.payment.method === 'saldo_partial') needsProof = saldoRemainDue() > 0;
      if (needsProof && !payload.proof) { reenablePaidButton(); return; }
      // R2-06 + R3 (UI silang c): total yang dilihat pelanggan di layar
      // (dihitung toko dari harga + promo + diskon + ongkir yang sama
      // dengan server). Server membandingkan dengan total hitungannya
      // dan menolak 409 bila total server lebih besar (harga berubah di
      // tengah checkout). Sesudah 409, getExpectedTotal() mengembalikan
      // total BARU server, jadi percobaan ulang tidak 409 berulang.
      try {
        if (window.KueNia && window.KueNia.getExpectedTotal) {
          var exp = window.KueNia.getExpectedTotal();
          if (typeof exp === 'number') payload.expectedTotal = exp;
        } else if (window.KueNia && window.KueNia.cartTotals) {
          var ct = window.KueNia.cartTotals();
          if (ct && typeof ct.total === 'number') payload.expectedTotal = ct.total;
        }
      } catch (e) { /* abaikan — tanpa expectedTotal, perilaku lama */ }
      // Sesi login member (Gelombang C): token dari localStorage ikut
      // sebagai header Authorization supaya pesanan terikat ke akun
      // (poin + tier dari akun). Tanpa token, pesanan tetap jalan
      // sebagai tamu seperti biasa.
      var orderHeaders = { 'Content-Type': 'application/json' };
      try {
        var tok = window.localStorage && localStorage.getItem('nia-session');
        if (tok) orderHeaders.Authorization = 'Bearer ' + tok;
      } catch (e) { /* abaikan */ }
      // Idempotency K5: klik ganda / klik ulang dengan isi keranjang
      // yang sama tidak mengirim POST kedua.
      var key = reportKey(payload);
      if (key && key === lastReportKey) { reenablePaidButton(); return; }
      if (key) lastReportKey = key;
      // R2-07 + R3-35: pakai ULANG kunci percobaan yang sama sampai
      // server menjawab 201 definitif — jangan buat kunci baru tiap
      // klik ulang (itu mengalahkan dedupe server).
      if (!lastAttemptKey) lastAttemptKey = newAttemptKey();
      persistAttemptKey();
      if (lastAttemptKey) orderHeaders['Idempotency-Key'] = lastAttemptKey;
      var sentOk = false;
      fetch('/api/order', {
        method: 'POST',
        headers: orderHeaders,
        body: JSON.stringify(payload)
      }).then(function (r) {
        // R2-06: server menolak 409 — harga berubah sesudah pelanggan
        // melihat total. Tampilkan peringatan dengan total terbaru
        // (toko membangun ulang tautan WA dengan total baru, jadi pesan
        // WA TIDAK terkirim dengan total lama) dan JANGAN anggap
        // pesanan terkirim. R3-35: lastAttemptKey DIPERTAHANKAN —
        // percobaan berikutnya (dengan total baru) memakai kunci yang
        // sama; hanya lastReportKey yang direset supaya klik ulang
        // benar-benar mengirim (isi payload berubah karena
        // expectedTotal baru).
        if (r && r.status === 409) {
          return r.json().catch(function () { return null; }).then(function (d) {
            try {
              if (window.KueNia && window.KueNia.showPriceChangedWarning) {
                window.KueNia.showPriceChangedWarning(d && d.serverTotal);
              }
            } catch (e) { /* abaikan — alur WA tetap jalan */ }
            lastReportKey = null;
            try { if (window.KueNia && window.KueNia.resetPaidButton) window.KueNia.resetPaidButton(); } catch (e) {}
            return null;
          });
        }
        // R3 (UI silang d): 401 = sesi member habis di tengah checkout.
        // Hapus sesi + badge lewat toko, beri tahu pelanggan, dan
        // JANGAN kirim ulang otomatis — pesanan tetap bisa dilanjutkan
        // sebagai tamu lewat klik berikutnya (kunci idempotency tetap
        // dipertahankan seperti 409/400 di atas).
        if (r && r.status === 401) {
          try {
            if (window.KueNia && window.KueNia.handleOrderSessionExpired) window.KueNia.handleOrderSessionExpired();
            else if (window.localStorage) localStorage.removeItem('nia-session');
          } catch (e) { /* abaikan — alur WA tetap jalan */ }
          lastReportKey = null;
          try { if (window.KueNia && window.KueNia.resetPaidButton) window.KueNia.resetPaidButton(); } catch (e) {}
          return null;
        }
        // Server boleh menolak (400 — mis. stok tidak cukup, bukti
        // sudah dipakai): itu bukan kegagalan halaman. Pesanan tetap
        // jalan lewat WhatsApp. TAPI alasan penolakan HARUS disampaikan
        // ke pelanggan (NOTIF-02) — dulu 400 gagal diam-diam total:
        // pelanggan melihat tampilan bukti seolah pesanan berhasil,
        // sementara dashboard tidak pernah menerima apa-apa.
        // Pesanan yang ditolak TIDAK dihitung terkirim: R3-35 —
        // lastAttemptKey dipertahankan, hanya lastReportKey yang
        // direset, dan tombol diaktifkan lagi supaya bisa dicoba ulang
        // dengan kunci idempotency yang sama.
        // C6 (ronde 4): server MENJAWAB tapi gagal (500/503/dll.) —
        // beri tahu pelanggan dengan jelas (bukan diam-diam), supaya
        // ia tidak mengira pesanan sudah tercatat.
        if (!r || !r.ok) {
          lastReportKey = null;
          if (r && r.status === 400) {
            r.json().catch(function () { return null; }).then(function (d) {
              try { if (window.KueNia && window.KueNia.notifyOrderRejected) window.KueNia.notifyOrderRejected((d && d.error) || 'Pesanan tidak valid.'); } catch (e) {}
            });
          } else if (r) {
            try { if (window.KueNia && window.KueNia.notifyOrderFailed) window.KueNia.notifyOrderFailed(); } catch (e) {}
          }
          try { if (window.KueNia && window.KueNia.resetPaidButton) window.KueNia.resetPaidButton(); } catch (e) {}
          return null;
        }
        sentOk = true;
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
        // K5 (c): pembayaran berhasil terkirim — kosongkan keranjang
        // supaya klik ulang tidak bisa mengirim ulang pesanan yang sama,
        // dan pesanan berikutnya mulai dari keranjang kosong.
        // 201 = jawaban definitif: kunci idempotency boleh direset
        // (pesanan berikutnya yang disengaja memakai kunci baru).
        if (sentOk) {
          lastReportKey = null;
          lastAttemptKey = null;
          persistAttemptKey();
          try { if (window.KueNia && window.KueNia.clearCartAfterPayment) window.KueNia.clearCartAfterPayment(); } catch (e) {}
        }
      }).catch(function () {
        // server tidak ada / respons hilang — diam-diam gagal, alur WA
        // tetap jalan. R3-35: lastAttemptKey DIPERTAHANKAN supaya retry
        // (klik ulang / reload) memakai kunci yang sama dan didedupe
        // server bila POST pertama ternyata sudah membuat pesanan;
        // hanya lastReportKey yang direset supaya klik ulang
        // benar-benar mengirim ulang. Tombol diaktifkan lagi supaya
        // pelanggan bisa menekan ulang (bukan terkunci selamanya).
        // C6 (ronde 4): JANGAN gagal diam-diam lagi — tandai server
        // terputus (toko memblokir tombol bayar + tautan WA basi) dan
        // beri tahu pelanggan bahwa pesanan belum tercatat.
        lastReportKey = null;
        try { if (window.KueNia && window.KueNia.markServerLost) window.KueNia.markServerLost(); } catch (e) {}
        /* Hanya beri tahu bila server memang pernah terjangkau di sesi
           ini — di situs statis tanpa server, alur WA adalah jalur
           normal dan tidak ada yang perlu diberitahu. */
        try {
          if (window.KueNia && window.KueNia.isServerReachable && window.KueNia.isServerReachable() &&
              window.KueNia.notifyOrderFailed) window.KueNia.notifyOrderFailed();
        } catch (e) {}
        try { if (window.KueNia && window.KueNia.resetPaidButton) window.KueNia.resetPaidButton(); } catch (e) {}
      });
    } catch (e) { reenablePaidButton(); /* jangan pernah merusak halaman toko */ }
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
