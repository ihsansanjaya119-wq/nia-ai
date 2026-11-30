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
- `data/` — `orders.json` dan `stock.json` (dibuat otomatis saat server jalan),
  plus folder `proofs/` berisi foto bukti transfer tiap pesanan.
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
deploy ke FadeHost di bawah — itu memberi URL publik.

## Cara pasang kunci Gemini

1. Buka **Google AI Studio** (https://aistudio.google.com) → **Create API key**.
2. Salin kunci itu ke file `.env` di folder ini (salin dari `.env.example` dulu):
   ```
   GEMINI_API_KEY=ISI_KUNCI_DI_SINI
   PORT=3000
   ```
   File `.env` ditaruh di folder `nia-ai` (sejajar dengan `server.js`), satu baris
   `GEMINI_API_KEY=...`, lalu **restart server** (`Ctrl+C`, lalu `node server.js` lagi).
3. Restart server. Dashboard akan menampilkan lencana **"Mode: Gemini AI"**.

**JANGAN kirim kunci lewat chat** dan jangan commit file `.env` ke repo
(sudah ada di `.gitignore`). Kunci tidak pernah ditulis di file lain selain `.env`.

Kunci yang sama dipakai untuk DUA hal: jawaban chat agen (teks) dan
**pemeriksaan foto bukti transfer** (vision — lihat "Fitur baru" di bawah).
Tanpa kunci, keduanya jalan mode Simulasi dan dashboard menuliskannya dengan jujur.

## Cara deploy ke FadeHost (gratis)

1. Push kode terbaru ke repo GitHub (repo `nia-ai` berisi folder `nia-ai` +
   `nia-cake` berdampingan di root).
2. Buka https://fadehost.com/app-hosting/ → **Deploy an app** → hubungkan
   GitHub → pilih repo `nia-ai`.
3. Isi pengaturannya:
   - **Working directory:** `nia-ai` (file server ada di dalam folder
     `nia-ai`, bukan di root repo — dan folder `nia-cake` harus tetap
     bersebelahan dengannya, karena server menyajikan toko dari sana)
   - **Build Command:** *(kosongkan — tidak ada dependensi; file
     `package.json` sudah disertakan supaya FadeHost mengenali ini proyek
     Node)*
   - **Start Command:** `node server.js`
   - **Region:** Singapore (Asia Pacific)
   - **Environment Variables:**
     - `DATA_DIR` = `/data` — **wajib**, supaya pesanan/stok/foto bukti
       tersimpan permanen. FadeHost memakai filesystem read-only kecuali
       folder `/data`; tanpa ini data bisa hilang saat deploy/restart.
     - `GEMINI_API_KEY` = kunci Gemini (opsional; tanpa ini demo jalan
       mode Simulasi).
4. **Deploy.** Alamat publik muncul setelah deploy selesai
   (mis. `https://nia-ai.fadehost.app`).
5. Buka alamat itu — toko di `/`, dashboard pemilik di `/dashboard`.

**Catatan jujur soal paket gratis FadeHost:** aplikasi pertama gratis
selamanya, tanpa kartu, dan aplikasinya **tetap nyala** (tidak ada sleep
timer). Tapi **alamat gratisnya tidur saat lama tidak dibuka** — kunjungan
pertama setelah tidur butuh beberapa detik sampai bangun, setelah itu
normal. Data di `/data` (pesanan, stok, voucher, zona, ulasan, foto bukti)
**bertahan antar deploy** — tidak ikut terhapus saat kode baru di-push.
Setiap push ke repo GitHub otomatis men-deploy ulang (rollback ke deploy
lama bisa dari panel).

## Alur demo (untuk video)

1. **Pesan di toko** — buka http://localhost:3000, tambah 2 box Klepon ke
   keranjang, isi nama, Lanjut ke Pembayaran → pilih QRIS → **unggah foto
   bukti transfer** (wajib — tanpa foto tombol tidak bisa lanjut) → Saya Sudah
   Transfer. Agen mencatat pesanan (status `diterima`) beserta foto buktinya,
   stok Klepon berkurang 20 → 18.
2. **Lihat dashboard** — http://localhost:3000/dashboard: pesanan muncul
   beserta foto bukti transfernya (klik foto untuk ukuran penuh),
   stok berkurang, saran agen tampil.
3. **Pesanan besar** — pesan 25 box Risol (total Rp125.000). Agen mencatat
   tapi statusnya `perlu-persetujuan`, dan tombol **Setujui / Tolak** muncul
   di dashboard.
4. **Pemilik menyetujui** — tekan **Setujui** di dashboard, status berubah
   jadi `diterima`. (Kalau **Tolak**, stok yang terpotong dikembalikan.)
5. **Tanya agen** — di dashboard, ketik "berapa harga klepon?" atau
   "stok klepon tinggal berapa?" dan lihat jawabannya.
6. **Stok habis → tidak bisa checkout** — pesan 20 box Klepon sampai
   stoknya 0: di toko, kartu Klepon menampilkan badge **Habis** dan
   tombolnya nonaktif. Kalau semua kue habis, tombol **Lanjut ke
   Pembayaran** nonaktif dan muncul pemberitahuan "Semua stok habis —
   tunggu restok". Di dashboard, tekan **+10** di kartu Klepon (atau
   **Restok Semua**) — toko langsung bisa pesan lagi.
7. **Reset** — tombol **Reset Demo** mengembalikan stok ke 20 box per kue
   dan mengosongkan pesanan, siap untuk take berikutnya.
8. **Lacak pesanan** — setelah "Saya Sudah Transfer", kode pesanan
   (mis. `NIA-XXXX-123`) muncul di layar bukti dan tertulis di pesan
   WhatsApp. Buka bagian **Lacak Pesanan** di toko, masukkan kodenya —
   status pesanan tampil (Diterima / Menunggu persetujuan / Ditolak).
9. **Promo + laporan** — di dashboard, bagian **Promo yang Diusulkan**
   menampilkan usulan diskon 20% (stok masih tinggi). Tekan **Setujui** —
   toko langsung menampilkan badge "Promo 20%" + harga diskon. Bagian
   **Laporan Hari Ini** menampilkan pemasukan dan kue terlaris hari ini,
   dan **Saran Agen** menampilkan saran produksi besok per kue.

## API (ringkas)

