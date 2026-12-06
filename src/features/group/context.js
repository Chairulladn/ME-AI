const { normalizeIdentity } = require("../../storage/database");

function isGroupDefaultActive() {
  const raw = (process.env.GROUP_DEFAULT_ACTIVE || "").trim().toLowerCase();
  if (raw === "false" || raw === "0" || raw === "off") return false;
  if (raw === "true" || raw === "1" || raw === "on") return true;
  return true;
}

function groupState(db, jid) {
  db.groups ||= {};
  const state = (db.groups[jid] ||= {
    active: isGroupDefaultActive(),
    enabled: true,
    allowedDomains: [],
    strikes: {},
  });
  state.active ??= isGroupDefaultActive();
  state.welcome ??= true;
  state.mode ||= "warn";
  state.antivirtex ||= { enabled: false, mode: "kick", processed: [] };
  return state;
}

function identities(person) {
  return [person?.id, person?.lid, person?.phoneNumber]
    .map(normalizeIdentity)
    .filter(Boolean);
}
function findParticipant(metadata, candidates) {
  const ids = candidates.map(normalizeIdentity).filter(Boolean);
  return metadata.participants.find((person) =>
    identities(person).some((id) => ids.includes(id)),
  );
}
function isAdmin(person, metadata) {
  return Boolean(
    person &&
    (person.admin === "admin" ||
      person.admin === "superadmin" ||
      person.isAdmin ||
      person.isSuperAdmin ||
      identities(person).includes(normalizeIdentity(metadata.owner))),
  );
}
async function bounded(task) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error("Moderation request timeout")),
          20000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { groupState, identities, findParticipant, isAdmin, bounded };
