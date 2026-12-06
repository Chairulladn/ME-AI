// Validate the module layout without starting WhatsApp or contacting an API.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { ROOT_DIR } = require("../src/config/paths");

function javascriptFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory()
      ? javascriptFiles(file)
      : /\.(?:js|cjs)$/.test(file)
        ? [file]
        : [];
  });
}
const files = [
  path.join(ROOT_DIR, "index.js"),
  path.join(ROOT_DIR, "ecosystem.config.cjs"),
  ...["src", "scripts", "test"].flatMap((dir) =>
    javascriptFiles(path.join(ROOT_DIR, dir)),
  ),
];
let failed = false;
for (const file of files) {
  const syntax = spawnSync(process.execPath, ["--check", file], {
    encoding: "utf8",
  });
  if (syntax.status !== 0) {
    failed = true;
    console.error(syntax.stderr || syntax.error?.message);
  }
  const text = fs.readFileSync(file, "utf8");
  for (const match of text.matchAll(/require\(["'](\.[^"']+)["']\)/g)) {
    try {
      require.resolve(path.resolve(path.dirname(file), match[1]));
    } catch {
      failed = true;
      console.error(
        `${path.relative(ROOT_DIR, file)}: import tidak ditemukan: ${match[1]}`,
      );
    }
  }
}
if (!failed) console.log(`OK: sintaks dan import lokal ${files.length} file.`);
process.exitCode = failed ? 1 : 0;
