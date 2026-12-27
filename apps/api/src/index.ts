import { app } from "./app";
import { closeDb } from "./db/client";
import { env } from "./env";
import { closeRedis } from "./redis";

const server = app.listen(env.port);

console.log(
  JSON.stringify({
    level: "info",
    msg: "pusara_api_started",
    port: server.server?.port ?? env.port,
    environment: env.nodeEnv,
    service: env.serviceName,
    version: env.version,
  }),
);

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ level: "info", msg: "pusara_api_stopping", signal }));
  try {
    await server.stop();
  } catch {
    // abaikan
  }
  await Promise.allSettled([closeDb(), closeRedis()]);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
