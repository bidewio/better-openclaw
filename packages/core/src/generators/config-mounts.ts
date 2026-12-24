import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

/**
 * Generated config files that full stacks mount into their services. Service
 * definitions hold only named volumes, because add-on stacks (clawexa) can't
 * ship arbitrary files; these mounts are added to the compose output instead.
 */
export interface ConfigMount {
	/** Project-relative path of a generated file or directory. */
	source: string;
	target: string;
}

export interface ServiceConfig {
	mounts?: ConfigMount[];
	environment?: Record<string, string>;
}

/** Add mounts (read-only) and environment to the named services of a compose file. */
export function withServiceConfig(compose: string, config: Record<string, ServiceConfig>): string {
	const doc = parseYaml(compose) as {
		services?: Record<string, { volumes?: string[]; environment?: Record<string, string> }>;
	} | null;
	let changed = false;
	for (const [name, { mounts = [], environment }] of Object.entries(config)) {
		const svc = doc?.services?.[name];
		if (!svc) continue;
		changed = true;
		svc.volumes = [...(svc.volumes ?? []), ...mounts.map((m) => `./${m.source}:${m.target}:ro`)];
		if (environment) svc.environment = { ...(svc.environment ?? {}), ...environment };
	}
	return changed ? stringifyYaml(doc, { lineWidth: 120, nullStr: "" }) : compose;
}
