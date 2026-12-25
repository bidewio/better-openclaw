# aldersond (https://github.com/divergentlabsxyz/alderson, Apache-2.0): scores
# HTTP, cloud, host and AI-agent events with a small ONNX model on the CPU.
# Upstream publishes no image and no release tags, so source, ONNX Runtime and
# model weights are pinned by commit and checksum. The weights are in the image.
FROM rust:1-bookworm AS build
ARG ALDERSON_COMMIT=8049c5ab78570e7dbc3494d6b3b7855d04ff09aa
WORKDIR /src
RUN curl -fsSL "https://github.com/divergentlabsxyz/alderson/archive/${ALDERSON_COMMIT}.tar.gz" \
	| tar -xz --strip-components=1 \
	&& cargo build --release --locked --manifest-path rust/aldersond/Cargo.toml

FROM debian:bookworm-slim AS assets
ARG TARGETARCH
ARG ORT_VERSION=1.23.2
ARG WEIGHTS_REVISION=e33531f5ee6ac506959e916c374cfec7b82f3a90
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl
WORKDIR /out
RUN case "$TARGETARCH" in \
		amd64) arch=x64; sum=1fa4dcaef22f6f7d5cd81b28c2800414350c10116f5fdd46a2160082551c5f9b ;; \
		arm64) arch=aarch64; sum=7c63c73560ed76b1fac6cff8204ffe34fe180e70d6582b5332ec094810241e5c ;; \
		*) echo "unsupported: $TARGETARCH" >&2; exit 1 ;; \
	esac \
	&& curl -fsSL -o /tmp/ort.tgz "https://github.com/microsoft/onnxruntime/releases/download/v${ORT_VERSION}/onnxruntime-linux-${arch}-${ORT_VERSION}.tgz" \
	&& echo "$sum  /tmp/ort.tgz" | sha256sum -c - \
	&& mkdir -p lib && tar -xzf /tmp/ort.tgz -C /tmp \
	&& cp -P /tmp/onnxruntime-linux-*/lib/libonnxruntime.so* lib/
RUN mkdir -p models && cd models \
	&& for f in manifest.json encoder.onnx encoder_int8.onnx state_step.onnx tokenizer.json; do \
		curl -fsSL -O "https://huggingface.co/divergentlabs/alderson/resolve/${WEIGHTS_REVISION}/onnx/$f" || exit 1; done \
	&& printf '%s\n' \
		"f99a313d4e76fbd42765b0ed69ec343e7b75628983b2872cf0af10d4cf448335  encoder.onnx" \
		"f97f251ca6c87a63d9adf8374827ee3e353f32b0ae912597f423754a979f2110  encoder_int8.onnx" \
		"2d2616312b6d11e0bbd353572e5d047d0f297cd58d3972faa0cf5df8346e7429  state_step.onnx" \
		"6c8aaa9a542084f2457eab775d4eeb51f92a70c0fd9de28d5edb0ddec3c08d30  tokenizer.json" \
	| sha256sum -c -

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
	&& rm -rf /var/lib/apt/lists/* \
	&& useradd --system --uid 10001 --no-create-home alderson
COPY --from=build /src/rust/aldersond/target/release/aldersond /usr/local/bin/aldersond
COPY --from=build /src/LICENSE /usr/share/doc/alderson/LICENSE
COPY --from=assets /out/lib/ /usr/local/lib/
COPY --from=assets /out/models/ /models/
ENV ORT_DYLIB_PATH=/usr/local/lib/libonnxruntime.so
USER alderson
EXPOSE 8080 50051
ENTRYPOINT ["aldersond", "--bundle", "/models"]
# Alerts (secrets already redacted) go to the container log as OCSF JSON lines.
CMD ["--threads", "2", "--workers", "1", "--jsonl-output", "stdout"]
