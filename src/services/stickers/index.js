const { createCanvas } = require("@napi-rs/canvas");
const sharp = require("sharp");
const fs = require("fs");
const { execFile } = require("child_process");
const execFileAsync = require("util").promisify(execFile);
const { downloadMedia, ffmpegPath } = require("../media/index");
const { randomUUID } = require("crypto");
const path = require("path");

const { TEMP_DIR } = require("../../config/paths");

function getTempDir() {
  return TEMP_DIR;
}

function ensureTempDir() {
  const tempDir = getTempDir();
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }
  return tempDir;
}

function parseColor(text) {
  const colors = {
    r: "#FF0000",
    red: "#FF0000",
    b: "#0066FF",
    blue: "#0066FF",
    g: "#00CC00",
    green: "#00CC00",
    y: "#FFCC00",
    yellow: "#FFCC00",
    p: "#FF69B4",
    pink: "#FF69B4",
    v: "#9932CC",
    purple: "#9932CC",
    violet: "#9932CC",
    o: "#FF8C00",
    orange: "#FF8C00",
  };
  let color = "#000000";
  const content = text
    .replace(
      /(?:^|\s)-(red|blue|green|yellow|pink|purple|violet|orange|[rbgypvo])(?=\s|$)/gi,
      (_, flag) => {
        color = colors[flag.toLowerCase()] || color;
        return " ";
      },
    )
    .trim();
  return {
    text: content,
    color,
    bgColor: color === "#FFCC00" ? "#000000" : "#FFFFFF",
  };
}

