/**
 * CLI deploy command — deploy a generated stack to Dokploy, Coolify or Agent37.
 *
 * Two entry-points:
 *   - `runDeploy(options)` — non-interactive mode (all flags provided on CLI)
 *   - `runDeployInteractive(options)` — interactive wizard using @clack/prompts
 *
 * Reads docker-compose.yml and .env from the project directory, tests
 * the connection to the target PaaS, then pushes the compose stack via
 * the core deployer API.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { DeployPlan, DeployUrl, PaasDeployInput, parseLockfile } from "@better-openclaw/core";
import pc from "picocolors";

/** Options accepted by the non-interactive deploy flow. */
export interface DeployOptions {
	provider: string;
	instanceUrl: string;
	apiKey: string;
	dir: string;
	json?: boolean;
	/** Machine size, for providers that rent one (Agent37). */
	size?: string;
	/** Ports to open to anyone with the link. */
	publicPorts?: number[];
	/** Accept the cost of a new machine without being asked. */
	yes?: boolean;
}

/**
 * Runs `better-openclaw deploy` — deploys a generated stack to Dokploy, Coolify or Agent37.
 *
 * Reads docker-compose.yml and .env from the project directory,
 * then pushes them to the target PaaS via its REST API.
 */
export async function runDeploy(options: DeployOptions): Promise<void> {
	const { getDeployer, getAvailableDeployers, localMountSources, OperationsLogger, parseLockfile } =
		await import("@better-openclaw/core");
	const { FileSink } = await import("@better-openclaw/core/logger/sinks/file-sink");

	const dir = resolve(options.dir);

	// Validate provider
	const deployer = getDeployer(options.provider);
	if (!deployer) {
		const available = getAvailableDeployers().join(", ");
		if (options.json) {
			console.log(
				JSON.stringify({
					error: `Unknown provider "${options.provider}". Available: ${available}`,
				}),
			);
		} else {
			console.error(pc.red(`Unknown provider "${options.provider}". Available: ${available}`));
		}
		process.exit(1);
	}

	// Find compose file
	const composePath = join(dir, "docker-compose.yml");
	if (!existsSync(composePath)) {
		if (options.json) {
			console.log(JSON.stringify({ error: "No docker-compose.yml found", dir }));
		} else {
			console.error(pc.red(`No docker-compose.yml found in "${dir}".`));
			console.error(pc.dim("Run 'better-openclaw generate' first to create a stack."));
		}
		process.exit(1);
	}

	// Read compose and env files
	const composeYaml = readFileSync(composePath, "utf-8");

	let envContent = "";
	const envPath = join(dir, ".env");
	const envExamplePath = join(dir, ".env.example");
	if (existsSync(envPath)) {
		envContent = readFileSync(envPath, "utf-8");
	} else if (existsSync(envExamplePath)) {
		envContent = readFileSync(envExamplePath, "utf-8");
		if (!options.json) {
			console.log(pc.yellow("No .env found, using .env.example. Secrets may not be populated."));
		}
	}

	// Derive project name from directory
	const projectName = dir.split(/[\\/]/).pop() ?? "my-stack";

	// Test connection
	if (!options.json) {
		console.log("");
		console.log(pc.cyan(`Deploying to ${deployer.name}...`));
		if (!deployer.fixedUrl) console.log(pc.dim(`  Instance: ${options.instanceUrl}`));
		console.log(pc.dim(`  Project:  ${projectName}`));
		console.log("");
		console.log(pc.dim("Testing connection..."));
	}

	const testResult = await deployer.testConnection({
		instanceUrl: options.instanceUrl,
		apiKey: options.apiKey,
	});

	if (!testResult.ok) {
		if (options.json) {
			console.log(
				JSON.stringify({
					error: `Connection failed: ${testResult.error}`,
				}),
			);
		} else {
			console.error(pc.red(`Connection failed: ${testResult.error}`));
			if (!deployer.fixedUrl) console.error(pc.dim("Check your instance URL and API key."));
		}
		process.exit(1);
	}

	if (!options.json) {
		console.log(pc.green("Connection OK"));
		console.log("");
	}

	// Create operations logger
	const logger = new OperationsLogger({
		source: "cli",
		sinks: [
			new FileSink({
				logDir: join(homedir(), ".better-openclaw", "logs"),
			}),
		],
		minLevel: "info",
	});

	const input: PaasDeployInput = {
		target: {
			instanceUrl: options.instanceUrl,
			apiKey: options.apiKey,
		},
		projectName,
		composeYaml,
		envContent,
		files: mountedProjectFiles(dir, localMountSources(composeYaml), readFileSync, existsSync),
		logger,
	};

	// Providers that rent a machine: show the price and ask before creating one.
	if (deployer.plan) {
		try {
			input.projectFiles = generatedProjectFiles(dir, parseLockfile);
			input.size = options.size;
			input.publicPorts = options.publicPorts;
			input.acceptCost = await acceptPlan(deployer.name, await deployer.plan(input), options);
		} catch (err) {
			const error = err instanceof Error ? err.message : String(err);
			if (options.json) console.log(JSON.stringify({ error }));
			else console.error(pc.red(error));
			process.exit(1);
		}
		if (!options.json) {
			console.log(pc.dim("Creating, uploading and starting. The first run downloads every image."));
			console.log("");
		}
	}

	// Deploy
	const result = await deployer.deploy(input);

	if (options.json) {
		console.log(JSON.stringify(result));
		if (!result.success) process.exitCode = 1;
		return;
	}

	// Display steps
	for (const step of result.steps) {
		const icon =
			step.status === "done"
				? pc.green("done")
				: step.status === "error"
					? pc.red("fail")
					: pc.dim("skip");
		const detail = step.detail ? pc.dim(` (${step.detail})`) : "";
		console.log(`  ${icon}  ${step.step}${detail}`);
	}

	console.log("");

	if (result.success) {
		console.log(pc.green(pc.bold("Deployed successfully!")));
		if (result.dashboardUrl) {
			console.log(pc.dim(`  Dashboard: ${result.dashboardUrl}`));
		}
		printUrls(result.urls ?? []);
	} else {
		console.error(pc.red(`Deployment failed: ${result.error}`));
	}

	console.log("");

	if (!result.success) {
		process.exit(1);
	}
}

