import { resolve } from "@better-openclaw/core/resolver";
import { describe, expect, it } from "vitest";
import { agentNodeId, buildCanvasGraph, type CanvasServiceNode } from "./graph";

function graphFor(services: string[]) {
	const resolverOutput = resolve({
		services,
		skillPacks: [],
		aiProviders: [],
		proxy: "none",
		gpu: false,
	} as never);
	return buildCanvasGraph({
		resolverOutput,
		chosen: new Set(services),
		primaryFramework: { id: "openclaw", name: "OpenClaw" },
		companions: [],
	});
}

const svc = (g: ReturnType<typeof graphFor>, id: string) =>
	g.nodes.find((n) => n.kind === "service" && n.id === id) as CanvasServiceNode | undefined;

describe("canvas graph", () => {
	it("shows every resolved service and the agent", () => {
		const g = graphFor(["n8n"]);
		expect(g.nodes.some((n) => n.id === agentNodeId("openclaw"))).toBe(true);
		expect(svc(g, "n8n")?.chosen).toBe(true);
		for (const id of ["postgresql"]) {
			const dep = svc(g, id);
			expect(dep, id).toBeDefined();
			expect(dep?.chosen).toBe(false);
			expect(dep?.requiredBy).toContain("n8n");
			expect(dep?.badges.find((b) => b.id === "auto")?.detail).toContain("n8n");
		}
	});

	it("draws dependencies as needs edges and the agent's links as uses edges", () => {
		const g = graphFor(["n8n"]);
		expect(g.edges).toContainEqual(
			expect.objectContaining({ source: "n8n", target: "postgresql", kind: "needs" }),
		);
		expect(g.edges).toContainEqual(
			expect.objectContaining({ source: agentNodeId("openclaw"), target: "n8n", kind: "uses" }),
		);
		// The agent doesn't get a direct line to something another service already needs.
		expect(
			g.edges.some((e) => e.source === agentNodeId("openclaw") && e.target === "postgresql"),
		).toBe(false);
	});

	it("lays dependencies out below what needs them", () => {
		const g = graphFor(["n8n"]);
		expect(g.positions.postgresql?.y).toBeGreaterThan(
			g.positions.n8n?.y ?? Number.POSITIVE_INFINITY,
		);
		expect(g.positions[agentNodeId("openclaw")]?.y).toBe(0);
	});

	it("flags services that can't go everywhere", () => {
		const g = graphFor(["portainer"]);
		expect(svc(g, "portainer")?.badges.map((b) => b.id)).toContain("no-kubernetes");
	});

	it("is empty but valid without a resolver output", () => {
		const g = buildCanvasGraph({
			resolverOutput: null,
			chosen: new Set(),
			primaryFramework: null,
			companions: [],
		});
		expect(g).toEqual({ nodes: [], edges: [], positions: {} });
	});
});
