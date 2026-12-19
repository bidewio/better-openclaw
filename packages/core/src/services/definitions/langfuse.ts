import type { ServiceDefinition } from "../../types.js";
import { LANGFUSE_REQUIRES, LANGFUSE_SHARED_ENV, nodeHealth } from "./langfuse-env.js";

export const langfuseDefinition: ServiceDefinition = {
	id: "langfuse",
	name: "Langfuse",
	description:
		"Open-source LLM observability platform for tracing, evaluating, and debugging AI agent interactions with cost and latency tracking.",
	category: "ai-observability",
	icon: "🔭",

	image: "langfuse/langfuse",
	imageTag: "4.94.0",
	ports: [
		{
			host: 3033,
			container: 3000,
			description: "Langfuse web UI",
			exposed: true,
		},
	],
	volumes: [],
	environment: [
		...LANGFUSE_SHARED_ENV,
		{
			key: "NEXTAUTH_SECRET",
			defaultValue: "${LANGFUSE_NEXTAUTH_SECRET}",
			secret: true,
			description: "NextAuth session secret",
			required: true,
		},
	],
	healthcheck: {
		test: nodeHealth("http://127.0.0.1:3000/api/public/health"),
		interval: "30s",
		timeout: "10s",
		retries: 5,
		// The web container runs the Postgres and ClickHouse migrations first.
		startPeriod: "120s",
	},
	// Langfuse v4 runs a web and a worker container on Postgres, ClickHouse, Redis and S3.
	dependsOn: [...LANGFUSE_REQUIRES, "langfuse-worker"],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://langfuse.com/docs/deployment/self-host",
	tags: ["llm", "observability", "tracing", "ai", "debugging", "cost-tracking"],
	maturity: "stable",

	requires: [...LANGFUSE_REQUIRES, "langfuse-worker"],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 1024,
	gpuRequired: false,
};
