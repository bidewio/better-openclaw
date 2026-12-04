import { getFrameworkById } from "../frameworks/index.js";
import type { AgentFrameworkDefinition } from "../frameworks/types.js";
import type { GenerationInput, ResolvedService, ResolverOutput } from "../types.js";
import {
	type IrAgent,
	type IrEnvVar,
	type IrHealthCheck,
	type IrPort,
	type IrService,
	STACK_IR_VERSION,
	type StackIR,
} from "./types.js";

const DEFAULT_GATEWAY_PORT = 18789;

/** Expand compose-style `${VAR:-default}` / `${VAR}` references to their defaults. */
export function expandDefaults(value: string): string {
	return value.replace(/\$\{([A-Z0-9_]+)(?::?-([^}]*))?\}/g, (_m, _name, def) => def ?? "");
}

/** Parse compose port strings like "18789:18789", "${P:-3000}:42617", "127.0.0.1:80:80/tcp". */
export function parseComposePort(spec: string): IrPort | null {
	const parts = expandDefaults(spec)
		.replace(/\/(tcp|udp)$/, "")
		.split(":");
	const container = Number(parts[parts.length - 1]);
	const host = parts.length > 1 ? Number(parts[parts.length - 2]) : undefined;
	if (!Number.isInteger(container) || container < 1) return null;
	return {
		container,
		host: host && Number.isInteger(host) ? host : undefined,
		exposed: true,
	};
}

function healthFromCompose(test: unknown): IrHealthCheck | undefined {
	if (!test) return undefined;
	let command: string;
	if (Array.isArray(test)) {
		const [kind, ...rest] = test.map(String);
		if (kind === "NONE") return undefined;
		command = kind === "CMD-SHELL" ? rest.join(" ") : rest.map(shellQuoteIfNeeded).join(" ");
	} else {
		command = String(test).replace(/^CMD-SHELL\s+/, "");
	}
	return { command, intervalSeconds: 30 };
}

function shellQuoteIfNeeded(arg: string): string {
	if (arg === "||" || arg === "&&") return arg;
	return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

function parseIntervalSeconds(interval: string | undefined): number {
	const m = interval?.match(/^(\d+)(s|m)?$/);
	if (!m) return 30;
	return Number(m[1]) * (m[2] === "m" ? 60 : 1);
}

function agentFromFramework(
	fw: AgentFrameworkDefinition,
	resolved: ResolverOutput,
	input: GenerationInput,
): IrAgent {
	const build = fw.buildGatewayService(resolved, {
		projectName: input.projectName,
		proxy: input.proxy,
		domain: input.domain,
		gpu: input.gpu,
		platform: input.platform ?? "linux/amd64",
		deployment: input.deployment,
		frameworkVersion: input.openclawVersion,
		frameworkImageVariant: fw.defaultImageVariant,
		hardened: input.hardened ?? true,
		frameworkInstallMethod: input.openclawInstallMethod ?? "docker",
	});
	const svc = build.gatewayService as {
		image?: string;
		build?: unknown;
		command?: string | string[];
		ports?: string[];
		environment?: Record<string, string> | string[];
		healthcheck?: { test?: unknown };
	};

	const env: IrEnvVar[] = [];
	const providerKeys = new Set(fw.getProviderEnvKeys());
	const rawEnv = svc.environment ?? {};
	const entries: [string, string][] = Array.isArray(rawEnv)
		? rawEnv.map((e) => {
				const i = e.indexOf("=");
				return i === -1 ? [e, ""] : [e.slice(0, i), e.slice(i + 1)];
			})
		: Object.entries(rawEnv).map(([k, v]) => [k, String(v ?? "")]);
	for (const [key, value] of entries) {
		const secret = providerKeys.has(key) || /(KEY|TOKEN|SECRET|PASSWORD)$/.test(key);
		env.push({ key, value: secret ? "" : expandDefaults(value), secret });
	}

	const command = Array.isArray(svc.command)
		? svc.command.map((c) => shellQuoteIfNeeded(expandDefaults(c))).join(" ")
		: svc.command
			? expandDefaults(svc.command)
			: undefined;

	return {
		frameworkId: fw.id,
		name: fw.name,
		runtime: fw.runtime,
		image: svc.build || !svc.image ? null : expandDefaults(svc.image),
		command,
		ports: (svc.ports ?? []).map(parseComposePort).filter((p): p is IrPort => p !== null),
		env,
		healthCheck: healthFromCompose(svc.healthcheck?.test),
		providerEnvKeys: [...providerKeys],
	};
}

function serviceToIr(svc: ResolvedService): IrService {
	const d = svc.definition;
	return {
		id: d.id,
		name: d.name,
		category: d.category,
		image: d.image ? `${d.image}:${d.imageTag ?? "latest"}` : (d.prebuiltImage ?? null),
		ports: d.ports.map((p) => ({
			container: p.container,
			host: p.host,
			description: p.description,
			exposed: p.exposed,
		})),
		env: d.environment.map((e) => ({
			key: e.key,
			value: e.secret ? "" : e.defaultValue,
			secret: e.secret,
			description: e.description,
		})),
		volumes: d.volumes.map((v) => ({ name: v.name, path: v.containerPath })),
		dependsOn: [...d.dependsOn],
		healthCheck: d.healthcheck
			? {
					command: d.healthcheck.test.replace(/^CMD-SHELL\s+/, ""),
					intervalSeconds: parseIntervalSeconds(d.healthcheck.interval),
				}
			: undefined,
		gpuRequired: d.gpuRequired,
		minMemoryMB: d.minMemoryMB,
		native: (d.nativeRecipes ?? []).map((r) => ({
			platform: r.platform,
			installSteps: [...r.installSteps],
			startCommand: r.startCommand,
			systemdUnit: r.systemdUnit,
		})),
		addedBy: svc.addedBy,
	};
}

/**
 * Build the target-neutral Stack IR from resolver output.
 *
 * Agent data comes from each framework adapter's existing gateway builder, so
 * all registered frameworks are covered without per-adapter changes.
 */
export function buildStackIR(resolved: ResolverOutput, input: GenerationInput): StackIR {
	const primaryId = input.primaryFramework ?? resolved.primaryFramework ?? "openclaw";
	const primary = getFrameworkById(primaryId);
	const companions = (input.companionFrameworks ?? [])
		.filter((id) => id !== primaryId)
		.map((id) => getFrameworkById(id))
		.filter((fw): fw is AgentFrameworkDefinition => !!fw && fw.canBeCompanion);

	return {
		irVersion: STACK_IR_VERSION,
		projectName: input.projectName,
		agent: primary ? agentFromFramework(primary, resolved, input) : null,
		companions: companions.map((fw) => agentFromFramework(fw, resolved, input)),
		services: resolved.services.map(serviceToIr),
		aiProviders: [...(input.aiProviders ?? [])],
		proxy: { type: input.proxy ?? "none", domain: input.domain },
		resources: { estimatedMemoryMB: resolved.estimatedMemoryMB, gpu: input.gpu ?? false },
		platform: input.platform ?? "linux/amd64",
	};
}

/** Main port of the agent, used for health polling and public URLs. */
export function agentPrimaryPort(ir: StackIR): number {
	return ir.agent?.ports[0]?.container ?? DEFAULT_GATEWAY_PORT;
}
