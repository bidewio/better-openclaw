import type { ServiceDefinition } from "../../types.js";

export const ragflowDefinition: ServiceDefinition = {
	id: "ragflow",
	name: "RAGFlow",
	description:
		"End-to-end retrieval-augmented generation platform for ingesting knowledge, indexing content, and serving grounded AI assistants over your own data.",
	category: "ai-platform",
	icon: "🧠",

	// v0.15 only spoke Elasticsearch (it looked for a host named es01); 1.x reads
	// DOC_ENGINE and can use the stack's OpenSearch.
	image: "infiniflow/ragflow",
	imageTag: "v1.1.0",
	ports: [
		{
			host: 9380,
			container: 9380,
			description: "RAGFlow web UI and API",
			exposed: true,
		},
	],
	volumes: [],
	environment: [
		{
			key: "SVR_HTTP_PORT",
			defaultValue: "9380",
			secret: false,
			description: "RAGFlow HTTP port",
			required: true,
		},
		{
			key: "MYSQL_HOST",
			defaultValue: "mysql",
			secret: false,
			description: "MySQL host for RAGFlow metadata",
			required: true,
		},
		{
			key: "MYSQL_PORT",
			defaultValue: "3306",
			secret: false,
			description: "MySQL port",
			required: true,
		},
		{
			key: "MYSQL_USER",
			defaultValue: "ragflow",
			secret: false,
			description: "MySQL user for RAGFlow",
			required: true,
		},
		{
			key: "MYSQL_PASSWORD",
			defaultValue: "${RAGFLOW_DB_PASSWORD}",
			secret: true,
			description: "MySQL password for RAGFlow",
			required: true,
		},
		{
			key: "MYSQL_DATABASE",
			defaultValue: "ragflow",
			secret: false,
			description: "MySQL database name for RAGFlow",
			required: true,
		},
		{
			key: "REDIS_HOST",
			defaultValue: "redis",
			secret: false,
			description: "Redis host for queues and caching",
			required: true,
		},
		{
			key: "REDIS_PORT",
			defaultValue: "6379",
			secret: false,
			description: "Redis port",
			required: true,
		},
		{
			key: "REDIS_PASSWORD",
			defaultValue: "${REDIS_PASSWORD}",
			secret: true,
			description: "Redis password",
			required: true,
		},
		{
			key: "MINIO_HOST",
			defaultValue: "minio",
			secret: false,
			description: "MinIO host for object storage",
			required: true,
		},
		{
			key: "MINIO_PORT",
			defaultValue: "9000",
			secret: false,
			description: "MinIO API port",
			required: true,
		},
		{
			key: "MINIO_USER",
			defaultValue: "${MINIO_ROOT_USER}",
			secret: false,
			description: "MinIO access key",
			required: true,
		},
		{
			key: "MINIO_PASSWORD",
			defaultValue: "${MINIO_ROOT_PASSWORD}",
			secret: true,
			description: "MinIO secret key",
			required: true,
		},
		{
			key: "DOC_ENGINE",
			defaultValue: "opensearch",
			secret: false,
			description: "Document engine: the stack's OpenSearch",
			required: true,
		},
		{
			key: "OS_HOST",
			defaultValue: "opensearch",
			secret: false,
			description: "OpenSearch host (RAGFlow 1.x's name for it)",
			required: true,
		},
		{
			key: "OS_USER",
			defaultValue: "admin",
			secret: false,
			description: "OpenSearch user (ignored: the security plugin is off)",
			required: true,
		},
		{
			key: "MYSQL_DBNAME",
			defaultValue: "ragflow",
			secret: false,
			description: "Database name (RAGFlow 1.x's name for it)",
			required: true,
		},
		{
			key: "NATS_HOST",
			defaultValue: "nats",
			secret: false,
			description: "Message queue (RAGFlow 1.x won't start without one)",
			required: true,
		},
		{
			key: "KVROCKS_HOST",
			defaultValue: "redis",
			secret: false,
			description: "Key-value store: the stack's Redis (Redis-compatible; uses REDIS_PASSWORD)",
			required: true,
		},
		{
			key: "OPENSEARCH_HOST",
			defaultValue: "opensearch",
			secret: false,
			description: "OpenSearch host for retrieval indexes",
			required: true,
		},
		{
			key: "OPENSEARCH_PORT",
			defaultValue: "9200",
			secret: false,
			description: "OpenSearch HTTP port",
			required: true,
		},
		{
			key: "OPENSEARCH_PASSWORD",
			defaultValue: "${OPENSEARCH_INITIAL_ADMIN_PASSWORD}",
			secret: true,
			description: "OpenSearch admin password",
			required: true,
		},
	],
	// Its config template hard-codes OpenSearch on 9201 (upstream's container
	// port); the stack's OpenSearch is on 9200 (Graylog uses it too).
	entrypoint:
		"/bin/bash -c \"sed -i 's#opensearch39}:9201#opensearch39}:9200#' /ragflow/conf/service_conf.yaml.template && exec ./entrypoint.sh\"",
	healthcheck: {
		// The API port accepting connections (no curl or fixed health path assumed).
		test: "bash -c 'exec 3<>/dev/tcp/127.0.0.1/9380'",
		interval: "30s",
		timeout: "10s",
		retries: 5,
		startPeriod: "300s",
	},
	dependsOn: ["mysql", "redis", "minio", "opensearch", "nats"],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "ragflow-pipeline", autoInstall: true }],
	openclawEnvVars: [
		{
			key: "RAGFLOW_HOST",
			defaultValue: "ragflow",
			description: "RAGFlow API host",
			secret: false,
			required: false,
		},
		{
			key: "RAGFLOW_PORT",
			defaultValue: "9380",
			description: "RAGFlow HTTP port",
			secret: false,
			required: false,
		},
	],

	docsUrl: "https://ragflow.io/docs/configurations",
	tags: ["rag", "knowledge", "retrieval", "ai-platform", "search", "documents"],
	maturity: "beta",

	requires: ["mysql", "redis", "minio", "opensearch", "nats"],
	recommends: ["open-webui", "qdrant", "meilisearch"],
	conflictsWith: [],

	minMemoryMB: 4096,
	gpuRequired: false,
};
