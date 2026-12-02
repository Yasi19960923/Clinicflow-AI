import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Simulator, ScenarioButton, ScenarioBadge } from "@/components/demo/demo-client";

export const metadata = { title: "Demo center" };

const SCENARIOS = [
  { id: "A", title: "Website inquiry becomes a qualified lead", steps: <>Open the <Link className="text-primary underline" href="/demo-site" target="_blank">fictional clinic website</Link>, ask about a service in the chat widget, then find the new WEBSITE lead in <Link className="text-primary underline" href="/leads?source=WEBSITE">Leads</Link> with its score breakdown.</> },
  { id: "B", title: "Simulated WhatsApp inquiry becomes a consultation", steps: <>In the simulator: “I&apos;d like to book a laser consultation at Downtown” → “1” → “YES”. The appointment, lead stage (BOOKED), confirmation job and reminders are created.</> },
  { id: "C", title: "Arabic-language administrative inquiry", steps: <>Send “ما هي ساعات العمل يوم الجمعة؟” — Flow Assistant answers in Arabic from approved knowledge.</> },
  { id: "D", title: "Clinical question triggers human handover", steps: <>Send “Is laser safe during pregnancy?” — a fixed safety reply is sent, AI pauses and the <Link className="text-primary underline" href="/handover">handover queue</Link> gets a clinician item.</> },
];

export default async function DemoPage() {
  await requirePage();
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Demo center" description="Guided scenarios and channel simulators. Everything here uses the real application services with mock providers and synthetic data." />
      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <Card id="whatsapp"><CardHeader><CardTitle>Channel simulator</CardTitle><p className="text-xs text-muted-foreground">WhatsApp events are built in Meta&apos;s webhook shape and parsed by the same code as the live endpoint.</p></CardHeader><CardContent><Simulator /></CardContent></Card>
        <div className="grid content-start gap-3">
          {SCENARIOS.map((s) => <Card key={s.id}><CardContent className="pt-4"><div className="mb-1 flex items-center justify-between"><h2 className="text-sm font-semibold">Scenario {s.id}: {s.title}</h2><ScenarioBadge ok={false} /></div><p className="text-sm text-muted-foreground">{s.steps}</p></CardContent></Card>)}
          <Card><CardContent className="grid gap-2 pt-4"><div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Scenario E: Appointment reminder executes</h2><ScenarioBadge ok /></div><p className="text-sm text-muted-foreground">Fast-forwards a pending reminder job and runs the built-in executor (simulated WhatsApp delivery).</p><ScenarioButton scenario="E" label="Run reminder" /></CardContent></Card>
          <Card><CardContent className="grid gap-2 pt-4"><div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Scenario F: Integration failure → retry → recovery</h2><ScenarioBadge ok /></div><p className="text-sm text-muted-foreground">A calendar sync job fails twice (fault injection), retries with backoff and succeeds. See it in <Link href="/automations" className="text-primary underline">Automations</Link>.</p><ScenarioButton scenario="F" label="Run failure & recovery" /></CardContent></Card>
          <Card><CardContent className="grid gap-2 pt-4"><div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Scenario G: Concurrent booking protection</h2><ScenarioBadge ok /></div><p className="text-sm text-muted-foreground">Five simultaneous bookings for the same provider slot; the PostgreSQL exclusion constraint allows exactly one.</p><ScenarioButton scenario="G" label="Fire 5 concurrent bookings" /></CardContent></Card>
          <Card><CardContent className="grid gap-2 pt-4"><div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Scenario H: Cross-tenant access rejected</h2><ScenarioBadge ok /></div><p className="text-sm text-muted-foreground">Reads and writes another organization&apos;s rows under your RLS context.</p><ScenarioButton scenario="H" label="Probe another tenant" /></CardContent></Card>
        </div>
      </div>
    </div>
  );
}
