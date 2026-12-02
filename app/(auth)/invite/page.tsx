import { Suspense } from "react";
import { AcceptInvite } from "@/components/auth/accept-invite";
export const metadata = { title: "Accept invitation" };
export default function Page() { return <Suspense><AcceptInvite /></Suspense>; }
