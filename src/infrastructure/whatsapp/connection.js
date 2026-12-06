const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
} = require("@whiskeysockets/baileys");
const { Boom } = require("@hapi/boom");
const qrcode = require("qrcode-terminal");
const { createHash } = require("crypto");
const { handleIncomingMessage } = require("../../app/router");
const { handleGroupWelcome } = require("../../features/group/welcome");
const { textOf } = require("../../features/group/moderation");
const { loadDatabase } = require("../../storage/database");
const { createQueue } = require("../../shared/queue");
const { isSelfCommandMessage } = require("../../shared/messages");
const {
  rememberBotSentId,
  consumeBotSentId,
  recordOwnerActivity,
  handlePresenceEvent,
  getOwnerSubscriptionJids,
} = require("../../shared/ownerPresence");
const { ensureTempDir } = require("../../services/stickers/index");
const { SESSION_DIR } = require("../../config/paths");
async function startBot({
  makeSocket = makeWASocket,
  getVersion = fetchLatestBaileysVersion,
  authState = useMultiFileAuthState,
  registerSignals = true,
} = {}) {
  ensureTempDir();
  const db = loadDatabase();
  const { state, saveCreds } = await authState(SESSION_DIR);
  const seen = new Map();
  const recentWelcomes = new Map();
  let sock;
  let stopping = false;
  let reconnectTimer;
  let attempts = 0;
  const queue = createQueue({
    onError: (err) => console.error("[message]", err.message),
  });
  const moderationQueue = createQueue({
    maxPending: 500,
    onError: (err) => console.error("[moderation]", err.message),
  });
  const shutdown = () => {
    stopping = true;
    process.removeListener("SIGINT", shutdown);
    process.removeListener("SIGTERM", shutdown);
    clearTimeout(reconnectTimer);
    sock?.end(undefined);
  };
  if (registerSignals) {
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  }

  async function connect() {
    if (stopping) return;
    const { version } = await getVersion();
    if (stopping) return;
    const current = makeSocket({
      version,
      auth: state,
      browser: ["ME-BOT", "Chrome", "1.0"],
    });
    if (typeof current.sendMessage === "function") {
      const originalSendMessage = current.sendMessage.bind(current);
      current.sendMessage = async (...args) => {
        const result = await originalSendMessage(...args);
        if (result?.key?.id) rememberBotSentId(result.key.id);
        return result;
      };
    }
    sock = current;
    let closed = false;
    current.ev.on("creds.update", () =>
      saveCreds().catch((err) => console.error("[credentials]", err.message)),
    );
    current.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
      if (qr) qrcode.generate(qr, { small: true });
      if (connection === "open") {
        attempts = 0;
        console.log("Bot online ✅");
        if (typeof current.presenceSubscribe === "function") {
          for (const jid of getOwnerSubscriptionJids(current.user)) {
            Promise.resolve(current.presenceSubscribe(jid)).catch(() => {});
          }
        }
      }
      if (connection !== "close" || closed) return;
      closed = true;
      current.ev.removeAllListeners("messages.upsert");
      current.ev.removeAllListeners("messages.update");
      current.ev.removeAllListeners("group-participants.update");
      current.ev.removeAllListeners("presence.update");
      if (stopping) return;
      const reason = new Boom(lastDisconnect?.error).output.statusCode;
      if (
        [
          DisconnectReason.loggedOut,
          DisconnectReason.connectionReplaced,
          DisconnectReason.badSession,
        ].includes(reason)
      ) {
        console.error(
          "Sesi tidak dapat dilanjutkan. Periksa sesi/perangkat WhatsApp.",
        );
        shutdown();
        return;
      }
      scheduleReconnect();
    });
    function enqueue(msg, edited = false) {
      if (
        !msg?.message ||
        !msg.key?.id ||
        (msg.key.fromMe && (edited || !isSelfCommandMessage(msg.message))) ||
        !/@(s\.whatsapp\.net|lid|g\.us)$/.test(msg.key.remoteJid || "")
      )
        return;
      const group = msg.key.remoteJid.endsWith("@g.us");
      const text = group ? textOf(msg.message) : "";
      if (group && !text) return;
      const id =
        msg.key.remoteJid +
        ":" +
        (msg.key.participant || "") +
        ":" +
        msg.key.id +
        (group ? ":" + createHash("sha256").update(text).digest("hex") : "");
      if (seen.has(id)) return;
      const accepted = (group ? moderationQueue : queue).add(async () => {
        if (stopping) return;
        try {
          await handleIncomingMessage(sock, db, msg, {
            featureQueue: queue,
            edited,
          });
        } catch (err) {
          console.error(group ? "[moderation]" : "[message]", err.message);
          // Avoid amplifying group spam with repeated failure notifications.
          if (!group)
            await sock
              .sendMessage(msg.key.remoteJid, {
                text: "⚠️ Terjadi kesalahan. Coba lagi nanti.",
              })
              .catch(() => {});
        }
      });
      if (accepted) {
        seen.set(id, true);
        if (seen.size > 5000) seen.delete(seen.keys().next().value);
      } else
        console.warn(
          group
            ? "[moderation] Antrean penuh"
            : "[queue] Penuh, pesan dilewati",
        );
    }
    current.ev.on("messages.upsert", ({ messages = [], type }) => {
      if (type !== "notify" || stopping) return;
      for (const msg of messages) {
        if (msg?.key?.fromMe) {
          if (!msg.message || msg.message.protocolMessage) continue;
          if (consumeBotSentId(msg.key.id)) continue;
          recordOwnerActivity();
          if (isSelfCommandMessage(msg.message)) {
            enqueue(msg);
          }
          continue;
        }
        const selfIds = [current.user?.id, current.user?.lid]
          .map((id) => id && id.split("@")[0].split(":")[0])
          .filter(Boolean);
        const senderIdentities = [
          msg?.key?.remoteJid,
          msg?.key?.remoteJidAlt,
          msg?.key?.participant,
          msg?.key?.participantAlt,
        ];
        const isFromBotOwnNumber = senderIdentities.some(
          (id) => id && selfIds.includes(id.split("@")[0].split(":")[0]),
        );
        if (
          msg?.message &&
          msg.key.remoteJid?.endsWith("@g.us") &&
          isFromBotOwnNumber
        ) {
          recordOwnerActivity();
        }
        enqueue(msg);
      }
    });
    current.ev.on("presence.update", (event) => {
      if (stopping) return;
      handlePresenceEvent(event, [current.user?.id, current.user?.lid]);
    });
    current.ev.on("group-participants.update", (event) => {
      if (stopping || event.action !== "add") return;
      if (
        !queue.add(() =>
          stopping
            ? undefined
            : handleGroupWelcome(sock, db, event, recentWelcomes),
        )
      )
        console.warn("[welcome] Antrean penuh");
    });
    current.ev.on("messages.update", (updates) => {
      if (stopping) return;
      for (const { key, update } of updates) {
        if (key.remoteJid?.endsWith("@g.us") && update.message)
          enqueue({ key, message: update.message }, true);
      }
    });
  }
  function scheduleReconnect() {
    if (stopping || reconnectTimer) return;
    const delay = Math.min(60000, 3000 * 2 ** Math.min(attempts++, 5));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect().catch((err) => {
        console.error("[reconnect]", err.message);
        scheduleReconnect();
      });
    }, delay);
  }
  try {
    await connect();
  } catch (err) {
    shutdown();
    throw err;
  }
  return {
    get socket() {
      return sock;
    },
    shutdown,
    queue,
    moderationQueue,
  };
}
module.exports = { startBot };
