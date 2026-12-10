import { containerAgent } from "./container-agent.js";

/*
 * Autonomous agents added in December 2026. Every image is pinned to an
 * upstream release. Agents without an official image (Pi, The Harness,
 * Octopus) run from images better-openclaw builds from those releases
 * (images/<agent>/Dockerfile, published by .github/workflows/publish-agent-images.yml),
 * so clawexa can deploy them without building on the host.
 */

const COMMON_PROVIDER_KEYS = [
	"ANTHROPIC_API_KEY",
	"OPENAI_API_KEY",
	"OPENROUTER_API_KEY",
	"GEMINI_API_KEY",
];

/** Moltis (moltis-org/moltis): Rust personal agent server, one binary, web UI. */
export const moltisFramework = containerAgent({
	id: "moltis",
	name: "Moltis",
	icon: "🦀",
	description:
		"Secure persistent personal agent server in Rust: web UI, voice, memory, MCP tools; imports OpenClaw setups",
	runtime: "rust",
	image: "ghcr.io/moltis-org/moltis",
	pinnedVersion: "20261023.01",
	port: 13131,
	volumes: { "moltis-data": "/data" },
	command: ["moltis", "--bind", "0.0.0.0", "--port", "13131", "--no-tls"],
	env: [
		{ key: "MOLTIS_CONFIG_DIR", comment: "Config directory", value: "/data/config" },
		{ key: "MOLTIS_DATA_DIR", comment: "Data directory", value: "/data" },
		{ key: "MOLTIS_NO_TLS", comment: "TLS ends at the reverse proxy", value: "true" },
		{ key: "MOLTIS_PASSWORD", comment: "Moltis login password", secret: true },
	],
	providerKeys: COMMON_PROVIDER_KEYS,
	healthcheck: "curl -fsS http://127.0.0.1:13131/health || exit 1",
	canBePrimary: true,
	memoryLimit: "${MOLTIS_MEMORY_LIMIT:-2g}",
});

/**
 * IronClaw (nearai/ironclaw): Rust OpenClaw alternative with WASM-sandboxed
 * tools. Runs the hosted single-tenant profile on a volume, so it needs no
 * external database.
 */
export const ironclawFramework = containerAgent({
	id: "ironclaw",
	name: "IronClaw",
	icon: "🛡️",
	description:
		"Security-first Rust agent from NEAR AI: WASM-sandboxed tools, credential isolation, web UI",
	runtime: "rust",
	image: "nearaidev/ironclaw",
	pinnedVersion: "1.4.1",
	port: 3000,
	volumes: { "ironclaw-data": "/data" },
	env: [
		{
			key: "IRONCLAW_REBORN_PROFILE",
			comment: "Boot profile",
			value: "hosted-single-tenant-volume",
		},
		{
			key: "IRONCLAW_REBORN_SERVE_HOST",
			comment: "Listen address in the container",
			value: "0.0.0.0",
		},
		{ key: "IRONCLAW_REBORN_SERVE_PORT", comment: "Listen port", value: "3000" },
		{ key: "IRONCLAW_REBORN_HOME", comment: "State directory", value: "/data/ironclaw-reborn" },
		{ key: "IRONCLAW_REBORN_WEBUI_USER_ID", comment: "Web UI owner id", value: "owner" },
		{
			key: "IRONCLAW_REBORN_SECRET_MASTER_KEY",
			comment: "Master key for IronClaw's encrypted secrets (32 bytes, hex)",
			secret: { encoding: "hex", bytes: 32 },
		},
		{
			key: "IRONCLAW_REBORN_WEBUI_TOKEN",
			comment: "Bearer token for the IronClaw web UI",
			secret: true,
		},
		{
			key: "NEARAI_API_KEY",
			comment: "NEAR AI API key (IronClaw's default provider)",
			fromEnv: true,
		},
	],
	providerKeys: ["OPENAI_API_KEY", "OPENROUTER_API_KEY"],
	healthcheck: "curl -fsS http://127.0.0.1:3000/api/health || exit 1",
	canBePrimary: true,
	memoryLimit: "${IRONCLAW_MEMORY_LIMIT:-2g}",
});

