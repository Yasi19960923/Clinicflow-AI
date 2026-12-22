import { REFUSAL_MESSAGES } from "@/features/ai-budget/rules";
import type { LimitReason } from "@/features/ai-agent/agent";

/** Staff-facing message for a turn stopped by a limit (draft replies, playground). */
export function limitMessage(reason: LimitReason | null): string {
  if (reason === "DAILY_REQUEST_LIMIT") return "This clinic's daily AI request limit has been reached.";
  if (reason === "DEMO_QUOTA") return "This sandbox's AI request quota has been used.";
  return reason ? REFUSAL_MESSAGES[reason] : "AI budget reached for today.";
}