/**
 * Interactive deploy — prompts for provider, URL, and API key using @clack/prompts.
 */
export async function runDeployInteractive(
	options: Omit<DeployOptions, "provider" | "instanceUrl" | "apiKey">,
): Promise<void> {
	const clack = await import("@clack/prompts");

	clack.intro(pc.cyan("Deploy to PaaS"));

	const provider = await clack.select({
		message: "Select deployment platform",
		options: [
			{
				value: "dokploy",
				label: "Dokploy",
				hint: "Self-hosted PaaS alternative to Heroku/Netlify",
			},
			{
				value: "coolify",
				label: "Coolify",
				hint: "Self-hosted PaaS alternative to Vercel",
			},
			{
				value: "agent37",
				label: "Agent37",
				hint: "Hosted VM that runs the whole stack; paid, price shown first",
			},
		],
	});

	if (clack.isCancel(provider)) {
		clack.cancel("Cancelled.");
		process.exit(0);
	}

	const { getDeployer } = await import("@better-openclaw/core");
	const fixedUrl = getDeployer(provider as string)?.fixedUrl;
	const instanceUrl = fixedUrl ?? (await askInstanceUrl(clack, provider as string));

	const apiKeyHint = API_KEY_HINTS[provider as string] ?? "";

	const apiKey = await clack.password({
		message: `Enter your API key (${apiKeyHint})`,
		validate: (value) => {
			if (!value?.trim()) return "API key is required";
			return undefined;
		},
	});

	if (clack.isCancel(apiKey)) {
		clack.cancel("Cancelled.");
		process.exit(0);
	}

	await runDeploy({
		...options,
		provider: provider as string,
		instanceUrl,
		apiKey: apiKey as string,
	});
}

