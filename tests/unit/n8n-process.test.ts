import { afterEach, describe, expect, it } from "vitest";
import type { ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { liveGroupMembers, runProcessGroup, startProcessGroup, stopProcessGroup } from "../../scripts/n8n-process.mjs";

// Real processes: a stand-in for `n8n start` that spawns a long-lived subprocess (like n8n's task runner) and reports
// both pids, optionally ignoring SIGTERM (a hung shutdown).
const parentScript = (ignoreTerm: boolean) => `
  const { spawn } = require("node:child_process");
  ${ignoreTerm ? 'process.on("SIGTERM", () => {});' : ""}
  const kid = spawn(process.execPath, ["-e", ${JSON.stringify(`${ignoreTerm ? 'process.on("SIGTERM", () => {});' : ""} setInterval(() => {}, 1000);`)}], { stdio: "ignore" });
  console.log(JSON.stringify({ parent: process.pid, child: kid.pid }));
  setInterval(() => {}, 1000);
`;

const started: ChildProcess[] = [];
async function startTree(ignoreTerm: boolean) {
  const p = startProcessGroup(process.execPath, ["-e", parentScript(ignoreTerm)], { stdio: ["ignore", "pipe", "ignore"] });
  started.push(p);
  const pids = await new Promise<{ parent: number; child: number }>((resolve, reject) => {
    let buf = "";
    p.stdout!.on("data", (d) => { buf += d; if (buf.includes("\n")) resolve(JSON.parse(buf.slice(0, buf.indexOf("\n")))); });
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
    const pids = JSON.parse(String((err as Error & { output?: string }).output).split("\n")[0] ?? "") as { parent: number; child: number };
    expect(alive(pids.parent)).toBe(false);
    expect(alive(pids.child)).toBe(false);
  });

  it("a failing CLI call rejects with its exit code; a successful one returns its output", async () => {
    await expect(runProcessGroup(process.execPath, ["-e", "process.exit(3)"])).rejects.toMatchObject({ code: 3 });
    await expect(runProcessGroup(process.execPath, ["-e", "console.log('ok')"])).resolves.toBe("ok\n");
  });
});
