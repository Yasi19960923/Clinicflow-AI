import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { writeAudit } from "@/features/audit/log";
import { BASE_PROMPT_VERSION } from "@/features/ai-agent/prompt";

const schema = z.object({
  aiEnabled: z.boolean(),
  customInstructions: z.string().max(2000),
  defaultLanguage: z.enum(["en", "ar"]),
  dailyRequestBudget: z.number().int().min(0).max(100000),
  maxOutputTokens: z.number().int().min(64).max(4000),
  handoverOnRepeatedUnknown: z.number().int().min(1).max(10),
});

/**
 * Organization-level AI settings. Custom instructions only affect tone and are
 * appended after the code-owned safety policy; they cannot add tools or permissions.
 */
export const PATCH = authed({ permission: "ai:configure" }, async (req, ctx) => {
  const b = await readJson(req, schema);
  await withUser(ctx.userId, async (tx) => {
    const [prev] = await tx<{ custom_instructions: string }[]>`select custom_instructions from ai_configurations where organization_id = ${ctx.orgId}`;
    let promptVersionId: string | null = null;
    if (prev && prev.custom_instructions !== b.customInstructions) {
      const [v] = await tx<{ id: string }[]>`insert into ai_prompt_versions (organization_id, base_prompt_version, custom_instructions, created_by, note)
        values (${ctx.orgId}, ${BASE_PROMPT_VERSION}, ${b.customInstructions}, ${ctx.userId}, 'Updated from AI agent settings') returning id`;
      promptVersionId = v!.id;
    }
    await tx`update ai_configurations set ai_enabled = ${b.aiEnabled}, custom_instructions = ${b.customInstructions}, default_language = ${b.defaultLanguage},
      daily_request_budget = ${b.dailyRequestBudget}, max_output_tokens = ${b.maxOutputTokens}, handover_on_repeated_unknown = ${b.handoverOnRepeatedUnknown},
      active_prompt_version_id = coalesce(${promptVersionId}::uuid, active_prompt_version_id), updated_by = ${ctx.userId} where organization_id = ${ctx.orgId}`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "ai.configuration_updated", "ai_configuration", ctx.orgId, { aiEnabled: b.aiEnabled, budget: b.dailyRequestBudget, promptChanged: Boolean(promptVersionId) }, ctx.correlationId);
  });
  return ok({ updated: true });
});
