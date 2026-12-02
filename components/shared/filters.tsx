"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { NativeSelect, Input } from "@/components/ui/input";

export type Option = { value: string; label: string };

/** URL-driven filter bar (one row above charts). */
export function FilterBar({ branches, showChannel = true, showCategory = true }: { branches: Option[]; showChannel?: boolean; showCategory?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const range = params.get("range") ?? "30d";
  return (
    <div className="no-print mb-5 flex flex-wrap items-end gap-2" role="group" aria-label="Filters">
      <label className="grid gap-1 text-xs text-muted-foreground">Date range
        <NativeSelect value={range} onChange={(e) => set("range", e.target.value)} className="h-8 w-36">
          <option value="today">Today</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="90d">Last 90 days</option><option value="custom">Custom range</option>
        </NativeSelect>
      </label>
      {range === "custom" && (
        <>
          <label className="grid gap-1 text-xs text-muted-foreground">From<Input type="date" className="h-8 w-38" defaultValue={params.get("from") ?? ""} onChange={(e) => set("from", e.target.value)} /></label>
          <label className="grid gap-1 text-xs text-muted-foreground">To<Input type="date" className="h-8 w-38" defaultValue={params.get("to") ?? ""} onChange={(e) => set("to", e.target.value)} /></label>
        </>
      )}
      <label className="grid gap-1 text-xs text-muted-foreground">Branch
        <NativeSelect value={params.get("branch") ?? ""} onChange={(e) => set("branch", e.target.value)} className="h-8 w-40">
          <option value="">All branches</option>{branches.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
        </NativeSelect>
      </label>
      {showChannel && (
        <label className="grid gap-1 text-xs text-muted-foreground">Channel
          <NativeSelect value={params.get("channel") ?? ""} onChange={(e) => set("channel", e.target.value)} className="h-8 w-36">
            <option value="">All channels</option>{["WHATSAPP", "WEBSITE", "EMAIL", "INSTAGRAM", "FACEBOOK"].map((c) => <option key={c} value={c}>{c.charAt(0) + c.slice(1).toLowerCase()}</option>)}
          </NativeSelect>
        </label>
      )}
      {showCategory && (
        <label className="grid gap-1 text-xs text-muted-foreground">Service category
          <NativeSelect value={params.get("category") ?? ""} onChange={(e) => set("category", e.target.value)} className="h-8 w-40">
            <option value="">All categories</option>{["DERMATOLOGY", "AESTHETIC", "LASER", "SKIN_CARE", "DENTAL", "GENERAL"].map((c) => <option key={c} value={c}>{c.replace("_", " ").toLowerCase()}</option>)}
          </NativeSelect>
        </label>
      )}
    </div>
  );
}
