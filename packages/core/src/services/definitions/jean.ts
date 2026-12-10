import type { ServiceDefinition } from "../../types.js";

export const jeanDefinition: ServiceDefinition = {
	id: "jean",
	name: "Jean",
	description:
		"Web workspace for running coding agents (Claude, Codex, OpenCode, Pi and more) in parallel, each in its own git worktree, with reviews, terminals and GitHub integration.",
	category: "coding-agent",
	icon: "🧑‍🍳",

	image: "ghcr.io/coollabsio/jean-server",
	imageTag: "v1.1.0",
	ports: [
		{
			host: 3466,
			container: 3456,
			description: "Jean web UI (token required)",
			exposed: true,
			websocket: true,
		},
	],
	volumes: [
		{
			name: "jean-home",
			containerPath: "/home/jean",
			description: "Repositories, worktrees, git and SSH config, agent CLI logins and Jean data",
		},
	],
	environment: [
		{
			key: "JEAN_HEADLESS",
			defaultValue: "1",
			secret: false,
			description: "Run the server without a desktop window",
			required: true,
		},
		{
			key: "JEAN_HOST",
			defaultValue: "0.0.0.0",
			secret: false,
			description: "Address Jean listens on inside the container",
			required: true,
		},
		{
			key: "JEAN_PORT",
			defaultValue: "3456",
			secret: false,
			description: "Port Jean listens on inside the container",
			required: true,
		},
		{
			key: "JEAN_TOKEN",
			defaultValue: "",
			secret: true,
			description: "Access token for the web UI and API",
			required: true,
		},
	],
	healthcheck: {
		test: "curl -sf http://localhost:3456/healthz || exit 1",
		interval: "30s",
		timeout: "10s",
		retries: 5,
		startPeriod: "20s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://github.com/coollabsio/jean/blob/main/docs/headless-server.md",
	tags: ["coding-agents", "worktrees", "claude-code", "codex", "opencode", "ide"],
	maturity: "beta",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 512,
	gpuRequired: false,
	capDropCompatible: true,
	proxyPath: "/jean",
	envQuirks: [
		{
			key: "JEAN_TOKEN",
			issue: "min_length",
			fix: { type: "generate_base64url", minBytes: 32 },
		},
	],
};
