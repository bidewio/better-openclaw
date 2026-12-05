import type { ServiceDefinition } from "../../types.js";

export const convexDashboardDefinition: ServiceDefinition = {
	id: "convex-dashboard",
	name: "Convex Dashboard",
	description:
		"Web dashboard for the self-hosted Convex backend. Browse data, run functions, view logs, and manage your deployment.",
	category: "dev-tools",
	icon: "📊",

	// Convex moved its images from ghcr.io/get-convex to ghcr.io/convex; the old path no longer resolves.
	image: "ghcr.io/convex/convex-dashboard",
	imageTag: "latest@sha256:50be3198ade5c010e4981e3c247645a79d01cfc8b2b386a312ce692b389f80af",
	ports: [
		{
			host: 6791,
			container: 6791,
			description: "Convex Dashboard Web UI",
			exposed: true,
		},
	],
	volumes: [],
	environment: [
		{
			key: "NEXT_PUBLIC_DEPLOYMENT_URL",
			defaultValue: "http://convex:3210",
			secret: false,
			description: "URL of the Convex backend (use Docker service name)",
			required: true,
		},
	],
	dependsOn: ["convex"],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://github.com/get-convex/convex-backend",
	tags: ["convex", "dashboard", "admin", "database-ui"],
	maturity: "stable",

	requires: ["convex"],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 128,
	gpuRequired: false,
};
