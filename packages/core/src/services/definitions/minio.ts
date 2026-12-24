import type { ServiceDefinition } from "../../types.js";

export const minioDefinition: ServiceDefinition = {
	id: "minio",
	name: "MinIO (RustFS)",
	// The id, port and MINIO_* variables stay so presets, dependants and existing
	// stacks keep working. MinIO stopped publishing images (Docker Hub, then Quay)
	// and archived its community edition, so the server is RustFS: Apache-2.0,
	// S3-compatible, same ports, with a web console.
	description:
		"S3-compatible object storage for assets, backups and large files, with a web console. Runs RustFS, the maintained drop-in for MinIO's discontinued community edition.",
	category: "storage",
	icon: "💾",

	image: "rustfs/rustfs",
	imageTag: "1.0.7",
	ports: [
		{
			host: 9000,
			container: 9000,
			description: "S3-compatible API",
			exposed: true,
		},
		{
			host: 9001,
			container: 9001,
			description: "Web console",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "minio-data",
			containerPath: "/data",
			description: "Object storage data (owned by the image's uid 10001)",
		},
	],
	environment: [
		{
			key: "MINIO_ROOT_USER",
			defaultValue: "minioadmin",
			secret: false,
			description: "MinIO root user (access key)",
			required: true,
		},
		{
			key: "MINIO_ROOT_PASSWORD",
			defaultValue: "",
			secret: true,
			description: "MinIO root password (secret key, minimum 8 characters)",
			required: true,
			validation: "^.{8,}$",
		},
		// RustFS reads only its own names; they take the MinIO credentials.
		{
			key: "RUSTFS_ACCESS_KEY",
			defaultValue: "${MINIO_ROOT_USER}",
			secret: false,
			description: "Access key, from MINIO_ROOT_USER",
			required: true,
		},
		{
			key: "RUSTFS_SECRET_KEY",
			defaultValue: "${MINIO_ROOT_PASSWORD}",
			// Not a secret on purpose: Omnara's blob store keeps its own
			// RUSTFS_SECRET_KEY in .env, and a stack has one value per name. Inlined,
			// Compose fills ${MINIO_ROOT_PASSWORD} for this container alone.
			secret: false,
			description: "Secret key, from MINIO_ROOT_PASSWORD",
			required: true,
		},
		{
			key: "RUSTFS_VOLUMES",
			defaultValue: "/data",
			secret: false,
			description: "Data directory",
			required: true,
		},
		{
			key: "RUSTFS_ADDRESS",
			defaultValue: "0.0.0.0:9000",
			secret: false,
			description: "S3 API listen address",
			required: true,
		},
		{
			key: "RUSTFS_CONSOLE_ENABLE",
			defaultValue: "true",
			secret: false,
			description: "Serve the web console",
			required: true,
		},
		{
			key: "RUSTFS_CONSOLE_ADDRESS",
			defaultValue: "0.0.0.0:9001",
			secret: false,
			description: "Web console listen address",
			required: true,
		},
	],
	healthcheck: {
		test: "curl -fsS http://127.0.0.1:9000/health || exit 1",
		interval: "30s",
		timeout: "10s",
		retries: 3,
		startPeriod: "10s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "minio-storage", autoInstall: true }],
	openclawEnvVars: [
		{
			key: "MINIO_HOST",
			defaultValue: "minio",
			secret: false,
			description: "MinIO hostname for OpenClaw",
			required: true,
		},
		{
			key: "MINIO_PORT",
			defaultValue: "9000",
			secret: false,
			description: "MinIO API port for OpenClaw",
			required: true,
		},
		{
			key: "MINIO_ACCESS_KEY",
			defaultValue: "${MINIO_ROOT_USER}",
			secret: false,
			description: "MinIO access key for OpenClaw (references root user)",
			required: true,
		},
		{
			key: "MINIO_SECRET_KEY",
			defaultValue: "${MINIO_ROOT_PASSWORD}",
			secret: true,
			description: "MinIO secret key for OpenClaw (references root password)",
			required: true,
		},
	],

	docsUrl: "https://docs.rustfs.com",
	tags: ["s3", "object-storage", "assets", "backup", "rustfs", "minio"],
	maturity: "stable",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 256,
	gpuRequired: false,
	capDropCompatible: true,
	proxyPath: "/minio",
};
