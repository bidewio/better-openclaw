// Writes src/version.ts from package.json so the version a lockfile records
// always matches the published package. Runs before every build.
import { readFileSync, writeFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const target = new URL("../src/version.ts", import.meta.url);
const body = `/** Version of @better-openclaw/core. Written from package.json by scripts/write-version.mjs. */\nexport const CORE_VERSION = "${version}";\n`;
let current = "";
try {
	current = readFileSync(target, "utf8");
} catch {}
if (current !== body) writeFileSync(target, body);
