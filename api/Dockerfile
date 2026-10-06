FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS api
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package*.json ./
COPY resources ./resources
RUN mkdir -p /app/data/logs && chown -R node:node /app
USER node
ENV NODE_ENV=production OTEL_SERVICE_NAME=instagram-api
CMD ["node", "--require", "./dist/tracing.js", "dist/main.js"]
