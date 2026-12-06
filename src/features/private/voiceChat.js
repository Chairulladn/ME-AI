const { handleAi } = require("../../services/ai/client");
const { handleTts } = require("../../services/audio/tts");
const { handleVoice } = require("../../services/audio/transcription");
const { saveDatabase, getUser } = require("../../storage/database");
const { checkLimit } = require("../../shared/rateLimiter");
const { sendRateLimitNotice } = require("../../shared/messages");
const { HEAVY_COMMAND_LIMIT } = require("../../config/limits");
const { getPresenceStatus } = require("../../shared/ownerPresence");
const {
  detectUrgentRequest,
  getBusyReason,
  shouldRemindOwnerOffline,
  markOwnerOfflineReminded,
  notifyOwnerImportantMessage,
  markChatAsUnread,
} = require("./secretary");

async function handlePrivateVoice(
  sock,
  db,
  msg,
  { from, userJid, senderNumber, pushName, isOwner },
) {
  if (!isOwner) {
    const { allowed, retryAfterMs } = checkLimit(
      senderNumber,
      HEAVY_COMMAND_LIMIT,
    );

    if (!allowed) {
      await sendRateLimitNotice(sock, from, retryAfterMs);
      return;
    }
  }

  return handleVoice(sock, from, msg, async (transcript) => {
    console.log("[voice-chat] VN diterima");

    const historyJid = userJid || from;
    const userRecord = getUser(db, historyJid);
    const presence = getPresenceStatus();
    const selfIdentities = [sock.user?.id, sock.user?.lid]
      .map((id) => id && id.split("@")[0].split(":")[0])
      .filter(Boolean);
    const isBotSelfAccount =
      Boolean(msg.key?.fromMe) ||
      selfIdentities.includes(String(from).split("@")[0].split(":")[0]);
    const secretaryEnabled =
      !isBotSelfAccount &&
      (process.env.SECRETARY_MODE || "true").trim().toLowerCase() !== "false";
    const shouldRemindOffline =
      secretaryEnabled &&
      shouldRemindOwnerOffline(userRecord, presence.lastActiveAt);
    const busyReason = secretaryEnabled ? getBusyReason(db) : "";
    const isUrgentKeyword = secretaryEnabled && detectUrgentRequest(transcript);

    const reply = await handleAi(
      sock,
      from,
      `.ai ${transcript}`,
      false,
      msg,
      isBotSelfAccount,
      db,
      saveDatabase,
      {
        voiceReply: true,
        userJid: historyJid,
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
              senderName: pushName || userRecord.name,
              text: `[Voice Note] ${transcript}`,
              summary,
              sourceMsg: msg,
            });
          } else if (secretaryEnabled) {
            await markChatAsUnread(sock, from, msg);
          }
        },
      },
    );

    if (!reply) {
      console.log("[voice-chat] AI tidak menghasilkan jawaban");
      return;
    }

    console.log("[voice-chat] AI berhasil menjawab");

    const spoken = await handleTts(sock, from, `.suara ${reply}`, {
      aiReply: true,
    });
    if (!spoken || /```|https?:\/\/|^\s*\|.+\|/m.test(reply)) {
      for (let i = 0; i < reply.length; i += 4000) {
        await sock.sendMessage(from, { text: reply.slice(i, i + 4000) });
      }
    }
  });
}
module.exports = { handlePrivateVoice };
