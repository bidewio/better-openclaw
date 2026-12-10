import type { ServiceDefinition } from "../../types.js";

export const aioSandboxDefinition: ServiceDefinition = {
	id: "aio-sandbox",
	name: "AIO Sandbox",
	description:
		"One container with a browser (CDP and VNC), shell, file API, Jupyter, VS Code and MCP servers on a shared filesystem, so an agent can browse, download, edit and run code in one place.",
	category: "dev-tools",
	icon: "🧰",

	image: "ghcr.io/agent-infra/sandbox",
	imageTag: "1.11.0",
	ports: [
		{
			host: 8090,
			container: 8080,
			description: "API, MCP (/mcp), VNC (/vnc), VS Code (/code-server) and docs (/v1/docs)",
			exposed: true,
			websocket: true,
		},
	],
	volumes: [
		{
			name: "aio-sandbox-workspace",
			containerPath: "/home/gem/workspace",
			description: "Agent workspace, shared by browser downloads, shell and files",
		},
	],
	environment: [
		{
			key: "SANDBOX_API_KEY",
			defaultValue: "",
			secret: true,
			description:
				"API key for every route (X-AIO-API-Key or Authorization: Bearer). Empty leaves the sandbox open.",
			required: true,
		},
		{
			key: "WORKSPACE",
			defaultValue: "/home/gem/workspace",
			secret: false,
			description: "Working directory for shell, files and code",
			required: false,
		},
		{
			key: "TZ",
			defaultValue: "UTC",
			secret: false,
			description: "Time zone inside the sandbox",
			required: false,
		},
		{
			key: "PROXY_SERVER",
			defaultValue: "",
			secret: false,
			description: "Optional outbound proxy for the browser",
			required: false,
		},
	],
	healthcheck: {
		test: 'curl -sf -H "X-AIO-API-Key: $$SANDBOX_API_KEY" http://localhost:8080/v1/sandbox || exit 1',
		interval: "30s",
		timeout: "10s",
		retries: 5,
		startPeriod: "60s",
	},
	// Chromium's own sandbox needs syscalls Docker's default seccomp profile blocks.
	securityOpt: ["seccomp:unconfined"],
	shmSize: "2gb",
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "aio-sandbox", autoInstall: true }],
	openclawEnvVars: [
		{
			key: "AIO_SANDBOX_URL",
			defaultValue: "http://aio-sandbox:8080",
			secret: false,
			description: "AIO Sandbox base URL for OpenClaw",
			required: true,
		},
		{
			key: "AIO_SANDBOX_API_KEY",
			defaultValue: "${SANDBOX_API_KEY}",
			secret: true,
			description: "AIO Sandbox API key for OpenClaw",
			required: true,
		},
	],

	docsUrl: "https://sandbox.agent-infra.com/",
	selfHostedDocsUrl: "https://sandbox.agent-infra.com/guide/start/cloud-deployment",
	tags: [
		"sandbox",
		"code-execution",
		"browser",
		"mcp",
		"jupyter",
		"vscode",
		"computer-use",
		"ai-agent",
	],
	maturity: "beta",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 2048,
	gpuRequired: false,
	// Runs its services as several users and needs Chromium's sandbox syscalls.
	capDropCompatible: false,
	proxyPath: "/aio-sandbox",
	envQuirks: [
		{
			key: "SANDBOX_API_KEY",
			issue: "min_length",
			fix: { type: "generate_base64url", minBytes: 32 },
		},
	],
};
