import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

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

export interface SnapshotVolume {
	/** Volume key in the compose file, e.g. "postgres-data". */
	key: string;
	/** Docker volume name at snapshot time, e.g. "mystack_postgres-data". */
	name: string;
	file: string;
}

export interface SnapshotManifest {
	id: string;
	createdAt: string;
	project: string;
	stackHash?: string;
	/** Ledger seq of the revision that was running when the snapshot was taken. */
	revision?: number;
	volumes: SnapshotVolume[];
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
	return join(resolve(dir), SNAPSHOTS_DIR, id);
}

export function listSnapshots(dir: string): SnapshotManifest[] {
	const root = join(resolve(dir), SNAPSHOTS_DIR);
	if (!existsSync(root)) return [];
	return readdirSync(root)
		.map((id) => join(root, id, "manifest.json"))
		.filter((p) => existsSync(p))
		.map((p) => JSON.parse(readFileSync(p, "utf8")) as SnapshotManifest)
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function readSnapshot(dir: string, id: string): SnapshotManifest {
	const path = join(snapshotDir(dir, id), "manifest.json");
	if (!existsSync(path)) throw new Error(`No snapshot "${id}" in ${resolve(dir)}`);
	return JSON.parse(readFileSync(path, "utf8")) as SnapshotManifest;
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
	const project = composeProject(dir, run);
	const volumes = projectVolumes(project, run);
	const createdAt = new Date().toISOString();
	const id = opts.id ?? `snap-${createdAt.replace(/[:.]/g, "-").slice(0, 19)}`;
	const target = snapshotDir(dir, id);
	mkdirSync(target, { recursive: true });

	const wasRunning = run("docker", ["compose", "ps", "-q"], { cwd: dir }).trim() !== "";
	if (wasRunning) run("docker", ["compose", "stop"], { cwd: dir });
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
	} finally {
		if (wasRunning) run("docker", ["compose", "start"], { cwd: dir });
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
	return manifest;
}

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
			`find /volume -mindepth 1 -delete && tar xzf /backup/${v.file} -C /volume`,
		]);
	}
	return manifest;
}
