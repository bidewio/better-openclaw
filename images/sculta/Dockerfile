# Sculta's HTTP server (headless 3D modeling), built from a pinned upstream commit.
# Upstream ships a Dockerfile but no published image. Its v0.4.6 tag predates the
# rename from "forma", so the commit that carries the Sculta crates at 0.4.6 is used.
FROM rust:1.83-alpine AS builder
ARG SCULTA_VERSION=0.4.6
ARG SCULTA_COMMIT=00e82449f6bc806a746f0d839e329c84250fed1c
RUN apk add --no-cache git musl-dev
RUN git init /src && cd /src \
    && git fetch --depth 1 https://github.com/wrong-nebula/sculta "${SCULTA_COMMIT}" \
    && git checkout FETCH_HEAD
WORKDIR /src
# Alpine's Rust targets musl and links statically by default; forcing crt-static
# through RUSTFLAGS would also apply to proc-macros, which musl cannot build.
RUN cargo build --locked --profile static-release -p sculta-server -p sculta-cli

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
