const moment = require("moment");
const {
  saveDatabase,
  getUser,
  incrementChat,
  updateUserName,
  checkOwner,
  resolveUserJid,
} = require("../../storage/database");
const {
  handleOff,
  handleRestart,
  handleStats,
  handleResetdb,
  handleAutoMode,
  handleBotContactToggle,
  handleIgnoreCommand,
  handleBusyReasonCommand,
} = require("./ownerCommands");
const {
  detectUrgentRequest,
  getBusyReason,
  shouldRemindOwnerOffline,
  markOwnerOfflineReminded,
  notifyOwnerImportantMessage,
  markChatAsUnread,
} = require("./secretary");
const { handleProblem } = require("./support");
const { buildPrivateMenu } = require("./menu");
const { handlePrivateVoice } = require("./voiceChat");
const { handleAi } = require("../../services/ai/client");
const { handleTts } = require("../../services/audio/tts");
const {
  handleStickerW,
  handleStickerImage,
  handleStickerVid,
  handleStickerInfo,
} = require("../../services/stickers/index");
const { checkLimit } = require("../../shared/rateLimiter");
const {
  shouldBotAutoReply,
  getPresenceStatus,
} = require("../../shared/ownerPresence");
const {
  extractMessageText,
  mediaOf,
  isCommand,
  startsWithCommand,
  sendRateLimitNotice,
} = require("../../shared/messages");
const { HEAVY_COMMAND_LIMIT } = require("../../config/limits");

function isStickerAiRequest(text) {
  const question = text.replace(/^\.ai\b\s*/i, "").trim();
  return (
    /\b(?:stiker|sticker)\b/i.test(question) &&
    /\b(?:bikin\w*|buat\w*|jadi\w*|ubah\w*|convert)\b/i.test(question)
  );
}

