/**
 * Tests for scripts/agent-install.sh.
 *
 * Runs the real script with `sh` against a fresh temp fixture and a fresh
 * temp destination for every test. Nothing is committed to the repository.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFrontmatter } from "./validate.ts";

const script = join(import.meta.dir, "agent-install.sh");
const roots: string[] = [];

function newDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-install-test-"));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

type Tool = "claude-code" | "opencode" | "grok-build" | "cursor";

const GROK_BUILD_BODY = ["---", "name: plan-review", "description: Reviews a plan.", "model: gpt-6-astra[effort=max]", "readonly: false", "---", "", "Body.", ""].join("\n");

const WRAPPER_BODY: Record<Tool, string> = {
  "claude-code": ["---", "name: plan-review", "description: Reviews a plan.", "model: opus", "effort: max", "skills: [plan-review]", "---", "", "Body.", ""].join("\n"),
  opencode: ["---", "description: Reviews a plan.", "mode: subagent", "model: openai/gpt-6-astra", "reasoningEffort: max", "---", "", "Body.", ""].join("\n"),
  "grok-build": GROK_BUILD_BODY,
  cursor: GROK_BUILD_BODY,
};

/** The wrapper file each tool reads from a persona folder. cursor is the deprecated name for grok-build. */
const SOURCE_FILE: Record<Tool, string> = { "claude-code": "claude-code.md", opencode: "opencode.md", "grok-build": "grok-build.md", cursor: "grok-build.md" };

/** The one stderr line the deprecated tool name prints. */
const CURSOR_NOTE = "note: --tool cursor is deprecated; use --tool grok-build (Grok Build's terminal app reads .grok/agents)\n";

/** Writes agentsDir/<persona>/<source file> for the given tools. */
function writeWrapper(agentsDir: string, persona: string, tools: Tool[]): void {
  const personaDir = join(agentsDir, persona);
  mkdirSync(personaDir, { recursive: true });
  for (const tool of tools) {
    writeFileSync(join(personaDir, SOURCE_FILE[tool]), WRAPPER_BODY[tool], "utf8");
  }
}

const RESEARCH_SKILLS = ["idea-research", "technical-research", "ui-ux-research"] as const;

