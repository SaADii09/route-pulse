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
  // A `.ts` file served with a JavaScript MIME type is ACCEPTED by the module
  // loader (browsers only check the MIME type) and then throws on the first
  // type annotation. TypeScript is therefore never served as a client entry:
  // the build step bundles public/console.ts to dist/console.js (see
  // apps/web/package.json), and index.html loads that bundle. The `.ts` entry
  // stays here only so the raw source is still fetchable for debugging, with
  // the correct type so dev-time tooling sees it as script, not an unknown
  // binary.
  ".ts": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  // Fonts are self-hosted (no CDN at runtime). Browsers REFUSE a font served
  // with any MIME other than a font one, and the failure is silent — the
  // @font-face rule is dropped and the page quietly falls back to system-ui,
  // which is exactly the "no custom font" defect this overhaul removes. These
  // two entries are load-bearing.
  ".woff2": "font/woff2",
  ".woff": "font/woff",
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
// Browsers cannot execute TypeScript: a `.ts` file served with a JavaScript
// MIME type is *accepted* by the module loader and then fails to parse on the
// first type annotation (`Unexpected token ':'`). The client is therefore
// bundled to real JavaScript by the build step, and the bundle is served in
// preference to the raw sources.
const DIST_DIR = join(__dirname, "..", "dist");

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

      // Serve the file that actually exists under one of the static roots. The
      // previous implementation appended a known extension onto the requested
      // path, which double-suffixed anything that already carried one
      // ("/map.ts" -> "map.ts.ts") — so only "/" and a hardcoded "/app.css"
      // special case ever resolved. Resolve the real path, derive the MIME type
      // from its own extension, and never escape a static root.
      const relative = decodeURIComponent(pathname);
      for (const root of [DIST_DIR, PUBLIC_DIR]) {
        const staticPath = join(root, relative.replace(/^\/+/, ""));
        if (staticPath.startsWith(root) && (await fileExists(staticPath))) {
          return new Response(Bun.file(staticPath), {
            headers: { "content-type": getContentType(staticPath) },
          });
        }
      }

      // Special case: root path serves index.html
      if (pathname === "/" || pathname === "/index.html") {
        const indexPath = join(PUBLIC_DIR, "index.html");
        if (await fileExists(indexPath)) {
          const file = Bun.file(indexPath);
          return new Response(file, {
            headers: { "content-type": "text/html" },
          });
        }
      }

      // Special case: /app.css
      if (pathname === "/app.css") {
        const cssPath = join(PUBLIC_DIR, "app.css");
        if (await fileExists(cssPath)) {
          return new Response(Bun.file(cssPath), {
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