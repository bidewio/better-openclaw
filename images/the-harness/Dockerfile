# The Harness (Ghost Bot runtime) with a headless Chromium for its background
# browser. Workspace container: `docker compose exec the-harness the-harness`.
FROM python:3.12-slim-bookworm

ARG HARNESS_VERSION=0.90.0

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates chromium git tini \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir "the-harness==${HARNESS_VERSION}"

RUN useradd --create-home --home-dir /home/agent --uid 1000 --shell /bin/bash agent \
    && mkdir -p /workspace && chown agent:agent /workspace

ENV CHROME_PATH=/usr/bin/chromium
USER agent
WORKDIR /workspace

LABEL org.opencontainers.image.source="https://github.com/bidewio/better-openclaw" \
      org.opencontainers.image.description="The Harness ${HARNESS_VERSION} for better-openclaw stacks" \
      org.opencontainers.image.version="${HARNESS_VERSION}"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sleep", "infinity"]
