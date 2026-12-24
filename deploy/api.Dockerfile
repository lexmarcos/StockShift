# syntax=docker/dockerfile:1
# Production image of apps/api (stockshift-server). Built by
# .github/workflows/deploy.yml with the repository root as the context; the
# allowlist in api.Dockerfile.dockerignore keeps it to apps/api's sources.
# The root .cargo/config.toml (local memory caps) stays out on purpose.

# cargo-chef splits the dependency build into its own layer, so a change in
# the app's code reuses the compiled dependencies from the build cache.
FROM lukemathwalker/cargo-chef:latest-rust-1.98-slim-trixie AS chef
WORKDIR /src

FROM chef AS planner
COPY apps/api/ ./
RUN cargo chef prepare --recipe-path recipe.json

FROM chef AS builder
COPY --from=planner /src/recipe.json recipe.json
RUN cargo chef cook --release --locked --package stockshift-server --recipe-path recipe.json
COPY apps/api/ ./
# Migrations are embedded in the binary (sqlx::migrate! in platform::db).
RUN cargo build --release --locked --package stockshift-server --bin stockshift-server

FROM debian:trixie-slim AS runtime
# curl only for the container health check.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --system --uid 10001 --user-group --home-dir /app --create-home stockshift
COPY --from=builder /src/target/release/stockshift-server /usr/local/bin/stockshift-server
USER 10001:10001
WORKDIR /app
ENV BIND_ADDR=0.0.0.0:8081 \
    RUST_LOG=info
EXPOSE 8081
ENTRYPOINT ["stockshift-server"]
CMD ["serve"]
