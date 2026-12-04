import type { ServiceDefinition } from "../../types.js";

/** Keep the native binary on the same release as the Docker image. */
const QDRANT_VERSION = "1.17.1";

export const qdrantDefinition: ServiceDefinition = {
	id: "qdrant",
	name: "Qdrant Vector DB",
	description:
		"High-performance vector similarity search engine for building RAG pipelines, semantic search, and AI-powered recommendation systems.",
	category: "vector-db",
	icon: "🧠",

	image: "qdrant/qdrant",
	imageTag: `v${QDRANT_VERSION}`,
	ports: [
		{
			host: 6333,
			container: 6333,
			description: "Qdrant REST API",
			exposed: true,
		},
		{
			host: 6334,
			container: 6334,
			description: "Qdrant gRPC API",
			exposed: false,
		},
	],
	volumes: [
		{
			name: "qdrant-data",
			containerPath: "/qdrant/storage",
			description: "Persistent Qdrant vector storage",
		},
	],
	environment: [
		{
			key: "QDRANT__SERVICE__GRPC_PORT",
			defaultValue: "6334",
			secret: false,
			description: "gRPC port for Qdrant service",
			required: true,
		},
	],
	healthcheck: {
		test: "bash -c 'echo > /dev/tcp/localhost/6333' || exit 1",
		interval: "30s",
		timeout: "10s",
		retries: 3,
		startPeriod: "10s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "qdrant-memory", autoInstall: true }],
	openclawEnvVars: [
		{
			key: "QDRANT_HOST",
			defaultValue: "qdrant",
			secret: false,
			description: "Qdrant hostname for OpenClaw",
			required: true,
		},
		{
			key: "QDRANT_PORT",
			defaultValue: "6333",
			secret: false,
			description: "Qdrant REST API port for OpenClaw",
			required: true,
		},
	],

	docsUrl: "https://qdrant.tech/documentation/",
	tags: ["vector", "rag", "embeddings", "semantic-search"],
	maturity: "stable",

	requires: [],
	recommends: ["redis"],
	conflictsWith: [],

	minMemoryMB: 512,
	gpuRequired: false,
	capDropCompatible: true,
	proxyPath: "/qdrant",

	// Bare metal: official static (musl) release binary as a systemd service,
	// listening only on the docker0 address that containers reach.
	nativeSupported: true,
	nativeRecipes: [
		{
			platform: "linux",
			installSteps: [
				'case "$(uname -m)" in x86_64|amd64) QDRANT_ARCH=x86_64 ;; aarch64|arm64) QDRANT_ARCH=aarch64 ;; *) echo "Unsupported arch for Qdrant: $(uname -m)" >&2; exit 1 ;; esac',
				`[ "$(/usr/local/bin/qdrant --version 2>/dev/null | awk '{print $2}')" = "${QDRANT_VERSION}" ] || curl -fsSL "https://github.com/qdrant/qdrant/releases/download/v${QDRANT_VERSION}/qdrant-$QDRANT_ARCH-unknown-linux-musl.tar.gz" | sudo tar -xz -C /usr/local/bin qdrant`,
				"id qdrant >/dev/null 2>&1 || sudo useradd --system --home /var/lib/qdrant --shell /usr/sbin/nologin qdrant",
				"sudo mkdir -p /var/lib/qdrant/storage /var/lib/qdrant/snapshots && sudo chown -R qdrant:qdrant /var/lib/qdrant",
				[
					"sudo tee /etc/systemd/system/qdrant.service >/dev/null <<UNIT",
					"[Unit]",
					"Description=Qdrant vector database",
					"After=network-online.target docker.service",
					"",
					"[Service]",
					"User=qdrant",
					"WorkingDirectory=/var/lib/qdrant",
					"Environment=QDRANT__SERVICE__HOST=$DOCKER_HOST_IP",
					"Environment=QDRANT__SERVICE__HTTP_PORT=6333",
					"Environment=QDRANT__SERVICE__GRPC_PORT=6334",
					"Environment=QDRANT__STORAGE__STORAGE_PATH=/var/lib/qdrant/storage",
					"Environment=QDRANT__STORAGE__SNAPSHOTS_PATH=/var/lib/qdrant/snapshots",
					"Environment=QDRANT__TELEMETRY_DISABLED=true",
					"ExecStart=/usr/local/bin/qdrant",
					"Restart=on-failure",
					"LimitNOFILE=65536",
					"",
					"[Install]",
					"WantedBy=multi-user.target",
					"UNIT",
				].join("\n"),
				"sudo systemctl daemon-reload && sudo systemctl enable qdrant",
			],
			startCommand: "sudo systemctl restart qdrant",
			stopCommand: "sudo systemctl stop qdrant",
			systemdUnit: "qdrant",
		},
	],
};
