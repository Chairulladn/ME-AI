# 🤖 ME-BOT

**Bot WhatsApp berbasis Node.js & Baileys** dengan asisten AI (chat & analisis gambar), voice note & TTS bahasa Indonesia, pembuat stiker otomatis, serta moderasi grup anti-link & anti-virtex.

> **Catatan:** Identitas bot, menu, jawaban AI, pelafalan suara, dan nama proses PM2 menggunakan **ME-BOT**.

---

## ✨ Fitur Utama

- **💬 Chat & Analisis Gambar AI**
  - Di **chat pribadi**, pesan biasa langsung dijawab AI dengan konteks hingga **20 pesan** (didukung mode sekretaris saat owner sibuk).
  - Di **grup**, AI merespons perintah `.ai` secara *stateless* (tanpa menyimpan riwayat grup).
  - Mendukung analisis gambar melalui **OpenRouter** dan chat teks melalui **Groq**.
- **🎙️ Voice Note & TTS Bahasa Indonesia**
  - Kirim voice note → ditranskripsi ke teks bahasa Indonesia → dijawab AI → dibalas balik dalam bentuk audio (**msedge-tts**).
  - Ubah teks menjadi voice note secara langsung dengan `.suara`.
- **🎨 Pembuat Stiker**
  - Stiker teks animasi (`.sticker teks` dengan pilihan warna), stiker gambar (`.stickerimage`), dan stiker video 5 detik pertama (`.stickervid`).
- **🛡️ Moderasi Grup & Sambutan**
  - **Anti-Link** otomatis aktif (`warn` mode: hapus link + kick pada pelanggaran ke-3), dilengkapi whitelist domain per grup.
  - **Anti-Virtex** (opt-in untuk admin) untuk mendeteksi pesan panjang atau karakter Unicode berbahaya.
  - **Sambutan Anggota Baru** otomatis (`.welcome on/off`).
- **👑 Kontrol Owner & Keamanan**
  - Perintah khusus owner (`.stats`, `.resetdb`, `.off`, `.restart`) dan pembatasan laju (*rate limiter*) agar API & CPU tetap stabil.

---

## 📑 Daftar Isi

