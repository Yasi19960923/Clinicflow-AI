/**
 * Document normalization and chunking for RAG. Only Markdown / plain text is
 * accepted in the MVP. HTML tags and control characters are stripped; no
 * content is ever executed or rendered as HTML.
 */
export const MAX_DOCUMENT_CHARS = 50_000;
export const CHUNK_TARGET_CHARS = 700;
export const CHUNK_OVERLAP_CHARS = 100;

export function normalizeDocument(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/<\/?[a-z][^>]*>/gi, "") // strip HTML tags
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Split on paragraphs/headings, pack into ~target-size chunks with small overlap. */
export function chunkDocument(text: string, target = CHUNK_TARGET_CHARS, overlap = CHUNK_OVERLAP_CHARS): string[] {
  const normalized = normalizeDocument(text);
  if (!normalized) return [];
  const paragraphs = normalized.split(/\n{2,}|(?=\n#{1,6} )/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  const push = () => {
    if (current.trim()) chunks.push(current.trim());
  };
  for (const para of paragraphs) {
    if (para.length > target * 1.5) {
      // Hard-split very long paragraphs on sentence boundaries.
      const sentences = para.split(/(?<=[.!?؟])\s+/);
      for (const s of sentences) {
        if ((current + " " + s).length > target && current) {
          push();
          current = current.slice(-overlap) + " " + s;
        } else current = current ? `${current} ${s}` : s;
      }
      continue;
    }
    if ((current + "\n\n" + para).length > target && current) {
      push();
      current = current.slice(-overlap) + "\n\n" + para;
    } else current = current ? `${current}\n\n${para}` : para;
  }
  push();
  return chunks;
}
