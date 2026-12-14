# FounderKit MCP server over Streamable HTTP.
# Build from the repository root:  docker build -f infra/Dockerfile -t founderkit .
FROM node:20-alpine AS build
WORKDIR /app
COPY . .
RUN npm ci --no-audit --no-fund && npm run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production FOUNDERKIT_HOME=/data
COPY --from=build /app/backend/dist ./
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3333
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3333/health || exit 1
# Binds all interfaces inside the container; publish the port on localhost only (see docker-compose.yml).
# The server has no authentication, so do not expose it to the internet without a proxy that adds it.
CMD ["node", "index.js", "--http", "--host", "0.0.0.0", "--port", "3333"]
