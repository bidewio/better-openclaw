# Strapi for better-openclaw stacks: ghcr.io/bidewio/strapi.
# Strapi publishes no image; its docs build one per project. This creates a
# plain Strapi 5 project (SQLite) and builds its admin panel at image build
# time, so nothing is scaffolded when the container starts.
ARG STRAPI_VERSION=5.57.0
FROM node:22-bookworm-slim AS build
ARG STRAPI_VERSION
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /opt
RUN npx --yes "create-strapi-app@${STRAPI_VERSION}" app \
      --non-interactive --js --use-npm --skip-db --no-git-init --no-example
WORKDIR /opt/app
ENV NODE_ENV=production
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /opt/app
COPY --from=build --chown=node:node /opt/app /opt/app
RUN mkdir -p /opt/app/.tmp /opt/app/public/uploads \
 && chown -R node:node /opt/app/.tmp /opt/app/public/uploads
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=1337 \
    DATABASE_CLIENT=sqlite DATABASE_FILENAME=.tmp/data.db
EXPOSE 1337
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:1337/_health').then(r=>process.exit(r.status<400?0:1),()=>process.exit(1))"]
CMD ["npm", "run", "start"]
