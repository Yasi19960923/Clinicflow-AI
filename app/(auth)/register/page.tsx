import { getTranslations } from "next-intl/server";
import { RegisterForm } from "@/components/auth/forms";
export async function generateMetadata() {
  return { title: (await getTranslations("auth"))("metaRegister") };
}
export default function Page() { return <RegisterForm />; }
