import { Queue, Worker } from "bullmq";
import { closeDb } from "./db/client";
import { env } from "./env";
import { sweepAndInvalidate } from "./jobs/run-sweep";
import { closeRedis, createQueueConnection } from "./redis";

const intervalMinutes = Math.max(1, Number(process.env.SWEEP_INTERVAL_MINUTES ?? 15));
const pattern = `*/${intervalMinutes} * * * *`;

function log(payload: Record<string, unknown>) {
  console.log(JSON.stringify({ time: new Date().toISOString(), ...payload }));
}

const queueConnection = createQueueConnection();
const workerConnection = createQueueConnection();
const queue = new Queue(env.queueName, { connection: queueConnection });

const worker = new Worker(
  env.queueName,
  async (job) => {
    const started = Date.now();
    const result = await sweepAndInvalidate();
    log({ level: "info", msg: "billing_sweep_job_done", jobId: job.id, jobName: job.name, ...result, jobDurationMs: Date.now() - started });
    return result;
  },
  { connection: workerConnection, concurrency: 1 },
);

worker.on("failed", (job, error) => {
  log({ level: "error", msg: "billing_sweep_job_failed", jobId: job?.id ?? null, jobName: job?.name ?? null, error: error.message });
});
worker.on("error", (error) => {
  log({ level: "error", msg: "billing_worker_error", error: error.message });
});

await queue.upsertJobScheduler(
  "billing-sweep-schedule",
  { pattern },
  { name: "billing-sweep", data: {}, opts: { removeOnComplete: 20, removeOnFail: 20 } },
);
await queue.add(
  "billing-sweep",
  {},
  { jobId: `billing-sweep-startup-${Date.now()}`, removeOnComplete: 20, removeOnFail: 20 },
);

log({
  level: "info",
  msg: "billing_worker_started",
  queue: env.queueName,
  intervalMinutes,
  schedule: pattern,
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log({ level: "info", msg: "billing_worker_stopping", signal });
  try {
    await worker.close();
    await queue.close();
  } catch {
    // abaikan
  }
  queueConnection.disconnect();
  workerConnection.disconnect();
  await Promise.allSettled([closeDb(), closeRedis()]);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
