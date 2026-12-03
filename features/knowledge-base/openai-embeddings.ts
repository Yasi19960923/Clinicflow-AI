import "server-only";
import { getOpenAI } from "@/lib/openai/client";
import { env } from "@/lib/env";
import { embeddingInputUpperBound, guardedLiveCall } from "@/features/ai-agent/spend";
import { EMBEDDING_DIMENSIONS, MockEmbeddingProvider, type EmbedContext, type EmbeddingProvider } from "@/features/knowledge-base/embeddings";

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly name = "openai" as const;
  constructor(readonly model: string) {}
  /** One paid request, admitted by a reservation in the shared deployment-wide spend ledger. */
  async embed(texts: string[], ctx: EmbedContext) {
    const client = getOpenAI();
    if (!client) throw new Error("OpenAI is not configured");
    return guardedLiveCall(ctx, { kind: "EMBEDDING", model: this.model, inputTokensUpperBound: embeddingInputUpperBound(texts), maxOutputTokens: 0 }, async () => {
      const res = await client.embeddings.create({ model: this.model, input: texts, dimensions: EMBEDDING_DIMENSIONS });
      const inputTokens = res.usage?.prompt_tokens ?? 0;
      return { value: { vectors: res.data.map((d) => d.embedding), inputTokens }, usage: res.usage ? { inputTokens, outputTokens: 0 } : null };
    });
  }
}

/** OpenAI embeddings when a key is configured; deterministic mock otherwise. */
export function getEmbeddingProvider(): EmbeddingProvider {
  const e = env();
  return e.OPENAI_API_KEY ? new OpenAIEmbeddingProvider(e.OPENAI_EMBEDDING_MODEL) : new MockEmbeddingProvider();
}
