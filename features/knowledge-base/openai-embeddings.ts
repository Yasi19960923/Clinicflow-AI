import "server-only";
import { getOpenAI } from "@/lib/openai/client";
import { env } from "@/lib/env";
import { EMBEDDING_DIMENSIONS, MockEmbeddingProvider, type EmbeddingProvider } from "@/features/knowledge-base/embeddings";

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly name = "openai" as const;
  constructor(readonly model: string) {}
  async embed(texts: string[]) {
    const client = getOpenAI();
    if (!client) throw new Error("OpenAI is not configured");
    const res = await client.embeddings.create({ model: this.model, input: texts, dimensions: EMBEDDING_DIMENSIONS });
    return { vectors: res.data.map((d) => d.embedding), inputTokens: res.usage?.prompt_tokens ?? 0 };
  }
}

/** OpenAI embeddings when a key is configured; deterministic mock otherwise. */
export function getEmbeddingProvider(): EmbeddingProvider {
  const e = env();
  return e.OPENAI_API_KEY ? new OpenAIEmbeddingProvider(e.OPENAI_EMBEDDING_MODEL) : new MockEmbeddingProvider();
}
