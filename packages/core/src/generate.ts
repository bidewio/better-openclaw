import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
	partitionBareMetal,
	platformToNativePlatform,
	resolvedWithOnlyServices,
} from "./bare-metal-partition.js";
import { composeMultiFile, YAML_OPTIONS } from "./composer.js";
import { generateEnvironmentFiles, getEnvironmentById } from "./environments/index.js";
import { StackConfigError, ValidationError } from "./errors.js";
import { getFrameworkById } from "./frameworks/index.js";
import { generateBareMetalInstall } from "./generators/bare-metal-install.js";
import { generateCaddyfile } from "./generators/caddy.js";
import { generateClaudeMd } from "./generators/claude-md.js";
import { generateCloneScripts } from "./generators/clone-repos.js";
import { generateCloudInit } from "./generators/cloud-init.js";
import { type ServiceConfig, withServiceConfig } from "./generators/config-mounts.js";
import { generateEnvFiles } from "./generators/env.js";
import { applyEnvQuirksToDotenv } from "./generators/env-quirks.js";
import { generateExternalSkillsInstaller } from "./generators/external-skills.js";
import { generateGsdScripts } from "./generators/get-shit-done.js";
import { generateGrafanaConfig, generateGrafanaDashboard } from "./generators/grafana.js";
import { generateHealthCheck } from "./generators/health-check.js";
import { generateMysqlInit } from "./generators/mysql-init.js";
import { generateN8nWorkflows } from "./generators/n8n-workflows.js";
import { generateNativeInstallScripts } from "./generators/native-services.js";
import { generateNemoClaw } from "./generators/nemoclaw.js";
import { generateOmnaraGateway } from "./generators/omnara-gateway.js";
import { generateOpenclawInstallScript } from "./generators/openclaw-install-script.js";
import { generatePostgresInit } from "./generators/postgres-init.js";
import { generatePrometheusConfig } from "./generators/prometheus.js";
import { generateReadme } from "./generators/readme.js";
import { generateScripts } from "./generators/scripts.js";
import {
	generateSearxngSettings,
	SEARXNG_SETTINGS_PATH,
	searxngServiceConfig,
	withSearxngSecret,
} from "./generators/searxng.js";
import { generateSkillFiles } from "./generators/skills.js";
import { generateStackManifest } from "./generators/stack-manifest.js";
import { generateTraefikConfig } from "./generators/traefik.js";
import { buildStackIR, parseComposePort } from "./ir/build.js";
import type { OperationsLogger } from "./logger/logger.js";
import { migrateConfig } from "./migrations.js";
import { resolve } from "./resolver.js";
import { getServiceById } from "./services/registry.js";
import { generateKubernetesTarget } from "./targets/kubernetes/index.js";
import { generateSandboxTarget } from "./targets/sandbox/index.js";
import { generateTerraformTarget } from "./targets/terraform.js";
import { generateVpsTarget } from "./targets/vps.js";
import type {
	GeneratedFiles,
	GenerationInput,
	GenerationResult,
	Platform,
	ResolverInput,
} from "./types.js";
import { validate } from "./validator.js";
import { CORE_VERSION } from "./version.js";

/** Resolver/compose only support linux image platforms; normalize for bare-metal (windows/macos). */
function getComposePlatform(platform: Platform): "linux/amd64" | "linux/arm64" {
	if (platform === "linux/amd64" || platform === "linux/arm64") return platform;
	return "linux/amd64";
}

/**
 * Main orchestration function: takes generation input, resolves dependencies,
 * generates all files, validates, and returns the complete file tree.
 */
