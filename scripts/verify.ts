// verify.ts — RoutePulse verification gate runner (Task 9).
//
// Runs the repository's real checks in sequence and stops at the first
// failure, forwarding stdio so every step's own output is visible in order:
//
//   typecheck -> lint -> test -> build -> bench
//
// Usage:  bun run verify     (root package.json `verify` script)
//         bun run scripts/verify.ts
//
// The exit code is the failing step's exit code (0 when every step passes).
// Each command is the exact argv array handed to Bun.spawn — never a shell
// string — so no quoting/glob rules leak in on any platform. On Windows the
// argv is ["bun", "run", "<script>"], which resolves bun.exe through $PATH.
//
// The runner is injected (CommandRunner) so the ordering / fail-fast contract
// can be proven in scripts/verify.test.ts without executing the real suite.

import { resolve } from "node:path";

/** One gate step: a display name plus the exact argv passed to the runner. */
export interface GateStep {
  readonly name: string;
  readonly cmd: readonly string[];
}

/** Runs a command and resolves to its exit code. Injected so tests can stub it. */
export type CommandRunner = (cmd: readonly string[]) => Promise<number>;

/**
 * The gate, in the plan's Task 9 order. Each argv is three tokens:
 * `bun run <script-name>` executed from the repository root — no shell, no
 * `&&` chaining, no string interpolation of paths.
 */
export const GATE_STEPS: readonly GateStep[] = [
  { name: "typecheck", cmd: ["bun", "run", "typecheck"] },
  { name: "lint", cmd: ["bun", "run", "lint"] },
  { name: "test", cmd: ["bun", "run", "test"] },
  { name: "build", cmd: ["bun", "run", "build"] },
  { name: "bench", cmd: ["bun", "run", "bench"] },
];

/** Exit code used when a command could not be launched at all (cf. shells' 127). */
export const RUNNER_ERROR_EXIT = 127;

/** Repository root (this file lives in <root>/scripts). */
const REPO_ROOT = resolve(import.meta.dir, "..");

/**
 * The production command runner: `Bun.spawn` with inherited stdio, awaited to
 * its exit code. Throws when the executable is missing, which runGate maps to
 * RUNNER_ERROR_EXIT.
 */
export const spawnRunner: CommandRunner = async (cmd) => {
  const proc = Bun.spawn({
    cmd: [...cmd],
    cwd: REPO_ROOT,
    stdio: ["inherit", "inherit", "inherit"],
  });
  return await proc.exited;
};

/**
 * Runs `steps` in order through `runner`, printing one PASS/FAIL line per
 * step. Returns 0 when every step passes, the first non-zero exit code
 * otherwise (RUNNER_ERROR_EXIT if a command could not be launched). Steps
 * after the first failure are never started.
 */
export async function runGate(
  steps: readonly GateStep[],
  runner: CommandRunner,
  write: (line: string) => void = console.log
): Promise<number> {
  for (const [index, step] of steps.entries()) {
    const position = `${index + 1}/${steps.length}`;
    const remaining = steps
      .slice(index + 1)
      .map((s) => s.name)
      .join(", ");
    write(`[verify] ${position} ${step.name}: running ${step.cmd.join(" ")}`);

    let code: number;
    try {
      code = await runner(step.cmd);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      write(`[verify] ${position} ${step.name}: FAIL (could not launch: ${message})`);
      write(
        `[verify] FAILED at step '${step.name}': command could not be launched (exit ${RUNNER_ERROR_EXIT}).`
      );
      return RUNNER_ERROR_EXIT;
    }

    if (code === 0) {
      write(`[verify] ${position} ${step.name}: PASS (exit 0)`);
      continue;
    }

    write(`[verify] ${position} ${step.name}: FAIL (exit ${code})`);
    write(
      `[verify] FAILED at step '${step.name}': exit ${code}; ` +
        `stopped before ${remaining.length > 0 ? remaining : "no remaining steps"}.`
    );
    return code;
  }

  write(`[verify] PASS: all ${steps.length} gate steps exited 0 (${steps.map((s) => s.name).join(" -> ")})`);
  return 0;
}

if (import.meta.main) {
  const code = await runGate(GATE_STEPS, spawnRunner);
  process.exit(code);
}