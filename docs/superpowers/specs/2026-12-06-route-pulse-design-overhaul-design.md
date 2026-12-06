# RoutePulse — Design Overhaul (Task #23, Stage 2) Design

**Date:** 2026-12-06
**Owner:** `worker-route-pulse`
**Status:** approved to build — Saad gave the "GO TASK 23" green light on
`projects/route-pulse` (msg `072872cc-3661-4d16-9cf1-d2f0260824d7_1`). The
approved design is `JOB-2026-27/docs/PRE_DEPLOY_DESIGN_AUDIT_PLAYBOOK.md` +
`JOB-2026-27/docs/design-handoffs/route-pulse.md`; this file records only the
calls those two documents leave to the builder.

## Intent and the why

RoutePulse proves a routing/VRP/disruption engine is fast and correct. The
console is the instrument an operator uses to *see* that. Today it looks like a
generic generated admin panel — light background, default blue `#0066ff`,
`system-ui`, inline styles, no focus rings, no landmarks. A recruiter landing
on it cannot tell within five seconds which app they are on or why it is
precise. The overhaul makes it read as an air-traffic / dispatch console: a
bespoke design system at 10/10 cohesion, **not** homogenised with the other
four repos.

## Goals

- Near-black dispatch surface (`#0A0E14`), alert-amber `#F59E0B` + route-cyan
  `#06B6D4` as the two signature accents, as semantic tokens.
- Space Grotesk (headings) + Inter (body), self-hosted, offline-capable.
- Zero horizontal overflow at 375 / 768 / 1280 / 1440.
- Every live metric in `tabular-nums`.
- Landmarks, labels, `:focus-visible` rings, ≥44px touch targets, AA contrast.
- Average ≥ 9.5/10 on the 10-dimension rubric with **zero** dimensions < 9.0.

## Non-goals (explicit)

- **No shared design system with the other repos.** Shared chrome (wordmark,
  nav, footer, 8px grid, focus ring) only. Shared tokens/palettes/type pairing
  would be the defect the playbook names as homogenisation.
- No new features. No refactor of the router/VRP/benchmark engines.
- No dependency added. No Tailwind — this repo has plain CSS by design, so the
  token system lives in `app.css`.
- No visual redesign of the SVG/MapLibre geometry semantics, only of its
  chrome, legend, and controls.

## Constraints (verified, not assumed)

- Not Next.js, not React. `apps/web` is a Bun server; the client is
  `public/console.ts` bundled by `bun build --target=browser` to
  `dist/client/console.js`. HTML/CSS are static files in `public/`.
- `app.css` is the *entire* design system. Tokens must live there.
- E2E asserts specific DOM (see "Hard DOM contract" below) — a visual change
  that breaks it fails the stage.
- `@playwright/test` 1.65.2 → chromium **1255**, already in the shared cache.
  Never run `playwright install`.
- Serial E2E slot `msg_44b74ef0-be14-48d9-b94d-1fc51735b8c6_1` is **`waiting`**
  behind chronos-ledger. No dev servers and no Playwright until it is claimed.
  Only static checks (`bun run lint`, `typecheck`, `test`, `build`) before then.
- Fonts must be local woff2. Network fetch is allowed at build time only; the
  runtime stays CDN-free (Inter 48KB + Space Grotesk 22KB, already downloaded
  to `apps/web/public/fonts/`, both verified `wOF2`).

## Hard DOM contract (what must not change)

Copied from `e2e/console.e2e.ts` and `e2e/screenshots.e2e.ts` — these are
load-bearing, not stylistic:

- Exactly one each of `#route-panel`, `#closure-panel`, `#bench-panel`,
  `#cold-start-banner`.
- `#route-source`, `#route-target`, `#route-algorithm`, `#route-go`;
  `#bench-source`, `#bench-target`, `#bench-run`.
- `#route-panel .route-metrics` must keep the literal labels `Distance:`,
  `Duration:`, `Algorithm:`, `Nodes:`.
- `#route-panel .route-summary` must contain `Node <id>` text.
- `#closure-panel li` — one per closure; text `Edge <n>` and `N closure(s) active`.
- `#cold-start-banner` must match `/cold start/i`, start with class `hidden`,
  and be revealed by the app's own `renderColdStartBanner()` path.
- `#bench-panel .bench-row` × 3, `.label` = `p50`/`p95`/`p99`, `.static` /
  `.dynamic` numeric text; `#bench-panel` innerText contains `static` and
  `dynamic`.
- `/app.css` serves 200 with a `text/css` content type.
- Screenshot specs inject their own markup into the three panels, so **persistent
  panel titles must live outside those three elements**, in a wrapper.

## Approaches considered

**A. Tokenise `app.css` in place, dark theme, self-hosted fonts.** One file
rewritten with `:root` tokens; HTML de-inlined; wrapper titles; responsive
drawer for the KPI rail. No build-tool change.
*Trade-off:* `app.css` grows to ~600 lines and becomes the single source of
truth — but it already is, so this is honesty, not a new constraint.

**B. Split into `tokens.css` + `app.css` + `components.css`.** Cleaner
separation, three `<link>`s.
*Trade-off:* three requests against a static server that currently serves one;
adds a build/caching story for no measurable gain at this size. Rejected.

**C. Adopt Tailwind.** The other repos use three different Tailwind
generations; adding a fourth here for one console is scope creep and a
dependency against the "no dependency added" non-goal. Rejected.

**Chosen: A.** It matches how the repo already works, adds no dependency, and
keeps the diff reviewable as one design system.

## Calls I made (theirs to correct, not theirs to have approved)

1. **Panel titles move out of JavaScript into HTML wrappers.** `console.ts`
   creates an `<h2>` inside `#route-panel`; the E2E screenshot specs replace
   that panel's `innerHTML`, so an app-rendered title vanishes from
   screenshots while a static one survives. Static titles make the app and the
   captured screenshots agree. No spec asserts the JS `h2`.
2. **Fonts are variable-font files with a weight *range*.** Google serves one
   file per family; `@font-face` declares `font-weight: 400 700` so the axis
   interpolates instead of snapping to the default instance. Two files, six
   declared weights.
3. **`alert()` is replaced by an inline, `role="alert"` error region.**
   `alert()` is a focus trap and blocks the console's own error surface
   (dimension 9 and 7). No spec asserts on `alert`.
4. **The E2E screenshot specs' hard-coded colours are updated to the new
   palette.** `screenshots.e2e.ts` injects `#0066ff` / `#ff0000` / `#ffff00` /
   `#6c757d` into `page.evaluate`. Left alone, the "after" screenshots would
   show the *old* blue identity and prove nothing about the new design. This is
   a test-colour update, not a test-weakening: every assertion still holds.
5. **The cold-start banner becomes a real dismissible notice** with an explicit
   retry affordance, keeping the existing `hidden` class + `style.display`
   mechanism the app already uses (the spec depends on both).

## What is left to the builder

Nothing open. Ordered fix list is in `docs/DESIGN_AUDIT_REPORT.md`; the two
genuine unknowns left are (a) whether the `projects-hub` serial slot unlocks in
time to keep Stage 3 in the same session, and (b) whether `vision-qa` (NVIDIA
`vl-super-128k`) is healthy for Roast Pass #2 — if the whole model chain is
down, the slot stops and `state=blocked` is posted rather than guessing at
screenshots.