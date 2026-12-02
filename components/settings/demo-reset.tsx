"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { RotateCcw } from "lucide-react";
import { mutate } from "@/lib/api/client";
import { Button } from "@/components/ui/button";

export function DemoResetButton() {
  const t = useTranslations("settings");
  const router = useRouter();
  return <Button variant="outline" onClick={async () => { if (window.confirm(t("resetConfirm")) && (await mutate("/api/demo/reset", {}, { success: t("resetToast") }))) { router.push("/dashboard"); router.refresh(); } }}><RotateCcw />{t("resetSandbox")}</Button>;
}
