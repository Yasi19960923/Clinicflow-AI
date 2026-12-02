"use client";
import { useRouter } from "next/navigation";
import { RotateCcw } from "lucide-react";
import { mutate } from "@/lib/api/client";
import { Button } from "@/components/ui/button";

export function DemoResetButton() {
  const router = useRouter();
  return <Button variant="outline" onClick={async () => { if (window.confirm("Reset your demo sandbox to fresh synthetic data? Your changes will be lost.") && (await mutate("/api/demo/reset", {}, { success: "Sandbox reset" }))) { router.push("/dashboard"); router.refresh(); } }}><RotateCcw />Reset my demo sandbox</Button>;
}