export function generate(
	rawInput: GenerationInput,
	options?: {
		logger?: OperationsLogger;
		/**
		 * The stack's current .env. Its values are kept for every key the new .env
		 * also has (secrets don't rotate on add, remove or rollback), and every
		 * file that embeds the .env, such as cloud-init.yml, is built from the result.
		 */
		keepEnv?: string;
	},
): GenerationResult {
	const logger = options?.logger;

	// Apply config migrations if needed
	const input = migrateConfig(rawInput as Record<string, unknown>) as GenerationInput;

	// NemoClaw deploy target: force hardened mode and inject nvidia AI provider
	if (input.deployTarget === "nemoclaw") {
		input.hardened = true;
		if (!input.aiProviders.includes("nvidia" as any)) {
			input.aiProviders = [...input.aiProviders, "nvidia" as any];
		}
	}

	const composePlatform = getComposePlatform(input.platform);

	// Agent test environment: its services join the stack, its files land in env/
	const environment = input.environment ? getEnvironmentById(input.environment) : undefined;
	if (input.environment && !environment) {
		throw new StackConfigError(`Unknown environment "${input.environment}"`);
	}
	if (environment) {
		input.services = [...new Set([...input.services, ...environment.services])];
		input.skillPacks = [...new Set([...input.skillPacks, ...environment.skillPacks])];
	}

	logger?.info("generation", "Starting stack generation", {
		projectName: input.projectName,
		services: input.services,
		platform: input.platform,
		proxy: input.proxy,
		deploymentType: input.deploymentType,
	});

	// 1. Resolve dependencies
	const resolverInput: ResolverInput = {
		services: input.services,
		skillPacks: input.skillPacks,
		aiProviders: input.aiProviders,
		primaryFramework: input.primaryFramework,
		proxy: input.proxy,
		gpu: input.gpu,
		platform: composePlatform,
		monitoring: input.monitoring,
	};
	logger?.debug("resolution", "Resolving dependencies");
	const resolved = resolve(resolverInput);

	if (!resolved.isValid) {
		const errMsg = `Invalid stack configuration: ${resolved.errors.map((e) => e.message).join("; ")}`;
		logger?.error("resolution", errMsg);
		throw new StackConfigError(errMsg);
	}

	logger?.info("resolution", `Resolved ${resolved.services.length} services`, {
		serviceCount: resolved.services.length,
		addedDeps: resolved.addedDependencies.length,
		warnings: resolved.warnings.length,
		estimatedMemoryMB: resolved.estimatedMemoryMB,
	});

	if (input.deployTarget === "terraform" && input.vpsProvider === "ssh") {
		throw new StackConfigError(
			"Terraform creates the server, so it takes hetzner, digitalocean or linode; for an existing machine use --deploy vps --vps-provider ssh.",
		);
	}
	if (input.deployTarget === "kubernetes") {
		// The chart runs every service in the cluster: nothing may be left to the host.
		if (input.openclawInstallMethod === "direct") {
			throw new StackConfigError(
				"The Kubernetes target needs OpenClaw in a container: use the docker install method, not direct.",
			);
		}
		if (input.deploymentType === "bare-metal") {
			throw new StackConfigError(
				"The Kubernetes target runs every service in the cluster: use the docker deployment type, not bare-metal.",
			);
		}
	}

	const isBareMetal = input.deploymentType === "bare-metal";
	let resolvedForCompose = resolved;
	let nativeIds = new Set<string>();
	let nativeServices: typeof resolved.services = [];
	let dockerOnlyServices: typeof resolved.services = [];

	if (isBareMetal) {
		const partition = partitionBareMetal(resolved, input.platform);
		nativeServices = partition.nativeServices;
		dockerOnlyServices = partition.dockerOnlyServices;
		nativeIds = partition.nativeIds;
		if (nativeServices.length > 0) {
			resolvedForCompose = resolvedWithOnlyServices(resolved, dockerOnlyServices);
		}
	}

	logger?.debug("generation", "Generating Docker Compose YAML");

	// 2. Generate Docker Compose YAML (multi-file)
	// Compute Traefik labels before composing (labels get injected into docker-compose services)
	let traefikOutput: ReturnType<typeof generateTraefikConfig> | undefined;
	if (input.proxy === "traefik" && input.domain) {
		traefikOutput = generateTraefikConfig(resolvedForCompose, input.domain);
	}

	const composeOptions = {
		projectName: input.projectName,
		primaryFramework: input.primaryFramework,
		companionFrameworks: input.companionFrameworks,
		proxy: input.proxy,
		proxyHttpPort: input.proxyHttpPort,
		proxyHttpsPort: input.proxyHttpsPort,
		portOverrides: input.portOverrides,
		domain: input.domain,
		gpu: input.gpu,
		platform: composePlatform,
		deployment: input.deployment,
		openclawVersion: input.openclawVersion,
		bareMetalNativeHost: isBareMetal && nativeIds.size > 0,
		nativeServiceIds: isBareMetal ? [...nativeIds] : undefined,
		traefikLabels: traefikOutput?.serviceLabels,
		openclawImage: input.openclawImage ?? "official",
		hardened: input.hardened ?? true,
		loopbackDataPorts: input.loopbackDataPorts,
		openclawInstallMethod: input.openclawInstallMethod ?? "docker",
	};
	const composeResult = composeMultiFile(resolvedForCompose, composeOptions);
	logger?.info("generation", `Generated ${Object.keys(composeResult.files).length} compose files`);

	// 3. Validate (using the base docker-compose.yml)
	const validation = validate(resolvedForCompose, composeResult.files["docker-compose.yml"] ?? "", {
		domain: input.domain,
		generateSecrets: input.generateSecrets,
	});
	if (!validation.valid) {
		const errMsg = `Validation failed: ${validation.errors.map((e) => e.message).join("; ")}`;
		logger?.error("validation", errMsg);
		throw new ValidationError(errMsg);
	}
	logger?.debug("validation", "Stack validation passed");

	// 4. Generate all files
	const files: GeneratedFiles = {};

	for (const fwId of [input.primaryFramework ?? "openclaw", ...(input.companionFrameworks ?? [])]) {
		const fw = getFrameworkById(fwId);
		if (fw?.platforms && !fw.platforms.includes(composePlatform)) {
			throw new StackConfigError(
				`${fw.name} publishes images for ${fw.platforms.join(", ")} only, not ${composePlatform}.`,
			);
		}
	}

	if (input.proxyOnlyPorts === true && input.proxy !== "none" && !input.domain) {
		// Without a domain no proxy routes are generated, so dropping ports would cut off every service.
		throw new StackConfigError(
			"proxyOnlyPorts needs a domain: proxy routes are generated per domain.",
		);
	}

	// Docker Compose (multi-file output)
	const proxyOnly = input.proxyOnlyPorts === true && input.proxy !== "none";
	const composeForKubernetes: Record<string, string> = {};
	const agents = agentWebRoutes(
		composeResult.files["docker-compose.yml"] ?? "",
		input.primaryFramework,
	);
	const hasService = (id: string) => resolved.services.some((s) => s.definition.id === id);
	const hasSearxng = hasService("searxng");
	// Generated config the services read (the files themselves are written below).
	const serviceConfig: Record<string, ServiceConfig> = {
		...(hasSearxng ? { searxng: searxngServiceConfig } : {}),
		...(hasService("prometheus")
			? {
					prometheus: {
						mounts: [
							{ source: "prometheus/prometheus.yml", target: "/etc/prometheus/prometheus.yml" },
						],
					},
				}
			: {}),
		...(hasService("grafana")
			? {
					grafana: {
						mounts: [
							{ source: "config/grafana/grafana.ini", target: "/etc/grafana/grafana.ini" },
							{ source: "config/grafana/provisioning", target: "/etc/grafana/provisioning" },
							{ source: "config/grafana/dashboards", target: "/var/lib/grafana/dashboards" },
						],
					},
				}
			: {}),
	};
	for (const [filename, content] of Object.entries(composeResult.files)) {
		let out = withServiceConfig(content, serviceConfig);
		// Traefik labels for agent containers outside the registry (non-OpenClaw gateways, companions).
		if (filename === "docker-compose.yml" && input.proxy === "traefik" && input.domain) {
			out = withAgentTraefikLabels(out, agents, input.domain);
		}
		files[filename] = proxyOnly ? keepOnlyProxyPorts(out) : out;
		// The Kubernetes translator drops the proxy and finds services by their ports,
		// so it reads the compose files before their host ports are stripped.
		composeForKubernetes[filename] = out;
	}

	// Environment files (when bare-metal with native services, host vars use host.docker.internal)
	const envFiles = generateEnvFiles(resolved, {
		projectName: input.projectName,
		generateSecrets: input.generateSecrets,
		domain: input.domain,
		openclawVersion: input.openclawVersion,
		nativeServiceIds: isBareMetal ? nativeIds : undefined,
		composeFiles: Object.keys(composeResult.files),
		composeProfiles: composeResult.profiles,
		openclawImage: input.openclawImage,
		primaryFramework: input.primaryFramework,
		companionFrameworks: input.companionFrameworks,
		deployTarget: input.deployTarget,
		notificationProviders: input.notificationProviders,
	});
	// Service-specific value rules (Convex's 32-byte secrets, DISABLE_BEACON=true, ...),
	// the same ones add-on stacks apply. Existing values (keepEnv) still win.
	const defs = resolved.services.map((s) => s.definition);
	envFiles.env = applyEnvQuirksToDotenv(envFiles.env, defs, input.generateSecrets !== false);
	envFiles.envExample = applyEnvQuirksToDotenv(envFiles.envExample, defs, false);
	if (hasSearxng) {
		envFiles.env = withSearxngSecret(envFiles.env, input.generateSecrets !== false);
		envFiles.envExample = withSearxngSecret(envFiles.envExample, false);
		files[SEARXNG_SETTINGS_PATH] = generateSearxngSettings();
	}
	if (options?.keepEnv !== undefined) envFiles.env = keepEnvValues(envFiles.env, options.keepEnv);
	files[".env.example"] = envFiles.envExample;
	files[".env"] = envFiles.env;

	// .gitignore
	files[".gitignore"] = [
		".env",
		".env.local",
		".env.*.local",
		"*.log",
		"docker-compose.override.yml",
		"repos/",
		".openclaw-bootstrapped",
	].join("\n");

	// Stack manifest (consumed by Mission Control)
	const manifestFiles = generateStackManifest(resolved, input);
	for (const [path, content] of Object.entries(manifestFiles)) {
		files[path] = content;
	}

	// Skills
	const skillFiles = {
		...generateSkillFiles(resolved, { includeCatalog: true }),
		...generateExternalSkillsInstaller(),
	};
	for (const [path, content] of Object.entries(skillFiles)) {
		files[path] = content;
	}

	// CLAUDE.md — stack-aware context for Claude Code sessions inside the container
	files["openclaw/workspace/CLAUDE.md"] = generateClaudeMd(resolved, {
		projectName: input.projectName,
		primaryFramework: input.primaryFramework,
		companionFrameworks: input.companionFrameworks,
		aiProviders: input.aiProviders,
		proxy: input.proxy,
		domain: input.domain,
		deployTarget: input.deployTarget,
		notificationProviders: input.notificationProviders,
	});

	// Framework-specific configuration
	const framework = getFrameworkById(input.primaryFramework ?? "openclaw");
	if (framework) {
		const fwConfig = framework.generateConfig(resolved, {
			deploymentType: input.deploymentType,
			gatewayPort: 18789,
			frameworkVersion: input.openclawVersion,
			deployTarget: input.deployTarget,
			notificationProviders: input.notificationProviders,
		});
		if (fwConfig) {
			files[fwConfig.path] = fwConfig.content;
		}
	}

	// README
	files["README.md"] = generateReadme(resolved, {
		projectName: input.projectName,
		domain: input.domain,
		proxy: input.proxy,
		deploymentType: input.deploymentType,
		hasNativeServices: isBareMetal && nativeServices.length > 0,
		openclawInstallMethod: input.openclawInstallMethod,
		primaryFramework: input.primaryFramework,
		deployTarget: input.deployTarget,
		notificationProviders: input.notificationProviders,
	});

	// Scripts
	const hasGitServices = resolvedForCompose.services.some((s) => s.definition.gitSource);
	const scripts = generateScripts({ hasGitServices });
	for (const [path, content] of Object.entries(scripts)) {
		files[path] = content;
	}

	// Clone scripts for git-based services (SaaS boilerplates)
	const cloneScripts = generateCloneScripts(resolvedForCompose);
	for (const [path, content] of Object.entries(cloneScripts)) {
		files[path] = content;
	}

	// Health check scripts (dynamic, stack-specific)
	const healthCheckFiles = generateHealthCheck(resolved, {
		projectName: input.projectName,
		deploymentType: input.deploymentType,
	});
	for (const [path, content] of Object.entries(healthCheckFiles)) {
		files[path] = content;
	}

	// n8n workflows
	const n8nWorkflows = generateN8nWorkflows(resolved);
	for (const [path, content] of Object.entries(n8nWorkflows)) {
		files[path] = content;
	}

	// PostgreSQL init script (creates per-service databases and users)
	for (const engine of ["mysql", "mariadb"] as const) {
		const init = generateMysqlInit(resolved, engine);
		if (init) files[`${engine}/init-databases.sh`] = init;
	}
	const postgresInit = generatePostgresInit(resolved);
	if (postgresInit) {
		files["postgres/init-databases.sh"] = postgresInit;
	}

	// Omnara gateway routes
	const omnaraGateway = generateOmnaraGateway(resolved);
	if (omnaraGateway) files["omnara/gateway.nginx.conf"] = omnaraGateway;

	// Caddy config
	if (input.proxy === "caddy" && input.domain) {
		files["caddy/Caddyfile"] = generateCaddyfile(
			resolved,
			input.domain,
			gatewayUpstream(composeResult.files["docker-compose.yml"] ?? "", input.primaryFramework),
			agents.filter((a) => !a.root).map((a) => ({ name: a.name, upstream: `${a.key}:${a.port}` })),
		);
	}

	// Traefik config (labels are already injected via composeOptions.traefikLabels)
	if (traefikOutput) {
		files["traefik/traefik.yml"] = traefikOutput.staticConfig;
	}

	// Prometheus config
	const hasPrometheus = resolved.services.some((s) => s.definition.id === "prometheus");
	if (hasPrometheus) {
		files["prometheus/prometheus.yml"] = generatePrometheusConfig(resolved);
	}

	// Grafana config
	const hasGrafana = resolved.services.some((s) => s.definition.id === "grafana");
	if (hasGrafana) {
		const grafanaFiles = generateGrafanaConfig();
		for (const [path, content] of Object.entries(grafanaFiles)) {
			files[path] = content;
		}
		// Grafana dashboard
		files["config/grafana/dashboards/openclaw-stack-overview.json"] = generateGrafanaDashboard();
	}

	// Docker Compose override (empty template)
	files["docker-compose.override.yml"] = [
		"# Local overrides for docker-compose.yml",
		"# This file is gitignored — use it for personal port changes, extra volumes, etc.",
		"services: {}",
		"",
	].join("\n");

	// SERVICES.md documentation
	files["docs/SERVICES.md"] = generateServicesDoc(resolved);

	// Bare-metal: native install scripts + top-level installer
	if (isBareMetal) {
		if (nativeServices.length > 0) {
			const nativePlatform = platformToNativePlatform(input.platform);
			const nativeScripts = generateNativeInstallScripts({
				nativeServices,
				platform: nativePlatform,
				projectName: input.projectName,
			});
			for (const [path, content] of Object.entries(nativeScripts)) {
				files[path] = content;
			}
		}
		const bareMetalFiles = generateBareMetalInstall({
			platform: input.platform,
			projectName: input.projectName,
			hasNativeServices: nativeServices.length > 0,
		});
		for (const [path, content] of Object.entries(bareMetalFiles)) {
			files[path] = content;
		}
	}

	// Get-Shit-Done setup scripts
	if (input.gsdRuntimes && input.gsdRuntimes.length > 0) {
		const gsdScripts = generateGsdScripts(input.gsdRuntimes);
		if (gsdScripts) {
			files["openclaw/scripts/setup-gsd.sh"] = gsdScripts.sh;
			files["openclaw/scripts/setup-gsd.ps1"] = gsdScripts.ps1;
		}
	}

	// OpenClaw direct install scripts (host-based, no Docker gateway)
	if (input.openclawInstallMethod === "direct") {
		const installScripts = generateOpenclawInstallScript({
			projectName: input.projectName,
		});
		for (const [path, content] of Object.entries(installScripts)) {
			files[path] = content;
		}
	}

	// Cloud-init deploy target (also the user data for "vps" provisioning)
	if (
		input.deployTarget === "cloud-init" ||
		input.deployTarget === "vps" ||
		input.deployTarget === "terraform"
	) {
		const mainCompose = composeResult.files["docker-compose.yml"] ?? "";
		files["cloud-init.yml"] = generateCloudInit({
			composeYaml: mainCompose,
			envContent: envFiles.env,
			projectName: input.projectName,
			gatewayPort: 18789,
			// Ship the files the server needs (config, skills, extra compose files), not docs or Windows scripts.
			files: serverFiles(files),
		});
	}

	// VPS provisioning scripts and sandbox launchers, built from the target-neutral Stack IR
	if (input.deployTarget === "vps" || input.deployTarget === "sandbox") {
		const ir = buildStackIR(resolved, input);
		files["stack.ir.json"] = `${JSON.stringify(ir, null, 2)}\n`;
		const targetFiles =
			input.deployTarget === "vps"
				? generateVpsTarget(ir, input.vpsProvider)
				: generateSandboxTarget(ir, input.sandboxProvider);
		for (const [path, content] of Object.entries(targetFiles)) {
			files[path] = content;
		}
	}

	// Kubernetes: a Helm chart translated from the compose files and generated config.
	// Terraform's cluster module installs it too, when every service can run in a cluster.
	const chartForTerraform =
		input.deployTarget === "terraform" &&
		input.openclawInstallMethod !== "direct" &&
		input.deploymentType !== "bare-metal";
	if (input.deployTarget === "kubernetes" || chartForTerraform) {
		const k8s = generateKubernetesTarget(
			{ ...files, ...composeForKubernetes },
			{
				projectName: input.projectName,
				agentService: `${input.primaryFramework ?? "openclaw"}-gateway`,
				domain: input.domain,
				coreVersion: CORE_VERSION,
			},
		);
		Object.assign(files, k8s.files);
	}

	// Terraform / OpenTofu: a server booted with cloud-init.yml, and a cluster running the chart
	if (input.deployTarget === "terraform") {
		const ir = buildStackIR(resolved, input);
		Object.assign(
			files,
			generateTerraformTarget(ir, { provider: input.vpsProvider, withCluster: chartForTerraform }),
		);
	}

	// NemoClaw deploy target (NVIDIA hardened sandbox)
	if (input.deployTarget === "nemoclaw") {
		const nemoFiles = generateNemoClaw({
			projectName: input.projectName,
			gatewayPort: 18789,
		});
		for (const [path, content] of Object.entries(nemoFiles)) {
			files[path] = content;
		}
	}

	if (environment) Object.assign(files, generateEnvironmentFiles(environment));

	// 5. Calculate metadata
	const skillCount = resolved.services.reduce((sum, s) => sum + s.definition.skills.length, 0);

	const fileCount = Object.keys(files).length;

	logger?.log({
		level: "info",
		category: "generation",
		message: `Stack generation complete: ${fileCount} files, ${resolved.services.length} services`,
		outcome: "success",
		context: {
			fileCount,
			serviceCount: resolved.services.length,
			skillCount,
			estimatedMemoryMB: resolved.estimatedMemoryMB,
		},
		filesAffected: { created: Object.keys(files) },
	});

	return {
		files,
		metadata: {
			serviceCount: resolved.services.length,
			skillCount,
			estimatedMemoryMB: resolved.estimatedMemoryMB,
			resolvedServices: resolved.services.map((s) => s.definition.id),
			generatedAt: new Date().toISOString(),
		},
	};
}

