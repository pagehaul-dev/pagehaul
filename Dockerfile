# SPDX-License-Identifier: MIT
# ─── PageHaul Multi-Stage Build ──────────────────────────────────────────────
# Builder: npm ci + verify. Runtime: node:24-slim, non-root user.
# why: node:24-slim over Alpine — musl causes native module issues (cheerio, playwright-core).

# ─── Stage 1: Builder ────────────────────────────────────────────────────────
FROM node:24-slim AS builder
WORKDIR /app
COPY src/package.json src/package-lock.json ./
RUN npm ci --omit=dev
COPY src/ ./
RUN node -e "import('./lib/version.mjs').then(m => console.log('build-ok v' + m.VERSION))"

# ─── Stage 2: Runtime ────────────────────────────────────────────────────────
FROM node:24-slim AS runtime
WORKDIR /app

# why: non-root user — container security baseline. Never run as root.
RUN groupadd -r pagehaul && useradd -r -g pagehaul -m pagehaul

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./
COPY --from=builder /app/ ./src/

# why: SYS_ADMIN capability documented for Chromium sandbox on some hosts.
# Not enabled by default — container isolation is preferred.
# docker run --cap-add SYS_ADMIN pagehaul

USER pagehaul
EXPOSE 7717

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://localhost:7717/health').then(r => r.ok ? process.exit(0) : process.exit(1)).catch(() => process.exit(1))"

CMD ["node", "src/serve.mjs"]
