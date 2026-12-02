/**
 * Built-in executor loop for environments without an external scheduler:
 *   pnpm worker:run            # one tick (enqueue scheduled scans + run due jobs), then exit
 *   pnpm worker:run --loop     # tick every 60 seconds until interrupted
 */
import { closeDb } from "@/lib/db";
import { runScheduler } from "@/features/automations/worker";
import { cleanupExpiredDemos } from "@/features/demo/session";

async function tick() {
  const summary = await runScheduler();
  const demos = await cleanupExpiredDemos();
  console.log(JSON.stringify({ ts: new Date().toISOString(), ...summary, demosDeleted: demos }));
}

async function main() {
  if (!process.argv.includes("--loop")) {
    await tick();
    return closeDb();
  }
  let stop = false;
  process.on("SIGINT", () => (stop = true));
  process.on("SIGTERM", () => (stop = true));
  while (!stop) {
    await tick().catch((e) => console.error("tick failed", e instanceof Error ? e.message : e));
    for (let i = 0; i < 60 && !stop; i++) await new Promise((r) => setTimeout(r, 1000));
  }
  await closeDb();
}

main().catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
