import { createHash } from "node:crypto";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { getServiceById } from "../../services/registry.js";
import {
	collectDefaults,
	expandStatic,
	parseDotenv,
	type RuntimeValue,
	requestFor,
	shellSplit,
	toQuantity,
	toRuntime,
} from "./interpolate.js";

/**
 * Kubernetes target: a Helm chart translated from the generated Compose files.
 *
 * The Compose output is the most complete description of a stack (commands,
 * mounts, hardening, generated config files) and is boot-tested every night,
 * so the chart is derived from it rather than from the smaller Stack IR. The
 * `.env` becomes a Secret created by `install.sh`; the chart never holds
 * secret values, so the lockfile hashes it like any other file.
 *
 * Service names are kept as they are in Compose, so the hostnames services use
 * to reach each other (`postgresql`, `redis`) resolve the same way inside one
 * namespace. Install one stack per namespace.
 */

export interface KubernetesOptions {
	projectName: string;
	/** Compose service name of the primary agent (e.g. `openclaw-gateway`). */
	agentService: string;
	domain?: string;
	coreVersion: string;
}

export interface KubernetesTargetResult {
	files: Record<string, string>;
	skipped: { service: string; reason: string }[];
	warnings: string[];
}

const BUSYBOX = "busybox:1.37.0";
/** kubectl only, no shell: waits for one-shot Jobs to complete. */
const KUBECTL = "registry.k8s.io/kubectl:v1.34.1";
/** Helm's limit on release names. */
const MAX_RELEASE = 53;
const HELPER_PREFIX = "BOC_REF_";
const PROXY_SERVICES = new Set(["caddy", "traefik"]);
const DEFAULT_SECRET = "stack-env";

type ComposeService = {
	image?: string;
	build?: unknown;
	command?: string | string[];
	entrypoint?: string | string[];
	environment?: Record<string, unknown> | string[];
	ports?: (string | { target?: number; published?: unknown })[];
	volumes?: (string | { type?: string; source?: string; target?: string; read_only?: boolean })[];
	healthcheck?: {
		test?: string | string[];
		interval?: string;
		timeout?: string;
		retries?: number;
		start_period?: string;
		disable?: boolean;
	};
	depends_on?: string[] | Record<string, { condition?: string }>;
	restart?: string;
	user?: string;
	cap_add?: string[];
	cap_drop?: string[];
	security_opt?: string[];
	privileged?: boolean;
	read_only?: boolean;
	network_mode?: string;
	labels?: string[] | Record<string, string>;
	profiles?: string[];
	stdin_open?: boolean;
	tty?: boolean;
	working_dir?: string;
	deploy?: {
		resources?: {
			limits?: { memory?: string; cpus?: string | number };
			reservations?: {
				devices?: { driver?: string; count?: number | string; capabilities?: string[] }[];
			};
		};
	};
};

/** A Kubernetes object name: lowercase letters, digits and dashes, starting with a letter. */
export function k8sName(name: string): string {
	const s = name
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.replace(/^(\d)/, "s$1");
	return s.slice(0, 63).replace(/-+$/, "") || "stack";
}

function durationSeconds(d: string | undefined, fallback: number): number {
	const m = d?.match(/^(\d+(?:\.\d+)?)(ms|s|m|h)?$/);
	if (!m?.[1]) return fallback;
	const n = Number(m[1]);
	const unit = m[2] ?? "s";
	const secs = unit === "ms" ? n / 1000 : unit === "m" ? n * 60 : unit === "h" ? n * 3600 : n;
	return Math.max(1, Math.round(secs));
}

