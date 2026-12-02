"use client";
import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Input, NativeSelect } from "@/components/ui/input";

export function InboxSearch() {
  const t = useTranslations("inbox");
  const ts = useTranslations("status");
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
      <Input aria-label={t("searchLabel")} placeholder={t("searchPlaceholder")} value={q} onChange={(e) => setQ(e.target.value)} className="h-8" />
      <div className="flex gap-2">
        <NativeSelect aria-label={t("statusFilter")} className="h-8 text-xs" value={params.get("status") ?? ""} onChange={(e) => set("status", e.target.value)}>
          <option value="">{t("activeFilter")}</option>{["OPEN", "WAITING_FOR_CUSTOMER", "HUMAN_HANDOVER", "ASSIGNED", "RESOLVED", "ARCHIVED"].map((s) => <option key={s} value={s}>{ts(s)}</option>)}
        </NativeSelect>
        <label className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><input type="checkbox" checked={params.get("mine") === "1"} onChange={(e) => set("mine", e.target.checked ? "1" : "")} />{t("mine")}</label>
      </div>
    </div>
  );
}
