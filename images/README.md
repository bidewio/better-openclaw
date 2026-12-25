# Agent images

Images for agents that publish no official container image. Each builds one
pinned upstream release; `.github/workflows/publish-agent-images.yml` pushes
them to `ghcr.io/bidewio/<name>:<upstream version>`. Clawexa deploys these
tags, so cloud-init never builds anything.

| Image | Upstream | Version |
|---|---|---|
| `pi-agent` | [earendil-works/pi](https://github.com/earendil-works/pi) + [bettermemory](https://github.com/better-memory/bettermemory) Pi extension | 1.9.0 |
| `the-harness` | [EvolvingLMMs-Lab/the-harness](https://github.com/EvolvingLMMs-Lab/the-harness) | 0.90.0 |
| `openuse-relay` | [mylesndavid/openuse](https://github.com/mylesndavid/openuse) relay server (MIT) | 0.1.0 |
| `sculta-server` | [wrong-nebula/sculta](https://github.com/wrong-nebula/sculta) HTTP server (GPL-3.0) | 0.4.6 |
| `octopus` | [miuuyy/Octopus-SI-OS](https://github.com/miuuyy/Octopus-SI-OS) headless Linux runtime (amd64 only) | 0.1.1 |
| `claude-code` | [@anthropic-ai/claude-code](https://www.npmjs.com/package/@anthropic-ai/claude-code) CLI, pinned with npm as Anthropic's docs describe; auto-update off | 2.1.353 |
| `firecrawl-nuq-postgres` | Firecrawl's queue database: PostgreSQL 17 + pg_cron + NuQ schema, from [firecrawl](https://github.com/firecrawl/firecrawl/tree/v2.11.900/apps/nuq-postgres) (upstream builds it from source) | 2.11.900 |
| `strapi` | A plain [Strapi 5](https://docs.strapi.io/cms/installation/docker) project (SQLite) with its admin panel built in; Strapi publishes no image | 5.67.0 |
| `alderson` | [divergentlabsxyz/alderson](https://github.com/divergentlabsxyz/alderson) (Apache-2.0) `aldersond`, with ONNX Runtime and its [model weights](https://huggingface.co/divergentlabs/alderson), all pinned by commit or checksum | 1.0.0 |
| `remotion-studio` | [Remotion](https://www.remotion.dev/docs/docker) Studio with a starter project, built per Remotion's Docker guide | 4.0.550 |

To move a version: change the `ARG` default in the Dockerfile, the matching
`pinnedVersion` in `packages/core/src/frameworks/autonomous-agents.ts`, and the
version in the workflow matrix. `claude-code` and `remotion-studio` are pinned
by their service definitions' `imageTag` instead (and `remotion-studio` by its
`package.json` and lockfile).
