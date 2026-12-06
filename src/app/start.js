require("dotenv").config({
  path: require("../config/paths").ENV_PATH,
  quiet: true,
});

const REQUIRED_ENV = ["OWNER"];
const missing = REQUIRED_ENV.filter((key) => !process.env[key]?.trim());
if (missing.length > 0) {
  console.error(`❌ Env var wajib belum diset: ${missing.join(", ")}`);
  console.error("   Cek file .env (lihat .env.example sebagai contoh).");
  process.exit(1);
}

const { startBot } = require("../infrastructure/whatsapp/connection");

// Jaring pengaman terakhir: kalau ada promise rejection atau exception
// yang lolos dari try/catch di src/app/router.js, log dulu daripada bot
// mati diam-diam tanpa jejak.
process.on("unhandledRejection", (reason) => {
  console.error(
    "⚠️  Unhandled Rejection:",
    reason instanceof Error ? reason.message : reason || "Unknown rejection",
  );
});
process.on("uncaughtException", (err) => {
  console.error("⚠️  Uncaught Exception:", err);
  process.exit(1);
});

startBot().catch((err) => {
  console.error("Startup gagal:", err.message);
  process.exitCode = 1;
});
