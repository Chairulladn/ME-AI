const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mebot-tests-"));
process.env.DATABASE_PATH = path.join(dir, "database.json");
process.env.OWNER = "628111,142339578306678@lid";
const dbLib = require("../../src/storage/database");
const { createQueue } = require("../../src/shared/queue");
const { handleResetdb } = require("../../src/features/private/ownerCommands");
const { startBot } = require("../../src/infrastructure/whatsapp/connection");
const { startsWithCommand } = require("../../src/shared/messages");
const {
  parseColor,
  handleStickerW,
} = require("../../src/services/stickers/index");
const {
  downloadMedia,
  MAX_MEDIA_BYTES,
} = require("../../src/services/media/index");
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("queue preserves order, bounds load and recovers after failure", async () => {
  const values = [];
  const errors = [];
  const q = createQueue({
    maxPending: 2,
    onError: (e) => errors.push(e.message),
  });
  assert.equal(
    q.add(async () => {
      await new Promise((r) => setTimeout(r, 10));
      values.push(1);
      throw Error("expected");
    }),
    true,
  );
  assert.equal(
    q.add(() => values.push(2)),
    true,
  );
  assert.equal(
    q.add(() => values.push(3)),
    false,
  );
  await q.idle();
  assert.deepEqual(values, [1, 2]);
  assert.deepEqual(errors, ["expected"]);
  assert.equal(q.pending, 0);
});

test("command matching respects boundaries and whitespace", () => {
  for (const value of [".ai", " .AI halo ", ".ai\nhello"])
    assert.equal(startsWithCommand(value, ".ai"), true);
  for (const value of [".air", ".aikido", "hello .ai"])
    assert.equal(startsWithCommand(value, ".ai"), false);
});

test("reset updates live database and denies unauthorized requests", async () => {
  const db = { users: { old: { chat: 9 } } };
  let saved;
  const sock = { sendMessage: async () => {} };
  await handleResetdb(sock, "chat", "unknown", db, (value) => {
    saved = value;
  });
  assert.equal(saved, undefined);
  await handleResetdb(sock, "chat", "628111", db, (value) => {
    saved = value;
  });
  assert.deepEqual(db.users, {});
  assert.deepEqual(saved, { users: {} });
  assert.equal(db.revision, 1);
});

test("database refuses corrupt files and keeps bounded history", () => {
  fs.writeFileSync(process.env.DATABASE_PATH, "broken");
  assert.throws(() => dbLib.loadDatabase());
  assert.equal(fs.readFileSync(process.env.DATABASE_PATH, "utf8"), "broken");
  const db = { users: {} };
  for (let i = 0; i < 24; i++)
    dbLib.pushHistory(db, "test", i % 2 ? "assistant" : "user", String(i));
  assert.equal(db.users.test.history.length, 20);
  dbLib.saveDatabase(db);
  assert.deepEqual(dbLib.loadDatabase(), db);
});

test("batch messages are all processed and duplicate/history events ignored", async () => {
  const jid = "628222@s.whatsapp.net";
  dbLib.saveDatabase({
    users: { [jid]: { greeted: true, chat: 0, history: [] } },
  });
  const sent = [];
  const ev = new EventEmitter();
  const bot = await startBot({
    registerSignals: false,
    authState: async () => ({ state: {}, saveCreds: async () => {} }),
    getVersion: async () => ({ version: [1, 2, 3] }),
    makeSocket: () => ({
      ev,
      end() {},
      sendPresenceUpdate: async () => {},
      sendMessage: async (_, value) => sent.push(value),
    }),
  });
  try {
    const messages = ["1", "2"].map((id) => ({
      key: { id, remoteJid: jid },
      message: { ephemeralMessage: { message: { conversation: "/menu" } } },
    }));
    ev.emit("messages.upsert", { type: "append", messages });
    ev.emit("messages.upsert", { type: "notify", messages });
    ev.emit("messages.upsert", { type: "notify", messages });
    await bot.queue.idle();
    assert.equal(
      sent.filter((value) => value.text.includes("*Fitur tersedia*")).length,
      2,
    );
    assert.equal(
      sent.filter((value) => value.text.includes("ketik /menu")).length,
      1,
    );
    assert.equal(dbLib.loadDatabase().users[jid].chat, 2);
  } finally {
    bot.shutdown();
  }
});

