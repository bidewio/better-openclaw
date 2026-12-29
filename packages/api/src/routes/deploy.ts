/**
 * Deploy routes — relay endpoints for deploying stacks to self-hosted PaaS providers.
 *
 * The API server acts as a proxy between the web UI (browser) and the user's
 * Dokploy/Coolify instance to avoid CORS restrictions.  The CLI calls the
 * deployer directly and does not need this relay.
 *
 * Agent37 rents a VM instead of using the user's own server, so it takes no
 * instance URL, and /deploy/plan gives the price to show before deploying.
 *
 * Endpoints:
 *   POST /deploy/plan      — What a deploy would create, and its price
 *   POST /deploy/test      — Test connectivity to a PaaS instance
 *   POST /deploy           — Deploy a compose stack (relay to PaaS)
 *   GET  /deploy/providers — List available PaaS providers
 */

import { isIP } from "node:net";
import type { OperationsLogger, PaasDeployer } from "@better-openclaw/core";
import { getAvailableDeployers, getDeployer } from "@better-openclaw/core";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";

const route = new OpenAPIHono();

function isPrivateOrLocalIPv4(hostname: string): boolean {
	const ipv4 = hostname.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
	if (!ipv4) {
		return false;
	}

	const a = Number.parseInt(ipv4[1] ?? "", 10);
	const b = Number.parseInt(ipv4[2] ?? "", 10);
	return (
		a === 10 || // 10.0.0.0/8
		(a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12
		(a === 192 && b === 168) || // 192.168.0.0/16
		(a === 169 && b === 254) // 169.254.0.0/16 (link-local)
	);
}

function parseIpv4FromMappedIPv6(value: string): string | null {
	const dottedIpv4 = value.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
	if (dottedIpv4) {
		return value;
	}

	// URL normalization can rewrite ::ffff:127.0.0.1 to ::ffff:7f00:1.
	const segments = value.split(":");
	if (segments.length !== 2) {
		return null;
	}

	const a = Number.parseInt(segments[0] ?? "", 16);
	const b = Number.parseInt(segments[1] ?? "", 16);
	if (Number.isNaN(a) || Number.isNaN(b)) {
		return null;
	}

	return `${(a >> 8) & 255}.${a & 255}.${(b >> 8) & 255}.${b & 255}`;
}

/**
 * SSRF protection: reject URLs that point to localhost, private networks,
 * or link-local addresses. Only HTTPS URLs are allowed in production.
 */
function validateInstanceUrl(url: string): string | null {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return "Invalid URL";
	}

	// Only allow http(s) schemes
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return "URL must use http or https";
	}

	// Require HTTPS in production
	if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:") {
		return "URL must use HTTPS in production";
	}

	// URL.hostname for IPv6 can be bracketed ("[::1]"), normalize it.
	const hostname = parsed.hostname.toLowerCase().replace(/^\[(.*)\]$/, "$1");

	// Block localhost and loopback
	if (
		hostname === "localhost" ||
		hostname === "127.0.0.1" ||
		hostname === "::1" ||
		hostname === "::" ||
		hostname === "0.0.0.0" ||
		hostname.endsWith(".localhost")
	) {
		return "URL must not point to localhost";
	}

	// Block private/internal IPv4 ranges
	if (isPrivateOrLocalIPv4(hostname)) {
		return "URL must not point to a private network address";
	}

	// Block loopback/link-local/ULA IPv6 and IPv4-mapped private ranges.
	if (isIP(hostname) === 6) {
		if (
			hostname === "::1" ||
			hostname === "::" ||
			hostname.startsWith("fe80:") || // link-local
			hostname.startsWith("fc") || // unique local (fc00::/7)
			hostname.startsWith("fd")
		) {
			return "URL must not point to a private network address";
		}
		if (hostname.startsWith("::ffff:")) {
			const mappedIpv4 = parseIpv4FromMappedIPv6(hostname.slice("::ffff:".length));
			if (
				!mappedIpv4 ||
				mappedIpv4 === "127.0.0.1" ||
				mappedIpv4 === "0.0.0.0" ||
				isPrivateOrLocalIPv4(mappedIpv4)
			) {
				return "URL must not point to a private network address";
			}
		}
	}

	// Block common internal hostnames
	if (
		hostname.endsWith(".internal") ||
		hostname.endsWith(".local") ||
		hostname.endsWith(".svc.cluster.local")
	) {
		return "URL must not point to an internal hostname";
	}

	return null; // valid
}

