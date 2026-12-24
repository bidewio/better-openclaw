import { homedir } from "node:os";
import { join } from "node:path";
import type {
	DeploymentType,
	GenerationInput,
	OpenclawInstallMethod,
	Platform,
	Preset,
	ProxyType,
	ServiceDefinition,
	SkillPack,
} from "@better-openclaw/core";
import {
	analyticsDisabled,
	buildAnalyticsPayload,
	DeployTargetSchema,
	formatPortConflicts,
	generate,
	getAllEnvironments,
	getAllPresets,
	getAllServices,
	getAllSkillPacks,
	getEnvironmentById,
	getPresetById,
	getServiceById,
	getSkillPackById,
	OperationsLogger,
	SandboxProviderSchema,
	scanPortConflicts,
	trackAnalytics,
	VpsProviderSchema,
} from "@better-openclaw/core";
import { FileSink } from "@better-openclaw/core/logger/sinks/file-sink";
import pc from "picocolors";
import { adoptPolicy, enforcePolicy, PolicyViolationError, printViolations } from "./policy-cli.js";
import { planPorts, runsElsewhere } from "./ports.js";
import { recordStack } from "./stack-record.js";
import { writeProject } from "./writer.js";

export interface NonInteractiveOptions {
	projectDirectory?: string;
	services?: string;
	skills?: string;
	preset?: string;
	environment?: string;
	proxy?: string;
	proxyHttpPort?: number;
	proxyHttpsPort?: number;
	aiProviders?: string;
	domain?: string;
	gpu?: boolean;
	monitoring?: boolean;
	deployment?: string;
	deploymentType?: string;
	platform?: string;
	force?: boolean;
	dryRun?: boolean;
	yes?: boolean;
	outputFormat?: string;
	json?: boolean;
	image?: string;
	llm?: string;
	hardened?: boolean;
	/** With a proxy, publish only the proxy's ports. */
	proxyOnlyPorts?: boolean;
	deployTarget?: string;
	vpsProvider?: string;
	sandboxProvider?: string;
	openclawInstall?: string;
	/** Keep every defined host port, even ones busy on this machine. */
	reproducible?: boolean;
	/** Policy file to enforce; defaults to BOC_POLICY or <project>/.boc/policy.yml. */
	policy?: string;
}

/**
 * Runs the CLI in non-interactive mode.
 *
 * Supports:
 * - `--preset <name>` to use a predefined stack
 * - `--services <ids>` to specify services directly
 * - `--yes` to use defaults (minimal preset)
 * - `--dry-run` to preview without writing
 */
