import type { ServiceDefinition } from "../../types.js";

export const firecrawlPlaywrightDefinition: ServiceDefinition = {
	id: "firecrawl-playwright",
	name: "Firecrawl (Playwright Service)",
	description:
		"Browser execution companion for Firecrawl. Handles page rendering and scraping workloads for the main Firecrawl API service.",
	category: "browser",
	icon: "🎭",

	image: "ghcr.io/firecrawl/playwright-service",
	imageTag: "latest@sha256:227ce3d8059173925a5a0697c63a1e947662cca934a609151651f578774edd5d",
	ports: [
		{
			host: 3300,
			container: 3000,
			description: "Firecrawl Playwright microservice",
			exposed: false,
		},
	],
	volumes: [],
	environment: [
		{
			key: "PORT",
			defaultValue: "3000",
			secret: false,
			description: "Playwright service port",
			required: true,
		},
		{
			key: "MAX_CONCURRENT_PAGES",
			defaultValue: "5",
			secret: false,
			description: "Maximum concurrently rendered browser pages",
			required: true,
		},
	],
	healthcheck: {
		// node:22-slim has no curl: any HTTP answer means the service is up.
		test: "node -e \"fetch('http://127.0.0.1:3000/').then(()=>process.exit(0),()=>process.exit(1))\"",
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

	docsUrl: "https://docs.firecrawl.dev/contributing/self-host",
	tags: ["browser", "playwright", "rendering", "scraping", "firecrawl"],
	maturity: "beta",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 1024,
	gpuRequired: false,
};
