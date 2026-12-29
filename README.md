<p align="center">
  <h1 align="center">better-openclaw</h1>
  <p align="center">
    <strong>Build your AI agent superstack in seconds.</strong><br/>
    216 services. 15 agent frameworks. 51 skill packs. 25 presets. One command.
  </p>
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> &bull;
  <a href="#features">Features</a> &bull;
  <a href="#deployment">Deployment</a> &bull;
  <a href="#service-catalog">Services</a> &bull;
  <a href="#skill-packs">Skill Packs</a> &bull;
  <a href="#presets">Presets</a> &bull;
  <a href="#rest-api">API</a> &bull;
  <a href="#architecture">Architecture</a> &bull;
  <a href="#development">Development</a>
</p>

<p align="center">
  <img alt="License" src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" />
  <img alt="Node" src="https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg" />
  <img alt="pnpm" src="https://img.shields.io/badge/pnpm-10.30.3-orange.svg" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.7-blue.svg" />
</p>

---

**better-openclaw** is a CLI tool, REST API, and web UI for scaffolding production-ready AI agent stacks with Docker Compose. Choose from **15 agent frameworks** (OpenClaw, CoPaw, NanoClaw, NanoBot, ZeroClaw, MemU, Claude Code, Codex, Hermes, Moltis, IronClaw, Agent Zero, Pi, The Harness, Octopus), pick your services, choose skill packs, and get a fully wired `docker-compose.yml`, `.env`, reverse proxy configs, monitoring dashboards, and agent skill files -- all in one command.

## Quick Start

```bash
npx create-better-openclaw@latest
```

Follow the interactive wizard to select services, skill packs, and configuration options. Your complete stack will be generated in seconds.

### Don't want to run it yourself?

better-openclaw is free and AGPL-3.0, and always will be. But if you'd rather not operate
the stack, we'll deploy and run it for you on a dedicated VPS.

Self-serve signup isn't open yet — during early access instances are set up by hand.
Email **bachir@bidew.io** with what you're trying to run and what you're doing today
instead, and you'll get an honest answer about whether it's a fit.

Or run non-interactively:

```bash
# Use a preset
npx create-better-openclaw --preset researcher --yes

# Cherry-pick services
npx create-better-openclaw --services postgresql,redis,n8n,grafana --proxy caddy --domain example.com --yes

# Use a different agent framework
npx create-better-openclaw --preset researcher --primary-framework zeroclaw --yes

# Run multiple frameworks side-by-side
npx create-better-openclaw --services postgresql,redis --primary-framework memu --companion-frameworks copaw,nanoclaw --yes

# Preview without writing files
npx create-better-openclaw --preset devops --dry-run

# JSON output for CI/CD pipelines
npx create-better-openclaw --preset minimal --yes --json
```

### CLI Commands

```bash
npx create-better-openclaw generate [dir]       # Generate a stack (default command)
npx create-better-openclaw services list        # List all 202 available services
npx create-better-openclaw presets list         # List all preset stacks
npx create-better-openclaw presets info <id>    # Show preset details
npx create-better-openclaw validate <dir>      # Validate an existing stack
npx create-better-openclaw init                 # Initialize in current directory
npx create-better-openclaw add <service-id>    # Add a service to existing stack
npx create-better-openclaw remove <service-id> # Remove a service from existing stack
npx create-better-openclaw deploy               # Deploy stack to Dokploy, Coolify or Agent37 (interactive)
npx create-better-openclaw deploy --provider dokploy --url https://... --api-key ...  # Non-interactive
npx create-better-openclaw completion <shell>  # Generate shell completions (bash/zsh/fish)
```

### Advanced CLI Options

```bash
# Custom proxy ports (auto-detects conflicts)
npx create-better-openclaw --proxy caddy --proxy-http-port 8080 --proxy-https-port 8443

# Select AI providers (comma-separated)
npx create-better-openclaw --ai-providers openai,anthropic,google --yes

# Combine options
npx create-better-openclaw \
  --services postgresql,redis,n8n \
  --proxy caddy --proxy-http-port 8080 \
  --ai-providers openai,anthropic \
  --domain example.com \
  --yes
```

