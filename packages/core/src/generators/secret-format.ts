import { randomBytes } from "node:crypto";
import type { z } from "zod";
import type { SecretFormatSchema } from "../schema.js";

/** Secret format as written in definitions (schema input, before defaults apply). */
export type SecretFormat = z.input<typeof SecretFormatSchema>;

/** A fresh secret in the format a service expects (default: 24 random bytes as hex). */
export function generateSecretValue(format?: SecretFormat): string {
	const raw = randomBytes(format?.bytes ?? 24);
	const value =
		format?.encoding === "base64"
			? raw.toString("base64")
			: format?.encoding === "base64url"
				? raw.toString("base64url")
				: raw.toString("hex");
	return format?.template ? format.template.replaceAll("{{value}}", value) : value;
}

/**
 * A value as a .env line needs it. Only values holding a double quote (a JSON
 * key ring, say) are single-quoted, which Docker Compose reads literally;
 * everything else is left as is so `${VAR}` references keep interpolating.
 */
export function dotenvValue(value: string): string {
	// Compose interpolates unquoted values, `$name` included: a literal `$` (a
	// password hash) would vanish, so such values are single-quoted too.
	const needsQuotes = value.includes('"') || /\$(?!\{)/.test(value);
	if (!needsQuotes || value.includes("${")) return value;
	return `'${value.replaceAll("'", "'\\''")}'`;
}
