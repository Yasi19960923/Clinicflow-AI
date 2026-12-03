import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { LoginForm } from "@/components/auth/forms";

export async function generateMetadata() {
  return { title: (await getTranslations("auth"))("metaLogin") };
}

export default async function LoginPage() {
  if (await getSessionUser()) redirect("/dashboard");
  return <LoginForm />;
}
