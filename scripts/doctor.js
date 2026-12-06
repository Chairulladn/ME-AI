require("dotenv").config({
  path: require("../src/config/paths").ENV_PATH,
  quiet: true,
});
const { execFileSync } = require("child_process");
let failed = false;
try {
  const speech = require("../src/services/audio/speech").prosody();
  console.log(
    `TTS: ${process.env.TTS_VOICE || "id-ID-ArdiNeural"}, rate=${speech.rate}, pitch=${speech.pitch}`,
  );
} catch (err) {
  failed = true;
  console.error(err.message);
}
for (const key of ["OWNER", "GROQ_API_KEY", "OPENROUTER_API_KEY"]) {
  const ok = Boolean(process.env[key]?.trim());
  console.log(key + ": " + (ok ? "configured" : "missing"));
  if (!ok) failed = true;
}
for (const name of [
  "@whiskeysockets/baileys",
  "sharp",
  "@napi-rs/canvas",
  "msedge-tts",
]) {
  try {
    require(name);
    console.log(name + ": OK");
  } catch (err) {
    failed = true;
    console.error(name + ": " + err.message);
  }
}
try {
  console.log(
    execFileSync(
      require("../src/services/media/index").ffmpegPath(),
      ["-version"],
      {
        encoding: "utf8",
        timeout: 10000,
      },
    ).split("\n")[0],
  );
} catch (err) {
  failed = true;
  console.error("FFmpeg: " + err.message);
}
process.exitCode = failed ? 1 : 0;
