import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { searchKnowledge } from "@/features/knowledge-base/retrieval";
import { getEmbeddingProvider } from "@/features/knowledge-base/openai-embeddings";

const schema = z.object({ query: z.string().trim().min(2).max(300) });

/** Retrieval preview: exactly what the customer-facing AI would retrieve (published, org-scoped only). */
export const POST = authed({ rateLimit: { limit: 60, windowSeconds: 60 } }, async (req, ctx) => {
  const b = await readJson(req, schema);
  const provider = getEmbeddingProvider();
  const results = await withUser(ctx.userId, (tx) => searchKnowledge(tx, ctx.orgId, b.query, provider, { limit: 5, correlationId: ctx.correlationId }));
  return ok({ provider: provider.name, model: provider.model, results });
});
