const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { EventEmitter } = require("events");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mebot-groups-"));
process.env.DATABASE_PATH = path.join(dir, "db.json");
process.env.OWNER = "628111";
const {
  handleGroupMessage,
  findLinks,
  domainOf,
  parseDomain,
  detectVirtex,
} = require("../../src/features/group/moderation");
const { startBot } = require("../../src/infrastructure/whatsapp/connection");
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const GROUP = "12345@g.us";
const BOT = "111@lid";
const USER = "222@lid";
const ADMIN = "333@lid";
function fixture() {
  const db = { users: {} };
  const sent = [],
    kicked = [],
    snapshots = [];
  const metadata = {
    owner: ADMIN,
    participants: [
      { id: BOT, phoneNumber: "628111@s.whatsapp.net", admin: "admin" },
      { id: USER, phoneNumber: "628222@s.whatsapp.net" },
      { id: ADMIN, admin: "superadmin" },
      { id: "444@lid" },
    ],
  };
  const sock = {
    user: { id: "628111:1@s.whatsapp.net", lid: BOT },
    groupMetadata: async () => metadata,
    sendMessage: async (jid, value) => {
      sent.push({ jid, ...value });
      return {};
    },
    groupParticipantsUpdate: async (jid, participants, action) => {
      kicked.push({ jid, participants, action });
      return [{ jid: participants[0], status: "200" }];
    },
  };
  const save = (value) => snapshots.push(JSON.parse(JSON.stringify(value)));
  const msg = (
    id,
    text = "https://blocked.example/path",
    participant = USER,
    jid = GROUP,
  ) => ({
    key: { id, participant, remoteJid: jid, fromMe: false },
    message: { conversation: text },
  });
  const run = (message) => handleGroupMessage(sock, db, message, save);
  return { db, sent, kicked, snapshots, metadata, sock, msg, run };
}

test("link detection covers URLs, bare domains, IPs and invisible-character obfuscation", () => {
  for (const input of [
    "https://evil.example/a",
    "www.evil.example",
    "evil.example",
    "https://1.2.3.4/a",
    "1.2.3.4",
    "evil.\u200bexample",
    "ｅｖｉｌ．ｅｘａｍｐｌｅ",
  ])
    assert.ok(findLinks(input).length, input);
  assert.deepEqual(findLinks("halo teman teman"), []);
  assert.equal(domainOf("https://safe.example@evil.example"), "evil.example");
  assert.equal(
    domainOf("https://safe.example.evil.example"),
    "safe.example.evil.example",
  );
  assert.equal(parseDomain("SAFE.EXAMPLE"), "safe.example");
  for (const input of [
    "https://safe.example",
    "*.safe.example",
    "safe.example/path",
    "safe.example@evil.example",
  ])
    assert.equal(parseDomain(input), null);
});

test("three distinct messages are deleted and only the third triggers removal; counts survive replay/restart", async () => {
  const f = fixture();
  await f.run(f.msg("one"));
  await f.run(f.msg("one"));
  assert.equal(f.db.groups[GROUP].strikes[USER].count, 1);
  assert.equal(f.kicked.length, 0);
  const restarted = JSON.parse(JSON.stringify(f.db));
  await handleGroupMessage(
    f.sock,
    restarted,
    f.msg("one"),
    f.snapshots.push.bind(f.snapshots),
  );
  assert.equal(restarted.groups[GROUP].strikes[USER].count, 1);
  await f.run(f.msg("two"));
  assert.equal(f.kicked.length, 0);
  await f.run(f.msg("three"));
  assert.equal(f.sent.filter((value) => value.delete).length, 3);
  assert.deepEqual(f.kicked, [
    { jid: GROUP, participants: [USER], action: "remove" },
  ]);
  assert.equal(f.db.groups[GROUP].strikes[USER].count, 3);
});

test("whitelist is per group and exact-host only, and mixed messages remain blocked", async () => {
  const f = fixture();
  const cmd = f.msg("config", "", ADMIN);
  cmd.message = {
    extendedTextMessage: {
      text: ".antilink allow add safe.example",
      canonicalUrl: "https://safe.example",
    },
  };
  await f.run(cmd);
  await f.run(f.msg("safe", "https://safe.example/ok"));
  assert.equal(f.sent.filter((value) => value.delete).length, 0);
  await f.run(f.msg("other-group", "safe.example", USER, "other@g.us"));
  await f.run(f.msg("subdomain", "sub.safe.example"));
  await f.run(f.msg("mixed", "safe.example evil.example"));
  assert.equal(f.sent.filter((value) => value.delete).length, 3);
  assert.equal(f.db.groups[GROUP].strikes[USER].count, 2);
  assert.equal(f.db.groups["other@g.us"].strikes[USER].count, 1);
});

