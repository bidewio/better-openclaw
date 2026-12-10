import { describe, expect, it } from "vitest";
import { generate } from "../generate.js";
import { getAllPresets, getPresetById } from "../presets/registry.js";
import { getAllServices } from "../services/registry.js";
import { getCoreServiceIds, getSupportTier } from "../services/support.js";
import type { GenerationInput } from "../types.js";
import { canonicalJson } from "./hash.js";
import {
	buildLockfile,
	diffFileHashes,
	normalizeForHash,
	parseLockfile,
	serializeLockfile,
	verifyLockfile,
} from "./lockfile.js";
import {
	buildProvenanceStatement,
	GENESIS,
	type LedgerEntry,
	ledgerToCsv,
	nextLedgerEntry,
	parseLedger,
	serializeLedgerEntry,
	verifyLedger,
} from "./provenance.js";

function inputFor(presetId: string): GenerationInput {
	const p = getPresetById(presetId);
	if (!p) throw new Error(presetId);
	return {
		projectName: "lock-test",
		services: p.services,
		skillPacks: p.skillPacks ?? [],
		aiProviders: [],
		gsdRuntimes: [],
		notificationProviders: [],
		proxy: "caddy",
		gpu: false,
		platform: "linux/amd64",
		deployment: "local",
		deploymentType: "docker",
		generateSecrets: true,
		openclawVersion: "latest",
		monitoring: true,
		openclawImage: "official",
		openclawInstallMethod: "docker",
		deployTarget: "local",
		hardened: true,
	} as GenerationInput;
}

describe("canonicalJson", () => {
	it("sorts keys at every level and drops undefined", () => {
		expect(canonicalJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: undefined } })).toBe(
			'{"a":{"d":[{"y":2,"z":1}]},"b":1}',
		);
	});
});

describe("lockfile", () => {
	const input = inputFor("researcher");

	it("gives the same stack hash for two runs with fresh secrets and timestamps", () => {
		const a = buildLockfile(input, generate(input));
		const b = buildLockfile(input, generate(input));
		expect(a.stackHash).toBe(b.stackHash);
		expect(canonicalJson(a)).toBe(canonicalJson(b));
	});

	it("never stores secret values", () => {
		const result = generate(input);
		const lock = serializeLockfile(buildLockfile(input, result));
		const secretValues = (result.files[".env"] ?? "")
			.split("\n")
			.map((l) => l.split("=").slice(1).join("="))
			.filter((v) => /^[0-9a-f]{32,}$/.test(v));
		expect(secretValues.length).toBeGreaterThan(0);
		for (const v of secretValues) expect(lock).not.toContain(v);
	});

	it("changes when the selection changes", () => {
		const other = { ...input, services: [...input.services, "meilisearch"] };
		const a = buildLockfile(input, generate(input));
		const b = buildLockfile(other, generate(other));
		expect(a.stackHash).not.toBe(b.stackHash);
		expect(diffFileHashes(a.files, b.files).map((d) => d.path)).toContain("docker-compose.yml");
	});

	it("verifies as reproducible and round-trips through JSON", () => {
		const lock = parseLockfile(serializeLockfile(buildLockfile(input, generate(input))));
		const v = verifyLockfile(lock);
		expect(v.reproducible).toBe(true);
		expect(v.drift).toEqual([]);
		expect(v.coreVersionMatches && v.registryMatches).toBe(true);
	});

	it("reports drift when a recorded hash is wrong", () => {
		const lock = buildLockfile(input, generate(input));
		lock.files["docker-compose.yml"] = "0".repeat(64);
		const v = verifyLockfile({ ...lock, stackHash: "x" });
		expect(v.reproducible).toBe(false);
		expect(v.drift).toEqual([{ path: "docker-compose.yml", status: "changed" }]);
	});

	it("hashes env files by key only and ignores generated-at comments", () => {
		expect(normalizeForHash(".env", "# Generated at 2026-01-01T00:00:00.000Z\nA=1\nB=2")).toBe(
			"A\nB",
		);
		expect(normalizeForHash("x.sh", "# Generated at 2026-01-01T00:00:00.000Z\necho hi")).toBe(
			"echo hi",
		);
		expect(
			normalizeForHash("m.json", '{"generatedAt":"2026-01-01T00:00:00.000Z","b":1,"a":2}'),
		).toBe('{"a":2,"b":1,"generatedAt":"<timestamp>"}');
	});

	it("is deterministic for every preset", () => {
		for (const p of getAllPresets()) {
			const i = inputFor(p.id);
			expect(buildLockfile(i, generate(i)).stackHash, p.id).toBe(
				buildLockfile(i, generate(i)).stackHash,
			);
		}
	});
});

