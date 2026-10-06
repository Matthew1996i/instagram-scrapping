FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM mcr.microsoft.com/playwright:v1.63.0-noble AS scraper
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends x11vnc novnc websockify \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package*.json ./
COPY resources ./resources
COPY scripts/session-login.cjs ./scripts/session-login.cjs
COPY --chmod=0555 scripts/docker-entrypoint.sh ./scripts/docker-entrypoint.sh
RUN mkdir -p /app/data /app/browser-profile && chown -R pwuser:pwuser /app
USER pwuser
ENV NODE_ENV=production OTEL_SERVICE_NAME=instagram-scraper
CMD ["bash", "scripts/docker-entrypoint.sh"]
