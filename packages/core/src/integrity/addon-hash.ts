import type { AddonStackResult } from "../types.js";
import { canonicalJson, sha256 } from "./hash.js";
import { envKeysOf, normalizeForHash } from "./lockfile.js";

/**
 * A content hash for a clawexa addon stack, comparable across runs: secret
 * values are reduced to their keys and timestamps are removed, as in the
 * stack lockfile. Clawexa can store it beside each provisioned instance to
 * detect drift, and re-apply a stored result to roll back.
 * Pure and non-throwing: it never touches generateAddonStack's contract.
 */
export function addonStackHash(result: AddonStackResult): string {
	const { composeOverride, envFile, envVars, ...rest } = result;
	return sha256(
		canonicalJson({
			composeOverride: normalizeForHash("docker-compose.override.yml", composeOverride),
			envKeys: envKeysOf(envFile).sort(),
			envVars: envVars.map((g) => ({
				serviceName: g.serviceName,
				vars: g.vars.map((v) => ({ key: v.key, secret: v.secret, value: v.secret ? "" : v.value })),
			})),
			rest,
		}),
	);
}
