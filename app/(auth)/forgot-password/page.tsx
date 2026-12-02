import { getTranslations } from "next-intl/server";
import { ForgotForm } from "@/components/auth/forms";
export async function generateMetadata() {
  return { title: (await getTranslations("auth"))("metaForgot") };
}
export default function Page() { return <ForgotForm />; }
