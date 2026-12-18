import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAllDocuments } from "yaml";
import { generate } from "../../generate.js";
import { normalizeForHash } from "../../integrity/lockfile.js";
import { getAllPresets } from "../../presets/registry.js";
import type { GenerationInput } from "../../types.js";
import { DECODE_ENV, generateKubernetesTarget, k8sName, releaseName, SEED_FN } from "./index.js";
import {
	defaultKey,
	expandStatic,
	parseDotenv,
	shellSplit,
	toQuantity,
	toRuntime,
} from "./interpolate.js";

/**
 * A stand-in for `helm template` that understands exactly the actions the
 * generator writes, so the chart can be parsed and checked without Helm.
 * The real install runs in .github/workflows/kubernetes-boot.yml.
 */
function renderChart(
	files: Record<string, string>,
	chart: string,
	values: Record<string, unknown>,
) {
	const root = `kubernetes/${chart}`;
	const docs: Record<string, unknown>[] = [];
	const lookup = (path: string): unknown =>
		path
			.replace(/^\.Values\./, "")
			.split(".")
			.reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], values);
	for (const [path, text] of Object.entries(files)) {
		if (!path.startsWith(`${root}/templates/`)) continue;
		let src = text;
		const held: string[] = [];
		// Conditionals: {{- if X }} … {{- end }}, innermost first.
		const innermost = /\{\{- if (.+?) \}\}\n((?:(?!\{\{- if )[\s\S])*?)\{\{- end \}\}\n?/;
		while (innermost.test(src)) {
			src = src.replace(innermost, (_m, cond: string, body: string) => {
				const prof = cond.match(/^\(index \.Values\.profiles "([^"]+)"\)$/);
				const route = cond.match(
					/^and \.Values\.gateway\.enabled \(index \.Values\.routes "([^"]+)"\)$/,
				);
				const on = prof
					? (values.profiles as Record<string, boolean>)[prof[1] ?? ""]
					: route
						? lookup(".Values.gateway.enabled") &&
							(values.routes as Record<string, boolean>)[route[1] ?? ""]
						: lookup(cond);
				return on ? body : "";
			});
		}
		src = src
			.replace(/\{\{ "\{\{" \}\}/g, "\uE001")
			.replace(
				/\{\{ printf "%s-%s" "([^"]+)" \(print "([^"]+)" \(index \.Values\.images "([^"]+)"\) \.Values\.envSecret \.Values\.envChecksum \| sha256sum \| trunc 8\) \}\}/g,
				(_m, base: string, spec: string, svc: string) =>
					`${base}-${createHash("sha256")
						.update(
							spec +
								(values.images as Record<string, string>)[svc] +
								String(values.envSecret) +
								String(values.envChecksum),
						)
						.digest("hex")
						.slice(0, 8)}`,
			)
			.replace(/\{\{ printf "%s-jobs" \.Release\.Name \}\}/g, "demo-jobs")
			.replace(
				/\{\{ if eq \(\.Values\.storage\.sharedAccessMode \| default "ReadWriteOnce"\) "ReadWriteOnce" \}\}(.*?)\{\{ else \}\}\{\}\{\{ end \}\}/g,
				(_m, rwo: string) =>
					(values.storage as { sharedAccessMode: string }).sharedAccessMode === "ReadWriteOnce"
						? rwo
						: "{}",
			)
			.replace(/\{\{ \.Values\.envChecksum \| quote \}\}/g, JSON.stringify(values.envChecksum))
			.replace(
				/\{\{ print (\(\.Files\.Get "[^"]+"\) ?)+ \| sha256sum \| trunc 16 \| quote \}\}/g,
				'"files-checksum"',
			)
			.replace(
				/\{\{ \.Values\.storage\.sharedAccessMode \| default "ReadWriteOnce" \}\}/g,
				String((values.storage as { sharedAccessMode: string }).sharedAccessMode),
			)
			.replace(/\{\{ \.Release\.Name \}\}/g, "demo")
			.replace(/\{\{ \.Release\.Service \}\}/g, "Helm")
			.replace(/\{\{ \.Values\.envSecret \}\}/g, String(values.envSecret))
			.replace(
				/\{\{ \.Values\.gateway\.domain \}\}/g,
				String((values.gateway as { domain: string }).domain),
			)
			.replace(/\{\{ index \.Values\.images "([^"]+)" \| quote \}\}/g, (_m, k: string) =>
				JSON.stringify((values.images as Record<string, string>)[k]),
			)
			// File contents aren't templates (a dashboard's `{{job}}` legend stays as is):
			// held back until the leftover-action check has run.
			.replace(/\{\{ \.Files\.Get "([^"]+)" \| toJson \}\}/g, (_m, p: string) => {
				held.push(JSON.stringify(files[`${root}/${p}`] ?? ""));
				return `\uE002${held.length - 1}\uE002`;
			})
			.replace(/\{\{ \.Values\.storage\.className \| default nil \| toJson \}\}/g, "null")
			.replace(/\{\{ \.Values\.storage\.size \| quote \}\}/g, '"10Gi"')
			.replace(
				/\n\s*\{\{- toYaml \.Values\.gateway\.parentRefs \| nindent 4 \}\}/g,
				"\n    - name: gateway",
			);
		expect(src, `${path} has an action the stand-in doesn't know`).not.toMatch(/\{\{/);
		src = src
			.replace(/\uE001/g, "{{")
			.replace(/\uE002(\d+)\uE002/g, (_m, i: string) => held[Number(i)] ?? "");
		for (const doc of parseAllDocuments(src)) {
			expect(doc.errors, path).toEqual([]);
			const value = doc.toJS() as Record<string, unknown> | null;
			if (value) docs.push(value);
		}
	}
	return docs;
}

const base: Partial<GenerationInput> = {
	projectName: "demo",
	aiProviders: [],
	proxy: "caddy",
	domain: "example.com",
	deployTarget: "kubernetes",
	hardened: true,
	monitoring: true,
	generateSecrets: true,
	openclawVersion: "latest",
};

function chartFor(presetId: string, extra: Partial<GenerationInput> = {}) {
	const p = getAllPresets().find((x) => x.id === presetId);
	if (!p) throw new Error(presetId);
	const result = generate({
		...base,
		services: p.services,
		skillPacks: p.skillPacks ?? [],
		...extra,
	} as GenerationInput);
	const values = parseAllDocuments(
		result.files["kubernetes/demo/values.yaml"] ?? "",
	)[0]?.toJS() as Record<string, unknown>;
	return { files: result.files, values, docs: renderChart(result.files, "demo", values) };
}

describe("compose interpolation for Kubernetes", () => {
	const env = parseDotenv("A=1\nEMPTY=\nSECRET=s3cr3t\n");

	it("expands statically like compose", () => {
		expect(expandStatic("${A}-${EMPTY:-x}-${MISSING:-y}-${MISSING}-$$", env)).toBe("1-x-y--$");
	});

	it("reads references without a usable default from the Secret at runtime", () => {
		expect(toRuntime("${SECRET}", env, "R_")).toEqual({ kind: "secret", key: "SECRET" });
		expect(toRuntime("${LATER}", env, "R_")).toEqual({ kind: "secret", key: "LATER" });
		expect(toRuntime("${EMPTY:-x}", env, "R_")).toEqual({
			kind: "secret",
			key: defaultKey("EMPTY", ":-", "x"),
		});
		// A default that references another variable is resolved now.
		expect(toRuntime("${EMPTY:-${SECRET}}", env, "R_").kind).not.toBe("secret");
		expect(toRuntime("postgres://u:${SECRET}@db/x", env, "R_")).toEqual({
			kind: "composite",
			value: "postgres://u:$(R_SECRET)@db/x",
			refs: ["SECRET"],
		});
		expect(toRuntime("plain $$HOME", env, "R_")).toEqual({ kind: "literal", value: "plain $HOME" });
	});

	it("splits string commands into words and converts sizes", () => {
		expect(shellSplit(`server /data --console-address ":9001" 'a b'`)).toEqual([
			"server",
			"/data",
			"--console-address",
			":9001",
			"a b",
		]);
		expect(toQuantity("512m")).toBe("512Mi");
		expect(toQuantity("4g")).toBe("4Gi");
		expect(k8sName("My_Stack 2")).toBe("my-stack-2");
	});
});

describe("Kubernetes target", () => {
	it("translates a preset into valid manifests with no secret values", () => {
		const { files, docs } = chartFor("researcher");
		const kinds = docs.map((d) => `${d.kind}/${(d.metadata as { name: string }).name}`);
		expect(kinds).toContain("Deployment/openclaw-gateway");
		expect(kinds).toContain("StatefulSet/postgresql");
		expect(kinds).toContain("Service/postgresql");
		expect(kinds).toContain("HTTPRoute/openclaw-gateway");
		expect(kinds.some((k) => k.startsWith("Deployment/caddy"))).toBe(false);

		const env = parseDotenv(files[".env"] ?? "");
		const password = env.get("POSTGRES_PASSWORD") ?? "";
		expect(password.length).toBeGreaterThan(8);
		const chartText = Object.entries(files)
			.filter(([p]) => p.startsWith("kubernetes/"))
			.map(([, c]) => c)
			.join("\n");
		expect(chartText).not.toContain(password);

		const pg = docs.find(
			(d) => d.kind === "StatefulSet" && (d.metadata as { name: string }).name === "postgresql",
		) as {
			spec: {
				template: { spec: { containers: { env: { name: string; valueFrom?: unknown }[] }[] } };
			};
		};
		const pw = pg.spec.template.spec.containers[0]?.env.find((e) => e.name === "POSTGRES_PASSWORD");
		expect(pw?.valueFrom).toEqual({
			secretKeyRef: { name: "stack-env", key: "POSTGRES_PASSWORD", optional: true },
		});
	});

	it("seeds the agent's config and workspace from the generated files", () => {
		const { docs, files } = chartFor("researcher");
		const gw = docs.find(
			(d) =>
				d.kind === "Deployment" && (d.metadata as { name: string }).name === "openclaw-gateway",
		) as {
			spec: { template: { spec: { initContainers: { name: string; command: string[] }[] } } };
		};
		const seeds = gw.spec.template.spec.initContainers.filter((c) => c.name.startsWith("seed-"));
		expect(seeds.length).toBe(2);
		expect(seeds.map((s) => s.command[2]).join("\n")).toContain('"skills/deep-research/SKILL.md"');
		// Handed to the gateway's own user (`user: 1000:1000`), not opened to everyone:
		// OpenClaw refuses a config directory others can write.
		for (const s of seeds) {
			expect(s.command[2]).toContain("chown -R 1000:1000 /target");
			expect(s.command[2]).not.toContain("a+rwX");
		}
		expect(files["kubernetes/demo/files/openclaw/workspace/skills/deep-research/SKILL.md"]).toBe(
			files["openclaw/workspace/skills/deep-research/SKILL.md"],
		);
	});

	it("waits for healthy dependencies and carries hardening and limits", () => {
		const { docs } = chartFor("researcher");
		const gw = docs.find(
			(d) =>
				(d.metadata as { name: string }).name === "openclaw-gateway" && d.kind === "Deployment",
		) as {
			spec: {
				template: {
					spec: {
						initContainers: { name: string }[];
						containers: { securityContext: unknown; resources: { limits: { memory: string } } }[];
					};
				};
			};
		};
		const names = gw.spec.template.spec.initContainers.map((c) => c.name);
		expect(names).toContain("wait-postgresql");
		expect(gw.spec.template.spec.containers[0]?.resources.limits.memory).toBe("4Gi");
		expect(gw.spec.template.spec.containers[0]?.securityContext).toMatchObject({
			allowPrivilegeEscalation: false,
		});
	});

	it("gives root entrypoints with volumes what they need to take ownership", () => {
		const { docs } = chartFor("researcher");
		const pg = docs.find(
			(d) => d.kind === "StatefulSet" && (d.metadata as { name: string }).name === "postgresql",
		) as {
			spec: {
				template: {
					spec: {
						containers: { securityContext: { capabilities: { drop: string[]; add: string[] } } }[];
					};
				};
			};
		};
		const caps = pg.spec.template.spec.containers[0]?.securityContext.capabilities;
		expect(caps?.drop).toEqual(["ALL"]);
		expect(caps?.add).toEqual(["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"]);
	});

	it("lists what it couldn't carry over", () => {
		const { files } = chartFor("researcher");
		const readme = files["kubernetes/README.md"] ?? "";
		expect(readme).toContain("**caddy**: reverse proxy");
		expect(readme).toContain("**openclaw-cli**");
	});

	it("turns routes off when the stack has no domain", () => {
		const { values, docs } = chartFor("minimal", { domain: undefined, proxy: "none" });
		expect((values.gateway as { enabled: boolean }).enabled).toBe(false);
		expect(docs.some((d) => d.kind === "HTTPRoute")).toBe(false);
	});

	// One test per preset, each with its own time budget.
	it.each(getAllPresets().map((p) => p.id))("renders the %s preset", (id) => {
		const { docs } = chartFor(id);
		expect(docs.length, id).toBeGreaterThan(0);
		for (const d of docs) {
			const name = (d.metadata as { name: string }).name;
			expect(name, `${id}: ${name}`).toMatch(/^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$/);
		}
	});

	it("is deterministic and writes nothing for other targets", () => {
		const a = chartFor("researcher").files;
		const b = chartFor("researcher").files;
		// Timestamps aside (the lockfile ignores them too), the chart is identical.
		const chart = (f: Record<string, string>) =>
			Object.fromEntries(
				Object.entries(f)
					.filter(([p]) => p.startsWith("kubernetes/"))
					.map(([p, c]) => [p, normalizeForHash(p, c)]),
			);
		expect(chart(a)).toEqual(chart(b));
		const local = chartFor("researcher", { deployTarget: "local" }).files;
		expect(Object.keys(local).some((p) => p.startsWith("kubernetes/"))).toBe(false);
	});

	it("skips services that need the Docker socket", () => {
		const r = generateKubernetesTarget(
			{
				".env": "",
				"docker-compose.yml":
					"services:\n  portainer:\n    image: portainer/portainer-ce:2.0.0\n    volumes:\n      - /var/run/docker.sock:/var/run/docker.sock\n",
			},
			{ projectName: "x", agentService: "openclaw-gateway", coreVersion: "0.0.0" },
		);
		expect(r.skipped).toEqual([
			{ service: "portainer", reason: expect.stringContaining("Docker socket") },
		]);
	});
});

describe("Kubernetes target after review", () => {
	it("decodes .env in install.sh exactly as the generator does", () => {
		const dotenv = [
			"PLAIN=abc",
			"EMPTY=",
			`QUOTED_JSON="{\\"k\\":\\"v\\"}"`,
			"SINGLE='a ${PLAIN} b'",
			"SELF=${SELF:-http://localhost:8000}",
			"REF=x-${PLAIN}-${EMPTY:-dflt}-${UNSET-unset}",
			"",
		].join("\n");
		const dir = mkdtempSync(join(tmpdir(), "boc-env-"));
		writeFileSync(join(dir, ".env"), dotenv);
		writeFileSync(
			join(dir, "env-defaults"),
			"D_EMPTY\tEMPTY\t:-\tfilled\nD_NEW\tNEW\t:-\tfrom-default\nD_PLAIN\tPLAIN\t:-\tnot-used\nD_DASH\tEMPTY\t-\tnot-used\n",
		);
		const out = execFileSync("awk", [DECODE_ENV, join(dir, ".env"), join(dir, "env-defaults")], {
			encoding: "utf-8",
		});
		const fromAwk = new Map(
			out
				.trim()
				.split("\n")
				.map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)] as [string, string]),
		);
		const fromTs = parseDotenv(dotenv);
		for (const k of ["PLAIN", "QUOTED_JSON", "SINGLE", "SELF", "REF"]) {
			expect(fromAwk.get(k), k).toBe(fromTs.get(k));
		}
		expect(fromTs.get("QUOTED_JSON")).toBe('{"k":"v"}');
		expect(fromTs.get("SELF")).toBe("http://localhost:8000");
		expect(fromTs.get("REF")).toBe("x-abc-dflt-unset");
		// Each defaulted reference gets its own key: the variable, or its default.
		expect(fromAwk.get("EMPTY")).toBe("");
		expect(fromAwk.get("D_EMPTY")).toBe("filled");
		expect(fromAwk.get("D_NEW")).toBe("from-default");
		expect(fromAwk.get("D_PLAIN")).toBe("abc");
		// `-` applies only when the variable is unset; EMPTY is set (to "").
		expect(fromAwk.get("D_DASH")).toBe("");
	});

	it("reads each defaulted reference from its own Secret key", () => {
		// So a later .env change still gets the default, and two services may give
		// one variable different defaults.
		const env = parseDotenv("BIND=lan\n");
		expect(toRuntime("${BIND:-lan}", env, "R_")).toEqual({
			kind: "secret",
			key: defaultKey("BIND", ":-", "lan"),
		});
		expect(toRuntime("${BIND:-loopback}", env, "R_")).toEqual({
			kind: "secret",
			key: defaultKey("BIND", ":-", "loopback"),
		});
		expect(toRuntime("${BIND}", env, "R_")).toEqual({ kind: "secret", key: "BIND" });
		const mixed = toRuntime("http://${HOST:-localhost}:${PORT}", parseDotenv("PORT=1\n"), "R_");
		expect(mixed.kind).toBe("composite");
		const { files } = chartFor("minimal");
		const key = defaultKey("OPENCLAW_GATEWAY_BIND", ":-", "lan");
		expect(files["kubernetes/env-defaults"]).toContain(`${key}\tOPENCLAW_GATEWAY_BIND\t:-\tlan\n`);
	});

	it("seeds once, takes chart updates the app hasn't touched, and keeps local edits", () => {
		const dir = mkdtempSync(join(tmpdir(), "boc-seed-"));
		// The function writes under /target; point it at the temp dir instead.
		const fn = SEED_FN.replaceAll("/target/", `${dir}/t/`);
		const seed = (chartText: string) => {
			writeFileSync(join(dir, "src"), chartText);
			return execFileSync(
				"sh",
				["-c", `set -e\nseeded=0\n${fn}\nseed "${dir}/src" "conf/app.json"`],
				{
					encoding: "utf-8",
				},
			);
		};
		const read = (p: string) => execFileSync("cat", [join(dir, "t", p)], { encoding: "utf-8" });
		seed("v1");
		expect(read("conf/app.json")).toBe("v1");
		expect(seed("v2")).toContain("updated conf/app.json");
		expect(read("conf/app.json")).toBe("v2");
		writeFileSync(join(dir, "t/conf/app.json"), "edited by the app");
		expect(seed("v3")).toContain("kept local changes");
		expect(read("conf/app.json")).toBe("edited by the app");
		expect(read("conf/app.json.chart-new")).toBe("v3");
		// Same chart version again: nothing to say.
		expect(seed("v3")).toBe("");
	});

	it("names one-shot Jobs by what they run and makes dependents wait for completion", () => {
		const result = generate({
			...base,
			services: ["n8n", "postgresql"],
			skillPacks: [],
		} as GenerationInput);
		const values = parseAllDocuments(
			result.files["kubernetes/demo/values.yaml"] ?? "",
		)[0]?.toJS() as Record<string, unknown>;
		const docs = renderChart(result.files, "demo", values);
		const job = docs.find((d) => d.kind === "Job") as { metadata: { name: string } } | undefined;
		expect(job?.metadata.name).toMatch(/^postgres-setup-[0-9a-f]{8}$/);
		const n8n = docs.find(
			(d) => d.kind !== "Service" && (d.metadata as { name: string }).name === "n8n",
		) as {
			spec: {
				template: {
					spec: {
						serviceAccountName?: string;
						initContainers: { name: string; image: string; args?: string[] }[];
					};
				};
			};
		};
		const wait = n8n.spec.template.spec.initContainers.find((c) => c.image.includes("kubectl"));
		expect(wait?.args).toContain(`job/${job?.metadata.name}`);
		expect(n8n.spec.template.spec.serviceAccountName).toBe("demo-jobs");
		expect(Object.keys(result.files)).toContain("kubernetes/demo/templates/job-waiter-rbac.yaml");
		// A new .env checksum gives the Job a new name, so it runs again.
		const again = renderChart(result.files, "demo", { ...values, envChecksum: "changed" });
		const job2 = again.find((d) => d.kind === "Job") as { metadata: { name: string } };
		expect(job2.metadata.name).not.toBe(job?.metadata.name);
	});

	it("keeps loopback-only APIs off public routes unless asked", () => {
		const { values, docs } = chartFor("minimal", {
			services: ["ollama"],
			proxy: "none",
		} as Partial<GenerationInput>);
		expect((values.routes as Record<string, boolean>).ollama).toBe(false);
		expect((values.routes as Record<string, boolean>)["openclaw-gateway"]).toBe(true);
		expect(
			docs.some(
				(d) => d.kind === "HTTPRoute" && (d.metadata as { name: string }).name === "ollama",
			),
		).toBe(false);
	});

	it("keeps pods that share a volume on one node", () => {
		const { docs } = chartFor("minimal", { services: ["ffmpeg"] } as Partial<GenerationInput>);
		const sharing = docs.filter(
			(d) =>
				(d.spec as { template?: { metadata?: { labels?: Record<string, string> } } })?.template
					?.metadata?.labels?.["shares.boc.sh/ffmpeg-shared"] === "true",
		);
		expect(sharing.length).toBe(2);
		for (const d of sharing) {
			expect(JSON.stringify(d)).toContain('"topologyKey":"kubernetes.io/hostname"');
		}
		// With ReadWriteMany storage they may spread.
		const { files, values } = chartFor("minimal", {
			services: ["ffmpeg"],
		} as Partial<GenerationInput>);
		const rwx = renderChart(files, "demo", {
			...values,
			storage: { ...(values.storage as object), sharedAccessMode: "ReadWriteMany" },
		});
		expect(JSON.stringify(rwx)).not.toContain("podAffinity");
		expect(JSON.stringify(rwx)).toContain('"ReadWriteMany"');
	});

	it("keeps source-built services in the chart, off until values names a pushed image", () => {
		const files = {
			".env": "",
			"docker-compose.yml":
				"services:\n  app:\n    image: busybox:1.37.0\n  custom:\n    build: ./custom\n",
		};
		const r = generateKubernetesTarget(files, {
			projectName: "x",
			agentService: "app",
			coreVersion: "0",
		});
		expect(r.skipped).toEqual([]);
		const values = parseAllDocuments(r.files["kubernetes/x/values.yaml"] ?? "")[0]?.toJS() as {
			images: Record<string, string>;
		};
		expect(values.images.custom).toBe("");
		expect(r.files["kubernetes/x/templates/custom.yaml"]).toMatch(
			/^\{\{- if \(index \.Values\.images "custom"\) \}\}/,
		);
		expect(r.files["kubernetes/README.md"]).toContain("images.custom");
	});

	it("routes the gateway even when Compose keeps only the proxy's ports", () => {
		const { docs } = chartFor("minimal", { proxyOnlyPorts: true } as Partial<GenerationInput>);
		expect(
			docs.some(
				(d) =>
					d.kind === "HTTPRoute" && (d.metadata as { name: string }).name === "openclaw-gateway",
			),
		).toBe(true);
	});

	it("refuses a direct OpenClaw install and a COMPOSE_FILE it can't load", () => {
		expect(() =>
			chartFor("minimal", { openclawInstallMethod: "direct" } as Partial<GenerationInput>),
		).toThrow(/docker install method/);
		expect(() =>
			chartFor("minimal", { deploymentType: "bare-metal" } as Partial<GenerationInput>),
		).toThrow(/bare-metal/);
		const files = {
			".env": "COMPOSE_FILE=docker-compose.yml;docker-compose.ai.yml\n",
			"docker-compose.yml": "services:\n  a:\n    image: busybox:1.37.0\n",
		};
		expect(() =>
			generateKubernetesTarget(files, { projectName: "x", agentService: "a", coreVersion: "0" }),
		).toThrow(/docker-compose\.ai\.yml/);
		const ok = generateKubernetesTarget(
			{ ...files, "docker-compose.ai.yml": "services:\n  b:\n    image: busybox:1.37.0\n" },
			{ projectName: "x", agentService: "a", coreVersion: "0" },
		);
		expect(Object.keys(ok.files)).toContain("kubernetes/x/templates/b.yaml");
	});

	it("keeps release names within Helm's limit", () => {
		expect(releaseName("short")).toBe("short");
		const long = "a".repeat(60);
		expect(releaseName(long).length).toBeLessThanOrEqual(53);
		expect(releaseName(long)).toBe(releaseName(long));
	});
});

describe("install.sh checks", () => {
	const script = () => chartFor("minimal").files["kubernetes/install.sh"] ?? "";
	const releaseCheck = (name: string) => {
		const line = script()
			.split("\n")
			.find((l) => l.startsWith('[[ "$RELEASE" =~'));
		const r = spawnSync("bash", ["-c", `RELEASE=${JSON.stringify(name)}\n${line}`], {
			encoding: "utf-8",
		});
		return r.status === 0;
	};

	it("accepts only release names Helm accepts", () => {
		for (const ok of ["demo", "my-stack", "a.b", "x1.y-2"]) expect(releaseCheck(ok), ok).toBe(true);
		for (const bad of ["BAD", "a_b", "-a", "a-", "a..b", "a b"])
			expect(releaseCheck(bad), bad).toBe(false);
	});

	it("keeps earlier overrides and needs a Helm that can", () => {
		expect(script()).toContain("--reset-then-reuse-values");
		const block = script().slice(
			script().indexOf('case "$helm_version"'),
			script().indexOf("esac") + 4,
		);
		const accepts = (v: string) =>
			spawnSync("bash", ["-c", `helm_version=${v}\n${block}`], { encoding: "utf-8" }).status === 0;
		for (const ok of ["v3.14.0", "v3.19.2", "v4.0.1"]) expect(accepts(ok), ok).toBe(true);
		for (const bad of ["v3.13.3", "v3.2.0", "v2.17.0", ""]) expect(accepts(bad), bad).toBe(false);
	});
});