describe("provenance ledger", () => {
	const input = inputFor("researcher");
	const lock = buildLockfile(input, generate(input));
	const statement = (action: "generate" | "add", ts: string) =>
		buildProvenanceStatement({ action, lock, actor: "dev", host: "box", timestamp: ts });

	function chain(n: number): LedgerEntry[] {
		const entries: LedgerEntry[] = [];
		for (let i = 0; i < n; i++)
			entries.push(nextLedgerEntry(entries, statement(i ? "add" : "generate", `t${i}`)));
		return entries;
	}

	it("builds an in-toto statement over the compose file", () => {
		const s = statement("generate", "t");
		expect(s._type).toBe("https://in-toto.io/Statement/v1");
		expect(s.subject.map((x) => x.name)).toContain("docker-compose.yml");
		expect(s.predicate.stackHash).toBe(lock.stackHash);
	});

	it("links entries and verifies an intact chain", () => {
		const entries = chain(3);
		expect(entries[0]?.prev).toBe(GENESIS);
		expect(entries[1]?.prev).toBe(entries[0]?.hash);
		const text = entries.map(serializeLedgerEntry).join("");
		expect(verifyLedger(parseLedger(text))).toMatchObject({ ok: true, entries: 3 });
	});

	it("detects an edited, removed or reordered entry", () => {
		const edited = chain(3);
		if (edited[1]) edited[1].statement.predicate.actor = "someone-else";
		expect(verifyLedger(edited)).toMatchObject({ ok: false, brokenAt: 1 });

		const removed = chain(3);
		removed.splice(1, 1);
		expect(verifyLedger(removed).ok).toBe(false);

		const swapped = chain(3);
		[swapped[1], swapped[2]] = [swapped[2] as LedgerEntry, swapped[1] as LedgerEntry];
		expect(verifyLedger(swapped).ok).toBe(false);
	});

	it("exports CSV with one row per entry", () => {
		const csv = ledgerToCsv(chain(2)).trim().split("\n");
		expect(csv).toHaveLength(3);
		expect(csv[0]).toContain("stackHash");
	});
});

describe("support tier", () => {
	it("marks every preset service as core and leaves others community", () => {
		const core = getCoreServiceIds();
		for (const p of getAllPresets()) for (const s of p.services) expect(core.has(s), s).toBe(true);
		const community = getAllServices().filter((s) => getSupportTier(s.id) === "community");
		expect(community.length).toBeGreaterThan(0);
		expect(core.size + community.length).toBe(getAllServices().length);
	});
});

describe("review fixes", () => {
	it("keeps an own __proto__ member in canonical JSON", () => {
		expect(canonicalJson(JSON.parse('{"__proto__":{"x":1}}'))).toBe('{"__proto__":{"x":1}}');
	});

	it("ignores the README footer date", () => {
		const a = "x\n\nGenerated by [better-openclaw](https://better-openclaw.dev) • 2026-12-09\n";
		const b = a.replace("2026-12-09", "2026-12-10");
		expect(normalizeForHash("README.md", a)).toBe(normalizeForHash("README.md", b));
	});

	it("rejects a lockfile whose file hashes do not add up to its stack hash", () => {
		const input = inputFor("minimal");
		const lock = buildLockfile(input, generate(input));
		const edited = { ...lock, files: { ...lock.files, "docker-compose.yml": "0".repeat(64) } };
		const out = verifyLockfile(edited);
		expect(out.consistent).toBe(false);
		expect(out.reproducible).toBe(false);
		expect(verifyLockfile(lock).consistent).toBe(true);
	});

	it("records the agent gateway, outside image policy", () => {
		const input = inputFor("minimal");
		const gw = buildLockfile(input, generate(input)).services.find(
			(s) => s.id === "openclaw-gateway",
		);
		expect(gw).toMatchObject({ source: "generator" });
		expect(gw?.image).toMatch(/^ghcr\.io\/openclaw\/openclaw:/);
	});

	it("fails on an invalid ledger line instead of stopping early", () => {
		const input = inputFor("minimal");
		const lock = buildLockfile(input, generate(input));
		const st = buildProvenanceStatement({
			action: "generate",
			lock,
			actor: "a",
			host: "h",
			timestamp: "t",
		});
		const e0 = nextLedgerEntry([], st);
		const out = verifyLedger(parseLedger(`null\n${serializeLedgerEntry(e0)}`));
		expect(out.ok).toBe(false);
		expect(out.brokenAt).toBe(0);
	});
});
