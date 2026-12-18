import type { AiProvider, DeploymentType, ResolverOutput } from "../types.js";

export interface OpenClawConfigOptions {
	deploymentType: DeploymentType;
	gatewayPort: number;
	openclawVersion: string;
	notificationProviders?: string[];
}

interface ProviderCost {
	input: number;
	output: number;
	cacheRead?: number;
	cacheWrite?: number;
}

interface ProviderModelConfig {
	id: string;
	name: string;
	api: string;
	reasoning: boolean;
	input: string[];
	cost: ProviderCost;
	contextWindow: number;
	maxTokens: number;
}

interface ProviderConfig {
	baseUrl: string | null;
	api: string;
	auth: string;
	apiKey?: string;
	models: ProviderModelConfig[];
}

interface ResolvedProviderConfig {
	baseUrl: string;
	api: string;
	auth: string;
	apiKey?: string;
	models: ProviderModelConfig[];
}

interface AuthProfileConfig {
	provider: string;
	mode: "token" | "api_key";
}

const PROVIDER_CONFIGS: Record<AiProvider, ProviderConfig> = {
	openai: {
		baseUrl: "https://api.openai.com/v1",
		api: "openai-completions",
		auth: "api-key",
		apiKey: "${OPENAI_API_KEY}",
		models: [
			{
				id: "gpt-5",
				name: "GPT-5",
				api: "openai-completions",
				reasoning: false,
				input: ["text", "image"],
				cost: { input: 2.5, output: 10, cacheRead: 1.25, cacheWrite: 2.5 },
				contextWindow: 128000,
				maxTokens: 16384,
			},
			{
				id: "o4-mini",
				name: "o4-mini",
				api: "openai-completions",
				reasoning: true,
				input: ["text"],
				cost: { input: 1.1, output: 4.4, cacheRead: 0.55, cacheWrite: 1.1 },
				contextWindow: 200000,
				maxTokens: 100000,
			},
			{
				id: "gpt-5-mini",
				name: "GPT-5 Mini",
				api: "openai-completions",
				reasoning: false,
				input: ["text", "image"],
				cost: { input: 0.15, output: 0.6, cacheRead: 0.075, cacheWrite: 0.15 },
				contextWindow: 128000,
				maxTokens: 16384,
			},
		],
	},
	anthropic: {
		baseUrl: "https://api.anthropic.com/v1/messages",
		api: "anthropic-messages",
		auth: "api-key",
		apiKey: "${ANTHROPIC_API_KEY}",
		models: [
			{
				id: "claude-opus-4-6",
				name: "Claude 4.6 Opus",
				api: "anthropic-messages",
				reasoning: true,
				input: ["text", "image"],
				cost: { input: 15.0, output: 75.0, cacheRead: 1.5, cacheWrite: 18.75 },
				contextWindow: 1000000,
				maxTokens: 128000,
			},
			{
				id: "claude-sonnet-4-6",
				name: "Claude 4.6 Sonnet",
				api: "anthropic-messages",
				reasoning: true,
				input: ["text", "image"],
				cost: { input: 3.0, output: 15.0, cacheRead: 0.3, cacheWrite: 3.75 },
				contextWindow: 1000000,
				maxTokens: 128000,
			},
		],
	},
	google: {
		baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
		api: "openai-completions",
		auth: "api-key",
		apiKey: "${GOOGLE_API_KEY}",
		models: [
			{
				id: "gemini-3.1-pro-preview",
				name: "Gemini 3.1 Pro",
				api: "openai-completions",
				reasoning: true,
				input: ["text", "image"],
				cost: { input: 2.0, output: 8.0, cacheRead: 0.5, cacheWrite: 2.0 },
				contextWindow: 2000000,
				maxTokens: 8192,
			},
			{
				id: "gemini-3-flash-preview",
				name: "Gemini 3 Flash",
				api: "openai-completions",
				reasoning: false,
				input: ["text", "image"],
				cost: { input: 0.15, output: 0.6, cacheRead: 0.0375, cacheWrite: 0.15 },
				contextWindow: 1000000,
				maxTokens: 8192,
			},
		],
	},
	xai: {
		baseUrl: "https://api.x.ai/v1",
		api: "openai-completions",
		auth: "api-key",
		apiKey: "${XAI_API_KEY}",
		models: [
			{
				id: "grok-4-fast",
				name: "Grok 4 Fast",
				api: "openai-completions",
				reasoning: false,
				input: ["text", "image"],
				cost: { input: 2.0, output: 10.0, cacheRead: 1.0, cacheWrite: 2.0 },
				contextWindow: 256000,
				maxTokens: 32768,
			},
		],
	},
	deepseek: {
		baseUrl: "https://api.deepseek.com/v1",
		api: "openai-completions",
		auth: "api-key",
		apiKey: "${DEEPSEEK_API_KEY}",
		models: [
			{
				id: "deepseek-chat",
				name: "DeepSeek V3",
				api: "openai-completions",
				reasoning: false,
				input: ["text"],
				cost: { input: 0.14, output: 0.28, cacheRead: 0.014, cacheWrite: 0.14 },
				contextWindow: 65536,
				maxTokens: 8192,
			},
			{
				id: "deepseek-reasoner",
				name: "DeepSeek R1",
				api: "openai-completions",
				reasoning: true,
				input: ["text"],
				cost: { input: 0.55, output: 2.19, cacheRead: 0.14, cacheWrite: 0.55 },
				contextWindow: 65536,
				maxTokens: 8192,
			},
		],
	},
	groq: {
		baseUrl: "https://api.groq.com/openai/v1",
		api: "openai-completions",
		auth: "api-key",
		apiKey: "${GROQ_API_KEY}",
		models: [
			{
				id: "llama-4-maverick",
				name: "LLaMA 4 Maverick (Groq)",
				api: "openai-completions",
				reasoning: false,
				input: ["text", "image"],
				cost: { input: 0.59, output: 0.79 },
				contextWindow: 1000000,
				maxTokens: 32768,
			},
		],
	},
	openrouter: {
		baseUrl: "https://openrouter.ai/api/v1",
		api: "openai-completions",
		auth: "api-key",
		apiKey: "${OPENROUTER_API_KEY}",
		models: [
			{
				id: "anthropic/claude-opus-4-6",
				name: "Claude 4.6 Opus (OpenRouter)",
				api: "openai-completions",
				reasoning: true,
				input: ["text", "image"],
				cost: { input: 15.0, output: 75.0 },
				contextWindow: 1000000,
				maxTokens: 128000,
			},
		],
	},
	mistral: {
		baseUrl: "https://api.mistral.ai/v1",
		api: "openai-completions",
		auth: "api-key",
		apiKey: "${MISTRAL_API_KEY}",
		models: [
			{
				id: "mistral-large-latest",
				name: "Mistral Large",
				api: "openai-completions",
				reasoning: false,
				input: ["text"],
				cost: { input: 2.0, output: 6.0 },
				contextWindow: 131000,
				maxTokens: 8192,
			},
		],
	},
	together: {
		baseUrl: "https://api.together.xyz/v1",
		api: "openai-completions",
		auth: "api-key",
		apiKey: "${TOGETHER_API_KEY}",
		models: [
			{
				id: "meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8", // "meta-llama/Llama-4-Maverick-Instruct-Turbo",
				name: "LLaMA 4 Maverick (Together)",
				api: "openai-completions",
				reasoning: false,
				input: ["text", "image"],
				cost: { input: 0.88, output: 0.88 },
				contextWindow: 1000000,
				maxTokens: 32768,
			},
		],
	},
	ollama: {
		baseUrl: null, // dynamic: resolved at generation time based on deployment type
		api: "openai-completions",
		auth: "none",
		models: [
			{
				id: "llama3:latest",
				name: "LLaMA 3 (Local)",
				api: "openai-completions",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0 },
				contextWindow: 8192,
				maxTokens: 4096,
			},
			{
				id: "deepseek-r1:latest",
				name: "DeepSeek R1 (Local)",
				api: "openai-completions",
				reasoning: true,
				input: ["text"],
				cost: { input: 0, output: 0 },
				contextWindow: 8192,
				maxTokens: 4096,
			},
		],
	},
	"ollama-cloud": {
		baseUrl: "https://ollama.com/v1",
		api: "openai-completions",
		auth: "api-key",
		apiKey: "${OLLAMA_API_KEY}",
		models: [
			{
				id: "qwen3.5:397b-cloud",
				name: "Qwen 3.5 397B (Cloud)",
				api: "openai-completions",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0 },
				contextWindow: 131072,
				maxTokens: 32768,
			},
			{
				id: "glm-5:cloud",
				name: "GLM-5 (Cloud)",
				api: "openai-completions",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0 },
				contextWindow: 131072,
				maxTokens: 32768,
			},
			{
				id: "minimax-m2.5:cloud",
				name: "MiniMax M2.5 (Cloud)",
				api: "openai-completions",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0 },
				contextWindow: 131072,
				maxTokens: 32768,
			},
			{
				id: "kimi-k2.5:cloud",
				name: "Kimi K2.5 (Cloud)",
				api: "openai-completions",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0 },
				contextWindow: 131072,
				maxTokens: 32768,
			},
			{
				id: "gemini-3-flash-preview:cloud",
				name: "Gemini 3 Flash (Cloud)",
				api: "openai-completions",
				reasoning: false,
				input: ["text", "image"],
				cost: { input: 0, output: 0 },
				contextWindow: 1000000,
				maxTokens: 8192,
			},
		],
	},
	lmstudio: {
		baseUrl: null, // dynamic: resolved at generation time based on deployment type
		api: "openai-completions",
		auth: "none",
		models: [
			{
				id: "local-model",
				name: "LM Studio Model",
				api: "openai-completions",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0 },
				contextWindow: 8192,
				maxTokens: 4096,
			},
		],
	},
	vllm: {
		baseUrl: null, // dynamic: resolved at generation time based on deployment type
		api: "openai-completions",
		auth: "none",
		models: [
			{
				id: "local-model",
				name: "vLLM Model",
				api: "openai-completions",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0 },
				contextWindow: 8192,
				maxTokens: 4096,
			},
		],
	},
	nvidia: {
		baseUrl: "https://integrate.api.nvidia.com/v1",
		api: "openai-completions",
		auth: "api-key",
		models: [
			{
				id: "nvidia/nemotron-3-super-120b-a12b",
				name: "Nemotron 3 Super 120B",
				api: "openai-completions",
				reasoning: true,
				input: ["text"],
				cost: { input: 0.3, output: 0.3 },
				contextWindow: 131072,
				maxTokens: 8192,
			},
			{
				id: "nvidia/nemotron-mini-4b-instruct",
				name: "Nemotron Mini 4B",
				api: "openai-completions",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0 },
				contextWindow: 8192,
				maxTokens: 4096,
			},
		],
	},
};