- [Persiapan & Instalasi](#-persiapan--instalasi)
- [Daftar Perintah](#-daftar-perintah)
- [Moderasi Grup](#-moderasi-grup)
- [Menjalankan dengan PM2](#-menjalankan-dengan-pm2)
- [Struktur Proyek](#-struktur-proyek)
- [Detail Teknis & Kebijakan](#-detail-teknis--kebijakan)

---

## 🚀 Persiapan & Instalasi

### Prasyarat
- **Node.js 22.13+** dan `npm`
- **Groq API Key** (untuk chat AI & transkripsi suara)
- **OpenRouter API Key** (untuk analisis gambar)
- Akun WhatsApp untuk pairing QR

> FFmpeg sudah disediakan melalui `ffmpeg-static` dan TTS menggunakan `msedge-tts` langsung dari Node.js (tidak memerlukan Python).

### Langkah Instalasi

1. **Install dependensi:**
   ```sh
   npm ci
   ```

2. **Konfigurasi environment:**
   Salin `.env.example` menjadi `.env`, lalu isi variabel wajib:
   - `OWNER`: nomor internasional tanpa `+` (atau JID LID lengkap seperti `142339578306678@lid`; pisahkan dengan koma jika lebih dari satu).
   - `GROQ_API_KEY`: API key dari Groq.
   - `OPENROUTER_API_KEY`: API key dari OpenRouter.

   > ⚠️ **Penting:** Jangan pernah membagikan file `.env` atau folder `session/`.

3. **Verifikasi & Jalankan:**
   ```sh
   npm run doctor   # Cek konfigurasi & dependensi lokal
   npm run check    # Cek sintaks dan import
   npm test         # Jalankan test regresi
   npm start        # Jalankan bot & scan QR WhatsApp
   ```

---

## 📋 Daftar Perintah

### Chat Pribadi & Umum
| Perintah | Kegunaan |
| :--- | :--- |
| `/menu` | Menampilkan daftar perintah |
| `.ai <pertanyaan>` | Chat AI (konteks 20 pesan di chat pribadi; *stateless* di grup) |
| `.ai <pertanyaan>` *(caption/reply gambar)* | Analisis gambar dengan AI |
| *(Kirim Voice Note)* | Transkripsi otomatis, dijawab AI, dan dibalas dengan audio |
| `.suara <teks>` | Mengubah teks menjadi voice note (maks. 500 karakter) |
| `.stickers` | Panduan perintah stiker |
| `.sticker <teks>` | Membuat stiker teks animasi (maks. 200 karakter) |
| `.sticker <teks> -r` | Stiker teks berwarna (`-r`, `-b`, `-g`, `-y`, `-p`, `-v`, `-o`) |
| `.stickerimage` *(caption/reply gambar)* | Membuat stiker dari gambar |
| `.stickervid` *(caption/reply video)* | Membuat stiker dari 5 detik pertama video |
| `.problem` | Kontak bantuan |

### Khusus Owner
| Perintah | Kegunaan |
| :--- | :--- |
| `.stats` | Melihat statistik penggunaan bot |
| `.resetdb` | Menghapus data pengguna & riwayat chat pribadi (aturan grup tetap aman) |
| `.off` / `.restart` | Mematikan atau me-restart proses PM2 |

---

## 🛡️ Moderasi Grup

Tambahkan bot ke dalam grup lalu jadikan **Admin Grup**. Secara bawaan, **Anti-Link** langsung aktif dalam mode `warn` (whitelist kosong), sedangkan **Anti-Virtex** nonaktif hingga diaktifkan admin.

### Perintah Admin Grup
| Perintah | Kegunaan |
| :--- | :--- |
| `.antilink` | Bantuan & panduan anti-link |
| `.antilink status` | Cek status aturan & izin admin bot |
| `.antilink on` / `off` | Aktifkan atau nonaktifkan anti-link di grup |
| `.antilink warn all` | Hapus link + peringatan (kick di pelanggaran ke-3) |
| `.antilink kick all` | Hapus link + langsung kick |
| `.antilink delete all` | Hapus link saja tanpa menambah hitungan peringatan |
| `.antilink allow add <domain>` | Izinkan domain persis (contoh: `example.com`) |
| `.antilink allow remove <domain>` | Hapus domain dari whitelist |
| `.antilink allow list` | Lihat daftar domain whitelist |
| `.antilink reset @anggota` | Reset jumlah pelanggaran anggota |
| `.antivirtex kick` / `delete` | Aktifkan anti-virtex dengan mode kick langsung atau hapus saja |
| `.antivirtex on` / `off` / `status` | Kontrol aktif/nonaktif dan cek status anti-virtex |
| `.welcome on` / `off` / `status` | Kontrol sambutan anggota baru |
| `.group on` / `off` | Aktifkan atau nonaktifkan fitur & moderasi di grup |

---

## ⚙️ Menjalankan dengan PM2

Jika ingin bot berjalan terus-menerus di latar belakang menggunakan [PM2](https://pm2.keymetrics.io/):

```sh
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 logs ME-BOT
```

> Jika sebelumnya memakai nama proses lama, jalankan `pm2 stop ME-AI` terlebih dahulu. Pastikan hanya **satu instance** yang berjalan untuk satu `session/` dan `database.json` yang sama.

---

## 📁 Struktur Proyek

```text
src/
├── app/                     # Entry router & startup aplikasi
├── config/                  # Batas ukuran/kuota & path penyimpanan
├── features/
│   ├── group/               # Fitur grup, welcome, & aturan moderasi
│   └── private/             # Chat pribadi, mode sekretaris, voice, & perintah owner
├── infrastructure/whatsapp/ # Koneksi Baileys & pairing QR
├── services/
│   ├── ai/                  # Client Groq/OpenRouter & kualitas respons
│   ├── audio/               # Transkripsi (STT), speech formatting, & TTS
│   ├── media/               # Pengunduhan & validasi media
│   └── stickers/            # Generator stiker teks, gambar, & video
├── storage/                 # Penyimpanan database.json
└── shared/                  # Antrean, rate limiter, pesan, & utilitas waktu
```

Dokumentasi lanjutan:
- [Peta File & Panduan Mencari Masalah](docs/PROJECT_STRUCTURE.md)
- [Panduan Menjalankan di Android](docs/ANDROID.md)

---

## 🔧 Detail Teknis & Kebijakan

<details>
<summary><strong>1. Chat Pribadi Otomatis & Gaya Bahasa AI</strong></summary>

- Di awal chat pribadi, bot menyapa sekali per pengguna (`ketik /menu untuk lihat semua command` lalu `hai gw bot pribadi ada yang bisa dibantu?`). Penanda sapaan tersimpan setelah restart.
- Auto-reply AI di chat pribadi berhenti sementara saat owner sedang online atau aktif dalam 1 menit terakhir (perintah eksplisit tetap berjalan).
- Gaya jawaban AI dibuat santai seperti ngobrol dengan teman (menggunakan `gw`/`lu` secara natural, ringkas, dan tanpa emoji kecuali diminta).

</details>

<details>
<summary><strong>2. Batasan Sistem & Antrean</strong></summary>

- **Rate limit:** 6 permintaan berat/menit per pengguna non-owner (dan 20 permintaan total/menit per grup).
- **Ukuran maksimal:** Media 16 MB, gambar 25 juta piksel, pertanyaan AI 4.000 karakter, voice note 120 detik, stiker animasi 1 MB.
- **Antrean:** Fitur AI/stiker memiliki antrean terpisah (maks. 50 pekerjaan), sedangkan moderasi grup berjalan di antrean khusus (maks. 500 pesan) agar tidak terhambat proses AI.
- **Dedup:** Menyimpan hingga 5.000 ID pesan di memori untuk menghindari pemrosesan ganda.

</details>

<details>
<summary><strong>3. Aturan Detail Anti-Link & Anti-Virtex</strong></summary>

- **Whitelist persis:** Mengizinkan `example.com` tidak otomatis mengizinkan `www.example.com` atau subdomain lainnya.
- **Cakupan deteksi:** URL/domain tertulis (termasuk tanpa `http://`), alamat IP, caption media, dan pesan yang diedit. Admin grup dikecualikan dari sanksi.
- **Anti-Virtex:** Mendeteksi teks ≥ 50.000 unit UTF-16, rangkaian 64 karakter kontrol/combining mark, atau ≥ 512 karakter tersebut dengan proporsi ≥ 30%.

</details>

<details>
<summary><strong>4. Kualitas AI, Voice Note (STT/TTS), & Database</strong></summary>

- **Groq & Model:** Menggunakan `temperature: 0.4` dan `max_completion_tokens: 2048`. Pengaturan model dapat diubah di `.env` (`TEXT_MODEL`, `VISION_MODEL`, `STT_MODEL`).
- **Voice Note:** Balasan VN diformat menjadi kalimat lisan tanpa Markdown/URL, singkatan umum (`gw`, `yg`, `gak`) dinormalisasi agar pelafalan natural, lalu digabung menjadi satu audio Ogg/Opus. Jika jawaban > 2.000 karakter atau mengandung kode/tabel/tautan, balasan dikirim sebagai teks.
- **TTS:** Menggunakan `msedge-tts` (default `id-ID-ArdiNeural`, rate `+3%`, pitch `+0Hz`; tersedia juga `id-ID-GadisNeural`).
- **Database & Pengujian:** Data disimpan aman di `database.json` lewat skema *write-temp-and-rename*. `npm test` menjalankan 53 tes regresi menggunakan soket/API tiruan tanpa memakai kuota API asli.

</details>
