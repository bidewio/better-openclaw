#!/usr/bin/env node
import { Command } from "commander";
import pc from "picocolors";
import { runNonInteractive } from "./non-interactive.js";
import { runWizard } from "./wizard.js";

const program = new Command()
	.name("create-better-openclaw")
	.description("Scaffold production-ready OpenClaw stacks with Docker Compose")
	.version("1.2.0");

// ─── Global option for JSON output ──────────────────────────────────────────
program.option("--json", "Output results as JSON (for programmatic use)");

// ─── generate command (default) ─────────────────────────────────────────────
const generateCmd = new Command("generate")
	.description("Generate a new OpenClaw stack (default command)")
	.argument("[project-directory]", "Directory name for the generated project")
	.option("-y, --yes", "Use default configuration (skip wizard)")
	.option("--services <ids>", "Comma-separated service IDs")
	.option("--skills <packs>", "Comma-separated skill pack IDs")
	.option("--preset <name>", "Use a preset stack configuration")
	.option(
		"--environment <id>",
		"Add an agent test environment: seed data, tasks and checks under env/ (e.g. data-analyst)",
	)
	.option("--proxy <type>", "Reverse proxy: none, caddy, traefik", "none")
	.option("--proxy-http-port <port>", "Custom HTTP port for reverse proxy (default: 80)", parseInt)
	.option(
		"--proxy-https-port <port>",
		"Custom HTTPS port for reverse proxy (default: 443)",
		parseInt,
	)
	.option(
		"--ai-providers <providers>",
		"Comma-separated AI providers (openai,anthropic,google,xai,deepseek,groq,openrouter,mistral,together,ollama,lmstudio,vllm). Default: openai",
	)
	.option("--domain <domain>", "Domain for reverse proxy auto-SSL")
	.option("--monitoring", "Include monitoring stack")
	.option("--no-monitoring", "Exclude monitoring")
	.option("--gpu", "Enable GPU passthrough for AI services")
	.option("--deployment <target>", "Deployment target: local, vps, homelab, clawexa", "local")
	.option("--deployment-type <type>", "Deployment type: docker or bare-metal", "docker")
	.option(
		"--platform <arch>",
		"Target platform (linux/amd64, linux/arm64, windows/amd64, macos/amd64, macos/arm64)",
		"linux/amd64",
	)
	.option("--output-format <fmt>", "Output format: directory, tar, zip", "directory")
	.option(
		"--deploy <target>",
		"Deploy target: local (default), cloud-init, vps (provisioning scripts), sandbox (launchers for 11 sandbox platforms), kubernetes (Helm chart), terraform (Terraform/OpenTofu server or cluster), nemoclaw",
		"local",
	)
	.option(
		"--vps-provider <provider>",
		"With --deploy vps or terraform: hetzner, digitalocean, linode, ssh (vps only) (default: all)",
	)
	.option(
		"--sandbox-provider <provider>",
		"With --deploy sandbox: e2b, novita, daytona, modal, vercel, koyeb, beam, tensorlake, northflank, boat, agent37 (default: all)",
	)
	.option(
		"--policy <file>",
		"Organisation policy to enforce (default: BOC_POLICY or .boc/policy.yml); a violation writes nothing",
	)
	.option(
		"--reproducible",
		"Keep every defined host port, even ones busy on this machine, so the same command gives the same stack everywhere",
	)
	.option(
		"--image <variant>",
		"OpenClaw Docker image variant: official, coolify, alpine",
		"official",
	)
	.option(
		"--llm <provider>",
		"LLM provider shortcut (anthropic, openai, ollama, google, etc.) — auto-configures AI provider",
	)
	.option("--no-hardened", "Disable security hardening (cap_drop, no-new-privileges)")
	.option(
		"--proxy-only-ports",
		"With --proxy, publish only the proxy's ports; every service is reached through it",
	)
	.option("--force", "Overwrite existing project directory")
	.option("--dry-run", "Show what would be generated without writing files")
	.option("--open", "Open web UI stack builder in browser")
	.action(async (projectDirectory: string | undefined, options: Record<string, unknown>) => {
		if (options.open) {
			const url = "https://better-openclaw.dev/new";
			const { exec } = await import("node:child_process");
			const command =
				process.platform === "win32"
					? "start"
					: process.platform === "darwin"
						? "open"
						: "xdg-open";
			exec(`${command} ${url}`, (err) => {
				if (err) {
					console.log(pc.dim(`Open ${url} in your browser to use the visual stack builder.`));
				} else {
					console.log(pc.green(`Opened ${url} in your browser.`));
				}
			});
			return;
		}

		const isNonInteractive =
			options.yes || options.preset || options.services || options.environment;

		if (!process.stdin.isTTY && !isNonInteractive) {
			console.error(
				pc.red("Error: stdin is not a TTY and no non-interactive flags were provided."),
			);
			console.error("");
			console.error("Run with one of the following:");
			console.error(`  ${pc.cyan("--yes")}            Use default configuration`);
			console.error(
				`  ${pc.cyan("--preset <name>")}  Use a preset (minimal, creator, researcher, devops, full)`,
			);
			console.error(`  ${pc.cyan("--services <ids>")} Provide comma-separated service IDs`);
			console.error("");
			console.error(`Or run in an interactive terminal to use the wizard.`);
			process.exit(1);
		}

		if (isNonInteractive) {
			try {
				const parentJson = program.opts() as { json?: boolean };
				await runNonInteractive({
					projectDirectory,
					services: options.services as string | undefined,
					skills: options.skills as string | undefined,
					preset: options.preset as string | undefined,
					environment: options.environment as string | undefined,
					proxy: options.proxy as string | undefined,
					proxyHttpPort: options.proxyHttpPort as number | undefined,
					proxyHttpsPort: options.proxyHttpsPort as number | undefined,
					aiProviders: options.aiProviders as string | undefined,
					domain: options.domain as string | undefined,
					gpu: options.gpu as boolean | undefined,
					monitoring: options.monitoring as boolean | undefined,
					deployment: options.deployment as string | undefined,
					deploymentType: options.deploymentType as string | undefined,
					platform: options.platform as string | undefined,
					dryRun: options.dryRun as boolean | undefined,
					yes: options.yes as boolean | undefined,
					outputFormat: options.outputFormat as string | undefined,
					json: parentJson.json,
					image: options.image as string | undefined,
					llm: options.llm as string | undefined,
					hardened: options.hardened as boolean | undefined,
					proxyOnlyPorts: options.proxyOnlyPorts as boolean | undefined,
					deployTarget: options.deploy as string | undefined,
					vpsProvider: options.vpsProvider as string | undefined,
					sandboxProvider: options.sandboxProvider as string | undefined,
					reproducible: options.reproducible as boolean | undefined,
					policy: options.policy as string | undefined,
				});
			} catch (err) {
				console.error(pc.red(`\nError: ${err instanceof Error ? err.message : String(err)}`));
				process.exit(1);
			}
		} else {
			try {
				await runWizard(projectDirectory, { policy: options.policy as string | undefined });
			} catch (err) {
				if (err instanceof Error && err.message === "USER_CANCELLED") {
					process.exit(0);
				}
				console.error(pc.red(`\nError: ${err instanceof Error ? err.message : String(err)}`));
				process.exit(1);
			}
		}
	});