| Metode | Rute | Keterangan |
|---|---|---|
| POST | `/api/order` | Buat pesanan `{nama, items:[{id, qty}], catatan, method, senderName, waNumber, fulfil?, voucherCode?, delivery?}`. Nama wajib isi (kosong → 400). **Data konfirmasi pembayaran wajib:** `senderName` kosong → 400 "Isi dulu nama pengirim"; `waNumber` tidak valid → 400 "Nomor WhatsApp tidak valid" (hanya angka, diawali 08 atau 62, 10–14 digit; spasi/dash dihapus dulu). Keduanya disimpan di pesanan dan tampil di dashboard (nomor WA sebagai tautan `wa.me`). Total dihitung server. Semua pesanan baru → `perlu-persetujuan` (menunggu pemilik menekan Setujui/Tolak di dashboard; tidak ada yang otomatis diterima, berapa pun totalnya). Jumlah yang dipesan divalidasi terhadap stok — kalau melebihi stok → 400 `"Stok <nama> tidak cukup (tersisa X)"` dan stok tidak berubah. Field opsional `proof` = data URL foto bukti (JPG/PNG/WebP, maks 5 MB) — disimpan di `data/proofs/`, URL-nya ikut di `GET /api/orders` sebagai `proofUrl`. Kalau ada promo aktif, harga item yang cocok didiskon dan pesanan mencatat `promoApplied` (+ `priceBefore` per item). Kalau ada foto bukti, pesanan mencatat `proofCheck` (lihat "Fitur baru" di bawah). **Field baru:** `fulfil` = `'today'` (default) atau `'tomorrow'` (pre-order besok, tanggal Asia/Jakarta); `voucherCode` = kode voucher (divalidasi server → 400 kalau tidak berlaku; diskon = % dari subtotal); `delivery` = `{method: 'ambil'|'antar', zoneId}` (antar wajib zona yang sudah dibuat; ongkir diambil dari data zona server, bukan dari client). Total akhir = subtotal − diskon voucher + ongkir. |
| GET | `/api/order/:id` | Lacak satu pesanan berdasarkan kode `NIA-...` (id, nama, items, subtotal, total, status, createdAt, proofUrl, senderName, waNumber, promoApplied, proofCheck, fulfil/fulfilDate/fulfilLabel, voucher, delivery, reviewed). Kode tidak ada → 404 `"Kode tidak ditemukan, periksa lagi."` |
| GET | `/api/orders` | Daftar pesanan, terbaru dulu. Tiap pesanan memuat `proofUrl` (atau `null` kalau tanpa bukti). |
| GET | `/proofs/<nama-file>` | Foto bukti transfer pesanan (mis. `NIA-XXXX-123.jpg`). |
| GET | `/api/stock` | Stok per kue (seed 20 box). |
| POST | `/api/restock` | Tambah stok: `{id, qty}` (qty 1–100) atau `{all: true}` untuk mengembalikan SEMUA kue ke 20 box. Kembalikan `{ok, stock}`. |
| GET | `/api/suggestions` | Saran agen (Gemini kalau ada kunci, kalau tidak logika aturan). Selalu memuat `perItem`: saran produksi besok per kue (lihat "Fitur baru"). |
| GET | `/api/report` | Laporan hari ini (tanggal Asia/Jakarta): total pesanan, rincian status, pemasukan diterima + menunggu, kue terlaris, sisa stok. |
| GET | `/api/promos` | Daftar promo (terbaru dulu) + `active`. Kalau belum ada yang diusulkan/aktif dan ada kue dengan stok ≥ 10, agen otomatis mengusulkan satu promo baru. |
| POST | `/api/promos/:id/approve` | Setujui usulan promo → `aktif` (promo aktif lain dihentikan dulu — maksimal satu aktif). |
| POST | `/api/promos/:id/reject` | Tolak usulan promo → `ditolak`. |
| POST | `/api/promos/:id/stop` | Hentikan promo aktif → `berhenti`. |
| POST | `/api/approve/:id` | `{approve: true/false}` untuk pesanan `perlu-persetujuan`. Tolak = stok dikembalikan. |
| GET | `/api/alerts` | Peringatan stok: item dengan stok ≤ 5 ("Menipis") dan 0 ("Habis"). |
| POST | `/api/vouchers` | Buat voucher `{code, discountPct 5–50, maxUses, expiresAt?}`. Kode 3–20 huruf/angka, unik. |
| GET | `/api/vouchers` | Daftar voucher (terbaru dulu). |
| POST | `/api/vouchers/check` | Cek kode voucher `{code}` → `{valid, discountPct}` atau `{valid:false, reason}`. Tidak mengurangi pemakaian. |
| POST | `/api/vouchers/reward` | Buat voucher reward 20% sekali pakai untuk pelanggan setia `{waNumber}` (total ≥ 5 box). Kode dibuat otomatis. |
| POST | `/api/vouchers/:code/toggle` | Aktif/nonaktifkan voucher. |
| GET | `/api/customers` | Pelanggan per nomor WA: total box, total belanja, jumlah pesanan, order terakhir, `eligibleReward` (≥ 5 box). |
| GET | `/api/customers/inactive?days=7` | Pelanggan yang order terakhirnya ≥ N hari lalu (default 7): nama, WA, tanggal terakhir, sudah berapa hari, total box. |
| POST | `/api/review` | Ulasan `{orderId, rating 1–5, comment maks 200}`. Satu ulasan per pesanan (kedua → 409). |
| GET | `/api/reviews` | Ulasan yang tampil + rata-rata + jumlah. `?all=1` = semua termasuk yang disembunyikan (dashboard). |
| POST | `/api/reviews/:id/toggle` | Sembunyikan/tampilkan ulasan. |
| GET | `/api/related?item=<id>` | "Sering dibeli bersama": kue yang paling sering satu pesanan dengan `<id>` + jumlahnya. Kosong kalau belum ada riwayat. |
| GET | `/api/zones` | Daftar zona antar (awal: kosong — hanya Ambil Sendiri). |
| POST | `/api/zones` | Tambah zona `{name, fee}`. |
| POST | `/api/zones/:id` | Ubah zona `{name, fee}`. |
| POST | `/api/zones/:id/delete` | Hapus zona. |
| POST | `/api/orders/:id/status` | Ubah status pesanan `{status}` (lihat "Fitur baru" no. 15). Status tidak dikenal → 400; pesanan ditolak → 400; perlu-persetujuan ke tahap → 400. |
| POST | `/api/agent/chat` | `{message}` — tanya-jawab soal toko. |
| GET | `/api/status` | `{ai: 'gemini'|'simulasi', jumlahOrder, ...}` |
| POST | `/api/reset` | Kembalikan demo ke kondisi awal (stok 20, pesanan + promo + voucher + ulasan + zona dihapus, foto bukti dihapus, langganan + status push ikut dihapus). Foto kue, pengaturan toko, kunci push, kunci Gemini, dan Hitung Harga tetap. |
| POST | `/api/restore` | Pulihkan data dari JSON backup (`{exportedAt, ...field data...}`) — validasi dulu, format salah → 400. Kembalikan ringkasan `{restored, skipped}`. Secret (kunci Gemini, private key VAPID, token sesi dashboard) tidak ikut dipulihkan. |

