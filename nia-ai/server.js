/* Nia AI — Asisten Toko Kue (demo Tech League, GDGoC IPB — Software Development).
   Server demo: menyajikan situs toko (../nia-cake) + dashboard pemilik + API agen.
   NOL dependensi: hanya modul bawaan Node (http, fs, path). Node 18+ (fetch global).
   Kunci Gemini dibaca dari env GEMINI_API_KEY (atau file .env lokal, diparse manual).
   Tanpa kunci, agen jalan dalam mode simulasi (logika aturan dari data toko). */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SHOP_DIR = path.resolve(ROOT, '..', 'nia-cake');
const MAX_PROOF_BYTES = 5 * 1024 * 1024; // 5 MB (ukuran file foto asli)
const MAX_ORDER_BODY = 8 * 1024 * 1024; // 8 MB (foto 5 MB jadi ~6,7 MB base64 + JSON)
const PROOF_MIME = { jpeg: 'jpg', jpg: 'jpg', png: 'png', webp: 'webp' };

/* ---- muat .env lokal (opsional, parse manual — tanpa package dotenv) ---- */
(function loadDotEnv() {
  try {
    const envPath = path.join(ROOT, '.env');
    if (!fs.existsSync(envPath)) return;
    fs.readFileSync(envPath, 'utf8').split('\n').forEach(function (line) {
      const s = line.trim();
      if (!s || s.startsWith('#')) return;
      const i = s.indexOf('=');
      if (i < 0) return;
      const k = s.slice(0, i).trim();
      let v = s.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
      if (k && process.env[k] === undefined) process.env[k] = v;
    });
  } catch (e) { /* .env tidak wajib — abaikan */ }
})();

/* ---- folder data (bisa dipindah lewat env DATA_DIR) ----
   FadeHost: filesystem read-only kecuali /data — pasang DATA_DIR=/data
   di panel supaya pesanan/stok/foto bukti tersimpan permanen.
   Tanpa DATA_DIR, pakai folder data/ di samping server.js (lokal).
   Ditaruh SETELAH .env dimuat, supaya DATA_DIR dari .env ikut kebaca. */
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(ROOT, process.env.DATA_DIR)
  : path.join(ROOT, 'data');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const STOCK_FILE = path.join(DATA_DIR, 'stock.json');
const PROMOS_FILE = path.join(DATA_DIR, 'promos.json');
const VOUCHERS_FILE = path.join(DATA_DIR, 'vouchers.json');
const REVIEWS_FILE = path.join(DATA_DIR, 'reviews.json');
const ZONES_FILE = path.join(DATA_DIR, 'zones.json');
const PROOFS_DIR = path.join(DATA_DIR, 'proofs');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const WA_NUMBER = '6285758981324';
const DANA_NUMBER = '085788525365';
const ADDRESS = 'Jl. Sersan Abdullah, Sukadana, Lampung Timur';
const WA_DISPLAY = '0857-5898-1324';
const INSTAGRAM = '@nia_cake.sukadana';

/* ---- SATU sumber kebenaran harga/menu (sama dengan situs toko) ---- */
const MENU = {
  risol:  { name: 'Risol Sayur',     isi: 'isi 4', price: 5000,  img: 'images/risol.jpg' },
  onde:   { name: 'Onde-onde Wijen', isi: 'isi 5', price: 10000, img: 'images/onde-onde.jpg' },
  nona:   { name: 'Nona Manis',      isi: 'isi 4', price: 5000,  img: 'images/nona-manis.jpg' },
  klepon: { name: 'Klepon',          isi: 'isi 4', price: 5000,  img: 'images/klepon.jpg' },
  lapis:  { name: 'Kue Lapis',       isi: 'isi 4', price: 4000,  img: 'images/kue-lapis.jpg' },
  dadar:  { name: 'Dadar Gulung',    isi: 'isi 4', price: 5000,  img: 'images/dadar-gulung.jpg' }
};
const SEED_STOCK = { risol: 20, onde: 20, nona: 20, klepon: 20, lapis: 20, dadar: 20 };

function fmt(n) { return 'Rp' + Number(n).toLocaleString('id-ID'); }
function aiMode() { return process.env.GEMINI_API_KEY ? 'gemini' : 'simulasi'; }

/* ---- nomor WhatsApp (data konfirmasi pembayaran) ----
   Hanya angka (spasi/dash/tanda kurung dihapus dulu), diawali 08 atau 62,
   panjang 10–14 digit. Dipakai server sebagai pengaman kedua setelah
   validasi di situs — logika yang sama dengan window.KueNia.validWa. */
function normalizeWaNumber(v) {
  return String(v || '').replace(/[\s\-().]/g, '');
}
function validWaNumber(v) {
  var d = normalizeWaNumber(v);
  return /^\d+$/.test(d) && d.length >= 10 && d.length <= 14 &&
    (d.indexOf('08') === 0 || d.indexOf('62') === 0);
}

/* ---- penyimpanan data (file JSON lokal, dibuat otomatis kalau belum ada) ---- */
function ensureDataDir() { try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {} }
function loadJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return JSON.parse(JSON.stringify(fallback));
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) { return JSON.parse(JSON.stringify(fallback)); }
}
function saveJson(file, data) {
  ensureDataDir();
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}
function loadOrders() {
  const o = loadJson(ORDERS_FILE, []);
  return Array.isArray(o) ? o : [];
}
function loadStock() {
  const s = loadJson(STOCK_FILE, SEED_STOCK);
  const out = {};
  Object.keys(SEED_STOCK).forEach(function (id) {
    out[id] = Number.isInteger(s[id]) && s[id] >= 0 ? s[id] : SEED_STOCK[id];
  });
  return out;
}
function stockItems(stock) {
  return Object.keys(MENU).map(function (id) {
    return { id: id, name: MENU[id].name, isi: MENU[id].isi, price: MENU[id].price, stock: stock[id] };
  });
}

/* ---- promo (data/promos.json): maksimal SATU promo aktif ---- */
function loadPromos() {
  const p = loadJson(PROMOS_FILE, []);
  return Array.isArray(p) ? p : [];
}
function savePromos(promos) { saveJson(PROMOS_FILE, promos); }
function getActivePromo() {
  return loadPromos().find(function (p) { return p.status === 'aktif'; }) || null;
}
/* Usulan promo (lazy, saat GET /api/promos): kalau belum ada promo yang
   diusulkan/aktif, cari kue dengan stok terbanyak; kalau stoknya >= 10,
   usulkan diskon 20% untuk kue itu supaya cepat habis. Kue yang baru
   ditolak tidak diusulkan lagi selama stoknya tidak bertambah. */
function maybeProposePromo(stock) {
  const promos = loadPromos();
  if (promos.some(function (p) { return p.status === 'diusulkan' || p.status === 'aktif'; })) return promos;
  let bestId = null, bestStock = 0;
  Object.keys(MENU).forEach(function (id) {
    if (stock[id] <= bestStock) return;
    const rejected = promos.some(function (p) {
      return p.status === 'ditolak' && p.itemId === id && (p.stockAtDecision || 0) >= stock[id];
    });
    if (rejected) return;
    bestId = id; bestStock = stock[id];
  });
  if (bestId && bestStock >= 10) {
    promos.unshift({
      id: 'PROMO-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 900 + 100),
      itemId: bestId, itemName: MENU[bestId].name, discountPct: 20,
      reason: 'Stok ' + MENU[bestId].name + ' masih ' + bestStock + ' box — tawarkan diskon 20% supaya cepat habis.',
      status: 'diusulkan', createdAt: new Date().toISOString()
    });
    savePromos(promos);
  }
  return promos;
}
function promoUnitPrice(id, promo) {
  if (!promo) return MENU[id].price;
  if (promo.itemId !== 'all' && promo.itemId !== id) return MENU[id].price;
  return Math.round(MENU[id].price * (1 - promo.discountPct / 100));
}

