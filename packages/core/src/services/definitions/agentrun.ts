import type { ServiceDefinition } from "../../types.js";

/**
 * AgentRun (Parcha Labs): a run control plane around Claude Code, Codex,
 * OpenCode and pi. Runs the published server image in its single-container
 * mode (server and one runner), as AgentRun's own Render blueprint does.
 * Agents get file and web tools; shell access would need the Docker socket,
 * which this definition deliberately does not mount.
 */
export const agentrunDefinition: ServiceDefinition = {
	id: "agentrun",
	name: "AgentRun",
	description:
		"Open-source control plane for coding-agent harnesses (Claude Code, Codex, OpenCode, pi): run history, costs, approvals, crash recovery and learned skills.",
	category: "coding-agent",
	icon: "🏃",

	image: "ghcr.io/parcha-ai/agentrun-server",
	imageTag: "v0.1.0-beta.83",
	ports: [
		{
			host: 7340,
			container: 7340,
			description: "AgentRun console and API",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "agentrun-data",
			containerPath: "/data",
			description: "Runs, history, the seal key and harnesses installed on first use (allow 10 GB)",
		},
	],
	environment: [
		{
			key: "AGENTRUN_TOKEN",
			defaultValue: "",
			secret: true,
			description: "Token for the first sign-in; set a password with it, then keep it private",
			required: true,
		},
		{
			key: "AGENTRUN_RUN_USER",
			defaultValue: "same",
			secret: false,
			description: "Run agents as the server's user (no Docker socket, so no per-run users)",
			required: true,
		},
		{
			key: "PORT",
			defaultValue: "7340",
			secret: false,
			description: "Port the server listens on inside the container",
			required: true,
		},
	],
	healthcheck: {
		test: "node -e \"fetch('http://localhost:7340/v2/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\"",
		interval: "15s",
		timeout: "5s",
		retries: 5,
		startPeriod: "30s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://github.com/Parcha-ai/agentrun",
	tags: ["agents", "control-plane", "claude-code", "codex", "durable-runs", "observability"],
	maturity: "experimental",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 2048,
	gpuRequired: false,
	// The launcher starts a subreaper and drops to the node user; untested under cap_drop ALL.
	capDropCompatible: false,
	proxyPath: "/agentrun",
};