/** One route line per research skill with its three paths in order, no other path, and the refusals for no copy and a malformed first copy. */
function researcherGrokDifferences(body: string): string[] {
  const differences: string[] = [];
  const triple = (skill: string) => [".agents", ".cursor", ".grok"].map((dir) => `\`${dir}/skills/${skill}/SKILL.md\``);
  for (const skill of RESEARCH_SKILLS) {
    const [a, c, g] = triple(skill);
    const lines = body.split("\n").filter((line) => line.startsWith(`- \`${skill}\`: \`.`));
    if (lines.length !== 1 || lines[0] !== `- \`${skill}\`: ${a}, ${c}, then ${g}.`) differences.push(`${skill}: the route line does not list its three paths in order`);
  }
  const named = [...body.matchAll(/`[^`\s]*skills\/[a-z0-9-]+\/SKILL\.md`/g)].map((m) => m[0]);
  if (named.join(" ") !== RESEARCH_SKILLS.flatMap(triple).join(" ")) differences.push("the named paths differ from the three triples");
  if (!body.includes("When none of its three paths exists, reply with `RESEARCH-NOTE: NOT WRITTEN (skill <name> not installed)`.")) differences.push("no refusal when none of the three paths exists");
  if (!body.includes("When the first copy that exists is empty or malformed, reply with `RESEARCH-NOTE: NOT WRITTEN (skill <name> malformed)`.")) differences.push("no stop on a malformed first copy");
  if (!body.includes("Send either reply before you browse or write, name no path in it, read no other copy and no other skill, and stop.")) differences.push("a missing or malformed copy may name a path or reach another skill");
  return differences;
}

function run(args: string[], options: { cwd?: string; env?: Record<string, string> } = {}): { code: number; stdout: string; stderr: string } {
  const proc = Bun.spawnSync(["sh", script, ...args], { cwd: options.cwd, env: options.env ? { ...process.env, ...options.env } : undefined });
  return {
    code: proc.exitCode,
    stdout: new TextDecoder().decode(proc.stdout),
    stderr: new TextDecoder().decode(proc.stderr),
  };
}

describe("agent-install.sh", () => {
  test("installs the claude-code wrapper unchanged when no overrides are given", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["claude-code"]);

    const result = run(["--tool", "claude-code", "--agent", "plan-review", "--agents-dir", skillsDir, "--dest", dest]);

    expect(result.code).toBe(0);
    const written = readFileSync(join(dest, "plan-review.md"), "utf8");
    expect(written).toContain("model: opus");
    expect(written).toContain("name: plan-review");
  });

  test("installs the opencode wrapper unchanged when no overrides are given", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["opencode"]);

    const result = run(["--tool", "opencode", "--agent", "plan-review", "--agents-dir", skillsDir, "--dest", dest]);

    expect(result.code).toBe(0);
    const written = readFileSync(join(dest, "plan-review.md"), "utf8");
    expect(written).toContain("model: openai/gpt-6-astra");
    expect(written).toContain("reasoningEffort: max");
  });

  test("installs the cursor wrapper unchanged when no overrides are given", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["cursor"]);

    const result = run(["--tool", "cursor", "--agent", "plan-review", "--agents-dir", skillsDir, "--dest", dest]);

    expect(result.code).toBe(0);
    const written = readFileSync(join(dest, "plan-review.md"), "utf8");
    expect(written).toContain("model: gpt-6-astra[effort=max]");
  });

  test("--all writes one file per skill that ships the tool's wrapper, and skips skills that don't", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["opencode"]);
    writeWrapper(skillsDir, "tech-writing", ["opencode"]);
    writeWrapper(skillsDir, "ui-engineering", ["claude-code"]); // no opencode wrapper

    const result = run(["--tool", "opencode", "--all", "--agents-dir", skillsDir, "--dest", dest]);

    expect(result.code).toBe(0);
    expect(readFileSync(join(dest, "plan-review.md"), "utf8")).toContain("model: openai/gpt-6-astra");
    expect(readFileSync(join(dest, "tech-writing.md"), "utf8")).toContain("model: openai/gpt-6-astra");
    expect(() => readFileSync(join(dest, "ui-engineering.md"), "utf8")).toThrow();
  });

  test("--model rewrites the model line for claude-code", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["claude-code"]);

    const result = run(["--tool", "claude-code", "--agent", "plan-review", "--agents-dir", skillsDir, "--dest", dest, "--model", "sonnet"]);

    expect(result.code).toBe(0);
    const written = readFileSync(join(dest, "plan-review.md"), "utf8");
    expect(written).toContain("model: sonnet");
    expect(written).not.toContain("model: opus");
  });

  test("--effort rewrites the effort line for claude-code", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["claude-code"]);

    const result = run(["--tool", "claude-code", "--agent", "plan-review", "--agents-dir", skillsDir, "--dest", dest, "--effort", "high"]);

    expect(result.code).toBe(0);
    expect(readFileSync(join(dest, "plan-review.md"), "utf8")).toContain("effort: high");
  });

  test("--effort on a legacy opencode wrapper becomes the model variant", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["opencode"]);

    const result = run(["--tool", "opencode", "--agent", "plan-review", "--agents-dir", skillsDir, "--dest", dest, "--effort", "low"]);

    expect(result.code).toBe(0);
    const written = readFileSync(join(dest, "plan-review.md"), "utf8");
    expect(written).toContain("model: openai/gpt-6-astra#low");
    expect(written).not.toContain("reasoningEffort");
  });

  test("--model and --effort together rewrite the cursor bracket suffix", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["cursor"]);

    const result = run(["--tool", "cursor", "--agent", "plan-review", "--agents-dir", skillsDir, "--dest", dest, "--model", "claude-opus-5-5", "--effort", "high"]);

    expect(result.code).toBe(0);
    expect(readFileSync(join(dest, "plan-review.md"), "utf8")).toContain("model: claude-opus-5-5[effort=high]");
  });

  test("--effort alone preserves the cursor model and replaces only the bracket", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["cursor"]);

    const result = run(["--tool", "cursor", "--agent", "plan-review", "--agents-dir", skillsDir, "--dest", dest, "--effort", "high"]);

    expect(result.code).toBe(0);
    expect(readFileSync(join(dest, "plan-review.md"), "utf8")).toContain("model: gpt-6-astra[effort=high]");
  });

  test("a second run without --force exits 1 and does not overwrite", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["opencode"]);
    const args = ["--tool", "opencode", "--agent", "plan-review", "--agents-dir", skillsDir, "--dest", dest];

    expect(run(args).code).toBe(0);
    const second = run(args);

    expect(second.code).toBe(1);
    expect(second.stderr).toContain("already exists");
  });

  test("a second run with --force overwrites", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["opencode"]);
    const base = ["--tool", "opencode", "--agent", "plan-review", "--agents-dir", skillsDir, "--dest", dest];

    expect(run(base).code).toBe(0);
    const second = run([...base, "--model", "openai/gpt-6-sol-fast", "--force"]);

    expect(second.code).toBe(0);
    expect(readFileSync(join(dest, "plan-review.md"), "utf8")).toContain("model: openai/gpt-6-sol-fast");
  });

  test("an unknown tool exits 1", () => {
    const skillsDir = newDir();
    const dest = newDir();

    const result = run(["--tool", "bogus", "--agent", "plan-review", "--agents-dir", skillsDir, "--dest", dest]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("unknown tool");
  });

  test("an unknown agent exits 1", () => {
    const skillsDir = newDir();
    const dest = newDir();
    writeWrapper(skillsDir, "plan-review", ["opencode"]);

    const result = run(["--tool", "opencode", "--agent", "does-not-exist", "--agents-dir", skillsDir, "--dest", dest]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("no opencode.md found for persona");
  });

  test("--tool with neither --agent nor --all exits 1", () => {
    const result = run(["--tool", "opencode"]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--agent");
  });

  test("run from the repo root without --agents-dir finds a real persona", () => {
    const dest = newDir();
    const result = run(["--tool", "opencode", "--agent", "plan-reviewer", "--dest", dest]);

    expect(result.code).toBe(0);
    expect(readFileSync(join(dest, "plan-reviewer.md"), "utf8")).toContain("model:");
  });

  test("run from the repo root installs the product-analyst persona with its model and skill", () => {
    const dest = newDir();
    const result = run(["--tool", "opencode", "--agent", "product-analyst", "--dest", dest]);

    expect(result.code).toBe(0);
    const installed = readFileSync(join(dest, "product-analyst.md"), "utf8");
    expect(installed).toContain("model: anthropic/claude-fable-5-2#high");
    expect(installed).toContain("extract-product-overview");
  });

  test("--dry-run --source prints the raw GitHub URL and does not write", () => {
    const dest = newDir();
    const result = run(["--tool", "opencode", "--agent", "plan-writer", "--source", "https://github.com/Sillybit-io/silly-skills/tree/main", "--dest", dest, "--dry-run"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/agents/plan-writer/opencode.md");
    expect(() => readFileSync(join(dest, "plan-writer.md"), "utf8")).toThrow();
  });

  test("--all --dry-run --source prints the GitHub contents API URL and does not write", () => {
    const dest = newDir();
    const result = run(["--tool", "opencode", "--all", "--source", "https://github.com/Sillybit-io/silly-skills/tree/feat/branch", "--dest", dest, "--dry-run"]);

    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe("https://api.github.com/repos/Sillybit-io/silly-skills/contents/agents?ref=feat%2Fbranch");
    expect(() => readFileSync(join(dest, "plan-writer.md"), "utf8")).toThrow();
  });

  test("a repository URL ending in .git is the repository root at main", () => {
    const result = run(["--tool", "opencode", "--agent", "plan-writer", "--source", "https://github.com/Sillybit-io/silly-skills.git", "--dry-run"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/agents/plan-writer/opencode.md");
  });

  test("a non-GitHub --source is rejected", () => {
    const result = run(["--tool", "opencode", "--agent", "plan-writer", "--source", "https://example.com/owner/repo", "--dry-run"]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("github.com");
  });
});

describe("agent-install.sh model variants and overrides", () => {
  const V2 = ["---", "description: Reviews a plan.", "mode: all", "model: openai/gpt-6-astra#high", "permissions:", "  - action: read", '    resource: "*"', "    effect: allow", "---", "", "Body. model: in prose stays. reasoningEffort: in prose stays.", ""].join("\n");
  const LEGACY = WRAPPER_BODY.opencode;
  const NO_EFFORT = V2.replace("model: openai/gpt-6-astra#high", "model: anthropic/claude-haiku-4-5");

  function install(body: string, extra: string[], tool: Tool = "opencode") {
    const agentsDir = newDir();
    const dest = newDir();
    mkdirSync(join(agentsDir, "p"), { recursive: true });
    writeFileSync(join(agentsDir, "p", SOURCE_FILE[tool]), body, "utf8");
    const result = run(["--tool", tool, "--agent", "p", "--agents-dir", agentsDir, "--dest", dest, ...extra]);
    const path = join(dest, "p.md");
    let text = "";
    try {
      text = readFileSync(path, "utf8");
    } catch {
      // not written
    }
    return { result, text, dest, agentsDir, path };
  }

  function parsed(text: string) {
    const fm = parseFrontmatter(text.split("\n"), { permissionList: true });
    expect(fm.problems).toEqual([]);
    return fm;
  }

  function withoutModelLines(text: string): string {
    return text
      .split("\n")
      .filter((l) => !/^(model|reasoningEffort): /.test(l))
      .join("\n");
  }

  const cases: [string, string, string[], string, number][] = [
    ["model-only keeps the wrapper's variant", V2, ["--model", "anthropic/claude-sonnet-5"], "anthropic/claude-sonnet-5#high", 1],
    ["effort-only replaces the variant", V2, ["--effort", "low"], "openai/gpt-6-astra#low", 1],
    ["a variant inside --model replaces the wrapper's variant", V2, ["--model", "openai/gpt-6-sol#max"], "openai/gpt-6-sol#max", 1],
    ["explicit --effort beats a variant inside --model", V2, ["--model", "openai/gpt-6-sol#max", "--effort", "medium"], "openai/gpt-6-sol#medium", 1],
    ["a legacy reasoningEffort line becomes the variant", LEGACY, ["--model", "openai/gpt-6-sol"], "openai/gpt-6-sol#max", 0],
    ["--effort on a legacy wrapper beats its reasoningEffort", LEGACY, ["--effort", "low"], "openai/gpt-6-astra#low", 0],
    ["a wrapper with no effort hint gets no variant", NO_EFFORT, ["--model", "anthropic/claude-haiku-4-5"], "anthropic/claude-haiku-4-5", 1],
  ];

  for (const [name, body, args, expected, permissionEntries] of cases) {
    test(`opencode: ${name}`, () => {
      const { result, text } = install(body, args);
      expect(result.code).toBe(0);
      expect(result.stderr).toBe("");
      const fm = parsed(text);
      expect(fm.top.model).toBe(expected);
      expect("reasoningEffort" in fm.top).toBe(false);
      expect(text.match(/^model: /gm)?.length).toBe(1);
      expect(withoutModelLines(text)).toBe(withoutModelLines(body));
      expect(fm.permissions.length).toBe(permissionEntries);
    });
  }

  test("opencode: --effort on a wrapper without a model line fails and writes nothing", () => {
    const { result, text } = install(V2.replace("model: openai/gpt-6-astra#high\n", ""), ["--effort", "low"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("no model line");
    expect(text).toBe("");
  });

  test("no override copies every tool's wrapper byte for byte", () => {
    for (const [tool, body] of [
      ["opencode", V2],
      ["opencode", LEGACY],
      ["claude-code", WRAPPER_BODY["claude-code"]],
      ["cursor", WRAPPER_BODY.cursor],
    ] as [Tool, string][]) {
      const { result, text } = install(body, [], tool);
      expect(result.code).toBe(0);
      expect(text).toBe(body);
    }
  });

  test("claude-code: model and effort values with #, &, and backslashes are written literally", () => {
    const { result, text } = install(WRAPPER_BODY["claude-code"], ["--model", "opus#x&y\\z", "--effort", "a&b"], "claude-code");
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(parsed(text).top.model).toBe("opus#x&y\\z");
    expect(parsed(text).top.effort).toBe("a&b");
    expect(text).toContain("Body.");
  });

  test("claude-code: --effort is inserted after the model line when the wrapper has none", () => {
    const body = WRAPPER_BODY["claude-code"].replace("effort: max\n", "");
    const { result, text } = install(body, ["--effort", "high"], "claude-code");
    expect(result.code).toBe(0);
    expect(text).toContain("model: opus\neffort: high\n");
  });

  test("cursor: a model: line in the body is not rewritten", () => {
    const body = `${WRAPPER_BODY.cursor}model: not frontmatter\n`;
    const { result, text } = install(body, ["--model", "claude-sonnet-5"], "cursor");
    expect(result.code).toBe(0);
    expect(text).toContain("model: claude-sonnet-5[effort=max]");
    expect(text).toContain("model: not frontmatter");
  });

  test("grok-build: --model and --effort rewrite the bracket suffix", () => {
    const cases: [string[], string][] = [
      [["--effort", "high"], "model: gpt-6-astra[effort=high]"],
      [["--model", "claude-opus-5-5"], "model: claude-opus-5-5[effort=max]"],
      [["--model", "claude-opus-5-5", "--effort", "low"], "model: claude-opus-5-5[effort=low]"],
    ];
    for (const [args, line] of cases) {
      const { result, text } = install(GROK_BUILD_BODY, args, "grok-build");
      expect({ args, code: result.code, stderr: result.stderr }).toEqual({ args, code: 0, stderr: "" });
      expect(text.match(/^model: .*$/m)?.[0]).toBe(line);
      expect(withoutModelLines(text)).toBe(withoutModelLines(GROK_BUILD_BODY));
    }
  });

  test("a rerun without --force refuses and leaves the installed bytes unchanged", () => {
    const first = install(V2, ["--effort", "low"]);
    const before = readFileSync(first.path);
    const again = run(["--tool", "opencode", "--agent", "p", "--agents-dir", first.agentsDir, "--dest", first.dest, "--effort", "max"]);
    expect(again.code).toBe(1);
    expect(again.stderr).toContain("already exists");
    expect(readFileSync(first.path)).toEqual(before);
  });
});

describe("agent-install.sh grok-build and the deprecated cursor name", () => {
  /** Installs persona p with no --dest, from a fresh project directory and a fresh HOME. */
  function installDefault(tool: Tool, extra: string[] = []) {
    const agentsDir = newDir();
    const project = newDir();
    const home = newDir();
    writeWrapper(agentsDir, "p", [tool]);
    const result = run(["--tool", tool, "--agent", "p", "--agents-dir", agentsDir, ...extra], { cwd: project, env: { HOME: home } });
    return { result, project, home };
  }

  test("both names install byte-identical files, each into its own folder", () => {
    const grok = installDefault("grok-build");
    const cursor = installDefault("cursor");
    expect(grok.result.code).toBe(0);
    expect(cursor.result.code).toBe(0);
    expect(readdirSync(grok.project)).toEqual([".grok"]);
    expect(readdirSync(cursor.project)).toEqual([".cursor"]);
    const grokFile = readFileSync(join(grok.project, ".grok/agents/p.md"));
    const cursorFile = readFileSync(join(cursor.project, ".cursor/agents/p.md"));
    expect(grokFile.equals(cursorFile)).toBe(true);
    expect(grokFile.toString()).toBe(GROK_BUILD_BODY);
  });

  test("--global writes to ~/.grok/agents for grok-build and ~/.cursor/agents for cursor", () => {
    const grok = installDefault("grok-build", ["--global"]);
    const cursor = installDefault("cursor", ["--global"]);
    expect(grok.result.code).toBe(0);
    expect(cursor.result.code).toBe(0);
    expect(readFileSync(join(grok.home, ".grok/agents/p.md"), "utf8")).toBe(GROK_BUILD_BODY);
    expect(readFileSync(join(cursor.home, ".cursor/agents/p.md"), "utf8")).toBe(GROK_BUILD_BODY);
    expect(readdirSync(grok.project)).toEqual([]);
    expect(readdirSync(cursor.project)).toEqual([]);
  });

  test("the deprecation note appears once on stderr for cursor only, never on stdout, and the exit stays 0", () => {
    const expectedStderr: [Tool, string][] = [
      ["claude-code", ""],
      ["opencode", ""],
      ["grok-build", ""],
      ["cursor", CURSOR_NOTE],
    ];
    for (const [tool, stderr] of expectedStderr) {
      for (const extra of [[], ["--dry-run"]]) {
        const { result } = installDefault(tool, extra);
        expect({ tool, extra, code: result.code, stderr: result.stderr }).toEqual({ tool, extra, code: 0, stderr });
        expect(result.stdout).not.toContain("deprecated");
      }
    }
  });

  test("every shipped grok-build.md reads the first of its three skill paths that exists and stops on a malformed copy", () => {
    const agents = join(import.meta.dir, "..", "agents");
    const personas = readdirSync(agents).sort();
    expect(personas).toHaveLength(14);
    for (const persona of personas) {
      if (persona === "plan-researcher") continue;
      const skill = readFileSync(join(agents, persona, "skill"), "utf8").trim();
      const body = readFileSync(join(agents, persona, "grok-build.md"), "utf8");
      const reads = body.split("\n").filter((line) => line.startsWith("Read "));
      const paths = [".agents", ".cursor", ".grok"].map((dir) => `\`${dir}/skills/${skill}/SKILL.md\``);
      expect({ persona, reads: reads.length }).toEqual({ persona, reads: 1 });
      expect({ persona, start: reads[0].startsWith(`Read the first of ${paths[0]}, ${paths[1]}, and ${paths[2]} that exists`) }).toEqual({ persona, start: true });
      expect({ persona, stop: reads[0].includes("When that copy is empty or malformed, stop and say so, and read no other copy.") }).toEqual({ persona, stop: true });
      expect({ persona, named: [...body.matchAll(/`[^`\s]*skills\/[a-z0-9-]+\/SKILL\.md`/g)].map((m) => m[0]) }).toEqual({ persona, named: paths });
    }
  });

  test("plan-researcher's grok-build.md lists three ordered paths for each research skill it may choose, and stops on a malformed first copy", () => {
    const body = readFileSync(join(import.meta.dir, "..", "agents", "plan-researcher", "grok-build.md"), "utf8");
    expect(researcherGrokDifferences(body)).toEqual([]);
    const cases: readonly (readonly [string, string, string, string[]])[] = [
      [
        "a swapped order",
        "`.agents/skills/ui-ux-research/SKILL.md`, `.cursor/skills/ui-ux-research/SKILL.md`",
        "`.cursor/skills/ui-ux-research/SKILL.md`, `.agents/skills/ui-ux-research/SKILL.md`",
        ["ui-ux-research: the route line does not list its three paths in order", "the named paths differ from the three triples"],
      ],
      ["a missing location", ", `.cursor/skills/idea-research/SKILL.md`, then", ", then", ["idea-research: the route line does not list its three paths in order", "the named paths differ from the three triples"]],
      ["a caller path", "`.grok/skills/technical-research/SKILL.md`.", "`.grok/skills/technical-research/SKILL.md`, or the path the caller gives.", ["technical-research: the route line does not list its three paths in order"]],
      ["a fallback after a malformed copy", "When the first copy that exists is empty or malformed, reply with `RESEARCH-NOTE: NOT WRITTEN (skill <name> malformed)`.", "When that copy is empty or malformed, read the next one.", ["no stop on a malformed first copy"]],
      ["no refusal when every path is missing", "When none of its three paths exists, reply with `RESEARCH-NOTE: NOT WRITTEN (skill <name> not installed)`.", "When none of its three paths exists, read another research skill.", ["no refusal when none of the three paths exists"]],
      ["a path in the refusal", "name no path in it, read no other copy", "name the paths you tried, read no other copy", ["a missing or malformed copy may name a path or reach another skill"]],
    ];
    for (const [what, from, to, expected] of cases) {
      const copy = body.replace(from, to);
      expect({ what, changed: copy !== body }).toEqual({ what, changed: true });
      expect({ what, differences: researcherGrokDifferences(copy) }).toEqual({ what, differences: expected });
    }
  });

  test("an unknown tool names grok-build among the expected tools", () => {
    const result = run(["--tool", "grok", "--agent", "plan-scout", "--dry-run"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("unknown tool 'grok'");
    expect(result.stderr).toContain("grok-build");
  });
});