## Fitur baru

### 1. Lacak Pesanan (pelanggan)
Setelah pelanggan menekan "Saya Sudah Transfer", hook agen menangkap kode
pesanan (`NIA-...`) dari respons server dan menampilkannya di tampilan bukti,
menyimpannya di HP (`localStorage`), dan menuliskannya di pesan WhatsApp
("Kode pesanan: NIA-..."). Bagian **Lacak Pesanan** di toko: masukkan kode →
status tampil dengan bahasa sederhana (Diterima / Menunggu persetujuan /
Ditolak) + isi pesanan + total. Kode salah → "Kode tidak ditemukan, periksa
lagi". Tanpa server demo, bagian ini menjelaskan dengan jujur bahwa
pelacakan butuh server demo.

### 2. Saran produksi besok per kue
`GET /api/suggestions` mengembalikan `perItem` untuk tiap kue: laku hari ini,
stok sekarang, dan saran buat besok. Aturannya sederhana dan deterministik:
**laku hari ini N box (N > 0) → saran N+2 box (maks 30); laku 0 dan stok
≤ 5 box → saran 5 box; laku 0 dan stok aman → saran 0.** Pesanan yang
ditolak tidak dihitung sebagai laku. "Hari ini" = tanggal Asia/Jakarta.
Dashboard menampilkan daftar ini di bagian Saran Agen.

### 3. Laporan harian otomatis
`GET /api/report` menghitung dari pesanan hari ini (tanggal Asia/Jakarta):
jumlah pesanan, rincian Diterima/Menunggu/Ditolak, pemasukan dari pesanan
yang sudah disetujui (status diterima/diproses/packing/siap-diambil/
siap-diantar — begitu pesanan pindah tahap, nilainya tetap dihitung)
dan yang menunggu (terpisah), kue terlaris berdasarkan qty, dan
sisa stok per item. Dashboard menampilkan semuanya di bagian
**Laporan Hari Ini**. Aturan yang sama dipakai `GET /api/status`
(`pendapatan`), Ringkasan Harian, dan Rekap Mingguan; pesanan yang
menunggu persetujuan dan yang ditolak tidak dihitung sebagai pemasukan.

### 4. Promo otomatis yang minta persetujuan
Aturan usulan: kalau belum ada promo yang diusulkan/aktif, agen mengusulkan
**diskon 20%** untuk kue dengan stok terbanyak, selama stoknya **≥ 10 box**.
Kue yang baru ditolak tidak diusulkan lagi selama stoknya tidak bertambah.
Maksimal **satu promo aktif** — menyetujui usulan baru menghentikan promo
aktif yang lama. Dashboard: bagian **Promo yang Diusulkan** dengan tombol
Setujui/Tolak, dan tombol Hentikan untuk promo aktif. Saat promo aktif, toko
menampilkan badge "Promo 20%" + harga coret + harga diskon di kartu kue,
total keranjang dan pesan WhatsApp memakai harga diskon, dan `/api/order`
menghitung total dengan harga diskon serta mencatat `promoApplied`.

### 5. Pemeriksaan foto bukti oleh AI (Gemini vision)
Saat pesanan dengan foto bukti dibuat, server memeriksa gambar itu dengan
**Gemini vision (model gemini-3.8-flash, konstanta `GEMINI_MODEL` di server.js)**: gambar dikirim sebagai `inlineData`
base64 + pertanyaan "apakah ini terlihat seperti bukti transfer? Jawab BUKTI
atau BUKAN". Hasilnya disimpan di pesanan sebagai `proofCheck`
(`kemungkinan-bukti` / `bukan-bukti` / `tidak-dicek` + catatan) dan tampil di
dashboard di samping foto bukti. **Penting:**
- Pemeriksaan jalan **asinkron setelah respons 201 dikirim** (fire-and-forget,
  timeout 10 detik) — pembuatan pesanan tidak pernah menunggu pemeriksaan.
- **Tanpa `GEMINI_API_KEY`**: `proofCheck` = `tidak-dicek` dengan catatan
  jujur "Simulasi — butuh API key Gemini". Server **tidak pernah berpura-pura**
  sudah memeriksa.
- Key tidak valid / timeout / jawaban tidak jelas → `tidak-dicek` dengan
  catatan gagal — tanpa crash, tanpa memperlambat order.
- Pemeriksaan vision asli belum pernah dites melawan API Gemini dengan key
  valid (tidak ada key saat pengembangan) — kode panggilannya lengkap, tapi
  nyatakan itu dengan jujur saat demo.

### 8. Pengingat stok menipis
Ambang: stok **≤ 5 box dan > 0 = "Menipis"** (kuning/amber), stok **0 =
"Habis"** (merah). `GET /api/alerts` mengembalikan item yang menipis/habis.
Dashboard punya bagian **Perlu Restok** (stok saat ini + tombol restok +10
per item). Di toko, kartu kue menampilkan badge kecil **"Sisa N"** saat stok
≤ 5; perilaku "Habis" di 0 tidak berubah.

### 9. Pre-order buat besok
Di checkout ada pilihan **"Untuk: Hari ini / Besok"** (tanggal besok dihitung
zona Asia/Jakarta dan ditampilkan di tombolnya). Pesanan menyimpan `fulfil`
(`today`/`tomorrow`) + `fulfilDate` + `fulfilLabel`; dashboard menampilkan
badge **"Besok"** pada pre-order; pesan WhatsApp memuat "Untuk: Hari ini /
Besok (tanggal)". **Aturan: stok dipotong saat pesanan dibuat** (reservasi
sekarang, bukan besok).

