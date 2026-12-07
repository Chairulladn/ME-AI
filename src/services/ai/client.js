const axios = require("axios");
const { downloadMedia } = require("../media/index");
const sharp = require("sharp");
const { pushHistory } = require("../../storage/database");

const REQUEST_TIMEOUT_MS = 30_000;

const {
  buildSystemPrompt,
  identityReply,
  extractOwnerCallTag,
  cleanReply,
  prepareHistory,
} = require("./quality");

async function callVisionModel({
  question,
  imageBuffer,
  isOwner,
  userName,
  voiceReply,
  secretaryMode,
  busyReason,
  shouldRemindOffline,
}) {
  if (!process.env.OPENROUTER_API_KEY) {
    throw new Error("OPENROUTER_API_KEY belum diset di .env");
  }
  const base64 = imageBuffer.toString("base64");
  return axios.post(
    "https://openrouter.ai/api/v1/chat/completions",
    {
      model: process.env.VISION_MODEL || "openai/gpt-4.1-mini",
      messages: [
        {
          role: "system",
          content: buildSystemPrompt(isOwner, userName, {
            forImage: true,
            voiceReply,
            secretaryMode,
            busyReason,
            shouldRemindOffline,
          }),
        },
        {
          role: "user",
          content: [
            { type: "text", text: question || "Jelaskan gambar ini." },
            {
              type: "image_url",
              image_url: { url: `data:image/jpeg;base64,${base64}` },
            },
          ],
        },
      ],
      max_tokens: 700,
      temperature: 0.4,
    },
    {
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        "Content-Type": "application/json",
      },
    },
  );
}

function pickReasoningEffort(question, voiceReply) {
  if (voiceReply) return "low";
  const text = String(question || "");
  if (
    text.length > 180 ||
    /\b(?:hitung|jelaskan|analisis|kenapa|mengapa|bandingkan|kode|code|bug|error|rumus|strategi|rencana|langkah)\b/i.test(
      text,
    ) ||
    /[0-9]+\s*[+\-*/^=]\s*[0-9]+/.test(text)
  ) {
    return "medium";
  }
  return "low";
}

const DEFAULT_TEXT_MODEL = "openai/gpt-oss-120b";
const DEFAULT_FALLBACK_MODELS = [
  "openai/gpt-oss-20b",
  "llama-3.3-70b-versatile",
];

function getTextModels() {
  const primary = (process.env.TEXT_MODEL || DEFAULT_TEXT_MODEL).trim();
  const rawFallbacks = process.env.TEXT_FALLBACK_MODELS;
  const fallbacks =
    rawFallbacks === undefined
      ? DEFAULT_FALLBACK_MODELS
      : rawFallbacks
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean);
  return [...new Set([primary, ...fallbacks])];
}

function shouldFallbackTextError(err) {
  const status = err?.response?.status;
  if (status === 401 || status === 403) return false;
  return true;
}

async function callSingleTextModel(
  model,
  {
    question,
    history,
    isOwner,
    userName,
    voiceReply,
    secretaryMode,
    busyReason,
    shouldRemindOffline,
  },
) {
  return axios.post(
    "https://api.groq.com/openai/v1/chat/completions",
    {
      model,
      messages: [
        {
          role: "system",
          content: buildSystemPrompt(isOwner, userName, {
            voiceReply,
            secretaryMode,
            busyReason,
            shouldRemindOffline,
          }),
        },
        ...prepareHistory(history),
        { role: "user", content: question },
      ],
      temperature: voiceReply ? 0.5 : 0.4,
      max_completion_tokens: 2048,
      ...(["openai/gpt-oss-120b", "openai/gpt-oss-20b"].includes(model)
        ? {
            reasoning_effort: pickReasoningEffort(question, voiceReply),
            include_reasoning: false,
          }
        : {}),
    },
    {
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
    },
  );
}

async function callTextModel(params) {
  if (!process.env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY belum diset di .env");
  }
  const models = getTextModels();
  let lastError;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    try {
      const response = await callSingleTextModel(model, params);
      if (response?.data && !response.data.model) {
        response.data.model = model;
      }
      return response;
    } catch (err) {
      lastError = err;
      const hasNext = i < models.length - 1;
      if (!hasNext || !shouldFallbackTextError(err)) {
        throw err;
      }
      const detail = err.response?.data?.error?.message || err.message;
      console.warn(
        `[ai] model ${model} gagal (${detail}), mencoba fallback ${models[i + 1]}`,
      );
    }
  }
  throw lastError;
}

