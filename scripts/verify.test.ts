// verify.test.ts — proofs for the Task 9 verification gate.
//
// The gate's real job (running tsc, bun test, the benchmark) is too slow to
// execute here, so the runner is injected: a fake CommandRunner records the
// argv every step is asked to run and replies with scripted exit codes. What
// is asserted is the contract — ordering, fail-fast, exit-code forwarding and
// the argv shape. The production runner's spawn behaviour is proven separately
// with two real, fast processes (`bun --version`, `bun -e "process.exit(42)"`).

import { describe, expect, test } from "bun:test";
import {
  GATE_STEPS,
  RUNNER_ERROR_EXIT,
  runGate,
  spawnRunner,
  type CommandRunner,
} from "./verify";

type CommandLog = readonly string[][];

/** A runner that records every argv and returns scripted exit codes in order. */
function recordingRunner(codes: readonly number[]): {
  readonly runner: CommandRunner;
  readonly calls: CommandLog;
} {
  const calls: string[][] = [];
  const queue = [...codes];
  const runner: CommandRunner = async (cmd) => {
    calls.push([...cmd]);
    const code = queue.shift();
    if (code === undefined) throw new Error("recording runner ran out of scripted exit codes");
    return code;
  };
  return { runner, calls };
}

/** A runner that returns `exitCode` for step `failIndex` and 0 everywhere else. */
function failingRunner(failIndex: number, exitCode: number): {
  readonly runner: CommandRunner;
  readonly calls: CommandLog;
} {
  const calls: string[][] = [];
  const runner: CommandRunner = async (cmd) => {
    calls.push([...cmd]);
    return calls.length - 1 === failIndex ? exitCode : 0;
  };
  return { runner, calls };
}

/** Runs the gate with a stub runner and captures the lines it prints. */
async function gateWith(
  runner: CommandRunner,
  lines: string[]
): Promise<number> {
  return await runGate(GATE_STEPS, runner, (line) => lines.push(line));
}

describe("gate step table", () => {
  test("holds the five checks in the plan's Task 9 order", () => {
    expect(GATE_STEPS.map((step) => step.name)).toEqual([
      "typecheck",
      "lint",
      "test",
      "build",
      "bench",
    ]);
  });

  test("each step is the argv array [\"bun\", \"run\", \"<script>\"], never a shell string", () => {
    for (const step of GATE_STEPS) {
      expect(step.cmd).toEqual(["bun", "run", step.name]);
      expect(step.cmd).toHaveLength(3);
      for (const token of step.cmd) {
        expect(token).not.toContain(" ");
        expect(token).not.toContain("&&");
        expect(token).not.toContain("|");
        expect(token).not.toContain(";");
        expect(token).not.toContain(">");
        expect(token).not.toContain("<");
        expect(token).not.toContain("`");
      }
    }
  });
});

describe("ordering", () => {
  test("runs the five commands in order and returns 0 when all pass", async () => {
    const { runner, calls } = recordingRunner([0, 0, 0, 0, 0]);
    expect(await gateWith(runner, [])).toBe(0);
    expect(calls).toEqual([
      ["bun", "run", "typecheck"],
      ["bun", "run", "lint"],
      ["bun", "run", "test"],
      ["bun", "run", "build"],
      ["bun", "run", "bench"],
    ]);
  });

  test("prints a PASS line per step plus a final all-green summary", async () => {
    const lines: string[] = [];
    const { runner } = recordingRunner([0, 0, 0, 0, 0]);
    const code = await gateWith(runner, lines);
    expect(code).toBe(0);
    // one "running" line and one "PASS" line per step, plus the final summary.
    expect(lines).toHaveLength(GATE_STEPS.length * 2 + 1);
    for (const step of GATE_STEPS) {
      expect(lines.filter((line) => line.includes(` ${step.name}: PASS (exit 0)`))).toHaveLength(1);
    }
    expect(lines.at(-1) ?? "").toContain("PASS: all 5 gate steps exited 0");
    expect(lines.at(-1) ?? "").toContain("typecheck -> lint -> test -> build -> bench");
  });
});

describe("fail fast", () => {
  test("a non-zero exit at step 2 (lint) stops the sequence: steps 3-5 never run", async () => {
    const { runner, calls } = recordingRunner([0, 1]);
    const lines: string[] = [];
    const code = await gateWith(runner, lines);
    expect(code).toBe(1);
    expect(calls).toHaveLength(2);
    expect(calls.map((cmd) => cmd[2])).toEqual(["typecheck", "lint"]);
    expect(lines.at(-1) ?? "").toContain("FAILED at step 'lint': exit 1");
  });

  test("returns the failing step's own exit code, whatever it is, and skips the rest", async () => {
    const exitCodes = [1, 2, 7, 42];
    for (const exitCode of exitCodes) {
      const { runner, calls } = failingRunner(1, exitCode);
      const code = await gateWith(runner, []);
      expect(code).toBe(exitCode);
      expect(calls).toHaveLength(2);
      expect(calls.map((cmd) => cmd[2])).toEqual(["typecheck", "lint"]);
    }
  });

  test("every step position short-circuits the steps after it", async () => {
    for (const failIndex of GATE_STEPS.keys()) {
      const { runner, calls } = failingRunner(failIndex, 3);
      expect(await gateWith(runner, [])).toBe(3);
      expect(calls.map((cmd) => cmd[2])).toEqual(
        GATE_STEPS.slice(0, failIndex + 1).map((s) => s.name)
      );
      expect(calls).toHaveLength(failIndex + 1);
    }
  });

  test("a failure at the last step still returns that step's code after running all five", async () => {
    const last = GATE_STEPS.length - 1;
    const { runner, calls } = failingRunner(last, 5);
    expect(await gateWith(runner, [])).toBe(5);
    expect(calls).toHaveLength(GATE_STEPS.length);
  });

  test("the final line names the failing step, its exit code and the skipped steps", async () => {
    const lines: string[] = [];
    const { runner } = failingRunner(1, 2);
    const code = await gateWith(runner, lines);
    expect(code).toBe(2);
    expect(lines.at(-1) ?? "").toContain("FAILED at step 'lint': exit 2");
    expect(lines.at(-1) ?? "").toContain("test, build, bench");
  });

  test("a runner that cannot launch a command stops the gate and reports RUNNER_ERROR_EXIT", async () => {
    const calls: string[][] = [];
    const runner: CommandRunner = async (cmd) => {
      calls.push([...cmd]);
      throw new Error("Executable not found in $PATH: \"bun\"");
    };
    const lines: string[] = [];
    expect(await gateWith(runner, lines)).toBe(RUNNER_ERROR_EXIT);
    expect(calls).toHaveLength(1);
    expect(lines.at(-1) ?? "").toContain(String(RUNNER_ERROR_EXIT));
  });
});

describe("production spawn runner (real processes, kept fast)", () => {
  test("launches the argv array directly and forwards exit 0", async () => {
    expect(await spawnRunner(["bun", "--version"])).toBe(0);
  });

  test("forwards a real non-zero exit code", async () => {
    expect(await spawnRunner(["bun", "-e", "process.exit(42)"])).toBe(42);
  });

  test("throws when the executable is missing, which runGate maps to RUNNER_ERROR_EXIT", async () => {
    let thrown: unknown = null;
    try {
      await spawnRunner(["route-pulse-no-such-binary-xyz"]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
  });
});