const instanceUrlSchema = z
	.string()
	.url()
	.optional()
	.describe("Base URL of the PaaS instance; not needed for agent37");

/** The provider and the address to use, or the message for a 400. */
function resolveTarget(
	provider: string,
	instanceUrl: string | undefined,
): { deployer: PaasDeployer; url: string } | { code: string; message: string } {
	const deployer = getDeployer(provider);
	if (deployer?.fixedUrl) return { deployer, url: deployer.fixedUrl };
	const invalid = instanceUrl ? validateInstanceUrl(instanceUrl) : "instanceUrl is required";
	if (invalid) return { code: "INVALID_URL", message: invalid };
	if (!deployer) {
		return {
			code: "INVALID_PROVIDER",
			message: `Unknown provider "${provider}". Available: ${getAvailableDeployers().join(", ")}`,
		};
	}
	return { deployer, url: instanceUrl as string };
}

// ── Test Connection ─────────────────────────────────────────────────────────

const testConnectionPost = createRoute({
	method: "post",
	path: "/test",
	tags: ["Deploy"],
	summary: "Test connection to a PaaS instance",
	request: {
		body: {
			required: true,
			content: {
				"application/json": {
					schema: z.object({
						provider: z.string().describe('PaaS provider ID ("dokploy", "coolify" or "agent37")'),
						instanceUrl: instanceUrlSchema,
						apiKey: z.string().min(1).describe("API key or bearer token"),
					}),
				},
			},
		},
	},
	responses: {
		200: {
			description: "Connection test result",
			content: {
				"application/json": {
					schema: z.object({
						ok: z.boolean(),
						provider: z.string(),
						error: z.string().optional(),
					}),
				},
			},
		},
		400: {
			description: "Invalid provider",
			content: {
				"application/json": {
					schema: z.object({
						error: z.object({ code: z.string(), message: z.string() }),
					}),
				},
			},
		},
	},
});

// biome-ignore lint/suspicious/noExplicitAny: Hono OpenAPI handler typing workaround
route.openapi(testConnectionPost, async (c: any) => {
	const { provider, instanceUrl, apiKey } = c.req.valid("json");

	const resolved = resolveTarget(provider, instanceUrl);
	if ("code" in resolved) return c.json({ error: resolved }, 400);
	const { deployer, url } = resolved;

	const result = await deployer.testConnection({ instanceUrl: url, apiKey });
	return c.json({ ok: result.ok, provider, error: result.error });
});

// ── Plan ────────────────────────────────────────────────────────────────────

const machineFields = {
	projectFiles: z
		.record(z.string(), z.string())
		.optional()
		.describe("agent37: every generated file, keyed by path"),
	size: z
		.string()
		.optional()
		.describe('agent37: VM size, "2x4", "4x8", "4x16" or "4x32" (vCPU x GB)'),
};

const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

const planSchema = z.object({
	createsMachine: z.boolean(),
	machineId: z.string().optional(),
	size: z.object({ cpu: z.number(), memoryGB: z.number(), diskGB: z.number() }),
	monthlyUsd: z.number(),
});

