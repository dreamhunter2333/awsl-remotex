FROM node:24-bookworm-slim AS build
WORKDIR /app/mcp
COPY mcp/package*.json ./
RUN npm ci --ignore-scripts
COPY web/src/lib/ ../web/src/lib/
COPY mcp/*.ts mcp/tsconfig.json ./
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:24-bookworm-slim
WORKDIR /app/mcp
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright MCP_HOST=0.0.0.0
COPY --from=build /app/mcp/node_modules ./node_modules
RUN ./node_modules/.bin/playwright install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/mcp/dist ./dist
COPY --chown=node:node web/public/vendor/guacamole/ ../web/public/vendor/guacamole/
COPY --chown=node:node mcp/package.json mcp/server.ts ./
USER node
EXPOSE 8081
CMD ["node", "server.ts"]