program.addCommand(generateCmd, { isDefault: true });

// ─── services command ───────────────────────────────────────────────────────
const servicesCmd = new Command("services").description("Manage and list available services");

servicesCmd
	.command("list")
	.description("List all available services with descriptions")
	.option("--category <cat>", "Filter by category (e.g., database, ai, proxy)")
	.action(async (options: { category?: string }) => {
		const { getAllServices, getServicesByCategory, getSupportTier, SERVICE_CATEGORIES } =
			await import("@better-openclaw/core");
		const parentJson = program.opts() as { json?: boolean };

		const services = options.category
			? getServicesByCategory(options.category as import("@better-openclaw/core").ServiceCategory)
			: getAllServices();

		if (parentJson.json) {
			console.log(
				JSON.stringify({
					services: services.map((s) => ({
						id: s.id,
						name: s.name,
						description: s.description,
						category: s.category,
						icon: s.icon,
						image: `${s.image}:${s.imageTag}`,
						maturity: s.maturity,
						support: getSupportTier(s.id),
					})),
					categories: SERVICE_CATEGORIES,
					total: services.length,
				}),
			);
			return;
		}

		console.log(pc.bold(`\nAvailable Services (${services.length}):\n`));
		console.log(
			pc.dim(
				"  Services without a tag are core: booted end to end in CI. [community] ones are pinned and schema-checked only.\n",
			),
		);

		// Group by category
		const grouped = new Map<string, typeof services>();
		for (const s of services) {
			const cat = s.category;
			let categoryServices = grouped.get(cat);
			if (!categoryServices) {
				categoryServices = [];
				grouped.set(cat, categoryServices);
			}
			categoryServices.push(s);
		}

		for (const [category, categoryServices] of [...grouped.entries()].sort((a, b) =>
			a[0].localeCompare(b[0]),
		)) {
			const catInfo = SERVICE_CATEGORIES.find((c) => c.id === category);
			console.log(pc.cyan(pc.bold(`  ${catInfo?.icon ?? ""} ${catInfo?.label ?? category}`)));
			for (const s of categoryServices.sort((a, b) => a.id.localeCompare(b.id))) {
				const tag =
					(s.maturity !== "stable" ? pc.yellow(` [${s.maturity}]`) : "") +
					(getSupportTier(s.id) === "community" ? pc.dim(" [community]") : "");
				console.log(`    ${pc.green(s.id.padEnd(24))} ${pc.dim(s.description.slice(0, 60))}${tag}`);
			}
			console.log("");
		}
	});

program.addCommand(servicesCmd);

// ─── presets command ────────────────────────────────────────────────────────
const presetsCmd = new Command("presets").description("Manage and list preset configurations");

presetsCmd
	.command("list")
	.description("List all available presets")
	.action(async () => {
		const { getAllPresets } = await import("@better-openclaw/core");
		const parentJson = program.opts() as { json?: boolean };
		const presets = getAllPresets();

		if (parentJson.json) {
			console.log(JSON.stringify({ presets, total: presets.length }));
			return;
		}

		console.log(pc.bold(`\nAvailable Presets (${presets.length}):\n`));
		for (const p of presets) {
			console.log(`  ${pc.green(pc.bold(p.id.padEnd(20)))} ${p.description}`);
			console.log(pc.dim(`${"".padEnd(22)}Services: ${p.services.join(", ")}`));
			if (p.skillPacks.length > 0) {
				console.log(pc.dim(`${"".padEnd(22)}Skills: ${p.skillPacks.join(", ")}`));
			}
			console.log(pc.dim(`${"".padEnd(22)}Memory: ~${p.estimatedMemoryMB}MB`));
			console.log("");
		}
	});

