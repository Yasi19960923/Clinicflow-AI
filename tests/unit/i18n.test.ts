import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { MESSAGES } from "@/messages";

type Tree = { [k: string]: string | Tree };
const dir = path.join(process.cwd(), "messages");

function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else for (const [kk, vv] of flatten(v, key)) out.set(kk, vv);
  }
  return out;
}
/** ICU argument names ({name}, {n, plural, …}) and rich-text tags (<b>…</b>). */
function placeholders(s: string): string[] {
  const args = [...s.matchAll(/\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*[,}]/g)].map((m) => `arg:${m[1]}`);
  const tags = [...s.matchAll(/<([A-Za-z]+)>/g)].map((m) => `tag:${m[1]}`);
  return [...new Set([...args, ...tags])].sort();
}

// Values that are intentionally identical in both languages (brand/product names, technical tokens).
const SAME_ALLOWED = new Set(["brand.name", "enums.provider.N8N", "enums.provider.OPENAI", "enums.executor.N8N", "enums.senderType.AI", "common.dash", "common.ago"]);

describe("i18n message catalogs", () => {
  const files = readdirSync(path.join(dir, "en")).filter((f) => f.endsWith(".json"));

  it("has the same files for English and Arabic", () => {
    expect(readdirSync(path.join(dir, "ar")).filter((f) => f.endsWith(".json")).sort()).toEqual(files.sort());
  });

  for (const file of files) {
    const en = flatten(JSON.parse(readFileSync(path.join(dir, "en", file), "utf8")) as Tree);
    const ar = flatten(JSON.parse(readFileSync(path.join(dir, "ar", file), "utf8")) as Tree);

    it(`${file}: identical key sets`, () => {
      expect([...ar.keys()].sort()).toEqual([...en.keys()].sort());
    });

    it(`${file}: same placeholders and rich-text tags in every message`, () => {
      for (const [k, v] of en) expect(placeholders(ar.get(k) ?? ""), k).toEqual(placeholders(v));
    });

    it(`${file}: no empty values and Arabic is actually translated`, () => {
      for (const [k, v] of en) {
        expect(v.trim(), k).not.toBe("");
        const a = ar.get(k) ?? "";
        expect(a.trim(), k).not.toBe("");
        if (!SAME_ALLOWED.has(k) && !/\.tone$/.test(k) && /[A-Za-z]{3}/.test(v) && !/[؀-ۿ]/.test(a)) {
          // An Arabic value with no Arabic letters is almost certainly an untranslated copy.
          throw new Error(`Untranslated Arabic value for ${k}: "${a}"`);
        }
      }
    });
  }

  it("namespaces do not collide when merged (no file overrides another)", () => {
    const seen = new Map<string, string>();
    for (const file of files) {
      for (const ns of Object.keys(JSON.parse(readFileSync(path.join(dir, "en", file), "utf8")) as object)) {
        expect(seen.get(ns), `namespace "${ns}" defined in ${seen.get(ns)} and ${file}`).toBeUndefined();
        seen.set(ns, file);
      }
    }
    expect(Object.keys(MESSAGES.en).sort()).toEqual(Object.keys(MESSAGES.ar).sort());
  });
});
