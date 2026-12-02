import { InboxView } from "@/components/inbox/inbox-view";
export const metadata = { title: "Inbox" };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return <InboxView sp={await searchParams} />;
}
