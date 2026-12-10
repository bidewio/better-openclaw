import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type GenerationInput, generate, getPresetById, verifyLedger } from "@better-openclaw/core";
import { describe, expect, it } from "vitest";
import { preserveEnvValues, readLedgerEntries, readLock, recordStack } from "./stack-record.js";

function input(): GenerationInput {
	const p = getPresetById("minimal");
	return {
		projectName: "rec",
		services: p?.services ?? [],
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

describe("recordStack", () => {
	it("writes the lockfile and a linked ledger entry per change", () => {
		process.env.BOC_ACTOR = "ci@example.com";
		const dir = mkdtempSync(join(tmpdir(), "boc-rec-"));
		const i = input();
		const first = recordStack(dir, i, generate(i), "generate");
		const second = recordStack(dir, i, generate(i), "update");
		expect(readLock(dir)?.stackHash).toBe(first.lock.stackHash);
		const entries = readLedgerEntries(dir);
		expect(entries).toHaveLength(2);
		expect(entries[1]?.statement.predicate.previousStackHash).toBe(first.lock.stackHash);
		expect(entries[1]?.statement.predicate.actor).toBe("ci@example.com");
		expect(second.entry.prev).toBe(first.entry.hash);
		expect(verifyLedger(entries).ok).toBe(true);
	});
});

describe("preserveEnvValues", () => {
	it("keeps existing values and adds only new keys", () => {
		const dir = mkdtempSync(join(tmpdir(), "boc-env-"));
		writeFileSync(join(dir, ".env"), "# old\nDB_PASSWORD=keepme\nREMOVED=x\n");
		const files = { ".env": "# new\nDB_PASSWORD=fresh\nNEW_KEY=new\n" };
		preserveEnvValues(dir, files);
		expect(files[".env"]).toBe("# new\nDB_PASSWORD=keepme\nNEW_KEY=new\n");
		expect(readFileSync(join(dir, ".env"), "utf8")).toContain("keepme");
	});
});

describe("preserveEnvValues review fixes", () => {
	it("reads CRLF files, refreshes COMPOSE_FILE and updates embedded bundles", () => {
		const dir = mkdtempSync(join(tmpdir(), "boc-env2-"));
		writeFileSync(
			join(dir, ".env"),
			"POSTGRES_PASSWORD=keepme\r\nCOMPOSE_FILE=docker-compose.yml\r\n",
		);
		const env = "POSTGRES_PASSWORD=fresh\nCOMPOSE_FILE=docker-compose.yml:docker-compose.ai.yml\n";
		const files = {
			".env": env,
			"cloud-init.yml":
				"      POSTGRES_PASSWORD=fresh\n      COMPOSE_FILE=docker-compose.yml:docker-compose.ai.yml\n",
		};
		preserveEnvValues(dir, files);
		expect(files[".env"]).toBe(
			"POSTGRES_PASSWORD=keepme\nCOMPOSE_FILE=docker-compose.yml:docker-compose.ai.yml\n",
		);
		expect(files["cloud-init.yml"]).toContain("      POSTGRES_PASSWORD=keepme\n");
		expect(files["cloud-init.yml"]).toContain(
			"COMPOSE_FILE=docker-compose.yml:docker-compose.ai.yml",
		);
	});

	it("leaves the lockfile alone when the ledger is unreadable", () => {
		const dir = mkdtempSync(join(tmpdir(), "boc-rec2-"));
		const i = input();
		const first = recordStack(dir, i, generate(i), "generate");
		writeFileSync(join(dir, ".boc/ledger.jsonl"), "{not json\n");
		expect(() =>
			recordStack(
				dir,
				{ ...i, projectName: "other" },
				generate({ ...i, projectName: "other" }),
				"update",
			),
		).toThrow();
		expect(readLock(dir)?.stackHash).toBe(first.lock.stackHash);
	});
});
