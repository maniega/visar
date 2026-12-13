FROM node:26-trixie-slim AS web
WORKDIR /build
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build
FROM rust:1.100-trixie AS backend
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo test --locked && cargo build --release --locked
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends sysstat && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=backend /build/target/release/visar /usr/local/bin/visar
COPY --from=web /build/dist /app/web
USER 65534:65534
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD bash -c '</dev/tcp/127.0.0.1/8080' || exit 1
ENTRYPOINT ["/usr/local/bin/visar"]
