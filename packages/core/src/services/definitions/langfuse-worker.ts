import type { ServiceDefinition } from "../../types.js";
import { LANGFUSE_REQUIRES, LANGFUSE_SHARED_ENV, nodeHealth } from "./langfuse-env.js";

/** Langfuse v4's background worker: ingestion, ClickHouse writes, evaluations. */
export const langfuseWorkerDefinition: ServiceDefinition = {
	id: "langfuse-worker",
	name: "Langfuse Worker",
	description:
		"Background worker for Langfuse: processes ingested traces into ClickHouse and runs evaluations.",
	category: "ai-observability",
	icon: "🔭",

	image: "langfuse/langfuse-worker",
	imageTag: "4.94.0",
	ports: [],
	volumes: [],
	environment: LANGFUSE_SHARED_ENV,
	healthcheck: {
		test: nodeHealth("http://127.0.0.1:3030/api/health"),
		interval: "30s",
		timeout: "10s",
		retries: 5,
		startPeriod: "90s",
	},
	dependsOn: LANGFUSE_REQUIRES,
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://langfuse.com/self-hosting",
	tags: ["llm", "observability", "langfuse", "worker"],
	maturity: "stable",

	requires: LANGFUSE_REQUIRES,
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 1024,
	gpuRequired: false,
};
