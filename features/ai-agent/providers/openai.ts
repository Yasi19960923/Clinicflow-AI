import "server-only";
import type OpenAI from "openai";
import type { ResponseCreateParamsNonStreaming, ResponseInputItem } from "openai/resources/responses/responses";
import { agentDecisionJsonSchema, agentDecisionSchema } from "@/features/ai-agent/schemas";
import { MAX_TOOL_CALLS_PER_TURN, toolJsonSchemas } from "@/features/ai-agent/tools";
import { inputTokenUpperBound, responseUsage } from "@/features/ai-agent/spend";
import type { AgentProvider, ProviderInput, ProviderOutput } from "@/features/ai-agent/providers/types";

/** At most this many paid model requests per customer turn (each is reserved separately in the spend ledger). */
export const MAX_MODEL_ROUNDS_PER_TURN = 4;
/** Each tool result sent back to the model is truncated to this many UTF-8 bytes. */
export const TOOL_OUTPUT_MAX_BYTES = 8000;

export function truncateUtf8(s: string, maxBytes: number): string {
  const buf = Buffer.from(s, "utf8");
  if (buf.length <= maxBytes) return s;
  // Decoding a cut multi-byte sequence yields U+FFFD (3 bytes); drop it so the result stays within maxBytes.
  return buf.subarray(0, maxBytes).toString("utf8").replace(/�+$/, "");
}

export function buildResponsesRequest(model: string, systemPrompt: string, conversation: ResponseInputItem[], maxOutputTokens: number): ResponseCreateParamsNonStreaming {
  return {
    model,
    instructions: systemPrompt,
    input: conversation,
    tools: toolJsonSchemas(),
    text: { format: { type: "json_schema", name: "agent_decision", schema: agentDecisionJsonSchema as unknown as Record<string, unknown>, strict: true } },
    max_output_tokens: maxOutputTokens,
    store: false,
    include: ["reasoning.encrypted_content"],
    parallel_tool_calls: false,
  };
}

/**
 * OpenAI Responses API provider (official SDK): function tools + strict JSON
 * schema structured output, bounded tool loop, store:false. Implemented
 * against the SDK's typed contract; NOT live-tested (no API key in this build).
 * Every round is a separate paid request admitted by its own spend reservation (input.liveCall), sized from the
 * exact request body about to be sent plus max_output_tokens (which includes reasoning tokens).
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
    let priorOutputBound = 0; // output tokens of earlier rounds (max_output_tokens when unreported), carried forward
    for (let round = 0; round < MAX_MODEL_ROUNDS_PER_TURN; round++) {
      const body = buildResponsesRequest(this.model, input.systemPrompt, conversation, input.maxOutputTokens);
      const res = await input.liveCall(
        { kind: "RESPONSE", model: this.model, inputTokensUpperBound: inputTokenUpperBound(body, priorOutputBound), maxOutputTokens: input.maxOutputTokens },
        async () => {
          const r = await this.client.responses.create(body);
          return { value: r, usage: responseUsage(r.usage) };
        },
      );
      const used = responseUsage(res.usage); // output includes reasoning tokens; counted once
      inputTokens += used?.inputTokens ?? 0;
      outputTokens += used?.outputTokens ?? 0;
      priorOutputBound += used?.outputTokens ?? input.maxOutputTokens;
      const calls = res.output.filter((o) => o.type === "function_call");
      if (calls.length === 0) {
        const parsed = agentDecisionSchema.safeParse(JSON.parse(res.output_text || "{}"));
        if (!parsed.success) throw new Error("MODEL_OUTPUT_INVALID");
        return { decision: parsed.data, usage: { inputTokens, outputTokens, source: "PROVIDER_REPORTED" } };
      }
      // parallel_tool_calls is false: more than one call per round, or too many per turn, ends the turn (handover)
      // instead of growing the next request beyond what the eval budget bounds (tests/ai-evals/budget.ts).
      toolCalls += calls.length;
      if (calls.length > 1 || toolCalls > MAX_TOOL_CALLS_PER_TURN) throw new Error("TOOL_CALL_LIMIT");
      // Carry forward the model's output items (incl. encrypted reasoning) and our tool results.
      conversation.push(...(res.output as unknown as ResponseInputItem[]));
      for (const call of calls) {
        if (call.type !== "function_call") continue;
        let args: unknown = {};
        try {
          args = JSON.parse(call.arguments || "{}");
        } catch {
          args = null;
        }
        const result = await input.runTool(call.name, args);
        conversation.push({ type: "function_call_output", call_id: call.call_id, output: truncateUtf8(JSON.stringify(result), TOOL_OUTPUT_MAX_BYTES) });
      }
    }
    throw new Error("TOOL_LOOP_LIMIT");
  }
}
