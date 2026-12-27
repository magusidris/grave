import { closeDb } from "../db/client";
import { closeRedis } from "../redis";
import { invalidateCaches } from "../services/cache";
import { runBillingSweep } from "./billing-sweep";

export async function sweepAndInvalidate() {
  const result = await runBillingSweep();
  await invalidateCaches();
  return result;
}

if (import.meta.main) {
  try {
    const result = await sweepAndInvalidate();
    console.log(JSON.stringify({ level: "info", msg: "billing_sweep_done", ...result }));
  } catch (error) {
    console.error(JSON.stringify({ level: "error", msg: "billing_sweep_failed", error: String(error) }));
    process.exitCode = 1;
  } finally {
    await Promise.allSettled([closeDb(), closeRedis()]);
  }
  process.exit(process.exitCode ?? 0);
}
