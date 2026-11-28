# Nia AI — Asisten Toko Kue (Demo Tech League)

Demo cabang **Software Development — Tech League (GDGoC IPB)**.
Tema: *"Agentic Era: Human-AI Collaboration in the Digital Economy"*.

Website Kedai Kue Nia + satu agen AI di belakang layar: mencatat pesanan,
menghitung total, menjaga stok, memberi saran, dan menjawab pertanyaan pelanggan.
Untuk pesanan besar, agen TIDAK putuskan sendiri — dia minta persetujuan
pemilik toko dulu (human-in-the-loop).

## Yang ada di folder ini

- `server.js` — server Node.js **tanpa dependensi** (hanya modul bawaan Node).
- `dashboard.html` — dashboard pemilik toko (pesanan, stok, saran agen, chat agen).
- `agent-hook.js` — script kecil yang disisipkan server ke halaman toko.
- `data/` — `orders.json` dan `stock.json` (dibuat otomatis saat server jalan).
- `.env.example` — contoh konfigurasi (salin jadi `.env` kalau pakai kunci Gemini).

**Penting:** folder `../nia-cake/` (situs toko live) TIDAK diubah. Server hanya
menyajikan file dari sana, dan menyisipkan `<script src="/agent-hook.js">`
ke `index.html` **saat disajikan saja** (file aslinya tetap utuh).

## Cara jalan lokal

```bash
cd nia-ai
node server.js
```

- Toko: http://localhost:3000
- Dashboard pemilik: http://localhost:3000/dashboard

Tanpa kunci API, agen jalan dalam **mode Simulasi** (logika aturan dari data
toko — harga, stok, dan saran dihitung langsung, tanpa mengarang).
Dashboard menampilkan lencana modenya dengan jujur.

## Coba dari HP (satu WiFi dengan laptop)

Demo ini server yang harus **dinyalakan dulu di laptop** — HP sendiri tidak
bisa menjalankan server Node.js, dan file ZIP tidak bisa dibuka langsung
jadi website di HP. Caranya:

1. Di laptop, jalankan server seperti di atas (`node server.js`) dan biarkan jalan.
2. Cari alamat IP WiFi laptop: tekan `Win + R`, ketik `cmd`, lalu ketik
   `ipconfig` — cari baris **IPv4 Address** di bagian adaptor WiFi
   (contoh: `192.168.1.5`).
3. Di HP (WiFi yang sama dengan laptop), buka Chrome dan ketik
   `http://192.168.1.5:3000` — ganti `192.168.1.5` dengan IP laptop kamu.
   Dashboard: `http://192.168.1.5:3000/dashboard`.
4. Kalau tidak bisa dibuka: biasanya Windows Firewall memblokir port 3000.
   Saat pertama menjalankan server, Windows biasanya bertanya — klik
   **Allow access**. Pastikan juga HP dan laptop memakai WiFi yang sama.

Kalau mau link yang bisa dibuka dari mana saja (tidak perlu satu WiFi),
deploy ke Render di bawah — itu memberi URL publik.

## Cara pasang kunci Gemini

