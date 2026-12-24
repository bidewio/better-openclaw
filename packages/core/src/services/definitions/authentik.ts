import type { ServiceDefinition } from "../../types.js";

export const authentikDefinition: ServiceDefinition = {
	id: "authentik",
	name: "Authentik",
	description: "The open-source Identity Provider that unifies your identity infrastructure.",
	category: "security",
	icon: "🛡️",

	image: "ghcr.io/goauthentik/server",
	imageTag: "2026.2.0",
	ports: [
		{
			host: 9015,
			container: 9000,
			description: "Authentik HTTP Interface",
			exposed: true,
		},
		{
			host: 9443,
			container: 9443,
			description: "Authentik HTTPS Interface",
			exposed: false,
		},
	],
	volumes: [
		{
			name: "authentik_media",
			containerPath: "/media",
			description: "Authentik media storage",
		},
		{
			name: "authentik_custom_templates",
			containerPath: "/templates",
			description: "Authentik custom templates",
		},
	],
	environment: [
		{
			key: "AUTHENTIK_REDIS__HOST",
			defaultValue: "redis",
			secret: false,
			description: "Redis server hostname",
			required: true,
		},
		{
			key: "AUTHENTIK_REDIS__PASSWORD",
			defaultValue: "${REDIS_PASSWORD}",
			secret: true,
			description: "Redis password (the redis service's)",
			required: true,
		},
		{
			key: "AUTHENTIK_POSTGRESQL__HOST",
			defaultValue: "postgresql",
			secret: false,
			description: "Postgres database hostname",
			required: true,
		},
		{
			key: "AUTHENTIK_POSTGRESQL__USER",
			defaultValue: "authentik",
			secret: false,
			description: "Postgres database user",
			required: true,
		},
		{
			key: "AUTHENTIK_POSTGRESQL__NAME",
			defaultValue: "authentik",
			secret: false,
			description: "Postgres database name",
			required: true,
		},
		{
			key: "AUTHENTIK_POSTGRESQL__PASSWORD",
			defaultValue: "${AUTHENTIK_DB_PASSWORD}",
			secret: true,
			description: "Postgres database password",
			required: true,
		},
		{
			key: "AUTHENTIK_SECRET_KEY",
			defaultValue: "authentik_secret_replace_me_in_production",
			secret: true,
			description: "Secret key used for cookie signing",
			required: true,
		},
	],
	healthcheck: {
		test: "curl --fail http://localhost:9000/-/health/live/ || exit 1",
		interval: "30s",
		timeout: "5s",
		retries: 3,
		startPeriod: "30s",
	},
	dependsOn: ["postgresql", "redis"],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://docs.goauthentik.io/",
	tags: ["identity", "sso", "saml", "oidc", "oauth2", "security"],
	maturity: "stable",

	requires: ["postgresql", "redis"],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 2048,
	gpuRequired: false,
};
