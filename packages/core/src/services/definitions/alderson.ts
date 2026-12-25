import type { ServiceDefinition } from "../../types.js";

export const aldersonDefinition: ServiceDefinition = {
	id: "alderson",
	name: "Alderson",
	description:
		"Scores web requests, cloud audit logs, host events and AI-agent tool calls for signs of attack, on the CPU and inside the stack. Research preview: it only scores and reports here, it does not block traffic.",
	category: "security",
	icon: "🛰️",

	// Built from a pinned upstream commit, weights included, by
	// .github/workflows/publish-agent-images.yml (images/alderson).
	image: "ghcr.io/bidewio/alderson",
	imageTag: "1.0.0",
	// aldersond has no authentication, so neither port is published.
	ports: [
		{
			host: 8196,
			container: 8080,
			description: "HTTP API (/v1/score), /healthz and Prometheus /metrics",
			exposed: false,
		},
		{
			host: 50055,
			container: 50051,
			description: "Envoy v3 external authorization (gRPC)",
			exposed: false,
		},
	],
	// Entity memory is in RAM: a restart starts fresh.
	volumes: [],
	environment: [],
	healthcheck: {
		test: "curl -fsS http://127.0.0.1:8080/healthz || exit 1",
		interval: "30s",
		timeout: "5s",
		retries: 3,
		startPeriod: "15s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "alderson-score", autoInstall: true }],
	openclawEnvVars: [
		{
			key: "ALDERSON_URL",
			defaultValue: "http://alderson:8080",
			secret: false,
			description: "Alderson scoring API for OpenClaw",
			required: true,
		},
	],

	docsUrl: "https://github.com/divergentlabsxyz/alderson",
	tags: ["security", "detection", "waf", "ocsf", "siem", "agent-security", "onnx"],
	maturity: "experimental",

	requires: [],
	recommends: ["prometheus"],
	conflictsWith: [],

	minMemoryMB: 512,
	gpuRequired: false,
	capDropCompatible: true,
};
