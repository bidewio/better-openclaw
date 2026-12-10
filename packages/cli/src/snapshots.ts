import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";

/** Image used to copy volume contents in and out. Pinned like every other image. */
export const SNAPSHOT_IMAGE = "alpine:3.20";
export const SNAPSHOTS_DIR = ".boc/snapshots";

export type Runner = (cmd: string, args: string[], opts?: { cwd?: string }) => string;

export const defaultRunner: Runner = (cmd, args, opts) =>
	execFileSync(cmd, args, {
		cwd: opts?.cwd,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});

/** A snapshot id is one path component: letters, digits, dot, dash, underscore. */
const SNAPSHOT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** An archive is a bare file name in the snapshot directory. */
const ARCHIVE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.tar\.gz$/;

export const SnapshotVolumeSchema = z.object({
	/** Volume key in the compose file, e.g. "postgres-data". */
	key: z.string().min(1),
	/** Docker volume name at snapshot time, e.g. "mystack_postgres-data". */
	name: z.string().min(1),
	file: z.string().regex(ARCHIVE_NAME, "archive must be a bare .tar.gz file name"),
});
export type SnapshotVolume = z.infer<typeof SnapshotVolumeSchema>;

export const SnapshotManifestSchema = z.object({
	id: z.string().regex(SNAPSHOT_ID),
	createdAt: z.string(),
	project: z.string(),
	stackHash: z.string().optional(),
	/** Ledger seq of the revision that was running when the snapshot was taken. */
	revision: z.number().int().optional(),
	volumes: z.array(SnapshotVolumeSchema),
});
export type SnapshotManifest = z.infer<typeof SnapshotManifestSchema>;

export function checkSnapshotId(id: string): string {
	if (!SNAPSHOT_ID.test(id))
		throw new Error(
			`Invalid snapshot id "${id}": use letters, digits, ".", "-" and "_" (no slashes).`,
		);
	return id;
}

function parseManifest(path: string): SnapshotManifest {
	let raw: unknown;
	try {
		raw = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		throw new Error(`Snapshot manifest is not valid JSON: ${path}`);
	}
	const parsed = SnapshotManifestSchema.safeParse(raw);
	if (!parsed.success)
		throw new Error(`Snapshot manifest is malformed (${parsed.error.issues[0]?.message}): ${path}`);
	return parsed.data;
}

/** Compose project name, as docker compose resolves it for `dir`. */
export function composeProject(dir: string, run: Runner = defaultRunner): string {
	const config = JSON.parse(run("docker", ["compose", "config", "--format", "json"], { cwd: dir }));
	if (!config?.name) throw new Error("Could not read the compose project name");
	return String(config.name);
}

/** Named volumes that belong to the project, with their compose keys. */
export function projectVolumes(
	project: string,
	run: Runner = defaultRunner,
): { key: string; name: string }[] {
	const out = run("docker", [
		"volume",
		"ls",
		"--filter",
		`label=com.docker.compose.project=${project}`,
		"--format",
		'{{.Name}}\t{{.Label "com.docker.compose.volume"}}',
	]);
	return out
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const [name = "", key = ""] = line.split("\t");
			return { name, key: key || name.replace(`${project}_`, "") };
		});
}

export function snapshotDir(dir: string, id: string): string {
	return join(resolve(dir), SNAPSHOTS_DIR, checkSnapshotId(id));
}

