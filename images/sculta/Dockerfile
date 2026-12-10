# Sculta's HTTP server (headless 3D modeling), built from the pinned upstream tag.
# Upstream ships a Dockerfile but no published image.
FROM rust:1.83-alpine AS builder
ARG SCULTA_VERSION=0.4.6
RUN apk add --no-cache git musl-dev
RUN git clone --depth 1 --branch "v${SCULTA_VERSION}" https://github.com/wrong-nebula/sculta /src
WORKDIR /src
RUN RUSTFLAGS="-C target-feature=+crt-static" \
    cargo build --locked --profile static-release -p sculta-server -p sculta-cli

# Alpine instead of scratch: busybox wget serves the health check.
FROM alpine:3.21
ARG SCULTA_VERSION=0.4.6
COPY --from=builder /src/target/static-release/sculta-server /usr/local/bin/sculta-server
COPY --from=builder /src/target/static-release/sculta /usr/local/bin/sculta
RUN adduser -D -u 1000 sculta
USER sculta
ENV SCULTA_BIND=0.0.0.0:8080
EXPOSE 8080
LABEL org.opencontainers.image.source="https://github.com/bidewio/better-openclaw" \
      org.opencontainers.image.description="Sculta ${SCULTA_VERSION} HTTP server (GPL-3.0, upstream wrong-nebula/sculta)" \
      org.opencontainers.image.licenses="GPL-3.0-only" \
      org.opencontainers.image.version="${SCULTA_VERSION}"
ENTRYPOINT ["sculta-server"]
