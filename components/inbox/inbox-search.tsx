"use client";
import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Input, NativeSelect } from "@/components/ui/input";

export function InboxSearch() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [q, setQ] = React.useState(params.get("q") ?? "");
  const set = (k: string, v: string) => { const n = new URLSearchParams(params.toString()); if (v) n.set(k, v); else n.delete(k); router.replace(`${pathname}?${n.toString()}`); };
  React.useEffect(() => { const t = setTimeout(() => { if ((params.get("q") ?? "") !== q) set("q", q); }, 300); return () => clearTimeout(t); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  // Keep the list fresh (Realtime fallback).
  React.useEffect(() => { const id = setInterval(() => router.refresh(), 20_000); return () => clearInterval(id); }, [router]);
  return (
    <div className="grid gap-2">
      <Input aria-label="Search conversations" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} className="h-8" />
      <div className="flex gap-2">
        <NativeSelect aria-label="Status filter" className="h-8 text-xs" value={params.get("status") ?? ""} onChange={(e) => set("status", e.target.value)}>
          <option value="">Active (not archived)</option><option value="OPEN">Open</option><option value="WAITING_FOR_CUSTOMER">Waiting for customer</option><option value="HUMAN_HANDOVER">Human handover</option><option value="ASSIGNED">Assigned</option><option value="RESOLVED">Resolved</option><option value="ARCHIVED">Archived</option>
        </NativeSelect>
        <label className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><input type="checkbox" checked={params.get("mine") === "1"} onChange={(e) => set("mine", e.target.checked ? "1" : "")} />Mine</label>
      </div>
    </div>
  );
}
