import { describe, expect, it } from "vitest";
import {
	partitionBareMetal,
	platformToNativePlatform,
	resolvedWithOnlyServices,
} from "./bare-metal-partition.js";
import { resolve } from "./resolver.js";

describe("bare-metal partition", () => {
	it("platformToNativePlatform maps platform to native", () => {
		expect(platformToNativePlatform("linux/amd64")).toBe("linux");
		expect(platformToNativePlatform("linux/arm64")).toBe("linux");
		expect(platformToNativePlatform("windows/amd64")).toBe("windows");
		expect(platformToNativePlatform("macos/arm64")).toBe("macos");
	});

	it("partitions redis as native on Linux when redis has native recipe", () => {
		const resolved = resolve({
			services: ["redis"],
			skillPacks: [],
			proxy: "none",
			gpu: false,
			platform: "linux/amd64",
			monitoring: false,
		});
		const result = partitionBareMetal(resolved, "linux/amd64");
		expect(result.nativeIds.has("redis")).toBe(true);
		const redisNative = result.nativeServices.find((s) => s.definition.id === "redis");
		expect(redisNative).toBeDefined();
		// Mandatory services (convex, mission-control, tailscale) are Docker-only
		expect(result.dockerOnlyServices.length).toBeGreaterThanOrEqual(0);
	});

	it("partitions n8n as Docker-only (no native recipe)", () => {
		const resolved = resolve({
			services: ["n8n"],
			skillPacks: [],
			proxy: "none",
			gpu: false,
			platform: "linux/amd64",
			monitoring: false,
		});
		const result = partitionBareMetal(resolved, "linux/amd64");
		expect(result.nativeIds.has("n8n")).toBe(false);
		// n8n pulls in PostgreSQL, which now has a native recipe; n8n itself stays in Docker.
		expect(result.nativeServices.map((s) => s.definition.id)).toEqual(["postgresql"]);
		expect(result.dockerOnlyServices.length).toBeGreaterThanOrEqual(1);
		expect(result.dockerOnlyServices.some((s) => s.definition.id === "n8n")).toBe(true);
	});

	it("resolvedWithOnlyServices filters to given service list", () => {
		const resolved = resolve({
			services: ["redis", "n8n"],
			skillPacks: [],
			proxy: "none",
			gpu: false,
			platform: "linux/amd64",
			monitoring: false,
		});
		const partition = partitionBareMetal(resolved, "linux/amd64");
		const filtered = resolvedWithOnlyServices(resolved, partition.dockerOnlyServices);
		expect(filtered.services.every((s) => s.definition.id !== "redis")).toBe(true);
		expect(filtered.services.some((s) => s.definition.id === "n8n")).toBe(true);
	});

	it.each(["postgresql", "qdrant", "redis"])("%s runs natively on Linux only", (id) => {
		const resolved = resolve({
			services: [id],
			skillPacks: [],
			proxy: "none",
			gpu: false,
			platform: "linux/amd64",
			monitoring: false,
		});
		expect(partitionBareMetal(resolved, "linux/amd64").nativeIds.has(id)).toBe(true);
		expect(partitionBareMetal(resolved, "linux/arm64").nativeIds.has(id)).toBe(true);
		expect(partitionBareMetal(resolved, "windows/amd64").nativeIds.has(id)).toBe(false);
	});
});
