# syntax=docker/dockerfile:1.6
# -----------------------------------------------------------------------------
# VizShift — production Docker image
# Multi-stage build: install deps, build assets, then copy into a slim runtime.
# -----------------------------------------------------------------------------

FROM node:20-bookworm-slim AS builder
WORKDIR /app

# Install dependencies first (cacheable layer)
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund

# Copy source and build
COPY . .
RUN npm run build

# -----------------------------------------------------------------------------
FROM node:20-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Non-root user for security
RUN groupadd --system --gid 1001 vizshift \
 && useradd  --system --uid 1001 --gid vizshift vizshift \
 && mkdir -p /data/storage \
 && chown -R vizshift:vizshift /app /data

# Install ONLY production dependencies
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# Copy built artifacts and runtime files
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/shared ./shared
COPY --from=builder /app/migrations ./migrations
COPY --from=builder /app/scripts/mssql-migrate.ts ./scripts/mssql-migrate.ts

USER vizshift
EXPOSE 5000
VOLUME ["/data/storage"]

# Sprint #12: probe the dedicated /api/health endpoint instead of /api/auth/me.
# /api/auth/me returns 401 for an unauthenticated probe — that *happens* to be
# <500 today but couples the health signal to auth-middleware behavior. The
# /api/health endpoint is the documented, dedicated probe (see the
# observability section of docs/operations.md and the preflight
# `api-health-endpoint` check).
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/index.cjs"]