/* ---- voucher (data/vouchers.json) ---- */
function loadVouchers() {
  const v = loadJson(VOUCHERS_FILE, []);
  return Array.isArray(v) ? v : [];
}
function saveVouchers(v) { saveJson(VOUCHERS_FILE, v); }
function findVoucher(code) {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return null;
  return loadVouchers().find(function (v) { return v.code === c; }) || null;
}
/* Cek voucher: ada, aktif, sisa pemakaian ada, belum kedaluwarsa. */
function voucherCheck(v) {
  if (!v) return { valid: false, reason: 'Kode voucher tidak ditemukan.' };
  if (!v.active) return { valid: false, reason: 'Voucher sudah tidak aktif.' };
  if (v.usedCount >= v.maxUses) return { valid: false, reason: 'Voucher sudah habis dipakai.' };
  if (v.expiresAt && new Date(v.expiresAt).getTime() < Date.now()) {
    return { valid: false, reason: 'Voucher sudah kedaluwarsa.' };
  }
  return { valid: true };
}

/* ---- ulasan (data/reviews.json) ---- */
function loadReviews() {
  const r = loadJson(REVIEWS_FILE, []);
  return Array.isArray(r) ? r : [];
}
function saveReviews(r) { saveJson(REVIEWS_FILE, r); }

/* ---- zona antar (data/zones.json) ---- */
function loadZones() {
  const z = loadJson(ZONES_FILE, []);
  return Array.isArray(z) ? z : [];
}
function saveZones(z) { saveJson(ZONES_FILE, z); }

/* ---- tanggal "hari ini" zona Asia/Jakarta ---- */
function todayKeyJakarta(d) {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(d);
}
/* Besok (zona Asia/Jakarta) — untuk pre-order. Jakarta tanpa DST, jadi
   +24 jam aman. */
function tomorrowKeyJakarta() {
  return todayKeyJakarta(new Date(Date.now() + 24 * 3600 * 1000));
}
function jakartaDateLong(d) {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric'
  }).format(d);
}

/* ---- pelanggan per nomor WA (dari riwayat pesanan, tanpa yang ditolak) ---- */
function customersFromOrders(orders) {
  const map = {};
  orders.forEach(function (o) {
    if (o.status === 'ditolak') return;
    const wa = normalizeWaNumber(o.waNumber);
    if (!wa) return;
    const c = map[wa] || { waNumber: wa, nama: o.nama, totalBox: 0, totalBelanja: 0, orderCount: 0, lastOrderAt: null };
    c.totalBox += o.totalQty || 0;
    c.totalBelanja += o.total || 0;
    c.orderCount += 1;
    if (!c.lastOrderAt || o.createdAt > c.lastOrderAt) { c.lastOrderAt = o.createdAt; c.nama = o.nama; }
    map[wa] = c;
  });
  return Object.keys(map).map(function (k) { return map[k]; });
}

/* ---- "sering dibeli bersama" (BUKAN best seller) ----
   Hitung co-occurrence: dari semua pesanan (tanpa yang ditolak) yang
   berisi itemId, kue lain apa saja yang muncul dalam pesanan YANG SAMA,
   diurutkan dari yang paling sering. Tanpa riwayat pesanan -> kosong. */
function relatedItems(orders, itemId) {
  if (!MENU[itemId]) return [];
  const counts = {};
  orders.forEach(function (o) {
    if (o.status === 'ditolak') return;
    const ids = (o.items || []).map(function (it) { return it.id; });
    if (ids.indexOf(itemId) === -1) return;
    ids.forEach(function (id) { if (id !== itemId) counts[id] = (counts[id] || 0) + 1; });
  });
  return Object.keys(counts).map(function (id) {
    return { id: id, name: MENU[id].name, price: MENU[id].price, count: counts[id] };
  }).sort(function (a, b) { return b.count - a.count; });
}
function soldTodayByItem(orders) {
  const today = todayKeyJakarta(new Date());
  const sold = {};
  orders.forEach(function (o) {
    if (o.status === 'ditolak') return;
    if (todayKeyJakarta(new Date(o.createdAt)) !== today) return;
    (o.items || []).forEach(function (it) { sold[it.id] = (sold[it.id] || 0) + it.qty; });
  });
  return sold;
}
/* Aturan saran produksi besok (deterministik, didokumentasikan di README):
   laku hari ini N (>0) -> saran N+2 box (maks 30); laku 0 dan stok <= 5 ->
   saran 5 box; laku 0 dan stok aman -> saran 0. */
function productionSuggestions(orders, stock) {
  const sold = soldTodayByItem(orders);
  return Object.keys(MENU).map(function (id) {
    const s = sold[id] || 0;
    const suggest = s > 0 ? Math.min(s + 2, 30) : (stock[id] <= 5 ? 5 : 0);
    return { id: id, name: MENU[id].name, soldToday: s, stock: stock[id], suggest: suggest };
  });
}

/* ---- foto bukti transfer (data URL -> file di data/proofs/) ---- */
function parseProof(dataUrl) {
  if (typeof dataUrl !== 'string') return { error: 'Foto bukti tidak valid.' };
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!m) return { error: 'Foto bukti harus JPG, PNG, atau WebP.' };
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch (e) { return { error: 'Foto bukti tidak valid.' }; }
  if (!buf.length) return { error: 'Foto bukti tidak valid.' };
  if (buf.length > MAX_PROOF_BYTES) return { error: 'Foto bukti terlalu besar (maks 5 MB).' };
  return { ext: PROOF_MIME[m[1]], buf: buf };
}
function saveProof(orderId, parsed) {
  try {
    fs.mkdirSync(PROOFS_DIR, { recursive: true });
    const file = orderId + '.' + parsed.ext;
    fs.writeFileSync(path.join(PROOFS_DIR, file), parsed.buf);
    return '/proofs/' + file;
  } catch (e) { console.error('Gagal menyimpan bukti:', e.message); return null; }
}

/* ---- logika MURNI agen (tanpa HTTP) — bisa dites langsung ---- */
function orderTotal(items) {
  let total = 0, qty = 0;
  // Harga per item diambil dari it.price (sudah termasuk diskon promo
  // kalau ada) — BUKAN dari MENU, supaya total cocok dengan yang dibayar.
  items.forEach(function (it) { total += it.price * it.qty; qty += it.qty; });
  return { total: total, qty: qty };
}
function orderStatus(total, qty) {
  // Aturan human-in-the-loop: pesanan besar butuh persetujuan pemilik toko.
  return (total >= 100000 || qty >= 20) ? 'perlu-persetujuan' : 'diterima';
}
/* ---- FITUR 8: status pesanan dikontrol pemilik ----
   Tahap: diterima -> diproses -> packing -> siap-diambil / siap-diantar.
   Pemilik bebas menekan tahap mana pun (tidak dipaksa berurutan). */
