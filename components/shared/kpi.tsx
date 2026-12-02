import * as React from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function Kpi({ label, value, hint, icon, className }: { label: string; value: React.ReactNode; hint?: string; icon?: React.ReactNode; className?: string }) {
  return (
    <Card className={cn("flex flex-col gap-1 p-4", className)}>
      <div className="flex items-center justify-between text-xs text-muted-foreground"><span>{label}</span>{icon && <span className="[&_svg]:size-4">{icon}</span>}</div>
      <div className="text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </Card>
  );
}
