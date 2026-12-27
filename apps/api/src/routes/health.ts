import { Elysia } from "elysia";
import { pingDb } from "../db/client";
import { env } from "../env";
import { redisPing } from "../redis";

const startedAt = Date.now();

export const healthRoutes = new Elysia({ tags: ["health"] })
  .get("/health", () => ({
    status: "ok",
    service: env.serviceName,
    version: env.version,
    environment: env.nodeEnv,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    time: new Date().toISOString(),
  }))
  .get("/health/ready", async ({ set }) => {
    const [database, redis] = await Promise.all([pingDb(), redisPing()]);
    const ready = database && redis;
    set.status = ready ? 200 : 503;
    return {
      status: ready ? "ready" : "degraded",
      checks: { database, redis },
      time: new Date().toISOString(),
    };
  });