/** Template-expression placeholders, swapped in after YAML serialisation. */
class Templater {
	private exprs: string[] = [];
	expr(e: string): string {
		this.exprs.push(e);
		return `__BOC_TPL_${this.exprs.length - 1}__`;
	}
	render(obj: unknown): string {
		const text = stringifyYaml(obj, { lineWidth: 0, aliasDuplicateObjects: false })
			// Literal braces in values must not be read as template actions.
			.replace(/\{\{/g, '{{ "{{" }}');
		return text.replace(
			/["']?__BOC_TPL_(\d+)__["']?/g,
			(_m, i: string) => this.exprs[Number(i)] ?? "",
		);
	}
}

/** Merge the services of the Compose files the stack actually uses. */
function loadServices(files: Record<string, string>, env: Map<string, string>) {
	// COMPOSE_FILE is `:`-separated, `;` on Windows.
	const listed = (env.get("COMPOSE_FILE") ?? "").split(/[:;]/).filter(Boolean);
	const missing = listed.filter((f) => files[f] === undefined);
	if (missing.length) {
		throw new Error(
			`COMPOSE_FILE lists ${missing.join(", ")}, which the stack doesn't have; the chart would be incomplete.`,
		);
	}
	const names = listed.length
		? listed
		: Object.keys(files)
				.filter(
					(f) => /^docker-compose(\.[\w-]+)?\.yml$/.test(f) && f !== "docker-compose.override.yml",
				)
				.sort();
	const services = new Map<string, ComposeService>();
	const namedVolumes = new Set<string>();
	for (const name of names) {
		const content = files[name];
		if (!content) continue;
		const doc = (parseYaml(content) ?? {}) as {
			services?: Record<string, ComposeService>;
			volumes?: Record<string, unknown>;
		};
		for (const [svc, def] of Object.entries(doc.services ?? {})) {
			services.set(svc, { ...(services.get(svc) ?? {}), ...def });
		}
		for (const v of Object.keys(doc.volumes ?? {})) namedVolumes.add(v);
	}
	return { services, namedVolumes, texts: names.map((n) => files[n] ?? "") };
}

type Mount =
	| { kind: "named"; volume: string; target: string; readOnly: boolean }
	| { kind: "file"; path: string; target: string }
	| { kind: "dir"; path: string; target: string; seed: string[] }
	| { kind: "data"; path: string; target: string }
	| { kind: "missing"; path: string; target: string }
	| { kind: "host"; source: string; target: string };

function parseMount(
	spec: NonNullable<ComposeService["volumes"]>[number],
	env: Map<string, string>,
	files: Record<string, string>,
	namedVolumes: Set<string>,
): Mount | null {
	let source: string;
	let target: string;
	let readOnly = false;
	if (typeof spec === "string") {
		const parts = expandStatic(spec, env).split(":");
		if (parts.length === 1) return null; // anonymous volume
		source = parts[0] ?? "";
		target = parts[1] ?? "";
		readOnly = (parts[2] ?? "").split(",").includes("ro");
	} else {
		source = expandStatic(spec.source ?? "", env);
		target = spec.target ?? "";
		readOnly = spec.read_only ?? false;
		if (spec.type === "tmpfs" || !source) return null;
	}
	if (!target) return null;
	if (source.startsWith("/")) return { kind: "host", source, target };
	if (!source.startsWith(".")) {
		return namedVolumes.has(source) || !source.includes("/")
			? { kind: "named", volume: source, target, readOnly }
			: null;
	}
	const path = source.replace(/^\.\//, "").replace(/\/+$/, "");
	if (files[path] !== undefined) return { kind: "file", path, target };
	const seed = Object.keys(files)
		.filter((f) => f.startsWith(`${path}/`))
		.sort();
	if (seed.length) return { kind: "dir", path, target, seed };
	// A path that looks like a file but wasn't generated: nothing to mount.
	if (/\.[A-Za-z0-9]+$/.test(path)) return { kind: "missing", path, target };
	return { kind: "data", path, target };
}

/** Container port numbers from Compose `ports`, plus the service definition's own ports. */
function containerPorts(name: string, svc: ComposeService, env: Map<string, string>): number[] {
	const ports = new Set<number>();
	for (const p of svc.ports ?? []) {
		if (typeof p === "object") {
			if (p.target) ports.add(Number(p.target));
			continue;
		}
		const parts = expandStatic(String(p), env)
			.replace(/\/(tcp|udp)$/, "")
			.split(":");
		const last = Number(parts.at(-1)?.split("-")[0]);
		if (Number.isInteger(last) && last > 0) ports.add(last);
	}
	for (const p of getServiceById(name)?.ports ?? []) ports.add(p.container);
	return [...ports].sort((a, b) => a - b);
}

/** Whether every published port is bound to the host's loopback (data stores, model APIs). */
function loopbackOnly(svc: ComposeService, env: Map<string, string>): boolean {
	const specs = (svc.ports ?? []).filter((p): p is string => typeof p === "string");
	return (
		specs.length > 0 &&
		specs.every((p) => /^(127\.0\.0\.1|\[::1\]|localhost):/.test(expandStatic(p, env)))
	);
}

function shortHash(text: string, n = 8): string {
	return createHash("sha256").update(text).digest("hex").slice(0, n);
}

/** A release name Helm accepts: the chart name, shortened with a hash past 53 characters. */
export function releaseName(chart: string): string {
	if (chart.length <= MAX_RELEASE) return chart;
	return `${chart.slice(0, MAX_RELEASE - 9).replace(/-+$/, "")}-${shortHash(chart, 8)}`;
}

/**
 * A Job's name carries a hash of what it runs, its image and the env Secret's checksum,
 * so a changed setup or `.env` creates a new Job (a Job's pod template can't be changed)
 * and services that wait for it wait for the new run.
 */
function jobNameExpr(service: string, specHash: string): string {
	const base = k8sName(service).slice(0, 54).replace(/-+$/, "");
	return `{{ printf "%s-%s" ${JSON.stringify(base)} (print ${JSON.stringify(specHash)} (index .Values.images ${JSON.stringify(service)}) .Values.envSecret .Values.envChecksum | sha256sum | trunc 8) }}`;
}

export function generateKubernetesTarget(
	files: Record<string, string>,
	opts: KubernetesOptions,
): KubernetesTargetResult {
	const env = parseDotenv(files[".env"] ?? "");
	const { services, namedVolumes, texts } = loadServices(files, env);
	// `${VAR:-x}` defaults the installer writes into the Secret when `.env` leaves VAR empty.
	const defaults = collectDefaults(texts);
	const defaultedNames = new Set([...defaults.values()].map((d) => d.name));
	const activeProfiles = new Set((env.get("COMPOSE_PROFILES") ?? "").split(",").filter(Boolean));
	const chart = k8sName(opts.projectName);
	const release = releaseName(chart);
	const root = `kubernetes/${chart}`;
	const out: Record<string, string> = {};
	const skipped: KubernetesTargetResult["skipped"] = [];
	const warnings: string[] = [];
	const images: Record<string, string> = {};
	const profiles: Record<string, boolean> = {};
	const chartFiles = new Set<string>();
	const included = new Map<string, ComposeService>();
	const ownershipCaps: string[] = [];
	const routes: Record<string, boolean> = {};
	const needsImage: string[] = [];
	let needsJobWaiter = false;

	// 1. Decide which services the chart can carry.
	for (const [name, svc] of services) {
		if (PROXY_SERVICES.has(name)) {
			skipped.push({ service: name, reason: "reverse proxy: replaced by Gateway API routes" });
			continue;
		}
		const labels = svc.labels;
		const role = Array.isArray(labels)
			? labels.find((l) => l.startsWith("boc.role="))?.slice("boc.role=".length)
			: labels?.["boc.role"];
		if (role === "volume-ownership") {
			skipped.push({
				service: name,
				reason: "fixes bind-mount ownership; seed init containers do this in the chart",
			});
			continue;
		}
		if (svc.network_mode) {
			skipped.push({
				service: name,
				reason: `shares another container's network (${svc.network_mode}); use kubectl exec instead`,
			});
			continue;
		}
		const image = svc.image ? expandStatic(svc.image, env) : "";
		if (!image && !svc.build) {
			skipped.push({ service: name, reason: "has no image to run" });
			continue;
		}
		// Built from source: in the chart, but off until values.yaml names a pushed image.
		if (!image) needsImage.push(name);
		const hostMount = (svc.volumes ?? [])
			.map((v) => parseMount(v, env, files, namedVolumes))
			.find((m) => m?.kind === "host" && /docker\.sock/.test(m.source));
		if (hostMount) {
			skipped.push({
				service: name,
				reason: "needs the Docker socket, which Kubernetes nodes don't offer",
			});
			continue;
		}
		if (k8sName(name) !== name) {
			warnings.push(
				`${name}: renamed to ${k8sName(name)} (Kubernetes names); env values that use the old hostname need updating`,
			);
		}
		included.set(name, svc);
		images[name] = image;
	}

	// What each one-shot Job runs, for its name (see jobNameExpr).
	const jobHashes = new Map<string, string>();
	for (const [name, svc] of included) {
		if (svc.restart !== "no") continue;
		const mounted = (svc.volumes ?? [])
			.map((v) => parseMount(v, env, files, namedVolumes))
			.flatMap((m) => (m?.kind === "file" ? [m.path] : m?.kind === "dir" ? m.seed : []))
			.map((f) => `${f}\n${files[f] ?? ""}`);
		jobHashes.set(name, shortHash(JSON.stringify(svc) + mounted.join("\n"), 16));
	}

	// Named volumes used by more than one service become standalone claims.
	const volumeUsers = new Map<string, string[]>();
	for (const [name, svc] of included) {
		for (const v of svc.volumes ?? []) {
			const m = parseMount(v, env, files, namedVolumes);
			if (m?.kind === "named")
				volumeUsers.set(m.volume, [...(volumeUsers.get(m.volume) ?? []), name]);
		}
	}

	// 2. One template file per service.
	for (const [name, svc] of included) {
		const t = new Templater();
		const id = k8sName(name);
		const labels = {
			"app.kubernetes.io/name": id,
			"app.kubernetes.io/instance": t.expr("{{ .Release.Name }}"),
			"app.kubernetes.io/part-of": chart,
			"app.kubernetes.io/managed-by": t.expr("{{ .Release.Service }}"),
		};
		const selector = {
			"app.kubernetes.io/name": id,
			"app.kubernetes.io/instance": t.expr("{{ .Release.Name }}"),
		};
		const secretName = t.expr("{{ .Values.envSecret }}");
		const docs: unknown[] = [];

		// Env: helper refs first, so `$(BOC_REF_X)` can expand in later values.
		const helperRefs = new Set<string>();
		const containerEnv: Record<string, unknown>[] = [];
		const ownNames = new Set<string>();
		const rawEnv = svc.environment ?? {};
		const envEntries: [string, string][] = Array.isArray(rawEnv)
			? rawEnv.map((e) => {
					const i = String(e).indexOf("=");
					return i === -1
						? [String(e), env.get(String(e)) !== undefined ? `\${${e}}` : ""]
						: [String(e).slice(0, i), String(e).slice(i + 1)];
				})
			: Object.entries(rawEnv).map(([k, v]) => [k, v == null ? "" : String(v)]);
		const runtimeEntry = (key: string, v: RuntimeValue): Record<string, unknown> => {
			if (v.kind === "secret") {
				return {
					name: key,
					valueFrom: { secretKeyRef: { name: secretName, key: v.key, optional: true } },
				};
			}
			if (v.kind === "composite") for (const r of v.refs) helperRefs.add(r);
			return { name: key, value: v.value };
		};
		for (const [key, value] of envEntries) {
			ownNames.add(key);
			containerEnv.push(runtimeEntry(key, toRuntime(value, env, HELPER_PREFIX)));
		}
		const asArgs = (v: string | string[] | undefined): string[] | undefined => {
			if (v === undefined) return undefined;
			const list = Array.isArray(v) ? v.map(String) : shellSplit(v);
			return list.map((a) => {
				const r = toRuntime(a, env, HELPER_PREFIX);
				if (r.kind === "secret") {
					helperRefs.add(r.key);
					return `$(${HELPER_PREFIX}${r.key})`;
				}
				if (r.kind === "composite") for (const ref of r.refs) helperRefs.add(ref);
				return r.value;
			});
		};
		const command = asArgs(svc.entrypoint);
		const args = asArgs(svc.command);

		// Health check → probes. Secret refs stay as shell `${VAR}` read from the container env.
		const probeEnv = new Set<string>();
		const probeString = (s: string) =>
			s
				.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-?])([^}]*))?\}/g, (m, v: string) => {
					if (env.get(v) || defaultedNames.has(v)) {
						probeEnv.add(v);
						return m;
					}
					return expandStatic(m, env);
				})
				.replace(/\$\$/g, "$");
		let probe: Record<string, unknown> | undefined;
		const hc = svc.healthcheck;
		if (hc?.test && !hc.disable) {
			const test = hc.test;
			let exec: string[] | undefined;
			if (typeof test === "string")
				exec = ["sh", "-c", probeString(test.replace(/^CMD-SHELL\s+/, ""))];
			else if (test[0] === "CMD-SHELL") exec = ["sh", "-c", probeString(test.slice(1).join(" "))];
			else if (test[0] === "CMD") {
				const rest = test.slice(1).map(String);
				exec = rest.some((a) => /\$\{/.test(a))
					? ["sh", "-c", rest.map((a) => `'${probeString(a).replace(/'/g, `'\\''`)}'`).join(" ")]
					: rest.map((a) => a.replace(/\$\$/g, "$"));
			}
			if (exec) {
				const period = durationSeconds(hc.interval, 30);
				probe = {
					exec: { command: exec },
					periodSeconds: period,
					timeoutSeconds: durationSeconds(hc.timeout, 5),
					failureThreshold: hc.retries ?? 3,
				};
			}
		}
		for (const v of probeEnv) {
			if (!ownNames.has(v)) {
				containerEnv.push({
					name: v,
					valueFrom: { secretKeyRef: { name: secretName, key: v, optional: true } },
				});
				ownNames.add(v);
			}
		}
		const env0 = [...helperRefs].map((r) => ({
			name: `${HELPER_PREFIX}${r}`,
			valueFrom: { secretKeyRef: { name: secretName, key: r, optional: true } },
		}));

		// The user the app writes as, for seeded directories.
		const ownerFromUser = svc.user ? expandStatic(svc.user, env).match(/^(\d+)(?::(\d+))?$/) : null;
		const envValue = (k: string) => {
			const raw = envEntries.find(([key]) => key === k)?.[1];
			return raw === undefined ? undefined : expandStatic(raw, env);
		};
		const puid = envValue("PUID");
		const pgid = envValue("PGID");
		// PUID/PGID only count for images that switch to them (linuxserver.io); others
		// run as their own user whatever the env says.
		const switchesToPuid = /(^|\/)(linuxserver|lscr\.io\/linuxserver)\//.test(images[name] ?? "");
		const owner = ownerFromUser?.[1]
			? `${ownerFromUser[1]}:${ownerFromUser[2] ?? ownerFromUser[1]}`
			: switchesToPuid && puid && /^\d+$/.test(puid)
				? `${puid}:${pgid && /^\d+$/.test(pgid) ? pgid : puid}`
				: undefined;
		const podLabels: Record<string, string> = {};
		const sharedClaims: string[] = [];
		const mountedFiles: string[] = [];

		// Mounts.
		const volumes: Record<string, unknown>[] = [];
		const mounts: Record<string, unknown>[] = [];
		const claimTemplates: Record<string, unknown>[] = [];
		const initContainers: Record<string, unknown>[] = [];
		let n = 0;
		for (const spec of svc.volumes ?? []) {
			const m = parseMount(spec, env, files, namedVolumes);
			if (!m) continue;
			const vol = `v${n++}`;
			if (m.kind === "missing") {
				warnings.push(`${name}: ${m.path} isn't part of the generated stack, so it isn't mounted`);
				continue;
			}
			if (m.kind === "host") {
				warnings.push(`${name}: host path ${m.source} isn't mounted on Kubernetes`);
				continue;
			}
			if (m.kind === "named") {
				const shared = (volumeUsers.get(m.volume)?.length ?? 0) > 1;
				const claim = k8sName(m.volume);
				if (shared) {
					volumes.push({ name: vol, persistentVolumeClaim: { claimName: claim } });
					if (volumeUsers.get(m.volume)?.[0] === name) {
						docs.push(pvc(t, claim, labels, true));
						warnings.push(
							`${m.volume}: shared by ${volumeUsers.get(m.volume)?.join(", ")}; their pods are kept on one node (ReadWriteOnce). With ReadWriteMany storage, set storage.sharedAccessMode=ReadWriteMany.`,
						);
					}
					podLabels[`shares.boc.sh/${claim}`] = "true";
					sharedClaims.push(claim);
				} else {
					claimTemplates.push(claimTemplate(t, claim));
					mounts.push({
						name: claim,
						mountPath: m.target,
						...(m.readOnly ? { readOnly: true } : {}),
					});
					continue;
				}
				mounts.push({ name: vol, mountPath: m.target, ...(m.readOnly ? { readOnly: true } : {}) });
				continue;
			}
			if (m.kind === "file") {
				const cm = `${id}-${k8sName(m.path)}`.slice(0, 63).replace(/-+$/, "");
				chartFiles.add(m.path);
				mountedFiles.push(m.path);
				docs.push(configMap(t, cm, labels, [m.path]));
				volumes.push({
					name: vol,
					configMap: { name: cm, ...(/\.sh$/.test(m.path) ? { defaultMode: 0o755 } : {}) },
				});
				mounts.push({ name: vol, mountPath: m.target, subPath: seedKey(m.path), readOnly: true });
				continue;
			}
			// Directories: a claim, seeded once from the generated files when it's empty of them.
			const claim = `${id}-${k8sName(m.path)}`.slice(0, 63).replace(/-+$/, "");
			docs.push(pvc(t, claim, labels));
			volumes.push({ name: vol, persistentVolumeClaim: { claimName: claim } });
			mounts.push({ name: vol, mountPath: m.target });
			if (m.kind === "dir") {
				const cm = `${claim}-seed`.slice(0, 63);
				for (const f of m.seed) chartFiles.add(f);
				mountedFiles.push(...m.seed);
				docs.push(configMap(t, cm, labels, m.seed));
				volumes.push({ name: `${vol}-seed`, configMap: { name: cm } });
				// A file the app hasn't changed since the last seed takes the chart's new
				// version; one it has changed is kept, with the chart's version beside it.
				const copy = m.seed
					.map((f) => `seed "/seed/${seedKey(f)}" "${f.slice(m.path.length + 1)}"`)
					.join("\n");
				initContainers.push({
					name: `seed-${vol}`,
					image: BUSYBOX,
					// Seeded files go to the app's own user when it's known (user: or PUID/PGID);
					// otherwise they're opened up so any user can write them.
					command: [
						"sh",
						"-c",
						`set -e\nseeded=0\n${SEED_FN}\n${copy}\n[ "$seeded" = 0 ] || ${owner ? `chown -R ${owner} /target` : "chmod -R a+rwX /target"}`,
					],
					volumeMounts: [
						{ name: vol, mountPath: "/target" },
						{ name: `${vol}-seed`, mountPath: "/seed" },
					],
					securityContext: { allowPrivilegeEscalation: false },
				});
			} else {
				warnings.push(`${name}: ${m.path} became an empty volume (no generated files to seed it)`);
			}
		}

		// Waits for dependencies that must be healthy first.
		const deps = Array.isArray(svc.depends_on)
			? svc.depends_on.map((d) => [d, "service_started"] as const)
			: Object.entries(svc.depends_on ?? {}).map(
					([d, v]) => [d, v?.condition ?? "service_started"] as const,
				);
		for (const [dep, condition] of deps) {
			const depHash = jobHashes.get(dep);
			if (condition === "service_completed_successfully" && depHash) {
				// One-shot dependency: wait until its Job has completed (a failed Job never does).
				needsJobWaiter = true;
				initContainers.unshift({
					name: `wait-${k8sName(dep)}`.slice(0, 63),
					image: KUBECTL,
					args: [
						"wait",
						"--for=condition=complete",
						"--timeout=30m",
						"-n",
						"$(POD_NAMESPACE)",
						t.expr(`job/${jobNameExpr(dep, depHash)}`),
					],
					env: [
						{ name: "POD_NAMESPACE", valueFrom: { fieldRef: { fieldPath: "metadata.namespace" } } },
						{ name: "HOME", value: "/tmp" },
					],
					securityContext: {
						allowPrivilegeEscalation: false,
						capabilities: { drop: ["ALL"] },
						runAsNonRoot: true,
						runAsUser: 65532,
					},
				});
				continue;
			}
			if (condition !== "service_healthy" || !included.has(dep)) continue;
			const port = containerPorts(dep, included.get(dep) ?? {}, env)[0];
			if (!port) continue;
			initContainers.unshift({
				name: `wait-${k8sName(dep)}`.slice(0, 63),
				image: BUSYBOX,
				command: [
					"sh",
					"-c",
					`until nc -z -w 2 ${k8sName(dep)} ${port}; do echo "waiting for ${dep}"; sleep 2; done`,
				],
				securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ["ALL"] } },
			});
		}

		// Resources and hardening.
		const limits: Record<string, string> = {};
		const requests: Record<string, string> = { cpu: "50m" };
		const mem = svc.deploy?.resources?.limits?.memory;
		const qty = mem ? toQuantity(expandStatic(String(mem), env)) : undefined;
		if (qty) {
			limits.memory = qty;
			requests.memory = requestFor(qty);
		}
		const cpus = svc.deploy?.resources?.limits?.cpus;
		if (cpus !== undefined) limits.cpu = String(expandStatic(String(cpus), env));
		const gpu = svc.deploy?.resources?.reservations?.devices?.find(
			(d) => d.driver === "nvidia" || d.capabilities?.includes("gpu"),
		);
		if (gpu)
			limits["nvidia.com/gpu"] = String(
				gpu.count === "all" || gpu.count === undefined ? 1 : gpu.count,
			);

		const securityContext: Record<string, unknown> = {};
		if (svc.security_opt?.some((o) => /^no-new-privileges(:true)?$/.test(o)))
			securityContext.allowPrivilegeEscalation = false;
		if (svc.cap_drop?.length || svc.cap_add?.length) {
			securityContext.capabilities = {
				...(svc.cap_drop?.length ? { drop: svc.cap_drop } : {}),
				...(svc.cap_add?.length ? { add: svc.cap_add } : {}),
			};
		}
		// Docker gives a new named volume the image directory's owner; a Kubernetes
		// volume starts out owned by root. Entrypoints that run as root and hand the
		// data directory to their own user (postgres, redis) need these back to do it.
		const mountsVolume =
			claimTemplates.length > 0 || volumes.some((v) => "persistentVolumeClaim" in v);
		if (svc.cap_drop?.includes("ALL") && !svc.user && mountsVolume) {
			const add = new Set([
				...(svc.cap_add ?? []),
				"CHOWN",
				"DAC_OVERRIDE",
				"FOWNER",
				"SETGID",
				"SETUID",
			]);
			securityContext.capabilities = { drop: svc.cap_drop, add: [...add].sort() };
			ownershipCaps.push(name);
		}
		if (svc.privileged) securityContext.privileged = true;
		if (svc.read_only) securityContext.readOnlyRootFilesystem = true;
		const user = svc.user ? expandStatic(svc.user, env).match(/^(\d+)(?::(\d+))?$/) : null;
		if (user?.[1]) {
			securityContext.runAsUser = Number(user[1]);
			if (user[2]) securityContext.runAsGroup = Number(user[2]);
		}

		const ports = containerPorts(name, svc, env);
		const container: Record<string, unknown> = {
			name: id,
			image: t.expr(`{{ index .Values.images ${JSON.stringify(name)} | quote }}`),
			imagePullPolicy: "IfNotPresent",
			...(command ? { command } : {}),
			...(args ? { args } : {}),
			...(svc.working_dir ? { workingDir: svc.working_dir } : {}),
			...(env0.length + containerEnv.length ? { env: [...env0, ...containerEnv] } : {}),
			...(ports.length ? { ports: ports.map((p) => ({ name: `p${p}`, containerPort: p })) } : {}),
			...(probe
				? {
						startupProbe: {
							...probe,
							failureThreshold: Math.max(10, Math.ceil(300 / (probe.periodSeconds as number))),
						},
						readinessProbe: probe,
						livenessProbe: { ...probe, failureThreshold: (probe.failureThreshold as number) + 3 },
					}
				: {}),
			resources: { requests, ...(Object.keys(limits).length ? { limits } : {}) },
			...(Object.keys(securityContext).length ? { securityContext } : {}),
			...(mounts.length ? { volumeMounts: mounts } : {}),
			...(svc.stdin_open ? { stdin: true } : {}),
			...(svc.tty ? { tty: true } : {}),
		};

		const isJob = svc.restart === "no";
		const waitsForJobs = initContainers.some((c) => c.image === KUBECTL);
		const podSpec = {
			...(isJob ? { restartPolicy: "OnFailure" } : {}),
			enableServiceLinks: false,
			...(waitsForJobs
				? {
						serviceAccountName: t.expr('{{ printf "%s-jobs" .Release.Name }}'),
						automountServiceAccountToken: true,
					}
				: {}),
			...(sharedClaims.length
				? {
						// A ReadWriteOnce claim is usable by several pods only on one node; with
						// ReadWriteMany the pods may spread.
						affinity: t.expr(
							`{{ if eq (.Values.storage.sharedAccessMode | default "ReadWriteOnce") "ReadWriteOnce" }}${JSON.stringify(
								{
									podAffinity: {
										requiredDuringSchedulingIgnoredDuringExecution: sharedClaims.map((c) => ({
											labelSelector: { matchLabels: { [`shares.boc.sh/${c}`]: "true" } },
											topologyKey: "kubernetes.io/hostname",
										})),
									},
								},
							)}{{ else }}{}{{ end }}`,
						),
					}
				: {}),
			...(initContainers.length ? { initContainers } : {}),
			containers: [container],
			...(volumes.length ? { volumes } : {}),
		};
		const meta = { name: id, labels };
		// Pods restart when `.env` (via install.sh) or their generated files change.
		const podMeta = {
			labels: { ...selector, ...podLabels },
			annotations: {
				"boc.sh/env-checksum": t.expr("{{ .Values.envChecksum | quote }}"),
				...(mountedFiles.length
					? {
							"boc.sh/files-checksum": t.expr(
								`{{ print ${[...new Set(mountedFiles)]
									.sort()
									.map((f) => `(.Files.Get ${JSON.stringify(`files/${f}`)})`)
									.join(" ")} | sha256sum | trunc 16 | quote }}`,
							),
						}
					: {}),
			},
		};
		const jobHash = jobHashes.get(name);
		if (isJob && jobHash) {
			docs.unshift({
				apiVersion: "batch/v1",
				kind: "Job",
				metadata: { name: t.expr(jobNameExpr(name, jobHash)), labels },
				spec: { backoffLimit: 6, template: { metadata: podMeta, spec: podSpec } },
			});
			if (claimTemplates.length)
				warnings.push(`${name}: one-shot job with a named volume; the volume is not kept`);
		} else if (claimTemplates.length) {
			docs.unshift({
				apiVersion: "apps/v1",
				kind: "StatefulSet",
				metadata: meta,
				spec: {
					serviceName: id,
					replicas: 1,
					selector: { matchLabels: selector },
					template: { metadata: podMeta, spec: podSpec },
					volumeClaimTemplates: claimTemplates,
				},
			});
		} else {
			docs.unshift({
				apiVersion: "apps/v1",
				kind: "Deployment",
				metadata: meta,
				spec: {
					replicas: 1,
					strategy: { type: "Recreate" },
					selector: { matchLabels: selector },
					template: { metadata: podMeta, spec: podSpec },
				},
			});
		}
		if (ports.length && !isJob) {
			docs.push({
				apiVersion: "v1",
				kind: "Service",
				metadata: meta,
				spec: {
					selector,
					ports: ports.map((p) => ({ name: `p${p}`, port: p, targetPort: p })),
				},
			});
		}

		// Public routes, mirroring the Caddy layout: the agent on the domain, services on subdomains.
		const def = getServiceById(name);
		const exposed =
			name === opts.agentService ? ports[0] : def?.ports.find((p) => p.exposed)?.container;
		let route = "";
		if (exposed && !isJob) {
			// Data stores and model APIs Compose keeps on loopback get a route only when asked for.
			routes[id] = name === opts.agentService || !loopbackOnly(svc, env);
			const host =
				name === opts.agentService
					? "{{ .Values.gateway.domain }}"
					: `${id}.{{ .Values.gateway.domain }}`;
			route = `---\n{{- if and .Values.gateway.enabled (index .Values.routes ${JSON.stringify(id)}) }}\n${t.render(
				{
					apiVersion: "gateway.networking.k8s.io/v1",
					kind: "HTTPRoute",
					metadata: meta,
					spec: {
						parentRefs: t.expr("\n    {{- toYaml .Values.gateway.parentRefs | nindent 4 }}"),
						hostnames: [t.expr(`${JSON.stringify(host)}`)],
						rules: [{ backendRefs: [{ name: id, port: exposed }] }],
					},
				},
			)}{{- end }}\n`;
		}

		let body = docs.map((d) => t.render(d)).join("---\n") + route;
		const profile = svc.profiles?.[0];
		if (profile) {
			profiles[profile] = activeProfiles.has(profile);
			body = `{{- if (index .Values.profiles ${JSON.stringify(profile)}) }}\n${body}{{- end }}\n`;
		}
		if (needsImage.includes(name)) {
			body = `{{- if (index .Values.images ${JSON.stringify(name)}) }}\n${body}{{- end }}\n`;
		}
		out[`${root}/templates/${id}.yaml`] = body;
	}

	if (ownershipCaps.length) {
		warnings.push(
			`${ownershipCaps.join(", ")}: CHOWN, DAC_OVERRIDE, FOWNER, SETGID and SETUID added back to the dropped capabilities, so the entrypoint can take ownership of its volume`,
		);
	}

	if (needsJobWaiter) out[`${root}/templates/job-waiter-rbac.yaml`] = JOB_WAITER_RBAC;
	const defaultsFile = [...defaults]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([k, d]) => `${k}\t${d.name}\t${d.op}\t${d.value}`)
		.join("\n");

	// 3. Chart files, values, install script, README.
	for (const f of [...chartFiles].sort()) out[`${root}/files/${f}`] = files[f] ?? "";
	out[`${root}/Chart.yaml`] = stringifyYaml({
		apiVersion: "v2",
		name: chart,
		description: `${opts.projectName} agent stack generated by better-openclaw`,
		type: "application",
		version: "0.1.0",
		appVersion: opts.coreVersion,
	});
	out[`${root}/values.yaml`] = [
		"# Generated by better-openclaw. Secrets are not here: install.sh creates the",
		"# env Secret from ../.env, and every service reads its settings from it.",
		stringifyYaml(
			{
				envSecret: DEFAULT_SECRET,
				envChecksum: "",
				images,
				storage: { className: "", size: "10Gi", sharedAccessMode: "ReadWriteOnce" },
				gateway: {
					enabled: !!opts.domain,
					domain: opts.domain ?? "example.com",
					parentRefs: [{ name: "gateway", namespace: "gateway-system" }],
				},
				routes,
				profiles,
			},
			{ lineWidth: 0 },
		),
	].join("\n");
	out["kubernetes/install.sh"] = installScript(opts.projectName, chart, release);
	out["kubernetes/env-defaults"] = defaultsFile ? `${defaultsFile}\n` : "";
	out["kubernetes/README.md"] = readme(
		opts.projectName,
		chart,
		release,
		skipped,
		warnings,
		!!opts.domain,
		Object.entries(routes)
			.filter(([, on]) => !on)
			.map(([id]) => id),
		needsImage,
	);
	return { files: out, skipped, warnings };
}

