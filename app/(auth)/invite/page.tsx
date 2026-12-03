import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { AcceptInvite } from "@/components/auth/accept-invite";
export async function generateMetadata() {
  return { title: (await getTranslations("auth"))("metaInvite") };
}
export default function Page() { return <Suspense><AcceptInvite /></Suspense>; }
