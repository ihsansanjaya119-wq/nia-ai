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
      lines.push('Diantar ke ' + (t.zoneName || 'area') + (t.freeShipping ? ' (Gratis ongkir).' : ' (+' + fmt(t.deliveryFee) + ').'));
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
  /* Teks "Untuk" di hasil lacak: dari fulfilLabel server; kalau tidak
     ada, diturunkan dari fulfil/fulfilDate. Hanya status nyata — tanpa
     estimasi jam. */
  function fulfilText(o) {
    if (o.fulfilLabel) return o.fulfilLabel;
    if (o.fulfil === 'tomorrow') {
      var d = null;
      if (o.fulfilDate) {
        var m = String(o.fulfilDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      }
      if (!d && o.createdAt) d = new Date(new Date(o.createdAt).getTime() + 24 * 3600 * 1000);
      return 'Besok' + (d ? ', ' + d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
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
    var order5 = ['diterima', 'diproses', 'packing', 'siap-diambil', 'siap-diantar'];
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
  function trackOrder(code) {
    var msg = $('trackMsg'), result = $('trackResult');
    msg.hidden = true; result.hidden = true;
    var ptsLine = $('trackPoints');
    if (ptsLine) ptsLine.hidden = true;
    var tierLine = $('trackTier');
    if (tierLine) tierLine.hidden = true;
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
        $('reorderBtn').hidden = false;
        $('reorderMsg').hidden = true;
        result.hidden = false;
        // Saldo poin pelanggan (dari nomor WA pesanan yang dilacak).
        // Gagal/404 = baris poin disembunyikan, lacak tetap jalan.
        fetchAccountPoints(o.waNumber || o.wa || o.phone);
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
    var disc = acct.tierDiscountPct != null ? Math.floor(Number(acct.tierDiscountPct)) : (t === 'Silver' ? 5 : (t === 'Gold' ? 10 : 0));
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
    if (!ti) { body.hidden = true; body.textContent = ''; guest.hidden = false; return; }
    body.innerHTML = '';
    var badge = document.createElement('span');
    badge.className = 'tier-badge tier-' + ti.tier.toLowerCase();
    badge.textContent = ti.tier;
    body.appendChild(badge);
    body.appendChild(document.createTextNode(' Kamu ' + ti.tier + ' — ' + ti.points + ' poin · ' + tierText(ti)));
    body.hidden = false;
    guest.hidden = true;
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
    return true;
  }
  function restoreSession() {
    var t = getSessionToken();
    if (!t || typeof fetch !== 'function') { showLoggedIn(); return Promise.resolve(null); }
    return fetch('/api/account/me', { headers: { Authorization: 'Bearer ' + t } })
      .then(function (r) { if (!r.ok) throw new Error('me-' + r.status); return r.json(); })
      .then(function (d) {
        if (!applySessionLogin(d)) throw new Error('me-no-account');
        return currentAccount;
      })
      .catch(function () {
        setSessionToken(null);
        if (currentAccount && currentAccount.viaSession) saveAccount(null);
        showLoggedIn();
        return null;
      });
  }
  function logoutAccount() {
    var t = getSessionToken();
    if (t && typeof fetch === 'function') {
      fetch('/api/account/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + t } })
        .catch(function () { /* gagal diam-diam — token lokal tetap dihapus */ });
    }
    setSessionToken(null);
    saveAccount(null);
    showLoggedIn();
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
  /* Tab Masuk / Daftar / Akun Lama / Cek Poin di kartu member. */
  document.querySelectorAll('[data-acct-mode]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var mode = btn.getAttribute('data-acct-mode');
      document.querySelectorAll('[data-acct-mode]').forEach(function (b) {
        b.classList.toggle('selected', b === btn);
      });
      document.querySelectorAll('[data-acct-panel]').forEach(function (p) {
        p.hidden = p.getAttribute('data-acct-panel') !== mode;
      });
      authMsg('');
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
    fetch('/api/account/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailEl.value.trim(), password: passEl.value })
    })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (x) {
        if (x.status >= 400 || !x.d || !x.d.token) {
          authMsg(authError(x, 'Email atau password salah.'));
          return;
        }
        passEl.value = '';
        applySessionLogin(x.d);
        toast('Selamat datang kembali, ' + ((x.d.account && x.d.account.name) || ''));
      })
      .catch(function () { authMsg('Masuk butuh server demo.'); });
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
        if (x.status >= 400 || !x.d || !x.d.token) {
          authMsg(authError(x, 'Pendaftaran gagal.'));
          return;
        }
        passEl.value = '';
        applySessionLogin(x.d);
        toast('Akun member dibuat — selamat datang, ' + ((x.d.account && x.d.account.name) || '') + '!');
      })
      .catch(function () { authMsg('Daftar butuh server demo.'); });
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
        if (x.status >= 400 || !x.d || !x.d.token) {
          authMsg(authError(x, 'Akun tidak ditemukan. Periksa nama dan nomor WhatsApp.'));
          return;
        }
        passEl.value = '';
        applySessionLogin(x.d);
        toast('Password berhasil dibuat — kamu sudah masuk.');
      })
      .catch(function () { authMsg('Fitur ini butuh server demo.'); });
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
    return fetch('/api/account/' + encodeURIComponent(String(wa)))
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
    fetch('/api/account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
     GET /api/subscriptions berhasil saat load. Tanpa server, form tidak
     pernah terlihat — tidak ada janji yang tidak bisa ditepati. */
  function probeSubscriptions() {
    var sec = $('langganan');
    if (!sec || typeof fetch !== 'function') return Promise.resolve(false);
    return fetch('/api/subscriptions')
      .then(function (r) { if (!r.ok) throw new Error('sub-' + r.status); sec.hidden = false; return true; })
      .catch(function () { sec.hidden = true; return false; });
  }
  $('subForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('subMsg');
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
          return;
        }
        msg.style.color = 'var(--green-dark)';
        msg.textContent = 'Langgananmu tercatat — kami hubungi via WA untuk konfirmasi';
        msg.hidden = false;
      })
      .catch(function () {
        msg.textContent = 'Langganan butuh server demo.';
        msg.hidden = false;
      });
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
     Server menghitung ulang totalnya sendiri — ini hanya tampilan.
     ATURAN GRATIS ONGKIR (Perbaikan 1, gelombang A): method=antar DAN
     subtotal (harga promo, SEBELUM voucher — sama seperti progress bar)
     >= freeShipThreshold dari shop-settings (fallback Rp50.000 bila
     fetch gagal) -> fee Rp0, freeShipping=true. Di bawah ambang ->
     fee zona normal. Ambil Sendiri tetap Rp0. */
  function totals() {
    var subtotal = cartTotal(cart);
    var voucherDiscount = appliedVoucher ? Math.round(subtotal * appliedVoucher.discountPct / 100) : 0;
    var fee = 0, zoneName = '', freeShipping = false;
    if (deliveryChoice.method === 'antar') {
      var z = zonesList.filter(function (x) { return x.id === deliveryChoice.zoneId; })[0];
      if (z) zoneName = z.name;
      if (subtotal >= freeShipThreshold) { freeShipping = true; fee = 0; }
      else if (z) { fee = z.fee; }
    }
    return { subtotal: subtotal, voucherDiscount: voucherDiscount, deliveryFee: fee, zoneName: zoneName, freeShipping: freeShipping, total: subtotal - voucherDiscount + fee };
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
            + (rv.photoUrl ? '<img class="review-photo" src="' + escapeHtml(rv.photoUrl) + '" alt="Foto ulasan ' + escapeHtml(rv.nama) + '">' : '')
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
  function clearFulfilError() {
    var t = $('fulfilTodayBtn'), e = $('fulfilError');
    if (t) { t.classList.remove('field-error'); t.classList.remove('shake'); }
    if (e) { e.hidden = true; e.classList.remove('show'); }
  }
  /* "Hari ini" dipencet padahal sudah lewat 16:00: error seperti validasi
     nama — tombol bergoyang + bingkai merah + hint singkat. */
  function flagFulfilLocked() {
    var t = $('fulfilTodayBtn'), e = $('fulfilError');
    if (!t) return;
    t.classList.add('field-error');
    t.classList.remove('shake');
    void t.offsetWidth; /* mulai ulang animasi goyang */
    t.classList.add('shake');
    if (e) { e.hidden = false; e.classList.add('show'); }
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
  /* Batas pesan hari ini (16:00 WIB): sebelum 16:00 tampilkan sisa waktu
     (ticking tiap menit); sudah lewat 16:00, otomatis pilih "Besok" dan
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
    return mins != null && mins >= 16 * 60;
  }
  function updateCutoff() {
    var note = $('cutoffNote');
    if (!note) return;
    var mins = wibMinutesNow();
    if (mins == null) { note.hidden = true; return; }
    var CUTOFF = 16 * 60;
    var todayBtn = $('fulfilTodayBtn');
    if (mins < CUTOFF) {
      if (todayBtn) { todayBtn.classList.remove('locked'); todayBtn.removeAttribute('aria-disabled'); }
      clearFulfilError();
      var left = CUTOFF - mins;
      var h = Math.floor(left / 60), m = left % 60;
      note.textContent = 'Pesan sebelum 16:00 WIB untuk kirim hari ini — sisa ' + h + ' jam ' + m + ' menit';
      note.hidden = false;
    } else {
      if (todayBtn) { todayBtn.classList.add('locked'); todayBtn.setAttribute('aria-disabled', 'true'); }
      note.textContent = 'Sudah lewat 16:00 — pesananmu jadi pre-order besok';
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
      toast('File harus berupa foto (JPG/PNG/WebP)');
      $('reviewPhotoInput').value = '';
      setReviewPhoto(null);
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      toast('Foto terlalu besar, maks 12 MB');
      $('reviewPhotoInput').value = '';
      setReviewPhoto(null);
      return;
    }
    downscaleFile(file, setReviewPhoto, function () {
      toast('Foto tidak bisa dibaca — coba pilih foto lain yang tersimpan di HP');
      setReviewPhoto(null);
    });
  });
  $('reviewPhotoRemoveBtn').addEventListener('click', function () {
    $('reviewPhotoInput').value = '';
    setReviewPhoto(null);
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
      body: JSON.stringify({ orderId: trackedOrderId, rating: reviewRating, comment: $('reviewComment').value, photo: reviewPhotoDataUrl })
    })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (res) {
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

  /* header berubah solid begitu halaman di-scroll (di atas hero) */
  function updateHeaderScrolled() {
    var h = document.querySelector('header');
    if (h) h.classList.toggle('scrolled', (window.scrollY || window.pageYOffset || 0) > 10);
  }
  window.addEventListener('scroll', updateHeaderScrolled, { passive: true });
  updateHeaderScrolled();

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

  updateOrderLink();
  renderCart();
  recordVisit();
  fetchStock();
  fetchPrices();
  fetchPromos();
  fetchBestSeller();
  fetchZones();
  fetchReviews();
  fetchShopSettings();
  fetchCakePhotos();
  probeAccountFeature();
  probeSubscriptions();
  showLoggedIn();
  restoreSession();
  updateCutoff();
  setInterval(updateCutoff, 60000);
  setTimeout(fetchOrderToasts, 4000);
  observeReveals();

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
     Kirim -> POST /api/ask {question} -> jawaban + keterangan sumber.
     Fetch gagal (toko statis, tanpa server) -> jawab langsung di
     browser dari data seed + aturan di bawah. Aturan kejujuran:
     JANGAN PERNAH mengarang jam buka / harga / stok — kalau tidak
     tahu, jawab jujur dan arahkan ke WhatsApp. */
  var CHAT_WA_TEXT = '0857-5898-1324';
  var CHAT_PRICES = { risol: 5000, onde: 10000, nona: 5000, klepon: 5000, lapis: 4000, dadar: 5000 };
  var CHAT_NAMES = { risol: 'Risol Sayur', onde: 'Onde-onde Wijen', nona: 'Nona Manis', klepon: 'Klepon', lapis: 'Kue Lapis', dadar: 'Dadar Gulung' };
  var CHAT_ISI = { risol: 'isi 4', onde: 'isi 5', nona: 'isi 4', klepon: 'isi 4', lapis: 'isi 4', dadar: 'isi 4' };
  function chatCakeId(q) {
    var ids = ['onde', 'risol', 'nona', 'klepon', 'lapis', 'dadar'];
    for (var i = 0; i < ids.length; i++) { if (q.indexOf(ids[i]) !== -1) return ids[i]; }
    return null;
  }
  function answerLocally(q) {
    var s = String(q || '').toLowerCase();
    var id = chatCakeId(s);
    if (/(harga|price)/.test(s)) {
      if (id) return CHAT_NAMES[id] + ' (' + CHAT_ISI[id] + ') harganya ' + fmt(CHAT_PRICES[id]) + ' per box.';
      var parts = [];
      Object.keys(CHAT_PRICES).forEach(function (k) { parts.push(CHAT_NAMES[k] + ' ' + fmt(CHAT_PRICES[k])); });
      return 'Harga kue kami: ' + parts.join(', ') + ' per box.';
    }
    if (/(jam buka|buka jam|jam tutup|tutup jam|jam operasional|buka pukul)/.test(s)) {
      return 'Maaf, saya tidak tahu jam buka pastinya — informasinya tidak tersedia di sini. Silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    if (/(stok|sisa|tersedia|ready|habis)/.test(s)) {
      return 'Maaf, stok tidak bisa saya cek tanpa server — saya tidak tahu sisa stoknya saat ini. Silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    if (/(promo|diskon)/.test(s)) {
      if (activePromo) {
        var desc = activePromo.itemId === 'all' ? 'Semua kue' : (MENU[activePromo.itemId] ? MENU[activePromo.itemId].name : 'Kue');
        return 'Promo hari ini: ' + desc + ' diskon ' + activePromo.discountPct + '%.';
      }
      return 'Maaf, promo tidak diketahui tanpa server — saya tidak tahu ada promo aktif atau tidak. Silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    if (/(ongkir|ongkos kirim|antar|diantar|zona|area|kirim|delivery)/.test(s)) {
      return 'Yang pasti: Ambil Sendiri gratis (Rp0). Untuk ongkir antar ke daerahmu, saya belum bisa menghitungnya di sini — silakan tanya via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
    }
    if (/(alamat|lokasi|dimana|di mana|tempat)/.test(s)) {
      return 'Alamat kami: Jl. Sersan Abdullah, Sukadana, Lampung Timur. Bisa lihat peta di bagian Kontak & Lokasi di bawah.';
    }
    if (/(batas|16:00|16\.00|pemesanan hari ini)/.test(s)) {
      return 'Batas pesan untuk hari ini adalah 16:00 WIB — lewat dari itu pesananmu jadi pre-order besok.';
    }
    if (/(cara pesan|pesan|order|beli|checkout)/.test(s)) {
      return 'Cara pesan: pilih kue di menu, tekan + Keranjang, lalu Lanjut ke Pembayaran. Atau langsung chat WhatsApp ' + CHAT_WA_TEXT + '.';
    }
    if (/(halo|hai|selamat pagi|selamat siang|selamat sore|selamat malam)/.test(s)) {
      return 'Halo! Saya Nia, barista Kedai Kue Nia. Bisa tanya harga kue, ongkir, stok, atau cara pesan.';
    }
    return 'Maaf, saya tidak tahu jawabannya — informasinya tidak tersedia di sini. Silakan tanya langsung via WhatsApp ' + CHAT_WA_TEXT + ' ya.';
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
    hist.scrollTop = hist.scrollHeight;
  }
  function sendChat() {
    var input = $('chatInput');
    if (!input) return;
    var q = (input.value || '').trim();
    if (!q) return;
    input.value = '';
    addChatMsg(q, 'user');
    var typing = document.createElement('div');
    typing.className = 'chat-msg bot typing';
    typing.textContent = 'mengetik…';
    $('chatHistory').appendChild(typing);
    $('chatHistory').scrollTop = $('chatHistory').scrollHeight;
    function done(answer, source) {
      if (typing.parentNode) typing.parentNode.removeChild(typing);
      addChatMsg(answer, 'bot', source);
    }
    if (typeof fetch !== 'function') { done(answerLocally(q), null); return; }
    fetch('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: q })
    })
      .then(function (r) { if (!r.ok) throw new Error('ask-' + r.status); return r.json(); })
      .then(function (d) {
        var ans = d && typeof d.answer === 'string' && d.answer.trim() ? d.answer.trim() : null;
        if (!ans) throw new Error('ask-empty');
        var src = d.source === 'gemini' ? 'Jawaban AI (Gemini)'
          : (d.source === 'rules' ? 'Jawaban aturan toko' : null);
        done(ans, src);
      })
      .catch(function () { done(answerLocally(q), 'Mode offline — jawaban dari info toko'); });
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
      addChatMsg('Halo! Saya Nia, ada yang bisa dibantu? Tanya harga, ongkir, atau stok kue 😊', 'bot');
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
    getZones: function () { return zonesList; },
    getMenuFilter: function () { return menuFilter; },
    applyMenuFilter: filterMenu,
    updateCutoff: updateCutoff, wibMinutesNow: wibMinutesNow, isPastCutoff: isPastCutoff,
    selectFulfil: selectFulfil,
    refreshSubscriptions: probeSubscriptions,
    refreshAccountFeature: probeAccountFeature,
    recordVisit: recordVisit,
    hideIntro: hideIntro,
    fetchAccountPoints: fetchAccountPoints,
    getReviewPhoto: function () { return reviewPhotoDataUrl; },
    setReviewPhoto: setReviewPhoto,
    getTheme: getTheme, setTheme: setTheme, initTheme: initTheme,
    askLocally: answerLocally, sendChat: sendChat, fitChatPanel: fitChatPanel,
    getAccount: function () { return currentAccount; },
    getSessionToken: getSessionToken, restoreSession: restoreSession,
    logoutAccount: logoutAccount, showLoggedIn: showLoggedIn,
    tierInfo: tierInfo, renderTierInto: renderTierInto,
    renderMemberCard: renderMemberCard, renderMemberPill: renderMemberPill,
    tierFromPoints: tierFromPoints, memberTierInfo: memberTierInfo,
    setDelivery: setDeliveryMethod, syncDeliveryUI: syncDeliveryUI,
    fulfilText: fulfilText, renderTrackSteps: renderTrackSteps,
    minBasePrice: minBasePrice
  };
})();
