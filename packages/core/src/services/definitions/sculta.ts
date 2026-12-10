import type { ServiceDefinition } from "../../types.js";

export const scultaDefinition: ServiceDefinition = {
	id: "sculta",
	name: "Sculta",
	description:
		"Headless 3D modeling engine built for agents (pure Rust, no GPU): a short pipe language becomes watertight solids, exported as GLB, STL, STEP, 3MF, OBJ, PNG previews or SVG blueprints.",
	category: "ai",
	icon: "🗿",

	// Built from upstream's v0.4.6 tag by .github/workflows/publish-agent-images.yml (images/sculta).
	image: "ghcr.io/bidewio/sculta-server",
	imageTag: "0.4.6",
	ports: [
		{
			host: 8098,
			container: 8080,
			description: "HTTP API (/v1/eval, /v1/process, /health); internal only, no auth",
			exposed: false,
		},
	],
	volumes: [],
	environment: [
		{
			key: "SCULTA_WORKERS",
			defaultValue: "2",
			secret: false,
			description: "Parallel evaluation workers",
			required: false,
		},
	],
	healthcheck: {
		test: "wget -qO- http://127.0.0.1:8080/health || exit 1",
		interval: "30s",
		timeout: "5s",
		retries: 3,
		startPeriod: "5s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "sculta-3d", autoInstall: true }],
	openclawEnvVars: [
		{
			key: "SCULTA_URL",
			defaultValue: "http://sculta:8080",
			secret: false,
			description: "Sculta HTTP API for OpenClaw",
			required: true,
		},
	],

	docsUrl: "https://github.com/wrong-nebula/sculta",
	tags: ["3d", "cad", "mesh", "stl", "gltf", "step", "3d-printing"],
	maturity: "experimental",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 64,
	gpuRequired: false,
	capDropCompatible: true,
};
