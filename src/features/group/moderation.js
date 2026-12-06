const { normalizeMessageContent } = require("@whiskeysockets/baileys");
const { normalizeIdentity } = require("../../storage/database");
const { domainOf, parseDomain, findLinks } = require("./rules/links");
const { detectVirtex } = require("./rules/virtex");
const {
  groupState,
  identities,
  findParticipant,
  isAdmin,
  bounded,
} = require("./context");

const MAX_STRIKES = 3;
const HELP = `🛡️ Moderasi grup
.antilink warn all
.antilink kick all
.antilink delete all
.antivirtex kick / delete / on / off / status
.antilink status
.antilink on / off
.antilink allow add example.com
.antilink allow remove example.com
.antilink allow list
.antilink reset @anggota

Semua link diblokir kecuali whitelist. Warn: keluar setelah 3 pelanggaran. Kick: langsung keluar. Delete: hapus saja. Admin dikecualikan. Bot harus admin. Whitelist berlaku untuk domain persis.`;

function textOf(message) {
  let content = normalizeMessageContent(message) || {};
  content =
    normalizeMessageContent(
      content.protocolMessage?.editedMessage ||
        content.editedMessage?.message ||
        content,
    ) || {};
  return [
    content.conversation,
    content.extendedTextMessage?.text,
    content.imageMessage?.caption,
    content.videoMessage?.caption,
    content.documentMessage?.caption,
    content.documentMessage?.fileName,
    content.buttonsResponseMessage?.selectedDisplayText,
    content.listResponseMessage?.title,
    content.extendedTextMessage?.matchedText,
    content.extendedTextMessage?.canonicalUrl,
  ]
    .filter((value) => typeof value === "string")
    .join("\n");
}