presetsCmd
	.command("info")
	.description("Show details of a specific preset")
	.argument("<preset-id>", "The preset ID to inspect")
	.action(async (presetId: string) => {
		const { getPresetById, getServiceById, getAllPresets } = await import("@better-openclaw/core");
		const parentJson = program.opts() as { json?: boolean };
		const preset = getPresetById(presetId);

		if (!preset) {
			const available = getAllPresets()
				.map((p) => p.id)
				.join(", ");
			console.error(pc.red(`Unknown preset: "${presetId}". Available: ${available}`));
			process.exit(1);
		}

		if (parentJson.json) {
			const servicesDetail = preset.services.map((id) => getServiceById(id)).filter(Boolean);
			console.log(JSON.stringify({ preset, services: servicesDetail }));
			return;
		}

		console.log(pc.bold(`\nPreset: ${preset.name}\n`));
		console.log(`  ${pc.cyan("ID:")}          ${preset.id}`);
		console.log(`  ${pc.cyan("Description:")} ${preset.description}`);
		console.log(`  ${pc.cyan("Memory:")}      ~${preset.estimatedMemoryMB}MB`);
		console.log("");
		console.log(pc.bold("  Included Services:"));
		for (const id of preset.services) {
			const svc = getServiceById(id);
			if (svc) {
				console.log(
					`    ${svc.icon} ${pc.green(svc.id.padEnd(22))} ${pc.dim(svc.description.slice(0, 55))}`,
				);
			} else {
				console.log(`    ${pc.yellow(id)} (not found)`);
			}
		}
		if (preset.skillPacks.length > 0) {
			console.log("");
			console.log(pc.bold("  Skill Packs:"));
			for (const sp of preset.skillPacks) {
				console.log(`    ${pc.green(sp)}`);
			}
		}
		console.log("");
	});

program.addCommand(presetsCmd);

// ─── validate command ───────────────────────────────────────────────────────
program
	.command("validate")
	.description("Validate a generated stack or service configuration")
	.option("--services <ids>", "Comma-separated service IDs to validate")
	.option("--preset <name>", "Validate a preset")
	.option("--dir <path>", "Validate docker-compose.yml in a directory")
	.action(async (options: { services?: string; preset?: string; dir?: string }) => {
		const {
			resolve: resolveStack,
			getAllPresets,
			getPresetById,
			getServiceById,
		} = await import("@better-openclaw/core");
		const parentJson = program.opts() as { json?: boolean };

		let serviceIds: string[] = [];

		if (options.preset) {
			const preset = getPresetById(options.preset);
			if (!preset) {
				const available = getAllPresets()
					.map((p) => p.id)
					.join(", ");
				console.error(pc.red(`Unknown preset: "${options.preset}". Available: ${available}`));
				process.exit(1);
			}
			serviceIds = [...preset.services];
		}

		if (options.services) {
			const parsed = options.services
				.split(",")
				.map((s) => s.trim())
				.filter(Boolean);
			for (const id of parsed) {
				if (!getServiceById(id)) {
					console.error(pc.red(`Unknown service: "${id}"`));
					process.exit(1);
				}
			}
			serviceIds = [...new Set([...serviceIds, ...parsed])];
		}

		if (options.dir) {
			const { existsSync } = await import("node:fs");
			const { join } = await import("node:path");
			const composePath = join(options.dir, "docker-compose.yml");
			if (!existsSync(composePath)) {
				console.error(pc.red(`No docker-compose.yml found in ${options.dir}`));
				process.exit(1);
			}
			if (parentJson.json) {
				console.log(
					JSON.stringify({
						valid: true,
						path: composePath,
						message: "File exists",
					}),
				);
			} else {
				console.log(pc.green(`Found docker-compose.yml at ${composePath}`));
			}
			return;
		}

		if (serviceIds.length === 0) {
			console.error(pc.red("Provide --services, --preset, or --dir to validate"));
			process.exit(1);
		}

		const result = resolveStack({
			services: serviceIds,
			skillPacks: [],
			proxy: "none",
			gpu: false,
			platform: "linux/amd64",
			deployment: "local",
			deploymentType: "docker",
			monitoring: false,
		});

		if (parentJson.json) {
			console.log(
				JSON.stringify({
					valid: result.isValid,
					serviceCount: result.services.length,
					estimatedMemoryMB: result.estimatedMemoryMB,
					warnings: result.warnings,
					errors: result.errors,
					addedDependencies: result.addedDependencies,
				}),
			);
			return;
		}

		if (result.isValid) {
			console.log(pc.green(pc.bold("\nConfiguration is valid!\n")));
		} else {
			console.log(pc.red(pc.bold("\nConfiguration has errors:\n")));
			for (const err of result.errors) {
				console.log(`  ${pc.red("x")} ${err.message}`);
			}
		}

		console.log(`  ${pc.cyan("Services:")}  ${result.services.length}`);
		console.log(`  ${pc.cyan("Memory:")}    ~${result.estimatedMemoryMB}MB`);

		if (result.addedDependencies.length > 0) {
			console.log("");
			console.log(pc.bold("  Auto-added dependencies:"));
			for (const dep of result.addedDependencies) {
				console.log(
					`    ${pc.green("+")} ${dep.serviceId} ${pc.dim(`(${dep.reason}: ${dep.requiredBy})`)}`,
				);
			}
		}

		if (result.warnings.length > 0) {
			console.log("");
			console.log(pc.bold("  Warnings:"));
			for (const w of result.warnings) {
				console.log(`    ${pc.yellow("!")} ${w.message}`);
			}
		}
		console.log("");

		if (!result.isValid) {
			process.exit(1);
		}
	});

