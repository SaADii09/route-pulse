import { describe, it, expect } from "bun:test";
import createServer from "../src/server";

describe("RoutePulse Web Console", () => {
  // Create server on port 0 (OS-assigned) so we don't hard-bind 3200 in tests
  const server = createServer({
    port: "0",
    routerBase: "http://localhost:8200",
    disruptionsBase: "http://localhost:8030",
  });

  // Read the actual assigned port
  const port = Number(server.port) || 3200;

  it("GET / returns 200 text/html with panel ids", async () => {
    const res = await Bun.fetch(`http://localhost:${port}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const body = await res.text();
    expect(body).toContain('id="route-panel"');
    expect(body).toContain('id="closure-panel"');
    expect(body).toContain('id="bench-panel"');
    expect(body).toContain('id="cold-start-banner"');
  });

  it("GET /app.css returns 200 text/css", async () => {
    const res = await Bun.fetch(`http://localhost:${port}/app.css`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/css");
  });

  it("GET /api/health returns 200 JSON with status", async () => {
    const res = await Bun.fetch(`http://localhost:${port}/api/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("status");
  });

  it("unknown static path returns 404", async () => {
    const res = await Bun.fetch(`http://localhost:${port}/nonexistent`);
    expect(res.status).toBe(404);
  });

  it("HTML references no npm/node runtime", async () => {
    const res = await Bun.fetch(`http://localhost:${port}/`);
    const body = await res.text();
    expect(body).not.toContain("npm");
    expect(body).not.toContain("node");
  });
});