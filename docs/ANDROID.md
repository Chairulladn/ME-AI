# Menjalankan ME-BOT di Android

Gunakan Debian melalui proot-distro di Termux sesuai panduan pemasangan sebelumnya. Di dalam Debian, proyek membutuhkan Node.js >=22.13, npm, FFmpeg, unzip, dan dependensi npm.

Gunakan ZIP sumber versi terbaru yang berisi src/, bukan folder lib/ lama. File sumber dan node_modules harus berada di filesystem Debian, bukan dijalankan langsung dari /sdcard.

```sh
cd ~/ME-BOT
FFMPEG_BIN=/usr/bin/ffmpeg npm ci
```

Direktori proyek boleh tetap memakai nama instalasi sebelumnya, misalnya ~/ME-AI; nama folder tidak menentukan identitas bot. Gunakan direktori yang benar-benar berisi index.js dan package.json.

Untuk instalasi baru, salin .env.example ke .env lalu isi OWNER dan key yang dibutuhkan. Tetapkan FFMPEG_PATH=/usr/bin/ffmpeg di .env. Untuk update, pertahankan .env yang sudah diisi, folder session/, dan database.json; jangan menimpanya dengan contoh kosong. Perapian source tidak mengubah lokasi ketiga file/folder tersebut.

```sh
npm run check
npm test
npm run doctor
npm start
```

Jika data lama berada di folder lain dan Anda membuat folder proyek baru, pindahkan/salin konfigurasi serta data secara privat sebelum menyalakan bot. Hentikan instance lama terlebih dahulu; jangan mengakses sesi/database yang sama dari dua proses.

Karena index.js kini memuat src/app/start.js, folder lib/ dari paket lama tidak lagi digunakan. Di paket baru tidak ada lib/. Jangan menghapus folder data runtime saat membersihkan source lama.