/** Drop host port mappings from every service except the reverse proxy. */
function keepOnlyProxyPorts(compose: string): string {
	const doc = parseYaml(compose) as { services?: Record<string, { ports?: unknown }> } | null;
	if (!doc?.services) return compose;
	let changed = false;
	for (const [name, svc] of Object.entries(doc.services)) {
		if (name === "caddy" || name === "traefik" || !svc?.ports) continue;
		delete svc.ports;
		changed = true;
	}
	return changed ? stringifyYaml(doc, YAML_OPTIONS) : compose;
}

/**
 * `host:port` of the agent gateway as compose names it (e.g. openclaw-gateway:18789),
 * for the proxy's root route. Falls back to the OpenClaw default.
 */
function gatewayUpstream(compose: string, framework = "openclaw"): string {
	const key = `${framework}-gateway`;
	try {
		const doc = parseYaml(compose) as { services?: Record<string, { ports?: unknown[] }> };
		const first = doc?.services?.[key]?.ports?.[0];
		const port = typeof first === "string" ? parseComposePort(first)?.container : undefined;
		if (port) return `${key}:${port}`;
	} catch {
		// fall through
	}
	return `${key}:18789`;
}

/** Values the generator owns: always the new ones (they track the stack's compose files). */
const GENERATOR_OWNED_ENV = new Set(["COMPOSE_FILE", "COMPOSE_PROFILES"]);