function seedKey(path: string): string {
	return path.replace(/[^A-Za-z0-9._-]/g, "__");
}

function configMap(t: Templater, name: string, labels: Record<string, string>, paths: string[]) {
	const data: Record<string, string> = {};
	for (const p of paths)
		data[seedKey(p)] = t.expr(`{{ .Files.Get ${JSON.stringify(`files/${p}`)} | toJson }}`);
	return { apiVersion: "v1", kind: "ConfigMap", metadata: { name, labels }, data };
}

function claimSpec(t: Templater, shared = false) {
	return {
		accessModes: shared
			? [t.expr('{{ .Values.storage.sharedAccessMode | default "ReadWriteOnce" }}')]
			: ["ReadWriteOnce"],
		storageClassName: t.expr("{{ .Values.storage.className | default nil | toJson }}"),
		resources: { requests: { storage: t.expr("{{ .Values.storage.size | quote }}") } },
	};
}

function pvc(t: Templater, name: string, labels: Record<string, string>, shared = false) {
	return {
		apiVersion: "v1",
		kind: "PersistentVolumeClaim",
		metadata: { name, labels },
		spec: claimSpec(t, shared),
	};
}

function claimTemplate(t: Templater, name: string) {
	return { metadata: { name }, spec: claimSpec(t) };
}