const API_KEY_HINTS: Record<string, string> = {
	dokploy: "Settings > Profile > API/CLI > Generate Token",
	coolify: "Keys & Tokens > API tokens > Create (permission: *)",
	agent37: "agent37.com dashboard > Cloud > API keys",
};

async function askInstanceUrl(
	clack: typeof import("@clack/prompts"),
	provider: string,
): Promise<string> {
	const url = await clack.text({
		message: `Enter your ${provider === "dokploy" ? "Dokploy" : "Coolify"} instance URL`,
		placeholder: `https://${provider}.example.com`,
		validate: (value) => {
			if (!value?.trim()) return "URL is required";
			try {
				new URL(value);
			} catch {
				return "Invalid URL";
			}
			return undefined;
		},
	});
	if (clack.isCancel(url)) {
		clack.cancel("Cancelled.");
		process.exit(0);
	}
	return url;
}

/** True once a new machine's price is accepted; exits if it is declined. */
async function acceptPlan(
	provider: string,
	plan: DeployPlan,
	options: DeployOptions,
): Promise<boolean> {
	const { cpu, memoryGB, diskGB } = plan.size;
	const machine = `${cpu} vCPU, ${memoryGB} GB memory, ${diskGB} GB disk`;
	if (!plan.createsMachine) {
		if (!options.json)
			console.log(pc.dim(`Using this project's VM ${plan.machineId} (${machine}).`));
		return false;
	}
	const price = `about $${plan.monthlyUsd.toFixed(2)}/month while running`;
	if (!options.json) console.log(`New ${provider} VM: ${machine}, ${pc.bold(price)}.`);
	if (options.yes) return true;
	if (options.json || !process.stdin.isTTY) {
		throw new Error(
			`This creates a paid ${provider} VM (${machine}, ${price}). Add --yes to accept.`,
		);
	}
	const clack = await import("@clack/prompts");
	const ok = await clack.confirm({ message: "Create it?", initialValue: false });
	if (ok !== true) {
		clack.cancel("Nothing was created.");
		process.exit(0);
	}
	return true;
}

/**
 * The files `generate` wrote, from stack.lock.json: a project folder can also
 * hold agent data, backups and anything else that must not be uploaded.
 */
function generatedProjectFiles(dir: string, parse: typeof parseLockfile): Record<string, string> {
	const lockPath = join(dir, "stack.lock.json");
	if (!existsSync(lockPath)) {
		throw new Error(
			`No stack.lock.json in "${dir}". Generate the stack again with this version, then deploy.`,
		);
	}
	const lock = parse(readFileSync(lockPath, "utf-8"));
	const files: Record<string, string> = {};
	for (const path of ["stack.lock.json", ...Object.keys(lock.files)]) {
		// .env.example repeats the secrets and nothing on the server reads it.
		if (path === ".env" || path === ".env.example") continue;
		const full = join(dir, path);
		if (existsSync(full)) files[path] = readFileSync(full, "utf-8");
	}
	return files;
}

function printUrls(urls: DeployUrl[]): void {
	const open = urls.filter((u) => u.public);
	const links = urls.filter((u) => !u.public);
	if (open.length > 0) {
		console.log("");
		console.log(pc.yellow("Public (anyone with the link):"));
		for (const u of open) console.log(`  ${u.port}  ${u.url}`);
	}
	if (links.length > 0) {
		console.log("");
		console.log("Private links, valid for 24 hours (deploy again for new ones):");
		for (const u of links) console.log(`  ${u.port}  ${u.url}`);
	}
}

/** Project files the compose mounts (`./path`), so a PaaS deploy can inline them. */
function mountedProjectFiles(
	dir: string,
	sources: string[],
	read: (p: string, enc: "utf-8") => string,
	exists: (p: string) => boolean,
): Record<string, string> {
	const files: Record<string, string> = {};
	for (const rel of sources) {
		const path = `${dir}/${rel}`;
		try {
			if (exists(path)) files[rel] = read(path, "utf-8");
		} catch {
			// a directory or unreadable file: left to the PaaS sanitiser
		}
	}
	return files;
}
