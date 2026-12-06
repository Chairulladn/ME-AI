const fs = require("fs");
const { DEFAULT_DATABASE_PATH } = require("../config/paths");

const MAX_HISTORY = 20;

function getDbPath() {
  return process.env.DATABASE_PATH || DEFAULT_DATABASE_PATH;
}

// Preserve the namespace: a WhatsApp LID is not a phone number.
function normalizeIdentity(value) {
  if (typeof value !== "string") return null;
  const match = value
    .trim()
    .match(/^(\d+)(?::\d+)?(?:@(s\.whatsapp\.net|lid))?$/i);
  return match
    ? match[1] + "@" + (match[2]?.toLowerCase() || "s.whatsapp.net")
    : null;
}
function extractOwnerNumbers() {
  return new Set(
    (process.env.OWNER || "").split(",").map(normalizeIdentity).filter(Boolean),
  );
}
const OWNER_NUMBERS = {
  has(value) {
    return extractOwnerNumbers().has(value);
  },
  get size() {
    return extractOwnerNumbers().size;
  },
  [Symbol.iterator]() {
    return extractOwnerNumbers()[Symbol.iterator]();
  },
};
function checkOwner(identities) {
  const owners = extractOwnerNumbers();
  return (Array.isArray(identities) ? identities : [identities]).some(
    (identity) => {
      const normalized = normalizeIdentity(identity);
      return normalized !== null && owners.has(normalized);
    },
  );
}

function resolveUserJid(db, remoteJid, remoteJidAlt) {
  const primary = normalizeIdentity(remoteJid) || remoteJid;
  const alt = normalizeIdentity(remoteJidAlt);
  if (!db?.users || typeof db.users !== "object") return primary;
  if (db.users[remoteJid]) return remoteJid;
  if (primary && db.users[primary]) return primary;
  if (remoteJidAlt && db.users[remoteJidAlt]) return remoteJidAlt;
  if (alt && db.users[alt]) return alt;
  return remoteJid;
}

function loadDatabase() {
  const dbPath = getDbPath();
  try {
    const raw = fs.readFileSync(dbPath, "utf-8");
    const db = JSON.parse(raw);
    if (
      !db ||
      typeof db !== "object" ||
      !db.users ||
      typeof db.users !== "object" ||
      Array.isArray(db.users)
    ) {
      throw new Error("Invalid database schema");
    }
    return db;
  } catch (err) {
    // Refuse to overwrite unreadable/corrupt data.
    if (err.code !== "ENOENT") {
      console.error(
        "⚠️  database.json rusak/tidak terbaca, startup dihentikan:",
        err.message,
      );
    }
    if (err.code !== "ENOENT") throw err;
    return { users: {} };
  }
}

let tempCounter = 0;

// Tulis atomik: tulis ke file sementara dulu lalu rename.
// Ini mencegah database.json korup kalau proses mati/crash
// persis di tengah proses fs.writeFileSync.
function saveDatabase(db) {
  const dbPath = getDbPath();
  const tmpPath = `${dbPath}.${process.pid}.${++tempCounter}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2));
    try {
      fs.renameSync(tmpPath, dbPath);
    } catch (renameErr) {
      if (renameErr.code === "EPERM" || renameErr.code === "EBUSY") {
        fs.copyFileSync(tmpPath, dbPath);
        fs.unlinkSync(tmpPath);
      } else {
        throw renameErr;
      }
    }
  } catch (err) {
    console.error("❌ Gagal menyimpan database:", err.message);
    try {
      fs.unlinkSync(tmpPath);
    } catch (_) {
      /* ignore */
    }
    throw err;
  }
}

function getUser(db, remoteJid) {
  if (
    !db.users[remoteJid] ||
    typeof db.users[remoteJid] !== "object" ||
    Array.isArray(db.users[remoteJid])
  ) {
    db.users[remoteJid] = {
      chat: 0,
      greeted: false,
      ownerGreeted: false,
      menuHintShown: false,
      name: "Tanpa Nama",
      history: [],
    };
  }
  const user = db.users[remoteJid];
  user.chat = Number.isSafeInteger(user.chat) ? user.chat : 0;
  user.history = Array.isArray(user.history)
    ? user.history
        .filter(
          (m) =>
            m &&
            ["user", "assistant"].includes(m.role) &&
            typeof m.content === "string",
        )
        .slice(-MAX_HISTORY)
    : [];
  return user;
}

function incrementChat(db, remoteJid) {
  const user = getUser(db, remoteJid);
  user.chat += 1;
  return user;
}

function updateUserName(db, remoteJid, name) {
  const user = getUser(db, remoteJid);
  if (name) user.name = name;
  return user;
}

function pushHistory(db, remoteJid, role, content) {
  const user = getUser(db, remoteJid);
  if (!user.history) user.history = [];
  user.history.push({ role, content });
  if (user.history.length > MAX_HISTORY) {
    user.history = user.history.slice(-MAX_HISTORY);
  }
  return user;
}

function resetDatabase() {
  const db = { users: {} };
  saveDatabase(db);
  return db;
}

module.exports = {
  loadDatabase,
  saveDatabase,
  getUser,
  incrementChat,
  updateUserName,
  pushHistory,
  resetDatabase,
  checkOwner,
  extractOwnerNumbers,
  OWNER_NUMBERS,
  normalizeIdentity,
  resolveUserJid,
};