/**
 * Seed init step: `seed <file in the ConfigMap> <path on the claim>`. The last seeded
 * copy is kept under .boc-seed/, so a later chart version replaces a file only while
 * the app hasn't changed it; otherwise it lands beside it as `<file>.chart-new`.
 */
export const SEED_FN = `seed() {
  src="$1"; dst="/target/$2"; last="/target/.boc-seed/$2"
  mkdir -p "$(dirname "$dst")" "$(dirname "$last")"
  if [ ! -e "$dst" ]; then
    cp "$src" "$dst"; cp "$src" "$last"; seeded=1
  elif [ -e "$last" ] && cmp -s "$src" "$last"; then
    :
  elif [ -e "$last" ] && cmp -s "$dst" "$last"; then
    cp "$src" "$dst"; cp "$src" "$last"; seeded=1; echo "updated $2"
  else
    cp "$src" "$dst.chart-new"; cp "$src" "$last"; seeded=1
    echo "kept local changes to $2; the chart's version is at $2.chart-new"
  fi
}`;

/** Lets pods that wait for one-shot Jobs read Job status in their namespace. */
const JOB_WAITER_RBAC = `apiVersion: v1
kind: ServiceAccount
metadata:
  name: {{ printf "%s-jobs" .Release.Name }}
automountServiceAccountToken: false
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: {{ printf "%s-jobs" .Release.Name }}
rules:
  - apiGroups: ["batch"]
    resources: ["jobs"]
    verbs: ["get", "list", "watch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: {{ printf "%s-jobs" .Release.Name }}
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: {{ printf "%s-jobs" .Release.Name }}
subjects:
  - kind: ServiceAccount
    name: {{ printf "%s-jobs" .Release.Name }}
`;

