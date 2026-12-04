/**
 * Process-group lifecycle for local verification tools (used by scripts/n8n-e2e-verify.mjs; tested in
 * tests/unit/n8n-process.test.ts). A child is started as the leader of its own process group, so stopping it also
 * stops everything it spawned (n8n starts task-runner subprocesses), and stopping waits until the group is gone.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Starts `bin args` as the leader of a new process group. */
export function startProcessGroup(bin, args, options = {}) {
  return spawn(bin, args, { ...options, detached: true });
}

/** Live (non-zombie) members of process group `pgid`. Uses /proc on Linux, else a signal-0 probe of the group. */
export function liveGroupMembers(pgid) {
  try {
    const members = [];
    for (const entry of readdirSync("/proc")) {
      if (!/^\d+$/.test(entry)) continue;
      let stat;
      try { stat = readFileSync(`/proc/${entry}/stat`, "utf8"); } catch { continue; }
      // Format: pid (comm) state ppid pgrp ...; comm may contain spaces/parentheses, so parse after the last ')'.
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (Number(fields[2]) === pgid && fields[0] !== "Z" && fields[0] !== "X") members.push(Number(entry));
    }
    return members;
  } catch {
    try { process.kill(-pgid, 0); return [pgid]; } catch (err) { return err?.code === "EPERM" ? [pgid] : []; }
  }
}

const exited = (child) => child.exitCode !== null || child.signalCode !== null;

/**
 * SIGTERM to the whole group, wait up to `graceMs` for the leader to exit and the group to empty, then SIGKILL the
 * group and wait up to `killMs`. Resolves with whether everything is gone; never throws.
 */
export async function stopProcessGroup(child, { graceMs = 30_000, killMs = 10_000 } = {}) {
  if (!child?.pid) return { stopped: true, forced: false, remaining: [] };
  const pgid = child.pid;
  const leaderExit = exited(child) ? Promise.resolve() : new Promise((resolve) => child.once("exit", resolve));
  const gone = () => exited(child) && liveGroupMembers(pgid).length === 0;
  // Wake early when the leader exits, but once it has exited always wait a real 100 ms between /proc scans: racing an
  // already-resolved promise settles as a microtask, which would busy-loop and starve timers and signal handlers.
  const waitGone = async (ms) => {
    const end = Date.now() + ms;
    while (!gone() && Date.now() < end) await (exited(child) ? sleep(100) : Promise.race([leaderExit, sleep(100)]));
    return gone();
  };
  if (liveGroupMembers(pgid).length) { try { process.kill(-pgid, "SIGTERM"); } catch { /* already gone */ } }
  if (await waitGone(graceMs)) return { stopped: true, forced: false, remaining: [] };
  try { process.kill(-pgid, "SIGKILL"); } catch { /* already gone */ }
  const stopped = await waitGone(killMs);
  return { stopped, forced: true, remaining: liveGroupMembers(pgid) };
}

const pendingStops = new WeakMap();
/**
 * stopProcessGroup, shared per child: every caller (e.g. the stage's own shutdown and a signal-triggered cleanup that
 * arrives meanwhile) awaits the same shutdown, including its SIGKILL escalation, instead of treating a shutdown that is
 * still in progress as done. The first caller's options apply.
 */
export function stopProcessGroupOnce(child, options) {
  if (!child) return stopProcessGroup(child, options);
  let pending = pendingStops.get(child);
  if (!pending) { pending = stopProcessGroup(child, options); pendingStops.set(child, pending); }
  return pending;
}

/**
 * Runs a short-lived command in its own process group, collecting output. On timeout the whole group is stopped and
 * the promise rejects; the group is always gone when this settles. With `track` (a Set), the running child is in the
 * set until then, so a caller's cleanup (e.g. on SIGINT) can stop groups that are still in flight.
 */
export async function runProcessGroup(bin, args, { env, timeoutMs = 300_000, stopGraceMs = 5_000, track } = {}) {
  const child = startProcessGroup(bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  track?.add(child);
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { out += d; });
  let result;
  try {
    result = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
      child.once("error", (error) => { clearTimeout(timer); resolve({ error }); });
      child.once("exit", (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
    });
    await stopProcessGroup(child, { graceMs: stopGraceMs });
  } finally {
    track?.delete(child);
  }
  if (result.error) throw result.error;
  if (result.timedOut) throw Object.assign(new Error(`${args[0] ?? bin} timed out after ${timeoutMs} ms`), { output: out });
  if (result.code !== 0) throw Object.assign(new Error(`${args[0] ?? bin} failed (exit ${result.code ?? result.signal})`), { output: out, code: result.code });
  return out;
}