// ─── init command ───────────────────────────────────────────────────────────
program
	.command("init")
	.description("Initialize a new OpenClaw stack in the current directory")
	.option("--preset <name>", "Start from a preset")
	.option("--force", "Overwrite existing files")
	.action(async (options: { preset?: string; force?: boolean }) => {
		const isNonInteractive = !!options.preset;

		if (isNonInteractive) {
			try {
				const parentJson = program.opts() as { json?: boolean };
				await runNonInteractive({
					projectDirectory: ".",
					preset: options.preset,
					force: options.force,
					yes: true,
					json: parentJson.json,
				});
			} catch (err) {
				console.error(pc.red(`\nError: ${err instanceof Error ? err.message : String(err)}`));
				process.exit(1);
			}
		} else {
			try {
				await runWizard(".");
			} catch (err) {
				if (err instanceof Error && err.message === "USER_CANCELLED") {
					process.exit(0);
				}
				console.error(pc.red(`\nError: ${err instanceof Error ? err.message : String(err)}`));
				process.exit(1);
			}
		}
	});

// ─── add command ────────────────────────────────────────────────────────────
program
	.command("add")
	.description("Add a service to an existing stack (keeps existing secrets)")
	.argument("<service-id>", "The service ID to add")
	.option("--dir <path>", "Project directory (default: current directory)", ".")
	.option("--force", "Overwrite existing files")
	.action(async (serviceId: string, options: { dir: string; force?: boolean }) => {
		const { getServiceById, getAllServices } = await import("@better-openclaw/core");
		const { currentStack, regenerate } = await import("./stack-ops.js");
		const parentJson = program.opts() as { json?: boolean };

		if (!getServiceById(serviceId)) {
			const available = getAllServices()
				.map((s) => s.id)
				.join(", ");
			console.error(pc.red(`Unknown service: "${serviceId}". Available: ${available}`));
			process.exit(1);
		}

		let stack: ReturnType<typeof currentStack>;
		try {
			stack = currentStack(options.dir);
		} catch (err) {
			console.error(pc.red(err instanceof Error ? err.message : String(err)));
			process.exit(1);
		}

		if (stack.serviceIds.includes(serviceId)) {
			if (parentJson.json) {
				console.log(JSON.stringify({ error: `Service "${serviceId}" is already in the stack` }));
			} else {
				console.log(pc.yellow(`Service "${serviceId}" is already in the stack.`));
			}
			return;
		}

		if (!parentJson.json) console.log(pc.cyan(`Adding ${serviceId} to stack...`));
		const input = { ...stack.input, services: [...stack.input.services, serviceId] };
		const { result, lock } = await regenerate(options.dir, input, "add", { ref: serviceId });

		if (parentJson.json) {
			console.log(
				JSON.stringify({
					added: serviceId,
					serviceCount: result.metadata.serviceCount,
					estimatedMemoryMB: result.metadata.estimatedMemoryMB,
					stackHash: lock.stackHash,
				}),
			);
		} else {
			console.log(
				pc.green(`\nAdded ${serviceId}. Stack now has ${result.metadata.serviceCount} services.`),
			);
		}
	});

// ─── remove command ─────────────────────────────────────────────────────────
program
	.command("remove")
	.description("Remove a service from an existing stack (keeps existing secrets)")
	.argument("<service-id>", "The service ID to remove")
	.option("--dir <path>", "Project directory (default: current directory)", ".")
	.action(async (serviceId: string, options: { dir: string }) => {
		const { getServiceById, resolve } = await import("@better-openclaw/core");
		const { currentStack, regenerate } = await import("./stack-ops.js");
		const parentJson = program.opts() as { json?: boolean };

		let stack: ReturnType<typeof currentStack>;
		try {
			stack = currentStack(options.dir);
		} catch (err) {
			console.error(pc.red(err instanceof Error ? err.message : String(err)));
			process.exit(1);
		}

		if (!stack.input.services.includes(serviceId)) {
			const reason = stack.serviceIds.includes(serviceId)
				? `Service "${serviceId}" was added as a dependency of another service; remove that service instead`
				: `Service "${serviceId}" is not in the stack`;
			if (parentJson.json) console.log(JSON.stringify({ error: reason }));
			else console.log(pc.yellow(`${reason}.`));
			return;
		}

		if (getServiceById(serviceId)?.mandatory) {
			console.error(pc.red(`Cannot remove "${serviceId}": it is mandatory.`));
			process.exit(1);
		}

		const input = {
			...stack.input,
			services: stack.input.services.filter((id) => id !== serviceId),
		};
		// Other settings (proxy, monitoring, skill packs, other services) may still pull it in.
		const after = resolve({
			services: input.services,
			skillPacks: input.skillPacks,
			aiProviders: input.aiProviders,
			primaryFramework: input.primaryFramework,
			proxy: input.proxy,
			gpu: input.gpu,
			monitoring: input.monitoring,
		});
		const still = after.services.find((s) => s.definition.id === serviceId);
		if (still) {
			const why =
				after.addedDependencies.find((d) => d.service === serviceId)?.reason ??
				`added by ${still.addedBy}`;
			const reason = `Cannot remove "${serviceId}": the stack still needs it (${why}). Change that setting first.`;
			if (parentJson.json) console.log(JSON.stringify({ error: reason }));
			else console.error(pc.red(reason));
			process.exit(1);
		}

		if (!parentJson.json) console.log(pc.cyan(`Removing ${serviceId} from stack...`));
		const { result, lock } = await regenerate(options.dir, input, "remove", { ref: serviceId });

		if (parentJson.json) {
			console.log(
				JSON.stringify({
					removed: serviceId,
					serviceCount: result.metadata.serviceCount,
					stackHash: lock.stackHash,
				}),
			);
		} else {
			console.log(
				pc.green(`\nRemoved ${serviceId}. Stack now has ${result.metadata.serviceCount} services.`),
			);
		}
	});

