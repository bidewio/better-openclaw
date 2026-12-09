import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type GenerationInput, generate, getPresetById } from "@better-openclaw/core";
import { describe, expect, it } from "vitest";
import { detachedOts, listAnchors, runAnchor } from "./anchor.js";
import { recordStack } from "./stack-record.js";

describe("detachedOts", () => {
	it("writes the standard header, version, sha256 op and digest before the calendar bytes", () => {
		const digest = createHash("sha256").update("x").digest();
		const ots = detachedOts(digest, Buffer.from([0xf0, 0x01]));
		expect(ots.subarray(0, 31).toString("latin1")).toBe(
			"\u0000OpenTimestamps\u0000\u0000Proof\u0000¿\u0089âè\u0084è\u0092\u0094",
		);
		expect(ots[31]).toBe(0x01);
		expect(ots[32]).toBe(0x08);
		expect(ots.subarray(33, 65).equals(digest)).toBe(true);
		expect([...ots.subarray(65)]).toEqual([0xf0, 0x01]);
	});
});

describe("runAnchor", () => {
	it("stamps the newest entry, falling back to the next calendar", async () => {
		const dir = mkdtempSync(join(tmpdir(), "boc-anchor-"));
		const p = getPresetById("minimal");
		const input = {
			projectName: "a",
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
		const { entry } = recordStack(dir, input, generate(input), "generate");

		const seen: { url: string; body: Uint8Array }[] = [];
		await runAnchor(dir, {
			calendar: ["https://down.example", "https://up.example"],
			json: true,
			fetch: async (url, init) => {
				seen.push({ url, body: init.body });
				if (url.startsWith("https://down"))
					return { ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) };
				return {
					ok: true,
					status: 200,
					arrayBuffer: async () => new Uint8Array([0x00, 0x01]).buffer,
				};
			},
		});
		expect(seen.map((s) => s.url)).toEqual([
			"https://down.example/digest",
			"https://up.example/digest",
		]);
		const expected = createHash("sha256").update(`${entry.hash}\n`).digest();
		expect(Buffer.from(seen[1]?.body ?? []).equals(expected)).toBe(true);
		const [a] = listAnchors(dir);
		expect(a?.seq).toBe(0);
		expect(
			readFileSync(a?.ots ?? "")
				.subarray(33, 65)
				.equals(expected),
		).toBe(true);
	});
});