### 10. Voucher & pelanggan setia
Dashboard bisa **membuat voucher** (kode huruf besar 3–20 karakter, diskon
5–50%, maks pemakaian, tanggal kedaluwarsa opsional) dan mengaktifkan/
menonaktifkannya; daftar voucher menampilkan sisa pemakaian. **Redeem
Voucher:** di laci keranjang ada kotak **"Punya Kode Voucher?"** (input kode
+ tombol **Redeem**) dan di langkah bayar ada field yang sama berlabel
**Redeem Voucher**. Cek ke server (`POST /api/vouchers/check`, hanya
mengecek — tidak mengurangi pemakaian): kode tidak valid → hint merah
dengan alasan jelas (tidak ditemukan / tidak aktif / habis dipakai /
kedaluwarsa); valid → konfirmasi hijau "Voucher <KODE> aktif — diskon X%"
+ diskon tampil sebagai baris potongan di rincian total keranjang dan
langkah bayar, dengan tombol **✕ Batalkan** untuk melepas voucher.
Voucher yang di-redeem tersimpan di HP (`localStorage`, seperti keranjang)
sampai checkout selesai (pesanan dibuat) atau dibatalkan, dan ikut
terkirim sebagai `voucherCode`. Pesan WhatsApp + pesanan mencatat kode +
besar diskon. Server memvalidasi saat order dibuat
(voucher ada, aktif, sisa pemakaian ada, belum kedaluwarsa → 400 kalau tidak
valid). **Pemakaian berkurang saat pesanan dibuat** (dipesan = diterima
sistem) supaya satu voucher tidak dipakai melebihi maks pemakaian oleh
pesanan yang menunggu persetujuan; **kalau pesanan ditolak pemilik,
pemakaian dikembalikan**. **Loyalitas:** `GET /api/customers` mengelompokkan
pesanan per nomor WA (total box + total belanja). Pelanggan dengan total
**≥ 5 box** ditandai **"Berhak reward"** di dashboard, dengan tombol sekali
klik **"Buat voucher 20% untuk pelanggan ini"** (kode dibuat otomatis,
sekali pakai).

### 11. Ulasan & rating pelanggan
Setelah pesanan berstatus **diterima**, pelanggan bisa memberi rating **1–5
bintang + komentar (maks 200 karakter)** lewat form di bagian Lacak Pesanan
— **satu ulasan per pesanan** (kedua → 409). `POST /api/review {orderId,
rating, comment}`; `GET /api/reviews` mengembalikan rata-rata + jumlah +
ulasan yang tampil. Toko punya bagian **Kata Pelanggan** (rating rata-rata +
jumlah ulasan + maksimal 3 ulasan terbaru/terbaik — rating tertinggi lalu
terbaru). Dashboard punya daftar ulasan + tombol sembunyikan/tampilkan.

### 12. Rekomendasi "sering dibeli bersama" (BUKAN best seller)
Best seller = kue paling laku (sudah ada di Laporan Hari Ini). Fitur ini
berbasis **kombinasi**: `GET /api/related?item=<id>` menghitung
co-occurrence dari riwayat pesanan — item apa yang paling sering muncul
**dalam pesanan yang sama** dengan `<id>`, beserta jumlahnya (minimal 1
pesanan bersama). Di toko, kalau keranjang berisi ≥ 1 item, tampil strip
**"Sering dibeli bersama"** dengan item terkait teratas + tombol **Tambah**
sekali tekan. **Kalau belum ada riwayat pesanan, strip disembunyikan**
(jujur, tanpa data palsu) — fitur ini butuh data pesanan dulu baru muncul.

### 13. Pengingat pelanggan lama
`GET /api/customers/inactive?days=7` mengembalikan pelanggan (per nomor WA)
yang pesanan terakhirnya **≥ 7 hari lalu**: nama, WA, tanggal order terakhir,
sudah berapa hari, total box. Dashboard punya bagian **Pelanggan Lama — 7+
Hari Tidak Order** dengan tombol **Kirim Promo** per pelanggan → membuka
tautan `wa.me` dengan teks promo yang sudah diisi (pemilik mengirim manual;
**TIDAK ada pengiriman otomatis**). Pelanggan tanpa nomor WA dilewati.

### 14. Ongkir & antar dalam kota
Tabel zona di dashboard (tambah/ubah/hapus `{nama area, ongkir}`). **Isi
awal: KOSONG — hanya "Ambil Sendiri — Rp0".** Pemilik mengisi sendiri area +
ongkirnya di dashboard; **JANGAN mengarang tarif antar**. Di checkout:
pilihan **"Ambil Sendiri (Gratis)"** atau **"Diantar — <area> (+RpX)"**
(pilihan antar hanya muncul kalau sudah ada zona yang dibuat); ongkir
ditambah ke total; pesan WhatsApp + pesanan mencatat metode, area, ongkir.
Kalau belum ada zona, checkout hanya menawarkan ambil sendiri. Ongkir
selalu diambil dari data zona server — nilai dari client diabaikan.

### 15. Status pesanan dikontrol pemilik (Lacak Pesanan)
Sebelumnya Lacak Pesanan hanya menampilkan Diterima / Menunggu persetujuan /
Ditolak. Sekarang pemilik mengontrol sendiri tahapannya. Status baru:
**diproses** (Pesanan sedang diproses), **packing** (Pesanan dalam packing),
**siap-diambil** (Pesanan siap diambil), **siap-diantar** (Pesanan siap
diantar). Dashboard: setiap kartu pesanan (kecuali yang perlu-persetujuan
dan yang ditolak) mendapat **5 tombol tahap** — Diterima, Diproses, Packing,
Siap Diambil, Siap Diantar — dengan tahap aktif ditandai; pemilik bebas
menekan tahap mana pun (**tidak dipaksa berurutan**; salah tekan bisa
diperbaiki dengan menekan tahap yang benar). Tombol **Setujui/Tolak** untuk
pesanan perlu-persetujuan tetap seperti sekarang. Endpoint:
`POST /api/orders/:id/status {status}` — validasi nilai status hanya yang
diizinkan (perlu-persetujuan, ditolak, diterima, diproses, packing,
siap-diambil, siap-diantar), selain itu **400**; pesanan tidak ada → 404.
**Aturan:** pesanan yang **ditolak tidak bisa diubah lagi** (400); pesanan
**perlu-persetujuan harus disetujui dulu** (lewat Setujui/Tolak atau
endpoint ini dengan status `diterima`) sebelum masuk tahap diproses.
Menolak lewat endpoint ini mengembalikan stok + pemakaian voucher, sama
seperti tombol Tolak. Lacak Pesanan menampilkan **label tahap yang ramah +
indikator langkah** (Diterima → Diproses → Packing → Siap Diambil / Siap
Diantar); tahap akhir mengikuti status pesanan (siap-diambil atau
siap-diantar) atau cara pengiriman kalau status masih di tahap awal
(antar → Siap Diantar, ambil → Siap Diambil). Pesan WhatsApp tidak berubah,
kecuali status baru ikut tampil di dashboard.