const planPost = createRoute({
	method: "post",
	path: "/plan",
	tags: ["Deploy"],
	summary: "What a deploy would create, and its price",
	description: "For providers that rent a machine (agent37). Creates nothing.",
	request: {
		body: {
			required: true,
			content: {
				"application/json": {
					schema: z.object({
						provider: z.string().describe('Provider ID ("agent37")'),
						apiKey: z.string().min(1).describe("API key"),
						projectName: z.string().min(1),
						composeYaml: z.string().min(1),
						envContent: z.string(),
						...machineFields,
					}),
				},
			},
		},
	},
	responses: {
		200: {
			description: "The plan",
			content: {
				"application/json": {
					schema: planSchema,
				},
			},
		},
		400: {
			description: "The provider has no plan, or refused the request",
			content: { "application/json": { schema: errorSchema } },
		},
	},
});

// biome-ignore lint/suspicious/noExplicitAny: Hono OpenAPI handler typing workaround
route.openapi(planPost, async (c: any) => {
	const { provider, apiKey, ...input } = c.req.valid("json");
	const deployer = getDeployer(provider);
	if (!deployer?.plan || !deployer.fixedUrl) {
		const message = `"${provider}" does not rent machines, so it has no plan`;
		return c.json({ error: { code: "NO_PLAN", message } }, 400);
	}
	try {
		return c.json(
			await deployer.plan({ ...input, target: { instanceUrl: deployer.fixedUrl, apiKey } }),
		);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return c.json({ error: { code: "PLAN_FAILED", message } }, 400);
	}
});

// ── Deploy ──────────────────────────────────────────────────────────────────

const deployPost = createRoute({
	method: "post",
	path: "/",
	tags: ["Deploy"],
	summary: "Deploy a compose stack to a PaaS provider",
	description:
		"Proxies the deployment to a self-hosted PaaS (Dokploy or Coolify) or a hosted VM (Agent37). " +
		"The API server acts as a relay to avoid CORS issues between the web UI and the user's PaaS instance.",
	request: {
		body: {
			required: true,
			content: {
				"application/json": {
					schema: z.object({
						provider: z.string().describe('PaaS provider ID ("dokploy", "coolify" or "agent37")'),
						instanceUrl: instanceUrlSchema,
						apiKey: z.string().min(1).describe("API key or bearer token"),
						projectName: z.string().min(1).describe("Project name"),
						composeYaml: z.string().min(1).describe("Raw docker-compose.yml content"),
						envContent: z.string().describe("Raw .env file content"),
						description: z.string().optional().describe("Optional project description"),
						serverId: z.string().optional().describe("Optional server ID to deploy to"),
						files: z
							.record(z.string(), z.string())
							.optional()
							.describe(
								"Project files the compose mounts (e.g. omnara/gateway.nginx.conf), keyed by path; inlined as compose configs",
							),
						...machineFields,
						acceptCost: z
							.boolean()
							.optional()
							.describe(
								"agent37: the user has seen /deploy/plan and accepts the price of a new VM",
							),
						publicPorts: z
							.array(z.number().int().min(1).max(65535))
							.optional()
							.describe("agent37: ports to open to anyone with the link (default: none)"),
						keepRemoteEnv: z
							.boolean()
							.optional()
							.describe("agent37: on a redeploy, keep the VM's values for variables it has"),
					}),
				},
			},
		},
	},
	responses: {
		200: {
			description: "Deploy result",
			content: {
				"application/json": {
					schema: z.object({
						success: z.boolean(),
						dashboardUrl: z.string().optional(),
						projectId: z.string().optional(),
						composeId: z.string().optional(),
						urls: z
							.array(
								z.object({
									port: z.number(),
									url: z.string(),
									public: z.boolean(),
									expiresAt: z.number().optional(),
								}),
							)
							.optional(),
						plan: planSchema.optional(),
						starting: z.boolean().optional().describe("true: images are still downloading"),
						steps: z.array(
							z.object({
								step: z.string(),
								status: z.enum(["pending", "running", "done", "error"]),
								detail: z.string().optional(),
							}),
						),
						error: z.string().optional(),
					}),
				},
			},
		},
		400: {
			description: "Invalid provider",
			content: {
				"application/json": {
					schema: z.object({
						error: z.object({ code: z.string(), message: z.string() }),
					}),
				},
			},
		},
	},
});

