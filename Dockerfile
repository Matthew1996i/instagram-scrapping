FROM mcr.microsoft.com/playwright:v1.63.0-noble

WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends x11vnc novnc websockify \
    && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json ./
COPY src ./src
COPY resources ./resources
RUN npm run build && npm prune --omit=dev
COPY --chmod=0555 scripts/docker-entrypoint.sh ./scripts/docker-entrypoint.sh
COPY scripts/session-login.cjs ./scripts/session-login.cjs

RUN mkdir -p /app/data /app/browser-profile && chown -R pwuser:pwuser /app
USER pwuser
ENV NODE_ENV=production
CMD ["bash", "scripts/docker-entrypoint.sh"]
