/* Kedai Kue Nia — keranjang belanja, cari kue, menu HP, form pesan.
   Semua tombol penting dibuat dengan tautan biasa atau JavaScript sederhana,
   jadi tetap berfungsi. Logika murni (harga, total, pesan WA) diekspos di
   window.KueNia supaya bisa dites. */
(function () {
  'use strict';

  /* tandai bahwa JavaScript jalan — CSS hanya menyembunyikan elemen
     .reveal kalau kelas ini ada (kalau JS mati, semua tetap terlihat) */
  document.documentElement.classList.add('js');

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

  /* ---- pembayaran: QRIS / Transfer DANA ----
     ISI DI SINI: nomor DANA toko (contoh: '085758981324').
     Foto QRIS dipasang di panel QRIS pada index.html (images/qris.jpg). */
  var DANA_NUMBER = '085788525365';
  var payMethod = 'qris';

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
    $('breakVoucherRow').hidden = !appliedVoucher;
    if (appliedVoucher) {
      $('breakVoucherCode').textContent = '(' + appliedVoucher.code + ')';
      $('breakVoucher').textContent = '−' + fmt(t.voucherDiscount);
    }
    syncVoucherUI();
    var feeRow = $('breakFeeRow');
    feeRow.hidden = deliveryChoice.method !== 'antar';
    if (deliveryChoice.method === 'antar') {
      $('breakFeeZone').textContent = t.zoneName ? '(' + t.zoneName + ')' : '';
      $('breakFee').textContent = fmt(t.deliveryFee);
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
    updateProofLink();
  }
  /* tautan WA bukti transfer: alamat lengkap sudah terpasang di HTML sejak
     halaman dimuat, diperbarui setiap keranjang/nama/catatan/metode berubah,
     supaya ketukan pengguna langsung membuka tautan (bukan klik buatan JS). */
  function updateProofLink() {
    var name = ($('cartNama').value || '').trim();
    var notes = ($('cartNotes').value || '').trim();
    var sender = ($('paySender').value || '').trim();
    var wa = normalizeWa($('payWa').value || '');
    $('proofBtn').href = waLink(buildPaymentMessage(cart, name, notes, payMethod, sender, wa));
  }
  function buildPaymentMessage(cart, name, notes, method, sender, wa) {
    var lines = ['Halo Kedai Kue Nia! Saya ' + (name || 'Pelanggan') + '. Saya mau pesan:'];
    var id, promoNames = [];
    for (id in cart) {
      if (!MENU[id] || !cart[id]) continue;
      lines.push('- ' + MENU[id].name + ' x' + cart[id] + ' = ' + fmt(priceOf(id) * cart[id]));
      if (promoOf(id)) promoNames.push(MENU[id].name);
    }
    var t = totals();
    lines.push('Total: ' + fmt(t.total) + '.');
    if (promoNames.length && activePromo) {
      lines.push('Promo ' + activePromo.discountPct + '% untuk ' + promoNames.join(', ') + ' sudah termasuk di total.');
    }
    lines.push('Untuk: ' + fulfilLabel() + '.');
    if (appliedVoucher) {
      lines.push('Voucher ' + appliedVoucher.code + ' (' + appliedVoucher.discountPct + '%): potongan ' + fmt(t.voucherDiscount) + '.');
    }
    if (deliveryChoice.method === 'antar') {
      lines.push('Diantar ke ' + (t.zoneName || 'area') + ' (+' + fmt(t.deliveryFee) + ').');
    } else {
      lines.push('Ambil sendiri.');
    }
    lines.push('Saya sudah bayar via ' + (method === 'qris' ? 'QRIS' : 'Transfer DANA') + '.');
    if (sender) lines.push('Atas nama pengirim: ' + sender + '.');
    if (wa) lines.push('Nomor WhatsApp: ' + wa + '.');
    lines.push('Bukti transfer saya lampirkan di chat ini.');
    if (lastOrderId) lines.push('Kode pesanan: ' + lastOrderId + '.');
    if (notes) lines.push('Catatan: ' + notes);
    return lines.join('\n');
  }
  /* ---- logika murni (tanpa DOM) ---- */
  function fmt(n) { return 'Rp' + n.toLocaleString('id-ID'); }
  function label(id) {
    var m = MENU[id];
    return m.name + ' (' + m.isi + ') - ' + fmt(m.price);
  }
  function cartCount(cart) {
    var n = 0, id;
    for (id in cart) n += cart[id];
    return n;
  }
  function cartTotal(cart) {
    var t = 0, id;
    for (id in cart) if (MENU[id]) t += priceOf(id) * cart[id];
    return t;
  }
  function waLink(message) {
    return 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(message);
  }

  /* ---- state keranjang (disimpan supaya tidak hilang saat refresh) ---- */
  var cart = {};
  try {
    var saved = window.localStorage && localStorage.getItem('nia-cart');
    if (saved) {
      var parsed = JSON.parse(saved);
      var id;
      for (id in parsed) {
        if (MENU[id] && parsed[id] > 0) cart[id] = Math.min(99, Math.floor(parsed[id]));
      }
    }
  } catch (e) { cart = {}; }
  function save() {
    try { localStorage.setItem('nia-cart', JSON.stringify(cart)); } catch (e) {}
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
  var lastOrderId = null;
  try {
    var savedOrder = window.localStorage && localStorage.getItem('nia-last-order');
    if (savedOrder) lastOrderId = String(savedOrder);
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
    lastOrderId = id || null;
    try {
      if (lastOrderId) localStorage.setItem('nia-last-order', lastOrderId);
    } catch (e) {}
    renderOrderCode();
    updateProofLink();
    // Checkout selesai: voucher sudah dipakai pesanan ini (pemakaian
    // berkurang di server saat pesanan dibuat), jadi jangan ikut ke
    // pesanan berikutnya.
    if (id) cancelVoucher();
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
  /* Indikator langkah pesanan (Fitur 8): Diterima -> Diproses -> Packing
     -> Siap Diambil / Siap Diantar. Tahap akhir mengikuti status pesanan
     (atau cara pengiriman kalau status masih di tahap awal). */
  function renderTrackSteps(o) {
    var stepsEl = $('trackSteps');
    var isStage = ['diterima', 'diproses', 'packing', 'siap-diambil', 'siap-diantar'].indexOf(o.status) !== -1;
    if (!isStage) { stepsEl.hidden = true; stepsEl.innerHTML = ''; return; }
    var finalLabel = o.status === 'siap-diantar' ? 'Siap Diantar'
      : o.status === 'siap-diambil' ? 'Siap Diambil'
      : (o.delivery && o.delivery.method === 'antar' ? 'Siap Diantar' : 'Siap Diambil');
    var finalStatus = finalLabel === 'Siap Diantar' ? 'siap-diantar' : 'siap-diambil';
    var steps = [
      { key: 'diterima', label: 'Diterima' },
      { key: 'diproses', label: 'Diproses' },
      { key: 'packing', label: 'Packing' },
      { key: finalStatus, label: finalLabel }
    ];
    var curIdx = 0;
    steps.forEach(function (st, i) { if (st.key === o.status) curIdx = i; });
    stepsEl.innerHTML = steps.map(function (st, i) {
      var cls = i < curIdx ? 'done' : (i === curIdx ? 'now' : '');
      return '<span class="track-step ' + cls + '">' + st.label + '</span>';
    }).join('<span class="track-arrow">→</span>');
    stepsEl.hidden = false;
  }
  /* Pesanan yang sedang dilacak (untuk tombol "Beli Lagi"). */
  var trackedOrder = null;
  function trackOrder(code) {
    var msg = $('trackMsg'), result = $('trackResult');
    msg.hidden = true; result.hidden = true;
    if (typeof fetch !== 'function') {
      msg.textContent = 'Pelacakan butuh server demo — bagian ini hanya jalan saat toko dibuka lewat link demo, bukan situs statis.';
      msg.hidden = false;
      return Promise.resolve(null);
    }
    return fetch('/api/order/' + encodeURIComponent(code))
      .then(function (r) {
        if (r.status === 404) throw new Error('not-found');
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
        $('trackTime').textContent = 'Dipesan: ' + new Date(o.createdAt).toLocaleString('id-ID')
          + (o.fulfilLabel ? ' · Untuk: ' + o.fulfilLabel : '');
        renderTrackSteps(o);
        // Form ulasan: hanya untuk pesanan yang sudah diterima dan belum diulas.
        var form = $('reviewForm'), done = $('reviewDone');
        if (o.status === 'diterima' && !o.reviewed) {
          trackedOrderId = o.id; reviewRating = 0; paintStars(0);
          $('reviewComment').value = '';
          $('reviewMsg').hidden = true;
          form.hidden = false; done.hidden = true;
        } else {
          form.hidden = true;
          done.hidden = !(o.status === 'diterima' && o.reviewed);
        }
        trackedOrder = o;
        $('reorderBtn').hidden = false;
        $('reorderMsg').hidden = true;
        result.hidden = false;
        return o;
      })
      .catch(function (e) {
        trackedOrder = null;
        $('reorderBtn').hidden = true;
        $('reorderMsg').hidden = true;
        if (e && e.message === 'not-found') {
          msg.textContent = 'Kode tidak ditemukan, periksa lagi.';
        } else {
          msg.textContent = 'Pelacakan butuh server demo — bagian ini hanya jalan saat toko dibuka lewat link demo, bukan situs statis.';
        }
        msg.hidden = false;
        return null;
      });
  }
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
    var added = [], skipped = [];
    trackedOrder.items.forEach(function (it) {
      var m = MENU[it.id];
      if (!m) { skipped.push(it.name || it.id); return; }
      var s = stockOf(it.id);
      if (s != null && s <= 0) { skipped.push(m.name + ' (stok habis)'); return; }
      var qty = Math.min(Math.max(1, Math.floor(Number(it.qty)) || 1), s == null ? 99 : s);
      cart[it.id] = Math.min(99, (cart[it.id] || 0) + qty);
      added.push(m.name + ' ×' + qty);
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
    toast('Ditambahkan ke keranjang: ' + added.join(', '));
    openDrawer();
  }
  $('reorderBtn').addEventListener('click', reorderFromTracked);
  if (lastOrderId) {
    $('trackInput').value = lastOrderId;
    renderOrderCode();
  }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2000);
  }

  /* ---- notifikasi "baru saja dipesan" (bukti sosial) ----
     Dari pesanan ASLI via GET /api/orders (nama depan + zona antar +
     nama kue). Tanpa server / tanpa pesanan: tidak ada toast sama sekali
     — tidak ada pesanan karangan. Muncul 6 detik, hilang, jeda ~25 detik
     ke pesanan berikutnya; tiap pesanan tampil maks 1x per halaman. */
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
    return fetch('/api/orders')
      .then(function (r) { if (!r.ok) throw new Error('order-' + r.status); return r.json(); })
      .then(function (d) {
        var list = (d && d.orders) || (Array.isArray(d) ? d : []);
        var texts = list
          .filter(function (o) { return o && o.status !== 'ditolak'; })
          .sort(function (a, b) { return new Date(b.createdAt || 0) - new Date(a.createdAt || 0); })
          .slice(0, 5)
          .map(orderToastText)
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
    var ids = Object.keys(cart).filter(function (id) { return cart[id] > 0; });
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
    $('cartVoucherRow').hidden = !appliedVoucher;
    if (appliedVoucher) {
      $('cartVoucherRowCode').textContent = '(' + appliedVoucher.code + ')';
      $('cartVoucherDisc').textContent = '−' + fmt(ct.voucherDiscount);
    }
    cartTotalEl.textContent = fmt(ct.total);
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
  function fetchStock() {
    if (typeof fetch !== 'function') { stockMap = null; return Promise.resolve(null); }
    return fetch('/api/stock')
      .then(function (r) { if (!r.ok) throw new Error('stok-' + r.status); return r.json(); })
      .then(function (d) {
        var map = {};
        (d.stock || []).forEach(function (it) { map[it.id] = it.stock; });
        stockMap = map;
        applyStock();
        return stockMap;
      })
      .catch(function () {
        // Server tidak ada / mati: kembali ke perilaku tanpa server
        // (semua tersedia, tanpa badge, checkout jalan seperti biasa).
        stockMap = null;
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
        Object.keys(MENU).forEach(function (id) {
          var p = Math.floor(Number(map[id]));
          if (Number.isInteger(p) && p > 0 && p !== MENU[id].price) { MENU[id].price = p; changed = true; }
        });
        if (changed) applyPromo();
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
  /* Total akhir = subtotal (harga promo) - diskon voucher + ongkir.
     Server menghitung ulang totalnya sendiri — ini hanya tampilan. */
  function totals() {
    var subtotal = cartTotal(cart);
    var voucherDiscount = appliedVoucher ? Math.round(subtotal * appliedVoucher.discountPct / 100) : 0;
    var fee = 0, zoneName = '';
    if (deliveryChoice.method === 'antar') {
      var z = zonesList.filter(function (x) { return x.id === deliveryChoice.zoneId; })[0];
      if (z) { fee = z.fee; zoneName = z.name; }
    }
    return { subtotal: subtotal, voucherDiscount: voucherDiscount, deliveryFee: fee, zoneName: zoneName, total: subtotal - voucherDiscount + fee };
  }
  /* Total keranjang (tanpa ongkir — ongkir dipilih di langkah bayar):
     subtotal (harga promo) − diskon voucher. Dipakai rincian di laci. */
  function cartTotals() {
    var subtotal = cartTotal(cart);
    var voucherDiscount = appliedVoucher ? Math.round(subtotal * appliedVoucher.discountPct / 100) : 0;
    return { subtotal: subtotal, voucherDiscount: voucherDiscount, total: subtotal - voucherDiscount };
  }
  /* Zona antar: tanpa server, hanya ambil sendiri. */
  function fetchZones() {
    if (typeof fetch !== 'function') { zonesList = []; renderDelivery(); return Promise.resolve([]); }
    return fetch('/api/zones')
      .then(function (r) { if (!r.ok) throw new Error('zona-' + r.status); return r.json(); })
      .then(function (d) { zonesList = d.zones || []; renderDelivery(); return zonesList; })
      .catch(function () { zonesList = []; renderDelivery(); return []; });
  }
  function renderDelivery() {
    var antarBtn = $('deliveryAntarBtn');
    var zoneField = $('zoneField');
    var sel = $('zoneSelect');
    if (!zonesList.length) {
      // Belum ada zona antar: hanya ambil sendiri.
      deliveryChoice = { method: 'ambil', zoneId: null };
      if (antarBtn) antarBtn.disabled = true;
      if (zoneField) zoneField.hidden = true;
    } else {
      if (antarBtn) antarBtn.disabled = false;
      sel.innerHTML = zonesList.map(function (z) {
        return '<option value="' + z.id + '">' + escapeHtml(z.name) + ' (+' + fmt(z.fee) + ')</option>';
      }).join('');
      if (deliveryChoice.method === 'antar') {
        if (zoneField) zoneField.hidden = false;
        sel.value = deliveryChoice.zoneId || zonesList[0].id;
        deliveryChoice.zoneId = sel.value;
      }
    }
    renderPay();
  }
  /* ---- ambang gratis ongkir dari server (pengaturan toko) ----
     Tanpa endpoint / tanpa server: pakai Rp50.000. Ini hanya tampilan
     progress di laci — ongkir di total tetap dihitung server seperti biasa. */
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
        return d;
      })
      .catch(function () { applyShopSettings(null); renderShipProgress(); return null; });
  }
  /* ---- toko buka/tutup dari server (pengaturan toko) ----
     Tanpa server / fetch gagal / open bukan false: toko dianggap BUKA
     (jangan kunci toko statis). Dengan server dan open=false: spanduk
     tutup tampil (teks dari openMessage server) dan semua tombol pesan
     nonaktif. Status hanya dibaca saat halaman dimuat. */
  var shopClosed = false;
  var shopClosedMessage = 'Tutup, buka lagi jam 08:00';
  function applyShopSettings(d) {
    shopClosed = !!(d && d.open === false);
    if (shopClosed) {
      var m = d && typeof d.openMessage === 'string' ? d.openMessage.trim() : '';
      shopClosedMessage = m || 'Tutup, buka lagi jam 08:00';
    }
    applyShopClosed();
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
          var when = new Date(rv.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
          return '<div class="review-card reveal"><span class="review-stars">' + stars + '</span>'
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
    var ids = Object.keys(cart).filter(function (id) { return cart[id] > 0; });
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
    var ids = Object.keys(cart).filter(function (id) { return cart[id] > 0; });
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
  document.querySelectorAll('[data-fulfil]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      fulfilChoice = btn.getAttribute('data-fulfil');
      document.querySelectorAll('[data-fulfil]').forEach(function (b) { b.classList.toggle('selected', b === btn); });
      updateProofLink();
    });
  });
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
  function redeemVoucher(code) {
    code = String(code || '').trim().toUpperCase();
    var inputEl = $('cartVoucherInput');
    $('cartVoucherError').hidden = true;
    clearFlag(inputEl);
    if (!code) { cancelVoucher(); return Promise.resolve(null); }
    if (typeof fetch !== 'function') {
      showVoucherError('Cek voucher butuh server demo.');
      return Promise.resolve(null);
    }
    return fetch('/api/vouchers/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code })
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d.valid) {
          appliedVoucher = null; saveVoucher();
          syncVoucherUI();
          renderCart(); renderPay();
          /* Pesan error ditampilkan SETELAH render — renderPay memanggil
             syncVoucherUI yang menyembunyikan pesan error, jadi kalau
             pesannya dipasang sebelum render, pesannya langsung hilang. */
          showVoucherError(d.reason || 'Kode voucher tidak berlaku');
          inputEl.classList.add('field-error');
          return null;
        }
        appliedVoucher = { code: d.code, discountPct: d.discountPct };
        saveVoucher();
        syncVoucherUI();
        renderCart(); renderPay();
        return appliedVoucher;
      })
      .catch(function () {
        showVoucherError('Cek voucher butuh server demo.');
        return null;
      });
  }
  /* Lepas voucher (tombol "✕ Batalkan" di keranjang). */
  function cancelVoucher() {
    appliedVoucher = null; saveVoucher();
    $('cartVoucherInput').value = '';
    syncVoucherUI();
    renderCart(); renderPay();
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
      $('cartVoucherError').hidden = true;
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
  /* Pengiriman: ambil sendiri (gratis) atau diantar ke zona yang sudah dibuat. */
  document.querySelectorAll('[data-delivery]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var m = btn.getAttribute('data-delivery');
      if (m === 'antar' && !zonesList.length) {
        toast('Belum ada area antar — pemilik toko belum mengisi ongkir');
        return;
      }
      deliveryChoice.method = m;
      if (m === 'antar') {
        deliveryChoice.zoneId = $('zoneSelect').value || zonesList[0].id;
        $('zoneField').hidden = false;
      } else {
        deliveryChoice.zoneId = null;
        $('zoneField').hidden = true;
      }
      document.querySelectorAll('[data-delivery]').forEach(function (b) { b.classList.toggle('selected', b === btn); });
      renderPay();
    });
  });
  $('zoneSelect').addEventListener('change', function () {
    deliveryChoice.zoneId = $('zoneSelect').value;
    renderPay();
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
  $('reviewSubmitBtn').addEventListener('click', function () {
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
    fetch('/api/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: trackedOrderId, rating: reviewRating, comment: $('reviewComment').value })
    })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (res) {
        if (res.status === 201) {
          $('reviewForm').hidden = true;
          $('reviewDone').hidden = false;
          fetchReviews();
        } else {
          msg.textContent = (res.d && res.d.error) || 'Ulasan gagal dikirim.';
          msg.hidden = false;
        }
      })
      .catch(function () {
        msg.textContent = 'Ulasan butuh server demo.';
        msg.hidden = false;
      });
  });

  function addToCart(id) {
    if (shopClosed) return;
    if (!MENU[id]) return;
    var s = stockOf(id);
    if (s != null && s <= 0) { toast('Stok ' + MENU[id].name + ' habis'); return; }
    if (s != null && (cart[id] || 0) + 1 > s) { toast('Stok ' + MENU[id].name + ' tinggal ' + s + ' box'); return; }
    cart[id] = Math.min(99, (cart[id] || 0) + 1);
    save(); renderCart();
    toast(MENU[id].name + ' ditambahkan ke keranjang');
  }
  function setQty(id, qty) {
    if (!MENU[id]) return;
    if (qty <= 0) delete cart[id];
    else cart[id] = Math.min(maxQty(id), qty);
    save(); renderCart();
  }

  function openDrawer() {
    showView('cart');
    // Zona antar diambil ulang setiap kali keranjang dibuka, supaya zona
    // yang baru ditambah pemilik di dashboard langsung terlihat — tanpa
    // perlu refresh halaman (sebelumnya zona hanya diambil sekali saat
    // halaman dimuat, jadi tombol "Diantar" tetap terkunci).
    fetchZones();
    drawerEl.classList.add('open');
    overlayEl.hidden = false;
  }
  function closeDrawer() {
    drawerEl.classList.remove('open');
    overlayEl.hidden = true;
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
    if (!MENU[id]) return;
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
     bingkai merah + pesan, sama seperti validasi nama. */
  function normalizeWa(v) {
    return String(v || '').replace(/[\s\-().]/g, '');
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
      toast('File harus berupa foto (JPG/PNG/WebP)');
      proofInput.value = '';
      setProof(null);
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      toast('Foto terlalu besar, maks 12 MB');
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
      toast('Foto tidak bisa dibaca — coba pilih foto lain yang tersimpan di HP');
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

  /* lanjut ke pembayaran: keranjang -> pilih QRIS/DANA -> bukti transfer.
     Stok dicek ulang tepat sebelum checkout, karena stok bisa habis
     setelah halaman dimuat. Kalau server tidak ada, fetch gagal
     diam-diam dan checkout jalan seperti biasa. */
  $('checkoutBtn').addEventListener('click', function () {
    if (shopClosed) return;
    if (cartCount(cart) === 0) return;
    if (!requireName($('cartNama'))) return;
    Promise.all([fetchStock(), fetchPromos()]).then(function () {
      if (allStockOut()) {
        toast('Stok habis, tunggu restok ya');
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
    proofInput.value = '';
    setProof(null);
    $('paySender').value = '';
    $('payWa').value = '';
    clearFlag($('paySender'));
    clearFlag($('payWa'));
    cancelVoucher();
    fulfilChoice = 'today'; deliveryChoice = { method: 'ambil', zoneId: null };
    document.querySelectorAll('[data-fulfil]').forEach(function (b) { b.classList.toggle('selected', b.getAttribute('data-fulfil') === 'today'); });
    document.querySelectorAll('[data-delivery]').forEach(function (b) { b.classList.toggle('selected', b.getAttribute('data-delivery') === 'ambil'); });
    $('zoneField').hidden = true;
    renderPay();
    showView('cart');
    toast('Keranjang dikosongkan');
  });
  document.querySelectorAll('[data-method]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      payMethod = btn.getAttribute('data-method');
      document.querySelectorAll('[data-method]').forEach(function (b) {
        b.classList.toggle('selected', b === btn);
      });
      $('payQris').hidden = payMethod !== 'qris';
      $('payDana').hidden = payMethod !== 'dana';
      updateProofLink();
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
     merah + pesan). Tanpa ketiganya tidak bisa lanjut. */
  $('paidBtn').addEventListener('click', function () {
    if (!requireSender($('paySender'))) return;
    if (!requireWa($('payWa'))) return;
    if (!requireProof()) return;
    if (proofDone) proofDone.hidden = !proofDataUrl;
    showView('proof');
  });
  /* tombol WA bukti: pengirim/WA/foto harus lengkap — kalau ada yang
     kurang, kembali ke langkah bayar supaya kolomnya terlihat
     bergoyang + merah */
  $('proofBtn').addEventListener('click', function (e) {
    if (!requireSender($('paySender')) || !requireWa($('payWa'))) {
      e.preventDefault();
      showView('pay');
      return;
    }
    if (!proofDataUrl) {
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

  /* cari kue: ketik, kartu menu langsung tersaring */
  var searchBar = $('searchBar'), searchInput = $('searchInput');
  function filterMenu() {
    var q = searchInput.value.trim().toLowerCase();
    var visible = 0;
    document.querySelectorAll('#menuGrid .card').forEach(function (card) {
      var hit = !q || (card.getAttribute('data-name') || '').toLowerCase().indexOf(q) !== -1;
      card.classList.toggle('hide', !hit);
      if (hit) visible++;
    });
    $('noResult').hidden = visible !== 0;
    $('searchClear').hidden = !searchInput.value;
  }
  $('searchToggle').addEventListener('click', function () {
    var open = searchBar.classList.toggle('open');
    if (open) { searchInput.focus(); filterMenu(); }
  });
  searchInput.addEventListener('input', filterMenu);
  /* tombol X: hapus pencarian, tampilkan semua kue lagi */
  $('searchClear').addEventListener('click', function () {
    searchInput.value = '';
    filterMenu();
    searchInput.focus();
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

  /* form Pesan Cepat -> WhatsApp: tombolnya tautan biasa, alamat lengkap
     sudah terpasang di HTML sejak halaman dimuat dan diperbarui setiap
     field berubah, supaya tetap jalan walau JavaScript bermasalah.
     Submit (tombol Enter) hanya jadi jaring pengaman. */
  function updateOrderLink() {
    var nama = ($('fNama').value || '').trim() || 'Pelanggan';
    var kue = $('fKue').value;
    var jumlah = parseInt($('fJumlah').value, 10);
    if (!jumlah || jumlah < 1) jumlah = 1;
    var catatan = ($('fCatatan').value || '').trim();
    var msg = 'Halo Kedai Kue Nia! Saya ' + nama + '. Saya mau pesan: ' + kue + ' x' + jumlah + '.'
      + (catatan ? ' Catatan: ' + catatan : '');
    $('orderWaBtn').href = waLink(msg);
  }
  ['fNama', 'fKue', 'fJumlah', 'fCatatan'].forEach(function (id) {
    $(id).addEventListener('input', updateOrderLink);
    $(id).addEventListener('change', updateOrderLink);
  });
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
     Elemen .reveal muncul pelan (fade + naik sedikit) saat di-scroll ke
     area terlihat. Kartu-kartu dalam satu grid muncul berurutan (stagger).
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
      var parent = el.parentNode;
      if (parent && (parent.classList.contains('menu-grid') || parent.classList.contains('review-list'))) {
        var idx = Array.prototype.indexOf.call(parent.children, el);
        el.style.transitionDelay = (idx * 70) + 'ms';
      }
      el.classList.add('reveal-observed');
      revealObserver.observe(el);
    });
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

  updateOrderLink();
  renderCart();
  fetchStock();
  fetchPrices();
  fetchPromos();
  fetchBestSeller();
  fetchZones();
  fetchReviews();
  fetchShopSettings();
  fetchCakePhotos();
  setTimeout(fetchOrderToasts, 4000);
  observeReveals();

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
    redeemVoucher: redeemVoucher, cancelVoucher: cancelVoucher,
    cartTotals: cartTotals, syncVoucherUI: syncVoucherUI,
    getDelivery: function () { return deliveryChoice; },
    totals: totals, fulfilLabel: fulfilLabel,
    refreshZones: fetchZones, refreshReviews: fetchReviews, refreshRelated: fetchRelated,
    getZones: function () { return zonesList; }
  };
})();
