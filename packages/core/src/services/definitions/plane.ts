import type { ServiceDefinition } from "../../types.js";

export const planeDefinition: ServiceDefinition = {
	id: "plane",
	name: "Plane",
	description:
		"Open-source project management tool for tracking issues, sprints, and cycles. Self-hosted Jira alternative with Kanban boards and roadmaps.",
	category: "project-management",
	icon: "✈️",

	// The all-in-one community image bundles web, API, workers and its own proxy.
	// Plane recommends its multi-container compose for production; AIO keeps the
	// stack to one service on top of the shared Postgres, Redis, RabbitMQ and MinIO.
	image: "makeplane/plane-aio-community",
	imageTag: "v1.5.1",
	ports: [
		{
			host: 3340,
			container: 80,
			description: "Plane Web UI",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "plane-logs",
			containerPath: "/app/logs",
			description: "Plane service logs (data lives in Postgres and MinIO)",
		},
	],
	environment: [
		{
			key: "DATABASE_URL",
			defaultValue: "postgresql://plane:${PLANE_DB_PASSWORD}@postgresql:5432/plane",
			secret: false,
			description: "PostgreSQL connection string for Plane",
			required: true,
		},
		{
			key: "REDIS_URL",
			defaultValue: "redis://:${REDIS_PASSWORD}@redis:6379/0",
			secret: true,
			description: "Redis connection string for caching and background jobs",
			required: true,
		},
		{
			key: "SECRET_KEY",
			defaultValue: "${PLANE_SECRET_KEY}",
			secret: true,
			description: "Secret key for Plane session encryption and security",
			required: true,
		},
		{
			key: "DOMAIN_NAME",
			defaultValue: "localhost",
			secret: false,
			description: "Domain or IP that users reach Plane on",
			required: true,
		},
		{
			key: "AMQP_URL",
			defaultValue: "amqp://openclaw:${RABBITMQ_PASSWORD}@rabbitmq:5672/",
			secret: false,
			description: "RabbitMQ connection string for Plane's workers",
			required: true,
		},
		{
			key: "AWS_REGION",
			defaultValue: "us-east-1",
			secret: false,
			description: "Region name passed to the S3 client (MinIO ignores it)",
			required: true,
		},
		{
			key: "AWS_ACCESS_KEY_ID",
			defaultValue: "${MINIO_ROOT_USER}",
			secret: false,
			description: "MinIO access key for uploads",
			required: true,
		},
		{
			key: "AWS_SECRET_ACCESS_KEY",
			defaultValue: "${MINIO_ROOT_PASSWORD}",
			secret: false,
			description: "MinIO secret key for uploads",
			required: true,
		},
		{
			key: "AWS_S3_BUCKET_NAME",
			defaultValue: "plane-uploads",
			secret: false,
			description: "Bucket for attachments and images",
			required: true,
		},
		{
			key: "AWS_S3_ENDPOINT_URL",
			defaultValue: "http://minio:9000",
			secret: false,
			description: "MinIO endpoint inside the stack network",
			required: true,
		},
		{
			key: "USE_MINIO",
			defaultValue: "1",
			secret: false,
			description: "Lets Plane create its bucket in MinIO on first boot",
			required: true,
		},
	],
	healthcheck: {
		test: "python3 -c \"import urllib.request;urllib.request.urlopen('http://localhost:80/')\"",
		interval: "30s",
		timeout: "10s",
		retries: 5,
		startPeriod: "60s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://docs.plane.so/",
	tags: ["project-management", "issues", "sprints", "kanban", "jira-alternative"],
	maturity: "beta",

	requires: ["postgresql", "redis", "rabbitmq", "minio"],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 512,
	gpuRequired: false,
};
