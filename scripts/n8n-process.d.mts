/** Types for scripts/n8n-process.mjs (plain ESM, imported by the n8n verifier and by unit tests). */
import type { ChildProcess, SpawnOptions } from "node:child_process";
export declare function startProcessGroup(bin: string, args: string[], options?: SpawnOptions): ChildProcess;
export declare function liveGroupMembers(pgid: number): number[];
export declare function stopProcessGroup(
  child: ChildProcess | null | undefined,
  options?: { graceMs?: number; killMs?: number },
): Promise<{ stopped: boolean; forced: boolean; remaining: number[] }>;
export declare function stopProcessGroupOnce(
  child: ChildProcess | null | undefined,
  options?: { graceMs?: number; killMs?: number },
): Promise<{ stopped: boolean; forced: boolean; remaining: number[] }>;
export declare function runProcessGroup(bin: string, args: string[], options?: { env?: NodeJS.ProcessEnv; timeoutMs?: number; stopGraceMs?: number; track?: Set<ChildProcess> }): Promise<string>;