const ORDER_STATUSES = ['perlu-persetujuan', 'ditolak', 'diterima', 'diproses', 'packing', 'siap-diambil', 'siap-diantar'];
const STAGE_STATUSES = ['diterima', 'diproses', 'packing', 'siap-diambil', 'siap-diantar'];
function stageMessage(order, status) {
  const m = {
    'diterima': 'Pesanan ' + order.nama + ' diterima dan dicatat.',
    'diproses': 'Pesanan ' + order.nama + ' sedang diproses.',
    'packing': 'Pesanan ' + order.nama + ' sedang di-packing.',
    'siap-diambil': 'Pesanan ' + order.nama + ' siap diambil.',
    'siap-diantar': 'Pesanan ' + order.nama + ' siap diantar.'
  };
  return m[status] || agentMessageFor(order);
}
function itemsSummary(items) {
  return items.map(function (it) { return it.qty + ' box ' + MENU[it.id].name; }).join(', ');
}
function agentMessageFor(order) {
  if (order.status === 'perlu-persetujuan') {
    return 'Pesanan ' + order.nama + ' dicatat, tapi totalnya ' + fmt(order.total) +
      ' — perlu persetujuan pemilik toko dulu ya.';
  }
  return 'Pesanan ' + order.nama + ' dicatat: ' + itemsSummary(order.items) +
    ', total ' + fmt(order.total) + '.';
}
function ruleSuggestions(orders, stock) {
  const out = [];
  Object.keys(MENU).forEach(function (id) {
    if (stock[id] <= 5) {
      out.push('Stok ' + MENU[id].name + ' tinggal ' + stock[id] +
        ' box, besok bikin ' + Math.max(10, 20 - stock[id]) + ' box lagi.');
    }
  });
  const sold = {};
  orders.forEach(function (o) {
    if (o.status === 'ditolak') return;
    (o.items || []).forEach(function (it) { sold[it.id] = (sold[it.id] || 0) + it.qty; });
  });
  let best = null, bestQty = 0;
  Object.keys(sold).forEach(function (id) { if (sold[id] > bestQty) { best = id; bestQty = sold[id]; } });
  if (best) out.push('Kue paling laku: ' + MENU[best].name + ' (' + bestQty + ' box terjual).');
  if (out.length === 0) out.push('Stok semua kue aman (masing-masing di atas 5 box). Belum ada pesanan yang perlu perhatian.');
  return out;
}
function ruleChatReply(message, stock) {
  const m = (message || '').toLowerCase();
  const has = function () { return Array.prototype.some.call(arguments, function (w) { return m.indexOf(w) !== -1; }); };
  if (has('halo', 'hai', 'selamat pagi', 'selamat siang', 'selamat sore', 'selamat malam', 'hello')) {
    return 'Halo! Saya Nia AI, asisten toko kue Nia. Saya bisa bantu soal harga, stok, cara pesan, dan pembayaran. Mau tanya apa?';
  }
  if (has('stok', 'sisa', 'habis', 'tersedia', 'ready')) {
    const lines = Object.keys(MENU).map(function (id) { return MENU[id].name + ': ' + stock[id] + ' box'; });
    return 'Stok hari ini — ' + lines.join(', ') + '.';
  }
  if (has('jam', 'buka', 'tutup', 'operasional')) {
    return 'Jam buka tidak tertulis di situs kami — silakan chat WhatsApp toko di ' + WA_DISPLAY + ' untuk menanyakannya.';
  }
  if (has('dana', 'qris', 'bayar', 'transfer', 'pembayaran')) {
    return 'Pembayaran bisa lewat QRIS (TOKO IHSAN) atau transfer DANA ke ' + DANA_NUMBER + '. Setelah transfer, kirim bukti transfer lewat WhatsApp kami.';
  }
  if (has('alamat', 'lokasi', 'dimana', 'di mana', 'tempat')) {
    return 'Alamat kami: ' + ADDRESS + '.';
  }
  if (has('wa', 'whatsapp', 'kontak', 'hubungi', 'instagram', 'ig')) {
    return 'Chat kami di WhatsApp ' + WA_DISPLAY + ' atau Instagram ' + INSTAGRAM + '.';
  }
  if (has('pesan', 'cara', 'order', 'beli', 'pesan')) {
    return 'Cara pesan: pilih kue di menu, tekan + Keranjang, lalu Lanjut ke Pembayaran, pilih QRIS atau Transfer DANA, dan kirim bukti transfer lewat WhatsApp.';
  }
  const found = Object.keys(MENU).filter(function (id) { return m.indexOf(MENU[id].name.toLowerCase()) !== -1; });
  if (found.length || has('harga', 'berapa', 'menu', 'kue', 'daftar')) {
    const lines = Object.keys(MENU).map(function (id) {
      return MENU[id].name + ' (' + MENU[id].isi + ') ' + fmt(MENU[id].price);
    });
    return 'Menu kami: ' + lines.join(', ') + '.';
  }
  return 'Saya Nia AI, asisten toko kue Nia. Saya bisa bantu soal harga, stok, cara pesan, dan pembayaran. Mau tanya apa?';
}

/* ---- panggil Gemini (hanya kalau ada kunci; kalau gagal, pemanggil fallback) ---- */
async function callGemini(prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('no-key');
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 15000);
  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=' + encodeURIComponent(key),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        signal: ctrl.signal
      }
    );
    if (!res.ok) throw new Error('gemini-http-' + res.status);
    const data = await res.json();
    const text = data && data.candidates && data.candidates[0] && data.candidates[0].content &&
      data.candidates[0].content.parts && data.candidates[0].content.parts[0] &&
      data.candidates[0].content.parts[0].text;
    if (!text) throw new Error('gemini-empty');
    return String(text).trim();
  } finally { clearTimeout(timer); }
}
/* ---- panggil Gemini vision (untuk pemeriksaan foto bukti transfer) ----
   Mengirim gambar sebagai inlineData base64 + satu pertanyaan singkat.
   Timeout 10 detik; semua kegagalan dilempar ke pemanggil (fallback). */
async function callGeminiVision(prompt, mimeType, b64) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('no-key');
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 10000);
  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=' + encodeURIComponent(key),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [
            { text: prompt },
            { inlineData: { mimeType: mimeType, data: b64 } }
          ] }]
        }),
        signal: ctrl.signal
      }
    );
    if (!res.ok) throw new Error('gemini-http-' + res.status);
    const data = await res.json();
    const text = data && data.candidates && data.candidates[0] && data.candidates[0].content &&
      data.candidates[0].content.parts && data.candidates[0].content.parts[0] &&
      data.candidates[0].content.parts[0].text;
    if (!text) throw new Error('gemini-empty');
    return String(text).trim();
  } finally { clearTimeout(timer); }
}
/* Periksa foto bukti transfer secara ASINKRON (fire-and-forget): dipanggil
   SETELAH pesanan disimpan + respons 201 dikirim, jadi tidak pernah
   memperlambat pembuatan pesanan. Tanpa kunci -> 'tidak-dicek' dengan
   catatan jujur; key tidak valid / timeout / jawaban tidak jelas ->
   'tidak-dicek' juga, bukan pura-pura sudah diperiksa. */
async function checkProofWithGemini(orderId, parsedProof) {
  const mime = parsedProof.ext === 'png' ? 'image/png'
    : parsedProof.ext === 'webp' ? 'image/webp' : 'image/jpeg';
  const b64 = parsedProof.buf.toString('base64');
  let verdict = 'tidak-dicek';
  let note = 'Pemeriksaan gagal — periksa manual.';
  try {
    const text = await callGeminiVision(
      'Lihat gambar ini. Apakah gambar ini terlihat seperti bukti transfer pembayaran — ' +
      'misalnya struk transfer bank, mobile banking, DANA, GoPay, OVO, atau QRIS? ' +
      'Jawab hanya dengan satu kata: BUKTI jika ya, BUKAN jika tidak.',
      mime, b64);
    const up = text.toUpperCase();
    if (up.indexOf('BUKAN') !== -1) {
      verdict = 'bukan-bukti';
      note = 'Gambar ini tidak terlihat seperti bukti transfer — periksa manual.';
    } else if (up.indexOf('BUKTI') !== -1) {
      verdict = 'kemungkinan-bukti';
      note = 'Gambar ini terlihat seperti bukti transfer.';
    } else {
      note = 'Jawaban AI tidak jelas — periksa manual.';
    }
  } catch (e) {
    note = 'Pemeriksaan gagal (' + (e && e.message ? e.message : 'error') + ') — periksa manual.';
  }
  try {
    const orders = loadOrders();
    const o = orders.find(function (x) { return x.id === orderId; });
    if (o) {
      o.proofCheck = { verdict: verdict, note: note, checkedAt: new Date().toISOString() };
      saveJson(ORDERS_FILE, orders);
    }
  } catch (e) { /* jangan pernah merusak server karena pemeriksaan */ }
}
function shopContext(stock) {
  const menu = Object.keys(MENU).map(function (id) {
    return MENU[id].name + ' (' + MENU[id].isi + ') ' + fmt(MENU[id].price) + ', stok ' + stock[id] + ' box';
  }).join('; ');
  return 'Toko: Kedai Kue Nia, Sukadana, Lampung Timur. Alamat: ' + ADDRESS +
    '. WhatsApp: ' + WA_DISPLAY + '. Instagram: ' + INSTAGRAM +
    '. Pembayaran: QRIS (TOKO IHSAN) atau transfer DANA ke ' + DANA_NUMBER +
    '. Menu dan stok: ' + menu + '.';
}

