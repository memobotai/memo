import { readFileSync, writeFileSync } from "node:fs";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version ?? "")) {
  throw new Error("Usage: pnpm version:sync <semver>");
}

for (const file of ["package.json", "apps/desktop/package.json", "apps/phone/package.json"]) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  data.version = version;
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

const phoneApp = JSON.parse(readFileSync("apps/phone/app.json", "utf8"));
phoneApp.expo.version = version;
phoneApp.expo.ios.buildNumber = version;
writeFileSync("apps/phone/app.json", `${JSON.stringify(phoneApp, null, 2)}\n`);

const pyproject = readFileSync("pyproject.toml", "utf8").replace(
  /^version = "[^"]+"/m,
  `version = "${version}"`,
);
writeFileSync("pyproject.toml", pyproject);

for (const [file, name] of [["uv.lock", "memo"]]) {
  const contents = readFileSync(file, "utf8");
  const pattern = new RegExp(`(\\[\\[package\\]\\]\\r?\\nname = "${name}"\\r?\\nversion = ")[^"]+(")`);
  if (!pattern.test(contents)) throw new Error(`Missing ${name} package in ${file}`);
  writeFileSync(file, contents.replace(pattern, (_, prefix, suffix) => `${prefix}${version}${suffix}`));
}
console.log(`Memo version synchronized to ${version}.`);
