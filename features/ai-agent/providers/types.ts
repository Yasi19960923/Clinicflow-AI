import type { AgentDecision } from "@/features/ai-agent/schemas";
import type { ToolResult } from "@/features/ai-agent/tools";

export type ChatTurn = { role: "user" | "assistant"; text: string };

export type ToolRunner = (name: string, args: unknown) => Promise<ToolResult>;

export type ProviderInput = {
  systemPrompt: string;
  history: ChatTurn[];
  message: string;
  locale: "en" | "ar";
  clinicName: string;
  runTool: ToolRunner;
  maxOutputTokens: number;
  unknownStreak: number;
};

export type ProviderOutput = {
  decision: AgentDecision;
  usage: { inputTokens: number; outputTokens: number; source: "PROVIDER_REPORTED" | "ESTIMATED" | "MOCK" };
};

export interface AgentProvider {
  readonly name: "openai" | "mock";
  readonly model: string;
  respond(input: ProviderInput): Promise<ProviderOutput>;
}