// ─── status command ────────────────────────────────────────────────────────
program
	.command("status")
	.description("Show the status of all services in the running stack")
	.option("--dir <path>", "Project directory (default: current directory)", ".")
	.action(async (options: { dir: string }) => {
		const { runStatus } = await import("./status.js");
		const parentJson = program.opts() as { json?: boolean };
		await runStatus({ dir: options.dir, json: parentJson.json });
	});

// ─── update command ────────────────────────────────────────────────────────
program
	.command("update")
	.description("Pull latest images and restart the stack")
	.option("--dir <path>", "Project directory (default: current directory)", ".")
	.option("--dry-run", "Show what would be updated without making changes")
	.action(async (options: { dir: string; dryRun?: boolean }) => {
		const { runUpdate } = await import("./update.js");
		const parentJson = program.opts() as { json?: boolean };
		await runUpdate({
			dir: options.dir,
			dryRun: options.dryRun,
			json: parentJson.json,
		});
	});

// ─── backup command ────────────────────────────────────────────────────────
const backupCmd = new Command("backup").description("Manage stack backups");

backupCmd
	.command("create")
	.description("Create a backup of the stack (PostgreSQL dump, Qdrant snapshot)")
	.option("--dir <path>", "Project directory (default: current directory)", ".")
	.option("--output <path>", "Output directory for the backup")
	.action(async (options: { dir: string; output?: string }) => {
		const { runBackupCreate } = await import("./backup.js");
		const parentJson = program.opts() as { json?: boolean };
		await runBackupCreate({
			dir: options.dir,
			output: options.output,
			json: parentJson.json,
		});
	});

backupCmd
	.command("restore")
	.description("Restore from a backup archive")
	.argument("<file>", "Path to the backup .tar.gz file")
	.option("--dir <path>", "Project directory (default: current directory)", ".")
	.action(async (file: string, options: { dir: string }) => {
		const { runBackupRestore } = await import("./backup.js");
		const parentJson = program.opts() as { json?: boolean };
		await runBackupRestore({ file, dir: options.dir, json: parentJson.json });
	});

backupCmd
	.command("list")
	.description("List available backups")
	.option("--dir <path>", "Project directory (default: current directory)", ".")
	.action(async (options: { dir: string }) => {
		const { runBackupList } = await import("./backup.js");
		const parentJson = program.opts() as { json?: boolean };
		await runBackupList({ dir: options.dir, json: parentJson.json });
	});

program.addCommand(backupCmd);

// ─── deploy command ─────────────────────────────────────────────────────────
const deployCmd = new Command("deploy")
	.description("Deploy a generated stack to Dokploy, Coolify or Agent37")
	.option("--dir <path>", "Project directory (default: current directory)", ".")
	.option(
		"--provider <name>",
		"Provider: dokploy, coolify or agent37 (omit for interactive selection)",
	)
	.option("--url <url>", "PaaS instance URL (e.g. https://dokploy.example.com); not for agent37")
	.option("--api-key <key>", "API key (agent37: or set AGENT37_API_KEY)")
	.option("--size <cpuxGB>", "agent37: VM size, 2x4, 4x8, 4x16 or 4x32 (default: from the stack)")
	.option(
		"--public-port <port...>",
		"agent37: open these ports to anyone with the link (default: private links only)",
	)
	.option("-y, --yes", "agent37: accept the cost of a new VM without asking")
	.action(
		async (own: {
			dir: string;
			provider?: string;
			url?: string;
			apiKey?: string;
			size?: string;
			publicPort?: string[];
			yes?: boolean;
		}) => {
			// The root command has --yes too, and takes it wherever it stands.
			const root = program.opts() as { json?: boolean; yes?: boolean };
			const { runDeploy, runDeployInteractive } = await import("./deploy.js");
			const { getDeployer } = await import("@better-openclaw/core");
			const publicPorts = own.publicPort?.map(Number);
			if (publicPorts?.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) {
				throw new Error("--public-port takes port numbers, e.g. --public-port 8080");
			}
			const common = {
				dir: own.dir,
				json: root.json,
				size: own.size,
				publicPorts,
				yes: own.yes ?? root.yes,
			};
			const instanceUrl =
				own.url ?? (own.provider ? getDeployer(own.provider)?.fixedUrl : undefined);
			const apiKey =
				own.apiKey ?? (own.provider === "agent37" ? process.env.AGENT37_API_KEY : undefined);
			if (own.provider && instanceUrl && apiKey) {
				await runDeploy({ ...common, provider: own.provider, instanceUrl, apiKey });
			} else if (root.json || !process.stdin.isTTY) {
				const missing = [
					!own.provider && "--provider",
					!instanceUrl && "--url",
					!apiKey && "--api-key",
				].filter(Boolean);
				const error = `Missing ${missing.join(", ")}. Without a terminal, deploy can't ask for them.`;
				if (root.json) console.log(JSON.stringify({ error }));
				else console.error(pc.red(error));
				process.exit(1);
			} else {
				await runDeployInteractive(common);
			}
		},
	);

program.addCommand(deployCmd);

// ─── verify / history / audit ───────────────────────────────────────────────
program
	.command("verify")
	.description(
		"Check that the stack still matches stack.lock.json: regenerates it, compares files on disk and checks the ledger",
	)
	.option("--dir <path>", "Project directory", ".")
	.option("--runtime", "Also check that running containers use the locked images")
	.action(async (options: { dir: string; runtime?: boolean }) => {
		const { runVerify } = await import("./integrity-commands.js");
		runVerify(options.dir, { runtime: options.runtime, json: program.opts().json });
	});