export async function runNonInteractive(options: NonInteractiveOptions): Promise<void> {
	let serviceIds: string[] = [];
	let skillPackIds: string[] = [];

	// Resolve project directory
	const projectDir = options.projectDirectory ?? "my-openclaw-stack";

	let presetProviders: string[] | undefined;
	// If a preset is specified, load it
	if (options.preset) {
		const preset = getPresetById(options.preset);
		if (!preset) {
			const available = getAllPresets()
				.map((p: Preset) => p.id)
				.join(", ");
			throw new Error(`Unknown preset: "${options.preset}". Available presets: ${available}`);
		}
		serviceIds = [...preset.services];
		skillPackIds = [...preset.skillPacks];
		presetProviders = preset.aiProviders;
		console.log(pc.cyan(`Using preset: ${preset.name}`));
		console.log(pc.dim(preset.description));
	}

	// Parse comma-separated service IDs (merge with preset if both given)
	if (options.services) {
		const parsed = options.services
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);

		// Validate each service ID
		for (const id of parsed) {
			if (!getServiceById(id)) {
				const available = getAllServices()
					.map((s: ServiceDefinition) => s.id)
					.join(", ");
				throw new Error(`Unknown service: "${id}". Available services: ${available}`);
			}
		}

		serviceIds = [...new Set([...serviceIds, ...parsed])];
	}

	// Parse comma-separated skill pack IDs
	if (options.skills) {
		const parsed = options.skills
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);

		for (const id of parsed) {
			if (!getSkillPackById(id)) {
				const available = getAllSkillPacks()
					.map((p: SkillPack) => p.id)
					.join(", ");
				throw new Error(`Unknown skill pack: "${id}". Available skill packs: ${available}`);
			}
		}

		skillPackIds = [...new Set([...skillPackIds, ...parsed])];
	}

	if (options.environment && !getEnvironmentById(options.environment)) {
		const available = getAllEnvironments()
			.map((e) => e.id)
			.join(", ");
		throw new Error(`Unknown environment: "${options.environment}". Available: ${available}`);
	}

	// If --yes with no preset or services, use minimal defaults
	if (options.yes && serviceIds.length === 0 && !options.preset) {
		const minimal = getPresetById("minimal");
		if (minimal) {
			serviceIds = [...minimal.services];
			skillPackIds = [...minimal.skillPacks];
			console.log(pc.cyan("Using minimal preset (default with --yes)"));
		}
	}

	// Validate proxy type
	const proxy = (options.proxy ?? "none") as ProxyType;
	if (!["none", "caddy", "traefik"].includes(proxy)) {
		throw new Error(`Invalid proxy type: "${options.proxy}". Valid options: none, caddy, traefik`);
	}

	// Validate deployment type
	const deploymentType = (options.deploymentType ?? "docker") as DeploymentType;
	if (!["docker", "bare-metal"].includes(deploymentType)) {
		throw new Error(
			`Invalid deployment type: "${options.deploymentType}". Valid options: docker, bare-metal`,
		);
	}

	// Validate platform
	const validPlatforms =
		deploymentType === "docker"
			? ["linux/amd64", "linux/arm64"]
			: ["linux/amd64", "linux/arm64", "windows/amd64", "macos/amd64", "macos/arm64"];
	const platform = (options.platform ?? "linux/amd64") as Platform;
	if (!validPlatforms.includes(platform)) {
		throw new Error(
			`Invalid platform: "${options.platform}". Valid options: ${validPlatforms.join(", ")}`,
		);
	}

	// Parse AI providers - the preset's, else OpenAI like the wizard does
	let aiProvidersList = options.aiProviders
		? options.aiProviders.split(",").map((p) => p.trim())
		: (presetProviders ?? ["openai"]);

	// --llm shortcut: sets the AI provider and auto-adds ollama service if needed
	if (options.llm) {
		const llmProvider = options.llm.toLowerCase();
		aiProvidersList = [llmProvider];

		if (llmProvider === "ollama" && !serviceIds.includes("ollama")) {
			serviceIds.push("ollama");
			if (!options.json) {
				console.log(pc.cyan("Auto-adding Ollama service for local LLM support"));
			}
		}
	}

	// Validate image variant
	const validImages = ["official", "coolify", "alpine"];
	const imageVariant = options.image ?? "official";
	if (!validImages.includes(imageVariant)) {
		throw new Error(
			`Invalid image variant: "${options.image}". Valid options: ${validImages.join(", ")}`,
		);
	}

	// Validate OpenClaw install method
	const validInstallMethods = ["docker", "direct"];
	const openclawInstallMethod = (options.openclawInstall ?? "docker") as OpenclawInstallMethod;
	if (!validInstallMethods.includes(openclawInstallMethod)) {
		throw new Error(
			`Invalid OpenClaw install method: "${options.openclawInstall}". Valid options: ${validInstallMethods.join(", ")}`,
		);
	}

	// Busy host ports: moved by default for a stack that runs here, never moved
	// with --reproducible, and never checked for a stack that runs elsewhere.
	const selectedServiceDefs = serviceIds
		.map((id) => getServiceById(id))
		.filter((s): s is ServiceDefinition => s !== undefined);

	const remote = runsElsewhere(options.deployTarget, options.deployment);
	const portReassignments = remote
		? new Map<string, Map<number, number>>()
		: await scanPortConflicts(selectedServiceDefs);
	const conflicts = formatPortConflicts(selectedServiceDefs, portReassignments);
	const { portOverrides, reason: portPlan } = planPorts({
		reassignments: portReassignments,
		reproducible: options.reproducible === true,
		remote,
	});

	if (conflicts.length > 0 && !options.json) {
		if (portPlan === "reassigned") {
			console.log(pc.yellow("\n⚠️  Port conflicts detected:"));
			for (const c of conflicts) {
				console.log(pc.dim(`   ${c.serviceId}: port ${c.port} → ${c.suggestedPort}`));
			}
			console.log(
				pc.dim("   Auto-reassigning to available ports (use --reproducible to keep them)...\n"),
			);
		} else {
			console.log(
				pc.yellow(
					"\n⚠️  These ports are busy on this machine and were kept as defined (--reproducible):",
				),
			);
			for (const c of conflicts) {
				console.log(pc.dim(`   ${c.serviceId}: port ${c.port}`));
			}
			console.log(pc.dim("   Free them before starting the stack here.\n"));
		}
	}

	// Build generation input
	const input: GenerationInput = {
		projectName: projectDir,
		services: serviceIds,
		skillPacks: skillPackIds,
		aiProviders: aiProvidersList as GenerationInput["aiProviders"],
		gsdRuntimes: [],
		notificationProviders: [],
		proxy,
		proxyHttpPort: options.proxyHttpPort,
		proxyHttpsPort: options.proxyHttpsPort,
		portOverrides,
		domain: options.domain,
		gpu: options.gpu ?? false,
		platform,
		deployment: (options.deployment ?? "local") as "local" | "vps" | "homelab" | "clawexa",
		deploymentType,
		generateSecrets: true,
		openclawVersion: "latest",
		monitoring: options.monitoring ?? false,
		openclawImage: imageVariant as "official" | "coolify" | "alpine",
		openclawInstallMethod,
		hardened: options.hardened ?? true,
		proxyOnlyPorts: options.proxyOnlyPorts,
		deployTarget: DeployTargetSchema.parse(options.deployTarget ?? "local"),
		vpsProvider: options.vpsProvider ? VpsProviderSchema.parse(options.vpsProvider) : undefined,
		sandboxProvider: options.sandboxProvider
			? SandboxProviderSchema.parse(options.sandboxProvider)
			: undefined,
		environment: options.environment,
	};

	if (!options.json) {
		console.log("");
		console.log(pc.bold("Generating stack..."));
		console.log(pc.dim(`  Services: ${serviceIds.length > 0 ? serviceIds.join(", ") : "(none)"}`));
		console.log(
			pc.dim(`  Skill packs: ${skillPackIds.length > 0 ? skillPackIds.join(", ") : "(none)"}`),
		);
		console.log(pc.dim(`  Proxy: ${proxy}`));
		console.log(pc.dim(`  Deployment: ${deploymentType}`));
		console.log(pc.dim(`  Platform: ${platform}`));
		if (options.domain) {
			console.log(pc.dim(`  Domain: ${options.domain}`));
		}
		if (options.gpu) {
			console.log(pc.dim(`  GPU: enabled`));
		}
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

	// Generate
	const result = generate(input, { logger });

	// Organisation policy: checked before anything is written.
	let policyOutcome: ReturnType<typeof enforcePolicy>;
	try {
		policyOutcome = enforcePolicy(projectDir, input, result, options.policy);
	} catch (err) {
		if (err instanceof PolicyViolationError) {
			if (options.json) console.log(JSON.stringify({ error: err.message, policy: err.outcome }));
			else printViolations(err.outcome, { blocked: true });
			process.exit(1);
		}
		throw err;
	}

	// Fire-and-forget analytics tracking
	const analyticsPayload = buildAnalyticsPayload(input, result.metadata, "cli", options.preset);
	trackAnalytics(analyticsPayload);

	if (options.json) {
		console.log(
			JSON.stringify({
				directory: projectDir,
				files: Object.keys(result.files),
				metadata: result.metadata,
			}),
		);
		if (!options.dryRun) {
			await writeProject(projectDir, result.files, {
				dryRun: false,
				force: options.force,
				outputFormat: options.outputFormat,
				logger,
				afterWrite: () => {
					adoptPolicy(projectDir, options.policy);
					recordStack(projectDir, input, result, "generate", { policy: policyOutcome });
				},
			});
		}
		return;
	}

	// Write files or dry-run
	await writeProject(projectDir, result.files, {
		dryRun: options.dryRun,
		force: options.force,
		outputFormat: options.outputFormat,
		logger,
		afterWrite: () => {
			adoptPolicy(projectDir, options.policy);
			recordStack(projectDir, input, result, "generate", { policy: policyOutcome });
		},
	});

	// Summary
	if (!options.dryRun) {
		console.log("");
		console.log(pc.green(pc.bold("Stack generated successfully!")));
		console.log("");
		console.log(`  ${pc.cyan("Directory:")}  ${projectDir}`);
		console.log(`  ${pc.cyan("Services:")}   ${result.metadata.serviceCount}`);
		console.log(`  ${pc.cyan("Skills:")}     ${result.metadata.skillCount}`);
		console.log(`  ${pc.cyan("Memory:")}     ~${result.metadata.estimatedMemoryMB}MB`);
		console.log("");
		console.log("Next steps:");
		console.log(pc.dim(`  cd ${projectDir}`));
		if (openclawInstallMethod === "direct") {
			console.log(pc.dim("  ./scripts/install-openclaw.sh  # install OpenClaw on host"));
			console.log(pc.dim("  docker compose up -d  # start companion services"));
		} else if (deploymentType === "bare-metal") {
			console.log(pc.dim(platform === "windows/amd64" ? "  .\\install.ps1" : "  ./install.sh"));
		} else {
			console.log(pc.dim("  docker compose up -d"));
		}

		console.log("");
		console.log(
			pc.dim("Would rather not run this yourself? We can host and operate it: bachir@bidew.io"),
		);

		if (!analyticsDisabled()) {
			console.log("");
			console.log(
				pc.dim(
					"Anonymous usage data (services, preset, counts) is sent to guide what gets built next.\n" +
						"No paths, hostnames, secrets, or personal data. Opt out with DISABLE_ANALYTICS=true.",
				),
			);
		}
	}
}
