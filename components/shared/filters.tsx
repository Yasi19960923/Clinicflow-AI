"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { NativeSelect, Input } from "@/components/ui/input";
import { enumLabeler } from "@/lib/i18n/labels";

export type Option = { value: string; label: string };

/** URL-driven filter bar (one row above charts). */
export function FilterBar({ branches, showChannel = true, showCategory = true }: { branches: Option[]; showChannel?: boolean; showCategory?: boolean }) {
  const t = useTranslations("filters");
  const label = enumLabeler(useTranslations("enums"));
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
    <div className="no-print mb-5 flex flex-wrap items-end gap-2" role="group" aria-label={t("label")}>
      <label className="grid gap-1 text-xs text-muted-foreground">{t("dateRange")}
        <NativeSelect value={range} onChange={(e) => set("range", e.target.value)} className="h-8 w-36">
          <option value="today">{t("today")}</option><option value="7d">{t("last7")}</option><option value="30d">{t("last30")}</option><option value="90d">{t("last90")}</option><option value="custom">{t("custom")}</option>
        </NativeSelect>
      </label>
      {range === "custom" && (
        <>
          <label className="grid gap-1 text-xs text-muted-foreground">{t("from")}<Input type="date" className="h-8 w-38" defaultValue={params.get("from") ?? ""} onChange={(e) => set("from", e.target.value)} /></label>
          <label className="grid gap-1 text-xs text-muted-foreground">{t("to")}<Input type="date" className="h-8 w-38" defaultValue={params.get("to") ?? ""} onChange={(e) => set("to", e.target.value)} /></label>
        </>
      )}
      <label className="grid gap-1 text-xs text-muted-foreground">{t("branch")}
        <NativeSelect value={params.get("branch") ?? ""} onChange={(e) => set("branch", e.target.value)} className="h-8 w-40">
          <option value="">{t("allBranches")}</option>{branches.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
        </NativeSelect>
      </label>
      {showChannel && (
        <label className="grid gap-1 text-xs text-muted-foreground">{t("channel")}
          <NativeSelect value={params.get("channel") ?? ""} onChange={(e) => set("channel", e.target.value)} className="h-8 w-36">
            <option value="">{t("allChannels")}</option>{["WHATSAPP", "WEBSITE", "EMAIL", "INSTAGRAM", "FACEBOOK"].map((c) => <option key={c} value={c}>{label("channel", c)}</option>)}
          </NativeSelect>
        </label>
      )}
      {showCategory && (
        <label className="grid gap-1 text-xs text-muted-foreground">{t("category")}
          <NativeSelect value={params.get("category") ?? ""} onChange={(e) => set("category", e.target.value)} className="h-8 w-40">
            <option value="">{t("allCategories")}</option>{["DERMATOLOGY", "AESTHETIC", "LASER", "SKIN_CARE", "DENTAL", "GENERAL"].map((c) => <option key={c} value={c}>{label("category", c)}</option>)}
          </NativeSelect>
        </label>
      )}
    </div>
  );
}
