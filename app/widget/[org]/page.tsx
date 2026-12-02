import { notFound } from "next/navigation";
import { withService } from "@/lib/db";
import { ChatWidget } from "@/components/chatbot/widget";

export const metadata = { title: "Chat", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Iframe-embeddable chat (frame-ancestors controlled by WIDGET_ALLOWED_ORIGINS). */
export default async function WidgetPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<{ lang?: string }> }) {
  const { org } = await params;
  const { lang } = await searchParams;
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(org)) notFound();
  const [o] = await withService((tx) => tx<{ name: string }[]>`select name from organizations where slug = ${org} and archived_at is null and (not is_demo or demo_expires_at > now())`);
  if (!o) notFound();
  return <ChatWidget org={org} clinicName={o.name} embedded initialLocale={lang === "ar" ? "ar" : "en"} />;
}
