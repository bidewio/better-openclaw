import type { ServiceDefinition } from "../../types.js";

export const omnaraMigrateDefinition: ServiceDefinition = {
	id: "omnara-migrate",
	name: "Omnara migrations",
	description:
		"One-shot job that applies Omnara's database migrations, then exits. App services start after it succeeds.",
	category: "database",
	icon: "🧭",
	image: "ghcr.io/omnara-ai/omnara-migrations",
	imageTag: "v0.2.35",
	ports: [],
	volumes: [],
	environment: [
		{
			key: "OMNARA_DATABASE_URL",
			defaultValue:
				"postgres://omnara:${OMNARA_DB_PASSWORD}@omnara-postgres:5432/omnara?sslmode=disable",
			secret: false,
			description: "Omnara's database",
			required: true,
		},
		{
			key: "OMNARA_MIGRATION_TIMEOUT",
			defaultValue: "30m",
			secret: false,
			description: "Migration timeout",
			required: true,
		},
	],
	dependsOn: ["omnara-postgres"],
	restartPolicy: "no",
	networks: ["openclaw-network"],
	skills: [],
	openclawEnvVars: [],
	docsUrl: "https://docs.omnara.com/self-hosting/deployment",
	tags: ["omnara", "managed-agents"],
	maturity: "experimental",
	requires: ["omnara-postgres"],
	recommends: [],
	conflictsWith: [],
	minMemoryMB: 128,
	gpuRequired: false,
	capDropCompatible: false,
};