function extractText(aiMessageContent) {
  if (!aiMessageContent) return null;
  if (Array.isArray(aiMessageContent)) {
    return (
      aiMessageContent
        .map((item) => item.text || "")
        .join(" ")
        .trim() || null
    );
  }
  return String(aiMessageContent).trim() || null;
}

async function handleAi(
  sock,
  from,
  text,
  isImage,
  msg,
  isOwner,
  db,
  saveDatabase,
  options = {},
) {
  // Regex, bukan string.replace(".ai", "") -> ".ai apakah aikido bagus"
  // dulu ke-strip jadi rusak karena "ai" di tengah kalimat ikut kepotong.
  const revision = db.revision || 0;
  const question = text
    .trim()
    .replace(/^\.ai\b\s*/i, "")
    .trim();

  if (question.length > 4000) {
    await sock.sendMessage(from, {
      text: "Maksimal 4000 karakter untuk pertanyaan AI.",
    });
    return;
  }
  if (!question && !isImage) {
    await sock.sendMessage(from, {
      text: "mau nanya apaan? Contoh: .ai berapa 1+1",
    });
    return;
  }

  await sock.sendPresenceUpdate("composing", from);

  let imageBuffer = null;
  if (isImage) {
    try {
      const raw = await downloadMedia(msg, sock);
      imageBuffer = await sharp(raw, { limitInputPixels: 25000000 })
        .resize({ width: 512, withoutEnlargement: true })
        .jpeg({ quality: 60 })
        .toBuffer();
    } catch (err) {
      console.error("[ai] gagal download/proses gambar:", err.message);
      await sock.sendMessage(from, {
        text: "⚠️ Gagal memproses gambarnya, coba kirim ulang.",
      });
      return;
    }
  }

  const historyJid = options.userJid || from;
  const userName = options.userName || db.users[historyJid]?.name;
  let response;
  const fixedIdentity = !isImage && identityReply(question);
  try {
    response = fixedIdentity
      ? { data: { choices: [{ message: { content: fixedIdentity } }] } }
      : isImage
        ? await callVisionModel({
            question,
            imageBuffer,
            isOwner,
            userName,
            voiceReply: options.voiceReply,
            secretaryMode: options.secretaryMode,
            busyReason: options.busyReason,
            shouldRemindOffline: options.shouldRemindOffline,
          })
        : await callTextModel({
            question,
            history: options.stateless ? [] : db.users[historyJid]?.history,
            isOwner,
            userName,
            voiceReply: options.voiceReply,
            secretaryMode: options.secretaryMode,
            busyReason: options.busyReason,
            shouldRemindOffline: options.shouldRemindOffline,
          });
  } catch (err) {
    const detail = err.response?.data?.error?.message || err.message;
    console.error("[ai] request gagal:", detail);
    await sock.sendMessage(from, {
      text: "⚠️ AI lagi bermasalah (server AI down / kuota habis / koneksi timeout). Coba lagi sebentar lagi.",
    });
    return;
  }

  const rawContent = extractText(response.data?.choices?.[0]?.message?.content);
  const { callOwner, summary } = extractOwnerCallTag(rawContent || "");
  const reply = cleanReply(rawContent);
  if (!reply) {
    console.warn("[ai] Respons tanpa jawaban akhir; tidak disimpan ke history");
    await sock.sendMessage(from, {
      text: "Jawabannya belum berhasil terbentuk. Coba kirim ulang, ya.",
    });
    return;
  }

  if (typeof options.onReplySuccess === "function") {
    try {
      await options.onReplySuccess({ reply, callOwner, summary, question });
    } catch (err) {
      console.error("[ai] onReplySuccess error:", err.message);
    }
  }

  if (!options.stateless && revision === (db.revision || 0)) {
    const userPromptEntry = isImage
      ? `[Mengirim gambar] ${question || "Jelaskan gambar ini."}`
      : question;
    pushHistory(db, historyJid, "user", userPromptEntry);
    pushHistory(db, historyJid, "assistant", reply);
    saveDatabase(db);
  }

  const usage = response.data?.usage;
  if (usage) {
    const usedModel =
      response.data?.model ||
      (isImage
        ? process.env.VISION_MODEL || "openai/gpt-4.1-mini"
        : process.env.TEXT_MODEL || DEFAULT_TEXT_MODEL);
    console.log(
      `[ai] model=${usedModel} in=${usage.prompt_tokens ?? 0} out=${usage.completion_tokens ?? 0} total=${usage.total_tokens ?? 0}`,
    );
  }

  if (options.voiceReply) {
    return reply;
  }

  for (let offset = 0; offset < reply.length; offset += 4000) {
    await sock.sendMessage(from, { text: reply.slice(offset, offset + 4000) });
  }
  return reply;
}

module.exports = {
  handleAi,
};
