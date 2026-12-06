const { handleGroupMessage, textOf } = require("./moderation");
const { handleGroupFeatures } = require("./features");
const { saveDatabase } = require("../../storage/database");
async function handleGroupChat(sock, db, msg, options = {}) {
  const moderated = await handleGroupMessage(sock, db, msg, saveDatabase);
  if (moderated || options.edited) return;
  if (
    !/^(?:\.(?:ai|sticker|welcome|group|menu)|\/menu)(?:\s|$)/i.test(
      textOf(msg.message).trim(),
    )
  )
    return;
  const task = () => handleGroupFeatures(sock, db, msg, saveDatabase);
  if (options.featureQueue) {
    if (!options.featureQueue.add(task))
      console.warn("[group-features] Antrean penuh");
    return;
  }
  return task();
}
module.exports = { handleGroupChat };
