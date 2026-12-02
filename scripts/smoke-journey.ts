/** Manual smoke test: simulated WhatsApp booking journey against the local DB (mock providers). */
import { withService, closeDb } from "@/lib/db";
import { processInboundMessage } from "@/features/conversations/pipeline";
import { runDueJobs } from "@/features/automations/worker";

async function main() {
  const [org] = await withService((tx) => tx<{ id: string }[]>`select id from organizations where slug = 'nova-aesthetic-clinic'`);
  const orgId = org!.id;
  const waId = `9715099${String(Date.now()).slice(-5)}`;
  const say = async (text: string) => {
    const r = await processInboundMessage({ orgId, channel: "WHATSAPP", identity: { waId, name: "Smoke Test" }, text, externalId: `wamid.SMOKE${Date.now()}${Math.random()}` });
    console.log(`> ${text}\n< [${r.agent?.decision.intent}/${r.agent?.outcome}] ${r.agent?.decision.reply}\n  reply=${r.reply?.status}${r.agent?.executed ? ` executed=${JSON.stringify(r.agent.executed)}` : ""}\n`);
    return r;
  };
  await say("Hi");
  await say("How much is a laser consultation?");
  await say("I'd like to book a laser consultation at Downtown");
  await say("2");
  await say("YES");
  await say("Is laser safe if I'm pregnant?");
  await say("Hello again, can you book me?");
  console.log("worker:", await runDueJobs({ orgId }));
}
main().then(closeDb).catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