export function listSnapshots(dir: string): SnapshotManifest[] {
	const root = join(resolve(dir), SNAPSHOTS_DIR);
	if (!existsSync(root)) return [];
	const out: SnapshotManifest[] = [];
	for (const id of readdirSync(root)) {
		if (!SNAPSHOT_ID.test(id)) continue; // staging directories and stray files
		const path = join(root, id, "manifest.json");
		if (!existsSync(path)) continue;
		try {
			out.push(parseManifest(path));
		} catch {
			// a malformed manifest is skipped in listings; readSnapshot reports it
		}
	}
	return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Read and check a snapshot: the manifest is valid and every archive it names exists. */
export function readSnapshot(dir: string, id: string): SnapshotManifest {
	const path = join(snapshotDir(dir, id), "manifest.json");
	if (!existsSync(path)) throw new Error(`No snapshot "${id}" in ${resolve(dir)}`);
	const manifest = parseManifest(path);
	for (const v of manifest.volumes) {
		if (!existsSync(join(snapshotDir(dir, id), v.file)))
			throw new Error(`Snapshot "${id}" is incomplete: ${v.file} is missing`);
	}
	return manifest;
}

/** Compose volume keys a snapshot does not cover, out of `keys`. */
export function uncoveredVolumes(manifest: SnapshotManifest, keys: string[]): string[] {
	const have = new Set(manifest.volumes.map((v) => v.key));
	return keys.filter((k) => !have.has(k));
}

/**
 * Copy every named volume of the stack into .boc/snapshots/<id>/ as tar.gz.
 * Stops the stack for a consistent copy and starts it again afterwards.
 */
export function createSnapshot(
	dirArg: string,
	opts: { id?: string; stackHash?: string; revision?: number; run?: Runner } = {},
): SnapshotManifest {
	const dir = resolve(dirArg);
	const run = opts.run ?? defaultRunner;
	const createdAt = new Date().toISOString();
	const id = checkSnapshotId(opts.id ?? `snap-${createdAt.replace(/[:.]/g, "-").slice(0, 19)}`);
	const published = snapshotDir(dir, id);
	// A published snapshot is never overwritten; check before stopping anything.
	if (existsSync(published)) throw new Error(`Snapshot "${id}" already exists; choose another id.`);
	const project = composeProject(dir, run);
	const volumes = projectVolumes(project, run);
	// Write into a staging directory and publish it only when every archive is done.
	const target = join(resolve(dir), SNAPSHOTS_DIR, `.staging-${id}-${process.pid}`);
	rmSync(target, { recursive: true, force: true });
	mkdirSync(target, { recursive: true });

	// Only the services running now are stopped, and only they are started again.
	const running = run("docker", ["compose", "ps", "--services", "--status", "running"], {
		cwd: dir,
	})
		.split("\n")
		.map((l) => l.trim())
		.filter(Boolean);
	if (running.length > 0) run("docker", ["compose", "stop", ...running], { cwd: dir });
	const saved: SnapshotVolume[] = [];
	try {
		for (const v of volumes) {
			const file = `${v.key}.tar.gz`;
			run("docker", [
				"run",
				"--rm",
				"-v",
				`${v.name}:/volume:ro`,
				"-v",
				`${target}:/backup`,
				SNAPSHOT_IMAGE,
				"tar",
				"czf",
				`/backup/${file}`,
				"-C",
				"/volume",
				".",
			]);
			saved.push({ key: v.key, name: v.name, file });
		}
	} catch (err) {
		rmSync(target, { recursive: true, force: true });
		throw err;
	} finally {
		if (running.length > 0) run("docker", ["compose", "start", ...running], { cwd: dir });
	}

	const manifest: SnapshotManifest = {
		id,
		createdAt,
		project,
		stackHash: opts.stackHash,
		revision: opts.revision,
		volumes: saved,
	};
	writeFileSync(join(target, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
	renameSync(target, published);
	return manifest;
}

/**
 * Extract into a staging directory first; the old contents are removed only
 * after the archive extracted completely. The archive name
 * arrives as $1, never as part of the script.
 */
const RESTORE_SCRIPT = [
	"set -e",
	// Stage in the container's own filesystem, never inside the volume: no name
	// in the archive or the volume can collide with it.
	"stage=$(mktemp -d /tmp/boc-restore.XXXXXX)",
	'tar xzf "/backup/$1" -C "$stage"',
	"find /volume -mindepth 1 -maxdepth 1 -exec rm -rf {} +",
	'cp -a "$stage"/. /volume/',
	// The archive's root ownership and mode belong to the volume root too.
	'chown "$(stat -c %u:%g "$stage")" /volume',
	'chmod "$(stat -c %a "$stage")" /volume',
	'rm -rf "$stage"',
].join("\n");

/**
 * Replace the stack's volume contents with a snapshot. The stack in `targetDir`
 * must be stopped. With `fromDir`, restores a snapshot taken from another stack
 * (used by fork), mapping volumes by their compose key.
 */
export function restoreSnapshot(
	targetDirArg: string,
	id: string,
	opts: { fromDir?: string; run?: Runner } = {},
): SnapshotManifest {
	const targetDir = resolve(targetDirArg);
	const run = opts.run ?? defaultRunner;
	const source = resolve(opts.fromDir ?? targetDir);
	// readSnapshot checks every archive exists before any volume is touched.
	const manifest = readSnapshot(source, id);
	const project = composeProject(targetDir, run);
	const backup = snapshotDir(source, id);
	for (const v of manifest.volumes) {
		const name = `${project}_${v.key}`;
		run("docker", [
			"volume",
			"create",
			"--label",
			`com.docker.compose.project=${project}`,
			"--label",
			`com.docker.compose.volume=${v.key}`,
			name,
		]);
		run("docker", [
			"run",
			"--rm",
			"-v",
			`${name}:/volume`,
			"-v",
			`${backup}:/backup:ro`,
			SNAPSHOT_IMAGE,
			"sh",
			"-c",
			RESTORE_SCRIPT,
			"restore",
			v.file,
		]);
	}
	return manifest;
}