/**
 * `fresh` with the values `existing` has for the same keys (CRLF or LF),
 * except generator-owned keys. Comments, order and new keys come from `fresh`.
 */
export function keepEnvValues(fresh: string, existing: string): string {
	const kept = new Map<string, string>();
	for (const line of existing.split(/\r?\n/)) {
		const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
		if (m?.[1] !== undefined) kept.set(m[1], m[2] ?? "");
	}
	return fresh
		.split("\n")
		.map((line) => {
			const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
			const key = m?.[1];
			return key && kept.has(key) && !GENERATOR_OWNED_ENV.has(key)
				? `${key}=${kept.get(key)}`
				: line;
		})
		.join("\n");
}

interface AgentRoute {
	/** Compose service key. */
	key: string;
	/** Subdomain label (companions) or the root domain (the primary gateway). */
	name: string;
	port: number;
	/** Container port as written, e.g. "${ZEROCLAW_GATEWAY_PORT:-42617}", so labels follow .env. */
	portRef: string;
	root: boolean;
}

/**
 * Agent containers that serve HTTP but are not registry services: the primary
 * gateway of a non-OpenClaw framework (root domain) and companions with a port.
 */
function agentWebRoutes(compose: string, framework = "openclaw"): AgentRoute[] {
	const out: AgentRoute[] = [];
	try {
		const doc = parseYaml(compose) as { services?: Record<string, { ports?: unknown[] }> };
		const keys = new Set(Object.keys(doc?.services ?? {}));
		for (const [key, svc] of Object.entries(doc?.services ?? {})) {
			const isGateway = key === `${framework}-gateway`;
			if (!isGateway && !key.endsWith("-companion")) continue;
			// OpenClaw's gateway already gets its labels from the Traefik generator.
			if (isGateway && framework === "openclaw") continue;
			const first = svc?.ports?.[0];
			const port = typeof first === "string" ? parseComposePort(first)?.container : undefined;
			if (!port || typeof first !== "string") continue;
			// The container side is the last element: a number or a ${VAR:-default} reference.
			const portRef = /(\$\{[^}]+\}|\d+)$/.exec(first.split("/")[0] ?? "")?.[1] ?? String(port);
			// A companion named like a stack service (copaw beside a copaw service) keeps
			// its -companion suffix, so the two never claim one hostname.
			const bare = key.replace(/-companion$/, "");
			const name = !isGateway && (keys.has(bare) || getServiceById(bare)) ? key : bare;
			out.push({
				key,
				name,
				port,
				portRef: portRef.includes("${") ? portRef : String(port),
				root: isGateway,
			});
		}
	} catch {
		// unparsable compose: no extra routes
	}
	return out;
}

