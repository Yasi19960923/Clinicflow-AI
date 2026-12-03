"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Play, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { enumLabeler } from "@/lib/i18n/labels";
import { api, mutate, toastError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function RunDueJobsButton() {
  const t = useTranslations("automations");
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  return <Button loading={pending} onClick={async () => {
    setPending(true);
    try { const r = await api<{ claimed: number; succeeded: number; skipped: number; failed: number; deadLettered: number; scheduled: number }>("/api/automations/run", { method: "POST", body: {} });
      toast.success(t("runResult", { claimed: r.claimed, succeeded: r.succeeded, skipped: r.skipped, failed: r.failed, dead: r.deadLettered })); router.refresh(); }
    catch (e) { toastError(e); } finally { setPending(false); }
  }}><Play />{t("runNow")}</Button>;
}

export function RetryButton({ jobId }: { jobId: string }) {
  const t = useTranslations("automations");
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  return <Button size="sm" variant="outline" loading={pending} onClick={async () => { setPending(true); if (await mutate(`/api/automations/${jobId}/retry`, {}, { success: t("retried") })) router.refresh(); setPending(false); }}><RotateCcw />{t("retry")}</Button>;
}

/**
 * Executor selector. `n8nRole` says what the workflow's n8n counterpart does (features/automations/executor-policy.ts):
 * only a JOB_EXECUTOR workflow can make n8n its authoritative executor. For the others the n8n option is disabled (the
 * server and database reject it too), but a row that is already set to n8n can always be switched back to Built-in.
 */
export function WorkflowControls({ id, enabled, executor, canConfigure, n8nRole }: { id: string; enabled: boolean; executor: string; canConfigure: boolean; n8nRole: "JOB_EXECUTOR" | "SCHEDULER_TRIGGER" | "INBOUND_WEBHOOK" }) {
  const t = useTranslations("automations");
  const label = enumLabeler(useTranslations("enums"));
  const router = useRouter();
  const patch = async (body: Record<string, unknown>, s: string) => { if (await mutate(`/api/automations/${id}`, body, { method: "PATCH", success: s })) router.refresh(); };
  const n8nSupported = n8nRole === "JOB_EXECUTOR";
  const misconfigured = executor === "N8N" && !n8nSupported;
  const hintId = `wf-executor-hint-${id}`;
  const hint = misconfigured ? t("n8nMisconfigured") : n8nRole === "SCHEDULER_TRIGGER" ? t("n8nSchedulerTrigger") : n8nRole === "INBOUND_WEBHOOK" ? t("n8nInboundWebhook") : null;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <NativeSelect aria-label={t("executor")} aria-describedby={hint ? hintId : undefined} aria-invalid={misconfigured || undefined} className={cn("h-7 w-32 text-xs", misconfigured && "border-danger")} value={executor} disabled={!canConfigure} onChange={(e) => patch({ executor: e.target.value }, t("executorSet", { executor: label("executor", e.target.value) }))}>
          <option value="BUILT_IN">{label("executor", "BUILT_IN")}</option>
          <option value="N8N" disabled={!n8nSupported}>{n8nSupported ? label("executor", "N8N") : t("n8nUnsupportedOption")}</option>
        </NativeSelect>
        <Switch aria-label={t("workflowEnabled")} checked={enabled} disabled={!canConfigure} onCheckedChange={(v) => patch({ isEnabled: v }, v ? t("enabledToast") : t("disabledToast"))} />
      </div>
      {hint && <p id={hintId} className={cn("max-w-60 text-xs", misconfigured ? "text-danger" : "text-muted-foreground")}>{hint}</p>}
    </div>
  );
}
