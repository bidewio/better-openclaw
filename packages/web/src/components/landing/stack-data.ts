import { createHash } from "node:crypto";
import {
	type GenerationInput,
	generate,
	getAllFrameworks,
	getAllPresets,
	getAllServices,
	getAllSkillPacks,
	getPresetById,
	resolve,
	SandboxProviderSchema,
} from "@better-openclaw/core";

/*
 * Everything the landing page shows about the product is computed here, at
 * build time, from the same core the CLI uses. Nothing is typed in by hand,
 * so the page cannot drift from what `create-better-openclaw` produces.
 */

const PRESET_ID = "researcher";
const PROJECT = "research";

/** Mirrors the CLI's input for `create-better-openclaw research --preset researcher --yes`. */
function cliInput(services: string[], skillPacks: string[]): GenerationInput {
	return {
		projectName: PROJECT,
		services,
		skillPacks,
		aiProviders: [],
		gsdRuntimes: [],
		notificationProviders: [],
		proxy: "none",
		gpu: false,
		platform: "linux/amd64",
		deployment: "local",
		deploymentType: "docker",
		generateSecrets: true,
		openclawVersion: "latest",
		monitoring: false,
		openclawImage: "official",
		openclawInstallMethod: "docker",
		hardened: true,
		deployTarget: "local",
	} as GenerationInput;
}

export interface Container {
	id: string;
	name: string;
	port: number | null;
	role: string;
}

const ROLES: Record<string, string> = {
	database: "data",
	cache: "cache",
	"vector-db": "vectors",
	search: "search",
	browser: "browser",
	proxy: "proxy",
	backend: "backend",
	networking: "network",
	dev: "dashboard",
};

/** Where a category word reads wrong for a specific service, say what it does. */
const ROLE_BY_ID: Record<string, string> = {
	tailscale: "private network",
	"mission-control": "dashboard",
	convex: "backend",
};

/** Container names stay short enough to stencil: "Qdrant Vector DB" is "Qdrant". */
function shortName(name: string): string {
	return name.replace(/\s+(Vector DB|Server|DB)$/i, "");
}

/** ISO 6346 check digit: letters skip multiples of 11, positions weigh 2^i. */
function isoCheckDigit(code: string): number {
	const values: Record<string, number> = {};
	let v = 10;
	for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
		if (v % 11 === 0) v++;
		values[letter] = v++;
	}
	let sum = 0;
	for (const [i, ch] of [...code].entries()) {
		const n = /\d/.test(ch) ? Number(ch) : (values[ch] ?? 0);
		sum += n * 2 ** i;
	}
	return (sum % 11) % 10;
}

function buildStack() {
	const preset = getPresetById(PRESET_ID);
	if (!preset) throw new Error(`Preset ${PRESET_ID} is missing from the registry`);
	const skillPacks = preset.skillPacks ?? [];
	const result = generate(cliInput(preset.services, skillPacks));
	const compose = result.files["docker-compose.yml"] ?? "";
	const resolved = resolve({
		services: preset.services,
		skillPacks,
		aiProviders: [],
		gsdRuntimes: [],
		platform: "linux/amd64",
		gpu: false,
	} as Parameters<typeof resolve>[0]);

	const containers: Container[] = resolved.services.map(({ definition }) => ({
		id: definition.id,
		name: shortName(definition.name),
		port: definition.ports?.find((p) => p.exposed)?.host ?? null,
		role: ROLE_BY_ID[definition.id] ?? ROLES[definition.category] ?? definition.category,
	}));

	const files = Object.keys(result.files).sort();
	const serviceCount = getAllServices().length;
	const serial = String(serviceCount).padEnd(6, "0").slice(0, 6);
	const owner = `BOCU${serial}`;

	return {
		presetName: preset.name,
		containers,
		composeHash: createHash("sha256").update(compose).digest("hex"),
		memoryGB: Math.round((resolved.estimatedMemoryMB / 1024) * 10) / 10,
		files,
		plate: { owner: "BOCU", serial, check: isoCheckDigit(owner) },
		counts: {
			services: serviceCount,
			presets: getAllPresets().length,
			skillPacks: getAllSkillPacks().length,
			sandboxes: SandboxProviderSchema.options.length,
		},
		frameworks: getAllFrameworks().map((f) => f.name),
	};
}

export const stack = buildStack();
