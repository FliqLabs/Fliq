# fliq.cash on Railway. Build context is the repo root: docker build -f apps/web/Dockerfile .
FROM node:22-slim
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY spec/fixtures spec/fixtures
COPY apps/web apps/web
WORKDIR /repo/apps/web
RUN pnpm install --frozen-lockfile
# Next.js bakes NEXT_PUBLIC_ values in at build time, so each Railway variable the pages read is passed here.
ARG NEXT_PUBLIC_NEAR_RPC_URL
ARG NEXT_PUBLIC_FLIQ_SOLANA_WALLETS
ARG NEXT_PUBLIC_IOS_APP_URL
ENV NEXT_PUBLIC_NEAR_RPC_URL=$NEXT_PUBLIC_NEAR_RPC_URL NEXT_PUBLIC_FLIQ_SOLANA_WALLETS=$NEXT_PUBLIC_FLIQ_SOLANA_WALLETS NEXT_PUBLIC_IOS_APP_URL=$NEXT_PUBLIC_IOS_APP_URL NEXT_TELEMETRY_DISABLED=1
RUN pnpm run build
ENV NODE_ENV=production
CMD ["sh", "-c", "pnpm exec next start -H 0.0.0.0 -p ${PORT:-3000}"]
