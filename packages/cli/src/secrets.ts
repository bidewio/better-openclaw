import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import pc from "picocolors";

function parseEnv(text: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const line of text.split("\n")) {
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
	const path = opts.path ?? `better-openclaw/${dir.split("/").pop()}`;
	const { url, token } = vaultConfig({ ...opts, path });

	const res = await fetch(url, {
		method: "POST",
		headers: { "X-Vault-Token": token, "Content-Type": "application/json" },
		body: JSON.stringify({ data: Object.fromEntries(keys.map((k) => [k, values.get(k) ?? ""])) }),
	});
	if (!res.ok) throw new Error(`Vault refused the write: HTTP ${res.status} ${await res.text()}`);

	if (opts.scrub) {
		const scrubbed = env
			.split("\n")
			.map((line) => {
				const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
				return m?.[1] && keys.includes(m[1]) ? `${m[1]}=` : line;
			})
			.join("\n");
		writeFileSync(envPath, scrubbed);
	}
	if (opts.json) console.log(JSON.stringify({ pushed: keys.length, path, scrubbed: !!opts.scrub }));
	else {
		console.log(pc.green(`Stored ${keys.length} secrets at ${path} in Vault.`));
		if (opts.scrub)
			console.log(pc.dim("Blanked them in .env. Run `secrets pull` before `docker compose up`."));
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
	const path = opts.path ?? `better-openclaw/${dir.split("/").pop()}`;
	const { url, token } = vaultConfig({ ...opts, path });
	const res = await fetch(url, { headers: { "X-Vault-Token": token } });
	if (!res.ok) throw new Error(`Vault refused the read: HTTP ${res.status}`);
	const data =
		((await res.json()) as { data?: { data?: Record<string, string> } }).data?.data ?? {};
	let filled = 0;
	const env = readFileSync(envPath, "utf8")
		.split("\n")
		.map((line) => {
			const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
			if (m?.[1] && m[1] in data) {
				filled++;
				return `${m[1]}=${data[m[1]]}`;
			}
			return line;
		})
		.join("\n");
	writeFileSync(envPath, env);
	chmodSync(envPath, 0o600);
	if (opts.json) console.log(JSON.stringify({ filled, path }));
	else console.log(pc.green(`Filled ${filled} secrets in .env from ${path}.`));
}
