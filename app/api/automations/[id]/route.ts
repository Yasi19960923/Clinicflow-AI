import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { notFound } from "@/lib/api/errors";
import { updateWorkflowSettings } from "@/features/automations/workflow-settings";

const schema = z.object({ isEnabled: z.boolean().optional(), executor: z.enum(["BUILT_IN", "N8N"]).optional() });
const params = z.object({ id: z.guid() });

/** Enable/disable a workflow or switch its single authoritative executor (see features/automations/executor-policy.ts). */
export const PATCH = authed<{ id: string }>({ permission: "automations:configure" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  const parsed = params.safeParse(p);
  if (!parsed.success) throw notFound("Workflow");
  await updateWorkflowSettings(ctx, parsed.data.id, b);
  return ok({ updated: true });
});
