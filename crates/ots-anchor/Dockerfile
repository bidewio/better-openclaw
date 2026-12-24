# ots-calendar: an OpenTimestamps calendar anchored to Solana.
#   docker build -t ots-calendar crates/ots-anchor
#   docker run -p 14788:14788 -v ots:/data \
#     -e OTS_PUBLIC_URL=https://ots.example.com -e OTS_SEED=<64 hex digits> ots-calendar
FROM rust:1-slim-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked --features calendar --bin ots-calendar --bin ots-anchor

# TLS uses rustls with bundled roots, so the runtime needs only libc. Slim
# Debian rather than distroless: stack health checks run through a shell.
FROM debian:bookworm-slim
RUN useradd --system --uid 10001 --home-dir /data ots && mkdir /data && chown ots /data
COPY --from=build /src/target/release/ots-calendar /src/target/release/ots-anchor /usr/local/bin/
USER ots
ENV OTS_DATA=/data OTS_LISTEN=0.0.0.0:14788
VOLUME /data
EXPOSE 14788
HEALTHCHECK --interval=30s --timeout=6s CMD ["/usr/local/bin/ots-calendar", "health"]
ENTRYPOINT ["/usr/local/bin/ots-calendar"]
