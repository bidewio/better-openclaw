import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { getServiceById } from "../../services/registry.js";
import {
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
	const listed = (env.get("COMPOSE_FILE") ?? "").split(":").filter(Boolean);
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
	return { services, namedVolumes };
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

export function generateKubernetesTarget(
	files: Record<string, string>,
	opts: KubernetesOptions,
): KubernetesTargetResult {
	const env = parseDotenv(files[".env"] ?? "");
	const { services, namedVolumes } = loadServices(files, env);
	const activeProfiles = new Set((env.get("COMPOSE_PROFILES") ?? "").split(",").filter(Boolean));
	const chart = k8sName(opts.projectName);
	const root = `kubernetes/${chart}`;
	const out: Record<string, string> = {};
	const skipped: KubernetesTargetResult["skipped"] = [];
	const warnings: string[] = [];
	const images: Record<string, string> = {};
	const profiles: Record<string, boolean> = {};
	const chartFiles = new Set<string>();
	const included = new Map<string, ComposeService>();
	const ownershipCaps: string[] = [];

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
		if (!image) {
			skipped.push({
				service: name,
				reason: "built from source: push an image and set it in values.yaml",
			});
			continue;
		}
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
					if (env.get(v)) {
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
		const owner = ownerFromUser?.[1]
			? `${ownerFromUser[1]}:${ownerFromUser[2] ?? ownerFromUser[1]}`
			: puid && /^\d+$/.test(puid)
				? `${puid}:${pgid && /^\d+$/.test(pgid) ? pgid : puid}`
				: undefined;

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
					if (volumeUsers.get(m.volume)?.[0] === name) docs.push(pvc(t, claim, labels));
					warnings.push(
						`${m.volume}: shared by ${volumeUsers.get(m.volume)?.join(", ")}; needs ReadWriteMany storage if the pods land on different nodes`,
					);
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
				docs.push(configMap(t, cm, labels, m.seed));
				volumes.push({ name: `${vol}-seed`, configMap: { name: cm } });
				const copy = m.seed
					.map((f) => {
						const rel = f.slice(m.path.length + 1);
						return `[ -e "/target/${rel}" ] || { mkdir -p "$(dirname "/target/${rel}")" && cp "/seed/${seedKey(f)}" "/target/${rel}" && seeded=1; }`;
					})
					.join("\n");
				initContainers.push({
					name: `seed-${vol}`,
					image: BUSYBOX,
					// Seeded files go to the app's own user when it's known (user: or PUID/PGID);
					// otherwise they're opened up so any user can write them.
					command: [
						"sh",
						"-c",
						`set -e\nseeded=0\n${copy}\n[ "$seeded" = 0 ] || ${owner ? `chown -R ${owner} /target` : "chmod -R a+rwX /target"}`,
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
		const podSpec = {
			...(isJob ? { restartPolicy: "OnFailure" } : {}),
			enableServiceLinks: false,
			...(initContainers.length ? { initContainers } : {}),
			containers: [container],
			...(volumes.length ? { volumes } : {}),
		};
		const meta = { name: id, labels };
		if (isJob) {
			docs.unshift({
				apiVersion: "batch/v1",
				kind: "Job",
				metadata: meta,
				spec: { backoffLimit: 6, template: { metadata: { labels: selector }, spec: podSpec } },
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
					template: { metadata: { labels: selector }, spec: podSpec },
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
					template: { metadata: { labels: selector }, spec: podSpec },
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
			const host =
				name === opts.agentService
					? "{{ .Values.gateway.domain }}"
					: `${id}.{{ .Values.gateway.domain }}`;
			route = `---\n{{- if .Values.gateway.enabled }}\n${t.render({
				apiVersion: "gateway.networking.k8s.io/v1",
				kind: "HTTPRoute",
				metadata: meta,
				spec: {
					parentRefs: t.expr("\n    {{- toYaml .Values.gateway.parentRefs | nindent 4 }}"),
					hostnames: [t.expr(`${JSON.stringify(host)}`)],
					rules: [{ backendRefs: [{ name: id, port: exposed }] }],
				},
			})}{{- end }}\n`;
		}

		let body = docs.map((d) => t.render(d)).join("---\n") + route;
		const profile = svc.profiles?.[0];
		if (profile) {
			profiles[profile] = activeProfiles.has(profile);
			body = `{{- if (index .Values.profiles ${JSON.stringify(profile)}) }}\n${body}{{- end }}\n`;
		}
		out[`${root}/templates/${id}.yaml`] = body;
	}

	if (ownershipCaps.length) {
		warnings.push(
			`${ownershipCaps.join(", ")}: CHOWN, DAC_OVERRIDE, FOWNER, SETGID and SETUID added back to the dropped capabilities, so the entrypoint can take ownership of its volume`,
		);
	}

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
				images,
				storage: { className: "", size: "10Gi" },
				gateway: {
					enabled: !!opts.domain,
					domain: opts.domain ?? "example.com",
					parentRefs: [{ name: "gateway", namespace: "gateway-system" }],
				},
				profiles,
			},
			{ lineWidth: 0 },
		),
	].join("\n");
	out["kubernetes/install.sh"] = installScript(opts.projectName, chart);
	out["kubernetes/README.md"] = readme(opts.projectName, chart, skipped, warnings, !!opts.domain);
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

function claimSpec(t: Templater) {
	return {
		accessModes: ["ReadWriteOnce"],
		storageClassName: t.expr("{{ .Values.storage.className | default nil | toJson }}"),
		resources: { requests: { storage: t.expr("{{ .Values.storage.size | quote }}") } },
	};
}

function pvc(t: Templater, name: string, labels: Record<string, string>) {
	return {
		apiVersion: "v1",
		kind: "PersistentVolumeClaim",
		metadata: { name, labels },
		spec: claimSpec(t),
	};
}

function claimTemplate(t: Templater, name: string) {
	return { metadata: { name }, spec: claimSpec(t) };
}

function installScript(project: string, chart: string): string {
	return `#!/usr/bin/env bash
# Install ${project} on Kubernetes. Generated by better-openclaw.
# Needs kubectl and helm, pointed at the cluster you want (KUBECONFIG).
set -euo pipefail
cd "$(dirname "$0")"
NAMESPACE="\${NAMESPACE:-${chart}}"
RELEASE="\${RELEASE:-${chart}}"
[ -f ../.env ] || { echo "../.env not found"; exit 1; }

kubectl create namespace "$NAMESPACE" --dry-run=client -o yaml | kubectl apply -f -
# The .env becomes the Secret every service reads its settings from.
grep -E '^[A-Za-z_][A-Za-z0-9_]*=' ../.env > .env.secret
kubectl -n "$NAMESPACE" create secret generic ${DEFAULT_SECRET} --from-env-file=.env.secret \\
  --dry-run=client -o yaml | kubectl apply -f -
rm -f .env.secret

helm upgrade --install "$RELEASE" ./${chart} -n "$NAMESPACE" "$@"
echo "Installed. Watch it start: kubectl -n $NAMESPACE get pods -w"
`;
}

function readme(
	project: string,
	chart: string,
	skipped: KubernetesTargetResult["skipped"],
	warnings: string[],
	hasDomain: boolean,
): string {
	return [
		`# ${project} on Kubernetes`,
		"",
		`A Helm chart (\`${chart}/\`) generated from this stack's Compose files. Settings and secrets stay in \`../.env\`; \`install.sh\` turns it into a Secret.`,
		"",
		"## Install",
		"",
		"```bash",
		"./install.sh                       # namespace and release named after the project",
		"NAMESPACE=agents ./install.sh      # another namespace",
		"./install.sh --set storage.className=fast-ssd",
		"```",
		"",
		"Install one stack per namespace: services reach each other by their Compose names (`postgresql`, `redis`).",
		"",
		"Changed `.env`? Run `./install.sh` again, then restart the pods that read the value: `kubectl -n <namespace> rollout restart deploy,statefulset`.",
		"",
		"## Public access",
		"",
		hasDomain
			? "Routes are Gateway API `HTTPRoute`s: the agent on the domain, each web service on its own subdomain. Set `gateway.parentRefs` in `values.yaml` to your cluster's Gateway, and point DNS at it."
			: "Routes are off because the stack has no domain. To publish, set `gateway.enabled=true`, `gateway.domain` and `gateway.parentRefs` (your cluster's Gateway). Until then: `kubectl port-forward`.",
		"",
		"## Not carried over",
		"",
		...(skipped.length
			? skipped.map((s) => `- **${s.service}**: ${s.reason}`)
			: ["Nothing: every service is in the chart."]),
		...(warnings.length ? ["", "## Notes", "", ...warnings.map((w) => `- ${w}`)] : []),
		"",
	].join("\n");
}