async function handlePrivateMessage(sock, db, msg) {
  const from = msg.key.remoteJid;
  if (!from || !/@(s\.whatsapp\.net|lid)$/.test(from)) return;

  const sender =
    msg.key.participantAlt ||
    msg.key.remoteJidAlt ||
    msg.key.participant ||
    msg.key.remoteJid;
  const senderNumber = sender.split("@")[0].split(":")[0];
  const pushName = msg.pushName || "Tanpa Nama";
  const senderIdentities = [msg.key.remoteJid, msg.key.remoteJidAlt];
  const isOwner = Boolean(msg.key.fromMe) || checkOwner(senderIdentities);
  const selfIdentities = [sock.user?.id, sock.user?.lid]
    .map((id) => id && id.split("@")[0].split(":")[0])
    .filter(Boolean);
  const isBotSelfAccount =
    Boolean(msg.key.fromMe) ||
    senderIdentities.some(
      (id) => id && selfIdentities.includes(id.split("@")[0].split(":")[0]),
    );
  const userJid = resolveUserJid(db, from, msg.key.remoteJidAlt);

  const userRecord = getUser(db, userJid);
  if (!msg.key.fromMe) {
    incrementChat(db, userJid);
    updateUserName(db, userJid, pushName);
  }

  const text = extractMessageText(msg)?.trim() || "";
  const media = mediaOf(msg);
  const isImage = !!msg.message.imageMessage;
  const isVideo = !!msg.message.videoMessage;
  const contactPaused = Boolean(userRecord.paused);
  // Check shouldBotAutoReply() for ALL incoming messages (including Owner's 2nd number),
  // except explicit self-commands typed directly on the bot's own phone (fromMe: true).
  const autoReplyActive =
    !contactPaused && (Boolean(msg.key.fromMe) || shouldBotAutoReply());
  const showOnboarding =
    (process.env.PRIVATE_GREETING || "true").trim().toLowerCase() !== "false";

  if (
    showOnboarding &&
    autoReplyActive &&
    !msg.key.fromMe &&
    (text || isImage || isVideo || msg.message.audioMessage) &&
    !db.users[userJid].menuHintShown
  ) {
    await sock.sendMessage(from, {
      text: "ketik /menu untuk lihat semua command",
    });
    await sock.sendMessage(from, {
      text: "hai gw bot pribadi ada yang bisa dibantu?",
    });
    db.users[userJid].menuHintShown = true;
    db.users[userJid].greeted = true;
    if (isOwner) db.users[userJid].ownerGreeted = true;
  }
  saveDatabase(db);

  if (msg.message.audioMessage) {
    if (!autoReplyActive) return;
    return handlePrivateVoice(sock, db, msg, {
      from,
      userJid,
      senderNumber,
      pushName,
      isOwner,
    });
  }

  if (!text && !isImage && !isVideo) return;

  console.log(`[${moment().format("HH:mm:ss")}] Pesan diterima`);

  if (isCommand(text, ".problem")) return handleProblem(sock, from);
  if (isCommand(text, ".off"))
    return handleOff(
      sock,
      from,
      isOwner
        ? [...(process.env.OWNER?.split(",") || []), ...senderIdentities]
        : senderIdentities,
    );
  if (isCommand(text, ".restart"))
    return handleRestart(
      sock,
      from,
      isOwner
        ? [...(process.env.OWNER?.split(",") || []), ...senderIdentities]
        : senderIdentities,
    );
  if (isCommand(text, ".stats"))
    return handleStats(
      sock,
      from,
      isOwner
        ? [...(process.env.OWNER?.split(",") || []), ...senderIdentities]
        : senderIdentities,
      db,
    );
  if (isCommand(text, ".resetdb"))
    return handleResetdb(
      sock,
      from,
      isOwner
        ? [...(process.env.OWNER?.split(",") || []), ...senderIdentities]
        : senderIdentities,
      db,
      saveDatabase,
    );
  if (
    startsWithCommand(text, ".auto") ||
    isCommand(text, ".online") ||
    isCommand(text, ".offline")
  )
    return handleAutoMode(
      sock,
      from,
      isOwner
        ? [...(process.env.OWNER?.split(",") || []), ...senderIdentities]
        : senderIdentities,
      text,
    );
  if (startsWithCommand(text, ".bot"))
    return handleBotContactToggle(
      sock,
      from,
      userJid,
      isOwner,
      text,
      db,
      saveDatabase,
    );
  if (startsWithCommand(text, ".ignore"))
    return handleIgnoreCommand(sock, from, isOwner, text, db, saveDatabase);
  if (
    startsWithCommand(text, ".alasan") ||
    startsWithCommand(text, ".statussibuk")
  )
    return handleBusyReasonCommand(sock, from, isOwner, text, db, saveDatabase);
  if (isCommand(text, ".stickers")) return handleStickerInfo(sock, from);

  const isStickerMediaCmd =
    (media?.message.imageMessage && isCommand(text, ".stickerimage")) ||
    (media?.message.videoMessage && isCommand(text, ".stickervid")) ||
    (media && isCommand(text, ".sticker")) ||
    (media && isStickerAiRequest(text));
  const isStickerTextCmd =
    !isStickerMediaCmd && startsWithCommand(text, ".sticker");

  if (isVideo && !isStickerMediaCmd) {
    if (!autoReplyActive) return;
    await sock.sendMessage(from, {
      text: "Untuk membuat stiker dari video, beri caption .stickervid atau .sticker.",
    });
    return;
  }

  // ---- Command "berat": dibatasi rate limit per nomor ----
  const isHeavyCommand =
    isStickerMediaCmd ||
    isStickerTextCmd ||
    startsWithCommand(text, ".ai") ||
    startsWithCommand(text, ".suara");

  if (isHeavyCommand && !isOwner) {
    const { allowed, retryAfterMs } = checkLimit(
      senderNumber,
      HEAVY_COMMAND_LIMIT,
    );
    if (!allowed) {
      await sendRateLimitNotice(sock, from, retryAfterMs);
      return;
    }
  }

  if (isStickerMediaCmd) {
    return media.message.imageMessage
      ? handleStickerImage(sock, from, media)
      : handleStickerVid(sock, from, media);
  }
  if (isStickerTextCmd) {
    const words = text.replace(/^\.sticker\b\s*/i, "").trim();
    if (!words) {
      return sock.sendMessage(from, {
        text: "Reply gambar/video dengan .sticker atau ketik .sticker [teks].",
      });
    }
    return handleStickerW(sock, from, text);
  }
  if (startsWithCommand(text, ".ai")) {
    const aiMedia = media?.message.imageMessage ? media : msg;
    const hasImage = Boolean(media?.message.imageMessage);
    return handleAi(
      sock,
      from,
      text,
      hasImage,
      aiMedia,
      isOwner,
      db,
      saveDatabase,
      { userJid },
    );
  }

  if (/^\.suara(?:\s|$)/i.test(text.trim())) {
    return handleTts(sock, from, text);
  }

  if (isCommand(text, "/menu") || isCommand(text, ".menu")) {
    await sock.sendPresenceUpdate("composing", from);

    await sock.sendMessage(from, { text: buildPrivateMenu(isOwner) });
    return;
  }

  // Normal private messages use the same history, limits and error handling as .ai.
  if (!autoReplyActive) return;
  if (!isOwner && !isHeavyCommand) {
    const { allowed, retryAfterMs } = checkLimit(
      senderNumber,
      HEAVY_COMMAND_LIMIT,
    );
    if (!allowed) return sendRateLimitNotice(sock, from, retryAfterMs);
  }

  const presence = getPresenceStatus();
  const secretaryEnabled =
    !isBotSelfAccount &&
    (process.env.SECRETARY_MODE || "true").trim().toLowerCase() !== "false";
  const shouldRemindOffline =
    secretaryEnabled &&
    shouldRemindOwnerOffline(userRecord, presence.lastActiveAt);
  const busyReason = secretaryEnabled ? getBusyReason(db) : "";
  const isUrgentKeyword = secretaryEnabled && detectUrgentRequest(text);

  return handleAi(
    sock,
    from,
    `.ai ${text}`,
    isImage,
    msg,
    isBotSelfAccount,
    db,
    saveDatabase,
    {
      userJid,
      secretaryMode: secretaryEnabled,
      busyReason,
      shouldRemindOffline,
      onReplySuccess: async ({ callOwner, summary }) => {
        if (shouldRemindOffline) {
          markOwnerOfflineReminded(userRecord);
          saveDatabase(db);
        }
        if (secretaryEnabled && (callOwner || isUrgentKeyword)) {
          await notifyOwnerImportantMessage(sock, db, saveDatabase, {
            user: userRecord,
            senderJid: from,
            senderNumber,
            senderName: pushName,
            text,
            summary,
            sourceMsg: msg,
          });
        } else if (secretaryEnabled) {
          await markChatAsUnread(sock, from, msg);
        }
      },
    },
  );
}
module.exports = { handlePrivateMessage };
