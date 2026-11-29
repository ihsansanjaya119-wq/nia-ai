/* Kedai Kue Nia — keranjang belanja, cari kue, menu HP, form pesan.
   Semua tombol penting dibuat dengan tautan biasa atau JavaScript sederhana,
   jadi tetap berfungsi. Logika murni (harga, total, pesan WA) diekspos di
   window.KueNia supaya bisa dites. */
(function () {
  'use strict';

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
        result.hidden = false;
        return o;
      })
      .catch(function (e) {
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
    // Kartu menu: badge "Habis" + tombol nonaktif untuk stok 0.
    Object.keys(MENU).forEach(function (id) {
      var addBtn = document.querySelector('[data-add="' + id + '"]');
      if (!addBtn) return;
      var card = addBtn.closest('article.card');
      if (!card) return;
      var out = stockMap && stockMap[id] === 0;
      var low = stockMap && stockMap[id] > 0 && stockMap[id] <= 5;
      card.classList.toggle('sold-out', !!out);
      var badge = card.querySelector('.stock-badge');
      if (out || low) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'stock-badge';
          var h3 = card.querySelector('.card-body h3');
          if (h3 && h3.parentNode) h3.parentNode.insertBefore(badge, h3);
        }
        badge.textContent = out ? 'Habis' : 'Sisa ' + stockMap[id];
        badge.classList.toggle('low', !!low && !out);
      } else if (badge) {
        badge.remove();
      }
      addBtn.disabled = !!out;
      var orderLink = card.querySelector('.card-actions a.btn-green');
      if (orderLink) {
        orderLink.classList.toggle('btn-disabled', !!out);
        if (out) orderLink.setAttribute('aria-disabled', 'true');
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
    var allOut = allStockOut();
    $('checkoutBtn').disabled = allOut;
    $('stockOutNotice').hidden = !allOut;
    renderCart();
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
    renderCart();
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
          return '<div class="review-card"><span class="review-stars">' + stars + '</span>'
            + (rv.comment ? '<p>' + escapeHtml(rv.comment) + '</p>' : '<p><i>Tanpa komentar.</i></p>')
            + '<b>' + escapeHtml(rv.nama) + '</b> <small>· ' + when + '</small></div>';
        }).join('');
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
  $('searchToggle').addEventListener('click', function () {
    var open = searchBar.classList.toggle('open');
    if (open) searchInput.focus();
  });
  searchInput.addEventListener('input', function () {
    var q = searchInput.value.trim().toLowerCase();
    var visible = 0;
    document.querySelectorAll('#menuGrid .card').forEach(function (card) {
      var hit = !q || (card.getAttribute('data-name') || '').toLowerCase().indexOf(q) !== -1;
      card.classList.toggle('hide', !hit);
      if (hit) visible++;
    });
    $('noResult').hidden = visible !== 0;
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
    if (!requireName($('fNama'))) e.preventDefault();
  });
  $('fNama').addEventListener('input', function () { clearFlag($('fNama')); });
  $('orderForm').addEventListener('submit', function (e) {
    e.preventDefault();
    updateOrderLink();
    $('orderWaBtn').click();
  });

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
  fetchPromos();
  fetchZones();
  fetchReviews();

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
    priceOf: priceOf, applyPromo: applyPromo,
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
