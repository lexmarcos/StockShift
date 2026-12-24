# syntax=docker/dockerfile:1
# Production image of apps/web: the static build served by Caddy (web.Caddyfile).
# Built by .github/workflows/deploy.yml with the repository root as the context.

FROM oven/bun:1.4.0 AS build
WORKDIR /web
COPY apps/web/package.json apps/web/bun.lock ./
RUN bun install --frozen-lockfile
COPY apps/web/ ./
# tsc -b && vite build (the login bundle budget runs inside it). The web calls
# same-origin /api, which the shared proxy routes to the API (deploy/README.md).
RUN bun run build

FROM caddy:2.10-alpine AS runtime
COPY deploy/web.Caddyfile /etc/caddy/Caddyfile
COPY --from=build /web/dist /srv
# No admin API, no certificates: Caddy only serves files, as nobody.
ENV XDG_CONFIG_HOME=/tmp/caddy-config \
    XDG_DATA_HOME=/tmp/caddy-data
USER nobody
EXPOSE 8080
