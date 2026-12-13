/**
 * Installs plan-writer, ui-engineer, and the three reviewers for each tool with
 * the real installer and compares every installed `model:` and `effort:` line with one table.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

setDefaultTimeout(60_000);

const repo = join(import.meta.dir, "..", "..");
const INSTALLER = join(repo, "scripts/agent-install.sh");
const TOOLS = ["claude-code", "opencode", "cursor"] as const;
type Tool = (typeof TOOLS)[number];
const PERSONAS = ["plan-writer", "ui-engineer", "plan-reviewer", "plan-result-reviewer", "bug-fix-reviewer"] as const;
type Persona = (typeof PERSONAS)[number];
type Pin = { model: string | null; effort: string | null };

/** What each installed file pins. Claude Code runs Claude models only, so its reviewers pin `opus`; OpenCode carries the effort as a `#<variant>`, and Grok Build as an `[effort=...]` suffix. */
const PINS: Record<Tool, Record<Persona, Pin>> = {
  "claude-code": {
    "plan-writer": { model: "fable", effort: "high" },
    "ui-engineer": { model: "opus", effort: "high" },
    "plan-reviewer": { model: "opus", effort: "high" },
    "plan-result-reviewer": { model: "opus", effort: "high" },
    "bug-fix-reviewer": { model: "opus", effort: "high" },
  },
  opencode: {
    "plan-writer": { model: "anthropic/claude-fable-5-2#high", effort: null },
    "ui-engineer": { model: "anthropic/claude-opus-5-5#high", effort: null },
    "plan-reviewer": { model: "openai/gpt-6.3-astra#high", effort: null },
    "plan-result-reviewer": { model: "openai/gpt-6.3-astra#high", effort: null },
    "bug-fix-reviewer": { model: "openai/gpt-6.3-astra#high", effort: null },
  },
  cursor: {
    "plan-writer": { model: "claude-fable-5-2[effort=high]", effort: null },
    "ui-engineer": { model: "claude-opus-5-5[effort=high]", effort: null },
    "plan-reviewer": { model: "gpt-6.3-astra[effort=high]", effort: null },
    "plan-result-reviewer": { model: "gpt-6.3-astra[effort=high]", effort: null },
    "bug-fix-reviewer": { model: "gpt-6.3-astra[effort=high]", effort: null },
  },
};

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

function frontmatterValue(text: string, key: string): string | null {
  const lines = text.split("\n");
  if (lines[0] !== "---") return null;
  const end = lines.indexOf("---", 1);
  const line = lines.slice(1, end).find((l) => l.startsWith(`${key}:`));
  return line === undefined ? null : line.slice(key.length + 1).trim();
}

function installedPins(tool: Tool, extra: string[] = []): Record<Persona, Pin> {
  const dest = mkdtempSync(join(tmpdir(), "model-pins-install-"));
  dirs.push(dest);
  const p = Bun.spawnSync(["sh", INSTALLER, "--tool", tool, "--agent", PERSONAS.join(","), "--agents-dir", join(repo, "agents"), "--dest", dest, ...extra], { cwd: dest, stdout: "pipe", stderr: "pipe" });
  const out = p.stdout.toString() + p.stderr.toString();
  expect({ tool, exit: p.exitCode, out }).toEqual({ tool, exit: 0, out });
  const pins = {} as Record<Persona, Pin>;
  for (const persona of PERSONAS) {
    const text = readFileSync(join(dest, `${persona}.md`), "utf8");
    pins[persona] = { model: frontmatterValue(text, "model"), effort: frontmatterValue(text, "effort") };
  }
  return pins;
}

describe("model pins: installed model and effort lines", () => {
  test("every tool installs the pins the table names for plan-writer, ui-engineer, and the three reviewers", () => {
    const installed = Object.fromEntries(TOOLS.map((tool) => [tool, installedPins(tool)]));
    expect(installed).toEqual(PINS);
  });

  test("the pins are read from the installed files: an --effort override shows in every one", () => {
    const installed = installedPins("cursor", ["--effort", "low"]);
    expect(installed["plan-reviewer"]).toEqual({ model: "gpt-6.3-astra[effort=low]", effort: null });
    expect(PERSONAS.filter((persona) => JSON.stringify(installed[persona]) === JSON.stringify(PINS.cursor[persona]))).toEqual([]);
  });
});
