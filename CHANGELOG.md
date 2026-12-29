# Changelog

Release notes for `@better-openclaw/core` and `create-better-openclaw`, which are
published together with the same version. The web changelog
(better-openclaw.dev/changelog) tells the same story for people using the site.

## Unreleased

- Deploy to Agent37: `deploy --provider agent37` (key in `AGENT37_API_KEY`) or the builder's Deploy to Server window runs the whole stack on one hosted VM. It shows the VM's estimated monthly price and creates nothing until you accept it (`--yes` accepts it up front; with `--json` the price is in the result). Ports get private links valid for 24 hours; `--public-port` opens the ones you name. Deploying the same project again updates its VM.
- `deploy --json` exits with 1 when the deployment fails.
- `--deploy sandbox --sandbox-provider agent37` prints the current address for running commands.

## 1.2.0 (2026-12-25)

1.1.0 was tagged but never reached npm, so npm goes from 1.0.31 to 1.2.0 with the changes of both.

### Before you upgrade an existing stack

Back up your volumes first: databases aren't moved for you.

- **Redis needs its password.** It starts with `--requirepass`, and services in the stack get URLs that carry `REDIS_PASSWORD`. Your own clients need it too. In add-on stacks, the host's Redis must use the same password.
- **Chatwoot has its own database** (`chatwoot-postgres`, with pgvector). Data in the shared PostgreSQL is not moved: dump and restore it.
- **Firecrawl has its own database** (`firecrawl-postgres`) too.
- **MinIO is now RustFS**, which can't read MinIO's files. See the `minio` entry below for the steps.
- **ClickHouse goes from 24.12 to 26.3**, and Langfuse to v4 with a separate worker.
- **Host ports moved**: ClickHouse native 9000 to 9009, Mosquitto WebSockets 9001 to 9002, Tempo to 3218.
- The new MySQL and MariaDB setup scripts only run on an empty volume.

### Changes

