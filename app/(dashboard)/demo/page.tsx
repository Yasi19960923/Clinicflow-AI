import Link from "next/link";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { requirePage } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Simulator, ScenarioButton, ScenarioBadge } from "@/components/demo/demo-client";

export async function generateMetadata() {
  return { title: (await getTranslations("nav"))("demo") };
}

function link(href: string, external = false) {
  return function RichLink(chunks: ReactNode) {
    return <Link className="text-primary underline" href={href} target={external ? "_blank" : undefined}>{chunks}</Link>;
  };
}

export default async function DemoPage() {
  await requirePage();
  const t = await getTranslations("demo");
  const guided = [
    { id: "A", title: t("aTitle"), steps: t.rich("aSteps", { site: link("/demo-site", true), leads: link("/leads?source=WEBSITE") }) },
    { id: "B", title: t("bTitle"), steps: t("bSteps") },
    { id: "C", title: t("cTitle"), steps: t("cSteps") },
    { id: "D", title: t("dTitle"), steps: t.rich("dSteps", { queue: link("/handover") }) },
  ];
  const executable = [
    { id: "E" as const, title: t("eTitle"), body: t("eBody"), button: t("eButton") },
    { id: "F" as const, title: t("fTitle"), body: t.rich("fBody", { automations: link("/automations") }), button: t("fButton") },
    { id: "G" as const, title: t("gTitle"), body: t("gBody"), button: t("gButton") },
    { id: "H" as const, title: t("hTitle"), body: t("hBody"), button: t("hButton") },
  ];
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={t("title")} description={t("description")} />
      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <Card id="whatsapp"><CardHeader><CardTitle>{t("simulator")}</CardTitle><p className="text-xs text-muted-foreground">{t("simulatorDescription")}</p></CardHeader><CardContent><Simulator /></CardContent></Card>
        <div className="grid content-start gap-3">
          {guided.map((s) => <Card key={s.id}><CardContent className="pt-4"><div className="mb-1 flex items-center justify-between"><h2 className="text-sm font-semibold">{t("scenario", { id: s.id, title: s.title })}</h2><ScenarioBadge ok={false} /></div><p dir="auto" className="text-sm text-muted-foreground">{s.steps}</p></CardContent></Card>)}
          {executable.map((s) => <Card key={s.id}><CardContent className="grid gap-2 pt-4"><div className="flex items-center justify-between"><h2 className="text-sm font-semibold">{t("scenario", { id: s.id, title: s.title })}</h2><ScenarioBadge ok /></div><p className="text-sm text-muted-foreground">{s.body}</p><ScenarioButton scenario={s.id} label={s.button} /></CardContent></Card>)}
        </div>
      </div>
    </div>
  );
}
