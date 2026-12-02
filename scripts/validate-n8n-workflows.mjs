/**
 * Structural validation of n8n/workflows/*.json against an installed n8n:
 *  - every node type + typeVersion exists in n8n-nodes-base,
 *  - connections reference existing nodes, node names/ids are unique,
 *  - no embedded credentials or secret-looking literals.
 *   N8N_NODES_BASE=/path/to/node_modules/n8n-nodes-base node scripts/validate-n8n-workflows.mjs
 */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const base = process.env.N8N_NODES_BASE;
if (!base) { console.error("Set N8N_NODES_BASE to an installed n8n-nodes-base package"); process.exit(2); }
const require = createRequire(import.meta.url);
const known = require(`${base}/dist/types/nodes.json`);
const versions = new Map();
for (const n of known) {
  const v = Array.isArray(n.version) ? n.version : [n.version];
  versions.set(`n8n-nodes-base.${n.name}`, new Set([...(versions.get(`n8n-nodes-base.${n.name}`) ?? []), ...v]));
}
const dir = new URL("../n8n/workflows/", import.meta.url);
let problems = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
  const raw = readFileSync(new URL(f, dir), "utf8");
  const wf = JSON.parse(raw);
  const errs = [];
  const names = new Set();
  for (const n of wf.nodes) {
    if (names.has(n.name)) errs.push(`duplicate node name ${n.name}`);
    names.add(n.name);
    const vs = versions.get(n.type);
    if (!vs) errs.push(`unknown node type ${n.type}`);
    else if (!vs.has(n.typeVersion)) errs.push(`${n.type} has no typeVersion ${n.typeVersion}`);
    if (n.credentials) errs.push(`node ${n.name} embeds credentials`);
  }
  if (new Set(wf.nodes.map((n) => n.id)).size !== wf.nodes.length) errs.push("duplicate node ids");
  for (const [from, c] of Object.entries(wf.connections)) {
    if (!names.has(from)) errs.push(`connection from unknown node ${from}`);
    for (const out of c.main) for (const t of out) if (!names.has(t.node)) errs.push(`connection to unknown node ${t.node}`);
  }
  if (/sk-[A-Za-z0-9]{10,}|Bearer [A-Za-z0-9]{20,}|EAAG[A-Za-z0-9]+/.test(raw)) errs.push("secret-looking literal found");
  console.log(`${errs.length ? "FAIL" : "PASS"} ${f} (${wf.nodes.length} nodes)${errs.length ? `: ${errs.join("; ")}` : ""}`);
  problems += errs.length;
}
process.exit(problems ? 1 : 0);
