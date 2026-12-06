const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mebot-social-"));
process.env.DATABASE_PATH = path.join(dir, "db.json");
const {
  handleGroupFeatures,
  mediaOf,
} = require("../../src/features/group/features");
const { handleGroupWelcome } = require("../../src/features/group/welcome");
const { startBot } = require("../../src/infrastructure/whatsapp/connection");
const { handleIncomingMessage } = require("../../src/app/router");
after(() => fs.rmSync(dir, { force: true, recursive: true }));
let counter = 0;
function fixture() {
  const jid = `${++counter}@g.us`;
  const sent = [];
  const db = { users: {} };
  const metadata = {
    subject: "Komunitas",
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
  const msg = (text, member = "222@lid") => ({
    key: { remoteJid: jid, participant: member, id: `msg-${++counter}` },
    pushName: "Anggota",
    message: { conversation: text },
  });
  return { jid, sent, db, metadata, sock, msg };
}

test("AI group requests are stateless and memory/game commands stay inactive", async () => {
  const f = fixture();
  let calls = 0;
  await handleGroupFeatures(f.sock, f.db, f.msg(".ai halo"), () => {}, {
    ai: async (...args) => {
      calls++;
      assert.equal(args[1], f.jid);
      assert.deepEqual(args[8], { stateless: true, userName: "Anggota" });
    },
  });
  for (const text of [".memori", ".game", "halo semuanya", ".aikido"])
    await handleGroupFeatures(f.sock, f.db, f.msg(text), () => {}, {
      ai: () => {
        calls++;
      },
    });
  assert.equal(calls, 1);
  assert.deepEqual(f.db.users, {});
  assert.equal(f.sent.length, 0);
});

test("actual AI handler does not read or store group history in stateless mode", async () => {
  const f = fixture();
  f.db.users[f.jid] = {
    history: [{ role: "user", content: "secret old group history" }],
  };
  const axios = require("axios");
  const original = axios.post;
  const oldKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test";
  let saves = 0;
  try {
    axios.post = async (_, body) => {
      assert.equal(body.messages.length, 2);
      return { data: { choices: [{ message: { content: "Halo!" } }] } };
    };
    await handleGroupFeatures(f.sock, f.db, f.msg(".ai halo"), () => {
      saves++;
    });
    assert.equal(saves, 0);
    assert.equal(f.db.users[f.jid].history.length, 1);
    assert.equal(f.sent[0].text, "Halo!");
  } finally {
    axios.post = original;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = oldKey;
  }
});

test("natural sticker requests use attached or quoted image and never call AI", async () => {
  const f = fixture();
  let images = 0;
  const services = {
    ai: () => {
      throw Error("unwanted model call");
    },
    imageSticker: async (_, jid, message) => {
      images++;
      assert.equal(jid, f.jid);
      assert.ok(message.message.imageMessage);
    },
  };
  const attached = f.msg("");
  attached.message = {
    imageMessage: { caption: ".ai jadiin stiker dong", url: "placeholder" },
  };
  await handleGroupFeatures(f.sock, f.db, attached, () => {}, services);
  const quoted = f.msg("");
  quoted.message = {
    extendedTextMessage: {
      text: ".ai buatin sticker",
      contextInfo: {
        stanzaId: "source-image",
        participant: "333@lid",
        quotedMessage: { imageMessage: { url: "placeholder" } },
      },
    },
  };
  assert.equal(mediaOf(quoted).key.id, "source-image");
  await handleGroupFeatures(f.sock, f.db, quoted, () => {}, services);
  assert.equal(images, 2);
  await handleGroupFeatures(
    f.sock,
    f.db,
    f.msg(".ai jadiin stiker dong"),
    () => {},
    services,
  );
  assert.match(f.sent.at(-1).text, /Kirim gambar/);
});

test("group video/image/text stickers dispatch to existing bounded converters", async () => {
  const f = fixture();
  let videos = 0,
    texts = 0;
  const video = f.msg("");
  video.message = { videoMessage: { caption: ".sticker", url: "placeholder" } };
  await handleGroupFeatures(f.sock, f.db, video, () => {}, {
    videoSticker: async () => {
      videos++;
    },
  });
  await handleGroupFeatures(f.sock, f.db, f.msg(".sticker hello"), () => {}, {
    textSticker: async () => {
      texts++;
    },
  });
  assert.equal(videos, 1);
  assert.equal(texts, 1);
});

test("welcome handles participant objects, deduplicates, ignores removals and never greets the bot", async () => {
  const f = fixture();
  const recent = new Map();
  const event = {
    id: f.jid,
    action: "add",
    participants: [{ id: "222@lid" }, { id: "111@lid" }],
  };
  await handleGroupWelcome(f.sock, f.db, event, recent);
  await handleGroupWelcome(f.sock, f.db, event, recent);
  await handleGroupWelcome(
    f.sock,
    f.db,
    { ...event, action: "remove" },
    recent,
  );
  assert.equal(f.sent.length, 1);
  assert.deepEqual(f.sent[0].mentions, ["222@lid"]);
  assert.match(f.sent[0].text, /Komunitas/);
});

test("only group admins can disable welcome, and settings persist per group", async () => {
  const f = fixture();
  let snapshot;
  await handleGroupFeatures(f.sock, f.db, f.msg(".welcome off"), () => {});
  assert.match(f.sent.at(-1).text, /Hanya admin/);
  await handleGroupFeatures(
    f.sock,
    f.db,
    f.msg(".welcome off", "333@lid"),
    (value) => {
      snapshot = JSON.parse(JSON.stringify(value));
    },
  );
  assert.equal(snapshot.groups[f.jid].welcome, false);
  const count = f.sent.length;
  await handleGroupWelcome(f.sock, snapshot, {
    id: f.jid,
    action: "add",
    participants: ["222@lid"],
  });
  assert.equal(f.sent.length, count);
});

test("moderation blocks a disallowed-link AI prompt before the model runs", async () => {
  const f = fixture();
  await handleIncomingMessage(f.sock, f.db, f.msg(".ai jelaskan evil.example"));
  assert.ok(f.sent.some((value) => value.delete));
  assert.equal(f.db.groups[f.jid].strikes["222@lid"].count, 1);
  assert.deepEqual(f.db.users, {});
});

test("rate limits restrict API work per group/member", async () => {
  const f = fixture();
  let calls = 0;
  for (let i = 0; i < 7; i++)
    await handleGroupFeatures(f.sock, f.db, f.msg(".ai hi"), () => {}, {
      ai: async () => {
        calls++;
      },
    });
  assert.equal(calls, 6);
  assert.match(f.sent.at(-1).text, /Batas AI/);
});

test("socket add-participant events send welcome via feature queue", async () => {
  const f = fixture();
  const ev = new EventEmitter();
  fs.writeFileSync(process.env.DATABASE_PATH, JSON.stringify({ users: {} }));
  const bot = await startBot({
    registerSignals: false,
    authState: async () => ({ state: {}, saveCreds: async () => {} }),
    getVersion: async () => ({ version: [1, 2, 3] }),
    makeSocket: () => ({ ...f.sock, ev, end() {} }),
  });
  try {
    ev.emit("group-participants.update", {
      id: f.jid,
      action: "add",
      participants: [{ id: "222@lid" }],
    });
    await bot.queue.idle();
    assert.equal(f.sent.length, 1);
    assert.match(f.sent[0].text, /Selamat datang/);
  } finally {
    bot.shutdown();
  }
});

test("slow group AI cannot block moderation and message edits cannot rerun AI", async () => {
  const f = fixture();
  const ev = new EventEmitter();
  const axios = require("axios");
  const original = axios.post;
  const oldKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test";
  let release, started;
  let calls = 0;
  const began = new Promise((resolve) => {
    started = resolve;
  });
  const response = new Promise((resolve) => {
    release = () =>
      resolve({ data: { choices: [{ message: { content: "hai" } }] } });
  });
  axios.post = async () => {
    calls++;
    started();
    return response;
  };
  fs.writeFileSync(process.env.DATABASE_PATH, JSON.stringify({ users: {} }));
  const bot = await startBot({
    registerSignals: false,
    authState: async () => ({ state: {}, saveCreds: async () => {} }),
    getVersion: async () => ({ version: [1, 2, 3] }),
    makeSocket: () => ({ ...f.sock, ev, end() {} }),
  });
  try {
    const prompt = f.msg(".ai halo");
    ev.emit("messages.upsert", { type: "notify", messages: [prompt] });
    await bot.moderationQueue.idle();
    await began;
    const spam = f.msg("evil.example");
    ev.emit("messages.upsert", { type: "notify", messages: [spam] });
    await bot.moderationQueue.idle();
    assert.ok(f.sent.some((value) => value.delete?.id === spam.key.id));
    ev.emit("messages.update", [
      {
        key: prompt.key,
        update: { message: { conversation: ".ai pertanyaan lain" } },
      },
    ]);
    await bot.moderationQueue.idle();
    release();
    await bot.queue.idle();
    assert.equal(calls, 1);
  } finally {
    release();
    await bot.queue.idle();
    bot.shutdown();
    axios.post = original;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = oldKey;
  }
});
