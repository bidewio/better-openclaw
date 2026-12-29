import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	Agent37Deployer,
	agent37MonthlyUsd,
	agent37ProjectSlug,
	agent37Size,
	publishedPorts,
	uploadCommands,
} from "./agent37.js";
import type { DeployInput } from "./types.js";

const KEY = "sk_live_test";
const COMPOSE = `services:
  web:
    image: nginx
    ports: ["\${WEB_PORT:-8080}:80", "127.0.0.1:9999:9999", "5353:53/udp"]
  db:
    image: postgres
`;

/**
 * Agent37 with its API mocked and its commands real: exec runs `sh -c` in a
 * temporary home, with a stand-in `docker`.
 */
class FakeAgent37 {
	home = mkdtempSync(join(tmpdir(), "a37-"));
	instances: Record<string, unknown>[] = [];
	calls: { method: string; path: string; headers: Record<string, string>; body: any }[] = [];
	composeExit = 0;
	/** Responses to give before the real one, by "METHOD path-suffix". */
	failures: { match: string; status: number; body: unknown }[] = [];
	private publicPorts: { port: number; url: string }[] = [];

	constructor() {
		const bin = join(this.home, "bin");
		mkdirSync(bin);
		writeFileSync(
			join(bin, "docker"),
			`#!/bin/sh\n[ "$1" = compose ] && { pwd > "$HOME/compose.cwd"; echo "$@" > "$HOME/compose.args"; echo "pull failed: no such image" >&2; exit $(cat "$HOME/compose.exit"); }\nexit 0\n`,
		);
		chmodSync(join(bin, "docker"), 0o755);
	}

	project(name: string) {
		return join(this.home, "stacks", name);
	}

	fetch = async (url: string, init: RequestInit = {}) => {
		const method = init.method ?? "GET";
		const body = init.body ? JSON.parse(String(init.body)) : undefined;
		const headers = init.headers as Record<string, string>;
		this.calls.push({ method, path: url, headers, body });
		const failure = this.failures.findIndex((f) => {
			const [m, suffix] = f.match.split(" ") as [string, string];
			return m === method && url.endsWith(suffix);
		});
		if (failure >= 0) {
			const [f] = this.failures.splice(failure, 1);
			return new Response(JSON.stringify(f?.body), { status: f?.status });
		}
		const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
		if (url.startsWith("https://sandbox.agent37.app/")) {
			if (headers["X-Agent37-Key"] !== KEY) return json({ error: "invalid_api_key" }, 401);
			writeFileSync(join(this.home, "compose.exit"), String(this.composeExit));
			const r = spawnSync("sh", ["-c", body.command], {
				encoding: "utf8",
				env: { HOME: this.home, PATH: `${join(this.home, "bin")}:${process.env.PATH}` },
			});
			if (r.error) throw r.error;
			return json(
				body.background
					? { pid: 1 }
					: { exit_code: r.status, stdout: r.stdout, stderr: r.stderr, truncated: false },
			);
		}
		if (headers.Authorization !== `Bearer ${KEY}`) {
			return json({ error: { code: "invalid_api_key", message: "Invalid API key" } }, 401);
		}
		const path = url.replace("https://api.agent37.com/v1", "");
		if (path === "/instances" && method === "GET") return json({ data: this.instances });
		if (path === "/instances") {
			const instance = { ...body, id: `vm${this.instances.length + 1}`, status: "running" };
			this.instances.unshift(instance);
			return json(instance, 201);
		}
		if (path.endsWith("/public-ports") && method === "POST") {
			this.publicPorts.push({ port: body.port, url: `https://open-${body.port}.agent37.app` });
			return json({}, 201);
		}
		if (path.endsWith("/public-ports")) return json({ data: this.publicPorts });
		if (path.endsWith("/signed-url")) {
			return json({
				url: `https://vm1-${body.port}.agent37.app/?a37_token=t`,
				port: body.port,
				expires_at: 123,
			});
		}
		if (path.endsWith("/start")) {
			for (const i of this.instances) i.status = "running";
			return json({});
		}
		return json(this.instances.find((i) => path === `/instances/${i.id}`));
	};
}

const input = (over: Partial<DeployInput> = {}): DeployInput => ({
	target: { instanceUrl: "", apiKey: KEY },
	projectName: "My Stack",
	composeYaml: COMPOSE,
	envContent: "WEB_PORT=8088\nDB_PASSWORD=first\n",
	projectFiles: {
		"docker-compose.yml": COMPOSE,
		"scripts/init db.sh": "echo it's $HOME `id`\n",
		"conf/é.txt": `ünï ✓\n${"x".repeat(200_000)}`,
	},
	acceptCost: true,
	...over,
});

let fake: FakeAgent37;
const deployer = new Agent37Deployer(async () => {});

