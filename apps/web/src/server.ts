import * as Bun from "bun";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Default bases from env vars
const WEB_API_BASE = "http://localhost:8200";
const DISRUPTIONS_API_BASE = "http://localhost:8030";

// Content type map for static files
const contentTypeMap: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".ts": "application/typescript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

// Helper: get content type from file path extension
function getContentType(pathname: string): string {
  const ext = pathname.slice(pathname.lastIndexOf(".")).toLowerCase();
  return contentTypeMap[ext] || "application/octet-stream";
}

// Helper: check if a file exists by trying to read its arrayBuffer
async function fileExists(filePath: string): Promise<boolean> {
  try {
    const file = Bun.file(filePath);
    await file.arrayBuffer();
    return true;
  } catch (e: any) {
    if (e.code === "ENOENT" || e.message?.includes("not found")) {
      return false;
    }
    return false;
  }
}

// Public directory resolved from import.meta.url
const PUBLIC_DIR = join(__dirname, "..", "public");

// Create and return the Bun.serve server
export default function createServer(config: {
  port: string;
  routerBase: string;
  disruptionsBase: string;
}) {
  const port = config.port === "0" ? 0 : Number(config.port) || 3200;

  return Bun.serve({
    port,
    async fetch(request, ctx) {
      const url = new URL(request.url);
      const pathname = url.pathname;

      // --- Proxy /api/* to router service ---

      if (pathname.startsWith("/api/")) {
        // /api/health is a local health check; other /api/* paths proxy to router
        if (pathname === "/api/health") {
          return new Response(
            JSON.stringify({ status: "ok" }),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            }
          );
        }
        try {
          const res = await fetchUpstream(request, config.routerBase);
          return new Response(res.body, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers,
          });
        } catch {
          return new Response(
            JSON.stringify({ error: "upstream_unavailable" }),
            {
              status: 502,
              headers: { "content-type": "application/json" },
            }
          );
        }
      }

      // --- Proxy /disruptions/* to disruptions service ---

      if (pathname.startsWith("/disruptions/")) {
        try {
          const res = await fetchUpstream(request, config.disruptionsBase);
          return new Response(res.body, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers,
          });
        } catch {
          return new Response(
            JSON.stringify({ error: "upstream_unavailable" }),
            {
              status: 502,
              headers: { "content-type": "application/json" },
            }
          );
        }
      }

      // --- Static file serving ---

      // Resolve file paths relative to the public directory
      const resolvePath = (relative: string) => join(PUBLIC_DIR, relative.replace(/^\./, ""));

      // Check for known extensions
      for (const ext of Object.keys(contentTypeMap)) {
        const filePath = resolvePath(`.${pathname}${ext}`);
        const exists = await fileExists(filePath);
        if (exists) {
          const file = await Bun.file(filePath);
          const contentType = getContentType(pathname);
          return new Response(file, {
            headers: { "content-type": contentType },
          });
        }
      }

      // Special case: root path serves index.html
      if (pathname === "/" || pathname === "/index.html") {
        if (await fileExists(resolvePath("index.html"))) {
          const file = await Bun.file(resolvePath("index.html"));
          return new Response(file, {
            headers: { "content-type": "text/html" },
          });
        }
      }

      // Special case: /app.css
      if (pathname === "/app.css") {
        if (await fileExists(resolvePath("app.css"))) {
          const file = await Bun.file(resolvePath("app.css"));
          return new Response(file, {
            headers: { "content-type": "text/css" },
          });
        }
      }

      // Unknown static path → 404
      return new Response("Not Found", { status: 404 });
    },
  });
}

// Fetch upstream with method, headers, body forwarding
async function fetchUpstream(
  request: Request,
  upstreamBase: string
): Promise<Response> {
  const url = new URL(request.url);
  const prefix = url.pathname.startsWith("/api/") ? "/api" : "/disruptions";
  const path = url.pathname.replace(prefix, "");
  const upstreamUrl = new URL(path, upstreamBase);

  const body = request.body ? await request.text() : undefined;
  const headers = new Headers(request.headers);
  headers.delete("host");

  // exactOptionalPropertyTypes: true forbids passing `body: undefined`, so only
  // forward the property when the incoming request actually carried a body.
  const requestInit: RequestInit = {
    method: request.method,
    headers,
    ...(body !== undefined ? { body } : {}),
  };

  const upstreamRes = await fetch(upstreamUrl.toString(), requestInit);

  return upstreamRes;
}