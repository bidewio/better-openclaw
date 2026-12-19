import type { ServiceDefinition } from "../../types.js";

export const redisDefinition: ServiceDefinition = {
	id: "redis",
	name: "Redis",
	description:
		"In-memory data store used for caching, session management, pub/sub messaging, and as a high-performance key-value database.",
	category: "database",
	icon: "🔴",

	image: "redis",
	imageTag: "8-alpine",
	ports: [
		{
			host: 6379,
			container: 6379,
			description: "Redis server port",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "redis-data",
			containerPath: "/data",
			description: "Persistent Redis data",
		},
	],
	environment: [
		{
			key: "REDIS_PASSWORD",
			defaultValue: "changeme",
			secret: true,
			description: "Password for Redis authentication",
			required: true,
		},
	],
	// Require the password every client is given (REDIS_URL and friends carry it).
	command: "redis-server --requirepass ${REDIS_PASSWORD}",
	healthcheck: {
		// redis-cli exits 0 on an error reply, so look for the PONG.
		test: 'redis-cli -a "$$REDIS_PASSWORD" --no-auth-warning ping | grep -q PONG',
		interval: "10s",
		timeout: "5s",
		retries: 3,
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "redis-cache", autoInstall: true }],
	openclawEnvVars: [
		{
			key: "REDIS_HOST",
			defaultValue: "redis",
			secret: false,
			description: "Redis hostname for OpenClaw",
			required: true,
		},
		{
			key: "REDIS_PORT",
			defaultValue: "6379",
			secret: false,
			description: "Redis port for OpenClaw",
			required: true,
		},
		{
			key: "REDIS_PASSWORD",
			defaultValue: "${REDIS_PASSWORD}",
			secret: true,
			description: "Redis password for OpenClaw (references service password)",
			required: true,
		},
	],

	docsUrl: "https://redis.io/docs",
	tags: ["cache", "pubsub", "message-bus", "session-store"],
	maturity: "stable",

	requires: [],
	recommends: [],
	conflictsWith: ["valkey", "dragonfly"],

	minMemoryMB: 128,
	gpuRequired: false,

	nativeSupported: true,
	nativeRecipes: [
		{
			platform: "linux",
			installSteps: [
				"command -v redis-server >/dev/null 2>&1 || (command -v apt-get >/dev/null 2>&1 && sudo apt-get update -qq && sudo apt-get install -y -qq redis-server)",
				"command -v redis-server >/dev/null 2>&1 || (command -v dnf >/dev/null 2>&1 && sudo dnf install -y redis)",
				// Append overrides to the distro config (later directives win) instead of replacing it,
				// which would drop the systemd supervision and data dir the packaged unit relies on.
				'for REDIS_CONF in /etc/redis/redis.conf /etc/redis.conf; do [ -f "$REDIS_CONF" ] && break; done',
				'sudo sed -i "/# >>> better-openclaw/,/# <<< better-openclaw/d" "$REDIS_CONF"',
				'printf "# >>> better-openclaw\\nbind 127.0.0.1 %s\\nport 6379\\nrequirepass %s\\n# <<< better-openclaw\\n" "$DOCKER_HOST_IP" "$REDIS_PASSWORD" | sudo tee -a "$REDIS_CONF" >/dev/null',
				"sudo systemctl enable redis-server 2>/dev/null || sudo systemctl enable redis",
			],
			startCommand:
				"sudo systemctl restart redis-server 2>/dev/null || sudo systemctl restart redis",
			stopCommand: "sudo systemctl stop redis-server 2>/dev/null || sudo systemctl stop redis",
			systemdUnit: "redis-server",
		},
	],
};