function withAgentTraefikLabels(compose: string, routes: AgentRoute[], domain: string): string {
	if (routes.length === 0) return compose;
	const doc = parseYaml(compose) as { services?: Record<string, Record<string, unknown>> } | null;
	if (!doc?.services) return compose;
	for (const r of routes) {
		const svc = doc.services[r.key];
		if (!svc) continue;
		const router = r.root ? "gateway" : r.key.replace(/[^a-z0-9]/gi, "");
		const host = r.root ? domain : `${r.name}.${domain}`;
		svc.labels = {
			...((svc.labels as Record<string, string> | undefined) ?? {}),
			"traefik.enable": "true",
			[`traefik.http.routers.${router}.rule`]: `Host(\`${host}\`)`,
			[`traefik.http.routers.${router}.entrypoints`]: "websecure",
			[`traefik.http.routers.${router}.tls.certresolver`]: "letsencrypt",
			[`traefik.http.services.${router}.loadbalancer.server.port`]: r.portRef,
			[`traefik.http.routers.${router}-http.rule`]: `Host(\`${host}\`)`,
			[`traefik.http.routers.${router}-http.entrypoints`]: "web",
			[`traefik.http.routers.${router}-http.middlewares`]: "redirect-to-https",
		};
	}
	return stringifyYaml(doc, YAML_OPTIONS);
}

