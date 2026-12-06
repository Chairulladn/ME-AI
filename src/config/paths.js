const path = require("path");
const ROOT_DIR = path.resolve(__dirname, "../..");
module.exports = {
  ROOT_DIR,
  ENV_PATH: path.join(ROOT_DIR, ".env"),
  SESSION_DIR: path.join(ROOT_DIR, "session"),
  TEMP_DIR: path.join(ROOT_DIR, "temp"),
  DEFAULT_DATABASE_PATH: path.join(ROOT_DIR, "database.json"),
};
