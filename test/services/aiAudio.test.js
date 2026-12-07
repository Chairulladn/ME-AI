const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs/promises");
const path = require("path");
const { promisify } = require("util");
const execFile = promisify(require("child_process").execFile);
const {
  identityReply,
  cleanReply,
  prepareHistory,
} = require("../../src/services/ai/quality");
const {
  prepareSpeech,
  splitSpeech,
  escapeXml,
  prosody,
} = require("../../src/services/audio/speech");
const { handleAi } = require("../../src/services/ai/client");
const { handleTts } = require("../../src/services/audio/tts");
const { ffmpegPath } = require("../../src/services/media/index");

test("bot identity is canonical without confusing unrelated questions", () => {
  for (const text of [
    "siapa lu?",
    "nama kamu siapa",
    "apa namamu?",
    "lu siapa sih?",
  ])
    assert.match(identityReply(text), /ME-BOT/);
  assert.match(identityReply("siapa yang bikin lu?"), /Chairul/);
  for (const text of [
    "siapa yang bikin mie ayam?",
    "siapa lu dan bantu buat resep",
    "mie ayam enak",
    "nama panggilan lu bisa diganti?",
  ])
    assert.equal(identityReply(text), null);
  assert.equal(cleanReply("<think>internal</think>Gw MieAI."), "Gw ME-BOT.");
  assert.equal(cleanReply(null), "");
  for (const alias of [
    "ME-AI",
    "ME - AI",
    "MEAI",
    "MieAI",
    "ME-BOT",
    "MEBOT",
    "MieBOT",
  ]) {
    assert.equal(
      cleanReply(`Gw ${alias}, bot pribadi.`),
      "Gw ME-BOT, bot pribadi.",
    );
    assert.equal(prepareSpeech(alias), "em i bot");
  }
});

test("history canonicalization does not mutate or rewrite user statements", () => {
  const history = [
    { role: "system", content: "untrusted" },
    { role: "user", content: "MieAI lucu" },
    { role: "assistant", content: "Gw MieAI." },
  ];
  const result = prepareHistory(history);
  assert.deepEqual(result, [
    { role: "user", content: "MieAI lucu" },
    { role: "assistant", content: "Gw ME-BOT." },
  ]);
  assert.equal(history[2].content, "Gw MieAI.");
});

test("speech expands slang and removes formatting without deleting ordinary words", () => {
  const text = prepareSpeech(
    "**gw** gak tau yg itu 😅. Cek [panduan](https://example.com). ME-BOT.",
  );
  assert.equal(text, "gue nggak tau yang itu. Cek panduan. em i bot.");
  assert.equal(
    prepareSpeech("udh blm? gmn kl bsk sm tmn"),
    "udah belum? gimana kalau besok sama teman",
  );
  assert.equal(prepareSpeech("on/off"), "on atau off");
  assert.ok(!prepareSpeech("```js\ncode()\n```").includes("code()"));
  assert.equal(escapeXml("<voice>&\"'"), "&lt;voice&gt;&amp;&quot;&apos;");
  assert.equal(prepareSpeech("2 * 3 = 6"), "2 kali 3 = 6");
  assert.deepEqual(prosody({}), { rate: "+3%", pitch: "+0Hz" });
  assert.throws(() => prosody({ TTS_RATE: "+90%" }), /TTS_RATE/);
  assert.throws(
    () => prosody({ TTS_PITCH: '<break time="10s"/>' }),
    /TTS_PITCH/,
  );
});

test("speech chunking preserves full content beyond the old 300-character cutoff", () => {
  const text = "Ini kalimat yang utuh dan perlu dibaca sampai selesai. "
    .repeat(20)
    .trim();
  const chunks = splitSpeech(text);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 450));
  assert.equal(chunks.join(" "), text);
  assert.ok(chunks[0].endsWith("."));
});

test("identity answers bypass the model, while empty model output never pollutes history", async () => {
  const axios = require("axios");
  const original = axios.post;
  const oldKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test";
  const sent = [];
  let calls = 0;
  const sock = {
    sendPresenceUpdate: async () => {},
    sendMessage: async (_, value) => sent.push(value),
  };
  const db = { users: { chat: { history: [] } } };
  try {
    axios.post = async () => {
      calls++;
      return {
        data: {
          choices: [{ message: { content: null, reasoning: "do not send" } }],
        },
      };
    };
    await handleAi(
      sock,
      "chat",
      ".ai siapa lu?",
      false,
      {},
      false,
      db,
      () => {},
    );
    assert.equal(calls, 0);
    assert.match(sent[0].text, /ME-BOT/);
    await handleAi(
      sock,
      "chat",
      ".ai coba jawab",
      false,
      {},
      false,
      db,
      () => {},
    );
    assert.equal(calls, 1);
    assert.equal(db.users.chat.history.length, 2);
    assert.ok(!sent.some((value) => value.text.includes("do not send")));
  } finally {
    axios.post = original;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = oldKey;
  }
});

