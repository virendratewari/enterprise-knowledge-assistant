import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/config/env.js";

describe("parseEnv", () => {
  it("applies safe defaults when DATABASE_URL is provided", () => {
    const env = parseEnv({
      DATABASE_URL: "postgresql://eka_user:secret@localhost:5432/eka",
    });

    expect(env.NODE_ENV).toBe("development");
    expect(env.PORT).toBe(3000);
    expect(env.CORS_ORIGIN).toBe("http://localhost:5173");
    expect(env.OLLAMA_BASE_URL).toBe("http://localhost:11434");
    expect(env.OLLAMA_EMBED_MODEL).toBe("nomic-embed-text");
    expect(env.OLLAMA_CHAT_MODEL).toBe("qwen2.5-coder:14b");
    expect(env.OLLAMA_EMBED_DIMENSION).toBe(768);
  });

  it("throws when DATABASE_URL is missing or invalid", () => {
    expect(() => parseEnv({})).toThrow(/Invalid environment configuration/);
    expect(() => parseEnv({ DATABASE_URL: "not-a-url" })).toThrow(
      /DATABASE_URL must be a valid PostgreSQL connection URL/,
    );
  });

  it("rejects out-of-range port numbers", () => {
    expect(() =>
      parseEnv({
        DATABASE_URL: "postgresql://eka_user:secret@localhost:5432/eka",
        PORT: "70000",
      }),
    ).toThrow(/Invalid environment configuration/);
  });

  it("rejects chunk overlap greater than or equal to chunk size", () => {
    expect(() =>
      parseEnv({
        DATABASE_URL: "postgresql://eka_user:secret@localhost:5432/eka",
        INGESTION_CHUNK_SIZE_CHARS: "200",
        INGESTION_CHUNK_OVERLAP_CHARS: "200",
      }),
    ).toThrow(/INGESTION_CHUNK_OVERLAP_CHARS/);
  });
});
