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
    $('payTotal').textContent = fmt(cartTotal(cart));
    $('payCount').textContent = cartCount(cart) + ' item';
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
    $('proofBtn').href = waLink(buildPaymentMessage(cart, name, notes, payMethod));
  }
  function buildPaymentMessage(cart, name, notes, method) {
    var lines = ['Halo Kedai Kue Nia! Saya ' + (name || 'Pelanggan') + '. Saya mau pesan:'];
    var id;
    for (id in cart) {
      if (!MENU[id] || !cart[id]) continue;
      lines.push('- ' + MENU[id].name + ' x' + cart[id] + ' = ' + fmt(MENU[id].price * cart[id]));
    }
    lines.push('Total: ' + fmt(cartTotal(cart)) + '.');
    lines.push('Saya sudah bayar via ' + (method === 'qris' ? 'QRIS' : 'Transfer DANA') + '.');
    lines.push('Bukti transfer saya lampirkan di chat ini.');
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
    for (id in cart) if (MENU[id]) t += MENU[id].price * cart[id];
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
    cartFooterEl.hidden = ids.length === 0;
    var html = '', i, id, m;
    for (i = 0; i < ids.length; i++) {
      id = ids[i]; m = MENU[id];
      html += '<div class="cart-item">'
        + '<img src="' + m.img + '" alt="' + m.name + '">'
        + '<div class="cart-item-info"><b>' + m.name + '</b>'
        + '<span>' + fmt(m.price) + ' / box (' + m.isi + ')</span></div>'
        + '<div class="qty">'
        + '<button type="button" data-action="dec" data-id="' + id + '" aria-label="Kurangi">−</button>'
        + '<b>' + cart[id] + '</b>'
        + '<button type="button" data-action="inc" data-id="' + id + '" aria-label="Tambah">+</button>'
        + '</div>'
        + '<span class="cart-item-total">' + fmt(m.price * cart[id]) + '</span>'
        + '<button type="button" class="cart-remove" data-action="remove" data-id="' + id + '" aria-label="Hapus">×</button>'
        + '</div>';
    }
    cartItemsEl.innerHTML = html;
    cartTotalEl.textContent = fmt(cartTotal(cart));
    renderPay();
  }

  function addToCart(id) {
    if (!MENU[id]) return;
    cart[id] = Math.min(99, (cart[id] || 0) + 1);
    save(); renderCart();
    toast(MENU[id].name + ' ditambahkan ke keranjang');
  }
  function setQty(id, qty) {
    if (!MENU[id]) return;
    if (qty <= 0) delete cart[id];
    else cart[id] = Math.min(99, qty);
    save(); renderCart();
  }

  function openDrawer() {
    showView('cart');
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

  /* lanjut ke pembayaran: keranjang -> pilih QRIS/DANA -> bukti transfer */
  $('checkoutBtn').addEventListener('click', function () {
    if (cartCount(cart) === 0) return;
    if (!requireName($('cartNama'))) return;
    renderPay();
    showView('pay');
  });
  $('clearCartBtn').addEventListener('click', function () {
    cart = {}; save(); renderCart();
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
  $('paidBtn').addEventListener('click', function () { showView('proof'); });
  $('backToCartBtn').addEventListener('click', function () { showView('cart'); });
  $('backToPayBtn').addEventListener('click', function () { showView('pay'); });
  /* nama & catatan keranjang ikut mengubah tautan bukti transfer */
  $('cartNama').addEventListener('input', updateProofLink);
  $('cartNama').addEventListener('input', function () { clearFlag($('cartNama')); });
  $('cartNotes').addEventListener('input', updateProofLink);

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

  updateOrderLink();
  renderCart();

  /* diekspos untuk pengetesan */
  window.KueNia = {
    MENU: MENU, fmt: fmt, label: label, cartCount: cartCount,
    cartTotal: cartTotal, buildPaymentMessage: buildPaymentMessage,
    waLink: waLink, cart: cart, addToCart: addToCart, setQty: setQty,
    updateOrderLink: updateOrderLink, updateProofLink: updateProofLink
  };
})();