/** Default ports for local inference providers (ollama, lmstudio, vllm). */
const LOCAL_PROVIDER_PORTS: Record<string, number> = {
	ollama: 11434,
	lmstudio: 1234,
	vllm: 8000,
};

/**
 * Generates a default `openclaw/config/openclaw.json` tailored
 * to the services installed in the stack.
 */
export function generateOpenClawConfig(
	resolved: ResolverOutput,
	options: OpenClawConfigOptions,
): string {
	const notificationProviders = options.notificationProviders ?? [];
	// Web search: the stack's own SearXNG when it has one, Brave (BRAVE_API_KEY) otherwise.
	// Provider plugins aren't loaded unless enabled, so the matching entry is turned on below.
	const searxng = resolved.services.some(({ definition }) => definition.id === "searxng");
	const searchProvider = searxng ? "searxng" : "brave";
	const isDocker = options.deploymentType === "docker";
	// Docker containers reach host services via host.docker.internal; bare-metal uses localhost
	const localInferenceHost = isDocker ? "host.docker.internal" : "localhost";
	// Docker: bind to all interfaces (0.0.0.0) so port mapping works from host
	// Bare-metal/local: bind to loopback (127.0.0.1) for security, Tailscale can expose if needed
	const gatewayBind = isDocker ? "lan" : "loopback";
	const defaultSkills: Record<string, { enabled: boolean }> = {};

	// Auto-enable any OpenClaw skills attached to installed companion services
	for (const { definition } of resolved.services) {
		for (const skill of definition.skills) {
			if (skill.autoInstall) {
				defaultSkills[skill.skillId] = { enabled: true };
			}
		}
	}

	const providers: Record<string, ResolvedProviderConfig> = {};
	const agentsModels: Record<string, { alias: string }> = {};
	let primaryModel = "";

	// Always default to empty or the first choice, fallback to openai if nothing was passed
	const selectedProviders =
		resolved.aiProviders && resolved.aiProviders.length > 0
			? resolved.aiProviders
			: (["openai"] as AiProvider[]);

	for (const provider of selectedProviders) {
		const meta = PROVIDER_CONFIGS[provider];
		if (!meta) continue;

		// Local inference providers have null baseUrl — resolve dynamically based on deployment type
		const baseUrl =
			meta.baseUrl ?? `http://${localInferenceHost}:${LOCAL_PROVIDER_PORTS[provider] ?? 8000}/v1`;

		providers[provider] = {
			baseUrl,
			api: meta.api,
			auth: meta.auth,
			...(meta.apiKey ? { apiKey: meta.apiKey } : {}),
			models: meta.models,
		};

		for (const m of meta.models) {
			const fullId = `${provider}/${m.id}`;
			agentsModels[fullId] = { alias: m.name };
			if (!primaryModel) primaryModel = fullId; // Use the very first model mapped as the global system default
		}
	}

	const authProfiles: Record<string, AuthProfileConfig> = {
		"local:default": {
			provider: "local",
			mode: "token",
		},
	};

	// Add provider auth profiles too
	for (const provider of Object.keys(providers)) {
		authProfiles[`${provider}:default`] = {
			provider: provider,
			mode: "api_key",
		};
	}

	const config = {
		meta: {
			lastTouchedVersion: options.openclawVersion,
		},
		env: {
			shellEnv: {
				enabled: true,
			},
			vars: {},
		},
		wizard: {
			lastRunAt: new Date().toISOString(),
			lastRunVersion: options.openclawVersion,
			lastRunCommand: "auto-generated-by-better-openclaw",
			lastRunMode: "local",
		},
		update: {
			checkOnStart: true,
		},
		auth: {
			profiles: authProfiles,
		},
		models: {
			mode: "merge",
			providers,
		},
		agents: {
			defaults: {
				model: {
					primary: primaryModel,
				},
				models: agentsModels,
				// An explicit policy keeps `models` as metadata (aliases); without it
				// current OpenClaw reads the map as a legacy allowlist and refuses to start.
				modelPolicy: { allow: Object.keys(agentsModels) },
				workspace: isDocker ? "/home/node/.openclaw/workspace" : "./workspace",
				// OpenClaw 2026.12 retired `mode: "safeguard"` (its compaction default now) and
				// rewrites the file without it; written as it keeps it, so the file stays put.
				compaction: {},
				maxConcurrent: 4,
				subagents: {
					maxConcurrent: 8,
					// Allow spawning sub-agents under any agent ID (essential for swarm collaboration)
					allowAgents: ["*"],
				},
				// Sandbox defaults for agent exec isolation
				...(isDocker
					? {
							sandbox: {
								docker: {
									containerPrefix: "openclaw-sandbox",
									workdir: "/workspace",
									readOnlyRoot: true,
									network: "none",
									capDrop: ["ALL"],
									pidsLimit: 256,
									memory: "512m",
								},
								browser: {
									enabled: false,
									autoStart: false,
								},
							},
						}
					: {}),
			},
			// The default agent, which OpenClaw adds to the file itself when it is missing.
			entries: { main: {} },
		},
		messages: {
			ackReactionScope: "group-mentions",
		},
		commands: {
			native: "auto",
			nativeSkills: "auto",
		},
		cron: {
			enabled: true,
		},
		hooks: {
			internal: {
				enabled: true,
				entries: {
					"boot-md": { enabled: true },
					"bootstrap-extra-files": { enabled: true },
					"command-logger": { enabled: true },
					"session-memory": { enabled: true },
				},
			},
			...(notificationProviders.length > 0
				? {
						notifications: {
							enabled: true,
							onStop: true,
							onError: true,
							providers: notificationProviders,
						},
					}
				: {}),
		},
		discovery: {
			// mDNS/Bonjour for local-network instance discovery (swarm auto-discovery)
			// "minimal" hides sensitive metadata; "full" exposes cliPath/sshPort for easier discovery
			mdns: {
				mode: isDocker ? "off" : "minimal",
			},
		},
		channels: {},
		// Node host config — controls how this instance exposes services to other gateway nodes
		nodeHost: {
			browserProxy: {
				enabled: true,
			},
		},
		gateway: {
			port: options.gatewayPort,
			mode: "local",
			bind: gatewayBind,
			controlUi: {
				enabled: true,
				// Non-loopback binds need explicit origin allowlist for control UI CORS
				// Reference: docker-setup.sh ensure_control_ui_allowed_origins()
				...(gatewayBind !== "loopback"
					? { allowedOrigins: [`http://127.0.0.1:${options.gatewayPort}`] }
					: {}),
			},
			auth: {
				mode: "token",
				token: "${OPENCLAW_GATEWAY_TOKEN}",
				...(isDocker ? {} : { allowTailscale: true }),
			},
			// Tailscale serve only works on bare-metal/local (not inside Docker containers)
			...(isDocker ? {} : { tailscale: { mode: "serve", resetOnExit: true } }),
			reload: {
				mode: "hybrid",
			},
			http: {
				endpoints: {
					chatCompletions: { enabled: false },
					responses: { enabled: false },
				},
			},
			nodes: {
				browser: {
					// "auto" lets gateway pick best node for browser proxying; "manual" pins to specific node
					mode: "auto",
				},
			},
			// Remote gateway connection — enables this instance to connect to another OpenClaw gateway
			// Configure for swarm topologies: each instance can connect to one upstream gateway
			// Transport: "direct" = WebSocket (ws/wss), "ssh" = SSH tunnel for secure remote access
			remote: {
				// url: "wss://gateway.example.com:18789",  // Remote gateway WebSocket URL
				transport: "direct",
				// token: "${OPENCLAW_REMOTE_GATEWAY_TOKEN}",  // Auth token for the remote gateway
				// sshTarget: "user@gateway-host",  // For SSH tunnel transport
				// sshIdentity: "~/.ssh/id_ed25519",  // SSH key for tunnel
				// tlsFingerprint: "",  // Pin remote gateway TLS cert (sha256)
			},
		},
		browser: {
			enabled: true,
			// WSL2 users may need relayBindHost: "0.0.0.0" for cross-namespace access
			...(isDocker ? {} : { relayBindHost: "127.0.0.1" }),
		},
		skills: {
			install: { nodeManager: "pnpm" },
			load: {
				watch: true,
			},
			...(Object.keys(defaultSkills).length > 0 ? { entries: defaultSkills } : {}),
		},
		// ACP (Agent Client Protocol) — external agents can connect to the gateway
		// Disabled by default; enable when using ACP-compatible agents (e.g. acpx)
		acp: {
			enabled: false,
			dispatch: { enabled: false },
			stream: {
				deliveryMode: "live",
				repeatSuppression: true,
			},
		},
		// Tools configuration — web search, fetch, exec security, loop detection
		tools: {
			web: {
				search: {
					enabled: true,
					provider: searchProvider,
					maxResults: 5,
					timeoutSeconds: 10,
					cacheTtlMinutes: 60,
				},
				fetch: {
					enabled: true,
					maxChars: 30000,
					timeoutSeconds: 15,
					cacheTtlMinutes: 30,
					readability: true,
				},
			},
			exec: {
				// Docker: sandbox exec inside a nested container; bare-metal: deny by default
				host: isDocker ? "sandbox" : "gateway",
				// Allowlisted commands run; anything else asks first.
				mode: "ask",
				backgroundMs: 30000,
			},
			// Filesystem path guards
			fs: {
				// In Docker the workspace is already isolated; on bare-metal restrict to workspace
				workspaceOnly: !isDocker,
			},
			// Prevent stuck tool-call loops
			loopDetection: {
				enabled: true,
			},
			sessions: {
				visibility: "tree",
			},
			// Agent-to-agent messaging — allows agents to invoke each other at runtime
			// Essential for swarm architectures where multiple OpenClaw instances collaborate
			agentToAgent: {
				enabled: true,
				// Allowlist of agent IDs or patterns that can be reached; "*" = any agent
				allow: ["*"],
			},
		},
		// Builtin memory is OpenClaw's only memory engine now; memory services
		// (mem0, memu, hindsight, vector stores) are reached through their env
		// vars and skills, not this block.
		memory: { citations: "auto" },
		plugins: {
			enabled: true,
			entries: {
				telegram: { enabled: true },
				whatsapp: { enabled: true },
				discord: { enabled: true },
				"memory-core": { enabled: true },
				...(searxng
					? {
							searxng: {
								enabled: true,
								config: { webSearch: { baseUrl: "http://searxng:8080" } },
							},
						}
					: { brave: { enabled: true } }),
			},
		},
	};

	return JSON.stringify(config, null, 2);
}
