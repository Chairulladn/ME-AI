const { normalizeMessageContent } = require("@whiskeysockets/baileys");
const { handlePrivateMessage } = require("../features/private/handler");
const { handleGroupChat } = require("../features/group/handler");
const { isSelfCommandMessage } = require("../shared/messages");
async function handleIncomingMessage(sock, db, msg, options = {}) {
  if (!msg?.message || !msg.key) return;
  const message = normalizeMessageContent(msg.message);
  if (!message) return;
  if (msg.key.fromMe && !isSelfCommandMessage(message)) return;
  msg = { ...msg, message };
  const from = msg.key.remoteJid;
  if (from?.endsWith("@g.us")) return handleGroupChat(sock, db, msg, options);
  if (/@(s\.whatsapp\.net|lid)$/.test(from || ""))
    return handlePrivateMessage(sock, db, msg);
}
module.exports = { handleIncomingMessage };