### 6. Notifikasi pesanan baru di dashboard
Dashboard memeriksa pesanan setiap **15 detik** (sudah ada lewat
`refreshAll`). Pesanan yang muncul setelah halaman dimuat memunculkan badge
**"Pesanan baru! (N)"** di atas daftar pesanan + beep pendek (WebAudio, nada
880 Hz, dua kali). Badge hilang saat diklik atau saat tombol **Muat Ulang
Data** ditekan. **Batasan browser:** beep hanya berbunyi setelah pemilik
berinteraksi dengan halaman (klik/ketik) — sebelum itu browser memblokir
AudioContext. Badge tetap tampil walau beep belum bisa bunyi.

### 7. Data konfirmasi pembayaran (dari foto referensi, gaya toko tetap)
Langkah pembayaran sekarang menampilkan **nama merchant "Kedai Kue Nia" +
"NMID: ID1025371443462"** di bawah gambar QRIS (data toko kita — BUKAN
NMID dari foto referensi), tombol **"Simpan Gambar QRIS"** (tautan `<a>`
asli ke `images/qris.jpg` + atribut `download`, supaya tetap jalan di
webview HP), dan dua field wajib baru sebelum "Saya Sudah Transfer":
**Atas Nama Pengirim (Sesuai Akun Bank/E-Wallet)** dan **Nomor WhatsApp**.
Nama pengirim diisi awal dari nama pelanggan (masih bisa diubah).
Validasi mengikuti pola nama yang sudah ada (goyang + bingkai merah +
hint): pengirim kosong tidak bisa lanjut; nomor WA harus hanya angka
(spasi/dash dihapus dulu), diawali 08 atau 62, panjang 10–14 digit.
Keduanya masuk ke teks pesan WhatsApp dan ke `POST /api/order`
(`senderName`, `waNumber`); server memvalidasi lagi (kosong/tidak valid
→ 400) dan menyimpannya di pesanan; dashboard menampilkan nama pengirim
+ nomor WA sebagai tautan `wa.me` yang bisa ditekan pemilik. Konsep,
palet, dan tema gelap foto referensi TIDAK ditiru — hanya fitur yang
belum ada yang ditambahkan, dengan gaya website sekarang.

### 16. Tampilan rapi (UI cleanup)
Bukan redesign — konsep dan palet tetap seperti sekarang; yang diubah hanya
kerapian. **Toko:** isi laci keranjang + langkah bayar dikelompokkan ke
bagian-bagian berjudul kecil yang seragam (Pesanan, Kode Voucher, Rincian,
Nama & Catatan, Untuk, Pengiriman, Cara Bayar, Data Konfirmasi, Bukti
Transfer) dengan jarak yang sama dan pemisah garis halus; voucher dibuat
ringkas (satu baris input + tombol Redeem + status satu baris); tombol
"Saya Sudah Transfer" tetap satu-satunya aksi besar di bawah. Perbaikan
kecil: aturan lama `.drawer-foot .btn { margin-top: 10px }` memberi margin
atas ke SEMUA tombol di footer — termasuk tombol Redeem di dalam baris
voucher — sehingga tombolnya miring terhadap kolom input; aturan itu
dihapus, jarak tombol kini diatur per bagian. **Dashboard:** urutan bagian
diubah jadi Pesanan Terbaru → Perlu Restok → Laporan Hari Ini → Promo →
Voucher → Pelanggan Setia → Pelanggan Lama → Ulasan → Zona Antar → Stok
Kue → Saran Agen → Tanya Agen; setiap judul bagian memakai garis bawah
yang sama; kartu pesanan mendapat label kecil "Tahap pesanan:" di atas
5 tombol tahapnya. **Perbaikan zona:** toko kini mengambil ulang daftar
zona antar setiap kali keranjang dibuka (`fetchZones()` di `openDrawer`),
jadi zona yang baru ditambah pemilik di dashboard langsung membuat tombol
"Diantar" bisa ditekan — tanpa perlu refresh halaman (sebelumnya zona
hanya diambil sekali saat halaman dimuat).