/** Generated files a Linux server needs at runtime; drops docs, templates and Windows scripts. */
function serverFiles(files: GeneratedFiles): GeneratedFiles {
	const skip = (path: string) =>
		path.endsWith(".ps1") ||
		path === ".env.example" ||
		path === ".gitignore" ||
		path === "README.md" ||
		path === "docker-compose.override.yml" ||
		path.startsWith("docs/");
	return Object.fromEntries(Object.entries(files).filter(([path]) => !skip(path)));
}

export function generateServicesDoc(resolved: import("./types.js").ResolverOutput): string {
	const lines: string[] = [
		"# Service Reference",
		"",
		"This document describes all companion services in your OpenClaw stack.",
		"",
	];

	for (const svc of resolved.services) {
		const def = svc.definition;
		lines.push(`## ${def.icon} ${def.name}`);
		lines.push("");
		lines.push(def.description);
		lines.push("");
		lines.push(`- **Image**: \`${def.image}:${def.imageTag}\``);
		lines.push(`- **Category**: ${def.category}`);
		lines.push(`- **Maturity**: ${def.maturity}`);
		if (def.minMemoryMB) {
			lines.push(`- **Min Memory**: ${def.minMemoryMB}MB`);
		}
		if (def.ports.length > 0) {
			lines.push("- **Ports**:");
			for (const p of def.ports) {
				lines.push(
					`  - \`${p.container}\` — ${p.description}${p.exposed ? "" : " (internal only)"}`,
				);
			}
		}
		lines.push(`- **Docs**: ${def.docsUrl}`);
		lines.push("");
	}

	return lines.join("\n");
}
