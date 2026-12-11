import { describe, expect, it } from "vitest";
import { parseAllDocuments } from "yaml";
import { generate } from "../../generate.js";
import { normalizeForHash } from "../../integrity/lockfile.js";
import { getAllPresets } from "../../presets/registry.js";
import type { GenerationInput } from "../../types.js";
import { generateKubernetesTarget, k8sName } from "./index.js";
import { expandStatic, parseDotenv, shellSplit, toQuantity, toRuntime } from "./interpolate.js";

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
		// Conditionals: {{- if X }} … {{- end }}, innermost first.
		const innermost = /\{\{- if (.+?) \}\}\n((?:(?!\{\{- if )[\s\S])*?)\{\{- end \}\}\n?/;
		while (innermost.test(src)) {
			src = src.replace(innermost, (_m, cond: string, body: string) => {
				const prof = cond.match(/^\(index \.Values\.profiles "([^"]+)"\)$/);
				const on = prof
					? (values.profiles as Record<string, boolean>)[prof[1] ?? ""]
					: lookup(cond);
				return on ? body : "";
			});
		}
		src = src
			.replace(/\{\{ "\{\{" \}\}/g, "\uE001")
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
			.replace(/\{\{ \.Files\.Get "([^"]+)" \| toJson \}\}/g, (_m, p: string) =>
				JSON.stringify(files[`${root}/${p}`] ?? ""),
			)
			.replace(/\{\{ \.Values\.storage\.className \| default nil \| toJson \}\}/g, "null")
			.replace(/\{\{ \.Values\.storage\.size \| quote \}\}/g, '"10Gi"')
			.replace(
				/\n\s*\{\{- toYaml \.Values\.gateway\.parentRefs \| nindent 4 \}\}/g,
				"\n    - name: gateway",
			);
		expect(src, `${path} has an action the stand-in doesn't know`).not.toMatch(/\{\{/);
		src = src.replace(/\uE001/g, "{{");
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
		expect(toRuntime("${EMPTY:-x}", env, "R_")).toEqual({ kind: "literal", value: "x" });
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
		expect(seeds.map((s) => s.command[2]).join("\n")).toContain(
			"/target/skills/deep-research/SKILL.md",
		);
		// Handed to the gateway's own user (PUID/PGID), not opened to everyone:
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

	it("renders every preset", () => {
		for (const p of getAllPresets()) {
			const { docs } = chartFor(p.id);
			expect(docs.length, p.id).toBeGreaterThan(0);
			for (const d of docs) {
				const name = (d.metadata as { name: string }).name;
				expect(name, `${p.id}: ${name}`).toMatch(/^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$/);
			}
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
