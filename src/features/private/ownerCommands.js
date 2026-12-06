const { exec } = require("child_process");
const {
  checkOwner,
  normalizeIdentity,
  getUser,
} = require("../../storage/database");
const {
  setAutoMode,
  getPresenceStatus,
} = require("../../shared/ownerPresence");
const { getBusyReason, setBusyReason } = require("./secretary");

const OWNER_ONLY_MSG = "🚩 Access Denied.";

function runPm2(command) {
  return new Promise((resolve) => {
    exec(command, { timeout: 15000 }, (err, stdout) => {
      if (err) console.error("[commands] pm2 error:", err.message);
      else console.log(stdout);
      resolve(!err);
    });
  });
}

async function handleOff(sock, from, senderNumber) {
  if (!checkOwner(senderNumber)) {
    await sock.sendMessage(from, { text: OWNER_ONLY_MSG });
    return;
  }
  await sock.sendMessage(from, { text: "🔱 Mematikan bot..." });
  if (!(await runPm2("pm2 stop ME-BOT")))
    await sock.sendMessage(from, {
      text: "Gagal stop. Gunakan PM2 dengan nama ME-BOT.",
    });
}

async function handleRestart(sock, from, senderNumber) {
  if (!checkOwner(senderNumber)) {
    await sock.sendMessage(from, { text: OWNER_ONLY_MSG });
    return;
  }
  await sock.sendMessage(from, { text: "🔄 Restarting bot..." });
  if (!(await runPm2("pm2 restart ME-BOT")))
    await sock.sendMessage(from, {
      text: "Gagal restart. Gunakan PM2 dengan nama ME-BOT.",
    });
}

async function handleStats(sock, from, senderNumber, db) {
  if (!checkOwner(senderNumber)) {
    await sock.sendMessage(from, { text: OWNER_ONLY_MSG });
    return;
  }

  await sock.sendPresenceUpdate("composing", from);

  const totalUsers = Object.keys(db.users).length;
  const totalChat = Object.values(db.users).reduce(
    (total, user) => total + (user.chat || 0),
    0,
  );
  const uptime = Math.floor(process.uptime());
  const hours = Math.floor(uptime / 3600);
  const minutes = Math.floor((uptime % 3600) / 60);
  const seconds = uptime % 60;
  const ram = Math.round(process.memoryUsage().rss / 1024 / 1024);

  const status = getPresenceStatus();

  await sock.sendMessage(from, {
    text: `📊 ME-BOT DASHBOARD

👥 Total User : ${totalUsers}
💬 Total Chat : ${totalChat}
📡 Status Bot : ${formatPresenceSummary(status)}
📝 Alasan Sibuk : ${getBusyReason(db)}

🧠 RAM :
${ram} MB

⚡ Uptime :
${hours} Jam
${minutes} Menit
${seconds} Detik`,
  });
}

async function handleResetdb(sock, from, senderNumber, db, saveDatabase) {
  if (!checkOwner(senderNumber)) {
    await sock.sendMessage(from, { text: OWNER_ONLY_MSG });
    return;
  }
  saveDatabase({ ...db, users: {} });
  db.users = {};
  db.revision = (db.revision || 0) + 1;
  await sock.sendMessage(from, { text: "⚡ Database Successfully Reset" });
}

function formatPresenceSummary(status) {
  const waitMinutes = Math.round(status.waitMs / 60000);
  if (status.mode === "force_bot") {
    return "🤖 Auto-reply: ON Paksa (selalu aktif)";
  }
  if (status.mode === "force_pause") {
    return "⏸️ Auto-reply: PAUSE Paksa (dijeda manual)";
  }
  if (status.online) {
    return `🟢 Owner sedang ONLINE — Auto-reply dijeda otomatis (aktif kembali setelah owner off > ${waitMinutes} menit).`;
  }
  if (!status.shouldAutoReply && status.remainingMs > 0) {
    const remSec = Math.ceil(status.remainingMs / 1000);
    const min = Math.floor(remSec / 60);
    const sec = remSec % 60;
    return `⏳ Owner baru saja aktif — Auto-reply dijeda (aktif dalam ${min}m ${sec}d).`;
  }
  return `🤖 Owner OFFLINE (> ${waitMinutes} menit) — Auto-reply AKTIF.`;
}

