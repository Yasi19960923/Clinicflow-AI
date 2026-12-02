import { InboxView } from "@/components/inbox/inbox-view";
export const metadata = { title: "Conversation" };
export default async function Page({ params, searchParams }: { params: Promise<{ conversationId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { conversationId } = await params;
  return <InboxView conversationId={conversationId} sp={await searchParams} />;
}
