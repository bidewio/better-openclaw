import type { ServiceDefinition } from "../../types.js";

export const playwrightMcpDefinition: ServiceDefinition = {
	id: "playwright-mcp",
	name: "Playwright MCP",
	description:
		"Microsoft's Playwright MCP server: lets agents drive a headless Chromium through accessibility snapshots (click, type, navigate, screenshot) over MCP.",
	category: "browser",
	icon: "🎭",

	image: "mcr.microsoft.com/playwright/mcp",
	imageTag: "v0.0.86",
	ports: [
		{
			host: 8931,
			container: 8931,
			description: "MCP endpoint (/mcp, SSE at /sse); internal only",
			exposed: false,
		},
	],
	volumes: [
		{
			name: "playwright-mcp-output",
			containerPath: "/tmp/playwright-output",
			description: "Screenshots, PDFs and traces the agent saves",
		},
	],
	environment: [
		{
			key: "PLAYWRIGHT_MCP_OUTPUT_DIR",
			defaultValue: "/tmp/playwright-output",
			secret: false,
			description: "Where saved screenshots and files go",
			required: false,
		},
	],
	// The image's entrypoint runs headless Chromium; serve MCP over HTTP to the stack.
	command: "--port 8931 --host 0.0.0.0 --allowed-hosts *",
	shmSize: "1gb",
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "playwright-mcp", autoInstall: true }],
	openclawEnvVars: [
		{
			key: "PLAYWRIGHT_MCP_URL",
			defaultValue: "http://playwright-mcp:8931/mcp",
			secret: false,
			description: "Playwright MCP endpoint for OpenClaw",
			required: true,
		},
	],

	docsUrl: "https://github.com/microsoft/playwright-mcp",
	tags: ["browser", "mcp", "automation", "playwright", "scraping", "testing"],
	maturity: "beta",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 1024,
	gpuRequired: false,
	// Chromium runs with --no-sandbox in this image; it needs no extra capabilities.
	capDropCompatible: true,
};
