/**
 * Agent37 deployer
 *
 * Runs the whole stack on one Agent37 VM: Docker and Compose come with the
 * agent37-ubuntu template. Only the "vm" type can run Docker.
 *
 * Docs: https://www.agent37.com/docs/agents-api/vm-instances
 *
 * Auth: `Authorization: Bearer` on api.agent37.com (machines),
 *       `X-Agent37-Key` on sandbox.agent37.app (commands).
 */

import { parse } from "yaml";
import type {
	DeployInput,
	DeployPlan,
	DeployResult,
	DeployStep,
	DeployTarget,
	DeployUrl,
	PaasDeployer,
} from "./types.js";

const API = "https://api.agent37.com/v1";
const SANDBOX = "https://sandbox.agent37.app/v1";
const DASHBOARD = "https://www.agent37.com/dashboard/cloud";

/** VM shapes with the most disk each allows: images need the room. */
const SHAPES = [
	{ cpu: 2, memoryGB: 4, diskGB: 12 },
	{ cpu: 4, memoryGB: 8, diskGB: 20 },
	{ cpu: 4, memoryGB: 16, diskGB: 40 },
	{ cpu: 4, memoryGB: 32, diskGB: 80 },
];

/** Published monthly rates (Dec 2026); VMs pay 2.5x for compute. */
const RATE = { cpu: 0.8, memoryGB: 0.7, diskGB: 0.08, vm: 2.5 };

/**
 * A command is one argument of `sh -c`, which Linux caps at 128 KB, well under
 * the API's 1 MB body limit.
 */
const MAX_COMMAND = 90_000;

const LINK_TTL_SECONDS = 24 * 60 * 60;
const MAX_LINKS = 25;
const START_TIMEOUT_MS = 45 * 60_000;

interface Instance {
	id: string;
	status: string;
	resources?: { cpu: number; memory: number; disk: number };
	metadata?: Record<string, unknown> | null;
}

interface ExecResult {
	exit_code: number;
	stdout: string;
	stderr: string;
}

class Agent37Error extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly code: string,
	) {
		super(message);
	}
}

const RETRYABLE = new Set([409, 429, 502, 503, 504]);
const NOT_RETRYABLE_CODES = new Set(["instance_limit_reached", "invalid_request"]);

function retryable(err: unknown): boolean {
	if (!(err instanceof Agent37Error)) return true; // network error or timeout
	return RETRYABLE.has(err.status) && !NOT_RETRYABLE_CODES.has(err.code);
}

const HINTS: Record<string, string> = {
	invalid_api_key: "Check the API key (Agent37 dashboard > Cloud > API keys).",
	tier_limit: "Agent37 needs one top-up before a workspace can create VMs.",
	insufficient_balance: "Top up the Agent37 wallet: it must hold a day of this machine's cost.",
	instance_limit_reached: "Stop or delete another Agent37 machine first.",
	no_capacity: "Agent37 has no free host for this size right now; try again later.",
};

// ─── Pure helpers ───────────────────────────────────────────────────────────

/** Name of the project's folder and Compose project on the machine. */
export function agent37ProjectSlug(name: string): string {
	const words = (text: string) =>
		text
			.split(/[^a-z0-9]/)
			.filter(Boolean)
			.join("-");
	const slug = words(words(name.toLowerCase()).slice(0, 40)); // again: the cut can end in "-"
	return slug || "stack";
}