test("oversized media is rejected before downloading", async () => {
  await assert.rejects(
    downloadMedia(
      { message: { imageMessage: { fileLength: MAX_MEDIA_BYTES + 1 } } },
      {},
    ),
    /16 MB/,
  );
});

test("sticker flags preserve words and animation encodes valid WebP", async () => {
  assert.equal(parseColor("redemption bluebird").text, "redemption bluebird");
  assert.equal(parseColor("hello -r").color, "#FF0000");
  let output;
  await handleStickerW(
    {
      sendPresenceUpdate: async () => {},
      sendMessage: async (_, value) => {
        output = value;
      },
    },
    "test",
    ".sticker halo",
  );
  assert.ok(Buffer.isBuffer(output.sticker), JSON.stringify(output));
  assert.equal(output.sticker.toString("ascii", 8, 12), "WEBP");
  const metadata = await require("sharp")(output.sticker, {
    animated: true,
  }).metadata();
  assert.equal(metadata.width, 512);
  assert.ok(metadata.pages > 1);
});

test("AI keeps ordered context, handles provider errors, and rejects oversized voice prompts", async () => {
  const axios = require("axios");
  const original = axios.post;
  const previousKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test-only";
  const { handleAi } = require("../../src/services/ai/client");
  const db = { users: { chat: { history: [], name: "Test" } } };
  const sent = [];
  const sock = {
    sendPresenceUpdate: async () => {},
    sendMessage: async (_, value) => {
      sent.push(value);
      return { key: {} };
    },
  };
  let calls = 0;
  try {
    axios.post = async (_, body) => {
      calls++;
      assert.equal(body.messages.at(-1).content, "halo");
      return { data: { choices: [{ message: { content: "hai" } }] } };
    };
    const answer = await handleAi(
      sock,
      "chat",
      " .AI halo ",
      false,
      {},
      false,
      db,
      () => {},
    );
    assert.equal(answer, "hai");
    assert.deepEqual(
      db.users.chat.history.map((m) => m.role),
      ["user", "assistant"],
    );
    const result = await handleAi(
      sock,
      "chat",
      ".ai " + "x".repeat(4001),
      false,
      {},
      false,
      db,
      () => {},
      { voiceReply: true },
    );
    assert.equal(result, undefined);
    assert.equal(calls, 1);
    axios.post = async () => {
      throw Error("provider unavailable");
    };
    await handleAi(sock, "chat", ".ai halo", false, {}, false, db, () => {});
    assert.equal(db.users.chat.history.length, 2);
    assert.match(sent.at(-1).text, /bermasalah/);
  } finally {
    axios.post = original;
    if (previousKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousKey;
  }
});

test("rate limit expires without blocking another user", () => {
  const { checkLimit } = require("../../src/shared/rateLimiter");
  const original = Date.now;
  let time = 1000;
  Date.now = () => time;
  try {
    assert.equal(
      checkLimit("limit-a", { max: 1, windowMs: 1000 }).allowed,
      true,
    );
    assert.equal(
      checkLimit("limit-a", { max: 1, windowMs: 1000 }).retryAfterMs,
      1000,
    );
    assert.equal(
      checkLimit("limit-b", { max: 1, windowMs: 1000 }).allowed,
      true,
    );
    time = 2000;
    assert.equal(
      checkLimit("limit-a", { max: 1, windowMs: 1000 }).allowed,
      true,
    );
  } finally {
    Date.now = original;
  }
});

test("media enforces streaming limits even without declared size and bounds stalled downloads", async () => {
  const { Readable } = require("node:stream");
  const msg = { message: { imageMessage: {} } };
  const downloader = async () =>
    Readable.from([Buffer.alloc(MAX_MEDIA_BYTES), Buffer.from("x")]);
  await assert.rejects(downloadMedia(msg, {}, { downloader }), /16 MB/);
  const data = await downloadMedia(
    msg,
    {},
    { downloader: async () => Readable.from([Buffer.from("hello")]) },
  );
  assert.equal(data.toString(), "hello");
  await assert.rejects(
    downloadMedia(
      msg,
      {},
      { downloader: () => new Promise(() => {}), timeoutMs: 20 },
    ),
    /timeout/,
  );
});

test("LID owner works with phone alternate JID, without crossing identity namespaces", async () => {
  const lid = "142339578306678@lid";
  assert.equal(dbLib.checkOwner(lid), true);
  assert.equal(dbLib.checkOwner("142339578306678:3@lid"), true);
  assert.equal(dbLib.checkOwner("142339578306678@s.whatsapp.net"), false);
  assert.equal(dbLib.checkOwner("628111@lid"), false);
  assert.equal(dbLib.checkOwner(["628999@s.whatsapp.net", lid]), true);
  const { handleIncomingMessage } = require("../../src/app/router");
  for (const key of [
    { remoteJid: lid, remoteJidAlt: "628999@s.whatsapp.net" },
    { remoteJid: "628999@s.whatsapp.net", remoteJidAlt: lid },
  ]) {
    const sent = [];
    const db = { users: {} };
    await handleIncomingMessage(
      {
        sendPresenceUpdate: async () => {},
        sendMessage: async (_, value) => sent.push(value),
      },
      db,
      { key, message: { conversation: ".stats" } },
    );
    assert.ok(sent.some((value) => value.text.includes("DASHBOARD")));
    assert.ok(!sent.some((value) => value.text.includes("Access Denied")));
  }
});

test("private chat shows menu hint once, answers plain messages and persists context across reload", async () => {
  const { handleIncomingMessage } = require("../../src/app/router");
  const axios = require("axios");
  const original = axios.post;
  const oldKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test";
  const jid = "628777@s.whatsapp.net";
  const sent = [];
  const requests = [];
  const sock = {
    sendPresenceUpdate: async () => {},
    sendMessage: async (_, value) => {
      sent.push(value);
      return {};
    },
  };
  let db = { users: {} };
  const message = (text) => ({
    key: { remoteJid: jid, id: String(sent.length) },
    pushName: "Teman",
    message: { conversation: text },
  });
  try {
    axios.post = async (_, body) => {
      requests.push(body.messages);
      return {
        data: { choices: [{ message: { content: "Lagi ngobrol sama lu." } }] },
      };
    };
    await handleIncomingMessage(sock, db, message("lagi apa"));
    assert.deepEqual(
      sent.slice(0, 2).map((value) => value.text),
      [
        "ketik /menu untuk lihat semua command",
        "hai gw bot pribadi ada yang bisa dibantu?",
      ],
    );
    assert.equal(requests[0].at(-1).content, "lagi apa");
    assert.equal(
      sent.filter((value) => value.text.includes("ketik /menu")).length,
      1,
    );
    db = dbLib.loadDatabase();
    await handleIncomingMessage(sock, db, message("nama gua siapa?"));
    assert.equal(requests[1].at(-1).content, "nama gua siapa?");
    assert.equal(requests[1][1].content, "lagi apa");
    assert.equal(db.users[jid].history.length, 4);
    await handleIncomingMessage(sock, db, message("/menu"));
    await handleIncomingMessage(sock, db, message(".stats"));
    assert.equal(requests.length, 2);
    assert.ok(sent.some((value) => value.text.includes("Access Denied")));
    await handleIncomingMessage(sock, db, message(".ai halo"));
    assert.equal(requests.at(-1).at(-1).content, "halo");
    assert.equal(
      sent.filter(
        (value) => value.text === "hai gw bot pribadi ada yang bisa dibantu?",
      ).length,
      1,
    );
    assert.equal(
      sent.filter((value) => value.text.includes("ketik /menu")).length,
      1,
    );
  } finally {
    axios.post = original;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = oldKey;
  }
});

test("automatic private AI follows the existing six-per-minute limit", async () => {
  const { handleIncomingMessage } = require("../../src/app/router");
  const axios = require("axios");
  const original = axios.post;
  const oldKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test";
  const jid = "628778@s.whatsapp.net";
  const sent = [];
  let calls = 0;
  const db = { users: {} };
  const sock = {
    sendPresenceUpdate: async () => {},
    sendMessage: async (_, value) => sent.push(value),
  };
  try {
    axios.post = async () => {
      calls++;
      return { data: { choices: [{ message: { content: "hai" } }] } };
    };
    for (let i = 0; i < 7; i++)
      await handleIncomingMessage(sock, db, {
        key: { remoteJid: jid, id: String(i) },
        message: { conversation: "halo" },
      });
    assert.equal(calls, 6);
    assert.match(sent.at(-1).text, /detik/);
    assert.equal(
      sent.filter((value) => value.text.includes("ketik /menu")).length,
      1,
    );
  } finally {
    axios.post = original;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = oldKey;
  }
});

test("owner receives the same plain onboarding and existing chats do not get greeted again", async () => {
  const { handleIncomingMessage } = require("../../src/app/router");
  const sent = [];
  const sock = {
    sendPresenceUpdate: async () => {},
    sendMessage: async (_, value) => sent.push(value),
  };
  const jid = "628111@s.whatsapp.net";
  let db = { users: {} };
  const msg = {
    key: { remoteJid: jid, id: "owner-menu" },
    message: { conversation: "/menu" },
  };
  await handleIncomingMessage(sock, db, msg);
  assert.deepEqual(
    sent.slice(0, 2).map((value) => value.text),
    [
      "ketik /menu untuk lihat semua command",
      "hai gw bot pribadi ada yang bisa dibantu?",
    ],
  );
  assert.ok(!sent.some((value) => /Owner detected|is Active/.test(value.text)));
  db = dbLib.loadDatabase();
  sent.length = 0;
  await handleIncomingMessage(sock, db, msg);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Pengelolaan bot/);
});