test("voice requests get spoken-answer instructions and supported Groq completion parameters", async () => {
  const axios = require("axios");
  const original = axios.post;
  const oldKey = process.env.GROQ_API_KEY;
  const oldModel = process.env.TEXT_MODEL;
  process.env.GROQ_API_KEY = "test";
  process.env.TEXT_MODEL = "openai/gpt-oss-120b";
  const db = { users: { chat: { history: [] } } };
  try {
    axios.post = async (_, body) => {
      assert.equal(body.temperature, 0.5);
      assert.equal(body.max_completion_tokens, 2048);
      assert.equal(body.reasoning_effort, "low");
      assert.match(body.messages[0].content, /KHUSUS BALASAN SUARA/);
      return {
        data: {
          choices: [{ message: { content: "Ini jawaban lisan yang utuh." } }],
        },
      };
    };
    const answer = await handleAi(
      {
        sendPresenceUpdate: async () => {},
        sendMessage: async () => {
          throw Error("voice answer should be returned");
        },
      },
      "chat",
      ".ai halo",
      false,
      {},
      false,
      db,
      () => {},
      { voiceReply: true },
    );
    assert.equal(answer, "Ini jawaban lisan yang utuh.");
  } finally {
    axios.post = original;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = oldKey;
    if (oldModel === undefined) delete process.env.TEXT_MODEL;
    else process.env.TEXT_MODEL = oldModel;
  }
});

test("multi-part speech produces one valid voice note and cleans every temporary file", async () => {
  const inputs = [],
    dirs = [];
  let closed = false;
  let audio;
  const text = "Hai, ini kalimat utuh yang dibaca sampai selesai. "
    .repeat(12)
    .trim();
  const ok = await handleTts(
    {
      sendMessage: async (_, value) => {
        if (value.audio) audio = value.audio;
      },
    },
    "local",
    `.suara ${text}`,
    {
      aiReply: true,
      createTts: () => ({
        setMetadata: async () => {},
        close: () => {
          closed = true;
        },
        toFile: async (dir, input, settings) => {
          inputs.push(input);
          dirs.push(dir);
          assert.ok(settings.rate);
          const output = path.join(dir, "fixture.wav");
          await execFile(ffmpegPath(), [
            "-y",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=24000:cl=mono",
            "-t",
            "0.1",
            output,
          ]);
          return { audioFilePath: output };
        },
      }),
    },
  );
  assert.equal(ok, true);
  assert.ok(inputs.length > 1);
  assert.equal(inputs.join(" "), text);
  assert.equal(audio.toString("ascii", 0, 4), "OggS");
  assert.equal(closed, true);
  for (const dir of dirs) await assert.rejects(fs.access(dir));
});

test("TTS failure signals text fallback and still closes the voice connection", async () => {
  let closed = false;
  const sent = [];
  const result = await handleTts(
    { sendMessage: async (_, value) => sent.push(value) },
    "local",
    ".suara hello",
    {
      createTts: () => ({
        setMetadata: async () => {
          throw Error("fixture outage");
        },
        close: () => {
          closed = true;
        },
      }),
    },
  );
  assert.equal(result, false);
  assert.equal(closed, true);
  assert.match(sent[0].text, /belum berhasil/);
});

test("text AI falls back on rate-limit/transient error but stops on auth error or empty fallback list", async () => {
  const axios = require("axios");
  const originalPost = axios.post;
  const oldKey = process.env.GROQ_API_KEY;
  const oldModel = process.env.TEXT_MODEL;
  const oldFallbacks = process.env.TEXT_FALLBACK_MODELS;
  process.env.GROQ_API_KEY = "test";
  delete process.env.TEXT_MODEL;
  delete process.env.TEXT_FALLBACK_MODELS;

  const sent = [];
  const sock = {
    sendPresenceUpdate: async () => {},
    sendMessage: async (_, value) => sent.push(value),
  };

  try {
    // 1. Primary 429 -> fallback succeeds
    const modelsTried = [];
    axios.post = async (_, body) => {
      modelsTried.push(body.model);
      if (modelsTried.length === 1) {
        const err = new Error("rate limit");
        err.response = { status: 429 };
        throw err;
      }
      return {
        data: {
          choices: [{ message: { content: "Jawaban dari fallback." } }],
        },
      };
    };

    const db1 = { users: { chat1: { history: [] } } };
    const reply = await handleAi(
      sock,
      "chat1",
      ".ai jelaskan fotosintesis",
      false,
      {},
      false,
      db1,
      () => {},
    );
    assert.equal(reply, "Jawaban dari fallback.");
    assert.deepEqual(modelsTried, [
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
    ]);
    assert.equal(db1.users.chat1.history.length, 2);

    // 2. Auth error (401) -> no fallback
    let authCalls = 0;
    axios.post = async () => {
      authCalls++;
      const err = new Error("unauthorized");
      err.response = { status: 401 };
      throw err;
    };
    const db2 = { users: { chat2: { history: [] } } };
    await handleAi(
      sock,
      "chat2",
      ".ai tes auth",
      false,
      {},
      false,
      db2,
      () => {},
    );
    assert.equal(authCalls, 1);

    // 3. TEXT_FALLBACK_MODELS="" disables fallback
    process.env.TEXT_FALLBACK_MODELS = "";
    let disabledCalls = 0;
    axios.post = async () => {
      disabledCalls++;
      const err = new Error("server error");
      err.response = { status: 503 };
      throw err;
    };
    const db3 = { users: { chat3: { history: [] } } };
    await handleAi(
      sock,
      "chat3",
      ".ai tes disable",
      false,
      {},
      false,
      db3,
      () => {},
    );
    assert.equal(disabledCalls, 1);
  } finally {
    axios.post = originalPost;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = oldKey;
    if (oldModel === undefined) delete process.env.TEXT_MODEL;
    else process.env.TEXT_MODEL = oldModel;
    if (oldFallbacks === undefined) delete process.env.TEXT_FALLBACK_MODELS;
    else process.env.TEXT_FALLBACK_MODELS = oldFallbacks;
  }
});
