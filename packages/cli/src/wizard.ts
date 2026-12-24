import { homedir } from "node:os";
import { join } from "node:path";
import type {
	AgentFramework,
	GenerationInput,
	Preset,
	ServiceDefinition,
	SkillPack,
} from "@better-openclaw/core";
import {
	analyticsDisabled,
	buildAnalyticsPayload,
	formatPortConflicts,
	generate,
	getAllFrameworks,
	getAllPresets,
	getAllServices,
	getAllSkillPacks,
	getCompatibleSkillPacks,
	OperationsLogger,
	resolve,
	SERVICE_CATEGORIES,
	scanPortConflicts,
	trackAnalytics,
} from "@better-openclaw/core";
import { FileSink } from "@better-openclaw/core/logger/sinks/file-sink";
import {
	cancel,
	confirm,
	groupMultiselect,
	intro,
	isCancel,
	multiselect,
	note,
	outro,
	select,
	spinner,
	text,
} from "@clack/prompts";
import pc from "picocolors";
import { adoptPolicy, enforcePolicy, PolicyViolationError, printViolations } from "./policy-cli.js";
import { planPorts } from "./ports.js";
import { recordStack } from "./stack-record.js";
import { writeProject } from "./writer.js";

/**
 * Guard that handles @clack/prompts cancel signals.
 * Every prompt returns `T | symbol` where symbol indicates cancellation.
 * This function narrows the type and exits gracefully on cancel.
 */
function ensureNotCancelled<T>(value: T): Exclude<T, symbol> {
	if (isCancel(value)) {
		cancel("Operation cancelled.");
		process.exit(0);
	}
	return value as Exclude<T, symbol>;
}

/**
 * Interactive wizard for scaffolding an OpenClaw stack.
 *
 * 8-step flow:
 *  1. Project setup (directory name, deployment target)
 *  2. Service selection (grouped by category)
 *  3. Auto-dependency resolution (confirm auto-added services)
 *  4. Skill pack selection (filtered by compatible packs)
 *  5. Networking & security (proxy, domain, GPU, secrets)
 *  6. Review summary
 *  7. Generation with spinner
 *  8. Outro with next steps
 */
