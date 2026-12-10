import { createHash } from "node:crypto";

/** sha256 of a UTF-8 string, lowercase hex. */
export function sha256(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * JSON with object keys sorted at every level and no whitespace, so the same
 * value always serialises to the same bytes. `undefined` members are dropped,
 * as JSON.stringify does.
 */
export function canonicalJson(value: unknown): string {
	return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const key of Object.keys(value as Record<string, unknown>).sort()) {
			const v = (value as Record<string, unknown>)[key];
			if (v !== undefined) setOwn(out, key, sortKeys(v));
		}
		return out;
	}
	return value;
}

/**
 * Set a member as an own property. Plain assignment of "__proto__" would call
 * the prototype setter and drop the member, so an added "__proto__" in hashed
 * data would leave the hash unchanged.
 */
export function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
	Object.defineProperty(target, key, {
		value,
		enumerable: true,
		writable: true,
		configurable: true,
	});
}
