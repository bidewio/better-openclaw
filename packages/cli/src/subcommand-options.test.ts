import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Runs the built CLI: `pnpm test` builds first; test:unit and test:watch don't, so
// they exclude this file. It is a command-line test because the bug was in how Commander split the options
// between "sign"/"anchor" and their subcommands, which calling run* can't show.
const tmp = mkdtempSync(join(tmpdir(), "boc-subcmd-"));
const bin = join(tmp, "bin");
mkdirSync(bin);
writeFileSync(join(bin, "cosign"), "#!/bin/sh\nexit 0\n");
chmodSync(join(bin, "cosign"), 0o755);

function cli(...args: string[]) {
	const r = spawnSync(
		process.execPath,
		[resolve(import.meta.dirname, "../dist/index.mjs"), ...args],
		{
			encoding: "utf8",
			env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, DISABLE_ANALYTICS: "true" },
		},
	);
	return { ...r, out: r.stdout + r.stderr };
}

describe("options given after a subcommand", { timeout: 60_000 }, () => {
	it("sign verify gets its own --dir and --key", () => {
		const r = cli("sign", "verify", "--dir", "some-stack", "--key", "cosign.pub");
		expect(r.out).toMatch(/No ledger entries in ".*\/some-stack"/);
		expect(r.status).toBe(1);
	});

	it("anchor list gets its own --dir, and the global --json still works after it", () => {
		const stack = join(tmp, "stack");
		mkdirSync(join(stack, ".boc", "anchors"), { recursive: true });
		writeFileSync(join(stack, ".boc", "anchors", "00003.txt.ots"), "x");
		const r = cli("anchor", "list", "--dir", stack, "--json");
		expect(r.status).toBe(0);
		expect(JSON.parse(r.stdout)).toEqual([expect.objectContaining({ seq: 3 })]);
	});
});