export async function runWizard(
	initialProjectDir?: string,
	opts: { policy?: string } = {},
): Promise<void> {
	intro(pc.bgCyan(pc.black(" create-better-openclaw ")));

	// ── Step 1: Project Setup ─────────────────────────────────────────────────

	const projectDir = ensureNotCancelled(
		await text({
			message: "Project directory name:",
			placeholder: "my-openclaw-stack",
			initialValue: initialProjectDir ?? "",
			validate(value: string | undefined) {
				if (value === undefined || !value.trim().length) {
					return "Project directory is required.";
				}
				if (!/^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/.test(value.trim())) {
					return "Must be lowercase alphanumeric with hyphens (e.g. my-stack).";
				}
				return undefined;
			},
		}),
	);

	const deployment = ensureNotCancelled(
		await select({
			message: "Deployment target:",
			options: [
				{ value: "local" as const, label: "Local / Docker Desktop", hint: "development & testing" },
				{ value: "vps" as const, label: "VPS / Cloud Server", hint: "production" },
				{ value: "homelab" as const, label: "Homelab", hint: "self-hosted on local hardware" },
			],
		}),
	);

	const deploymentType = ensureNotCancelled(
		await select({
			message: "Deployment type:",
			options: [
				{ value: "docker" as const, label: "Docker", hint: "compose + start scripts" },
				{
					value: "bare-metal" as const,
					label: "Bare metal (VPS / computer)",
					hint: "includes platform-specific installer script",
				},
			],
		}),
	);

	// ── Primary Agent Framework ──────────────────────────────────────────────

	const allFrameworks = getAllFrameworks().filter((fw) => fw.canBePrimary);
	const primaryFramework = ensureNotCancelled(
		await select({
			message: "Primary agent framework:",
			options: allFrameworks.map((fw) => ({
				value: fw.id as AgentFramework,
				label: `${fw.icon} ${fw.name}`,
				hint: fw.description,
			})),
		}),
	);

	// ── Companion Frameworks (optional) ──────────────────────────────────────

	const companionFrameworks: AgentFramework[] = [];
	const companionOptions = getAllFrameworks().filter(
		(fw) => fw.canBeCompanion && fw.id !== primaryFramework,
	);
	if (companionOptions.length > 0) {
		const addCompanions = ensureNotCancelled(
			await confirm({
				message: "Add companion agent frameworks alongside the primary?",
				initialValue: false,
			}),
		);
		if (addCompanions) {
			const selected = ensureNotCancelled(
				await multiselect({
					message: "Select companion frameworks:",
					options: companionOptions.map((fw) => ({
						value: fw.id as AgentFramework,
						label: `${fw.icon} ${fw.name}`,
						hint: fw.description,
					})),
					required: false,
				}),
			);
			companionFrameworks.push(...(selected as AgentFramework[]));
		}
	}

	// ── Install Method ──────────────────────────────────────────────────────

	let openclawInstallMethod: "docker" | "direct" = "docker";
	if (primaryFramework === "openclaw") {
		openclawInstallMethod = ensureNotCancelled(
			await select({
				message: "How would you like to install OpenClaw itself?",
				options: [
					{
						value: "docker" as const,
						label: "Docker (container)",
						hint: "runs alongside your services in Docker",
					},
					{
						value: "direct" as const,
						label: "Direct install (host)",
						hint: "installs on host via curl — no Docker needed for OpenClaw",
					},
				],
			}),
		);
	}

	const platformOptions =
		deploymentType === "docker"
			? [
					{ value: "linux/amd64" as const, label: "Linux (amd64)" },
					{ value: "linux/arm64" as const, label: "Linux (arm64)" },
				]
			: [
					{ value: "linux/amd64" as const, label: "Linux (amd64)" },
					{ value: "linux/arm64" as const, label: "Linux (arm64)" },
					{ value: "windows/amd64" as const, label: "Windows" },
					{ value: "macos/amd64" as const, label: "macOS (Intel)" },
					{ value: "macos/arm64" as const, label: "macOS (Apple Silicon)" },
				];

	const platform = ensureNotCancelled(
		await select({
			message: "Platform:",
			options: platformOptions,
		}),
	);

	// ── Image Variant (only when Docker install + OpenClaw primary) ─────────

	let openclawImage: "official" | "coolify" | "alpine" = "official";
	if (primaryFramework === "openclaw" && openclawInstallMethod === "docker") {
		openclawImage = ensureNotCancelled(
			await select({
				message: "OpenClaw Docker image variant:",
				options: [
					{
						value: "official" as const,
						label: "Official",
						hint: "ghcr.io/openclaw/openclaw — minimal, most stable",
					},
					{
						value: "coolify" as const,
						label: "Coolify",
						hint: "coollabsio/openclaw — batteries-included (Linuxbrew, Go, uv, browser)",
					},
					{
						value: "alpine" as const,
						label: "Alpine",
						hint: "alpine/openclaw — auto-updates daily",
					},
				],
			}),
		);
	}

	// ── Step 2: Build Method & Service Selection ──────────────────────────────

	const buildMethod = ensureNotCancelled(
		await select({
			message: "How would you like to build your stack?",
			options: [
				{ value: "preset", label: "Start from a preset", hint: "recommended" },
				{ value: "custom", label: "Custom build", hint: "select individual services" },
			],
		}),
	);

	const allServices = getAllServices();
	let serviceIds: string[] = [];
	let preset: Preset | undefined;

	if (buildMethod === "preset") {
		const allPresets = getAllPresets();
		const presetId = ensureNotCancelled(
			await select({
				message: "Select a preset:",
				options: allPresets.map((p: Preset) => ({
					value: p.id,
					label: p.name,
					hint: p.description,
				})),
			}),
		);
		preset = allPresets.find((p: Preset) => p.id === presetId);
		if (preset) {
			serviceIds = [...preset.services];
		}
	} else {
		// Build grouped options for groupMultiselect
		const serviceGroups: Record<string, { value: string; label: string; hint?: string }[]> = {};

		for (const cat of SERVICE_CATEGORIES) {
			const services = allServices.filter((s: ServiceDefinition) => s.category === cat.id);
			if (services.length === 0) continue;
			serviceGroups[`${cat.icon} ${cat.name}`] = services.map((s: ServiceDefinition) => ({
				value: s.id,
				label: s.name,
				hint: s.description,
			}));
		}

		const selectedServices = ensureNotCancelled(
			await groupMultiselect({
				message: "Select companion services:",
				options: serviceGroups,
				required: false,
			}),
		);

		serviceIds = (selectedServices as string[]).filter(Boolean);
	}

	// ── Step 3: Auto-Dependency Resolution ────────────────────────────────────

	const resolved = resolve({
		services: serviceIds,
		skillPacks: [],
		proxy: "none",
		gpu: false,
		platform: "linux/amd64",
		monitoring: false,
	});

	let finalServiceIds = serviceIds;

	if (resolved.addedDependencies.length > 0) {
		const depList = resolved.addedDependencies
			.map(
				(d: { service: string; reason: string }) => `  ${pc.cyan(d.service)} - ${pc.dim(d.reason)}`,
			)
			.join("\n");

		note(
			`The following services will be auto-added as dependencies:\n\n${depList}`,
			"Auto-Dependencies",
		);

		const acceptDeps = ensureNotCancelled(
			await confirm({
				message: "Include these auto-dependencies?",
				initialValue: true,
			}),
		);

		if (acceptDeps) {
			finalServiceIds = [
				...new Set([
					...serviceIds,
					...resolved.addedDependencies.map((d: { service: string; reason: string }) => d.service),
				]),
			];
		}
	}

	// ── Step 3.5: Port Conflict Detection ─────────────────────────────────────

	// Gather full service definitions for all selected services
	const selectedServiceDefs = finalServiceIds
		.map((id) => allServices.find((s: ServiceDefinition) => s.id === id))
		.filter((s): s is ServiceDefinition => s !== undefined);

	// Scan for port conflicts
	const portReassignments = await scanPortConflicts(selectedServiceDefs);
	const conflicts = formatPortConflicts(selectedServiceDefs, portReassignments);

	let portOverrides: Record<string, Record<number, number>> | undefined;

	if (conflicts.length > 0) {
		const conflictList = conflicts
			.map((c) => `  ${pc.yellow(c.port)} (${c.serviceId}) → ${pc.green(c.suggestedPort)}`)
			.join("\n");

		note(
			`The following ports are already in use on your system:\n\n${conflictList}\n\nAuto-reassignment will update the Docker Compose configuration to use alternative ports.`,
			"Port Conflicts Detected",
		);

		const portChoice = ensureNotCancelled(
			await select({
				message: "How should busy ports be handled?",
				options: [
					{
						value: "reassign",
						label: "Move them to free ports",
						hint: "starts on this machine; the compose file then differs from other machines",
					},
					{
						value: "keep",
						label: "Keep the defined ports",
						hint: "same stack on every machine; free the ports before starting here",
					},
				],
				initialValue: "reassign",
			}),
		);

		const plan = planPorts({
			reassignments: portReassignments,
			reproducible: portChoice === "keep",
			remote: false,
		});
		if (plan.reason === "reassigned") {
			portOverrides = plan.portOverrides;

			const appliedList = conflicts
				.map((c) => `  ${pc.dim(c.serviceId)}: ${c.port} → ${pc.green(c.suggestedPort)}`)
				.join("\n");
			note(`Port reassignments applied:\n\n${appliedList}`, "Ports Updated");
		} else {
			note(
				"Ports kept as defined, so this stack matches every other machine. Free the busy ports before starting it here.",
				"Ports Kept",
			);
		}
	}

	// ── Step 4: Skill Pack Selection ──────────────────────────────────────────

	const compatiblePacks = getCompatibleSkillPacks(finalServiceIds);
	let selectedSkillPacks: string[] = [];

	if (compatiblePacks.length > 0) {
		const initialSkillPacks = preset ? preset.skillPacks : [];

		const skillPackChoice = ensureNotCancelled(
			await multiselect({
				message: "Select skill packs (filtered to compatible):",
				options: compatiblePacks.map((p: SkillPack) => ({
					value: p.id,
					label: `${p.icon ?? "📦"} ${p.name}`,
					hint: p.description,
				})),
				initialValues: initialSkillPacks.filter((id) => compatiblePacks.some((p) => p.id === id)),
				required: false,
			}),
		);

		selectedSkillPacks = (skillPackChoice as string[]).filter(Boolean);
	} else {
		note(
			"No skill packs are compatible with your selected services.\nYou can add skill packs later by editing the configuration.",
			"Skill Packs",
		);
	}

	// ── Step 5: AI Providers & Networking ─────────────────────────────────────────

	const aiProvidersChoice = ensureNotCancelled(
		await multiselect({
			message: "Select AI Providers to enable (Space to select, Enter to confirm):",
			options: [
				{ value: "openai", label: "OpenAI" },
				{ value: "anthropic", label: "Anthropic (Claude)" },
				{ value: "google", label: "Google (Gemini)" },
				{ value: "xai", label: "xAI (Grok)" },
				{ value: "deepseek", label: "DeepSeek" },
				{ value: "groq", label: "Groq" },
				{ value: "openrouter", label: "OpenRouter" },
				{ value: "mistral", label: "Mistral" },
				{ value: "together", label: "Together AI" },
				{ value: "ollama", label: "Ollama (Local)" },
				{ value: "ollama-cloud", label: "Ollama Cloud" },
				{ value: "lmstudio", label: "LM Studio (Local)" },
				{ value: "vllm", label: "vLLM (Local)" },
				{ value: "nvidia", label: "NVIDIA (Nemotron)", hint: "required for NemoClaw" },
			],
			initialValues: preset?.aiProviders ?? ["openai"],
			required: false,
		}),
	);

	const selectedAiProviders = (aiProvidersChoice as string[]).filter(
		Boolean,
	) as GenerationInput["aiProviders"];

	const gsdRuntimesChoice = ensureNotCancelled(
		await multiselect({
			message: "Install Get-Shit-Done AI Workflows? Select target runtimes (Optional):",
			options: [
				{ value: "claude", label: "Claude Code", hint: "Anthropic's CLI" },
				{ value: "opencode", label: "OpenCode", hint: "Open source CLI" },
				{ value: "gemini", label: "Gemini CLI", hint: "Google's CLI" },
				{ value: "codex", label: "Codex", hint: "Skills-first agent" },
			],
			required: false,
		}),
	);
	const selectedGsdRuntimes = (gsdRuntimesChoice as string[]).filter(
		Boolean,
	) as GenerationInput["gsdRuntimes"];

	// ── Deploy Target ───────────────────────────────────────────────────────

	const deployTarget = ensureNotCancelled(
		await select({
			message: "Deploy target:",
			options: [
				{ value: "local" as const, label: "Standard", hint: "Docker Compose stack" },
				{ value: "cloud-init" as const, label: "Cloud-init", hint: "VPS one-click deploy" },
				{
					value: "vps" as const,
					label: "VPS provisioning",
					hint: "Hetzner, DigitalOcean, Linode or any server over SSH",
				},
				{
					value: "sandbox" as const,
					label: "Sandbox",
					hint: "E2B, Daytona, Modal, Vercel, Koyeb, Beam, Tensorlake, Northflank, Novita, boat, Agent37",
				},
				// The chart runs everything in the cluster: not offered with host installs.
				...(openclawInstallMethod === "direct" || deploymentType === "bare-metal"
					? []
					: [
							{
								value: "kubernetes" as const,
								label: "Kubernetes",
								hint: "Helm chart and install script for any cluster",
							},
						]),
				{
					value: "terraform" as const,
					label: "Terraform / OpenTofu",
					hint: "a server on Hetzner, DigitalOcean or Linode, or a DigitalOcean Kubernetes cluster",
				},
				{
					value: "nemoclaw" as const,
					label: "NemoClaw",
					hint: "NVIDIA hardened sandbox (Landlock + seccomp + network isolation)",
				},
			],
		}),
	);

	// Auto-include nvidia provider when NemoClaw is selected
	if (deployTarget === "nemoclaw" && !selectedAiProviders.includes("nvidia" as any)) {
		selectedAiProviders.push("nvidia" as any);
	}

	// ── Notification Providers ──────────────────────────────────────────────

	const notificationChoice = ensureNotCancelled(
		await multiselect({
			message: "Notification providers for task completion & error alerts (optional):",
			options: [
				{ value: "discord", label: "Discord", hint: "webhook URL" },
				{ value: "slack", label: "Slack", hint: "webhook URL" },
				{ value: "telegram", label: "Telegram", hint: "bot token + chat ID" },
				{ value: "email", label: "Email", hint: "SMTP" },
				{ value: "ntfy", label: "ntfy", hint: "topic URL" },
				{ value: "pushover", label: "Pushover", hint: "app token + user key" },
				{ value: "gotify", label: "Gotify", hint: "server URL + token" },
			],
			required: false,
		}),
	);
	const selectedNotificationProviders = (notificationChoice as string[]).filter(
		Boolean,
	) as GenerationInput["notificationProviders"];

	const proxy = ensureNotCancelled(
		await select({
			message: "Reverse proxy:",
			options: [
				{ value: "none" as const, label: "None", hint: "direct port access" },
				{ value: "caddy" as const, label: "Caddy", hint: "auto-SSL with Let's Encrypt" },
				{ value: "traefik" as const, label: "Traefik", hint: "dynamic routing with labels" },
			],
		}),
	);

	let domain: string | undefined;
	let proxyHttpPort: number | undefined;
	let proxyHttpsPort: number | undefined;

	if (proxy !== "none") {
		const domainInput = ensureNotCancelled(
			await text({
				message: "Domain for auto-SSL (leave empty to skip):",
				placeholder: "example.com",
			}),
		);
		const trimmed = String(domainInput).trim();
		domain = trimmed.length > 0 ? trimmed : undefined;

		// Check for port conflicts and offer custom ports
		const portsInUse = new Set<number>();
		for (const serviceId of finalServiceIds) {
			const service = allServices.find((s: ServiceDefinition) => s.id === serviceId);
			if (service?.ports) {
				for (const port of service.ports) {
					if (port.exposed) {
						portsInUse.add(port.host);
					}
				}
			}
		}

		const hasPort80Conflict = portsInUse.has(80);
		const hasPort443Conflict = portsInUse.has(443);

		if (hasPort80Conflict || hasPort443Conflict) {
			const conflictingPorts = [];
			if (hasPort80Conflict) conflictingPorts.push("80");
			if (hasPort443Conflict) conflictingPorts.push("443");

			console.log("");
			console.log(
				pc.yellow(
					`⚠️  Port conflict detected: ${proxy} needs ports ${conflictingPorts.join(" and ")}, but they're already used by selected services.`,
				),
			);
			console.log(pc.dim("   You can either:"));
			console.log(pc.dim(`   1. Use custom ports for ${proxy} (e.g., 8080 and 8443)`));
			console.log(pc.dim("   2. Remove conflicting services"));
			console.log("");

			const useCustomPorts = ensureNotCancelled(
				await confirm({
					message: `Use custom ports for ${proxy}?`,
					initialValue: true,
				}),
			);

			if (useCustomPorts) {
				if (hasPort80Conflict) {
					const httpPortInput = ensureNotCancelled(
						await text({
							message: "Custom HTTP port:",
							placeholder: "8080",
							initialValue: "8080",
							validate: (value) => {
								const port = Number.parseInt(value as string, 10);
								if (Number.isNaN(port) || port < 1 || port > 65535) {
									return "Port must be between 1 and 65535";
								}
								if (portsInUse.has(port)) {
									return `Port ${port} is already in use by another service`;
								}
								return undefined;
							},
						}),
					);
					proxyHttpPort = Number.parseInt(String(httpPortInput), 10);
				}

				if (hasPort443Conflict) {
					const httpsPortInput = ensureNotCancelled(
						await text({
							message: "Custom HTTPS port:",
							placeholder: "8443",
							initialValue: "8443",
							validate: (value) => {
								const port = Number.parseInt(value as string, 10);
								if (Number.isNaN(port) || port < 1 || port > 65535) {
									return "Port must be between 1 and 65535";
								}
								if (portsInUse.has(port) || port === proxyHttpPort) {
									return `Port ${port} is already in use`;
								}
								return undefined;
							},
						}),
					);
					proxyHttpsPort = Number.parseInt(String(httpsPortInput), 10);
				}
			}
		}
	}

	// Check if any selected service requires GPU
	const hasGpuServices = finalServiceIds.some((id) => {
		const def = allServices.find((s: ServiceDefinition) => s.id === id);
		return def?.gpuRequired;
	});

	const gpuChoice = ensureNotCancelled(
		await confirm({
			message: hasGpuServices
				? "Some selected services benefit from GPU. Enable GPU passthrough?"
				: "Enable GPU passthrough for AI services?",
			initialValue: hasGpuServices,
		}),
	);
	const gpu: boolean = gpuChoice;

	const generateSecrets: boolean = ensureNotCancelled(
		await confirm({
			message: "Auto-generate secure secrets for .env?",
			initialValue: true,
		}),
	);

	const enableMonitoring: boolean = ensureNotCancelled(
		await confirm({
			message: "Include monitoring stack (Grafana, Prometheus, Uptime Kuma)?",
			initialValue: false,
		}),
	);

	const outputFormat = ensureNotCancelled(
		await select({
			message: "Output format:",
			options: [
				{ value: "directory" as const, label: "Directory", hint: "default" },
				{ value: "zip" as const, label: "Zip Archive" },
				{ value: "tar" as const, label: "Tar Archive" },
			],
		}),
	);

	// ── Step 6: Review Summary ────────────────────────────────────────────────

	const serviceNames = finalServiceIds
		.map((id) => {
			const def = allServices.find((s: ServiceDefinition) => s.id === id);
			return def ? `${def.icon} ${def.name}` : id;
		})
		.join("\n  ");

	const allPacks = getAllSkillPacks();
	const skillPackNames =
		selectedSkillPacks.length > 0
			? selectedSkillPacks
					.map((id) => {
						const pack = allPacks.find((p: SkillPack) => p.id === id);
						return pack ? `${pack.icon ?? "📦"} ${pack.name}` : id;
					})
					.join("\n  ")
			: pc.dim("(none)");

	const summaryLines = [
		`${pc.bold("Project:")}       ${projectDir}`,
		`${pc.bold("Deployment:")}    ${String(deployment)}`,
		`${pc.bold("Deploy type:")}   ${String(deploymentType)}`,
		`${pc.bold("OpenClaw:")}      ${openclawInstallMethod === "direct" ? "direct (host install)" : "Docker container"}`,
		`${pc.bold("Platform:")}      ${String(platform)}`,
		`${pc.bold("Format:")}        ${String(outputFormat)}`,
		...(preset ? [`${pc.bold("Preset:")}        ${preset.name}`] : []),
		`${pc.bold("Services:")}`,
		`  ${serviceNames || pc.dim("(none)")}`,
		`${pc.bold("Skill Packs:")}`,
		`  ${skillPackNames}`,
		`${pc.bold("AI Providers:")}`,
		`  ${selectedAiProviders?.length ? selectedAiProviders.join(", ") : pc.dim("(none)")}`,
		`${pc.bold("GSD Channels:")}`,
		`  ${selectedGsdRuntimes?.length ? selectedGsdRuntimes.join(", ") : pc.dim("(none)")}`,
		`${pc.bold("Proxy:")}         ${String(proxy)}${domain ? ` (${domain})` : ""}`,
		`${pc.bold("GPU:")}           ${gpu ? "yes" : "no"}`,
		`${pc.bold("Monitoring:")}    ${enableMonitoring ? "yes" : "no"}`,
		`${pc.bold("Secrets:")}       ${generateSecrets ? "auto-generated" : "placeholders"}`,
	].join("\n");

	note(summaryLines, "Review your configuration");

	const confirmGenerate = ensureNotCancelled(
		await confirm({
			message: "Generate this stack?",
			initialValue: true,
		}),
	);

	if (!confirmGenerate) {
		cancel("Generation cancelled.");
		return;
	}

	// ── Step 7: Generate ──────────────────────────────────────────────────────

	const s = spinner();
	s.start("Generating your OpenClaw stack...");

	const input: GenerationInput = {
		projectName: String(projectDir),
		services: finalServiceIds,
		skillPacks: selectedSkillPacks,
		aiProviders: selectedAiProviders,
		gsdRuntimes: selectedGsdRuntimes,
		proxy: String(proxy) as GenerationInput["proxy"],
		proxyHttpPort,
		proxyHttpsPort,
		portOverrides,
		domain,
		gpu,
		platform: platform as GenerationInput["platform"],
		deployment: String(deployment) as GenerationInput["deployment"],
		deploymentType: deploymentType as GenerationInput["deploymentType"],
		generateSecrets,
		openclawVersion: "latest",
		monitoring: enableMonitoring,
		openclawImage: openclawImage as "official" | "coolify" | "alpine",
		openclawInstallMethod: openclawInstallMethod as "docker" | "direct",
		deployTarget: deployTarget as GenerationInput["deployTarget"],
		hardened: true,
		primaryFramework,
		companionFrameworks: companionFrameworks.length > 0 ? companionFrameworks : undefined,
		notificationProviders: selectedNotificationProviders,
	};

	const logger = new OperationsLogger({
		source: "cli",
		sinks: [
			new FileSink({
				logDir: join(homedir(), ".better-openclaw", "logs"),
			}),
		],
		minLevel: "info",
	});

	let result: ReturnType<typeof generate>;
	try {
		result = generate(input, { logger });
	} catch (err) {
		s.stop("Generation failed.");
		console.error(pc.red(`\n${err instanceof Error ? err.message : String(err)}`));
		process.exit(1);
	}

	// Policy first: a policy can forbid analytics, so nothing is sent before it passes.
	let policyOutcome: ReturnType<typeof enforcePolicy>;
	try {
		policyOutcome = enforcePolicy(String(projectDir), input, result, opts.policy);
	} catch (err) {
		if (err instanceof PolicyViolationError) {
			s.stop("Policy check failed.");
			printViolations(err.outcome, { blocked: true });
			process.exit(1);
		}
		throw err;
	}

	// Fire-and-forget analytics tracking
	const analyticsPayload = buildAnalyticsPayload(input, result.metadata, "cli", preset?.id);
	trackAnalytics(analyticsPayload);

	await writeProject(String(projectDir), result.files, {
		outputFormat: String(outputFormat),
		logger,
		afterWrite: () => {
			adoptPolicy(String(projectDir), opts.policy);
			recordStack(String(projectDir), input, result, "generate", { policy: policyOutcome });
		},
	});

	s.stop("Stack generated successfully!");

	// ── Step 8: Outro ─────────────────────────────────────────────────────────

	const startCommand =
		openclawInstallMethod === "direct"
			? "./scripts/install-openclaw.sh  # install OpenClaw on host"
			: deploymentType === "bare-metal"
				? platform === "windows/amd64"
					? ".\\install.ps1  # install Docker and start (Windows)"
					: "./install.sh    # install Docker and start (Linux/macOS)"
				: "docker compose up -d";

	const nextSteps = [
		`cd ${String(projectDir)}`,
		"cp .env.example .env  # review and customize",
		...(deployTarget === "vps"
			? ["less scripts/deploy/README.md  # pick a provider, then run its script"]
			: []),
		...(deployTarget === "sandbox"
			? ["less sandbox/README.md  # then: python sandbox/<provider>_launch.py"]
			: []),
		...(deployTarget === "terraform"
			? [
					"less terraform/README.md  # then: cd terraform/server/<provider> && tofu init && tofu apply",
				]
			: []),
		...(deployTarget === "nemoclaw"
			? [
					'export NVIDIA_API_KEY="your-key-here"',
					"chmod +x scripts/nemoclaw-setup.sh",
					"./scripts/nemoclaw-setup.sh",
				]
			: [
					startCommand,
					...(openclawInstallMethod === "direct"
						? ["docker compose up -d  # start companion services"]
						: []),
				]),
	].join("\n");

	note(nextSteps, "Next steps");

	note(
		[
			"Would you rather not run this yourself?",
			"We can deploy and operate this stack for you on a dedicated VPS.",
			"Reply with what you are trying to run: bachir@bidew.io",
		].join("\n"),
		"Managed hosting",
	);

	if (!analyticsDisabled()) {
		console.log(
			pc.dim(
				"\n  Anonymous usage data (services chosen, preset, service count) helps decide what to\n" +
					"  build next. No paths, hostnames, secrets, or personal data are sent.\n" +
					"  Opt out any time with DISABLE_ANALYTICS=true.",
			),
		);
	}

	outro(
		pc.green(
			`Done! ${result.metadata.serviceCount} services, ${result.metadata.skillCount} skills, ~${result.metadata.estimatedMemoryMB}MB estimated RAM.`,
		),
	);
}
