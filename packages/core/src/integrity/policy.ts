import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { getServiceById } from "../services/registry.js";
import { getSupportTier } from "../services/support.js";
import type { GenerationInput } from "../types.js";
import { canonicalJson, sha256 } from "./hash.js";
import type { StackLockfile } from "./lockfile.js";
import type { PolicyOutcome } from "./provenance.js";

/**
 * An organisation's rules for every stack it generates. Checked before files are
 * written: a violation blocks the stack. Every field is optional; an empty
 * policy allows everything.
 */
export const StackPolicySchema = z.object({
	version: z.literal(1).default(1),
	name: z.string().optional(),
	services: z
		.object({
			/** Only these service ids may appear (dependencies included). */
			allow: z.array(z.string()).optional(),
			/** These service ids may never appear. */
			deny: z.array(z.string()).default([]),
			/** Allow services outside the CI-booted core tier. */
			allowCommunity: z.boolean().default(true),
		})
		.default({ deny: [], allowCommunity: true }),
	images: z
		.object({
			/** Registry prefixes images must come from, e.g. "docker.io/library/", "ghcr.io/". */
			allowedRegistries: z.array(z.string()).optional(),
			/** Every image must carry an @sha256 digest. */
			requireDigest: z.boolean().default(false),
			/** Refuse tags that move: latest, stable, main, edge, nightly. */
			denyFloatingTags: z.boolean().default(true),
			/** Allow services built from source on the host. */
			allowSourceBuilds: z.boolean().default(true),
			/** Highest vulnerability severity `scan` accepts. */
			maxSeverity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("CRITICAL"),
		})
		.default({
			requireDigest: false,
			denyFloatingTags: true,
			allowSourceBuilds: true,
			maxSeverity: "CRITICAL",
		}),
	network: z
		.object({
			/** Allow services to publish ports on the host at all. */
			allowHostPorts: z.boolean().default(true),
			/** When host ports are allowed, only these. Empty = any. */
			allowedHostPorts: z.array(z.number().int()).default([]),
			/** A reverse proxy must front the stack. */
			requireProxy: z.boolean().default(false),
		})
		.default({ allowHostPorts: true, allowedHostPorts: [], requireProxy: false }),
	runtime: z
		.object({
			/** cap_drop ALL + no-new-privileges must be on. */
			requireHardened: z.boolean().default(true),
			/** Every service must declare a memory limit. */
			requireResourceLimits: z.boolean().default(false),
			denyPrivileged: z.boolean().default(true),
			/** Refuse services that mount the Docker socket. */
			denyDockerSocket: z.boolean().default(false),
		})
		.default({
			requireHardened: true,
			requireResourceLimits: false,
			denyPrivileged: true,
			denyDockerSocket: false,
		}),
	telemetry: z
		.object({
			/** Allow anonymous usage analytics from the CLI. */
			allowAnalytics: z.boolean().default(true),
		})
		.default({ allowAnalytics: true }),
});

export type StackPolicy = z.infer<typeof StackPolicySchema>;
export type StackPolicyInput = z.input<typeof StackPolicySchema>;

export const POLICY_FILE_NAMES = [".boc/policy.yml", ".boc/policy.yaml", "boc-policy.yml"];

const FLOATING_TAGS = new Set(["latest", "stable", "main", "master", "edge", "nightly", "dev"]);

export function parsePolicy(text: string): StackPolicy {
	const raw = text.trim().startsWith("{") ? JSON.parse(text) : parseYaml(text);
	return StackPolicySchema.parse(raw ?? {});
}

/** Fully-qualified form of an image ref: `postgres:16` → `docker.io/library/postgres:16`. */
export function qualifyImage(ref: string): string {
	const first = ref.split("/")[0] ?? "";
	const hasRegistry =
		ref.includes("/") && (first.includes(".") || first.includes(":") || first === "localhost");
	if (hasRegistry) return ref;
	return ref.includes("/") ? `docker.io/${ref}` : `docker.io/library/${ref}`;
}

function tagOf(ref: string): string | undefined {
	const noDigest = ref.split("@")[0] ?? ref;
	const last = noDigest.split("/").pop() ?? noDigest;
	return last.includes(":") ? last.split(":").pop() : undefined;
}

interface ComposeService {
	image?: string;
	restart?: string;
	ports?: (string | { published?: string | number })[];
	privileged?: boolean;
	volumes?: (string | { source?: string })[];
	cap_drop?: string[];
	security_opt?: string[];
	mem_limit?: string | number;
	deploy?: { resources?: { limits?: { memory?: string | number } } };
}

