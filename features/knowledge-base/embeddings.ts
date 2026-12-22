/**
 * Embedding providers. The deterministic mock embedder hashes normalized word
 * unigrams and bigrams into a fixed 1536-dimension L2-normalized vector so that
 * offline development and CI retrieval are reproducible without a paid API.
 * It captures lexical overlap only — it is NOT a semantic model.
 */
import { createHash } from "node:crypto";

export const EMBEDDING_DIMENSIONS = 1536;

/** The verified organization a paid embedding is charged to (features/ai-agent/spend.ts). */
export type EmbedContext = { orgId: string; correlationId?: string | null };

/**
 * The "space" a vector lives in. Vectors are only comparable within one space: a mock (hashed lexical) vector and an
 * OpenAI vector share a dimension count but mean nothing to each other. Every chunk records its space and retrieval
 * only compares a query with chunks of the same space (features/knowledge-base/retrieval.ts).
 * Bump `version` whenever how vectors are produced changes (normalization, dimensions parameter, preprocessing).
 */
export type EmbeddingSpace = { provider: "openai" | "mock"; model: string; dimensions: number; version: string };

export const MOCK_EMBEDDING_SPACE: EmbeddingSpace = { provider: "mock", model: "mock-hash-embedding-1536", dimensions: EMBEDDING_DIMENSIONS, version: "mock-hash-v1" };
export const OPENAI_EMBEDDING_VERSION = "openai-v1";

export const spaceKey = (s: EmbeddingSpace) => `${s.provider}:${s.model}:${s.dimensions}:${s.version}`;

export interface EmbeddingProvider {
  readonly name: "openai" | "mock";
  readonly model: string;
  readonly space: EmbeddingSpace;
  /** `ctx` attributes a paid request to the deployment-wide spend ledger (features/ai-agent/spend.ts). */
  embed(texts: string[], ctx: EmbedContext): Promise<{ vectors: number[][]; inputTokens: number }>;
}

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "is", "are", "for", "on", "at", "with", "what", "do", "does", "you",
  "your", "i", "my", "me", "can", "how", "it", "be", "please", "about", "we", "our", "us", "this", "that",
  "في", "من", "على", "ما", "هل", "عن", "الى", "إلى", "و", "أو", "هو", "هي", "كم",
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map((t) => (t.length > 4 && t.endsWith("s") && /^[a-z]+$/.test(t) ? t.slice(0, -1) : t)) // naive plural folding
    .map((t) => (t.startsWith("ال") && t.length > 4 ? t.slice(2) : t)); // Arabic definite article
}

function bucket(feature: string): { index: number; sign: number } {
  const h = createHash("sha256").update(feature).digest();
  const index = h.readUInt32BE(0) % EMBEDDING_DIMENSIONS;
  const sign = (h[4] ?? 0) & 1 ? 1 : -1;
  return { index, sign };
}

export function mockEmbed(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const tokens = tokenize(text);
  const features = [...tokens];
  for (let i = 0; i < tokens.length - 1; i++) features.push(`${tokens[i]}_${tokens[i + 1]}`);
  for (const f of features) {
    const { index, sign } = bucket(f);
    vec[index] = (vec[index] ?? 0) + sign;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  return norm === 0 ? vec : vec.map((v) => v / norm);
}

export class MockEmbeddingProvider implements EmbeddingProvider {
  readonly name = "mock" as const;
  readonly model = MOCK_EMBEDDING_SPACE.model;
  readonly space = MOCK_EMBEDDING_SPACE;
  async embed(texts: string[], _ctx?: EmbedContext) {
    return { vectors: texts.map(mockEmbed), inputTokens: texts.reduce((s, t) => s + Math.ceil(t.length / 4), 0) };
  }
}

export function toPgVector(vec: number[]): string {
  return `[${vec.map((v) => (Number.isFinite(v) ? v.toFixed(6) : "0")).join(",")}]`;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0, y = b[i] ?? 0;
    dot += x * y; na += x * x; nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
