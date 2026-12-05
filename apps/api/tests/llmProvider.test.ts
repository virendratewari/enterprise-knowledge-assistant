import { afterEach, describe, expect, it, vi } from "vitest";
import { createOllamaLlmProvider } from "../src/modules/rag/llmProvider.js";
import { LlmGenerationError } from "../src/shared/errors.js";

describe("createOllamaLlmProvider", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("generates a chat completion and maps Ollama token counts", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          model: "qwen2.5-coder:14b",
          message: { role: "assistant", content: "Employees get 20 PTO days [1]." },
          done: true,
          prompt_eval_count: 140,
          eval_count: 18,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const provider = createOllamaLlmProvider({
      baseUrl: "http://localhost:11434/",
      modelName: "qwen2.5-coder:14b",
      timeoutMs: 15_000,
      defaultTemperature: 0.1,
    });

    const result = await provider.generateChat([
      { role: "system", content: "Answer only from sources." },
      { role: "user", content: "How many PTO days?" },
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("http://localhost:11434/api/chat");
    expect(result).toEqual({
      content: "Employees get 20 PTO days [1].",
      model: "qwen2.5-coder:14b",
      promptTokens: 140,
      completionTokens: 18,
      totalTokens: 158,
    });
  });

  it("throws LlmGenerationError on non-200 response or timeout", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "model not found" }), { status: 404 }),
    );

    const provider = createOllamaLlmProvider({
      baseUrl: "http://localhost:11434",
      modelName: "missing-model",
      timeoutMs: 5_000,
      defaultTemperature: 0.1,
    });

    await expect(provider.generateChat([{ role: "user", content: "hi" }])).rejects.toThrow(
      /model not found/,
    );

    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new DOMException("The operation timed out.", "TimeoutError"),
    );

    await expect(provider.generateChat([{ role: "user", content: "hi" }])).rejects.toBeInstanceOf(
      LlmGenerationError,
    );
  });

  it("parses NDJSON stream chunks from /api/chat", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({ message: { content: "Hello " }, done: false })}\n${JSON.stringify({
              model: "qwen2.5-coder:14b",
              message: { content: "world [1]." },
              done: true,
              prompt_eval_count: 25,
              eval_count: 5,
            })}\n`,
          ),
        );
        controller.close();
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(stream, { status: 200 }));

    const provider = createOllamaLlmProvider({
      baseUrl: "http://localhost:11434",
      modelName: "qwen2.5-coder:14b",
      timeoutMs: 10_000,
      defaultTemperature: 0.1,
    });

    const parts: string[] = [];
    let finalDone = false;
    for await (const chunk of provider.streamChat([{ role: "user", content: "hi" }])) {
      parts.push(chunk.delta);
      if (chunk.done) {
        finalDone = true;
        expect(chunk.promptTokens).toBe(25);
        expect(chunk.completionTokens).toBe(5);
      }
    }

    expect(parts.join("")).toBe("Hello world [1].");
    expect(finalDone).toBe(true);
  });
});
