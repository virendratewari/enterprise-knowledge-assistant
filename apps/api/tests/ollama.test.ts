import { afterEach, describe, expect, it, vi } from "vitest";
import { createOllamaClient } from "../src/infrastructure/ollama/client.js";

describe("createOllamaClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports up when both embed and chat models are installed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            models: [{ name: "nomic-embed-text:latest" }, { name: "qwen2.5-coder:14b" }],
          }),
          { status: 200 },
        ),
      ),
    );

    const client = createOllamaClient({
      baseUrl: "http://localhost:11434",
      embedModel: "nomic-embed-text",
      chatModel: "qwen2.5-coder:14b",
      timeoutMs: 3000,
    });

    const result = await client.checkHealth();
    expect(result.status).toBe("up");
    expect(result.details).toMatchObject({
      embedModel: "nomic-embed-text",
      chatModel: "qwen2.5-coder:14b",
      installedModelCount: 2,
    });
  });

  it("reports down when a required model is missing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            models: [{ name: "nomic-embed-text:latest" }],
          }),
          { status: 200 },
        ),
      ),
    );

    const client = createOllamaClient({
      baseUrl: "http://localhost:11434",
      embedModel: "nomic-embed-text",
      chatModel: "qwen2.5-coder:14b",
      timeoutMs: 3000,
    });

    const result = await client.checkHealth();
    expect(result.status).toBe("down");
    expect(result.error).toContain("qwen2.5-coder:14b");
  });

  it("reports down when Ollama is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));

    const client = createOllamaClient({
      baseUrl: "http://localhost:11434",
      embedModel: "nomic-embed-text",
      chatModel: "qwen2.5-coder:14b",
      timeoutMs: 3000,
    });

    const result = await client.checkHealth();
    expect(result.status).toBe("down");
    expect(result.error).toContain("ECONNREFUSED");
  });
});