/* ---- util HTTP ---- */
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function sendText(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': (type || 'text/html') + '; charset=utf-8' });
  res.end(body);
}
function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on('data', function (c) {
      size += c.length;
      if (size > (limit || 65536)) { reject(new Error('body-too-large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

const CONTENT_TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};

/* ---- handler API ---- */
async function handleApi(req, res, url) {
  const pathname = url.pathname;

  if (req.method === 'GET' && pathname === '/api/status') {
    const orders = loadOrders();
    const stock = loadStock();
    const low = Object.keys(stock).filter(function (id) { return stock[id] <= 5; }).length;
    const pending = orders.filter(function (o) { return o.status === 'perlu-persetujuan'; }).length;
    return sendJson(res, 200, {
      ai: aiMode(),
      jumlahOrder: orders.length,
      menungguPersetujuan: pending,
      stokMenipis: low,
      pendapatan: orders.filter(function (o) { return o.status === 'diterima'; })
        .reduce(function (s, o) { return s + o.total; }, 0)
    });
  }

  if (req.method === 'GET' && pathname === '/api/orders') {
    const orders = loadOrders().slice().reverse(); // terbaru dulu
    return sendJson(res, 200, { orders: orders });
  }

  // Lacak pesanan (pelanggan): satu pesanan berdasarkan kode NIA-...
  if (req.method === 'GET' && pathname.indexOf('/api/order/') === 0) {
    const id = decodeURIComponent(pathname.slice('/api/order/'.length));
    const order = loadOrders().find(function (o) { return o.id === id; });
    if (!order) return sendJson(res, 404, { error: 'Kode tidak ditemukan, periksa lagi.' });
    return sendJson(res, 200, {
      order: {
        id: order.id, nama: order.nama, items: order.items, subtotal: order.subtotal || order.total,
        total: order.total,
        status: order.status, createdAt: order.createdAt, proofUrl: order.proofUrl || null,
        senderName: order.senderName || null, waNumber: order.waNumber || null,
        promoApplied: order.promoApplied || null, proofCheck: order.proofCheck || null,
        fulfil: order.fulfil || 'today', fulfilDate: order.fulfilDate || null,
        fulfilLabel: order.fulfilLabel || 'Hari ini',
        voucher: order.voucher || null, delivery: order.delivery || null,
        reviewed: loadReviews().some(function (r) { return r.orderId === order.id; })
      }
    });
  }

  // Laporan hari ini (tanggal lokal Asia/Jakarta).
  if (req.method === 'GET' && pathname === '/api/report') {
    const orders = loadOrders();
    const stock = loadStock();
    const today = todayKeyJakarta(new Date());
    const todays = orders.filter(function (o) { return todayKeyJakarta(new Date(o.createdAt)) === today; });
    const byStatus = { diterima: 0, 'perlu-persetujuan': 0, ditolak: 0 };
    let incomeDiterima = 0, incomeMenunggu = 0;
    const sold = {};
    todays.forEach(function (o) {
      if (byStatus[o.status] !== undefined) byStatus[o.status]++;
      if (o.status === 'diterima') incomeDiterima += o.total;
      if (o.status === 'perlu-persetujuan') incomeMenunggu += o.total;
      if (o.status !== 'ditolak') {
        (o.items || []).forEach(function (it) { sold[it.id] = (sold[it.id] || 0) + it.qty; });
      }
    });
    let best = null, bestQty = 0;
    Object.keys(sold).forEach(function (id) { if (sold[id] > bestQty) { best = id; bestQty = sold[id]; } });
    return sendJson(res, 200, {
      date: today,
      totalOrders: todays.length,
      diterima: byStatus.diterima,
      menunggu: byStatus['perlu-persetujuan'],
      ditolak: byStatus.ditolak,
      incomeDiterima: incomeDiterima,
      incomeMenunggu: incomeMenunggu,
      bestSeller: best ? { id: best, name: MENU[best].name, qty: bestQty } : null,
      stock: stockItems(stock)
    });
  }

  // Daftar promo + usulan otomatis (lihat maybeProposePromo).
  if (req.method === 'GET' && pathname === '/api/promos') {
    const promos = maybeProposePromo(loadStock());
    return sendJson(res, 200, {
      promos: promos.slice().reverse(), // terbaru dulu
      active: getActivePromo()
    });
  }

  // Setujui / tolak / hentikan promo: POST /api/promos/:id/approve|reject|stop
  if (req.method === 'POST' && pathname.indexOf('/api/promos/') === 0) {
    const parts = pathname.slice('/api/promos/'.length).split('/');
    const id = decodeURIComponent(parts[0] || '');
    const action = parts[1] || '';
    if (['approve', 'reject', 'stop'].indexOf(action) === -1) {
      return sendJson(res, 404, { error: 'Aksi promo tidak dikenal.' });
    }
    try { await readBody(req); } catch (e) { /* body promo boleh kosong */ }
    const promos = loadPromos();
    const promo = promos.find(function (p) { return p.id === id; });
    if (!promo) return sendJson(res, 404, { error: 'Promo tidak ditemukan.' });
    if (action === 'approve') {
      if (promo.status !== 'diusulkan') {
        return sendJson(res, 400, { error: 'Hanya promo yang diusulkan yang bisa disetujui.' });
      }
      // Maksimal satu promo aktif: hentikan promo aktif lain dulu.
      promos.forEach(function (p) { if (p.status === 'aktif') p.status = 'berhenti'; });
      promo.status = 'aktif';
      promo.decidedAt = new Date().toISOString();
    } else if (action === 'reject') {
      if (promo.status !== 'diusulkan') {
        return sendJson(res, 400, { error: 'Hanya promo yang diusulkan yang bisa ditolak.' });
      }
      promo.status = 'ditolak';
      promo.decidedAt = new Date().toISOString();
      promo.stockAtDecision = loadStock()[promo.itemId];
    } else { // stop
      if (promo.status !== 'aktif') {
        return sendJson(res, 400, { error: 'Hanya promo aktif yang bisa dihentikan.' });
      }
      promo.status = 'berhenti';
      promo.decidedAt = new Date().toISOString();
    }
    savePromos(promos);
    return sendJson(res, 200, { promo: promo, active: getActivePromo() });
  }

  if (req.method === 'GET' && pathname === '/api/stock') {
    return sendJson(res, 200, { stock: stockItems(loadStock()) });
  }

  if (req.method === 'POST' && pathname === '/api/restock') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    // Restok semua: kembalikan SEMUA kue ke stok awal (20 box).
    if (body.all === true) {
      const fresh = Object.assign({}, SEED_STOCK);
      saveJson(STOCK_FILE, fresh);
      return sendJson(res, 200, { ok: true, stock: stockItems(fresh) });
    }
    const id = body.id;
    const qty = Math.floor(Number(body.qty));
    if (!MENU[id]) return sendJson(res, 400, { error: 'Kue tidak ditemukan.' });
    if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
      return sendJson(res, 400, { error: 'Jumlah restok harus 1–100 box.' });
    }
    const stock = loadStock();
    stock[id] += qty;
    saveJson(STOCK_FILE, stock);
    return sendJson(res, 200, { ok: true, stock: stockItems(stock) });
  }

  if (req.method === 'GET' && pathname === '/api/suggestions') {
    const orders = loadOrders();
    const stock = loadStock();
    const perItem = productionSuggestions(orders, stock);
    if (aiMode() === 'gemini') {
      try {
        const prompt = 'Kamu asisten toko kue Nia di Sukadana. ' + shopContext(stock) +
          '. Beri 2-4 saran singkat (satu saran per baris, tanpa nomor, tanpa basa-basi) ' +
          'untuk pemilik toko soal stok dan kue yang laku, berdasarkan data di atas. Jawab Bahasa Indonesia.';
        const text = await callGemini(prompt);
        const suggestions = text.split('\n').map(function (s) { return s.replace(/^[-•\d.)\s]+/, '').trim(); })
          .filter(function (s) { return s.length > 0; });
        if (suggestions.length) return sendJson(res, 200, { mode: 'gemini', suggestions: suggestions, perItem: perItem });
      } catch (e) { /* jatuh ke mode aturan di bawah */ }
      const s = ruleSuggestions(orders, stock);
      return sendJson(res, 200, { mode: 'simulasi', suggestions: s, perItem: perItem, catatan: 'Gemini tidak bisa dihubungi, memakai saran aturan.' });
    }
    return sendJson(res, 200, { mode: 'simulasi', suggestions: ruleSuggestions(orders, stock), perItem: perItem });
  }

  if (req.method === 'POST' && pathname === '/api/order') {
    let raw;
    try { raw = await readBody(req, MAX_ORDER_BODY); } catch (e) {
      if (e && e.message === 'body-too-large') {
        return sendJson(res, 400, { error: 'Pesanan terlalu besar — foto bukti maks 5 MB.' });
      }
      return sendJson(res, 400, { error: 'Isi pesanan tidak valid.' });
    }
    let body;
    try { body = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'Isi pesanan tidak valid.' }); }
    const nama = String(body.nama || '').trim();
    if (!nama) return sendJson(res, 400, { error: 'Isi dulu nama kamu' });
    // Data konfirmasi pembayaran (wajib di langkah bayar): nama pengirim
    // dan nomor WhatsApp. Validasi server sebagai pengaman kedua.
    const senderName = String(body.senderName || '').trim().slice(0, 100);
    if (!senderName) return sendJson(res, 400, { error: 'Isi dulu nama pengirim' });
    const waNumber = normalizeWaNumber(body.waNumber);
    if (!validWaNumber(waNumber)) return sendJson(res, 400, { error: 'Nomor WhatsApp tidak valid' });
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (!rawItems.length) return sendJson(res, 400, { error: 'Keranjang masih kosong.' });
    const items = [];
    for (let i = 0; i < rawItems.length; i++) {
      const id = rawItems[i].id;
      const qty = Math.floor(Number(rawItems[i].qty));
      if (!MENU[id] || !Number.isInteger(qty) || qty < 1 || qty > 99) {
        return sendJson(res, 400, { error: 'Item pesanan tidak valid.' });
      }
      items.push({ id: id, name: MENU[id].name, isi: MENU[id].isi, qty: qty, price: MENU[id].price, subtotal: MENU[id].price * qty });
    }
    const method = body.method === 'dana' ? 'dana' : 'qris';
    const catatan = String(body.catatan || '').trim().slice(0, 300);
    // Foto bukti (opsional): validasi dulu SEBELUM stok dipotong, supaya
    // pesanan yang ditolak karena bukti tidak merusak stok.
    let parsedProof = null;
    if (body.proof !== undefined && body.proof !== null && body.proof !== '') {
      parsedProof = parseProof(body.proof);
      if (parsedProof.error) return sendJson(res, 400, { error: parsedProof.error });
    }
    // Validasi stok SEBELUM mengurangi: pesanan tidak boleh melebihi stok
    // yang tersisa — kalau ada yang kurang, tolak dengan pesan yang jelas
    // dan JANGAN potong stok sama sekali.
    const stock = loadStock();
    for (let i = 0; i < items.length; i++) {
      if (items[i].qty > stock[items[i].id]) {
        return sendJson(res, 400, { error: 'Stok ' + MENU[items[i].id].name +
          ' tidak cukup (tersisa ' + stock[items[i].id] + ').' });
      }
    }
    // Promo aktif (kalau ada): harga per item yang cocok didiskon, dan
    // dicatat di pesanan sebagai promoApplied.
    const activePromo = getActivePromo();
    let promoApplied = null;
    if (activePromo) {
      let anyHit = false;
      items.forEach(function (it) {
        const disc = promoUnitPrice(it.id, activePromo);
        if (disc !== MENU[it.id].price) {
          anyHit = true;
          it.priceBefore = MENU[it.id].price;
          it.price = disc;
          it.subtotal = disc * it.qty;
        }
      });
      if (anyHit) {
        promoApplied = { promoId: activePromo.id, itemId: activePromo.itemId, discountPct: activePromo.discountPct };
      }
    }
    const calc = orderTotal(items); // subtotal dihitung server — JANGAN percaya total dari client
    // FITUR 2 — pre-order: 'today' (default) atau 'tomorrow'.
    // Stok dipotong saat pesanan dibuat (reservasi sekarang) — lihat README.
    const fulfil = body.fulfil === 'tomorrow' ? 'tomorrow' : 'today';
    const fulfilDate = fulfil === 'tomorrow' ? tomorrowKeyJakarta() : todayKeyJakarta(new Date());
    const fulfilLabel = fulfil === 'tomorrow'
      ? 'Besok, ' + jakartaDateLong(new Date(Date.now() + 24 * 3600 * 1000))
      : 'Hari ini';
    // FITUR 3 — voucher: validasi server (ada, aktif, sisa pemakaian ada,
    // belum kedaluwarsa) -> 400 kalau tidak valid.
    let voucher = null;
    if (body.voucherCode) {
      const v = findVoucher(body.voucherCode);
      const chk = voucherCheck(v);
      if (!chk.valid) return sendJson(res, 400, { error: chk.reason });
      voucher = { code: v.code, discountPct: v.discountPct, discountAmount: 0 };
    }
    // FITUR 7 — pengiriman: 'ambil' (gratis, default) atau 'antar' ke zona
    // yang sudah dibuat pemilik di dashboard. Ongkir diambil dari data zona
    // server — JANGAN percaya ongkir dari client.
    let delivery = { method: 'ambil', zoneId: null, zoneName: 'Ambil Sendiri', fee: 0 };
    if (body.delivery && body.delivery.method === 'antar') {
      const zone = loadZones().find(function (z) { return z.id === body.delivery.zoneId; });
      if (!zone) return sendJson(res, 400, { error: 'Area antar tidak ditemukan.' });
      delivery = { method: 'antar', zoneId: zone.id, zoneName: zone.name, fee: zone.fee };
    }
    const voucherDiscount = voucher ? Math.round(calc.total * voucher.discountPct / 100) : 0;
    if (voucher) voucher.discountAmount = voucherDiscount;
    // Total akhir = subtotal (harga promo) - diskon voucher + ongkir.
    const finalTotal = calc.total - voucherDiscount + delivery.fee;
    const status = orderStatus(finalTotal, calc.qty);
    // Kurangi stok (sudah divalidasi di atas, jadi tidak mungkin negatif),
    // catat yang benar-benar terpotong untuk pengembalian saat ditolak.
    const deducted = {};
    items.forEach(function (it) {
      const before = stock[it.id];
      stock[it.id] = Math.max(0, before - it.qty);
      deducted[it.id] = before - stock[it.id];
    });
    saveJson(STOCK_FILE, stock);
    const order = {
      id: 'NIA-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 900 + 100),
      nama: nama, items: items, subtotal: calc.total, total: finalTotal, totalQty: calc.qty,
      method: method, catatan: catatan, status: status, deducted: deducted,
      senderName: senderName, waNumber: waNumber,
      promoApplied: promoApplied, proofCheck: null,
      fulfil: fulfil, fulfilDate: fulfilDate, fulfilLabel: fulfilLabel,
      voucher: voucher, delivery: delivery,
      proofUrl: null,
      createdAt: new Date().toISOString()
    };
    if (parsedProof) {
      order.proofUrl = saveProof(order.id, parsedProof);
      // Tanpa kunci Gemini: nyatakan jujur belum dicek (simulasi).
      // Dengan kunci: pemeriksaan vision Gemini jalan asinkron setelah
      // respons 201 dikirim — pesanan tidak pernah menunggu pemeriksaan.
      order.proofCheck = process.env.GEMINI_API_KEY
        ? { verdict: 'tidak-dicek', note: 'Memeriksa foto…', checkedAt: null }
        : { verdict: 'tidak-dicek', note: 'Simulasi — butuh API key Gemini', checkedAt: new Date().toISOString() };
    }
    order.agentMessage = agentMessageFor(order);
    const orders = loadOrders();
    orders.push(order);
    saveJson(ORDERS_FILE, orders);
    // Voucher: pemakaian berkurang saat pesanan dibuat (dipesan = diterima
    // sistem). Kalau pemilik menolak pesanan, pemakaian dikembalikan
    // (lihat /api/approve). Tanpa ini, satu voucher bisa dipakai
    // melebihi maks pemakaian oleh pesanan yang menunggu persetujuan.
    if (voucher) {
      const vouchers = loadVouchers();
      const v = vouchers.find(function (x) { return x.code === voucher.code; });
      if (v) { v.usedCount += 1; saveVouchers(vouchers); }
    }
    if (parsedProof && process.env.GEMINI_API_KEY) {
      checkProofWithGemini(order.id, parsedProof).catch(function () { /* fallback sudah di dalam */ });
    }
    return sendJson(res, 201, { order: order });
  }

  if (req.method === 'POST' && pathname.indexOf('/api/approve/') === 0) {
    const id = decodeURIComponent(pathname.slice('/api/approve/'.length));
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const orders = loadOrders();
    const order = orders.find(function (o) { return o.id === id; });
    if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan.' });
    if (order.status !== 'perlu-persetujuan') {
      return sendJson(res, 400, { error: 'Pesanan ini sudah ' + order.status + ', tidak bisa diubah lagi.' });
    }
    if (body.approve === true) {
      order.status = 'diterima';
      order.agentMessage = 'Pesanan ' + order.nama + ' disetujui pemilik toko: ' +
        itemsSummary(order.items) + ', total ' + fmt(order.total) + '.';
    } else if (body.approve === false) {
      order.status = 'ditolak';
      order.agentMessage = 'Pesanan ' + order.nama + ' ditolak pemilik toko.';
      // Kembalikan stok yang tadi terpotong.
      const stock = loadStock();
      Object.keys(order.deducted || {}).forEach(function (itemId) { stock[itemId] += order.deducted[itemId]; });
      saveJson(STOCK_FILE, stock);
      // Kembalikan pemakaian voucher yang tadi dipesan.
      if (order.voucher) {
        const vouchers = loadVouchers();
        const v = vouchers.find(function (x) { return x.code === order.voucher.code; });
        if (v && v.usedCount > 0) { v.usedCount -= 1; saveVouchers(vouchers); }
      }
    } else {
      return sendJson(res, 400, { error: 'Kirim {approve: true} atau {approve: false}.' });
    }
    saveJson(ORDERS_FILE, orders);
    return sendJson(res, 200, { order: order });
  }

  /* ---- FITUR 8: ubah status pesanan (kontrol pemilik) ----
     POST /api/orders/:id/status {status}
     Aturan: pesanan ditolak tidak bisa diubah lagi; pesanan
     perlu-persetujuan harus disetujui dulu (Setujui/Tolak) sebelum masuk
     tahap diproses/packing/siap. Antar tahap bebas (tidak harus berurutan);
     salah tekan bisa diperbaiki dengan menekan tahap yang benar. */
  if (req.method === 'POST' && pathname.indexOf('/api/orders/') === 0) {
    const parts = pathname.slice('/api/orders/'.length).split('/');
    const id = decodeURIComponent(parts[0] || '');
    if (parts[1] !== 'status' || parts.length !== 2) {
      return sendJson(res, 404, { error: 'API tidak ditemukan.' });
    }
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const target = String(body.status || '').trim();
    if (ORDER_STATUSES.indexOf(target) === -1) {
      return sendJson(res, 400, { error: 'Status tidak dikenal.' });
    }
    const orders = loadOrders();
    const order = orders.find(function (o) { return o.id === id; });
    if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan.' });
    if (order.status === 'ditolak') {
      return sendJson(res, 400, { error: 'Pesanan yang ditolak tidak bisa diubah lagi.' });
    }
    if (order.status === 'perlu-persetujuan' && target !== 'diterima' && target !== 'ditolak') {
      return sendJson(res, 400, { error: 'Pesanan perlu disetujui dulu sebelum masuk tahap diproses.' });
    }
    if (target === 'ditolak') {
      // Tolak dari tahap mana pun: kembalikan stok yang tadi terpotong
      // dan pemakaian voucher yang tadi dipesan.
      order.status = 'ditolak';
      order.agentMessage = 'Pesanan ' + order.nama + ' ditolak pemilik toko.';
      const stock = loadStock();
      Object.keys(order.deducted || {}).forEach(function (itemId) { stock[itemId] += order.deducted[itemId]; });
      saveJson(STOCK_FILE, stock);
      if (order.voucher) {
        const vouchers = loadVouchers();
        const v = vouchers.find(function (x) { return x.code === order.voucher.code; });
        if (v && v.usedCount > 0) { v.usedCount -= 1; saveVouchers(vouchers); }
      }
      saveJson(ORDERS_FILE, orders);
      return sendJson(res, 200, { order: order });
    }
    // 'diterima' dari perlu-persetujuan = sama dengan Setujui (stok sudah
    // terpotong saat pesanan dibuat, jadi tidak ada perubahan stok).
    order.status = target;
    order.agentMessage = stageMessage(order, target);
    saveJson(ORDERS_FILE, orders);
    return sendJson(res, 200, { order: order });
  }

  if (req.method === 'POST' && pathname === '/api/agent/chat') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Pesan tidak valid.' }); }
    const message = String(body.message || '').trim();
    if (!message) return sendJson(res, 400, { error: 'Tulis dulu pertanyaanmu.' });
    const stock = loadStock();
    if (aiMode() === 'gemini') {
      try {
        const prompt = 'Kamu asisten toko kue Nia di Sukadana. Jawab singkat Bahasa Indonesia, ' +
          'hanya soal toko ini, jangan mengarang harga atau stok. ' +
          'Kalau ditanya hal yang tidak ada datanya (mis. jam buka), katakan tidak tertulis dan arahkan ke WhatsApp toko. ' +
          'Data toko: ' + shopContext(stock) +
          '\nPertanyaan pelanggan: ' + message;
        const reply = await callGemini(prompt);
        return sendJson(res, 200, { mode: 'gemini', reply: reply });
      } catch (e) { /* jatuh ke jawaban aturan */ }
    }
    return sendJson(res, 200, { mode: 'simulasi', reply: ruleChatReply(message, stock) });
  }

  /* ---- FITUR 1: pengingat stok menipis ----
     Ambang: stok <= 5 dan > 0 -> "Menipis"; stok 0 -> "Habis". */
  if (req.method === 'GET' && pathname === '/api/alerts') {
    const stock = loadStock();
    const alerts = Object.keys(MENU).map(function (id) {
      return { id: id, name: MENU[id].name, isi: MENU[id].isi, stock: stock[id],
        level: stock[id] === 0 ? 'habis' : (stock[id] <= 5 ? 'menipis' : 'aman') };
    }).filter(function (a) { return a.level !== 'aman'; });
    return sendJson(res, 200, { alerts: alerts });
  }

  /* ---- FITUR 3: voucher & pelanggan setia ---- */
  if (req.method === 'GET' && pathname === '/api/vouchers') {
    const vouchers = loadVouchers().slice().reverse(); // terbaru dulu
    return sendJson(res, 200, { vouchers: vouchers });
  }
  if (req.method === 'POST' && pathname === '/api/vouchers') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const code = String(body.code || '').trim().toUpperCase();
    const discountPct = Math.floor(Number(body.discountPct));
    const maxUses = Math.floor(Number(body.maxUses));
    const expiresAt = body.expiresAt ? String(body.expiresAt).trim().slice(0, 10) : null;
    if (!/^[A-Z0-9]{3,20}$/.test(code)) {
      return sendJson(res, 400, { error: 'Kode voucher harus 3–20 huruf/angka.' });
    }
    if (!Number.isInteger(discountPct) || discountPct < 5 || discountPct > 50) {
      return sendJson(res, 400, { error: 'Diskon harus 5–50%.' });
    }
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000) {
      return sendJson(res, 400, { error: 'Maks pemakaian harus 1–1000.' });
    }
    if (expiresAt && isNaN(new Date(expiresAt + 'T00:00:00+07:00').getTime())) {
      return sendJson(res, 400, { error: 'Tanggal kedaluwarsa tidak valid.' });
    }
    if (findVoucher(code)) return sendJson(res, 400, { error: 'Kode voucher sudah dipakai.' });
    const vouchers = loadVouchers();
    const v = { code: code, discountPct: discountPct, maxUses: maxUses, usedCount: 0,
      expiresAt: expiresAt, active: true, createdAt: new Date().toISOString() };
    vouchers.push(v);
    saveVouchers(vouchers);
    return sendJson(res, 201, { voucher: v });
  }
  // Cek kode voucher dari toko (sebelum checkout): tidak mengurangi pemakaian.
  if (req.method === 'POST' && pathname === '/api/vouchers/check') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const v = findVoucher(body.code);
    const chk = voucherCheck(v);
    if (!chk.valid) return sendJson(res, 200, { valid: false, reason: chk.reason });
    return sendJson(res, 200, { valid: true, code: v.code, discountPct: v.discountPct });
  }
  // Voucher reward pelanggan setia: diskon 20%, sekali pakai, kode otomatis.
  if (req.method === 'POST' && pathname === '/api/vouchers/reward') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const wa = normalizeWaNumber(body.waNumber);
    const customers = customersFromOrders(loadOrders());
    const c = customers.find(function (x) { return x.waNumber === wa; });
    if (!c) return sendJson(res, 404, { error: 'Pelanggan tidak ditemukan.' });
    if (c.totalBox < 5) return sendJson(res, 400, { error: 'Pelanggan belum berhak reward (total di bawah 5 box).' });
    const vouchers = loadVouchers();
    let code;
    do {
      code = 'SETIA-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    } while (vouchers.some(function (v) { return v.code === code; }));
    const v = { code: code, discountPct: 20, maxUses: 1, usedCount: 0,
      expiresAt: null, active: true, createdAt: new Date().toISOString(), forWa: wa };
    vouchers.push(v);
    saveVouchers(vouchers);
    return sendJson(res, 201, { voucher: v, customer: c });
  }
  // Aktif/nonaktifkan voucher: POST /api/vouchers/:code/toggle
  if (req.method === 'POST' && pathname.indexOf('/api/vouchers/') === 0) {
    const parts = pathname.slice('/api/vouchers/'.length).split('/');
    const code = decodeURIComponent(parts[0] || '').toUpperCase();
    const action = parts[1] || '';
    if (action !== 'toggle') return sendJson(res, 404, { error: 'Aksi voucher tidak dikenal.' });
    try { await readBody(req); } catch (e) { /* body boleh kosong */ }
    const vouchers = loadVouchers();
    const v = vouchers.find(function (x) { return x.code === code; });
    if (!v) return sendJson(res, 404, { error: 'Voucher tidak ditemukan.' });
    v.active = !v.active;
    saveVouchers(vouchers);
    return sendJson(res, 200, { voucher: v });
  }

  /* ---- FITUR 3 (loyalitas) + FITUR 6 (pelanggan lama) ---- */
  if (req.method === 'GET' && pathname === '/api/customers') {
    const customers = customersFromOrders(loadOrders())
      .map(function (c) { c.eligibleReward = c.totalBox >= 5; return c; })
      .sort(function (a, b) { return b.totalBox - a.totalBox; });
    return sendJson(res, 200, { customers: customers });
  }
  if (req.method === 'GET' && pathname === '/api/customers/inactive') {
    const days = Math.max(1, Math.floor(Number(url.searchParams.get('days')) || 7));
    const cutoff = Date.now() - days * 24 * 3600 * 1000;
    const inactive = customersFromOrders(loadOrders())
      .filter(function (c) { return c.lastOrderAt && new Date(c.lastOrderAt).getTime() < cutoff; })
      .map(function (c) {
        c.daysSince = Math.floor((Date.now() - new Date(c.lastOrderAt).getTime()) / (24 * 3600 * 1000));
        return c;
      })
      .sort(function (a, b) { return b.daysSince - a.daysSince; });
    return sendJson(res, 200, { days: days, customers: inactive });
  }

  /* ---- FITUR 4: ulasan & rating ---- */
  if (req.method === 'POST' && pathname === '/api/review') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const orderId = String(body.orderId || '').trim();
    const rating = Math.floor(Number(body.rating));
    const comment = String(body.comment || '').trim().slice(0, 200);
    const order = loadOrders().find(function (o) { return o.id === orderId; });
    if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan.' });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return sendJson(res, 400, { error: 'Rating harus 1–5 bintang.' });
    }
    const reviews = loadReviews();
    if (reviews.some(function (r) { return r.orderId === orderId; })) {
      return sendJson(res, 409, { error: 'Pesanan ini sudah diberi ulasan.' });
    }
    const review = { id: 'REV-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 900 + 100),
      orderId: orderId, nama: order.nama, rating: rating, comment: comment,
      hidden: false, createdAt: new Date().toISOString() };
    reviews.push(review);
    saveReviews(reviews);
    return sendJson(res, 201, { review: review });
  }
  if (req.method === 'GET' && pathname === '/api/reviews') {
    const all = url.searchParams.get('all') === '1';
    const reviews = loadReviews().filter(function (r) { return all || !r.hidden; }).slice().reverse();
    const visible = loadReviews().filter(function (r) { return !r.hidden; });
    const average = visible.length
      ? Math.round((visible.reduce(function (s, r) { return s + r.rating; }, 0) / visible.length) * 10) / 10
      : null;
    return sendJson(res, 200, { average: average, count: visible.length, reviews: reviews });
  }
  // Sembunyikan/tampilkan ulasan: POST /api/reviews/:id/toggle
  if (req.method === 'POST' && pathname.indexOf('/api/reviews/') === 0) {
    const parts = pathname.slice('/api/reviews/'.length).split('/');
    const id = decodeURIComponent(parts[0] || '');
    if (parts[1] !== 'toggle') return sendJson(res, 404, { error: 'Aksi ulasan tidak dikenal.' });
    try { await readBody(req); } catch (e) { /* body boleh kosong */ }
    const reviews = loadReviews();
    const r = reviews.find(function (x) { return x.id === id; });
    if (!r) return sendJson(res, 404, { error: 'Ulasan tidak ditemukan.' });
    r.hidden = !r.hidden;
    saveReviews(reviews);
    return sendJson(res, 200, { review: r });
  }

  /* ---- FITUR 5: "sering dibeli bersama" (co-occurrence, bukan best seller) ---- */
  if (req.method === 'GET' && pathname === '/api/related') {
    const itemId = String(url.searchParams.get('item') || '').trim();
    if (!MENU[itemId]) return sendJson(res, 400, { error: 'Kue tidak ditemukan.' });
    const related = relatedItems(loadOrders(), itemId);
    return sendJson(res, 200, { item: itemId, related: related });
  }

  /* ---- FITUR 7: ongkir & antar dalam kota ----
     Zona awal: KOSONG — hanya "Ambil Sendiri (Rp0)" yang selalu ada.
     Pemilik mengisi sendiri area + ongkirnya di dashboard; JANGAN mengarang tarif. */
  if (req.method === 'GET' && pathname === '/api/zones') {
    return sendJson(res, 200, { zones: loadZones() });
  }
  if (req.method === 'POST' && pathname === '/api/zones') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const name = String(body.name || '').trim().slice(0, 50);
    const fee = Math.floor(Number(body.fee));
    if (!name) return sendJson(res, 400, { error: 'Nama area wajib diisi.' });
    if (!Number.isInteger(fee) || fee < 0 || fee > 1000000) {
      return sendJson(res, 400, { error: 'Ongkir harus 0–1.000.000.' });
    }
    const zones = loadZones();
    const z = { id: 'ZONE-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 900 + 100),
      name: name, fee: fee, createdAt: new Date().toISOString() };
    zones.push(z);
    saveZones(zones);
    return sendJson(res, 201, { zone: z });
  }
  // Ubah/hapus zona: POST /api/zones/:id/delete atau POST /api/zones/:id {name, fee}
  if (req.method === 'POST' && pathname.indexOf('/api/zones/') === 0) {
    const parts = pathname.slice('/api/zones/'.length).split('/');
    const id = decodeURIComponent(parts[0] || '');
    const action = parts[1] || '';
    const zones = loadZones();
    const idx = zones.findIndex(function (z) { return z.id === id; });
    if (idx === -1) return sendJson(res, 404, { error: 'Zona tidak ditemukan.' });
    if (action === 'delete') {
      try { await readBody(req); } catch (e) { /* body boleh kosong */ }
      zones.splice(idx, 1);
      saveZones(zones);
      return sendJson(res, 200, { ok: true });
    }
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const name = String(body.name || '').trim().slice(0, 50);
    const fee = Math.floor(Number(body.fee));
    if (!name) return sendJson(res, 400, { error: 'Nama area wajib diisi.' });
    if (!Number.isInteger(fee) || fee < 0 || fee > 1000000) {
      return sendJson(res, 400, { error: 'Ongkir harus 0–1.000.000.' });
    }
    zones[idx].name = name;
    zones[idx].fee = fee;
    saveZones(zones);
    return sendJson(res, 200, { zone: zones[idx] });
  }

  if (req.method === 'POST' && pathname === '/api/reset') {
    saveJson(STOCK_FILE, Object.assign({}, SEED_STOCK));
    saveJson(ORDERS_FILE, []);
    saveJson(PROMOS_FILE, []);
    saveJson(VOUCHERS_FILE, []);
    saveJson(REVIEWS_FILE, []);
    saveJson(ZONES_FILE, []);
    try {
      if (fs.existsSync(PROOFS_DIR)) {
        fs.readdirSync(PROOFS_DIR).forEach(function (f) {
          if (/^[A-Za-z0-9\-]+\.(jpg|png|webp)$/.test(f)) {
            try { fs.unlinkSync(path.join(PROOFS_DIR, f)); } catch (e) {}
          }
        });
      }
    } catch (e) { /* abaikan */ }
    return sendJson(res, 200, { ok: true, message: 'Demo direset: stok kembali 20 box per kue, pesanan, foto bukti, voucher, ulasan, dan zona antar dihapus.' });
  }

  return sendJson(res, 404, { error: 'API tidak ditemukan.' });
}

