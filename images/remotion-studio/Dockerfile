# Remotion Studio for better-openclaw stacks: ghcr.io/bidewio/remotion-studio.
# Remotion publishes no image; this follows https://www.remotion.dev/docs/docker
# with a small starter project, served by the Studio on port 3000.
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev libxfixes3 \
      libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
RUN npx remotion browser ensure
COPY src ./src
RUN chown -R node:node /app
USER node
EXPOSE 3000
ENV BROWSER=none
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["npx", "remotion", "studio", "src/index.ts", "--port", "3000", "--ipv4", "--no-open"]
