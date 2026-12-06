const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");
const paths = require("../../src/config/paths");

test("refactored modules preserve original database/session/temp locations", () => {
  const root = path.resolve(__dirname, "../..");
  assert.equal(paths.ROOT_DIR, root);
  assert.equal(paths.DEFAULT_DATABASE_PATH, path.join(root, "database.json"));
  assert.equal(paths.SESSION_DIR, path.join(root, "session"));
  assert.equal(paths.TEMP_DIR, path.join(root, "temp"));
  assert.equal(paths.ENV_PATH, path.join(root, ".env"));
});

test("runtime storage paths do not change when launched from another working directory", () => {
  const modulePath = require.resolve("../../src/config/paths");
  const output = execFileSync(
    process.execPath,
    [
      "-e",
      `process.stdout.write(JSON.stringify(require(${JSON.stringify(modulePath)})))`,
    ],
    { cwd: os.tmpdir(), encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(output), paths);
});
