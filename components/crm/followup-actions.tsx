"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { mutate } from "@/lib/api/client";
import { Button } from "@/components/ui/button";

export function FollowUpActions({ id, status }: { id: string; status: string }) {
  const t = useTranslations("followUps");
  const router = useRouter();
  const act = async (action: string, s: string) => { if (await mutate(`/api/follow-ups/${id}`, { action }, { method: "PATCH", success: s })) router.refresh(); };
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {status === "PENDING_APPROVAL" && <Button size="sm" onClick={() => act("approve", t("approvedToast"))}>{t("approve")}</Button>}
      {["SCHEDULED", "PENDING_APPROVAL"].includes(status) && <Button size="sm" variant="outline" onClick={() => act("complete", t("doneToast"))}>{t("markDone")}</Button>}
      {["FAILED", "SKIPPED"].includes(status) && <Button size="sm" variant="outline" onClick={() => act("retry", t("retryToast"))}>{t("retry")}</Button>}
      {["SCHEDULED", "PENDING_APPROVAL", "FAILED"].includes(status) && <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(t("cancelConfirm"))) act("cancel", t("cancelToast")); }}>{t("cancel")}</Button>}
    </div>
  );
}
