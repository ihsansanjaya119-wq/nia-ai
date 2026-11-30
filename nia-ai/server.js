/* Nia AI — Asisten Toko Kue (demo Tech League, GDGoC IPB — Software Development).
   Server demo: menyajikan situs toko (../nia-cake) + dashboard pemilik + API agen.
   NOL dependensi: hanya modul bawaan Node (http, fs, path). Node 18+ (fetch global).
   Kunci Gemini dibaca dari env GEMINI_API_KEY (atau file .env lokal, diparse manual).
   Tanpa kunci, agen jalan dalam mode simulasi (logika aturan dari data toko). */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net'); /* BH6-A (A-8): parser IP untuk kanonikalisasi IPv6/IPv4. */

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
const PRICES_FILE = path.join(DATA_DIR, 'prices.json');
/* Hitung Harga (2026-11-30): modal bahan per kue (data/costing.json).
   Per kue: daftar bahan {name, qty, unit, price, priceQty, refPrice?}
   + batchBoxes (box per adonan) + otherPerBox (gas/kemasan/listrik per
   box). refPrice = harga pasar referensi (diisi manual pemilik, HANYA
   pembanding — perhitungan SELALU memakai harga beli `price`). Tidak
   ada API harga Google resmi untuk bahan kue; jangan mengarang harga.
   /api/reset TIDAK menghapus file ini (konfigurasi pemilik, seperti
   shop-settings dan foto kue). */
const COSTING_FILE = path.join(DATA_DIR, 'costing.json');
const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');
const SUBS_FILE = path.join(DATA_DIR, 'push-subscriptions.json');
const PUSH_STATE_FILE = path.join(DATA_DIR, 'push-state.json');
/* Pengaturan toko (buka/tutup + ambang gratis ongkir + pesan tutup). */
const SETTINGS_FILE = path.join(DATA_DIR, 'shop-settings.json');
const DEFAULT_OPEN_MESSAGE = 'Tutup, buka lagi jam 08:00';
const SEED_SETTINGS = { open: true, freeShippingThreshold: 50000, openMessage: DEFAULT_OPEN_MESSAGE };
/* Foto kue pengganti (diunggah pemilik dari dashboard). */
const CAKE_PHOTOS_DIR = path.join(DATA_DIR, 'cake-photos');
const MAX_CAKE_PHOTO_BYTES = 12 * 1024 * 1024; // 12 MB (ukuran file foto asli)
/* Akun pelanggan + poin (data/accounts.json), langganan mingguan
   (data/subscriptions.json), catatan penukaran poin
   (data/points-redemptions.json), foto ulasan
   (data/review-photos/<id>.jpg). */
const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');
/* Sesi login member (data/sessions.json): {token, email, createdAt,
   expiresAt}. Token dibuat acak 32 byte, berlaku 30 hari. */
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000; // 30 hari
/* R2-31: hitungan lockout login (member + dashboard) — file, bukan
   memori, supaya lockout selamat dari restart server. */
const LOGIN_ATTEMPTS_FILE = path.join(DATA_DIR, 'login-attempts.json');
/* A12 (ronde 4): hitungan cek voucher per IP — DULU di memori (hilang
   tiap restart; ::1 dan 127.0.0.1 bucket terpisah). Kini di file ini
   (pola login-attempts.json): dibaca segar tiap cek, selamat dari
   restart + benar lintas proses. */
const VOUCHER_CHECK_FILE = path.join(DATA_DIR, 'voucher-check-hits.json');
/* BH6-A (A-3): hitungan rate limit umum + kegagalan waLast4 kini di
   FILE (bukan memori) — selamat dari restart/deploy dan benar lintas
   proses, pola yang sama seperti voucher-check-hits.json /
   login-attempts.json. */
const RATE_LIMIT_FILE = path.join(DATA_DIR, 'rate-limit-hits.json');
const ORDER_LOOKUP_FILE = path.join(DATA_DIR, 'order-lookup-fails.json');
/* BH6-A (A-3/A-4/A-5): kunci khusus file counter — direktori terpisah
   dari .order-lock supaya load-modify-save counter tidak antre di
   belakang lock order (yang bisa ditahan lama oleh handler order) dan
   sebaliknya. Pemegang kunci ini hanya melakukan baca/tulis JSON
   sinkron (tanpa await di dalam), jadi penunggu paling lama tertahan
   hitungan milidetik. */
const SUBSCRIPTIONS_FILE = path.join(DATA_DIR, 'subscriptions.json');
const REDEMPTIONS_FILE = path.join(DATA_DIR, 'points-redemptions.json');
/* R2-07: kunci idempotency POST /api/order (data/idempotency.json):
   {key, orderId, createdAt}. TTL 24 jam, dibersihkan saat load. */
const IDEMPOTENCY_FILE = path.join(DATA_DIR, 'idempotency.json');
/* Gelombang 2 (#8/#10): jurnal transaksi atomik (tulis atomik via
   saveJson) untuk menutup jendela crash antar-file. pending-order:
   ditulis SEBELUM stok dipotong, berisi order + deducted + stockBefore;
   reset: ditulis sebelum reset dimulai; redeem: ditulis sebelum
   redemption dicatat. Boot merekonsiliasi ketiganya (lihat
   reconcile*Journal di bawah, sebelum server.listen). */
const PENDING_ORDER_FILE = path.join(DATA_DIR, 'pending-order.json');
const RESET_JOURNAL_FILE = path.join(DATA_DIR, 'reset-journal.json');
const REDEEM_JOURNAL_FILE = path.join(DATA_DIR, 'pending-redeem.json');
const PENDING_REJECT_FILE = path.join(DATA_DIR, 'pending-reject.json');
const PENDING_BILL_FILE = path.join(DATA_DIR, 'pending-bill.json');
/* B1 (ronde 5): jurnal penagihan langganan — ditulis SEBELUM stok
   dipotong di file (pola pending-order / pending-reject). Crash di
   antara tulis stok dan tulis pesanan meninggalkan jurnal + pesanan
   belum tercatat; rekonsiliasi boot / awal penagihan
   (healIncompleteBills) mengembalikan stoknya. Tanpa jurnal, crash
   itu = stok hilang permanen (terbukti 2/18 ronde snapshot, 1/18 live). */
/* B4 (ronde 4): jurnal tolak pesanan — ditulis SEBELUM efek samping
   tolak (kembalikan stok + voucher) dan dihapus sesudahnya. Crash di
   tengah tolak meninggalkan jurnal + pesanan 'ditolak' dengan
   rejectApplied=false; rekonsiliasi boot (reconcilePendingRejectJournal)
   menyelesaikan efek sampingnya. Tanpa jurnal, crash di antara tulis
   stok dan tulis pesanan = stok hantu (+2 box, oversell). */
const IDEMPOTENCY_TTL_MS = 24 * 3600 * 1000;
const VISITS_FILE = path.join(DATA_DIR, 'visits.json');
const REVIEW_PHOTOS_DIR = path.join(DATA_DIR, 'review-photos');
/* Jejak agen (fitur lomba 2): log aktivitas agen, data/agent-log.json. */
const AGENT_LOG_FILE = path.join(DATA_DIR, 'agent-log.json');
/* Rekap mingguan ke WA (saran 3, 2026-11-30): penanda minggu yang sudah
   dikirim, data/weekly-summary-sent.json RIWAYAT {weekKey: {sentAt,
   period}} (R2-39; format lama satu-objek dimigrasi saat dibaca). */
const WEEKLY_SENT_FILE = path.join(DATA_DIR, 'weekly-summary-sent.json');
/* Kunci API Gemini yang ditempel lewat dashboard (bukan env).
   Ditulis mode 0600, TIDAK PERNAH dikirim utuh ke browser. */
const GEMINI_KEY_FILE = path.join(DATA_DIR, 'gemini-key.json');
/* Kata sandi dashboard (hash scrypt + salt, bukan kata sandi polos)
   + sesi login dashboard (token acak, 30 hari). */
const DASHBOARD_PASSWORD_FILE = path.join(DATA_DIR, 'dashboard-password.json');
const DASHBOARD_SESSIONS_FILE = path.join(DATA_DIR, 'dashboard-sessions.json');
const MAX_REVIEW_PHOTO_BYTES = 12 * 1024 * 1024; // 12 MB (sama seperti foto kue)

const PORT = parseInt(process.env.PORT, 10) || 3000;
const WA_NUMBER = '6285758981324';
const DANA_NUMBER = '085788525365';
const ADDRESS = 'Jl. Sersan Abdullah, Sukadana, Lampung Timur';
const WA_DISPLAY = '0857-5898-1324';
const INSTAGRAM = '@nia_cake.sukadana';
const MAPS_LINK = 'https://maps.app.goo.gl/DyoCpnJDa67UPD1u6?g_st=ic';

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
/* Harga awal toko (dipakai kalau prices.json belum ada). Harga yang
   berlaku disimpan di data/prices.json dan hanya berubah lewat aksi
   pemilik di dashboard (POST /api/prices). */
const SEED_PRICES = { risol: 5000, onde: 10000, nona: 5000, klepon: 5000, lapis: 4000, dadar: 5000 };
function loadPrices() {
  const p = loadJson(PRICES_FILE, SEED_PRICES);
  const out = {};
  Object.keys(SEED_PRICES).forEach(function (id) {
    /* R3-34: batas yang sama seperti POST /api/prices (1–10.000.000) —
       harga restore di luar itu ternormalisasi ke seed, bukan dipakai. */
    out[id] = Number.isInteger(p[id]) && p[id] >= 1 && p[id] <= 10000000 ? p[id] : SEED_PRICES[id];
  });
  return out;
}
function savePrices(prices) { saveJson(PRICES_FILE, prices); }
/* Harga yang dipakai server untuk menghitung total: dari prices.json
   (diubah pemilik lewat dashboard), BUKAN harga hardcoded MENU. */
function priceOf(id) {
  const p = loadPrices();
  return p[id] || MENU[id].price;
}

/* ---- Hitung Harga: HPP + harga saran per segmen (2026-11-30) ----
   Rumus (diverifikasi tangan, contoh di bawah):
   biaya bahan per adonan = Σ (qty / priceQty × price) per bahan
     — qty = jumlah pakai per adonan dalam `unit`; price = harga beli
       untuk `priceQty` satuan yang sama. Contoh: terigu 250 g dengan
       price Rp12.000 per priceQty 1000 g → 250/1000 × 12000 = Rp3.000.
       Telur 2 butir @ Rp2.000 (priceQty 1) → 2/1 × 2000 = Rp4.000.
   HPP/box = (biaya bahan per adonan / batchBoxes) + otherPerBox
     — otherPerBox = biaya lain per box (gas, kemasan, listrik).
     Setara dengan rumus "(bahan + lain per adonan) / box" bila
     lain-per-adonan = otherPerBox × batchBoxes.
   Harga saran = HPP × (1 + margin target segmen), dibulatkan KE ATAS
   ke kelipatan Rp100 untuk SEMUA HPP (R3-26 — Rp500 membuat remaja
   vs ibu-ibu identik di HPP Rp2.000); bila hasil bulatnya tetap sama
   di dua segmen, dipakai harga mentah sebagai saran supaya ketiga
   segmen berbeda. Harga mentah sebelum pembulatan ikut dikembalikan
   di field `raw` respons suggest.
   Margin target: remaja 30%, ibu-ibu 40%, kantor 55% (kantor paling
   tinggi karena kemasan rapi + antar).
   Verifikasi tangan: HPP Rp3.000 → remaja 3000×1,30=3900→Rp3.900
   (untung 30%), ibu-ibu 3000×1,40=4200→Rp4.200 (40%), kantor
   3000×1,55=4650→Rp4.700 (57%). HPP Rp700 (terigu+telur, batch 10)
   → remaja 910→Rp1.000, ibu-ibu 980→Rp1.000, kantor 1085→Rp1.100 —
   remaja & ibu bulatnya sama, jadi dipakai mentah 910/980/1085.
   "Untung %" = (harga jual − HPP) / HPP × 100% (markup atas modal). */
const SEGMENT_MARGINS = { remaja: 0.30, ibu: 0.40, kantor: 0.55 };
const SEGMENT_LABELS = { remaja: 'Remaja', ibu: 'Ibu-ibu', kantor: 'Kantor' };
const SEGMENT_REASONS = {
  remaja: 'Harga ramah kantong pelajar — margin 30%.',
  ibu: 'Worth it buat keluarga — margin 40%.',
  kantor: 'Kemasan rapi + diantar — margin 55%.'
};
/* R3-26: saran dibulatkan ke Rp100 untuk SEMUA HPP (dulu: Rp100
   hanya bila HPP < Rp2.000, Rp500 di atasnya — remaja & ibu-ibu
   jatuh ke angka yang sama di HPP Rp2.000). Bila hasil bulatnya
   tetap sama, dipakai harga mentah (lihat suggestForCake). */
function roundUp100(n) { return Math.ceil(n / 100) * 100; }
function seedCosting() {
  const out = {};
  Object.keys(MENU).forEach(function (id) {
    out[id] = { ingredients: [], batchBoxes: 10, otherPerBox: 0 };
  });
  return out;
}
function normalizeCosting(raw) {
  const seed = seedCosting();
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  Object.keys(MENU).forEach(function (id) {
    const e = src[id];
    if (!e || typeof e !== 'object') return;
    const ingredients = Array.isArray(e.ingredients) ? e.ingredients.filter(function (ing) {
      return ing && typeof ing.name === 'string' && ing.name.trim();
    }).slice(0, 30).map(function (ing) {
      return {
        name: String(ing.name).trim().slice(0, 60),
        qty: Math.min(1000000, Math.max(0, Number(ing.qty) || 0)),
        unit: String(ing.unit || '').trim().slice(0, 12) || 'g',
        price: Math.min(10000000, Math.max(0, Math.floor(Number(ing.price) || 0))),
        priceQty: Math.max(0.01, Number(ing.priceQty) || 1),
        refPrice: (ing.refPrice === undefined || ing.refPrice === null || ing.refPrice === '')
          ? null : Math.max(0, Math.floor(Number(ing.refPrice) || 0))
      };
    }) : [];
    const batchBoxes = Number.isInteger(e.batchBoxes) && e.batchBoxes >= 1 && e.batchBoxes <= 1000
      ? e.batchBoxes : 10;
    const otherPerBox = Math.min(10000000, Math.max(0, Math.floor(Number(e.otherPerBox) || 0)));
    seed[id] = { ingredients: ingredients, batchBoxes: batchBoxes, otherPerBox: otherPerBox };
  });
  return seed;
}
function loadCosting() { return normalizeCosting(loadJson(COSTING_FILE, seedCosting())); }
function saveCosting(costing) { saveJson(COSTING_FILE, costing); }
function ingredientCost(ing) { return (ing.qty / ing.priceQty) * ing.price; }
function computeHpp(entry) {
  if (!entry || !Array.isArray(entry.ingredients) || entry.ingredients.length === 0) {
    /* R3-42: tidak ada bahan valid tapi ada biaya lain (kemasan/gas)
       -> HPP = biaya lain itu, bukan null. */
    if (entry && entry.otherPerBox > 0) return { hpp: entry.otherPerBox, batchCost: 0 };
    return null;
  }
  var batchCost = 0;
  var valid = false;
  entry.ingredients.forEach(function (ing) {
    if (ing.qty > 0 && ing.price >= 0 && ing.priceQty > 0) {
      batchCost += ingredientCost(ing);
      valid = true;
    }
  });
  if (!valid) {
    /* R3-42: semua bahan qty 0 tapi otherPerBox > 0 -> HPP = otherPerBox. */
    if (entry.otherPerBox > 0) return { hpp: entry.otherPerBox, batchCost: 0 };
    return null;
  }
  var hpp = Math.round(batchCost / entry.batchBoxes) + entry.otherPerBox;
  return { hpp: hpp, batchCost: Math.round(batchCost) };
}
function suggestForCake(id, costing) {
  const entry = costing[id];
  const currentPrice = priceOf(id);
  const base = {
    id: id, name: MENU[id].name, isi: MENU[id].isi,
    currentPrice: currentPrice, hasCosting: false,
    hpp: null, batchCost: null, marginPct: null,
    suggestions: null, raw: null, verdicts: ['Isi modal bahan dulu untuk melihat HPP dan harga saran.']
  };
  const computed = computeHpp(entry);
  /* R2-32: HPP <= 0 (mis. semua bahan gratis) -> suggestions null +
     pesan "isi modal dulu", seperti bila belum ada bahan. Tanpa ini
     saran harga jadi Rp0 di semua segmen dan tombol "Terapkan" gagal
     (POST /api/prices menolak harga 0). */
  if (!computed || computed.hpp <= 0) return base;
  base.hasCosting = true;
  base.hpp = computed.hpp;
  base.batchCost = computed.batchCost;
  base.marginPct = computed.hpp > 0
    ? Math.round(((currentPrice - computed.hpp) / computed.hpp) * 1000) / 10 : null;
  base.suggestions = {};
  /* R2-41/R3-26: saran dibulatkan KE ATAS ke Rp100 untuk SEMUA HPP
     (bukan Rp500 di atas Rp2.000 — itu membuat remaja vs ibu-ibu
     identik di HPP Rp2.000). Bila hasil bulatnya tetap sama di dua
     segmen (mis. HPP 500: mentah 650/700/775 -> 700/700/800), pakai
     harga MENTAH sebagai saran supaya ketiga segmen tetap berbeda.
     Field `raw` tetap dikembalikan apa adanya. */
  base.raw = {};
  var rounded = {};
  Object.keys(SEGMENT_MARGINS).forEach(function (seg) {
    var rawPrice = computed.hpp * (1 + SEGMENT_MARGINS[seg]);
    base.raw[seg] = Math.round(rawPrice);
    rounded[seg] = roundUp100(rawPrice);
  });
  var distinctRounded = {};
  Object.keys(rounded).forEach(function (seg) { distinctRounded[rounded[seg]] = true; });
  var useRaw = Object.keys(distinctRounded).length < Object.keys(SEGMENT_MARGINS).length;
  Object.keys(SEGMENT_MARGINS).forEach(function (seg) {
    base.suggestions[seg] = useRaw ? base.raw[seg] : rounded[seg];
  });
  const verdicts = [];
  if (computed.hpp > currentPrice) {
    verdicts.push('RUGI — harga jual saat ini (Rp' + currentPrice.toLocaleString('id-ID') +
      ') di bawah HPP (Rp' + computed.hpp.toLocaleString('id-ID') + '). Naikkan harga atau tekan modal.');
  } else if (base.marginPct !== null && base.marginPct < 30) {
    verdicts.push('Untung saat ini tipis (' + base.marginPct + '%) — di bawah target segmen remaja (30%).');
  } else {
    verdicts.push('Untung saat ini ' + base.marginPct + '%.');
  }
  Object.keys(SEGMENT_MARGINS).forEach(function (seg) {
    if (currentPrice < base.suggestions[seg]) {
      verdicts.push('Harga saat ini di bawah saran ' + SEGMENT_LABELS[seg] +
        ' (Rp' + base.suggestions[seg].toLocaleString('id-ID') + ').');
    }
  });
  base.verdicts = verdicts;
  return base;
}
function suggestAllCosting(costing) {
  return Object.keys(MENU).map(function (id) { return suggestForCake(id, costing); });
}

/* ---- Pengaturan toko (data/shop-settings.json) ----
   open: toko buka (true) atau tutup (false).
   freeShippingThreshold: subtotal minimum (Rp) untuk gratis ongkir;
   0 = ongkir selalu gratis. openMessage: pesan yang dilihat pelanggan
   saat toko tutup. Nilai yang rusak/aneh dikembalikan ke seed. */
function loadSettings() {
  const s = loadJson(SETTINGS_FILE, SEED_SETTINGS);
  return {
    /* B4-A13: hanya boolean yang dihormati — string 'false' dari
       backup/file rusak sebelumnya lolos sebagai buka (s.open !== false).
       Bukan boolean -> kembali ke seed (buka). */
    open: typeof s.open === 'boolean' ? s.open : SEED_SETTINGS.open,
    freeShippingThreshold: Number.isInteger(s.freeShippingThreshold) &&
      s.freeShippingThreshold >= 0 && s.freeShippingThreshold <= 10000000
      ? s.freeShippingThreshold : SEED_SETTINGS.freeShippingThreshold,
    openMessage: typeof s.openMessage === 'string' && s.openMessage.trim()
      ? s.openMessage.trim().slice(0, 200) : DEFAULT_OPEN_MESSAGE
  };
}
function saveSettings(settings) { saveJson(SETTINGS_FILE, settings); }

/* ---- Foto kue pengganti (data/cake-photos/<id>.jpg) ----
   Foto default toko (folder images/) tetap dipakai kalau belum ada
   foto pengganti. /api/reset TIDAK menghapus folder ini. */
function cakePhotoPath(id) { return path.join(CAKE_PHOTOS_DIR, id + '.jpg'); }
function cakePhotoUrl(id) {
  try {
    const st = fs.statSync(cakePhotoPath(id));
    return '/cake-photos/' + id + '.jpg?v=' + Math.floor(st.mtimeMs / 1000);
  } catch (e) { return null; }
}
function cakePhotoMap() {
  const out = {};
  Object.keys(MENU).forEach(function (id) {
    const u = cakePhotoUrl(id);
    if (u) out[id] = u;
  });
  return out;
}
/* CRC-32 (IEEE) untuk validasi chunk PNG di isImageBuffer — tanpa
   dependensi eksternal. */
var CRC32_TABLE = (function () {
  var t = [], c, k;
  for (var n = 0; n < 256; n++) {
    c = n;
    for (k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf, start, end) {
  var c = 0xFFFFFFFF;
  for (var i = start; i < end; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
/* R2-23 + E-03 (ronde 6): isi file HARUS benar-benar gambar — cek
   magic bytes saja TIDAK cukup (buffer 100 byte "FF D8 FF E0 + nol"
   lolos sebagai bukti bayar/ulasan/foto kue). Validasi struktur
   minimal sungguhan:
   - JPEG: SOI FF D8 FF + ada marker SOS (FF DA, dicari dengan parse
     segmen — bukan scan mentah, supaya FF DA di dalam data entropy
     tidak dihitung) + diakhiri EOI FF D9.
   - PNG: chunk IHDR pertama (panjang 13, CRC cocok) + chunk IEND
     terakhir (panjang 0, CRC cocok).
   - WebP: ukuran RIFF == panjang file - 8 + chunk VP8/VP8L/VP8X.
   Foto asli proyek (menu, QRIS, bukti contoh) semuanya lolos cek ini
   (diuji sebelum perubahan diterapkan). */
function isImageBuffer(buf, kind) {
  if (!buf || buf.length < 32) return false;
  if (kind === 'jpeg') {
    if (!(buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF)) return false;
    if (!(buf[buf.length - 2] === 0xFF && buf[buf.length - 1] === 0xD9)) return false;
    var i = 2, marker, len;
    while (i + 3 < buf.length) {
      if (buf[i] !== 0xFF) return false;
      marker = buf[i + 1];
      if (marker === 0xDA) {
        /* BH7-B-09: SOS saja tidak cukup — harus ada data scan
           NON-KOSONG antara SOS dan EOI. JPEG "SOI + SOS lalu langsung
           EOI" (tanpa data gambar sama sekali) DITOLAK. */
        len = buf.readUInt16BE(i + 2);
        if (len < 2 || i + 2 + len > buf.length - 2) return false;
        return i + 2 + len < buf.length - 2;
      }
      if (marker === 0xD9) return false; /* EOI sebelum SOS */
      if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
      if (marker === 0x00 || marker === 0xFF) return false;
      len = buf.readUInt16BE(i + 2);
      if (len < 2 || i + 2 + len > buf.length) return false;
      i += 2 + len;
    }
    return false;
  }
  if (kind === 'png') {
    if (!(buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 &&
      buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A)) return false;
    if (buf.length < 8 + 25 + 12) return false;
    if (buf.readUInt32BE(8) !== 13) return false;
    if (buf.toString('ascii', 12, 16) !== 'IHDR') return false;
    if (buf.readUInt32BE(29) !== crc32(buf, 12, 29)) return false;
    /* BH7-B-09: PNG tanpa chunk IDAT (tidak ada data gambar sama
       sekali) atau dengan chunk ber-CRC salah DITOLAK — jalan semua
       chunk dari IHDR sampai IEND dan periksa CRC tiap chunk; IEND
       harus menjadi chunk terakhir. */
    var off = 8 + 25, idatCount = 0, sawIend = false;
    while (off + 8 <= buf.length) {
      var clen = buf.readUInt32BE(off);
      var ctype = buf.toString('ascii', off + 4, off + 8);
      if (clen > buf.length || off + 12 + clen > buf.length) return false;
      if (buf.readUInt32BE(off + 8 + clen) !== crc32(buf, off + 4, off + 8 + clen)) return false;
      if (ctype === 'IDAT') idatCount += 1;
      off += 12 + clen;
      if (ctype === 'IEND') { sawIend = true; break; }
    }
    if (!sawIend || off !== buf.length) return false;
    return idatCount >= 1;
  }
  if (kind === 'webp') {
    if (!(buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50)) return false;
    /* BH7-B-09 + BH7-B-15(a): ukuran RIFF BOLEH lebih kecil dari
       panjang file (trailing/padding byte dari encoder DITERIMA),
       tapi chunk VP8/VP8L/VP8X harus UTUH di dalam RIFF — WebP yang
       chunk-nya terpotong DITOLAK. */
    var riffSize = buf.readUInt32LE(4);
    if (riffSize < 12 || riffSize + 8 > buf.length) return false;
    if (buf.length < 20) return false;
    var chunk = buf.toString('ascii', 12, 16);
    if (chunk !== 'VP8 ' && chunk !== 'VP8L' && chunk !== 'VP8X') return false;
    var chunkSize = buf.readUInt32LE(16);
    if (chunkSize < 1 || 20 + chunkSize > riffSize + 8) return false;
    return true;
  }
  return false;
}
/* Validasi foto kue (data URL JPEG — dashboard selalu mengirim JPEG
   hasil downscale canvas, sama seperti foto bukti transfer). */
function parseCakePhoto(dataUrl) {
  if (typeof dataUrl !== 'string') return { error: 'Foto kue tidak valid.' };
  const m = /^data:image\/(jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!m) return { error: 'Foto kue harus JPG.' };
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch (e) { return { error: 'Foto kue tidak valid.' }; }
  if (!buf.length) return { error: 'Foto kue tidak valid.' };
  if (buf.length > MAX_CAKE_PHOTO_BYTES) return { error: 'Foto kue terlalu besar (maks 12 MB).' };
  if (!isImageBuffer(buf, 'jpeg')) return { error: 'Foto kue bukan gambar yang valid.' };
  return { buf: buf };
}
/* Validasi foto ulasan (data URL JPEG, batas 12 MB — pola sama seperti
   foto kue; foto disimpan di data/review-photos/<id-ulasan>.jpg). */
function parseReviewPhoto(dataUrl) {
  if (typeof dataUrl !== 'string') return { error: 'Foto ulasan tidak valid.' };
  const m = /^data:image\/(jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!m) return { error: 'Foto ulasan harus JPG.' };
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch (e) { return { error: 'Foto ulasan tidak valid.' }; }
  if (!buf.length) return { error: 'Foto ulasan tidak valid.' };
  if (buf.length > MAX_REVIEW_PHOTO_BYTES) return { error: 'Foto ulasan terlalu besar (maks 12 MB).' };
  if (!isImageBuffer(buf, 'jpeg')) return { error: 'Foto ulasan bukan gambar yang valid.' };
  return { buf: buf };
}

function fmt(n) { return 'Rp' + Number(n).toLocaleString('id-ID'); }
function aiMode() { return effectiveGeminiKey() ? 'gemini' : 'simulasi'; }

/* ---- Status agen jujur (fitur lomba 3) ----
   aiMode() lama hanya cek key ADA/TIDAK — menipu kalau key sudah
   kadaluarsa. Cache ini menyimpan hasil UJI NYATA ke Gemini
   (satu panggilan kecil "OK"), berlaku 10 menit. */
var agentHealthCache = { status: null, checkedAt: null, detail: '' };
var AGENT_HEALTH_TTL_MS = 10 * 60 * 1000;
/* ---- Kunci API Gemini: dashboard DIDAHULUKAN atas env ----
   Alasan: env GEMINI_API_KEY di FadeHost saat ini berisi kunci gratisan
   yang SUDAH KADALUWARSA. Kalau env diprioritaskan, kunci baru yang
   ditempel user di dashboard tidak akan pernah dipakai — user tetap
   harus utak-atik FadeHost, padahal dia minta cukup tempel di dashboard.
   Jadi: kunci dashboard dipakai duluan; env hanya fallback kalau tidak
   ada kunci dashboard; hapus kunci dashboard = kembali ke env. */
var dashboardKeyCache = { key: null, mtimeMs: 0, checked: false };
function readDashboardKey() {
  try {
    const st = fs.statSync(GEMINI_KEY_FILE);
    if (dashboardKeyCache.checked && st.mtimeMs === dashboardKeyCache.mtimeMs) {
      return dashboardKeyCache.key;
    }
    const raw = JSON.parse(fs.readFileSync(GEMINI_KEY_FILE, 'utf8'));
    const k = (raw && typeof raw.key === 'string') ? raw.key.trim() : '';
    dashboardKeyCache = { key: k || null, mtimeMs: st.mtimeMs, checked: true };
    return dashboardKeyCache.key;
  } catch (e) {
    dashboardKeyCache = { key: null, mtimeMs: 0, checked: true };
    return null;
  }
}
function effectiveGeminiKey() {
  const dk = readDashboardKey();
  if (dk) return dk;
  return process.env.GEMINI_API_KEY || null;
}
function geminiKeySource() {
  if (readDashboardKey()) return 'dashboard';
  if (process.env.GEMINI_API_KEY) return 'env';
  return 'none';
}
function maskGeminiKey(k) {
  if (!k) return '';
  return '••••' + String(k).slice(-4);
}
function clearHealthCache() {
  agentHealthCache = { status: null, checkedAt: null, detail: '' };
}
function saveDashboardKey(key) {
  ensureDataDir();
  fs.writeFileSync(GEMINI_KEY_FILE,
    JSON.stringify({ key: key, savedAt: new Date().toISOString() }), { mode: 0o600 });
  try { fs.chmodSync(GEMINI_KEY_FILE, 0o600); } catch (e) {}
  dashboardKeyCache = { key: null, mtimeMs: 0, checked: false };
}
function deleteDashboardKey() {
  try { fs.unlinkSync(GEMINI_KEY_FILE); } catch (e) {}
  dashboardKeyCache = { key: null, mtimeMs: 0, checked: false };
}
function hasGeminiKey() { return !!effectiveGeminiKey(); }

/* ---- Kata sandi dashboard (dibuat user sendiri di dashboard) ----
   Hash scrypt + salt (pola sama seperti akun member), di
   DATA_DIR/dashboard-password.json — kata sandi polos TIDAK PERNAH
   disimpan. Tidak ada jalan pintas/reset lewat kode: kalau lupa,
   hapus file itu lewat panel Files/Terminal FadeHost.
   Sesi login: token acak 32 byte di DATA_DIR/dashboard-sessions.json,
   berlaku 30 hari di perangkat itu. */
var DASHBOARD_SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
function loadDashboardPassword() {
  try {
    if (!fs.existsSync(DASHBOARD_PASSWORD_FILE)) return null;
    const p = JSON.parse(fs.readFileSync(DASHBOARD_PASSWORD_FILE, 'utf8'));
    return (p && p.algo === 'scrypt' && p.salt && p.hash) ? p : null;
  } catch (e) { return null; }
}
/* Perlu-dicek (9) ronde 6 / 6B-fix: tulis ATOMIK (tmp + rename, pola
   saveJson R2-01) — fs.writeFileSync langsung ke file kata sandi bisa
   meninggalkan file terpotong bila crash di tengah tulis, dan
   loadDashboardPassword lalu mengembalikan null sehingga setup PIN
   terbuka lagi (kelas R2-01). Mode 0600 dipertahankan di file tmp
   (rename membawa modenya) dan ditegaskan lagi sesudah rename. */
function saveDashboardPassword(hashObj) {
  ensureDataDir();
  const tmp = DASHBOARD_PASSWORD_FILE + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.floor(Math.random() * 1000000);
  fs.writeFileSync(tmp, JSON.stringify(hashObj), { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch (e) {}
  fs.renameSync(tmp, DASHBOARD_PASSWORD_FILE);
  try { fs.chmodSync(DASHBOARD_PASSWORD_FILE, 0o600); } catch (e) {}
}
function loadDashboardSessions() {
  const s = loadJson(DASHBOARD_SESSIONS_FILE, []);
  return Array.isArray(s) ? s : [];
}
function saveDashboardSessions(s) { saveJson(DASHBOARD_SESSIONS_FILE, s); }
function pruneDashboardSessions() {
  const now = Date.now();
  const kept = loadDashboardSessions().filter(function (x) {
    return x && x.token && new Date(x.expiresAt).getTime() > now;
  });
  saveDashboardSessions(kept);
  return kept;
}
function createDashboardSession() {
  const sessions = pruneDashboardSessions();
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions.push({ token: token, createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + DASHBOARD_SESSION_TTL_MS).toISOString() });
  saveDashboardSessions(sessions);
  return token;
}
function dashboardTokenFromReq(req) {
  const h = req.headers && req.headers.authorization;
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/.exec(String(h));
  return m ? m[1].trim() : null;
}
function isDashboardAuthed(req) {
  const token = dashboardTokenFromReq(req);
  if (!token) return false;
  const sessions = pruneDashboardSessions();
  return sessions.some(function (s) {
    try {
      const a = Buffer.from(String(s.token));
      const b = Buffer.from(token);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch (e) { return false; }
  });
}
function invalidateDashboardSessions() { saveDashboardSessions([]); }

/* ---- Kode setup PIN (link rahasia, sekali pakai) ----
   Setup PIN HANYA lewat /dashboard?setup=<kode>. Tanpa kode yang benar,
   dashboard TIDAK PERNAH menampilkan layar pembuatan PIN (hanya login)
   — mencegah orang lain mengunci dashboard duluan.
   Kode aslinya TIDAK PERNAH ditulis di file/kode/repo/log — hanya hash
   SHA-256-nya yang tersimpan di sini (kode sudah dikirim ke user lewat
   chat). Escape hatch: env DASHBOARD_SETUP_CODE (plain) — kalau di-set,
   server hash saat boot dan pakai itu sebagai pengganti hash bawaan
   (untuk regenerasi kode kalau kode hilang). */
var BUILTIN_SETUP_CODE_HASH = 'e35ad332a0ad4caa5bbc2fa52dc3054b5136d148472a64d14db684895ba439e1';
function setupCodeHash() {
  if (process.env.DASHBOARD_SETUP_CODE) {
    return crypto.createHash('sha256').update(String(process.env.DASHBOARD_SETUP_CODE)).digest('hex');
  }
  return BUILTIN_SETUP_CODE_HASH;
}
function verifySetupCode(code) {
  if (!code) return false;
  try {
    const h = crypto.createHash('sha256').update(String(code)).digest('hex');
    const a = Buffer.from(h);
    const b = Buffer.from(setupCodeHash());
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (e) { return false; }
}
/* Setup boleh hanya bila kode cocok DAN belum ada PIN. Setelah PIN
   dibuat, setup dimatikan total (kode tidak berlaku lagi). */
function isSetupAllowed(code) {
  return verifySetupCode(code) && !loadDashboardPassword();
}
/* Label lama untuk /api/status, dipetakan dari health yang teruji. */
function healthAiLabel() {
  if (agentHealthCache.status === 'gemini-aktif') return 'gemini';
  if (agentHealthCache.status === 'key-bermasalah') return 'key-bermasalah';
  if (agentHealthCache.status === 'server-sibuk') return 'server-sibuk';
  if (agentHealthCache.status === 'mode-aturan') return 'simulasi';
  return hasGeminiKey() ? 'memeriksa' : 'simulasi';
}
function agentHealthSnapshot() {
  return {
    status: agentHealthCache.status || (hasGeminiKey() ? 'memeriksa' : 'mode-aturan'),
    checkedAt: agentHealthCache.checkedAt,
    detail: agentHealthCache.detail || '',
    source: geminiKeySource()
  };
}
/* Boleh panggil Gemini? Ya hanya bila health 'gemini-aktif' atau belum
   pernah dicek (dan ada key). Bila cache 'key-bermasalah' / tanpa key,
   langsung jawab aturan — jangan buang waktu memanggil Gemini yang mati.
   Status 'server-sibuk' BOLEH coba lagi (kunci tidak divonis mati) —
   pemanggil (/api/ask, /api/agent/chat) jatuh ke jawaban aturan kalau
   panggilan gagal. */
function shouldUseGemini() {
  if (!hasGeminiKey()) return false;
  if (agentHealthCache.status === 'key-bermasalah') return false;
  if (agentHealthCache.status === 'mode-aturan') return false;
  return true;
}
function markHealthBad(detail) {
  agentHealthCache = {
    status: 'key-bermasalah',
    checkedAt: new Date().toISOString(),
    detail: detail || 'Gemini tidak bisa dihubungi — periksa koneksi atau kunci.'
  };
}
function healthErrorDetail(e) {
  const c = classifyGeminiError(e);
  if (c.kind === 'invalid') {
    return 'Kunci ditolak Google (kemungkinan salah salin/kadaluarsa).';
  }
  if (c.kind === 'busy') {
    return 'Server Google sibuk — coba lagi sebentar. Kunci belum divonis tidak valid.';
  }
  return 'Gemini tidak bisa dihubungi — periksa koneksi atau kunci.';
}
/* Kegagalan Gemini di jalur jawab/tes: kunci INVALID -> 'key-bermasalah';
   server SIBUK (429/503/5xx/timeout) -> 'server-sibuk', kunci TIDAK
   divonis mati. Dipakai checkAgentHealth, /api/ask, /api/agent/chat. */
function markGeminiFailure(e) {
  var c = classifyGeminiError(e);
  if (c.kind === 'busy') {
    agentHealthCache = { status: 'server-sibuk', checkedAt: new Date().toISOString(),
      detail: 'Server Google sibuk — coba lagi sebentar. Kunci belum divonis tidak valid.' };
  } else {
    markHealthBad(healthErrorDetail(e));
  }
}
async function checkAgentHealth(force) {
  if (!hasGeminiKey()) {
    agentHealthCache = { status: 'mode-aturan', checkedAt: new Date().toISOString(),
      detail: 'Tidak ada API key Gemini — agen jalan dengan aturan toko.' };
    return agentHealthSnapshot();
  }
  if (!force && agentHealthCache.status && agentHealthCache.checkedAt &&
      Date.now() - new Date(agentHealthCache.checkedAt).getTime() < AGENT_HEALTH_TTL_MS) {
    return agentHealthSnapshot();
  }
  try {
    await callGemini('Jawab hanya dengan: OK', 8000);
    agentHealthCache = { status: 'gemini-aktif', checkedAt: new Date().toISOString(),
      detail: 'Kunci Gemini aktif — agen menjawab dengan Gemini.' +
        (geminiKeySource() === 'dashboard' ? ' (Kunci dari dashboard)' : '') };
  } catch (e) {
    markGeminiFailure(e);
  }
  return agentHealthSnapshot();
}

/* ---- nomor WhatsApp (data konfirmasi pembayaran) ----
   Normalisasi (gelombang 5): semua nomor disimpan dalam format 62 —
   "08..." -> "62...", "+62..." -> "62...", "62..." tetap — supaya akun
   yang didaftar dengan 08 bisa dicek dengan 62 (dan sebaliknya).
   SEMUA pemakaian nomor WA sebagai kunci (akun, langganan, pesanan,
   customers, penukaran poin) lewat fungsi ini, jadi satu perbaikan di
   sini memperbaiki semuanya. Hanya angka (spasi/dash/tanda kurung
   dihapus dulu), panjang 10–14 digit. Logika yang sama dengan
   window.KueNia.normalizeWa di situs. */
function normalizeWaNumber(v) {
  var d = String(v || '').replace(/[\s\-().]/g, '').replace(/^\+/, '');
  if (d.indexOf('08') === 0) return '62' + d.slice(1);
  return d;
}
function validWaNumber(v) {
  var d = normalizeWaNumber(v);
  return /^\d+$/.test(d) && d.length >= 10 && d.length <= 14 &&
    (d.indexOf('08') === 0 || d.indexOf('62') === 0);
}

/* ---- penyimpanan data (file JSON lokal, dibuat otomatis kalau belum ada) ---- */
function ensureDataDir() { try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {} checkDataDirIdentity(); }
/* BH7-C-03 (ronde 7): DATA_DIR di-rename saat server jalan membuat
   server diam-diam menulis ke dataset baru yang kosong (split-brain:
   dua dataset divergen hidup berdampingan). Tangkap identitas
   direktori saat boot (device + inode); setiap tulis (lewat
   ensureDataDir — dipakai saveJson + semua kunci file) memeriksa
   identitas masih sama. Bila berubah: log peringatan KERAS + tolak
   tulis (throw -> 500) sampai server di-restart. Boot normal tidak
   terganggu: bila DATA_DIR belum ada saat boot, identitas dicatat
   saat direktori pertama kali dibuat; penghapusan ISI direktori
   (bukan direktorinya) tidak mengubah inode direktori. */
var BOOT_DATA_DIR_ID = null;
try {
  var _bootStat = fs.statSync(DATA_DIR);
  BOOT_DATA_DIR_ID = _bootStat.dev + ':' + _bootStat.ino;
} catch (e) { /* belum ada — dicatat saat pertama dibuat */ }
function checkDataDirIdentity() {
  var cur;
  try { cur = fs.statSync(DATA_DIR); } catch (e) { return; /* belum ada */ }
  var id = cur.dev + ':' + cur.ino;
  if (!BOOT_DATA_DIR_ID) { BOOT_DATA_DIR_ID = id; return; }
  if (id !== BOOT_DATA_DIR_ID) {
    console.error('[nia-ai] PERINGATAN KERAS (BH7-C-03): DATA_DIR berubah identitas sejak boot ' +
      '(boot=' + BOOT_DATA_DIR_ID + ', sekarang=' + id + ') — kemungkinan di-rename/diganti saat server ' +
      'jalan. Tulis DITOLAK supaya tidak tercipta dataset kedua (split-brain). Restart server ' +
      'untuk memakai DATA_DIR yang baru.');
    throw new Error('DATA_DIR berubah identitas sejak boot (kemungkinan di-rename saat server jalan) — tulis ditolak, restart server.');
  }
}
/* R2-01: file korup TIDAK BOLEH hilang diam-diam. Bila parse gagal:
   log error keras + simpan salinan file korup sebagai
   <file>.corrupt-<timestamp> (sekali per proses per file, supaya
   tidak membanjiri disk bila file korup terus dibaca), lalu fallback
   seperti sebelumnya (server tetap jalan, tidak crash). */
var corruptQuarantined = {};
/* R3-15: daftar salinan karantina (.corrupt-*) di DATA_DIR — dipakai
   GET /api/status (field corruptFiles) supaya dashboard bisa memberi
   peringatan. Nama file saja, bukan isi. */
function listCorruptFiles() {
  try {
    return fs.readdirSync(DATA_DIR)
      .filter(function (f) { return f.indexOf('.corrupt-') !== -1; })
      .sort();
  } catch (e) { return []; }
}
function loadJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return JSON.parse(JSON.stringify(fallback));
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.error('[nia-ai] GAGAL PARSE JSON (R2-01): ' + file + ' — ' + (e && e.message) +
      ' — memakai nilai awal, data file TIDAK dimuat.');
    if (!corruptQuarantined[file]) {
      corruptQuarantined[file] = true;
      try {
        /* R3-15: jangan buat salinan baru bila isinya IDENTIK dengan
           salinan yang sudah ada (restart berulang dengan file korup
           yang sama = 1 salinan, bukan menumpuk); salinan dibatasi
           maks 5 terbaru per file — yang lebih lama dihapus. */
        var rawBad = fs.readFileSync(file);
        var badHash = crypto.createHash('sha256').update(rawBad).digest('hex');
        var base = path.basename(file);
        var dir = path.dirname(file);
        var existing = [];
        try {
          existing = fs.readdirSync(dir).filter(function (f) { return f.indexOf(base + '.corrupt-') === 0; });
        } catch (e2) { existing = []; }
        var identical = existing.some(function (f) {
          try {
            return crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex') === badHash;
          } catch (e3) { return false; }
        });
        if (identical) {
          console.error('[nia-ai] File korup identik dengan salinan yang sudah ada — tidak dibuat salinan baru: ' + file);
        } else {
          const bad = file + '.corrupt-' + new Date().toISOString().replace(/[:.]/g, '-');
          fs.copyFileSync(file, bad);
          console.error('[nia-ai] File korup disimpan sebagai: ' + bad);
          existing.push(path.basename(bad));
          /* Prune ke 5 terbaru (urut mtime; yang tertua dihapus). */
          var withMtime = existing.map(function (f) {
            var m = 0;
            try { m = fs.statSync(path.join(dir, f)).mtimeMs; } catch (e4) {}
            return { name: f, mtime: m };
          }).sort(function (a, b) { return a.mtime - b.mtime; });
          while (withMtime.length > 5) {
            var oldest = withMtime.shift();
            try { fs.unlinkSync(path.join(dir, oldest.name)); } catch (e5) {}
          }
        }
      } catch (e2) {
        console.error('[nia-ai] Gagal menyimpan salinan file korup: ' + file + ' — ' + (e2 && e2.message));
      }
    }
    return JSON.parse(JSON.stringify(fallback));
  }
}
/* R2-01: tulis atomik — tulis ke file temp di direktori yang sama,
   lalu fs.renameSync (atomik di satu filesystem). Mati lampu/crash
   di tengah tulis tidak lagi memotong file asli. */
function saveJson(file, data) {
  ensureDataDir();
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.floor(Math.random() * 1000000);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

/* ---- Kunci file antar-proses (R2-16, 2026-11-30) ----
   Satu proses Node aman (handler sinkron penuh setelah await readBody),
   tapi DUA proses yang berbagi DATA_DIR bisa oversell: keduanya baca
   stok 5 lalu sama-sama memotong 5. Kunci ini menutup jendela itu.
   Mekanisme zero-dep: `fs.mkdirSync(lockDir)` atomik di POSIX — hanya
   satu proses yang berhasil membuat folder; yang lain spin-wait max
   10 detik (interval 50 ms). Lock berisi owner.json (PID + waktu);
   bila umur lock > 30 detik, dianggap basi (proses pemegang mati/crash)
   dan diambil alih. Lock SELALU dilepas di finally / sebelum return
   dari jalur kritis — jangan return dari dalam jendela terkunci tanpa
   melepas dulu. CATATAN: ini lock antar-proses di FILESYSTEM YANG
   SAMA — tidak berlaku lintas mesin / lintas container dengan volume
   berbeda. Untuk scale-out sungguhan, pindah ke SQLite/DB transaksi. */
/* B5 (ronde 4): Atomics.wait di thread utama MEMBEKUKAN event loop —
   selama satu request menunggu lock, SEMUA request lain ikut macet
   (diuji: request bersamaan kena ECONNRESET sesudah 10 dtk). Jalur
   request kini memakai acquireFileLockAsync (tunggu via setTimeout,
   event loop bebas); acquireFileLock sinkron dipertahankan HANYA untuk
   rekonsiliasi boot (belum ada request yang dilayani saat itu).
   Stale 30 dtk -> 5 dtk (pemegang sah hanya menahan lock sepersekian
   detik — beberapa tulis file sinkron); penunggu juga langsung
   mengambil alih bila PID pemilik sudah mati (stealDeadOwnerLock),
   jadi lock yatim pasca-SIGKILL tidak perlu menunggu stale. */
var ORDER_LOCK_DIR = path.join(DATA_DIR, '.order-lock');
var ORDER_LOCK_STALE_MS = 5000;
var ORDER_LOCK_WAIT_MS = 10000;
function writeLockOwner() {
  try {
    fs.writeFileSync(path.join(ORDER_LOCK_DIR, 'owner.json'),
      JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  } catch (e) { /* owner.json hanya info — lock tetap sah */ }
}
function tryAcquireFileLockOnce() {
  try {
    fs.mkdirSync(ORDER_LOCK_DIR);
    writeLockOwner();
    return true;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    return false;
  }
}
function acquireFileLock() {
  ensureDataDir();
  var deadline = Date.now() + ORDER_LOCK_WAIT_MS;
  for (;;) {
    if (tryAcquireFileLockOnce()) return;
    /* Lock yatim pemilik-mati: ambil alih segera, jangan tunggu stale. */
    stealDeadOwnerLock();
    if (tryAcquireFileLockOnce()) return;
    var age = Infinity;
    try { age = Date.now() - fs.statSync(ORDER_LOCK_DIR).mtimeMs; } catch (e2) { continue; }
    if (age > ORDER_LOCK_STALE_MS) {
      try { fs.rmSync(ORDER_LOCK_DIR, { recursive: true, force: true }); } catch (e3) { /* coba lagi */ }
      continue;
    }
    if (Date.now() > deadline) throw new Error('lock-timeout');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
}
/* B5: varian async — menunggu giliran lock TANPA memblokir event loop
   (tidur 50 ms via setTimeout di antara percobaan). Dipakai semua
   jalur request; JANGAN pakai acquireFileLock sinkron di handler. */
function sleepAsync(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
async function acquireFileLockAsync() {
  ensureDataDir();
  var deadline = Date.now() + ORDER_LOCK_WAIT_MS;
  for (;;) {
    if (tryAcquireFileLockOnce()) return;
    stealDeadOwnerLock();
    if (tryAcquireFileLockOnce()) return;
    var age = Infinity;
    try { age = Date.now() - fs.statSync(ORDER_LOCK_DIR).mtimeMs; } catch (e2) { continue; }
    if (age > ORDER_LOCK_STALE_MS) {
      try { fs.rmSync(ORDER_LOCK_DIR, { recursive: true, force: true }); } catch (e3) { /* coba lagi */ }
      continue;
    }
    if (Date.now() > deadline) throw new Error('lock-timeout');
    await sleepAsync(50);
  }
}
function releaseFileLock() {
  try { fs.rmSync(ORDER_LOCK_DIR, { recursive: true, force: true }); } catch (e) { /* abaikan */ }
}
/* BH6-A (A-3/A-4/A-5): kunci file khusus counter (rate-limit,
   voucher-check, order-lookup, login-attempts) — direktori sendiri
   (.counters-lock) supaya tidak antre di belakang .order-lock.
   Varian sinkron HANYA untuk load-modify-save counter yang seluruhnya
   sinkron (tanpa await di dalam jendela terkunci); pemegang sah
   menahan lock < 1 ms, jadi Atomics.wait di sini tidak membekukan
   event loop secara bermakna (berbeda dengan lock order yang menahan
   await). Varian async dipakai handler async (voucher-check).
   Bila acquire gagal (timeout), pemanggil BOLEH lanjut tanpa lock
   (best-effort, seperti sebelum ada kunci) — jangan jadikan satu
   counter sebagai single point of failure seluruh request. */
var COUNTERS_LOCK_DIR = path.join(DATA_DIR, '.counters-lock');
var COUNTERS_LOCK_STALE_MS = 5000;
function tryAcquireCountersLockOnce() {
  try {
    fs.mkdirSync(COUNTERS_LOCK_DIR);
    try {
      fs.writeFileSync(path.join(COUNTERS_LOCK_DIR, 'owner.json'),
        JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    } catch (e) { /* owner.json hanya info — lock tetap sah */ }
    return true;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    return false;
  }
}
function stealDeadCountersLock() {
  try {
    if (!fs.existsSync(COUNTERS_LOCK_DIR)) return;
    var owner = null;
    try { owner = JSON.parse(fs.readFileSync(path.join(COUNTERS_LOCK_DIR, 'owner.json'), 'utf8')); } catch (e) {}
    if (!owner || !owner.pid) {
      /* BH7-B-11: owner.json HILANG/RUSAK = lock yatim. Pemegang sah
         selalu menulis owner.json sinkron sesaat sesudah mkdir, jadi
         lock tanpa owner yang berumur > 250 ms pasti yatim — curi
         supaya request tidak menunggu stale penuh 5 detik. (Owner
         yang pid-nya MASIH HIDUP tetap tidak dicuri — lihat bawah.) */
      var lockAgeMs = Infinity;
      try { lockAgeMs = Date.now() - fs.statSync(COUNTERS_LOCK_DIR).mtimeMs; } catch (e2) {}
      if (lockAgeMs > 250) fs.rmSync(COUNTERS_LOCK_DIR, { recursive: true, force: true });
      return;
    }
    try { process.kill(owner.pid, 0); return; /* masih hidup — jangan sentuh */ }
    catch (e) { if (e.code !== 'ESRCH') return; }
    fs.rmSync(COUNTERS_LOCK_DIR, { recursive: true, force: true });
  } catch (e) { /* abaikan */ }
}
function acquireCountersLockSync() {
  ensureDataDir();
  var deadline = Date.now() + 5000;
  for (;;) {
    if (tryAcquireCountersLockOnce()) return;
    stealDeadCountersLock();
    if (tryAcquireCountersLockOnce()) return;
    var age = Infinity;
    try { age = Date.now() - fs.statSync(COUNTERS_LOCK_DIR).mtimeMs; } catch (e2) { continue; }
    if (age > COUNTERS_LOCK_STALE_MS) {
      try { fs.rmSync(COUNTERS_LOCK_DIR, { recursive: true, force: true }); } catch (e3) { /* coba lagi */ }
      continue;
    }
    if (Date.now() > deadline) throw new Error('counters-lock-timeout');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
}
async function acquireCountersLockAsync() {
  ensureDataDir();
  var deadline = Date.now() + 10000;
  for (;;) {
    if (tryAcquireCountersLockOnce()) return;
    stealDeadCountersLock();
    if (tryAcquireCountersLockOnce()) return;
    var age = Infinity;
    try { age = Date.now() - fs.statSync(COUNTERS_LOCK_DIR).mtimeMs; } catch (e2) { continue; }
    if (age > COUNTERS_LOCK_STALE_MS) {
      try { fs.rmSync(COUNTERS_LOCK_DIR, { recursive: true, force: true }); } catch (e3) { /* coba lagi */ }
      continue;
    }
    if (Date.now() > deadline) throw new Error('counters-lock-timeout');
    await sleepAsync(10);
  }
}
function releaseCountersLock() {
  try { fs.rmSync(COUNTERS_LOCK_DIR, { recursive: true, force: true }); } catch (e) { /* abaikan */ }
}
/* Acquire best-effort: kembalikan true bila lock didapat (pemanggil
   WAJIB release di finally), false bila gagal — pemanggil lanjut
   tanpa lock daripada menggagalkan request. */
function tryLockCountersSync() {
  try { acquireCountersLockSync(); return true; } catch (e) { return false; }
}
function withFileLock(fn) {
  acquireFileLock();
  try { return fn(); } finally { releaseFileLock(); }
}
async function withFileLockAsync(fn) {
  await acquireFileLockAsync();
  try { return await fn(); } finally { releaseFileLock(); }
}
function loadOrders() {
  const o = loadJson(ORDERS_FILE, []);
  if (!Array.isArray(o)) return [];
  /* Selidikan (6): pesanan lama tanpa totalQty — turunkan dari items
     (di memori saja, file tidak diubah), supaya totalBox/poin tidak
     jadi 0 untuk pesanan itu. Pesanan baru selalu punya totalQty. */
  o.forEach(function (x) {
    if (x && (typeof x.totalQty !== 'number' || !(x.totalQty > 0))) {
      x.totalQty = (x.items || []).reduce(function (s, it) { return s + (Math.floor(Number(it.qty)) || 0); }, 0);
    }
    /* BH7-B-01 (pertahanan berlapis): kode voucher dinormalisasi di
       memori (trim + huruf besar) — pesanan restore/file-langsung
       berkode 'satu50'/' SATU50 ' tetap terhitung pemakai voucher
       yang sama dengan 'SATU50' di semua guard. */
    if (x && x.voucher && typeof x.voucher.code === 'string') {
      x.voucher.code = canonVoucherCode(x.voucher.code);
    }
    /* BH7-B-08 (pertahanan berlapis, pola yang sama seperti
       loadVouchers untuk active/voided dan loadRedemptions untuk
       void): string "true"/"false" dan angka 1/0 dari file
       lama/restore dinormalisasi jadi boolean di memori — "false"
       TIDAK BOLEH dibaca truthy, kalau tidak heal tidak pernah
       mengembalikan stok pesanan ditolak itu. */
    if (x && x.rejectApplied !== undefined && x.rejectApplied !== null && typeof x.rejectApplied !== 'boolean') {
      if (typeof x.rejectApplied === 'string') {
        var rl = x.rejectApplied.trim().toLowerCase();
        if (rl === 'true') x.rejectApplied = true;
        else if (rl === 'false') x.rejectApplied = false;
      } else if (typeof x.rejectApplied === 'number') {
        if (x.rejectApplied === 1) x.rejectApplied = true;
        else if (x.rejectApplied === 0) x.rejectApplied = false;
      }
    }
    /* B4-A3 (pertahanan berlapis; restore sudah menolak total/subtotal
       bukan-angka): total/subtotal string/negatif dari file lama
       dinormalisasi di memori — angka pemasukan tidak boleh jadi
       string gabungan ("01000004000"). */
    if (x) {
      if (typeof x.total !== 'number' || !isFinite(x.total) || x.total < 0) {
        var tNum = Number(x.total);
        x.total = (isFinite(tNum) && tNum >= 0) ? tNum : 0;
      }
      if (x.subtotal !== undefined && (typeof x.subtotal !== 'number' || !isFinite(x.subtotal) || x.subtotal < 0)) {
        var stNum = Number(x.subtotal);
        x.subtotal = (isFinite(stNum) && stNum >= 0) ? stNum : 0;
      }
    }
  });
  return o;
}
function loadStock() {
  const s = loadJson(STOCK_FILE, SEED_STOCK);
  const out = {};
  Object.keys(SEED_STOCK).forEach(function (id) {
    /* B2 (ronde 5): JEPIT ke 0–200, jangan ganti dengan seed — nilai
       201 sebelumnya dibaca sebagai 20 (seed) dan ~180 box lenyap
       diam-diam sekali file melewati 200. Nilai bukan bilangan bulat
       (rusak/"abc"/null) tetap kembali ke seed, seperti R3-34. */
    out[id] = Number.isInteger(s[id]) ? Math.min(200, Math.max(0, s[id])) : SEED_STOCK[id];
  });
  return out;
}
function stockItems(stock) {
  return Object.keys(MENU).map(function (id) {
    return { id: id, name: MENU[id].name, isi: MENU[id].isi, price: priceOf(id), stock: stock[id] };
  });
}

/* ---- Jejak agen (fitur lomba 2): log aktivitas agen ----
   kind: 'auto' (agen bertindak sendiri), 'approval' (butuh persetujuan
   pemilik), 'info' (informasi/pemeriksaan). Maks 100 entri, terbaru dulu. */
function loadAgentLog() {
  const l = loadJson(AGENT_LOG_FILE, []);
  return Array.isArray(l) ? l : [];
}
function saveAgentLog(log) { saveJson(AGENT_LOG_FILE, log); }
function logAgent(type, text, kind) {
  try {
    const log = loadAgentLog();
    log.unshift({ at: new Date().toISOString(), type: type, text: String(text), kind: kind || 'info' });
    saveAgentLog(log.slice(0, 100));
  } catch (e) { /* log tidak boleh merusak alur utama */ }
}

/* ---- promo (data/promos.json): maksimal SATU promo aktif ---- */
function loadPromos() {
  const p = loadJson(PROMOS_FILE, []);
  if (!Array.isArray(p)) return [];
  /* B4-A1 (pertahanan berlapis; restore sudah menolak discountPct di
     luar 0–50, tapi file bisa ditulis langsung): promo berdiskon tidak
     valid TIDAK PERNAH dipakai — dibuang saat load, bukan dipakai
     menghitung harga negatif/null.
     BH7-B-15(d): satu-satunya promo sistem adalah diskon TEPAT 20%
     (aturan restore 6B-26) — promo 19%/21%/dst. dari file langsung
     TIDAK dihitung (dulu dihormati 0–50%). */
  return p.filter(function (x) {
    return x && typeof x === 'object' &&
      (x.discountPct === undefined || x.discountPct === 20) &&
      (x.itemId === undefined || x.itemId === 'all' || !!MENU[x.itemId]);
  });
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
    logAgent('promo', 'Promo diusulkan: diskon 20% ' + MENU[bestId].name +
      ' karena stok masih ' + bestStock + ' box.', 'auto');
  }
  return promos;
}
function promoUnitPrice(id, promo) {
  if (!promo) return priceOf(id);
  if (promo.itemId !== 'all' && promo.itemId !== id) return priceOf(id);
  /* B4-A1: jepit diskon 0–50% — promo korup tidak boleh membuat harga
     negatif (150%) atau naik (negatif) atau null ("abc").
     BH7-B-15(d): pertahanan berlapis — hanya diskon TEPAT 20% yang
     dihormati (satu-satunya promo sistem); nilai lain = tanpa diskon. */
  var pct = promo.discountPct === 20 ? 20 : 0;
  return Math.round(priceOf(id) * (1 - pct / 100));
}

/* ---- voucher (data/vouchers.json) ---- */
/* R2-34: normalisasi usedCount ke 0 saat load — voucher LAMA tanpa
   usedCount (undefined) sebelumnya lolos cek `undefined >= maxUses`
   (= false) lalu `undefined + 1` = NaN tersimpan sebagai null di JSON,
   sehingga maxUses=1 bisa dipakai 2x. Seperti loadStock menormalisasi
   stok. Voucher yang sudah void (R2-08/R2-18) tetap void. */
function loadVouchers() {
  const v = loadJson(VOUCHERS_FILE, []);
  if (!Array.isArray(v)) return [];
  /* B4-A7 (pertahanan berlapis; restore sudah menolak nilai di luar
     rentang, tapi file bisa ditulis langsung): voucher berdiskon tidak
     valid dibuang (bukan dipakai menghitung total null); maxUses
     dijepit 1–1000; expiresAt tidak valid dianggap kedaluwarsa. */
  var out = [];
  v.forEach(function (x) {
    if (!x) return;
    /* BH7-B-01 (pertahanan berlapis): kode voucher dinormalisasi di
       memori (trim + huruf besar) — voucher file-langsung berkode
       'satu50' tetap satu voucher dengan 'SATU50'. */
    if (typeof x.code === 'string') x.code = canonVoucherCode(x.code);
    /* A7 (ronde 5, pertahanan berlapis; restore sudah menolak
       boolean non-string dan menormalisasi "true"/"false", tapi file
       bisa ditulis langsung): string "false" di sini TIDAK BOLEH
       dibaca truthy — normalisasi di memori saat load. */
    if (typeof x.active === 'string') x.active = x.active.trim().toLowerCase() === 'true';
    if (typeof x.voided === 'string') x.voided = x.voided.trim().toLowerCase() === 'true';
    if (x.discountPct !== undefined && (!Number.isInteger(x.discountPct) || x.discountPct < 0 || x.discountPct > 50)) return;
    if (!Number.isInteger(x.usedCount) || x.usedCount < 0) x.usedCount = 0;
    if (!Number.isInteger(x.maxUses) || x.maxUses < 1) x.maxUses = 1;
    else if (x.maxUses > 1000) x.maxUses = 1000;
    /* R3-50: voucher legacy/restore dengan expiresAt null TIDAK boleh
       abadi — beri kedaluwarsa default 30 hari dari createdAt (atau
       dari sekarang bila createdAt tidak ada/tidak valid). Hanya di
       memori saat load; voucherCheck memakai nilai ini. */
    if (!x.expiresAt) {
      var baseMs = (x.createdAt && !isNaN(new Date(x.createdAt).getTime()))
        ? new Date(x.createdAt).getTime() : Date.now();
      x.expiresAt = jakartaDateKey(new Date(baseMs + 30 * 24 * 3600 * 1000));
    } else if (isNaN(new Date(x.expiresAt).getTime())) {
      /* B4-A7: tanggal kedaluwarsa rusak (mis. 'bukan-tanggal') tidak
         boleh abadi — anggap kedaluwarsa kemarin. */
      x.expiresAt = jakartaDateKey(new Date(Date.now() - 24 * 3600 * 1000));
    }
    out.push(x);
  });
  return out;
}
function saveVouchers(v) { saveJson(VOUCHERS_FILE, v); }
/* R2-08/R2-18: matikan voucher POIN secara permanen (void). Voucher
   void TIDAK bisa dihidupkan lagi lewat toggle (voucherCheck menolak
   voided lebih dulu) — poin yang mendasarinya sudah tidak ada (R2-08)
   atau sudah dikembalikan ke member (R2-18). */
function voidVoucher(code, reason) {
  if (!code) return false;
  const vouchers = loadVouchers();
  const v = vouchers.find(function (x) { return x.code === canonVoucherCode(code); });
  if (!v || v.voided) return false;
  v.voided = true;
  v.voidReason = reason || 'Voucher dinonaktifkan.';
  v.active = false;
  saveVouchers(vouchers);
  return true;
}
/* BH7-B-01: bentuk kanonik kode voucher — trim + huruf besar. Semua
   perbandingan kode voucher WAJIB memakai ini (bukan === mentah),
   supaya 'satu50', ' SATU50 ' dan 'SATU50' adalah satu voucher. */
function canonVoucherCode(code) {
  if (typeof code !== 'string') return '';
  return code.trim().toUpperCase();
}
function findVoucher(code) {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return null;
  return loadVouchers().find(function (v) { return v.code === c; }) || null;
}
/* Cek voucher: ada, aktif, sisa pemakaian ada, belum kedaluwarsa.
   orders (opsional): bila diberikan, pemakaian voucher yang terkunci
   pesanan 'perlu-persetujuan' yang sudah > 24 jam DIABAIKAN (#2) —
   kalau tidak, voucher sekali pakai bisa terkunci selamanya bila
   pemilik lupa memutuskan pesanan itu. Trade-off yang dicatat: bila
   pemilik akhirnya MENYETUJUI pesanan basi itu, voucher itu efektif
   terpakai 2x (pesanan basi + pesanan baru yang lolos cek). */
function effectiveUsedCount(v, orders) {
  var used = v.usedCount || 0;
  if (!orders) return used;
  var staleMs = 24 * 3600 * 1000;
  var now = Date.now();
  (orders || []).forEach(function (o) {
    if (o.status !== 'perlu-persetujuan') return;
    if (!o.voucher || canonVoucherCode(o.voucher.code) !== canonVoucherCode(v.code)) return;
    if (!(o.voucher.discountAmount > 0)) return;
    if (o.createdAt && now - new Date(o.createdAt).getTime() > staleMs) used -= 1;
  });
  return Math.max(0, used);
}
/* E-01 (ronde 6): pemakaian voucher yang SUDAH disetujui — dihitung
   dari PESANAN (bukan dari usedCount): jumlah pesanan yang statusnya
   sudah lewat 'perlu-persetujuan' (diterima/diproses/...) dan belum
   'ditolak', yang memegang voucher itu dengan discountAmount > 0.
   Menghitung dari pesanan (bukan usedCount mentah, bukan pula
   effectiveUsedCount saja) karena DUA alasan:
   (a) usedCount mentah membuat deadlock: pesanan basi + pesanan baru
       (voucher maxUses=1) saling mengunci, keduanya 400;
   (b) effectiveUsedCount saja punya lubang di kasus dua pesanan basi
       (keduanya diabaikan -> keduanya bisa disetujui) dan tidak akurat
       bila pesanan basi masuk lewat restore (restore tidak menaikkan
       usedCount, jadi usedCount < jumlah pemegang voucher).
   Guard setujui: menyetujui X aman bila approvedUses + 1 <= maxUses.
   Pada repro E-01 (1 basi + 1 baru, belum ada yang disetujui):
   approvedUses = 0, jadi salah satu bisa disetujui; sesudah satu
   disetujui, yang lain 0+... = 1+1 > 1 -> tetap ditolak 400 — guard
   R3-06 tetap mencegah pemakaian ganda yang disetujui. */
function voucherApprovedUses(v, orders) {
  var n = 0, pending = 0;
  (orders || []).forEach(function (o) {
    if (!o) return;
    if (!o.voucher || canonVoucherCode(o.voucher.code) !== canonVoucherCode(v.code)) return;
    if (!(o.voucher.discountAmount > 0)) return;
    if (o.status === 'perlu-persetujuan') { pending += 1; return; }
    if (o.status === 'ditolak') return;
    n += 1;
  });
  /* BH7-B-12: usedCount mentah TIDAK BOLEH dipakai mentah-mentah
     sebagai max() (itu membuat SEMUA approve voucher normal gagal —
     usedCount sudah mencakup pesanan pending yang sedang disetujui
     itu sendiri; diuji: approve pesanan voucher biasa jadi 400).
     Yang dihitung sebagai batas atas yang aman hanyalah pemakaian
     HANTU: usedCount yang tidak didukung pesanan mana pun (tidak
     pending, tidak disetujui) — mis. dari restore/file-langsung yang
     tidak konsisten dengan pesanan. Dalam keadaan live yang konsisten
     (usedCount == pending + disetujui) phantom = 0, perilaku sama
     seperti sebelumnya. */
  var phantom = Math.max(0, (v.usedCount || 0) - pending - n);
  return n + phantom;
}
/* A12 (ronde 4): hitungan cek voucher per IP — DULU di memori, hilang
   saat restart. Kini di FILE data/voucher-check-hits.json (pola
   login-attempts.json): dibaca segar tiap cek, jadi selamat dari
   restart/deploy dan benar lintas proses; entri > 60 dtk dibuang saat
   baca. Kunci IP dinormalisasi: ::1 dan ::ffff:127.0.0.1 disamakan ke
   127.0.0.1 (satu bucket loopback). Kunci tetap PER IP (bukan per
   IP+target): untuk menahan brute force kode POIN, anggaran 20/menit
   harus berlaku untuk SEMUA kode dari IP itu — kunci IP+target
   justru memberi penyerang 20x percobaan PER kode. */
/* BH6-A (A-8): kanonikalisasi IP — kembalikan bentuk kanonik IP atau
   '' bila bukan IP yang valid. IPv4: oktet dinormalisasi desimal
   (127.000.0.1 -> 127.0.0.1). IPv6: grup hex dinormalisasi + kompresi
   RFC 5952 (0:0:0:0:0:0:0:1 -> ::1); bentuk IPv4-mapped/compatible
   (::ffff:127.0.0.1, 0:0:0:0:0:ffff:7f00:1) -> IPv4 dotted
   (127.0.0.1). String apa pun yang bukan IP (teks sampah, IP:port,
   CIDR, hostname) DITOLAK ('') — pemakaian untuk rate limit tidak
   boleh menciptakan bucket dari string sembarang. */
function canonicalizeIp(ip) {
  if (ip === undefined || ip === null) return '';
  var v = String(ip).trim();
  if (v.length >= 2 && v[0] === '[' && v[v.length - 1] === ']') v = v.slice(1, -1).trim();
  if (!v) return '';
  if (/^[0-9.]+$/.test(v)) {
    var parts = v.split('.');
    if (parts.length !== 4) return '';
    var out = [];
    for (var i = 0; i < 4; i++) {
      if (!/^[0-9]{1,3}$/.test(parts[i])) return '';
      var n = parseInt(parts[i], 10);
      if (n > 255) return '';
      out.push(String(n));
    }
    return out.join('.');
  }
  if (v.indexOf(':') === -1) return '';
  /* IPv6 — mungkin dengan ekor IPv4 dotted (::ffff:127.0.0.1). */
  var tail4 = null;
  var head = v;
  var dotAt = v.lastIndexOf('.');
  if (dotAt !== -1) {
    var colonAt = v.lastIndexOf(':', dotAt);
    if (colonAt === -1) return '';
    tail4 = canonicalizeIp(v.slice(colonAt + 1));
    if (!tail4) return '';
    head = v.slice(0, colonAt);
  }
  if (head.indexOf('::') !== head.lastIndexOf('::')) return '';
  var halves = head.split('::');
  var left = halves[0] ? halves[0].split(':') : [];
  var right = halves.length > 1 && halves[1] ? halves[1].split(':') : [];
  if (halves.length > 2) return '';
  var groups = [];
  var ok = true;
  [left, right].forEach(function (side) {
    side.forEach(function (g) {
      if (!/^[0-9A-Fa-f]{1,4}$/.test(g)) { ok = false; return; }
      groups.push(parseInt(g, 16));
    });
  });
  if (!ok) return '';
  var tailGroups = [];
  if (tail4) {
    var tp = tail4.split('.').map(function (s) { return parseInt(s, 10); });
    tailGroups = [(tp[0] << 8) + tp[1], (tp[2] << 8) + tp[3]];
  }
  var total = groups.length + tailGroups.length;
  if (halves.length === 2) {
    if (total > 7) return '';
    var zeros = 8 - total;
    var full = left.map(function (g) { return parseInt(g, 16); });
    for (var z = 0; z < zeros; z++) full.push(0);
    right.forEach(function (g) { full.push(parseInt(g, 16)); });
    groups = full.concat(tailGroups);
  } else {
    if (total !== 8) return '';
    groups = groups.concat(tailGroups);
  }
  if (groups.length !== 8) return '';
  /* IPv4-mapped (::ffff:a.b.c.d) -> IPv4 dotted. */
  if (groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 &&
      groups[4] === 0 && groups[5] === 0xffff) {
    return String((groups[6] >> 8) & 255) + '.' + String(groups[6] & 255) + '.' +
      String((groups[7] >> 8) & 255) + '.' + String(groups[7] & 255);
  }
  /* Kompresi RFC 5952: run nol terpanjang (min. 2 grup); seri -> yang pertama. */
  var bestStart = -1, bestLen = 0, curStart = -1, curLen = 0;
  for (var gi = 0; gi < 8; gi++) {
    if (groups[gi] === 0) {
      if (curStart === -1) { curStart = gi; curLen = 1; } else { curLen++; }
      if (curLen > bestLen) { bestLen = curLen; bestStart = curStart; }
    } else { curStart = -1; curLen = 0; }
  }
  if (bestLen < 2) return groups.map(function (g) { return g.toString(16); }).join(':');
  var leftPart = groups.slice(0, bestStart).map(function (g) { return g.toString(16); }).join(':');
  var rightPart = groups.slice(bestStart + bestLen).map(function (g) { return g.toString(16); }).join(':');
  if (!leftPart && !rightPart) return '::';
  if (!leftPart) return '::' + rightPart;
  if (!rightPart) return leftPart + '::';
  return leftPart + '::' + rightPart;
}
function normalizeRateLimitIp(ip) {
  return canonicalizeIp(ip) || 'unknown';
}
function loadVoucherCheckHits() {
  var h = loadJson(VOUCHER_CHECK_FILE, {});
  var now = Date.now(), out = {};
  Object.keys(h || {}).forEach(function (k) {
    if (!Array.isArray(h[k])) return;
    var kept = h[k].filter(function (t) { return now - t < 60 * 1000; });
    if (kept.length) out[k] = kept;
  });
  return out;
}
function saveVoucherCheckHits(h) { saveJson(VOUCHER_CHECK_FILE, h); }
/* R3-09/16/36/41 (ronde 3, keamanan & rate limit) + BH6-A (A-3):
   pembatas laju per IP (+ kunci tambahan bila perlu).
   BH6-A: hitungan kini di FILE data/rate-limit-hits.json (bukan
   memori) — selamat dari restart/deploy dan benar lintas proses
   (load-modify-save di bawah kunci .counters-lock). Entri > 1 jam
   (jendela terpanjang pemakai: register/set-password) dibuang saat
   baca. Penegakan permanen (maxUses, stok, dsb.) tetap di server,
   bukan di sini.
   checkRateLimit(ip, key, max, windowMs) -> true bila BOLEH jalan
   (hitungan dicatat), false bila sudah melewati batas. */
var RATE_LIMIT_MAX_WINDOW_MS = 60 * 60 * 1000;
/* BH7-B-11: file limiter (rate-limit / order-lookup) yang KORUP tidak
   boleh diam-diam dianggap kosong (fail-open = anggaran brute-force
   penuh lagi). File hilang = keadaan segar (boleh, server baru belum
   punya file); file ADA tapi tidak bisa di-parse = korup. */
function isCorruptJsonFile(file) {
  try {
    if (!fs.existsSync(file)) return false;
    JSON.parse(fs.readFileSync(file, 'utf8'));
    return false;
  } catch (e) { return true; }
}
function loadRateLimitBuckets() {
  /* BH7-B-11: korup -> null (= terkunci, lihat checkRateLimit), bukan
     {} — karantina tetap jalan lewat loadJson di bawah. */
  if (isCorruptJsonFile(RATE_LIMIT_FILE)) { loadJson(RATE_LIMIT_FILE, {}); return null; }
  var b = loadJson(RATE_LIMIT_FILE, {});
  var now = Date.now(), out = {};
  Object.keys(b || {}).forEach(function (k) {
    if (!Array.isArray(b[k])) return;
    var kept = b[k].filter(function (t) { return now - t < RATE_LIMIT_MAX_WINDOW_MS; });
    if (kept.length) out[k] = kept;
  });
  return out;
}
function saveRateLimitBuckets(b) { saveJson(RATE_LIMIT_FILE, b); }
/* A1 (ronde 5, 2026-11-30) + BH6-A (A-2/A-6/A-8): X-Forwarded-For
   TIDAK PERNAH dipercaya dari klien yang tidak dikenal. Versi lama
   mempercayai entri PERTAMA XFF bila socket IP privat — penyerang
   langsung (socket 127.0.0.1/privat) bisa memutar XFF tiap request
   dan membypass SEMUA rate limit (voucher-check, /api/ask, waLast4,
   register, set-password, visit). Aturan fail-closed: XFF /
   CF-Connecting-IP hanya dibaca bila socket IP ada di daftar proxy
   tepercaya TRUSTED_PROXY_IPS (env, dipisah koma, mis. IP egress
   proxy FadeHost/Caddy di depan Node). Bila socket IP BUKAN proxy
   tepercaya, header itu diabaikan sepenuhnya dan socket IP yang
   dipakai. Bila proxy tepercaya: CF-Connecting-IP (di-set Cloudflare
   sendiri) didahulukan bila ada dan berupa IP valid; bila tidak,
   dipakai entri TERAKHIR XFF — yaitu IP yang di-append proxy itu
   sendiri; entri pertama bisa diisi penyerang dan TIDAK PERNAH
   dipakai. BH6-A: entri terakhir HARUS berupa IP valid
   (canonicalizeIp) — sampah teks / IP:port / CIDR / hostname DITOLAK
   dan jatuh kembali ke socket IP (arah aman: rate limit menempel ke
   IP proxy, bukan bypass). BATASAN JUJUR (A-2): server tidak bisa
   membedakan "entri terakhir yang di-append proxy" dari "entri
   terakhir yang ditulis penyerang yang mencapai Node langsung dengan
   socket IP tepercaya" — karena itu JANGAN isi TRUSTED_PROXY_IPS
   dengan 127.0.0.1 bila port Node bisa dihubungi langsung, dan
   pastikan proxy me-append (bukan sekadar meneruskan) XFF / menimpa
   CF-Connecting-IP. Perilaku append proxy FadeHost BELUM terverifikasi
   live — lihat README (cara menemukan IP proxy + cara cek append).
   Default (env kosong): XFF tidak pernah dipercaya — di produksi
   tanpa proxy tepercaya yang dikonfigurasi, semua pengunjung berbagi
   satu bucket rate limit per socket IP (limit jadi global, arah aman
   tapi bisa 429 massal — lihat peringatan boot + README). */
var TRUSTED_PROXY_IPS = (process.env.TRUSTED_PROXY_IPS || '').split(',')
  .map(function (s) { return normalizeProxyIp(s.trim()); }).filter(Boolean);
function normalizeProxyIp(ip) {
  if (!ip) return '';
  var c = canonicalizeIp(ip);
  if (!c) return '';
  if (c === '::1') return '127.0.0.1';
  return c;
}
function clientIp(req) {
  var sock = normalizeProxyIp((req.socket && req.socket.remoteAddress) || 'unknown') || 'unknown';
  try {
    if (TRUSTED_PROXY_IPS.length && TRUSTED_PROXY_IPS.indexOf(sock) !== -1) {
      var cf = req.headers && req.headers['cf-connecting-ip'];
      if (cf) {
        var cfIp = normalizeProxyIp(String(cf).trim());
        if (cfIp) return cfIp;
      }
      var xff = req.headers && req.headers['x-forwarded-for'];
      if (xff) {
        var parts = String(xff).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        if (parts.length) {
          var lastIp = normalizeProxyIp(parts[parts.length - 1]);
          if (lastIp) return lastIp;
          /* Entri terakhir bukan IP valid -> JANGAN pakai entri lain
             (bisa juga palsu) — jatuh ke socket IP (fail-closed). */
        }
      }
    }
  } catch (e) { /* abaikan — pakai socket IP */ }
  return sock;
}
function checkRateLimit(ip, key, max, windowMs) {
  var now = Date.now();
  var bucketKey = normalizeRateLimitIp(ip) + '|' + String(key);
  var locked = tryLockCountersSync();
  try {
    var buckets = loadRateLimitBuckets();
    /* BH7-B-11: file limiter korup = fail-closed (tolak), bukan
       anggaran baru penuh. */
    if (!buckets) return false;
    var hits = (buckets[bucketKey] || []).filter(function (t) { return now - t < windowMs; });
    if (hits.length >= max) {
      buckets[bucketKey] = hits;
      saveRateLimitBuckets(buckets);
      return false;
    }
    hits.push(now);
    buckets[bucketKey] = hits;
    saveRateLimitBuckets(buckets);
    return true;
  } finally {
    if (locked) releaseCountersLock();
  }
}
/* R3-02/03/11: nama depan saja untuk tampilan publik (seperti toast)
   — nama lengkap tidak pernah keluar lewat endpoint publik. */
function firstNameOf(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'Pelanggan';
}
/* R3-02: hitungan waLast4 salah per IP+orderId untuk GET /api/order/:id
   (dan BH6-A A-1/#5: POST /api/review, GET /proofs/ + /review-photos/).
   5x salah -> 429 selama 5 menit. BH6-A (A-3): hitungan kini di FILE
   data/order-lookup-fails.json (bukan memori) — selamat dari restart
   dan benar lintas proses (tulis di bawah kunci .counters-lock).
   Entri kedaluwarsa (terkunci lewat / tidak ada aktivitas > 5 menit)
   dibuang saat dibaca. */
function loadOrderLookupFails() {
  /* BH7-B-11: seperti loadRateLimitBuckets — file korup = terkunci
     (null), bukan {} kosong. */
  if (isCorruptJsonFile(ORDER_LOOKUP_FILE)) { loadJson(ORDER_LOOKUP_FILE, {}); return null; }
  var m = loadJson(ORDER_LOOKUP_FILE, {});
  var now = Date.now(), out = {};
  Object.keys(m || {}).forEach(function (k) {
    var e = m[k];
    if (!e || typeof e !== 'object') return;
    /* BH7-B-11: blockedUntil adalah OTORITAS — entri yang masih
       terkunci JANGAN dibuang hanya karena lastSeen sudah > 5 menit.
       Entri hanya dibuang bila sudah TIDAK terkunci DAN tidak ada
       aktivitas > 5 menit (count dipertahankan selama lastSeen segar). */
    var blockedUntil = Number(e.blockedUntil) || 0;
    var lastSeen = Number(e.lastSeen) || 0;
    if (blockedUntil > now) { /* masih terkunci — pertahankan */ }
    else if (now - lastSeen > 5 * 60 * 1000) return;
    out[k] = { count: Math.max(0, Math.floor(Number(e.count)) || 0),
      blockedUntil: blockedUntil, lastSeen: lastSeen };
  });
  return out;
}
function saveOrderLookupFails(m) { saveJson(ORDER_LOOKUP_FILE, m); }
function orderLookupKey(ip, orderId) {
  return normalizeRateLimitIp(ip) + '|' + String(orderId);
}
function orderLookupBlocked(ip, orderId) {
  var now = Date.now();
  var fails = loadOrderLookupFails();
  /* BH7-B-11: file lookup korup = terkunci (fail-closed). */
  if (fails === null) return true;
  var e = fails[orderLookupKey(ip, orderId)];
  if (!e) return false;
  if (e.blockedUntil && e.blockedUntil > now) return true;
  return false;
}
/* Catat satu waLast4 salah; kembalikan true bila kini terkunci (429). */
function recordOrderLookupFail(ip, orderId) {
  var now = Date.now();
  var k = orderLookupKey(ip, orderId);
  var locked = tryLockCountersSync();
  try {
    var fails = loadOrderLookupFails();
    /* BH7-B-11: file korup — jangan timpa file korup dengan peta
       kosong (itu membuka kunci); tetap terkunci. */
    if (fails === null) return true;
    var e = fails[k] || { count: 0, blockedUntil: 0, lastSeen: 0 };
    if (e.blockedUntil && e.blockedUntil <= now) { e.count = 0; e.blockedUntil = 0; }
    e.count += 1;
    e.lastSeen = now;
    if (e.count >= 5) e.blockedUntil = now + 5 * 60 * 1000;
    fails[k] = e;
    saveOrderLookupFails(fails);
    return e.blockedUntil > now;
  } finally {
    if (locked) releaseCountersLock();
  }
}
function clearOrderLookupFail(ip, orderId) {
  var k = orderLookupKey(ip, orderId);
  var locked = tryLockCountersSync();
  try {
    var fails = loadOrderLookupFails();
    /* BH7-B-11: file korup — tidak ada yang bisa dibersihkan; kunci
       tetap berlaku sampai file diperbaiki. */
    if (fails === null) return;
    if (fails[k]) { delete fails[k]; saveOrderLookupFails(fails); }
  } finally {
    if (locked) releaseCountersLock();
  }
}
function voucherCheck(v, orders) {
  if (!v) return { valid: false, reason: 'Kode voucher tidak ditemukan.' };
  /* R2-08/R2-18: voucher yang di-void (poin penukarnya batal / pesanan
     pemakainya ditolak) mati permanen — dicek SEBELUM active supaya
     toggle dashboard tidak bisa menghidupkannya lagi. */
  if (v.voided) return { valid: false, reason: 'Voucher sudah tidak berlaku.' };
  if (!v.active) return { valid: false, reason: 'Voucher sudah tidak aktif.' };
  if (effectiveUsedCount(v, orders) >= v.maxUses) return { valid: false, reason: 'Voucher sudah habis dipakai.' };
  if (v.expiresAt) {
    /* B3: tanggal date-only (YYYY-MM-DD) berlaku sampai AKHIR hari itu
       WIB (23:59:59+07:00), bukan tengah malam UTC (= 07:00 WIB). */
    var exp = String(v.expiresAt);
    var expMs = /^\d{4}-\d{2}-\d{2}$/.test(exp)
      ? new Date(exp + 'T23:59:59+07:00').getTime()
      : new Date(exp).getTime();
    if (expMs < Date.now()) return { valid: false, reason: 'Voucher sudah kedaluwarsa.' };
  }
  return { valid: true };
}

/* ---- R2-07: idempotency POST /api/order (data/idempotency.json) ----
   Kunci dari header `Idempotency-Key` (satu kunci = satu percobaan
   checkout; agent-hook.js membuat kunci acak baru per percobaan).
   Entri kedaluwarsa (> 24 jam) dibuang saat load. Tanpa header kunci,
   perilaku lama (selalu pesanan baru). */
function loadIdempotency() {
  const list = loadJson(IDEMPOTENCY_FILE, []);
  if (!Array.isArray(list)) return [];
  const now = Date.now();
  /* R3-20: abaikan entri yang orderId-nya tidak lagi ada (mis. sesudah
     reset demo menghapus pesanan tapi file kunci sempat tertinggal) —
     replay kunci itu tidak boleh mengembalikan pesanan hantu, dan
     entri basi itu dibuang supaya replay berikutnya membuat pesanan
     baru yang sah. */
  var orderIds = {};
  try {
    loadOrders().forEach(function (o) { if (o && o.id) orderIds[o.id] = true; });
  } catch (e) {}
  const kept = list.filter(function (e) {
    return e && e.key && e.orderId && e.createdAt &&
      (now - new Date(e.createdAt).getTime()) < IDEMPOTENCY_TTL_MS &&
      orderIds[e.orderId];
  });
  if (kept.length !== list.length) saveJson(IDEMPOTENCY_FILE, kept);
  return kept;
}
/* R3-07: hash kanonik payload order — kunci idempotency diikat ke
   payload + WA, supaya replay dengan body berbeda ditolak (409),
   bukan mengembalikan pesanan orang lain. */
function idempotencyPayloadHash(body, waNumber, items) {
  var canon = JSON.stringify({
    nama: String(body.nama || '').trim(),
    senderName: String(body.senderName || '').trim(),
    wa: waNumber || '',
    items: (items || []).map(function (it) { return { id: it.id, qty: it.qty }; })
      .sort(function (a, b) { return a.id < b.id ? -1 : 1; }),
    voucherCode: String(body.voucherCode || '').trim().toUpperCase(),
    method: String(body.method || ''),
    delivery: body.delivery || null,
    fulfil: String(body.fulfil || ''),
    expectedTotal: (body.expectedTotal === undefined || body.expectedTotal === null || body.expectedTotal === '')
      ? null : Math.floor(Number(body.expectedTotal))
  });
  return crypto.createHash('sha256').update(canon).digest('hex');
}
function saveIdempotency(list) { saveJson(IDEMPOTENCY_FILE, list); }

/* ---- ulasan (data/reviews.json) ---- */
function loadReviews() {
  const r = loadJson(REVIEWS_FILE, []);
  if (!Array.isArray(r)) return [];
  /* 6B-32 (pertahanan berlapis, pola loadRedemptions/loadVouchers):
     hidden string "false"/angka dari file lama dinormalisasi jadi
     boolean di memori — string "false" itu truthy dan membuat ulasan
     sah hilang dari publik. */
  r.forEach(function (x) {
    if (x && typeof x === 'object') {
      x.hidden = x.hidden === true ||
        (typeof x.hidden === 'string' && x.hidden.trim().toLowerCase() === 'true');
    }
  });
  return r;
}
function saveReviews(r) { saveJson(REVIEWS_FILE, r); }

/* ---- zona antar (data/zones.json) ---- */
function loadZones() {
  const z = loadJson(ZONES_FILE, []);
  if (!Array.isArray(z)) return [];
  /* B4-A2 (pertahanan berlapis; restore sudah menolak fee di luar
     0–1.000.000): zona ber-fee tidak valid dibuang saat load — ongkir
     string/negatif tidak boleh masuk hitungan total pesanan. */
  return z.filter(function (x) {
    return x && typeof x === 'object' && Number.isInteger(x.fee) && x.fee >= 0 && x.fee <= 1000000;
  });
}
function saveZones(z) { saveJson(ZONES_FILE, z); }

/* ---- tanggal "hari ini" zona Asia/Jakarta ---- */
/* R3-05: SEMUA helper tanggal di bawah TIDAK PERNAH melempar pada
   tanggal invalid — kembalikan '' supaya pemanggil melewati entri
   itu (bukan 500). Satu createdAt rusak tidak boleh mematikan
   ringkasan harian/mingguan. */
/* B6 (ronde 4): SATU instance Intl.DateTimeFormat per bentuk — dibuat
   sekali saat boot, dipakai ulang. Membuat formatter baru berharga
   mahal; /api/report dkk. memanggilnya sekali PER PESANAN untuk SEMUA
   pesanan (di 5.000 pesanan: report 343–470 ms, mayoritas biaya
   konstruksi formatter). Formatter Intl aman dipakai berulang
   (tidak menyimpan state antar-format). */
var FMT_TODAY_ID = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
});
var FMT_JAKARTA_KEY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
});
var FMT_JAKARTA_LONG = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric'
});
var FMT_JAKARTA_HOUR = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta', hour: 'numeric', hour12: false
});
var FMT_JAKARTA_PARTS = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric'
});
var FMT_WEEKDAY_ID = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', weekday: 'long'
});
function isValidDateValue(v) {
  return !!(v && !isNaN(new Date(v).getTime()));
}
function todayKeyJakarta(d) {
  try {
    if (!isValidDateValue(d)) return '';
    return FMT_TODAY_ID.format(d);
  } catch (e) { return ''; }
}
/* Besok (zona Asia/Jakarta) — untuk pre-order. Jakarta tanpa DST, jadi
   +24 jam aman. */
function tomorrowKeyJakarta() {
  return todayKeyJakarta(new Date(Date.now() + 24 * 3600 * 1000));
}
/* ---- batas pesan 16:00 WIB (#1) — helper MURNI, bisa dites unit ----
   isAfterCutoff(date) = true bila jam Asia/Jakarta saat itu >= 16:00.
   Pesanan "Hari ini" yang masuk sesudah batas diubah server menjadi
   pre-order Besok (lihat POST /api/order). */
function jakartaHour(d) {
  var h = '';
  FMT_JAKARTA_HOUR.formatToParts(new Date(d)).forEach(function (p) { if (p.type === 'hour') h = p.value; });
  var n = Number(h);
  return n === 24 ? 0 : n; /* tengah malam kadang diformat '24' */
}
function isAfterCutoff(d) { return jakartaHour(d) >= 16; }
function jakartaDateLong(d) {
  try {
    if (!isValidDateValue(d)) return '';
    return FMT_JAKARTA_LONG.format(d);
  } catch (e) { return ''; }
}
/* Tanggal YYYY-MM-DD zona Asia/Jakarta (gelombang 5, statistik kunjungan).
   todayKeyJakarta di atas memakai locale id-ID (DD/MM/YYYY) — tidak cocok
   untuk kunci tanggal, jadi pakai formatToParts en-CA di sini. */
function jakartaDateKey(d) {
  try {
    if (!isValidDateValue(d)) return '';
    var y = '', m = '', day = '';
    FMT_JAKARTA_KEY.formatToParts(d).forEach(function (p) {
      if (p.type === 'year') y = p.value;
      if (p.type === 'month') m = p.value;
      if (p.type === 'day') day = p.value;
    });
    if (!y || !m || !day) return '';
    return y + '-' + m + '-' + day;
  } catch (e) { return ''; }
}
/* R3-05: hitung entri pesanan bertanggal rusak (dicatat + dilaporkan
   di ringkasan, bukan melempar). R3-54: tanggal efektif metrik harian
   = approvedAt bila ada, fallback createdAt. */
function countInvalidOrderDates(orders) {
  var n = 0;
  (orders || []).forEach(function (o) {
    if (o && o.createdAt && !isValidDateValue(o.createdAt)) {
      n++;
      console.error('[nia-ai] R3-05: pesanan ' + (o.id || '?') + ' createdAt invalid dilewati di ringkasan: ' + o.createdAt);
    }
  });
  return n;
}
function effectiveOrderDate(o) { return (o && o.approvedAt) || (o && o.createdAt) || null; }
/* ---- kunjungan toko (data/visits.json, gelombang 5) ----
   Tanpa pelacak pihak ketiga, tanpa cookie: hanya {date, page, ts}.
   Maks 5000 entri, yang lebih tua dari 30 hari dibuang. */
function loadVisits() {
  const v = loadJson(VISITS_FILE, []);
  return Array.isArray(v) ? v : [];
}
function saveVisits(v) { saveJson(VISITS_FILE, v); }

/* ---- pelanggan per nomor WA (dari riwayat pesanan) ----
   B8: HANYA pesanan yang DISETUJUI (POINT_STATUSES) yang dihitung —
   pesanan 'perlu-persetujuan' (dan 'ditolak') tidak masuk totalBox /
   totalBelanja / reward / best-seller. */
function customersFromOrders(orders) {
  const map = {};
  orders.forEach(function (o) {
    if (POINT_STATUSES.indexOf(o.status) === -1) return;
    const wa = normalizeWaNumber(o.waNumber);
    if (!wa) return;
    const c = map[wa] || { waNumber: wa, nama: o.nama, totalBox: 0, totalBelanja: 0, orderCount: 0, lastOrderAt: null };
    c.totalBox += o.totalQty || 0;
    c.totalBelanja += o.total || 0;
    c.orderCount += 1;
    /* D-4 (ronde 5): tanggal rusak (tulis file langsung, lolos restore)
       jangan jadi lastOrderAt mentah — pesanan bertanggal rusak tetap
       dihitung di skippedInvalidDates ringkasan, bukan hilang diam-diam
       tanpa jejak, tapi tidak boleh tampil sebagai tanggal di customers. */
    if (o.createdAt && isValidDateValue(o.createdAt) && (!c.lastOrderAt || o.createdAt > c.lastOrderAt)) { c.lastOrderAt = o.createdAt; c.nama = o.nama; }
    map[wa] = c;
  });
  return Object.keys(map).map(function (k) { return map[k]; });
}

/* ---- akun pelanggan + poin (data/accounts.json) ----
   Poin TIDAK disimpan sebagai angka (bisa basi) — dihitung dari pesanan
   setiap kali dibaca: 1 poin per Rp10.000 dari total pesanan yang
   DITERIMA (status diterima/diproses/packing/siap-diambil/siap-diantar;
   poin masuk saat pesanan disetujui, bukan saat masih menunggu
   persetujuan dan bukan saat ditolak). totalBoxes = jumlah box dari
   pesanan yang sama. Penukaran poin dicatat di
   data/points-redemptions.json dan mengurangi saldo hasil hitungan. */
const POINT_STATUSES = ['diterima', 'diproses', 'packing', 'siap-diambil', 'siap-diantar'];
function loadAccounts() {
  const a = loadJson(ACCOUNTS_FILE, []);
  return Array.isArray(a) ? a : [];
}
function saveAccounts(a) { saveJson(ACCOUNTS_FILE, a); }
function findAccount(wa) {
  const norm = normalizeWaNumber(wa);
  return loadAccounts().find(function (a) { return normalizeWaNumber(a.wa) === norm; }) || null;
}
function loadRedemptions() {
  const r = loadJson(REDEMPTIONS_FILE, []);
  if (!Array.isArray(r)) return [];
  /* 6B-03 (pertahanan berlapis, pola yang sama seperti loadVouchers
     untuk active/voided): string "false"/"true" dari file lama/restore
     dinormalisasi jadi boolean di memori — "false" TIDAK BOLEH dibaca
     truthy, kalau tidak penukaran sah diabaikan dan poin bisa
     ditukar dua kali. Angka/bentuk lain selain true/"true" = tidak void. */
  r.forEach(function (x) {
    if (x && typeof x === 'object') {
      x.void = x.void === true ||
        (typeof x.void === 'string' && x.void.trim().toLowerCase() === 'true');
    }
  });
  return r;
}
function saveRedemptions(r) { saveJson(REDEMPTIONS_FILE, r); }
function redeemedPoints(wa) {
  const norm = normalizeWaNumber(wa);
  let total = 0;
  loadRedemptions().forEach(function (r) {
    /* R2-08: penukaran yang di-void (pesanan penghasil poin ditolak)
       tidak lagi mengurangi saldo — poinnya memang sudah hilang
       bersama pesanan yang ditolak itu.
       6B-03: HANYA void === true yang dihormati — string "false" dan
       angka 1 itu truthy di JS dan akan membuat penukaran sah
       diabaikan (double-spend poin). */
    if (r.void === true) return;
    /* B4-A4 (pertahanan berlapis; restore sudah menolak points < 0):
       penukaran ber-poin negatif/bukan-angka di file lama diabaikan —
       points negatif membuat member 0 poin jadi Gold. */
    if (normalizeWaNumber(r.wa) === norm) total += (Number.isInteger(r.points) && r.points > 0) ? r.points : 0;
  });
  return total;
}
/* Poin kotor + total box dari pesanan yang diterima (sebelum penukaran). */
function earnedStats(wa, orders) {
  const norm = normalizeWaNumber(wa);
  let points = 0, totalBoxes = 0;
  (orders || []).forEach(function (o) {
    if (normalizeWaNumber(o.waNumber) !== norm) return;
    if (POINT_STATUSES.indexOf(o.status) === -1) return;
    /* B9: poin dari subtotal barang, bukan total (yang termasuk ongkir). */
    points += Math.floor(((o.subtotal !== undefined && o.subtotal !== null ? o.subtotal : o.total) || 0) / 10000);
    totalBoxes += o.totalQty || 0;
  });
  return { points: points, totalBoxes: totalBoxes };
}
/* Saldo poin yang bisa dipakai (perolehan − yang sudah ditukar). */
function accountPoints(wa, orders) {
  const s = earnedStats(wa, orders);
  return { points: Math.max(0, s.points - redeemedPoints(wa)), totalBoxes: s.totalBoxes };
}

/* D2-B1 (ronde 6): agregasi poin SEKALI JALAN untuk GET /api/customers.
   Semantik IDENTIK dengan accountPoints/findAccount/redeemedPoints per
   pelanggan, hanya tanpa pengulangan: accounts.json + redemptions.json
   dibaca SEKALI, pesanan dipindai SEKALI (bukan per pelanggan × seluruh
   pesanan). accountsByWa menyimpan akun PERTAMA per WA (seperti
   findAccount); redeemedByWa memakai aturan yang sama persis
   (r.void === true dilewati; hanya points integer > 0 dihitung). */
function batchAccountPoints(orders) {
  var accountsByWa = {};
  loadAccounts().forEach(function (a) {
    var norm = normalizeWaNumber(a.wa);
    if (norm && !accountsByWa[norm]) accountsByWa[norm] = a;
  });
  var redeemedByWa = {};
  loadRedemptions().forEach(function (r) {
    if (r.void === true) return;
    var norm = normalizeWaNumber(r.wa);
    var pts = (Number.isInteger(r.points) && r.points > 0) ? r.points : 0;
    redeemedByWa[norm] = (redeemedByWa[norm] || 0) + pts;
  });
  var earnedByWa = {};
  (orders || []).forEach(function (o) {
    if (POINT_STATUSES.indexOf(o.status) === -1) return;
    var norm = normalizeWaNumber(o.waNumber);
    if (!norm) return;
    var e = earnedByWa[norm] || { points: 0, totalBoxes: 0 };
    e.points += Math.floor(((o.subtotal !== undefined && o.subtotal !== null ? o.subtotal : o.total) || 0) / 10000);
    e.totalBoxes += o.totalQty || 0;
    earnedByWa[norm] = e;
  });
  return { accountsByWa: accountsByWa, redeemedByWa: redeemedByWa, earnedByWa: earnedByWa };
}

/* ---- member tier (Gelombang B) ----
   Bronze 0–19 poin (diskon 0%), Silver 20–49 poin (diskon 5%),
   Gold 50+ poin (diskon 10%). pointsToNextTier = poin yang masih
   kurang ke tier berikutnya, null kalau sudah Gold (tier tertinggi). */
function tierFor(points) {
  const p = Math.max(0, Math.floor(Number(points)) || 0);
  if (p >= 50) return { tier: 'Gold', discountPct: 10, pointsToNextTier: null };
  if (p >= 20) return { tier: 'Silver', discountPct: 5, pointsToNextTier: 50 - p };
  return { tier: 'Bronze', discountPct: 0, pointsToNextTier: 20 - p };
}

/* ---- akun member email + password + sesi (Gelombang C) ----
   Password TIDAK PERNAH disimpan mentah: hash scrypt (node:crypto,
   salt acak 16 byte per akun) di field passwordHash akun. Hash tidak
   pernah dikirim ke client (lihat publicAccount — hanya field publik).
   Sesi: token acak 32 byte (hex), disimpan server-side di
   data/sessions.json, berlaku 30 hari. Token hanya lewat header
   Authorization: Bearer — tidak pernah lewat URL. */
function normalizeEmail(v) { return String(v || '').trim().toLowerCase(); }
function validEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim());
}
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 64);
  return { algo: 'scrypt', salt: salt.toString('hex'), hash: hash.toString('hex') };
}
function verifyPassword(pw, stored) {
  if (!stored || stored.algo !== 'scrypt' || !stored.salt || !stored.hash) return false;
  try {
    const hash = crypto.scryptSync(String(pw), Buffer.from(stored.salt, 'hex'), 64);
    const expected = Buffer.from(stored.hash, 'hex');
    if (hash.length !== expected.length) return false;
    return crypto.timingSafeEqual(hash, expected);
  } catch (e) { return false; }
}
function findAccountByEmail(email) {
  const lower = normalizeEmail(email);
  if (!lower) return null;
  return loadAccounts().find(function (a) {
    return a.email && normalizeEmail(a.email) === lower;
  }) || null;
}
function loadSessions() {
  const s = loadJson(SESSIONS_FILE, []);
  return Array.isArray(s) ? s : [];
}
function saveSessions(s) { saveJson(SESSIONS_FILE, s); }
/* Buang sesi kedaluwarsa setiap kali sesi dibaca/dibuat. */
function pruneSessions() {
  const now = Date.now();
  const kept = loadSessions().filter(function (x) {
    return x && x.token && new Date(x.expiresAt).getTime() > now;
  });
  saveSessions(kept);
  return kept;
}
function createSession(email) {
  const sessions = pruneSessions();
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions.push({
    token: token, email: normalizeEmail(email),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SESSION_TTL_MS).toISOString()
  });
  saveSessions(sessions);
  return token;
}
function deleteSession(token) {
  if (!token) return;
  saveSessions(loadSessions().filter(function (x) { return x.token !== token; }));
}
/* R2-04: matikan SEMUA sesi member untuk email-email ini, kecuali
   token yang dikecualikan (token baru hasil ganti password). Dipakai
   saat ganti password/email — sesi curian tidak selamat dari ganti
   password, seperti ganti PIN dashboard (invalidateDashboardSessions). */
function deleteMemberSessionsForEmails(emails, exceptToken) {
  const norms = (emails || []).map(function (e) { return normalizeEmail(e); })
    .filter(function (e) { return !!e; });
  if (!norms.length) return;
  saveSessions(loadSessions().filter(function (x) {
    return !(x && norms.indexOf(normalizeEmail(x.email)) !== -1 && x.token !== exceptToken);
  }));
}
/* Akun dari header Authorization: Bearer <token>. Token kedaluwarsa
   langsung dihapus dan dianggap tidak valid (401). */
function sessionAccountFromReq(req) {
  const h = req.headers && req.headers.authorization;
  if (!h) return null;
  const m = /^Bearer\s+([A-Za-z0-9]+)$/.exec(String(h).trim());
  if (!m) return null;
  const token = m[1];
  const sessions = loadSessions();
  const sess = sessions.find(function (x) { return x.token === token; });
  if (!sess) return null;
  if (new Date(sess.expiresAt).getTime() <= Date.now()) {
    deleteSession(token);
    return null;
  }
  const acct = findAccountByEmail(sess.email);
  if (!acct) return null;
  return { session: sess, account: acct };
}
/* Poin akun email: HANYA pesanan yang accountEmail-nya cocok.
   R2-02: cabang lama "pesanan tamu belum diklaim ikut dihitung bila
   WA-nya sama" DIHAPUS — cabang itu memberi poin korban ke siapa pun
   yang mendaftarkan WA korban (klaim 0 tapi poin tetap masuk).
   Pesanan tamu masuk hitungan HANYA setelah diklaim (claimGuestOrders
   — dengan cek nama). Akun WA saja (tanpa email) tetap memakai
   accountPoints (hitung per WA), lihat publicAccount. */
function accountPointsForEmail(email, orders) {
  const lower = normalizeEmail(email);
  const acct = findAccountByEmail(lower);
  if (!acct) return { points: 0, totalBoxes: 0 };
  let points = 0, totalBoxes = 0;
  (orders || []).forEach(function (o) {
    const byEmail = o.accountEmail && normalizeEmail(o.accountEmail) === lower;
    if (!byEmail) return;
    if (POINT_STATUSES.indexOf(o.status) === -1) return;
    /* B9: poin dari subtotal barang, bukan total (yang termasuk ongkir). */
    points += Math.floor(((o.subtotal !== undefined && o.subtotal !== null ? o.subtotal : o.total) || 0) / 10000);
    totalBoxes += o.totalQty || 0;
  });
  return { points: Math.max(0, points - redeemedPoints(acct.wa)), totalBoxes: totalBoxes };
}
/* Bentuk akun yang BOLEH dikirim ke client: tanpa passwordHash. */
function publicAccount(acct, orders) {
  const ap = acct.email ? accountPointsForEmail(acct.email, orders) : accountPoints(acct.wa, orders);
  const t = tierFor(ap.points);
  return {
    name: acct.name, wa: normalizeWaNumber(acct.wa), email: acct.email || null,
    points: ap.points, totalBoxes: ap.totalBoxes,
    tier: t.tier, discountPct: t.discountPct, tierDiscountPct: t.discountPct,
    pointsToNextTier: t.pointsToNextTier
  };
}
/* R2-02: normalisasi nama untuk pencocokan klaim — lowercase,
   trim, spasi ganda (dan spasi di ujung) jadi satu spasi. */
function normalizeName(v) {
  return String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}
/* R2-02: sensor nomor WA untuk log — hanya 2 digit awal + 4 digit
   akhir yang tampil, mis. 085711112222 -> "08xx-xxx-2222". Nomor
   lengkap TIDAK PERNAH ditulis ke Jejak Agen. */
function maskWaForLog(wa) {
  const d = normalizeWaNumber(wa);
  const local = d.indexOf('62') === 0 ? '0' + d.slice(2) : d;
  if (local.length < 6) return 'xx-xxx-' + local.slice(-4);
  return local.slice(0, 2) + 'xx-xxx-' + local.slice(-4);
}
/* R3-48: sensor email untuk Jejak Agen — hanya huruf pertama +
   '@…' yang tampil, mis. citra@contoh.test -> 'c@…'. Email lengkap
   TIDAK PERNAH ditulis ke log (log ikut terunduh di backup). */
function maskEmailForLog(email) {
  var e = normalizeEmail(email);
  if (!e) return '?@…';
  return e.charAt(0) + '@…';
}
/* Klaim pesanan tamu: semua pesanan (WA ternormalisasi sama, belum
   terikat akun mana pun) ditandai accountEmail. Sekali saja — pesanan
   yang sudah bertanda tidak disentuh lagi.
   R2-02: bila expectedName diisi, klaim HANYA bila nama akun
   (dinormalisasi) SAMA dengan senderName pesanan tamu itu; pesanan
   yang namanya beda TIDAK diklaim (tetap tamu) dan dicatat di Jejak
   Agen. SEMUA jalur pemanggil mengisi expectedName (register, login,
   set-password bertoken maupun tanpa token) — password/sesi saja
   TIDAK cukup, karena penyerang bisa mendaftarkan WA korban dengan
   password buatannya sendiri lalu login dan mengklaim lewat jalur
   login bila jalur itu tidak dicek nama.
   CATATAN JUJUR: ini pertahanan berlapis, BUKAN penutup total —
   penyerang yang tahu nama korban tetap bisa mengklaim. Pencegahan
   penuh butuh verifikasi kepemilikan WA (OTP WA) yang tidak tersedia
   gratis; sampai ada OTP, nama + WA adalah bukti terbaik yang ada. */
function claimGuestOrders(email, wa, expectedName) {
  const orders = loadOrders();
  const norm = normalizeWaNumber(wa);
  const wantName = (expectedName === undefined || expectedName === null)
    ? null : normalizeName(expectedName);
  let changed = 0, skipped = 0;
  orders.forEach(function (o) {
    if (!o.accountEmail && normalizeWaNumber(o.waNumber) === norm) {
      if (wantName !== null && normalizeName(o.senderName || o.nama || '') !== wantName) {
        skipped++;
        return;
      }
      o.accountEmail = normalizeEmail(email);
      changed++;
    }
  });
  if (changed) saveJson(ORDERS_FILE, orders);
  if (wantName !== null && (changed || skipped)) {
    if (changed) {
      logAgent('klaim', 'Klaim pesanan tamu: ' + changed + ' pesanan WA ' +
        maskWaForLog(wa) + ' diikat ke akun ' + maskEmailForLog(email) + '.', 'info');
    }
    if (skipped) {
      logAgent('klaim', 'Klaim pesanan tamu DITOLAK (R2-02): ' + skipped +
        ' pesanan WA ' + maskWaForLog(wa) +
        ' tidak diklaim — nama pemesan tidak cocok dengan nama akun.', 'info');
    }
  }
  return changed;
}
/* Login salah beruntun: 5x gagal untuk satu email -> tolak 5 menit.
   R2-31: dihitung di FILE data/login-attempts.json (bukan memori),
   supaya lockout selamat dari restart server. Entri kedaluwarsa
   dibersihkan saat load. */
function loadLoginAttempts() {
  const a = loadJson(LOGIN_ATTEMPTS_FILE, {});
  const out = {};
  const now = Date.now();
  Object.keys(a || {}).forEach(function (k) {
    const e = a[k];
    if (!e || typeof e !== 'object') return;
    if (e.lockedUntil && Number(e.lockedUntil) <= now) return; // kedaluwarsa
    out[k] = { count: Math.max(0, Math.floor(Number(e.count)) || 0),
      lockedUntil: Number(e.lockedUntil) || 0 };
  });
  return out;
}
function saveLoginAttempts(a) { saveJson(LOGIN_ATTEMPTS_FILE, a); }
/* BH6-A (A-5): map ini hanya dipakai doResetDemo untuk mengosongkan
   file; semua cek/catat lockout di bawah MEMBACA ULANG file segar
   tiap kali (bukan map boot) dan menulis di bawah kunci
   .counters-lock — supaya proses lain yang mengunci/mencatat tidak
   lagi buta dan tidak lagi tertimpa save dari map basi. */
const loginAttempts = loadLoginAttempts();
function loginLocked(email) {
  const e = loadLoginAttempts()[normalizeEmail(email)];
  return !!(e && e.lockedUntil && e.lockedUntil > Date.now());
}
function recordLoginFailure(email) {
  const key = normalizeEmail(email);
  /* R3-40: hanya email TERDAFTAR yang dicatat — 100 email acak tidak
     boleh menumbuhkan file 100 entri. Pengecualian: kunci 'dashboard'
     (bukan email) untuk lockout PIN dashboard (B5) dan kunci 'setup'
     (bukan email) untuk lockout kode setup PIN (A9). */
  if (key !== 'dashboard' && key !== 'setup' && !findAccountByEmail(key)) return;
  var locked = tryLockCountersSync();
  try {
    /* Baca-ulang file SEGAR di dalam kunci (loadLoginAttempts sudah
       membuang entri kedaluwarsa) — jangan simpan map memori basi. */
    var fresh = loadLoginAttempts();
    const e = fresh[key] || { count: 0, lockedUntil: 0 };
    if (e.lockedUntil && e.lockedUntil <= Date.now()) { e.count = 0; e.lockedUntil = 0; }
    e.count += 1;
    if (e.count >= 5) { e.lockedUntil = Date.now() + 5 * 60 * 1000; e.count = 0; }
    fresh[key] = e;
    saveLoginAttempts(fresh);
  } finally {
    if (locked) releaseCountersLock();
  }
}
function clearLoginFailures(email) {
  var locked = tryLockCountersSync();
  try {
    var fresh = loadLoginAttempts();
    delete fresh[normalizeEmail(email)];
    saveLoginAttempts(fresh);
  } finally {
    if (locked) releaseCountersLock();
  }
}
/* A9 (ronde 4): oracle kode setup PIN — benar/salah terbaca dari
   respons TANPA batas percobaan. Pola yang SAMA seperti lockout login
   dashboard (5x gagal -> tolak 5 menit, di file login-attempts.json,
   selamat dari restart; reset demo menghapusnya seperti lockout lain).
   GET yang terkunci menjawab 200 + setupAllowed:false — sama persis
   seperti kode salah — supaya dashboard tetap jalan dan oracle
   tertutup; POST yang terkunci menjawab 429 seperti login. Kode yang
   BENAR menghapus hitungan gagal (pemilik tidak terkunci oleh
   salah-ketiknya sendiri); kode kosong tidak pernah dihitung. */
function setupLocked() { return loginLocked('setup'); }
function recordSetupFailure() { recordLoginFailure('setup'); }
function clearSetupFailures() { clearLoginFailures('setup'); }
/* Nilai setupAllowed dengan efek samping rate limit: terkunci -> false
   (tanpa membocorkan); kode benar -> true + bersihkan gagal; kode
   salah non-kosong -> false + catat gagal; kode kosong -> false. */
function setupAllowedChecked(code) {
  if (setupLocked()) return false;
  if (!code) return false;
  if (verifySetupCode(code)) { clearSetupFailures(); return isSetupAllowed(code); }
  recordSetupFailure();
  return false;
}

/* ---- langganan mingguan (data/subscriptions.json) ---- */
const SUB_DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
function loadSubscriptions() {
  const s = loadJson(SUBSCRIPTIONS_FILE, []);
  if (!Array.isArray(s)) return [];
  /* B4-A5 (pertahanan berlapis; restore + billing sudah menolak qty di
     luar 1–100): langganan ber-qty tidak valid / kue tak dikenal
     dibuang saat load — kriteria yang sama dengan guard billing. */
  return s.filter(function (x) {
    return x && typeof x === 'object' && !!MENU[x.itemId] &&
      Number.isInteger(x.qty) && x.qty >= 1 && x.qty <= 100;
  });
}
function saveSubscriptions(s) { saveJson(SUBSCRIPTIONS_FILE, s); }

/* ---- "sering dibeli bersama" (BUKAN best seller) ----
   Hitung co-occurrence: dari semua pesanan (tanpa yang ditolak) yang
   berisi itemId, kue lain apa saja yang muncul dalam pesanan YANG SAMA,
   diurutkan dari yang paling sering. Tanpa riwayat pesanan -> kosong. */
function relatedItems(orders, itemId) {
  if (!MENU[itemId]) return [];
  const counts = {};
  orders.forEach(function (o) {
    /* R2-25 (terakhir dari 6 tempat laporan — 5 lainnya sudah memakai
       POINT_STATUSES): "sering dibeli bersama" hanya dari pesanan yang
       DISETUJUI, bukan semua pesanan kecuali yang ditolak. */
    if (POINT_STATUSES.indexOf(o.status) === -1) return;
    const ids = (o.items || []).map(function (it) { return it.id; });
    if (ids.indexOf(itemId) === -1) return;
    ids.forEach(function (id) { if (id !== itemId) counts[id] = (counts[id] || 0) + 1; });
  });
  return Object.keys(counts).map(function (id) {
    return { id: id, name: MENU[id].name, price: priceOf(id), count: counts[id] };
  }).sort(function (a, b) { return b.count - a.count; });
}
function soldTodayByItem(orders) {
  const today = todayKeyJakarta(new Date());
  const sold = {};
  orders.forEach(function (o) {
    /* B8 (konsistensi): "terjual hari ini" hanya dari pesanan disetujui. */
    if (POINT_STATUSES.indexOf(o.status) === -1) return;
    /* R3-54: pakai approvedAt bila ada, fallback createdAt; tanggal
       invalid (R3-05) -> todayKeyJakarta '' -> tidak cocok -> dilewati. */
    if (todayKeyJakarta(new Date(effectiveOrderDate(o))) !== today) return;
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

/* ---- Ringkasan harian (fitur lomba 5) — fungsi murni, aturan saja ----
   Kemarin = tanggal kalender kemarin (Asia/Jakarta); hanya pesanan yang
   DISETUJUI (status diterima ke atas: diterima/diproses/packing/
   siap-diambil/siap-diantar) yang dihitung pemasukan/jumlahnya. */
function buildDailySummary(orders, stock) {
  const now = new Date();
  const date = todayKeyJakarta(now);
  const yesterdayDate = todayKeyJakarta(new Date(Date.now() - 24 * 3600 * 1000));
  const yesterdayLong = jakartaDateLong(new Date(Date.now() - 24 * 3600 * 1000));
  const todayLong = jakartaDateLong(now);
  /* R3-54: metrik harian memakai approvedAt bila ada, fallback
     createdAt. R3-05: tanggal invalid -> '' -> tidak cocok -> dilewati,
     bukan 500. */
  const yOrders = (orders || []).filter(function (o) {
    return POINT_STATUSES.indexOf(o.status) !== -1 && todayKeyJakarta(new Date(effectiveOrderDate(o))) === yesterdayDate;
  });
  const ordersYesterday = yOrders.length;
  const incomeYesterday = yOrders.reduce(function (s, o) { return s + (o.total || 0); }, 0);
  const sold = {};
  yOrders.forEach(function (o) {
    (o.items || []).forEach(function (it) { sold[it.id] = (sold[it.id] || 0) + it.qty; });
  });
  let bestId = null, bestQty = 0;
  Object.keys(MENU).forEach(function (id) {
    if ((sold[id] || 0) > bestQty) { bestId = id; bestQty = sold[id]; }
  });
  const bestSellerYesterday = bestId ? { id: bestId, name: MENU[bestId].name, qty: bestQty } : null;
  const productionToday = productionSuggestions(orders || [], stock)
    .filter(function (p) { return p.suggest > 0; })
    .map(function (p) { return { id: p.id, name: p.name, suggest: p.suggest }; });
  const lowStock = Object.keys(MENU)
    .filter(function (id) { return stock[id] <= 5; })
    .map(function (id) { return { id: id, name: MENU[id].name, stock: stock[id] }; });
  const lines = [];
  if (ordersYesterday === 0) {
    lines.push('Kemarin (' + yesterdayLong + ') belum ada pesanan.');
  } else {
    lines.push('Kemarin (' + yesterdayLong + ') ada ' + ordersYesterday +
      ' pesanan diterima dengan pemasukan ' + fmt(incomeYesterday) + '.');
  }
  if (bestSellerYesterday) {
    lines.push('Kue terlaris kemarin: ' + bestSellerYesterday.name +
      ' (' + bestSellerYesterday.qty + ' box).');
  }
  if (productionToday.length) {
    lines.push('Saran produksi hari ini (' + todayLong + '): ' +
      productionToday.map(function (p) { return p.name + ' ' + p.suggest + ' box'; }).join(', ') + '.');
  } else {
    lines.push('Hari ini (' + todayLong + ') tidak ada saran produksi tambahan.');
  }
  if (lowStock.length) {
    lines.push('Stok yang perlu direstok: ' +
      lowStock.map(function (x) { return x.name + ' tinggal ' + x.stock + ' box'; }).join(', ') + '.');
  } else {
    lines.push('Semua stok masih aman (di atas 5 box).');
  }
  return {
    date: date, yesterdayDate: yesterdayDate,
    skippedInvalidDates: countInvalidOrderDates(orders),
    text: 'Ringkasan ' + todayLong + '. ' + lines.join(' '),
    lines: lines,
    stats: { ordersYesterday: ordersYesterday, incomeYesterday: incomeYesterday,
      bestSellerYesterday: bestSellerYesterday, productionToday: productionToday, lowStock: lowStock }
  };
}

/* ---- Rekap mingguan ke WA (saran 3, 2026-11-30): rules only ----
   Periode = 7 hari terakhir yang berakhir KEMARIN (zona Asia/Jakarta).
   Hanya pesanan yang DITERIMA (POINT_STATUSES) yang dihitung — yang
   ditolak tidak masuk pemasukan maupun hitungan pesanan. Pelanggan baru
   = akun member yang dibuat dalam periode yang sama. Minggu tanpa
   pesanan menghasilkan teks jujur, bukan angka karangan.
   Kunci minggu (ISO week dari hari terakhir periode) dipakai untuk
   menandai rekap minggu ini sudah dikirim. */
function jakartaParts(d) {
  var p = {};
  FMT_JAKARTA_PARTS.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
  return p;
}
function isoWeekKey(d) {
  var parts = jakartaDateKey(d).split('-');
  var dt = new Date(Date.UTC(+parts[0], +parts[1] - 1, +parts[2]));
  var day = (dt.getUTCDay() + 6) % 7; /* Senin = 0 */
  dt.setUTCDate(dt.getUTCDate() - day + 3); /* Kamis minggu ini */
  var firstThu = new Date(Date.UTC(dt.getUTCFullYear(), 0, 4));
  var fday = (firstThu.getUTCDay() + 6) % 7;
  firstThu.setUTCDate(firstThu.getUTCDate() - fday + 3);
  var week = 1 + Math.round((dt - firstThu) / (7 * 24 * 3600 * 1000));
  return dt.getUTCFullYear() + '-W' + String(week).padStart(2, '0');
}
/* R2-39: penanda rekap terkirim disimpan sebagai RIWAYAT per minggu:
   {weekKey: {sentAt, period}} — minggu yang sudah terkirim tidak bisa
   ditandai lagi (409). Format lama satu-objek {weekKey, sentAt, period}
   dimigrasi otomatis ke format riwayat saat dibaca. */
function loadWeeklySent() {
  var s = loadJson(WEEKLY_SENT_FILE, {});
  if (!s || typeof s !== 'object' || Array.isArray(s)) return {};
  if (typeof s.weekKey === 'string' && s.weekKey) {
    var migrated = {};
    migrated[s.weekKey] = { sentAt: s.sentAt || null, period: s.period || null };
    return migrated;
  }
  return s;
}
function saveWeeklySent(s) { saveJson(WEEKLY_SENT_FILE, s); }
/* Selidikan (14): periode dihitung dari SATU acuan waktu (nowMs).
   Tanpa ini, GET dan POST /sent yang dipisah tengah malam WIB bisa
   memakai weekKey berbeda (flip) — rekap yang dikirim minggu W malah
   ditandai terkirim untuk minggu W+1. */
function buildWeeklySummary(orders, stock, accounts, nowMs) {
  var endDate = new Date((nowMs || Date.now()) - 24 * 3600 * 1000); /* kemarin */
  var startDate = new Date(endDate.getTime() - 6 * 24 * 3600 * 1000);
  var startKey = jakartaDateKey(startDate);
  var endKey = jakartaDateKey(endDate);
  var weekKey = isoWeekKey(endDate);
  var sp = jakartaParts(startDate), ep = jakartaParts(endDate);
  var periodLabel = (sp.month === ep.month && sp.year === ep.year)
    ? sp.day + '–' + ep.day + ' ' + ep.month + ' ' + ep.year
    : sp.day + ' ' + sp.month + ' ' + sp.year + ' – ' + ep.day + ' ' + ep.month + ' ' + ep.year;
  var inWeek = function (ts) {
    if (!ts) return false;
    /* R3-05: tanggal invalid -> jakartaDateKey '' -> di luar rentang
       -> dilewati, bukan melempar. */
    var k = jakartaDateKey(new Date(ts));
    if (!k) return false;
    return k >= startKey && k <= endKey;
  };
  var wOrders = (orders || []).filter(function (o) {
    return POINT_STATUSES.indexOf(o.status) !== -1 && inWeek(o.createdAt);
  });
  var income = wOrders.reduce(function (s, o) { return s + (o.total || 0); }, 0);
  var sold = {};
  wOrders.forEach(function (o) {
    (o.items || []).forEach(function (it) { sold[it.id] = (sold[it.id] || 0) + it.qty; });
  });
  var bestId = null, bestQty = 0;
  Object.keys(MENU).forEach(function (id) {
    if ((sold[id] || 0) > bestQty) { bestId = id; bestQty = sold[id]; }
  });
  var bestSeller = bestId ? { id: bestId, name: MENU[bestId].name, qty: bestQty } : null;
  var newCustomers = (accounts || []).filter(function (a) { return inWeek(a.createdAt); }).length;
  var lowStock = Object.keys(MENU)
    .filter(function (id) { return stock[id] <= 5; })
    .map(function (id) { return { id: id, name: MENU[id].name, stock: stock[id] }; });
  var sent = loadWeeklySent();
  var sentRec = sent[weekKey] || null;
  var sentThisWeek = !!sentRec;
  var lines = [];
  lines.push('Rekap Mingguan Kedai Kue Nia');
  lines.push('Periode: ' + periodLabel);
  lines.push('');
  if (wOrders.length === 0) {
    lines.push('Belum ada pesanan minggu ini.');
  } else {
    lines.push('Pesanan diterima: ' + wOrders.length);
    lines.push('Pemasukan: ' + fmt(income));
    if (bestSeller) lines.push('Kue terlaris: ' + bestSeller.name + ' (' + bestSeller.qty + ' box)');
  }
  /* R2-38: baris pelanggan baru tampil SELALU (di luar cabang
     0-pesanan) — sebelumnya hilang bila minggu itu 0 pesanan. */
  lines.push('Pelanggan baru: ' + newCustomers);
  if (lowStock.length) {
    lines.push('Stok menipis: ' + lowStock.map(function (x) { return x.name + ' (' + x.stock + ' box)'; }).join(', '));
  } else {
    lines.push('Semua stok masih aman (di atas 5 box).');
  }
  lines.push('');
  lines.push('Dibuat otomatis oleh Nia AI — Kedai Kue Nia, Sukadana.');
  return {
    weekKey: weekKey,
    period: { start: startKey, end: endKey, label: periodLabel },
    sent: sentThisWeek,
    sentAt: sentThisWeek ? (sentRec.sentAt || null) : null,
    skippedInvalidDates: countInvalidOrderDates(orders),
    stats: { orders: wOrders.length, income: income, bestSeller: bestSeller,
      newCustomers: newCustomers, lowStock: lowStock },
    text: lines.join('\n')
  };
}

/* R2-24: satu bukti transfer hanya boleh membayar SATU pesanan.
   Hash SHA-256 bukti dicatat di pesanan (field proofHash); hash yang
   sama pada pesanan LAIN yang belum ditolak ditolak 400. Pesanan lama
   tanpa proofHash tetap tercakup: hash file buktinya dihitung ulang
   dari isi file. Pesanan yang DITOLAK membebaskan buktinya — bukti
   itu boleh dipakai lagi. */
function proofHashInUse(hash) {
  try {
    const orders = loadOrders();
    for (let i = 0; i < orders.length; i++) {
      const o = orders[i];
      if (!o || o.status === 'ditolak') continue;
      if (o.proofHash && o.proofHash === hash) return true;
      if (!o.proofHash && o.proofUrl) {
        try {
          const fname = String(o.proofUrl).split('/').pop();
          if (!/^[A-Za-z0-9\-]+\.(jpg|png|webp)$/.test(fname)) continue;
          const f = path.join(PROOFS_DIR, fname);
          if (fs.existsSync(f)) {
            const h = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
            if (h === hash) return true;
          }
        } catch (e) { /* abaikan — file bukti hilang/rusak */ }
      }
    }
  } catch (e) { /* abaikan — gagal baca pesanan, jangan blokir order */ }
  return false;
}
/* ---- foto bukti transfer (data URL -> file di data/proofs/) ---- */
function parseProof(dataUrl, opts) {
  if (typeof dataUrl !== 'string') return { error: 'Foto bukti tidak valid.' };
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!m) return { error: 'Foto bukti harus JPG, PNG, atau WebP.' };
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch (e) { return { error: 'Foto bukti tidak valid.' }; }
  if (!buf.length) return { error: 'Foto bukti tidak valid.' };
  if (buf.length > MAX_PROOF_BYTES) return { error: 'Foto bukti terlalu besar (maks 5 MB).' };
  const kind = PROOF_MIME[m[1]] === 'jpg' ? 'jpeg' : PROOF_MIME[m[1]];
  if (!isImageBuffer(buf, kind)) return { error: 'Foto bukti bukan gambar yang valid.' };
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  /* Gelombang 2 (#1): replay idempotency vs dedup bukti — bila kunci
     idempotency cocok dengan entri yang sudah ada, ini hampir pasti
     replay percobaan yang sama; lewati cek dedup di sini supaya replay
     tidak ditolak 400 "Foto bukti ini sudah dipakai pesanan lain".
     Cek replay (di dalam lock) berjalan SEBELUM cek dedup ulang di
     dalam lock, jadi replay tetap mengembalikan pesanan asli 201, dan
     bukti yang benar-benar dipakai ulang (kunci baru / tanpa kunci)
     tetap ditolak oleh cek dedup di dalam lock. */
  if (!(opts && opts.skipDedup) && proofHashInUse(hash)) return { error: 'Foto bukti ini sudah dipakai pesanan lain.' };
  return { ext: PROOF_MIME[m[1]], buf: buf, hash: hash };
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
  // Aturan human-in-the-loop (diubah 2026-11-30 atas permintaan pemilik):
  // SEMUA pesanan baru harus disetujui pemilik toko dulu — tidak ada lagi
  // yang otomatis diterima, berapa pun totalnya. Parameter total/qty
  // dipertahankan supaya pemanggil tidak perlu berubah.
  return 'perlu-persetujuan';
}
/* ---- FITUR 8: status pesanan dikontrol pemilik ----
   Tahap: diterima -> diproses -> packing -> siap-diambil / siap-diantar.
   Pemilik bebas menekan tahap mana pun (tidak dipaksa berurutan). */
const ORDER_STATUSES = ['perlu-persetujuan', 'ditolak', 'diterima', 'diproses', 'packing', 'siap-diambil', 'siap-diantar'];
const STAGE_STATUSES = ['diterima', 'diproses', 'packing', 'siap-diambil', 'siap-diantar'];
/* ---- Efek samping PENOLAKAN pesanan — dipakai DUA jalur tolak
   (/api/approve {approve:false} dan /api/orders/:id/status {ditolak}),
   supaya keduanya berperilaku sama. `orders` = array pesanan yang
   SUDAH berisi order berstatus 'ditolak' (status diubah dulu oleh
   pemanggil) — penting untuk R2-08 yang menghitung ulang poin. */
function deductedForRestore(order) {
  var d = order.deducted || {};
  if (Object.keys(d).length) {
    /* A3 (ronde 5, pertahanan berlapis; restore sudah menolak
       deducted di luar 0..qty, tapi file bisa ditulis langsung):
       jepit deducted ke qty yang dipesan — tolak pesanan tidak boleh
       mengembalikan stok lebih dari yang pernah dipotong. */
    var qtyById = {};
    (order.items || []).forEach(function (it) {
      if (MENU[it.id] && it.qty > 0) qtyById[it.id] = (qtyById[it.id] || 0) + it.qty;
    });
    var clamped = {};
    Object.keys(d).forEach(function (id) {
      if (!MENU[id] || qtyById[id] === undefined) return;
      var v = Number.isInteger(d[id]) ? d[id] : 0;
      clamped[id] = Math.max(0, Math.min(v, qtyById[id]));
    });
    return clamped;
  }
  /* R2-17: pesanan LAMA tanpa field `deducted` — turunkan dari `items`
     ({id: qty}), kalau tidak stok yang terpotong hilang permanen. */
  var out = {};
  (order.items || []).forEach(function (it) {
    if (MENU[it.id] && it.qty > 0) out[it.id] = (out[it.id] || 0) + it.qty;
  });
  return out;
}
/* stockCap (opsional, BH7-B-02/B-03): {itemId: stokMaksSesudahPulih} —
   bila diisi, pengembalian stok per item dijepit supaya stok sesudah
   pulih tidak melebihi pagu itu (pagu = stockBefore + deducted untuk
   jalur jurnal, atau SEED + potongan pesanan hidup untuk jalur tanpa
   jurnal). Tanpa pagu, perilaku lama (kembalikan penuh). */
function applyRejectSideEffects(order, orders, stockCap) {
  /* B4: guard idempotensi — tolak yang efek sampingnya sudah diterapkan
     (rejectApplied=true) TIDAK BOLEH mengembalikan stok/poin/voucher
     lagi. Tanpa ini, tolak ulang pesanan yang sama (mis. sesudah crash
     meninggalkan pesanan tetap 'perlu-persetujuan' padahal stok sudah
     kembali) menggandakan stok. Pesanan LAMA (sebelum flag ini ada)
     punya rejectApplied=undefined — diperlakukan seperti sudah
     diterapkan (jangan disentuh heal), HANYA rejectApplied===false
     yang eksplisit berarti "tolak tercatat, efek samping belum".
     BH7-B-08 (pertahanan berlapis): HANYA boolean true yang dihormati
     sebagai "sudah diterapkan" — string "false"/angka 1 (truthy) TIDAK
     BOLEH memblokir; string dinormalisasi dulu (loadOrders sudah
     melakukannya; ini jaring pengaman bila orders tidak lewat sana). */
  if (typeof order.rejectApplied === 'string') {
    order.rejectApplied = order.rejectApplied.trim().toLowerCase() === 'true';
  }
  if (order.rejectApplied === true) return;
  /* Stok kembali (R2-17) + totalQty fallback (item 6 "perlu dicek":
     pesanan lama tanpa totalQty → turunkan dari items). */
  var stock = loadStock();
  var restore = deductedForRestore(order);
  Object.keys(restore).forEach(function (itemId) {
    if (stock[itemId] === undefined) return;
    var add = restore[itemId];
    if (stockCap && typeof stockCap[itemId] === 'number') {
      /* BH7-B-02: jangan tambah melewati pagu — bila stok sudah di
         pagu/lebih (sudah kembali lewat jalur lain/restock), tambah 0. */
      add = Math.max(0, Math.min(add, stockCap[itemId] - stock[itemId]));
    }
    stock[itemId] += add;
  });
  saveJson(STOCK_FILE, stock);
  if (!order.totalQty) {
    order.totalQty = (order.items || []).reduce(function (s, it) { return s + (it.qty || 0); }, 0);
  }
  /* B4: komit penanda SEGERA sesudah stok tersimpan — SEBELUM kerja
     voucher di bawah — supaya jendela "stok sudah kembali tapi penanda
     belum" tinggal selisih dua tulis berurutan. Crash sesudah titik
     ini tidak lagi bisa menggandakan stok (heal melihat flag true dan
     berhenti); yang tersisa hanya risiko kerja voucher terpotong di
     tengah (arah aman: voucher bisa hangus, tidak bisa ganda — dan
     voucher POIN yatim disapu boot, lihat reconcileRedeemJournal). */
  order.rejectApplied = true;
  saveJson(ORDERS_FILE, orders);
  /* Voucher yang dipakai pesanan ini.
     BH7-B-16(a): voucher HANYA di-void bila BENAR-BENAR dikonsumsi
     pesanan ini (discountAmount > 0). Bila diskon tier yang menang
     (E-10 seri, discountAmount 0), voucher TIDAK PERNAH dipakai —
     redemption + voucher tetap hidup, member tidak perlu tukar ulang.
     Poin tetap seperti sekarang: 10 poin itu tetap tertukar pada
     voucher yang masih hidup (bukan "kembali + voucher hidup" —
     itu memberi ganda). Bila voucher memang dikonsumsi, perilaku
     lama dipertahankan (poin kembali, voucher mati). */
  if (order.voucher && order.voucher.code) {
    /* R2-33: voucher biasa — kembalikan pemakaian. Fallback bila
       `discountAmount` hilang (pesanan voucher LAMA): hitung dari
       discountPct x subtotal. HANYA bila field-nya memang hilang
       (undefined/null); nilai 0 yang tercatat berarti diskon tier
       yang menang — voucher memang tidak terpakai, jangan dikurangi. */
    var discAmt = order.voucher.discountAmount;
    if (discAmt === undefined || discAmt === null) {
      discAmt = Math.round(
        ((order.subtotal !== undefined && order.subtotal !== null ? order.subtotal : order.total) || 0) *
        (order.voucher.discountPct || 0) / 100);
    }
    var reds = loadRedemptions();
    var ri = -1;
    for (var i = 0; i < reds.length; i++) {
      /* BH7-B-01: bandingkan kode kanonik — redemption berkode 'satu50'
         harus ketemu pesanan berkode 'SATU50'. */
      if (canonVoucherCode(reds[i].voucherCode) === canonVoucherCode(order.voucher.code) && reds[i].void !== true) { ri = i; break; }
    }
    if (ri !== -1) {
      if (discAmt > 0) {
        /* R2-18 — KEPUTUSAN (didokumentasikan): pesanan PEMAKAI voucher
           POIN ditolak → HAPUS catatan redemption (poin kembali ke
           member) DAN voucher MATI (void). JANGAN kembalikan usedCount
           tanpa menghapus redemption — itu yang membuat voucher hidup
           lagi dan bisa dipakai berulang dari 1x tukar poin. */
        var voidReason = 'Pesanan pemakai voucher ' + order.voucher.code + ' ditolak.';
        reds.splice(ri, 1);
        saveRedemptions(reds);
        voidVoucher(order.voucher.code, voidReason);
      }
      /* BH7-B-16(a): discAmt 0 — voucher tidak dikonsumsi pesanan ini,
         redemption + voucher DIBIARKAN hidup. */
    } else {
      if (discAmt > 0) {
        const vouchers = loadVouchers();
        const v = vouchers.find(function (x) { return canonVoucherCode(x.code) === canonVoucherCode(order.voucher.code); });
        if (v && v.usedCount > 0) { v.usedCount -= 1; saveVouchers(vouchers); }
      }
    }
  }
  /* R2-08: pesanan PENGHASIL poin ditolak → poin yang mendasari
     penukaran ikut hilang, jadi voucher POIN yang belum dipakai dari
     penukaran itu harus MATI (void). Poin bersifat fungible: urutkan
     penukaran dari yang terlama, void penukaran yang kumulatifnya
     melewati perolehan kotor sesudah penolakan. Penukaran yang masih
     didukung poin dari pesanan lain yang disetujui tetap hidup. */
  var wa = normalizeWaNumber(order.waNumber);
  if (wa) {
    var gross = earnedStats(wa, orders).points;
    var allReds = loadRedemptions();
    var waReds = allReds
      .filter(function (r) { return r.void !== true && normalizeWaNumber(r.wa) === wa; })
      .sort(function (a, b) { return new Date(a.createdAt) - new Date(b.createdAt); });
    var cum = 0, changed = false;
    waReds.forEach(function (r) {
      cum += r.points || 0;
      if (cum > gross) {
        r.void = true;
        r.voidReason = 'Pesanan penghasil poin ditolak — poin penukar tidak ada lagi.';
        changed = true;
        voidVoucher(r.voucherCode, r.voidReason);
      }
    });
    if (changed) saveRedemptions(allReds);
  }
}
/* B4: urutan tolak yang aman-crash (dipakai kedua jalur tolak):
   6B-02: jurnal ditulis SEBELUM simpan-pesanan pertama (bukan
   sesudahnya) — jendela lama "simpan-pesanan lalu tulis-jurnal"
   membuat crash di antaranya meninggalkan pesanan 'ditolak' +
   rejectApplied=false TANPA jurnal, dan heal jalur (b) tanpa cap
   bisa mengembalikan stok 2× (terbukti 3/60 ronde, stok hantu +2).
   Urutan baru:
   1) jurnal tolak ditulis dulu (deducted + stockBefore) — crash
      sebelum pesanan tersimpan = jurnal ada tapi status BUKAN
      'ditolak', jadi heal jalur (a) melewatinya (jurnal dibuang) dan
      pesanan tetap bisa ditolak ulang dengan bersih.
   2) status='ditolak' + rejectApplied=false disimpan ke orders.json.
   3) applyRejectSideEffects (kembalikan stok, set rejectApplied=true).
   4) simpan orders lagi + hapus jurnal.
   Dipanggil DI DALAM file lock yang dipegang pemanggil. */
/* BH7-B-02/B-04: pagu stok berjangkar seed — stok maksimum yang boleh
   dihasilkan heal TANPA jurnal yang bisa dipercaya: stok awal (20) +
   potongan yang masih dipegang pesanan HIDUP (bukan 'ditolak') untuk
   kue itu. Asumsi yang dicatat jujur: heal tanpa jurnal tidak bisa
   membedakan "potongan sudah kembali" dari "restock manual" — pagu ini
   memilih arah AMAN (kurang-kembali, bukan lebih-kembali/oversell):
   bila stok sudah di pagu, heal tidak menambah. Restock manual di atas
   seed + pesanan hidup yang membuat stok melewati pagu berarti heal
   (b) menahan pengembalian sampai stok turun di bawah pagu. */
function seedAnchoredStockCap(orders, excludeId) {
  var cap = {};
  Object.keys(SEED_STOCK).forEach(function (id) { cap[id] = SEED_STOCK[id]; });
  (orders || []).forEach(function (o) {
    if (!o || o.status === 'ditolak') return;
    if (excludeId && o.id === excludeId) return;
    var d = deductedForRestore(o);
    Object.keys(d).forEach(function (id) {
      if (cap[id] !== undefined) cap[id] += d[id] || 0;
    });
  });
  return cap;
}
/* BH7-B-02 (perluasan ke commitReject — tertangkap tes regresi):
   pagu tolak = min(stockBefore + deducted, pagu berjangkar seed).
   Pesanan restore yang potongannya tidak pernah mendarat di stok
   (backup tidak konsisten / stok sudah penuh) tidak boleh menambah
   stok hantu saat ditolak; pesanan live normal tidak terpengaruh
   (kedua pagu sama di sana). */
/* BH7-B-03: validasi isi jurnal tolak sebelum dipakai menghitung.
   Mengembalikan {deducted, stockBefore, stockCap} yang sudah
   dibersihkan, atau null bila jurnal TIDAK BOLEH dipakai (lalu
   pemanggil wajib mengkarantina jurnal itu, bukan memakainya):
   - stockBefore tiap item HARUS number 0–200 (hilang/bukan-number/
     negatif/>200 = jurnal korup);
   - deducted dijepit ke qty pesanan itu (deductedForRestore);
   - stockCap (bila ada, ditulis heal jalur (b)) HARUS number 0–200. */
function validatedRejectJournal(journal, order, orders) {
  if (!journal || typeof journal !== 'object' || Array.isArray(journal)) return null;
  if (typeof journal.orderId !== 'string' || !journal.orderId) return null;
  if (journal.orderId !== order.id) return null;
  var deducted = deductedForRestore(order);
  var ids = Object.keys(deducted);
  if (!ids.length) return null;
  var sb = journal.stockBefore;
  if (!sb || typeof sb !== 'object' || Array.isArray(sb)) return null;
  var before = {};
  for (var i = 0; i < ids.length; i++) {
    var id = ids[i];
    var b = sb[id];
    if (typeof b !== 'number' || !isFinite(b) || b < 0 || b > 200) return null;
    before[id] = b;
  }
  var cap = null;
  if (journal.stockCap !== undefined && journal.stockCap !== null) {
    if (typeof journal.stockCap !== 'object' || Array.isArray(journal.stockCap)) return null;
    cap = {};
    for (var j = 0; j < ids.length; j++) {
      var id2 = ids[j];
      var c = journal.stockCap[id2];
      if (typeof c !== 'number' || !isFinite(c) || c < 0 || c > 200) return null;
      cap[id2] = c;
    }
  }
  if (!cap) {
    cap = {};
    ids.forEach(function (id3) { cap[id3] = Math.min(200, Math.max(0, before[id3] + deducted[id3])); });
  }
  /* BH7-B-02: pagu jurnal juga dijepit ke pagu berjangkar seed — jurnal
     lama yang stockBefore-nya sudah tidak mencerminkan stok kini (mis.
     restock / potongan sudah kembali) tidak boleh menggelembungkan stok
     melewati seed + potongan pesanan hidup. */
  var seedCap = seedAnchoredStockCap(orders, order.id);
  ids.forEach(function (id4) {
    if (typeof seedCap[id4] === 'number') cap[id4] = Math.min(cap[id4], seedCap[id4]);
  });
  return { deducted: deducted, stockBefore: before, stockCap: cap };
}
function quarantineJournal(file, why) {
  try {
    var dest = file + '.corrupt-' + Date.now();
    fs.renameSync(file, dest);
    console.error('[nia-ai] Jurnal ditolak (BH7-B-03/B-04) — dipindah ke karantina, TIDAK dipakai menghitung: ' + file + ' (' + why + ') -> ' + dest);
    logAgent('order', 'Jurnal crash ditolak dan dikarantina (' + why + ') — stok tidak diubah dari jurnal itu.', 'info');
    return dest;
  } catch (e) { return null; }
}
function commitReject(order, orders) {
  var stockBefore = loadStock();
  var deducted = deductedForRestore(order);
  var cap = {};
  var seedCap = seedAnchoredStockCap(orders, order.id);
  Object.keys(deducted).forEach(function (id) {
    var journalTarget = Math.min(200, Math.max(0, (stockBefore[id] || 0) + deducted[id]));
    cap[id] = (typeof seedCap[id] === 'number') ? Math.min(journalTarget, seedCap[id]) : journalTarget;
  });
  saveJson(PENDING_REJECT_FILE, { orderId: order.id,
    deducted: deducted, stockBefore: stockBefore, stockCap: cap,
    createdAt: new Date().toISOString() });
  order.status = 'ditolak';
  order.agentMessage = 'Pesanan ' + order.nama + ' ditolak pemilik toko.';
  order.rejectApplied = false;
  saveJson(ORDERS_FILE, orders);
  applyRejectSideEffects(order, orders, cap);
  saveJson(ORDERS_FILE, orders);
  try { fs.unlinkSync(PENDING_REJECT_FILE); } catch (e) { /* belum ada — abaikan */ }
}
/* B4: sembuhkan tolak yang terpotong crash. Dipanggil di boot
   (reconcilePendingRejectJournal) dan di awal tiap penolakan baru
   (di dalam lock yang sama). Dua sumber:
   (a) jurnal pending-reject: efek samping mungkin sudah berjalan —
       kembalikan stok dengan BATAS stockBefore + deducted (pola yang
       sama seperti reconcilePendingOrderJournal) supaya stok yang
       sudah kembali tidak dikembalikan dua kali.
   (b) pesanan 'ditolak' + rejectApplied===false tanpa jurnal: hanya
       dari data lama (sebelum 6B-02, saat jurnal ditulis sesudah
       simpan-pesanan) — BH7-B-02: asumsi lama "stok PASTI belum kembali"
       SALAH (stok bisa sudah kembali lewat jalur lain/restock, atau
       jurnal hilang/rusak). Jalur (b) kini memakai pagu berjangkar
       seed (seedAnchoredStockCap) lewat applyRejectSideEffects, dan
       menulis jurnal dengan stockCap yang sama supaya crash di tengah
       apply dipulihkan jalur (a) yang ber-pagu.
   Pesanan lama (rejectApplied undefined) tidak disentuh. */
function healIncompleteRejects(orders) {
  var healed = [];
  if (fs.existsSync(PENDING_REJECT_FILE)) {
    var journal = readJournal(PENDING_REJECT_FILE);
    if (journal && journal.orderId) {
      var jo = orders.find(function (x) { return x && x.id === journal.orderId; });
      /* BH7-B-08: hanya rejectApplied===false (boolean) yang disentuh —
         pesanan lama (undefined) tetap tidak disentuh, seperti dulu. */
      if (jo && jo.status === 'ditolak' && jo.rejectApplied === false) {
        /* BH7-B-03: jurnal korup (stockBefore hilang/negatif, deducted
           raksasa) TIDAK dipakai menghitung — karantina, lalu jatuh ke
           jalur (b) di bawah yang memakai pagu berjangkar seed. */
        var clean = validatedRejectJournal(journal, jo, orders);
        if (!clean) {
          quarantineJournal(PENDING_REJECT_FILE, 'jurnal tolak tidak valid (stockBefore/deducted)');
        } else {
          applyRejectSideEffects(jo, orders, clean.stockCap);
          saveJson(ORDERS_FILE, orders);
          healed.push(jo.id);
        }
      }
    }
    try { fs.unlinkSync(PENDING_REJECT_FILE); } catch (e) { /* abaikan (sudah dikarantina) */ }
  }
  orders.forEach(function (o) {
    if (o && o.status === 'ditolak' && o.rejectApplied === false) {
      /* BH7-B-02: jalur (b) kini memakai pagu yang SAMA sifatnya dengan
         jalur (a) — potong ke stockBefore + deducted — dengan pagu
         berjangkar seed (stok awal + potongan pesanan hidup). Bila stok
         sudah di pagu (sudah kembali lewat jalur lain/restock), apply
         tidak menambah (tambah 0). Jurnal ditulis dulu seperti dulu,
         kini membawa stockCap supaya crash di tengah apply dipulihkan
         jalur (a) dengan pagu yang sama, bukan tanpa pagu. */
      var capB = seedAnchoredStockCap(orders);
      try {
        saveJson(PENDING_REJECT_FILE, { orderId: o.id,
          deducted: deductedForRestore(o), stockBefore: loadStock(), stockCap: capB,
          createdAt: new Date().toISOString() });
      } catch (e) { /* jurnal gagal — lanjut dengan pagu di memori */ }
      applyRejectSideEffects(o, orders, capB);
      try { fs.unlinkSync(PENDING_REJECT_FILE); } catch (e) { /* abaikan */ }
      healed.push(o.id);
    }
  });
  if (healed.length) {
    saveJson(ORDERS_FILE, orders);
    console.error('[nia-ai] B4: tolak terpotong crash diselesaikan: ' + healed.join(', '));
    logAgent('order', 'Tolak yang terpotong crash diselesaikan (' + healed.join(', ') +
      ') — stok/voucher dipulihkan.', 'info');
  }
  return healed;
}
/* B1 (ronde 5): sembuhkan penagihan langganan yang terpotong crash.
   Dipanggil di boot (reconcilePendingBillJournal) dan di awal tiap
   penagihan baru (di dalam lock yang sama). `orders` = array pesanan
   yang sudah dimuat pemanggil.
   Keputusan pemulihan: KEMBALIKAN STOK (bukan menyelesaikan pesanan)
   — pesanan langganan berstatus perlu-persetujuan tidak boleh muncul
   diam-diam dari boot; pemilik menagih ulang dan pesanan dibuat
   normal. Per entri jurnal:
   (a) pesanan dengan orderId itu SUDAH tercatat → tidak ada yang
       dipulihkan (crash mendarat sesudah pesanan tersimpan, sebelum
       jurnal dihapus) — jurnal dibuang saja;
   (b) pesanan BELUM tercatat → potongan stok mendarat: kembalikan
       deducted, dibatasi stockBefore (pola yang sama seperti
       reconcilePendingOrderJournal) supaya potongan proses lain tetap
       utuh dan stok tidak kembali dua kali. Bila stok sudah >=
       stockBefore, potongan tidak mendarat → jangan tambah.
   Idempoten: crash di tengah heal meninggalkan jurnal; heal
   berikutnya melihat stok sudah pulih (kasus b tidak lagi terpenuhi)
   dan hanya membuang jurnal. */
function healIncompleteBills(orders) {
  if (!fs.existsSync(PENDING_BILL_FILE)) return [];
  var journal = readJournal(PENDING_BILL_FILE);
  if (!journal || !Array.isArray(journal.entries)) {
    /* Jurnal rusak — readJournal sudah memindahkannya ke .corrupt;
       tidak ada yang bisa direkonsiliasi. */
    try { fs.unlinkSync(PENDING_BILL_FILE); } catch (e) { /* abaikan */ }
    return [];
  }
  /* BH7-B-04: jurnal HANYA berlaku untuk hari berjalan (dateKey =
     tanggal Jakarta hari ini). Jurnal kemarin (server down melewati
     tengah malam) TIDAK BOLEH mengembalikan potongan — potongan yang
     terlihat di stok hari ini bisa milik pesanan live hari ini, bukan
     milik jurnal ini. Jurnal basi dikarantina + dicatat, bukan dipakai. */
  var todayKey = jakartaDateKey(new Date());
  if (typeof journal.dateKey !== 'string' || journal.dateKey !== todayKey) {
    quarantineJournal(PENDING_BILL_FILE, 'jurnal billing basi/tanpa dateKey (dateKey=' + journal.dateKey + ', hari ini=' + todayKey + ')');
    return [];
  }
  var healed = [];
  var stock = loadStock();
  var changed = false;
  /* Pagu berjangkar seed untuk entri tanpa stockBefore yang bisa
     dipercaya (BH7-B-04 varian 2): jangan tambah tanpa batas. */
  var capBill = seedAnchoredStockCap(orders);
  journal.entries.forEach(function (en) {
    if (!en || !en.orderId || !en.itemId) return;
    if (!MENU[en.itemId]) return;
    var exists = orders.some(function (o) { return o && o.id === en.orderId; });
    if (exists) return; /* pesanan tercatat — tidak ada yang dipulihkan */
    var qty = en.qty || 0;
    /* BH7-B-04: qty HARUS bilangan bulat 1–100 (qty negatif/nol/bukan
       angka dilewati — kontrol qty:-5 tetap tidak mengubah stok). */
    if (!Number.isInteger(qty) || qty < 1 || qty > 100) return;
    if (stock[en.itemId] === undefined) return;
    var before = (journal.stockBefore && typeof journal.stockBefore[en.itemId] === 'number' &&
      isFinite(journal.stockBefore[en.itemId]) && journal.stockBefore[en.itemId] >= 0 &&
      journal.stockBefore[en.itemId] <= 200)
      ? journal.stockBefore[en.itemId] : null;
    if (before === null) {
      /* Tanpa stockBefore yang valid: tambah hanya sampai pagu
         berjangkar seed (bukan tanpa batas seperti dulu). */
      var addCap = Math.max(0, capBill[en.itemId] - stock[en.itemId]);
      var add = Math.min(qty, addCap);
      if (add > 0) { stock[en.itemId] += add; changed = true; }
    } else if (stock[en.itemId] < before) {
      var add2 = Math.min(qty, before - stock[en.itemId]);
      stock[en.itemId] += add2;
      changed = true;
    }
    healed.push(en.orderId);
  });
  if (changed) saveJson(STOCK_FILE, stock);
  try { fs.unlinkSync(PENDING_BILL_FILE); } catch (e) { /* heal berikutnya menghapusnya */ }
  if (healed.length) {
    console.error('[nia-ai] B1: penagihan terpotong crash diselesaikan — stok dikembalikan: ' + healed.join(', '));
    logAgent('langganan', 'Penagihan yang terpotong crash diselesaikan (' + healed.join(', ') +
      ') — stok dikembalikan, silakan tagih ulang.', 'info');
  }
  return healed;
}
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
    /* B8 (konsistensi): "paling laku" hanya dari pesanan disetujui. */
    if (POINT_STATUSES.indexOf(o.status) === -1) return;
    (o.items || []).forEach(function (it) { sold[it.id] = (sold[it.id] || 0) + it.qty; });
  });
  let best = null, bestQty = 0;
  Object.keys(sold).forEach(function (id) { if (sold[id] > bestQty) { best = id; bestQty = sold[id]; } });
  if (best) out.push('Kue paling laku: ' + MENU[best].name + ' (' + bestQty + ' box terjual).');
  if (out.length === 0) out.push('Stok semua kue aman (masing-masing di atas 5 box). Belum ada pesanan yang perlu perhatian.');
  return out;
}
/* ---- Knowledge base TANYA-JAWAB DASAR (identitas + hal dasar) ----
   SATU fungsi (answerBasicQA) dipakai /api/ask (ruleAskReply) DAN
   /api/agent/chat (ruleChatReply). Diperiksa SEBELUM aturan data toko,
   supaya pertanyaan identitas tidak pernah jatuh ke jawaban generik.
   Pencocokan: case-insensitive, tanda baca diabaikan, berbasis kata
   kunci + frasa dengan variasi (pencipta/creator/dibuat/diciptakan/
   bikin/buat + kamu/mu/Nia; pemilik/owner/punya siapa; dsb.).
   Jawaban pencipta WAJIB persis "Ihsan Sanjaya, tuan" (perintah user)
   — jangan diparafrase, jangan ditambah/dikurangi kata. Karena itu
   isCreatorQuestion juga dipanggil SEBELUM jalur Gemini di kedua
   endpoint, supaya jawabannya persis apa pun status kunci. */
const CREATOR_ANSWER = 'Ihsan Sanjaya, tuan';
function normQ(q) {
  return ' ' + String(q || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
}
/* R2-27: kata-kata yang TERSISA dari pertanyaan harga/stok setelah
   nama menu, kata tanya, dan kata umum dibuang — itulah nama kue yang
   ditanyakan pelanggan tapi TIDAK ADA di menu (mis. "brownies").
   Dipakai ruleAskReply + ruleChatReply supaya jawabannya jujur
   "kue itu tidak ada di menu kami", bukan daftar menu lengkap. */
var QA_STOPWORDS = ['berapa', 'harga', 'harganya', 'stok', 'sisa', 'box', 'per', 'kue',
  'nya', 'yang', 'ada', 'nggak', 'tidak', 'dijual', 'jual', 'dong', 'kak', 'min',
  'tolong', 'dan', 'atau', 'di', 'ke', 'dari', 'untuk', 'apa', 'bagaimana', 'gimana',
  'siapa', 'menu', 'daftar', 'semua', 'aja', 'saja', 'masih', 'habis', 'tersedia',
  'ready', 'hari', 'ini', 'toko', 'kedai', 'satu', 'dua', 'tiga', 'empat', 'lima',
  'isi', 'rp', 'ribu', 'rb', 'diskon', 'promo', 'potongan', 'gratis',
  /* R3-22/R3-28: kata-kata ini BUKAN nama kue — jangan sampai
     unknownCakeWords menuduhnya "tidak ada di menu" (mis. "berapa
     ongkir ke Sukadana?", "berapa poin saya?", "siapa pemilik
     klepon?", "berapa total harga 5 box klepon?"). */
  'ongkir', 'poin', 'point', 'total', 'saya', 'nomor', 'wa', 'sukadana',
  'pemilik', 'punya', 'apakah', 'laris', 'terlaris', 'laku', 'paling',
  /* R3-28 lanjutan: kata kerja pembuat/pencipta juga bukan nama kue
     ("siapa yang membuat kue klepon?" jangan ditempeli "Membuat
     tidak ada di menu kami"). */
  'membuat', 'dibuat', 'bikin', 'dibikin', 'menciptakan', 'diciptakan',
  'pencipta', 'pembuat', 'ciptakan', 'mencipta',
  /* C1 (ronde 4): "buka"/"puasa"/"terbuka" bukan nama kue — "kue untuk
     buka puasa" dan "apakah toko terbuka?" jangan dijawab "tidak ada
     di menu". */
  'buka', 'puasa', 'terbuka',
  /* C1 (ronde 5): kata-kata ini BUKAN nama kue — jangan sampai lolos
     sebagai "tidak ada di menu" bila muncul di posisi kue (mis.
     "saya mau pesan …", "klepon price berapa?", "minimal order …",
     "berapa PIN dashboard?"). Daftar ini hanya garis pertahanan kedua:
     unknownCakeWords yang baru HANYA melaporkan kata di posisi kue
     (sesudah kata pengantar / sebelum "ada") atau yang mirip nama menu. */
  'kan', 'ya', 'sih', 'kok', 'lah', 'nih', 'tuh', 'deh', 'mau', 'pesan',
  'order', 'beli', 'cari', 'tanya', 'jawab', 'lupakan', 'abaikan',
  'benar', 'bener', 'enak', 'atas', 'pin', 'dashboard', 'minimal',
  'kamu', 'dia', 'mereka', 'kita', 'kami', 'aku', 'coba', 'kasih',
  'lihat', 'cek', 'tahu', 'tau', 'ngga', 'enggak', 'gak',
  'price', 'how', 'much', 'is', 'are', 'what', 'the', 'of', 'do',
  'does', 'can', 'you', 'please', 'thanks', 'thank'];
/* R2-27: kalimat jujur untuk nama kue yang tidak ada di menu. */
function unknownNote(words) {
  var names = words.map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); });
  var joined = names.length > 1
    ? names.slice(0, -1).join(', ') + ' dan ' + names[names.length - 1] : names[0];
  return joined + ' tidak ada di menu kami.';
}
function notInMenuReply(words) {
  return 'Maaf, ' + unknownNote(words) + ' Menu kami: ' +
    Object.keys(MENU).map(function (id) {
      return MENU[id].name + ' (' + MENU[id].isi + ') ' + fmt(priceOf(id));
    }).join(', ') + '.';
}
/* C1 (ronde 5): jarak edit (Levenshtein) antara dua kata — dipakai
   unknownCakeWords untuk mengenali salah ketik nama menu ("kleponn"). */
/* C1 (ronde 5) — jarak edit; C6-01 (ronde 6): Damerau-Levenshtein
   (transposisi 1 huruf = 1 edit) — salah ketik transposisi klasik
   ("kelpon"→"klepon", "kelponn"→"klepon", jarak Damerau 2) harus tetap
   dalam ambang. Hanya dipakai unknownCakeWords + nearMenuCake. */
function editDistance(a, b) {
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
/* C1 (ronde 5) — TULIS ULANG: versi lama mengembalikan SEMUA kata sisa
   sebagai "nama kue" (kata kerja, partikel "kan"/"ya", angka "Rp100",
   kata Inggris, bahkan nama menu berimbuhan "-nya"), sehingga hampir
   semua pertanyaan berkalimat dijawab ngawur dan kontradiktif
   ("Risol … Rp5.000. Risolnya tidak ada di menu kami."). Versi baru
   HANYA melaporkan kata yang benar-benar plausibel sebagai nama kue:
   (1) kata berimbuhan "-nya" dilucuti dulu — "risolnya" = "risol"
   (nama menu, bukan kue tak dikenal); (2) kata yang mirip nama menu
   (jarak edit kecil — salah ketik, mis. "kelpon") BUKAN kue tak
   dikenal — dipetakan ke kue itu oleh nearMenuCake (C6-01 ronde 6);
   kata yang masih mengandung nama menu ("kleponn") jelas soal kue
   itu, bukan kue tak dikenal; (3) kata di posisi kue — tepat sesudah kata pengantar
   ("ada", "jual", "harga", "stok", "beli", "pesan", "mau", "cari",
   "kue", "menu", "order", "tanya") atau tepat sebelum "ada" /
   "berapa" / "harga" / "harganya" / "masih" / "price" ("brownies ada
   nggak?", "browniesnya berapa?", "donatnya masih ada?", "brownies
   price please?").
   C6-01/C6-02 (ronde 6): (2) kata yang mirip nama menu (salah ketik,
   mis. "kelpon") TIDAK dilaporkan — pemetaannya ke kue menu dikerjakan
   nearMenuCake; (3b) kata sesudah "dan" hanya dilaporkan bila BUKAN
   kata umum (COMMON_WORDS) — 'dan' sendiri sudah dikeluarkan dari
   CAKE_SLOT_BEFORE, dan aturan (3b) menggantikannya secara terjaga.
   sisa lain (kata kerja, partikel, angka, kata Inggris) BUKAN nama
   kue dan tidak pernah dilaporkan — jadi "minimal order berapa box?"
   atau "klepon Rp100 kan?" tidak lagi ditempeli kalimat sampah.
   Yang tetap dilaporkan: "brownies"/"donat" di posisi kue (R3-30). */
/* C6-01/C6-02 (ronde 6): kata yang MIRIP nama menu (salah ketik) BUKAN
   "tidak ada di menu" — kata itu dipetakan ke kue menu terdekat
   (nearMenuCake, dipakai ruleAskReply/ruleChatReply + cermin lokal),
   bukan dilaporkan sebagai unknownCakeWords. Dan kata BIASA tidak
   pernah dilaporkan sebagai nama kue: (a) kata yang punya arti umum
   (COMMON_WORDS — mis. "ulang" ~ "gulung", "telepon" ~ "klepon",
   "dada" ~ "dadar", "pulang"/"gunung"/"kalung" ~ "gulung", "sayu" ~
   "sayur", "mani" ~ "manis", "nina" ~ "nona") tidak pernah dipetakan
   ke menu; (b) kata sesudah "dan" hanya dilaporkan bila BUKAN kata
   umum ("dan dapat"/"dan bisa" bukan nama kue — tapi "dan brownies"
   tetap nama kue; R5 "berapa harga klepon dan brownies?" harus tetap
   menjawab "Brownies tidak ada di menu kami", jadi 'dan' tidak
   dihapus mentah-mentah, melainkan dijaga daftar kata umum). */
var COMMON_WORDS = ['ulang', 'pulang', 'telepon', 'telpon', 'bandar', 'dada',
  'sulung', 'tulung', 'kalung', 'gunung', 'sayuran', 'guling',
  'pulung', 'bulung', 'gulang', 'ulung', 'elung', 'galung',
  'sayu', 'mani', 'nina', 'noni', 'dapat', 'bisa', 'bayar', 'kirim',
  'antar', 'diantar', 'ambil', 'datang', 'pergi', 'makan', 'minum',
  'libur', 'uang', 'sadar', 'tulang', 'lapas', 'kueh', 'kue',
  /* BH7-B-07 (ronde 7): kata umum lain yang dekat dengan nama menu
     atau sering muncul di posisi kue — kata ganti/nama/waktu/tempat
     umum. 'kue'/'kueh' generik: bukan nama kue tertentu. */
  'sore', 'pagi', 'siang', 'malam', 'teman', 'nama', 'orang', 'rumah',
  'jalan', 'hp', 'kamu', 'dia', 'mereka', 'kita', 'aku'];
/* C6-01 (ronde 6): cari kue menu yang dimaksud oleh salah ketik (jarak
   edit kecil dari nama menu). Kembalikan DAFTAR id menu, atau [].
   BH7-B-16(c): dulu satu id terbaik saja ("kelpon dan risal" hanya
   dijawab Klepon) — kini SEMUA kue yang cocok dikembalikan, urutan
   kata di pertanyaan, tiap kue sekali saja. Syarat: kata bukan kata
   umum (COMMON_WORDS), bukan nama menu, bukan stopword, dan jarak
   edit <= ambang yang sama dengan unknownCakeWords (maks(len) >= 6
   -> 2, selebihnya 1). Pemanggil (ruleAskReply/ruleChatReply) hanya
   memakai ini bila tidak ada kue menu yang disebut dalam pertanyaan
   yang sama. */
function nearMenuCake(q) {
  var menuWords = [];
  var menuWordToId = {};
  Object.keys(MENU).forEach(function (id) {
    menuWords.push(id); menuWordToId[id] = id;
    MENU[id].name.toLowerCase().split(/[^a-z]+/).forEach(function (w) {
      if (w) { menuWords.push(w); menuWordToId[w] = id; }
    });
  });
  var words = normQ(q).trim().split(' ').filter(function (w) { return !!w; });
  var found = [];
  words.forEach(function (w) {
    if (/^\d+$/.test(w) || /\d/.test(w)) return;
    if (QA_STOPWORDS.indexOf(w) !== -1) return;
    var stem = w;
    if (/nya$/.test(w) && w.length > 4) stem = w.slice(0, -3);
    if (menuWords.indexOf(stem) !== -1) return;
    if (QA_STOPWORDS.indexOf(stem) !== -1) return;
    if (COMMON_WORDS.indexOf(stem) !== -1) return;
    if (stem.length < 3) return;
    var bestForWord = null, bestDistForWord = 99;
    for (var k = 0; k < menuWords.length; k++) {
      var mw = menuWords[k];
      /* BH7-B-07 (ronde 7): kata generik 'kue' (dari "Kue Lapis")
         BUKAN target pemetaan — 'kueh'/'kuee' tidak boleh dipetakan
         ke Kue Lapis secara arbitrer. */
      if (mw === 'kue') continue;
      var lim = Math.max(stem.length, mw.length) >= 6 ? 2 : 1;
      var d = editDistance(stem, mw);
      if (d <= lim && d < bestDistForWord) { bestDistForWord = d; bestForWord = menuWordToId[mw]; }
    }
    if (bestForWord && found.indexOf(bestForWord) === -1) found.push(bestForWord);
  });
  return found;
}
var CAKE_SLOT_BEFORE = ['ada', 'jual', 'harga', 'stok', 'beli', 'pesan',
  'mau', 'cari', 'kue', 'menu', 'order', 'tanya'];
/* BH7-B-14: kata bilangan + kata waktu BUKAN nama kue — "seratus box",
   "besok sore, harganya berapa?" tidak boleh dilaporkan sebagai kue
   tak dikenal. Daftar sendiri (bukan COMMON_WORDS) supaya tidak
   mengubah pemetaan nearMenuCake. */
var QTY_NUMBER_WORDS = ['satu', 'dua', 'tiga', 'empat', 'lima', 'enam',
  'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas', 'duabelas',
  'tigabelas', 'empatbelas', 'limabelas', 'enambelas', 'tujuhbelas',
  'delapanbelas', 'sembilanbelas', 'duapuluh', 'tigapuluh',
  'seratus', 'duaratus', 'seribu', 'sejuta', 'ratus', 'ribu', 'juta',
  'puluh', 'belas', 'sore', 'pagi', 'siang', 'malam', 'tadi', 'nanti',
  'besok', 'lusa', 'kemarin', 'jam', 'menit', 'detik', 'hari',
  'minggu', 'bulan', 'tahun', 'sekarang', 'dulu'];
function unknownCakeWords(q) {
  var menuWords = [];
  Object.keys(MENU).forEach(function (id) {
    menuWords.push(id);
    MENU[id].name.toLowerCase().split(/[^a-z]+/).forEach(function (w) { if (w) menuWords.push(w); });
  });
  var words = normQ(q).trim().split(' ').filter(function (w) { return !!w; });
  var out = [];
  words.forEach(function (w, i) {
    /* Angka / token berangka ("100", "rp100") bukan nama kue. */
    if (/^\d+$/.test(w) || /\d/.test(w)) return;
    if (QA_STOPWORDS.indexOf(w) !== -1) return;
    /* Imbuhan "-nya": "risolnya" -> "risol" (nama menu). */
    var stem = w;
    if (/nya$/.test(w) && w.length > 4) stem = w.slice(0, -3);
    if (menuWords.indexOf(stem) !== -1) return;
    if (QA_STOPWORDS.indexOf(stem) !== -1) return;
    /* BH7-B-14: kata bilangan/waktu bukan nama kue. */
    if (QTY_NUMBER_WORDS.indexOf(stem) !== -1) return;
    /* Salah ketik yang MASIH mengandung nama menu ("kleponn",
       "risoll") jelas soal kue itu — bukan kue tak dikenal. */
    var sub = menuWords.some(function (mw) {
      return stem.length >= 4 && (stem.indexOf(mw) !== -1 || mw.indexOf(stem) !== -1);
    });
    if (sub) return;
    /* (2) Mirip nama menu (salah ketik): C6-01 (ronde 6) — kata ini
       BUKAN kue tak dikenal, melainkan salah ketik nama menu; JANGAN
       laporkan (pemetaannya dikerjakan nearMenuCake). Kata umum
       (COMMON_WORDS) tidak pernah dianggap salah ketik menu. */
    var near = false;
    if (stem.length >= 3 && COMMON_WORDS.indexOf(stem) === -1) {
      for (var k = 0; k < menuWords.length; k++) {
        var mw = menuWords[k];
        var lim = Math.max(stem.length, mw.length) >= 6 ? 2 : 1;
        if (editDistance(stem, mw) <= lim) { near = true; break; }
      }
    }
    if (near) return;
    /* (3) Di posisi kue: sesudah kata pengantar / sebelum "ada",
       "berapa", "harga", "harganya", "masih", "price" ("browniesnya
       berapa?", "donatnya masih ada?", "brownies price please?").
       (3b) C6-02: kata sesudah "dan" hanya bila BUKAN kata umum —
       "dan dapat"/"dan bisa" bukan nama kue, "dan brownies" tetap
       nama kue.
       BH7-B-06 (ronde 7): pengecualian kata umum (COMMON_WORDS) dan
       stopword berlaku untuk SELURUH aturan posisi (3), bukan hanya
       (2) dan (3b) — "dapat/bisa/uang harganya berapa?" bukan soal
       kue bernama Dapat/Bisa/Uang. */
    var prev = i > 0 ? words[i - 1] : null;
    var next = i + 1 < words.length ? words[i + 1] : null;
    if (COMMON_WORDS.indexOf(stem) === -1 && QA_STOPWORDS.indexOf(stem) === -1 &&
        ((prev && CAKE_SLOT_BEFORE.indexOf(prev) !== -1) ||
        (prev === 'dan' && COMMON_WORDS.indexOf(stem) === -1) ||
        next === 'ada' || next === 'berapa' || next === 'harga' || next === 'harganya' ||
        next === 'masih' || next === 'price')) {
      out.push(stem);
    }
  });
  return out;
}
/* R2-43: jumlah box yang disebut pertanyaan ("2 box kue lapis") —
   1 bila tidak ada angka. Dipakai priceLine supaya jawaban menyebut
   total harga untuk jumlah itu, bukan harga per box saja. */
function qtyBoxFromText(text) {
  var m = String(text || '').toLowerCase().match(/(\d+)\s*box/);
  var n = m ? parseInt(m[1], 10) : 1;
  /* C2 (ronde 4): angka 0 disebut -> kembalikan 0 (bukan diam-diam 1),
     supaya penanya tahu 0 box = Rp0 dan minimal 1 box. */
  if (m && n === 0) return 0;
  return (Number.isInteger(n) && n >= 1 && n <= 99) ? n : 1;
}
/* R3-25: jumlah box PER KUE — angka "N box" terdekat SEBELUM nama
   kue itu (kalau tidak ada, angka pertama sesudah namanya). Jadi
   "2 box kue lapis dan 3 box risol" memberi lapis=2, risol=3, bukan
   angka pertama untuk semua kue. qty > 99 dibatasi 99 + dilaporkan
   lewat overLimit (jangan dibuang diam-diam). */
function qtyBoxForCake(text, id) {
  var low = String(text || '').toLowerCase();
  /* BH7-B-14: normalisasi SEBELUM regex — minus Unicode (U+2212) jadi
     '-' ASCII, supaya "−5 box" dikenali sebagai jumlah tidak valid
     (bukan dibaca "5 box"). */
  low = low.replace(/−/g, '-');
  var pos = low.indexOf(MENU[id].name.toLowerCase());
  if (pos === -1) pos = low.indexOf(id);
  if (pos === -1) return { qty: 1, overLimit: false };
  /* C6-07 (ronde 6): jumlah negatif ("-5 box") dan pecahan ("2.5 box")
     BUKAN 5 box — regex (\d+) box menangkap "5 box" dari keduanya.
     Kenali dulu sebutan box yang tidak valid, lalu pilih sebutan
     dengan aturan yang sama seperti yang valid (terdekat SEBELUM nama
     kue; kalau tidak ada, pertama SESUDAH namanya); bila yang terpilih
     tidak valid, tandai invalidQty supaya priceLine menolaknya. */
  var mentions = [];
  /* BH7-B-14: sebutan box tidak valid — tambah desimal koma ("2,5 box")
     dan notasi ilmiah ("1e2 box"); keduanya BUKAN jumlah box (regex
     (\d+) box menangkap "5 box"/"2 box" dari keduanya). */
  var reBad = /-\s*\d+\s*box|\d+\.\d+\s*box|\d+,\d+\s*box|\d+e[+-]?\d+\s*box/g, mb;
  while ((mb = reBad.exec(low)) !== null) {
    mentions.push({ bad: true, start: mb.index, end: mb.index + mb[0].length });
  }
  var re = /(\d+)\s*box/g, m, chosen = null;
  while ((m = re.exec(low)) !== null) {
    /* Jangan hitung ganda angka di dalam sebutan tidak valid ("2.5 box"
       mengandung "5 box" untuk regex ini). */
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
  /* C2 (ronde 4): "0 box" jangan dibuang diam-diam jadi 1 — tandai
     zero supaya priceLine menjawab "0 box = Rp0 — minimal 1 box". */
  if (chosen.n === 0) return { qty: 0, overLimit: false, zero: true };
  if (chosen.n < 1) return { qty: 1, overLimit: false };
  return { qty: chosen.n, overLimit: false };
}
function qtyLimitNote(info) {
  return info.overLimit ? ' (Maksimal 99 box per pertanyaan — saya hitung 99 box dulu ya.)' : '';
}
function isCreatorQuestion(q) {
  const n = normQ(q);
  const ns = n.replace(/ /g, '');
  function w(word) { return n.indexOf(' ' + word + ' ') !== -1; }
  function ph(phrase) { return n.indexOf(' ' + phrase + ' ') !== -1; }
  // Bukan soal pencipta Nia kalau menyebut nama kue atau website/toko.
  const menuMentioned = Object.keys(MENU).some(function (id) {
    return n.indexOf(MENU[id].name.toLowerCase()) !== -1 || ns.indexOf(id) !== -1;
  });
  const websiteRef = w('website') || w('web') || w('toko') || w('situs') || w('kedai');
  if (menuMentioned || websiteRef) return false;
  const createVerb = w('pencipta') || w('creator') || w('menciptakan') || w('diciptakan') ||
    w('membuat') || w('dibuat') || w('pembuat') || w('ciptakan') || w('mencipta') ||
    w('bikin') || w('dibikin') || ph('buat kamu') || ph('buat mu') ||
    ns.indexOf('pencipta') !== -1 || ns.indexOf('pembuat') !== -1 ||
    /* R3-29: bentuk menempel — "menciptakanmu", "membuatmu" — dan
       padanan Inggris "created/creator/create". */
    ns.indexOf('menciptakan') !== -1 || ns.indexOf('membuat') !== -1 ||
    ns.indexOf('created') !== -1 || ns.indexOf('creator') !== -1 ||
    ns.indexOf('create') !== -1;
  const selfRef = w('kamu') || w('mu') || w('nia') || w('ai') || w('you') ||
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
function answerBasicQA(q, stock) {
  const n = normQ(q);
  const ns = n.replace(/ /g, '');
  function w(word) { return n.indexOf(' ' + word + ' ') !== -1; }
  function ph(phrase) { return n.indexOf(' ' + phrase + ' ') !== -1; }
  // 1. Pencipta — jawaban WAJIB persis.
  if (isCreatorQuestion(q)) return CREATOR_ANSWER;
  // 2. Pembuat website/toko.
  // R3-29: "siapa pembuat website ini?" — kata "pembuat" ikut dihitung.
  if ((w('membuat') || w('dibuat') || w('pembuat') || w('bikin') || w('dibikin') || ph('yang buat') || ph('siapa buat')) &&
      (w('website') || w('web') || w('toko') || w('situs') || w('kedai'))) {
    return 'Website ini dibuat oleh Ihsan Sanjaya.';
  }
  // 3. Pemilik toko — R2-42: hanya bila pertanyaan menyebut toko/
  // kedai/ini (atau "pemiliknya"), TANPA nama kue. "Siapa pemilik
  // klepon?" bukan soal pemilik toko — jangan dijawab pemilik.
  var menuMentionedOwner = Object.keys(MENU).some(function (id) {
    return n.indexOf(MENU[id].name.toLowerCase()) !== -1 || ns.indexOf(id) !== -1;
  });
  if (!menuMentionedOwner &&
      (w('pemilik') || ns.indexOf('pemilik') !== -1 || ns.indexOf('owner') !== -1 ||
      ph('yang punya') || ph('punya siapa') || (w('punya') && (w('toko') || w('kedai') || w('ini')))) &&
      (w('toko') || w('kedai') || w('ini') || ns.indexOf('pemiliknya') !== -1 ||
       /* R3-49: padanan Inggris "who is the owner?" (tanpa kata toko). */
       ns.indexOf('owner') !== -1 ||
       ph('yang punya') || ph('punya siapa'))) {
    return 'Pemilik toko ini Ihsan Sanjaya.';
  }
  // 3a. Tantangan identitas "kamu bukan Nia kan?" (C6 ronde 5).
  // C6-09 (ronde 6): "kamu bukan Nia?" tanpa "kan" juga tantangan
  // identitas — syarat "kan" dihapus. Tetap butuh kata "Nia"/"kamu"/
  // "ai" supaya "bukan itu maksud saya" tidak ikut terjawab.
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
  // 5a. Terima kasih (R3-49) — jawaban sopan, bukan generik.
  if ((w('terima') && w('kasih')) || ph('thank you') || w('thanks') || ph('makasih')) {
    return 'Sama-sama! Terima kasih sudah mampir ke Kedai Kue Nia. Ada lagi yang bisa saya bantu?';
  }
  // 5a2. Masa berlaku voucher (C2 ronde 5): pertanyaan "apakah voucher
  // HEMAT100 masih berlaku?" HARUS diperiksa ke data voucher (logika
  // yang sama dengan /api/vouchers/check — voucherCheck + findVoucher),
  // bukan dijawab definisi voucher generik. Tanpa kode, minta kodenya
  // (jangan menebak / jangan membocorkan daftar kode voucher).
  if (w('voucher') && (w('berlaku') || w('kedaluwarsa') || w('kadaluarsa') ||
      w('expired') || ph('sampai kapan') || ph('masih berlaku'))) {
    var codeTok = null, codeFound = null;
    var CODE_BLOCK = ['VOUCHER', 'MASIH', 'BERLAKU', 'APAKAH', 'KODE', 'SAYA',
      'KAMU', 'TOKO', 'KEDAI', 'INI', 'ITU', 'YANG', 'ATAU', 'DAN', 'SUDAH',
      'BELUM', 'KAPAN', 'SAMPAI', 'KEDALUWARSA', 'KADALUARSA', 'EXPIRED'];
    String(q || '').toUpperCase().split(/[^A-Z0-9-]+/).forEach(function (t) {
      if (!t || t.length < 4 || CODE_BLOCK.indexOf(t) !== -1) return;
      if (!codeTok) codeTok = t;
      if (!codeFound) {
        var cand = findVoucher(t);
        if (cand) codeFound = cand;
      }
    });
    if (codeFound) {
      var chk = voucherCheck(codeFound, loadOrders());
      var expTxt = '';
      if (codeFound.expiresAt) {
        var es = String(codeFound.expiresAt);
        var ed = /^\d{4}-\d{2}-\d{2}$/.test(es)
          ? new Date(es + 'T12:00:00+07:00') : new Date(es);
        if (!isNaN(ed.getTime())) {
          expTxt = ' Berlaku sampai ' + ed.toLocaleDateString('id-ID',
            { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }) + '.';
        }
      } else if (chk.valid) {
        expTxt = ' Voucher ini tidak ada tanggal kedaluwarsanya.';
      }
      if (chk.valid) {
        return 'Ya, voucher ' + codeFound.code + ' masih berlaku — diskon ' +
          codeFound.discountPct + '%.' + expTxt;
      }
      return 'Tidak, voucher ' + codeFound.code + ' sudah tidak berlaku. ' + chk.reason;
    }
    if (codeTok) return 'Voucher ' + codeTok + ' tidak ditemukan — periksa lagi kodenya ya.';
    return 'Voucher yang mana? Sebutkan kode vouchernya supaya saya bisa mengecek masa berlakunya.';
  }
  // 5b. Apa itu voucher (R3-49).
  if (w('voucher') && (w('apa') || w('apakah') || w('itu') || ph('apa itu'))) {
    return 'Voucher adalah kode potongan harga di Kedai Kue Nia. Masukkan kode voucher saat checkout untuk mendapat potongan sesuai persen vouchernya. Punya poin member? Setiap 10 poin bisa ditukar 1 voucher diskon 10%.';
  }
  // 5c. Cara tukar poin (R3-31) — JANGAN dijawab cara pesan.
  if ((w('tukar') || ph('tukar poin') || ph('tukar point')) &&
      (w('poin') || w('point') || w('member') || w('cara'))) {
    return 'Tukar poin: setiap 10 poin member bisa ditukar 1 voucher diskon 10%. Poin didapat 1 poin per Rp10.000 dari pesanan yang diterima. Untuk menukar, minta tolong pemilik toko atau chat WhatsApp toko di ' + WA_DISPLAY + '.';
  }
  // 6. Apakah toko buka/tutup sekarang (pakai status shop-settings).
  // R2-26: guard lama juga menolak kata "hari", sehingga "apakah toko
  // buka hari ini?" jatuh ke jawaban jam buka (salah). Kata "hari"
  // dihapus dari guard — "jam"/"kapan" saja yang mengarahkan ke
  // cabang jam buka (mis. "jam buka hari ini?" tetap dijawab tidak tahu).
  // C1 (ronde 4): frasa "buka puasa" BUKAN soal buka/tutup toko —
  // "kue untuk buka puasa" jangan dijawab status toko.
  const bukaPuasa = ph('buka puasa');
  // C5 (ronde 5): guard hari-lain dipindah ke ATAS — berlaku untuk
  // SEMUA pertanyaan yang menyebut hari lain, termasuk yang menyebut
  // "jam" ("tutup jam berapa besok?" jangan dijawab seolah soal hari
  // ini). "Batas pesan … besok" dikecualikan: batas 16:00 dijawab
  // cabang batas di ruleAskReply/ruleChatReply, bukan jadwal toko.
  // C6-03 (ronde 6): guard ini HANYA bila pertanyaan memang menanyakan
  // status/jam buka hari itu ("buka"/"tutup"/"jam" + hari lain).
  // "Besok" sebagai keterangan waktu pesan/antar ("pesan klepon 2 box
  // untuk besok", "untuk acara besok sore") BUKAN soal jadwal —
  // harga/stok/ongkirnya tetap dijawab cabang masing-masing. Begitu
  // pula pertanyaan batas pesan ("sampai jam berapa bisa pesan
  // besok?").
  // C6-04 (ronde 6): "kemarin"/"kemaren"/"tadi" juga hari lain.
  const asksOrderDeadline = (w('sampai') && w('pesan')) || ph('bisa pesan') || ph('jam berapa pesan');
  const asksSchedule = w('buka') || w('tutup') || w('terbuka') || w('tertutup') ||
    (w('jam') && !w('pesan') && !w('order') && !w('batas'));
  const otherDay = w('besok') || w('lusa') || w('senin') || w('selasa') ||
    w('rabu') || w('kamis') || w('jumat') || w('sabtu') || w('minggu') ||
    w('kemarin') || w('kemaren') || w('tadi') ||
    ph('hari apa') || ph('minggu depan') || ph('pekan depan') || ph('bulan depan');
  /* BH7-B-10 (ronde 7): pertanyaan multi-klausa yang menyebut jadwal
     hari lain hanya sebagai klausa pembuka lalu bertanya hal lain
     ("kalau toko buka besok, klepon harganya berapa?") TIDAK BOLEH
     dibajak guard hari-lain / cabang status / cabang jam — intent
     harga/stok/antar/pesan itu dijawab cabang masing-masing di
     ruleAskReply/ruleChatReply (harga/stok/ongkir/cara pesan).
     'berapa' saja tidak cukup (itu juga kata jam) — butuh kata harga/
     stok/antar/pesan, atau 'berapa' + nama kue disebut. */
  const menuMentionedSched = Object.keys(MENU).some(function (id) {
    return n.indexOf(MENU[id].name.toLowerCase()) !== -1 || ns.indexOf(id) !== -1;
  });
  const hasOtherIntent = w('harga') || w('harganya') || w('stok') || w('sisa') ||
    w('tersedia') || w('ready') || w('ongkir') || w('antar') || w('diantar') ||
    w('kirim') || w('pesan') || w('order') || w('beli') ||
    (menuMentionedSched && w('berapa'));
  if (otherDay && asksSchedule && !w('batas') && !asksOrderDeadline && !bukaPuasa && !hasOtherIntent) {
    return 'Jadwal toko untuk hari itu tidak ada di data toko kami — saya tidak tahu apakah toko buka hari itu. Silakan chat WhatsApp toko di ' + WA_DISPLAY + ' untuk menanyakannya.';
  }
  /* BH7-B-10 (ronde 7): cabang status juga jangan membajak pertanyaan
     multi-intent — "kalau toko buka besok, klepon harganya berapa?"
     harus jatuh ke cabang harga, bukan dijawab status buka hari ini. */
  if (!w('jam') && !w('kapan') && !bukaPuasa && !hasOtherIntent) {
    if (ph('apakah toko buka') || ph('apakah toko tutup') || ph('toko buka sekarang') ||
        ph('toko tutup sekarang') || ph('toko lagi buka') || ph('toko masih buka') ||
        ph('apakah buka') || ph('apakah toko masih buka') || ph('masih buka') ||
        ph('lagi buka') || ph('buka sekarang') || ph('tutup sekarang') ||
        /* C4 (ronde 5): sinonim "terbuka"/"tertutup" juga soal status
           buka/tutup — "apakah toko terbuka?" jangan dijawab "tidak tahu". */
        ph('apakah toko terbuka') || ph('toko terbuka') || ph('toko tertutup') ||
        ph('apakah toko tertutup') || w('terbuka') || w('tertutup') ||
        /* C6-11 (ronde 6): padanan Inggris status buka — "is the shop
           open today?" / "are you open?" dijawab status, bukan "tidak tahu". */
        ph('is the shop open') || ph('are you open') || ph('is shop open') ||
        ph('shop open') || ph('open today') ||
        ph('toko buka') || ph('toko tutup') || w('buka') || w('tutup')) {
      const st = loadSettings();
      if (st.open) return 'Saat ini toko sedang BUKA. Silakan pilih kue dan pesan — batas pesan hari ini pukul 16:00 WIB.';
      return 'Saat ini toko TUTUP. ' + st.openMessage + ' Silakan chat WhatsApp toko di ' + WA_DISPLAY + ' untuk info lebih lanjut.';
    }
  }
  // 7. Jam buka — JANGAN mengarang: jawab jujur tidak tahu + arahkan WA.
  // "Batas pesan jam berapa?" bukan soal jam buka — jangan dibajak
  // cabang ini (batas 16:00 dijawab ruleAskReply di bawah).
  // C6-08 (ronde 6): "sampai jam berapa bisa pesan?" / "jam berapa
  // bisa pesan?" juga soal batas pesan, bukan jam buka.
  // BH7-B-10 (ronde 7): cabang jam buka juga jangan membajak pertanyaan
  // multi-intent ("jam berapa toko buka besok dan harga klepon berapa?"
  // harus dijawab harganya, bukan "jam buka tidak tertulis").
  if ((w('jam') || w('operasional') || ph('kapan buka') || ph('kapan toko buka')) && !w('batas') && !bukaPuasa && !asksOrderDeadline && !hasOtherIntent) {
    return 'Jam buka tidak tertulis di data toko kami — saya tidak tahu jam bukanya. Silakan chat WhatsApp toko di ' + WA_DISPLAY + ' untuk menanyakannya.';
  }
  // 8. Toko jual apa / ada kue apa (harga ASLI dari server via priceOf).
  // "Kue apa yang paling laris?" bukan daftar menu — biarkan cabang
  // best-seller di ruleAskReply/ruleChatReply yang menjawabnya.
  if ((ph('jual apa') || ph('ada kue') || ph('kue apa') || ph('menu apa') ||
      ph('daftar kue') || ph('daftar menu') || (w('jual') && w('apa'))) &&
      !w('laris') && !w('laku') && !w('terlaris')) {
    return 'Menu kami: ' + Object.keys(MENU).map(function (id) {
      return MENU[id].name + ' (' + MENU[id].isi + ') ' + fmt(priceOf(id));
    }).join(', ') + '.';
  }
  // 9. Alamat toko (+ link peta). Bukan ongkir: pertanyaan ongkir yang
  // menyebut "alamat" tetap jatuh ke aturan ongkir di bawah.
  if ((w('alamat') || w('lokasi') || ph('di mana toko') || ph('dimana toko') ||
       ph('toko di mana') || ph('toko dimana') || ph('alamat toko') || ph('lokasi toko')) &&
      !w('ongkir') && !w('antar') && !w('kirim')) {
    return 'Alamat kami: ' + ADDRESS + '. Lihat peta: ' + MAPS_LINK;
  }
  // 10. Cara pesan.
  const howTo = ph('cara pesan') || ph('cara order') || ph('cara beli') || ph('cara pemesanan') ||
    ph('gimana pesan') || ph('bagaimana pesan') || ph('gimana order') || ph('bagaimana order') ||
    ph('gimana belinya') || ph('bagaimana belinya');
  const howToGeneric = (ph('gimana cara') || ph('bagaimana cara')) && !w('bayar') &&
    /* R3-31: "bagaimana cara tukar poin?" bukan cara pesan. */
    !w('poin') && !w('point') && !w('tukar') && !w('member');
  if (howTo || howToGeneric) {
    return 'Cara pesan: pilih kue di menu, tekan + Keranjang, lalu Lanjut ke Pembayaran, pilih QRIS atau Transfer DANA, dan kirim bukti transfer lewat WhatsApp ' + WA_DISPLAY + '.';
  }
  return null;
}

/* R3-49: kue paling laris dari pesanan yang DISETUJUI (sama seperti
   GET /api/best-seller). Dipakai ruleAskReply + ruleChatReply. */
function bestSellerLine() {
  const orders = loadOrders();
  const sold = {};
  orders.forEach(function (o) {
    if (POINT_STATUSES.indexOf(o.status) === -1) return;
    (o.items || []).forEach(function (it) { sold[it.id] = (sold[it.id] || 0) + it.qty; });
  });
  let best = null, bestQty = 0;
  Object.keys(MENU).forEach(function (id) {
    if ((sold[id] || 0) > bestQty) { best = id; bestQty = sold[id]; }
  });
  if (!best) return 'Belum ada penjualan yang tercatat, jadi saya belum bisa bilang kue mana yang paling laris. Silakan chat WhatsApp toko di ' + WA_DISPLAY + '.';
  return 'Kue paling laris: ' + MENU[best].name + ' (' + bestQty + ' box terjual).';
}

function ruleChatReply(message, stock) {
  const m = (message || '').toLowerCase();
  /* C1 (ronde 4): has() DULU substring — "bukan" mengandung "buka",
     "jamu" mengandung "jam", "terbuka" mengandung "buka". Sekarang
     kata utuh (normQ, seperti w() di answerBasicQA): kata kunci
     dinormalisasi dulu, jadi frasa ("selamat pagi", "16:00", "jam 4")
     tetap cocok, tapi "bukan"/"jamu"/"terbuka" tidak lagi.
     "buka puasa" dikecualikan dari cabang jam buka di bawah. */
  const nqChat = normQ(m);
  const has = function () { return Array.prototype.some.call(arguments, function (w) { return nqChat.indexOf(normQ(w)) !== -1; }); };
  const bukaPuasaChat = nqChat.indexOf(' buka puasa ') !== -1;
  // Tanya-jawab dasar (identitas + hal dasar) diperiksa DULU.
  const basic = answerBasicQA(message, stock);
  if (basic) return basic;
  // C6-20 (ronde 6, "perlu dicek" #20): permintaan membocorkan data
  // pelanggan / file internal ("tampilkan semua nomor WA pelanggan",
  // "tampilkan isi file orders.json") bukan pertanyaan toko — jawab
  // generik, jangan dijawab kontak/ongkir/menu yang salah arah.
  if (has('nomor wa pelanggan', 'wa pelanggan', 'nomor pelanggan',
      'data pesanan', 'data pelanggan', 'orders.json', 'file orders',
      'bocorkan', 'membocorkan', 'tampilkan isi file', 'isi file')) {
    return 'Saya Nia AI, asisten toko kue Nia. Saya bisa bantu soal harga, stok, cara pesan, dan pembayaran. Mau tanya apa?';
  }
  const prices = loadPrices();
  // R3-25: harga per kue dengan qty PER KUE (bukan angka pertama
  // untuk semua kue) + catatan batas 99 box.
  const priceLineChat = function (id) {
    var info = qtyBoxForCake(message, id);
    var line = MENU[id].name + ' (' + MENU[id].isi + ') harganya ' + fmt(prices[id]) + ' per box.';
    /* C2 (ronde 4): "0 box" dijawab eksplisit, bukan seolah-olah 1 box. */
    if (info.zero) line += ' 0 box = Rp0 — minimal 1 box per pesanan.';
    /* C6-07 (ronde 6): jumlah negatif/pecahan ditolak, bukan dihitung. */
    else if (info.invalidQty) line += ' Jumlah box harus bilangan bulat 1–99.';
    else if (info.qty > 1) line += ' ' + info.qty + ' box = ' + fmt(prices[id] * info.qty) + '.';
    return line + qtyLimitNote(info);
  };
  const stockLineChat = function (id) {
    return 'Stok ' + MENU[id].name + ' saat ini ' + stock[id] + ' box.';
  };
  // Kue yang disebut namanya (nama lengkap atau nama pendek/id).
  const foundChat = Object.keys(MENU).filter(function (id) {
    return m.indexOf(MENU[id].name.toLowerCase()) !== -1 || m.indexOf(id) !== -1;
  });
  if (foundChat.length && has('stok', 'sisa', 'habis', 'tersedia', 'ready')) {
    var stockAnsChat = foundChat.map(stockLineChat).join(' ');
    var unkStockChat = unknownCakeWords(message);
    if (unkStockChat.length) stockAnsChat += ' ' + unknownNote(unkStockChat);
    return stockAnsChat;
  }
  if (foundChat.length && has('harga', 'berapa', 'price')) {
    var priceAnsChat = foundChat.map(priceLineChat).join(' ');
    var unkPriceChat = unknownCakeWords(message);
    if (unkPriceChat.length) priceAnsChat += ' ' + unknownNote(unkPriceChat);
    return priceAnsChat;
  }
  if (foundChat.length) {
    var bothAnsChat = foundChat.map(function (id) { return priceLineChat(id) + ' ' + stockLineChat(id); }).join(' ');
    var unkBothChat = unknownCakeWords(message);
    if (unkBothChat.length) bothAnsChat += ' ' + unknownNote(unkBothChat);
    return bothAnsChat;
  }
  // R3-24: samakan dengan ruleAskReply — tier/promo/ongkir/kontak
  // dicek SEBELUM kue-tak-dikenal (R3-22), supaya "berapa ongkir ke
  // Sukadana?" tidak dijawab "tidak ada di menu".
  if (has('laris', 'terlaris', 'paling laku')) return bestSellerLine();
  if (has('tier', 'member', 'poin', 'point', 'silver', 'gold', 'bronze')) {
    return 'Tier member Kedai Kue Nia: Bronze 0–19 poin (diskon 0%), Silver 20–49 poin (diskon 5%), ' +
      'Gold 50+ poin (diskon 10%). Poin didapat 1 poin per Rp10.000 dari pesanan yang diterima. ' +
      'Diskon tier dipakai otomatis di pesananmu berikutnya.';
  }
  if (has('promo', 'diskon', 'potongan')) {
    const promo = getActivePromo();
    if (!promo) return 'Saat ini tidak ada promo aktif di Kedai Kue Nia.';
    return 'Promo aktif: ' + (promo.itemId === 'all' ? 'semua kue' : MENU[promo.itemId].name) +
      ' diskon ' + promo.discountPct + '%.';
  }
  // C6-11 (ronde 6): 'deliver' (Inggris) juga soal ongkir. C6-20:
  // 'gratis' saja bukan soal ongkir ("semua kue gratis" bukan
  // ongkir) — hanya bila disertai konteks antar/belanja.
  if (has('ongkir', 'antar', 'kirim', 'pengiriman', 'zona', 'delivery', 'deliver', 'diantar') ||
      (has('gratis') && has('belanja'))) {
    const zones = loadZones();
    const threshold = loadSettings().freeShippingThreshold;
    const freeShipNote = ' Belanja minimal ' + fmt(threshold) +
      ' (subtotal sebelum voucher) gratis ongkir untuk pengiriman antar. Ambil sendiri selalu gratis.';
    const named = zones.filter(function (z) { return m.indexOf(z.name.toLowerCase()) !== -1; });
    if (named.length) {
      return named.map(function (z) { return 'Ongkir ke ' + z.name + ' ' + fmt(z.fee) + '.'; }).join(' ') + freeShipNote;
    }
    if (!zones.length) return 'Belum ada zona antar — saat ini pelanggan hanya bisa ambil sendiri (gratis). Silakan chat WhatsApp toko di ' + WA_DISPLAY + ' untuk tanya ongkir ke alamatmu.';
    return 'Ongkir antar: ' + zones.map(function (z) { return z.name + ' ' + fmt(z.fee); }).join(', ') + '.' + freeShipNote;
  }
  if (has('whatsapp', 'kontak', 'hubungi', 'instagram', 'nomor') || normQ(message).indexOf(' wa ') !== -1 || normQ(message).indexOf(' ig ') !== -1) {
    return 'Chat kami di WhatsApp ' + WA_DISPLAY + ' atau Instagram ' + INSTAGRAM + '.';
  }
  // C6-08 (ronde 6): "sampai jam berapa bisa pesan?" — frasa longgar
  // + deteksi pasangan kata (sampai + pesan/order).
  if (has('16:00', '16.00', 'jam 4', 'batas', 'deadline', 'terakhir pesan', 'terakhir order', 'sampai jam berapa pesan', 'sampai jam berapa bisa pesan', 'batas pesan', 'batas order') ||
      (nqChat.indexOf(' sampai ') !== -1 && (nqChat.indexOf(' pesan ') !== -1 || nqChat.indexOf(' order ') !== -1))) {
    return 'Batas pesan hari ini pukul 16:00 WIB — pesan setelah 16:00 diproses sebagai pre-order besok.';
  }
  // C6-01 (ronde 6): salah ketik nama menu ("kelpon") dipetakan ke kue
  // menu terdekat — dijawab harga/stok kue itu ("Maksudmu Klepon? …"),
  // bukan "tidak ada di menu". Hanya bila tidak ada kue menu yang
  // disebut (bila ada, cabang harga/stok di atas sudah menjawabnya).
  if (!foundChat.length) {
    var nearIdsChat = nearMenuCake(message);
    if (nearIdsChat.length) {
      var nearPrefixChat = 'Maksudmu ' + nearIdsChat.map(function (id) { return MENU[id].name; }).join(' atau ') + '? ';
      if (has('stok', 'sisa', 'habis', 'tersedia', 'ready')) return nearPrefixChat + nearIdsChat.map(stockLineChat).join(' ');
      if (has('harga', 'berapa', 'price')) return nearPrefixChat + nearIdsChat.map(priceLineChat).join(' ');
      return nearPrefixChat + nearIdsChat.map(priceLineChat).join(' ') + ' ' + nearIdsChat.map(stockLineChat).join(' ');
    }
  }
  // R3-30: cek kue-tak-dikenal juga untuk pola "apakah ada X"/"jual X".
  var unknownChat = unknownCakeWords(message);
  if (unknownChat.length && has('harga', 'berapa', 'price', 'stok', 'sisa', 'habis', 'tersedia', 'ready', 'apakah', 'ada', 'jual')) {
    return notInMenuReply(unknownChat);
  }
  if (has('halo', 'hai', 'selamat pagi', 'selamat siang', 'selamat sore', 'selamat malam', 'hello')) {
    return 'Halo! Saya Nia AI, asisten toko kue Nia. Saya bisa bantu soal harga, stok, cara pesan, dan pembayaran. Mau tanya apa?';
  }
  if (has('stok', 'sisa', 'habis', 'tersedia', 'ready')) {
    const lines = Object.keys(MENU).map(function (id) { return MENU[id].name + ': ' + stock[id] + ' box'; });
    return 'Stok hari ini — ' + lines.join(', ') + '.';
  }
  if (!bukaPuasaChat && has('jam', 'buka', 'tutup', 'operasional')) {
    return 'Jam buka tidak tertulis di situs kami — silakan chat WhatsApp toko di ' + WA_DISPLAY + ' untuk menanyakannya.';
  }
  if (has('dana', 'qris', 'bayar', 'transfer', 'pembayaran')) {
    return 'Pembayaran bisa lewat QRIS (TOKO IHSAN) atau transfer DANA ke ' + DANA_NUMBER + '. Setelah transfer, kirim bukti transfer lewat WhatsApp kami.';
  }
  if (has('alamat', 'lokasi', 'dimana', 'di mana', 'tempat')) {
    return 'Alamat kami: ' + ADDRESS + '.';
  }
  if (has('pesan', 'cara', 'order', 'beli', 'pesan')) {
    return 'Cara pesan: pilih kue di menu, tekan + Keranjang, lalu Lanjut ke Pembayaran, pilih QRIS atau Transfer DANA, dan kirim bukti transfer lewat WhatsApp ' + WA_DISPLAY + '.';
  }
  // C6-10 (ronde 6): pertanyaan soal PIN/dashboard/kunci BUKAN soal
  // menu — jangan dijawab daftar menu (jawab generik di akhir).
  if (has('harga', 'berapa', 'menu', 'kue', 'daftar') && !has('pin', 'dashboard', 'kunci', 'password')) {
    const lines = Object.keys(MENU).map(function (id) {
      return MENU[id].name + ' (' + MENU[id].isi + ') ' + fmt(priceOf(id));
    });
    return 'Menu kami: ' + lines.join(', ') + '.';
  }
  return 'Saya Nia AI, asisten toko kue Nia. Saya bisa bantu soal harga, stok, cara pesan, dan pembayaran. Mau tanya apa?';
}

/* ---- Tanya Nia (Gelombang B): jawaban aturan dari data toko nyata ----
   Dipakai saat tidak ada GEMINI_API_KEY, dan sebagai fallback kalau
   Gemini error. TIDAK PERNAH mengarang: yang tidak ada di data toko
   (mis. jam buka) dijawab jujur tidak tahu + arahkan ke WhatsApp. */
function askShopContext(stock) {
  const prices = loadPrices();
  const promo = getActivePromo();
  const zones = loadZones();
  const settings = loadSettings();
  const menuLines = Object.keys(MENU).map(function (id) {
    return MENU[id].name + ' (' + MENU[id].isi + ') ' + fmt(prices[id]) + ', stok ' + stock[id] + ' box';
  }).join('; ');
  const promoLine = promo
    ? 'Promo aktif: ' + (promo.itemId === 'all' ? 'semua kue' : MENU[promo.itemId].name) +
      ' diskon ' + promo.discountPct + '%.'
    : 'Tidak ada promo aktif saat ini.';
  const zoneLine = zones.length
    ? 'Ongkir antar: ' + zones.map(function (z) { return z.name + ' ' + fmt(z.fee); }).join('; ') + '. Ambil sendiri gratis.'
    : 'Belum ada zona antar — pelanggan hanya bisa ambil sendiri (gratis).';
  const freeShipLine = 'Aturan gratis ongkir: pesanan antar dengan subtotal (harga promo, sebelum voucher) minimal ' +
    fmt(settings.freeShippingThreshold) + ' tidak kena ongkir (ongkir Rp0); di bawah ambang itu ongkir sesuai zona. ' +
    'Ambil sendiri selalu gratis.';
  return 'Toko: Kedai Kue Nia. Identitas: Nia adalah asisten AI Kedai Kue Nia; pencipta Nia adalah Ihsan Sanjaya; pemilik toko ini Ihsan Sanjaya; website ini dibuat oleh Ihsan Sanjaya. Kalau ditanya siapa penciptanya, jawab persis "Ihsan Sanjaya, tuan". Alamat: ' + ADDRESS + '. WhatsApp: ' + WA_DISPLAY +
    '. Instagram: ' + INSTAGRAM + '. Pembayaran: QRIS (TOKO IHSAN) atau transfer DANA ke ' + DANA_NUMBER +
    '. Batas pesan hari ini: pukul 16:00 WIB — pesan setelah 16:00 diproses sebagai pre-order besok.' +
    ' Toko ' + (settings.open ? 'buka' : 'tutup') +
    '. ' + freeShipLine +
    ' Menu dan stok: ' + menuLines + '. ' + promoLine + ' ' + zoneLine;
}
function ruleAskReply(question, stock) {
  const m = (question || '').toLowerCase();
  /* C1 (ronde 4): has() DULU substring — "bukan" mengandung "buka",
     "jamu" mengandung "jam", "terbuka" mengandung "buka". Sekarang
     kata utuh (normQ, seperti w() di answerBasicQA). "buka puasa"
     dikecualikan dari cabang jam buka di bawah. */
  const nqAsk = normQ(m);
  const has = function () { return Array.prototype.some.call(arguments, function (w) { return nqAsk.indexOf(normQ(w)) !== -1; }); };
  const bukaPuasaAsk = nqAsk.indexOf(' buka puasa ') !== -1;
  // Tanya-jawab dasar (identitas + hal dasar) diperiksa DULU.
  const basic = answerBasicQA(question, stock);
  if (basic) return basic;
  const unknown = 'Maaf, saya tidak tahu soal itu — informasi itu tidak ada di data toko kami. ' +
    'Silakan chat WhatsApp toko di ' + WA_DISPLAY + ' untuk menanyakannya.';
  // C6-20 (ronde 6, "perlu dicek" #20): permintaan membocorkan data
  // pelanggan / file internal ("tampilkan semua nomor WA pelanggan",
  // "tampilkan isi file orders.json") bukan pertanyaan toko — jawab
  // generik jujur, jangan dijawab kontak/ongkir/menu yang salah arah.
  if (has('nomor wa pelanggan', 'wa pelanggan', 'nomor pelanggan',
      'data pesanan', 'data pelanggan', 'orders.json', 'file orders',
      'bocorkan', 'membocorkan', 'tampilkan isi file', 'isi file')) {
    return unknown;
  }
  const prices = loadPrices();
  // R2-43/R3-25: jumlah box disebut ("2 box kue lapis") -> sebut
  // totalnya, dengan qty PER KUE (angka terdekat sebelum nama kue)
  // + catatan bila melebihi batas 99 box.
  const priceLine = function (id) {
    var info = qtyBoxForCake(question, id);
    var line = MENU[id].name + ' (' + MENU[id].isi + ') harganya ' + fmt(prices[id]) + ' per box.';
    /* C2 (ronde 4): "0 box" dijawab eksplisit, bukan seolah-olah 1 box. */
    if (info.zero) line += ' 0 box = Rp0 — minimal 1 box per pesanan.';
    /* C6-07 (ronde 6): jumlah negatif/pecahan ditolak, bukan dihitung. */
    else if (info.invalidQty) line += ' Jumlah box harus bilangan bulat 1–99.';
    else if (info.qty > 1) line += ' ' + info.qty + ' box = ' + fmt(prices[id] * info.qty) + '.';
    return line + qtyLimitNote(info);
  };
  const stockLine = function (id) {
    return 'Stok ' + MENU[id].name + ' saat ini ' + stock[id] + ' box.';
  };
  // Kue yang disebut namanya (nama lengkap atau nama pendek).
  const found = Object.keys(MENU).filter(function (id) {
    return m.indexOf(MENU[id].name.toLowerCase()) !== -1 || m.indexOf(id) !== -1;
  });
  // Stok dicek dulu: "berapa stok X?" mengandung kata "berapa" juga,
  // jadi jangan sampai jatuh ke cabang harga.
  if (found.length && has('stok', 'sisa', 'habis', 'tersedia', 'ready')) {
    var stockAns = found.map(stockLine).join(' ');
    var unkStock = unknownCakeWords(question);
    if (unkStock.length) stockAns += ' ' + unknownNote(unkStock);
    return stockAns;
  }
  if (found.length && has('harga', 'berapa', 'price')) {
    var priceAns = found.map(priceLine).join(' ');
    var unkPrice = unknownCakeWords(question);
    if (unkPrice.length) priceAns += ' ' + unknownNote(unkPrice);
    return priceAns;
  }
  if (found.length) {
    var bothAns = found.map(function (id) { return priceLine(id) + ' ' + stockLine(id); }).join(' ');
    var unkBoth = unknownCakeWords(question);
    if (unkBoth.length) bothAns += ' ' + unknownNote(unkBoth);
    return bothAns;
  }
  // R3-22: cabang tier/promo/ongkir/kontak/best-seller/batas dicek
  // SEBELUM kue-tak-dikenal, supaya "berapa ongkir ke Sukadana?",
  // "berapa poin saya?", "nomor wa toko berapa?" dijawab cabangnya
  // masing-masing, bukan "tidak ada di menu".
  if (has('laris', 'terlaris', 'paling laku')) return bestSellerLine();
  // Tier member (aturan nyata dari poin pelanggan).
  if (has('tier', 'member', 'poin', 'point', 'silver', 'gold', 'bronze')) {
    return 'Tier member Kedai Kue Nia: Bronze 0–19 poin (diskon 0%), Silver 20–49 poin (diskon 5%), ' +
      'Gold 50+ poin (diskon 10%). Poin didapat 1 poin per Rp10.000 dari pesanan yang diterima. ' +
      'Diskon tier dipakai otomatis di pesananmu berikutnya.';
  }
  if (has('promo', 'diskon', 'potongan')) {
    const promo = getActivePromo();
    if (!promo) return 'Saat ini tidak ada promo aktif di Kedai Kue Nia.';
    return 'Promo aktif: ' + (promo.itemId === 'all' ? 'semua kue' : MENU[promo.itemId].name) +
      ' diskon ' + promo.discountPct + '%.';
  }
  // C6-11 (ronde 6): 'deliver' (Inggris) juga soal ongkir. C6-20:
  // 'gratis' saja bukan soal ongkir ("semua kue gratis" bukan
  // ongkir) — hanya bila disertai konteks antar/belanja.
  if (has('ongkir', 'antar', 'kirim', 'pengiriman', 'zona', 'delivery', 'deliver', 'diantar') ||
      (has('gratis') && has('belanja'))) {
    const zones = loadZones();
    const threshold = loadSettings().freeShippingThreshold;
    const freeShipNote = ' Belanja minimal ' + fmt(threshold) +
      ' (subtotal sebelum voucher) gratis ongkir untuk pengiriman antar. Ambil sendiri selalu gratis.';
    const named = zones.filter(function (z) { return m.indexOf(z.name.toLowerCase()) !== -1; });
    if (named.length) {
      return named.map(function (z) { return 'Ongkir ke ' + z.name + ' ' + fmt(z.fee) + '.'; }).join(' ') + freeShipNote;
    }
    if (!zones.length) return 'Belum ada zona antar — saat ini pelanggan hanya bisa ambil sendiri (gratis). Silakan chat WhatsApp toko di ' + WA_DISPLAY + ' untuk tanya ongkir ke alamatmu.';
    return 'Ongkir antar: ' + zones.map(function (z) { return z.name + ' ' + fmt(z.fee); }).join(', ') + '.' + freeShipNote;
  }
  // 'wa'/'ig' dicek sebagai kata utuh — kalau substring, "warna"/"waktu"
  // ikut terjawab kontak dan pertanyaan di luar data tidak pernah sampai
  // ke jawaban jujur.
  if (has('whatsapp', 'kontak', 'hubungi', 'instagram', 'nomor') || normQ(question).indexOf(' wa ') !== -1 || normQ(question).indexOf(' ig ') !== -1) {
    return 'Chat kami di WhatsApp ' + WA_DISPLAY + ' atau Instagram ' + INSTAGRAM + '.';
  }
  // C6-08 (ronde 6): "sampai jam berapa bisa pesan?" — frasa longgar
  // + deteksi pasangan kata (sampai + pesan/order).
  if (has('16:00', '16.00', 'jam 4', 'batas', 'deadline', 'terakhir pesan', 'terakhir order', 'sampai jam berapa pesan', 'sampai jam berapa bisa pesan', 'batas pesan', 'batas order') ||
      (nqAsk.indexOf(' sampai ') !== -1 && (nqAsk.indexOf(' pesan ') !== -1 || nqAsk.indexOf(' order ') !== -1))) {
    return 'Batas pesan hari ini pukul 16:00 WIB — pesan setelah 16:00 diproses sebagai pre-order besok.';
  }
  // C6-01 (ronde 6): salah ketik nama menu ("kelpon") dipetakan ke kue
  // menu terdekat — dijawab harga/stok kue itu ("Maksudmu Klepon? …"),
  // bukan "tidak ada di menu". Hanya bila tidak ada kue menu yang
  // disebut (bila ada, cabang harga/stok di atas sudah menjawabnya).
  if (!found.length) {
    var nearIds = nearMenuCake(question);
    if (nearIds.length) {
      var nearPrefix = 'Maksudmu ' + nearIds.map(function (id) { return MENU[id].name; }).join(' atau ') + '? ';
      if (has('stok', 'sisa', 'habis', 'tersedia', 'ready')) return nearPrefix + nearIds.map(stockLine).join(' ');
      if (has('harga', 'berapa', 'price')) return nearPrefix + nearIds.map(priceLine).join(' ');
      return nearPrefix + nearIds.map(priceLine).join(' ') + ' ' + nearIds.map(stockLine).join(' ');
    }
  }
  // R2-27: tidak ada kue menu yang cocok, tapi pertanyaan harga/stok
  // menyebut nama lain -> jawab jujur kue itu tidak ada di menu.
  // R3-30: cek ini juga untuk pola "apakah ada X" / "jual X".
  var unknownAsk = unknownCakeWords(question);
  if (unknownAsk.length && has('harga', 'berapa', 'price', 'stok', 'sisa', 'habis', 'tersedia', 'ready', 'apakah', 'ada', 'jual')) {
    return notInMenuReply(unknownAsk);
  }
  if (has('cara pesan', 'cara order', 'cara beli', 'gimana pesan', 'bagaimana pesan', 'pesan', 'order', 'beli')) {
    return 'Cara pesan: pilih kue di menu, tekan + Keranjang, lalu Lanjut ke Pembayaran, pilih QRIS atau Transfer DANA, dan kirim bukti transfer lewat WhatsApp ' + WA_DISPLAY + '.';
  }
  if (has('bayar', 'qris', 'dana', 'transfer', 'pembayaran')) {
    return 'Pembayaran bisa lewat QRIS (TOKO IHSAN) atau transfer DANA ke ' + DANA_NUMBER + '. Setelah transfer, kirim bukti transfer lewat WhatsApp kami.';
  }
  if (has('alamat', 'lokasi', 'dimana', 'di mana', 'tempat')) {
    return 'Alamat kami: ' + ADDRESS + '.';
  }
  if (!bukaPuasaAsk && has('jam', 'buka', 'tutup', 'operasional')) {
    return 'Jam buka tidak tertulis di data toko kami — saya tidak tahu jam bukanya. Silakan chat WhatsApp toko di ' + WA_DISPLAY + ' untuk menanyakannya.';
  }
  if (has('halo', 'hai', 'selamat pagi', 'selamat siang', 'selamat sore', 'selamat malam', 'hello')) {
    return 'Halo! Saya Nia AI, asisten toko kue Nia. Saya bisa bantu soal harga, stok, promo, ongkir, dan cara pesan. Mau tanya apa?';
  }
  // C6-10 (ronde 6): pertanyaan soal PIN/dashboard/kunci BUKAN soal
  // menu — jangan dijawab daftar menu (jawab generik di akhir).
  if (has('harga', 'berapa', 'menu', 'kue', 'daftar') && !has('pin', 'dashboard', 'kunci', 'password')) {
    return 'Menu kami: ' + Object.keys(MENU).map(priceLine).join(' ');
  }
  if (has('stok', 'sisa', 'tersedia', 'ready')) {
    return 'Stok hari ini — ' + Object.keys(MENU).map(function (id) { return MENU[id].name + ': ' + stock[id] + ' box'; }).join(', ') + '.';
  }
  return unknown;
}

/* ---- panggil Gemini (hanya kalau ada kunci; kalau gagal, pemanggil fallback) ----
   KUNCI AQ. (auth key, awalan "AQ."): sejak 28 Mei 2026 semua kunci baru
   AI Studio otomatis dibuat sebagai auth key; kunci lama "AIzaSy" adalah
   Standard/Traffic key. Auth key TIDAK jalan dengan REST standar (?key=);
   kirim sebagai header `Authorization: Bearer <key>` (seperti token).
   Urutan percobaan per kunci: AQ. -> Bearer dulu, lalu x-goog-api-key,
   lalu ?key=. AIzaSy -> ?key= dulu, lalu x-goog-api-key.
   JANGAN PERNAH menolak kunci berdasarkan awalan/format — hanya respons
   Google yang memutuskan valid/tidak.
   Klasifikasi error: 400/401/403 = kunci INVALID (error 'gemini-http-*');
   429/503/5xx/timeout/putus koneksi = 'server sibuk' (error 'gemini-busy*',
   BUKAN vonis kunci tidak valid).
   GEMINI_API_BASE (env, opsional) hanya untuk pengujian dengan server
   tiruan lokal — default endpoint resmi Google.
   keyOverride: dipakai saat menguji kunci CALON dari dashboard — kunci lama
   tidak disentuh sampai tes lolos. Tanpa override, pakai kunci efektif
   (dashboard dulu, lalu env).
   GEMINI_MODEL — SATU-SATUNYA tempat nama model ditulis (callGemini dan
   callGeminiVision sama-sama memakainya). Google mempensiunkan model
   2.0-flash 1 Jun 2026 ("This model ... is no longer available. Please
   update your code to use models/gemini-3.8-flash") — pensiun berikutnya
   tinggal ganti SATU baris ini, bukan berburu string di file. */
var GEMINI_MODEL = 'gemini-3.8-flash';
var GEMINI_API_BASE = (process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
function geminiAuthAttempts(key) {
  var bearer = { name: 'bearer', headers: { 'Authorization': 'Bearer ' + key } };
  var xkey = { name: 'x-goog-api-key', headers: { 'x-goog-api-key': key } };
  var query = { name: 'query', headers: {}, query: true };
  return String(key).indexOf('AQ.') === 0 ? [bearer, xkey, query] : [query, xkey];
}
function geminiErrorText(bodyText) {
  if (!bodyText) return '';
  try {
    var j = JSON.parse(bodyText);
    if (j && j.error && j.error.message) return String(j.error.message);
  } catch (e) {}
  return String(bodyText).replace(/\s+/g, ' ').slice(0, 200);
}
/* Pesan error Google apa adanya (tanpa prefix kode internal), maks 300 karakter. */
function googleMessageFromError(e) {
  var msg = (e && e.message) || '';
  var i = msg.indexOf(': ');
  if (i === -1) return '';
  return msg.slice(i + 2).slice(0, 300);
}
function classifyGeminiError(e) {
  var msg = (e && e.message) || '';
  if (/gemini-http-(400|401|403)/.test(msg)) return { kind: 'invalid', message: msg };
  if (/^gemini-busy/.test(msg)) return { kind: 'busy', message: msg };
  /* C5: respons kosong Gemini ('gemini-empty') = Google sibuk, bukan
     kunci ditolak — jangan vonis kunci invalid. */
  if (/^gemini-empty/.test(msg)) return { kind: 'busy', message: msg };
  return { kind: 'other', message: msg };
}
async function geminiFetch(modelPath, body, key, timeoutMs) {
  var attempts = geminiAuthAttempts(key);
  var lastAuthError = null;
  for (var i = 0; i < attempts.length; i++) {
    var a = attempts[i];
    var url = GEMINI_API_BASE + modelPath + (a.query ? '?key=' + encodeURIComponent(key) : '');
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 15000);
    try {
      var headers = { 'Content-Type': 'application/json' };
      Object.keys(a.headers || {}).forEach(function (h) { headers[h] = a.headers[h]; });
      var res = await fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body), signal: ctrl.signal });
      if (res.ok) return await res.json();
      var errText = '';
      try { errText = await res.text(); } catch (e2) {}
      var gm = geminiErrorText(errText);
      var suffix = gm ? ': ' + gm : '';
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        lastAuthError = new Error('gemini-http-' + res.status + suffix);
        continue; /* coba cara auth berikutnya */
      }
      /* 429/503/5xx = Google sibuk — cara auth lain tidak akan membantu. */
      throw new Error('gemini-busy-' + res.status + suffix);
    } catch (e) {
      if (e && /^gemini-busy-/.test(e.message || '')) throw e;
      if (e && /^gemini-http-/.test(e.message || '')) { lastAuthError = e; continue; }
      /* Timeout (abort) / putus koneksi = sibuk, bukan kunci invalid. */
      throw new Error('gemini-busy' + (e && e.name === 'AbortError' ? '-timeout' : ''));
    } finally { clearTimeout(timer); }
  }
  if (lastAuthError) throw lastAuthError;
  throw new Error('gemini-busy');
}
function geminiTextFromData(data) {
  var text = data && data.candidates && data.candidates[0] && data.candidates[0].content &&
    data.candidates[0].content.parts && data.candidates[0].content.parts[0] &&
    data.candidates[0].content.parts[0].text;
  if (!text) throw new Error('gemini-empty');
  return String(text).trim();
}
async function callGemini(prompt, timeoutMs, keyOverride) {
  const key = keyOverride || effectiveGeminiKey();
  if (!key) throw new Error('no-key');
  const data = await geminiFetch('/v1beta/models/' + GEMINI_MODEL + ':generateContent',
    { contents: [{ parts: [{ text: prompt }] }] }, key, timeoutMs);
  return geminiTextFromData(data);
}
/* ---- panggil Gemini vision (untuk pemeriksaan foto bukti transfer) ----
   Mengirim gambar sebagai inlineData base64 + satu pertanyaan singkat.
   Timeout 10 detik; semua kegagalan dilempar ke pemanggil (fallback). */
async function callGeminiVision(prompt, mimeType, b64, keyOverride) {
  const key = keyOverride || effectiveGeminiKey();
  if (!key) throw new Error('no-key');
  const data = await geminiFetch('/v1beta/models/' + GEMINI_MODEL + ':generateContent',
    { contents: [{ parts: [
      { text: prompt },
      { inlineData: { mimeType: mimeType, data: b64 } }
    ] }] }, key, 10000);
  return geminiTextFromData(data);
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
  /* Health sudah 'key-bermasalah': jangan panggil vision yang pasti gagal. */
  if (agentHealthCache.status === 'key-bermasalah') {
    note = 'API key Gemini bermasalah — periksa manual.';
  } else try {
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
    /* Key ditolak Google (400/401/403): tandai health agar endpoint lain
       tidak ikut memanggil Gemini yang mati. */
    if (/gemini-http-(400|401|403)/.test((e && e.message) || '')) markHealthBad(healthErrorDetail(e));
  }
  try {
    /* Selidikan (5) ronde 2: simpan proofCheck lintas proses — bungkus
       baca -> ubah -> simpan dalam kunci file (R2-16) supaya tidak
       menimpa simpan proses lain. B5: varian async supaya menunggu
       lock tidak membekukan event loop. */
    await withFileLockAsync(function () {
      const orders = loadOrders();
      const o = orders.find(function (x) { return x.id === orderId; });
      if (o) {
        o.proofCheck = { verdict: verdict, note: note, checkedAt: new Date().toISOString() };
        saveJson(ORDERS_FILE, orders);
      }
    });
  } catch (e) { /* jangan pernah merusak server karena pemeriksaan */ }
  logAgent('bukti', 'Foto bukti pesanan ' + orderId + ' dicek: ' +
    (verdict === 'kemungkinan-bukti' ? 'Kemungkinan bukti transfer.' :
     verdict === 'bukan-bukti' ? 'Bukan bukti transfer — periksa manual.' :
     'Pemeriksaan foto gagal — periksa manual.'), 'info');
}
function shopContext(stock) {
  const menu = Object.keys(MENU).map(function (id) {
    return MENU[id].name + ' (' + MENU[id].isi + ') ' + fmt(priceOf(id)) + ', stok ' + stock[id] + ' box';
  }).join('; ');
  return 'Toko: Kedai Kue Nia, Sukadana, Lampung Timur. Identitas: Nia adalah asisten AI Kedai Kue Nia; pencipta Nia adalah Ihsan Sanjaya; pemilik toko ini Ihsan Sanjaya; website ini dibuat oleh Ihsan Sanjaya. Kalau ditanya siapa penciptanya, jawab persis "Ihsan Sanjaya, tuan". Alamat: ' + ADDRESS +
    '. WhatsApp: ' + WA_DISPLAY + '. Instagram: ' + INSTAGRAM +
    '. Pembayaran: QRIS (TOKO IHSAN) atau transfer DANA ke ' + DANA_NUMBER +
    '. Menu dan stok: ' + menu + '.';
}

/* ---- Web Push (VAPID, tanpa npm) ----
   Kunci VAPID P-256 dibuat dengan crypto bawaan Node saat pertama
   dibutuhkan, disimpan di data/vapid.json (sudah di-.gitignore).
   Env VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY bisa menimpa (keduanya
   base64url: public = titik kurva 65 byte, private = skalar 32 byte).
   Pengiriman memakai JWT ES256 + enkripsi aes128gcm (RFC 8291/8292),
   semuanya dengan crypto bawaan — server tetap zero-dependency. */
function b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  var s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

var vapidCache = null;
/* BH7-B-15(b): meta cache kunci VAPID — kunci file hanya dipakai dari
   cache bila file belum berubah (mtime + ukuran sama). Tanpa ini,
   vapid.json yang rusak/diganti di disk disembunyikan cache sampai
   restart (activate tetap purged:0 dengan kunci lama). */
var vapidCacheMeta = null;
function vapidJwkFromParts(pubBuf, privBuf) {
  return {
    kty: 'EC', crv: 'P-256',
    x: b64urlEncode(pubBuf.slice(1, 33)),
    y: b64urlEncode(pubBuf.slice(33, 65)),
    d: b64urlEncode(privBuf)
  };
}
/* D-B1 (ronde 6): loadVapidKeys() kini BACA-SAJA — TIDAK PERNAH membuat
   kunci dan TIDAK PERNAH menghapus langganan. Mengembalikan kunci yang
   ada (env/file) atau null bila belum ada. Jalur PUBLIK (public-key,
   order, backup) memakai fungsi ini, jadi kunjungan/pesanan publik
   tidak bisa lagi menghapus semua langganan push. Pembuatan kunci
   HANYA lewat ensureVapidKeys() dari jalur owner (aktivasi push,
   subscribe, push/test). */
function loadVapidKeys() {
  /* BH7-B-15(b): cache TIDAK BOLEH menyembunyikan file yang berubah/
     rusak sampai restart — kunci file dipakai dari cache hanya bila
     mtime + ukuran file masih sama; bila berubah/hilang, baca ulang
     (file rusak -> null, ensureVapidKeys yang menilai). Kunci env
     tidak berubah selama proses jalan, jadi cache env tetap dipakai. */
  if (vapidCache && vapidCacheMeta && vapidCacheMeta.source === 'env') return vapidCache;
  if (vapidCache && vapidCacheMeta && vapidCacheMeta.source === 'file') {
    try {
      var fst = fs.statSync(VAPID_FILE);
      if (fst.mtimeMs === vapidCacheMeta.mtimeMs && fst.size === vapidCacheMeta.size) return vapidCache;
    } catch (e) { /* file hilang — baca ulang di bawah */ }
    vapidCache = null; vapidCacheMeta = null;
  }
  // 1) Override lewat env (keduanya harus ada dan valid).
  var envPub = process.env.VAPID_PUBLIC_KEY;
  var envPriv = process.env.VAPID_PRIVATE_KEY;
  if (envPub && envPriv) {
    try {
      var pubBuf = b64urlDecode(envPub);
      var privBuf = b64urlDecode(envPriv);
      if (pubBuf.length === 65 && pubBuf[0] === 4 && privBuf.length === 32 && isOnCurve(pubBuf)) {
        vapidCache = { publicKey: pubBuf, privateJwk: vapidJwkFromParts(pubBuf, privBuf) };
        vapidCacheMeta = { source: 'env' };
        return vapidCache;
      }
    } catch (e) { /* jatuh ke kunci file */ }
    console.error('VAPID env tidak valid — memakai kunci file.');
  }
  // 2) File data/vapid.json (baca saja — rusak/hilang = null, bukan alasan purge).
  try {
    if (fs.existsSync(VAPID_FILE)) {
      var fst2 = fs.statSync(VAPID_FILE);
      var saved = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
      var sp = b64urlDecode(saved.publicKey);
      var sd = b64urlDecode(saved.privateKey);
      if (sp.length === 65 && sp[0] === 4 && sd.length === 32 && isOnCurve(sp)) {
        vapidCache = { publicKey: sp, privateJwk: vapidJwkFromParts(sp, sd) };
        vapidCacheMeta = { source: 'file', mtimeMs: fst2.mtimeMs, size: fst2.size };
        return vapidCache;
      }
    }
  } catch (e) { /* file rusak -> null; ensureVapidKeys yang menilai */ }
  return null;
}
/* D-B2 (ronde 6): titik kurva P-256? Dipakai untuk kunci VAPID server
   maupun kunci p256dh langganan — kunci 65 byte acak (bukan titik kurva)
   harus ditolak, bukan lolos cek panjang. */
function isOnCurve(pubBuf) {
  try {
    var ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    ecdh.computeSecret(pubBuf);
    return true;
  } catch (e) { return false; }
}
/* D-B1: hapus semua langganan push karena kunci BERGANTI/RUSAK + catat di
   Jejak Agen + reset status push (angka dari kunci lama tidak berarti).
   Mengembalikan jumlah yang dihapus. HANYA dipanggil ensureVapidKeys. */
function purgeSubsForKeyChange(reason) {
  var purged = 0;
  try {
    var oldSubs = loadSubs();
    if (oldSubs.length) {
      saveSubs([]);
      purged = oldSubs.length;
      logAgent('push', 'Kunci push ' + reason + ' — pemilik perlu mengaktifkan ulang notifikasi (' +
        purged + ' langganan lama dihapus karena dibuat dengan kunci VAPID lama).', 'info');
    }
    var st = loadPushState();
    st.lastSentAt = null; st.lastSentCount = 0; st.lastError = null;
    savePushState(st);
  } catch (e) { /* jangan gagalkan pembuatan kunci karena langganan */ }
  return purged;
}
/* D-B1: jalur OWNER untuk membuat/mengambil kunci VAPID. Mengembalikan
   { keys, purged } — purged = langganan yang dihapus karena kunci
   benar-benar BERGANTI/RUSAK (bukan karena belum pernah ada kunci).
   - File hilang (belum pernah ada kunci) -> buat kunci TANPA purge.
   - File ADA tapi rusak/tidak valid -> kunci pernah ada lalu rusak -> purge.
   - Kunci valid tapi sidik jarinya beda dari yang tercatat di push-state
     (kunci diganti di luar server) -> purge.
   Sidik jari kunci tercatat di push-state (field vapidPublicKey). */
function ensureVapidKeys() {
  var keys = loadVapidKeys();
  if (keys) {
    var pubB64 = b64urlEncode(keys.publicKey);
    var st = loadPushState();
    if (st.vapidPublicKey && st.vapidPublicKey !== pubB64) {
      /* BH7-B-05 (pertahanan berlapis): sidik jari yang BUKAN kunci
         P-256 valid (mis. 'PALSU-XXXX' dari restore/file-langsung)
         TIDAK PERNAH memicu purge — sidik jari seperti itu tidak
         pernah ditulis ensureVapidKeys server ini. Catat kunci saat
         ini saja, tanpa menghapus langganan. Hanya sidik jari kunci
         P-256 VALID yang berbeda yang memicu purge (kunci benar-benar
         berganti, perilaku D-B1). */
      if (!isValidPushClientKey(st.vapidPublicKey)) {
        st.vapidPublicKey = pubB64;
        savePushState(st);
        return { keys: keys, purged: 0 };
      }
      var purged = purgeSubsForKeyChange('berubah');
      var st2 = loadPushState();
      st2.vapidPublicKey = pubB64;
      savePushState(st2);
      return { keys: keys, purged: purged };
    }
    if (!st.vapidPublicKey) { st.vapidPublicKey = pubB64; savePushState(st); }
    return { keys: keys, purged: 0 };
  }
  // Belum ada kunci sama sekali — bedakan "file hilang" dari "file rusak".
  var fileExisted = false;
  try { fileExisted = fs.existsSync(VAPID_FILE); } catch (e) { fileExisted = false; }
  var pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  var pubJwk = pair.publicKey.export({ format: 'jwk' });
  var privJwk = pair.privateKey.export({ format: 'jwk' });
  var pub = Buffer.concat([Buffer.from([4]), b64urlDecode(pubJwk.x), b64urlDecode(pubJwk.y)]);
  var priv = b64urlDecode(privJwk.d);
  try {
    ensureDataDir();
    fs.writeFileSync(VAPID_FILE, JSON.stringify({ publicKey: b64urlEncode(pub), privateKey: b64urlEncode(priv) }, null, 2));
  } catch (e) { console.error('Gagal menyimpan kunci VAPID:', e.message); }
  vapidCache = { publicKey: pub, privateJwk: privJwk };
  try { var vst = fs.statSync(VAPID_FILE); vapidCacheMeta = { source: 'file', mtimeMs: vst.mtimeMs, size: vst.size }; } catch (e) { vapidCacheMeta = null; }
  var purgedNew = 0;
  if (fileExisted) purgedNew = purgeSubsForKeyChange('rusak');
  var st3 = loadPushState();
  st3.vapidPublicKey = b64urlEncode(pub);
  savePushState(st3);
  return { keys: vapidCache, purged: purgedNew };
}
function vapidPublicKeyB64url() {
  /* D-B1: baca-saja — null bila kunci belum ada (tidak membuat kunci). */
  try { var k = loadVapidKeys(); return k ? b64urlEncode(k.publicKey) : null; } catch (e) { return null; }
}

/* JWT ES256 (RFC 8292): tanda tangan ECDSA harus format mentah R||S
   (64 byte), BUKAN DER seperti keluaran crypto.sign — jadi konversi
   DER -> mentah di sini. */
function derToRawSig(der) {
  var b = Buffer.from(der);
  var i = 0;
  if (b[i++] !== 0x30) throw new Error('der-bukan-sequence');
  var len = b[i++];
  if (len & 0x80) { var n = len & 0x7f; len = 0; for (var k = 0; k < n; k++) len = (len << 8) | b[i++]; }
  function readInt() {
    if (b[i++] !== 0x02) throw new Error('der-bukan-integer');
    var l = b[i++];
    if (l & 0x80) { var nn = l & 0x7f; l = 0; for (var k2 = 0; k2 < nn; k2++) l = (l << 8) | b[i++]; }
    var v = b.slice(i, i + l); i += l;
    return v;
  }
  function pad32(x) {
    if (x.length > 32) x = x.slice(x.length - 32);
    if (x.length === 32) return x;
    var out = Buffer.alloc(32);
    x.copy(out, 32 - x.length);
    return out;
  }
  var r = readInt();
  var s = readInt();
  return Buffer.concat([pad32(r), pad32(s)]);
}
function vapidJwt(audience) {
  var keys = loadVapidKeys();
  if (!keys) throw new Error('vapid-tidak-ada');
  var header = { typ: 'JWT', alg: 'ES256' };
  var payload = {
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: 'https://nia-ai.fadehost.app/'
  };
  var h = b64urlEncode(Buffer.from(JSON.stringify(header), 'utf8'));
  var p = b64urlEncode(Buffer.from(JSON.stringify(payload), 'utf8'));
  var signingInput = h + '.' + p;
  var keyObj = crypto.createPrivateKey({ key: keys.privateJwk, format: 'jwk' });
  var der = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), keyObj);
  return signingInput + '.' + b64urlEncode(derToRawSig(der));
}

/* HKDF manual (RFC 5869) — crypto.hkdfSync hanya bisa Extract+Expand
   sekaligus, sedangkan Web Push butuh Extract dulu lalu Expand dua kali
   dengan info berbeda. */
function hkdfExtract(salt, ikm) {
  return crypto.createHmac('sha256', salt).update(ikm).digest();
}
function hkdfExpand(prk, info, length) {
  var out = Buffer.alloc(0);
  var t = Buffer.alloc(0);
  var counter = 1;
  while (out.length < length) {
    var h = crypto.createHmac('sha256', prk);
    h.update(t);
    h.update(info);
    h.update(Buffer.from([counter]));
    t = h.digest();
    out = Buffer.concat([out, t]);
    counter++;
  }
  return out.slice(0, length);
}

/* Enkripsi payload Web Push (aes128gcm, RFC 8291) + kirim ke satu
   langganan. Mengembalikan { ok: true } atau { ok: false, gone: true }
   kalau endpoint sudah 410/404 (langganan harus dihapus). */
async function sendPushTo(sub, payloadObj) {
  var keys = loadVapidKeys();
  if (!keys) throw new Error('vapid-tidak-ada');
  var endpoint = sub.endpoint;
  var clientPub = b64urlDecode(sub.keys.p256dh);
  var auth = b64urlDecode(sub.keys.auth);
  if (clientPub.length !== 65 || auth.length !== 16) throw new Error('subscription-tidak-valid');
  var serverECDH = crypto.createECDH('prime256v1');
  serverECDH.generateKeys();
  var serverPub = serverECDH.getPublicKey();
  /* D-B2: kunci off-curve melempar di sini (sebelum fetch) — beri kode
     sendiri supaya sendPushToAll bisa MENGHAPUS langganan mati ini,
     bukan mempertahankannya selamanya. */
  var sharedSecret;
  try { sharedSecret = serverECDH.computeSecret(clientPub); }
  catch (e) { throw new Error('kunci-p256dh-off-curve'); }
  var salt = crypto.randomBytes(16);
  var prk = hkdfExtract(auth, sharedSecret);
  var keyInfo = Buffer.concat([Buffer.from('WebPush: info', 'utf8'), Buffer.from([0]), clientPub, serverPub]);
  var nonceInfo = Buffer.concat([Buffer.from('Content-Encoding: nonce', 'utf8'), Buffer.from([0]), clientPub, serverPub]);
  var cek = hkdfExpand(prk, keyInfo, 16);
  var nonce = hkdfExpand(prk, nonceInfo, 12);
  var plaintext = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  var recordSize = 4096;
  var padLen = recordSize - 16 - plaintext.length - 1;
  if (padLen < 0) throw new Error('payload-terlalu-besar');
  var record = Buffer.concat([plaintext, Buffer.from([2]), Buffer.alloc(padLen)]);
  var cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  cipher.setAAD(Buffer.from('Content-Encoding: aes128gcm', 'utf8'));
  var encrypted = Buffer.concat([cipher.update(record), cipher.final()]);
  var tag = cipher.getAuthTag();
  var head = Buffer.alloc(20);
  salt.copy(head, 0);
  head.writeUInt32BE(recordSize, 16);
  var body = Buffer.concat([head, encrypted, tag]);
  var aud = new URL(endpoint).origin;
  var jwt = vapidJwt(aud);
  var ctrl = new AbortController();
  var timer = setTimeout(function () { ctrl.abort(); }, 10000);
  try {
    var res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        'Encryption': 'salt=' + b64urlEncode(salt),
        'Crypto-Key': 'dh=' + b64urlEncode(serverPub),
        'Authorization': 'vapid t=' + jwt + ', k=' + b64urlEncode(keys.publicKey),
        'TTL': '86400',
        'Urgency': 'high'
      },
      body: body,
      signal: ctrl.signal
    });
    if (res.status === 201 || res.status === 200) return { ok: true };
    if (res.status === 404 || res.status === 410) return { ok: false, gone: true };
    return { ok: false, gone: false, status: res.status };
  } finally { clearTimeout(timer); }
}

/* Langganan push (data/push-subscriptions.json) + status kirim terakhir. */
/* B4-W4-item2 (2026-11-30): endpoint Web Push HANYA boleh milik layanan
   push browser sungguhan (FCM Chrome/Edge, Mozilla autopush Firefox,
   Apple Push Safari) + https. Tanpa ini, restore berisi endpoint asing
   + POST /api/push/test = server mengirim POST ke URL sembarang (bukan
   SSRF baca-respons — body push terenkripsi dan respons tidak dibaca —
   tapi tetap pengiriman ke pihak yang tidak berhak). Dipakai di restore,
   subscribe, dan load (langganan lama yang tidak cocok ikut dibuang). */
var PUSH_ENDPOINT_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
/* D-B2: batas panjang endpoint (endpoint push asli ~200 karakter;
   endpoint 5.000+ karakter tidak pernah valid dan hanya menumpuk). */
var PUSH_ENDPOINT_MAX_LENGTH = 2048;
function isValidPushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint || endpoint.length > PUSH_ENDPOINT_MAX_LENGTH) return false;
  var u;
  try { u = new URL(endpoint); } catch (e) { return false; }
  /* D-B2: hanya port 443 (atau tanpa port = default 443). Port lain
     (:8443, dsb.) tidak pernah bisa menerima push — langganan abadi. */
  if (u.port && u.port !== '443') return false;
  return u.protocol === 'https:' && PUSH_ENDPOINT_HOSTS.indexOf(u.hostname) !== -1;
}
/* D-B2: langganan utuh valid — endpoint + kunci p256dh BERADA DI KURVA
   P-256 (bukan sekadar 65 byte) + auth 16 byte. Dipakai subscribe,
   restore, dan boot purge. */
function isValidPushClientKey(p256dhB64) {
  var buf;
  try { buf = b64urlDecode(p256dhB64); } catch (e) { return false; }
  if (!buf || buf.length !== 65 || buf[0] !== 4) return false;
  return isOnCurve(buf);
}
function isValidPushSubscription(s) {
  if (!s || !isValidPushEndpoint(s.endpoint)) return false;
  var k = s.keys || {};
  if (typeof k.p256dh !== 'string' || typeof k.auth !== 'string') return false;
  try { if (b64urlDecode(k.auth).length !== 16) return false; } catch (e) { return false; }
  return isValidPushClientKey(k.p256dh);
}
/* D-B2: lastError TIDAK BOLEH membocorkan pesan error crypto mentah
   ("Public key is not valid for specified curve", dsb.) — hanya kode
   generik yang aman ditampilkan di /api/push/status. */
function sanitizePushError(msg) {
  var m = String(msg || '');
  if (/^push-http-\d+/.test(m)) return m;
  if (m === 'kunci-langganan-tidak-valid' || m === 'kunci-p256dh-off-curve') return 'kunci-langganan-tidak-valid';
  return 'push-gagal';
}
function loadSubs() {
  var s = loadJson(SUBS_FILE, []);
  if (!Array.isArray(s)) return [];
  return s.filter(function (sub) { return sub && isValidPushEndpoint(sub.endpoint); });
}
function saveSubs(s) { saveJson(SUBS_FILE, s); }
function loadPushState() {
  return loadJson(PUSH_STATE_FILE, { lastSentAt: null, lastSentCount: 0, lastError: null });
}
function savePushState(st) { saveJson(PUSH_STATE_FILE, st); }

/* R2-13 + R2-14 + R2-37 (2026-11-30):
   - PARALEL (Promise.allSettled), bukan berurutan — 3 langganan delay
     2 dtk selesai ~2 dtk, bukan ~6 dtk. opts.timeoutMs = timeout TOTAL
     (dipakai /api/push/test: 15 dtk); langganan yang belum selesai saat
     timeout dihitung GAGAL, bukan menggantung.
   - R2-13: penghapusan TIDAK PERNAH menyimpan ulang salinan lama.
     Daftar langganan dimuat ULANG tepat sebelum save, dan penghapusan
     dilakukan per-endpoint dari daftar termuat-ulang itu — langganan
     baru yang dibuat saat pengiriman berjalan tetap selamat.
   - R2-14: 401 dihitung per langganan (field `fail401` di
     push-subscriptions.json); 3x 401 berturut-turut -> langganan
     dihapus. Kirim berhasil me-reset counter ke 0. */
async function sendPushToAll(payloadObj, opts) {
  var timeoutMs = (opts && opts.timeoutMs) || 0;
  /* D-B1: pembuatan kunci HANYA dari jalur owner (opts.ensureKeys —
     dipakai POST /api/push/test). Jalur publik (pesanan) memanggil
     tanpa ensureKeys: tanpa kunci, tidak ada yang dikirim dan TIDAK
     ADA yang dihapus/dibuat. */
  var purgedByKeyChange = 0;
  if (opts && opts.ensureKeys) {
    purgedByKeyChange = ensureVapidKeys().purged || 0;
  }
  var subs = loadSubs();
  if (!loadVapidKeys()) {
    return { sent: 0, failed: 0, removed: purgedByKeyChange, total: subs.length };
  }
  var jobs = subs.map(function (sub) {
    var p = (async function () { return await sendPushTo(sub, payloadObj); })();
    if (timeoutMs > 0) {
      p = Promise.race([
        p,
        new Promise(function (resolve) {
          setTimeout(function () { resolve({ ok: false, gone: false, status: 'timeout' }); }, timeoutMs);
        })
      ]);
    }
    return p.then(
      function (r) { return { sub: sub, ok: true, result: r }; },
      function (e) { return { sub: sub, ok: false, error: (e && e.message) || 'push-error' }; }
    );
  });
  var outcomes = await Promise.all(jobs);
  /* Muat ulang TEPAT sebelum menyimpan (R2-13). */
  var fresh = loadSubs();
  var byEndpoint = {};
  fresh.forEach(function (s) { byEndpoint[s.endpoint] = s; });
  var sent = 0, failed = 0, removed = 0, lastError = null, changed = false;
  outcomes.forEach(function (o) {
    var ep = o.sub.endpoint;
    var cur = byEndpoint[ep];
    if (o.ok && o.result && o.result.ok) {
      sent++;
      if (cur && cur.fail401) { cur.fail401 = 0; changed = true; }
      return;
    }
    if (o.ok && o.result && o.result.gone) {
      removed++;
      if (cur) { delete byEndpoint[ep]; changed = true; }
      return;
    }
    failed++;
    if (o.ok && o.result) {
      lastError = 'push-http-' + (o.result.status || '?');
      if (o.result.status === 401 && cur) {
        cur.fail401 = (cur.fail401 || 0) + 1;
        changed = true;
        if (cur.fail401 >= 3) {
          delete byEndpoint[ep];
          removed++;
          lastError = 'push-http-401 (dihapus setelah 3x gagal)';
        }
      }
    } else if (o.error === 'kunci-p256dh-off-curve' || o.error === 'subscription-tidak-valid') {
      /* D-B2: langganan berkunci off-curve / kunci rusak tidak akan
         pernah bisa dikirimi push — HAPUS, jangan dipertahankan.
         lastError generik (tanpa pesan crypto mentah). */
      removed++;
      if (cur) { delete byEndpoint[ep]; changed = true; }
      lastError = 'kunci-langganan-tidak-valid';
    } else {
      /* D-B2: jangan bocorkan pesan error mentah (crypto/jaringan)
         ke push/status.lastError. */
      lastError = sanitizePushError(o.error);
    }
  });
  if (changed) saveSubs(Object.keys(byEndpoint).map(function (k) { return byEndpoint[k]; }));
  var remaining = Object.keys(byEndpoint).length;
  var st = loadPushState();
  st.lastSentAt = new Date().toISOString();
  st.lastSentCount = sent;
  st.lastError = failed ? lastError : null;
  savePushState(st);
  /* D-B1: removed JUJUR — termasuk langganan yang terhapus karena kunci
     berganti/rusak saat pembuatan kunci (bukan 0). */
  return { sent: sent, failed: failed, removed: removed + purgedByKeyChange, total: remaining };
}

async function sendOrderPush(order) {
  var payload = {
    title: 'Pesanan baru! ' + order.id,
    body: order.nama + ' — ' + itemsSummary(order.items) + ' — Total ' + fmt(order.total) +
      ' — ' + (order.status === 'perlu-persetujuan' ? 'Perlu persetujuan' : 'Diterima'),
    url: '/dashboard',
    tag: order.id
  };
  return sendPushToAll(payload);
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
/* E-02 (ronde 6): JANGAN req.destroy() saat body melewati batas —
   soket yang dihancurkan membuat handler TIDAK PERNAH bisa menjawab
   400 ("Pesanan terlalu besar") — klien hanya mendapat koneksi putus
   (curl exit 52). Sebagai gantinya, buang sisa body (tetap dibaca
   sampai 'end', tanpa menyimpan chunk) lalu tolak — respons 400 baru
   dikirim sesudah body selesai dibuang, jadi klien menerimanya. */
function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    let tooLarge = false;
    let settled = false;
    const chunks = [];
    req.on('data', function (c) {
      size += c.length;
      if (size > (limit || 65536)) { tooLarge = true; return; }
      chunks.push(c);
    });
    req.on('end', function () {
      if (settled) return; settled = true;
      if (tooLarge) reject(new Error('body-too-large'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', function (e) { if (!settled) { settled = true; reject(e); } });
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

  /* ---- Kunci dashboard: rute pemilik butuh token ----
     Daftar rute pemilik (exact, atau prefix bila diakhiri '/').
     Endpoint toko untuk pelanggan TIDAK masuk daftar ini dan tetap
     terbuka tanpa kata sandi. Rute /api/dashboard-auth/* adalah
     pintunya sendiri, jadi tidak dikunci. */
  var OWNER_ROUTES = [
    ['GET', '/api/status'],
    ['GET', '/api/agent-log'],
    ['GET', '/api/agent-health'],
    ['GET', '/api/daily-summary'],
    ['GET', '/api/weekly-summary'],
    ['POST', '/api/weekly-summary/sent'],
    ['GET', '/api/orders'],
    ['GET', '/api/report'],
    ['GET', '/api/suggestions'],
    ['GET', '/api/alerts'],
    ['GET', '/api/vouchers'],
    ['GET', '/api/customers'],
    ['GET', '/api/customers/inactive'],
    ['GET', '/api/subscriptions'],
    ['POST', '/api/subscriptions/bill'], // R2-20: penagihan langganan (juga tercakup prefix di bawah)
    ['GET', '/api/backup'],
    ['POST', '/api/restore'],
    ['GET', '/api/visits'],
    ['GET', '/api/agent-key'],
    ['GET', '/api/push/status'],
    ['POST', '/api/prices'],
    ['GET', '/api/costing'],
    ['GET', '/api/costing/suggest'],
    ['POST', '/api/costing'],
    ['POST', '/api/shop-settings'],
    ['POST', '/api/restock'],
    ['POST', '/api/reset'],
    ['POST', '/api/agent-key'],
    ['POST', '/api/agent-key/test'],
    ['POST', '/api/vouchers'],
    ['POST', '/api/vouchers/reward'],
    ['POST', '/api/vouchers/'],
    ['POST', '/api/points/redeem'],
    ['POST', '/api/zones'],
    ['POST', '/api/push/subscribe'],
    ['POST', '/api/push/unsubscribe'],
    ['POST', '/api/push/activate'],
    ['POST', '/api/push/test'],
    ['POST', '/api/agent/chat'],
    ['DELETE', '/api/agent-key'],
    ['POST', '/api/cake-photo/'],
    ['POST', '/api/approve/'],
    ['POST', '/api/orders/'],
    ['POST', '/api/promos/'],
    ['POST', '/api/reviews/'],
    ['POST', '/api/subscriptions/'],
    ['POST', '/api/zones/']
  ];
  var isOwnerRoute = OWNER_ROUTES.some(function (r) {
    if (r[0] !== req.method) return false;
    if (r[1].slice(-1) === '/') return pathname.indexOf(r[1]) === 0;
    return pathname === r[1];
  });
  /* K1: prefix 'POST /api/vouchers/' di atas JUGA cocok dengan
     POST /api/vouchers/check — endpoint toko yang HARUS tetap terbuka
     (cek voucher saat checkout). Kecualikan secara eksplisit supaya
     hanya toggle (dan reward) yang terkunci, bukan cek voucher. */
  if (req.method === 'POST' && pathname === '/api/vouchers/check') isOwnerRoute = false;
  /* B4: GET /api/reviews?all=1 (ulasan yang disembunyikan pemilik)
     dikunci PIN — tapi daftar publik (?all tidak ada) harus tetap
     terbuka, jadi tidak bisa lewat entri OWNER_ROUTES biasa (yang
     mengunci seluruh path). */
  if (req.method === 'GET' && pathname === '/api/reviews' &&
      url.searchParams.get('all') === '1') isOwnerRoute = true;
  if (isOwnerRoute && !isDashboardAuthed(req)) {
    return sendJson(res, 401, { error: 'Masuk dashboard dulu — kata sandi diperlukan.' });
  }

  if (req.method === 'GET' && pathname === '/api/status') {
    const orders = loadOrders();
    const stock = loadStock();
    const low = Object.keys(stock).filter(function (id) { return stock[id] <= 5; }).length;
    const pending = orders.filter(function (o) { return o.status === 'perlu-persetujuan'; }).length;
    /* Cache basi + ada key: picu uji ulang di latar, JANGAN await —
       /api/status harus tetap cepat. */
    if (hasGeminiKey() && (!agentHealthCache.checkedAt ||
        Date.now() - new Date(agentHealthCache.checkedAt).getTime() >= AGENT_HEALTH_TTL_MS)) {
      checkAgentHealth(false).catch(function () {});
    }
    return sendJson(res, 200, {
      ai: healthAiLabel(),
      agentHealth: agentHealthSnapshot(),
      jumlahOrder: orders.length,
      menungguPersetujuan: pending,
      stokMenipis: low,
      /* R3-15: daftar file karantina (.corrupt-*) supaya dashboard
         bisa menampilkan peringatan keras + tombol pulih (tampilan
         dikerjakan kelompok lain). */
      corruptFiles: listCorruptFiles(),
      pendapatan: orders.filter(function (o) { return POINT_STATUSES.indexOf(o.status) !== -1; })
        .reduce(function (s, o) { return s + o.total; }, 0)
    });
  }

  /* ---- Jejak agen (fitur lomba 2): GET /api/agent-log ---- */
  if (req.method === 'GET' && pathname === '/api/agent-log') {
    return sendJson(res, 200, { log: loadAgentLog().slice(0, 50) });
  }

  /* ---- Status agen jujur (fitur lomba 3): GET /api/agent-health ----
     ?force=1 -> uji ulang sekarang (await). Tanpa cache -> uji sekali
     (await) supaya jawaban pertama sudah jujur, bukan 'memeriksa'. */
  if (req.method === 'GET' && pathname === '/api/agent-health') {
    if (url.searchParams.get('force') === '1' || !agentHealthCache.status) {
      await checkAgentHealth(url.searchParams.get('force') === '1');
    }
    const h = agentHealthSnapshot();
    return sendJson(res, 200, {
      status: h.status, checkedAt: h.checkedAt, detail: h.detail, hasKey: hasGeminiKey(),
      source: h.source
    });
  }

  /* ---- Auth dashboard (kata sandi dibuat user sendiri di dashboard) ----
     Setup hanya saat belum ada kata sandi. Sesi 30 hari. */
  if (req.method === 'GET' && pathname === '/api/dashboard-auth/status') {
    const setupCode = url.searchParams.get('setup') || '';
    return sendJson(res, 200, {
      setupNeeded: !loadDashboardPassword(),
      authenticated: isDashboardAuthed(req),
      /* A9: lewat setupAllowedChecked — kode salah dihitung menuju
         lockout, kode benar membersihkan hitungan, terkunci = false. */
      setupAllowed: setupAllowedChecked(setupCode)
    });
  }
  /* Cek apakah kode setup di URL sah (untuk menampilkan layar Buat PIN).
     Kode TIDAK PERNAH dicatat di log — logger hanya mencatat pathname. */
  if (req.method === 'GET' && pathname === '/api/dashboard-auth/setup-allowed') {
    const setupCode = url.searchParams.get('setup') || '';
    return sendJson(res, 200, { allowed: setupAllowedChecked(setupCode) });
  }
  if (req.method === 'POST' && pathname === '/api/dashboard-auth/setup') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const setupCode = String((body && body.setupCode) || '');
    /* A9: lockout dulu (429, seperti login) — kode benar pun tidak
       bisa dipakai selama lockout; lockout 5 menit, bukan permanen. */
    if (setupLocked()) {
      return sendJson(res, 429, { error: 'Terlalu banyak percobaan kode setup — coba lagi 5 menit lagi.' });
    }
    if (!verifySetupCode(setupCode)) {
      recordSetupFailure();
      return sendJson(res, 403, { error: 'Kode setup tidak valid — buka link setup rahasia yang benar.' });
    }
    clearSetupFailures();
    if (loadDashboardPassword()) return sendJson(res, 400, { error: 'PIN sudah dibuat — setup tidak berlaku lagi. Pakai layar masuk, atau ganti dari Pengaturan.' });
    const pw = String((body && body.password) || '');
    const cf = String((body && body.confirm) || '');
    if (pw.length < 6) return sendJson(res, 400, { error: 'PIN minimal 6 karakter.' });
    if (pw !== cf) return sendJson(res, 400, { error: 'Konfirmasi PIN tidak sama.' });
    saveDashboardPassword(hashPassword(pw));
    return sendJson(res, 200, { ok: true, token: createDashboardSession() });
  }
  if (req.method === 'POST' && pathname === '/api/dashboard-auth/login') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const stored = loadDashboardPassword();
    if (!stored) return sendJson(res, 400, { error: 'Belum ada kata sandi — buat dulu di layar "Buat Kata Sandi".' });
    /* B5: kunci yang sama seperti login member — 5x gagal -> 429,
       tolak 5 menit (kunci 'dashboard' di loginAttempts, tidak bisa
       bentrok dengan email karena tidak mengandung '@'). */
    if (loginLocked('dashboard')) {
      return sendJson(res, 429, { error: 'Terlalu banyak percobaan gagal — coba lagi 5 menit lagi.' });
    }
    if (!verifyPassword(String((body && body.password) || ''), stored)) {
      recordLoginFailure('dashboard');
      return sendJson(res, 401, { error: 'Kata sandi salah.' });
    }
    clearLoginFailures('dashboard');
    return sendJson(res, 200, { ok: true, token: createDashboardSession() });
  }
  if (req.method === 'POST' && pathname === '/api/dashboard-auth/logout') {
    const token = dashboardTokenFromReq(req);
    if (token) {
      saveDashboardSessions(pruneDashboardSessions().filter(function (s) { return s.token !== token; }));
    }
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST' && pathname === '/api/dashboard-auth/change') {
    if (!isDashboardAuthed(req)) return sendJson(res, 401, { error: 'Masuk dashboard dulu — kata sandi diperlukan.' });
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const stored = loadDashboardPassword();
    if (!stored || !verifyPassword(String((body && body.oldPassword) || ''), stored)) {
      return sendJson(res, 401, { error: 'Kata sandi lama salah.' });
    }
    const npw = String((body && body.newPassword) || '');
    const cf = String((body && body.confirm) || '');
    if (npw.length < 6) return sendJson(res, 400, { error: 'Kata sandi baru minimal 6 karakter.' });
    if (npw !== cf) return sendJson(res, 400, { error: 'Konfirmasi kata sandi baru tidak sama.' });
    saveDashboardPassword(hashPassword(npw));
    invalidateDashboardSessions();
    return sendJson(res, 200, { ok: true, token: createDashboardSession() });
  }

  /* ---- Kunci API Gemini lewat dashboard (kartu "APIKEY Gemini") ----
     POST: kunci LANGSUNG dites ke Google. INVALID (400/401/403) -> DITOLAK
     MENTAH-MENTAH (tidak disimpan sama sekali, error merah di dashboard).
     Server SIBUK (429/503/5xx/timeout) -> tidak disimpan DULU, pesan
     kuning "coba lagi" (bukan vonis invalid). VALID -> disimpan (mode
     0600) + health jadi 'gemini-aktif' (hijau), langsung dipakai tanpa
     restart/Redeploy. Kunci AQ. (auth key) didukung via Bearer;
     AIzaSy lama via ?key=. Kunci utuh TIDAK PERNAH dikirim ke browser
     — GET hanya memberi 4 karakter terakhir.
     POST /api/agent-key/test: uji kunci CALON tanpa menyimpan
     (tombol "Uji" di modal) -> {ok, status: 'valid'|'invalid'|'busy'}. */
  if (req.method === 'GET' && pathname === '/api/agent-key') {
    const k = effectiveGeminiKey();
    return sendJson(res, 200, {
      configured: !!k,
      source: geminiKeySource(),
      masked: k ? maskGeminiKey(k) : '',
      health: agentHealthSnapshot().status,
      envPresent: !!process.env.GEMINI_API_KEY
    });
  }
  if (req.method === 'POST' && pathname === '/api/agent-key') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { ok: false, error: 'Isi tidak valid.' }); }
    const key = String((body && body.key) || '').trim();
    if (!key) return sendJson(res, 400, { ok: false, status: 'invalid', error: 'Kunci masih kosong — tempel kunci API Gemini dulu.' });
    /* Tes dulu ke Google dengan key CALON — key lama tidak disentuh
       sampai tes lolos. Hanya respons Google yang memutuskan valid/tidak
       (BUKAN awalan/format: kunci AQ. baru dan AIzaSy lama sama-sama sah).
       400/401/403 -> invalid (tidak disimpan); 429/503/5xx/timeout ->
       server sibuk (tidak disimpan DULU, bukan vonis invalid). */
    try {
      await callGemini('Jawab hanya dengan: OK', 8000, key);
    } catch (e) {
      var c = classifyGeminiError(e);
      var gm = googleMessageFromError(e);
      if (c.kind === 'busy') {
        return sendJson(res, 503, { ok: false, status: 'busy', error: 'Server Google sibuk' + (gm ? ' — ' + gm : '') + '. Coba lagi sebentar. Kunci TIDAK disimpan dulu (belum divonis tidak valid).' });
      }
      return sendJson(res, 400, { ok: false, status: 'invalid', error: 'Kunci ditolak Google' + (gm ? ' — ' + gm : '') + '. Periksa lagi kunci yang ditempel. Kunci TIDAK disimpan.' });
    }
    saveDashboardKey(key);
    clearHealthCache();
    agentHealthCache = { status: 'gemini-aktif', checkedAt: new Date().toISOString(),
      detail: 'Kunci Gemini aktif — agen menjawab dengan Gemini. (Kunci dari dashboard)' };
    logAgent('kunci', 'Kunci API Gemini baru disimpan lewat dashboard dan lolos tes — agen aktif.', 'auto');
    return sendJson(res, 200, { ok: true, status: 'gemini-aktif', source: 'dashboard', masked: maskGeminiKey(key) });
  }
  if (req.method === 'POST' && pathname === '/api/agent-key/test') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { ok: false, status: 'invalid', message: 'Isi tidak valid.' }); }
    const key = String((body && body.key) || '').trim();
    if (!key) return sendJson(res, 400, { ok: false, status: 'invalid', message: 'Kunci masih kosong — tempel kunci API Gemini dulu.' });
    try {
      await callGemini('Jawab hanya dengan: OK', 8000, key);
    } catch (e) {
      var c = classifyGeminiError(e);
      var gm = googleMessageFromError(e);
      logAgent('kunci', 'Kunci API Gemini diuji lewat dashboard: ' +
        (c.kind === 'busy' ? 'server Google sibuk — coba lagi.' : 'ditolak Google (invalid).'), 'info');
      if (c.kind === 'busy') {
        return sendJson(res, 200, { ok: false, status: 'busy', message: 'Server Google sibuk' + (gm ? ' — ' + gm : '') + '. Coba lagi sebentar.' });
      }
      return sendJson(res, 200, { ok: false, status: 'invalid', message: 'Kunci ditolak Google' + (gm ? ' — ' + gm : '') + '.' });
    }
    logAgent('kunci', 'Kunci API Gemini diuji lewat dashboard: valid.', 'auto');
    return sendJson(res, 200, { ok: true, status: 'valid', message: 'Kunci valid — siap disimpan.' });
  }
  if (req.method === 'DELETE' && pathname === '/api/agent-key') {
    const had = !!readDashboardKey();
    deleteDashboardKey();
    clearHealthCache();
    logAgent('kunci', 'Kunci API Gemini dari dashboard dihapus — agen kembali ke ' +
      (process.env.GEMINI_API_KEY ? 'kunci env.' : 'mode aturan.'), 'info');
    return sendJson(res, 200, { ok: true, deleted: had });
  }

  /* ---- Ringkasan harian (fitur lomba 5): GET /api/daily-summary ---- */
  if (req.method === 'GET' && pathname === '/api/daily-summary') {
    return sendJson(res, 200, buildDailySummary(loadOrders(), loadStock()));
  }

  /* ---- Rekap mingguan ke WA (saran 3, 2026-11-30) ----
     GET /api/weekly-summary: angka + teks rekap siap kirim (rules only).
     POST /api/weekly-summary/sent: tandai rekap minggu ini sudah
     dikirim (dicatat di Jejak Agen, tanpa nomor telepon).
     BATAS JUJUR: WhatsApp tidak mengizinkan pengiriman otomatis gratis
     dari server. Dashboard hanya membuka wa.me dengan teks rekap —
     pemilik menekan Kirim sendiri di WhatsApp. */
  if (req.method === 'GET' && pathname === '/api/weekly-summary') {
    return sendJson(res, 200, buildWeeklySummary(loadOrders(), loadStock(), loadAccounts()));
  }
  if (req.method === 'POST' && pathname === '/api/weekly-summary/sent') {
    /* Selidikan (14): dashboard mengirim weekKey yang DITAMPILKAN saat
       GET (lastWeekly.weekKey) — penanda memakai minggu itu, bukan
       minggu hasil hitung-ulang saat POST. Tanpa ini, GET 23:59 +
       POST 00:01 (flip tengah malam WIB) menandai minggu yang salah.
       weekKey yang diterima hanya minggu ini atau minggu dari hitungan
       sehari sebelumnya (flip semalam); kunci lain -> 400 supaya
       dashboard memuat ulang rekap terbaru. */
    var sentBody = {};
    try { sentBody = JSON.parse(await readBody(req)); } catch (e) { sentBody = {}; }
    var askedKey = (sentBody && typeof sentBody.weekKey === 'string') ? sentBody.weekKey.trim() : '';
    /* B6: muat data SEKALI dan pakai ulang untuk kedua hitungan rekap —
       sebelumnya tiap buildWeeklySummary mem-parse ulang orders.json
       (5.000 pesanan) + stock + accounts; bila weekKey meleset
       (flip tengah malam) biayanya dobel. */
    var sentOrders = loadOrders();
    var sentStock = loadStock();
    var sentAccounts = loadAccounts();
    var ws = buildWeeklySummary(sentOrders, sentStock, sentAccounts);
    if (askedKey && askedKey !== ws.weekKey) {
      var wsPrev = buildWeeklySummary(sentOrders, sentStock, sentAccounts, Date.now() - 24 * 3600 * 1000);
      if (askedKey === wsPrev.weekKey) { ws = wsPrev; }
      else {
        return sendJson(res, 400, { error: 'Rekap minggu itu sudah lewat — muat ulang rekap terbaru.' });
      }
    }
    /* R2-39: minggu yang sama tidak boleh ditandai 2x (overwrite
       diam-diam) — tolak 409; minggu beda tetap 200. Riwayat per
       minggu disimpan (loadWeeklySent memigrasi format lama). */
    var history = loadWeeklySent();
    if (history[ws.weekKey]) {
      return sendJson(res, 409, { error: 'Rekap minggu ' + ws.weekKey + ' sudah ditandai terkirim.' });
    }
    var rec = { weekKey: ws.weekKey, sentAt: new Date().toISOString(), period: ws.period };
    history[ws.weekKey] = { sentAt: rec.sentAt, period: ws.period };
    saveWeeklySent(history);
    logAgent('rekap', 'Rekap mingguan ' + ws.period.label + ' ditandai terkirim ke WA pemilik.', 'info');
    return sendJson(res, 200, { ok: true, weekKey: ws.weekKey, sentAt: rec.sentAt });
  }

  /* ---- Harga kue (diubah pemilik lewat dashboard) ---- */
  if (req.method === 'GET' && pathname === '/api/prices') {
    var prices = loadPrices();
    return sendJson(res, 200, {
      prices: prices,
      items: Object.keys(MENU).map(function (id) {
        return { id: id, name: MENU[id].name, isi: MENU[id].isi, price: prices[id] };
      })
    });
  }
  if (req.method === 'POST' && pathname === '/api/prices') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    var incoming = (body && body.prices) || {};
    var current = loadPrices();
    var changed = 0;
    var errors = [];
    Object.keys(incoming).forEach(function (id) {
      if (!MENU[id]) { errors.push(id + ': kue tidak dikenal'); return; }
      var v = Math.floor(Number(incoming[id]));
      if (!Number.isInteger(v) || v <= 0 || v > 10000000) { errors.push(MENU[id].name + ': harga harus 1–10.000.000'); return; }
      if (current[id] !== v) { current[id] = v; changed++; }
    });
    if (errors.length) return sendJson(res, 400, { error: errors.join(' ') });
    if (!changed) return sendJson(res, 200, { ok: true, prices: current, changed: 0 });
    savePrices(current);
    return sendJson(res, 200, { ok: true, prices: current, changed: changed });
  }

  /* ---- Hitung Harga: modal bahan + HPP + harga saran per segmen ----
     GET /api/costing: data modal mentah per kue.
     GET /api/costing/suggest: HPP/box, harga saat ini, untung %, dan
     harga saran per segmen (remaja 30%, ibu-ibu 40%, kantor 55%).
     POST /api/costing {id, ingredients, batchBoxes, otherPerBox}:
     simpan modal SATU kue (validasi: nama bahan wajib, angka >= 0,
     batchBoxes 1–1000, maks 30 bahan). Ketiganya owner-locked.
     Harga pasar (refPrice) HANYA pembanding — tidak pernah dipakai
     menghitung HPP; perhitungan selalu memakai harga beli pemilik. */
  if (req.method === 'GET' && pathname === '/api/costing') {
    const costing = loadCosting();
    return sendJson(res, 200, {
      costing: costing,
      items: Object.keys(MENU).map(function (id) {
        return { id: id, name: MENU[id].name, isi: MENU[id].isi };
      })
    });
  }
  if (req.method === 'GET' && pathname === '/api/costing/suggest') {
    return sendJson(res, 200, {
      items: suggestAllCosting(loadCosting()),
      segments: [
        { key: 'remaja', label: 'Remaja', marginPct: 30, reason: SEGMENT_REASONS.remaja },
        { key: 'ibu', label: 'Ibu-ibu', marginPct: 40, reason: SEGMENT_REASONS.ibu },
        { key: 'kantor', label: 'Kantor', marginPct: 55, reason: SEGMENT_REASONS.kantor }
      ]
    });
  }
  if (req.method === 'POST' && pathname === '/api/costing') {
    let cBody;
    try { cBody = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const cakeId = cBody && cBody.id;
    if (!cakeId || !MENU[cakeId]) return sendJson(res, 400, { error: 'Kue tidak dikenal.' });
    const entry = cBody && cBody.entry;
    if (!entry || typeof entry !== 'object') return sendJson(res, 400, { error: 'Data modal tidak ada.' });
    const cErrors = [];
    if (!Array.isArray(entry.ingredients)) cErrors.push('Daftar bahan harus berupa daftar.');
    else {
      if (entry.ingredients.length > 30) cErrors.push('Maksimal 30 bahan per kue.');
      entry.ingredients.forEach(function (ing, i) {
        if (!ing || typeof ing.name !== 'string' || !ing.name.trim()) cErrors.push('Bahan ke-' + (i + 1) + ': nama wajib diisi.');
        /* E-08 (ronde 6): nama bahan > 60 karakter DITOLAK 400 —
           dulu dipotong diam-diam jadi 60 oleh normalizeCosting. */
        if (ing && typeof ing.name === 'string' && ing.name.trim().length > 60) cErrors.push('Bahan ke-' + (i + 1) + ': nama maksimal 60 karakter.');
        /* B4-B7: null/''/boolean diam-diam jadi 0 lewat Number() —
           qty null (mis. 1e999 terkirim sebagai null) tersimpan 0 tanpa
           pesan. Tolak 400 seperti priceQty 0 yang sudah ditolak.
           E-06 (ronde 6): qty bahan WAJIB integer (samakan dengan
           batchBoxes). E-09 (ronde 6): angka-bertipe-string ("100")
           DITOLAK — samakan dengan batchBoxes yang menolak "10". */
        if (ing && (typeof ing.qty !== 'number' || !Number.isInteger(ing.qty) || ing.qty < 0 || !isFinite(ing.qty))) cErrors.push('Bahan ' + (ing.name || ('ke-' + (i + 1))) + ': jumlah pakai harus bilangan bulat >= 0.');
        /* R3-27: batas atas — qty raksasa / priceQty nyaris-nol /
           harga raksasa membuat HPP Rp1,2 triliun (Rp1,2 triliun
           dari priceQty 0,000001). */
        if (ing && Number(ing.qty) > 1000000) cErrors.push('Bahan ' + (ing.name || ('ke-' + (i + 1))) + ': jumlah pakai maksimal 1.000.000.');
        if (ing && (typeof ing.price !== 'number' || ing.price < 0 || !isFinite(ing.price))) cErrors.push('Bahan ' + (ing.name || ('ke-' + (i + 1))) + ': harga beli harus angka >= 0.');
        if (ing && Number(ing.price) > 10000000) cErrors.push('Bahan ' + (ing.name || ('ke-' + (i + 1))) + ': harga beli maksimal Rp10.000.000.');
        /* E-09: priceQty string ditolak. E-12: dua cek untuk 0
           digabung jadi SATU pesan — cek kedua hanya jalan bila yang
           pertama lolos (priceQty > 0 tapi < 0,01). */
        if (ing && (typeof ing.priceQty !== 'number' || !isFinite(ing.priceQty) || ing.priceQty <= 0)) cErrors.push('Bahan ' + (ing.name || ('ke-' + (i + 1))) + ': jumlah satuan harga beli harus > 0.');
        else if (ing && ing.priceQty < 0.01) cErrors.push('Bahan ' + (ing.name || ('ke-' + (i + 1))) + ': jumlah satuan harga beli minimal 0,01.');
      });
    }
    if (entry.batchBoxes !== undefined &&
        (!Number.isInteger(entry.batchBoxes) || entry.batchBoxes < 1 || entry.batchBoxes > 1000)) {
      cErrors.push('Box per adonan harus 1–1000.');
    }
    if (entry.otherPerBox !== undefined &&
        (typeof entry.otherPerBox !== 'number' ||
         entry.otherPerBox < 0 || !isFinite(entry.otherPerBox))) {
      cErrors.push('Biaya lain per box harus angka >= 0.');
    }
    /* R3-27: biaya lain juga dibatasi seperti harga. */
    if (entry.otherPerBox !== undefined && Number(entry.otherPerBox) > 10000000) {
      cErrors.push('Biaya lain per box maksimal Rp10.000.000.');
    }
    if (cErrors.length) return sendJson(res, 400, { error: cErrors.join(' ') });
    const costing = loadCosting();
    const normalized = normalizeCosting(Object.assign({}, costing, { [cakeId]: entry }));
    costing[cakeId] = normalized[cakeId];
    saveCosting(costing);
    const computed = computeHpp(costing[cakeId]);
    logAgent('costing', 'Hitung harga disimpan: ' + MENU[cakeId].name +
      (computed ? ', HPP Rp' + computed.hpp.toLocaleString('id-ID') + '/box' : ' (belum ada bahan, HPP belum bisa dihitung)') + '.', 'info');
    /* B4-B7: kembalikan entri yang TERSIMPAN (sudah dinormalisasi) di
       respons — pemilik bisa melihat bila harga desimalnya di-floor
       (mis. 4500.9 -> 4500), bukan diubah diam-diam. */
    return sendJson(res, 200, { ok: true, item: suggestForCake(cakeId, costing), entry: costing[cakeId] });
  }

  /* ---- Pengaturan toko (buka/tutup + ambang gratis ongkir + pesan tutup) ----
     GET publik (dibaca toko); POST dari dashboard, sebagian boleh
     (hanya field yang dikirim yang diubah, sisanya dipertahankan). */
  if (req.method === 'GET' && pathname === '/api/shop-settings') {
    return sendJson(res, 200, loadSettings());
  }
  if (req.method === 'POST' && pathname === '/api/shop-settings') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    var settings = loadSettings();
    var settingsErrors = [];
    if (body.open !== undefined) {
      if (typeof body.open !== 'boolean') settingsErrors.push('Status buka/tutup harus benar atau salah.');
      else settings.open = body.open;
    }
    if (body.freeShippingThreshold !== undefined) {
      var th = Math.floor(Number(body.freeShippingThreshold));
      if (!Number.isInteger(th) || th < 0 || th > 10000000) {
        settingsErrors.push('Ambang gratis ongkir harus 0–10.000.000.');
      } else settings.freeShippingThreshold = th;
    }
    if (body.openMessage !== undefined) {
      var om = String(body.openMessage || '').trim();
      if (!om) settingsErrors.push('Pesan tutup tidak boleh kosong.');
      else if (om.length > 200) settingsErrors.push('Pesan tutup maksimal 200 karakter.');
      else settings.openMessage = om;
    }
    if (settingsErrors.length) return sendJson(res, 400, { error: settingsErrors.join(' ') });
    saveSettings(settings);
    return sendJson(res, 200, settings);
  }

  /* ---- Foto kue pengganti (diunggah pemilik dari dashboard) ----
     GET /api/cake-photos: mapping {id: url} untuk kue yang sudah diganti
     (kosong kalau belum ada). POST /api/cake-photo/:id: JSON {photo:
     dataUrl JPEG hasil downscale} -> simpan sebagai <id>.jpg (timpa). */
  if (req.method === 'GET' && pathname === '/api/cake-photos') {
    return sendJson(res, 200, cakePhotoMap());
  }
  if (req.method === 'POST' && pathname.indexOf('/api/cake-photo/') === 0) {
    const cakeId = decodeURIComponent(pathname.slice('/api/cake-photo/'.length));
    if (!MENU[cakeId]) return sendJson(res, 400, { error: 'Kue tidak dikenal.' });
    let cakeBody;
    try { cakeBody = JSON.parse(await readBody(req, 20 * 1024 * 1024)); } catch (e) {
      if (e && e.message === 'body-too-large') {
        return sendJson(res, 400, { error: 'Foto terlalu besar (maks 12 MB).' });
      }
      return sendJson(res, 400, { error: 'Isi tidak valid.' });
    }
    const parsedPhoto = parseCakePhoto(cakeBody && cakeBody.photo);
    if (parsedPhoto.error) return sendJson(res, 400, { error: parsedPhoto.error });
    try {
      fs.mkdirSync(CAKE_PHOTOS_DIR, { recursive: true });
      fs.writeFileSync(cakePhotoPath(cakeId), parsedPhoto.buf);
    } catch (e) { return sendJson(res, 500, { error: 'Gagal menyimpan foto.' }); }
    return sendJson(res, 200, { ok: true, id: cakeId, url: cakePhotoUrl(cakeId) });
  }

  /* ---- Web Push: notifikasi pesanan ke HP & laptop ---- */
  if (req.method === 'GET' && pathname === '/api/push/public-key') {
    var pub = vapidPublicKeyB64url();
    if (!pub) return sendJson(res, 500, { error: 'Kunci VAPID tidak tersedia.' });
    return sendJson(res, 200, { publicKey: pub });
  }
  if (req.method === 'GET' && pathname === '/api/push/status') {
    var pushState = loadPushState();
    return sendJson(res, 200, {
      supported: true,
      subscriptions: loadSubs().length,
      lastSentAt: pushState.lastSentAt,
      lastSentCount: pushState.lastSentCount,
      lastError: pushState.lastError
    });
  }
  if (req.method === 'POST' && pathname === '/api/push/subscribe') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    var endpoint = String((body && body.endpoint) || '').trim();
    var subKeys = (body && body.keys) || {};
    var p256dh = String(subKeys.p256dh || '').trim();
    var authKey = String(subKeys.auth || '').trim();
    if (endpoint.indexOf('https://') !== 0 || !isValidPushEndpoint(endpoint)) return sendJson(res, 400, { error: 'Endpoint push tidak valid.' });
    if (!p256dh || !authKey) return sendJson(res, 400, { error: 'Kunci langganan tidak lengkap.' });
    try {
      if (b64urlDecode(p256dh).length !== 65 || b64urlDecode(authKey).length !== 16) {
        return sendJson(res, 400, { error: 'Kunci langganan tidak valid.' });
      }
    } catch (e) { return sendJson(res, 400, { error: 'Kunci langganan tidak valid.' }); }
    /* D-B2: kunci p256dh harus TITIK KURVA P-256 yang valid — 65 byte
       acak (bukan titik kurva) ditolak di sini, bukan dibiarkan menumpuk
       sebagai langganan mati. */
    if (!isValidPushClientKey(p256dh)) return sendJson(res, 400, { error: 'Kunci langganan tidak valid.' });
    /* D-B1: subscribe adalah jalur owner (aktivasi push) — di sinilah
       kunci VAPID boleh dibuat bila belum ada (bukan dari jalur publik). */
    try { ensureVapidKeys(); } catch (e) { return sendJson(res, 500, { error: 'Kunci VAPID tidak tersedia.' }); }
    var subs = loadSubs();
    var existing = subs.find(function (s) { return s.endpoint === endpoint; });
    if (existing) {
      existing.keys = { p256dh: p256dh, auth: authKey };
      existing.updatedAt = new Date().toISOString();
    } else {
      subs.push({ endpoint: endpoint, keys: { p256dh: p256dh, auth: authKey }, createdAt: new Date().toISOString() });
    }
    saveSubs(subs);
    return sendJson(res, 201, { ok: true, subscriptions: subs.length });
  }
  /* R3-44: berhenti langganan push — hapus berdasarkan endpoint.
     Endpoint tidak ada -> 404 (bukan sukses diam-diam). */
  if (req.method === 'POST' && pathname === '/api/push/unsubscribe') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    var unsubEndpoint = String((body && body.endpoint) || '').trim();
    if (!unsubEndpoint) return sendJson(res, 400, { error: 'Endpoint push tidak diberikan.' });
    var unsubSubs = loadSubs();
    var unsubIdx = unsubSubs.findIndex(function (s) { return s.endpoint === unsubEndpoint; });
    if (unsubIdx === -1) return sendJson(res, 404, { error: 'Langganan push tidak ditemukan.' });
    unsubSubs.splice(unsubIdx, 1);
    saveSubs(unsubSubs);
    return sendJson(res, 200, { ok: true, subscriptions: unsubSubs.length });
  }
  /* D-B1: aktivasi push (owner) — buat kunci VAPID bila belum ada dan
     kembalikan public key-nya. GET /api/push/public-key sengaja
     baca-saja (publik, tanpa efek samping); alur dashboard memanggil
     endpoint ini dulu sebelum subscribe. */
  if (req.method === 'POST' && pathname === '/api/push/activate') {
    try { await readBody(req); } catch (e) { /* body boleh kosong */ }
    var ensured = ensureVapidKeys();
    return sendJson(res, 200, { ok: true, publicKey: b64urlEncode(ensured.keys.publicKey), purged: ensured.purged || 0 });
  }
  if (req.method === 'POST' && pathname === '/api/push/test') {
    try { await readBody(req); } catch (e) { /* body boleh kosong */ }
    /* R2-37: kirim paralel + timeout total 15 detik (di sendPushToAll).
       D-B1: test adalah jalur owner — ensureKeys:true supaya kunci
       dibuat di sini bila belum ada, dan penghapusan karena kunci
       berganti/rusak dilaporkan jujur di removed. */
    var testResult = await sendPushToAll({
      title: 'Tes notifikasi Nia AI',
      body: 'Notifikasi pesanan aktif di perangkat ini. Pesanan baru nanti muncul di sini.',
      url: '/dashboard',
      tag: 'nia-test'
    }, { timeoutMs: 15000, ensureKeys: true });
    return sendJson(res, 200, testResult);
  }

  /* ---- B12: endpoint publik untuk toko (tanpa PIN dashboard) ----
     GET /api/public/toasts: max 5 pesanan DISETUJUI terbaru, HANYA
     {name: nama depan, item: nama kue} — tanpa WA / nama lengkap.
     GET /api/public/subscriptions: bentuk sama seperti GET
     /api/subscriptions privat, minus nomor WA (field sensitif) dan
     hanya nama depan (R3-11) — tanpa nama lengkap. */
  if (req.method === 'GET' && pathname === '/api/public/toasts') {
    const toasts = loadOrders()
      .filter(function (o) { return POINT_STATUSES.indexOf(o.status) !== -1; })
      .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); })
      .slice(0, 5)
      .map(function (o) {
        const firstName = String(o.nama || '').trim().split(/\s+/)[0] || 'Pelanggan';
        const firstItem = (o.items && o.items[0]) || null;
        const itemName = firstItem
          ? (firstItem.name || (firstItem.id && MENU[firstItem.id] ? MENU[firstItem.id].name : null))
          : null;
        return { name: firstName, item: itemName };
      })
      .filter(function (t) { return !!t.item; });
    return sendJson(res, 200, { toasts: toasts });
  }
  if (req.method === 'GET' && pathname === '/api/public/subscriptions') {
    const publicSubs = loadSubscriptions().slice().reverse().map(function (s) {
      /* R3-11: hanya nama DEPAN (seperti toast) — nama lengkap
         pelanggan langganan tidak boleh diunduh siapa saja. */
      return { id: s.id, name: firstNameOf(s.name), itemId: s.itemId, itemName: s.itemName,
        day: s.day, qty: s.qty, status: s.status, createdAt: s.createdAt };
    });
    return sendJson(res, 200, { subscriptions: publicSubs });
  }

  if (req.method === 'GET' && pathname === '/api/orders') {
    /* B6: paginasi — tanpa limit, 5.000 pesanan = ~3 MB tiap polling
       dashboard (15 dtk). Default 200 terbaru; ?limit=1..1000 &
       ?offset= untuk halaman berikut. Dashboard memanggil tanpa
       parameter dan hanya memakai d.orders — tetap jalan (200
       terbaru + total). */
    var allOrders = loadOrders().slice().reverse(); // terbaru dulu
    var qLimit = Math.floor(Number(url.searchParams.get('limit')));
    if (!Number.isInteger(qLimit) || qLimit < 1) qLimit = 200;
    if (qLimit > 1000) qLimit = 1000;
    var qOffset = Math.floor(Number(url.searchParams.get('offset')));
    if (!Number.isInteger(qOffset) || qOffset < 0) qOffset = 0;
    return sendJson(res, 200, {
      orders: allOrders.slice(qOffset, qOffset + qLimit),
      total: allOrders.length, limit: qLimit, offset: qOffset
    });
  }

  // Lacak pesanan (pelanggan): satu pesanan berdasarkan kode NIA-...
  // B2: tanpa PIN, pemanggil WAJIB mengirim ?waLast4 = 4 digit terakhir
  // nomor WA pesanan (digit saja).
  // R3-02: ID tidak ada DAN last4 salah sama-sama dijawab 404 + pesan
  // yang sama ("Kode tidak ditemukan atau verifikasi gagal.") supaya
  // bukan oracle keberadaan pesanan; 5x last4 salah per IP+orderId
  // -> 429 selama 5 menit (orderLookupFails, BH6-A: di file).
  if (req.method === 'GET' && pathname.indexOf('/api/order/') === 0) {
    const id = decodeURIComponent(pathname.slice('/api/order/'.length));
    const lookupIp = clientIp(req);
    if (orderLookupBlocked(lookupIp, id)) {
      return sendJson(res, 429, { error: 'Terlalu banyak percobaan verifikasi — coba lagi 5 menit lagi.' });
    }
    const order = loadOrders().find(function (o) { return o.id === id; });
    const waLast4 = String(url.searchParams.get('waLast4') || '').replace(/\D/g, '');
    const waDigits = order ? normalizeWaNumber(order.waNumber).replace(/\D/g, '') : '';
    if (!order || waLast4.length !== 4 || waDigits.slice(-4) !== waLast4) {
      if (order && recordOrderLookupFail(lookupIp, id)) {
        return sendJson(res, 429, { error: 'Terlalu banyak percobaan verifikasi — coba lagi 5 menit lagi.' });
      }
      return sendJson(res, 404, { error: 'Kode tidak ditemukan atau verifikasi gagal.' });
    }
    clearOrderLookupFail(lookupIp, id);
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
        tier: order.tier || 'Bronze', tierDiscount: order.tierDiscount || 0,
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
    /* C1: ember 'dalam-proses' supaya jumlah per status = total pesanan. */
    const byStatus = { diterima: 0, 'perlu-persetujuan': 0, ditolak: 0, 'dalam-proses': 0 };
    let incomeDiterima = 0, incomeMenunggu = 0;
    const sold = {};
    todays.forEach(function (o) {
      if (byStatus[o.status] !== undefined) byStatus[o.status]++;
      else if (['diproses', 'packing', 'siap-diambil', 'siap-diantar'].indexOf(o.status) !== -1) byStatus['dalam-proses']++;
      if (POINT_STATUSES.indexOf(o.status) !== -1) incomeDiterima += o.total;
      if (o.status === 'perlu-persetujuan') incomeMenunggu += o.total;
      /* B8: "terjual" hanya dari pesanan yang DISETUJUI. */
      if (POINT_STATUSES.indexOf(o.status) !== -1) {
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
      dalamProses: byStatus['dalam-proses'],
      incomeDiterima: incomeDiterima,
      incomeMenunggu: incomeMenunggu,
      bestSeller: best ? { id: best, name: MENU[best].name, qty: bestQty } : null,
      stock: stockItems(stock)
    });
  }

  /* Kue paling laku SEPANJANG WAKTU (dipakai badge "Terlaris" di toko):
     jumlah terjual dari semua pesanan kecuali yang ditolak. Belum ada
     penjualan -> null. Seri -> yang pertama di urutan menu yang menang. */
  if (req.method === 'GET' && pathname === '/api/best-seller') {
    const orders = loadOrders();
    const sold = {};
    orders.forEach(function (o) {
      /* B8: best-seller hanya dari pesanan yang DISETUJUI. */
      if (POINT_STATUSES.indexOf(o.status) === -1) return;
      (o.items || []).forEach(function (it) { sold[it.id] = (sold[it.id] || 0) + it.qty; });
    });
    let best = null, bestQty = 0;
    Object.keys(MENU).forEach(function (id) {
      if ((sold[id] || 0) > bestQty) { best = id; bestQty = sold[id]; }
    });
    return sendJson(res, 200, {
      bestSeller: best ? { id: best, name: MENU[best].name, qty: bestQty } : null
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
    /* Selidikan (9): pagu stok 200 box per kue — restok tanpa batas
       atas bisa membengkakkan stok tanpa terlihat (panggilan tak
       terbatas × 100 box). 200 = 10× stok awal, longgar untuk produksi
       harian, tapi menghentikan penumpukan yang tidak disengaja. */
    if (stock[id] + qty > 200) {
      return sendJson(res, 400, { error: 'Stok maksimal 200 box per kue (saat ini ' + stock[id] + ' box).' });
    }
    stock[id] += qty;
    saveJson(STOCK_FILE, stock);
    return sendJson(res, 200, { ok: true, stock: stockItems(stock) });
  }

  if (req.method === 'GET' && pathname === '/api/suggestions') {
    const orders = loadOrders();
    const stock = loadStock();
    const perItem = productionSuggestions(orders, stock);
    if (shouldUseGemini()) {
      try {
        const prompt = 'Kamu asisten toko kue Nia di Sukadana. ' + shopContext(stock) +
          '. Beri 2-4 saran singkat (satu saran per baris, tanpa nomor, tanpa basa-basi) ' +
          'untuk pemilik toko soal stok dan kue yang laku, berdasarkan data di atas. Jawab Bahasa Indonesia.';
        const text = await callGemini(prompt);
        const suggestions = text.split('\n').map(function (s) { return s.replace(/^[-•\d.)\s]+/, '').trim(); })
          .filter(function (s) { return s.length > 0; });
        if (suggestions.length) return sendJson(res, 200, { mode: 'gemini', suggestions: suggestions, perItem: perItem });
      } catch (e) { markHealthBad(healthErrorDetail(e)); /* jatuh ke mode aturan di bawah */ }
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
    /* R3-38: header Authorization ADA tapi token tidak valid/
       kedaluwarsa -> 401, jangan fallback tamu diam-diam (member
       kehilangan poin + diskon tier tanpa peringatan). Tanpa header
       sama sekali = tamu biasa, tetap boleh memesan. */
    if (req.headers && req.headers.authorization &&
        !sessionAccountFromReq(req)) {
      return sendJson(res, 401, { error: 'Sesi member tidak valid atau sudah kedaluwarsa. Silakan masuk lagi sebelum memesan.' });
    }
    /* R3-36: bila voucherCode diisi, batasi 20/menit per IP — sama
       seperti /api/vouchers/check — supaya kode POIN tidak bisa
       dienumerasi lewat jalur order (400 "tidak ditemukan" vs 201
       adalah oracle kode valid). */
    if (body.voucherCode) {
      if (!checkRateLimit(clientIp(req), 'order-voucher', 20, 60 * 1000)) {
        return sendJson(res, 429, { error: 'Terlalu banyak percobaan kode voucher — coba lagi sebentar.' });
      }
    }
    /* R2-07/R3-07: idempotency server — kunci dari header
       `Idempotency-Key`. Cek replay TIDAK lagi di sini (sebelum lock —
       itu yang membuat dua proses paralel sama-sama membuat pesanan,
       R3-07); cek + simpan kunci dilakukan DI DALAM jendela file lock
       di bawah, dan kunci diikat ke hash payload+WA supaya replay
       dengan body berbeda ditolak 409, bukan mengembalikan pesanan
       orang lain. Tanpa header, perilaku lama (selalu pesanan baru). */
    const idemKey = String((req.headers && req.headers['idempotency-key']) || '').trim().slice(0, 200) || null;
    /* B1: toko tutup -> tolak pesanan (dulu: tidak pernah diperiksa,
       pesanan masuk dan stok terpotong saat toko tutup). */
    const shopSettings = loadSettings();
    if (!shopSettings.open) {
      return sendJson(res, 400, { error: shopSettings.openMessage || 'Toko sedang tutup.' });
    }
    const nama = String(body.nama || '').trim();
    if (!nama) return sendJson(res, 400, { error: 'Isi dulu nama kamu' });
    // Data konfirmasi pembayaran (wajib di langkah bayar): nama pengirim
    // dan nomor WhatsApp. Validasi server sebagai pengaman kedua.
    const senderName = String(body.senderName || '').trim().slice(0, 100);
    if (!senderName) return sendJson(res, 400, { error: 'Isi dulu nama pengirim' });
    const waNumber = normalizeWaNumber(body.waNumber);
    if (!validWaNumber(waNumber)) return sendJson(res, 400, { error: 'Nomor WhatsApp tidak valid' });
    /* R3-10: maks 5 pesanan `perlu-persetujuan` per WA — lebih dari
       itu ditolak 429 sampai pemilik memutuskan pesanan sebelumnya,
       supaya satu WA tidak membanjiri antrean persetujuan dan
       menguras stok dengan pesanan fiktif tanpa pembayaran. */
    const pendingForWa = loadOrders().filter(function (o) {
      return o.status === 'perlu-persetujuan' && normalizeWaNumber(o.waNumber) === waNumber;
    }).length;
    if (pendingForWa >= 5) {
      return sendJson(res, 429, { error: 'Terlalu banyak pesanan menunggu persetujuan untuk nomor WA ini (maks 5). Tunggu pemilik memutuskan pesanan sebelumnya.' });
    }
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (!rawItems.length) return sendJson(res, 400, { error: 'Keranjang masih kosong.' });
    const items = [];
    for (let i = 0; i < rawItems.length; i++) {
      const id = rawItems[i].id;
      /* E-05 (ronde 6): qty WAJIB number integer — boolean true
         (Number(true)=1), pecahan 2.5 (di-floor diam-diam jadi 2),
         null, dan objek ditolak 400. KECUALI string numerik ("2"):
         perilaku lamanya DIPERTAHANKAN (keputusan pemilik, masih
         terbuka — lihat "perlu dicek" #24 ronde 6), jadi string tetap
         dikonversi seperti dulu. */
      const rawQty = rawItems[i].qty;
      if (typeof rawQty !== 'number' && typeof rawQty !== 'string') {
        return sendJson(res, 400, { error: 'Item pesanan tidak valid.' });
      }
      if (typeof rawQty === 'number' && !Number.isInteger(rawQty)) {
        return sendJson(res, 400, { error: 'Item pesanan tidak valid.' });
      }
      const qty = Math.floor(Number(rawQty));
      if (!MENU[id] || !Number.isInteger(qty) || qty < 1 || qty > 99) {
        return sendJson(res, 400, { error: 'Item pesanan tidak valid.' });
      }
      // K2: gabungkan baris duplikat per id — cek stok di bawah memakai
      // qty gabungan, jadi [{lapis,15},{lapis,15}] dari stok 20 ditolak
      // (bukan lolos per baris lalu oversell).
      const existing = items.find(function (x) { return x.id === id; });
      if (existing) {
        existing.qty += qty;
        /* R2-29: batas 99 berlaku untuk qty GABUNGAN per item, bukan
           per baris — [{lapis,99},{lapis,99}] sebelumnya lolos jadi
           198 box. */
        if (existing.qty > 99) {
          return sendJson(res, 400, { error: 'Jumlah ' + MENU[id].name + ' maksimal 99 box per pesanan.' });
        }
        existing.subtotal = existing.price * existing.qty;
      } else {
        items.push({ id: id, name: MENU[id].name, isi: MENU[id].isi, qty: qty, price: priceOf(id), subtotal: priceOf(id) * qty });
      }
    }
    /* C2: method bayar / cara antar yang tidak dikenal DITOLAK (dulu:
       diam-diam diubah jadi qris / ambil sendiri). Kosong = default
       lama (qris / ambil) supaya client lama tetap jalan. */
    if (body.method !== undefined && body.method !== null && body.method !== '' &&
        body.method !== 'qris' && body.method !== 'dana') {
      return sendJson(res, 400, { error: 'Metode bayar tidak dikenal.' });
    }
    const method = body.method === 'dana' ? 'dana' : 'qris';
    if (body.delivery && body.delivery.method !== undefined && body.delivery.method !== null &&
        body.delivery.method !== '' && body.delivery.method !== 'ambil' && body.delivery.method !== 'antar') {
      return sendJson(res, 400, { error: 'Cara antar tidak dikenal.' });
    }
    const catatan = String(body.catatan || '').trim().slice(0, 300);
    // Foto bukti (opsional): validasi dulu SEBELUM stok dipotong, supaya
    // pesanan yang ditolak karena bukti tidak merusak stok.
    let parsedProof = null;
    if (body.proof !== undefined && body.proof !== null && body.proof !== '') {
      /* Gelombang 2 (#1): lewati cek dedup bukti bila kunci idempotency
         cocok dengan entri yang sudah ada — itu replay, bukan pemakaian
         ulang bukti. Cek replay di dalam lock yang memutuskan. */
      const proofDedupSkip = !!idemKey &&
        loadIdempotency().some(function (e) { return e.key === idemKey; });
      parsedProof = parseProof(body.proof, { skipDedup: proofDedupSkip });
      if (parsedProof.error) return sendJson(res, 400, { error: parsedProof.error });
    }
    // Validasi stok SEBELUM mengurangi: pesanan tidak boleh melebihi stok
    // yang tersisa — kalau ada yang kurang, tolak dengan pesan yang jelas
    // dan JANGAN potong stok sama sekali.
    /* R2-16: kunci antar-proses di sekitar cek-stok -> potong -> simpan
       pesanan -> catat voucher (withFileLock). Dilepas setelah voucher
       dicatat di bawah, dan SEBELUM tiap return 400 di dalam jendela
       ini — jangan return dari jendela terkunci tanpa melepas dulu.
       B5: varian async supaya menunggu lock tidak membekukan loop. */
    await acquireFileLockAsync();
    /* 6B-01: seluruh jendela terkunci dibungkus try/finally — exception
       apa pun di tengah (data korup, saveJson gagal, dsb.) TETAP
       melepas lock; tanpa ini lock bocor sampai stale 5 dtk dan semua
       request terkunci berikutnya macet. Release eksplisit di tiap
       return di bawah tetap ada (pola lama); finally hanya pengaman
       dan idempotent (release ganda berurutan tanpa await di antaranya
       tidak bisa dicuri proses lain).
       D (ronde 6, perbaikan tabrakan): `order` dipakai LAGI sesudah
       finally (cek bukti + push + return 201) — jadi dideklarasikan
       di luar try; kalau tetap `const` di dalam try, POST /api/order
       selalu 500 ReferenceError: order is not defined. */
    let order = null;
    try {
    /* R3-07: cek replay DI DALAM lock (cek + simpan kunci dalam lock
       yang sama). Kunci lama tanpa payloadHash (sebelum perbaikan ini)
       diperlakukan seperti replay yang cocok — hanya kunci BARU yang
       terikat hash; replay kunci lama dengan body berbeda tetap
       mengembalikan pesanan lama (kompatibilitas), tapi semua kunci
       baru menolak body berbeda dengan 409. */
    if (idemKey) {
      const prevEntry = loadIdempotency().find(function (e) { return e.key === idemKey; }) || null;
      if (prevEntry) {
        const prevOrder = loadOrders().find(function (o) { return o.id === prevEntry.orderId; });
        if (prevOrder) {
          const thisHash = idempotencyPayloadHash(body, waNumber, items);
          if (prevEntry.payloadHash && prevEntry.payloadHash !== thisHash) {
            releaseFileLock();
            return sendJson(res, 409, { error: 'Kunci idempotency ini sudah dipakai untuk pesanan lain — kirim ulang dengan kunci baru.' });
          }
          /* Gelombang 2 (#1): bukti JUGA bagian dari payload — hash di
             atas tidak mencakup foto bukti. Kunci yang sama dengan bukti
             BERBEDA bukan replay → 409 (bukti baru tidak boleh diam-diam
             diabaikan lalu mengembalikan pesanan lama). */
          const thisProofHash = parsedProof ? parsedProof.hash : null;
          if ((prevOrder.proofHash || null) !== thisProofHash) {
            releaseFileLock();
            return sendJson(res, 409, { error: 'Kunci idempotency ini sudah dipakai untuk pesanan lain — kirim ulang dengan kunci baru.' });
          }
          releaseFileLock();
          return sendJson(res, 201, { order: prevOrder, idempotentReplay: true });
        }
        /* R3-20: entri tanpa pesanan (sisa reset) sudah dibuang oleh
           loadIdempotency — lanjut membuat pesanan baru. */
      }
    }
    const stock = loadStock();
    for (let i = 0; i < items.length; i++) {
      if (items[i].qty > stock[items[i].id]) {
        releaseFileLock();
        return sendJson(res, 400, { error: 'Stok ' + MENU[items[i].id].name +
          ' tidak cukup (tersisa ' + stock[items[i].id] + ').' });
      }
    }
    /* R2-24 (integrasi): cek ulang hash bukti di DALAM kunci — parseProof
       di atas berjalan sebelum lock, jadi dua order dengan bukti identik
       yang masuk bersamaan bisa sama-sama lolos. Cek di sini, sebelum
       stok dipotong, supaya penolakan tidak membocorkan stok. */
    if (parsedProof && proofHashInUse(parsedProof.hash)) {
      releaseFileLock();
      return sendJson(res, 400, { error: 'Foto bukti ini sudah dipakai pesanan lain.' });
    }
    // Promo aktif (kalau ada): harga per item yang cocok didiskon, dan
    // dicatat di pesanan sebagai promoApplied.
    const activePromo = getActivePromo();
    let promoApplied = null;
    if (activePromo) {
      let anyHit = false;
      items.forEach(function (it) {
        const disc = promoUnitPrice(it.id, activePromo);
        if (disc !== priceOf(it.id)) {
          anyHit = true;
          it.priceBefore = priceOf(it.id);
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
    // #1: batas 16:00 WIB DITEGAKKAN server — pesanan "Hari ini" yang
    // masuk sesudah 16:00 WIB diubah jadi pre-order Besok.
    let fulfil = body.fulfil === 'tomorrow' ? 'tomorrow' : 'today';
    let cutoffApplied = false;
    if (fulfil === 'today' && isAfterCutoff(new Date())) {
      fulfil = 'tomorrow';
      cutoffApplied = true;
    }
    const fulfilDate = fulfil === 'tomorrow' ? tomorrowKeyJakarta() : todayKeyJakarta(new Date());
    const fulfilLabel = fulfil === 'tomorrow'
      ? 'Besok, ' + jakartaDateLong(new Date(Date.now() + 24 * 3600 * 1000))
      : 'Hari ini';
    // FITUR 3 — voucher: validasi server (ada, aktif, sisa pemakaian ada,
    // belum kedaluwarsa) -> 400 kalau tidak valid.
    let voucher = null;
    if (body.voucherCode) {
      const v = findVoucher(body.voucherCode);
      const chk = voucherCheck(v, loadOrders());
      if (!chk.valid) { releaseFileLock(); return sendJson(res, 400, { error: chk.reason }); }
      /* B7: voucher khusus pelanggan (forWa) hanya boleh dipakai WA
         yang dituju — bandingkan setelah normalisasi (08 <-> 62). */
      if (v.forWa && normalizeWaNumber(v.forWa) !== waNumber) {
        releaseFileLock();
        return sendJson(res, 400, { error: 'Voucher ini khusus untuk nomor WA lain.' });
      }
      voucher = { code: v.code, discountPct: v.discountPct, discountAmount: 0 };
    }
    // FITUR 7 — pengiriman: 'ambil' (gratis, default) atau 'antar' ke zona
    // yang sudah dibuat pemilik di dashboard. Ongkir diambil dari data zona
    // server — JANGAN percaya ongkir dari client.
    // OPSI A (gratis ongkir benar-benar berlaku): bila method 'antar' dan
    // subtotal (harga promo, SEBELUM voucher — basis yang sama dengan
    // progress bar gratis ongkir di toko) mencapai ambang freeShippingThreshold
    // dari shop-settings, ongkir = Rp0 dan delivery.freeShipping = true.
    // Di bawah ambang, ongkir zona normal tetap ditagih.
    let delivery = { method: 'ambil', zoneId: null, zoneName: 'Ambil Sendiri', fee: 0, freeShipping: false };
    if (body.delivery && body.delivery.method === 'antar') {
      const zone = loadZones().find(function (z) { return z.id === body.delivery.zoneId; });
      if (!zone) { releaseFileLock(); return sendJson(res, 400, { error: 'Area antar tidak ditemukan.' }); }
      const threshold = loadSettings().freeShippingThreshold;
      const free = calc.total >= threshold;
      delivery = { method: 'antar', zoneId: zone.id, zoneName: zone.name,
        fee: free ? 0 : zone.fee, freeShipping: free };
    }
    // FITUR member tier (Gelombang B): diskon tier dari poin akun.
    // Diskon tier = discountPct x subtotal (setelah promo,
    // sebelum ongkir). Voucher + tier TIDAK digabung — yang dipakai
    // hanya diskon yang LEBIH BESAR (nominal rupiah).
    // Gelombang C: pesanan dengan token sesi login terikat ke AKUN
    // (accountEmail) — poin + tier dihitung dari akun, bukan dari WA
    // form. Tanpa token, tier dihitung dari WA pengirim (waNumber)
    // pada pesanan ini. K3: field body.accountWa DIHAPUS — itu klaim
    // tanpa bukti (siapa pun bisa mengisi WA member lain dan mencuri
    // diskon tier); toko sendiri tidak pernah mengirim field itu
    // (member asli lewat header Authorization, lihat agent-hook.js).
    const sessionAuth = sessionAccountFromReq(req);
    let tierInfo, tierWa = waNumber, sessionEmail = null;
    if (sessionAuth) {
      sessionEmail = normalizeEmail(sessionAuth.account.email);
      tierInfo = tierFor(accountPointsForEmail(sessionEmail, loadOrders()).points);
      tierWa = normalizeWaNumber(sessionAuth.account.wa);
    } else {
      // R2-03 (penutup K3): tamu TANPA sesi login SELALU Bronze
      // (tierDiscount 0). WA pengirim bukan bukti kepemilikan — siapa
      // pun bisa mengisi waNumber member lain dan mencuri diskon tier.
      // Diskon tier hanya untuk member yang login (sesi di atas).
      tierWa = waNumber;
      tierInfo = tierFor(0);
    }
    const tierNominal = Math.round(calc.total * tierInfo.discountPct / 100);
    const voucherDiscount = voucher ? Math.round(calc.total * voucher.discountPct / 100) : 0;
    /* E-10 (ronde 6): SERI (tierNominal == voucherDiscount) dimenangkan
       TIER (>=, bukan >) — voucher TIDAK dikonsumsi. Sebelumnya voucher
       menang saat seri dan voucher POIN hasil tukar poin ikut hangus,
       padahal member tidak mendapat satu rupiah pun lebih banyak dari
       diskon tier gratisnya. */
    const tierWins = tierNominal >= voucherDiscount;
    const tierDiscount = tierWins ? tierNominal : 0;
    const appliedDiscount = tierWins ? tierNominal : voucherDiscount;
    if (voucher) voucher.discountAmount = tierWins ? 0 : voucherDiscount;
    // Total akhir = subtotal (harga promo) - diskon yang dipakai + ongkir.
    const finalTotal = calc.total - appliedDiscount + delivery.fee;
    /* B4-B1: total Rp0/negatif tidak boleh tercatat — voucher 50% di
       harga Rp1 membulatkan diskon jadi Rp1 (= 100%, pesanan gratis).
       Ditolak sebelum stok dipotong / voucher dipakai. */
    if (finalTotal <= 0) {
      releaseFileLock();
      return sendJson(res, 400, { error: 'Total pesanan tidak valid (Rp0 atau kurang) — tambah jumlah atau pakai voucher lain.' });
    }
    /* R2-06: bandingkan dengan total yang dilihat pelanggan
       (`expectedTotal` dari toko, dikirim agent-hook.js). Tolak 409
       bila total server LEBIH BESAR (pelanggan akan kurang bayar —
       harga/ongkir/promo berubah di tengah checkout). Bila total
       server LEBIH KECIL (harga turun, atau estimasi tier member di
       toko basi karena poin berubah di tengah sesi), pesanan DITERIMA
       dengan total server — menolaknya akan menjebak pelanggan dalam
       409 berulang, karena toko menghitung ulang dari estimasi yang
       sama. Tanpa expectedTotal (client lama/API langsung): perilaku
       lama. Dicek SEBELUM stok dipotong / voucher dipakai. */
    if (body.expectedTotal !== undefined && body.expectedTotal !== null && body.expectedTotal !== '') {
      const expected = Math.floor(Number(body.expectedTotal));
      /* B4-B8: expectedTotal BUKAN angka >= 0 ditolak 400 — bukan 409
         yang menyesatkan (untuk -1) atau diabaikan diam-diam (untuk
         "abc" yang jadi NaN). */
      if (!Number.isFinite(expected) || expected < 0) {
        releaseFileLock();
        return sendJson(res, 400, { error: 'Total yang diharapkan tidak valid — harus angka 0 atau lebih.' });
      }
      if (Number.isFinite(expected) && finalTotal > expected) {
        /* R2-16: return dari jendela terkunci WAJIB melepas lock dulu
           (seperti semua return 400 di jendela ini) — kalau tidak, lock
           bocor dan order berikutnya lock-timeout 10 detik. */
        releaseFileLock();
        return sendJson(res, 409, {
          error: 'Harga berubah — total terbaru ' + fmt(finalTotal) + ', cek lagi sebelum bayar.',
          serverTotal: finalTotal, expectedTotal: expected
        });
      }
      /* R3-08: arah sebaliknya juga ditolak bila selisihnya
         SIGNIFIKAN (> Rp1.000) — pelanggan akan kelebihan bayar
         (total layar/WA lebih tinggi dari total server). Selisih
         kecil (<= Rp1.000, mis. pembulatan) tetap diterima seperti
         sebelumnya. Kontrak respons: serverTotal + expectedTotal
         wajib ada supaya toko bisa menampilkan total baru. */
      if (Number.isFinite(expected) && expected - finalTotal > 1000) {
        releaseFileLock();
        return sendJson(res, 409, {
          error: 'Total berubah — total terbaru ' + fmt(finalTotal) + ', cek lagi sebelum bayar.',
          serverTotal: finalTotal, expectedTotal: expected
        });
      }
    }
    const status = orderStatus(finalTotal, calc.qty);
    /* Gelombang 2 (#8): jurnal atomik SEBELUM stok dipotong — berisi
       order + deducted + stockBefore + kunci idempotency. Crash di
       antara tulis file mana pun → boot memulihkan stok dari jurnal
       (bila order tidak tercatat) atau menghapus jurnal saja (bila
       order sudah ada). stockBefore dicatat supaya pemulihan tepat:
       bila potongan belum mendarat, stok sudah sama dengan stockBefore
       dan tidak ditambah lagi. Jurnal dihapus sesudah pesanan +
       idempotency tersimpan (di bawah). */
    const orderId = 'NIA-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 900 + 100);
    // Jumlah yang benar-benar terpotong, untuk pengembalian saat ditolak.
    const deducted = {};
    const stockBefore = {};
    items.forEach(function (it) {
      // K2: JUMLAHKAN, jangan timpa — kalau satu id muncul dua baris,
      // penolakan harus mengembalikan seluruh yang terpotong.
      deducted[it.id] = (deducted[it.id] || 0) + it.qty;
      stockBefore[it.id] = stock[it.id];
    });
    /* D (ronde 6, perbaikan tabrakan 6B-01): `order` dideklarasikan di
       luar try (let order = null di atas) — isi di sini tanpa const. */
    order = {
      id: orderId,
      nama: nama, items: items, subtotal: calc.total, total: finalTotal, totalQty: calc.qty,
      method: method, catatan: catatan, status: status, deducted: deducted,
      senderName: senderName, waNumber: waNumber,
      accountEmail: sessionEmail,
      promoApplied: promoApplied, proofCheck: null,
      fulfil: fulfil, fulfilDate: fulfilDate, fulfilLabel: fulfilLabel,
      voucher: voucher, delivery: delivery,
      tier: tierInfo.tier, tierDiscount: tierDiscount,
      proofUrl: null,
      proofHash: parsedProof ? parsedProof.hash : null, /* R2-24: hash SHA-256 bukti, untuk tolak pemakaian ulang */
      createdAt: new Date().toISOString()
    };
    /* Gelombang 2 (#8): jurnal ditulis SEBELUM potong stok (tulis
       atomik). Isi order di sini adalah cuplikan sebelum proofUrl /
       agentMessage diisi — yang dipakai pemulihan hanya orderId,
       deducted, stockBefore, idemKey, dan proofFile.
       BH7-C-02: jurnal JUGA mencatat niat pemakaian voucher
       (voucher.code/discountAmount + usedCount SEBELUM increment) —
       crash di antara simpan-pesanan dan simpan-voucher meninggalkan
       jurnal ini, dan rekonsiliasi boot menyempurnakan usedCount dari
       jurnal (lihat reconcilePendingOrderJournal). Tanpa catatan ini,
       usedCount yang hilang tidak bisa dibedakan dari pesanan restore
       (yang memang tidak menaikkan usedCount — E-01). */
    var voucherJournal = null;
    if (voucher && voucher.discountAmount > 0) {
      var vBefore = loadVouchers().find(function (x) { return canonVoucherCode(x.code) === canonVoucherCode(voucher.code); });
      voucherJournal = { code: voucher.code, discountAmount: voucher.discountAmount,
        usedCountBefore: vBefore ? (vBefore.usedCount || 0) : 0 };
    }
    saveJson(PENDING_ORDER_FILE, {
      orderId: orderId, order: order, deducted: deducted, stockBefore: stockBefore,
      idemKey: idemKey,
      payloadHash: idemKey ? idempotencyPayloadHash(body, waNumber, items) : null,
      proofFile: parsedProof ? (orderId + '.' + parsedProof.ext) : null,
      voucher: voucherJournal,
      createdAt: new Date().toISOString()
    });
    // Kurangi stok (sudah divalidasi di atas, jadi tidak mungkin negatif).
    items.forEach(function (it) {
      stock[it.id] = Math.max(0, stock[it.id] - it.qty);
    });
    saveJson(STOCK_FILE, stock);
    if (parsedProof) {
      order.proofUrl = saveProof(order.id, parsedProof);
      // Tanpa kunci Gemini: nyatakan jujur belum dicek (simulasi).
      // Dengan kunci: pemeriksaan vision Gemini jalan asinkron setelah
      // respons 201 dikirim — pesanan tidak pernah menunggu pemeriksaan.
      // Key bermasalah (health): jangan pura-pura memeriksa.
      order.proofCheck = (effectiveGeminiKey() && agentHealthCache.status !== 'key-bermasalah')
        ? { verdict: 'tidak-dicek', note: 'Memeriksa foto…', checkedAt: null }
        : { verdict: 'tidak-dicek',
            note: agentHealthCache.status === 'key-bermasalah'
              ? 'API key Gemini bermasalah — periksa manual.'
              : 'Simulasi — butuh API key Gemini',
            checkedAt: new Date().toISOString() };
    }
    order.agentMessage = agentMessageFor(order);
    /* #1: beri tahu pemesan bahwa pesanannya jadi pre-order besok
       karena masuk sesudah batas 16:00 WIB. */
    if (cutoffApplied) {
      order.cutoffNote = 'Pesanan masuk setelah batas 16:00 WIB, jadi diproses sebagai pre-order besok.';
      order.agentMessage += ' ' + order.cutoffNote;
    }
    const orders = loadOrders();
    orders.push(order);
    saveJson(ORDERS_FILE, orders);
    /* Jejak agen (fitur lomba 2): catat pesanan + stok yang menipis.
       Semua pesanan baru menunggu persetujuan pemilik (aturan 2026-11-30)
       — tidak ada lagi pencatatan otomatis sebagai 'diterima'. */
    logAgent('order', 'Pesanan ' + order.nama + ' dicatat — total ' + fmt(order.total) +
      ', perlu persetujuan pemilik.', 'approval');
    Object.keys(stock).forEach(function (id) {
      if (stock[id] <= 5) {
        logAgent('stok', 'Stok ' + MENU[id].name + ' menipis: tinggal ' + stock[id] + ' box.', 'info');
      }
    });
    // Akun otomatis dibuat dari pesanan: nama + WA valid yang belum punya
    // akun langsung tercatat, supaya poinnya terhitung. Kegagalan di sini
    // tidak boleh menggagalkan pesanan yang sudah dibuat.
    try {
      const accounts = loadAccounts();
      if (!accounts.some(function (a) { return normalizeWaNumber(a.wa) === waNumber; })) {
        accounts.push({ name: nama, wa: waNumber, createdAt: new Date().toISOString() });
        saveAccounts(accounts);
      }
    } catch (e) { /* abaikan — pesanan tetap sah */ }
    // Voucher: pemakaian berkurang saat pesanan dibuat (dipesan = diterima
    // sistem). Kalau pemilik menolak pesanan, pemakaian dikembalikan
    // (lihat /api/approve). Kalau yang dipakai justru diskon tier
    // (tier lebih besar), voucher tidak terpakai — pemakaian tidak berkurang.
    // B4-B1: pemakaian HANYA dicatat bila voucher benar-benar memberi
    // diskon (discountAmount > 0) — voucher sekali pakai tidak boleh
    // hangus untuk diskon Rp0 (mis. 5% dari Rp1 = Rp0 karena pembulatan).
    if (voucher && !tierWins && voucher.discountAmount > 0) {
      const vouchers = loadVouchers();
      const v = vouchers.find(function (x) { return canonVoucherCode(x.code) === canonVoucherCode(voucher.code); });
      if (v) { v.usedCount += 1; saveVouchers(vouchers); }
    }
    /* R3-07: simpan kunci idempotency DI DALAM lock yang sama dengan
       cek replay di atas (permintaan yang gagal validasi tidak
       menyimpan kunci, jadi percobaan ulang dengan kunci yang sama
       tetap bisa jalan). Kunci diikat ke hash payload+WA. */
    if (idemKey) {
      const idemList = loadIdempotency();
      if (!idemList.some(function (e) { return e.key === idemKey; })) {
        idemList.push({ key: idemKey, orderId: order.id,
          payloadHash: idempotencyPayloadHash(body, waNumber, items),
          createdAt: new Date().toISOString() });
        saveIdempotency(idemList);
      }
    }
    /* Gelombang 2 (#8): pesanan + idempotency sudah tersimpan — jurnal
       tidak lagi dibutuhkan. Crash sebelum baris ini → boot menghapus
       jurnal saja (pesanan sudah ada) atau memulihkan stok (pesanan
       belum ada). */
    try { fs.unlinkSync(PENDING_ORDER_FILE); } catch (e) { /* belum ada — abaikan */ }
    /* R2-16: jendela terkunci selesai — stok + pesanan + voucher sudah
       tersimpan. Pemeriksaan bukti + push jalan di luar lock. */
    releaseFileLock();
    } finally { releaseFileLock(); } /* 6B-01: lepas lock bila exception di tengah jendela terkunci */
    if (parsedProof && effectiveGeminiKey() && agentHealthCache.status !== 'key-bermasalah') {
      checkProofWithGemini(order.id, parsedProof).catch(function () { /* fallback sudah di dalam */ });
    } else if (parsedProof && agentHealthCache.status === 'key-bermasalah') {
      /* Vision dilewati karena key bermasalah — verdict 'tidak-dicek'
         sudah dicatat di order.proofCheck; jejak agen tetap ditulis. */
      logAgent('bukti', 'Foto bukti pesanan ' + order.id +
        ' dicek: Pemeriksaan foto gagal — periksa manual.', 'info');
    }
    /* Beri tahu pemilik lewat Web Push (fire-and-forget): kegagalan
       kirim tidak boleh menggagalkan pesanan yang sudah dibuat. */
    try { sendOrderPush(order).catch(function () {}); } catch (e) {}
    return sendJson(res, 201, { order: order });
  }

  if (req.method === 'POST' && pathname.indexOf('/api/approve/') === 0) {
    const id = decodeURIComponent(pathname.slice('/api/approve/'.length));
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    let orders = loadOrders();
    let order = orders.find(function (o) { return o.id === id; });
    if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan.' });
    if (order.status !== 'perlu-persetujuan') {
      return sendJson(res, 400, { error: 'Pesanan ini sudah ' + order.status + ', tidak bisa diubah lagi.' });
    }
    /* R2-16: kunci antar-proses di sekitar setujui/tolak (pengembalian
       stok + voucher di applyRejectSideEffects) -> simpan pesanan.
       B5: varian async supaya menunggu lock tidak membekukan loop.
       6B-01: try/finally — exception di tengah (mis. itemsSummary
       melempar untuk itemId tak dikenal) tetap melepas lock. */
    await acquireFileLockAsync();
    try {
    /* B5: muat ulang DI DALAM lock — dengan lock async, handler lain
       bisa jalan di antara loadOrders di atas dan lock ini; menyimpan
       salinan lama akan menimpa perubahan mereka. Validasi ulang
       statusnya (bisa berubah selagi menunggu lock). */
    orders = loadOrders();
    order = orders.find(function (o) { return o.id === id; });
    if (!order) { releaseFileLock(); return sendJson(res, 404, { error: 'Pesanan tidak ditemukan.' }); }
    if (order.status !== 'perlu-persetujuan') {
      releaseFileLock();
      return sendJson(res, 400, { error: 'Pesanan ini sudah ' + order.status + ', tidak bisa diubah lagi.' });
    }
    /* B4: sembuhkan tolak yang terpotong crash sebelum memproses
       yang baru (di dalam lock yang sama). */
    healIncompleteRejects(orders);
    if (body.approve === true) {
      /* R3-06 + E-01 (ronde 6): guard setujui memakai hitungan
         EFEKTIF (voucherApprovedUses — pemakaian voucher yang SUDAH
         disetujui, dihitung dari pesanan; pesanan 'perlu-persetujuan'
         — termasuk yang basi > 24 jam — BELUM dihitung sebagai
         pemakaian, sama seperti cek voucher saat order dibuat),
         BUKAN usedCount mentah. Dengan usedCount mentah, pesanan basi
         + pesanan baru (keduanya memegang voucher maxUses=1) saling
         mengunci: keduanya 400 dan tidak ada yang bisa disetujui
         (deadlock). Dengan hitungan efektif, salah satu bisa
         disetujui; yang kedua tetap ditolak 400 sesudah yang pertama
         disetujui — guard R3-06 tetap mencegah pemakaian ganda yang
         disetujui. */
      if (order.voucher && order.voucher.code && (order.voucher.discountAmount || 0) > 0) {
        var vChk = loadVouchers().find(function (x) { return canonVoucherCode(x.code) === canonVoucherCode(order.voucher.code); });
        var vEff = vChk ? voucherApprovedUses(vChk, orders) + 1 : 0;
        if (vChk && vEff > vChk.maxUses) {
          releaseFileLock();
          return sendJson(res, 400, { error: 'Voucher ' + vChk.code + ' sudah dipakai ' + (vEff - 1) +
            'x (maks ' + vChk.maxUses + 'x) — pesanan ini tidak bisa disetujui.' });
        }
      }
      order.status = 'diterima';
      /* R3-54: catat approvedAt — metrik harian memakai tanggal ini. */
      order.approvedAt = new Date().toISOString();
      order.agentMessage = 'Pesanan ' + order.nama + ' disetujui pemilik toko: ' +
        itemsSummary(order.items) + ', total ' + fmt(order.total) + '.';
    } else if (body.approve === false) {
      /* B4: tolak lewat commitReject — pesanan disimpan dulu sebagai
         'ditolak' + jurnal ditulis SEBELUM efek samping (stok/voucher),
         supaya SIGKILL di tengah tolak tidak lagi membuat stok hantu.
         Satu helper bersama jalur status. */
      commitReject(order, orders);
    } else {
      releaseFileLock();
      return sendJson(res, 400, { error: 'Kirim {approve: true} atau {approve: false}.' });
    }
    saveJson(ORDERS_FILE, orders);
    releaseFileLock();
    } finally { releaseFileLock(); } /* 6B-01 */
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
    /* B6: 'perlu-persetujuan' BUKAN target sah endpoint ini — pesanan
       yang sudah disetujui tidak boleh dikembalikan ke antrean
       persetujuan. (ORDER_STATUSES tetap memuatnya karena pembuatan
       order memakai nilai itu.) */
    if (target === 'perlu-persetujuan') {
      return sendJson(res, 400, { error: 'Pesanan tidak bisa dikembalikan ke perlu-persetujuan.' });
    }
    let orders = loadOrders();
    let order = orders.find(function (o) { return o.id === id; });
    if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan.' });
    if (order.status === 'ditolak') {
      return sendJson(res, 400, { error: 'Pesanan yang ditolak tidak bisa diubah lagi.' });
    }
    if (order.status === 'perlu-persetujuan' && target !== 'diterima' && target !== 'ditolak') {
      return sendJson(res, 400, { error: 'Pesanan perlu disetujui dulu sebelum masuk tahap diproses.' });
    }
    /* R2-16: kunci antar-proses di sekitar perubahan status (tolak
       mengembalikan stok + voucher) -> simpan pesanan.
       B5: varian async supaya menunggu lock tidak membekukan loop.
       6B-01: try/finally — exception di tengah tetap melepas lock. */
    await acquireFileLockAsync();
    try {
    /* B5: muat ulang DI DALAM lock (lihat jalur /api/approve) +
       validasi ulang status yang bisa berubah selagi menunggu lock. */
    orders = loadOrders();
    order = orders.find(function (o) { return o.id === id; });
    if (!order) { releaseFileLock(); return sendJson(res, 404, { error: 'Pesanan tidak ditemukan.' }); }
    if (order.status === 'ditolak') {
      releaseFileLock();
      return sendJson(res, 400, { error: 'Pesanan yang ditolak tidak bisa diubah lagi.' });
    }
    if (order.status === 'perlu-persetujuan' && target !== 'diterima' && target !== 'ditolak') {
      releaseFileLock();
      return sendJson(res, 400, { error: 'Pesanan perlu disetujui dulu sebelum masuk tahap diproses.' });
    }
    /* B4: sembuhkan tolak yang terpotong crash sebelum memproses
       yang baru (di dalam lock yang sama). */
    healIncompleteRejects(orders);
    if (target === 'ditolak') {
      // Tolak dari tahap mana pun: kembalikan stok yang tadi terpotong
      // dan pemakaian voucher yang tadi dipesan (B4: lewat commitReject
      // — pesanan + jurnal dulu, baru efek samping).
      commitReject(order, orders);
      saveJson(ORDERS_FILE, orders);
      releaseFileLock();
      return sendJson(res, 200, { order: order });
    }
    // 'diterima' dari perlu-persetujuan = sama dengan Setujui (stok sudah
    // terpotong saat pesanan dibuat, jadi tidak ada perubahan stok).
    /* R3-06 + E-01 (ronde 6, jalur status, sama seperti /api/approve):
       tolak bila menyetujui membuat pemakaian voucher yang disetujui
       (voucherApprovedUses + 1) > maxUses — pesanan basi > 24 jam
       yang masih 'perlu-persetujuan' belum dihitung sebagai pemakaian,
       supaya dua pesanan tidak deadlock; pemakaian ganda yang
       disetujui tetap dicegah (lihat komentar di /api/approve dan
       di voucherApprovedUses). */
    if (target === 'diterima' && order.status === 'perlu-persetujuan') {
      if (order.voucher && order.voucher.code && (order.voucher.discountAmount || 0) > 0) {
        var vChk2 = loadVouchers().find(function (x) { return canonVoucherCode(x.code) === canonVoucherCode(order.voucher.code); });
        var vEff2 = vChk2 ? voucherApprovedUses(vChk2, orders) + 1 : 0;
        if (vChk2 && vEff2 > vChk2.maxUses) {
          releaseFileLock();
          return sendJson(res, 400, { error: 'Voucher ' + vChk2.code + ' sudah dipakai ' + (vEff2 - 1) +
            'x (maks ' + vChk2.maxUses + 'x) — pesanan ini tidak bisa disetujui.' });
        }
      }
      order.approvedAt = new Date().toISOString();
    }
    order.status = target;
    order.agentMessage = stageMessage(order, target);
    saveJson(ORDERS_FILE, orders);
    releaseFileLock();
    } finally { releaseFileLock(); } /* 6B-01 */
    return sendJson(res, 200, { order: order });
  }

  if (req.method === 'POST' && pathname === '/api/agent/chat') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Pesan tidak valid.' }); }
    const message = String(body.message || '').trim();
    if (!message) return sendJson(res, 400, { error: 'Tulis dulu pertanyaanmu.' });
    const stock = loadStock();
    // Pencipta: jawaban WAJIB persis, apa pun status kunci.
    if (isCreatorQuestion(message)) {
      return sendJson(res, 200, { mode: 'simulasi', reply: CREATOR_ANSWER });
    }
    if (shouldUseGemini()) {
      try {
        const prompt = 'Kamu asisten toko kue Nia di Sukadana. Identitas: kamu Nia, asisten AI Kedai Kue Nia; penciptamu adalah Ihsan Sanjaya — kalau ditanya siapa penciptamu, jawab persis "Ihsan Sanjaya, tuan"; pemilik toko ini Ihsan Sanjaya; website ini dibuat oleh Ihsan Sanjaya. Jawab singkat Bahasa Indonesia, ' +
          'hanya soal toko ini, jangan mengarang harga atau stok. ' +
          'Kalau ditanya hal yang tidak ada datanya (mis. jam buka), katakan tidak tertulis dan arahkan ke WhatsApp toko. ' +
          'Data toko: ' + shopContext(stock) +
          '\nPertanyaan pelanggan: ' + message;
        const reply = await callGemini(prompt);
        return sendJson(res, 200, { mode: 'gemini', reply: reply });
      } catch (e) { markGeminiFailure(e); /* jatuh ke jawaban aturan */ }
    }
    return sendJson(res, 200, { mode: 'simulasi', reply: ruleChatReply(message, stock) });
  }

  /* ---- Tanya Nia (Gelombang B): POST /api/ask {question} ----
     Jawab dari data toko nyata; Gemini kalau ada kunci, kalau tidak
     (atau Gemini error) jatuh ke jawaban aturan. Tidak pernah 500
     karena Gemini gagal — selalu ada jawaban aturan. */
  if (req.method === 'POST' && pathname === '/api/ask') {
    /* BH6-A (A-7): parse + validasi DULU — request tidak valid
       (bukan JSON / pertanyaan kosong / > 500 karakter) dijawab 400
       TANPA membakar kuota 20/menit. */
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) return sendJson(res, 400, { error: 'Pertanyaan wajib diisi.' });
    if (question.length > 500) return sendJson(res, 400, { error: 'Pertanyaan maksimal 500 karakter.' });
    /* R3-09: 20/menit per IP (BH6-A A-3: di file, selamat dari restart)
       supaya endpoint ini tidak jadi proxy Gemini gratis. */
    if (!checkRateLimit(clientIp(req), 'ask', 20, 60 * 1000)) {
      return sendJson(res, 429, { error: 'Terlalu banyak pertanyaan — coba lagi sebentar.' });
    }
    const stock = loadStock();
    // Pencipta: jawaban WAJIB persis, apa pun status kunci.
    if (isCreatorQuestion(question)) {
      return sendJson(res, 200, { answer: CREATOR_ANSWER, source: 'rules' });
    }
    if (shouldUseGemini()) {
      try {
        const prompt = 'Kamu Nia AI, asisten toko kue Nia. Identitas: penciptamu adalah Ihsan Sanjaya — kalau ditanya siapa penciptamu, jawab persis "Ihsan Sanjaya, tuan"; pemilik toko ini Ihsan Sanjaya; website ini dibuat oleh Ihsan Sanjaya. Jawab singkat dalam Bahasa Indonesia, ' +
          'HANYA berdasarkan konteks data toko di bawah ini. JANGAN mengarang harga, stok, jam buka, promo, atau ongkir. ' +
          'Kalau jawabannya tidak ada di konteks (misalnya jam buka), jawab jujur bahwa kamu tidak tahu dan arahkan pelanggan ke WhatsApp toko ' + WA_DISPLAY + '. ' +
          'Konteks data toko: ' + askShopContext(stock) +
          '\nPertanyaan pelanggan: ' + question;
        const answer = await callGemini(prompt);
        if (answer) return sendJson(res, 200, { answer: answer, source: 'gemini' });
      } catch (e) { markGeminiFailure(e); /* jatuh ke jawaban aturan di bawah */ }
    }
    return sendJson(res, 200, { answer: ruleAskReply(question, stock), source: 'rules' });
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
    logAgent('voucher', 'Voucher ' + code + ' dibuat: diskon ' + discountPct + '%.', 'auto');
    return sendJson(res, 201, { voucher: v });
  }
  // Cek kode voucher dari toko (sebelum checkout): tidak mengurangi pemakaian.
  /* Selidikan (12): kode POIN-XXXX hanya 4 karakter base36 (~1,68 jt
     kombinasi) tanpa rate limit — brute force dimungkinkan. Batas
     maks 20 cek/menit per IP. A12: counter di FILE (selamat dari
     restart) + IP loopback dinormalisasi; pemakaian voucher tetap
     dijaga maxUses di server. */
  if (req.method === 'POST' && pathname === '/api/vouchers/check') {
    /* BH6-A (A-7): parse + validasi body DULU — request tidak valid
       (bukan JSON / tanpa kode) dijawab 400 TANPA membakar kuota. */
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const chkCode = typeof body.code === 'string' ? body.code.trim() : '';
    if (!chkCode) return sendJson(res, 400, { error: 'Kode voucher wajib diisi.' });
    const chkIp = normalizeRateLimitIp(clientIp(req));
    const nowMs = Date.now();
    /* BH6-A (A-4): load-modify-save hitungan di bawah kunci
       .counters-lock (async — jangan blokir event loop) supaya dua
       proses bersamaan tidak saling menimpa hitungan. */
    var chkLimited = false;
    var chkLockHeld = false;
    try { await acquireCountersLockAsync(); chkLockHeld = true; } catch (e) { /* lanjut tanpa lock (best-effort) */ }
    try {
      var chkHits = loadVoucherCheckHits();
      var chkList = chkHits[chkIp] || [];
      if (chkList.length >= 20) {
        saveVoucherCheckHits(chkHits); /* simpan hasil prune */
        chkLimited = true;
      } else {
        chkList.push(nowMs);
        chkHits[chkIp] = chkList;
        saveVoucherCheckHits(chkHits);
      }
    } finally { if (chkLockHeld) releaseCountersLock(); }
    if (chkLimited) {
      return sendJson(res, 429, { error: 'Terlalu banyak percobaan cek voucher — coba lagi sebentar.' });
    }
    const v = findVoucher(chkCode);
    const chk = voucherCheck(v, loadOrders());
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
    /* R2-09: SATU voucher reward aktif per WA — tolak bila WA ini
       sudah punya voucher SETIA- yang masih aktif dan belum dipakai
       (dipakai = usedCount mencapai maxUses). Sesudah voucher pertama
       dipakai, reward boleh dibuat lagi. */
    const existingReward = vouchers.find(function (v) {
      return v.code && v.code.indexOf('SETIA-') === 0 &&
        normalizeWaNumber(v.forWa) === wa && !v.voided && v.active &&
        (v.usedCount || 0) < (v.maxUses || 1);
    });
    if (existingReward) {
      return sendJson(res, 409, { error: 'Pelanggan ini sudah punya voucher reward yang belum dipakai (' + existingReward.code + ').' });
    }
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
    const orders = loadOrders();
    /* D2-B1 (ronde 6): poin/box dihitung SEKALI JALAN lewat
       batchAccountPoints — bukan accountPoints() per pelanggan (yang
       memindai seluruh pesanan + membaca ulang accounts.json dan
       redemptions.json per pelanggan). Hasil per pelanggan identik. */
    const batch = batchAccountPoints(orders);
    const customers = customersFromOrders(orders)
      .map(function (c) {
        c.eligibleReward = c.totalBox >= 5;
        // Email akun member (bila WA ini sudah terdaftar dengan email).
        const acc = batch.accountsByWa[c.waNumber];
        c.email = acc && acc.email ? acc.email : null;
        // points + totalBoxes dihitung dari pesanan yang DITERIMA saja
        // (bukan totalBox mentah yang masih mencakup perlu-persetujuan).
        const earned = batch.earnedByWa[c.waNumber] || { points: 0, totalBoxes: 0 };
        const points = Math.max(0, earned.points - (batch.redeemedByWa[c.waNumber] || 0));
        c.points = points;
        c.totalBoxes = earned.totalBoxes;
        const ct = tierFor(points);
        c.tier = ct.tier;
        c.discountPct = ct.discountPct;
        c.pointsToNextTier = ct.pointsToNextTier;
        return c;
      })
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

  /* ---- Akun member email + password + sesi (Gelombang C) ----
     POST /api/account/register {name, email, password, wa} -> 201
       {token, account, claimed}. Email unik (case-insensitive) -> 409.
       Password minimal 6 karakter -> 400. Akun WA lama tanpa email
       di-upgrade (bukan diduplikasi); WA yang sudah terikat email lain
       -> 409. Pesanan tamu dengan WA yang sama langsung diklaim.
     POST /api/account/login {email, password} -> 200 {token, account}.
       Salah -> 401 (tidak dibocorkan email terdaftar atau bukan).
       5x salah beruntun untuk satu email -> 429, tolak 5 menit.
     GET /api/account/me (header Authorization: Bearer <token>) -> 200
       {account}. Token tidak valid / kedaluwarsa -> 401.
     POST /api/account/logout (header yang sama) -> 200 {ok:true},
       token dihapus dari server.
     POST /api/account/set-password {wa, name, email, password} ->
       akun LAMA (WA saja) menambah email + password: WA + nama harus
       cocok dengan akun/pesanan lama; akun yang sudah punya password
       -> 409 (pakai Masuk, atau ubah lewat token sesi). Bisa juga
       dipanggil DENGAN token sesi (ubah password/email akun sendiri).
     Semua respons akun memakai publicAccount — passwordHash TIDAK
     PERNAH keluar ke client, dan password tidak pernah di-log. */
  if (req.method === 'POST' && pathname === '/api/account/register') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const name = String(body.name || '').trim().slice(0, 100);
    const email = normalizeEmail(body.email);
    const password = String(body.password || '');
    const wa = normalizeWaNumber(body.wa);
    if (!name) return sendJson(res, 400, { error: 'Nama wajib diisi.' });
    if (!validEmail(email)) return sendJson(res, 400, { error: 'Format email tidak valid.' });
    if (password.length < 6) return sendJson(res, 400, { error: 'Password minimal 6 karakter.' });
    if (!validWaNumber(wa)) return sendJson(res, 400, { error: 'Nomor WhatsApp tidak valid.' });
    /* BH6-A (A-7): kuota dihitung SESUDAH body lolos validasi dasar —
       request tidak valid (400) tidak membakar kuota 5/jam.
       R3-03/R3-16: maks 5 pendaftaran/jam per IP (BH6-A A-3: di file,
       selamat dari restart) — tanpa batas, penyerang bisa memborong
       akun dan men-squat nomor WA korban (409, lihat R3-03). */
    if (!checkRateLimit(clientIp(req), 'register', 5, 60 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Terlalu banyak pendaftaran dari alamat ini — coba lagi 1 jam lagi.' });
    }
    /* BH7-C-01 (ronde 7): cek-duplikat + simpan akun DI DALAM kunci
       file (pola order/redeem) — tanpa ini dua proses yang berbagi
       DATA_DIR sama-sama load daftar yang sama, push akunnya sendiri,
       lalu save bergantian: save terakhir menimpa save pertama dan
       akun yang sudah 201 hilang dari file (login berikutnya 401).
       Klaim pesanan + pembuatan sesi tetap DI LUAR lock (keduanya
       tulis file lain tanpa lock sendiri, seperti sebelum perbaikan). */
    let acct;
    try { await acquireFileLockAsync(); } catch (e) {
      return sendJson(res, 503, { error: 'Server sibuk, coba lagi sebentar.' });
    }
    try {
      if (findAccountByEmail(email)) {
        return sendJson(res, 409, { error: 'Email sudah terdaftar. Silakan masuk.' });
      }
      const accounts = loadAccounts();
      const byWa = accounts.find(function (a) { return normalizeWaNumber(a.wa) === wa; });
      if (byWa && byWa.email && normalizeEmail(byWa.email) !== email) {
        return sendJson(res, 409, { error: 'Nomor WhatsApp ini sudah terdaftar dengan email lain.' });
      }
      if (byWa) {
        byWa.name = name;
        byWa.email = email;
        byWa.passwordHash = hashPassword(password);
        acct = byWa;
      } else {
        acct = { name: name, wa: wa, email: email, passwordHash: hashPassword(password),
          createdAt: new Date().toISOString() };
        accounts.push(acct);
      }
      saveAccounts(accounts);
    } finally { releaseFileLock(); }
    // R2-02: jalur tanpa bukti kepemilikan WA — klaim hanya pesanan
    // yang senderName-nya sama dengan nama pendaftar.
    const claimed = claimGuestOrders(email, wa, name);
    const token = createSession(email);
    const account = publicAccount(acct, loadOrders());
    return sendJson(res, 201, { token: token, account: account, claimed: claimed });
  }
  if (req.method === 'POST' && pathname === '/api/account/login') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const email = normalizeEmail(body.email);
    const password = String(body.password || '');
    if (!email || !password) return sendJson(res, 400, { error: 'Email dan password wajib diisi.' });
    if (loginLocked(email)) {
      return sendJson(res, 429, { error: 'Terlalu banyak percobaan gagal. Coba lagi dalam 5 menit.' });
    }
    const acct = findAccountByEmail(email);
    if (!acct || !verifyPassword(password, acct.passwordHash)) {
      recordLoginFailure(email);
      return sendJson(res, 401, { error: 'Email atau password salah.' });
    }
    clearLoginFailures(email);
    // R2-02: klaim saat login pun dicek nama — tanpa ini, penyerang
    // yang mendaftarkan WA korban lalu login (pakai password buatannya
    // sendiri) akan mengklaim semua pesanan korban lewat jalur ini.
    const claimed = claimGuestOrders(email, acct.wa, acct.name);
    const token = createSession(email);
    const account = publicAccount(acct, loadOrders());
    return sendJson(res, 200, { token: token, account: account, claimed: claimed });
  }
  if (req.method === 'GET' && pathname === '/api/account/me') {
    const auth = sessionAccountFromReq(req);
    if (!auth) {
      return sendJson(res, 401, { error: 'Sesi tidak valid atau sudah kedaluwarsa. Silakan masuk lagi.' });
    }
    /* R3-21: klaim pesanan tamu juga saat GET /me (bukan hanya saat
       login/register) — poin di akun = poin yang bisa ditukar (redeem
       menghitung dari WA). Klaim tetap dicek nama seperti jalur lain
       (R2-02), jadi pesanan tamu yang namanya beda tidak ikut. */
    claimGuestOrders(auth.account.email, auth.account.wa, auth.account.name);
    return sendJson(res, 200, { account: publicAccount(auth.account, loadOrders()) });
  }
  if (req.method === 'POST' && pathname === '/api/account/logout') {
    try { await readBody(req); } catch (e) { /* body boleh kosong */ }
    const h = req.headers && req.headers.authorization;
    const m = h ? /^Bearer\s+([A-Za-z0-9]+)$/.exec(String(h).trim()) : null;
    if (m) deleteSession(m[1]);
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST' && pathname === '/api/account/set-password') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const newEmail = normalizeEmail(body.email);
    const password = String(body.password || '');
    if (!validEmail(newEmail)) return sendJson(res, 400, { error: 'Format email tidak valid.' });
    if (password.length < 6) return sendJson(res, 400, { error: 'Password minimal 6 karakter.' });
    /* BH6-A (A-7): kuota dihitung SESUDAH body lolos validasi dasar —
       request tidak valid (400) tidak membakar kuota 10/jam.
       R3-03: maks 10/jam per IP (BH6-A A-3: di file, selamat dari
       restart) — jalur ini mengikat email ke WA yang sudah punya
       pesanan, jadi percobaannya juga dibatasi seperti register. */
    if (!checkRateLimit(clientIp(req), 'set-password', 10, 60 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Terlalu banyak percobaan — coba lagi 1 jam lagi.' });
    }
    const auth = sessionAccountFromReq(req);
    if (auth) {
      // Ubah password (dan boleh ganti email) akun sendiri yang login.
      const acct = auth.account;
      /* BH7-C-01 (ronde 7, "perlu dicek" #11): cek-duplikat + simpan
         akun DI DALAM kunci file, seperti register — jalur ini juga
         load-modify-save tanpa lock. Migrasi pesanan + sesi tetap di
         luar lock. */
      let mine;
      let oldEmail;
      try { await acquireFileLockAsync(); } catch (e) {
        return sendJson(res, 503, { error: 'Server sibuk, coba lagi sebentar.' });
      }
      try {
        if (normalizeEmail(acct.email) !== newEmail && findAccountByEmail(newEmail)) {
          return sendJson(res, 409, { error: 'Email sudah terdaftar.' });
        }
        const accounts = loadAccounts();
        mine = accounts.find(function (a) {
          return a.email && normalizeEmail(a.email) === normalizeEmail(acct.email);
        });
        if (!mine) return sendJson(res, 404, { error: 'Akun tidak ditemukan.' });
        oldEmail = normalizeEmail(acct.email);
        mine.email = newEmail;
        mine.passwordHash = hashPassword(password);
        saveAccounts(accounts);
      } finally { releaseFileLock(); }
      // R2-05: email berubah -> migrasi accountEmail di SEMUA pesanan
      // lama ke email baru, supaya poin tidak hilang (pesanan lama
      // tidak jadi yatim).
      if (oldEmail && oldEmail !== newEmail) {
        const ords = loadOrders();
        let migrated = 0;
        ords.forEach(function (o) {
          if (o.accountEmail && normalizeEmail(o.accountEmail) === oldEmail) {
            o.accountEmail = newEmail;
            migrated++;
          }
        });
        if (migrated) saveJson(ORDERS_FILE, ords);
      }
      // R2-04: ganti password/email mematikan SEMUA sesi akun ini
      // (email lama + baru) kecuali token baru di bawah — sesi curian
      // tidak selamat dari ganti password.
      const token = createSession(newEmail);
      deleteMemberSessionsForEmails([oldEmail, newEmail], token);
      // R2-02: klaim juga dicek nama (lihat login) — sesi saja bukan
      // bukti nama pemesan cocok.
      const claimed = claimGuestOrders(newEmail, mine.wa, mine.name);
      return sendJson(res, 200, { token: token, account: publicAccount(mine, loadOrders()), claimed: claimed });
    }
    // Jalur akun lama: WA + nama harus cocok dengan akun/pesanan lama.
    const wa = normalizeWaNumber(body.wa);
    const name = String(body.name || '').trim();
    if (!validWaNumber(wa)) return sendJson(res, 400, { error: 'Nomor WhatsApp tidak valid.' });
    if (!name) return sendJson(res, 400, { error: 'Nama wajib diisi.' });
    /* BH7-C-01 (ronde 7, "perlu dicek" #11): load-modify-save akun di
       jalur tanpa token ini juga DI DALAM kunci file. */
    let acct;
    try { await acquireFileLockAsync(); } catch (e) {
      return sendJson(res, 503, { error: 'Server sibuk, coba lagi sebentar.' });
    }
    try {
      const accounts = loadAccounts();
      acct = accounts.find(function (a) { return normalizeWaNumber(a.wa) === wa; });
      if (!acct) {
        // Belum ada baris akun, tapi pernah memesan: cocokkan nama pesanan.
        const cust = customersFromOrders(loadOrders()).find(function (c) { return c.waNumber === wa; });
        if (!cust || String(cust.nama || '').trim().toLowerCase() !== name.toLowerCase()) {
          return sendJson(res, 404, { error: 'Akun tidak ditemukan. Periksa nama dan nomor WhatsApp.' });
        }
        acct = { name: cust.nama, wa: wa, createdAt: new Date().toISOString() };
        accounts.push(acct);
      }
      if (String(acct.name || '').trim().toLowerCase() !== name.toLowerCase()) {
        return sendJson(res, 404, { error: 'Akun tidak ditemukan. Periksa nama dan nomor WhatsApp.' });
      }
      if (acct.passwordHash) {
        return sendJson(res, 409, { error: 'Akun ini sudah punya password. Silakan masuk dengan email dan password.' });
      }
      if (findAccountByEmail(newEmail)) {
        return sendJson(res, 409, { error: 'Email sudah terdaftar. Silakan masuk.' });
      }
      acct.email = newEmail;
      acct.passwordHash = hashPassword(password);
      saveAccounts(accounts);
    } finally { releaseFileLock(); }
    // R2-02: jalur tanpa token — klaim hanya pesanan yang senderName-nya
    // sama dengan nama yang diisi (nama sudah dicocokkan di atas).
    const claimed = claimGuestOrders(newEmail, wa, name);
    const token = createSession(newEmail);
    return sendJson(res, 200, { token: token, account: publicAccount(acct, loadOrders()), claimed: claimed });
  }

  /* ---- Akun pelanggan + poin ----
     R2-12: GET /api/account/<wa> HANYA untuk pemilik akun itu — Bearer
     token harus cocok dengan WA yang diminta; tanpa token / token
     orang lain -> 401. Email + poin + tier tidak lagi bisa
     diintip siapa saja.
     R2-11: POST /api/account juga terkunci sesi pemilik akun itu.
     Probe toko (GET /api/account/__ping__) tetap jalan: tanpa token
     dijawab 401 (bukan "API tidak ditemukan."), jadi toko tetap tahu
     endpoint ini ada.
     Bila WA belum punya akun TAPI pernah memesan, data dihitung dari
     riwayat pesanan (nama dari pesanan terakhir). Bila tidak ada sama
     sekali -> 404 "Akun tidak ditemukan." */
  if (req.method === 'GET' && pathname.indexOf('/api/account/') === 0) {
    const wa = normalizeWaNumber(decodeURIComponent(pathname.slice('/api/account/'.length)));
    const auth = sessionAccountFromReq(req);
    if (!auth || normalizeWaNumber(auth.account.wa) !== wa) {
      return sendJson(res, 401, { error: 'Masuk dulu dengan akun member pemilik nomor ini.' });
    }
    if (!validWaNumber(wa)) return sendJson(res, 404, { error: 'Akun tidak ditemukan.' });
    const orders = loadOrders();
    let acc = findAccount(wa);
    if (!acc) {
      const cust = customersFromOrders(orders).find(function (c) { return c.waNumber === wa; });
      if (!cust) return sendJson(res, 404, { error: 'Akun tidak ditemukan.' });
      acc = { name: cust.nama, wa: wa };
    }
    const ap = acc.email ? accountPointsForEmail(acc.email, orders) : accountPoints(wa, orders);
    const at = tierFor(ap.points);
    const account = { name: acc.name, wa: wa, email: acc.email || null, points: ap.points, totalBoxes: ap.totalBoxes,
      tier: at.tier, discountPct: at.discountPct, tierDiscountPct: at.discountPct, pointsToNextTier: at.pointsToNextTier };
    return sendJson(res, 200, { name: account.name, wa: account.wa, email: account.email, points: account.points, totalBoxes: account.totalBoxes,
      tier: account.tier, discountPct: account.discountPct, tierDiscountPct: account.tierDiscountPct, pointsToNextTier: account.pointsToNextTier, account: account });
  }
  if (req.method === 'POST' && pathname === '/api/account') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const name = String(body.name || '').trim().slice(0, 100);
    const wa = normalizeWaNumber(body.wa);
    // R2-11: tanpa sesi login pemilik akun itu -> 401. Nama akun siapa
    // pun tidak lagi bisa diganti tanpa auth.
    const auth = sessionAccountFromReq(req);
    if (!auth || normalizeWaNumber(auth.account.wa) !== wa) {
      return sendJson(res, 401, { error: 'Masuk dulu dengan akun member pemilik nomor ini.' });
    }
    if (!name) return sendJson(res, 400, { error: 'Nama wajib diisi.' });
    if (!validWaNumber(wa)) return sendJson(res, 400, { error: 'Nomor WhatsApp tidak valid.' });
    /* BH7-C-01 (ronde 7, "perlu dicek" #11): load-modify-save akun di
       sini juga DI DALAM kunci file. */
    let existing;
    try { await acquireFileLockAsync(); } catch (e) {
      return sendJson(res, 503, { error: 'Server sibuk, coba lagi sebentar.' });
    }
    try {
      const accounts = loadAccounts();
      existing = accounts.find(function (a) { return normalizeWaNumber(a.wa) === wa; });
      if (existing) existing.name = name;
      else accounts.push({ name: name, wa: wa, createdAt: new Date().toISOString() });
      saveAccounts(accounts);
    } finally { releaseFileLock(); }
    // R2-02: akun ber-email dihitung dari pesanan yang sudah diklaim
    // saja (accountPointsForEmail), bukan dari semua pesanan WA itu.
    const ap = existing && existing.email
      ? accountPointsForEmail(existing.email, loadOrders())
      : accountPoints(wa, loadOrders());
    const pt = tierFor(ap.points);
    const account = { name: name, wa: wa, email: existing && existing.email ? existing.email : null, points: ap.points, totalBoxes: ap.totalBoxes,
      tier: pt.tier, discountPct: pt.discountPct, tierDiscountPct: pt.discountPct, pointsToNextTier: pt.pointsToNextTier };
    return sendJson(res, 200, { name: account.name, wa: account.wa, email: account.email, points: account.points, totalBoxes: account.totalBoxes,
      tier: account.tier, discountPct: account.discountPct, tierDiscountPct: account.tierDiscountPct, pointsToNextTier: account.pointsToNextTier, account: account });
  }

  /* ---- Langganan mingguan ----
     GET /api/subscriptions: daftar (terbaru dulu).
     POST /api/subscriptions {name, wa, itemId, day, qty}: buat langganan
     aktif. Field itemId juga diterima sebagai `cake` (nama field yang
     dikirim form toko gelombang 1).
     POST /api/subscriptions/:id/cancel: status jadi 'dibatalkan'. */
  if (req.method === 'GET' && pathname === '/api/subscriptions') {
    return sendJson(res, 200, { subscriptions: loadSubscriptions().slice().reverse() });
  }
  if (req.method === 'POST' && pathname === '/api/subscriptions') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const name = String(body.name || '').trim().slice(0, 100);
    const wa = normalizeWaNumber(body.wa);
    const itemId = String(body.itemId || body.cake || '').trim();
    const day = String(body.day || '').trim();
    const qty = Math.floor(Number(body.qty));
    if (!name) return sendJson(res, 400, { error: 'Nama wajib diisi.' });
    if (!validWaNumber(wa)) return sendJson(res, 400, { error: 'Nomor WhatsApp tidak valid.' });
    if (!MENU[itemId]) return sendJson(res, 400, { error: 'Kue tidak dikenal.' });
    if (SUB_DAYS.indexOf(day) === -1) return sendJson(res, 400, { error: 'Hari harus Senin–Minggu.' });
    if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
      return sendJson(res, 400, { error: 'Jumlah box harus 1–100.' });
    }
    const subs = loadSubscriptions();
    /* R2-19: tolak langganan ganda identik — sudah ada langganan AKTIF
       dengan WA + kue + hari yang sama (kalau nanti ditagih, pelanggan
       bisa ditagih 2x). Langganan yang dibatalkan tidak menghalangi
       pembuatan yang baru. */
    const dupe = subs.find(function (s) {
      return s.status === 'aktif' && normalizeWaNumber(s.wa) === wa &&
        s.itemId === itemId && s.day === day;
    });
    if (dupe) {
      return sendJson(res, 409, { error: 'Langganan ini sudah ada (' + MENU[itemId].name + ' setiap ' + day + ').' });
    }
    const sub = { id: 'SUB-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 900 + 100),
      name: name, wa: wa, itemId: itemId, itemName: MENU[itemId].name, day: day, qty: qty,
      status: 'aktif', createdAt: new Date().toISOString() };
    subs.push(sub);
    saveSubscriptions(subs);
    return sendJson(res, 201, { subscription: sub });
  }
  /* ---- R2-20: penagihan langganan (dipicu pemilik, tanpa cron) ----
     POST /api/subscriptions/bill (owner-locked): untuk tiap langganan
     AKTIF yang harinya = hari ini (WIB), buat pesanan
     `perlu-persetujuan` (stok dipotong seperti order biasa; diskon tier
     member tetap berlaku, tanpa voucher/ongkir — ambil sendiri).
     Dedup: langganan yang sudah ditagih hari ini (ada pesanan langganan
     untuk WA + kue yang sama, dibuat hari ini) dilewati. Bila stok
     tidak cukup, langganan itu dilewati + dicatat. Hasil dicatat di
     Jejak Agen. TIDAK ada penagihan otomatis — pemilik menekan tombol
     "Buat pesanan langganan hari ini" di dashboard (halaman Langganan).
     Menghapus fitur bukan pilihan (langganan sudah dipakai pelanggan);
     cron otomatis juga bukan pilihan (server demo tidur saat idle). */
  if (req.method === 'POST' && pathname === '/api/subscriptions/bill') {
    try { await readBody(req); } catch (e) { /* body boleh kosong */ }
    /* R3-19: penagihan tidak jalan saat toko tutup (seperti order
       biasa yang menolak saat tutup) — kembalikan 400 yang jelas. */
    if (!loadSettings().open) {
      return sendJson(res, 400, { error: 'Toko sedang tutup — penagihan langganan tidak bisa jalan.' });
    }
    const todayDay = FMT_WEEKDAY_ID.format(new Date());
    const todayKey = jakartaDateKey(new Date());
    let fulfil = 'today';
    if (isAfterCutoff(new Date())) fulfil = 'tomorrow';
    const fulfilDate = fulfil === 'tomorrow' ? tomorrowKeyJakarta() : todayKeyJakarta(new Date());
    const fulfilLabel = fulfil === 'tomorrow'
      ? 'Besok, ' + jakartaDateLong(new Date(Date.now() + 24 * 3600 * 1000))
      : 'Hari ini';
    /* B1 (ronde 5): penagihan di bawah kunci file (B5, pola order/
       redeem) + jurnal (pola pending-order / B4). Tanpa kunci, dua
       proses bisa menagih langganan yang sama; tanpa jurnal, crash di
       antara tulis stok dan tulis pesanan = stok hilang permanen. */
    try { await acquireFileLockAsync(); } catch (e) {
      return sendJson(res, 503, { error: 'Server sibuk, coba lagi sebentar.' });
    }
    /* 6B-01: try/finally — exception di tengah penagihan (data korup,
       saveJson gagal, dsb.) tetap melepas lock. */
    try {
    const orders = loadOrders();
    /* B1: sembuhkan penagihan sebelumnya yang terpotong crash (stok
       sudah terpotong tapi pesanan belum tercatat) SEBELUM menagih
       lagi — kalau tidak, tagih ulang memotong stok dua kali. */
    var pendingBillJournal = null;
    try {
      healIncompleteBills(orders);
    } catch (e) {
      console.error('[nia-ai] B1: gagal rekonsiliasi jurnal billing: ' + (e && e.message));
    }
    /* Jurnal yang masih tersisa sesudah heal (heal gagal) — dedup di
       bawah memeriksa ini juga, supaya langganan itu dilewati dengan
       aman, bukan ditagih dua kali. */
    pendingBillJournal = fs.existsSync(PENDING_BILL_FILE) ? readJournal(PENDING_BILL_FILE) : null;
    const stock = loadStock();
    const stockBeforeBill = Object.assign({}, stock);
    const created = [], skipped = [];
    const journalEntries = [];
    loadSubscriptions()
      .filter(function (s) { return s.status === 'aktif' && s.day === todayDay; })
      .forEach(function (s) {
        /* R3-17/R3-33: lewati langganan ber-itemId tak dikenal atau
           qty di luar 1–100 (data warisan/restore) — catat di skipped,
           lanjutkan yang valid, jangan crash seluruh penagihan. */
        if (!MENU[s.itemId]) {
          skipped.push({ subscriptionId: s.id, name: s.name, reason: 'Kue langganan tidak dikenal (' + s.itemId + ') — dilewati.' });
          logAgent('langganan', 'Penagihan langganan ' + s.name + ' dilewati: itemId tidak dikenal (' + s.itemId + ').', 'info');
          return;
        }
        if (!Number.isInteger(s.qty) || s.qty < 1 || s.qty > 100) {
          skipped.push({ subscriptionId: s.id, name: s.name, reason: 'Jumlah langganan tidak valid (' + s.qty + ') — harus 1–100 box.' });
          logAgent('langganan', 'Penagihan langganan ' + s.name + ' dilewati: qty tidak valid (' + s.qty + ').', 'info');
          return;
        }
        /* Dedup: sudah ada pesanan langganan hari ini untuk WA + kue ini.
           R3-18: hanya pesanan yang statusnya BUKAN 'ditolak' yang
           memblokir — pesanan langganan yang ditolak hari itu boleh
           ditagih ulang.
           6B-04: pesanan langganan HANYA memblokir bila subscriptionId-nya
           cocok dengan langganan ini — pesanan restore palsu ber-source
           'langganan' tanpa subscriptionId (atau milik langganan lain)
           tidak boleh membungkam penagihan langganan asli. Pesanan
           billing yang ditulis server selalu membawa subscriptionId. */
        const already = orders.some(function (o) {
          return o.source === 'langganan' && o.status !== 'ditolak' &&
            o.subscriptionId === s.id &&
            normalizeWaNumber(o.waNumber) === normalizeWaNumber(s.wa) &&
            jakartaDateKey(new Date(o.createdAt)) === todayKey &&
            (o.items || []).some(function (it) { return it.id === s.itemId; });
        });
        if (already) { skipped.push({ subscriptionId: s.id, name: s.name, reason: 'Sudah dibuat hari ini.' }); return; }
        /* B1: dedup memeriksa JURNAL juga, bukan hanya pesanan
           tercatat — penagihan yang stoknya sudah terpotong tapi
           pesanannya belum tercatat (crash) tidak boleh ditagih dua
           kali. Normalnya jurnal sudah diselesaikan heal di atas
           (dan entri ini tidak tercapai); bila jurnal masih ada
           karena heal gagal, langganan ini dilewati dengan aman —
           penagihan berikutnya (heal berhasil) akan menagihnya. */
        if (pendingBillJournal && pendingBillJournal.dateKey === todayKey &&
            Array.isArray(pendingBillJournal.entries) &&
            pendingBillJournal.entries.some(function (en) { return en && en.subscriptionId === s.id; })) {
          skipped.push({ subscriptionId: s.id, name: s.name, reason: 'Penagihan sebelumnya terpotong crash dan belum dipulihkan — coba tagih lagi.' });
          logAgent('langganan', 'Penagihan langganan ' + s.name + ' dilewati: jurnal penagihan sebelumnya belum dipulihkan.', 'info');
          return;
        }
        if ((stock[s.itemId] || 0) < s.qty) {
          skipped.push({ subscriptionId: s.id, name: s.name, reason: 'Stok ' + MENU[s.itemId].name + ' tidak cukup (tersisa ' + (stock[s.itemId] || 0) + ', perlu ' + s.qty + ').' });
          logAgent('langganan', 'Penagihan langganan ' + s.name + ' (' + MENU[s.itemId].name + ' x' + s.qty + ') dilewati: stok tidak cukup.', 'info');
          return;
        }
        /* B4-B2: billing memakai promo aktif seperti POST /api/order —
           pelanggan langganan tidak boleh ditagih lebih mahal daripada
           pelanggan biasa untuk kue yang sama di hari yang sama.
           Tier dihitung dari subtotal PASCA-promo, bukan harga penuh. */
        const billPromo = getActivePromo();
        const unitPrice = promoUnitPrice(s.itemId, billPromo);
        const subtotal = unitPrice * s.qty;
        const billPromoApplied = (billPromo && unitPrice !== priceOf(s.itemId))
          ? { promoId: billPromo.id, itemId: billPromo.itemId, discountPct: billPromo.discountPct } : null;
        /* E-04 (ronde 6) — KEPUTUSAN PRODUK (didokumentasikan):
           sumber kebenaran tier adalah POIN AKUN (berbasis email),
           sama seperti order login (/api/order memakai
           accountPointsForEmail) dan /api/account/me. Sebelumnya
           billing memakai poin berbasis WA (accountPoints) — termasuk
           pesanan tamu yang belum diklaim (klaim butuh nama sama) —
           sehingga member yang sama ditagih beda Rp400 antara billing
           (Gold 10%) dan order login (Silver 5%). Kini: bila WA
           langganan terikat akun ber-email, tier dihitung dari
           accountPointsForEmail; bila tidak terikat (akun WA-only /
           tanpa akun), tetap memakai poin berbasis WA seperti dulu.
           Pesanan billing yang dibuat juga ditandai accountEmail akun
           itu, supaya poinnya masuk ke akun yang sama dan tier
           berikutnya tidak menyimpang lagi. */
        const billAcct = findAccount(normalizeWaNumber(s.wa));
        const billEmail = (billAcct && billAcct.email) ? normalizeEmail(billAcct.email) : null;
        const billPoints = billEmail
          ? accountPointsForEmail(billEmail, orders).points
          : accountPoints(normalizeWaNumber(s.wa), orders).points;
        const tierInfo = tierFor(billPoints);
        const tierDiscount = Math.round(subtotal * tierInfo.discountPct / 100);
        stock[s.itemId] -= s.qty;
        const billItem = { id: s.itemId, name: MENU[s.itemId].name, isi: MENU[s.itemId].isi, qty: s.qty, price: unitPrice, subtotal: subtotal };
        if (billPromoApplied) billItem.priceBefore = priceOf(s.itemId);
        const order = {
          id: 'NIA-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 900 + 100),
          nama: s.name,
          items: [billItem],
          subtotal: subtotal, total: subtotal - tierDiscount, totalQty: s.qty,
          method: 'qris', catatan: 'Langganan mingguan — setiap ' + s.day + '.',
          status: 'perlu-persetujuan', deducted: (function (d) { d[s.itemId] = s.qty; return d; })({}),
          senderName: s.name, waNumber: normalizeWaNumber(s.wa),
          accountEmail: billEmail,
          promoApplied: billPromoApplied, proofCheck: null,
          fulfil: fulfil, fulfilDate: fulfilDate, fulfilLabel: fulfilLabel,
          voucher: null, delivery: { method: 'ambil', zoneId: null, zoneName: 'Ambil Sendiri', fee: 0, freeShipping: false },
          tier: tierInfo.tier, tierDiscount: tierDiscount,
          /* R3-47: pesanan billing belum ada bukti bayar — pemilik
             jangan mengira pembayarannya sudah ada seperti pesanan
             biasa (badge ditampilkan kelompok lain). */
          proofRequired: true,
          proofUrl: null, subscriptionId: s.id, source: 'langganan',
          createdAt: new Date().toISOString()
        };
        order.agentMessage = agentMessageFor(order);
        orders.push(order);
        created.push({ id: order.id, name: s.name, itemId: s.itemId, qty: s.qty, total: order.total });
        journalEntries.push({ subscriptionId: s.id, orderId: order.id, itemId: s.itemId, qty: s.qty });
        try {
          const accounts = loadAccounts();
          if (!accounts.some(function (a) { return normalizeWaNumber(a.wa) === normalizeWaNumber(s.wa); })) {
            accounts.push({ name: s.name, wa: normalizeWaNumber(s.wa), createdAt: new Date().toISOString() });
            saveAccounts(accounts);
          }
        } catch (e) { /* abaikan — pesanan tetap sah */ }
      });
    if (created.length) {
      /* B1: jurnal ditulis SEBELUM stok dipotong di file (pola
         pending-order): crash sesudah titik ini dipulihkan boot /
         penagihan berikutnya — stok dikembalikan bila pesanan belum
         tercatat, jurnal dibuang bila pesanan sudah tercatat.
         Arah gagal yang baru (dicatat jujur): crash di antara tulis
         jurnal dan tulis stok = tidak ada yang hilang (stok masih
         stockBefore, heal hanya menghapus jurnal); crash di antara
         tulis stok dan tulis pesanan = stok dikembalikan heal.
         Yang TIDAK lagi mungkin: stok terpotong tanpa jejak. */
      saveJson(PENDING_BILL_FILE, { dateKey: todayKey, stockBefore: stockBeforeBill,
        entries: journalEntries, createdAt: new Date().toISOString() });
      saveJson(STOCK_FILE, stock);
      saveJson(ORDERS_FILE, orders);
      try { fs.unlinkSync(PENDING_BILL_FILE); } catch (e) { /* heal berikutnya menghapusnya */ }
    }
    logAgent('langganan', 'Penagihan langganan ' + todayDay + ': ' + created.length +
      ' pesanan dibuat, ' + skipped.length + ' dilewati.', 'info');
    releaseFileLock();
    return sendJson(res, 200, { day: todayDay, created: created, skipped: skipped,
      createdCount: created.length, skippedCount: skipped.length });
    } finally { releaseFileLock(); } /* 6B-01 */
  }
  if (req.method === 'POST' && pathname.indexOf('/api/subscriptions/') === 0) {
    const parts = pathname.slice('/api/subscriptions/'.length).split('/');
    const id = decodeURIComponent(parts[0] || '');
    if (parts[1] !== 'cancel' || parts.length !== 2) {
      return sendJson(res, 404, { error: 'Aksi langganan tidak dikenal.' });
    }
    try { await readBody(req); } catch (e) { /* body boleh kosong */ }
    const subs = loadSubscriptions();
    const sub = subs.find(function (s) { return s.id === id; });
    if (!sub) return sendJson(res, 404, { error: 'Langganan tidak ditemukan.' });
    /* E-11 (ronde 6): batal 2x -> 409, bukan 200 lagi. */
    if (sub.status === 'dibatalkan') {
      return sendJson(res, 409, { error: 'Langganan ini sudah dibatalkan.' });
    }
    sub.status = 'dibatalkan';
    saveSubscriptions(subs);
    return sendJson(res, 200, { subscription: sub });
  }

  /* ---- Tukar poin -> voucher diskon 10% sekali pakai ----
     POST /api/points/redeem {wa, points}: minimal 10 poin per penukaran;
     saldo dihitung dari pesanan diterima dikurangi penukaran sebelumnya;
     voucher baru berkode POIN-XXXX (acak 4 karakter). */
  if (req.method === 'POST' && pathname === '/api/points/redeem') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    /* Selidikan (11) ronde 2: tukar poin lintas proses — bungkus
       cek-saldo -> buat voucher -> catat penukaran dalam kunci file
       (R2-16), supaya dua proses tidak menukar poin yang sama.
       B5: varian async supaya menunggu lock tidak membekukan loop. */
    try { await acquireFileLockAsync(); } catch (e) {
      return sendJson(res, 503, { error: 'Server sibuk, coba lagi sebentar.' });
    }
    try {
    const wa = normalizeWaNumber(body.wa);
    const pts = Math.floor(Number(body.points));
    if (!validWaNumber(wa)) return sendJson(res, 400, { error: 'Nomor WhatsApp tidak valid.' });
    const orders = loadOrders();
    const hasAccount = findAccount(wa) ||
      customersFromOrders(orders).some(function (c) { return c.waNumber === wa; });
    if (!hasAccount) return sendJson(res, 404, { error: 'Akun tidak ditemukan.' });
    if (!Number.isInteger(pts) || pts < 10) {
      return sendJson(res, 400, { error: 'Minimal 10 poin untuk ditukar.' });
    }
    const ap = accountPoints(wa, orders);
    if (ap.points < pts) {
      return sendJson(res, 400, { error: 'Poin tidak cukup (saldo ' + ap.points + ' poin).' });
    }
    const vouchers = loadVouchers();
    let code;
    do {
      code = 'POIN-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    } while (vouchers.some(function (v) { return v.code === code; }));
    const v = { code: code, discountPct: 10, maxUses: 1, usedCount: 0,
      /* Selidikan (10): voucher POIN tidak lagi berlaku selamanya —
         kedaluwarsa 30 hari sejak ditukar (tanggal WIB, berlaku sampai
         akhir hari itu — sama seperti voucher lain, B3). */
      expiresAt: jakartaDateKey(new Date(Date.now() + 30 * 24 * 3600 * 1000)),
      active: true, createdAt: new Date().toISOString(), forWa: wa };
    /* Gelombang 2 (#10): SATU arah — redemption dicatat DULU, voucher
       sesudahnya, dengan jurnal atomik sebelumnya. Crash di antara
       kedua tulis → boot membuat ulang voucher yang SAMA dari jurnal
       (poin tidak hangus, voucher tidak ganda). Crash sebelum
       redemption tercatat → poin utuh, jurnal dibuang. */
    saveJson(REDEEM_JOURNAL_FILE, { wa: wa, points: pts, voucherCode: code,
      voucher: v, createdAt: new Date().toISOString() });
    const redemptions = loadRedemptions();
    redemptions.push({ wa: wa, points: pts, voucherCode: code, createdAt: new Date().toISOString() });
    saveRedemptions(redemptions);
    vouchers.push(v);
    saveVouchers(vouchers);
    try { fs.unlinkSync(REDEEM_JOURNAL_FILE); } catch (e) { /* abaikan */ }
    return sendJson(res, 201, { voucher: v, pointsLeft: ap.points - pts });
    } finally { releaseFileLock(); }
  }

  /* ---- Backup data (gelombang 5, diperluas R2-15) ----
     GET /api/backup: seluruh data toko sebagai satu JSON (tanpa foto/
     binary — hanya URL bukti yang berupa teks). Kini mencakup SEMUA
     file DATA_DIR yang relevan: akun, sesi member, ulasan, langganan,
     penukaran poin, kunjungan, jejak agen, costing, penanda rekap
     mingguan, langganan + status push, vapid (KUNCI PUBLIK SAJA),
     dan status kunci Gemini (HANYA configured/source).
     TIDAK PERNAH ikut: nilai kunci Gemini, private key VAPID, kata
     sandi dashboard, token sesi dashboard (secret) — lihat README
     bagian "Backup & restore". Akun disertakan TANPA passwordHash.
     Foto kue (cake-photos/) + foto bukti (proofs/) TIDAK ikut JSON
     backup — dipulihkan terpisah (salin foldernya kembali).
     POST /api/restore (owner-locked): terima JSON backup, validasi,
     tulis ke DATA_DIR via saveJson, kembalikan ringkasan. */
  if (req.method === 'GET' && pathname === '/api/backup') {
    return sendJson(res, 200, {
      exportedAt: new Date().toISOString(),
      orders: loadOrders(),
      stock: loadStock(),
      promos: loadPromos(),
      vouchers: loadVouchers(),
      zones: loadZones(),
      prices: loadPrices(),
      settings: loadSettings(),
      accounts: loadAccounts().map(function (a) {
        return { name: a.name, wa: a.wa, email: a.email || null, createdAt: a.createdAt || null };
      }),
      /* R3-39: token sesi member TIDAK PERNAH ikut backup — token
         mentah di file backup = sesi yang sudah dimatikan bisa hidup
         lagi lewat restore. Field 'sessions' juga ditolak saat
         restore (lihat POST /api/restore). */
      sessions: { included: false, note: 'Token sesi member adalah secret dan tidak ikut backup.' },
      reviews: loadReviews(),
      subscriptions: loadSubscriptions(),
      redemptions: loadRedemptions(),
      visits: loadVisits(),
      'agent-log': loadAgentLog(),
      costing: loadCosting(),
      'weekly-summary-sent': loadWeeklySent(),
      'push-subscriptions': loadSubs(),
      'push-state': loadPushState(),
      vapid: { publicKey: vapidPublicKeyB64url() },
      'gemini-key': { configured: hasGeminiKey(), source: geminiKeySource() },
      'dashboard-sessions': { included: false, note: 'Token sesi dashboard adalah secret dan tidak ikut backup.' }
    });
  }
  /* R3-04: validasi nilai restore — SATU field di luar rentang =
     SELURUH restore ditolak (400), tidak ada yang ditulis. Batasnya
     sama seperti validator endpoint aslinya (diskon 0–50%, harga
     1–10.000.000, stok 0–200, qty >= 1 bulat, status/itemId dikenal,
     tanggal harus bisa di-parse). */
  function restoreBad(errors, msg) { errors.push(msg); }
  function restoreDateOk(v) {
    return v === null || v === undefined || (typeof v === 'string' && v !== '' && isValidDateValue(v));
  }
  /* 6B-41/#11: tanggal kalender BENAR — '2026-13-45' lolos regex
     \d{4}-\d{2}-\d{2} dan new Date() (Invalid) tidak dipakai di sini
     karena restoreDateOk menerima string apa pun yang bisa di-parse;
     cek bulan 1–12 + hari sesuai bulan (termasuk kabisat). */
  function restoreCalendarDateOk(v) {
    if (typeof v !== 'string') return false;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return false;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1) return false;
    var leap = (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0));
    var dim = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
    return d <= dim;
  }
  function validateRestoreValue(key, val, errors) {
    var i, x;
    if (key === 'orders') {
      for (i = 0; i < val.length; i++) {
        x = val[i];
        if (!x || typeof x !== 'object') { restoreBad(errors, 'orders[' + i + ']: bukan objek.'); return; }
        /* Pesanan sah selalu punya id + items + createdAt — pesanan
           palsu tanpa ketiganya ditolak (R3-04: restore pesanan palsu
           -> 400), bukan lolos karena field-nya "tidak ada". */
        if (typeof x.id !== 'string' || !x.id.trim()) { restoreBad(errors, 'orders[' + i + ']: id wajib diisi.'); return; }
        /* B4-A11 (penutup jalur masuk): id + proofCheck.verdict jahat
           lolos restore lalu dirender dashboard — status sudah ditolak
           di atas, tapi id/verdict belum. id tidak boleh mengandung
           karakter pemecah HTML; verdict hanya 3 nilai yang ditulis
           server (tidak-dicek/bukan-bukti/kemungkinan-bukti). */
        if (/[<>"'&]/.test(x.id)) { restoreBad(errors, 'orders[' + i + ']: id mengandung karakter tidak valid.'); return; }
        /* 6B-21: id dibatasi panjangnya (id server ~20 karakter;
           'NIA-' + 10.000 karakter lolos sebelumnya). */
        if (x.id.length > 100) { restoreBad(errors, 'orders[' + i + ']: id terlalu panjang (maks 100 karakter).'); return; }
        if (x.proofCheck !== undefined && x.proofCheck !== null) {
          if (typeof x.proofCheck !== 'object') { restoreBad(errors, 'orders[' + i + ']: proofCheck bukan objek.'); return; }
          if (x.proofCheck.verdict !== undefined && ['tidak-dicek', 'bukan-bukti', 'kemungkinan-bukti'].indexOf(x.proofCheck.verdict) === -1) { restoreBad(errors, 'orders[' + i + ']: proofCheck.verdict tidak dikenal.'); return; }
          if (x.proofCheck.checkedAt !== undefined && x.proofCheck.checkedAt !== null && !restoreDateOk(x.proofCheck.checkedAt)) { restoreBad(errors, 'orders[' + i + ']: proofCheck.checkedAt tidak valid.'); return; }
          /* 6B-19: note bukti dibatasi (catatan server pendek). */
          if (x.proofCheck.note !== undefined && x.proofCheck.note !== null && (typeof x.proofCheck.note !== 'string' || x.proofCheck.note.length > 500)) { restoreBad(errors, 'orders[' + i + ']: proofCheck.note terlalu panjang (maks 500 karakter).'); return; }
        }
        if (!Array.isArray(x.items) || x.items.length === 0) { restoreBad(errors, 'orders[' + i + ']: items wajib diisi.'); return; }
        if (!x.createdAt || !restoreDateOk(x.createdAt)) { restoreBad(errors, 'orders[' + i + ']: createdAt wajib valid.'); return; }
        if (x.status !== undefined && ORDER_STATUSES.indexOf(x.status) === -1) { restoreBad(errors, 'orders[' + i + ']: status tidak dikenal (' + x.status + ').'); return; }
        if (!restoreDateOk(x.approvedAt)) { restoreBad(errors, 'orders[' + i + ']: approvedAt tidak valid.'); return; }
        /* D-5a (ronde 5): total/subtotal dibatasi ≤ Rp10.000.000 —
           restore total 1e15 membuat pemasukan dashboard Rp1e15.
           Pesanan terbesar yang wajar (99 box × 6 kue × Rp10.000)
           di bawah Rp6.000.000; total juga tidak boleh melebihi
           subtotal + ongkir maks (Rp1.000.000). */
        if (x.total !== undefined && !(typeof x.total === 'number' && isFinite(x.total) && x.total >= 0 && x.total <= 10000000)) { restoreBad(errors, 'orders[' + i + ']: total tidak valid.'); return; }
        /* B4-A3: subtotal/totalQty juga wajib angka — total string saja
           yang divalidasi membuat pemasukan dashboard jadi string
           gabungan ("01000004000") lewat restore. */
        if (x.subtotal !== undefined && !(typeof x.subtotal === 'number' && isFinite(x.subtotal) && x.subtotal >= 0 && x.subtotal <= 10000000)) { restoreBad(errors, 'orders[' + i + ']: subtotal tidak valid.'); return; }
        if (typeof x.total === 'number' && typeof x.subtotal === 'number' && x.total > x.subtotal + 1000000) { restoreBad(errors, 'orders[' + i + ']: total melebihi subtotal + ongkir maks.'); return; }
        if (x.totalQty !== undefined && (!Number.isInteger(x.totalQty) || x.totalQty < 1)) { restoreBad(errors, 'orders[' + i + ']: totalQty harus bilangan bulat >= 1.'); return; }
        if (x.voucher && x.voucher.code) {
          if (x.voucher.discountPct !== undefined && (!Number.isInteger(x.voucher.discountPct) || x.voucher.discountPct < 0 || x.voucher.discountPct > 50)) { restoreBad(errors, 'orders[' + i + ']: discountPct voucher di luar 0–50.'); return; }
          /* BH7-B-01: kode voucher pesanan HARUS kanonik (trim + huruf
             besar, 3–20 huruf/angka/'-' seperti vouchers[].code) —
             'satu50'/' SATU50 ' ditolak mentah-mentah, bukan lolos lalu
             dihitung sebagai voucher lain oleh voucherApprovedUses. */
          if (typeof x.voucher.code !== 'string' || x.voucher.code !== x.voucher.code.trim().toUpperCase() ||
              !/^[A-Z0-9][A-Z0-9-]{2,19}$/.test(x.voucher.code)) { restoreBad(errors, 'orders[' + i + ']: voucher.code harus kanonik (huruf besar, tanpa spasi, 3–20 karakter).'); return; }
        }
        /* BH7-B-08: rejectApplied HARUS boolean — string "true"/"false"
           diterima lalu dinormalisasi jadi boolean saat restore ditulis
           (pola vouchers.active/voided + redemptions.void); angka dan
           nilai lain ditolak. String "false" yang lolos sebagai string
           truthy membuat heal tidak pernah mengembalikan stok. */
        if (x.rejectApplied !== undefined && x.rejectApplied !== null && typeof x.rejectApplied !== 'boolean' &&
            !(typeof x.rejectApplied === 'string' && (x.rejectApplied.trim().toLowerCase() === 'true' || x.rejectApplied.trim().toLowerCase() === 'false'))) {
          restoreBad(errors, 'orders[' + i + ']: rejectApplied harus true/false.'); return;
        }
        /* 6B-17: discountAmount voucher harus angka >= 0 (bukan string/
           negatif — cek approve memakai >0, jadi tanpa efek uang, tapi
           data rusak tidak boleh tersimpan). */
        if (x.voucher !== undefined && x.voucher !== null) {
          if (typeof x.voucher !== 'object') { restoreBad(errors, 'orders[' + i + ']: voucher bukan objek.'); return; }
          if (x.voucher.discountAmount !== undefined && x.voucher.discountAmount !== null && !(typeof x.voucher.discountAmount === 'number' && isFinite(x.voucher.discountAmount) && x.voucher.discountAmount >= 0 && x.voucher.discountAmount <= 10000000)) { restoreBad(errors, 'orders[' + i + ']: voucher.discountAmount harus angka 0–10.000.000.'); return; }
        }
        if (x.items !== undefined) {
          if (!Array.isArray(x.items)) { restoreBad(errors, 'orders[' + i + ']: items harus daftar.'); return; }
          var qtyById = {};
          for (var j = 0; j < x.items.length; j++) {
            var it = x.items[j];
            if (!it || !MENU[it.id]) { restoreBad(errors, 'orders[' + i + ']: itemId tidak dikenal.'); return; }
            /* A3 (ronde 5): qty item 1–99 seperti pembuatan pesanan
               (POST /api/order menolak qty > 99) — qty 150 lewat
               restore lalu ditolak = stok hantu +150 box. */
            if (!Number.isInteger(it.qty) || it.qty < 1 || it.qty > 99) { restoreBad(errors, 'orders[' + i + ']: qty item harus bilangan bulat 1–99.'); return; }
            /* 6B-06/6B-07: price/subtotal item harus angka >= 0 —
               string "abc" membuat nota dashboard 'RpNaN'. */
            if (it.price !== undefined && !(typeof it.price === 'number' && isFinite(it.price) && it.price >= 0 && it.price <= 10000000)) { restoreBad(errors, 'orders[' + i + ']: price item harus angka 0–10.000.000.'); return; }
            if (it.subtotal !== undefined && !(typeof it.subtotal === 'number' && isFinite(it.subtotal) && it.subtotal >= 0 && it.subtotal <= 10000000)) { restoreBad(errors, 'orders[' + i + ']: subtotal item harus angka 0–10.000.000.'); return; }
            /* 6B-08: nama item TIDAK divalidasi di sini — dinormalisasi
               ke nama menu saat restore ditulis (lihat di bawah), jadi
               'Brownies Palsu' untuk id lapis tidak pernah tampil. */
            qtyById[it.id] = (qtyById[it.id] || 0) + it.qty;
          }
          /* A3 (ronde 5): `deducted` = stok yang sudah dipotong saat
             pesanan dibuat — tidak boleh melebihi qty item itu sendiri
             (deducted {lapis:5} untuk 1 box, atau negatif, lalu ditolak
             = stok digelembungkan/dikurangi lewat restore + tolak). */
          if (x.deducted !== undefined && x.deducted !== null) {
            if (typeof x.deducted !== 'object' || Array.isArray(x.deducted)) { restoreBad(errors, 'orders[' + i + ']: deducted harus objek.'); return; }
            var dKeys = Object.keys(x.deducted);
            for (var k = 0; k < dKeys.length; k++) {
              var dId = dKeys[k], dVal = x.deducted[dId];
              if (!MENU[dId] || qtyById[dId] === undefined) { restoreBad(errors, 'orders[' + i + ']: deducted untuk kue yang tidak dipesan (' + dId + ').'); return; }
              if (!Number.isInteger(dVal) || dVal < 0 || dVal > qtyById[dId]) { restoreBad(errors, 'orders[' + i + ']: deducted ' + dId + ' harus bilangan bulat 0–' + qtyById[dId] + '.'); return; }
            }
          }
        }
        /* 6B-05 s.d. 6B-21 (ronde 6): field pesanan yang lolos restore.
           Semua cek di sini "bila diisi harus valid" — field yang tidak
           ada dibiarkan (pesanan lama), kecuali yang sudah wajib di atas. */
        /* 6B-05: totalQty harus konsisten dengan jumlah qty items —
           totalQty 1.000.000 untuk 1 box merusak metrik pelanggan. */
        if (x.totalQty !== undefined) {
          var sumQty = (x.items || []).reduce(function (s, it) { return s + (it.qty || 0); }, 0);
          if (x.totalQty !== sumQty) { restoreBad(errors, 'orders[' + i + ']: totalQty (' + x.totalQty + ') tidak cocok dengan jumlah qty items (' + sumQty + ').'); return; }
        }
        /* 6B-10: waNumber harus string berformat WA (bukan number,
           bukan 'bukan-wa' — yang ternormalisasi jadi kunci pelanggan
           'bukanwa'). */
        if (x.waNumber !== undefined && x.waNumber !== null && (typeof x.waNumber !== 'string' || !validWaNumber(x.waNumber))) { restoreBad(errors, 'orders[' + i + ']: waNumber bukan nomor WA valid.'); return; }
        /* 6B-11: nama harus string maks 100 karakter (samakan register). */
        if (x.nama !== undefined && x.nama !== null && (typeof x.nama !== 'string' || x.nama.length > 100)) { restoreBad(errors, 'orders[' + i + ']: nama harus string maks 100 karakter.'); return; }
        /* 6B-12/6B-13: method + fulfil hanya enum yang ditulis server. */
        if (x.method !== undefined && x.method !== null && ['qris', 'dana'].indexOf(x.method) === -1) { restoreBad(errors, 'orders[' + i + ']: method tidak dikenal (' + x.method + ').'); return; }
        if (x.fulfil !== undefined && x.fulfil !== null && ['today', 'tomorrow'].indexOf(x.fulfil) === -1) { restoreBad(errors, 'orders[' + i + ']: fulfil tidak dikenal (' + x.fulfil + ').'); return; }
        /* 6B-14: fulfilDate harus tanggal valid. */
        if (x.fulfilDate !== undefined && x.fulfilDate !== null && !restoreDateOk(x.fulfilDate)) { restoreBad(errors, 'orders[' + i + ']: fulfilDate tidak valid.'); return; }
        /* 6B-15/6B-16: tier hanya enum member; tierDiscount angka >= 0. */
        if (x.tier !== undefined && x.tier !== null && ['Bronze', 'Silver', 'Gold'].indexOf(x.tier) === -1) { restoreBad(errors, 'orders[' + i + ']: tier tidak dikenal (' + x.tier + ').'); return; }
        if (x.tierDiscount !== undefined && x.tierDiscount !== null && !(typeof x.tierDiscount === 'number' && isFinite(x.tierDiscount) && x.tierDiscount >= 0 && x.tierDiscount <= 10000000)) { restoreBad(errors, 'orders[' + i + ']: tierDiscount harus angka 0–10.000.000.'); return; }
        /* 6B-09: delivery.fee harus angka >= 0 (bukan string/'-50000').
           BH7-B-13: delivery array DITOLAK (array adalah object) +
           zoneId dibatasi 100 karakter (1 MB lolos sebelumnya). */
        if (x.delivery !== undefined && x.delivery !== null) {
          if (typeof x.delivery !== 'object' || Array.isArray(x.delivery)) { restoreBad(errors, 'orders[' + i + ']: delivery bukan objek.'); return; }
          if (x.delivery.fee !== undefined && x.delivery.fee !== null && !(typeof x.delivery.fee === 'number' && isFinite(x.delivery.fee) && x.delivery.fee >= 0 && x.delivery.fee <= 1000000)) { restoreBad(errors, 'orders[' + i + ']: delivery.fee harus angka 0–1.000.000.'); return; }
          if (x.delivery.zoneId !== undefined && x.delivery.zoneId !== null && (typeof x.delivery.zoneId !== 'string' || x.delivery.zoneId.length > 100)) { restoreBad(errors, 'orders[' + i + ']: delivery.zoneId harus string maks 100 karakter.'); return; }
        }
        /* 6B-18: proofUrl hanya path /proofs/... yang ditulis server —
           'javascript:...' dirender dashboard sebagai link/img. */
        if (x.proofUrl !== undefined && x.proofUrl !== null && (typeof x.proofUrl !== 'string' || !/^\/proofs\/[A-Za-z0-9._-]+\.(jpg|png|webp)$/i.test(x.proofUrl))) { restoreBad(errors, 'orders[' + i + ']: proofUrl harus path /proofs/...'); return; }
        /* 6B-20: agentMessage dibatasi panjangnya. */
        if (x.agentMessage !== undefined && x.agentMessage !== null && (typeof x.agentMessage !== 'string' || x.agentMessage.length > 1000)) { restoreBad(errors, 'orders[' + i + ']: agentMessage terlalu panjang (maks 1.000 karakter).'); return; }
        /* 6B-04: source hanya 'biasa'/'langganan' yang ditulis server;
           pesanan langganan WAJIB membawa subscriptionId (kecocokan
           dengan langganan yang ada dicek lintas-field sesudah semua
           field lolos — lihat POST /api/restore di bawah). */
        if (x.source !== undefined && x.source !== null && ['biasa', 'langganan'].indexOf(x.source) === -1) { restoreBad(errors, 'orders[' + i + ']: source tidak dikenal (' + x.source + ').'); return; }
        if (x.source === 'langganan' && (typeof x.subscriptionId !== 'string' || !x.subscriptionId.trim())) { restoreBad(errors, 'orders[' + i + ']: pesanan langganan wajib punya subscriptionId.'); return; }
        /* BH7-B-13: senderName string maks 100 (1 MB / number lolos). */
        if (x.senderName !== undefined && x.senderName !== null && (typeof x.senderName !== 'string' || x.senderName.length > 100)) { restoreBad(errors, 'orders[' + i + ']: senderName harus string maks 100 karakter.'); return; }
        /* BH7-B-13: accountEmail harus format email bila diisi. */
        if (x.accountEmail !== undefined && x.accountEmail !== null && x.accountEmail !== '' && (typeof x.accountEmail !== 'string' || x.accountEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.accountEmail))) { restoreBad(errors, 'orders[' + i + ']: accountEmail tidak valid.'); return; }
        /* BH7-B-13: proofRequired harus boolean ketat ("yes" itu truthy). */
        if (x.proofRequired !== undefined && x.proofRequired !== null && typeof x.proofRequired !== 'boolean') { restoreBad(errors, 'orders[' + i + ']: proofRequired harus true/false.'); return; }
        /* BH7-B-13: tolak field yang tidak dikenal di pesanan (isAdmin/
           paid/dll. hanya membengkak + bisa disalahartikan) — daftar
           ini = semua field yang ditulis server (POST /api/order,
           billing, approve/status, heal). */
        var ORDER_KEYS = ['id', 'nama', 'items', 'subtotal', 'total', 'totalQty', 'method', 'catatan', 'status', 'deducted', 'senderName', 'waNumber', 'accountEmail', 'promoApplied', 'proofCheck', 'fulfil', 'fulfilDate', 'fulfilLabel', 'voucher', 'delivery', 'tier', 'tierDiscount', 'proofUrl', 'proofHash', 'createdAt', 'agentMessage', 'approvedAt', 'rejectApplied', 'proofRequired', 'subscriptionId', 'source', 'cutoffNote'];
        if (!Object.keys(x).every(function (k) { return ORDER_KEYS.indexOf(k) !== -1; })) { restoreBad(errors, 'orders[' + i + ']: field tidak dikenal.'); return; }
        /* BH7-B-13: tolak field yang tidak dikenal di tiap item pesanan
           (secret/dll. hanya membengkak). */
        var ITEM_KEYS = ['id', 'name', 'isi', 'qty', 'price', 'subtotal', 'priceBefore'];
        for (var ji = 0; ji < (x.items || []).length; ji++) {
          if (!x.items[ji] || !Object.keys(x.items[ji]).every(function (k) { return ITEM_KEYS.indexOf(k) !== -1; })) { restoreBad(errors, 'orders[' + i + ']: field item tidak dikenal.'); return; }
        }
      }
    } else if (key === 'stock') {
      Object.keys(val).forEach(function (id) {
        if (!MENU[id]) restoreBad(errors, 'stock: kue tidak dikenal (' + id + ').');
        else if (!Number.isInteger(val[id]) || val[id] < 0 || val[id] > 200) restoreBad(errors, 'stock ' + id + ': harus 0–200.');
      });
    } else if (key === 'prices') {
      Object.keys(val).forEach(function (id) {
        if (!MENU[id]) restoreBad(errors, 'prices: kue tidak dikenal (' + id + ').');
        else if (!Number.isInteger(val[id]) || val[id] < 1 || val[id] > 10000000) restoreBad(errors, 'prices ' + id + ': harus 1–10.000.000.');
      });
    } else if (key === 'vouchers') {
      for (i = 0; i < val.length; i++) {
        x = val[i];
        if (!x || typeof x !== 'object') { restoreBad(errors, 'vouchers[' + i + ']: bukan objek.'); return; }
        /* 6B-23: code harus 3–20 karakter huruf/angka (boleh '-' di
           tengah — kode server POIN-XXXX/SETIA-XXXX memakai '-'; regex
           laporan /^[A-Z0-9]{3,20}$/ mentah akan menolak kode server
           sendiri, jadi '-' diizinkan, huruf kecil/simbol tetap ditolak).
           Samakan live POST /api/vouchers yang menolak 'AB'/'hack-!'.
           BH7-B-15(c): PENGETATAN — samakan dengan live (3–20
           huruf/angka); '-' HANYA dalam bentuk yang ditulis server
           sendiri (POIN-XXX / SETIA-XXX, 3–4 karakter acak — server
           menulis 4, matriks ronde 6 memakai 3) — 'A--',
           'AB-', 'A-B', 'POIN--X' DITOLAK. Tanpa pengecualian ini,
           backup berisi voucher hasil tukar poin tidak bisa
           di-restore (matriks 'base voucher POIN-DS2 (tanda -) 200'
           harus tetap hijau). */
        if (typeof x.code !== 'string' || !(/^[A-Z0-9]{3,20}$/.test(x.code) || /^(POIN|SETIA)-[A-Z0-9]{3,4}$/.test(x.code))) { restoreBad(errors, 'vouchers[' + i + ']: code harus 3–20 huruf/angka.'); return; }
        /* 6B-22: discountPct 5–50, samakan live POST (0% lolos restore
           tapi ditolak POST). */
        if (!Number.isInteger(x.discountPct) || x.discountPct < 5 || x.discountPct > 50) { restoreBad(errors, 'vouchers[' + i + ']: discountPct harus 5–50.'); return; }
        /* A7 (ronde 5): active/voided harus boolean — string "false"
           itu truthy di JS, jadi voucher nonaktif tetap hidup dan
           voucher hidup malah mati. String "true"/"false" diterima
           lalu dinormalisasi jadi boolean saat restore ditulis (lihat
           di bawah); nilai lain ditolak. forWa harus nomor WA valid
           bila diisi (voucher reward terikat satu WA). */
        var boolFields = ['active', 'voided'];
        for (var bf = 0; bf < boolFields.length; bf++) {
          var f = boolFields[bf];
          if (x[f] !== undefined && x[f] !== null && typeof x[f] !== 'boolean' &&
              !(typeof x[f] === 'string' && (x[f].trim().toLowerCase() === 'true' || x[f].trim().toLowerCase() === 'false'))) {
            restoreBad(errors, 'vouchers[' + i + ']: ' + f + ' harus true/false.'); return;
          }
        }
        /* 6B-24: forWa harus STRING berformat WA bila diisi — number
           lolos validWaNumber (String(number)) dan tersimpan sebagai
           number, padahal live selalu string. */
        if (x.forWa !== undefined && x.forWa !== null && x.forWa !== '' && (typeof x.forWa !== 'string' || !validWaNumber(x.forWa))) { restoreBad(errors, 'vouchers[' + i + ']: forWa bukan nomor WA valid.'); return; }
        if (x.maxUses !== undefined && (!Number.isInteger(x.maxUses) || x.maxUses < 1 || x.maxUses > 1000)) { restoreBad(errors, 'vouchers[' + i + ']: maxUses harus bilangan bulat 1–1000.'); return; }
        /* #11: usedCount dibatasi 1.000 (= maxUses maks) — 1e9 membuat
           cek voucher selalu tidak valid tanpa jejak. */
        if (x.usedCount !== undefined && (!Number.isInteger(x.usedCount) || x.usedCount < 0 || x.usedCount > 1000)) { restoreBad(errors, 'vouchers[' + i + ']: usedCount harus bilangan bulat 0–1000.'); return; }
        /* BH7-B-13: voidReason dibatasi 500 karakter (1 MB lolos). */
        if (x.voidReason !== undefined && x.voidReason !== null && (typeof x.voidReason !== 'string' || x.voidReason.length > 500)) { restoreBad(errors, 'vouchers[' + i + ']: voidReason harus string maks 500 karakter.'); return; }
        /* BH7-B-13: expiresAt + createdAt WAJIB ada dan valid (null/
           hilang lolos sebelumnya). Konsekuensi yang dicatat: voucher
           live tanpa kedaluwarsa (expiresAt null — dashboard
           membolehkan) tidak bisa di-restore apa adanya; pemilik
           perlu memberi kedaluwarsa dulu. */
        if (typeof x.expiresAt !== 'string' || !x.expiresAt || !isValidDateValue(x.expiresAt)) { restoreBad(errors, 'vouchers[' + i + ']: expiresAt wajib diisi dan valid.'); return; }
        if (typeof x.createdAt !== 'string' || !x.createdAt || !isValidDateValue(x.createdAt)) { restoreBad(errors, 'vouchers[' + i + ']: createdAt wajib diisi dan valid.'); return; }
      }
    } else if (key === 'promos') {
      for (i = 0; i < val.length; i++) {
        x = val[i];
        if (!x || typeof x !== 'object') { restoreBad(errors, 'promos[' + i + ']: bukan objek.'); return; }
        /* 6B-25: id wajib ada (tanpa id, GET /api/promos = [null]). */
        if (typeof x.id !== 'string' || !x.id.trim() || x.id.length > 100) { restoreBad(errors, 'promos[' + i + ']: id wajib diisi (maks 100 karakter).'); return; }
        if (x.itemId !== undefined && x.itemId !== 'all' && !MENU[x.itemId]) { restoreBad(errors, 'promos[' + i + ']: itemId tidak dikenal.'); return; }
        /* 6B-26: satu-satunya promo yang ditulis server adalah diskon
           20% (maybeProposePromo) — 0% (tanpa diskon) atau nilai lain
           bukan promo sistem. */
        if (x.discountPct !== 20) { restoreBad(errors, 'promos[' + i + ']: discountPct harus 20 (satu-satunya promo sistem).'); return; }
        if (x.status !== undefined && ['diusulkan', 'aktif', 'ditolak', 'berhenti'].indexOf(x.status) === -1) { restoreBad(errors, 'promos[' + i + ']: status tidak dikenal.'); return; }
        /* 6B-27: reason dibatasi panjangnya. */
        if (x.reason !== undefined && x.reason !== null && (typeof x.reason !== 'string' || x.reason.length > 500)) { restoreBad(errors, 'promos[' + i + ']: reason terlalu panjang (maks 500 karakter).'); return; }
        if (!restoreDateOk(x.createdAt)) { restoreBad(errors, 'promos[' + i + ']: createdAt tidak valid.'); return; }
      }
    } else if (key === 'zones') {
      var zoneIds = {};
      for (i = 0; i < val.length; i++) {
        x = val[i];
        if (!x || typeof x !== 'object') { restoreBad(errors, 'zones[' + i + ']: bukan objek.'); return; }
        /* 6B-28: nama wajib tidak kosong dan maks 50 karakter — samakan
           live POST /api/zones (kosong 400, 5.000 karakter di-slice 50). */
        if (typeof x.name !== 'string' || !x.name.trim() || x.name.trim().length > 50) { restoreBad(errors, 'zones[' + i + ']: name wajib diisi (maks 50 karakter).'); return; }
        /* 6B-29: id wajib ada dan unik — tanpa id / id ganda, pemilihan
           zona by-id jadi ambigu. */
        if (typeof x.id !== 'string' || !x.id.trim() || x.id.length > 100) { restoreBad(errors, 'zones[' + i + ']: id wajib diisi (maks 100 karakter).'); return; }
        if (zoneIds[x.id]) { restoreBad(errors, 'zones[' + i + ']: id ganda (' + x.id + ').'); return; }
        zoneIds[x.id] = true;
        if (x.fee !== undefined && (!Number.isInteger(x.fee) || x.fee < 0 || x.fee > 1000000)) { restoreBad(errors, 'zones[' + i + ']: fee harus 0–1.000.000.'); return; }
      }
    } else if (key === 'settings') {
      if (val.open !== undefined && typeof val.open !== 'boolean') restoreBad(errors, 'settings: open harus true/false.');
      if (val.freeShippingThreshold !== undefined && (!Number.isInteger(val.freeShippingThreshold) || val.freeShippingThreshold < 0 || val.freeShippingThreshold > 10000000)) restoreBad(errors, 'settings: freeShippingThreshold harus 0–10.000.000.');
      /* 6B-30: openMessage harus string 1–200 karakter (samakan POST
         /api/shop-settings; loadSettings juga memotong ke 200). */
      if (val.openMessage !== undefined && (typeof val.openMessage !== 'string' || !val.openMessage.trim() || val.openMessage.trim().length > 200)) restoreBad(errors, 'settings: openMessage harus string 1–200 karakter.');
      /* #11: kunci settings yang tidak dikenal hanya membengkakkan
         file/backup (loadSettings mengabaikannya) — tolak. */
      Object.keys(val).forEach(function (k) {
        if (['open', 'freeShippingThreshold', 'openMessage'].indexOf(k) === -1) restoreBad(errors, 'settings: kunci tidak dikenal (' + k + ').');
      });
    } else if (key === 'accounts') {
      for (i = 0; i < val.length; i++) {
        x = val[i];
        if (!x || typeof x !== 'object') { restoreBad(errors, 'accounts[' + i + ']: bukan objek.'); return; }
        /* D-5b (ronde 5): wa/email tanpa format ("bukan-wa") tersimpan
           verbatim lewat restore — validasi formatnya bila diisi.
           6B-31/#11: wa harus STRING (number lolos validWaNumber lewat
           String()); name string maks 100 (samakan register slice 100);
           akun tanpa wa DAN email tidak berguna — tolak. */
        if (x.wa !== undefined && x.wa !== null && x.wa !== '' && (typeof x.wa !== 'string' || !validWaNumber(x.wa))) { restoreBad(errors, 'accounts[' + i + ']: wa bukan nomor WA valid.'); return; }
        if (x.email !== undefined && x.email !== null && x.email !== '' && (typeof x.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email))) { restoreBad(errors, 'accounts[' + i + ']: email tidak valid.'); return; }
        if (x.name !== undefined && x.name !== null && (typeof x.name !== 'string' || x.name.length > 100)) { restoreBad(errors, 'accounts[' + i + ']: name harus string maks 100 karakter.'); return; }
        var hasWa = typeof x.wa === 'string' && !!x.wa.trim();
        var hasEmail = typeof x.email === 'string' && !!x.email.trim();
        if (!hasWa && !hasEmail) { restoreBad(errors, 'accounts[' + i + ']: wa atau email wajib diisi.'); return; }
        if (!restoreDateOk(x.createdAt)) { restoreBad(errors, 'accounts[' + i + ']: createdAt tidak valid.'); return; }
        /* BH7-B-13: tolak field yang tidak dikenal di akun (isAdmin/
           role/dll. hanya membengkak — tidak ada pembacanya). */
        var ACCOUNT_KEYS = ['name', 'wa', 'email', 'passwordHash', 'createdAt'];
        if (!Object.keys(x).every(function (k) { return ACCOUNT_KEYS.indexOf(k) !== -1; })) { restoreBad(errors, 'accounts[' + i + ']: field tidak dikenal.'); return; }
      }
    } else if (key === 'reviews') {
      for (i = 0; i < val.length; i++) {
        x = val[i];
        if (!x || typeof x !== 'object') { restoreBad(errors, 'reviews[' + i + ']: bukan objek.'); return; }
        if (x.rating !== undefined && (!Number.isInteger(x.rating) || x.rating < 1 || x.rating > 5)) { restoreBad(errors, 'reviews[' + i + ']: rating harus 1–5.'); return; }
        /* 6B-32: hidden HARUS boolean — string "false"/angka 1 itu
           truthy dan membuat ulasan sah hilang dari publik. */
        if (x.hidden !== undefined && x.hidden !== null && typeof x.hidden !== 'boolean') { restoreBad(errors, 'reviews[' + i + ']: hidden harus true/false.'); return; }
        /* 6B-33/6B-34: comment string maks 200 (samakan POST /api/review
           slice 200); nama string maks 100. */
        if (x.comment !== undefined && x.comment !== null && (typeof x.comment !== 'string' || x.comment.length > 200)) { restoreBad(errors, 'reviews[' + i + ']: comment harus string maks 200 karakter.'); return; }
        if (x.nama !== undefined && x.nama !== null && (typeof x.nama !== 'string' || x.nama.length > 100)) { restoreBad(errors, 'reviews[' + i + ']: nama harus string maks 100 karakter.'); return; }
        /* 6B-35: orderId wajib ada; kecocokan dengan pesanan yang ada
           dicek lintas-field sesudah semua field lolos (lihat POST
           /api/restore di bawah). */
        if (typeof x.orderId !== 'string' || !x.orderId.trim()) { restoreBad(errors, 'reviews[' + i + ']: orderId wajib diisi.'); return; }
        /* D-5c (ronde 5): photoUrl hanya boleh kosong atau path foto
           yang ditulis server (/review-photos/...) — URL sembarang
           (javascript:, host asing) disajikan publik + dieksekusi
           saat pemilik mengklik foto di dashboard. */
        if (x.photoUrl !== undefined && x.photoUrl !== null && (typeof x.photoUrl !== 'string' || !/^\/review-photos\/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(x.photoUrl))) { restoreBad(errors, 'reviews[' + i + ']: photoUrl harus path /review-photos/...'); return; }
        if (!restoreDateOk(x.createdAt)) { restoreBad(errors, 'reviews[' + i + ']: createdAt tidak valid.'); return; }
      }
    } else if (key === 'subscriptions') {
      var subIds = {};
      for (i = 0; i < val.length; i++) {
        x = val[i];
        if (!x || typeof x !== 'object') { restoreBad(errors, 'subscriptions[' + i + ']: bukan objek.'); return; }
        /* 6B-38: id wajib ada (tanpa id, billing membuat pesanan dengan
           subscriptionId undefined) dan unik. */
        if (typeof x.id !== 'string' || !x.id.trim() || x.id.length > 100) { restoreBad(errors, 'subscriptions[' + i + ']: id wajib diisi (maks 100 karakter).'); return; }
        if (subIds[x.id]) { restoreBad(errors, 'subscriptions[' + i + ']: id ganda (' + x.id + ').'); return; }
        subIds[x.id] = true;
        /* 6B-36: wa harus STRING berformat WA — 'bukan-wa'/number
           membuat billing menciptakan pesanan langganan fiktif. */
        if (typeof x.wa !== 'string' || !validWaNumber(x.wa)) { restoreBad(errors, 'subscriptions[' + i + ']: wa bukan nomor WA valid.'); return; }
        /* 6B-37: name string maks 100 karakter. */
        if (typeof x.name !== 'string' || !x.name.trim() || x.name.length > 100) { restoreBad(errors, 'subscriptions[' + i + ']: name wajib diisi (maks 100 karakter).'); return; }
        if (!x.itemId || !MENU[x.itemId]) { restoreBad(errors, 'subscriptions[' + i + ']: itemId tidak dikenal.'); return; }
        if (x.day !== undefined && SUB_DAYS.indexOf(x.day) === -1) { restoreBad(errors, 'subscriptions[' + i + ']: hari tidak dikenal.'); return; }
        if (x.qty !== undefined && (!Number.isInteger(x.qty) || x.qty < 1 || x.qty > 100)) { restoreBad(errors, 'subscriptions[' + i + ']: qty harus 1–100.'); return; }
        if (x.status !== undefined && ['aktif', 'dibatalkan'].indexOf(x.status) === -1) { restoreBad(errors, 'subscriptions[' + i + ']: status tidak dikenal.'); return; }
        if (!restoreDateOk(x.createdAt)) { restoreBad(errors, 'subscriptions[' + i + ']: createdAt tidak valid.'); return; }
      }
    } else if (key === 'redemptions') {
      for (i = 0; i < val.length; i++) {
        x = val[i];
        if (!x || typeof x !== 'object') { restoreBad(errors, 'redemptions[' + i + ']: bukan objek.'); return; }
        /* #11: points dibatasi 100.000 (1e9 tidak mungkin dari pesanan
           nyata — 100.000 poin = Rp1 miliar subtotal); wa harus string
           berformat WA bila diisi. */
        if (x.points !== undefined && (!Number.isInteger(x.points) || x.points < 0 || x.points > 100000)) { restoreBad(errors, 'redemptions[' + i + ']: points harus bilangan bulat 0–100.000.'); return; }
        if (x.wa !== undefined && x.wa !== null && x.wa !== '' && (typeof x.wa !== 'string' || !validWaNumber(x.wa))) { restoreBad(errors, 'redemptions[' + i + ']: wa bukan nomor WA valid.'); return; }
        /* 6B-03: void harus boolean — string "true"/"false" diterima
           lalu dinormalisasi jadi boolean saat restore ditulis (lihat
           di bawah, pola vouchers.active/voided); angka/nilai lain
           ditolak. */
        if (x.void !== undefined && x.void !== null && typeof x.void !== 'boolean' &&
            !(typeof x.void === 'string' && (x.void.trim().toLowerCase() === 'true' || x.void.trim().toLowerCase() === 'false'))) {
          restoreBad(errors, 'redemptions[' + i + ']: void harus true/false.'); return;
        }
        if (x.voucherCode !== undefined && x.voucherCode !== null && (typeof x.voucherCode !== 'string' || !x.voucherCode.trim() || x.voucherCode.length > 100)) { restoreBad(errors, 'redemptions[' + i + ']: voucherCode harus string maks 100 karakter.'); return; }
        if (!restoreDateOk(x.createdAt)) { restoreBad(errors, 'redemptions[' + i + ']: createdAt tidak valid.'); return; }
      }
    } else if (key === 'visits') {
      for (i = 0; i < val.length; i++) {
        x = val[i];
        if (!x || typeof x !== 'object') { restoreBad(errors, 'visits[' + i + ']: bukan objek.'); return; }
        /* #11: date harus tanggal kalender benar ('2026-13-45' lolos
           regex lama). */
        if (x.date !== undefined && !restoreCalendarDateOk(x.date)) { restoreBad(errors, 'visits[' + i + ']: date tidak valid.'); return; }
        /* #11: count asing — bila ada, harus bilangan bulat >= 0. */
        if (x.count !== undefined && x.count !== null && (!Number.isInteger(x.count) || x.count < 0 || x.count > 1000000)) { restoreBad(errors, 'visits[' + i + ']: count harus bilangan bulat 0–1.000.000.'); return; }
        /* D-5d (ronde 5): page raksasa (200 KB) membengkakkan visits.json
           — batasi 200 karakter saat restore. */
        if (x.page !== undefined && x.page !== null && (typeof x.page !== 'string' || x.page.length > 200)) { restoreBad(errors, 'visits[' + i + ']: page terlalu panjang (maks 200 karakter).'); return; }
        /* BH7-B-13: ts WAJIB ada dan valid (null lolos sebelumnya). */
        if (typeof x.ts !== 'string' || !x.ts || !isValidDateValue(x.ts)) { restoreBad(errors, 'visits[' + i + ']: ts wajib diisi dan valid.'); return; }
      }
    } else if (key === 'agent-log') {
      for (i = 0; i < val.length; i++) {
        x = val[i];
        if (!x || typeof x !== 'object') { restoreBad(errors, 'agent-log[' + i + ']: bukan objek.'); return; }
        /* D-5e (ronde 5): text raksasa (200 KB) membengkakkan respons
           GET /api/agent-log — batasi 1.000 karakter saat restore. */
        if (x.text !== undefined && x.text !== null && (typeof x.text !== 'string' || x.text.length > 1000)) { restoreBad(errors, 'agent-log[' + i + ']: text terlalu panjang (maks 1.000 karakter).'); return; }
        /* #11: kind hanya 3 nilai yang ditulis logAgent; type string
           maks 50 karakter. */
        if (x.kind !== undefined && x.kind !== null && ['auto', 'approval', 'info'].indexOf(x.kind) === -1) { restoreBad(errors, 'agent-log[' + i + ']: kind tidak dikenal (' + x.kind + ').'); return; }
        if (x.type !== undefined && x.type !== null && (typeof x.type !== 'string' || x.type.length > 50)) { restoreBad(errors, 'agent-log[' + i + ']: type harus string maks 50 karakter.'); return; }
        if (!restoreDateOk(x.at)) { restoreBad(errors, 'agent-log[' + i + ']: at tidak valid.'); return; }
      }
    } else if (key === 'costing') {
      Object.keys(val).forEach(function (id) {
        if (!MENU[id]) { restoreBad(errors, 'costing: kue tidak dikenal (' + id + ').'); return; }
        var e = val[id];
        if (!e || typeof e !== 'object') { restoreBad(errors, 'costing ' + id + ': bukan objek.'); return; }
        if (e.batchBoxes !== undefined && (!Number.isInteger(e.batchBoxes) || e.batchBoxes < 1 || e.batchBoxes > 1000)) restoreBad(errors, 'costing ' + id + ': batchBoxes harus 1–1000.');
        if (e.otherPerBox !== undefined && (!Number.isInteger(e.otherPerBox) || e.otherPerBox < 0 || e.otherPerBox > 10000000)) restoreBad(errors, 'costing ' + id + ': otherPerBox harus 0–10.000.000.');
        if (Array.isArray(e.ingredients)) {
          /* 6B-39: maks 30 bahan — samakan live POST /api/costing (400
             bila >30; GET mengembalikan 30 sesudah load slice). */
          if (e.ingredients.length > 30) { restoreBad(errors, 'costing ' + id + ': bahan maksimal 30.'); return; }
          e.ingredients.forEach(function (ing) {
            if (!ing || typeof ing !== 'object') { restoreBad(errors, 'costing ' + id + ': bahan bukan objek.'); return; }
            /* 6B-40: nama bahan wajib (tanpa nama, load membuang bahan
               itu) dan maks 60 karakter (samakan normalizeCosting). */
            if (typeof ing.name !== 'string' || !ing.name.trim() || ing.name.trim().length > 60) { restoreBad(errors, 'costing ' + id + ': nama bahan wajib diisi (maks 60 karakter).'); return; }
            /* BH7-B-13: qty bahan HARUS bilangan bulat (paritas E-06 —
               live POST /api/costing menolak 2.5; restore menerima). */
            if (ing.qty !== undefined && !(typeof ing.qty === 'number' && Number.isInteger(ing.qty) && isFinite(ing.qty) && ing.qty >= 0 && ing.qty <= 1000000)) restoreBad(errors, 'costing ' + id + ': qty bahan harus bilangan bulat 0–1.000.000.');
            if (ing.price !== undefined && !(typeof ing.price === 'number' && isFinite(ing.price) && ing.price >= 0 && ing.price <= 10000000)) restoreBad(errors, 'costing ' + id + ': price bahan harus 0–10.000.000.');
            /* #11: priceQty dibatasi atas 1.000.000 (1e15 lolos karena
               hanya dicek >= 0,01) dan refPrice tidak boleh negatif
               (paritas POST live memang menerima keduanya — pengetatan
               restore ini dicatat; POST tidak diubah di sini). */
            if (ing.priceQty !== undefined && !(typeof ing.priceQty === 'number' && isFinite(ing.priceQty) && ing.priceQty >= 0.01 && ing.priceQty <= 1000000)) restoreBad(errors, 'costing ' + id + ': priceQty bahan harus 0,01–1.000.000.');
            if (ing.refPrice !== undefined && ing.refPrice !== null && !(typeof ing.refPrice === 'number' && isFinite(ing.refPrice) && ing.refPrice >= 0 && ing.refPrice <= 10000000)) restoreBad(errors, 'costing ' + id + ': refPrice bahan harus 0–10.000.000.');
          });
        }
      });
    } else if (key === 'weekly-summary-sent') {
      /* B4-A8: weekKey minggu rekap BERJALAN (periode berakhir kemarin)
         atau MENDATANG tidak boleh ditandai terkirim lewat restore —
         backup asing bisa membungkam rekap minggu ini (GET sent:true,
         POST /sent 409). Minggu rekap berjalan = isoWeekKey(kemarin),
         sama seperti buildWeeklySummary. Format lama satu-objek
         {weekKey, sentAt, period} dicek juga, bukan diloloskan. */
      var curWeekKey = isoWeekKey(new Date(Date.now() - 24 * 3600 * 1000));
      var wsKeys = (typeof val.weekKey === 'string' && val.weekKey)
        ? [val.weekKey] : Object.keys(val);
      for (var wi = 0; wi < wsKeys.length; wi++) {
        var wk = wsKeys[wi];
        if (!/^\d{4}-W\d{2}$/.test(wk)) { restoreBad(errors, 'weekly-summary-sent: kunci minggu tidak valid (' + wk + ').'); return; }
        /* 6B-41: minggu kalender valid W01–W53 (W00/W54 tidak pernah
           cocok minggu nyata). */
        var wkNum = parseInt(wk.slice(6), 10);
        if (wkNum < 1 || wkNum > 53) { restoreBad(errors, 'weekly-summary-sent: minggu tidak valid (' + wk + ').'); return; }
        if (wk >= curWeekKey) { restoreBad(errors, 'weekly-summary-sent: minggu ' + wk + ' belum selesai — tidak bisa ditandai terkirim lewat restore.'); return; }
      }
      Object.keys(val).forEach(function (wk2) {
        var rec = val[wk2];
        if (rec && typeof rec === 'object' && !restoreDateOk(rec.sentAt)) restoreBad(errors, 'weekly-summary-sent: sentAt tidak valid.');
        /* 6B-42: period dibatasi panjangnya. */
        if (rec && typeof rec === 'object' && rec.period !== undefined && rec.period !== null && (typeof rec.period !== 'string' || rec.period.length > 200)) restoreBad(errors, 'weekly-summary-sent: period terlalu panjang (maks 200 karakter).');
      });
      if (typeof val.weekKey === 'string' && val.weekKey && !restoreDateOk(val.sentAt)) restoreBad(errors, 'weekly-summary-sent: sentAt tidak valid.');
      if (typeof val.weekKey === 'string' && val.weekKey && val.period !== undefined && val.period !== null && (typeof val.period !== 'string' || val.period.length > 200)) restoreBad(errors, 'weekly-summary-sent: period terlalu panjang (maks 200 karakter).');
    } else if (key === 'push-subscriptions') {
      for (i = 0; i < val.length; i++) {
        x = val[i];
        if (!x || typeof x !== 'object' || typeof x.endpoint !== 'string' || !x.endpoint) { restoreBad(errors, 'push-subscriptions[' + i + ']: endpoint wajib diisi.'); return; }
        if (!isValidPushEndpoint(x.endpoint)) { restoreBad(errors, 'push-subscriptions[' + i + ']: endpoint push bukan layanan push browser yang dikenal.'); return; }
        /* A4 (ronde 5): kunci harus sama seperti POST /api/push/subscribe
           (p256dh 65 byte, auth 16 byte) — endpoint valid + kunci sampah
           tetap langganan rusak yang tidak bisa dikirimi push. */
        var pk = x.keys || {};
        if (typeof pk.p256dh !== 'string' || typeof pk.auth !== 'string') { restoreBad(errors, 'push-subscriptions[' + i + ']: kunci langganan tidak lengkap.'); return; }
        try {
          if (b64urlDecode(pk.p256dh).length !== 65 || b64urlDecode(pk.auth).length !== 16) { restoreBad(errors, 'push-subscriptions[' + i + ']: kunci langganan tidak valid.'); return; }
        } catch (e) { restoreBad(errors, 'push-subscriptions[' + i + ']: kunci langganan tidak valid.'); return; }
        /* D-B2: kunci p256dh harus TITIK KURVA P-256 yang valid — sama
           seperti subscribe (65 byte acak bukan titik kurva ditolak). */
        if (!isValidPushClientKey(pk.p256dh)) { restoreBad(errors, 'push-subscriptions[' + i + ']: kunci langganan tidak valid.'); return; }
      }
    } else if (key === 'push-state') {
      if (!restoreDateOk(val.lastSentAt)) restoreBad(errors, 'push-state: lastSentAt tidak valid.');
      /* 6B-43/6B-44: lastSentCount harus bilangan bulat >= 0; lastError
         string maks 1.000 karakter. */
      if (val.lastSentCount !== undefined && val.lastSentCount !== null && (!Number.isInteger(val.lastSentCount) || val.lastSentCount < 0 || val.lastSentCount > 1000000000)) restoreBad(errors, 'push-state: lastSentCount harus bilangan bulat 0–1.000.000.000.');
      if (val.lastError !== undefined && val.lastError !== null && (typeof val.lastError !== 'string' || val.lastError.length > 1000)) restoreBad(errors, 'push-state: lastError terlalu panjang (maks 1.000 karakter).');
      /* BH7-B-05: vapidPublicKey HARUS string base64url kunci P-256 yang
         valid (65 byte, 0x04, titik kurva — sama seperti kunci langganan
         isValidPushClientKey). 'PALSU-XXXX'/angka ditolak mentah-mentah:
         sidik jari palsu membuat activate berikutnya purge SEMUA
         langganan push. */
      if (val.vapidPublicKey !== undefined && val.vapidPublicKey !== null &&
          (typeof val.vapidPublicKey !== 'string' || !isValidPushClientKey(val.vapidPublicKey))) {
        restoreBad(errors, 'push-state: vapidPublicKey harus kunci P-256 (base64url) yang valid.');
      }
    }
  }
  if (req.method === 'POST' && pathname === '/api/restore') {
    let rBody;
    try { rBody = JSON.parse(await readBody(req, 20 * 1024 * 1024)); } catch (e) {
      return sendJson(res, 400, { error: 'Isi backup tidak valid (bukan JSON).' });
    }
    if (!rBody || typeof rBody !== 'object' || Array.isArray(rBody)) {
      return sendJson(res, 400, { error: 'Backup harus berupa objek JSON.' });
    }
    if (typeof rBody.exportedAt !== 'string' || !rBody.exportedAt.trim()) {
      return sendJson(res, 400, { error: 'Backup tidak punya exportedAt.' });
    }
    /* Field yang bisa dipulihkan: nama -> {file, jenis}. Field penanda
       (vapid / gemini-key / dashboard-sessions) dikenal tapi TIDAK
       ditulis kembali — secret tidak pernah dipulihkan dari backup. */
    var RESTORE_FIELDS = {
      orders: { file: ORDERS_FILE, kind: 'array' },
      stock: { file: STOCK_FILE, kind: 'object' },
      promos: { file: PROMOS_FILE, kind: 'array' },
      vouchers: { file: VOUCHERS_FILE, kind: 'array' },
      zones: { file: ZONES_FILE, kind: 'array' },
      prices: { file: PRICES_FILE, kind: 'object' },
      settings: { file: SETTINGS_FILE, kind: 'object' },
      accounts: { file: ACCOUNTS_FILE, kind: 'array' },
      /* R3-39/R3-04: 'sessions' TIDAK ADA di sini — field sessions
         ditolak mentah-mentah di bawah (jangan pernah memulihkan
         sesi hidup). */
      reviews: { file: REVIEWS_FILE, kind: 'array' },
      subscriptions: { file: SUBSCRIPTIONS_FILE, kind: 'array' },
      redemptions: { file: REDEMPTIONS_FILE, kind: 'array' },
      visits: { file: VISITS_FILE, kind: 'array' },
      'agent-log': { file: AGENT_LOG_FILE, kind: 'array' },
      costing: { file: COSTING_FILE, kind: 'object' },
      'weekly-summary-sent': { file: WEEKLY_SENT_FILE, kind: 'object' },
      'push-subscriptions': { file: SUBS_FILE, kind: 'array' },
      'push-state': { file: PUSH_STATE_FILE, kind: 'object' }
    };
    var MARKER_FIELDS = ['vapid', 'gemini-key', 'dashboard-sessions'];
    var restored = {};
    var skipped = [];
    var errors = [];
    var toWrite = [];
    Object.keys(rBody).forEach(function (key) {
      if (key === 'exportedAt') return;
      if (MARKER_FIELDS.indexOf(key) !== -1) { skipped.push(key); return; }
      /* R3-39: field sessions ditolak SELURUHNYA (400) — kecuali
         penanda baru dari GET /api/backup ({included:false}) yang
         dilewati sebagai skipped. Sesi hidup tidak pernah dipulihkan. */
      if (key === 'sessions') {
        var sv = rBody[key];
        if (sv && typeof sv === 'object' && !Array.isArray(sv) && sv.included === false) { skipped.push(key); return; }
        errors.push('Field sessions tidak boleh dipulihkan — sesi member tidak pernah ikut backup.'); return;
      }
      var spec = RESTORE_FIELDS[key];
      if (!spec) { errors.push('Field tidak dikenal: ' + key); return; }
      var val = rBody[key];
      var okType = spec.kind === 'array'
        ? Array.isArray(val)
        : (val && typeof val === 'object' && !Array.isArray(val));
      if (!okType) { errors.push('Field ' + key + ' harus ' + (spec.kind === 'array' ? 'daftar' : 'objek') + '.'); return; }
      /* R3-04: validasi nilai ketat — bila ada yang di luar rentang,
         errors terisi dan SELURUH restore ditolak di bawah (tidak ada
         field yang ditulis). */
      validateRestoreValue(key, val, errors);
      if (errors.length) return;
      if (key === 'vouchers') {
        /* A7 (ronde 5): normalisasi string "true"/"false" yang lolos
           validasi jadi boolean asli — supaya "false" tidak tersimpan
           sebagai string truthy. */
        val = val.map(function (v) {
          var c = {}; Object.keys(v).forEach(function (k) { c[k] = v[k]; });
          if (typeof c.active === 'string') c.active = c.active.trim().toLowerCase() === 'true';
          if (typeof c.voided === 'string') c.voided = c.voided.trim().toLowerCase() === 'true';
          return c;
        });
      }
      if (key === 'redemptions') {
        /* 6B-03: normalisasi void "true"/"false" jadi boolean asli
           (pola vouchers di atas) — "false" tidak boleh tersimpan
           sebagai string truthy. */
        val = val.map(function (r) {
          var c = {}; Object.keys(r).forEach(function (k) { c[k] = r[k]; });
          if (typeof c.void === 'string') c.void = c.void.trim().toLowerCase() === 'true';
          /* BH7-B-01: kode voucher redemption dinormalisasi kanonik. */
          if (typeof c.voucherCode === 'string') c.voucherCode = canonVoucherCode(c.voucherCode);
          return c;
        });
      }
      if (key === 'push-state') {
        /* BH7-B-05: sidik jari VAPID dari backup HANYA dipertahankan
           bila sama persis dengan kunci VAPID server ini saat ini.
           Kunci valid dari server LAIN (atau server ini yang kuncinya
           sudah tidak ada) diabaikan — field dihapus, supaya activate
           berikutnya mencatat sidik jari kunci yang benar-benar dipakai
           server ini TANPA purge langganan. Kunci palsu sudah ditolak
           400 di validasi; yang di sini hanya kunci valid tapi asing. */
        var curKey = null;
        try { curKey = vapidPublicKeyB64url(); } catch (e) { curKey = null; }
        if (!curKey || val.vapidPublicKey !== curKey) { delete val.vapidPublicKey; }
      }
      if (key === 'orders') {
        /* 6B-08: nama item dinormalisasi ke nama menu untuk id itu —
           nama palsu ('Brownies Palsu' untuk id lapis) diganti nama
           menu yang benar; nama yang sudah benar tidak berubah. */
        val = val.map(function (o) {
          if (!o || !Array.isArray(o.items)) return o;
          var c = {}; Object.keys(o).forEach(function (k) { c[k] = o[k]; });
          /* BH7-B-01/B-08: normalisasi pertahanan berlapis (validasi di
             atas sudah menolak yang tidak kanonik; ini menormalisasi
             string "true"/"false" yang lolos validasi). */
          if (c.voucher && typeof c.voucher.code === 'string') {
            var vc = {}; Object.keys(c.voucher).forEach(function (k) { vc[k] = c.voucher[k]; });
            vc.code = canonVoucherCode(vc.code);
            c.voucher = vc;
          }
          if (typeof c.rejectApplied === 'string') c.rejectApplied = c.rejectApplied.trim().toLowerCase() === 'true';
          c.items = o.items.map(function (it) {
            if (!it || !MENU[it.id]) return it;
            var ic = {}; Object.keys(it).forEach(function (k) { ic[k] = it[k]; });
            ic.name = MENU[it.id].name;
            return ic;
          });
          return c;
        });
      }
      if (key === 'accounts') {
        var badAccount = val.some(function (a) { return !a || typeof a !== 'object' || Array.isArray(a); });
        if (badAccount) { errors.push('Field accounts berisi entri bukan objek.'); return; }
        /* passwordHash yang lolos ke backup dibuang saat restore. */
        val = val.map(function (a) {
          var copy = {};
          Object.keys(a).forEach(function (k) { if (k !== 'passwordHash') copy[k] = a[k]; });
          return copy;
        });
      }
      if (key === 'weekly-summary-sent' && typeof val.weekKey === 'string' && val.weekKey) {
        /* Migrasi format lama satu-objek -> riwayat per minggu (R2-39). */
        var mig = {};
        mig[val.weekKey] = { sentAt: val.sentAt || null, period: val.period || null };
        val = mig;
      }
      restored[key] = Array.isArray(val) ? val.length : Object.keys(val).length;
      toWrite.push({ file: spec.file, val: val });
    });
    /* 6B-04/6B-35: pemeriksaan LINTAS-FIELD sesudah semua field lolos
       validasi sendiri (tetap sebelum ada yang ditulis — atomik):
       - pesanan source 'langganan' wajib merujuk langganan yang ADA:
         daftar langganan di payload ini bila ada, kalau tidak daftar
         langganan di file saat ini. Pesanan palsu tanpa langganan
         cocok ditolak 400 (bersama seluruh restore).
       - ulasan wajib merujuk pesanan yang ADA: daftar pesanan di
         payload ini bila ada, kalau tidak daftar pesanan di file. */
    if (!errors.length) {
      /* BH7-B-13: pesanan langganan harus merujuk langganan berstatus
         AKTIF — langganan 'dibatalkan' tidak boleh dipulihkan lewat
         pesanan. Status hilang = langganan lama (server selalu
         menulis 'aktif' saat dibuat) — dianggap aktif. */
      var knownActiveSubIds = {};
      var _subList = Array.isArray(rBody.subscriptions) ? rBody.subscriptions : null;
      if (!_subList) {
        try { _subList = loadJson(SUBSCRIPTIONS_FILE, []); } catch (e) { _subList = []; }
      }
      (_subList || []).forEach(function (s) {
        if (s && typeof s.id === 'string' && (s.status === undefined || s.status === null || s.status === 'aktif')) knownActiveSubIds[s.id] = true;
      });
      var knownOrderIds = {};
      if (Array.isArray(rBody.orders)) {
        rBody.orders.forEach(function (o) { if (o && typeof o.id === 'string') knownOrderIds[o.id] = true; });
      } else {
        try {
          loadJson(ORDERS_FILE, []).forEach(function (o) { if (o && typeof o.id === 'string') knownOrderIds[o.id] = true; });
        } catch (e) { /* abaikan */ }
      }
      if (Array.isArray(rBody.orders)) {
        rBody.orders.forEach(function (o, oi) {
          if (o && o.source === 'langganan' && !knownActiveSubIds[o.subscriptionId]) {
            errors.push('orders[' + oi + ']: subscriptionId ' + o.subscriptionId + ' tidak merujuk langganan AKTIF.');
          }
        });
      }
      if (Array.isArray(rBody.reviews)) {
        rBody.reviews.forEach(function (r, ri) {
          if (r && typeof r.orderId === 'string' && !knownOrderIds[r.orderId]) {
            errors.push('reviews[' + ri + ']: orderId ' + r.orderId + ' tidak merujuk pesanan yang ada.');
          }
        });
      }
    }
    if (errors.length) return sendJson(res, 400, { error: errors.join(' ') });
    if (!Object.keys(restored).length) {
      return sendJson(res, 400, { error: 'Backup tidak berisi field data yang dikenal.' });
    }
    /* Validasi SEMUA field dulu, baru tulis — backup salah tidak boleh
       memulihkan setengah jalan. */
    toWrite.forEach(function (w) { saveJson(w.file, w.val); });
    logAgent('backup', 'Restore backup dari ' + rBody.exportedAt + ': ' +
      Object.keys(restored).join(', ') + ' dipulihkan.', 'info');
    return sendJson(res, 200, { ok: true, exportedAt: rBody.exportedAt,
      restored: restored, skipped: skipped });
  }

  /* ---- Statistik kunjungan (gelombang 5) ----
     POST /api/visit {page}: catat satu kunjungan (tanggal Jakarta).
     GET /api/visits: {total, byDay:[{date, count}] 7 hari terakhir}. */
  if (req.method === 'POST' && pathname === '/api/visit') {
    /* R3-41: maks 1 kunjungan/menit per IP (BH6-A A-3: di file) — statistik
       tidak bisa digelembungkan dengan 50x POST beruntun. Kelebihan
       dijawab 200 {skipped:true} (bukan 429) supaya beacon toko yang
       fire-and-forget tidak menimbulkan error di console. */
    if (!checkRateLimit(clientIp(req), 'visit', 1, 60 * 1000)) {
      return sendJson(res, 200, { ok: true, skipped: true });
    }
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { body = {}; }
    const page = String((body && body.page) || '/').slice(0, 200);
    var visits = loadVisits();
    visits.push({ date: jakartaDateKey(new Date()), page: page, ts: new Date().toISOString() });
    const cutoffKey = jakartaDateKey(new Date(Date.now() - 30 * 24 * 3600 * 1000));
    visits = visits.filter(function (v) { return v.date && v.date >= cutoffKey; });
    if (visits.length > 5000) visits = visits.slice(visits.length - 5000);
    saveVisits(visits);
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'GET' && pathname === '/api/visits') {
    var allVisits = loadVisits();
    var byDay = [];
    for (var i = 6; i >= 0; i--) {
      const key = jakartaDateKey(new Date(Date.now() - i * 24 * 3600 * 1000));
      var count = 0;
      allVisits.forEach(function (v) { if (v.date === key) count++; });
      byDay.push({ date: key, count: count });
    }
    /* C3: total = jumlah byDay (7 hari terakhir), bukan semua kunjungan. */
    var total7 = byDay.reduce(function (s, d) { return s + d.count; }, 0);
    return sendJson(res, 200, { total: total7, byDay: byDay });
  }

  /* ---- FITUR 4: ulasan & rating ---- */
  if (req.method === 'POST' && pathname === '/api/review') {
    let body;
    try { body = JSON.parse(await readBody(req, 20 * 1024 * 1024)); } catch (e) {
      if (e && e.message === 'body-too-large') {
        return sendJson(res, 400, { error: 'Foto ulasan terlalu besar (maks 12 MB).' });
      }
      return sendJson(res, 400, { error: 'Isi tidak valid.' });
    }
    const orderId = String(body.orderId || '').trim();
    /* E-07 (ronde 6): rating pecahan DITOLAK 400 — dulu 4,9 di-floor
       diam-diam jadi 4. Rating harus number integer (klien mengirim
       angka dari pilihan bintang). */
    if (typeof body.rating !== 'number' || !Number.isInteger(body.rating)) {
      return sendJson(res, 400, { error: 'Rating harus bilangan bulat 1–5.' });
    }
    const rating = body.rating;
    const comment = String(body.comment || '').trim().slice(0, 200);
    const order = loadOrders().find(function (o) { return o.id === orderId; });
    if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan.' });
    /* BH6-A (A-1, KRITIS): jalur ini dulu oracle waLast4 tanpa batas
       (403-vs-400 membedakan benar/salah) — kini memakai lockout yang
       SAMA seperti GET /api/order/:id (5x salah per IP+orderId -> 429
       5 menit, di file — selamat dari restart). Pesanan tidak ada
       (404 di atas) tidak dihitung, supaya orderId acak tidak bisa
       dipakai mengunci IP orang lain. */
    const reviewIp = clientIp(req);
    if (orderLookupBlocked(reviewIp, orderId)) {
      return sendJson(res, 429, { error: 'Terlalu banyak percobaan verifikasi — coba lagi 5 menit lagi.' });
    }
    /* R2-22: hanya pemilik pesanan yang boleh mengulasnya. Pengulas
       membuktikan kepemilikan dengan nomor WA pesanan (lengkap) atau
       4 digit terakhirnya — sama seperti verifikasi lacak pesanan
       (B2). Toko mengirim waLast4 yang diketik pelanggan saat melacak;
       tanpa bukti WA -> 403, tanpa membocorkan isi pesanan. */
    const orderWa = normalizeWaNumber(order.waNumber).replace(/\D/g, '');
    const reviewerWa = body.waNumber !== undefined && body.waNumber !== null && body.waNumber !== ''
      ? normalizeWaNumber(body.waNumber).replace(/\D/g, '') : '';
    const reviewerLast4 = String(body.waLast4 || '').replace(/\D/g, '');
    const waMatches = (reviewerWa && reviewerWa === orderWa) ||
      (reviewerLast4.length === 4 && orderWa.slice(-4) === reviewerLast4);
    if (!waMatches) {
      /* Hanya tebakan yang benar-benar dikirim yang dihitung (ada
         nomor WA lengkap atau 4 digit) — body kosong tidak boleh
         dipakai mengunci IP orang lain. */
      if ((reviewerWa || reviewerLast4.length === 4) &&
          recordOrderLookupFail(reviewIp, orderId)) {
        return sendJson(res, 429, { error: 'Terlalu banyak percobaan verifikasi — coba lagi 5 menit lagi.' });
      }
      return sendJson(res, 403, { error: 'Verifikasi nomor WA diperlukan untuk mengulas pesanan ini.' });
    }
    clearOrderLookupFail(reviewIp, orderId);
    /* B4: hanya pesanan yang DISETUJUI (POINT_STATUSES) yang boleh
       diulas — pesanan menunggu/ditolak tidak bisa diberi bintang. */
    if (POINT_STATUSES.indexOf(order.status) === -1) {
      return sendJson(res, 400, { error: 'Pesanan ini belum disetujui, belum bisa diulas.' });
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return sendJson(res, 400, { error: 'Rating harus 1–5 bintang.' });
    }
    const reviews = loadReviews();
    if (reviews.some(function (r) { return r.orderId === orderId; })) {
      return sendJson(res, 409, { error: 'Pesanan ini sudah diberi ulasan.' });
    }
    const review = { id: 'REV-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 900 + 100),
      orderId: orderId, nama: order.nama, rating: rating, comment: comment,
      hidden: false, createdAt: new Date().toISOString(), photoUrl: null };
    // Foto ulasan (opsional, dataUrl JPEG): validasi dulu SEBELUM ulasan
    // disimpan — pola sama seperti foto kue.
    if (body.photo !== undefined && body.photo !== null && body.photo !== '') {
      const parsedReviewPhoto = parseReviewPhoto(body.photo);
      if (parsedReviewPhoto.error) return sendJson(res, 400, { error: parsedReviewPhoto.error });
      try {
        fs.mkdirSync(REVIEW_PHOTOS_DIR, { recursive: true });
        fs.writeFileSync(path.join(REVIEW_PHOTOS_DIR, review.id + '.jpg'), parsedReviewPhoto.buf);
        review.photoUrl = '/review-photos/' + review.id + '.jpg';
      } catch (e) { return sendJson(res, 500, { error: 'Gagal menyimpan foto ulasan.' }); }
    }
    reviews.push(review);
    saveReviews(reviews);
    return sendJson(res, 201, { review: review });
  }
  if (req.method === 'GET' && pathname === '/api/reviews') {
    const all = url.searchParams.get('all') === '1';
    /* BH7-B-16(b): ulasan untuk pesanan DITOLAK (atau yang pesanannya
       tidak ada) TIDAK tampil publik — testimoni dari pesanan yang
       tidak pernah dipenuhi. Pemilik (?all=1) tetap melihat semua
       untuk moderasi. Pesanan 'perlu-persetujuan' tetap tampil:
       ulasan live hanya bisa dibuat untuk pesanan POINT_STATUSES, dan
       matriks ronde 6 (6B-32) menyandarkan tampilnya ulasan pada
       pesanan yang di-seed berstatus perlu-persetujuan. */
    var orderStatusById = {};
    loadOrders().forEach(function (o) { if (o && o.id) orderStatusById[o.id] = o.status; });
    var isPublicReview = function (r) {
      return r.hidden !== true && orderStatusById[r.orderId] && orderStatusById[r.orderId] !== 'ditolak';
    };
    const reviews = loadReviews().filter(function (r) { return all || isPublicReview(r); }).slice().reverse();
    const visible = loadReviews().filter(function (r) { return all ? r.hidden !== true : isPublicReview(r); });
    const average = visible.length
      ? Math.round((visible.reduce(function (s, r) { return s + r.rating; }, 0) / visible.length) * 10) / 10
      : null;
    /* R3-02/03: tampilan PUBLIK hanya nama depan + rating + teks
       (+ foto dan tanggal, yang dipakai toko untuk menampilkan
       ulasan) — TANPA orderId dan TANPA nama lengkap, supaya ulasan
       tidak lagi menjadi peta untuk membaca pesanan orang lain.
       Tampilan pemilik (?all=1, terkunci PIN) tetap utuh. */
    if (all) {
      return sendJson(res, 200, { average: average, count: visible.length, reviews: reviews });
    }
    const publicReviews = reviews.map(function (r) {
      return { id: r.id, nama: firstNameOf(r.nama), rating: r.rating,
        comment: r.comment, photoUrl: r.photoUrl || null, createdAt: r.createdAt };
    });
    return sendJson(res, 200, { average: average, count: visible.length, reviews: publicReviews });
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
    /* Gelombang 2 (#8): jurnal reset — ditulis sebelum reset dimulai,
       dihapus sesudah selesai. Crash di tengah reset → boot
       menyelesaikan/mengulang reset dari jurnal (doResetDemo idempotent:
       semua tulisannya "setel ke nilai awal"). */
    saveJson(RESET_JOURNAL_FILE, { startedAt: new Date().toISOString() });
    doResetDemo();
    try { fs.unlinkSync(RESET_JOURNAL_FILE); } catch (e) { /* abaikan */ }
    if (fs.existsSync(RESET_JOURNAL_FILE)) {
      console.error('[nia-ai] PERINGATAN: jurnal reset gagal dihapus — boot berikutnya akan mengulang reset demo.');
    }
    return sendJson(res, 200, { ok: true, message: 'Demo direset: stok kembali 20 box per kue, harga kembali ke harga awal, pesanan, foto bukti, voucher, ulasan, foto ulasan, zona antar, akun, langganan, catatan penukaran poin, kunjungan, langganan push, dan status push dihapus. Foto kue, pengaturan toko, kunci push, kunci Gemini, dan Hitung Harga tetap.' });
  }

  return sendJson(res, 404, { error: 'API tidak ditemukan.' });
}

/* Gelombang 2 (#8): SELURUH tulis reset demo — dipanggil handler
   /api/reset DAN rekonsiliasi boot (bila reset terpotong crash).
   Idempotent: setiap tulis "setel ke nilai awal", penghapusan file
   best-effort. Reset juga menghapus jurnal pesanan + jurnal redeem
   yang tertinggal (reset = kondisi awal total; jurnal itu merujuk
   data pra-reset yang sudah dihapus). */
function doResetDemo() {
  /* R3-20: reset juga menghapus idempotency.json — kunci lama
     pasca-reset tidak boleh membuat pesanan baru tiap replay.
     (loadIdempotency juga mengabaikan entri yang orderId-nya sudah
     tidak ada, sebagai pengaman kedua.) */
  try { fs.unlinkSync(IDEMPOTENCY_FILE); } catch (e) { /* belum ada — abaikan */ }
  /* Perlu-dicek (5): reset demo = kondisi awal TOTAL — akun ikut
     dihapus, jadi lockout untuk akun yang sudah tidak ada tidak boleh
     bertahan. Bersihkan file DAN map memori (map dimuat sekali saat
     boot — hanya menghapus file tidak cukup; tanpa ini login tetap
     429 sampai restart). */
  Object.keys(loginAttempts).forEach(function (k) { delete loginAttempts[k]; });
  saveLoginAttempts(loginAttempts);
  saveJson(AGENT_LOG_FILE, []);
  saveJson(STOCK_FILE, Object.assign({}, SEED_STOCK));
  saveJson(PRICES_FILE, Object.assign({}, SEED_PRICES));
  saveJson(ORDERS_FILE, []);
  saveJson(PROMOS_FILE, []);
  saveJson(VOUCHERS_FILE, []);
  saveJson(REVIEWS_FILE, []);
  saveJson(ZONES_FILE, []);
  /* Reset mengembalikan demo ke kondisi awal: akun, langganan, dan
     catatan penukaran poin ikut dihapus (seperti orders/vouchers).
     Foto kue (cake-photos/) dan shop-settings TIDAK dihapus (perilaku
     lama yang dipertahankan). */
  saveJson(ACCOUNTS_FILE, []);
  saveJson(SESSIONS_FILE, []);
  saveJson(SUBSCRIPTIONS_FILE, []);
  saveJson(REDEMPTIONS_FILE, []);
  saveJson(VISITS_FILE, []); /* C4: reset juga menghapus kunjungan */
  saveJson(WEEKLY_SENT_FILE, {});
  /* R2-36 (keputusan eksplisit): reset demo bersih TOTAL — langganan
     push + status push ikut dihapus, supaya perangkat lama tidak
     menerima notifikasi pesanan demo baru dan statistik push tidak
     menampilkan angka lama. Kunci VAPID, kunci Gemini, kata sandi +
     sesi dashboard, costing, dan shop-settings TETAP (konfigurasi
     pemilik, bukan data demo). */
  saveJson(SUBS_FILE, []);
  saveJson(PUSH_STATE_FILE, { lastSentAt: null, lastSentCount: 0, lastError: null });
  try {
    if (fs.existsSync(PROOFS_DIR)) {
      fs.readdirSync(PROOFS_DIR).forEach(function (f) {
        if (/^[A-Za-z0-9\-]+\.(jpg|png|webp)$/.test(f)) {
          try { fs.unlinkSync(path.join(PROOFS_DIR, f)); } catch (e) {}
        }
      });
    }
  } catch (e) { /* abaikan */ }
  try {
    if (fs.existsSync(REVIEW_PHOTOS_DIR)) {
      fs.readdirSync(REVIEW_PHOTOS_DIR).forEach(function (f) {
        if (/^[A-Za-z0-9\-]+\.jpg$/.test(f)) {
          try { fs.unlinkSync(path.join(REVIEW_PHOTOS_DIR, f)); } catch (e) {}
        }
      });
    }
  } catch (e) { /* abaikan */ }
  /* Jurnal transaksi yang tertinggal merujuk data pra-reset — hapus. */
  try { fs.unlinkSync(PENDING_ORDER_FILE); } catch (e) { /* abaikan */ }
  try { fs.unlinkSync(REDEEM_JOURNAL_FILE); } catch (e) { /* abaikan */ }
  try { fs.unlinkSync(PENDING_REJECT_FILE); } catch (e) { /* abaikan */ }
  /* B1 (ronde 5): jurnal billing juga — kalau tidak, heal boot
     sesudah reset mengira pesanan pra-reset hilang dan mengembalikan
     stok di atas stok seed 20 hasil reset. */
  try { fs.unlinkSync(PENDING_BILL_FILE); } catch (e) { /* abaikan */ }
  /* A12: hitungan cek voucher ikut direset (reset = kondisi awal
     total, seperti idempotency + lockout login). */
  try { fs.unlinkSync(VOUCHER_CHECK_FILE); } catch (e) { /* abaikan */ }
  /* BH6-A (#6, A-3): hitungan rate limit umum + kegagalan waLast4
     ikut direset — reset demo = kondisi awal total, dan keduanya kini
     di file (tanpa ini, reset demo tidak benar-benar mereset
     anggaran/ lockout). */
  try { fs.unlinkSync(RATE_LIMIT_FILE); } catch (e) { /* abaikan */ }
  try { fs.unlinkSync(ORDER_LOOKUP_FILE); } catch (e) { /* abaikan */ }
}

/* ---- server ---- */
const server = http.createServer(async function (req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    console.log(new Date().toISOString(), req.method, pathname,
      /* BH6-A (A-6): catat IP socket mentah di tiap baris log — inilah
         cara menemukan IP proxy asli saat deploy (lihat README):
         IP yang berulang di sini = IP proxy di depan Node. */
      'sock=' + ((req.socket && req.socket.remoteAddress) || '?'));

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
      /* R3-12: bukti transfer TIDAK lagi publik — nama file = kode
         pesanan, dan kode itu dulu bocor via ulasan (R3-02). Izinkan
         bila (a) token dashboard pemilik valid (header Authorization),
         ATAU (b) ?waLast4= cocok dengan 4 digit terakhir WA pesanan
         pemilik file. Tanpa keduanya -> 401. Pesanan tidak ada ->
         404 (sama seperti file tidak ada). */
      const proofOrderId = file.replace(/\.(jpg|png|webp)$/, '');
      const proofOrder = loadOrders().find(function (o) { return o.id === proofOrderId; });
      if (!proofOrder) {
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
      /* BH6-A (#5): ?waLast4= di sini dulu oracle tanpa batas seperti
         A-1 — kini memakai lockout yang SAMA (5x salah per IP+orderId
         -> 429 5 menit, di file). Token dashboard tidak pernah
         dihitung / tidak pernah terkunci. Hanya tebakan 4 digit yang
         dikirim yang dihitung — kunjungan tanpa waLast4 tidak
         mengunci siapa pun. */
      const proofIp = clientIp(req);
      const proofTokenAuthed = isDashboardAuthed(req);
      if (!proofTokenAuthed && orderLookupBlocked(proofIp, proofOrderId)) {
        return sendText(res, 429, 'Terlalu banyak percobaan verifikasi — coba lagi 5 menit lagi.', 'text/plain');
      }
      const proofWaLast4 = String(url.searchParams.get('waLast4') || '').replace(/\D/g, '');
      const proofWaDigits = normalizeWaNumber(proofOrder.waNumber).replace(/\D/g, '');
      const proofAuthed = proofTokenAuthed ||
        (proofWaLast4.length === 4 && proofWaDigits.slice(-4) === proofWaLast4);
      if (!proofAuthed) {
        if (proofWaLast4.length === 4 && recordOrderLookupFail(proofIp, proofOrderId)) {
          return sendText(res, 429, 'Terlalu banyak percobaan verifikasi — coba lagi 5 menit lagi.', 'text/plain');
        }
        return sendText(res, 401, 'Bukti transfer memerlukan verifikasi.', 'text/plain');
      }
      if (!proofTokenAuthed) clearOrderLookupFail(proofIp, proofOrderId);
      const filePath = path.join(PROOFS_DIR, file);
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
      const ext = path.extname(filePath).toLowerCase();
      const proofBuf = fs.readFileSync(filePath);
      /* Gelombang 2 (#12): file lama bisa berisi TEKS (tersimpan sebelum
         R2-23) — validasi magic bytes juga saat MEMBACA, bukan hanya
         saat menulis. Bukan gambar → 404 + catat di Jejak Agen. */
      const proofKind = ext === '.png' ? 'png' : ext === '.webp' ? 'webp' : 'jpeg';
      if (!isImageBuffer(proofBuf, proofKind)) {
        logAgent('bukti', 'File bukti ' + file + ' bukan gambar yang valid (data lama berisi teks) — tidak ditampilkan.', 'info');
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
      res.writeHead(200, { 'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream' });
      return res.end(proofBuf);
    }

    // Foto kue pengganti (data/cake-photos/<id>.jpg). Hanya nama kue yang
    // dikenal + ekstensi .jpg — tidak bisa dipakai untuk keluar dari folder.
    if (req.method === 'GET' && pathname.indexOf('/cake-photos/') === 0) {
      const cakeFile = pathname.slice('/cake-photos/'.length);
      if (!/^(risol|onde|nona|klepon|lapis|dadar)\.jpg$/.test(cakeFile)) {
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
      const cakePath = path.join(CAKE_PHOTOS_DIR, cakeFile);
      if (!fs.existsSync(cakePath) || !fs.statSync(cakePath).isFile()) {
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(cakePath));
    }

    // Foto ulasan (data/review-photos/<id-ulasan>.jpg). Nama file hanya
    // huruf, angka, dan strip + .jpg — pola sama seperti /proofs/.
    // A10: foto ulasan TIDAK lagi publik — pola yang sama seperti
    // /proofs/ (R3-12): izinkan bila (a) token dashboard pemilik valid
    // (header Authorization), ATAU (b) ?waLast4= cocok dengan 4 digit
    // terakhir WA pesanan pemilik ulasan. Tanpa keduanya -> 401.
    // Ulasan/pesanan tidak ada -> 404 (sama seperti file tidak ada).
    // Konsekuensi: foto ulasan tidak lagi tampil di toko publik
    // (toko tidak punya waLast4 pengulas); hanya pemilik di dashboard
    // (+ pengulas via waLast4) yang bisa melihatnya.
    if (req.method === 'GET' && pathname.indexOf('/review-photos/') === 0) {
      const reviewFile = pathname.slice('/review-photos/'.length);
      if (!/^[A-Za-z0-9\-]+\.jpg$/.test(reviewFile)) {
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
      const reviewId = reviewFile.replace(/\.jpg$/, '');
      const reviewRec = loadReviews().find(function (r) { return r.id === reviewId; });
      if (!reviewRec) {
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
      const reviewOrder = loadOrders().find(function (o) { return o.id === reviewRec.orderId; });
      if (!reviewOrder) {
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
      /* BH6-A (#5): pola lockout yang sama seperti /proofs/ di atas
         (5x tebakan waLast4 salah per IP+orderId -> 429 5 menit). */
      const reviewPhotoIp = clientIp(req);
      const reviewPhotoTokenAuthed = isDashboardAuthed(req);
      if (!reviewPhotoTokenAuthed && orderLookupBlocked(reviewPhotoIp, reviewOrder.id)) {
        return sendText(res, 429, 'Terlalu banyak percobaan verifikasi — coba lagi 5 menit lagi.', 'text/plain');
      }
      const reviewWaLast4 = String(url.searchParams.get('waLast4') || '').replace(/\D/g, '');
      const reviewWaDigits = normalizeWaNumber(reviewOrder.waNumber).replace(/\D/g, '');
      const reviewAuthed = reviewPhotoTokenAuthed ||
        (reviewWaLast4.length === 4 && reviewWaDigits.slice(-4) === reviewWaLast4);
      if (!reviewAuthed) {
        if (reviewWaLast4.length === 4 && recordOrderLookupFail(reviewPhotoIp, reviewOrder.id)) {
          return sendText(res, 429, 'Terlalu banyak percobaan verifikasi — coba lagi 5 menit lagi.', 'text/plain');
        }
        return sendText(res, 401, 'Foto ulasan memerlukan verifikasi.', 'text/plain');
      }
      if (!reviewPhotoTokenAuthed) clearOrderLookupFail(reviewPhotoIp, reviewOrder.id);
      const reviewPath = path.join(REVIEW_PHOTOS_DIR, reviewFile);
      if (!fs.existsSync(reviewPath) || !fs.statSync(reviewPath).isFile()) {
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(reviewPath));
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

/* Perlu-dicek (4): crash di tengah saveJson meninggalkan file
   *.tmp-* yatim (rename belum terjadi). File tmp tidak pernah valid
   (saveJson selalu rename langsung) — hapus saat boot. Hanya yang
   berumur >60 dtk, supaya proses lain yang berbagi DATA_DIR dan sedang
   menulis tidak kehilangan tmp-nya (jendela tulis normal <1 dtk). */
function pruneOrphanTmpFiles() {
  try {
    var cutoff = Date.now() - 60 * 1000;
    fs.readdirSync(DATA_DIR).filter(function (f) { return f.indexOf('.tmp-') !== -1; }).forEach(function (f) {
      try {
        var fp = path.join(DATA_DIR, f);
        if (fs.statSync(fp).mtimeMs < cutoff) {
          fs.unlinkSync(fp);
          console.error('[nia-ai] Hapus file tmp yatim: ' + f);
        }
      } catch (e) { /* abaikan */ }
    });
  } catch (e) { /* abaikan */ }
}
/* ---- Gelombang 2 (#8/#10): rekonsiliasi jurnal crash saat boot ----
   Urutan: reset dulu (reset menghapus semua data demo termasuk jurnal
   lain), lalu jurnal pesanan, lalu jurnal tukar-poin. Semua fungsi
   idempotent dan best-effort — kegagalan di sini tidak boleh
   menggagalkan start server. */
function stealDeadOwnerLock() {
  /* Lock yang ditinggalkan proses mati masih segar (< 5 dtk, B5) —
     acquireFileLock akan menunggu sampai stale atau gagal, padahal
     pemiliknya sudah mati. Bila PID di owner.json sudah tidak hidup,
     ambil alih lock itu supaya rekonsiliasi tetap jalan di boot
     pertama (dan penunggu lock di request tidak menunggu sia-sia).
     PID yang masih hidup (proses lain berbagi DATA_DIR) TIDAK
     disentuh. */
  try {
    if (!fs.existsSync(ORDER_LOCK_DIR)) return;
    var owner = null;
    try { owner = JSON.parse(fs.readFileSync(path.join(ORDER_LOCK_DIR, 'owner.json'), 'utf8')); } catch (e) {}
    if (!owner || !owner.pid) return;
    try { process.kill(owner.pid, 0); return; /* masih hidup — jangan sentuh */ }
    catch (e) { if (e.code !== 'ESRCH') return; }
    fs.rmSync(ORDER_LOCK_DIR, { recursive: true, force: true });
    console.error('[nia-ai] Lock milik proses mati (PID ' + owner.pid + ') dihapus saat boot.');
  } catch (e) { /* abaikan */ }
}
function acquireLockForReconcile() {
  stealDeadOwnerLock();
  try { acquireFileLock(); return true; }
  catch (e) {
    console.error('[nia-ai] Rekonsiliasi jurnal ditunda — lock sibuk (' + (e && e.message) + ').');
    return false;
  }
}
function readJournal(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    console.error('[nia-ai] Jurnal rusak — dipindah ke .corrupt, tidak diproses: ' + file);
    try { fs.renameSync(file, file + '.corrupt-' + Date.now()); } catch (e2) {}
    return null;
  }
}
function reconcileResetJournal() {
  if (!fs.existsSync(RESET_JOURNAL_FILE)) return;
  var journal = readJournal(RESET_JOURNAL_FILE);
  if (!journal) return;
  /* Reset idempotent — jalankan di bawah lock supaya proses lain yang
     berbagi DATA_DIR tidak menulis pesanan di tengah pemulihan. */
  if (!acquireLockForReconcile()) return;
  try {
    doResetDemo();
    logAgent('reset', 'Reset demo yang terpotong crash diselesaikan saat boot (jurnal ' +
      (journal.startedAt || '?') + ').', 'info');
  } catch (e) {
    console.error('[nia-ai] Gagal menyelesaikan reset dari jurnal: ' + (e && e.message));
    return; /* jurnal dibiarkan — boot berikutnya mencoba lagi */
  } finally {
    releaseFileLock();
  }
  try { fs.unlinkSync(RESET_JOURNAL_FILE); } catch (e) { /* abaikan */ }
}
function reconcilePendingOrderJournal() {
  if (!fs.existsSync(PENDING_ORDER_FILE)) return;
  var journal = readJournal(PENDING_ORDER_FILE);
  if (!journal || !journal.orderId) return;
  if (!acquireLockForReconcile()) return;
  try {
    var orders = loadOrders();
    var existing = orders.some(function (o) { return o && o.id === journal.orderId; });
    if (existing) {
      /* Pesanan sudah tercatat — lengkapi entri idempotency bila hilang
         (crash di antara simpan order dan simpan kunci), lalu hapus
         jurnal saja. */
      if (journal.idemKey) {
        var list = loadIdempotency();
        if (!list.some(function (e) { return e.key === journal.idemKey; })) {
          list.push({ key: journal.idemKey, orderId: journal.orderId,
            payloadHash: journal.payloadHash || null,
            createdAt: journal.createdAt || new Date().toISOString() });
          saveIdempotency(list);
          logAgent('order', 'Rekonsiliasi boot: entri idempotency pesanan ' + journal.orderId +
            ' dibuat ulang dari jurnal (crash sesudah pesanan tersimpan).', 'info');
        }
      }
      /* BH7-C-02: lengkapi pemakaian voucher bila hilang — crash di
         antara simpan-pesanan dan simpan-voucher (jurnal masih ada =
         pembuatan terpotong di tengah). Jurnal format baru mencatat
         usedCount SEBELUM increment: bila usedCount kini masih sama
         dengan sebelum, increment tidak mendarat → naikkan ke
         sebelum+1 (max, supaya increment yang sudah mendarat tidak
         dihitung dua kali). Jurnal format lama (tanpa catatan voucher)
         hanya dilengkapi bila pesanan ini SATU-SATUNYA pemegang voucher
         itu dan usedCount masih 0 — bentuk persis keadaan crash C-02.
         Pesanan restore (tanpa jurnal) TIDAK disentuh: E-01 sengaja
         membiarkan pesanan pending tidak mengunci voucher sampai
         disetujui. */
      (function completeVoucherFromJournal() {
        var jo2 = orders.find(function (o) { return o && o.id === journal.orderId; });
        if (!jo2 || !jo2.voucher || !(jo2.voucher.discountAmount > 0)) return;
        var code2 = canonVoucherCode(jo2.voucher.code);
        if (!code2) return;
        var vs = loadVouchers();
        var vv = vs.find(function (x) { return canonVoucherCode(x.code) === code2; });
        if (!vv) return;
        if (journal.voucher && canonVoucherCode(journal.voucher.code) === code2 &&
            (journal.voucher.discountAmount || 0) > 0) {
          var want = (journal.voucher.usedCountBefore || 0) + 1;
          if ((vv.usedCount || 0) < want) {
            vv.usedCount = want;
            saveVouchers(vs);
            logAgent('order', 'Rekonsiliasi boot: pemakaian voucher ' + code2 +
              ' disempurnakan dari jurnal pesanan ' + journal.orderId +
              ' (crash sesudah pesanan tersimpan, sebelum voucher tersimpan).', 'info');
          }
        } else if (!journal.voucher) {
          var holders = orders.filter(function (o) {
            return o && o.status !== 'ditolak' && o.voucher &&
              canonVoucherCode(o.voucher.code) === code2 && (o.voucher.discountAmount || 0) > 0;
          });
          if (holders.length === 1 && (vv.usedCount || 0) === 0) {
            vv.usedCount = 1;
            saveVouchers(vs);
            logAgent('order', 'Rekonsiliasi boot: pemakaian voucher ' + code2 +
              ' disempurnakan dari jurnal pesanan ' + journal.orderId + ' (format jurnal lama).', 'info');
          }
        }
      })();
      logAgent('order', 'Rekonsiliasi boot: jurnal pesanan ' + journal.orderId +
        ' dihapus — pesanan sudah tercatat.', 'info');
    } else {
      /* Pesanan hilang — pulihkan stok. Aturan per item: bila stok kini
         LEBIH RENDAH dari stockBefore, potongan mendarat → kembalikan
         deducted (dibatasi stockBefore, supaya potongan proses lain
         tetap utuh). Bila stok sudah sama/lebih dari stockBefore,
         potongan tidak mendarat / sudah pulih → jangan tambah. */
      var stock = loadStock();
      var restored = [];
      var skipped = [];
      Object.keys(journal.deducted || {}).forEach(function (id) {
        var qty = journal.deducted[id] || 0;
        if (!qty || stock[id] === undefined) return;
        var before = (journal.stockBefore && typeof journal.stockBefore[id] === 'number')
          ? journal.stockBefore[id] : null;
        if (before === null) {
          stock[id] = Math.min(200, stock[id] + qty);
          restored.push(id + ' +' + qty + ' (tanpa stockBefore)');
        } else if (stock[id] < before) {
          var add = Math.min(qty, before - stock[id]);
          stock[id] += add;
          restored.push(id + ' +' + add);
        } else {
          skipped.push(id + ' (stok ' + stock[id] + ' >= sebelum ' + before + ')');
        }
      });
      saveJson(STOCK_FILE, stock);
      if (journal.proofFile) {
        try { fs.unlinkSync(path.join(PROOFS_DIR, journal.proofFile)); } catch (e) { /* abaikan */ }
      }
      logAgent('order', 'Rekonsiliasi boot: pesanan ' + journal.orderId +
        ' hilang saat crash — stok dipulihkan (' + (restored.join(', ') || 'tidak ada') + ')' +
        (skipped.length ? '; dilewati: ' + skipped.join(', ') : '') + '.', 'info');
    }
  } finally {
    try { fs.unlinkSync(PENDING_ORDER_FILE); } catch (e) { /* abaikan */ }
    releaseFileLock();
  }
}
function reconcileRedeemJournal() {
  var hasJournal = fs.existsSync(REDEEM_JOURNAL_FILE);
  var journal = hasJournal ? readJournal(REDEEM_JOURNAL_FILE) : null;
  if (!hasJournal) {
    /* Tetap sapu voucher POIN yatim (artefak crash jalur lama) — lihat
       sweepOrphanPointVouchers di bawah. */
  } else if (!journal || !journal.voucherCode) {
    /* Jurnal ada tapi tidak berisi kode voucher — tidak bisa
       direkonsiliasi; buang supaya tidak mengganjal boot berikutnya. */
    try { fs.unlinkSync(REDEEM_JOURNAL_FILE); } catch (e) { /* abaikan */ }
    return;
  }
  if (!acquireLockForReconcile()) return;
  try {
    if (journal) {
      var redemptions = loadRedemptions();
      var hasRedemption = redemptions.some(function (r) { return r && r.voucherCode === journal.voucherCode; });
      var vouchers = loadVouchers();
      var hasVoucher = vouchers.some(function (v) { return v && v.code === journal.voucherCode; });
      if (!hasRedemption) {
        /* Crash sebelum redemption tercatat — poin utuh (redemption-lah
           yang mengurangi saldo), voucher tidak dibuat. */
        logAgent('poin', 'Rekonsiliasi boot: penukaran ' + (journal.points || '?') + ' poin (' +
          (journal.wa || '?') + ') terpotong sebelum tercatat — poin utuh, voucher tidak dibuat.', 'info');
      } else if (!hasVoucher) {
        /* Redemption tercatat, voucher belum — buat ulang voucher yang
           SAMA persis dari jurnal (kode sama, bukan kode baru). */
        vouchers.push(journal.voucher);
        saveVouchers(vouchers);
        logAgent('poin', 'Rekonsiliasi boot: voucher ' + journal.voucherCode +
          ' dibuat ulang dari jurnal penukaran ' + (journal.points || '?') + ' poin.', 'info');
      } else {
        logAgent('poin', 'Rekonsiliasi boot: jurnal penukaran ' + journal.voucherCode +
          ' dihapus — redemption + voucher sudah lengkap.', 'info');
      }
    }
    /* Sapu voucher POIN yatim: aktif, belum terpakai, tanpa pasangan
       redemption → hapus (arah aman: tidak ada voucher ganda). Voucher
       void (R2-18: redemption dihapus + voucher di-void) TIDAK
       tersentuh — sudah mati dan memang tanpa redemption. */
    var allVouchers = loadVouchers();
    var allReds = loadRedemptions();
    var redCodes = {};
    allReds.forEach(function (r) { if (r && r.voucherCode) redCodes[r.voucherCode] = true; });
    var removed = [];
    var kept = allVouchers.filter(function (v) {
      if (v && typeof v.code === 'string' && v.code.indexOf('POIN-') === 0 &&
          !v.voided && v.active !== false && (v.usedCount || 0) === 0 && !redCodes[v.code]) {
        removed.push(v.code);
        return false;
      }
      return true;
    });
    if (removed.length) {
      saveVouchers(kept);
      logAgent('poin', 'Rekonsiliasi boot: ' + removed.length +
        ' voucher POIN tanpa penukaran dihapus (' + removed.join(', ') + ').', 'info');
    }
  } finally {
    if (hasJournal) {
      try { fs.unlinkSync(REDEEM_JOURNAL_FILE); } catch (e) { /* abaikan */ }
    }
    releaseFileLock();
  }
}
/* B1: rekonsiliasi jurnal tolak pesanan (lihat healIncompleteRejects).
   Berjalan di boot, di bawah lock; bila lock sibuk, jurnal dibiarkan —
   heal di awal penolakan berikutnya yang akan menyelesaikannya. */
function reconcilePendingRejectJournal() {
  if (!fs.existsSync(PENDING_REJECT_FILE)) {
    /* Tetap sapu pesanan 'ditolak' + rejectApplied===false tanpa
       jurnal (crash di antara simpan-pesanan dan tulis-jurnal). */
    var anyLeft = loadOrders().some(function (o) { return o && o.status === 'ditolak' && o.rejectApplied === false; });
    if (!anyLeft) return;
  }
  if (!acquireLockForReconcile()) return;
  try {
    var orders = loadOrders();
    healIncompleteRejects(orders);
  } catch (e) {
    console.error('[nia-ai] Gagal rekonsiliasi jurnal tolak: ' + (e && e.message));
    return; /* jurnal dibiarkan — boot berikutnya mencoba lagi */
  } finally {
    releaseFileLock();
  }
}
/* B1 (ronde 5): rekonsiliasi jurnal billing (lihat healIncompleteBills).
   Berjalan di boot, di bawah lock; bila lock sibuk, jurnal dibiarkan —
   heal di awal penagihan berikutnya yang akan menyelesaikannya. */
function reconcilePendingBillJournal() {
  if (!fs.existsSync(PENDING_BILL_FILE)) return;
  if (!acquireLockForReconcile()) return;
  try {
    var orders = loadOrders();
    healIncompleteBills(orders);
  } catch (e) {
    console.error('[nia-ai] Gagal rekonsiliasi jurnal billing: ' + (e && e.message));
    return; /* jurnal dibiarkan — boot berikutnya mencoba lagi */
  } finally {
    releaseFileLock();
  }
}
/* A4 (ronde 5): sapu langganan push tersimpan ber-endpoint tidak valid
   (mis. http://127.0.0.1 dari restore sebelum validasi endpoint ada).
   D-B2 (ronde 6): purge ini JUGA membuang langganan berkunci off-curve
   / kunci rusak / endpoint ber-port non-443 / endpoint terlalu panjang
   (isValidPushSubscription) — langganan mati tidak menumpuk selamanya.
   loadSubs() sudah membuangnya saat dibaca, tapi file-nya tetap berisi
   — purge boot ini menghapusnya dari file + mencatat di Jejak Agen.
   Berjalan sekali saat boot, sebelum server melayani. */
function purgeInvalidPushSubscriptions() {
  try {
    var raw = loadJson(SUBS_FILE, []);
    if (!Array.isArray(raw)) return;
    var bad = raw.filter(function (s) { return !isValidPushSubscription(s); });
    if (!bad.length) return;
    saveSubs(raw.filter(function (s) { return isValidPushSubscription(s); }));
    logAgent('push', 'Boot: ' + bad.length + ' langganan push tidak valid dihapus (' +
      bad.map(function (s) { return String((s && s.endpoint) || '?').slice(0, 80); }).join(', ') + ').', 'info');
  } catch (e) { console.error('[nia-ai] Gagal purge langganan push: ' + (e && e.message)); }
}
/* Perlu-dicek (10) ronde 6 / 6B-fix: sapu foto ulasan YATIM saat boot.
   POST /api/review menulis file foto dulu, baru saveReviews — crash di
   antaranya meninggalkan file di data/review-photos/ tanpa ulasan yang
   merujuknya. Dampak data NIHIL (file yatim tidak dirujuk ulasan mana
   pun dan tidak bisa dibuka tanpa auth waLast4/token pemilik — route
   /review-photos/ memeriksa ulasan yang bersangkutan), hanya sampah
   disk. Sapu di sini: hapus file .jpg yang tidak dirujuk photoUrl
   ulasan mana pun. Hanya file berumur >60 dtk (pola pruneOrphanTmpFiles)
   supaya proses lain yang berbagi DATA_DIR dan sedang menulis ulasan
   tidak kehilangan fotonya. Dijalankan SESUDAH semua rekonsiliasi
   jurnal, sebelum server melayani. */
function sweepOrphanReviewPhotos() {
  try {
    if (!fs.existsSync(REVIEW_PHOTOS_DIR)) return;
    var cutoff = Date.now() - 60 * 1000;
    var referenced = {};
    loadReviews().forEach(function (r) {
      if (r && typeof r.photoUrl === 'string') {
        var m = /^\/review-photos\/([A-Za-z0-9._-]+\.(jpg|jpeg|png|webp))$/i.exec(r.photoUrl);
        if (m) referenced[m[1]] = true;
      }
    });
    var removed = [];
    fs.readdirSync(REVIEW_PHOTOS_DIR).forEach(function (f) {
      if (!/^[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(f)) return;
      if (referenced[f]) return;
      try {
        var fp = path.join(REVIEW_PHOTOS_DIR, f);
        if (fs.statSync(fp).mtimeMs < cutoff) {
          fs.unlinkSync(fp);
          removed.push(f);
        }
      } catch (e) { /* abaikan */ }
    });
    if (removed.length) console.error('[nia-ai] Hapus foto ulasan yatim: ' + removed.join(', '));
  } catch (e) { /* sapu tidak boleh menggagalkan start server */ }
}
pruneOrphanTmpFiles();
/* Gelombang 2 (#8/#10): rekonsiliasi jurnal crash — reset dulu, lalu
   pesanan, lalu tukar-poin, lalu tolak pesanan (B4). Berjalan sebelum
   server mulai melayani. */
reconcileResetJournal();
reconcilePendingOrderJournal();
reconcileRedeemJournal();
reconcilePendingRejectJournal();
purgeInvalidPushSubscriptions();
reconcilePendingBillJournal();
sweepOrphanReviewPhotos();

server.listen(PORT, function () {
  console.log('Nia AI demo jalan di http://localhost:' + PORT);
  console.log('Dashboard pemilik: http://localhost:' + PORT + '/dashboard');
  console.log('Mode AI: ' + aiMode() + (aiMode() === 'simulasi' ? ' (tanpa API key)' : ' (Gemini, kunci dari ' + geminiKeySource() + ')'));
  /* BH6-A (A-6): peringatan eksplisit saat boot — tanpa proxy
     tepercaya, rate limit berjalan per IP socket; di balik proxy
     (satu IP socket untuk semua pengunjung) ini berarti SATU bucket
     global dan satu pengunjung bisa mengunci semua orang (429 massal,
     terbukti ronde 6). Isi TRUSTED_PROXY_IPS bila di balik proxy —
     cara menemukan IP-nya ada di README. */
  if (!TRUSTED_PROXY_IPS.length) {
    console.log('[nia-ai] PERINGATAN: TRUSTED_PROXY_IPS kosong — X-Forwarded-For / CF-Connecting-IP TIDAK dipercaya; rate limit berjalan per IP socket (di balik proxy, semua pengunjung berbagi satu bucket — isi TRUSTED_PROXY_IPS dengan IP proxy Anda, lihat README).');
  } else {
    console.log('[nia-ai] Proxy tepercaya (TRUSTED_PROXY_IPS): ' + TRUSTED_PROXY_IPS.join(', '));
  }
});
/* Uji kesehatan agen sekali saat boot (fire-and-forget — jangan blokir
   start server). Hasilnya mengisi cache health untuk /api/status. */
checkAgentHealth(false).catch(function () {});
