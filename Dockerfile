# HORECA POS: one image with the NestJS API and the React screens (served by the API).
# Build: docker build -t horeca-pos .      Run: see docker-compose.yml

FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:22-bookworm-slim AS api
WORKDIR /api
COPY api/package*.json ./
COPY api/prisma ./prisma
COPY api/prisma.config.ts ./
RUN npm ci
COPY api/ ./
RUN npx prisma generate && npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=3000 WEB_DIR=/app/web/dist
WORKDIR /app/api
COPY --from=api /api/node_modules ./node_modules
COPY --from=api /api/dist ./dist
COPY --from=api /api/prisma ./prisma
COPY --from=api /api/prisma.config.ts /api/package.json ./
COPY --from=api /api/assets ./assets
COPY --from=web /web/dist /app/web/dist
USER node
EXPOSE 3000
# Apply pending migrations, then start. Migrations only add; they never drop data.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/src/main.js"]