async function handleAutoMode(sock, from, senderIdentities, text) {
  if (!checkOwner(senderIdentities)) {
    await sock.sendMessage(from, { text: OWNER_ONLY_MSG });
    return;
  }
  const parts = text.trim().toLowerCase().split(/\s+/);
  const cmd = parts[0];
  const arg = parts[1];

  let status;
  if (cmd === ".online") {
    status = setAutoMode("pause");
  } else if (cmd === ".offline") {
    status = setAutoMode("on");
  } else if (arg && ["on", "off", "pause", "auto", "status"].includes(arg)) {
    status = arg === "status" ? getPresenceStatus() : setAutoMode(arg);
  } else {
    status = getPresenceStatus();
  }

  const waitMinutes = Math.round(status.waitMs / 60000);
  await sock.sendMessage(from, {
    text: `${formatPresenceSummary(status)}\n\nPerintah:\n.auto — Mode otomatis (aktif jika owner off > ${waitMinutes} menit)\n.auto on — Paksa bot selalu balas\n.auto off — Jeda balasan otomatis\n.auto status — Cek status saat ini`,
  });
}

async function handleBotContactToggle(
  sock,
  from,
  userJid,
  isOwner,
  text,
  db,
  saveDatabase,
) {
  if (!isOwner) {
    await sock.sendMessage(from, { text: OWNER_ONLY_MSG });
    return;
  }
  const parts = text.trim().toLowerCase().split(/\s+/);
  const action = parts[1];
  const user = getUser(db, userJid);
  if (action === "off" || action === "pause") {
    user.paused = true;
    saveDatabase(db);
  } else if (action === "on" || action === "resume") {
    user.paused = false;
    saveDatabase(db);
  }
  await sock.sendMessage(from, {
    text: `🤖 Auto-reply untuk chat ini: ${user.paused ? "OFF (Dijeda)" : "ON (Aktif)"}.\nGunakan: .bot on / .bot off`,
  });
}

async function handleIgnoreCommand(
  sock,
  from,
  isOwner,
  text,
  db,
  saveDatabase,
) {
  if (!isOwner) {
    await sock.sendMessage(from, { text: OWNER_ONLY_MSG });
    return;
  }
  const parts = text.trim().split(/\s+/);
  const action = parts[1]?.toLowerCase();
  const targetRaw = parts[2];

  if (action === "list") {
    const pausedList = Object.entries(db.users || {})
      .filter(([, u]) => u?.paused)
      .map(([jid, u]) => `- ${jid.split("@")[0]} (${u.name || "Tanpa Nama"})`);
    await sock.sendMessage(from, {
      text: pausedList.length
        ? `🔕 *Kontak yang dijeda dari Auto-Reply:*\n${pausedList.join("\n")}`
        : "🔕 Belum ada kontak yang dijeda.",
    });
    return;
  }

  if ((action === "add" || action === "remove") && targetRaw) {
    const normalized = normalizeIdentity(targetRaw.replace(/^\+/, ""));
    if (!normalized) {
      await sock.sendMessage(from, {
        text: "Format nomor tidak valid. Contoh: .ignore add 628123456789",
      });
      return;
    }
    const user = getUser(db, normalized);
    user.paused = action === "add";
    saveDatabase(db);
    await sock.sendMessage(from, {
      text: `🔕 Auto-reply untuk ${normalized.split("@")[0]} berhasil ${user.paused ? "dijeda (OFF)" : "diaktifkan kembali (ON)"}.`,
    });
    return;
  }

  await sock.sendMessage(from, {
    text: `🔕 *Pengaturan Ignore Kontak*\n.bot off — Jeda bot di ruang chat saat ini\n.bot on — Aktifkan bot di ruang chat saat ini\n.ignore add 628xxx — Jeda bot untuk nomor tertentu\n.ignore remove 628xxx — Aktifkan kembali untuk nomor tertentu\n.ignore list — Lihat daftar kontak yang dijeda`,
  });
}

async function handleBusyReasonCommand(
  sock,
  from,
  isOwner,
  text,
  db,
  saveDatabase,
) {
  if (!isOwner) {
    await sock.sendMessage(from, { text: OWNER_ONLY_MSG });
    return;
  }
  const arg = text
    .trim()
    .replace(/^\.(?:alasan|statussibuk)\b\s*/i, "")
    .trim();
  if (!arg) {
    await sock.sendMessage(from, {
      text: `📝 *Alasan Sibuk / Offline Saat Ini:*\n"${getBusyReason(db)}"\n\nContoh ubah:\n.alasan lagi rapat sampai jam 3 sore\n.alasan lagi tidur, besok pagi dibalas\n.alasan reset`,
    });
    return;
  }
  const updated = setBusyReason(db, arg);
  saveDatabase(db);
  await sock.sendMessage(from, {
    text: `✅ Alasan sibuk berhasil diperbarui menjadi:\n"${updated}"`,
  });
}

module.exports = {
  handleOff,
  handleRestart,
  handleStats,
  handleResetdb,
  handleAutoMode,
  handleBotContactToggle,
  handleIgnoreCommand,
  handleBusyReasonCommand,
  formatPresenceSummary,
};
