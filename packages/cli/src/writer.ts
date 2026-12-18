import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import type { OperationsLogger } from "@better-openclaw/core";
import pc from "picocolors";

/**
 * Containers that write bind mounts run as PUID:PGID. Generated stacks default to
 * 1000:1000; written on this machine, they belong to this user, so use its ids.
 * Root keeps the default: root can write whatever the containers own.
 */
export function withHostOwner(env: string): string {
	const uid = process.getuid?.();
	const gid = process.getgid?.();
	if (uid === undefined || gid === undefined || uid === 0) return env;
	// Only the untouched 1000:1000 default; a pair someone set (even half of it) stays.
	if (!/^PUID=1000$/m.test(env) || !/^PGID=1000$/m.test(env)) return env;
	return env.replace(/^PUID=1000$/m, `PUID=${uid}`).replace(/^PGID=1000$/m, `PGID=${gid}`);
}

/**
 * Writes the generated project files to disk.
 *
 * - Creates the project directory and all necessary subdirectories
 * - Writes each file with its content
 * - Makes `.sh` files executable (chmod +x)
 * - In dry-run mode, only logs what would be created
 * - Optionally creates a tar.gz or zip archive of the output
 * - Refuses to overwrite a non-empty directory unless `force` is set
 */
export async function writeProject(
	projectDir: string,
	files: Record<string, string>,
	options?: {
		dryRun?: boolean;
		outputFormat?: string;
		force?: boolean;
		logger?: OperationsLogger;
		/** Runs after the files are written and before any archive, so its files go in the archive. */
		afterWrite?: () => void;
	},
): Promise<void> {
	const sortedPaths = Object.keys(files).sort();

	if (options?.dryRun) {
		console.log(pc.bold("\nDry run — files that would be created:\n"));
		for (const filePath of sortedPaths) {
			console.log(`  ${pc.cyan(join(projectDir, filePath))}`);
		}
		console.log(pc.dim(`\n  Total: ${sortedPaths.length} files`));
		return;
	}

	// Overwrite protection: refuse to write into a non-empty directory unless --force
	if (!options?.force && existsSync(projectDir)) {
		try {
			const entries = await readdir(projectDir);
			if (entries.length > 0) {
				throw new Error(
					`Directory "${projectDir}" already exists and is not empty. Use --force to overwrite.`,
				);
			}
		} catch (err) {
			if (err instanceof Error && err.message.includes("--force")) throw err;
			// readdir failed for another reason, continue
		}
	}

	// The archive is made inside the same access window: when openclaw/ had to be
	// borrowed for the write, its files are readable only until it's handed back.
	await withOpenClawAccess(projectDir, async () => {
		await writeFiles(projectDir, files, sortedPaths, options?.logger);

		options?.logger?.log({
			level: "info",
			category: "file_operation",
			message: `Written ${sortedPaths.length} files to ${projectDir}`,
			outcome: "success",
			filesAffected: { created: sortedPaths },
		});

		options?.afterWrite?.();

		const fmt = options?.outputFormat;
		if (fmt === "tar" || fmt === "zip") {
			await createArchive(projectDir, fmt);
		}
	});
}

/**
 * Runs a change to the project's files. The gateway's init step hands openclaw/ to
 * the container user (uid 1000); when that isn't us and the change is refused there,
 * take the directory back and run it once more. The next `up` hands it over again.
 */
export async function withOpenClawAccess<T>(
	projectDir: string,
	change: () => T | Promise<T>,
): Promise<T> {
	try {
		return await change();
	} catch (err) {
		if (!isOwnedByContainer(err, projectDir) || !reclaimOpenClawDir(projectDir)) throw err;
		try {
			return await change();
		} finally {
			// The gateway may be running: give it its files back whatever happened.
			if (!chownOpenClawDir(projectDir, GATEWAY_OWNER)) {
				console.log(
					pc.yellow(
						`  Couldn't hand ${resolve(projectDir, "openclaw")} back to the gateway; \`docker compose up -d\` will.`,
					),
				);
			}
		}
	}
}

/** The OpenClaw image's own user (`node`), which its init step gives the mounts to. */
const GATEWAY_OWNER = "1000:1000";

/**
 * Read a project file. Files the gateway owns (openclaw/ after its init step, often
 * mode 600) are read through a throwaway read-only container when this user can't
 * read them, which leaves their ownership alone while the gateway runs.
 */
export function readProjectFile(projectDir: string, path: string): string {
	const full = resolve(projectDir, path);
	try {
		return readFileSync(full, "utf8");
	} catch (err) {
		if (!isOwnedByContainer(err, projectDir)) throw err;
		const dir = resolve(projectDir, "openclaw");
		const result = spawnSync(
			"docker",
			[
				"run",
				"--rm",
				"--network",
				"none",
				"-v",
				`${dir}:/d:ro`,
				"busybox:1.37.0",
				"cat",
				`/d/${relative(dir, full)}`,
			],
			{ encoding: "utf8" },
		);
		if (result.status !== 0) {
			// Only busybox cat's own report about the file means it's missing; any other
			// failure (Docker, the mount) keeps the original error.
			if (/^cat: can't open '\/d\/.*': No such file or directory$/m.test(result.stderr ?? "")) {
				throw Object.assign(new Error(`${full}: no such file`), { code: "ENOENT", path: full });
			}
			throw err;
		}
		return result.stdout;
	}
}

