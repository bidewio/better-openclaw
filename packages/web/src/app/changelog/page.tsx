import { Bug, Rocket, Sparkles, Wrench } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
	title: "Changelog | better-openclaw",
	description: "Release notes and updates for better-openclaw.",
};

type ChangeType = "feature" | "improvement" | "fix" | "beta";

interface Change {
	type: ChangeType;
	description: string;
}

interface Release {
	version: string;
	date: string;
	title: string;
	changes: Change[];
}

const RELEASES: Release[] = [
	{
		version: "v1.7.0",
		date: "December 2026",
		title: "Canvas Builder, Kubernetes and Terraform",
		changes: [
			{
				type: "feature",
				description:
					"The builder at /new has a canvas: drag services in, draw connections between them, and see what the stack needs as you go.",
			},
			{
				type: "feature",
				description:
					"A Deploy tab turns your stack into Docker Compose files, a Kubernetes Helm chart or Terraform modules for Hetzner, DigitalOcean and Linode, and lets you download them.",
			},
			{
				type: "feature",
				description:
					"Agent test environments (data-analyst, oncall-database, support-inbox) come with data, tasks and checks, so you can see whether an agent did the job.",
			},
			{
				type: "feature",
				description:
					"New services: a self-hosted OpenTimestamps calendar anchored to Solana, Mailpit for agents that send and read mail, NATS, and Alderson (experimental), which scores traffic and agent activity for signs of attack.",
			},
			{
				type: "improvement",
				description:
					"All 25 presets are booted in CI every night. Langfuse, RAGFlow, Chatwoot, Saleor, Strapi, Firecrawl and Authelia were rebuilt to start on the first try.",
			},
			{
				type: "improvement",
				description:
					"Redis requires a password by default. MinIO, whose images were withdrawn, is replaced by RustFS on the same ports.",
			},
			{
				type: "fix",
				description:
					"sign verify and anchor verify check the folder you name with --dir. They used to check the current one.",
			},
			{
				type: "fix",
				description:
					"Generated connection URLs and shared secrets are real values. Some were random or empty before.",
			},
			{
				type: "fix",
				description:
					"Upgrading an existing stack? Read the 1.2.0 upgrade notes in CHANGELOG.md on GitHub first: Chatwoot, Firecrawl and MinIO data needs to be moved by hand.",
			},
		],
	},
	{
		version: "v1.6.0",
		date: "December 2026",
		title: "Verifiable Stacks and Autonomous Agents",
		changes: [
			{
				type: "feature",
				description:
					"Every stack gets a stack.lock.json that pins its input, its images and a hash of every generated file. A hash-chained provenance ledger records each change, and verify, history and audit export read it back. Ships in @better-openclaw/core and create-better-openclaw 1.1.0.",
			},
			{
				type: "feature",
				description:
					"Organisation policy (policy init / policy check / --policy) blocks a stack before it is written: unpinned or untrusted images, source builds, open host ports, privileged containers, the Docker socket and more.",
			},
			{
				type: "feature",
				description:
					"Trivy scanning with SBOMs, HashiCorp Vault for secrets, cosign signing, and anchoring through OpenTimestamps or Solana.",
			},
			{
				type: "feature",
				description:
					"Rollback to an earlier revision (with or without a volume snapshot), fork a stack with fresh secrets, and snapshot or restore named volumes.",
			},
			{
				type: "feature",
				description:
					"Six autonomous agents join the frameworks: Moltis, IronClaw, Agent Zero, Pi with bettermemory, The Harness and Octopus. That makes 15 in total.",
			},
			{
				type: "feature",
				description:
					"New services: the openuse relay (agents use shared Macs over MCP), AIO Sandbox, Playwright MCP, Google MCP Toolbox for Databases, Sculta for headless 3D, Omnara, TrailBase, Jean and AgentRun. The catalog now has 216 services.",
			},
			{
				type: "feature",
				description:
					"New skill packs: Cloud Sandboxes (ComputeSDK), Business Messaging (OpenBSP), 3D Modeling and Database Agent, plus installable Impeccable, Google Workspace and Google Agent Skills packs. There are now 51 packs.",
			},
			{
				type: "improvement",
				description:
					"Databases, vector stores and search engines bind to 127.0.0.1 by default, and --proxy-only-ports publishes only the reverse proxy. Hardened stacks put memory limits and no-new-privileges on the agent gateway.",
			},
			{
				type: "improvement",
				description:
					"Every published image is pinned to a tag that exists. Native bare-metal PostgreSQL and Qdrant join Redis.",
			},
			{
				type: "fix",
				description:
					"Cloud-init now ships the whole stack, Caddy's root route points at the real gateway, and Mission Control no longer allows unauthenticated access.",
			},
		],
	},
	{
		version: "v1.5.0",
		date: "March 2026",
		title: "Bridge Sidecar",
		changes: [
			{
				type: "feature",
				description:
					"New @better-openclaw/bridge package — lightweight TypeScript (Hono) sidecar deployed alongside the stack for live management via REST API.",
			},
			{
				type: "feature",
				description:
					"Data endpoints: GET /health, /stack/services, /stack/services/:id/logs, /containers/:id/stats, /config/env (redacted), /config/compose.",
			},
			{
				type: "feature",
				description:
					"Command endpoints: POST /commands/restart, /stop, /start, /scale, /pull, /recreate, /prune — full Docker container lifecycle management.",
			},
			{
				type: "feature",
				description:
					"Convex heartbeat sync (30s interval) pushes overall stack status, per-service health, and config hash to Mission Control's fleet dashboard.",
			},
			{
				type: "feature",
				description:
					"Command relay: Mission Control UI can send management commands to the bridge via Convex actions, enabling remote stack management.",
			},
			{
				type: "improvement",
				description:
					"BRIDGE_TOKEN auth with timing-safe comparison on all write endpoints. Dev-mode bypass when no token is set.",
			},
			{
				type: "improvement",
				description:
					"Bridge is now a recommended service in the OpenClaw framework — automatically suggested during stack generation.",
			},
		],
	},
	{
		version: "v1.4.0",
		date: "March 2026",
		title: "Centralized Operations Logger",
		changes: [
			{
				type: "feature",
				description:
					"Unified OperationsLogger module in @better-openclaw/core — structured NDJSON logging for every significant action across CLI, API, and MCP packages.",
			},
			{
				type: "feature",
				description:
					"Three pluggable log sinks: ConsoleSink (human-readable terminal output), FileSink (NDJSON with size-based rotation), and CallbackSink (custom handlers for tests, Sentry, WebSocket streaming).",
			},
			{
				type: "feature",
				description:
					"StepTracker class for multi-step operations (deployments, generation pipelines) with per-step timing, status, and outcome tracking.",
			},
			{
				type: "feature",
				description:
					"timed() helper wraps async operations with automatic start/end/duration/outcome logging — zero overhead on the happy path.",
			},
			{
				type: "improvement",
				description:
					"API middleware creates per-request loggers using X-Request-Id as correlation ID, logging method/path/status/duration for every request.",
			},
			{
				type: "improvement",
				description:
					"CLI, API, and MCP all pass loggers through to core's generate() and deployer.deploy() for full end-to-end tracing.",
			},
			{
				type: "improvement",
				description:
					"Automatic redaction of sensitive context keys (apiKey, password, token, secret, authorization, credentials, private_key) before writing to any sink.",
			},
		],
	},
	{
		version: "v1.3.0",
		date: "March 2026",
		title: "Multi-Agent Framework Support",
		changes: [
			{
				type: "feature",
				description:
					"Choose from 8 agent frameworks as primary orchestrator: OpenClaw, CoPaw, NanoClaw, NanoBot, ZeroClaw, MemU, Claude Code, Codex.",
			},
			{
				type: "feature",
				description:
					"Companion framework support — run multiple agent frameworks side-by-side in hybrid stacks.",
			},
			{
				type: "feature",
				description: "Framework-aware CLI wizard with primary/companion selection steps.",
			},
			{
				type: "feature",
				description:
					"FrameworkSelector component in the web builder for visual framework selection.",
			},
			{
				type: "feature",
				description:
					"MCP generate-stack tool now accepts primaryFramework and companionFrameworks parameters.",
			},
			{
				type: "improvement",
				description:
					"Resolver honors framework-specific mandatory services. Non-OpenClaw frameworks skip Convex/Mission-Control/Tailscale.",
			},
			{
				type: "improvement",
				description:
					"Composer generates framework-specific gateway containers, CLI services, and network names.",
			},
			{
				type: "improvement",
				description:
					"README generator produces framework-aware documentation tailored to the selected primary framework.",
			},
		],
	},
	{
		version: "v1.0.26",
		date: "March 2026",
		title: "OpenSandbox: Secure AI Code Execution",
		changes: [
			{
				type: "feature",
				description:
					"Added OpenSandbox service definition — secure, containerized code execution for AI agents with multi-language support (Python, JS/TS, Java, Go, Bash).",
			},
			{
				type: "feature",
				description:
					"New `code-sandbox` skill with 8 actions: execute_code, execute_shell, upload/download files, sandbox management, and VNC desktop preview via create_desktop and get_preview_url.",
			},
			{
				type: "feature",
				description:
					"Automatic `sandbox.toml` config generation via new `additionalFiles` field in AddonStackResult, supporting gVisor runtime, capability dropping, and PID limits.",
			},
			{
				type: "feature",
				description:
					"Pre-pull image declarations with 3-tier priority system (8 images: server, execd, desktop, chrome, vscode, and code interpreters).",
			},
			{
				type: "improvement",
				description:
					"Port conflict resolution between OpenSandbox and SearXNG (both port 8080) with automatic remapping.",
			},
			{
				type: "improvement",
				description:
					"Extended schema with `additionalFiles` and `prePullImages` metadata fields for richer stack output.",
			},
		],
	},
	{
		version: "v1.2.0",
		date: "March 2026",
		title: "User Accounts & Cloud Persistence",
		changes: [
			{
				type: "feature",
				description:
					"Added Better-Auth integration with support for Email/Password, Magic Links, and Passkey authentication.",
			},
			{
				type: "feature",
				description:
					"Users can now save their generated architecture stacks to their account to revisit or redeploy later.",
			},
			{
				type: "feature",
				description:
					"Implemented 'Favorites' functionality for easy access to heavily used stacks.",
			},
			{
				type: "feature",
				description:
					"Integrated `usesend-js` for branded transactional emails (Welcome, Reset Password, Magic Links).",
			},
			{
				type: "improvement",
				description:
					"Optimized test suites using `better-auth/testUtils` and in-memory database adapters.",
			},
		],
	},
	{
		version: "v1.1.0",
		date: "March 2026",
		title: "Blog Visual Enhancements & Analytics",
		changes: [
			{
				type: "feature",
				description:
					"Expanded the knowledge base to 40 highly detailed, SEO-optimized blog articles.",
			},
			{
				type: "feature",
				description:
					"Automated the injection of 5 unique, animated SVG infographics across the blog to enrich learning (Architecture, Costs, Data Sovereignty, Workflows, Infrastructure).",
			},
			{
				type: "improvement",
				description:
					"Refactored `blogPosts.ts` into individual, maintainable files for easier editing and extension.",
			},
			{
				type: "feature",
				description:
					"Configured Google Analytics site-wide and added robots.txt + sitemap support.",
			},
			{
				type: "fix",
				description: "Resolved several Hono OpenAPI route handler TypeScript mismatches.",
			},
		],
	},
	{
		version: "v1.0.0",
		date: "February 2026",
		title: "The Initial Release",
		changes: [
			{
				type: "feature",
				description:
					"Launched the initial version of better-openclaw with 94 supported services across 21 categories.",
			},
			{
				type: "feature",
				description: "Interactive CLI Wizard to select services and define configuration options.",
			},
			{
				type: "feature",
				description: "Visual Web Builder UI with live rendering of Docker Compose architecture.",
			},
			{ type: "feature", description: "REST API for programmatic generation of stacks." },
			{
				type: "feature",
				description: "Smart dependency resolution (e.g., n8n auto-wires PostgreSQL).",
			},
			{
				type: "feature",
				description: "Direct one-click deployments to Dokploy and Coolify environments.",
			},
		],
	},
];