program
	.command("history")
	.description("List every recorded change to the stack (from .boc/ledger.jsonl)")
	.option("--dir <path>", "Project directory", ".")
	.action(async (options: { dir: string }) => {
		const { runHistory } = await import("./integrity-commands.js");
		runHistory(options.dir, { json: program.opts().json });
	});

const audit = program.command("audit").description("Audit trail tools");
audit
	.command("export")
	.description("Export the provenance ledger as JSON or CSV, for a SIEM or an auditor")
	.option("--dir <path>", "Project directory", ".")
	.option("--format <format>", "json or csv", "json")
	.option("-o, --output <file>", "Write to a file instead of stdout")
	.action(async (options: { dir: string; format?: string; output?: string }) => {
		const { runAuditExport } = await import("./integrity-commands.js");
		runAuditExport(options.dir, { ...options, json: program.opts().json });
	});

// ─── policy ─────────────────────────────────────────────────────────────────
const policyCmd = program.command("policy").description("Organisation policy for generated stacks");
policyCmd
	.command("init")
	.description("Write a strict starting policy to .boc/policy.yml")
	.option("--dir <path>", "Project directory", ".")
	.option("--force", "Replace an existing policy")
	.action(async (options: { dir: string; force?: boolean }) => {
		const { runPolicyInit } = await import("./policy-cli.js");
		runPolicyInit(options.dir, options);
	});
policyCmd
	.command("check")
	.description("Check the current stack against the policy")
	.option("--dir <path>", "Project directory", ".")
	.option("--policy <file>", "Policy file (default: BOC_POLICY or .boc/policy.yml)")
	.action(async (options: { dir: string; policy?: string }) => {
		const { runPolicyCheck } = await import("./policy-cli.js");
		runPolicyCheck(options.dir, { ...options, json: program.opts().json });
	});

// ─── agent test environments ────────────────────────────────────────────────
const envCmd = program
	.command("env")
	.description("Agent test environments: seed, save a baseline, score tasks, reset between runs");
envCmd
	.command("list")
	.description("Environments you can generate with --environment")
	.action(async () => {
		const { getAllEnvironments } = await import("@better-openclaw/core");
		const list = getAllEnvironments();
		if (program.opts().json)
			console.log(
				JSON.stringify(
					list.map((e) => ({
						id: e.id,
						name: e.name,
						description: e.description,
						tasks: e.tasks.map((t) => t.id),
					})),
				),
			);
		else for (const e of list) console.log(`${pc.cyan(e.id)}  ${e.name}: ${e.description}`);
	});
envCmd
	.command("seed")
	.description(
		"Load the environment's seed data into the running stack (once, before `env baseline`)",
	)
	.option("--dir <path>", "Project directory", ".")
	.action(async (options: { dir: string }) => {
		const { seedEnvironment } = await import("./env.js");
		const n = seedEnvironment(options.dir);
		console.log(pc.green(`Seeded (${n} step${n === 1 ? "" : "s"}).`));
	});
envCmd
	.command("baseline")
	.description(
		"Save the stack's current state (volumes and writable directories) as the starting point for resets",
	)
	.option("--dir <path>", "Project directory", ".")
	.action(async (options: { dir: string }) => {
		const { createBaseline } = await import("./env.js");
		const b = createBaseline(options.dir);
		if (program.opts().json) console.log(JSON.stringify(b));
		else
			console.log(
				pc.green(`Baseline saved: ${b.volumes.length} volumes, ${b.paths.length} directories.`),
			);
	});
envCmd
	.command("reset")
	.description("Put the stack back to its baseline and wait until it's healthy")
	.option("--dir <path>", "Project directory", ".")
	.option(
		"--wait-timeout <seconds>",
		"How long to wait for health checks",
		(v) => Number.parseInt(v, 10),
		600,
	)
	.action(async (options: { dir: string; waitTimeout: number }) => {
		const { resetEnvironment } = await import("./env.js");
		const r = resetEnvironment(options.dir, { waitTimeout: options.waitTimeout });
		if (program.opts().json) console.log(JSON.stringify({ seconds: r.seconds }));
		else
			console.log(
				pc.green(`Reset to the baseline of ${r.baseline.createdAt} in ${r.seconds.toFixed(1)} s.`),
			);
	});
envCmd
	.command("tasks")
	.description("The tasks to give the agent")
	.option("--dir <path>", "Project directory", ".")
	.action(async (options: { dir: string }) => {
		const { readManifest } = await import("./env.js");
		const m = readManifest(options.dir);
		if (program.opts().json)
			console.log(JSON.stringify(m.tasks.map((t) => ({ id: t.id, prompt: t.prompt }))));
		else for (const t of m.tasks) console.log(`${pc.cyan(t.id)}\n  ${t.prompt}\n`);
	});
envCmd
	.command("check")
	.description(
		"Score tasks against the stack's current state (exit code 1 unless every task passes)",
	)
	.argument("[tasks...]", "Task ids (default: all)")
	.option("--dir <path>", "Project directory", ".")
	.action(async (tasks: string[], options: { dir: string }) => {
		const { checkEnvironment } = await import("./env.js");
		const r = checkEnvironment(options.dir, tasks);
		if (program.opts().json) console.log(JSON.stringify(r));
		else {
			for (const t of r.tasks) {
				const err = t.checks.find((c) => c.error)?.error;
				console.log(
					`${t.passed ? pc.green("pass") : pc.red("fail")}  ${t.id}${err ? pc.dim(`  (${err})`) : ""}`,
				);
			}
			console.log(pc.bold(`${r.passed}/${r.total} tasks passed`));
		}
		if (r.passed !== r.total) process.exitCode = 1;
	});