test("private chat unifies LID and phone JID history and handles quoted/video media properly", async () => {
  const { handleIncomingMessage } = require("../../src/app/router");
  const axios = require("axios");
  const original = axios.post;
  const oldKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test";
  const phoneJid = "628555@s.whatsapp.net";
  const lidJid = "999888777@lid";
  const sent = [];
  const requests = [];
  const sock = {
    sendPresenceUpdate: async () => {},
    sendMessage: async (_, value) => {
      sent.push(value);
      return {};
    },
  };
  const db = { users: {} };
  try {
    axios.post = async (_, body) => {
      requests.push(body.messages);
      return {
        data: { choices: [{ message: { content: "Siap!" } }] },
      };
    };
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: phoneJid, remoteJidAlt: lidJid, id: "m1" },
      pushName: "Budi",
      message: { conversation: "halo pertama" },
    });
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: lidJid, remoteJidAlt: phoneJid, id: "m2" },
      pushName: "Budi",
      message: { conversation: "halo kedua" },
    });
    assert.equal(Object.keys(db.users).length, 1);
    assert.equal(db.users[phoneJid].chat, 2);
    assert.equal(db.users[phoneJid].history.length, 4);
    assert.equal(
      sent.filter((value) => value.text?.includes("ketik /menu")).length,
      1,
    );

    const beforeCalls = requests.length;
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: phoneJid, id: "m3" },
      message: { videoMessage: { caption: "video biasa" } },
    });
    assert.equal(requests.length, beforeCalls);
    assert.match(sent.at(-1).text, /stickervid/);
  } finally {
    axios.post = original;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = oldKey;
  }
});

