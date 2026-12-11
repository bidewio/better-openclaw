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

/** Keys and values of a dotenv file (no quote handling: the generator writes none). */
export function parseDotenv(content: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const line of content.split("\n")) {
		const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
		if (m?.[1]) out.set(m[1], m[2] ?? "");
	}
	return out;
}

/** Whether the variable should be read from the env Secret at runtime. */
function fromSecret(name: string, env: Map<string, string>, fallback: string | undefined): boolean {
	// `${VAR:-x}` with VAR unset or empty means x, so the literal default wins.
	// Without a default the value is read at runtime: `.env` may gain it later.
	if ((env.get(name) ?? "") === "" && fallback) return false;
	return true;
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
	if (whole?.[1] && fromSecret(whole[1], env, whole[3])) return { kind: "secret", key: whole[1] };

	const refs: string[] = [];
	let dynamic = false;
	const out = value
		.replace(ESCAPED_DOLLAR, "\uE000")
		.replace(REF, (_m, name: string, op: string | undefined, def: string | undefined) => {
			if (fromSecret(name, env, def)) {
				dynamic = true;
				if (!refs.includes(name)) refs.push(name);
				return `$(${helperPrefix}${name})`;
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
