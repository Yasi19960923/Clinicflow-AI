import "server-only";
import { getOpenAI } from "@/lib/openai/client";
import { env } from "@/lib/env";
import { embeddingInputUpperBound, guardedLiveCall } from "@/features/ai-agent/spend";
import { EMBEDDING_DIMENSIONS, MockEmbeddingProvider, OPENAI_EMBEDDING_VERSION, type EmbedContext, type EmbeddingProvider, type EmbeddingSpace } from "@/features/knowledge-base/embeddings";
import type { LiveAccess } from "@/features/ai-agent/live-access";

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly name = "openai" as const;
  readonly space: EmbeddingSpace;
  constructor(readonly model: string) {
    this.space = { provider: "openai", model, dimensions: EMBEDDING_DIMENSIONS, version: OPENAI_EMBEDDING_VERSION };
  }
  /** One paid request, admitted by a reservation in the shared deployment-wide spend ledger. */
  async embed(texts: string[], ctx: EmbedContext) {
    const client = getOpenAI();
    if (!client) throw new Error("OpenAI is not configured");
    return guardedLiveCall(ctx, { kind: "EMBEDDING", model: this.model, inputTokensUpperBound: embeddingInputUpperBound(texts), maxOutputTokens: 0 }, async () => {
      const res = await client.embeddings.create({ model: this.model, input: texts, dimensions: EMBEDDING_DIMENSIONS });
      const inputTokens = res.usage?.prompt_tokens ?? 0;
      const vectors = res.data.map((d) => d.embedding);
      if (vectors.length !== texts.length || vectors.some((v) => v.length !== EMBEDDING_DIMENSIONS)) throw new Error("EMBEDDING_SHAPE_MISMATCH");
      return { value: { vectors, inputTokens }, usage: res.usage ? { inputTokens, outputTokens: 0 } : null };
    });
  }
}

/**
 * OpenAI embeddings for an organization with live access (features/ai-agent/live-access.ts); the deterministic mock
 * otherwise. An unpriced or deprecated embedding model is refused by the spend ledger, never replaced by the mock.
 */
export function getEmbeddingProvider(access: LiveAccess): EmbeddingProvider {
  return access.live ? new OpenAIEmbeddingProvider(env().OPENAI_EMBEDDING_MODEL) : new MockEmbeddingProvider();
}