test("private auto-reply pauses when owner is online or active within 1 minute, while explicit commands still work", async () => {
  const { handleIncomingMessage } = require("../../src/app/router");
  const {
    recordOwnerPresence,
    recordOwnerActivity,
    resetOwnerPresence,
    shouldBotAutoReply,
  } = require("../../src/shared/ownerPresence");
  const axios = require("axios");
  const original = axios.post;
  const oldKey = process.env.GROQ_API_KEY;
  const oldMinutes = process.env.OWNER_OFFLINE_MINUTES;
  process.env.GROQ_API_KEY = "test";
  delete process.env.OWNER_OFFLINE_MINUTES;
  const userJid = "628444@s.whatsapp.net";
  const ownerJid = "628111@s.whatsapp.net";
  const sent = [];
  let aiCalls = 0;
  const sock = {
    sendPresenceUpdate: async () => {},
    sendMessage: async (_, value) => {
      sent.push(value);
      return {};
    },
  };
  const db = { users: {} };
  try {
    resetOwnerPresence();
    axios.post = async () => {
      aiCalls++;
      return { data: { choices: [{ message: { content: "Halo dari bot" } }] } };
    };

    // 1. Owner is online -> private auto-reply must be paused
    recordOwnerPresence("available", 1000);
    assert.equal(shouldBotAutoReply(2000), false);
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: userJid, id: "p1" },
      message: { conversation: "halo lagi sibuk?" },
    });
    assert.equal(aiCalls, 0);
    assert.equal(sent.length, 0);

    // Explicit command (.ai or /menu) still works while owner is online
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: userJid, id: "p2" },
      message: { conversation: "/menu" },
    });
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /Fitur tersedia/);

    // 2. Owner goes offline -> wait 1 minute (60_000 ms) before bot resumes
    recordOwnerPresence("unavailable", 10_000);
    assert.equal(shouldBotAutoReply(10_000 + 30_000), false);
    assert.equal(shouldBotAutoReply(10_000 + 60_000 + 1), true);

    // 3. Owner manual override (.auto on / .auto off)
    recordOwnerActivity();
    assert.equal(shouldBotAutoReply(), false);
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: ownerJid, id: "p3" },
      message: { conversation: ".auto on" },
    });
    assert.equal(shouldBotAutoReply(), true);
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: userJid, id: "p4" },
      message: { conversation: "tes auto reply jalan" },
    });
    assert.equal(aiCalls, 1);

    // 4. Per-contact pause via self-command (fromMe: true, .bot off)
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: userJid, fromMe: true, id: "p5" },
      message: { conversation: ".bot off" },
    });
    assert.equal(db.users[userJid].paused, true);
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: userJid, id: "p6" },
      message: { conversation: "halo setelah bot off" },
    });
    assert.equal(aiCalls, 1); // still 1, auto-reply skipped for paused contact
  } finally {
    resetOwnerPresence();
    axios.post = original;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = oldKey;
    if (oldMinutes === undefined) delete process.env.OWNER_OFFLINE_MINUTES;
    else process.env.OWNER_OFFLINE_MINUTES = oldMinutes;
  }
});