function composeServices(files: Record<string, string>): Map<string, ComposeService> {
	const out = new Map<string, ComposeService>();
	for (const [path, content] of Object.entries(files)) {
		if (!/^docker-compose(\.[\w-]+)?\.ya?ml$/.test(path) || path.includes("override")) continue;
		try {
			const doc = parseYaml(content) as { services?: Record<string, ComposeService> } | null;
			for (const [name, svc] of Object.entries(doc?.services ?? {})) {
				out.set(name, { ...(out.get(name) ?? {}), ...svc });
			}
		} catch {
			// Not YAML we can read; the validator reports that elsewhere.
		}
	}
	return out;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** Values from a dotenv file, for resolving `${VAR:-default}` as Compose does. */
function dotenvValues(content: string | undefined): Map<string, string> {
	const out = new Map<string, string>();
	for (const line of (content ?? "").split(/\r?\n/)) {
		const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
		if (m?.[1]) out.set(m[1], (m[2] ?? "").replace(/^(["'])(.*)\1$/, "$2"));
	}
	return out;
}

/**
 * Expand `${VAR}`, `${VAR:-default}` and `${VAR-default}` the way Compose does,
 * using the .env values. Returns undefined when a variable has no value and no default.
 */
function interpolate(text: string, env: Map<string, string>): string | undefined {
	let unresolved = false;
	const out = text.replace(
		/\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?-)([^}]*))?\}/g,
		(_m, key: string, op: string | undefined, def: string | undefined) => {
			// The shell's environment wins over .env, as in Compose.
			const value = process.env[key] ?? env.get(key);
			if (op === ":-") return value ? value : (def ?? "");
			if (op === "-") return value !== undefined ? value : (def ?? "");
			if (value === undefined) unresolved = true;
			return value ?? "";
		},
	);
	return unresolved ? undefined : out;
}

/** "8000-8001" → [8000, 8001]; "8080" → [8080]; anything else → undefined. */
function portRange(text: string): number[] | undefined {
	const m = /^(\d+)(?:-(\d+))?$/.exec(text);
	if (!m) return undefined;
	const from = Number(m[1]);
	const to = m[2] ? Number(m[2]) : from;
	if (to < from || to - from > 65535) return undefined;
	return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

interface Published {
	ports: number[];
	/** Mappings whose published host port cannot be determined (random or unresolved). */
	unknown: string[];
}

/**
 * Host ports reachable from outside the machine, after resolving `.env` values.
 * Loopback-bound ports are not. A container-only entry ("80") publishes a random
 * host port, which is reported as unknown.
 */
function publishedPorts(svc: ComposeService, env: Map<string, string>): Published {
	const out: Published = { ports: [], unknown: [] };
	for (const p of svc.ports ?? []) {
		if (typeof p === "object") {
			const host = (p as { host_ip?: string }).host_ip;
			if (host && LOOPBACK.has(host)) continue;
			const range = portRange(String(p.published ?? ""));
			if (range) out.ports.push(...range);
			else out.unknown.push(JSON.stringify(p));
			continue;
		}
		const raw = String(p);
		const expanded = interpolate(raw, env);
		if (expanded === undefined) {
			out.unknown.push(raw);
			continue;
		}
		const spec = expanded.split("/")[0] ?? "";
		// [ip:]host:container, or container only. IPv6 hosts come bracketed.
		const ipv6 = /^\[([^\]]+)\]:(.*)$/.exec(spec);
		const parts = ipv6 ? [`[${ipv6[1]}]`, ...(ipv6[2] ?? "").split(":")] : spec.split(":");
		if (parts.length === 1) {
			out.unknown.push(raw);
			continue;
		}
		if (parts.length >= 3 && LOOPBACK.has(parts[0] ?? "")) continue;
		const range = portRange(parts[parts.length - 2] ?? "");
		if (range) out.ports.push(...range);
		else out.unknown.push(raw);
	}
	return out;
}

/**
 * Check a generated stack against a policy. Pure: takes the lockfile and the
 * generated files, returns every violation (never throws on a violation).
 */
export function evaluatePolicy(
	policy: StackPolicy,
	lock: StackLockfile,
	files: Record<string, string>,
	input: GenerationInput = lock.input,
): PolicyOutcome {
	const v: string[] = [];
	const ids = lock.services.filter((s) => s.source !== "generator").map((s) => s.id);

	// Services
	if (policy.services.allow) {
		const allowed = new Set(policy.services.allow);
		for (const id of ids) if (!allowed.has(id)) v.push(`service "${id}" is not on the allow list`);
	}
	for (const id of ids) {
		if (policy.services.deny.includes(id)) v.push(`service "${id}" is denied`);
		if (!policy.services.allowCommunity && getSupportTier(id) === "community")
			v.push(`service "${id}" is community tier, and the policy allows core services only`);
	}

	// Images
	// Generator-added containers (agent gateways) follow the chosen framework version.
	for (const s of lock.services.filter((x) => x.source !== "generator")) {
		if (s.image.startsWith("build:")) {
			if (!policy.images.allowSourceBuilds)
				v.push(`service "${s.id}" is built from source, which the policy does not allow`);
			continue;
		}
		const full = qualifyImage(s.image);
		if (
			policy.images.allowedRegistries &&
			!policy.images.allowedRegistries.some((prefix) => full.startsWith(prefix))
		)
			v.push(`image ${s.image} (${s.id}) is not from an allowed registry`);
		if (policy.images.requireDigest && !s.image.includes("@sha256:"))
			v.push(`image ${s.image} (${s.id}) is not pinned to a digest`);
		const tag = tagOf(s.image);
		if (
			policy.images.denyFloatingTags &&
			!s.image.includes("@sha256:") &&
			(!tag || FLOATING_TAGS.has(tag))
		)
			v.push(`image ${s.image} (${s.id}) uses a moving tag`);
	}

	// Network and runtime, read from the compose files themselves
	const compose = composeServices(files);
	if (policy.network.requireProxy && input.proxy === "none")
		v.push("the policy requires a reverse proxy, and the stack has none");
	const env = dotenvValues(files[".env"]);
	const restrictsPorts =
		!policy.network.allowHostPorts || policy.network.allowedHostPorts.length > 0;
	for (const [name, svc] of compose) {
		const { ports, unknown } = publishedPorts(svc, env);
		if (restrictsPorts && unknown.length > 0)
			v.push(
				`service "${name}" publishes host ports that cannot be checked: ${unknown.join(", ")}`,
			);
		if (ports.length > 0) {
			if (!policy.network.allowHostPorts)
				v.push(`service "${name}" publishes host ports ${ports.join(", ")}`);
			else if (policy.network.allowedHostPorts.length > 0) {
				for (const port of ports)
					if (!policy.network.allowedHostPorts.includes(port))
						v.push(`service "${name}" publishes host port ${port}, which is not allowed`);
			}
		}
		if (policy.runtime.denyPrivileged && svc.privileged)
			v.push(`service "${name}" runs privileged`);
		if (
			policy.runtime.denyPrivileged &&
			(svc.security_opt ?? []).some((o) => /^(seccomp|apparmor)[:=]unconfined$/.test(o))
		)
			v.push(`service "${name}" turns off seccomp or AppArmor`);
		if (
			policy.runtime.denyDockerSocket &&
			(svc.volumes ?? []).some((vol) =>
				(typeof vol === "string" ? vol : (vol.source ?? "")).includes("docker.sock"),
			)
		)
			v.push(`service "${name}" mounts the Docker socket`);
		if (
			policy.runtime.requireResourceLimits &&
			svc.restart !== "no" &&
			!svc.mem_limit &&
			!svc.deploy?.resources?.limits?.memory
		)
			v.push(`service "${name}" has no memory limit`);
	}
	if (policy.runtime.requireHardened && input.hardened === false)
		v.push("the policy requires hardened containers, and the stack turns hardening off");
	if (policy.runtime.requireHardened && input.hardened !== false) {
		// Check the files as they are, not only the generation option. Registry
		// services need cap_drop ALL and no-new-privileges (no-new-privileges only
		// for capDropCompatible: false). Agent containers the
		// generator adds (gateways, CLIs, companions) run tools that need some
		// capabilities, so for them no-new-privileges is the requirement.
		const registry = new Set(ids);
		for (const [name, svc] of compose) {
			const dropsAll = (svc.cap_drop ?? []).includes("ALL");
			const noNewPrivs = (svc.security_opt ?? []).some((o) =>
				/^no-new-privileges(:true)?$/.test(o),
			);
			// Services audited as not working without capabilities keep them by design.
			const needsCaps = getServiceById(name)?.capDropCompatible === false;
			if (registry.has(name) && needsCaps && !noNewPrivs)
				v.push(`service "${name}" is not hardened (needs no-new-privileges)`);
			else if (registry.has(name) && !needsCaps && (!dropsAll || !noNewPrivs))
				v.push(`service "${name}" is not hardened (needs cap_drop ALL and no-new-privileges)`);
			else if (!registry.has(name) && !noNewPrivs)
				v.push(`container "${name}" is not hardened (needs no-new-privileges)`);
		}
	}

	if (!policy.telemetry.allowAnalytics && process.env.DISABLE_ANALYTICS !== "true")
		v.push("the policy forbids usage analytics; set DISABLE_ANALYTICS=true");

	return { policyHash: sha256(canonicalJson(policy)), passed: v.length === 0, violations: v };
}

/** A strict starting policy for regulated teams, as YAML. */
export const STRICT_POLICY_TEMPLATE = `# better-openclaw organisation policy. Checked on every generate, add, remove,
# fork and rollback; a violation stops the change before any file is written.
version: 1
name: strict
services:
  allowCommunity: false        # only services booted end to end in CI
  deny: [watchtower]           # no unattended image updates
images:
  denyFloatingTags: true
  requireDigest: false         # set true once every image is digest-pinned
  allowSourceBuilds: true      # Mission Control, mandatory for OpenClaw, builds from source
  maxSeverity: HIGH            # \`scan\` fails on CRITICAL findings
network:
  allowHostPorts: true
  allowedHostPorts: [80, 443]  # generate with --proxy-only-ports so only the proxy publishes
  requireProxy: true
runtime:
  requireHardened: true
  requireResourceLimits: true
  denyPrivileged: true
  denyDockerSocket: true
telemetry:
  allowAnalytics: false
`;
