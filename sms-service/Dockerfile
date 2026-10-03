FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node package.json onlinesim.js telnyx.js server.js ./
RUN mkdir -p /app/data && chown node:node /app/data
USER node
ENV NODE_ENV=production PORT=3003
EXPOSE 3003
CMD ["node", "server.js"]