// ─── snapshots, rollback, fork ──────────────────────────────────────────────
const snapshotCmd = program
	.command("snapshot")
	.description("Copy the stack's Docker volumes, for rollback with data and for forks");
snapshotCmd
	.command("create")
	.description("Stop the stack, archive every named volume to .boc/snapshots/<id>, start it again")
	.option("--dir <path>", "Project directory", ".")
	.option("--id <id>", "Snapshot id (default: snap-<timestamp>)")
	.action(async (options: { dir: string; id?: string }) => {
		const { createSnapshot } = await import("./snapshots.js");
		const { readLedgerEntries, readLock } = await import("./stack-record.js");
		const m = createSnapshot(options.dir, {
			id: options.id,
			stackHash: readLock(options.dir)?.stackHash,
			revision: readLedgerEntries(options.dir).at(-1)?.seq,
		});
		if (program.opts().json) console.log(JSON.stringify(m));
		else console.log(pc.green(`Snapshot ${m.id}: ${m.volumes.length} volumes.`));
	});
snapshotCmd
	.command("list")
	.option("--dir <path>", "Project directory", ".")
	.action(async (options: { dir: string }) => {
		const { listSnapshots } = await import("./snapshots.js");
		const list = listSnapshots(options.dir);
		if (program.opts().json) console.log(JSON.stringify(list, null, 2));
		else if (list.length === 0) console.log(pc.yellow("No snapshots."));
		else
			for (const s of list)
				console.log(
					`${pc.cyan(s.id)}  ${s.createdAt}  revision ${s.revision ?? "?"}  ${s.volumes.length} volumes`,
				);
	});

program
	.command("rollback")
	.description(
		"Return the stack to an earlier revision (see `history`). Config only by default; --with-data also restores volumes",
	)
	.requiredOption("--to <revision>", "Revision number from `history`")
	.option("--dir <path>", "Project directory", ".")
	.option("--with-data <snapshot-id>", "Also restore volumes from this snapshot")
	.option("--force", "Roll back config even when a data-holding service changes image")
	.option("--up", "Run docker compose up -d afterwards")
	.action(
		async (options: {
			dir: string;
			to: string;
			withData?: string;
			force?: boolean;
			up?: boolean;
		}) => {
			const { runRollback } = await import("./revisions.js");
			try {
				await runRollback(options.dir, { ...options, json: program.opts().json });
			} catch (err) {
				console.error(pc.red(err instanceof Error ? err.message : String(err)));
				process.exit(1);
			}
		},
	);

program
	.command("fork")
	.description("Copy a stack into a new one with fresh secrets and its own volumes")
	.argument("<source>", "Existing stack directory")
	.argument("<destination>", "New stack directory")
	.option("--name <project>", "Project name for the fork (default: destination folder name)")
	.option("--from <revision>", "Fork an earlier revision instead of the current one")
	.option("--with-data <snapshot-id>", "Copy volumes from a snapshot of the source")
	.option("--force", "Write into a non-empty destination")
	.action(
		async (
			source: string,
			destination: string,
			options: { name?: string; from?: string; withData?: string; force?: boolean },
		) => {
			const { runFork } = await import("./revisions.js");
			try {
				await runFork(source, destination, { ...options, json: program.opts().json });
			} catch (err) {
				console.error(pc.red(err instanceof Error ? err.message : String(err)));
				process.exit(1);
			}
		},
	);

// ─── scan, sign, secrets ────────────────────────────────────────────────────
program
	.command("scan")
	.description(
		"Scan every locked image for vulnerabilities with Trivy; fails above the policy's maxSeverity",
	)
	.option("--dir <path>", "Project directory", ".")
	.option("--fail-on <severity>", "Fail on this severity and above (LOW, MEDIUM, HIGH, CRITICAL)")
	.option("--sbom", "Also write a CycloneDX SBOM per image to .boc/sbom/")
	.option("--policy <file>", "Policy file (default: BOC_POLICY or .boc/policy.yml)")
	.action(async (options: { dir: string; failOn?: string; sbom?: boolean; policy?: string }) => {
		const { runScan } = await import("./scan.js");
		try {
			runScan(options.dir, { ...options, json: program.opts().json });
		} catch (err) {
			console.error(pc.red(err instanceof Error ? err.message : String(err)));
			process.exit(1);
		}
	});

// "sign" and "anchor" are commands with subcommands that share option names
// (--dir, --key, --rpc). Commander gives such an option to the parent wherever it
// stands, so the subcommands read the merged options; their own hold only defaults.
const signCmd = program
	.command("sign")
	.description("Sign new ledger entries with cosign (keyless via Sigstore, or --key)")
	.option("--dir <path>", "Project directory", ".")
	.option("--key <key>", "cosign key file or KMS URI (default: keyless)")
	.action(async (options: { dir: string; key?: string }) => {
		const { runSign } = await import("./sign.js");
		try {
			runSign(options.dir, { ...options, json: program.opts().json });
		} catch (err) {
			console.error(pc.red(err instanceof Error ? err.message : String(err)));
			process.exit(1);
		}
	});
signCmd
	.command("verify")
	.description("Check every ledger entry's signature")
	.option("--dir <path>", "Project directory", ".")
	.option("--key <key>", "Public key or KMS URI")
	.option("--identity <identity>", "Expected signer identity, for keyless signatures")
	.option("--issuer <issuer>", "Expected OIDC issuer, for keyless signatures")
	.action(async (_own, cmd: Command) => {
		const options = cmd.optsWithGlobals<{
			dir: string;
			key?: string;
			identity?: string;
			issuer?: string;
		}>();
		const { runSignVerify } = await import("./sign.js");
		try {
			runSignVerify(options.dir, { ...options, json: program.opts().json });
		} catch (err) {
			console.error(pc.red(err instanceof Error ? err.message : String(err)));
			process.exit(1);
		}
	});

