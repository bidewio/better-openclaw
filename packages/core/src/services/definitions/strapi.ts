import type { ServiceDefinition } from "../../types.js";

export const strapiDefinition: ServiceDefinition = {
	id: "strapi",
	name: "Strapi",
	description:
		"Headless CMS for content-rich products and editorial workflows, with customizable APIs and admin experiences.",
	category: "knowledge",
	icon: "📰",

	// Third-party Strapi images scaffold a project at first start, which failed
	// (naskio/strapi: missing react; vshadbolt/strapi: EBUSY on /srv/app).
	// images/strapi builds the project and admin panel into the image instead.
	// 5.67.0: with 5.57.0, npm pulled a newer @strapi/admin than the design
	// system Strapi bundles, and the admin build failed.
	image: "ghcr.io/bidewio/strapi",
	imageTag: "5.67.0",
	ports: [
		{
			host: 1337,
			container: 1337,
			description: "Strapi admin UI and API",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "strapi-data",
			containerPath: "/opt/app/.tmp",
			description: "The SQLite database",
		},
		{
			name: "strapi-uploads",
			containerPath: "/opt/app/public/uploads",
			description: "Uploaded media",
		},
	],
	environment: [
		{
			key: "NODE_ENV",
			defaultValue: "production",
			secret: false,
			description: "Runtime environment",
			required: true,
		},
		{
			key: "HOST",
			defaultValue: "0.0.0.0",
			secret: false,
			description: "Strapi host binding",
			required: true,
		},
		{
			key: "PORT",
			defaultValue: "1337",
			secret: false,
			description: "Strapi port",
			required: true,
		},
		{
			key: "DATABASE_CLIENT",
			defaultValue: "sqlite",
			secret: false,
			description: "Database client",
			required: true,
		},
		{
			key: "DATABASE_FILENAME",
			defaultValue: ".tmp/data.db",
			secret: false,
			description: "Path to the Strapi sqlite database file",
			required: true,
		},
		{
			key: "APP_KEYS",
			defaultValue: "${STRAPI_APP_KEYS}",
			secret: true,
			description: "Comma-separated Strapi app keys",
			required: true,
		},
		{
			key: "API_TOKEN_SALT",
			defaultValue: "${STRAPI_API_TOKEN_SALT}",
			secret: true,
			description: "Salt for API tokens",
			required: true,
		},
		{
			key: "ADMIN_JWT_SECRET",
			defaultValue: "${STRAPI_ADMIN_JWT_SECRET}",
			secret: true,
			description: "Admin JWT secret",
			required: true,
		},
		{
			key: "TRANSFER_TOKEN_SALT",
			defaultValue: "${STRAPI_TRANSFER_TOKEN_SALT}",
			secret: true,
			description: "Salt for transfer tokens",
			required: true,
		},
		{
			key: "JWT_SECRET",
			defaultValue: "${STRAPI_JWT_SECRET}",
			secret: true,
			description: "JWT secret used by Strapi auth flows",
			required: true,
		},
		{
			key: "ENCRYPTION_KEY",
			defaultValue: "",
			secret: true,
			description: "Key Strapi 5 encrypts stored secrets with (admin config)",
			required: true,
		},
	],
	healthcheck: {
		// /_health answers 204 once Strapi is serving.
		test: "node -e \"fetch('http://127.0.0.1:1337/_health').then(r=>process.exit(r.status<400?0:1),()=>process.exit(1))\"",
		interval: "30s",
		timeout: "10s",
		retries: 5,
		startPeriod: "60s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://docs.strapi.io/",
	tags: ["cms", "headless", "content", "api", "editorial"],
	maturity: "beta",

	requires: [],
	recommends: [],
	conflictsWith: [],

	// Building the admin panel needs well over the 1 GB a 512 minimum allowed.
	minMemoryMB: 1024,
	gpuRequired: false,
};
