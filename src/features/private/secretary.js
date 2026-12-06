const moment = require("moment");
const { extractOwnerNumbers } = require("../../storage/database");

const SESSION_REMINDER_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes
const CALL_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes per sender to prevent notification flood

const URGENT_DIRECT_PATTERNS = [
  /\b(?:panggil(?:in|kan)?|hubungi(?:n)?|kabari(?:n)?|bilang(?:in)?|sampaik?an|sampein|tolong\s+panggil|suruh\s+(?:buka|cek|balas|chat|telepon|telpon))\b/i,
  /\b(?:penting\s+banget|darurat|urgent|emergency|segera|butuh\s+cepat|tolong\s+cepat)\b/i,
];

function detectUrgentRequest(text) {
  if (!text || typeof text !== "string") return false;
  const cleaned = text.trim();
  if (!cleaned || cleaned.startsWith(".") || cleaned.startsWith("/")) {
    return false;
  }
  return URGENT_DIRECT_PATTERNS.some((pattern) => pattern.test(cleaned));
}

function getBusyReason(db) {
  if (db?.settings?.busyReason && typeof db.settings.busyReason === "string") {
    return db.settings.busyReason;
  }
  return (
    process.env.OWNER_BUSY_REASON || "sedang sibuk / tidak memegang HP saat ini"
  );
}

function setBusyReason(db, reason) {
  db.settings ||= {};
  if (!reason || reason === "reset" || reason === "default") {
    delete db.settings.busyReason;
  } else {
    db.settings.busyReason = reason.trim().slice(0, 200);
  }
  // Reset lastOfflineNoticeAt on all users so the new busy reason is immediately announced!
  if (db.users && typeof db.users === "object") {
    for (const user of Object.values(db.users)) {
      if (user && typeof user === "object") {
        user.lastOfflineNoticeAt = 0;
      }
    }
  }
  return getBusyReason(db);
}

function shouldRemindOwnerOffline(
  user,
  lastOwnerActiveAt = 0,
  now = Date.now(),
) {
  const lastInformed = user.lastOfflineNoticeAt || 0;
  if (!lastInformed) return true;
  if (lastOwnerActiveAt > lastInformed) return true;
  return now - lastInformed >= SESSION_REMINDER_COOLDOWN_MS;
}

function markOwnerOfflineReminded(user, now = Date.now()) {
  user.lastOfflineNoticeAt = now;
}

function getOwnerNotifyTargets(sock) {
  const targets = new Set();
  if (sock?.user?.id) {
    const num = sock.user.id.split("@")[0].split(":")[0];
    if (/^\d+$/.test(num)) targets.add(`${num}@s.whatsapp.net`);
  }
  for (const id of extractOwnerNumbers()) {
    if (id.endsWith("@s.whatsapp.net")) targets.add(id);
  }
  if (targets.size === 0) {
    for (const id of extractOwnerNumbers()) targets.add(id);
  }
  return [...targets];
}

async function markChatAsUnread(sock, jid, lastMsg) {
  if (typeof sock?.chatModify !== "function") return;
  try {
    const lastMessages = lastMsg?.key
      ? [
          {
            key: lastMsg.key,
            messageTimestamp:
              lastMsg.messageTimestamp || Math.floor(Date.now() / 1000),
          },
        ]
      : undefined;
    await sock.chatModify({ markRead: false, lastMessages }, jid);
  } catch (_) {
    // Fallback if server/store doesn't accept chatModify without full sync state
  }
}

async function notifyOwnerImportantMessage(
  sock,
  db,
  saveDatabase,
  {
    user,
    senderJid,
    senderNumber,
    senderName,
    text,
    summary,
    sourceMsg,
    now = Date.now(),
  },
) {
  if (
    user &&
    user.lastUrgentCallAt &&
    now - user.lastUrgentCallAt < CALL_COOLDOWN_MS
  ) {
    return { notified: false, throttled: true };
  }
  if (user) {
    user.lastUrgentCallAt = now;
    saveDatabase(db);
  }

  const displayNum = senderNumber || senderJid.split("@")[0];
  const displayName = senderName || "Tanpa Nama";
  const cleanText = String(text || "").slice(0, 500);
  const cleanSummary = summary ? String(summary).slice(0, 300) : null;
  const timeStr = moment(now).format("DD/MM HH:mm");

  const alertText =
    `🔴 *PESAN PENTING (BELUM DIBACA)*\n\n` +
    `👤 *Dari*: ${displayName} (@${displayNum})\n` +
    `📱 *Chat Langsung*: https://wa.me/${displayNum}\n` +
    `🕒 *Waktu*: ${timeStr}\n` +
    (cleanSummary ? `📌 *Ringkasan*: ${cleanSummary}\n` : "") +
    `💬 *Isi Pesan*: "${cleanText}"`;

  // Print prominent terminal alert with terminal bell
  console.log(`\x07\n========================================`);
  console.log(
    `🔔 [URGENT] Panggilan dari ${displayName} (${displayNum}): ${cleanText}`,
  );
  console.log(`========================================\n`);

  const targets = getOwnerNotifyTargets(sock);
  for (const targetJid of targets) {
    try {
      const sentAlert = await sock.sendMessage(targetJid, {
        text: alertText,
        mentions: [senderJid],
      });
      await markChatAsUnread(sock, targetJid, sentAlert);
      break;
    } catch (err) {
      console.error("[secretary] gagal kirim notifikasi owner:", err.message);
    }
  }

  // Tandai juga ruang chat pengirim sebagai "Belum Dibaca" (titik hijau unread di HP Owner)
  await markChatAsUnread(sock, senderJid, sourceMsg);

  return { notified: true, throttled: false };
}

module.exports = {
  detectUrgentRequest,
  getBusyReason,
  setBusyReason,
  shouldRemindOwnerOffline,
  markOwnerOfflineReminded,
  notifyOwnerImportantMessage,
  markChatAsUnread,
};
