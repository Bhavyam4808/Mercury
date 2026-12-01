import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { env } from "../../src/config/env.js";

describe("Task 12: OpenAPI Specification & Environment Gating", () => {
  it("serves OpenAPI 3.0.3 JSON and Swagger UI outside production", async () => {
    const app = createApp();
    const specRes = await request(app).get("/api/v1/docs/openapi.json");
    expect(specRes.status).toBe(200);
    expect(specRes.body.openapi).toBe("3.0.3");
    expect(specRes.body.paths["/auctions/{auctionId}/bids"]).toBeDefined();
    expect(specRes.body.paths["/owner/dashboard"]).toBeDefined();
    expect(specRes.body.paths["/team/workspace"]).toBeDefined();

    const uiRes = await request(app).get("/api/v1/docs");
    expect(uiRes.status).toBe(200);
    expect(uiRes.text).toContain("SwaggerUIBundle");
  });

  it("gates OpenAPI docs when enableOpenApi is false", async () => {
    const prev = env.enableOpenApi;
    (env as { enableOpenApi: boolean }).enableOpenApi = false;
    try {
      const app = createApp();
      const res = await request(app).get("/api/v1/docs/openapi.json");
      expect(res.status).toBe(404);
    } finally {
      (env as { enableOpenApi: boolean }).enableOpenApi = prev;
    }
  });
});
