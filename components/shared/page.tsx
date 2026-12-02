import * as React from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { statusLabeler } from "@/lib/i18n/labels";
import { Badge } from "@/components/ui/badge";

export function PageHeader({ title, description, actions, synthetic }: { title: string; description?: string; actions?: React.ReactNode; synthetic?: boolean }) {
  const t = useTranslations("common");
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {synthetic && <Badge tone="info">{t("syntheticData")}</Badge>}
        </div>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, description, action, className }: { icon?: React.ReactNode; title: string; description?: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border px-6 py-10 text-center", className)}>
      {icon && <div className="mb-1 text-muted-foreground [&_svg]:size-8">{icon}</div>}
      <p className="text-sm font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-4 text-sm text-danger">{message}</div>
  );
}

const TONES: Record<string, "neutral" | "primary" | "success" | "warning" | "danger" | "info"> = {
  NEW: "info", CONTACTED: "neutral", QUALIFIED: "primary", APPOINTMENT_REQUESTED: "warning", BOOKED: "success", ATTENDED: "success", CONVERTED: "success", LOST: "danger",
  REQUESTED: "warning", PENDING_CONFIRMATION: "warning", CONFIRMED: "success", CHECKED_IN: "info", COMPLETED: "neutral", CANCELLED: "danger", NO_SHOW: "danger",
  OPEN: "info", WAITING_FOR_CUSTOMER: "neutral", HUMAN_HANDOVER: "warning", ASSIGNED: "primary", RESOLVED: "success", ARCHIVED: "neutral",
  PENDING: "warning", PROCESSING: "info", SUCCEEDED: "success", FAILED: "danger", DEAD_LETTER: "danger", SKIPPED: "neutral", RUNNING: "info",
  SCHEDULED: "info", PENDING_APPROVAL: "warning", SENT: "success",
  NOT_CONFIGURED: "neutral", DEMO_MODE: "info", CONNECTED: "success", DEGRADED: "warning", ERROR: "danger",
  DRAFT: "neutral", IN_REVIEW: "warning", PUBLISHED: "success",
  LOW: "neutral", MEDIUM: "warning", HIGH: "success", URGENT: "danger", NORMAL: "neutral",
  SIMULATED: "info", SYNCED: "success", QUEUED: "neutral", DELIVERED: "success", READ: "success", INDEXED: "success", NOT_INDEXED: "neutral",
  REPLIED: "success", HANDOVER: "warning", REFUSED: "danger", BLOCKED_BY_POLICY: "danger", BUDGET_EXCEEDED: "warning", AI_DISABLED: "neutral",
};

export function StatusBadge({ value, className }: { value: string; className?: string }) {
  const label = statusLabeler(useTranslations("status"));
  return <Badge tone={TONES[value] ?? "neutral"} className={className}>{label(value)}</Badge>;
}

export function formatDateTime(d: Date | string | null | undefined, locale: "en" | "ar" = "en", opts: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" }) {
  if (!d) return "—";
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-AE" : "en-AE", { timeZone: "Asia/Dubai", ...opts }).format(new Date(d));
}

export function relativeTime(d: Date | string | null | undefined, locale: "en" | "ar" = "en"): string {
  if (!d) return "—";
  const diff = (Date.now() - new Date(d).getTime()) / 1000;
  const abs = Math.abs(diff);
  const fmt = new Intl.RelativeTimeFormat(locale === "ar" ? "ar-AE" : "en", { numeric: "auto" });
  if (abs < 60) return fmt.format(-Math.round(diff), "second");
  if (abs < 3600) return fmt.format(-Math.round(diff / 60), "minute");
  if (abs < 86400) return fmt.format(-Math.round(diff / 3600), "hour");
  return fmt.format(-Math.round(diff / 86400), "day");
}
