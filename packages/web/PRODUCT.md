# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary: individual developers and self-hosters who already run an AI agent (OpenClaw, Hermes Agent, Claude Code, Codex and similar) and want the stack around it (databases, vector stores, search, browsers, proxy, monitoring) to be repeatable instead of hand-assembled. Secondary: teams and agencies that deploy the same kind of agent stack many times, for themselves or for clients.

## Product Purpose

better-openclaw generates a complete, wired agent stack from a short description: a Docker Compose file, an environment file with generated secrets, reverse proxy and monitoring config, and skill files for the agent. Hosting tools already get an agent running with little configuration, but adding services, wiring and securing them still costs tokens and attention, and the result is rarely the same twice. Success is a visitor who believes they can describe a stack once and rebuild the identical configuration on any machine, then tries it.

## Positioning

Repeatable, secure, checked stacks rather than one-off setups. The same inputs produce the same configuration (verified: two runs of the researcher preset produce byte-identical docker-compose.yml; only timestamps and freshly generated secrets differ). Every service comes from a versioned, validated definition; selections are checked for dependencies, conflicts and port clashes; containers are hardened by default; output is covered by snapshot tests.

## Operating Context

Used from four surfaces over one core library: the web stack builder (/new), the CLI (`npx create-better-openclaw`), a REST API, and an MCP server so agents can build stacks themselves. Targets: local Docker, VPS (Hetzner, DigitalOcean, Linode, any SSH host), cloud sandboxes (11 providers), and hybrid bare metal (Redis, PostgreSQL, Qdrant native). Clawexa is a separate commercial hosted offer built on the same core.

## Capabilities and Constraints

- Counts come from the registries at build time (currently 202 services, 21 presets, 47 skill packs, 9 agent frameworks); never hardcode them in prose.
- Every published image is pinned (a version tag, or tag@sha256 where the publisher ships no versions); a test fails on new floating tags. Nine services reference images that do not exist publicly and are tracked in image-pins.test.ts.
- The CLI moves host ports that are busy on the generating machine unless `--reproducible` is passed; remote targets never look at local ports.
- Secrets are generated per stack; no two deployments share credentials.
- Open source, AGPL-3.0.
- Landing page actions: open the stack builder and run the CLI, weighted equally (user decision).

## Evidence on Hand

- Live GitHub star count from bidewio/better-openclaw.
- The product itself: real CLI output, real generated files, the builder at /new.
- No testimonials, customer logos, benchmarks or press. Do not fabricate any.

## Product Principles

1. Show the mechanism, not adjectives: real commands, real output, real files.
2. Repeatability is the promise; every claim on the page must survive a second run.
3. Developers first, teams second.
4. Honest about limits (secrets differ per stack; images not all pinned yet).