function parseEnv(content: string): Record<string, string> {
	const env: Record<string, string> = {};
	for (const line of content.split("\n")) {
		const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
		if (m?.[1]) env[m[1]] = (m[2] ?? "").trim().replace(/^(['"])(.*)\1$/, "$2");
	}
	return env;
}

/** TCP ports the stack publishes on the host, from the compose files `.env` selects. */
export function publishedPorts(input: DeployInput): number[] {
	const env = parseEnv(input.envContent);
	const files = { "docker-compose.yml": input.composeYaml, ...input.projectFiles };
	// Generated on Windows, the separator is ";".
	const selected = (env.COMPOSE_FILE ?? "docker-compose.yml").split(/[:;]/).filter(Boolean);
	const ports = new Set<number>();
	for (const name of selected) {
		const doc = parse(files[name as keyof typeof files] ?? "") as {
			services?: Record<string, { ports?: unknown[] }>;
		} | null;
		for (const service of Object.values(doc?.services ?? {})) {
			for (const port of service?.ports ?? []) {
				const host = hostPort(port, env);
				if (host) ports.add(host);
			}
		}
	}
	return [...ports].sort((a, b) => a - b);
}

function interpolate(text: string, env: Record<string, string>): string {
	return text.replace(
		/\$\{([A-Za-z0-9_]+)(?::?-([^}]*))?\}/g,
		(_m, key: string, fallback?: string) => env[key] || fallback || "",
	);
}

function hostPort(port: unknown, env: Record<string, string>): number | undefined {
	let published: string | undefined;
	if (port && typeof port === "object") {
		const p = port as { published?: unknown; protocol?: string; host_ip?: string };
		if (p.protocol === "udp" || p.host_ip === "127.0.0.1") return undefined;
		published = interpolate(String(p.published ?? ""), env);
	} else {
		const text = interpolate(String(port), env);
		if (text.endsWith("/udp") || text.startsWith("127.0.0.1:")) return undefined;
		const parts = text.replace(/\/tcp$/, "").split(":");
		published = parts.length > 1 ? parts[parts.length - 2] : undefined;
	}
	const n = Number(published);
	return Number.isInteger(n) && n > 0 && n < 65536 ? n : undefined;
}

export function agent37MonthlyUsd(size: DeployPlan["size"]): number {
	const compute = (size.cpu * RATE.cpu + size.memoryGB * RATE.memoryGB) * RATE.vm;
	return Math.round((compute + size.diskGB * RATE.diskGB) * 100) / 100;
}

/** The smallest shape with room for the stack, or the one asked for. */
export function agent37Size(input: DeployInput): DeployPlan["size"] {
	if (input.size) {
		const shape = SHAPES.find((s) => `${s.cpu}x${s.memoryGB}` === input.size);
		if (shape) return shape;
		const known = SHAPES.map((s) => `${s.cpu}x${s.memoryGB}`).join(", ");
		throw new Error(`Unknown Agent37 size "${input.size}". Available: ${known}`);
	}
	let memoryMB = 0;
	try {
		const manifest = JSON.parse(input.projectFiles?.["stack-manifest.json"] ?? "{}");
		memoryMB = Number(manifest.metadata?.estimatedMemoryMB ?? manifest.estimatedMemoryMB ?? 0);
	} catch {
		// no estimate: the service count decides
	}
	const doc = parse(input.composeYaml) as { services?: Record<string, unknown> } | null;
	const services = Object.keys(doc?.services ?? {}).length;
	// A rough allowance for images and data; 1 GB of memory stays for the system.
	const diskGB = 5 + services * 0.8;
	const memoryGB = memoryMB / 1024 + 1;
	const fit = SHAPES.find((s) => s.memoryGB >= memoryGB && s.diskGB >= diskGB);
	return fit ?? (SHAPES[SHAPES.length - 1] as DeployPlan["size"]);
}

const quote = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

function toBase64(text: string): string {
	let binary = "";
	for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
	return btoa(binary);
}

/** Shell commands that write `files` under the current folder, split to fit `exec`. */
export function uploadCommands(files: Record<string, string>, cd: string): string[] {
	const commands: string[] = [];
	let current = cd;
	const add = (statement: string) => {
		if (current.length + statement.length + 4 > MAX_COMMAND) {
			commands.push(current);
			current = cd;
		}
		current += ` && ${statement}`;
	};
	for (const [path, content] of Object.entries(files)) {
		if (path.startsWith("/") || path.includes("\0") || path.split("/").includes("..")) {
			throw new Error(`Refusing to upload "${path}": it is outside the project`);
		}
		const target = quote(path);
		const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
		if (dir) add(`mkdir -p ${quote(dir)}`);
		// .env files hold secrets: create them private before anything is written.
		const isEnv = /(^|\/)\.env[^/]*$/.test(path);
		add(isEnv ? `: > ${target} && chmod 600 ${target}` : `: > ${target}`);
		const encoded = toBase64(content);
		const step = 60_000; // a multiple of 4, so each part decodes alone
		for (let i = 0; i < encoded.length; i += step) {
			add(`printf %s ${quote(encoded.slice(i, i + step))} | base64 -d >> ${target}`);
		}
		if (path.endsWith(".sh")) add(`chmod 755 ${target}`);
	}
	if (current !== cd) commands.push(current);
	return commands;
}

/**
 * Takes the new .env but keeps the machine's value for every variable it already
 * has: databases were created with the old passwords. COMPOSE_* picks the files
 * and profiles of this version of the stack, so those are always new.
 */
const MERGE_ENV = `if [ -s .env ]; then (umask 077; awk -F= 'NR==FNR { if ($0 ~ /^[A-Za-z_][A-Za-z0-9_]*=/ && $1 !~ /^COMPOSE_/) old[$1] = $0; next } ($0 ~ /^[A-Za-z_][A-Za-z0-9_]*=/) && ($1 in old) { print old[$1]; next } { print }' .env .env.new > .env.merged) && mv .env.merged .env && rm .env.new; else mv .env.new .env; fi`;

function checkPublicPorts(input: DeployInput, ports: number[]): void {
	for (const port of input.publicPorts ?? []) {
		if (!ports.includes(port)) {
			throw new Error(
				`Port ${port} can't be public: the stack publishes ${ports.join(", ") || "no ports"}`,
			);
		}
	}
}

function isBareMetal(input: DeployInput): boolean {
	try {
		const manifest = JSON.parse(input.projectFiles?.["stack-manifest.json"] ?? "{}");
		return manifest.deploymentType === "bare-metal";
	} catch {
		return false;
	}
}

// ─── Deployer ───────────────────────────────────────────────────────────────

export class Agent37Deployer implements PaasDeployer {
	readonly name = "Agent37";
	readonly id = "agent37";
	readonly fixedUrl = "https://api.agent37.com";

	constructor(
		private readonly sleep: (ms: number) => Promise<void> = (ms) =>
			new Promise((done) => setTimeout(done, ms)),
	) {}

	async testConnection(target: DeployTarget) {
		try {
			await this.request(target, "/instances");
			return { ok: true };
		} catch (err) {
			return { ok: false, error: message(err) };
		}
	}

	async plan(input: DeployInput): Promise<DeployPlan> {
		const size = agent37Size(input);
		const existing = await this.find(input);
		if (existing) {
			const r = existing.resources;
			const current = r ? { cpu: r.cpu, memoryGB: r.memory, diskGB: r.disk } : size;
			return {
				createsMachine: false,
				machineId: existing.id,
				size: current,
				monthlyUsd: agent37MonthlyUsd(current),
			};
		}
		return { createsMachine: true, size, monthlyUsd: agent37MonthlyUsd(size) };
	}

	async deploy(input: DeployInput): Promise<DeployResult> {
		const names = ["Check the stack", "Get the machine", "Upload the stack", "Start the stack"];
		const steps: DeployStep[] = [...names, "Create links"].map((step) => ({
			step,
			status: "pending",
		}));
		const [check, machine, upload, start, links] = steps as [
			DeployStep,
			DeployStep,
			DeployStep,
			DeployStep,
			DeployStep,
		];
		const result: DeployResult = { success: false, steps };
		const slug = agent37ProjectSlug(input.projectName);
		let id: string | undefined;
		input.logger?.info("deployment", "Starting deployment to Agent37", { projectName: slug });

		try {
			check.status = "running";
			if (isBareMetal(input)) {
				throw new Error(
					"This is a bare-metal stack: some services install on the host, which Agent37 doesn't run. Generate it with --deployment-type docker.",
				);
			}
			const files = { "docker-compose.yml": input.composeYaml, ...input.projectFiles };
			checkPublicPorts(input, publishedPorts(input));
			const plan = await this.plan(input);
			result.plan = plan;
			if (plan.createsMachine && !input.acceptCost) {
				throw new Error(
					`This creates a paid Agent37 VM (about $${plan.monthlyUsd}/month). Accept the cost to continue.`,
				);
			}
			check.status = "done";
			check.detail = `${Object.keys(files).length} files`;

			machine.status = "running";
			id = plan.machineId ?? (await this.create(input, slug, plan.size));
			result.projectId = id;
			result.dashboardUrl = DASHBOARD;
			await this.waitRunning(input.target, id);
			machine.status = "done";
			const { cpu, memoryGB, diskGB } = plan.size;
			machine.detail = `${plan.createsMachine ? "created" : "reused"} ${id}: ${cpu} vCPU, ${memoryGB} GB memory, ${diskGB} GB disk`;

			upload.status = "running";
			const envContent = await this.upload(input, id, slug, files);
			// What Compose will read: a redeploy can keep other port numbers.
			const ports = publishedPorts({ ...input, envContent });
			checkPublicPorts(input, ports);
			upload.status = "done";

			start.status = "running";
			// Per run: an earlier deploy may still be starting and must not answer for this one.
			const run = crypto.randomUUID();
			await this.start(input.target, id, slug, run);
			if (input.wait === false) {
				result.starting = true;
				start.detail = "images are downloading; the stack comes up in a few minutes";
			} else {
				await this.waitStarted(input.target, id, slug, run);
			}
			start.status = "done";

			links.status = "running";
			result.urls = await this.links(input, id, ports);
			links.status = "done";
			links.detail = `${result.urls.length} ports`;

			result.success = true;
			input.logger?.info("deployment", "Deployment to Agent37 succeeded", { machineId: id });
		} catch (err) {
			let text = message(err);
			if (id) {
				text += ` The VM ${id} is still there and billed: deploy again to continue, or delete it in the Agent37 dashboard.`;
			}
			const running = steps.find((s) => s.status === "running");
			if (running) {
				running.status = "error";
				running.detail = text;
			}
			result.error = text;
			input.logger?.error("deployment", "Deployment to Agent37 failed", null, {
				projectName: slug,
				failedStep: running?.step,
			});
		}
		return result;
	}

	// ── Machines ────────────────────────────────────────────────────────────

	private async find(input: DeployInput): Promise<Instance | undefined> {
		const { data } = await this.request<{ data: Instance[] }>(input.target, "/instances");
		// Newest first. Only machines this tool made for this project.
		return data.find(
			(i) =>
				i.metadata?.managed_by === "better-openclaw" &&
				i.metadata?.project === input.projectName &&
				!["failed", "deleting", "deleted"].includes(i.status),
		);
	}

	private async create(input: DeployInput, slug: string, size: DeployPlan["size"]) {
		// One key for every attempt, so a retry can't rent a second machine.
		const key = crypto.randomUUID();
		const instance = await this.retry(() =>
			this.request<Instance>(input.target, "/instances", {
				method: "POST",
				headers: { "Idempotency-Key": key },
				timeoutMs: 300_000,
				body: {
					template: "agent37-ubuntu",
					type: "vm",
					name: slug,
					resources: { cpu: size.cpu, memory: size.memoryGB, disk: size.diskGB },
					// The full name: two long names can share a slug.
					metadata: { managed_by: "better-openclaw", project: input.projectName },
				},
			}),
		);
		return instance.id;
	}

	private async waitRunning(target: DeployTarget, id: string) {
		for (let i = 0; i < 60; i++) {
			const { status } = await this.retry(() => this.request<Instance>(target, `/instances/${id}`));
			if (status === "running" || status === "sleeping") return; // a command wakes it
			if (status === "failed") throw new Error("Agent37 could not start the VM.");
			if (status === "stopped") {
				await this.retry(() =>
					this.request(target, `/instances/${id}/start`, { method: "POST", timeoutMs: 300_000 }),
				);
			}
			await this.sleep(5_000);
		}
		throw new Error("The VM did not start within 5 minutes.");
	}

	// ── The stack ───────────────────────────────────────────────────────────

	private async upload(
		input: DeployInput,
		id: string,
		slug: string,
		files: Record<string, string>,
	): Promise<string> {
		const { ".env": _env, ...rest } = files as Record<string, string>;
		const envName = input.keepRemoteEnv ? ".env.new" : ".env";
		const cd = `mkdir -p "$HOME/stacks/${slug}" && cd "$HOME/stacks/${slug}"`;
		const env = input.envContent.replace(/^COMPOSE_FILE=.*$/m, (line) => line.replaceAll(";", ":"));
		const commands = uploadCommands({ ...rest, [envName]: env }, cd);
		if (input.keepRemoteEnv) commands.push(`${cd} && ${MERGE_ENV}`);
		for (const command of commands) await this.run(input.target, id, command);
		if (!input.keepRemoteEnv) return env;
		return (await this.run(input.target, id, `${cd} && cat .env`)).stdout;
	}

	private async start(target: DeployTarget, id: string, slug: string, run: string) {
		const state = `"$HOME/stacks/.${slug}-${run}`;
		// dockerd may still be starting on a new machine. Then clear earlier runs' logs.
		await this.run(
			target,
			id,
			`i=0; until docker info >/dev/null 2>&1; do i=$((i+1)); [ $i -ge 60 ] && { echo "Docker is not running" >&2; exit 1; }; sleep 2; done; rm -f "$HOME/stacks/.${slug}"-*`,
		);
		// In the background: image pulls outlast the 15 minutes a command may take.
		await this.exec(target, id, {
			background: true,
			command: `cd "$HOME/stacks/${slug}" && docker compose up -d --remove-orphans --wait --wait-timeout 900 > ${state}.log" 2>&1; echo $? > ${state}.exit"`,
		});
	}

	private async waitStarted(target: DeployTarget, id: string, slug: string, run: string) {
		const state = `"$HOME/stacks/.${slug}-${run}`;
		const command = `if [ -f ${state}.exit" ]; then cat ${state}.exit"; tail -n 15 ${state}.log" >&2; fi`;
		for (let waited = 0; waited < START_TIMEOUT_MS; waited += 10_000) {
			await this.sleep(10_000);
			const { stdout, stderr } = await this.run(target, id, command);
			const exit = stdout.trim();
			if (exit === "") continue;
			if (exit === "0") return;
			throw new Error(`docker compose failed:\n${stderr.trim()}\n`);
		}
		throw new Error("The stack was not up after 45 minutes.");
	}

	private async links(input: DeployInput, id: string, ports: number[]): Promise<DeployUrl[]> {
		const urls: DeployUrl[] = [];
		const open = new Set(input.publicPorts ?? []);
		for (const port of open) {
			try {
				await this.request(input.target, `/instances/${id}/public-ports`, {
					method: "POST",
					body: { port, label: `better-openclaw ${port}` },
				});
			} catch (err) {
				if (!(err instanceof Agent37Error && err.code === "public_port_exists")) throw err;
			}
		}
		if (open.size > 0) {
			const { data } = await this.request<{ data: { port: number; url?: string }[] }>(
				input.target,
				`/instances/${id}/public-ports`,
			);
			for (const entry of data) {
				if (entry.url) urls.push({ port: entry.port, url: entry.url, public: true });
			}
		}
		for (const port of ports.filter((p) => !open.has(p)).slice(0, MAX_LINKS)) {
			const link = await this.request<{ url: string; expires_at: number }>(
				input.target,
				`/instances/${id}/signed-url`,
				{ method: "POST", body: { port, ttl_seconds: LINK_TTL_SECONDS } },
			);
			urls.push({ port, url: link.url, public: false, expiresAt: link.expires_at });
		}
		return urls;
	}

	// ── HTTP ────────────────────────────────────────────────────────────────

	/** Runs a command and fails if it does. Errors never quote it: it can hold secrets. */
	private async run(target: DeployTarget, id: string, command: string): Promise<ExecResult> {
		const res = await this.exec(target, id, { command });
		if (res.exit_code !== 0) {
			throw new Error(`A command on the VM failed (${res.exit_code}): ${res.stderr.slice(-500)}`);
		}
		return res;
	}

	private async exec(
		target: DeployTarget,
		id: string,
		body: { command: string; background?: boolean },
	): Promise<ExecResult> {
		// With a name, a retry returns the first run's result instead of running twice.
		const name = `boc-${crypto.randomUUID()}`;
		return this.retry(() =>
			this.fetchJson<ExecResult>(`${SANDBOX}/instances/${id}/exec`, {
				method: "POST",
				headers: { "X-Agent37-Key": target.apiKey },
				body: { ...body, name },
				timeoutMs: 200_000,
			}),
		);
	}

	private request<T>(target: DeployTarget, path: string, options: RequestOptions = {}): Promise<T> {
		// The address is fixed: a key never goes to a host someone else typed in.
		return this.fetchJson<T>(`${API}${path}`, {
			...options,
			headers: { Authorization: `Bearer ${target.apiKey}`, ...options.headers },
		});
	}

	private async retry<T>(call: () => Promise<T>): Promise<T> {
		for (let attempt = 0; ; attempt++) {
			try {
				return await call();
			} catch (err) {
				if (attempt >= 4 || !retryable(err)) throw err;
				await this.sleep(2_000 * 2 ** attempt);
			}
		}
	}

	private async fetchJson<T>(url: string, options: RequestOptions): Promise<T> {
		const res = await fetch(url, {
			method: options.method ?? "GET",
			headers: { "Content-Type": "application/json", ...options.headers },
			body: options.body ? JSON.stringify(options.body) : undefined,
			signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
		});
		const text = await res.text();
		if (!res.ok) {
			// Two shapes: {"error": {"code", "message"}} and {"error": "code"}.
			let code = "";
			let detail = "";
			try {
				const { error } = JSON.parse(text);
				code = typeof error === "string" ? error : (error?.code ?? "");
				detail = typeof error === "string" ? error : (error?.message ?? "");
			} catch {
				// not JSON
			}
			const hint = HINTS[code] ? ` ${HINTS[code]}` : "";
			throw new Agent37Error(`Agent37 ${res.status}: ${detail || code}${hint}`, res.status, code);
		}
		return (text ? JSON.parse(text) : undefined) as T;
	}
}

interface RequestOptions {
	method?: string;
	headers?: Record<string, string>;
	body?: unknown;
	timeoutMs?: number;
}

function message(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}
