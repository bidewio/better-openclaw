import { getAllPresets } from "../presets/registry.js";
import { resolve } from "../resolver.js";

/**
 * "core" services are the ones a preset uses, directly or as a dependency.
 * Each preset is booted in CI (.github/workflows/preset-boot.yml), so these are
 * the services better-openclaw guarantees. Everything else is "community":
 * available, schema-checked and image-pinned, but not booted end to end.
 */
export type SupportTier = "core" | "community";

let coreIds: Set<string> | undefined;

export function getCoreServiceIds(): Set<string> {
	if (coreIds) return coreIds;
	const ids = new Set<string>();
	for (const preset of getAllPresets()) {
		const out = resolve({
			services: preset.services,
			skillPacks: preset.skillPacks ?? [],
			proxy: "none",
			gpu: false,
			platform: "linux/amd64",
			monitoring: false,
		});
		for (const s of out.services) ids.add(s.definition.id);
	}
	coreIds = ids;
	return ids;
}

export function getSupportTier(serviceId: string): SupportTier {
	return getCoreServiceIds().has(serviceId) ? "core" : "community";
}