## Features

- **15 agent frameworks** -- choose OpenClaw, CoPaw, NanoClaw, NanoBot, ZeroClaw, MemU, Claude Code, Codex, Hermes, Moltis, IronClaw or Agent Zero as your primary orchestrator, with optional companions (including Pi with bettermemory, The Harness and Octopus) for hybrid stacks
- **Interactive CLI wizard** -- guided service selection with dependency resolution
- **Non-interactive mode** -- scriptable with presets and flags for CI/CD pipelines
- **Automatic port conflict detection** -- scans your system for port conflicts and auto-reassigns services to available ports (interactive and non-interactive modes)
- **REST API** -- generate stacks programmatically via HTTP endpoints
- **Web UI** -- visual stack builder with live preview and one-click download
- **Smart dependency resolution** -- automatically adds required services (e.g., n8n adds PostgreSQL)
- **Preset stacks** -- pre-configured templates for common use cases
- **Skill packs** -- bundles of agent skills wired to their backing services
- **Reverse proxy configs** -- auto-generated Caddy or Traefik configuration with label generation and custom port support
- **Auto-generated OpenAPI spec** -- live Swagger UI at `/api/v1/docs`
- **Distributed rate limiting** -- optional Redis-backed rate limiter for production
- **Config migrations** -- forward-compatible configuration versioning
- **Monitoring dashboards** -- Grafana + Prometheus pre-wired with service exporters
- **Environment files** -- secure `.env` generation with random secrets
- **One-click deploy** -- deploy generated stacks to self-hosted Dokploy or Coolify, or to an [Agent37](https://www.agent37.com/docs/agents-api/vm-instances) VM (paid; the price is shown first), from the web UI or CLI
- **Centralized operations logging** -- structured NDJSON logs across all packages (CLI, API, MCP) with correlation IDs, step tracking, duration measurement, and automatic sensitive data redaction
- **Bridge sidecar** -- REST API for live stack management (service status, logs, restart/stop/scale commands) with Convex heartbeat sync to Mission Control
- **Validation engine** -- port conflicts, resource limits, and configuration checks
- **Multi-platform support** -- linux/amd64 and linux/arm64
- **Bare-metal deployment** -- hybrid native + Docker: run supported services natively on the host and use Docker only for the rest (see [Deployment](#deployment))

## Deployment

You can generate stacks for **Docker** (default) or **bare-metal**:

- **Docker** — All services run in containers. Use `docker compose up` to start everything.
- **Bare-metal** — A **native + Docker hybrid**: services that have a **native recipe** (install/run on the host) run natively; the rest run in Docker. The generator outputs:
  - One **docker-compose** for Docker-only services plus the OpenClaw gateway.
  - **Native install/run scripts** (e.g. `native/install-linux.sh`) for services that support native install on the chosen platform.
  - A **top-level installer** (`install.sh` or `install.ps1`) that installs and starts native services first, then runs `docker compose up` for the rest.

Only services with a native recipe run on the host; others remain in Docker. Currently **Redis**, **PostgreSQL** (with the per-service databases) and **Qdrant** (pinned release binary) have native Linux recipes (apt/dnf + systemd). Native services listen on localhost and the Docker bridge address only, and containers reach them through `host.docker.internal`. The installer is idempotent; re-running it keeps existing data.

### Deploy targets

`--deploy <target>` controls what is generated on top of the stack:

| Target | Output |
|---|---|
| `local` (default) | Docker Compose stack only |
| `cloud-init` | `cloud-init.yml` for any provider that accepts user data |
| `vps` | `cloud-init.yml` plus `scripts/deploy/{hetzner,digitalocean,linode,ssh}.sh`, sized from the stack's memory estimate. `ssh.sh user@host` deploys to any existing machine. Narrow with `--vps-provider`. |
| `sandbox` | Launchers for 11 sandbox platforms. **Agent image**: E2B, Novita, Daytona, Modal, Vercel Sandbox, Koyeb, Beam, Tensorlake, Northflank (companion services run elsewhere). **Whole stack in a VM**: boat. **Managed harness**: Agent37 (native OpenClaw, Hermes, Claude Code and Codex templates). Narrow with `--sandbox-provider`. |
| `kubernetes` | A Helm chart in `kubernetes/<project>/` translated from the compose files, plus `kubernetes/install.sh`, which turns `.env` into a Secret and runs `helm upgrade --install`. Gateway API routes when the stack has a domain. Reverse proxies and services that need the Docker socket are left out; services built from source are in the chart but off until `images.<name>` names a pushed image. `kubernetes/README.md` lists both. |
| `terraform` | Terraform/OpenTofu modules in `terraform/`: one server on Hetzner, DigitalOcean or Linode with a firewall, booted from `cloud-init.yml`, and a DigitalOcean Kubernetes cluster that runs the Helm chart's installer. Tokens come from the providers' environment variables; `.env` stays out of Terraform's state. `--vps-provider` picks one provider. |
| `nemoclaw` | NVIDIA hardened sandbox setup |

`vps` and `sandbox` also write `stack.ir.json`, the target-neutral description of the stack (agent, services, ports, env, health checks) that these targets are built from.

### Agent test environments

`--environment <id>` adds a world to test an agent in: seed data, tasks written as you'd give them to the agent, and checks that score the result. `env list` shows what's available: `data-analyst` is an online shop's PostgreSQL database with three analysis tasks, `oncall-database` puts the agent on call for four PostgreSQL incidents, scored by whether each broken thing works again, and `support-inbox` gives it a shop's support mailbox and database, phishing email included.

```bash
npx create-better-openclaw my-env --services postgresql --environment data-analyst
cd my-env && docker compose up -d --wait
npx create-better-openclaw env seed       # load the seed data
npx create-better-openclaw env baseline   # save the starting state
npx create-better-openclaw env tasks      # what to ask the agent
npx create-better-openclaw env check      # score every task (exit 1 unless all pass)
npx create-better-openclaw env reset      # back to the baseline for the next run
```

The baseline is an uncompressed copy of every volume (and of writable bind-mounted directories such as the agent's workspace), so a reset is a local copy rather than an archive restore.

### Reproducible stacks

The same command and options produce the same `docker-compose.yml` on any machine, with two exceptions to know about:

- **Host ports.** For a local stack, ports already in use on the generating machine are moved to free ones by default, so the stack starts here. Pass `--reproducible` to keep every defined port; busy ones are reported instead. Stacks for `--deploy vps`, `sandbox`, `kubernetes` or `terraform` never look at local ports.
- **Secrets.** `.env` gets fresh secrets for every stack, so no two deployments share credentials.

### Network exposure

- Databases, vector stores, search engines and unauthenticated model APIs (Ollama, LocalAI) publish their ports on `127.0.0.1` only. Docker's published ports bypass host firewalls such as ufw, so these would otherwise be open to the internet on a VPS. Set `<SERVICE>_BIND_ADDRESS=0.0.0.0` in `.env` to open one up, or generate with `loopbackDataPorts: false`.
- `--proxy-only-ports` (with `--proxy` and `--domain`) publishes only the reverse proxy's ports. Web services, agent gateways and agent UIs are reached through it on their own subdomains; data services (PostgreSQL, Redis and the like) stay reachable on the Docker network only, so reach them from the host another way (an SSH tunnel or `docker compose exec`).
- When hardened, agent gateways get a memory limit (`AGENT_GATEWAY_MEMORY_LIMIT`, default `4g`).

### Lockfile, verification and audit trail

Every stack you generate gets a `stack.lock.json` and a provenance ledger in `.boc/ledger.jsonl`.

- **`stack.lock.json`** records the exact input, each service's image, and a hash of every generated file. Timestamps and secret values are left out, so the same input always gives the same `stackHash`. Secrets are never written to it.
- **`.boc/ledger.jsonl`** gets one entry per `generate`, `add` or `remove`: who ran it, on which host, when, and the stack hash before and after. Each entry is an [in-toto](https://in-toto.io) statement and includes the hash of the one before it, so an edited, reordered or removed entry is detected. Removing the newest entries is the exception: the chain stays valid, and per-entry signatures don't catch it either. Keep the expected ledger head somewhere else (an anchor, or a copy you control) and compare against it if you need to catch that.

```bash
npx create-better-openclaw verify --dir my-stack            # regenerate from the lockfile, compare files on disk, check the ledger
npx create-better-openclaw verify --dir my-stack --runtime  # also check running containers use the locked images
npx create-better-openclaw history --dir my-stack           # list recorded changes
npx create-better-openclaw audit export --dir my-stack --format csv -o audit.csv
```

`add` and `remove` now read the lockfile and keep the secrets already in `.env`, instead of regenerating them.

**Support tiers.** Services used by a preset are *core*: the [Preset boot](.github/workflows/preset-boot.yml) workflow boots each preset nightly and runs `verify --runtime`. Every other service is *community*: image-pinned and schema-checked, not booted end to end. `services list` shows the tier.

### Enterprise controls

**Policy.** `policy init` writes a strict starting policy to `.boc/policy.yml`. Pass `--policy <file>` (or set `BOC_POLICY`) to enforce an organisation-wide one; it is copied into the project so later changes keep enforcing it. The policy is checked on every generate, `add`, `remove`, `fork` and `rollback`, and a violation writes nothing. It covers allowed and denied services, core-tier only, image registries, digests and moving tags, source builds, host ports, required proxy, hardening, memory limits, privileged containers, Docker socket mounts and analytics. `policy check` re-checks an existing stack.

**Vulnerabilities and SBOMs.** `scan` runs [Trivy](https://trivy.dev) on every locked image (the CLI if installed, otherwise a pinned container) and fails above the policy's `maxSeverity` or `--fail-on`. `--sbom` writes a CycloneDX SBOM per image to `.boc/sbom/`.

**Secrets in Vault.** `secrets push --scrub` stores the stack's secret values in HashiCorp Vault (KV v2, `VAULT_ADDR` and `VAULT_TOKEN`) and blanks them in `.env`; `secrets pull` fills them back before `docker compose up`.

**Signatures.** `sign` signs each new ledger entry with [cosign](https://docs.sigstore.dev): keyless by default (recorded in the public Rekor log) or with `--key` (a key file or KMS URI). `sign verify` checks them.

**Public timestamps.** `anchor` timestamps the newest ledger entry on Bitcoin through [OpenTimestamps](https://opentimestamps.org): free, no wallet, and the proof completes within hours (`ots upgrade` then `ots verify`). Because every entry contains the previous entry's hash, one anchor covers the whole history before it.
`anchor --solana` writes the entry hash into a Solana memo transaction instead: final in seconds, paid with the base fee (5,000 lamports) from a Solana CLI keypair (`--keypair`, default `~/.config/solana/id.json`). It defaults to devnet; pass `--cluster mainnet-beta` for a permanent public record. `anchor verify` checks every Solana anchor against the chain and the ledger.

**Revisions, rollback and forks.** Every recorded change keeps its files in `.boc/revisions/`.

```bash
npx create-better-openclaw snapshot create --dir my-stack --id before-upgrade  # archive every volume
npx create-better-openclaw rollback --dir my-stack --to 3                      # config only
npx create-better-openclaw rollback --dir my-stack --to 3 --with-data before-upgrade --up
npx create-better-openclaw fork my-stack my-stack-staging                      # fresh secrets, own volumes
```

A config-only rollback is refused when a service that stores data would run a different image, because databases migrate forward only; restore a snapshot with `--with-data`, or pass `--force`. The nightly preset-boot workflow runs snapshot, rollback with data and fork against a live stack.

## Service Catalog

216 services across 37 categories, ready to compose. The table below is a selection;
run `npx create-better-openclaw services list` for the full catalog:

| Category | Services |
|---|---|
| **AI Coding Agents** | Claude Code, Codex, Gemini CLI, Kimi, OpenCode |
| **AI Platforms & Chat UIs** | AnythingLLM, Dify, Flowise, LibreChat, LiteLLM, Open WebUI |
| **AI / Local Models** | ComfyUI, Ollama, Stable Diffusion, Whisper |
| **Automation & Workflows** | Cal.com, Home Assistant, n8n, Temporal, xyOps |
| **Database & Caching** | Convex, Neo4j, PostgreSQL, Redis, Supabase, Valkey |
| **Vector Databases** | ChromaDB, Milvus, Qdrant, Weaviate |
| **Media & Video** | FFmpeg, Immich, Jellyfin, Motion Canvas, Remotion |
| **Social Media** | Ghost, Mixpost, Postiz |
| **Analytics** | Matomo, OpenPanel, Umami |
| **Knowledge & Documents** | AppFlowy, DocsGPT, NocoDB, Outline, Paperless-ngx |
| **Object Storage** | MinIO, Nextcloud |
| **Developer Tools** | Beszel, Bridge, Code Server, Convex Dashboard, Coolify, Dokploy, Dozzle, Gitea, Headscale, Jenkins, Mission Control, Portainer, Tailscale, Watchtower |
| **Reverse Proxy** | Caddy, Traefik |
| **Monitoring** | Grafana, Loki, Prometheus, SigNoz, Uptime Kuma |
| **Browser Automation** | Browserless, LightPanda, Playwright Server, Scrapling, Steel Browser |
| **Search** | Meilisearch, SearXNG |
| **Communication** | Gotify, La Suite Meet (frontend/backend/agents), LiveKit, Matrix Synapse, Mattermost, ntfy, Rocket.Chat, UseSend |
| **Streaming** | Stream Gateway |
| **Security** | Authentik, CrowdSec, HexStrike, PentAGI, PentestAgent, SolidityGuard, Vaultwarden |
| **Desktop** | Desktop Environment (KasmVNC) |

Every service definition includes a pinned Docker image tag, ports, volumes, health checks, environment variables, resource limits, and dependency declarations.

## Skill Packs

Skill packs bundle agent skills with their required infrastructure. 47 packs are
available; these are the most used:

| Pack | Description | Services |
|---|---|---|
| **Video Creator** | Create and process videos programmatically | FFmpeg, Remotion, MinIO |
| **Research Agent** | Web research with vector memory and scraping | Qdrant, SearXNG, Browserless |
| **Social Media** | Content processing with caching and storage | FFmpeg, Redis, MinIO |
| **DevOps** | Monitoring, automation, and alerting | n8n, Redis, Uptime Kuma, Grafana, Prometheus |
| **Knowledge Base** | Document indexing with vector + full-text search | Qdrant, PostgreSQL, Meilisearch |
| **Local AI** | Local LLM inference and speech-to-text | Ollama, Whisper |
| **Content Creator** | AI-powered image and video generation | FFmpeg, Remotion, MinIO, Stable Diffusion |
| **AI Playground** | Multi-model AI experimentation | Ollama, Open WebUI, Qdrant, LiteLLM |
| **Coding Team** | AI coding agents with shared state | Claude Code, Codex, Redis, PostgreSQL |
| **Knowledge Hub** | Wiki and document search | Outline, Qdrant, Meilisearch, PostgreSQL |
| **Short-Form Video Studio** | Long video → captioned vertical clips, voiceovers, scheduling | FFmpeg, Whisper, Postiz |
| **Growth Marketing** | Competitor and trend research, email sequences, reporting | SearXNG, Browserless, Listmonk, Plausible |

### Agent skills

Every generated stack installs the catalog skills (`skills/`) whose services it includes, so the
agent knows how to use each service. Skills with no service dependency (SEO audit, AI search
visibility, launch plans, ad creative, CRO review, skill audit, GitHub, and more) are in the catalog
for manual use.

Stacks also get `openclaw/workspace/skills/install-external.sh`, which installs curated upstream
skill packs at pinned commits, with their licenses:

| Pack | Sources |
|---|---|
| `video` | HeyGen HyperFrames (Apache-2.0), Remotion skills (Remotion License) |
| `marketing` | coreyhaines31/marketingskills (MIT) |
| `research` | last30days (MIT) |
| `documents` | Anthropic skills: docx, pdf, pptx, xlsx, MCP builder, webapp testing (Apache-2.0) |
| `engineering` | obra/superpowers, addyosmani/agent-skills (MIT) |

```bash
./openclaw/workspace/skills/install-external.sh list
./openclaw/workspace/skills/install-external.sh video marketing
```

Edit `skills/` and run `pnpm skills:sync` to update the copy compiled into `@better-openclaw/core`.

## Presets

Pre-configured stack templates for quick starts. 25 presets are available; these are
the most used:

| Preset | Services | Memory |
|---|---|---|
| **Minimal** | Redis | ~1 GB |
| **Creator** | FFmpeg, Remotion, MinIO, Redis | ~2 GB |
| **Researcher** | Qdrant, SearXNG, Browserless, Redis | ~2.5 GB |
| **DevOps** | n8n, PostgreSQL, Redis, Uptime Kuma, Grafana, Prometheus | ~3 GB |
| **Content Creator** | FFmpeg, Remotion, MinIO, Redis, Stable Diffusion | ~4 GB |
| **AI Playground** | Ollama, Open WebUI, Qdrant, LiteLLM, Redis | ~6 GB |
| **Coding Team** | Claude Code, Codex, Redis, PostgreSQL | ~3 GB |
| **La Suite Meet** | Meet frontend/backend/agents, Redis, PostgreSQL, LiveKit | ~4 GB |
| **Full Stack** | All core services + all skill packs | ~8 GB |

Four presets target two domains where self-hosting is required, not just preferred:

| Preset | For | Services | Memory |
|---|---|---|---|
| **Private Knowledge Agent** | Regulated teams | Ollama, Open WebUI, Qdrant, PostgreSQL, Redis, Caddy | ~8 GB |
| **Compliance Baseline** | Regulated teams | Keycloak, Vault, PostgreSQL, Redis, Loki, Grafana, Prometheus, Caddy | ~4 GB |
| **Client Agent** | Agencies and MSPs (fork one per client) | PostgreSQL, Redis, Qdrant, n8n, Uptime Kuma, Caddy | ~3 GB |
| **Agent Ops** | Agencies and MSPs | AgentRun, Grafana, Prometheus, Caddy | ~4 GB |

**Omnara** (`omnara`) runs the open-source managed agent platform from its published release images. Selecting it brings in its own PostgreSQL 18, Valkey and RustFS, one-shot bucket and migration jobs the app waits on, and the API, worker, maintenance and web console behind a gateway on port 8000. Sign-up links appear in the `omnara-api` log until you set `OMNARA_EMAIL_DRIVER` to `smtp` or `sendgrid` and `OMNARA_ALLOW_INSECURE_DEV_DEFAULTS=0`.

## Agent Frameworks

Choose your primary agent orchestrator and optionally add companion frameworks for hybrid stacks:

| Framework | ID | Description |
|---|---|---|
| **OpenClaw** | `openclaw` | Full-featured agent framework with gateway, mission control, and Tailscale networking (default) |
| **CoPaw** | `copaw` | Cooperative multi-agent framework with shared memory |
| **NanoClaw** | `nanoclaw` | Lightweight single-agent runtime for resource-constrained environments |
| **NanoBot** | `nanobot` | Minimal bot framework with plugin architecture |
| **ZeroClaw** | `zeroclaw` | Zero-config agent framework with convention-over-configuration |
| **MemU** | `memu` | Memory-first agent framework with persistent context and PostgreSQL backing |
| **Claude Code** | `claude-code` | Anthropic's CLI agent for software engineering tasks |
| **Codex** | `codex` | OpenAI's CLI agent for code generation and editing |
| **Hermes Agent** | `hermes` | Nous Research's self-improving agent with a learning loop, skills, and multi-platform messaging |

Non-OpenClaw frameworks skip Convex, Mission Control, and Tailscale. Each framework generates its own gateway container, CLI services, and network configuration.

## REST API

The API runs on port 3456 with auto-generated OpenAPI docs at `/api/v1/docs`.

```bash
# List all services
curl http://localhost:3456/api/v1/services

# Get a specific service
curl http://localhost:3456/api/v1/services/postgresql

# Filter services by category
curl http://localhost:3456/api/v1/services?category=database

# List presets
curl http://localhost:3456/api/v1/presets

# Get preset with resolved service details
curl http://localhost:3456/api/v1/presets/devops

# Generate a stack
curl -X POST http://localhost:3456/api/v1/generate \
  -H "Content-Type: application/json" \
  -d '{"services": ["postgresql", "redis", "n8n"], "proxy": "caddy"}'

# Generate with a specific agent framework
curl -X POST http://localhost:3456/api/v1/generate \
  -H "Content-Type: application/json" \
  -d '{"services": ["postgresql", "redis"], "primaryFramework": "zeroclaw", "companionFrameworks": ["copaw"]}'
```

API key authentication is supported via the `X-API-Key` header. Configure allowed keys with the `API_KEYS` environment variable (comma-separated).

## Architecture

Main workspace packages and repo tooling:

```
better-openclaw/
├── packages/
│   ├── core/             # Schemas, service registry, resolver, composer, validators
│   ├── cli/              # Interactive wizard + non-interactive CLI (Commander + Clack)
│   ├── api/              # REST API (Hono + Zod OpenAPI)
│   ├── web/              # Web UI (Next.js 16 + Tailwind CSS 4)
│   ├── db/               # Shared Drizzle schema and database client
│   ├── mcp/              # MCP server for agent integrations
│   └── mission-control/  # Vite + Convex operations dashboard
├── turbo.json            # Turborepo task pipeline
├── biome.json            # Linting and formatting (Biome)
└── vitest.config.ts      # Shared Vitest defaults for non-UI packages
```

### Package Dependency Graph

- `core` powers the CLI, API, web app, and MCP server.
- `db` is shared by the API/auth layer for persisted user data.
- `mission-control` is a separate Vite + Convex app within the same workspace.

### Key Technologies

- **Runtime**: Node.js >= 22
- **Language**: TypeScript 5.7
- **Monorepo**: pnpm workspaces + Turborepo
- **API**: Hono with Zod OpenAPI
- **Web**: Next.js 16 with React 19, Tailwind CSS 4, Framer Motion
- **CLI**: Commander + @clack/prompts
- **Validation**: Zod schemas throughout
- **Testing**: Vitest
- **Linting**: Biome
- **Build**: tsdown (ESM + CJS dual-format output)

## Development

### Prerequisites

- Node.js >= 22
- pnpm 10.30.3

### Setup

```bash
# Clone the repository
git clone https://github.com/bidewio/better-openclaw.git
cd better-openclaw

# Install dependencies
pnpm install

# Start the main local apps in development mode
pnpm dev
```

This starts:
- **API** at `http://localhost:3456` (with hot reload via tsx)
- **Web** at `http://localhost:3654` (with Next.js fast refresh)
- **Mission Control** at `http://localhost:3660` (with Vite + Convex dev tooling)

Run `pnpm dev:mcp` to start the MCP server separately. `packages/db` is a shared library package and exposes `db:*` scripts for schema and migration work rather than a long-running dev server.

### Commands

| Command | Description |
|---|---|
| `pnpm dev` | Start the main local apps in dev mode |
| `pnpm dev:mcp` | Start the MCP server in dev mode |
| `pnpm dev:all` | Start the main apps plus the MCP server |
| `pnpm build` | Build all packages |
| `pnpm test` | Run all tests |
| `pnpm lint` | Lint all packages |
| `pnpm typecheck` | Type-check all packages |
| `pnpm format` | Format all files with Biome |
| `pnpm clean` | Remove all build artifacts |

### Docker

Build and run the full stack with Docker:

```bash
docker compose up --build
```

This exposes:
- **Web UI** at `http://localhost:3000`
- **API** at `http://localhost:3456`

## Contributing

Contributions are welcome! Please see the [Contributing Guide](CONTRIBUTING.md) for details on:

- Adding new service definitions
- Creating skill packs
- Building preset stacks
- Writing tests
- Code style and conventions

## License

[AGPL-3.0](LICENSE)

---

<p align="center">
  Made with care by <a href="https://bidew.io">bachir@bidew.io</a>
</p>