const secretsCmd = program
	.command("secrets")
	.description("Keep the stack's secrets in HashiCorp Vault instead of .env");
for (const [name, desc] of [
	["push", "Copy secret values from .env to Vault (KV v2); --scrub blanks them in .env"],
	["pull", "Fill .env's secret values from Vault (writes .env with mode 0600)"],
] as const) {
	const cmd = secretsCmd
		.command(name)
		.description(desc)
		.option("--dir <path>", "Project directory", ".")
		.option("--vault-addr <url>", "Vault address (default: VAULT_ADDR); token from VAULT_TOKEN")
		.option("--mount <mount>", "KV v2 mount", "secret")
		.option("--path <path>", "Secret path (default: better-openclaw/<folder>)");
	if (name === "push") cmd.option("--scrub", "Blank the secret values in .env after pushing");
	cmd.action(
		async (options: {
			dir: string;
			vaultAddr?: string;
			mount?: string;
			path?: string;
			scrub?: boolean;
		}) => {
			const mod = await import("./secrets.js");
			const fn = name === "push" ? mod.runSecretsPush : mod.runSecretsPull;
			try {
				await fn(options.dir, { ...options, addr: options.vaultAddr, json: program.opts().json });
			} catch (err) {
				console.error(pc.red(err instanceof Error ? err.message : String(err)));
				process.exit(1);
			}
		},
	);
}

// ─── anchor ─────────────────────────────────────────────────────────────────
const anchorCmd = program
	.command("anchor")
	.description(
		"Timestamp the newest ledger entry: on Bitcoin with OpenTimestamps (default; free, final in hours) or on Solana with --solana (final in seconds, costs a transaction fee)",
	)
	.option("--dir <path>", "Project directory", ".")
	.option("--seq <n>", "Anchor this entry instead of the newest")
	.option("--calendar <url...>", "OpenTimestamps calendar(s) to use, in order")
	.option("--solana", "Anchor in a Solana memo transaction instead")
	.option(
		"--cluster <cluster>",
		"With --solana: devnet (default), testnet, mainnet-beta or localnet",
	)
	.option("--rpc <url>", "With --solana: RPC URL (overrides --cluster's default)")
	.option(
		"--keypair <path>",
		"With --solana: Solana CLI keypair file (default ~/.config/solana/id.json)",
	)
	.action(
		async (options: {
			dir: string;
			seq?: string;
			calendar?: string[];
			solana?: boolean;
			cluster?: string;
			rpc?: string;
			keypair?: string;
		}) => {
			const { runAnchor, runAnchorSolana } = await import("./anchor.js");
			try {
				if (options.solana)
					await runAnchorSolana(options.dir, { ...options, json: program.opts().json });
				else await runAnchor(options.dir, { ...options, json: program.opts().json });
			} catch (err) {
				console.error(pc.red(err instanceof Error ? err.message : String(err)));
				process.exit(1);
			}
		},
	);
anchorCmd
	.command("verify")
	.description("Check Solana anchors against the chain and list OpenTimestamps proofs")
	.option("--dir <path>", "Project directory", ".")
	.option("--rpc <url>", "RPC URL (default: each anchor's cluster)")
	.action(async (_own, cmd: Command) => {
		const options = cmd.optsWithGlobals<{ dir: string; rpc?: string }>();
		const { runAnchorVerify } = await import("./anchor.js");
		try {
			await runAnchorVerify(options.dir, { ...options, json: program.opts().json });
		} catch (err) {
			console.error(pc.red(err instanceof Error ? err.message : String(err)));
			process.exit(1);
		}
	});
anchorCmd
	.command("list")
	.option("--dir <path>", "Project directory", ".")
	.action(async (_own, cmd: Command) => {
		const options = cmd.optsWithGlobals<{ dir: string }>();
		const { listAnchors } = await import("./anchor.js");
		const list = listAnchors(options.dir);
		if (program.opts().json) console.log(JSON.stringify(list));
		else if (list.length === 0) console.log(pc.yellow("No anchors yet."));
		else
			for (const a of list)
				console.log(
					a.kind === "solana"
						? `entry ${a.seq}  solana ${a.cluster ?? "?"} ${a.signature ?? "?"}${a.pending ? " (pending)" : ""}`
						: `entry ${a.seq}  opentimestamps ${a.path}`,
				);
	});

// ─── completion command ─────────────────────────────────────────────────────
program
	.command("completion")
	.description("Generate shell completion script")
	.argument("<shell>", "Shell type: bash, zsh, or fish")
	.action(async (shell: string) => {
		const { generateBashCompletion, generateZshCompletion, generateFishCompletion } = await import(
			"./completions.js"
		);

		switch (shell) {
			case "bash":
				console.log(generateBashCompletion());
				break;
			case "zsh":
				console.log(generateZshCompletion());
				break;
			case "fish":
				console.log(generateFishCompletion());
				break;
			default:
				console.error(pc.red(`Unknown shell: "${shell}". Supported: bash, zsh, fish`));
				console.error(pc.dim("\nUsage:"));
				console.error(pc.dim("  create-better-openclaw completion bash >> ~/.bashrc"));
				console.error(pc.dim("  create-better-openclaw completion zsh >> ~/.zshrc"));
				console.error(
					pc.dim(
						"  create-better-openclaw completion fish > ~/.config/fish/completions/create-better-openclaw.fish",
					),
				);
				process.exit(1);
		}
	});

program.parse();
