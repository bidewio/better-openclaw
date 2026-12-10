import { describe, expect, it } from "vitest";
import { generateAddonStack } from "../addon-stack.js";
import { addonStackHash } from "./addon-hash.js";

describe("addonStackHash", () => {
	const input = { instanceId: "abc123", services: ["qdrant", "searxng"] };

	it("is stable across runs with fresh secrets", () => {
		const a = generateAddonStack(input as never);
		const b = generateAddonStack(input as never);
		expect(a.envFile).not.toBe(b.envFile);
		expect(addonStackHash(a)).toBe(addonStackHash(b));
	});

	it("changes with the selection", () => {
		const a = generateAddonStack(input as never);
		const b = generateAddonStack({ ...input, services: ["qdrant"] } as never);
		expect(addonStackHash(a)).not.toBe(addonStackHash(b));
	});
});
