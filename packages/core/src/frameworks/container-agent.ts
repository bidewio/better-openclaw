import { generateSecretValue, type SecretFormat } from "../generators/secret-format.js";
import type { ResolverOutput } from "../types.js";
import type {
	AgentFrameworkDefinition,
	AgentFrameworkId,
	EnvLine,
	FrameworkComposeOptions,
	FrameworkEnvOptions,
	GatewayBuildResult,
} from "./types.js";

/** One environment variable of a container agent. */
export interface AgentEnv {
	key: string;
	comment: string;
	/** Literal value, or a default the user can change in .env. */
	value?: string;
	/** Generated per stack and kept in .env (never in compose). */
	secret?: SecretFormat | true;
	/** Passed from .env as ${KEY}, left empty by default (API keys the user fills in). */
	fromEnv?: boolean;
}

/** Everything that differs between agents that ship as one container image. */
export interface ContainerAgentSpec {
	id: AgentFrameworkId;
	name: string;
	icon: string;
	description: string;
	runtime: AgentFrameworkDefinition["runtime"];
	/** Image without tag. */
	image: string;
	/** Tag used when the stack asks for "latest": a pinned upstream release. */
	pinnedVersion: string;
	/** Container port of the agent's web UI or API; omit for workspace agents. */
	port?: number;
	/** Default host port. */
	hostPort?: number;
	/** Named volumes: name → container path. */
	volumes: Record<string, string>;
	env: AgentEnv[];
	/** Provider keys passed through when set in .env. */
	providerKeys: string[];
	command?: string | string[];
	/** Shell command that exits 0 when healthy. */
	healthcheck?: string;
	/** Workspace agents (CLI/TUI) stay up for `docker compose exec`. */
	workspace?: boolean;
	canBePrimary: boolean;
	memoryLimit?: string;
	/** Platforms the image is published for; absent means every platform. */
	platforms?: string[];
}

function envPrefix(id: string): string {
	return id.toUpperCase().replace(/-/g, "_");
}

/** Build an AgentFrameworkDefinition for an agent that runs as one container image. */
export function containerAgent(spec: ContainerAgentSpec): AgentFrameworkDefinition {
	const prefix = envPrefix(spec.id);

	function service(options: FrameworkComposeOptions, networkName: string, volumePrefix: string) {
		const version =
			options.frameworkVersion && options.frameworkVersion !== "latest"
				? options.frameworkVersion
				: spec.pinnedVersion;
		const environment: Record<string, string> = {};
		for (const e of spec.env) {
			environment[e.key] = e.secret || e.fromEnv ? `\${${e.key}}` : (e.value ?? "");
		}
		for (const key of spec.providerKeys) environment[key] = `\${${key}:-}`;

		const svc: Record<string, unknown> = {
			image: `\${${prefix}_IMAGE:-${spec.image}:${version}}`,
			environment,
			volumes: Object.entries(spec.volumes).map(([name, path]) => `${volumePrefix}${name}:${path}`),
			networks: [networkName],
			restart: "unless-stopped",
		};
		if (spec.port) {
			svc.ports = [`\${${prefix}_HOST_PORT:-${spec.hostPort ?? spec.port}}:${spec.port}`];
		}
		if (spec.command) svc.command = spec.command;
		if (spec.workspace) {
			svc.stdin_open = true;
			svc.tty = true;
		}
		if (spec.healthcheck) {
			svc.healthcheck = {
				test: ["CMD-SHELL", spec.healthcheck],
				interval: "30s",
				timeout: "10s",
				retries: 5,
				start_period: "60s",
			};
		}
		if (spec.memoryLimit) {
			svc.deploy = { resources: { limits: { memory: spec.memoryLimit } } };
		}
		return svc;
	}

	return {
		id: spec.id,
		name: spec.name,
		icon: spec.icon,
		description: spec.description,
		runtime: spec.runtime,
		canBePrimary: spec.canBePrimary,
		canBeCompanion: true,
		platforms: spec.platforms,
		networkName: `${spec.id}-network`,
		imageVariants: { official: spec.image },
		defaultImageVariant: "official",

		buildGatewayService(
			_resolved: ResolverOutput,
			options: FrameworkComposeOptions,
			dependsOn?: Record<string, { condition: string }>,
		): GatewayBuildResult {
			const allVolumes = new Set(Object.keys(spec.volumes));
			const gateway = service(options, this.networkName, "");
			if (dependsOn && Object.keys(dependsOn).length > 0) gateway.depends_on = dependsOn;
			return { gatewayService: gateway, cliService: null, allVolumes };
		},

		buildCompanionService(_resolved: ResolverOutput, options: FrameworkComposeOptions) {
			// The composer puts companions on the primary's network and declares their volumes.
			return service(options, this.networkName, "");
		},

		generateConfig() {
			return null;
		},

		getBaseEnvVars(options: FrameworkEnvOptions): EnvLine[] {
			const lines: EnvLine[] = [
				{
					comment: `${spec.name} image override (default ${spec.image}:${spec.pinnedVersion})`,
					key: `${prefix}_IMAGE`,
					exampleValue: "",
					actualValue: "",
				},
			];
			if (spec.port) {
				lines.push({
					comment: `Host port for ${spec.name}`,
					key: `${prefix}_HOST_PORT`,
					exampleValue: String(spec.hostPort ?? spec.port),
					actualValue: String(spec.hostPort ?? spec.port),
				});
			}
			for (const e of spec.env) {
				if (e.secret) {
					lines.push({
						comment: e.comment,
						key: e.key,
						exampleValue: "",
						actualValue: options.generateSecrets
							? generateSecretValue(e.secret === true ? undefined : e.secret)
							: "",
					});
				} else if (e.fromEnv) {
					lines.push({
						comment: e.comment,
						key: e.key,
						exampleValue: "",
						actualValue: e.value ?? "",
					});
				}
			}
			return lines;
		},

		getMandatoryServices: () => [],
		getRecommendedServices: () => [],
		getProviderEnvKeys: () => [...spec.providerKeys],
		getEnvSectionName: () => `${spec.name} Core`,
	};
}

/** Named volumes a container agent mounts, for the composer to declare. */
export function containerAgentVolumes(svc: Record<string, unknown>): string[] {
	const vols = (svc.volumes as string[] | undefined) ?? [];
	return vols
		.map((v) => v.split(":")[0] ?? "")
		.filter(
			(name) =>
				name !== "" && !name.startsWith(".") && !name.startsWith("/") && !name.startsWith("$"),
		);
}