const TypeIcon = ({ type }: { type: ChangeType }) => {
	switch (type) {
		case "feature":
			return <Sparkles className="h-4 w-4 text-emerald-400" />;
		case "improvement":
			return <Wrench className="h-4 w-4 text-blue-400" />;
		case "fix":
			return <Bug className="h-4 w-4 text-rose-400" />;
		case "beta":
			return <Rocket className="h-4 w-4 text-amber-400" />;
	}
};

const TypeBadge = ({ type }: { type: ChangeType }) => {
	switch (type) {
		case "feature":
			return (
				<span className="inline-flex items-center rounded bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-400 border border-emerald-500/20 uppercase tracking-widest">
					Feature
				</span>
			);
		case "improvement":
			return (
				<span className="inline-flex items-center rounded bg-blue-500/10 px-2 py-0.5 text-xs font-medium text-blue-400 border border-blue-500/20 uppercase tracking-widest">
					Improvement
				</span>
			);
		case "fix":
			return (
				<span className="inline-flex items-center rounded bg-rose-500/10 px-2 py-0.5 text-xs font-medium text-rose-400 border border-rose-500/20 uppercase tracking-widest">
					Fix
				</span>
			);
		case "beta":
			return (
				<span className="inline-flex items-center rounded bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-400 border border-amber-500/20 uppercase tracking-widest">
					Beta
				</span>
			);
	}
};