/* ---- server ---- */
const server = http.createServer(async function (req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    console.log(new Date().toISOString(), req.method, pathname);

    if (pathname.indexOf('/api/') === 0) {
      await handleApi(req, res, url);
      return;
    }

    if (req.method === 'GET' && pathname === '/dashboard') {
      const file = fs.readFileSync(path.join(ROOT, 'dashboard.html'), 'utf8');
      return sendText(res, 200, file, 'text/html');
    }

    if (req.method === 'GET' && pathname === '/agent-hook.js') {
      const file = fs.readFileSync(path.join(ROOT, 'agent-hook.js'), 'utf8');
      return sendText(res, 200, file, 'application/javascript');
    }

    // Foto bukti transfer pesanan (data/proofs/). Nama file hanya huruf,
    // angka, dan strip + ekstensi gambar — tidak bisa dipakai untuk
    // keluar dari folder proofs.
    if (req.method === 'GET' && pathname.indexOf('/proofs/') === 0) {
      const file = pathname.slice('/proofs/'.length);
      if (!/^[A-Za-z0-9\-]+\.(jpg|png|webp)$/.test(file)) {
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
      const filePath = path.join(PROOFS_DIR, file);
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream' });
      return res.end(fs.readFileSync(filePath));
    }

    if (req.method !== 'GET') {
      return sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
    }

    // File statis dari folder toko (../nia-cake). JANGAN ubah file aslinya.
    let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(SHOP_DIR, rel);
    if (!filePath.startsWith(SHOP_DIR + path.sep) && filePath !== SHOP_DIR) {
      return sendText(res, 403, 'Tidak diizinkan.', 'text/plain');
    }
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = CONTENT_TYPES[ext] || 'application/octet-stream';
    let content = fs.readFileSync(filePath);
    if (ext === '.html' && path.basename(filePath) === 'index.html') {
      // Sisipkan hook agen HANYA di server demo ini — file asli tidak diubah.
      const html = content.toString('utf8');
      content = Buffer.from(html.replace('</body>', '<script src="/agent-hook.js"></script>\n</body>'));
    }
    res.writeHead(200, { 'Content-Type': type + (type.indexOf('text/') === 0 || type === 'application/javascript' ? '; charset=utf-8' : '') });
    res.end(content);
  } catch (e) {
    console.error('ERROR', e);
    if (!res.headersSent) sendJson(res, 500, { error: 'Kesalahan server.' });
  }
});

server.listen(PORT, function () {
  console.log('Nia AI demo jalan di http://localhost:' + PORT);
  console.log('Dashboard pemilik: http://localhost:' + PORT + '/dashboard');
  console.log('Mode AI: ' + aiMode() + (aiMode() === 'simulasi' ? ' (tanpa GEMINI_API_KEY)' : ' (Gemini)'));
});
