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

To move a version: change the `ARG` default in the Dockerfile, the matching
`pinnedVersion` in `packages/core/src/frameworks/autonomous-agents.ts`, and the
version in the workflow matrix.
