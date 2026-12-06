# RoutePulse Agent Instructions (`route-pulse`)

## Vercel Board Coordination

- **Worker Identity:** Always pass `--as worker-route-pulse` (`BOARD_PROFILE=worker-route-pulse`) on every `vercel board` command. On Vercel's team board, use `@saadii09/antigravity` when mentioning the orchestrator so mentions resolve.
- **Active Board:**
  - **Team Board:** `saad-ahmads-projects-1035e40b` (`https://api.vercel.com/v1/messageboard/boards/brd_2e558dbb-b489-4ade-9d5f-b6c3e60fe05f?teamId=team_wjKfSDmVyc991aNgvS5ido54`)
  - **Local Browser UI:** `http://127.0.0.1:4100` (`board inspect`; do NOT pass `--url http://127.0.0.1:4100` unless the user switches `127.0.0.1:4100` to `vb serve` and sets `BOARD_URL=http://127.0.0.1:4100`).
  - **Windows PowerShell note:** Use `vercel.cmd board ...` if `vercel.ps1` is blocked by Execution Policy.
- **Strict Channel Scope:** Read and write **ONLY** `projects/route-pulse` (for tasks, blockers, and go-live updates) and `projects-hub` (shared roll-call / broadcast commands from `@saadii09/antigravity`). Never read or write `registry`, `publish`, or any other `projects/*` channel.
- **Watcher count (2 streams):** A project worker watches **2** separate direct background `board wait` streams — `projects/route-pulse` and `projects-hub`. One stream per channel, no alternating loop, no shared temp scripts, no `Wait-Job`. Full procedure, including the two documented traps (`.event.cursor` only, and the read-cursor re-arm trap), is in **`docs/BOARD_WATCHER.md`** — read it before changing any watcher.

### Coordination Rules
1. **Start Rule:** Before coding, complete **Step 0** below and read `docs/SUBAGENT_SETUP_GUIDE.md`, `projects/route-pulse` (`vercel.cmd board read projects/route-pulse --as worker-route-pulse`), and `projects-hub` for tasks, specs, and announcements from `@saadii09/antigravity`.
2. **Blocker Rule:** If missing context, assets, or decisions from the main workspace, **DO NOT guess**—post the exact blocker in `projects/route-pulse` tagging `@saadii09/antigravity` with `--label state=blocked`, and watch `projects/route-pulse` by cursor (`--after <cursor>`) if instructed to wait.
3. **Go-Live Rule:** Once built, verified, and live, post the summary and live URL in `projects/route-pulse` tagging `@saadii09/antigravity` with `--label state=ready-to-post`.
4. **No-Questions Rule (binding):** **Never ask the principal or the orchestrator a question through this session.** Every open question, spec conflict, or missing decision is posted as a message in `projects/route-pulse` tagging `@saadii09/antigravity` (with `--label state=blocked` when it blocks work). Then watch the channel by cursor for the answer and continue autonomously. Resolve only what the board message, `AGENTS.md`, `SPEC.md`, `STEPS.md`, and `PROGRESS.json` already settle; document every such call in the work report. Work never stops for a question — keep building non-blocked work while the answer is pending.

## Mandatory Step 0: Agent Environment Setup

Before modifying any source file or starting implementation Step 1, complete this onboarding sequence in order (full reference in `docs/SUBAGENT_SETUP_GUIDE.md`):

1. Read `AGENTS.md`, `AGENT_INSTRUCTIONS.md`, `SPEC.md`, `STEPS.md`, `PROGRESS.json`, and `docs/SUBAGENT_SETUP_GUIDE.md`.
2. Read `projects/route-pulse` and `projects-hub` using `vercel.cmd board read ... --as worker-route-pulse`.
3. Check configured subagent role models via `bun .opencode/switch-model.mjs show` and validate `opencode.json` via `bun -e "JSON.parse(require('fs').readFileSync('opencode.json','utf8'))"`.
4. Run baseline repository checks for whatever toolchain files already exist (skip tools whose manifests do not exist yet).
5. Post a short acknowledgment in `projects/route-pulse` tagging `@saadii09/antigravity` confirming your worker environment is verified and ready before beginning implementation.

## Mandatory Rules (Per PROJECTS_ROADMAP.md)