beforeEach(() => {
	fake = new FakeAgent37();
	vi.stubGlobal("fetch", fake.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("Agent37Deployer", () => {
	it("creates a VM, uploads the project intact and starts it", async () => {
		const result = await deployer.deploy(input());
		expect(result.error).toBeUndefined();
		expect(result.success).toBe(true);
		expect(result.steps.every((s) => s.status === "done")).toBe(true);

		const create = fake.calls.find((c) => c.method === "POST" && c.path.endsWith("/instances"));
		expect(create?.body).toMatchObject({
			template: "agent37-ubuntu",
			type: "vm",
			metadata: { managed_by: "better-openclaw", project: "My Stack" },
		});
		const dir = fake.project("my-stack");
		for (const [path, content] of Object.entries(input().projectFiles ?? {})) {
			expect(readFileSync(join(dir, path), "utf8")).toBe(content);
		}
		expect(readFileSync(join(dir, ".env"), "utf8")).toBe(input().envContent);
		expect(statSync(join(dir, ".env")).mode & 0o777).toBe(0o600);
		expect(statSync(join(dir, "scripts/init db.sh")).mode & 0o777).toBe(0o755);
		expect(readFileSync(join(fake.home, "compose.cwd"), "utf8").trim()).toBe(dir);
	});

	it("never rents a machine before the cost is accepted", async () => {
		const result = await deployer.deploy(input({ acceptCost: false }));
		expect(result.success).toBe(false);
		expect(result.error).toMatch(/paid Agent37 VM \(about \$[\d.]+\/month\)/);
		expect(fake.calls.every((c) => c.method === "GET")).toBe(true);
	});

	it("reuses the project's machine without asking about cost again", async () => {
		await deployer.deploy(input());
		expect(await deployer.plan(input())).toMatchObject({ createsMachine: false, machineId: "vm1" });
		const again = await deployer.deploy(input({ acceptCost: false }));
		expect(again.success).toBe(true);
		expect(fake.instances).toHaveLength(1);
	});

	it("gives two projects with the same first 40 letters their own machines", async () => {
		const name = "a".repeat(40);
		await deployer.deploy(input({ projectName: `${name}-one` }));
		expect((await deployer.plan(input({ projectName: `${name}-two` }))).createsMachine).toBe(true);
	});

	it("refuses a bare-metal stack before renting anything", async () => {
		const projectFiles = { "stack-manifest.json": '{"deploymentType":"bare-metal"}' };
		expect((await deployer.deploy(input({ projectFiles }))).error).toContain("bare-metal");
		expect(fake.instances).toHaveLength(0);
	});

	it("fixes a COMPOSE_FILE written on Windows", async () => {
		const projectFiles = { "tools.yml": "services:\n  t:\n    ports: ['91:1']\n" };
		const envContent = "COMPOSE_FILE=docker-compose.yml;tools.yml\nPASS=a;b\n";
		const result = await deployer.deploy(input({ projectFiles, envContent }));
		expect(result.urls?.map((u) => u.port)).toContain(91);
		expect(readFileSync(join(fake.project("my-stack"), ".env"), "utf8")).toBe(
			"COMPOSE_FILE=docker-compose.yml:tools.yml\nPASS=a;b\n",
		);
	});

	it("links the ports the machine keeps, not the ones just generated", async () => {
		await deployer.deploy(input());
		const result = await deployer.deploy(
			input({ keepRemoteEnv: true, envContent: "WEB_PORT=9090\n" }),
		);
		expect(result.urls?.map((u) => u.port)).toEqual([8088]);
	});

	it("does not lose the new .env when the machine's is empty", async () => {
		await deployer.deploy(input({ envContent: "" }));
		await deployer.deploy(input({ keepRemoteEnv: true, envContent: "NEW_KEY=n\n" }));
		expect(readFileSync(join(fake.project("my-stack"), ".env"), "utf8")).toBe("NEW_KEY=n\n");
	});

	it("leaves machines it did not create alone", async () => {
		fake.instances.push({ id: "mine", status: "running", name: "my-stack", metadata: null });
		expect((await deployer.plan(input())).createsMachine).toBe(true);
	});

	it("starts a stopped machine", async () => {
		await deployer.deploy(input());
		(fake.instances[0] as { status: string }).status = "stopped";
		expect((await deployer.deploy(input())).success).toBe(true);
	});

	it("retries a create with the same idempotency key", async () => {
		fake.failures.push({
			match: "POST /instances",
			status: 503,
			body: { error: { code: "no_capacity", message: "busy" } },
		});
		expect((await deployer.deploy(input())).success).toBe(true);
		const keys = fake.calls
			.filter((c) => c.method === "POST" && c.path.endsWith("/v1/instances"))
			.map((c) => c.headers["Idempotency-Key"]);
		expect(keys).toHaveLength(2);
		expect(new Set(keys).size).toBe(1);
	});

	it("does not retry a billing refusal, and says what to do", async () => {
		fake.failures.push({
			match: "POST /instances",
			status: 403,
			body: { error: { code: "tier_limit", message: "Not on this plan" } },
		});
		const result = await deployer.deploy(input());
		expect(result.error).toContain("one top-up");
		expect(fake.instances).toHaveLength(0);
	});

	it("keeps existing secrets on redeploy, but takes new variables and COMPOSE_*", async () => {
		await deployer.deploy(input({ envContent: "DB_PASSWORD=first=x\nCOMPOSE_PROFILES=a\n" }));
		const envContent = "# new\nDB_PASSWORD=second\nCOMPOSE_PROFILES=b\nNEW_KEY=n\n";
		await deployer.deploy(input({ keepRemoteEnv: true, envContent }));
		const env = join(fake.project("my-stack"), ".env");
		expect(readFileSync(env, "utf8")).toBe(
			"# new\nDB_PASSWORD=first=x\nCOMPOSE_PROFILES=b\nNEW_KEY=n\n",
		);
		expect(statSync(env).mode & 0o777).toBe(0o600);
		expect(existsSync(`${env}.new`)).toBe(false);
	});

	it("reports what Compose said, and that the VM is still billed", async () => {
		fake.composeExit = 1;
		const result = await deployer.deploy(input());
		expect(result.success).toBe(false);
		expect(result.error).toContain("no such image");
		expect(result.error).toContain("still there and billed");
		expect(result.error).not.toContain("first");
	});

	it("gives private links, and opens only the ports asked for", async () => {
		const compose = `${COMPOSE}  api:\n    image: x\n    ports: ["7000:7000"]\n`;
		const result = await deployer.deploy(
			input({ composeYaml: compose, projectFiles: {}, publicPorts: [7000] }),
		);
		expect(result.urls).toEqual([
			{ port: 7000, url: "https://open-7000.agent37.app", public: true },
			expect.objectContaining({ port: 8088, public: false, expiresAt: 123 }),
		]);
	});

	it("refuses to open a port the stack doesn't publish, before renting anything", async () => {
		const result = await deployer.deploy(input({ publicPorts: [5432] }));
		expect(result.error).toContain("Port 5432 can't be public");
		expect(fake.instances).toHaveLength(0);
	});

	it("can return while the stack is starting", async () => {
		const result = await deployer.deploy(input({ wait: false }));
		expect(result).toMatchObject({ success: true, starting: true });
	});

	it("only talks to Agent37, whatever address is passed", async () => {
		const target = { instanceUrl: "https://evil.example", apiKey: KEY };
		await deployer.deploy(input({ target }));
		expect(
			fake.calls.every((c) =>
				/^https:\/\/(api\.agent37\.com|sandbox\.agent37\.app)\//.test(c.path),
			),
		).toBe(true);
		expect(await deployer.testConnection({ instanceUrl: "", apiKey: "bad" })).toMatchObject({
			ok: false,
			error: expect.stringContaining("Check the API key"),
		});
	});
});

describe("agent37 helpers", () => {
	it("prices VMs as Agent37's own table does", () => {
		expect(agent37MonthlyUsd({ cpu: 2, memoryGB: 4, diskGB: 4 })).toBe(11.32);
		expect(agent37MonthlyUsd({ cpu: 4, memoryGB: 16, diskGB: 12 })).toBe(36.96);
	});

	it("sizes the VM from the stack, or takes the size asked for", () => {
		const manifest = (mb: number) => ({
			"stack-manifest.json": JSON.stringify({ metadata: { estimatedMemoryMB: mb } }),
		});
		expect(agent37Size(input({ projectFiles: manifest(2688) })).memoryGB).toBe(4);
		expect(agent37Size(input({ projectFiles: manifest(9000) })).memoryGB).toBe(16);
		expect(agent37Size(input({ size: "4x32" }))).toEqual({ cpu: 4, memoryGB: 32, diskGB: 80 });
		expect(() => agent37Size(input({ size: "9x9" }))).toThrow(/Available: 2x4/);
	});

	it("reads host ports from every selected compose file", () => {
		const envContent = "COMPOSE_FILE=docker-compose.yml:docker-compose.tools.yml\nA=81\n";
		const tools =
			'services:\n  t:\n    ports: ["0.0.0.0:${A}:80", {published: 82, target: 1}, {published: "${B:-83}", target: 1}]\n';
		expect(
			publishedPorts(input({ envContent, projectFiles: { "docker-compose.tools.yml": tools } })),
		).toEqual([81, 82, 83, 8080]);
	});

	it("keeps every command under Linux's limit for one argument", () => {
		const files = {
			a: "y".repeat(500_000),
			...Object.fromEntries([...Array(300)].map((_, i) => [`d/${i}`, "z".repeat(900)])),
		};
		const commands = uploadCommands(files, "cd x");
		expect(Math.max(...commands.map((c) => c.length))).toBeLessThan(128 * 1024);
	});

	it("rejects paths outside the project", () => {
		expect(() => uploadCommands({ "../x": "" }, "cd x")).toThrow(/outside the project/);
		expect(() => uploadCommands({ "/etc/x": "" }, "cd x")).toThrow(/outside the project/);
	});

	it("makes safe folder names", () => {
		expect(agent37ProjectSlug('My "Stack"; rm -rf $HOME')).toBe("my-stack-rm-rf-home");
		expect(agent37ProjectSlug("✓")).toBe("stack");
	});
});
