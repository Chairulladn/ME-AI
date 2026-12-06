# Peta kode ME-BOT

```text
index.js                        Entry npm start / PM2
ecosystem.config.cjs             Konfigurasi PM2
.env / .env.example              Konfigurasi pribadi / contoh
src/
  app/
    start.js                    Load env, validasi startup, error proses
    router.js                   Pilih alur grup atau private
  config/
    paths.js                    Lokasi root/env/session/database/temp
    limits.js                   Batas permintaan berat private
  features/
    private/
      handler.js                Chat biasa, perintah, sapaan pertama
      menu.js                   Tampilan menu private/owner
      voiceChat.js              VN → transkripsi → AI → audio/teks cadangan
      ownerCommands.js          Off, restart, statistik, reset data private
      support.js                Kontak bantuan
    group/
      handler.js                Moderasi dulu, kemudian antrekan fitur
      features.js               AI grup, stiker, pengaturan sambutan
      menu.js                   Menu grup
      welcome.js                Sambutan anggota baru
      moderation.js             Perintah aturan, hapus, hitung, kick
      context.js                State grup, identitas/admin, timeout
      rules/
        links.js                Deteksi link dan whitelist domain
        virtex.js               Indikator teks/karakter berlebihan
  services/
    ai/
      client.js                 Request Groq/OpenRouter, history, kirim jawaban
      quality.js                Persona, identitas, normalisasi jawaban
    audio/
      transcription.js          Unduh VN, konversi, speech-to-text Groq
      tts.js                    TTS dan encoding Ogg/Opus
      speech.js                 Pelafalan, pemisahan kalimat, prosodi
    stickers/index.js           Stiker teks/gambar/video
    media/index.js              Unduhan berbatas, lokasi executable FFmpeg
  infrastructure/
    whatsapp/connection.js      Socket, QR, sesi, reconnect, event dan antrean
  storage/database.js           Penyimpanan JSON dan data pengguna
  shared/
    messages.js                 Pembacaan teks dan pencocokan command
    queue.js                    Antrean pekerjaan
    rateLimiter.js              Batas permintaan per identitas
    time.js                     Utilitas waktu lama (belum dipakai alur utama)
scripts/
  doctor.js                     Cek env, dependensi native, FFmpeg
  check.js                      Cek sintaks dan import tanpa menyalakan bot
test/
  config/                       Lokasi penyimpanan dan konsistensi cwd
  group/                        Fitur grup dan moderasi
  integration/                  Chat private, routing/event, data dan antrean
  services/                     Kualitas AI, speech, encoding audio
docs/                           Panduan struktur dan deployment Android
session/                        Kredensial WhatsApp lokal (jangan dibagikan)
temp/                           File stiker sementara
database.json                   Data percakapan dan aturan grup lokal
node_modules/                   Dependensi hasil npm ci
```

## Jika ada masalah, mulai dari sini

| Gejala                           | File yang diperiksa                             | Tes terkait                     |
| -------------------------------- | ----------------------------------------------- | ------------------------------- |
| Salah alur grup/private          | src/app/router.js                               | test/integration/bot.test.js    |
| Sapaan/menu/chat private salah   | src/features/private/handler.js atau menu.js    | test/integration/bot.test.js    |
| Owner tidak dikenali             | src/storage/database.js, ownerCommands.js       | test/integration/bot.test.js    |
| Link lolos/whitelist salah       | src/features/group/rules/links.js               | test/group/moderation.test.js   |
| Hapus/kick/hitungan salah        | src/features/group/moderation.js dan context.js | test/group/moderation.test.js   |
| Deteksi virtex terlalu sensitif  | src/features/group/rules/virtex.js              | test/group/moderation.test.js   |
| Anggota baru tidak disambut      | src/features/group/welcome.js                   | test/group/features.test.js     |
| Identitas/gaya jawaban salah     | src/services/ai/quality.js                      | test/services/aiAudio.test.js   |
| AI timeout/kuota/response kosong | src/services/ai/client.js                       | test/services/aiAudio.test.js   |
| Voice note tidak terbaca         | src/services/audio/transcription.js             | npm run doctor; periksa log STT |
| Pelafalan/potongan suara salah   | src/services/audio/speech.js, tts.js            | test/services/aiAudio.test.js   |
| QR/logout/reconnect              | src/infrastructure/whatsapp/connection.js       | test/integration/bot.test.js    |
| Database tidak tersimpan         | src/storage/database.js dan src/config/paths.js | test/config/paths.test.js       |

## Alur dan batas tanggung jawab

`index.js → app/start.js → infrastructure/whatsapp/connection.js → app/router.js → features/group atau features/private → services`.

Koneksi hanya menerima event, menjaga sesi/reconnect, dan mengatur antrean. Router memilih jenis chat. Fitur memutuskan tindakan. Services menjalankan AI/audio/media/stiker. Data disimpan lewat storage. Logika grup tidak dimasukkan kembali ke handler private atau socket.

Gunakan src/config/paths.js jika menambahkan lokasi file baru; jangan menghitung root dari kedalaman file fitur. Default session/, temp/, database.json dan .env tetap di root agar instalasi lama tidak kehilangan akses data.

## Pemeriksaan setelah perubahan

```sh
npm run check
npm test
npm run doctor
```

Check dan tes tidak menyalakan koneksi WhatsApp atau mengirim pesan sungguhan. Doctor tidak memvalidasi kuota/key API di server. Pengujian end-to-end WhatsApp dilakukan terpisah pada grup/akun uji.

Folder .venv-tts/ dan .vs/ adalah artefak lokal lama. Bot saat ini tidak membutuhkan Python virtual environment. Tidak ada sesi, database, kredensial, atau folder lokal tersebut yang dihapus oleh perapian kode.