/**
 * Decodes ../.env the way Compose does (quotes, `${VAR}` / `${VAR:-x}` / `${VAR-x}`
 * from keys above), then adds one key per defaulted Compose reference (env-defaults).
 * Mirrors parseDotenv in interpolate.ts.
 */
export const DECODE_ENV = String.raw`
function expand(v,   out, ref, name, op, def, i) {
  out = ""
  while (match(v, /\$\{[A-Za-z_][A-Za-z0-9_]*(:?-[^}]*)?\}/)) {
    ref = substr(v, RSTART + 2, RLENGTH - 3)
    out = out substr(v, 1, RSTART - 1)
    v = substr(v, RSTART + RLENGTH)
    name = ref; op = ""; def = ""
    if ((i = index(ref, ":-")) > 0) { name = substr(ref, 1, i - 1); op = ":-"; def = substr(ref, i + 2) }
    else if ((i = index(ref, "-")) > 0) { name = substr(ref, 1, i - 1); op = "-"; def = substr(ref, i + 1) }
    if (op == ":-") out = out ((name in val && val[name] != "") ? val[name] : def)
    else if (op == "-") out = out ((name in val) ? val[name] : def)
    else out = out ((name in val) ? val[name] : "")
  }
  return out v
}
FILENAME == ARGV[1] {
  if (!match($0, /^[A-Za-z_][A-Za-z0-9_]*=/)) next
  k = substr($0, 1, RLENGTH - 1); v = substr($0, RLENGTH + 1)
  gsub(/^[ \t]+|[ \t]+$/, "", v)
  if (length(v) >= 2 && v ~ /^\047.*\047$/) v = substr(v, 2, length(v) - 2)
  else {
    if (length(v) >= 2 && v ~ /^".*"$/) { v = substr(v, 2, length(v) - 2); gsub(/\\"/, "\"", v); gsub(/\\\\/, "\\", v) }
    v = expand(v)
  }
  if (!(k in val)) order[++n] = k
  val[k] = v
  next
}
{
  # KEY <tab> VAR <tab> OP <tab> DEFAULT: KEY gets VAR, or DEFAULT when VAR is
  # empty (:-) or unset (-).
  split($0, f, "\t"); k = f[1]; var = f[2]; op = f[3]; d = f[4]
  if (k == "") next
  if (op == ":-") v = (var in val && val[var] != "") ? val[var] : d
  else v = (var in val) ? val[var] : d
  if (!(k in val)) order[++n] = k
  val[k] = v
}
END { for (i = 1; i <= n; i++) print order[i] "=" val[order[i]] }
`;

