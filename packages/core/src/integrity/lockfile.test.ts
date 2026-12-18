import { describe, expect, it } from "vitest";
import { normalizeForHash } from "./lockfile.js";

describe("openclaw.json bookkeeping", () => {
	it("ignores the meta OpenClaw rewrites at every start", () => {
		const generated = JSON.stringify({
			meta: { lastTouchedVersion: "latest" },
			agents: { entries: { main: {} } },
		});
		const afterBoot = JSON.stringify({
			agents: { entries: { main: {} } },
			meta: { lastTouchedVersion: "2026.12.14", migrations: { modelPolicyAllowlist: true } },
		});
		const path = "openclaw/config/openclaw.json";
		expect(normalizeForHash(path, afterBoot)).toBe(normalizeForHash(path, generated));
		// Only there: other JSON files keep their meta.
		expect(normalizeForHash("x/other.json", afterBoot)).not.toBe(
			normalizeForHash("x/other.json", generated),
		);
	});
});
