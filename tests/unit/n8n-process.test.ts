import { afterEach, describe, expect, it } from "vitest";
import type { ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { liveGroupMembers, runProcessGroup, startProcessGroup, stopProcessGroup, stopProcessGroupOnce } from "../../scripts/n8n-process.mjs";

// Real processes: a stand-in for `n8n start` that spawns a long-lived subprocess (like n8n's task runner) and reports
// both pids, optionally ignoring SIGTERM (a hung shutdown). `childIgnoresTerm` alone models a leader that exits on
// SIGTERM while one of its subprocesses hangs.
const ignore = (yes: boolean) => (yes ? 'process.on("SIGTERM", () => {});' : "");
const parentScript = (ignoreTerm: boolean, childIgnoresTerm = ignoreTerm) => `
  const { spawn } = require("node:child_process");
  ${ignore(ignoreTerm)}
  const kid = spawn(process.execPath, ["-e", ${JSON.stringify(`${ignore(childIgnoresTerm)} console.log("kid-ready"); setInterval(() => {}, 1000);`)}], { stdio: ["ignore", "inherit", "ignore"] });
  console.log(JSON.stringify({ parent: process.pid, child: kid.pid }));
  setInterval(() => {}, 1000);
`;

const started: ChildProcess[] = [];
async function startTree(ignoreTerm: boolean, childIgnoresTerm = ignoreTerm) {
  const p = startProcessGroup(process.execPath, ["-e", parentScript(ignoreTerm, childIgnoresTerm)], { stdio: ["ignore", "pipe", "ignore"] });
  started.push(p);
  const pids = await new Promise<{ parent: number; child: number }>((resolve, reject) => {
    let buf = "";
    // Resolve once the subprocess is up with its signal handling installed ("kid-ready"), so no test races its startup.
    p.stdout!.on("data", (d) => { buf += d; if (buf.includes("kid-ready")) resolve(JSON.parse(buf.split("\n").find((l) => l.startsWith("{"))!)); });
    p.once("exit", () => reject(new Error("exited early")));
  });
  return { p, pids };
}
const alive = (pid: number) => { try { process.kill(pid, 0); return !isZombie(pid); } catch { return false; } };
const isZombie = (pid: number) => { try { return /\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; } };

afterEach(async () => {
  for (const p of started.splice(0)) if (p.pid) { try { process.kill(-p.pid, "SIGKILL"); } catch { /* gone */ } }
});

describe("n8n process-group lifecycle", () => {
  it("stops the leader and every subprocess it spawned, and waits until they are gone", async () => {
    const { p, pids } = await startTree(false);
    expect(liveGroupMembers(p.pid!).sort()).toEqual([pids.parent, pids.child].sort());
    const r = await stopProcessGroup(p, { graceMs: 5_000 });
    expect(r).toEqual({ stopped: true, forced: false, remaining: [] });
    expect(alive(pids.parent)).toBe(false);
    expect(alive(pids.child)).toBe(false);
    expect(p.exitCode !== null || p.signalCode !== null).toBe(true);
  });

  it("escalates to SIGKILL when the process ignores SIGTERM (hung shutdown) and still leaves nothing behind", async () => {
    const { p, pids } = await startTree(true);
    const r = await stopProcessGroup(p, { graceMs: 400, killMs: 5_000 });
    expect(r).toMatchObject({ stopped: true, forced: true, remaining: [] });
    expect(alive(pids.parent)).toBe(false);
    expect(alive(pids.child)).toBe(false);
  });

  it("keeps the event loop responsive while a subprocess outlives the exited leader (no busy-wait)", async () => {
    const { p, pids } = await startTree(false, true);
    let ticks = 0;
    const timer = setInterval(() => { ticks += 1; }, 20);
    try {
      const r = await stopProcessGroup(p, { graceMs: 600, killMs: 5_000 });
      expect(r).toMatchObject({ stopped: true, forced: true, remaining: [] });
    } finally {
      clearInterval(timer);
    }
    // ~30 ticks fit in the grace period when the wait yields; a busy loop after the leader's exit allows none.
    expect(ticks).toBeGreaterThanOrEqual(10);
    expect(alive(pids.child)).toBe(false);
  });

  it("a second stop while the first is still pending waits for that same shutdown (signal during shutdown)", async () => {
    const { p, pids } = await startTree(true); // ignores SIGTERM: only the SIGKILL after the grace period stops it
    const first = stopProcessGroupOnce(p, { graceMs: 500, killMs: 5_000 });
    const second = stopProcessGroupOnce(p, { graceMs: 500, killMs: 5_000 }); // e.g. cleanup on SIGINT
    expect(second).toBe(first);
    expect(await second).toMatchObject({ stopped: true, forced: true, remaining: [] });
    expect(alive(pids.parent)).toBe(false);
    expect(alive(pids.child)).toBe(false);
  });

  it("is a no-op for a process that already exited or was never started", async () => {
    const p = startProcessGroup(process.execPath, ["-e", "process.exit(0)"], { stdio: "ignore" });
    await new Promise((r) => p.once("exit", r));
    expect(await stopProcessGroup(p)).toMatchObject({ stopped: true, forced: false });
    expect(await stopProcessGroup(null)).toMatchObject({ stopped: true });
  });

  it("a CLI call that times out rejects and leaves no process behind", async () => {
    const err = await runProcessGroup(process.execPath, ["-e", parentScript(true)], { timeoutMs: 500, stopGraceMs: 300 }).catch((e: Error & { output?: string }) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/timed out/);
    const pids = JSON.parse(String((err as Error & { output?: string }).output).split("\n").find((l) => l.startsWith("{")) ?? "") as { parent: number; child: number };
    expect(alive(pids.parent)).toBe(false);
    expect(alive(pids.child)).toBe(false);
  });

  it("tracks a running CLI group so an outside cleanup (e.g. on SIGINT) can stop it and everything it spawned", async () => {
    const track = new Set<ChildProcess>();
    const run = runProcessGroup(process.execPath, ["-e", parentScript(false)], { track, timeoutMs: 60_000, stopGraceMs: 300 }).catch((e: Error) => e);
    expect(track.size).toBe(1);
    const [child] = [...track];
    for (let i = 0; i < 300 && liveGroupMembers(child!.pid!).length < 2; i++) await new Promise((r) => setTimeout(r, 10));
    expect(liveGroupMembers(child!.pid!)).toHaveLength(2); // the CLI and its subprocess
    expect(await stopProcessGroup(child, { graceMs: 5_000 })).toMatchObject({ stopped: true, remaining: [] });
    expect(await run).toBeInstanceOf(Error); // the interrupted call rejects; the stage cannot mistake it for success
    expect(track.size).toBe(0);
    expect(liveGroupMembers(child!.pid!)).toEqual([]);
  });

  it("a failing CLI call rejects with its exit code; a successful one returns its output", async () => {
    await expect(runProcessGroup(process.execPath, ["-e", "process.exit(3)"])).rejects.toMatchObject({ code: 3 });
    await expect(runProcessGroup(process.execPath, ["-e", "console.log('ok')"])).resolves.toBe("ok\n");
  });
});
