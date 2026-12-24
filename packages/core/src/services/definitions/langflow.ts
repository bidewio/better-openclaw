import type { ServiceDefinition } from "../../types.js";

export const langflowDefinition: ServiceDefinition = {
	id: "langflow",
	name: "Langflow",
	description:
		"Visual low-code builder for LLM workflows, agents, retrieval pipelines, and tool orchestration using LangChain-compatible components.",
	category: "ai-platform",
	icon: "🧩",

	image: "langflowai/langflow",
	imageTag: "1.13.5",
	ports: [
		{
			host: 7865,
			container: 7860,
			description: "Langflow web UI",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "langflow-data",
			containerPath: "/app/langflow",
			description: "Langflow configuration, sqlite database, and uploads",
		},
	],
	environment: [
		{
			key: "LANGFLOW_HOST",
			defaultValue: "0.0.0.0",
			secret: false,
			description: "Host interface for Langflow",
			required: true,
		},
		{
			key: "LANGFLOW_PORT",
			defaultValue: "7860",
			secret: false,
			description: "Langflow application port",
			required: true,
		},
		{
			key: "LANGFLOW_CONFIG_DIR",
			defaultValue: "/app/langflow",
			secret: false,
			description: "Directory for Langflow state and configuration",
			required: true,
		},
		{
			key: "LANGFLOW_SUPERUSER",
			defaultValue: "admin",
			secret: false,
			description: "Username of the first admin",
			required: true,
		},
		{
			// The image turns auto-login off and won't start without this.
			key: "LANGFLOW_SUPERUSER_PASSWORD",
			defaultValue: "",
			secret: true,
			description: "Password of the first admin",
			required: true,
		},
		{
			key: "DO_NOT_TRACK",
			defaultValue: "true",
			secret: false,
			description: "Disable telemetry",
			required: true,
		},
	],
	healthcheck: {
		test: "python -c \"import urllib.request as u; u.urlopen('http://127.0.0.1:7860/health', timeout=8)\"",
		interval: "30s",
		timeout: "10s",
		retries: 5,
		// First start runs the migrations and loads the starter projects.
		startPeriod: "120s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://docs.langflow.org/",
	tags: ["llm", "workflow-builder", "langchain", "agents", "rag", "visual-builder"],
	maturity: "stable",

	requires: [],
	recommends: ["qdrant", "postgresql", "ollama", "open-webui"],
	conflictsWith: [],

	minMemoryMB: 512,
	gpuRequired: false,
};
