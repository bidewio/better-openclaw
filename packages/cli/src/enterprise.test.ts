import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	buildLockfile,
	type GenerationInput,
	generate,
	getPresetById,
	verifyLedger,
} from "@better-openclaw/core";
import { beforeAll, describe, expect, it } from "vitest";
import { dataRisks, runFork, runRollback } from "./revisions.js";
import { countSeverities, exceeds } from "./scan.js";
import { secretKeys } from "./secrets.js";
import { signedPayload } from "./sign.js";
import { createSnapshot, type Runner, restoreSnapshot } from "./snapshots.js";
import { regenerate } from "./stack-ops.js";
import { readLedgerEntries, readLock, recordStack } from "./stack-record.js";
import { writeProject } from "./writer.js";

beforeAll(() => {
	process.env.BOC_ACTOR = "test@example.com";
	process.env.DISABLE_ANALYTICS = "true";
});

function input(name = "ent"): GenerationInput {
	return {
		projectName: name,
		services: getPresetById("minimal")?.services ?? [],
		skillPacks: [],
		aiProviders: [],
		gsdRuntimes: [],
		notificationProviders: [],
		proxy: "none",
		gpu: false,
		platform: "linux/amd64",
		deployment: "local",
		deploymentType: "docker",
		generateSecrets: true,
		openclawVersion: "latest",
		monitoring: false,
		openclawImage: "official",
		openclawInstallMethod: "docker",
		deployTarget: "local",
		hardened: true,
	} as GenerationInput;
}

async function newStack(): Promise<string> {
	const dir = mkdtempSync(join(tmpdir(), "boc-ent-"));
	const i = input();
	const result = generate(i);
	await writeProject(dir, result.files, { force: true });
	recordStack(dir, i, result, "generate");
	return dir;
}

function envValue(dir: string, key: string): string | undefined {
	const line = readFileSync(join(dir, ".env"), "utf8")
		.split("\n")
		.find((l) => l.startsWith(`${key}=`));
	return line?.slice(key.length + 1);
}

describe("rollback", () => {
	it("returns to an earlier revision, keeps secrets, and records it", async () => {
		const dir = await newStack();
		const first = readLock(dir);
		const token = envValue(dir, "OPENCLAW_GATEWAY_TOKEN");
		expect(token).toBeTruthy();

		const current = readLock(dir);
		if (!current) throw new Error("no lock");
		await regenerate(
			dir,
			{ ...current.input, services: [...current.input.services, "meilisearch"] },
			"add",
		);
		expect(readLock(dir)?.stackHash).not.toBe(first?.stackHash);
		expect(readFileSync(join(dir, "docker-compose.yml"), "utf8")).toContain("meilisearch");

		await runRollback(dir, { to: "0" });
		expect(readLock(dir)?.stackHash).toBe(first?.stackHash);
		expect(readFileSync(join(dir, "docker-compose.yml"), "utf8")).not.toContain("meilisearch");
		expect(envValue(dir, "OPENCLAW_GATEWAY_TOKEN")).toBe(token);

		const entries = readLedgerEntries(dir);
		expect(entries.map((e) => e.statement.predicate.action)).toEqual([
			"generate",
			"add",
			"rollback",
		]);
		expect(entries[2]?.statement.predicate.ref).toBe("revision 0");
		expect(verifyLedger(entries).ok).toBe(true);
	});
});

describe("fork", () => {
	it("copies the stack with a new name and fresh secrets", async () => {
		const src = await newStack();
		const dest = join(mkdtempSync(join(tmpdir(), "boc-fork-")), "staging");
		await runFork(src, dest, {});
		const lock = readLock(dest);
		expect(lock?.input.projectName).toBe("staging");
		expect(lock?.services.map((s) => s.id)).toEqual(readLock(src)?.services.map((s) => s.id));
		expect(envValue(dest, "OPENCLAW_GATEWAY_TOKEN")).not.toBe(
			envValue(src, "OPENCLAW_GATEWAY_TOKEN"),
		);
		const entry = readLedgerEntries(dest)[0];
		expect(entry?.statement.predicate.action).toBe("fork");
		expect(entry?.statement.predicate.ref).toContain(readLock(src)?.stackHash ?? "x");
	});
});

describe("dataRisks", () => {
	it("flags a data-holding service whose image changes", () => {
		const i = input();
		const a = buildLockfile(i, generate(i));
		const b = structuredClone(a);
		const pg = b.services.find((s) => s.volumes.length > 0);
		if (!pg) throw new Error("no service with volumes");
		pg.image = `${pg.image}-older`;
		expect(dataRisks(a, b)).toEqual([
			{ service: pg.id, from: `${pg.image.replace("-older", "")}`, to: pg.image },
		]);
		expect(dataRisks(a, a)).toEqual([]);
	});
});

