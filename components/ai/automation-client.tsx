"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Play, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { api, mutate, type ApiError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/input";

export function RunDueJobsButton() {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  return <Button loading={pending} onClick={async () => {
    setPending(true);
    try { const r = await api<{ claimed: number; succeeded: number; skipped: number; failed: number; deadLettered: number; scheduled: number }>("/api/automations/run", { method: "POST", body: {} });
      toast.success(`Processed ${r.claimed} due job(s): ${r.succeeded} succeeded, ${r.skipped} skipped, ${r.failed} failed (retry scheduled), ${r.deadLettered} dead-lettered.`); router.refresh(); }
    catch (e) { toast.error((e as ApiError).message); } finally { setPending(false); }
  }}><Play />Run due jobs now</Button>;
}

export function RetryButton({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  return <Button size="sm" variant="outline" loading={pending} onClick={async () => { setPending(true); if (await mutate(`/api/automations/${jobId}/retry`, {}, { success: "Job retried" })) router.refresh(); setPending(false); }}><RotateCcw />Retry</Button>;
}

export function WorkflowControls({ id, enabled, executor, canConfigure }: { id: string; enabled: boolean; executor: string; canConfigure: boolean }) {
  const router = useRouter();
  const patch = async (body: Record<string, unknown>, s: string) => { if (await mutate(`/api/automations/${id}`, body, { method: "PATCH", success: s })) router.refresh(); };
  return (
    <div className="flex items-center gap-2">
      <NativeSelect aria-label="Executor" className="h-7 w-28 text-xs" value={executor} disabled={!canConfigure} onChange={(e) => patch({ executor: e.target.value }, `Executor set to ${e.target.value}`)}><option value="BUILT_IN">Built-in</option><option value="N8N">n8n</option></NativeSelect>
      <Switch aria-label="Workflow enabled" checked={enabled} disabled={!canConfigure} onCheckedChange={(v) => patch({ isEnabled: v }, v ? "Workflow enabled" : "Workflow disabled")} />
    </div>
  );
}
