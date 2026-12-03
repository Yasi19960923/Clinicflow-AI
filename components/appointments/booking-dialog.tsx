"use client";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarPlus, CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { api, errorMessage, toastError, type ApiError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Opt = { value: string; label: string };
type Slot = { providerId: string; provider?: string; startsAt: string; label: string };

function todayDubai() {
  return new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10);
}

function slotLabel(startsAt: string, locale: string) {
  return new Date(startsAt).toLocaleString(locale === "ar" ? "ar-AE" : "en-AE", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Dubai" });
}

function SlotPicker({ serviceId, branchId, excludeAppointmentId, providerId, value, onChange }: { serviceId: string; branchId: string; excludeAppointmentId?: string; providerId?: string; value: Slot | null; onChange: (s: Slot) => void }) {
  const t = useTranslations("booking");
  const locale = useLocale();
  const [date, setDate] = React.useState(todayDubai());
  const reqKey = `${serviceId}|${branchId}|${date}|${excludeAppointmentId ?? ""}|${providerId ?? ""}`;
  const [res, setRes] = React.useState<{ key: string; slots: Slot[] | null; error: string | null }>({ key: "", slots: null, error: null });
  React.useEffect(() => {
    if (!serviceId || !branchId) return;
    const ctrl = new AbortController();
    const qs = new URLSearchParams({ serviceId, branchId, date, days: "3" });
    if (excludeAppointmentId) qs.set("excludeAppointmentId", excludeAppointmentId);
    if (providerId) qs.set("providerId", providerId);
    api<{ slots: Slot[] }>(`/api/appointments/availability?${qs}`, { signal: ctrl.signal })
      .then((r) => setRes({ key: reqKey, slots: r.slots, error: null }))
      .catch((e) => { if ((e as Error).name !== "AbortError") setRes({ key: reqKey, slots: null, error: errorMessage(e) }); });
    return () => ctrl.abort();
  }, [serviceId, branchId, date, excludeAppointmentId, providerId, reqKey]);
  const current = res.key === reqKey ? res : { slots: null, error: null };
  const slots = current.slots;
  const error = current.error;
  if (!serviceId || !branchId) return <p className="text-xs text-muted-foreground">{t("chooseFirst")}</p>;
  return (
    <div className="grid gap-2">
      <Field label={t("fromDate")} htmlFor="slotdate"><Input id="slotdate" type="date" value={date} min={todayDubai()} onChange={(e) => setDate(e.target.value)} /></Field>
      {error && <p className="text-xs text-danger" role="alert">{error}</p>}
      {!slots && !error && <p className="text-xs text-muted-foreground">{t("loadingSlots")}</p>}
      {slots?.length === 0 && <p className="text-xs text-muted-foreground">{t("noSlots")}</p>}
      {slots && slots.length > 0 && (
        <div role="radiogroup" aria-label={t("availableSlots")} className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
          {slots.map((s) => {
            const on = value?.startsAt === s.startsAt && value.providerId === s.providerId;
            return <button key={`${s.providerId}-${s.startsAt}`} type="button" role="radio" aria-checked={on} onClick={() => onChange(s)} className={cn("rounded-md border px-2 py-1.5 text-start text-xs", on ? "border-primary bg-accent-soft text-primary" : "border-border hover:bg-muted")}><span className="block font-medium">{slotLabel(s.startsAt, locale)}</span><span className="text-muted-foreground">{s.provider}</span></button>;
          })}
        </div>
      )}
    </div>
  );
}

export function NewAppointmentDialog({ services, branches, initialContact }: { services: Opt[]; branches: Opt[]; initialContact?: { id: string; name: string } | null }) {
  const t = useTranslations("booking");
  const router = useRouter();
  const params = useSearchParams();
  const [open, setOpen] = React.useState(params.get("new") === "1");
  const [contact, setContact] = React.useState<{ id: string; name: string } | null>(initialContact ?? null);
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<Array<{ id: string; full_name: string; phone_e164: string | null }>>([]);
  const [serviceId, setServiceId] = React.useState("");
  const [branchId, setBranchId] = React.useState(branches[0]?.value ?? "");
  const [slot, setSlot] = React.useState<Slot | null>(null);
  const [notes, setNotes] = React.useState("");
  const [status, setStatus] = React.useState<"CONFIRMED" | "REQUESTED">("CONFIRMED");
  const [pending, setPending] = React.useState(false);
  const idem = React.useMemo(() => crypto.randomUUID(), [open]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (query.length < 2) return;
    const timer = setTimeout(() => api<{ rows: typeof results }>(`/api/contacts?q=${encodeURIComponent(query)}&pageSize=10`).then((r) => setResults(r.rows)).catch(() => setResults([])), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const submit = async () => {
    if (!contact || !slot) return;
    setPending(true);
    try {
      const r = await api<{ id: string; reference: string }>("/api/appointments", { body: { contactId: contact.id, serviceId, branchId, providerId: slot.providerId, startsAt: slot.startsAt, status, adminNotes: notes || null, idempotencyKey: idem } });
      toast.success(status === "CONFIRMED" ? t("confirmedToast", { ref: r.reference }) : t("requestedToast", { ref: r.reference }));
      setOpen(false); router.push(`/appointments/${r.id}`); router.refresh();
    } catch (e) { toastError(e); if ((e as ApiError).code === "SLOT_UNAVAILABLE") setSlot(null); } finally { setPending(false); }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button><CalendarPlus />{t("newAppointment")}</Button></DialogTrigger>
      <DialogContent title={t("bookTitle")} description={t("bookDescription")} className="max-w-xl">
        <div className="grid gap-3">
          {contact ? (
            <div className="flex items-center justify-between rounded-md border border-border p-2 text-sm"><span>{contact.name}</span><Button variant="link" size="sm" onClick={() => setContact(null)}>{t("change")}</Button></div>
          ) : (
            <Field label={t("contact")} htmlFor="contactq"><Input id="contactq" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("contactSearch")} autoComplete="off" />
              {query.length >= 2 && results.length > 0 && <ul className="mt-1 max-h-40 overflow-y-auto rounded-md border border-border">{results.map((r) => <li key={r.id}><button type="button" className="w-full px-2 py-1.5 text-start text-sm hover:bg-muted" onClick={() => { setContact({ id: r.id, name: r.full_name }); setQuery(""); }}>{r.full_name} <span className="text-xs text-muted-foreground" dir="ltr">{r.phone_e164}</span></button></li>)}</ul>}
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("service")} htmlFor="svc"><NativeSelect id="svc" value={serviceId} onChange={(e) => { setServiceId(e.target.value); setSlot(null); }}><option value="">{t("select")}</option>{services.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</NativeSelect></Field>
            <Field label={t("branch")} htmlFor="br"><NativeSelect id="br" value={branchId} onChange={(e) => { setBranchId(e.target.value); setSlot(null); }}>{branches.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</NativeSelect></Field>
          </div>
          <SlotPicker serviceId={serviceId} branchId={branchId} value={slot} onChange={setSlot} />
          <Field label={t("status")} htmlFor="st"><NativeSelect id="st" value={status} onChange={(e) => setStatus(e.target.value as "CONFIRMED")}><option value="CONFIRMED">{t("statusConfirmed")}</option><option value="REQUESTED">{t("statusRequested")}</option></NativeSelect></Field>
          <Field label={t("adminNotes")} htmlFor="notes" hint={t("adminNotesHint")}><Textarea id="notes" dir="auto" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setOpen(false)}>{t("cancel")}</Button><Button onClick={submit} loading={pending} disabled={!contact || !slot}>{t("bookTitle")}</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AppointmentActions({ id, status, serviceId, branchId, providerId, version, canWrite, startsInPast }: { id: string; status: string; serviceId: string; branchId: string; providerId: string; version: number; canWrite: boolean; startsInPast: boolean }) {
  const t = useTranslations("booking");
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [slot, setSlot] = React.useState<Slot | null>(null);
  const [pending, setPending] = React.useState(false);
  if (!canWrite) return null;
  const call = async (path: string, body: unknown, success: string) => {
    setPending(true);
    try { await api(path, { body }); toast.success(success); router.refresh(); return true; }
    catch (e) { toastError(e); return false; } finally { setPending(false); }
  };
  const active = ["REQUESTED", "PENDING_CONFIRMATION", "CONFIRMED"].includes(status);
  return (
    <div className="flex flex-wrap gap-2">
      {["REQUESTED", "PENDING_CONFIRMATION"].includes(status) && <Button size="sm" onClick={() => call(`/api/appointments/${id}/status`, { status: "CONFIRMED" }, t("confirmedDone"))} loading={pending}>{t("confirm")}</Button>}
      {status === "CONFIRMED" && <Button size="sm" variant="outline" onClick={() => call(`/api/appointments/${id}/status`, { status: "CHECKED_IN" }, t("checkedInDone"))}>{t("checkIn")}</Button>}
      {["CONFIRMED", "CHECKED_IN"].includes(status) && <Button size="sm" variant="outline" onClick={() => call(`/api/appointments/${id}/status`, { status: "COMPLETED" }, t("completedDone"))}>{t("complete")}</Button>}
      {status === "CONFIRMED" && startsInPast && <Button size="sm" variant="outline" onClick={() => { if (window.confirm(t("noShowConfirm"))) call(`/api/appointments/${id}/status`, { status: "NO_SHOW" }, t("noShowDone")); }}>{t("noShow")}</Button>}
      {active && (
        <Dialog open={open} onOpenChange={(o) => { setOpen(o); setSlot(null); }}>
          <DialogTrigger asChild><Button size="sm" variant="outline"><CalendarClock />{t("reschedule")}</Button></DialogTrigger>
          <DialogContent title={t("rescheduleTitle")} description={t("rescheduleDescription")}>
            <SlotPicker serviceId={serviceId} branchId={branchId} excludeAppointmentId={id} providerId={providerId} value={slot} onChange={setSlot} />
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setOpen(false)}>{t("cancel")}</Button>
              <Button disabled={!slot} loading={pending} onClick={async () => { if (slot && (await call(`/api/appointments/${id}/reschedule`, { startsAt: slot.startsAt, providerId: slot.providerId, expectedVersion: version }, t("rescheduledDone")))) setOpen(false); }}>{t("move")}</Button></div>
          </DialogContent>
        </Dialog>
      )}
      {active && <Button size="sm" variant="destructive" onClick={() => { const reason = window.prompt(t("cancelPrompt")); if (reason && reason.trim().length >= 2) call(`/api/appointments/${id}/cancel`, { reason }, t("cancelledDone")); }}>{t("cancelAppointment")}</Button>}
    </div>
  );
}
