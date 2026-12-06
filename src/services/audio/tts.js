const { MsEdgeTTS, OUTPUT_FORMAT } = require("msedge-tts");

const { ffmpegPath } = require("../media/index");
const { execFile } = require("child_process");
const { promisify } = require("util");
const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const { prepareSpeech, splitSpeech, prosody, escapeXml } = require("./speech");

const execFileAsync = promisify(execFile);

async function handleTts(sock, from, text, options = {}) {
  const message = text
    .trim()
    .replace(/^\.suara\b\s*/i, "")
    .trim();

  if (!message) {
    await sock.sendMessage(from, {
      text: "Contoh: .suara hai, ada yang bisa gue bantu?",
    });
    return false;
  }

  const limit = options.aiReply ? 2000 : 500;
  if (message.length > limit) {
    if (!options.aiReply)
      await sock.sendMessage(from, {
        text: `Maksimal ${limit} karakter untuk .suara.`,
      });
    return false;
  }

  let tempDir;
  let tts;

  try {
    const spoken = prepareSpeech(message);
    if (!spoken) {
      await sock.sendMessage(from, {
        text: "Teksnya belum punya kata yang bisa dibacakan.",
      });
      return false;
    }
    if (typeof sock.sendPresenceUpdate === "function") {
      await sock.sendPresenceUpdate("recording", from).catch(() => {});
    }
    const settings = prosody();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "mebot-tts-"));

    tts = options.createTts
      ? options.createTts()
      : new MsEdgeTTS({
          connectionTimeoutMs: 10000,
          synthesisTimeoutMs: 30000,
        });
    await tts.setMetadata(
      process.env.TTS_VOICE || "id-ID-ArdiNeural",
      OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3 ||
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
    );
    const inputs = [];
    const chunks = splitSpeech(spoken);
    for (let i = 0; i < chunks.length; i++) {
      const chunkDir = path.join(tempDir, `part-${i}`);
      await fs.mkdir(chunkDir);
      const { audioFilePath } = await tts.toFile(
        chunkDir,
        escapeXml(chunks[i]),
        settings,
      );
      inputs.push("-i", audioFilePath);
    }

    const voiceOutput = path.join(tempDir, "suara.ogg");
    const voiceFilter =
      "highpass=f=70,lowpass=f=12000,loudnorm=I=-16:TP=-1.5:LRA=11";

    await execFileAsync(
      ffmpegPath(),
      [
        "-y",
        ...inputs,
        ...(chunks.length > 1
          ? [
              "-filter_complex",
              `${chunks.map((_, i) => `[${i}:a]apad=pad_dur=0.18[p${i}];`).join("")}${chunks.map((_, i) => `[p${i}]`).join("")}concat=n=${chunks.length}:v=0:a=1,${voiceFilter}[a]`,
              "-map",
              "[a]",
            ]
          : ["-af", voiceFilter]),
        "-c:a",
        "libopus",
        "-application",
        "voip",
        "-b:a",
        "48k",
        "-ar",
        "48000",
        "-ac",
        "1",
        voiceOutput,
      ],
      { timeout: 30000 },
    );

    const voiceAudio = await fs.readFile(voiceOutput);

    await sock.sendMessage(from, {
      audio: voiceAudio,
      mimetype: "audio/ogg; codecs=opus",
      ptt: true,
    });

    console.log("[tts] berhasil membuat audio");
    return true;
  } catch (err) {
    console.error("[tts] error:", err.message);

    await sock.sendMessage(from, {
      text: "Suara belum berhasil dibuat. Coba lagi sebentar, ya.",
    });
    return false;
  } finally {
    try {
      tts?.close();
    } catch (_) {
      /* Still clean temporary audio. */
    }
    if (tempDir) {
      await fs
        .rm(tempDir, {
          recursive: true,
          force: true,
        })
        .catch(() => {});
    }
  }
}

module.exports = { handleTts };
