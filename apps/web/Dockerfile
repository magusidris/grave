FROM oven/bun:1.4-slim AS build

WORKDIR /app

COPY package.json bun.lock ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
RUN bun install --frozen-lockfile

COPY apps/web ./apps/web
WORKDIR /app/apps/web
RUN bun run build

FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

COPY --from=build /app/apps/web/build ./build
COPY --from=build /app/apps/web/package.json ./package.json

EXPOSE 3000
CMD ["node", "build"]
