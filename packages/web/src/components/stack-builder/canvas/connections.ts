import type { ServiceDefinition } from "@better-openclaw/core/types";

/**
 * What drawing a connection on the canvas means. A connection is a relation
 * the service definitions declare: "needs" (requires/dependsOn, added by the
 * resolver) or "works with" (recommends, added when the user picks it).
 * Anything else is refused with the reason, so the canvas never shows a wire
 * the generated stack doesn't have.
 */

export type Verdict =
	| { ok: true; effect: "already"; message: string }
	| { ok: true; effect: "add"; serviceId: string; message: string }
	| { ok: false; message: string };

export interface ConnectionOption {
	def: ServiceDefinition;
	relation: "needs" | "works-with";
	/** In the stack already. */
	present: boolean;
	/** Why it can't be added, when it can't. */
	blocked?: string;
}

const needsOf = (d: ServiceDefinition) => new Set([...d.requires, ...d.dependsOn]);

/** The first service in the stack that `def` conflicts with, either way round. */
export function conflictIn(
	def: ServiceDefinition,
	stack: ReadonlyMap<string, ServiceDefinition>,
): ServiceDefinition | undefined {
	for (const other of stack.values()) {
		if (other.id === def.id) continue;
		if (def.conflictsWith.includes(other.id) || other.conflictsWith.includes(def.id)) return other;
	}
	return undefined;
}

/** What `source` can be connected to, from its own definition. */
export function connectionOptions(
	source: ServiceDefinition,
	stack: ReadonlyMap<string, ServiceDefinition>,
	all: ReadonlyMap<string, ServiceDefinition>,
): ConnectionOption[] {
	const out: ConnectionOption[] = [];
	const seen = new Set<string>();
	const push = (id: string, relation: ConnectionOption["relation"]) => {
		const def = all.get(id);
		if (!def || seen.has(id) || id === source.id) return;
		seen.add(id);
		const present = stack.has(id);
		const clash = present ? undefined : conflictIn(def, stack);
		out.push({
			def,
			relation,
			present,
			...(clash ? { blocked: `conflicts with ${clash.name}, which is in the stack` } : {}),
		});
	};
	for (const id of needsOf(source)) push(id, "needs");
	for (const id of source.recommends) push(id, "works-with");
	return out;
}

/** What a connection drawn from `source` to `target` (both on the canvas) means. */
export function explainConnection(
	source: { kind: "agent"; name: string } | { kind: "service"; def: ServiceDefinition },
	target: ServiceDefinition,
): Verdict {
	if (source.kind === "agent") {
		return {
			ok: true,
			effect: "already",
			message: `${source.name} can already reach ${target.name}: the agent gets every service's address and keys.`,
		};
	}
	const s = source.def;
	if (s.id === target.id) return { ok: false, message: "A service can't connect to itself." };
	if (needsOf(s).has(target.id)) {
		return {
			ok: true,
			effect: "already",
			message: `${s.name} needs ${target.name}: already wired.`,
		};
	}
	if (s.recommends.includes(target.id)) {
		return {
			ok: true,
			effect: "already",
			message: `${s.name} works with ${target.name}: both are in the stack, so it's configured to use it.`,
		};
	}
	if (needsOf(target).has(s.id) || target.recommends.includes(s.id)) {
		return {
			ok: false,
			message: `It runs the other way: ${target.name} uses ${s.name}. Drag from ${target.name} instead.`,
		};
	}
	if (s.conflictsWith.includes(target.id) || target.conflictsWith.includes(s.id)) {
		return { ok: false, message: `${s.name} and ${target.name} conflict: keep one of them.` };
	}
	return {
		ok: false,
		message: `${s.name} has no integration with ${target.name} in the catalog, so there's nothing to wire.`,
	};
}