test("group features and moderation can be toggled off and on per group (.group off / .group on)", async () => {
  const { handleIncomingMessage } = require("../../src/app/router");
  const groupJid = "98765@g.us";
  const sent = [];
  const db = { users: {} };
  const metadata = {
    subject: "Grup Keluarga",
    owner: "333@lid",
    participants: [
      { id: "111@lid", phoneNumber: "628111@s.whatsapp.net", admin: "admin" },
      { id: "222@lid" },
      { id: "333@lid", admin: "admin" },
    ],
  };
  const sock = {
    user: { id: "628111:1@s.whatsapp.net", lid: "111@lid" },
    groupMetadata: async () => metadata,
    sendPresenceUpdate: async () => {},
    sendMessage: async (to, value) => {
      sent.push({ to, ...value });
      return {};
    },
  };

  // Turn group bot OFF via self-command (fromMe: true)
  await handleIncomingMessage(sock, db, {
    key: { remoteJid: groupJid, fromMe: true, id: "g1" },
    message: { conversation: ".group off" },
  });
  assert.equal(db.groups[groupJid].active, false);
  assert.match(sent.at(-1).text, /OFF \(Nonaktif\)/);

  // While OFF, links and commands in that group are completely ignored
  const beforeCount = sent.length;
  await handleIncomingMessage(sock, db, {
    key: { remoteJid: groupJid, participant: "222@lid", id: "g2" },
    message: { conversation: "https://evil.example" },
  });
  await handleIncomingMessage(sock, db, {
    key: { remoteJid: groupJid, participant: "222@lid", id: "g3" },
    message: { conversation: "/menu" },
  });
  assert.equal(sent.length, beforeCount);

  // Turn group bot back ON
  await handleIncomingMessage(sock, db, {
    key: { remoteJid: groupJid, fromMe: true, id: "g4" },
    message: { conversation: ".group on" },
  });
  assert.equal(db.groups[groupJid].active, true);
  await handleIncomingMessage(sock, db, {
    key: { remoteJid: groupJid, participant: "222@lid", id: "g5" },
    message: { conversation: "/menu" },
  });
  assert.match(sent.at(-1).text, /ME-BOT — Grup/);
});

