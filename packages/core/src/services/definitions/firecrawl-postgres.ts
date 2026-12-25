import type { ServiceDefinition } from "../../types.js";

/**
 * Firecrawl's queue database. NuQ needs pg_cron preloaded and its own schema,
 * which the shared postgresql service can't provide for one service; upstream
 * builds this image from source, images/firecrawl-nuq-postgres publishes it.
 */
export const firecrawlPostgresDefinition: ServiceDefinition = {
	id: "firecrawl-postgres",
	name: "Firecrawl PostgreSQL",
	description:
		"PostgreSQL 17 with pg_cron and Firecrawl's NuQ queue schema, for Firecrawl only (the shared postgresql service can't preload pg_cron).",
	category: "database",
	icon: "🐘",
	image: "ghcr.io/bidewio/firecrawl-nuq-postgres",
	imageTag: "2.11.900",
	ports: [],
	volumes: [
		{
			name: "firecrawl-postgres-data",
			containerPath: "/var/lib/postgresql/data",
			description: "Firecrawl's queue database files",
		},
	],
	environment: [
		{
			key: "FIRECRAWL_DB_PASSWORD",
			defaultValue: "",
			secret: true,
			description: "Password of the postgres user in Firecrawl's database",
			required: true,
		},
		{
			key: "POSTGRES_PASSWORD",
			// Not a secret on purpose: .env has one POSTGRES_PASSWORD (the shared
			// postgresql's); this inlines ${FIRECRAWL_DB_PASSWORD} for Compose to fill.
			defaultValue: "${FIRECRAWL_DB_PASSWORD}",
			secret: false,
			description: "Database password (from FIRECRAWL_DB_PASSWORD)",
			required: true,
		},
	],
	healthcheck: {
		test: "pg_isready -h 127.0.0.1 -U postgres -d postgres",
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
	docsUrl: "https://github.com/firecrawl/firecrawl/tree/v2.11.900/apps/nuq-postgres",
	tags: ["firecrawl", "postgres"],
	maturity: "stable",
	requires: [],
	recommends: [],
	conflictsWith: [],
	minMemoryMB: 256,
	gpuRequired: false,
};
