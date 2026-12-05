# ---- build ------------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-fund --no-audit
COPY . .
RUN npm run build \
 && npm prune --omit=dev --omit=optional --no-fund --no-audit

# ---- run --------------------------------------------------------------------
FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=7479 \
    DATA_DIR=/config \
    WEB_DIR=/app/web/dist
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server/package.json ./server/
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/migrations ./server/migrations
COPY --from=build /app/server/seed ./server/seed
COPY --from=build /app/web/dist ./web/dist
RUN mkdir -p /config && chown node:node /config
USER node
EXPOSE 7479
VOLUME ["/config"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD wget -qO- http://127.0.0.1:7479/api/health || exit 1
CMD ["node", "server/dist/index.js"]