/** Agent Zero (agent0ai/agent-zero): an agent with its own Linux computer. */
export const agentZeroFramework = containerAgent({
	id: "agent-zero",
	name: "Agent Zero",
	icon: "0️⃣",
	description:
		"General agent with its own Linux computer: browser, desktop apps, files and code, through a web UI",
	runtime: "python",
	image: "agent0ai/agent-zero",
	pinnedVersion: "v2.16",
	port: 80,
	hostPort: 5080,
	volumes: { "agent-zero-usr": "/a0/usr" },
	env: [
		{ key: "AUTH_LOGIN", comment: "Agent Zero web UI user", value: "admin" },
		{ key: "AUTH_PASSWORD", comment: "Agent Zero web UI password", secret: true },
	],
	providerKeys: COMMON_PROVIDER_KEYS,
	healthcheck: "curl -fsS -o /dev/null http://127.0.0.1:80/ || exit 1",
	canBePrimary: true,
	memoryLimit: "${AGENT_ZERO_MEMORY_LIMIT:-4g}",
});

/**
 * Pi (earendil-works/pi): minimal, self-extensible terminal coding agent. The
 * image ships bettermemory's Pi extension, so sessions keep SOUL.md, USER.md and
 * MEMORY.md between runs. Use it with `docker compose exec pi-companion pi` (in a clawexa addon stack the service is `pi`).
 */
export const piFramework = containerAgent({
	id: "pi",
	name: "Pi",
	icon: "π",
	description:
		"Minimal terminal coding agent you extend with your own tools, with bettermemory's long-term memory built in",
	runtime: "node",
	image: "ghcr.io/bidewio/pi-agent",
	pinnedVersion: "1.9.0",
	volumes: { "pi-home": "/home/agent", "pi-workspace": "/workspace" },
	env: [],
	providerKeys: COMMON_PROVIDER_KEYS,
	workspace: true,
	canBePrimary: false,
	memoryLimit: "${PI_MEMORY_LIMIT:-2g}",
});

/**
 * The Harness / Ghost Bot (EvolvingLMMs-Lab/the-harness): autonomous agent with
 * a local behaviour tree and a headless browser. Use it with
 * `docker compose exec the-harness-companion the-harness` (`the-harness` in a clawexa addon stack).
 */
export const theHarnessFramework = containerAgent({
	id: "the-harness",
	name: "The Harness",
	icon: "👻",
	description:
		"Ghost Bot's autonomous runtime: zero-token behaviour tree, tested skills, its own headless browser",
	runtime: "python",
	image: "ghcr.io/bidewio/the-harness",
	pinnedVersion: "0.90.0",
	volumes: { "the-harness-home": "/home/agent", "the-harness-workspace": "/workspace" },
	env: [],
	providerKeys: COMMON_PROVIDER_KEYS,
	workspace: true,
	canBePrimary: false,
	memoryLimit: "${THE_HARNESS_MEMORY_LIMIT:-4g}",
});

/**
 * Octopus Superintelligence OS (miuuyy/Octopus-SI-OS): research-preview agentic
 * OS for long-horizon autonomy, run as its headless Linux runtime. linux/amd64
 * only. Set it up once with `docker compose exec octopus-companion octopus setup` (`octopus` in a clawexa addon stack).
 */
export const octopusFramework = containerAgent({
	id: "octopus",
	name: "Octopus OS",
	icon: "🐙",
	description:
		"Research-preview agentic OS for long-horizon autonomy: durable goals, grants and an append-only ledger (amd64)",
	runtime: "rust",
	image: "ghcr.io/bidewio/octopus",
	pinnedVersion: "0.1.1",
	platforms: ["linux/amd64"],
	volumes: { "octopus-home": "/home/agent/.octopus" },
	env: [],
	providerKeys: COMMON_PROVIDER_KEYS,
	workspace: true,
	canBePrimary: false,
	memoryLimit: "${OCTOPUS_MEMORY_LIMIT:-4g}",
});

export const AUTONOMOUS_AGENTS = [
	moltisFramework,
	ironclawFramework,
	agentZeroFramework,
	piFramework,
	theHarnessFramework,
	octopusFramework,
];
