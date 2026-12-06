const axios = require("axios");
const { downloadMedia, ffmpegPath } = require("../media/index");
const { execFile } = require("child_process");
const { promisify } = require("util");
const fs = require("fs/promises");
const os = require("os");
const path = require("path");

const execFileAsync = promisify(execFile);

async function handleVoice(sock, from, msg, onTranscript) {
  let tempDir;
  let transcript;

  try {
    await sock.sendPresenceUpdate("recording", from);

    if (!process.env.GROQ_API_KEY) {
      throw new Error("GROQ_API_KEY belum ada");
    }

    if (Number(msg.message.audioMessage?.seconds || 0) > 120) {
      await sock.sendMessage(from, {
        text: "⚠️ Voice note terlalu panjang (maksimal 120 detik).",
      });
      return;
    }
    const audio = await downloadMedia(msg, sock);

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "mebot-vn-"));
    const input = path.join(tempDir, "voice.ogg");
    const output = path.join(tempDir, "voice.mp3");

    await fs.writeFile(input, audio);

    await execFileAsync(
      ffmpegPath(),
      [
        "-y",
        "-i",
        input,
        "-t",
        "120",
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        output,
      ],
      { timeout: 30000 },
    );

    const mp3 = await fs.readFile(output);

    // FormData dan Blob tersedia di Node.js 24.
    const form = new FormData();
    form.append("file", new Blob([mp3], { type: "audio/mpeg" }), "voice.mp3");
    form.append("model", process.env.STT_MODEL || "whisper-large-v3-turbo");
    form.append("language", "id");
    form.append("temperature", "0");
    form.append(
      "prompt",
      "Percakapan bahasa Indonesia sehari-hari. Nama bot ME-BOT, dibuat oleh Chairul.",
    );

    const result = await axios.post(
      "https://api.groq.com/openai/v1/audio/transcriptions",
      form,
      {
        headers: {
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        },
        timeout: 60000,
      },
    );

    transcript = result.data?.text?.trim();

    if (!transcript) {
      await sock.sendMessage(from, {
        text: "⚠️ Suara belum berhasil dikenali.",
      });
      return;
    }

    console.log("[voice] transkripsi berhasil");
  } catch (err) {
    console.error("[voice] error:", err.response?.data || err.message);

    await sock.sendMessage(from, {
      text: "⚠️ Gagal memahami voice note. Coba kirim ulang.",
    });
  } finally {
    if (tempDir) {
      await fs
        .rm(tempDir, {
          recursive: true,
          force: true,
        })
        .catch(() => {});
    }
  }
  if (transcript) {
    try {
      await onTranscript(transcript);
    } catch (err) {
      console.error("[voice-chat] balasan gagal:", err.message);
      await sock.sendMessage(from, {
        text: "Suara lu sudah terbaca, tapi balasannya belum berhasil dikirim. Coba lagi, ya.",
      });
    }
  }
}

module.exports = { handleVoice };