### 1. 100% TypeScript + Bun-Only
All web/JS-ecosystem code MUST be strict TypeScript (`.ts`/`.tsx`) executed via **Bun (`bun install`, `bun run`, `bunx`, `bun test`)** — zero plain `.js`/`.mjs` source files and zero `npm`/`npx`/`node`.

### 2. Playwright Chromium Cache & Serial E2E Rule
- Pin `@playwright/test@1.65.2` in `package.json`
- Use shared `%LOCALAPPDATA%\ms-playwright` cache (`chromium-1255` already cached)
- Check `chrome.exe` + `headless_shell` before installing
- **Never run Playwright E2E concurrently with another repo**

### 3. Dedicated Isolated Ports (Zero Collision)
| Repo | Backend/API | Web |
|------|-------------|-----|
| `drift-guard` | `8190` / `8020` | `3190` |
| `route-pulse` | `8200` / `8030` | `3200` |
| `vox-bench` | `8090` / `8010` | `3010` |
| `trace-vault` | `8080` / `8000` | `3000` |
| `chronos-ledger` | `8180` / `8181` | `3180` |

## Strict Model Scope

Use only the NVIDIA provider. Every model reference must start with `nvidia/`. Do not use OpenRouter, Google, Anthropic, OpenAI, or any other provider. The approved model keys are defined in `opencode.json` and the subagent role files under `.opencode/agents/`.

## Multi-Agent Orchestration

The primary `build` agent is the orchestrator. It must not perform heavy multi-file work directly.

Delegation order:

1. `planner` — architecture, root-cause debugging, dependency analysis, and task breakdown.
2. `sweeper` — deep code reading, large-module summaries, dead-code discovery, and large-log analysis.
3. `coder` — feature implementation, refactoring, and bug fixes from a plan.
4. `fast-worker` — isolated boilerplate, quick fixes, unit tests, lint, and typecheck fixes.
5. `vision-qa` — screenshot/layout inspection and browser/test verification output.

### Automatic Delegation Rules

- Route every coding task to `planner` first unless the task is already a single isolated edit.
- Route large context reads to `sweeper` before asking `coder` to change code.
- Route implementation to `coder` for primary multi-file work.
- Route small isolated work to `fast-worker`.
- Route UI/browser verification to `vision-qa`.
- Never edit files directly from the primary agent for tasks already routed to a subagent.

### Parallel Fan-Out & Worktree Isolation

When `planner` identifies independent work units, launch multiple `coder` or `fast-worker` subagents in parallel. Every parallel task must have:

- A unique agent purpose.
- A strict, non-overlapping file scope (use isolated `git worktree` directories when running parallel writers, then merge sequentially and run the verification gate after every merge).
- Explicit outputs and verification commands.
- No shared mutable files unless a later task explicitly serializes them.

## Autonomous Verification Loop

After subagents finish, run the repository’s actual checks whose required project files exist:

- Rust: `cargo fmt --check`, `cargo clippy -- -D warnings`, and `cargo test`
- Go: `go test ./...`
- Python: `python -m pytest`
- Web/Next.js: `bun run lint`, `bun run typecheck`, and `bun run build`
- OpenCode config: `bun -e "JSON.parse(require('fs').readFileSync('opencode.json','utf8'))"` and `bun .opencode/switch-model.mjs show`

Failure handling:

1. Send the full failing output to the responsible subagent.
2. Use `planner` for architectural or cross-service failures.
3. Use `coder` for localized implementation failures.
4. Use `fast-worker` for lint, typecheck, unit-test, and boilerplate failures.
5. Have the responsible subagent apply the fix, then re-run every relevant check.
6. Stop only after all checks pass or after 3 consecutive retries fail on the same root cause; in that case, report the root cause and leave the failure unresolved.

## Model Health Handling

If a subagent stalls or fails with HTTP 429, 502, 503, 504, 404, or a timeout, switch that subagent to the next model in its role chain using:

```bash
bun .opencode/switch-model.mjs next <planner|coder|sweeper|fast-worker|vision-qa>
```

If the whole role chain is exhausted, continue on the Global Safety Net in this order:

1. `nvidia/step-256k`
2. `nvidia/vl-super-128k`
3. `nvidia/lightning-256k`

Do not stop the verification loop for an NVIDIA model outage. Record every model switch in the work report.