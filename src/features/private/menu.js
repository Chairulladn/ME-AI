function buildPrivateMenu(isOwner) {
  const publicCommands = `*ME-BOT*
Asisten pribadi

*Fitur tersedia*
.stickers — Buat stiker dari teks, foto, atau video.
.problem — Hubungi bantuan.

Kirim pesan atau voice note untuk ngobrol langsung.`;
  const ownerCommands = `*Pengelolaan bot*
.alasan [teks] — Ubah alasan sibuk saat offline.
.auto — Atur auto-reply (aktif jika owner off > 1 menit).
.bot on / off — Jeda/aktifkan bot di ruang chat ini.
.ignore — Kelola daftar kontak yang dikecualikan.
.group on / off — Aktifkan/matikan bot di grup.
.stats — Lihat statistik penggunaan.
.restart — Mulai ulang bot.
.off — Hentikan bot.
.resetdb — Reset data pengguna.`;
  return isOwner ? publicCommands + "\n\n" + ownerCommands : publicCommands;
}
module.exports = { buildPrivateMenu };