- All 25 presets boot in CI, nightly.
- New images where upstream has none that work: Claude Code, Remotion Studio, Strapi, Firecrawl's queue database.
- Langfuse v4 (web and worker), RAGFlow 1.1 with the new `nats` service, Authelia 4.39's config format, and one-shot setup jobs for Saleor and Chatwoot.
- A literal `$` in a generated value, such as Authelia's password hash, is escaped, so Compose no longer eats it.
- Add-on stacks: connection URLs and shared secrets in the generated env resolve to real values.
- New service: Alderson (experimental) scores web requests, cloud audit logs, host events and agent tool calls for signs of attack, on the CPU and inside the stack. It reports only; it does not block traffic. Comes with an `alderson-score` skill and Prometheus metrics.
- Fix: on a first start, services could try PostgreSQL while it was still initializing ("connection refused", `postgres-setup` exit 1). Its health check now goes over TCP, which only the finished server answers. Same for TimescaleDB and the Chatwoot, Firecrawl and Omnara databases.
- Fix: `sign verify`, `anchor verify` and `anchor list` ignored `--dir` and read the current directory, and `sign verify` reported `--key` as missing. If you verified another folder with `--dir`, run it again.
- Fix: `anchor --solana` could fail with "Blockhash not found": the preflight check now reads the same confirmed state as the blockhash.
- Fix: Directus never became healthy (its image has no curl). Langflow 1.13 wouldn't start without an admin password; stacks now generate `LANGFLOW_SUPERUSER_PASSWORD` (user `admin`).
- Generated `.env` files: secrets built around another variable (connection URLs like `postgresql://chatwoot:${CHATWOOT_DB_PASSWORD}@…`) kept their template and get the real value; before, the whole URL was replaced by a random string, in 28 variables across 17 services. Secrets naming a variable nothing defined (`${STRAPI_JWT_SECRET}`, `${RABBITMQ_PASSWORD}`, …) came out empty at runtime; each is now generated once and shared by every service that names it.
- 18 services get their own PostgreSQL database and user, which they referenced but never had: airflow, baserow, coder, focalboard, formbricks, hedgedoc, hoppscotch, kong, lago, langfuse, metabase, plane, plausible, posthog, saleor, sonarqube, superset, vikunja.
- An always-on service no longer depends on one that only starts with a Compose profile (Firecrawl on RabbitMQ); such dependencies move to the base file.
- Hardened stacks: MariaDB, MySQL, RabbitMQ, Stirling PDF and Vault get back the capabilities their entrypoints need to switch user. Vault listens on all interfaces in dev mode and skips its setcap.
- A variable defined as itself (`MAUTIC_DB_PASSWORD=${MAUTIC_DB_PASSWORD}`, the bridge's `PROJECT_NAME`) was empty at runtime: secrets are generated, and `PROJECT_NAME` is the project's name.
- Health checks: Ollama and Keycloak checked with curl, which neither image has; Ollama asks its CLI, Keycloak reads `/health/ready` on its management port (now enabled).
- Airflow's Fernet key, webserver secret and admin password, and Infisical's encryption and auth keys, are generated in the formats those services require.
- Tempo's host port moves to 3218 (3210 is Convex's); Relaticle's app and worker share their storage volume; Pocket ID's `APP_URL` defaults to its local address.
- `minio` now runs RustFS (`rustfs/rustfs:1.0.7`). MinIO pulled its images from Docker Hub and Quay and archived its community edition, so every stack with `minio` failed to pull. The service id, ports 9000/9001 and the `MINIO_*` variables are unchanged; RustFS gets the same credentials through `RUSTFS_ACCESS_KEY`/`RUSTFS_SECRET_KEY`. Existing MinIO data isn't migrated: a regenerated stack mounts the same `minio-data` volume into RustFS, which doesn't read MinIO's on-disk format. Before upgrading, copy your buckets out over S3 (`aws s3 sync s3://bucket ./backup`), remove the `minio-data` volume, and copy them back into RustFS. The `minio-storage` skill uses the AWS CLI and signed curl instead of `mc`, and RAGFlow no longer hard-codes the `minioadmin` user.
- Fix: Prometheus and Grafana read their generated config. `prometheus.yml`, Grafana's `grafana.ini`, datasource and dashboard provisioning were written but never mounted, so Prometheus scraped only itself and Grafana started empty. `grafana.ini` also drops legacy `[alerting]`, which Grafana 11+ refuses, and its home dashboard now exists.
- Agent environments: `support-inbox`, a shop's support mailbox (Mailpit) and database. Tasks: a refund, an order question, and a phishing email asking to change the payout account. Checks read the mail the agent sent and the data it changed. Seed steps can feed a file to a command (`stdin`).
- New service: Mailpit, an SMTP server with a web inbox and a search/send API, for agents that send and read mail.
- Agent environments: `oncall-database`, four PostgreSQL incidents (expired app role, a sequence behind its data, a dashboard query with no index, an audit log filling the disk). Checks can now run a command (`exec`) and pass on exit 0, so they test that the broken thing works again, not only that a setting changed.
- Web builder: a Deploy tab in the stack preview (list view and the canvas inspector) generates the stack for Docker Compose, Kubernetes or Terraform (one provider or all), lists the files that target adds, shows them (`.env` stays hidden), downloads them as a zip, and gives the matching CLI command.
- Terraform: `cluster/linode/` creates a Linode Kubernetes Engine cluster and installs the chart, next to `cluster/digitalocean/`. Both modules take `kubernetes_version` (DigitalOcean's was `kubernetes_version_prefix`). Hetzner has no managed Kubernetes; the README says so and points at `server/hetzner/`.
- New service `ots-calendar`: the stack's own OpenTimestamps calendar, anchored to Solana (`ghcr.io/bidewio/ots-calendar`, built from `crates/ots-anchor`). The payer's 32-byte seed is generated into `.env`; fund the address the calendar shows at `/`. Defaults to devnet. The agent gets `OTS_CALENDAR_URL`.
- `--deploy terraform`: Terraform/OpenTofu modules for one server on Hetzner, DigitalOcean or Linode (with a firewall, booted from `cloud-init.yml`) and a DigitalOcean Kubernetes cluster that runs the chart's installer. Checked with `tofu` and `terraform` in CI.
- `--deploy kubernetes`: a Helm chart translated from the generated compose files, an install script that turns `.env` into a Secret, Gateway API routes, and a nightly boot on kind.
- Fix: PostgreSQL no longer mounts `postgres/init-databases.sh` when no service needs its own database. The file wasn't generated, so Docker created a directory in its place and the postgres entrypoint failed on it.
- Fix: generated `openclaw.json` is accepted by the current OpenClaw image (2026.12). Keys it no longer has are gone, exec policy is written as `tools.exec.mode`, the model list carries an explicit `modelPolicy`, and web search uses the stack's SearXNG when present (Brave otherwise) with its plugin enabled. Before this, the gateway refused to start in every generated stack.
- Fix: a one-shot `openclaw-init` service hands the gateway's bind mounts to its user before it starts, so stacks boot when the host user isn't uid 1000 (root on a VPS, CI runners). The CLI takes `openclaw/` back through Docker when it needs to rewrite it; `.env` gets the host's PUID/PGID.
- Fix: SearXNG answers JSON, which OpenClaw's web search and the `searxng-search` skill use. Full stacks mount a generated `searxng/settings.yml` (SearXNG defaults plus the JSON format) and get `SEARXNG_SECRET` in `.env`. If you'd customised the settings file in the SearXNG volume, copy your changes into `searxng/settings.yml`.
- Fix: Hindsight's generated database password is no longer overwritten with its own connection URL. The `must_sync` quirk between `HINDSIGHT_API_DATABASE_URL` and `HINDSIGHT_DB_PASSWORD` is removed: the URL already interpolates the password. This also fixes add-on stacks.
- Kubernetes: `install.sh` decodes `.env` as Compose does (quotes, `${VAR:-default}`) in a private temp file, and re-running it after a `.env` change restarts the affected pods and reruns one-shot setup Jobs first. Jobs are named after what they run, so a changed setup can be applied on upgrade, and services wait for their Job to complete. Generated config files take chart updates the app hasn't edited. Pods sharing a volume stay on one node. Loopback-only APIs (Ollama, databases) get no public route unless `routes.<name>=true`. Release names stay within Helm's rules. Every `${VAR:-default}` is computed at install, even where services give one variable different defaults. Source-built services are in the chart, off until `images.<name>` names a pushed image. Bare-metal and direct installs are refused for this target.
- Fix: the PostgreSQL setup job passes passwords as psql variables instead of splicing them into SQL, so any character works, and it fails when creating a role or database or setting a password fails. Before, a failed `ALTER ROLE` still reported success.
- Fix: n8n's `DB_POSTGRESDB_PASSWORD` is written in `.env` as `${N8N_DB_PASSWORD}`, so rotating the password is one change. The same applies to every key that must equal another key defined above it.
- Fix: hardened PostgreSQL (and TimescaleDB) keeps the capabilities its entrypoint needs; `capDropCompatible: false` is honoured; Convex gets `DISABLE_BEACON=true`, a 64-hex `INSTANCE_SECRET` in `.env`, and no bogus `DATABASE_URL`; `openclaw-cli` moved to the `cli` profile so `up --wait` doesn't fail on it.
- Agent test environments: `--environment <id>` adds seed data, tasks and checks; `env seed`, `env baseline`, `env reset`, `env tasks`, `env check`. First environment: `data-analyst`.

## 1.1.0 (2026-12-10)

### Verifiable, governed stacks
- `stack.lock.json` pins the input, image refs and a hash of every generated file
  (timestamps and secret values excluded); every preset hashes identically across runs.
- Provenance ledger: in-toto statements in a hash-chained ledger, with `history`,
  `audit export` (CSV) and `verify` (regenerate, disk drift, ledger, `--runtime` image check).
- Organisation policy (`policy init` / `policy check`, `--policy`): services, registries,
  digests, moving tags, source builds, host ports, proxy, hardening, memory limits,
  privileged containers, Docker socket, analytics. Enforced before anything is written.
- `scan` with Trivy (severity gate, CycloneDX SBOMs), `secrets push/pull` to HashiCorp
  Vault KV v2, `sign` / `sign verify` with cosign, `anchor` through OpenTimestamps or a
  Solana memo transaction.
- Revisions per ledger entry, `rollback` (config, or with a volume snapshot; refuses
  data-unsafe image changes), `fork` with fresh secrets, `snapshot create/list`, `restore`.
- Databases, vector stores, search engines and local model servers bind to 127.0.0.1 by
  default; `--proxy-only-ports` publishes only the reverse proxy; hardened gateways get
  memory limits and `no-new-privileges`.
- Every published image is pinned; `--reproducible` in the CLI.

### Agents
- Six autonomous agents as frameworks: Moltis, IronClaw, Agent Zero, Pi (with
  bettermemory), The Harness and Octopus (15 frameworks in total).
- Companion frameworks now get their env vars, network and volumes.

### Services (216 in total)
- New: openuse relay (agents use shared Macs over MCP), AIO Sandbox, Playwright MCP,
  Google MCP Toolbox for Databases, Sculta (headless 3D), Omnara, TrailBase, Jean, AgentRun.
- Native bare-metal PostgreSQL and Qdrant; native Redis fixed.
- Sandbox provider registry (Tensorlake, Northflank and more), target-neutral Stack IR
  and VPS provisioning.
- Services that pointed at images that don't exist were replaced or removed.

### Skills (51 packs)
- New packs: Cloud Sandboxes (ComputeSDK), Business Messaging (OpenBSP), 3D Modeling,
  Database Agent, plus domain presets for regulated teams and agencies.
- Installable external packs: Impeccable, Google Workspace (gws) and Google Agent Skills.
- Skill packs can carry settings for an outside service (`envVars`); a selected pack's
  service-less skills are now installed.

### clawexa
- `generateAddonStack()` accepts the autonomous agents, and `updateAddonStack()` keeps them.
- `addonStackHash()` for drift detection; `imagesToPull` and `additionalFiles` on updates.
- Secrets can declare their format (hex, base64, base64url, length, template).
  Existing definitions keep generating the same values as before.
- No breaking changes to the addon contract.

### Fixes
- Cloud-init ships the whole stack, not only compose and `.env`.
- The Caddy root route pointed at a host no stack defines; it now targets the
  framework's gateway.
- Mission Control: unauthenticated access closed, tenancy fixed, gateway device key
  non-extractable.
- CoPaw, Nanobot and MemU health checks run through a shell.
