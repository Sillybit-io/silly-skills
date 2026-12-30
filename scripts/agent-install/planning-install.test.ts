/**
 * The real installer, installing the six planning personas, into a
 * completely detached consuming project — no dependency on this checkout
 * once the copy is made. Confirms D7's promise: a consumer that only has the
 * installed skill packages and wrappers can still build and resume a plan.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validate } from "../catalogue/validate.ts";

setDefaultTimeout(60_000);

const repo = join(import.meta.dir, "..", "..");
const INSTALLER = join(repo, "scripts/agent-install.sh");
const PERSONAS = ["plan-writer", "plan-reviewer", "plan-scout", "plan-builder", "plan-loop", "plan-result-reviewer"] as const;
const TOOLS = ["claude-code", "opencode", "grok-build", "cursor"] as const;
// The installer's --dest form writes one file per persona, named for the
// persona, not the tool: agent-install.sh --tool grok-build --dest <dir> writes
// <dir>/<persona>.md, matching what each tool's own default directory
// (.claude/agents/, .opencode/agents/, .grok/agents/) expects. cursor is the
// deprecated name for grok-build and installs the same file.
const SOURCE_FILE = { "claude-code": "claude-code.md", opencode: "opencode.md", "grok-build": "grok-build.md", cursor: "grok-build.md" } as const;

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "planning-install-"));
  dirs.push(d);
  return d;
}

function sh(cmd: string, args: string[], cwd: string): { code: number; out: string } {
  const p = Bun.spawnSync([cmd, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
}

/** Copies only what a consumer would get: the skill packages a persona needs,
 * and its installed wrapper — nothing else from this checkout. */
function detachedInstall(dest: string, tool: (typeof TOOLS)[number], personas: readonly string[]): void {
  const skillsDir = join(dest, "skills", "planning");
  mkdirSync(skillsDir, { recursive: true });
  const skillOf: Record<string, string> = {
    "plan-writer": "plan-writer",
    "plan-reviewer": "plan-review",
    "plan-scout": "plan-scout",
    "plan-builder": "plan-builder",
    "plan-loop": "plan-loop",
    "plan-result-reviewer": "plan-result-review",
  };
  const needed = new Set<string>();
  for (const p of personas) needed.add(skillOf[p]);
  // D7's explicit dependency graph: builder/loop/result-review need
  // plan-review's validator; loop also needs plan-writer; builder needs
  // plan-result-review.
  if (needed.has("plan-builder")) {
    needed.add("plan-review");
    needed.add("plan-result-review");
  }
  if (needed.has("plan-loop")) {
    needed.add("plan-review");
    needed.add("plan-writer");
  }
  if (needed.has("plan-result-review")) needed.add("plan-review");
  for (const skill of needed) {
    if (!existsSync(join(skillsDir, skill))) cpSync(join(repo, "skills/planning", skill), join(skillsDir, skill), { recursive: true });
  }
  const agentsDir = join(dest, "agents_install");
  mkdirSync(agentsDir, { recursive: true });
  const r = sh("sh", [INSTALLER, "--tool", tool, "--agent", personas.join(","), "--dest", agentsDir], repo);
  expect({ tool, personas, exit: r.code, out: r.out }).toEqual({ tool, personas, exit: 0, out: r.out });
}

describe("planning-install: detached installation, one persona per tool", () => {
  for (const tool of TOOLS) {
    for (const persona of PERSONAS) {
      test(`${persona} installs for ${tool} into a fresh, detached destination`, () => {
        const dest = tempDir();
        detachedInstall(dest, tool, [persona]);
        const installed = join(dest, "agents_install", `${persona}.md`);
        expect(existsSync(installed)).toBe(true);
        const original = readFileSync(join(repo, "agents", persona, SOURCE_FILE[tool]));
        expect(readFileSync(installed).equals(original)).toBe(true);
        if (persona === "plan-builder") {
          const builder = join(dest, "skills/planning/plan-builder");
          expect(existsSync(join(builder, "references/model-choice.md"))).toBe(true);
          const helper = sh("bun", [join(builder, "scripts/record-nonlaunch.ts"), "--help"], dest);
          expect(helper.code).toBe(0);
          expect(helper.out).toContain("Usage: record-nonlaunch");
        }
      });
    }
  }

  test("a second install without --force preserves the existing file", () => {
    const dest = tempDir();
    detachedInstall(dest, "claude-code", ["plan-builder"]);
    const installed = join(dest, "agents_install", "plan-builder.md");
    writeFileSync(installed, "tampered\n");
    const r = sh("sh", [INSTALLER, "--tool", "claude-code", "--agent", "plan-builder", "--dest", join(dest, "agents_install")], repo);
    expect(r.code).not.toBe(0);
    expect(readFileSync(installed, "utf8")).toBe("tampered\n");
  });

  test("plan-scout takes an OpenAI model: only the model line changes", () => {
    const overrides = [
      { tool: "opencode", model: "openai/gpt-6-luna" },
      { tool: "grok-build", model: "gpt-5.6-luna" },
      { tool: "cursor", model: "gpt-5.6-luna" },
    ] as const;
    for (const { tool, model } of overrides) {
      const dest = tempDir();
      const r = sh("sh", [INSTALLER, "--tool", tool, "--agent", "plan-scout", "--model", model, "--dest", dest], repo);
      expect({ tool, exit: r.code, out: r.out }).toEqual({ tool, exit: 0, out: r.out });
      const source = readFileSync(join(repo, "agents", "plan-scout", SOURCE_FILE[tool]), "utf8").split("\n");
      const installed = readFileSync(join(dest, "plan-scout.md"), "utf8").split("\n");
      const modelAt = source.findIndex((line) => line.startsWith("model: "));
      expect({ tool, sourceHasModelLine: modelAt > 0 }).toEqual({ tool, sourceHasModelLine: true });
      // The exact line rules out an effort part: no OpenCode #<variant> and no
      // Grok Build [effort=...] suffix.
      expect({ tool, line: installed[modelAt] }).toEqual({ tool, line: `model: ${model}` });
      expect({ tool, rest: installed.filter((_, i) => i !== modelAt) }).toEqual({ tool, rest: source.filter((_, i) => i !== modelAt) });
    }
  });
});

