"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { enumLabeler } from "@/lib/i18n/labels";
import { api, toastError } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";

const STEPS = ["clinic", "organization", "branch", "hours", "services", "team", "ai", "finish"] as const;
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const dayName = (i: number, locale: string) => new Intl.DateTimeFormat(locale === "ar" ? "ar-AE" : "en-AE", { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1 + i)));

export function OnboardingWizard() {
  const t = useTranslations("onboarding");
  const label = enumLabeler(useTranslations("enums"));
  const locale = useLocale();
  const router = useRouter();
  const [step, setStep] = React.useState(0);
  const [pending, setPending] = React.useState(false);
  const [s, setS] = React.useState({
    clinicType: "AESTHETIC", organizationName: "", branch: { name: "", city: "Dubai", address: "", phone: "" },
    hours: DAYS.map((_, i) => ({ weekday: i, opens: "09:00", closes: "20:00", closed: i === 5 })),
    services: [{ name: t("defaultService"), category: "GENERAL", durationMinutes: 30, priceAed: null as number | null }],
    provider: { name: "", title: t("defaultTitle") }, invites: [] as Array<{ email: string; role: string }>, aiEnabled: true, defaultLanguage: "en",
  });
  const valid = [true, s.organizationName.trim().length >= 2, s.branch.name.trim().length >= 2 && s.branch.city.trim().length >= 2, s.hours.some((h) => !h.closed), s.services.every((x) => x.name.trim().length >= 2), s.provider.name.trim().length >= 2, true, true][step];

  const finish = async () => {
    setPending(true);
    try {
      const r = await api<{ redirect: string; note: string }>("/api/onboarding", { body: { ...s, hours: s.hours.map((h) => ({ ...h, opens: h.closed ? null : h.opens, closes: h.closed ? null : h.closes })), branch: { ...s.branch, address: s.branch.address || undefined, phone: s.branch.phone || undefined }, invites: undefined } });
      for (const inv of s.invites.filter((i) => i.email)) await api("/api/settings/invitations", { body: inv }).catch(() => toast.error(t("inviteFailed", { email: inv.email })));
      toast.success(t("created"), { description: locale === "en" ? r.note : undefined });
      router.push(r.redirect); router.refresh();
    } catch (e) { toastError(e); setPending(false); }
  };

  return (
    <div className="grid gap-6">
      <ol className="flex flex-wrap gap-2" aria-label={t("progress")}>
        {STEPS.map((key, i) => <li key={key} aria-current={i === step ? "step" : undefined} className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs", i === step ? "border-primary bg-accent-soft text-primary" : i < step ? "border-success/40 text-success" : "border-border text-muted-foreground")}>{i < step ? <Check className="size-3" /> : <span>{i + 1}</span>}{t(`steps.${key}`)}</li>)}
      </ol>
      <div className="grid gap-4">
        {step === 0 && <Field label={t("clinicType")} htmlFor="ct"><NativeSelect id="ct" value={s.clinicType} onChange={(e) => setS({ ...s, clinicType: e.target.value })}>{["AESTHETIC", "DERMATOLOGY", "DENTAL", "MEDICAL_CENTER", "MULTI"].map((c) => <option key={c} value={c}>{t(`clinicTypes.${c}`)}</option>)}</NativeSelect></Field>}
        {step === 1 && <Field label={t("orgName")} htmlFor="on" hint={t("orgNameHint")}><Input id="on" value={s.organizationName} onChange={(e) => setS({ ...s, organizationName: e.target.value })} /></Field>}
        {step === 2 && <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("branchName")} htmlFor="bn"><Input id="bn" value={s.branch.name} onChange={(e) => setS({ ...s, branch: { ...s.branch, name: e.target.value } })} /></Field>
          <Field label={t("city")} htmlFor="bc"><Input id="bc" value={s.branch.city} onChange={(e) => setS({ ...s, branch: { ...s.branch, city: e.target.value } })} /></Field>
          <Field label={t("address")} htmlFor="ba"><Input id="ba" value={s.branch.address} onChange={(e) => setS({ ...s, branch: { ...s.branch, address: e.target.value } })} /></Field>
          <Field label={t("phone")} htmlFor="bp"><Input id="bp" dir="ltr" value={s.branch.phone} onChange={(e) => setS({ ...s, branch: { ...s.branch, phone: e.target.value } })} /></Field>
        </div>}
        {step === 3 && <div className="grid gap-2">{s.hours.map((h, i) => <div key={i} className="grid grid-cols-[6rem_1fr_1fr_auto] items-center gap-2 text-sm"><span>{dayName(i, locale)}</span>
          <Input aria-label={t("opensOn", { day: dayName(i, locale) })} type="time" disabled={h.closed} value={h.opens} onChange={(e) => setS({ ...s, hours: s.hours.map((x, j) => j === i ? { ...x, opens: e.target.value } : x) })} />
          <Input aria-label={t("closesOn", { day: dayName(i, locale) })} type="time" disabled={h.closed} value={h.closes} onChange={(e) => setS({ ...s, hours: s.hours.map((x, j) => j === i ? { ...x, closes: e.target.value } : x) })} />
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={h.closed} onChange={(e) => setS({ ...s, hours: s.hours.map((x, j) => j === i ? { ...x, closed: e.target.checked } : x) })} />{t("closed")}</label></div>)}</div>}
        {step === 4 && <div className="grid gap-3">{s.services.map((sv, i) => <div key={i} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[1fr_9rem_6rem_7rem_auto]">
          <Input aria-label={t("serviceName")} value={sv.name} onChange={(e) => setS({ ...s, services: s.services.map((x, j) => j === i ? { ...x, name: e.target.value } : x) })} />
          <NativeSelect aria-label={t("category")} value={sv.category} onChange={(e) => setS({ ...s, services: s.services.map((x, j) => j === i ? { ...x, category: e.target.value } : x) })}>{["DERMATOLOGY", "AESTHETIC", "LASER", "SKIN_CARE", "DENTAL", "GENERAL"].map((c) => <option key={c} value={c}>{label("category", c)}</option>)}</NativeSelect>
          <Input aria-label={t("minutes")} type="number" min={5} value={sv.durationMinutes} onChange={(e) => setS({ ...s, services: s.services.map((x, j) => j === i ? { ...x, durationMinutes: Number(e.target.value) } : x) })} />
          <Input aria-label={t("priceAed")} type="number" min={0} placeholder={t("aed")} value={sv.priceAed ?? ""} onChange={(e) => setS({ ...s, services: s.services.map((x, j) => j === i ? { ...x, priceAed: e.target.value === "" ? null : Number(e.target.value) } : x) })} />
          <Button variant="ghost" size="icon-sm" aria-label={t("removeService")} disabled={s.services.length === 1} onClick={() => setS({ ...s, services: s.services.filter((_, j) => j !== i) })}><Trash2 /></Button></div>)}
          <Button variant="outline" size="sm" onClick={() => setS({ ...s, services: [...s.services, { name: "", category: "GENERAL", durationMinutes: 30, priceAed: null }] })}><Plus />{t("addService")}</Button>
          <p className="text-xs text-muted-foreground">{t("servicesNote")}</p></div>}
        {step === 5 && <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2"><Field label={t("providerName")} htmlFor="pn"><Input id="pn" value={s.provider.name} onChange={(e) => setS({ ...s, provider: { ...s.provider, name: e.target.value } })} /></Field><Field label={t("providerTitle")} htmlFor="pt"><Input id="pt" value={s.provider.title} onChange={(e) => setS({ ...s, provider: { ...s.provider, title: e.target.value } })} /></Field></div>
          <p className="text-sm font-medium">{t("inviteTeammates")}</p>
          {s.invites.map((inv, i) => <div key={i} className="flex gap-2"><Input aria-label={t("email")} type="email" dir="ltr" value={inv.email} onChange={(e) => setS({ ...s, invites: s.invites.map((x, j) => j === i ? { ...x, email: e.target.value } : x) })} /><NativeSelect aria-label={t("role")} className="w-40" value={inv.role} onChange={(e) => setS({ ...s, invites: s.invites.map((x, j) => j === i ? { ...x, role: e.target.value } : x) })}>{["ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "MARKETER", "VIEWER"].map((r) => <option key={r} value={r}>{label("role", r)}</option>)}</NativeSelect></div>)}
          <Button variant="outline" size="sm" onClick={() => setS({ ...s, invites: [...s.invites, { email: "", role: "RECEPTIONIST" }] })}><Plus />{t("addTeammate")}</Button></div>}
        {step === 6 && <div className="grid gap-3">
          <label className="flex items-center justify-between gap-3 rounded-md border border-border p-3 text-sm"><span>{t("enableAi")}</span><Switch checked={s.aiEnabled} onCheckedChange={(v) => setS({ ...s, aiEnabled: v })} aria-label={t("enableAi")} /></label>
          <Field label={t("customerLanguage")} htmlFor="dl"><NativeSelect id="dl" value={s.defaultLanguage} onChange={(e) => setS({ ...s, defaultLanguage: e.target.value })}><option value="en">{label("language", "en")}</option><option value="ar">{label("language", "ar")}</option></NativeSelect></Field>
          <p className="rounded-md bg-muted p-3 text-xs text-muted-foreground">{t("integrationsNote")}</p></div>}
        {step === 7 && <div className="grid gap-2 text-sm"><p>{t.rich("summary", { org: s.organizationName || t("yourOrg"), branch: s.branch.name, n: s.services.length, provider: s.provider.name, b: (c) => <b>{c}</b> })}</p><p className="text-muted-foreground">{t("summaryNote")}</p></div>}
      </div>
      <div className="flex justify-between">
        <Button variant="ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>{t("back")}</Button>
        {step < STEPS.length - 1 ? <Button disabled={!valid} onClick={() => setStep(step + 1)}>{t("continue")}</Button> : <Button loading={pending} onClick={finish}>{t("create")}</Button>}
      </div>
    </div>
  );
}