function wrapText(ctx, text, maxWidth) {
  const words = text.split(" ");
  const lines = [];
  let currentLine = "";
  for (const word of words) {
    const testLine = currentLine ? currentLine + " " + word : word;
    const metrics = ctx.measureText(testLine);
    if (metrics.width > maxWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines;
}

function hexToRgb(hex) {
  const num = parseInt(hex.replace("#", ""), 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

// Gaya "brat": background warna polos (nggak gradasi/border kayak dulu),
// teks tebal huruf kecil semua, dan pinggiran tulisannya di-blur dikit
// biar keliatan agak "smudge" -- ciri khas meme brat itu.
//
// Cara kerjanya 2 lapis:
// 1. Gambar teksnya doang di kanvas transparan.
// 2. Blur lapisan teks itu pake sharp (background nggak ikut buram).
// 3. Tempel lapisan teks yang udah blur di atas background warna polos.
async function renderBratFrame({ revealedText, color, bgColor, fontSize }) {
  const canvas = createCanvas(512, 512);
  const ctx = canvas.getContext("2d");
  ctx.font = `${fontSize}px Arial`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;

  const lines = wrapText(ctx, revealedText, 440);
  const lineHeight = fontSize + 14;
  const startY = 85;

  ctx.save();

  ctx.scale(0.68, 1);

  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], 59, startY + i * lineHeight);
  }

  ctx.restore();

  const textLayer = canvas.toBuffer("image/png");
  const blurredText = revealedText
    ? await sharp(textLayer).blur(3).toBuffer()
    : textLayer;

  const { r, g, b } = hexToRgb(bgColor);
  return sharp({
    create: {
      width: 512,
      height: 512,
      channels: 4,
      background: { r, g, b, alpha: 1 },
    },
  })
    .composite([{ input: blurredText }])
    .png()
    .toBuffer();
}

function cleanupFrames(framesDir) {
  try {
    if (fs.existsSync(framesDir)) {
      fs.rmSync(framesDir, { recursive: true, force: true });
    }
  } catch (e) {
    console.error("[sticker] cleanup error:", e.message);
  }
}

async function handleStickerW(sock, from, text) {
  await sock.sendPresenceUpdate("composing", from);

  const rawText = text.trim().replace(/^\.sticker\s*/i, "");
  const { text: textContentRaw, color, bgColor } = parseColor(rawText);

  if (!textContentRaw)
    return sock.sendMessage(from, {
      text: "Teks stiker harus 1–200 karakter.",
    });
  if (textContentRaw.length > 200)
    return sock.sendMessage(from, {
      text: "Maksimal 200 karakter untuk teks stiker.",
    });

  // Ala "brat": semua huruf kecil.
  const textContent = textContentRaw.toLowerCase();
  const words = textContent.split(/\s+/).filter(Boolean);

  const tempBase = ensureTempDir();
  const timestamp = randomUUID();
  const framesDir = path.join(tempBase, `frames_${timestamp}`);
  const outputVideo = path.join(tempBase, `${timestamp}_anim.webp`);

  fs.mkdirSync(framesDir, { recursive: true });

  const fps = 24;
  const fontSize = Math.max(
    24,
    Math.min(100, Math.floor(600 / Math.sqrt(textContent.length))),
  );

  // Timing kemunculan kata satu per satu (bukan fade semua sekaligus):
  // - initialDelayMs: jeda sebelum kata pertama muncul
  // - perWordMs: jarak waktu antar kata muncul
  // - holdAfterMs: teks lengkap "diam" sebentar sebelum stiker loop lagi
  const initialDelayMs = 250;
  const holdAfterMs = 900;
  const maxDurationMs = 8000; // biar teks kepanjangan nggak bikin video kelamaan
  let perWordMs = 450;

  let totalDurationMs = initialDelayMs + perWordMs * words.length + holdAfterMs;
  if (totalDurationMs > maxDurationMs) {
    totalDurationMs = maxDurationMs;
    perWordMs = (maxDurationMs - initialDelayMs - holdAfterMs) / words.length;
  }

  const totalFrames = Math.ceil((totalDurationMs / 1000) * fps);

  try {
    const renderedCache = new Map();
    for (let frame = 0; frame < totalFrames; frame++) {
      const frameTime = (frame / fps) * 1000;

      let revealedCount = 0;
      if (frameTime >= initialDelayMs) {
        revealedCount =
          Math.floor((frameTime - initialDelayMs) / perWordMs) + 1;
      }
      revealedCount = Math.min(revealedCount, words.length);

      let frameBuffer = renderedCache.get(revealedCount);
      if (!frameBuffer) {
        const revealedText = words.slice(0, revealedCount).join(" ");
        frameBuffer = await renderBratFrame({
          revealedText,
          color,
          bgColor,
          fontSize,
        });
        renderedCache.set(revealedCount, frameBuffer);
      }

      const framePath = path.join(
        framesDir,
        `frame_${String(frame).padStart(5, "0")}.png`,
      );
      fs.writeFileSync(framePath, frameBuffer);
    }
  } catch (err) {
    console.error("[sticker] gagal render frame:", err.message);
    cleanupFrames(framesDir);
    await sock.sendMessage(from, {
      text: "Gagal membuat sticker animasi (render gagal).",
    });
    return;
  }

  const frameFiles = fs
    .readdirSync(framesDir)
    .filter((f) => f.startsWith("frame_") && f.endsWith(".png"))
    .sort();

  if (frameFiles.length === 0) {
    await sock.sendMessage(from, {
      text: "Gagal membuat sticker animasi (tidak ada frame).",
    });
    cleanupFrames(framesDir);
    return;
  }

  try {
    await execFileAsync(
      ffmpegPath(),
      [
        "-y",
        "-framerate",
        String(fps),
        "-i",
        path.join(framesDir, "frame_%05d.png"),
        "-c:v",
        "libwebp",
        "-q:v",
        "60",
        "-loop",
        "0",
        "-vf",
        "scale=512:512",
        "-an",
        "-f",
        "webp",
        outputVideo,
      ],
      { timeout: 60000 },
    );
    const sticker = fs.readFileSync(outputVideo);
    if (sticker.length > 1024 * 1024) throw new Error("Stiker melebihi 1 MB");
    await sock.sendMessage(from, { sticker });
  } catch (err) {
    console.error("[sticker]", err.message);
    await sock.sendMessage(from, {
      text: "Gagal membuat stiker animasi. Coba teks lebih pendek.",
    });
  } finally {
    cleanupFrames(framesDir);
    fs.rmSync(outputVideo, { force: true });
  }
}

async function handleStickerImage(sock, from, msg) {
  await sock.sendPresenceUpdate("composing", from);

  try {
    const buffer = await downloadMedia(msg, sock);
    const sticker = await sharp(buffer, { limitInputPixels: 25000000 })
      .resize(512, 512, {
        fit: "contain",
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .webp()
      .toBuffer();

    await sock.sendMessage(from, { sticker });
  } catch (err) {
    console.error("[sticker] handleStickerImage error:", err.message);
    await sock.sendMessage(from, { text: "Gagal membuat sticker." });
  }
}

async function handleStickerVid(sock, from, msg) {
  await sock.sendPresenceUpdate("composing", from);

  const tempBase = ensureTempDir();
  const timestamp = randomUUID();
  const inputPath = path.join(tempBase, `${timestamp}.mp4`);
  const outputPath = path.join(tempBase, `${timestamp}.webp`);

  try {
    const buffer = await downloadMedia(msg, sock);
    fs.writeFileSync(inputPath, buffer);
  } catch (err) {
    console.error("[sticker] gagal download video:", err.message);
    await sock.sendMessage(from, {
      text: "Gagal mengunduh videonya, coba kirim ulang.",
    });
    return;
  }

  try {
    await execFileAsync(
      ffmpegPath(),
      [
        "-y",
        "-i",
        inputPath,
        "-t",
        "5",
        "-c:v",
        "libwebp",
        "-q:v",
        "50",
        "-vf",
        "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,fps=12",
        "-loop",
        "0",
        "-an",
        outputPath,
      ],
      { timeout: 60000 },
    );
    const sticker = fs.readFileSync(outputPath);
    if (sticker.length > 1024 * 1024) throw new Error("Stiker melebihi 1 MB");
    await sock.sendMessage(from, { sticker });
  } catch (err) {
    console.error("[sticker-video]", err.message);
    await sock.sendMessage(from, {
      text: "Gagal membuat stiker video. Coba video lebih sederhana.",
    });
  } finally {
    fs.rmSync(inputPath, { force: true });
    fs.rmSync(outputPath, { force: true });
  }
}

async function handleStickerInfo(sock, from) {
  await sock.sendPresenceUpdate("composing", from);
  await sock.sendMessage(from, {
    text: `➤ 🎥 .stickervid [dari video]
➤ 🖼️ .stickerimage [dari gambar]
➤ 🎭 .sticker [dari teks]

Contoh: .sticker info mabar`,
  });
}

module.exports = {
  ensureTempDir,
  handleStickerW,
  handleStickerImage,
  handleStickerVid,
  handleStickerInfo,
  parseColor,
};