1. Buka **Google AI Studio** (https://aistudio.google.com) → **Create API key**.
2. Salin kunci itu ke file `.env` di folder ini (salin dari `.env.example` dulu):
   ```
   GEMINI_API_KEY=ISI_KUNCI_DI_SINI
   PORT=3000
   ```
   Atau jalankan server dengan env var: `GEMINI_API_KEY=... node server.js`.
3. Restart server. Dashboard akan menampilkan lencana **"Mode: Gemini AI"**.

**JANGAN kirim kunci lewat chat** dan jangan commit file `.env` ke repo
(sudah ada di `.gitignore`).

## Cara deploy gratis ke Render

1. Push folder `nia-ai` ini ke repo GitHub (satu repo sendiri, atau sebagai folder di repo yang sudah ada — Render bisa pilih Root Directory `nia-ai`).
2. Buka https://render.com → **New +** → **Web Service** → hubungkan repo GitHub.
3. Isi:
   - **Build Command:** *(kosongkan — tidak ada dependensi)*
   - **Start Command:** `node server.js`
   - **Environment Variable:** `GEMINI_API_KEY` = kunci Gemini (opsional; tanpa ini demo jalan mode Simulasi).
4. **Deploy.** URL publik muncul setelah build selesai (mis. `https://nia-ai.onrender.com`).
5. Buka URL itu, lalu `/dashboard` untuk dashboard pemilik.

**Catatan jujur soal free tier Render:** server "tidur" setelah ~15 menit
tidak dipakai — buka pertama setelah tidur butuh ~1 menit sampai bangun.
Data pesanan/stok tersimpan di file server dan **bisa hilang** kalau Render
me-restart layanannya (disk free tier tidak permanen). Untuk demo lomba dan
video, ini cukup. **Alternatif tanpa tidur:** Fly.io (free allowance, perlu
kartu untuk verifikasi akun) — server yang sama, tanpa ubah kode.

## Alur demo (untuk video)

1. **Pesan di toko** — buka http://localhost:3000, tambah 2 box Klepon ke
   keranjang, isi nama, Lanjut ke Pembayaran → pilih QRIS → Saya Sudah Transfer.
   Agen mencatat pesanan (status `diterima`), stok Klepon berkurang 20 → 18.
2. **Lihat dashboard** — http://localhost:3000/dashboard: pesanan muncul,
   stok berkurang, saran agen tampil.
3. **Pesanan besar** — pesan 25 box Risol (total Rp125.000). Agen mencatat
   tapi statusnya `perlu-persetujuan`, dan tombol **Setujui / Tolak** muncul
   di dashboard.
4. **Pemilik menyetujui** — tekan **Setujui** di dashboard, status berubah
   jadi `diterima`. (Kalau **Tolak**, stok yang terpotong dikembalikan.)
5. **Tanya agen** — di dashboard, ketik "berapa harga klepon?" atau
   "stok klepon tinggal berapa?" dan lihat jawabannya.
6. **Reset** — tombol **Reset Demo** mengembalikan stok ke 20 box per kue
   dan mengosongkan pesanan, siap untuk take berikutnya.

## API (ringkas)

| Metode | Rute | Keterangan |
|---|---|---|
| POST | `/api/order` | Buat pesanan `{nama, items:[{id, qty}], catatan, method}`. Nama wajib isi (kosong → 400). Total dihitung server. Total ≥ Rp100.000 atau qty ≥ 20 box → `perlu-persetujuan`. |
| GET | `/api/orders` | Daftar pesanan, terbaru dulu. |
| GET | `/api/stock` | Stok per kue (seed 20 box). |
| GET | `/api/suggestions` | Saran agen (Gemini kalau ada kunci, kalau tidak logika aturan). |
| POST | `/api/approve/:id` | `{approve: true/false}` untuk pesanan `perlu-persetujuan`. Tolak = stok dikembalikan. |
| POST | `/api/agent/chat` | `{message}` — tanya-jawab soal toko. |
| GET | `/api/status` | `{ai: 'gemini'|'simulasi', jumlahOrder, ...}` |
| POST | `/api/reset` | Kembalikan demo ke kondisi awal. |

## Batasan yang jujur

- Agen menjawab hanya dari data toko (menu, stok, harga, alamat, WA, DANA).
  Jam buka tidak tercantum di data toko, jadi agen menjawab jujur "tidak tertulis".
- WhatsApp tetap lewat tautan `wa.me` seperti situs aslinya (WA Business API
  butuh persetujuan tersendiri); hook agen hanya mencatat salinan pesanan ke server.
- Kalau server demo tidak jalan, halaman toko tetap jalan normal — hook agen
  gagal diam-diam tanpa mengganggu pelanggan.