async function handleGroupMessage(sock, db, msg, saveDatabase) {
  const jid = msg.key?.remoteJid;
  const senderParticipant =
    msg.key?.participant ||
    (msg.key?.fromMe ? sock.user?.id || sock.user?.lid : null);
  if (!jid?.endsWith("@g.us") || !senderParticipant || !msg.key.id) return;
  const text = textOf(msg.message);
  const state = groupState(db, jid);
  if (state.active === false) return;
  if (
    msg.key.fromMe &&
    !/^\.(?:antilink|antivirtex)(?:\s|$)/i.test(text.trim())
  )
    return;
  const virtexReason = state.antivirtex.enabled ? detectVirtex(text) : null;
  const command =
    !virtexReason && /^\.(?:antilink|antivirtex)(?:\s|$)/i.test(text.trim());
  // Avoid running the URL regex over excessive input already rejected by anti-virtex.
  const links = virtexReason ? [] : findLinks(text);
  if (!command && !links.length && !virtexReason) return;
  if (
    !command &&
    !virtexReason &&
    (!state.enabled ||
      links.every((link) => state.allowedDomains.includes(domainOf(link))))
  )
    return;

  const metadata = await bounded(() => sock.groupMetadata(jid));
  const member = findParticipant(metadata, [
    senderParticipant,
    msg.key.participantAlt,
    ...(msg.key.fromMe ? [sock.user?.id, sock.user?.lid] : []),
  ]);
  const bot = findParticipant(metadata, [sock.user?.id, sock.user?.lid]);
  // No guessing identities or admin permissions when metadata is incomplete.
  if (!member) return;

  if (command && !isAdmin(member, metadata) && !links.length) {
    await sock.sendMessage(jid, {
      text: "Hanya admin grup yang dapat mengatur moderasi.",
    });
    return true;
  }
  if (command && isAdmin(member, metadata)) {
    const parts = text.trim().split("\n")[0].trim().split(/\s+/);
    const action = parts[1]?.toLowerCase();
    let reply;
    if (parts[0].toLowerCase() === ".antivirtex") {
      if (!action || action === "status")
        reply = `🛡️ Anti-virtex: ${state.antivirtex.enabled ? "ON" : "OFF"}, mode ${state.antivirtex.mode}. Admin dikecualikan.\n.antivirtex kick / delete / on / off / status`;
      else if (
        ["kick", "delete", "on", "off"].includes(action) &&
        parts.length === 2
      ) {
        state.antivirtex.enabled = action !== "off";
        if (["kick", "delete"].includes(action)) state.antivirtex.mode = action;
        saveDatabase(db);
        reply = `Anti-virtex ${state.antivirtex.enabled ? "ON" : "OFF"}, mode ${state.antivirtex.mode}. Admin dikecualikan.${state.antivirtex.enabled && !isAdmin(bot, metadata) ? " Jadikan bot admin untuk penegakan." : ""}`;
      } else reply = "Gunakan .antivirtex kick / delete / on / off / status";
      await bounded(() => sock.sendMessage(jid, { text: reply }));
      return true;
    }
    if (
      ["warn", "kick", "delete"].includes(action) &&
      parts.length === 3 &&
      parts[2].toLowerCase() === "all"
    ) {
      state.enabled = true;
      state.mode = action;
      saveDatabase(db);
      await bounded(() =>
        sock.sendMessage(jid, {
          text: `Anti-link ON: mode ${action}, semua link di luar whitelist. Admin dikecualikan.${!isAdmin(bot, metadata) ? " Jadikan bot admin untuk penegakan." : ""}`,
        }),
      );
      return true;
    }
    if (!action) reply = HELP;
    else if (action === "status")
      reply = `🛡️ Anti-link: ${state.enabled ? "ON" : "OFF"}\nBot admin: ${isAdmin(bot, metadata) ? "ya" : "belum"}\nMode: ${state.mode}\nAdmin dikecualikan\nBatas mode warn: ${MAX_STRIKES} pelanggaran\nWhitelist: ${state.allowedDomains.join(", ") || "kosong"}`;
    else if (["on", "off"].includes(action) && parts.length === 2) {
      state.enabled = action === "on";
      saveDatabase(db);
      reply = `Anti-link ${state.enabled ? "diaktifkan" : "dinonaktifkan"}.${state.enabled && !isAdmin(bot, metadata) ? " Jadikan bot admin agar penegakan dapat berjalan." : ""}`;
    } else if (action === "allow" && parts[2]?.toLowerCase() === "list")
      reply = `Whitelist: ${state.allowedDomains.join(", ") || "kosong"}`;
    else if (
      action === "allow" &&
      ["add", "remove"].includes(parts[2]?.toLowerCase()) &&
      parts.length === 4
    ) {
      const domain = parseDomain(parts[3]);
      if (!domain)
        reply =
          "Masukkan domain saja, misalnya example.com (tanpa https:// atau path).";
      else {
        const allow = new Set(state.allowedDomains);
        if (parts[2].toLowerCase() === "add") allow.add(domain);
        else allow.delete(domain);
        state.allowedDomains = [...allow];
        saveDatabase(db);
        reply = `Whitelist diperbarui: ${domain}`;
      }
    } else if (action === "reset") {
      const mentioned =
        normalizeMessageContent(msg.message)?.extendedTextMessage?.contextInfo
          ?.mentionedJid || [];
      const target =
        mentioned.length === 1 ? findParticipant(metadata, mentioned) : null;
      if (!target)
        reply = "Mention tepat satu anggota: .antilink reset @anggota";
      else {
        for (const id of identities(target)) delete state.strikes[id];
        saveDatabase(db);
        reply = "Hitungan pelanggaran anggota telah direset.";
      }
    } else reply = HELP;
    await sock.sendMessage(jid, { text: reply });
    return true;
  }

  if (isAdmin(member, metadata)) return;
  if (
    !virtexReason &&
    (!state.enabled ||
      !links.length ||
      links.every((link) => state.allowedDomains.includes(domainOf(link))))
  )
    return;

  if (!isAdmin(bot, metadata)) {
    // Limit reminders to avoid responding to every spam message. Never count unenforced violations.
    if (
      !state.lastAdminNotice ||
      Date.now() - state.lastAdminNotice > 3600000
    ) {
      state.lastAdminNotice = Date.now();
      saveDatabase(db);
      await sock.sendMessage(jid, {
        text: "🛡️ Pelanggaran aturan grup terdeteksi. Jadikan bot admin grup agar dapat menghapus pesan dan mengeluarkan pelanggar.",
      });
    }
    return true;
  }

  if (virtexReason) {
    const token = normalizeIdentity(member.id) + ":" + msg.key.id;
    if (state.antivirtex.processed.includes(token)) return true;
    await bounded(() => sock.sendMessage(jid, { delete: msg.key }));
    state.antivirtex.processed.push(token);
    state.antivirtex.processed = state.antivirtex.processed.slice(-128);
    saveDatabase(db);
    let notice = `🛡️ @${member.id.split("@")[0]}: pesan terindikasi virtex/teks berlebihan dihapus (${virtexReason}).`;
    if (state.antivirtex.mode === "kick") {
      let removed;
      try {
        removed = await bounded(() =>
          sock.groupParticipantsUpdate(jid, [member.id], "remove"),
        );
      } catch (err) {
        console.error("[antivirtex-kick]", err.message);
      }
      notice += removed?.some((item) => String(item.status) === "200")
        ? " Anggota dikeluarkan."
        : " Pengeluaran gagal; admin perlu memeriksa izin bot.";
    }
    await bounded(() =>
      sock.sendMessage(jid, { text: notice, mentions: [member.id] }),
    );
    return true;
  }

  const aliases = identities(member);
  const memberId =
    normalizeIdentity(member.lid) || normalizeIdentity(member.id);
  const prior = aliases.map((id) => state.strikes[id]).find(Boolean);
  const record = prior || { count: 0, messageIds: [] };
  // Persist IDs as well as counts so delivery replay/reconnect cannot count one message twice.
  if (record.messageIds.includes(msg.key.id)) return true;
  await bounded(() => sock.sendMessage(jid, { delete: msg.key }));
  if (state.mode === "warn") record.count += 1;
  record.messageIds.push(msg.key.id);
  record.messageIds = record.messageIds.slice(-64);
  for (const id of aliases) delete state.strikes[id];
  state.strikes[memberId] = record;
  saveDatabase(db);

  let result = `⚠️ @${member.id.split("@")[0]}: pesan berisi link terlarang dihapus. ${state.mode === "warn" ? `Pelanggaran ${record.count}/${MAX_STRIKES}.` : `Mode ${state.mode}.`}`;
  if (
    state.mode === "kick" ||
    (state.mode === "warn" && record.count >= MAX_STRIKES)
  ) {
    // WhatsApp administrators cannot be removed without demotion. Never demote automatically.
    if (isAdmin(member, metadata))
      result +=
        " Pengirim adalah admin; pengeluaran perlu ditangani admin grup lain.";
    else {
      let removed;
      try {
        removed = await bounded(() =>
          sock.groupParticipantsUpdate(jid, [member.id], "remove"),
        );
      } catch (err) {
        console.error("[moderation-kick]", err.message);
      }
      const success = removed?.some((item) => String(item.status) === "200");
      if (success) {
        record.removedAt = new Date().toISOString();
        saveDatabase(db);
        result += " Anggota telah dikeluarkan dari grup.";
      } else
        result +=
          " Pengeluaran gagal. Admin perlu memeriksa izin bot; hitungan tetap disimpan.";
    }
  } else if (state.mode === "warn")
    result += ` Pada pelanggaran ke-${MAX_STRIKES}, anggota akan dikeluarkan.`;
  await sock.sendMessage(jid, { text: result, mentions: [member.id] });
  return true;
}

module.exports = {
  handleGroupMessage,
  findLinks,
  domainOf,
  parseDomain,
  textOf,
  detectVirtex,
  groupState,
  findParticipant,
  isAdmin,
  bounded,
};
