import { NextResponse } from "next/server";
import { z } from "zod";
import { authed, ok, parseQuery } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { forbidden } from "@/lib/api/errors";
import { getAiStats, getAutomationStats, getBreakdowns, getKpis, getSeries, rangeFromPreset } from "@/features/analytics/queries";
import { toCsv } from "@/lib/validations/csv";
import { writeAudit } from "@/features/audit/log";

const q = z.object({ range: z.string().optional(), from: z.string().optional(), to: z.string().optional(), branch: z.string().uuid().optional(), channel: z.string().max(20).optional(), category: z.string().max(20).optional(), format: z.enum(["json", "csv"]).default("json") });

export const GET = authed({ permission: "analytics:view" }, async (req, ctx) => {
  const p = parseQuery(req, q);
  const r = rangeFromPreset(p.range, new Date(), { from: p.from, to: p.to });
  const f = { from: r.from, to: r.to, branchId: p.branch ?? null, channel: p.channel ?? null, category: p.category ?? null };
  const data = await withUser(ctx.userId, async (tx) => {
    const [kpis, series, breakdowns, automation, ai] = await Promise.all([getKpis(tx, ctx.orgId, f), getSeries(tx, ctx.orgId, f), getBreakdowns(tx, ctx.orgId, f), getAutomationStats(tx, ctx.orgId, f), getAiStats(tx, ctx.orgId, f)]);
    if (p.format === "csv") await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "analytics.exported", "report", null, { range: r.preset }, ctx.correlationId);
    return { range: { from: r.from, to: r.to, preset: r.preset }, kpis: { ...kpis, raw: undefined }, series, breakdowns, automation, ai };
  });
  if (p.format === "csv") {
    if (!can(ctx.role, "analytics:export")) throw forbidden();
    const k = data.kpis;
    const csv = toCsv(["metric", "value"], [
      ["range_from", data.range.from], ["range_to", data.range.to], ["total_leads", k.totalLeads], ["qualified_leads", k.qualifiedLeads], ["appointments_booked", k.appointmentsBooked],
      ["completed_appointments", k.completedAppointments], ["lead_to_booking_conversion", k.leadToBookingConversion], ["no_show_rate", k.noShowRate], ["cancellation_rate", k.cancellationRate],
      ["ai_resolution_rate", k.aiResolutionRate], ["handover_rate", k.handoverRate], ["automation_success_rate", k.automationSuccessRate], ["avg_first_response_seconds", k.avgFirstResponseSeconds],
      ...data.series.map((s) => [`leads_${s.day}`, s.leads]), ...data.breakdowns.bySource.map((s) => [`source_${s.label}`, s.value]),
    ]);
    return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="clinicflow-report-${r.preset}.csv"` } });
  }
  return ok(data);
});
