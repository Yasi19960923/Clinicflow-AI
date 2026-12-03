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

/** `n8nSupported` is false for scheduler workflows (built-in executor only; the server rejects N8N for them too). */
export function WorkflowControls({ id, enabled, executor, canConfigure, n8nSupported }: { id: string; enabled: boolean; executor: string; canConfigure: boolean; n8nSupported: boolean }) {
  const t = useTranslations("automations");
  const label = enumLabeler(useTranslations("enums"));
  const router = useRouter();
  const patch = async (body: Record<string, unknown>, s: string) => { if (await mutate(`/api/automations/${id}`, body, { method: "PATCH", success: s })) router.refresh(); };
  return (
    <div className="flex items-center gap-2">
      <NativeSelect aria-label={t("executor")} className="h-7 w-28 text-xs" value={executor} disabled={!canConfigure} title={n8nSupported ? undefined : t("builtInOnly")} onChange={(e) => patch({ executor: e.target.value }, t("executorSet", { executor: label("executor", e.target.value) }))}><option value="BUILT_IN">{label("executor", "BUILT_IN")}</option><option value="N8N" disabled={!n8nSupported}>{label("executor", "N8N")}</option></NativeSelect>
      <Switch aria-label={t("workflowEnabled")} checked={enabled} disabled={!canConfigure} onCheckedChange={(v) => patch({ isEnabled: v }, v ? t("enabledToast") : t("disabledToast"))} />
    </div>
  );
}
