"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, type ApiError } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";

const STEPS = ["Clinic", "Organization", "Branch", "Working hours", "Services", "Team", "AI & integrations", "Finish"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function OnboardingWizard() {
  const router = useRouter();
  const [step, setStep] = React.useState(0);
  const [pending, setPending] = React.useState(false);
  const [s, setS] = React.useState({
    clinicType: "AESTHETIC", organizationName: "", branch: { name: "", city: "Dubai", address: "", phone: "" },
    hours: DAYS.map((_, i) => ({ weekday: i, opens: "09:00", closes: "20:00", closed: i === 5 })),
    services: [{ name: "Consultation", category: "GENERAL", durationMinutes: 30, priceAed: null as number | null }],
    provider: { name: "", title: "Consultant" }, invites: [] as Array<{ email: string; role: string }>, aiEnabled: true, defaultLanguage: "en",
  });
  const valid = [true, s.organizationName.trim().length >= 2, s.branch.name.trim().length >= 2 && s.branch.city.trim().length >= 2, s.hours.some((h) => !h.closed), s.services.every((x) => x.name.trim().length >= 2), s.provider.name.trim().length >= 2, true, true][step];

  const finish = async () => {
    setPending(true);
    try {
      const r = await api<{ redirect: string; note: string }>("/api/onboarding", { body: { ...s, hours: s.hours.map((h) => ({ ...h, opens: h.closed ? null : h.opens, closes: h.closed ? null : h.closes })), branch: { ...s.branch, address: s.branch.address || undefined, phone: s.branch.phone || undefined }, invites: undefined } });
      for (const inv of s.invites.filter((i) => i.email)) await api("/api/settings/invitations", { body: inv }).catch(() => toast.error(`Could not invite ${inv.email}`));
      toast.success("Workspace created", { description: r.note });
      router.push(r.redirect); router.refresh();
    } catch (e) { toast.error((e as ApiError).message); setPending(false); }
  };

  return (
    <div className="grid gap-6">
      <ol className="flex flex-wrap gap-2" aria-label="Onboarding progress">
        {STEPS.map((label, i) => <li key={label} aria-current={i === step ? "step" : undefined} className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs", i === step ? "border-primary bg-accent-soft text-primary" : i < step ? "border-success/40 text-success" : "border-border text-muted-foreground")}>{i < step ? <Check className="size-3" /> : <span>{i + 1}</span>}{label}</li>)}
      </ol>
      <div className="grid gap-4">
        {step === 0 && <Field label="What kind of clinic is this?" htmlFor="ct"><NativeSelect id="ct" value={s.clinicType} onChange={(e) => setS({ ...s, clinicType: e.target.value })}><option value="AESTHETIC">Aesthetic clinic</option><option value="DERMATOLOGY">Dermatology clinic</option><option value="DENTAL">Dental clinic</option><option value="MEDICAL_CENTER">Medical center</option><option value="MULTI">Multi-location group</option></NativeSelect></Field>}
        {step === 1 && <Field label="Organization name" htmlFor="on" hint="Use a fictional name for this portfolio demo."><Input id="on" value={s.organizationName} onChange={(e) => setS({ ...s, organizationName: e.target.value })} /></Field>}
        {step === 2 && <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Branch name" htmlFor="bn"><Input id="bn" value={s.branch.name} onChange={(e) => setS({ ...s, branch: { ...s.branch, name: e.target.value } })} /></Field>
          <Field label="City" htmlFor="bc"><Input id="bc" value={s.branch.city} onChange={(e) => setS({ ...s, branch: { ...s.branch, city: e.target.value } })} /></Field>
          <Field label="Address" htmlFor="ba"><Input id="ba" value={s.branch.address} onChange={(e) => setS({ ...s, branch: { ...s.branch, address: e.target.value } })} /></Field>
          <Field label="Phone" htmlFor="bp"><Input id="bp" value={s.branch.phone} onChange={(e) => setS({ ...s, branch: { ...s.branch, phone: e.target.value } })} /></Field>
        </div>}
        {step === 3 && <div className="grid gap-2">{s.hours.map((h, i) => <div key={i} className="grid grid-cols-[6rem_1fr_1fr_auto] items-center gap-2 text-sm"><span>{DAYS[i]}</span>
          <Input aria-label={`${DAYS[i]} opens`} type="time" disabled={h.closed} value={h.opens} onChange={(e) => setS({ ...s, hours: s.hours.map((x, j) => j === i ? { ...x, opens: e.target.value } : x) })} />
          <Input aria-label={`${DAYS[i]} closes`} type="time" disabled={h.closed} value={h.closes} onChange={(e) => setS({ ...s, hours: s.hours.map((x, j) => j === i ? { ...x, closes: e.target.value } : x) })} />
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={h.closed} onChange={(e) => setS({ ...s, hours: s.hours.map((x, j) => j === i ? { ...x, closed: e.target.checked } : x) })} />Closed</label></div>)}</div>}
        {step === 4 && <div className="grid gap-3">{s.services.map((sv, i) => <div key={i} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[1fr_9rem_6rem_7rem_auto]">
          <Input aria-label="Service name" value={sv.name} onChange={(e) => setS({ ...s, services: s.services.map((x, j) => j === i ? { ...x, name: e.target.value } : x) })} />
          <NativeSelect aria-label="Category" value={sv.category} onChange={(e) => setS({ ...s, services: s.services.map((x, j) => j === i ? { ...x, category: e.target.value } : x) })}>{["DERMATOLOGY", "AESTHETIC", "LASER", "SKIN_CARE", "DENTAL", "GENERAL"].map((c) => <option key={c} value={c}>{c.replace("_", " ").toLowerCase()}</option>)}</NativeSelect>
          <Input aria-label="Minutes" type="number" min={5} value={sv.durationMinutes} onChange={(e) => setS({ ...s, services: s.services.map((x, j) => j === i ? { ...x, durationMinutes: Number(e.target.value) } : x) })} />
          <Input aria-label="Price AED" type="number" min={0} placeholder="AED" value={sv.priceAed ?? ""} onChange={(e) => setS({ ...s, services: s.services.map((x, j) => j === i ? { ...x, priceAed: e.target.value === "" ? null : Number(e.target.value) } : x) })} />
          <Button variant="ghost" size="icon-sm" aria-label="Remove service" disabled={s.services.length === 1} onClick={() => setS({ ...s, services: s.services.filter((_, j) => j !== i) })}><Trash2 /></Button></div>)}
          <Button variant="outline" size="sm" onClick={() => setS({ ...s, services: [...s.services, { name: "", category: "GENERAL", durationMinutes: 30, priceAed: null }] })}><Plus />Add service</Button>
          <p className="text-xs text-muted-foreground">Services start unpublished with unapproved prices; the AI will not quote them until you approve them.</p></div>}
        {step === 5 && <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2"><Field label="First provider name" htmlFor="pn"><Input id="pn" value={s.provider.name} onChange={(e) => setS({ ...s, provider: { ...s.provider, name: e.target.value } })} /></Field><Field label="Administrative title" htmlFor="pt"><Input id="pt" value={s.provider.title} onChange={(e) => setS({ ...s, provider: { ...s.provider, title: e.target.value } })} /></Field></div>
          <p className="text-sm font-medium">Invite teammates (optional)</p>
          {s.invites.map((inv, i) => <div key={i} className="flex gap-2"><Input aria-label="Email" type="email" value={inv.email} onChange={(e) => setS({ ...s, invites: s.invites.map((x, j) => j === i ? { ...x, email: e.target.value } : x) })} /><NativeSelect aria-label="Role" className="w-40" value={inv.role} onChange={(e) => setS({ ...s, invites: s.invites.map((x, j) => j === i ? { ...x, role: e.target.value } : x) })}>{["ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "MARKETER", "VIEWER"].map((r) => <option key={r} value={r}>{r.toLowerCase()}</option>)}</NativeSelect></div>)}
          <Button variant="outline" size="sm" onClick={() => setS({ ...s, invites: [...s.invites, { email: "", role: "RECEPTIONIST" }] })}><Plus />Add teammate</Button></div>}
        {step === 6 && <div className="grid gap-3">
          <label className="flex items-center justify-between gap-3 rounded-md border border-border p-3 text-sm"><span>Enable Flow Assistant automated replies</span><Switch checked={s.aiEnabled} onCheckedChange={(v) => setS({ ...s, aiEnabled: v })} aria-label="Enable AI" /></label>
          <Field label="Default customer language" htmlFor="dl"><NativeSelect id="dl" value={s.defaultLanguage} onChange={(e) => setS({ ...s, defaultLanguage: e.target.value })}><option value="en">English</option><option value="ar">Arabic</option></NativeSelect></Field>
          <p className="rounded-md bg-muted p-3 text-xs text-muted-foreground">Integrations (WhatsApp Cloud API, email, calendar, CRM, n8n) start as “Not configured”. Connect them later in Settings → Integrations; live messaging stays disabled until credentials, approvals and LIVE_MESSAGING_ENABLED are in place.</p></div>}
        {step === 7 && <div className="grid gap-2 text-sm"><p>Ready to create <b>{s.organizationName || "your organization"}</b> with branch <b>{s.branch.name}</b>, {s.services.length} service(s) and provider <b>{s.provider.name}</b>.</p><p className="text-muted-foreground">You will be the owner. Twelve automation workflows and example message templates are created automatically.</p></div>}
      </div>
      <div className="flex justify-between">
        <Button variant="ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>Back</Button>
        {step < STEPS.length - 1 ? <Button disabled={!valid} onClick={() => setStep(step + 1)}>Continue</Button> : <Button loading={pending} onClick={finish}>Create workspace</Button>}
      </div>
    </div>
  );
}
