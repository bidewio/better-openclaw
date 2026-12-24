import type { ServiceDefinition } from "../../types.js";

export const remotionDefinition: ServiceDefinition = {
	id: "remotion",
	name: "Remotion Studio",
	description:
		"Programmatic video creation framework for React that lets you create motion graphics and render videos using code.",
	category: "media",
	icon: "🎥",

	// remotion-dev/studio was never pullable; Remotion publishes no image, so
	// images/remotion-studio builds one from their Docker guide.
	image: "ghcr.io/bidewio/remotion-studio",
	imageTag: "4.0.550",
	ports: [
		{
			host: 3020,
			container: 3000,
			description: "Remotion Studio web interface",
			exposed: true,
		},
	],
	volumes: [],
	environment: [],
	healthcheck: {
		test: "node -e \"fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))\"",
		interval: "30s",
		timeout: "10s",
		retries: 3,
		startPeriod: "60s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "remotion-render", autoInstall: true }],
	openclawEnvVars: [
		{
			key: "REMOTION_HOST",
			defaultValue: "remotion",
			secret: false,
			description: "Remotion hostname for OpenClaw",
			required: true,
		},
		{
			key: "REMOTION_PORT",
			defaultValue: "3000",
			secret: false,
			description: "Remotion port for OpenClaw",
			required: true,
		},
	],

	docsUrl: "https://www.remotion.dev/docs/",
	tags: ["video", "react", "motion-graphics", "rendering"],
	maturity: "beta",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 512,
	gpuRequired: false,
};
