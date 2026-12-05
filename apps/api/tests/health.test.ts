import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

describe("Health and readiness endpoints", () => {
  it("GET /api/health returns 200 and service metadata", async () => {
    const app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 2 }),
      checkOllama: async () => ({ status: "up", latencyMs: 5 }),
    });

    const response = await request(app).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.headers["x-request-id"]).toBeTruthy();
    expect(response.body.success).toBe(true);
    expect(response.body.data).toMatchObject({
      status: "ok",
      service: "@eka/api",
      environment: "test",
    });
  });

  it("GET /api/ready returns 200 when database and ollama are up", async () => {
    const app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({
        status: "up",
        latencyMs: 3,
        details: { pgvectorVersion: "0.8.7" },
      }),
      checkOllama: async () => ({
        status: "up",
        latencyMs: 6,
        details: { embedModel: "nomic-embed-text" },
      }),
    });

    const response = await request(app).get("/api/ready");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.status).toBe("ready");
    expect(response.body.data.checks.database.status).toBe("up");
    expect(response.body.data.checks.ollama.status).toBe("up");
  });

  it("GET /api/ready returns 503 when database is down", async () => {
    const app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({
        status: "down",
        latencyMs: 4,
        error: "connection refused",
      }),
      checkOllama: async () => ({ status: "up", latencyMs: 5 }),
    });

    const response = await request(app).get("/api/ready");

    expect(response.status).toBe(503);
    expect(response.body.success).toBe(true);
    expect(response.body.data.status).toBe("degraded");
    expect(response.body.data.checks.database.error).toBe("connection refused");
  });

  it("returns structured 404 error for unknown routes", async () => {
    const app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 1 }),
      checkOllama: async () => ({ status: "up", latencyMs: 1 }),
    });

    const response = await request(app).get("/api/nonexistent");

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: "NOT_FOUND",
      },
    });
  });
});
