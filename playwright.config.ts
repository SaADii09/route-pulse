// playwright.config.ts — RoutePulse E2E configuration (plan Task 13).
//
// Rules encoded here (docs/superpowers/plans/2026-12-05-route-pulse-ts-port.md):
//   - Serial execution only: workers: 1, fullyParallel: false, retries: 0.
//     The shared %LOCALAPPDATA%\ms-playwright Chromium cache must never race
//     another repo's E2E run.
//   - Live backends only: the webServer array starts the REAL router (8200),
//     the REAL disruptions service (8030) and the REAL web console (3200)
//     from their real entrypoints. No mocks anywhere in this suite.
//   - Per Playwright's documented webServer semantics, `cwd` defaults to the
//     directory of this configuration file (the repo root), so the relative
//     `bun run <entrypoint>` commands below resolve against the repo root.
//     `env` entries are merged over the inherited process.env.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  // Playwright's default `*.spec.ts` naming collides with Bun's default test
  // matcher, so a bare `bun test` at the repo root would try to execute these
  // browser specs under the bun test runner. Naming them `*.e2e.ts` keeps them
  // invisible to bun while Playwright finds them here.
  testMatch: "**/*.e2e.ts",
  outputDir: "test-results",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  // Serial, no retries, never parallel: the router holds process-global
  // closure state and the E2E slot is exclusive across repos.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3200",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      // Real router service on its dedicated port 8200.
      command: "bun run services/router/src/main.ts",
      name: "router",
      url: "http://127.0.0.1:8200/health",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ROUTER_PORT: "8200",
        GRAPH_SEED: "20261205",
      },
    },
    {
      // Real disruptions service on its dedicated port 8030. Its src/server.ts
      // is the real entrypoint: the module boots Bun.serve on import (there is
      // no src/main.ts) and performs its first Open-Meteo fetch at startup,
      // hence the longer start timeout. Offline it reports source "fixture".
      command: "bun run services/disruptions/src/server.ts",
      name: "disruptions",
      url: "http://127.0.0.1:8030/health",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        DISRUPTIONS_PORT: "8030",
      },
    },
    {
      // Real web console on its dedicated port 3200, proxying /api/* to the
      // router and /disruptions/* to the disruptions service.
      command: "bun run apps/web/src/main.ts",
      name: "web-console",
      url: "http://127.0.0.1:3200/",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        WEB_PORT: "3200",
        WEB_API_BASE: "http://127.0.0.1:8200",
        DISRUPTIONS_API_BASE: "http://127.0.0.1:8030",
      },
    },
  ],
});