describe("snapshots", () => {
	/** A fake Docker: projects come from the directory, tar writes real archive files. */
	function fakeDocker(projects: Record<string, string>, running: string[]) {
		const calls: string[][] = [];
		const run: Runner = (cmd, args, opts) => {
			calls.push([cmd, ...args]);
			const joined = args.join(" ");
			if (joined.startsWith("compose config"))
				return JSON.stringify({ name: projects[opts?.cwd ?? ""] ?? "unknown" });
			if (joined.startsWith("volume ls")) return "src_pg-data\tpg-data\nsrc_cache\tcache\n";
			if (joined.startsWith("compose ps")) return `${running.join("\n")}\n`;
			if (args.includes("czf")) {
				const backup = args[args.indexOf("-v", args.indexOf("-v") + 1) + 1]?.split(":")[0] ?? "";
				const file = args[args.indexOf("czf") + 1]?.replace("/backup/", "") ?? "";
				writeFileSync(join(backup, file), "archive");
			}
			return "";
		};
		return { run, calls };
	}

	it("restores a source stack's archives into the destination's volumes", () => {
		const src = mkdtempSync(join(tmpdir(), "boc-snap-src-"));
		const dest = mkdtempSync(join(tmpdir(), "boc-snap-dst-"));
		const { run, calls } = fakeDocker({ [src]: "src", [dest]: "fork" }, ["postgres"]);
		const m = createSnapshot(src, { id: "s1", run });
		expect(m.volumes.map((v) => v.key)).toEqual(["pg-data", "cache"]);
		// Only the running service is stopped and started again.
		expect(calls.some((c) => c.join(" ") === "docker compose stop postgres")).toBe(true);
		expect(calls.some((c) => c.join(" ") === "docker compose start postgres")).toBe(true);
		expect(calls.some((c) => c.join(" ") === "docker compose start")).toBe(false);

		calls.length = 0;
		restoreSnapshot(dest, "s1", { fromDir: src, run });
		const created = calls
			.filter((c) => c[1] === "volume" && c[2] === "create")
			.map((c) => c.at(-1));
		expect(created).toEqual(["fork_pg-data", "fork_cache"]);
		const restores = calls.filter((c) => c.includes("restore"));
		expect(restores.map((c) => [c[c.indexOf("-v") + 1], c.at(-1)])).toEqual([
			["fork_pg-data:/volume", "pg-data.tar.gz"],
			["fork_cache:/volume", "cache.tar.gz"],
		]);
		expect(
			restores.every((c) => c.some((a) => a.startsWith(`${src}/.boc/snapshots/s1:/backup`))),
		).toBe(true);
	});

	it("refuses bad ids, existing ids and incomplete snapshots", () => {
		const dir = mkdtempSync(join(tmpdir(), "boc-snap-x-"));
		const { run } = fakeDocker({ [dir]: "src" }, []);
		expect(() => createSnapshot(dir, { id: "../escape", run })).toThrow(/Invalid snapshot id/);
		createSnapshot(dir, { id: "s1", run });
		expect(() => createSnapshot(dir, { id: "s1", run })).toThrow(/already exists/);
		rmSync(join(dir, ".boc/snapshots/s1/cache.tar.gz"));
		expect(() => restoreSnapshot(dir, "s1", { run })).toThrow(/incomplete/);
	});
});

describe("scan helpers", () => {
	it("counts severities and applies the accepted maximum", () => {
		const counts = countSeverities({
			Results: [
				{ Vulnerabilities: [{ Severity: "HIGH" }, { Severity: "CRITICAL" }, { Severity: "low" }] },
			],
		});
		expect(counts).toEqual({ LOW: 1, MEDIUM: 0, HIGH: 1, CRITICAL: 1 });
		expect(exceeds(counts, "HIGH")).toBe(1);
		expect(exceeds(counts, "MEDIUM")).toBe(2);
		expect(exceeds(counts, "CRITICAL")).toBe(0);
	});
});

describe("secretKeys", () => {
	it("picks keys whose value differs from the example", () => {
		const env = "A=1\nPASS=abc123\nEMPTY=\n";
		const example = "A=1\nPASS=your_pass_here\nEMPTY=\n";
		expect(secretKeys(env, example)).toEqual(["PASS"]);
	});
});

describe("signedPayload", () => {
	it("covers the entry hash and statement, not attachments", async () => {
		const dir = await newStack();
		const [entry] = readLedgerEntries(dir);
		if (!entry) throw new Error("no entry");
		const a = signedPayload(entry);
		const b = signedPayload({ ...entry, attachments: [{ kind: "x", ref: "y" }] });
		expect(a).toBe(b);
		expect(a).toContain(entry.hash);
		mkdirSync(join(dir, "x"), { recursive: true });
		writeFileSync(join(dir, "x", "p"), a);
	});
});
