import { describe, expect, it } from "vitest";
import { planPorts, runsElsewhere } from "./ports.js";

const busy = new Map([["redis", new Map([[6379, 6380]])]]);

describe("planPorts", () => {
	it("moves busy ports by default for a stack that runs here", () => {
		expect(planPorts({ reassignments: busy, reproducible: false, remote: false })).toEqual({
			portOverrides: { redis: { 6379: 6380 } },
			reason: "reassigned",
		});
	});

	it("keeps every defined port in reproducible mode", () => {
		expect(planPorts({ reassignments: busy, reproducible: true, remote: false })).toEqual({
			portOverrides: undefined,
			reason: "kept-reproducible",
		});
	});

	it("never adjusts a stack that runs on another machine", () => {
		expect(
			planPorts({ reassignments: busy, reproducible: false, remote: true }).portOverrides,
		).toBeUndefined();
	});

	it("changes nothing when there are no conflicts", () => {
		expect(planPorts({ reassignments: new Map(), reproducible: false, remote: false }).reason).toBe(
			"no-conflicts",
		);
	});
});

describe("runsElsewhere", () => {
	it.each([
		["vps", undefined, true],
		["sandbox", undefined, true],
		["local", "vps", true],
		["local", "clawexa", true],
		["local", "local", false],
		[undefined, undefined, false],
	])("deploy=%s deployment=%s -> %s", (target, deployment, expected) => {
		expect(runsElsewhere(target, deployment)).toBe(expected);
	});
});
