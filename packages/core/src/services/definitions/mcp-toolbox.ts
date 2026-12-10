import type { ServiceDefinition } from "../../types.js";

export const mcpToolboxDefinition: ServiceDefinition = {
	id: "mcp-toolbox",
	name: "MCP Toolbox for Databases",
	description:
		"Google's open-source MCP server for databases. Runs its prebuilt PostgreSQL toolset against the stack's PostgreSQL: list tables, inspect schemas, run SQL.",
	category: "ai",
	icon: "🧮",

	image: "us-central1-docker.pkg.dev/database-toolbox/toolbox/toolbox",
	imageTag: "1.19.0",
	ports: [
		{
			host: 5010,
			container: 5000,
			description: "MCP endpoint (/mcp); internal only",
			exposed: false,
		},
	],
	volumes: [],
	environment: [
		{
			key: "POSTGRES_HOST",
			defaultValue: "postgresql",
			secret: false,
			description: "PostgreSQL host",
			required: true,
		},
		{
			key: "POSTGRES_PORT",
			defaultValue: "5432",
			secret: false,
			description: "PostgreSQL port",
			required: true,
		},
		// Toolbox-specific settings: the shared PostgreSQL container always starts
		// with user and database "openclaw", whatever other services export.
		{
			key: "MCP_TOOLBOX_DATABASE",
			defaultValue: "openclaw",
			secret: false,
			description: "Database the toolset works on (default: the stack's main database)",
			required: true,
		},
		{
			key: "MCP_TOOLBOX_DB_USER",
			defaultValue: "openclaw",
			secret: false,
			description: "PostgreSQL user for the toolset (default: the stack's owner role)",
			required: true,
		},
		{
			key: "POSTGRES_DATABASE",
			defaultValue: "${MCP_TOOLBOX_DATABASE}",
			secret: false,
			description: "Database the toolset works on (from MCP_TOOLBOX_DATABASE)",
			required: true,
		},
		{
			key: "POSTGRES_USER",
			defaultValue: "${MCP_TOOLBOX_DB_USER}",
			secret: false,
			description: "PostgreSQL user (from MCP_TOOLBOX_DB_USER)",
			required: true,
		},
		{
			key: "POSTGRES_PASSWORD",
			defaultValue: "${POSTGRES_PASSWORD}",
			secret: false,
			description: "PostgreSQL password (from the PostgreSQL service)",
			required: true,
		},
	],
	command: "--prebuilt postgres --address 0.0.0.0 --port 5000",
	dependsOn: ["postgresql"],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "mcp-toolbox", autoInstall: true }],
	openclawEnvVars: [
		{
			key: "MCP_TOOLBOX_URL",
			defaultValue: "http://mcp-toolbox:5000/mcp",
			secret: false,
			description: "MCP Toolbox endpoint for OpenClaw",
			required: true,
		},
	],

	docsUrl: "https://mcp-toolbox.dev/",
	selfHostedDocsUrl: "https://github.com/googleapis/mcp-toolbox",
	tags: ["mcp", "database", "postgresql", "sql", "google"],
	maturity: "beta",

	requires: ["postgresql"],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 128,
	gpuRequired: false,
	capDropCompatible: true,
};
