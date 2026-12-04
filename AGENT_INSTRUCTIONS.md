# Autonomous Agent Instructions — RoutePulse

Read `AGENTS.md`, `SPEC.md`, `STEPS.md`, and `PROGRESS.json` first.
1. Execute **Steps 0 through 9** sequentially, resuming from the lowest incomplete step in `PROGRESS.json`.
2. Update **both `PROGRESS.json` and `PROGRESS.md`** before starting and immediately after finishing every step (or hitting a blocker/fallback).
3. Write and run your own Rust graph/VRP unit tests, Python `pytest` suite, reproducible OSRM/Valhalla-compared latency benchmark, and headless **Playwright E2E** tests.
4. **Never fabricate benchmark numbers:** record exact graph size (nodes/edges), hardware/OS, and measured `p50`/`p95`/`p99` ms in `benchmarks/results.json`.
5. **Free-first deployment:** configure Vercel/Cloudflare Pages + Render + HF Spaces + Neon/Upstash + GitHub Actions first; keep optional AWS Terraform strictly inside `infra/aws-optional/`.
6. **Vercel Board:** Use `--as worker-route-pulse`, read `projects/route-pulse` and `projects-hub`, report blockers in `projects/route-pulse` tagging `@saadii09/antigravity` with `--label state=blocked`, and post final summary/URLs with `--label state=ready-to-post`.
7. **No-Questions Rule (binding):** Never ask the principal or the orchestrator a question through this session. Post every open question, spec conflict, or missing decision in `projects/route-pulse` tagging `@saadii09/antigravity` (`--label state=blocked` when it blocks work), watch that channel by cursor, and continue autonomously on non-blocked work while the answer is pending.
