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
const SUBSCRIPTIONS_FILE = path.join(DATA_DIR, 'subscriptions.json');
const REDEMPTIONS_FILE = path.join(DATA_DIR, 'points-redemptions.json');
const VISITS_FILE = path.join(DATA_DIR, 'visits.json');
const REVIEW_PHOTOS_DIR = path.join(DATA_DIR, 'review-photos');
/* Jejak agen (fitur lomba 2): log aktivitas agen, data/agent-log.json. */
const AGENT_LOG_FILE = path.join(DATA_DIR, 'agent-log.json');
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
    out[id] = Number.isInteger(p[id]) && p[id] > 0 ? p[id] : SEED_PRICES[id];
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

/* ---- Pengaturan toko (data/shop-settings.json) ----
   open: toko buka (true) atau tutup (false).
   freeShippingThreshold: subtotal minimum (Rp) untuk gratis ongkir;
   0 = ongkir selalu gratis. openMessage: pesan yang dilihat pelanggan
   saat toko tutup. Nilai yang rusak/aneh dikembalikan ke seed. */
function loadSettings() {
  const s = loadJson(SETTINGS_FILE, SEED_SETTINGS);
  return {
    open: s.open !== false,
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
function saveDashboardPassword(hashObj) {
  ensureDataDir();
  fs.writeFileSync(DASHBOARD_PASSWORD_FILE, JSON.stringify(hashObj), { mode: 0o600 });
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
   langsung jawab aturan — jangan buang waktu memanggil Gemini yang mati. */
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
  const msg = (e && e.message) || '';
  const m = /gemini-http-(\d+)/.exec(msg);
  if (m && ['400', '401', '403'].indexOf(m[1]) !== -1) {
    return 'Kunci ditolak Google (kemungkinan kadaluarsa/tidak valid).';
  }
  return 'Gemini tidak bisa dihubungi — periksa koneksi atau kunci.';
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
    agentHealthCache = { status: 'key-bermasalah', checkedAt: new Date().toISOString(),
      detail: healthErrorDetail(e) };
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
    logAgent('promo', 'Promo diusulkan: diskon 20% ' + MENU[bestId].name +
      ' karena stok masih ' + bestStock + ' box.', 'auto');
  }
  return promos;
}
function promoUnitPrice(id, promo) {
  if (!promo) return priceOf(id);
  if (promo.itemId !== 'all' && promo.itemId !== id) return priceOf(id);
  return Math.round(priceOf(id) * (1 - promo.discountPct / 100));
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
/* Tanggal YYYY-MM-DD zona Asia/Jakarta (gelombang 5, statistik kunjungan).
   todayKeyJakarta di atas memakai locale id-ID (DD/MM/YYYY) — tidak cocok
   untuk kunci tanggal, jadi pakai formatToParts en-CA di sini. */
function jakartaDateKey(d) {
  var y = '', m = '', day = '';
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(d).forEach(function (p) {
    if (p.type === 'year') y = p.value;
    if (p.type === 'month') m = p.value;
    if (p.type === 'day') day = p.value;
  });
  return y + '-' + m + '-' + day;
}
/* ---- kunjungan toko (data/visits.json, gelombang 5) ----
   Tanpa pelacak pihak ketiga, tanpa cookie: hanya {date, page, ts}.
   Maks 5000 entri, yang lebih tua dari 30 hari dibuang. */
function loadVisits() {
  const v = loadJson(VISITS_FILE, []);
  return Array.isArray(v) ? v : [];
}
function saveVisits(v) { saveJson(VISITS_FILE, v); }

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
  return Array.isArray(r) ? r : [];
}
function saveRedemptions(r) { saveJson(REDEMPTIONS_FILE, r); }
function redeemedPoints(wa) {
  const norm = normalizeWaNumber(wa);
  let total = 0;
  loadRedemptions().forEach(function (r) {
    if (normalizeWaNumber(r.wa) === norm) total += r.points || 0;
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
    points += Math.floor((o.total || 0) / 10000);
    totalBoxes += o.totalQty || 0;
  });
  return { points: points, totalBoxes: totalBoxes };
}
/* Saldo poin yang bisa dipakai (perolehan − yang sudah ditukar). */
function accountPoints(wa, orders) {
  const s = earnedStats(wa, orders);
  return { points: Math.max(0, s.points - redeemedPoints(wa)), totalBoxes: s.totalBoxes };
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
/* Poin akun email: pesanan milik akun bila accountEmail-nya cocok,
   ATAU (pesanan tamu yang belum diklaim) nomor WA-nya sama dengan WA
   akun. Satu pesanan hanya dihitung SEKALI — klaim hanya menandai
   accountEmail, tidak menggandakan poin (lihat claimGuestOrders). */
function accountPointsForEmail(email, orders) {
  const lower = normalizeEmail(email);
  const acct = findAccountByEmail(lower);
  if (!acct) return { points: 0, totalBoxes: 0 };
  const waNorm = normalizeWaNumber(acct.wa);
  let points = 0, totalBoxes = 0;
  (orders || []).forEach(function (o) {
    const byEmail = o.accountEmail && normalizeEmail(o.accountEmail) === lower;
    const byWa = !o.accountEmail && normalizeWaNumber(o.waNumber) === waNorm;
    if (!byEmail && !byWa) return;
    if (POINT_STATUSES.indexOf(o.status) === -1) return;
    points += Math.floor((o.total || 0) / 10000);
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
/* Klaim pesanan tamu: semua pesanan (WA ternormalisasi sama, belum
   terikat akun mana pun) ditandai accountEmail. Sekali saja — pesanan
   yang sudah bertanda tidak disentuh lagi. */
function claimGuestOrders(email, wa) {
  const orders = loadOrders();
  const norm = normalizeWaNumber(wa);
  let changed = 0;
  orders.forEach(function (o) {
    if (!o.accountEmail && normalizeWaNumber(o.waNumber) === norm) {
      o.accountEmail = normalizeEmail(email);
      changed++;
    }
  });
  if (changed) saveJson(ORDERS_FILE, orders);
  return changed;
}
/* Login salah beruntun: 5x gagal untuk satu email -> tolak 5 menit.
   Dihitung di memori server (hilang saat server restart — sengaja,
   ini pengaman ringan demo, bukan pengganti rate-limit produksi). */
const loginAttempts = {};
function loginLocked(email) {
  const e = loginAttempts[normalizeEmail(email)];
  return !!(e && e.lockedUntil && e.lockedUntil > Date.now());
}
function recordLoginFailure(email) {
  const key = normalizeEmail(email);
  const e = loginAttempts[key] || { count: 0, lockedUntil: 0 };
  if (e.lockedUntil && e.lockedUntil <= Date.now()) { e.count = 0; e.lockedUntil = 0; }
  e.count += 1;
  if (e.count >= 5) { e.lockedUntil = Date.now() + 5 * 60 * 1000; e.count = 0; }
  loginAttempts[key] = e;
}
function clearLoginFailures(email) { delete loginAttempts[normalizeEmail(email)]; }

/* ---- langganan mingguan (data/subscriptions.json) ---- */
const SUB_DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
function loadSubscriptions() {
  const s = loadJson(SUBSCRIPTIONS_FILE, []);
  return Array.isArray(s) ? s : [];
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
    if (o.status === 'ditolak') return;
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

/* ---- Ringkasan harian (fitur lomba 5) — fungsi murni, aturan saja ----
   Kemarin = tanggal kalender kemarin (Asia/Jakarta); hanya pesanan yang
   DITERIMA yang dihitung pemasukan/jumlahnya. */
function buildDailySummary(orders, stock) {
  const now = new Date();
  const date = todayKeyJakarta(now);
  const yesterdayDate = todayKeyJakarta(new Date(Date.now() - 24 * 3600 * 1000));
  const yesterdayLong = jakartaDateLong(new Date(Date.now() - 24 * 3600 * 1000));
  const todayLong = jakartaDateLong(now);
  const yOrders = (orders || []).filter(function (o) {
    return o.status === 'diterima' && todayKeyJakarta(new Date(o.createdAt)) === yesterdayDate;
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
    text: 'Ringkasan ' + todayLong + '. ' + lines.join(' '),
    lines: lines,
    stats: { ordersYesterday: ordersYesterday, incomeYesterday: incomeYesterday,
      bestSellerYesterday: bestSellerYesterday, productionToday: productionToday, lowStock: lowStock }
  };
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
  return 'Toko: Kedai Kue Nia. Alamat: ' + ADDRESS + '. WhatsApp: ' + WA_DISPLAY +
    '. Instagram: ' + INSTAGRAM + '. Pembayaran: QRIS (TOKO IHSAN) atau transfer DANA ke ' + DANA_NUMBER +
    '. Batas pesan hari ini: pukul 16:00 WIB — pesan setelah 16:00 diproses sebagai pre-order besok.' +
    ' Toko ' + (settings.open ? 'buka' : 'tutup') +
    '. ' + freeShipLine +
    ' Menu dan stok: ' + menuLines + '. ' + promoLine + ' ' + zoneLine;
}
function ruleAskReply(question, stock) {
  const m = (question || '').toLowerCase();
  const has = function () { return Array.prototype.some.call(arguments, function (w) { return m.indexOf(w) !== -1; }); };
  const unknown = 'Maaf, saya tidak tahu soal itu — informasi itu tidak ada di data toko kami. ' +
    'Silakan chat WhatsApp toko di ' + WA_DISPLAY + ' untuk menanyakannya.';
  const prices = loadPrices();
  const priceLine = function (id) {
    return MENU[id].name + ' (' + MENU[id].isi + ') harganya ' + fmt(prices[id]) + ' per box.';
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
    return found.map(stockLine).join(' ');
  }
  if (found.length && has('harga', 'berapa', 'price')) {
    return found.map(priceLine).join(' ');
  }
  if (found.length) {
    return found.map(function (id) { return priceLine(id) + ' ' + stockLine(id); }).join(' ');
  }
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
  if (has('ongkir', 'antar', 'kirim', 'zona', 'delivery', 'diantar', 'antar', 'gratis')) {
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
  if (has('16:00', '16.00', 'jam 4', 'batas', 'deadline', 'terakhir pesan', 'terakhir order', 'sampai jam berapa pesan', 'batas pesan', 'batas order')) {
    return 'Batas pesan hari ini pukul 16:00 WIB — pesan setelah 16:00 diproses sebagai pre-order besok.';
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
  if (has('wa', 'whatsapp', 'kontak', 'hubungi', 'instagram', 'ig', 'nomor')) {
    return 'Chat kami di WhatsApp ' + WA_DISPLAY + ' atau Instagram ' + INSTAGRAM + '.';
  }
  if (has('jam', 'buka', 'tutup', 'operasional')) {
    return 'Jam buka tidak tertulis di data toko kami — saya tidak tahu jam bukanya. Silakan chat WhatsApp toko di ' + WA_DISPLAY + ' untuk menanyakannya.';
  }
  if (has('halo', 'hai', 'selamat pagi', 'selamat siang', 'selamat sore', 'selamat malam', 'hello')) {
    return 'Halo! Saya Nia AI, asisten toko kue Nia. Saya bisa bantu soal harga, stok, promo, ongkir, dan cara pesan. Mau tanya apa?';
  }
  if (has('harga', 'berapa', 'menu', 'kue', 'daftar')) {
    return 'Menu kami: ' + Object.keys(MENU).map(priceLine).join(' ');
  }
  if (has('stok', 'sisa', 'tersedia', 'ready')) {
    return 'Stok hari ini — ' + Object.keys(MENU).map(function (id) { return MENU[id].name + ': ' + stock[id] + ' box'; }).join(', ') + '.';
  }
  return unknown;
}

/* ---- panggil Gemini (hanya kalau ada kunci; kalau gagal, pemanggil fallback) ----
   keyOverride: dipakai saat menguji kunci CALON dari dashboard — kunci lama
   tidak disentuh sampai tes lolos. Tanpa override, pakai kunci efektif
   (dashboard dulu, lalu env). */
async function callGemini(prompt, timeoutMs, keyOverride) {
  const key = keyOverride || effectiveGeminiKey();
  if (!key) throw new Error('no-key');
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 15000);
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
async function callGeminiVision(prompt, mimeType, b64, keyOverride) {
  const key = keyOverride || effectiveGeminiKey();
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
    const orders = loadOrders();
    const o = orders.find(function (x) { return x.id === orderId; });
    if (o) {
      o.proofCheck = { verdict: verdict, note: note, checkedAt: new Date().toISOString() };
      saveJson(ORDERS_FILE, orders);
    }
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
  return 'Toko: Kedai Kue Nia, Sukadana, Lampung Timur. Alamat: ' + ADDRESS +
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
function vapidJwkFromParts(pubBuf, privBuf) {
  return {
    kty: 'EC', crv: 'P-256',
    x: b64urlEncode(pubBuf.slice(1, 33)),
    y: b64urlEncode(pubBuf.slice(33, 65)),
    d: b64urlEncode(privBuf)
  };
}
function loadVapidKeys() {
  if (vapidCache) return vapidCache;
  // 1) Override lewat env (keduanya harus ada dan valid).
  var envPub = process.env.VAPID_PUBLIC_KEY;
  var envPriv = process.env.VAPID_PRIVATE_KEY;
  if (envPub && envPriv) {
    try {
      var pubBuf = b64urlDecode(envPub);
      var privBuf = b64urlDecode(envPriv);
      if (pubBuf.length === 65 && pubBuf[0] === 4 && privBuf.length === 32) {
        vapidCache = { publicKey: pubBuf, privateJwk: vapidJwkFromParts(pubBuf, privBuf) };
        return vapidCache;
      }
    } catch (e) { /* jatuh ke kunci file */ }
    console.error('VAPID env tidak valid — memakai kunci file.');
  }
  // 2) File data/vapid.json.
  try {
    if (fs.existsSync(VAPID_FILE)) {
      var saved = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
      var sp = b64urlDecode(saved.publicKey);
      var sd = b64urlDecode(saved.privateKey);
      if (sp.length === 65 && sp[0] === 4 && sd.length === 32) {
        vapidCache = { publicKey: sp, privateJwk: vapidJwkFromParts(sp, sd) };
        return vapidCache;
      }
    }
  } catch (e) { /* file rusak -> buat baru di bawah */ }
  // 3) Buat baru dan simpan.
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
  return vapidCache;
}
function vapidPublicKeyB64url() {
  try { return b64urlEncode(loadVapidKeys().publicKey); } catch (e) { return null; }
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
  var endpoint = sub.endpoint;
  var clientPub = b64urlDecode(sub.keys.p256dh);
  var auth = b64urlDecode(sub.keys.auth);
  if (clientPub.length !== 65 || auth.length !== 16) throw new Error('subscription-tidak-valid');
  var serverECDH = crypto.createECDH('prime256v1');
  serverECDH.generateKeys();
  var serverPub = serverECDH.getPublicKey();
  var sharedSecret = serverECDH.computeSecret(clientPub);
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
function loadSubs() {
  var s = loadJson(SUBS_FILE, []);
  return Array.isArray(s) ? s : [];
}
function saveSubs(s) { saveJson(SUBS_FILE, s); }
function loadPushState() {
  return loadJson(PUSH_STATE_FILE, { lastSentAt: null, lastSentCount: 0, lastError: null });
}
function savePushState(st) { saveJson(PUSH_STATE_FILE, st); }

async function sendPushToAll(payloadObj) {
  var subs = loadSubs();
  var sent = 0, failed = 0, removed = 0, lastError = null;
  for (var i = 0; i < subs.length; i++) {
    try {
      var r = await sendPushTo(subs[i], payloadObj);
      if (r.ok) sent++;
      else if (r.gone) { removed++; subs.splice(i, 1); i--; }
      else { failed++; lastError = 'push-http-' + (r.status || '?'); }
    } catch (e) {
      failed++;
      lastError = (e && e.message) || 'push-error';
    }
  }
  if (removed) saveSubs(subs);
  var st = loadPushState();
  st.lastSentAt = new Date().toISOString();
  st.lastSentCount = sent;
  st.lastError = failed ? lastError : null;
  savePushState(st);
  return { sent: sent, failed: failed, removed: removed, total: subs.length };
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
    ['GET', '/api/orders'],
    ['GET', '/api/report'],
    ['GET', '/api/suggestions'],
    ['GET', '/api/alerts'],
    ['GET', '/api/vouchers'],
    ['GET', '/api/customers'],
    ['GET', '/api/customers/inactive'],
    ['GET', '/api/subscriptions'],
    ['GET', '/api/backup'],
    ['GET', '/api/visits'],
    ['GET', '/api/agent-key'],
    ['GET', '/api/push/status'],
    ['POST', '/api/prices'],
    ['POST', '/api/shop-settings'],
    ['POST', '/api/restock'],
    ['POST', '/api/reset'],
    ['POST', '/api/agent-key'],
    ['POST', '/api/vouchers'],
    ['POST', '/api/vouchers/reward'],
    ['POST', '/api/points/redeem'],
    ['POST', '/api/zones'],
    ['POST', '/api/push/subscribe'],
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
      pendapatan: orders.filter(function (o) { return o.status === 'diterima'; })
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
      setupAllowed: isSetupAllowed(setupCode)
    });
  }
  /* Cek apakah kode setup di URL sah (untuk menampilkan layar Buat PIN).
     Kode TIDAK PERNAH dicatat di log — logger hanya mencatat pathname. */
  if (req.method === 'GET' && pathname === '/api/dashboard-auth/setup-allowed') {
    const setupCode = url.searchParams.get('setup') || '';
    return sendJson(res, 200, { allowed: isSetupAllowed(setupCode) });
  }
  if (req.method === 'POST' && pathname === '/api/dashboard-auth/setup') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const setupCode = String((body && body.setupCode) || '');
    if (!verifySetupCode(setupCode)) return sendJson(res, 403, { error: 'Kode setup tidak valid — buka link setup rahasia yang benar.' });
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
    if (!verifyPassword(String((body && body.password) || ''), stored)) {
      return sendJson(res, 401, { error: 'Kata sandi salah.' });
    }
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
     POST: kunci LANGSUNG dites ke Google. INVALID -> DITOLAK
     MENTAH-MENTAH (tidak disimpan sama sekali, error merah di dashboard).
     VALID -> disimpan (mode 0600) + health jadi 'gemini-aktif' (hijau),
     langsung dipakai tanpa restart/Redeploy.
     Kunci utuh TIDAK PERNAH dikirim ke browser — GET hanya memberi
     4 karakter terakhir. */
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
    if (!key) return sendJson(res, 400, { ok: false, error: 'Kunci masih kosong — tempel kunci API Gemini dulu.' });
    if (key.length < 10 || /\s/.test(key)) return sendJson(res, 400, { ok: false, error: 'Format kunci tidak valid — kunci Gemini tidak mengandung spasi. Kunci TIDAK disimpan.' });
    /* Tes dulu ke Google dengan key CALON — key lama tidak disentuh
       sampai tes lolos. */
    try {
      await callGemini('Jawab hanya dengan: OK', 8000, key);
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: 'Kunci ditolak Google — periksa lagi kunci yang ditempel (kemungkinan salah salin atau sudah kadaluarsa). Kunci TIDAK disimpan.' });
    }
    saveDashboardKey(key);
    clearHealthCache();
    agentHealthCache = { status: 'gemini-aktif', checkedAt: new Date().toISOString(),
      detail: 'Kunci Gemini aktif — agen menjawab dengan Gemini. (Kunci dari dashboard)' };
    logAgent('kunci', 'Kunci API Gemini baru disimpan lewat dashboard dan lolos tes — agen aktif.', 'auto');
    return sendJson(res, 200, { ok: true, status: 'gemini-aktif', source: 'dashboard', masked: maskGeminiKey(key) });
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
    if (endpoint.indexOf('https://') !== 0) return sendJson(res, 400, { error: 'Endpoint push tidak valid.' });
    if (!p256dh || !authKey) return sendJson(res, 400, { error: 'Kunci langganan tidak lengkap.' });
    try {
      if (b64urlDecode(p256dh).length !== 65 || b64urlDecode(authKey).length !== 16) {
        return sendJson(res, 400, { error: 'Kunci langganan tidak valid.' });
      }
    } catch (e) { return sendJson(res, 400, { error: 'Kunci langganan tidak valid.' }); }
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
  if (req.method === 'POST' && pathname === '/api/push/test') {
    try { await readBody(req); } catch (e) { /* body boleh kosong */ }
    var testResult = await sendPushToAll({
      title: 'Tes notifikasi Nia AI',
      body: 'Notifikasi pesanan aktif di perangkat ini. Pesanan baru nanti muncul di sini.',
      url: '/dashboard',
      tag: 'nia-test'
    });
    return sendJson(res, 200, testResult);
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

  /* Kue paling laku SEPANJANG WAKTU (dipakai badge "Terlaris" di toko):
     jumlah terjual dari semua pesanan kecuali yang ditolak. Belum ada
     penjualan -> null. Seri -> yang pertama di urutan menu yang menang. */
  if (req.method === 'GET' && pathname === '/api/best-seller') {
    const orders = loadOrders();
    const sold = {};
    orders.forEach(function (o) {
      if (o.status === 'ditolak') return;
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
      items.push({ id: id, name: MENU[id].name, isi: MENU[id].isi, qty: qty, price: priceOf(id), subtotal: priceOf(id) * qty });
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
    // OPSI A (gratis ongkir benar-benar berlaku): bila method 'antar' dan
    // subtotal (harga promo, SEBELUM voucher — basis yang sama dengan
    // progress bar gratis ongkir di toko) mencapai ambang freeShippingThreshold
    // dari shop-settings, ongkir = Rp0 dan delivery.freeShipping = true.
    // Di bawah ambang, ongkir zona normal tetap ditagih.
    let delivery = { method: 'ambil', zoneId: null, zoneName: 'Ambil Sendiri', fee: 0, freeShipping: false };
    if (body.delivery && body.delivery.method === 'antar') {
      const zone = loadZones().find(function (z) { return z.id === body.delivery.zoneId; });
      if (!zone) return sendJson(res, 400, { error: 'Area antar tidak ditemukan.' });
      const threshold = loadSettings().freeShippingThreshold;
      const free = calc.total >= threshold;
      delivery = { method: 'antar', zoneId: zone.id, zoneName: zone.name,
        fee: free ? 0 : zone.fee, freeShipping: free };
    }
    // FITUR member tier (Gelombang B): diskon tier dari poin akun.
    // accountWa = WA akun yang login; kalau tidak ada, pakai waNumber
    // dari form. Diskon tier = discountPct x subtotal (setelah promo,
    // sebelum ongkir). Voucher + tier TIDAK digabung — yang dipakai
    // hanya diskon yang LEBIH BESAR (nominal rupiah).
    // Gelombang C: pesanan dengan token sesi login terikat ke AKUN
    // (accountEmail) — poin + tier dihitung dari akun, bukan dari WA
    // form. Tanpa token, perilaku lama (accountWa / waNumber) tetap.
    const sessionAuth = sessionAccountFromReq(req);
    let tierInfo, tierWa = waNumber, sessionEmail = null;
    if (sessionAuth) {
      sessionEmail = normalizeEmail(sessionAuth.account.email);
      tierInfo = tierFor(accountPointsForEmail(sessionEmail, loadOrders()).points);
      tierWa = normalizeWaNumber(sessionAuth.account.wa);
    } else {
      const tierWaRaw = body.accountWa ? normalizeWaNumber(body.accountWa) : waNumber;
      tierWa = validWaNumber(tierWaRaw) ? tierWaRaw : waNumber;
      tierInfo = tierFor(accountPoints(tierWa, loadOrders()).points);
    }
    const tierNominal = Math.round(calc.total * tierInfo.discountPct / 100);
    const voucherDiscount = voucher ? Math.round(calc.total * voucher.discountPct / 100) : 0;
    const tierWins = tierNominal > voucherDiscount;
    const tierDiscount = tierWins ? tierNominal : 0;
    const appliedDiscount = tierWins ? tierNominal : voucherDiscount;
    if (voucher) voucher.discountAmount = tierWins ? 0 : voucherDiscount;
    // Total akhir = subtotal (harga promo) - diskon yang dipakai + ongkir.
    const finalTotal = calc.total - appliedDiscount + delivery.fee;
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
      accountEmail: sessionEmail,
      promoApplied: promoApplied, proofCheck: null,
      fulfil: fulfil, fulfilDate: fulfilDate, fulfilLabel: fulfilLabel,
      voucher: voucher, delivery: delivery,
      tier: tierInfo.tier, tierDiscount: tierDiscount,
      proofUrl: null,
      createdAt: new Date().toISOString()
    };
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
    const orders = loadOrders();
    orders.push(order);
    saveJson(ORDERS_FILE, orders);
    /* Jejak agen (fitur lomba 2): catat pesanan + stok yang menipis. */
    if (order.status === 'perlu-persetujuan') {
      logAgent('order', 'Pesanan ' + order.nama + ' dicatat — total ' + fmt(order.total) +
        ', perlu persetujuan pemilik.', 'approval');
    } else {
      logAgent('order', 'Pesanan ' + order.nama + ' dicatat: ' +
        order.items.map(function (it) { return it.qty + ' \u00d7 ' + MENU[it.id].name; }).join(', ') +
        ', total ' + fmt(order.total) + '.', 'auto');
    }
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
    if (voucher && !tierWins) {
      const vouchers = loadVouchers();
      const v = vouchers.find(function (x) { return x.code === voucher.code; });
      if (v) { v.usedCount += 1; saveVouchers(vouchers); }
    }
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
      if (order.voucher && order.voucher.discountAmount > 0) {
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
      if (order.voucher && order.voucher.discountAmount > 0) {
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
    if (shouldUseGemini()) {
      try {
        const prompt = 'Kamu asisten toko kue Nia di Sukadana. Jawab singkat Bahasa Indonesia, ' +
          'hanya soal toko ini, jangan mengarang harga atau stok. ' +
          'Kalau ditanya hal yang tidak ada datanya (mis. jam buka), katakan tidak tertulis dan arahkan ke WhatsApp toko. ' +
          'Data toko: ' + shopContext(stock) +
          '\nPertanyaan pelanggan: ' + message;
        const reply = await callGemini(prompt);
        return sendJson(res, 200, { mode: 'gemini', reply: reply });
      } catch (e) { markHealthBad(healthErrorDetail(e)); /* jatuh ke jawaban aturan */ }
    }
    return sendJson(res, 200, { mode: 'simulasi', reply: ruleChatReply(message, stock) });
  }

  /* ---- Tanya Nia (Gelombang B): POST /api/ask {question} ----
     Jawab dari data toko nyata; Gemini kalau ada kunci, kalau tidak
     (atau Gemini error) jatuh ke jawaban aturan. Tidak pernah 500
     karena Gemini gagal — selalu ada jawaban aturan. */
  if (req.method === 'POST' && pathname === '/api/ask') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return sendJson(res, 400, { error: 'Isi tidak valid.' }); }
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) return sendJson(res, 400, { error: 'Pertanyaan wajib diisi.' });
    if (question.length > 500) return sendJson(res, 400, { error: 'Pertanyaan maksimal 500 karakter.' });
    const stock = loadStock();
    if (shouldUseGemini()) {
      try {
        const prompt = 'Kamu Nia AI, asisten toko kue Nia. Jawab singkat dalam Bahasa Indonesia, ' +
          'HANYA berdasarkan konteks data toko di bawah ini. JANGAN mengarang harga, stok, jam buka, promo, atau ongkir. ' +
          'Kalau jawabannya tidak ada di konteks (misalnya jam buka), jawab jujur bahwa kamu tidak tahu dan arahkan pelanggan ke WhatsApp toko ' + WA_DISPLAY + '. ' +
          'Konteks data toko: ' + askShopContext(stock) +
          '\nPertanyaan pelanggan: ' + question;
        const answer = await callGemini(prompt);
        if (answer) return sendJson(res, 200, { answer: answer, source: 'gemini' });
      } catch (e) { markHealthBad(healthErrorDetail(e)); /* jatuh ke jawaban aturan di bawah */ }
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
    const orders = loadOrders();
    const customers = customersFromOrders(orders)
      .map(function (c) {
        c.eligibleReward = c.totalBox >= 5;
        // Email akun member (bila WA ini sudah terdaftar dengan email).
        const acc = findAccount(c.waNumber);
        c.email = acc && acc.email ? acc.email : null;
        // points + totalBoxes dihitung dari pesanan yang DITERIMA saja
        // (bukan totalBox mentah yang masih mencakup perlu-persetujuan).
        const ap = accountPoints(c.waNumber, orders);
        c.points = ap.points;
        c.totalBoxes = ap.totalBoxes;
        const ct = tierFor(ap.points);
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
    if (findAccountByEmail(email)) {
      return sendJson(res, 409, { error: 'Email sudah terdaftar. Silakan masuk.' });
    }
    const accounts = loadAccounts();
    const byWa = accounts.find(function (a) { return normalizeWaNumber(a.wa) === wa; });
    if (byWa && byWa.email && normalizeEmail(byWa.email) !== email) {
      return sendJson(res, 409, { error: 'Nomor WhatsApp ini sudah terdaftar dengan email lain.' });
    }
    let acct;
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
    const claimed = claimGuestOrders(email, wa);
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
    const claimed = claimGuestOrders(email, acct.wa);
    const token = createSession(email);
    const account = publicAccount(acct, loadOrders());
    return sendJson(res, 200, { token: token, account: account, claimed: claimed });
  }
  if (req.method === 'GET' && pathname === '/api/account/me') {
    const auth = sessionAccountFromReq(req);
    if (!auth) {
      return sendJson(res, 401, { error: 'Sesi tidak valid atau sudah kedaluwarsa. Silakan masuk lagi.' });
    }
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
    const auth = sessionAccountFromReq(req);
    if (auth) {
      // Ubah password (dan boleh ganti email) akun sendiri yang login.
      const acct = auth.account;
      if (normalizeEmail(acct.email) !== newEmail && findAccountByEmail(newEmail)) {
        return sendJson(res, 409, { error: 'Email sudah terdaftar.' });
      }
      const accounts = loadAccounts();
      const mine = accounts.find(function (a) {
        return a.email && normalizeEmail(a.email) === normalizeEmail(acct.email);
      });
      if (!mine) return sendJson(res, 404, { error: 'Akun tidak ditemukan.' });
      mine.email = newEmail;
      mine.passwordHash = hashPassword(password);
      saveAccounts(accounts);
      // Email berubah -> sesi lama (berisi email lama) tidak berlaku lagi.
      deleteSession(auth.session.token);
      const claimed = claimGuestOrders(newEmail, mine.wa);
      const token = createSession(newEmail);
      return sendJson(res, 200, { token: token, account: publicAccount(mine, loadOrders()), claimed: claimed });
    }
    // Jalur akun lama: WA + nama harus cocok dengan akun/pesanan lama.
    const wa = normalizeWaNumber(body.wa);
    const name = String(body.name || '').trim();
    if (!validWaNumber(wa)) return sendJson(res, 400, { error: 'Nomor WhatsApp tidak valid.' });
    if (!name) return sendJson(res, 400, { error: 'Nama wajib diisi.' });
    const accounts = loadAccounts();
    let acct = accounts.find(function (a) { return normalizeWaNumber(a.wa) === wa; });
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
    const claimed = claimGuestOrders(newEmail, wa);
    const token = createSession(newEmail);
    return sendJson(res, 200, { token: token, account: publicAccount(acct, loadOrders()), claimed: claimed });
  }

  /* ---- Akun pelanggan + poin ----
     GET /api/account/<wa>: akun + saldo poin + total box. Bila WA belum
     punya akun TAPI pernah memesan, data dihitung dari riwayat pesanan
     (nama dari pesanan terakhir). Bila tidak ada sama sekali -> 404
     "Akun tidak ditemukan." (BUKAN "API tidak ditemukan." — toko
     membedakan keduanya lewat probe GET /api/account/__ping__).
     POST /api/account {name, wa}: buat/update akun. */
  if (req.method === 'GET' && pathname.indexOf('/api/account/') === 0) {
    const wa = normalizeWaNumber(decodeURIComponent(pathname.slice('/api/account/'.length)));
    if (!validWaNumber(wa)) return sendJson(res, 404, { error: 'Akun tidak ditemukan.' });
    const orders = loadOrders();
    let acc = findAccount(wa);
    if (!acc) {
      const cust = customersFromOrders(orders).find(function (c) { return c.waNumber === wa; });
      if (!cust) return sendJson(res, 404, { error: 'Akun tidak ditemukan.' });
      acc = { name: cust.nama, wa: wa };
    }
    const ap = accountPoints(wa, orders);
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
    if (!name) return sendJson(res, 400, { error: 'Nama wajib diisi.' });
    if (!validWaNumber(wa)) return sendJson(res, 400, { error: 'Nomor WhatsApp tidak valid.' });
    const accounts = loadAccounts();
    const existing = accounts.find(function (a) { return normalizeWaNumber(a.wa) === wa; });
    if (existing) existing.name = name;
    else accounts.push({ name: name, wa: wa, createdAt: new Date().toISOString() });
    saveAccounts(accounts);
    const ap = accountPoints(wa, loadOrders());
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
    const sub = { id: 'SUB-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 900 + 100),
      name: name, wa: wa, itemId: itemId, itemName: MENU[itemId].name, day: day, qty: qty,
      status: 'aktif', createdAt: new Date().toISOString() };
    subs.push(sub);
    saveSubscriptions(subs);
    return sendJson(res, 201, { subscription: sub });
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
      expiresAt: null, active: true, createdAt: new Date().toISOString(), forWa: wa };
    vouchers.push(v);
    saveVouchers(vouchers);
    const redemptions = loadRedemptions();
    redemptions.push({ wa: wa, points: pts, voucherCode: code, createdAt: new Date().toISOString() });
    saveRedemptions(redemptions);
    return sendJson(res, 201, { voucher: v, pointsLeft: ap.points - pts });
  }

  /* ---- Backup data (gelombang 5) ----
     GET /api/backup: seluruh data toko sebagai satu JSON (tanpa foto/
     binary — hanya URL bukti yang berupa teks). /api/reset TIDAK diubah. */
  if (req.method === 'GET' && pathname === '/api/backup') {
    return sendJson(res, 200, {
      exportedAt: new Date().toISOString(),
      orders: loadOrders(),
      stock: loadStock(),
      promos: loadPromos(),
      vouchers: loadVouchers(),
      zones: loadZones(),
      prices: loadPrices(),
      settings: loadSettings()
    });
  }

  /* ---- Statistik kunjungan (gelombang 5) ----
     POST /api/visit {page}: catat satu kunjungan (tanggal Jakarta).
     GET /api/visits: {total, byDay:[{date, count}] 7 hari terakhir}. */
  if (req.method === 'POST' && pathname === '/api/visit') {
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
    return sendJson(res, 200, { total: allVisits.length, byDay: byDay });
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
    return sendJson(res, 200, { ok: true, message: 'Demo direset: stok kembali 20 box per kue, harga kembali ke harga awal, pesanan, foto bukti, voucher, ulasan, foto ulasan, zona antar, akun, langganan, dan catatan penukaran poin dihapus. Foto kue dan pengaturan toko tetap.' });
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
    if (req.method === 'GET' && pathname.indexOf('/review-photos/') === 0) {
      const reviewFile = pathname.slice('/review-photos/'.length);
      if (!/^[A-Za-z0-9\-]+\.jpg$/.test(reviewFile)) {
        return sendText(res, 404, 'Tidak ditemukan.', 'text/plain');
      }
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

server.listen(PORT, function () {
  console.log('Nia AI demo jalan di http://localhost:' + PORT);
  console.log('Dashboard pemilik: http://localhost:' + PORT + '/dashboard');
  console.log('Mode AI: ' + aiMode() + (aiMode() === 'simulasi' ? ' (tanpa API key)' : ' (Gemini, kunci dari ' + geminiKeySource() + ')'));
});
/* Uji kesehatan agen sekali saat boot (fire-and-forget — jangan blokir
   start server). Hasilnya mengisi cache health untuk /api/status. */
checkAgentHealth(false).catch(function () {});
