import type { ServiceDefinition } from "../../types.js";

export const openuseDefinition: ServiceDefinition = {
	id: "openuse",
	name: "openuse relay",
	description:
		"Self-hosted relay for openuse: agents in the stack (or anywhere) use the Macs people share through one MCP endpoint. Each Mac runs the openuse app, which connects out to this relay; use stays off until its owner switches it on.",
	category: "browser",
	icon: "🖱️",

	// Built from a pinned upstream commit by .github/workflows/publish-agent-images.yml (images/openuse-relay).
	image: "ghcr.io/bidewio/openuse-relay",
	imageTag: "0.1.0",
	ports: [
		{
			host: 7171,
			container: 7171,
			description: "MCP endpoint (/mcp) and the WebSocket the openuse Mac app connects to",
			exposed: true,
			websocket: true,
		},
	],
	volumes: [
		{
			name: "openuse-data",
			containerPath: "/data",
			description: "Paired computers and agent keys",
		},
	],
	environment: [
		{
			key: "OPEN_USE_OWNER_KEY",
			defaultValue: "",
			secret: true,
			description:
				"Owner key: paste it into the openuse app (Settings > Server > Self-hosted) with this relay's URL",
			required: true,
		},
	],
	healthcheck: {
		test: "wget -qO- http://127.0.0.1:7171/health || exit 1",
		interval: "30s",
		timeout: "5s",
		retries: 3,
		startPeriod: "10s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "openuse", autoInstall: true }],
	openclawEnvVars: [
		{
			key: "OPENUSE_MCP_URL",
			defaultValue: "http://openuse:7171/mcp",
			secret: false,
			description: "openuse relay MCP endpoint for OpenClaw",
			required: true,
		},
		{
			key: "OPENUSE_AGENT_KEY",
			defaultValue: "",
			secret: false,
			description:
				"Agent key claimed from the openuse app (Connect agent); empty until you pair one",
			required: false,
		},
	],

	docsUrl: "https://github.com/mylesndavid/openuse#self-host",
	tags: ["computer-use", "mcp", "macos", "desktop", "browser", "relay"],
	maturity: "experimental",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 64,
	gpuRequired: false,
	capDropCompatible: true,
	proxyPath: "/openuse",
	envQuirks: [
		{
			key: "OPEN_USE_OWNER_KEY",
			issue: "min_length",
			fix: { type: "generate_base64url", minBytes: 32 },
		},
	],
};
