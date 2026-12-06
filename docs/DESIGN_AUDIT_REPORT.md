# RoutePulse — Baseline Design Audit (Task #23, Stage 1)

**Date:** 2026-12-06
**Owner:** `worker-route-pulse`
**Method:** human-eyed read of `apps/web/public/app.css`, `public/index.html`,
`public/console.ts`, and the E2E specs; plus a `vision-qa` roast of all five
existing `docs/screenshots/*.png` (1440×900 desktop captures) against the
playbook's 10-dimension rubric.

**Exit bar (playbook §3):** average ≥ 9.5/10 **and zero dimensions < 9.0/10**,
verified by before/after screenshots + `vision-qa` Roast Pass #2 + zero
console/layout/test regressions.

---

## Baseline scores — per screenshot

Scored /10 on all ten dimensions. `—` marks a dimension that **cannot be judged
from a static desktop capture**; those are listed as UNVERIFIED and were not
awarded points. They are not scored optimistically.

| Screenshot | 1 Type | 2 Colour | 3 Surfaces | 4 Rhythm | 5 Layout | 6 Responsive | 7 Microcopy | 8 States | 9 A11y | 10 Wow | **avg** |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `console.png` | 3 | 3 | 4 | 4 | 4 | 3 | 5 | 3 | 3 | 3 | **3.5** |
| `benchmark-card.png` | 3 | 3 | 4 | 4 | 4 | 3 | 5 | 3 | 3 | 3 | **3.5** |
| `cold-start-banner.png` | 3 | 3 | 4 | 4 | 4 | 3 | 6 | 3 | 4 | 3 | **3.7** |
| `closure-injected.png` | 3 | 3 | 4 | 4 | 3 | 3 | 4 | 3 | 3 | 3 | **3.3** |
| `svg-fallback.png` | 3 | 3 | 4 | 4 | 4 | 3 | 6 | 3 | 3 | 3 | **3.6** |

**Application-level baseline: 3.5 / 10.** Every dimension is below the bar; six
are capped ≤7 by the rubric's own rules and dimension 10 is capped ≤5.

## Rubric caps actually triggered

| Dimension | Cap rule triggered | Evidence |
|---|---|---|
| 1 Typography | browser-default stack, no custom font, arbitrary font sizes | `app.css` line 15 `font-family: system-ui, -apple-system, sans-serif`; no `@font-face` anywhere in the repo |
| 2 Colour | accent used decoratively / unverified contrast, no cohesive dark + light | `:root` tokens are a *light* palette (`--bg:#f8f9fa`, `--accent:#0066ff`); zero amber or cyan in the file |
| 3 Surfaces | mixed radii / shadow depth soup | `8px`, `4px`, `50%` and default input radii coexist; `box-shadow: 0 2px 4px rgba(0,0,0,.1)` on white cards |
| 4 Rhythm | ad-hoc padding, competing density | `0.25rem`/`0.5rem`/`0.75rem`/`1rem` chosen per-element with no scale |
| 5 Layout | no clear first focal point, equal-weight elements fighting | three same-weight panels stacked with identical treatment |
| 6 Responsive | — (see unverified) | single `@media (max-width:600px)` that only shrinks padding; 375 and 768 never exercised |
| 8 States | no focus ring, motion serving nothing | `:focus-visible` appears **zero** times in `app.css`; `:hover` only on `.submit-closure` |
| 9 A11y | unlabelled controls, keyboard traps, <44px targets | no landmarks, no `aria-label`s; `alert()` used for all four validation paths |
| 10 Wow | looks like a generated SaaS template | the whole surface is a default Bootstrap-ish admin panel |

## Defects found by direct code reading (not visible in screenshots)

These are the ones `tsc` and `bun test` structurally could not catch, because
they are CSS/DOM shape problems:

1. **`app.css` line 160–161 has an unterminated rule.** `.benchmark-card .route`
   opens but never closes, so every rule after it — including `.banner`,
   `.banner.hidden`, and `.banner a` — is parsed as a *descendant* of it. The
   cold-start banner is therefore effectively **unstyled in the shipped CSS**.
   The `cold-start-banner.png` screenshot looks plain for this reason.
2. **`app.css` line 83 is invalid CSS:** `display: gap 0.5rem;` on
   `.closure-controls` is not a valid declaration, so the closure controls fall
   back to `display: inline` and their intended column layout never applies.
3. **All layout is inline.** `index.html` carries ~20 hard-coded `style="…"`
   attributes (form flex, input widths, `#map-canvas` height/border/radius).
   These are the design system's real values, scattered in markup where a
   token cannot reach them.
4. **`console.ts` builds its panel `<h2>` in JavaScript.** The E2E screenshot
   specs replace `#route-panel`'s `innerHTML`, so an app-rendered title
   disappears from captured screenshots while a static one survives — the app
   and its own evidence disagree about what the console looks like.
5. **`screenshots.e2e.ts` hard-codes the *old* palette** inside `page.evaluate`
   (`#0066ff` stroke, `#ff0000`/`#ffff00` marker fills, `#6c757d` caption).
   Left unchanged, the "after" screenshots would show the old blue identity and
   prove nothing about the new design.

## UNVERIFIED at baseline

- **Mobile (375) and tablet (768)** — every capture is 1440×900 desktop. Awarded
  no points; will be verified in Stage 3.
- **Hover / focus-visible / active / disabled**, all motion, **CLS**, print
  rendering, and **WCAG AA/AAA contrast** — none observable from static
  captures. Contrast will be computed in Stage 2 and reported.

---

## Ordered fix list

1. Establish the token system in `app.css`: `#0A0E14` surface scale, alert-amber
   `#F59E0B`, route-cyan `#06B6D4`, space/radius/z tokens, `tabular-nums`.
2. Self-host Space Grotesk (headings) + Inter (body) via `@font-face` from the
   local woff2 already fetched into `apps/web/public/fonts/` — no runtime CDN.
3. **Fix the two CSS bugs** (unterminated `.route` rule, invalid `display: gap`)
   — these alone repair the banner and the closure-control layout.
4. Move every inline `style="…"` in `index.html` into semantic classes.
5. Build the shared portfolio frame: `SAAD AHMAD` wordmark, `Work · Resume ·
   Contact` nav, footer with repo name, one-line "what it proves", GitHub handle.
6. KPI rail for route metrics — `tabular-nums`, live delta arrows, motion
   gated behind `prefers-reduced-motion`.
7. Responsive: 375 collapses the KPI rail into a drawer and lets the map own the
   screen; 768 two-column; 1280/1440 the dense console layout.
8. Accessibility: landmarks, `aria-label`s, real `<label for>` bindings, visible
   `:focus-visible` ring, ≥44px targets, AA/AAA contrast computed and recorded.
9. Replace `alert()` with an inline `role="alert"` error region (kills the focus
   trap and gives the console a real error state).
10. Move panel titles to static HTML wrappers so the app and its screenshots
    agree; update the screenshot specs' hard-coded colours to the new palette.
11. Loading and empty states for every panel; closure list gains colour coding
    and grouping instead of an undifferentiated 128-row wall.
12. MapLibre legend + closure-marker controls: keyboard-navigable layer toggles,
    AA-contrast legend chips.

## Expected post-fix profile

If 1–12 land, the caps that currently bind dimensions 1, 2, 3, 4, 5, 8, 9 and
10 are all lifted by construction, which is what makes a 9.5+ average with zero
sub-9 dimensions reachable. Dimension 6 is genuinely unverified at baseline and
is the highest-risk dimension in Stage 3, because it is the only one whose
evidence does not yet exist at any viewport below 1440.