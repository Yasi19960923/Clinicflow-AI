import { NextResponse } from "next/server";
import { authed, parseQuery } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { listLeads, leadListQuery } from "@/features/leads/queries";
import { toCsv } from "@/lib/validations/csv";
import { writeAudit } from "@/features/audit/log";

/** Authorized, audited CSV export (formula-injection safe). Max 5,000 rows. */
export const GET = authed({ permission: "leads:export", rateLimit: { limit: 10, windowSeconds: 300 } }, async (req, ctx) => {
  const q = parseQuery(req, leadListQuery.omit({ page: true, pageSize: true }));
  const rows = await withUser(ctx.userId, async (tx) => {
    const all = [];
    for (let page = 1; page <= 25; page++) {
      const r = await listLeads(tx, ctx.orgId, ctx.userId, { ...q, page, pageSize: 200 });
      all.push(...r.rows);
      if (r.rows.length < 200) break;
    }
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "leads.exported", "lead", null, { count: all.length, filters: q }, ctx.correlationId);
    return all;
  });
  const csv = toCsv(
    ["reference", "contact_name", "phone", "email", "language", "source", "stage", "score", "service", "branch", "assigned_to", "created_at", "next_follow_up_at"],
    rows.map((r) => [r.reference, r.contact_name, r.phone_e164, r.email, r.preferred_language, r.source, r.stage, r.score_override ?? r.score, r.service_name, r.branch_name, r.assigned_name, r.created_at, r.next_follow_up_at]),
  );
  return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" } });
});
