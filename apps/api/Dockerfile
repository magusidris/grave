FROM oven/bun:1.4-slim

WORKDIR /app

# Workspace lockfile: salin manifest dulu agar layer instalasi stabil.
COPY package.json bun.lock ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
RUN bun install --frozen-lockfile --production

COPY apps/api ./apps/api

WORKDIR /app/apps/api
ENV NODE_ENV=production
EXPOSE 4788

CMD ["bun", "run", "src/index.ts"]