function installScript(project: string, chart: string, release: string): string {
	return `#!/usr/bin/env bash
# Install ${project} on Kubernetes. Generated by better-openclaw.
# Needs kubectl and Helm 3.14+, pointed at the cluster you want (KUBECONFIG).
# Run it again after changing ../.env: pods that read the changed values restart,
# and one-shot setup Jobs run again first.
set -euo pipefail
cd "$(dirname "$0")"
NAMESPACE="\${NAMESPACE:-${chart}}"
RELEASE="\${RELEASE:-${release}}"
ENV_SECRET="\${ENV_SECRET:-${DEFAULT_SECRET}}"
[ -f ../.env ] || { echo "../.env not found"; exit 1; }
helm_version="$(helm version --template '{{.Version}}' 2>/dev/null || true)"
case "$helm_version" in
  v3.1[4-9].*|v3.[2-9][0-9].*|v[4-9].*) ;;
  *) echo "Needs Helm 3.14 or later (found \${helm_version:-none})."; exit 1 ;;
esac
[ "\${#RELEASE}" -le ${MAX_RELEASE} ] || { echo "RELEASE is \${#RELEASE} characters; Helm allows ${MAX_RELEASE}."; exit 1; }
[[ "$RELEASE" =~ ^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$ ]] || { echo "RELEASE may use lowercase letters, digits, - and . (Helm's rule): $RELEASE"; exit 1; }
for arg in "$@"; do
  case "$arg" in
    *envSecret=*) echo "Use ENV_SECRET=<name> ./install.sh instead of --set envSecret: the Secret is created under that name."; exit 1 ;;
  esac
done

# The decoded .env only ever exists in a private temporary file.
umask 077
envfile="$(mktemp)"
trap 'rm -f "$envfile"' EXIT
awk '${DECODE_ENV.replace(/'/g, `'\\''`)}' ../.env env-defaults > "$envfile"
if command -v sha256sum > /dev/null; then sum="$(sha256sum "$envfile")"; else sum="$(shasum -a 256 "$envfile")"; fi

kubectl create namespace "$NAMESPACE" --dry-run=client -o yaml | kubectl apply -f -
# The .env becomes the Secret every service reads its settings from.
kubectl -n "$NAMESPACE" create secret generic "$ENV_SECRET" --from-env-file="$envfile" \\
  --dry-run=client -o yaml | kubectl apply -f -

# --reset-then-reuse-values keeps earlier --set overrides (an image for a
# source-built service, a storage class) while taking the chart's new defaults.
helm upgrade --install "$RELEASE" ./${chart} -n "$NAMESPACE" --reset-then-reuse-values \\
  --set-string envSecret="$ENV_SECRET" --set-string envChecksum="\${sum:0:16}" "$@"
echo "Installed. Watch it start: kubectl -n $NAMESPACE get pods -w"
`;
}

function readme(
	project: string,
	chart: string,
	release: string,
	skipped: KubernetesTargetResult["skipped"],
	warnings: string[],
	hasDomain: boolean,
	privateRoutes: string[],
	needsImage: string[],
): string {
	return [
		`# ${project} on Kubernetes`,
		"",
		`A Helm chart (\`${chart}/\`) generated from this stack's Compose files. Settings and secrets stay in \`../.env\`; \`install.sh\` turns it into a Secret.`,
		"",
		"## Install",
		"",
		"Needs `kubectl` and Helm 3.14 or later, pointed at your cluster.",
		"",
		"```bash",
		"./install.sh                       # namespace and release named after the project",
		"NAMESPACE=agents ./install.sh      # another namespace",
		"ENV_SECRET=my-env ./install.sh     # another name for the env Secret",
		"./install.sh --set storage.className=fast-ssd",
		"```",
		"",
		`The release is \`${release}\` unless you set \`RELEASE\` (53 characters at most). Install one stack per namespace: services reach each other by their Compose names (\`postgresql\`, \`redis\`).`,
		"",
		"## Changing settings",
		"",
		"Edit `../.env` and run `./install.sh` again; `--set` options from earlier runs are kept. `.env` is decoded as Compose decodes it (quotes, `${VAR:-default}`), and an emptied value falls back to its Compose default. Pods restart with the new values, and one-shot setup Jobs (database users, migrations) run again before the services that wait for them start.",
		"",
		"Generated config files are copied into the volumes once. On a later chart version, a file the app hasn't changed is replaced; one it has changed is kept, with the chart's version saved next to it as `<file>.chart-new`.",
		"",
		"## Public access",
		"",
		hasDomain
			? "Routes are Gateway API `HTTPRoute`s: the agent on the domain, each web service on its own subdomain. Set `gateway.parentRefs` in `values.yaml` to your cluster's Gateway, and point DNS at it."
			: "Routes are off because the stack has no domain. To publish, set `gateway.enabled=true`, `gateway.domain` and `gateway.parentRefs` (your cluster's Gateway). Until then: `kubectl port-forward`.",
		...(privateRoutes.length
			? [
					"",
					`No route for ${privateRoutes.map((r) => `\`${r}\``).join(", ")}: Compose keeps ${privateRoutes.length > 1 ? "them" : "it"} on loopback because ${privateRoutes.length > 1 ? "they answer" : "it answers"} anyone who can reach ${privateRoutes.length > 1 ? "them" : "it"}. To publish one anyway, put authentication in front and set \`routes.<name>=true\`.`,
				]
			: []),
		"",
		...(needsImage.length
			? [
					"## Built from source",
					"",
					`${needsImage.map((n) => `\`${n}\``).join(", ")} ${needsImage.length > 1 ? "are" : "is"} built from source in Compose, and a cluster can't build. ${needsImage.length > 1 ? "They are" : "It is"} in the chart but off until you push an image and name it:`,
					"",
					"```bash",
					...needsImage.map(
						(n) =>
							`docker build -t registry.example.com/${n}:1 <its build context> && docker push registry.example.com/${n}:1\n./install.sh --set images.${n}=registry.example.com/${n}:1`,
					),
					"```",
					"",
					"Services that wait for it stay pending until it runs.",
					"",
				]
			: []),
		"## Not carried over",
		"",
		...(skipped.length
			? skipped.map((s) => `- **${s.service}**: ${s.reason}`)
			: ["Nothing: every service is in the chart."]),
		...(warnings.length ? ["", "## Notes", "", ...warnings.map((w) => `- ${w}`)] : []),
		"",
	].join("\n");
}
