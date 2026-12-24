import type { ServiceDefinition } from "../../types.js";

/** NATS with JetStream: RAGFlow 1.x's message queue. */
export const natsDefinition: ServiceDefinition = {
	id: "nats",
	name: "NATS",
	description:
		"Lightweight message broker with JetStream persistence (RAGFlow 1.x's message queue).",
	category: "communication",
	icon: "📨",
	// -alpine: the default image has no shell, and stack health checks run in one.
	image: "nats",
	imageTag: "2.14.2-alpine",
	ports: [
		{ host: 4222, container: 4222, description: "Client connections", exposed: false },
		{ host: 8222, container: 8222, description: "HTTP monitoring", exposed: false },
	],
	volumes: [{ name: "nats-data", containerPath: "/data", description: "JetStream storage" }],
	environment: [],
	command: "-js -sd /data --http_port 8222",
	healthcheck: {
		test: "nats-server --health-check",
		interval: "10s",
		timeout: "10s",
		retries: 30,
		startPeriod: "5s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],
	skills: [],
	openclawEnvVars: [],
	docsUrl: "https://docs.nats.io/running-a-nats-service/nats_docker",
	tags: ["messaging", "queue", "jetstream"],
	maturity: "stable",
	requires: [],
	recommends: [],
	conflictsWith: [],
	minMemoryMB: 64,
	gpuRequired: false,
};
