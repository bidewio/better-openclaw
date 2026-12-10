# Clawexa integration notes

What changed in `@better-openclaw/core` since 1.0.31 that matters to clawexa,
and how to adopt it. Nothing here changes existing addon output: an addon
request with only registry services produces the same compose and env as
before (the snapshot tests guard this).

## Autonomous agents in addon stacks

`generateAddonStack({ services })` now accepts agent ids next to service ids:

| Id | Agent | Image | Port | Notes |
|---|---|---|---|---|
| `moltis` | Moltis | `ghcr.io/moltis-org/moltis` | 13131 | Web UI, password in `MOLTIS_PASSWORD` |
| `ironclaw` | IronClaw | `nearaidev/ironclaw` | 3000 | Web UI token in `IRONCLAW_REBORN_WEBUI_TOKEN`; uses `NEARAI_API_KEY` |
| `agent-zero` | Agent Zero | `agent0ai/agent-zero` | 80 (host 5080) | Login `admin` / `AUTH_PASSWORD` |
| `pi` | Pi + bettermemory | `ghcr.io/bidewio/pi-agent` | none | Workspace container: `docker compose exec pi pi` |
| `the-harness` | The Harness | `ghcr.io/bidewio/the-harness` | none | Workspace container |
| `octopus` | Octopus OS | `ghcr.io/bidewio/octopus` | none | linux/amd64 only, research preview; first run needs `octopus setup` |

For each agent the result gets:

- a compose service keyed by the agent id, on the external `openclaw-network`,
  with its named volumes declared and a pinned image (never `:latest`);
- env lines with generated secrets, listed in `metadata.generatedSecretKeys`;
- a host port that avoids `reservedPorts` and other assignments, recorded in
  `metadata.portAssignments`, and a proxy route at `/<agent id>` for agents
  that serve HTTP;
- the image in `metadata.prePullImages`.

Provider keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`,
`GEMINI_API_KEY`) are referenced as `${KEY:-}`; set them in the instance env
as you do for OpenClaw.

Agents are never errors: Octopus on arm64 lands in `skippedServices` with
reason `platform_unsupported`, and any failure while adding agents becomes a
warning with the services still returned. `updateAddonStack` keeps agents and
their secrets across updates, because their compose keys are their ids.
`isAddonAgent(id)` tells you whether an id is an agent rather than a service.

`ghcr.io/bidewio/{pi-agent,the-harness,octopus}` are built by
`.github/workflows/publish-agent-images.yml` on merge to main. Don't offer
those three until the tags exist.

## Other additions since 1.0.31

- `addonStackHash(result)`: stable hash of an addon result (secret values
  excluded). Store it per instance to detect drift or skip no-op redeploys.
- Lockfile, provenance, policy (`buildLockfile`, `verifyLockfile`,
  `evaluatePolicy`, ...): optional; not used by addon stacks.
- Omnara: requesting `omnara` adds `omnara/gateway.nginx.conf` to
  `additionalFiles`. Write `additionalFiles` next to the override, as for other
  services.
- Data ports: standalone stacks can close data ports; addon output keeps them
  as they were.

## Adopting

1. Bump `@better-openclaw/core` to the release containing this change.
2. Pass agent ids through `services` in `server/betterOpenclaw.ts` unchanged.
3. Show agents in the service picker with
   `getAllFrameworks().filter((f) => isAddonAgent(f.id))`, with the notes above
   for Octopus and the workspace agents.
