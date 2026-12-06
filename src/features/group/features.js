const { normalizeMessageContent } = require("@whiskeysockets/baileys");
const { checkOwner, normalizeIdentity } = require("../../storage/database");
const { groupState, findParticipant, isAdmin, bounded } = require("./context");
const { checkLimit } = require("../../shared/rateLimiter");
const { mediaOf } = require("../../shared/messages");
const { handleAi } = require("../../services/ai/client");
const {
  handleStickerImage,
  handleStickerVid,
  handleStickerW,
} = require("../../services/stickers/index");

const { MENU } = require("./menu");

async function handleGroupFeatures(sock, db, msg, saveDatabase, services = {}) {
  const content = normalizeMessageContent(msg.message) || {};
  const text = (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    ""
  ).trim();
  const jid = msg.key?.remoteJid;
  const senderParticipant =
    msg.key?.participant ||
    (msg.key?.fromMe ? sock.user?.id || sock.user?.lid : null);
  if (!jid?.endsWith("@g.us") || !senderParticipant) return;
  const isOwner =
    Boolean(msg.key.fromMe) ||
    checkOwner([senderParticipant, msg.key.participantAlt]);

  if (/^\.group(?:\s|$)/i.test(text)) {
    const metadata = await bounded(() => sock.groupMetadata(jid));
    const member = findParticipant(metadata, [
      senderParticipant,
      msg.key.participantAlt,
      ...(msg.key.fromMe ? [sock.user?.id, sock.user?.lid] : []),
    ]);
    if (!isOwner && !isAdmin(member, metadata))
      return sock.sendMessage(jid, {
        text: "Hanya owner bot atau admin grup yang dapat mengatur fitur grup.",
      });
    const state = groupState(db, jid);
    const parts = text.toLowerCase().split(/\s+/);
    if (parts.length === 2 && ["on", "off"].includes(parts[1])) {
      state.active = parts[1] === "on";
      saveDatabase(db);
    }
    return sock.sendMessage(jid, {
      text: `🤖 Fitur bot di grup ini: ${state.active !== false ? "ON (Aktif)" : "OFF (Nonaktif)"}.\nGunakan: .group on / off / status`,
    });
  }

  const state = groupState(db, jid);
  if (state.active === false) return;

  if (/^(?:\/menu|\.menu)$/i.test(text))
    return sock.sendMessage(jid, { text: MENU });
  if (/^\.welcome(?:\s|$)/i.test(text)) {
    const metadata = await bounded(() => sock.groupMetadata(jid));
    const member = findParticipant(metadata, [
      senderParticipant,
      msg.key.participantAlt,
      ...(msg.key.fromMe ? [sock.user?.id, sock.user?.lid] : []),
    ]);
    if (!isOwner && !isAdmin(member, metadata))
      return sock.sendMessage(jid, {
        text: "Hanya admin grup yang dapat mengatur sambutan.",
      });
    const parts = text.toLowerCase().split(/\s+/);
    if (parts.length === 2 && ["on", "off"].includes(parts[1])) {
      state.welcome = parts[1] === "on";
      saveDatabase(db);
    }
    return sock.sendMessage(jid, {
      text: `Sambutan anggota baru: ${state.welcome ? "ON" : "OFF"}.\n.welcome on / off / status`,
    });
  }
  const ai = /^\.ai(?:\s|$)/i.test(text);
  const sticker = /^\.sticker(?:\s|$)/i.test(text);
  if (!ai && !sticker) return;
  const member = msg.key.participantAlt || senderParticipant;
  // Include group identity: one busy group must not consume another group's allowance.
  if (!isOwner) {
    for (const key of [
      `member:${jid}:${normalizeIdentity(member)}`,
      `group:${jid}`,
    ]) {
      const limit = checkLimit(key, {
        max: key.startsWith("group:") ? 20 : 6,
        windowMs: 60000,
      });
      if (!limit.allowed)
        return sock.sendMessage(jid, {
          text: `⏳ Batas AI/stiker grup tercapai. Coba lagi dalam ${Math.ceil(limit.retryAfterMs / 1000)} detik.`,
        });
    }
  }
  const media = mediaOf(msg);
  const question = text.replace(/^\.ai\s*/i, "");
  const stickerIntent =
    ai &&
    /\b(?:stiker|sticker)\b/i.test(question) &&
    /\b(?:bikin\w*|buat\w*|jadi\w*|ubah\w*|convert)\b/i.test(question);
  if (stickerIntent || (sticker && media)) {
    if (!media)
      return sock.sendMessage(jid, {
        text: "Kirim gambar atau reply gambar/video, lalu ketik .ai jadiin stiker dong",
      });
    return media.message.imageMessage
      ? (services.imageSticker || handleStickerImage)(sock, jid, media)
      : (services.videoSticker || handleStickerVid)(sock, jid, media);
  }
  if (sticker) {
    const words = text.replace(/^\.sticker\s*/i, "").trim();
    if (!words)
      return sock.sendMessage(jid, {
        text: "Reply gambar/video dengan .sticker atau ketik .sticker [teks].",
      });
    return (services.textSticker || handleStickerW)(sock, jid, text);
  }
  return (services.ai || handleAi)(
    sock,
    jid,
    text,
    Boolean(media?.message.imageMessage),
    media || msg,
    isOwner,
    db,
    saveDatabase,
    { stateless: true, userName: msg.pushName || "Anggota grup" },
  );
}

module.exports = { handleGroupFeatures, mediaOf };
