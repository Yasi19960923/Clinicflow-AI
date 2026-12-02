import "server-only";
import type OpenAI from "openai";
import type { ResponseInputItem } from "openai/resources/responses/responses";
import { agentDecisionJsonSchema, agentDecisionSchema } from "@/features/ai-agent/schemas";
import { MAX_TOOL_CALLS_PER_TURN, toolJsonSchemas } from "@/features/ai-agent/tools";
import type { AgentProvider, ProviderInput, ProviderOutput } from "@/features/ai-agent/providers/types";

/**
 * OpenAI Responses API provider (official SDK): function tools + strict JSON
 * schema structured output, bounded tool loop, store:false. Implemented
 * against the SDK's typed contract; NOT live-tested (no API key in this build).
 */
export class OpenAIAgentProvider implements AgentProvider {
  readonly name = "openai" as const;
  constructor(private readonly client: OpenAI, readonly model: string) {}

  async respond(input: ProviderInput): Promise<ProviderOutput> {
    const conversation: ResponseInputItem[] = [
      ...input.history.slice(-12).map((h) => ({ role: h.role, content: h.text }) as ResponseInputItem),
      { role: "user", content: input.message },
    ];
    let inputTokens = 0;
    let outputTokens = 0;
    let toolCalls = 0;
    for (let round = 0; round < 4; round++) {
      const res = await this.client.responses.create({
        model: this.model,
        instructions: input.systemPrompt,
        input: conversation,
        tools: toolJsonSchemas(),
        text: { format: { type: "json_schema", name: "agent_decision", schema: agentDecisionJsonSchema as unknown as Record<string, unknown>, strict: true } },
        max_output_tokens: input.maxOutputTokens,
        store: false,
        include: ["reasoning.encrypted_content"],
        parallel_tool_calls: false,
      });
      inputTokens += res.usage?.input_tokens ?? 0;
      outputTokens += res.usage?.output_tokens ?? 0;
      const calls = res.output.filter((o) => o.type === "function_call");
      if (calls.length === 0) {
        const parsed = agentDecisionSchema.safeParse(JSON.parse(res.output_text || "{}"));
        if (!parsed.success) throw new Error("MODEL_OUTPUT_INVALID");
        return { decision: parsed.data, usage: { inputTokens, outputTokens, source: "PROVIDER_REPORTED" } };
      }
      // Carry forward the model's output items (incl. encrypted reasoning) and our tool results.
      conversation.push(...(res.output as unknown as ResponseInputItem[]));
      for (const call of calls) {
        if (call.type !== "function_call") continue;
        toolCalls++;
        let args: unknown = {};
        try {
          args = JSON.parse(call.arguments || "{}");
        } catch {
          args = null;
        }
        const result = toolCalls > MAX_TOOL_CALLS_PER_TURN ? { ok: false, error: "TOOL_CALL_LIMIT" } : await input.runTool(call.name, args);
        conversation.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify(result).slice(0, 8000) });
      }
    }
    throw new Error("TOOL_LOOP_LIMIT");
  }
}
