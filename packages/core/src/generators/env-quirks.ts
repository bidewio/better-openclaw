import { randomBytes } from "node:crypto";
import type { ServiceDefinition } from "../types.js";

/**
 * Apply env quirks (from service definition) to the generated env values.
 * Handles: empty_string_crashes → set fixed value, min_length → generate longer secret,
 * must_sync → ensure two keys have the same value.
 */
export function applyEnvQuirks(
	def: ServiceDefinition,
	envValues: Map<string, string>,
	generateSecrets: boolean,
): void {
	if (!def.envQuirks) return;

	for (const quirk of def.envQuirks) {
		switch (quirk.issue) {
			case "empty_string_crashes": {
				if (quirk.fix.type === "set_value" && quirk.fix.value !== undefined) {
					envValues.set(quirk.key, quirk.fix.value);
				}
				break;
			}
			case "min_length": {
				if (!generateSecrets) break;
				const current = envValues.get(quirk.key) || "";
				const minBytes = quirk.fix.minBytes || 24;
				// Shortest string carrying minBytes of entropy in the fix's encoding.
				const minLen =
					quirk.fix.type === "generate_base64url" ? Math.ceil((minBytes * 4) / 3) : minBytes * 2;
				if (current.length < minLen) {
					if (quirk.fix.type === "generate_hex") {
						envValues.set(quirk.key, randomBytes(minBytes).toString("hex"));
					} else if (quirk.fix.type === "generate_base64url") {
						envValues.set(quirk.key, randomBytes(minBytes).toString("base64url"));
					}
				}
				break;
			}
			case "must_sync": {
				if (quirk.fix.type === "sync_with" && quirk.fix.syncKey) {
					const sourceValue = envValues.get(quirk.key) || envValues.get(quirk.fix.syncKey);
					if (sourceValue) {
						envValues.set(quirk.key, sourceValue);
						envValues.set(quirk.fix.syncKey, sourceValue);
					}
				}
				break;
			}
		}
	}
}

/**
 * Apply every resolved service's env quirks to a generated .env, in place:
 * values change, comments and order stay. Keys a quirk introduces are added at the end.
 */
export function applyEnvQuirksToDotenv(
	content: string,
	defs: ServiceDefinition[],
	generateSecrets: boolean,
): string {
	const values = new Map<string, string>();
	for (const line of content.split("\n")) {
		const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
		if (m?.[1]) values.set(m[1], m[2] ?? "");
	}
	const before = new Map(values);
	for (const def of defs) applyEnvQuirks(def, values, generateSecrets);
	// Two keys that must be equal: the later one is written as a reference to the
	// earlier, so changing the earlier (a password rotation) changes both. Compose and
	// the Kubernetes installer expand `${KEY}` only from keys above it.
	const order = [...values.keys()];
	for (const def of defs) {
		for (const q of def.envQuirks ?? []) {
			if (q.fix.type !== "sync_with" || !q.fix.syncKey) continue;
			const a = order.indexOf(q.key);
			const b = order.indexOf(q.fix.syncKey);
			if (a < 0 || b < 0) continue;
			const [first, later] = a < b ? [q.key, q.fix.syncKey] : [q.fix.syncKey, q.key];
			values.set(later, `\${${first}}`);
		}
	}
	const seen = new Set<string>();
	const lines = content.split("\n").map((line) => {
		const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=/);
		if (!m?.[1]) return line;
		seen.add(m[1]);
		return values.get(m[1]) === before.get(m[1]) ? line : `${m[1]}=${values.get(m[1]) ?? ""}`;
	});
	const added = [...values.keys()].filter((k) => !seen.has(k));
	if (added.length) {
		if (lines.at(-1) === "") lines.pop();
		lines.push(...added.map((k) => `${k}=${values.get(k) ?? ""}`), "");
	}
	return lines.join("\n");
}
