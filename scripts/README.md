# scripts/ — verification gate

`scripts/verify.ts` is the repo's verification gate. Running `bun run verify` executes the
five real checks in a fixed order — **typecheck → lint → test → build → bench** — each as
a plain `bun run <script>` argv array spawned from the repository root with inherited stdio,
so every step's own output appears in order in your terminal. The gate stops at the first
step that exits non-zero and returns that step's exit code, and the final summary line names
the failing step, its exit code and the steps it skipped. `verify.test.ts` pins the ordering,
the fail-fast behaviour and the exit-code forwarding with a stubbed runner (plus two real,
fast spawns), so the gate's contract is tested without re-running the whole suite.