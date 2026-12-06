const {
  checkOwner,
  extractOwnerNumbers,
  normalizeIdentity,
} = require("../storage/database");

const DEFAULT_OFFLINE_WAIT_MS = 60 * 1000;

function getOfflineWaitMs() {
  const raw = process.env.OWNER_OFFLINE_MINUTES;
  if (raw !== undefined && raw.trim() !== "") {
    const minutes = Number(raw);
    if (Number.isFinite(minutes) && minutes >= 0) {
      return minutes * 60 * 1000;
    }
  }
  return DEFAULT_OFFLINE_WAIT_MS;
}

const sentByBotIds = new Set();

const state = {
  online: false,
  lastActiveAt: 0,
  mode: "auto", // "auto" | "force_bot" | "force_pause"
};

function rememberBotSentId(id) {
  if (!id || typeof id !== "string") return;
  sentByBotIds.add(id);
  if (sentByBotIds.size > 2000) {
    sentByBotIds.delete(sentByBotIds.keys().next().value);
  }
}

function consumeBotSentId(id) {
  if (!id || typeof id !== "string") return false;
  return sentByBotIds.delete(id);
}

function recordOwnerActivity(now = Date.now()) {
  state.lastActiveAt = now;
}

function recordOwnerPresence(presence, now = Date.now()) {
  if (
    presence === "available" ||
    presence === "composing" ||
    presence === "recording"
  ) {
    state.online = true;
    state.lastActiveAt = now;
  } else if (presence === "unavailable") {
    if (state.online) {
      state.lastActiveAt = now;
    }
    state.online = false;
  }
}

function handlePresenceEvent(event, selfIdentities = [], now = Date.now()) {
  if (!event || typeof event.presences !== "object" || !event.presences) return;
  const normalizedSelf = selfIdentities.map(normalizeIdentity).filter(Boolean);
  for (const [jid, info] of Object.entries(event.presences)) {
    const candidates = [jid, event.id].filter(Boolean);
    const normalizedCandidates = candidates
      .map(normalizeIdentity)
      .filter(Boolean);
    const isSelfOrOwner =
      checkOwner(candidates) ||
      (normalizedSelf.length > 0 &&
        normalizedCandidates.some((c) => normalizedSelf.includes(c)));
    if (!isSelfOrOwner) continue;
    const status = info?.lastKnownPresence || info?.presence;
    if (status) {
      console.log(`[presence] Status owner (${jid}): ${status}`);
      recordOwnerPresence(status, now);
    }
  }
}

function setAutoMode(mode, now = Date.now()) {
  if (mode === "on" || mode === "bot") {
    state.mode = "force_bot";
  } else if (mode === "off" || mode === "pause" || mode === "online") {
    state.mode = "force_pause";
    state.lastActiveAt = now;
  } else {
    state.mode = "auto";
  }
  return getPresenceStatus(now);
}

function getPresenceStatus(now = Date.now()) {
  const waitMs = getOfflineWaitMs();
  const elapsedMs =
    state.lastActiveAt > 0 ? Math.max(0, now - state.lastActiveAt) : Infinity;
  const withinCooldown = state.lastActiveAt > 0 && elapsedMs < waitMs;
  const remainingMs = withinCooldown ? waitMs - elapsedMs : 0;

  let shouldAutoReply = true;
  let reason = "owner_offline";

  if (state.mode === "force_bot") {
    shouldAutoReply = true;
    reason = "forced_on";
  } else if (state.mode === "force_pause") {
    shouldAutoReply = false;
    reason = "forced_pause";
  } else if (state.online) {
    shouldAutoReply = false;
    reason = "owner_online";
  } else if (withinCooldown) {
    shouldAutoReply = false;
    reason = "cooldown";
  }

  return {
    shouldAutoReply,
    reason,
    mode: state.mode,
    online: state.online,
    lastActiveAt: state.lastActiveAt,
    waitMs,
    remainingMs,
  };
}

function shouldBotAutoReply(now = Date.now()) {
  return getPresenceStatus(now).shouldAutoReply;
}

function resetOwnerPresence() {
  state.online = false;
  state.lastActiveAt = 0;
  state.mode = "auto";
  sentByBotIds.clear();
}

function getOwnerSubscriptionJids(sockUser) {
  const jids = new Set([...extractOwnerNumbers()]);
  if (sockUser?.id) {
    const normId = normalizeIdentity(sockUser.id);
    if (normId) jids.add(normId);
  }
  if (sockUser?.lid) {
    const normLid = normalizeIdentity(sockUser.lid);
    if (normLid) jids.add(normLid);
  }
  return [...jids];
}

module.exports = {
  DEFAULT_OFFLINE_WAIT_MS,
  getOfflineWaitMs,
  rememberBotSentId,
  consumeBotSentId,
  recordOwnerActivity,
  recordOwnerPresence,
  handlePresenceEvent,
  setAutoMode,
  getPresenceStatus,
  shouldBotAutoReply,
  resetOwnerPresence,
  getOwnerSubscriptionJids,
};
