import { getAllServices } from "@better-openclaw/core/services/registry";
import type { ServiceDefinition } from "@better-openclaw/core/types";
import { describe, expect, it } from "vitest";
import { connectionOptions, explainConnection } from "./connections";
import { buildCanvasGraph } from "./graph";

const all = new Map(getAllServices().map((d) => [d.id, d] as const));
const def = (id: string) => all.get(id) as ServiceDefinition;
const stackOf = (...ids: string[]) => new Map(ids.map((id) => [id, def(id)] as const));

describe("explainConnection", () => {
	it("explains what a drawn connection means, or why it can't exist", () => {
		const n8n = { kind: "service" as const, def: def("n8n") };
		expect(explainConnection(n8n, def("postgresql"))).toMatchObject({
			ok: true,
			effect: "already",
		});
		expect(explainConnection(n8n, def("postgresql")).message).toContain("needs");
		expect(explainConnection(n8n, def("redis")).message).toContain("works with");
		expect(
			explainConnection({ kind: "service", def: def("postgresql") }, def("n8n")),
		).toMatchObject({
			ok: false,
		});
		expect(
			explainConnection({ kind: "service", def: def("postgresql") }, def("n8n")).message,
		).toMatch(/other way/);
		expect(explainConnection({ kind: "service", def: def("caddy") }, def("traefik"))).toMatchObject(
			{
				ok: false,
				message: expect.stringContaining("conflict"),
			},
		);
		expect(explainConnection(n8n, def("grafana")).message).toContain("no integration");
		expect(explainConnection({ kind: "agent", name: "OpenClaw" }, def("redis")).ok).toBe(true);
	});
});

describe("connectionOptions", () => {
	it("lists what a service needs and works with, and blocks conflicts with the stack", () => {
		const opts = connectionOptions(def("n8n"), stackOf("n8n", "postgresql", "valkey"), all);
		const pg = opts.find((o) => o.def.id === "postgresql");
		expect(pg).toMatchObject({ relation: "needs", present: true });
		const redis = opts.find((o) => o.def.id === "redis");
		expect(redis?.relation).toBe("works-with");
		// Valkey is in the stack and conflicts with Redis.
		expect(redis?.blocked).toMatch(/Valkey/);
	});
});

describe("works-with edges", () => {
	it("are drawn when a recommended companion is in the stack", () => {
		const services = ["n8n", "postgresql", "redis"].map((id) => ({
			definition: def(id),
			addedBy: "user" as const,
		}));
		const g = buildCanvasGraph({
			resolverOutput: {
				services,
				addedDependencies: [],
				warnings: [],
				errors: [],
				estimatedMemoryMB: 0,
			} as never,
			chosen: new Set(["n8n", "redis"]),
			primaryFramework: null,
			companions: [],
		});
		expect(g.edges.find((e) => e.source === "n8n" && e.target === "redis")?.kind).toBe(
			"works-with",
		);
		expect(g.edges.find((e) => e.source === "n8n" && e.target === "postgresql")?.kind).toBe(
			"needs",
		);
	});
});