test("members cannot change settings or bypass moderation with a command prefix", async () => {
  const f = fixture();
  await f.run(f.msg("off", ".antilink off"));
  assert.equal(f.db.groups[GROUP].enabled, true);
  await f.run(f.msg("bypass", ".antilink allow add evil.example"));
  assert.equal(f.db.groups[GROUP].strikes[USER].count, 1);
  assert.deepEqual(f.db.groups[GROUP].allowedDomains, []);
  await f.run(f.msg("admin-off", ".antilink off", ADMIN));
  await f.run(f.msg("disabled"));
  assert.equal(f.db.groups[GROUP].strikes[USER].count, 1);
});

test("missing bot admin or failed deletion never adds a strike", async () => {
  const f = fixture();
  f.metadata.participants[0].admin = null;
  await f.run(f.msg("no-permission"));
  assert.deepEqual(f.db.groups[GROUP].strikes, {});
  assert.equal(f.kicked.length, 0);
  f.metadata.participants[0].admin = "admin";
  f.sock.sendMessage = async () => {
    throw Error("delete denied");
  };
  await assert.rejects(f.run(f.msg("failed-delete")), /delete denied/);
  assert.deepEqual(f.db.groups[GROUP].strikes, {});
});

test("caption and edited links are moderated and aliases share the same strike counter", async () => {
  const f = fixture();
  const image = f.msg("image");
  image.message = { imageMessage: { caption: "evil.example" } };
  await f.run(image);
  const edited = f.msg("edit", "", "628222@s.whatsapp.net");
  edited.message = {
    protocolMessage: { editedMessage: { conversation: "evil.example" } },
  };
  await f.run(edited);
  assert.equal(f.db.groups[GROUP].strikes[USER].count, 2);
  await f.run(f.msg("different-user", "evil.example", "444@lid"));
  assert.equal(f.db.groups[GROUP].strikes["444@lid"].count, 1);
});

test("failed kicks are reported honestly and group admins are never automatically demoted", async () => {
  const f = fixture();
  f.sock.groupParticipantsUpdate = async () => [{ status: "403" }];
  for (const id of ["a", "b", "c"]) await f.run(f.msg(id));
  assert.match(f.sent.at(-1).text, /Pengeluaran gagal/);
  assert.equal(f.db.groups[GROUP].strikes[USER].removedAt, undefined);
  const before = f.sent.length;
  for (const id of ["d", "e", "f"])
    await f.run(f.msg(id, "evil.example", ADMIN));
  assert.equal(f.sent.length, before);
  assert.equal(f.db.groups[GROUP].strikes[ADMIN], undefined);
  assert.equal(f.kicked.length, 0);
});

test("admin can reset a mentioned user's strikes and remove a whitelist entry", async () => {
  const f = fixture();
  await f.run(f.msg("a"));
  const reset = f.msg("reset", "", ADMIN);
  reset.message = {
    extendedTextMessage: {
      text: ".antilink reset @222",
      contextInfo: { mentionedJid: [USER] },
    },
  };
  await f.run(reset);
  assert.equal(f.db.groups[GROUP].strikes[USER], undefined);
  await f.run(f.msg("add", ".antilink allow add safe.example", ADMIN));
  await f.run(f.msg("remove", ".antilink allow remove safe.example", ADMIN));
  assert.deepEqual(f.db.groups[GROUP].allowedDomains, []);
});

test("socket routes group messages and edits through the moderation queue", async () => {
  const f = fixture();
  fs.writeFileSync(process.env.DATABASE_PATH, JSON.stringify({ users: {} }));
  const ev = new EventEmitter();
  const bot = await startBot({
    registerSignals: false,
    authState: async () => ({ state: {}, saveCreds: async () => {} }),
    getVersion: async () => ({ version: [1, 2, 3] }),
    makeSocket: () => ({ ...f.sock, ev, end() {} }),
  });
  try {
    const clean = f.msg("edited", "hello");
    ev.emit("messages.upsert", {
      type: "notify",
      messages: [clean, f.msg("bad")],
    });
    await bot.moderationQueue.idle();
    ev.emit("messages.update", [
      { key: clean.key, update: { message: { conversation: "evil.example" } } },
    ]);
    await bot.moderationQueue.idle();
    assert.equal(f.sent.filter((value) => value.delete).length, 2);
    const saved = JSON.parse(fs.readFileSync(process.env.DATABASE_PATH));
    assert.equal(saved.groups[GROUP].strikes[USER].count, 2);
    assert.deepEqual(saved.users, {});
  } finally {
    bot.shutdown();
  }
});