// biome-ignore lint/suspicious/noExplicitAny: Hono OpenAPI handler typing workaround
route.openapi(deployPost, async (c: any) => {
	const {
		provider,
		instanceUrl,
		apiKey,
		projectName,
		composeYaml,
		envContent,
		description,
		serverId,
		files,
		projectFiles,
		size,
		acceptCost,
		publicPorts,
		keepRemoteEnv,
	} = c.req.valid("json");

	const resolved = resolveTarget(provider, instanceUrl);
	if ("code" in resolved) return c.json({ error: resolved }, 400);
	const { deployer, url } = resolved;

	const logger = c.get("logger" as never) as OperationsLogger | undefined;

	const result = await deployer.deploy({
		target: { instanceUrl: url, apiKey },
		projectName,
		composeYaml,
		envContent,
		files,
		description,
		serverId,
		logger,
		projectFiles,
		size,
		acceptCost,
		publicPorts,
		keepRemoteEnv,
		// Pulling images outlasts an HTTP request.
		wait: false,
	});

	return c.json(result);
});

// ── List Providers ──────────────────────────────────────────────────────────

const providersGet = createRoute({
	method: "get",
	path: "/providers",
	tags: ["Deploy"],
	summary: "List available PaaS providers",
	responses: {
		200: {
			description: "Available PaaS providers",
			content: {
				"application/json": {
					schema: z.object({
						providers: z.array(
							z.object({
								id: z.string(),
								name: z.string(),
							}),
						),
					}),
				},
			},
		},
	},
});

// biome-ignore lint/suspicious/noExplicitAny: Hono OpenAPI handler typing workaround
route.openapi(providersGet, async (c: any) => {
	const ids = getAvailableDeployers();
	const providers = ids.map((id) => {
		const deployer = getDeployer(id);
		return { id, name: deployer?.name ?? id };
	});
	return c.json({ providers });
});

// ── List Servers ────────────────────────────────────────────────────────────

const serversPost = createRoute({
	method: "post",
	path: "/servers",
	tags: ["Deploy"],
	summary: "List available servers on a PaaS instance",
	description:
		"Fetches the list of servers managed by the PaaS instance. " +
		"Requires valid credentials. Not all providers support multiple servers.",
	request: {
		body: {
			required: true,
			content: {
				"application/json": {
					schema: z.object({
						provider: z.string().describe('PaaS provider ID ("dokploy", "coolify" or "agent37")'),
						instanceUrl: instanceUrlSchema,
						apiKey: z.string().min(1).describe("API key or bearer token"),
					}),
				},
			},
		},
	},
	responses: {
		200: {
			description: "List of available servers",
			content: {
				"application/json": {
					schema: z.object({
						servers: z.array(
							z.object({
								id: z.string(),
								name: z.string(),
								ip: z.string().optional(),
							}),
						),
					}),
				},
			},
		},
		400: {
			description: "Invalid provider or provider does not support server listing",
			content: {
				"application/json": {
					schema: z.object({
						error: z.object({ code: z.string(), message: z.string() }),
					}),
				},
			},
		},
	},
});

// biome-ignore lint/suspicious/noExplicitAny: Hono OpenAPI handler typing workaround
route.openapi(serversPost, async (c: any) => {
	const { provider, instanceUrl, apiKey } = c.req.valid("json");

	const resolved = resolveTarget(provider, instanceUrl);
	if ("code" in resolved) return c.json({ error: resolved }, 400);
	const { deployer, url } = resolved;

	if (!deployer.listServers) {
		return c.json({ servers: [] });
	}

	const servers = await deployer.listServers({ instanceUrl: url, apiKey });
	return c.json({ servers });
});

export { route as deployRoute };
