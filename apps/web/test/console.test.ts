import { describe, it, expect } from "bun:test";
import createServer from "../src/server";
import {
  nearestRankPercentile,
  parseNodeIdInput,
  parsePerMilleInput,
  formatMs,
  formatMm,
  formatPerMille,
  buildRouteBody,
} from "../public/console";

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

describe("Console browser-free logic", () => {
  describe("nearestRankPercentile", () => {
    it("returns undefined for empty input", () => {
      expect(nearestRankPercentile([], 50)).toBeUndefined();
    });

    it("returns undefined for out-of-range percentile", () => {
      expect(nearestRankPercentile([1, 2, 3], -1)).toBeUndefined();
      expect(nearestRankPercentile([1, 2, 3], 101)).toBeUndefined();
      expect(nearestRankPercentile([1, 2, 3], NaN)).toBeUndefined();
    });

    it("p50 of [1,2,3,4] is 2 (rank=ceil(0.5*4)=2)", () => {
      expect(nearestRankPercentile([1, 2, 3, 4], 50)).toBe(2);
    });

    it("p95 of [1..20] is 19 (rank=ceil(0.95*20)=19)", () => {
      expect(nearestRankPercentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], 95)).toBe(19);
    });

    it("p100 returns the max value", () => {
      expect(nearestRankPercentile([5, 10, 15], 100)).toBe(15);
    });

    it("p0 returns the min value", () => {
      expect(nearestRankPercentile([5, 10, 15], 0)).toBe(5);
    });

    it("single element returns that element for any percentile", () => {
      expect(nearestRankPercentile([42], 50)).toBe(42);
      expect(nearestRankPercentile([42], 0)).toBe(42);
      expect(nearestRankPercentile([42], 100)).toBe(42);
    });
  });

  describe("parseNodeIdInput", () => {
    it("accepts valid node ids 0 and 1935", () => {
      expect(parseNodeIdInput("0", "Source node")).toEqual({ ok: true, id: 0 });
      expect(parseNodeIdInput("1935", "Source node")).toEqual({ ok: true, id: 1935 });
    });

    it("rejects out-of-range ids", () => {
      const r1 = parseNodeIdInput("-1", "Source node");
      expect(r1.ok).toBe(false);
      if (!r1.ok) {
        expect(r1.message).toContain("[0, 1935]");
      }

      const r2 = parseNodeIdInput("1936", "Source node");
      expect(r2.ok).toBe(false);
      if (!r2.ok) {
        expect(r2.message).toContain("[0, 1935]");
      }
    });

    it("rejects non-integer and non-numeric input", () => {
      expect(parseNodeIdInput("1.5", "Source node").ok).toBe(false);
      expect(parseNodeIdInput("abc", "Source node").ok).toBe(false);
      expect(parseNodeIdInput("", "Source node").ok).toBe(false);
      expect(parseNodeIdInput("  ", "Source node").ok).toBe(false);
    });

    it("trims whitespace around valid input", () => {
      expect(parseNodeIdInput("  100  ", "Target node")).toEqual({ ok: true, id: 100 });
    });
  });

  describe("parsePerMilleInput", () => {
    it("accepts perMille 1 and 1000", () => {
      expect(parsePerMilleInput("1")).toEqual({ ok: true, perMille: 1 });
      expect(parsePerMilleInput("1000")).toEqual({ ok: true, perMille: 1000 });
    });

    it("rejects out-of-range perMille", () => {
      expect(parsePerMilleInput("0").ok).toBe(false);
      expect(parsePerMilleInput("1001").ok).toBe(false);
      expect(parsePerMilleInput("-5").ok).toBe(false);
    });

    it("rejects non-integer and empty input", () => {
      expect(parsePerMilleInput("1.5").ok).toBe(false);
      expect(parsePerMilleInput("abc").ok).toBe(false);
      expect(parsePerMilleInput("").ok).toBe(false);
    });
  });

  describe("formatting", () => {
    it("formatMs", () => {
      expect(formatMs(0)).toBe("0");
      expect(formatMs(1234.567)).toBe("1,234.57");
      expect(formatMs(5)).toBe("5");
    });

    it("formatMm", () => {
      expect(formatMm(0)).toBe("0");
      expect(formatMm(1234567)).toBe("1,234,567");
    });

    it("formatPerMille", () => {
      expect(formatPerMille(1000)).toBe("1000‰");
      expect(formatPerMille(500)).toBe("500‰");
    });
  });

  describe("buildRouteBody", () => {
    it("builds the POST body for source and target", () => {
      const body = buildRouteBody(0, 100);
      const parsed = JSON.parse(body) as { source: number; target: number };
      expect(parsed).toEqual({ source: 0, target: 100 });
    });

    it("includes algorithm when provided", () => {
      const body = buildRouteBody(0, 100, "astar");
      const parsed = JSON.parse(body) as { algorithm?: string };
      expect(parsed.algorithm).toBe("astar");
    });

    it("omits algorithm when undefined", () => {
      const body = buildRouteBody(5, 10);
      const parsed = JSON.parse(body) as { algorithm?: string };
      expect("algorithm" in parsed).toBe(false);
    });
  });
});

describe("Self-hosted fonts are served with a font MIME type", () => {
  // Its own server on port 0 so the assertions are independent of the block above.
  const fontServer = createServer({
    port: "0",
    routerBase: "http://localhost:8200",
    disruptionsBase: "http://localhost:8030",
  });
  const fontPort = Number(fontServer.port) || 3200;

  it("GET /fonts/*.woff2 returns 200 with font/woff2", async () => {
    for (const family of ["inter-latin.woff2", "space-grotesk-latin.woff2"]) {
      const res = await Bun.fetch(`http://localhost:${fontPort}/fonts/${family}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("font/woff2");
      // A real woff2, not an HTML error page or an empty stub.
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(bytes.length).toBeGreaterThan(1000);
      expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe("wOF2");
    }
  });

  it("the shipped CSS references both self-hosted families and no font CDN", async () => {
    const css = await (await Bun.fetch(`http://localhost:${fontPort}/app.css`)).text();
    expect(css).toContain("@font-face");
    expect(css).toContain("/fonts/space-grotesk-latin.woff2");
    expect(css).toContain("/fonts/inter-latin.woff2");
    expect(css).toContain('"Space Grotesk"');
    expect(css).toContain('"Inter"');
    expect(css).not.toContain("https://");
  });
});
