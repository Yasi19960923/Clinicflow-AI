import { cn } from "@/lib/utils";

/** Original ClinicFlow AI mark: a clinic cross whose arm flows into a connected node (automation). */
export function LogoMark({ className, title = "ClinicFlow AI" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8", className)} role="img" aria-label={title}>
      <rect width="32" height="32" rx="8" fill="#0F766E" />
      <path d="M16 7.5v17M7.5 16H14c3.3 0 6-2.7 6-6V9.5" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <circle cx="20" cy="8.6" r="2.7" fill="#5EEAD4" />
      <circle cx="24.4" cy="16" r="2.1" fill="#fff" />
      <path d="M16 16h6.3" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeDasharray="0.1 3" />
    </svg>
  );
}

export function Wordmark({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark className="size-7" />
      {!compact && (
        <span className="text-[15px] font-semibold tracking-tight">
          ClinicFlow<span className="text-primary"> AI</span>
        </span>
      )}
    </span>
  );
}
