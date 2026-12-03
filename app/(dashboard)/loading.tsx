import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/misc";

export default function Loading() {
  const t = useTranslations("common");
  return (
    <div className="mx-auto grid max-w-7xl gap-4" aria-busy="true" aria-label={t("loading")}>
      <Skeleton className="h-8 w-56" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      <Skeleton className="h-72" />
    </div>
  );
}
