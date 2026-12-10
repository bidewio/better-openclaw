import type { ServiceDefinition } from "../../types.js";

export const trailbaseDefinition: ServiceDefinition = {
	id: "trailbase",
	name: "TrailBase",
	description:
		"Single-executable Firebase alternative on SQLite: type-safe REST and realtime APIs, auth, admin UI and a WebAssembly runtime for custom endpoints.",
	category: "database",
	icon: "🛤️",

	image: "trailbase/trailbase",
	imageTag: "0.37.4",
	ports: [
		{
			host: 4010,
			container: 4000,
			description: "TrailBase API, auth and admin UI (/_/admin)",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "trailbase-data",
			containerPath: "/app/traildepot",
			description: "SQLite databases, migrations, uploads and config",
		},
	],
	environment: [
		{
			key: "RUST_LOG",
			defaultValue: "info",
			secret: false,
			description: "TrailBase log level",
			required: false,
		},
	],
	healthcheck: {
		test: "curl -sf http://localhost:4000/api/healthcheck || exit 1",
		interval: "30s",
		timeout: "10s",
		retries: 5,
		startPeriod: "15s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [
		{
			key: "TRAILBASE_URL",
			defaultValue: "http://trailbase:4000",
			secret: false,
			description: "TrailBase base URL for OpenClaw",
			required: true,
		},
	],

	docsUrl: "https://trailbase.io/getting-started/install",
	tags: ["backend", "sqlite", "auth", "realtime", "wasm", "firebase-alternative"],
	maturity: "experimental",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 128,
	gpuRequired: false,
	// Runs as its own unprivileged user; no first-boot capabilities needed.
	capDropCompatible: true,
	proxyPath: "/trailbase",
};
