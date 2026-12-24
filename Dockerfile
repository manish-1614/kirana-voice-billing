# ------------------------------------------------------------------------------
# Kirana Voice Billing — Cloud Run Production Dockerfile
# ------------------------------------------------------------------------------
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@11.8.0 --activate

# Stage 1: Install dependencies
FROM base AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# Production dependencies only, for the runner image
FROM base AS prod-deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# The SWC compiler is only needed by `next build`
RUN pnpm install --frozen-lockfile --prod && rm -rf node_modules/.pnpm/@next+swc-*

# Stage 2: Build Next.js application
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build && rm -rf .next/cache

# Stage 3: Production Runner
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

# Production safety constraint: SHOP_PIN must be injected as a runtime secret (e.g. via GCP Secret Manager).
# Never hardcode a default SHOP_PIN in production container layers.

# Only what the server needs at run time
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.mjs ./next.config.mjs
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/lib ./lib

USER node

EXPOSE 8080

# Run tsx directly: the runner has no pnpm
CMD ["node_modules/.bin/tsx", "server.ts", "--production"]
