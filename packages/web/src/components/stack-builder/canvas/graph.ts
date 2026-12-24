import type { ResolverOutput, ServiceDefinition } from "@better-openclaw/core/types";

/**
 * The canvas is a view of the resolver's output, never a second source of truth:
 * nodes are resolved services (and the agent), edges are dependencies the
 * service definitions declare. What the canvas shows is what gets generated.
 */

export type Zone = "public" | "internal" | "data";

export interface Badge {
	id: "auto" | "experimental" | "unpinned" | "source-build" | "no-kubernetes" | "gpu";
	label: string;
	/** One line on what it means, for the tooltip and the inspector. */
	detail: string;
	tone: "neutral" | "warning";
}

export interface CanvasServiceNode {
	kind: "service";
	id: string;
	name: string;
	icon: string;
	category: string;
	description: string;
	zone: Zone;
	/** Picked by the user, as opposed to added as a dependency or by a skill pack. */
	chosen: boolean;
	/** Services that pulled this one in, when it wasn't chosen. */
	requiredBy: string[];
	badges: Badge[];
	ports: { container: number; exposed: boolean; description?: string }[];
	memoryMB?: number;
}

export interface CanvasAgentNode {
	kind: "agent";
	id: string;
	frameworkId: string;
	name: string;
	companion: boolean;
}

export type CanvasNode = CanvasServiceNode | CanvasAgentNode;

export interface CanvasEdge {
	id: string;
	source: string;
	target: string;
	/**
	 * "needs": a declared dependency. "works-with": a recommended companion that's in
	 * the stack, so the service is configured to use it. "uses": the agent talks to a
	 * top-level service.
	 */
	kind: "needs" | "works-with" | "uses";
}

export interface CanvasGraph {
	nodes: CanvasNode[];
	edges: CanvasEdge[];
	positions: Record<string, { x: number; y: number }>;
}

const DATA_CATEGORIES = new Set(["database", "vector-db", "storage", "search", "backup"]);

export const agentNodeId = (frameworkId: string) => `agent:${frameworkId}`;

export function zoneOf(def: ServiceDefinition): Zone {
	if (DATA_CATEGORIES.has(def.category)) return "data";
	return def.ports.some((p) => p.exposed) ? "public" : "internal";
}

export function badgesFor(
	def: ServiceDefinition,
	auto: { requiredBy: string[] } | null,
	nameOf: (id: string) => string,
): Badge[] {
	const out: Badge[] = [];
	if (auto) {
		out.push({
			id: "auto",
			label: "auto",
			detail: auto.requiredBy.length
				? `Added because ${auto.requiredBy.map(nameOf).join(", ")} ${auto.requiredBy.length > 1 ? "need" : "needs"} it`
				: "Added automatically",
			tone: "neutral",
		});
	}
	if (def.maturity === "experimental") {
		out.push({
			id: "experimental",
			label: "experimental",
			detail: "Not yet boot-tested regularly",
			tone: "warning",
		});
	}
	if (
		def.image &&
		(def.imageTag ?? "latest") === "latest" &&
		!String(def.imageTag ?? "").includes("@sha256")
	) {
		out.push({
			id: "unpinned",
			label: "unpinned",
			detail: "Image tag is latest: builds can change under you",
			tone: "warning",
		});
	}
	if (def.buildContext && !def.prebuiltImage) {
		out.push({
			id: "source-build",
			label: "builds from source",
			detail: "Built from its repository: can't be deployed to clawexa without a prebuilt image",
			tone: "warning",
		});
	}
	if (def.volumes.some((v) => /docker[.-]sock/.test(`${v.name} ${v.containerPath}`))) {
		out.push({
			id: "no-kubernetes",
			label: "Docker only",
			detail: "Needs the Docker socket, so it's left out of Kubernetes deployments",
			tone: "warning",
		});
	}
	if (def.gpuRequired)
		out.push({ id: "gpu", label: "GPU", detail: "Needs a GPU", tone: "neutral" });
	return out;
}

/** Longest-path layers from the roots, so every dependency sits below what needs it. */
function layers(ids: string[], edges: CanvasEdge[]): Map<string, number> {
	const parents = new Map<string, string[]>();
	for (const id of ids) parents.set(id, []);
	for (const e of edges) parents.get(e.target)?.push(e.source);
	const layer = new Map<string, number>();
	const visit = (id: string, stack: Set<string>): number => {
		const known = layer.get(id);
		if (known !== undefined) return known;
		if (stack.has(id)) return 0; // a cycle: place it where it was reached
		stack.add(id);
		const ps = parents.get(id) ?? [];
		const l = ps.length ? Math.max(...ps.map((p) => visit(p, stack))) + 1 : 0;
		stack.delete(id);
		layer.set(id, l);
		return l;
	};
	for (const id of ids) visit(id, new Set());
	return layer;
}