### 17. Laci keranjang bisa di-scroll di HP
Bug (laporan user 2026-11-29 07:14): isi laci "Keranjang Belanja" tidak bisa
digulir di HP — footer (voucher, rincian, nama, tombol "Lanjut ke
Pembayaran") meluber ke bawah layar tanpa area scroll. Penyebab: `#cartView`
tidak punya `overflow` (hanya `flex: 1`), sementara `.cart-items` menjadi
scroller bersarang yang mengecil sampai 0 saat footer terlalu tinggi, jadi
seluruh isi laci terdorong keluar layar. Perbaikan: `#cartView` kini SATU
area scroll untuk seluruh isi laci (`flex: 1; min-height: 0; overflow-y:
auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain`),
`.cart-items` dibuat mengalir biasa (`flex: none; overflow-y: visible`),
dan `#payView`/`#proofView` ikut diberi `min-height: 0` + touch scrolling.
Header laci tetap di atas; semua isi termasuk tombol bisa dicapai dengan
satu jari. Tidak ada penguncian scroll body saat laci terbuka, jadi tidak
ada konflik. Verifikasi scroll sentuhan sungguhan tetap di HP (jsdom tidak
bisa menguji sentuhan).

### 18. Voucher ganda di langkah bayar dihapus (2026-11-29)
Bagian "Kode Voucher" (input + tombol Redeem + status "Voucher dipakai")
di langkah Pembayaran DIHAPUS karena voucher sudah bisa di-redeem di awal,
di laci keranjang — satu tempat saja supaya tidak membingungkan. Yang tetap
ada: redeem voucher di laci keranjang (satu-satunya tempat memasukkan kode),
baris "Diskon voucher (KODE) −RpX" di Rincian langkah bayar (tampilan
diskon, bukan input), potongan tetap masuk total akhir, pesanan, pesan WA,
dan dashboard. Perbaikan sampingan yang ketemu saat tes: pesan error kode
tidak valid tadinya langsung hilang lagi karena `renderPay()` memanggil
`syncVoucherUI()` yang menyembunyikannya — sekarang pesan dipasang setelah
render, jadi tetap terlihat. Aturan `.field-ok-msg` di CSS yang sudah tidak
terpakai ikut dihapus.

### 19. Notifikasi pesanan ke HP & laptop (Web Push, 2026-11-29)
Tiap ada pesanan baru, HP/laptop pemilik berbunyi + bergetar walau dashboard
tidak dibuka. Tanpa aplikasi tambahan dan tanpa npm package: kunci VAPID
P-256 dibuat server lewat `node:crypto` dan disimpan di `DATA_DIR/vapid.json`
(bisa di-override env `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`); Service
Worker `nia-cake/sw.js` (file terpisah di root situs, disajikan di `/sw.js`)
menampilkan notifikasi dan membuka dashboard saat diklik. Endpoint:
`GET /api/push/public-key`, `POST /api/push/subscribe`, `POST /api/push/test`,
`GET /api/push/status`; langganan di `DATA_DIR/push-subscriptions.json`.
Dashboard → Pengaturan: "Aktifkan Notifikasi Pesanan" (minta izin +
registrasi SW + subscribe) dan "Kirim Notifikasi Tes". Tiap `POST /api/order`
sukses mengirim push ke semua langganan (fire-and-forget, tidak menghambat
respons order); endpoint yang balas 410/404 langganannya dihapus. Batasan
jujur: perangkat harus nyala + online saat notifikasi dikirim; iPhone butuh
iOS 16.4+ dan situs ditambahkan ke Home Screen dulu; situs statis (GitHub
Pages) tidak bisa push — fitur ini hanya jalan di server ini. Pengiriman ke
HP sungguhan hanya bisa dites pemilik lewat tombol Tes setelah deploy.

### 20. Ubah harga kue dari dashboard (2026-11-29)
Harga disimpan server di `DATA_DIR/prices.json` (seed = harga sekarang:
risol 5000, onde 10000, nona 5000, klepon 5000, lapis 4000, dadar 5000).
Dashboard → Stok → "Harga Kue": input per kue + tombol Simpan. Endpoint
`GET /api/prices` (publik, dibaca toko) dan `POST /api/prices` (validasi
angka > 0). Toko mengambil harga terbaru saat load dan menimpa harga tampil
+ keranjang/total; kalau fetch gagal (situs statis) harga hardcoded tetap
dipakai. Server menghitung total order selalu dari `prices.json`, bukan
harga hardcoded lama. Harga hanya berubah lewat aksi pemilik di dashboard.

### 21. Hitung Harga — HPP + harga saran per segmen (2026-11-30)
Dashboard → TOKO → "Hitung Harga". Pemilik memasukkan modal bahan per kue
(nama bahan, jumlah pakai, satuan, harga beli + jumlah satuan yang dibeli
dengan harga itu) + box per adonan + biaya lain per box (gas, kemasan,
listrik). Data tersimpan di `DATA_DIR/costing.json`; `/api/reset` TIDAK
menghapusnya (konfigurasi pemilik, seperti pengaturan toko dan foto kue).
Rumus: biaya bahan per adonan = Σ (jumlah pakai / jumlah satuan harga beli
× harga beli); HPP/box = (biaya bahan per adonan / box per adonan) +
biaya lain per box. Harga saran = HPP × (1 + margin), dibulatkan KE ATAS
ke kelipatan Rp500 — kecuali HPP < Rp2.000, dibulatkan ke Rp100 supaya
ketiga segmen tidak jatuh ke angka yang sama (R2-41); harga mentah sebelum
pembulatan ikut dikembalikan di field `raw`. HPP Rp0 (semua bahan gratis)
→ `suggestions: null` + pesan "isi modal dulu" (R2-32). Remaja 30%, Ibu-ibu 40%, Kantor 55%. "Untung %" =
(harga jual − HPP) / HPP. Endpoint (semua owner-locked, butuh PIN):
`GET /api/costing`, `POST /api/costing`, `GET /api/costing/suggest`.
Tombol "Terapkan harga ini" (dengan konfirmasi) mengubah harga jual lewat
`POST /api/prices` yang sudah ada. Penyimpanan costing dicatat di Jejak
Agen ("Hitung harga disimpan: <kue>, HPP RpX/box").
Batas jujur: TIDAK ADA API harga Google resmi untuk terigu/telur/kelapa —
kolom "Harga pasar (referensi)" diisi manual oleh pemilik dan HANYA
pembanding; perhitungan selalu memakai harga beli yang dimasukkan pemilik.

### 22. Backup & restore (R2-15, 2026-11-30)
`GET /api/backup` (owner-locked, butuh PIN) mengunduh seluruh data toko
sebagai satu JSON: pesanan, stok, promo, voucher, zona, harga, pengaturan,
akun (tanpa passwordHash), sesi member, ulasan, langganan, penukaran poin,
kunjungan, jejak agen, Hitung Harga (`costing.json`), penanda rekap mingguan
(`weekly-summary-sent.json`, format riwayat per minggu), langganan push +
status push, kunci VAPID **publik saja**, dan status kunci Gemini (hanya
`configured`/`source` — nilai kunci tidak pernah ikut).
**Tidak ikut backup:** nilai kunci Gemini, private key VAPID, kata sandi
dashboard, token sesi dashboard (secret), foto kue (`cake-photos/`) dan
foto bukti transfer (`proofs/`) — foto/bukti dipulihkan terpisah dengan
menyalin kembali foldernya ke `DATA_DIR`.
`POST /api/restore` (owner-locked, butuh PIN) menerima JSON backup itu:
body harus objek dengan `exportedAt` + minimal satu field data yang dikenal;
tiap field divalidasi tipenya (daftar/objek) SEBELUM ada file yang ditulis
— format salah → **400** dan tidak ada yang dipulihkan; field tidak dikenal
→ 400. Akun yang mengandung `passwordHash` dibersihkan saat restore.
Field `vapid` / `gemini-key` / `dashboard-sessions` dikenal tapi TIDAK
ditulis kembali (secret tidak dipulihkan dari backup) — kuncinya tetap yang
sudah ada di server. Respons: `{ok, exportedAt, restored: {orders: N, ...},
skipped: [...]}`. Pemulihan dicatat di Jejak Agen.

### 23. Kunci file antar-proses untuk pesanan (R2-16, 2026-11-30)
`POST /api/order` (cek stok → potong → simpan) dan jalur setujui/tolak
(`POST /api/approve/:id`, `POST /api/orders/:id/status`) memakai kunci file
sederhana (`withFileLock`, folder `.order-lock` di `DATA_DIR`, `mkdir`
atomik, tunggu maks 10 detik, lock basi > 30 detik diambil alih) supaya dua
proses yang berbagi `DATA_DIR` yang sama tidak oversell. Ini lock di
filesystem yang sama — tidak berlaku lintas mesin; untuk scale-out
sungguhan, pindah ke SQLite/DB transaksi.

### 23a. JANGAN rename/pindahkan DATA_DIR saat server jalan (BH7-C-03, 2026-11-30)
Server mencatat identitas folder `DATA_DIR` saat boot (device + inode).
Bila folder itu di-rename/diganti saat server jalan, server TIDAK diam-diam
membuat dataset baru yang kosong — semua tulis ditolak (HTTP 500) dan log
menulis peringatan keras `PERINGATAN KERAS (BH7-C-03)`, sampai server
di-restart. Rename saat jalan = split-brain: dataset lama dan dataset baru
jadi dua versi yang divergen dan salah satunya akan hilang dari pandangan
server. Kalau `DATA_DIR` harus dipindah, matikan server dulu, pindahkan,
lalu nyalakan lagi.

### 24. Push: langganan baru aman, 401 dibersihkan, tes paralel (R2-13/14/37)
Pengiriman push kini paralel (`Promise.allSettled`); `POST /api/push/test`
punya timeout total 15 detik. Langganan yang dibuat saat pengiriman berjalan
tidak lagi hilang — penghapusan memakai daftar yang dimuat ulang tepat
sebelum simpan, per-endpoint. Langganan yang dijawab **401 sebanyak 3×
berturut-turut** dihapus otomatis (counter `fail401` per langganan di
`push-subscriptions.json`; kirim berhasil me-reset counter). Bila kunci
VAPID berganti (file korup/hilang → kunci baru dibuat), semua langganan lama
dihapus dan Jejak Agen mencatat "Kunci push berubah — pemilik perlu
mengaktifkan ulang notifikasi". Reset demo kini juga menghapus langganan +
status push (demo bersih total).

## Batasan yang jujur

- Agen menjawab hanya dari data toko (menu, stok, harga, alamat, WA, DANA).
  Jam buka tidak tercantum di data toko, jadi agen menjawab jujur "tidak tertulis".
- WhatsApp tetap lewat tautan `wa.me` seperti situs aslinya (WA Business API
  butuh persetujuan tersendiri); hook agen hanya mencatat salinan pesanan ke server.
- Tautan `wa.me` **tidak bisa melampirkan foto otomatis** — pelanggan tetap
  melampirkan screenshot bukti transfer secara manual di chat WhatsApp.
  Foto yang diunggah di web masuk ke dashboard pemilik sebagai arsip bukti,
  jadi pemilik bisa memeriksa bukti sebelum menyetujui pesanan besar.
- Kalau server demo tidak jalan, halaman toko tetap jalan normal — hook agen
  gagal diam-diam tanpa mengganggu pelanggan.

### 22. Keputusan keamanan & batas (bug hunt ronde 2, 2026-11-30)

- **Bukti transfer wajib (R2-21).** Hook agen batal mengirim pesanan bila
  pelanggan belum mengunggah foto bukti; bukti yang berbeda dihitung
  percobaan berbeda (hash bukti masuk kunci idempotency).
- **Ulasan butuh bukti WA (R2-22).** `POST /api/review` menolak 403 bila
  4 digit terakhir WA pengulas (yang diketik saat melacak) tidak cocok
  dengan WA pesanan; toko mengirimkannya otomatis.
- **Foto harus benar-benar gambar (R2-23).** Foto kue, foto ulasan, dan foto
  bukti dicek magic bytes-nya (JPEG/PNG/WebP asli); file teks yang
  diklaim `.jpg` ditolak 400.
- **Satu bukti = satu pesanan (R2-24).** Hash SHA-256 bukti disimpan di
  pesanan (`proofHash`); bukti yang sama untuk pesanan lain yang belum
  ditolak ditolak 400. Pesanan yang ditolak membebaskan buktinya.
- **Reset TIDAK mengeluarkan pemilik (keputusan eksplisit).** Reset demo
  menghapus data demo (pesanan, foto bukti + foto ulasan, voucher,
  ulasan, akun, langganan, dsb.) tetapi **tidak** menghapus sesi login
  dashboard (`dashboard-sessions.json`), PIN, kunci Gemini, kunci push,
  Hitung Harga, foto kue, dan pengaturan toko — pemilik tetap login
  sesudah reset, seperti halnya kunci-kunci di atas yang memang
  dipertahankan.
- **Pagu restock 200 box/kue.** `POST /api/restock` menolak bila total
  stok kue itu melewati 200 box.
- **Voucher POIN kedaluwarsa 30 hari.** Voucher hasil tukar poin berlaku
  30 hari sejak ditukar (sebelumnya tanpa kedaluwarsa).
- **Rate limit cek voucher.** `POST /api/vouchers/check` dibatasi
  20 cek/menit per IP (hitungan di memori, hilang saat restart);
  selebihnya 429. Pemakaian voucher sendiri tetap dijaga `maxUses`.
- **Rate limit & privasi (ronde 3, R3-02/03/09/10/11/12/16/36/38/40/41/48).**
  Semua hitungan di bawah ini di memori dan **hilang saat restart** —
  ini batas darurat anti-spam/brute-force, bukan penegakan permanen:
  `POST /api/ask` 20/menit per IP; `POST /api/account/register`
  5/jam per IP; `POST /api/account/set-password` 10/jam per IP;
  `POST /api/order` dengan `voucherCode` 20/menit per IP (sama seperti
  cek voucher); `POST /api/visit` 1/menit per IP (kelebihan dijawab 200
  `{skipped:true}`, tidak dicatat); `GET /api/order/:id` — 5x `waLast4`
  salah per IP+kode pesanan → 429 selama 5 menit, dan ID tidak ada
  maupun `waLast4` salah sama-sama dijawab 404 + pesan yang sama
  ("Kode tidak ditemukan atau verifikasi gagal.") supaya bukan oracle.
  `POST /api/order` dibatasi maks 5 pesanan `perlu-persetujuan` per
  nomor WA (lebih dari itu 429 sampai pemilik memutuskan). Bila header
  `Authorization` ADA tapi token member tidak valid/kedaluwarsa,
  `POST /api/order` menjawab 401 (tanpa header = tamu biasa).
  `login-attempts.json` hanya mencatat email yang TERDAFTAR (kunci
  `dashboard` untuk lockout PIN tetap dicatat); entri kedaluwarsa
  dibuang saat mencatat. Ulasan publik (`GET /api/reviews`) dan
  langganan publik (`GET /api/public/subscriptions`) hanya menampilkan
  **nama depan** — tanpa `orderId` dan tanpa nama lengkap. Foto bukti
  transfer (`GET /proofs/:file`) tidak lagi publik: butuh token
  dashboard pemilik (header `Authorization`) atau
  `?waLast4=` = 4 digit terakhir WA pesanan pemilik file. Jejak Agen
  menyensor email menjadi bentuk `c@…`.
  **Sisa risiko jujur (R3-03):** verifikasi klaim-nama (nama pemesan
  harus sama dengan nama akun) tetap dipertahankan, tapi itu pertahanan
  berlapis, bukan penutup total — penyerang yang tahu nama korban
  tetap bisa mengklaim. Penutup total butuh verifikasi kepemilikan WA
  (OTP WA) yang tidak tersedia gratis.
- **Proxy tepercaya & `X-Forwarded-For` (ronde 5, A1 — KRITIS;
  diperketat ronde 6, BH6-A A-2/A-6/A-8).**
  `clientIp()` TIDAK PERNAH mempercayai `X-Forwarded-For` dari klien
  yang tidak dikenal: header itu hanya dibaca bila IP socket pengirim
  ada di daftar proxy tepercaya `TRUSTED_PROXY_IPS` (env, dipisah
  koma, mis. IP egress proxy/Caddy FadeHost di depan Node); bila tidak
  ada di daftar, header diabaikan sepenuhnya dan IP socket yang dipakai
  untuk semua rate limit. Bila proxy tepercaya, `CF-Connecting-IP`
  (yang di-set Cloudflare sendiri) didahulukan bila ada dan berupa IP
  valid; bila tidak ada, dipakai entri TERAKHIR XFF (yang di-append
  proxy itu sendiri) — entri pertama bisa diisi penyerang dan TIDAK
  PERNAH dipakai. Entri terakhir XFF HARUS berupa IP valid
  (kanonikalisasi IPv4/IPv6 — `127.000.0.1`, `0:0:0:0:0:0:0:1`,
  `::ffff:127.0.0.1` semuanya disamakan ke bentuk kanoniknya);
  sampah teks, `IP:port`, CIDR, dan hostname DITOLAK dan server jatuh
  kembali ke IP socket (fail-closed). Default env kosong = XFF tidak
  pernah dipercaya (fail-closed); konsekuensinya, tanpa proxy
  tepercaya yang dikonfigurasi, semua pengunjung berbagi satu bucket
  rate limit per socket IP (limit jadi global — arah aman, bukan arah
  bocor). Isi `TRUSTED_PROXY_IPS` HANYA dengan IP proxy yang Anda
  kendalikan; jangan pernah memasukkan IP publik sembarang atau
  `127.0.0.1` bila server bisa dihubungi langsung — koneksi langsung
  dari localhost bukan proxy.
  **Cara menemukan IP proxy asli saat deploy (BELUM terverifikasi —
  jangan mengarang IP).** (1) Deploy, lalu buka toko dari HP/Internet
  dan lihat log server: tiap baris log kini memuat `sock=<IP>` — IP
  yang berulang di sana adalah IP socket yang dilihat Node, yaitu IP
  proxy (Caddy/Cloudflare egress) di depan Node; itulah nilai yang
  diisi ke `TRUSTED_PROXY_IPS`. Bila `sock=` selalu IP yang
  berbeda-beda, trafik tidak lewat satu proxy tetap — jangan isi
  daftar itu. (2) Server juga mencetak peringatan saat boot bila
  `TRUSTED_PROXY_IPS` kosong, dan mencetak daftarnya bila terisi.
  **Cara cek perilaku append XFF proxy (BELUM terverifikasi).**
  Sesudah `TRUSTED_PROXY_IPS` terisi: dari Internet, kirim request
  dengan `X-Forwarded-For: 1.2.3.4` (IP palsu) ke `/api/vouchers/check`
  25× — bila proxy me-append IP asli, entri terakhir = IP asli Anda
  dan request ke-21 harus 429; bila tetap 200 semua, proxy
  meneruskan XFF tanpa append/overwrite dan `TRUSTED_PROXY_IPS`
  TIDAK BOLEH dipakai dengan XFF (pakai `CF-Connecting-IP` saja, atau
  kosongkan daftar). **Trade-off jujur (A-6):** dalam mode default
  (TRUSTED kosong) di balik proxy, mass-429 tetap mungkin — satu
  pengunjung yang membakar 20 cek voucher/menit mengunci semua
  pengunjung lain selama 60 detik. Itu trade-off konfigurasi, bukan
  bug kode yang tersisa: solusinya hanya mengisi `TRUSTED_PROXY_IPS`
  dengan IP proxy yang terverifikasi seperti di atas.
  **Rate limit & lockout kini file-backed (BH6-A A-3/A-5).**
  `rate-limit-hits.json` (ask/register/set-password/order-voucher/
  visit), `order-lookup-fails.json` (tebakan `waLast4` salah —
  dipakai `GET /api/order/:id`, `POST /api/review`,
  `GET /proofs/` dan `GET /review-photos/`), dan
  `login-attempts.json` (login/setup-PIN) semuanya selamat dari
  restart dan benar lintas proses (load-modify-save di bawah kunci
  file `.counters-lock`). `POST /api/review` yang dulu oracle
  `waLast4` tanpa batas kini terkunci 5× salah → 429 5 menit, sama
  seperti lacak pesanan. Request tidak valid (400) tidak lagi
  membakar kuota — kuota dihitung sesudah body lolos validasi
  (voucher-check, ask, register, set-password). Reset demo
  (`/api/reset`) menghapus semua file counter itu (kondisi awal total).
- **Rekap mingguan anti-flip tengah malam.** `POST /api/weekly-summary/sent`
  memakai `weekKey` yang ditampilkan dashboard saat GET, bukan hasil
  hitung-ulang saat POST.
- **Toko offline tidak lagi diam-diam.** Bila `/api/stock` tidak bisa
  dijangkau, toko menampilkan spanduk peringatan (stok tidak bisa dicek,
  pesanan mungkin tidak tercatat) — pesanan tetap bisa dikirim lewat WA.
- **Pesanan lama tanpa `totalQty`.** Jumlah box diturunkan dari `items`
  saat dibaca, supaya totalBox/poin pesanan lama tidak jadi 0.
- **Temuan lintas proses (bug hunt ronde 2, butuh kunci file — lihat
  R2-16).** Tiga hal TERBUKTI saat dua proses berbagi satu DATA_DIR:
  (1) SIGKILL di tengah burst order bisa menghilangkan 1 box stok
  (stok tersimpan, pesanan belum — 1 dari 8 ronde fault injection);
  urutan tulis saat ini (stok dulu, baru pesanan) dipertahankan karena
  gagalnya lebih aman (kehilangan stok diam-diam, bukan oversell);
  (5) simpan `proofCheck` oleh Gemini vision bisa menimpa 2 pesanan
  proses lain yang 201-nya sudah terkirim (1 dari 5 ronde);
  (11) tukar poin yang sama bisa sukses 2× dari saldo 10 poin
  (1 dari 3 ronde). Ketiganya butuh satu mekanisme kunci file yang
  sama — jangan diperbaiki per-endpoint secara terpisah.
  Sebaliknya, anomali Burst.3 TIDAK terulang (5/5 ronde konsisten)
  dan race satu proses tetap terbukti aman.
