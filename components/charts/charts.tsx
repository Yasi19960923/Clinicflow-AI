"use client";
import * as React from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Table2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

/** Categorical slots in fixed order (never cycled). Color follows the entity, not its rank. */
export const SERIES = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--chart-6)"];

function TooltipBox({ active, payload, label, valueSuffix }: { active?: boolean; payload?: Array<{ name: string; value: number; color: string }>; label?: string; valueSuffix?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div data-testid="chart-tooltip" className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-md">
      {label && <p className="mb-1 font-medium text-foreground">{label}</p>}
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2 text-muted-foreground">
          <span className="size-2 rounded-full" style={{ background: p.color }} aria-hidden />
          <span>{p.name}</span><span className="ms-auto font-medium tabular-nums text-foreground">{p.value}{valueSuffix}</span>
        </p>
      ))}
    </div>
  );
}

/** Chart frame with an always-available table view (accessible text alternative). */
export function ChartFrame({ title, description, table, children, className, legend }: { title: string; description?: string; table: { columns: string[]; rows: Array<Array<string | number>> }; children: React.ReactNode; className?: string; legend?: Array<{ label: string; color: string }> }) {
  const t = useTranslations("charts");
  const [showTable, setShowTable] = React.useState(false);
  const id = React.useId();
  return (
    <figure className={cn("flex flex-col gap-2", className)} aria-labelledby={`${id}-t`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <figcaption id={`${id}-t`} className="text-sm font-semibold">{title}</figcaption>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        <button type="button" onClick={() => setShowTable((s) => !s)} aria-pressed={showTable} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted">
          <Table2 className="size-3.5" aria-hidden />{showTable ? t("chart") : t("table")}
        </button>
      </div>
      {legend && legend.length >= 2 && (
        <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground" aria-label={t("legend")}>
          {legend.map((l) => <li key={l.label} className="flex items-center gap-1.5"><span className="h-0.5 w-3 rounded" style={{ background: l.color }} aria-hidden />{l.label}</li>)}
        </ul>
      )}
      {showTable ? (
        <div className="max-h-64 overflow-auto rounded-md border border-border">
          <table className="w-full text-xs">
            <thead className="bg-muted/60 text-muted-foreground"><tr>{table.columns.map((c) => <th key={c} scope="col" className="px-2 py-1.5 text-start font-medium">{c}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i} className="border-t border-border">{r.map((v, j) => <td key={j} className="px-2 py-1 tabular-nums">{v}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        // Visual chart: hidden from assistive technology (the table view above is the accessible alternative) but still
        // pointer-interactive for hover/touch tooltips. Not `inert` — that would also block pointer events. Keyboard focus is
        // kept out by `accessibilityLayer={false}` on the Recharts charts (no tabindex on the SVG); covered by charts.spec.ts.
        <div aria-hidden="true">{children}</div>
      )}
    </figure>
  );
}

export function TrendChart({ data, series, height = 220 }: { data: Array<Record<string, string | number>>; series: Array<{ key: string; label: string; color: string }>; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} accessibilityLayer={false}>
        <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} minTickGap={24} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} width={40} />
        <Tooltip content={<TooltipBox />} cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }} />
        {series.map((s) => (
          <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} fill={s.color} fillOpacity={0.08} dot={false} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }} />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

/** Single-measure horizontal bars: one hue (magnitude, not identity) with direct value labels. */
export function BarList({ data, color = "var(--chart-1)", format = (v: number) => String(v) }: { data: Array<{ label: string; value: number }>; color?: string; format?: (v: number) => string }) {
  const t = useTranslations("charts");
  const max = Math.max(1, ...data.map((d) => d.value));
  if (data.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">{t("noData")}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {data.map((d) => (
        <li key={d.label} className="group grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2 text-xs" title={`${d.label}: ${format(d.value)}`}>
          <span className="truncate text-muted-foreground">{d.label}</span>
          <span className="h-2 rounded-full bg-muted"><span className="block h-2 rounded-full transition-[width] group-hover:opacity-80" style={{ width: `${(d.value / max) * 100}%`, background: color }} /></span>
          <span className="w-10 text-end font-medium tabular-nums">{format(d.value)}</span>
        </li>
      ))}
    </ul>
  );
}

export function ColumnChart({ data, height = 200, color = "var(--chart-3)" }: { data: Array<{ label: string; value: number }>; height?: number; color?: string }) {
  const t = useTranslations("charts");
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barCategoryGap={6} accessibilityLayer={false}>
        <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} interval={0} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} width={40} />
        <Tooltip content={<TooltipBox />} cursor={{ fill: "var(--muted)" }} />
        <Bar dataKey="value" name={t("count")} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false}>
          {data.map((d) => <Cell key={d.label} fill={color} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Two-part composition shown as a single stacked bar with direct labels (avoids pie-angle reading). */
export function SplitBar({ parts }: { parts: Array<{ label: string; value: number; color: string }> }) {
  const t = useTranslations("charts");
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (total === 0) return <p className="py-4 text-center text-sm text-muted-foreground">{t("noData")}</p>;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full">
        {parts.filter((p) => p.value > 0).map((p) => <span key={p.label} title={`${p.label}: ${p.value}`} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)}
      </div>
      <ul className="flex flex-wrap gap-4 text-xs">
        {parts.map((p) => <li key={p.label} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: p.color }} aria-hidden /><span className="text-muted-foreground">{p.label}</span><span className="font-medium tabular-nums">{p.value} ({Math.round((p.value / total) * 100)}%)</span></li>)}
      </ul>
    </div>
  );
}
