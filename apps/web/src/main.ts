// Web console entrypoint.
//
// `createServer` only builds the Bun.serve instance; this file is what makes the
// console runnable (`bun run src/main.ts` / the `dev` script). Guarded by
// `import.meta.main` so tests can import this module without side effects.

import createServer from "./server";

if (import.meta.main) {
  const server = createServer({
    // createServer takes the port as a string and coerces it internally.
    port: process.env.WEB_PORT ?? "3200",
    routerBase: process.env.WEB_API_BASE ?? "http://localhost:8200",
    disruptionsBase: process.env.DISRUPTIONS_API_BASE ?? "http://localhost:8030",
  });
  console.log(`web console listening on http://127.0.0.1:${server.port}`);
}