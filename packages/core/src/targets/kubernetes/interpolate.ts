import { createHash } from "node:crypto";
/**
 * Compose-style `${VAR}` handling for the Kubernetes target.
 *
 * Compose resolves `${VAR:-default}` from `.env` when the stack starts. On
 * Kubernetes the `.env` becomes a Secret, so a reference to a variable that
 * `.env` defines is read from that Secret at runtime, and a reference to one
 * it doesn't define falls back to its default, as Compose would.
 */

export type EnvRef = { name: string; fallback?: string };

const REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-?])([^}]*))?\}/g;
const ESCAPED_DOLLAR = /\$\$/g;

/**
 * Keys and values of a dotenv file, decoded as Compose decodes `.env`: single
 * quotes are literal, double quotes take `\"` and `\\` escapes, and unquoted or
 * double-quoted values expand `${VAR}`, `${VAR:-x}` and `${VAR-x}` from keys
 * defined above them. `install.sh` decodes the same way before making the Secret.
 */
export function parseDotenv(content: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const line of content.split("\n")) {
		const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
		if (!m?.[1]) continue;
		const raw = (m[2] ?? "").trim();
		if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
			out.set(m[1], raw.slice(1, -1));
			continue;
		}
		const unquoted =
			raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')
				? raw.slice(1, -1).replace(/\\(["\\])/g, "$1")
				: raw;
		out.set(m[1], expandDotenvRefs(unquoted, out));
	}
	return out;
}

function expandDotenvRefs(value: string, defined: Map<string, string>): string {
	return value.replace(REF, (_m, name: string, op: string | undefined, def: string | undefined) => {
		const v = defined.get(name);
		if (op === ":-") return v ? v : (def ?? "");
		if (op === "-") return v ?? def ?? "";
		return v ?? "";
	});
}

/** A `${VAR:-x}` / `${VAR-x}` reference: VAR, or x when VAR is empty (`:-`) or unset (`-`). */
export type EnvDefault = { name: string; op: ":-" | "-"; value: string };

/**
 * The Secret key holding a defaulted reference's value. install.sh computes it from
 * `.env` at every install, so the default applies whenever `.env` leaves VAR empty,
 * and two services may give the same variable different defaults.
 */
export function defaultKey(name: string, op: string, value: string): string {
	return `BOC_DEFAULT_${name}_${createHash("sha256").update(`${op}${value}`).digest("hex").slice(0, 8)}`;
}

function defaulted(op: string | undefined, def: string | undefined): op is ":-" | "-" {
	// A default that itself references a variable stays a chart literal.
	return (op === ":-" || op === "-") && def !== undefined && !def.includes("$");
}

/** Every defaulted reference in the stack's Compose files, by its Secret key. */
export function collectDefaults(texts: string[]): Map<string, EnvDefault> {
	const out = new Map<string, EnvDefault>();
	for (const text of texts) {
		for (const m of text.matchAll(REF)) {
			const [name, op, value] = [m[1] ?? "", m[2], m[3]];
			if (defaulted(op, value))
				out.set(defaultKey(name, op, value ?? ""), { name, op, value: value ?? "" });
		}
	}
	return out;
}

/** Whether the variable should be read from the env Secret at runtime. */
function fromSecret(name: string, env: Map<string, string>, fallback: string | undefined): boolean {
	// Only for defaults that reference other variables: `${VAR:-x}` with VAR empty is x here.
	if ((env.get(name) ?? "") === "" && fallback) return false;
	return true;
}

/** The Secret key a reference reads, or undefined when it becomes a chart literal. */
function secretKeyFor(
	name: string,
	op: string | undefined,
	def: string | undefined,
	env: Map<string, string>,
): string | undefined {
	if (defaulted(op, def)) return defaultKey(name, op, def ?? "");
	return fromSecret(name, env, def) ? name : undefined;
}

/** Replace every reference with its value at generation time (for images, ports, sizes). */
export function expandStatic(value: string, env: Map<string, string>): string {
	return value
		.replace(REF, (_m, name: string, op: string | undefined, def: string | undefined) => {
			const v = env.get(name);
			if (op?.startsWith(":")) return v ? v : (def ?? "");
			return v ?? def ?? "";
		})
		.replace(ESCAPED_DOLLAR, "$");
}

export type RuntimeValue =
	| { kind: "literal"; value: string }
	| { kind: "secret"; key: string }
	| { kind: "composite"; value: string; refs: string[] };

/**
 * Translate one env value or argument for runtime use.
 * - no references: a literal
 * - exactly one reference read from the Secret: a secretKeyRef
 * - anything else: Kubernetes `$(VAR)` expansion over helper env vars
 */
export function toRuntime(
	value: string,
	env: Map<string, string>,
	helperPrefix: string,
): RuntimeValue {
	const whole = value.match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-?])([^}]*))?\}$/);
	const wholeKey = whole?.[1] ? secretKeyFor(whole[1], whole[2], whole[3], env) : undefined;
	if (wholeKey) return { kind: "secret", key: wholeKey };

	const refs: string[] = [];
	let dynamic = false;
	const out = value
		.replace(ESCAPED_DOLLAR, "\uE000")
		.replace(REF, (_m, name: string, op: string | undefined, def: string | undefined) => {
			const key = secretKeyFor(name, op, def, env);
			if (key) {
				dynamic = true;
				if (!refs.includes(key)) refs.push(key);
				return `$(${helperPrefix}${key})`;
			}
			const v = env.get(name);
			if (op?.startsWith(":")) return v ? v : (def ?? "");
			return v ?? def ?? "";
		});
	// Kubernetes treats `$(` as an expansion and `$$` as a literal `$`.
	const restored = out.replace(/\uE000/g, dynamic ? "$$$$" : "$");
	return dynamic
		? { kind: "composite", value: restored, refs }
		: { kind: "literal", value: restored };
}