const ZONE_ORDER: Record<Zone, number> = { public: 0, internal: 1, data: 2 };
export const NODE_WIDTH = 200;
const GAP_X = 28;
const GAP_Y = 110;
const MAX_PER_ROW = 4;

export function buildCanvasGraph(opts: {
	resolverOutput: ResolverOutput | null;
	chosen: Set<string>;
	primaryFramework: { id: string; name: string } | null;
	companions: { id: string; name: string }[];
}): CanvasGraph {
	const { resolverOutput, chosen } = opts;
	const nodes: CanvasNode[] = [];
	const edges: CanvasEdge[] = [];
	const services = resolverOutput?.services ?? [];
	const present = new Set(services.map((s) => s.definition.id));
	const nameOf = (id: string) =>
		services.find((s) => s.definition.id === id)?.definition.name ?? id;

	const requiredBy = new Map<string, string[]>();
	for (const s of services) {
		for (const dep of [...s.definition.requires, ...s.definition.dependsOn]) {
			if (present.has(dep)) requiredBy.set(dep, [...(requiredBy.get(dep) ?? []), s.definition.id]);
		}
	}

	if (opts.primaryFramework) {
		nodes.push({
			kind: "agent",
			id: agentNodeId(opts.primaryFramework.id),
			frameworkId: opts.primaryFramework.id,
			name: opts.primaryFramework.name,
			companion: false,
		});
	}
	for (const c of opts.companions) {
		nodes.push({
			kind: "agent",
			id: agentNodeId(c.id),
			frameworkId: c.id,
			name: c.name,
			companion: true,
		});
	}

	for (const s of services) {
		const def = s.definition;
		const isChosen = chosen.has(def.id) || s.addedBy === "user";
		const by = (requiredBy.get(def.id) ?? []).sort();
		nodes.push({
			kind: "service",
			id: def.id,
			name: def.name,
			icon: def.icon,
			category: def.category,
			description: def.description,
			zone: zoneOf(def),
			chosen: isChosen,
			requiredBy: by,
			badges: badgesFor(def, isChosen ? null : { requiredBy: by }, nameOf),
			ports: def.ports.map((p) => ({
				container: p.container,
				exposed: p.exposed,
				description: p.description,
			})),
			memoryMB: def.minMemoryMB,
		});
		const needs = new Set([...def.requires, ...def.dependsOn]);
		for (const dep of needs) {
			if (present.has(dep) && dep !== def.id) {
				edges.push({ id: `${def.id}->${dep}`, source: def.id, target: dep, kind: "needs" });
			}
		}
		for (const rec of def.recommends) {
			if (present.has(rec) && rec !== def.id && !needs.has(rec)) {
				edges.push({ id: `${def.id}~>${rec}`, source: def.id, target: rec, kind: "works-with" });
			}
		}
	}

	// The agent connects to every service nothing else depends on.
	if (opts.primaryFramework) {
		const agent = agentNodeId(opts.primaryFramework.id);
		for (const s of services) {
			if (!requiredBy.has(s.definition.id)) {
				edges.push({
					id: `${agent}->${s.definition.id}`,
					source: agent,
					target: s.definition.id,
					kind: "uses",
				});
			}
		}
	}

	// Layout: layers top to bottom, zones left to right within a layer, then by name.
	const ids = nodes.map((n) => n.id);
	const layerOf = layers(ids, edges);
	const rows = new Map<number, CanvasNode[]>();
	for (const n of nodes) {
		const l = n.kind === "agent" ? 0 : Math.max(1, layerOf.get(n.id) ?? 1);
		rows.set(l, [...(rows.get(l) ?? []), n]);
	}
	const positions: CanvasGraph["positions"] = {};
	let y = 0;
	for (const l of [...rows.keys()].sort((a, b) => a - b)) {
		const row = rows.get(l) ?? [];
		row.sort((a, b) => {
			const za = a.kind === "service" ? ZONE_ORDER[a.zone] : -1;
			const zb = b.kind === "service" ? ZONE_ORDER[b.zone] : -1;
			return za - zb || a.name.localeCompare(b.name);
		});
		// Wide layers wrap, so the canvas stays readable at its fitted zoom.
		for (let start = 0; start < row.length; start += MAX_PER_ROW) {
			const chunk = row.slice(start, start + MAX_PER_ROW);
			const width = chunk.length * NODE_WIDTH + (chunk.length - 1) * GAP_X;
			chunk.forEach((n, i) => {
				positions[n.id] = { x: i * (NODE_WIDTH + GAP_X) - width / 2, y };
			});
			y += GAP_Y;
		}
	}
	return { nodes, edges, positions };
}