describe("planning-install: plan-researcher finds each research skill it may choose", () => {
  const RESEARCH = ["idea-research", "technical-research", "ui-ux-research"] as const;
  // The project folder each host's body reads first, for one research skill.
  const FIRST_COPY = { "claude-code": ".claude/skills", opencode: ".agents/skills", "grok-build": ".agents/skills" } as const;

  for (const tool of ["claude-code", "opencode", "grok-build"] as const) {
    test(`${tool}: the installed wrapper is the shipped file, and the first project copy it names for each research skill is that skill`, () => {
      const project = tempDir();
      for (const skill of RESEARCH) cpSync(join(repo, "skills/research", skill), join(project, FIRST_COPY[tool], skill), { recursive: true });
      const dest = join(project, "agents_install");
      const r = sh("sh", [INSTALLER, "--tool", tool, "--agent", "plan-researcher", "--dest", dest], repo);
      expect({ tool, exit: r.code, out: r.out }).toEqual({ tool, exit: 0, out: r.out });
      const installed = readFileSync(join(dest, "plan-researcher.md"), "utf8");
      expect(installed).toBe(readFileSync(join(repo, "agents/plan-researcher", SOURCE_FILE[tool]), "utf8"));
      for (const skill of RESEARCH) {
        const first = `${FIRST_COPY[tool]}/${skill}/SKILL.md`;
        expect({ tool, skill, named: installed.includes(`\`${first}\``) }).toEqual({ tool, skill, named: true });
        const name = /^name: (.+)$/m.exec(readFileSync(join(project, first), "utf8"))?.[1];
        expect({ tool, skill, name }).toEqual({ tool, skill, name: skill });
      }
    });
  }
});

describe("planning-install: catalogue regression check is meaningful", () => {
  test("validate()'s skill and persona counts equal the directories actually on disk", () => {
    const result = validate(repo);
    const { readdirSync, statSync } = require("node:fs") as typeof import("node:fs");
    const categories = ["ai-health", "docs", "engineering", "planning", "research", "review", "workflow"];
    let onDisk = 0;
    let planningOnDisk = 0;
    for (const category of categories) {
      const dir = join(repo, "skills", category);
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir)) {
        if (existsSync(join(dir, name, "SKILL.md"))) {
          onDisk++;
          if (category === "planning") planningOnDisk++;
        }
      }
    }
    expect(result.skillCount).toBe(onDisk);
    expect(result.skillCount).toBe(26);
    const readme = readFileSync(join(repo, "README.md"), "utf8");
    const guide = readFileSync(join(repo, "docs/planning.md"), "utf8");
    expect(readme).toContain(`![Skills: ${onDisk}](https://img.shields.io/badge/skills-${onDisk}-blue)`);
    expect(readme).toContain("Install everything — all twenty-six skills.");
    expect(readme.match(/^\| [a-z-]+ \| \[[^\]]+\]\(skills\/[^)]+\/SKILL\.md\) \|/gm)).toHaveLength(onDisk);
    expect(planningOnDisk).toBe(7);
    expect(guide).toContain("Six workflow skills");
    expect(guide).toContain("get all seven, including the standalone advice skill");
    const personas = readdirSync(join(repo, "agents")).filter((name) => statSync(join(repo, "agents", name)).isDirectory());
    expect(result.agentCount).toBe(personas.length);
    expect(result.agentCount).toBe(14);
  });
});
