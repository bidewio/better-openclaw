import { generate } from "../generate.js";
import { getAllServices, getServiceById } from "../services/registry.js";
import type { GenerationInput, GenerationResult, ServiceDefinition } from "../types.js";
import { CORE_VERSION } from "../version.js";
import { canonicalJson, sha256 } from "./hash.js";

export const LOCKFILE_NAME = "stack.lock.json";
export const LOCKFILE_VERSION = 1;

export interface LockedService {
	id: string;
	/** `image:tag`, `image:tag@sha256:…`, or `build:<repo>#<ref>:<dockerfile>` for source builds. */
	image: string;
	ports: number[];
	volumes: string[];
}

export interface StackLockfile {
	lockfileVersion: number;
	generator: { name: "better-openclaw"; coreVersion: string };
	/** Hash of every service definition the generator knew, so a registry change is detectable. */
	registryHash: string;
	/** The exact generation input. Holds no secret values. */
	input: GenerationInput;
	services: LockedService[];
	/** Environment variable names. Values, including generated secrets, are never stored. */
	envKeys: string[];
	/** sha256 of each generated file after removing timestamps and secret values. */
	files: Record<string, string>;
	/** One hash over `files`: equal hashes mean equal stacks. */
	stackHash: string;
}

/** An ISO-8601 instant, as `new Date().toISOString()` writes it. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const GENERATED_AT_LINE = /^\s*#.*Generated at \d{4}-\d{2}-\d{2}T[\d:.]+Z?\s*$/;
/** A timestamp member on its own line, for JSON-with-comments files that JSON.parse rejects. */
const TIMESTAMP_MEMBER_LINE =
	/^\s*"\w+"\s*:\s*"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z",?\s*$/;

/** Files that only carry secret values or per-run noise: hashed by their keys alone. */
function isEnvFile(path: string): boolean {
	const name = path.split("/").pop() ?? path;
	return name === ".env" || name.startsWith(".env.");
}

/** Keys of a dotenv file, in order, without values or comments. */
export function envKeysOf(content: string): string[] {
	const keys: string[] = [];
	for (const line of content.split("\n")) {
		const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
		if (m?.[1]) keys.push(m[1]);
	}
	return keys;
}

function stripTimestamps(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(stripTimestamps);
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
			// Generation time stamped into a config file: same stack, different run.
			out[k] = typeof v === "string" && ISO_INSTANT.test(v) ? "<timestamp>" : stripTimestamps(v);
		}
		return out;
	}
	return value;
}

/**
 * The part of a generated file that must be identical between two runs with the
 * same input: timestamps removed, and for env files only the variable names.
 */
export function normalizeForHash(path: string, content: string): string {
	if (isEnvFile(path)) return envKeysOf(content).join("\n");
	if (path.endsWith(".json")) {
		try {
			return canonicalJson(stripTimestamps(JSON.parse(content)));
		} catch {
			// Not valid JSON: fall through to line handling.
		}
	}
	return content
		.split("\n")
		.filter((line) => !GENERATED_AT_LINE.test(line) && !TIMESTAMP_MEMBER_LINE.test(line))
		.join("\n");
}

export function hashFiles(files: Record<string, string>): Record<string, string> {
	const out: Record<string, string> = {};
	for (const path of Object.keys(files).sort()) {
		if (path === LOCKFILE_NAME) continue;
		out[path] = sha256(normalizeForHash(path, files[path] ?? ""));
	}
	return out;
}

export function stackHashOf(fileHashes: Record<string, string>): string {
	return sha256(
		Object.keys(fileHashes)
			.sort()
			.map((p) => `${p}\0${fileHashes[p]}`)
			.join("\n"),
	);
}

export function imageRefOf(def: ServiceDefinition): string {
	if (def.image) return def.imageTag ? `${def.image}:${def.imageTag}` : def.image;
	if (def.gitSource) {
		const dockerfile = def.buildContext?.dockerfile ?? "Dockerfile";
		return `build:${def.gitSource.repoUrl}#${def.gitSource.branch ?? "HEAD"}:${dockerfile}`;
	}
	return "unknown";
}

let cachedRegistryHash: string | undefined;
/** Hash of the whole service registry. Cached: definitions are static for a process. */
export function registryHash(): string {
	cachedRegistryHash ??= sha256(
		canonicalJson([...getAllServices()].sort((a, b) => a.id.localeCompare(b.id))),
	);
	return cachedRegistryHash;
}

/** Build the lockfile for a generation. Pure: no clock, no randomness. */
export function buildLockfile(input: GenerationInput, result: GenerationResult): StackLockfile {
	const services: LockedService[] = result.metadata.resolvedServices
		.map((id) => getServiceById(id))
		.filter((d): d is ServiceDefinition => !!d)
		.map((def) => ({
			id: def.id,
			image: imageRefOf(def),
			ports: def.ports.map((p) => p.container).sort((a, b) => a - b),
			volumes: def.volumes.map((v) => `${v.name}:${v.containerPath}`).sort(),
		}))
		.sort((a, b) => a.id.localeCompare(b.id));

	const files = hashFiles(result.files);
	return {
		lockfileVersion: LOCKFILE_VERSION,
		generator: { name: "better-openclaw", coreVersion: CORE_VERSION },
		registryHash: registryHash(),
		input,
		services,
		envKeys: envKeysOf(result.files[".env"] ?? "").sort(),
		files,
		stackHash: stackHashOf(files),
	};
}

export function serializeLockfile(lock: StackLockfile): string {
	return `${JSON.stringify(lock, null, 2)}\n`;
}

export function parseLockfile(text: string): StackLockfile {
	const lock = JSON.parse(text) as StackLockfile;
	if (lock?.lockfileVersion !== LOCKFILE_VERSION || typeof lock.stackHash !== "string") {
		throw new Error(`Unsupported lockfile (version ${String(lock?.lockfileVersion)})`);
	}
	return lock;
}

export interface FileDrift {
	path: string;
	status: "changed" | "missing" | "added";
}

/** Compare file hashes: what differs between `expected` and `actual`. */
export function diffFileHashes(
	expected: Record<string, string>,
	actual: Record<string, string>,
): FileDrift[] {
	const drift: FileDrift[] = [];
	for (const path of Object.keys(expected).sort()) {
		if (!(path in actual)) drift.push({ path, status: "missing" });
		else if (actual[path] !== expected[path]) drift.push({ path, status: "changed" });
	}
	for (const path of Object.keys(actual).sort()) {
		if (!(path in expected)) drift.push({ path, status: "added" });
	}
	return drift;
}

export interface LockfileVerification {
	/** True when regenerating from the lockfile's input gives the same stack hash. */
	reproducible: boolean;
	coreVersionMatches: boolean;
	registryMatches: boolean;
	expectedStackHash: string;
	actualStackHash: string;
	/** Generated files whose content would differ today. */
	drift: FileDrift[];
}

/**
 * Regenerate from the lockfile's own input and compare. A mismatch with the same
 * core version and registry means generation is not deterministic; a mismatch
 * after an upgrade shows what the upgrade would change.
 */
export function verifyLockfile(lock: StackLockfile): LockfileVerification {
	const regenerated = buildLockfile(lock.input, generate(lock.input));
	return {
		reproducible: regenerated.stackHash === lock.stackHash,
		coreVersionMatches: regenerated.generator.coreVersion === lock.generator.coreVersion,
		registryMatches: regenerated.registryHash === lock.registryHash,
		expectedStackHash: lock.stackHash,
		actualStackHash: regenerated.stackHash,
		drift: diffFileHashes(lock.files, regenerated.files),
	};
}
