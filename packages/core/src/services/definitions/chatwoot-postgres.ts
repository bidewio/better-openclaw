import type { ServiceDefinition } from "../../types.js";

/**
 * Chatwoot's database. Its schema enables pgvector and pg_stat_statements,
 * which need superuser to create and an image that ships pgvector; the shared
 * postgresql service (postgres:17-alpine, per-service non-superuser roles)
 * has neither. Upstream runs pgvector/pgvector for the same reason.
 */
export const chatwootPostgresDefinition: ServiceDefinition = {
	id: "chatwoot-postgres",
	name: "Chatwoot PostgreSQL",
	description:
		"PostgreSQL 17 with pgvector, for Chatwoot only (its schema creates extensions the shared postgresql can't).",
	category: "database",
	icon: "🐘",
	image: "pgvector/pgvector",
	imageTag: "1.0.0-pg17-bookworm",
	ports: [],
	volumes: [
		{
			name: "chatwoot-postgres-data",
			containerPath: "/var/lib/postgresql/data",
			description: "Chatwoot's database files",
		},
	],
	environment: [
		{
			key: "CHATWOOT_DB_PASSWORD",
			defaultValue: "",
			secret: true,
			description: "Password of the chatwoot user, the owner of Chatwoot's database",
			required: true,
		},
		{
			key: "POSTGRES_USER",
			defaultValue: "chatwoot",
			secret: false,
			description: "Database superuser",
			required: true,
		},
		{
			key: "POSTGRES_DB",
			defaultValue: "chatwoot",
			secret: false,
			description: "Database name",
			required: true,
		},
		{
			key: "POSTGRES_PASSWORD",
			// Not a secret on purpose: .env has one POSTGRES_PASSWORD (the shared
			// postgresql's); this inlines ${CHATWOOT_DB_PASSWORD} for Compose to fill.
			defaultValue: "${CHATWOOT_DB_PASSWORD}",
			secret: false,
			description: "Database password (from CHATWOOT_DB_PASSWORD)",
			required: true,
		},
	],
	healthcheck: {
		test: "pg_isready -U chatwoot -d chatwoot",
		interval: "10s",
		timeout: "5s",
		retries: 10,
		startPeriod: "20s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],
	skills: [],
	openclawEnvVars: [],
	docsUrl: "https://developers.chatwoot.com/self-hosted/deployment/docker",
	tags: ["chatwoot", "postgres", "pgvector"],
	maturity: "stable",
	requires: [],
	recommends: [],
	conflictsWith: [],
	minMemoryMB: 256,
	gpuRequired: false,
};