/** Split a Compose string command the way Compose does (shell words, no shell). */
export function shellSplit(command: string): string[] {
	const out: string[] = [];
	let cur = "";
	let quote: '"' | "'" | null = null;
	let has = false;
	for (let i = 0; i < command.length; i++) {
		const c = command.charAt(i);
		if (quote) {
			if (c === quote) quote = null;
			else if (c === "\\" && quote === '"' && i + 1 < command.length) cur += command.charAt(++i);
			else cur += c;
		} else if (c === '"' || c === "'") {
			quote = c;
			has = true;
		} else if (c === "\\" && i + 1 < command.length) {
			cur += command.charAt(++i);
			has = true;
		} else if (/\s/.test(c)) {
			if (has || cur) out.push(cur);
			cur = "";
			has = false;
		} else {
			cur += c;
			has = true;
		}
	}
	if (has || cur) out.push(cur);
	return out;
}

/** Compose memory sizes ("512m", "4g", "1024k", bytes) to Kubernetes quantities. */
export function toQuantity(size: string): string | undefined {
	const m = size.trim().match(/^(\d+(?:\.\d+)?)\s*([bkmgt])?b?$/i);
	if (!m?.[1]) return undefined;
	const unit = (m[2] ?? "b").toLowerCase();
	const suffix: Record<string, string> = { b: "", k: "Ki", m: "Mi", g: "Gi", t: "Ti" };
	return `${m[1]}${suffix[unit]}`;
}

/** A quarter of a memory quantity, at least 32Mi, as the request. */
export function requestFor(limit: string): string {
	const m = limit.match(/^(\d+(?:\.\d+)?)(Ki|Mi|Gi|Ti)?$/);
	if (!m?.[1]) return "64Mi";
	const mi: Record<string, number> = {
		"": 1 / (1024 * 1024),
		Ki: 1 / 1024,
		Mi: 1,
		Gi: 1024,
		Ti: 1024 * 1024,
	};
	const value = Number(m[1]) * (mi[m[2] ?? ""] ?? 1);
	return `${Math.max(32, Math.round(value / 4))}Mi`;
}