test("private database reset preserves group policies and strikes", async () => {
  const f = fixture();
  await f.run(f.msg("first"));
  let saved;
  await require("../../src/features/private/ownerCommands").handleResetdb(
    f.sock,
    "private",
    "628111",
    f.db,
    (value) => {
      saved = JSON.parse(JSON.stringify(value));
    },
  );
  assert.equal(saved.groups[GROUP].strikes[USER].count, 1);
  assert.equal(f.db.groups[GROUP].enabled, true);
});

test("anti-link mode commands select immediate kick or delete without adding warn strikes", async () => {
  const f = fixture();
  await f.run(f.msg("delete-mode", ".antilink delete all", ADMIN));
  for (const id of ["a", "b", "c"]) await f.run(f.msg(id));
  assert.equal(f.kicked.length, 0);
  assert.equal(f.db.groups[GROUP].strikes[USER].count, 0);
  await f.run(f.msg("kick-mode", ".antilink kick all", ADMIN));
  await f.run(f.msg("d"));
  assert.equal(f.kicked.length, 1);
  await f.run(f.msg("warn-mode", ".antilink warn all", ADMIN));
  for (const id of ["e", "f"]) await f.run(f.msg(id));
  assert.equal(f.kicked.length, 1);
  await f.run(f.msg("g"));
  assert.equal(f.kicked.length, 2);
});

test("anti-virtex heuristic preserves ordinary multilingual text and emoji", () => {
  for (const text of [
    "Halo teman-teman",
    "مرحبا بكم في المجموعة",
    "नमस्ते दुनिया",
    "cafe\u0301",
    "👨‍👩‍👧‍👦 👩🏽‍💻",
    "Artikel biasa. ".repeat(500),
  ])
    assert.equal(detectVirtex(text), null);
  assert.ok(detectVirtex("x".repeat(50000)));
  assert.ok(detectVirtex("a" + "\u0301".repeat(64)));
  assert.ok(detectVirtex(("a" + "\u200b").repeat(600)));
});

test("anti-virtex requires opt-in, works with anti-link disabled, and deduplicates after restart", async () => {
  const f = fixture();
  const excessive = "x".repeat(50000);
  await f.run(f.msg("before", excessive));
  assert.equal(f.sent.length, 0);
  await f.run(f.msg("on", ".antivirtex kick", ADMIN));
  await f.run(f.msg("links-off", ".antilink off", ADMIN));
  await f.run(f.msg("v1", excessive));
  assert.equal(f.kicked.length, 1);
  assert.ok(f.sent.some((value) => value.delete?.id === "v1"));
  assert.deepEqual(f.db.groups[GROUP].strikes, {});
  const restarted = JSON.parse(JSON.stringify(f.db));
  await handleGroupMessage(f.sock, restarted, f.msg("v1", excessive), () => {});
  assert.equal(f.kicked.length, 1);
  await f.run(f.msg("v2", excessive, ADMIN));
  assert.equal(f.kicked.length, 1);
  await f.run(f.msg("off", ".antivirtex off", ADMIN));
  await f.run(f.msg("v3", excessive));
  assert.equal(f.kicked.length, 1);
});

test("anti-virtex delete mode detects captions, does not kick, and cannot be changed by members", async () => {
  const f = fixture();
  await f.run(f.msg("unauthorized", ".antivirtex kick"));
  assert.equal(f.db.groups[GROUP].antivirtex.enabled, false);
  await f.run(f.msg("config", ".antivirtex delete", ADMIN));
  const image = f.msg("caption");
  image.message = { imageMessage: { caption: "x".repeat(50000) } };
  await f.run(image);
  assert.equal(f.sent.filter((value) => value.delete).length, 1);
  assert.equal(f.kicked.length, 0);
});

test("anti-virtex does not kick when deletion fails or bot lacks admin", async () => {
  const f = fixture();
  await f.run(f.msg("config", ".antivirtex kick", ADMIN));
  f.metadata.participants[0].admin = null;
  await f.run(f.msg("no-permission", "x".repeat(50000)));
  assert.equal(f.kicked.length, 0);
  assert.deepEqual(f.db.groups[GROUP].antivirtex.processed, []);
  f.metadata.participants[0].admin = "admin";
  f.sock.sendMessage = async () => {
    throw Error("delete denied");
  };
  await assert.rejects(
    f.run(f.msg("fail", "x".repeat(50000))),
    /delete denied/,
  );
  assert.equal(f.kicked.length, 0);
  assert.deepEqual(f.db.groups[GROUP].antivirtex.processed, []);
});
