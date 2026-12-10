import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import pc from "picocolors";

/** Lines of a dotenv file and the line ending it uses, so rewrites keep it. */
function splitLines(text: string): { lines: string[]; eol: string } {
	return { lines: text.split(/\r?\n/), eol: text.includes("\r\n") ? "\r\n" : "\n" };
}

function parseEnv(text: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const line of splitLines(text).lines) {
		const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
		if (m?.[1] !== undefined) out.set(m[1], m[2] ?? "");
	}
	return out;
}

/**
 * Keys whose value in .env differs from .env.example: the generator writes a
 * placeholder in the example and a generated or user-supplied value in .env.
 */
export function secretKeys(env: string, example: string): string[] {
	const e = parseEnv(env);
	const x = parseEnv(example);
	return [...e.entries()].filter(([k, v]) => v !== "" && x.get(k) !== v).map(([k]) => k);
}

function vaultConfig(opts: { addr?: string; mount?: string; path: string }) {
	const addr = (opts.addr ?? process.env.VAULT_ADDR ?? "").replace(/\/$/, "");
	const token = process.env.VAULT_TOKEN;
	if (!addr) throw new Error("Set --vault-addr or VAULT_ADDR.");
	if (!token) throw new Error("Set VAULT_TOKEN.");
	const mount = opts.mount ?? "secret";
	return { url: `${addr}/v1/${mount}/data/${opts.path}`, token };
}

const VAULT_PATH_FILE = ".boc/vault-path";

/**
 * The Vault path for this stack: --path, else the one saved for it, else a new
 * path unique to the stack (folder name plus a random suffix), saved so pull and
 * later pushes use the same one. Two stacks with the same folder name never share.
 */
function stackVaultPath(dir: string, explicit?: string): string {
	if (explicit) return explicit;
	const saved = join(dir, VAULT_PATH_FILE);
	if (existsSync(saved)) return readFileSync(saved, "utf8").trim();
	const name = (dir.split("/").pop() ?? "stack").replace(/[^A-Za-z0-9._-]/g, "-");
	const path = `better-openclaw/${name}-${randomBytes(4).toString("hex")}`;
	mkdirSync(dirname(saved), { recursive: true });
	writeFileSync(saved, `${path}\n`);
	return path;
}

/** Write a file that holds secrets: created 0600, then moved into place. */
function writeSecretFile(path: string, content: string): void {
	const tmp = `${path}.${process.pid}.tmp`;
	writeFileSync(tmp, content, { mode: 0o600 });
	renameSync(tmp, path);
}

/** Files besides .env that embed secret values (deployment bundles). */
function plaintextCopies(dir: string): string[] {
	return ["cloud-init.yml"].filter((f) => existsSync(join(dir, f)));
}

/**
 * Copy the stack's secret values to HashiCorp Vault (KV v2). With --scrub,
 * blanks them in .env afterwards, so the server keeps no plaintext copy at rest.
 */
export async function runSecretsPush(
	dirArg: string,
	opts: { addr?: string; mount?: string; path?: string; scrub?: boolean; json?: boolean },
): Promise<void> {
	const dir = resolve(dirArg);
	const envPath = join(dir, ".env");
	if (!existsSync(envPath)) throw new Error(`No .env in "${dir}".`);
	const env = readFileSync(envPath, "utf8");
	const example = existsSync(join(dir, ".env.example"))
		? readFileSync(join(dir, ".env.example"), "utf8")
		: "";
	const keys = secretKeys(env, example);
	const values = parseEnv(env);
	const path = stackVaultPath(dir, opts.path);
	const { url, token } = vaultConfig({ ...opts, path });

	// Merge with what Vault holds: keys blank here (scrubbed earlier) keep their saved values,
	// and an empty push never replaces the saved document.
	const existingRes = await fetch(url, { headers: { "X-Vault-Token": token } });
	const existing: Record<string, string> = existingRes.ok
		? (((await existingRes.json()) as { data?: { data?: Record<string, string> } }).data?.data ??
			{})
		: {};
	if (!existingRes.ok && existingRes.status !== 404)
		throw new Error(`Vault refused the read: HTTP ${existingRes.status}`);
	const pushed = Object.fromEntries(keys.map((k) => [k, values.get(k) ?? ""]));
	if (keys.length > 0) {
		const res = await fetch(url, {
			method: "POST",
			headers: { "X-Vault-Token": token, "Content-Type": "application/json" },
			body: JSON.stringify({ data: { ...existing, ...pushed } }),
		});
		if (!res.ok) throw new Error(`Vault refused the write: HTTP ${res.status} ${await res.text()}`);
	}

	const copies = plaintextCopies(dir);
	if (opts.scrub && keys.length > 0) {
		const { lines, eol } = splitLines(env);
		const scrubbed = lines
			.map((line) => {
				const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
				return m?.[1] && keys.includes(m[1]) ? `${m[1]}=` : line;
			})
			.join(eol);
		writeSecretFile(envPath, scrubbed);
	}
	if (opts.json)
		console.log(
			JSON.stringify({
				pushed: keys.length,
				path,
				scrubbed: !!opts.scrub,
				plaintextCopies: copies,
			}),
		);
	else {
		console.log(
			keys.length > 0
				? pc.green(`Stored ${keys.length} secrets at ${path} in Vault.`)
				: pc.yellow(`No secret values in .env to store; ${path} in Vault is unchanged.`),
		);
		if (opts.scrub && keys.length > 0)
			console.log(pc.dim("Blanked them in .env. Run `secrets pull` before `docker compose up`."));
		if (copies.length > 0)
			console.log(
				pc.yellow(
					`${copies.join(", ")} still embeds the original .env with its secrets; delete it, or regenerate it after \`secrets pull\`, before treating the server as scrubbed.`,
				),
			);
	}
}

/** Fill .env's secret values from Vault. Writes .env with mode 0600. */
export async function runSecretsPull(
	dirArg: string,
	opts: { addr?: string; mount?: string; path?: string; json?: boolean },
): Promise<void> {
	const dir = resolve(dirArg);
	const envPath = join(dir, ".env");
	if (!existsSync(envPath)) throw new Error(`No .env in "${dir}".`);
	const path = stackVaultPath(dir, opts.path);
	const { url, token } = vaultConfig({ ...opts, path });
	const res = await fetch(url, { headers: { "X-Vault-Token": token } });
	if (!res.ok) throw new Error(`Vault refused the read: HTTP ${res.status}`);
	const data =
		((await res.json()) as { data?: { data?: Record<string, string> } }).data?.data ?? {};
	let filled = 0;
	const { lines, eol } = splitLines(readFileSync(envPath, "utf8"));
	const env = lines
		.map((line) => {
			const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
			if (m?.[1] && m[1] in data) {
				filled++;
				return `${m[1]}=${data[m[1]]}`;
			}
			return line;
		})
		.join(eol);
	writeSecretFile(envPath, env);
	if (opts.json) console.log(JSON.stringify({ filled, path }));
	else console.log(pc.green(`Filled ${filled} secrets in .env from ${path}.`));
}
