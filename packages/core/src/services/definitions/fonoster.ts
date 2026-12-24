import type { ServiceDefinition } from "../../types.js";

export const fonosterDefinition: ServiceDefinition = {
	id: "fonoster",
	name: "Fonoster",
	// fonoster/fonoster:0.3 is an installer that needs the Docker socket and
	// clones a repo at start; it can't run as a stack service. Current Fonoster
	// (v2) is its own bundle of ~11 services with generated TLS certificates.
	description:
		"Programmable telephony (legacy 0.3 installer image). Doesn't start as a stack service: deploy current Fonoster with its own Docker Compose bundle (docs.fonoster.com/self-hosting) and point agents at it.",
	category: "voice",
	icon: "📞",

	image: "fonoster/fonoster",
	imageTag: "0.3.24",
	ports: [
		{
			host: 50051,
			container: 50051,
			description: "Fonoster gRPC API",
			exposed: true,
		},
		{
			host: 3041,
			container: 8080,
			description: "Fonoster web UI",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "fonoster-data",
			containerPath: "/data",
			description: "Fonoster data and recordings",
		},
	],
	environment: [
		{
			key: "CLOAK_ENCRYPTION_KEY",
			defaultValue: "${FONOSTER_ENCRYPTION_KEY}",
			secret: true,
			description: "Encryption key for secrets",
			required: true,
		},
	],
	healthcheck: {
		test: "curl -sf http://localhost:8080/health || exit 1",
		interval: "30s",
		timeout: "10s",
		retries: 3,
		startPeriod: "30s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://docs.fonoster.com/self-hosting/deploy-with-docker",
	tags: ["voice", "telephony", "sip", "voip", "ivr", "phone", "twilio"],
	maturity: "experimental",

	requires: [],
	recommends: ["redis"],
	conflictsWith: [],

	minMemoryMB: 512,
	gpuRequired: false,
};
