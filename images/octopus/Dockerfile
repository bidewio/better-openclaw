# Octopus Superintelligence OS, headless Linux runtime (research preview,
# linux/amd64 only). Installed with upstream's checksum-verifying installer.
# First run: `docker compose exec octopus octopus setup`; the runtime then
# starts with the container.
FROM node:24-bookworm-slim

ARG OCTOPUS_VERSION=0.1.1

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl tini \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL "https://raw.githubusercontent.com/miuuyy/Octopus-SI-OS/v${OCTOPUS_VERSION}/app/release/install-linux.sh" -o /tmp/install-linux.sh \
    && sh /tmp/install-linux.sh --version "${OCTOPUS_VERSION}" --prefix /opt/octopus --bin-dir /usr/local/bin \
    && rm /tmp/install-linux.sh

RUN userdel -r node \
    && useradd --create-home --home-dir /home/agent --uid 1000 --shell /bin/bash agent \
    && mkdir -p /home/agent/.octopus && chown -R agent:agent /home/agent

COPY --chmod=0755 entrypoint.sh /usr/local/bin/octopus-entrypoint

USER agent
WORKDIR /home/agent

LABEL org.opencontainers.image.source="https://github.com/bidewio/better-openclaw" \
      org.opencontainers.image.description="Octopus OS ${OCTOPUS_VERSION} headless runtime for better-openclaw stacks" \
      org.opencontainers.image.version="${OCTOPUS_VERSION}"

ENTRYPOINT ["/usr/bin/tini", "--", "octopus-entrypoint"]
