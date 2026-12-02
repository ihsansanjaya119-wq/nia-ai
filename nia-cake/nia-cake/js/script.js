/* Kedai Kue Nia — keranjang belanja, cari kue, menu HP, form pesan.
   Semua tombol penting dibuat dengan tautan biasa atau JavaScript sederhana,
   jadi tetap berfungsi. Logika murni (harga, total, pesan WA) diekspos di
   window.KueNia supaya bisa dites. */
(function () {
  'use strict';

  /* tandai bahwa JavaScript jalan — CSS hanya menyembunyikan elemen
     .reveal kalau kelas ini ada (kalau JS mati, semua tetap terlihat) */
  document.documentElement.classList.add('js');

  /* ---- layar intro: hilang otomatis dengan fade begitu halaman siap
     (window load, jeda 400 mdtk), tapi tampil minimal ~1,6 detik supaya
     nama toko sempat terbaca; paling lambat 2,6 detik setelah DOM siap —
     mana yang dulu. Setelah fade, elemen dihapus dari DOM supaya tidak
     menghalangi klik/scroll.
     Fallback bila JavaScript mati ada di CSS (introAutoHide). */
  var introEl = document.getElementById('intro');
  var introHidden = false;
  var introStart = Date.now();
  function hideIntro() {
    if (introHidden || !introEl) return;
    introHidden = true;
    document.body.classList.remove('intro-on');
    document.documentElement.classList.add('intro-done'); /* parallax SDA boleh jalan */
    introEl.classList.add('hide');
    setTimeout(function () {
      if (introEl.parentNode) introEl.parentNode.removeChild(introEl);
    }, 600);
  }
  function hideIntroSoon(delay) {
    /* jangan sembunyikan sebelum intro tampil minimal 1600 mdtk */
    var wait = Math.max(delay, 1600 - (Date.now() - introStart));
    setTimeout(hideIntro, wait);
  }
  if (introEl) {
    document.body.classList.add('intro-on');
    if (document.readyState === 'complete') {
      hideIntroSoon(400);
    } else {
      window.addEventListener('load', function () { hideIntroSoon(400); });
    }
    setTimeout(hideIntro, 2600); // batas maks bila load lambat
  } else {
    /* tanpa elemen intro: parallax SDA langsung boleh jalan */
    document.documentElement.classList.add('intro-done');
  }

  var WA_NUMBER = '6285758981324';

  /* ---- data menu: id -> nama, isi, harga (rupiah) ---- */
  var MENU = {
    risol:  { name: 'Risol Sayur',     isi: 'isi 4', price: 5000,  img: 'images/risol.jpg' },
    onde:   { name: 'Onde-onde Wijen', isi: 'isi 5', price: 10000, img: 'images/onde-onde.jpg' },
    nona:   { name: 'Nona Manis',      isi: 'isi 4', price: 5000,  img: 'images/nona-manis.jpg' },
    klepon: { name: 'Klepon',          isi: 'isi 4', price: 5000,  img: 'images/klepon.jpg' },
    lapis:  { name: 'Kue Lapis',       isi: 'isi 4', price: 4000,  img: 'images/kue-lapis.jpg' },
    dadar:  { name: 'Dadar Gulung',    isi: 'isi 4', price: 5000,  img: 'images/dadar-gulung.jpg' }
  };

  /* C3 (ronde 4): kunci keranjang beracun ("constructor", "toString",
     "valueOf", "hasOwnProperty") — MENU[kunci] itu fungsi bawaan
     Object yang truthy, jadi cek `MENU[id]` saja TIDAK cukup untuk
     membedakan kue asli dari properti bawaan. Selalu pakai helper ini
     (hasOwnProperty) sebelum memakai id sebagai kunci MENU/keranjang. */
  function isMenuId(id) { return Object.prototype.hasOwnProperty.call(MENU, id); }

  /* ---- pembayaran: QRIS / Transfer DANA ----
     ISI DI SINI: nomor DANA toko (contoh: '085758981324').
     Foto QRIS dipasang di panel QRIS pada index.html (images/qris.jpg). */
  var DANA_NUMBER = '085788525365';
  var payMethod = 'qris';
  /* BH18-B08-V3: pilihan metode bayar yang diklik pengguna secara manual.
     QRIS adalah nilai default payMethod, jadi tanpa penanda ini klik QRIS
     manual tidak bisa dibedakan dari "belum memilih" — restore saldo-only
     akan menimpanya kembali ke saldo. Flag ini HANYA disetel oleh klik
     tombol [data-method]; perubahan programatik (restore draf, syncSaldo,
     kosongkan keranjang) TIDAK menyetelnya. */
  var payMethodManual = false;

  function showView(v) {
    $('cartView').hidden = v !== 'cart';
    $('payView').hidden = v !== 'pay';
    $('proofView').hidden = v !== 'proof';
  }
  function renderPay() {
    var t = totals();
    $('payTotal').textContent = fmt(t.total);
    $('payCount').textContent = cartCount(cart) + ' item';
    $('breakSubtotal').textContent = fmt(t.subtotal);
    /* B10: baris diskon hanya menampilkan yang MENANG (voucher vs tier).
       Yang kalah disembunyikan supaya rincian tidak dobel. */
    $('breakVoucherRow').hidden = !(appliedVoucher && !t.tierWins);
    if (appliedVoucher && !t.tierWins) {
      $('breakVoucherCode').textContent = '(' + appliedVoucher.code + ')';
      $('breakVoucher').textContent = '−' + fmt(t.voucherDiscount);
    }
    $('breakTierRow').hidden = !t.tierWins;
    if (t.tierWins) {
      $('breakTierRowName').textContent = '(' + t.tierName + ' ' + t.tierPct + '%)';
      $('breakTier').textContent = '−' + fmt(t.tierDiscount);
    }
    syncVoucherUI();
    var feeRow = $('breakFeeRow');
    feeRow.hidden = deliveryChoice.method !== 'antar';
    if (deliveryChoice.method === 'antar') {
      $('breakFeeZone').textContent = t.zoneName ? '(' + t.zoneName + ')' : '';
      $('breakFee').textContent = t.freeShipping ? 'Gratis' : fmt(t.deliveryFee);
    }
    if (DANA_NUMBER) {
      $('danaNumber').textContent = DANA_NUMBER;
      $('danaEmpty').hidden = true;
      $('copyDanaBtn').hidden = false;
    } else {
      $('danaNumber').textContent = '';
      $('danaEmpty').hidden = false;
      $('copyDanaBtn').hidden = true;
    }
    syncSaldoPayUI();
    updateProofLink();
    applyServerLostState(); // C6: blokir tombol bayar bila server terputus
  }
  /* tautan WA bukti transfer: alamat lengkap sudah terpasang di HTML sejak
     halaman dimuat, diperbarui setiap keranjang/nama/catatan/metode berubah,
     supaya ketukan pengguna langsung membuka tautan (bukan klik buatan JS). */
  /* BH11-E-01b: tautan WA dibekukan sesudah order sukses — jangan
     dibangun ulang dari keranjang kosong oleh renderPay sesudah
     clearCartAfterPayment (tautan rusak jadi Total Rp0 + janji bukti
     transfer). Dibuka lagi saat checkout baru dimulai (checkoutBtn)
     atau keranjang dikosongkan (clearCartBtn). */
  var proofLinkFrozen = false;
  function updateProofLink() {
    if (proofLinkFrozen) return;
    var name = ($('cartNama').value || '').trim();
    var notes = ($('cartNotes').value || '').trim();
    var sender = ($('paySender').value || '').trim();
    var wa = normalizeWa($('payWa').value || '');
    $('proofBtn').href = waLink(buildPaymentMessage(cart, name, notes, payMethod, sender, wa));
    saveCheckoutDraft(); // C5: tiap perubahan checkout disimpan sebagai draf
  }
  /* R2-06: total terbaru dari server sesudah harga berubah di tengah
     checkout (diisi showPriceChangedWarning saat hook menerima 409).
     Selama flag ini aktif, pesan WA memakai total BARU + baris
     peringatan — pesan WA TIDAK terkirim dengan total lama. Direset
     tiap percobaan bayar baru (paidBtn) / pesanan berhasil. */
  var priceChangedTotal = null;
  function showPriceChangedWarning(serverTotal) {
    var n = Math.floor(Number(serverTotal));
    if (!Number.isFinite(n) || n <= 0) return;
    priceChangedTotal = n;
    /* R3 (UI silang c): pesan persis sesuai kontrak — total baru +
       ajakan tekan ulang. */
    toast('Total berubah menjadi ' + fmt(n) + " — tekan 'Saya Sudah Transfer' lagi untuk lanjut dengan total baru.");
    updateProofLink();
  }
  /* R3 (UI silang c): total yang dikirim hook sebagai expectedTotal —
     total baru server bila ada peringatan 409 yang aktif, kalau tidak
     total layar. */
  function getExpectedTotal() {
    if (priceChangedTotal !== null && priceChangedTotal !== undefined) return priceChangedTotal;
    return cartTotals().total;
  }
  function buildPaymentMessage(cart, name, notes, method, sender, wa) {
    var lines = ['Halo Kedai Kue Nia! Saya ' + (name || 'Pelanggan') + '. Saya mau pesan:'];
    var id, promoNames = [];
    for (id in cart) {
      if (!isMenuId(id) || !cart[id]) continue;
      lines.push('- ' + MENU[id].name + ' x' + cart[id] + ' = ' + fmt(priceOf(id) * cart[id]));
      if (promoOf(id)) promoNames.push(MENU[id].name);
    }
    var t = totals();
    /* R2-06: bila harga berubah (409), total yang ditampilkan di pesan
       WA adalah total terbaru dari server, bukan total lama di layar. */
    var shownTotal = (priceChangedTotal !== null && priceChangedTotal !== undefined) ? priceChangedTotal : t.total;
    lines.push('Total: ' + fmt(shownTotal) + '.');
    if (priceChangedTotal !== null && priceChangedTotal !== undefined) {
      lines.push('Harga berubah — total terbaru ' + fmt(priceChangedTotal) + ', cek lagi sebelum bayar.');
    }
    if (promoNames.length && activePromo) {
      lines.push('Promo ' + activePromo.discountPct + '% untuk ' + promoNames.join(', ') + ' sudah termasuk di total.');
    }
    lines.push('Untuk: ' + fulfilLabel() + '.');
    /* B10: baris diskon di pesan WA mengikuti yang menang — tier menang
       menggantikan baris voucher, supaya total WA = total layar = total
       server. */
    if (t.tierWins) {
      lines.push('Diskon member ' + t.tierName + ' (' + t.tierPct + '%): potongan ' + fmt(t.tierDiscount) + '.');
    } else if (appliedVoucher) {
      lines.push('Voucher ' + appliedVoucher.code + ' (' + appliedVoucher.discountPct + '%): potongan ' + fmt(t.voucherDiscount) + '.');
    }
    if (deliveryChoice.method === 'antar') {
      lines.push('Diantar ke ' + (t.zoneName || 'area') + (t.freeShipping ? ' (Gratis ongkir).' : ' (+' + fmt(t.deliveryFee) + ').'));
    } else {
      lines.push('Ambil sendiri.');
    }
    lines.push('Saya sudah bayar via ' + (method === 'qris' ? 'QRIS' : method === 'dana' ? 'Transfer DANA' : 'Saldo Anda') + '.');
    if (method === 'saldo') {
      lines.push('Dibayar pakai Saldo Anda ' + fmt(saldoPayAmount()) + ' (lunas dari saldo).');
    }
    /* C6: server terputus — tandai pesan WA supaya pemilik tahu
       pesanan ini BELUM tercatat di dashboard. */
    if (serverLost) lines.push('BELUM TERCATAT — server toko terputus saat checkout, pesanan ini belum masuk ke toko. Saya kirim bukti dan menunggu konfirmasi pemilik.');
    if (sender) lines.push('Atas nama pengirim: ' + sender + '.');
    if (wa) lines.push('Nomor WhatsApp: ' + wa + '.');
    if (method === 'saldo' && saldoCoversTotal()) lines.push('Tidak ada bukti transfer — dibayar penuh dari Saldo Anda.');
    else lines.push('Bukti transfer saya lampirkan di chat ini.');
    if (lastOrderId) lines.push('Kode pesanan: ' + lastOrderId + '.');
    if (notes) lines.push('Catatan: ' + notes);
    return lines.join('\n');
  }
  /* ---- logika murni (tanpa DOM) ---- */
  function fmt(n) { return 'Rp' + n.toLocaleString('id-ID'); }
  function label(id) {
    /* C7 (ronde 5): guard lama `MENU[id]` lolos untuk kunci prototipe
       ("constructor" -> fungsi Object yang truthy) lalu melempar saat
       membaca .price — pakai isMenuId, dan kembalikan '' untuk id
       yang bukan kue. */
    if (!isMenuId(id)) return '';
    var m = MENU[id];
    return m.name + ' (' + m.isi + ') - ' + fmt(m.price);
  }
  function cartCount(cart) {
    var n = 0, id;
    for (id in cart) if (isMenuId(id)) n += cart[id];
    return n;
  }
  function cartTotal(cart) {
    var t = 0, id;
    for (id in cart) if (isMenuId(id)) t += priceOf(id) * cart[id];
    return t;
  }
  function waLink(message) {
    return 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(message);
  }

  /* ---- state keranjang (disimpan supaya tidak hilang saat refresh) ---- */
  /* BH8-D-07: qty keranjang HARUS ketat — hanya angka bulat ATAU
     string numerik bulat ("2" -> 2) yang diterima; boolean, array,
     pecahan, objek, dan string non-bulat DIBUANG (bukan dikoersi:
     dulu true -> 1, [2] -> 2, 0.5 -> 0, 2.7 -> 2). String boleh
     ber-spasi di ujung (" 2 ") dan bernol depan ("02"). Di luar
     1–99: 0/negatif dibuang, >99 dijepit 99 (seperti sebelumnya). */
  function strictCartQty(v) {
    var n;
    if (typeof v === 'number') {
      if (!Number.isInteger(v)) return null;
      n = v;
    } else if (typeof v === 'string') {
      var s = v.trim();
      if (!/^\d+$/.test(s)) return null;
      n = parseInt(s, 10);
    } else return null;
    if (!(n > 0)) return null;
    return Math.min(99, n);
  }
  var cart = {};
  try {
    var saved = window.localStorage && localStorage.getItem('nia-cart');
    if (saved) {
      var parsed = JSON.parse(saved);
      var id;
      for (id in parsed) {
        var q0 = strictCartQty(parsed[id]);
        if (isMenuId(id) && q0 !== null) cart[id] = q0;
      }
      /* C6-14 (ronde 6): self-heal — bila hasil filter berbeda dari
         mentahnya (mis. kunci beracun "constructor" dari data lama),
         tulis-ulang storage bersih sekali saat boot, supaya racun tidak
         menetap tanpa batas bila pelanggan tidak pernah mengubah
         keranjang. */
      try {
        var cleanedCart = JSON.stringify(cart);
        if (cleanedCart !== saved) localStorage.setItem('nia-cart', cleanedCart);
      } catch (e2) {}
    }
  } catch (e) {
    cart = {};
    /* BH7-C-05 (ronde 7): storage korup total (JSON tidak bisa di-parse)
       juga harus dibersihkan saat boot — tanpa ini racun menetap
       selamanya meski keranjang in-memory sudah {}. Hanya tulis-ulang
       bila storage memang ada isinya (saved truthy); bila getItem
       sendiri yang gagal, saved undefined dan tidak ada yang ditulis. */
    try { if (saved) localStorage.setItem('nia-cart', '{}'); } catch (e2) {}
  }
  function readStoredCart() {
    try {
      var raw = window.localStorage && localStorage.getItem('nia-cart');
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      var out = {}, id;
      for (id in parsed) {
        var q1 = strictCartQty(parsed[id]);
        if (isMenuId(id) && q1 !== null) out[id] = q1;
      }
      return out;
    } catch (e) { return {}; }
  }
  /* R3-37: salinan terakhir yang ditulis tab ini — dipakai save() untuk
     membedakan perubahan tab lain dari penghapusan yang disengaja tab
     ini (tanpa ini, hapus item di satu tab akan "bangkit" lagi dari
     storage, dan sebaliknya item tab lain tertimpa). */
  var lastSavedCart = {};
  (function () { var id; for (id in cart) lastSavedCart[id] = cart[id]; })();
  function save() {
    /* R3 (UI silang c): isi keranjang berubah -> total baru server dari
       409 sebelumnya sudah basi, jadi peringatan harga direset di sini
       (bukan saat paidBtn diklik — listener toko jalan SEBELUM hook,
       jadi reset di paidBtn akan menghapus total baru tepat sebelum
       hook mengirim ulang).
       R3-37: baca dulu isi storage terbaru lalu gabung (union, qty
       maks per item) supaya perubahan tab lain tidak tertimpa. Id yang
       nilainya di storage SAMA dengan yang terakhir ditulis tab ini
       berarti tab ini yang berwenang (termasuk bila tab ini baru saja
       menghapusnya); id yang BERBEDA berarti tab lain mengubahnya,
       jadi diambil qty maks. */
    priceChangedTotal = null;
    var stored = readStoredCart();
    var merged = {}, id;
    var ids = {};
    for (id in cart) ids[id] = true;
    for (id in stored) ids[id] = true;
    for (id in ids) {
      /* C3: kunci beracun dari tab lain / storage lama jangan ikut
         ke keranjang gabungan. */
      if (!isMenuId(id)) continue;
      var storedQty = stored[id] || 0, lastQty = lastSavedCart[id] || 0, localQty = cart[id] || 0;
      var q = (storedQty !== lastQty) ? Math.max(storedQty, localQty) : localQty;
      if (q > 0) merged[id] = Math.min(99, q);
    }
    for (id in cart) delete cart[id];
    for (id in merged) cart[id] = merged[id];
    try { localStorage.setItem('nia-cart', JSON.stringify(cart)); } catch (e) {}
    lastSavedCart = {};
    for (id in cart) lastSavedCart[id] = cart[id];
  }
  /* R3-37: sinkronisasi keranjang antar-tab — perubahan di tab lain
     (event storage, hanya diterima tab yang TIDAK menulis) dimuat ulang
     dari storage dan di-render. Voucher ikut disinkronkan. */
  function reloadCartFromStorage() {
    var stored = readStoredCart();
    var id;
    for (id in cart) delete cart[id];
    for (id in stored) cart[id] = stored[id];
    lastSavedCart = {};
    for (id in cart) lastSavedCart[id] = cart[id];
    renderCart();
  }
  function reloadVoucherFromStorage() {
    try {
      var raw = window.localStorage && localStorage.getItem('nia-voucher');
      if (!raw) {
        if (appliedVoucher) { appliedVoucher = null; voucherUnverified = false; syncVoucherUI(); renderCart(); renderPay(); }
        return;
      }
      var pv = JSON.parse(raw);
      if (pv && typeof pv.code === 'string' && pv.code &&
          Number(pv.discountPct) >= 5 && Number(pv.discountPct) <= 50) {
        appliedVoucher = { code: pv.code.toUpperCase(), discountPct: Math.floor(Number(pv.discountPct)) };
        voucherUnverified = false;
      } else {
        appliedVoucher = null; voucherUnverified = false;
      }
    } catch (e) { appliedVoucher = null; voucherUnverified = false; }
    syncVoucherUI(); renderCart(); renderPay();
  }
  /* C8 (ronde 5): sesi member ikut tersinkron antar-tab — logout di
     tab lain (token 'nia-session' dihapus / 'nia-account' berubah)
     harus memperbarui badge member di tab ini tanpa reload. Fungsi
     ini hanya membaca ulang storage dan menerapkan ulang UI member
     (renderCartTier + showLoggedIn); token TIDAK divalidasi ulang di
     sini — pesanan tetap membaca token dari storage per pesanan. */
  function reloadSessionFromStorage() {
    var t = null;
    try { t = window.localStorage && localStorage.getItem(SESSION_KEY); } catch (e) { t = null; }
    if (!t) {
      /* Sesi dihapus di tab lain — bersihkan akun sesi di tab ini. */
      if (typeof currentAccount !== 'undefined' && currentAccount && currentAccount.viaSession) saveAccount(null);
      else renderCartTier();
      showLoggedIn();
      return;
    }
    /* Sesi masih/baru ada — akun tersimpan ikut dibaca ulang. */
    try {
      var raw = window.localStorage && localStorage.getItem('nia-account');
      if (raw) {
        var pa = JSON.parse(raw);
        if (pa && pa.wa) currentAccount = pa;
      }
    } catch (e) {}
    renderCartTier();
    showLoggedIn();
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('storage', function (e) {
      if (!e) return;
      if (e.key === 'nia-cart') reloadCartFromStorage();
      else if (e.key === 'nia-voucher') reloadVoucherFromStorage();
      else if (e.key === 'nia-last-order') reloadOrderIdFromStorage();
      else if (e.key === 'nia-session' || e.key === 'nia-account') reloadSessionFromStorage();
    });
  }

  /* ---- DOM ---- */
  var $ = function (id) { return document.getElementById(id); };
  var cartCountEl = $('cartCount'), stickyCountEl = $('stickyCount'),
      cartItemsEl = $('cartItems'), cartEmptyEl = $('cartEmpty'),
      cartFooterEl = $('cartFooter'), cartTotalEl = $('cartTotal'),
      drawerEl = $('cartDrawer'), overlayEl = $('cartOverlay'),
      toastEl = $('toast'), toastTimer = null;

  /* ---- kode pesanan (dari hook agen) + lacak pesanan ----
     Hook agen menangkap kode NIA-... dari respons server setelah pelanggan
     menekan "Saya Sudah Transfer", lalu memanggil setOrderId di bawah.
     Kode ditampilkan di tampilan bukti, disimpan di HP ini, dan ikut
     tertulis di pesan WhatsApp. Tanpa server, pelacakan menjelaskan
     dengan jujur bahwa ia butuh server demo. */
  /* C7 (ronde 4): kode pesanan HARUS cocok pola server
     (NIA-<base36>-<3 digit>); sampah seperti '{"id":"NIA-X"}' dibuang,
     jangan ditampilkan mentah sebagai kode pesanan. */
  function isValidOrderId(id) { return typeof id === 'string' && /^NIA-[A-Z0-9-]+$/.test(id); }
  var lastOrderId = null;
  try {
    var savedOrder = window.localStorage && localStorage.getItem('nia-last-order');
    if (savedOrder && isValidOrderId(String(savedOrder))) lastOrderId = String(savedOrder);
    else if (savedOrder) { try { localStorage.removeItem('nia-last-order'); } catch (e2) {} }
  } catch (e) {}
  function renderOrderCode() {
    var line = $('orderCodeLine');
    if (!line) return;
    if (lastOrderId) {
      $('orderCodeText').textContent = lastOrderId;
      line.hidden = false;
    }
  }
  function setOrderId(id) {
    /* C7: tolak kode yang tidak cocok pola — jangan simpan/tampilkan. */
    if (id && !isValidOrderId(id)) id = null;
    lastOrderId = id || null;
    priceChangedTotal = null; // R2-06: pesanan berhasil — peringatan harga tidak berlaku lagi
    if (id) hideProofFailNote(); // NOTIF-02: pesanan tercatat — peringatan gagal tidak berlaku lagi
    try {
      if (lastOrderId) localStorage.setItem('nia-last-order', lastOrderId);
      else localStorage.removeItem('nia-last-order');
    } catch (e) {}
    renderOrderCode();
    updateProofLink();
    // Checkout selesai: voucher sudah dipakai pesanan ini (pemakaian
    // berkurang di server saat pesanan dibuat), jadi jangan ikut ke
    // pesanan berikutnya.
    if (id) { cancelVoucher(); clearCheckoutDraft(); } // C5: pesanan tercatat — draf selesai
  }
  /* C7 (ronde 4): sinkronisasi kode pesanan antar-tab — tab lain yang
     menyelesaikan pesanan tidak menimpa diam-diam: tab ini ikut
     memakai kode terbaru (yang valid), dan kolom lacak diperbarui. */
  function reloadOrderIdFromStorage() {
    try {
      var raw = window.localStorage && localStorage.getItem('nia-last-order');
      lastOrderId = (raw && isValidOrderId(String(raw))) ? String(raw) : null;
    } catch (e) { lastOrderId = null; }
    renderOrderCode();
    var ti = $('trackInput');
    if (ti && lastOrderId) ti.value = lastOrderId;
  }
  function statusLabel(s) {
    return s === 'diterima' ? 'Diterima'
      : s === 'perlu-persetujuan' ? 'Menunggu persetujuan'
      : s === 'ditolak' ? 'Ditolak'
      : s === 'diproses' ? 'Diproses'
      : s === 'packing' ? 'Packing'
      : s === 'siap-diambil' ? 'Siap Diambil'
      : s === 'siap-diantar' ? 'Siap Diantar' : s;
  }
  /* Teks "Untuk" di hasil lacak: dari fulfilLabel server; kalau tidak
     ada, diturunkan dari fulfil/fulfilDate. Hanya status nyata — tanpa
     estimasi jam. */
  function fulfilText(o) {
    if (o.fulfilLabel) return o.fulfilLabel;
    if (o.fulfil === 'tomorrow') {
      var d = null;
      if (o.fulfilDate) {
        var m = String(o.fulfilDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
        /* R3-52: server mengirim fulfilDate sebagai DD/MM/YYYY
           (todayKeyJakarta) — terima format itu juga. */
        var m2 = !m && String(o.fulfilDate).match(/^(\d{2})\/(\d{2})\/(\d{4})/);
        if (m2) m = [m2[0], m2[3], m2[2], m2[1]];
        /* fulfilDate adalah tanggal kalender WIB — jangan dibangun
           sebagai tengah malam lokal: di perangkat timur WIB (WITA/WIT)
           tengah malam lokal = sore WIB sehari sebelumnya, sehingga
           format WIB menampilkan tanggal yang salah. Tengah hari UTC
           (= 19:00 WIB) menjaga tanggal kalendernya di semua zona. */
        if (m) d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
      }
      if (!d && o.createdAt) d = new Date(new Date(o.createdAt).getTime() + 24 * 3600 * 1000);
      return 'Besok' + (d ? ', ' + d.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' }) : '');
    }
    return 'Hari ini';
  }
  /* Garis waktu pesanan (5 tahap): Diterima -> Diproses -> Packing
     -> Siap Diambil -> Siap Diantar. Tahap sebelum status aktif =
     selesai, status aktif = ditandai, sesudahnya = mendatang. Status
     di luar daftar ini (mis. menunggu persetujuan / ditolak) tidak
     menampilkan garis waktu. */
  function renderTrackSteps(o) {
    var stepsEl = $('trackSteps');
    /* C10: langkah akhir mengikuti cara terima pesanan — Ambil Sendiri
       berhenti di "Siap Diambil", Diantar lanjut ke "Siap Diantar".
       Tanpa info delivery (pesanan lama), pakai 5 langkah seperti dulu. */
    var isPickup = !!(o.delivery && o.delivery.method === 'ambil');
    var order5 = isPickup
      ? ['diterima', 'diproses', 'packing', 'siap-diambil']
      : ['diterima', 'diproses', 'packing', 'siap-diambil', 'siap-diantar'];
    var labels = { 'diterima': 'Diterima', 'diproses': 'Diproses', 'packing': 'Packing', 'siap-diambil': 'Siap Diambil', 'siap-diantar': 'Siap Diantar' };
    var curIdx = order5.indexOf(o.status);
    if (curIdx === -1) { stepsEl.hidden = true; stepsEl.innerHTML = ''; return; }
    stepsEl.innerHTML = order5.map(function (key, i) {
      var cls = i < curIdx ? 'done' : (i === curIdx ? 'now' : '');
      return '<span class="track-step ' + cls + '">' + labels[key] + '</span>';
    }).join('<span class="track-arrow">→</span>');
    stepsEl.hidden = false;
  }
  /* Pesanan yang sedang dilacak (untuk tombol "Beli Lagi"). */
  var trackedOrder = null;
  /* R2-22 (sisi toko): 4 digit terakhir WA yang diketik pelanggan saat
     melacak — dikirim lagi bersama ulasan sebagai bukti kepemilikan
     pesanan (server membandingkan dengan WA pesanan). */
  var trackedWaLast4 = '';
  /* R2-28: id pesanan yang sudah dipakai "Beli Lagi" — klik kedua
     untuk pesanan yang sama tidak menambah lagi. Direset tiap kali
     pesanan lain berhasil dilacak. */
  var lastReorderOrderId = null;
  /* B2 (sisi toko): lacak pesanan mengirim verifikasi — 4 digit terakhir
     nomor WA sebagai query ?waLast4=XXXX. Server mengembalikan 403 bila
     tidak cocok; pesan errornya ditampilkan jelas di bawah (catch). */
  function trackOrder(code, waLast4) {
    var msg = $('trackMsg'), result = $('trackResult');
    msg.hidden = true; result.hidden = true;
    var ptsLine = $('trackPoints');
    if (ptsLine) ptsLine.hidden = true;
    var tierLine = $('trackTier');
    if (tierLine) tierLine.hidden = true;
    if (waLast4 == null) {
      var waEl = $('trackWaLast4');
      waLast4 = waEl ? (waEl.value || '').trim() : '';
    }
    if (!/^\d{4}$/.test(String(waLast4 || ''))) {
      msg.textContent = 'Isi 4 digit terakhir nomor WA kamu (4 angka) untuk verifikasi.';
      msg.hidden = false;
      return Promise.resolve(null);
    }
    if (typeof fetch !== 'function') {
      msg.textContent = 'Pelacakan butuh server demo — bagian ini hanya jalan saat toko dibuka lewat link demo, bukan situs statis.';
      msg.hidden = false;
      return Promise.resolve(null);
    }
    return fetch('/api/order/' + encodeURIComponent(code) + '?waLast4=' + encodeURIComponent(waLast4))
      .then(function (r) {
        if (r.status === 404) throw new Error('not-found');
        if (r.status === 403) throw new Error('forbidden');
        if (!r.ok) throw new Error('http-' + r.status);
        return r.json();
      })
      .then(function (d) {
        var o = d.order;
        $('trackName').textContent = o.nama;
        var pill = $('trackStatus');
        pill.textContent = statusLabel(o.status);
        pill.className = 'track-pill ' + o.status;
        $('trackItems').textContent = o.items.map(function (it) { return it.qty + ' × ' + it.name; }).join(', ');
        $('trackTotal').textContent = 'Total: ' + fmt(o.total);
        $('trackTime').textContent = 'Dipesan: ' + new Date(o.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })
          + (o.fulfilLabel ? ' · Untuk: ' + o.fulfilLabel : '');
        var fulfilEl = $('trackFulfil');
        if (fulfilEl) {
          fulfilEl.textContent = 'Untuk: ' + fulfilText(o);
          fulfilEl.hidden = false;
        }
        renderTrackSteps(o);
        // Form ulasan: hanya untuk pesanan yang sudah diterima dan belum diulas.
        var form = $('reviewForm'), done = $('reviewDone');
        if (o.status === 'diterima' && !o.reviewed) {
          trackedOrderId = o.id; reviewRating = 0; paintStars(0);
          $('reviewComment').value = '';
          $('reviewPhotoInput').value = '';
          setReviewPhoto(null);
          $('reviewMsg').hidden = true;
          form.hidden = false; done.hidden = true;
        } else {
          form.hidden = true;
          done.hidden = !(o.status === 'diterima' && o.reviewed);
        }
        trackedOrder = o;
        trackedWaLast4 = String(waLast4 || '');
        lastReorderOrderId = null; /* R2-28: pesanan baru boleh "Beli Lagi" sekali */
        $('reorderBtn').hidden = false;
        $('reorderBtn').disabled = false;
        $('reorderMsg').hidden = true;
        result.hidden = false;
        // Saldo poin pelanggan (dari nomor WA pesanan yang dilacak).
        // Gagal/404 = baris poin disembunyikan, lacak tetap jalan.
        fetchAccountPoints(o.waNumber || o.wa || o.phone);
        return o;
      })
      .catch(function (e) {
        trackedOrder = null;
        trackedWaLast4 = '';
        $('reorderBtn').hidden = true;
        $('reorderMsg').hidden = true;
        /* R3 (UI silang e): pesan netral yang sama untuk 404 maupun 403 —
           server kini mengembalikan 404 untuk keduanya. */
        if (e && (e.message === 'not-found' || e.message === 'forbidden')) {
          msg.textContent = 'Kode tidak ditemukan atau verifikasi gagal. Periksa lagi.';
        } else {
          msg.textContent = 'Pelacakan butuh server demo — bagian ini hanya jalan saat toko dibuka lewat link demo, bukan situs statis.';
        }
        msg.hidden = false;
        return null;
      });
  }
  /* ---- akun + poin (UI toko; endpoint menyusul di gelombang 2) ----
     GET /api/account/<wa> -> {points, totalBoxes} (atau {account:{...}}).
     Tanpa server / akun tidak ada: sembunyikan, jangan karang angka.
     Kotak "Cek Poin / Daftar Akun" disembunyikan sejak awal dan hanya
     ditampilkan bila probe endpoint membuktikan server menyediakannya:
     server lama menjawab 404 {"error":"API tidak ditemukan."} untuk path
     tak dikenal — error itu (dan hanya itu) artinya endpoint belum ada. */
  /* ---- tier member (Fitur 2, sisi toko saja) ----
     Server (gelombang lain) menambahkan {tier, tierDiscountPct,
     pointsToNextTier} ke GET /api/account. Toko hanya MENAMPILKAN:
     badge + keterangan + syarat naik tingkat. Diskon tier dihitung
     SERVER saat checkout — toko tidak pernah memotong total sendiri.
     Tanpa field tier: badge disembunyikan, tanpa error. */
  var TIER_NEXT = { Bronze: { next: 'Silver', need: 20 }, Silver: { next: 'Gold', need: 50 }, Gold: null };
  function tierInfo(acct) {
    if (!acct || !acct.tier) return null;
    var t = String(acct.tier);
    if (['Bronze', 'Silver', 'Gold'].indexOf(t) === -1) return null;
    var pts = Math.floor(Number(acct.points)) || 0;
    /* R3-53: clamp diskon tier 0..50 — nilai localStorage yang dirusak
       (mis. 9999%) tidak boleh membuat total layar negatif. */
    var rawDisc = acct.tierDiscountPct != null ? Math.floor(Number(acct.tierDiscountPct)) : (t === 'Silver' ? 5 : (t === 'Gold' ? 10 : 0));
    var disc = Number.isFinite(rawDisc) ? Math.max(0, Math.min(50, rawDisc)) : (t === 'Silver' ? 5 : (t === 'Gold' ? 10 : 0));
    var next = TIER_NEXT[t];
    var toNext = acct.pointsToNextTier != null ? Math.floor(Number(acct.pointsToNextTier)) : (next ? Math.max(0, next.need - pts) : 0);
    return { tier: t, discountPct: disc, points: pts, pointsToNextTier: toNext, nextTier: next ? next.next : null, nextNeed: next ? next.need : null };
  }
  function tierText(ti) {
    var s = ti.discountPct > 0
      ? 'Diskon tier ' + ti.discountPct + '% (dihitung server saat checkout)'
      : 'Belum ada diskon tier';
    if (ti.nextTier) s += ' · ' + ti.pointsToNextTier + ' poin lagi ke ' + ti.nextTier + ' (' + ti.nextNeed + ' poin)';
    else s += ' · Tier tertinggi';
    return s;
  }
  function renderTierInto(el, acct) {
    if (!el) return;
    var ti = tierInfo(acct);
    if (!ti) { el.hidden = true; el.textContent = ''; return; }
    el.innerHTML = '';
    var badge = document.createElement('span');
    badge.className = 'tier-badge tier-' + ti.tier.toLowerCase();
    badge.textContent = ti.tier;
    el.appendChild(badge);
    el.appendChild(document.createTextNode(' ' + tierText(ti)));
    el.hidden = false;
  }
  /* Tier dari poin saja (fallback bila server belum mengirim field tier —
     angkanya SAMA: Bronze 0–19, Silver 20–49, Gold 50+). Dipakai kartu
     member + badge header supaya tier tetap tampil dari endpoint akun
     yang sudah ada. */
  function tierFromPoints(pts) {
    pts = Math.floor(Number(pts)) || 0;
    var t = pts >= 50 ? 'Gold' : (pts >= 20 ? 'Silver' : 'Bronze');
    return {
      tier: t,
      discountPct: t === 'Silver' ? 5 : (t === 'Gold' ? 10 : 0),
      points: pts,
      pointsToNextTier: t === 'Gold' ? 0 : (t === 'Silver' ? 50 - pts : 20 - pts),
      nextTier: t === 'Gold' ? null : (t === 'Silver' ? 'Gold' : 'Silver'),
      nextNeed: t === 'Gold' ? null : (t === 'Silver' ? 50 : 20)
    };
  }
  function memberTierInfo(acct) {
    if (!acct) return null;
    var ti = tierInfo(acct);
    if (ti) return ti;
    if (acct.points != null) return tierFromPoints(acct.points);
    return null;
  }
  /* Kartu "Member" di bagian Lacak Pesanan (Perbaikan 4): bila akun
     dikenal, tampilkan tier + poin + poin menuju tier berikutnya;
     bila belum ada akun, tampilkan ajakan daftar + tabel tier singkat
     (bagian tamu sudah ada statis di HTML). */
  function renderMemberCard() {
    var body = $('memberCardBody'), guest = $('memberCardGuest');
    if (!body || !guest) return;
    var ti = memberTierInfo(currentAccount);
    if (!ti) {
      body.hidden = true; body.textContent = ''; guest.hidden = false;
      var sb0 = $('saldoBox'), sg0 = $('saldoGuest');
      if (sb0) sb0.hidden = true;
      if (sg0) sg0.hidden = false;
      return;
    }
    body.innerHTML = '';
    var badge = document.createElement('span');
    badge.className = 'tier-badge tier-' + ti.tier.toLowerCase();
    badge.textContent = ti.tier;
    body.appendChild(badge);
    body.appendChild(document.createTextNode(' Kamu ' + ti.tier + ' — ' + ti.points + ' poin · ' + tierText(ti)));
    body.hidden = false;
    guest.hidden = true;
    /* Saldo Anda: hanya member yang masuk lewat sesi — endpoint saldo
       menolak tanpa sesi, jadi kotak saldo ikut sesi, bukan sekadar
       akun WA yang dikenal. */
    var saldoBoxEl = $('saldoBox'), saldoGuestEl = $('saldoGuest');
    var loggedIn = isMemberLoggedIn();
    if (saldoBoxEl) saldoBoxEl.hidden = !loggedIn;
    if (saldoGuestEl) saldoGuestEl.hidden = loggedIn;
    if (loggedIn) loadSaldo();
  }
  /* Pil "Member" di hero (pintu masuk utama member — badge keluar dari
     header supaya logo + ikon selaras): tier + poin bila akun dikenal
     ("Silver • 24 poin"), "Gabung Member" bila belum masuk. Ketuk
     membuka kartu member (#memberCard) lewat href di HTML. */
  function renderMemberPill() {
    var pill = $('heroMemberPill'), label = $('heroMemberPillText');
    if (!pill || !label) return;
    var ti = memberTierInfo(currentAccount);
    pill.classList.remove('tier-bronze', 'tier-silver', 'tier-gold', 'hero-member-guest');
    if (!ti) {
      pill.classList.add('hero-member-guest');
      label.textContent = 'Gabung Member';
      pill.setAttribute('aria-label', 'Member — daftar akun');
      return;
    }
    pill.classList.add('tier-' + ti.tier.toLowerCase());
    label.textContent = ti.tier + ' • ' + ti.points + ' poin';
    pill.setAttribute('aria-label', 'Member ' + ti.tier + ' — ' + ti.points + ' poin'
      + (ti.nextTier ? ', ' + ti.pointsToNextTier + ' poin lagi ke ' + ti.nextTier : ', tier tertinggi'));
  }
  /* Akun yang diketahui toko (dari Cek Poin / lacak pesanan) — disimpan
     di HP supaya badge tier di laci keranjang tetap tampil saat refresh.
     Hanya untuk tampilan; total tidak pernah dipotong dari tier. */
  var currentAccount = null;
  try {
    var savedAcct = window.localStorage && localStorage.getItem('nia-account');
    if (savedAcct) {
      var pa = JSON.parse(savedAcct);
      if (pa && pa.wa) currentAccount = pa;
    }
  } catch (e) { currentAccount = null; }
  function saveAccount(acct) {
    currentAccount = acct || null;
    try {
      if (currentAccount) localStorage.setItem('nia-account', JSON.stringify(currentAccount));
      else localStorage.removeItem('nia-account');
    } catch (e) {}
    renderCartTier();
    /* B10: akun (dan tier-nya) bisa tiba belakangan (restoreSession) —
       render ulang keranjang supaya estimasi diskon tier langsung
       muncul di Rincian begitu akun dikenal. */
    renderCart();
    /* BH11-E-04: sesi hilang (logout / 401 / tab lain) — tombol
       "Ingatkan saya kalau ready" hanya untuk member yang masuk. */
    if (!acct) renderNotifyButtons();
  }
  function renderCartTier() { renderTierInto($('cartTier'), currentAccount); renderMemberCard(); renderMemberPill(); }
  /* ---- sesi login member (Gelombang C) ----
     Token di localStorage ('nia-session'), berlaku 30 hari di server.
     Saat toko dibuka: GET /api/account/me dengan token -> login + tier
     + poin langsung pulih TANPA login ulang. Token tidak valid /
     kedaluwarsa -> token dihapus, tampil sebagai tamu. Akun WA lama
     yang tersimpan di HP tetap dipertahankan — kecuali akun itu sendiri
     berasal dari sesi yang sudah mati (ditandai viaSession). */
  var SESSION_KEY = 'nia-session';
  function getSessionToken() {
    try { return window.localStorage && localStorage.getItem(SESSION_KEY); } catch (e) { return null; }
  }
  function setSessionToken(t) {
    try {
      if (t) localStorage.setItem(SESSION_KEY, t);
      else localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }
  function accountFromApi(acct) {
    if (!acct) return null;
    return {
      name: acct.name || null,
      wa: acct.wa ? String(acct.wa) : null,
      email: acct.email || null,
      points: acct.points != null ? Math.floor(Number(acct.points)) || 0 : null,
      totalBoxes: acct.totalBoxes != null ? Math.floor(Number(acct.totalBoxes)) || 0 : null,
      tier: acct.tier || null,
      tierDiscountPct: acct.tierDiscountPct != null ? acct.tierDiscountPct : acct.discountPct,
      pointsToNextTier: acct.pointsToNextTier != null ? acct.pointsToNextTier : null,
      viaSession: true
    };
  }
  function showLoggedIn() {
    var logged = $('accountLoggedIn'), forms = $('accountForms');
    if (!logged || !forms) return;
    var isSession = !!(currentAccount && currentAccount.viaSession && currentAccount.email);
    logged.hidden = !isSession;
    forms.hidden = isSession;
    var aline = $('accountSaldoLine');
    if (aline) aline.hidden = !isSession;
    if (isSession) {
      $('accountLoggedInText').textContent = 'Masuk sebagai ' + (currentAccount.name || currentAccount.email) +
        (currentAccount.email ? ' (' + currentAccount.email + ')' : '');
      renderTierInto($('accountLoggedInTier'), currentAccount);
    }
  }
  function prefillFromAccount() {
    if (!currentAccount) return;
    var nama = $('cartNama'), wa = $('payWa');
    if (nama && !(nama.value || '').trim() && currentAccount.name) nama.value = currentAccount.name;
    if (wa && !(wa.value || '').trim() && currentAccount.wa) wa.value = currentAccount.wa;
  }
  function applySessionLogin(d) {
    var acct = (d && d.account) || null;
    if (!acct || !acct.email) return false;
    if (d.token) setSessionToken(d.token);
    saveAccount(accountFromApi(acct));
    showLoggedIn();
    prefillFromAccount();
    /* BUG-QA2-1: loadNotifyReady() di boot batal karena sesi belum pulih
       (isMemberLoggedIn() masih false saat itu). Muat ulang di sini —
       satu-satunya titik yang dilalui restoreSession() maupun ketiga
       jalur login form (login/daftar/legacy) — supaya tombol
       "Ingatkan saya kalau ready" muncul tanpa reload. */
    loadNotifyReady();
    /* BH17-B-08: sesi pulih belakangan (tanpa nia-account tercache) —
       draf checkout metode saldo yang ditunda saat boot kini
       dipulihkan di sini (restoreCheckoutDraft mode saldo-only). */
    if (checkoutDraftSaldoPending) restoreCheckoutDraft(true);
    return true;
  }
  /* BH18-B08-V1: batas waktu 10 dtk untuk /api/account/me (AbortController
     + Promise.race — race dibutuhkan karena fetch yang digantung jaringan
     setengah-mati bisa tidak pernah menolak meski sudah di-abort).
     Bila gantung, sesi lanjut dengan fallback aman: draf tidak lagi
     tertahan (checkoutDraftReady=true) sehingga perubahan checkout
     tersimpan lagi dan checkout tetap bisa dipakai. Timeout BUKAN bukti
     sesi tidak sah (server hanya lambat) — token + akun tercache TIDAK
     dihapus, tidak seperti jalur 401/jaringan-putus di bawah. */
  var ME_TIMEOUT_MS = 10000;
  function restoreSession() {
    var t = getSessionToken();
    if (!t || typeof fetch !== 'function') { showLoggedIn(); return Promise.resolve(null); }
    var controller = null;
    var fetchOpts = { headers: { Authorization: 'Bearer ' + t } };
    if (typeof AbortController !== 'undefined') {
      try { controller = new AbortController(); fetchOpts.signal = controller.signal; } catch (e) { controller = null; }
    }
    var timedOut = false;
    var timer = null;
    var timeoutPromise = new Promise(function (resolve, reject) {
      timer = setTimeout(function () {
        timedOut = true;
        if (controller) { try { controller.abort(); } catch (e) {} }
        reject(new Error('me-timeout'));
      }, ME_TIMEOUT_MS);
    });
    var mePromise = fetch('/api/account/me', fetchOpts)
      .then(function (r) { if (!r.ok) throw new Error('me-' + r.status); return r.json(); })
      .then(function (d) {
        if (!applySessionLogin(d)) throw new Error('me-no-account');
        return currentAccount;
      });
    return Promise.race([mePromise, timeoutPromise])
      .then(function (v) { if (timer) clearTimeout(timer); return v; })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        if (controller) { try { controller.abort(); } catch (e) {} }
        if (!timedOut) {
          /* Sesi definitif gagal (401/kadaluarsa/server/jaringan putus)
             — token dihapus seperti sebelumnya, dan draf saldo yang
             ditunda tidak akan pernah pulih (finalisasi BH17-B-08). */
          setSessionToken(null);
          if (currentAccount && currentAccount.viaSession) saveAccount(null);
          checkoutDraftSaldoPending = false;
        }
        /* Timeout: token + akun tercache dipertahankan — server hanya
           lambat, bukan bukti sesi mati; pemulihan bisa dicoba lagi
           saat halaman dimuat ulang. Penundaan saldo juga DIBIARKAN:
           /me yang akhirnya kembali (atau login manual lewat form)
           masih bisa memulihkan draf saldo lewat applySessionLogin. */
        showLoggedIn();
        /* BH17-B-08: sesi definitif gagal (401/kadaluarsa/server) —
           draf saldo yang ditunda tidak akan pernah pulih; finalisasi
           supaya penyimpanan draf normal jalan lagi. Ini BUKAN kasus
           "belum ke-load": server sudah menjawab sesi tidak sah.
           BH18-B08-V1: finalisasi yang sama juga jalan saat timeout —
           draf tidak lagi tertahan selamanya. */
        checkoutDraftReady = true;
        return null;
      });
  }

  /* ================= Saldo Nia + Ingatkan Kalau Ready =================
     Kontrak API (COORDINATOR.md — jangan ubah nama/bentuk seenaknya):
     GET /api/saldo -> {balance, history:[{id,type,amount,balanceAfter,ts,ref}]}
     POST /api/saldo/topup {amount} -> {topupId, status:'pending'}
     POST /api/notify-ready/subscribe|unsubscribe {menuId}
     GET /api/notify-ready -> daftar langganan + mana yang sudah ready lagi
     POST /api/order diperluas: body.payment {method:'saldo'|'saldo_partial',
     idempotencyKey} — dikirim hook agen lewat window.KueNia.getSaldoPayment().
     Total di layar hanya info — server yang menghitung tagihan. */
  var saldoBalance = 0, saldoLoaded = false, saldoLoading = false;
  /* H8-C-01: percobaan muat saldo terakhir GAGAL (HTTP error / jaringan
     putus) — dipakai syncSaldoPayUI supaya hint tidak macet di
     "Memuat saldo…" dan handler refresh bisa memberi umpan balik gagal.
     Direset tiap percobaan muat baru dan tiap sukses. */
  var saldoLoadFailed = false;
  var saldoChainValid = true; /* BH12-C-03R: rantai jurnal terverifikasi (dari GET /api/saldo) */
  /* BH11-E-05: token yang saldonya sudah dimuat sesi ini. renderMemberCard()
     (dipanggil tiap renderCart) memanggil loadSaldo() — tanpa penanda ini
     saldo dimuat ulang berkali-kali per kunjungan. */
  var saldoLoadedToken = null;
  /* Endpoint saldo menolak tanpa sesi member — kotak saldo + opsi bayar
     saldo ikut sesi login, bukan sekadar akun WA yang dikenal. */
  function isMemberLoggedIn() {
    return !!(getSessionToken() && currentAccount && currentAccount.viaSession && currentAccount.email);
  }
  function saldoHeaders() {
    var t = getSessionToken();
    return t ? { Authorization: 'Bearer ' + t } : {};
  }
  function saldoTypeLabel(type) {
    var m = { topup_pending: 'Top-up menunggu persetujuan', topup_approved: 'Top-up disetujui',
      topup_rejected: 'Top-up ditolak', payment: 'Bayar pesanan',
      payment_refund: 'Pengembalian saldo', bonus: 'Bonus top-up', adjust: 'Penyesuaian saldo' };
    return m[type] || String(type || 'Transaksi');
  }
  function renderSaldoHistory(history) {
    var box = $('saldoHistory');
    if (!box) return;
    box.innerHTML = '';
    if (!history.length) { box.innerHTML = '<p class="order-note">Belum ada riwayat saldo.</p>'; return; }
    history.slice(0, 20).forEach(function (h) {
      var row = document.createElement('div');
      row.className = 'saldo-history-item';
      var left = document.createElement('div');
      var t = document.createElement('b');
      t.textContent = saldoTypeLabel(h.type);
      var when = document.createElement('span');
      var ts = h.ts ? new Date(h.ts) : null;
      when.textContent = (ts && !isNaN(ts.getTime()))
        ? ts.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '';
      left.appendChild(t);
      left.appendChild(document.createElement('br'));
      left.appendChild(when);
      var amt = document.createElement('b');
      var a = Math.floor(Number(h.amount)) || 0;
      amt.textContent = (a >= 0 ? '+' : '−') + fmt(Math.abs(a));
      amt.className = a >= 0 ? 'saldo-in' : 'saldo-out';
      row.appendChild(left);
      row.appendChild(amt);
      box.appendChild(row);
    });
  }
  /* force=true = muat ulang paksa (top-up berhasil, sesudah bayar —
     saldo memang berubah). Tanpa force, lewati bila saldo sesi ini
     sudah dimuat (BH11-E-05). */
  var saldoLoadingPromise = null; /* H9-C-04: promise pemuatan saldo yang sedang berjalan — dipakai bersama pemanggil yang datang saat saldoLoading */
  function loadSaldo(force) {
    if (!isMemberLoggedIn() || typeof fetch !== 'function') return Promise.resolve(null);
    /* H9-C-04: kembalikan promise pemuatan yang SEDANG berjalan, bukan
       Promise.resolve(null) — .then pemanggil (mis. handler refresh)
       baru jalan SESUDAH pemuatan itu selesai, saat saldoLoadFailed
       sudah tercatat, jadi toast gagal tidak hilang. */
    if (saldoLoading) return saldoLoadingPromise || Promise.resolve(null);
    if (!force && saldoLoaded && saldoLoadedToken === getSessionToken()) return Promise.resolve(null);
    saldoLoading = true;
    saldoLoadFailed = false; /* H8-C-01: percobaan baru — penanda gagal lama dihapus */
    saldoLoadingPromise = fetch('/api/saldo', { headers: saldoHeaders() })
      .then(function (r) {
        if (r.status === 401) { /* sesi habis — sembunyikan diam-diam */
          setSessionToken(null);
          saldoLoaded = false; saldoLoadedToken = null;
          if (currentAccount && currentAccount.viaSession) saveAccount(null);
          showLoggedIn();
          renderNotifyButtons(); // BH11-E-04: sesi habis — tombol notify ikut disembunyikan
          return null;
        }
        if (!r.ok) throw new Error('saldo-' + r.status);
        return r.json();
      })
      .then(function (d) {
        if (!d) return null;
        var b = Math.floor(Number(d.balance));
        saldoBalance = Number.isFinite(b) && b >= 0 ? b : 0;
        /* BH12-C-03R: toko membaca chainValid — bila rantai rusak,
           tampilkan peringatan dan tahan bayar saldo (server juga
           menolak; ini lapis tampilan supaya member tidak memilih
           metode yang pasti ditolak). Field hilang = dianggap utuh
           (respons lama). */
        saldoChainValid = d.chainValid !== false;
        var chainWarn = $('saldoChainWarn');
        if (chainWarn) chainWarn.hidden = saldoChainValid;
        saldoLoaded = true;
        saldoLoadFailed = false; /* H8-C-01: sukses — penanda gagal dihapus */
        saldoLoadedToken = getSessionToken();
        var bal = $('saldoBalance');
        if (bal) bal.textContent = fmt(saldoBalance);
        /* Akun member juga menampilkan saldo saat masuk. */
        var abal = $('accountSaldoBalance');
        if (abal) abal.textContent = fmt(saldoBalance);
        var aline = $('accountSaldoLine');
        if (aline) aline.hidden = false;
        renderSaldoHistory(d.history || []);
        renderPay();
        return d;
      })
      /* H8-C-01: kegagalan muat saldo TIDAK BOLEH diam (pola LOAD_FAIL_MSG
         dashboard) — tandai supaya hint tidak macet di "Memuat saldo…"
         dan saldo yang belum pernah termuat tidak mengklaim Rp0 (nilai
         awal HTML). Saldo lama yang sudah termuat dibiarkan tampil
         (basi tapi bertanda lewat toast/hint gagal). */
      .catch(function () {
        saldoLoadFailed = true;
        if (!saldoLoaded) {
          var bal = $('saldoBalance');
          if (bal) bal.textContent = '—';
          var abal = $('accountSaldoBalance');
          if (abal) abal.textContent = '—';
        }
        renderPay(); /* syncSaldoPayUI menampilkan pesan gagal */
        return null;
      })
      .then(function (v) { saldoLoading = false; saldoLoadingPromise = null; return v; });
    return saldoLoadingPromise; /* H9-C-04: pemanggil mendapat promise yang sama — bukan undefined */
  }
  function topupMsg(text, ok) {
    var m = $('topupMsg');
    if (!m) return;
    m.textContent = text || '';
    m.hidden = !text;
    m.style.color = ok ? 'var(--green-dark)' : '';
  }
  function updateTopupBonusHint() {
    var hint = $('topupBonus'), input = $('topupAmount');
    if (!hint || !input) return;
    var v = Math.floor(Number(input.value));
    if (v === 500000) hint.textContent = 'Top-up Rp500.000 dapat bonus +Rp15.000 — saldo jadi Rp515.000 setelah disetujui pemilik.';
    else hint.textContent = 'Bonus top-up HANYA untuk Rp500.000: +Rp15.000 (saldo jadi Rp515.000). Di bawah Rp500.000 tidak ada bonus.';
  }
  /* Chip jumlah cepat + submit top-up. Validasi klien hanya UX — server
     yang menolak amount bukan integer / di luar 10.000–500.000. */
  document.querySelectorAll('[data-topup]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var input = $('topupAmount');
      if (input) input.value = btn.getAttribute('data-topup');
      if (input) clearFlag(input);
      updateTopupBonusHint();
    });
  });
  var topupInput = $('topupAmount');
  if (topupInput) topupInput.addEventListener('input', function () { clearFlag(topupInput); updateTopupBonusHint(); });
  /* BH17-D-09: sembunyikan kotak bayar top-up saat top-up gagal —
     instruksi bayar (QRIS/DANA) hanya untuk top-up yang berhasil
     dibuat (pending); top-up yang ditolak tidak boleh dibayar. */
  function hideTopupPayBox() {
    var wrap = $('topupWaWrap');
    if (wrap) wrap.hidden = true;
    var payBox = $('topupPayBox');
    if (payBox) payBox.hidden = true;
  }
  $('topupBtn').addEventListener('click', function () {
    if (!isMemberLoggedIn()) { topupMsg('Masuk dulu sebagai member untuk top-up.'); return; }
    var input = $('topupAmount');
    var raw = Number(input.value);
    if (!Number.isInteger(raw) || raw < 10000 || raw > 500000) {
      flagEmpty(input);
      topupMsg('Jumlah top-up harus Rp10.000 – Rp500.000.');
      hideTopupPayBox();
      return;
    }
    var btn = $('topupBtn');
    btn.disabled = true;
    topupMsg('');
    fetch('/api/saldo/topup', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, saldoHeaders()),
      body: JSON.stringify({ amount: raw })
    })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (x) {
        btn.disabled = false;
        if (x.status === 401) { topupMsg('Sesi member habis — silakan login lagi.'); hideTopupPayBox(); return; }
        if (x.status === 429) { topupMsg('Terlalu sering minta top-up — coba lagi nanti.'); hideTopupPayBox(); return; }
        if (x.status !== 200 && x.status !== 201) { topupMsg((x.d && x.d.error) || 'Top-up gagal — coba lagi.'); hideTopupPayBox(); return; }
        topupMsg('Top-up ' + fmt(raw) + ' menunggu persetujuan pemilik.'
          + (raw === 500000 ? ' Bonus +Rp15.000 masuk setelah disetujui.' : ''), true);
        var wrap = $('topupWaWrap');
        if (wrap) wrap.hidden = false;
        var payBox = $('topupPayBox');
        if (payBox) payBox.hidden = false;
        loadSaldo(true); // BH11-E-05: top-up berhasil — saldo memang berubah, muat ulang paksa
      })
      .catch(function () { btn.disabled = false; topupMsg('Top-up butuh server — coba lagi saat server kembali.'); hideTopupPayBox(); });
  });
  /* BH12-D-01: tombol "Muat ulang saldo" di checkout — muat ulang paksa
     + umpan balik singkat. */
  var saldoRefreshBtn = $('saldoRefreshBtn');
  if (saldoRefreshBtn) saldoRefreshBtn.addEventListener('click', function () {
    /* H8-C-01: cabang gagal — refresh yang gagal tidak boleh diam.
       Dibatasi pada kegagalan yang tercatat (saldoLoadFailed): sesi
       habis (401) bukan kegagalan refresh, jadi tidak memunculkan toast
       "gagal" yang salah. H9-C-04: klik saat pemuatan lain sedang
       berjalan TIDAK lagi kembali null instan — loadSaldo mengembalikan
       promise pemuatan itu, jadi .then di bawah baru jalan sesudah
       pemuatan itu selesai dan toast gagal tampil bila ia gagal. */
    loadSaldo(true).then(function (d) {
      if (d) toast('Saldo diperbarui.');
      else if (saldoLoadFailed) toast('Saldo gagal dimuat — coba lagi.', true);
    });
  });
  /* ---- bayar pakai saldo di checkout ----
     Saldo membayar SETELAH diskon + ongkir (total layar hanya info).
     'saldo' = penuh SAJA, butuh saldo >= total. TIDAK ada bayar
     sebagian (saldo + transfer dihapus atas permintaan user 2026-12-01:
     "ribet") — bila saldo kurang, tombol saldo nonaktif dan pesanan
     dibayar penuh via transfer; saldo tidak terpotong sama sekali. */
  function saldoPayAmount() {
    if (payMethod !== 'saldo') return 0;
    if (!saldoLoaded) return 0;
    if (!saldoChainValid) return 0; /* BH12-C-03R: rantai rusak — saldo tidak boleh dipakai */
    return Math.min(saldoBalance, totals().total);
  }
  function saldoCoversTotal() {
    return payMethod === 'saldo' && saldoLoaded && saldoChainValid && totals().total > 0 && saldoBalance >= totals().total;
  }
  function syncSaldoPayUI() {
    var sec = $('saldoPaySec');
    var loggedIn = isMemberLoggedIn();
    if (sec) sec.hidden = !loggedIn;
    /* Tombol saldo di baris metode utama: hanya untuk member yang masuk. */
    var saldoBtn = $('saldoMethodBtn');
    if (saldoBtn) saldoBtn.hidden = !loggedIn;
    /* Metode saldo tidak sah tanpa sesi — kembalikan ke QRIS. */
    if (!loggedIn && payMethod === 'saldo') {
      payMethod = 'qris';
      document.querySelectorAll('[data-method]').forEach(function (b) {
        b.classList.toggle('selected', b.getAttribute('data-method') === 'qris');
      });
    }
    /* BH12-C-03R: rantai saldo rusak — metode saldo tidak sah;
       kembalikan ke QRIS (pola yang sama seperti tanpa sesi). */
    if (loggedIn && !saldoChainValid && payMethod === 'saldo') {
      payMethod = 'qris';
      document.querySelectorAll('[data-method]').forEach(function (b) {
        b.classList.toggle('selected', b.getAttribute('data-method') === 'qris');
      });
    }
    var bal = $('saldoPayBalance');
    if (bal) bal.textContent = fmt(saldoBalance);
    var t = totals();
    /* 2026-12-01 (user: "ribet"): TIDAK ada bayar sebagian — metode
       'saldo' basi (total membesar sesudah dipilih sehingga saldo tak
       lagi menutup total) kembali ke QRIS, saldo tidak terpotong.
       Jangan ubah bila saldo belum termuat (saldoLoaded false) — saldo
       masih bisa mencukupi. */
    if (loggedIn && payMethod === 'saldo' && saldoLoaded && t.total > 0 && saldoBalance < t.total) {
      payMethod = 'qris';
      document.querySelectorAll('[data-method]').forEach(function (b) {
        b.classList.toggle('selected', b.getAttribute('data-method') === 'qris');
      });
    }
    var pay = saldoPayAmount();
    var saldoRow = $('breakSaldoRow'), remainRow = $('breakRemainRow');
    if (saldoRow) saldoRow.hidden = !(pay > 0 && payMethod === 'saldo');
    if (saldoRow && pay > 0) $('breakSaldo').textContent = '−' + fmt(pay);
    if (remainRow) remainRow.hidden = true; /* tidak ada lagi baris sisa (tanpa partial) */
    var full = saldoCoversTotal();
    var paySaldoPanel = $('paySaldo');
    if (paySaldoPanel) paySaldoPanel.hidden = !(payMethod === 'saldo' && full);
    var qrisPanel = $('payQris'), danaPanel = $('payDana');
    if (qrisPanel) qrisPanel.hidden = payMethod !== 'qris';
    if (danaPanel) danaPanel.hidden = payMethod !== 'dana';
    var proofSec = $('proofSec');
    if (proofSec) proofSec.hidden = full;
    var paidBtn = $('paidBtn');
    if (paidBtn) paidBtn.textContent = full ? 'Bayar Pakai Saldo' : 'Saya Sudah Transfer';
    /* Satu tombol saldo: aktif HANYA bila saldo menutup total — kurang
       dari total = nonaktif (tanpa partial; user 2026-12-01 "ribet"). */
    document.querySelectorAll('[data-method="saldo"]').forEach(function (b) {
      b.disabled = !saldoLoaded || !saldoChainValid || saldoBalance <= 0 || t.total <= 0 || saldoBalance < t.total;
    });
    var hint = $('saldoPayHint');
    if (hint) {
      var msg = '';
      if (loggedIn && !saldoChainValid) msg = 'Saldo sedang diverifikasi — bayar pakai saldo ditahan dulu. Coba lagi sebentar lagi.';
      else if (loggedIn && saldoLoadFailed) msg = 'Saldo tidak bisa dimuat — coba lagi.';
      else if (loggedIn && !saldoLoaded) msg = 'Memuat saldo…';
      else if (loggedIn && saldoBalance <= 0) msg = 'Saldo kamu masih Rp0 — top-up dulu di Saldo Anda.';
      else if (loggedIn && full) msg = 'Pesanan ini dibayar penuh dari Saldo Anda — tanpa transfer, tanpa bukti.';
      else if (loggedIn && saldoBalance < t.total) msg = 'Saldo kamu ' + fmt(saldoBalance) + ' — kurang ' + fmt(t.total - saldoBalance) + ' dari total. Top-up dulu di Saldo Anda, atau bayar penuh via transfer di bawah. Saldo tidak terpotong.';
      hint.textContent = msg;
      hint.hidden = !msg;
    }
  }
  /* Idempotency per percobaan bayar saldo: satu kunci unik (randomUUID)
     dibuat saat tombol bayar ditekan, dipakai ulang untuk klik ulang /
     reload sampai pesanan berhasil (kunci direset sesudah 201 lewat
     resetSaldoAttemptKey di clearCartAfterPayment). Disimpan di
     sessionStorage supaya retry sesudah reload memakai kunci yang sama. */
  var SALDO_ATTEMPT_KEY = 'nia-saldo-attempt-key';
  var saldoAttemptKey = null;
  try { saldoAttemptKey = window.sessionStorage && sessionStorage.getItem(SALDO_ATTEMPT_KEY); } catch (e) { saldoAttemptKey = null; }
  function newSaldoAttemptKey() {
    try { if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID(); } catch (e) { /* fallback di bawah */ }
    return 'saldo-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
  }
  function ensureSaldoAttemptKey() {
    if (!saldoAttemptKey) {
      saldoAttemptKey = newSaldoAttemptKey();
      try { if (window.sessionStorage) sessionStorage.setItem(SALDO_ATTEMPT_KEY, saldoAttemptKey); } catch (e) {}
    }
    return saldoAttemptKey;
  }
  function resetSaldoAttemptKey() {
    saldoAttemptKey = null;
    try { if (window.sessionStorage) sessionStorage.removeItem(SALDO_ATTEMPT_KEY); } catch (e) {}
  }
  /* Dibaca hook agen (window.KueNia.getSaldoPayment) untuk body.payment
     POST /api/order. Di luar metode saldo -> null (bukan pembayaran saldo). */
  function getSaldoPayment() {
    if (payMethod !== 'saldo') return null;
    /* BH12-C-03R: jangan pernah kirim pembayaran saldo saat rantai rusak. */
    if (!saldoChainValid) return null;
    /* 2026-12-01 (user: "ribet"): tanpa partial — saldo yang tidak
       menutup total = bukan pembayaran saldo (server menjawab 400 bila
       dipaksa). Kembalikan null: pesanan jalan sebagai transfer biasa. */
    if (!saldoCoversTotal()) return null;
    return { method: 'saldo', idempotencyKey: ensureSaldoAttemptKey() };
  }
  /* ---- Ingatkan Kalau Ready ----
     Tombol dibuat statis di tiap kartu (hidden) dan dihidupkan di sini:
     hanya bila member masuk + kue itu HABIS. Langganan disimpan server
     (GET /api/notify-ready); bentuk respons ditoleransi — array string,
     array {menuId, notifiedAt}, atau {subscriptions|menuIds|items}.
     "Sudah ready lagi" dihitung di klien: langganan + stok > 0. */
  var notifySubs = {}; /* menuId -> { notifiedAt } */
  var notifyLoading = false;
  function loadNotifyReady() {
    if (!isMemberLoggedIn() || typeof fetch !== 'function') return Promise.resolve(null);
    if (notifyLoading) return Promise.resolve(null);
    notifyLoading = true;
    return fetch('/api/notify-ready', { headers: saldoHeaders() })
      .then(function (r) {
        if (!r.ok) throw new Error('notify-' + r.status);
        return r.json();
      })
      .then(function (d) {
        var list = [];
        if (Array.isArray(d)) list = d;
        else if (d && Array.isArray(d.subscriptions)) list = d.subscriptions;
        else if (d && Array.isArray(d.menuIds)) list = d.menuIds;
        else if (d && Array.isArray(d.items)) list = d.items;
        notifySubs = {};
        list.forEach(function (it) {
          var id = typeof it === 'string' ? it : (it && (it.menuId || it.id));
          if (id && isMenuId(id)) notifySubs[id] = { notifiedAt: (it && it.notifiedAt) || null };
        });
        renderNotifyButtons();
        var readyNames = Object.keys(notifySubs).filter(function (id) { return stockOf(id) > 0; });
        if (readyNames.length) toast(readyNames.map(function (id) { return MENU[id].name; }).join(', ') + ' sudah ready lagi — silakan pesan.');
        return notifySubs;
      })
      .catch(function () { return null; })
      .then(function (v) { notifyLoading = false; return v; });
  }
  function renderNotifyButtons() {
    Object.keys(MENU).forEach(function (id) {
      var addBtn = document.querySelector('[data-add="' + id + '"]');
      if (!addBtn) return;
      var card = addBtn.closest('article.card');
      if (!card) return;
      var btn = card.querySelector('[data-notify="' + id + '"]');
      if (!btn) return;
      var out = stockOf(id) === 0;
      var sub = notifySubs[id];
      if (!isMemberLoggedIn()) { btn.hidden = true; return; }
      if (sub && !out) { /* langganan + stok kembali: sudah ready lagi */
        btn.hidden = false;
        btn.disabled = false;
        btn.textContent = 'Sudah ready lagi — pesan sekarang';
        btn.classList.add('ready');
        return;
      }
      btn.classList.remove('ready');
      if (!out) { btn.hidden = true; return; }
      btn.hidden = false;
      btn.disabled = false;
      btn.textContent = sub ? 'Sudah diingatkan — ketuk untuk batalkan' : 'Ingatkan saya kalau ready';
    });
  }
  /* H5-C-03: pengunci in-flight per menu (pola C-08 chip quickReply) —
     klik ganda = 2× POST aksi yang sama, karena notifySubs baru
     diperbarui sesudah respons pertama. Bendera adalah penjaga utama
     (renderNotifyButtons bisa mengaktifkan lagi tombolnya di tengah
     request); tombol ikut di-disabled supaya terlihat terkunci. */
  var notifyInFlight = {};
  function toggleNotify(menuId) {
    if (!isMenuId(menuId) || !isMemberLoggedIn()) return;
    if (notifyInFlight[menuId]) return;
    notifyInFlight[menuId] = true;
    var notifyBtn = document.querySelector('[data-notify="' + menuId + '"]');
    if (notifyBtn) notifyBtn.disabled = true;
    var sub = !!notifySubs[menuId];
    var url = sub ? '/api/notify-ready/unsubscribe' : '/api/notify-ready/subscribe';
    fetch(url, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, saldoHeaders()),
      body: JSON.stringify({ menuId: menuId })
    })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (x) {
        notifyInFlight[menuId] = false;
        if (notifyBtn && notifyBtn.isConnected) notifyBtn.disabled = false;
        if (x.status === 401) { toast('Sesi member habis — silakan login lagi.', true); return; }
        if (x.status === 429) { toast('Terlalu sering — coba lagi nanti.', true); return; }
        if (x.status !== 200 && x.status !== 201) { toast((x.d && x.d.error) || 'Gagal menyimpan pengingat.', true); return; }
        if (sub) delete notifySubs[menuId];
        else notifySubs[menuId] = { notifiedAt: null };
        renderNotifyButtons();
        toast(sub ? 'Pengingat dibatalkan.' : 'Siap — kami ingatkan saat ' + MENU[menuId].name + ' ready lagi.');
      })
      .catch(function () {
        notifyInFlight[menuId] = false;
        if (notifyBtn && notifyBtn.isConnected) notifyBtn.disabled = false;
        toast('Pengingat butuh server — coba lagi nanti.', true);
      });
  }
  $('menuGrid').addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-notify]') : null;
    if (!btn || btn.disabled) return;
    var id = btn.getAttribute('data-notify');
    if (notifySubs[id] && stockOf(id) > 0) {
      /* "Sudah ready lagi" hanya pengakuan — sembunyikan tombolnya. */
      btn.hidden = true;
      var addBtn = document.querySelector('[data-add="' + id + '"]');
      if (addBtn) addBtn.focus();
      return;
    }
    toggleNotify(id);
  });

  /* R3 (UI silang d): POST /api/order menjawab 401 = sesi member habis
     di tengah checkout (server tidak lagi fallback ke tamu diam-diam).
     Hapus sesi tersimpan + badge, beri tahu pelanggan, dan JANGAN kirim
     ulang otomatis — pesanan tetap bisa dilanjutkan sebagai tamu lewat
     klik "Saya Sudah Transfer" berikutnya (hook tidak me-retry). */
  function handleOrderSessionExpired() {
    setSessionToken(null);
    if (currentAccount && currentAccount.viaSession) saveAccount(null);
    showLoggedIn();
    toast('Sesi member habis — silakan login lagi. Pesanan tetap bisa dilanjutkan sebagai tamu.', true);
  }
  function logoutAccount() {
    var t = getSessionToken();
    if (t && typeof fetch === 'function') {
      fetch('/api/account/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + t } })
        .catch(function () { /* gagal diam-diam — token lokal tetap dihapus */ });
    }
    setSessionToken(null);
    saldoLoaded = false; saldoLoadedToken = null; // BH11-E-05: sesi baru nanti memuat saldo segar
    saveAccount(null);
    showLoggedIn();
    renderNotifyButtons(); // BH11-E-04: sembunyikan tombol notify sesudah logout
    toast('Kamu sudah keluar');
  }
  function authMsg(text, ok) {
    var m = $('authMsg');
    if (!m) return;
    m.textContent = text || '';
    m.hidden = !text;
    m.style.color = ok ? 'var(--green-dark)' : '';
  }
  function validEmailInput(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim()); }
  function authError(x, fallback) {
    if (x && x.d && x.d.error) return x.d.error;
    return fallback;
  }
  /* Tab Masuk / Daftar / Akun Lama / Cek Poin di kartu member.
     BUG 2026-12-02 (laporan user: pindah tab lalu balik, email + password
     hilang dan harus diketik ulang): panel yang disembunyikan
     (display:none) bisa kehilangan nilai isiannya di browser (autofill
     Chrome menghapus isian pada field yang disembunyikan). Simpan nilai
     semua input sebelum pindah tab, kembalikan ke panel yang ditampilkan
     bila kolomnya kosong. */
  var acctDraft = {};
  function stashAcctValues() {
    /* HANYA panel yang sedang terlihat — panel tersembunyi bisa sudah
       dihapus isiannya oleh Chrome (autofill), jadi nilainya TIDAK boleh
       menimpa simpanan. */
    document.querySelectorAll('[data-acct-panel]').forEach(function (p) {
      if (p.hidden) return;
      p.querySelectorAll('input').forEach(function (inp) {
        if (inp.id) acctDraft[inp.id] = inp.value;
      });
    });
  }
  function restoreAcctValues(panel) {
    if (!panel) return;
    panel.querySelectorAll('input').forEach(function (inp) {
      if (inp.id && !inp.value && acctDraft.hasOwnProperty(inp.id)) inp.value = acctDraft[inp.id];
    });
  }
  document.querySelectorAll('[data-acct-mode]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var mode = btn.getAttribute('data-acct-mode');
      stashAcctValues();
      document.querySelectorAll('[data-acct-mode]').forEach(function (b) {
        b.classList.toggle('selected', b === btn);
      });
      document.querySelectorAll('[data-acct-panel]').forEach(function (p) {
        var show = p.getAttribute('data-acct-panel') === mode;
        p.hidden = !show;
        if (show) restoreAcctValues(p);
      });
      authMsg('');
    });
  });
  /* ---- Tombol mata (lihat/sembunyikan password member) ---- */
  var EYE_OPEN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>';
  var EYE_OFF_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-6.5 0-10-8-10-8a18.45 18.45 0 0 1 5.06-6.06"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12A3 3 0 1 1 9.88 9.88"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
  document.querySelectorAll('.pw-eye').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var input = document.getElementById(btn.getAttribute('data-target'));
      if (!input) return;
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? EYE_OFF_SVG : EYE_OPEN_SVG;
      btn.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Lihat password');
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    });
  });
  /* Masuk: email + password -> token sesi 30 hari. */
  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    authMsg('');
    var emailEl = $('accLoginEmail'), passEl = $('accLoginPass');
    if (!validEmailInput(emailEl.value)) { flagEmpty(emailEl); return; }
    clearFlag(emailEl);
    if (!(passEl.value || '').trim()) { flagEmpty(passEl); return; }
    clearFlag(passEl);
    if (typeof fetch !== 'function') { authMsg('Masuk butuh server demo.'); return; }
    /* C4 (ronde 4): dobel-submit — nonaktifkan tombol selama fetch
       (pola subForm/R2-40); klik kedua saat fetch berjalan diabaikan,
       jadi tidak ada POST ke-2 yang 409 dan menimpa pesan sukses. */
    var loginBtn = $('loginBtn');
    if (loginBtn && loginBtn.disabled) return;
    if (loginBtn) loginBtn.disabled = true;
    fetch('/api/account/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailEl.value.trim(), password: passEl.value })
    })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (x) {
        if (loginBtn) loginBtn.disabled = false;
        if (x.status >= 400 || !x.d || !x.d.token) {
          authMsg(authError(x, 'Email atau password salah.'));
          return;
        }
        passEl.value = '';
        applySessionLogin(x.d);
        toast('Selamat datang kembali, ' + ((x.d.account && x.d.account.name) || ''));
      })
      .catch(function () { if (loginBtn) loginBtn.disabled = false; authMsg('Masuk butuh server demo.'); });
  });
  /* Daftar: nama + email + password + WA -> akun + token sesi. */
  $('registerForm').addEventListener('submit', function (e) {
    e.preventDefault();
    authMsg('');
    var nameEl = $('accRegName'), emailEl = $('accRegEmail'),
        passEl = $('accRegPass'), waEl = $('accRegWa');
    if (!requireName(nameEl)) return;
    if (!validEmailInput(emailEl.value)) { flagEmpty(emailEl); return; }
    clearFlag(emailEl);
    if ((passEl.value || '').length < 6) { flagEmpty(passEl); return; }
    clearFlag(passEl);
    if (!requireWa(waEl)) return;
    if (typeof fetch !== 'function') { authMsg('Daftar butuh server demo.'); return; }
    /* C4 (ronde 4): dobel-submit — nonaktifkan tombol selama fetch
       (pola subForm/R2-40). */
    var registerBtn = $('registerBtn');
    if (registerBtn && registerBtn.disabled) return;
    if (registerBtn) registerBtn.disabled = true;
    fetch('/api/account/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: nameEl.value.trim(), email: emailEl.value.trim(),
        password: passEl.value, wa: normalizeWa(waEl.value)
      })
    })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (x) {
        if (registerBtn) registerBtn.disabled = false;
        if (x.status >= 400 || !x.d || !x.d.token) {
          authMsg(authError(x, 'Pendaftaran gagal.'));
          return;
        }
        passEl.value = '';
        applySessionLogin(x.d);
        toast('Akun member dibuat — selamat datang, ' + ((x.d.account && x.d.account.name) || '') + '!');
      })
      .catch(function () { if (registerBtn) registerBtn.disabled = false; authMsg('Daftar butuh server demo.'); });
  });
  /* Akun lama (WA saja) menambah email + password. */
  $('legacyForm').addEventListener('submit', function (e) {
    e.preventDefault();
    authMsg('');
    var waEl = $('accLegacyWa'), nameEl = $('accLegacyName'),
        emailEl = $('accLegacyEmail'), passEl = $('accLegacyPass');
    if (!requireWa(waEl)) return;
    if (!requireName(nameEl)) return;
    if (!validEmailInput(emailEl.value)) { flagEmpty(emailEl); return; }
    clearFlag(emailEl);
    if ((passEl.value || '').length < 6) { flagEmpty(passEl); return; }
    clearFlag(passEl);
    if (typeof fetch !== 'function') { authMsg('Fitur ini butuh server demo.'); return; }
    /* C4 (ronde 4): dobel-submit — nonaktifkan tombol selama fetch
       (pola subForm/R2-40). */
    var legacyBtn = $('legacyBtn');
    if (legacyBtn && legacyBtn.disabled) return;
    if (legacyBtn) legacyBtn.disabled = true;
    fetch('/api/account/set-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        wa: normalizeWa(waEl.value), name: nameEl.value.trim(),
        email: emailEl.value.trim(), password: passEl.value
      })
    })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (x) {
        if (legacyBtn) legacyBtn.disabled = false;
        if (x.status >= 400 || !x.d || !x.d.token) {
          authMsg(authError(x, 'Akun tidak ditemukan. Periksa nama dan nomor WhatsApp.'));
          return;
        }
        passEl.value = '';
        applySessionLogin(x.d);
        toast('Password berhasil dibuat — kamu sudah masuk.');
      })
      .catch(function () { if (legacyBtn) legacyBtn.disabled = false; authMsg('Fitur ini butuh server demo.'); });
  });
  $('logoutBtn').addEventListener('click', logoutAccount);
  ['accLoginEmail', 'accLoginPass', 'accRegName', 'accRegEmail', 'accRegPass', 'accRegWa',
   'accLegacyWa', 'accLegacyName', 'accLegacyEmail', 'accLegacyPass'].forEach(function (id) {
    var el = $(id);
    if (el) el.addEventListener('input', function () { clearFlag(el); });
  });
  function fetchAccountPoints(wa) {
    var line = $('trackPoints');
    if (line) line.hidden = true;
    if (!wa || typeof fetch !== 'function') return Promise.resolve(null);
    // R2-12: GET /api/account/<wa> terkunci sesi pemilik akun — kirim
    // token bila ada; tanpa token (tamu) server menjawab 401 dan baris
    // poin disembunyikan (catch di bawah).
    var acctHeaders = {};
    var acctToken = (typeof getSessionToken === 'function') ? getSessionToken() : null;
    if (acctToken) acctHeaders.Authorization = 'Bearer ' + acctToken;
    return fetch('/api/account/' + encodeURIComponent(String(wa)), { headers: acctHeaders })
      .then(function (r) { if (!r.ok) throw new Error('akun-' + r.status); return r.json(); })
      .then(function (d) {
        var acct = (d && d.account) || d || {};
        var pts = acct.points != null ? acct.points : d.points;
        var full = {
          name: acct.name || d.name || null,
          wa: String(wa),
          email: acct.email || d.email || null,
          points: pts != null ? Math.floor(Number(pts)) || 0 : null,
          totalBoxes: acct.totalBoxes != null ? acct.totalBoxes : d.totalBoxes,
          tier: acct.tier != null ? acct.tier : d.tier,
          tierDiscountPct: acct.tierDiscountPct != null ? acct.tierDiscountPct : d.tierDiscountPct,
          pointsToNextTier: acct.pointsToNextTier != null ? acct.pointsToNextTier : d.pointsToNextTier
        };
        if (pts != null && line) {
          $('trackPointsVal').textContent = full.points;
          line.hidden = false;
        }
        renderTierInto($('trackTier'), full);
        // Jangan timpa akun sesi yang sedang login dengan WA pesanan
        // yang dilacak (bisa WA orang lain / WA berbeda).
        if ((full.name || full.points != null || full.tier) &&
            !(currentAccount && currentAccount.viaSession)) saveAccount(full);
        return full;
      })
      .catch(function () { if (line) line.hidden = true; return null; });
  }
  function probeAccountFeature() {
    var box = $('accountBox');
    if (!box || typeof fetch !== 'function') return Promise.resolve(false);
    return fetch('/api/account/__ping__')
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, d: d }; });
      })
      .then(function (res) {
        var exists = res.status === 200 || (res.d && res.d.error && res.d.error !== 'API tidak ditemukan.');
        box.hidden = !exists;
        return exists;
      })
      .catch(function () { box.hidden = true; return false; });
  }
  $('accountForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('accountMsg'), res = $('accountResult');
    msg.hidden = true; res.hidden = true;
    msg.style.color = '';
    if (!requireName($('accName'))) return;
    if (!requireWa($('accWa'))) return;
    if (typeof fetch !== 'function') {
      msg.textContent = 'Cek poin butuh server demo.';
      msg.hidden = false;
      return;
    }
    // R2-11: POST /api/account terkunci sesi pemilik akun — tamu tanpa
    // login diarahkan masuk dulu (server akan menolak tanpa token).
    var cekToken = (typeof getSessionToken === 'function') ? getSessionToken() : null;
    if (!cekToken) {
      msg.textContent = 'Masuk dulu dengan akun member untuk cek poin.';
      msg.hidden = false;
      return;
    }
    fetch('/api/account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cekToken },
      body: JSON.stringify({ name: ($('accName').value || '').trim(), wa: normalizeWa($('accWa').value) })
    })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (x) {
        if (!x.d || x.status >= 400) {
          msg.textContent = (x.d && x.d.error) || 'Akun tidak ditemukan.';
          msg.hidden = false;
          return;
        }
        var pts = x.d.points != null ? x.d.points : (x.d.account && x.d.account.points);
        var boxes = x.d.totalBoxes != null ? x.d.totalBoxes : (x.d.account && x.d.account.totalBoxes);
        var txt = 'Poin kamu: ' + (Math.floor(Number(pts)) || 0) + ' poin';
        if (boxes != null) txt += ' · Total ' + (Math.floor(Number(boxes)) || 0) + ' box dipesan';
        res.textContent = txt;
        res.hidden = false;
        var acct = x.d.account || x.d || {};
        // Cek Poin (WA) tidak menimpa akun sesi yang sedang login.
        if (!(currentAccount && currentAccount.viaSession)) saveAccount({
          name: acct.name || x.d.name || ($('accName').value || '').trim(),
          wa: normalizeWa($('accWa').value),
          email: acct.email || x.d.email || null,
          points: Math.floor(Number(pts)) || 0,
          totalBoxes: boxes != null ? Math.floor(Number(boxes)) || 0 : null,
          tier: acct.tier != null ? acct.tier : x.d.tier,
          tierDiscountPct: acct.tierDiscountPct != null ? acct.tierDiscountPct : x.d.tierDiscountPct,
          pointsToNextTier: acct.pointsToNextTier != null ? acct.pointsToNextTier : x.d.pointsToNextTier
        });
        renderTierInto($('accountTier'), currentAccount);
      })
      .catch(function () {
        msg.textContent = 'Cek poin butuh server demo.';
        msg.hidden = false;
      });
  });
  $('accName').addEventListener('input', function () { clearFlag($('accName')); });
  $('accWa').addEventListener('input', function () { clearFlag($('accWa')); });
  /* ---- langganan mingguan (UI toko; endpoint menyusul di gelombang 2) ----
     Section disembunyikan sejak awal; hanya ditampilkan bila
     GET /api/public/subscriptions berhasil saat load (B12: endpoint
     publik baru — GET /api/subscriptions privat terkunci PIN dashboard
     sehingga selalu 401 dari toko). Tanpa server, form tidak pernah
     terlihat — tidak ada janji yang tidak bisa ditepati. */
  function probeSubscriptions() {
    var sec = $('langganan');
    if (!sec || typeof fetch !== 'function') return Promise.resolve(false);
    return fetch('/api/public/subscriptions')
      .then(function (r) { if (!r.ok) throw new Error('sub-' + r.status); sec.hidden = false; return true; })
      .catch(function () { sec.hidden = true; return false; });
  }
  $('subCake').addEventListener('change', syncSubPhoto);
  syncSubPhoto();
  $('subForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('subMsg');
    var submitBtn = $('subSubmitBtn');
    msg.hidden = true;
    msg.style.color = '';
    if (!requireName($('subName'))) return;
    if (!requireWa($('subWa'))) return;
    var qty = parseInt($('subQty').value, 10);
    if (!qty || qty < 1) qty = 1;
    if (qty > 100) qty = 100;
    if (typeof fetch !== 'function') {
      msg.textContent = 'Langganan butuh server demo.';
      msg.hidden = false;
      return;
    }
    /* R2-40: tombol dinonaktifkan selama submit supaya dobel-submit
       tidak membuat langganan ganda; diaktifkan lagi sesudah selesai
       (sukses maupun gagal) — H7-C-02: cabang sukses dulu lupa
       mengaktifkan lagi, tombol mati selamanya sampai reload. */
    if (submitBtn) submitBtn.disabled = true;
    fetch('/api/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cake: $('subCake').value, day: $('subDay').value, qty: qty,
        name: ($('subName').value || '').trim(), wa: normalizeWa($('subWa').value)
      })
    })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (x) {
        if (x.status >= 400) {
          msg.textContent = (x.d && x.d.error) || 'Langganan gagal dicatat.';
          msg.hidden = false;
          if (submitBtn) submitBtn.disabled = false;
          return;
        }
        msg.style.color = 'var(--green-dark)';
        msg.textContent = 'Langgananmu tercatat — kami hubungi via WA untuk konfirmasi';
        msg.hidden = false;
        /* SUB-SUKSES (2026-12-02, perintah user): sesudah langganan
           berhasil, form di atas pesan sukses hilang otomatis — hanya
           pesan sukses + tautan "Daftar langganan lain" yang tampil.
           Class di form (bukan hidden per-field) supaya aturan CSS
           di style.css yang mengaturnya; pesan tetap di dalam form. */
        $('subForm').classList.add('sub-success');
        var againBtn = $('subAgainBtn');
        if (againBtn) againBtn.hidden = false;
        /* H7-C-02: aktifkan lagi tombol sesudah sukses (pola
           login/register/legacy) supaya pelanggan bisa mendaftar
           langganan kue/hari lain tanpa muat ulang halaman. */
        if (submitBtn) submitBtn.disabled = false;
      })
      .catch(function () {
        msg.textContent = 'Langganan butuh server demo.';
        msg.hidden = false;
        if (submitBtn) submitBtn.disabled = false;
      });
  });
  /* SUB-SUKSES (2026-12-02): "Daftar langganan lain" — munculkan lagi
     form yang disembunyikan sesudah sukses. Kue/hari/jumlah kembali ke
     default (pendaftaran baru), nama + WA tetap terisi (pelanggan yang
     sama, tidak mengetik ulang identitas). H7-C-02 tetap terpenuhi:
     daftar langganan lain tanpa muat ulang halaman. */
  $('subAgainBtn').addEventListener('click', function () {
    var form = $('subForm');
    form.classList.remove('sub-success');
    $('subCake').selectedIndex = 0;
    syncSubPhoto(); /* foto kembali ke kue default (Risol Sayur) */
    $('subDay').selectedIndex = 0;
    $('subQty').value = 1;
    $('subMsg').hidden = true;
    $('subAgainBtn').hidden = true;
    $('subCake').focus();
  });
  $('subName').addEventListener('input', function () { clearFlag($('subName')); });
  $('subWa').addEventListener('input', function () { clearFlag($('subWa')); });
  $('trackForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var code = ($('trackInput').value || '').trim().toUpperCase();
    if (!code) {
      $('trackMsg').textContent = 'Isi dulu kode pesananmu.';
      $('trackMsg').hidden = false;
      return;
    }
    trackOrder(code);
  });
  /* "Beli Lagi": isi pesanan yang dilacak dimasukkan ke keranjang dengan
     HARGA SAAT INI (priceOf sudah termasuk harga server + promo) dan
     dibatasi stok saat ini. Item yang tidak dikenal atau stoknya 0
     dilewati dan disebutkan di pesan — bukan diam-diam hilang. */
  function reorderFromTracked() {
    if (!trackedOrder || !Array.isArray(trackedOrder.items)) return;
    /* R2-28: klik kedua untuk pesanan yang sama tidak menambah lagi —
       tombol dinonaktifkan + dijaga id pesanan (klik sintetis pada
       tombol nonaktif pun tidak lolos). */
    if (lastReorderOrderId === trackedOrder.id) return;
    var added = [], skipped = [];
    trackedOrder.items.forEach(function (it) {
      /* C3: id dari pesanan yang dilacak juga dicek hasOwnProperty —
         "constructor" bukan kue. */
      var m = isMenuId(it.id) ? MENU[it.id] : null;
      if (!m) { skipped.push(it.name || it.id); return; }
      var s = stockOf(it.id);
      if (s != null && s <= 0) { skipped.push(m.name + ' (stok habis)'); return; }
      var qty = Math.min(Math.max(1, Math.floor(Number(it.qty)) || 1), s == null ? 99 : s);
      /* C9: total keranjang ikut di-clamp ke stok seperti setQty() —
         keranjang yang sudah berisi 5 (stok 5) + "Beli Lagi" 5 tidak
         boleh jadi 10. */
      var before = cart[it.id] || 0;
      var total = Math.min(99, before + qty);
      if (s != null) total = Math.min(total, s);
      var add = total - before;
      if (add <= 0) { skipped.push(m.name + ' (sudah sampai batas stok)'); return; }
      cart[it.id] = total;
      added.push(m.name + ' ×' + add);
    });
    save(); renderCart();
    var msg = $('reorderMsg');
    if (skipped.length) {
      msg.textContent = 'Tidak bisa dibeli lagi: ' + skipped.join(', ') + '.';
      msg.hidden = false;
    } else {
      msg.hidden = true;
    }
    if (!added.length) { toast('Tidak ada yang bisa dibeli lagi'); return; }
    lastReorderOrderId = trackedOrder.id;
    var rb = $('reorderBtn');
    if (rb) rb.disabled = true;
    toast('Ditambahkan ke keranjang: ' + added.join(', '));
    openDrawer();
  }
  $('reorderBtn').addEventListener('click', reorderFromTracked);
  if (lastOrderId) {
    $('trackInput').value = lastOrderId;
    renderOrderCode();
  }

  /* H28-UI-01: toast() punya varian error — toast(msg, true) tampil merah
     (.toast.err); dipakai untuk status gagal (mis. NOTIF gagal). Sukses/info
     tetap cokelat seperti sekarang (tanpa argumen ke-2). */
  function toast(msg, isErr) {
    toastEl.textContent = msg;
    toastEl.classList.toggle('err', !!isErr); /* H28-UI-01 */
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2000);
  }

  /* ---- notifikasi "baru saja dipesan" (bukti sosial) ----
     Dari pesanan ASLI via GET /api/public/toasts (endpoint publik khusus:
     nama depan + nama kue saja — B12; endpoint owner /api/orders
     terkunci PIN dashboard sehingga selalu 401 dari toko). Tanpa
     server / tanpa pesanan: tidak ada toast sama sekali — tidak ada
     pesanan karangan. Muncul 6 detik, hilang, jeda ~25 detik ke
     pesanan berikutnya; tiap pesanan tampil maks 1x per halaman. */
  var orderToastQueue = [];
  var orderToastTimers = [];
  var orderToastStopped = false;
  function orderToastText(o) {
    var nama = String(o.nama || o.senderName || 'Pelanggan').trim().split(/\s+/)[0] || 'Pelanggan';
    var items = o.items || [];
    if (!items.length) return null;
    var first = items[0];
    var cake = first.name || (first.id && MENU[first.id] ? MENU[first.id].name : null);
    if (!cake) return null;
    // Zona hanya untuk pesanan antar; pesanan ambil sendiri (zoneName
    // "Ambil Sendiri") tidak pakai embel-embel "dari ...".
    var zone = '';
    if (o.delivery && o.delivery.method === 'antar' && o.delivery.zoneName) {
      var z = String(o.delivery.zoneName).trim();
      if (z && z !== 'Ambil Sendiri') zone = z;
    }
    return zone
      ? nama + ' dari ' + zone + ' baru saja memesan ' + cake
      : nama + ' baru saja memesan ' + cake;
  }
  function fetchOrderToasts() {
    if (typeof fetch !== 'function') return Promise.resolve([]);
    /* B12: endpoint publik baru GET /api/public/toasts ->
       {toasts: [{name: nama depan, item: nama kue}]}. Bentuk lama
       {orders: [...]} masih diterima sebagai fallback selama masa
       transisi (bila server belum diperbarui). */
    return fetch('/api/public/toasts')
      .then(function (r) { if (!r.ok) throw new Error('toast-' + r.status); return r.json(); })
      .then(function (d) {
        var list = (d && d.toasts) || (d && d.orders) || (Array.isArray(d) ? d : []);
        var texts = list
          .filter(function (o) { return o && o.status !== 'ditolak'; })
          .sort(function (a, b) { return new Date(b.createdAt || 0) - new Date(a.createdAt || 0); })
          .slice(0, 5)
          .map(function (o) {
            if (o && o.name && o.item) {
              var first = String(o.name).trim().split(/\s+/)[0] || 'Pelanggan';
              return first + ' baru saja memesan ' + o.item;
            }
            return orderToastText(o);
          })
          .filter(function (t) { return !!t; });
        orderToastQueue = texts;
        if (texts.length) scheduleOrderToast(3000);
        return texts;
      })
      .catch(function () { orderToastQueue = []; return []; });
  }
  function scheduleOrderToast(delayMs) {
    if (orderToastStopped) return;
    var t = setTimeout(showNextOrderToast, delayMs);
    orderToastTimers.push(t);
  }
  function showNextOrderToast() {
    if (orderToastStopped) return;
    if (!orderToastQueue.length) return;
    var text = orderToastQueue.shift();
    if (!text) { scheduleOrderToast(25000); return; }
    var el = $('orderToast');
    if (!el) return;
    $('orderToastText').textContent = text;
    el.hidden = false;
    void el.offsetWidth;
    el.classList.add('show');
    var hideT = setTimeout(function () {
      el.classList.remove('show');
      var h = setTimeout(function () { el.hidden = true; }, 300);
      orderToastTimers.push(h);
      scheduleOrderToast(25000);
    }, 6000);
    orderToastTimers.push(hideT);
  }
  function stopOrderToasts() {
    orderToastStopped = true;
    orderToastTimers.forEach(function (t) { clearTimeout(t); });
    orderToastTimers = [];
    var el = $('orderToast');
    if (el) { el.classList.remove('show'); el.hidden = true; }
  }
  $('orderToastClose').addEventListener('click', stopOrderToasts);

  function renderCart() {
    var n = cartCount(cart);
    cartCountEl.textContent = n;
    cartCountEl.hidden = n === 0;
    stickyCountEl.textContent = n;
    var ids = Object.keys(cart).filter(function (id) { return isMenuId(id) && cart[id] > 0; });
    cartEmptyEl.style.display = ids.length ? 'none' : '';
    $('cartItemsTitle').hidden = ids.length === 0;
    cartFooterEl.hidden = ids.length === 0;
    var html = '', i, id, m;
    for (i = 0; i < ids.length; i++) {
      id = ids[i]; m = MENU[id];
      html += '<div class="cart-item">'
        + '<img src="' + m.img + '" alt="' + m.name + '">'
        + '<div class="cart-item-info"><b>' + m.name + '</b>'
        + '<span>' + fmt(priceOf(id)) + ' / box (' + m.isi + ')</span></div>'
        + '<div class="qty">'
        + '<button type="button" data-action="dec" data-id="' + id + '" aria-label="Kurangi">−</button>'
        + '<b>' + cart[id] + '</b>'
        + '<button type="button" data-action="inc" data-id="' + id + '" aria-label="Tambah"'
        + ((stockMap && stockMap[id] != null && cart[id] >= stockMap[id]) ? ' disabled' : '') + '>+</button>'
        + '</div>'
        + '<span class="cart-item-total">' + fmt(priceOf(id) * cart[id]) + '</span>'
        + '<button type="button" class="cart-remove" data-action="remove" data-id="' + id + '" aria-label="Hapus">×</button>'
        + '</div>';
    }
    cartItemsEl.innerHTML = html;
    var ct = cartTotals();
    $('cartSubtotal').textContent = fmt(ct.subtotal);
    /* B10: baris diskon hanya menampilkan yang MENANG (voucher vs tier). */
    $('cartVoucherRow').hidden = !(appliedVoucher && !ct.tierWins);
    if (appliedVoucher && !ct.tierWins) {
      $('cartVoucherRowCode').textContent = '(' + appliedVoucher.code + ')';
      $('cartVoucherDisc').textContent = '−' + fmt(ct.voucherDiscount);
    }
    $('cartTierRow').hidden = !ct.tierWins;
    if (ct.tierWins) {
      $('cartTierRowName').textContent = '(' + ct.tierName + ' ' + ct.tierPct + '%)';
      $('cartTierDisc').textContent = '−' + fmt(ct.tierDiscount);
    }
    /* Estimator ongkir di laci: fee + total langsung berubah begitu
       zona/metode dipilih — sebelum checkout. */
    var feeRow = $('cartFeeRow');
    if (feeRow) {
      feeRow.hidden = deliveryChoice.method !== 'antar';
      if (deliveryChoice.method === 'antar') {
        $('cartFeeZone').textContent = ct.zoneName ? '(' + ct.zoneName + ')' : '';
        $('cartFee').textContent = ct.freeShipping ? 'Gratis' : fmt(ct.deliveryFee);
      }
    }
    cartTotalEl.textContent = fmt(ct.total);
    syncDeliveryUI();
    renderCartTier();
    renderShipProgress();
    renderPay();
    refreshRelated();
  }

  /* ---- stok dari server demo (kalau ada) ----
     Tanpa server (situs statis GitHub Pages), fetch gagal dan toko
     berperilaku seperti biasa: semua kue tersedia, tanpa badge.
     Dengan server, stok 0 = kartu "Habis" dan tombolnya nonaktif,
     semua stok 0 = checkout diblokir sampai pemilik merestok. */
  var stockMap = null; // null = stok belum diketahui / tanpa server
  /* C6 (ronde 4): serverReachable = ada fetch yang PERNAH berhasil
     (membedakan situs statis tanpa server — checkout WA tetap jalan —
     dari server yang MATI di tengah checkout); serverLost = server
     yang dulu terjangkau kini tidak menjawab. */
  var serverReachable = false, serverLost = false;
  function fetchStock() {
    if (typeof fetch !== 'function') { stockMap = null; return Promise.resolve(null); }
    return fetch('/api/stock')
      .then(function (r) { if (!r.ok) throw new Error('stok-' + r.status); return r.json(); })
      .then(function (d) {
        var map = {};
        (d.stock || []).forEach(function (it) { map[it.id] = it.stock; });
        stockMap = map;
        serverReachable = true;
        /* C6: server kembali menjawab — buka lagi blokir checkout. */
        if (serverLost) { serverLost = false; applyServerLostState(); }
        var warn = $('serverWarn');
        if (warn) warn.hidden = true;
        applyStock();
        return stockMap;
      })
      .catch(function () {
        // Selidikan (13): server tidak ada / mati — JANGAN jalan
        // diam-diam seperti tanpa server. Tampilkan peringatan bahwa
        // stok tidak bisa dicek dan pesanan mungkin tidak tercatat
        // (pesanan tetap bisa dikirim lewat WhatsApp).
        stockMap = null;
        /* C6: server yang dulu terjangkau kini mati di tengah sesi —
           tandai hilang supaya checkout diblokir (bukan diam-diam
           membiarkan pelanggan transfer harga basi). Situs statis
           yang tidak pernah terjangkau server tidak kena blokir ini. */
        if (serverReachable && !serverLost) { serverLost = true; applyServerLostState(); }
        var warn = $('serverWarn');
        if (warn) warn.hidden = false;
        applyStock();
        return null;
      });
  }
  function stockOf(id) { return stockMap && stockMap[id] != null ? stockMap[id] : null; }
  function maxQty(id) {
    var s = stockOf(id);
    return s == null ? 99 : s;
  }
  function allStockOut() {
    if (!stockMap) return false;
    return Object.keys(MENU).every(function (id) { return (stockMap[id] || 0) <= 0; });
  }
  function applyStock() {
    // Kartu menu: info stok selalu terlihat ("Stok: N box") di samping
    // harga bila server ada; "Sisa N box" bergaya peringatan saat stok
    // <= 5; badge "Habis" + tombol nonaktif saat stok 0 (perilaku lama).
    // Tanpa server: tidak ada info stok, kartu jalan seperti biasa.
    Object.keys(MENU).forEach(function (id) {
      var addBtn = document.querySelector('[data-add="' + id + '"]');
      if (!addBtn) return;
      var card = addBtn.closest('article.card');
      if (!card) return;
      var s = stockMap ? stockMap[id] : null;
      var out = s === 0;
      var low = s != null && s > 0 && s <= 5;
      // Tombol pesan juga mati saat toko tutup (lihat applyShopClosed).
      var blocked = !!out || shopClosed;
      card.classList.toggle('sold-out', !!out);
      var badge = card.querySelector('.stock-badge');
      if (out) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'stock-badge';
          var h3 = card.querySelector('.card-body h3');
          if (h3 && h3.parentNode) h3.parentNode.insertBefore(badge, h3);
        }
        badge.textContent = 'Habis';
      } else if (badge) {
        badge.remove();
      }
      var foot = card.querySelector('.card-foot');
      var info = card.querySelector('.stock-info');
      if (foot && s != null && !out) {
        if (!info) {
          info = document.createElement('span');
          info.className = 'stock-info';
          foot.appendChild(info);
        }
        info.textContent = low ? 'Sisa ' + s + ' box' : 'Stok: ' + s + ' box';
        info.classList.toggle('low', !!low);
      } else if (info) {
        info.remove();
      }
      addBtn.disabled = blocked;
      var orderLink = card.querySelector('.card-actions a.btn-green');
      if (orderLink) {
        orderLink.classList.toggle('btn-disabled', blocked);
        if (blocked) orderLink.setAttribute('aria-disabled', 'true');
        else orderLink.removeAttribute('aria-disabled');
      }
    });
    // Keranjang: jumlah tidak boleh melebihi stok; stok 0 keluar dari keranjang.
    if (stockMap) {
      var changed = false;
      Object.keys(cart).forEach(function (id) {
        var s = stockMap[id];
        if (s == null) return;
        if (s <= 0) { delete cart[id]; changed = true; }
        else if (cart[id] > s) { cart[id] = s; changed = true; }
      });
      if (changed) save();
    }
    // Checkout: semua stok 0 = tombol nonaktif + pemberitahuan.
    // Toko tutup juga mematikan checkout (lihat applyShopClosed).
    var allOut = allStockOut();
    $('checkoutBtn').disabled = allOut || shopClosed;
    $('stockOutNotice').hidden = !allOut;
    renderNotifyButtons();
    renderCart();
  }

  /* ---- harga dari server demo (kalau ada) ----
     Harga bisa diubah pemilik lewat dashboard — toko memakai harga
     terbaru dari /api/prices. Tanpa server (situs statis GitHub Pages),
     fetch gagal dan toko memakai harga hardcoded seperti biasa. */
  function fetchPrices() {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch('/api/prices')
      .then(function (r) { if (!r.ok) throw new Error('harga-' + r.status); return r.json(); })
      .then(function (d) {
        var map = (d && d.prices) || {};
        var changed = false;
        serverReachable = true; // C6: ada fetch yang pernah berhasil
        Object.keys(MENU).forEach(function (id) {
          var p = Math.floor(Number(map[id]));
          if (Number.isInteger(p) && p > 0 && p !== MENU[id].price) { MENU[id].price = p; changed = true; }
        });
        if (changed) { refreshQuickOrderOptions(); applyPromo(); }
        return map;
      })
      .catch(function () { return null; });
  }

  /* ---- promo aktif dari server demo (kalau ada) ----
     Tanpa server, tidak ada promo — harga normal seperti biasa.
     Dengan server, promo aktif menampilkan badge "Promo 20%" di kartu,
     harga coret + harga diskon, dan total keranjang memakai harga diskon. */
  var activePromo = null;
  function fetchPromos() {
    if (typeof fetch !== 'function') { activePromo = null; return Promise.resolve(null); }
    return fetch('/api/promos')
      .then(function (r) { if (!r.ok) throw new Error('promo-' + r.status); return r.json(); })
      .then(function (d) {
        activePromo = d.active || null;
        serverReachable = true; // C6: ada fetch yang pernah berhasil
        applyPromo();
        return activePromo;
      })
      .catch(function () { activePromo = null; applyPromo(); return null; });
  }
  function promoOf(id) {
    if (!activePromo) return null;
    if (activePromo.itemId !== 'all' && activePromo.itemId !== id) return null;
    return activePromo;
  }
  function priceOf(id) {
    var p = promoOf(id);
    return p ? Math.round(MENU[id].price * (1 - p.discountPct / 100)) : MENU[id].price;
  }
  function applyPromo() {
    Object.keys(MENU).forEach(function (id) {
      var addBtn = document.querySelector('[data-add="' + id + '"]');
      if (!addBtn) return;
      var card = addBtn.closest('article.card');
      if (!card) return;
      // Promo tidak ditampilkan untuk kue yang stoknya 0 (sudah "Habis").
      var p = promoOf(id);
      var show = p && stockOf(id) !== 0;
      var badge = card.querySelector('.promo-badge');
      if (show) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'promo-badge';
          var h3 = card.querySelector('.card-body h3');
          if (h3 && h3.parentNode) h3.parentNode.insertBefore(badge, h3);
        }
        badge.textContent = 'Promo ' + p.discountPct + '%';
      } else if (badge) {
        badge.remove();
      }
      var priceEl = card.querySelector('.price');
      if (priceEl) {
        if (show) {
          priceEl.innerHTML = '<s class="price-old">' + fmt(MENU[id].price) + '</s> ' + fmt(priceOf(id));
        } else {
          priceEl.textContent = fmt(MENU[id].price);
        }
      }
      var orderLink = card.querySelector('.card-actions a.btn-green');
      if (orderLink) {
        var msg = 'Halo Kedai Kue Nia! Saya mau pesan: ' + MENU[id].name + ' (' + MENU[id].isi + ') - ' + fmt(priceOf(id))
          + (show ? ' (Promo ' + p.discountPct + '%)' : '') + '.';
        orderLink.href = waLink(msg);
      }
    });
    renderPromoBanner();
    renderCart();
    filterMenu();
  }

  /* ---- spanduk promo aktif di atas menu ----
     Tanpa server, tidak ada spanduk. Dengan server, spanduk muncul saat
     ada promo aktif dan kue promonya masih ada stoknya; tombol X menutup
     spanduk sampai halaman dimuat ulang. */
  var promoBannerDismissed = false;
  var promoEndMs = null;
  var promoCountdownTimer = null;
  /* Hitung mundur promo: ke waktu berakhir promo (bila data punya
     endsAt/endAt/expiresAt yang masih di depan), kalau tidak ada ke
     akhir hari ini (tengah malam WIB). */
  function endOfTodayWibMs() {
    var parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    var y = '', m = '', d = '';
    parts.forEach(function (p) { if (p.type === 'year') y = p.value; if (p.type === 'month') m = p.value; if (p.type === 'day') d = p.value; });
    // Tengah malam WIB berikutnya = 17:00 UTC di hari WIB ini.
    return Date.parse(y + '-' + m + '-' + d + 'T17:00:00.000Z');
  }
  function promoEndTimeMs(p) {
    var raw = p && (p.endsAt || p.endAt || p.expiresAt);
    var t = null;
    if (typeof raw === 'number' && raw > 0) t = raw;
    else if (typeof raw === 'string' && raw) { var parsed = Date.parse(raw); if (!isNaN(parsed)) t = parsed; }
    if (t != null && t > Date.now()) return t;
    return endOfTodayWibMs();
  }
  function formatCountdown(ms) {
    if (ms == null || ms <= 0) return '00:00:00';
    var total = Math.floor(ms / 1000);
    var days = Math.floor(total / 86400);
    var h = Math.floor(total % 86400 / 3600);
    var m = Math.floor(total % 3600 / 60);
    var s = total % 60;
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    var hhmmss = pad(h) + ':' + pad(m) + ':' + pad(s);
    return days > 0 ? days + ' hari ' + hhmmss : hhmmss;
  }
  function updatePromoCountdown() {
    var cd = $('promoCountdown');
    if (!cd || cd.hidden || promoEndMs == null) return;
    var left = promoEndMs - Date.now();
    if (left <= 0) {
      stopPromoCountdown();
      fetchPromos(); // promo mungkin sudah berakhir — cek ulang ke server
      return;
    }
    cd.textContent = 'Berakhir dalam ' + formatCountdown(left);
  }
  function startPromoCountdown() {
    stopPromoCountdown();
    promoEndMs = promoEndTimeMs(activePromo);
    var cd = $('promoCountdown');
    if (!cd) return;
    cd.hidden = false;
    updatePromoCountdown();
    promoCountdownTimer = setInterval(updatePromoCountdown, 1000);
  }
  function stopPromoCountdown() {
    if (promoCountdownTimer) { clearInterval(promoCountdownTimer); promoCountdownTimer = null; }
    promoEndMs = null;
    var cd = $('promoCountdown');
    if (cd) cd.hidden = true;
  }
  function renderPromoBanner() {
    var banner = $('promoBanner');
    var text = $('promoBannerText');
    if (!banner || !text) return;
    var p = activePromo;
    var pct = p ? Math.floor(Number(p.discountPct)) : 0;
    var show = false;
    if (p && pct > 0) {
      if (p.itemId === 'all') {
        show = !allStockOut();
      } else if (MENU[p.itemId]) {
        show = stockOf(p.itemId) !== 0;
      }
    }
    if (!show || promoBannerDismissed) { banner.hidden = true; stopPromoCountdown(); return; }
    if (p.itemId === 'all') {
      text.textContent = 'Promo hari ini: Semua kue diskon ' + pct + '%!';
    } else {
      var id = p.itemId;
      text.innerHTML = 'Promo hari ini: ' + MENU[id].name + ' diskon ' + pct + '%! '
        + '<s>' + fmt(MENU[id].price) + '</s> ' + fmt(priceOf(id));
    }
    banner.hidden = false;
    startPromoCountdown();
  }

  /* ---- badge "Terlaris": kue paling laku sepanjang waktu ----
     Tanpa server, tidak ada badge — toko tetap jalan seperti biasa.
     Dengan server, badge muncul di kartu kue yang paling laku dan
     pindah sendiri saat kue lain menyalip (diambil ulang saat halaman
     dimuat). */
  var bestSellerId = null;
  function fetchBestSeller() {
    if (typeof fetch !== 'function') { bestSellerId = null; return Promise.resolve(null); }
    return fetch('/api/best-seller')
      .then(function (r) { if (!r.ok) throw new Error('best-' + r.status); return r.json(); })
      .then(function (d) {
        bestSellerId = (d.bestSeller && d.bestSeller.id) || null;
        applyBestSeller();
        return bestSellerId;
      })
      .catch(function () { bestSellerId = null; applyBestSeller(); return null; });
  }
  function applyBestSeller() {
    Object.keys(MENU).forEach(function (id) {
      var addBtn = document.querySelector('[data-add="' + id + '"]');
      if (!addBtn) return;
      var card = addBtn.closest('article.card');
      if (!card) return;
      var show = bestSellerId === id;
      var badge = card.querySelector('.best-badge');
      if (show) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'best-badge';
          var h3 = card.querySelector('.card-body h3');
          if (h3 && h3.parentNode) h3.parentNode.insertBefore(badge, h3);
        }
        badge.textContent = 'Terlaris';
      } else if (badge) {
        badge.remove();
      }
    });
    filterMenu();
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---- 7 fitur baru: pre-order, voucher, ongkir, ulasan, related ---- */
  var fulfilChoice = 'today'; // 'today' | 'tomorrow'
  /* Voucher yang sudah di-redeem tersimpan di HP (localStorage, seperti
     keranjang) — tetap aktif sampai checkout selesai (pesanan dibuat)
     atau dibatalkan, walau halaman di-refresh. */
  var appliedVoucher = null; // {code, discountPct} atau null
  /* R3-13/R3-46: true bila voucher tersimpan BELUM terverifikasi karena
     cek ke server gagal (jaringan/429/offline) — diskonnya TIDAK
     dihitung sampai cek berhasil. Voucher tetap tersimpan di
     localStorage supaya bisa dicek ulang saat load berikutnya. */
  var voucherUnverified = false;
  /* H12-C-01: pesan hint saat voucher tersimpan dihapus karena gagal
     validasi boot (tidak berlaku lagi) — disimpan sebagai state supaya
     syncVoucherUI (yang dipanggil tiap renderPay) tidak menyembunyikannya
     lagi seperti yang terjadi bila hanya showVoucherError sekali (render
     boot berikutnya langsung meng-hidden-kannya). Dihapus saat pengguna
     menukar voucher baru / membatalkan / voucher kembali valid. */
  var voucherRemovedHint = null;
  try {
    var savedVoucher = window.localStorage && localStorage.getItem('nia-voucher');
    if (savedVoucher) {
      var pv = JSON.parse(savedVoucher);
      if (pv && typeof pv.code === 'string' && pv.code &&
          Number(pv.discountPct) >= 5 && Number(pv.discountPct) <= 50) {
        appliedVoucher = { code: pv.code.toUpperCase(), discountPct: Math.floor(Number(pv.discountPct)) };
      }
    }
  } catch (e) { appliedVoucher = null; }
  function saveVoucher() {
    try {
      if (appliedVoucher) localStorage.setItem('nia-voucher', JSON.stringify(appliedVoucher));
      else localStorage.removeItem('nia-voucher');
    } catch (e) {}
  }
  var zonesList = []; // zona antar dari server (kosong = hanya ambil sendiri)
  var deliveryChoice = { method: 'ambil', zoneId: null };
  function fulfilLabel() {
    if (fulfilChoice !== 'tomorrow') return 'Hari ini';
    var d = new Date(Date.now() + 24 * 3600 * 1000);
    return 'Besok, ' + d.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' });
  }
  /* Total akhir = subtotal (harga promo) - diskon yang dipakai + ongkir.
     Server menghitung ulang totalnya sendiri — ini hanya tampilan.
     B10: diskon tier member ikut dihitung di sini sebagai ESTIMASI
     (dari tier akun yang dikenal toko — currentAccount) supaya total di
     layar sama dengan total server. Aturan SAMA seperti server: diskon
     tier = discountPct x subtotal; voucher + tier TIDAK digabung —
     yang dipakai hanya yang LEBIH BESAR (nominal rupiah). Tanpa akun
     (tamu / Bronze 0%): tierDiscount 0, perilaku lama tidak berubah. */
  function totals() {
    var subtotal = cartTotal(cart);
    var voucherDiscount = appliedVoucher ? Math.round(subtotal * appliedVoucher.discountPct / 100) : 0;
    var ti = memberTierInfo(currentAccount);
    var tierPct = ti ? ti.discountPct : 0;
    var tierName = ti ? ti.tier : null;
    var tierDiscount = tierPct > 0 ? Math.round(subtotal * tierPct / 100) : 0;
    var tierWins = tierDiscount > voucherDiscount;
    var appliedDiscount = tierWins ? tierDiscount : voucherDiscount;
    var fee = 0, zoneName = '', freeShipping = false;
    if (deliveryChoice.method === 'antar') {
      var z = zonesList.filter(function (x) { return x.id === deliveryChoice.zoneId; })[0];
      if (z) zoneName = z.name;
      if (subtotal >= freeShipThreshold) { freeShipping = true; fee = 0; }
      else if (z) { fee = z.fee; }
    }
    return { subtotal: subtotal, voucherDiscount: voucherDiscount, tierDiscount: tierDiscount, tierPct: tierPct, tierName: tierName, tierWins: tierWins, appliedDiscount: appliedDiscount, deliveryFee: fee, zoneName: zoneName, freeShipping: freeShipping, total: subtotal - appliedDiscount + fee };
  }
  /* Total keranjang = subtotal (harga promo) − diskon voucher + ongkir.
     SAMA PERSIS dengan totals() di langkah bayar dan dengan hitungan
     server di POST /api/order. Bila subtotal >= ambang gratis ongkir,
     ongkir = Rp0 (lihat totals()). Jadi total laci = total bayar. */
  function cartTotals() { return totals(); }
  /* Zona antar: tanpa server, hanya ambil sendiri. */
  function fetchZones() {
    if (typeof fetch !== 'function') { zonesList = []; renderDelivery(); return Promise.resolve([]); }
    return fetch('/api/zones')
      .then(function (r) { if (!r.ok) throw new Error('zona-' + r.status); return r.json(); })
      .then(function (d) { zonesList = d.zones || []; renderDelivery(); return zonesList; })
      .catch(function () { zonesList = []; renderDelivery(); return []; });
  }
  /* Sinkronkan SEMUA kontrol pengiriman (laci + langkah bayar): tombol
     metode, kedua dropdown zona, dan kedua field zona selalu sama. */
  function syncDeliveryUI() {
    document.querySelectorAll('[data-delivery]').forEach(function (b) {
      b.classList.toggle('selected', b.getAttribute('data-delivery') === deliveryChoice.method);
    });
    var showZone = deliveryChoice.method === 'antar' && zonesList.length > 0;
    [$('zoneField'), $('cartZoneField')].forEach(function (f) { if (f) f.hidden = !showZone; });
    if (showZone) {
      if (!zonesList.some(function (z) { return z.id === deliveryChoice.zoneId; })) {
        deliveryChoice.zoneId = zonesList[0].id;
      }
      [$('zoneSelect'), $('cartZoneSelect')].forEach(function (sel) {
        if (sel) sel.value = deliveryChoice.zoneId;
      });
    }
    renderZoneEmptyMsg();
  }
  /* Pesan "belum ada zona antar" (Perbaikan 2, gelombang A): tampil di
     laci keranjang DAN langkah bayar begitu pengguna mengetuk "Diantar"
     padahal zonesList kosong. Hilang bila pengguna kembali ke Ambil
     Sendiri atau bila zona sudah tersedia. Tidak mengarang zona/ongkir. */
  var noZoneMsgShown = false;
  function renderZoneEmptyMsg() {
    var show = noZoneMsgShown && zonesList.length === 0;
    [$('cartZoneEmptyMsg'), $('zoneEmptyMsg')].forEach(function (el) {
      if (el) el.hidden = !show;
    });
  }
  function setDeliveryMethod(m) {
    if (m === 'antar' && !zonesList.length) {
      // Zona belum diatur: metode tetap Ambil Sendiri, tapi tunjukkan
      // pesan jelas di laci/langkah bayar (bukan diam / bukan nonaktif).
      noZoneMsgShown = true;
      renderZoneEmptyMsg();
      syncDeliveryUI();
      return false;
    }
    noZoneMsgShown = false;
    deliveryChoice.method = m;
    if (m === 'antar') {
      if (!deliveryChoice.zoneId) deliveryChoice.zoneId = zonesList[0].id;
    } else {
      deliveryChoice.zoneId = null;
    }
    syncDeliveryUI();
    renderCart();
    return true;
  }
  function renderDelivery() {
    // Zona belum ada: metode dipaksa Ambil Sendiri, tapi tombol Diantar
    // tetap bisa diketuk supaya pesan "belum ada zona" bisa muncul
    // (Perbaikan 2) — bukan dinonaktifkan diam-diam.
    if (!zonesList.length) {
      deliveryChoice = { method: 'ambil', zoneId: null };
      noZoneMsgShown = false;
      document.querySelectorAll('[data-delivery="antar"]').forEach(function (b) { b.disabled = false; });
    } else {
      noZoneMsgShown = false;
      document.querySelectorAll('[data-delivery="antar"]').forEach(function (b) { b.disabled = false; });
      [$('zoneSelect'), $('cartZoneSelect')].forEach(function (sel) {
        if (!sel) return;
        sel.innerHTML = zonesList.map(function (z) {
          return '<option value="' + z.id + '">' + escapeHtml(z.name) + ' (+' + fmt(z.fee) + ')</option>';
        }).join('');
      });
      syncDeliveryUI();
    }
    renderPay();
  }
  /* ---- ambang gratis ongkir dari server (pengaturan toko) ----
     Tanpa endpoint / tanpa server: pakai Rp50.000. Dipakai progress
     bar di laci DAN aturan gratis ongkir di totals() — begitu ambang
     dari server tiba, laci di-render ulang supaya fee ikut berubah. */
  var freeShipThreshold = 50000;
  function fetchShopSettings() {
    if (typeof fetch !== 'function') { applyShopSettings(null); renderShipProgress(); return Promise.resolve(null); }
    return fetch('/api/shop-settings')
      .then(function (r) { if (!r.ok) throw new Error('settings-' + r.status); return r.json(); })
      .then(function (d) {
        var t = d && Math.floor(Number(d.freeShippingThreshold));
        if (Number.isInteger(t) && t > 0) freeShipThreshold = t;
        applyShopSettings(d);
        renderShipProgress();
        renderCart();
        return d;
      })
      .catch(function () { applyShopSettings(null); renderShipProgress(); return null; });
  }
  /* ---- toko buka/tutup dari server (pengaturan toko + jadwal) ----
     Tanpa server / fetch gagal / efektif bukan false: toko dianggap
     BUKA (jangan kunci toko statis). Status efektif dari server
     (effectiveOpen/effectiveMessage, dari jadwal buka/tutup otomatis);
     fallback ke field manual open/openMessage untuk server lama.
     Saat tutup: spanduk tutup tampil (teks pesan efektif) dan semua
     tombol pesan nonaktif. Status hanya dibaca saat halaman dimuat. */
  var shopClosed = false;
  var shopClosedMessage = 'Tutup, buka lagi jam 07:00';
  function applyShopSettings(d) {
    var effOpen = (d && typeof d.effectiveOpen === 'boolean') ? d.effectiveOpen : (d ? d.open : undefined);
    shopClosed = !!(d && effOpen === false);
    var effMsg = (d && typeof d.effectiveMessage === 'string') ? d.effectiveMessage.trim() : '';
    var manualMsg = (d && typeof d.openMessage === 'string') ? d.openMessage.trim() : '';
    if (shopClosed) {
      shopClosedMessage = effMsg || manualMsg || 'Tutup, buka lagi jam 07:00';
    }
    applyShopClosed();
    /* Status buka kecil di hero: pesan dari endpoint bila ada
       (buka: 'Buka · tutup 20:00'; tutup: pesan dinamis). Tanpa pesan
       dari server, baris status disembunyikan. */
    var st = $('shopOpenStatus');
    if (st) {
      var statusMsg = effMsg || (shopClosed ? shopClosedMessage : '');
      st.textContent = statusMsg;
      st.hidden = !statusMsg;
    }
  }
  function applyShopClosed() {
    var banner = $('closedBanner');
    var text = $('closedBannerText');
    if (banner) banner.hidden = !shopClosed;
    if (text && shopClosed) text.textContent = shopClosedMessage;
    // Pesan Cepat (tautan WA): matikan seperti tautan Pesan di kartu.
    var waBtn = $('orderWaBtn');
    if (waBtn) {
      waBtn.classList.toggle('btn-disabled', shopClosed);
      if (shopClosed) waBtn.setAttribute('aria-disabled', 'true');
      else waBtn.removeAttribute('aria-disabled');
    }
    // Sinkronkan tombol kartu + checkout (ikut shopClosed di applyStock).
    applyStock();
  }
  /* ---- foto kue pengganti dari server (diunggah pemilik) ----
     Tanpa server / tanpa mapping / fetch gagal: foto default tetap.
     Dengan server, foto kartu diganti dengan URL pengganti (sudah
     termasuk cache-buster ?v=... dari server). Hanya foto kartu menu;
     foto hero dan tempat lain tidak diubah. */
  var cakePhotoMap = null;
  function fetchCakePhotos() {
    if (typeof fetch !== 'function') { cakePhotoMap = null; applyCakePhotos(); return Promise.resolve(null); }
    return fetch('/api/cake-photos')
      .then(function (r) { if (!r.ok) throw new Error('foto-' + r.status); return r.json(); })
      .then(function (d) {
        cakePhotoMap = (d && typeof d === 'object') ? d : {};
        applyCakePhotos();
        return cakePhotoMap;
      })
      .catch(function () { cakePhotoMap = null; applyCakePhotos(); return null; });
  }
  function applyCakePhotos() {
    Object.keys(MENU).forEach(function (id) {
      var addBtn = document.querySelector('[data-add="' + id + '"]');
      if (!addBtn) return;
      var card = addBtn.closest('article.card');
      if (!card) return;
      var img = card.querySelector('img');
      if (!img) return;
      var url = (cakePhotoMap && typeof cakePhotoMap[id] === 'string' && cakePhotoMap[id])
        ? cakePhotoMap[id] : MENU[id].img;
      if (img.getAttribute('src') !== url) img.setAttribute('src', url);
    });
  }
  function renderShipProgress() {
    var box = $('shipProgress');
    if (!box) return;
    if (cartCount(cart) === 0) { box.hidden = true; return; }
    /* C11: Ambil Sendiri ongkirnya sudah Rp0 — progress gratis ongkir
       disembunyikan supaya tidak menyuruh tambah belanja sia-sia. */
    if (deliveryChoice.method !== 'antar') { box.hidden = true; return; }
    var subtotal = cartTotals().subtotal;
    var text = $('shipProgressText'), fill = $('shipProgressFill');
    if (subtotal >= freeShipThreshold) {
      text.textContent = 'Selamat! Kamu dapat gratis ongkir';
      text.classList.add('done');
      fill.style.width = '100%';
    } else {
      text.textContent = 'Tambah ' + fmt(freeShipThreshold - subtotal) + ' lagi untuk gratis ongkir';
      text.classList.remove('done');
      fill.style.width = Math.min(100, Math.round(subtotal / freeShipThreshold * 100)) + '%';
    }
    box.hidden = false;
  }
  /* Ulasan pelanggan (maks 3, rating tertinggi lalu terbaru). */
  function fetchReviews() {
    var list = $('reviewList'), summary = $('reviewSummary'), empty = $('reviewEmpty');
    if (typeof fetch !== 'function') {
      summary.textContent = 'Ulasan hanya tampil saat toko dibuka lewat link demo.';
      return Promise.resolve(null);
    }
    return fetch('/api/reviews')
      .then(function (r) { if (!r.ok) throw new Error('ulasan-' + r.status); return r.json(); })
      .then(function (d) {
        var revs = (d.reviews || []).slice().sort(function (a, b) {
          return b.rating - a.rating || new Date(b.createdAt) - new Date(a.createdAt);
        }).slice(0, 3);
        if (d.average == null) {
          summary.textContent = 'Belum ada ulasan.';
        } else {
          summary.textContent = 'Rata-rata ' + String(d.average).replace('.', ',') + ' dari 5 bintang · ' + d.count + ' ulasan.';
        }
        empty.hidden = revs.length !== 0;
        list.innerHTML = revs.map(function (rv) {
          var stars = '★★★★★'.slice(0, rv.rating) + '☆☆☆☆☆'.slice(0, 5 - rv.rating);
          var when = new Date(rv.createdAt).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' });
          return '<div class="review-card"><span class="review-stars">' + stars + '</span>'
            /* A10: foto ulasan kini terkunci di balik waLast4 (server) —
               toko publik tidak punya waLast4 pengulas, jadi foto tidak
               lagi dirender di sini (kalau dirender, <img> akan 401 dan
               tampil rusak). Rating + komentar + nama tetap tampil. */
            + (rv.comment ? '<p>' + escapeHtml(rv.comment) + '</p>' : '<p><i>Tanpa komentar.</i></p>')
            + '<b>' + escapeHtml(rv.nama) + '</b> <small>· ' + when + '</small></div>';
        }).join('');
        observeReveals();
        return d;
      })
      .catch(function () { summary.textContent = 'Ulasan hanya tampil saat toko dibuka lewat link demo.'; return null; });
  }
  /* "Sering dibeli bersama": dari riwayat pesanan server (co-occurrence).
     Tanpa riwayat, strip disembunyikan — tanpa data palsu. */
  var relatedFor = null;
  function fetchRelated() {
    var strip = $('relatedStrip'), box = $('relatedItems');
    var ids = Object.keys(cart).filter(function (id) { return isMenuId(id) && cart[id] > 0; });
    if (!ids.length || typeof fetch !== 'function') {
      strip.hidden = true; box.innerHTML = ''; relatedFor = null;
      return Promise.resolve(null);
    }
    var first = ids[0];
    return fetch('/api/related?item=' + encodeURIComponent(first))
      .then(function (r) { if (!r.ok) throw new Error('related-' + r.status); return r.json(); })
      .then(function (d) {
        var rel = (d.related || []).slice(0, 3);
        if (!rel.length) { strip.hidden = true; box.innerHTML = ''; relatedFor = null; return d; }
        relatedFor = first;
        box.innerHTML = rel.map(function (it) {
          return '<div class="related-chip"><span>' + escapeHtml(it.name) + ' — ' + fmt(it.price) + '</span>'
            + '<button class="btn btn-caramel" type="button" data-related-add="' + it.id + '">Tambah</button></div>';
        }).join('');
        strip.hidden = false;
        return d;
      })
      .catch(function () { strip.hidden = true; box.innerHTML = ''; return null; });
  }
  function refreshRelated() {
    var ids = Object.keys(cart).filter(function (id) { return isMenuId(id) && cart[id] > 0; });
    if (!ids.length) {
      $('relatedStrip').hidden = true; $('relatedItems').innerHTML = ''; relatedFor = null;
      return;
    }
    if (relatedFor === ids[0] && !$('relatedStrip').hidden) return; // sudah tampil untuk kue ini
    fetchRelated();
  }
  $('relatedItems').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-related-add]');
    if (!btn) return;
    addToCart(btn.getAttribute('data-related-add'));
  });
  /* Pilihan pre-order (Hari ini / Besok). */
  function clearFulfilError() {
    var t = $('fulfilTodayBtn'), e = $('fulfilError');
    if (t) { t.classList.remove('field-error'); t.classList.remove('shake'); }
    if (e) { e.hidden = true; e.classList.remove('show'); }
  }
  /* "Hari ini" dipencet padahal sudah lewat 16:00: error seperti validasi
     nama — tombol bergoyang + bingkai merah + hint singkat.
     FIX-27 W-B (H2-S-01): isi teks dari orderCutoff DINAMIS (fix-22),
     bukan hardcode 16:00 di index.html — jam di pesan harus sama dengan
     cutoffNote di layar yang sama. */
  function flagFulfilLocked() {
    var t = $('fulfilTodayBtn'), e = $('fulfilError');
    if (!t) return;
    t.classList.add('field-error');
    t.classList.remove('shake');
    void t.offsetWidth; /* mulai ulang animasi goyang */
    t.classList.add('shake');
    if (e) { e.textContent = 'Sudah lewat ' + orderCutoff + ' — pilih Besok'; e.hidden = false; e.classList.add('show'); }
  }
  function selectFulfil(choice) {
    fulfilChoice = choice;
    document.querySelectorAll('[data-fulfil]').forEach(function (b) {
      b.classList.toggle('selected', b.getAttribute('data-fulfil') === choice);
    });
    clearFulfilError();
    updateProofLink();
  }
  document.querySelectorAll('[data-fulfil]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (btn.getAttribute('data-fulfil') === 'today' && isPastCutoff()) {
        flagFulfilLocked();
        return;
      }
      selectFulfil(btn.getAttribute('data-fulfil'));
    });
  });
  /* H22-CUTOFF: batas pesan hari ini dinamis dari server (GET
     /api/business-hours, field top-level cutoff "HH:MM"). Diambil saat
     halaman dimuat (pola fetchShopSettings) dan DISEGARKAN lagi
     berkala — H27-S-03: cache seumur halaman membuat toko menampilkan
     batas basi sesudah pemilik mengubah cutoff dari dashboard, jadi
     fetchOrderCutoff() dipanggil ulang tiap tick 60 dtk, tiap kali
     keranjang dibuka, dan saat tab kembali terlihat; gagal / tidak
     ada = fallback "16:00" supaya perilaku lama tetap jalan. */
  var orderCutoff = '16:00';
  var orderCutoffMinutes = 16 * 60;
  function parseCutoffHHMM(s) {
    if (typeof s !== 'string') return null;
    var m = /^(\d{2}):(\d{2})$/.exec(s.trim());
    if (!m) return null;
    var hh = parseInt(m[1], 10), mm = parseInt(m[2], 10);
    if (hh > 23 || mm > 59) return null;
    return hh * 60 + mm;
  }
  function fetchOrderCutoff() {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch('/api/business-hours')
      .then(function (r) { if (!r.ok) throw new Error('business-hours-' + r.status); return r.json(); })
      .then(function (d) {
        var c = d && typeof d.cutoff === 'string' ? d.cutoff : (d && d.status && typeof d.status.cutoff === 'string' ? d.status.cutoff : null);
        var mins = parseCutoffHHMM(c);
        if (mins != null) { orderCutoff = c.slice(0, 5); orderCutoffMinutes = mins; }
        updateCutoff();
        return orderCutoff;
      })
      /* H27-S-03: gagal fetch tetap render ulang dari cache — hitung
         mundur harus terus berdetak meski server sesaat tak terjangkau. */
      .catch(function () { updateCutoff(); return null; });
  }
  /* Batas pesan hari ini: sebelum batas tampilkan sisa waktu
     (ticking tiap menit); sudah lewat batas, otomatis pilih "Besok" dan
     pesanan jadi pre-order besok. Logika pre-order yang sudah ada tidak
     diubah — ini hanya set pilihan default + catatan. */
  var cutoffAutoDone = false;
  function wibMinutesNow() {
    try {
      var s = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
      var parts = s.split(':');
      var h = parseInt(parts[0], 10), m = parseInt(parts[1], 10);
      if (isNaN(h) || isNaN(m)) return null;
      return h * 60 + m;
    } catch (e) { return null; }
  }
  function isPastCutoff() {
    var mins = wibMinutesNow();
    return mins != null && mins >= orderCutoffMinutes; /* H22-CUTOFF */
  }
  function updateCutoff() {
    var note = $('cutoffNote');
    if (!note) return;
    var mins = wibMinutesNow();
    if (mins == null) { note.hidden = true; return; }
    var CUTOFF = orderCutoffMinutes; /* H22-CUTOFF: dinamis dari server */
    var todayBtn = $('fulfilTodayBtn');
    if (mins < CUTOFF) {
      if (todayBtn) { todayBtn.classList.remove('locked'); todayBtn.removeAttribute('aria-disabled'); }
      clearFulfilError();
      var left = CUTOFF - mins;
      var h = Math.floor(left / 60), m = left % 60;
      note.textContent = 'Pesan sebelum ' + orderCutoff + ' WIB untuk kirim hari ini — sisa ' + h + ' jam ' + m + ' menit';
      note.hidden = false;
    } else {
      if (todayBtn) { todayBtn.classList.add('locked'); todayBtn.setAttribute('aria-disabled', 'true'); }
      note.textContent = 'Sudah lewat ' + orderCutoff + ' — pesananmu jadi pre-order besok';
      note.hidden = false;
      if (!cutoffAutoDone) { cutoffAutoDone = true; selectFulfil('tomorrow'); }
    }
  }
  /* Redeem Voucher: HANYA di kotak keranjang (langkah bayar tidak lagi
     punya input voucher — voucher yang sudah di-redeem dari keranjang
     tetap terlihat potongannya di Rincian). Cek ke server
     (POST /api/vouchers/check) — hanya mengecek, pemakaian baru berkurang
     saat pesanan dibuat. Kode tidak valid -> hint merah dengan alasan dari
     server (tidak ditemukan / tidak aktif / habis dipakai / kedaluwarsa). */
  function showVoucherError(msg) {
    var cartErr = $('cartVoucherError');
    cartErr.textContent = msg;
    cartErr.hidden = false;
  }
  /* H5-C-03: pengunci klik ganda — redeemVoucher mengunci #cartRedeemBtn
     selama request (klik ke-2, termasuk Enter, kembali tanpa POST). */
  var redeemInFlight = false;
  /* W-D (fix-11): nomor WA member yang login untuk POST
     /api/vouchers/check — server (fix H10-B-03) menegakkan forWa: cek
     tanpa waNumber ditolak untuk voucher ber-forWa (POIN-/SETIA-).
     Sumber yang sama dengan prefill checkout (prefillFromAccount):
     currentAccount.wa dari sesi login (/api/account/me via
     accountFromApi). Tamu (belum login) -> null -> body tetap {code}
     saja seperti sebelumnya; server menanganinya (voucher tanpa forWa
     tetap valid, voucher ber-forWa ditolak dengan benar). */
  function voucherCheckWa() {
    if (!isMemberLoggedIn()) return null;
    var wa = currentAccount && currentAccount.wa;
    return wa ? String(wa) : null;
  }
  function redeemVoucher(code) {
    code = String(code || '').trim().toUpperCase();
    var inputEl = $('cartVoucherInput');
    $('cartVoucherError').hidden = true;
    voucherRemovedHint = null; // H12-C-01: penukaran baru menghapus hint lama
    clearFlag(inputEl);
    if (!code) { cancelVoucher(); return Promise.resolve(null); }
    if (typeof fetch !== 'function') {
      showVoucherError('Cek voucher butuh server demo.');
      return Promise.resolve(null);
    }
    if (redeemInFlight) return Promise.resolve(null);
    redeemInFlight = true;
    var redeemBtn = $('cartRedeemBtn');
    if (redeemBtn) redeemBtn.disabled = true;
    /* W-D (fix-11): sertakan waNumber member yang login supaya voucher
       ber-forWa miliknya lolos cek (tanpa ini server menolak dengan
       "Voucher ini khusus untuk nomor WA lain."). */
    var redeemCheckBody = { code: code };
    var redeemCheckWa = voucherCheckWa();
    if (redeemCheckWa) redeemCheckBody.waNumber = redeemCheckWa;
    return fetch('/api/vouchers/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(redeemCheckBody)
    })
      /* H5-C-02: cek r.ok seperti validateStoredVoucher — tanpa cek ini
         500 dibaca "Kode voucher tidak berlaku" dan voucher tersimpan
         ikut terhapus. Bila ditolak, lempar ke .catch: jangan ubah
         appliedVoucher/storage, tampilkan pesan gagal server. */
      .then(function (r) {
        if (!r.ok) throw new Error('voucher-check-' + r.status);
        return r.json();
      })
      .then(function (d) {
        redeemInFlight = false;
        if (redeemBtn) redeemBtn.disabled = false;
        if (!d.valid) {
          /* H12-C-01: simpan hint sebagai state juga di jalur redeem —
             render berikutnya (mis. load harga/stok) tidak boleh
             menyembunyikannya diam-diam, sama seperti jalur boot. */
          voucherRemovedHint = 'Voucher ' + code + ' tidak berlaku lagi' + (d.reason ? ' (' + d.reason + ')' : '') + ' — voucher dihapus dari keranjang';
          appliedVoucher = null; voucherUnverified = false; saveVoucher();
          syncVoucherUI();
          renderCart(); renderPay();
          /* Pesan error ditampilkan SETELAH render — renderPay memanggil
             syncVoucherUI yang menyembunyikan pesan error, jadi kalau
             pesannya dipasang sebelum render, pesannya langsung hilang.
             H12-C-01: tampilkan teks yang sama dengan voucherRemovedHint
             supaya render berikutnya tidak mengganti pesannya. */
          showVoucherError(voucherRemovedHint);
          inputEl.classList.add('field-error');
          return null;
        }
        appliedVoucher = { code: d.code, discountPct: d.discountPct };
        voucherUnverified = false;
        saveVoucher();
        syncVoucherUI();
        renderCart(); renderPay();
        return appliedVoucher;
      })
      .catch(function () {
        redeemInFlight = false;
        if (redeemBtn) redeemBtn.disabled = false;
        showVoucherError('Cek voucher butuh server demo.');
        return null;
      });
  }
  /* Lepas voucher (tombol "✕ Batalkan" di keranjang). */
  function cancelVoucher() {
    appliedVoucher = null; voucherUnverified = false; voucherRemovedHint = null; saveVoucher();
    $('cartVoucherInput').value = '';
    syncVoucherUI();
    renderCart(); renderPay();
  }
  /* B11: voucher tersimpan di localStorage divalidasi ULANG ke server
     setiap halaman dimuat — voucher yang sudah nonaktif / habis dipakai /
     kedaluwarsa sejak terakhir dibuka dihapus supaya tidak memberi
     diskon palsu (dan supaya pesanan tidak ditolak server diam-diam
     setelah uang ditransfer).
     R3-13/R3-46: bila validasi GAGAL karena jaringan (fetch reject /
     429 / respons bukan OK), voucher TIDAK dihitung diskonnya sampai
     cek berhasil — tampilkan peringatan "Voucher belum terverifikasi"
     dan jangan hapus voucher dari storage (bisa dicek ulang saat load
     berikutnya). Voucher yang terverifikasi valid tetap dipakai. */
  function validateStoredVoucher() {
    if (!appliedVoucher || typeof fetch !== 'function') return Promise.resolve(appliedVoucher);
    /* W-D (fix-11): sertakan waNumber member yang login — sama seperti
       redeemVoucher — supaya voucher ber-forWa miliknya tidak terhapus
       saat validasi ulang di load. */
    var storedCheckBody = { code: appliedVoucher.code };
    var storedCheckWa = voucherCheckWa();
    if (storedCheckWa) storedCheckBody.waNumber = storedCheckWa;
    return fetch('/api/vouchers/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(storedCheckBody)
    })
      .then(function (r) {
        if (!r.ok) throw new Error('voucher-check-' + r.status);
        return r.json();
      })
      .then(function (d) {
        if (!d || !d.valid) {
          var removedCode = appliedVoucher.code;
          /* H12-C-01: simpan hint SEBELUM syncVoucherUI/render supaya
             tidak di-hidden render berikutnya (lihat voucherRemovedHint);
             showVoucherError sesudah render tetap dipanggil seperti
             pola .catch / redeemVoucher. Sebelumnya voucher hilang
             diam-diam tanpa penjelasan. */
          voucherRemovedHint = 'Voucher ' + removedCode + ' tidak berlaku lagi' + (d && d.reason ? ' (' + d.reason + ')' : '') + ' — voucher dihapus dari keranjang';
          appliedVoucher = null; voucherUnverified = false; saveVoucher();
          syncVoucherUI();
          renderCart(); renderPay();
          showVoucherError(voucherRemovedHint);
          return null;
        }
        voucherRemovedHint = null;
        voucherUnverified = false;
        var pct = Math.floor(Number(d.discountPct));
        if (pct >= 5 && pct <= 50 && pct !== appliedVoucher.discountPct) {
          appliedVoucher.discountPct = pct; saveVoucher();
          renderCart(); renderPay();
        }
        return appliedVoucher;
      })
      .catch(function () {
        /* Cek gagal (jaringan/429/offline): JANGAN hitung diskonnya.
           appliedVoucher dikosongkan di memori saja — storage tetap
           menyimpan kode supaya load berikutnya bisa memverifikasi
           ulang; getVoucher() ikut mengembalikan null sehingga hook
           tidak mengirim kode yang belum terverifikasi. */
        voucherUnverified = true;
        voucherRemovedHint = null; // H12-C-01: cek gagal ≠ voucher tak berlaku
        appliedVoucher = null;
        syncVoucherUI();
        renderCart(); renderPay();
        /* Pesan dipasang SETELAH render — syncVoucherUI menyembunyikan
           pesan error, jadi kalau dipasang sebelum render, pesannya
           langsung hilang (pola yang sama seperti redeemVoucher). */
        showVoucherError('Voucher belum terverifikasi — diskon tidak diterapkan sampai terverifikasi');
        return null;
      });
  }
  /* Sinkronkan tampilan voucher di keranjang dari state: kalau sudah aktif,
     keranjang menampilkan konfirmasi hijau + tombol batalkan (bukan input
     lagi). Rincian di langkah bayar menampilkan potongannya lewat
     renderPay (breakVoucherRow). */
  function syncVoucherUI() {
    var cartRow = $('cartRedeemRow'), cartActive = $('cartVoucherActive');
    if (cartRow && cartActive) {
      cartRow.hidden = !!appliedVoucher;
      cartActive.hidden = !appliedVoucher;
      if (appliedVoucher) {
        $('cartVoucherCode').textContent = appliedVoucher.code;
        $('cartVoucherPct').textContent = appliedVoucher.discountPct;
      }
      /* H12-C-01: hint voucher yang dihapus karena tidak berlaku lagi
         JANGAN disembunyikan render berikutnya (pola yang sama seperti
         voucherUnverified di atas) — tampil terus sampai pengguna
         menukar voucher baru / membatalkan / voucher kembali valid. */
      if (voucherRemovedHint) {
        $('cartVoucherError').textContent = voucherRemovedHint;
        $('cartVoucherError').hidden = false;
      } else if (typeof voucherUnverified !== 'undefined' && voucherUnverified) {
        $('cartVoucherError').textContent = 'Voucher belum terverifikasi — diskon tidak diterapkan sampai terverifikasi';
        $('cartVoucherError').hidden = false;
      } else {
        $('cartVoucherError').hidden = true;
      }
    }
  }
  $('cartRedeemBtn').addEventListener('click', function () {
    redeemVoucher($('cartVoucherInput').value);
  });
  $('cartVoucherCancel').addEventListener('click', cancelVoucher);
  /* Enter di kolom kode = Redeem, supaya tidak perlu menekan tombol. */
  $('cartVoucherInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); redeemVoucher($('cartVoucherInput').value); }
  });
  /* Pengiriman: ambil sendiri (gratis) atau diantar ke zona yang sudah dibuat.
     Kontrolnya ada dua (laci + langkah bayar) — keduanya memanggil
     setDeliveryMethod yang sama supaya selalu sinkron. */
  document.querySelectorAll('[data-delivery]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      setDeliveryMethod(btn.getAttribute('data-delivery'));
    });
  });
  [$('zoneSelect'), $('cartZoneSelect')].forEach(function (sel) {
    if (!sel) return;
    sel.addEventListener('change', function () {
      deliveryChoice.zoneId = sel.value;
      syncDeliveryUI();
      renderCart();
    });
  });
  /* Ulasan: bintang + komentar, satu ulasan per pesanan. */
  var trackedOrderId = null, reviewRating = 0;
  function paintStars(n) {
    document.querySelectorAll('#reviewStars [data-star]').forEach(function (b) {
      b.classList.toggle('on', Number(b.getAttribute('data-star')) <= n);
    });
  }
  $('reviewStars').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-star]');
    if (!btn) return;
    reviewRating = Number(btn.getAttribute('data-star'));
    paintStars(reviewRating);
  });
  /* Foto ulasan: pola downscale yang SAMA seperti foto bukti transfer
     (createImageBitmap -> fallback Image -> fallback FileReader, sisi
     terpanjang <=1280px, JPEG 0.82, batas 12 MB). Dikirim sebagai field
     photo (dataUrl) dalam POST /api/review. */
  var reviewPhotoDataUrl = null;
  function setReviewPhoto(dataUrl) {
    reviewPhotoDataUrl = dataUrl || null;
    var prev = $('reviewPhotoPreview');
    if (!prev) return;
    if (reviewPhotoDataUrl) {
      $('reviewPhotoPreviewImg').src = reviewPhotoDataUrl;
      prev.hidden = false;
    } else {
      prev.hidden = true;
      $('reviewPhotoPreviewImg').removeAttribute('src');
    }
  }
  function downscaleFile(file, onOk, onFail) {
    function drawToDataUrl(source, sw, sh) {
      var maxSide = 1280;
      var scale = Math.min(1, maxSide / Math.max(sw, sh));
      var cw = Math.max(1, Math.round(sw * scale));
      var ch = Math.max(1, Math.round(sh * scale));
      var canvas = document.createElement('canvas');
      canvas.width = cw; canvas.height = ch;
      canvas.getContext('2d').drawImage(source, 0, 0, cw, ch);
      return canvas.toDataURL('image/jpeg', 0.82);
    }
    function readWithFileReader() {
      var reader = new FileReader();
      reader.onload = function () { onOk(String(reader.result || '')); };
      reader.onerror = onFail;
      try { reader.readAsDataURL(file); } catch (e) { onFail(); }
    }
    function readWithImage() {
      var url;
      try { url = URL.createObjectURL(file); } catch (e) { readWithFileReader(); return; }
      var img = new Image();
      img.onload = function () {
        try { URL.revokeObjectURL(url); } catch (e) {}
        try { onOk(drawToDataUrl(img, img.naturalWidth || img.width, img.naturalHeight || img.height)); }
        catch (e) { readWithFileReader(); }
      };
      img.onerror = function () {
        try { URL.revokeObjectURL(url); } catch (e) {}
        readWithFileReader();
      };
      img.src = url;
    }
    if (window.createImageBitmap) {
      var bmpPromise = null;
      try { bmpPromise = window.createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { bmpPromise = null; }
      if (bmpPromise && bmpPromise.then) {
        bmpPromise.then(function (bmp) {
          try {
            onOk(drawToDataUrl(bmp, bmp.width, bmp.height));
            if (bmp.close) bmp.close();
          } catch (e) { readWithImage(); }
        }, function () { readWithImage(); });
        return;
      }
    }
    readWithImage();
  }
  $('reviewPhotoInput').addEventListener('change', function () {
    var file = $('reviewPhotoInput').files && $('reviewPhotoInput').files[0];
    if (!file) { setReviewPhoto(null); return; }
    if (file.type && file.type.indexOf('image/') !== 0) {
      toast('File harus berupa foto (JPG/PNG/WebP)', true);
      $('reviewPhotoInput').value = '';
      setReviewPhoto(null);
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      toast('Foto terlalu besar, maks 12 MB', true);
      $('reviewPhotoInput').value = '';
      setReviewPhoto(null);
      return;
    }
    downscaleFile(file, setReviewPhoto, function () {
      toast('Foto tidak bisa dibaca — coba pilih foto lain yang tersimpan di HP', true);
      setReviewPhoto(null);
    });
  });
  $('reviewPhotoRemoveBtn').addEventListener('click', function () {
    $('reviewPhotoInput').value = '';
    setReviewPhoto(null);
  });
  $('reviewSubmitBtn').addEventListener('click', function () {
    var btn = $('reviewSubmitBtn');
    var msg = $('reviewMsg');
    if (!trackedOrderId) return;
    if (!reviewRating || reviewRating < 1 || reviewRating > 5) {
      msg.textContent = 'Pilih dulu bintangnya (1–5).';
      msg.hidden = false;
      return;
    }
    if (typeof fetch !== 'function') {
      msg.textContent = 'Ulasan butuh server demo.';
      msg.hidden = false;
      return;
    }
    /* H5-C-03: kunci selama request (pola H4-C-09) — klik ganda = 2×
       POST review; yang ke-2 ditolak 409 server. */
    if (btn.disabled) return;
    btn.disabled = true;
    fetch('/api/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      /* R2-22: kirim 4 digit terakhir WA yang diketik saat melacak —
         server menolak ulasan bila tidak cocok dengan WA pesanan. */
      body: JSON.stringify({ orderId: trackedOrderId, rating: reviewRating, comment: $('reviewComment').value, photo: reviewPhotoDataUrl, waLast4: trackedWaLast4 })
    })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (res) {
        btn.disabled = false;
        if (res.status === 201) {
          $('reviewForm').hidden = true;
          $('reviewDone').hidden = false;
          $('reviewPhotoInput').value = '';
          setReviewPhoto(null);
          fetchReviews();
        } else {
          msg.textContent = (res.d && res.d.error) || 'Ulasan gagal dikirim.';
          msg.hidden = false;
        }
      })
      .catch(function () {
        btn.disabled = false;
        msg.textContent = 'Ulasan butuh server demo.';
        msg.hidden = false;
      });
  });

  function addToCart(id) {
    if (shopClosed) return;
    /* C7 (ronde 5): guard lama `!MENU[id]` lolos untuk kunci prototipe
       ("constructor" truthy) dan menampilkan toast salah — pakai
       isMenuId seperti jalur keranjang lainnya (C3 ronde 4). */
    if (!isMenuId(id)) return;
    var s = stockOf(id);
    if (s != null && s <= 0) { toast('Stok ' + MENU[id].name + ' habis', true); return; }
    if (s != null && (cart[id] || 0) + 1 > s) { toast('Stok ' + MENU[id].name + ' tinggal ' + s + ' box', true); return; }
    cart[id] = Math.min(99, (cart[id] || 0) + 1);
    save(); renderCart();
    toast(MENU[id].name + ' ditambahkan ke keranjang');
  }
  function setQty(id, qty) {
    /* C7 (ronde 5): sama seperti addToCart — guard isMenuId. */
    if (!isMenuId(id)) return;
    if (qty <= 0) delete cart[id];
    else cart[id] = Math.min(maxQty(id), qty);
    save(); renderCart();
  }

  function openDrawer() {
    if (drawerEl._hideTimer) { clearTimeout(drawerEl._hideTimer); drawerEl._hideTimer = null; }
    drawerEl.hidden = false;
    void drawerEl.offsetWidth; /* paksa reflow supaya transisi geser jalan dari posisi tertutup */
    showView('cart');
    // Zona antar diambil ulang setiap kali keranjang dibuka, supaya zona
    // yang baru ditambah pemilik di dashboard langsung terlihat — tanpa
    // perlu refresh halaman (sebelumnya zona hanya diambil sekali saat
    // halaman dimuat, jadi tombol "Diantar" tetap terkunci).
    fetchZones();
    /* H27-S-03: batas pesan ikut disegarkan tiap kali keranjang dibuka —
       pemilik bisa mengubah cutoff kapan saja dari dashboard, dan
       pilihan "Hari ini" di drawer harus memakai batas terbaru. */
    fetchOrderCutoff();
    drawerEl.classList.add('open');
    overlayEl.hidden = false;
  }
  function closeDrawer() {
    drawerEl.classList.remove('open');
    overlayEl.hidden = true;
    /* sesudah animasi geser selesai, sembunyikan penuh dari tata letak —
       laci tertutup tidak menyisakan kontrol yang menggantung di luar layar */
    if (drawerEl._hideTimer) clearTimeout(drawerEl._hideTimer);
    drawerEl._hideTimer = setTimeout(function () {
      if (!drawerEl.classList.contains('open')) drawerEl.hidden = true;
    }, 320);
  }

  /* tombol "+ Keranjang" di tiap kartu */
  document.querySelectorAll('[data-add]').forEach(function (btn) {
    btn.addEventListener('click', function () { addToCart(btn.getAttribute('data-add')); });
  });

  /* Bagikan kue via WhatsApp: tiap kartu punya tombol "Bagikan" kecil.
     Di HP pakai share sheet bawaan (navigator.share); kalau tidak ada,
     buka wa.me dengan teks nama + harga TERBARU + link halaman ini.
     Link memakai URL halaman saat ini (tanpa query/hash) — tidak ada
     URL toko yang di-hardcode, karena alamatnya bisa berubah. */
  function shareUrl() {
    return window.location.href.split('#')[0].split('?')[0];
  }
  function shareText(id) {
    return 'Coba ' + MENU[id].name + ' (' + MENU[id].isi + ') dari Kedai Kue Nia — '
      + fmt(priceOf(id)) + ' per box. Pesan di sini: ' + shareUrl();
  }
  $('menuGrid').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-share]');
    if (!btn) return;
    var id = btn.getAttribute('data-share');
    /* C7 (ronde 5, tambahan): guard yang sama — kunci prototipe
       ("constructor") lolos `MENU[id]` dan menghasilkan teks bagikan
       berisi "Object"/"RpNaN". */
    if (!isMenuId(id)) return;
    var text = shareText(id);
    if (navigator.share) {
      navigator.share({ title: 'Kedai Kue Nia', text: text, url: shareUrl() })
        .catch(function () { /* batal / gagal: diam saja, jangan paksa buka WA */ });
    } else {
      window.open(waLink(text), '_blank');
    }
  });

  /* tombol jumlah & hapus di dalam keranjang (event delegation) */
  cartItemsEl.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    var id = btn.getAttribute('data-id'), action = btn.getAttribute('data-action');
    if (action === 'inc') setQty(id, (cart[id] || 0) + 1);
    else if (action === 'dec') setQty(id, (cart[id] || 0) - 1);
    else if (action === 'remove') { delete cart[id]; save(); renderCart(); }
  });

  /* buka/tutup keranjang */
  $('cartToggle').addEventListener('click', openDrawer);
  $('stickyCartBtn').addEventListener('click', openDrawer);
  $('cartClose').addEventListener('click', closeDrawer);
  overlayEl.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });

  /* validasi bidang wajib (nama): kosong -> tidak bisa lanjut, bidangnya
     bergoyang + bingkai merah + pesan; begitu mulai mengetik, tandanya hilang */
  function flagEmpty(input) {
    input.classList.add('field-error');
    input.classList.remove('shake');
    void input.offsetWidth; /* mulai ulang animasi goyang */
    input.classList.add('shake');
    input.focus();
  }
  function clearFlag(input) { input.classList.remove('field-error'); input.classList.remove('shake'); }
  function requireName(input) {
    if ((input.value || '').trim()) { clearFlag(input); return true; }
    flagEmpty(input);
    return false;
  }

  /* ---- data konfirmasi pembayaran: nama pengirim + nomor WhatsApp ----
     Nama pengirim wajib isi (pola sama seperti nama pelanggan). Nomor WA
     wajib isi dan harus valid: hanya angka (spasi/dash dihapus dulu),
     diawali 08 atau 62, panjang 10–14 digit. Tidak valid -> goyang +
     bingkai merah + pesan, sama seperti validasi nama.
     Normalisasi (gelombang 5): semua nomor disimpan dalam format 62 —
     "08..." -> "62...", "+62..." -> "62...", "62..." tetap — supaya akun
     yang didaftar dengan 08 bisa dicek dengan 62 (dan sebaliknya).
     Logika yang sama dengan normalizeWaNumber di server.js. */
  function normalizeWa(v) {
    var d = String(v || '').replace(/[\s\-().]/g, '').replace(/^\+/, '');
    if (d.indexOf('08') === 0) return '62' + d.slice(1);
    return d;
  }
  function validWa(v) {
    var d = normalizeWa(v);
    if (!/^\d+$/.test(d)) return false;
    if (d.length < 10 || d.length > 14) return false;
    return d.indexOf('08') === 0 || d.indexOf('62') === 0;
  }
  function requireSender(input) {
    if ((input.value || '').trim()) { clearFlag(input); return true; }
    flagEmpty(input);
    return false;
  }
  function requireWa(input) {
    if (validWa(input.value)) { clearFlag(input); return true; }
    flagEmpty(input);
    return false;
  }
  /* Nama pengirim diisi awal dari nama pelanggan (masih bisa diubah).
     Sekali pelanggan mengetik sendiri di kolom pengirim, tidak ditimpa lagi. */
  function syncSenderFromName() {
    var sender = $('paySender');
    if (!sender || (sender.value || '').trim()) return;
    var nama = ($('cartNama').value || '').trim();
    if (nama) sender.value = nama;
  }

  /* ---- foto bukti transfer (wajib sebelum kirim ke WhatsApp) ----
     Dipilih di langkah pembayaran; dibaca jadi data URL untuk pratinjau
     dan untuk hook agen (window.__niaProof) yang mengirimkannya ke server
     demo bersama pesanan. Tanpa server (situs statis), foto hanya dipakai
     untuk validasi di sini — pelanggan tetap melampirkan manual di WA. */
  var proofDataUrl = null;
  var proofInput = $('proofInput'), proofPreview = $('proofPreview'),
      proofPreviewImg = $('proofPreviewImg'), proofDone = $('proofPreviewDone'),
      proofDoneImg = $('proofPreviewDoneImg');
  function setProof(dataUrl) {
    proofDataUrl = dataUrl || null;
    try { window.__niaProof = proofDataUrl ? { dataUrl: proofDataUrl } : null; } catch (e) {}
    if (proofDataUrl) {
      /* C5: bukti sudah diunggah ulang — sembunyikan pengingat draf. */
      var dn = $('draftNotice');
      if (dn) dn.hidden = true;
      proofPreviewImg.src = proofDataUrl;
      proofPreview.hidden = false;
      if (proofDoneImg) proofDoneImg.src = proofDataUrl;
      clearFlag(proofInput);
    } else {
      proofPreview.hidden = true;
      proofPreviewImg.removeAttribute('src');
      if (proofDoneImg) proofDoneImg.removeAttribute('src');
    }
  }
  function requireProof() {
    if (proofDataUrl) { clearFlag(proofInput); return true; }
    flagEmpty(proofInput);
    return false;
  }
  proofInput.addEventListener('change', function () {
    var file = proofInput.files && proofInput.files[0];
    if (!file) { setProof(null); return; }
    if (file.type && file.type.indexOf('image/') !== 0) {
      toast('File harus berupa foto (JPG/PNG/WebP)', true);
      proofInput.value = '';
      setProof(null);
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      toast('Foto terlalu besar, maks 12 MB', true);
      proofInput.value = '';
      setProof(null);
      return;
    }
    /* Foto HP dibaca mentah-mentah (FileReader) sering gagal di webview
       HP — file besar + memori. Jadi perkecil dulu lewat canvas
       (maks 1280px, JPEG 0.82): kecil, ringan, dan pasti terbaca.
       createImageBitmap dipakai kalau ada supaya orientasi foto HP
       tidak miring; kalau semua jalur gagal, baru beri tahu user. */
    function drawToDataUrl(source, sw, sh) {
      var maxSide = 1280;
      var scale = Math.min(1, maxSide / Math.max(sw, sh));
      var cw = Math.max(1, Math.round(sw * scale));
      var ch = Math.max(1, Math.round(sh * scale));
      var canvas = document.createElement('canvas');
      canvas.width = cw; canvas.height = ch;
      canvas.getContext('2d').drawImage(source, 0, 0, cw, ch);
      return canvas.toDataURL('image/jpeg', 0.82);
    }
    function fail() {
      toast('Foto tidak bisa dibaca — coba pilih foto lain yang tersimpan di HP', true);
      setProof(null);
    }
    function readWithFileReader() {
      var reader = new FileReader();
      reader.onload = function () { setProof(String(reader.result || '')); };
      reader.onerror = fail;
      try { reader.readAsDataURL(file); } catch (e) { fail(); }
    }
    function readWithImage() {
      var url;
      try { url = URL.createObjectURL(file); } catch (e) { readWithFileReader(); return; }
      var img = new Image();
      img.onload = function () {
        try { URL.revokeObjectURL(url); } catch (e) {}
        try { setProof(drawToDataUrl(img, img.naturalWidth || img.width, img.naturalHeight || img.height)); }
        catch (e) { readWithFileReader(); }
      };
      img.onerror = function () {
        try { URL.revokeObjectURL(url); } catch (e) {}
        readWithFileReader();
      };
      img.src = url;
    }
    if (window.createImageBitmap) {
      var bmpPromise = null;
      try { bmpPromise = window.createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { bmpPromise = null; }
      if (bmpPromise && bmpPromise.then) {
        bmpPromise.then(function (bmp) {
          try {
            setProof(drawToDataUrl(bmp, bmp.width, bmp.height));
            if (bmp.close) bmp.close();
          } catch (e) { readWithImage(); }
        }, function () { readWithImage(); });
        return;
      }
    }
    readWithImage();
  });
  $('proofChangeBtn').addEventListener('click', function () { proofInput.click(); });

  /* ---- C5 (ronde 4): draf checkout tersimpan di localStorage ----
     HP tidur / reload di tengah checkout tidak lagi menghapus nama,
     catatan, pengirim, WA, metode bayar, cara terima, dan pilihan
     hari. Disimpan tiap kali tautan bukti diperbarui (updateProofLink
     dipanggil di semua perubahan itu) — tapi HANYA sesudah pemulihan
     saat load selesai (flag checkoutDraftReady), supaya penyimpanan
     kosong saat boot tidak menimpa draf lama. Bukti foto TIDAK
     disimpan (file tidak bisa dipulihkan dari storage + berisi data
     pribadi + bisa melebihi kuota) — pelanggan diberi tahu jelas
     lewat #draftNotice bahwa bukti harus diunggah ulang. */
  var checkoutDraftReady = false;
  /* BH17-B-08: draf metode saldo yang ditunda karena sesi member
     belum pulih saat boot (ada token tapi /api/account/me belum
     kembali dan akun tidak tercache). Selama true, restoreCheckoutDraft
     belum boleh menandai draf siap disimpan — lihat restore di bawah. */
  var checkoutDraftSaldoPending = false;
  var CHECKOUT_DRAFT_KEY = 'nia-checkout-draft';
  function saveCheckoutDraft() {
    if (!checkoutDraftReady) return;
    try {
      /* BH18-B08-V1: QRIS fallback (bukan pilihan manual) tidak boleh
         menghapus niat saldo yang tersimpan: bila metode saat ini qris
         hanya karena sesi belum/tidak pulih dan pengguna tidak pernah
         mengklik metode, simpan kembali metode draf lama ('saldo').
         Pilihan manual (payMethodManual) selalu menang — klik QRIS
         eksplisit TETAP tersimpan sebagai qris (B08-V3). Aturan ini
         juga yang membuat observasi W3-V2c ("draf tetap saldo sesudah
         401") bertahan walau pengguna mengetik sesudah finalisasi. */
      var metode = payMethod;
      if (metode === 'qris' && !payMethodManual) {
        var prev = getCheckoutDraft();
        if (prev && prev.metode === 'saldo') metode = 'saldo';
      }
      localStorage.setItem(CHECKOUT_DRAFT_KEY, JSON.stringify({
        nama: ($('cartNama').value || ''),
        catatan: ($('cartNotes').value || ''),
        pengirim: ($('paySender').value || ''),
        wa: ($('payWa').value || ''),
        metode: metode,
        caraTerima: deliveryChoice.method,
        zoneId: deliveryChoice.zoneId,
        fulfil: fulfilChoice
      }));
    } catch (e) {}
  }
  function clearCheckoutDraft() {
    try { localStorage.removeItem(CHECKOUT_DRAFT_KEY); } catch (e) {}
    var dn = $('draftNotice');
    if (dn) dn.hidden = true;
  }
  function getCheckoutDraft() {
    try { return JSON.parse(localStorage.getItem(CHECKOUT_DRAFT_KEY) || 'null'); } catch (e) { return null; }
  }
  function restoreCheckoutDraft(saldoOnly) {
    var draft = getCheckoutDraft();
    if (saldoOnly) {
      /* BH17-B-08 (mode saldo-only, dipanggil dari applySessionLogin
         sesudah sesi pulih): hanya pulihkan metode saldo yang ditunda
         saat boot — JANGAN tulis ulang nama/catatan/dll (pelanggan
         mungkin sudah mengetik di antaranya). Bila pelanggan sudah
         memilih metode lain sendiri (dana), hormati pilihannya. */
      checkoutDraftSaldoPending = false;
      checkoutDraftReady = true;
      /* BH18-B08-V3: hormati pilihan manual pengguna — klik tombol
         metode apa pun (termasuk QRIS, yang tak terbedakan dari default
         tanpa flag) mengalahkan draf saldo. Flag dikonsumsi di sini. */
      var manualChoice = payMethodManual;
      if (!draft || draft.metode !== 'saldo' || !isMemberLoggedIn() || payMethod === 'dana' || manualChoice) {
        if (manualChoice) updateProofLink(); /* flag masih true — save menulis pilihan manual */
        payMethodManual = false;
        return false;
      }
      payMethodManual = false;
      payMethod = 'saldo';
      document.querySelectorAll('[data-method]').forEach(function (b) {
        b.classList.toggle('selected', b.getAttribute('data-method') === payMethod);
      });
      $('payQris').hidden = payMethod !== 'qris';
      $('payDana').hidden = payMethod !== 'dana';
      syncSaldoPayUI();
      updateProofLink(); /* saveCheckoutDraft kini jalan — draf tersimpan tetap metode saldo */
      return true;
    }
    /* BH17-B-08: draf metode saldo + sesi masih menggantung (ada token
       tapi /api/account/me belum kembali dan akun tidak tercache) —
       TUNDA checkoutDraftReady sampai sesi final. Selama ditunda,
       saveCheckoutDraft() tidak jalan, jadi draf tersimpan TIDAK
       tertimpa menjadi metode:"qris" hanya karena akun belum ke-load.
       Metode saldo dipulihkan belakangan oleh applySessionLogin().
       Draf 'saldo_partial' lama TIDAK ditunda di sini: fitur itu
       memang sudah dihapus (2026-12-01, user: "ribet") — diabaikan
       kapan pun, bukan karena sesi belum pulih. */
    var deferSaldo = !!(draft && draft.metode === 'saldo' && !isMemberLoggedIn() && getSessionToken());
    checkoutDraftSaldoPending = deferSaldo;
    checkoutDraftReady = !deferSaldo;
    if (!draft || typeof draft !== 'object') return false;
    var hasAny = !!(draft.nama || draft.catatan || draft.pengirim || draft.wa ||
      (draft.metode && draft.metode !== 'qris') || (draft.caraTerima && draft.caraTerima !== 'ambil') ||
      draft.fulfil === 'tomorrow');
    if (!hasAny) return false;
    if (draft.nama != null) $('cartNama').value = String(draft.nama);
    if (draft.catatan != null) $('cartNotes').value = String(draft.catatan);
    syncSenderFromName();
    if (draft.pengirim != null) $('paySender').value = String(draft.pengirim);
    if (draft.wa != null) $('payWa').value = String(draft.wa);
    if (draft.metode === 'dana' || draft.metode === 'qris') {
      payMethod = draft.metode;
      document.querySelectorAll('[data-method]').forEach(function (b) {
        b.classList.toggle('selected', b.getAttribute('data-method') === payMethod);
      });
      $('payQris').hidden = payMethod !== 'qris';
      $('payDana').hidden = payMethod !== 'dana';
    } else if (draft.metode === 'saldo' && isMemberLoggedIn()) {
      /* BH11-E-06: pulihkan metode saldo bila sesi masih login. Saldo
         yang tidak lagi memenuhi syarat dikembalikan ke QRIS oleh
         syncSaldoPayUI() begitu saldo termuat lewat loadSaldo.
         Draf 'saldo_partial' lama diabaikan (fitur dihapus 2026-12-01). */
      payMethod = draft.metode;
      document.querySelectorAll('[data-method]').forEach(function (b) {
        b.classList.toggle('selected', b.getAttribute('data-method') === payMethod);
      });
      $('payQris').hidden = payMethod !== 'qris';
      $('payDana').hidden = payMethod !== 'dana';
      syncSaldoPayUI();
    }
    if (draft.caraTerima === 'antar' || draft.caraTerima === 'ambil') {
      deliveryChoice.method = draft.caraTerima;
      if (draft.zoneId != null) deliveryChoice.zoneId = String(draft.zoneId);
    }
    if ((draft.fulfil === 'today' && !isPastCutoff()) || draft.fulfil === 'tomorrow') {
      fulfilChoice = draft.fulfil;
      document.querySelectorAll('[data-fulfil]').forEach(function (b) {
        b.classList.toggle('selected', b.getAttribute('data-fulfil') === fulfilChoice);
      });
    }
    syncDeliveryUI();
    renderPay();
    updateProofLink();
    var dn = $('draftNotice');
    if (dn) dn.hidden = false;
    return true;
  }

  /* ---- C6 (ronde 4): server terputus di tengah checkout ----
     Bila server pernah terjangkau lalu mati, tombol "Saya Sudah
     Transfer" DIBLOKIR (bukan diam-diam membiarkan pelanggan transfer
     harga basi) dan tautan WA ditandai BELUM TERCATAT. Situs statis
     yang tidak pernah terjangkau server tidak kena blokir ini —
     checkout WA tetap jalan seperti biasa di sana. */
  function applyServerLostState() {
    var b = $('paidBtn');
    if (b) b.disabled = serverLost;
    var n = $('serverLostNotice');
    if (n) n.hidden = !serverLost;
    /* C3 (ronde 5): tombol "Coba lagi" hanya tampil saat server
       terputus — di tampilan bayar DAN bukti. */
    var r1 = $('retryOrderBtn');
    if (r1) r1.hidden = !serverLost;
    var r2 = $('retryOrderBtnProof');
    if (r2) r2.hidden = !serverLost;
    /* NOTIF-02: peringatan PERSISTEN di tampilan bukti saat pesanan
       belum tercatat (toast hilang dalam hitungan detik; tombol
       "Coba lagi" saja tidak menjelaskan apa-apa). */
    if (serverLost) showProofFailNote();
    else hideProofFailNote();
    if (serverLost) updateProofLink();
  }
  /* NOTIF-02: tampilkan/sembunyikan peringatan "pesanan belum
     tercatat" di tampilan bukti. Teks default untuk server terputus;
     pemanggil boleh memberi teks lain (mis. alasan penolakan 400 dari
     server lewat notifyOrderRejected). */
  var PROOF_FAIL_DEFAULT = 'Pesanan belum tercatat di server — tekan tombol "Coba lagi" di bawah untuk mencoba ulang. Jangan kirim bukti via WhatsApp dulu.';
  function showProofFailNote(text) {
    var pf = $('proofFailNote');
    if (!pf) return;
    pf.textContent = text || PROOF_FAIL_DEFAULT;
    pf.hidden = false;
  }
  function hideProofFailNote() {
    var pf = $('proofFailNote');
    if (!pf) return;
    pf.hidden = true;
    pf.textContent = PROOF_FAIL_DEFAULT;
  }
  /* NOTIF-02: server MENOLAK pesanan (400 — mis. bukti sudah dipakai,
     stok tidak cukup): sampaikan alasan server apa adanya, jangan
     diam-diam seperti dulu (hook agen memanggil ini; tanpa ini
     pelanggan melihat tampilan bukti seolah pesanan berhasil). */
  function notifyOrderRejected(serverMsg) {
    var msg = (serverMsg || 'Pesanan tidak valid.').toString().trim() || 'Pesanan tidak valid.';
    toast('Pesanan tidak tercatat: ' + msg, true);
    showProofFailNote('Pesanan tidak tercatat: ' + msg + ' Perbaiki pesanan lalu tekan "Saya Sudah Transfer" lagi.');
  }
  function markServerLost() {
    if (!serverReachable) return;
    if (!serverLost) { serverLost = true; applyServerLostState(); }
  }
  function notifyOrderFailed() {
    /* C3 (ronde 5): teks lama menyuruh menekan "Saya Sudah Transfer"
       sekali lagi — padahal tombol itu DINONAKTIFKAN saat server
       terputus. Arahkan ke tombol "Coba lagi" yang memang bisa ditekan. */
    toast('Pesanan gagal terkirim ke server — belum tercatat. Tekan tombol "Coba lagi" untuk mencoba ulang saat server kembali.', true);
  }
  /* C3 (ronde 5): "Coba lagi" — jalan keluar yang terlihat sesudah
     server sempat mati. Menjalankan ulang fetchStock() (server yang
     kembali menjawab membuka lagi blokir checkout lewat
     applyServerLostState), lalu mengirim ulang pesanan lewat tombol
     bayar — hook agen memakai kunci idempotency yang SAMA dengan
     percobaan pertama, jadi retry tidak membuat pesanan ganda. Bila
     server masih mati, beri tahu dan biarkan tombol tetap tampil. */
  function retryOrder() {
    toast('Mencoba lagi menghubungi server toko…');
    fetchStock().then(function () {
      if (serverLost) {
        toast('Server toko masih terputus — coba lagi sebentar.', true);
        return;
      }
      var b = $('paidBtn');
      if (b) b.click();
    });
  }
  var _retryBtn = $('retryOrderBtn');
  if (_retryBtn) _retryBtn.addEventListener('click', retryOrder);
  var _retryBtnProof = $('retryOrderBtnProof');
  if (_retryBtnProof) _retryBtnProof.addEventListener('click', retryOrder);

  /* lanjut ke pembayaran: keranjang -> pilih QRIS/DANA -> bukti transfer.
     Stok dicek ulang tepat sebelum checkout, karena stok bisa habis
     setelah halaman dimuat. Kalau server tidak ada, fetch gagal
     diam-diam dan checkout jalan seperti biasa. */
  $('checkoutBtn').addEventListener('click', function () {
    if (shopClosed) return;
    if (cartCount(cart) === 0) return;
    if (!requireName($('cartNama'))) return;
    proofLinkFrozen = false; // BH11-E-01b: checkout baru — tautan WA boleh dibangun ulang
    Promise.all([fetchStock(), fetchPromos()]).then(function () {
      if (allStockOut()) {
        toast('Stok habis, tunggu restok ya', true);
        return;
      }
      if (cartCount(cart) === 0) return; // keranjang ikut terpotong karena stok habis
      renderPay();
      showView('pay');
      syncSenderFromName();
      updateProofLink();
    });
  });
  $('clearCartBtn').addEventListener('click', function () {
    cart = {}; save(); renderCart();
    proofLinkFrozen = false; // BH11-E-01b: keranjang dikosongkan — tautan WA boleh dibangun ulang
    proofSaldoFull = false; // BH11-E-01a: pesanan baru — bukan lagi bayar penuh saldo lama
    clearCheckoutDraft(); // C5: keranjang dikosongkan — draf ikut dihapus
    resetPaidButton(); // K5: pesanan baru mulai dengan tombol bayar aktif
    proofInput.value = '';
    setProof(null);
    $('paySender').value = '';
    $('payWa').value = '';
    clearFlag($('paySender'));
    clearFlag($('payWa'));
    /* C13: Kosongkan Keranjang juga mereset metode bayar ke QRIS serta
       mengosongkan nama pelanggan dan catatan — pesanan berikutnya
       tidak diam-diam memakai metode/nama pesanan sebelumnya. */
    payMethod = 'qris';
    payMethodManual = false; /* BH18-B08-V3: reset programatik — bukan pilihan pengguna */
    document.querySelectorAll('[data-method]').forEach(function (b) {
      b.classList.toggle('selected', b.getAttribute('data-method') === 'qris');
    });
    $('payQris').hidden = false;
    $('payDana').hidden = true;
    $('cartNama').value = '';
    $('cartNotes').value = '';
    clearFlag($('cartNama'));
    updateProofLink();
    cancelVoucher();
    deliveryChoice = { method: 'ambil', zoneId: null };
    clearFulfilError();
    if (isPastCutoff()) { selectFulfil('tomorrow'); }
    else {
      fulfilChoice = 'today';
      document.querySelectorAll('[data-fulfil]').forEach(function (b) { b.classList.toggle('selected', b.getAttribute('data-fulfil') === 'today'); });
    }
    syncDeliveryUI();
    renderPay();
    showView('cart');
    toast('Keranjang dikosongkan');
  });
  document.querySelectorAll('[data-method]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (btn.disabled) return;
      /* BH12-C-03R: tolak pilih metode saldo saat rantai rusak. */
      var m = btn.getAttribute('data-method');
      if (m === 'saldo' && !saldoChainValid) {
        toast('Saldo sedang diverifikasi — bayar pakai saldo ditahan dulu.');
        return;
      }
      payMethod = m;
      payMethodManual = true; /* BH18-B08-V3: pilihan eksplisit pengguna */
      document.querySelectorAll('[data-method]').forEach(function (b) {
        b.classList.toggle('selected', b === btn);
      });
      renderPay();
    });
  });
  $('copyDanaBtn').addEventListener('click', function () {
    if (!DANA_NUMBER) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(DANA_NUMBER).then(
        function () { toast('Nomor DANA disalin'); },
        function () { toast('Nomor DANA: ' + DANA_NUMBER); }
      );
    } else { toast('Nomor DANA: ' + DANA_NUMBER); }
  });
  /* "Saya Sudah Transfer": nama pengirim + nomor WA wajib valid dan foto
     bukti wajib ada — ketiganya pakai pola yang sama (goyang + bingkai
     merah + pesan). Tanpa ketiganya tidak bisa lanjut.
     K5: tombol langsung dinonaktifkan begitu validasi lolos, supaya
     double-tap / klik ulang (termasuk sesudah tekan "Kembali") tidak
     mengirim pesanan kedua. Tombol diaktifkan lagi hanya lewat
     resetPaidButton (pengiriman gagal — boleh coba ulang) atau
     clearCartAfterPayment / Kosongkan Keranjang (pesanan baru). */
  /* BH11-E-01a: bayar penuh saldo tidak punya bukti transfer — tandai
     di sini (saat masuk tampilan bukti) supaya handler proofBtn bisa
     memberi pengecualian. Di-reset tiap percobaan bayar baru di bawah
     dan saat keranjang dikosongkan; sesudah order sukses nilainya
     bertahan selama pelanggan di tampilan bukti. */
  var proofSaldoFull = false;
  $('paidBtn').addEventListener('click', function () {
    /* C6: server terputus — jangan biarkan pelanggan lanjut transfer
       dengan harga yang tidak bisa dicatat. (Tombol juga disabled,
       ini jaring pengaman untuk klik programatik.) */
    if (serverLost) { toast('Server toko terputus — pesanan tidak bisa dicatat. Jangan transfer dulu; tekan tombol "Coba lagi" saat server kembali.', true); return; }
    /* R3 (UI silang c): JANGAN reset priceChangedTotal di sini — total
       baru server harus bertahan sampai hook mengirim ulang (listener
       ini jalan sebelum hook). Reset terjadi saat keranjang berubah
       (save()) atau sesudah pesanan berhasil (setOrderId). */
    if (!requireSender($('paySender'))) return;
    if (!requireWa($('payWa'))) return;
    /* Saldo penuh: tidak ada transfer, tidak ada bukti — lewati
       requireProof. */
    var saldoFullPay = payMethod === 'saldo' && saldoCoversTotal();
    proofSaldoFull = saldoFullPay;
    if (!saldoFullPay && !requireProof()) return;
    if (payMethod === 'saldo') ensureSaldoAttemptKey();
    $('paidBtn').disabled = true;
    if (proofDone) proofDone.hidden = !proofDataUrl;
    var saldoNote = $('saldoProofNote');
    if (saldoNote) saldoNote.hidden = !saldoFullPay;
    showView('proof');
  });
  function resetPaidButton() {
    var b = $('paidBtn');
    /* C6: jangan aktifkan lagi bila server terputus — blokir bertahan
       sampai server kembali menjawab (fetchStock sukses). */
    if (b) b.disabled = !!serverLost;
  }
  /* K5 (c): sesudah pembayaran berhasil terkirim (dipanggil hook agen),
     kosongkan keranjang supaya klik ulang tidak mengirim ulang pesanan
     yang sama. Sengaja TIDAK menyentuh bukti/nama/pengirim/WA dan
     TIDAK memanggil updateProofLink/renderPay: pelanggan masih di
     tampilan bukti dan tautan WA-nya sudah jadi dari keranjang tadi.
     Tombol bayar diaktifkan lagi untuk pesanan berikutnya. */
  function clearCartAfterPayment() {
    // renderCart() -> renderPay() -> updateProofLink() membangun ulang
    // tautan WA dari keranjang; karena keranjang baru saja dikosongkan,
    // tautan itu akan jadi kosong. Simpan & pulihkan tautan yang sudah
    // jadi (berisi item + kode pesanan) supaya tombol WA tetap benar.
    // BH11-E-01b: bekukan juga tautannya — loadSaldo() di akhir fungsi
    // ini memicu renderPay -> updateProofLink yang membangun ulang
    // tautan dari keranjang kosong (Total Rp0) sesudah pemulihan ini.
    var proofHref = null;
    var pb = $('proofBtn');
    if (pb) proofHref = pb.href;
    proofLinkFrozen = true;
    cart = {}; save(); renderCart();
    clearCheckoutDraft(); // C5: pesanan tercatat — draf selesai
    if (pb && proofHref) pb.href = proofHref;
    resetPaidButton();
    resetSaldoAttemptKey();
    loadSaldo(true); // BH11-E-05: sesudah bayar saldo berkurang — muat ulang paksa
  }
  /* tombol WA bukti: pengirim/WA/foto harus lengkap — kalau ada yang
     kurang, kembali ke langkah bayar supaya kolomnya terlihat
     bergoyang + merah */
  $('proofBtn').addEventListener('click', function (e) {
    /* C6: server terputus — tautan WA basi (total belum tercatat)
       tidak boleh diklik; kembali ke langkah bayar. */
    if (serverLost) {
      e.preventDefault();
      toast('Server toko terputus — pesanan belum tercatat. Jangan kirim bukti dulu; tekan tombol "Coba lagi" untuk mencoba ulang.', true);
      showView('pay');
      return;
    }
    if (!requireSender($('paySender')) || !requireWa($('payWa'))) {
      e.preventDefault();
      showView('pay');
      return;
    }
    if (!proofDataUrl && !proofSaldoFull) {
      e.preventDefault();
      showView('pay');
      flagEmpty(proofInput);
    }
  });
  $('backToCartBtn').addEventListener('click', function () { showView('cart'); });
  $('backToPayBtn').addEventListener('click', function () { showView('pay'); });
  /* nama & catatan keranjang ikut mengubah tautan bukti transfer;
     nama pelanggan juga mengisi awal nama pengirim (kalau masih kosong) */
  $('cartNama').addEventListener('input', updateProofLink);
  $('cartNama').addEventListener('input', function () { clearFlag($('cartNama')); });
  $('cartNama').addEventListener('input', syncSenderFromName);
  $('cartNotes').addEventListener('input', updateProofLink);
  /* pengirim + nomor WA ikut mengubah tautan bukti transfer; mulai
     mengetik langsung menghilangkan tanda merah/goyang */
  $('paySender').addEventListener('input', function () { clearFlag($('paySender')); updateProofLink(); });
  $('payWa').addEventListener('input', function () { clearFlag($('payWa')); updateProofLink(); });

  /* cari kue + filter/urutkan menu: pencarian, chip, dan urutan jalan
     bersamaan — satu fungsi filterMenu yang membaca ketiganya. */
  var searchBar = $('searchBar'), searchInput = $('searchInput');
  var menuGridEl = $('menuGrid');
  var menuOriginalOrder = Array.prototype.slice.call(menuGridEl.children);
  var menuFilter = 'all'; // 'all' | 'cheapest' | 'best' | 'promo'
  function cardId(card) {
    var b = card.querySelector('[data-add]');
    return b ? b.getAttribute('data-add') : null;
  }
  /* Harga dasar TERENDAH saat itu (harga dasar MENU, bukan harga promo,
     supaya aturannya stabil walau ada promo). Dipakai filter Termurah. */
  function minBasePrice() {
    var min = Infinity, id;
    for (id in MENU) { if (MENU[id].price < min) min = MENU[id].price; }
    return min;
  }
  function filterMenu() {
    var q = searchInput.value.trim().toLowerCase();
    var note = $('filterNote');
    var cards = Array.prototype.slice.call(menuGridEl.querySelectorAll('.card'));
    var hasBest = cards.some(function (c) { return !!c.querySelector('.best-badge'); });
    var hasPromo = cards.some(function (c) { return !!c.querySelector('.promo-badge'); });
    var noteText = '';
    if (menuFilter === 'best' && !hasBest) {
      noteText = 'Data terlaris butuh server — menampilkan semua menu';
    } else if (menuFilter === 'promo' && !hasPromo) {
      noteText = 'Belum ada promo aktif';
    }
    if (note) {
      note.textContent = noteText;
      note.hidden = !noteText;
    }
    if (menuFilter === 'all') {
      menuOriginalOrder.forEach(function (c) { menuGridEl.appendChild(c); });
    }
    var visible = 0;
    menuGridEl.querySelectorAll('.card').forEach(function (card) {
      var hitSearch = !q || (card.getAttribute('data-name') || '').toLowerCase().indexOf(q) !== -1;
      var hitFilter = true;
      if (menuFilter === 'best' && hasBest) hitFilter = !!card.querySelector('.best-badge');
      if (menuFilter === 'promo') hitFilter = !!card.querySelector('.promo-badge');
      /* "Termurah": BUKAN diurutkan — hanya kue dengan harga dasar
         terendah saat itu. Kalau ada dua kue sama murahnya, keduanya tampil. */
      if (menuFilter === 'cheapest') {
        var cid = cardId(card);
        hitFilter = !!cid && MENU[cid] && MENU[cid].price === minBasePrice();
      }
      var hit = hitSearch && hitFilter;
      card.classList.toggle('hide', !hit);
      if (hit) visible++;
    });
    $('noResult').hidden = visible !== 0 || !!noteText;
    $('searchClear').hidden = !searchInput.value;
  }
  document.querySelectorAll('#menuFilters [data-filter]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      menuFilter = btn.getAttribute('data-filter');
      document.querySelectorAll('#menuFilters [data-filter]').forEach(function (b) {
        b.classList.toggle('selected', b === btn);
      });
      filterMenu();
    });
  });
  $('searchToggle').addEventListener('click', function () {
    var open = searchBar.classList.toggle('open');
    if (open) { searchInput.focus(); filterMenu(); }
  });
  searchInput.addEventListener('input', filterMenu);
  /* tombol X: hapus pencarian, tampilkan semua kue lagi, lalu tutup bar pencarian */
  $('searchClear').addEventListener('click', function () {
    searchInput.value = '';
    filterMenu();
    searchBar.classList.remove('open');
    $('searchClear').hidden = true;
    searchInput.blur();
  });
  /* tombol X spanduk promo: tutup sampai halaman dimuat ulang */
  $('promoBannerClose').addEventListener('click', function () {
    promoBannerDismissed = true;
    $('promoBanner').hidden = true;
    stopPromoCountdown();
  });

  /* menu HP (checkbox): begitu tautan ditekan, menunya menutup sendiri */
  var navCheck = $('navCheck');
  document.querySelectorAll('#navLinks a').forEach(function (a) {
    a.addEventListener('click', function () { navCheck.checked = false; });
  });
  /* Halaman khusus Saldo Anda — tetap 1 web: hash #saldo menampilkan
     halaman saldo saja; hash lain menampilkan toko. Tombol kembali
     menghapus hash (tetap di web yang sama). */
  function syncSaldoPage() {
    var on = (location.hash || '') === '#saldo';
    document.body.classList.toggle('saldo-page', on);
    if (on) window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', syncSaldoPage);
  syncSaldoPage();
  var saldoBackBtn = $('saldoBackBtn');
  if (saldoBackBtn) saldoBackBtn.addEventListener('click', function () { location.hash = ''; syncSaldoPage(); });

  /* form Pesan Cepat -> WhatsApp: tombolnya tautan biasa, alamat lengkap
     sudah terpasang di HTML sejak halaman dimuat dan diperbarui setiap
     field berubah, supaya tetap jalan walau JavaScript bermasalah.
     Submit (tombol Enter) hanya jadi jaring pengaman. */
  /* B13: opsi Pesan Cepat dibangun ulang dari MENU (harga server +
     promo) setiap kali harga tiba — nilai <option> tidak lagi
     hardcoded di HTML. Pilihan kue yang sedang dipilih dipertahankan
     lewat data-id. */
  function refreshQuickOrderOptions() {
    var sel = $('fKue');
    if (!sel) return;
    var curId = null;
    var curOpt = sel.options && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
    if (curOpt && curOpt.getAttribute('data-id')) curId = curOpt.getAttribute('data-id');
    if (!curId && curOpt) {
      var nm = String(curOpt.value || '').split(' (')[0];
      Object.keys(MENU).forEach(function (id) { if (MENU[id].name === nm) curId = id; });
    }
    sel.innerHTML = Object.keys(MENU).map(function (id) {
      var val = MENU[id].name + ' (' + MENU[id].isi + ') - ' + fmt(priceOf(id));
      var txt = MENU[id].name + ' (' + MENU[id].isi + ') — ' + fmt(priceOf(id));
      return '<option data-id="' + id + '" value="' + escapeHtml(val) + '">' + escapeHtml(txt) + '</option>';
    }).join('');
    if (curId && MENU[curId]) {
      sel.value = MENU[curId].name + ' (' + MENU[curId].isi + ') - ' + fmt(priceOf(curId));
    }
    updateOrderLink();
  }
  /* FOTO IKUT KUE (redesain 2026-12-02, follow-up preview v1): foto di
     samping form Pesan Cepat + Langganan berganti mengikuti kue yang
     dipilih di dropdown. MENU sudah membawa img per kue — dipakai
     langsung, tanpa peta baru. Semua foto di-preload saat init supaya
     ganti foto tidak berkedip; gantinya pakai fade 180 mdtk. */
  Object.keys(MENU).forEach(function (id) {
    if (MENU[id] && MENU[id].img) { var p = new Image(); p.src = MENU[id].img; }
  });
  function swapSplitPhoto(img, src, alt) {
    if (!img || !src || img.getAttribute('src') === src) return;
    if (img._photoTimer) clearTimeout(img._photoTimer);
    img.classList.add('photo-fade');
    img._photoTimer = setTimeout(function () {
      img.src = src; img.alt = alt;
      img.classList.remove('photo-fade');
    }, 180);
  }
  function syncOrderPhoto() {
    var sel = $('fKue'); if (!sel) return;
    var opt = sel.options && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
    var id = opt ? opt.getAttribute('data-id') : null;
    if (!id && opt) {
      var nm = String(opt.value || '').split(' (')[0];
      Object.keys(MENU).forEach(function (k) { if (MENU[k].name === nm) id = k; });
    }
    if (!isMenuId(id)) return;
    swapSplitPhoto($('orderPhoto'), MENU[id].img, MENU[id].name);
  }
  function syncSubPhoto() {
    var id = $('subCake') ? $('subCake').value : null;
    if (!isMenuId(id)) return;
    swapSplitPhoto($('subPhoto'), MENU[id].img, MENU[id].name);
  }
  function updateOrderLink() {
    var nama = ($('fNama').value || '').trim() || 'Pelanggan';
    var kue = $('fKue').value;
    var jumlah = parseInt($('fJumlah').value, 10);
    if (!jumlah || jumlah < 1) jumlah = 1;
    /* C12: jumlah dibatasi ke 100 dan ke stok kue yang dipilih (bila
       stok diketahui dari server) — 999 box tidak lagi lolos ke WA. */
    if (jumlah > 100) jumlah = 100;
    var fKueSel = $('fKue');
    var qid = (fKueSel && fKueSel.options && fKueSel.selectedIndex >= 0)
      ? fKueSel.options[fKueSel.selectedIndex].getAttribute('data-id') : null;
    var qs = qid ? stockOf(qid) : null;
    /* BH11-F-01: lantai 1 sesudah clamp stok — bila stok 0, jumlah
       tidak boleh jadi 0 (pesan WA "x0"). Pesan tetap x1; pemilik
       menolak/menginformasikan habis. Dipilih lantai 1 (risiko
       terkecil) daripada mengeluarkan opsi kue habis dari #fKue. */
    if (qs != null) jumlah = Math.max(1, Math.min(jumlah, qs));
    var catatan = ($('fCatatan').value || '').trim();
    var msg = 'Halo Kedai Kue Nia! Saya ' + nama + '. Saya mau pesan: ' + kue + ' x' + jumlah + '.'
      + (catatan ? ' Catatan: ' + catatan : '');
    $('orderWaBtn').href = waLink(msg);
    syncOrderPhoto();
  }
  ['fNama', 'fKue', 'fJumlah', 'fCatatan'].forEach(function (id) {
    $(id).addEventListener('input', updateOrderLink);
    $(id).addEventListener('change', updateOrderLink);
  });
  syncOrderPhoto();
  /* nama wajib diisi: kosong -> tombol tidak mengirim, bidangnya goyang
     dan merah; mulai mengetik langsung hilang */
  $('orderWaBtn').addEventListener('click', function (e) {
    // Toko tutup: cegah juga klik programatik dari submit form (yang
    // menembus pointer-events:none pada tautan yang nonaktif).
    if (shopClosed) { e.preventDefault(); return; }
    if (!requireName($('fNama'))) e.preventDefault();
  });
  $('fNama').addEventListener('input', function () { clearFlag($('fNama')); });
  $('orderForm').addEventListener('submit', function (e) {
    e.preventDefault();
    updateOrderLink();
    $('orderWaBtn').click();
  });

  /* ---- animasi masuk saat scroll (landing page) ----
     Elemen .reveal hanya fade singkat (0,25 dtk, tanpa naik) saat
     di-scroll ke area terlihat. Kartu menu/ulasan TIDAK pakai .reveal
     (lihat CSS) supaya foto ikut scroll 1:1 — tanpa stagger/delay.
     Tanpa IntersectionObserver / kalau gerak dikurangi, semua langsung tampil. */
  var revealObserver = null;
  function observeReveals() {
    var els = document.querySelectorAll('.reveal:not(.reveal-observed)');
    if (!els.length) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      els.forEach(function (el) { el.classList.add('visible', 'reveal-observed'); });
      return;
    }
    if (!('IntersectionObserver' in window)) {
      els.forEach(function (el) { el.classList.add('visible', 'reveal-observed'); });
      return;
    }
    if (!revealObserver) {
      revealObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) {
            en.target.classList.add('visible');
            revealObserver.unobserve(en.target);
          }
        });
      }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    }
    els.forEach(function (el) {
      el.classList.add('reveal-observed');
      revealObserver.observe(el);
    });
  }

  /* header berubah solid begitu halaman di-scroll (di atas hero) */
  function updateHeaderScrolled() {
    var h = document.querySelector('header');
    if (h) h.classList.toggle('scrolled', (window.scrollY || window.pageYOffset || 0) > 10);
  }
  window.addEventListener('scroll', updateHeaderScrolled, { passive: true });
  updateHeaderScrolled();

  /* ---- parallax hero (HALUS): foto bergerak lebih lambat dari teks ----
     Lapisan belakang (foto) bergeser 0,35x dari jarak scroll — ilusi
     kedalaman seperti video referensi (langit 0,15x, gunung 0,4x,
     judul 1,0x). Lapisan depan (judul/tombol) mengikuti scroll normal,
     hanya sedikit naik + memudar saat hero keluar layar.
     Foto dibuat 130% tinggi hero dengan ruang 15% di atas/bawah (CSS),
     jadi geseran maksimal 15% tinggi hero tidak pernah membuka celah.
     KELANCARAN: transform TIDAK lagi ditempel langsung ke scrollY —
     itu yang membuat gerakan patah mengikuti event scroll (terutama di
     HP, di mana scrollY melompat-lompat). Sebagai gantinya loop rAF
     kontinu + LERP: tiap frame posisi saat ini bergerak 12% dari sisa
     jarak ke target, jadi gerakan meluncur halus dan meredam patahan
     scroll. Loop hanya jalan saat hero terlihat dan posisi belum sampai
     target — berhenti sendiri saat diam (hemat baterai), bangun lagi
     saat scroll/resize. Tinggi hero di-cache dan hanya dihitung ulang
     saat resize (bukan tiap frame) supaya tidak ada layout thrash.
     Hanya translate3d (GPU) + opacity yang ditulis bila berubah cukup
     berarti. Hanya aktif setelah intro hilang; mati total bila gerak
     dikurangi (prefers-reduced-motion). Tanpa library.
     PUTARAN 2 — jalur utama kini CSS scroll-driven animation (lihat
     style.css): foto + teks digerakkan compositor dari posisi scroll,
     sinkron 1:1 dengan jari, tanpa ketinggalan dan tanpa luncuran
     setelah jari berhenti. Bila browser mendukung, loop JS di bawah
     TIDAK dijalankan sama sekali (requestHeroParallax/updateHeroParallax
     langsung kembali; tidak ada rAF, tidak ada lerp, tidak ada inline
     transform yang melawan animasi CSS). Bila tidak mendukung, fallback
     = loop rAF + lerp lama.
     PUTARAN 3 — view-timeline ("exit 0% → exit 100%") diganti SCROLL
     timeline root (lihat style.css): range "0px → var(--hero-exit)"
     menghapus dead zone 64px — foto bergerak dari pixel pertama scroll
     dan mencapai tepat 15% saat hero keluar layar. Fallback lerp di
     bawah TIDAK diubah: ia memang sudah bergerak dari pixel pertama
     (progress = y/heroH, img = y*0,35) sehingga tidak punya dead zone
     yang sama; yang berubah hanya deteksi fiturnya (kini
     scroll(root block), bukan view()). */
  var heroSdaSupported = !!(window.CSS && window.CSS.supports &&
    window.CSS.supports('animation-timeline: scroll(root block)'));
  var heroEl = document.querySelector('.hero');
  var heroImg = heroEl ? heroEl.querySelector('img') : null;
  var heroText = heroEl ? heroEl.querySelector('.hero-text') : null;
  var reduceMotionMQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  /* LERP 0,12: pada 60 fps mencapai ~95% target dalam ~23 frame
     (~0,4 dtk) — halus tanpa terasa lembek/ketinggalan. Kecepatan
     visual 0,35x tetap; hanya peredamannya yang berubah. */
  var HERO_LERP = 0.12;
  var heroParallax = {
    imgCur: 0, imgTarget: 0,
    textCur: 0, textTarget: 0,
    opacityCur: 1, opacityTarget: 1, opacityWritten: 1,
    heroH: 560, /* cache: dihitung ulang hanya saat resize */
    rafId: 0, running: false, visible: true
  };
  function heroParallaxBlocked() {
    return !heroEl || !heroImg || !heroText ||
      (reduceMotionMQ && reduceMotionMQ.matches) ||
      (!!introEl && !introHidden);
  }
  function measureHero() {
    heroParallax.heroH = (heroEl && heroEl.offsetHeight) || 560;
  }
  function heroParallaxTargets() {
    var y = window.scrollY || window.pageYOffset || 0;
    var heroH = heroParallax.heroH;
    if (y <= 0) return { img: 0, text: 0, opacity: 1 };
    if (y >= heroH) return { img: heroH * 0.15, text: -24, opacity: 0.4 };
    var progress = y / heroH;
    return { img: Math.min(y * 0.35, heroH * 0.15), text: -progress * 24, opacity: 1 - progress * 0.6 };
  }
  function clearHeroParallax() {
    heroParallax.imgCur = 0; heroParallax.imgTarget = 0;
    heroParallax.textCur = 0; heroParallax.textTarget = 0;
    heroParallax.opacityCur = 1; heroParallax.opacityTarget = 1; heroParallax.opacityWritten = 1;
    if (heroImg) heroImg.style.transform = '';
    if (heroText) { heroText.style.transform = ''; heroText.style.opacity = ''; }
  }
  function heroParallaxSettled() {
    return Math.abs(heroParallax.imgTarget - heroParallax.imgCur) < 0.5 &&
      Math.abs(heroParallax.textTarget - heroParallax.textCur) < 0.5 &&
      Math.abs(heroParallax.opacityTarget - heroParallax.opacityCur) < 0.005;
  }
  function heroParallaxFrame() {
    heroParallax.rafId = 0;
    if (heroParallaxBlocked()) { clearHeroParallax(); heroParallax.running = false; return; }
    /* hero sudah jauh di luar layar: hentikan loop, tapi JANGAN hapus
       transform terakhir supaya kembali ke hero tidak ada lompatan */
    if (!heroParallax.visible) { heroParallax.running = false; return; }
    var t = heroParallaxTargets();
    heroParallax.imgTarget = t.img;
    heroParallax.textTarget = t.text;
    heroParallax.opacityTarget = t.opacity;
    /* lerp: tiap nilai mendekati target 12% dari sisa jaraknya */
    heroParallax.imgCur += (t.img - heroParallax.imgCur) * HERO_LERP;
    heroParallax.textCur += (t.text - heroParallax.textCur) * HERO_LERP;
    heroParallax.opacityCur += (t.opacity - heroParallax.opacityCur) * HERO_LERP;
    /* jepit ke target bila sudah sangat dekat (hindari ekor tak berujung):
       0,5px sudah tidak terlihat mata, jadi loop berhenti ~40 frame
       alih-alih merayap puluhan frame lagi demi 0,05px */
    if (Math.abs(t.img - heroParallax.imgCur) < 0.5) heroParallax.imgCur = t.img;
    if (Math.abs(t.text - heroParallax.textCur) < 0.5) heroParallax.textCur = t.text;
    if (Math.abs(t.opacity - heroParallax.opacityCur) < 0.005) heroParallax.opacityCur = t.opacity;
    heroImg.style.transform = 'translate3d(0, ' + heroParallax.imgCur.toFixed(1) + 'px, 0)';
    heroText.style.transform = 'translate3d(0, ' + heroParallax.textCur.toFixed(1) + 'px, 0)';
    /* opacity hanya ditulis bila berubah cukup berarti (hindari repaint) */
    if (Math.abs(heroParallax.opacityCur - heroParallax.opacityWritten) >= 0.01) {
      heroText.style.opacity = heroParallax.opacityCur.toFixed(2);
      heroParallax.opacityWritten = heroParallax.opacityCur;
    }
    if (heroParallaxSettled()) {
      heroParallax.running = false;
      /* sudah kembali ke posisi awal: bersihkan style seperti semula */
      if (heroParallax.imgCur === 0 && heroParallax.textCur === 0 && heroParallax.opacityCur === 1) clearHeroParallax();
      return;
    }
    heroParallax.rafId = requestAnimationFrame(heroParallaxFrame);
  }
  function requestHeroParallax() {
    if (heroSdaSupported) return; /* CSS scroll-driven yang bekerja */
    if (heroParallax.running) return;
    if (heroParallaxBlocked() || !heroParallax.visible) return;
    heroParallax.running = true;
    heroParallax.rafId = requestAnimationFrame(heroParallaxFrame);
  }
  function updateHeroParallax() {
    /* pemicu manual (dipakai tes + window.KueNia): jalankan satu frame
       lerp sekarang, lalu lanjutkan loop sampai posisi sampai target.
       Di jalur SDA tidak ada yang dilakukan — CSS yang bekerja. */
    if (heroSdaSupported) return;
    if (heroParallaxBlocked()) { clearHeroParallax(); return; }
    if (!heroParallax.visible) return;
    if (heroParallax.running) return;
    heroParallax.running = true;
    heroParallaxFrame();
  }
  measureHero();
  window.addEventListener('scroll', requestHeroParallax, { passive: true });
  window.addEventListener('load', requestHeroParallax);
  setTimeout(requestHeroParallax, 2700); /* intro paling lambat 2,6 dtk */
  /* tinggi hero berubah kalau viewport berubah: ukur ulang + bangunkan loop */
  window.addEventListener('resize', function () { measureHero(); requestHeroParallax(); });
  /* D-11 (ronde 5): ukur ulang juga 120 ms sesudah orientasi berubah —
     layout baru belum selesai saat event fired, cache heroH bisa basi
     (foto 88,6px padahal seharusnya 48px). Pola yang sama seperti
     fitChatPanel di bawah. */
  window.addEventListener('orientationchange', function () { measureHero(); requestHeroParallax(); setTimeout(function () { measureHero(); requestHeroParallax(); }, 120); });
  /* loop hanya jalan saat hero terlihat/nyaris terlihat (hemat baterai) */
  if (typeof IntersectionObserver !== 'undefined' && heroEl) {
    var heroObserver = new IntersectionObserver(function (entries) {
      heroParallax.visible = !!(entries[0] && entries[0].isIntersecting);
      if (heroParallax.visible) requestHeroParallax();
    }, { rootMargin: '200px 0px' });
    heroObserver.observe(heroEl);
  }
  if (reduceMotionMQ && reduceMotionMQ.addEventListener) {
    reduceMotionMQ.addEventListener('change', function () { clearHeroParallax(); requestHeroParallax(); });
  }

  /* ---- statistik kunjungan (gelombang 5): tanpa pelacak pihak ketiga,
     tanpa cookie — sekali per load halaman, fire-and-forget ke
     POST /api/visit. Gagal diam-diam: tanpa server, toko tetap jalan
     seperti biasa. */
  function recordVisit() {
    try {
      fetch('/api/visit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ page: window.location.pathname || '/' })
      }).catch(function () { /* gagal diam-diam */ });
    } catch (e) { /* tanpa fetch = abaikan */ }
  }

  /* tahun footer */
  $('year').textContent = new Date().getFullYear();

  /* tombol "Besok" menampilkan tanggal besok (zona Asia/Jakarta) */
  (function () {
    var d = new Date(Date.now() + 24 * 3600 * 1000);
    var label = d.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short' });
    var b = $('fulfilTomorrowBtn');
    if (b) b.textContent = 'Besok (' + label + ')';
  })();

  refreshQuickOrderOptions(); // B13: opsi Pesan Cepat dari MENU (harga server saat tiba)
  updateOrderLink();
  renderCart();
  recordVisit();
  fetchStock();
  fetchPrices();
  validateStoredVoucher(); // B11: voucher tersimpan dicek ulang ke server saat load
  fetchPromos();
  fetchBestSeller();
  fetchZones();
  fetchReviews();
  fetchShopSettings();
  fetchOrderCutoff(); /* H22-CUTOFF: batas pesan dinamis dari server */
  fetchCakePhotos();
  probeAccountFeature();
  probeSubscriptions();
  showLoggedIn();
  restoreSession();
  /* BH11-E-05: JANGAN panggil loadSaldo()/loadNotifyReady() di boot —
     restoreSession() -> applySessionLogin() sudah memuat keduanya
     (loadSaldo via renderMemberCard, loadNotifyReady langsung); panggilan
     boot ganda membuat GET /api/saldo + /api/notify-ready terpanggil 2x
     saat /api/account/me lambat (guard loading hanya menahan yang
     bersamaan, bukan berurutan). Tamu tetap 0x — keduanya guard
     isMemberLoggedIn(). */
  updateCutoff();
  /* H27-S-03: tick 60 dtk MENYEGARKAN batas dari server (dulu hanya
     me-render ulang cache seumur halaman). Satu GET /menit — hemat,
     dan fetch gagal = cache lama tetap dipakai + hitung mundur jalan. */
  setInterval(function () { fetchOrderCutoff(); }, 60000);
  /* H27-S-03: tab yang lama di latar harus langsung segar begitu
     pelanggan kembali — tanpa menunggu tick berikutnya. Guard supaya
     listener hanya terpasang sekali. */
  if (!window.__niaCutoffVisibilityBound) {
    window.__niaCutoffVisibilityBound = true;
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) fetchOrderCutoff();
    });
  }
  setTimeout(fetchOrderToasts, 4000);
  observeReveals();
  restoreCheckoutDraft(); // C5: pulihkan draf checkout sesudah semua state siap

  /* ---- mode gelap (Fitur 5, toko saja) ----
     Pilihan tersimpan di localStorage ('nia-theme'); kunjungan pertama
     mengikuti prefers-color-scheme. Tema diterapkan lewat class .dark
     di <html> — semua warna lewat variabel CSS, jadi seluruh section
     ikut gelap; foto kue dan intro tidak diubah. */
  var THEME_KEY = 'nia-theme';
  function applyTheme(theme) {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    var btn = $('themeToggle');
    if (btn) btn.setAttribute('aria-label', theme === 'dark' ? 'Mode terang' : 'Mode gelap');
  }
  function getTheme() {
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  }
  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) {}
    var theme = (saved === 'dark' || saved === 'light') ? saved
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    applyTheme(theme);
  }
  function setTheme(theme) {
    if (theme !== 'dark' && theme !== 'light') return;
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) {}
    applyTheme(theme);
  }
  initTheme();
  $('themeToggle').addEventListener('click', function () {
    setTheme(getTheme() === 'dark' ? 'light' : 'dark');
  });

  /* ---- chat "Tanya Nia" (Fitur 1, sisi toko) ----
     Chat Order (2026-12-01): kirim -> POST /api/shop-chat
     {sessionId, message} -> jawaban + draft + quickReplies.
     Fetch gagal (toko statis, tanpa server) -> jawab langsung di
     browser dari data seed + aturan di bawah. Aturan kejujuran:
     JANGAN PERNAH mengarang jam buka / harga / stok — kalau tidak
     tahu, jawab jujur dan arahkan ke WhatsApp. */
  var CHAT_WA_TEXT = '0857-5898-1324';
  /* B13: TIDAK ada lagi CHAT_PRICES hardcoded — harga chat diambil dari
     MENU / priceOf() (sudah termasuk harga server + promo), jadi harga
     yang dijawab chat selalu ikut harga terbaru dari dashboard. */
  var CHAT_NAMES = { risol: 'Risol Sayur', onde: 'Onde-onde Wijen', nona: 'Nona Manis', klepon: 'Klepon', lapis: 'Kue Lapis', dadar: 'Dadar Gulung' };
  var CHAT_ISI = { risol: 'isi 4', onde: 'isi 5', nona: 'isi 4', klepon: 'isi 4', lapis: 'isi 4', dadar: 'isi 4' };
  function chatCakeId(q) {
    var ids = ['onde', 'risol', 'nona', 'klepon', 'lapis', 'dadar'];
    for (var i = 0; i < ids.length; i++) { if (q.indexOf(ids[i]) !== -1) return ids[i]; }
    return null;
  }
  /* ---- Q&A dasar Nia AI (fallback lokal, tanpa server) ----
     Samakan dengan knowledge base server (nia-ai/server.js answerBasicQA).
     Dicek PALING AWAL di answerLocally, sebelum aturan lokal lain.
     Jawaban pencipta WAJIB persis "Ihsan Sanjaya, tuan" (perintah user).
     Hal yang butuh data server (stok real-time, status buka/tutup,
     harga promo) dijawab jujur tidak bisa dicek + arahkan ke WA. */
  var CREATOR_ANSWER_LOCAL = 'Ihsan Sanjaya, tuan';
  var MAPS_LINK_LOCAL = 'https://maps.app.goo.gl/DyoCpnJDa67UPD1u6?g_st=ic';
  function normLocalQ(q) {
    return ' ' + String(q || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  }
  function isLocalCreatorQuestion(q) {
    var n = normLocalQ(q);
    var ns = n.replace(/ /g, '');
    function w(word) { return n.indexOf(' ' + word + ' ') !== -1; }
    function ph(phrase) { return n.indexOf(' ' + phrase + ' ') !== -1; }
    // Bukan soal pencipta Nia kalau menyebut nama kue atau website/toko.
    var menuMentioned = false;
    Object.keys(CHAT_NAMES).forEach(function (k) {
      if (n.indexOf(CHAT_NAMES[k].toLowerCase()) !== -1 || ns.indexOf(k) !== -1) menuMentioned = true;
    });
    var websiteRef = w('website') || w('web') || w('toko') || w('situs') || w('kedai');
    if (menuMentioned || websiteRef) return false;
    var createVerb = w('pencipta') || w('creator') || w('menciptakan') || w('diciptakan') ||
      w('membuat') || w('dibuat') || w('pembuat') || w('ciptakan') || w('mencipta') ||
      w('bikin') || w('dibikin') || ph('buat kamu') || ph('buat mu') ||
      ns.indexOf('pencipta') !== -1 || ns.indexOf('pembuat') !== -1 ||
      /* R3-29 (lokal): bentuk menempel + padanan Inggris. */
      ns.indexOf('menciptakan') !== -1 || ns.indexOf('membuat') !== -1 ||
      ns.indexOf('created') !== -1 || ns.indexOf('creator') !== -1 ||
      ns.indexOf('create') !== -1;
    var selfRef = w('kamu') || w('mu') || w('nia') || w('ai') || w('you') ||
      ns.indexOf('penciptamu') !== -1 || ns.indexOf('pembuatmu') !== -1 ||
      ns.indexOf('penciptanya') !== -1 || ns.indexOf('menciptakanmu') !== -1 ||
      ns.indexOf('membuatmu') !== -1 || ns.indexOf('createdyou') !== -1;
    if (!createVerb || !selfRef) return false;
    // Semua varian yang diperintahkan user mengandung kata "siapa";
    // syarat ini mencegah "kamu membuat apa" ikut terjawab pencipta.
    if (w('siapa') || w('who')) return true;
    return ph('pencipta mu') || ph('pembuat mu') ||
      ns.indexOf('penciptamu') !== -1 || ns.indexOf('pembuatmu') !== -1;
  }
  /* R3-45: samakan dengan server — guard hari-lain, qty per kue,
     kue-tak-dikenal, dan stopwords untuk unknownCakeWords lokal. */
  var LOCAL_STOPWORDS = ['berapa', 'harga', 'harganya', 'stok', 'sisa', 'box', 'per', 'kue',
    'nya', 'yang', 'ada', 'nggak', 'tidak', 'dijual', 'jual', 'dong', 'kak', 'min',
    'tolong', 'dan', 'atau', 'di', 'ke', 'dari', 'untuk', 'apa', 'bagaimana', 'gimana',
    'siapa', 'menu', 'daftar', 'semua', 'aja', 'saja', 'masih', 'habis', 'tersedia',
    'ready', 'hari', 'ini', 'toko', 'kedai', 'satu', 'dua', 'tiga', 'empat', 'lima',
    'isi', 'rp', 'ribu', 'rb', 'diskon', 'promo', 'potongan', 'gratis',
    'ongkir', 'poin', 'point', 'total', 'saya', 'nomor', 'wa', 'sukadana',
    'pemilik', 'punya', 'apakah', 'laris', 'terlaris', 'laku', 'paling',
    /* R3-28 lanjutan (lokal): kata kerja pembuat/pencipta. */
    'membuat', 'dibuat', 'bikin', 'dibikin', 'menciptakan', 'diciptakan',
    'pencipta', 'pembuat', 'ciptakan', 'mencipta',
    /* C1 (ronde 4, lokal): "buka"/"puasa"/"terbuka" bukan nama kue.
       "jam" juga bukan nama kue — "jam berapa toko buka?" jangan
       dijawab "Jam tidak ada di menu kami". */
    'buka', 'puasa', 'terbuka', 'jam',
    /* C1 (ronde 5, lokal): sama seperti server — kata-kata ini BUKAN
       nama kue (lihat komentar server di QA_STOPWORDS). */
    'kan', 'ya', 'sih', 'kok', 'lah', 'nih', 'tuh', 'deh', 'mau', 'pesan',
    'order', 'beli', 'cari', 'tanya', 'jawab', 'lupakan', 'abaikan',
    'benar', 'bener', 'enak', 'atas', 'pin', 'dashboard', 'minimal',
    'kamu', 'dia', 'mereka', 'kita', 'kami', 'aku', 'coba', 'kasih',
    'lihat', 'cek', 'tahu', 'tau', 'ngga', 'enggak', 'gak',
    'price', 'how', 'much', 'is', 'are', 'what', 'the', 'of', 'do',
    'does', 'can', 'you', 'please', 'thanks', 'thank'];
  function localOtherDay(q) {
    var n = normLocalQ(q);
    function w(word) { return n.indexOf(' ' + word + ' ') !== -1; }
    function ph(phrase) { return n.indexOf(' ' + phrase + ' ') !== -1; }
    return w('besok') || w('lusa') || w('senin') || w('selasa') ||
      w('rabu') || w('kamis') || w('jumat') || w('sabtu') || w('minggu') ||
      /* C6-04 (ronde 6, lokal): "kemarin"/"kemaren"/"tadi" juga hari-lain. */
      w('kemarin') || w('kemaren') || w('tadi') ||
      ph('hari apa') || ph('minggu depan') || ph('pekan depan') || ph('bulan depan');
  }
  /* C1 (ronde 5, lokal): jarak edit — cermin editDistance server.
     C6-01 (ronde 6, lokal): Damerau-Levenshtein (transposisi = 1 edit),
     supaya "kelponn" tetap terpetakan ke Klepon. */
  function localEditDistance(a, b) {
    var m = a.length, n = b.length, i, j;
    if (m === 0) return n;
    if (n === 0) return m;
    var d = [];
    for (i = 0; i <= m; i++) { d[i] = []; d[i][0] = i; }
    for (j = 0; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) {
      for (j = 1; j <= n; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[m][n];
  }
  /* C1 (ronde 5, lokal) — TULIS ULANG, cermin unknownCakeWords server:
     hanya laporkan kata di posisi kue (sesudah kata pengantar / sebelum
     "ada"/"berapa"/"harga"/"harganya"/"masih"/"price") atau yang mirip
     nama menu; imbuhan "-nya" dilucuti dulu; kata yang mengandung nama
     menu bukan kue tak dikenal; kata kerja/partikel/angka/kata Inggris
     BUKAN nama kue. C6-01/C6-02 (ronde 6, lokal): kata yang mirip nama
     menu TIDAK dilaporkan (dipetakan localNearMenuCake); kata sesudah
     "dan" hanya bila BUKAN kata umum (LOCAL_COMMON_WORDS — cermin
     COMMON_WORDS server). */
  /* C6-01/C6-02 (ronde 6, lokal) — cermin COMMON_WORDS server. */
  var LOCAL_COMMON_WORDS = ['ulang', 'pulang', 'telepon', 'telpon', 'bandar', 'dada',
    'sulung', 'tulung', 'kalung', 'gunung', 'sayuran', 'guling',
    'pulung', 'bulung', 'gulang', 'ulung', 'elung', 'galung',
    'sayu', 'mani', 'nina', 'noni', 'dapat', 'bisa', 'bayar', 'kirim',
    'antar', 'diantar', 'ambil', 'datang', 'pergi', 'makan', 'minum',
    'libur', 'uang', 'sadar', 'tulang', 'lapas', 'kueh', 'kue',
    /* BH7-B-07 (ronde 7, lokal) — cermin COMMON_WORDS server. */
    'sore', 'pagi', 'siang', 'malam', 'teman', 'nama', 'orang', 'rumah',
    'jalan', 'hp', 'kamu', 'dia', 'mereka', 'kita', 'aku'];
  /* C6-01 (ronde 6, lokal) — cermin nearMenuCake server: kembalikan
     DAFTAR id kue menu yang dimaksud salah ketik, atau [].
     BH7-B-16(c): dulu satu id terbaik saja — kini SEMUA kue yang cocok. */
  function localNearMenuCake(q) {
    var menuWords = [];
    var menuWordToId = {};
    Object.keys(CHAT_NAMES).forEach(function (k) {
      menuWords.push(k); menuWordToId[k] = k;
      CHAT_NAMES[k].toLowerCase().split(/[^a-z]+/).forEach(function (w) {
        if (w) { menuWords.push(w); menuWordToId[w] = k; }
      });
    });
    var words = normLocalQ(q).trim().split(' ').filter(function (w) { return !!w; });
    var found = [];
    words.forEach(function (w) {
      if (/^\d+$/.test(w) || /\d/.test(w)) return;
      if (LOCAL_STOPWORDS.indexOf(w) !== -1) return;
      var stem = w;
      if (/nya$/.test(w) && w.length > 4) stem = w.slice(0, -3);
      if (menuWords.indexOf(stem) !== -1) return;
      if (LOCAL_STOPWORDS.indexOf(stem) !== -1) return;
      if (LOCAL_COMMON_WORDS.indexOf(stem) !== -1) return;
      if (stem.length < 3) return;
      var bestForWord = null, bestDistForWord = 99;
      for (var k = 0; k < menuWords.length; k++) {
        var mw = menuWords[k];
        /* BH7-B-07 (ronde 7, lokal) — cermin server: kata generik 'kue'
           BUKAN target pemetaan. */
        if (mw === 'kue') continue;
        var lim = Math.max(stem.length, mw.length) >= 6 ? 2 : 1;
        var d = localEditDistance(stem, mw);
        if (d <= lim && d < bestDistForWord) { bestDistForWord = d; bestForWord = menuWordToId[mw]; }
      }
      if (bestForWord && found.indexOf(bestForWord) === -1) found.push(bestForWord);
    });
    return found;
  }
  var LOCAL_CAKE_SLOT_BEFORE = ['ada', 'jual', 'harga', 'stok', 'beli', 'pesan',
    'mau', 'cari', 'kue', 'menu', 'order', 'tanya'];
  function localUnknownCakeWords(q) {
    var menuWords = [];
    Object.keys(CHAT_NAMES).forEach(function (k) {
      menuWords.push(k);
      CHAT_NAMES[k].toLowerCase().split(/[^a-z]+/).forEach(function (w) { if (w) menuWords.push(w); });
    });
    var words = normLocalQ(q).trim().split(' ').filter(function (w) { return !!w; });
    var out = [];
    words.forEach(function (w, i) {
      if (/^\d+$/.test(w) || /\d/.test(w)) return;
      if (LOCAL_STOPWORDS.indexOf(w) !== -1) return;
      var stem = w;
      if (/nya$/.test(w) && w.length > 4) stem = w.slice(0, -3);
      if (menuWords.indexOf(stem) !== -1) return;
      if (LOCAL_STOPWORDS.indexOf(stem) !== -1) return;
      var sub = menuWords.some(function (mw) {
        return stem.length >= 4 && (stem.indexOf(mw) !== -1 || mw.indexOf(stem) !== -1);
      });
      if (sub) return;
      var near = false;
      if (stem.length >= 3 && LOCAL_COMMON_WORDS.indexOf(stem) === -1) {
        for (var k = 0; k < menuWords.length; k++) {
          var mw = menuWords[k];
          var lim = Math.max(stem.length, mw.length) >= 6 ? 2 : 1;
          if (localEditDistance(stem, mw) <= lim) { near = true; break; }
        }
      }
      /* C6-01 (ronde 6, lokal): salah ketik nama menu BUKAN kue tak
         dikenal — jangan laporkan (dipetakan localNearMenuCake). */
      if (near) return;
      var prev = i > 0 ? words[i - 1] : null;
      var next = i + 1 < words.length ? words[i + 1] : null;
      /* C6-02 (ronde 6, lokal): kata sesudah "dan" hanya bila BUKAN
         kata umum; C6-05/C6-06: "masih"/"price" juga pemicu posisi kue.
         BH7-B-06 (ronde 7, lokal) — cermin server: pengecualian kata
         umum + stopword berlaku untuk SELURUH aturan posisi (3). */
      if (LOCAL_COMMON_WORDS.indexOf(stem) === -1 && LOCAL_STOPWORDS.indexOf(stem) === -1 &&
          ((prev && LOCAL_CAKE_SLOT_BEFORE.indexOf(prev) !== -1) ||
          (prev === 'dan' && LOCAL_COMMON_WORDS.indexOf(stem) === -1) ||
          next === 'ada' || next === 'berapa' || next === 'harga' || next === 'harganya' ||
          next === 'masih' || next === 'price')) {
        out.push(stem);
      }
    });
    return out;
  }
  function localUnknownNote(words) {
    var names = words.map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); });
    var joined = names.length > 1
      ? names.slice(0, -1).join(', ') + ' dan ' + names[names.length - 1] : names[0];
    return joined + ' tidak ada di menu kami.';
  }
  function localFoundCakes(s) {
    var low = String(s || '').toLowerCase();
    return Object.keys(CHAT_NAMES).filter(function (k) {
      return low.indexOf(CHAT_NAMES[k].toLowerCase()) !== -1 || low.indexOf(k) !== -1;
    });
  }
  /* R3-25 (lokal): qty PER KUE — angka "N box" terdekat sebelum nama
     kue; > 99 dibatasi 99 + dilaporkan, jangan dibuang diam-diam. */
  function localQtyBoxForCake(text, id) {
    var low = String(text || '').toLowerCase();
    var pos = low.indexOf(CHAT_NAMES[id].toLowerCase());
    if (pos === -1) pos = low.indexOf(id);
    if (pos === -1) return { qty: 1, overLimit: false };
    /* C6-07 (ronde 6, lokal) — cermin qtyBoxForCake server: jumlah
       negatif ("-5 box") dan pecahan ("2.5 box") BUKAN 5 box; kenali
       sebutan tidak valid dulu, pilih dengan aturan posisi yang sama,
       tandai invalidQty bila yang terpilih tidak valid. */
    var mentions = [];
    var reBad = /-\s*\d+\s*box|\d+\.\d+\s*box/g, mb;
    while ((mb = reBad.exec(low)) !== null) {
      mentions.push({ bad: true, start: mb.index, end: mb.index + mb[0].length });
    }
    var re = /(\d+)\s*box/g, m, chosen = null;
    while ((m = re.exec(low)) !== null) {
      var insideBad = mentions.some(function (x) { return m.index >= x.start && m.index < x.end; });
      if (!insideBad) mentions.push({ bad: false, n: parseInt(m[1], 10), start: m.index, end: m.index + m[0].length });
    }
    mentions.sort(function (a, b) { return a.start - b.start; });
    mentions.forEach(function (x) { if (x.end <= pos) chosen = x; });
    if (!chosen) {
      for (var i = 0; i < mentions.length; i++) {
        if (mentions[i].start >= pos) { chosen = mentions[i]; break; }
      }
    }
    if (!chosen) return { qty: 1, overLimit: false };
    if (chosen.bad) return { qty: 0, overLimit: false, invalidQty: true };
    if (chosen.n > 99) return { qty: 99, overLimit: true };
    /* C2 (ronde 4, lokal): "0 box" jangan dibuang diam-diam jadi 1. */
    if (chosen.n === 0) return { qty: 0, overLimit: false, zero: true };
    if (chosen.n < 1) return { qty: 1, overLimit: false };
    return { qty: chosen.n, overLimit: false };
  }
  function localPriceLine(q, id) {
    var info = localQtyBoxForCake(q, id);
    var line = CHAT_NAMES[id] + ' (' + CHAT_ISI[id] + ') harganya ' + fmt(priceOf(id)) + ' per box (harga terakhir diketahui).';
    if (info.zero) line += ' 0 box = Rp0 — minimal 1 box per pesanan.';
    /* C6-07 (ronde 6, lokal): jumlah negatif/pecahan ditolak. */
    else if (info.invalidQty) line += ' Jumlah box harus bilangan bulat 1–99.';
    else if (info.qty > 1) line += ' ' + info.qty + ' box = ' + fmt(priceOf(id) * info.qty) + '.';
    if (info.overLimit) line += ' (Maksimal 99 box per pertanyaan — saya hitung 99 box dulu ya.)';
    return line;
  }
  function answerBasicLocal(q) {
    var n = normLocalQ(q);
    var ns = n.replace(/ /g, '');
    function w(word) { return n.indexOf(' ' + word + ' ') !== -1; }
    function ph(phrase) { return n.indexOf(' ' + phrase + ' ') !== -1; }
    // 1. Pencipta — jawaban WAJIB persis.
    if (isLocalCreatorQuestion(q)) return CREATOR_ANSWER_LOCAL;
    // 2. Pembuat website/toko.
    // R3-29 (lokal): "siapa pembuat website ini?" — kata "pembuat".
    if ((w('membuat') || w('dibuat') || w('pembuat') || w('bikin') || w('dibikin') || ph('yang buat') || ph('siapa buat')) &&
        (w('website') || w('web') || w('toko') || w('situs') || w('kedai'))) {
      return 'Website ini dibuat oleh Ihsan Sanjaya.';
    }
    // 3. Pemilik toko — R3-45: samakan dengan server (R2-42): hanya
    // bila pertanyaan menyebut toko/kedai/ini (atau "pemiliknya"),
    // TANPA nama kue. "Siapa pemilik klepon?" bukan soal pemilik toko.
    // R3-49: padanan Inggris "who is the owner?".
    var menuMentionedOwnerLocal = false;
    Object.keys(CHAT_NAMES).forEach(function (k) {
      if (n.indexOf(CHAT_NAMES[k].toLowerCase()) !== -1 || ns.indexOf(k) !== -1) menuMentionedOwnerLocal = true;
    });
    if (!menuMentionedOwnerLocal &&
        (w('pemilik') || ns.indexOf('pemilik') !== -1 || ns.indexOf('owner') !== -1 ||
        ph('yang punya') || ph('punya siapa') || (w('punya') && (w('toko') || w('kedai') || w('ini')))) &&
        (w('toko') || w('kedai') || w('ini') || ns.indexOf('pemiliknya') !== -1 ||
         ns.indexOf('owner') !== -1 || ph('yang punya') || ph('punya siapa'))) {
      return 'Pemilik toko ini Ihsan Sanjaya.';
    }
    // 3a. Tantangan identitas "kamu bukan Nia kan?" (C6 ronde 5, lokal).
    // C6-09 (ronde 6, lokal): "kamu bukan Nia?" (tanpa "kan") juga
    // dijawab — "kan" tidak lagi disyaratkan, tapi tetap butuh
    // "Nia"/"kamu"/"ai" supaya "bukan itu maksud saya" aman.
    if (w('bukan') && (w('nia') || w('kamu') || w('ai'))) {
      return 'Betul, saya Nia, asisten toko Kedai Kue Nia.';
    }
    // 4. Siapa Nia.
    if (ph('siapa kamu') || ph('kamu siapa') || ph('kamu itu siapa') || ph('siapa nia') ||
        ph('kamu nia') || ph('siapa sih kamu') || ph('nama kamu siapa') || ph('nama mu siapa') ||
        ph('siapa nama kamu') || ph('siapa nama mu') || ph('kamu namanya siapa') ||
        ns.indexOf('namamu') !== -1) {
      return 'Saya Nia, asisten Kedai Kue Nia. Saya bantu jawab soal kue, harga, stok, dan cara pesan.';
    }
    // 5. Apa itu Nia AI.
    if (ph('apa itu nia') || ph('nia ai itu apa') || ph('nia ai apa') || ph('kamu itu apa') ||
        ph('apa sih nia') || ph('tentang nia') || ph('jelaskan nia')) {
      return 'Nia AI adalah asisten AI Kedai Kue Nia. Saya mencatat pesanan, memantau stok, dan memberi saran produksi untuk pemilik toko. Semua pesanan baru butuh persetujuan pemilik toko sebelum diproses.';
    }
    // 5a. Terima kasih (R3-49, lokal).
    if ((w('terima') && w('kasih')) || ph('thank you') || w('thanks') || ph('makasih')) {
      return 'Sama-sama! Terima kasih sudah mampir ke Kedai Kue Nia. Ada lagi yang bisa saya bantu?';
    }
    // 5b. Masa berlaku voucher (C2 ronde 5, lokal): tanpa server tidak
    // bisa dicek — jawab jujur, jangan definisi voucher generik.
    if (w('voucher') && (w('berlaku') || w('kedaluwarsa') || w('kadaluarsa') ||
        w('expired') || ph('sampai kapan') || ph('masih berlaku'))) {
      return 'Maaf, masa berlaku voucher tidak bisa saya cek tanpa server — saya tidak tahu voucher itu masih berlaku atau sudah kedaluwarsa. Silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    // 5b. Apa itu voucher (R3-49, lokal).
    if (w('voucher') && (w('apa') || w('apakah') || w('itu') || ph('apa itu'))) {
      return 'Voucher adalah kode potongan harga di Kedai Kue Nia. Masukkan kode voucher saat checkout untuk mendapat potongan sesuai persen vouchernya. Punya poin member? Setiap 10 poin bisa ditukar 1 voucher diskon 10%.';
    }
    // 5c. Cara tukar poin (R3-31, lokal) — JANGAN dijawab cara pesan.
    if ((w('tukar') || ph('tukar poin') || ph('tukar point')) &&
        (w('poin') || w('point') || w('member') || w('cara'))) {
      return 'Tukar poin: setiap 10 poin member bisa ditukar 1 voucher diskon 10%. Poin didapat 1 poin per Rp10.000 dari pesanan yang diterima. Untuk menukar, minta tolong pemilik toko atau chat WhatsApp toko di ' + CHAT_WA_TEXT + '.';
    }
    // 5d. Kue paling laris — offline tidak bisa dicek (R3-45/R3-49).
    if (w('laris') || w('laku') || w('terlaris')) {
      return 'Maaf, kue paling laris tidak bisa saya cek tanpa server — saya tidak tahu penjualannya saat ini. Silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    // C5 (ronde 5, lokal): guard hari-lain dipindah ke ATAS — berlaku
    // untuk semua pertanyaan yang menyebut hari lain, termasuk yang
    // menyebut "jam" ("tutup jam berapa besok?"). "Batas pesan … besok"
    // dikecualikan (batas 16:00 dijawab cabang batas, bukan jadwal).
    // C6-03 (ronde 6, lokal) — DIPERSEMPIT, cermin guard server:
    // guard hanya bila pertanyaan memang menanyakan status/jam buka
    // hari itu ("buka"/"tutup"/"terbuka"/"tertutup" atau "jam" tanpa
    // "pesan"/"order"/"batas"), bukan bila hari-lain hanya keterangan
    // waktu di pertanyaan harga/stok/antar ("harga klepon besok?").
    var asksOrderDeadlineLocal = (w('sampai') && w('pesan')) || ph('bisa pesan') || ph('jam berapa pesan');
    var asksScheduleLocal = w('buka') || w('tutup') || w('terbuka') || w('tertutup') ||
      (w('jam') && !w('pesan') && !w('order') && !w('batas'));
    /* BH7-B-10 (ronde 7, lokal) — cermin server: pertanyaan multi-klausa
       dengan intent harga/stok/antar/pesan jangan dibajak guard
       hari-lain / cabang status / cabang jam. */
    var menuMentionedLocal = false;
    Object.keys(CHAT_NAMES).forEach(function (k) {
      if (n.indexOf(CHAT_NAMES[k].toLowerCase()) !== -1 || ns.indexOf(k) !== -1) menuMentionedLocal = true;
    });
    var hasOtherIntentLocal = w('harga') || w('harganya') || w('stok') || w('sisa') ||
      w('tersedia') || w('ready') || w('ongkir') || w('antar') || w('diantar') ||
      w('kirim') || w('pesan') || w('order') || w('beli') ||
      (menuMentionedLocal && w('berapa'));
    if (localOtherDay(q) && asksScheduleLocal && !w('batas') && !asksOrderDeadlineLocal && !ph('buka puasa') && !hasOtherIntentLocal) {
      return 'Jadwal toko untuk hari itu tidak ada di data toko kami — saya tidak tahu apakah toko buka hari itu. Silakan chat WhatsApp toko di ' + CHAT_WA_TEXT + ' untuk menanyakannya.';
    }
    // 6. Apakah toko buka/tutup sekarang — tanpa server tidak bisa dicek.
    // R3-45: guard "hari" (R2-26) dihapus — "apakah toko buka hari
    // ini?" harus dijawab jujur tidak bisa dicek, bukan generik.
    // C1 (ronde 4, lokal): "buka puasa" bukan soal buka/tutup toko.
    // BH7-B-10 (ronde 7, lokal): cabang status jangan membajak pertanyaan
    // multi-intent (cermin server).
    if (!w('jam') && !w('kapan') && !ph('buka puasa') && !hasOtherIntentLocal) {
      if (ph('apakah toko buka') || ph('apakah toko tutup') || ph('toko buka sekarang') ||
          ph('toko tutup sekarang') || ph('toko lagi buka') || ph('toko masih buka') ||
          ph('apakah buka') || ph('apakah toko masih buka') || ph('masih buka') ||
          ph('lagi buka') || ph('buka sekarang') || ph('tutup sekarang') ||
          /* C4 (ronde 5, lokal): sinonim "terbuka"/"tertutup". */
          ph('apakah toko terbuka') || ph('toko terbuka') || ph('toko tertutup') ||
          ph('apakah toko tertutup') || w('terbuka') || w('tertutup') ||
          ph('toko buka') || ph('toko tutup') || w('buka') || w('tutup') ||
          /* C6-11 (ronde 6, lokal): pertanyaan status berbahasa Inggris. */
          ph('is the shop open') || ph('are you open') || ph('is shop open') ||
          ph('shop open') || ph('open today')) {
        return 'Maaf, status buka/tutup toko tidak bisa saya cek tanpa server — silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
      }
    }
    // 6a. Jam buka (C1 ronde 4, lokal — samakan dengan server):
    // "jam berapa toko buka?" dijawab jujur tidak tahu, bukan
    // "Jam tidak ada di menu kami". "Batas pesan jam berapa?" bukan
    // soal jam buka — jangan dibajak cabang ini.
    // C6-08 (ronde 6, lokal): "sampai jam berapa bisa pesan?" juga
    // bukan soal jam buka.
    // BH7-B-10 (ronde 7, lokal): cabang jam buka jangan membajak
    // pertanyaan multi-intent (cermin server).
    if ((w('jam') || w('operasional') || ph('kapan buka') || ph('kapan toko buka')) && !w('batas') && !asksOrderDeadlineLocal && !ph('buka puasa') && !hasOtherIntentLocal) {
      return 'Maaf, saya tidak tahu jam buka pastinya — informasinya tidak tersedia di sini. Silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    // 7. Toko jual apa / ada kue apa (harga dari MENU, bukan hardcode baru).
    // "Kue apa yang paling laris?" sudah dijawab cabang 5d di atas.
    if ((ph('jual apa') || ph('ada kue') || ph('kue apa') || ph('menu apa') ||
        ph('daftar kue') || ph('daftar menu') || (w('jual') && w('apa'))) &&
        !w('laris') && !w('laku') && !w('terlaris')) {
      var parts = [];
      Object.keys(MENU).forEach(function (k) { parts.push(MENU[k].name + ' (' + MENU[k].isi + ') ' + fmt(MENU[k].price)); });
      return 'Menu kami: ' + parts.join(', ') + ' per box (harga terakhir diketahui).';
    }
    // 8. Alamat toko (+ link peta).
    if ((w('alamat') || w('lokasi') || ph('di mana toko') || ph('dimana toko') ||
         ph('toko di mana') || ph('toko dimana') || ph('alamat toko') || ph('lokasi toko')) &&
        !w('ongkir') && !w('antar') && !w('kirim')) {
      return 'Alamat kami: Jl. Sersan Abdullah, Sukadana, Lampung Timur. Lihat peta: ' + MAPS_LINK_LOCAL;
    }
    // 9. Cara pesan.
    var howTo = ph('cara pesan') || ph('cara order') || ph('cara beli') || ph('cara pemesanan') ||
      ph('gimana pesan') || ph('bagaimana pesan') || ph('gimana order') || ph('bagaimana order') ||
      ph('gimana belinya') || ph('bagaimana belinya');
    var howToGeneric = (ph('gimana cara') || ph('bagaimana cara')) && !w('bayar') &&
      /* R3-31 (lokal): "bagaimana cara tukar poin?" bukan cara pesan. */
      !w('poin') && !w('point') && !w('tukar') && !w('member');
    if (howTo || howToGeneric) {
      return 'Cara pesan: pilih kue di menu, tekan + Keranjang, lalu Lanjut ke Pembayaran, pilih QRIS atau Transfer DANA, dan kirim bukti transfer lewat WhatsApp ' + CHAT_WA_TEXT + '.';
    }
    // 10. Pertanyaan "siapa/apa ..." yang menyebut nama kue → info kue itu,
    // bukan jawaban pencipta (pengaman negatif, mis. "siapa pencipta kue klepon").
    if ((w('siapa') || w('apa')) && chatCakeId(n)) {
      var cid = chatCakeId(n);
      return CHAT_NAMES[cid] + ' (' + CHAT_ISI[cid] + ') harganya ' + fmt(priceOf(cid)) + ' per box (harga terakhir diketahui).';
    }
    return null;
  }
  function answerLocally(q) {
    var s = String(q || '').toLowerCase();
    var id = chatCakeId(s);
    var basic = answerBasicLocal(q);
    if (basic) return basic;
    // R3-30/R3-45 (lokal): kue-tak-dikenal untuk pola harga/stok dan
    // "apakah ada X" / "jual X" — jawab jujur, bukan generik.
    var unkLocal = localUnknownCakeWords(q);
    // C6-05 (ronde 6, lokal): tanda baca di akhir pertanyaan jangan
    // menggagalkan pencocokan kata utuh ("...masih ada?" — 'ada' di
    // ujung kalimat tertutup '?').
    var sClean = ' ' + s.replace(/[^a-z0-9 ]+/g, ' ') + ' ';
    if (unkLocal.length && /(harga|price|berapa|stok|sisa|habis|tersedia|ready|apakah ada|jual| ada )/.test(sClean)) {
      var foundLocal = localFoundCakes(s);
      if (foundLocal.length) {
        return foundLocal.map(function (k) { return localPriceLine(q, k); }).join(' ') + ' ' + localUnknownNote(unkLocal);
      }
      return 'Maaf, ' + localUnknownNote(unkLocal);
    }
    // C6-01 (ronde 6, lokal): salah ketik nama menu ("kelpon")
    // dipetakan ke kue menu terdekat — dijawab harga kue itu
    // ("Maksudmu Klepon? …"), bukan "tidak ada di menu". Hanya bila
    // tidak ada kue menu yang disebut.
    if (!localFoundCakes(s).length) {
      var nearIdsLocal = localNearMenuCake(q);
      if (nearIdsLocal.length) {
        var nearAnsLocal = 'Maksudmu ' + nearIdsLocal.map(function (k) { return CHAT_NAMES[k]; }).join(' atau ') + '? ' +
          nearIdsLocal.map(function (k) { return localPriceLine(q, k); }).join(' ');
        if (/(harga|price)/.test(s)) return nearAnsLocal;
        return nearAnsLocal + ' Stok tidak bisa saya cek tanpa server — silakan tanya via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
      }
    }
    if (/(harga|price)/.test(s)) {
      var foundPrice = localFoundCakes(s);
      if (foundPrice.length) {
        return foundPrice.map(function (k) { return localPriceLine(q, k); }).join(' ');
      }
      // C6-06 (ronde 6, lokal): cabang harga memeriksa kue-tak-dikenal
      // dulu sebelum mengembalikan daftar harga penuh.
      var unkPriceLocal = localUnknownCakeWords(q);
      if (unkPriceLocal.length) return 'Maaf, ' + localUnknownNote(unkPriceLocal);
      var parts = [];
      Object.keys(MENU).forEach(function (k) { parts.push(CHAT_NAMES[k] + ' ' + fmt(priceOf(k))); });
      return 'Harga kue kami: ' + parts.join(', ') + ' per box (harga terakhir diketahui).';
    }
    // C1 (ronde 5, lokal): "berapa X?" dengan X kue menu — jawab harga
    // kue itu. Dulu pertanyaan ini dijawab lewat cabang kue-tak-dikenal
    // (harga + catatan sampah "Risolnya tidak ada di menu"); sesudah
    // unknownCakeWords diperbaiki, cabang itu kosong untuk kue menu,
    // jadi harga harus dijawab di sini supaya "risolnya berapa?" tidak
    // jatuh ke generik. Tanpa nama kue ("berapa poin saya?") biarkan
    // jatuh ke bawah (generik), jangan daftar harga. Bila pertanyaannya
    // soal STOK ("berapa stok klepon?"), jangan bajak — cabang stok di
    // bawah yang menjawab jujur tidak bisa dicek.
    if (/(berapa)/.test(s) && !/(stok|sisa|habis|tersedia|ready)/.test(s)) {
      var foundBerapa = localFoundCakes(s);
      if (foundBerapa.length) {
        return foundBerapa.map(function (k) { return localPriceLine(q, k); }).join(' ');
      }
    }
    // "Apakah ada klepon?" — kue menu, tanpa kata harga: info kue itu.
    if (/(apakah ada|ada |jual)/.test(s)) {
      var foundAda = localFoundCakes(s);
      if (foundAda.length) {
        return foundAda.map(function (k) { return localPriceLine(q, k); }).join(' ') + ' Stok tidak bisa saya cek tanpa server — silakan tanya via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
      }
    }
    if (/(jam buka|buka jam|jam tutup|tutup jam|jam operasional|buka pukul)/.test(s)) {
      return 'Maaf, saya tidak tahu jam buka pastinya — informasinya tidak tersedia di sini. Silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    if (/(stok|sisa|tersedia|ready|habis)/.test(s)) {
      return 'Maaf, stok tidak bisa saya cek tanpa server — saya tidak tahu sisa stoknya saat ini. Silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    // C1 (ronde 5, lokal): pertanyaan yang menyebut nama kue menu tanpa
    // kata harga/stok ("klepon Rp100 kan?", "kue lapis enak nggak?",
    // "kleponnya masih ada?") — jawab info kue itu seperti server
    // (harga + stok tidak bisa dicek), bukan generik.
    var foundOnly = localFoundCakes(s);
    if (foundOnly.length) {
      return foundOnly.map(function (k) { return localPriceLine(q, k); }).join(' ') + ' Stok tidak bisa saya cek tanpa server — silakan tanya via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    // C6-13 (ronde 6, lokal): cabang bayar/kontak/tier — teks statis,
    // sama dengan server (tidak butuh data server). Kata utuh (\b):
    // "dana" di dalam "Sukadana" bukan soal bayar.
    if (/\b(bayar|qris|dana|transfer|pembayaran)\b/.test(s)) {
      return 'Pembayaran bisa lewat QRIS (TOKO IHSAN) atau transfer DANA ke ' + DANA_NUMBER + '. Setelah transfer, kirim bukti transfer lewat WhatsApp kami.';
    }
    if (/(whatsapp|kontak|hubungi|instagram|nomor|\bwa\b|\big\b)/.test(s)) {
      return 'Chat kami di WhatsApp ' + CHAT_WA_TEXT + ' atau Instagram @nia_cake.sukadana.';
    }
    if (/(tier|member|poin|point|silver|gold|bronze)/.test(s)) {
      return 'Tier member Kedai Kue Nia: Bronze 0–19 poin (diskon 0%), Silver 20–49 poin (diskon 5%), Gold 50+ poin (diskon 10%). Poin didapat 1 poin per Rp10.000 dari pesanan yang diterima. Diskon tier dipakai otomatis di pesananmu berikutnya.';
    }
    if (/(promo|diskon)/.test(s)) {
      if (activePromo) {
        var desc = activePromo.itemId === 'all' ? 'Semua kue' : (MENU[activePromo.itemId] ? MENU[activePromo.itemId].name : 'Kue');
        return 'Promo hari ini: ' + desc + ' diskon ' + activePromo.discountPct + '%.';
      }
      return 'Maaf, promo tidak diketahui tanpa server — saya tidak tahu ada promo aktif atau tidak. Silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    // C6-11 (ronde 6, lokal): 'deliver' (Inggris) juga soal ongkir.
    if (/(ongkir|ongkos kirim|antar|diantar|zona|area|kirim|delivery|deliver)/.test(s)) {
      return 'Yang pasti: Ambil Sendiri gratis (Rp0). Untuk ongkir antar ke daerahmu, saya belum bisa menghitungnya di sini — silakan tanya via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    if (/(alamat|lokasi|dimana|di mana|tempat)/.test(s)) {
      return 'Alamat kami: Jl. Sersan Abdullah, Sukadana, Lampung Timur. Bisa lihat peta di bagian Kontak & Lokasi di bawah.';
    }
    // C6-08 (ronde 6, lokal): "sampai jam berapa bisa pesan?" — frasa
    // longgar, dijawab cabang batas (bukan cara pesan).
    // H22-CUTOFF: batas dinamis dari server (orderCutoff), bukan hardcode.
    if (/(batas|16:00|16\.00|pemesanan hari ini|sampai jam berapa)/.test(s)) {
      return 'Batas pesan untuk hari ini adalah ' + orderCutoff + ' WIB — lewat dari itu pesananmu jadi pre-order besok.';
    }
    if (/(cara pesan|pesan|order|beli|checkout)/.test(s)) {
      return 'Cara pesan: pilih kue di menu, tekan + Keranjang, lalu Lanjut ke Pembayaran. Atau langsung chat WhatsApp ' + CHAT_WA_TEXT + '.';
    }
    if (/(halo|hai|selamat pagi|selamat siang|selamat sore|selamat malam)/.test(s)) {
      return 'Halo! Saya Nia, asisten Kedai Kue Nia. Bisa tanya harga kue, ongkir, stok, atau cara pesan.';
    }
    return 'Maaf, saya tidak tahu jawabannya — informasinya tidak tersedia di sini. Silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
  }
  /* BUG 2026-12-02 ("gabisa scroll qr nyangkut"): scroller chat kini
     #chatScroll (pembungkus riwayat + ringkasan + balasan cepat + area
     bukti), bukan #chatHistory lagi. Helper ini dipakai semua tempat
     yang dulu meng-scroll #chatHistory; fallback ke #chatHistory bila
     pembungkus belum ada (HTML lama). */
  function scrollChatToBottom() {
    var w = $('chatScroll');
    if (w) { w.scrollTop = w.scrollHeight; return; }
    var h = $('chatHistory');
    if (h) h.scrollTop = h.scrollHeight;
  }
  function addChatMsg(text, who, source) {
    var hist = $('chatHistory');
    if (!hist) return;
    var div = document.createElement('div');
    div.className = 'chat-msg ' + who;
    div.textContent = text;
    if (source) {
      var s = document.createElement('span');
      s.className = 'chat-source';
      s.textContent = source;
      div.appendChild(s);
    }
    hist.appendChild(div);
    scrollChatToBottom();
  }
  /* ---- Chat Order (Fitur AI Order, 2026-12-01) ----
     Perluasan widget chat yang sudah ada: pelanggan bisa pesan kue
     lewat chat via POST /api/shop-chat (kontrak
     fitur-ai-order-DESIGN.md Bab 4). Fallback lokal answerLocally
     TETAP dipakai bila server mati/tidak ada, dengan label
     "Mode offline". Harga di kartu ringkasan SELALU dari server
     (draft respons) — klien tidak pernah menghitung harga. Semua
     teks pelanggan dirender via textContent (addChatMsg), tidak
     pernah innerHTML. */
  var CHAT_SESSION_KEY = 'nia-chat-session';
  var CHAT_IDEM_KEY = 'nia-chat-idem-key';
  var chatSessionId = null;
  var chatStage = 'sapa';
  var chatPayInstructions = null;
  var chatProofDataUrl = null;
  var chatIdemKey = null;
  /* C-08: pengunci place_order — klik ganda tombol bayar = 2× POST +
     2 bubble sukses. In-flight: klik kedua saat request berjalan
     diabaikan; done: sesudah order sukses, tombol bayar terkunci sampai
     chat di-reset ("Mulai chat baru") — order yang sama tidak bisa
     dipesan dua kali. Gagal (server/network) membebaskan kunci supaya
     pelanggan bisa coba lagi. */
  var chatPlaceOrderInFlight = false;
  var chatPlaceOrderDone = false;
  /* H4-C-09: pengunci reset chat — klik ganda "Mulai chat baru" = 2× POST
     reset. Pola sama dengan chatPlaceOrderInFlight (C-08): klik kedua
     saat request berjalan diabaikan; gagal membebaskan kunci supaya
     pelanggan bisa coba lagi. */
  var chatResetInFlight = false;
  try { chatSessionId = window.sessionStorage && sessionStorage.getItem(CHAT_SESSION_KEY); } catch (e) { chatSessionId = null; }
  try { chatIdemKey = window.sessionStorage && sessionStorage.getItem(CHAT_IDEM_KEY); } catch (e) { chatIdemKey = null; }
  function newChatUuid() {
    try { if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID(); } catch (e) { /* fallback di bawah */ }
    return 'chat-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
  }
  function ensureChatIdemKey() {
    if (!chatIdemKey) {
      chatIdemKey = newChatUuid();
      try { if (window.sessionStorage) sessionStorage.setItem(CHAT_IDEM_KEY, chatIdemKey); } catch (e) {}
    }
    return chatIdemKey;
  }
  function resetChatIdemKey() {
    chatIdemKey = null;
    try { if (window.sessionStorage) sessionStorage.removeItem(CHAT_IDEM_KEY); } catch (e) {}
  }
  function saveChatSessionId(id) {
    chatSessionId = id || null;
    try {
      if (window.sessionStorage) {
        if (chatSessionId) sessionStorage.setItem(CHAT_SESSION_KEY, chatSessionId);
        else sessionStorage.removeItem(CHAT_SESSION_KEY);
      }
    } catch (e) {}
  }
  function shopChatHeaders(withIdem) {
    var h = { 'Content-Type': 'application/json' };
    try {
      var tok = getSessionToken();
      if (tok) h.Authorization = 'Bearer ' + tok;
    } catch (e) {}
    if (withIdem) h['Idempotency-Key'] = ensureChatIdemKey();
    return h;
  }
  /* Kartu ringkasan dari draft server — harga dari server, bukan
     dihitung klien. Semua teks lewat textContent. */
  function renderChatDraft(draft) {
    var box = $('chatSummary');
    if (!box) return;
    box.textContent = '';
    if (!draft || !draft.items || !draft.items.length) { box.hidden = true; return; }
    var card = document.createElement('div');
    card.className = 'chat-summary-card';
    var title = document.createElement('b');
    title.textContent = 'Ringkasan pesanan';
    card.appendChild(title);
    draft.items.forEach(function (it) {
      var row = document.createElement('div');
      row.className = 'chat-summary-row';
      var name = document.createElement('span');
      name.textContent = (it.qty || 0) + '× ' + (it.name || '') + (it.isi ? ' (' + it.isi + ')' : '');
      var price = document.createElement('b');
      price.textContent = fmt(Number(it.subtotal) || 0);
      row.appendChild(name);
      row.appendChild(price);
      card.appendChild(row);
    });
    function totalRow(label, value, strong) {
      var row = document.createElement('div');
      row.className = 'chat-summary-row' + (strong ? ' chat-summary-total' : '');
      var l = document.createElement('span');
      l.textContent = label;
      var v = document.createElement(strong ? 'b' : 'span');
      v.textContent = fmt(Number(value) || 0);
      row.appendChild(l);
      row.appendChild(v);
      card.appendChild(row);
    }
    totalRow('Subtotal', draft.subtotal, false);
    if (draft.deliveryFee != null && Number(draft.deliveryFee) > 0) totalRow('Ongkir', draft.deliveryFee, false);
    totalRow('Total', draft.total, true);
    box.appendChild(card);
    box.hidden = false;
  }
  /* CHIPS (W-B, F4 toko): `stage` = stage server saat balasan ini
     (data_diri/cara_terima = tahap KETIK: bot minta nama/WA/alamat).
     Dipakai mode "tahap ketik" di bawah — pemanggil tanpa stage (error
     tanpa data) memakai perilaku lama (statis kembali). */
  function renderChatQuickReplies(list, stage) {
    var box = $('chatQuickReplies');
    if (!box) return;
    /* BUG 2026-12-02 (laporan user "mau pesan / lihat menu double atas
       bawah"): chip statis #chatChips SELALU tampil, sementara balasan
       dinamis #chatQuickReplies muncul DI ATASNYA — label yang sama
       ("Mau pesan", "Lihat menu") terlihat dobel. Aturan: hanya SATU
       baris chip yang tampil — chip dinamis menutupi chip statis,
       chip statis kembali tampil bila tidak ada balasan dinamis. */
    var chips = $('chatChips');
    box.textContent = '';
    /* CHIPS (W-B, F4 toko) — mode "tahap ketik": server mengirim
       quickReplies [] di data_diri/cara_terima (minta nama/WA/alamat).
       Chip statis "Mau pesan" BUKAN jawaban atas pertanyaan itu dan
       teksnya bisa ditelan server sebagai nama (F4 server) — jadi
       sembunyikan KEDUA baris chip di tahap ini, bukan kembalikan
       statis. [] di luar tahap ketik tetap mengembalikan statis. */
    if (Array.isArray(list) && !list.length && (stage === 'data_diri' || stage === 'cara_terima')) {
      box.hidden = true;
      if (chips) chips.hidden = true;
      return;
    }
    if (!list || !list.length) { box.hidden = true; if (chips) chips.hidden = false; return; }
    list.forEach(function (text) {
      if (typeof text !== 'string' || !text.trim()) return;
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chat-chip';
      chip.textContent = text;
      /* C-08: pengunci per chip — klik ganda = 2× POST + 2 bubble user.
         Bendera TIDAK dilepas bila chip sudah diganti chip baru oleh
         render ulang sesudah respons (chip lama terlepas dari DOM);
         hanya dilepas bila chip masih terhubung (respons tidak datang /
         chip tidak di-render ulang) supaya pelanggan bisa coba lagi. */
      var chipSent = false;
      chip.addEventListener('click', function () {
        if (chipSent) return;
        chipSent = true;
        chip.disabled = true;
        var p = sendChatMessage(text);
        if (p && typeof p.then === 'function') {
          p.then(function () { if (chip.isConnected) { chipSent = false; chip.disabled = false; } },
            function () { if (chip.isConnected) { chipSent = false; chip.disabled = false; } });
        } else if (chip.isConnected) { chipSent = false; chip.disabled = false; }
      });
      box.appendChild(chip);
    });
    box.hidden = !box.children.length;
    if (chips) chips.hidden = !box.hidden;
  }
  function renderChatResetButton() {
    var box = $('chatQuickReplies');
    if (!box) return;
    box.textContent = '';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chat-chip';
    btn.textContent = 'Mulai chat baru';
    btn.addEventListener('click', function () { resetChatOrder(); });
    box.appendChild(btn);
    box.hidden = false;
    /* BUG 2026-12-02: tombol "Mulai chat baru" juga balasan dinamis —
       sembunyikan chip statis supaya tidak dobel (lihat
       renderChatQuickReplies). */
    var chips = $('chatChips');
    if (chips) chips.hidden = true;
  }
  /* Stage -> visibilitas area bukti / tombol saldo. Bukti hanya di
     stage bayar_bukti dengan instruksi QRIS/DANA. */
  function applyChatStage(stage, payInstructions) {
    chatStage = stage || 'sapa';
    chatPayInstructions = payInstructions || null;
    var proofRow = $('chatProofRow');
    var saldoBtn = $('chatSaldoPay');
    var payInfo = $('chatPayInfo');
    var qrisImg = $('chatQrisImg');
    if (!proofRow) return;
    var isProof = chatStage === 'bayar_bukti' && chatPayInstructions &&
      (chatPayInstructions.method === 'qris' || chatPayInstructions.method === 'dana');
    var isSaldo = chatStage === 'bayar' && chatPayInstructions && chatPayInstructions.method === 'saldo';
    proofRow.hidden = !isProof && !isSaldo;
    if (saldoBtn) saldoBtn.hidden = !isSaldo;
    if (payInfo) {
      payInfo.textContent = '';
      if (isProof) {
        var methodLabel = chatPayInstructions.method === 'qris' ? 'QRIS' : 'Transfer DANA';
        var info = 'Total yang dibayar ' + fmt(Number(chatPayInstructions.total) || 0) + ' via ' + methodLabel + '.';
        if (chatPayInstructions.method === 'dana' && chatPayInstructions.danaNumber) {
          info += ' Nomor DANA: ' + chatPayInstructions.danaNumber + '.';
        }
        info += ' Silakan transfer, lalu upload foto buktinya di bawah ini.';
        payInfo.textContent = info;
      } else if (isSaldo) {
        payInfo.textContent = 'Total ' + fmt(Number(chatPayInstructions.total) || 0) + ' akan dibayar dengan saldo member.';
      }
    }
    if (qrisImg) {
      if (isProof && chatPayInstructions.method === 'qris' && chatPayInstructions.qrisImage) {
        qrisImg.src = chatPayInstructions.qrisImage;
        qrisImg.hidden = false;
      } else {
        qrisImg.hidden = true;
        qrisImg.removeAttribute('src');
      }
    }
    if (!isProof) {
      chatProofDataUrl = null;
      var fileInput = $('chatProofFile');
      if (fileInput) fileInput.value = '';
    }
  }
  function handleShopChatResponse(d) {
    if (!d) throw new Error('shop-chat-empty');
    if (d.sessionId) saveChatSessionId(d.sessionId);
    var reply = typeof d.reply === 'string' && d.reply.trim() ? d.reply.trim() : null;
    if (!reply) throw new Error('shop-chat-empty');
    var src = d.source === 'gemini' ? 'Jawaban AI (Gemini)'
      : (d.source === 'rules' ? 'Jawaban aturan toko' : null);
    renderChatDraft(d.draft || null);
    if (d.stage === 'selesai') {
      renderChatResetButton();
    } else {
      renderChatQuickReplies(d.quickReplies || null, d.stage);
    }
    applyChatStage(d.stage, d.payInstructions || null);
    return { reply: reply, source: src };
  }
  function postShopChat(body, withIdem) {
    /* W4b-P12: fetch TANPA timeout membuat indikator "mengetik…" bisa
       menempel selamanya bila server tidak pernah merespons (satu-satunya
       jalur "agen diam" di chat toko). Abort 60 dtk — promise reject
       lalu sendChatMessage menampilkan jawaban lokal (Mode offline). */
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = null;
    if (ctrl) timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 60000);
    /* C-11: batas waktu cadangan bila AbortController tidak ada (webview
       sangat lawas) — tanpa ini tidak ada timeout sama sekali dan
       "mengetik…" menempel selamanya. Race 60 dtk menolak janji supaya
       sendChatMessage menampilkan jawaban lokal (Mode offline), sama
       seperti jalur abort normal. */
    var fallbackTimer = null;
    var opts = {
      method: 'POST',
      headers: shopChatHeaders(withIdem),
      body: JSON.stringify(body)
    };
    if (ctrl) opts.signal = ctrl.signal;
    var req = fetch('/api/shop-chat', opts);
    var raced = req;
    if (!ctrl) {
      raced = Promise.race([req, new Promise(function (resolve, reject) {
        fallbackTimer = setTimeout(function () { reject(new Error('shop-chat-timeout')); }, 60000);
      })]);
    }
    return raced.then(function (r) {
      if (timer) clearTimeout(timer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      return r.json().then(function (d) {
        if (!r.ok) {
          var err = new Error('shop-chat-' + r.status);
          err.status = r.status;
          err.serverError = d && typeof d.error === 'string' ? d.error : null;
          err.data = d;
          throw err;
        }
        return d;
      });
    }, function (e) {
      if (timer) clearTimeout(timer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      throw e;
    });
  }
  /* Aksi chat: confirm / place_order / reset. place_order memakai
     Idempotency-Key yang dipakai ulang sampai 201 definitif. */
  function sendChatAction(action, extra) {
    var body = { sessionId: chatSessionId, action: action };
    if (extra) {
      if (extra.proof) body.proof = extra.proof;
      if (extra.paymentKey) body.paymentKey = extra.paymentKey;
    }
    var isPlace = action === 'place_order';
    return postShopChat(body, isPlace)
      .then(function (d) {
        if (isPlace) {
          resetChatIdemKey();
          var order = d && d.order;
          var code = order && (order.id || order.code || order.orderId);
          var msg = 'Pesananmu sudah tercatat!' + (code ? ' Kode pesanan: ' + code + '.' : '') +
            ' Status: menunggu persetujuan pemilik. Kami hubungi via WhatsApp kalau sudah dikonfirmasi.';
          addChatMsg(msg, 'bot');
          renderChatDraft(null);
          renderChatResetButton();
          applyChatStage('selesai', null);
          return d;
        }
        if (action === 'reset') {
          saveChatSessionId(d.sessionId || null);
        }
        var handled = handleShopChatResponse(d);
        addChatMsg(handled.reply, 'bot', handled.source);
        return d;
      })
      .catch(function (err) {
        if (err && err.serverError) {
          addChatMsg(err.serverError, 'bot');
          if (err.data) {
            renderChatDraft(err.data.draft || null);
            renderChatQuickReplies(err.data.quickReplies || null, err.data.stage);
            applyChatStage(err.data.stage || chatStage, err.data.payInstructions || null);
          }
          return null;
        }
        throw err;
      });
  }
  function resetChatOrder() {
    /* H4-C-09: klik kedua saat reset masih berjalan diabaikan. */
    if (chatResetInFlight) return;
    chatResetInFlight = true;
    /* C-08: chat baru = kunci place_order dibebaskan. */
    chatPlaceOrderDone = false;
    chatPlaceOrderInFlight = false;
    chatProofDataUrl = null;
    var fileInput = $('chatProofFile');
    if (fileInput) fileInput.value = '';
    var resetP = sendChatAction('reset');
    resetP.then(function () { chatResetInFlight = false; }, function () { chatResetInFlight = false; });
    resetP.catch(function () {
      chatResetInFlight = false;
      saveChatSessionId(null);
      renderChatDraft(null);
      renderChatQuickReplies(null);
      applyChatStage('sapa', null);
      addChatMsg('Halo! Saya Nia. Tanya harga, ongkir, atau stok kue — atau pesan langsung, misal \'2 box klepon\'.', 'bot');
    });
  }
  function placeChatOrderWithSaldo() {
    /* C-08: klik ganda "Bayar dengan saldo" = 2× place_order + 2 bubble. */
    if (chatPlaceOrderInFlight || chatPlaceOrderDone) return;
    chatPlaceOrderInFlight = true;
    var saldoBtn = $('chatSaldoPay');
    if (saldoBtn) saldoBtn.disabled = true;
    addChatMsg('Bayar dengan saldo', 'user');
    var saldoP = sendChatAction('place_order', { paymentKey: ensureChatIdemKey() });
    saldoP.then(function (d) {
      chatPlaceOrderInFlight = false;
      if (d && d.order) { chatPlaceOrderDone = true; if (saldoBtn) saldoBtn.disabled = true; }
      else if (saldoBtn) saldoBtn.disabled = false;
    }, function () {
      chatPlaceOrderInFlight = false;
      if (saldoBtn) saldoBtn.disabled = false;
    });
    saldoP.catch(function () {
        addChatMsg('Maaf, pembayaran saldo gagal diproses. Silakan coba lagi atau chat WhatsApp ' + CHAT_WA_TEXT + ' ya.', 'bot');
      });
  }
  function sendChatMessage(text) {
    var q = String(text || '').trim();
    if (!q) return;
    addChatMsg(q, 'user');
    var typing = document.createElement('div');
    typing.className = 'chat-msg bot typing';
    typing.textContent = 'mengetik…';
    $('chatHistory').appendChild(typing);
    scrollChatToBottom();
    function done(answer, source) {
      if (typing.parentNode) typing.parentNode.removeChild(typing);
      addChatMsg(answer, 'bot', source);
    }
    /* CHIPS (W-B, F7): jalur tanpa fetch sama seperti offline di
       bawah — hapus chip dinamis lama sebelum jawaban lokal. */
    if (typeof fetch !== 'function') { renderChatQuickReplies(null); done(answerLocally(q), null); return; }
    return postShopChat({ sessionId: chatSessionId, message: q }, false)
      .then(function (d) {
        var handled = handleShopChatResponse(d);
        done(handled.reply, handled.source);
      })
      .catch(function (err) {
        if (err && err.serverError) {
          done(err.serverError, null);
          if (err.data) {
            renderChatDraft(err.data.draft || null);
            renderChatQuickReplies(err.data.quickReplies || null, err.data.stage);
            applyChatStage(err.data.stage || chatStage, err.data.payInstructions || null);
          }
          return;
        }
        /* CHIPS (W-B, F7): jalur offline (fetch gagal/timeout) dulu
           TIDAK memanggil renderChatQuickReplies, sehingga chip dinamis
           lama (mis. ["QRIS","Transfer DANA"]) tertinggal padahal
           balasan offline tidak menjawab pertanyaan tahap itu. Hapus
           chip lama — renderChatQuickReplies(null) mengembalikan chip
           statis, sesuai "chip lama dihapus lalu diperbarui". */
        renderChatQuickReplies(null);
        done(answerLocally(q) + ' Kalau mau pesan langsung, bisa juga chat WhatsApp ' + CHAT_WA_TEXT + ' ya.',
          'Mode offline — jawaban dari info toko');
      });
  }
  function sendChat(presetText) {
    /* Dipakai juga sebagai handler klik #chatSend — argumen pertama
       saat itu adalah Event klik, BUKAN teks: preset hanya sah bila
       string (chip cepat / quickReply memanggil dengan string). */
    var input = $('chatInput');
    var q = (typeof presetText === 'string') ? presetText.trim() : (input ? (input.value || '').trim() : '');
    if (!q) return;
    if (input) input.value = '';
    /* H3-C-09: kembalikan janji sendChatMessage supaya pemanggil (chip
       preset) bisa mengunci chip sampai respons tiba. */
    return sendChatMessage(q);
  }
  /* ---- panel chat sebagai lembaran bawah penuh di HP ----
     Bug: panel lama menempel di bottom layout viewport (216px), jadi
     saat keyboard HP terbuka panel melayang di tengah layar dan konten
     halaman (chip, foto) tembus di sekelilingnya; area pesan kosong
     besar karena tidak ada sapaan. Perbaikan: di HP panel jadi bottom
     sheet selebar layar berlatar opak; tingginya mengikuti
     visualViewport (menyusut saat keyboard terbuka) supaya baris
     input selalu duduk tepat di atas keyboard. Di desktop panel tetap
     kartu melayang seperti semula. */
  var chatPanelEl = $('chatPanel');
  var chatGreeted = false;
  function greetChat() {
    if (chatGreeted) return;
    chatGreeted = true;
    var hist = $('chatHistory');
    if (hist && !hist.children.length) {
      addChatMsg('Halo! Saya Nia. Tanya harga, ongkir, atau stok kue — atau pesan langsung, misal \'2 box klepon\'.', 'bot');
    }
  }
  function fitChatPanel() {
    if (!chatPanelEl || chatPanelEl.hidden) return;
    if (window.innerWidth > 640) {
      chatPanelEl.style.top = ''; chatPanelEl.style.height = ''; chatPanelEl.style.bottom = '';
      return;
    }
    var vv = window.visualViewport;
    if (vv) {
      chatPanelEl.style.bottom = 'auto';
      chatPanelEl.style.top = Math.max(0, vv.offsetTop) + 'px';
      chatPanelEl.style.height = Math.max(180, vv.height) + 'px';
    }
  }
  function clearChatPanelFit() {
    if (!chatPanelEl) return;
    chatPanelEl.style.top = ''; chatPanelEl.style.height = ''; chatPanelEl.style.bottom = '';
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', fitChatPanel);
    window.visualViewport.addEventListener('scroll', fitChatPanel);
  }
  window.addEventListener('resize', fitChatPanel);
  window.addEventListener('orientationchange', function () { setTimeout(fitChatPanel, 120); });
  $('chatToggle').addEventListener('click', function () {
    var panel = $('chatPanel');
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      greetChat();
      fitChatPanel();
      try { $('chatInput').focus({ preventScroll: true }); } catch (e) { $('chatInput').focus(); }
    } else {
      clearChatPanelFit();
    }
  });
  $('chatClose').addEventListener('click', function () { clearChatPanelFit(); $('chatPanel').hidden = true; });
  $('chatInput').addEventListener('focus', fitChatPanel);
  $('chatSend').addEventListener('click', sendChat);
  $('chatInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); sendChat(); }
  });
  /* Chip cepat di atas input (Chat Order): "Mau pesan"/"Lihat menu"
     mengirim pesan itu ke chat; "Lacak pesanan" menutup panel dan
     menggulir ke bagian Lacak Pesanan (#lacak). */
  (function wireChatChips() {
    var chips = document.querySelectorAll('[data-chat-chip]');
    for (var i = 0; i < chips.length; i++) {
      chips[i].addEventListener('click', function () {
        var chip = this;
        var text = chip.getAttribute('data-chat-chip');
        if (text === 'Lacak pesanan') {
          clearChatPanelFit();
          $('chatPanel').hidden = true;
          var target = document.getElementById('lacak') || document.querySelector('footer') || document.body;
          if (target && target.scrollIntoView) target.scrollIntoView();
          return;
        }
        /* H3-C-09: pengunci per chip seperti renderChatQuickReplies (C-08)
           — klik ganda sebelumnya mengirim 2× POST + 2 bubble user.
           Bendera disimpan di elemen (bukan var loop) dan hanya dilepas
           bila chip masih terhubung sesudah respons. BEDA dengan
           quickReply: chip preset STATIS (tidak diganti render ulang),
           jadi kunci juga ditahan minimal 1 dtk — tanpa ini respons
           cepat (<50 ms) sudah melepas kunci sebelum klik ganda kedua
           tiba. */
        if (chip._chipSent) return;
        chip._chipSent = true;
        chip.disabled = true;
        var chipSentAt = Date.now();
        var releaseChip = function () {
          var wait = Math.max(0, 1000 - (Date.now() - chipSentAt));
          setTimeout(function () { if (chip.isConnected) { chip._chipSent = false; chip.disabled = false; } }, wait);
        };
        var p = sendChat(text);
        if (p && typeof p.then === 'function') {
          p.then(releaseChip, releaseChip);
        } else { releaseChip(); }
      });
    }
  })();
  /* Upload bukti transfer (Chat Order): hanya dibaca saat stage
     bayar_bukti; file > 5 MB ditolak di klien sebelum dikirim. */
  var chatProofFileEl = $('chatProofFile');
  if (chatProofFileEl) {
    chatProofFileEl.addEventListener('change', function () {
      var file = chatProofFileEl.files && chatProofFileEl.files[0];
      chatProofDataUrl = null;
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        addChatMsg('Ukuran foto bukti maksimal 5 MB — silakan pilih foto yang lebih kecil.', 'bot');
        chatProofFileEl.value = '';
        return;
      }
      if (typeof FileReader === 'function') {
        var reader = new FileReader();
        reader.onload = function () { chatProofDataUrl = reader.result; };
        reader.onerror = function () { chatProofDataUrl = null; };
        reader.readAsDataURL(file);
      }
    });
  }
  var chatProofSendEl = $('chatProofSend');
  if (chatProofSendEl) {
    chatProofSendEl.addEventListener('click', function () {
      /* C-08: klik ganda "Saya sudah transfer" = 2× place_order + 2 bubble. */
      if (chatPlaceOrderInFlight || chatPlaceOrderDone) return;
      chatPlaceOrderInFlight = true;
      chatProofSendEl.disabled = true;
      addChatMsg('Saya sudah transfer', 'user');
      var extra = {};
      if (chatProofDataUrl) extra.proof = chatProofDataUrl;
      var proofP = sendChatAction('place_order', extra);
      proofP.then(function (d) {
        chatPlaceOrderInFlight = false;
        if (d && d.order) { chatPlaceOrderDone = true; chatProofSendEl.disabled = true; }
        else chatProofSendEl.disabled = false;
      }, function () {
        chatPlaceOrderInFlight = false;
        chatProofSendEl.disabled = false;
      });
      proofP.catch(function () {
        addChatMsg('Maaf, pesanan belum bisa dibuat. Silakan coba lagi atau chat WhatsApp ' + CHAT_WA_TEXT + ' ya.', 'bot');
      });
    });
  }
  var chatSaldoPayEl = $('chatSaldoPay');
  if (chatSaldoPayEl) {
    chatSaldoPayEl.addEventListener('click', function () { placeChatOrderWithSaldo(); });
  }

  /* diekspos untuk pengetesan */
  window.KueNia = {
    MENU: MENU, fmt: fmt, label: label, cartCount: cartCount,
    cartTotal: cartTotal, buildPaymentMessage: buildPaymentMessage,
    waLink: waLink, cart: cart, addToCart: addToCart, setQty: setQty,
    updateOrderLink: updateOrderLink, updateProofLink: updateProofLink,
    getStock: function () { return stockMap; }, refreshStock: fetchStock,
    applyStock: applyStock, allStockOut: allStockOut, maxQty: maxQty,
    getProof: function () { return proofDataUrl; }, setProof: setProof,
    getOrderId: function () { return lastOrderId; }, setOrderId: setOrderId,
    getPayMethod: function () { return payMethod; },
    getSaldoBalance: function () { return saldoBalance; },
    refreshSaldo: loadSaldo,
    getSaldoPayment: getSaldoPayment,
    refreshNotifyReady: loadNotifyReady,
    renderNotifyButtons: renderNotifyButtons,
    resetPaidButton: resetPaidButton, clearCartAfterPayment: clearCartAfterPayment,
    retryOrder: retryOrder,
    trackOrder: trackOrder, statusLabel: statusLabel,
    getPromo: function () { return activePromo; }, refreshPromos: fetchPromos,
    refreshPrices: fetchPrices,
    priceOf: priceOf, applyPromo: applyPromo,
    renderPromoBanner: renderPromoBanner,
    formatCountdown: formatCountdown, updatePromoCountdown: updatePromoCountdown,
    getPromoEndMs: function () { return promoEndMs; },
    refreshOrderToasts: fetchOrderToasts, showNextOrderToast: showNextOrderToast,
    stopOrderToasts: stopOrderToasts,
    getOrderToastQueue: function () { return orderToastQueue.slice(); },
    getFreeShipThreshold: function () { return freeShipThreshold; },
    refreshShopSettings: fetchShopSettings, renderShipProgress: renderShipProgress,
    getShopClosed: function () { return shopClosed; },
    applyShopSettings: applyShopSettings,
    applyShopClosed: applyShopClosed,
    refreshCakePhotos: fetchCakePhotos, applyCakePhotos: applyCakePhotos,
    getCakePhotos: function () { return cakePhotoMap; },
    refreshBestSeller: fetchBestSeller, getBestSeller: function () { return bestSellerId; },
    reorderFromTracked: reorderFromTracked, getTrackedOrder: function () { return trackedOrder; },
    shareText: shareText, shareUrl: shareUrl,
    normalizeWa: normalizeWa, validWa: validWa,
    getSender: function () { return ($('paySender').value || '').trim(); },
    getWa: function () { return normalizeWa($('payWa').value || ''); },
    getFulfil: function () { return fulfilChoice; },
    getVoucher: function () { return appliedVoucher; },
    isVoucherUnverified: function () { return voucherUnverified; },
    redeemVoucher: redeemVoucher, cancelVoucher: cancelVoucher,
    validateStoredVoucher: validateStoredVoucher,
    refreshQuickOrderOptions: refreshQuickOrderOptions,
    cartTotals: cartTotals, syncVoucherUI: syncVoucherUI,
    showPriceChangedWarning: showPriceChangedWarning,
    getExpectedTotal: getExpectedTotal,
    getDelivery: function () { return deliveryChoice; },
    totals: totals, fulfilLabel: fulfilLabel,
    refreshZones: fetchZones, refreshReviews: fetchReviews, refreshRelated: fetchRelated,
    getZones: function () { return zonesList; },
    getMenuFilter: function () { return menuFilter; },
    applyMenuFilter: filterMenu,
    updateCutoff: updateCutoff, wibMinutesNow: wibMinutesNow, isPastCutoff: isPastCutoff,
    getOrderCutoff: function () { return orderCutoff; }, fetchOrderCutoff: fetchOrderCutoff, /* H22-CUTOFF */
    selectFulfil: selectFulfil,
    refreshSubscriptions: probeSubscriptions,
    refreshAccountFeature: probeAccountFeature,
    recordVisit: recordVisit,
    hideIntro: hideIntro,
    updateHeroParallax: updateHeroParallax, clearHeroParallax: clearHeroParallax,
    heroParallaxMode: function () { return heroSdaSupported ? 'sda' : 'js'; },
    fetchAccountPoints: fetchAccountPoints,
    getReviewPhoto: function () { return reviewPhotoDataUrl; },
    setReviewPhoto: setReviewPhoto,
    getTheme: getTheme, setTheme: setTheme, initTheme: initTheme,
    askLocally: answerLocally, sendChat: sendChat, sendChatMessage: sendChatMessage, fitChatPanel: fitChatPanel,
    getChatSessionId: function () { return chatSessionId; },
    getChatStage: function () { return chatStage; },
    chatAction: sendChatAction, resetChatOrder: resetChatOrder,
    placeChatOrderWithSaldo: placeChatOrderWithSaldo,
    getAccount: function () { return currentAccount; },
    getSessionToken: getSessionToken, restoreSession: restoreSession,
    logoutAccount: logoutAccount, showLoggedIn: showLoggedIn,
    reloadSessionFromStorage: reloadSessionFromStorage,
    handleOrderSessionExpired: handleOrderSessionExpired,
    tierInfo: tierInfo, renderTierInto: renderTierInto,
    renderMemberCard: renderMemberCard, renderMemberPill: renderMemberPill,
    tierFromPoints: tierFromPoints, memberTierInfo: memberTierInfo,
    setDelivery: setDeliveryMethod, syncDeliveryUI: syncDeliveryUI,
    fulfilText: fulfilText, renderTrackSteps: renderTrackSteps,
    minBasePrice: minBasePrice,
    /* C5/C6/C7 (ronde 4, diekspos untuk pengetesan): */
    saveCheckoutDraft: saveCheckoutDraft, restoreCheckoutDraft: restoreCheckoutDraft,
    clearCheckoutDraft: clearCheckoutDraft, getCheckoutDraft: getCheckoutDraft,
    markServerLost: markServerLost, isServerLost: function () { return serverLost; },
    isServerReachable: function () { return serverReachable; },
    notifyOrderFailed: notifyOrderFailed, notifyOrderRejected: notifyOrderRejected, applyServerLostState: applyServerLostState,
    isValidOrderId: isValidOrderId, reloadOrderIdFromStorage: reloadOrderIdFromStorage,
    isMenuId: isMenuId
  };
})();
