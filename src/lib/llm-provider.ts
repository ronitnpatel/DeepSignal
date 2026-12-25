export type Message = { role: "system" | "user" | "assistant"; content: string };
export type Usage = { inputTokens: number; outputTokens: number };
export type Generation = { text: string; model: string; usage: Usage };
export interface LLMProvider {
  generate(messages: Message[], options?: { schema?: Record<string, unknown>; maxCompletionTokens?: number }): Promise<Generation>;
}

export class GroqProvider implements LLMProvider {
  private readonly key: string;
  private readonly model: string;
  private readonly fallbackModel: string;
  constructor(key: string, model = process.env.GROQ_MODEL || "openai/gpt-oss-120b",
    fallbackModel = process.env.GROQ_FALLBACK_MODEL || "openai/gpt-oss-20b") {
    this.key = key;
    this.model = model;
    this.fallbackModel = fallbackModel;
  }
  async generate(messages: Message[], options?: { schema?: Record<string, unknown>; maxCompletionTokens?: number }): Promise<Generation> {
    const request = (model: string) => fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", signal: AbortSignal.timeout(60_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.key}` },
      body: JSON.stringify({
        model, messages, max_completion_tokens: options?.maxCompletionTokens ?? 3000,
        ...(options?.schema ? { response_format: { type: "json_schema", json_schema: {
          name: "market_research", strict: true, schema: options.schema,
        } } } : {}),
      }),
    });
    let response = await request(this.model);
    if (response.status >= 500 && this.fallbackModel !== this.model) response = await request(this.fallbackModel);
    if (!response.ok) throw new Error(response.status === 429 ? "Groq quota or rate limit reached" : `Groq returned HTTP ${response.status}`);
    const data = await response.json();
    const text = data.choices?.[0]?.message?.content;
    if (typeof text !== "string") throw new Error("Groq returned no report");
    return { text, model: data.model ?? this.model, usage: {
      inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0,
    } };
  }
}
