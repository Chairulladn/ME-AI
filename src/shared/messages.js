const { normalizeMessageContent } = require("@whiskeysockets/baileys");

function extractMessageText(msg) {
  return (
    msg.message.conversation ||
    msg.message.extendedTextMessage?.text ||
    msg.message.imageMessage?.caption ||
    msg.message.videoMessage?.caption ||
    null
  );
}

function mediaOf(msg) {
  const content = normalizeMessageContent(msg.message) || {};
  if (content.imageMessage || content.videoMessage)
    return { ...msg, message: content };
  const context = content.extendedTextMessage?.contextInfo;
  const quoted = normalizeMessageContent(context?.quotedMessage);
  if (!quoted || (!quoted.imageMessage && !quoted.videoMessage)) return null;
  return {
    key: {
      remoteJid: msg.key.remoteJid,
      id: context.stanzaId,
      participant: context.participant,
      fromMe: false,
    },
    message: quoted,
  };
}

// Cocokkan command tanpa peduli huruf besar/kecil, dan tanpa spasi nyasar
// di ujung ("  .off  " tetap kena).
function isCommand(text, cmd) {
  return text.trim().toLowerCase() === cmd;
}

function startsWithCommand(text, prefix) {
  const cmd = prefix.trim().toLowerCase();
  const value = text.trim().toLowerCase();
  return (
    value === cmd ||
    value.startsWith(cmd + " ") ||
    value.startsWith(cmd + "\n") ||
    value.startsWith(cmd + "\t")
  );
}

const SELF_COMMAND_PATTERN =
  /^(?:\/menu|\.(?:menu|ai|sticker|stickers|stickerimage|stickervid|suara|problem|stats|resetdb|restart|off|auto|online|offline|bot|ignore|alasan|statussibuk|group|welcome|antilink|antivirtex))(?:\s|$)/i;

function isSelfCommandMessage(message) {
  const content = normalizeMessageContent(message) || {};
  const text = (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    ""
  ).trim();
  return SELF_COMMAND_PATTERN.test(text);
}

async function sendRateLimitNotice(sock, from, retryAfterMs) {
  const seconds = Math.ceil(retryAfterMs / 1000);
  await sock.sendMessage(from, {
    text: `⏳ pelan pelan lah, coba lagi dalam ${seconds} detik ya.`,
  });
}

module.exports = {
  extractMessageText,
  mediaOf,
  isCommand,
  startsWithCommand,
  isSelfCommandMessage,
  sendRateLimitNotice,
};
