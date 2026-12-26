# syntax=docker/dockerfile:1

FROM node:26-trixie-slim AS web
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM rust:1.99-slim-trixie AS server
WORKDIR /src
COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
COPY server/ server/
RUN cargo build --release --locked

FROM denoland/deno:bin-2.9.10 AS deno

FROM python:3.15-slim-trixie
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg tini \
 && rm -rf /var/lib/apt/lists/*
COPY --from=deno /deno /usr/local/bin/deno
# yt-dlp and gallery-dl versions are pinned with their hashes; Renovate or a
# person updates docker/requirements.txt with `uv pip compile --generate-hashes`.
COPY docker/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir --require-hashes -r /tmp/requirements.txt && rm /tmp/requirements.txt
RUN useradd --uid 1000 --create-home one-dl \
 && mkdir -p /data /downloads \
 && chown one-dl:one-dl /data /downloads
COPY --from=web /src/frontend/dist /app/web
COPY --from=server /src/target/release/one-dl-server /usr/local/bin/one-dl-server
USER one-dl
ENV ONE_DL_DATA=/data ONE_DL_DOWNLOADS=/downloads ONE_DL_WEB=/app/web ONE_DL_PORT=8080
VOLUME ["/data", "/downloads"]
# The second port receives other people's torrent programs.
EXPOSE 8080 4240
# tini reaps the processes yt-dlp starts, which the server does not wait for.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["one-dl-server"]