export default function ChangelogPage() {
	return (
		<main className="relative min-h-screen bg-background text-foreground pt-24 pb-32">
			{/* Subdued Background Blur */}
			<div className="absolute top-0 right-0 w-[600px] h-[600px] bg-[radial-gradient(ellipse_at_center,rgba(255,255,255,0.03)_0%,transparent_70%)] blur-[100px] pointer-events-none" />

			<div className="relative z-10 mx-auto max-w-4xl px-6 lg:px-8">
				<div className="mb-20">
					<h1 className="text-4xl font-extrabold tracking-tight text-foreground sm:text-5xl lg:text-6xl">
						Changelog
					</h1>
					<p className="mt-6 text-xl text-muted-foreground">
						New updates, features, and improvements.
					</p>
				</div>

				<div className="space-y-20">
					{RELEASES.map((release, idx) => (
						<div
							key={release.version}
							className="relative grid md:grid-cols-[1fr_3fr] gap-8 md:gap-12"
						>
							{/* Left Sidebar: Version & Date */}
							<div className="md:sticky md:top-32 h-fit">
								<div className="flex items-center gap-3 mb-2">
									<h2 className="text-2xl font-bold font-mono text-foreground">
										{release.version}
									</h2>
								</div>
								<p className="text-sm text-muted-foreground uppercase tracking-widest font-mono">
									{release.date}
								</p>
							</div>

							{/* Right Content: Changes */}
							<div className="relative">
								{/* Only draw linking border if not the last item (desktop only) */}
								{idx !== RELEASES.length - 1 && (
									<div className="hidden md:block absolute -left-[2.5rem] top-8 bottom-0 w-px bg-border/50" />
								)}

								<h3 className="text-2xl font-semibold text-foreground mb-8">{release.title}</h3>

								<div className="space-y-4">
									{release.changes.map((change) => (
										<div
											key={`${change.type}-${change.description}`}
											className="group flex gap-4 p-4 rounded-xl border border-border/30 bg-[#0a0a0a]/30 hover:bg-secondary/20 hover:border-border/50 transition-colors"
										>
											<div className="mt-1 flex-shrink-0">
												<TypeIcon type={change.type} />
											</div>
											<div className="flex flex-col gap-1.5">
												<div className="flex items-center">
													<TypeBadge type={change.type} />
												</div>
												<p className="text-muted-foreground/90 leading-relaxed text-sm">
													{change.description}
												</p>
											</div>
										</div>
									))}
								</div>
							</div>
						</div>
					))}
				</div>

				<div className="mt-28 border-t border-border/50 pt-16 flex justify-center">
					<p className="text-muted-foreground text-sm font-mono flex items-center gap-2">
						<span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
						Follow releases on{" "}
						<a
							href="https://github.com/bidewio/better-openclaw/releases"
							target="_blank"
							rel="noopener noreferrer"
							className="text-primary hover:underline font-bold tracking-wider"
						>
							GitHub
						</a>
					</p>
				</div>
			</div>
		</main>
	);
}
