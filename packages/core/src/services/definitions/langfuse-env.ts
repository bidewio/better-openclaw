import type { ServiceDefinition } from "../../types.js";

type Env = ServiceDefinition["environment"][number];
const v = (key: string, defaultValue: string, description: string, secret = false): Env => ({
	key,
	defaultValue,
	secret,
	description,
	required: true,
});

/**
 * Settings Langfuse's web and worker containers share (Langfuse v4 runs both,
 * on Postgres, ClickHouse, Redis and S3). The credentials are the ones the
 * clickhouse, redis and minio services define, so every side agrees.
 */
export const LANGFUSE_SHARED_ENV: Env[] = [
	v(
		"DATABASE_URL",
		"postgresql://langfuse:${LANGFUSE_DB_PASSWORD}@postgresql:5432/langfuse",
		"Postgres connection",
		true,
	),
	v("SALT", "${LANGFUSE_SALT}", "Salt for hashing API keys", true),
	{
		...v(
			"ENCRYPTION_KEY",
			"",
			"Key for encrypting stored secrets: 32 bytes as 64 hex digits",
			true,
		),
		generate: { encoding: "hex", bytes: 32 },
	},
	v("NEXTAUTH_URL", "http://localhost:3033", "Address users open Langfuse at"),
	v("TELEMETRY_ENABLED", "false", "Anonymous usage telemetry to Langfuse"),
	v("CLICKHOUSE_URL", "http://clickhouse:8123", "ClickHouse HTTP endpoint"),
	v(
		"CLICKHOUSE_MIGRATION_URL",
		"clickhouse://clickhouse:9000",
		"ClickHouse native endpoint for migrations",
	),
	v("CLICKHOUSE_USER", "openclaw", "ClickHouse user (the clickhouse service's)"),
	v(
		"CLICKHOUSE_PASSWORD",
		"${CLICKHOUSE_PASSWORD}",
		"ClickHouse password (the clickhouse service's)",
		true,
	),
	v("CLICKHOUSE_CLUSTER_ENABLED", "false", "Single-node ClickHouse"),
	v("REDIS_HOST", "redis", "Redis host"),
	v("REDIS_PORT", "6379", "Redis port"),
	v("REDIS_AUTH", "${REDIS_PASSWORD}", "Redis password (the redis service's)", true),
	...(["EVENT_UPLOAD", "MEDIA_UPLOAD"] as const).flatMap((kind) => [
		v(`LANGFUSE_S3_${kind}_BUCKET`, "langfuse", "S3 bucket (created by langfuse-s3-init)"),
		v(`LANGFUSE_S3_${kind}_REGION`, "us-east-1", "S3 region"),
		v(`LANGFUSE_S3_${kind}_ENDPOINT`, "http://minio:9000", "S3 endpoint (the minio service)"),
		v(`LANGFUSE_S3_${kind}_ACCESS_KEY_ID`, "${MINIO_ROOT_USER}", "S3 access key"),
		v(`LANGFUSE_S3_${kind}_SECRET_ACCESS_KEY`, "${MINIO_ROOT_PASSWORD}", "S3 secret key", true),
		v(`LANGFUSE_S3_${kind}_FORCE_PATH_STYLE`, "true", "Path-style S3 URLs"),
		v(`LANGFUSE_S3_${kind}_PREFIX`, kind === "EVENT_UPLOAD" ? "events/" : "media/", "Key prefix"),
	]),
	v("LANGFUSE_S3_BATCH_EXPORT_ENABLED", "false", "Batch exports to S3"),
];

/** What both containers need running first. */
export const LANGFUSE_REQUIRES = ["postgresql", "clickhouse", "redis", "minio", "langfuse-s3-init"];

/** Node is in both images; curl and wget aren't guaranteed. */
/**
 * Probe a path on the container's own hostname. Next.js standalone binds to
 * $HOSTNAME, which Docker sets to the container id, so 127.0.0.1 isn't listening.
 */
export const nodeHealth = (path: string, port = 3000) =>
	`node -e "fetch('http://'+require('os').hostname()+':${port}${path}').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"`;