function isOwnedByContainer(err: unknown, projectDir: string): boolean {
	const e = err as NodeJS.ErrnoException;
	if (e?.code !== "EACCES" && e?.code !== "EPERM") return false;
	return (
		typeof e.path === "string" && resolve(e.path).startsWith(`${resolve(projectDir, "openclaw")}/`)
	);
}

/** chown openclaw/ back to this user with a throwaway container (no sudo needed). */
export function reclaimOpenClawDir(projectDir: string): boolean {
	const uid = process.getuid?.();
	const gid = process.getgid?.();
	if (uid === undefined || gid === undefined) return false;
	console.log(
		pc.dim(
			`  ${resolve(projectDir, "openclaw")} belongs to the gateway's user; borrowing it to write.`,
		),
	);
	return chownOpenClawDir(projectDir, `${uid}:${gid}`);
}

/** chown openclaw/ with a throwaway container (no sudo needed). */
function chownOpenClawDir(projectDir: string, owner: string): boolean {
	const result = spawnSync(
		"docker",
		[
			"run",
			"--rm",
			"--network",
			"none",
			"-v",
			`${resolve(projectDir, "openclaw")}:/d`,
			"busybox:1.37.0",
			"chown",
			"-R",
			owner,
			"/d",
		],
		{ stdio: "ignore" },
	);
	return result.status === 0;
}

async function writeFiles(
	projectDir: string,
	files: Record<string, string>,
	sortedPaths: string[],
	logger?: OperationsLogger,
): Promise<void> {
	// Create root project directory
	await mkdir(projectDir, { recursive: true });

	// Collect all unique directories we need to create
	const dirs = new Set<string>();
	for (const filePath of sortedPaths) {
		const fullPath = join(projectDir, filePath);
		const dir = dirname(fullPath);
		dirs.add(dir);
	}

	// Create all directories
	for (const dir of dirs) {
		await mkdir(dir, { recursive: true });
	}

	logger?.info("file_operation", `Writing ${sortedPaths.length} files to ${projectDir}`);

	// Write all files
	for (const filePath of sortedPaths) {
		const fullPath = join(projectDir, filePath);
		const content = files[filePath];
		if (content === undefined) {
			continue;
		}
		await writeFile(fullPath, filePath === ".env" ? withHostOwner(content) : content, "utf-8");

		// Make shell scripts executable
		if (filePath.endsWith(".sh")) {
			try {
				await chmod(fullPath, 0o755);
			} catch {
				// chmod may not be supported on all platforms (e.g. Windows)
			}
		}
	}
}

/**
 * Creates a tar.gz or zip archive from the project directory.
 */
async function createArchive(projectDir: string, format: "tar" | "zip"): Promise<void> {
	const absDir = resolve(projectDir);
	const parentDir = dirname(absDir);
	const baseName = absDir.split(/[\\/]/).filter(Boolean).pop() ?? "openclaw-stack";

	try {
		if (format === "tar") {
			const archivePath = `${absDir}.tar.gz`;
			const result = spawnSync("tar", ["-czf", archivePath, "-C", parentDir, baseName], {
				stdio: "pipe",
			});
			if (result.error || result.status !== 0) {
				throw new Error(result.stderr?.toString() || result.error?.message || "tar command failed");
			}
			console.log(pc.green(`  Archive created: ${archivePath}`));
		} else {
			// zip
			const archivePath = `${absDir}.zip`;
			if (process.platform === "win32") {
				// Use PowerShell Compress-Archive on Windows
				const result = spawnSync(
					"powershell",
					[
						"-NoProfile",
						"-Command",
						`Compress-Archive -Path '${absDir}\\*' -DestinationPath '${archivePath}' -Force`,
					],
					{ stdio: "pipe" },
				);
				if (result.error || result.status !== 0) {
					throw new Error(
						result.stderr?.toString() || result.error?.message || "PowerShell command failed",
					);
				}
			} else {
				// We can't easily cd and execute across platforms with spawn without a shell,
				// but zip allows doing it via arguments or running from a cwd.
				const result = spawnSync("zip", ["-r", archivePath, baseName], {
					cwd: parentDir,
					stdio: "pipe",
				});
				if (result.error || result.status !== 0) {
					throw new Error(
						result.stderr?.toString() || result.error?.message || "zip command failed",
					);
				}
			}
			console.log(pc.green(`  Archive created: ${archivePath}`));
		}
	} catch (err) {
		console.log(
			pc.yellow(
				`  Warning: Could not create ${format} archive. ${err instanceof Error ? err.message : String(err)}`,
			),
		);
		console.log(pc.dim(`  The project files are still available in ${projectDir}`));
	}
}
