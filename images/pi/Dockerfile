# Pi coding agent with bettermemory's Pi extension (long-term memory in
# ~/.bettermemory). Workspace container: `docker compose exec pi pi`.
FROM node:24-bookworm-slim

ARG PI_VERSION=1.9.0
ARG BETTERMEMORY_PI_VERSION=0.0.1

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git ripgrep tini \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --ignore-scripts "@earendil-works/pi-coding-agent@${PI_VERSION}" \
    && npm cache clean --force

RUN userdel -r node \
    && useradd --create-home --home-dir /home/agent --uid 1000 --shell /bin/bash agent \
    && mkdir -p /workspace && chown agent:agent /workspace

USER agent
WORKDIR /workspace
# Load the bettermemory extension in every Pi session.
RUN pi install "npm:@bettermemory/plugin-pi@${BETTERMEMORY_PI_VERSION}"

LABEL org.opencontainers.image.source="https://github.com/bidewio/better-openclaw" \
      org.opencontainers.image.description="Pi ${PI_VERSION} with bettermemory, for better-openclaw stacks" \
      org.opencontainers.image.version="${PI_VERSION}"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sleep", "infinity"]
