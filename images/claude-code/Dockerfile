# Claude Code CLI for better-openclaw stacks: ghcr.io/bidewio/claude-code.
# Anthropic publishes no standalone image; its docs pin the CLI with npm in a
# Dockerfile, as here. Bump CLAUDE_CODE_VERSION and VERSION together.
FROM node:22-bookworm-slim
ARG CLAUDE_CODE_VERSION=2.1.353
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ripgrep ca-certificates openssh-client procps \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
 && npm cache clean --force \
 && mkdir -p /workspace /home/node/.claude \
 && chown node:node /workspace /home/node/.claude
# The image is pinned; the CLI shouldn't replace itself inside it.
ENV DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
USER node
WORKDIR /workspace
HEALTHCHECK --interval=60s --timeout=10s CMD ["claude", "--version"]
# Stays up so agents and people can `docker compose exec claude-code claude`.
CMD ["sleep", "infinity"]
