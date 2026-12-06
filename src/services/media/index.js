const { downloadMediaMessage } = require("@whiskeysockets/baileys");
const { Agent } = require("undici");
const logger = require("pino")({ level: "silent" });
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;
function ffmpegPath() {
  return process.env.FFMPEG_PATH || require("ffmpeg-static") || "ffmpeg";
}
async function downloadMedia(
  msg,
  sock,
  { downloader = downloadMediaMessage, timeoutMs = 30000 } = {},
) {
  const content = Object.values(msg.message || {}).find(
    (v) => v && typeof v === "object" && v.fileLength !== undefined,
  );
  if (Number(content?.fileLength || 0) > MAX_MEDIA_BYTES)
    throw new Error("Media maksimal 16 MB");
  const dispatcher = new Agent({
    headersTimeout: timeoutMs,
    bodyTimeout: timeoutMs,
  });
  let stream;
  let expired = false;
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      const err = new Error("Media download timeout");
      stream?.destroy(err);
      dispatcher.destroy().catch(() => {});
      reject(err);
    }, timeoutMs);
  });
  try {
    const pending = downloader(
      msg,
      "stream",
      { options: { dispatcher } },
      { logger, reuploadRequest: sock.updateMediaMessage },
    ).then((result) => {
      if (expired) result.destroy();
      return result;
    });
    stream = await Promise.race([pending, deadline]);
    const chunks = [];
    let size = 0;
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > MAX_MEDIA_BYTES) throw new Error("Media maksimal 16 MB");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(timer);
    stream?.destroy();
    await dispatcher.destroy();
  }
}
module.exports = { downloadMedia, ffmpegPath, MAX_MEDIA_BYTES };
