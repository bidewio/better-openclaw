import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createTarGz, fileMode } from "./archive.js";

const files = {
	"docker-compose.yml": "services: {}\n",
	".env": "SECRET=1\n",
	"scripts/start.sh": "#!/bin/sh\necho hi\n",
	[`${"deep/".repeat(25)}file.md`]: "nested\n",
};

describe("createTarGz", () => {
	it("is deterministic", () => {
		expect(createTarGz(files).equals(createTarGz(files))).toBe(true);
	});

	it("writes valid ustar headers", () => {
		const tar = gunzipSync(createTarGz(files));
		expect(tar.length % 512).toBe(0);
		expect(tar.subarray(257, 262).toString()).toBe("ustar");
	});

	it("extracts with the system tar, keeping contents and modes", () => {
		const dir = mkdtempSync(join(tmpdir(), "boc-tar-"));
		const archive = join(dir, "stack.tar.gz");
		writeFileSync(archive, createTarGz(files));
		execFileSync("tar", ["-xzf", archive, "-C", dir]);
		for (const [path, content] of Object.entries(files)) {
			expect(readFileSync(join(dir, path), "utf8")).toBe(content);
		}
		expect(statSync(join(dir, ".env")).mode & 0o777).toBe(0o600);
		expect(statSync(join(dir, "scripts/start.sh")).mode & 0o777).toBe(0o755);
	});
});

describe("fileMode", () => {
	it("protects secrets and marks scripts executable", () => {
		expect(fileMode(".env")).toBe(0o600);
		expect(fileMode(".env.example")).toBe(0o644);
		expect(fileMode("scripts/x.sh")).toBe(0o755);
		expect(fileMode("docker-compose.yml")).toBe(0o644);
	});
});
