# openuse relay: the MCP endpoint agents call to use the computers people share.
# Upstream (MIT) ships a Dockerfile but no published image; this builds the
# pinned commit with its lockfile.
FROM node:22-alpine AS source
ARG OPENUSE_COMMIT=b70162fb4e26c4e7d2799eaea16a1c33a4165d2f
RUN apk add --no-cache git \
    && git init /src && cd /src \
    && git fetch --depth 1 https://github.com/mylesndavid/openuse "${OPENUSE_COMMIT}" \
    && git checkout FETCH_HEAD

FROM node:22-alpine
ARG OPENUSE_VERSION=0.1.0
WORKDIR /app
COPY --from=source /src/server/package.json /src/server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=source /src/server/src ./src
RUN mkdir -p /data && chown node:node /data
USER node
ENV PORT=7171 HOST=0.0.0.0 DATA_DIR=/data
VOLUME /data
EXPOSE 7171
LABEL org.opencontainers.image.source="https://github.com/bidewio/better-openclaw" \
      org.opencontainers.image.description="openuse relay ${OPENUSE_VERSION} (MIT, upstream mylesndavid/openuse)" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${OPENUSE_VERSION}"
CMD ["node", "src/cli.js"]