test("secretary mode informs caller when owner is busy, detects urgent requests, notifies owner, and marks chats unread", async () => {
  const { handleIncomingMessage } = require("../../src/app/router");
  const { resetOwnerPresence } = require("../../src/shared/ownerPresence");
  const axios = require("axios");
  const original = axios.post;
  const oldKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test";
  const callerJid = "628999@s.whatsapp.net";
  const ownerJid = "628111@s.whatsapp.net";
  const sent = [];
  const unreadMods = [];
  const prompts = [];
  const sock = {
    sendPresenceUpdate: async () => {},
    chatModify: async (mod, jid) => {
      unreadMods.push({ mod, jid });
    },
    sendMessage: async (to, value) => {
      const result = { key: { id: `out-${sent.length}`, remoteJid: to } };
      sent.push({ to, ...value });
      return result;
    },
  };
  const db = { users: {} };
  try {
    resetOwnerPresence();
    // 1. Owner sets custom busy reason via .alasan
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: ownerJid, fromMe: true, id: "s1" },
      message: { conversation: ".alasan lagi rapat sama klien" },
    });
    assert.equal(db.settings.busyReason, "lagi rapat sama klien");

    // 2. Caller sends first message while owner is offline -> system prompt includes busy reason & reminder instruction
    axios.post = async (_, body) => {
      prompts.push(body.messages[0].content);
      return {
        data: {
          choices: [
            {
              message: {
                content:
                  "Chairul lagi rapat sama klien, gw ME-BOT asistennya. Kalau penting bilang aja biar gw panggilin.",
              },
            },
          ],
        },
      };
    };
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: callerJid, id: "s2" },
      pushName: "Andi",
      message: { conversation: "Bro lagi di mana?" },
    });
    assert.match(prompts[0], /lagi rapat sama klien/);
    assert.match(prompts[0], /WAJIB sebutkan di awal jawaban/);

    // 3. Caller asks to call owner urgently -> triggers owner notification & marks both chats unread
    axios.post = async (_, body) => {
      prompts.push(body.messages[0].content);
      return {
        data: {
          choices: [
            {
              message: {
                content:
                  "[[PANGGIL_OWNER: Andi minta segera cek revisi kontrak]] Siap, udah gw kasih notifikasi ke Chairul biar segera dicek.",
              },
            },
          ],
        },
      };
    };
    await handleIncomingMessage(sock, db, {
      key: { remoteJid: callerJid, id: "s3" },
      pushName: "Andi",
      message: { conversation: "Tolong panggilkan ya, penting soal kontrak" },
    });

    // Tag [[PANGGIL_OWNER:...]] must be stripped from reply sent to caller
    const replyToCaller = sent.filter((m) => m.to === callerJid).at(-1);
    assert.ok(!replyToCaller.text.includes("PANGGIL_OWNER"));
    assert.match(replyToCaller.text, /notifikasi/);

    // Owner must receive urgent alert message directly on self-number & both chats marked unread
    const ownerAlert = sent.find(
      (m) =>
        m.to === ownerJid && m.text?.includes("PESAN PENTING (BELUM DIBACA)"),
    );
    assert.ok(ownerAlert);
    assert.match(ownerAlert.text, /Andi/);
    assert.match(ownerAlert.text, /revisi kontrak/);
    assert.match(ownerAlert.text, /https:\/\/wa\.me\/628999/);
    assert.ok(
      unreadMods.some((u) => u.jid === ownerJid && u.mod.markRead === false),
    );
    assert.ok(
      unreadMods.some((u) => u.jid === callerJid && u.mod.markRead === false),
    );
  } finally {
    resetOwnerPresence();
    axios.post = original;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = oldKey;
  }
});
