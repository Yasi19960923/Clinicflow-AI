import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { PageHeader, StatusBadge } from "@/components/shared/page";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { addDaysToDateString, localInstant } from "@/features/appointments/availability";

export async function generateMetadata() {
  return { title: (await getTranslations("nav"))("calendar") };
}
const TZ = "Asia/Dubai";
type View = "day" | "week" | "month" | "agenda";
type Appt = { id: string; reference: string; starts_at: Date; ends_at: Date; status: string; contact: string; service: string; provider: string; color: string; branch: string };

const localDate = (d: Date) => new Date(d.getTime() + 4 * 3600_000).toISOString().slice(0, 10);
const localMinutes = (d: Date) => { const x = new Date(d.getTime() + 4 * 3600_000); return x.getUTCHours() * 60 + x.getUTCMinutes(); };
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePage("appointments:read");
  const locale = (await getLocale()) === "ar" ? "ar-AE" : "en-AE";
  const t = await getTranslations("calendar");
  const fmt = (dt: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { timeZone: TZ, ...o }).format(dt);
  const view: View = (["day", "week", "month", "agenda"] as const).includes(sp.view as View) ? (sp.view as View) : "week";
  const anchor = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : localDate(new Date());
  const branch = sp.branch && /^[0-9a-f-]{36}$/.test(sp.branch) ? sp.branch : null;
  let start = anchor, days = 1;
  if (view === "week") { start = addDaysToDateString(anchor, -weekday(anchor)); days = 7; }
  if (view === "month") { const first = `${anchor.slice(0, 7)}-01`; start = addDaysToDateString(first, -weekday(first)); days = 42; }
  if (view === "agenda") days = 14;
  const from = localInstant(start, 0, TZ), to = localInstant(addDaysToDateString(start, days), 0, TZ);
  const d = await withUser(ctx.userId, async (tx) => ({
    appts: await tx<Appt[]>`
      select a.id, a.reference, a.starts_at, a.ends_at, a.status, c.full_name as contact, s.name as service, p.display_name as provider, p.color, b.name as branch
      from appointments a join contacts c on c.id = a.contact_id join services s on s.id = a.service_id join providers p on p.id = a.provider_id join branches b on b.id = a.branch_id
      where a.organization_id = ${ctx.orgId} and a.starts_at >= ${from} and a.starts_at < ${to} and a.status <> 'CANCELLED' and (${branch}::uuid is null or a.branch_id = ${branch}::uuid)
      order by a.starts_at`,
    branches: await tx<{ id: string; name: string }[]>`select id, name from branches where organization_id = ${ctx.orgId} order by name`,
  }));
  const step = view === "day" ? 1 : view === "week" ? 7 : view === "agenda" ? 14 : 0;
  const prev = view === "month" ? `${addDaysToDateString(`${anchor.slice(0, 7)}-01`, -1).slice(0, 7)}-01` : addDaysToDateString(anchor, -step);
  const next = view === "month" ? `${addDaysToDateString(`${anchor.slice(0, 7)}-01`, 32).slice(0, 7)}-01` : addDaysToDateString(anchor, step);
  const href = (o: Record<string, string | null>) => { const n = new URLSearchParams(Object.entries({ view, date: anchor, branch, ...o }).filter(([, v]) => v) as [string, string][]); return `?${n.toString()}`; };
  const dates = Array.from({ length: days }, (_, i) => addDaysToDateString(start, i));
  const byDate = (date: string) => d.appts.filter((a) => localDate(a.starts_at) === date);
  const today = localDate(new Date());
  const HOUR_START = 8, HOUR_END = 22, PX = 48;

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={t("title")} description={t("description")} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" asChild><Link href={href({ date: prev })} aria-label={t("previous")}><ChevronLeft className="rtl:rotate-180" /></Link></Button>
          <Button variant="outline" size="sm" asChild><Link href={href({ date: today })}>{t("today")}</Link></Button>
          <Button variant="outline" size="icon-sm" asChild><Link href={href({ date: next })} aria-label={t("next")}><ChevronRight className="rtl:rotate-180" /></Link></Button>
        </div>
        <h2 className="text-sm font-semibold">{view === "month" ? fmt(localInstant(anchor, 720, TZ), { month: "long", year: "numeric" }) : `${fmt(localInstant(dates[0]!, 720, TZ), { day: "numeric", month: "short" })}${days > 1 ? ` – ${fmt(localInstant(dates[dates.length - 1]!, 720, TZ), { day: "numeric", month: "short", year: "numeric" })}` : ""}`}</h2>
        <div className="ms-auto inline-flex rounded-lg bg-muted p-1 text-xs" role="tablist" aria-label={t("view")}>
          {(["day", "week", "month", "agenda"] as const).map((v) => <Link key={v} role="tab" aria-selected={view === v} href={href({ view: v })} className={cn("rounded-md px-3 py-1.5", view === v ? "bg-card font-medium shadow-xs" : "text-muted-foreground")}>{t(`views.${v}`)}</Link>)}
        </div>
        <div className="flex flex-wrap gap-1 text-xs">
          <Link href={href({ branch: null })} aria-current={!branch ? "page" : undefined} className={cn("rounded-full border px-2.5 py-1", !branch ? "border-primary text-primary" : "border-border")}>{t("allBranches")}</Link>
          {d.branches.map((b) => <Link key={b.id} href={href({ branch: b.id })} aria-current={branch === b.id ? "page" : undefined} className={cn("rounded-full border px-2.5 py-1", branch === b.id ? "border-primary text-primary" : "border-border")}>{b.name}</Link>)}
        </div>
      </div>

      {(view === "day" || view === "week") && (
        <Card className="overflow-x-auto">
          <div className="grid min-w-[720px]" style={{ gridTemplateColumns: `56px repeat(${days}, minmax(0, 1fr))` }}>
            <div />
            {dates.map((dt) => <div key={dt} className={cn("border-b border-s border-border px-2 py-2 text-center text-xs", dt === today && "bg-accent-soft font-semibold text-primary")}>{fmt(localInstant(dt, 720, TZ), { weekday: "short", day: "numeric" })}</div>)}
            <div className="relative" style={{ height: (HOUR_END - HOUR_START) * PX }}>
              {Array.from({ length: HOUR_END - HOUR_START }, (_, i) => <div key={i} className="absolute end-1 text-[10px] text-muted-foreground tabular-nums" dir="ltr" style={{ top: i * PX - 6 }}>{String(HOUR_START + i).padStart(2, "0")}:00</div>)}
            </div>
            {dates.map((dt) => (
              <div key={dt} className="relative border-s border-border" style={{ height: (HOUR_END - HOUR_START) * PX }}>
                {Array.from({ length: HOUR_END - HOUR_START }, (_, i) => <div key={i} className="absolute inset-x-0 border-t border-border/60" style={{ top: i * PX }} />)}
                {byDate(dt).map((a) => {
                  const top = ((localMinutes(a.starts_at) - HOUR_START * 60) / 60) * PX;
                  const h = Math.max(22, ((a.ends_at.getTime() - a.starts_at.getTime()) / 3_600_000) * PX - 2);
                  return (
                    <Link key={a.id} href={`/appointments/${a.id}`} title={`${a.contact} · ${a.service} · ${a.provider}`} className="absolute inset-x-1 overflow-hidden rounded-md border-s-4 bg-card px-1.5 py-0.5 text-[11px] shadow-xs ring-1 ring-border hover:z-10 hover:ring-primary"
                      style={{ top, height: h, borderInlineStartColor: a.color }}>
                      <span className="block truncate font-medium">{fmt(a.starts_at, { hour: "2-digit", minute: "2-digit", hour12: false })} {a.contact}</span>
                      <span className="block truncate text-muted-foreground">{a.service}</span>
                    </Link>
                  );
                })}
              </div>
            ))}
          </div>
        </Card>
      )}

      {view === "month" && (
        <Card className="overflow-x-auto">
          <div className="grid min-w-[700px] grid-cols-7">
            {dates.slice(0, 7).map((w) => <div key={w} className="border-b border-border px-2 py-1.5 text-xs font-medium text-muted-foreground">{fmt(localInstant(w, 720, TZ), { weekday: "short" })}</div>)}
            {dates.map((dt) => {
              const list = byDate(dt);
              const inMonth = dt.slice(0, 7) === anchor.slice(0, 7);
              return (
                <div key={dt} className={cn("min-h-24 border-b border-e border-border p-1.5", !inMonth && "bg-muted/40 text-muted-foreground")}>
                  <Link href={href({ view: "day", date: dt })} className={cn("inline-flex size-6 items-center justify-center rounded-full text-xs", dt === today && "bg-primary text-primary-foreground")}>{fmt(localInstant(dt, 720, TZ), { day: "numeric" })}</Link>
                  <ul className="mt-1 space-y-0.5">
                    {list.slice(0, 3).map((a) => <li key={a.id}><Link href={`/appointments/${a.id}`} className="flex items-center gap-1 truncate text-[11px] hover:text-primary"><span className="size-1.5 shrink-0 rounded-full" style={{ background: a.color }} />{fmt(a.starts_at, { hour: "2-digit", minute: "2-digit", hour12: false })} {a.contact}</Link></li>)}
                    {list.length > 3 && <li><Link href={href({ view: "day", date: dt })} className="text-[11px] text-primary">{t("more", { n: list.length - 3 })}</Link></li>}
                  </ul>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {view === "agenda" && (
        <div className="grid gap-3">
          {dates.filter((dt) => byDate(dt).length > 0).map((dt) => (
            <Card key={dt} className="p-3">
              <h3 className="mb-2 text-sm font-semibold">{fmt(localInstant(dt, 720, TZ), { weekday: "long", day: "numeric", month: "long" })}</h3>
              <ul className="divide-y divide-border">{byDate(dt).map((a) => (
                <li key={a.id}><Link href={`/appointments/${a.id}`} className="flex items-center gap-3 py-2 text-sm hover:text-primary">
                  <span className="w-12 shrink-0 tabular-nums text-muted-foreground">{fmt(a.starts_at, { hour: "2-digit", minute: "2-digit", hour12: false })}</span>
                  <span className="size-2 shrink-0 rounded-full" style={{ background: a.color }} />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{a.contact} · {a.service}</span><span className="block truncate text-xs text-muted-foreground">{a.provider} · {a.branch}</span></span>
                  <StatusBadge value={a.status} />
                </Link></li>
              ))}</ul>
            </Card>
          ))}
          {d.appts.length === 0 && <p className="text-sm text-muted-foreground">{t("emptyAgenda")}</p>}
        </div>
      )}
    </div>
  );
}
