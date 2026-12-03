/**
 * Retrieval-quality check for the synthetic knowledge base (operator tool; docs/hosted-preview-v0.5.0.md §8).
 *
 *   pnpm kb:verify                         # the seeded Nova tenant, with the provider its live-AI decision selects
 *   KB_VERIFY_ORG_SLUG=<slug> pnpm kb:verify
 *
 * Runs fixed synthetic questions (EN + AR) through the same retrieval as the assistant and checks that the expected
 * document is in the top 3, that results come from vector search in the organization's own embedding space (not the
 * keyword fallback, which signals a stale index), and that an unpublished draft is never returned. With live access
 * each question is one paid query embedding (well under $0.001 in total), admitted by the spend ledger.
 * Exit 0 = pass, 1 = below threshold, 2 = setup problem.
 */
import { closeDb, withService } from "@/lib/db";
import { liveAccessFor } from "@/features/ai-agent/live-access";
import { getEmbeddingProvider } from "@/features/knowledge-base/openai-embeddings";
import { searchKnowledge } from "@/features/knowledge-base/retrieval";
import { staleDocuments } from "@/features/knowledge-base/rebuild";
import { spaceKey } from "@/features/knowledge-base/embeddings";

export const KB_VERIFY_QUERIES: ReadonlyArray<{ q: string; expect: string }> = [
  { q: "What time do you open on Saturday?", expect: "Opening hours" },
  { q: "Where are your branches located?", expect: "Branch locations" },
  { q: "How much does a consultation cost?", expect: "Consultation prices" },
  { q: "Can I cancel or reschedule my appointment?", expect: "Cancellation and rescheduling policy" },
  { q: "How do I book an appointment?", expect: "Booking policy" },
  { q: "What is your phone number?", expect: "Contact details" },
  { q: "Tell me about Nova Aesthetic Clinic", expect: "About Nova Aesthetic Clinic" },
  { q: "ما هي ساعات العمل؟", expect: "ساعات العمل" },
  { q: "كيف يمكنني الحجز أو الإلغاء؟", expect: "سياسة الحجز والإلغاء" },
];
const DRAFT_PROBE = "Is there a summer promotion discount?";
/** OpenAI embeddings are semantic and must clear 0.8 with vector results only; the mock is lexical (hashed words), so it
 * is held to 0.6 and may use the keyword fallback — it exists for offline development, not for answer quality. */
const thresholdFor = (provider: "openai" | "mock") => Number(process.env.KB_VERIFY_MIN_HIT_RATE ?? (provider === "openai" ? 0.8 : 0.6));

async function main() {
  const slug = process.env.KB_VERIFY_ORG_SLUG ?? "nova-aesthetic-clinic";
  const [org] = await withService((tx) => tx<{ id: string }[]>`select id from organizations where slug = ${slug}`);
  if (!org) {
    console.error(`kb-verify: organization ${slug} not found (seed it first).`);
    process.exit(2);
  }
  const access = await withService((tx) => liveAccessFor(tx, org.id));
  const provider = getEmbeddingProvider(access);
  const stale = await withService((tx) => staleDocuments(tx, org.id, provider.space));
  const rows: Array<{ q: string; expect: string; top3: string[]; method: string; hit: boolean }> = [];
  for (const { q, expect } of KB_VERIFY_QUERIES) {
    const r = await withService((tx) => searchKnowledge(tx, org.id, q, provider, { limit: 3 }));
    rows.push({ q, expect, top3: r.map((x) => x.title), method: r[0]?.method ?? "none", hit: r.some((x) => x.title === expect) });
  }
  const draft = await withService((tx) => searchKnowledge(tx, org.id, DRAFT_PROBE, provider, { limit: 5 }));
  const hitRate = rows.filter((r) => r.hit).length / rows.length;
  const allVector = rows.every((r) => r.method === "vector");
  const requireVector = provider.space.provider === "openai";
  const THRESHOLD = thresholdFor(provider.space.provider);
  const draftLeaked = draft.some((x) => x.title.startsWith("DRAFT"));
  const ok = hitRate >= THRESHOLD && (allVector || !requireVector) && stale.length === 0 && !draftLeaked;
  console.log(JSON.stringify({
    organization: slug, access, space: spaceKey(provider.space), staleDocuments: stale.length,
    hitRateTop3: Number(hitRate.toFixed(2)), threshold: THRESHOLD, allVector, vectorRequired: requireVector, draftLeaked, ok, results: rows,
  }, null, 2));
  if (stale.length) console.log(`\n${stale.length} document(s) are not indexed in ${spaceKey(provider.space)} yet: run Automations → "Run due jobs now" (or pnpm worker:run) and retry.`);
  await closeDb();
  process.exit(ok ? 0 : 1);
}

if (process.argv[1]?.endsWith("kb-verify.ts")) {
  main().catch(async (err) => {
    console.error("kb-verify failed:", err instanceof Error ? err.message : err);
    await closeDb().catch(() => undefined);
    process.exit(2);
  });
}
