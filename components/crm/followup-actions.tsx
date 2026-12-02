"use client";
import { useRouter } from "next/navigation";
import { mutate } from "@/lib/api/client";
import { Button } from "@/components/ui/button";

export function FollowUpActions({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const act = async (action: string, s: string) => { if (await mutate(`/api/follow-ups/${id}`, { action }, { method: "PATCH", success: s })) router.refresh(); };
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {status === "PENDING_APPROVAL" && <Button size="sm" onClick={() => act("approve", "Approved — will send when due")}>Approve</Button>}
      {["SCHEDULED", "PENDING_APPROVAL"].includes(status) && <Button size="sm" variant="outline" onClick={() => act("complete", "Marked done")}>Mark done</Button>}
      {["FAILED", "SKIPPED"].includes(status) && <Button size="sm" variant="outline" onClick={() => act("retry", "Rescheduled now")}>Retry</Button>}
      {["SCHEDULED", "PENDING_APPROVAL", "FAILED"].includes(status) && <Button size="sm" variant="ghost" onClick={() => { if (window.confirm("Cancel this follow-up?")) act("cancel", "Follow-up cancelled"); }}>Cancel</Button>}
    </div>
  );
}
