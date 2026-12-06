const { normalizeIdentity } = require("../../storage/database");
const { groupState, findParticipant, bounded } = require("./context");
async function handleGroupWelcome(sock, db, event, recent = new Map()) {
  if (event.action !== "add" || !event.id?.endsWith("@g.us")) return;
  const state = groupState(db, event.id);
  if (state.active === false || !state.welcome) return;
  const metadata = await bounded(() => sock.groupMetadata(event.id));
  const botIds = [sock.user?.id, sock.user?.lid]
    .map(normalizeIdentity)
    .filter(Boolean);
  if (!findParticipant(metadata, botIds)) return;
  const targets = new Set();
  for (const participant of event.participants || []) {
    const candidate =
      typeof participant === "string"
        ? [participant]
        : [participant.id, participant.lid, participant.phoneNumber];
    const member = findParticipant(metadata, candidate);
    if (!member) continue;
    const aliases = [member.id, member.lid, member.phoneNumber]
      .map(normalizeIdentity)
      .filter(Boolean);
    if (aliases.some((id) => botIds.includes(id))) continue;
    const token = `${event.id}:${normalizeIdentity(member.lid || member.id)}`;
    if (Date.now() - (recent.get(token) || 0) < 60000) continue;
    recent.set(token, Date.now());
    if (recent.size > 5000) recent.delete(recent.keys().next().value);
    targets.add(member.id);
  }
  const members = [...targets];
  for (let i = 0; i < members.length; i += 10) {
    const mentions = members.slice(i, i + 10);
    await sock.sendMessage(event.id, {
      text: `👋 Selamat datang ${mentions.map((id) => "@" + id.split("@")[0]).join(", ")} di ${metadata.subject || "grup"}!\nPatuhi aturan grup. Ketik .menu untuk melihat fitur bot.`,
      mentions,
    });
  }
}

module.exports = { handleGroupWelcome };
